// client 載入優化測試：精簡標準賽包與完整卡池一致性 + 背景合併。
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { buildStandardPack, STANDARD_SETS } from '../../tools/build-client-data.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const cardsData = load('cards.json');
const setsData = load('sets.json');
const banlistData = load('banlist.json');
const symbolsData = load('symbols.json');
const startersData = load('starters.json');
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

// 1. 精簡包檔案存在、遠小於完整卡池、且與產生器輸出一致（cards.json 更新後要重跑產生器）
{
  const pack = load('cards-standard.json');
  const rebuilt = buildStandardPack(cardsData.cards, startersData);
  assert.equal(pack.cards.length, rebuilt.cards.length, '精簡包張數與產生器不一致，請重跑 node tools/build-client-data.mjs');
  assert.deepEqual(pack.cards.map((c) => c.id), rebuilt.cards.map((c) => c.id));
  const packBytes = statSync(join(dataDir, 'cards-standard.json')).size;
  const fullBytes = statSync(join(dataDir, 'cards.json')).size;
  assert.ok(packBytes < fullBytes / 20, `精簡包 ${packBytes} 應遠小於完整卡池 ${fullBytes}`);
  ok(`精簡標準賽包 ${pack.cards.length} 張、${packBytes} bytes（完整卡池 ${fullBytes} bytes）`);
}

// 2. 精簡包涵蓋標準賽新系列全部卡 + 預組用到的卡，欄位還原後與完整資料一致
{
  const pack = load('cards-standard.json');
  const db = createCardDatabase({ cardsData: pack, setsData, banlistData, symbolsData });
  const fullById = new Map(cardsData.cards.map((c) => [c.id, c]));
  for (const set of STANDARD_SETS) {
    const inFull = cardsData.cards.filter((c) => c.set === set);
    for (const c of inFull) assert.ok(db.hasCard(c.id), `精簡包缺標準賽卡 ${c.id}`);
  }
  for (const s of startersData.starters) {
    for (const e of s.main) assert.ok(db.hasCard(e.id), `精簡包缺預組卡 ${e.id}（${s.id}）`);
    if (s.contractCardId) assert.ok(db.hasCard(s.contractCardId));
  }
  for (const c of db.allCards()) {
    const full = fullById.get(c.id);
    assert.equal(c.name, full.name);
    assert.equal(c.text, full.text);
    assert.equal(c.textZh, full.textZh);
    assert.equal(c.cost, full.cost);
    assert.deepEqual(c.bpLevels, full.bpLevels);
    assert.equal(c.image, full.image, `${c.id} image 還原不一致`);
    assert.deepEqual(c.keywords, full.keywords || []);
    assert.equal(c.contractCard, full.contractCard || false);
    assert.equal(c.symbolCount, symbolsData[c.id]);
  }
  assert.equal(db.isComplete(), false);
  ok('精簡包涵蓋標準賽+預組，欄位還原與完整資料一致');
}

// 3. 背景合併完整卡池：新增其餘卡、既有物件參照不變、complete 標記
{
  const pack = load('cards-standard.json');
  const db = createCardDatabase({ cardsData: pack, setsData, banlistData, symbolsData });
  const before = db.getCard('26RBS02-005');
  const added = db.addCards(cardsData.cards, { markComplete: true });
  assert.equal(db.allCards().length, cardsData.cards.length);
  assert.equal(added, cardsData.cards.length - pack.cards.length);
  assert.equal(db.getCard('26RBS02-005'), before, '合併後應為同一物件參照');
  assert.equal(db.isComplete(), true);
  assert.ok(db.hasCard('BS04-010'), '合併後應有舊系列卡');
  ok('背景合併完整卡池：張數正確、參照不變、complete 標記');
}

console.log(`test-client-data: ${passed} passed`);
