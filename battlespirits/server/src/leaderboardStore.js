// 全域排行榜的伺服器端儲存（批次22）。
//
// 誠實限制（榮譽榜性質，UI 文案有明寫）：段位分存在 client 本機
// （localStorage），伺服器無法驗證真偽——上報值理論上可偽造，
// 本榜不是防作弊的權威排名。防洗分只能減緩、不能杜絕：
// - 請求限流（index.js 的 RateLimiter，LEADERBOARD_RATE_LIMIT，
//   預設每 IP 每分鐘 10 次）；
// - 新 playerId 首次上報 rating 上限 600（防新帳號直接登頂）；
// - 既有條目單次上漲上限 +200，超過夾住並回報 clamped（下降不限，
//   真實分數高於上限者要分多次上報逐步爬升）。
// 重複上報仍能以每次 +200 慢慢爬——這是無帳號/本機分架構的已知
// 上限，不假裝能擋。
//
// 身分：playerId 是 client 本機產生的穩定隨機 ID（lb_ + 32 hex，
// 128 bit），等同這筆條目的憑證——知道 playerId 的人就能改寫該
// 條目，所以 list/回傳絕不含 playerId 全文，只回雜湊短碼 idHash
// 供 client 認出自己那列（client 端以同一雜湊函式計算比對，
// 見 client/js/leaderboard.js 的 leaderboardPlayerIdHash，兩邊必須
// 一致）。換裝置/清瀏覽器資料會產生新 playerId、變成新條目，
// 舊條目留在榜上直到被上限淘汰（無刪除機制）。
//
// 持久化：JSON 檔案（LEADERBOARD_FILE 可指定路徑，預設
// server/data/leaderboard.json），原子寫入（tmp + rename），
// 壞檔改名保留、從空開始。誠實標示：免費部署平台（如 Render
// free）檔案系統通常不持久，重新部署/重啟可能清空全域榜。
// 寫檔失敗退回純記憶體（persisted:false），不擋上報。
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { sanitizeNickname } from '../../shared/engine/profileSync.js';
import { sanitizeRating } from '../../shared/engine/rank.js';

export const MAX_LEADERBOARD_ENTRIES = 500;
export const LEADERBOARD_FIRST_SUBMIT_MAX_RATING = 600;
export const LEADERBOARD_MAX_RATING_GAIN = 200;
export const LEADERBOARD_DEFAULT_LIMIT = 50;
export const LEADERBOARD_MAX_LIMIT = 100;
const MAX_WINS_LOSSES = 999_999;

// client 產生的 playerId 格式（client/js/leaderboard.js 同步定義）。
export const LEADERBOARD_PLAYER_ID_RE = /^lb_[0-9a-f]{32}$/;

export function isValidLeaderboardPlayerId(raw) {
  return typeof raw === 'string' && LEADERBOARD_PLAYER_ID_RE.test(raw);
}

/**
 * playerId 的公開短碼（認自己用，非驗證憑證）：cyrb53 雙種子雜湊
 * 取 16 hex。playerId 本身 128 bit 熵，短碼無法反推全文；
 * client 端有同一實作（leaderboardPlayerIdHash）自行計算比對。
 */
export function leaderboardIdHash(playerId) {
  const str = `bs-leaderboard:${String(playerId || '')}`;
  const cyrb53 = (seed) => {
    let h1 = 0xdeadbeef ^ seed;
    let h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
  };
  return (cyrb53(0) + cyrb53(0x9e3779b9)).slice(0, 16);
}

function sanitizeWinsLosses(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(MAX_WINS_LOSSES, Math.max(0, Math.floor(n)));
}

const winRateOf = (e) => (e.wins + e.losses > 0 ? e.wins / (e.wins + e.losses) : -1);

// 排序：rating 降冪 → 勝率降冪（無場次最後）→ 勝場降冪 →
// updatedAt 新到舊 → 暱稱（決定性排序，完全平手時穩定）。
export function compareLeaderboardEntries(a, b) {
  if (a.rating !== b.rating) return b.rating - a.rating;
  const ar = winRateOf(a);
  const br = winRateOf(b);
  if (ar !== br) return br - ar;
  if (a.wins !== b.wins) return b.wins - a.wins;
  if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt;
  return a.nickname < b.nickname ? -1 : a.nickname > b.nickname ? 1 : 0;
}

/** 對外公開形狀：不含 playerId 全文，只給雜湊短碼。 */
export function publicLeaderboardEntry(entry) {
  return {
    idHash: leaderboardIdHash(entry.playerId),
    nickname: entry.nickname,
    rating: entry.rating,
    wins: entry.wins,
    losses: entry.losses,
    updatedAt: entry.updatedAt,
  };
}

// 讀檔/外部輸入整理成合法條目；不合法回 null。
function sanitizeEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!isValidLeaderboardPlayerId(raw.playerId)) return null;
  const nickname = sanitizeNickname(raw.nickname);
  if (!nickname) return null;
  const updatedAt = Number(raw.updatedAt);
  return {
    playerId: raw.playerId,
    nickname,
    rating: sanitizeRating(raw.rating),
    wins: sanitizeWinsLosses(raw.wins),
    losses: sanitizeWinsLosses(raw.losses),
    updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? Math.floor(updatedAt) : 0,
  };
}

export class LeaderboardStore {
  constructor(filePath, { maxEntries = MAX_LEADERBOARD_ENTRIES } = {}) {
    this.filePath = filePath;
    this.maxEntries = Math.max(1, Math.floor(maxEntries) || MAX_LEADERBOARD_ENTRIES);
    this.entries = new Map(); // playerId -> {playerId,nickname,rating,wins,losses,updatedAt}
    this.persisted = true;
    this.load();
  }

  get size() {
    return this.entries.size;
  }

  load() {
    if (!existsSync(this.filePath)) return;
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf-8'));
      for (const raw of Array.isArray(parsed.entries) ? parsed.entries : []) {
        const entry = sanitizeEntry(raw);
        if (!entry) continue;
        const prev = this.entries.get(entry.playerId);
        if (!prev || entry.updatedAt >= prev.updatedAt) this.entries.set(entry.playerId, entry);
      }
      this.prune();
    } catch (err) {
      const backup = `${this.filePath}.corrupt-${Date.now()}`;
      try { renameSync(this.filePath, backup); } catch { /* ignore */ }
      console.warn(`全域排行榜儲存檔損壞，已改名為 ${backup} 並從空開始：${err.message}`);
    }
  }

  persist() {
    try {
      mkdirSync(dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      writeFileSync(tmp, JSON.stringify({ version: 1, entries: [...this.entries.values()] }));
      renameSync(tmp, this.filePath);
      this.persisted = true;
    } catch (err) {
      console.warn(`全域排行榜寫檔失敗，暫存記憶體（重啟會遺失）：${err.message}`);
      this.persisted = false;
    }
    return this.persisted;
  }

  // 超上限時刪最低分（同分刪最舊 updatedAt、再比勝場少者）。
  prune() {
    if (this.entries.size <= this.maxEntries) return;
    const sorted = [...this.entries.values()].sort(compareLeaderboardEntries);
    this.entries = new Map(sorted.slice(0, this.maxEntries).map((e) => [e.playerId, e]));
  }

  /** 依名次排序的公開榜單（不含 playerId 全文）。 */
  list(limit = LEADERBOARD_DEFAULT_LIMIT) {
    const n = Math.floor(Number(limit));
    const cap = Number.isFinite(n) && n > 0
      ? Math.min(n, LEADERBOARD_MAX_LIMIT)
      : LEADERBOARD_DEFAULT_LIMIT;
    return [...this.entries.values()]
      .sort(compareLeaderboardEntries)
      .slice(0, cap)
      .map(publicLeaderboardEntry);
  }

  /** 該 playerId 目前名次（1 起）；不在榜上（被淘汰/不存在）回 null。 */
  rankOf(playerId) {
    if (!this.entries.has(playerId)) return null;
    const sorted = [...this.entries.values()].sort(compareLeaderboardEntries);
    const idx = sorted.findIndex((e) => e.playerId === playerId);
    return idx >= 0 ? idx + 1 : null;
  }

  /**
   * 上報一筆段位。回傳 { ok, isNew, clamped, requestedRating, entry,
   * rank, total, evicted, persisted }；輸入不合法回 { ok:false, error }。
   * rating 夾值：新 ID 上限 600、既有條目單次上漲上限 +200、
   * 下降不限。榜滿 500 時最低分/最舊被淘汰——剛上報的條目若被
   * 淘汰，evicted:true、rank:null（entry 仍回夾值後內容）。
   */
  submit(input = {}, now = Date.now()) {
    const playerId = typeof input.playerId === 'string' ? input.playerId.trim() : '';
    if (!isValidLeaderboardPlayerId(playerId)) {
      return { ok: false, error: 'playerId 格式錯誤，請重新整理頁面後再試' };
    }
    const nickname = sanitizeNickname(input.nickname);
    if (!nickname) return { ok: false, error: '請先設定暱稱再上報全域榜' };
    const requestedRating = sanitizeRating(input.rating);
    const existing = this.entries.get(playerId) || null;
    const cap = existing
      ? existing.rating + LEADERBOARD_MAX_RATING_GAIN
      : LEADERBOARD_FIRST_SUBMIT_MAX_RATING;
    const rating = Math.min(requestedRating, cap);
    const entry = {
      playerId,
      nickname,
      rating,
      wins: sanitizeWinsLosses(input.wins),
      losses: sanitizeWinsLosses(input.losses),
      updatedAt: Number.isFinite(Number(now)) && Number(now) > 0 ? Math.floor(Number(now)) : Date.now(),
    };
    this.entries.set(playerId, entry);
    this.prune();
    const persisted = this.persist();
    const evicted = !this.entries.has(playerId);
    return {
      ok: true,
      isNew: !existing,
      clamped: rating < requestedRating,
      requestedRating,
      entry: publicLeaderboardEntry(entry),
      rank: evicted ? null : this.rankOf(playerId),
      total: this.entries.size,
      evicted,
      persisted,
    };
  }
}
