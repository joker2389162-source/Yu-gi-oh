// 批次29 引擎層：search 選牌佇列／可選發動確認／chooseEffect 選項／
// spendReserve 統一入口魂核心位置一致。AI 維持自動、不暫停。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import { parseCardEffects } from '../../shared/engine/effects.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const db = createCardDatabase({ cardsData: load('cards.json'), setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData: load('symbols.json') });
const starters = load('starters.json').starters;
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };
const inst = (uid, cardId, cores = [1, 1, 1]) => ({ uid, cardId, cores, summonedTurn: 0, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, kourinStack: [cardId] });
const findCard = (pred) => db.allCards().find((c) => !c.id.startsWith('DEMO') && pred(c));
const weakSpirit = () => findCard((c) => c.type === 'spirit' && (c.bp || 0) > 0 && c.bp <= 3000);

// 1. search 人類選牌：開啟3張選1張，未選回牌庫底；對手看不到候選卡面
{
  const g = new Game([starters[0], starters[1]], db, { humanPlayers: [0, 1] }); g.start();
  const top = [weakSpirit().id, '26RBS02-042', weakSpirit().id];
  const rest = g._p(0).deck.slice(3);
  g._p(0).deck = [...top, ...rest];
  g._p(0).reserve = 30;
  g._p(0).hand.unshift('26RBS02-042'); // 召喚時：開3選1，残りはデッキの下
  g.playCard(0, 0);
  const pending = g.pendingEffectChoice;
  assert.ok(pending, 'search 應暫停等選牌');
  assert.equal(pending.kind, 'search');
  assert.equal(pending.remaining, 1);
  assert.equal(pending.optional, false);
  assert.deepEqual(pending.candidates.map((c) => c.cardId), top);
  assert.ok(pending.candidates.every((c) => c.key && c.label), '候選含 key/label');
  const ownView = g.getState(0).pendingEffectChoice;
  const oppView = g.getState(1).pendingEffectChoice;
  assert.equal(ownView.kind, 'search');
  assert.equal(ownView.candidates.length, 3);
  assert.equal(oppView.waiting, true);
  assert.equal(oppView.candidates, undefined, '對手看不到 search 候選卡面');
  assert.throws(() => g.skipEffectChoice(0), /必須選擇/, '必選未選不可跳');
  assert.throws(() => g.chooseEffectTarget(1, pending.candidates[0].key), /不是你/);
  const handBefore = g._p(0).hand.length;
  g.chooseEffectTarget(0, pending.candidates[1].key); // 選開啟的第2張
  // 批次30：未選卡「好きな順でデッキの下」進排序階段，跳過維持原序。
  assert.equal(g.pendingEffectChoice?.phase, 'order');
  g.skipEffectChoice(0);
  assert.equal(g.pendingEffectChoice, null);
  assert.equal(g._p(0).hand.length, handBefore + 1);
  assert.ok(g._p(0).hand.includes(top[1]), '選的卡入手牌');
  assert.deepEqual(g._p(0).deck.slice(-2), [top[0], top[2]], '未選卡回牌庫底');
  assert.ok(g._p(0).field.some((c) => c.cardId === '26RBS02-042'),
    'leftover bottomDeck 誤解析不再把自己場上精靈回牌庫底');
  ok('search 人類選牌＋未選回底＋候選保密');
}

// 2. search 少選（2枚まで）：選1張後 skip 結束，未選回底
{
  const g = new Game([starters[0], starters[1]], db, { humanPlayers: [0] }); g.start();
  const top = [weakSpirit().id, weakSpirit().id, weakSpirit().id, weakSpirit().id];
  g._p(0).deck = [...top, ...g._p(0).deck.slice(4)];
  g._p(0).reserve = 30;
  g._p(0).hand.unshift('26RBS02-CP01'); // [メイン] 開4選2まで，残りはデッキの下
  g.playCard(0, 0);
  const pending = g.pendingEffectChoice;
  assert.ok(pending && pending.kind === 'search', 'magic search 應暫停選牌');
  assert.equal(pending.remaining, 2);
  assert.equal(pending.optional, true, 'まで 可少選');
  g.chooseEffectTarget(0, pending.candidates[0].key);
  assert.ok(g.pendingEffectChoice, '還可再選1張');
  assert.equal(g.pendingEffectChoice.remaining, 1);
  g.skipEffectChoice(0); // 少選結束，進未選卡排序階段
  assert.equal(g.pendingEffectChoice?.phase, 'order');
  g.skipEffectChoice(0); // 跳過排序維持原序
  assert.equal(g.pendingEffectChoice, null);
  assert.deepEqual(g._p(0).deck.slice(-3), top.slice(1), '未選3張回牌庫底');
  ok('search 少選（まで）＋skip 結束');
}

// 3. search AI 不暫停，維持自動挑（全牌庫費用最高）
{
  const g = new Game([starters[0], starters[1]], db, { humanPlayers: [0] }); g.start();
  g._p(1).reserve = 30;
  g._p(1).hand.unshift('26RBS02-042');
  const handBefore = g._p(1).hand.length;
  g.playCard(1, 0);
  assert.equal(g.pendingEffectChoice, null, 'AI search 不暫停');
  assert.equal(g._p(1).hand.length, handBefore, '打出1張、search 入手1張');
  ok('search AI 自動不暫停');
}

// 4. optional 確認：不發動跳過整條；發動後再進目標選擇（依序暫停不死鎖）
{
  const card = findCard((c) => c.type === 'spirit'
    && parseCardEffects(c).some((cl) => cl.trigger === 'summon' && cl.optional
      && cl.actions.some((a) => a.type === 'destroy' && a.side === 'opponent')));
  assert.ok(card, '需要可選召喚破壞卡');
  const weak = weakSpirit();

  // 4a. 不發動
  {
    const g = new Game([starters[0], starters[1]], db, { humanPlayers: [0] }); g.start();
    g._p(1).field.push(inst('w1', weak.id, [1]));
    g._p(0).reserve = 30; g._p(0).hand.unshift(card.id);
    g.playCard(0, 0);
    assert.equal(g.pendingEffectChoice?.kind, 'optional', '先確認發不發');
    assert.equal(g.pendingEffectChoice.optional, true);
    assert.deepEqual(g.pendingEffectChoice.candidates.map((c) => c.key), ['accept', 'decline']);
    assert.throws(() => g.resolveOptionalChoice(1, true), /不是你/);
    g.resolveOptionalChoice(0, false);
    assert.equal(g.pendingEffectChoice, null);
    assert.ok(g._p(1).field.some((c) => c.uid === 'w1'), '不發動不破壞');
    ok(`optional 不發動跳過整條 (${card.id})`);
  }

  // 4b. 發動 → 目標選擇 → 破壞
  {
    const g = new Game([starters[0], starters[1]], db, { humanPlayers: [0] }); g.start();
    g._p(1).field.push(inst('w1', weak.id, [1]), inst('w2', weak.id, [1]));
    g._p(0).reserve = 30; g._p(0).hand.unshift(card.id);
    g.playCard(0, 0);
    assert.equal(g.pendingEffectChoice?.kind, 'optional');
    g.resolveOptionalChoice(0, true);
    assert.equal(g.pendingEffectChoice?.kind, 'target', '接受後進目標選擇');
    g.chooseEffectTarget(0, 'w2');
    assert.equal(g.pendingEffectChoice, null);
    assert.ok(g._p(1).field.some((c) => c.uid === 'w1'));
    assert.ok(!g._p(1).field.some((c) => c.uid === 'w2'), '選的被破壞');
    ok('optional 發動後選目標（依序暫停）');
  }

  // 4c. AI 自動發動不暫停
  {
    const g = new Game([starters[0], starters[1]], db, { humanPlayers: [0] }); g.start();
    g._p(0).field.push(inst('w1', weak.id, [1]));
    g._p(1).reserve = 30; g._p(1).hand.unshift(card.id);
    g.playCard(1, 0);
    assert.equal(g.pendingEffectChoice, null, 'AI optional 不暫停');
    assert.ok(!g._p(0).field.some((c) => c.uid === 'w1'), 'AI 自動發動破壞');
    ok('optional AI 自動發動');
  }
}

// 5. chooseEffect 後續子條款型（CB17-065 ■選項）：人類選第二選項回復
{
  const g = new Game([starters[0], starters[1]], db, { humanPlayers: [0] }); g.start();
  const nexus = inst('nexus', 'CB17-065', [1, 1]);
  const attacker = inst('atk', weakSpirit().id, [1]);
  attacker.exhausted = true;
  g._p(0).field.push(nexus, attacker);
  const clause = parseCardEffects(db.getCard('CB17-065'))
    .find((c) => c.actions.some((a) => a.type === 'chooseEffect'));
  g._enqueueClause(0, nexus, clause);
  g._processEffects();
  const pending = g.pendingEffectChoice;
  assert.ok(pending && pending.kind === 'chooseEffect', 'chooseEffect 應暫停選項');
  assert.equal(pending.candidates.length, 2);
  assert.ok(pending.candidates.every((c) => c.key && c.label), '選項含 key/label');
  assert.throws(() => g.skipEffectChoice(0), /必須選擇/, '必選效果不可跳');
  const refreshOption = pending.candidates.find((c) => c.label.includes('回復'));
  assert.ok(refreshOption, '有回復選項');
  g.chooseEffectTarget(0, refreshOption.key);
  // 回復選項進目標選擇（自己疲勞精靈）
  if (g.pendingEffectChoice?.kind === 'target') {
    g.chooseEffectTarget(0, 'atk');
  }
  assert.equal(g.pendingEffectChoice, null);
  assert.equal(attacker.exhausted, false, '選的回復效果結算');
  assert.equal(attacker.unblockableTurn, undefined, '沒選的不可攔截不結算');
  ok('chooseEffect ■子條款選項（CB17-065）');
}

// 6. chooseEffect 同條款內文型（BSC28-CP02）：體數門檻過濾＋人類選項
{
  const g = new Game([starters[0], starters[1]], db, { humanPlayers: [0] }); g.start();
  // 場上系統「詩姫」合計3體（來源卡本身也是詩姫＋另2體）
  // → 可選 2體以上/3體以上 兩項，4/6體以上不可選
  const shihime = db.allCards().filter((c) => c.type === 'spirit'
    && (c.family || []).includes('詩姫')).slice(0, 2);
  assert.equal(shihime.length, 2, '需要2體詩姫');
  shihime.forEach((c, i) => g._p(0).field.push(inst(`s${i}`, c.id, [1])));
  const source = inst('src', 'BSC28-CP02', [1, 1, 1]);
  g._p(0).field.push(source);
  const weak = weakSpirit();
  g._p(1).field.push(inst('victim', weak.id, [1]));
  const clause = parseCardEffects(db.getCard('BSC28-CP02'))
    .find((c) => c.actions.some((a) => a.type === 'chooseEffect'));
  g._enqueueClause(0, source, clause);
  g._processEffects();
  const pending = g.pendingEffectChoice;
  assert.ok(pending && pending.kind === 'chooseEffect', '內文型 chooseEffect 應暫停');
  assert.equal(pending.candidates.length, 2, '只列達門檻的2個選項');
  assert.ok(pending.candidates[0].label.includes('2體以上'));
  assert.ok(pending.candidates[1].label.includes('3體以上'));
  g.chooseEffectTarget(0, pending.candidates[1].key); // 3體以上：回牌庫底
  if (g.pendingEffectChoice?.kind === 'target') {
    g.chooseEffectTarget(0, 'victim');
  }
  assert.equal(g.pendingEffectChoice, null);
  assert.ok(!g._p(1).field.some((c) => c.uid === 'victim'), '選的回牌庫底結算');
  assert.equal(g._p(1).deck[g._p(1).deck.length - 1], weak.id);
  ok('chooseEffect 內文選項＋體數門檻（BSC28-CP02）');

  // AI 維持自動（不暫停、第一選項）
  const g2 = new Game([starters[0], starters[1]], db, { humanPlayers: [0] }); g2.start();
  const nexus = inst('nexus', 'CB17-065', [1, 1]);
  g2._p(1).field.push(nexus);
  const clause2 = parseCardEffects(db.getCard('CB17-065'))
    .find((c) => c.actions.some((a) => a.type === 'chooseEffect'));
  g2._enqueueClause(1, nexus, clause2);
  g2._processEffects();
  assert.equal(g2.pendingEffectChoice, null, 'AI chooseEffect 不暫停');
  ok('chooseEffect AI 自動不暫停');
}

// 7. spendReserve：一般核心優先、魂核心去向同步
{
  const g = new Game([starters[0], starters[1]], db); g.start();
  const p = g._p(0);
  p.reserve = 4; // 一般3＋魂1
  g._setSoulCoreLocation(p, 'reserve');
  let r = g.spendReserve(p, 3, { to: 'trash' });
  assert.deepEqual(r, { spent: 3, usedSoul: false });
  assert.equal(p.reserve, 1);
  assert.equal(p.soulCoreLocation, 'reserve', '一般核心夠付不動魂核心');
  assert.equal(p.soulCoreInReserve, true);
  r = g.spendReserve(0, 1, { to: 'trash' }); // 玩家編號也可
  assert.deepEqual(r, { spent: 1, usedSoul: true });
  assert.equal(p.soulCoreLocation, 'trash', '魂核心付掉進付掉區');
  assert.equal(p.soulCoreInReserve, false);
  assert.equal(p.coreTrash, 4);

  // 放到場上卡：魂核心隨之放上、位置=uid
  p.reserve = 1;
  g._setSoulCoreLocation(p, 'reserve');
  const target = inst('t1', weakSpirit().id, [1]);
  p.field.push(target);
  r = g.spendReserve(p, 1, { target });
  assert.equal(r.usedSoul, true);
  assert.equal(target.soulCore, true);
  assert.equal(p.soulCoreLocation, 't1');
  assert.equal(p.soulCoreInReserve, false);

  // 指定魂核心支付（一般核心還夠也動用）
  p.reserve = 4;
  g._setSoulCoreLocation(p, 'reserve');
  target.soulCore = false;
  r = g.spendReserve(p, 1, { to: 'trash', soul: true });
  assert.equal(r.usedSoul, true);
  assert.equal(p.soulCoreLocation, 'trash');
  assert.equal(p.reserve, 3);

  // 儲備不足只扣現有量；0 不動狀態
  p.reserve = 2;
  g._setSoulCoreLocation(p, 'reserve');
  r = g.spendReserve(p, 5, { to: 'life' });
  assert.deepEqual(r, { spent: 2, usedSoul: true });
  assert.equal(p.soulCoreLocation, 'life');
  r = g.spendReserve(p, 0, { to: 'trash' });
  assert.deepEqual(r, { spent: 0, usedSoul: false });
  assert.equal(p.soulCoreLocation, 'life');
  ok('spendReserve 一般優先/魂核心去向同步');
}

// 8. 主要支付路徑走統一入口：召喚放置動用魂核心位置一致
{
  const g = new Game([starters[0], starters[1]], db); g.start();
  while (g.currentStep !== 'main') g.nextStep();
  const spirit = findCard((c) => c.type === 'spirit' && c.bpLevels?.length
    && c.bpLevels[0].cores >= 1 && c.cost <= 2
    && !parseCardEffects(c).some((cl) => cl.trigger === 'summon' && cl.actions.length));
  assert.ok(spirit, '需要無召喚效果的低費精靈');
  const p = g._p(0);
  // 費用+最低核心剛好把儲備（含魂核心）用完：魂核心應在場上卡或付掉區，
  // 不可還記在儲備（位置脫節）。
  const { finalCost, minCores } = g.playCost(0, spirit);
  p.reserve = finalCost + minCores;
  g._setSoulCoreLocation(p, 'reserve');
  p.hand.unshift(spirit.id);
  g.playCard(0, 0);
  assert.equal(p.reserve, 0);
  assert.notEqual(p.soulCoreLocation, 'reserve', '魂核心已支出，位置不可還在儲備');
  assert.equal(p.soulCoreInReserve, false);
  const placed = p.field.find((c) => c.cardId === spirit.id);
  assert.ok(placed);
  if (p.soulCoreLocation !== 'trash') {
    assert.equal(p.soulCoreLocation, placed.uid);
    assert.equal(placed.soulCore, true);
  }
  ok('召喚支付魂核心位置一致（統一入口）');
}

console.log(`\ntest-improvements29-engine: ${passed} 項通過`);
