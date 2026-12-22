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

// ---- 圖鑑完成度獎勵與系列徽章（批次13）----
//
// 徽章即時推導（同 achievements.js 原則，不另存進度）：
// - 系列徽章：卡池收錄 >= 20 張的系列（與收集冊顯示門檻一致，避免
//   1-2 張的小系列洗版徽章），完成度達 50% / 80% / 100% 各一枚。
//   分母是「卡池收錄張數」不是官方全彈張數，UI 須如此標示。
// - 總收集里程碑：已擁有總數與完成系列數。
// 獎勵：徽章點數累積解鎖「稱號＋頭像框」（框色隨稱號等級），
// 稱號可自選已解鎖者，存 localStorage（bs_collection_title_v1）。

export const COLLECTION_TITLE_KEY = 'bs_collection_title_v1';
export const SERIES_BADGE_MIN_TOTAL = 20;
export const SERIES_BADGE_TIERS = [
  { rate: 0.5, label: '50%', icon: '🥉', points: 1 },
  { rate: 0.8, label: '80%', icon: '🥈', points: 2 },
  { rate: 1, label: '100%', icon: '🥇', points: 5 },
];
export const TOTAL_OWNED_MILESTONES = [50, 100, 250, 500, 1000, 2500, 5000];
export const COMPLETE_SET_MILESTONES = [1, 3, 5, 10, 25];
// 稱號等級：points 門檻、頭像框 class（style.css .bs-frame-*）。
export const COLLECTION_TITLES = [
  { id: 'newcomer', title: '圖鑑新人', icon: '🌱', minPoints: 0, frame: 'none' },
  { id: 'collector', title: '卡片收藏家', icon: '📚', minPoints: 5, frame: 'bronze' },
  { id: 'hunter', title: '系列獵人', icon: '🎯', minPoints: 20, frame: 'silver' },
  { id: 'master', title: '圖鑑大師', icon: '🏅', minPoints: 60, frame: 'gold' },
  { id: 'legend', title: '傳說收藏家', icon: '👑', minPoints: 150, frame: 'rainbow' },
];

/**
 * 計算全部圖鑑徽章（純函式）。回傳 {
 *   seriesBadges: [{id, code, name, tierRate, tierLabel, icon, points,
 *                   owned, total, rate, unlocked, remaining}],
 *   milestones: [{id, kind:'owned'|'completeSets', target, value, unlocked, ...}],
 *   points, unlockedCount, totalCount, titles: [{...COLLECTION_TITLES, unlocked}],
 *   currentTitle（最高已解鎖）, nextTitle, progress（collectionProgress 結果）
 * }
 */
export function computeCollectionBadges(cards, ownedIds, setsByCode = new Map()) {
  const progress = collectionProgress(cards, ownedIds, setsByCode);
  const seriesBadges = [];
  for (const set of progress.sets) {
    if (set.total < SERIES_BADGE_MIN_TOTAL) continue;
    for (const tier of SERIES_BADGE_TIERS) {
      const need = Math.ceil(set.total * tier.rate);
      seriesBadges.push({
        id: `series-${set.code}-${tier.label}`,
        code: set.code,
        name: set.name,
        tierRate: tier.rate,
        tierLabel: tier.label,
        icon: tier.icon,
        points: tier.points,
        owned: set.owned,
        total: set.total,
        rate: set.rate,
        unlocked: set.owned >= need,
        remaining: Math.max(0, need - set.owned),
      });
    }
  }
  const milestones = [
    ...TOTAL_OWNED_MILESTONES.map((target) => ({
      id: `owned-${target}`, kind: 'owned', icon: '🗃️', points: 2,
      label: `總收集 ${target} 張`, target, value: progress.ownedTotal,
      unlocked: progress.ownedTotal >= target,
      remaining: Math.max(0, target - progress.ownedTotal),
    })),
    ...COMPLETE_SET_MILESTONES.map((target) => ({
      id: `complete-sets-${target}`, kind: 'completeSets', icon: '🏆', points: 3,
      label: `完成 ${target} 個系列`, target, value: progress.completeSets,
      unlocked: progress.completeSets >= target,
      remaining: Math.max(0, target - progress.completeSets),
    })),
  ];
  const all = [...seriesBadges, ...milestones];
  const points = all.filter((b) => b.unlocked).reduce((sum, b) => sum + b.points, 0);
  const titles = COLLECTION_TITLES.map((t) => ({ ...t, unlocked: points >= t.minPoints }));
  const unlockedTitles = titles.filter((t) => t.unlocked);
  return {
    seriesBadges,
    milestones,
    points,
    unlockedCount: all.filter((b) => b.unlocked).length,
    totalCount: all.length,
    titles,
    currentTitle: unlockedTitles[unlockedTitles.length - 1] || titles[0],
    nextTitle: titles.find((t) => !t.unlocked) || null,
    progress,
  };
}

/** 讀取自選稱號 id（未選/無效回 null，UI 用最高已解鎖）。 */
export function loadSelectedTitleId(storage = defaultStorage()) {
  if (!storage) return null;
  try {
    const id = storage.getItem(COLLECTION_TITLE_KEY);
    return COLLECTION_TITLES.some((t) => t.id === id) ? id : null;
  } catch {
    return null;
  }
}

export function saveSelectedTitleId(id, storage = defaultStorage()) {
  if (!COLLECTION_TITLES.some((t) => t.id === id)) return false;
  if (storage) {
    try { storage.setItem(COLLECTION_TITLE_KEY, id); } catch { return false; }
  }
  return true;
}

/** 實際顯示的稱號：自選且已解鎖優先，否則最高已解鎖。 */
export function effectiveTitle(badges, selectedId) {
  const selected = badges?.titles?.find((t) => t.id === selectedId && t.unlocked);
  return selected || badges?.currentTitle || COLLECTION_TITLES[0];
}

function escBadgeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

/**
 * 圖鑑徽章面板 HTML（純字串，app.js 注入收集冊/成就區）。
 * 系列徽章只列已解鎖＋最接近的未解鎖（避免數百枚洗版），
 * 里程碑全列。稱號 select 只列已解鎖稱號。
 */
export function collectionBadgesHtml(badges, { selectedTitleId = null, nearLimit = 12 } = {}) {
  if (!badges) return '';
  const title = effectiveTitle(badges, selectedTitleId);
  const unlockedSeries = badges.seriesBadges.filter((b) => b.unlocked);
  const nearSeries = badges.seriesBadges
    .filter((b) => !b.unlocked && b.owned > 0)
    .sort((a, b) => a.remaining - b.remaining)
    .slice(0, nearLimit);
  const badgeChip = (b, text) => `<span class="bs-badge${b.unlocked ? ' bs-badge--unlocked' : ''}" title="${escBadgeHtml(text)}">${b.unlocked ? b.icon : '🔒'} ${escBadgeHtml(text)}</span>`;
  const titleOptions = badges.titles.filter((t) => t.unlocked)
    .map((t) => `<option value="${t.id}"${t.id === title.id ? ' selected' : ''}>${t.icon} ${escBadgeHtml(t.title)}</option>`)
    .join('');
  return `<div class="bs-badge-panel" data-bs-badge-panel>
    <h4>🎖️ 圖鑑徽章（已解鎖 ${badges.unlockedCount} / ${badges.totalCount}・${badges.points} 點）</h4>
    <div class="bs-title-row">
      <span class="bs-avatar-frame bs-frame-${title.frame}" aria-hidden="true">${title.icon}</span>
      <span>稱號 <strong>${escBadgeHtml(title.title)}</strong>${badges.nextTitle ? `（下一稱號「${escBadgeHtml(badges.nextTitle.title)}」還差 ${badges.nextTitle.minPoints - badges.points} 點）` : '（最高稱號）'}</span>
      <label>自選稱號 <select class="bs-title-select" aria-label="自選圖鑑稱號">${titleOptions}</select></label>
    </div>
    <p class="hint-small">系列徽章：卡池收錄 20 張以上系列，完成 50% 🥉 / 80% 🥈 / 100% 🥇（分母為卡池收錄張數，非官方全彈張數）。徽章點數解鎖稱號與頭像框。</p>
    <div class="bs-badge-grid">
      ${badges.milestones.map((b) => badgeChip(b, `${b.label}（${b.value}/${b.target}）`)).join('')}
    </div>
    ${unlockedSeries.length ? `<p class="hint-small">已解鎖系列徽章 ${unlockedSeries.length} 枚：</p>
    <div class="bs-badge-grid">${unlockedSeries.map((b) => badgeChip(b, `${b.code} ${b.tierLabel}`)).join('')}</div>` : ''}
    ${nearSeries.length ? `<p class="hint-small">最接近解鎖：</p>
    <div class="bs-badge-grid">${nearSeries.map((b) => badgeChip(b, `${b.code} ${b.tierLabel}（還差 ${b.remaining} 張）`)).join('')}</div>` : ''}
  </div>`;
}

/**
 * 把徽章面板注入收集冊（#collection-book）與成就區（.achievements-stats）。
 * cardsUI/statsUI 每次 render 會重寫 innerHTML 洗掉注入節點，
 * 故用 MutationObserver 在面板消失時補回（debounce＋已存在就跳過，
 * 避免觀察迴圈與重複計算全卡池）。
 */
export function initCollectionBadges({ db, setsByCode = new Map() } = {}) {
  if (typeof document === 'undefined' || !db) return null;
  let cacheKey = null;
  let cacheHtml = '';
  const renderHtml = () => {
    const owned = loadOwnedIds();
    const key = `${db.allCards().length}:${owned.size}:${[...owned].join(',').length}:${loadSelectedTitleId() || ''}`;
    // owned 內容變化但 size/長度相同時可能漏更新；收集冊本身重畫時
    // 面板會被洗掉觸發補回，這裡再以 owned 集合雜湊粗略區分。
    let hash = 0;
    for (const id of owned) for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0;
    const fullKey = `${key}:${hash}`;
    if (fullKey === cacheKey) return cacheHtml;
    cacheKey = fullKey;
    cacheHtml = collectionBadgesHtml(
      computeCollectionBadges(db.allCards(), owned, setsByCode),
      { selectedTitleId: loadSelectedTitleId() },
    );
    return cacheHtml;
  };
  const inject = () => {
    for (const host of [document.querySelector('#collection-book'), document.querySelector('.achievements-stats')]) {
      if (host && !host.querySelector('[data-bs-badge-panel]')) {
        const wrap = document.createElement('div');
        wrap.innerHTML = renderHtml();
        if (wrap.firstElementChild) host.appendChild(wrap.firstElementChild);
      }
    }
  };
  let timer = null;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(inject, 250);
  };
  const observer = new MutationObserver(schedule);
  observer.observe(document.body, { childList: true, subtree: true });
  document.addEventListener('change', (e) => {
    if (!e.target?.classList?.contains('bs-title-select')) return;
    saveSelectedTitleId(e.target.value);
    cacheKey = null;
    document.querySelectorAll('[data-bs-badge-panel]').forEach((el) => el.remove());
    inject();
  });
  schedule();
  return { inject, observer };
}
