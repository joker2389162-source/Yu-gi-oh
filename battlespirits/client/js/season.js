// 每月段位賽季（批次10＋批次18 結算發放/歷史段位牆）：以本機月份為
// 一個賽季，追蹤當月段位分最高點，跨月第一次開啟/結算時把上月最高
// 段位結算進 history，並依最高段位「發放」榮譽獎勵（徽章＋榮譽稱號＋
// 徽章點數，純榮譽、不影響對局資源）。發放寫入 grants 帳本，以
// seasonKey 為唯一鍵防重複發放：同一賽季不論重複開啟、重複結算或
// 雲端還原後重建帳本，點數都只計一次（見 grantMissingRewards）。
// 段位分本身不重置（沿用 rank.js 的累計分與雲端備份），賽季只結算榮譽；
// 這樣換裝置還原段位分後，賽季最高點會在下次開啟時以還原分數重新起算。
// 同步形狀不變（profileSync 只帶 history 峰值）：grants 可由 history
// 確定性重建（seasonStateFromSync），故不需擴充同步協定、舊裝置相容。
// 純函式與 storage 分離（storage 可注入假物件），方便 Node 測試。
import { rankTierFor, sanitizeRating, RANK_TIERS } from '../../shared/engine/rank.js';

export const SEASON_KEY = 'bs_season_v1';
export const MAX_SEASON_HISTORY = 24;

// 各段位的賽季獎勵（依當月最高段位發放：榮譽徽章＋榮譽稱號＋
// 徽章點數 points；點數只供榮譽牆/成就累計，不換對局資源）。
export const SEASON_REWARDS = {
  bronze: { badge: '🥉', title: '青銅賽季徽章', honorTitle: '青銅守望者', points: 10, desc: '完成本月賽季，獲得青銅徽章與 10 徽章點數。' },
  silver: { badge: '🥈', title: '白銀賽季徽章', honorTitle: '白銀巡禮者', points: 25, desc: '本月最高達白銀，獲得白銀徽章與 25 徽章點數。' },
  gold: { badge: '🥇', title: '黃金賽季徽章', honorTitle: '黃金騎士', points: 50, desc: '本月最高達黃金，獲得黃金徽章與 50 徽章點數。' },
  platinum: { badge: '💎', title: '白金賽季徽章', honorTitle: '白金領主', points: 80, desc: '本月最高達白金，獲得白金徽章與 80 徽章點數。' },
  diamond: { badge: '💠', title: '鑽石賽季徽章', honorTitle: '鑽石星辰', points: 120, desc: '本月最高達鑽石，獲得鑽石徽章與 120 徽章點數。' },
  master: { badge: '👑', title: '大師賽季皇冠', honorTitle: '大師王者', points: 200, desc: '本月最高達大師，獲得大師皇冠稱號與 200 徽章點數。' },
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
    honorTitle: reward.honorTitle,
    rewardPoints: reward.points,
    rewardDesc: reward.desc,
    settledAt: Number.isFinite(raw.settledAt) && raw.settledAt > 0 ? Math.floor(raw.settledAt) : 0,
  };
}

/**
 * 一筆獎勵發放紀錄（grants 帳本項目）：內容一律由對應結算推導，
 * 只保留 grantedAt 為發放時間；seasonKey 為唯一鍵（防重複發放）。
 * 沒有對應 history 結算的 grant 視為幽靈紀錄丟棄，點數不憑空產生。
 */
function cleanGrant(raw, settlementByKey) {
  if (!raw || typeof raw !== 'object' || !isSeasonKey(raw.seasonKey)) return null;
  const s = settlementByKey.get(raw.seasonKey);
  if (!s) return null;
  return {
    seasonKey: s.seasonKey,
    tierId: s.tierId,
    badge: s.badge,
    rewardTitle: s.rewardTitle,
    honorTitle: s.honorTitle,
    points: s.rewardPoints,
    grantedAt: Number.isFinite(raw.grantedAt) && raw.grantedAt > 0
      ? Math.floor(raw.grantedAt) : s.settledAt,
  };
}

function grantFromSettlement(settlement, grantedAt) {
  return cleanGrant({ seasonKey: settlement.seasonKey, grantedAt },
    new Map([[settlement.seasonKey, settlement]]));
}

export function sanitizeSeasonState(raw) {
  if (!raw || typeof raw !== 'object') {
    return { current: null, history: [], pending: null, acknowledgedKeys: [], grants: [] };
  }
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
  // 發放帳本：同賽季只留一筆（防重複發放），且必須有對應結算；
  // 舊資料（批次18 以前）沒有 grants，維持空帳本，待 record/issue 補發。
  const settlementByKey = new Map(history.map((h) => [h.seasonKey, h]));
  const grants = (Array.isArray(raw.grants) ? raw.grants : [])
    .map((g) => cleanGrant(g, settlementByKey)).filter(Boolean)
    .reduce((acc, g) => {
      if (!acc.some((x) => x.seasonKey === g.seasonKey)) acc.push(g);
      return acc;
    }, [])
    .sort((a, b) => b.seasonKey.localeCompare(a.seasonKey))
    .slice(0, MAX_SEASON_HISTORY);
  return {
    current: cleanCurrent(raw.current),
    history,
    // 已在任一裝置確認過的結算不再跳提示（批次11 雲端同步）。
    pending: pending && acknowledgedKeys.includes(pending.seasonKey) ? null : pending,
    acknowledgedKeys,
    grants,
  };
}

/**
 * 把 history 中尚未發放的結算補進 grants 帳本（就地修改 state）。
 * 已發放過的賽季（帳本已有該 seasonKey）絕不重發；回傳本次新發放清單。
 * 跨月結算、舊資料升級、雲端還原後重建都走這裡，保證冪等。
 */
export function grantMissingRewards(state, nowMs = Date.now()) {
  const grantedKeys = new Set((state.grants || []).map((g) => g.seasonKey));
  const newlyGranted = [];
  for (const settlement of state.history || []) {
    if (grantedKeys.has(settlement.seasonKey)) continue;
    const grant = grantFromSettlement(settlement, nowMs);
    if (!grant) continue;
    state.grants = [...(state.grants || []), grant]
      .sort((a, b) => b.seasonKey.localeCompare(a.seasonKey))
      .slice(0, MAX_SEASON_HISTORY);
    grantedKeys.add(settlement.seasonKey);
    newlyGranted.push(grant);
  }
  return newlyGranted;
}

/** 榮譽累計：徽章點數總和、已結算季數、歷史最高結算（段位牆/成就用）。 */
export function seasonRewardTotals(state) {
  const clean = sanitizeSeasonState(state);
  const best = clean.history.reduce(
    (acc, h) => (!acc || h.peakRating > acc.peakRating ? h : acc), null,
  );
  return {
    badgePoints: clean.grants.reduce((sum, g) => sum + g.points, 0),
    settlements: clean.history.length,
    grants: clean.grants,
    best,
  };
}

/**
 * 發放所有已結算但未發放的賽季獎勵（冪等，防重複發放）：
 * 回傳 { state, newlyGranted, badgePoints }；重複呼叫 newlyGranted 為空、
 * 點數不變。recordSeasonRating 內部也會呼叫同邏輯，UI 通常不需另呼叫。
 */
export function issueSeasonRewards(storage = defaultStorage(), now = new Date()) {
  const state = loadSeasonState(storage);
  const nowMs = (now instanceof Date ? now : new Date(now)).getTime();
  const newlyGranted = grantMissingRewards(state, Number.isFinite(nowMs) ? nowMs : Date.now());
  if (newlyGranted.length) saveSeasonState(state, storage);
  return { state, newlyGranted, badgePoints: seasonRewardTotals(state).badgePoints };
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
 * 結算後（以及舊資料/雲端還原的歷史結算）依最高段位發放榮譽獎勵進
 * grants 帳本，同一賽季只發一次。回傳 { state, settled, newlyGranted }，
 * settled 為本次剛結算的舊賽季或 null，newlyGranted 為本次新發放清單。
 */
export function recordSeasonRating({ rating = 0, now = new Date() } = {}, storage = defaultStorage()) {
  const state = loadSeasonState(storage);
  const key = seasonKeyOf(now);
  const score = sanitizeRating(rating);
  const nowMs = (now instanceof Date ? now : new Date(now)).getTime();
  if (!key) return { state, settled: null, newlyGranted: [] };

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
  // 發放獎勵：剛結算的賽季＋歷史上未發放者（舊資料升級/雲端還原），
  // 以 seasonKey 去重，同一賽季絕不重複發放。
  const newlyGranted = grantMissingRewards(state, nowMs);
  saveSeasonState(state, storage);
  return { state, settled, newlyGranted };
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
  // grants 不進同步協定：由 history 確定性重建帳本（grantedAt＝結算時間），
  // 換裝置還原後點數一致、且同一賽季仍只計一次，不會重複發放。
  const grants = history.map((h) => ({ seasonKey: h.seasonKey, grantedAt: h.settledAt }));
  return sanitizeSeasonState({
    current: s.current || null, history, pending, grants,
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
 * 待確認的跨月結算、歷史結算、徽章點數累計與歷史段位牆資料。
 * rating 為目前段位分（顯示用，峰值以已記錄者與目前分取高，
 * 避免還沒呼叫 record 時顯示落後）。
 */
export function seasonSummary(state, { rating = 0, now = new Date() } = {}) {
  const clean = sanitizeSeasonState(state);
  const key = seasonKeyOf(now);
  const current = clean.current && clean.current.seasonKey === key ? clean.current : null;
  const peakRating = Math.max(current?.peakRating || 0, sanitizeRating(rating));
  const totals = seasonRewardTotals(clean);
  const grantedKeys = new Set(clean.grants.map((g) => g.seasonKey));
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
    grants: clean.grants,
    badgePoints: totals.badgePoints,
    settlements: totals.settlements,
    bestHistory: totals.best,
    // 歷史段位牆：歷季最高段位逐季展示（新到舊，最多 24 季）。
    historyWall: clean.history.map((h) => ({
      ...h,
      label: seasonLabel(h.seasonKey),
      granted: grantedKeys.has(h.seasonKey),
      isBest: totals.best?.seasonKey === h.seasonKey,
    })),
    tiers: RANK_TIERS,
  };
}

/** 跨月結算提示的一行字（戰績頁橫幅用，含發放的徽章點數與榮譽稱號）。 */
export function seasonSettlementText(settlement) {
  const s = cleanSettlement(settlement);
  if (!s) return '';
  return `🎉 ${seasonLabel(s.seasonKey)}結算：當月最高 ${s.tierIcon} ${s.tierLabel}（${s.peakRating} 分），獲得 ${s.badge} ${s.rewardTitle}＋${s.rewardPoints} 徽章點數，榮譽稱號「${s.honorTitle}」！`;
}
