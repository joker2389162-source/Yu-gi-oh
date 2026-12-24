// 改進批次21 A 組測試：困難 AI 戰鬥 lookahead（攔截/Flash 決策模擬）。
// A/B 勝率量測不在此檔跑滿（每場約 2-3 秒）：整合時以標準+永恆預組
// 輪替、先後攻交替 300 場量測（新版 vs combatLookahead:false 的批次20
// 口徑），數字見批次21 回報；此檔只跑小樣本確認能完成對局。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import {
  aiRunMainStep, aiRunAttackStep, aiDecideBlockForOpponent, aiRunFlashWindows,
  lookaheadEnabled, combatLookaheadEnabled, lookaheadStats, resetLookaheadStats,
} from '../../shared/engine/ai.js';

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
function makeGame({ seed = 1, humans = [] } = {}) {
  const g = new Game([standard[0], standard[1]], db, {
    seed, humanPlayers: humans, aiDifficulties: { 0: 'hard', 1: 'hard' },
  });
  g.start();
  for (const p of g.players) {
    p.field = []; p.hand = []; p.burstZone = []; p.soulStateZone = []; p.mirageZone = [];
    p.life = 5; p.reserve = 8; p.coreTrash = 0;
  }
  g.activePlayerIndex = 0;
  g.stepIndex = 5; // attack
  return g;
}
const BIG_BUDGET = { level: 'hard', lookaheadBudgetMs: 60_000 };
const BATCH20 = { level: 'hard', combatLookahead: false }; // 只關戰鬥模擬
const NO_LOOKAHEAD = { level: 'hard', lookahead: false }; // 全關（批次19 舊 hard）

// ---------- 1. combatLookahead 開關形式 ----------
{
  assert.equal(combatLookaheadEnabled('hard', 0), true, 'hard 預設開戰鬥模擬');
  assert.equal(combatLookaheadEnabled('normal', 0), false);
  assert.equal(combatLookaheadEnabled(BATCH20, 0), false, 'combatLookahead:false 只關戰鬥');
  assert.equal(lookaheadEnabled(BATCH20, 0), true, '批次20 主步驟/攻擊模擬仍開');
  assert.equal(combatLookaheadEnabled(NO_LOOKAHEAD, 0), false, 'lookahead:false 全關');
  assert.equal(combatLookaheadEnabled(
    { 0: 'hard', 1: { level: 'hard', combatLookahead: false } }, 0), true);
  assert.equal(combatLookaheadEnabled(
    { 0: 'hard', 1: { level: 'hard', combatLookahead: false } }, 1), false,
    '逐玩家關戰鬥模擬（A/B 用）');
  ok('combatLookahead 開關（預設開/只關戰鬥/全關/逐玩家）');
}

// ---------- 2. 攔截模擬保命：雙符號致命攻擊用小怪擋、保留大怪 ----------
function lethalBlockScenario() {
  const g = makeGame();
  g._p(0).field.push(inst('atk', findSpirit(10000).id, [1], { symbolBonus: 1 }));
  g._p(1).field.push(inst('big', findSpirit(9000).id), inst('small', findSpirit(2000).id));
  g._p(1).life = 2; // 不攔截吃 2 點直接輸
  g.declareAttack(0, 'atk');
  g.pendingAttack.flashPhase = 'block';
  return g;
}
{
  resetLookaheadStats();
  const g = lethalBlockScenario();
  const decksBefore = JSON.stringify(g.players.map((p) => p.deck));
  const handsBefore = JSON.stringify(g.players.map((p) => p.hand));
  const r = aiDecideBlockForOpponent(g, 1, BIG_BUDGET);
  assert.equal(r.blockerUid, 'small', '模擬後仍選小怪擋致命攻擊、保留大怪');
  assert.ok(lookaheadStats.combatDecisions >= 1 && lookaheadStats.sims >= 2,
    `應模擬多個攔截候選（combat=${lookaheadStats.combatDecisions}, sims=${lookaheadStats.sims}）`);
  assert.equal(g._p(1).life, 2, '保住生命');
  assert.ok(g._p(1).field.some((c) => c.uid === 'big'), '大怪還在場上');
  // 模擬不污染真實 game：牌庫/手牌/humanPlayers 不變，log 只多真實宣告
  assert.equal(JSON.stringify(g.players.map((p) => p.deck)), decksBefore, '模擬不動牌庫');
  assert.equal(JSON.stringify(g.players.map((p) => p.hand)), handsBefore, '模擬不動手牌');
  assert.deepEqual(g.humanPlayers, [], '模擬不改真實 humanPlayers');
  // 同局面重跑結果一致（clone rng 固定種子）
  const r2 = aiDecideBlockForOpponent(lethalBlockScenario(), 1, BIG_BUDGET);
  assert.equal(r2.blockerUid, 'small', '同局面決策可重現');
  // 模擬不消耗原局亂數：與關閉戰鬥模擬執行同一步後 rng 序列一致
  const gOff = lethalBlockScenario();
  aiDecideBlockForOpponent(gOff, 1, BATCH20);
  assert.equal(g.rng(), gOff.rng(), '戰鬥模擬不消耗原局亂數');
  // 候選上限：lookaheadCandidates:2 時最多模擬 2 個候選
  resetLookaheadStats();
  aiDecideBlockForOpponent(lethalBlockScenario(), 1,
    { level: 'hard', lookaheadBudgetMs: 60_000, lookaheadCandidates: 2 });
  assert.ok(lookaheadStats.sims <= 2, `候選上限生效（sims=${lookaheadStats.sims}）`);
  ok('攔截模擬保命/不污染/可重現/候選上限');
}

// ---------- 3. 攔截模擬推翻啟發式：攔截＋Flash B 破壞組合 ----------
// 防守方小怪 2000、攻擊者 6000、手上有費6「破壞疲勞對手精靈」Flash。
// 啟發式只看 chump 成本 > 吃 1 點傷害，選擇不攔截；模擬看到
// 「攔截 → Flash B 破壞攻擊者（疲勞中）→ 小怪存活」明顯較好。
function blockFlashComboScenario() {
  const g = makeGame({ humans: [0] }); // PvE：Flash B 窗口真實存在
  g._p(0).field.push(inst('atk', findSpirit(6000).id));
  g._p(1).field.push(inst('small', findSpirit(2000).id));
  g._p(1).hand = ['BS46-092']; // [フラッシュ] 疲労状態の相手スピリット2体を破壊
  g._p(1).reserve = 8;
  g.declareAttack(0, 'atk');
  g.pendingAttack.flashPhase = 'block';
  return g;
}
{
  resetLookaheadStats();
  const gOff = blockFlashComboScenario();
  assert.equal(aiDecideBlockForOpponent(gOff, 1, BATCH20).blockerUid, null,
    '批次20 啟發式不攔截');
  assert.equal(lookaheadStats.sims, 0, 'combatLookahead:false 不模擬');
  assert.equal(gOff._p(1).life, 4, '吃 1 點傷害');

  resetLookaheadStats();
  const g = blockFlashComboScenario();
  const r = aiDecideBlockForOpponent(g, 1, BIG_BUDGET);
  assert.equal(r.blockerUid, 'small', '模擬發現攔截＋Flash B 組合，改為攔截');
  assert.ok(lookaheadStats.overridesByKind.blockOther >= 1, '記錄 blockOther 推翻');
  aiRunFlashWindows(g, [1], BIG_BUDGET); // Flash B：防守方用破壞 Flash
  assert.ok(!g._p(1).hand.includes('BS46-092'), 'Flash B 使用破壞魔法');
  if (g.pendingAttack?.flashPhase === 'postBlock') {
    g.passFlash(0); // 人類攻擊方放棄
    aiRunFlashWindows(g, [1], BIG_BUDGET);
  }
  assert.equal(g._p(1).life, 5, '生命未受損');
  assert.ok(!g._p(0).field.some((c) => c.uid === 'atk'), '攻擊者被破壞');
  assert.ok(g._p(1).field.some((c) => c.uid === 'small'), '小怪存活');
  ok('攔截模擬推翻啟發式（攔截＋Flash B 破壞組合）');
}

// ---------- 4. 激突必須攔截：模擬候選不含不攔截 ----------
{
  const g = makeGame();
  // 攻擊者挑無「攻擊時破壞」效果的 BP9000，避免宣告攻擊先清掉小攔截者
  const clashAtk = db.allCards().find((c) => c.type === 'spirit'
    && c.bpLevels?.[0]?.bp === 9000 && c.bpLevels[0].cores === 1
    && !/破壊する/.test(c.text || ''));
  assert.ok(clashAtk, '找不到無破壞效果的 BP9000 精靈');
  g._p(0).field.push(inst('atk', clashAtk.id, [1], { clash: true }));
  g._p(1).field.push(inst('big', findSpirit(10000).id), inst('small', findSpirit(3000).id));
  g.declareAttack(0, 'atk');
  g.pendingAttack.flashPhase = 'block';
  resetLookaheadStats();
  const r = aiDecideBlockForOpponent(g, 1, BIG_BUDGET);
  assert.equal(r.blockerUid, 'big', '激突時模擬仍選贏交換的大怪攔截');
  assert.ok(lookaheadStats.combatDecisions >= 1, '激突局也有模擬（候選只有攔截者）');
  ok('激突必攔（模擬不產生不攔截）');
}

// ---------- 5. Flash 模擬推翻啟發式：preBlock BP+ 逼退攔截 ----------
// 攻擊者 4000 vs 攔截者 6000，手上有費5 BP+3000。啟發式因「對手可
// 選擇不攔」打折後分數低於門檻而不用；模擬看到用後攻擊者 7000、
// 對手不攔吃傷害（或攔了輸交換），不用則攻擊者被攔截破壞。
function flashUseScenario() {
  const g = makeGame();
  g._p(0).field.push(inst('atk', findSpirit(4000).id));
  g._p(1).field.push(inst('blk', findSpirit(6000).id));
  g._p(0).hand = ['BS01-128']; // [フラッシュ] スピリット1体をBP+3000
  g._p(0).reserve = 6;
  g.declareAttack(0, 'atk');
  g.passFlash(1); // 防守方放棄 Flash A，輪到攻擊方
  return g;
}
{
  for (const diff of [BATCH20, NO_LOOKAHEAD]) {
    resetLookaheadStats();
    const g = flashUseScenario();
    aiRunFlashWindows(g, [0], diff);
    assert.ok(g._p(0).hand.includes('BS01-128'),
      `${JSON.stringify(diff)} 啟發式保留 Flash（舊路徑不變）`);
    assert.equal(lookaheadStats.sims, 0, '關閉時不模擬');
  }
  resetLookaheadStats();
  const g = flashUseScenario();
  const oppHandBefore = JSON.stringify(g._p(1).hand);
  aiRunFlashWindows(g, [0], BIG_BUDGET);
  assert.ok(!g._p(0).hand.includes('BS01-128'), '模擬後改為使用 Flash');
  assert.ok(lookaheadStats.overridesByKind.flashUse >= 1, '記錄 flashUse 推翻');
  assert.equal(JSON.stringify(g._p(1).hand), oppHandBefore, '模擬不動對手手牌');
  assert.deepEqual(g.humanPlayers, [], '模擬不改真實 humanPlayers');
  ok('Flash 模擬推翻啟發式（不用→用）/關閉時舊路徑不變');
}

// ---------- 6. Flash 模擬換卡：便宜 BP+ 已足夠，保留貴的破壞 ----------
// 防守方攔截者 3000 vs 攻擊者 4000，手上有費5破壞（BP5000以下）與
// 費4 攔截中 BP+3000。啟發式選分數高的破壞；模擬看到 BP+ 後攔截者
// 6000 一樣贏交換，還能把破壞留到之後。
{
  function flashOtherScenario() {
    const g = makeGame({ humans: [0] });
    g._p(0).field.push(inst('atk', findSpirit(4000).id));
    g._p(1).field.push(inst('blk', findSpirit(3000).id));
    g._p(1).hand = ['26RBS01-110', 'BS01-145']; // 破壞費5 / 攔截中BP+3000費4
    g._p(1).reserve = 8;
    g.declareAttack(0, 'atk'); // Flash A 防守方先
    return g;
  }
  const gOff = flashOtherScenario();
  aiRunFlashWindows(gOff, [1], BATCH20);
  assert.ok(!gOff._p(1).hand.includes('26RBS01-110')
    && gOff._p(1).hand.includes('BS01-145'), '批次20 啟發式用破壞 Flash');

  resetLookaheadStats();
  const g = flashOtherScenario();
  aiRunFlashWindows(g, [1], BIG_BUDGET);
  assert.ok(g._p(1).hand.includes('26RBS01-110')
    && !g._p(1).hand.includes('BS01-145'), '模擬改用便宜 BP+、保留破壞');
  assert.ok(lookaheadStats.overridesByKind.flashOther >= 1, '記錄 flashOther 推翻');
  ok('Flash 模擬換卡（貴破壞→便宜 BP+）');
}

// ---------- 7. 預算歸零退回啟發式（不模擬、不卡死） ----------
{
  resetLookaheadStats();
  const g = flashUseScenario();
  aiRunFlashWindows(g, [0], { level: 'hard', lookaheadBudgetMs: 0 });
  assert.ok(g._p(0).hand.includes('BS01-128'), '預算 0 時 Flash 決策退回啟發式');
  assert.equal(lookaheadStats.sims, 0, '預算 0 不跑模擬');
  assert.equal(lookaheadStats.combatDecisions, 0);

  resetLookaheadStats();
  const g2 = blockFlashComboScenario();
  const r = aiDecideBlockForOpponent(g2, 1, { level: 'hard', lookaheadBudgetMs: 0 });
  assert.equal(r.blockerUid, null, '預算 0 時攔截決策退回啟發式');
  assert.equal(lookaheadStats.sims, 0);
  ok('預算歸零退回啟發式');
}

// ---------- 8. 小樣本整場對打（雙方新版）能完成且確實模擬 ----------
{
  const play = (deck, seed) => {
    const g = new Game([deck, deck], db, { seed, aiDifficulties: { 0: 'hard', 1: 'hard' } });
    g.start();
    let safety = 0;
    while (g.winner === null && safety++ < 3000) {
      const a = g.activePlayerIndex;
      if (g.currentStep === 'main' || g.currentStep === 'main2') aiRunMainStep(g, a, { 0: 'hard', 1: 'hard' });
      else if (g.currentStep === 'attack') aiRunAttackStep(g, a, { 0: 'hard', 1: 'hard' });
      if (g.winner !== null) break;
      assert.ok(!g.pendingAttack && !g.pendingEffectChoice, '不應卡在待決策狀態');
      g.nextStep();
    }
    return g.winner;
  };
  resetLookaheadStats();
  const t0 = Date.now();
  for (let i = 0; i < 2; i++) {
    const winner = play(standard[i % standard.length], 21000 + i);
    assert.ok(winner === 0 || winner === 1, '對局應分出勝負');
  }
  console.log(`   （小樣本 2 場 ${Math.round((Date.now() - t0) / 2)}ms/場，`
    + `combatDecisions=${lookaheadStats.combatDecisions} sims=${lookaheadStats.sims} `
    + `overrides=${JSON.stringify(lookaheadStats.overridesByKind)}）`);
  assert.ok(lookaheadStats.combatDecisions > 0, '對打中確實使用戰鬥模擬');
  ok('小樣本整場對打完成（勝率量測見批次回報）');
}

console.log(`\n全部通過（${passed} 組）`);
