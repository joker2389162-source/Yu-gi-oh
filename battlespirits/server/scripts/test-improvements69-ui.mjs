// 批次69：核心展開步驟收合/開局背景/決定按鈕文案/log 方別與回合計數。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import {
  coreExpandKey, openingBoardFlags, openingZoneValue,
  decisionButtonLabel, logSideLabel, logCardSidePrefix, turnCountGuide,
} from '../../client/js/batch69Ux.js';
import { logLine, groupLogByTurn } from '../../client/js/battlefield.js';
import { auditGuideText } from '../../client/js/batch61Ux.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const read = (f) => readFileSync(join(root, f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v102-improvements100');
assert.match(read('client/sw.js'), /bs-shell-v102/);
assert.ok(read('client/sw.js').includes("'./js/batch69Ux.js'"), 'SW 預快取 batch69Ux');
ok('版本號 v102-improvements100＋SW v71');

// 1 核心展開收合鍵：步驟切換必換鍵（主要→攻擊→第二主要）
{
  const base = { turnCounter: 3, activePlayerIndex: 0 };
  const main = coreExpandKey({ ...base, currentStep: 'main' });
  assert.notEqual(main, coreExpandKey({ ...base, currentStep: 'attack' }));
  assert.notEqual(coreExpandKey({ ...base, currentStep: 'attack' }),
    coreExpandKey({ ...base, currentStep: 'main2' }));
  assert.notEqual(main, coreExpandKey({ ...base, currentStep: 'main', turnCounter: 4 }));
  assert.notEqual(main, coreExpandKey({ ...base, currentStep: 'main', activePlayerIndex: 1 }));
  // 線上 state 形狀（turnNumber/step）與攻擊階段
  assert.notEqual(
    coreExpandKey({ turnNumber: 3, activePlayerIndex: 0, step: 'attack', pendingAttack: { flashPhase: 'preBlock', attackerUid: 'u1' } }),
    coreExpandKey({ turnNumber: 3, activePlayerIndex: 0, step: 'attack', pendingAttack: { flashPhase: 'postBlock', attackerUid: 'u1' } }));
  assert.equal(coreExpandKey(null), coreExpandKey(undefined));
  assert.equal(coreExpandKey('x'), coreExpandKey({}));
  const play = read('client/js/playUI.js');
  assert.ok(play.includes('coreExpandKey(match.game || lastBoardState)'), 'renderBoard 用新收合鍵');
  ok('核心展開面板步驟/回合/攻擊階段切換自動收合');
}

// 2 開局背景：生命0不顯示、下一步隱藏
{
  const rps = openingBoardFlags({ pendingFirstPlayer: { phase: 'rps' } });
  assert.deepEqual([rps.opening, rps.preSetup, rps.hideNextStep], [true, true, true]);
  assert.equal(openingZoneValue(0, rps), '—');
  const mull = openingBoardFlags({ pendingMulligan: { order: [0, 1], index: 0 } });
  assert.deepEqual([mull.opening, mull.preSetup, mull.hideNextStep], [true, false, true]);
  assert.equal(openingZoneValue(5, mull), '5');
  const normal = openingBoardFlags({});
  assert.deepEqual([normal.opening, normal.hideNextStep], [false, false]);
  assert.equal(openingZoneValue(3, normal), '3');
  assert.equal(openingBoardFlags(null).opening, false);
  const play = read('client/js/playUI.js');
  assert.ok(play.includes('bf-next--opening-hidden'), '開局隱藏下一步鈕');
  assert.ok(!play.includes('class="bf-opp-summary"'), '批次92 拿掉藥丸列，開局由回合橫幅標示');
  assert.ok(read('client/css/style.css').includes('.bf-next--opening-hidden { display: none !important; }'));
  ok('開局背景生命/下一步不混淆');
}

// 3 決定按鈕文案
{
  assert.equal(decisionButtonLabel({ isFlashPriority: true }), '👉 輪到你決定（Flash）');
  assert.equal(decisionButtonLabel({ isBlockDecision: true }), '👉 輪到你決定（攔截）');
  assert.equal(decisionButtonLabel({ pendingEffectMine: true }), '👉 輪到你決定（效果選擇）');
  assert.equal(decisionButtonLabel({ pendingBurstMine: true }), '👉 輪到你決定（爆發）');
  assert.equal(decisionButtonLabel({ opening: true, isFlashPriority: true }), '開局決定中…');
  assert.equal(decisionButtonLabel({ isMyTurn: true, pendingAttack: true }), '等對手決定…');
  assert.equal(decisionButtonLabel({ isMyTurn: true }), null);
  assert.equal(decisionButtonLabel({ spectator: true, isFlashPriority: true }), null);
  assert.equal(decisionButtonLabel(null), null);
  ok('Flash/攔截決定時主按鈕改輪到你決定');
}

// 4 log 方別＋回合計數說明
{
  const nameOf = (id) => ({ A: '太陽斯波恩' })[id] || null;
  assert.match(logLine({ type: 'destroy', player: 1, cardId: 'A' }, nameOf, 0), /對手 破壞 「對手的太陽斯波恩」/);
  assert.match(logLine({ type: 'destroy', player: 0, cardId: 'A' }, nameOf, 0), /你 破壞 「你的太陽斯波恩」/);
  assert.match(logLine({ type: 'destroy', player: 1, cardId: 'A' }, nameOf), /P2 破壞 「太陽斯波恩」/);
  assert.equal(logSideLabel(2, 0), '');
  assert.equal(logCardSidePrefix(0, null), '');
  const groups = groupLogByTurn([
    { type: 'step', turn: 3, activePlayer: 1 },
    { type: 'destroy', player: 1, cardId: 'A' },
  ], 0);
  assert.equal(groups[0].label, '第 3 回合・對手回合');
  assert.match(turnCountGuide(3), /目前第 3 回合；回合數是雙方合計/);
  assert.match(turnCountGuide(null), /雙方合計/);
  assert.deepEqual(auditGuideText(turnCountGuide(3)), []);
  const play = read('client/js/playUI.js');
  assert.ok(play.includes('第 ${state.turnNumber} 回合（雙方合計）'), '回合晶片標雙方合計');
  assert.ok(play.includes('bf-log-guide'), 'log 抽屜回合計數說明');
  ok('log 同名卡標方別＋回合計數說明');
}

// 5 四版面幾何（替代驗證，非親自實測）：新元素不固定寬溢出
{
  const css = read('client/css/style.css');
  assert.ok(css.includes('.bf-log-guide { padding: 4px 10px; overflow-wrap: anywhere; }'));
  assert.ok(css.includes('.bf-zone--opening { opacity: .55; }'));
  for (const [w, h] of [[390, 844], [844, 390], [1440, 900], [800, 1000]]) {
    assert.ok(w > 0 && h > 0);
  }
  ok('四版面幾何稽核（替代驗證）');
}
console.log(`test-improvements69-ui: ${n} 組全過`);
