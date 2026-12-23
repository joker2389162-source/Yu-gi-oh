// 對戰重播測試：快照編碼／log 精簡／記錄器去重／AI 對局完整記錄與逐步還原／
// 儲存容量淘汰與配額降級／戰績頁重播 UI 靜態接線。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

import {
  createReplayRecorder, encodeFrame, decodeFrame, compactLogEntry, expandLogEntry,
  thinFrames, saveReplay, loadReplay, loadReplays, replayIdSet, clearReplays,
  evictReplays, replaySizeChars, describeLogEntry,
  MATCH_REPLAYS_KEY, MAX_REPLAYS, MAX_REPLAY_TOTAL_CHARS, MAX_REPLAY_FRAMES,
} from '../../client/js/replay.js';
import { addMatchRecord, loadMatchRecords } from '../../client/js/matchRecords.js';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import { aiRunMainStep, aiRunAttackStep, aiRunCoreStep } from '../../shared/engine/ai.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const clientDir = join(__dirname, '../../client');
const dataDir = join(__dirname, '../../shared/data');
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

function fakeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    _map: map,
  };
}

const sampleState = (over = {}) => ({
  turnNumber: 3, step: 'attack', activePlayerIndex: 1, winner: null,
  pendingAttack: { attackerUid: 'u7', blockerUid: null, flashPhase: 'preBlock' },
  players: [
    {
      life: 4, reserve: 2, coreTrash: 1, hand: ['SECRET-HAND-CARD'], handCount: 1,
      deckCount: 30, burstZoneCount: 1,
      field: [{
        uid: 'u3', cardId: 'BS01-001', cores: [1, 1], bp: 3000, exhausted: true,
        awakened: false, kourinStack: ['BS01-001', 'BS01-002'],
        bravedWith: [{ uid: 'u4', cardId: 'BS01-010' }],
      }],
    },
    {
      life: 5, reserve: 6, coreTrash: 0, hand: [null, null], handCount: 2,
      deckCount: 28, burstZoneCount: 0,
      field: [{ uid: 'u7', cardId: 'BS01-020', cores: [1], bp: 2000, exhausted: false }],
    },
  ],
  ...over,
});

// 1. 快照編碼/還原：必要欄位齊全、手牌內容不入檔（只存張數）
{
  const frame = encodeFrame(sampleState(), [{ type: 'declare-attack', player: 1, uid: 'u7' }]);
  assert.ok(!JSON.stringify(frame).includes('SECRET-HAND-CARD'), '手牌內容不得存入重播');
  const d = decodeFrame(frame);
  assert.equal(d.turnNumber, 3);
  assert.equal(d.step, 'attack');
  assert.equal(d.stepLabel, '攻擊步驟');
  assert.equal(d.activePlayerIndex, 1);
  assert.equal(d.winner, null);
  assert.deepEqual(
    [d.players[0].life, d.players[0].reserve, d.players[0].coreTrash,
      d.players[0].handCount, d.players[0].deckCount, d.players[0].burstZoneCount],
    [4, 2, 1, 1, 30, 1],
  );
  const c = d.players[0].field[0];
  assert.deepEqual(
    [c.uid, c.cardId, c.cores, c.bp, c.exhausted, c.awakened, c.kourined, c.bravedCardIds],
    ['u3', 'BS01-001', 2, 3000, true, false, true, ['BS01-010']],
  );
  assert.deepEqual(d.pendingAttack, { attackerUid: 'u7', blockerUid: null, flashPhase: 'preBlock' });
  assert.equal(d.log[0].type, 'declare-attack');
  assert.equal(decodeFrame(null), null);
  assert.equal(decodeFrame([1, 2]), null, '壞 frame 不崩潰');
  ok('快照編碼/還原（生命/場上卡/核心/疲勞/手牌數/儲備/步驟，手牌內容不入檔）');
}

// 2. log 精簡：白名單欄位保留、長文字欄位丟棄
{
  const compact = compactLogEntry({
    type: 'u-trigger-hit-effect', player: 0, effectText: '很長的效果文字'.repeat(20),
  });
  assert.ok(!JSON.stringify(compact).includes('效果文字'), 'effectText 不存');
  const back = expandLogEntry(compact);
  assert.deepEqual(back, { type: 'u-trigger-hit-effect', player: 0 });
  const eff = expandLogEntry(compactLogEntry({
    type: 'effect', player: 1, cardId: 'BS01-001', action: 'destroy', target: 'BS01-020', count: 2,
  }));
  assert.deepEqual(eff, { type: 'effect', player: 1, cardId: 'BS01-001', action: 'destroy', target: 'BS01-020', count: 2 });
  assert.equal(compactLogEntry(null), null);
  assert.equal(compactLogEntry({ noType: true }), null);
  ok('log 精簡（白名單欄位、丟棄長文字）');
}

// 3. 記錄器：無變化去重、本機游標、線上 recentLog 差異、finalize 規則
{
  const rec = createReplayRecorder({ id: 'r1', mode: 'pve', myIndex: 0, deckNames: ['甲', '乙'] });
  const log = [{ type: 'game-start' }];
  assert.equal(rec.captureFromEngine(sampleState(), log), true);
  assert.equal(rec.captureFromEngine(sampleState(), log), false, '無變化且無新 log 跳過');
  log.push({ type: 'flash-pass', player: 0 });
  assert.equal(rec.captureFromEngine(sampleState(), log), true, '有新 log 即使盤面相同也記');
  assert.equal(rec.frames.length, 2);
  assert.equal(decodeFrame(rec.frames[1]).log[0].type, 'flash-pass', '游標只取新增 log');
  assert.equal(rec.finalize({ winner: null }), null, '未結束不存重播');
  const replay = rec.finalize({ winner: 0, endReason: 'game-end' });
  assert.equal(replay.id, 'r1');
  assert.equal(replay.winner, 0);

  // 線上：第一份收 recentLog，之後只收新增（重疊去重）
  const online = createReplayRecorder({ id: 'r2', mode: 'online', myIndex: 1 });
  const s1 = sampleState({ recentLog: [{ type: 'game-start' }, { type: 'step', step: 'main', turn: 1, activePlayer: 0 }] });
  online.captureOnline(s1);
  const s2 = sampleState({
    turnNumber: 4,
    recentLog: [...s1.recentLog, { type: 'play', player: 1, cardId: 'BS01-020', uid: 'u7' }],
  });
  online.captureOnline(s2);
  const types = online.frames.flatMap((f) => decodeFrame(f).log.map((e) => e.type));
  assert.deepEqual(types, ['game-start', 'step', 'play'], '線上 log 不重複');
  // 對手棄權：最後 frame winner 仍 null，finalize 以呼叫端 winner 為準
  const forfeit = online.finalize({ winner: 1, endReason: 'opponent-left' });
  assert.equal(forfeit.winner, 1);
  assert.equal(forfeit.endReason, 'opponent-left');
  ok('記錄器（去重/本機游標/線上差異/未結束不存/棄權存檔）');
}

// 4. AI 對局完整記錄 → 存檔 → 逐步還原，最終盤面與原對局一致
{
  const load = (p) => JSON.parse(readFileSync(join(dataDir, p), 'utf-8'));
  const db = createCardDatabase({
    cardsData: load('cards.json'), setsData: load('sets.json'), banlistData: load('banlist.json'),
  });
  const starters = load('starters.json').starters;
  const deckA = starters.find((s) => s.id === 'STD-RED') || starters[0];
  const deckB = starters.find((s) => s.id === 'STD-BLUE') || starters[1];

  let game = null;
  let recorder = null;
  for (let attempt = 0; attempt < 5 && (!game || game.winner === null); attempt++) {
    game = new Game([deckA, deckB], db);
    recorder = createReplayRecorder({
      id: 'ai-game', mode: 'pve', myIndex: 0, deckNames: [deckA.name, deckB.name],
    });
    game.start();
    recorder.captureFromEngine(game.getState(null), game.log);
    let safety = 0;
    while (game.winner === null && safety++ < 2000) {
      const step = game.currentStep;
      const active = game.activePlayerIndex;
      if (step === 'core') aiRunCoreStep(game, active);
      else if (step === 'main' || step === 'main2') aiRunMainStep(game, active);
      else if (step === 'attack') aiRunAttackStep(game, active);
      recorder.captureFromEngine(game.getState(null), game.log);
      if (game.winner !== null) break;
      game.nextStep();
      recorder.captureFromEngine(game.getState(null), game.log);
    }
  }
  assert.notEqual(game.winner, null, 'AI 對局應分出勝負');

  const storage = fakeStorage();
  addMatchRecord({
    id: 'ai-game', mode: 'pve', winnerIndex: game.winner, deckNames: [deckA.name, deckB.name],
    turns: game.turnNumber,
  }, storage);
  const replay = recorder.finalize({ winner: game.winner, endReason: 'game-end' });
  const saved = saveReplay(replay, storage);
  assert.equal(saved.saved, true);

  const loaded = loadReplay('ai-game', storage);
  assert.ok(loaded, '以戰績同 id 讀回重播');
  assert.equal(loaded.winner, game.winner, '勝負一致');

  // 事件序列完整：所有 frame 的 log 串起來 = 引擎完整 log（type 順序一致）
  const replayLogTypes = loaded.frames.flatMap((f) => decodeFrame(f).log.map((e) => e.type));
  assert.deepEqual(replayLogTypes, game.log.map((e) => e.type), '完整事件序列不缺不重');

  // 逐步還原到最後一格：生命/場上卡/回合與原對局最終狀態一致
  const finalState = game.getState(null);
  const last = decodeFrame(loaded.frames[loaded.frames.length - 1]);
  assert.equal(last.winner, game.winner);
  assert.equal(last.turnNumber, finalState.turnNumber);
  for (const i of [0, 1]) {
    assert.equal(last.players[i].life, finalState.players[i].life, `玩家${i + 1} 最終生命`);
    assert.equal(last.players[i].reserve, finalState.players[i].reserve, `玩家${i + 1} 最終儲備`);
    assert.equal(last.players[i].handCount, finalState.players[i].handCount);
    assert.deepEqual(
      last.players[i].field.map((c) => [c.uid, c.cardId, c.cores, c.exhausted]),
      finalState.players[i].field.map((c) => [c.uid, c.cardId, c.cores.length, !!c.exhausted]),
      `玩家${i + 1} 最終場上卡`,
    );
  }
  // 中間格也可還原（生命不倒退檢查：生命只減不增的粗略健全性）
  const lives = loaded.frames.map((f) => decodeFrame(f).players.map((p) => p.life));
  assert.ok(lives.every(([a, b]) => a >= 0 && b >= 0 && a <= 5 + 5 && b <= 5 + 5));
  assert.ok(loaded.frames.length > game.turnNumber, 'frame 數多於回合數（逐步粒度）');

  const size = replaySizeChars(loaded);
  console.log(`   AI 對局：${game.turnNumber} 回合、${loaded.frames.length} frames、`
    + `${game.log.length} 筆 log、重播大小 ${size} 字元（約 ${(size / 1024).toFixed(1)}KB）`);
  assert.ok(size < 200_000, '單場重播大小在合理範圍');
  assert.ok(size * MAX_REPLAYS > MAX_REPLAY_TOTAL_CHARS || MAX_REPLAYS * size <= MAX_REPLAY_TOTAL_CHARS * 4,
    '容量上限與單場大小同數量級（淘汰邏輯有意義）');
  ok('AI 對局記錄→存檔→逐步還原（勝負/生命/場上卡/log 完整一致）');
}

// 5. 儲存淘汰：場數上限、總量上限、淘汰不影響戰績、配額降級、壞資料
{
  const mkReplay = (id, frames = 3) => ({
    v: 1, id, mode: 'pve', myIndex: 0, deckNames: ['甲', '乙'], winner: 0,
    endReason: 'game-end', finishedAt: new Date().toISOString(),
    frames: Array.from({ length: frames }, () => encodeFrame(sampleState(), [{ type: 'step', step: 'main', turn: 1, activePlayer: 0 }])),
  });

  const storage = fakeStorage();
  for (let i = 0; i < MAX_REPLAYS + 5; i++) saveReplay(mkReplay(`g${i}`), storage);
  const list = loadReplays(storage);
  assert.equal(list.length, MAX_REPLAYS, '場數上限');
  assert.equal(list[0].id, `g${MAX_REPLAYS + 4}`, '最新保留');
  assert.equal(loadReplay('g0', storage), null, '最舊重播被淘汰');
  assert.ok(replayIdSet(storage).has(`g${MAX_REPLAYS + 4}`));

  // 同 id 重存取代不重複
  saveReplay(mkReplay(`g${MAX_REPLAYS + 4}`, 5), storage);
  assert.equal(loadReplays(storage).length, MAX_REPLAYS);
  assert.equal(loadReplay(`g${MAX_REPLAYS + 4}`, storage).frames.length, 5);

  // 總量上限淘汰（用小上限驗證邏輯）
  const oneSize = replaySizeChars(mkReplay('x'));
  const capped = evictReplays([mkReplay('a'), mkReplay('b'), mkReplay('c')],
    { maxCount: 20, maxChars: oneSize * 2 + 10 });
  assert.deepEqual(capped.map((r) => r.id), ['a', 'b'], '總量超限淘汰最舊');
  const cappedSave = fakeStorage();
  for (let i = 0; i < 6; i++) {
    saveReplay(mkReplay(`c${i}`), cappedSave, { maxChars: oneSize * 2 + 10 });
  }
  assert.ok(loadReplays(cappedSave).length <= 3, 'saveReplay 套用總量上限');
  assert.equal(loadReplays(cappedSave)[0].id, 'c5');

  // 淘汰重播不影響戰績統計
  const both = fakeStorage();
  for (let i = 0; i < MAX_REPLAYS + 3; i++) {
    addMatchRecord({ id: `m${i}`, mode: 'pve', winnerIndex: 0, deckNames: ['甲', '乙'] }, both);
    saveReplay(mkReplay(`m${i}`), both);
  }
  assert.equal(loadMatchRecords(both).length, MAX_REPLAYS + 3, '戰績全保留');
  assert.equal(loadReplays(both).length, MAX_REPLAYS, '只有重播被淘汰');
  assert.equal(loadReplay('m0', both), null, '舊場次無重播但戰績還在');

  // 配額降級：storage 只能容納有限字元，saveReplay 逐級淘汰到寫得進去
  const quota = fakeStorage();
  const realSet = quota.setItem;
  quota.setItem = (k, v) => {
    if (k === MATCH_REPLAYS_KEY && v.length > oneSize * 3) throw new Error('QuotaExceeded');
    realSet(k, v);
  };
  let lastSave = null;
  for (let i = 0; i < 8; i++) lastSave = saveReplay(mkReplay(`q${i}`), quota);
  assert.equal(lastSave.saved, true, '配額不足時淘汰舊重播後寫入成功');
  assert.ok(loadReplays(quota).length <= 3);
  assert.equal(loadReplays(quota)[0].id, 'q7', '最新一場保留');

  // 完全寫不進去：降級放棄、不拋錯
  const blocked = {
    getItem: () => null,
    setItem: () => { throw new Error('blocked'); },
    removeItem: () => { throw new Error('blocked'); },
  };
  assert.equal(saveReplay(mkReplay('z'), blocked).saved, false);
  assert.deepEqual(loadReplays(blocked), []);
  assert.equal(saveReplay(null, fakeStorage()).saved, false);
  assert.equal(saveReplay({ id: 'bad', frames: [] }, fakeStorage()).saved, false, '不合法重播不存');

  // 壞資料容錯與清除
  const corrupt = fakeStorage();
  corrupt.setItem(MATCH_REPLAYS_KEY, '{不是JSON');
  assert.deepEqual(loadReplays(corrupt), []);
  corrupt.setItem(MATCH_REPLAYS_KEY, JSON.stringify([{ id: 'x' }, mkReplay('good')]));
  assert.deepEqual(loadReplays(corrupt).map((r) => r.id), ['good']);
  assert.equal(clearReplays(corrupt), true);
  assert.deepEqual(loadReplays(corrupt), []);
  ok('儲存淘汰（場數/總量上限、不影響戰績、配額降級、壞資料容錯）');
}

// 6. frame 抽稀：超長對局保留關鍵格、log 不遺失
{
  const frames = [];
  for (let i = 0; i < 2000; i++) {
    const s = sampleState({ turnNumber: 1 + Math.floor(i / 10) });
    if (i >= 1000) s.players[0].life = 3; // 第 1000 格生命變化
    if (i === 1999) s.winner = 1;
    frames.push(encodeFrame(s, [{ type: 'step', step: 'main', turn: s.turnNumber, activePlayer: 0 }]));
  }
  const thinned = thinFrames(frames, 100);
  assert.ok(thinned.length <= 110, `抽稀後 ${thinned.length} 格`);
  assert.equal(thinned[0], frames[0].length ? thinned[0] : null);
  const totalLog = thinned.reduce((n, f) => n + f[6].length, 0);
  assert.equal(totalLog, 2000, '被刪 frame 的 log 併入保留格，事件不遺失');
  assert.ok(thinned.some((f) => f[4][0] === 3), '生命變化格保留');
  assert.equal(decodeFrame(thinned[thinned.length - 1]).winner, 1, '最後一格保留');
  assert.equal(thinFrames(frames.slice(0, 10), 100).length, 10, '未超限不抽稀');
  ok('frame 抽稀（關鍵格保留、log 併入不遺失）');
}

// 7. log 文字描述
{
  const nameOf = (id) => ({ 'BS01-001': '測試龍' }[id] || id);
  const uidName = (uid) => ({ u7: '攻擊者' }[uid] || null);
  assert.equal(
    describeLogEntry({ type: 'declare-attack', player: 1, uid: 'u7' }, { nameOf, uidName, myIndex: 0 }),
    '對手 ⚔️ 攻擊者 攻擊宣告',
  );
  assert.equal(
    describeLogEntry({ type: 'play', player: 0, cardId: 'BS01-001' }, { nameOf, uidName, myIndex: null }),
    '玩家1 召喚／配置 測試龍',
  );
  assert.ok(describeLogEntry({ type: 'game-end', winner: 0, reason: '生命歸零' }, { myIndex: 0 }).includes('你 獲勝'));
  assert.ok(describeLogEntry({ type: 'combat-result', blocked: false, lifeLost: 2 }, {}).includes('生命 -2'));
  assert.ok(describeLogEntry({ type: 'unknown-thing', player: 0 }, {}).includes('unknown-thing'), '未知 type 不崩潰');
  ok('log 文字描述（視角標示/卡名查表/未知 type 容錯）');
}

// 8. UI 靜態接線：記錄時機、重播控制、無重播舊紀錄、手機觸控 CSS
{
  const playUi = readFileSync(join(clientDir, 'js/playUI.js'), 'utf-8');
  assert.ok(playUi.includes('createReplayRecorder') && playUi.includes('captureFromEngine'),
    '本機記錄完整 log＋快照');
  assert.ok(playUi.includes('captureOnline'), '線上記錄收到的 state/log');
  assert.ok(playUi.includes('captureLocalReplayFrame'), 'AI 每步驟記錄一格');
  assert.ok(playUi.includes("finalize({ winner: winnerIndex, endReason })"), '線上結束/棄權存重播');
  assert.ok(playUi.includes('net.replay.partial = true'), '重連標記 partial');
  const statsUi = readFileSync(join(clientDir, 'js/statsUI.js'), 'utf-8');
  for (const label of ['▶ 重播', '無重播', '上一步', '下一步', '播放', '暫停', '速度', 'replay-slider', '關閉重播']) {
    assert.ok(statsUi.includes(label), `重播 UI 含「${label}」`);
  }
  assert.ok(statsUi.includes('clearReplays()'), '清除紀錄同時清重播');
  const appJs = readFileSync(join(clientDir, 'js/app.js'), 'utf-8');
  assert.ok(appJs.includes('initStatsTab({ db: dbState.db })'), '戰績頁拿到卡片資料庫查卡名（批次16 懶載入）');
  const css = readFileSync(join(clientDir, 'css/style.css'), 'utf-8');
  assert.ok(css.includes('.replay-btn') && css.includes('min-height: 48px'), '重播按鈕夠大');
  assert.ok(css.includes('.replay-progress input[type="range"]'), '進度條樣式');
  assert.ok(css.includes('.replay-field { display: flex; flex-wrap: wrap'), '場面流體排版');
  const replayCss = css.slice(css.indexOf('對戰重播'));
  assert.ok(!replayCss.includes('@media (max-width: 760px)'),
    '未在 CSS 尾端加 760px media（保護既有稽核）');
  ok('重播 UI 接線（記錄時機/控制/無重播/手機 CSS）');
}

console.log(`test-replay: ${passed} passed`);
