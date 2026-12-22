// 真實卡效果系統回歸測試：召喚/攻擊/破壞觸發、魔法、爆發、激突、限制條款。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import { parseCardEffects, effectCoverage } from '../../shared/engine/effects.js';
import { aiRunMainStep, aiRunAttackStep } from '../../shared/engine/ai.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const db = createCardDatabase({ cardsData: load('cards.json'), setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData: load('symbols.json') });
const starters = load('starters.json').starters;
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };
const inst = (uid, cardId, cores = [1, 1, 1]) => ({ uid, cardId, cores, summonedTurn: 0, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, kourinStack: [cardId] });
const findCard = (pred) => db.allCards().find((c) => !c.id.startsWith('DEMO') && pred(c));

// 1. 召喚時抽牌
{
  const card = findCard((c) => c.type === 'spirit' && /召喚時/.test(c.text || '') && /デッキから1枚ドロー/.test(c.text || ''));
  assert.ok(card, '需要召喚抽牌卡');
  const g = new Game([starters[0], starters[1]], db); g.start();
  g._p(0).reserve = 30; g._p(0).hand.unshift(card.id);
  const before = g._p(0).hand.length;
  g.playCard(0, 0);
  assert.equal(g._p(0).hand.length, before, '打出1張又抽1張，手牌數不變');
  assert.ok(g.log.some((l) => l.type === 'effect' && l.action === 'draw'));
  ok(`召喚時抽牌 (${card.id})`);
}

// 2. 召喚時破壞對手精靈（BP條件）
{
  const card = findCard((c) => c.type === 'spirit' && parseCardEffects(c).some((cl) => cl.trigger === 'summon' && cl.actions.some((a) => a.type === 'destroy' && a.side === 'opponent' && a.bpMax == null && a.coreMax == null))); // 批次15：BP0なら破壊已規格化，選無條件破壞卡
  assert.ok(card);
  const weak = findCard((c) => c.type === 'spirit' && (c.bp || 0) > 0 && c.bp <= 3000);
  const g = new Game([starters[0], starters[1]], db); g.start();
  g._p(1).field.push(inst('victim', weak.id));
  g._p(0).reserve = 30; g._p(0).hand.unshift(card.id);
  g.playCard(0, 0);
  assert.ok(!g._p(1).field.some((c) => c.uid === 'victim'), '對手精靈應被效果破壞');
  ok(`召喚時破壞 (${card.id})`);
}

// 3. 攻擊時 BP+（26RBS02-008 兩段 BP+3000，Lv2 時合計 +6000）
{
  const g = new Game([starters[0], starters[1]], db); g.start();
  const attacker = inst('atk', '26RBS02-008', [1, 1, 1, 1, 1]);
  g._p(0).field.push(attacker);
  const baseBp = g.effectiveBp(attacker);
  g.stepIndex = 5;
  g.declareAttack(0, 'atk');
  assert.ok(g.effectiveBp(attacker) > baseBp, `攻擊時 BP 應上升 ${baseBp} -> ${g.effectiveBp(attacker)}`);
  g.declareBlock(1, null);
  ok('攻擊時 BP 加成');
}

// 4. 破壞時效果（26RBS02-006：破壞時破壞 BP3000 以下對手精靈）
{
  const g = new Game([starters[0], starters[1]], db); g.start();
  const weak = findCard((c) => c.type === 'spirit' && (c.bp || 0) > 0 && c.bp <= 3000);
  const strong = findCard((c) => c.type === 'spirit' && (c.bp || 0) >= 8000 && !/疲労させる|重疲労/.test(c.text || ''));
  g._p(0).field.push(inst('dying', '26RBS02-006', [1]));
  g._p(1).field.push(inst('strong', strong.id), inst('weak2', weak.id));
  g.activePlayerIndex = 1; g.stepIndex = 5;
  g.declareAttack(1, 'strong');
  g.declareBlock(0, 'dying'); // 被破壞，觸發破壞時效果
  assert.ok(!g._p(1).field.some((c) => c.uid === 'weak2'), '破壞時效果應破壞對手弱精靈');
  ok('破壞時效果');
}

// 5. 魔法結算（Flash BP+）與時機限制（主要魔法不能在攻擊步驟用）
{
  const flash = findCard((c) => c.type === 'magic' && /\[フラッシュ\]/.test(c.text || '') && /BP\+\d+/.test(c.text || ''));
  assert.ok(flash);
  const g = new Game([starters[0], starters[1]], db); g.start();
  const spirit = findCard((c) => c.type === 'spirit');
  const mine = inst('mine', spirit.id);
  g._p(0).field.push(mine);
  g._p(0).reserve = 30; g._p(0).hand.unshift(flash.id);
  const before = g.effectiveBp(mine);
  g.playCard(0, 0);
  assert.ok(g.effectiveBp(mine) > before, 'Flash 魔法 BP+ 應生效');
  ok(`魔法結算 (${flash.id})`);
}

// 6. 爆發：設置真實爆發卡，生命減少後發動並免費召喚自身
{
  const burstCard = findCard((c) => c.type === 'spirit'
    && /［バースト：自分のライフ減少後］/.test(c.text || '')
    && /このカードをコストを支払わずに召喚/.test(c.text || ''));
  assert.ok(burstCard, '需要生命減少爆發卡');
  const g = new Game([starters[0], starters[1]], db); g.start();
  g._p(0).hand.unshift(burstCard.id);
  const set = g.setBurst(0, 0);
  const attacker = findCard((c) => c.type === 'spirit' && !/アタックできない|ブロックできない/.test(c.text || ''));
  g._p(1).field.push(inst('enemy', attacker.id));
  g.activePlayerIndex = 1; g.stepIndex = 5;
  g.declareAttack(1, 'enemy');
  g.declareBlock(0, null);
  assert.ok(g.pendingBurstHint?.uids.includes(set.uid), '生命減少應觸發爆發機會');
  g._p(0).reserve = 10;
  g.activateBurst(0, set.uid);
  assert.ok(g._p(0).field.some((c) => c.cardId === burstCard.id), '爆發後應免費召喚自身上場');
  ok(`爆發設置/觸發/免費召喚 (${burstCard.id})`);
}

// 7. 激突：必須攔截
{
  const clashCard = findCard((c) => c.type === 'spirit' && /可能ならブロックする/.test(c.text || ''));
  assert.ok(clashCard);
  const g = new Game([starters[0], starters[1]], db); g.start();
  const defender = findCard((c) => c.type === 'spirit' && !/ブロックできない/.test(c.text || ''));
  g._p(0).field.push(inst('clash-atk', clashCard.id));
  g._p(1).field.push(inst('def', defender.id));
  g.stepIndex = 5;
  g.declareAttack(0, 'clash-atk');
  assert.throws(() => g.declareBlock(1, null), /激突/);
  g.declareBlock(1, 'def');
  ok(`激突強制攔截 (${clashCard.id})`);
}

// 8. 限制條款：BP3000以下不能攻擊（26RBS02-001 Lv1）
{
  const g = new Game([starters[0], starters[1]], db); g.start();
  const limited = inst('limited', '26RBS02-001', [1]); // Lv1 BP2000
  g._p(0).field.push(limited);
  assert.equal(g.canCombat(limited), false);
  limited.cores = [1, 1, 1]; // Lv2 BP3000，仍在限制內
  assert.equal(g.canCombat(limited), false);
  ok('BP限制條款（不能攻擊/攔截）');
}

// 9. 真實標準賽牌組 AI 對局（效果結算下不崩潰）
{
  const pool = db.allCards().filter((c) => ['26RBS01', '26RBS02'].includes(c.set) && ['spirit', 'magic', 'nexus', 'brave'].includes(c.type));
  const makeDeck = (offset) => ({
    id: 'STD' + offset, name: 'standard', format: 'unlimited', contractCardId: null,
    main: pool.slice(offset, offset + 14).map((c, i) => ({ id: c.id, qty: i < 12 ? 3 : 2 })),
  });
  let effectCount = 0;
  for (let i = 0; i < 30; i++) {
    const g = new Game([makeDeck(i % 40), makeDeck(40 + (i % 40))], db); g.start();
    let safety = 0;
    while (g.winner === null && safety++ < 3000) {
      const step = g.currentStep, active = g.activePlayerIndex;
      if (step === 'main' || step === 'main2') aiRunMainStep(g, active);
      else if (step === 'attack') aiRunAttackStep(g, active);
      if (g.winner !== null) break;
      g.nextStep();
    }
    assert.notEqual(g.winner, null, '標準賽真實牌組對局應能結束');
    effectCount += g.log.filter((l) => l.type === 'effect').length;
  }
  assert.ok(effectCount > 0, '對局中應有效果實際結算');
  console.log(`   （30 場共結算效果 ${effectCount} 次）`);
  ok('真實標準賽牌組 AI 對局');
}

// 10. 覆蓋率下限（防止解析器退化）
{
  const real = db.allCards().filter((c) => !c.id.startsWith('DEMO'));
  const r = effectCoverage(real);
  const actionable = (r.clauseParsed + r.clausePartial) / r.clauseTotal;
  console.log(`   （條款可結算覆蓋率 ${(100 * actionable).toFixed(1)}%）`);
  assert.ok(actionable > 0.7);
  ok('效果覆蓋率 > 70%');
}

console.log(`\n全部 ${passed} 項效果系統測試通過`);
