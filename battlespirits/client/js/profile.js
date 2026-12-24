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
  sanitizeProfile, mergeProfiles,
  sanitizeFriendsSync, sanitizeWeeklyPassSync, sanitizeWeeklyEventSync,
  sanitizeDeckHistorySync, sanitizeDailyPuzzleSync, sanitizeStarterFavorites,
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
// 預組收藏（批次49）：直接讀寫 meta 鍵，不 import journeyUx（連帶
// starterCatalog，不進首屏模組圖）。鍵名與 journeyUx.js 一致；舊陣列鍵
// 由 journeyUx 讀取時遷移，這裡只認 meta，寫回時兩鍵一起寫。
const STARTER_FAVORITES_KEY = 'bs_starter_favorites_v1';
const STARTER_FAVORITES_META_KEY = 'bs_starter_favorites_meta_v1';
function exportStarterFavoritesSyncPayload(storage) {
  const meta = readJsonKey(storage, STARTER_FAVORITES_META_KEY, null);
  if (meta && typeof meta === 'object' && !Array.isArray(meta)) {
    return sanitizeStarterFavorites(meta);
  }
  return sanitizeStarterFavorites(readJsonKey(storage, STARTER_FAVORITES_KEY, []));
}
function replaceStarterFavoritesFromSync(sync, storage) {
  const clean = sanitizeStarterFavorites(sync);
  writeJsonKey(storage, STARTER_FAVORITES_META_KEY, clean);
  writeJsonKey(storage, STARTER_FAVORITES_KEY,
    Object.entries(clean).filter(([, v]) => v.starred).map(([id]) => id));
  return clean;
}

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

// 批次41：暱稱/收藏移至 profileCore.js（首屏輕量、零相依），
// 本檔 re-export 維持既有 import 路徑；同步組裝仍在此檔。
export {
  NICKNAME_KEY, FAVORITE_CARDS_KEY, validateNickname, sanitizeNickname,
  loadNickname, saveNickname, loadFavoriteCards, loadFavoriteCardIdSet,
  isFavoriteCard, toggleFavoriteCard, replaceFavoriteCards,
} from './profileCore.js';
import { loadNickname, loadFavoriteCards, replaceFavoriteCards, writeNickname,
  defaultProfileStorage as defaultStorage } from './profileCore.js';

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
    starterFavorites: exportStarterFavoritesSyncPayload(storage), // 批次49：預組收藏逐副較新勝/墓碑傳播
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
  replaceStarterFavoritesFromSync(profile.starterFavorites, storage); // 預組收藏寫回（取消墓碑一併）
  // 暱稱連同它的更新時間一起寫回，之後再上傳不會把舊暱稱當新暱稱壓回去。
  writeNickname(profile.nickname, profile.nicknameUpdatedAt, storage);
  return stats;
}
