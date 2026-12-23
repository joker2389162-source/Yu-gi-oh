// 牌組編輯進階（批次17）：拖放排序的純邏輯、費用曲線即時計算、
// 自訂禁用清單與賽制合法性檢查。
//
// 關於「禁用卡檢查」據實說明：本專案 shared/data/banlist.json 是先前依
// 搜尋摘要整理、未經官方公告原文核對的資料（檔案內 source 欄位有註明），
// 不是官方即時禁限表。所以這裡不冒充官方清單：
// - 賽制合法性（輪替範圍＋banlist.json 禁限）沿用既有 db.isCardLegal /
//   db.maxCopiesFor 判定，UI 標示為「依本專案賽制資料」。
// - 另外提供玩家自訂禁用/限制清單（例如朋友間約定的 house rule），
//   存 localStorage，檢查結果與賽制合法性分開列示。
// 純函式與 storage 分離，方便 Node 測試。

export const CUSTOM_BANLIST_KEY = 'bs_custom_banlist_v1';
export const MAX_CUSTOM_BANLIST = 200;
const CARD_ID_RE = /^[^\s\u0000-\u001f]{1,32}$/;

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

// ---- 排序（拖放/上下移共用）----
/**
 * 把 main[from] 移到 to 位置（拖放放下時用）。回傳新陣列，不修改輸入；
 * 索引不合法回傳原陣列的複本。to 以「移除後」的陣列位置計，
 * 與 HTML5 drag 放到目標列上方的直覺一致（呼叫端算好目標索引）。
 */
export function moveDeckEntry(main, from, to) {
  const list = Array.isArray(main) ? main.map((e) => ({ ...e })) : [];
  if (!Number.isInteger(from) || !Number.isInteger(to)) return list;
  if (from < 0 || from >= list.length) return list;
  const target = Math.min(list.length - 1, Math.max(0, to));
  if (from === target) return list;
  const [entry] = list.splice(from, 1);
  list.splice(target, 0, entry);
  return list;
}

/** 依卡 id 上移/下移一格（觸控 fallback 按鈕用，delta 為 -1/+1）。 */
export function moveDeckEntryById(main, cardId, delta) {
  const list = Array.isArray(main) ? main : [];
  const from = list.findIndex((e) => e.id === cardId);
  if (from === -1) return list.map((e) => ({ ...e }));
  return moveDeckEntry(list, from, from + (delta < 0 ? -1 : 1));
}

// ---- 費用曲線 ----
export const CURVE_BUCKETS = ['0', '1', '2', '3', '4', '5', '6', '7', '8+'];

/**
 * 費用曲線即時計算：deck.main × getCard(id)（查不到的卡計 unknown，
 * 不進曲線，避免完整卡池未載入時曲線被假 0 費污染）。
 * 回傳 { buckets, counts, total, unknown, avgCost, lowCost, highCost, max }。
 */
export function computeCostCurve(deck, getCard) {
  const counts = Object.fromEntries(CURVE_BUCKETS.map((b) => [b, 0]));
  let total = 0;
  let unknown = 0;
  let costSum = 0;
  let lowCost = 0;
  let highCost = 0;
  for (const entry of deck?.main || []) {
    const qty = Math.max(0, Math.floor(entry?.qty) || 0);
    if (!qty) continue;
    let card = null;
    try { card = typeof getCard === 'function' ? getCard(entry.id) : null; } catch { card = null; }
    if (!card || !Number.isFinite(card.cost)) { unknown += qty; continue; }
    const cost = Math.max(0, Math.floor(card.cost));
    counts[cost >= 8 ? '8+' : String(cost)] += qty;
    total += qty;
    costSum += cost * qty;
    if (cost <= 3) lowCost += qty;
    if (cost >= 6) highCost += qty;
  }
  return {
    buckets: CURVE_BUCKETS,
    counts,
    total,
    unknown,
    avgCost: total ? costSum / total : 0,
    lowCost,
    highCost,
    max: Math.max(1, ...Object.values(counts)),
  };
}

// ---- 自訂禁用/限制清單 ----
/**
 * 清理自訂清單：接受 [{cardId, limit}] 或 { [cardId]: limit }。
 * limit 0＝禁用、1/2＝限制張數（上限 3，超過視為無限制直接丟棄該筆）。
 */
export function sanitizeCustomBanlist(raw) {
  const entries = [];
  const push = (cardId, limit) => {
    if (typeof cardId !== 'string' || !CARD_ID_RE.test(cardId.trim())) return;
    const n = Number(limit);
    if (!Number.isFinite(n) || n < 0 || n >= 3) return;
    entries.push({ cardId: cardId.trim(), limit: Math.floor(n) });
  };
  if (Array.isArray(raw)) {
    for (const e of raw) if (e && typeof e === 'object') push(e.cardId ?? e.id, e.limit);
  } else if (raw && typeof raw === 'object') {
    for (const [cardId, limit] of Object.entries(raw)) push(cardId, limit);
  }
  const byId = new Map();
  for (const e of entries) byId.set(e.cardId, e); // 同卡重複：後寫勝
  return [...byId.values()].slice(0, MAX_CUSTOM_BANLIST);
}

/**
 * 解析使用者輸入的自訂清單文字：一行一張，格式「卡號 上限」，
 * 上限可省略（＝0 禁用），也接受「卡號:1」「卡號,1」；# 開頭是註解。
 * 回傳 { entries, errors:[{line, text, reason}] }，壞行不擋好行。
 */
export function parseCustomBanlist(text) {
  const entries = [];
  const errors = [];
  const lines = String(text ?? '').split(/\r?\n/);
  lines.forEach((rawLine, i) => {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) return;
    const m = line.match(/^([^\s:,]+)(?:[\s:,]+(\d+))?$/);
    if (!m) {
      errors.push({ line: i + 1, text: rawLine.trim(), reason: '格式應為「卡號 上限」，例如 BS01-001 0' });
      return;
    }
    const [, cardId, limitText] = m;
    if (!CARD_ID_RE.test(cardId)) {
      errors.push({ line: i + 1, text: rawLine.trim(), reason: '卡號格式不正確' });
      return;
    }
    const limit = limitText === undefined ? 0 : Number(limitText);
    if (limit >= 3) {
      errors.push({ line: i + 1, text: rawLine.trim(), reason: '上限 3 等同無限制，不需列入清單' });
      return;
    }
    entries.push({ cardId, limit });
  });
  return { entries: sanitizeCustomBanlist(entries), errors };
}

export function formatCustomBanlist(entries) {
  return sanitizeCustomBanlist(entries)
    .map((e) => `${e.cardId} ${e.limit}`)
    .join('\n');
}

export function loadCustomBanlist(storage = defaultStorage()) {
  if (!storage) return [];
  try {
    const parsed = JSON.parse(storage.getItem(CUSTOM_BANLIST_KEY) || 'null');
    return sanitizeCustomBanlist(parsed?.entries ?? parsed);
  } catch {
    return [];
  }
}

export function saveCustomBanlist(entries, storage = defaultStorage(), now = Date.now()) {
  const clean = sanitizeCustomBanlist(entries);
  if (storage) {
    try {
      storage.setItem(CUSTOM_BANLIST_KEY, JSON.stringify({ entries: clean, updatedAt: now }));
    } catch { /* 配額滿：清單只在本次有效 */ }
  }
  return clean;
}

// ---- 合法性檢查（賽制資料＋同名上限＋自訂清單，分開列示）----
/**
 * 檢查一副牌組：
 * - formatViolations：db.isCardLegal 判定不合法的卡（輪替外/專案禁限表
 *   禁止），或查不到的卡（unknown，完整卡池未載入時不誤判為不合法）。
 * - copyViolations：同名合計超過上限（db.maxCopiesFor，含專案禁限表
 *   限制 1 張；無 db 時預設 3）。注意「可放任意張數」效果卡的豁免由
 *   validateDeck（format.js）判定，這裡不重複實作效果解析，UI 會同時
 *   顯示 validateDeck 結果為準。
 * - customViolations：超過自訂清單上限的卡（玩家 house rule，非官方）。
 * 參數 getCard/isCardLegal/maxCopiesFor 皆可注入方便測試；deck.format
 * 決定賽制。回傳 { ok, total, unknownIds, formatViolations,
 * copyViolations, customViolations }，每筆 { cardId, qty, limit?, reason }。
 */
export function checkDeckLegality(deck, {
  getCard = null, isCardLegal = null, maxCopiesFor = null, customBanlist = [],
} = {}) {
  const format = deck?.format || 'standard';
  const qtyById = new Map();
  for (const entry of deck?.main || []) {
    const qty = Math.max(0, Math.floor(entry?.qty) || 0);
    if (!qty || typeof entry?.id !== 'string') continue;
    qtyById.set(entry.id, (qtyById.get(entry.id) || 0) + qty);
  }
  const custom = new Map(sanitizeCustomBanlist(customBanlist).map((e) => [e.cardId, e.limit]));
  const unknownIds = [];
  const formatViolations = [];
  const copyViolations = [];
  const customViolations = [];
  let total = 0;
  for (const [cardId, qty] of qtyById) {
    total += qty;
    let card = null;
    try { card = getCard ? getCard(cardId) : null; } catch { card = null; }
    if (getCard && !card) {
      unknownIds.push(cardId);
    } else if (isCardLegal) {
      let legal = true;
      try { legal = isCardLegal(cardId, format); } catch { legal = false; }
      if (!legal) {
        formatViolations.push({
          cardId, qty,
          reason: `在「${format}」賽制不合法（輪替範圍外或專案禁限表禁止）`,
        });
      }
    }
    let maxCopies = 3;
    if (maxCopiesFor) {
      try {
        const v = maxCopiesFor(cardId, format);
        if (Number.isFinite(v) && v >= 0) maxCopies = v;
      } catch { /* 查不到就用預設 3 */ }
    }
    if (qty > maxCopies) {
      copyViolations.push({
        cardId, qty, limit: maxCopies,
        reason: `同名 ${qty} 張超過上限 ${maxCopies} 張`,
      });
    }
    if (custom.has(cardId) && qty > custom.get(cardId)) {
      customViolations.push({
        cardId, qty, limit: custom.get(cardId),
        reason: custom.get(cardId) === 0
          ? '自訂清單禁用（house rule，非官方禁限表）'
          : `自訂清單限制 ${custom.get(cardId)} 張（house rule，非官方禁限表）`,
      });
    }
  }
  return {
    ok: !formatViolations.length && !copyViolations.length && !customViolations.length,
    total,
    unknownIds,
    formatViolations,
    copyViolations,
    customViolations,
  };
}
