// 批次82：直式錦標賽、直式回放、排行榜超窄螢幕、
// 引導卡收合狀態記憶。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import {
  GUIDED_COLLAPSED_KEY, loadGuidedCollapsed, saveGuidedCollapsed,
  nextGuidedCollapsed,
} from '../../client/js/guidedTutorial.js';
import {
  tournamentPortraitAudit, replayPortraitAudit, leaderboardNarrowAudit,
} from '../../client/js/batch73Ux.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v114-improvements112');
assert.match(read('client/sw.js'), /bs-shell-v114/);
ok('版本號 v114-improvements112＋SW v84');
const css = read('client/css/style.css');
const portrait = [[390, 844], [360, 640], [540, 1171]];
const landscape = [[844, 390], [1440, 900]];
{
  // 直式錦標賽：下拉全寬 16px/48、開賽全寬 56、賽程換行
  for (const [w, h] of portrait) {
    const a = tournamentPortraitAudit({ width: w, height: h });
    assert.ok(a.noHorizontalOverflow && a.tappable && a.iosNoZoom, `${w}x${h}`);
    assert.ok(a.startBtnH >= 56 && a.actionBtnH >= 48 && a.checkboxPx >= 24);
    assert.ok(a.matchRowWraps && a.enterBtnFullRow);
  }
  for (const [w, h] of landscape)
    assert.ok(tournamentPortraitAudit({ width: w, height: h }).noHorizontalOverflow);
  assert.match(css, /#tourn-deck, #otourn-deck \{[^}]*font-size: 16px/);
  assert.match(css, /#tourn-start-btn, #otourn-create, #otourn-start, #otourn-enter \{[^}]*min-height: 56px/);
  assert.match(css, /#otourn-code \{[^}]*width: auto !important/);
  assert.match(css, /\.tourn-match \{\s*\n?\s*padding: 8px 2px; line-height: 1\.5; overflow-wrap: anywhere/);
  const play = read('client/js/playUI.js');
  const tourn = read('client/js/tournament.js');
  for (const id of ['tourn-deck', 'tourn-start-btn', 'tourn-play-btn'])
    assert.ok(play.includes(id), `本地錦標賽 ${id}`);
  for (const id of ['otourn-deck', 'otourn-create', 'otourn-code', 'otourn-enter'])
    assert.ok(tourn.includes(id), `線上錦標賽 ${id}`);
  ok('直式錦標賽（本地＋線上房下拉/開賽/房號/賽程換行）');
}
{
  // 直式回放：頭部兩等分、卡兩欄（超窄一欄）、速度/滑桿整列
  for (const [w, h] of [...portrait, [320, 640], [280, 560]]) {
    const a = replayPortraitAudit({ width: w, height: h });
    assert.ok(a.noHorizontalOverflow && a.iosNoZoom, `${w}x${h}`);
    assert.ok(a.ctrlBtnH >= 48 && a.headBtnH >= 48 && a.sliderH >= 48);
    assert.ok(a.importBtnH >= 52 && a.textareaFontPx >= 16);
    assert.equal(a.cardCols, w <= 359 ? 1 : 2, `${w} 卡欄數`);
  }
  for (const [w, h] of landscape)
    assert.ok(replayPortraitAudit({ width: w, height: h }).noHorizontalOverflow);
  assert.match(css, /\.replay-head-actions \{ display: flex; width: 100%/);
  assert.match(css, /\.replay-speed select \{\s*\n?\s*flex: 1 1 auto; min-height: 48px; font-size: 16px/);
  assert.match(css, /\.replay-progress input\[type="range"\] \{\s*\n?\s*flex: 1 1 100%; min-height: 48px/);
  assert.match(css, /\.replay-share textarea \{ font-size: 16px; min-height: 88px/);
  assert.match(css, /\.replay-share button \{ width: 100%; min-height: 52px/);
  const stats = read('client/js/statsUI.js');
  for (const id of ['replay-export-code', 'replay-speed', 'replay-slider', 'replay-import-btn'])
    assert.ok(stats.includes(id), `回放 ${id}`);
  ok('直式回放（頭部/場上卡/控制/速度/滑桿/分享代碼）');
}
{
  // 排行榜超窄：320/280 不溢出、備註不隱藏、賽季牆一欄
  for (const [w, h] of [[320, 640], [280, 560], [359, 700]]) {
    const a = leaderboardNarrowAudit({ width: w, height: h });
    assert.ok(a.narrow && a.noHorizontalOverflow && a.tappable, `${w}x${h}`);
    assert.equal(a.noteHidden, false, '備註欄不隱藏');
    assert.ok(a.noteW >= 40, `${w} 備註寬 ${a.noteW}`);
    assert.equal(a.tableMinW, 0); assert.equal(a.seasonCols, 1);
    assert.equal(a.ladderCols, 2);
  }
  // 一般直式維持批次81 規格
  const normal = leaderboardNarrowAudit({ width: 390, height: 844 });
  assert.equal(normal.narrow, false);
  assert.equal(normal.seasonCols, 2);
  assert.ok(normal.noHorizontalOverflow);
  assert.match(css, /@media \(orientation: portrait\) and \(max-width: 359px\)/);
  assert.match(css, /\.leaderboard-table \{ min-width: 0; font-size: 12px/);
  assert.match(css, /\.season-wall \{ grid-template-columns: 1fr; \}/);
  ok('排行榜超窄螢幕（320/280 免溢出/備註保留/賽季牆一欄）');
}
{
  // 引導卡收合記憶：手動偏好存讀、損壞/隱私模式安全、
  // 自動展開不覆寫偏好（mount 只在手動切換時 save）
  const mem = new Map();
  const storage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
  };
  assert.equal(loadGuidedCollapsed(storage), false, '無記憶＝展開');
  assert.equal(saveGuidedCollapsed(storage, true), true);
  assert.equal(mem.get(GUIDED_COLLAPSED_KEY), '1');
  assert.equal(loadGuidedCollapsed(storage), true, '記住收合');
  assert.equal(saveGuidedCollapsed(storage, false), true);
  assert.equal(loadGuidedCollapsed(storage), false, '記住展開');
  mem.set(GUIDED_COLLAPSED_KEY, 'bogus');
  assert.equal(loadGuidedCollapsed(storage), false, '損壞值退回展開');
  const throwing = {
    getItem() { throw new Error('denied'); },
    setItem() { throw new Error('denied'); },
  };
  assert.equal(loadGuidedCollapsed(throwing), false, '隱私模式讀不崩');
  assert.equal(saveGuidedCollapsed(throwing, true), false, '隱私模式寫不崩');
  assert.equal(loadGuidedCollapsed(null), false);
  assert.equal(saveGuidedCollapsed(null, true), false);
  // 狀態機不變：自動展開事件仍展開（本場），偏好另存
  assert.equal(nextGuidedCollapsed(true, 'advance'), false);
  const guided = read('client/js/guidedTutorial.js');
  assert.ok(guided.includes('let collapsed = loadGuidedCollapsed(storage);'),
    'mount 初始讀偏好');
  assert.equal((guided.match(/saveGuidedCollapsed\(storage, collapsed\);/g) || []).length, 2,
    '只有手動切換兩處寫偏好（按鈕＋toggleCollapsed）');
  ok('引導卡收合狀態記憶（手動偏好/自動展開不覆寫/防損壞）');
}
console.log(`test-improvements82-ui: ${n} groups passed`);
