// 本機帳號資料：暱稱＋卡片收藏＋故事進度＋牌組版本歷史＋雲端備份的
// profile 組裝/合併寫回。
// 暱稱存 localStorage（bs_nickname_v1，含更新時間供合併判定）；
// 收藏存 bs_favorite_cards_v1（逐卡 { starred, updatedAt }，取消是墓碑、
// 會隨同步碼傳播）；段位沿用 rank.js 的 bs_rank_v1（含 updatedAt）。
// 戰績/每日挑戰沿用 matchRecords.js / dailyChallenge.js 的本機紀錄，
// 這裡負責把全部組裝成 shared/engine/profileSync.js 的 profile 形狀上傳，
// 以及把雲端合併結果寫回本機（聯集合併，不覆蓋較新紀錄）。
// storage 可注入假物件，方便 Node 測試。
import {
  sanitizeNickname, validateNickname, sanitizeProfile, mergeProfiles,
  sanitizeFavoriteCards, favoriteCardIds,
  sanitizeFriendsSync, sanitizeWeeklyPassSync, sanitizeWeeklyEventSync,
  sanitizeDeckHistorySync, sanitizeDailyPuzzleSync,
} from '../../shared/engine/profileSync.js';
import { loadRankSync, replaceRank } from '../../shared/engine/rank.js';
import { loadMatchRecords, replaceMatchRecords } from './matchRecords.js';
import { loadDailyRecords, replaceDailyRecords } from './dailyChallenge.js';
import { loadSeasonState, replaceSeasonState, seasonSyncPayload, seasonStateFromSync } from './season.js';
import { loadSeenAchievements, replaceSeenAchievements } from './achievements.js';
import { loadStoryProgress, replaceStoryProgress } from './story.js';

// 好友/每週狀態的同步讀寫直接操作 localStorage 鍵＋shared sanitize，
// 不 import friends.js/weeklyPass.js——profile.js 在首屏模組圖裡，
// 好友面板（含 netClient）維持批次16 的懶載入，不進首屏。
// 鍵名與 friends.js（bs_friends_v1/bs_friend_tombstones_v1）、
// weeklyPass.js（bs_weekly_pass_v1）一致；好友碼在 friends.js 讀取時
// 由暱稱+ID 重組，這裡寫回不需存 code。
const FRIENDS_KEY = 'bs_friends_v1';
const FRIEND_TOMBSTONES_KEY = 'bs_friend_tombstones_v1';
const WEEKLY_PASS_KEY = 'bs_weekly_pass_v1';
// 限時活動戰績（批次20）：同理直接讀寫 bs_weekly_event_v1，不 import
// weeklyEvent.js（它連帶 weeklyPass.js，不進首屏模組圖）。
const WEEKLY_EVENT_KEY = 'bs_weekly_event_v1';
// 牌組版本歷史（批次22）：同理直接讀寫 bs_deck_history_v1＋shared
// sanitize，不 import deckHistory.js 保持首屏輕量。鍵名與 deckHistory.js
// DECK_HISTORY_KEY 一致；bs_decks_v1 是 deckStore 的牌組清單鍵，寫回/
// 上傳前用來 prune 已刪除牌組的孤兒歷史（見下方說明）。
const DECK_HISTORY_KEY = 'bs_deck_history_v1';
const DECKS_KEY = 'bs_decks_v1';
// 每日謎題（批次25）：直接讀寫 bs_daily_puzzle_v1 的 days，不 import
// dailyPuzzle.js（謎題題庫不進首屏模組圖）。鍵名/形狀與 dailyPuzzle.js 一致。
const DAILY_PUZZLE_KEY = 'bs_daily_puzzle_v1';

function readJsonKey(storage, key, fallback) {
  try {
    const parsed = JSON.parse(storage?.getItem(key) || 'null');
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}
function writeJsonKey(storage, key, value) {
  try { storage?.setItem(key, JSON.stringify(value)); } catch { /* 配額滿不擋同步流程 */ }
}
function exportFriendsSyncPayload(storage) {
  return sanitizeFriendsSync({
    list: readJsonKey(storage, FRIENDS_KEY, []),
    tombstones: readJsonKey(storage, FRIEND_TOMBSTONES_KEY, []),
  });
}
function replaceFriendsFromSync(friendsSync, storage) {
  const clean = sanitizeFriendsSync(friendsSync);
  writeJsonKey(storage, FRIENDS_KEY, clean.list);
  writeJsonKey(storage, FRIEND_TOMBSTONES_KEY, clean.tombstones);
  return clean;
}
function exportWeeklySyncPayload(storage) {
  return sanitizeWeeklyPassSync(readJsonKey(storage, WEEKLY_PASS_KEY, null));
}
function replaceWeeklyFromSync(weeklySync, storage) {
  const clean = sanitizeWeeklyPassSync(weeklySync);
  writeJsonKey(storage, WEEKLY_PASS_KEY, clean);
  return clean;
}
function exportWeeklyEventSyncPayload(storage) {
  return sanitizeWeeklyEventSync(readJsonKey(storage, WEEKLY_EVENT_KEY, null));
}
function replaceWeeklyEventFromSync(weeklyEventSync, storage) {
  const clean = sanitizeWeeklyEventSync(weeklyEventSync);
  writeJsonKey(storage, WEEKLY_EVENT_KEY, clean);
  return clean;
}
// 刪除牌組的歷史清理仍是本機 prune（聯集合併不傳播刪除，雲端還有的
// 孤兒歷史下載時會回來）：上傳/寫回前以本機牌組清單過濾，孤兒不顯示
// 也不再上傳。牌組清單缺失/壞掉/為空時不 prune——可能是 profile 先於
// 牌組還原、或牌組資料異常，不能因此把歷史整包清掉（正常同步流程
// deckStore.mergeRemote 先寫牌組、再 mergeRemoteProfile，prune 有效）。
function pruneDeckHistoryOrphans(deckHistory, storage) {
  const decks = readJsonKey(storage, DECKS_KEY, null);
  if (!Array.isArray(decks) || !decks.length) return deckHistory;
  const validIds = new Set(decks.map((d) => d?.id).filter((id) => typeof id === 'string'));
  return Object.fromEntries(
    Object.entries(deckHistory).filter(([deckId]) => validIds.has(deckId)),
  );
}
function exportDeckHistorySyncPayload(storage) {
  return pruneDeckHistoryOrphans(
    sanitizeDeckHistorySync(readJsonKey(storage, DECK_HISTORY_KEY, null)),
    storage,
  );
}
function replaceDeckHistoryFromSync(deckHistorySync, storage) {
  const clean = pruneDeckHistoryOrphans(sanitizeDeckHistorySync(deckHistorySync), storage);
  writeJsonKey(storage, DECK_HISTORY_KEY, clean);
  return clean;
}

function exportDailyPuzzleSyncPayload(storage) {
  const raw = readJsonKey(storage, DAILY_PUZZLE_KEY, null);
  return sanitizeDailyPuzzleSync(raw && typeof raw === 'object' ? raw.days : null);
}
function replaceDailyPuzzleFromSync(dailyPuzzleSync, storage) {
  const clean = sanitizeDailyPuzzleSync(dailyPuzzleSync);
  // 寫回形狀與 dailyPuzzle.js savePuzzleProgress 一致：{ version:1, days }，
  // 每筆補 dateKey 欄位（本機 cleanPuzzleDay 會再清理一次）。
  const days = Object.fromEntries(Object.entries(clean)
    .map(([dateKey, rec]) => [dateKey, { dateKey, ...rec }]));
  writeJsonKey(storage, DAILY_PUZZLE_KEY, { version: 1, days });
  return clean;
}

export const NICKNAME_KEY = 'bs_nickname_v1';
export const FAVORITE_CARDS_KEY = 'bs_favorite_cards_v1';
export { validateNickname };

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null; // 隱私模式等存取 localStorage 直接拋錯的環境
  }
}

/** 讀暱稱設定：{ name, updatedAt }。未設定回 { name:'', updatedAt:0 }。 */
export function loadNickname(storage = defaultStorage()) {
  if (!storage) return { name: '', updatedAt: 0 };
  try {
    const parsed = JSON.parse(storage.getItem(NICKNAME_KEY) || 'null');
    if (!parsed || typeof parsed !== 'object') return { name: '', updatedAt: 0 };
    return {
      name: sanitizeNickname(parsed.name),
      updatedAt: Number.isFinite(parsed.updatedAt) && parsed.updatedAt > 0
        ? Math.floor(parsed.updatedAt) : 0,
    };
  } catch {
    return { name: '', updatedAt: 0 };
  }
}

function writeNickname(name, updatedAt, storage) {
  if (!storage) return false;
  try {
    storage.setItem(NICKNAME_KEY, JSON.stringify({ name, updatedAt }));
    return true;
  } catch {
    return false;
  }
}

/**
 * 設定暱稱（線上對戰/大廳顯示）。回傳 { ok, name, error }。
 * 內容沒變時不更新 updatedAt，避免無意義地在合併時壓過其他裝置的新暱稱。
 */
export function saveNickname(raw, storage = defaultStorage(), now = Date.now()) {
  const error = validateNickname(raw);
  if (error) return { ok: false, name: loadNickname(storage).name, error };
  const name = sanitizeNickname(raw);
  const current = loadNickname(storage);
  if (name === current.name) return { ok: true, name, error: null };
  writeNickname(name, now, storage);
  return { ok: true, name, error: null };
}

/** 讀卡片收藏原始表 { [cardId]: { starred, updatedAt } }（含取消墓碑）。 */
export function loadFavoriteCards(storage = defaultStorage()) {
  if (!storage) return {};
  try {
    return sanitizeFavoriteCards(JSON.parse(storage.getItem(FAVORITE_CARDS_KEY) || 'null'));
  } catch {
    return {};
  }
}

function writeFavoriteCards(favoriteCards, storage) {
  if (!storage) return false;
  try {
    storage.setItem(FAVORITE_CARDS_KEY, JSON.stringify(sanitizeFavoriteCards(favoriteCards)));
    return true;
  } catch {
    return false; // 配額滿/隱私模式：收藏寫不進去不影響查卡
  }
}

/** 目前收藏中的卡 id 集合（篩選/星號顯示用）。 */
export function loadFavoriteCardIdSet(storage = defaultStorage()) {
  return new Set(favoriteCardIds(loadFavoriteCards(storage)));
}

export function isFavoriteCard(cardId, storage = defaultStorage()) {
  return loadFavoriteCards(storage)[cardId]?.starred === true;
}

/**
 * 標星/取消收藏一張卡。取消寫墓碑（starred:false＋時間），同步時能
 * 傳播到其他裝置、不會被舊收藏復活。回傳切換後是否收藏中。
 */
export function toggleFavoriteCard(cardId, storage = defaultStorage(), now = Date.now()) {
  if (typeof cardId !== 'string' || !cardId) return false;
  const favorites = loadFavoriteCards(storage);
  const starred = favorites[cardId]?.starred !== true;
  favorites[cardId] = { starred, updatedAt: now };
  writeFavoriteCards(favorites, storage);
  return starred;
}

/** 整包取代本機收藏（雲端合併結果寫回用）。 */
export function replaceFavoriteCards(favoriteCards, storage = defaultStorage()) {
  const cleaned = sanitizeFavoriteCards(favoriteCards);
  writeFavoriteCards(cleaned, storage);
  return cleaned;
}

/** 組裝上傳用 profile：暱稱＋戰績＋每日挑戰＋段位分＋卡片收藏＋故事進度＋好友列表＋每週歷史＋限時活動戰績＋牌組版本歷史。 */
export function exportProfilePayload(storage = defaultStorage()) {
  const { name, updatedAt } = loadNickname(storage);
  return sanitizeProfile({
    version: 1,
    nickname: name,
    nicknameUpdatedAt: updatedAt,
    matchRecords: loadMatchRecords(storage),
    dailyRecords: loadDailyRecords(storage),
    rank: loadRankSync(storage),
    favoriteCards: loadFavoriteCards(storage),
    season: seasonSyncPayload(loadSeasonState(storage)),
    achievementsSeen: [...loadSeenAchievements(storage)],
    storyProgress: loadStoryProgress(storage), // 批次16：通關聯集/最佳紀錄取優
    friends: exportFriendsSyncPayload(storage), // 批次17：好友聯集/刪除墓碑（不含自己身分 ID）
    weeklyPass: exportWeeklySyncPayload(storage), // 批次17：每週歷史/裝備
    weeklyEvent: exportWeeklyEventSyncPayload(storage), // 批次20：活動每週戰績（同週取 max 合併）
    deckHistory: exportDeckHistorySyncPayload(storage), // 批次22：版本歷史逐副聯集（孤兒先 prune）
    dailyPuzzle: exportDailyPuzzleSyncPayload(storage), // 批次25：謎題進度日期聯集/同日取優
    updatedAt: Date.now(),
  });
}

/**
 * 把雲端 profile 聯集合併回本機（換裝置輸入同步碼還原走這裡）：
 * 本機獨有紀錄保留、同 id/同日依 profileSync 規則判定、暱稱較新者勝。
 * 回傳 mergeProfiles 的 stats。
 */
export function mergeRemoteProfile(remote, storage = defaultStorage()) {
  const local = exportProfilePayload(storage);
  const { profile, stats } = mergeProfiles(local, sanitizeProfile(remote));
  replaceMatchRecords(profile.matchRecords, storage);
  replaceDailyRecords(profile.dailyRecords, storage);
  replaceRank(profile.rank, storage); // 段位較新整包勝（見 rank.js mergeRankSync）
  replaceFavoriteCards(profile.favoriteCards, storage);
  replaceSeasonState(seasonStateFromSync(profile.season), storage); // 賽季峰值取高、已確認結算不重跳
  replaceSeenAchievements(profile.achievementsSeen, storage); // 成就已看過聯集
  replaceStoryProgress(profile.storyProgress, storage); // 故事通關聯集/最佳紀錄取優（未知關卡 id 在寫回時丟棄）
  replaceFriendsFromSync(profile.friends, storage); // 好友聯集/墓碑刪除寫回（自己的身分 ID 不受影響）
  replaceWeeklyFromSync(profile.weeklyPass, storage); // 每週歷史聯集/裝備較新勝
  replaceWeeklyEventFromSync(profile.weeklyEvent, storage); // 活動戰績聯集/同週取 max、首勝取最早
  replaceDeckHistoryFromSync(profile.deckHistory, storage); // 版本歷史逐副聯集寫回（已刪牌組孤兒 prune）
  replaceDailyPuzzleFromSync(profile.dailyPuzzle, storage); // 謎題進度聯集寫回（連勝/累計完成跨裝置）
  // 暱稱連同它的更新時間一起寫回，之後再上傳不會把舊暱稱當新暱稱壓回去。
  writeNickname(profile.nickname, profile.nicknameUpdatedAt, storage);
  return stats;
}
