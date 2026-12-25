// 批次25：結束回合按鈕緊急修復回歸＋按鈕可用性矩陣＋謎題雲端同步＋首局引導。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { boardViewFlags } from '../../client/js/boardUx.js';
import {
  sanitizeDailyPuzzleSync, mergeDailyPuzzleSync, sanitizeProfile, mergeProfiles,
} from '../../shared/engine/profileSync.js';
import { exportProfilePayload, mergeRemoteProfile } from '../../client/js/profile.js';
import { loadPuzzleProgress, recordPuzzleAttempt, puzzleStats } from '../../client/js/dailyPuzzle.js';
import {
  shouldAutoStartFirstGuided, markGuidedAutoStarted, loadGuidedProgress,
} from '../../client/js/guidedTutorial.js';
import { APP_VERSION } from '../../client/js/pwa.js';

let passed = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); passed++; };
const eq = (a, b, msg) => { assert.equal(a, b, msg); passed++; };

const css = readFileSync(new URL('../../client/css/style.css', import.meta.url), 'utf8');
const playUi = readFileSync(new URL('../../client/js/playUI.js', import.meta.url), 'utf8');
const sw = readFileSync(new URL('../../client/sw.js', import.meta.url), 'utf8');

// --- 1. 根因回歸：bf-topstack pointer-events:none 內的互動元素必須恢復 auto ---
ok(/\.bf-topstack \{[^}]*pointer-events: none/.test(css), 'topstack 本體不擋場地');
for (const sel of ['.bf-next', '.bf-menu-btn', '.bf-menu', '.bf-mission']) {
  ok(new RegExp(`\\.bf-topstack ${sel.replace('.', '\\.')}[^}]*\\{[^}]*pointer-events: auto`).test(css)
    || css.includes(`.bf-topstack ${sel}`), `${sel} 在 topstack 內恢復 pointer-events:auto`);
}
ok(/\.bf-topstack \.bf-next, \.bf-topstack \.bf-menu-btn,\s*\.bf-topstack \.bf-menu, \.bf-topstack \.bf-mission \{ pointer-events: auto; \}/.test(css),
  '結束回合/選單/任務按鈕一律可點（緊急修復）');
ok(css.includes('touch-action: manipulation'), 'iOS 觸控不延遲/不雙擊縮放攔截');
ok(/body\.in-battle \.pwa-install-card \{ display: none; \}/.test(css), '對局中安裝引導卡不蓋按鈕');
ok(css.includes('width: calc(100vw - 132px)'), '直式引導卡右側留給結束回合按鈕');
ok(playUi.includes('id="next-step-btn" class="bf-next${'), '結束回合按鈕仍在盤面（批次69 開局隱藏 class）');
ok(playUi.includes("root.querySelector('#next-step-btn')?.addEventListener('click'") && playUi.includes('cb.onNextStep()'),
  '結束回合 click 接線存在');

// --- 2. 按鈕可用性矩陣：各步驟 × 我的/對手回合 × 待處理 × 結束 × 觀戰 ---
const STEPS = ['start', 'core', 'draw', 'refresh', 'main', 'attack', 'main2', 'end'];
for (const step of STEPS) {
  const mine = boardViewFlags({ viewer: 0, activePlayerIndex: 0, step });
  eq(mine.canAdvance, true, `我的回合 ${step} 可推進/結束回合`);
  eq(mine.isMyTurnMain, ['main', 'main2'].includes(step), `${step} 出牌判定`);
  eq(mine.isMyAttackStep, step === 'attack', `${step} 攻擊判定`);
  eq(mine.isMyCoreStep, step === 'core', `${step} 核心判定`);
  const opp = boardViewFlags({ viewer: 0, activePlayerIndex: 1, step });
  eq(opp.canAdvance, false, `對手回合 ${step} 不可推進`);
  eq(opp.isMyTurnMain || opp.isMyAttackStep || opp.isMyCoreStep, false, `對手回合 ${step} 無操作權`);
  const spec = boardViewFlags({ viewer: 0, activePlayerIndex: 0, step, spectator: true });
  eq(spec.canAdvance, false, `觀戰 ${step} 唯讀`);
  const ended = boardViewFlags({ viewer: 0, activePlayerIndex: 0, step, winner: 0 });
  eq(ended.canAdvance, false, `已結束 ${step} 不可推進`);
}
// 待結算攻擊/選效果時推進鈕停用，但對應決定按鈕可用
const flash = boardViewFlags({ viewer: 1, activePlayerIndex: 0, step: 'attack',
  pendingAttack: { flashPhase: 'preBlock', flashPriority: 1 } });
eq(flash.canAdvance, false, 'Flash 中不可推進');
eq(flash.isFlashPriority, true, 'Flash 優先權者可用 Flash');
const block = boardViewFlags({ viewer: 1, activePlayerIndex: 0, step: 'attack',
  pendingAttack: { flashPhase: 'block' }, isBlockViewer: true });
eq(block.isBlockDecision, true, '防守方可攔截');
eq(block.canAdvance, false, '攔截決定中不可推進');
const eff = boardViewFlags({ viewer: 0, activePlayerIndex: 0, step: 'main',
  pendingEffectChoice: { playerIdx: 0 } });
eq(eff.canAdvance, false, '選效果目標中不可推進');
eq(eff.isMyTurnMain, false, '選效果目標中不可出牌');

// --- 3. 謎題雲端同步 ---
const now = Date.parse('2026-12-23T12:00:00Z');
const clean = sanitizeDailyPuzzleSync({
  '2026-12-22': { puzzleId: 'puzzle-1', solved: true, attempts: 2, solvedAt: '2026-12-22T01:00:00Z' },
  '2026-12-23': { puzzleId: 'BAD ID!', solved: false, attempts: 1, solvedAt: '2026-12-23T01:00:00Z' },
  'not-a-date': { solved: true, attempts: 1 },
  '2026-12-21': 'junk',
}, { now });
eq(Object.keys(clean).length, 2, '壞日期/壞紀錄丟棄');
eq(clean['2026-12-23'].puzzleId, null, '壞 puzzleId 清除');
eq(clean['2026-12-23'].solvedAt, null, '未解 solvedAt 強制 null');
const merged = mergeDailyPuzzleSync(
  { '2026-12-23': { puzzleId: 'puzzle-2', solved: false, attempts: 3, solvedAt: null } },
  { '2026-12-23': { puzzleId: 'puzzle-2', solved: true, attempts: 2, solvedAt: '2026-12-23T02:00:00Z' },
    '2026-12-22': { puzzleId: 'puzzle-1', solved: true, attempts: 1, solvedAt: '2026-12-22T02:00:00Z' } },
  { now });
eq(merged.dailyPuzzle['2026-12-23'].solved, true, '同日 solved 取 OR');
eq(merged.dailyPuzzle['2026-12-23'].attempts, 3, 'attempts 取 max 不灌水');
eq(merged.daysAdded, 1, '新增天數統計');
eq(merged.solvedAdded, 2, '新增完成統計');
// profile 整合：舊 profile 無 dailyPuzzle 相容、合併不洗掉
const oldProfile = sanitizeProfile({ nickname: 'x' }, { now });
assert.deepEqual(oldProfile.dailyPuzzle, {}); passed++;
const { profile, stats } = mergeProfiles(
  { dailyPuzzle: { '2026-12-23': { puzzleId: 'puzzle-2', solved: true, attempts: 1, solvedAt: '2026-12-23T01:00:00Z' } } },
  { dailyPuzzle: { '2026-12-22': { puzzleId: 'puzzle-1', solved: true, attempts: 1, solvedAt: '2026-12-22T01:00:00Z' } } },
  { now });
eq(Object.keys(profile.dailyPuzzle).length, 2, 'profile 合併謎題聯集');
eq(stats.dailyPuzzleSolvedTotal, 2, 'profile 統計完成總數');
// client 寫回/讀出往返（假 storage）
function fakeStorage() {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) };
}
const storeA = fakeStorage();
recordPuzzleAttempt({ dateKey: '2026-12-23', puzzleId: 'puzzle-2', solved: true }, storeA);
const payload = exportProfilePayload(storeA);
eq(payload.dailyPuzzle['2026-12-23'].solved, true, '上傳 payload 含謎題進度');
const storeB = fakeStorage();
mergeRemoteProfile(payload, storeB);
const daysB = loadPuzzleProgress(storeB);
eq(daysB['2026-12-23'].solved, true, '還原後本機謎題完成');
eq(puzzleStats(daysB, '2026-12-23').solvedTotal, 1, '還原後累計完成正確');

// --- 4. 首局自動引導 ---
eq(shouldAutoStartFirstGuided({ mode: 'pve', recordMode: null, matchRecordCount: 0, guidedProgress: null }), true, '新手首局自動引導');
eq(shouldAutoStartFirstGuided({ mode: 'pve', matchRecordCount: 1, guidedProgress: null }), false, '打過一場不自動');
eq(shouldAutoStartFirstGuided({ mode: 'pve', matchRecordCount: 0, guidedProgress: { done: false } }), false, '看過引導不重複');
eq(shouldAutoStartFirstGuided({ mode: 'hotseat', matchRecordCount: 0, guidedProgress: null }), false, '雙人不自動');
eq(shouldAutoStartFirstGuided({ mode: 'pve', recordMode: 'tutorial', matchRecordCount: 0, guidedProgress: null }), false, '教學局不重複自動');
eq(shouldAutoStartFirstGuided({ mode: 'pve', special: true, matchRecordCount: 0, guidedProgress: null }), false, '故事/活動等不自動');
const gStore = fakeStorage();
eq(markGuidedAutoStarted(gStore), true, '自動開過記一筆');
ok(loadGuidedProgress(gStore), '記筆後進度可讀');
eq(markGuidedAutoStarted(gStore), false, '不重複記筆');
ok(playUi.includes('shouldAutoStartFirstGuided({'), 'playUI 首局接線');

// --- 版本 ---
eq(APP_VERSION, 'v106-improvements104', '版本號 v27');
ok(/bs-shell-v106/.test(sw), 'SW v27');

console.log(`\ntest-improvements25: ${passed} 項通過`);
