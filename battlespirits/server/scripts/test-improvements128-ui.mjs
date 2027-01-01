// 批次128（2027-01-02 06:00 定時實測 v129 摩擦）
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const css = read('../../client/css/style.css');
const playUI = read('../../client/js/playUI.js');
const pixi = read('../../client/js/pixiField.js');
assert.match(read('../../client/js/pwa.js'), /v130-improvements128/);
assert.match(read('../../client/sw.js'), /bs-shell-v130/);

const { legitDecisionWait128, stuckHintGate128, battleToastPlan128,
  gameOverCleanupPlan128, GAME_OVER_CLEANUP_SELECTORS128,
  decisionPaceLabelPlan103, oppBlockersPlan109 } =
  await import('../../client/js/batch73Ux.js');
const { boardViewFlags } = await import('../../client/js/boardUx.js');
const { FLASH_SKIP_REST_LABEL } = await import('../../client/js/batch55Ux.js');

// 1) 疲勞黑底/選取框/晶片共同根因 stacking：pixi-on 時 DOM 場地
//    提到 canvas(z4) 之上、仍低於決策面板 topstack(z10)；
//    卡圖陰影（旋轉後轉到左側成黑條）疲勞時移除；名牌/徽章列
//    pixi-on 疲勞直接隱藏，槽全透明無框無影。
assert.match(css, /\.battlefield\.pixi-on \.bf-field\{z-index:5\}/);
assert.match(css, /\.pixi-field-canvas \{\s*position: absolute; inset: 0; z-index: 4;/);
assert.match(css, /\.bf-topstack \{\s*position: absolute;[^}]*z-index: 10;/);
assert.match(css, /\.battlefield \.field-card--exhausted \.bs-card-art \{ box-shadow: none; \}/);
assert.match(css, /pixi-on \.field-card--exhausted \.fc-name,\s*\.battlefield\.pixi-on \.field-card--exhausted \.fc-badges\{display:none\}/);
assert.match(css, /pixi-on \.field-card--exhausted\{\s*background:transparent;border-color:transparent;\s*outline:none;filter:none;opacity:1\}/);
assert.doesNotMatch(pixi, /sp\.tint/);
assert.match(pixi, /alpha: 0\.12/);
// 核心點落在足跡內（左緣內縮，不貼黑邊）
const { planPixiCards, pixiMarkLayout, exhaustedFootprint } =
  await import('../../client/js/pixiField.js');
const [plan] = planPixiCards([{ uid: 'a',
  inst: { uid: 'a', exhausted: true, cores: [1, 1], lv: 1, bp: 1000 },
  card: { id: 'BS01-001', nameZh: '測試' }, layoutW: 100, layoutH: 140,
  rect: { x: 0, y: 0, width: 100, height: 140 } }]);
const fp = exhaustedFootprint(plan);
const ml = pixiMarkLayout(plan);
assert.ok(ml.pipX - ml.soulR >= fp.left, '核心點在足跡內');
assert.ok(ml.pipX + ml.pipStep + ml.coreR <= fp.right, '核心點列不溢出足跡');
assert.ok(ml.lvX >= fp.left && ml.lvBottom <= fp.bottom, 'Lv 晶片在足跡內');

// 2) 疲勞選取框貼橫置足跡：combat 紅/藍框改 ::before 足跡框
//    （::after 保留角色 pill）、can-block-soon 虛線足跡框、
//    直式 outline 清掉；127 的 selectable/chosen 足跡框仍在。
assert.match(css, /field-card--combat-attacker,\.field-card--combat-blocker,\s*\.field-card--can-block-soon\)\{\s*outline:none;border-color:transparent\}/);
assert.match(css, /field-card--combat-attacker,\.field-card--combat-blocker\)::before\{\s*content:"";position:absolute;left:50%;top:50%;width:95%;height:48\.7%;[^}]*border:3px solid #ff5252/);
assert.match(css, /field-card--combat-blocker::before\{\s*border-color:#40c4ff\}/);
assert.match(css, /field-card--can-block-soon:not\([\s\S]*?::after\{[\s\S]*?border:3px dashed/);
assert.match(css, /pixi-on \.field-card--exhausted:is\(\.field-card--selectable,[\s\S]*?::after\{\s*content:"";position:absolute;left:50%;top:50%;width:95%;height:48\.7%/);
// combat 角色 pill 仍走 ::after（不被足跡框吃掉）
assert.match(css, /\.field-card--combat-attacker::after, \.field-card--combat-blocker::after \{\s*content: attr\(data-combat-role\)/);

// 3) 核心晶片永遠可見可點、展開面板高於鄰卡但低於決策面板
assert.match(css, /\.field-card:has\(\.fc-core-controls--collapsed\)\{z-index:6\}/);
assert.match(css, /\.battlefield \.fc-core-controls--collapsed\{z-index:40\}/);
assert.match(css, /\.field-card:has\(\s*\.fc-core-controls:not\(\.fc-core-controls--collapsed\)\)\{z-index:30\}/);
assert.match(css, /\.fc-core-controls:not\(\.fc-core-controls--collapsed\)\{z-index:40\}/);

// 4) 原生 alert 改站內 toast：對局路徑（引擎錯誤/開局擋下/
//    彈幕/伺服器錯誤）不再 alert，toast 不擋操作、自動消失。
assert.doesNotMatch(playUI, /return alert\(friendlyError\(e\)\)/);
assert.match(playUI, /return showBattleToast\(friendlyError\(e\)\)/);
assert.match(playUI, /function showBattleToast\(text\)/);
assert.match(css, /\.bf-action-toast128\{[^}]*pointer-events:none/);
const toast = battleToastPlan128('儲備沒有一般核心可交換（可用「−」直接移回）');
assert.ok(toast.show && toast.className === 'bf-action-toast128');
assert.ok(toast.ttlMs >= 2600 && toast.ttlMs <= 6000);
assert.equal(battleToastPlan128('  ').show, false);
// confirm 類需要玩家選擇的未被動到（deckUI/friends 仍 confirm）
assert.match(read('../../client/js/deckUI.js'), /confirm\(/);

// 5) 看門狗誤報：自己合法決策等待永遠不提示；對手等待逾時才提示；
//    決策節奏標籤不再顯示「超過 1 分鐘」催促字樣。
assert.equal(legitDecisionWait128(
  { winner: null, pendingEffectChoice: { playerIdx: 0 } }, 0).kind,
  'effectChoice');
assert.equal(legitDecisionWait128(
  { winner: null, pendingEffectChoice: { playerIdx: 1 } }, 0).mine, false);
assert.equal(legitDecisionWait128({ winner: null, activePlayerIndex: 1,
  pendingAttack: { flashPhase: 'preBlock', flashPriority: 0 } }, 0).kind,
  'flash');
assert.equal(legitDecisionWait128({ winner: null, activePlayerIndex: 1,
  pendingAttack: { flashPhase: 'block', flashPriority: 1 } }, 0).kind,
  'block');
assert.equal(legitDecisionWait128(
  { winner: null, pendingBurstHint: { ownerIdx: 0 } }, 0).kind, 'burst');
assert.equal(legitDecisionWait128(
  { winner: 0, pendingEffectChoice: { playerIdx: 0 } }, 0).mine, false);
assert.equal(stuckHintGate128({ waiting: true, mineDecision: true,
  winner: null, elapsedMs: 999999, thresholdMs: 45000 }).show, false);
assert.equal(stuckHintGate128({ waiting: true, mineDecision: false,
  winner: null, elapsedMs: 999999, thresholdMs: 45000 }).show, true);
assert.equal(stuckHintGate128({ waiting: true, mineDecision: false,
  winner: null, elapsedMs: 1000, thresholdMs: 45000 }).show, false);
assert.equal(stuckHintGate128({ waiting: true, mineDecision: false,
  winner: 0, elapsedMs: 999999, thresholdMs: 45000 }).show, false);
assert.match(playUI, /legitDecisionWait128\(g, viewer/);
assert.match(playUI, /stuckHintGate128\(\{ waiting, mineDecision,/);
assert.doesNotMatch(decisionPaceLabelPlan103(
  { mine: true, elapsedMs: 90000 }).text, /超過 1 分鐘/);
assert.equal(decisionPaceLabelPlan103(
  { mine: true, elapsedMs: 90000 }).level, 'very-slow');

// 6) 殘留 UI 清理：結算後 boardViewFlags 不再生成攻擊/主要步驟
//    pill 與核心晶片（winner 閘門）；body 浮層與 combat 框清掉；
//    「不用 Flash」只剩決策面板主鈕一個（略過鈕改述去重）。
const over = boardViewFlags({ viewer: 0, activePlayerIndex: 0,
  step: 'attack', winner: 0 });
assert.equal(over.isMyAttackStep, false);
assert.equal(over.isMyTurnMain, false);
assert.equal(over.canMoveCore, false);
assert.equal(over.canAdvance, false);
const live = boardViewFlags({ viewer: 0, activePlayerIndex: 0,
  step: 'attack', winner: null });
assert.equal(live.isMyAttackStep, true);
assert.equal(oppBlockersPlan109(
  { isMyAttackStep: over.isMyAttackStep, blockerBps: [] }).show, false);
const cleanup = gameOverCleanupPlan128({ winner: 0 });
assert.ok(cleanup.over && cleanup.clearCombatClasses);
for (const sel of ['.combat-link-overlay', '.target-link-overlay',
  '.opp-effect-corner', '.flash-result-hold']) {
  assert.ok(GAME_OVER_CLEANUP_SELECTORS128.includes(sel), sel);
}
assert.equal(gameOverCleanupPlan128({ winner: null }).over, false);
assert.match(playUI, /gameOverCleanupPlan128\(\{ winner: curState\?\.winner \}\)/);
assert.doesNotMatch(FLASH_SKIP_REST_LABEL, /不用 Flash/);
assert.match(FLASH_SKIP_REST_LABEL, /自動略過/);

// 7) Life/Reserve 側邊欄不切邊：zone 不裁切、左 padding、
//    數字字級與標籤行高對齊（標籤仍 10px 小字可見）。
assert.match(css, /\.battlefield \.bf-zone\{padding:3px 8px 3px 10px;overflow:visible\}/);
assert.match(css, /\.bf-zone \.bf-label-en strong\{\s*font-size:18px/);
assert.match(css, /\.battlefield \.bf-zone \.bf-label-en\{font-size:10px/);

// 8) ☰ 改 CSS 三條線圖示，不依賴字型（無 tofu 方框）
assert.doesNotMatch(playUI, /id="bf-menu-btn"[^>]*>☰</);
assert.match(playUI, /class="bf-menu-icon" aria-hidden="true"><span><\/span><span><\/span><span><\/span>/);
assert.match(css, /\.bf-menu-icon\{display:flex;flex-direction:column;gap:5px;width:20px/);
assert.match(css, /\.bf-menu-icon span\{display:block;height:3px/);

// 9) 手牌 hover/聚焦/選取提到最上層，卡名列完整可讀
assert.match(css, /\.bf-fan \.hand-card:hover,\s*\.battlefield \.bf-fan \.hand-card:focus-visible,\s*\.battlefield \.bf-fan \.hand-card--selected\{z-index:30\}/);

console.log('test-improvements128-ui ok');
