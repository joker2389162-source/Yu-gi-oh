// 批次74：直式牌組編輯/卡表搜尋/故事教學/戰績成就畫面。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import { deckEditorPortraitAudit, cardsPortraitAudit, storyTutorialPortraitAudit, statsPortraitAudit, decisionButtonAudit } from '../../client/js/batch73Ux.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v114-improvements112');
assert.match(read('client/sw.js'), /bs-shell-v114/);
assert.ok(!read('client/sw.js').includes('batch74Ux'), '批次74稽核併入batch73Ux不增殼層模組');
ok('版本號 v114-improvements112＋SW v76');
const css = read('client/css/style.css');
const sizes = [[390, 844], [360, 640], [540, 1171]];
{
  for (const [w, h] of sizes) {
    const a = deckEditorPortraitAudit({ width: w, height: h });
    assert.ok(a.noHorizontalOverflow && a.rowBtn >= 44 && a.inputFontPx >= 16, `${w} 牌組編輯`);
  }
  assert.equal(deckEditorPortraitAudit(null).width, 390);
  for (const needle of ['.deck-actions { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }',
    '.deck-card-row button { width: 44px; height: 44px;']) assert.ok(css.includes(needle), needle);
  ok('直式牌組編輯（兩欄操作鈕、增減鈕44、輸入16px）');
}
{
  for (const [w, h] of sizes) {
    const a = cardsPortraitAudit({ width: w, height: h });
    assert.ok(a.noHorizontalOverflow && a.addBtnH >= 44 && a.searchSticky, `${w} 卡表`);
    if (w >= 360) assert.ok(a.cardNameReadable, `${w} 卡名可讀`);
  }
  for (const needle of ['.toolbar { position: sticky; top: 0;', '.bs-add-btn { width: 100%; min-height: 44px;'])
    assert.ok(css.includes(needle), needle);
  ok('直式卡表搜尋（sticky搜尋、3欄、加入鈕44）');
}
{
  for (const [w, h] of sizes) {
    const a = storyTutorialPortraitAudit({ width: w, height: h });
    assert.ok(a.stageBtnTappable && a.startBtnH >= 52 && a.tutNavSticky, `${w} 故事教學`);
    assert.ok(a.tutPanelMaxH <= h * 0.9, '教學底板不佔滿');
  }
  for (const needle of ['.story-stage-btn { flex: 1 1 18%;', '#story-start-btn { width: 100%; min-height: 56px;',
    '.tut-nav { position: sticky; bottom: 0;']) assert.ok(css.includes(needle), needle);
  ok('直式故事/教學（關卡鈕5顆一列、開始鈕全寬、導覽sticky）');
}
{
  for (const [w, h] of sizes) {
    const a = statsPortraitAudit({ width: w, height: h });
    assert.ok(a.noHorizontalOverflow && a.achCols === 2 && a.tableFirstColSticky, `${w} 戰績`);
    if (w >= 360) assert.ok(a.achievementReadable, `${w} 成就可讀`);
  }
  for (const needle of ['.achievements-grid { grid-template-columns: repeat(2, minmax(0, 1fr));',
    'position: sticky; left: 0; background: var(--panel);']) assert.ok(css.includes(needle), needle);
  ok('直式戰績/成就（成就2欄、表格首欄sticky）');
}
{
  for (const [w, h] of [...sizes, [844, 390], [1440, 900]]) {
    const a = decisionButtonAudit({ width: w, height: h });
    assert.ok(a.visibleWithoutScroll && a.stickyBottom && a.orderFirst, `${w}x${h} 決定鈕不需捲動可見`);
  }
  for (const needle of ['.battlefield .block-choice-btn--pass {\n  order: 1; position: sticky; bottom: 0;',
    '.battlefield #pass-flash-btn {\n  order: -1; position: sticky; bottom: 0;',
    '.battlefield--portrait .bf-dialogs:has(.combat-box)',
    '.battlefield .effect-log > div:not(:last-child) { display: none; }',
    'pointer-events: none;']) assert.ok(css.includes(needle), needle);
  ok('P0 決定按鈕常駐可見＋效果toast單行小膠囊不蓋精靈');
}
console.log(`test-improvements74-ui: ${n} groups passed`);
