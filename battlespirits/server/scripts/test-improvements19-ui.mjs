// 改進批次19 UI 測試：
// 1. 限時活動：週規則確定性輪替、特殊條件套用、回合上限判定、本週戰績
// 2. 配對推薦：段位基準、近期勝率升降級、避開自己預組
// 3. 無障礙：鍵盤動作對照、戰場 aria 摘要、手牌/場上卡標籤、接線
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  WEEKLY_EVENT_RULES, weekSerial, weeklyEventPlan, applyWeeklyEventScenario,
  checkWeeklyEventTurnLimit, loadWeeklyEventRecords, recordWeeklyEventResult,
  weeklyEventSummary, sanitizeWeeklyEventRecords,
} from '../../client/js/weeklyEvent.js';
import { recommendOpponent, recentWinRate } from '../../client/js/matchRecommend.js';
import {
  battleKeyAction, boardAriaSummary, handCardAriaLabel, fieldCardAriaLabel,
} from '../../client/js/accessibility.js';
import { weekKeyOf } from '../../client/js/weeklyPass.js';
import { APP_VERSION } from '../../client/js/pwa.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const read = (rel) => readFileSync(join(root, rel), 'utf-8');
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

function fakeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}
const starters = [
  ...Array.from({ length: 6 }, (_, i) => ({ id: `STD-${i}`, name: `標準${i}`, group: 'standard' })),
  ...Array.from({ length: 6 }, (_, i) => ({ id: `ETR-${i}`, name: `永恆${i}`, group: 'eternal' })),
  { id: 'DEMO-0', name: '示範', group: 'demo' },
];

// ---------- 1. 限時活動輪替 ----------
{
  const wk = weekKeyOf(new Date('2026-12-23T12:00:00'));
  assert.equal(wk, '2026-12-21'); // 週一
  const plan = weeklyEventPlan(wk, starters);
  assert.ok(WEEKLY_EVENT_RULES.includes(plan.rule));
  assert.ok(plan.aiDeck && plan.aiDeck.group !== 'demo', '活動對手不用示範預組');
  // 同週穩定、相鄰週規則不同（6 條輪替）
  assert.equal(weeklyEventPlan(wk, starters).rule.id, plan.rule.id);
  const next = weeklyEventPlan('2026-12-28', starters);
  assert.notEqual(next.rule.id, plan.rule.id);
  assert.equal(weekSerial('2026-12-28') - weekSerial(wk), 1);
  // 6 週一輪回到同一規則
  assert.equal(weeklyEventPlan('2027-02-01', starters).rule.id, plan.rule.id);
  assert.ok(['normal', 'hard'].includes(plan.difficulty));
  ok('限時活動週輪替（同週穩定、6 週一輪）');
}

// ---------- 2. 特殊條件套用＋回合上限 ----------
{
  const mkGame = () => ({
    players: [
      { life: 5, reserve: 4, hand: ['a', 'b'], deck: ['c', 'd', 'e'], field: [] },
      { life: 5, reserve: 4, hand: ['x'], deck: ['y', 'z'], field: [] },
    ],
    log: [], winner: null, turnNumber: 1,
  });
  let g = mkGame();
  applyWeeklyEventScenario(g, WEEKLY_EVENT_RULES.find((r) => r.id === 'core-surge'));
  assert.equal(g.players[0].reserve, 6);
  assert.equal(g.players[1].reserve, 6);
  g = mkGame();
  applyWeeklyEventScenario(g, WEEKLY_EVENT_RULES.find((r) => r.id === 'blitz'));
  assert.deepEqual(g.players.map((p) => p.life), [3, 3]);
  g = mkGame();
  applyWeeklyEventScenario(g, WEEKLY_EVENT_RULES.find((r) => r.id === 'big-hand'));
  assert.equal(g.players[0].hand.length, 4);
  assert.equal(g.players[1].hand.length, 3);
  // 回合上限：生命多者勝、平手玩家敗、未到上限不判定
  const sudden = WEEKLY_EVENT_RULES.find((r) => r.id === 'sudden-death');
  g = mkGame(); g.turnNumber = 14;
  assert.equal(checkWeeklyEventTurnLimit(g, sudden), false);
  g.turnNumber = 15; g.players[0].life = 4; g.players[1].life = 2;
  assert.equal(checkWeeklyEventTurnLimit(g, sudden), true);
  assert.equal(g.winner, 0);
  g = mkGame(); g.turnNumber = 15;
  checkWeeklyEventTurnLimit(g, sudden);
  assert.equal(g.winner, 1, '平手判玩家敗');
  ok('限時活動特殊條件＋回合上限判定');
}

// ---------- 3. 本週戰績 ----------
{
  const storage = fakeStorage();
  const wk = '2026-12-21';
  assert.equal(weeklyEventSummary(loadWeeklyEventRecords(storage), wk).played, false);
  let r = recordWeeklyEventResult({ weekKey: wk, ruleId: 'blitz', won: false }, storage);
  assert.equal(r.firstWin, false);
  r = recordWeeklyEventResult({ weekKey: wk, ruleId: 'blitz', won: true }, storage);
  assert.equal(r.firstWin, true);
  r = recordWeeklyEventResult({ weekKey: wk, ruleId: 'blitz', won: true }, storage);
  assert.equal(r.firstWin, false, '首勝只記一次');
  const sum = weeklyEventSummary(loadWeeklyEventRecords(storage), wk);
  assert.deepEqual([sum.attempts, sum.wins, sum.cleared], [3, 2, true]);
  // 壞資料清理
  assert.deepEqual(sanitizeWeeklyEventRecords({ '2026-12-22': { attempts: 1 }, bad: {} }), {});
  ok('限時活動本週戰績（首勝/清理）');
}

// ---------- 4. 配對推薦 ----------
{
  assert.equal(recommendOpponent({ rating: 0, starters }).difficulty, 'easy');
  assert.equal(recommendOpponent({ rating: 250, starters }).difficulty, 'normal');
  assert.equal(recommendOpponent({ rating: 650, starters }).difficulty, 'hard');
  const master = recommendOpponent({ rating: 1200, starters });
  assert.deepEqual([master.difficulty, master.group], ['hard', 'eternal']);
  // 連勝升一級、連敗降一級
  const wins = Array.from({ length: 10 }, () => ({ result: 'win' }));
  const losses = Array.from({ length: 10 }, () => ({ result: 'loss' }));
  assert.equal(recommendOpponent({ rating: 250, starters, records: wins }).difficulty, 'hard');
  assert.equal(recommendOpponent({ rating: 250, starters, records: losses }).difficulty, 'easy');
  assert.equal(recommendOpponent({ rating: 1200, starters, records: losses }).group, 'standard');
  // 場數不足不調整
  assert.equal(recentWinRate(wins.slice(0, 4)), null);
  // 避開自己正在用的預組
  const rec = recommendOpponent({ rating: 0, starters, excludeDeckId: 'STD-0' });
  assert.notEqual(rec.deck.id, 'STD-0');
  assert.ok(rec.reason.includes('青銅'));
  ok('配對推薦（段位基準/勝率調整/避開自組）');
}

// ---------- 5. 無障礙鍵盤＋aria ----------
{
  assert.deepEqual(battleKeyAction({ key: '3' }), { type: 'select-hand', index: 2 });
  assert.deepEqual(battleKeyAction({ key: 'e' }), { type: 'next-step' });
  assert.deepEqual(battleKeyAction({ key: 'P' }), { type: 'pass' });
  assert.deepEqual(battleKeyAction({ key: 'Escape' }), { type: 'close' });
  assert.deepEqual(battleKeyAction({ key: 'ArrowRight' }), { type: 'focus-next' });
  assert.equal(battleKeyAction({ key: 'e', targetTag: 'INPUT' }), null, '輸入框不攔截');
  assert.equal(battleKeyAction({ key: 'e', ctrlKey: true }), null, '修飾鍵不攔截');
  assert.equal(battleKeyAction({ key: 'x' }), null);
  const state = {
    turnNumber: 3, activePlayerIndex: 0, winner: null,
    players: [
      { life: 4, reserve: 3, handCount: 5, field: [{}, {}] },
      { life: 5, reserve: 2, handCount: 4, field: [{}] },
    ],
  };
  const summary = boardAriaSummary(state, { viewer: 0, prompt: '<b>點手牌</b>出牌', stepLabel: '出牌階段' });
  assert.ok(summary.includes('第 3 回合') && summary.includes('你的生命 4')
    && summary.includes('點手牌出牌') && !summary.includes('<b>'));
  assert.ok(boardAriaSummary({ ...state, winner: 0 }, { viewer: 0 }).includes('你獲勝'));
  assert.ok(handCardAriaLabel({ nameZh: '炎龍', cost: 5, bp: 6000 },
    { index: 1, costTotal: 4, playable: true }).includes('手牌第 2 張'));
  assert.ok(fieldCardAriaLabel({ nameZh: '炎龍' }, { bp: 6000, cores: [1, 1] },
    { owner: 'me', canAttack: true }).includes('可以攻擊'));
  ok('無障礙鍵盤對照＋aria 摘要/標籤');
}

// ---------- 6. 接線與版本 ----------
{
  const playUI = read('client/js/playUI.js');
  for (const needle of ['weekly-event-panel', 'renderWeeklyPanel', 'applyWeeklyEventScenario',
    'checkWeeklyEventTurnLimit', 'recordWeeklyEventResult', 'recommendOpponent',
    'pve-recommend-apply', 'battleKeyAction', 'boardAriaSummary',
    'handCardAriaLabel', 'fieldCardAriaLabel', 'aria-live="polite"', 'tabindex="0"']) {
    assert.ok(playUI.includes(needle), `playUI 接線 ${needle}`);
  }
  const css = read('client/css/style.css');
  assert.ok(css.includes('.sr-only') && css.includes(':focus-visible')
    && css.includes('.weekly-event') && css.includes('.match-recommend'));
  assert.equal(APP_VERSION, 'v115-improvements113');
  const sw = read('client/sw.js');
  assert.match(sw, /bs-shell-v115/);
  assert.ok(sw.includes('./js/weeklyEvent.js') && sw.includes('./js/matchRecommend.js'));
  const records = read('client/js/matchRecords.js');
  assert.ok(records.includes("'weekly'") && records.includes('限時活動'));
  ok('批次19 接線＋SW v21/版本號');
}

console.log(`\n全部通過（${passed} 組）`);
