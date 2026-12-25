// 改進批次13 子任務B 測試：線上錦標賽房、Web Push、圖鑑徽章、SW v15。
// 單元測試（狀態機/加密/徽章純函式）＋真伺服器整合（錦標賽全流程：
// 建房/加入/準備/開賽/AI 補位/AI 場模擬/真人 vs AI 對戰房/棄賽/冠軍）。
import { spawn } from 'node:child_process';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { createECDH, randomBytes, createPublicKey, createVerify } from 'node:crypto';
import WebSocket from 'ws';

import { TournamentRoom, simulateAiMatch, driveServerAi } from '../src/tournamentRoom.js';
import {
  PushStore, generateVapidKeys, validateVapidKeys, vapidAuthorization,
  encryptPushPayload, decryptPushPayload, sanitizeSubscription,
  duePushSubscriptions, sendPushNotification, base64UrlEncode, base64UrlDecode,
} from '../src/pushStore.js';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import {
  computeCollectionBadges, collectionBadgesHtml, effectiveTitle,
  loadSelectedTitleId, saveSelectedTitleId,
} from '../../client/js/collection.js';
import {
  urlBase64ToUint8Array, loadPushSettings, savePushSettings, doneReportDateKey,
} from '../../client/js/pushNotify.js';
import { onlineBracketHtml, onlineTournamentStatusText } from '../../client/js/tournament.js';
import { APP_VERSION } from '../../client/js/pwa.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const read = (rel) => readFileSync(join(root, rel), 'utf-8');
const dataDir = join(__dirname, '../../shared/data');
const starters = JSON.parse(readFileSync(join(dataDir, 'starters.json'), 'utf-8')).starters;
const stdRed = starters.find((s) => s.id === 'STD-RED');
const stdBlue = starters.find((s) => s.id === 'STD-BLUE');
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

// 1. 線上錦標賽狀態機：準備門檻、AI 補位、種子序、推進、棄賽、冠軍
{
  const room = new TournamentRoom('TEST01', { format: 'standard' });
  const host = room.addHuman({ name: '房主', deckId: 'STD-RED', deckName: '紅' });
  const guest = room.addHuman({ name: '客人', deckId: 'STD-BLUE', deckName: '藍' });
  assert.equal(room.hostId, host.id);
  assert.throws(() => room.start({ aiDecks: [stdRed] }), /未準備/);
  room.setReady(guest.id, true);
  const addedAi = room.start({ aiDecks: [stdRed, stdBlue] });
  assert.equal(addedAi.length, 6, '不足 8 人 AI 補 6 位');
  assert.equal(room.entrants.length, 8);
  assert.equal(room.matches.length, 4);
  // 種子序 1v8：房主（種子1）對最後補位的 AI（種子8）
  assert.equal(room.matches[0].aId, host.id);
  assert.equal(room.entrant(room.matches[0].bId).isAi, true);
  assert.throws(() => room.addHuman({ name: '遲到' }), /已開賽/);
  // 快照不洩漏 token/牌組內容
  const snapJson = JSON.stringify(room.snapshot());
  assert.ok(!snapJson.includes('token') && !snapJson.includes('"main"'));
  // 客人棄賽 -> 對手晉級且標記 forfeit
  const guestMatch = room.pendingMatches().find((m) => m.aId === guest.id || m.bId === guest.id);
  assert.equal(room.forfeitEntrant(guest.id), true);
  assert.equal(guestMatch.forfeit, true);
  assert.notEqual(guestMatch.winnerId, guest.id);
  assert.equal(room.entrant(guest.id).eliminatedRound, 0);
  // 其餘場次一路打完（每場 a 勝）-> 冠軍產生、重複記錄冪等
  let guard = 0;
  while (room.status !== 'finished' && guard++ < 20) {
    for (const m of [...room.pendingMatches()]) {
      assert.equal(room.recordResult(m.round, m.index, m.aId), true);
      assert.equal(room.recordResult(m.round, m.index, m.bId), false, '重複記錄應冪等');
    }
  }
  assert.equal(room.status, 'finished');
  assert.ok(room.championId);
  assert.equal(room.snapshot().championName, room.entrant(room.championId).name);
  // 大廳移除與房主接任
  const lobby = new TournamentRoom('TEST02', {});
  const h1 = lobby.addHuman({ name: 'A' });
  const h2 = lobby.addHuman({ name: 'B' });
  assert.equal(lobby.removeHuman(h1.id), true);
  assert.equal(lobby.hostId, h2.id);
  ok('錦標賽狀態機（準備/AI補位/種子/棄賽/推進/冠軍/房主接任）');
}

// 2. AI 模擬與伺服器 AI 駕駛（真引擎）
{
  const db = createCardDatabase({
    cardsData: JSON.parse(readFileSync(join(dataDir, 'cards.json'), 'utf-8')),
    setsData: JSON.parse(readFileSync(join(dataDir, 'sets.json'), 'utf-8')),
    banlistData: JSON.parse(readFileSync(join(dataDir, 'banlist.json'), 'utf-8')),
    symbolsData: JSON.parse(readFileSync(join(dataDir, 'symbols.json'), 'utf-8')),
    complete: true,
  });
  const sim = simulateAiMatch(stdRed, stdBlue, db, { difficulty: 'normal', seed: 42 });
  assert.ok(sim.winnerIndex === 0 || sim.winnerIndex === 1, 'AI vs AI 產生勝者');
  assert.ok(sim.turns >= 1);
  // 真人（player1）vs AI（player0 先攻）：驅動後應輪到真人或卡在真人決策/分勝負
  const game = new Game([stdRed, stdBlue], db, {
    humanPlayers: [1], aiDifficulties: { 0: 'normal' },
  });
  game.start();
  const moved = driveServerAi(game, 0, 'normal');
  assert.equal(moved, true);
  assert.ok(
    game.winner !== null || game.activePlayerIndex === 1 || game.pendingAttack || game.pendingBurstHint,
    'AI 回合推進到真人決策點',
  );
  ok('AI vs AI 快速結算＋伺服器驅動真人 vs AI 的 AI 側');
}

// 3. Web Push 加密：VAPID 簽章驗證、aes128gcm 往返、訂閱清理
{
  const vapid = generateVapidKeys();
  assert.deepEqual(validateVapidKeys(vapid.publicKey, vapid.privateKey), vapid);
  assert.throws(() => validateVapidKeys(vapid.publicKey, generateVapidKeys().privateKey), /不相符/);
  const auth = vapidAuthorization('https://push.example.com/send/abc', vapid, {
    subject: 'mailto:test@example.com', now: 1700000000000,
  });
  const jwt = auth.match(/t=([^,]+)/)[1];
  assert.ok(auth.includes(`k=${vapid.publicKey}`));
  const [h, c, s] = jwt.split('.');
  const claims = JSON.parse(base64UrlDecode(c).toString());
  assert.equal(claims.aud, 'https://push.example.com');
  assert.equal(claims.sub, 'mailto:test@example.com');
  assert.ok(claims.exp > 1700000000 && claims.exp <= 1700000000 + 24 * 3600);
  const pub = base64UrlDecode(vapid.publicKey);
  const key = createPublicKey({
    key: {
      kty: 'EC', crv: 'P-256',
      x: base64UrlEncode(pub.subarray(1, 33)), y: base64UrlEncode(pub.subarray(33, 65)),
    },
    format: 'jwk',
  });
  const verifier = createVerify('SHA256');
  verifier.update(`${h}.${c}`);
  verifier.end();
  assert.equal(verifier.verify({ key, dsaEncoding: 'ieee-p1363' }, base64UrlDecode(s)), true, 'ES256 簽章有效');

  // 接收端金鑰 + auth secret，加密後以接收端私鑰解密往返
  const receiver = createECDH('prime256v1');
  receiver.generateKeys();
  const authSecret = randomBytes(16);
  const keys = {
    p256dh: base64UrlEncode(receiver.getPublicKey(null, 'uncompressed')),
    auth: base64UrlEncode(authSecret),
  };
  const payload = JSON.stringify({ title: '📅 每日挑戰', body: '來打一場維持連勝！' });
  const body = encryptPushPayload(keys, payload);
  assert.equal(body.readUInt32BE(16), 4096);
  assert.equal(body[20], 65);
  assert.equal(decryptPushPayload(receiver.getPrivateKey(), authSecret, body), payload);

  // sendPushNotification：假 fetch 驗證 header 與可解密 body；410 = gone
  let captured = null;
  const fakeFetch = async (url, opts) => { captured = { url, opts }; return { status: 201 }; };
  const sub = sanitizeSubscription(
    { endpoint: 'https://push.example.com/send/abc', keys },
    { notifyTime: '20:00', timezone: 'Asia/Taipei' },
  );
  const sent = await sendPushNotification(sub, payload, {
    vapid, subject: 'mailto:test@example.com', fetchImpl: fakeFetch,
  });
  assert.deepEqual(sent, { ok: true, status: 201, gone: false });
  assert.equal(captured.opts.headers['Content-Encoding'], 'aes128gcm');
  assert.match(captured.opts.headers.Authorization, /^vapid t=/);
  assert.equal(decryptPushPayload(receiver.getPrivateKey(), authSecret, captured.opts.body), payload);
  const gone = await sendPushNotification(sub, payload, {
    vapid, subject: 'mailto:test@example.com', fetchImpl: async () => ({ status: 410 }),
  });
  assert.equal(gone.gone, true);

  // 訂閱清理：非 https / 壞 keys 拒絕，壞時區退回預設
  assert.throws(() => sanitizeSubscription({ endpoint: 'http://evil.example.com/x', keys }), /https/);
  assert.throws(() => sanitizeSubscription({
    endpoint: 'https://push.example.com/x', keys: { p256dh: 'AA', auth: keys.auth },
  }), /p256dh/);
  assert.equal(sanitizeSubscription(
    { endpoint: 'https://push.example.com/x', keys }, { timezone: 'Not/AZone' },
  ).timezone, 'Asia/Taipei');
  ok('Web Push VAPID 簽章/aes128gcm 加密往返/發送/gone/訂閱清理');
}

// 4. PushStore：持久化、到期判定（時區/完成回報/已推/重試節流）、env 金鑰
{
  const dir = mkdtempSync(join(tmpdir(), 'bs-push-test-'));
  const file = join(dir, 'push.json');
  const receiver = createECDH('prime256v1');
  receiver.generateKeys();
  const keys = {
    p256dh: base64UrlEncode(receiver.getPublicKey(null, 'uncompressed')),
    auth: base64UrlEncode(randomBytes(16)),
  };
  const store = new PushStore(file, { env: {} });
  assert.equal(store.enabled, true);
  assert.equal(store.vapidSource, 'generated');
  assert.equal(store.persisted, true);
  const sub = sanitizeSubscription(
    { endpoint: 'https://push.example.com/abc', keys },
    { notifyTime: '20:00', timezone: 'Asia/Taipei' },
  );
  store.upsert(sub);
  // 重載：金鑰與訂閱都還在（檔案持久化）
  const reloaded = new PushStore(file, { env: {} });
  assert.equal(reloaded.vapid.publicKey, store.vapid.publicKey);
  assert.equal(reloaded.list().length, 1);
  // 到期：台北 20:30 到期、19:30 未到期
  const evening = Date.parse('2026-12-23T12:30:00Z');
  assert.equal(duePushSubscriptions(reloaded.list(), evening).length, 1);
  assert.equal(duePushSubscriptions(reloaded.list(), Date.parse('2026-12-23T11:30:00Z')).length, 0);
  // 今日完成回報後不推；已推過不重推；失敗嘗試 30 分鐘內不重試
  reloaded.markDone(sub.endpoint, '2026-12-23');
  assert.equal(duePushSubscriptions(reloaded.list(), evening).length, 0);
  const store2 = new PushStore(null, { env: {} });
  store2.upsert(sub);
  store2.markAttempt(sub.endpoint, evening);
  assert.equal(duePushSubscriptions(store2.list(), evening + 10 * 60000).length, 0, '重試節流');
  assert.equal(duePushSubscriptions(store2.list(), evening + 31 * 60000).length, 1);
  store2.markSent(sub.endpoint, '2026-12-23', evening);
  assert.equal(duePushSubscriptions(store2.list(), evening + 60 * 60000).length, 0, '當天只推一次');
  assert.equal(store2.remove(sub.endpoint), true);
  // env 金鑰優先；env 格式錯誤時停用但不 throw（優雅降級）
  const envKeys = generateVapidKeys();
  const envStore = new PushStore(null, {
    env: { VAPID_PUBLIC_KEY: envKeys.publicKey, VAPID_PRIVATE_KEY: envKeys.privateKey },
  });
  assert.equal(envStore.vapidSource, 'env');
  assert.equal(envStore.vapid.publicKey, envKeys.publicKey);
  const badStore = new PushStore(null, { env: { VAPID_PUBLIC_KEY: 'AA', VAPID_PRIVATE_KEY: 'BB' } });
  assert.equal(badStore.enabled, false);
  assert.ok(badStore.error);
  ok('PushStore 持久化/到期判定/完成回報/env 金鑰/錯誤降級');
}

// 5. 圖鑑徽章：系列 50/80/100%、里程碑、稱號、HTML 注入與跳脫
{
  const cards = [];
  for (let i = 0; i < 20; i++) cards.push({ id: `A-${i}`, set: 'BS01', rarity: 'C' });
  for (let i = 0; i < 40; i++) cards.push({ id: `B-${i}`, set: 'BS02', rarity: 'C' });
  for (let i = 0; i < 10; i++) cards.push({ id: `S-${i}`, set: 'SMALL', rarity: 'C' });
  const setsByCode = new Map([['BS01', { code: 'BS01', name: '<script>x</script>' }]]);
  const own = (n, prefix) => Array.from({ length: n }, (_, i) => `${prefix}-${i}`);
  let badges = computeCollectionBadges(cards, new Set(own(10, 'A')), setsByCode);
  const bs01 = badges.seriesBadges.filter((b) => b.code === 'BS01');
  assert.equal(bs01.length, 3);
  assert.deepEqual(bs01.map((b) => b.unlocked), [true, false, false], '50% 解鎖、80/100 未解鎖');
  assert.equal(bs01[1].remaining, 6);
  assert.ok(!badges.seriesBadges.some((b) => b.code === 'SMALL'), '小系列不發徽章');
  badges = computeCollectionBadges(cards, new Set([...own(20, 'A'), ...own(40, 'B')]), setsByCode);
  assert.ok(badges.seriesBadges.every((b) => b.unlocked));
  assert.equal(badges.progress.completeSets, 2);
  assert.ok(badges.milestones.find((m) => m.id === 'owned-50').unlocked);
  assert.ok(badges.milestones.find((m) => m.id === 'complete-sets-1').unlocked);
  assert.ok(badges.points >= 20, `點數累積 ${badges.points}`);
  assert.notEqual(badges.currentTitle.id, 'newcomer');
  // 自選未解鎖稱號退回最高已解鎖；自選已解鎖生效
  assert.equal(effectiveTitle(badges, 'legend').id, badges.currentTitle.id);
  assert.equal(effectiveTitle(badges, 'collector').id, 'collector');
  const storage = fakeStorage();
  assert.equal(saveSelectedTitleId('hunter', storage), true);
  assert.equal(loadSelectedTitleId(storage), 'hunter');
  assert.equal(saveSelectedTitleId('nope', storage), false);
  const html = collectionBadgesHtml(badges, { selectedTitleId: 'collector' });
  assert.match(html, /data-bs-badge-panel/);
  assert.match(html, /bs-frame-/);
  assert.match(html, /圖鑑徽章/);
  assert.ok(!html.includes('<script>x</script>'), '系列名跳脫');
  ok('圖鑑徽章（系列50/80/100/里程碑/稱號/頭像框/HTML跳脫）');
}

// 6. Push client 純函式＋線上賽程表渲染
{
  const bytes = urlBase64ToUint8Array(base64UrlEncode(Buffer.from([0x04, 1, 2, 250, 251])));
  assert.deepEqual([...bytes], [0x04, 1, 2, 250, 251]);
  const storage = fakeStorage();
  savePushSettings({ enabled: true, endpoint: 'https://push.example.com/x', publicKey: 'k' }, storage);
  assert.equal(loadPushSettings(storage).enabled, true);
  const now = new Date(2026, 11, 23, 21, 0);
  assert.equal(doneReportDateKey({
    settings: loadPushSettings(storage), records: { '2026-12-23': { result: 'win' } }, now,
  }), '2026-12-23');
  assert.equal(doneReportDateKey({
    settings: { ...loadPushSettings(storage), lastDoneReportedDate: '2026-12-23' },
    records: { '2026-12-23': { result: 'win' } }, now,
  }), null);
  const snapshot = {
    code: 'ABC123', status: 'running', roundName: '八強', championId: null, championName: null,
    entrants: [
      { id: 'h1', name: '<b>我</b>', isAi: false, deckName: '紅', ready: true, connected: true, isHost: true },
      { id: 'ai1', name: 'AI・蒼藍', isAi: true, deckName: '藍', ready: true, connected: true },
    ],
    matches: [{ round: 0, index: 0, aId: 'h1', bId: 'ai1', winnerId: null, forfeit: false, roomCode: 'ROOM01' }],
  };
  const html = onlineBracketHtml(snapshot, 'h1');
  assert.match(html, /八強/);
  assert.match(html, /（你）/);
  assert.match(html, /對戰中/);
  assert.ok(!html.includes('<b>我</b>'), '暱稱跳脫');
  assert.match(onlineTournamentStatusText(snapshot, { eliminated: false }), /八強進行中/);
  ok('Push client 純函式＋線上賽程表渲染/跳脫');
}

// 7. SW v15 / 版本 / UI 接線
{
  assert.equal(APP_VERSION, 'v108-improvements106');
  const sw = read('client/sw.js');
  assert.match(sw, /bs-shell-v108/);
  assert.ok(!sw.includes("'./js/pushNotify.js'"), 'SW 批次40瘦身 pushNotify 改 runtime cache');
  assert.match(sw, /addEventListener\('push'/);
  assert.match(sw, /notificationclick/);
  assert.match(sw, /pushsubscriptionchange/);
  const html = read('client/index.html');
  assert.match(html, /batch13-panel/);
  assert.match(html, /online-tournament-root/);
  assert.match(html, /push-root/);
  const app = read('client/js/app.js');
  assert.match(app, /initOnlineTournamentPanel/);
  assert.match(app, /initPushPanel/);
  assert.match(app, /initCollectionBadges/);
  assert.match(app, /syncPushSubscription/);
  const net = read('client/js/netClient.js');
  for (const m of ['tournCreate', 'tournJoin', 'tournReady', 'tournStart', 'tournLeave', 'tournRejoin', 'pushSubscribe', 'pushUnsubscribe']) {
    assert.ok(net.includes(m), `netClient ${m}`);
  }
  ok('SW v15/push 事件/版本號/UI 接線');
}

// 8. 真伺服器整合：錦標賽全流程＋Push 協定
{
  const PORT = 18773;
  const pushFile = join(mkdtempSync(join(tmpdir(), 'bs-push-srv-')), 'push.json');
  const server = spawn(process.execPath, [join(__dirname, '../src/index.js')], {
    env: {
      ...process.env, PORT: String(PORT),
      TOURN_RATE_LIMIT: '200', PUSH_RATE_LIMIT: '200',
      PUSH_STORE_FILE: pushFile, TOURN_MATCH_JOIN_MS: '60000',
      RECONNECT_GRACE_MS: '3000',
    },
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
        waitFor(type, pred = () => true, timeoutMs = 15000) {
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

    const host = client(); await host.ready;
    const guest = client(); await guest.ready;
    host.send({ type: 'tourn_create', deck: stdRed, nickname: '房主', difficulty: 'easy' });
    const created = await host.waitFor('tourn_state', (m) => m.you.host);
    const code = created.tournament.code;
    assert.ok(created.token, '建房回傳重連 token');
    assert.equal(created.tournament.status, 'lobby');
    guest.send({ type: 'tourn_join', code, deck: stdBlue, nickname: '客人' });
    const joined = await guest.waitFor('tourn_state', (m) => !m.you.host);
    assert.equal(joined.tournament.entrants.length, 2);
    // 未準備不能開賽
    host.send({ type: 'tourn_start' });
    const notReadyErr = await host.waitFor('error');
    assert.match(notReadyErr.message, /未準備/);
    guest.send({ type: 'tourn_ready', ready: true });
    await guest.waitFor('tourn_state', (m) => m.you.ready);
    host.send({ type: 'tourn_start' });
    const running = await host.waitFor('tourn_state', (m) => m.tournament.status === 'running');
    assert.equal(running.tournament.entrants.length, 8, 'AI 補位到 8 人');
    assert.equal(running.tournament.entrants.filter((e) => e.isAi).length, 6);
    // AI vs AI 場已由伺服器模擬結算
    const aiMatches = running.tournament.matches.filter((m) => {
      const byId = new Map(running.tournament.entrants.map((e) => [e.id, e]));
      return byId.get(m.aId).isAi && byId.get(m.bId).isAi;
    });
    assert.ok(aiMatches.length >= 2 && aiMatches.every((m) => m.winnerId), 'AI 場快速結算');
    // 兩位真人各收到 tourn_match（vs AI）
    const hostMatch = await host.waitFor('tourn_match');
    const guestMatch = await guest.waitFor('tourn_match');
    assert.equal(hostMatch.vsAi, true);
    assert.ok(hostMatch.code && hostMatch.token);
    // 房主進對戰房（rejoin 流程）並投降 -> 賽程推進
    const battle = client(); await battle.ready;
    battle.send({ type: 'rejoin_room', code: hostMatch.code, token: hostMatch.token, nickname: '房主' });
    const rejoined = await battle.waitFor('rejoined');
    assert.equal(rejoined.playerIndex, hostMatch.playerIndex);
    const state0 = await battle.waitFor('state');
    assert.ok(state0.state, '收到對局狀態');
    battle.send({ type: 'action', name: 'surrender', payload: {} });
    const endState = await battle.waitFor('state', (m) => m.state.winner !== null);
    assert.notEqual(endState.state.winner, hostMatch.playerIndex, '投降判 AI 勝');
    await host.waitFor('tourn_state', (m) => m.you.eliminated);
    // 客人離開錦標賽 -> 判負；其餘全 AI，伺服器模擬到冠軍
    guest.send({ type: 'tourn_leave' });
    await guest.waitFor('tourn_left');
    const finished = await host.waitFor('tourn_state', (m) => m.tournament.status === 'finished', 30000);
    assert.ok(finished.tournament.championId, '冠軍產生');
    assert.ok(finished.tournament.championName);
    const guestForfeit = finished.tournament.matches.some((m) => m.forfeit);
    assert.ok(guestForfeit, '客人棄賽標記 forfeit');
    ok('真伺服器錦標賽全流程（建房/準備/AI補位/AI模擬/對戰房/棄賽/冠軍）');

    // Push 協定：config / subscribe / done / unsubscribe
    const pushClient = client(); await pushClient.ready;
    pushClient.send({ type: 'push_config', reqId: 'c1' });
    const config = await pushClient.waitFor('push_result', (m) => m.reqId === 'c1');
    assert.equal(config.ok, true);
    assert.equal(config.enabled, true);
    assert.ok(config.publicKey && config.publicKey.length >= 80);
    const receiver = createECDH('prime256v1');
    receiver.generateKeys();
    const subscription = {
      endpoint: 'https://push.example.com/send/test123',
      keys: {
        p256dh: base64UrlEncode(receiver.getPublicKey(null, 'uncompressed')),
        auth: base64UrlEncode(randomBytes(16)),
      },
    };
    pushClient.send({
      type: 'push_subscribe', reqId: 'c2', subscription,
      notifyTime: '20:00', timezone: 'Asia/Taipei',
    });
    const subscribed = await pushClient.waitFor('push_result', (m) => m.reqId === 'c2');
    assert.equal(subscribed.ok, true);
    pushClient.send({
      type: 'push_done_today', reqId: 'c3',
      endpoint: subscription.endpoint, dateKey: '2026-12-23',
    });
    const done = await pushClient.waitFor('push_result', (m) => m.reqId === 'c3');
    assert.equal(done.marked, true);
    pushClient.send({ type: 'push_unsubscribe', reqId: 'c4', endpoint: subscription.endpoint });
    const unsub = await pushClient.waitFor('push_result', (m) => m.reqId === 'c4');
    assert.equal(unsub.removed, true);
    // 壞訂閱優雅回 ok:false
    pushClient.send({
      type: 'push_subscribe', reqId: 'c5',
      subscription: { endpoint: 'http://evil.example.com/x', keys: subscription.keys },
    });
    const bad = await pushClient.waitFor('push_result', (m) => m.reqId === 'c5');
    assert.equal(bad.ok, false);
    ok('真伺服器 Push 協定（config/subscribe/done/unsubscribe/壞訂閱降級）');

    for (const c of [host, guest, battle, pushClient]) {
      try { c.ws.close(); } catch { /* ignore */ }
    }
  } finally {
    server.kill();
  }
}

console.log(`\ntest-improvements13-ui: ${passed} passed`);
