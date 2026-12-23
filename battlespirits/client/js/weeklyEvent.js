// 限時活動模式（批次19）：每週特殊規則對戰。
// 規則依 ISO 週鍵確定性輪替（同一週所有人看到同一條、下週自動換），
// 不用伺服器、不用隨機抽選。特殊條件只改開局狀態（生命/儲備/起始手牌/
// 回合上限判定），不改引擎規則本身，雙方同等適用（回合上限以生命多寡判定）。
// 本週戰績存 localStorage（嘗試/勝利/首勝），跨週保留最近 26 週；
// 批次20 起隨同步碼 profile 雲端備份（profileSync weeklyEvent 欄位，
// 同週 attempts/wins 取 max 合併、首勝取最早），活動成就由紀錄推導
// （achievements.js weeklyEventMetrics）。
import { weekKeyOf, isWeekKey, weekRange, weekLabel, weekDaysLeft } from './weeklyPass.js';

export const WEEKLY_EVENT_KEY = 'bs_weekly_event_v1';
export const MAX_WEEKLY_EVENT_HISTORY = 26;

export const WEEKLY_EVENT_RULES = [
  {
    id: 'core-surge', icon: '💎', name: '核心湧泉',
    desc: '雙方起始可用核心 +2，開局就能召喚大怪，節奏大幅加快。',
    special: { reserveBonus: 2 },
  },
  {
    id: 'blitz', icon: '⚡', name: '閃電戰',
    desc: '雙方起始生命只有 3 點，一次雙符號攻擊就可能分出勝負。',
    special: { life: 3 },
  },
  {
    id: 'marathon', icon: '🛡️', name: '耐力戰',
    desc: '雙方起始生命 8 點，慢慢累積場面優勢的長盤對局。',
    special: { life: 8 },
  },
  {
    id: 'big-hand', icon: '🃏', name: '起手豐盛',
    desc: '雙方起始手牌 +2 張，組牌的配合更容易湊齊。',
    special: { extraDraw: 2 },
  },
  {
    id: 'sudden-death', icon: '⏱️', name: '限時決戰',
    desc: '第 14 回合結束時若未分勝負，生命較多的一方獲勝（平手判玩家敗）。',
    special: { turnLimit: 14 },
  },
  {
    id: 'rich-start', icon: '🌈', name: '富足開局',
    desc: '雙方起始可用核心 +1、起始手牌 +1 張，全面加速的歡樂規則。',
    special: { reserveBonus: 1, extraDraw: 1 },
  },
];

// 週鍵 -> 穩定序號（同週不變、相鄰週遞增），供規則/預組/難度輪替。
export function weekSerial(weekKey) {
  if (!isWeekKey(weekKey)) return 0;
  // 週一日期 -> 距 epoch 的週數（相鄰週恰差 1，跨年也不跳號）
  const d = new Date(`${weekKey}T12:00:00Z`);
  return Math.floor(d.getTime() / (7 * 24 * 3600 * 1000));
}

/**
 * 本週活動計畫：規則、AI 預組、AI 難度都由週序號決定。
 * starters 為預組清單（優先標準+永恆正式預組，示範預組不進活動）。
 */
export function weeklyEventPlan(weekKey = weekKeyOf(), starters = []) {
  const serial = weekSerial(weekKey);
  const rule = WEEKLY_EVENT_RULES[serial % WEEKLY_EVENT_RULES.length];
  const official = (Array.isArray(starters) ? starters : [])
    .filter((s) => s && (s.group === 'standard' || s.group === 'eternal'));
  const pool = official.length ? official : (Array.isArray(starters) ? starters : []);
  const aiDeck = pool.length ? pool[serial % pool.length] : null;
  // 難度每三週輪替 normal/hard/hard，讓活動有挑戰但不每週都最難。
  const difficulty = serial % 3 === 0 ? 'normal' : 'hard';
  const range = weekRange(weekKey);
  return {
    weekKey,
    serial,
    rule,
    aiDeck,
    difficulty,
    label: weekLabel(weekKey),
    range,
    daysLeft: weekDaysLeft(),
  };
}

/** 套用本週特殊規則到已 start() 的 game（雙方同等）。回傳實際套用值。 */
export function applyWeeklyEventScenario(game, rule) {
  if (!game?.players?.[0] || !game?.players?.[1] || !rule) return null;
  const sp = rule.special || {};
  const applied = { ruleId: rule.id };
  for (const p of game.players) {
    if (Number.isFinite(sp.life)) p.life = Math.min(10, Math.max(1, Math.floor(sp.life)));
    if (Number.isFinite(sp.reserveBonus)) {
      p.reserve = Math.max(0, p.reserve + Math.floor(sp.reserveBonus));
    }
    if (Number.isFinite(sp.extraDraw) && sp.extraDraw > 0) {
      const n = Math.min(Math.floor(sp.extraDraw), p.deck.length);
      for (let i = 0; i < n; i++) p.hand.push(p.deck.pop());
      applied.extraDraw = n;
    }
  }
  if (Number.isFinite(sp.life)) applied.life = game.players[0].life;
  if (Number.isFinite(sp.reserveBonus)) applied.reserve = game.players[0].reserve;
  game.log?.push({ type: 'weekly-event-start', ruleId: rule.id, turnLimit: sp.turnLimit || null });
  return applied;
}

/**
 * 回合上限判定（限時決戰）：turnNumber 超過上限且未分勝負時，
 * 生命多者勝；平手判玩家（index 0）敗，避免無限拖局。
 */
export function checkWeeklyEventTurnLimit(game, rule) {
  const limit = rule?.special?.turnLimit;
  if (!game || !Number.isFinite(limit) || game.winner !== null) return false;
  if (game.turnNumber <= limit) return false;
  const [a, b] = game.players;
  const winner = a.life > b.life ? 0 : 1;
  const reason = `限時活動回合上限 ${limit} 回合已到，依生命判定（${a.life} : ${b.life}）`;
  if (typeof game._endGame === 'function') game._endGame(winner, reason);
  else {
    game.winner = winner;
    game.log?.push({ type: 'game-end', winner, reason });
  }
  return true;
}

// ---- 本週戰績（本機）----
function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function sanitizeWeeklyEventRecords(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [key, v] of Object.entries(raw)) {
    if (!isWeekKey(key) || !v || typeof v !== 'object') continue;
    const attempts = Math.max(0, Math.floor(Number(v.attempts) || 0));
    const wins = Math.min(attempts, Math.max(0, Math.floor(Number(v.wins) || 0)));
    out[key] = {
      attempts,
      wins,
      ruleId: typeof v.ruleId === 'string' ? v.ruleId.slice(0, 40) : null,
      firstWinAt: Number.isFinite(v.firstWinAt) && v.firstWinAt > 0 ? v.firstWinAt : null,
    };
  }
  // 只留最近 26 週（週鍵字典序即時間序）
  const keys = Object.keys(out).sort();
  for (const key of keys.slice(0, Math.max(0, keys.length - MAX_WEEKLY_EVENT_HISTORY))) {
    delete out[key];
  }
  return out;
}

export function loadWeeklyEventRecords(storage = defaultStorage()) {
  if (!storage) return {};
  try {
    return sanitizeWeeklyEventRecords(JSON.parse(storage.getItem(WEEKLY_EVENT_KEY) || 'null'));
  } catch {
    return {};
  }
}

export function recordWeeklyEventResult({ weekKey, ruleId, won } = {}, storage = defaultStorage(), now = Date.now()) {
  const records = loadWeeklyEventRecords(storage);
  if (!isWeekKey(weekKey)) return { records, record: null, firstWin: false };
  const prev = records[weekKey] || { attempts: 0, wins: 0, ruleId: null, firstWinAt: null };
  const firstWin = won === true && !prev.firstWinAt;
  const record = {
    attempts: prev.attempts + 1,
    wins: prev.wins + (won ? 1 : 0),
    ruleId: typeof ruleId === 'string' ? ruleId : prev.ruleId,
    firstWinAt: firstWin ? now : prev.firstWinAt,
  };
  records[weekKey] = record;
  const clean = sanitizeWeeklyEventRecords(records);
  if (storage) {
    try { storage.setItem(WEEKLY_EVENT_KEY, JSON.stringify(clean)); } catch { /* 配額滿不影響對局 */ }
  }
  return { records: clean, record, firstWin };
}

export function weeklyEventSummary(records, weekKey = weekKeyOf()) {
  const r = sanitizeWeeklyEventRecords(records)[weekKey] || null;
  if (!r || !r.attempts) return { played: false, attempts: 0, wins: 0, cleared: false, text: '本週尚未挑戰' };
  return {
    played: true,
    attempts: r.attempts,
    wins: r.wins,
    cleared: r.wins > 0,
    text: r.wins > 0
      ? `✅ 本週已通關（${r.wins} 勝 / ${r.attempts} 場）`
      : `⏳ 本週挑戰 ${r.attempts} 場，尚未獲勝`,
  };
}

/** 整包取代本機活動戰績（雲端合併結果寫回用；profile.js 直接寫鍵，
 *  本函式供其他 UI/測試使用）。回傳清理後的紀錄。 */
export function replaceWeeklyEventRecords(records, storage = defaultStorage()) {
  const clean = sanitizeWeeklyEventRecords(records);
  if (storage) {
    try { storage.setItem(WEEKLY_EVENT_KEY, JSON.stringify(clean)); } catch { /* 配額滿不擋同步流程 */ }
  }
  return clean;
}

/**
 * 活動戰績總覽（純函式）：參與週數、通關週數（wins>0）、累計嘗試/勝場、
 * 單週最佳勝場、最早首勝時間。成就指標由 achievements.js 另行推導
 * （避免成就模組 import 本檔連帶 weeklyPass 進首屏），兩邊口徑一致、
 * 由批次20 測試交叉驗證。注意 26 週上限：更舊週被修剪後總覽只算
 * 保留範圍內（成就同理，見 achievements.js 說明）。
 */
export function weeklyEventTotals(records) {
  const clean = sanitizeWeeklyEventRecords(records);
  const list = Object.values(clean);
  const firstWinAts = list.map((r) => r.firstWinAt).filter((t) => t !== null);
  return {
    weeks: list.length,
    clearedWeeks: list.filter((r) => r.wins > 0).length,
    attempts: list.reduce((sum, r) => sum + r.attempts, 0),
    wins: list.reduce((sum, r) => sum + r.wins, 0),
    bestWeekWins: list.reduce((max, r) => Math.max(max, r.wins), 0),
    firstWinAt: firstWinAts.length ? Math.min(...firstWinAts) : null,
  };
}
