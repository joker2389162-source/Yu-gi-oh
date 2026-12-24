// 批次30 引擎層：search 去向分流（召喚/配置/破棄/回頂底/二選一去向）、
// 未選卡排序放回（好きな順）、對手選棄、區域選卡（exileTrash 自己/對手
// 棄牌區、除外區來源）。人類自選、AI 自動、getState 不外洩候選卡面。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import { parseCardEffects, parseActions } from '../../shared/engine/effects.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const db = createCardDatabase({ cardsData: load('cards.json'), setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData: load('symbols.json') });
const starters = load('starters.json').starters;
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };
const inst = (uid, cardId, cores = [1, 1, 1]) => ({ uid, cardId, cores, summonedTurn: 0, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, kourinStack: [cardId] });
const spirits = db.allCards().filter((c) => !c.id.startsWith('DEMO') && c.type === 'spirit' && (c.bp || 0) > 0 && c.bp <= 3000);
const nexuses = db.allCards().filter((c) => !c.id.startsWith('DEMO') && c.type === 'nexus');
const magics = db.allCards().filter((c) => !c.id.startsWith('DEMO') && c.type === 'magic');
assert.ok(spirits.length > 8 && nexuses.length > 2 && magics.length > 2, '需要測試卡池');

function newGame(humanPlayers = [0, 1]) {
  const g = new Game([starters[0], starters[1]], db, { humanPlayers });
  g.start();
  g._p(0).reserve = 30;
  g._p(1).reserve = 30;
  return g;
}
function setDeckTop(g, idx, top) {
  g._p(idx).deck = [...top, ...g._p(idx).deck.slice(top.length)];
}
// 合成條款直接入佇列結算（解析器產出 actions，引擎真結算）。
function runClause(g, playerIdx, body) {
  const source = inst(`src-${Math.random()}`, spirits[0].id, [1]);
  g._p(playerIdx).field.push(source);
  const clause = {
    body, raw: body, kind: 'effect', trigger: 'summon', optional: false,
    actions: parseActions({ body }),
  };
  g._enqueueClause(playerIdx, source, clause);
  g._processEffects();
  return clause;
}

// 0. 真卡去向判定（_searchPlan 量化抽查）
{
  const g = newGame();
  const planOf = (cardId) => {
    const clause = parseCardEffects(db.getCard(cardId))
      .find((c) => c.actions.some((a) => a.type === 'search'));
    assert.ok(clause, `${cardId} 應有 search 條款`);
    return g._searchPlan(clause, clause.actions.find((a) => a.type === 'search'));
  };
  assert.equal(planOf('26RBS02-064').destination, 'deploy', 'ベアラマ 配置去向');
  assert.equal(planOf('26RBS02-018').destination, 'trash', 'ロアスピス 破棄去向');
  assert.deepEqual(planOf('BS76-083').destinations, ['hand', 'summon'], '手札か召喚 二選一');
  assert.equal(planOf('BS76-087').destination, 'summon');
  assert.equal(planOf('BS76-087').pickOptional, true, '好きなだけ 可少選');
  assert.equal(planOf('26RBS02-042').destination, 'hand');
  assert.equal(planOf('26RBS02-042').leftover, 'bottom');
  assert.equal(planOf('26RBS02-042').leftoverOrder, true, '好きな順でデッキの下 排序');
  ok('真卡 search 去向/排序判定');
}

// 1. 配置去向：開啟3選據點配置上場，未選排序回底（先點的排上面）
{
  const g = newGame();
  const top = [spirits[1].id, nexuses[0].id, nexuses[1].id];
  setDeckTop(g, 0, top);
  runClause(g, 0, '自分のデッキの上から3枚をオープンする。その中のネクサスカード1枚をコストを支払わずに配置する。残りは好きな順でデッキの下に戻す。');
  const pending = g.pendingEffectChoice;
  assert.ok(pending && pending.kind === 'search' && pending.phase === 'pick');
  assert.equal(pending.destination, 'deploy');
  assert.deepEqual(pending.candidates.map((c) => c.cardId),
    [nexuses[0].id, nexuses[1].id], '配置候選限據點');
  const ownView = g.getState(0).pendingEffectChoice;
  const oppView = g.getState(1).pendingEffectChoice;
  assert.equal(ownView.destination, 'deploy');
  assert.equal(ownView.phase, 'pick');
  assert.equal(oppView.waiting, true);
  assert.equal(oppView.candidates, undefined, '對手看不到開啟卡面');
  g.chooseEffectTarget(0, pending.candidates[0].key);
  assert.ok(g._p(0).field.some((c) => c.cardId === nexuses[0].id), '據點真的配置上場');
  assert.ok(!g._p(0).hand.includes(nexuses[0].id), '不是入手');
  // 未選2張進排序階段
  assert.equal(g.pendingEffectChoice?.phase, 'order');
  assert.equal(g.pendingEffectChoice.destination, 'bottom');
  assert.deepEqual(g.pendingEffectChoice.candidates.map((c) => c.cardId), [top[0], top[2]]);
  g.chooseEffectTarget(0, g.pendingEffectChoice.candidates[1].key); // 先點 top[2]
  assert.ok(g.pendingEffectChoice, '還剩1張要排');
  g.chooseEffectTarget(0, g.pendingEffectChoice.candidates[0].key);
  assert.equal(g.pendingEffectChoice, null);
  assert.deepEqual(g._p(0).deck.slice(-2), [top[2], top[0]],
    '排序回底：先點的排上面、最後點的最底');
  ok('search 配置去向＋未選排序回底');
}

// 2. 召喚去向：候選限精靈、真的上場放核心、co-action 不重複召喚
{
  const g = newGame();
  const top = [magics[0].id, spirits[3].id, spirits[4].id];
  setDeckTop(g, 0, top);
  const handBefore = g._p(0).hand.length;
  const fieldBefore = g._p(0).field.length;
  runClause(g, 0, '自分のデッキの上から3枚をオープンする。その中のスピリットカード1枚をコストを支払わずに召喚する。残りはデッキの下に戻す。');
  const pending = g.pendingEffectChoice;
  assert.equal(pending.destination, 'summon');
  assert.deepEqual(pending.candidates.map((c) => c.cardId), [top[1], top[2]], '召喚候選限精靈');
  g.chooseEffectTarget(0, pending.candidates[0].key);
  assert.equal(g.pendingEffectChoice, null, '無好きな順不進排序');
  const summoned = g._p(0).field.find((c) => c.cardId === top[1]);
  assert.ok(summoned, '選的精靈召喚上場');
  assert.ok(summoned.cores.length >= 1, '召喚放置核心');
  assert.equal(g._p(0).field.length, fieldBefore + 2, '來源＋召喚1體，co-action summonFree 不重複召喚');
  assert.equal(g._p(0).hand.length, handBefore, '不是入手');
  assert.deepEqual(g._p(0).deck.slice(-2), [top[0], top[2]], '未選回底原序');
  ok('search 召喚去向＋co-action 抑制');
}

// 3. 去向二選一：先選去向再選卡（召喚／入手兩條路）
for (const destKey of ['dest:summon', 'dest:hand']) {
  const g = newGame();
  const top = [spirits[5].id, spirits[6].id, magics[1].id];
  setDeckTop(g, 0, top);
  runClause(g, 0, '自分のデッキの上から3枚をオープンする。その中のスピリットカード1枚を手札に加えるか、召喚する。残りはデッキの下に戻す。');
  assert.equal(g.pendingEffectChoice?.phase, 'destination', '先選去向');
  assert.deepEqual(g.pendingEffectChoice.candidates.map((c) => c.key),
    ['dest:hand', 'dest:summon']);
  assert.equal(g.getState(1).pendingEffectChoice.candidates, undefined, '對手看不到去向候選卡面');
  g.chooseEffectTarget(0, destKey);
  assert.equal(g.pendingEffectChoice?.phase, 'pick');
  assert.equal(g.pendingEffectChoice.destination, destKey.slice(5));
  const pick = g.pendingEffectChoice.candidates.find((c) => c.cardId === top[0]);
  g.chooseEffectTarget(0, pick.key);
  assert.equal(g.pendingEffectChoice, null);
  if (destKey === 'dest:summon') {
    assert.ok(g._p(0).field.some((c) => c.cardId === top[0]), '選召喚上場');
    assert.ok(!g._p(0).hand.includes(top[0]));
  } else {
    assert.ok(g._p(0).hand.includes(top[0]), '選入手');
    assert.ok(!g._p(0).field.some((c) => c.cardId === top[0]));
  }
  ok(`search 去向二選一（${destKey}）`);
}

// 4. 破棄去向＋排序跳過維持原序
{
  const g = newGame();
  const top = [spirits[1].id, spirits[2].id, spirits[3].id];
  setDeckTop(g, 0, top);
  runClause(g, 0, '自分のデッキの上から3枚をオープンする。その中のカード1枚を破棄する。残りは好きな順でデッキの下に戻す。');
  assert.equal(g.pendingEffectChoice.destination, 'trash');
  g.chooseEffectTarget(0, g.pendingEffectChoice.candidates[1].key);
  assert.ok(g._p(0).cardTrash.includes(top[1]), '選的卡進棄牌區');
  assert.equal(g.pendingEffectChoice?.phase, 'order');
  g.skipEffectChoice(0); // 跳過排序
  assert.equal(g.pendingEffectChoice, null);
  assert.deepEqual(g._p(0).deck.slice(-2), [top[0], top[2]], '跳過排序維持原序回底');
  ok('search 破棄去向＋排序跳過');
}

// 5. 未選回頂排序：先點的放最上面
{
  const g = newGame();
  const top = [spirits[1].id, spirits[2].id, spirits[3].id, spirits[4].id];
  setDeckTop(g, 0, top);
  runClause(g, 0, '自分のデッキの上から4枚をオープンする。その中のカード1枚を手札に加える。残ったカードは好きな順番でデッキの上に戻す。');
  g.chooseEffectTarget(0, g.pendingEffectChoice.candidates[0].key);
  assert.equal(g.pendingEffectChoice?.phase, 'order');
  assert.equal(g.pendingEffectChoice.destination, 'top');
  // 依序點 top[3]、top[1]、top[2]
  for (const id of [top[3], top[1], top[2]]) {
    const cand = g.pendingEffectChoice.candidates.find((c) => c.cardId === id);
    g.chooseEffectTarget(0, cand.key);
  }
  assert.equal(g.pendingEffectChoice, null);
  assert.deepEqual(g._p(0).deck.slice(0, 3), [top[3], top[1], top[2]],
    '回頂排序：先點的最上面');
  ok('search 未選回頂排序');
}

// 6. 未選上か下：逐張選頂/底，未點維持原序留在頂
{
  const g = newGame();
  const top = [spirits[1].id, spirits[2].id, spirits[3].id, spirits[4].id];
  setDeckTop(g, 0, top);
  runClause(g, 0, '自分のデッキの上から4枚をオープンする。その中のカード1枚を手札に加える。残ったカードは好きな順番でデッキの上か下だけに戻す。');
  g.chooseEffectTarget(0, g.pendingEffectChoice.candidates[0].key);
  assert.equal(g.pendingEffectChoice?.destination, 'topOrBottom');
  assert.equal(g.pendingEffectChoice.candidates.length, 6, '每張頂/底兩選項');
  const toBottom = g.pendingEffectChoice.candidates
    .find((c) => c.cardId === top[1] && c.destination === 'bottom');
  g.chooseEffectTarget(0, toBottom.key);
  const toTop = g.pendingEffectChoice.candidates
    .find((c) => c.cardId === top[3] && c.destination === 'top');
  g.chooseEffectTarget(0, toTop.key);
  g.skipEffectChoice(0); // top[2] 未點
  assert.equal(g.pendingEffectChoice, null);
  assert.equal(g._p(0).deck[0], top[3], '選頂的在最上面');
  assert.equal(g._p(0).deck[1], top[2], '未點的維持原序留在頂');
  assert.equal(g._p(0).deck[g._p(0).deck.length - 1], top[1], '選底的在最底');
  ok('search 未選上か下排序');
}

// 7. 好きなだけ召喚：可多選、可少選結束，未選破棄
{
  const g = newGame();
  const top = [spirits[1].id, spirits[2].id, spirits[3].id];
  setDeckTop(g, 0, top);
  runClause(g, 0, '自分のデッキの上から3枚をオープンする。その中のスピリットカードをコストを支払わずに好きなだけ召喚できる。残ったカードは破棄する。');
  assert.equal(g.pendingEffectChoice.destination, 'summon');
  assert.equal(g.pendingEffectChoice.optional, true);
  assert.equal(g.pendingEffectChoice.remaining, 3);
  g.chooseEffectTarget(0, g.pendingEffectChoice.candidates[0].key);
  g.chooseEffectTarget(0, g.pendingEffectChoice.candidates[0].key);
  g.skipEffectChoice(0);
  assert.equal(g.pendingEffectChoice, null);
  assert.ok(g._p(0).field.some((c) => c.cardId === top[0]));
  assert.ok(g._p(0).field.some((c) => c.cardId === top[1]));
  assert.ok(g._p(0).cardTrash.includes(top[2]), '未選破棄');
  ok('search 好きなだけ召喚＋少選');
}

// 8. AI search 召喚去向自動上場不暫停
{
  const g = newGame([0]);
  const top = [spirits[1].id, spirits[2].id, magics[0].id];
  setDeckTop(g, 1, top);
  runClause(g, 1, '自分のデッキの上から3枚をオープンする。その中のスピリットカード1枚をコストを支払わずに召喚する。残りはデッキの下に戻す。');
  assert.equal(g.pendingEffectChoice, null, 'AI 不暫停');
  assert.ok(top.slice(0, 2).some((id) => g._p(1).field.some((c) => c.cardId === id)),
    'AI 召喚去向真的上場');
  ok('search AI 召喚去向自動');
}

// 9. 對手選棄：人類對手自己選、發動者看不到候選、身分錯誤擋下
{
  const g = newGame([0, 1]);
  g._p(1).hand = [spirits[1].id, spirits[2].id, magics[0].id];
  runClause(g, 0, '相手の手札1枚を破棄する。');
  const pending = g.pendingEffectChoice;
  assert.ok(pending && pending.kind === 'opponentDiscard');
  assert.equal(pending.playerIdx, 1, '選擇者是對手');
  assert.equal(pending.sourcePlayerIdx, 0);
  assert.deepEqual(pending.candidates.map((c) => c.cardId), g._p(1).hand);
  assert.equal(g.getState(0).pendingEffectChoice.waiting, true);
  assert.equal(g.getState(0).pendingEffectChoice.candidates, undefined,
    '發動者看不到對手手牌候選');
  assert.equal(g.getState(1).pendingEffectChoice.candidates.length, 3);
  assert.throws(() => g.chooseEffectTarget(0, pending.candidates[0].key), /不是你/);
  assert.throws(() => g.skipEffectChoice(1), /必須選擇/, '必棄不可跳');
  const pick = pending.candidates.find((c) => c.cardId === spirits[2].id);
  g.chooseEffectTarget(1, pick.key);
  assert.equal(g.pendingEffectChoice, null);
  assert.ok(!g._p(1).hand.includes(spirits[2].id), '對手選的那張被棄');
  assert.ok(g._p(1).cardTrash.includes(spirits[2].id));
  assert.ok(g._p(1).hand.includes(spirits[1].id), '沒選的留著');
  ok('對手選棄（人類對手自選＋保密＋身分驗證）');
}

// 10. 對手選棄 filterType＋AI 對手自動＋人類被 AI 棄時自己選
{
  const g = newGame([0, 1]);
  g._p(1).hand = [spirits[1].id, magics[0].id, magics[1].id];
  runClause(g, 0, '相手の手札にあるマジックカード1枚を破棄する。');
  assert.equal(g.pendingEffectChoice?.kind, 'opponentDiscard');
  assert.deepEqual(g.pendingEffectChoice.candidates.map((c) => c.cardId),
    [magics[0].id, magics[1].id], 'filterType 限魔法');
  g.chooseEffectTarget(1, g.pendingEffectChoice.candidates[1].key);
  assert.ok(g._p(1).cardTrash.includes(magics[1].id));
  ok('對手選棄 filterType');

  const g2 = newGame([0]); // 對手 AI
  const handBefore = g2._p(1).hand.length;
  runClause(g2, 0, '相手の手札1枚を破棄する。');
  assert.equal(g2.pendingEffectChoice, null, 'AI 對手不暫停');
  assert.equal(g2._p(1).hand.length, handBefore - 1, 'AI 自動棄1張');
  ok('對手選棄 AI 自動');

  const g3 = newGame([0]); // AI 發動、人類被棄
  runClause(g3, 1, '相手の手札1枚を破棄する。');
  assert.equal(g3.pendingEffectChoice?.kind, 'opponentDiscard');
  assert.equal(g3.pendingEffectChoice.playerIdx, 0, '人類自己選棄');
  g3.chooseEffectTarget(0, g3.pendingEffectChoice.candidates[0].key);
  assert.equal(g3.pendingEffectChoice, null);
  ok('對手選棄 人類被 AI 效果棄牌');
}

// 11. exileTrash 對手棄牌區選卡：count 上限、區域標示、保密
{
  const g = newGame([0, 1]);
  g._p(1).cardTrash = [spirits[1].id, spirits[2].id, spirits[3].id, magics[0].id];
  runClause(g, 0, '相手のトラッシュにあるカード2枚をゲームから除外する。');
  const pending = g.pendingEffectChoice;
  assert.ok(pending && pending.kind === 'target' && pending.actionType === 'exileTrash');
  assert.equal(pending.remaining, 2);
  assert.ok(pending.candidates.every((c) => c.zone === 'trash' && c.ownerIdx === 1),
    '候選標示對手棄牌區');
  assert.equal(g.getState(1).pendingEffectChoice.candidates, undefined, '對手看不到候選');
  assert.equal(g.getState(0).pendingEffectChoice.candidates[0].zone, 'trash');
  assert.equal(g.getState(0).pendingEffectChoice.candidates[0].ownerIdx, 1);
  g.chooseEffectTarget(0, pending.candidates.find((c) => c.cardId === spirits[2].id).key);
  assert.ok(g.pendingEffectChoice, '還要選第2張');
  g.chooseEffectTarget(0, g.pendingEffectChoice.candidates
    .find((c) => c.cardId === magics[0].id).key);
  assert.equal(g.pendingEffectChoice, null);
  assert.deepEqual([...g._p(1).exileZone].sort(), [magics[0].id, spirits[2].id].sort());
  assert.deepEqual(g._p(1).cardTrash, [spirits[1].id, spirits[3].id]);
  ok('exileTrash 對手棄牌區選卡');
}

// 12. exileTrash まで可少選／すべて不選全除外／自己棄牌區 AI 自動
{
  const g = newGame([0, 1]);
  g._p(0).cardTrash = [spirits[1].id, spirits[2].id, spirits[3].id];
  runClause(g, 0, '自分のトラッシュにあるカード2枚までをゲームから除外できる。');
  assert.equal(g.pendingEffectChoice?.actionType, 'exileTrash');
  assert.equal(g.pendingEffectChoice.optional, true, 'まで 可少選');
  assert.ok(g.pendingEffectChoice.candidates.every((c) => c.ownerIdx === 0));
  g.chooseEffectTarget(0, g.pendingEffectChoice.candidates[0].key);
  g.skipEffectChoice(0);
  assert.equal(g.pendingEffectChoice, null);
  assert.deepEqual(g._p(0).exileZone, [spirits[1].id], '只除外選的1張');
  ok('exileTrash 自己棄牌區まで少選');

  const g2 = newGame([0, 1]);
  g2._p(1).cardTrash = [spirits[1].id, spirits[2].id];
  runClause(g2, 0, '相手のトラッシュにあるカードすべてをゲームから除外する。');
  assert.equal(g2.pendingEffectChoice, null, 'すべて 不選');
  assert.deepEqual([...g2._p(1).exileZone].sort(), [spirits[1].id, spirits[2].id].sort());
  assert.equal(g2._p(1).cardTrash.length, 0);
  ok('exileTrash すべて全除外');

  const g3 = newGame([0]); // AI 自己棄牌區除外2張（自動挑費用最低）
  g3._p(1).cardTrash = [spirits[1].id, spirits[2].id, spirits[3].id, spirits[4].id];
  runClause(g3, 1, '自分のトラッシュにあるカード2枚をゲームから除外する。');
  assert.equal(g3.pendingEffectChoice, null, 'AI 不暫停');
  assert.equal(g3._p(1).exileZone.length, 2, 'AI 依 count 除外2張（非全除外）');
  assert.equal(g3._p(1).cardTrash.length, 2);
  ok('exileTrash AI 自動依 count');
}

// 13. 除外區來源選卡：trashToHand / summonFree from exile
{
  const g = newGame([0, 1]);
  g._p(0).exileZone = [spirits[1].id, spirits[2].id];
  runClause(g, 0, '除外されているカード1枚を手札に加える。');
  assert.equal(g.pendingEffectChoice?.actionType, 'trashToHand');
  assert.ok(g.pendingEffectChoice.candidates.every((c) => c.zone === 'exile'),
    '候選標示除外區');
  g.chooseEffectTarget(0, g.pendingEffectChoice.candidates
    .find((c) => c.cardId === spirits[2].id).key);
  assert.equal(g.pendingEffectChoice, null);
  assert.ok(g._p(0).hand.includes(spirits[2].id), '除外區卡回手牌');
  assert.deepEqual(g._p(0).exileZone, [spirits[1].id]);
  ok('除外區來源 trashToHand');

  const g2 = newGame([0, 1]);
  g2._p(0).exileZone = [magics[0].id, spirits[3].id, spirits[4].id];
  runClause(g2, 0, '除外されているスピリットカード1枚をコストを支払わずに召喚する。');
  assert.equal(g2.pendingEffectChoice?.actionType, 'summonFree');
  assert.ok(g2.pendingEffectChoice.candidates.every((c) => c.zone === 'exile'));
  g2.chooseEffectTarget(0, g2.pendingEffectChoice.candidates
    .find((c) => c.cardId === spirits[4].id).key);
  // 召喚上場會連鎖該精靈自身召喚時效果選擇，逐一選完排空佇列。
  for (let guard = 0; g2.pendingEffectChoice && guard < 10; guard++) {
    const p = g2.pendingEffectChoice;
    g2.chooseEffectTarget(p.playerIdx, p.candidates[0].key);
  }
  assert.equal(g2.pendingEffectChoice, null);
  assert.ok(g2._p(0).field.some((c) => c.cardId === spirits[4].id), '除外區精靈召喚上場');
  assert.ok(!g2._p(0).exileZone.includes(spirits[4].id));
  ok('除外區來源 summonFree');
}

console.log(`\ntest-improvements30-engine: ${passed} 項通過`);
