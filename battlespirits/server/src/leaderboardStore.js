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
//
// 批次23 強化（recent 佐證）：新版 client 上報附最近 20 場排位
// 結果（recent:[{result,delta,at}]，見 client leaderboard.js 的
// buildRecentRankedSummary），伺服器做一致性驗證並回傳
// verification {ok, issues, recentGames, recentWins, recentLosses}：
// - wins/losses 不可比上次減少（夾回上次值，'totals-decreased'）；
// - 既有條目上漲上限 = min(200, 25×新增勝場)，且新增勝場須有
//   recent 中上次上報時間附近之後的勝場佐證，佐證不足再夾到
//   25×佐證勝場（'unverified-gain'）；帶了 recent（即使空陣列）
//   卻無佐證想漲分 → 上漲上限 0；
// - 首次上報若 recent 涵蓋全部場次，rating 不可超過由 0 逐場
//   重播（勝+25/敗-15、下限 0）的結果（'rating-exceeds-replay'）。
// 舊版相容（與批次22既有測試衝突時的取捨，批次23 明定優先讓
// 舊測試過）：完全沒帶 recent 欄位的上報視為舊版 client——首次
// 仍可到 600、既有條目仍走舊規則單次 +200（issue
// 'recent-missing-legacy'，verification.ok=false 標示未驗證）。
// 但條目一旦帶過 recent 上報就標記 verified 並持久化，之後即使
// 省略 recent 也走嚴格規則，不能靠拿掉欄位退回舊路徑。已知
// 殘餘漏洞：從未驗證過的條目（或新 ID）故意省略 recent 仍能用
// 舊路徑每次 +200 慢慢爬（受限流約束）——這是無帳號/本機分
// 架構＋舊版相容的已知上限，不假裝能擋；新版 client 一律帶
// recent，誠實玩家第一次上報後即鎖定嚴格規則。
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
import {
  sanitizeRating, RANK_WIN_POINTS, RANK_LOSS_POINTS,
} from '../../shared/engine/rank.js';

export const MAX_LEADERBOARD_ENTRIES = 500;
export const LEADERBOARD_FIRST_SUBMIT_MAX_RATING = 600;
export const LEADERBOARD_MAX_RATING_GAIN = 200;
export const LEADERBOARD_DEFAULT_LIMIT = 50;
export const LEADERBOARD_MAX_LIMIT = 100;
// 批次23 recent 佐證參數（client/js/leaderboard.js 同步定義上限）。
export const LEADERBOARD_RECENT_LIMIT = 20;
export const LEADERBOARD_RECENT_FUTURE_TOLERANCE_MS = 5 * 60 * 1000;
export const LEADERBOARD_RECENT_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;
// 佐證勝場的時間門檻寬容：at > 上次 updatedAt - 5 分鐘（容忍
// client/server 時鐘差與上報延遲；同一場勝場不能重複佐證靠
// 「新增勝場數」上限擋，不靠時間門檻）。
export const LEADERBOARD_EVIDENCE_GRACE_MS = 5 * 60 * 1000;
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

/**
 * 清理上報的 recent（批次23）：最多取最後 20 筆（client 送
 * 時間升冪的最近 20 場，超量取尾端＝最新者），逐筆驗證：
 * result 合法、at 為有限正數 ms、delta 勝須 =+25／敗須在
 * -15..0、at 不可未來超過 now+5 分鐘、不可早於 now-180 天、
 * 須非遞減（與上一筆「保留」者比）。違規筆丟棄並記 issue 代碼
 * （同代碼只記一次）。回 { recent, issues }，recent 為保留筆
 * （維持送入順序，不重排——順序本身就是一致性證據）。
 */
export function sanitizeLeaderboardRecent(raw, now = Date.now()) {
  const issues = [];
  const addIssue = (code) => { if (!issues.includes(code)) issues.push(code); };
  if (!Array.isArray(raw)) {
    return { recent: [], issues: ['recent-invalid'] };
  }
  let list = raw;
  if (list.length > LEADERBOARD_RECENT_LIMIT) {
    addIssue('recent-truncated');
    list = list.slice(-LEADERBOARD_RECENT_LIMIT);
  }
  const recent = [];
  let lastAt = null;
  for (const item of list) {
    if (!item || typeof item !== 'object'
      || (item.result !== 'win' && item.result !== 'loss')) {
      addIssue('recent-invalid-entry');
      continue;
    }
    const at = Number(item.at);
    if (!Number.isFinite(at) || at <= 0) {
      addIssue('recent-invalid-entry');
      continue;
    }
    const delta = Number(item.delta);
    const deltaOk = item.result === 'win'
      ? delta === RANK_WIN_POINTS
      : Number.isFinite(delta) && delta >= -RANK_LOSS_POINTS && delta <= 0;
    if (!deltaOk) {
      addIssue('recent-invalid-delta');
      continue;
    }
    if (at > now + LEADERBOARD_RECENT_FUTURE_TOLERANCE_MS) {
      addIssue('recent-future');
      continue;
    }
    if (at < now - LEADERBOARD_RECENT_MAX_AGE_MS) {
      addIssue('recent-too-old');
      continue;
    }
    if (lastAt !== null && at < lastAt) {
      addIssue('recent-out-of-order');
      continue;
    }
    lastAt = at;
    recent.push({ result: item.result, delta, at: Math.floor(at) });
  }
  return { recent, issues };
}

/** 由 0 分逐場重播 recent 的 rating（勝+25/敗-15、下限 0）。 */
export function replayLeaderboardRating(recent) {
  let rating = 0;
  for (const r of Array.isArray(recent) ? recent : []) {
    rating = Math.max(
      0,
      rating + (r.result === 'win' ? RANK_WIN_POINTS : -RANK_LOSS_POINTS),
    );
  }
  return rating;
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
    // 批次23：曾帶 recent 上報過的條目鎖定嚴格驗證（內部欄位，
    // publicLeaderboardEntry 不外洩）。舊存檔沒有此欄位＝未驗證。
    verified: raw.verified === true,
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
   * rank, total, evicted, persisted, verification }；輸入不合法回
   * { ok:false, error }。verification（批次23）=
   * { ok, issues:[代碼], recentGames, recentWins, recentLosses }，
   * ok 表示本次上報通過一致性驗證（issues 為空），recent* 為
   * 「採信」筆數（清理後、且不超過上報總場次夾值後）。
   *
   * rating 夾值（下降一律不限）：
   * - 首次：上限 600；帶 recent 且涵蓋全部場次時再夾到逐場
   *   重播結果。沒帶 recent 欄位（舊版 client）維持 600 相容。
   * - 既有＋嚴格模式（帶 recent，或條目曾驗證過）：上漲上限
   *   min(200, 25×新增勝場)，且須有 recent 勝場佐證（at 在
   *   上次 updatedAt-5 分鐘之後），佐證不足夾到 25×佐證勝場；
   *   無 recent/空 recent 想漲分 → 上漲上限 0。
   * - 既有＋舊版相容（從未驗證且沒帶 recent 欄位）：舊規則
   *   單次 +200（批次22 測試與舊 client 相容，見檔頭說明）。
   * wins/losses 不可比上次減少（夾回上次值）。
   * 榜滿 500 時最低分/最舊被淘汰——剛上報的條目若被淘汰，
   * evicted:true、rank:null（entry 仍回夾值後內容）。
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
    const nowMs = Number.isFinite(Number(now)) && Number(now) > 0
      ? Math.floor(Number(now)) : Date.now();

    // recent 是否「有帶」決定嚴格/相容模式：欄位缺席＝舊版
    // client；帶了（即使空陣列/不合法）＝新版，走嚴格驗證，
    // 且條目從此標記 verified，之後省略欄位也不能退回相容。
    const hasRecentField = Object.prototype.hasOwnProperty.call(input, 'recent')
      && input.recent !== undefined;
    const strict = hasRecentField || existing?.verified === true;
    const issues = [];
    const addIssue = (code) => { if (!issues.includes(code)) issues.push(code); };

    let cleanedRecent = [];
    if (hasRecentField) {
      const cleaned = sanitizeLeaderboardRecent(input.recent, nowMs);
      cleanedRecent = cleaned.recent;
      for (const code of cleaned.issues) addIssue(code);
    } else if (strict) {
      addIssue('recent-missing'); // 已驗證條目省略 recent：無佐證
    } else {
      addIssue('recent-missing-legacy'); // 舊版 client 相容路徑
    }

    // 總場次不可倒退：夾回上次值（嚴格/相容都適用，不影響
    // 批次22 測試——它從未上報減少的場次）。
    let wins = sanitizeWinsLosses(input.wins);
    let losses = sanitizeWinsLosses(input.losses);
    if (existing && (wins < existing.wins || losses < existing.losses)) {
      addIssue('totals-decreased');
      wins = Math.max(wins, existing.wins);
      losses = Math.max(losses, existing.losses);
    }

    // recent 勝/敗不可超過上報總勝/敗：超出部分不採信。夾值
    // 方式：依時間順序保留每種結果的前 wins/losses 筆、丟棄
    // 之後超出的同種筆——重播/佐證都只看採信筆，捏造的額外
    // 勝場（通常排在後面湊數）先被丟，偏保守。
    const rawRecentWins = cleanedRecent.filter((r) => r.result === 'win').length;
    const rawRecentLosses = cleanedRecent.length - rawRecentWins;
    if (rawRecentWins > wins || rawRecentLosses > losses) {
      addIssue('recent-exceeds-totals');
    }
    let winQuota = wins;
    let lossQuota = losses;
    const trustedRecent = cleanedRecent.filter((r) => {
      if (r.result === 'win') {
        if (winQuota <= 0) return false;
        winQuota--;
        return true;
      }
      if (lossQuota <= 0) return false;
      lossQuota--;
      return true;
    });
    const recentWins = trustedRecent.filter((r) => r.result === 'win').length;
    const recentLosses = trustedRecent.length - recentWins;

    let cap;
    if (!existing) {
      cap = LEADERBOARD_FIRST_SUBMIT_MAX_RATING;
      // 首次＋recent 涵蓋全部場次：rating 不可超過逐場重播。
      // recent 未涵蓋全部（老玩家只有最近 20 場）或沒帶
      // recent（舊玩家相容）時只受 600 上限。
      if (hasRecentField && trustedRecent.length > 0
        && trustedRecent.length === wins + losses) {
        const replayed = replayLeaderboardRating(trustedRecent);
        if (requestedRating > replayed) addIssue('rating-exceeds-replay');
        cap = Math.min(cap, replayed);
      }
    } else if (!strict) {
      cap = existing.rating + LEADERBOARD_MAX_RATING_GAIN; // 舊規則
    } else {
      const newWins = Math.max(0, wins - existing.wins);
      const evidenceWins = trustedRecent.filter(
        (r) => r.result === 'win'
          && r.at > existing.updatedAt - LEADERBOARD_EVIDENCE_GRACE_MS,
      ).length;
      // 上漲須同時滿足：單次上限、新增勝場×25、佐證勝場×25。
      // 同一場勝場重複上報時 newWins 不再增加，無法重複佐證。
      const gainCap = Math.min(
        LEADERBOARD_MAX_RATING_GAIN,
        RANK_WIN_POINTS * newWins,
        RANK_WIN_POINTS * evidenceWins,
      );
      if (requestedRating > existing.rating + gainCap
        && evidenceWins < newWins) {
        addIssue('unverified-gain');
      } else if (requestedRating > existing.rating + gainCap
        && newWins === 0) {
        // 場次沒增加卻想漲分（或空 recent）：同屬無佐證上漲。
        addIssue('unverified-gain');
      }
      cap = existing.rating + gainCap;
    }
    const rating = Math.min(requestedRating, cap);
    const entry = {
      playerId,
      nickname,
      rating,
      wins,
      losses,
      updatedAt: nowMs,
      verified: strict,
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
      verification: {
        ok: issues.length === 0,
        issues,
        recentGames: trustedRecent.length,
        recentWins,
        recentLosses,
      },
    };
  }
}
