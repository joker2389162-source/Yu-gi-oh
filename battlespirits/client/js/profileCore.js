// 首屏輕量 profile（批次41）：暱稱＋卡片收藏。
// 原 profile.js 連帶 import profileSync(57KB)/rank/matchRecords/
// dailyChallenge/season/achievements/story(60KB) 整條相依鏈，
// 但首屏（app.js/cardsUI.js）只需要暱稱與收藏星號。
// 本檔自帶與 shared/engine/profileSync.js 相同規則的 sanitize
// （暱稱 24 字、收藏上限 1000 筆、cardId 格式、時間夾值），
// 不 import 任何模組；profile.js 改為 re-export 本檔＋同步組裝，
// 既有 import 路徑（playUI/deckUI/statsUI）行為不變。
// 規則若改版，兩處要同步（test-improvements41 會比對兩邊輸出一致）。

export const NICKNAME_KEY = 'bs_nickname_v1';
export const FAVORITE_CARDS_KEY = 'bs_favorite_cards_v1';
const MAX_NICKNAME_LENGTH = 24;
const MAX_FAVORITE_CARDS = 1000;
const CARD_ID_RE = /^[^\s\u0000-\u001f]{1,32}$/;
const CLOCK_SKEW_MS = 5 * 60 * 1000;

export function sanitizeNickname(raw) {
  if (typeof raw !== 'string') return '';
  const text = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return [...text].slice(0, MAX_NICKNAME_LENGTH).join('');
}

export function validateNickname(raw) {
  const text = String(raw ?? '').trim();
  if ([...text].length > MAX_NICKNAME_LENGTH) {
    return `暱稱最多 ${MAX_NICKNAME_LENGTH} 字`;
  }
  return null;
}

function cleanTimestamp(value, now) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(Math.floor(n), now + CLOCK_SKEW_MS);
}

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
  for (const [id, entry] of entries.slice(0, MAX_FAVORITE_CARDS)) {
    if (!(id in out)) out[id] = entry;
  }
  return out;
}

export function favoriteCardIds(favoriteCards) {
  return Object.entries(sanitizeFavoriteCards(favoriteCards))
    .filter(([, e]) => e.starred).map(([id]) => id);
}

export function defaultProfileStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null; // 隱私模式等存取 localStorage 直接拋錯的環境
  }
}

/** 讀暱稱設定：{ name, updatedAt }。未設定回 { name:'', updatedAt:0 }。 */
export function loadNickname(storage = defaultProfileStorage()) {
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

export function writeNickname(name, updatedAt, storage) {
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
export function saveNickname(raw, storage = defaultProfileStorage(), now = Date.now()) {
  const error = validateNickname(raw);
  if (error) return { ok: false, name: loadNickname(storage).name, error };
  const name = sanitizeNickname(raw);
  const current = loadNickname(storage);
  if (name === current.name) return { ok: true, name, error: null };
  writeNickname(name, now, storage);
  return { ok: true, name, error: null };
}

/** 讀卡片收藏原始表 { [cardId]: { starred, updatedAt } }（含取消墓碑）。 */
export function loadFavoriteCards(storage = defaultProfileStorage()) {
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
export function loadFavoriteCardIdSet(storage = defaultProfileStorage()) {
  return new Set(favoriteCardIds(loadFavoriteCards(storage)));
}

export function isFavoriteCard(cardId, storage = defaultProfileStorage()) {
  return loadFavoriteCards(storage)[cardId]?.starred === true;
}

/**
 * 標星/取消收藏一張卡。取消寫墓碑（starred:false＋時間），同步時能
 * 傳播到其他裝置、不會被舊收藏復活。回傳切換後是否收藏中。
 */
export function toggleFavoriteCard(cardId, storage = defaultProfileStorage(), now = Date.now()) {
  if (typeof cardId !== 'string' || !cardId) return false;
  const favorites = loadFavoriteCards(storage);
  const starred = favorites[cardId]?.starred !== true;
  favorites[cardId] = { starred, updatedAt: now };
  writeFavoriteCards(favorites, storage);
  return starred;
}

/** 整包取代本機收藏（雲端合併結果寫回用）。 */
export function replaceFavoriteCards(favoriteCards, storage = defaultProfileStorage()) {
  const cleaned = sanitizeFavoriteCards(favoriteCards);
  writeFavoriteCards(cleaned, storage);
  return cleaned;
}
