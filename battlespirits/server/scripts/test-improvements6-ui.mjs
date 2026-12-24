// 改進批次6 子任務B：每日挑戰（種子/連勝）＋牌組編輯手感＋線上補強
// （重連橫幅/對手思考/投降確認/rematch 協定）。
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import WebSocket from 'ws';

import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import {
  encodeDeck, decodeDeck, classifyDeckCodeError, friendlyDeckImportError,
} from '../../shared/engine/deckCode.js';
import {
  dateKeyOf, shiftDateKey, seedForDate, dailyPlan, loadDailyRecords,
  recordDailyResult, computeDailyStreak, dailySummary,
} from '../../client/js/dailyChallenge.js';
import { attachLongPress, LONG_PRESS_MS } from '../../client/js/cardView.js';
import { opponentThinking } from '../../client/js/boardUx.js';
import { reconnectBanner } from '../../client/js/netClient.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const dataDir = join(root, 'shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const read = (f) => readFileSync(join(root, f), 'utf-8');
const db = createCardDatabase({ cardsData: { cards: [...load('cards.json').cards, ...load('cards-supplement.json').cards] }, setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData: load('symbols.json') });
const starters = load('starters.json').starters;
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };
const fakeStorage = () => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
};

// 1. 每日種子確定性：同日同種子/同預組/同難度，不同日不同種子
{
  assert.equal(seedForDate('2026-12-23'), seedForDate('2026-12-23'));
  assert.notEqual(seedForDate('2026-12-23'), seedForDate('2026-12-24'));
  const a = dailyPlan('2026-12-23', starters);
  const b = dailyPlan('2026-12-23', starters);
  assert.equal(a.seed, b.seed);
  assert.equal(a.myDeck.id, b.myDeck.id);
  assert.equal(a.aiDeck.id, b.aiDeck.id);
  assert.equal(a.difficulty, b.difficulty);
  assert.notEqual(a.myDeck.id, a.aiDeck.id, '雙方指定預組應不同');
  // 優先標準賽預組（精簡卡包/離線可打，不等完整卡池）
  assert.equal(a.myDeck.group, 'standard');
  assert.equal(a.aiDeck.group, 'standard');
  // 難度三日輪替：連續三天涵蓋 easy/normal/hard
  const diffs = [0, 1, 2].map((i) => dailyPlan(shiftDateKey('2026-12-23', i), starters).difficulty);
  assert.deepEqual([...diffs].sort(), ['easy', 'hard', 'normal']);
  // 一個月內指定預組有變化（不是每天同一副）
  const myIds = new Set(Array.from({ length: 30 }, (_, i) => dailyPlan(shiftDateKey('2026-12-01', i), starters).myDeck.id));
  assert.ok(myIds.size >= 3, `30 天應輪替多副預組，實際 ${myIds.size}`);
  assert.equal(dateKeyOf(new Date(2026, 11, 23)), '2026-12-23');
  assert.equal(shiftDateKey('2026-12-31', 1), '2027-01-01');
  ok('每日種子：同日確定、異日不同、難度輪替、標準預組優先');
}

// 2. 種子影響洗牌：同種子同手牌/牌序，不同種子不同；無種子維持隨機可玩
{
  const plan = dailyPlan('2026-12-23', starters);
  const mk = (seed) => {
    const g = new Game([plan.myDeck, plan.aiDeck], db, { seed, humanPlayers: [0], aiDifficulties: { 1: plan.difficulty } });
    g.start();
    return g;
  };
  const g1 = mk(plan.seed);
  const g2 = mk(plan.seed);
  assert.deepEqual(g1._p(0).hand, g2._p(0).hand, '同種子起始手牌應一致');
  assert.deepEqual(g1._p(0).deck, g2._p(0).deck, '同種子牌庫順序應一致');
  assert.deepEqual(g1._p(1).hand, g2._p(1).hand);
  const g3 = mk(seedForDate('2026-12-24'));
  assert.notDeepEqual(
    [...g1._p(0).hand, ...g1._p(0).deck],
    [...g3._p(0).hand, ...g3._p(0).deck],
    '不同種子牌序應不同',
  );
  // 字串種子也可重現；無種子照常開局（40 張不遺失）
  const s1 = mk('daily-test');
  const s2 = mk('daily-test');
  assert.deepEqual(s1._p(0).hand, s2._p(0).hand);
  const plain = new Game([starters[0], starters[1]], db);
  plain.start();
  assert.equal(plain._p(0).hand.length + plain._p(0).deck.length, 40);
  ok('種子洗牌：同種子同手牌、異種子異牌序、無種子行為不變');
}

// 3. 每日紀錄與連勝：只記第一場、連勝/中斷/今日未打/最佳連勝
{
  const storage = fakeStorage();
  const rec = (dateKey, result) => recordDailyResult({ dateKey, result, difficulty: 'normal' }, storage);
  assert.equal(rec('2026-12-20', 'win').recorded, true);
  assert.equal(rec('2026-12-21', 'win').recorded, true);
  // 同日第二場不覆寫
  const again = rec('2026-12-21', 'loss');
  assert.equal(again.recorded, false);
  assert.equal(loadDailyRecords(storage)['2026-12-21'].result, 'win');
  assert.equal(rec('2026-12-22', 'win').recorded, true);

  let records = loadDailyRecords(storage);
  assert.equal(computeDailyStreak(records, '2026-12-22'), 3, '今日勝：連勝含今天');
  assert.equal(computeDailyStreak(records, '2026-12-23'), 3, '今日未打：連勝算到昨天不歸零');
  assert.equal(computeDailyStreak(records, '2026-12-24'), 0, '中斷一天：連勝歸零');

  rec('2026-12-23', 'loss');
  records = loadDailyRecords(storage);
  assert.equal(computeDailyStreak(records, '2026-12-23'), 0, '今日敗：連勝歸零');
  const sum = dailySummary(records, '2026-12-23');
  assert.equal(sum.todayStatus, 'loss');
  assert.equal(sum.bestStreak, 3);
  assert.equal(sum.totalDays, 4);
  assert.equal(sum.wins, 3);
  assert.equal(sum.losses, 1);
  assert.equal(sum.recent7.length, 7);
  assert.equal(sum.recent7[6].isToday, true);
  assert.equal(dailySummary(records, '2026-12-25').todayStatus, 'pending');
  // 壞資料不爆
  storage.setItem('bs_daily_challenge_v1', '{"days":{"2026-12-23":{"result":"x"},"bad":{}}}');
  assert.deepEqual(loadDailyRecords(storage), {});
  ok('每日紀錄：首場計分、連勝/中斷/最佳連勝、壞資料容錯');
}

// 4. 匯入代碼錯誤白話化：分類＋修復建議；貼上含換行可解析
{
  const code = encodeDeck({ name: '測試牌組', format: 'standard', main: [{ id: 'BS76-001', qty: 3 }], contractCardId: null });
  assert.equal(decodeDeck(`  ${code.slice(0, 12)}\n${code.slice(12)}  `).name, '測試牌組', '換行/空白應容錯');
  const cases = [
    ['', 'empty'],
    ['這不是代碼', 'bad-prefix'],
    ['BSDECK1.!!!', 'corrupt'],
    ['BSDECK1.' + Buffer.from('{"x":1}').toString('base64url'), 'incomplete'],
    ['BSDECK1.' + Buffer.from(JSON.stringify({ main: [{ id: '', qty: 0 }] })).toString('base64url'), 'bad-entry'],
    ['BSDECK1.' + Buffer.from(JSON.stringify({ main: [{ id: 'BS76-001', qty: 999 }] })).toString('base64url'), 'bad-entry'],
  ];
  for (const [input, expectCode] of cases) {
    let err = null;
    try { decodeDeck(input); } catch (e) { err = e; }
    assert.ok(err, `應丟錯: ${input}`);
    assert.equal(err.code, expectCode, `${input} 分類`);
    const friendly = friendlyDeckImportError(err);
    assert.ok(friendly.length > 20 && /請/.test(friendly), '白話訊息應含修復建議');
    assert.equal(classifyDeckCodeError(err).code, expectCode);
  }
  assert.equal(classifyDeckCodeError(new Error('未知錯誤')).code, 'unknown');
  const deckUI = read('client/js/deckUI.js');
  assert.ok(deckUI.includes('friendlyDeckImportError'), 'deckUI 匯入錯誤應白話化');
  ok('匯入錯誤：五分類白話說明＋換行容錯');
}

// 5. 長按偵測：短按不觸發、長按觸發、移動取消
{
  assert.equal(LONG_PRESS_MS, 500);
  const fakeEl = () => {
    const handlers = {};
    return {
      handlers,
      addEventListener: (t, fn) => { (handlers[t] = handlers[t] || []).push(fn); },
      removeEventListener: () => {},
      fire: (t, ev = {}) => (handlers[t] || []).forEach((fn) => fn({ button: 0, clientX: 0, clientY: 0, ...ev })),
    };
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  let fired = 0;
  const el1 = fakeEl();
  attachLongPress(el1, () => fired++, { ms: 20 });
  el1.fire('pointerdown');
  el1.fire('pointerup'); // 短按放開
  await wait(40);
  assert.equal(fired, 0, '短按不應觸發長按');

  const el2 = fakeEl();
  attachLongPress(el2, () => fired++, { ms: 20 });
  el2.fire('pointerdown');
  await wait(40);
  assert.equal(fired, 1, '按住超過門檻應觸發');

  const el3 = fakeEl();
  attachLongPress(el3, () => fired++, { ms: 20 });
  el3.fire('pointerdown');
  el3.fire('pointermove', { clientX: 60, clientY: 0 }); // 捲動
  await wait(40);
  assert.equal(fired, 1, '移動（捲動）應取消長按');

  const cv = read('client/js/cardView.js');
  assert.ok(cv.includes('quickAdd') && cv.includes('contextmenu') && cv.includes('suppressNextClick'),
    '點卡快速加入＋長按/右鍵放大＋吞掉補送 click');
  const cardsUI = read('client/js/cardsUI.js');
  assert.ok(cardsUI.includes('quickAdd: !!editingId') && cardsUI.includes('showAddToast'));
  const deckUI = read('client/js/deckUI.js');
  assert.ok(deckUI.includes('dc-thumb') && deckUI.includes("cardArtHtml(card, { small: true, priority: 'low' })"),
    '牌組清單卡圖小圖');
  assert.ok(deckUI.includes('analysisHtml(deck)') && deckUI.includes('aria-live'),
    '費用曲線分析隨 renderEditor 即時更新');
  ok('牌組手感：長按 500ms/右鍵放大、點卡快速加入、小圖、曲線即時');
}

// 6. 對手思考中 + 重連橫幅純函式
{
  const base = { winner: null, activePlayerIndex: 1, pendingAttack: null, pendingEffectChoice: null, pendingBurstHint: null };
  assert.equal(opponentThinking(base, 0), true, '對手回合思考中');
  assert.equal(opponentThinking({ ...base, activePlayerIndex: 0 }, 0), false, '我的回合不顯示');
  assert.equal(opponentThinking({ ...base, winner: 0 }, 0), false, '結束不顯示');
  // 我要攔截（對手攻擊、block 階段）→ 輪到我，不顯示思考中
  assert.equal(opponentThinking({ ...base, pendingAttack: { flashPhase: 'block' } }, 0), false);
  // 我攻擊、對手攔截決定 → 對手思考中
  assert.equal(opponentThinking({ ...base, activePlayerIndex: 0, pendingAttack: { flashPhase: 'block' } }, 0), true);
  // Flash 優先權在對手 → 思考中；在我 → 不顯示
  assert.equal(opponentThinking({ ...base, pendingAttack: { flashPhase: 'preBlock', flashPriority: 1 } }, 0), true);
  assert.equal(opponentThinking({ ...base, pendingAttack: { flashPhase: 'preBlock', flashPriority: 0 } }, 0), false);
  // 效果選目標：對手選 → 思考中；我選 → 不顯示
  assert.equal(opponentThinking({ ...base, pendingEffectChoice: { playerIdx: 1 } }, 0), true);
  assert.equal(opponentThinking({ ...base, pendingEffectChoice: { playerIdx: 0 } }, 0), false);

  assert.match(reconnectBanner('reconnecting', { attempt: 2, maxAttempts: 5 }).text, /重連中（第 2\/5 次）/);
  assert.equal(reconnectBanner('reconnected').kind, 'ok');
  assert.match(reconnectBanner('failed').text, /重連失敗/);
  assert.match(reconnectBanner('opponent-disconnected', { graceMs: 600000 }).text, /對手斷線.*10 分鐘/);
  assert.equal(reconnectBanner('opponent-reconnected').kind, 'ok');
  assert.equal(reconnectBanner(null), null);

  const play = read('client/js/playUI.js');
  assert.ok(play.includes('conn-banner') && play.includes('opp-thinking'), '盤面橫幅＋思考指示');
  assert.ok(play.includes("confirm('確定要投降嗎？"), '投降按鈕加確認');
  assert.ok(play.includes('daily-challenge') && play.includes('recordDailyResult'), '每日挑戰入口＋記錄');
  const stats = read('client/js/statsUI.js');
  assert.ok(stats.includes('dailySectionHtml') && stats.includes('連勝'), '戰績頁今日狀態與連勝');
  ok('線上 UX 純函式：思考指示/橫幅文案/投降確認/每日入口');
}

// 7. 投降引擎行為
{
  const g = new Game([starters[0], starters[1]], db);
  g.start();
  g.surrender(0);
  assert.equal(g.winner, 1);
  assert.ok(g.log.some((e) => e.type === 'surrender' && e.player === 0));
  assert.throws(() => g.surrender(1), /已經結束/);
  ok('投降：對手獲勝＋log＋結束後不可再投降');
}

// 8. 線上 rematch 協定 + 投降 action（真伺服器）
const PORT = 18772;
const server = spawn(process.execPath, [join(__dirname, '../src/index.js')], {
  env: { ...process.env, PORT: String(PORT), RECONNECT_GRACE_MS: '3000' },
  stdio: 'ignore',
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await wait(1600);
function client() {
  const ws = new WebSocket(`ws://localhost:${PORT}`);
  const queue = [];
  const waiters = [];
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    const waiter = waiters.find((w) => w.type === msg.type);
    if (waiter) {
      waiters.splice(waiters.indexOf(waiter), 1);
      waiter.resolve(msg);
    } else queue.push(msg);
  });
  return {
    ws,
    ready: new Promise((resolve) => ws.on('open', resolve)),
    send: (obj) => ws.send(JSON.stringify(obj)),
    next: (type, timeoutMs = 3000) => {
      const found = queue.findIndex((m) => m.type === type);
      if (found !== -1) return Promise.resolve(queue.splice(found, 1)[0]);
      return new Promise((resolve, reject) => {
        const waiter = { type, resolve };
        waiters.push(waiter);
        setTimeout(() => reject(new Error(`timeout waiting ${type}`)), timeoutMs);
      });
    },
    hasQueued: (type) => queue.some((m) => m.type === type),
  };
}

try {
  const a = client(); await a.ready;
  a.send({ type: 'create_room', deck: starters[0] });
  const created = await a.next('room_created');
  const b = client(); await b.ready;
  b.send({ type: 'join_room', code: created.code, deck: starters[1] });
  await b.next('joined');
  const stateA = await a.next('state');
  await b.next('state');
  assert.equal(stateA.state.winner, null);

  // 對局未結束不能 rematch
  a.send({ type: 'rematch' });
  const err1 = await a.next('error');
  assert.match(err1.message, /尚未結束/);
  ok('rematch：對局未結束擋下');

  // A 投降（非自己回合也可）→ B 獲勝，雙方收到結束 state
  a.send({ type: 'action', name: 'surrender', payload: {} });
  const endA = await a.next('state');
  const endB = await b.next('state');
  assert.equal(endA.state.winner, 1);
  assert.equal(endB.state.winner, 1);
  assert.ok(endB.state.recentLog.some((e) => e.type === 'surrender'));
  ok('線上投降：server 判定對手獲勝');

  // 結束後不能再投降
  b.send({ type: 'action', name: 'surrender', payload: {} });
  assert.match((await b.next('error')).message, /已經結束/);

  // A 邀請再戰 → A waiting、B requested；B 婉拒 → A declined
  a.send({ type: 'rematch' });
  await a.next('rematch_waiting');
  const requested = await b.next('rematch_requested');
  assert.equal(requested.from, 0);
  b.send({ type: 'rematch_decline' });
  await a.next('rematch_declined');
  ok('rematch：邀請/等待/婉拒');

  // 再次邀請，B 同意 → 雙方 rematch_started 且先後攻交換（A 變 player 1）
  a.send({ type: 'rematch' });
  await a.next('rematch_waiting');
  await b.next('rematch_requested');
  b.send({ type: 'rematch' });
  const startedA = await a.next('rematch_started');
  const startedB = await b.next('rematch_started');
  assert.equal(startedA.playerIndex, 1, '再戰交換先後攻：原房主變後攻');
  assert.equal(startedB.playerIndex, 0);
  assert.ok(startedA.token && startedB.token && startedA.token !== startedB.token);
  const newA = await a.next('state');
  const newB = await b.next('state');
  assert.equal(newA.state.winner, null, '新局未結束');
  assert.equal(newA.state.turnNumber, 1);
  assert.equal(newB.state.activePlayerIndex, 0);
  assert.ok(newB.state.pendingFirstPlayer, '新局先猜拳決定先後攻（批次38）');
  ok('rematch：雙方同意開新局＋交換先後攻＋新 token');

  // 批次38：猜拳（B石頭勝A剪刀）→B選先攻，選完先後攻才發手牌
  b.send({ type: 'action', name: 'rps', payload: { choice: 'rock' } });
  await a.next('state'); await b.next('state');
  a.send({ type: 'action', name: 'rps', payload: { choice: 'scissors' } });
  await a.next('state'); await b.next('state');
  b.send({ type: 'action', name: 'choose-first', payload: { first: 'me' } });
  const dealtB = await b.next('state'); await a.next('state');
  assert.ok(dealtB.state.players[0].hand.every((id) => id !== null), '選完先後攻才發手牌');
  assert.ok(dealtB.state.players[1].hand.every((id) => id === null));
  ok('rematch 後新局猜拳選先攻（批次38）');

  // 批次36：新局開啟官方重抽，兩邊（先攻B→後攻A）各決定一次（都保留手牌）
  // 才會離開 pendingMulligan、真正進入開始步驟，之後才能推進步驟。
  assert.equal(dealtB.state.pendingMulligan?.playerIdx, 0, '新局先攻（B）先決定重抽');
  b.send({ type: 'action', name: 'mulligan', payload: { redraw: false } });
  await a.next('state'); await b.next('state');
  a.send({ type: 'action', name: 'mulligan', payload: { redraw: false } });
  const afterMulliganA = await a.next('state');
  await b.next('state');
  assert.equal(afterMulliganA.state.pendingMulligan, null, '雙方決定完畢後離開重抽階段');
  ok('rematch 後新局重抽（先攻→後攻）');

  // 新局可正常操作：B（player 0）推進步驟，A 收到新 state
  b.send({ type: 'action', name: 'next-step', payload: {} });
  const afterStep = await a.next('state');
  assert.ok(afterStep.state.step !== newA.state.step || afterStep.state.turnNumber !== 1);
  ok('rematch 後新局可正常進行');

  a.ws.close();
  b.ws.close();
} finally {
  server.kill();
}

console.log(`\ntest-improvements6-ui: ${passed} passed`);
