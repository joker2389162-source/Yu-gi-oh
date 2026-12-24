// 改進批次7-A 測試：效果覆蓋率批次8（句子級條件拆分/trigger前句回收/
// 條件真判定/付費攻防/生命封鎖/交換/手牌費用）+ 永恆紫綠（及紅小動）平衡。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { validateDeck } from '../../shared/engine/format.js';
import { parseCardEffects, effectCoverage, parseKourinCondition } from '../../shared/engine/effects.js';
import { Game } from '../../shared/engine/game.js';
import { aiRunMainStep, aiRunAttackStep } from '../../shared/engine/ai.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const db = createCardDatabase({ cardsData: { cards: [...load('cards.json').cards, ...load('cards-supplement.json').cards] }, setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData: load('symbols.json') });
const starters = load('starters.json').starters;
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };
const inst = (uid, cardId, cores = [1, 1, 1]) => ({ uid, cardId, cores, summonedTurn: 0, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, kourinStack: [cardId] });
const card = (id) => db.getCard(id);
const clausesOf = (id) => parseCardEffects(card(id));
const hasAction = (id, type, pred = () => true) =>
  clausesOf(id).some((cl) => cl.actions.some((a) => a.type === type && pred(a, cl)));

// 1. 覆蓋率批次8 下限（批次7-A 前：條款31926，完整80.0%/可結算94.4%；
//    標準賽完整87.2%/可結算99.0%；魔法完整78.6%/可結算93.1%）
{
  const real = db.allCards().filter((c) => !c.id.startsWith('DEMO'));
  const subsets = [
    ['全部', real, 0.83, 0.95],
    ['標準賽', real.filter((c) => ['26RBS01', '26RBS02', '26RCB01', '26RSD07'].includes(c.set)), 0.88, 0.99],
    ['魔法', real.filter((c) => c.type === 'magic'), 0.83, 0.94],
  ];
  for (const [label, subset, fullMin, actMin] of subsets) {
    const r = effectCoverage(subset);
    const full = r.clauseParsed / r.clauseTotal;
    const actionable = (r.clauseParsed + r.clausePartial) / r.clauseTotal;
    console.log(`   （${label} 條款 ${r.clauseTotal}，完整 ${(100 * full).toFixed(1)}%，可結算 ${(100 * actionable).toFixed(1)}%）`);
    assert.ok(full > fullMin, `${label}完整率應 >${fullMin} (${(100 * full).toFixed(1)}%)`);
    assert.ok(actionable > actMin, `${label}可結算應 >${actMin} (${(100 * actionable).toFixed(1)}%)`);
  }
  ok('覆蓋率批次8下限');
}

// 2. 句子級條件拆分 + 煌臨していた真判定（主效果不被追加條件擋下）
{
  const clauses = clausesOf('PX24-01');
  const main = clauses.find((cl) => cl.actions.some((a) => a.type === 'coreToOwnSpirit'));
  const bonus = clauses.find((cl) => /煌臨》していたとき/.test(cl.body));
  assert.ok(main && bonus && main !== bonus, '主效果與煌臨追加效果應拆成不同條款');
  assert.equal(main.conditionalIgnored, false, '主效果完整解析');
  assert.equal(bonus.conditionalIgnored, false, '煌臨條件由引擎判定');
  assert.ok(bonus.actions.some((a) => a.type === 'exhaust'), '追加效果有 exhaust 動作');
  const g = new Game([starters[0], starters[1]], db); g.start();
  const src = inst('src', 'PX24-01');
  assert.equal(g._conditionMet(bonus, 0, src), false, '未煌臨時追加條件不成立');
  assert.equal(g._conditionMet(main, 0, src), true, '主效果不受煌臨條件影響');
  src.kourinStack = ['BS60-CX03', 'PX24-01'];
  assert.equal(g._conditionMet(bonus, 0, src), true, '煌臨後追加條件成立');
  ok('句子級條件拆分（煌臨していた）');
}

// 3. trigger 前完整句回收 + 句中片段併回
{
  // Brave「スピリット状態のとき、アタックとブロックができない」不再被丟棄
  assert.ok(hasAction('SJ16-03', 'combatRestriction', (a) => a.spiritStateOnly && a.cannotAttack && a.cannotBlock),
    'Brave 精靈狀態限制回收');
  // 「でしか使えない」碎片併回主詞並解析使用限制
  const frag = clausesOf('BSC32-010').find((cl) => /でしか使えない/.test(cl.body));
  assert.ok(frag && frag.body.startsWith('このカードは'), '使用限制句保留主詞');
  assert.ok(frag.actions.some((a) => a.type === 'useRestriction' && a.step === 'attackStepOwn'),
    '使用限制解析');
  assert.ok(hasAction('BSC32-010', 'destroy', (a) => a.all), '指定色全體破壞解析');
  // 條件在 trigger 前：離場條件保留
  assert.ok(clausesOf('P25-05').some((cl) => /フィールドを離れるとき/.test(cl.body)
    && cl.actions.some((a) => a.type === 'retriggerSummon')), '離場條件+再發揮回收');
  ok('trigger前句回收');
}

// 4. 條件真判定批次8（同名ネクサス/ステップ/ミラージュ/トラッシュ系統/
//    シンボル色數/デッキ枚數/具名體數/カウントエリア/効果召喚）
{
  const g = new Game([starters[0], starters[1]], db); g.start();
  // 同名創界神ネクサスがなければ
  const deploy = clausesOf('BS44-CP02').find((cl) => /同じカード名/.test(cl.body));
  assert.equal(deploy.conditionalIgnored, false, '同名條件由引擎判定');
  const nexus = inst('n1', 'BS44-CP02', [1]);
  g._p(0).field.push(nexus);
  assert.equal(g._conditionMet(deploy, 0, nexus), true, '場上只有自己時成立');
  g._p(0).field.push(inst('n2', 'BS44-CP02', [1]));
  assert.equal(g._conditionMet(deploy, 0, nexus), false, '已有同名時不成立');
  g._p(0).field.length = 0;
  // ステップなら（條款開頭閘門）
  const stepClause = { body: '相手のアタックステップなら、1枚ドローする', trigger: 'destroyed' };
  assert.equal(g._conditionMet(stepClause, 0, null), false, '非對手攻擊步驟不成立');
  g.activePlayerIndex = 1;
  // currentStep 由 stepIndex 決定，找 attack 步驟
  while (g.currentStep !== 'attack') g.nextStep();
  assert.equal(g._conditionMet(stepClause, 0, null), true, '對手攻擊步驟成立');
  // ミラージュ未設置 / カウントエリア / デッキ枚數 / 具名體數
  assert.equal(g._conditionMet({ body: '自分のミラージュをセットしていないとき、1枚ドローする' }, 0, null), true);
  g._p(0).mirageZone.push({ uid: 'm', cardId: 'BS76-001' });
  assert.equal(g._conditionMet({ body: '自分のミラージュをセットしていないとき、1枚ドローする' }, 0, null), false);
  assert.equal(g._conditionMet({ body: '自分のカウントエリアにがあるとき、1枚ドローする' }, 0, null), false);
  g._p(0).counter = 1;
  assert.equal(g._conditionMet({ body: '自分のカウントエリアにがあるとき、1枚ドローする' }, 0, null), true);
  assert.equal(g._conditionMet({ body: '自分のデッキが10枚以下のとき、1枚ドローする' }, 0, null),
    g._p(0).deck.length <= 10);
  const spirit = db.allCards().find((c) => c.type === 'spirit');
  g._p(0).field.push(inst('a', spirit.id), inst('b', spirit.id));
  assert.equal(g._conditionMet(
    { body: `自分の「${spirit.name}」が2体以上いるとき、1枚ドローする` }, 0, null), true, '具名2體以上');
  // トラッシュ系統存在（保護閘門）
  const famCard = db.allCards().find((c) => (c.family || []).includes('殻人'));
  const protClause = clausesOf('BS49-036').find((cl) => /トラッシュに系統/.test(cl.body));
  assert.ok(protClause && protClause.conditionalIgnored === false, 'トラッシュ系統條件由引擎判定');
  assert.equal(g._conditionMet(protClause, 0, inst('x', 'BS49-036')), false, '棄卻區無殻人時不成立');
  g._p(0).cardTrash.push(famCard.id);
  assert.equal(g._conditionMet(protClause, 0, inst('x', 'BS49-036')), true, '棄卻區有殻人時成立');
  // 効果で召喚していた
  const effClause = { body: '効果で召喚していたとき、1枚ドローする' };
  assert.equal(g._conditionMet(effClause, 0, inst('s', spirit.id)), false, '通常召喚不成立');
  const effInst = inst('s2', spirit.id); effInst.summonedByEffect = true;
  assert.equal(g._conditionMet(effClause, 0, effInst), true, '效果召喚成立');
  ok('條件真判定批次8');
}

// 5. 新動作解析 + 真結算（付費攔截/生命封鎖/等手牌抽牌/交換/手牌費用）
{
  assert.ok(hasAction('26RCB01-050', 'combatPayRestriction', (a) => a.mode === 'block' && a.count === 1),
    '付費攔截解析');
  assert.ok(hasAction('P14-47', 'lifeBlockTarget'), '生命封鎖解析');
  assert.ok(hasAction('SD31-012', 'drawEqualOpponent'), '等手牌抽牌解析');
  assert.ok(hasAction('26RBS01-109', 'exhaustedBlock'), '疲勞でも攔截解析');
  assert.ok(hasAction('BS43-RV011', 'coreProtection', (a) => a.minCores === 3), '核心下限解析');
  assert.ok(hasAction('BS35-097', 'bpSwapBattle'), 'BP入れ替え解析');
  assert.ok(hasAction('P15-12', 'coreSwapOpponent'), '核心入れ替え解析');
  assert.ok(hasAction('CB10-016', 'swapWithHand', (a) => a.nameContains === 'ゴースト'), '手牌入れ替え解析');
  assert.ok(hasAction('BS48-X10', 'costDownNamed', (a) => a.color === 'yellow' && a.cardType === 'magic'),
    '手牌顏色種類減費解析');
  assert.ok(hasAction('BS06-034', 'costSetNamed', (a) => a.family === '虚神' && a.cost === 6),
    '手牌系統固定費用解析');

  const spirit = db.allCards().find((c) => c.type === 'spirit' && (c.bp || 0) >= 3000);
  // 付費攔截：持有者攻擊中，對手儲備0不能攔、儲備足夠可攔且真扣核心
  const g = new Game([starters[0], starters[1]], db); g.start();
  const holder = inst('holder', '26RCB01-050');
  const blocker = inst('blocker', spirit.id);
  g._p(0).field.push(holder); g._p(1).field.push(blocker);
  while (g.currentStep !== 'attack') g.nextStep();
  g.activePlayerIndex = 0;
  g.pendingAttack = { attackerUid: 'holder', blockerUid: null, flashPhase: 'block' };
  holder.exhausted = true;
  g._p(1).reserve = 0;
  assert.equal(g.canCombat(blocker, 'block'), false, '付不起核心不能攔截');
  g._p(1).reserve = 2;
  assert.equal(g.canCombat(blocker, 'block'), true, '付得起可以攔截');
  g.declareBlock(1, 'blocker');
  assert.equal(g._p(1).reserve, 1, '攔截真扣1核心');
  assert.equal(g._p(1).coreTrash >= 1, true, '支付核心進棄核區');
  // 生命封鎖結算
  const g2 = new Game([starters[0], starters[1]], db); g2.start();
  const mine = inst('mine', spirit.id); const theirs = inst('theirs', spirit.id);
  g2._p(0).field.push(mine); g2._p(1).field.push(theirs);
  const lbClause = clausesOf('P14-47')[0];
  g2._resolveAction(0, mine, lbClause, lbClause.actions.find((a) => a.type === 'lifeBlockTarget'));
  assert.equal(g2._lifeDamageAllowed(0, 2, theirs, true), 0, '被封鎖者不能減生命');
  // 等手牌抽牌結算
  const g3 = new Game([starters[0], starters[1]], db); g3.start();
  g3._p(1).hand = g3._p(1).hand.slice(0, 3);
  const handBefore = g3._p(0).hand.length;
  const deClause = clausesOf('SD31-012')[0];
  g3._resolveAction(0, inst('t', 'SD31-012'), deClause,
    deClause.actions.find((a) => a.type === 'drawEqualOpponent'));
  assert.equal(g3._p(0).hand.length, handBefore + 3, '依對手手牌3張抽3張');
  // 手牌費用：黃魔法減費 + 計數減費
  const g4 = new Game([starters[0], starters[1]], db); g4.start();
  g4._p(0).field.push(inst('nexus', 'BS48-X10', [1, 1, 1]));
  const yellowMagic = db.allCards().find((c) => c.type === 'magic'
    && (c.colors || []).includes('yellow') && c.cost >= 3);
  assert.ok(g4.playCost(0, yellowMagic).finalCost <= yellowMagic.cost - 1, '黃魔法減費套用');
  g4._p(1).counter = 2;
  const counterCard = card('BS72-055');
  assert.ok(g4.playCost(0, counterCard).finalCost <= counterCard.cost - 2, '對手計數減費套用');
  ok('新動作解析與真結算');
}

// 6. 永恆紫/綠/紅平衡：合法性/同色同系統/機制下限/換卡落實
{
  const eternal = starters.filter((s) => s.group === 'eternal');
  const expect = {
    'ETR-PURPLE': { color: 'purple', family: '血晶',
      present: ['BS62-019', 'BS65-016', 'BSC42-015'],
      absent: ['BS60-017', 'BS67-080', 'BS64-013'] },
    'ETR-GREEN': { color: 'green', family: '碧雷',
      present: ['BS60-034', 'BS65-021'],
      absent: ['BS65-023', 'BS65-028'] },
    'ETR-RED': { color: 'red', family: null,
      present: ['BSC22-009', 'SD46-X01', 'BS38-006', 'BS34-001'],
      absent: ['BS34-004', 'BS35-006', 'BS27-049'] },
  };
  for (const deck of eternal) {
    const r = validateDeck(deck, db);
    assert.ok(r.valid, `${deck.id} 應合法: ${r.errors.join('；')}`);
    assert.equal(r.total, 40, `${deck.id} 應40張`);
    let spirits = 0, low = 0, cov = 0;
    const kinds = {}, copies = {};
    for (const e of deck.main) {
      const c = card(e.id);
      if (/^ETR-(RED|PURPLE|GREEN|WHITE|YELLOW|BLUE)$/.test(deck.id)) assert.equal(c.colors.length, 1, `${deck.id} ${e.id} 應單色`);
      if (['spirit','ultimate','brave'].includes(c.type)) spirits += e.qty;
      if (c.cost <= 3) low += e.qty;
      const clauses = parseCardEffects(c);
      cov += (clauses.length ? clauses.filter((cl) => cl.actions.length).length / clauses.length : 1) * e.qty;
      const ks = [];
      if (c.contractCard) ks.push('contract');
      if (c.type === 'brave') ks.push('brave');
      if (clauses.some((cl) => cl.kind === 'burst' && cl.actions.length)) ks.push('burst');
      if (parseKourinCondition(c.text || '')) ks.push('kourin');
      if (/ミラージュ：コスト\d+/.test(c.text || '')) ks.push('mirage');
      if (/顕現：「/.test(c.text || '')) ks.push('manifest');
      if (c.type === 'ultimate') ks.push('ultimate');
      for (const k of ks) { kinds[k] = (kinds[k] || 0) + 1; copies[k] = (copies[k] || 0) + e.qty; }
    }
    assert.ok(spirits >= 18, `${deck.id} 精靈足夠 (${spirits})`);
    assert.ok(low >= 8, `${deck.id} 低費足夠 (${low})`);
    assert.ok(cov / 40 >= 0.9, `${deck.id} 覆蓋>=90% (${(cov / 40).toFixed(3)})`);
    if (/^ETR-(RED|PURPLE|GREEN|WHITE|YELLOW|BLUE)$/.test(deck.id)) { // 批次35官方/自製新預組不套舊六副機制配額
      assert.ok(kinds.brave >= 2 && copies.brave >= 4, `${deck.id} Brave下限`);
      assert.ok(kinds.burst >= 2 && copies.burst >= 4, `${deck.id} 爆發下限`);
      assert.ok(kinds.kourin >= 2 && copies.kourin >= 4, `${deck.id} 煌臨下限`);
      assert.ok(kinds.mirage >= 1, `${deck.id} ミラージュ下限`);
    }
    const exp = expect[deck.id];
    if (exp) {
      for (const e of deck.main) {
        const c = card(e.id);
        assert.deepEqual(c.colors, [exp.color], `${deck.id} ${e.id} 應為${exp.color}單色`);
        if (exp.family) assert.ok((c.family || []).includes(exp.family),
          `${deck.id} ${e.id} 應屬${exp.family}系統`);
      }
      for (const id of exp.present) assert.ok(deck.main.some((e) => e.id === id), `${deck.id} 應含 ${id}`);
      for (const id of exp.absent) assert.ok(!deck.main.some((e) => e.id === id), `${deck.id} 不應含 ${id}`);
    }
    console.log(`   （${deck.id} spirits=${spirits} low=${low} cov=${(cov / 40).toFixed(3)} kinds=${JSON.stringify(kinds)} copies=${JSON.stringify(copies)}）`);
  }
  const red = eternal.find((d) => d.id === 'ETR-RED');
  const manifestCards = red.main.map((e) => card(e.id))
    .filter((c) => /顕現：「/.test(c.text || ''));
  assert.ok(manifestCards.length >= 3, '紅組顕現至少3種');
  ok('永恆紫綠紅平衡合法性');
}

// 7. 困難AI種子煙霧對局：紫/綠/紅對其他五副各1場（換邊種子）全結束
{
  const eternal = starters.filter((s) => /^ETR-(RED|PURPLE|GREEN|WHITE|YELLOW|BLUE)$/.test(s.id)); // 批次35：煙霧對局限原六色
  let games = 0;
  for (const focusId of ['ETR-PURPLE', 'ETR-GREEN', 'ETR-RED']) {
    const focus = eternal.find((d) => d.id === focusId);
    for (const opp of eternal.filter((d) => d.id !== focusId)) {
      const g = new Game([focus, opp], db,
        { seed: 7000 + games * 37, aiDifficulties: { 0: 'hard', 1: 'hard' } });
      g.start();
      let safety = 0;
      while (g.winner === null && safety++ < 3000) {
        const step = g.currentStep, active = g.activePlayerIndex;
        if (step === 'main' || step === 'main2') aiRunMainStep(g, active, 'hard');
        else if (step === 'attack') aiRunAttackStep(g, active, 'hard');
        if (g.winner !== null) break;
        g.nextStep();
      }
      assert.notEqual(g.winner, null, `${focusId} vs ${opp.id} 應能結束`);
      games++;
    }
  }
  console.log(`   （煙霧對局 ${games} 場全結束；正式勝率見批次回報200場/配對量測）`);
  ok('紫綠紅困難AI煙霧對局');
}

console.log(`\n全部 ${passed} 項批次7-A測試通過`);
