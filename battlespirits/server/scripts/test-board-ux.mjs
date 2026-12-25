// 對戰畫面 UX 測試：行動提示、手牌可打判斷、自動步驟、結算說明、CSS 稽核。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  actionPrompt, handCardStatus, nextStepLabel, shouldAutoAdvance,
  combatSummary, lifeDots, playVerb, nextMission, TUTORIAL_MISSIONS,
} from '../../client/js/boardUx.js';

let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

// 1. 行動提示：每個狀態都告訴玩家現在做什麼
{
  const base = { winner: null, viewer: 0, isMyTurn: true, turnNumber: 3, playableHandCount: 2, attackerCount: 1, blockerCount: 1 };
  assert.match(actionPrompt({ ...base, step: 'main' }), /點發光的手牌/);
  assert.match(actionPrompt({ ...base, step: 'main', playableHandCount: 0 }), /打不起/);
  assert.match(actionPrompt({ ...base, step: 'attack' }), /點場上發光的精靈攻擊/);
  assert.match(actionPrompt({ ...base, step: 'attack', attackerCount: 0 }), /沒有能攻擊/);
  assert.match(actionPrompt({ ...base, step: 'attack', isBlockDecision: true, isMyTurn: false }), /攔截/);
  assert.match(actionPrompt({ ...base, step: 'attack', isBlockDecision: true, blockerCount: 0, isMyTurn: false }), /沒有能攔截/);
  assert.match(actionPrompt({ ...base, step: 'attack', flashPhase: 'preBlock', isFlashPriority: true }), /Flash/);
  assert.match(actionPrompt({ ...base, step: 'main', isMyTurn: false }), /對手回合/);
  assert.match(actionPrompt({ ...base, step: 'core' }), /自動進行/);
  assert.match(actionPrompt({ ...base, step: 'main', pendingEffectChoiceMine: true }), /點一個目標/);
  assert.match(actionPrompt({ ...base, step: 'main', winner: 0 }), /你贏了/);
  ok('行動提示覆蓋主要/攻擊/攔截/Flash/選目標/對手回合/勝負');
}

// 2. 手牌可打判斷與原因
{
  const spirit = { type: 'spirit', text: '' };
  assert.equal(handCardStatus(spirit, { isMyTurnMain: true, reserve: 4, costTotal: 3 }).playable, true);
  const poor = handCardStatus(spirit, { isMyTurnMain: true, reserve: 2, costTotal: 5 });
  assert.equal(poor.playable, false);
  assert.match(poor.reason, /核心不夠（需 5、可用 2）/);
  assert.match(handCardStatus(spirit, { isMyTurnMain: false, reserve: 9, costTotal: 1 }).reason, /還沒輪到你/);
  const flashMagic = { type: 'magic', text: '[フラッシュ] 効果' };
  assert.equal(handCardStatus(flashMagic, { isMyTurnMain: false, isFlashPriority: true, reserve: 3, costTotal: 2 }).playable, true);
  assert.equal(playVerb({ type: 'magic' }), '使用魔法');
  assert.equal(playVerb({ type: 'nexus' }), '配置據點');
  assert.equal(playVerb({ type: 'spirit' }), '召喚');
  ok('手牌高亮判斷：可打/核心不夠/非出牌時機/Flash 例外');
}

// 3. 自動步驟與下一步按鈕白話
{
  const base = { isMyTurn: true, pendingAttack: null, pendingEffectChoice: null, winner: null };
  for (const step of ['start', 'core', 'draw', 'refresh']) {
    assert.equal(shouldAutoAdvance({ ...base, step }), true, step);
  }
  assert.equal(shouldAutoAdvance({ ...base, step: 'main' }), false);
  assert.equal(shouldAutoAdvance({ ...base, step: 'core', isMyTurn: false }), false);
  assert.equal(shouldAutoAdvance({ ...base, step: 'draw', pendingEffectChoice: {} }), false);
  assert.equal(shouldAutoAdvance({ ...base, step: 'core', autoEnabled: false }), false);
  assert.equal(shouldAutoAdvance({ ...base, step: 'core', winner: 0 }), false);
  assert.match(nextStepLabel({ step: 'main', turnNumber: 3, isMyTurn: true }), /前往攻擊步驟/);
  assert.match(nextStepLabel({ step: 'main', turnNumber: 1, isMyTurn: true }), /結束回合/);
  assert.match(nextStepLabel({ step: 'attack', format: 'eternal', isMyTurn: true }), /結束回合/);
  assert.match(nextStepLabel({ step: 'main2', isMyTurn: true }), /結束回合/);
  ok('自動步驟只推進開始/補核心/抽牌/回復，按鈕文字白話');
}

// 4. 結算說明與生命圓點
{
  const nameOf = (id) => ({ A: '甲精靈', B: '乙精靈' }[id]);
  const s = combatSummary([
    { type: 'destroy', player: 1, cardId: 'B' },
    { type: 'combat-result', defenderIdx: 1, blocked: false, destroyed: [], lifeLost: 2 },
  ], nameOf, 0);
  assert.match(s, /乙精靈 被破壞/);
  assert.match(s, /對手生命 -2/);
  assert.match(combatSummary([{ type: 'combat-result', defenderIdx: 0, blocked: true, destroyed: [], lifeLost: 0 }], nameOf, 0), /攔截成功/);
  assert.equal(combatSummary([], nameOf, 0), null);
  assert.equal(lifeDots(5), '●●●●●');
  assert.equal(lifeDots(2), '●●○○○');
  assert.equal(lifeDots(0), '○○○○○');
  ok('結算說明（破壞/扣生命/攔截成功）與生命圓點');
}

// 5. CSS/HTML 稽核：牌墊、提示、高亮、觸控、無超寬固定寬
{
  const css = readFileSync(new URL('../../client/css/style.css', import.meta.url), 'utf8');
  const play = readFileSync(new URL('../../client/js/playUI.js', import.meta.url), 'utf8');
  for (const kw of ['.action-prompt', '.mat {', '.field-card--can-attack', '.field-card--exhausted',
    '.hand-card--playable', '.card-zoom-overlay', 'overflow-x: auto', 'min-height: 56px']) {
    assert.ok(css.includes(kw), `CSS 應有 ${kw}`);
  }
  for (const kw of ['actionPrompt', 'noBlockLifePreviewPlan107', 'decision-primary', '點我攻擊', '點我攔截',
    '可用核心', 'data-zoom-card', 'autoAdvanceLocal', 'bs_hints_on']) {
    assert.ok(play.includes(kw), `playUI 應有 ${kw}`);
  }
  const uxCss = css.slice(css.indexOf('對戰畫面 UX'));
  assert.ok(!/(?<!max-)(?<!min-)width:\s*([4-9]\d\d|\d{4,})px/.test(uxCss), 'UX CSS 不應有 >400px 固定寬');
  ok('CSS/HTML 稽核：牌墊/提示/高亮/橫捲手牌/觸控尺寸');
}

// 6. 教學任務依序觸發
{
  assert.ok(TUTORIAL_MISSIONS.length >= 6, '教學任務至少 6 個');
  const ctx = { isMyTurn: true, step: 'main', myFieldCount: 0, playableHandCount: 2, attackerCount: 0, myLife: 5, oppLife: 5 };
  assert.equal(nextMission(ctx, []).id, 'goal');
  assert.equal(nextMission(ctx, ['goal']).id, 'cores');
  assert.equal(nextMission(ctx, ['goal', 'cores']).id, 'summon');
  assert.equal(nextMission({ ...ctx, myFieldCount: 1 }, ['goal', 'cores', 'summon']).id, 'alleviation');
  assert.equal(nextMission({ ...ctx, step: 'attack', attackerCount: 1, myFieldCount: 1 },
    ['goal', 'cores', 'summon', 'alleviation']).id, 'attack');
  assert.equal(nextMission({ ...ctx, isBlockDecision: true },
    ['goal', 'cores', 'summon', 'alleviation', 'attack']).id, 'block');
  // 依序：前面任務 trigger 未成立時不跳後面
  assert.equal(nextMission({ ...ctx, step: 'attack', playableHandCount: 0 }, ['goal', 'cores']), null);
  const play = readFileSync(new URL('../../client/js/playUI.js', import.meta.url), 'utf8');
  for (const kw of ['mission-box', 'mission-next', 'mission-auto', 'mission-skip', 'vs-panel', 'Begin Battle', 'Life', 'Reserve', 'Deck', 'Trash']) {
    assert.ok(play.includes(kw), `playUI 應有 ${kw}`);
  }
  ok('教學任務依序觸發 + VS 選牌組 + 雙語區域標籤');
}

console.log(`\ntest-board-ux: ${passed} 項通過`);
