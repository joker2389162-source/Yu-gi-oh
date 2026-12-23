// 改進批次9 子任務A 測試：效果覆蓋率批次10
// （條件正規化/延遲判定/封鎖類/費用視為/視為賦予/事件條款等真結算）。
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
const clauseWith = (id, type, pred = () => true) => clausesOf(id)
  .find((cl) => cl.actions.some((a) => a.type === type && pred(a, cl)));
const actionOf = (id, type, pred = () => true) => clauseWith(id, type, pred)
  ?.actions.find((a) => a.type === type && pred(a));
const hasAction = (id, type, pred = () => true) => !!actionOf(id, type, pred);
const newGame = () => { const g = new Game([starters[0], starters[1]], db); g.start(); return g; };
const anySpirit = db.allCards().find((c) => c.type === 'spirit' && !c.id.startsWith('DEMO')
  && (c.bp || 0) >= 3000 && c.bpLevels?.length);
const gotoStep = (g, step, active = 0) => {
  let guard = 0;
  while (g.currentStep !== step && guard++ < 30) g.nextStep();
  g.activePlayerIndex = active;
};
const resolve = (g, playerIdx, source, clause, action) =>
  g._resolveAction(playerIdx, source, clause, action, {});

// 1. 覆蓋率批次10 下限
// 基線：全部完整87.0%/可結算96.1%；標準賽完整91.1%/可結算99.4%；魔法完整86.9%/可結算95.4%
{
  const real = db.allCards().filter((c) => !c.id.startsWith('DEMO'));
  const subsets = [
    ['全部', real, 0.895, 0.963],
    ['標準賽', real.filter((c) => ['26RBS01', '26RBS02', '26RCB01', '26RSD07'].includes(c.set)), 0.928, 0.995],
    ['魔法', real.filter((c) => c.type === 'magic'), 0.889, 0.958],
  ];
  for (const [label, subset, fullMin, actMin] of subsets) {
    const r = effectCoverage(subset);
    const full = r.clauseParsed / r.clauseTotal;
    const actionable = (r.clauseParsed + r.clausePartial) / r.clauseTotal;
    console.log(`   （${label} 條款 ${r.clauseTotal}，完整 ${(100 * full).toFixed(1)}%，可結算 ${(100 * actionable).toFixed(1)}%）`);
    assert.ok(full > fullMin, `${label}完整率應 >${fullMin} (${(100 * full).toFixed(1)}%)`);
    assert.ok(actionable > actMin, `${label}可結算應 >${actMin} (${(100 * actionable).toFixed(1)}%)`);
  }
  ok('覆蓋率批次10下限');
}

// 2. 前段效果延遲條件：そうしたとき / コアを置いたとき / 手札に加えたとき
{
  const g = newGame();
  const sou = clausesOf('BS76-010').find((cl) => /^そうしたとき/.test(cl.body));
  assert.ok(sou?.deferredCondition, 'そうしたとき延遲標記');
  assert.equal(g._conditionMet(sou, 0, inst('s', 'BS76-010')), false, '前段未結算不成立');
  g._bumpEvent('effectResolved', 0, 1, 'BS76-010');
  assert.equal(g._conditionMet(sou, 0, inst('s', 'BS76-010')), true, '前段結算後成立');

  const coreClause = clausesOf('BS75-011').find((cl) => /この効果でコアを置いたとき/.test(cl.body));
  assert.ok(coreClause?.deferredCondition, 'コアを置いたとき延遲標記');
  const g2 = newGame();
  assert.equal(g2._conditionMet(coreClause, 0, inst('s', 'BS75-011')), false, '未置核心不成立');
  g2._bumpEvent('corePlaced', 0, 1);
  assert.equal(g2._conditionMet(coreClause, 0, inst('s', 'BS75-011')), true, '置核心後成立');

  const handClause = clausesOf('BS76-012').find((cl) => /手札に加えたとき/.test(cl.body));
  const g3 = newGame();
  assert.equal(g3._conditionMet(handClause, 0, inst('s', 'BS76-012')), false, '未加入手牌不成立');
  g3._bumpEvent('handAdded', 0, 1, anySpirit.id);
  assert.equal(g3._conditionMet(handClause, 0, inst('s', 'BS76-012')), true, '加入手牌後成立');
  ok('前段效果延遲條件判定');
}

// 3. 爆發內容條件破棄：種類不符不破棄、符合才破棄
{
  const clause = clauseWith('BS63-088', 'destroyOpponentBurst',
    (a) => a.types?.includes('magic'));
  assert.ok(clause, '爆發內容條件解析');
  const g = newGame();
  const spiritBurst = db.allCards().find((c) => c.type === 'spirit'
    && clausesOf(c.id).some((cl) => cl.kind === 'burst'));
  const magicBurst = db.allCards().find((c) => c.type === 'magic'
    && clausesOf(c.id).some((cl) => cl.kind === 'burst'));
  g._p(1).burstZone = [
    { uid: 'b-spirit', cardId: spiritBurst.id },
    { uid: 'b-magic', cardId: magicBurst.id },
  ];
  g._enqueueClause(0, inst('src', 'BS63-088', []), clause);
  g._processEffects();
  assert.deepEqual(g._p(1).burstZone.map((b) => b.uid), ['b-spirit'],
    '只破棄魔法爆發、精靈爆發保留');
  ok('爆發內容條件破棄');
}

// 4. 核心移動封鎖 / Flash封鎖
{
  const g = newGame();
  const holder = inst('holder', 'P21-05');
  const attacker = inst('atk', 'P21-05');
  g._p(0).field.push(holder, attacker);
  const target = inst('target', anySpirit.id, [1, 1]);
  g._p(1).field.push(target);
  g.pendingAttack = { attackerUid: 'atk', blockerUid: null, flashPhase: 'block' };
  gotoStep(g, 'main', 1);
  g._p(1).reserve = 5;
  assert.throws(() => g.attachCore(1, 'target', 1), /不能移動核心/,
    '綠精靈攻擊中對手不能移動核心');

  const g2 = newGame();
  g2._p(0).field.push(inst('holder', 'CB15-X03', [1, 1, 1, 1, 1, 1]));
  g2._p(0).life = 2;
  gotoStep(g2, 'attack', 0);
  g2.pendingAttack = { attackerUid: 'holder', blockerUid: null, flashPhase: 'preBlock', flashPriority: 1, flashPasses: [] };
  const flashMagic = db.allCards().find((c) => c.type === 'magic' && c.cost <= 2
    && clausesOf(c.id).some((cl) => cl.kind === 'magicFlash'));
  g2._p(1).hand = [flashMagic.id];
  g2._p(1).reserve = 10;
  assert.throws(() => g2.playCard(1, 0), /Flash/, '生命2以下對手不能使用Flash');
  ok('核心移動/Flash封鎖');
}

// 5. 費用依數量減少 / 顏色例外限制 / 棄卻區張數額外費用 / 魔法使用支付
{
  const g = newGame();
  const before = g.playCost(0, card('BS72-015')).finalCost;
  g._p(1).field.push(inst('o1', anySpirit.id), inst('o2', anySpirit.id));
  const after = g.playCost(0, card('BS72-015')).finalCost;
  assert.ok(after < before, '依數量減費套用');
  assert.ok(hasAction('BS72-015', 'costDownPerCount', (a) => a.cap === 9), '減費上限解析');

  const g2 = newGame();
  g2._p(0).field.push(inst('holder', 'BS75-CP05'));
  const yellow = db.allCards().find((c) => (c.colors || []).includes('yellow'));
  const red = db.allCards().find((c) => (c.colors || []).length === 1
    && c.colors[0] === 'red');
  assert.equal(g2._playRestrictionBlocks(1, yellow), false, '黃卡可使用');
  assert.equal(g2._playRestrictionBlocks(1, red), true, '黃以外卡被擋');

  const g3 = newGame();
  g3._p(0).field.push(inst('holder', 'BS66-053'));
  const targetCard = db.allCards().find((c) => c.type === 'spirit' && c.cost === 3
    && !(c.colors || []).includes('blue'));
  const base = g3.playCost(1, targetCard).finalCost;
  g3._p(1).cardTrash = Array(10).fill(anySpirit.id);
  assert.equal(g3.playCost(1, targetCard).finalCost, base + 2,
    '棄卻區每5枚額外+1費');

  const g4 = newGame();
  g4._p(0).field.push(inst('holder', 'BSC47-001'));
  const magic = db.allCards().find((c) => c.type === 'magic' && c.cost === 3);
  const magicBase = newGame().playCost(1, magic).finalCost;
  assert.equal(g4.playCost(1, magic).finalCost, magicBase + 1, '魔法使用額外支付1');
  ok('費用減少/限制/額外費用');
}

// 6. 儲備支付封鎖：改由場上超額核心支付
{
  const g = newGame();
  g._p(0).field.push(inst('holder', 'BS72-X03'));
  const payer = inst('payer', anySpirit.id, [1, 1, 1, 1]);
  g._p(1).field.push(payer);
  g._p(1).reserve = 10;
  // 批次15：BS72-X03 是「そうしたとき」延遲條款＋對手儲備>=4條件，
  // 前段效果未結算時正確不封鎖；結算後才封鎖。
  assert.equal(g._reservePayLocked(1), false, '延遲條款未觸發不封鎖');
  g._bumpEvent('effectResolved', 0, 1, 'BS72-X03');
  assert.equal(g._reservePayLocked(1), true, '儲備支付封鎖判定');
  const reserveBefore = g._p(1).reserve;
  const coresBefore = payer.cores.length;
  g._payCost(1, 2);
  assert.equal(g._p(1).reserve, reserveBefore, '儲備不被扣除');
  assert.equal(payer.cores.length, coresBefore - 2, '場上核心真支付');
  ok('儲備支付封鎖');
}

// 7. 場上魔法破棄 / 生命下限 / 生命增減封鎖
{
  const g = newGame();
  const clause = clauseWith('BSC48-001', 'destroyOpponentFieldMagic');
  const cheapMagic = db.allCards().find((c) => c.type === 'magic' && c.cost <= 4);
  const expensiveMagic = db.allCards().find((c) => c.type === 'magic' && c.cost > 4);
  g._p(1).mirageZone = [
    inst('m-cheap', cheapMagic.id, []),
    inst('m-exp', expensiveMagic.id, []),
  ];
  resolve(g, 0, inst('src', 'BSC48-001'), clause,
    actionOf('BSC48-001', 'destroyOpponentFieldMagic'));
  assert.deepEqual(g._p(1).mirageZone.map((c) => c.uid), ['m-exp'],
    '只破棄費用上限內場上魔法');

  const g2 = newGame();
  g2._p(0).field.push(inst('holder', 'BS63-XX01', [1, 1, 1]));
  g2._p(0).life = 1;
  assert.equal(g2._lifeDamageAllowed(0, 3, inst('atk', anySpirit.id), false), 0,
    '生命下限1不歸零');

  const g3 = newGame();
  g3._p(0).field.push(inst('holder', 'BSC49-096', []));
  assert.equal(g3._lifeDamageAllowed(0, 1, inst('atk', anySpirit.id), true), 0,
    '生命增減封鎖擋傷害');
  const lifeBefore = g3._p(0).life;
  const coreClause = { body: 'ボイドからコア1個をライフに置く', actions: [{ type: 'coreToLife', count: 1 }] };
  resolve(g3, 0, inst('src', anySpirit.id), coreClause, coreClause.actions[0]);
  assert.equal(g3._p(0).life, lifeBefore, '生命增減封鎖擋回復');
  ok('場上魔法破棄/生命保護');
}

// 8. 棄卻區使用許可（具名存在條件）
{
  const hades = db.allCards().find((c) => c.name.includes('契約神ハデス'));
  assert.ok(hades && hasAction('BS68-077', 'playFromZone', (a) => a.zone === 'trash'));
  const g = newGame();
  gotoStep(g, 'main', 0);
  g._p(0).cardTrash = ['BS68-077'];
  g._p(0).reserve = 10;
  assert.throws(() => g.playCardFromZone(0, 'trash', 0), /條件|不能/,
    '無具名存在不能從棄卻區使用');
  g._p(0).field.push(inst('hades', hades.id, [1, 1, 1]));
  g._p(1).field.push(inst('victim', anySpirit.id, [1]));
  g.playCardFromZone(0, 'trash', 0);
  assert.ok(g.log.some((e) => e.type === 'play-magic' && e.cardId === 'BS68-077'),
    '具名存在時可從棄卻區使用魔法');
  ok('棄卻區使用許可');
}

// 9. 爆發設置封鎖 / ミラージュ設置費用封鎖
{
  const g = newGame();
  gotoStep(g, 'main', 1);
  const whiteSpirit = db.allCards().find((c) => c.type === 'spirit'
    && (c.colors || []).length === 1 && c.colors[0] === 'white');
  g._p(0).field.push(inst('holder', 'BS40-CP03', [1, 1, 1]),
    inst('w1', whiteSpirit.id), inst('w2', whiteSpirit.id), inst('w3', whiteSpirit.id));
  const burstCard = db.allCards().find((c) => clausesOf(c.id).some((cl) => cl.kind === 'burst'));
  g._p(1).hand = [burstCard.id];
  g.burstSetThisTurn = 0;
  assert.throws(() => g.setBurst(1, 0), /不能設置爆發/, '爆發設置被擋');

  const mirageCard = db.allCards().find((c) => {
    const cost = newGame().mirageCost(c);
    return cost !== null && cost < c.cost;
  });
  assert.ok(mirageCard, '找到ミラージュ卡');
  const g2 = newGame();
  gotoStep(g2, 'main', 0);
  g2._p(0).field.push(inst('holder', 'BS76-034', [1, 1]));
  g2._p(0).hand = [mirageCard.id];
  g2._p(0).reserve = g2.mirageCost(mirageCard);
  assert.throws(() => g2.setMirage(0, 0), /儲備|不足/, 'ミラージュ須付原本費用');
  g2._p(0).reserve = mirageCard.cost;
  g2.setMirage(0, 0);
  assert.equal(g2._p(0).mirageZone.length, 1, '付原本費用後可設置');
  ok('設置封鎖');
}

// 10. Brave容量忽略 / Brave狀態封鎖 / 疲勞不攻・不攔
{
  const g = newGame();
  const host = inst('host', anySpirit.id);
  host.bravedWith = [{ uid: 'b1', cardId: anySpirit.id }, { uid: 'b2', cardId: anySpirit.id }];
  assert.equal(g._braveCapacity(host, card('BS76-067')), true, '容量忽略Brave可追加合體');

  const g2 = newGame();
  gotoStep(g2, 'main', 0);
  g2._p(1).field.push(inst('holder', 'BSC39-RV001', [1, 1, 1, 1, 1, 1]));
  const host2 = inst('host', anySpirit.id);
  host2.bravedWith = [{ uid: 'b1', cardId: 'BS76-067' }];
  g2._p(0).field.push(host2);
  assert.throws(() => g2.separateBrave(0, 'host'), /Brave/, 'Brave分離被擋');

  const g3 = newGame();
  gotoStep(g3, 'attack', 0);
  const attacker = inst('atk', 'BS53-CP08', [1, 1, 1]);
  attacker.summonedTurn = g3.turnNumber;
  g3._p(0).field.push(attacker);
  g3.declareAttack(0, 'atk');
  assert.equal(attacker.exhausted, false, '疲勞せずに攻擊');

  const g4 = newGame();
  gotoStep(g4, 'attack', 0);
  const atk4 = inst('atk', anySpirit.id, [1]);
  const blocker = inst('blk', 'BS38-026', [1, 1, 1, 1, 1]);
  g4._p(0).field.push(atk4);
  g4._p(1).field.push(blocker);
  g4.pendingAttack = { attackerUid: 'atk', blockerUid: null, flashPhase: 'block' };
  g4.declareBlock(1, 'blk');
  assert.equal(blocker.exhausted, false, '疲勞せずに攔截');
  ok('Brave/疲勞不攻不攔');
}

// 11. 視為賦予（顏色/卡名/系統/最低Lv）與計數視為
{
  const g = newGame();
  const target = inst('target', anySpirit.id);
  g._p(0).field.push(target);
  const beforeColors = g.instanceColors(target).length;
  resolve(g, 0, inst('src', 'P079', []), clauseWith('P079', 'colorGive'),
    actionOf('P079', 'colorGive'));
  assert.equal(g.instanceColors(target).length, beforeColors + 1, '顏色賦予真結算');

  const g2 = newGame();
  const own = inst('own', anySpirit.id);
  const opp = inst('opp', anySpirit.id);
  g2._p(0).field.push(own);
  g2._p(1).field.push(opp);
  resolve(g2, 0, inst('src', 'PB12-03', []), clauseWith('PB12-03', 'nameTreat'),
    actionOf('PB12-03', 'nameTreat', (a) => a.scope === 'ownAll'));
  assert.ok(g2._instanceNames(own).some((n) => n.includes('ペンタン')), '全體卡名視為');
  resolve(g2, 0, inst('src', 'CB27-018', []), clauseWith('CB27-018', 'nameTreat'),
    actionOf('CB27-018', 'nameTreat', (a) => a.scope === 'opponentTarget'));
  assert.ok(g2._instanceNames(opp).includes('ガンダム'), '對手卡名視為');

  const g3 = newGame();
  const bird = db.allCards().find((c) => c.type === 'spirit'
    && (c.family || []).includes('歌鳥'));
  const birdInst = inst('bird', bird.id);
  g3._p(0).field.push(birdInst);
  resolve(g3, 0, inst('src', 'BS12-034'), clauseWith('BS12-034', 'familyTreat'),
    actionOf('BS12-034', 'familyTreat', (a) => a.scope === 'ownAll'));
  assert.ok(g3._instanceFamilies(birdInst).includes('星魂'), '系統賦予真結算');

  const g4 = newGame();
  const opp4 = inst('opp', anySpirit.id, [1, 1, 1, 1, 1]);
  g4._p(1).field.push(opp4);
  resolve(g4, 0, inst('src', 'BS69-087', []), clauseWith('BS69-087', 'lvTreat'),
    actionOf('BS69-087', 'lvTreat', (a) => a.minLv));
  assert.equal(g4.levelOf(opp4), 1, '最低Lv視為');

  const g5 = newGame();
  const holder = inst('holder', 'BS74-063');
  g5._p(0).field.push(holder);
  g5.pendingAttack = { attackerUid: 'holder', blockerUid: null, flashPhase: 'block' };
  g5._p(1).counter = 1;
  assert.equal(g5._effectiveCounter(1), 5, '對手計數視為5');
  const counterClause = { body: '自分のカウント+1する', actions: [{ type: 'counterAdd', count: 1 }] };
  resolve(g5, 1, inst('src', anySpirit.id), counterClause, counterClause.actions[0]);
  assert.equal(g5._p(1).counter, 1, '計數增減封鎖');
  ok('視為賦予/計數視為');
}

// 12. 核心增益轉向 / 攔截Lv限制 / 爆發發動費用 / 攻擊步驟結束封鎖
{
  const g = newGame();
  const holder = inst('holder', 'BS68-NX01', [1, 1]);
  g._p(0).field.push(holder);
  const reserveBefore = g._p(1).reserve;
  const coresBefore = holder.cores.length;
  const clause = { body: 'ボイドからコア1個をリザーブに置く', actions: [{ type: 'coreToReserve', count: 1 }] };
  resolve(g, 1, inst('src', anySpirit.id), clause, clause.actions[0]);
  assert.equal(g._p(1).reserve, reserveBefore, '對手儲備不增加');
  assert.equal(holder.cores.length, coresBefore + 1, '核心轉向持有者');

  const g2 = newGame();
  gotoStep(g2, 'attack', 0);
  const atk = inst('atk', 'BSC43-RV007', [1, 1, 1, 1, 1]);
  atk.exhausted = true;
  const blocker = inst('blk', anySpirit.id, [1]);
  g2._p(0).field.push(atk);
  g2._p(1).field.push(blocker);
  g2.pendingAttack = { attackerUid: 'atk', blockerUid: null, flashPhase: 'block' };
  assert.throws(() => g2.declareBlock(1, 'blk'), /Lv4/, '低Lv不能攔截');

  const g3 = newGame();
  g3._p(0).field.push(inst('holder', 'BS50-067'));
  const burstCard = db.allCards().find((c) => clausesOf(c.id).some((cl) => cl.kind === 'burst'));
  g3._p(1).burstZone = [{ uid: 'burst1', cardId: burstCard.id }];
  g3._p(1).reserve = 1;
  g3.pendingBurstHint = { ownerIdx: 1, uids: ['burst1'] }; // 批次28：發動需在觸發窗口
  assert.throws(() => g3.activateBurst(1, 'burst1'), /儲備|不足|支付/,
    '爆發發動費用不足被擋');
  assert.equal(g3._p(1).burstZone.length, 1, '付不出時爆發保留');
  g3._p(1).reserve = 5;
  const coreTrashBefore = g3._p(1).coreTrash;
  g3.activateBurst(1, 'burst1');
  assert.ok(g3._p(1).coreTrash >= coreTrashBefore + 2, '爆發發動真支付2');

  const g4 = newGame();
  gotoStep(g4, 'attack', 0);
  const holder4 = inst('holder', 'BS76-039', [1, 1]);
  g4._p(0).field.push(holder4);
  g4.pendingAttack = { attackerUid: 'holder', blockerUid: null, flashPhase: 'block' };
  const endClause = { body: 'アタックステップを終了する', actions: [{ type: 'endAttackStep' }] };
  resolve(g4, 1, inst('src', anySpirit.id), endClause, endClause.actions[0]);
  assert.notEqual(g4._endAttackStepRequested, true, '攻擊步驟結束被擋');
  ok('轉向/Lv攔截/爆發費用/步驟封鎖');
}

// 13. 指定費用效果封鎖 / 時機移轉（關鍵字→攔截時）
{
  const g = newGame();
  // 批次15：條款條件「自分の「契約神ケイオス」があるとき」需真判定，補上該卡
  g._p(0).field.push(inst('holder', 'BS75-AX03'), inst('chaos', 'BS75-CX04'));
  const oppSpirit = inst('opp', anySpirit.id);
  g._p(1).field.push(oppSpirit);
  const clause = clauseWith('BS75-AX03', 'chooseEffectCostLock');
  resolve(g, 0, inst('src', 'BS75-AX03'), clause,
    actionOf('BS75-AX03', 'chooseEffectCostLock'));
  assert.equal(g._effectsNegated(1, oppSpirit, ['summon']), true,
    '指定費用效果被無效');
  const otherCost = db.allCards().find((c) => c.type === 'spirit'
    && c.cost !== card(anySpirit.id).cost);
  assert.equal(g._effectsNegated(1, inst('other', otherCost.id), ['summon']), false,
    '其他費用效果不被無效');

  assert.ok(hasAction('BS07-066', 'timingShift',
    (a) => a.from === 'keywordEffect' && a.to === 'block'), '關鍵字時機移轉解析');
  const g2 = newGame();
  g2._p(0).field.push(inst('holder', 'BS07-066', [1, 1]));
  const kwClause = {
    body: '【強襲】相手のスピリット1体を疲労させる',
    raw: '【強襲】相手のスピリット1体を疲労させる',
    trigger: 'attack', actions: [{ type: 'exhaust', side: 'opponent', count: 1 }],
  };
  assert.equal(g2._timingShiftMatches(0, inst('s', anySpirit.id), kwClause, ['block']),
    true, '關鍵字效果移轉到攔截時');
  ok('指定費用封鎖/時機移轉');
}

// 14. 存在/事件/召喚來源條件真判定
{
  const g = newGame();
  assert.equal(g._conditionMet(
    { body: '自分のトラッシュが3枚以上あるとき、1枚ドローする' }, 0, null), false);
  g._p(0).cardTrash = [anySpirit.id, anySpirit.id, anySpirit.id];
  assert.equal(g._conditionMet(
    { body: '自分のトラッシュが3枚以上あるとき、1枚ドローする' }, 0, null), true,
    '棄卻區張數條件');

  const manifestInst = inst('m', anySpirit.id);
  assert.equal(g._conditionMet(
    { body: 'このスピリットが《顕現》していたとき、1枚ドローする' }, 0, manifestInst), false);
  manifestInst.summonedFrom = 'manifest';
  assert.equal(g._conditionMet(
    { body: 'このスピリットが《顕現》していたとき、1枚ドローする' }, 0, manifestInst), true,
    '顕現召喚來源條件');

  const familyCard = db.allCards().find((c) => c.type === 'spirit' && c.family?.length);
  const fam = familyCard.family[0];
  const summonBody = `自分が系統：「${fam}」を持つスピリットカードを召喚するとき、1枚ドローする`;
  assert.equal(g._conditionMet({ body: summonBody }, 0, null,
    { playingCard: familyCard }), true, '系統召喚條件（playingCard）');
  const otherFamily = db.allCards().find((c) => c.type === 'spirit'
    && c.family?.length && !c.family.includes(fam));
  assert.equal(g._conditionMet({ body: summonBody }, 0, null,
    { playingCard: otherFamily }), false, '系統不符不成立');
  ok('存在/事件/召喚來源條件');
}

console.log(`\n全部 ${passed} 項批次9-A測試通過`);
