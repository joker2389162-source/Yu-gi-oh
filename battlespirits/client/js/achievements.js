// 成就徽章（批次10）：依既有本機資料即時推導里程碑，不另存進度——
// 戰績（matchRecords）、每日挑戰（dailyChallenge）、收藏牌組數
// （deckStore）、卡片收藏數（profile）、段位分（rank）、限時活動戰績
// （weeklyEvent，批次20）到哪，徽章就解到哪；
// 換裝置用同步碼還原上述資料後，徽章自動跟著回來。
// 唯一存 localStorage 的是「已看過的已解鎖清單」，用來標示新解鎖。
// 純函式與 storage 分離（storage 可注入假物件），方便 Node 測試。
import { dailySummary } from './dailyChallenge.js';

export const ACHIEVEMENTS_SEEN_KEY = 'bs_achievements_seen_v1';

// metric 對應 computeAchievementMetrics 的欄位；target 為解鎖門檻。
export const ACHIEVEMENTS = [
  { id: 'first-win', icon: '🌱', title: '初嚐勝利', desc: '贏下第一場對局', metric: 'wins', target: 1, unit: '勝' },
  { id: 'wins-10', icon: '⚔️', title: '十勝勇者', desc: '累計 10 勝', metric: 'wins', target: 10, unit: '勝' },
  { id: 'wins-50', icon: '🛡️', title: '五十勝老將', desc: '累計 50 勝', metric: 'wins', target: 50, unit: '勝' },
  { id: 'wins-100', icon: '🏆', title: '百勝傳說', desc: '累計 100 勝', metric: 'wins', target: 100, unit: '勝' },
  { id: 'games-10', icon: '🎮', title: '熱身完畢', desc: '完成 10 場對局', metric: 'games', target: 10, unit: '場' },
  { id: 'games-50', icon: '🔥', title: '對戰成癮', desc: '完成 50 場對局', metric: 'games', target: 50, unit: '場' },
  { id: 'games-200', icon: '💀', title: '戰場常駐', desc: '完成 200 場對局', metric: 'games', target: 200, unit: '場' },
  { id: 'streak-3', icon: '✨', title: '三連勝', desc: '連續贏下 3 場', metric: 'bestWinStreak', target: 3, unit: '連勝' },
  { id: 'streak-5', icon: '🌟', title: '五連勝', desc: '連續贏下 5 場', metric: 'bestWinStreak', target: 5, unit: '連勝' },
  { id: 'streak-10', icon: '☄️', title: '十連勝', desc: '連續贏下 10 場', metric: 'bestWinStreak', target: 10, unit: '連勝' },
  { id: 'daily-1', icon: '📅', title: '每日報到', desc: '完成 1 天每日挑戰', metric: 'dailyDays', target: 1, unit: '天' },
  { id: 'daily-7', icon: '🗓️', title: '一週全勤', desc: '累計完成 7 天每日挑戰', metric: 'dailyDays', target: 7, unit: '天' },
  { id: 'daily-30', icon: '🌙', title: '月度挑戰者', desc: '累計完成 30 天每日挑戰', metric: 'dailyDays', target: 30, unit: '天' },
  { id: 'daily-streak-3', icon: '🔥', title: '每日三連勝', desc: '每日挑戰連勝 3 天', metric: 'dailyBestStreak', target: 3, unit: '天' },
  { id: 'daily-streak-7', icon: '🌋', title: '每日七連勝', desc: '每日挑戰連勝 7 天', metric: 'dailyBestStreak', target: 7, unit: '天' },
  { id: 'decks-1', icon: '🃏', title: '組牌新手', desc: '收藏 1 副自己的牌組', metric: 'deckCount', target: 1, unit: '副' },
  { id: 'decks-3', icon: '🗂️', title: '牌組收藏家', desc: '收藏 3 副自己的牌組', metric: 'deckCount', target: 3, unit: '副' },
  { id: 'decks-5', icon: '📚', title: '牌組圖書館', desc: '收藏 5 副自己的牌組', metric: 'deckCount', target: 5, unit: '副' },
  { id: 'decks-10', icon: '🏛️', title: '牌組博物館', desc: '收藏 10 副自己的牌組', metric: 'deckCount', target: 10, unit: '副' },
  { id: 'favorites-10', icon: '⭐', title: '愛用標記', desc: '收藏 10 張卡片', metric: 'favoriteCount', target: 10, unit: '張' },
  { id: 'favorites-50', icon: '💖', title: '卡片收藏家', desc: '收藏 50 張卡片', metric: 'favoriteCount', target: 50, unit: '張' },
  { id: 'rank-silver', icon: '🥈', title: '白銀段位', desc: '段位分達 200（白銀）', metric: 'rating', target: 200, unit: '分' },
  { id: 'rank-gold', icon: '🥇', title: '黃金段位', desc: '段位分達 400（黃金）', metric: 'rating', target: 400, unit: '分' },
  { id: 'rank-diamond', icon: '💠', title: '鑽石段位', desc: '段位分達 800（鑽石）', metric: 'rating', target: 800, unit: '分' },
  { id: 'rank-master', icon: '👑', title: '大師段位', desc: '段位分達 1000（大師）', metric: 'rating', target: 1000, unit: '分' },
  // 故事模式稱號（批次15 第一部＋批次16 第二部＋批次18 第三部）：
  // metric storyCleared 由 story.js 進度提供（進度隨同步碼雲端備份，
  // 換裝置還原後自動回來），與 story.js 的 STORY_TITLES 對應。
  { id: 'story-1', icon: '🕯️', title: '點燈人', desc: '通關故事模式第 1 關', metric: 'storyCleared', target: 1, unit: '關' },
  { id: 'story-5', icon: '🏮', title: '六色巡禮者', desc: '通關故事模式 5 關', metric: 'storyCleared', target: 5, unit: '關' },
  { id: 'story-10', icon: '🌈', title: '第七色的見證者', desc: '通關故事模式第一部 10 關', metric: 'storyCleared', target: 10, unit: '關' },
  { id: 'story-15', icon: '🧭', title: '霧海領航者', desc: '通關故事模式 15 關', metric: 'storyCleared', target: 15, unit: '關' },
  { id: 'story-20', icon: '🌌', title: '第八色的守燈人', desc: '通關故事模式第二部 20 關', metric: 'storyCleared', target: 20, unit: '關' },
  { id: 'story-25', icon: '📚', title: '潮汐圖書館的讀者', desc: '通關故事模式 25 關', metric: 'storyCleared', target: 25, unit: '關' },
  { id: 'story-30', icon: '✒️', title: '第九色的命名者', desc: '通關故事模式全部 30 關', metric: 'storyCleared', target: 30, unit: '關' },
  // 賽季結算榮譽（批次18）：metric 由 season.js 發放帳本提供
  // （seasonSettlements＝已結算賽季數、seasonBadgePoints＝累計徽章點數，
  // 皆可由隨同步碼備份的賽季歷史重建，換裝置還原後自動回來）。
  { id: 'season-1', icon: '🗓️', title: '賽季初結算', desc: '完成 1 次每月賽季結算', metric: 'seasonSettlements', target: 1, unit: '季' },
  { id: 'season-6', icon: '🏵️', title: '半載征程', desc: '累計完成 6 次賽季結算', metric: 'seasonSettlements', target: 6, unit: '季' },
  { id: 'season-points-100', icon: '🎖️', title: '徽章收藏者', desc: '賽季徽章點數累計 100 點', metric: 'seasonBadgePoints', target: 100, unit: '點' },
  { id: 'season-points-300', icon: '🏅', title: '榮譽滿牆', desc: '賽季徽章點數累計 300 點', metric: 'seasonBadgePoints', target: 300, unit: '點' },
  // 限時活動（批次20）：metric 由 weeklyEvent 活動紀錄推導（紀錄隨
  // 同步碼備份，換裝置還原後自動回來）。紀錄只保留最近 26 週：
  // 通關週數以保留範圍計，長期只挑戰不通關時最舊通關週被修剪、
  // 進度可能回退（已看過標記不受影響）。
  { id: 'event-first-clear', icon: '🎪', title: '活動初通關', desc: '限時活動首次通關（任一週獲勝）', metric: 'weeklyEventClearedWeeks', target: 1, unit: '週' },
  { id: 'event-clear-4', icon: '🎟️', title: '活動常客', desc: '限時活動累計通關 4 週', metric: 'weeklyEventClearedWeeks', target: 4, unit: '週' },
  { id: 'event-clear-12', icon: '🎡', title: '活動達人', desc: '限時活動累計通關 12 週', metric: 'weeklyEventClearedWeeks', target: 12, unit: '週' },
  { id: 'event-week-3wins', icon: '🎯', title: '單週三勝', desc: '限時活動單週贏下 3 場', metric: 'weeklyEventBestWeekWins', target: 3, unit: '勝' },
  { id: 'event-wins-10', icon: '🏟️', title: '活動十勝', desc: '限時活動累計 10 勝', metric: 'weeklyEventWins', target: 10, unit: '勝' },
];

const cleanCount = (v) => (Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0);

const WEEK_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * 由限時活動紀錄 { [weekKey]: { attempts, wins, ruleId, firstWinAt } }
 * 推導成就指標（純函式）。不 import weeklyEvent.js——本檔在 profile.js
 * 首屏模組圖裡，weeklyEvent 連帶 weeklyPass 不進首屏；週鍵（週一）與
 * 計數清理口徑與 weeklyEvent.sanitizeWeeklyEventRecords /
 * profileSync.sanitizeWeeklyEventSync 一致，批次20 測試交叉驗證。
 * 只保留最近 26 週（與紀錄上限一致，輸入未修剪也不灌水）。
 */
export function weeklyEventMetrics(records) {
  const empty = {
    weeklyEventWeeks: 0, weeklyEventClearedWeeks: 0, weeklyEventAttempts: 0,
    weeklyEventWins: 0, weeklyEventBestWeekWins: 0,
  };
  if (!records || typeof records !== 'object' || Array.isArray(records)) return empty;
  const entries = [];
  for (const [weekKey, v] of Object.entries(records)) {
    if (!WEEK_KEY_RE.test(weekKey) || !v || typeof v !== 'object') continue;
    const d = new Date(`${weekKey}T00:00:00Z`);
    if (Number.isNaN(d.getTime()) || d.getUTCDay() !== 1) continue; // 週一
    const attempts = cleanCount(v.attempts);
    const wins = Math.min(attempts, cleanCount(v.wins));
    entries.push([weekKey, attempts, wins]);
  }
  entries.sort((a, b) => a[0].localeCompare(b[0]));
  const kept = entries.slice(-26);
  return {
    weeklyEventWeeks: kept.length,
    weeklyEventClearedWeeks: kept.filter(([, , wins]) => wins > 0).length,
    weeklyEventAttempts: kept.reduce((sum, [, attempts]) => sum + attempts, 0),
    weeklyEventWins: kept.reduce((sum, [, , wins]) => sum + wins, 0),
    weeklyEventBestWeekWins: kept.reduce((max, [, , wins]) => Math.max(max, wins), 0),
  };
}

/**
 * 從原始資料算成就指標（純函式）：
 * - records：戰績陣列（matchRecords 形狀，最新在前；只算有勝負視角的
 *   result win/loss，本機雙人不計勝場/連勝，與戰績頁勝率口徑一致）。
 * - dailyRecords：每日挑戰 { [dateKey]: record }。
 * - deckCount / favoriteCount / rating：收藏牌組數、收藏卡數、段位分。
 * - weeklyEventRecords：限時活動紀錄（weeklyEventMetrics 推導活動指標）。
 */
export function computeAchievementMetrics({
  records = [], dailyRecords = {}, deckCount = 0, favoriteCount = 0, rating = 0,
  storyCleared = 0, seasonSettlements = 0, seasonBadgePoints = 0,
  weeklyEventRecords = {},
} = {}) {
  const list = (Array.isArray(records) ? records : [])
    .filter((r) => r && (r.result === 'win' || r.result === 'loss'));
  const wins = list.filter((r) => r.result === 'win').length;
  // 連勝依時間先後算（紀錄存最新在前，先依 finishedAt 排序；時間相同
  // 或缺失時保持原序的反向＝舊到新）。
  const chronological = [...list].sort((a, b) => {
    const ta = Date.parse(a.finishedAt) || 0;
    const tb = Date.parse(b.finishedAt) || 0;
    return ta - tb;
  });
  let bestWinStreak = 0;
  let run = 0;
  for (const r of chronological) {
    run = r.result === 'win' ? run + 1 : 0;
    bestWinStreak = Math.max(bestWinStreak, run);
  }
  const daily = dailySummary(dailyRecords && typeof dailyRecords === 'object' ? dailyRecords : {});
  return {
    wins,
    games: list.length,
    bestWinStreak,
    dailyDays: daily.totalDays,
    dailyWins: daily.wins,
    dailyBestStreak: daily.bestStreak,
    deckCount: cleanCount(deckCount),
    favoriteCount: cleanCount(favoriteCount),
    rating: cleanCount(rating),
    storyCleared: cleanCount(storyCleared),
    seasonSettlements: cleanCount(seasonSettlements),
    seasonBadgePoints: cleanCount(seasonBadgePoints),
    ...weeklyEventMetrics(weeklyEventRecords),
  };
}

/**
 * 全部成就的解鎖狀態與進度：
 * 回傳 { metrics, achievements: [{...定義, value, unlocked, progress, remaining}],
 *        unlockedCount, total, nextClosest }（nextClosest 為未解鎖中進度
 * 最高者，平手取門檻小者；全解鎖回 null）。
 */
export function computeAchievements(input = {}) {
  const metrics = computeAchievementMetrics(input);
  const achievements = ACHIEVEMENTS.map((def) => {
    const value = metrics[def.metric] || 0;
    return {
      ...def,
      value,
      unlocked: value >= def.target,
      progress: Math.min(1, value / def.target),
      remaining: Math.max(0, def.target - value),
    };
  });
  const locked = achievements.filter((a) => !a.unlocked)
    .sort((a, b) => b.progress - a.progress || a.target - b.target);
  return {
    metrics,
    achievements,
    unlockedCount: achievements.filter((a) => a.unlocked).length,
    total: achievements.length,
    nextClosest: locked[0] || null,
  };
}

// ---- 新解鎖標示（已看過清單）----
function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadSeenAchievements(storage = defaultStorage()) {
  if (!storage) return new Set();
  try {
    const parsed = JSON.parse(storage.getItem(ACHIEVEMENTS_SEEN_KEY) || '[]');
    const valid = new Set(ACHIEVEMENTS.map((a) => a.id));
    return new Set((Array.isArray(parsed) ? parsed : []).filter((id) => valid.has(id)));
  } catch {
    return new Set();
  }
}

/** 已解鎖但還沒看過的成就 id（UI 標「新解鎖」用）。 */
export function newlyUnlockedIds(achievements, seen) {
  const seenSet = seen instanceof Set ? seen : new Set(seen || []);
  return (Array.isArray(achievements) ? achievements : [])
    .filter((a) => a.unlocked && !seenSet.has(a.id))
    .map((a) => a.id);
}

/** 把目前已解鎖的都標為看過（戰績頁顯示後呼叫）。回傳寫入的 id 陣列。 */
export function markAchievementsSeen(achievements, storage = defaultStorage()) {
  const ids = (Array.isArray(achievements) ? achievements : [])
    .filter((a) => a.unlocked).map((a) => a.id);
  if (storage) {
    try {
      storage.setItem(ACHIEVEMENTS_SEEN_KEY, JSON.stringify(ids));
    } catch { /* 配額滿/隱私模式：下次還會標新解鎖，不影響成就本身 */ }
  }
  return ids;
}

/** 整包取代已看過清單（雲端合併結果寫回用，批次11；只留有效成就 id）。 */
export function replaceSeenAchievements(ids, storage = defaultStorage()) {
  const valid = new Set(ACHIEVEMENTS.map((a) => a.id));
  const clean = [...new Set((Array.isArray(ids) ? ids : []).filter((id) => valid.has(id)))];
  if (storage) {
    try { storage.setItem(ACHIEVEMENTS_SEEN_KEY, JSON.stringify(clean)); } catch { /* 見 markAchievementsSeen */ }
  }
  return clean;
}

export function clearSeenAchievements(storage = defaultStorage()) {
  if (!storage) return false;
  try {
    storage.removeItem(ACHIEVEMENTS_SEEN_KEY);
    return true;
  } catch {
    return false;
  }
}
