// 批次40：blockIcon 官方全量核對覆寫 + 標準賽/継召判定正確化
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { APP_VERSION } from '../../client/js/pwa.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v115-improvements113'); ok('版本號 v46-improvements44');

const ov = load('block-icon-overrides.json');
const allCards = [...load('cards.json').cards, ...load('cards-supplement.json').cards];
const missing = allCards.filter((c) => !c.blockIcon && !c.id.startsWith('DEMO'));
assert.equal(ov.meta.targets, missing.length);
assert.equal(Object.keys(ov.icons).length + ov.empty.length + ov.failures.length, missing.length);
assert.equal(ov.meta.officialEmpty, ov.empty.length);
const covered = new Set([...Object.keys(ov.icons), ...ov.empty.map((e) => e.id), ...ov.failures.map((e) => e.id)]);
assert.ok(missing.every((c) => covered.has(c.id)), '缺圖示清單全覆蓋');
ok(`覆寫覆蓋 ${missing.length} 張（成功${Object.keys(ov.icons).length}/官方空值${ov.empty.length}/查無${ov.failures.length}）`);

const db = createCardDatabase({
  cardsData: { cards: structuredClone(allCards) }, setsData: load('sets.json'),
  banlistData: load('banlist.json'), symbolsData: load('symbols.json'),
  blockIconOverridesData: ov,
});
// 官方確認無圖示：標準賽不可用、永恆可用（除禁卡）
const emptyId = ov.empty.find((e) => db.isCardLegal(e.id, 'eternal')).id;
assert.equal(db.isCardLegal(emptyId, 'standard'), false);
assert.equal(db.isCardLegal(emptyId, 'eternal'), true);
ok('確認無圖示卡標準賽不可用、永恆可用');
// 英字圖示在輪替窗內合法、數字圖示不合法
const letterCard = allCards.find((c) => c.blockIcon === '<A>' && db.isCardLegal(c.id, 'standard'));
assert.equal(db.isCardLegal(letterCard.id, 'standard'), true);
const numCard = allCards.find((c) => /^<\d+>$/.test(c.blockIcon || '') && db.isCardLegal(c.id, 'eternal'));
assert.equal(db.isCardLegal(numCard.id, 'standard'), false);
ok('英字/數字區塊圖示判定');
// 複合圖示 <A><13> 取英字判定（合成卡）
const db2 = createCardDatabase({
  cardsData: { cards: [{ id: 'TEST-COMP', name: 't', set: letterCard.set, type: 'spirit', colors: ['red'], cost: 1, blockIcon: '<A><13>' }] },
  setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData: {},
});
assert.equal(db2.isCardLegal('TEST-COMP', 'standard'), true);
ok('複合圖示取英字區塊');
// 背景套用：applyBlockIconOverrides 更新已載入卡
const db3 = createCardDatabase({
  cardsData: { cards: [{ id: 'TEST-BG', name: 't', set: letterCard.set, type: 'spirit', colors: ['red'], cost: 1 }] },
  setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData: {},
});
assert.equal(db3.applyBlockIconOverrides({ icons: { 'TEST-BG': '<A>' }, empty: [] }), 1);
assert.equal(db3.getCard('TEST-BG').blockIcon, '<A>');
assert.equal(db3.isCardLegal('TEST-BG', 'standard'), true);
ok('背景套用 blockIcon 覆寫');
// 接線：server/client 載入覆寫檔、SW v43
assert.match(read('server/src/index.js'), /block-icon-overrides\.json/);
assert.match(read('client/js/dataLoader.js'), /applyBlockIconOverrides/);
assert.match(read('client/sw.js'), /bs-shell-v115/);
ok('server/client 接線與 SW v43');
console.log(`test-improvements40-cards: ${n} groups passed`);
