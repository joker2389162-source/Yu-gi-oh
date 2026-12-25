// 改進批次24 子任務A 測試：外傳進度雲端同步＋觀戰密碼房需密碼。
// 1. profileSync：外傳 story-x1~x5 白名單（嚴格格式，拒 x0/x6/注入）、
//    聯集合併/最佳回合沿用正傳、舊 profile 無外傳不洗本機、
//    mergeProfiles stats；story.js 成就口徑不變（外傳不計正傳通關）、
//    replaceStoryProgress 傳入外傳為準/缺外傳保留本機（舊伺服器保護）
// 2. netClient.spectateRoom password 參數（字串/options/無密碼不帶欄位）
// 3. playUI 觀戰入口接線（大廳 prompt/進行中 🔒/房號帶密碼欄/
//    startOnlineMatch 傳遞）——原始碼斷言，UI 行為靠實機確認
// 4. 真伺服器 WS：密碼房觀戰缺密碼/錯密碼/正確、無密碼房照舊、
//    大廳 publicRooms+spectatableRooms hasPassword、限流（觀戰連錯
//    5 次封鎖、加入與觀戰共用計數、缺密碼不計次）
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

import {
  sanitizeStoryProgress, mergeStoryProgress,
  sanitizeProfile, mergeProfiles, emptyProfile,
} from '../../shared/engine/profileSync.js';
import {
  loadStoryProgress, replaceStoryProgress,
  storyClearedCount, storySideClearedCount,
} from '../../client/js/story.js';
import { NetClient } from '../../client/js/netClient.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const read = (rel) => readFileSync(join(root, rel), 'utf-8');
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

const NOW = Date.UTC(2026, 11, 23, 12, 0, 0);
const rec = (overrides = {}) => ({
  clearedAt: '2026-12-20T00:00:00.000Z',
  turns: 12,
  deckName: '甲牌組',
  attempts: 2,
  updatedAt: NOW - 1000,
  ...overrides,
});
function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    map,
  };
}

// ---------- 1a. 外傳 id 白名單：接受 x1~x5、嚴格拒絕其餘 ----------
{
  const cleared = {};
  for (const id of ['story-1', 'story-30', 'story-x1', 'story-x2', 'story-x3',
    'story-x4', 'story-x5']) cleared[id] = rec();
  const accepted = sanitizeStoryProgress({ cleared, updatedAt: NOW }, { now: NOW });
  assert.deepEqual(Object.keys(accepted.cleared),
    ['story-1', 'story-30', 'story-x1', 'story-x2', 'story-x3', 'story-x4', 'story-x5'],
    '正傳＋外傳 x1~x5 全接受，輸出正傳在前、外傳在後');
  assert.equal(accepted.cleared['story-x3'].turns, 12);

  const rejectedIds = [
    'story-x0', 'story-x6', 'story-x10', 'story-X1', 'story-x01', 'story-x',
    'story-x1 ', ' story-x1', 'story-x1\n', 'story-1x', 'story--1',
    'story-1234', 'story-', 'story-x1;DROP TABLE', '../story-x1',
    'story-x1/../story-1', 'story_x1', 'x1', '',
  ];
  const bad = Object.fromEntries(rejectedIds.map((id) => [id, rec()]));
  bad['story-x2'] = rec(); // 對照組：合法外傳仍保留
  const cleaned = sanitizeStoryProgress({ cleared: bad, updatedAt: NOW }, { now: NOW });
  assert.deepEqual(Object.keys(cleaned.cleared), ['story-x2'],
    'x0/x6/x10/大小寫/空白/注入字串一律丟棄');

  // __proto__ 注入不污染、也不進 cleared
  const injected = JSON.parse('{"cleared":{"__proto__":{"polluted":true},'
    + '"story-x1":{"turns":9,"attempts":1}},"updatedAt":1}');
  const safe = sanitizeStoryProgress(injected, { now: NOW });
  assert.deepEqual(Object.keys(safe.cleared), ['story-x1']);
  assert.equal({}.polluted, undefined, '原型未被污染');

  // 陣列形狀同樣套白名單
  const fromArray = sanitizeStoryProgress(
    ['story-2', 'story-x5', 'story-x6', 'bogus'], { now: NOW });
  assert.deepEqual(Object.keys(fromArray.cleared), ['story-2', 'story-x5']);

  // 未知正傳關卡（較新版本 client）沿用既有行為原樣保留
  const future = sanitizeStoryProgress(
    { cleared: { 'story-31': rec() }, updatedAt: NOW }, { now: NOW });
  assert.ok(future.cleared['story-31'], '未知正傳 id 保留（舊 client 寫回時丟棄）');
  ok('外傳白名單：x1~x5 接受、x0/x6/注入嚴格拒絕、排序穩定');
}

// ---------- 1b. 合併聯集：最佳回合/最早通關/attempts max 同正傳 ----------
{
  const local = {
    cleared: {
      'story-30': rec({ turns: 15 }),
      'story-x1': rec({
        clearedAt: '2026-12-21T00:00:00.000Z', turns: 10,
        deckName: '本機牌組', attempts: 3, updatedAt: NOW - 500,
      }),
      'story-x2': rec({ turns: 8 }),
    },
    updatedAt: NOW - 500,
  };
  const remote = {
    cleared: {
      'story-x1': rec({
        clearedAt: '2026-12-19T00:00:00.000Z', turns: 7,
        deckName: '雲端牌組', attempts: 1, updatedAt: NOW - 900,
      }),
      'story-x3': rec({ turns: 20 }),
    },
    updatedAt: NOW - 900,
  };
  const merged = mergeStoryProgress(local, remote, { now: NOW });
  assert.deepEqual(Object.keys(merged.cleared),
    ['story-30', 'story-x1', 'story-x2', 'story-x3'], '正傳＋外傳聯集');
  assert.equal(merged.cleared['story-x1'].turns, 7, '最佳（最少）回合勝');
  assert.equal(merged.cleared['story-x1'].deckName, '雲端牌組', 'deckName 跟最佳那場');
  assert.equal(merged.cleared['story-x1'].clearedAt, '2026-12-19T00:00:00.000Z',
    'clearedAt 取最早（首次通關）');
  assert.equal(merged.cleared['story-x1'].attempts, 3, 'attempts 取 max 不相加');
  assert.equal(merged.cleared['story-x1'].updatedAt, NOW - 500, 'updatedAt 取 max');
  // 不修改輸入
  assert.equal(local.cleared['story-x1'].turns, 10);
  assert.equal(remote.cleared['story-x1'].attempts, 1);

  // 舊裝置相容：舊 profile 無外傳紀錄（只有正傳）合併不洗本機外傳；
  // 反過來本機空、雲端有外傳也完整帶回。
  const oldDevice = { cleared: { 'story-30': rec() }, updatedAt: NOW };
  const keptSide = mergeStoryProgress(local, oldDevice, { now: NOW });
  assert.ok(keptSide.cleared['story-x1'] && keptSide.cleared['story-x2'],
    '舊 profile 無外傳 → 本機外傳保留');
  const restored = mergeStoryProgress({ cleared: {}, updatedAt: 0 }, local, { now: NOW });
  assert.deepEqual(Object.keys(restored.cleared), ['story-30', 'story-x1', 'story-x2'],
    '空裝置還原帶回外傳');
  ok('外傳合併聯集＋最佳紀錄＋舊 profile 相容');
}

// ---------- 1c. profile 整合與成就口徑 ----------
{
  const cloud = sanitizeProfile({
    storyProgress: { cleared: { 'story-30': rec(), 'story-x1': rec(), 'story-x6': rec() } },
  }, { now: NOW });
  assert.deepEqual(Object.keys(cloud.storyProgress.cleared), ['story-30', 'story-x1'],
    'sanitizeProfile 套外傳白名單');

  const { profile, stats } = mergeProfiles(emptyProfile(), cloud, { now: NOW });
  assert.equal(stats.storyClearedAdded, 2, '新增含外傳一關');
  assert.equal(stats.storyClearedTotal, 2);
  assert.ok(profile.storyProgress.cleared['story-x1']);

  // 成就口徑不變：外傳同步進來也不計正傳通關數
  const progress = {
    cleared: { 'story-30': rec(), 'story-x1': rec(), 'story-x2': rec() },
    updatedAt: NOW,
  };
  assert.equal(storyClearedCount(progress), 1, '正傳計數只數正傳');
  assert.equal(storySideClearedCount(progress), 2, '外傳另計');

  // replaceStoryProgress：傳入含外傳（合併結果）以傳入為準；
  // 傳入缺外傳（舊伺服器剝掉）保留本機外傳不洗掉。
  const storage = fakeStorage();
  replaceStoryProgress(progress, storage);
  assert.equal(loadStoryProgress(storage).cleared['story-x1'].turns, 12);
  const better = {
    cleared: { 'story-30': rec(), 'story-x1': rec({ turns: 6 }) },
    updatedAt: NOW,
  };
  replaceStoryProgress(better, storage);
  assert.equal(loadStoryProgress(storage).cleared['story-x1'].turns, 6,
    '雲端合併的外傳最佳紀錄寫回');
  assert.equal(loadStoryProgress(storage).cleared['story-x2'].turns, 12,
    '傳入缺 x2 仍保留本機（聯集保護）');
  replaceStoryProgress({ cleared: { 'story-30': rec() }, updatedAt: NOW }, storage);
  assert.ok(loadStoryProgress(storage).cleared['story-x1'],
    '舊伺服器寫回缺外傳不洗本機外傳');
  ok('profile 整合、成就口徑不變、replaceStoryProgress 外傳寫回/保護');
}

// ---------- 2. netClient spectateRoom password ----------
{
  const sent = [];
  const net = new NetClient('ws://example');
  net.send = (msg) => sent.push(msg);
  net.spectateRoom('ABC123', '觀眾', '  secret123  ');
  assert.deepEqual(sent.at(-1), {
    type: 'spectate_room', code: 'ABC123', nickname: '觀眾', password: 'secret123',
  }, 'spectateRoom 帶 trim 後密碼');
  net.spectateRoom('ABC123', '觀眾', { password: ' secret123 ' });
  assert.equal(sent.at(-1).password, 'secret123', 'options 物件密碼');
  net.spectateRoom('ABC123', '觀眾');
  assert.deepEqual(sent.at(-1), { type: 'spectate_room', code: 'ABC123', nickname: '觀眾' },
    '無密碼不帶欄位（向後相容）');
  net.spectateRoom('ABC123');
  assert.ok(!('password' in sent.at(-1)));
  ok('netClient spectateRoom password 向後相容');
}

// ---------- 3. playUI 觀戰密碼接線（原始碼斷言） ----------
{
  const src = read('client/js/playUI.js');
  // 批次76：需密碼改由 lobbyRoomTags 標籤呈現（等待/進行中列表共用）
  assert.match(src, /spectatableRooms[\s\S]{0,600}roomTagsHtml\(r\)/,
    '進行中列表帶房間標籤（含 🔒 需密碼）');
  assert.ok(read('client/js/batch73Ux.js').includes("label:'🔒 需密碼'"),
    'lobbyRoomTags 產出需密碼標籤');
  assert.match(src, /data-spectate-public[\s\S]{0,900}window\.prompt\('此房間需要密碼，請輸入房間密碼（觀戰）：'\)/,
    '大廳觀戰按鈕密碼房先 prompt');
  assert.match(src, /spectate: btn\.dataset\.spectatePublic, nickname: currentNickname\(\), password/,
    '大廳觀戰密碼傳入 startOnlineMatch');
  assert.match(src, /spectate: code, nickname: currentNickname\(\),\s*\n\s*password: body\.querySelector\('#online-room-password'\)\.value\.trim\(\)/,
    '房號觀戰帶密碼欄的值');
  assert.match(src, /net\.spectateRoom\(spectate, nickname, password\)/,
    'startOnlineMatch spectate 路徑傳遞 password');
  assert.ok(!src.includes('觀戰不需密碼'), '舊文案已移除');
  ok('playUI 觀戰密碼 UI/傳遞接線');
}

// ---------- 4. 真伺服器：觀戰密碼房 ----------
{
  const starters = JSON.parse(read('shared/data/starters.json')).starters;
  const stdDeck = starters.find((s) => s.id === 'STD-RED');
  const stdDeck2 = starters.find((s) => s.id === 'STD-BLUE');
  const tmp = mkdtempSync(join(tmpdir(), 'bs-improvements24a-'));
  const PORT = 18798;
  const server = spawn(process.execPath, [join(__dirname, '../src/index.js')], {
    env: {
      ...process.env,
      PORT: String(PORT),
      LEADERBOARD_FILE: join(tmp, 'ws-leaderboard.json'),
      DECK_SYNC_FILE: join(tmp, 'ws-deck-sync.json'),
      LOBBY_CHAT_FILE: join(tmp, 'ws-lobby-chat.json'),
      PUSH_STORE_FILE: join(tmp, 'ws-push.json'),
    },
    stdio: 'ignore',
  });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  function client() {
    const ws = new WebSocket(`ws://localhost:${PORT}`);
    const queue = [];
    const waiters = [];
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      const waiter = waiters.find((w) => w.type === msg.type);
      if (waiter) {
        waiters.splice(waiters.indexOf(waiter), 1);
        waiter.resolve(msg);
      } else queue.push(msg);
    });
    return {
      ws,
      queue,
      ready: new Promise((resolve) => ws.on('open', resolve)),
      send: (obj) => ws.send(JSON.stringify(obj)),
      next: (type, timeoutMs = 4000) => {
        const found = queue.findIndex((m) => m.type === type);
        if (found !== -1) return Promise.resolve(queue.splice(found, 1)[0]);
        return new Promise((resolve, reject) => {
          const waiter = { type, resolve };
          waiters.push(waiter);
          setTimeout(() => reject(new Error(`timeout waiting ${type}`)), timeoutMs);
        });
      },
      nextLobby: async (pred, timeoutMs = 4000) => {
        const deadline = Date.now() + timeoutMs;
        for (;;) {
          const infos = queue.filter((m) => m.type === 'lobby_info');
          queue.splice(0, queue.length, ...queue.filter((m) => m.type !== 'lobby_info'));
          const hit = infos.reverse().find(pred);
          if (hit) return hit;
          if (Date.now() > deadline) throw new Error('timeout waiting lobby_info');
          await wait(80);
        }
      },
    };
  }

  const clients = [];
  const newClient = async () => {
    const cl = client();
    clients.push(cl);
    await cl.ready;
    return cl;
  };
  try {
    await wait(1600);

    const lobby = await newClient();
    lobby.send({ type: 'lobby_subscribe' });
    await lobby.next('lobby_info');

    // 密碼公開房
    const host = await newClient();
    host.send({ type: 'create_room', deck: stdDeck, public: true, password: 'secret123' });
    const created = await host.next('room_created');
    assert.equal(created.hasPassword, true);
    const waitingInfo = await lobby.nextLobby(
      (i) => i.publicRooms.some((r) => r.code === created.code));
    assert.equal(
      waitingInfo.publicRooms.find((r) => r.code === created.code).hasPassword, true,
      '大廳 publicRooms 標 hasPassword');

    // 缺密碼觀戰：錯誤訊息清楚、且缺密碼不計次（連缺 5 次後正確仍可進）
    const specA = await newClient();
    for (let i = 0; i < 5; i++) {
      specA.send({ type: 'spectate_room', code: created.code, nickname: '觀眾甲' });
      assert.equal((await specA.next('error')).message, '此房間需要密碼才能觀戰',
        `缺密碼第 ${i + 1} 次`);
    }
    specA.send({ type: 'spectate_room', code: created.code, nickname: '觀眾甲', password: 'secret123' });
    assert.equal((await specA.next('spectator_joined')).code, created.code,
      '缺密碼不計次，正確密碼可觀戰');
    specA.send({ type: 'leave_spectate' });
    await specA.next('spectator_left');

    // 錯密碼觀戰 → 錯誤；正確（trim）→ 可觀戰
    const specB = await newClient();
    specB.send({ type: 'spectate_room', code: created.code, nickname: '觀眾乙', password: 'wrong123' });
    assert.equal((await specB.next('error')).message, '房間密碼錯誤，無法觀戰');
    specB.send({ type: 'spectate_room', code: created.code, nickname: '觀眾乙', password: '  secret123  ' });
    assert.equal((await specB.next('spectator_joined')).started, false,
      '正確密碼觀戰等待中房間');
    specB.send({ type: 'leave_spectate' });
    await specB.next('spectator_left');
    ok('真伺服器觀戰密碼：缺密碼/錯密碼/正確、缺密碼不計次');

    // 限流共用計數：觀戰錯 3＋加入錯 2＝5，之後兩條路正確密碼都暫拒
    const attacker = await newClient();
    for (let i = 0; i < 3; i++) {
      attacker.send({ type: 'spectate_room', code: created.code, password: `wrong${i}` });
      assert.equal((await attacker.next('error')).message, '房間密碼錯誤，無法觀戰');
    }
    for (let i = 0; i < 2; i++) {
      attacker.send({ type: 'join_room', code: created.code, deck: stdDeck2, password: `wrong${i}` });
      assert.equal((await attacker.next('error')).message, '房間密碼錯誤');
    }
    attacker.send({ type: 'spectate_room', code: created.code, password: 'secret123' });
    assert.match((await attacker.next('error')).message, /次數過多/,
      '共用計數達 5 次：觀戰正確密碼也暫拒');
    attacker.send({ type: 'join_room', code: created.code, deck: stdDeck2, password: 'secret123' });
    assert.match((await attacker.next('error')).message, /次數過多/,
      '共用封鎖：加入正確密碼也暫拒');

    // 純觀戰連錯 5 次同樣封鎖（另一連線不受影響，見下方 guest/specC）
    const attacker2 = await newClient();
    for (let i = 0; i < 5; i++) {
      attacker2.send({ type: 'spectate_room', code: created.code, password: `guess${i}` });
      assert.equal((await attacker2.next('error')).message, '房間密碼錯誤，無法觀戰',
        `觀戰第 ${i + 1} 次錯誤`);
    }
    attacker2.send({ type: 'spectate_room', code: created.code, password: 'secret123' });
    assert.match((await attacker2.next('error')).message, /次數過多/,
      '觀戰連錯 5 次後暫時拒絕');
    ok('真伺服器觀戰限流：連錯 5 次封鎖、加入/觀戰共用計數與封鎖');

    // 客人正確密碼加入開局 → 進行中列表 hasPassword、觀戰須密碼
    const guest = await newClient();
    guest.send({ type: 'join_room', code: created.code, deck: stdDeck2, password: 'secret123' });
    assert.equal((await guest.next('joined')).hasPassword, true);
    await host.next('state');
    await guest.next('state');
    const liveInfo = await lobby.nextLobby(
      (i) => i.spectatableRooms.some((r) => r.code === created.code));
    assert.equal(
      liveInfo.spectatableRooms.find((r) => r.code === created.code).hasPassword, true,
      '大廳 spectatableRooms（進行中）標 hasPassword');
    const specC = await newClient();
    specC.send({ type: 'spectate_room', code: created.code, nickname: '觀眾丙' });
    assert.equal((await specC.next('error')).message, '此房間需要密碼才能觀戰',
      '進行中密碼房觀戰也要密碼');
    specC.send({ type: 'spectate_room', code: created.code, nickname: '觀眾丙', password: 'secret123' });
    const joinedSpec = await specC.next('spectator_joined');
    assert.equal(joinedSpec.started, true);
    const specState = await specC.next('state');
    assert.equal(specState.spectating, true, '觀戰收到遮蔽 state');
    ok('真伺服器進行中密碼房：spectatableRooms 標示＋觀戰驗證');

    // 無密碼房照舊：觀戰不帶密碼可進
    const host2 = await newClient();
    host2.send({ type: 'create_room', deck: stdDeck });
    const created2 = await host2.next('room_created');
    assert.equal(created2.hasPassword, false);
    const specD = await newClient();
    specD.send({ type: 'spectate_room', code: created2.code, nickname: '觀眾丁' });
    assert.equal((await specD.next('spectator_joined')).code, created2.code,
      '無密碼房觀戰照舊免密碼');
    ok('真伺服器無密碼房觀戰照舊');
  } finally {
    for (const cl of clients) { try { cl.ws.close(); } catch { /* ignore */ } }
    server.kill();
  }
}

console.log(`\n${passed} passed`);
