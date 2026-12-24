// AI 三級難度測試：簡單（放水）／普通（原行為）／困難（規劃與交換計算）。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import {
  aiRunMainStep, aiRunAttackStep, aiPickAttacker, aiDecideBlockForOpponent,
  aiRunFlashWindows, aiDecideBurstActivation, normalizeDifficulty, AI_DIFFICULTIES,
} from '../../shared/engine/ai.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const db = createCardDatabase({ cardsData: { cards: [...load('cards.json').cards, ...load('cards-supplement.json').cards] }, setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData: load('symbols.json') });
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
function makeGame(aiDifficulties = {}) {
  const g = new Game([standard[0], standard[1]], db, { aiDifficulties });
  g.start();
  for (const p of g.players) {
    p.field = []; p.hand = []; p.burstZone = []; p.soulStateZone = []; p.mirageZone = [];
    p.life = 5; p.reserve = 5; p.coreTrash = 0;
  }
  g.activePlayerIndex = 0;
  g.stepIndex = 4; // main
  return g;
}

// 1. 難度參數正規化（字串／逐玩家物件／level+rng／非法值退回普通）
{
  assert.deepEqual(AI_DIFFICULTIES, ['easy', 'normal', 'hard']);
  assert.equal(normalizeDifficulty('hard', 1), 'hard');
  assert.equal(normalizeDifficulty({ 0: 'hard', 1: 'easy' }, 1), 'easy');
  assert.equal(normalizeDifficulty({ level: 'easy', rng: () => 0 }, 0), 'easy');
  assert.equal(normalizeDifficulty('bogus', 0), 'normal');
  assert.equal(normalizeDifficulty(undefined, 0), 'normal');
  ok('難度參數正規化');
}

// 2. 困難費用曲線/折抵規劃：先召同色便宜卡鋪折抵，兩張都召得出來；
//    普通先召最貴的，核心不夠召第二張。
{
  const cheapRed = '26RBS02-001'; // 費2 赤
  const bigRed = '26RBS01-011'; // 費6 赤 折抵3
  for (const [diff, expectedField] of [['hard', 3], ['normal', 2]]) {
    const g = makeGame({ 0: diff });
    g._p(0).field.push(inst('seed', findSpirit(3000).id)); // 赤精靈提供折抵
    g._p(0).hand = [bigRed, cheapRed];
    g._p(0).reserve = 7;
    aiRunMainStep(g, 0, diff);
    assert.equal(g._p(0).field.length, expectedField, `${diff} 場上應有 ${expectedField} 張`);
  }
  ok('困難折抵規劃先鋪便宜同色卡（普通只召大卡）');
}

// 3. 困難保留 Flash 魔法到 Flash 時機；普通在主要步驟就打掉
{
  const flashMagic = 'BS01-145'; // [フラッシュ] BP+3000 費4
  const gHard = makeGame({ 0: 'hard' });
  gHard._p(0).field.push(inst('a', findSpirit(4000).id));
  gHard._p(0).hand = [flashMagic];
  gHard._p(0).reserve = 6;
  aiRunMainStep(gHard, 0, 'hard');
  assert.ok(gHard._p(0).hand.includes(flashMagic), '困難應保留 Flash 魔法');

  const gNormal = makeGame({ 0: 'normal' });
  gNormal._p(0).field.push(inst('a', findSpirit(4000).id));
  gNormal._p(0).hand = [flashMagic];
  gNormal._p(0).reserve = 6;
  aiRunMainStep(gNormal, 0, 'normal');
  assert.ok(!gNormal._p(0).hand.includes(flashMagic), '普通維持原行為（主要步驟打掉）');
  ok('困難保留 Flash 魔法、普通維持原行為');
}

// 4. 困難 Flash 時機判斷：能翻盤才用、已穩贏不用；簡單少用 Flash
{
  const flashMagic = 'BS01-145';
  function flashScenario(blockerBp, attackerBp) {
    const g = makeGame({ 1: 'hard' });
    g._p(0).field.push(inst('atk', findSpirit(attackerBp).id));
    g._p(1).field.push(inst('blk', findSpirit(blockerBp).id));
    g._p(1).hand = [flashMagic];
    g._p(1).reserve = 6;
    g.stepIndex = 5; // attack
    g.declareAttack(0, 'atk');
    assert.equal(g.pendingAttack.flashPriority, 1);
    return g;
  }
  // 攔截者 4000 vs 攻擊者 6000：BP+3000 能翻盤，困難使用
  const g1 = flashScenario(4000, 6000);
  aiRunFlashWindows(g1, [1], 'hard');
  assert.ok(!g1._p(1).hand.includes(flashMagic), '困難應在能翻盤時使用 Flash');
  // 攔截者 9000 vs 攻擊者 3000：已穩贏，困難保留
  const g2 = flashScenario(9000, 3000);
  aiRunFlashWindows(g2, [1], 'hard');
  assert.ok(g2._p(1).hand.includes(flashMagic), '困難不應浪費 Flash 在穩贏戰鬥');
  // 簡單：多半放棄 Flash（rng 固定小值）
  const g3 = flashScenario(4000, 6000);
  aiRunFlashWindows(g3, [1], { level: 'easy', rng: () => 0.1 });
  assert.ok(g3._p(1).hand.includes(flashMagic), '簡單應少用 Flash');
  ok('Flash 時機判斷（困難翻盤才用/穩贏保留、簡單少用）');
}

// 5. 困難攻擊交換計算：不做虧本攻擊、致命時全軍壓上；普通照攻
{
  const g = makeGame({ 0: 'hard' });
  g._p(0).field.push(inst('atk', findSpirit(4000).id));
  g._p(1).field.push(inst('blk', findSpirit(6000).id));
  g.stepIndex = 5;
  assert.equal(aiPickAttacker(g, 0, 'hard'), null, '困難不應拿 4000 撞 6000 攔截者');
  assert.ok(aiPickAttacker(g, 0, 'normal'), '普通維持原行為（0.6 倍門檻照攻）');

  // 致命：對手生命1、兩隻攻擊者一隻攔截者，未攔截傷害足以致命
  const g2 = makeGame({ 0: 'hard' });
  g2._p(0).field.push(inst('a1', findSpirit(4000).id), inst('a2', findSpirit(3000).id));
  g2._p(1).field.push(inst('blk', findSpirit(6000).id));
  g2._p(1).life = 1;
  g2.stepIndex = 5;
  assert.ok(aiPickAttacker(g2, 0, 'hard'), '困難致命時應攻擊');
  ok('困難攻擊交換/致命判斷');
}

// 6. 簡單攻擊放水且不卡死（放棄有記憶，逐隻詢問不會無限迴圈）
{
  const g = makeGame({ 0: 'easy' });
  g._p(0).field.push(inst('atk', findSpirit(4000).id));
  g.stepIndex = 5;
  const decline = { level: 'easy', rng: () => 0.1 };
  assert.equal(aiPickAttacker(g, 0, decline), null);
  assert.equal(aiPickAttacker(g, 0, decline), null, '放棄後不應反覆抽中同一隻');
  const g2 = makeGame({ 0: 'easy' });
  g2._p(0).field.push(inst('atk', findSpirit(4000).id));
  g2.stepIndex = 5;
  assert.ok(aiPickAttacker(g2, 0, { level: 'easy', rng: () => 0.99 }), '簡單仍會攻擊');
  ok('簡單攻擊隨機放水且不卡死');
}

// 7. 攔截交換：困難用小怪 chump 擋雙符號大怪（保留大怪）；
//    普通用最大怪去換；簡單常不攔、激突必須攔
{
  function blockScenario() {
    const g = makeGame({ 1: 'hard' });
    g._p(0).field.push(inst('atk', findSpirit(10000).id, [1], { symbolBonus: 1 })); // 雙符號
    g._p(1).field.push(inst('big', findSpirit(9000).id), inst('small', findSpirit(2000).id));
    g.stepIndex = 5;
    g.declareAttack(0, 'atk');
    g.pendingAttack.flashPhase = 'block';
    return g;
  }
  const gHard = blockScenario();
  assert.equal(aiDecideBlockForOpponent(gHard, 1, 'hard').blockerUid, 'small',
    '困難應以小怪擋雙符號攻擊、保留大怪');
  const gNormal = blockScenario();
  assert.equal(aiDecideBlockForOpponent(gNormal, 1, 'normal').blockerUid, 'big',
    '普通維持原行為（用最大怪換）');
  const gEasy = blockScenario();
  assert.equal(aiDecideBlockForOpponent(gEasy, 1, { level: 'easy', rng: () => 0.1 }).blockerUid, null,
    '簡單常不攔截');
  const gClash = blockScenario();
  gClash._p(0).field[0].clash = true;
  assert.ok(aiDecideBlockForOpponent(gClash, 1, { level: 'easy', rng: () => 0.1 }).blockerUid,
    '激突時簡單也必須攔截（合法操作）');
  ok('攔截交換計算（困難 chump/普通原行為/簡單放水/激突必攔）');
}

// 8. 困難主要步驟二補場升級：貼核心跨 BP 門檻；普通不貼
{
  const card = findSpirit(3000); // Lv1 BP3000(1核) Lv2 BP5000(3核)
  const g = makeGame({ 0: 'hard' });
  g._p(0).field.push(inst('a', card.id, [1]));
  g._p(0).reserve = 4;
  g.stepIndex = 6; // main2
  aiRunMainStep(g, 0, 'hard');
  assert.equal(g.effectiveBp(g._p(0).field[0]), 5000, '困難應貼核心升級到 Lv2');

  const g2 = makeGame({ 0: 'normal' });
  g2._p(0).field.push(inst('a', card.id, [1]));
  g2._p(0).reserve = 4;
  g2.stepIndex = 6;
  aiRunMainStep(g2, 0, 'normal');
  assert.equal(g2.effectiveBp(g2._p(0).field[0]), 3000, '普通維持原行為（不貼核心）');
  ok('困難主要步驟二貼核心升級');
}

// 9. 困難回收場上多餘核心湊召喚費用
{
  const g = makeGame({ 0: 'hard' });
  const host = db.allCards().find((c) => c.type === 'spirit' && c.colors?.includes('red')
    && c.bpLevels?.[0]?.bp === 4000 && c.bpLevels?.[1]?.bp === 5000 && c.bpLevels[1].cores === 3);
  assert.ok(host);
  g._p(0).field.push(inst('host', host.id, [1, 1, 1])); // Lv2，多餘 2 核
  g._p(0).hand = ['26RBS01-011']; // 費6，折抵後需 6（含最低核），儲備只有 4
  g._p(0).reserve = 4;
  aiRunMainStep(g, 0, 'hard');
  assert.ok(g._p(0).field.some((c) => c.cardId === '26RBS01-011'),
    '困難應回收多餘核心湊出大卡召喚費用');
  ok('困難回收多餘核心湊費用');
}

// 10. 困難效果目標依威脅度：BP 較低但雙符號+復甦的目標優先於高 BP 疲勞目標
{
  const g = makeGame({ 0: 'hard' });
  g._p(1).field.push(
    inst('tired-big', findSpirit(6000).id, [1], { exhausted: true }),
    inst('fresh-threat', findSpirit(5000).id, [1], { symbolBonus: 1 }),
  );
  const action = { type: 'destroy', side: 'opponent', count: 1 };
  const scoreTired = g._aiCandidateScore(0, action,
    { uid: 'tired-big', cardId: g._p(1).field[0].cardId, bp: 6000, ownerIdx: 1 });
  const scoreFresh = g._aiCandidateScore(0, action,
    { uid: 'fresh-threat', cardId: g._p(1).field[1].cardId, bp: 5000, ownerIdx: 1 });
  assert.ok(scoreFresh > scoreTired, '困難應優先處理高威脅目標而非單看 BP');
  ok('困難效果目標依威脅度選擇');
}

// 11. 爆發：簡單有時不發動（且 hint 不卡住）、困難發動有收益的爆發
{
  const burstCard = db.allCards().find((c) => c.id === 'BS76-007'); // 爆發免費召喚自己
  assert.ok(burstCard);
  const gEasy = makeGame({ 0: 'easy' });
  gEasy._p(0).burstZone.push({ uid: 'b1', cardId: burstCard.id });
  gEasy.pendingBurstHint = { ownerIdx: 0, uids: ['b1'] };
  const activatedEasy = aiDecideBurstActivation(gEasy, 0, ['b1'], { level: 'easy', rng: () => 0.1 });
  assert.deepEqual(activatedEasy, []);
  assert.equal(gEasy.pendingBurstHint, null, '不發動時 hint 應清除不卡住');
  assert.equal(gEasy._p(0).burstZone.length, 1, '爆發卡仍留在爆發區');

  const gHard = makeGame({ 0: 'hard' });
  gHard._p(0).burstZone.push({ uid: 'b1', cardId: burstCard.id });
  gHard._p(0).reserve = 3;
  gHard.pendingBurstHint = { ownerIdx: 0, uids: ['b1'] };
  const activatedHard = aiDecideBurstActivation(gHard, 0, ['b1'], 'hard');
  assert.deepEqual(activatedHard, ['b1']);
  ok('爆發發動判斷（簡單放水/困難發動）');
}

// 12. 三級 AI 互打都能完成對局（不卡死、不拋例外）
{
  function playGame(diffMap, deck) {
    const g = new Game([deck, deck], db, { aiDifficulties: diffMap });
    g.start();
    let safety = 0;
    while (g.winner === null && safety++ < 3000) {
      const active = g.activePlayerIndex;
      if (g.currentStep === 'main' || g.currentStep === 'main2') aiRunMainStep(g, active, diffMap);
      else if (g.currentStep === 'attack') aiRunAttackStep(g, active, diffMap);
      if (g.winner !== null) break;
      g.nextStep();
    }
    return g.winner;
  }
  for (const [a, b] of [['hard', 'easy'], ['normal', 'easy'], ['hard', 'normal'], ['easy', 'easy']]) {
    for (let i = 0; i < 6; i++) {
      const winner = playGame({ 0: a, 1: b }, standard[i % standard.length]);
      assert.notEqual(winner, null, `${a} vs ${b} 第 ${i} 場應完成`);
    }
  }
  ok('三級 AI 互打完成對局（24 場）');
}

// 13. UI 靜態稽核：難度選擇、localStorage 記憶、教學預設簡單、手機按鈕尺寸；
//     線上/本機雙人不受難度影響
{
  const playUi = readFileSync(join(__dirname, '../../client/js/playUI.js'), 'utf-8');
  const css = readFileSync(join(__dirname, '../../client/css/style.css'), 'utf-8');
  assert.ok(playUi.includes('difficulty-btn'), 'PvE 應有難度按鈕');
  assert.ok(playUi.includes('bs_ai_difficulty'), '難度選擇應存 localStorage');
  assert.ok(/aiDifficulty: 'easy', tutorial: true/.test(playUi), '教學對局預設簡單 AI');
  assert.ok(playUi.includes("aiDifficulties: mode === 'pve'"), '難度只給 PvE 的 AI 玩家');
  assert.ok(/\.play-setup \.difficulty-btn \{[^}]*min-height: 52px/.test(css),
    '手機版難度按鈕至少 52px 高');
  const g = new Game([standard[0], standard[1]], db, { humanPlayers: [0, 1] });
  assert.deepEqual(g.aiDifficulties, {}, '線上/雙人預設無 AI 難度（效果選目標原行為）');
  ok('難度 UI/教學預設/手機尺寸/線上不受影響（靜態稽核）');
}

console.log(`\n全部 ${passed} 項 AI 難度測試通過`);
