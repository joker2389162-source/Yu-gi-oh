// 改進批次 7 B 組測試：帳號雲端戰績（暱稱/戰績/每日連勝同步碼備份還原）
// ＋觀戰模式（伺服器權威過濾/唯讀/大廳人數）＋教學第二章（四個實戰任務）。
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import WebSocket from 'ws';

import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import {
  sanitizeNickname, validateNickname, sanitizeProfile, mergeProfiles, emptyProfile,
} from '../../shared/engine/profileSync.js';
import { maskStateForSpectator } from '../src/spectator.js';
import {
  CHAPTER2_MISSIONS, applyChapter2Scenario, pickChapter2Cards,
  loadChapter2Progress, markChapter2MissionDone,
} from '../../client/js/tutorialChapter2.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const starters = load('starters.json').starters;
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

const record = (id, finishedAt, extra = {}) => ({
  id, finishedAt, mode: 'online', winnerIndex: 0, myIndex: 0,
  deckNames: ['我的牌組', '對手牌組'], turns: 8, aiDifficulty: null,
  endReason: 'game-end', ...extra,
});

// ---- 暱稱清理/驗證 ----
{
  assert.equal(sanitizeNickname('  小  明\n'), '小 明');
  assert.equal(sanitizeNickname('x'.repeat(40)).length, 24, '暱稱截到 24 字');
  assert.equal(sanitizeNickname(null), '');
  assert.equal(sanitizeNickname(123), '');
  assert.equal(validateNickname('正常暱稱'), null);
  assert.match(validateNickname('x'.repeat(25)), /最多 24/);
  ok('暱稱清理（空白收斂/長度上限/型別防呆）');
}

// ---- profile 合併：聯集不覆蓋較新、同日第一場勝、暱稱較新勝 ----
{
  const local = sanitizeProfile({
    nickname: '舊暱稱', nicknameUpdatedAt: 1000,
    matchRecords: [record('a', '2026-12-20T10:00:00Z'), record('b', '2026-12-21T10:00:00Z')],
    dailyRecords: {
      '2026-12-20': { result: 'win', finishedAt: '2026-12-20T09:00:00Z' },
      '2026-12-21': { result: 'win', finishedAt: '2026-12-21T09:00:00Z' },
    },
    updatedAt: 1000,
  });
  const remote = sanitizeProfile({
    nickname: '新暱稱', nicknameUpdatedAt: 2000,
    matchRecords: [
      record('b', '2026-12-21T10:00:00Z', { turns: 99 }), // 同 id 同時間：保留 local
      record('c', '2026-12-22T10:00:00Z'),
    ],
    dailyRecords: {
      // 同日較晚的練習場敗北不能洗掉較早的正式勝利
      '2026-12-21': { result: 'loss', finishedAt: '2026-12-21T20:00:00Z' },
      '2026-12-22': { result: 'win', finishedAt: '2026-12-22T09:00:00Z' },
    },
    updatedAt: 2000,
  });
  const { profile, stats } = mergeProfiles(local, remote, { now: 3000 });
  assert.equal(profile.nickname, '新暱稱', '暱稱較新勝');
  assert.deepEqual(profile.matchRecords.map((r) => r.id), ['c', 'b', 'a'], '戰績聯集、最新在前');
  assert.equal(profile.matchRecords.find((r) => r.id === 'b').turns, 8, '同 id 平手保留 local');
  assert.equal(profile.dailyRecords['2026-12-21'].result, 'win', '同日第一場（較早）才是正式結果');
  assert.equal(Object.keys(profile.dailyRecords).length, 3, '每日聯集');
  assert.deepEqual(
    { recordsAdded: stats.recordsAdded, dailyAdded: stats.dailyAdded, nicknameFrom: stats.nicknameFrom },
    { recordsAdded: 1, dailyAdded: 1, nicknameFrom: 'remote' },
  );

  // 未設定暱稱的裝置（空、時間 0）不覆蓋雲端暱稱；主動清空（較新）會同步。
  const fresh = mergeProfiles(emptyProfile(), profile, { now: 4000 });
  assert.equal(fresh.profile.nickname, '新暱稱');
  const cleared = mergeProfiles(profile, sanitizeProfile({
    nickname: '', nicknameUpdatedAt: 9999, matchRecords: [], dailyRecords: {},
  }), { now: 10000 });
  assert.equal(cleared.profile.nickname, '', '較新的清空生效');

  // 壞紀錄丟棄、未知欄位白名單、result 由 winner/myIndex 推導不信任上傳值
  const cleaned = sanitizeProfile({
    nickname: 'x',
    matchRecords: [
      { ...record('ok1', '2026-12-20T10:00:00Z'), result: 'loss', evil: '<script>' },
      { id: 'bad mode', mode: 'nope', winnerIndex: 0, finishedAt: '2026-12-20T10:00:00Z' },
      null,
    ],
    dailyRecords: { 'not-a-date': { result: 'win' }, '2026-12-20': { result: 'draw' } },
  });
  assert.equal(cleaned.matchRecords.length, 1);
  assert.equal(cleaned.matchRecords[0].result, 'win', 'result 推導而非上傳值');
  assert.equal(cleaned.matchRecords[0].evil, undefined);
  assert.deepEqual(cleaned.dailyRecords, {});
  assert.throws(
    () => sanitizeProfile({ matchRecords: Array.from({ length: 201 }, (_, i) => record(`r${i}`, '2026-12-20T10:00:00Z')) }),
    /上限/,
  );
  ok('profile 合併：聯集/較新勝/同日第一場/暱稱/白名單/上限');
}

// ---- client profile：暱稱儲存、匯出、合併寫回（假 storage） ----
{
  const map = new Map();
  const storage = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
  const { loadNickname, saveNickname, exportProfilePayload, mergeRemoteProfile } =
    await import('../../client/js/profile.js');
  const { addMatchRecord, loadMatchRecords } = await import('../../client/js/matchRecords.js');
  const { recordDailyResult, loadDailyRecords, dailySummary } =
    await import('../../client/js/dailyChallenge.js');

  assert.deepEqual(loadNickname(storage), { name: '', updatedAt: 0 });
  assert.equal(saveNickname('  測試員  ', storage, 5000).name, '測試員');
  assert.deepEqual(loadNickname(storage), { name: '測試員', updatedAt: 5000 });
  saveNickname('測試員', storage, 9000);
  assert.equal(loadNickname(storage).updatedAt, 5000, '暱稱沒變不更新時間');
  assert.equal(saveNickname('x'.repeat(25), storage).ok, false);

  addMatchRecord({ id: 'local1', mode: 'pve', winnerIndex: 0, myIndex: 0, deckNames: ['A', 'B'] }, storage);
  recordDailyResult({ dateKey: '2026-12-22', result: 'win', finishedAt: '2026-12-22T09:00:00Z' }, storage);
  const payload = exportProfilePayload(storage);
  assert.equal(payload.nickname, '測試員');
  assert.equal(payload.matchRecords.length, 1);
  assert.equal(payload.dailyRecords['2026-12-22'].result, 'win');

  // 換裝置還原：雲端有另一場戰績＋前一天每日勝利，合併後連勝串起來、本機紀錄保留。
  const stats = mergeRemoteProfile({
    nickname: '雲端暱稱', nicknameUpdatedAt: 8000,
    matchRecords: [record('cloud1', '2026-12-21T10:00:00Z')],
    dailyRecords: { '2026-12-21': { result: 'win', finishedAt: '2026-12-21T09:00:00Z' } },
  }, storage);
  assert.equal(stats.recordsAdded, 1);
  assert.equal(loadMatchRecords(storage).length, 2, '本機+雲端聯集');
  assert.equal(loadNickname(storage).name, '雲端暱稱', '較新暱稱還原');
  assert.equal(loadNickname(storage).updatedAt, 8000, '暱稱時間一併寫回');
  assert.equal(dailySummary(loadDailyRecords(storage), '2026-12-22').streak, 2, '每日連勝跨裝置串連');
  ok('client profile：暱稱/匯出/合併寫回/連勝還原');
}

// ---- 觀戰過濾純函式 ----
{
  const state = {
    winner: null, pendingAttack: null,
    pendingEffectChoice: {
      playerIdx: 0, sourceCardId: 'X', actionType: 'destroy', remaining: 1,
      candidates: [{ key: 'hand:0', cardId: 'SECRET', zone: 'hand' }],
    },
    pendingBurstHint: { ownerIdx: 1, uids: ['u-secret'] },
    recentLog: [
      { type: 'set-burst', player: 0, cardId: 'SECRET-BURST', uid: 'u1' },
      { type: 'effect', player: 0, cardId: 'PUB', action: 'destroy', target: 'SECRET-TARGET' },
      { type: 'declare-attack', player: 0, uid: 'u2' },
    ],
    players: [
      { hand: ['A', 'B'], handCount: 2, field: [{ uid: 'u2', cardId: 'PUB' }], life: 5 },
      { hand: ['C'], handCount: 1, field: [], life: 4 },
    ],
  };
  const masked = maskStateForSpectator(state);
  assert.deepEqual(masked.players[0].hand, [null, null], '玩家0手牌隱藏');
  assert.deepEqual(masked.players[1].hand, [null], '玩家1手牌隱藏');
  assert.equal(masked.players[0].handCount, 2, '只留張數');
  assert.equal(masked.players[0].field[0].cardId, 'PUB', '場面公開保留');
  assert.equal(masked.pendingEffectChoice.candidates, undefined, '選目標候選不洩漏');
  assert.equal(masked.pendingEffectChoice.waiting, true);
  assert.deepEqual(masked.pendingBurstHint, { ownerIdx: 1, count: 1 });
  const logText = JSON.stringify(masked.recentLog);
  assert.ok(!logText.includes('SECRET'), 'log 不洩漏爆發/手牌目標');
  assert.equal(state.players[0].hand[0], 'A', '不修改輸入');
  ok('觀戰過濾：雙方手牌/爆發/選目標候選全遮、場面保留');
}

// ---- 教學第二章：固定情境四任務實際操作完成 ----
{
  const db = createCardDatabase({
    cardsData: load('cards.json'), setsData: load('sets.json'),
    banlistData: load('banlist.json'), symbolsData: load('symbols.json'), complete: true,
  });
  const cards = pickChapter2Cards(db);
  assert.ok(cards?.flashId && cards?.braveId, '完整卡池挑得到 Flash/Brave');
  // 精簡標準包沒有 Brave：回 null 讓 UI 提示等待，不缺卡開局。
  const stdDb = createCardDatabase({
    cardsData: load('cards-standard.json'), setsData: load('sets.json'),
    banlistData: load('banlist.json'), symbolsData: load('symbols.json'),
  });
  assert.equal(pickChapter2Cards(stdDb), null, '精簡包缺 Brave 回 null');

  const deckA = starters.find((s) => s.id === 'STARTER-ADVANCED');
  const deckB = starters.find((s) => s.id === 'STARTER-B');
  const g = new Game([deckA, deckB], db, { humanPlayers: [0], aiDifficulties: { 1: 'easy' } });
  g.start();
  applyChapter2Scenario(g, db);
  assert.equal(g.currentStep, 'main');
  assert.equal(g.activePlayerIndex, 0);
  assert.deepEqual(g._p(0).hand, [cards.flashId, cards.burstId, cards.kourinId, cards.braveId, cards.fillerId], '固定手牌');
  assert.equal(g._p(0).field.length, 2);
  assert.ok(CHAPTER2_MISSIONS.every((m) => !m.goal(g)), '開局四任務皆未完成');

  // 任務1 Flash：攻擊 → 對手放棄 Flash → 用 Flash 魔法 → 選目標
  g.nextStep();
  assert.equal(g.currentStep, 'attack');
  g.declareAttack(0, 'ch2-brave-host');
  g.passFlash(1);
  g.playCard(0, g._p(0).hand.indexOf(cards.flashId));
  while (g.pendingEffectChoice) g.chooseEffectTarget(0, g.pendingEffectChoice.candidates[0].key); // 批次28：指定對象等也走玩家選擇
  assert.ok(CHAPTER2_MISSIONS[0].goal(g), '任務1 Flash 完成');
  g.passFlash(1); g.passFlash(0);
  g.declareBlock(1, null);
  g.nextStep();
  assert.equal(g.currentStep, 'main2');
  // 任務2 爆發設置
  g.setBurst(0, g._p(0).hand.indexOf(cards.burstId));
  assert.ok(CHAPTER2_MISSIONS[1].goal(g), '任務2 爆發完成');
  // 任務3 煌臨
  g.kourinPlace(0, g._p(0).hand.indexOf(cards.kourinId), 'ch2-kourin-target');
  assert.ok(CHAPTER2_MISSIONS[2].goal(g), '任務3 煌臨完成');
  // 任務4 Brave 合體召喚
  g.playCard(0, g._p(0).hand.indexOf(cards.braveId), { braveTargetUid: 'ch2-brave-host' });
  assert.ok(CHAPTER2_MISSIONS[3].goal(g), '任務4 合體完成');
  assert.ok(g._p(0).field.find((c) => c.uid === 'ch2-brave-host').bravedWith?.length, '宿主已合體');

  // 進度保存（假 storage）
  const map = new Map();
  const storage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) };
  assert.deepEqual(loadChapter2Progress(storage), []);
  markChapter2MissionDone('ch2-flash', storage);
  markChapter2MissionDone('ch2-flash', storage);
  markChapter2MissionDone('bogus', storage);
  assert.deepEqual(loadChapter2Progress(storage), ['ch2-flash'], '進度去重、假 id 過濾');
  ok('教學第二章：固定情境 Flash/爆發/煌臨/合體四任務可完成＋進度保存');
}

// ---- UI/SW 靜態稽核 ----
{
  const read = (p) => readFileSync(join(__dirname, '../..', p), 'utf-8');
  const playUI = read('client/js/playUI.js');
  assert.match(playUI, /tutorial-ch2-btn/, '第二章入口');
  assert.match(playUI, /online-nickname/, '暱稱設定欄位');
  assert.match(playUI, /online-spectate/, '觀戰入口');
  assert.match(playUI, /spectatableRooms/, '大廳可觀戰列表');
  assert.match(playUI, /觀戰唯讀|唯讀.*觀戰/, '觀戰唯讀說明');
  assert.match(playUI, /!ctx\.spectator && state\.pendingBurstHint/, '觀戰不顯示爆發發動面板');
  const statsUI = read('client/js/statsUI.js');
  assert.match(statsUI, /帳號與雲端戰績/);
  assert.match(statsUI, /同步碼等同密碼，不要分享/, '同步碼警告保留');
  const deckUI = read('client/js/deckUI.js');
  assert.match(deckUI, /同步碼等同密碼，不要分享/);
  assert.match(deckUI, /uploadAccount/, '牌組同步一併備份 profile');
  const sw = read('client/sw.js');
  assert.match(sw, /bs-shell-v\d+/, 'SW 升 v9 以上');
  for (const entry of ['./js/profile.js', './js/tutorialChapter2.js', '../shared/engine/profileSync.js']) {
    assert.ok(sw.includes(entry), `SW 預快取 ${entry}`);
  }
  assert.match(read('client/js/pwa.js'), /v\d+-improvements\d+/, '版本號 v9 以上');
  ok('UI/SW 靜態稽核（入口/警告文案/v9 預快取/版本號）');
}

// ---- 真伺服器：帳號同步往返＋觀戰＋暱稱/大廳 ----
const tmp = mkdtempSync(join(tmpdir(), 'bs-improvements7-b-'));
const PORT = 18773;
const server = spawn(process.execPath, [join(__dirname, '../src/index.js')], {
  env: {
    ...process.env, PORT: String(PORT), RECONNECT_GRACE_MS: '3000',
    DECK_SYNC_FILE: join(tmp, 'sync.json'),
  },
  stdio: 'ignore',
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await wait(1600);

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
  let seq = 0;
  return {
    ws, queue,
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
        if (Date.now() > deadline) throw new Error('timeout waiting lobby_info condition');
        await wait(80);
      }
    },
    async request(msg) {
      const reqId = `t${++seq}`;
      ws.send(JSON.stringify({ ...msg, reqId }));
      const deadline = Date.now() + 5000;
      for (;;) {
        const found = queue.findIndex((m) => m.reqId === reqId);
        if (found !== -1) return queue.splice(found, 1)[0];
        if (Date.now() > deadline) throw new Error('timeout waiting sync result');
        await wait(50);
      }
    },
  };
}

try {
  const stdDeck = starters.find((s) => s.id === 'STD-RED');
  const stdDeck2 = starters.find((s) => s.id === 'STD-BLUE');

  // 帳號同步：上傳（牌組+profile）→ 另一連線下載還原 → 聯集合併不覆蓋
  const syncClient = client(); await syncClient.ready;
  const CODE = 'account-sync-code-1234';
  const unknown = await syncClient.request({ type: 'account_sync_download', code: CODE });
  assert.equal(unknown.type, 'account_sync_result');
  assert.deepEqual(unknown.collection, { decks: [], tombstones: [] });
  assert.deepEqual(unknown.profile, emptyProfile(), '不存在的同步碼 profile 回空');
  const deck = {
    id: 'd1', name: '雲端牌組', format: 'standard',
    main: [{ id: 'BS76-001', qty: 3 }], contractCardId: null, updatedAt: Date.now(),
  };
  const up = await syncClient.request({
    type: 'account_sync_upload', code: CODE,
    payload: {
      collection: { decks: [deck], tombstones: [] },
      profile: {
        nickname: '雲端玩家', nicknameUpdatedAt: Date.now(),
        matchRecords: [record('m1', '2026-12-22T10:00:00Z')],
        dailyRecords: { '2026-12-22': { result: 'win', finishedAt: '2026-12-22T09:00:00Z' } },
      },
    },
  });
  assert.equal(up.type, 'account_sync_result');
  assert.equal(up.profile.nickname, '雲端玩家');
  assert.equal(up.stats.profile.recordsTotal, 1);
  // 裝置 B：本機有另一場戰績、暱稱較舊 → 合併後兩場都在、暱稱不被舊的覆蓋
  const up2 = await syncClient.request({
    type: 'account_sync_upload', code: CODE,
    payload: {
      collection: { decks: [], tombstones: [] },
      profile: {
        nickname: '舊暱稱', nicknameUpdatedAt: 1000,
        matchRecords: [record('m2', '2026-12-23T10:00:00Z')],
        dailyRecords: { '2026-12-23': { result: 'win', finishedAt: '2026-12-23T09:00:00Z' } },
      },
    },
  });
  assert.deepEqual(up2.profile.matchRecords.map((r) => r.id), ['m2', 'm1'], '戰績聯集合併');
  assert.equal(up2.profile.nickname, '雲端玩家', '舊暱稱不覆蓋較新');
  assert.equal(up2.collection.decks.length, 1, '牌組不被空上傳洗掉');
  const down = await syncClient.request({ type: 'account_sync_download', code: CODE });
  assert.equal(Object.keys(down.profile.dailyRecords).length, 2, '每日紀錄還原');
  // 舊版 deck_sync 上傳不洗掉 profile
  await syncClient.request({
    type: 'deck_sync_upload', code: CODE,
    payload: { decks: [{ ...deck, name: '改名牌組', updatedAt: Date.now() + 1000 }], tombstones: [] },
  });
  const down2 = await syncClient.request({ type: 'account_sync_download', code: CODE });
  assert.equal(down2.profile.nickname, '雲端玩家', 'deck_sync 不洗 profile');
  assert.equal(down2.collection.decks[0].name, '改名牌組');
  syncClient.ws.close();
  ok('伺服器：帳號同步往返/聯集合併/暱稱較新勝/deck_sync 相容');

  // 觀戰：公開房暱稱上大廳、加入後可觀戰、雙方手牌隱藏、唯讀、聊天唯讀、人數
  const lobby = client(); await lobby.ready;
  lobby.send({ type: 'lobby_subscribe' });
  await lobby.next('lobby_info');

  const host = client(); await host.ready;
  host.send({ type: 'create_room', deck: stdDeck, public: true, nickname: '  房主小明  ' });
  const created = await host.next('room_created');
  assert.deepEqual(created.nicknames, ['房主小明', null], '暱稱清理後回傳');
  const infoWaiting = await lobby.nextLobby((i) =>
    i.publicRooms.some((r) => r.code === created.code && r.hostNickname === '房主小明'));
  assert.equal(infoWaiting.publicRooms.find((r) => r.code === created.code).spectatorCount, 0);
  ok('大廳：公開房顯示房主暱稱與觀戰人數');

  const guest = client(); await guest.ready;
  guest.send({ type: 'join_room', code: created.code, deck: stdDeck2, nickname: '客人阿華' });
  const joined = await guest.next('joined');
  assert.deepEqual(joined.nicknames, ['房主小明', '客人阿華']);
  const hostState = await host.next('state');
  assert.deepEqual(hostState.nicknames, ['房主小明', '客人阿華'], '對戰 state 附暱稱');
  await guest.next('state');
  const infoLive = await lobby.nextLobby((i) =>
    i.spectatableRooms?.some((r) => r.code === created.code
      && r.nicknames[0] === '房主小明' && r.spectatorCount === 0));
  assert.ok(infoLive, '大廳列出可觀戰進行中對局');
  ok('暱稱顯示於對戰/大廳可觀戰列表');

  // 批次38：先猜拳決定先後攻（host石頭勝guest剪刀，host選先攻）才發手牌
  host.send({ type: 'action', name: 'rps', payload: { choice: 'rock' } });
  await host.next('state'); await guest.next('state');
  guest.send({ type: 'action', name: 'rps', payload: { choice: 'scissors' } });
  await host.next('state'); await guest.next('state');
  host.send({ type: 'action', name: 'choose-first', payload: { first: 'me' } });
  await host.next('state'); await guest.next('state');

  const spec = client(); await spec.ready;
  spec.send({ type: 'spectate_room', code: created.code, nickname: '觀眾' });
  const specJoined = await spec.next('spectator_joined');
  assert.equal(specJoined.started, true);
  assert.equal(specJoined.spectatorCount, 1);
  const specState = await spec.next('state');
  assert.equal(specState.spectating, true);
  assert.ok(specState.state.players[0].hand.every((x) => x === null), '觀戰者看不到玩家0手牌');
  assert.ok(specState.state.players[1].hand.every((x) => x === null), '觀戰者看不到玩家1手牌');
  assert.ok(specState.state.players[0].handCount > 0, '手牌張數公開');
  // 玩家收到觀戰人數通知
  const countMsg = await host.next('spectator_count');
  assert.equal(countMsg.count, 1);
  await lobby.nextLobby((i) => i.spectators === 1
    && i.spectatableRooms.some((r) => r.code === created.code && r.spectatorCount === 1));
  ok('觀戰加入：雙方手牌隱藏＋玩家/大廳觀戰人數');

  // 唯讀：觀戰者不能操作/聊天/再戰；玩家聊天觀戰者看得到（唯讀聊天）
  spec.send({ type: 'action', name: 'next-step', payload: {} });
  assert.match((await spec.next('error')).message, /觀戰者不能操作/);
  spec.send({ type: 'chat', text: '加油' });
  assert.match((await spec.next('error')).message, /唯讀/);
  spec.send({ type: 'emote', emoteId: 'gg' });
  assert.match((await spec.next('error')).message, /唯讀/);
  spec.send({ type: 'rematch' });
  assert.match((await spec.next('error')).message, /觀戰者不能操作/);
  host.send({ type: 'chat', text: '大家好' });
  const guestChat = await guest.next('chat');
  assert.equal(guestChat.fromNickname, '房主小明', '聊天附暱稱');
  const specChat = await spec.next('chat');
  assert.equal(specChat.text, '大家好', '觀戰者唯讀看聊天');
  // 觀戰者不能同時加入對局/配對
  spec.send({ type: 'queue_join', deck: stdDeck });
  assert.match((await spec.next('error')).message, /觀戰中不能配對/);
  ok('觀戰唯讀：操作/聊天/表情/再戰/配對全擋、聊天唯讀可看');

  // 離開觀戰：人數歸零；不存在房號觀戰被拒
  spec.send({ type: 'leave_spectate' });
  await spec.next('spectator_left');
  assert.equal((await host.next('spectator_count')).count, 0);
  spec.send({ type: 'spectate_room', code: 'ZZZZZZ' });
  assert.match((await spec.next('error')).message, /找不到房間/);
  // 重新觀戰後房主離開：觀戰者收到 room_closed
  spec.send({ type: 'spectate_room', code: created.code });
  await spec.next('spectator_joined');
  await spec.next('state');
  host.send({ type: 'leave_room' });
  await guest.next('opponent_left');
  const closed = await spec.next('room_closed');
  assert.equal(closed.code, created.code);
  ok('離開觀戰/房號錯誤/房間關閉通知觀戰者');

  for (const cl of [host, guest, spec, lobby]) cl.ws.close();
} finally {
  server.kill();
}

console.log(`\n全部 ${passed} 項改進批次7 B組測試通過`);
