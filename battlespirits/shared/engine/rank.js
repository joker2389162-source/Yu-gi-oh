// 排名配對段位分（批次8）：本機段位分存 localStorage，線上隨機配對時
// 把分數帶給伺服器，伺服器優先配同段位/接近分數的對手，等待越久配對
// 範圍越寬（逾時放寬到不限）。
// 批次9 起段位隨同步碼雲端備份（profileSync 的 rank 欄位）：每場結算
// 寫入 updatedAt，合併以「較新整包勝」為準（敗場扣分能同步、不會只升
// 不降）；時間平手/舊資料無時間時取較高分（首次備份不被空資料洗掉）。
// 兩台裝置同時打排位再先後同步時，後同步的較新整包勝、另一台那幾場
// 的分數變化會被覆蓋——無帳號同步的已知限制（勝敗場數同理）。
//
// 計分規則（只計隨機配對的排位場，房號房/再戰/PvE/教學/雙人不計，
// 防互刷分）：勝 +25、敗 -15、下限 0（青銅不會變負分）。
// 中途離開未結束的排位場視同敗場（playUI 在離開時結算），投降同敗場，
// 對手離開棄權視同勝場。同一場以 matchId 去重，斷線重連重複收到
// 結束狀態只結算一次。
//
// 純函式與 storage 分離（storage 可注入假物件），client 與 server 共用：
// server 只用 sanitizeRating 與配對視窗邏輯，不碰 storage。

export const RANK_KEY = 'bs_rank_v1';
export const RANK_WIN_POINTS = 25;
export const RANK_LOSS_POINTS = 15;
export const RANK_MAX_RATING = 9999;
const MAX_APPLIED_IDS = 200;

export const RANK_TIERS = [
  { id: 'bronze', label: '青銅', icon: '🥉', min: 0 },
  { id: 'silver', label: '白銀', icon: '🥈', min: 200 },
  { id: 'gold', label: '黃金', icon: '🥇', min: 400 },
  { id: 'platinum', label: '白金', icon: '💎', min: 600 },
  { id: 'diamond', label: '鑽石', icon: '💠', min: 800 },
  { id: 'master', label: '大師', icon: '👑', min: 1000 },
];

// 任意輸入（舊資料/手改/client 傳來的分數）整理成合法段位分。
export function sanitizeRating(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(RANK_MAX_RATING, Math.max(0, Math.floor(n)));
}

// 分數 -> 段位資訊：目前段位、下一段位、還差幾分、本段進度 0..1。
export function rankTierFor(rating) {
  const score = sanitizeRating(rating);
  let index = 0;
  for (let i = 0; i < RANK_TIERS.length; i++) {
    if (score >= RANK_TIERS[i].min) index = i;
  }
  const tier = RANK_TIERS[index];
  const next = RANK_TIERS[index + 1] || null;
  return {
    ...tier,
    index,
    rating: score,
    next,
    pointsToNext: next ? next.min - score : 0,
    progress: next ? (score - tier.min) / (next.min - tier.min) : 1,
  };
}

export function rankLabel(rating) {
  const t = rankTierFor(rating);
  return `${t.icon} ${t.label} ${t.rating} 分`;
}

export function ratingDelta(result) {
  if (result === 'win') return RANK_WIN_POINTS;
  if (result === 'loss') return -RANK_LOSS_POINTS;
  return 0;
}

export function applyRatingDelta(rating, result) {
  return sanitizeRating(sanitizeRating(rating) + ratingDelta(result));
}

// ---- 配對視窗（server 用）：等待越久、能接受的分差越大 ----
// 0–5 秒 ±100（約同段位上下）、5–15 秒 ±200（相鄰段位）、
// 15–30 秒 ±400、30 秒以上不限（避免冷門時段永遠配不到人）。
export const RANK_WINDOW_STEPS = [
  { afterMs: 30_000, window: Infinity },
  { afterMs: 15_000, window: 400 },
  { afterMs: 5_000, window: 200 },
  { afterMs: 0, window: 100 },
];

export function ratingWindowForWait(waitMs) {
  const waited = Number.isFinite(waitMs) ? Math.max(0, waitMs) : 0;
  for (const step of RANK_WINDOW_STEPS) {
    if (waited >= step.afterMs) return step.window;
  }
  return 100;
}

// 兩位等待者現在能不能配：分差需在「等比較久那位」的視窗內
// （先到的人等久了放寬，後到的人不用陪等）。
export function canMatchRatings(a, b, now = Date.now()) {
  if (!a || !b) return false;
  const diff = Math.abs(sanitizeRating(a.rating) - sanitizeRating(b.rating));
  const window = Math.max(
    ratingWindowForWait(now - (a.enqueuedAt ?? now)),
    ratingWindowForWait(now - (b.enqueuedAt ?? now)),
  );
  return diff <= window;
}

// 從等待清單幫 entry 挑對手：能配的人裡分差最小者優先，同分差先到先配。
// list 元素需有 rating/enqueuedAt；回傳挑中的元素或 null。
export function pickQueueOpponent(list, entry, now = Date.now()) {
  let best = null;
  let bestDiff = Infinity;
  for (const candidate of Array.isArray(list) ? list : []) {
    if (!candidate || candidate === entry) continue;
    if (!canMatchRatings(entry, candidate, now)) continue;
    const diff = Math.abs(sanitizeRating(entry.rating) - sanitizeRating(candidate.rating));
    if (diff < bestDiff
      || (diff === bestDiff && (candidate.enqueuedAt ?? 0) < (best?.enqueuedAt ?? 0))) {
      best = candidate;
      bestDiff = diff;
    }
  }
  return best;
}

// ---- 本機儲存（client 用）----
function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

const emptyRank = () => ({ rating: 0, wins: 0, losses: 0, appliedIds: [] });
export const emptyRankSync = () => ({ ...emptyRank(), updatedAt: 0 });

const cleanCount = (v) => (Number.isFinite(v) ? Math.min(99999, Math.max(0, Math.floor(v))) : 0);
const cleanAppliedIds = (v) => (Array.isArray(v)
  ? [...new Set(v.filter((id) => typeof id === 'string' && id && id.length <= 64))]
    .slice(0, MAX_APPLIED_IDS)
  : []);

/**
 * 清理一份可同步的段位資料（profileSync 白名單用）：任意輸入都整理成
 * { rating, wins, losses, appliedIds, updatedAt }，不 throw。
 * updatedAt 夾到 now + 5 分鐘（同時鐘容忍，避免錯誤時鐘永遠最新）。
 */
export function sanitizeRankSync(raw, { now = Date.now() } = {}) {
  if (!raw || typeof raw !== 'object') return emptyRankSync();
  const t = Number(raw.updatedAt);
  return {
    rating: sanitizeRating(raw.rating),
    wins: cleanCount(raw.wins),
    losses: cleanCount(raw.losses),
    appliedIds: cleanAppliedIds(raw.appliedIds),
    updatedAt: Number.isFinite(t) && t > 0 ? Math.min(Math.floor(t), now + 5 * 60 * 1000) : 0,
  };
}

/**
 * 段位合併（批次9）：updatedAt 較新整包勝；平手（含舊資料雙方都無時間）
 * 取較高分，再平手取勝敗總場數多者，最後保留 local。
 * 回 { rank, source: 'local'|'remote' }，不修改輸入。
 */
export function mergeRankSync(local, remote, { now = Date.now() } = {}) {
  const a = sanitizeRankSync(local, { now });
  const b = sanitizeRankSync(remote, { now });
  let source = 'local';
  if (b.updatedAt !== a.updatedAt) source = b.updatedAt > a.updatedAt ? 'remote' : 'local';
  else if (b.rating !== a.rating) source = b.rating > a.rating ? 'remote' : 'local';
  else if ((b.wins + b.losses) > (a.wins + a.losses)) source = 'remote';
  return { rank: source === 'remote' ? b : a, source };
}

function loadRankRaw(storage) {
  if (!storage) return emptyRankSync();
  try {
    const parsed = JSON.parse(storage.getItem(RANK_KEY) || 'null');
    return sanitizeRankSync(parsed);
  } catch {
    return emptyRankSync();
  }
}

export function loadRank(storage = defaultStorage()) {
  const { rating, wins, losses, appliedIds } = loadRankRaw(storage);
  return { rating, wins, losses, appliedIds };
}

/** 含 updatedAt 的本機段位（雲端備份組裝用，見 profile.js）。 */
export function loadRankSync(storage = defaultStorage()) {
  return loadRankRaw(storage);
}

/** 整包寫回段位（雲端合併結果還原用）。回傳實際寫入的清理後資料。 */
export function replaceRank(raw, storage = defaultStorage()) {
  const rank = sanitizeRankSync(raw);
  saveRank(rank, storage);
  return rank;
}

function saveRank(rank, storage) {
  if (!storage) return false;
  try {
    storage.setItem(RANK_KEY, JSON.stringify(rank));
    return true;
  } catch {
    return false; // 配額滿/隱私模式：段位寫不進去不影響對局
  }
}

// 結算一場排位：matchId 去重（同一場重複觸發只算一次）。
// 回 { applied, before, after, delta, tierBefore, tierAfter, promoted, demoted, rank }
export function applyRankResult({ matchId, result } = {}, storage = defaultStorage()) {
  const rank = loadRank(storage);
  const before = rank.rating;
  const tierBefore = rankTierFor(before);
  const unchanged = {
    applied: false, before, after: before, delta: 0,
    tierBefore, tierAfter: tierBefore, promoted: false, demoted: false, rank,
  };
  if (result !== 'win' && result !== 'loss') return unchanged;
  if (typeof matchId === 'string' && matchId && rank.appliedIds.includes(matchId)) {
    return unchanged;
  }
  const after = applyRatingDelta(before, result);
  const next = {
    rating: after,
    wins: rank.wins + (result === 'win' ? 1 : 0),
    losses: rank.losses + (result === 'loss' ? 1 : 0),
    appliedIds: typeof matchId === 'string' && matchId
      ? [matchId, ...rank.appliedIds].slice(0, MAX_APPLIED_IDS)
      : rank.appliedIds,
    updatedAt: Date.now(), // 雲端合併以此判定較新整包（批次9）
  };
  saveRank(next, storage);
  const tierAfter = rankTierFor(after);
  return {
    applied: true,
    before,
    after,
    delta: after - before, // 下限 0 時實際扣分可能少於 15，UI 顯示實際值
    tierBefore,
    tierAfter,
    promoted: tierAfter.index > tierBefore.index,
    demoted: tierAfter.index < tierBefore.index,
    rank: next,
  };
}

export function clearRank(storage = defaultStorage()) {
  if (!storage) return false;
  try {
    storage.removeItem(RANK_KEY);
    return true;
  } catch {
    return false;
  }
}

// 結算結果 -> 人看的一行字（對局結束橫幅/戰績頁共用）。
export function rankResultText(outcome) {
  if (!outcome?.applied) return '';
  const sign = outcome.delta > 0 ? `+${outcome.delta}` : `${outcome.delta}`;
  const tier = outcome.tierAfter;
  let text = `🏅 段位分 ${sign}（${outcome.before} → ${outcome.after}，${tier.icon} ${tier.label}）`;
  if (outcome.promoted) text += `，🎉 晉升${tier.label}！`;
  else if (outcome.demoted) text += `，降回${tier.label}`;
  else if (tier.next) text += `，距${tier.next.label}還差 ${tier.pointsToNext} 分`;
  return text;
}
