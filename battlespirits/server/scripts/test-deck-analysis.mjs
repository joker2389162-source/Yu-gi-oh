// 牌組分析測試：給定牌組斷言曲線/分布/提示正確。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { analyzeDeck } from '../../shared/engine/deckAnalysis.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const read = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const db = createCardDatabase({
  cardsData: read('cards.json'), setsData: read('sets.json'),
  banlistData: read('banlist.json'), symbolsData: read('symbols.json'), complete: true,
});
const starters = read('starters.json').starters;
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };
const codes = (a) => a.tips.map((t) => t.code);

// 標準預組：40 張、曲線總和=40、顏色單色、無嚴重提示
{
  const deck = starters.find((s) => s.id === 'STD-RED');
  const a = analyzeDeck(deck, db);
  assert.equal(a.total, 40);
  assert.equal(Object.values(a.curve).reduce((s, n) => s + n, 0), 40);
  assert.deepEqual(Object.keys(a.colors), ['red']);
  assert.equal(a.colors.red, 40);
  assert.ok(a.lowCost >= 14, `標準預組低費應充足，實際 ${a.lowCost}`);
  assert.ok(!codes(a).includes('low-cost'));
  assert.ok(!codes(a).includes('alleviation-none'));
  assert.ok(a.families.length && a.families[0].count >= 8);
  assert.ok(a.avgCost > 0 && a.avgCost < 5);
  ok('標準預組分析（曲線/單色/無嚴重提示）');
}

// 全高費牌組：低費不足＋高費偏多提示
{
  const high = db.allCards().filter((c) => c.type === 'spirit' && c.cost >= 7).slice(0, 14);
  const deck = { main: high.map((c) => ({ id: c.id, qty: 3 })) };
  const a = analyzeDeck(deck, db);
  assert.equal(a.lowCost, 0);
  assert.ok(codes(a).includes('low-cost'));
  assert.ok(codes(a).includes('high-cost'));
  assert.ok(codes(a).includes('curve-gap'));
  ok('全高費提示（低費不足/高費偏多/曲線斷層）');
}

// 折抵無來源：只放需要紅色折抵、但本身非紅色的卡（找得到才測）
{
  const needy = db.allCards().filter((c) => c.costAlleviationColor === 'red'
    && !(c.colors || []).includes('red') && c.type === 'magic');
  if (needy.length) {
    const deck = { main: needy.slice(0, 14).map((c) => ({ id: c.id, qty: 3 })) };
    const a = analyzeDeck(deck, db);
    assert.ok(a.alleviation.demand.red > 0);
    assert.equal(a.alleviation.sources.red || 0, 0);
    assert.ok(codes(a).includes('alleviation-none'));
    ok('折抵無來源提示');
  } else {
    // 資料裡沒有這種卡時，用假 db 驗證邏輯
    const fakeDb = {
      hasCard: () => true,
      getCard: () => ({ cost: 5, type: 'magic', colors: ['blue'], family: [], costAlleviationColor: 'red' }),
    };
    const a = analyzeDeck({ main: [{ id: 'X', qty: 40 }] }, fakeDb);
    assert.ok(codes(a).includes('alleviation-none'));
    ok('折抵無來源提示（假 db）');
  }
}

// 折抵來源不足（有但 <8）＋混色提示（假 db 精確控制）
{
  const cards = {
    SRC: { cost: 2, type: 'spirit', colors: ['red'], family: ['甲'] },
    NEED: { cost: 5, type: 'spirit', colors: ['red'], family: ['甲'], costAlleviationColor: 'red' },
    BLUE: { cost: 2, type: 'spirit', colors: ['blue'], family: ['乙'] },
    GREEN: { cost: 3, type: 'spirit', colors: ['green'], family: ['丙'] },
    MAGIC: { cost: 3, type: 'magic', colors: ['red'], family: [] },
  };
  const fakeDb = { hasCard: (id) => id in cards, getCard: (id) => cards[id] };
  // 紅來源 = SRC 3 + NEED 3 = 6 (<8)；藍 10、綠 10、紅共 16 -> 三主色
  const deck = { main: [
    { id: 'SRC', qty: 3 }, { id: 'NEED', qty: 3 },
    { id: 'BLUE', qty: 10 }, { id: 'GREEN', qty: 10 },
    { id: 'MAGIC', qty: 14 },
  ] };
  const a = analyzeDeck(deck, fakeDb);
  assert.equal(a.total, 40);
  assert.equal(a.alleviation.sources.red, 6);
  assert.ok(codes(a).includes('alleviation-low'));
  assert.ok(codes(a).includes('multi-color'));
  assert.ok(codes(a).includes('too-magic'));
  ok('折抵來源不足＋混色＋魔法偏多提示');
}

// 均衡牌組不亂報；空牌組/未知卡不崩
{
  const cards = {
    L: { cost: 2, type: 'spirit', colors: ['red'], family: ['甲'], costAlleviationColor: 'red' },
    M: { cost: 4, type: 'spirit', colors: ['red'], family: ['甲'], costAlleviationColor: 'red' },
    H: { cost: 6, type: 'spirit', colors: ['red'], family: ['甲'] },
    MG: { cost: 3, type: 'magic', colors: ['red'], family: [] },
  };
  const fakeDb = { hasCard: (id) => id in cards, getCard: (id) => cards[id] };
  const a = analyzeDeck({ main: [
    { id: 'L', qty: 16 }, { id: 'M', qty: 12 }, { id: 'H', qty: 6 }, { id: 'MG', qty: 6 },
  ] }, fakeDb);
  assert.deepEqual(codes(a), ['balanced']);
  const empty = analyzeDeck({ main: [] }, fakeDb);
  assert.equal(empty.total, 0);
  assert.deepEqual(empty.tips, []);
  const unknown = analyzeDeck({ main: [{ id: 'NOPE', qty: 5 }] }, fakeDb);
  assert.equal(unknown.unknown, 5);
  assert.equal(unknown.total, 0);
  ok('均衡不亂報＋空/未知牌組安全');
}

console.log(`\n全部 ${passed} 項牌組分析測試通過`);
