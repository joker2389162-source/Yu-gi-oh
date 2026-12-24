// 改進批次16 子任務C 測試：好友系統（好友碼/列表 CRUD/挑戰連結）、
// 伺服器好友在線/挑戰信令（真伺服器整合）、首屏效能接線
// （懶載入/preload/preconnect/fetch priority）、SW 卡圖 runtime cache
// （vm 模擬 SW 環境驗證 SWR＋容量上限清理）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import vm from 'node:vm';
import WebSocket from 'ws';

import {
  generateFriendId, buildFriendCode, parseFriendCode,
  ensureOwnFriendIdentity, regenerateOwnFriendIdentity,
  loadFriends, addFriend, removeFriend, updateFriendNote, friendDisplayName,
  buildChallengeLink, buildFriendShareText, buildChallengeShareText,
  FRIEND_ID_PATTERN, MAX_FRIENDS,
} from '../../client/js/friends.js';
import { preloadConcurrencyFor, shouldPreloadArt } from '../../client/js/cardArtPreload.js';
import { parseRoomInvite } from '../../client/js/netClient.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const read = (rel) => readFileSync(join(root, rel), 'utf-8');
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

function fakeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

// ---------- 1. 好友碼產生/解析 ----------
{
  const id = generateFriendId(() => 0);
  assert.equal(id, 'AAAAAA');
  assert.ok(FRIEND_ID_PATTERN.test(generateFriendId()));
  const code = buildFriendCode('小明', 'ABC234');
  assert.match(code, /^BSF1\.[A-Za-z0-9_-]+\.ABC234\.[A-Z2-9]{2}$/);
  const parsed = parseFriendCode(code);
  assert.equal(parsed.id, 'ABC234');
  assert.equal(parsed.nickname, '小明');
  assert.equal(parsed.code, code);
  // 中文/emoji/空白暱稱 round-trip（清理後）
  const code2 = buildFriendCode('  王 小明⚔️ ', 'XYZ789');
  assert.equal(parseFriendCode(code2).nickname, '王 小明⚔️');
  // 從分享文字與連結撈碼
  const share = buildFriendShareText({ code, nickname: '小明', baseUrl: 'https://example.com/client/index.html?room=ZZZZ99' });
  assert.ok(share.includes(code));
  assert.ok(!share.includes('room='), '分享連結清掉舊 room 參數');
  assert.equal(parseFriendCode(share).id, 'ABC234');
  const link = `https://example.com/client/index.html?friend=${encodeURIComponent(code)}`;
  assert.equal(parseFriendCode(link).nickname, '小明');
  // 校驗碼擋打錯字、格式錯誤回 null
  const tampered = code.slice(0, -1) + (code.endsWith('A') ? 'B' : 'A');
  assert.equal(parseFriendCode(tampered), null);
  assert.equal(parseFriendCode('BSF1.abc.123456.AA'), null, 'ID 含易混淆字元不合法');
  assert.equal(parseFriendCode('hello'), null);
  assert.equal(parseFriendCode(''), null);
  assert.equal(parseFriendCode(null), null);
  assert.equal(buildFriendCode('小明', 'bad'), null);
  // 暱稱為空退回「玩家」
  assert.equal(parseFriendCode(buildFriendCode('', 'ABC234')).nickname, '玩家');
  ok('好友碼產生/解析/校驗/分享文字與連結撈碼');
}

// ---------- 2. 自己的身分：ID 穩定、改名只換暱稱段 ----------
{
  const storage = fakeStorage();
  const first = ensureOwnFriendIdentity({ nickname: '阿哲', storage, rng: () => 0.5 });
  const again = ensureOwnFriendIdentity({ nickname: '阿哲', storage });
  assert.equal(first.id, again.id);
  assert.equal(first.code, again.code);
  const renamed = ensureOwnFriendIdentity({ nickname: '哲哥', storage });
  assert.equal(renamed.id, first.id, '改名 ID 不變，好友那邊仍對得上');
  assert.notEqual(renamed.code, first.code);
  assert.equal(parseFriendCode(renamed.code).nickname, '哲哥');
  const regen = regenerateOwnFriendIdentity({ nickname: '哲哥', storage, rng: () => 0 });
  assert.equal(regen.id, 'AAAAAA');
  assert.notEqual(regen.id, first.id);
  ok('自己的好友身分穩定/改名/換新碼');
}

// ---------- 3. 好友列表 CRUD ----------
{
  const storage = fakeStorage();
  const own = ensureOwnFriendIdentity({ nickname: '我', storage, rng: () => 0 });
  const mingCode = buildFriendCode('小明', 'ABC234');
  const added = addFriend(mingCode, { note: '同學', ownId: own.id, storage, now: 1000 });
  assert.equal(added.ok, true);
  assert.equal(added.duplicate, false);
  assert.equal(friendDisplayName(added.friend), '同學（小明）');
  // 重複加同 ID：更新暱稱/備註，不重複新增
  const dup = addFriend(buildFriendCode('明哥', 'ABC234'), { ownId: own.id, storage, now: 2000 });
  assert.equal(dup.ok, true);
  assert.equal(dup.duplicate, true);
  assert.equal(loadFriends(storage).length, 1);
  assert.equal(loadFriends(storage)[0].nickname, '明哥');
  assert.equal(loadFriends(storage)[0].note, '同學', '沒給新備註時保留舊備註');
  // 改備註/清備註
  assert.equal(updateFriendNote('ABC234', '死黨', { storage }).note, '死黨');
  assert.equal(updateFriendNote('ABC234', '', { storage }).note, '');
  assert.equal(friendDisplayName(loadFriends(storage)[0]), '明哥');
  assert.equal(updateFriendNote('ZZZ999', 'x', { storage }), null);
  // 不能加自己、格式錯誤
  assert.equal(addFriend(own.code, { ownId: own.id, storage }).ok, false);
  assert.match(addFriend('亂打一通', { storage }).error, /格式不正確/);
  // 從挑戰連結加好友（?room=&friend=）
  const challenge = buildChallengeLink({
    roomCode: 'ROOM42', baseUrl: 'https://example.com/client/index.html', ownCode: mingCode,
  });
  assert.equal(parseRoomInvite(challenge), 'ROOM42');
  assert.equal(parseFriendCode(challenge).id, 'ABC234');
  // 刪除
  assert.equal(removeFriend('ABC234', storage), true);
  assert.equal(removeFriend('ABC234', storage), false);
  assert.equal(loadFriends(storage).length, 0);
  // 壞資料濾掉、上限
  storage.setItem('bs_friends_v1', JSON.stringify([{ id: 'bad' }, null, { code: mingCode }]));
  assert.equal(loadFriends(storage).length, 1);
  const full = fakeStorage();
  for (let i = 0; i < MAX_FRIENDS; i++) {
    const id = generateFriendId(() => (i % 31) / 31).slice(0, 5)
      + 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[Math.floor(i / 31)];
    assert.equal(addFriend(buildFriendCode(`好友${i}`, id), { storage: full }).ok, true, `加第 ${i + 1} 位`);
  }
  assert.equal(addFriend(buildFriendCode('超額', 'ZZZ999'), { storage: full }).ok, false);
  ok('好友列表 CRUD/備註/重複更新/上限/壞資料');
}

// ---------- 4. 挑戰連結/分享文字 ----------
{
  const ownCode = buildFriendCode('阿哲', 'ABC234');
  const link = buildChallengeLink({
    roomCode: 'abc123', baseUrl: 'https://example.com/client/index.html?room=OLD999#x', ownCode,
  });
  const url = new URL(link);
  assert.equal(url.searchParams.get('room'), 'ABC123');
  assert.equal(parseFriendCode(link).id, 'ABC234');
  assert.equal(url.hash, '');
  assert.equal(buildChallengeLink({ roomCode: '!!', baseUrl: 'https://example.com/' }), null);
  const text = buildChallengeShareText({ link, friendName: '小明', nickname: '阿哲' });
  assert.ok(text.includes('阿哲') && text.includes('小明') && text.includes(link));
  assert.equal(buildChallengeShareText({ link: '' }), '');
  ok('挑戰連結（?room=＋好友碼）/分享文字');
}

// ---------- 5. 卡圖預載並發策略 ----------
{
  assert.equal(shouldPreloadArt(null), true);
  assert.equal(shouldPreloadArt({ saveData: true }), false);
  assert.equal(preloadConcurrencyFor(null), 6);
  assert.equal(preloadConcurrencyFor({ effectiveType: '4g' }), 6);
  assert.equal(preloadConcurrencyFor({ effectiveType: '3g' }), 3);
  assert.equal(preloadConcurrencyFor({ effectiveType: '2g' }), 0);
  assert.equal(preloadConcurrencyFor({ saveData: true }), 0);
  ok('卡圖預載並發依網路調整');
}

// ---------- 6. 首屏效能接線（靜態斷言） ----------
{
  const html = read('client/index.html');
  const preloads = [...html.matchAll(/rel="modulepreload" href="([^"]+)"/g)].map((m) => m[1]);
  for (const heavy of ['js/playUI.js', 'js/deckUI.js', 'js/statsUI.js', '../shared/engine/game.js', '../shared/engine/effects.js', '../shared/engine/ai.js']) {
    assert.ok(!preloads.includes(heavy), `首屏不應 modulepreload ${heavy}`);
  }
  // 批次40：story 在首屏相依鏈內保留 preload；deckTemplates/
  // replayAnalysis 只被延後分頁使用，首屏不 preload（省約55KB）。
  assert.ok(html.includes('js/profileCore.js'), 'index.html preload profileCore.js（批次41 首屏拆分，story.js 移出）');
  for (const mod of ['deckTemplates.js', 'replayAnalysis.js']) {
    assert.ok(!preloads.includes(`js/${mod}`), `首屏不應 modulepreload ${mod}（批次40）`);
  }
  const dataPreloads = [...html.matchAll(/rel="preload" as="fetch" crossorigin href="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(dataPreloads.sort(), [
    '../shared/data/banlist.json',
    '../shared/data/cards-standard.json',
    '../shared/data/sets.json',
    '../shared/data/starters.json',
    '../shared/data/symbols.json',
  ].sort(), '首屏五檔資料 preload');
  assert.match(html, /rel="preconnect" href="https:\/\/www\.battlespirits\.com"/);
  assert.match(html, /id="friends-btn"/);
  assert.match(html, /id="friends-root"/);

  const app = read('client/js/app.js');
  const staticImports = [...app.matchAll(/^import .* from '([^']+)'/gm)].map((m) => m[1]);
  for (const lazy of ['./playUI.js', './deckUI.js', './statsUI.js', './tutorial.js', './tournament.js', './pushNotify.js', './friends.js']) {
    assert.ok(!staticImports.includes(lazy), `app.js 不應靜態 import ${lazy}`);
    assert.ok(app.includes(`import('${lazy}')`), `app.js 應動態 import ${lazy}`);
  }
  assert.match(app, /initPwa\(\)/);
  assert.match(app, /initOnlineTournamentPanel/);
  assert.match(app, /initPushPanel/);
  assert.match(app, /initCollectionBadges/);
  assert.match(app, /syncPushSubscription/);
  assert.match(app, /initFriendsPanel/);
  assert.match(app, /startFriendPresence/);

  const loader = read('client/js/dataLoader.js');
  assert.match(loader, /cards-standard\.json', \{ priority: 'high' \}/);
  assert.match(loader, /cards\.json', \{ priority: 'low' \}/);
  assert.match(loader, /text-zh-overrides\.json', \{ priority: 'low' \}/);

  const net = read('client/js/netClient.js');
  assert.ok(net.includes('friendPresence') && net.includes('friendChallenge'));
  const css = read('client/css/style.css');
  assert.match(css, /\.friends-panel/);
  assert.match(css, /\.friend-challenge-toast/);
  ok('首屏懶載入/preload/preconnect/fetch priority/好友 UI 接線');
}

// ---------- 7. SW 卡圖 runtime cache（vm 模擬） ----------
{
  const swSource = read('client/sw.js');
  assert.match(swSource, /bs-shell-v\d+/, 'shell 快取版本化（版本號由主代理統一升）');
  assert.ok(swSource.includes("'./js/friends.js'"), 'SW 預快取 friends.js');
  assert.match(swSource, /CARD_ART_CACHE = 'bs-card-art-v1'/);
  assert.match(swSource, /CARD_ART_MAX_ENTRIES = 1200/);

  const handlers = {};
  const cacheStores = new Map();
  function fakeCache() {
    const entries = new Map(); // url -> response
    return {
      entries,
      async match(req) { return entries.get(typeof req === 'string' ? req : req.url); },
      async put(req, res) { entries.set(typeof req === 'string' ? req : req.url, res); },
      async keys() { return [...entries.keys()].map((url) => ({ url })); },
      async delete(key) { return entries.delete(typeof key === 'string' ? key : key.url); },
      async addAll() {},
    };
  }
  let fetchImpl = async () => ({
    ok: false, type: 'opaque', status: 0,
    clone() { return this; },
  });
  const context = {
    console, URL, Promise, setTimeout,
    fetch: (...args) => fetchImpl(...args),
    caches: {
      async open(name) {
        if (!cacheStores.has(name)) cacheStores.set(name, fakeCache());
        return cacheStores.get(name);
      },
      async keys() { return [...cacheStores.keys()]; },
      async delete(name) { return cacheStores.delete(name); },
      async match() { return undefined; },
    },
    self: {
      location: { origin: 'https://example.com', href: 'https://example.com/client/sw.js' },
      addEventListener: (type, fn) => { handlers[type] = fn; },
      clients: { claim: async () => {}, matchAll: async () => [] },
      registration: {},
      skipWaiting: async () => {},
    },
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(swSource, context);
  assert.equal(typeof handlers.fetch, 'function');

  async function swFetch(url) {
    let responsePromise = null;
    handlers.fetch({
      request: { url, method: 'GET', mode: 'no-cors' },
      respondWith(p) { responsePromise = p; },
    });
    return responsePromise ? await responsePromise : null;
  }
  const artUrl = 'https://www.battlespirits.com/images/cardlist/BS01-001.webp';
  const first = await swFetch(artUrl);
  assert.equal(first.type, 'opaque');
  const artCache = cacheStores.get('bs-card-art-v1');
  assert.ok(artCache.entries.has(artUrl), '卡圖寫入 runtime cache');
  // 命中快取：網路壞掉也回快取（SWR）
  fetchImpl = async () => { throw new Error('offline'); };
  const second = await swFetch(artUrl);
  assert.equal(second, artCache.entries.get(artUrl), '離線回快取卡圖');
  // 非卡圖跨來源不攔截
  assert.equal(await swFetch('https://evil.example.com/images/cardlist/BS01-001.webp'), null);
  assert.equal(await swFetch('https://www.battlespirits.com/other/BS01-001.webp'), null);
  // 容量上限：塞滿 405 張後再抓新圖，清理到 400（批次20 離線包）
  for (let i = 0; i < 1205; i++) {
    artCache.entries.set(`https://www.battlespirits.com/images/cardlist/OLD-${i}.webp`, { ok: true, type: 'opaque' });
  }
  fetchImpl = async () => ({ ok: true, type: 'basic', status: 200, clone() { return this; } });
  await swFetch('https://www.battlespirits.com/images/cardlist/BS99-999.webp');
  assert.ok(artCache.entries.size <= 1200, `卡圖快取上限 1200（實際 ${artCache.entries.size}）`);
  assert.ok(artCache.entries.has('https://www.battlespirits.com/images/cardlist/BS99-999.webp'));
  ok('SW 卡圖 runtime cache SWR/離線命中/只收官方卡圖/容量上限清理');
}

// ---------- 8. 真伺服器：好友在線＋挑戰信令 ----------
{
  const PORT = 18796;
  const server = spawn(process.execPath, [join(__dirname, '../src/index.js')], {
    env: { ...process.env, PORT: String(PORT), FRIEND_RATE_LIMIT: '200' },
    stdio: 'ignore',
  });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    let up = false;
    for (let i = 0; i < 60 && !up; i++) {
      try {
        const res = await fetch(`http://localhost:${PORT}/healthz`);
        up = res.ok;
      } catch { await wait(250); }
    }
    assert.ok(up, '伺服器啟動');

    function client() {
      const ws = new WebSocket(`ws://localhost:${PORT}`);
      const queue = [];
      const waiters = [];
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        const i = waiters.findIndex((w) => w.pred(msg));
        if (i !== -1) waiters.splice(i, 1)[0].resolve(msg);
        else queue.push(msg);
      });
      return {
        ws,
        ready: new Promise((resolve) => ws.on('open', resolve)),
        send: (obj) => ws.send(JSON.stringify(obj)),
        waitFor(type, pred = () => true, timeoutMs = 10000) {
          const match = (m) => m.type === type && pred(m);
          const i = queue.findIndex(match);
          if (i !== -1) return Promise.resolve(queue.splice(i, 1)[0]);
          return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(`等待 ${type} 逾時`)), timeoutMs);
            waiters.push({ pred: match, resolve: (m) => { clearTimeout(timer); resolve(m); } });
          });
        },
      };
    }

    const a = client(); await a.ready;
    const b = client(); await b.ready;
    // A 先登記關注 B：B 還沒上線，online 為空
    a.send({ type: 'friend_presence', friendId: 'AAA222', nickname: '阿哲', friendIds: ['BBB333', 'CCC444'] });
    const aPresence = await a.waitFor('friend_presence');
    assert.deepEqual(aPresence.online, []);
    // B 登記關注 A：B 看到 A 在線，A 收到 B 上線通知
    b.send({ type: 'friend_presence', friendId: 'BBB333', nickname: '小明', friendIds: ['AAA222'] });
    const bPresence = await b.waitFor('friend_presence');
    assert.deepEqual(bPresence.online, [{ friendId: 'AAA222', nickname: '阿哲' }]);
    const aUpdate = await a.waitFor('friend_presence_update', (m) => m.friendId === 'BBB333');
    assert.equal(aUpdate.online, true);
    assert.equal(aUpdate.nickname, '小明');
    // A 建挑戰房並挑戰 B：B 即時收到，A 收到 delivered
    const starters = JSON.parse(read('shared/data/starters.json')).starters;
    const deck = starters.find((d) => d.group === 'standard') || starters[0];
    a.send({ type: 'create_room', deck, public: false, nickname: '阿哲' });
    const created = await a.waitFor('room_created');
    a.send({ type: 'friend_challenge', toFriendId: 'BBB333', roomCode: created.code });
    const challenge = await b.waitFor('friend_challenge');
    assert.equal(challenge.fromFriendId, 'AAA222');
    assert.equal(challenge.fromNickname, '阿哲');
    assert.equal(challenge.roomCode, created.code);
    const result = await a.waitFor('friend_challenge_result');
    assert.equal(result.delivered, true);
    // 挑戰離線好友：delivered=false（連結仍可傳）
    a.send({ type: 'friend_challenge', toFriendId: 'CCC444', roomCode: created.code });
    const offlineResult = await a.waitFor('friend_challenge_result', (m) => m.toFriendId === 'CCC444');
    assert.equal(offlineResult.delivered, false);
    // 不存在的房間/未登記/格式錯誤都擋下
    a.send({ type: 'friend_challenge', toFriendId: 'BBB333', roomCode: 'ZZZZ99' });
    assert.match((await a.waitFor('error')).message, /房間不存在/);
    const c = client(); await c.ready;
    c.send({ type: 'friend_challenge', toFriendId: 'BBB333', roomCode: created.code });
    assert.match((await c.waitFor('error')).message, /先登記/);
    c.send({ type: 'friend_presence', friendId: 'bad-id!', nickname: 'x', friendIds: [] });
    assert.match((await c.waitFor('error')).message, /格式不正確/);
    // B 斷線：A 收到下線通知
    b.ws.close();
    const aOffline = await a.waitFor('friend_presence_update', (m) => m.friendId === 'BBB333' && m.online === false);
    assert.equal(aOffline.online, false);
    a.ws.close();
    c.ws.close();
    ok('真伺服器好友在線登記/上下線通知/挑戰信令/離線與錯誤處理');
  } finally {
    server.kill();
  }
}

console.log(`\ntest-improvements16-friends: ${passed} passed`);
