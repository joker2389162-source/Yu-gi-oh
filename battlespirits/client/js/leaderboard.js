// 排行榜：本機榜（批次21，自己＋好友）＋全域榜 client（批次22，
// 伺服器榮譽榜——段位分本機保存、伺服器無法驗證真偽，上報值可
// 偽造；只有使用者主動按上報才送資料，不自動上報。防洗分與
// 持久化限制見 server/src/leaderboardStore.js 與 statsUI 文案）。
//
// 資料來源全在本機（無伺服器全域榜，UI 明寫「本機榜」）：
// - 自己：段位分與排位勝敗來自 loadRank()（shared/engine/rank.js）。
// - 好友：名單來自 friends.js 本機列表；勝場/勝率只計「與你的對戰
//   紀錄」（computeFriendBattleStats：好友贏你的場數/總對戰場數）——
//   本機沒有好友的全域戰績，不硬編數字。
// - 好友段位：最近一次對戰紀錄裡存的 opponentRating（批次21 起線上
//   對局結束時由 playUI 寫入 matchRecords；隨機配對時伺服器有給對手
//   分數，房號房/好友挑戰通常沒有）。沒有紀錄或舊紀錄無此欄位 →
//   rating null，顯示「未知」並排在已知段位之後。批次22 起
//   profileSync 白名單已含 opponentRating（僅 online、夾 0-9999），
//   戰績經同步碼雲端還原後好友段位不再遺失。
import { computeFriendBattleStats, friendDisplayName } from './friends.js';
import { rankTierFor, sanitizeRating } from '../../shared/engine/rank.js';
import { sanitizeNickname } from '../../shared/engine/profileSync.js';

/**
 * 每位好友最近一次已知段位分：records 中對手是該好友（ID 優先，
 * 無 ID 時暱稱完全相同，規則同 computeFriendBattleStats）且帶
 * opponentRating 的最新一筆。回 Map<friendId, { rating, at }>。
 */
export function latestFriendRatings(records, friends) {
  const list = Array.isArray(friends) ? friends : [];
  const byId = new Map(list.map((f) => [f.id, null]));
  const byNickname = new Map();
  for (const f of list) {
    if (f.nickname && !byNickname.has(f.nickname)) byNickname.set(f.nickname, f.id);
  }
  for (const r of Array.isArray(records) ? records : []) {
    if (!r || r.opponentRating === null || r.opponentRating === undefined) continue;
    if (!Number.isFinite(Number(r.opponentRating))) continue;
    const friendId = (r.opponentFriendId && byId.has(r.opponentFriendId))
      ? r.opponentFriendId
      : (!r.opponentFriendId && r.opponentNickname
        ? byNickname.get(r.opponentNickname) : null);
    if (!friendId) continue;
    const at = r.finishedAt || '';
    const prev = byId.get(friendId);
    if (!prev || at > prev.at) {
      byId.set(friendId, { rating: sanitizeRating(r.opponentRating), at });
    }
  }
  return byId;
}

const rateOf = (wins, losses) => (wins + losses > 0 ? wins / (wins + losses) : null);

/**
 * 組本機排行榜：self { name, rating, wins, losses }、friends 本機
 * 好友列表、records 本機戰績。依段位分排序（未知段位最後），
 * 同分依勝率、勝場、名稱。回 { rows, selfRank, friendCount }，
 * rows 每列 { rank, id, name, isSelf, rating, tier, wins, losses,
 * games, winRate, ratingAt }；好友列 wins/losses 是「對你」的勝敗。
 */
export function buildLocalLeaderboard({ self = {}, friends = [], records = [] } = {}) {
  const friendList = Array.isArray(friends) ? friends : [];
  const battleStats = computeFriendBattleStats(records, friendList);
  const ratings = latestFriendRatings(records, friendList);

  const selfRating = sanitizeRating(self.rating);
  const selfWins = Math.max(0, Math.floor(Number(self.wins) || 0));
  const selfLosses = Math.max(0, Math.floor(Number(self.losses) || 0));
  const rows = [{
    id: '__self__',
    name: (typeof self.name === 'string' && self.name.trim()) ? self.name.trim() : '你',
    isSelf: true,
    rating: selfRating,
    tier: rankTierFor(selfRating),
    wins: selfWins,
    losses: selfLosses,
    games: selfWins + selfLosses,
    winRate: rateOf(selfWins, selfLosses),
    ratingAt: null,
  }];

  for (const friend of friendList) {
    const s = battleStats.get(friend.id) || { games: 0, wins: 0, losses: 0 };
    const known = ratings.get(friend.id) || null;
    // computeFriendBattleStats 的 wins/losses 是「你」的勝敗；
    // 好友列要呈現好友視角：好友勝場 = 你輸的場數。
    const wins = s.losses;
    const losses = s.wins;
    rows.push({
      id: friend.id,
      name: friendDisplayName(friend),
      isSelf: false,
      rating: known ? known.rating : null,
      tier: known ? rankTierFor(known.rating) : null,
      wins,
      losses,
      games: s.games,
      winRate: rateOf(wins, losses),
      ratingAt: known ? known.at : null,
    });
  }

  rows.sort((a, b) => {
    if (a.rating === null && b.rating !== null) return 1;
    if (a.rating !== null && b.rating === null) return -1;
    if (a.rating !== b.rating) return (b.rating || 0) - (a.rating || 0);
    const ar = a.winRate === null ? -1 : a.winRate;
    const br = b.winRate === null ? -1 : b.winRate;
    if (ar !== br) return br - ar;
    if (a.wins !== b.wins) return b.wins - a.wins;
    if (a.isSelf !== b.isSelf) return a.isSelf ? -1 : 1;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
  rows.forEach((row, i) => { row.rank = i + 1; });

  return {
    rows,
    selfRank: rows.find((r) => r.isSelf)?.rank ?? null,
    friendCount: friendList.length,
  };
}

// ---- 全域排行榜（批次22）：伺服器榮譽榜的 client 純函式＋一次性請求 ----
//
// playerId：本機產生的穩定隨機 ID（lb_ + 32 hex，128 bit），存
// localStorage bs_leaderboard_id_v1，等同榜上那筆條目的憑證——
// 不要分享給別人（拿到的人能改寫你的條目）。伺服器回榜單時不給
// playerId 全文、只給雜湊短碼 idHash，client 以同一雜湊函式算出
// 自己的短碼來標記自己那列。換裝置/清瀏覽器資料會產生新 ID、
// 變成新條目，舊條目留在榜上直到被 500 上限淘汰（無刪除機制）。

export const LEADERBOARD_ID_KEY = 'bs_leaderboard_id_v1';
// 與 server/src/leaderboardStore.js 同步的夾值常數（UI 說明文案用；
// 測試會斷言兩邊一致，改一邊要改另一邊）。
export const LEADERBOARD_FIRST_SUBMIT_MAX_RATING = 600;
export const LEADERBOARD_MAX_RATING_GAIN = 200;
export const GLOBAL_LEADERBOARD_LIMIT = 50;

export const LEADERBOARD_PLAYER_ID_RE = /^lb_[0-9a-f]{32}$/;

export function isValidLeaderboardPlayerId(raw) {
  return typeof raw === 'string' && LEADERBOARD_PLAYER_ID_RE.test(raw);
}

/**
 * 產生新 playerId。bytes 可注入 16 bytes 方便測試；預設用
 * crypto.getRandomValues（128 bit 熵）。
 */
export function generateLeaderboardPlayerId(bytes = null) {
  const raw = bytes && bytes.length >= 16
    ? Uint8Array.from(bytes).slice(0, 16)
    : crypto.getRandomValues(new Uint8Array(16));
  return 'lb_' + [...raw].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null; // 隱私模式等存取 localStorage 直接拋錯的環境
  }
}

/**
 * 讀本機 playerId，沒有（或格式壞掉）就產生一組並存起來。
 * storage 不可用/寫入失敗時回傳當次產生的 ID（不持久：下次上報
 * 會變新條目，屬無 storage 環境的已知限制）。
 */
export function loadOrCreateLeaderboardPlayerId(storage = defaultStorage()) {
  try {
    const saved = storage?.getItem(LEADERBOARD_ID_KEY);
    if (isValidLeaderboardPlayerId(saved)) return saved;
  } catch { /* 讀不到就產生新的 */ }
  const created = generateLeaderboardPlayerId();
  try { storage?.setItem(LEADERBOARD_ID_KEY, created); } catch { /* 配額滿/隱私模式：不擋上報 */ }
  return created;
}

/**
 * playerId 的公開短碼，與 server leaderboardIdHash 同一實作
 * （cyrb53 雙種子取 16 hex）：比對榜單 idHash 認出自己那列。
 * 短碼無法反推 playerId 全文。
 */
export function leaderboardPlayerIdHash(playerId) {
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

const clampWinsLosses = (v) => Math.min(999_999, Math.max(0, Math.floor(Number(v) || 0)));

// ---- 批次23：最近排位戰績摘要（全域榜防洗分佐證）----
// 上報時附上最近 20 場排位結果，伺服器據此驗證 rating 上漲是否
// 有勝場佐證（規則見 server/src/leaderboardStore.js）。摘要只含
// result/delta/at，不含對手暱稱/牌組等其他戰績欄位。
export const LEADERBOARD_RECENT_LIMIT = 20;
export const LEADERBOARD_RECENT_WIN_DELTA = 25;
export const LEADERBOARD_RECENT_LOSS_DELTA = -15;

// delta 清理成伺服器接受的形狀：勝場固定 +25、敗場夾 -15..0
// （分數下限 0 時實際扣分可能少於 15）；缺失/不合法用預設值。
function cleanRecentDelta(result, raw) {
  if (result === 'win') return LEADERBOARD_RECENT_WIN_DELTA;
  const n = Number(raw);
  if (raw === null || raw === undefined || !Number.isFinite(n)) {
    return LEADERBOARD_RECENT_LOSS_DELTA;
  }
  return Math.min(0, Math.max(LEADERBOARD_RECENT_LOSS_DELTA, Math.floor(n)));
}

/**
 * 清理任意 recent 輸入成 [{ result:'win'|'loss', delta, at }]：
 * 只留 result 合法、at 為有限正數 ms 者，依 at 升冪、最多 20 筆
 * （取最新 20 筆）。payload 組裝與測試共用。
 */
export function sanitizeLeaderboardRecent(recent, limit = LEADERBOARD_RECENT_LIMIT) {
  const cap = Number.isFinite(Number(limit))
    ? Math.min(LEADERBOARD_RECENT_LIMIT, Math.max(0, Math.floor(Number(limit))))
    : LEADERBOARD_RECENT_LIMIT;
  if (!Array.isArray(recent) || cap === 0) return [];
  return recent
    .filter((r) => r && typeof r === 'object'
      && (r.result === 'win' || r.result === 'loss')
      && Number.isFinite(Number(r.at)) && Number(r.at) > 0)
    .map((r) => ({
      result: r.result,
      delta: cleanRecentDelta(r.result, r.delta),
      at: Math.floor(Number(r.at)),
    }))
    .sort((a, b) => a.at - b.at)
    .slice(-cap);
}

/**
 * 從本機戰績 records 組最近排位摘要：只計 ranked===true 且勝負
 * 可判定者（winnerIndex/myIndex 皆 0/1 時以其判定，否則退回
 * record.result）。finishedAt 為 ISO 字串（也接受 ms 數字），
 * ratingDelta 可能缺（舊紀錄）→ 勝 +25／敗 -15。輸出 at 升冪、
 * 最多 limit 筆（上限 20，取最新）。
 */
export function buildRecentRankedSummary(records, limit = LEADERBOARD_RECENT_LIMIT) {
  const summary = [];
  for (const r of Array.isArray(records) ? records : []) {
    if (!r || r.ranked !== true) continue;
    let result = null;
    if ((r.winnerIndex === 0 || r.winnerIndex === 1)
      && (r.myIndex === 0 || r.myIndex === 1)) {
      result = r.winnerIndex === r.myIndex ? 'win' : 'loss';
    } else if (r.result === 'win' || r.result === 'loss') {
      result = r.result;
    }
    if (!result) continue;
    const at = typeof r.finishedAt === 'number'
      ? r.finishedAt
      : Date.parse(r.finishedAt);
    if (!Number.isFinite(at) || at <= 0) continue;
    summary.push({
      result,
      delta: cleanRecentDelta(result, r.ratingDelta),
      at: Math.floor(at),
    });
  }
  return sanitizeLeaderboardRecent(summary, limit);
}

/**
 * 組 leaderboard_submit payload（暱稱/分數/勝敗先在本機清理）。
 * recent（批次23）：有傳入（即使空陣列）就清理後附上，伺服器
 * 據此做嚴格驗證；完全沒傳 recent 欄位＝舊版 client，伺服器走
 * 相容路徑（見 leaderboardStore.js 的 legacy 說明），所以這裡
 * 不能無條件補 recent:[]，否則舊呼叫端行為會被默默改變。
 */
export function buildLeaderboardSubmitPayload({
  playerId, nickname, rating, wins, losses, recent,
} = {}) {
  const payload = {
    type: 'leaderboard_submit',
    playerId: isValidLeaderboardPlayerId(playerId) ? playerId : '',
    nickname: sanitizeNickname(nickname),
    rating: sanitizeRating(rating),
    wins: clampWinsLosses(wins),
    losses: clampWinsLosses(losses),
  };
  if (recent !== undefined) payload.recent = sanitizeLeaderboardRecent(recent);
  return payload;
}

/**
 * 伺服器回傳的 entries（已依名次排序、不含 playerId 全文）轉成
 * 顯示列並標記自己：myIdHash 用 leaderboardPlayerIdHash(自己的
 * playerId) 算。保留伺服器順序（名次以伺服器為準），只做清理與
 * 勝率/段位推導。回 { rows, selfRank }，rows 每列 { rank, idHash,
 * name, isSelf, rating, tier, wins, losses, games, winRate, updatedAt }。
 */
export function buildGlobalLeaderboardRows(entries, myIdHash = '') {
  const rows = (Array.isArray(entries) ? entries : [])
    .filter((e) => e && typeof e === 'object')
    .map((e, i) => {
      const rating = sanitizeRating(e.rating);
      const wins = clampWinsLosses(e.wins);
      const losses = clampWinsLosses(e.losses);
      const idHash = typeof e.idHash === 'string' ? e.idHash : '';
      return {
        rank: i + 1,
        idHash,
        name: sanitizeNickname(e.nickname) || '（無暱稱）',
        isSelf: !!myIdHash && idHash === myIdHash,
        rating,
        tier: rankTierFor(rating),
        wins,
        losses,
        games: wins + losses,
        winRate: rateOf(wins, losses),
        updatedAt: Number.isFinite(Number(e.updatedAt)) && Number(e.updatedAt) > 0
          ? Math.floor(Number(e.updatedAt)) : 0,
      };
    });
  return { rows, selfRank: rows.find((r) => r.isSelf)?.rank ?? null };
}

// 一次性 WS 請求（仿 deckSyncClient.syncRequest）：開一條連線送一則
// leaderboard_*、等 leaderboard_result 就關閉，不干擾對戰連線。
// WebSocketImpl 可注入方便測試。
function leaderboardRequest(url, msg, { WebSocketImpl = null, timeoutMs = 20000 } = {}) {
  return new Promise((resolve, reject) => {
    const WS = WebSocketImpl || (typeof WebSocket !== 'undefined' ? WebSocket : null);
    if (!WS) {
      reject(new Error('此環境不支援 WebSocket，無法連上排行榜伺服器'));
      return;
    }
    const reqId = `lb_${Date.now()}_${Math.floor(Math.random() * 1e9)}`;
    let ws;
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws?.close(); } catch { /* ignore */ }
      fn(value);
    };
    const timer = setTimeout(
      () => finish(reject, new Error('排行榜請求逾時，請確認伺服器位址與網路後再試')),
      timeoutMs,
    );
    try {
      ws = new WS(url);
    } catch {
      finish(reject, new Error('伺服器位址格式錯誤'));
      return;
    }
    ws.onopen = () => ws.send(JSON.stringify({ ...msg, reqId }));
    ws.onerror = () => finish(reject, new Error('連不上排行榜伺服器，請確認伺服器位址（線上對戰頁可修改）'));
    ws.onclose = () => finish(reject, new Error('排行榜連線中斷，請再試一次'));
    ws.onmessage = (ev) => {
      let data;
      try {
        data = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (data.reqId !== reqId) return;
      if (data.type === 'leaderboard_result') finish(resolve, data);
      else if (data.type === 'error') finish(reject, new Error(data.message || '排行榜請求失敗'));
    };
  });
}

/**
 * 上報自己的段位並取得全域榜（伺服器回 leaderboard_result，含
 * entries 前 50、自己的 rank、clamped 夾值資訊）。只有使用者主動
 * 按按鈕時才呼叫——不自動上報。
 */
export function submitGlobalLeaderboard(url, payload, options = {}) {
  return leaderboardRequest(url, { ...payload, type: 'leaderboard_submit' }, options);
}

/** 只查全域榜（不上報）。 */
export function fetchGlobalLeaderboard(url, { limit = GLOBAL_LEADERBOARD_LIMIT, ...options } = {}) {
  return leaderboardRequest(url, { type: 'leaderboard_list', limit }, options);
}
