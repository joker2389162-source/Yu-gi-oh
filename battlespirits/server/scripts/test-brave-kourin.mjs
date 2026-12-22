// Brave 合體 / 煌臨完整化測試。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import { parseCombineCondition, parseKourinCondition } from '../../shared/engine/effects.js';
import { aiRunMainStep, aiRunAttackStep } from '../../shared/engine/ai.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const db = createCardDatabase({ cardsData: load('cards.json'), setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData: load('symbols.json') });
const starters = load('starters.json').starters;
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };
const inst = (uid, cardId, cores = [1, 1, 1]) => ({ uid, cardId, cores, summonedTurn: 0, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, kourinStack: [cardId] });
const findCard = (pred) => db.allCards().find((c) => !c.id.startsWith('DEMO') && pred(c));
const toMain = (g) => { while (g.currentStep !== 'main') g.nextStep(); };

// 1. 合體條件解析覆蓋率
{
  const braves = db.allCards().filter((c) => c.type === 'brave' && !c.id.startsWith('DEMO'));
  const parsed = braves.filter((c) => parseCombineCondition(c.text));
  assert.ok(parsed.length / braves.length > 0.95, `${parsed.length}/${braves.length}`);
  ok(`合體條件解析 ${parsed.length}/${braves.length}`);
}

// 2. 合體：BP 加成、核心移動、符號增加、疲勞繼承
{
  const brave = findCard((c) => c.type === 'brave' && /合体条件：コスト4以上/.test(c.text || ''));
  const host = findCard((c) => c.type === 'spirit' && c.cost >= 4);
  const g = new Game([starters[0], starters[1]], db); g.start(); toMain(g);
  const hostInst = inst('host', host.id, [1, 1]);
  const braveInst = inst('brave', brave.id, [1]);
  g._p(0).field.push(hostInst, braveInst);
  const bpBefore = g.effectiveBp(hostInst);
  const symbolsBefore = g.instanceSymbolCount(hostInst);
  g.combineBrave(0, 'brave', 'host');
  assert.equal(g._p(0).field.length, 1, '合體後場上剩1體');
  assert.equal(hostInst.cores.length, 3, 'Brave 核心移到宿主');
  assert.ok(g.effectiveBp(hostInst) >= bpBefore + (brave.bp || 0), 'BP 加上 Brave');
  assert.ok(g.instanceSymbolCount(hostInst) > symbolsBefore, '符號增加');
  // 分離
  const separated = g.separateBrave(0, 'host');
  assert.ok(separated && g._p(0).field.length === 2, '分離後回到2體');
  ok(`合體/分離 (${brave.id} + ${host.id})`);
}

// 3. 合體條件不符被擋
{
  const brave = findCard((c) => c.type === 'brave' && /合体条件：コスト6以上/.test(c.text || ''));
  const cheap = findCard((c) => c.type === 'spirit' && c.cost <= 2);
  const g = new Game([starters[0], starters[1]], db); g.start(); toMain(g);
  g._p(0).field.push(inst('host', cheap.id), inst('brave', brave.id, [1]));
  assert.throws(() => g.combineBrave(0, 'brave', 'host'), /合體條件/);
  ok('合體條件檢查');
}

// 4. 直接合體召喚
{
  const brave = findCard((c) => c.type === 'brave' && parseCombineCondition(c.text)?.some((cond) => cond.costMin === 3 && !cond.families.length && !cond.names.length));
  const host = findCard((c) => c.type === 'spirit' && c.cost >= 3);
  const g = new Game([starters[0], starters[1]], db); g.start(); toMain(g);
  g._p(0).field.push(inst('host', host.id));
  g._p(0).reserve = 30;
  g._p(0).hand.unshift(brave.id);
  g.playCard(0, 0, { braveTargetUid: 'host' });
  const hostInst = g._p(0).field.find((c) => c.uid === 'host');
  assert.equal(hostInst.bravedWith?.[0]?.cardId, brave.id);
  assert.equal(g._p(0).field.length, 1);
  ok('直接合體召喚');
}

// 5. 合體精靈被破壞，Brave 留場
{
  const brave = findCard((c) => c.type === 'brave' && parseCombineCondition(c.text)?.some((cond) => cond.costMin === 3 && !cond.families.length && !cond.names.length));
  const host = findCard((c) => c.type === 'spirit' && c.cost >= 3 && c.cost <= 5);
  const strong = findCard((c) => c.type === 'spirit' && (c.bp || 0) >= 12000);
  const g = new Game([starters[0], starters[1]], db); g.start(); toMain(g);
  g._p(0).field.push(inst('host', host.id, [1]), inst('brave', brave.id, [1]));
  g.combineBrave(0, 'brave', 'host');
  g._p(0).reserve = 5;
  g._p(1).field.push(inst('strong', strong.id, [1, 1, 1, 1, 1]));
  g.activePlayerIndex = 1; g.stepIndex = 5;
  g.declareAttack(1, 'strong');
  g.declareBlock(0, 'host');
  assert.ok(!g._p(0).field.some((c) => c.uid === 'host'), '宿主被破壞');
  assert.ok(g._p(0).field.some((c) => c.cardId === brave.id), 'Brave 留在場上');
  ok('合體精靈破壞後 Brave 留場');
}

// 6. 煌臨條件：費用條件檢查 + Flash 時機
{
  const kourin = findCard((c) => /《煌臨：コスト5以上》/.test(c.text || ''));
  assert.ok(kourin, '需要煌臨費用條件卡');
  const cheap = findCard((c) => c.type === 'spirit' && c.cost <= 2);
  const expensive = findCard((c) => c.type === 'spirit' && c.cost >= 5);
  const g = new Game([starters[0], starters[1]], db); g.start(); toMain(g);
  g._p(0).field.push(inst('cheap', cheap.id), inst('exp', expensive.id, [1, 1, 1, 1]));
  g._p(0).reserve = 10;
  g._p(0).hand.unshift(kourin.id);
  assert.throws(() => g.kourinPlace(0, 0, 'cheap'), /煌臨條件/);
  const target = g.kourinPlace(0, 0, 'exp');
  assert.equal(target.cardId, kourin.id);
  assert.deepEqual(target.kourinStack, [expensive.id, kourin.id]);
  ok(`煌臨條件 (${kourin.id})`);
}

// 7. 煌臨中繼承：煌臨元的【煌臨中】攻擊效果在疊放後仍觸發
{
  const kourinHost = findCard((c) => /【煌臨中】/.test(c.text || '') && /アタック時/.test(c.text || ''));
  assert.ok(kourinHost);
  const top = findCard((c) => c.type === 'spirit' && c.id !== kourinHost.id);
  const g = new Game([starters[0], starters[1]], db); g.start();
  const stacked = inst('stacked', top.id, [1, 1, 1]);
  stacked.kourinStack = [kourinHost.id, top.id];
  g._p(0).field.push(stacked);
  const clauses = g._allClauses(stacked);
  assert.ok(clauses.some(({ clause, inherited }) => inherited && /煌臨中/.test(clause.raw)),
    '應繼承煌臨中條款');
  ok(`煌臨中繼承 (${kourinHost.id})`);
}

// 8. AI 會合體 + 真實牌組對局不崩潰
{
  const pool = db.allCards().filter((c) => ['26RBS01', '26RBS02', 'BS76'].includes(c.set)
    && ['spirit', 'magic', 'nexus', 'brave'].includes(c.type));
  const braves = db.allCards().filter((c) => c.type === 'brave'
    && parseCombineCondition(c.text)?.some((cond) => cond.costMin && !cond.families.length && !cond.names.length));
  const makeDeck = (offset) => ({
    id: 'STD' + offset, name: 'standard', format: 'unlimited', contractCardId: null,
    main: [...pool.slice(offset, offset + 11), ...braves.slice(0, 3)]
      .map((c, i) => ({ id: c.id, qty: i < 11 ? 3 : (i === 11 ? 3 : 2) })),
  });
  let combines = 0;
  for (let i = 0; i < 20; i++) {
    const g = new Game([makeDeck(i % 60), makeDeck(60 + (i % 60))], db); g.start();
    let safety = 0;
    while (g.winner === null && safety++ < 3000) {
      const step = g.currentStep, active = g.activePlayerIndex;
      if (step === 'main' || step === 'main2') aiRunMainStep(g, active);
      else if (step === 'attack') aiRunAttackStep(g, active);
      if (g.winner !== null) break;
      g.nextStep();
    }
    assert.notEqual(g.winner, null);
    combines += g.log.filter((l) => l.type === 'brave-combine').length;
  }
  console.log(`   （20 場 AI 合體 ${combines} 次）`);
  ok('AI 合體與真實牌組對局');
}

console.log(`\n全部 ${passed} 項 Brave/煌臨測試通過`);
