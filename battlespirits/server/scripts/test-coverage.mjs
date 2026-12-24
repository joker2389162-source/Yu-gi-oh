// 覆蓋率擴充測試：全體BP、指定攻擊、條件判定、付費召喚、覆蓋率下限。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import { parseCardEffects, effectCoverage } from '../../shared/engine/effects.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const db = createCardDatabase({ cardsData: load('cards.json'), setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData: load('symbols.json') });
const starters = load('starters.json').starters;
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };
const inst = (uid, cardId, cores = [1, 1, 1]) => ({ uid, cardId, cores, summonedTurn: 0, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, kourinStack: [cardId] });
const findCard = (pred) => db.allCards().find((c) => !c.id.startsWith('DEMO') && pred(c));

// 1. 覆蓋率下限（擴充後）
{
  const real = db.allCards().filter((c) => !c.id.startsWith('DEMO'));
  const r = effectCoverage(real);
  const actionable = (r.clauseParsed + r.clausePartial) / r.clauseTotal;
  const full = r.clauseParsed / r.clauseTotal;
  console.log(`   （可結算 ${(100 * actionable).toFixed(1)}%，完整 ${(100 * full).toFixed(1)}%）`);
  assert.ok(actionable > 0.91);
  assert.ok(full > 0.76);
  const standard = real.filter((c) => ['26RBS01', '26RBS02', '26RCB01', '26RSD07'].includes(c.set));
  const rs = effectCoverage(standard);
  const stdActionable = (rs.clauseParsed + rs.clausePartial) / rs.clauseTotal;
  console.log(`   （標準賽可結算 ${(100 * stdActionable).toFixed(1)}%）`);
  assert.ok(stdActionable > 0.98);
  const magic = real.filter((c) => c.type === 'magic');
  const rm = effectCoverage(magic);
  const magicActionable = (rm.clauseParsed + rm.clausePartial) / rm.clauseTotal;
  console.log(`   （魔法可結算 ${(100 * magicActionable).toFixed(1)}%）`);
  assert.ok(magicActionable > 0.90);
  ok('覆蓋率下限');
}

// 2. 全體 BP 加成
{
  const card = findCard((c) => parseCardEffects(c).some((cl) => cl.actions.some((a) => a.type === 'bpModify' && a.all && a.side === 'own')));
  assert.ok(card);
  const spirit = findCard((c) => c.type === 'spirit');
  const g = new Game([starters[0], starters[1]], db); g.start();
  const a = inst('a', spirit.id), b = inst('b', spirit.id);
  g._p(0).field.push(a, b);
  const clause = parseCardEffects(card).find((cl) => cl.actions.some((x) => x.type === 'bpModify' && x.all));
  const beforeA = g.effectiveBp(a), beforeB = g.effectiveBp(b);
  for (const action of clause.actions) g._resolveAction(0, a, clause, action);
  assert.ok(g.effectiveBp(a) > beforeA && g.effectiveBp(b) > beforeB, '全體 BP 上升');
  ok(`全體BP加成 (${card.id})`);
}

// 3. 指定攻擊：打疲勞精靈、不能被其他卡攔截
{
  const attacker = findCard((c) => c.type === 'spirit' && (c.bp || 0) >= 6000 && /指定してアタックできる/.test(c.text || '') && !/アタックできない|疲労させる/.test(c.text || '')); // 批次37：指定攻擊須具能力
  const weak = findCard((c) => c.type === 'spirit' && (c.bp || 0) > 0 && c.bp <= 3000);
  const g = new Game([starters[0], starters[1]], db); g.start();
  g._p(0).field.push(inst('atk', attacker.id));
  const tired = inst('tired', weak.id, [1]); tired.exhausted = true;
  g._p(1).field.push(tired, inst('other', weak.id, [1]));
  g.stepIndex = 5;
  g.declareAttack(0, 'atk', 'tired');
  assert.throws(() => g.declareBlock(1, 'other'), /指定攻擊/);
  const lifeBefore = g._p(1).life;
  g.declareBlock(1, null);
  assert.ok(!g._p(1).field.some((c) => c.uid === 'tired'), '指定目標被戰鬥破壞');
  assert.equal(g._p(1).life, lifeBefore, '指定攻擊不扣生命');
  ok('指定攻擊');
}

// 4. 條件判定：精靈數量／計數／手牌
{
  const g = new Game([starters[0], starters[1]], db); g.start();
  const spirit = findCard((c) => c.type === 'spirit');
  g._p(0).field.push(inst('a', spirit.id));
  assert.equal(g._conditionMet({ body: '自分のスピリットが2体以上いるなら、1枚ドローする' }, 0, null), false);
  g._p(0).field.push(inst('b', spirit.id));
  assert.equal(g._conditionMet({ body: '自分のスピリットが2体以上いるなら、1枚ドローする' }, 0, null), true);
  g._p(0).counter = 3;
  assert.equal(g._conditionMet({ body: '自分のカウント3以上なら、1枚ドローする' }, 0, null), true);
  assert.equal(g._conditionMet({ body: '自分のカウント5以上なら、1枚ドローする' }, 0, null), false);
  ok('條件判定（數量/計數）');
}

// 5. 付費召喚解析與結算
{
  const card = findCard((c) => parseCardEffects(c).some((cl) => cl.actions.some((a) => a.type === 'summonPaid')));
  assert.ok(card, '需要付費召喚卡');
  const clause = parseCardEffects(card).find((cl) => cl.actions.some((a) => a.type === 'summonPaid'));
  assert.ok(clause.actions.find((a) => a.type === 'summonPaid'));
  ok(`付費召喚解析 (${card.id})`);
}


// 6. 批次4：可能形核心移除（ボイド）不打自己、指定目標核心移除
{
  const card = findCard((c) => parseCardEffects(c).some((cl) =>
    cl.actions.some((a) => a.type === 'coreRemove' && a.to === 'void')));
  assert.ok(card, '需要ボイド核心移除卡');
  const spirit = findCard((c) => c.type === 'spirit');
  const g = new Game([starters[0], starters[1]], db); g.start();
  const mine = inst('mine', spirit.id, [1, 1, 1]);
  const theirs = inst('theirs', spirit.id, [1, 1, 1, 1]);
  g._p(0).field.push(mine); g._p(1).field.push(theirs);
  const clause = parseCardEffects(card).find((cl) =>
    cl.actions.some((a) => a.type === 'coreRemove' && a.to === 'void'));
  const action = clause.actions.find((a) => a.type === 'coreRemove' && a.to === 'void');
  g._resolveAction(0, mine, clause, action);
  assert.equal(mine.cores.length, 3, '自己核心不被移除');
  assert.ok(theirs.cores.length < 4, '對手核心被移除到虛空');
  ok(`核心移除到虛空 (${card.id})`);
}

// 7. 批次4：條件真判定（カウント以下／BP以上いる／系統いる）
{
  const g = new Game([starters[0], starters[1]], db); g.start();
  g._p(0).counter = 2;
  assert.equal(g._conditionMet({ body: '自分のカウント3以下のとき、1枚ドローする', trigger: 'summon' }, 0, null), true);
  assert.equal(g._conditionMet({ body: '自分のカウント1以下のとき、1枚ドローする', trigger: 'summon' }, 0, null), false);
  const spirit = findCard((c) => c.type === 'spirit' && (c.family || []).length);
  g._p(0).field.push(inst('a', spirit.id, [1, 1, 1, 1, 1]));
  const fam = spirit.family[0];
  assert.equal(g._conditionMet({ body: `系統：「${fam}」を持つ自分のスピリットがいるなら、1枚ドローする`, trigger: 'summon' }, 0, null), true);
  assert.equal(g._conditionMet({ body: 'BP999999以上の自分のスピリットがいるなら、1枚ドローする', trigger: 'summon' }, 0, null), false);
  ok('批次4條件判定');
}

// 8. 批次4：召喚條件強制 + 費用增加
{
  const condCard = findCard((c) => /召喚条件[:：]コスト\d+以上の自分のスピリット\d+体以上/.test(c.text || ''));
  assert.ok(condCard, '需要召喚條件卡');
  const g = new Game([starters[0], starters[1]], db); g.start();
  assert.equal(g.canAffordPlay(0, condCard), false, '場上無符合精靈時不可召喚');
  const costUpCard = findCard((c) => parseCardEffects(c).some((cl) =>
    cl.actions.some((a) => a.type === 'costUp')));
  assert.ok(costUpCard, '需要費用增加卡');
  const spirit = findCard((c) => c.type === 'spirit');
  const before = g.playCost(0, spirit).finalCost;
  g._p(1).field.push(inst('cu', costUpCard.id, [1, 1, 1, 1, 1]));
  assert.ok(g.playCost(0, spirit).finalCost > before, '對手費用增加生效');
  ok(`召喚條件/費用增加 (${condCard.id}/${costUpCard.id})`);
}

// 9. 批次4：手牌設置爆發 + 破棄對手爆發 + 據點擬人化
{
  const burstCard = findCard((c) => parseCardEffects(c).some((cl) => cl.kind === 'burst'));
  const g = new Game([starters[0], starters[1]], db); g.start();
  g._p(0).hand = [burstCard.id];
  g._resolveAction(0, null, { trigger: 'summon', body: '' }, { type: 'setBurstHand', count: 1 });
  assert.equal(g._p(0).burstZone.length, 1, '手牌爆發已設置');
  g._resolveAction(1, null, { trigger: 'summon', body: '' }, { type: 'destroyOpponentBurst', count: 1 });
  assert.equal(g._p(0).burstZone.length, 0, '對手爆發被破棄');
  const nexus = findCard((c) => c.type === 'nexus');
  const nInst = inst('nx', nexus.id, [1, 1, 1]);
  g._p(0).field.push(nInst);
  g._resolveAction(0, null, { trigger: 'summon', body: '' }, { type: 'animateNexus' });
  assert.equal(nInst.animated, true);
  assert.ok(g.canCombat(nInst), '擬人化據點可戰鬥');
  assert.equal(g.effectiveBp(nInst), 7000);
  ok('爆發設置/破棄/據點擬人化');
}

// 10. 批次5：核心搬移通用型（棄核→場上、對手生命→棄核、各自保留1個）
{
  const spirit = findCard((c) => c.type === 'spirit');
  const g = new Game([starters[0], starters[1]], db); g.start();
  const mine = inst('mine', spirit.id, [1]);
  g._p(0).field.push(mine);
  g._p(0).coreTrash = 3;
  g._resolveAction(0, mine, { trigger: 'summon', body: '' },
    { type: 'coreFromTrash', count: 2, dest: 'field', targets: 1 });
  assert.equal(mine.cores.length, 3, '棄核核心移到自己精靈');
  assert.equal(g._p(0).coreTrash, 1);
  const lifeBefore = g._p(1).life, trashBefore = g._p(1).coreTrash;
  g._resolveAction(0, mine, { trigger: 'summon', body: '' },
    { type: 'lifeDamage', count: 1, to: 'trash' });
  assert.equal(g._p(1).life, lifeBefore - 1);
  assert.equal(g._p(1).coreTrash, trashBefore + 1, '生命核心進棄核而非儲備');
  const plainSpirit = findCard((c) => c.type === 'spirit'
    && !parseCardEffects(c).some((cl) => cl.actions.some((a) => a.type === 'coreProtection')));
  const t1 = inst('t1', plainSpirit.id, [1, 1, 1, 1]);
  const t2 = inst('t2', plainSpirit.id, [1, 1, 1]);
  g._p(1).field.push(t1, t2);
  g._resolveAction(0, mine, { trigger: 'summon', body: '' },
    { type: 'coreRemove', side: 'opponent', count: 99, keepCores: 1, targets: 99, all: true, to: 'reserve' });
  assert.equal(t1.cores.length, 1, '各自保留1個核心');
  assert.equal(t2.cores.length, 1);
  ok('批次5核心搬移');
}

// 11. 批次5：留場（效果破壞留場、戰鬥破壞不留）+ 破壞時回手
{
  const surviveCard = findCard((c) => parseCardEffects(c).some((cl) =>
    cl.actions.some((a) => a.type === 'survive' && a.scope === 'self' && a.effectOnly)));
  assert.ok(surviveCard, '需要效果限定留場卡');
  const spirit = findCard((c) => c.type === 'spirit');
  const g = new Game([starters[0], starters[1]], db); g.start();
  const sInst = inst('sv', surviveCard.id, [1, 1, 1, 1, 1]);
  g._p(0).field.push(sInst);
  g._destroy(0, 'sv', 'effect');
  assert.ok(g._p(0).field.some((c) => c.uid === 'sv'), '效果破壞時留場');
  g._destroy(0, 'sv', 'battle');
  assert.ok(!g._p(0).field.some((c) => c.uid === 'sv'), '戰鬥破壞不留場（效果限定）');
  const returnCard = findCard((c) => parseCardEffects(c).some((cl) =>
    cl.actions.some((a) => a.type === 'returnToHand' && a.onDestroy)));
  assert.ok(returnCard, '需要破壞時回手卡');
  const g2 = new Game([starters[0], starters[1]], db); g2.start();
  g2._p(0).field.push(inst('rt', returnCard.id, [1, 1, 1]));
  const handBefore = g2._p(0).hand.length;
  g2._destroy(0, 'rt', 'battle');
  assert.equal(g2._p(0).hand.length, handBefore + 1, '破壞時回手牌');
  ok(`留場/回手 (${surviveCard.id}/${returnCard.id})`);
}

// 12. 批次5：生命保護 + 打出限制 + 效果無效
{
  const spirit = findCard((c) => c.type === 'spirit' && (c.bp || 0) >= 5000);
  const g = new Game([starters[0], starters[1]], db); g.start();
  const atk = inst('atk', spirit.id);
  g._p(0).field.push(atk);
  // 直接掛生命保護條款卡（找真實卡）
  const lifeCard = findCard((c) => parseCardEffects(c).some((cl) =>
    cl.actions.some((a) => a.type === 'lifeProtection' && a.cap === 0 && !a.attackerCoreMax && !a.attackerBpMax)));
  assert.ok(lifeCard, '需要生命保護卡');
  g._p(1).field.push(inst('lp', lifeCard.id, [1, 1, 1, 1, 1]));
  assert.equal(g._lifeDamageAllowed(1, 2, atk, true), 0, '生命不減');
  const magic = findCard((c) => c.type === 'magic');
  const restCard = findCard((c) => parseCardEffects(c).some((cl) =>
    cl.actions.some((a) => a.type === 'playRestriction' && a.kind === 'magic' && !a.oncePerTurn)));
  assert.ok(restCard, '需要魔法限制卡');
  const g2 = new Game([starters[0], starters[1]], db); g2.start();
  g2._p(1).field.push(inst('rest', restCard.id, [1, 1, 1, 1, 1]));
  assert.equal(g2.canAffordPlay(0, magic), false, '對手魔法限制生效');
  // 批次15：條件型無效（合體/戰鬥中）未滿足時正確不生效，選常駐型（trigger null）
  const negCard = findCard((c) => parseCardEffects(c).some((cl) =>
    cl.trigger === null
    // 批次18：召喚するとき等條件型無效需事件成立才生效，常駐型排除條件句
    && !/(?:するとき|したとき|している間|いる間|ある間)、/.test(cl.body)
    && cl.actions.some((a) => a.type === 'effectNegation' && a.scope === 'opponentAll')));
  assert.ok(negCard, '需要效果無效卡');
  const g3 = new Game([starters[0], starters[1]], db); g3.start();
  g3._p(1).field.push(inst('neg', negCard.id, [1, 1, 1, 1, 1]));
  const victim = inst('vic', spirit.id);
  g3._p(0).field.push(victim);
  assert.equal(g3._effectsNegated(0, victim, ['summon']), true, '對手全體效果無效');
  ok(`生命保護/打出限制/效果無效 (${lifeCard.id}/${restCard.id}/${negCard.id})`);
}

// 13. 批次5：視為（顏色/符號固定）+ 強化 + 強制攻擊/戰鬥鎖定
{
  const colorCard = findCard((c) => parseCardEffects(c).some((cl) =>
    cl.actions.some((a) => a.type === 'colorTreat')));
  assert.ok(colorCard, '需要顏色視為卡');
  const g = new Game([starters[0], starters[1]], db); g.start();
  const cInst = inst('ct', colorCard.id, [1, 1, 1, 1, 1]);
  g._p(0).field.push(cInst);
  const treatColors = parseCardEffects(colorCard)
    .flatMap((cl) => cl.actions).find((a) => a.type === 'colorTreat').colors;
  for (const col of treatColors) assert.ok(g.instanceColors(cInst).includes(col), '視為顏色生效');
  const symCard = findCard((c) => parseCardEffects(c).some((cl) =>
    cl.actions.some((a) => a.type === 'symbolSet' && a.scope === 'self')));
  if (symCard) {
    const sInst = inst('sym', symCard.id, [1, 1, 1, 1, 1]);
    g._p(0).field.push(sInst);
    const setCount = parseCardEffects(symCard)
      .flatMap((cl) => cl.actions).find((a) => a.type === 'symbolSet').count;
    assert.equal(g.instanceSymbolCount(sInst), setCount, '符號固定生效');
  }
  // 強化：疲勞體數+1
  const enhCard = findCard((c) => parseCardEffects(c).some((cl) =>
    cl.actions.some((a) => a.type === 'enhance' && a.kind === 'exhaust')));
  assert.ok(enhCard, '需要疲勞強化卡');
  const spirit = findCard((c) => c.type === 'spirit');
  const g2 = new Game([starters[0], starters[1]], db); g2.start();
  g2._p(0).field.push(inst('enh', enhCard.id, [1, 1, 1, 1, 1]));
  const e1 = inst('e1', spirit.id), e2 = inst('e2', spirit.id);
  g2._p(1).field.push(e1, e2);
  g2._resolveAction(0, null, { trigger: 'summon', body: '' },
    { type: 'exhaust', side: 'opponent', count: 1 });
  assert.ok(e1.exhausted && e2.exhausted, '強化後疲勞2體');
  // 強制攻擊 + 戰鬥鎖定
  const g3 = new Game([starters[0], starters[1]], db); g3.start();
  const plain = findCard((c) => c.type === 'spirit' && (c.bp || 0) >= 5000
    && !/アタックできない|ブロックできない/.test(c.text || ''));
  const f1 = inst('f1', plain.id), f2 = inst('f2', plain.id);
  g3._p(0).field.push(f1, f2);
  g3._resolveAction(1, null, { trigger: 'summon', body: '' },
    { type: 'forcedAttack', side: 'opponent', count: 1 });
  const forced = g3._p(0).field.find((c) => c.forcedAttackTurn === g3.turnCounter);
  assert.ok(forced, '強制攻擊標記');
  g3.stepIndex = 5;
  const other = forced.uid === 'f1' ? 'f2' : 'f1';
  assert.throws(() => g3.declareAttack(0, other), /必須先攻擊/);
  const lockTarget = inst('lock', plain.id);
  g3._p(1).field.push(lockTarget);
  g3._applyOneTarget(0, null, { trigger: 'summon', body: '' },
    { type: 'combatLock', side: 'opponent', cannotAttack: true, cannotBlock: true },
    { uid: 'lock', cardId: plain.id, ownerIdx: 1 });
  assert.equal(g3.canCombat(lockTarget, 'attack'), false, '鎖定不能攻擊');
  assert.equal(g3.canCombat(lockTarget, 'block'), false, '鎖定不能攔截');
  ok(`視為/強化/強制攻擊/鎖定 (${colorCard.id}/${enhCard.id})`);
}

// 14. 批次5：條件真判定（魂核心/手牌以下/系統召喚事件/戰鬥結束）
{
  const g = new Game([starters[0], starters[1]], db); g.start();
  const spirit = findCard((c) => c.type === 'spirit' && (c.family || []).length);
  const sInst = inst('s', spirit.id, [1, 1, 1]);
  g._p(0).field.push(sInst);
  assert.equal(g._conditionMet(
    { body: 'このスピリットに（ソウルコア）が置かれている間、1枚ドローする', trigger: null }, 0, sInst), false);
  sInst.soulCore = true;
  assert.equal(g._conditionMet(
    { body: 'このスピリットに（ソウルコア）が置かれている間、1枚ドローする', trigger: null }, 0, sInst), true);
  g._p(0).hand = g._p(0).hand.slice(0, 2);
  assert.equal(g._conditionMet(
    { body: '自分の手札が4枚以下なら、1枚ドローできる', trigger: 'summon' }, 0, sInst), true);
  const fam = spirit.family[0];
  assert.equal(g._conditionMet(
    { body: `系統：「${fam}」を持つ自分のスピリットが召喚されたとき、1枚ドローする`, trigger: null },
    0, sInst, { summonedInst: sInst }), true);
  assert.equal(g._conditionMet(
    { body: 'このバトルが終了したとき、アタックステップを終了する', trigger: 'attack' }, 0, sInst), false);
  assert.equal(g._conditionMet(
    { body: 'このバトルが終了したとき、アタックステップを終了する', trigger: 'attack' },
    0, sInst, { battleEnded: true }), true);
  ok('批次5條件判定');
}

// 15. 批次5：配置免費/爆發即時發動/回復限制/牌庫保護
{
  const nexus = findCard((c) => c.type === 'nexus');
  const g = new Game([starters[0], starters[1]], db); g.start();
  g._p(0).cardTrash.push(nexus.id);
  g._p(0).reserve = 5;
  g._resolveAction(0, null, { trigger: 'summon', body: '' },
    { type: 'deployFree', from: 'trash', count: 1 });
  assert.ok(g._p(0).field.some((c) => c.cardId === nexus.id), '棄卻區免費配置據點');
  const burstCard = findCard((c) => parseCardEffects(c).some((cl) =>
    cl.actions.some((a) => a.type === 'burstActivateSelf')
    && /カウントが増えたとき/.test(cl.body)));
  if (burstCard) {
    const need = Number(burstCard.text.match(/カウントが増えたとき(\d+)以上/)[1]);
    g._p(0).burstZone.push({ uid: 'b1', cardId: burstCard.id });
    g._p(0).counter = need;
    assert.ok(g.triggerableBursts(0, 'life-reduced').some((b) => b.uid === 'b1'),
      '計數達標爆發可即時發動');
  }
  const spirit = findCard((c) => c.type === 'spirit');
  const tired = inst('tired', spirit.id);
  tired.exhausted = true;
  g._p(0).field.push(tired);
  const refreshCard = findCard((c) => parseCardEffects(c).some((cl) =>
    cl.actions.some((a) => a.type === 'refreshRestriction' && a.scope === 'both')));
  if (refreshCard) {
    g._p(1).field.push(inst('rr', refreshCard.id, [1, 1, 1, 1, 1]));
    assert.equal(g._refreshBlocked(0, tired), true, '雙方回復限制');
  }
  ok('配置/爆發即時/回復限制');
}

console.log(`\n全部 ${passed} 項覆蓋率擴充測試通過`);
