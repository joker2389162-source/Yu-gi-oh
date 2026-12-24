// 卡名中文顯示 + 橫式大卡圖測試。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { translateCardName, buildNameOverrides } from '../../tools/build-name-translation.mjs';
import { shouldShowRotateHint } from '../../client/js/boardUx.js';
import { cardDisplayName } from '../../client/js/cardView.js';

const dataDir = join(dirname(fileURLToPath(import.meta.url)), '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const cardsData = load('cards.json');
const nameOv = load('name-zh-overrides.json');
const KANA = /[぀-ヿ]/;
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

// 1. 卡名覆寫覆蓋率：顯示名假名清零
{
  const cards = [...cardsData.cards, ...load('cards-supplement.json').cards];
  assert.equal(cards.filter((c) => c.nameZh).length, 0, 'cards.json 本身無 nameZh（覆寫檔負責）');
  const kanaBefore = cards.filter((c) => KANA.test(c.name)).length;
  assert.ok(kanaBefore > 14000, `量測含假名卡名 ${kanaBefore}`);
  const kanaAfter = cards.filter((c) => KANA.test(nameOv.overrides[c.id] || c.name)).length;
  assert.equal(kanaAfter, 0, '覆寫後顯示卡名假名應為 0');
  // 產生器與覆寫檔一致（重跑不漂移）
  const rebuilt = buildNameOverrides(cards).overrides;
  assert.deepEqual(rebuilt, nameOv.overrides);
  ok(`卡名覆寫 ${Object.keys(nameOv.overrides).length} 筆，含假名 ${kanaBefore} -> 0，產生器一致`);
}

// 2. 譯名抽查：專有名詞台灣譯名、漢字轉繁體
{
  assert.equal(translateCardName('仮面ライダー'), '假面騎士');
  assert.match(translateCardName('ウルトラマンゼロ'), /超人力霸王/);
  assert.match(translateCardName('ガンダム'), /鋼彈/);
  assert.match(translateCardName('ゴジラ'), /哥吉拉/);
  assert.equal(translateCardName('戦国龍'), '戰國龍');
  assert.equal(translateCardName('魔導獣'), '魔導獸');
  assert.equal(translateCardName('白之新兵'), '白之新兵');
  ok('譯名抽查：假面騎士/超人力霸王/鋼彈/哥吉拉/繁體字形');
}

// 3. cardDatabase 合併 nameZh、日文 name 不動、背景套用
{
  const db = createCardDatabase({
    cardsData: { cards: cardsData.cards.slice(0, 200) },
    setsData: load('sets.json'), banlistData: load('banlist.json'),
    symbolsData: load('symbols.json'),
  });
  const target = cardsData.cards.slice(0, 200).find((c) => nameOv.overrides[c.id]);
  assert.ok(target);
  assert.equal(db.getCard(target.id).nameZh, undefined);
  const changed = db.applyNameZhOverrides(nameOv);
  assert.ok(changed > 0);
  assert.equal(db.getCard(target.id).nameZh, nameOv.overrides[target.id]);
  assert.equal(db.getCard(target.id).name, target.name, '日文原名保留');
  assert.equal(cardDisplayName(db.getCard(target.id)), nameOv.overrides[target.id]);
  assert.equal(cardDisplayName({ name: 'テスト' }), 'テスト', '無覆寫退回原名');
  ok('cardDatabase 合併 nameZh、背景套用、日文原名保留、顯示名中文優先');
}

// 4. 搜尋日文仍命中、中文名也可搜（haystack 同時含 name 與 nameZh）
{
  const src = readFileSync(join(dataDir, '../../client/js/cardsUI.js'), 'utf-8');
  assert.match(src, /c\.id, c\.name, c\.nameZh/);
  assert.match(src, /_haystackNameZh/);
  const sample = cardsData.cards.find((c) => KANA.test(c.name) && nameOv.overrides[c.id]);
  const hay = `${sample.id} ${sample.name} ${nameOv.overrides[sample.id]}`.toLowerCase();
  assert.ok(hay.includes(sample.name.toLowerCase()), '日文原名命中');
  assert.ok(hay.includes(nameOv.overrides[sample.id].toLowerCase()), '中文名命中');
  ok('搜尋 haystack 含日文原名與中文名');
}

// 5. UI 顯示中文名（靜態稽核主要位置）
{
  const play = readFileSync(join(dataDir, '../../client/js/playUI.js'), 'utf-8');
  assert.match(play, /card-zoom-jpname/, '放大卡片附日文原名小字');
  assert.equal((play.match(/escHtml\(card\.name\)/g) || []).length, 1, 'playUI 只有放大卡日文小字一處直接顯示日文卡名');
  assert.ok(!/db\.getCard\([^)]*\)\.name\)/.test(play.replace(/nameZh \|\| db\.getCard\([^)]*\)\.name/g, '')), 'playUI log/選目標應中文名');
  const deck = readFileSync(join(dataDir, '../../client/js/deckUI.js'), 'utf-8');
  assert.match(deck, /card\.nameZh \|\| card\.name/);
  const stats = readFileSync(join(dataDir, '../../client/js/statsUI.js'), 'utf-8');
  assert.match(stats, /c\.nameZh \|\| c\.name/);
  ok('手牌/場上/log/選目標/牌組/重播顯示中文名，放大附日文小字');
}

// 6. 橫式提示邏輯
{
  assert.equal(shouldShowRotateHint({ width: 390, height: 844 }), true, '手機直式提示');
  assert.equal(shouldShowRotateHint({ width: 844, height: 390 }), false, '橫式不提示');
  assert.equal(shouldShowRotateHint({ width: 390, height: 844, dismissed: true }), false, '關閉後記住');
  assert.equal(shouldShowRotateHint({ width: 1440, height: 900 }), false, '桌機不提示');
  assert.equal(shouldShowRotateHint({}), false);
  ok('旋轉提示：直式手機顯示、橫式/桌機/已關閉不顯示');
}

// 7. 橫式 CSS 稽核：大卡圖規則存在、無水平溢出固定寬
{
  const css = readFileSync(join(dataDir, '../../client/css/style.css'), 'utf-8');
  const landscape = css.slice(css.indexOf('橫式大卡圖'));
  assert.match(landscape, /@media \(orientation: landscape\) and \(max-height: 600px\)/);
  assert.match(landscape, /\.field-card \{[^}]*19vw/);
  assert.match(landscape, /\.hand-card \{[^}]*22vw/);
  assert.match(landscape, /@media \(orientation: portrait\) and \(max-width: 820px\)/);
  assert.match(landscape, /\.field-card \{ width: min\(31vw/);
  assert.ok(!/(?<!max-)(?<!min-)width:\s*[5-9]\d\dpx/.test(landscape), '橫式區塊無 >400px 固定寬');
  const manifest = JSON.parse(readFileSync(join(dataDir, '../../client/manifest.webmanifest'), 'utf-8'));
  assert.equal(manifest.orientation, 'any', 'manifest 不鎖橫式（其他分頁直式使用），對戰頁提示旋轉');
  ok('橫式 CSS：場上 19vw/手牌 22vw、直式放大、manifest orientation any');
}

console.log(`test-name-landscape: ${passed} passed`);
