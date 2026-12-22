// 每日挑戰：固定種子（日期 hash）每日一場 AI 對局。
//
// 設計原則（同 matchRecords.js）：純函式與 storage 分離，storage 可注入
// 假物件，方便在 Node 測試（server/scripts/test-improvements6-ui.mjs）。
// - 同一天（本機日期）所有人/每次開啟看到的指定預組、AI 預組、難度、
//   洗牌種子都相同：種子 = FNV-1a hash(日期字串)，預組/難度由 hash 輪替。
// - 種子傳給 Game({ seed })，引擎以 mulberry32 洗牌（見 shared/engine/game.js），
//   AI 的隨機決策也共用同一條亂數流，所以同一天重打開局手牌一致。
// - 每天只記「第一場完成」的結果（勝/敗）；同一天再打是練習，不覆寫、
//   不影響連勝。連勝 = 連續天數獲勝（今天還沒打時，連勝算到昨天為止，
//   不會因為還沒打就顯示歸零；今天輸了連勝歸零；中斷一天也歸零）。
// - 紀錄只存 localStorage，不上傳。

export const DAILY_CHALLENGE_KEY = 'bs_daily_challenge_v1';
export const DAILY_DIFFICULTIES = ['easy', 'normal', 'hard'];
export const DAILY_DIFFICULTY_LABELS = { easy: '簡單', normal: '普通', hard: '困難' };

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null; // 隱私模式等存取 localStorage 直接拋錯的環境
  }
}

// 本機日期鍵 YYYY-MM-DD（用本機時區，午夜換日跟玩家體感一致）。
export function dateKeyOf(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
export function isDateKey(v) {
  return typeof v === 'string' && DATE_KEY_RE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
}

// 日期鍵加減天數（用 UTC 計算避免夏令時間位移）。
export function shiftDateKey(key, deltaDays) {
  if (!isDateKey(key)) return null;
  const t = Date.parse(`${key}T00:00:00Z`) + deltaDays * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}

// FNV-1a 32-bit：簡單、穩定、跨裝置一致（不依賴 Math.random / Date.now）。
export function hashString(str) {
  let h = 0x811c9dc5;
  const s = String(str ?? '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// 每日種子：同一天永遠同一個 uint32，不同天（幾乎）不同。
export function seedForDate(dateKey) {
  return hashString(`bs-daily:${dateKey}`);
}

// mulberry32：種子亂數產生器（與 game.js 內同一演算法，client 需要時可用）。
export function mulberry32(seed) {
  let a = (typeof seed === 'number' ? seed : hashString(seed)) >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 每日挑戰的指定內容：你用的預組、AI 預組、AI 難度、洗牌種子。
// - 預組池優先標準賽預組（group==='standard'，精簡卡包就載得到、離線可打）；
//   沒有標準組時退回非永恆組，再退回全部（永恆組需完整卡池，UI 會擋等待）。
// - 難度依日期輪替 easy→normal→hard→easy…（用 epoch 天數，連續三天各一種）。
// - 雙方預組由 hash 挑且保證不同（池子只有 1 副時才會同副）。
export function dailyPlan(dateKey, starters = []) {
  const key = isDateKey(dateKey) ? dateKey : dateKeyOf();
  const list = Array.isArray(starters) ? starters.filter(Boolean) : [];
  const pool = list.filter((s) => s.group === 'standard').length
    ? list.filter((s) => s.group === 'standard')
    : list.filter((s) => s.group !== 'eternal').length
      ? list.filter((s) => s.group !== 'eternal')
      : list;
  const seed = seedForDate(key);
  const epochDay = Math.floor(Date.parse(`${key}T00:00:00Z`) / 86400000);
  const difficulty = DAILY_DIFFICULTIES[((epochDay % 3) + 3) % 3];
  if (!pool.length) {
    return { dateKey: key, seed, difficulty, myDeck: null, aiDeck: null };
  }
  const myIdx = seed % pool.length;
  let aiIdx = Math.floor(seed / pool.length) % pool.length;
  if (pool.length > 1 && aiIdx === myIdx) aiIdx = (aiIdx + 1) % pool.length;
  return { dateKey: key, seed, difficulty, myDeck: pool[myIdx], aiDeck: pool[aiIdx] };
}

function cleanDayRecord(key, raw) {
  if (!isDateKey(key) || !raw || typeof raw !== 'object') return null;
  if (raw.result !== 'win' && raw.result !== 'loss') return null;
  const str = (v) => (typeof v === 'string' && v ? v : null);
  return {
    dateKey: key,
    result: raw.result,
    finishedAt: str(raw.finishedAt),
    myDeckId: str(raw.myDeckId),
    myDeckName: str(raw.myDeckName),
    aiDeckId: str(raw.aiDeckId),
    aiDeckName: str(raw.aiDeckName),
    difficulty: DAILY_DIFFICULTIES.includes(raw.difficulty) ? raw.difficulty : null,
    turns: Number.isFinite(raw.turns) && raw.turns > 0 ? Math.floor(raw.turns) : null,
  };
}

// 讀全部每日紀錄：{ [dateKey]: record }。壞資料逐筆丟棄，不讓戰績頁爆掉。
export function loadDailyRecords(storage = defaultStorage()) {
  if (!storage) return {};
  try {
    const raw = storage.getItem(DAILY_CHALLENGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    const days = parsed && typeof parsed === 'object' ? parsed.days : null;
    if (!days || typeof days !== 'object') return {};
    const out = {};
    for (const [key, value] of Object.entries(days)) {
      const rec = cleanDayRecord(key, value);
      if (rec) out[key] = rec;
    }
    return out;
  } catch {
    return {};
  }
}

function saveDailyRecords(records, storage) {
  if (!storage) return false;
  try {
    storage.setItem(DAILY_CHALLENGE_KEY, JSON.stringify({ version: 1, days: records }));
    return true;
  } catch {
    return false; // 配額滿/隱私模式：寫不進去不影響對局
  }
}

// 記錄某天的結果。每天只記第一場：同日已有紀錄回 { recorded:false }，
// 不覆寫（重打練習不會洗掉今天的勝負與連勝）。
export function recordDailyResult(input = {}, storage = defaultStorage()) {
  const dateKey = isDateKey(input.dateKey) ? input.dateKey : dateKeyOf();
  const records = loadDailyRecords(storage);
  if (records[dateKey]) return { recorded: false, records, record: records[dateKey] };
  const record = cleanDayRecord(dateKey, {
    ...input,
    finishedAt: input.finishedAt || new Date().toISOString(),
  });
  if (!record) return { recorded: false, records, record: null };
  records[dateKey] = record;
  saveDailyRecords(records, storage);
  return { recorded: true, records, record };
}

export function clearDailyRecords(storage = defaultStorage()) {
  if (!storage) return false;
  try {
    storage.removeItem(DAILY_CHALLENGE_KEY);
    return true;
  } catch {
    return false;
  }
}

// 整包取代本機每日紀錄（雲端合併結果寫回用，見 profile.js）：
// 逐筆清理壞資料。回傳實際寫入的紀錄物件。
export function replaceDailyRecords(records, storage = defaultStorage()) {
  const out = {};
  if (records && typeof records === 'object') {
    for (const [key, value] of Object.entries(records)) {
      const rec = cleanDayRecord(key, value);
      if (rec) out[key] = rec;
    }
  }
  saveDailyRecords(out, storage);
  return out;
}

// 連勝計算：從「今天（已勝）或昨天（今天還沒打）」往前數連續獲勝天數。
// 今天已輸 → 0；昨天沒打或輸 → 連勝中斷。
export function computeDailyStreak(records, todayKey = dateKeyOf()) {
  if (!records || !isDateKey(todayKey)) return 0;
  const today = records[todayKey];
  if (today && today.result === 'loss') return 0;
  let cursor = today ? todayKey : shiftDateKey(todayKey, -1);
  let streak = 0;
  while (cursor && records[cursor]?.result === 'win') {
    streak++;
    cursor = shiftDateKey(cursor, -1);
  }
  return streak;
}

// 戰績頁/入口用的彙總：今日狀態、連勝、最佳連勝、累計、最近 7 天。
export function dailySummary(records, todayKey = dateKeyOf()) {
  const days = records && typeof records === 'object' ? records : {};
  const keys = Object.keys(days).filter(isDateKey).sort();
  let wins = 0;
  let losses = 0;
  let bestStreak = 0;
  let run = 0;
  let prevKey = null;
  for (const key of keys) {
    if (days[key].result === 'win') {
      wins++;
      run = prevKey && shiftDateKey(prevKey, 1) === key ? run + 1 : 1;
      bestStreak = Math.max(bestStreak, run);
    } else {
      losses++;
      run = 0;
    }
    prevKey = key;
  }
  const recent7 = [];
  for (let i = 6; i >= 0; i--) {
    const key = shiftDateKey(todayKey, -i);
    recent7.push({ dateKey: key, result: days[key]?.result || null, isToday: i === 0 });
  }
  return {
    todayKey,
    today: days[todayKey] || null,
    todayStatus: days[todayKey] ? days[todayKey].result : 'pending', // 'win'|'loss'|'pending'
    streak: computeDailyStreak(days, todayKey),
    bestStreak,
    totalDays: keys.length,
    wins,
    losses,
    recent7,
  };
}
