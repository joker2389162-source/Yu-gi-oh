// 玩家自選效果目標測試：暫停/選擇/略過/多目標/攔截延遲/AI 自動/狀態保密。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import { parseCardEffects } from '../../shared/engine/effects.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const db = createCardDatabase({ cardsData: load('cards.json'), setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData: load('symbols.json') });
const starters = load('starters.json').starters;
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };
const inst = (uid, cardId, cores = [1, 1, 1]) => ({ uid, cardId, cores, summonedTurn: 0, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, kourinStack: [cardId] });
const findCard = (pred) => db.allCards().find((c) => !c.id.startsWith('DEMO') && pred(c));
const summonDestroyCard = () => findCard((c) => c.type === 'spirit'
  && parseCardEffects(c).some((cl) => cl.trigger === 'summon' && cl.actions.some((a) => a.type === 'destroy' && a.side === 'opponent' && (a.count || 1) === 1 && a.bpMax == null && a.coreMax == null))); // 批次15：排除BP0條件破壞
const weakSpirit = () => findCard((c) => c.type === 'spirit' && (c.bp || 0) > 0 && c.bp <= 3000);

// 1. 人類召喚破壞效果：暫停等選目標，選弱的那隻（自動策略會選強的）
{
  const card = summonDestroyCard();
  const g = new Game([starters[0], starters[1]], db, { humanPlayers: [0] }); g.start();
  const weak = weakSpirit();
  const strong = findCard((c) => c.type === 'spirit' && (c.bp || 0) >= 6000);
  g._p(1).field.push(inst('weak', weak.id, [1]), inst('strong', strong.id));
  g._p(0).reserve = 30; g._p(0).hand.unshift(card.id);
  g.playCard(0, 0);
  assert.ok(g.pendingEffectChoice, '應暫停等待選目標');
  assert.equal(g.pendingEffectChoice.candidates.length, 2);
  assert.throws(() => g.nextStep(), /先選擇效果目標/);
  assert.throws(() => g.chooseEffectTarget(1, 'weak'), /不是你/);
  g.chooseEffectTarget(0, 'weak');
  assert.equal(g.pendingEffectChoice, null);
  assert.ok(!g._p(1).field.some((c) => c.uid === 'weak'), '選的那隻被破壞');
  assert.ok(g._p(1).field.some((c) => c.uid === 'strong'), '沒選的那隻留著');
  ok(`人類選目標（召喚破壞 ${card.id}）`);
}

// 2. AI 玩家不暫停，自動選最強目標
{
  const card = summonDestroyCard();
  const g = new Game([starters[0], starters[1]], db, { humanPlayers: [0] }); g.start();
  const weak = weakSpirit();
  const strong = findCard((c) => c.type === 'spirit' && (c.bp || 0) >= 6000);
  g._p(0).field.push(inst('weak', weak.id, [1]), inst('strong', strong.id));
  g._p(1).reserve = 30; g._p(1).hand.unshift(card.id);
  g.playCard(1, 0);
  assert.equal(g.pendingEffectChoice, null, 'AI 不應暫停');
  assert.ok(!g._p(0).field.some((c) => c.uid === 'strong'), 'AI 自動破壞最強');
  ok('AI 自動選目標不暫停');
}

// 3. 可選效果可略過（破壞時「できる」）
{
  const g = new Game([starters[0], starters[1]], db, { humanPlayers: [0] }); g.start();
  const weak = weakSpirit();
  const strong = findCard((c) => c.type === 'spirit' && (c.bp || 0) >= 8000 && !/疲労させる|重疲労/.test(c.text || ''));
  g._p(0).field.push(inst('dying', '26RBS02-006', [1]));
  g._p(1).field.push(inst('strong', strong.id), inst('weak2', weak.id, [1]), inst('weak3', weak.id, [1]));
  g.activePlayerIndex = 1; g.stepIndex = 5;
  g.declareAttack(1, 'strong');
  g.passFlash(0); g.passFlash(1);
  g.declareBlock(0, 'dying');
  g.passFlash(0); g.passFlash(1);
  assert.ok(g.pendingEffectChoice, '破壞時效果應在戰鬥後暫停選目標');
  assert.equal(g.pendingAttack, null, '戰鬥已結算完');
  assert.throws(() => g.skipEffectChoice(0), /必須選擇/);
  g.chooseEffectTarget(0, 'weak3');
  // 批次38：同時誘發順序選擇/待機結算，逐一完成後才離場
  let guard38 = 0;
  while (g.pendingEffectChoice && guard38++ < 10) {
    const c = g.pendingEffectChoice.candidates?.[0];
    if (!c) break;
    g.chooseEffectTarget(g.pendingEffectChoice.playerIdx, c.key);
  }
  assert.ok(g._p(1).field.some((c) => c.uid === 'weak2'), '沒選的留著');
  assert.ok(!g._p(1).field.some((c) => c.uid === 'weak3'), '選的被破壞');
  ok('破壞時選目標（不可略過）');
}

// 4. 攔截效果選目標：戰鬥延後到選完才結算
{
  const blockDestroy = findCard((c) => c.type === 'spirit'
    && parseCardEffects(c).some((cl) => (cl.trigger === 'block' || cl.trigger === 'attackOrBlock')
      && cl.actions.some((a) => a.type === 'destroy' && a.side === 'opponent')));
  assert.ok(blockDestroy, '需要攔截破壞卡');
  const g = new Game([starters[0], starters[1]], db, { humanPlayers: [1] }); g.start();
  const weak = weakSpirit();
  const attackerCard = findCard((c) => c.type === 'spirit' && (c.bp || 0) >= 5000 && !/アタックできない/.test(c.text || ''));
  g._p(0).field.push(inst('atk', attackerCard.id), inst('bystander', weak.id, [1]));
  g._p(1).field.push(inst('blk', blockDestroy.id));
  g.stepIndex = 5;
  g.declareAttack(0, 'atk');
  g.passFlash(1); g.passFlash(0);
  const result = g.declareBlock(1, 'blk');
  assert.equal(result.pendingEffectChoice, true, '攔截效果選目標時戰鬥延後');
  assert.ok(g.pendingAttack, '攻擊尚未結算');
  const cand = g.pendingEffectChoice.candidates.find((c) => c.uid === 'bystander')
    || g.pendingEffectChoice.candidates[0];
  g.chooseEffectTarget(1, cand.key);
  // 批次38：同時誘發順序選擇先完成，再繼續 Flash
  let guard38b = 0;
  while (g.pendingEffectChoice && guard38b++ < 10) {
    g.chooseEffectTarget(g.pendingEffectChoice.playerIdx, g.pendingEffectChoice.candidates[0].key);
  }
  if (g.pendingAttack) { g.passFlash(1); g.passFlash(0); }
  assert.equal(g.pendingAttack, null, '選完後戰鬥結算完成');
  ok(`攔截效果延遲戰鬥結算 (${blockDestroy.id})`);
}

// 5. 多目標（選2隻）依序選擇
{
  const multi = findCard((c) => c.type === 'spirit'
    && parseCardEffects(c).some((cl) => cl.trigger === 'summon'
      && cl.actions.some((a) => a.type === 'exhaust' && a.side === 'opponent' && a.count === 2)));
  if (multi) {
    const g = new Game([starters[0], starters[1]], db, { humanPlayers: [0] }); g.start();
    const weak = weakSpirit();
    g._p(1).field.push(inst('e1', weak.id, [1]), inst('e2', weak.id, [1]), inst('e3', weak.id, [1]));
    g._p(0).reserve = 30; g._p(0).hand.unshift(multi.id);
    g.playCard(0, 0);
    assert.ok(g.pendingEffectChoice);
    assert.equal(g.pendingEffectChoice.remaining, 2);
    g.chooseEffectTarget(0, 'e1');
    assert.ok(g.pendingEffectChoice, '還要選第二隻');
    g.chooseEffectTarget(0, 'e3');
    assert.equal(g.pendingEffectChoice, null);
    assert.ok(g._p(1).field.find((c) => c.uid === 'e1').exhausted);
    assert.ok(!g._p(1).field.find((c) => c.uid === 'e2').exhausted);
    assert.ok(g._p(1).field.find((c) => c.uid === 'e3').exhausted);
    ok(`多目標依序選擇 (${multi.id})`);
  } else {
    console.log('skip - 找不到召喚疲勞2隻的卡');
  }
}

// 6. 狀態保密：對手看不到候選清單
{
  const card = summonDestroyCard();
  const g = new Game([starters[0], starters[1]], db, { humanPlayers: [0, 1] }); g.start();
  const weak = weakSpirit();
  g._p(1).field.push(inst('w1', weak.id, [1]), inst('w2', weak.id, [1]));
  g._p(0).reserve = 30; g._p(0).hand.unshift(card.id);
  g.playCard(0, 0);
  const ownView = g.getState(0).pendingEffectChoice;
  const oppView = g.getState(1).pendingEffectChoice;
  assert.ok(ownView.candidates.length >= 2, '選擇者看得到候選');
  assert.equal(oppView.waiting, true);
  assert.equal(oppView.candidates, undefined, '對手看不到候選');
  ok('候選清單保密');
}

// 7. 可選效果（できる）可以略過
{
  const optionalCard = findCard((c) => c.type === 'spirit'
    && parseCardEffects(c).some((cl) => cl.trigger === 'summon' && cl.optional
      && cl.actions.some((a) => a.type === 'destroy' && a.side === 'opponent')));
  assert.ok(optionalCard, '需要可選召喚破壞卡');
  const g = new Game([starters[0], starters[1]], db, { humanPlayers: [0] }); g.start();
  const weak = weakSpirit();
  g._p(1).field.push(inst('w1', weak.id, [1]));
  g._p(0).reserve = 30; g._p(0).hand.unshift(optionalCard.id);
  g.playCard(0, 0);
  assert.ok(g.pendingEffectChoice?.optional, '可選效果應可略過');
  g.skipEffectChoice(0);
  assert.ok(g._p(1).field.some((c) => c.uid === 'w1'), '略過後不破壞');
  ok(`可選效果略過 (${optionalCard.id})`);
}

console.log(`\n全部 ${passed} 項選目標測試通過`);
