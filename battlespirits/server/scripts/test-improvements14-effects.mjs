// 改進批次14 子任務A（效果覆蓋率批次15）測試：
// 覆蓋率 98.2%/完整 92.0%/未解析 643 → 98.7%/93.4%/458（標準賽維持
// 100% 可結算、未解析 0）的措辭變體真結算解析與引擎判定。
// 執行：node server/scripts/test-improvements14-effects.mjs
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
const acts = (text) => parse(text).flatMap((c) => c.actions);
const find = (text, type) => acts(text).find((a) => a.type === type);

// 1. Lv費用修正/核心上限/核心保護 scope 變體
{
  const a = find('［Lv1］相手のスピリット/ネクサス1つのLvコストを+3できる。', 'lvCostModify');
  assert.ok(a && a.amount === 3 && a.scope === 'opponent');
  const c = find('［Lv2］相手のスピリット/ネクサスすべてのコアは、2個より多くならない。', 'coreCap');
  assert.ok(c && c.maxCores === 2 && c.scope === 'opponent');
  const d = find('［Lv1］このスピリットのコアは取り除けない。', 'coreProtection');
  assert.ok(d && d.minCores === -2);
  const e = find('［Lv1］自分のスピリットすべてのコアは、相手の効果で0個にならない。', 'coreProtection');
  assert.ok(e && e.minCores === 1);
  ok('Lv費用修正/核心上限/核心保護變體');
}

// 2. 上のコア舊措辭（據點/全體保留/動態數量/阻擋者）
{
  const a = find('［Lv1］自分の創界神ネクサス1つのコア2個をボイドに置く。', 'coreRemove');
  assert.ok(a && a.nexusOnly && a.count === 2 && a.to === 'void' && a.side === 'own');
  const b = find('［Lv1］相手のスピリット1体の上のコアを1個だけ残し、それ以外を相手のリザーブに置く。', 'coreRemove');
  assert.ok(b && b.keepCores === 1);
  const d = find('［Lv1］ブロックしたスピリット上のコア2個までを相手のリザーブに置くことができる。', 'coreRemove');
  assert.ok(d && d.blockerOnly && d.count === 2);
  const e = find('［Lv1］相手のスピリットのコア1個を他の相手のスピリットに移動させる。', 'coreMoveOpponent');
  assert.ok(e && e.count === 1);
  const f = find('［Lv1］相手のリザーブにあるコアすべてを相手のトラッシュに置く。', 'coreTrashReserve');
  assert.ok(f && f.count === 99);
  ok('上のコア舊措辭變體');
}

// 3. 靜態封鎖變體（轉向/破棄上限/棄卻保護/生命封鎖/同色魔法/煌臨封鎖）
{
  assert.ok(find('［Lv1］リザーブに置かれるコアすべてはトラッシュに置かれる。', 'coreDestRedirect'));
  const b = find('［Lv1］お互いのデッキは、ターンに3枚までしか破棄されない。', 'millProtection');
  assert.ok(b && b.perTurnCap === 3);
  assert.ok(find('［Lv1］トラッシュにあるカードすべては効果を受けず、その効果を使えない。', 'trashProtection'));
  const d = find('［Lv1］お互い、ボイドからライフにコアを置けない。', 'coreGainLock');
  assert.ok(d && d.dest === 'life' && d.side === 'both');
  const e = find('［Lv1］相手は、相手のフィールドにあるシンボルと同じ色のマジックカードしか使用できない。', 'playRestriction');
  assert.ok(e && e.sameColorOnly);
  const f = find('［Lv1］相手は《煌臨》できない。', 'kourinLock');
  assert.ok(f && f.target === 'opponent');
  assert.ok(find('［Lv1］相手は「相手のスピリット1体を破壊する」効果を発揮できない。', 'effectLockQuote'));
  assert.ok(find('［Lv1］このカードには、自分の効果以外でコアを置けない。', 'corePlaceLock'));
  ok('靜態封鎖變體');
}

// 4. 費用/指定攻擊/回復/爆發/視為變體
{
  const a = find('［Lv1］このスピリットのコストを3にする。', 'costSet');
  assert.ok(a && a.cost === 3);
  const b = find('［Lv1］お互いの手札にあるマジックカードすべてをコスト+3する。', 'costUpNamed');
  assert.ok(b && b.both && b.cardType === 'magic' && b.amount === 3);
  assert.ok(find('［Lv1］相手のスピリット1体を指定し、そのスピリットにアタックすることができる。', 'designatedAttack'));
  assert.ok(find('［フラッシュ］自分のバースト1つをただちに発動させる。', 'activateOwnBurst'));
  assert.ok(find('［Lv1］このスピリットは召喚条件に数えることができる。', 'spiritCountTreat'));
  const f = find('［Lv1］このスピリットは[神龍]として扱う。', 'nameTreat');
  assert.ok(f && f.name === '神龍');
  const g = find('［Lv1］自分のスピリット2体をコスト+2する。', 'costUpNamed');
  assert.ok(g && g.targeted && g.amount === 2);
  const h = find('［Lv1］このスピリットは、1コスト以上支払わなければ召喚できない。', 'summonPayLock');
  assert.ok(h && h.minCost === 1);
  ok('費用/指定攻擊/爆發/視為變體');
}

// 5. 新結算動作（牌庫下置/看爆發/自身設置爆發/魂狀態/特殊勝利/追加步驟）
{
  const a = find('［Lv1］自分のデッキの上から2枚を裏向きで、このスピリットの下に置ける。', 'deckUnder');
  assert.ok(a && a.count === 2 && a.from === 'deck');
  const b = find('［Lv1］相手のバースト1つの内容を見る。', 'peekBurst');
  assert.ok(b && b.count === 1);
  assert.ok(find('［Lv1］このスピリットをバーストとしてセットする。', 'setBurstSelf'));
  assert.ok(find('［Lv2］自分のトラッシュの系統：「覚竜」を持つカード1枚を魂状態にできる。', 'soulStatePlace'));
  const e = find('［Lv2］このネクサスのコア10個をボイドに置くことで、自分はゲームに勝利する。', 'winGame');
  assert.ok(e && e.coreCost === 10);
  assert.ok(find('［Lv1］自分は追加でドローステップを1回だけ行う。', 'extraStep'));
  assert.ok(find('［Lv1］ミラージュは『このネクサスの配置時』効果以外のネクサスのLv1/Lv2効果も発揮する。', 'mirageNexusEffect'));
  const h = find('［フラッシュ］このターンの間、スピリットすべては、バトルでBPを比べるときLv2BPを使用する。', 'bpTreatLv');
  assert.ok(h && h.lv === 2);
  ok('新結算動作變體');
}

// 6. 條件完整解析（煌臨事件/被指定/攻擊中/計數區/BP0破壞）
{
  const full = (text) => parse(text).every((c) => !c.actions.length || !c.conditionalIgnored);
  assert.ok(full('［Lv1］系統：「神皇」を持つ自分のスピリットが《煌臨》したとき、1枚ドローする。'), '系統煌臨事件');
  assert.ok(full('［Lv1］このスピリットが相手の効果の対象になったとき、1枚ドローする。'), '被指定');
  assert.ok(full('［Lv1］自分のスピリットがアタックしている間、相手はマジックカードを使用できない。'), '攻擊中限制');
  assert.ok(full('［Lv1］カウントエリアに（ソウルコア）があるとき、1枚ドローする。'), '計數區魂核心');
  assert.ok(full('［召喚時］相手のスピリット1体をBP-2000する。その後、それがBP0なら破壊する。'), 'BP0破壞');
  assert.ok(full('［Lv1］自分のネクサスが破壊されたとき、1枚ドローする。'), '據點破壞');
  assert.ok(full('［Lv1］相手によって自分のライフが減らされたとき、1枚ドローする。'), '生命被減');
  ok('條件完整解析家族');
}

// 7. 真實卡抽查：新模式代表卡
{
  const cards = readJson('shared/data/cards.json').cards;
  const byId = new Map(cards.map((c) => [c.id, c]));
  const cases = [
    ['BS76-AX01', 'lvCostModify'], ['BS73-X03', 'coreCap'],
    ['CB10-067', 'coreMoveOpponent'], ['BSC43-018', 'deckUnder'],
    ['PX21-04', 'peekBurst'], ['BSC43-028', 'setBurstSelf'],
    ['BS75-030', 'soulStatePlace'], ['BSC18-040', 'winGame'],
    ['BS46-X09', 'extraStep'], ['BS74-053', 'effectLockQuote'],
    ['BS67-073', 'kourinLock'], ['BS15-069', 'burstAltCondition'],
    ['BS09-073', 'bpTreatLv'], ['PB13-05', 'summonPayLock'],
    ['BS59-057', 'mirageNexusEffect'], ['BS76-010', 'unpreventable'],
  ];
  for (const [id, type] of cases) {
    const card = byId.get(id);
    assert.ok(card, `${id} 存在`);
    assert.ok(parseCardEffects(card).some((cl) => cl.actions.some((a) => a.type === type)),
      `${id} 應解析出 ${type}`);
  }
  ok('真實卡代表抽查（16 張）');
}

// 8. 引擎真結算：Lv費用/核心上限/據點核心移除/對手核心移動/下置/看爆發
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
    kourinStack: [cardId],
  });
  const spirit = db.allCards().find((c) => c.id === '26RBS02-001'); // Lv1:1核 Lv2:3核
  const g = new Game([deck, deck], db, { seed: 14 });
  g.start();
  const holder = inst('h1', spirit.id, [1, 1, 1]);
  const subject = inst('s1', spirit.id, [1]);
  g._p(0).field = [holder, subject];
  g._p(1).field = [];
  // Lv2コストを1にする：1 核心即達 Lv2
  const lvClause = { body: '', trigger: null, actions: [{ type: 'lvCostModify', scope: 'own', lv: 2, setCost: 1 }] };
  holder._testClauses = lvClause;
  const origAll = g._allClauses.bind(g);
  g._allClauses = (instance) => (instance === holder
    ? [{ clause: lvClause, inherited: false }] : origAll(instance));
  assert.equal(g.levelOf(subject), 2, 'Lv費用修正真判定 levelOf');
  g._allClauses = origAll;
  // 核心上限：attachCore 超過上限擋下
  const capClause = { body: '', trigger: null, actions: [{ type: 'coreCap', scope: 'both', maxCores: 3 }] };
  g._allClauses = (instance) => (instance === holder
    ? [{ clause: capClause, inherited: false }] : origAll(instance));
  g._p(0).reserve = 10;
  g.activePlayerIndex = 0; g.stepIndex = 4;
  assert.throws(() => g.attachCore(0, 's1', 3), /核心數量已達上限/, '核心上限擋下放置');
  g._allClauses = origAll;
  // 據點核心移除（nexusOnly 目標池）
  const nexus = db.allCards().find((c) => c.type === 'nexus' && !c.id.startsWith('DEMO'));
  const oppNexus = inst('n1', nexus.id, [1, 1, 1]);
  g._p(1).field = [oppNexus];
  const nexClause = parse('［Lv1］相手の創界神ネクサスすべてのコア2個ずつをボイドに置く。')[0];
  g._resolveAction(0, holder, nexClause,
    nexClause.actions.find((a) => a.type === 'coreRemove'));
  assert.equal(oppNexus.cores.length, 1, '據點核心真移除');
  // 對手核心移動
  const oppA = inst('oa', spirit.id, [1, 1, 1, 1]);
  const oppB = inst('ob', spirit.id, [1]);
  g._p(1).field = [oppA, oppB];
  const moveClause = parse('［Lv1］相手のスピリットのコア1個を他の相手のスピリットに移動させる。')[0];
  g._resolveAction(0, holder, moveClause,
    moveClause.actions.find((a) => a.type === 'coreMoveOpponent'));
  assert.equal(oppA.cores.length, 3, '對手核心移出');
  assert.equal(oppB.cores.length, 2, '對手核心移入');
  // 牌庫下置 + 看爆發
  const deckBefore = g._p(0).deck.length;
  const underClause = parse('［Lv1］自分のデッキの上から2枚を裏向きで、このスピリットの下に置ける。')[0];
  g._resolveAction(0, holder, underClause,
    underClause.actions.find((a) => a.type === 'deckUnder'));
  assert.equal(holder.underCards.length, 2, '下置卡記錄');
  assert.equal(g._p(0).deck.length, deckBefore - 2, '牌庫真減少');
  g._p(1).burstZone = [{ uid: 'b1', cardId: spirit.id }];
  const peekClause = parse('［Lv1］相手のバースト1つの内容を見る。')[0];
  g._resolveAction(0, holder, peekClause,
    peekClause.actions.find((a) => a.type === 'peekBurst'));
  assert.equal(g._p(1).burstZone[0].revealed, true, '爆發內容揭示標記');
  ok('引擎真結算（Lv費用/核心上限/據點核心/核心移動/下置/看爆發）');
}

// 9. 引擎真結算：自身設置爆發/魂狀態/特殊勝利/條件判定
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
    kourinStack: [cardId],
  });
  const spirit = db.allCards().find((c) => c.id === '26RBS02-001');
  const g = new Game([deck, deck], db, { seed: 15 });
  g.start();
  const self = inst('self1', spirit.id, [1, 1]);
  g._p(0).field = [self];
  g._p(0).reserve = 0;
  const setClause = parse('［Lv1］このスピリットをバーストとしてセットする。')[0];
  g._resolveAction(0, self, setClause,
    setClause.actions.find((a) => a.type === 'setBurstSelf'));
  assert.equal(g._p(0).field.length, 0, '自身離場設置爆發');
  assert.equal(g._p(0).burstZone.length, 1, '爆發區真增加');
  assert.equal(g._p(0).reserve, 2, '核心回儲備');
  // 魂狀態放置
  g._p(0).cardTrash = [spirit.id];
  const soulClause = parse('［Lv2］自分のトラッシュのカード1枚を魂状態にできる。')[0];
  g._resolveAction(0, null, soulClause,
    soulClause.actions.find((a) => a.type === 'soulStatePlace'));
  assert.equal(g._p(0).soulStateZone.length, 1, '魂狀態區真增加');
  assert.equal(g._p(0).cardTrash.length, 0, '棄卻區真減少');
  // 特殊勝利（核心不足不發動、足夠真結束）
  const nexus = db.allCards().find((c) => c.type === 'nexus' && !c.id.startsWith('DEMO'));
  const winInst = inst('w1', nexus.id, [1, 1, 1]);
  g._p(0).field = [winInst];
  const winClause = parse('［Lv2］このネクサスのコア10個をボイドに置くことで、自分はゲームに勝利する。')[0];
  const winAction = winClause.actions.find((a) => a.type === 'winGame');
  g._resolveAction(0, winInst, winClause, winAction);
  assert.equal(g.winner, null, '核心不足不特殊勝利');
  winInst.cores = Array(10).fill(1);
  g._resolveAction(0, winInst, winClause, winAction);
  assert.equal(g.winner, 0, '特殊勝利真結束');
  // 條件判定：計數區/被指定/煌臨事件
  const g2 = new Game([deck, deck], db, { seed: 16 });
  g2.start();
  const src = inst('src', spirit.id, [1]);
  g2._p(0).field = [src];
  const counterClause = parse('［Lv1］カウントエリアに（ソウルコア）があるとき、1枚ドローする。')[0];
  g2._p(0).counter = 0;
  assert.equal(g2._conditionMet(counterClause, 0, src), false, '計數0條件不成立');
  g2._p(0).counter = 1;
  assert.equal(g2._conditionMet(counterClause, 0, src), true, '計數>0條件成立');
  const targetClause = parse('［Lv1］このスピリットが相手の効果の対象になったとき、1枚ドローする。')[0];
  assert.equal(g2._conditionMet(targetClause, 0, src), false, '未被指定條件不成立');
  src.targetedTurn = g2.turnCounter;
  assert.equal(g2._conditionMet(targetClause, 0, src), true, '被指定條件成立');
  const kourinClause = parse('［Lv1］自分のスピリットが《煌臨》したとき、1枚ドローする。')[0];
  assert.equal(g2._conditionMet(kourinClause, 0, src), false, '未煌臨條件不成立');
  g2._bumpEvent('kourin', 0, 1, spirit.id);
  assert.equal(g2._conditionMet(kourinClause, 0, src), true, '煌臨事件條件成立');
  ok('引擎真結算（設置爆發/魂狀態/特殊勝利/條件判定）');
}

// 10. 覆蓋率下限（同 tools/effect-coverage.mjs 量測）
{
  const cards = readJson('shared/data/cards.json').cards
    .filter((c) => !c.id.startsWith('DEMO'));
  const pct = (cov) => ({
    settled: (cov.clauseParsed + cov.clausePartial) / cov.clauseTotal,
    full: cov.clauseParsed / cov.clauseTotal,
    unparsed: cov.clauseTotal - cov.clauseParsed - cov.clausePartial,
  });
  const all = pct(effectCoverage(cards));
  const std = pct(effectCoverage(cards.filter((c) =>
    ['26RBS01', '26RBS02', '26RCB01', '26RSD07'].includes(c.set))));
  const magic = pct(effectCoverage(cards.filter((c) => c.type === 'magic')));
  console.log(`  全部：可結算 ${(all.settled * 100).toFixed(1)}%、完整 ${(all.full * 100).toFixed(1)}%、未解析 ${all.unparsed}`);
  console.log(`  標準：可結算 ${(std.settled * 100).toFixed(1)}%、完整 ${(std.full * 100).toFixed(1)}%、未解析 ${std.unparsed}`);
  console.log(`  魔法：可結算 ${(magic.settled * 100).toFixed(1)}%、完整 ${(magic.full * 100).toFixed(1)}%、未解析 ${magic.unparsed}`);
  assert.ok(all.settled > 0.982, '全部可結算高於批次13 的 98.2%');
  assert.ok(all.full > 0.920, '全部完整高於批次13 的 92.0%');
  assert.ok(all.unparsed < 643, '未解析低於 643');
  assert.equal(std.unparsed, 0, '標準賽未解析 0');
  assert.ok(std.settled >= 1, '標準賽可結算 100%');
  assert.ok(magic.settled > 0.980, '魔法可結算高於 98.0%');
  ok('覆蓋率下限（全部/標準/魔法）');
}

console.log(`\ntest-improvements14-effects: ${passed} passed`);
