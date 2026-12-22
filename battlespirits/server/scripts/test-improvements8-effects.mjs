// 改進批次8-A 測試：效果覆蓋率批次9（句中條件尾巴拆分/延遲條件佇列/
// 事件計數判定/付費攔截新支付/軽減賦予/煌臨元追加/棄卻區保護/Uガード等）。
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
const db = createCardDatabase({ cardsData: load('cards.json'), setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData: load('symbols.json') });
const starters = load('starters.json').starters;
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };
const inst = (uid, cardId, cores = [1, 1, 1]) => ({ uid, cardId, cores, summonedTurn: 0, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, kourinStack: [cardId] });
const card = (id) => db.getCard(id);
const clausesOf = (id) => parseCardEffects(card(id));
const hasAction = (id, type, pred = () => true) =>
  clausesOf(id).some((cl) => cl.actions.some((a) => a.type === type && pred(a, cl)));
const newGame = () => { const g = new Game([starters[0], starters[1]], db); g.start(); return g; };
const anySpirit = db.allCards().find((c) => c.type === 'spirit' && !c.id.startsWith('DEMO')
  && (c.bp || 0) >= 3000 && c.bpLevels?.length);

// 1. 覆蓋率批次9 下限（批次8-A 前：條款35620，完整83.6%/可結算95.4%；
//    標準賽完整88.3%/可結算99.4%；魔法完整83.3%/可結算94.6%）
{
  const real = db.allCards().filter((c) => !c.id.startsWith('DEMO'));
  const subsets = [
    ['全部', real, 0.865, 0.958],
    ['標準賽', real.filter((c) => ['26RBS01', '26RBS02', '26RCB01', '26RSD07'].includes(c.set)), 0.905, 0.99],
    ['魔法', real.filter((c) => c.type === 'magic'), 0.865, 0.95],
  ];
  for (const [label, subset, fullMin, actMin] of subsets) {
    const r = effectCoverage(subset);
    const full = r.clauseParsed / r.clauseTotal;
    const actionable = (r.clauseParsed + r.clausePartial) / r.clauseTotal;
    console.log(`   （${label} 條款 ${r.clauseTotal}，完整 ${(100 * full).toFixed(1)}%，可結算 ${(100 * actionable).toFixed(1)}%）`);
    assert.ok(full > fullMin, `${label}完整率應 >${fullMin} (${(100 * full).toFixed(1)}%)`);
    assert.ok(actionable > actMin, `${label}可結算應 >${actMin} (${(100 * actionable).toFixed(1)}%)`);
  }
  ok('覆蓋率批次9下限');
}

// 2. 句中條件尾巴拆分：破壊したとき/消滅したとき（主效果先結算、
//    追加效果依事件計數延遲判定，失敗時不結算）
{
  const clauses = clausesOf('BS76-089');
  const main = clauses.find((cl) => cl.actions.some((a) => a.type === 'destroy'));
  const tail = clauses.find((cl) => /^破壊したとき/.test(cl.body));
  assert.ok(main && tail && main !== tail, '破壞主效果與尾巴應拆分');
  assert.equal(tail.deferredCondition, true, '尾巴標記延遲條件');
  assert.ok(tail.actions.some((a) => a.type === 'coreToOwnSpirit'), '尾巴動作解析');
  // 破壞成功 → 追加核心
  const g = newGame();
  const mine = inst('mine', 'BS76-040', [1]);
  g._p(0).field.push(mine);
  g._p(1).field.push(inst('victim', anySpirit.id, [1]));
  const pseudo = inst('pseudo', 'BS76-089', []);
  g._enqueueClause(0, pseudo, main);
  g._enqueueClause(0, pseudo, tail);
  g._processEffects();
  assert.equal(g._p(1).field.length, 0, '主效果破壞對手精靈');
  assert.equal(mine.cores.length, 2, '破壞成功追加核心');
  // 破壞失敗（無目標）→ 追加效果不結算
  const g2 = newGame();
  const mine2 = inst('mine', 'BS76-040', [1]);
  g2._p(0).field.push(mine2);
  const pseudo2 = inst('pseudo', 'BS76-089', []);
  g2._enqueueClause(0, pseudo2, main);
  g2._enqueueClause(0, pseudo2, tail);
  g2._processEffects();
  assert.equal(mine2.cores.length, 1, '破壞失敗不追加核心');
  // 消滅尾巴：核心移除連用形主效果 + 追加抽牌
  const vClauses = clausesOf('P20-13');
  const vMain = vClauses.find((cl) => cl.actions.some((a) => a.type === 'coreRemove' && a.count === 2));
  const vTail = vClauses.find((cl) => /^消滅したとき/.test(cl.body));
  assert.ok(vMain && vTail && vTail.deferredCondition, '消滅尾巴拆分');
  const g3 = newGame();
  g3._p(1).field.push(inst('victim', anySpirit.id, [1, 1]));
  const handBefore = g3._p(0).hand.length;
  const pseudo3 = inst('pseudo', 'P20-13', []);
  g3._enqueueClause(0, pseudo3, vMain);
  g3._enqueueClause(0, pseudo3, vTail);
  g3._processEffects();
  assert.equal(g3._p(1).field.length, 0, '核心移除使對手精靈消滅');
  assert.equal(g3._p(0).hand.length, handBefore + 1, '消滅成功追加抽牌');
  ok('句中條件尾巴拆分（破壊/消滅）');
}

// 3. この効果で〜したとき延遲判定（破棄系統/手札に加えた/ブレイヴ召喚）
{
  const g = newGame();
  const millClause = clausesOf('BS76-052').find((cl) => /この効果で系統/.test(cl.body));
  assert.ok(millClause?.deferredCondition, 'この効果で破棄條款延遲標記');
  assert.equal(g._conditionMet(millClause, 0, inst('s', 'BS76-052')), false, '未破棄時不成立');
  g._bumpEvent('milled', 0, 1, 'BS76-054'); // 系統：爆蒼
  assert.equal(g._conditionMet(millClause, 0, inst('s', 'BS76-052')), true, '破棄爆蒼卡後成立');
  const handClause = clausesOf('BS76-012').find((cl) => /手札に加えたとき/.test(cl.body));
  assert.equal(g._conditionMet(handClause, 0, inst('s', 'BS76-012')), false, '未加入手牌時不成立');
  g._bumpEvent('handAdded', 0, 1, anySpirit.id);
  assert.equal(g._conditionMet(handClause, 0, inst('s', 'BS76-012')), true, '加入手牌後成立');
  const braveClause = clausesOf('CP14-X14A').find((cl) => /ブレイヴが召喚されたとき/.test(cl.body));
  assert.equal(g._conditionMet(braveClause, 0, inst('s', 'CP14-X14A')), false, '未召喚Brave時不成立');
  g._bumpEvent('braveSummoned', 0, 1, 'PB15-04');
  assert.equal(g._conditionMet(braveClause, 0, inst('s', 'CP14-X14A')), true, '召喚Brave後成立');
  // 延遲條款排入佇列後依事件結算（計數+1）
  const counterBefore = g._p(0).counter || 0;
  g._enqueueClause(0, inst('s', 'BS76-052'), millClause);
  g._processEffects();
  assert.equal((g._p(0).counter || 0), counterBefore + 1, '延遲條款真結算計數+1');
  ok('この効果で延遲判定');
}

// 4. 開啟卡條件（それが系統…）/連鎖雙色符號/解封/關鍵字召喚
{
  const g = newGame();
  const openClause = clausesOf('BS65-062').find((cl) => /^それが系統/.test(cl.body));
  assert.ok(openClause?.deferredCondition, 'それが條款延遲標記');
  assert.equal(g._conditionMet(openClause, 0, inst('s', 'BS65-062')), false, '未開啟血晶卡時不成立');
  const kesshou = db.allCards().find((c) => (c.family || []).includes('血晶'));
  g._lastOpenedCard = { 0: { cardId: kesshou.id, turn: g.turnCounter } };
  assert.equal(g._conditionMet(openClause, 0, inst('s', 'BS65-062')), true, '開啟血晶卡後成立');
  // 連鎖雙色符號
  const chainClause = clausesOf('P21-21').find((cl) => /連鎖：条件/.test(cl.body));
  assert.equal(chainClause.conditionalIgnored, false, '連鎖條件由引擎判定');
  const g2 = newGame();
  assert.equal(g2._conditionMet(chainClause, 0, inst('s', 'P21-21')), false, '無赤/緑符號時不成立');
  const redSpirit = db.allCards().find((c) => c.type === 'spirit' && (c.colors || []).includes('red'));
  g2._p(0).field.push(inst('r', redSpirit.id));
  assert.equal(g2._conditionMet(chainClause, 0, inst('s', 'P21-21')), true, '有赤符號時成立');
  // 解封
  const kaifuu = clausesOf('BS58-071').find((cl) => /解封条件を満たしたとき/.test(cl.body));
  assert.ok(kaifuu?.deferredCondition, '解封條款延遲標記');
  const g3 = newGame();
  assert.equal(g3._conditionMet(kaifuu, 0, inst('n', 'BS58-071', [1])), false, '未召喚戯狩時不成立');
  const gishu = db.allCards().find((c) => (c.family || []).includes('戯狩') && c.cost >= 3);
  g3._bumpEvent('summoned', 0, 1, gishu.id);
  assert.equal(g3._conditionMet(kaifuu, 0, inst('n', 'BS58-071', [1])), true, '召喚戯狩後成立');
  // 關鍵字召喚（【Fチェンジ】で召喚していたなら）
  const kwClause = clausesOf('26RCB01-023').find((cl) => /^【[^】]+】で召喚していたなら/.test(cl.body));
  assert.equal(kwClause.conditionalIgnored, false, '關鍵字召喚條件由引擎判定');
  const normal = inst('k', '26RCB01-023');
  assert.equal(g3._conditionMet(kwClause, 0, normal), false, '通常召喚不成立');
  const eff = inst('k2', '26RCB01-023'); eff.summonedByEffect = true;
  assert.equal(g3._conditionMet(kwClause, 0, eff), true, '效果召喚成立');
  ok('開啟卡/連鎖/解封/關鍵字召喚判定');
}

// 5. 未被攔截觸發（攻撃宣言時不提前結算、不攔截時才結算）
{
  const g = newGame();
  const attacker = inst('atk', 'BS63-CP08', [1, 1, 1, 1]);
  g._p(0).field.push(attacker);
  while (g.currentStep !== 'attack') g.nextStep();
  g.activePlayerIndex = 0;
  const coresBefore = attacker.cores.length;
  g.declareAttack(0, 'atk');
  assert.equal(attacker.cores.length, coresBefore, '攻撃宣言時未攔截效果不提前結算');
  g.declareBlock(1, null);
  assert.ok(attacker.cores.length > coresBefore, '未被攔截時追加核心真結算');
  ok('未被攔截觸發');
}

// 6. 付費攔截新支付（破壊自己精靈/棄手牌：付不起不能攔、真支付）
{
  assert.ok(hasAction('CB32-013', 'combatPayRestriction',
    (a) => a.payKind === 'destroyOwn' && a.mode === 'block'), '破壊自己精靈付費攔截解析');
  assert.ok(hasAction('CB34-RV003', 'combatPayRestriction',
    (a) => a.payKind === 'discardHand'), '棄手牌付費攔截解析');
  assert.ok(hasAction('CB15-049', 'combatPayRestriction',
    (a) => a.payKind === 'exhaustOwn'), '疲勞自己精靈付費攔截解析');
  const g = newGame();
  const holder = inst('holder', 'CB32-013'); // 赤紫2色コスト7
  const blocker = inst('blocker', anySpirit.id);
  g._p(0).field.push(holder);
  g._p(1).field.push(blocker);
  while (g.currentStep !== 'attack') g.nextStep();
  g.activePlayerIndex = 0;
  holder.exhausted = true;
  g.pendingAttack = { attackerUid: 'holder', blockerUid: null, flashPhase: 'block' };
  assert.equal(g.canCombat(blocker, 'block'), false, '無可破壊的自己精靈不能攔截');
  const fodder = inst('fodder', anySpirit.id, [1]);
  g._p(1).field.push(fodder);
  assert.equal(g.canCombat(blocker, 'block'), true, '有支付對象可以攔截');
  g.declareBlock(1, 'blocker');
  assert.ok(!g._p(1).field.includes(fodder), '攔截真破壊支付精靈');
  assert.ok(g._p(1).cardTrash.includes(anySpirit.id), '支付精靈進棄卻區');
  ok('付費攔截新支付');
}

// 7. Flash免費魔法/煌臨元追加/手牌煌臨/軽減賦予
{
  assert.ok(hasAction('PX05', 'freeMagicUse'), 'Flash全體免費魔法解析');
  assert.ok(hasAction('BS65-004', 'kourinSourceAdd', (a) => a.self), '自身煌臨元追加解析');
  assert.ok(hasAction('BS41-CP04', 'kourinFromHand'), '手牌煌臨重疊解析');
  assert.ok(hasAction('BS14-074', 'alleviationGive',
    (a) => a.color === 'red' && a.families?.includes('古竜')), '軽減シンボル賦予解析');
  // 免費魔法旗標真折抵
  const g = newGame();
  const magic = db.allCards().find((c) => c.type === 'magic' && c.cost >= 3);
  const clause = clausesOf('PX05').find((cl) => cl.actions.some((a) => a.type === 'freeMagicUse'));
  g._resolveAction(0, inst('s', 'PX05'), clause, clause.actions.find((a) => a.type === 'freeMagicUse'));
  assert.equal(g.playCost(0, magic).finalCost, 0, '免費魔法旗標使費用歸零');
  // 軽減賦予：古竜精靈輕減上限+1（場上赤符號足夠時多折1）
  const g2 = newGame();
  const target = card('BS76-006'); // 古竜・軽減赤3・コスト4
  const redSpirit = db.allCards().find((c) => c.type === 'spirit'
    && (c.colors || []).includes('red') && c.id !== target.id);
  for (let i = 0; i < 4; i++) g2._p(0).field.push(inst(`r${i}`, redSpirit.id));
  const before = g2.playCost(0, target).finalCost;
  g2._p(0).field.push(inst('nexus', 'BS14-074', [1, 1, 1]));
  const after = g2.playCost(0, target).finalCost;
  assert.equal(after, before - 1, '軽減賦予使費用多折1');
  // 煌臨元追加：自身移到空契約宿主下
  const g3 = newGame();
  const hostCard = db.allCards().find((c) => (c.family || []).includes('空契約') && c.type === 'spirit');
  const host = inst('host', hostCard.id);
  const self = inst('self', 'BS65-004');
  g3._p(0).field.push(host, self);
  const ksClause = clausesOf('BS65-004').find((cl) => cl.actions.some((a) => a.type === 'kourinSourceAdd'));
  g3._resolveAction(0, self, ksClause, ksClause.actions.find((a) => a.type === 'kourinSourceAdd'));
  assert.ok(!g3._p(0).field.includes(self), '自身離場成為煌臨元');
  assert.ok(host.kourinStack.includes('BS65-004'), '自身加入宿主煌臨元');
  ok('免費魔法/煌臨元追加/軽減賦予');
}

// 8. 核心不可移除/任意張數召喚/生命不減/強制攻擊/費用修正/體數視為
{
  assert.ok(hasAction('P035', 'coreProtection', (a) => a.minCores === -2), '核心不可移除解析');
  assert.ok(hasAction('CB28-RV010', 'summonFree',
    (a) => a.count === 99 && a.nameContains === 'デストロイア'), '任意張數召喚解析');
  assert.ok(hasAction('CB04-047', 'mustAttack'), '強制攻擊解析');
  assert.ok(hasAction('BSC46-014', 'costUpNamed', (a) => a.name === 'ムゥ'), '具名費用增加解析');
  assert.ok(hasAction('BS41-CP04', 'costSetNamed',
    (a) => a.costFromLife && a.selfOnly), '自身費用＝生命解析');
  assert.ok(hasAction('BSC31-CP04', 'spiritCountTreat', (a) => a.count === 2), '體數視為解析');
  // 任意召喚真結算：棄卻區デストロイア全召喚、其他卡不召喚
  const g = newGame();
  g._p(0).cardTrash.push('CB28-RV010', 'CB28-RV010', anySpirit.id);
  const src = inst('src', 'CB28-RV010');
  g._p(0).field.push(src);
  const summonClause = clausesOf('CB28-RV010')
    .find((cl) => cl.actions.some((a) => a.type === 'summonFree' && a.count === 99));
  g._enqueueClause(0, src, summonClause);
  g._processEffects();
  assert.equal(g._p(0).field.filter((c) => c.cardId === 'CB28-RV010').length, 3,
    '任意張數召喚全數上場');
  assert.ok(g._p(0).cardTrash.includes(anySpirit.id), '名稱不符的卡留在棄卻區');
  // 強制攻擊：必須先用該精靈攻擊
  const g2 = newGame();
  const must = inst('must', 'CB04-047', [1, 1]); // Lv1條款
  const other = inst('other', anySpirit.id);
  g2._p(0).field.push(must, other);
  while (g2.currentStep !== 'attack') g2.nextStep();
  g2.activePlayerIndex = 0;
  assert.throws(() => g2.declareAttack(0, 'other'), /必ずアタックする/, '先攻其他精靈被擋');
  // 費用修正：具名+1 / 自身費用＝生命
  const g3 = newGame();
  const muu = { ...card('BSC46-018'), costAlleviationColor: null };
  const muuBefore = g3.playCost(0, muu).finalCost;
  g3._p(0).field.push(inst('holder', 'BSC46-014'));
  assert.equal(g3.playCost(0, muu).finalCost, muuBefore + 1, '具名費用+1套用');
  g3._p(0).life = 2;
  assert.equal(g3.playCost(0, card('BS41-CP04')).finalCost, 2, '自身費用＝生命2');
  // 體數視為
  const g4 = newGame();
  g4._p(0).field.push(inst('t', 'BSC31-CP04'));
  assert.equal(g4._spiritCount(0), 2, '1體視為2體');
  assert.equal(g4._conditionMet({ body: '自分のスピリットが2体以上のとき、1枚ドローする' }, 0, null),
    true, '體數條件依視為判定');
  ok('核心保護/任意召喚/強制攻擊/費用/體數視為');
}

// 9. 時機移轉（ブロック時效果→アタック時發揮）
{
  assert.ok(hasAction('SD11-008', 'timingShift',
    (a) => a.from === 'block' && a.to === 'attack'), '時機移轉解析');
  const g = newGame();
  const holder = inst('holder', 'SD11-008'); // 系統：機獣全體移轉
  const kijuu = inst('kijuu', 'P16-18', [1]); // 機獣・ブロック時コア+1
  g._p(0).field.push(holder, kijuu);
  g._fireEffects(0, kijuu, ['attack']);
  assert.equal(kijuu.cores.length, 2, 'ブロック時效果在アタック時發揮');
  ok('時機移轉');
}

// 10. 棄卻區保護/U觸發ガード/魔法後結束主要步驟
{
  assert.ok(hasAction('PB15-04', 'trashProtection', (a) => a.both), '棄卻區保護解析');
  assert.ok(hasAction('BS39-RV038', 'guardUTrigger',
    (a) => a.colors?.includes('red')), 'U觸發ガード解析');
  assert.ok(hasAction('BSC49-047', 'endMainStepAfterMagic'), '魔法後結束主要步驟解析');
  // 棄卻區保護：棄卻區候選被排除
  const g = newGame();
  g._p(0).field.push(inst('holder', 'PB15-04'));
  g._p(0).cardTrash.push(anySpirit.id);
  const candidates = g._choiceCandidates(0, inst('s', anySpirit.id),
    { type: 'trashToHand', from: 'trash', count: 1 });
  assert.equal(candidates.length, 0, '棄卻區保護下不能選取棄卻區卡');
  // Uガード：手牌ガード魔法守住命中
  const g2 = newGame();
  const attacker = inst('atk', anySpirit.id);
  g2._p(0).field.push(attacker);
  g2._p(1).hand = ['BS39-RV038'];
  const redLow = db.allCards().find((c) => (c.colors || []).includes('red')
    && c.cost < card(anySpirit.id).cost);
  g2._p(1).deck = [redLow.id, anySpirit.id];
  const handBefore = g2._p(1).hand.length;
  const result = g2._resolveUTrigger(0, card(anySpirit.id));
  assert.equal(result.hit, false, 'ガード使U觸發不命中');
  assert.ok(g2._p(1).cardTrash.includes('BS39-RV038'), 'ガード魔法進棄卻區');
  assert.ok(g2._p(1).hand.length <= handBefore, 'ガード時不抽牌');
  // 魔法後結束主要步驟：之後不能再打出
  const g3 = newGame();
  g3._p(1).field.push(inst('holder', 'BSC49-047'));
  while (!['main', 'main2'].includes(g3.currentStep)) g3.nextStep();
  g3.activePlayerIndex = 0;
  const cheapMagic = db.allCards().find((c) => c.type === 'magic' && c.cost <= 1
    && clausesOf(c.id).some((cl) => cl.kind === 'magicMain'));
  g3._p(0).hand = [cheapMagic.id, cheapMagic.id];
  g3._p(0).reserve = 10;
  g3.playCard(0, 0);
  assert.equal(g3._mainStepEndedTurn, g3.turnCounter, '魔法後主要步驟結束旗標');
  assert.throws(() => g3.playCard(0, 0), /.*/, '主要步驟結束後不能再打出');
  ok('棄卻區保護/Uガード/主要步驟結束');
}

// 11. 魔法主效果回收/自身回合不可使用/合體標題假條款
{
  const clauses = clausesOf('BS39-RV041');
  assert.ok(clauses.some((cl) => cl.actions.some((a) => a.type === 'symbolAdd')),
    '魔法主效果回收（シンボルを失う）');
  assert.ok(clauses.some((cl) => cl.actions.some((a) =>
    a.type === 'useRestriction' && a.notOwnTurn)), '自身回合不可使用解析');
  const g = newGame();
  g.activePlayerIndex = 0;
  assert.equal(g._playRestrictionBlocks(0, card('BS39-RV041')), true, '自己回合不能使用');
  assert.equal(g._playRestrictionBlocks(1, card('BS39-RV041')), false, '對手回合可以使用');
  // 合體標題不產生假條款、raw 保留合體時
  const braveClauses = clausesOf('P14-37');
  assert.ok(braveClauses.every((cl) => cl.actions.length > 0), '無合體標題假條款');
  assert.ok(clausesOf('SD23-016').some((cl) => cl.actions.some((a) =>
    a.type === 'refresh' && a.all)), '全體回復解析');
  ok('魔法回收/使用限制/合體標題');
}

// 12. Brave煌臨合體/除外替代/對手疲勞攔截/煌臨條件變更
{
  assert.ok(hasAction('BS71-016', 'summonFree'), '除外替代召喚解析');
  assert.ok(hasAction('BS35-X03', 'exhaustedBlock', (a) => a.side === 'opponent'),
    '對手疲勞攔截解析');
  assert.ok(hasAction('CB05-053', 'kourinCondChange',
    (a) => a.names?.includes('クラモン')), '煌臨條件變更解析');
  // 除外替代真結算
  const g = newGame();
  assert.equal(g._tryExileReplacement(0, 'BS71-016'), true, '除外替代成立');
  assert.ok(g._p(0).field.some((c) => c.cardId === 'BS71-016'), '除外替代改為召喚上場');
  ok('除外替代/疲勞攔截/煌臨條件變更解析');
}

console.log(`\n全部 ${passed} 項批次8-A測試通過`);
