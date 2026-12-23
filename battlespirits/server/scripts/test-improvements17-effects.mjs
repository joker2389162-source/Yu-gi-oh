// 改進批次17 子任務（效果覆蓋率批次18）測試：
// 覆蓋率 97.2%（完整35154/36170、部分1012）→ 98.8%（完整35897/36327、
// 部分426；總條款+157 為句子級條件拆分擴充）的新模式真判定：
// 事件家族（入棄卻/轉醒/召喚/使用/發揮/關鍵字/回手/疲勞・回復/抽牌/
// 戰鬥/核心放置・增益/被指定/出場・入替・設置/攔截宣言/爆發條件/
// 煌臨/消滅・破壞場合）、關於進行（するとき）、不在/存在なら、
// 開啟卡/その中/自身規格、この効果で〜とき、生命增減/色數/區域、
// 付費封鎖（支付路徑真執行）。
// 執行：node server/scripts/test-improvements17-effects.mjs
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

// 1. 真實卡新家族條款現完整解析
{
  const cases = [
    ['BS25-042', /トラッシュに置かれたとき/],
    ['PX20-04', /転醒したとき/],
    ['BS75-X04', /召喚されたとき/],
    ['BS71-RV004', /ドローしたとき/],
    ['BSC49-035', /戻したとき/],
    ['BS49-017', /回復したとき/],
    ['PX14', /バトルしたとき/],
    ['BS75-009', /にが置かれたとき/],
    ['BSC44-006', /いないとき/],
    ['SD64-RV005', /いるなら/],
    ['BS60-CP01', /コスト5以上なら/],
    ['BS72-075', /この効果で対象のコアが3個以上になったとき/],
    ['BS41-091', /ライフが1度に3以上減るとき/],
    ['BSC22-093', /ブロックを宣言したとき/],
    ['BS65-018', /バースト条件を満たしたとき/],
    ['CB31-007', /フラッシュ効果を使うとき/],
  ];
  for (const [id, re] of cases) {
    const clause = parseCardEffects(cardById(id)).find((cl) => re.test(cl.body));
    assert.ok(clause, `${id} 有 ${re} 條款`);
    assert.equal(clause.conditionalIgnored, false, `${id} ${re} 已判定`);
    assert.ok(clause.actions.length, `${id} 有動作`);
  }
  ok('真實卡新家族完整解析');
}

// 2. 句子級條件拆分擴充（その中にあれば/しなければできない/無逗號のとき）
{
  const cs = parse('［Lv1］相手のデッキを上から2枚オープンできる。その中にスピリットカードがあれば、ボイドからコア1個をこのスピリットに置く。オープンしたカードはデッキの下に戻す。');
  assert.ok(cs.length >= 2, 'その中にあれば拆成子條款');
  const cond = cs.find((c) => /その中に/.test(c.body));
  assert.ok(cond && cond.conditionalIgnored === false, 'その中條件已判定');
  assert.equal(cond.deferredCondition, true, 'その中延遲判定');
  const cs2 = parse('［Lv1］このカードをコストを支払わずに召喚する。その後、このターンの間、相手は、アタックする相手のスピリットのコア1個をトラッシュに置かなければ、アタックできない。');
  assert.ok(cs2.length >= 2, 'しなければできない拆成子條款');
  const lock = cs2.find((c) => /なければ/.test(c.body));
  assert.ok(lock && lock.conditionalIgnored === false, '付費封鎖已判定（支付路徑）');
  const cs3 = parse('［Lv1］自分のデッキを上から1枚オープンできる。そのカードがスピリットカードのとき手札に加える。');
  const opened = cs3.find((c) => /そのカードが/.test(c.body));
  assert.ok(opened && opened.conditionalIgnored === false, '無逗號のとき開啟卡已判定');
  ok('句子級條件拆分擴充');
}

// 3. 引擎條件真判定（事件/關於進行/不在・存在/開啟卡/この効果で/生命）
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
  const g = new Game([deck, deck], db, { seed: 41 });
  g.start();
  const src = inst('src', spirit.id, [1, 1]);
  g._p(0).field = [src];
  g._p(1).field = [];
  g._p(0).hand = [];
  g._p(0).cardTrash = [];

  const met = (text, ctx = {}) => {
    const clause = parse(text)[0];
    assert.equal(clause.conditionalIgnored, false, `完整解析: ${text}`);
    return g._conditionMet(clause, 0, src, ctx);
  };

  // 入棄卻事件規格
  assert.equal(met('［Lv1］系統：「紅雲」を持つカードがトラッシュに置かれたとき、1枚ドローする。'), false, '未入棄卻不成立');
  g._bumpEvent('milled', 0, 1, spirit.id);
  assert.equal(met('［Lv1］系統：「紅雲」を持つカードがトラッシュに置かれたとき、1枚ドローする。'), true, '系統卡入棄卻成立');
  // 轉醒事件
  assert.equal(met('［Lv1］自分の転醒前スピリットが転醒したとき、1枚ドローする。'), false, '未轉醒不成立');
  g._bumpEvent('tensho', 0, 1, spirit.id);
  assert.equal(met('［Lv1］自分の転醒前スピリットが転醒したとき、1枚ドローする。'), true, '轉醒成立');
  // 召喚事件規格（費用+具名）
  assert.equal(met(`［Lv1］自分のトラッシュからコスト2以上の「${spirit.name}」が召喚されたとき、1枚ドローする。`), false, '未召喚不成立');
  g._bumpEvent('summoned', 0, 1, spirit.id);
  assert.equal(met(`［Lv1］自分のトラッシュからコスト2以上の「${spirit.name}」が召喚されたとき、1枚ドローする。`), true, '具名召喚成立');
  assert.equal(met('［Lv1］自分の「プラチナム・バグ」が出たとき、1枚ドローする。'), false, '具名未出場不成立');
  // 使用/發揮/關鍵字事件
  assert.equal(met('［Lv1］相手が手札のカードを使用したとき、1枚ドローする。'), false, '對手未使用不成立');
  g._magicUsedTurn = { 1: { turn: g.turnCounter, count: 1, cardIds: [spirit.id] } };
  assert.equal(met('［Lv1］相手が手札のカードを使用したとき、1枚ドローする。'), true, '對手使用成立');
  assert.equal(met('［Lv1］自分が【転召】したとき、1枚ドローする。'), false, '關鍵字未發揮不成立');
  g._keywordFiredTurn = { 0: { turn: g.turnCounter, keywords: ['転召'] } };
  assert.equal(met('［Lv1］自分が【転召】したとき、1枚ドローする。'), true, '關鍵字發揮成立');
  assert.equal(met('［Lv1］自分のスピリットが効果を発揮したとき、1枚ドローする。'), false, '未發揮不成立');
  g._bumpEvent('effectResolved', 0, 1, spirit.id);
  assert.equal(met('［Lv1］自分のスピリットが効果を発揮したとき、1枚ドローする。'), true, '發揮成立');
  // 回手/疲勞・回復/抽牌事件
  assert.equal(met('［Lv1］自分の効果で相手のスピリットを手札に戻したとき、1枚ドローする。'), false, '未回手不成立');
  g._bumpEvent('bounced', 1, 1, spirit.id);
  assert.equal(met('［Lv1］自分の効果で相手のスピリットを手札に戻したとき、1枚ドローする。'), true, '回手成立');
  assert.equal(met('［Lv1］相手のスピリットが疲労したとき、1枚ドローする。'), false, '對手未疲勞不成立');
  g._bumpEvent('exhausted', 1, 1, spirit.id);
  const oppExhausted = inst('oppEx', spirit.id, [1]);
  oppExhausted.exhausted = true;
  g._p(1).field = [oppExhausted];
  assert.equal(met('［Lv1］相手のスピリットが疲労したとき、1枚ドローする。'), true, '對手疲勞成立');
  assert.equal(met('［Lv1］相手のスピリットが効果で回復したとき、1枚ドローする。'), false, '對手未回復不成立');
  g._bumpEvent('refreshed', 1, 1, spirit.id);
  assert.equal(met('［Lv1］相手のスピリットが効果で回復したとき、1枚ドローする。'), true, '對手回復成立');
  assert.equal(met('［Lv1］系統：「紅雲」を持つ自分の効果でドローしたとき、1枚ドローする。'), false, '未抽牌不成立');
  g._bumpEvent('drawn', 0, 1, spirit.id);
  assert.equal(met('［Lv1］系統：「紅雲」を持つ自分の効果でドローしたとき、1枚ドローする。'), true, '系統效果抽牌成立');
  // 戰鬥/攔截宣言
  assert.equal(met('［Lv1］相手のスピリットとバトルしたとき、1枚ドローする。'), false, '未戰鬥不成立');
  const oppInst = inst('opp1', spirit.id, [1]);
  g._p(1).field = [oppInst];
  g.pendingAttack = { attackerUid: 'src', blockerUid: 'opp1' };
  assert.equal(met('［Lv1］相手のスピリットとバトルしたとき、1枚ドローする。'), true, '戰鬥成立');
  assert.equal(met('［Lv1］相手がブロックを宣言したとき、1枚ドローする。'), true, '攔截宣言成立');
  g.pendingAttack = null;
  // 核心放置/魂核心
  assert.equal(met(`［Lv1］自分の「${spirit.name}」にが置かれたとき、1枚ドローする。`), false, '魂核心未放置不成立');
  src.soulCore = true;
  assert.equal(met(`［Lv1］自分の「${spirit.name}」にが置かれたとき、1枚ドローする。`), true, '魂核心放置成立');
  assert.equal(met('［Lv1］自分の効果でボイドからコアが増えたとき、1枚ドローする。'), false, '核心未增益不成立');
  g._bumpEvent('coreGained', 0, 1);
  assert.equal(met('［Lv1］自分の効果でボイドからコアが増えたとき、1枚ドローする。'), true, '核心增益成立');
  // 被指定
  assert.equal(met('［Lv1］相手のスピリットを対象にするとき、1枚ドローする。'), false, '未指定不成立');
  g._targetedThisTurn = { 1: [{ turn: g.turnCounter, cardId: spirit.id, uid: 'opp1' }] };
  assert.equal(met('［Lv1］相手のスピリットを対象にするとき、1枚ドローする。'), true, '指定成立');
  // 關於進行（playingCard 規格）
  const summonClause = parse('［Lv1］自分が系統：「紅雲」を持つカードを召喚/配置するとき、1枚ドローする。')[0];
  assert.equal(summonClause.conditionalIgnored, false);
  assert.equal(g._conditionMet(summonClause, 0, src, { playingCard: spirit }), true,
    '召喚するとき playingCard 規格成立');
  const other = cards.find((c) => c.type === 'spirit' && !(c.family || []).includes('紅雲'));
  g._eventCards.summoned = {}; // 清除先前召喚事件，只看 playingCard 規格
  assert.equal(g._conditionMet(summonClause, 0, src, { playingCard: other }), false,
    '召喚するとき playingCard 規格不符不成立');
  // 不在/存在なら
  assert.equal(met('［Lv1］このスピリット以外に自分のスピリットがいないとき、1枚ドローする。'), true, '自身以外無精靈成立');
  g._p(0).field.push(inst('a2', spirit.id, [1]));
  assert.equal(met('［Lv1］このスピリット以外に自分のスピリットがいないとき、1枚ドローする。'), false, '有其他精靈不成立');
  assert.equal(met('［Lv1］系統：「紅雲」を持つ自分のスピリットがいるなら、1枚ドローする。'), true, '系統存在なら成立');
  assert.equal(met('［Lv1］系統：「存在しない系統」を持つ自分のスピリットがいるなら、1枚ドローする。'), false, '系統不存在なら不成立');
  // 開啟卡/その中/自身規格
  g._lastOpenedCard = { 0: { turn: g.turnCounter, cardId: spirit.id } };
  assert.equal(met('［Lv1］コスト2以上なら、1枚ドローする。'), true, '開啟卡費用成立');
  assert.equal(met('［Lv1］コスト9以上なら、1枚ドローする。'), false, '開啟卡費用不成立');
  assert.equal(met('［Lv1］その中に系統：「紅雲」を持つカードがあれば、1枚ドローする。'), true, 'その中系統成立');
  assert.equal(met(`［Lv1］このスピリットが「${spirit.name}」のとき、1枚ドローする。`), true, '自身具名成立');
  // この効果で〜とき
  src.cores = [1, 1, 1];
  assert.equal(met('［Lv1］この効果で対象のコアが3個以上になったとき、1枚ドローする。'), true, 'この効果で核心數成立');
  assert.equal(met('［Lv1］この効果で対象のコアが9個以上になったとき、1枚ドローする。'), false, 'この効果で核心數不成立');
  // 生命增減
  assert.equal(met('［Lv1］自分のライフが1度に3以上減るとき、1枚ドローする。'), false, '生命未減不成立');
  g._recordLifeLost(0, 3);
  assert.equal(met('［Lv1］自分のライフが1度に3以上減るとき、1枚ドローする。'), true, '生命減3成立');
  assert.equal(met('［Lv1］自分か相手のライフが増減したとき、1枚ドローする。'), true, '生命增減成立');
  // 爆發條件/煌臨中
  assert.equal(met('［Lv1］手元にあるこのカードがバースト条件を満たしたとき、1枚ドローする。'), true, '爆發條件（生命事件）成立');
  assert.equal(met('［Lv1］このスピリットが《契約煌臨》していたとき、1枚ドローする。'), false, '未煌臨不成立');
  src.kourinStack = [spirit.id, spirit.id];
  assert.equal(met('［Lv1］このスピリットが《契約煌臨》していたとき、1枚ドローする。'), true, '煌臨中成立');
  ok('引擎條件真判定（批次18家族）');
}

// 4. 覆蓋率門檻（批次18：完整>=98.5%、部分<=500、未解析<=4）
{
  const r = effectCoverage(cards);
  assert.ok(r.clauseParsed / r.clauseTotal >= 0.985,
    `完整解析 ${(100 * r.clauseParsed / r.clauseTotal).toFixed(2)}% >= 98.5%`);
  assert.ok(r.clausePartial <= 500, `部分解析 ${r.clausePartial} <= 500`);
  assert.ok(r.clauseTotal - r.clauseParsed - r.clausePartial <= 4, '未解析 <= 4');
  ok(`覆蓋率門檻（完整 ${r.clauseParsed}/${r.clauseTotal}、部分 ${r.clausePartial}）`);
}

console.log(`\n全部通過（${passed} 組）`);
