// 對局計時器（批次20，線上對戰用）：純邏輯、時間由呼叫端注入（now = ms），
// 不碰 DOM / setInterval，方便單元測試。playUI 以 server 推播的 state 推導
// 「現在輪到誰思考」，每秒 tick 更新顯示；不需 server 改動（舊 client 相容）。
//
// 計時模型：
//  - turnElapsed：本回合從開始到現在（換回合歸零）。
//  - segmentElapsed：目前這位「思考方」連續思考多久（換思考方歸零）。
//    思考方不只是回合玩家：Flash 優先權、攔截決定、效果選目標時是決策者。
//  - totals[2]：每方累計思考時間（segment 結束時入帳，snapshot 含進行中段）。
//  - 慢速提醒看 segmentElapsed：>60s 提醒（level 1）、>120s 強提醒（level 2）。
//    用 segment 而非 turnElapsed，避免對手想了 100 秒才攻擊、我一接手就被
//    強提醒。提醒僅提示、不強制判負，可關閉（關閉後同回合升到更高等級會再跳）。
//
// 限制：client 端推導，重連/中途觀戰加入時從加入當下起算（之前的累計未知），
// 雙方看到的數字可能差幾秒（各自收到 state 的時間不同）——僅供提醒參考。

export const SLOW_TURN_MS = 60_000;
export const VERY_SLOW_TURN_MS = 120_000;

export function createMatchTimer({ slowMs = SLOW_TURN_MS, verySlowMs = VERY_SLOW_TURN_MS } = {}) {
  return {
    slowMs,
    verySlowMs: Math.max(verySlowMs, slowMs),
    turnKey: null, // `${turnNumber}:${activePlayer}`，換回合偵測
    turnStartedAt: null,
    segmentPlayer: null, // 目前思考方（0/1），對局結束後 null
    segmentStartedAt: null,
    totals: [0, 0], // 已入帳的累計思考 ms
    finished: false,
    dismissedLevel: 0, // 本回合已關閉的提醒等級
    lastNow: null,
  };
}

function creditSegment(timer, now) {
  if (timer.segmentPlayer === null || timer.segmentStartedAt === null) return;
  const elapsed = Math.max(0, now - timer.segmentStartedAt);
  timer.totals[timer.segmentPlayer] += elapsed;
  timer.segmentStartedAt = now;
}

// 餵入最新 state 推導出的局面。view: { turnNumber, activePlayer, thinkingPlayer, winner }
// thinkingPlayer 省略時 = activePlayer。回傳 timer 本身（原地更新）。
export function timerObserve(timer, view, now) {
  const at = Number.isFinite(now) ? now : Date.now();
  if (timer.finished) return timer; // 結束後凍結，後續 observe 不再推動數字
  timer.lastNow = at;
  const turnKey = `${view.turnNumber ?? 0}:${view.activePlayer ?? 0}`;
  const thinking = view.thinkingPlayer ?? view.activePlayer ?? 0;

  if (timer.turnKey === null) {
    timer.turnKey = turnKey;
    timer.turnStartedAt = at;
    timer.segmentPlayer = thinking;
    timer.segmentStartedAt = at;
  } else if (turnKey !== timer.turnKey) {
    creditSegment(timer, at);
    timer.turnKey = turnKey;
    timer.turnStartedAt = at;
    timer.segmentPlayer = thinking;
    timer.segmentStartedAt = at;
    timer.dismissedLevel = 0;
  } else if (thinking !== timer.segmentPlayer) {
    creditSegment(timer, at);
    timer.segmentPlayer = thinking;
    timer.segmentStartedAt = at;
    timer.dismissedLevel = 0;
  }

  if (view.winner !== null && view.winner !== undefined) {
    creditSegment(timer, at);
    timer.finished = true;
    timer.segmentPlayer = null;
    timer.segmentStartedAt = null;
  }
  return timer;
}

export function slowLevelFor(timer, segmentElapsedMs) {
  if (segmentElapsedMs >= timer.verySlowMs) return 2;
  if (segmentElapsedMs >= timer.slowMs) return 1;
  return 0;
}

// 目前顯示用快照：totals 含進行中 segment；finished 後數字凍結。
export function timerSnapshot(timer, now) {
  const at = Number.isFinite(now) ? now : (timer.lastNow ?? Date.now());
  const segmentElapsedMs = timer.segmentPlayer === null || timer.segmentStartedAt === null
    ? 0
    : Math.max(0, at - timer.segmentStartedAt);
  const totalsMs = [timer.totals[0], timer.totals[1]];
  if (timer.segmentPlayer !== null) totalsMs[timer.segmentPlayer] += segmentElapsedMs;
  return {
    turnElapsedMs: timer.turnStartedAt === null
      ? 0
      : Math.max(0, (timer.finished ? (timer.lastNow ?? at) : at) - timer.turnStartedAt),
    segmentElapsedMs,
    totalsMs,
    thinkingPlayer: timer.segmentPlayer,
    slowLevel: timer.finished ? 0 : slowLevelFor(timer, segmentElapsedMs),
    finished: timer.finished,
  };
}

// 輪到自己思考且超時才提醒；已關閉同等級不重跳，升到強提醒會再跳。
// myIndex 為 null（觀戰）永遠不提醒。回傳 null 或 { level, segmentElapsedMs, text }。
export function slowReminder(timer, now, myIndex) {
  if (myIndex === null || myIndex === undefined || timer.finished) return null;
  if (timer.segmentPlayer !== myIndex) return null;
  const snap = timerSnapshot(timer, now);
  if (snap.slowLevel === 0 || snap.slowLevel <= timer.dismissedLevel) return null;
  return {
    level: snap.slowLevel,
    segmentElapsedMs: snap.segmentElapsedMs,
    text: snap.slowLevel >= 2
      ? `⏰ 你已思考 ${formatClock(snap.segmentElapsedMs)}，對手還在等你——不用慌，但可以考慮先做決定（僅提醒，不會判負）`
      : `⏳ 你已思考 ${formatClock(snap.segmentElapsedMs)}，慢慢來，記得對手在等（僅提醒，不會判負）`,
  };
}

// 關閉目前提醒（記錄已關閉等級；之後升到更高等級仍會提醒）。
export function timerDismiss(timer, now) {
  const snap = timerSnapshot(timer, now);
  timer.dismissedLevel = Math.max(timer.dismissedLevel, snap.slowLevel);
  return timer;
}

// mm:ss（超過 1 小時顯示 h:mm:ss）。負值/非數字當 0。
export function formatClock(ms) {
  const totalSec = Math.floor(Math.max(0, Number.isFinite(ms) ? ms : 0) / 1000);
  const sec = totalSec % 60;
  const min = Math.floor(totalSec / 60) % 60;
  const hour = Math.floor(totalSec / 3600);
  const mm = hour > 0 ? String(min).padStart(2, '0') : String(min).padStart(2, '0');
  const ss = String(sec).padStart(2, '0');
  return hour > 0 ? `${hour}:${mm}:${ss}` : `${mm}:${ss}`;
}

// 從線上 state 推導思考方：效果選目標 > Flash 優先權 > 攔截決定 > 回合玩家。
// state 為 server getState 快照（playUI 的 net.lastState）。
export function thinkingPlayerOf(state) {
  if (!state) return 0;
  if (state.winner !== null && state.winner !== undefined) return state.activePlayerIndex;
  if (state.pendingEffectChoice && Number.isInteger(state.pendingEffectChoice.playerIdx)) {
    return state.pendingEffectChoice.playerIdx;
  }
  const pa = state.pendingAttack;
  if (pa) {
    if (['preBlock', 'postBlock'].includes(pa.flashPhase) && Number.isInteger(pa.flashPriority)) {
      return pa.flashPriority;
    }
    if (pa.flashPhase === 'block') return state.activePlayerIndex === 0 ? 1 : 0;
  }
  return state.activePlayerIndex;
}
