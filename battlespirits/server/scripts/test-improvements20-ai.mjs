// 改進批次20 A 組測試：困難 AI lookahead（clone 模擬對手反擊）＋
// 線上對局計時器/慢速提醒（matchTimer 純邏輯）。
// A/B 勝率量測不在此檔跑滿（每場約 1-2 秒）：主代理整合時以鏡像換邊
// 100+ 場量測，數字見批次20 回報；此檔只跑小樣本確認能完成對局。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import {
  aiRunMainStep, aiRunAttackStep, aiPickAttacker, normalizeDifficulty,
  lookaheadEnabled, cloneGameForLookahead, lookaheadStats, resetLookaheadStats,
} from '../../shared/engine/ai.js';
import {
  createMatchTimer, timerObserve, timerSnapshot, formatClock,
  slowReminder, timerDismiss, thinkingPlayerOf,
  SLOW_TURN_MS, VERY_SLOW_TURN_MS,
} from '../../client/js/matchTimer.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const db = createCardDatabase({
  cardsData: { cards: [...load('cards.json').cards, ...load('cards-supplement.json').cards] }, setsData: load('sets.json'),
  banlistData: load('banlist.json'), symbolsData: load('symbols.json'),
});
const starters = load('starters.json').starters;
const standard = starters.filter((s) => s.group === 'standard');
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

const inst = (uid, cardId, cores = [1], extra = {}) => ({
  uid, cardId, cores, summonedTurn: 0, exhausted: false,
  blockedThisTurn: false, attackedThisTurn: false, awakened: false,
  kourinStack: [cardId], ...extra,
});
function findSpirit(bp) {
  const card = db.allCards().find((c) => c.type === 'spirit'
    && c.bpLevels?.[0]?.bp === bp && c.bpLevels[0].cores === 1
    && c.symbolCount === 1
    && !/アタックできない|ブロックできない/.test(c.text || ''));
  assert.ok(card, `找不到 BP${bp} 精靈`);
  return card;
}
function makeGame(seed) {
  const g = new Game([standard[0], standard[1]], db, {
    seed, aiDifficulties: { 0: 'hard', 1: 'hard' },
  });
  g.start();
  for (const p of g.players) {
    p.field = []; p.hand = []; p.burstZone = []; p.soulStateZone = []; p.mirageZone = [];
    p.life = 5; p.reserve = 5; p.coreTrash = 0;
  }
  g.activePlayerIndex = 0;
  g.stepIndex = 4; // main
  return g;
}
const BIG_BUDGET = { level: 'hard', lookaheadBudgetMs: 60_000 };

// ---------- 1. lookahead 開關形式 ----------
{
  assert.equal(lookaheadEnabled('hard', 0), true, 'hard 預設開 lookahead');
  assert.equal(lookaheadEnabled('normal', 0), false);
  assert.equal(lookaheadEnabled('easy', 0), false);
  assert.equal(lookaheadEnabled({ level: 'hard', lookahead: false }, 0), false, '物件關閉');
  assert.equal(lookaheadEnabled({ level: 'hard', lookahead: true }, 0), true);
  assert.equal(lookaheadEnabled({ 0: 'hard', 1: { level: 'hard', lookahead: false } }, 0), true);
  assert.equal(lookaheadEnabled({ 0: 'hard', 1: { level: 'hard', lookahead: false } }, 1), false,
    '逐玩家關閉（A/B 用）');
  assert.equal(normalizeDifficulty({ 1: { level: 'hard', lookahead: false } }, 1), 'hard',
    '逐玩家物件形式正規化');
  assert.equal(normalizeDifficulty({ 0: 'hard', 1: 'easy' }, 1), 'easy', '舊形式不變');
  ok('lookahead 開關（預設開/物件關/逐玩家關）');
}

// ---------- 2. clone 獨立性與 rng 可重現 ----------
{
  const g = makeGame(42);
  g._p(0).field.push(inst('a', findSpirit(4000).id));
  g._p(0).hand = [findSpirit(3000).id];
  const before = JSON.stringify(g.players);
  const c1 = cloneGameForLookahead(g, 1234);
  const c2 = cloneGameForLookahead(g, 1234);
  assert.equal(c1.db, g.db, 'db 唯讀共用');
  assert.deepEqual(c1.humanPlayers, [], '模擬中雙方 AI 自動選目標');
  // clone 內大改不影響原局
  c1._p(0).field[0].exhausted = true;
  c1._p(0).hand.push('XXXX');
  c1._p(1).life = 1;
  c1.log.push({ type: 'x' });
  assert.equal(JSON.stringify(g.players), before, 'clone 修改不影響原 game');
  assert.equal(g._p(1).life, 5);
  // 同種子 rng 序列一致、且不消耗原局 rng
  const seq = (rng) => [rng(), rng(), rng()];
  assert.deepEqual(seq(c1.rng), seq(c2.rng), 'clone rng 同種子可重現');
  const gFresh = makeGame(42);
  assert.equal(g.rng(), gFresh.rng(), 'clone 不消耗原局亂數');
  ok('clone 獨立性＋rng 可重現');
}

// ---------- 3. 攻擊 lookahead：真的模擬、不改原局、結果可重現 ----------
{
  const scenario = () => {
    const g = makeGame(7);
    g._p(0).field.push(inst('small', findSpirit(4000).id), inst('big', findSpirit(6000).id));
    g._p(1).field.push(inst('blk', findSpirit(5000).id));
    g.stepIndex = 5; // attack
    return g;
  };
  resetLookaheadStats();
  const g = scenario();
  const snapshot = JSON.stringify({
    players: g.players, winner: g.winner, pendingAttack: g.pendingAttack,
    turnCounter: g.turnCounter, stepIndex: g.stepIndex, log: g.log,
  });
  const pick = aiPickAttacker(g, 0, BIG_BUDGET);
  assert.ok(lookaheadStats.sims >= 2, `應模擬多個候選（sims=${lookaheadStats.sims}）`);
  assert.equal(JSON.stringify({
    players: g.players, winner: g.winner, pendingAttack: g.pendingAttack,
    turnCounter: g.turnCounter, stepIndex: g.stepIndex, log: g.log,
  }), snapshot, 'lookahead 模擬不改原 game');
  // 同局面重跑結果一致
  const pick2 = aiPickAttacker(scenario(), 0, BIG_BUDGET);
  assert.equal(pick?.instance?.uid ?? null, pick2?.instance?.uid ?? null, '同局面決策可重現');
  // 關閉 lookahead 時不模擬、回 baseline（6000 壓過 5000 攔截者）
  resetLookaheadStats();
  const oldPick = aiPickAttacker(scenario(), 0, { level: 'hard', lookahead: false });
  assert.equal(lookaheadStats.sims, 0, 'lookahead:false 不模擬');
  assert.equal(oldPick.instance.uid, 'big', '舊 hard baseline 不變');
  ok('攻擊 lookahead 模擬/不改原局/可重現/可關閉');
}

// ---------- 4. 主要步驟 lookahead：模擬後仍合法完成 ----------
{
  resetLookaheadStats();
  const g = makeGame(9);
  const cheap = findSpirit(3000);
  const big = db.allCards().find((c) => c.type === 'spirit' && (c.cost || 0) >= 5
    && c.bpLevels?.[0]?.cores === 1);
  assert.ok(big);
  g._p(0).hand = [cheap.id, big.id];
  g._p(0).reserve = 7; // 只夠召一張（規劃無法全召，才會模擬）
  g._p(1).field.push(inst('opp', findSpirit(6000).id));
  const oppBefore = JSON.stringify(g._p(1).field);
  const actions = aiRunMainStep(g, 0, BIG_BUDGET);
  assert.ok(lookaheadStats.decisions >= 1 && lookaheadStats.sims >= 2,
    `主要步驟應模擬候選（decisions=${lookaheadStats.decisions}, sims=${lookaheadStats.sims}）`);
  assert.ok(actions.length >= 1 && g._p(0).field.length >= 1, '模擬後照常召喚');
  assert.equal(JSON.stringify(g._p(1).field), oppBefore, '模擬不改對手場面');
  assert.equal(g.winner, null);
  ok('主要步驟 lookahead 模擬後合法完成');
}

// ---------- 5. 小樣本鏡像對打（lookahead vs 舊 hard）能完成 ----------
{
  const old = { level: 'hard', lookahead: false };
  const play = (diffMap, deck, seed) => {
    const g = new Game([deck, deck], db, { seed, aiDifficulties: { 0: 'hard', 1: 'hard' } });
    g.start();
    let safety = 0;
    while (g.winner === null && safety++ < 3000) {
      const a = g.activePlayerIndex;
      if (g.currentStep === 'main' || g.currentStep === 'main2') aiRunMainStep(g, a, diffMap);
      else if (g.currentStep === 'attack') aiRunAttackStep(g, a, diffMap);
      if (g.winner !== null) break;
      g.nextStep();
    }
    return g.winner;
  };
  resetLookaheadStats();
  const t0 = Date.now();
  let laWins = 0;
  for (let i = 0; i < 2; i++) {
    const deck = standard[i % standard.length];
    if (play({ 0: 'hard', 1: old }, deck, 5000 + i) === 0) laWins++;
    if (play({ 0: old, 1: 'hard' }, deck, 5000 + i) === 1) laWins++;
  }
  const msPerGame = Math.round((Date.now() - t0) / 4);
  console.log(`   （小樣本 4 場 lookahead 勝 ${laWins}，${msPerGame}ms/場，`
    + `sims=${lookaheadStats.sims} overrides=${lookaheadStats.overrides}）`);
  assert.ok(lookaheadStats.sims > 0, '對打中確實使用 lookahead');
  ok('小樣本鏡像對打完成（勝率量測見批次回報）');
}

// ---------- 6. 計時器格式化 ----------
{
  assert.equal(formatClock(0), '00:00');
  assert.equal(formatClock(59_999), '00:59');
  assert.equal(formatClock(60_000), '01:00');
  assert.equal(formatClock(61_000), '01:01');
  assert.equal(formatClock(3_661_000), '1:01:01');
  assert.equal(formatClock(-5), '00:00');
  assert.equal(formatClock(NaN), '00:00');
  assert.equal(SLOW_TURN_MS, 60_000);
  assert.equal(VERY_SLOW_TURN_MS, 120_000);
  ok('計時器 mm:ss 格式化');
}

// ---------- 7. 計時器累計/換思考方/換回合 ----------
{
  const t = createMatchTimer();
  timerObserve(t, { turnNumber: 1, activePlayer: 0, winner: null }, 0);
  let snap = timerSnapshot(t, 30_000);
  assert.equal(snap.turnElapsedMs, 30_000);
  assert.deepEqual(snap.totalsMs, [30_000, 0]);
  assert.equal(snap.thinkingPlayer, 0);
  // Flash/攔截決策換思考方：累計入帳、本回合計時不歸零
  timerObserve(t, { turnNumber: 1, activePlayer: 0, thinkingPlayer: 1, winner: null }, 45_000);
  snap = timerSnapshot(t, 55_000);
  assert.deepEqual(snap.totalsMs, [45_000, 10_000], '每方累計思考時間');
  assert.equal(snap.turnElapsedMs, 55_000, '本回合計時持續');
  assert.equal(snap.segmentElapsedMs, 10_000, '思考段計時歸零重算');
  // 換回合：本回合計時歸零、累計保留
  timerObserve(t, { turnNumber: 2, activePlayer: 1, winner: null }, 60_000);
  snap = timerSnapshot(t, 75_000);
  assert.equal(snap.turnElapsedMs, 15_000);
  assert.deepEqual(snap.totalsMs, [45_000, 30_000]);
  // 對局結束凍結
  timerObserve(t, { turnNumber: 2, activePlayer: 1, winner: 1 }, 80_000);
  snap = timerSnapshot(t, 999_000);
  assert.equal(snap.finished, true);
  assert.deepEqual(snap.totalsMs, [45_000, 35_000], '結束後累計凍結');
  assert.equal(snap.slowLevel, 0);
  ok('計時器累計/換思考方/換回合/結束凍結');
}

// ---------- 8. 慢速提醒門檻/關閉/升級再跳/觀戰不跳 ----------
{
  const t = createMatchTimer();
  timerObserve(t, { turnNumber: 3, activePlayer: 0, winner: null }, 0);
  assert.equal(slowReminder(t, 59_000, 0), null, '60 秒內不提醒');
  assert.equal(slowReminder(t, 61_000, 1), null, '不是自己思考不提醒');
  assert.equal(slowReminder(t, 61_000, null), null, '觀戰不提醒');
  const r1 = slowReminder(t, 61_000, 0);
  assert.equal(r1.level, 1);
  assert.match(r1.text, /僅提醒，不會判負/);
  timerDismiss(t, 61_000);
  assert.equal(slowReminder(t, 90_000, 0), null, '關閉後同等級不重跳');
  const r2 = slowReminder(t, 121_000, 0);
  assert.equal(r2.level, 2, '升到強提醒再跳');
  // 換回合後提醒狀態重置
  timerObserve(t, { turnNumber: 4, activePlayer: 1, winner: null }, 130_000);
  timerObserve(t, { turnNumber: 5, activePlayer: 0, winner: null }, 140_000);
  assert.equal(slowReminder(t, 201_000, 0).level, 1, '新回合重新提醒');
  ok('慢速提醒 60s/120s/可關閉/升級再跳');
}

// ---------- 9. 思考方推導（效果選目標 > Flash > 攔截 > 回合玩家） ----------
{
  assert.equal(thinkingPlayerOf({ activePlayerIndex: 0, winner: null }), 0);
  assert.equal(thinkingPlayerOf({
    activePlayerIndex: 0, winner: null, pendingAttack: { flashPhase: 'block' },
  }), 1, '攔截決定是防守方思考');
  assert.equal(thinkingPlayerOf({
    activePlayerIndex: 0, winner: null,
    pendingAttack: { flashPhase: 'preBlock', flashPriority: 1 },
  }), 1, 'Flash 優先權方思考');
  assert.equal(thinkingPlayerOf({
    activePlayerIndex: 0, winner: null,
    pendingAttack: { flashPhase: 'postBlock', flashPriority: 0 },
    pendingEffectChoice: { playerIdx: 1 },
  }), 1, '效果選目標優先');
  ok('思考方推導');
}

// ---------- 10. UI 接線靜態稽核 ----------
{
  const playUi = readFileSync(join(__dirname, '../../client/js/playUI.js'), 'utf-8');
  const css = readFileSync(join(__dirname, '../../client/css/style.css'), 'utf-8');
  assert.ok(playUi.includes("from './matchTimer.js'"), 'playUI 匯入 matchTimer');
  assert.ok(playUi.includes('ensureOnlineTimer(net, state, viewer, spectator, fx)'),
    '線上 board 接計時器');
  assert.ok(playUi.includes('id="match-timer-chip"'), '計時 chip 顯示');
  assert.ok(playUi.includes('id="match-slow-dismiss"'), '慢速提醒可關閉');
  assert.ok(playUi.includes('stopOnlineTimer()'), '離開對局清理 interval');
  assert.ok(css.includes('.match-timer-chip'), '計時 chip 樣式');
  assert.ok(css.includes('.match-slow-banner--strong'), '強提醒樣式');
  assert.ok(css.includes('.match-slow-banner--hidden'), '提醒隱藏樣式');
  ok('線上計時器 UI 接線（靜態稽核）');
}

console.log(`\n全部通過（${passed} 組）`);
