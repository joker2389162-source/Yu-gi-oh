// 每月段位賽季（批次10）：以本機月份為一個賽季，追蹤當月段位分最高點，
// 跨月第一次開啟/結算時把上月最高段位結算成「賽季獎勵」提示（徽章/稱號，
// 純榮譽獎勵，不發放會影響對局的資源），並保留最近賽季歷史。
// 段位分本身不重置（沿用 rank.js 的累計分與雲端備份），賽季只結算榮譽；
// 這樣換裝置還原段位分後，賽季最高點會在下次開啟時以還原分數重新起算。
// 純函式與 storage 分離（storage 可注入假物件），方便 Node 測試。
import { rankTierFor, sanitizeRating, RANK_TIERS } from '../../shared/engine/rank.js';

export const SEASON_KEY = 'bs_season_v1';
export const MAX_SEASON_HISTORY = 24;

// 各段位的賽季獎勵（依當月最高段位發放，榮譽徽章＋稱號）。
export const SEASON_REWARDS = {
  bronze: { badge: '🥉', title: '青銅賽季徽章', desc: '完成本月賽季，獲得青銅徽章。' },
  silver: { badge: '🥈', title: '白銀賽季徽章', desc: '本月最高達白銀，獲得白銀徽章。' },
  gold: { badge: '🥇', title: '黃金賽季徽章', desc: '本月最高達黃金，獲得黃金徽章。' },
  platinum: { badge: '💎', title: '白金賽季徽章', desc: '本月最高達白金，獲得白金徽章。' },
  diamond: { badge: '💠', title: '鑽石賽季徽章', desc: '本月最高達鑽石，獲得鑽石徽章。' },
  master: { badge: '👑', title: '大師賽季皇冠', desc: '本月最高達大師，獲得大師皇冠稱號。' },
};

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

const SEASON_KEY_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
export function isSeasonKey(v) {
  return typeof v === 'string' && SEASON_KEY_RE.test(v);
}

/** 本機月份鍵 YYYY-MM（賽季以玩家本機時區換月，與每日挑戰一致）。 */
export function seasonKeyOf(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function seasonLabel(key) {
  if (!isSeasonKey(key)) return '未知賽季';
  const [y, m] = key.split('-');
  return `${y} 年 ${Number(m)} 月賽季`;
}

/** 上一個賽季鍵（跨年正確：2027-01 的上月是 2026-12）。 */
export function prevSeasonKey(key) {
  if (!isSeasonKey(key)) return null;
  let [y, m] = key.split('-').map(Number);
  m -= 1;
  if (m === 0) { m = 12; y -= 1; }
  return `${y}-${String(m).padStart(2, '0')}`;
}

/** 本賽季還剩幾天（含今天；月底當天回 1）。 */
export function seasonDaysLeft(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  return lastDay - d.getDate() + 1;
}

/** 依段位分（當月最高）查賽季獎勵。 */
export function seasonRewardFor(rating) {
  const tier = rankTierFor(rating);
  return { tier, ...SEASON_REWARDS[tier.id] };
}

/** 下一個獎勵門檻（還差幾分升到下一段位獎勵）；已最高回 null。 */
export function nextSeasonReward(rating) {
  const tier = rankTierFor(rating);
  if (!tier.next) return null;
  return {
    tier: tier.next,
    ...SEASON_REWARDS[tier.next.id],
    pointsToNext: tier.pointsToNext,
  };
}

function cleanCurrent(raw) {
  if (!raw || typeof raw !== 'object' || !isSeasonKey(raw.seasonKey)) return null;
  return {
    seasonKey: raw.seasonKey,
    peakRating: sanitizeRating(raw.peakRating),
    lastRating: sanitizeRating(raw.lastRating),
    updatedAt: Number.isFinite(raw.updatedAt) && raw.updatedAt > 0 ? Math.floor(raw.updatedAt) : 0,
  };
}

function cleanSettlement(raw) {
  if (!raw || typeof raw !== 'object' || !isSeasonKey(raw.seasonKey)) return null;
  const peakRating = sanitizeRating(raw.peakRating);
  const reward = seasonRewardFor(peakRating);
  return {
    seasonKey: raw.seasonKey,
    peakRating,
    tierId: reward.tier.id,
    tierLabel: reward.tier.label,
    tierIcon: reward.tier.icon,
    badge: reward.badge,
    rewardTitle: reward.title,
    rewardDesc: reward.desc,
    settledAt: Number.isFinite(raw.settledAt) && raw.settledAt > 0 ? Math.floor(raw.settledAt) : 0,
  };
}

export function sanitizeSeasonState(raw) {
  if (!raw || typeof raw !== 'object') return { current: null, history: [], pending: null, acknowledgedKeys: [] };
  const history = (Array.isArray(raw.history) ? raw.history : [])
    .map(cleanSettlement).filter(Boolean)
    // 同一賽季只留一筆結算（重複寫入/手改資料去重，保留較高峰值）。
    .reduce((acc, s) => {
      const old = acc.find((x) => x.seasonKey === s.seasonKey);
      if (!old) acc.push(s);
      else if (s.peakRating > old.peakRating) Object.assign(old, s);
      return acc;
    }, [])
    .sort((a, b) => b.seasonKey.localeCompare(a.seasonKey))
    .slice(0, MAX_SEASON_HISTORY);
  const acknowledgedKeys = [...new Set((Array.isArray(raw.acknowledgedKeys) ? raw.acknowledgedKeys : [])
    .filter((k) => isSeasonKey(k)))].sort().slice(-MAX_SEASON_HISTORY);
  const pending = cleanSettlement(raw.pending);
  return {
    current: cleanCurrent(raw.current),
    history,
    // 已在任一裝置確認過的結算不再跳提示（批次11 雲端同步）。
    pending: pending && acknowledgedKeys.includes(pending.seasonKey) ? null : pending,
    acknowledgedKeys,
  };
}

export function loadSeasonState(storage = defaultStorage()) {
  if (!storage) return sanitizeSeasonState(null);
  try {
    return sanitizeSeasonState(JSON.parse(storage.getItem(SEASON_KEY) || 'null'));
  } catch {
    return sanitizeSeasonState(null);
  }
}

function saveSeasonState(state, storage) {
  if (!storage) return false;
  try {
    storage.setItem(SEASON_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false; // 配額滿/隱私模式：賽季寫不進去不影響對局與段位分
  }
}

/**
 * 記錄目前段位分並處理跨月結算（戰績頁開啟、排位結算後都呼叫，冪等）：
 * - 首次使用：以目前分數開當月賽季（峰值＝目前分）。
 * - 同月：峰值取 max(峰值, 目前分)，更新 lastRating。
 * - 跨月（current 是過去月份）：把舊賽季以其峰值結算進 history，
 *   設為 pending（UI 顯示結算提示、按確認後 acknowledge 清除），
 *   新賽季以目前分數起算。隔了好幾個月沒開也只結算有紀錄的那個月。
 * - 時鐘倒退（now 的月份比 current 早）：不結算、不降峰值，避免誤結算。
 * 回傳 { state, settled }，settled 為本次剛結算的舊賽季或 null。
 */
export function recordSeasonRating({ rating = 0, now = new Date() } = {}, storage = defaultStorage()) {
  const state = loadSeasonState(storage);
  const key = seasonKeyOf(now);
  const score = sanitizeRating(rating);
  const nowMs = (now instanceof Date ? now : new Date(now)).getTime();
  if (!key) return { state, settled: null };

  let settled = null;
  if (!state.current) {
    state.current = { seasonKey: key, peakRating: score, lastRating: score, updatedAt: nowMs };
  } else if (state.current.seasonKey === key) {
    state.current.peakRating = Math.max(state.current.peakRating, score);
    state.current.lastRating = score;
    state.current.updatedAt = nowMs;
  } else if (state.current.seasonKey < key) {
    settled = cleanSettlement({
      seasonKey: state.current.seasonKey,
      peakRating: state.current.peakRating,
      settledAt: nowMs,
    });
    state.history = [settled, ...state.history.filter((s) => s.seasonKey !== settled.seasonKey)]
      .sort((a, b) => b.seasonKey.localeCompare(a.seasonKey))
      .slice(0, MAX_SEASON_HISTORY);
    state.pending = settled;
    state.current = { seasonKey: key, peakRating: score, lastRating: score, updatedAt: nowMs };
  }
  // current.seasonKey > key（時鐘倒退）：維持原狀不寫入降級資料。
  saveSeasonState(state, storage);
  return { state, settled };
}

/** 使用者確認看過跨月結算提示後清除 pending（history 保留）。 */
export function acknowledgeSeasonSettlement(storage = defaultStorage()) {
  const state = loadSeasonState(storage);
  if (!state.pending) return state;
  // 記下已確認賽季，隨同步碼傳播到其他裝置（批次11）。
  state.acknowledgedKeys = [...new Set([...(state.acknowledgedKeys || []), state.pending.seasonKey])]
    .sort().slice(-MAX_SEASON_HISTORY);
  state.pending = null;
  saveSeasonState(state, storage);
  return state;
}

/** 整包取代本機賽季狀態（雲端合併結果寫回用，批次11）。 */
export function replaceSeasonState(state, storage = defaultStorage()) {
  const clean = sanitizeSeasonState(state);
  saveSeasonState(clean, storage);
  return clean;
}

/** 轉成 profileSync 的 season 同步形狀（pending 只送 seasonKey，獎勵由峰值推導）。 */
export function seasonSyncPayload(state) {
  const clean = sanitizeSeasonState(state);
  return {
    current: clean.current,
    history: clean.history.map((h) => ({ seasonKey: h.seasonKey, peakRating: h.peakRating, settledAt: h.settledAt })),
    pendingKey: clean.pending?.seasonKey || null,
    acknowledgedKeys: clean.acknowledgedKeys || [],
  };
}

/** 把 profileSync 合併後的 season 形狀轉回本機狀態（pending 依 history 峰值重建結算）。 */
export function seasonStateFromSync(sync) {
  const s = sync && typeof sync === 'object' ? sync : {};
  const history = (Array.isArray(s.history) ? s.history : [])
    .map((h) => cleanSettlement(h)).filter(Boolean);
  const pending = s.pendingKey
    ? history.find((h) => h.seasonKey === s.pendingKey) || null : null;
  return sanitizeSeasonState({
    current: s.current || null, history, pending,
    acknowledgedKeys: Array.isArray(s.acknowledgedKeys) ? s.acknowledgedKeys : [],
  });
}

export function clearSeason(storage = defaultStorage()) {
  if (!storage) return false;
  try {
    storage.removeItem(SEASON_KEY);
    return true;
  } catch {
    return false;
  }
}

/**
 * UI 彙總：本月賽季、當月最高段位與預計獎勵、距下一獎勵、剩餘天數、
 * 待確認的跨月結算、歷史結算。rating 為目前段位分（顯示用，峰值以
 * 已記錄者與目前分取高，避免還沒呼叫 record 時顯示落後）。
 */
export function seasonSummary(state, { rating = 0, now = new Date() } = {}) {
  const clean = sanitizeSeasonState(state);
  const key = seasonKeyOf(now);
  const current = clean.current && clean.current.seasonKey === key ? clean.current : null;
  const peakRating = Math.max(current?.peakRating || 0, sanitizeRating(rating));
  return {
    seasonKey: key,
    label: seasonLabel(key),
    daysLeft: seasonDaysLeft(now),
    peakRating,
    peakTier: rankTierFor(peakRating),
    reward: seasonRewardFor(peakRating),
    nextReward: nextSeasonReward(peakRating),
    pending: clean.pending,
    history: clean.history,
    tiers: RANK_TIERS,
  };
}

/** 跨月結算提示的一行字（戰績頁橫幅用）。 */
export function seasonSettlementText(settlement) {
  const s = cleanSettlement(settlement);
  if (!s) return '';
  return `🎉 ${seasonLabel(s.seasonKey)}結算：當月最高 ${s.tierIcon} ${s.tierLabel}（${s.peakRating} 分），獲得 ${s.badge} ${s.rewardTitle}！`;
}
