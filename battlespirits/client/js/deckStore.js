import { encodeDeck, decodeDeck } from '../../shared/engine/deckCode.js';
import { mergeCollections, sanitizeCollection } from '../../shared/engine/deckSync.js';
import {
  recordDeckVersionBeforeEdit, listDeckHistory, deckVersionPatch,
  clearDeckHistory, pruneDeckHistories, deckContentKey,
} from './deckHistory.js';

// 版本歷史（批次21，批次22 起隨同步碼 profile 備份）：存本機
// （deckHistory.js），不進牌組 exportSyncPayload、改走 profile.js 的
// profile payload 逐副聯集合併，舊 profile 相容。mutation 前先存
// 「編輯前」狀態，連續編輯 60 秒內合併為一個基準版（見 deckHistory.js）。
function recordBeforeEdit(deck, reason = 'edit') {
  try {
    recordDeckVersionBeforeEdit(deck, { reason });
  } catch { /* 歷史存不下不擋編輯 */ }
}

const KEY = 'bs_decks_v1';
const TOMB_KEY = 'bs_deck_tombstones_v1'; // 雲端同步用刪除墓碑，見 shared/engine/deckSync.js

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function loadTombstones() {
  try {
    const raw = localStorage.getItem(TOMB_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function save(decks) {
  localStorage.setItem(KEY, JSON.stringify(decks));
}

function saveTombstones(tombstones) {
  try {
    localStorage.setItem(TOMB_KEY, JSON.stringify(tombstones));
  } catch {
    /* 墓碑存不下只影響跨裝置刪除傳播，不擋本機操作 */
  }
}

let cache = load();
let tombstones = loadTombstones();

function newId() {
  return `deck_${Date.now()}_${Math.floor(Math.random() * 100000)}`;
}

export const deckStore = {
  all() {
    return cache;
  },
  get(id) {
    return cache.find((d) => d.id === id) || null;
  },
  create(name, format) {
    const deck = { id: newId(), name, format, main: [], contractCardId: null, updatedAt: Date.now() };
    cache.push(deck);
    save(cache);
    recordBeforeEdit(deck, 'create');
    return deck;
  },
  cloneFrom(source, newName) {
    const deck = {
      id: newId(),
      name: newName,
      format: source.format,
      main: source.main.map((e) => ({ ...e })),
      contractCardId: source.contractCardId || null,
      updatedAt: Date.now(),
    };
    cache.push(deck);
    save(cache);
    recordBeforeEdit(deck, 'create');
    return deck;
  },
  update(id, patch) {
    const d = this.get(id);
    if (!d) return null;
    // 內容真的會變才存編輯前版本（同值 patch 不洗版）
    if (deckContentKey({ ...d, ...patch }) !== deckContentKey(d)) recordBeforeEdit(d);
    Object.assign(d, patch);
    d.updatedAt = Date.now();
    save(cache);
    return d;
  },
  remove(id) {
    cache = cache.filter((d) => d.id !== id);
    clearDeckHistory(id); // 批次21：刪牌組連同版本歷史一起清
    save(cache);
    // 墓碑：讓刪除能透過雲端同步傳到其他裝置（保留 180 天、上限 500 筆，
    // 合併時由 shared 邏輯修剪；這裡先去重保留最新）。
    const now = Date.now();
    tombstones = tombstones.filter((t) => t.id !== id);
    tombstones.push({ id, deletedAt: now });
    if (tombstones.length > 500) tombstones = tombstones.slice(-500);
    saveTombstones(tombstones);
  },
  exportCode(id) {
    const deck = this.get(id);
    return deck ? encodeDeck(deck) : null;
  },
  importCode(code) {
    const parsed = decodeDeck(code);
    const deck = {
      id: newId(),
      ...parsed,
      updatedAt: Date.now(),
    };
    cache.push(deck);
    save(cache);
    recordBeforeEdit(deck, 'import');
    return deck;
  },
  // QR 掃描匯入（批次14）：parsed 為 decodeDeckQrPayload 結果（同 decodeDeck 形狀）。
  importParsed(parsed) {
    const deck = {
      id: newId(),
      name: parsed.name || '匯入的牌組',
      format: parsed.format || 'standard',
      main: (parsed.main || []).map((e) => ({ id: e.id, qty: e.qty })),
      contractCardId: parsed.contractCardId || null,
      updatedAt: Date.now(),
    };
    cache.push(deck);
    save(cache);
    recordBeforeEdit(deck, 'import');
    return deck;
  },
  exportAllJson() {
    return JSON.stringify(cache, null, 2);
  },
  importAllJson(text) {
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed)) throw new Error('備份檔格式錯誤');
    let added = 0;
    for (const d of parsed) {
      if (!d || !Array.isArray(d.main)) continue;
      cache.push({
        id: `${newId()}_${added}`,
        name: d.name || '匯入的牌組',
        format: d.format || 'standard',
        main: d.main,
        contractCardId: d.contractCardId || null,
        updatedAt: Date.now(),
      });
      added++;
    }
    save(cache);
    return added;
  },
  addCard(deckId, cardId, delta = 1) {
    const d = this.get(deckId);
    if (!d) return;
    // 實際會改變張數才存編輯前版本（減到 0 以下/不存在的卡減量不算）
    const existing = d.main.find((e) => e.id === cardId);
    if ((existing && delta !== 0) || (!existing && delta > 0)) recordBeforeEdit(d);
    const entry = d.main.find((e) => e.id === cardId);
    if (entry) {
      entry.qty = Math.max(0, entry.qty + delta);
      if (entry.qty === 0) d.main = d.main.filter((e) => e.id !== cardId);
    } else if (delta > 0) {
      d.main.push({ id: cardId, qty: delta });
    }
    d.updatedAt = Date.now();
    save(cache);
  },

  // ---- 雲端同步（同步碼方案，傳輸見 deckSyncClient.js） ----
  /** 整包本機 collection（牌組 + 墓碑），上傳用。舊牌組沒有 updatedAt 時以 0 計。 */
  exportSyncPayload() {
    return {
      version: 1,
      decks: cache.map((d) => ({
        id: d.id,
        name: d.name,
        format: d.format,
        main: d.main.map((e) => ({ id: e.id, qty: e.qty })),
        contractCardId: d.contractCardId || null,
        updatedAt: d.updatedAt || 0,
      })),
      tombstones: [...tombstones],
    };
  },
  /**
   * 把雲端 collection 合併回本機（本機獨有保留、同 id 較新勝、墓碑刪除）。
   * 回傳 stats { added, updated, deleted, unchanged }。
   */
  mergeRemote(remote) {
    const clean = sanitizeCollection(remote);
    // 本機資料不做嚴格驗證（例如本機牌組超過雲端 200 副上限時，下載合併
    // 仍應能進行；只有上傳會被 server 以明確訊息拒絕）。
    const local = this.exportSyncPayload();
    const merged = mergeCollections(local, clean);
    cache = merged.decks;
    tombstones = merged.tombstones;
    save(cache);
    saveTombstones(tombstones);
    // 批次21：墓碑刪除/合併後不存在的牌組，歷史一併清掉不留孤兒
    pruneDeckHistories(cache.map((d) => d.id));
    return merged.stats;
  },

  // ---- 版本歷史（批次21，批次22 起隨同步碼 profile 備份） ----
  /** 某副牌組的版本列表（最新在前，含時間/張數摘要）。 */
  history(id) {
    return listDeckHistory(id);
  },
  /**
   * 回復某版（以 savedAt 指定）：先強制存一版現況（回復錯了還能
   * 回復回來），再套用舊版內容。回傳回復後的牌組，找不到回 null；
   * 內容與現況相同直接回現況、不存版。
   */
  restoreVersion(id, savedAt) {
    const d = this.get(id);
    if (!d) return null;
    const patch = deckVersionPatch(id, savedAt);
    if (!patch) return null;
    if (deckContentKey({ ...d, ...patch }) === deckContentKey(d)) return d;
    try {
      recordDeckVersionBeforeEdit(d, { reason: 'before-restore', force: true });
    } catch { /* 存不下仍允許回復 */ }
    Object.assign(d, patch);
    d.updatedAt = Date.now();
    save(cache);
    return d;
  },
};
