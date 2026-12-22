// 本機帳號資料：暱稱＋雲端備份的 profile 組裝/合併寫回。
// 暱稱存 localStorage（bs_nickname_v1，含更新時間供合併判定）；
// 戰績/每日挑戰沿用 matchRecords.js / dailyChallenge.js 的本機紀錄，
// 這裡只負責把三者組裝成 shared/engine/profileSync.js 的 profile 形狀上傳，
// 以及把雲端合併結果寫回本機（聯集合併，不覆蓋較新紀錄）。
// storage 可注入假物件，方便 Node 測試。
import {
  sanitizeNickname, validateNickname, sanitizeProfile, mergeProfiles,
} from '../../shared/engine/profileSync.js';
import { loadMatchRecords, replaceMatchRecords } from './matchRecords.js';
import { loadDailyRecords, replaceDailyRecords } from './dailyChallenge.js';

export const NICKNAME_KEY = 'bs_nickname_v1';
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

/** 組裝上傳用 profile：暱稱＋戰績摘要＋每日挑戰（連勝由紀錄推導）。 */
export function exportProfilePayload(storage = defaultStorage()) {
  const { name, updatedAt } = loadNickname(storage);
  return sanitizeProfile({
    version: 1,
    nickname: name,
    nicknameUpdatedAt: updatedAt,
    matchRecords: loadMatchRecords(storage),
    dailyRecords: loadDailyRecords(storage),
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
  // 暱稱連同它的更新時間一起寫回，之後再上傳不會把舊暱稱當新暱稱壓回去。
  writeNickname(profile.nickname, profile.nicknameUpdatedAt, storage);
  return stats;
}
