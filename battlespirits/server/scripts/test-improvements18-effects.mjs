// 改進批次18 子任務A（效果完整解析長尾）測試：
// 完整解析 98.8%（完整35897/36327、部分426、未解析4）→
// 100.0%（完整36890/36894、部分0、未解析4 Q&A污染保留；
// 總條款+567 為句子/尾巴條件拆分，各子條款各自真判定）。
// 新判定：head前綴剝除、開啟/破棄卡規格、else分支、負事件、
// 對手不支付、計數/比較、尾巴拆分、peekDeckTop開啟池、
// designateTarget、入替註記、留場魔法/無效破棄、過去・進行事件、
// 規格なら/のとき、持つとき/存在、煌臨中/煌臨元體數、費用比較等。
// 執行：node server/scripts/test-improvements18-effects.mjs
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

// 1. 真實卡新家族條款現完整解析（部分426→0 的代表卡）
{
  const cases = [
    ['BS75-039', /手札の枚数が相手以下/], // 合計? regex bug + head前綴
    ['BS61-CP03', /指定したスピリットを消滅\/破壊したとき/],
    ['BSC43-XX01', /置かなければ、マジックカード/], // 置かなければ付費
    ['SD03-015', /その中にブレイヴカードがあれば/],
    ['BS04-067', /コアが1個のときLv1/], // lvTreat exempt
    ['CB08-040', /ときめきクライシス/], // 卡名內「とき」非條件
    ['BS43-018', /支払わなければ使えない/],
    ['BSC16-026', /系統：「詩姫」を持つスピリットカードなら手元/],
    ['CB17-032', /0枚になったとき/],
    ['BS44-X06', /『相手のターン』なら/],
    ['BS14-030', /バトルしたとき回復/],
    ['BS62-012', /この効果でLvが上がったとき/],
    ['BS12-053', /破棄したとき/],
    ['BS03-130', /手札に戻した場合/],
    ['BS71-CX03', /《真・神託》するとき/],
    ['CB26-014', /煌臨》しているとき/],
    ['BS39-012', /コストが、自分が破棄したカードより低いとき/],
    ['BS29-081', /コストが相手のカードのコスト以上/],
    ['BS09-058', /デッキが0枚のとき/],
    ['BS16-061', /破壊するとき、その効果で破壊できるBP/],
  ];
  for (const [id, re] of cases) {
    const clause = parseCardEffects(cardById(id)).find((cl) => re.test(cl.body));
    assert.ok(clause, `${id} 有 ${re} 條款`);
    assert.equal(clause.conditionalIgnored, false, `${id} ${re} 已判定`);
    assert.ok(clause.actions.length, `${id} 有動作`);
  }
  // 全卡無部分解析（Q&A未解析保留）
  for (const card of cards) {
    for (const cl of parseCardEffects(card)) {
      // 部分解析定義：有動作但條件未判定；無動作 Q&A 污染屬未解析保留
      if (cl.actions.length) {
        assert.equal(cl.conditionalIgnored, false,
          `${card.id} 不應有部分解析: ${cl.body.slice(0, 60)}`);
      }
    }
  }
  ok('真實卡新家族完整解析（部分0）');
}

// 2. 拆句：尾巴/句子/回收段/head前綴
{
  const tail = parse('［Lv1］相手のスピリットのコア1個をリザーブに置き、コア1個になったとき破壊する。');
  assert.ok(tail.length >= 2, 'コアN個になったとき尾巴拆分');
  assert.ok(tail[0].actions.some((a) => a.type === 'coreRemove'), '主效果 coreRemove');
  const tailCond = tail.find((c) => /コア1個になったとき/.test(c.body));
  assert.ok(tailCond.actions.some((a) => a.type === 'destroy'), '尾巴 destroy');
  assert.equal(tailCond.conditionalIgnored, false, '尾巴已判定');
  assert.equal(tailCond.deferredCondition, true, '尾巴延遲判定');

  const open = parse('［Lv1］自分のデッキを上から3枚オープンし、その中にスピリットカードがあれば1枚手札に加える。');
  const peek = open.find((c) => c.actions.some((a) => a.type === 'peekDeckTop'));
  assert.ok(peek && peek.actions.find((a) => a.type === 'peekDeckTop').openPool,
    'peekDeckTop 開啟池');
  const among = open.find((c) => /その中に/.test(c.body));
  assert.ok(among && among.conditionalIgnored === false, 'その中無逗號型已判定');

  const head = parse('［Lv2］その後、ターンに1回、このスピリットが「太陽龍」のとき、1枚ドローする。');
  assert.equal(head[0].conditionalIgnored, false, 'head前綴（その後、ターンに1回）剝除');

  const designate = parse('［Lv1］相手のスピリット1体を指定する。そのスピリットにアタックできる。指定したスピリットを消滅/破壊したとき、相手のライフのコア1個をリザーブに置く。');
  assert.ok(designate[0].actions.some((a) => a.type === 'designateTarget'),
    'designateTarget 多句型');
  assert.ok(designate.length >= 2, '指定破壞條件句拆分');

  const swap = parse('［Lv1］この効果は、入れ替わったときにも発揮する。');
  assert.ok(swap[0].actions.some((a) => a.type === 'retriggerOnSwap'), '入替註記');
  assert.equal(swap[0].conditionalIgnored, false, '入替註記已判定');

  const stay = parse('［フラッシュ］このマジックカードは、次の自分のターンまでフィールドに置いておき、この効果が無効になったとき破棄される。');
  assert.ok(stay.some((c) => c.actions.some((a) => a.type === 'magicStay')), '留場魔法');
  ok('拆句（尾巴/開啟池/head前綴/指定/入替/留場）');
}

// 3. 引擎條件真判定（成立/不成立都要測）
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
  const spirit = cardById('26RBS02-001'); // 赤/コスト2/系統「紅雲」
  const g = new Game([deck, deck], db, { seed: 43 });
  g.start();
  const src = inst('src', spirit.id, [1, 1]);
  g._p(0).field = [src];
  g._p(1).field = [];
  g._p(0).hand = [];
  g._p(1).hand = [spirit.id, spirit.id];
  g._p(0).cardTrash = [];
  const met = (text, ctx = {}) => {
    const clause = parse(text)[0];
    assert.equal(clause.conditionalIgnored, false, `完整解析: ${text}`);
    return g._conditionMet(clause, 0, src, ctx);
  };

  // 手札枚數比較（合計? bug 修復）
  assert.equal(met('［Lv1］この効果発揮後、自分の手札の枚数が相手以下のとき、1枚ドローする。'),
    true, '手札0<=2 成立');
  g._p(0).hand = [spirit.id, spirit.id, spirit.id];
  assert.equal(met('［Lv1］この効果発揮後、自分の手札の枚数が相手以下のとき、1枚ドローする。'),
    false, '手札3>2 不成立');
  g._p(0).hand = [];

  // 負事件
  assert.equal(met('［Lv1］消滅しなかったとき、1枚ドローする。'), true, '未消滅成立');
  g._bumpEvent('vanished', 0, 1, spirit.id);
  assert.equal(met('［Lv1］消滅しなかったとき、1枚ドローする。'), false, '已消滅不成立');

  // else 分支（開啟池存在）
  g._openedCards = {};
  g._lastOpenedCard = {};
  assert.equal(met('［Lv1］他のカードのときは、1枚ドローする。'),
    g._p(0).deck.length > 0, 'else 以開啟池近似判定');

  // 規格なら（開啟卡費用）
  g._lastOpenedCard = { 0: { turn: g.turnCounter, cardId: spirit.id } };
  assert.equal(met('［Lv1］コスト2以上なら、1枚ドローする。'), true, '規格なら成立');
  assert.equal(met('［Lv1］コスト9以上なら、1枚ドローする。'), false, '規格なら不成立');
  // 系統なら手元（無逗號）
  assert.equal(met('［Lv1］系統：「紅雲」を持つスピリットカードなら手元に置く。'),
    true, '系統なら成立');
  assert.equal(met('［Lv1］系統：「存在しない系統」を持つスピリットカードなら手元に置く。'),
    false, '系統なら不成立');

  // 持つとき（場上規格）
  assert.equal(met('［Lv1］そのスピリットが系統：「紅雲」を持つとき、1枚ドローする。'),
    true, '持つとき成立');
  assert.equal(met('［Lv1］そのスピリットが【存在しないキーワード】を持つとき、1枚ドローする。'),
    false, '持つとき不成立');

  // 存在（があるとき）
  assert.equal(met('［Lv1］自分の青のブレイヴがあるとき、1枚ドローする。'),
    false, '青ブレイヴ不存在不成立');
  assert.equal(met('［Lv1］自分の赤のスピリットがあるとき、1枚ドローする。'),
    true, '赤スピリット存在成立');

  // 煌臨中/煌臨元體數
  assert.equal(met('［Lv1］このスピリットが【煌臨中】なら、1枚ドローする。'),
    false, '未煌臨中不成立');
  src.kourinStack = [spirit.id, spirit.id, spirit.id];
  assert.equal(met('［Lv1］このスピリットが【煌臨中】なら、1枚ドローする。'),
    true, '煌臨中成立');
  assert.equal(met('［Lv1］このスピリットの煌臨元に2体《煌臨》しているとき、1枚ドローする。'),
    true, '煌臨元2體成立');
  src.kourinStack = [spirit.id];

  // 過去事件（配置された/オープンした/除外された）
  assert.equal(met('［Lv1］自分のネクサスが配置されたとき、1枚ドローする。'),
    false, '未配置不成立');
  g._bumpEvent('summoned', 0, 1, cards.find((c) => c.type === 'nexus').id);
  assert.equal(met('［Lv1］自分のネクサスが配置されたとき、1枚ドローする。'),
    true, '配置成立');

  // 進行事件（ドローするとき/発揮するとき）
  if (g._eventCounts?.drawn) g._eventCounts.drawn[0] = 0;
  if (g._eventCards?.drawn) g._eventCards.drawn[0] = [];
  assert.equal(met('［Lv1］自分のカードをドローするとき、1枚ドローする。'),
    false, '未抽牌進行不成立');
  g._bumpEvent('drawn', 0, 1, spirit.id);
  assert.equal(met('［Lv1］自分のカードをドローするとき、1枚ドローする。'),
    true, '抽牌進行成立');

  // 數值結果（ことで、N個置いたとき）
  assert.equal(met('［Lv1］カウント-3することで、3個置いたとき、1枚ドローする。'),
    false, '未置3個不成立');
  g._bumpEvent('corePlaced', 0, 3);
  assert.equal(met('［Lv1］カウント-3することで、3個置いたとき、1枚ドローする。'),
    true, '置3個成立');

  // 牌庫0/生命狀態
  assert.equal(met('［Lv1］相手のデッキが0枚のとき、この効果は発揮されない。'),
    false, '牌庫非0不成立');

  // 對手不支付（破棄しなければ）
  assert.equal(met('［Lv1］相手が手札1枚を破棄しなければ、1枚ドローする。'),
    true, '對手未破棄成立');
  g._bumpEvent('milled', 1, 1, spirit.id);
  assert.equal(met('［Lv1］相手が手札1枚を破棄しなければ、1枚ドローする。'),
    false, '對手已破棄不成立');
  ok('引擎條件真判定（批次18A家族）');
}

// 4. 覆蓋率門檻（批次18A：完整>=99.9%、部分0、未解析<=4 Q&A保留）
{
  const r = effectCoverage(cards);
  assert.ok(r.clauseParsed / r.clauseTotal >= 0.999,
    `完整解析 ${(100 * r.clauseParsed / r.clauseTotal).toFixed(2)}% >= 99.9%`);
  assert.equal(r.clausePartial, 0, `部分解析 ${r.clausePartial} == 0`);
  assert.ok(r.clauseTotal - r.clauseParsed - r.clausePartial <= 4, '未解析 <= 4');
  ok(`覆蓋率門檻（完整 ${r.clauseParsed}/${r.clauseTotal}、部分 ${r.clausePartial}）`);
}

console.log(`\n全部通過（${passed} 組）`);
