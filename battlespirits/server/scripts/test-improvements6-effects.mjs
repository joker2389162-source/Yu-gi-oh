// 改進批次6-A 測試：效果覆蓋率批次7（子條款拆分/條件正規化/trigger推斷/
// 新動作模式）+ 永恆藍預組再平衡合法性。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { validateDeck } from '../../shared/engine/format.js';
import { parseCardEffects, effectCoverage, parseKourinCondition } from '../../shared/engine/effects.js';
import { Game } from '../../shared/engine/game.js';
import { aiRunMainStep, aiRunAttackStep, aiRunCoreStep } from '../../shared/engine/ai.js';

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

// 1. 覆蓋率批次7 下限（批次6 前：完整78.9%/可結算93.8%，條款31181；
//    子條款拆分後條款31926，完整80.0%/可結算94.4%）
{
  const real = db.allCards().filter((c) => !c.id.startsWith('DEMO'));
  const r = effectCoverage(real);
  const full = r.clauseParsed / r.clauseTotal;
  const actionable = (r.clauseParsed + r.clausePartial) / r.clauseTotal;
  console.log(`   （條款 ${r.clauseTotal}，完整 ${(100 * full).toFixed(1)}%，可結算 ${(100 * actionable).toFixed(1)}%）`);
  assert.ok(full > 0.795, `完整率應 >79.5% (${(100 * full).toFixed(1)}%)`);
  assert.ok(actionable > 0.94, `可結算應 >94% (${(100 * actionable).toFixed(1)}%)`);
  ok('覆蓋率批次7下限');
}

// 2. 子條款拆分：◆神託子效果各自成條款、【連鎖】與主效果分開
{
  const shintaku = clausesOf('BS44-CP02');
  const deploy = shintaku.find((cl) => /^このネクサスを配置したとき/.test(cl.body));
  assert.ok(deploy, '神託◆配置子條款應獨立');
  assert.equal(deploy.trigger, 'summon', '配置事件句推斷 trigger=summon');
  assert.ok(deploy.actions.some((a) => a.type === 'mill'), '配置子條款有 mill 動作');
  assert.ok(shintaku.some((cl) => cl.actions.some((a) => a.type === 'protection')),
    '保護子條款獨立解析');
  const chain = clausesOf('P13-02');
  const chainClause = chain.find((cl) => /連鎖/.test(cl.body));
  assert.ok(chainClause, '連鎖子條款應獨立');
  assert.equal(chainClause.conditionalIgnored, false,
    '連鎖色符號條件正規化後由引擎判定，不算部分解析');
  assert.ok(chain.some((cl) => !/連鎖/.test(cl.body) && cl.actions.length),
    '主效果與連鎖分開結算');
  ok('子條款拆分（◆/連鎖）');
}

// 3. 條件正規化真判定（game._conditionMet）
{
  const g = new Game([starters[0], starters[1]], db); g.start();
  const spirit = db.allCards().find((c) => c.type === 'spirit' && (c.family || []).length
    && (c.colors || []).includes('yellow'));
  const sInst = inst('s', spirit.id, [1, 1, 1]);
  // 連鎖黃符號：場上無黃符號時不成立、放上黃精靈後成立
  const chainClause = clausesOf('P13-02').find((cl) => /連鎖/.test(cl.body));
  assert.equal(g._conditionMet(chainClause, 0, sInst), false, '無黃符號時連鎖條件不成立');
  g._p(0).field.push(sInst);
  assert.equal(g._conditionMet(chainClause, 0, sInst), true, '有黃符號時連鎖條件成立');
  // 系統存在（がいるとき→がいるなら）
  const fam = spirit.family[0];
  assert.equal(g._conditionMet(
    { body: `系統：「${fam}」を持つ自分のスピリットがいるなら、1枚ドローする`, trigger: null },
    0, sInst), true, '系統存在條件成立');
  // 魂核心半形括號正規化
  const soulClause = clausesOf('SD29-CP01').find((cl) => /ソウルコア/.test(cl.body));
  assert.ok(/（ソウルコア）/.test(soulClause.body), '半形括號正規化為全形');
  assert.equal(g._conditionMet(soulClause, 0, sInst), false, '無魂核心時不成立');
  sInst.soulCore = true;
  assert.equal(g._conditionMet(soulClause, 0, sInst), true, '有魂核心時成立');
  // 相手スピリットがいないとき→0体以下
  const g2 = new Game([starters[0], starters[1]], db); g2.start();
  assert.equal(g2._conditionMet(
    { body: '相手のスピリットが0体以下なら、1枚ドローする', trigger: null }, 0, null),
    true, '對手無精靈時0體以下成立');
  g2._p(1).field.push(inst('opp', spirit.id));
  assert.equal(g2._conditionMet(
    { body: '相手のスピリットが0体以下なら、1枚ドローする', trigger: null }, 0, null),
    false, '對手有精靈時不成立');
  ok('條件正規化真判定（連鎖/系統/魂核心/0體以下）');
}

// 4. 新動作模式解析 + 真結算
{
  // 對手場上核心移除
  assert.ok(hasAction('BS51-CP02', 'coreRemove', (a) => a.side === 'opponent' && a.to === 'reserve'),
    '相手のフィールドのコア移除');
  // 疲勞動詞形全體
  assert.ok(hasAction('P064', 'exhaust', (a) => a.side === 'opponent' && a.all && a.costMin === 6),
    'コスト6以上相手全體疲勞動詞形');
  // 回復動詞形
  assert.ok(hasAction('BS14-030', 'refresh', (a) => a.side === 'self'), '回復動詞形');
  // 符號固定可能形
  assert.ok(hasAction('BS75-X11', 'symbolSet', (a) => a.count === 4), 'シンボル固定できる');
  // 留場可能形（系統範圍）
  assert.ok(hasAction('BS74-036', 'survive',
    (a) => a.scope === 'ownFamily' && a.family === '忍風' && a.state === 'exhausted'),
    'フィールドに残せる（系統範圍）');
  // 關鍵字賦予（激突→clash + keywordTreat）
  assert.ok(hasAction('BS58-TCP04', 'keywordTreat', (a) => /激突/.test(a.keyword)), '【超・激突】を与える');
  assert.ok(hasAction('BS58-TCP04', 'clash'), '激突賦予同時給 clash');
  assert.ok(hasAction('KA12-01', 'keywordTreat', (a) => a.keyword === '暴風'), '【暴風】を与える');
  // 視為變體
  assert.ok(hasAction('BS31-007', 'nameTreat', (a) => a.contains), 'カード名にXが入っているものとして扱う');
  assert.ok(hasAction('PB14-X01', 'familyTreat', (a) => a.family === '起幻'), '系統を持ち、');
  assert.ok(hasAction('P045', 'alleviationTreat'), '軽減シンボルすべてを黄として扱う');
  // 保護變體（創界石）
  assert.ok(hasAction('BS58-071', 'protection'), '創界石ネクサス対象の効果しか受けない');
  // 自身回手/自身召喚卡種
  assert.ok(hasAction('BS01-032', 'bounce', (a) => a.side === 'self'), 'このスピリットを自分の手札に戻す');
  assert.ok(hasAction('SJ14-21', 'summonFree', (a) => a.from === 'self'), 'このアルティメットカードを召喚する');
  // 雙方棄手牌
  assert.ok(hasAction('BS04-X14', 'discardOpponentHand')
    && hasAction('BS04-X14', 'discardOwnHand'), 'お互い手札破棄');
  // 全形BP
  assert.ok(hasAction('P002', 'bpModify', (a) => a.all && a.amount === 1000), 'ＢＰ+1000全形');
  // 核心下限
  assert.ok(hasAction('BS46-058', 'coreProtection', (a) => a.minCores === 1), 'コアを0個にできない');
  // Brave容量變體
  assert.ok(hasAction('CB21-023', 'braveCapacity', (a) => a.count === 2), 'ブレイヴ2つまでと…合体できる');

  // 真結算：coreRemove field 移除對手核心、不動自己
  const spirit = db.allCards().find((c) => c.type === 'spirit' && (c.bp || 0) >= 3000);
  const g = new Game([starters[0], starters[1]], db); g.start();
  const mine = inst('mine', spirit.id, [1, 1, 1]);
  const theirs = inst('theirs', spirit.id, [1, 1, 1, 1]);
  g._p(0).field.push(mine); g._p(1).field.push(theirs);
  const clause = clausesOf('BS51-CP02').find((cl) => cl.actions.some((a) => a.type === 'coreRemove'));
  const action = clause.actions.find((a) => a.type === 'coreRemove');
  g._resolveAction(0, mine, clause, action);
  assert.equal(mine.cores.length, 3, '自己核心不被移除');
  assert.ok(theirs.cores.length < 4, '對手場上核心被移除');
  // 真結算：全體疲勞動詞形（費用條件）
  const g2 = new Game([starters[0], starters[1]], db); g2.start();
  const big = db.allCards().find((c) => c.type === 'spirit' && c.cost >= 6);
  const small = db.allCards().find((c) => c.type === 'spirit' && c.cost <= 3);
  const bInst = inst('big', big.id, [1, 1, 1]);
  const sInst2 = inst('small', small.id, [1]);
  g2._p(1).field.push(bInst, sInst2);
  const exClause = clausesOf('P064').find((cl) => cl.actions.some((a) => a.type === 'exhaust'));
  g2._resolveAction(0, null, exClause, exClause.actions.find((a) => a.type === 'exhaust'));
  assert.ok(bInst.exhausted, '費用6以上對手精靈疲勞');
  assert.ok(!sInst2.exhausted, '費用不足者不疲勞');
  ok('新動作模式解析與真結算');
}

// 5. 自身費用-N 換算 costSet，playCost 真套用
{
  const c = card('CB33-001');
  const clause = clausesOf('CB33-001').find((cl) => cl.actions.some((a) => a.type === 'costSet'));
  assert.ok(clause, 'このカードのコストを-1する 應換算 costSet');
  assert.equal(clause.actions.find((a) => a.type === 'costSet').cost, c.cost - 1);
  const g = new Game([starters[0], starters[1]], db); g.start();
  assert.ok(g.playCost(0, c).finalCost <= c.cost - 1, 'playCost 套用自身減費');
  ok('自身費用-N→costSet');
}

// 6. 永恆藍預組再平衡：合法性/同色同系統/機制下限/契約2張
{
  const blue = starters.find((s) => s.id === 'ETR-BLUE');
  assert.ok(blue, 'ETR-BLUE 存在');
  const r = validateDeck(blue, db);
  assert.ok(r.valid, `藍預組應合法: ${r.errors.join('；')}`);
  assert.equal(r.total, 40);
  const contract = blue.main.find((e) => e.id === blue.contractCardId);
  assert.equal(contract.qty, 2, '契約シャック平衡後2張');
  let spirits = 0, low = 0, cov = 0;
  const kinds = {}, copies = {};
  for (const e of blue.main) {
    const c = card(e.id);
    assert.deepEqual(c.colors, ['blue'], `${e.id} 應為藍單色`);
    assert.ok((c.family || []).includes('蒼波'), `${e.id} 應屬蒼波系統`);
    assert.ok(e.qty <= 3, `${e.id} 同名不超3張`);
    if (c.type === 'spirit') spirits += e.qty;
    if (c.cost <= 3) low += e.qty;
    const clauses = parseCardEffects(c);
    cov += (clauses.length ? clauses.filter((cl) => cl.actions.length).length / clauses.length : 1) * e.qty;
    const ks = [];
    if (c.contractCard) ks.push('contract');
    if (c.type === 'brave') ks.push('brave');
    if (clauses.some((cl) => cl.kind === 'burst' && cl.actions.length)) ks.push('burst');
    if (parseKourinCondition(c.text || '')) ks.push('kourin');
    if (/ミラージュ：コスト\d+/.test(c.text || '')) ks.push('mirage');
    if (c.type === 'ultimate') ks.push('ultimate');
    for (const k of ks) { kinds[k] = (kinds[k] || 0) + 1; copies[k] = (copies[k] || 0) + e.qty; }
  }
  assert.ok(spirits >= 25, `精靈足夠 (${spirits})`);
  assert.ok(low >= 10, `低費足夠 (${low})`);
  assert.ok(cov / 40 >= 0.9, `效果覆蓋>=90% (${(cov / 40).toFixed(3)})`);
  assert.ok(kinds.brave >= 2 && copies.brave >= 4, 'Brave下限');
  assert.ok(kinds.burst >= 2 && copies.burst >= 4, '爆發下限');
  assert.ok(kinds.kourin >= 2 && copies.kourin >= 4, '煌臨下限');
  assert.ok(kinds.mirage >= 1, 'ミラージュ下限');
  console.log(`   （藍組 spirits=${spirits} low=${low} cov=${(cov / 40).toFixed(3)} kinds=${JSON.stringify(kinds)} copies=${JSON.stringify(copies)}）`);
  ok('永恆藍預組再平衡合法性');
}

// 7. 藍預組困難AI煙霧對局（對其他五副各2場、換邊）全結束
{
  const eternal = starters.filter((s) => /^ETR-(RED|PURPLE|GREEN|WHITE|YELLOW|BLUE)$/.test(s.id)); // 批次35：煙霧對局限原六色
  const blue = eternal.find((s) => s.id === 'ETR-BLUE');
  let blueWins = 0, games = 0;
  for (const opp of eternal.filter((s) => s.id !== 'ETR-BLUE')) {
    for (const [a, b] of [[blue, opp], [opp, blue]]) {
      const g = new Game([a, b], db, { aiDifficulties: { 0: 'hard', 1: 'hard' } });
      g.start();
      let safety = 0;
      while (g.winner === null && safety++ < 3000) {
        const step = g.currentStep, active = g.activePlayerIndex;
        if (step === 'core' && aiRunCoreStep) aiRunCoreStep(g, active, 'hard');
        else if (step === 'main' || step === 'main2') aiRunMainStep(g, active, 'hard');
        else if (step === 'attack') aiRunAttackStep(g, active, 'hard');
        if (g.winner !== null) break;
        g.nextStep();
      }
      assert.notEqual(g.winner, null, `${a.id} vs ${b.id} 應能結束`);
      games++;
      if ((a === blue && g.winner === 0) || (b === blue && g.winner === 1)) blueWins++;
    }
  }
  console.log(`   （煙霧對局藍 ${blueWins}/${games} 勝；正式勝率見批次回報400場/配對量測）`);
  ok('藍預組困難AI煙霧對局');
}

console.log(`\n全部 ${passed} 項批次6-A測試通過`);
