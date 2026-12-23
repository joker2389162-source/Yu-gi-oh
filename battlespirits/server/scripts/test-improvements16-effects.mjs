// 改進批次16 子任務A（效果覆蓋率批次17）測試：
// 覆蓋率 95.8%（完整34636/36150、部分1510）→ 97.2%（完整35154/36170、
// 部分1012；總條款+20 為自帶前段動作的條件尾巴拆分）的新模式真判定：
// 存在條件（ある間/いるとき等通用規格）、破棄事件、攻擊/攔截事件與
// 攻擊中、破壞事件、魂核心放置狀態。
// 執行：node server/scripts/test-improvements16-effects.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

import { splitClauses, parseActions, parseCardEffects, effectCoverage } from '../../shared/engine/effects.js';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const readJson = (rel) => JSON.parse(readFileSync(join(root, rel), 'utf-8'));
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

const parse = (text) => splitClauses(text).map((c) => { parseActions(c); return c; });
const cards = readJson('shared/data/cards.json').cards
  .filter((c) => !c.id.startsWith('DEMO'));
const cardById = (id) => cards.find((c) => c.id === id);

// 1. 真實卡新家族條款現完整解析（存在/破棄/攻擊/破壞/魂核心）
{
  const ids = ['BS49-048', 'SJ14-14', 'BSC49-085', 'BS76-021', 'BS75-RV001',
    'BSC45-047', 'BSC48-X01', 'BSC23-CP02', 'BS74-006', 'CB29-X01'];
  for (const id of ids) {
    const clauses = parseCardEffects(cardById(id));
    assert.ok(clauses.some((cl) => cl.actions.length
      && cl.conditionalIgnored === false), `${id} 有完整解析條款`);
  }
  // 指定條款本身完整解析
  const exist = parseCardEffects(cardById('BS49-048'))
    .find((cl) => /神話ブレイヴがある間/.test(cl.body));
  assert.ok(exist && exist.conditionalIgnored === false, '神話ブレイヴ存在條件已判定');
  const discard = parseCardEffects(cardById('BS76-021'))
    .find((cl) => /破棄されたとき/.test(cl.body));
  assert.ok(discard && discard.conditionalIgnored === false, '自身被破棄條件已判定');
  ok('真實卡新家族完整解析');
}

// 2. 自帶前段生產動作的條件尾巴拆分（主效果先結算、尾巴延遲判定）
{
  const cs = parse('［Lv1］自分のデッキを上から2枚破棄し、系統：「鉄華団」を持つカードが破棄されたとき、相手のフィールドのコア2個をリザーブに置く。');
  assert.equal(cs.length, 2, '破棄尾巴拆成主效果+條件子條款');
  assert.equal(cs[1].deferredCondition, true, '尾巴延遲判定');
  assert.equal(cs[1].conditionalIgnored, false, '尾巴條件已判定');
  const cs2 = parse('［Lv1］コスト5以下のスピリット/ネクサス1つを破壊し、ネクサスを破壊したとき、相手は、相手の手札1枚を破棄する。');
  assert.equal(cs2.length, 2, '破壞尾巴拆分');
  assert.equal(cs2[1].deferredCondition, true);
  ok('條件尾巴拆分（破棄/破壞）');
}

// 3. 引擎條件真判定（存在/破棄/攻擊攔截/破壞/魂核心）
{
  const db = createCardDatabase({
    cardsData: readJson('shared/data/cards.json'),
    setsData: readJson('shared/data/sets.json'),
    banlistData: readJson('shared/data/banlist.json'),
    symbolsData: readJson('shared/data/symbols.json'),
  });
  const starters = readJson('shared/data/starters.json').starters;
  const deck = starters.find((s) => s.id === 'STD-RED') || starters[0];
  const inst = (uid, cardId, cores) => ({
    uid, cardId, cores, summonedTurn: 0, exhausted: false,
    blockedThisTurn: false, attackedThisTurn: false, awakened: false,
    kourinStack: [cardId], bravedWith: [], bpModifiers: [], underCards: [],
  });
  const spirit = cardById('26RBS02-001'); // 赤/コスト2/系統「紅雲」「降風」
  const g = new Game([deck, deck], db, { seed: 31 });
  g.start();
  const src = inst('src', spirit.id, [1, 1]);
  g._p(0).field = [src];
  g._p(1).field = [];
  g._p(0).hand = [];
  g._p(0).cardTrash = [];

  // 存在：系統+體數
  const existClause = parse('［Lv1］系統：「紅雲」を持つ自分のスピリットが2体以上いる間、1枚ドローする。')[0];
  assert.equal(existClause.conditionalIgnored, false);
  assert.equal(g._conditionMet(existClause, 0, src), false, '系統精靈1體<2條件不成立');
  g._p(0).field.push(inst('a2', spirit.id, [1]));
  assert.equal(g._conditionMet(existClause, 0, src), true, '系統精靈2體條件成立');
  // 存在：具名（[]形）+對手場
  const namedClause = parse(`［Lv1］自分の[${spirit.name}]がいる間、1枚ドローする。`)[0];
  assert.equal(g._conditionMet(namedClause, 0, src), true, '具名存在成立');
  const oppClause = parse('［Lv1］相手のスピリットがいる間、1枚ドローする。')[0];
  assert.equal(g._conditionMet(oppClause, 0, src), false, '對手無精靈不成立');
  g._p(1).field = [inst('o1', spirit.id, [1])];
  assert.equal(g._conditionMet(oppClause, 0, src), true, '對手有精靈成立');
  // 存在：棄卻區規格
  const trashClause = parse('［Lv1］自分のトラッシュに系統：「紅雲」を持つカードがある間、1枚ドローする。')[0];
  assert.equal(g._conditionMet(trashClause, 0, src), false, '棄卻區無系統卡不成立');
  g._p(0).cardTrash = [spirit.id];
  assert.equal(g._conditionMet(trashClause, 0, src), true, '棄卻區有系統卡成立');

  // 破棄：對象規格（系統卡被破棄）
  const discardClause = parse('［Lv1］系統：「紅雲」を持つカードが破棄されたとき、1枚ドローする。')[0];
  assert.equal(discardClause.conditionalIgnored, false);
  assert.equal(g._conditionMet(discardClause, 0, src), false, '未破棄不成立');
  g._bumpEvent('milled', 0, 1, spirit.id);
  assert.equal(g._conditionMet(discardClause, 0, src), true, '系統卡破棄事件成立');
  // 破棄：自身被破棄（手牌卡）
  const selfDiscard = parse('［Lv1］手札にあるこのカードは、自分の赤の効果で破棄されたとき、コストを支払わずにセットできる。')[0];
  assert.equal(selfDiscard.conditionalIgnored, false);
  const pseudo = inst('pseudo', spirit.id, []);
  assert.equal(g._conditionMet(selfDiscard, 0, pseudo), true,
    '自身已在破棄事件卡中成立');

  // 攻擊：雙色主體+攻擊事件；攻擊中
  const attackClause = parse('［Lv1］自分の赤/緑のスピリットがアタックしたとき、1枚ドローする。')[0];
  assert.equal(attackClause.conditionalIgnored, false);
  assert.equal(g._conditionMet(attackClause, 0, src), false, '未攻擊不成立');
  src.attackedThisTurn = true;
  src.exhausted = true;
  g._bumpEvent('attacked', 0, 1, spirit.id);
  assert.equal(g._conditionMet(attackClause, 0, src), true, '赤精靈攻擊事件成立');
  const attackingClause = parse('［Lv1］系統：「紅雲」を持つ自分のスピリットがアタックしている間、1枚ドローする。')[0];
  g.pendingAttack = { attackerUid: 'src', blockerUid: null };
  assert.equal(g._conditionMet(attackingClause, 0, src), true, '系統精靈攻擊中成立');
  g.pendingAttack = null;
  src.attackedThisTurn = false;

  // 破壞：被破壞主體規格/破壞對象規格
  const destroyedClause = parse('［Lv1］系統：「紅雲」を持つ自分のスピリットが効果で破壊されたとき、1枚ドローする。')[0];
  assert.equal(destroyedClause.conditionalIgnored, false);
  assert.equal(g._conditionMet(destroyedClause, 0, src), false, '未被破壞不成立');
  g._bumpEvent('destroyed', 0, 1, spirit.id);
  assert.equal(g._conditionMet(destroyedClause, 0, src), true, '系統精靈被破壞成立');
  const destroyClause = parse('［Lv1］相手のスピリット/アルティメット/ネクサスを破壊したとき、1枚ドローする。')[0];
  assert.equal(destroyClause.conditionalIgnored, false);
  assert.equal(g._conditionMet(destroyClause, 0, src), false, '未破壞對手不成立');
  g._bumpEvent('destroyed', 1, 1, spirit.id);
  assert.equal(g._conditionMet(destroyClause, 0, src), true, '破壞對手精靈成立');

  // 魂核心放置狀態（圖示剝除形）
  const soulClause = parse(`［Lv1］自分の「${spirit.name}」にが置かれているとき、1枚ドローする。`)[0];
  assert.equal(soulClause.conditionalIgnored, false);
  assert.equal(g._conditionMet(soulClause, 0, src), false, '魂核心未放置不成立');
  src.soulCore = true;
  assert.equal(g._conditionMet(soulClause, 0, src), true, '魂核心已放置成立');
  ok('引擎條件真判定（存在/破棄/攻擊/破壞/魂核心）');
}

// 4. 攻擊觸發的破壞後效果不在攻擊宣告時提前結算
{
  const db = createCardDatabase({
    cardsData: readJson('shared/data/cards.json'),
    setsData: readJson('shared/data/sets.json'),
    banlistData: readJson('shared/data/banlist.json'),
    symbolsData: readJson('shared/data/symbols.json'),
  });
  const starters = readJson('shared/data/starters.json').starters;
  const deck = starters.find((s) => s.id === 'STD-RED') || starters[0];
  const spirit = cardById('26RBS02-001');
  const g = new Game([deck, deck], db, { seed: 32 });
  g.start();
  const src = {
    uid: 'src', cardId: spirit.id, cores: [1, 1], summonedTurn: 0,
    exhausted: false, blockedThisTurn: false, attackedThisTurn: false,
    awakened: false, kourinStack: [spirit.id], bravedWith: [],
    bpModifiers: [], underCards: [],
  };
  g._p(0).field = [src];
  const clause = parse('［Lv1］ブロックしたスピリットを消滅/破壊したとき、相手のデッキを上から1枚破棄する。')[0];
  clause.trigger = 'attack';
  g._bumpEvent('destroyed', 1, 1, spirit.id); // 本回合先前已有破壞事件
  assert.equal(g._conditionMet(clause, 0, src), false,
    '攻擊觸發破壞後效果宣告時不成立');
  assert.equal(g._conditionMet(clause, 0, src, { battleDestroyed: true }), true,
    '戰鬥結算 battleDestroyed 時成立');
  ok('破壞後效果戰鬥結算觸發');
}

// 5. 覆蓋率門檻（批次17：完整>=97%、部分<=1050、未解析<=4）
{
  const r = effectCoverage(cards);
  assert.ok(r.clauseParsed / r.clauseTotal >= 0.97,
    `完整解析 ${(100 * r.clauseParsed / r.clauseTotal).toFixed(2)}% >= 97%`);
  assert.ok(r.clausePartial <= 1050, `部分解析 ${r.clausePartial} <= 1050`);
  assert.ok(r.clauseTotal - r.clauseParsed - r.clausePartial <= 4, '未解析 <= 4');
  ok(`覆蓋率門檻（完整 ${r.clauseParsed}/${r.clauseTotal}、部分 ${r.clausePartial}）`);
}

console.log(`\n全部通過（${passed} 組）`);
