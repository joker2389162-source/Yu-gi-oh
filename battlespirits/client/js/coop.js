// 雙人合作 2v2 接力（批次14）：兩位人類玩家各一副牌組，依序對 AI 兩副。
//
// 規則（純邏輯，無 DOM；UI 由 app.js/playUI.js 接線）：
// - 第 1 場：玩家1 的牌組 vs AI 第 1 副；第 2 場：玩家2 的牌組 vs AI 第 2 副。
// - 共享團隊分數，計分（每場雙方都可能得分）：
//     勝方 +3 分。
//     敗方依「勝方剩餘生命」拿安慰分：勝方只剩 1 生命（險勝）→ 敗方 +2；
//     勝方剩 2 生命 → 敗方 +1；勝方剩 3 以上（大勝）→ 敗方 +0。
//     剩餘生命未提供（null/undefined）視為大勝，敗方 +0。
//   兩場打完比較總分：團隊分 > AI 分 = 團隊勝；< = 團隊敗；= = 平手。
//   （兩場全勝必勝、兩場全敗必敗；一勝一敗時由兩場的接近程度決定，
//     兩場都險勝/都大勝時平手——鼓勵落敗的那場也要把 AI 生命壓低。）
// - solo=true：一人操控兩副牌組，規則完全相同，僅標籤/摘要文字不同。
// - session 狀態可 JSON 序列化；recordLegResult 回傳新物件，不改原物件。
// - 歷史存 localStorage（bs_coop_history_v1，上限 50 筆，最新在前），
//   storage 可注入假物件供 Node 測試（同 tournament.js 風格）。

export const COOP_HISTORY_KEY = 'bs_coop_history_v1';
export const COOP_CURRENT_KEY = 'bs_coop_current_v1';
export const MAX_COOP_HISTORY = 50;
export const COOP_LEG_COUNT = 2;
export const COOP_DIFFICULTIES = ['easy', 'normal', 'hard'];
export const COOP_DIFFICULTY_LABELS = { easy: '簡單', normal: '普通', hard: '困難' };

// 計分常數（UI 說明文案可直接引用，避免數字寫死兩處）。
export const COOP_SCORING = {
  winPoints: 3,
  // 敗方安慰分：以勝方剩餘生命為鍵，3 以上（或未知）為 0。
  consolationByWinnerLifeLeft: { 1: 2, 2: 1 },
};

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null; // 隱私模式等存取 localStorage 直接拋錯的環境
  }
}

const cleanText = (v, fallback) => (typeof v === 'string' && v.trim() ? v.trim() : fallback);
const cleanId = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

function coopError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

// 單場計分（純函式）：winner 'human'|'ai'，lifeLeft 為雙方剩餘生命。
// 回 { humanPoints, aiPoints }。winner 不合法丟錯（呼叫端程式錯誤不該靜默）。
export function coopLegPoints({ winner, humanLifeLeft = null, aiLifeLeft = null } = {}) {
  if (winner !== 'human' && winner !== 'ai') {
    throw coopError('bad-winner', "合作接力每場 winner 必須是 'human' 或 'ai'");
  }
  const winnerLifeLeft = winner === 'human' ? humanLifeLeft : aiLifeLeft;
  const life = Number.isFinite(winnerLifeLeft) ? Math.max(0, Math.floor(winnerLifeLeft)) : null;
  const consolation = life === null
    ? 0
    : (COOP_SCORING.consolationByWinnerLifeLeft[life] ?? 0);
  return winner === 'human'
    ? { humanPoints: COOP_SCORING.winPoints, aiPoints: consolation }
    : { humanPoints: consolation, aiPoints: COOP_SCORING.winPoints };
}

// 建立合作接力 session。
// players: [{ name, deckId, deckName } x2]（第 i 位打第 i 場）
// aiDecks: [{ deckId, deckName } x2]（第 i 副是第 i 場的 AI 對手）
// solo: true = 一人操控兩副（僅標籤差異，players 仍傳兩筆，name 可同名）。
// now 可注入（測試固定時間）。
export function createCoopSession({
  players, aiDecks, difficulty = 'normal', solo = false, now = new Date(),
} = {}) {
  if (!Array.isArray(players) || players.length !== COOP_LEG_COUNT) {
    throw coopError('bad-players', '合作接力需要恰好 2 位玩家（各一副牌組）');
  }
  if (!Array.isArray(aiDecks) || aiDecks.length !== COOP_LEG_COUNT) {
    throw coopError('bad-ai-decks', '合作接力需要恰好 2 副 AI 牌組');
  }
  const when = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const cleanPlayers = players.map((p, i) => ({
    name: cleanText(p?.name, solo ? '你' : `玩家${i + 1}`),
    deckId: cleanId(p?.deckId),
    deckName: cleanText(p?.deckName, '未命名牌組'),
  }));
  const cleanAiDecks = aiDecks.map((d, i) => ({
    deckId: cleanId(d?.deckId),
    deckName: cleanText(d?.deckName, `AI 牌組${i + 1}`),
  }));
  const legs = cleanPlayers.map((p, i) => ({
    index: i,
    playerIndex: i,
    aiIndex: i,
    playerName: p.name,
    deckId: p.deckId,
    deckName: p.deckName,
    aiDeckId: cleanAiDecks[i].deckId,
    aiDeckName: cleanAiDecks[i].deckName,
    status: 'pending', // 'pending' | 'done'
    result: null, // { winner, humanLifeLeft, aiLifeLeft, turns, humanPoints, aiPoints, finishedAt }
  }));
  return {
    version: 1,
    id: `coop_${when.getTime().toString(36)}_${Math.floor(Math.random() * 1e9).toString(36)}`,
    createdAt: when.toISOString(),
    difficulty: COOP_DIFFICULTIES.includes(difficulty) ? difficulty : 'normal',
    solo: !!solo,
    players: cleanPlayers,
    aiDecks: cleanAiDecks,
    legs,
    teamScore: 0,
    aiScore: 0,
    status: 'in-progress', // 'in-progress' | 'finished'
    outcome: null, // null | 'win' | 'loss' | 'draw'（團隊視角）
    finishedAt: null,
  };
}

// 下一場待打的接力場次（副本，含中文 label 供 UI 直接顯示）；打完回 null。
export function currentLeg(session) {
  if (!session || !Array.isArray(session.legs)) return null;
  const leg = session.legs.find((l) => l && l.status !== 'done');
  if (!leg) return null;
  const who = session.solo ? `${leg.playerName}（單人操控第 ${leg.index + 1} 副）` : leg.playerName;
  return {
    ...leg,
    label: `第 ${leg.index + 1} 場：${who}「${leg.deckName}」vs AI「${leg.aiDeckName}」`,
  };
}

// 記錄目前場次結果，回傳新 session（不可變：原物件不被修改）。
// result: { winner: 'human'|'ai', humanLifeLeft, aiLifeLeft, turns }
// - 已結束的 session 重複呼叫 → 原樣回傳副本（冪等，防結束事件重複觸發）。
// - winner 不合法 → 丟錯（code 'bad-winner'）。
// 兩場都打完時結算 outcome 與 finishedAt。
export function recordLegResult(session, result = {}, now = new Date()) {
  if (!session || !Array.isArray(session.legs)) {
    throw coopError('bad-session', '合作接力 session 不存在或格式錯誤');
  }
  const next = JSON.parse(JSON.stringify(session));
  const leg = next.legs.find((l) => l && l.status !== 'done');
  if (!leg) return next; // 已打完：冪等
  const points = coopLegPoints(result); // winner 不合法在此丟錯
  const when = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const cleanLife = (v) => (Number.isFinite(v) ? Math.max(0, Math.floor(v)) : null);
  leg.status = 'done';
  leg.result = {
    winner: result.winner,
    humanLifeLeft: cleanLife(result.humanLifeLeft),
    aiLifeLeft: cleanLife(result.aiLifeLeft),
    turns: Number.isFinite(result.turns) && result.turns > 0 ? Math.floor(result.turns) : null,
    humanPoints: points.humanPoints,
    aiPoints: points.aiPoints,
    finishedAt: when.toISOString(),
  };
  next.teamScore = next.legs.reduce((s, l) => s + (l.result?.humanPoints || 0), 0);
  next.aiScore = next.legs.reduce((s, l) => s + (l.result?.aiPoints || 0), 0);
  if (next.legs.every((l) => l.status === 'done')) {
    next.status = 'finished';
    next.outcome = next.teamScore > next.aiScore ? 'win'
      : next.teamScore < next.aiScore ? 'loss' : 'draw';
    next.finishedAt = when.toISOString();
  }
  return next;
}

const OUTCOME_LABELS = { win: '團隊勝利', loss: '團隊落敗', draw: '平手' };

// 中文摘要＋狀態（UI 直接顯示 text，其餘欄位供按鈕/徽章邏輯用）。
export function coopSummary(session) {
  if (!session || !Array.isArray(session.legs)) {
    return {
      status: 'none', outcome: null, outcomeLabel: null,
      teamScore: 0, aiScore: 0, legsPlayed: 0, legsTotal: COOP_LEG_COUNT,
      nextLeg: null, text: '尚未開始合作接力。',
    };
  }
  const legsPlayed = session.legs.filter((l) => l?.status === 'done').length;
  const nextLeg = currentLeg(session);
  const modeLabel = session.solo ? '單人操控兩副' : '雙人合作';
  const diffLabel = COOP_DIFFICULTY_LABELS[session.difficulty] || session.difficulty;
  const legLines = session.legs.map((leg) => {
    if (leg.status !== 'done' || !leg.result) {
      return `第 ${leg.index + 1} 場：${leg.playerName}「${leg.deckName}」vs AI「${leg.aiDeckName}」（未打）`;
    }
    const r = leg.result;
    const lifeText = r.humanLifeLeft !== null || r.aiLifeLeft !== null
      ? `，剩餘生命 ${r.humanLifeLeft ?? '—'}:${r.aiLifeLeft ?? '—'}` : '';
    return `第 ${leg.index + 1} 場：${leg.playerName}「${leg.deckName}」${r.winner === 'human' ? '勝' : '敗'}`
      + ` AI「${leg.aiDeckName}」${lifeText}（+${r.humanPoints} : +${r.aiPoints}）`;
  });
  const head = session.status === 'finished'
    ? `🤝 合作接力結束（${modeLabel}・AI ${diffLabel}）：${OUTCOME_LABELS[session.outcome] || ''} `
      + `${session.teamScore} : ${session.aiScore}`
    : `🤝 合作接力進行中（${modeLabel}・AI ${diffLabel}）：團隊 ${session.teamScore} : ${session.aiScore} AI，`
      + `已打 ${legsPlayed}/${COOP_LEG_COUNT} 場${nextLeg ? `，下一場 ${nextLeg.label}` : ''}`;
  return {
    status: session.status,
    outcome: session.outcome,
    outcomeLabel: session.outcome ? OUTCOME_LABELS[session.outcome] : null,
    teamScore: session.teamScore,
    aiScore: session.aiScore,
    legsPlayed,
    legsTotal: COOP_LEG_COUNT,
    nextLeg,
    text: [head, ...legLines].join('\n'),
  };
}

// ---- 歷史與進行中 session 的 storage ----

function historyEntryOf(session) {
  return {
    id: session.id,
    finishedAt: session.finishedAt,
    solo: !!session.solo,
    difficulty: session.difficulty,
    players: session.players,
    aiDecks: session.aiDecks,
    teamScore: session.teamScore,
    aiScore: session.aiScore,
    outcome: session.outcome,
    legs: session.legs.map((l) => ({
      index: l.index,
      playerName: l.playerName,
      deckName: l.deckName,
      aiDeckName: l.aiDeckName,
      result: l.result,
    })),
    text: coopSummary(session).text,
  };
}

export function loadCoopHistory(storage = defaultStorage()) {
  if (!storage) return [];
  try {
    const parsed = JSON.parse(storage.getItem(COOP_HISTORY_KEY) || 'null');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((e) => e && typeof e.id === 'string' && ['win', 'loss', 'draw'].includes(e.outcome))
      .slice(0, MAX_COOP_HISTORY);
  } catch {
    return [];
  }
}

// 把已結束的 session 記入歷史（同 id 去重、最新在前、上限 50）。
// 未結束的 session 不記（回 saved:false），避免半成品污染歷史。
// 回 { saved, history }。
export function saveCoopHistory(session, storage = defaultStorage()) {
  const history = loadCoopHistory(storage);
  if (!session || session.status !== 'finished' || !session.id) {
    return { saved: false, history };
  }
  if (history.some((e) => e.id === session.id)) return { saved: false, history };
  const next = [historyEntryOf(session), ...history].slice(0, MAX_COOP_HISTORY);
  if (!storage) return { saved: false, history: next };
  try {
    storage.setItem(COOP_HISTORY_KEY, JSON.stringify(next));
    return { saved: true, history: next };
  } catch {
    return { saved: false, history: next }; // 配額滿/隱私模式不影響對局
  }
}

export function clearCoopHistory(storage = defaultStorage()) {
  if (!storage) return false;
  try {
    storage.removeItem(COOP_HISTORY_KEY);
    return true;
  } catch {
    return false;
  }
}

// 進行中 session 的暫存（重新整理後可續打）；傳 null 清除。
export function saveCoopSession(session, storage = defaultStorage()) {
  if (!storage) return false;
  try {
    if (session) storage.setItem(COOP_CURRENT_KEY, JSON.stringify(session));
    else storage.removeItem(COOP_CURRENT_KEY);
    return true;
  } catch {
    return false;
  }
}

export function loadCoopSession(storage = defaultStorage()) {
  if (!storage) return null;
  try {
    const parsed = JSON.parse(storage.getItem(COOP_CURRENT_KEY) || 'null');
    if (!parsed || !Array.isArray(parsed.legs) || parsed.legs.length !== COOP_LEG_COUNT) return null;
    return parsed;
  } catch {
    return null;
  }
}
