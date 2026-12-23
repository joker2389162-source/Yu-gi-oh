// 帳號（暱稱＋戰績＋每日挑戰）雲端備份的共用邏輯（client 與 server 共用
// 同一套合併語意，避免兩邊判定不一致）。沿用牌組雲端同步的同步碼機制：
// 無帳號、同步碼即憑證，同一組碼同時備份牌組與本 profile（見
// server/src/index.js 的 account_sync_* 與 deckSyncStore.js）。
//
// profile = {
//   version: 1,
//   nickname, nicknameUpdatedAt,          // 暱稱（線上對戰/大廳顯示）
//   matchRecords: [record...],            // 最近對局摘要（同 matchRecords.js 形狀，
//                                         // 不含重播；勝敗統計由紀錄推導，不另存計數，
//                                         // 避免兩台裝置合併時重複計數）
//   dailyRecords: { [dateKey]: record },  // 每日挑戰（連勝由紀錄推導）
//   rank: { rating, wins, losses, appliedIds, updatedAt }, // 段位分（批次9）
//   favoriteCards: { [cardId]: { starred, updatedAt } },   // 卡片收藏（批次9）
//   season: { current, history, pendingKey, acknowledgedKeys }, // 賽季峰值/結算（批次11）
//   achievementsSeen: [achievementId...], // 成就已看過清單（批次11，聯集）
//   storyProgress: { cleared: { [stageId]: { clearedAt, turns, deckName,
//                      attempts, updatedAt } }, updatedAt }, // 故事通關（批次16）
//   updatedAt,
// }
//
// 合併策略 mergeProfiles(local, remote)：聯集合併，永遠不因「對方沒有」而刪除，
// 也不覆蓋較新紀錄：
//   - matchRecords 依 id 取聯集；同 id 衝突以 finishedAt 較新者勝（平手保留 local）。
//     合併後依 finishedAt 新到舊排序、上限 200 場（與本機上限一致）。
//   - dailyRecords 依 dateKey 取聯集；同日衝突以 finishedAt 較「早」者勝——
//     每日挑戰只記第一場完成，較早的那筆才是正式結果，較晚的是練習場，
//     不能讓練習場洗掉正式勝負/連勝。finishedAt 缺失者輸給有時間者，平手保留 local。
//   - nickname 以 nicknameUpdatedAt 較新者勝（平手保留 local）；從未設定過的
//     裝置（空暱稱、時間 0）不會覆蓋雲端暱稱；主動清空（時間較新）則會同步清空。
//   - rank 以 updatedAt 較新整包勝（敗場扣分能同步）；平手/舊資料無時間
//     取較高分，空裝置（0 分、時間 0）不會洗掉雲端段位（見 rank.js）。
//   - favoriteCards 逐卡以 updatedAt 較新者勝，取消收藏（starred:false）
//     是墓碑、會傳播到其他裝置；平手保留收藏（starred 勝）。
//   - storyProgress 已通關關卡取聯集（任一裝置通關即通關）；每關
//     clearedAt 取最早（首次通關）、turns 取最少（最佳紀錄，deckName
//     跟著最佳那場）、attempts 取 max（兩台裝置嘗試次數不相加，避免
//     重複同步灌水）、updatedAt 取 max。舊 profile 無此欄位視為空進度，
//     不會洗掉雲端故事進度；本機清除進度同戰績一樣不傳播（無墓碑）。
//   - 已知限制：本機刪除戰績（戰績頁清除）不會傳播，雲端還有的紀錄下次下載會
//     合併回來（無墓碑設計）；UI 文案有說明。

import { sanitizeRankSync, mergeRankSync, emptyRankSync } from './rank.js';
import { DECK_COLORS } from './deckSync.js';

export const PROFILE_SYNC_LIMITS = {
  maxNicknameLength: 24,
  maxMatchRecords: 200,
  maxDailyDays: 730,
  maxFavoriteCards: 1000, // 收藏＋取消墓碑合計上限（超過保留最新 1000 筆）
  maxSeasonHistory: 24,
  maxAchievementsSeen: 200,
  maxStoryStages: 64, // 故事關卡紀錄上限（現 20 關，預留擴充；超過保留較新者）
  maxPayloadBytes: 384 * 1024, // profile 部分 JSON 上限（牌組部分另有 deckSync 上限）
};

const MATCH_MODES = ['pve', 'hotseat', 'online', 'tutorial'];
const DECK_KINDS = ['starter', 'own'];
const CARD_ID_RE = /^[^\s\u0000-\u001f]{1,32}$/;
const AI_DIFFICULTIES = ['easy', 'normal', 'hard'];
const ID_RE = /^[^\s\u0000-\u001f]{1,64}$/;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
// 容忍裝置時鐘稍微超前（同 deckSync）：超過的 updatedAt 夾到 now + 5 分鐘，
// 避免一台時鐘錯誤的裝置讓暱稱「永遠最新」。
const CLOCK_SKEW_MS = 5 * 60 * 1000;

function cleanTimestamp(value, now) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(Math.floor(n), now + CLOCK_SKEW_MS);
}

function cleanString(value, maxLength) {
  if (typeof value !== 'string') return null;
  const text = value.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return text ? text.slice(0, maxLength) : null;
}

/**
 * 清理暱稱：去控制字元、收斂空白、截到上限（以 code point 計，emoji 不切半）。
 * 回傳字串（可為空字串＝未設定）。server 收到任何輸入都用這個，不 throw。
 */
export function sanitizeNickname(raw) {
  if (typeof raw !== 'string') return '';
  const text = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return [...text].slice(0, PROFILE_SYNC_LIMITS.maxNicknameLength).join('');
}

/** client 設定暱稱時的驗證：回傳錯誤訊息，合法回傳 null。 */
export function validateNickname(raw) {
  const text = String(raw ?? '').trim();
  if ([...text].length > PROFILE_SYNC_LIMITS.maxNicknameLength) {
    return `暱稱最多 ${PROFILE_SYNC_LIMITS.maxNicknameLength} 字`;
  }
  return null;
}

export function emptyProfile() {
  return {
    version: 1,
    nickname: '',
    nicknameUpdatedAt: 0,
    matchRecords: [],
    dailyRecords: {},
    rank: emptyRankSync(),
    favoriteCards: {},
    season: emptySeasonSync(),
    achievementsSeen: [],
    storyProgress: emptyStoryProgress(),
    updatedAt: 0,
  };
}

function cleanIso(value) {
  if (typeof value !== 'string' || !value) return null;
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

function sanitizeMatchRecord(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.id !== 'string' || !ID_RE.test(raw.id)) return null;
  if (!MATCH_MODES.includes(raw.mode)) return null;
  if (raw.winnerIndex !== 0 && raw.winnerIndex !== 1) return null;
  const finishedAt = cleanIso(raw.finishedAt);
  if (!finishedAt) return null;
  const myIndex = raw.myIndex === 0 || raw.myIndex === 1 ? raw.myIndex : null;
  const deckNames = Array.isArray(raw.deckNames)
    ? [cleanString(raw.deckNames[0], 100), cleanString(raw.deckNames[1], 100)]
    : [null, null];
  // 批次9 分析欄位（舊紀錄沒有 → null，統計歸未知不硬猜）：
  // 雙方牌組 id/主色/來源（預組或自組）與先攻玩家。
  const pair = (v, clean) => (Array.isArray(v) ? [clean(v[0]), clean(v[1])] : [null, null]);
  const deckIds = pair(raw.deckIds, (v) => (typeof v === 'string' && ID_RE.test(v) ? v : null));
  const deckColors = pair(raw.deckColors, (v) => (DECK_COLORS.includes(v) ? v : null));
  const deckKinds = pair(raw.deckKinds, (v) => (DECK_KINDS.includes(v) ? v : null));
  const firstPlayerIndex = raw.firstPlayerIndex === 0 || raw.firstPlayerIndex === 1
    ? raw.firstPlayerIndex : null;
  // 白名單重建：未知欄位一律丟棄，伺服器不儲存任意夾帶資料。
  // result/myDeckName/opponentDeckName 一律由 winnerIndex/myIndex/deckNames 推導，
  // 不信任上傳值，避免不一致的摘要污染統計。
  return {
    id: raw.id,
    finishedAt,
    mode: raw.mode,
    result: myIndex === null ? null : (raw.winnerIndex === myIndex ? 'win' : 'loss'),
    winnerIndex: raw.winnerIndex,
    myIndex,
    deckNames,
    myDeckName: myIndex === null ? null : deckNames[myIndex],
    opponentDeckName: myIndex === null ? null : deckNames[myIndex === 0 ? 1 : 0],
    deckIds,
    myDeckId: myIndex === null ? null : deckIds[myIndex],
    opponentDeckId: myIndex === null ? null : deckIds[myIndex === 0 ? 1 : 0],
    deckColors,
    myColor: myIndex === null ? null : deckColors[myIndex],
    opponentColor: myIndex === null ? null : deckColors[myIndex === 0 ? 1 : 0],
    deckKinds,
    myDeckKind: myIndex === null ? null : deckKinds[myIndex],
    opponentDeckKind: myIndex === null ? null : deckKinds[myIndex === 0 ? 1 : 0],
    firstPlayerIndex,
    wentFirst: myIndex === null || firstPlayerIndex === null ? null : myIndex === firstPlayerIndex,
    turns: Number.isFinite(raw.turns) && raw.turns > 0 ? Math.min(999, Math.floor(raw.turns)) : null,
    aiDifficulty: AI_DIFFICULTIES.includes(raw.aiDifficulty) ? raw.aiDifficulty : null,
    endReason: cleanString(raw.endReason, 32) || 'game-end',
  };
}

function isDateKey(v) {
  return typeof v === 'string' && DATE_KEY_RE.test(v)
    && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
}

function sanitizeDailyRecord(key, raw) {
  if (!isDateKey(key) || !raw || typeof raw !== 'object') return null;
  if (raw.result !== 'win' && raw.result !== 'loss') return null;
  return {
    dateKey: key,
    result: raw.result,
    finishedAt: cleanIso(raw.finishedAt),
    myDeckId: cleanString(raw.myDeckId, 64),
    myDeckName: cleanString(raw.myDeckName, 100),
    aiDeckId: cleanString(raw.aiDeckId, 64),
    aiDeckName: cleanString(raw.aiDeckName, 100),
    difficulty: AI_DIFFICULTIES.includes(raw.difficulty) ? raw.difficulty : null,
    turns: Number.isFinite(raw.turns) && raw.turns > 0 ? Math.min(999, Math.floor(raw.turns)) : null,
  };
}

/**
 * 清理卡片收藏：{ [cardId]: { starred, updatedAt } }。
 * 也接受陣列形狀（['BS01-001', ...] 視為 starred、時間 0）方便舊/手寫資料。
 * 壞 id/壞值丟棄；超過上限保留 updatedAt 最新者（墓碑太舊被裁掉時，
 * 其他裝置的舊收藏可能復活——與牌組墓碑相同的已知限制）。
 */
export function sanitizeFavoriteCards(raw, { now = Date.now() } = {}) {
  const entries = [];
  if (Array.isArray(raw)) {
    for (const id of raw) {
      if (typeof id === 'string' && CARD_ID_RE.test(id)) entries.push([id, { starred: true, updatedAt: 0 }]);
    }
  } else if (raw && typeof raw === 'object') {
    for (const [id, value] of Object.entries(raw)) {
      if (!CARD_ID_RE.test(id)) continue;
      if (value === true || value === false) {
        entries.push([id, { starred: value, updatedAt: 0 }]);
      } else if (value && typeof value === 'object' && typeof value.starred === 'boolean') {
        entries.push([id, { starred: value.starred, updatedAt: cleanTimestamp(value.updatedAt, now) }]);
      }
    }
  }
  entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
  const out = {};
  for (const [id, entry] of entries.slice(0, PROFILE_SYNC_LIMITS.maxFavoriteCards)) {
    if (!(id in out)) out[id] = entry;
  }
  return out;
}

export function favoriteCardIds(favoriteCards) {
  return Object.entries(sanitizeFavoriteCards(favoriteCards))
    .filter(([, e]) => e.starred).map(([id]) => id);
}


// ---- 賽季同步（批次11）----
// season = { current:{seasonKey,peakRating,lastRating,updatedAt}|null,
//   history:[{seasonKey,peakRating,settledAt}], pendingKey, acknowledgedKeys:[] }
// 合併：同賽季峰值取 max（峰值只升不降，空裝置不會洗掉）；history 依
// seasonKey 聯集取較高峰值；acknowledgedKeys 聯集（任一裝置確認過結算，
// 其他裝置不再跳提示）；pendingKey 取未被確認的最新結算賽季。
const SEASON_KEY_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const ACHIEVEMENT_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const cleanRating = (v) => (Number.isFinite(v) ? Math.min(100000, Math.max(0, Math.floor(v))) : 0);

export function emptySeasonSync() {
  return { current: null, history: [], pendingKey: null, acknowledgedKeys: [] };
}

export function sanitizeSeasonSync(raw, { now = Date.now() } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptySeasonSync();
  let current = null;
  if (raw.current && typeof raw.current === 'object' && SEASON_KEY_RE.test(raw.current.seasonKey || '')) {
    current = {
      seasonKey: raw.current.seasonKey,
      peakRating: cleanRating(raw.current.peakRating),
      lastRating: cleanRating(raw.current.lastRating),
      updatedAt: cleanTimestamp(raw.current.updatedAt, now),
    };
  }
  const byKey = new Map();
  for (const h of Array.isArray(raw.history) ? raw.history : []) {
    if (!h || typeof h !== 'object' || !SEASON_KEY_RE.test(h.seasonKey || '')) continue;
    const entry = { seasonKey: h.seasonKey, peakRating: cleanRating(h.peakRating),
      settledAt: cleanTimestamp(h.settledAt, now) };
    const prev = byKey.get(entry.seasonKey);
    if (!prev || entry.peakRating > prev.peakRating) byKey.set(entry.seasonKey, entry);
  }
  const history = [...byKey.values()]
    .sort((a, b) => b.seasonKey.localeCompare(a.seasonKey))
    .slice(0, PROFILE_SYNC_LIMITS.maxSeasonHistory);
  const acknowledgedKeys = [...new Set((Array.isArray(raw.acknowledgedKeys) ? raw.acknowledgedKeys : [])
    .filter((k) => typeof k === 'string' && SEASON_KEY_RE.test(k)))]
    .sort().slice(-PROFILE_SYNC_LIMITS.maxSeasonHistory);
  let pendingKey = typeof raw.pendingKey === 'string' && SEASON_KEY_RE.test(raw.pendingKey)
    ? raw.pendingKey : null;
  if (pendingKey && acknowledgedKeys.includes(pendingKey)) pendingKey = null;
  return { current, history, pendingKey, acknowledgedKeys };
}

export function mergeSeasonSync(local, remote, { now = Date.now() } = {}) {
  const a = sanitizeSeasonSync(local, { now });
  const b = sanitizeSeasonSync(remote, { now });
  // current：同賽季峰值取 max、lastRating 取 updatedAt 較新者；不同賽季取
  // 較新的賽季為 current，較舊賽季的峰值併入 history（不遺失結算依據）。
  let current = null;
  const historyByKey = new Map();
  const addHistory = (seasonKey, peakRating, settledAt = 0) => {
    const prev = historyByKey.get(seasonKey);
    if (!prev || peakRating > prev.peakRating) {
      historyByKey.set(seasonKey, { seasonKey, peakRating, settledAt: Math.max(settledAt, prev?.settledAt || 0) });
    }
  };
  for (const s of [a, b]) for (const h of s.history) addHistory(h.seasonKey, h.peakRating, h.settledAt);
  const currents = [a.current, b.current].filter(Boolean);
  if (currents.length) {
    const newestKey = currents.map((c) => c.seasonKey).sort().at(-1);
    const same = currents.filter((c) => c.seasonKey === newestKey);
    const freshest = [...same].sort((x, y) => y.updatedAt - x.updatedAt)[0];
    current = {
      seasonKey: newestKey,
      peakRating: Math.max(...same.map((c) => c.peakRating)),
      lastRating: freshest.lastRating,
      updatedAt: Math.max(...same.map((c) => c.updatedAt)),
    };
    for (const c of currents) if (c.seasonKey !== newestKey) addHistory(c.seasonKey, c.peakRating, c.updatedAt);
  }
  const acknowledgedKeys = [...new Set([...a.acknowledgedKeys, ...b.acknowledgedKeys])]
    .sort().slice(-PROFILE_SYNC_LIMITS.maxSeasonHistory);
  const history = [...historyByKey.values()]
    .sort((x, y) => y.seasonKey.localeCompare(x.seasonKey))
    .slice(0, PROFILE_SYNC_LIMITS.maxSeasonHistory);
  // pending：兩邊 pending 中未被確認、且在 history 有結算紀錄的最新賽季。
  const pendingCandidates = [a.pendingKey, b.pendingKey]
    .filter((k) => k && !acknowledgedKeys.includes(k) && historyByKey.has(k))
    .sort();
  return { current, history, pendingKey: pendingCandidates.at(-1) || null, acknowledgedKeys };
}

export function sanitizeAchievementsSeen(raw) {
  return [...new Set((Array.isArray(raw) ? raw : [])
    .filter((id) => typeof id === 'string' && ACHIEVEMENT_ID_RE.test(id)))]
    .sort().slice(0, PROFILE_SYNC_LIMITS.maxAchievementsSeen);
}

// ---- 故事模式進度同步（批次16）----
// storyProgress = { cleared: { [stageId]: { clearedAt, turns, deckName,
//   attempts, updatedAt } }, updatedAt }，形狀同 client/js/story.js 本機進度。
// shared 層不 import client 的關卡定義：stageId 只驗格式（story-<數字>），
// 未知關卡（例如較新版本 client 的關卡）原樣保留，舊 client 寫回本機時
// 由 story.js cleanStoryProgress 丟棄未知 id，不影響已知關卡。
const STORY_STAGE_ID_RE = /^story-\d{1,3}$/;

export function emptyStoryProgress() {
  return { cleared: {}, updatedAt: 0 };
}

function sanitizeStoryRecord(raw, now) {
  if (!raw || typeof raw !== 'object') return null;
  const clearedAt = cleanIso(raw.clearedAt);
  return {
    clearedAt,
    turns: Number.isFinite(raw.turns) && raw.turns > 0
      ? Math.min(999, Math.floor(raw.turns)) : null,
    deckName: cleanString(raw.deckName, 60),
    attempts: Number.isFinite(raw.attempts) && raw.attempts > 0
      ? Math.min(9999, Math.floor(raw.attempts)) : 1,
    // 舊紀錄無 updatedAt：以首次通關時間推導，再沒有為 0。
    updatedAt: raw.updatedAt === undefined && clearedAt
      ? Math.min(Date.parse(clearedAt), now + CLOCK_SKEW_MS)
      : cleanTimestamp(raw.updatedAt, now),
  };
}

/**
 * 清理故事進度。也接受陣列形狀（['story-1', ...] 視為已通關、無紀錄細節）
 * 方便舊/手寫資料；壞 id/壞值丟棄，不 throw。超過上限保留 updatedAt
 * 較新者（平手保留關卡編號較小者，確保前段關卡不被擠掉）。
 */
export function sanitizeStoryProgress(raw, { now = Date.now() } = {}) {
  const entries = [];
  if (Array.isArray(raw)) {
    for (const id of raw) {
      if (typeof id === 'string' && STORY_STAGE_ID_RE.test(id)) {
        entries.push([id, sanitizeStoryRecord({}, now)]);
      }
    }
  } else if (raw && typeof raw === 'object'
    && raw.cleared && typeof raw.cleared === 'object' && !Array.isArray(raw.cleared)) {
    for (const [id, value] of Object.entries(raw.cleared)) {
      if (!STORY_STAGE_ID_RE.test(id)) continue;
      const record = sanitizeStoryRecord(value, now);
      if (record) entries.push([id, record]);
    }
  } else {
    return emptyStoryProgress();
  }
  const stageNo = (id) => Number(id.slice('story-'.length)) || 0;
  entries.sort((a, b) => (b[1].updatedAt - a[1].updatedAt) || (stageNo(a[0]) - stageNo(b[0])));
  const cleared = {};
  let updatedAt = cleanTimestamp(raw?.updatedAt, now);
  for (const [id, record] of entries.slice(0, PROFILE_SYNC_LIMITS.maxStoryStages)) {
    if (id in cleared) continue;
    cleared[id] = record;
    updatedAt = Math.max(updatedAt, record.updatedAt);
  }
  // 依關卡編號排序輸出，JSON 穩定、方便比對。
  const sorted = {};
  for (const id of Object.keys(cleared).sort((a, b) => stageNo(a) - stageNo(b))) {
    sorted[id] = cleared[id];
  }
  return { cleared: sorted, updatedAt };
}

/**
 * 合併兩份故事進度：已通關聯集；每關 clearedAt 取最早、turns 取最少
 * （最佳紀錄，deckName 跟著最佳那場，平手取 updatedAt 較新者）、
 * attempts/updatedAt 取 max。輸入先經 sanitize，不修改輸入。
 */
export function mergeStoryProgress(local, remote, { now = Date.now() } = {}) {
  const a = sanitizeStoryProgress(local, { now });
  const b = sanitizeStoryProgress(remote, { now });
  const cleared = { ...a.cleared };
  for (const [id, rec] of Object.entries(b.cleared)) {
    const prev = cleared[id];
    if (!prev) {
      cleared[id] = rec;
      continue;
    }
    // 最佳紀錄判定：turns 較少者勝；一方無 turns 時有紀錄者勝；
    // 平手/都無 turns 時 updatedAt 較新者勝（deckName 來源）。
    let best = prev;
    if (rec.turns !== null && (prev.turns === null || rec.turns < prev.turns)) best = rec;
    else if (rec.turns === prev.turns && rec.updatedAt > prev.updatedAt) best = rec;
    const clearedAts = [prev.clearedAt, rec.clearedAt].filter(Boolean).sort();
    cleared[id] = {
      clearedAt: clearedAts[0] || null,
      turns: best.turns ?? prev.turns ?? rec.turns,
      deckName: best.deckName || prev.deckName || rec.deckName,
      attempts: Math.max(prev.attempts, rec.attempts),
      updatedAt: Math.max(prev.updatedAt, rec.updatedAt),
    };
  }
  return sanitizeStoryProgress(
    { cleared, updatedAt: Math.max(a.updatedAt, b.updatedAt) }, { now },
  );
}

function sortMatchRecords(records) {
  return records.sort((a, b) =>
    (Date.parse(b.finishedAt) - Date.parse(a.finishedAt))
    || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
}

/**
 * 驗證並清理一份 profile。結構錯誤（型別不對、筆數超上限）throw 附中文原因；
 * 個別壞紀錄直接丟棄（戰績摘要一筆壞掉不該擋下整包同步）。
 * null/undefined 視為空 profile（舊版 client 只同步牌組、雲端還沒有 profile）。
 */
export function sanitizeProfile(raw, { now = Date.now() } = {}) {
  if (raw === null || raw === undefined) return emptyProfile();
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('帳號同步資料格式錯誤');
  const rawRecords = raw.matchRecords ?? [];
  const rawDaily = raw.dailyRecords ?? {};
  if (!Array.isArray(rawRecords)) throw new Error('戰績同步資料格式錯誤');
  if (!rawDaily || typeof rawDaily !== 'object' || Array.isArray(rawDaily)) {
    throw new Error('每日挑戰同步資料格式錯誤');
  }
  if (rawRecords.length > PROFILE_SYNC_LIMITS.maxMatchRecords) {
    throw new Error(`戰績筆數超過上限（最多 ${PROFILE_SYNC_LIMITS.maxMatchRecords} 場）`);
  }
  if (Object.keys(rawDaily).length > PROFILE_SYNC_LIMITS.maxDailyDays) {
    throw new Error(`每日挑戰紀錄超過上限（最多 ${PROFILE_SYNC_LIMITS.maxDailyDays} 天）`);
  }
  const recordById = new Map();
  for (const item of rawRecords) {
    const record = sanitizeMatchRecord(item);
    if (!record) continue;
    const prev = recordById.get(record.id);
    if (!prev || Date.parse(record.finishedAt) > Date.parse(prev.finishedAt)) {
      recordById.set(record.id, record);
    }
  }
  const dailyRecords = {};
  for (const [key, value] of Object.entries(rawDaily)) {
    const record = sanitizeDailyRecord(key, value);
    if (record) dailyRecords[key] = record;
  }
  return {
    version: 1,
    nickname: sanitizeNickname(raw.nickname),
    nicknameUpdatedAt: cleanTimestamp(raw.nicknameUpdatedAt, now),
    matchRecords: sortMatchRecords([...recordById.values()]),
    dailyRecords,
    rank: sanitizeRankSync(raw.rank, { now }),
    favoriteCards: sanitizeFavoriteCards(raw.favoriteCards, { now }),
    season: sanitizeSeasonSync(raw.season, { now }),
    achievementsSeen: sanitizeAchievementsSeen(raw.achievementsSeen),
    // 舊 profile 無 storyProgress 欄位 → 空進度（相容，不洗掉雲端進度）。
    storyProgress: sanitizeStoryProgress(raw.storyProgress, { now }),
    updatedAt: cleanTimestamp(raw.updatedAt, now),
  };
}

/**
 * 把 remote 合併進 local，回傳 { profile, stats }。
 * stats 相對於 local：recordsAdded / dailyAdded（新加入筆數）、
 * recordsTotal / dailyTotal（合併後總數）、nicknameFrom（'local'|'remote'）。
 * 輸入應先經 sanitizeProfile；本函式不修改輸入。
 */
export function mergeProfiles(local, remote, { now = Date.now() } = {}) {
  const a = sanitizeProfile(local, { now });
  const b = sanitizeProfile(remote, { now });

  const nicknameFrom = b.nicknameUpdatedAt > a.nicknameUpdatedAt ? 'remote' : 'local';

  const recordById = new Map(a.matchRecords.map((r) => [r.id, r]));
  let recordsAdded = 0;
  for (const record of b.matchRecords) {
    const prev = recordById.get(record.id);
    if (!prev) {
      recordById.set(record.id, record);
      recordsAdded++;
    } else if (Date.parse(record.finishedAt) > Date.parse(prev.finishedAt)) {
      recordById.set(record.id, record); // 同 id 較新摘要勝出，不覆蓋較新紀錄
    }
  }
  const matchRecords = sortMatchRecords([...recordById.values()])
    .slice(0, PROFILE_SYNC_LIMITS.maxMatchRecords);

  const dailyRecords = { ...a.dailyRecords };
  let dailyAdded = 0;
  for (const [key, record] of Object.entries(b.dailyRecords)) {
    const prev = dailyRecords[key];
    if (!prev) {
      dailyRecords[key] = record;
      dailyAdded++;
      continue;
    }
    // 同日衝突：第一場完成才是正式結果，finishedAt 較早者勝；
    // 缺時間者輸給有時間者；平手/都缺時間保留 local。
    const prevT = prev.finishedAt ? Date.parse(prev.finishedAt) : null;
    const nextT = record.finishedAt ? Date.parse(record.finishedAt) : null;
    if (nextT !== null && (prevT === null || nextT < prevT)) dailyRecords[key] = record;
  }
  const dailyKeys = Object.keys(dailyRecords).sort();
  for (const key of dailyKeys.slice(0, Math.max(0, dailyKeys.length - PROFILE_SYNC_LIMITS.maxDailyDays))) {
    delete dailyRecords[key]; // 超過上限刪最舊日期
  }

  const { rank, source: rankFrom } = mergeRankSync(a.rank, b.rank, { now });

  const favoriteCards = { ...a.favoriteCards };
  let favoritesAdded = 0;
  for (const [id, entry] of Object.entries(b.favoriteCards)) {
    const prev = favoriteCards[id];
    if (!prev) {
      favoriteCards[id] = entry;
      if (entry.starred) favoritesAdded++;
    } else if (entry.updatedAt > prev.updatedAt
      || (entry.updatedAt === prev.updatedAt && entry.starred && !prev.starred)) {
      if (entry.starred && !prev.starred) favoritesAdded++;
      favoriteCards[id] = entry; // 較新勝（含取消收藏墓碑）；平手保留收藏
    }
  }
  const favoritesTotal = Object.values(favoriteCards).filter((e) => e.starred).length;
  const season = mergeSeasonSync(a.season, b.season, { now });
  const achievementsSeen = sanitizeAchievementsSeen([...a.achievementsSeen, ...b.achievementsSeen]);
  const achievementsSeenAdded = achievementsSeen.filter((id) => !a.achievementsSeen.includes(id)).length;
  const storyProgress = mergeStoryProgress(a.storyProgress, b.storyProgress, { now });
  const storyClearedAdded = Object.keys(storyProgress.cleared)
    .filter((id) => !(id in a.storyProgress.cleared)).length;

  const profile = {
    version: 1,
    nickname: nicknameFrom === 'remote' ? b.nickname : a.nickname,
    nicknameUpdatedAt: Math.max(a.nicknameUpdatedAt, b.nicknameUpdatedAt),
    matchRecords,
    dailyRecords,
    rank,
    favoriteCards: sanitizeFavoriteCards(favoriteCards, { now }),
    season,
    achievementsSeen,
    storyProgress,
    updatedAt: Math.max(a.updatedAt, b.updatedAt, now),
  };
  return {
    profile,
    stats: {
      recordsAdded,
      recordsTotal: matchRecords.length,
      dailyAdded,
      dailyTotal: Object.keys(dailyRecords).length,
      nicknameFrom,
      rankFrom,
      rankRating: rank.rating,
      favoritesAdded,
      favoritesTotal,
      seasonPeakRating: season.current?.peakRating ?? null,
      seasonHistoryTotal: season.history.length,
      achievementsSeenAdded,
      achievementsSeenTotal: achievementsSeen.length,
      storyClearedAdded,
      storyClearedTotal: Object.keys(storyProgress.cleared).length,
    },
  };
}
