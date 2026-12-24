// 改進批次19 AI/覆蓋率測試：
// 1. 卡片層級完整解析：無效果文素體卡計完整，97.2% -> 99.97%
//    （4 張 Q&A 污染卡維持未解析，不灌水）
// 2. 評估函數：效果價值排序、場面評估方向
// 3. 困難 AI 情境：無目標不浪費移除魔法、爆發無目標先留著
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import { effectCoverage, parseCardEffects } from '../../shared/engine/effects.js';
import {
  aiRunMainStep, aiDecideBurstActivation, evaluateBoard, effectClauseValue,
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

// ---------- 1. 卡片層級完整解析 ----------
{
  const poolIds = new Set(load('cards.json').cards.map((c) => c.id));
  const real = db.allCards().filter((c) => poolIds.has(c.id) && !c.id.startsWith('DEMO')); // 批次19口徑：原卡池（補充包覆蓋率見批次32/33）
  const r = effectCoverage(real);
  const cardPct = 100 * r.cardFull / real.length;
  console.log(`   （卡片完整 ${r.cardFull}/${real.length} = ${cardPct.toFixed(2)}%，無效果文 ${r.cardNoText}，未解析 ${r.cardNone}）`);
  assert.ok(cardPct > 99.9, `卡片完整率 ${cardPct.toFixed(2)}% > 99.9%（舊口徑 97.2%）`);
  assert.equal(r.cardNone, 4, 'Q&A 污染 4 張維持未解析');
  assert.ok(r.cardNoText >= 400, '無效果文素體卡照實計數');
  assert.equal(r.clausePartial, 0);
  ok('卡片層級完整解析 97.2% -> 99.97%');
}

// ---------- 2. 效果價值排序 ----------
{
  const cards = db.allCards().filter((c) => !c.id.startsWith('DEMO'));
  const withAction = (type) => cards.find((c) => c.type === 'spirit'
    && parseCardEffects(c).some((cl) => cl.actions.some((a) => a.type === type)));
  const destroyCard = withAction('destroy');
  const drawCard = withAction('draw');
  const vanilla = cards.find((c) => c.type === 'spirit' && !(c.text || '').trim());
  assert.ok(destroyCard && drawCard && vanilla);
  assert.ok(effectClauseValue(destroyCard) > effectClauseValue(vanilla),
    '破壞效果價值 > 素體');
  assert.equal(effectClauseValue(vanilla), 0);
  assert.ok(effectClauseValue(drawCard) > 0);
  ok('效果動作價值排序（破壞/抽牌 > 素體）');
}

// ---------- 3. 場面評估方向 ----------
{
  const g = new Game([standard[0], standard[1]], db, {});
  g.start();
  for (const p of g.players) { p.field = []; p.hand = []; p.life = 5; p.reserve = 4; }
  const base = evaluateBoard(g, 0);
  assert.ok(Math.abs(base) < 0.01, `對稱場面評估近 0（${base}）`);
  const spirit = db.allCards().find((c) => c.type === 'spirit' && (c.bp || 0) >= 4000);
  g.players[0].field.push(inst('a', spirit.id, [1, 1, 1]));
  assert.ok(evaluateBoard(g, 0) > base + 2, '我方多一隻精靈評估上升');
  assert.ok(evaluateBoard(g, 1) < -2, '對手視角評估下降');
  g.players[1].life = 1;
  assert.ok(evaluateBoard(g, 0) > base + 6, '對手生命告急評估大幅上升');
  ok('場面評估方向（場面/生命）');
}

// ---------- 4. 無目標不浪費移除魔法 ----------
{
  // 找一張只有 [メイン] 破壞效果的魔法
  const removal = db.allCards().find((c) => c.type === 'magic' && !c.id.startsWith('DEMO')
    && parseCardEffects(c).some((cl) => cl.kind === 'magicMain'
      && cl.actions.some((a) => a.type === 'destroy'))
    && !parseCardEffects(c).some((cl) => cl.kind === 'magicMain'
      && cl.actions.some((a) => ['draw', 'search', 'summonFree'].includes(a.type))));
  assert.ok(removal, '找不到主要步驟破壞魔法');
  const mkGame = (oppField) => {
    const g = new Game([standard[0], standard[1]], db, { aiDifficulties: { 0: 'hard' } });
    g.start();
    for (const p of g.players) {
      p.field = []; p.hand = []; p.burstZone = []; p.soulStateZone = [];
      p.mirageZone = []; p.reserve = 10; p.life = 5;
    }
    g.players[0].hand = [removal.id];
    g.players[1].field = oppField;
    g.activePlayerIndex = 0;
    g.stepIndex = 2; // main（依 TURN_STEPS 順序，失敗時下方斷言會抓到）
    return g;
  };
  // 對手空場：不打，留著
  let g = mkGame([]);
  if (g.currentStep !== 'main') {
    // 步驟索引不同時直接找 main 的索引
    while (g.currentStep !== 'main' && g.stepIndex < 10) g.stepIndex++;
  }
  aiRunMainStep(g, 0, 'hard');
  assert.ok(g.players[0].hand.includes(removal.id), '對手空場不浪費破壞魔法');
  ok('困難 AI 無目標保留移除魔法');
}

// ---------- 5. 爆發無目標先留著 ----------
{
  const burstCard = db.allCards().find((c) => !c.id.startsWith('DEMO')
    && parseCardEffects(c).some((cl) => cl.kind === 'burst'
      && cl.actions.length > 0
      && cl.actions.every((a) => ['destroy', 'bounce', 'exhaust', 'coreRemove'].includes(a.type))));
  assert.ok(burstCard, '找不到純移除爆發卡');
  const g = new Game([standard[0], standard[1]], db, { aiDifficulties: { 0: 'hard' } });
  g.start();
  for (const p of g.players) { p.field = []; p.hand = []; p.burstZone = []; }
  g.players[0].burstZone = [{ uid: 'burst1', cardId: burstCard.id }];
  g.pendingBurstHint = { ownerIdx: 0, uids: ['burst1'] };
  const activated = aiDecideBurstActivation(g, 0, ['burst1'], 'hard');
  assert.deepEqual(activated, [], '對手空場不空發移除爆發');
  assert.equal(g.players[0].burstZone.length, 1, '爆發仍留在爆發區');
  ok('困難 AI 爆發無目標先保留');
}

console.log(`\n全部通過（${passed} 組）`);
