// 批次73：flaky 測試根治（seeded rng）＋直式效果選擇/結算/線上畫面。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import { effectChoiceAudit, gameOverAudit, onlinePortraitAudit } from '../../client/js/batch73Ux.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v110-improvements108');
assert.match(read('client/sw.js'), /bs-shell-v110/);
assert.ok(read('client/sw.js').includes("'./js/batch73Ux.js'"), 'SW 預快取 batch73Ux');
ok('版本號 v110-improvements108＋SW v75');

// 1 flaky 根治：test53 鏡像對局注入 seeded rng，不再 Math.random
{
  const t53 = read('server/scripts/test-improvements53-ui.mjs');
  for (const needle of ['seededRng', 'rng: rngs[a]', '批次73 flaky 根治']) {
    assert.ok(t53.includes(needle), `flaky 修復 ${needle}`);
  }
  assert.ok(!t53.includes("const d = a === 0 ? d0 : d1;"), '不再傳字串難度走 Math.random');
  ok('flaky 根治（AI rng seeded 注入、門檻不放寬）');
}

// 2 直式效果選擇/指定目標面板不蓋場
{
  for (const [w, h] of [[390, 844], [360, 640], [540, 1171]]) {
    for (const c of [2, 6, 12]) {
      const a = effectChoiceAudit({ width: w, height: h, candidates: c });
      assert.ok(a.notCoveringBoard, `${w}x${h} 候選${c} 面板不蓋場中央`);
      assert.ok(a.boardVisiblePx >= h * 0.4, `${w}x${h} 下方場地可見`);
    }
  }
  assert.equal(effectChoiceAudit({ candidates: 6 }).cols, 2);
  assert.equal(effectChoiceAudit({ width: 320, candidates: 6 }).cols, 1);
  assert.ok(effectChoiceAudit({ candidates: 20 }).scrolls, '候選多面板內捲');
  assert.equal(effectChoiceAudit(null).candidates, 0);
  const css = read('client/css/style.css');
  for (const needle of ['.bf-dialogs:has(.effect-choice-box) { max-height: 34dvh; }',
    '.effect-choice-btn:not(.effect-search-card)',
    'width: calc(50% - 3px); min-height: 44px',
    '.effect-choice-box > p {\n    position: sticky;']) {
    assert.ok(css.includes(needle), `效果選擇 CSS ${needle}`);
  }
  ok('直式效果選擇面板（34dvh 封頂、兩欄候選、標題 sticky、不蓋場）');
}

// 3 直式結算畫面完整可見
{
  for (const [w, h] of [[390, 844], [360, 640], [540, 1171]]) {
    const a = gameOverAudit({ width: w, height: h, buttons: 4 });
    assert.ok(a.fitsWithoutScroll, `${w}x${h} 結算一屏看完不捲`);
    assert.ok(a.belowVisiblePx > 0, '結算下方仍看得到手牌區');
  }
  const css = read('client/css/style.css');
  for (const needle of ['.bf-dialogs:has(.game-over) { max-height: 62dvh; }',
    '.battlefield--portrait .game-over button {\n    width: 100%; min-height: 52px;']) {
    assert.ok(css.includes(needle), `結算 CSS ${needle}`);
  }
  ok('直式結算完整可見（62dvh 放寬、按鈕全寬 52px）');
}

// 4 直式線上房間/配對畫面
{
  for (const [w, h] of [[390, 844], [360, 640], [540, 1171]]) {
    const a = onlinePortraitAudit({ width: w, height: h });
    assert.ok(a.noHorizontalOverflow && a.actionsWithinTwoScreens, `${w}x${h} 線上區不溢出`);
    assert.ok(a.btnH >= 44 && a.inputFontPx >= 16, '熱區與輸入字級');
  }
  const css = read('client/css/style.css');
  for (const needle of ['.online-actions button { width: 100%; min-height: 48px;',
    '#ws-url, #online-nickname, #online-my-deck',
    '.queue-waiting button { width: 100%; min-height: 48px; }']) {
    assert.ok(css.includes(needle), `線上 CSS ${needle}`);
  }
  const ui = read('client/js/playUI.js');
  for (const needle of ['id="online-queue"', 'id="online-create"', 'id="online-join"', 'id="queue-waiting"']) {
    assert.ok(ui.includes(needle), `線上接線 ${needle}`);
  }
  ok('直式線上房間/配對（全寬 48px、輸入 16px 不放大）');
}

// 5 四版面幾何
{
  for (const [label, w, h] of [['手機直式', 390, 844], ['手機橫式', 844, 390], ['電腦', 1440, 900], ['電腦窄', 800, 1000]]) {
    const e = effectChoiceAudit({ width: w, height: h, candidates: 8 });
    assert.ok(e.panelW <= w && e.panelH <= e.panelMaxH, `${label} 效果面板不超寬/封頂`);
    const g = gameOverAudit({ width: w, height: h, buttons: 3 });
    assert.ok(g.panelMaxH <= h, `${label} 結算封頂在屏內`);
    const o = onlinePortraitAudit({ width: w, height: h });
    assert.ok(o.contentW <= w, `${label} 線上區不橫溢`);
  }
  ok('四版面幾何（直式/橫式/電腦/電腦窄）');
}
console.log(`test-improvements73-ui: ${n} groups passed`);
