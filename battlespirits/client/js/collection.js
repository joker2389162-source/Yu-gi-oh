// 稀有度篩選＋系列收集冊（批次12）。
//
// 資料現況（實查 cards.json）：rarity 99.97% 有值、set 100%（445 系列），
// 但完全沒有價格欄位——收藏「估值」做不了金額，改以稀有度加權的
// 「收藏分數」呈現並明標非市價。已擁有另開 owned 儲存（收藏星號有
// 1000 筆同步上限，不能重用）。收集冊分母是「卡池收錄張數」，
// 不是官方全彈張數，UI 文案須如此標示。

export const OWNED_KEY = 'bs_owned_cards_v1';

// 主流稀有度（88.5%）＋特殊類歸一組篩選。
export const RARITY_GROUPS = [
  { value: 'C', label: 'C' },
  { value: 'U', label: 'U' },
  { value: 'R', label: 'R' },
  { value: 'M', label: 'M' },
  { value: 'X', label: 'X' },
  { value: 'XX', label: 'XX' },
  { value: 'XV', label: 'XV' },
  { value: 'special', label: '特殊（CP/P/転醒/契約等）' },
  { value: 'unknown', label: '未標示' },
];
const MAIN_RARITIES = new Set(['C', 'U', 'R', 'M', 'X', 'XX', 'XV']);

// 全形英文字正規化、'-'/空歸未標示。
export function normalizeRarity(raw) {
  const s = String(raw ?? '').trim().replace(/[ＣＲＵＸＭ]/g, (ch) => ({ 'Ｃ': 'C', 'Ｒ': 'R', 'Ｕ': 'U', 'Ｘ': 'X', 'Ｍ': 'M' }[ch]));
  if (!s || s === '-') return 'unknown';
  return s;
}

export function rarityGroupOf(raw) {
  const r = normalizeRarity(raw);
  if (r === 'unknown') return 'unknown';
  return MAIN_RARITIES.has(r) ? r : 'special';
}

// 收藏分數權重（非市價，僅相對稀有程度）。
const RARITY_SCORE = { C: 1, U: 3, R: 8, M: 25, X: 60, XX: 120, XV: 200, special: 40, unknown: 1 };
export function collectionScore(cards, ownedIds) {
  let score = 0;
  for (const c of cards || []) {
    if (ownedIds?.has(c.id)) score += RARITY_SCORE[rarityGroupOf(c.rarity)] || 1;
  }
  return score;
}

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadOwnedIds(storage = defaultStorage()) {
  if (!storage) return new Set();
  try {
    const parsed = JSON.parse(storage.getItem(OWNED_KEY) || 'null');
    const ids = Array.isArray(parsed?.ids) ? parsed.ids.filter((x) => typeof x === 'string') : [];
    return new Set(ids);
  } catch {
    return new Set();
  }
}

export function toggleOwned(cardId, storage = defaultStorage()) {
  const owned = loadOwnedIds(storage);
  const nowOwned = !owned.has(cardId);
  if (nowOwned) owned.add(cardId); else owned.delete(cardId);
  if (storage) {
    try {
      storage.setItem(OWNED_KEY, JSON.stringify({ version: 1, ids: [...owned] }));
    } catch { /* 配額滿不影響瀏覽 */ }
  }
  return nowOwned;
}

// 系列進度：排除示範卡；回傳依系列總數降冪的清單與總覽。
export function collectionProgress(cards, ownedIds, setsByCode = new Map()) {
  const bySet = new Map();
  let total = 0;
  let ownedTotal = 0;
  for (const c of cards || []) {
    if (!c.set || c.set.startsWith('DEMO')) continue;
    total++;
    const owned = !!ownedIds?.has(c.id);
    if (owned) ownedTotal++;
    if (!bySet.has(c.set)) {
      bySet.set(c.set, { code: c.set, name: setsByCode.get(c.set)?.name || null, total: 0, owned: 0 });
    }
    const entry = bySet.get(c.set);
    entry.total++;
    if (owned) entry.owned++;
  }
  const sets = [...bySet.values()]
    .map((s) => ({ ...s, rate: s.total ? s.owned / s.total : 0, complete: s.owned === s.total && s.total > 0 }))
    .sort((a, b) => b.total - a.total || a.code.localeCompare(b.code));
  return {
    sets,
    total,
    ownedTotal,
    rate: total ? ownedTotal / total : 0,
    completeSets: sets.filter((s) => s.complete).length,
  };
}
