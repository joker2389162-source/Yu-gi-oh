// 本機對戰紀錄與勝負統計（只存 localStorage，不上傳任何伺服器）。
//
// 設計原則：
// - 純函式邏輯（建紀錄／新增去重／上限裁切／統計計算）與 storage 分離，
//   storage 可注入假物件，方便在 Node 測試（server/scripts/test-match-records.mjs）。
// - 每場紀錄有唯一 id；addRecord 以 id 去重，同一場重複觸發（例如線上
//   斷線重連後又收到結束狀態、或對手離開與 game-end 先後到達）只記一次。
// - 只記「有勝負的已結束對局」：中途離開／未結束不記錄（避免把練習中斷
//   算成敗場，也避免線上自己按離開被記敗）。線上對手離開（opponent_left）
//   且對局已開始時，視為對手棄權、本機玩家獲勝。
// - 勝負以本機玩家視角：PvE／線上／教學 result 為 'win'|'loss'；
//   本機雙人沒有「本機玩家」，result 為 null，改記 winnerIndex（0=玩家1）。

import { DECK_COLORS, DECK_COLOR_LABELS, dominantDeckColor, deckKindOf } from '../../shared/engine/deckSync.js';

export { DECK_COLORS, DECK_COLOR_LABELS, dominantDeckColor, deckKindOf };
export const MATCH_RECORDS_KEY = 'bs_match_records_v1';
export const MAX_MATCH_RECORDS = 200;

export const MATCH_MODES = ['pve', 'hotseat', 'online', 'tutorial', 'coop', 'story', 'weekly'];
export const MATCH_MODE_LABELS = {
  pve: '單機對電腦',
  hotseat: '本機雙人',
  online: '連線對戰',
  tutorial: '教學對局',
  coop: '雙人合作 2v2',
  story: '故事模式',
  weekly: '限時活動',
};
export const AI_DIFFICULTY_LABELS = { easy: '簡單', normal: '普通', hard: '困難' };

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null; // 隱私模式等存取 localStorage 直接拋錯的環境
  }
}

export function makeMatchRecordId(prefix = 'match') {
  return `${prefix}_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e9).toString(36)}`;
}

const cleanName = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

// 把任意輸入整理成合法紀錄；不合法（模式不明、沒有勝者＝未結束）回 null，
// 呼叫端據此不記錄。finishedAt 可傳 Date／ISO 字串，預設現在。
export function buildMatchRecord(input = {}) {
  if (!input || typeof input !== 'object') return null;
  const mode = MATCH_MODES.includes(input.mode) ? input.mode : null;
  if (!mode) return null;
  const winnerIndex = input.winnerIndex === 0 || input.winnerIndex === 1 || input.winnerIndex === 'draw' ? input.winnerIndex : null; // 批次38 平手
  if (winnerIndex === null) return null; // 未結束／無勝負，不記錄

  const deckNames = Array.isArray(input.deckNames)
    ? [cleanName(input.deckNames[0]), cleanName(input.deckNames[1])]
    : [null, null];
  // 批次9 分析欄位：雙方牌組 id/主色/來源與先攻玩家。舊紀錄沒有這些
  // 欄位 → null，統計歸「未知」不硬猜；my*/opponent*/wentFirst 一律推導。
  const cleanId = (v) => (typeof v === 'string' && v.trim() && v.length <= 64 ? v.trim() : null);
  const pair = (v, clean) => (Array.isArray(v) ? [clean(v[0]), clean(v[1])] : [null, null]);
  const deckIds = pair(input.deckIds, cleanId);
  const deckColors = pair(input.deckColors, (v) => (DECK_COLORS.includes(v) ? v : null));
  const deckKinds = pair(input.deckKinds, (v) => (v === 'starter' || v === 'own' ? v : null));
  const firstPlayerIndex = input.firstPlayerIndex === 0 || input.firstPlayerIndex === 1
    ? input.firstPlayerIndex : null;
  const myIndex = input.myIndex === 0 || input.myIndex === 1 ? input.myIndex : null;
  // 本機雙人雙方都是本機玩家，myIndex 無意義，一律 null。
  const effectiveMyIndex = mode === 'hotseat' ? null : (myIndex ?? 0);

  const when = input.finishedAt instanceof Date
    ? input.finishedAt
    : (input.finishedAt ? new Date(input.finishedAt) : new Date());
  const turns = Number.isFinite(input.turns) && input.turns > 0 ? Math.floor(input.turns) : null;
  const aiDifficulty = ['easy', 'normal', 'hard'].includes(input.aiDifficulty)
    ? input.aiDifficulty
    : null;

  return {
    id: typeof input.id === 'string' && input.id ? input.id : makeMatchRecordId(mode),
    finishedAt: Number.isNaN(when.getTime()) ? new Date().toISOString() : when.toISOString(),
    mode,
    result: winnerIndex === 'draw' ? 'draw' : effectiveMyIndex === null ? null : (winnerIndex === effectiveMyIndex ? 'win' : 'loss'),
    winnerIndex,
    myIndex: effectiveMyIndex,
    deckNames,
    myDeckName: effectiveMyIndex === null ? null : deckNames[effectiveMyIndex],
    opponentDeckName: effectiveMyIndex === null ? null : deckNames[effectiveMyIndex === 0 ? 1 : 0],
    deckIds,
    myDeckId: effectiveMyIndex === null ? null : deckIds[effectiveMyIndex],
    opponentDeckId: effectiveMyIndex === null ? null : deckIds[effectiveMyIndex === 0 ? 1 : 0],
    deckColors,
    myColor: effectiveMyIndex === null ? null : deckColors[effectiveMyIndex],
    opponentColor: effectiveMyIndex === null ? null : deckColors[effectiveMyIndex === 0 ? 1 : 0],
    deckKinds,
    myDeckKind: effectiveMyIndex === null ? null : deckKinds[effectiveMyIndex],
    opponentDeckKind: effectiveMyIndex === null ? null : deckKinds[effectiveMyIndex === 0 ? 1 : 0],
    firstPlayerIndex,
    wentFirst: effectiveMyIndex === null || firstPlayerIndex === null
      ? null : effectiveMyIndex === firstPlayerIndex,
    turns,
    // AI 難度只在對電腦時有意義（教學固定簡單）；雙人／線上存 null。
    aiDifficulty: mode === 'pve' || mode === 'tutorial' || mode === 'coop' || mode === 'story' || mode === 'weekly' ? aiDifficulty : null,
    endReason: typeof input.endReason === 'string' && input.endReason ? input.endReason : 'game-end',
    // 批次17 好友對戰戰績：線上對手暱稱/好友 ID（playUI 從伺服器
    // nicknames/friendIds 帶入；舊紀錄/單機沒有 → null，不硬猜）。
    opponentNickname: mode === 'online' ? cleanName(input.opponentNickname)?.slice(0, 24) || null : null,
    opponentFriendId: mode === 'online'
      && /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/.test(String(input.opponentFriendId || ''))
      ? String(input.opponentFriendId) : null,
    // 批次21 本機排行榜：對手段位分（隨機配對時伺服器給的 ratings；
    // 房號房/好友挑戰通常沒有 → null，排行榜顯示未知不硬猜）。
    // 批次22 起 profileSync 白名單已含此欄位，同步還原後保留。
    opponentRating: mode === 'online' && Number.isFinite(Number(input.opponentRating))
      && input.opponentRating !== null && input.opponentRating !== undefined
      ? Math.min(9999, Math.max(0, Math.floor(Number(input.opponentRating))))
      : null,
    // 批次23 全域榜防洗分：是否排位場＋實際段位變化（上報附近期
    // 排位摘要驗證一致性用）。舊紀錄沒有 → ranked false/delta null，
    // 摘要只採有標記的場次，不硬猜。
    ranked: mode === 'online' && input.ranked === true,
    ratingDelta: mode === 'online' && input.ranked === true
      && Number.isFinite(Number(input.ratingDelta))
      && input.ratingDelta !== null && input.ratingDelta !== undefined
      ? Math.min(25, Math.max(-15, Math.floor(Number(input.ratingDelta)))) : null,
    ratingAfter: mode === 'online' && input.ranked === true
      && Number.isFinite(Number(input.ratingAfter))
      && input.ratingAfter !== null && input.ratingAfter !== undefined
      ? Math.min(9999, Math.max(0, Math.floor(Number(input.ratingAfter)))) : null,
  };
}

export function loadMatchRecords(storage = defaultStorage()) {
  if (!storage) return [];
  try {
    const raw = storage.getItem(MATCH_RECORDS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // 逐筆重新正規化：舊版／被手改壞的資料直接丟棄，不讓統計頁爆掉。
    return parsed.map((r) => buildMatchRecord(r)).filter(Boolean).slice(0, MAX_MATCH_RECORDS);
  } catch {
    return [];
  }
}

function saveMatchRecords(records, storage) {
  if (!storage) return false;
  try {
    storage.setItem(MATCH_RECORDS_KEY, JSON.stringify(records));
    return true;
  } catch {
    return false; // 配額滿／隱私模式：紀錄寫不進去不影響對局
  }
}

// 新增一場（最新在前）。回 { added, records }：
// - 紀錄不合法（未結束等）或 id 已存在（同一場重複觸發）→ added:false
// - 超過上限刪最舊（陣列尾端）
export function addMatchRecord(input, storage = defaultStorage()) {
  const record = buildMatchRecord(input);
  const records = loadMatchRecords(storage);
  if (!record) return { added: false, records };
  if (records.some((r) => r.id === record.id)) return { added: false, records };
  const next = [record, ...records].slice(0, MAX_MATCH_RECORDS);
  saveMatchRecords(next, storage);
  return { added: true, records: next };
}

export function clearMatchRecords(storage = defaultStorage()) {
  if (!storage) return false;
  try {
    storage.removeItem(MATCH_RECORDS_KEY);
    return true;
  } catch {
    return false;
  }
}

// 整包取代本機戰績（雲端合併結果寫回用，見 profile.js）：逐筆正規化、
// 依 id 去重、最新在前、上限裁切。回傳實際寫入的紀錄陣列。
export function replaceMatchRecords(records, storage = defaultStorage()) {
  const byId = new Map();
  for (const raw of Array.isArray(records) ? records : []) {
    const record = buildMatchRecord(raw);
    if (record && !byId.has(record.id)) byId.set(record.id, record);
  }
  const next = [...byId.values()]
    .sort((a, b) => Date.parse(b.finishedAt) - Date.parse(a.finishedAt))
    .slice(0, MAX_MATCH_RECORDS);
  saveMatchRecords(next, storage);
  return next;
}

const rate = (wins, losses) => (wins + losses > 0 ? wins / (wins + losses) : null);
const emptyBucket = () => ({ games: 0, wins: 0, losses: 0, winRate: null });

// 統計計算（純函式）：
// - total 含所有模式；wins/losses/winRate 以本機玩家視角，
//   本機雙人（result=null）不進勝率分母，另以 hotseatPlayerWins 呈現。
// - byDeck：PvE／線上／教學只算自己用的牌組（對手/AI 牌組不污染戰績）；
//   本機雙人雙方牌組都算，勝者牌組記勝、敗者牌組記敗。
// - byDifficulty：只含 PvE＋教學（有 aiDifficulty 的紀錄）。
// - byOpponentColor / byFirstSecond（批次9）：只算有勝負視角且欄位已知的
//   紀錄；舊紀錄缺欄位計入 unknown*Games 供 UI 說明，不污染勝率。
// - byDeck 以牌組 id 區分（同名不同副分開），無 id 的舊紀錄以名稱分組；
//   kind 標示預組（starter）/自組（own）/未知。
export function computeMatchStats(records) {
  const list = (Array.isArray(records) ? records : [])
    .map((r) => buildMatchRecord(r)).filter(Boolean);

  const byMode = Object.fromEntries(MATCH_MODES.map((m) => [m, emptyBucket()]));
  const byDifficulty = Object.fromEntries(
    Object.keys(AI_DIFFICULTY_LABELS).map((d) => [d, emptyBucket()]),
  );
  const deckMap = new Map();
  const deckBucket = (name, id = null, kind = null) => {
    const key = id ? `id:${id}` : `name:${name}`;
    if (!deckMap.has(key)) deckMap.set(key, { name, id, kind, ...emptyBucket() });
    const bucket = deckMap.get(key);
    if (!bucket.kind && kind) bucket.kind = kind;
    return bucket;
  };
  const colorMap = new Map(DECK_COLORS.map((c) => [c, { color: c, label: DECK_COLOR_LABELS[c], ...emptyBucket() }]));
  const byFirstSecond = { first: emptyBucket(), second: emptyBucket() };
  let unknownOpponentColorGames = 0;
  let unknownFirstSecondGames = 0;

  let wins = 0;
  let losses = 0;
  const hotseatPlayerWins = [0, 0];

  for (const r of list) {
    const modeBucket = byMode[r.mode];
    modeBucket.games++;
    if (r.result === 'win') { wins++; modeBucket.wins++; }
    if (r.result === 'loss') { losses++; modeBucket.losses++; }
    if (r.mode === 'hotseat') hotseatPlayerWins[r.winnerIndex]++;

    if (r.aiDifficulty && byDifficulty[r.aiDifficulty]) {
      const b = byDifficulty[r.aiDifficulty];
      b.games++;
      if (r.result === 'win') b.wins++;
      if (r.result === 'loss') b.losses++;
    }

    if (r.mode === 'hotseat') {
      r.deckNames.forEach((name, idx) => {
        if (!name) return;
        const b = deckBucket(name, r.deckIds[idx], r.deckKinds[idx]);
        b.games++;
        if (idx === r.winnerIndex) b.wins++; else b.losses++;
      });
    } else if (r.myDeckName) {
      const b = deckBucket(r.myDeckName, r.myDeckId, r.myDeckKind);
      b.games++;
      if (r.result === 'win') b.wins++;
      if (r.result === 'loss') b.losses++;
    }

    if (r.result === 'win' || r.result === 'loss') {
      if (r.opponentColor && colorMap.has(r.opponentColor)) {
        const b = colorMap.get(r.opponentColor);
        b.games++;
        if (r.result === 'win') b.wins++; else b.losses++;
      } else {
        unknownOpponentColorGames++;
      }
      if (r.wentFirst === true || r.wentFirst === false) {
        const b = r.wentFirst ? byFirstSecond.first : byFirstSecond.second;
        b.games++;
        if (r.result === 'win') b.wins++; else b.losses++;
      } else {
        unknownFirstSecondGames++;
      }
    }
  }

  for (const b of [
    ...Object.values(byMode), ...Object.values(byDifficulty), ...deckMap.values(),
    ...colorMap.values(), byFirstSecond.first, byFirstSecond.second,
  ]) {
    b.winRate = rate(b.wins, b.losses);
  }

  return {
    total: list.length,
    wins,
    losses,
    winRate: rate(wins, losses),
    hotseatPlayerWins,
    byMode,
    byDifficulty,
    byDeck: [...deckMap.values()].sort((a, b) => b.games - a.games || b.wins - a.wins),
    byOpponentColor: [...colorMap.values()].filter((b) => b.games > 0)
      .sort((a, b) => b.games - a.games || b.wins - a.wins),
    unknownOpponentColorGames,
    byFirstSecond,
    unknownFirstSecondGames,
    recent: list, // 已是最新在前（loadMatchRecords／addMatchRecord 維持此序）
  };
}

export function formatWinRate(winRate) {
  return winRate === null || winRate === undefined ? '—' : `${Math.round(winRate * 100)}%`;
}
