// 批次81：直式排行榜/段位、直式收集冊、引導卡可收合、
// 雙入口重置加兩段式確認。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import { nextGuidedCollapsed } from '../../client/js/guidedTutorial.js';
import {
  leaderboardRankPortraitAudit, collectionPortraitAudit,
  guidedCollapseAudit, nextResetConfirm,
  RESET_CONFIRM_WINDOW_MS, RESET_CONFIRM_LABEL,
} from '../../client/js/batch73Ux.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v110-improvements108');
assert.match(read('client/sw.js'), /bs-shell-v110/);
ok('版本號 v110-improvements108＋SW v83');
const css = read('client/css/style.css');
const portrait = [[390, 844], [360, 640], [540, 1171]];
const landscape = [[844, 390], [1440, 900]];
{
  // 直式排行榜/段位：六欄全保留免橫捲、上報全寬、賽季牆兩欄
  for (const [w, h] of portrait) {
    const a = leaderboardRankPortraitAudit({ width: w, height: h });
    assert.ok(a.noHorizontalOverflow && a.tappable, `${w}x${h}`);
    assert.equal(a.noteHiddenPortrait, false, '備註欄不隱藏');
    assert.ok(a.noteW >= 56 && a.submitBtnH >= 56 && a.settlementBtnH >= 48);
    assert.equal(a.seasonCols, 2); assert.equal(a.ladderCols, 3);
  }
  for (const [w, h] of landscape)
    assert.ok(leaderboardRankPortraitAudit({ width: w, height: h }).noHorizontalOverflow);
  assert.match(css, /\.leaderboard-table \{ table-layout: fixed/);
  assert.match(css, /\.leaderboard-self-tag \{ display: block/);
  assert.match(css, /#global-leaderboard-submit \{ width: 100%; min-height: 56px/);
  assert.match(css, /\.season-wall \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); \}/);
  assert.match(css, /\.season-settlement button \{ width: 100%; min-height: 48px/);
  ok('直式排行榜/段位（固定欄寬免橫捲/上報全寬/賽季牆兩欄）');
}
{
  // 直式收集冊：系列格 88、分享全寬、徽章兩欄、稱號下拉 16px/48
  for (const [w, h] of portrait) {
    const a = collectionPortraitAudit({ width: w, height: h });
    assert.ok(a.noHorizontalOverflow && a.tappable && a.iosNoZoom, `${w}x${h}`);
    assert.ok(a.setMinH >= 88 && a.shareBtnH >= 52 && a.selectH >= 48);
    assert.equal(a.badgeCols, 2); assert.equal(a.setCols, 2);
  }
  for (const [w, h] of landscape)
    assert.ok(collectionPortraitAudit({ width: w, height: h }).noHorizontalOverflow);
  assert.match(css, /\.collection-set \{ min-height: 88px/);
  assert.match(css, /\.collection-share-btn \{ width: 100%; min-height: 52px/);
  assert.match(css, /\.bs-badge-grid \{ display: grid; grid-template-columns: repeat\(2/);
  assert.match(css, /\.bs-title-select \{ width: 100%; min-height: 48px; font-size: 16px/);
  ok('直式收集冊（系列格/分享鈕/徽章兩欄/稱號下拉）');
}
{
  // 引導卡可收合：狀態機＋DOM 接線＋CSS
  assert.equal(nextGuidedCollapsed(false, 'toggle'), true);
  assert.equal(nextGuidedCollapsed(true, 'toggle'), false);
  for (const ev of ['advance', 'hint', 'done', 'skip'])
    assert.equal(nextGuidedCollapsed(true, ev), false, `${ev} 自動展開`);
  assert.equal(nextGuidedCollapsed(true, 'other'), true, '無關事件不展開');
  assert.equal(nextGuidedCollapsed(undefined, 'other'), false);
  for (const [w, h] of portrait) {
    const a = guidedCollapseAudit({ width: w, height: h });
    assert.ok(a.noHorizontalOverflow && a.tappable && a.autoExpandOnAdvance);
    assert.ok(a.collapsedH < a.expandedMaxH && a.boardFreedPx > 0);
    assert.ok(a.toggleBtnH >= 44);
  }
  const guided = read('client/js/guidedTutorial.js');
  assert.ok(guided.includes('guided-collapse-btn'));
  assert.ok(guided.includes("aria-expanded"));
  assert.ok(guided.includes('guided-tutorial-card--collapsed'));
  assert.ok(guided.includes('toggleCollapsed'));
  assert.match(css, /\.guided-collapse-btn \{ min-height: 44px/);
  assert.match(css, /\.guided-tutorial-card--collapsed \{ max-height: none/);
  ok('引導卡可收合（狀態機/自動展開/44 熱區）');
}
{
  // 重置加確認：第一下待確認、窗內再按才確認、逾時重新待確認
  const t0 = 1_000_000;
  const first = nextResetConfirm(null, t0);
  assert.deepEqual(first, { confirm: false, armedAt: t0 });
  const second = nextResetConfirm(first.armedAt, t0 + 1000);
  assert.deepEqual(second, { confirm: true, armedAt: null });
  const edge = nextResetConfirm(t0, t0 + RESET_CONFIRM_WINDOW_MS);
  assert.equal(edge.confirm, true, '窗邊界內確認');
  const late = nextResetConfirm(t0, t0 + RESET_CONFIRM_WINDOW_MS + 1);
  assert.deepEqual(late, { confirm: false, armedAt: t0 + RESET_CONFIRM_WINDOW_MS + 1 },
    '逾時不確認、重新待確認');
  assert.equal(nextResetConfirm(0, t0).confirm, false);
  assert.equal(nextResetConfirm('bogus', t0).confirm, false);
  assert.ok(RESET_CONFIRM_LABEL.includes('再按一次'));
  const app = read('client/js/app.js');
  const play = read('client/js/playUI.js');
  for (const src of [app, play]) {
    assert.ok(src.includes('nextResetConfirm('), '兩段確認接線');
    assert.ok(src.includes('RESET_CONFIRM_LABEL'));
    assert.ok(src.includes('尚未重置'), '待確認狀態文案');
    assert.ok(src.includes('resetQuickEntrySettings(localStorage)'),
      '確認後才真的清');
  }
  ok('重置加確認（兩段式/5 秒窗/首頁與對戰頁共用）');
}
console.log(`test-improvements81-ui: ${n} groups passed`);
