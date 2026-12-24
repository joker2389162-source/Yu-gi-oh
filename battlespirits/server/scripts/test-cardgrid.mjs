// 修復批次：搜尋卡片形式、戰場直式不重疊、SW 快取更新。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shouldShowRotateOverlay, isPortraitViewport } from '../../client/js/battlefield.js';
import { APP_VERSION, shouldAutoApplyUpdate } from '../../client/js/pwa.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (f) => readFileSync(join(root, f), 'utf-8');
let passed = 0;
const ok = (n) => { passed++; console.log('ok -', n); };

// 1. 搜尋格子完整卡面 CSS
{
  const css = read('client/css/style.css');
  assert.ok(css.includes('.bs-card--tile .bs-card-art'));
  assert.match(css, /\.bs-card--tile \.bs-card-art \{[^}]*aspect-ratio: 63\/88; object-fit: contain/);
  assert.ok(!/\.bs-card--tile \.bs-card-art \{[^}]*object-fit: cover/.test(css), '格子卡圖不可裁切');
  assert.ok(!/\.bs-card-art \{ height: (?:70|90)px/.test(css.replace('.bs-card-art { width: 100%; height: 90px;', '')), '手機格子不可固定高度裁圖');
  assert.match(css, /@media \(max-width: 400px\) \{[\s\S]*?\.bs-card-grid \{ grid-template-columns: repeat\(3, 1fr\)/);
  ok('搜尋格子：63/88 contain 完整卡面、手機 3 欄');
}

// 2. 格子內容：卡面為主、效果點卡放大、加入小按鈕
{
  const cv = read('client/js/cardView.js');
  assert.ok(cv.includes('bs-card--tile') && cv.includes('openCardZoom'));
  assert.ok(cv.includes('bs-card-cost--overlay'), '費用徽章疊卡角');
  const tile = cv.slice(cv.indexOf('export function renderCardCard'));
  assert.ok(!tile.includes('bs-card-text'), '效果文不在格子裡擠');
  assert.ok(tile.includes('＋ 加入卡組') && tile.includes('openCardZoom(card)'));
  ok('格子：中文名小字＋費用徽章＋點卡放大中文效果＋加入按鈕');
}

// 3. 直式判斷（含 visualViewport 尺寸）
{
  assert.equal(isPortraitViewport({ width: 393, height: 852 }), true);
  assert.equal(isPortraitViewport({ width: 852, height: 393 }), false);
  assert.equal(shouldShowRotateOverlay({ width: 393, height: 852 }), true);
  assert.equal(shouldShowRotateOverlay({ width: 393, height: 852, dismissed: true }), false);
  const play = read('client/js/playUI.js');
  assert.ok(play.includes('visualViewport') && play.includes('orientationchange'));
  assert.ok(play.includes('battlefield--portrait'), '直式戰場需專屬 class');
  assert.ok(play.includes('!ctx.mission'), '教學任務時不疊教學提示條');
  ok('直式判斷：visualViewport/orientationchange 重畫、portrait class、提示不疊任務');
}

// 4. 直式戰場 CSS 不重疊稽核
{
  const css = read('client/css/style.css');
  const _bs = css.indexOf('直式戰場'); const block = css.slice(_bs, css.indexOf('對戰動畫', _bs));
  for (const kw of ['@media (orientation: portrait)', // 批次37：移除 max-width 900px 限制，電腦直式窄窗也套用
    '.battlefield--portrait .bf-field', '.battlefield--portrait .bf-corner',
    '.battlefield--portrait .bf-hand', '.battlefield--portrait .bf-dialogs',
    '.battlefield--portrait .bf-mission', 'width: clamp(62px, 21vw, 96px)']) {
    assert.ok(block.includes(kw), `直式 CSS 缺 ${kw}`);
  }
  assert.ok(!/\.bf-fan \.hand-card \{[^}]*dvh/.test(block), '直式手牌不可用 dvh 撐爆');
  ok('直式戰場：四角/場地/手牌/對話/任務各自定位不互蓋');
}

// 5. SW 更新邏輯
{
  assert.equal(shouldAutoApplyUpdate({ inBattle: false, hasWaiting: true }), true);
  assert.equal(shouldAutoApplyUpdate({ inBattle: true, hasWaiting: true }), false);
  assert.equal(shouldAutoApplyUpdate({ inBattle: false, hasWaiting: false }), false);
  const pwa = read('client/js/pwa.js');
  assert.ok(pwa.includes('reg.update()') && pwa.includes('visibilitychange'));
  assert.ok(pwa.includes('有新版，點此更新'));
  assert.ok(APP_VERSION.length > 0);
  const sw = read('client/sw.js');
  assert.match(sw, /bs-shell-v\d+/);
  assert.ok(sw.includes('isCode') && sw.includes('return isCode ? network'));
  ok('SW：主動查更新、非對局自動套用、程式碼網路優先防版本混雜');
}

// 6. 版本號顯示
{
  assert.ok(read('client/index.html').includes('id="app-version"'));
  assert.ok(read('client/js/pwa.js').includes("getElementById('app-version')"));
  ok('頁面顯示版本號小字');
}

console.log(`\ntest-cardgrid: ${passed} passed`);
