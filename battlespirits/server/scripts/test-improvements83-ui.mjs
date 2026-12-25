// 批次83：直式同步/雲端存檔、直式推播/提醒、
// 回放分享代碼一鍵複製回饋、錦標賽賽程直式捲動定位。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import {
  syncPortraitAudit, pushPortraitAudit, replayCopyFeedback,
  REPLAY_COPY_IDLE_LABEL, REPLAY_COPY_FEEDBACK_MS,
  tournamentFocusRound, tournamentFocusKey, tournamentScrollAudit,
  corePipPlan, reservePipPlan, battlefieldCoreVisualAudit,
} from '../../client/js/batch73Ux.js';
import { onlineBracketHtml } from '../../client/js/tournament.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v108-improvements106');
assert.match(read('client/sw.js'), /bs-shell-v108/);
ok('版本號 v108-improvements106＋SW v85');
const css = read('client/css/style.css');
const portrait = [[390, 844], [360, 640], [540, 1171], [320, 640]];
const landscape = [[844, 390], [1440, 900]];
{
  // 直式同步/雲端存檔：輸入 52/16、上下傳兩等分 52、勾選列 48
  for (const [w, h] of portrait) {
    const a = syncPortraitAudit({ width: w, height: h });
    assert.ok(a.noHorizontalOverflow && a.tappable && a.iosNoZoom, `${w}x${h}`);
    assert.ok(a.inputH >= 52 && a.actionBtnH >= 52 && a.checkRowH >= 48);
    assert.ok(a.checkboxPx >= 24 && a.warnFontPx >= 13 && a.wraps);
  }
  for (const [w, h] of landscape)
    assert.ok(syncPortraitAudit({ width: w, height: h }).noHorizontalOverflow);
  assert.match(css, /\.deck-sync input\[type="password"\], \.deck-sync input\[type="text"\] \{\s*\n?\s*width: 100%; min-height: 52px; font-size: 16px/);
  assert.match(css, /\.deck-sync-row button \{ flex: 1 1 42%; min-height: 52px;/);
  assert.match(css, /\.deck-sync-check \{ flex: 1 1 42%; min-height: 48px;/);
  assert.match(css, /\.deck-sync-check input \{ width: 24px; height: 24px;/);
  const deck = read('client/js/deckUI.js');
  const stats = read('client/js/statsUI.js');
  for (const id of ['deck-sync-code', 'deck-sync-upload-btn', 'deck-sync-download-btn'])
    assert.ok(deck.includes(id), `牌組同步 ${id}`);
  for (const id of ['account-sync-code', 'account-sync-upload', 'account-sync-download'])
    assert.ok(stats.includes(id), `帳號同步 ${id}`);
  ok('直式同步/雲端存檔（牌組＋帳號共用規格）');
}
{
  // 直式推播/提醒：勾選整列 48、時間全寬 52/16、測試鈕全寬 52
  for (const [w, h] of portrait) {
    const a = pushPortraitAudit({ width: w, height: h });
    assert.ok(a.noHorizontalOverflow && a.tappable && a.iosNoZoom, `${w}x${h}`);
    assert.ok(a.checkRowH >= 48 && a.checkboxPx >= 24);
    assert.ok(a.timeH >= 52 && a.testBtnH >= 52 && a.statusFullRow && a.wraps);
  }
  for (const [w, h] of landscape)
    assert.ok(pushPortraitAudit({ width: w, height: h }).noHorizontalOverflow);
  assert.match(css, /\.push-row input\[type="time"\] \{ flex: 1 1 100%; width: 100%;\s*\n?\s*min-height: 52px; font-size: 16px;/);
  assert.match(css, /\.push-row button \{ flex: 1 1 100%; width: 100%; min-height: 52px; \}/);
  assert.match(css, /\.push-row label \{ flex: 1 1 100%; min-height: 48px;/);
  const push = read('client/js/pushNotify.js');
  assert.ok(push.includes('daily-row push-row'), '推播列掛 push-row');
  assert.ok(push.includes('id="push-status" role="status" aria-live="polite"'),
    '推播狀態 aria-live 播報');
  for (const id of ['push-on', 'push-time', 'push-test-btn'])
    assert.ok(push.includes(id), `推播 ${id}`);
  ok('直式推播/提醒設定（勾選/時間/測試鈕/狀態播報）');
}
{
  // 回放複製回饋：五狀態文案、成功帶字數、還原時間、接線
  assert.equal(replayCopyFeedback('idle').label, REPLAY_COPY_IDLE_LABEL);
  assert.equal(replayCopyFeedback('bogus').label, REPLAY_COPY_IDLE_LABEL);
  const copying = replayCopyFeedback('copying');
  assert.equal(copying.disabled, true, '複製中鎖定防連按');
  const copied = replayCopyFeedback('copied', 1234);
  assert.ok(copied.label.includes('已複製') && copied.label.includes('1234'));
  assert.ok(copied.announce.includes('1234'));
  assert.ok(replayCopyFeedback('manual', 99).label.includes('整串複製'));
  assert.ok(replayCopyFeedback('failed').label.includes('再按一次'));
  assert.ok(REPLAY_COPY_FEEDBACK_MS >= 2000 && REPLAY_COPY_FEEDBACK_MS <= 6000);
  const stats = read('client/js/statsUI.js');
  assert.ok(stats.includes("showFeedback('copied', code.length)"));
  assert.ok(stats.includes("showFeedback('manual', code.length)"));
  assert.ok(stats.includes("showFeedback('failed')"));
  assert.ok(stats.includes('btn.isConnected'), '重繪後不動新節點');
  assert.ok(stats.includes('id="replay-export-code" type="button" class="replay-btn replay-btn--small" aria-live="polite"'),
    '複製鈕 aria-live');
  assert.match(css, /\.replay-copy--done \{ outline: 2px solid/);
  ok('回放分享代碼一鍵複製回饋（五狀態/還原/播報）');
}
{
  // 賽程定位：焦點輪次判定、focusKey、定位鈕與高亮接線
  const m = (round, aId, bId, winnerId = null) => ({ round, aId, bId, winnerId });
  assert.equal(tournamentFocusRound([], 'you'), -1, '無賽程');
  assert.equal(tournamentFocusRound(null), -1);
  assert.equal(tournamentFocusRound([m(0, 'you', 'a'), m(0, 'b', 'c')], 'you'), 0);
  assert.equal(tournamentFocusRound(
    [m(0, 'you', 'a', 'you'), m(0, 'b', 'c'), m(1, 'you', 'b')], 'you'), 1,
    '我已晉級→焦點在我下一輪（不是別人未打完的八強）');
  assert.equal(tournamentFocusRound(
    [m(0, 'you', 'a', 'a'), m(1, 'a', 'b')], 'you'), 1, '被淘汰→第一個未打完輪');
  assert.equal(tournamentFocusRound(
    [m(0, 'a', 'b', 'a'), m(2, 'a', 'c', 'a')], 'you'), 2, '全打完→最後一輪');
  assert.equal(tournamentFocusKey([m(1, 'you', 'b')], 'you', 'running'), 'running:1');
  assert.equal(tournamentFocusKey([], 'you', 'lobby'), '');
  for (const [w, h] of [...portrait, ...landscape]) {
    const a = tournamentScrollAudit({ width: w, height: h });
    assert.ok(a.noHorizontalOverflow && a.focusHighlight, `${w}x${h}`);
    assert.ok(a.locateBtnH >= 48 && a.scrollMarginTop >= 48);
    assert.equal(a.autoScrollOnRoundChangeOnly, true);
  }
  // 線上賽程 HTML：焦點輪高亮＋目前輪次標示＋data 屬性
  const snap = {
    status: 'running', roundName: '四強',
    entrants: [{ id: 'you', name: '我' }, { id: 'a', name: '甲' },
      { id: 'b', name: '乙' }, { id: 'c', name: '丙' }],
    matches: [m(0, 'you', 'a', 'you'), m(0, 'b', 'c', 'b'), m(1, 'you', 'b')],
  };
  const html = onlineBracketHtml(snap, 'you');
  assert.ok(html.includes('tourn-round--focus" data-tourn-round="1"'), '四強為焦點');
  assert.ok(html.includes('📍目前輪次'));
  assert.ok(!html.includes('tourn-round--focus" data-tourn-round="0"'));
  const tourn = read('client/js/tournament.js');
  assert.ok(tourn.includes('id="otourn-locate"'), '線上定位鈕');
  assert.ok(tourn.includes('key !== lastFocusKey'), '只在焦點改變時自動捲');
  const play = read('client/js/playUI.js');
  assert.ok(play.includes('id="tourn-locate-btn"'), '本地定位鈕');
  assert.ok(play.includes("tournamentFocusRound(t.matches, 'you')"));
  assert.match(css, /\.tourn-round \{ scroll-margin-top: 72px; \}/);
  assert.match(css, /\.tourn-locate-btn \{ width: 100%; min-height: 48px;/);
  ok('錦標賽賽程直式捲動定位（焦點輪/定位鈕/不亂拉畫面）');
}
{
  // P0 晶核逐顆：魂核紅色大顆排第一、一般藍寶石、溢出 +n
  assert.deepEqual(corePipPlan({ cores: 0 }).pips, []);
  assert.deepEqual(corePipPlan({ cores: 3 }).pips, ['core', 'core', 'core']);
  const withSoul = corePipPlan({ cores: 3, soulCore: true });
  assert.deepEqual(withSoul.pips, ['soul', 'core', 'core']);
  assert.equal(withSoul.normal, 2);
  assert.ok(withSoul.label.includes('紅色大顆是魂核心'));
  const many = corePipPlan({ cores: 14, soulCore: true });
  assert.equal(many.pips.length, 10);
  assert.equal(many.overflow, 4);
  assert.equal(corePipPlan({ cores: 1, soulCore: true }).pips[0], 'soul');
  assert.deepEqual(reservePipPlan({ reserve: 4, soulInReserve: true }).pips,
    ['soul', 'core', 'core', 'core'], '開局儲備 3＋魂1 逐顆');
  assert.deepEqual(reservePipPlan({ reserve: 3, soulInReserve: false }).pips,
    ['core', 'core', 'core']);
  for (const [w, h] of [...portrait, ...landscape]) {
    const a = battlefieldCoreVisualAudit({ width: w, height: h });
    assert.ok(a.pipsPerCore && a.soulDistinct && a.numbersKept, `${w}x${h}`);
    assert.ok(a.distinguishable && a.selectableHighlight && a.turnCapsule);
    assert.equal(a.exhaustedRotateDeg, 90);
    assert.ok(a.fieldSoulPipPx > a.fieldPipPx && a.fieldPipPx >= 11);
  }
  assert.match(css, /\.core-pip--soul \{\s*\n?\s*width: 19px; height: 19px;/);
  assert.match(css, /\.fc-core-pips \.core-pip \{ width: 11px; height: 11px; \}/);
  assert.match(css, /\.fc-core-pips--selectable \.core-pip \{ animation: core-pip-pulse/);
  assert.match(css, /\.core-pip--picked \{ outline: 2px solid #ffc107;/);
  const play = read('client/js/playUI.js');
  assert.ok(play.includes('corePipPlan({ cores: (c.cores || []).length, soulCore: !!c.soulCore })'),
    '場上卡逐顆');
  assert.ok(play.includes('reservePipPlan({ reserve: p.reserve'), '儲備逐顆');
  assert.ok(play.includes('pay-source-pips'), '付費面板逐顆高亮');
  assert.ok(play.includes('🔴魂放這'), '魂核文案改紅色標示');
  ok('P0 晶核逐顆可辨（藍寶石/紅魂核/高亮/直式縮小）');
}
console.log(`test-improvements83-ui: ${n} groups passed`);
