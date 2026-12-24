// 批次29（UI/伺服器）：效果選擇面板 kind 分支（target/search/optional/
// chooseEffect）、resolve-optional net action、pointer-events/44px、
// Flash-only 魔法主要步驟官方查證結論。
//
// Flash 查證結論 (a)：官方允許主要步驟使用 Flash 效果魔法，UI 不停用。
// 依據（2026-12-24 查證）：
// - 官方ルールマニュアル［エターナル］「マジックの使用」：
//   「メインステップには、マジックカードの効果のうち、『メイン』か
//   『フラッシュ』いずれかの効果を発揮させることができます」
//   https://www.battlespirits.com/rule/official-rule-manual-eternal/page06.html
// - 官方スタンダード総合ルール Ver.1.1（2026/11/27）9-1-7-1-2：
//   「[フラッシュ]の宣言型効果は、メインステップで発揮の宣言をしたときと、
//   フラッシュタイミングに発揮の宣言をしたときに効果を発揮できます」；
//   9-1-7-1-3 兩者皆有時主要步驟擇一發揮。
//   https://www.battlespirits.com/pdf/comprehensive-rules-standard.pdf
// - 官方ルールマニュアル［スタンダード］：フラッシュ効果はメインステップ
//   でも使える／フラッシュタイミングにはメイン効果は使用できない。
//   https://www.battlespirits.com/rule/official-rule-manual-standard/page04.html
//   https://www.battlespirits.com/rule/official-rule-manual-standard/page08.html
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  effectChoiceKind, isFlashOnlyMagic, handCardStatus, actionPrompt,
  boardViewFlags, shouldAutoAdvance,
} from '../../client/js/boardUx.js';
import { decisionOwner, handoffState } from '../../client/js/passPlay.js';
import { auditPointerEvents, auditTouchTargets } from '../../client/js/diagnostics.js';

let passed = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); passed++; console.log('ok -', msg); };
const eq = (a, b, msg) => { assert.equal(a, b, msg); passed++; console.log('ok -', msg); };

const playUi = readFileSync(new URL('../../client/js/playUI.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../../client/css/style.css', import.meta.url), 'utf8');
const server = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');

// --- 1. kind 正規化（舊狀態無 kind = target）---
eq(effectChoiceKind(null), 'target', '無 pending 視為 target');
eq(effectChoiceKind({}), 'target', '舊狀態無 kind 視為 target');
eq(effectChoiceKind({ kind: 'search' }), 'search', 'search kind');
eq(effectChoiceKind({ kind: 'optional' }), 'optional', 'optional kind');
eq(effectChoiceKind({ kind: 'chooseEffect' }), 'chooseEffect', 'chooseEffect kind');
eq(effectChoiceKind({ kind: 'bogus' }), 'target', '未知 kind 退回 target');

// --- 2. actionPrompt 依 kind 指示 ---
const promptBase = { winner: null, viewer: 0, step: 'main', isMyTurn: true, turnNumber: 3 };
ok(/點一個目標/.test(actionPrompt({ ...promptBase, pendingEffectChoiceMine: true })),
  'target（無 kind）提示維持「點一個目標」');
ok(/開啟的卡片/.test(actionPrompt({
  ...promptBase, pendingEffectChoiceMine: true,
  pendingEffectChoice: { kind: 'search', playerIdx: 0 },
})), 'search 提示選卡');
ok(/發動/.test(actionPrompt({
  ...promptBase, pendingEffectChoiceMine: true,
  pendingEffectChoice: { kind: 'optional', playerIdx: 0 },
})), 'optional 提示發動/不發動');
ok(/點一個選項/.test(actionPrompt({
  ...promptBase, pendingEffectChoiceMine: true,
  pendingEffectChoice: { kind: 'chooseEffect', playerIdx: 0 },
})), 'chooseEffect 提示選項');
ok(/等對手完成效果選擇/.test(actionPrompt({
  ...promptBase, pendingEffectChoice: { kind: 'search', playerIdx: 1 },
})), '非選擇者提示等待（不洩漏候選）');

// --- 3. 任一 kind 都擋推進/自動步驟（AI 驅動與交接相容的純邏輯面）---
for (const kind of ['target', 'search', 'optional', 'chooseEffect']) {
  const pending = { kind, playerIdx: 1 };
  eq(boardViewFlags({
    viewer: 0, activePlayerIndex: 0, step: 'main', pendingEffectChoice: pending, winner: null,
  }).canAdvance, false, `${kind} 等待中不能推進步驟`);
  eq(shouldAutoAdvance({
    step: 'core', isMyTurn: true, pendingEffectChoice: pending, winner: null,
  }), false, `${kind} 等待中不自動步驟`);
  // pass-and-play：決策權在選擇者，換人需交接遮罩（search 卡面不外洩）
  eq(decisionOwner({ winner: null, activePlayerIndex: 0, pendingEffectChoice: pending }), 1,
    `${kind} 決策權=選擇者`);
  eq(handoffState({ winner: null, activePlayerIndex: 0, pendingEffectChoice: pending }, 0).needsHandoff,
    true, `${kind} 換人需交接`);
  eq(handoffState({ winner: null, activePlayerIndex: 0, pendingEffectChoice: pending }, 1).needsHandoff,
    false, `${kind} 選擇者持有裝置不交接`);
}

// --- 4. playUI 面板 kind 分支渲染（靜態斷言，比照既有 UI 測試寫法）---
for (const needle of [
  "effectChoiceKind(pending)",
  "kind === 'optional'", "kind === 'search'", "kind === 'chooseEffect'",
  'effect-choice-box--optional', 'effect-choice-box--search', 'effect-choice-box--choose',
  'effect-search-grid', 'effect-search-card', 'effect-search-name',
  '還需選 ${remaining} 個', '就這樣（不再選）',
  '的效果嗎？', 'id="optional-accept-btn"', 'id="optional-decline-btn"',
  '>發動</button>', '>不發動</button>',
  'effect-option-btn', 'pending.options', 'c.label',
  'cardArtHtml(card, { small: true })', // search 卡圖格子
  'card?.nameZh', // search 中文名優先
]) {
  ok(playUi.includes(needle), `playUI 面板含 ${needle}`);
}
// 非選擇者/觀戰者遮蔽：waiting 或非本人或 spectator 只顯示等待、不渲染候選
ok(playUi.includes('!ctx.spectator && !pending.waiting && pending.playerIdx === ctx.viewer'),
  '面板 mine 判定含觀戰者與 waiting 遮蔽');
ok(playUi.indexOf('對手正在處理') < playUi.indexOf('effect-search-grid'),
  '等待遮蔽分支在 search 候選渲染之前（先擋後畫）');
ok(playUi.includes('role="dialog" aria-label="牌庫搜尋選卡"'), 'search 面板 dialog 語意');
ok(playUi.includes('role="dialog" aria-label="可選效果確認"'), 'optional 面板 dialog 語意');

// --- 5. 本機/線上回呼接線 ---
for (const needle of [
  'g.chooseEffectTarget(ownerIdx, targetKey)',
  'g.skipEffectChoice(ownerIdx)',
  'g.resolveOptionalChoice(ownerIdx, !!accept)',
  "net.action('choose-effect', { targetKey })",
  "net.action('skip-effect')",
  "net.action('resolve-optional', { accept: !!accept })",
  "root.querySelector('#optional-accept-btn')",
  "root.querySelector('#optional-decline-btn')",
  'cb.onResolveOptional?.(true)', 'cb.onResolveOptional?.(false)',
  'continueAfterEffectChoice()',
]) {
  ok(playUi.includes(needle), `playUI 接線含 ${needle}`);
}
// AI 驅動：pendingEffectChoice 存在時不驅動 AI（runAiUntilBlocked 守衛）
ok(/if \(g\.pendingEffectChoice\) return false; \/\/ 等待人類效果選擇/.test(playUi),
  'runAiUntilBlocked 在效果選擇等待中不驅動 AI');
ok(playUi.includes('if (lm.mode === \'pve\' && !g.pendingEffectChoice) driveAiFlash()'),
  'Flash 驅動同樣避開效果選擇等待');

// --- 6. server resolve-optional 權威驗證 ---
for (const needle of [
  "'resolve-optional': (game, idx, payload) => game.resolveOptionalChoice(idx, payload.accept)",
  "['choose-effect', 'skip-effect', 'resolve-optional']",
  "kind === 'optional' && name !== 'resolve-optional'",
  "kind !== 'optional' && name === 'resolve-optional'",
  "typeof payload.accept !== 'boolean'",
  'game.pendingEffectChoice.playerIdx !== idx',
  "if (ws.spectatingRoomCode) throw new Error('觀戰者不能操作（唯讀觀戰）')",
]) {
  ok(server.includes(needle), `server 含 ${needle}`);
}
// action 入口：觀戰擋下在 handler 執行之前，且執行後廣播
ok(server.indexOf('觀戰者不能操作') < server.indexOf('handler(room.game, ws.playerIndex'),
  '觀戰者擋在 action handler 執行前');
ok(/handler\(room\.game, ws\.playerIndex, msg\.payload \|\| \{\}\);\s*\n\s*room\.broadcastState\(\);/.test(server),
  'action 執行後 broadcastState（resolve-optional 比照 choose-effect 廣播）');

// --- 7. pointer-events 與 44px 熱區 ---
eq(auditPointerEvents(css).length, 0, 'pointer-events 全站稽核無違規');
for (const needle of [
  '.effect-choice-box { pointer-events: auto; }',
  '.bf-dialogs .effect-choice-box button {',
  'pointer-events: auto; min-height: 48px; min-width: 44px;',
  '.effect-search-card {',
  '.effect-optional-btn { min-height: 48px; min-width: 44px;',
]) {
  ok(css.includes(needle), `CSS 含 ${needle}`);
}
eq(auditTouchTargets(css, {
  targets: ['.bf-dialogs .effect-choice-box button', '.effect-search-card',
    '.effect-optional-btn', '.effect-option-btn'],
}).length, 0, '效果面板按鈕熱區 ≥44px');

// --- 8. Flash-only 魔法主要步驟可用（官方結論 a，UI 不停用）---
const flashOnly = { type: 'magic', text: '[フラッシュ]相手のスピリット1体を破壊する。' };
const mainAndFlash = { type: 'magic', text: '[メイン]1枚引く。[フラッシュ]BP+1000する。' };
const mainOnly = { type: 'magic', text: '[メイン]1枚引く。' };
eq(isFlashOnlyMagic(flashOnly), true, 'Flash-only 魔法判定');
eq(isFlashOnlyMagic(mainAndFlash), false, 'Main+Flash 不是 Flash-only');
eq(isFlashOnlyMagic(mainOnly), false, 'Main-only 不是 Flash-only');
eq(isFlashOnlyMagic({ type: 'spirit', text: '[フラッシュ]効果' }), false, '非魔法不是 Flash-only 魔法');
// 主要步驟：Flash-only 可用（官方允許，不停用）
eq(handCardStatus(flashOnly, {
  isMyTurnMain: true, isFlashPriority: false, reserve: 3, costTotal: 2,
}).playable, true, 'Flash-only 魔法主要步驟可用（官方允許）');
// Flash 時機：Flash-only 可用；Main-only 不可用（官方：Flash 時機不可用 Main 效果）
eq(handCardStatus(flashOnly, {
  isMyTurnMain: false, isFlashPriority: true, reserve: 3, costTotal: 2,
}).playable, true, 'Flash-only 魔法 Flash 時機可用');
eq(handCardStatus(mainOnly, {
  isMyTurnMain: false, isFlashPriority: true, reserve: 3, costTotal: 2,
}).playable, false, 'Main-only 魔法 Flash 時機不可用');
// 非自己主要步驟且無 Flash 優先權：不可用
eq(handCardStatus(flashOnly, {
  isMyTurnMain: false, isFlashPriority: false, reserve: 3, costTotal: 2,
}).playable, false, '對手主要步驟不可用 Flash 魔法');

console.log(`\ntest-improvements29-ui: ${passed} 項通過`);
