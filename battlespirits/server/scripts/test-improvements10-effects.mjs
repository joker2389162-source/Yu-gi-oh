// 改進批次10 子任務A 測試：效果覆蓋率批次11
// （核心移除/生命傷害語序變體、魂核心移動、依數量核心增益、強化、
//  核心目的地轉向、封鎖/上限、視為賦予、牌庫重排等真結算）。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { parseCardEffects, effectCoverage } from '../../shared/engine/effects.js';
import { Game } from '../../shared/engine/game.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const db = createCardDatabase({
  cardsData: load('cards.json'), setsData: load('sets.json'),
  banlistData: load('banlist.json'), symbolsData: load('symbols.json'),
});
const starters = load('starters.json').starters;
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };
const inst = (uid, cardId, cores = [1, 1, 1]) => ({
  uid, cardId, cores, summonedTurn: 0, exhausted: false,
  blockedThisTurn: false, attackedThisTurn: false, awakened: false,
  kourinStack: [cardId],
});
const card = (id) => db.getCard(id);
const clausesOf = (id) => parseCardEffects(card(id));
const actionOf = (id, type, pred = () => true) => clausesOf(id)
  .flatMap((cl) => cl.actions).find((a) => a.type === type && pred(a));
const newGame = () => { const g = new Game([starters[0], starters[1]], db); g.start(); return g; };
const anySpirit = db.allCards().find((c) => c.type === 'spirit' && !c.id.startsWith('DEMO')
  && (c.bp || 0) >= 3000 && c.bpLevels?.length);
const clause = (action) => ({ body: '', kind: 'effect', actions: [action] });
const resolve = (g, playerIdx, source, action) =>
  g._resolveAction(playerIdx, source, clause(action), action, {});

// 1. 覆蓋率批次11 下限
// 基線（批次9）：全部完整90.2%/可結算96.6%；標準賽完整93.3%/可結算99.7%；魔法完整89.4%/可結算96.1%
{
  const real = db.allCards().filter((c) => !c.id.startsWith('DEMO'));
  const subsets = [
    ['全部', real, 0.905, 0.973],
    ['標準賽', real.filter((c) => ['26RBS01', '26RBS02', '26RCB01', '26RSD07'].includes(c.set)), 0.93, 0.999],
    ['魔法', real.filter((c) => c.type === 'magic'), 0.90, 0.97],
  ];
  for (const [label, subset, fullMin, actMin] of subsets) {
    const r = effectCoverage(subset);
    const full = r.clauseParsed / r.clauseTotal;
    const actionable = (r.clauseParsed + r.clausePartial) / r.clauseTotal;
    console.log(`   （${label} 條款 ${r.clauseTotal}，完整 ${(100 * full).toFixed(1)}%，可結算 ${(100 * actionable).toFixed(1)}%）`);
    assert.ok(full > fullMin, `${label}完整率應 >${fullMin} (${(100 * full).toFixed(1)}%)`);
    assert.ok(actionable > actMin, `${label}可結算應 >${actMin} (${(100 * actionable).toFixed(1)}%)`);
  }
  ok('覆蓋率批次11下限');
}

// 2. 新模式解析（真實卡）
{
  const keep = actionOf('26RBS02-X04', 'coreRemove', (a) => a.keepCores === 1);
  assert.ok(keep && keep.count === 99, '保留1個型核心移除 count 不被目標數覆蓋');
  assert.ok(actionOf('CB14-CP01', 'coreFromTrash', (a) => a.soulCore && a.dest === 'field'),
    '棄卻區魂核心（缺名詞型）→場上');
  assert.ok(actionOf('BS76-082', 'enhance', (a) => a.kind === 'coreRemove' && a.amount === 2),
    'リザーブに置くコア+2 是核心移除強化而非增益');
  assert.ok(actionOf('26RBS01-055', 'coreDestRedirect', (a) => a.to === 'trash'),
    '核心目的地轉向解析');
  assert.ok(actionOf('BS73-023', 'drawLock', (a) => a.target === 'opponent' && a.cap === 0),
    '抽牌封鎖解析');
  assert.ok(actionOf('BSC31-CP01', 'millProtection', (a) => a.perTurnCap === 2),
    '磨牌每回合上限解析');
  assert.ok(actionOf('BS69-036', 'deckRearrange', (a) => a.count === 3), '牌庫重排解析');
  assert.ok(actionOf('BS17-032', 'endMainStep', (a) => a.opponentOnly), '結束對手主要步驟解析');
  assert.ok(actionOf('CB17-036', 'counterTreat', (a) => a.target === 'own' && a.value === 0),
    '自己計數視為0解析');
  assert.ok(actionOf('BS43-080', 'kourinCondChange', (a) => a.color === 'purple'),
    '煌臨條件改顏色解析');
  assert.ok(actionOf('BS43-RV008', 'kourinCondChange', (a) => a.costMin === 3 && a.lvMin === 1),
    '煌臨條件改費用/Lv解析');
  assert.ok(actionOf('CB32-X04', 'playRestriction', (a) => a.flashOnly), '僅Flash時機限制解析');
  assert.ok(actionOf('CB13-044', 'playRestriction', (a) => a.familyNot === 'MS'),
    '無系統不可使用解析');
  assert.ok(actionOf('BS75-CP04', 'drawEqualOpponent', (a) => a.toOpponentHand),
    '抽到與對手手牌相同解析');
  assert.ok(actionOf('BS14-021', 'draw', (a) => a.perLv), '依Lv抽牌解析');
  const ret = actionOf('BS11-066', 'summonFree', (a) => a.exhausted && a.from === 'trash');
  assert.ok(ret, '被破壞精靈疲勞回場是 summonFree 而非 deployFree');
  assert.ok(actionOf('BS36-055', 'costSetNamed', (a) => a.name === '風神明王' && a.cost === 3),
    '括號具名費用視為解析');
  ok('批次11新模式解析');
}

// 3. 核心移除：保留N個 / 全體各移除 / 動態保留
{
  const g = newGame();
  const src = inst('src', anySpirit.id);
  g._p(0).field.push(src);
  const t1 = inst('t1', anySpirit.id, [1, 1, 1, 1, 1]);
  g._p(1).field.push(t1);
  const reserveBefore = g._p(1).reserve;
  resolve(g, 0, src, { type: 'coreRemove', side: 'opponent', count: 99, keepCores: 1, to: 'reserve', targets: 1 });
  assert.equal(t1.cores.length, 1, '保留1個核心');
  assert.equal(g._p(1).reserve, reserveBefore + 4, '移除的4個回對手儲備');

  const g2 = newGame();
  const src2 = inst('src', anySpirit.id, [1, 1]);
  g2._p(0).field.push(src2);
  const u1 = inst('u1', anySpirit.id, [1, 1, 1, 1]);
  const u2 = inst('u2', anySpirit.id, [1, 1, 1]);
  g2._p(1).field.push(u1, u2);
  resolve(g2, 0, src2, {
    type: 'coreRemove', side: 'opponent', count: 99, keepCores: 0,
    keepSameAsSource: true, to: 'trash', targets: 99, all: true,
  });
  assert.equal(u1.cores.length, 2, '保留與來源相同核心數（u1）');
  assert.equal(u2.cores.length, 2, '保留與來源相同核心數（u2）');
  ok('核心移除保留型真結算');
}

// 4. 棄卻區魂核心 → 場上 / 儲備
{
  const g = newGame();
  const src = inst('src', anySpirit.id);
  const own = inst('own', anySpirit.id, [1]);
  g._p(0).field.push(src, own);
  g._p(0).coreTrash = 3;
  g._p(0).soulCoreInReserve = false;
  resolve(g, 0, src, { type: 'coreFromTrash', count: 1, soulCore: true, dest: 'field', targets: 1, side: 'own' });
  assert.ok(src.soulCore || own.soulCore, '魂核心放到自己精靈上');
  assert.equal(g._p(0).coreTrash, 2, '棄核區扣1');

  const g2 = newGame();
  const src2 = inst('src', anySpirit.id);
  g2._p(0).field.push(src2);
  g2._p(0).coreTrash = 2;
  g2._p(0).soulCoreInReserve = false;
  const reserveBefore = g2._p(0).reserve;
  resolve(g2, 0, src2, { type: 'coreFromTrash', count: 1, soulCore: true, dest: 'reserve' });
  assert.equal(g2._p(0).reserve, reserveBefore + 1, '魂核心回儲備');
  assert.equal(g2._p(0).soulCoreInReserve, true, '儲備魂核心狀態');
  ok('魂核心移動真結算');
}

// 5. 依數量/Lv核心增益 + 增益強化 + 增益封鎖
{
  const g = newGame();
  const src = inst('src', 'BS03-128', [1]);
  const e1 = inst('e1', anySpirit.id); e1.exhausted = true;
  const e2 = inst('e2', anySpirit.id); e2.exhausted = true;
  const fresh = inst('fresh', anySpirit.id);
  g._p(0).field.push(src, e1, e2, fresh);
  const action = actionOf('BS03-128', 'coreToReserve', (a) => a.perText);
  assert.ok(action, '疲勞精靈數核心增益解析');
  const reserveBefore = g._p(0).reserve;
  resolve(g, 0, src, action);
  assert.equal(g._p(0).reserve, reserveBefore + 2, '依疲勞精靈2體增益2核心');

  const g2 = newGame();
  const lvSrc = inst('src', 'BS14-026', [1, 1, 1, 1, 1, 1]);
  g2._p(0).field.push(lvSrc);
  const lvAction = actionOf('BS14-026', 'coreToSelf', (a) => a.perLv);
  const coresBefore = lvSrc.cores.length;
  resolve(g2, 0, lvSrc, lvAction);
  assert.equal(lvSrc.cores.length, coresBefore + g2.levelOf(lvSrc), '依Lv增益核心');

  const g3 = newGame();
  g3._p(0).counter = 4;
  const enhHolder = inst('enh', 'PB44-009');
  const src3 = inst('src', anySpirit.id);
  g3._p(0).field.push(enhHolder, src3);
  const reserve3 = g3._p(0).reserve;
  resolve(g3, 0, src3, { type: 'coreToReserve', count: 1 });
  assert.equal(g3._p(0).reserve, reserve3 + 2, '核心增益強化+1');

  const g4 = newGame();
  g4._p(1).field.push(inst('lock', 'PX13-01'));
  const src4 = inst('src', anySpirit.id);
  g4._p(0).field.push(src4);
  const reserve4 = g4._p(0).reserve;
  resolve(g4, 0, src4, { type: 'coreToReserve', count: 2 });
  assert.equal(g4._p(0).reserve, reserve4, '核心增益封鎖擋下增益');
  ok('核心增益數量/強化/封鎖真結算');
}

// 6. 生命傷害強化/減免 + 核心目的地轉向
{
  const g = newGame();
  const attacker = inst('atk', '26RSD06-X02', [1, 1, 1, 1]);
  g._p(0).field.push(attacker);
  assert.equal(g._lifeDamageAllowed(1, 1, attacker, true), 2, '生命傷害強化+1');

  const g2 = newGame();
  g2._p(1).field.push(inst('def', 'BS53-CP03', [1, 1, 1, 1, 1, 1]));
  const atk2 = inst('atk', anySpirit.id);
  g2._p(0).field.push(atk2);
  assert.equal(g2._lifeDamageAllowed(1, 2, atk2, true), 1, '生命傷害減免-1');

  const g3 = newGame();
  g3._p(0).field.push(inst('redir', 'BSC33-X05', [1, 1, 1, 1]));
  const trashBefore = g3._p(1).coreTrash;
  const reserveBefore = g3._p(1).reserve;
  g3._placeReturnedCores(1, 3, 'reserve');
  assert.equal(g3._p(1).coreTrash, trashBefore + 3, '回儲備核心轉向棄核區');
  assert.equal(g3._p(1).reserve, reserveBefore, '儲備不增加');
  ok('生命強化/減免與核心轉向真結算');
}

// 7. 抽牌封鎖 / 磨牌上限 / 抽到相同 / 依Lv抽
{
  const g = newGame();
  g._p(0).field.push(inst('lock', 'BS73-023'));
  g._bumpEvent('effectResolved', 0, 1, 'BS73-023');
  const handBefore = g._p(1).hand.length;
  g._drawCard(1, 2);
  assert.equal(g._p(1).hand.length, handBefore, '效果抽牌被封鎖');

  const g2 = newGame();
  g2._p(0).field.push(inst('cap', 'BSC31-CP01'));
  const src2 = inst('src', anySpirit.id);
  g2._p(0).field.push(src2);
  const deckBefore = g2._p(1).deck.length;
  resolve(g2, 0, src2, { type: 'mill', side: 'opponent', count: 5 });
  assert.equal(g2._p(1).deck.length, deckBefore - 2, '磨牌每回合上限2枚');
  resolve(g2, 0, src2, { type: 'mill', side: 'opponent', count: 5 });
  assert.equal(g2._p(1).deck.length, deckBefore - 2, '同回合再磨被上限擋下');

  const g3 = newGame();
  const src3 = inst('src', anySpirit.id);
  g3._p(0).field.push(src3);
  g3._p(0).hand = g3._p(0).hand.slice(0, 2);
  const oppHand = g3._p(1).hand.length;
  resolve(g3, 0, src3, { type: 'drawEqualOpponent', toOpponentHand: true });
  assert.equal(g3._p(0).hand.length, oppHand, '抽到與對手手牌相同');

  const g4 = newGame();
  const src4 = inst('src', 'BS14-021', [1, 1, 1, 1, 1, 1]);
  g4._p(0).field.push(src4);
  const hand4 = g4._p(0).hand.length;
  resolve(g4, 0, src4, actionOf('BS14-021', 'draw', (a) => a.perLv));
  assert.equal(g4._p(0).hand.length, hand4 + g4.levelOf(src4), '依Lv抽牌');
  ok('抽牌/磨牌限制真結算');
}

// 8. 系統賦予全體 / 自己計數視為 / 牌庫重排 / 結束主要步驟
{
  const g = newGame();
  g._p(0).field.push(inst('holder', 'BS52-004'));
  const own = inst('own', anySpirit.id);
  g._p(0).field.push(own);
  assert.ok(g._instanceFamilies(own).includes('起幻'), '自己全體獲得系統');

  const g2 = newGame();
  g2._p(0).counter = 5;
  g2._p(0).field.push(inst('holder', 'CB17-036', [1, 1, 1, 1, 1, 1]));
  assert.equal(g2._effectiveCounter(0), 0, '自己計數視為0');

  const g3 = newGame();
  const src3 = inst('src', 'BS69-036');
  g3._p(0).field.push(src3);
  const handBefore = g3._p(0).hand.length;
  const deckBefore = g3._p(0).deck.length;
  const top3 = g3._p(0).deck.slice(0, 3);
  const best = [...top3].sort((a, b) => card(b).cost - card(a).cost)[0];
  resolve(g3, 0, src3, actionOf('BS69-036', 'deckRearrange'));
  assert.equal(g3._p(0).hand.length, handBefore, '牌庫重排不入手牌');
  assert.equal(g3._p(0).deck.length, deckBefore, '牌庫張數不變');
  assert.equal(g3._p(0).deck[0], best, '最高費用卡放牌庫頂');

  const g4 = newGame();
  let guard = 0;
  while (g4.currentStep !== 'main' && guard++ < 30) g4.nextStep();
  g4.activePlayerIndex = 1;
  const src4 = inst('src', 'BS17-032');
  g4._p(0).field.push(src4);
  resolve(g4, 0, src4, actionOf('BS17-032', 'endMainStep'));
  assert.equal(g4._mainStepEndedTurn, g4.turnCounter, '對手主要步驟結束旗標');
  ok('系統賦予/計數視為/重排/結束步驟真結算');
}

// 9. 打出限制：僅Flash時機 / 無系統 / 主要步驟不可用
{
  const g = newGame();
  g._p(0).field.push(inst('holder', 'CB32-X04', [1, 1, 1, 1, 1]));
  let guard = 0;
  while (g.currentStep !== 'main' && guard++ < 30) g.nextStep();
  // 批次15：CB32-X04 條件是「具名精靈攻擊中」，主要步驟無攻擊者時
  // 正確不限制（舊行為無條件封鎖是過度寬鬆）。
  assert.equal(g._playRestrictionBlocks(1, anySpirit), false, '未攻擊時不限制');
  guard = 0;
  while (g.currentStep !== 'attack' && guard++ < 30) g.nextStep();
  g.pendingAttack = { attackerUid: 'holder', blockerUid: null, flashPhase: 'preBlock' };
  assert.equal(g._playRestrictionBlocks(1, anySpirit), false, '攻擊步驟Flash時機可使用');
  assert.equal(actionOf('CB32-X04', 'playRestriction').flashOnly, true, '僅Flash解析');

  const g2 = newGame();
  // 批次15：條件「スローネ攻擊中」＋Lv2，補攻擊狀態與核心
  const holder2 = inst('holder', 'CB13-044', [1, 1, 1, 1, 1]);
  holder2.exhausted = true; // 攻擊宣告後疲勞，條件判定以此辨識攻擊中
  g2._p(0).field.push(holder2);
  g2.pendingAttack = { attackerUid: 'holder', blockerUid: null, flashPhase: 'preBlock' };
  const noMs = db.allCards().find((c) => c.type === 'spirit' && !c.id.startsWith('DEMO')
    && !(c.family || []).includes('MS'));
  assert.equal(g2._playRestrictionBlocks(1, noMs), true, '無MS系統精靈不可使用');

  const g3 = newGame();
  guard = 0;
  while (g3.currentStep !== 'main' && guard++ < 30) g3.nextStep();
  assert.equal(g3._playRestrictionBlocks(0, card('P17-05')), true, '主要步驟不可用卡被擋');
  ok('打出限制真判定');
}

console.log(`\ntest-improvements10-effects: ${passed} passed`);
