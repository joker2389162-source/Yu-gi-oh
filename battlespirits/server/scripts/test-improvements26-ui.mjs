// 批次26：UI 點擊攔截總檢＋觸控熱區稽核＋錯誤回報診斷＋斷線/異常自救。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  auditPointerEvents, auditTouchTargets, buildDiagnosticReport,
  pendingSummary, recoveryHint, stuckHint, POINTER_NONE_DECORATIVE,
  BATTLE_TOUCH_TARGETS,
} from '../../client/js/diagnostics.js';
import { APP_VERSION } from '../../client/js/pwa.js';

let passed = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); passed++; };
const eq = (a, b, msg) => { assert.equal(a, b, msg); passed++; };

const css = readFileSync(new URL('../../client/css/style.css', import.meta.url), 'utf8');
const playUi = readFileSync(new URL('../../client/js/playUI.js', import.meta.url), 'utf8');
const appJs = readFileSync(new URL('../../client/js/app.js', import.meta.url), 'utf8');
const indexHtml = readFileSync(new URL('../../client/index.html', import.meta.url), 'utf8');
const sw = readFileSync(new URL('../../client/sw.js', import.meta.url), 'utf8');

// --- 1. pointer-events 全站稽核（防結束回合 bug 再犯）---
const pointerViolations = auditPointerEvents(css);
eq(pointerViolations.length, 0,
  `所有 pointer-events:none 容器都有子互動恢復 auto 或裝飾白名單（違規：${JSON.stringify(pointerViolations)}）`);
ok(POINTER_NONE_DECORATIVE.length >= 4, '裝飾層白名單有登記');
// 稽核本身要抓得到假違規（不是永遠回空）
eq(auditPointerEvents('.x { pointer-events: none; }').length, 1, '稽核抓得到未處理的 none 容器');
eq(auditPointerEvents('.x { pointer-events: none; } .x button { pointer-events: auto; }').length, 0,
  '子按鈕恢復 auto 即合格');
eq(auditPointerEvents('.bf-emblem { pointer-events: none; }').length, 0, '白名單裝飾層合格');
eq(auditPointerEvents('@media (max-width: 700px) { .y { pointer-events: none; } }').length, 1,
  '媒體查詢內的 none 也稽核');
// 安全網規則存在：topstack/topcenter/dialogs/hand 內互動元素一律 auto
for (const sel of ['.bf-topstack button', '.bf-topcenter button', '.bf-dialogs button', '.bf-hand button']) {
  ok(css.includes(sel), `安全網含 ${sel}`);
}

ok(/\.pwa-banner-btn \{ top: auto; \}/.test(css),
  'PWA 更新按鈕不被拉成全螢幕高蓋住戰場（稽核發現）');
ok(/\.conn-banner, \.sr-only \{ pointer-events: none; \}/.test(css),
  '唯讀橫幅不擋點擊');

// --- 2. 觸控熱區 44px 稽核 ---
const touchViolations = auditTouchTargets(css);
eq(touchViolations.length, 0,
  `戰場關鍵按鈕熱區 ≥44px（違規：${JSON.stringify(touchViolations)}）`);
ok(BATTLE_TOUCH_TARGETS.includes('.bf-next'), '稽核含結束回合鈕');
eq(auditTouchTargets('.bf-next { min-height: 30px; }', { targets: ['.bf-next'] }).length, 1,
  '稽核抓得到小熱區');
eq(auditTouchTargets('.bf-next { min-height: 30px; } .bf-next { min-height: 56px; }',
  { targets: ['.bf-next'] }).length, 0, '後宣告覆寫放大即合格');

// --- 3. 診斷報告 ---
const report = buildDiagnosticReport({
  version: APP_VERSION, mode: 'online', step: 'main', turnNumber: 7,
  isMyTurn: true, pending: '攻擊結算中（Flash 階段 preBlock）',
  canAdvance: false, hint: '⚔️ 攻擊結算中', connStatus: 'reconnecting',
  online: true, viewport: { width: 844, height: 390 }, standalone: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)',
  lastError: 'boom @ playUI.js:123', now: '2026-12-23T12:00:00Z',
});
for (const frag of [APP_VERSION, 'online', 'main', '第 7 回合', '我的回合', '攻擊結算中',
  '結束回合鈕：停用', 'reconnecting', '844×390', '已安裝版', 'iPhone', 'boom']) {
  ok(report.includes(frag), `診斷報告含 ${frag}`);
}
ok(!/token|password|同步碼|好友碼/i.test(report), '診斷報告不含憑證字眼');
eq(buildDiagnosticReport({}).includes('未知'), true, '空診斷有未知占位不爆');
eq(pendingSummary({ winner: null, pendingAttack: { flashPhase: 'block' }, pendingEffectChoice: {} }),
  '攻擊結算中（Flash 階段 block）、等待選效果目標', '待處理摘要');
eq(pendingSummary(null), '', '無狀態摘要為空');

// --- 4. 卡住自救判定 ---
ok(stuckHint({ spectator: true }).includes('唯讀'), '觀戰自救');
ok(stuckHint({ winner: 0 }).includes('已結束'), '結束自救');
ok(stuckHint({ connStatus: 'failed', mode: 'online' }).includes('回到上一場'), '斷線自救');
ok(stuckHint({ pendingEffectMine: true }).includes('選效果目標'), '選目標自救');
ok(stuckHint({ isBlockDecision: true }).includes('攔截'), '攔截自救');
ok(stuckHint({ isFlashPriority: true }).includes('Flash'), 'Flash 自救');
ok(stuckHint({ pendingAttack: {}, isMyTurn: true }).includes('正常'), '攻擊結算中說明正常');
ok(stuckHint({ isMyTurn: false, mode: 'pve' }).includes('電腦'), '對手回合說明');
ok(stuckHint({ isMyTurn: true, canAdvance: true }).includes('複製診斷資訊'), '可用卻按不動引導回報');
ok(!stuckHint({ mode: 'pve', isMyTurn: true, canAdvance: true }).includes('重新整理'),
  '本機對局不建議重新整理（會遺失對局）');

// --- 5. 斷線/離線自救 ---
eq(recoveryHint({ online: true, connStatus: null }), null, '正常連線無提示');
ok(recoveryHint({ online: false, inBattle: true, mode: 'online' }).text.includes('自動重連'),
  '離線線上對局自救');
ok(recoveryHint({ online: false }).text.includes('單機'), '離線一般自救');
ok(recoveryHint({ connStatus: 'failed', hasOnlineSession: true }).text.includes('回到上一場連線對局'),
  '重連失敗自救步驟');
ok(recoveryHint({ connStatus: 'failed' }).text.includes('休眠'), '連線失敗提免費方案喚醒');
ok(recoveryHint({ connStatus: 'reconnecting' }).text.includes('不要關閉'), '重連中勿關頁');
ok(recoveryHint({ connStatus: 'opponent-disconnected' }).text.includes('不用做任何事'), '對手斷線安撫');

// --- 6. 接線存在 ---
ok(playUi.includes('id="copy-diagnostics-btn"'), '戰場選單有複製診斷鈕');
ok(playUi.includes("root.querySelector('#copy-diagnostics-btn')"), '診斷鈕接線');
ok(playUi.includes('bf-menu-hint'), '選單顯示卡住自救小字');
ok(playUi.includes('recoveryHint({'), '盤面自救橫幅接線');
ok(indexHtml.includes('id="report-issue-btn"'), '頂欄回報問題鈕');
ok(indexHtml.includes('id="offline-banner"'), '離線橫幅容器');
ok(appJs.includes("addEventListener('offline'"), '離線事件監聽');
ok(appJs.includes('unhandledrejection'), '全域錯誤捕捉');
ok(appJs.includes('recordError') && appJs.includes('formatErrorLog'), '最後錯誤紀錄（批次47 環形緩衝）');
ok(sw.includes("'./js/diagnostics.js'"), 'SW 預快取 diagnostics.js');

// --- 版本 ---
eq(APP_VERSION, 'v111-improvements109', '版本號 v29');
ok(/bs-shell-v111/.test(sw), 'SW v29');

console.log(`\ntest-improvements26: ${passed} 項通過`);
