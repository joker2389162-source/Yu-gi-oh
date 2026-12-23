// 牌組版本歷史（批次21）：編輯牌組時自動存版本，可回復舊版。
//
// 設計：
// - 存本機 localStorage（bs_deck_history_v1），批次22 起隨同步碼
//   profile 備份（shared/engine/profileSync.js deckHistory 欄位，
//   profile.js 直接讀寫本鍵、不 import 本模組）：逐副聯集合併、版本
//   以 savedAt＋內容去重，換裝置還原牌組後歷史一起回來。舊 profile
//   無此欄位視為空歷史、舊版 client 不送也不讀，完全相容。
// - 刪除牌組的歷史清理仍是本機 prune（聯集合併不傳播刪除）：雲端還
//   有的孤兒歷史下載時會聯集回來，profile.js 寫回/上傳前以本機牌組
//   清單 prune，不顯示也不再上傳；雲端那份不會被刪（見 profileSync）。
// - 每副牌組上限 MAX_DECK_VERSIONS 版（最新在前），超過刪最舊。
// - 存的是「編輯前的狀態」（deckStore 在 mutation 前呼叫
//   recordDeckVersionBeforeEdit）：第一次改一副舊牌組時，改之前的
//   原始構築就先被保住，回復得到。內容沒變不存（canonical key 比對，
//   卡片順序不算內容差異——拖曳排序不洗版）。
// - 編輯 session 合併：距最新一版 < SESSION_COALESCE_MS 的連續編輯
//   不再逐筆存版，歷史停在「這次編輯開始前」的狀態——連點加減卡
//   不會把 20 版上限洗掉，回復一次就回到編輯前。隔一段時間再編輯
//   才存新的基準版。
// - 回復舊版前，deckStore 先強制存一版現況（force，跳過合併窗），
//   回復錯了還能再回復回來。
// - 刪除牌組時 clearDeckHistory 清掉該副歷史；雲端合併後
//   pruneDeckHistories 清掉已不存在牌組的歷史（墓碑刪除傳播時）。
// 純函式＋storage 注入，方便 Node 測試。

export const DECK_HISTORY_KEY = 'bs_deck_history_v1';
export const MAX_DECK_VERSIONS = 20;
export const DECK_HISTORY_COALESCE_MS = 60 * 1000;

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

const cleanMain = (main) => (Array.isArray(main) ? main : [])
  .filter((e) => e && typeof e.id === 'string' && e.id && Number.isFinite(e.qty) && e.qty > 0)
  .map((e) => ({ id: e.id, qty: Math.floor(e.qty) }));

/**
 * 牌組內容 canonical key：名稱＋賽制＋契約卡＋主卡組（依卡 id 排序，
 * 順序不影響）。內容有變才存版的比對基準。
 */
export function deckContentKey(deck) {
  if (!deck) return '';
  const main = cleanMain(deck.main)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((e) => `${e.id}x${e.qty}`)
    .join(',');
  return [deck.name || '', deck.format || '', deck.contractCardId || '', main].join('|');
}

/** 一版快照：含時間與張數摘要（UI 列表直接顯示）。 */
export function snapshotDeck(deck, { now = Date.now(), reason = 'edit' } = {}) {
  const main = cleanMain(deck?.main);
  return {
    savedAt: now,
    reason,
    name: typeof deck?.name === 'string' ? deck.name : '',
    format: typeof deck?.format === 'string' ? deck.format : 'standard',
    main,
    contractCardId: deck?.contractCardId || null,
    total: main.reduce((s, e) => s + e.qty, 0),
    kinds: main.length,
  };
}

function sanitizeSnapshot(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.main)) return null;
  const savedAt = Number(raw.savedAt);
  if (!Number.isFinite(savedAt) || savedAt <= 0) return null;
  const snap = snapshotDeck(raw, {
    now: Math.floor(savedAt),
    reason: typeof raw.reason === 'string' && raw.reason ? raw.reason.slice(0, 24) : 'edit',
  });
  return snap;
}

/** 讀全部歷史 { [deckId]: [snapshot...] }；壞資料逐筆丟棄不 throw。 */
export function loadDeckHistories(storage = defaultStorage()) {
  try {
    const parsed = JSON.parse(storage?.getItem(DECK_HISTORY_KEY) || '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out = {};
    for (const [deckId, list] of Object.entries(parsed)) {
      if (!Array.isArray(list)) continue;
      const clean = list.map(sanitizeSnapshot).filter(Boolean)
        .sort((a, b) => b.savedAt - a.savedAt)
        .slice(0, MAX_DECK_VERSIONS);
      if (clean.length) out[deckId] = clean;
    }
    return out;
  } catch {
    return {};
  }
}

function saveDeckHistories(histories, storage) {
  try {
    storage?.setItem(DECK_HISTORY_KEY, JSON.stringify(histories));
    return true;
  } catch {
    return false; // 配額滿/隱私模式：歷史存不下不擋編輯本身
  }
}

/** 某副牌組的版本列表（最新在前）。 */
export function listDeckHistory(deckId, storage = defaultStorage()) {
  return loadDeckHistories(storage)[deckId] || [];
}

/**
 * 編輯前存版：把 deck 目前（編輯前）狀態存進歷史。
 * - 內容與最新一版相同 → 不存（recorded:false, why:'unchanged'）
 * - 距最新一版在合併窗內且非 force → 不存（why:'coalesced'），
 *   歷史維持在本次編輯 session 開始前的狀態
 * - force（回復舊版前存現況）→ 跳過合併窗，但內容相同仍不重複存
 * 回 { recorded, why, history }。
 */
export function recordDeckVersionBeforeEdit(deck, {
  storage = defaultStorage(),
  now = Date.now(),
  reason = 'edit',
  force = false,
} = {}) {
  if (!deck?.id) return { recorded: false, why: 'no-deck', history: [] };
  const histories = loadDeckHistories(storage);
  const history = histories[deck.id] || [];
  const latest = history[0];
  if (latest && deckContentKey(latest) === deckContentKey(deck)) {
    return { recorded: false, why: 'unchanged', history };
  }
  if (!force && latest && now - latest.savedAt < DECK_HISTORY_COALESCE_MS && now >= latest.savedAt) {
    return { recorded: false, why: 'coalesced', history };
  }
  const next = [snapshotDeck(deck, { now, reason }), ...history]
    .slice(0, MAX_DECK_VERSIONS);
  histories[deck.id] = next;
  saveDeckHistories(histories, storage);
  return { recorded: true, why: 'saved', history: next };
}

/**
 * 回復某版（以 savedAt 指定，避免列表 index 因新版插入而錯位）：
 * 回傳要套用到牌組的 patch { name, format, main, contractCardId }，
 * 找不到回 null。存現況由呼叫端（deckStore.restoreVersion）先做。
 */
export function deckVersionPatch(deckId, savedAt, storage = defaultStorage()) {
  const snap = listDeckHistory(deckId, storage).find((s) => s.savedAt === savedAt);
  if (!snap) return null;
  return {
    name: snap.name,
    format: snap.format,
    main: snap.main.map((e) => ({ ...e })),
    contractCardId: snap.contractCardId || null,
  };
}

/** 刪除牌組時清掉它的歷史。回傳是否真的有清到。 */
export function clearDeckHistory(deckId, storage = defaultStorage()) {
  const histories = loadDeckHistories(storage);
  if (!histories[deckId]) return false;
  delete histories[deckId];
  saveDeckHistories(histories, storage);
  return true;
}

/** 只保留仍存在的牌組歷史（雲端合併/墓碑刪除後清理孤兒）。 */
export function pruneDeckHistories(validDeckIds, storage = defaultStorage()) {
  const valid = new Set(Array.isArray(validDeckIds) ? validDeckIds : []);
  const histories = loadDeckHistories(storage);
  let pruned = 0;
  for (const deckId of Object.keys(histories)) {
    if (!valid.has(deckId)) {
      delete histories[deckId];
      pruned++;
    }
  }
  if (pruned) saveDeckHistories(histories, storage);
  return pruned;
}
