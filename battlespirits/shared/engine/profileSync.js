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
//   starterFavorites: { [starterId]: { starred, updatedAt } }, // 預組收藏（批次49）
//   season: { current, history, pendingKey, acknowledgedKeys }, // 賽季峰值/結算（批次11）
//   achievementsSeen: [achievementId...], // 成就已看過清單（批次11，聯集）
//   storyProgress: { cleared: { [stageId]: { clearedAt, turns, deckName,
//                      attempts, updatedAt } }, updatedAt }, // 故事通關（批次16 正傳＋批次24 外傳 x1~x5）
//   friends: { list: [{ id, nickname, note, addedAt, updatedAt }],
//              tombstones: [{ id, deletedAt }] }, // 好友列表（批次17）
//   weeklyPass: { currentWeekKey, history: [{ weekKey, points,
//                 completedTaskIds, settledAt }], equipped, updatedAt },
//                 // 每週任務歷史/裝備（批次17；本週進度由戰績推導不存）
//   weeklyEvent: { [weekKey]: { attempts, wins, ruleId, firstWinAt } },
//                 // 限時活動每週戰績（批次20；同 client weeklyEvent.js 形狀）
//   deckHistory: { [deckId]: [snapshot...] },
//                 // 牌組版本歷史（批次22；同 client deckHistory.js 快照形狀）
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
//   - friends 依好友 ID 取聯集，同 ID 以 updatedAt 較新者勝（暱稱/備註
//     跟著較新者）；刪除靠墓碑傳播（deletedAt >= 好友 updatedAt 時刪除，
//     墓碑保留 180 天/上限 200 筆，同牌組墓碑限制：太久沒同步的裝置
//     可能讓已刪好友復活）。刪除後重新加好友（updatedAt 較新）會勝過墓碑。
//     注意：同步的是「我的好友列表」，不含自己的好友身分 ID——換裝置
//     還原列表後，自己的好友碼仍是新裝置產生的那組（好友那邊存的舊 ID
//     不會自動更新），要在好友面板把新碼傳給朋友重新加。
//   - weeklyPass history 依 weekKey 聯集取較高分（結算快照只升不降）；
//     equipped（頭像框/稱號）以 updatedAt 較新者勝；currentWeekKey 取較新週。
//   - storyProgress 已通關關卡取聯集（任一裝置通關即通關，正傳
//     story-<數字> 與外傳 story-x1~x5 同步規則相同，批次24）；每關
//     clearedAt 取最早（首次通關）、turns 取最少（最佳紀錄，deckName
//     跟著最佳那場）、attempts 取 max（兩台裝置嘗試次數不相加，避免
//     重複同步灌水）、updatedAt 取 max。舊 profile 無此欄位、或舊版
//     profile 還沒有外傳紀錄，都視為該部分空進度，聯集合併不會洗掉
//     本機/雲端既有紀錄；本機清除進度同戰績一樣不傳播（無墓碑）。
//     外傳只同步通關紀錄，不計入正傳通關數/成就門檻（口徑在
//     client/js/story.js 的 storyClearedCount，只數正傳）。
//   - weeklyEvent 依週鍵取聯集；同週 attempts/wins 取 max（兩台裝置不相加，
//     避免重複同步灌水；代價是兩台各打的場次只記較多那台）、firstWinAt 取
//     最早（首次通關）、ruleId 跟 attempts 較多者（平手保留 local/非空者）。
//     只保留最近 26 週（與本機上限一致，活動成就由這份紀錄推導）。
//   - deckHistory 逐 deckId 取聯集；版本以 savedAt＋內容（名稱/賽制/契約卡/
//     主卡組 canonical，卡序不算差異）去重，最新在前、每副上限 20 版、
//     最多 50 副（保留最新活動者），且整包 JSON 上限 160KB（超過逐副刪
//     最舊版、優先保住每副最新版，見 sanitizeDeckHistorySync）。
//   - 已知限制：本機刪除戰績（戰績頁清除）不會傳播，雲端還有的紀錄下次下載會
//     合併回來（無墓碑設計）；UI 文案有說明。牌組版本歷史同理：刪除牌組
//     只清本機歷史（deckHistory.js prune），雲端還有的歷史下次下載會聯集
//     回來，靠 client 寫回時以本機牌組清單 prune 孤兒、不顯示也不再上傳，
//     但雲端那份不會被刪（聯集合併不傳播刪除），仍佔歷史上限額度。

import { sanitizeRankSync, mergeRankSync, emptyRankSync } from './rank.js';
import { DECK_COLORS } from './deckSync.js';

export const PROFILE_SYNC_LIMITS = {
  maxNicknameLength: 24,
  maxMatchRecords: 200,
  maxDailyDays: 730,
  maxFavoriteCards: 1000, // 收藏＋取消墓碑合計上限（超過保留最新 1000 筆）
  maxStarterFavorites: 200, // 預組收藏＋取消墓碑上限（預組共 68 副，預留擴充）
  maxSeasonHistory: 24,
  maxAchievementsSeen: 200,
  maxStoryStages: 64, // 故事關卡紀錄上限（現正傳 30＋外傳 5 關，預留擴充；超過保留較新者）
  maxFriends: 100, // 好友列表上限（與 client friends.js MAX_FRIENDS 一致）
  maxFriendTombstones: 200, // 好友刪除墓碑上限（保留最新，180 天過期修剪）
  maxWeeklyHistory: 52, // 每週任務歷史上限（一年）
  maxWeeklyEventWeeks: 26,
  maxPuzzleDays: 730, // 每日謎題紀錄上限（兩年，與 dailyRecords 一致） // 限時活動戰績上限（半年，與 client weeklyEvent.js 一致）
  maxDeckHistoryDecks: 50, // 有版本歷史的牌組數上限（保留最新活動者）
  maxDeckHistoryVersions: 20, // 每副牌組版本上限（與 client deckHistory.js 一致）
  maxDeckHistoryMainEntries: 60, // 單版快照主卡組卡種上限（正常牌組約 15 種上下）
  // 版本歷史整包 JSON 上限：約佔 profile 上限 384KB 的四成，留空間給
  // 戰績/好友等其他欄位；超過時 sanitize 逐副刪最舊版直到符合（見下）。
  // 注意 server 是在 sanitize 前先以原始 JSON 長度擋 maxPayloadBytes，
  // client 上傳前已先經 sanitizeProfile 修剪到此上限內，不會被擋下。
  maxDeckHistoryBytes: 160 * 1024,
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
    starterFavorites: {},
    season: emptySeasonSync(),
    achievementsSeen: [],
    storyProgress: emptyStoryProgress(),
    friends: emptyFriendsSync(),
    weeklyPass: emptyWeeklyPassSync(),
    weeklyEvent: emptyWeeklyEventSync(),
    deckHistory: emptyDeckHistorySync(),
    dailyPuzzle: emptyDailyPuzzleSync(),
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
    // 批次17 好友對戰戰績：線上對手暱稱/好友 ID（舊紀錄沒有 → null，
    // 好友戰績只算有記錄到的場次，不硬猜）。好友 ID 為公開識別碼，
    // 無帳號驗證、可能被冒名（見 friends.js 限制說明）。
    opponentNickname: cleanString(raw.opponentNickname, 24),
    opponentFriendId: FRIEND_ID_RE.test(String(raw.opponentFriendId || ''))
      ? String(raw.opponentFriendId) : null,
    // 批次22 好友段位同步修復：對手段位分（批次21 起線上對局寫入本機
    // 紀錄，供本機排行榜顯示好友最近已知段位）先前不在白名單，經同步碼
    // 還原會被丟棄。規則與 client matchRecords.js 一致：僅 online 且有
    // 有限數值才保留（夾 0-9999 整數），非 online/缺失/壞值一律 null。
    opponentRating: raw.mode === 'online'
      && raw.opponentRating !== null && raw.opponentRating !== undefined
      && Number.isFinite(Number(raw.opponentRating))
      ? Math.min(9999, Math.max(0, Math.floor(Number(raw.opponentRating))))
      : null,
    // 批次23：排位標記＋段位變化隨同步保留（全域榜上報摘要用），
    // 規則與 client matchRecords.js 一致。
    ranked: raw.mode === 'online' && raw.ranked === true,
    ratingDelta: raw.mode === 'online' && raw.ranked === true
      && raw.ratingDelta !== null && raw.ratingDelta !== undefined
      && Number.isFinite(Number(raw.ratingDelta))
      ? Math.min(25, Math.max(-15, Math.floor(Number(raw.ratingDelta)))) : null,
    ratingAfter: raw.mode === 'online' && raw.ranked === true
      && raw.ratingAfter !== null && raw.ratingAfter !== undefined
      && Number.isFinite(Number(raw.ratingAfter))
      ? Math.min(9999, Math.max(0, Math.floor(Number(raw.ratingAfter)))) : null,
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

// 批次49：預組收藏同步。形狀同 favoriteCards（逐副 {starred,updatedAt}，
// 取消是墓碑會傳播）；id 是預組 id（可含連字號/底線，長度放寬到 64）。
export function sanitizeStarterFavorites(raw, { now = Date.now() } = {}) {
  const entries = [];
  if (Array.isArray(raw)) {
    for (const id of raw) {
      if (typeof id === 'string' && ID_RE.test(id)) entries.push([id, { starred: true, updatedAt: 0 }]);
    }
  } else if (raw && typeof raw === 'object') {
    for (const [id, value] of Object.entries(raw)) {
      if (!ID_RE.test(id)) continue;
      if (value === true || value === false) entries.push([id, { starred: value, updatedAt: 0 }]);
      else if (value && typeof value === 'object' && typeof value.starred === 'boolean') {
        entries.push([id, { starred: value.starred, updatedAt: cleanTimestamp(value.updatedAt, now) }]);
      }
    }
  }
  entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
  const out = {};
  for (const [id, entry] of entries.slice(0, PROFILE_SYNC_LIMITS.maxStarterFavorites)) {
    if (!(id in out)) out[id] = entry;
  }
  return out;
}
export function starterFavoriteIds(starterFavorites) {
  return Object.entries(sanitizeStarterFavorites(starterFavorites))
    .filter(([, e]) => e.starred).map(([id]) => id);
}
function mergeStarredMap(aMap, bMap, sanitize, now) {
  const out = { ...aMap };
  let added = 0;
  for (const [id, entry] of Object.entries(bMap)) {
    const prev = out[id];
    if (!prev) { out[id] = entry; if (entry.starred) added++; }
    else if (entry.updatedAt > prev.updatedAt
      || (entry.updatedAt === prev.updatedAt && entry.starred && !prev.starred)) {
      if (entry.starred && !prev.starred) added++;
      out[id] = entry;
    }
  }
  return { map: sanitize(out, { now }), added,
    total: Object.values(out).filter((e) => e.starred).length };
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

// ---- 故事模式進度同步（批次16 正傳＋批次24 外傳）----
// storyProgress = { cleared: { [stageId]: { clearedAt, turns, deckName,
//   attempts, updatedAt } }, updatedAt }，形狀同 client/js/story.js 本機進度。
// shared 層不 import client 的關卡定義：stageId 只驗格式——正傳
// story-<1~3 位數字>（未知正傳關卡如較新版本 client 的關卡原樣保留，
// 舊 client 寫回本機時由 story.js cleanStoryProgress 丟棄未知 id，
// 不影響已知關卡）；外傳嚴格只接受 story-x1~x5（批次23 定義的五關，
// story-x0/x6/x10、story-X1、夾帶空白/注入字串一律丟棄，不預留
// 未知外傳關卡，避免任意字串進雲端 profile；未來新增外傳關卡時
// 此白名單要同步擴充）。
const STORY_STAGE_ID_RE = /^story-(?:\d{1,3}|x[1-5])$/;

// 關卡排序鍵：正傳依編號在前，外傳 x1~x5 排在正傳之後（1001~1005）。
// 供 sanitize 超上限裁切平手判定（先保正傳前段）與輸出排序穩定用；
// 直接 Number('x1') 會是 NaN，外傳會誤排到最前面。
function storyStageOrder(id) {
  const suffix = id.slice('story-'.length);
  return suffix.startsWith('x') ? 1000 + Number(suffix.slice(1)) : Number(suffix);
}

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
 * 清理故事進度。也接受陣列形狀（['story-1', 'story-x1', ...] 視為
 * 已通關、無紀錄細節）方便舊/手寫資料；壞 id/壞值丟棄，不 throw。
 * 超過上限保留 updatedAt 較新者（平手保留排序較前者——正傳在前、
 * 外傳在後，確保前段關卡不被擠掉）。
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
  entries.sort((a, b) => (b[1].updatedAt - a[1].updatedAt)
    || (storyStageOrder(a[0]) - storyStageOrder(b[0])));
  const cleared = {};
  let updatedAt = cleanTimestamp(raw?.updatedAt, now);
  for (const [id, record] of entries.slice(0, PROFILE_SYNC_LIMITS.maxStoryStages)) {
    if (id in cleared) continue;
    cleared[id] = record;
    updatedAt = Math.max(updatedAt, record.updatedAt);
  }
  // 依關卡順序排序輸出（正傳編號在前、外傳 x1~x5 在後），JSON 穩定。
  const sorted = {};
  for (const id of Object.keys(cleared)
    .sort((a, b) => storyStageOrder(a) - storyStageOrder(b))) {
    sorted[id] = cleared[id];
  }
  return { cleared: sorted, updatedAt };
}

/**
 * 合併兩份故事進度（正傳＋外傳同一套規則）：已通關聯集——任一邊
 * 沒有的關卡不刪除，舊 profile 無外傳紀錄不會洗掉另一邊的外傳
 * 通關；每關 clearedAt 取最早、turns 取最少（最佳紀錄，deckName
 * 跟著最佳那場，平手取 updatedAt 較新者）、attempts/updatedAt 取
 * max。輸入先經 sanitize，不修改輸入。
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

// ---- 好友列表同步（批次17）----
// friends = { list: [{ id, nickname, note, addedAt, updatedAt }],
//             tombstones: [{ id, deletedAt }] }
// id 為好友碼的 6 碼 ID（字元集與 client friends.js 一致）；好友碼本身
// 可由暱稱+ID 重組，不需同步整串碼。
const FRIEND_ID_RE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/;
const FRIEND_TOMBSTONE_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;

export function emptyFriendsSync() {
  return { list: [], tombstones: [] };
}

function cleanFriendText(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f<>&"']/g, '').replace(/\s+/g, ' ')
    .trim().slice(0, maxLength);
}

export function sanitizeFriendsSync(raw, { now = Date.now() } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyFriendsSync();
  const tombById = new Map();
  for (const t of Array.isArray(raw.tombstones) ? raw.tombstones : []) {
    if (!t || !FRIEND_ID_RE.test(String(t.id || ''))) continue;
    const deletedAt = cleanTimestamp(t.deletedAt, now);
    if (!deletedAt || deletedAt < now - FRIEND_TOMBSTONE_RETENTION_MS) continue;
    const prev = tombById.get(t.id);
    if (!prev || deletedAt > prev.deletedAt) tombById.set(t.id, { id: t.id, deletedAt });
  }
  const byId = new Map();
  for (const f of Array.isArray(raw.list) ? raw.list : []) {
    if (!f || !FRIEND_ID_RE.test(String(f.id || ''))) continue;
    const entry = {
      id: f.id,
      nickname: cleanFriendText(f.nickname, 16) || '玩家',
      note: cleanFriendText(f.note, 40),
      addedAt: cleanTimestamp(f.addedAt, now),
      updatedAt: cleanTimestamp(f.updatedAt, now),
    };
    const prev = byId.get(entry.id);
    if (!prev || entry.updatedAt > prev.updatedAt) byId.set(entry.id, entry);
  }
  // 墓碑判定：deletedAt >= 好友 updatedAt → 已刪除，不進 list；
  // 好友較新（刪除後重新加）→ 存活，且舊墓碑一併丟棄避免反覆拉扯。
  const list = [];
  for (const entry of byId.values()) {
    const tomb = tombById.get(entry.id);
    if (tomb && tomb.deletedAt >= entry.updatedAt) continue;
    if (tomb) tombById.delete(entry.id);
    list.push(entry);
  }
  list.sort((a, b) => (a.addedAt - b.addedAt) || a.id.localeCompare(b.id));
  const tombstones = [...tombById.values()]
    .sort((a, b) => b.deletedAt - a.deletedAt)
    .slice(0, PROFILE_SYNC_LIMITS.maxFriendTombstones);
  return { list: list.slice(0, PROFILE_SYNC_LIMITS.maxFriends), tombstones };
}

/** 合併兩份好友列表：聯集、較新勝、墓碑傳播刪除。輸入先 sanitize。 */
export function mergeFriendsSync(local, remote, { now = Date.now() } = {}) {
  const a = sanitizeFriendsSync(local, { now });
  const b = sanitizeFriendsSync(remote, { now });
  const merged = sanitizeFriendsSync({
    list: [...a.list, ...b.list],
    tombstones: [...a.tombstones, ...b.tombstones],
  }, { now });
  const localIds = new Set(a.list.map((f) => f.id));
  const mergedIds = new Set(merged.list.map((f) => f.id));
  return {
    friends: merged,
    added: merged.list.filter((f) => !localIds.has(f.id)).length,
    removed: a.list.filter((f) => !mergedIds.has(f.id)).length,
  };
}

// ---- 每週任務/獎勵軌同步（批次17）----
// weeklyPass = { currentWeekKey, history: [{ weekKey, points,
//   completedTaskIds, settledAt }], equipped: { frameId, title, badge,
//   updatedAt } | null, updatedAt }，形狀同 client/js/weeklyPass.js。
// 本週進度由戰績/每日紀錄推導、不進同步；只同步歷史快照與裝備。
const WEEK_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const WEEKLY_FRAME_IDS = ['bronze', 'silver', 'gold', 'rainbow', 'crown'];
const WEEKLY_TASK_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

function isWeekKeySync(v) {
  if (typeof v !== 'string' || !WEEK_KEY_RE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.getUTCDay() === 1; // 週一
}

export function emptyWeeklyPassSync() {
  return { currentWeekKey: null, history: [], equipped: null, updatedAt: 0 };
}

export function sanitizeWeeklyPassSync(raw, { now = Date.now() } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyWeeklyPassSync();
  const byWeek = new Map();
  for (const h of Array.isArray(raw.history) ? raw.history : []) {
    if (!h || !isWeekKeySync(h.weekKey)) continue;
    const entry = {
      weekKey: h.weekKey,
      points: Number.isFinite(h.points) ? Math.min(100, Math.max(0, Math.floor(h.points))) : 0,
      completedTaskIds: [...new Set((Array.isArray(h.completedTaskIds) ? h.completedTaskIds : [])
        .filter((id) => typeof id === 'string' && WEEKLY_TASK_ID_RE.test(id)))].slice(0, 16),
      settledAt: cleanTimestamp(h.settledAt, now),
    };
    const prev = byWeek.get(entry.weekKey);
    if (!prev || entry.points > prev.points) byWeek.set(entry.weekKey, entry);
  }
  const history = [...byWeek.values()]
    .sort((a, b) => b.weekKey.localeCompare(a.weekKey))
    .slice(0, PROFILE_SYNC_LIMITS.maxWeeklyHistory);
  let equipped = null;
  if (raw.equipped && typeof raw.equipped === 'object'
    && WEEKLY_FRAME_IDS.includes(raw.equipped.frameId)) {
    equipped = {
      frameId: raw.equipped.frameId,
      title: cleanString(raw.equipped.title, 24) || '',
      badge: cleanString(raw.equipped.badge, 8) || '',
      updatedAt: cleanTimestamp(raw.equipped.updatedAt, now),
    };
  }
  return {
    currentWeekKey: isWeekKeySync(raw.currentWeekKey) ? raw.currentWeekKey : null,
    history,
    equipped,
    updatedAt: cleanTimestamp(raw.updatedAt, now),
  };
}

/** 合併兩份每週狀態：歷史聯集取高分、裝備較新勝、週鍵取較新。 */
export function mergeWeeklyPassSync(local, remote, { now = Date.now() } = {}) {
  const a = sanitizeWeeklyPassSync(local, { now });
  const b = sanitizeWeeklyPassSync(remote, { now });
  const equippedFrom = (b.equipped?.updatedAt || 0) > (a.equipped?.updatedAt || 0) ? b : a;
  const weeklyPass = sanitizeWeeklyPassSync({
    currentWeekKey: [a.currentWeekKey, b.currentWeekKey].filter(Boolean).sort().at(-1) || null,
    history: [...a.history, ...b.history],
    equipped: equippedFrom.equipped,
    updatedAt: Math.max(a.updatedAt, b.updatedAt),
  }, { now });
  return { weeklyPass, historyAdded: weeklyPass.history
    .filter((h) => !a.history.some((x) => x.weekKey === h.weekKey)).length };
}

// ---- 限時活動戰績同步（批次20）----
// weeklyEvent = { [weekKey]: { attempts, wins, ruleId, firstWinAt } }，
// 形狀同 client/js/weeklyEvent.js 本機紀錄（bs_weekly_event_v1）。
// weekKey 為週一日期（與 weeklyPass 共用判定）；ruleId 只驗格式不驗
// 是否為現行規則（較新版本 client 的新規則原樣保留，舊 client 顯示
// 本週摘要不依賴 ruleId）。firstWinAt 為 epoch ms（本機形狀），
// wins=0 時強制 null，避免不一致資料讓成就誤判已通關。
const WEEKLY_EVENT_RULE_ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

export function emptyWeeklyEventSync() {
  return {};
}

export function sanitizeWeeklyEventSync(raw, { now = Date.now() } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyWeeklyEventSync();
  const entries = [];
  for (const [weekKey, v] of Object.entries(raw)) {
    if (!isWeekKeySync(weekKey) || !v || typeof v !== 'object') continue;
    const attempts = Number.isFinite(v.attempts)
      ? Math.min(9999, Math.max(0, Math.floor(v.attempts))) : 0;
    const wins = Math.min(attempts, Number.isFinite(v.wins)
      ? Math.max(0, Math.floor(v.wins)) : 0);
    const firstWinAt = wins > 0 && Number.isFinite(v.firstWinAt) && v.firstWinAt > 0
      ? Math.min(Math.floor(v.firstWinAt), now + CLOCK_SKEW_MS) : null;
    entries.push([weekKey, {
      attempts,
      wins,
      ruleId: typeof v.ruleId === 'string' && WEEKLY_EVENT_RULE_ID_RE.test(v.ruleId)
        ? v.ruleId : null,
      firstWinAt,
    }]);
  }
  // 只留最近 26 週（週鍵字典序即時間序），輸出依週鍵舊到新、JSON 穩定。
  entries.sort((a, b) => a[0].localeCompare(b[0]));
  const out = {};
  for (const [weekKey, record] of entries.slice(-PROFILE_SYNC_LIMITS.maxWeeklyEventWeeks)) {
    out[weekKey] = record;
  }
  return out;
}

/**
 * 合併兩份限時活動戰績：週鍵聯集；同週 attempts/wins 取 max（不相加，
 * 避免同一份紀錄來回同步灌水）、firstWinAt 取最早非空、ruleId 跟
 * attempts 較多者（平手保留 local，local 為 null 時取 remote）。
 * 輸入先 sanitize，不修改輸入。回傳 { weeklyEvent, weeksAdded }，
 * weeksAdded 相對於 local 新增的週數。
 */
export function mergeWeeklyEventSync(local, remote, { now = Date.now() } = {}) {
  const a = sanitizeWeeklyEventSync(local, { now });
  const b = sanitizeWeeklyEventSync(remote, { now });
  const merged = { ...a };
  for (const [weekKey, rec] of Object.entries(b)) {
    const prev = merged[weekKey];
    if (!prev) {
      merged[weekKey] = rec;
      continue;
    }
    const firstWinAts = [prev.firstWinAt, rec.firstWinAt].filter((t) => t !== null);
    merged[weekKey] = {
      attempts: Math.max(prev.attempts, rec.attempts),
      wins: Math.max(prev.wins, rec.wins),
      ruleId: rec.attempts > prev.attempts
        ? (rec.ruleId || prev.ruleId)
        : (prev.ruleId || rec.ruleId),
      firstWinAt: firstWinAts.length ? Math.min(...firstWinAts) : null,
    };
  }
  const weeklyEvent = sanitizeWeeklyEventSync(merged, { now });
  return {
    weeklyEvent,
    weeksAdded: Object.keys(weeklyEvent).filter((k) => !(k in a)).length,
  };
}

// ---- 每日謎題進度同步（批次25）----
// dailyPuzzle = { [dateKey]: { puzzleId, solved, attempts, solvedAt } }，
// 形狀同 client/js/dailyPuzzle.js 本機 days（bs_daily_puzzle_v1 的 days）。
// solvedAt 本機為 ISO 字串；未解強制 null。合併：日期聯集、同日 solved
// 取 OR、attempts 取 max（不相加防來回同步灌水）、solvedAt 取最早、
// puzzleId 跟 attempts 較多者。
const PUZZLE_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
export function emptyDailyPuzzleSync() { return {}; }
export function sanitizeDailyPuzzleSync(raw, { now = Date.now() } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyDailyPuzzleSync();
  const entries = [];
  for (const [dateKey, v] of Object.entries(raw)) {
    if (!DATE_KEY_RE.test(dateKey) || !v || typeof v !== 'object') continue;
    const solved = v.solved === true;
    const attempts = Number.isFinite(v.attempts)
      ? Math.min(9999, Math.max(0, Math.floor(v.attempts))) : 0;
    let solvedAt = solved ? cleanIso(v.solvedAt) : null;
    if (solvedAt && Date.parse(solvedAt) > now + CLOCK_SKEW_MS) {
      solvedAt = new Date(now + CLOCK_SKEW_MS).toISOString();
    }
    entries.push([dateKey, {
      puzzleId: typeof v.puzzleId === 'string' && PUZZLE_ID_RE.test(v.puzzleId) ? v.puzzleId : null,
      solved, attempts, solvedAt,
    }]);
  }
  entries.sort((a, b) => a[0].localeCompare(b[0]));
  const out = {};
  for (const [k, rec] of entries.slice(-PROFILE_SYNC_LIMITS.maxPuzzleDays)) out[k] = rec;
  return out;
}
export function mergeDailyPuzzleSync(local, remote, { now = Date.now() } = {}) {
  const a = sanitizeDailyPuzzleSync(local, { now });
  const b = sanitizeDailyPuzzleSync(remote, { now });
  const merged = { ...a };
  for (const [dateKey, rec] of Object.entries(b)) {
    const prev = merged[dateKey];
    if (!prev) { merged[dateKey] = rec; continue; }
    const solvedAts = [prev.solvedAt, rec.solvedAt].filter(Boolean).sort();
    merged[dateKey] = {
      puzzleId: rec.attempts > prev.attempts
        ? (rec.puzzleId || prev.puzzleId) : (prev.puzzleId || rec.puzzleId),
      solved: prev.solved || rec.solved,
      attempts: Math.max(prev.attempts, rec.attempts),
      solvedAt: (prev.solved || rec.solved) ? (solvedAts[0] || null) : null,
    };
  }
  const dailyPuzzle = sanitizeDailyPuzzleSync(merged, { now });
  return {
    dailyPuzzle,
    daysAdded: Object.keys(dailyPuzzle).filter((k) => !(k in a)).length,
    solvedAdded: Object.entries(dailyPuzzle)
      .filter(([k, r]) => r.solved && !a[k]?.solved).length,
  };
}

// ---- 牌組版本歷史同步（批次22）----
// deckHistory = { [deckId]: [snapshot...] }，snapshot 同 client
// deckHistory.js 形狀 { savedAt, reason, name, format, main:[{id,qty}],
// contractCardId, total, kinds }（total/kinds 一律重算，不信任上傳值）。
// 批次21 只存本機（bs_deck_history_v1），批次22 起隨同步碼 profile 備份：
// 逐 deckId 聯集合併、版本去重，換裝置還原牌組後歷史一起回來。
// format 白名單與 shared/engine/format.js 的 FORMATS 一致；未知賽制
// （例如較新版本 client 的新賽制經舊 server）降為 standard 保留內容，
// 不整版丟棄。shared 層不 import format.js（它連帶 effects.js 解析器，
// profileSync 要維持輕量），白名單在此寫死、改賽制時兩邊一起改。
const DECK_HISTORY_FORMATS = ['standard', 'eternal', 'unlimited'];
const deckHistoryTextEncoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
const jsonByteLength = (text) => (deckHistoryTextEncoder
  ? deckHistoryTextEncoder.encode(text).length : text.length);

export function emptyDeckHistorySync() {
  return {};
}

function sanitizeDeckHistorySnapshot(raw, now) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Array.isArray(raw.main)) {
    return null;
  }
  const savedAtNum = Number(raw.savedAt);
  if (!Number.isFinite(savedAtNum) || savedAtNum < 1) return null;
  // savedAt 夾 clock skew（同其他 updatedAt）：時鐘錯誤的裝置不能讓一版
  // 「永遠最新」擠掉其他裝置的版本。
  const savedAt = Math.min(Math.floor(savedAtNum), now + CLOCK_SKEW_MS);
  const byCard = new Map();
  for (const entry of raw.main) {
    if (!entry || typeof entry.id !== 'string' || !CARD_ID_RE.test(entry.id)) continue;
    const qtyNum = Number(entry.qty);
    if (!Number.isFinite(qtyNum)) continue;
    // qty 夾 1-99；同卡重複出現合併張數（同 deckSync），再夾一次上限。
    const qty = Math.min(99, Math.max(1, Math.floor(qtyNum)));
    byCard.set(entry.id, Math.min(99, (byCard.get(entry.id) || 0) + qty));
  }
  const main = [...byCard.entries()]
    .slice(0, PROFILE_SYNC_LIMITS.maxDeckHistoryMainEntries)
    .map(([id, qty]) => ({ id, qty }));
  return {
    savedAt,
    reason: cleanString(raw.reason, 24) || 'edit',
    name: typeof raw.name === 'string'
      ? raw.name.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 100) : '',
    format: DECK_HISTORY_FORMATS.includes(raw.format) ? raw.format : 'standard',
    main,
    contractCardId: typeof raw.contractCardId === 'string' && CARD_ID_RE.test(raw.contractCardId)
      ? raw.contractCardId : null,
    total: main.reduce((s, e) => s + e.qty, 0),
    kinds: main.length,
  };
}

// 版本去重鍵：savedAt＋內容 canonical（名稱/賽制/契約卡/主卡組依卡 id
// 排序，卡序不算差異；同 client deckHistory.js deckContentKey 語意）。
// reason 不進鍵：同時間同內容視為同一版（例如兩台裝置各存了一次），
// 保留先出現者（merge 時 local 在前，理由以本機為準）。
function deckHistoryVersionKey(snap) {
  const main = [...snap.main]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((e) => [e.id, e.qty]);
  return JSON.stringify([snap.savedAt, snap.name, snap.format, snap.contractCardId, main]);
}

/**
 * 清理牌組版本歷史：壞 deckId/壞快照逐筆丟棄，不 throw；空歷史的牌組
 * 不保留。每副去重、最新在前（savedAt 平手以去重鍵排序，輸出穩定）、
 * 上限 20 版；牌組數上限 50 副（以最新一版 savedAt 為活動時間，保留
 * 最新活動者）；整包 JSON 超過 maxDeckHistoryBytes（160KB）時逐副刪
 * 最舊版——每次挑「最舊版最舊」的那副刪其最舊版，優先保住每副的最新
 * 版；全部只剩 1 版仍超限才整副刪最舊活動者。輸出依 deckId 排序。
 */
export function sanitizeDeckHistorySync(raw, { now = Date.now() } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyDeckHistorySync();
  const byDeck = new Map();
  for (const [deckId, list] of Object.entries(raw)) {
    if (!ID_RE.test(deckId) || !Array.isArray(list)) continue;
    const seen = new Set();
    const versions = [];
    for (const item of list) {
      const snap = sanitizeDeckHistorySnapshot(item, now);
      if (!snap) continue;
      const key = deckHistoryVersionKey(snap);
      if (seen.has(key)) continue;
      seen.add(key);
      versions.push({ snap, key });
    }
    if (!versions.length) continue;
    versions.sort((a, b) => (b.snap.savedAt - a.snap.savedAt)
      || (a.key < b.key ? -1 : 1));
    byDeck.set(deckId, versions
      .slice(0, PROFILE_SYNC_LIMITS.maxDeckHistoryVersions)
      .map(({ snap }) => snap));
  }
  // 牌組數上限：保留最新活動者（最新一版 savedAt 較新者，平手 deckId 小者）。
  const deckIds = [...byDeck.keys()]
    .sort((a, b) => (byDeck.get(b)[0].savedAt - byDeck.get(a)[0].savedAt)
      || (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, PROFILE_SYNC_LIMITS.maxDeckHistoryDecks);
  const decks = new Map(deckIds.map((id) => [id, byDeck.get(id)]));

  // 整包大小修剪：逐快照預算 JSON byte 數，總量以
  // {"id":[snap,...],...} 的實際序列化長度精算，刪除時同步扣減。
  const snapBytes = new Map();
  const entryBytes = (deckId, versions) => jsonByteLength(JSON.stringify(deckId)) + 1 + 2
    + versions.reduce((s, snap) => {
      if (!snapBytes.has(snap)) snapBytes.set(snap, jsonByteLength(JSON.stringify(snap)));
      return s + snapBytes.get(snap);
    }, 0)
    + Math.max(0, versions.length - 1);
  let totalBytes = 2 + [...decks.entries()]
    .reduce((s, [id, versions]) => s + entryBytes(id, versions), 0)
    + Math.max(0, decks.size - 1);
  while (totalBytes > PROFILE_SYNC_LIMITS.maxDeckHistoryBytes && decks.size) {
    // 先刪「還有舊版可刪」的牌組的最舊版（最舊者先刪）；全部只剩
    // 最新版仍超限時，才整副刪活動最舊者。
    let targetId = null;
    let targetTailAt = Infinity;
    for (const [deckId, versions] of decks) {
      if (versions.length < 2) continue;
      const tailAt = versions[versions.length - 1].savedAt;
      if (tailAt < targetTailAt
        || (tailAt === targetTailAt && versions.length > decks.get(targetId).length)) {
        targetId = deckId;
        targetTailAt = tailAt;
      }
    }
    if (targetId !== null) {
      const removed = decks.get(targetId).pop();
      totalBytes -= snapBytes.get(removed) + 1; // 快照本體＋一個逗號
      continue;
    }
    let oldestId = null;
    let oldestAt = Infinity;
    for (const [deckId, versions] of decks) {
      if (versions[0].savedAt < oldestAt) {
        oldestId = deckId;
        oldestAt = versions[0].savedAt;
      }
    }
    totalBytes -= entryBytes(oldestId, decks.get(oldestId)) + (decks.size > 1 ? 1 : 0);
    decks.delete(oldestId);
  }
  // Object.fromEntries 讓 '__proto__' 之類 deckId 也成為一般 own property。
  return Object.fromEntries([...decks.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * 合併兩份牌組版本歷史：逐 deckId 聯集、版本以 savedAt＋內容去重
 * （平手保留 local 的 reason）、最新在前截 20 版，並套用牌組數/整包
 * 大小上限（同 sanitizeDeckHistorySync）。輸入先 sanitize，不修改輸入。
 * 回傳 { deckHistory, versionsAdded, decksAdded }，added 相對於 local
 * （以合併後實際保留的版本計，被上限擠掉的不算新增）。
 */
export function mergeDeckHistorySync(local, remote, { now = Date.now() } = {}) {
  const a = sanitizeDeckHistorySync(local, { now });
  const b = sanitizeDeckHistorySync(remote, { now });
  const combined = new Map();
  for (const deckId of new Set([...Object.keys(a), ...Object.keys(b)])) {
    combined.set(deckId, [...(a[deckId] || []), ...(b[deckId] || [])]);
  }
  const deckHistory = sanitizeDeckHistorySync(Object.fromEntries(combined), { now });
  let versionsAdded = 0;
  for (const [deckId, versions] of Object.entries(deckHistory)) {
    const localKeys = new Set((a[deckId] || []).map(deckHistoryVersionKey));
    versionsAdded += versions.filter((snap) => !localKeys.has(deckHistoryVersionKey(snap))).length;
  }
  return {
    deckHistory,
    versionsAdded,
    decksAdded: Object.keys(deckHistory).filter((id) => !(id in a)).length,
  };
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
    // 舊 profile 無 starterFavorites（批次49 前）→ 空（相容，不洗掉雲端）。
    starterFavorites: sanitizeStarterFavorites(raw.starterFavorites, { now }),
    season: sanitizeSeasonSync(raw.season, { now }),
    achievementsSeen: sanitizeAchievementsSeen(raw.achievementsSeen),
    // 舊 profile 無 storyProgress 欄位、或批次24 前的 profile 無外傳
    // 紀錄 → 該部分空進度（相容，聯集合併不洗掉既有進度）。
    storyProgress: sanitizeStoryProgress(raw.storyProgress, { now }),
    // 舊 profile 無 friends/weeklyPass（批次17 前）→ 空（相容，不洗掉雲端）。
    friends: sanitizeFriendsSync(raw.friends, { now }),
    weeklyPass: sanitizeWeeklyPassSync(raw.weeklyPass, { now }),
    // 舊 profile 無 weeklyEvent（批次20 前）→ 空（相容，不洗掉雲端活動戰績）。
    weeklyEvent: sanitizeWeeklyEventSync(raw.weeklyEvent, { now }),
    // 舊 profile 無 deckHistory（批次22 前）→ 空（相容，不洗掉雲端版本歷史）。
    deckHistory: sanitizeDeckHistorySync(raw.deckHistory, { now }),
    // 舊 profile 無 dailyPuzzle（批次25 前）→ 空（相容，不洗掉雲端謎題進度）。
    dailyPuzzle: sanitizeDailyPuzzleSync(raw.dailyPuzzle, { now }),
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

  const favMerge = mergeStarredMap(a.favoriteCards, b.favoriteCards, sanitizeFavoriteCards, now);
  const favoriteCards = favMerge.map;
  const favoritesAdded = favMerge.added;
  const favoritesTotal = favMerge.total;
  const starterFavMerge = mergeStarredMap(a.starterFavorites, b.starterFavorites, sanitizeStarterFavorites, now);
  const season = mergeSeasonSync(a.season, b.season, { now });
  const achievementsSeen = sanitizeAchievementsSeen([...a.achievementsSeen, ...b.achievementsSeen]);
  const achievementsSeenAdded = achievementsSeen.filter((id) => !a.achievementsSeen.includes(id)).length;
  const storyProgress = mergeStoryProgress(a.storyProgress, b.storyProgress, { now });
  const storyClearedAdded = Object.keys(storyProgress.cleared)
    .filter((id) => !(id in a.storyProgress.cleared)).length;
  const friendsMerge = mergeFriendsSync(a.friends, b.friends, { now });
  const weeklyMerge = mergeWeeklyPassSync(a.weeklyPass, b.weeklyPass, { now });
  const weeklyEventMerge = mergeWeeklyEventSync(a.weeklyEvent, b.weeklyEvent, { now });
  const deckHistoryMerge = mergeDeckHistorySync(a.deckHistory, b.deckHistory, { now });
  const dailyPuzzleMerge = mergeDailyPuzzleSync(a.dailyPuzzle, b.dailyPuzzle, { now });

  const profile = {
    version: 1,
    nickname: nicknameFrom === 'remote' ? b.nickname : a.nickname,
    nicknameUpdatedAt: Math.max(a.nicknameUpdatedAt, b.nicknameUpdatedAt),
    matchRecords,
    dailyRecords,
    rank,
    favoriteCards,
    starterFavorites: starterFavMerge.map,
    season,
    achievementsSeen,
    storyProgress,
    friends: friendsMerge.friends,
    weeklyPass: weeklyMerge.weeklyPass,
    weeklyEvent: weeklyEventMerge.weeklyEvent,
    deckHistory: deckHistoryMerge.deckHistory,
    dailyPuzzle: dailyPuzzleMerge.dailyPuzzle,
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
      starterFavoritesAdded: starterFavMerge.added,
      starterFavoritesTotal: starterFavMerge.total,
      seasonPeakRating: season.current?.peakRating ?? null,
      seasonHistoryTotal: season.history.length,
      achievementsSeenAdded,
      achievementsSeenTotal: achievementsSeen.length,
      storyClearedAdded,
      storyClearedTotal: Object.keys(storyProgress.cleared).length,
      friendsAdded: friendsMerge.added,
      friendsRemoved: friendsMerge.removed,
      friendsTotal: friendsMerge.friends.list.length,
      weeklyHistoryAdded: weeklyMerge.historyAdded,
      weeklyHistoryTotal: weeklyMerge.weeklyPass.history.length,
      weeklyEventWeeksAdded: weeklyEventMerge.weeksAdded,
      weeklyEventWeeksTotal: Object.keys(weeklyEventMerge.weeklyEvent).length,
      weeklyEventClearedTotal: Object.values(weeklyEventMerge.weeklyEvent)
        .filter((r) => r.wins > 0).length,
      deckHistoryVersionsAdded: deckHistoryMerge.versionsAdded,
      deckHistoryVersionsTotal: Object.values(deckHistoryMerge.deckHistory)
        .reduce((s, versions) => s + versions.length, 0),
      deckHistoryDecksAdded: deckHistoryMerge.decksAdded,
      deckHistoryDecksTotal: Object.keys(deckHistoryMerge.deckHistory).length,
      dailyPuzzleDaysAdded: dailyPuzzleMerge.daysAdded,
      dailyPuzzleSolvedAdded: dailyPuzzleMerge.solvedAdded,
      dailyPuzzleSolvedTotal: Object.values(dailyPuzzleMerge.dailyPuzzle)
        .filter((r) => r.solved).length,
    },
  };
}
