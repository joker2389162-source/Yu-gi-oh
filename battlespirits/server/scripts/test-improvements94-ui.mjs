// 批次94：線上計時只扣決策等待、房間狀態外顯＋觀戰標籤＋分享
// 連結、VS 對分選牌組、直式步驟列/角落擁擠複查（清單 P1）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createMatchTimer, timerObserve, timerSnapshot, timerSetPaused,
  decisionWaitingOf,
} from '../../client/js/matchTimer.js';
import {
  lobbyRoomTags, roomSharePlan, vsDeckCyclePlan, stepRailPortraitAudit,
  flashPacePlan, flashResultSummaryPlan, portraitCornerClearAudit,
} from '../../client/js/batch73Ux.js';
import { buildRoomInviteUrl } from '../../client/js/netClient.js';
import { maskStateForSpectator } from '../src/spectator.js';

let groups = 0;
const ok = (name) => { groups++; console.log(`ok ${groups} - ${name}`); };
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const playUI = read('../../client/js/playUI.js');
const css = read('../../client/css/style.css');
const server = read('../src/index.js');

// 1. 計時只扣決策等待：暫停時段不入 segment/totals/turn
{
  const t = createMatchTimer();
  timerObserve(t, { turnNumber: 1, activePlayer: 0, thinkingPlayer: 0, waiting: true }, 0);
  timerSetPaused(t, true, 10_000); // 動畫演出暫停
  timerSetPaused(t, true, 20_000); // 冪等，不重起算
  let snap = timerSnapshot(t, 40_000);
  assert.equal(snap.segmentElapsedMs, 10_000, '暫停中 segment 凍結');
  assert.equal(snap.paused, true);
  timerSetPaused(t, false, 40_000); // 演出 30 秒不扣
  snap = timerSnapshot(t, 50_000);
  assert.equal(snap.segmentElapsedMs, 20_000);
  assert.equal(snap.totalsMs[0], 20_000);
  assert.equal(snap.turnElapsedMs, 20_000);
  // 非決策步驟 waiting=false 整段不扣，換思考方入帳扣暫停
  timerObserve(t, { turnNumber: 1, activePlayer: 0, thinkingPlayer: 0, waiting: false }, 50_000);
  timerObserve(t, { turnNumber: 1, activePlayer: 0, thinkingPlayer: 1, waiting: true }, 80_000);
  snap = timerSnapshot(t, 90_000);
  assert.equal(snap.totalsMs[0], 20_000, '自動步驟 30 秒不入帳');
  assert.equal(snap.totalsMs[1], 10_000);
  assert.equal(decisionWaitingOf({ step: 'main', winner: null }), true);
  assert.equal(decisionWaitingOf({ step: 'draw', winner: null }), false);
  assert.equal(decisionWaitingOf({ step: 'refresh', winner: null, pendingEffectChoice: {} }), true);
  assert.equal(decisionWaitingOf({ step: 'main', winner: 0 }), false);
  assert.equal(decisionWaitingOf({ step: 'end', winner: null, pendingAttack: { flashPhase: 'block' } }), true);
  assert.match(playUI, /decisionWaitingOf\(state\)/);
  assert.match(playUI, /演出中暫停/);
  ok('線上計時只扣決策等待');
}
// 2. 房間狀態外顯四態＋觀戰權限標籤
{
  const base = { format: 'standard', spectatorCount: 2, hasPassword: false };
  assert.equal(lobbyRoomTags({ ...base, status: 'waiting', waitingSince: Date.now() }).tags[0].label, '🟢 等待對手');
  assert.equal(lobbyRoomTags({ ...base, status: 'choosing', nicknames: ['a', 'b'] }).status, 'choosing');
  assert.match(lobbyRoomTags({ ...base, status: 'choosing', nicknames: ['a', 'b'] }).tags[0].label, /開局選擇中/);
  assert.match(lobbyRoomTags({ ...base, status: 'playing', nicknames: ['a', 'b'], turnNumber: 5 }).tags.map((x) => x.label).join(), /對戰中.*第 5 回合/);
  assert.match(lobbyRoomTags({ ...base, status: 'finished', nicknames: ['a', 'b'] }).tags[0].label, /已結束/);
  // 舊 server 無 status 相容推導
  assert.equal(lobbyRoomTags({ ...base, nicknames: ['a', 'b'] }).status, 'playing');
  assert.match(lobbyRoomTags({ ...base, spectatorSeeHands: true }).tags.map((x) => x.label).join(), /觀戰可看手牌/);
  assert.match(lobbyRoomTags({ ...base }).tags.map((x) => x.label).join(), /觀戰手牌隱藏/);
  assert.match(server, /roomStatus/);
  assert.match(server, /pendingFirstPlayer \|\| room\.game\.pendingMulligan/);
  ok('房間狀態外顯＋觀戰標籤');
}
// 3. 觀戰可看手牌：房主開才給，爆發/候選仍遮蔽
{
  const state = {
    players: [
      { hand: ['A', 'B'], burstZoneCards: [{ uid: 'u1', cardId: 'X' }] },
      { hand: ['C'], burstZoneCards: [{ uid: 'u2', cardId: 'Y' }] },
    ],
    pendingEffectChoice: { kind: 'target', playerIdx: 0, candidates: [{ cardId: 'A' }] },
    recentLog: [{ type: 'set-burst', cardId: 'X', uid: 'u1' }],
    logWindow: [],
  };
  const hidden = maskStateForSpectator(state);
  assert.deepEqual(hidden.players[0].hand, [null, null]);
  const seen = maskStateForSpectator(state, { seeHands: true });
  assert.deepEqual(seen.players[0].hand, ['A', 'B']);
  assert.deepEqual(seen.players[1].hand, ['C']);
  assert.deepEqual(seen.players[0].burstZoneCards, [], '爆發埋伏仍保密');
  assert.equal(seen.pendingEffectChoice.candidates, undefined, '候選仍遮蔽');
  assert.equal(seen.recentLog[0].cardId, undefined);
  assert.match(server, /spectatorSeeHands = msg\.spectatorSeeHands === true/);
  assert.match(playUI, /online-spectator-see-hands/);
  ok('觀戰可看手牌開關');
}
// 4. 分享連結：加入/觀戰兩種，房號驗證
{
  const plan = roomSharePlan('ab12', 'https://example.com/client/index.html?x=1#h');
  assert.match(plan.joinUrl, /room=AB12/);
  assert.doesNotMatch(plan.joinUrl, /spectate/);
  assert.match(plan.spectateUrl, /spectate=1/);
  assert.equal(roomSharePlan('!!'), null);
  assert.match(buildRoomInviteUrl('AB12', 'https://e.com/', { spectate: true }), /spectate=1/);
  assert.match(playUI, /data-share-spectate/);
  assert.match(playUI, /pendingSpectateInvite/);
  ok('房間分享連結');
}
// 5. VS 對分選牌組：循環切換含隨機、與下拉同步
{
  const pool = [{ id: 'a', name: '甲' }, { id: 'b', name: '乙' }];
  assert.deepEqual(vsDeckCyclePlan(pool, '', 1), { id: 'a', name: '甲', isRandom: false, index: 1, total: 3 });
  assert.equal(vsDeckCyclePlan(pool, 'b', 1).id, '', '循環回隨機');
  assert.equal(vsDeckCyclePlan(pool, '', -1).id, 'b', '反向循環');
  assert.equal(vsDeckCyclePlan(pool, '不存在', 1).id, 'a');
  assert.equal(vsDeckCyclePlan([], '', 1), null);
  assert.match(playUI, /vs-deck-vs/);
  assert.match(playUI, /syncVsLabels/);
  assert.match(css, /\.vs-deck-arrow \{ width: 44px/);
  ok('VS 對分選牌組');
}
// 6. 直式步驟列/角落擁擠複查＋版號
{
  for (const [w, h] of [[390, 844], [360, 640], [540, 1171], [320, 640]]) {
    const a = stepRailPortraitAudit({ width: w, height: h, steps: 8 });
    assert.equal(a.noHorizontalOverflow, true, `${w} 步驟列不溢出`);
    assert.equal(a.readonly, true);
    if (w < 360) assert.equal(a.shown, 3, '窄螢幕只顯示當前±1');
  }
  assert.match(css, /max-width: calc\(100% - 148px\)/);
  assert.match(css, /bf-step-rail-item:has\(\+ \.bf-step-rail-item--current\)/);
  assert.match(read('../../client/js/pwa.js'), /v103-improvements101/);
  assert.match(read('../../client/sw.js'), /bs-shell-v103/);
  ok('直式步驟列複查＋版號 v96');
}
// 7. P0 真機：左下盒不切/晶核不蓋 BP/Flash 放慢
{
  for (const [w, h] of [[390, 844], [360, 640], [320, 640]]) {
    const a = portraitCornerClearAudit({ width: w, height: h });
    assert.equal(a.clearsHand, true, `${w} 左下盒在手牌上方`);
    assert.equal(a.pipsClearBadges, true);
  }
  assert.match(css, /bf-corner--bl \{\s*bottom: calc\(196px/);
  assert.match(css, /fc-core-pips \{ bottom: 64px/);
  assert.ok(flashPacePlan('slow').decisionMinMs > flashPacePlan('normal').decisionMinMs);
  assert.ok(flashPacePlan('normal').decisionMinMs >= 1500, '標準決策最少停留');
  assert.ok(flashPacePlan('normal').resultHoldMs >= 2500, '結算摘要停留');
  assert.equal(flashPacePlan('off').resultHoldMs, 0);
  assert.equal(flashPacePlan('bogus').speed, 'normal');
  const sum = flashResultSummaryPlan([
    { type: 'block' }, { type: 'life-damage', amount: 2 }, { type: 'destroy' }]);
  assert.match(sum.text, /結算/);
  assert.equal(flashResultSummaryPlan([]), null);
  assert.match(playUI, /showFlashResultHold/);
  assert.match(playUI, /aiFlashPacing/);
  assert.match(read('../../client/js/accessibility.js'), /slow: \{ label: '慢速'/);
  assert.match(read('../../client/index.html'), /value="slow"/);
  ok('P0 左下盒/晶核/Flash 節奏');
}
console.log(`\n批次94 UI 測試 ${groups} 組全過`);
