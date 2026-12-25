import { renderCardCard, observeLazyCardArt, isDemoCard } from './cardView.js';
import { computePoolStatus, poolStatusHtml } from './poolStatus.js';
export { isDemoCard };
// 批次76 安全修正：已選條件標籤（filterTagList）的 query/effectQuery
// 標籤文字直接內嵌使用者輸入的搜尋字串，插入 innerHTML 前須跳脫，
// 否則搜尋框打入含 HTML 的文字會被當成標籤列的真實 DOM 執行。
const escHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
// 示範卡預設不顯示：選了示範系列或勾選顯示示範卡才出現，避免使用者先看到無官方卡圖的佔位卡。
export function demoCardVisible(card, { showDemo = false, setFilter = 'all' } = {}) {
  if (!isDemoCard(card)) return true;
  return showDemo || String(setFilter).startsWith('DEMO');
}
// ---- 批次50：卡表大量瀏覽分頁（純邏輯）----
// 每批只畫 PAGE 張；「顯示更多」增量追加而非整批重畫（舊版 shownCount
// 越大重畫越慢，捲到第 10 批要重建 600 個 DOM＋重綁事件）。
export const CARD_PAGE_SIZE = 60;
export function cardPageWindow(total, shownCount, pageSize = CARD_PAGE_SIZE) {
  const totalN = Math.max(0, total | 0);
  const shown = Math.min(totalN, Math.max(0, shownCount | 0));
  return {
    shown, remaining: totalN - shown,
    nextShown: Math.min(totalN, shown + pageSize),
    hasMore: shown < totalN,
  };
}
import { loadFavoriteCardIdSet, toggleFavoriteCard, loadNickname } from './profileCore.js'; // 批次41 首屏輕量
import { RARITY_GROUPS, rarityGroupOf, loadOwnedIds, toggleOwned, collectionProgress, collectionScore, TOTAL_OWNED_MILESTONES, COMPLETE_SET_MILESTONES } from './collection.js';
import { collectionGuide, closestIncompleteSet } from './batch58Ux.js'; // 批次58 收藏冊引導
import { collectionMilestoneGuide } from './batch68Ux.js'; // 批次68 收藏里程碑引導
import { multiFilterMatch, filterTagList, FILTER_TYPE_LABELS, FILTER_COLOR_LABELS } from './batch73Ux.js'; // 批次76 多維度多選/已選標籤
import {
  collectStarterArtPack, loadOfflineArtPackState, startOfflineArtPackDownload,
} from './cardArtPreload.js';

// ---- 批次18：效果關鍵字搜尋＋費用/BP 範圍（純邏輯，可 Node 測試）----
// 常用效果關鍵字快捷 chip：label 是繁中顯示名，aliases 同時比對中文效果文
// （textZh）與日文原文（text），例如「破壞」也命中日文「破壊」。
export const EFFECT_KEYWORD_CHIPS = [
  { label: '破壞', aliases: ['破壞', '破壊'] },
  { label: '抽牌', aliases: ['抽', 'ドロー'] },
  { label: '煌臨', aliases: ['煌臨'] },
  { label: '回復', aliases: ['回復'] },
  { label: '疲勞', aliases: ['疲勞', '疲労'] },
  { label: '封印', aliases: ['封印'] },
  { label: '爆發', aliases: ['爆發', 'バースト'] },
  { label: '轉醒', aliases: ['轉醒', '転醒'] },
  // 批次77：效果關鍵字多選擴充（時機/資源類常用詞，中日別名同查）。
  { label: '召喚時', aliases: ['召喚時', '召喚時'] },
  { label: '攻擊時', aliases: ['攻擊時', 'アタック時'] },
  { label: '破壞時', aliases: ['破壞時', '破壊時'] },
  { label: '手牌', aliases: ['手牌', '手札'] },
  { label: '核心', aliases: ['核心', 'コア'] },
  { label: '生命', aliases: ['生命', 'ライフ'] },
];

// 滑桿上限同時代表「以上不限」：費用拉到 12＝12 費用以上全收（含 13–30 費
// 的少數卡），BP 拉到 15000＝15000 以上全收，避免滑桿刻度被極端值拉爆。
export const COST_SLIDER_MAX = 12;
export const BP_SLIDER_MAX = 15000;
export const BP_SLIDER_STEP = 1000;

// 把 min/max 夾進 [absMin, absMax] 並保證 min<=max（非數字退回邊界）。
export function clampRangePair(min, max, absMin, absMax) {
  const lo = Number.isFinite(Number(min)) ? Math.min(absMax, Math.max(absMin, Number(min))) : absMin;
  const hi = Number.isFinite(Number(max)) ? Math.min(absMax, Math.max(absMin, Number(max))) : absMax;
  return lo <= hi ? [lo, hi] : [hi, lo];
}

// 效果文（中＋日）小寫串接並快取在卡物件上；中文效果文背景覆寫載入後
// textZh 會變，用來源字串比對失效重建（與搜尋 haystack 同慣例）。
export function cardEffectText(card) {
  if (!card._effectText || card._effectTextZhSrc !== (card.textZh || '')) {
    card._effectTextZhSrc = card.textZh || '';
    card._effectText = `${card.textZh || ''} ${card.text || ''}`.toLowerCase();
  }
  return card._effectText;
}

// terms：自由輸入關鍵字（全部都要命中，AND）；chips：已選 chip label
// （批次77 起 chipMode 可切換：'and' 全部命中（預設）/'or' 任一命中；
// 同一 chip 的中日別名永遠 OR）。兩者都只查效果文，不查卡名。
export function cardMatchesEffect(card, { terms = [], chips = [], chipMode = 'and' } = {}) {
  if (!terms.length && !chips.length) return true;
  const text = cardEffectText(card);
  if (!terms.every((t) => text.includes(String(t).toLowerCase()))) return false;
  if (!chips.length) return true;
  const hit = (label) => {
    const chip = EFFECT_KEYWORD_CHIPS.find((c) => c.label === label);
    const aliases = chip ? chip.aliases : [label];
    return aliases.some((a) => text.includes(a.toLowerCase()));
  };
  return chipMode === 'or' ? chips.some(hit) : chips.every(hit);
}

// 費用/BP 範圍：BP 篩選有啟動（下限>0 或上限<15000）時，無 BP 的卡
// （多數 Magic/Nexus）不列入；未啟動時不因 BP 排除任何卡。
export function cardMatchesRanges(card, { costMin = 0, costMax = COST_SLIDER_MAX, bpMin = 0, bpMax = BP_SLIDER_MAX } = {}) {
  const cost = card.cost ?? 0;
  if (cost < costMin) return false;
  if (costMax < COST_SLIDER_MAX && cost > costMax) return false;
  if (bpMin > 0 || bpMax < BP_SLIDER_MAX) {
    if (card.bp == null) return false;
    if (card.bp < bpMin) return false;
    if (bpMax < BP_SLIDER_MAX && card.bp > bpMax) return false;
  }
  return true;
}

export function advancedFilterActive({ terms = [], chips = [], costMin = 0, costMax = COST_SLIDER_MAX, bpMin = 0, bpMax = BP_SLIDER_MAX } = {}) {
  return terms.length > 0 || chips.length > 0
    || costMin > 0 || costMax < COST_SLIDER_MAX
    || bpMin > 0 || bpMax < BP_SLIDER_MAX;
}

export function initCardsTab({ db, setsData, startersData, getEditingDeckId, deckStore, refreshDeckUI }) {
  const root = document.getElementById('tab-cards');

  // 卡包／系列下拉選單：從目前卡池實際出現過的 set 代碼收集（不是列出sets.json裡全部
  // 定義過的系列，避免出現選了卻一張卡都沒有的空選項），依代碼排序；有對應的系列名稱
  // 就一起顯示，方便辨認。
  const setsByCode = new Map((setsData?.sets || []).map((s) => [s.code, s]));
  // 系列選單依目前卡池實際出現的 set 代碼收集；完整卡池背景載入完成後 refreshPool 重建。
  function setOptionsHtml() {
    const setCodesInPool = [...new Set(db.allCards().map((c) => c.set).filter(Boolean))].sort((a, b) =>
      (a.startsWith('DEMO') - b.startsWith('DEMO')) || a.localeCompare(b, 'ja')
    );
    return setCodesInPool
      .map((code) => {
        const setInfo = setsByCode.get(code);
        const label = setInfo ? `${code}｜${setInfo.name}` : code;
        return `<option value="${code}">${label}</option>`;
      })
      .join('');
  }

  root.innerHTML = `
    <div class="toolbar">
      <input id="card-search" type="search" placeholder="搜尋卡名/卡號/系統/效果（空格分隔多關鍵字）" />
      <select id="card-set-filter">
        <option value="all">全部卡包／系列</option>
        ${setOptionsHtml()}
      </select>
      <select id="card-sort">
        <option value="set">排序：卡包</option>
        <option value="cost">排序：費用低→高</option>
        <option value="bp">排序：BP高→低</option>
        <option value="name">排序：卡名</option>
      </select>
      <select id="card-owned-filter">
        <option value="all">全部（擁有狀態）</option>
        <option value="owned">✅ 已擁有</option>
        <option value="missing">⬜ 缺卡</option>
      </select>
      <label class="chk"><input type="checkbox" id="card-collab-filter" /> 只看合作卡</label>
      <label class="chk"><input type="checkbox" id="card-favorite-filter" /> ⭐ 只看收藏</label>
      <label class="chk"><input type="checkbox" id="card-demo-filter" /> 顯示示範卡（無官方卡圖）</label>
      <label class="chk"><input type="checkbox" id="card-awoken-filter" /> 顯示轉醒背面卡（僅供查閱，不能直接加入卡組）</label>
    </div>
    <!-- 批次76：多維度多選（維度內 OR、維度間 AND/OR 可切換）＋
         已選條件標籤可移除＋即時結果數。 -->
    <div class="filter-dims" aria-label="多維度篩選">
      <div class="filter-dim"><span class="filter-dim-name">種類</span>
        <span class="filter-chips" id="card-type-filter" role="group" aria-label="種類多選">
          ${Object.entries(FILTER_TYPE_LABELS).map(([v, l]) => `<button type="button" class="filter-chip" data-filter-dim="type" data-filter-value="${v}" aria-pressed="false">${l}</button>`).join('')}
        </span></div>
      <div class="filter-dim"><span class="filter-dim-name">顏色</span>
        <span class="filter-chips" id="card-color-filter" role="group" aria-label="顏色多選">
          ${Object.entries(FILTER_COLOR_LABELS).map(([v, l]) => `<button type="button" class="filter-chip filter-chip--${v}" data-filter-dim="color" data-filter-value="${v}" aria-pressed="false">${l}</button>`).join('')}
        </span></div>
      <div class="filter-dim"><span class="filter-dim-name">稀有度</span>
        <span class="filter-chips" id="card-rarity-filter" role="group" aria-label="稀有度多選">
          ${RARITY_GROUPS.map((g) => `<button type="button" class="filter-chip" data-filter-dim="rarity" data-filter-value="${g.value}" aria-pressed="false">${g.label}</button>`).join('')}
        </span></div>
      <label class="filter-mode">維度間
        <select id="card-filter-mode" aria-label="維度間判定方式">
          <option value="and">全部符合（AND）</option>
          <option value="or">任一符合（OR）</option>
        </select>
      </label>
      <span class="filter-result-count" id="filter-result-count" role="status" aria-live="polite"></span>
    </div>
    <div class="filter-tags" id="filter-tags" aria-label="已選篩選條件"></div>
    <div class="adv-filter" aria-label="進階篩選：效果關鍵字、費用與 BP 範圍">
      <div class="adv-filter-row">
        <input id="card-effect-search" type="search" placeholder="效果關鍵字（只查效果文，空格分隔，例：破壞 抽牌）" aria-label="效果關鍵字搜尋" />
        <div class="effect-chips" role="group" aria-label="常用效果關鍵字（可多選）">
          ${EFFECT_KEYWORD_CHIPS.map((c) => `<button type="button" class="effect-chip" data-effect-chip="${c.label}" aria-pressed="false">${c.label}</button>`).join('')}
        </div>
        <label class="filter-mode">關鍵字間
          <select id="card-effect-chip-mode" aria-label="效果關鍵字多選判定方式">
            <option value="and">全部符合（AND）</option>
            <option value="or">任一符合（OR）</option>
          </select>
        </label>
        <span class="effect-chip-count" id="effect-chip-count" role="status" aria-live="polite"></span>
      </div>
      <div class="adv-filter-row adv-range-row">
        <span class="adv-range-name">費用</span>
        <label>下限 <input id="card-cost-min" type="range" min="0" max="${COST_SLIDER_MAX}" step="1" value="0" aria-label="費用下限" /><input id="card-cost-min-num" type="number" min="0" max="${COST_SLIDER_MAX}" step="1" value="0" aria-label="費用下限數字" /></label>
        <label>上限 <input id="card-cost-max" type="range" min="0" max="${COST_SLIDER_MAX}" step="1" value="${COST_SLIDER_MAX}" aria-label="費用上限" /><input id="card-cost-max-num" type="number" min="0" max="${COST_SLIDER_MAX}" step="1" value="${COST_SLIDER_MAX}" aria-label="費用上限數字（12＝12以上不限）" /></label>
      </div>
      <div class="adv-filter-row adv-range-row">
        <span class="adv-range-name">BP</span>
        <label>下限 <input id="card-bp-min" type="range" min="0" max="${BP_SLIDER_MAX}" step="${BP_SLIDER_STEP}" value="0" aria-label="BP 下限" /><output id="card-bp-min-val">0</output></label>
        <label>上限 <input id="card-bp-max" type="range" min="0" max="${BP_SLIDER_MAX}" step="${BP_SLIDER_STEP}" value="${BP_SLIDER_MAX}" aria-label="BP 上限" /><output id="card-bp-max-val">${BP_SLIDER_MAX}+</output></label>
        <button type="button" id="card-adv-clear" disabled>清除進階篩選</button>
      </div>
      <p class="hint-small adv-filter-note">效果關鍵字與上方搜尋、種類／顏色／稀有度等篩選同時生效（疊加）。BP 範圍啟動後，無 BP 的卡（多數 Magic／Nexus）不會列出；上限拉到最右代表「以上不限」。</p>
    </div>
    <div class="offline-art-pack" id="offline-art-pack"></div>
    <p class="hint" id="card-count-hint" role="status" aria-live="polite">點卡快速加入目前編輯的卡組，長按（或右鍵）放大看效果，點卡片右上角 ☆ 收藏愛用卡（隨同步碼備份）。要加入卡組請先到「卡組編輯」分頁建立/選擇一副卡組。</p>
    <div id="card-grid" class="bs-card-grid"></div>
    <div id="card-load-more-wrap" style="text-align:center;margin:16px 0;"></div>
    <div id="pool-status" class="collection-book"></div>
    <div id="collection-book" class="collection-book"></div>
  `;

  const grid = root.querySelector('#card-grid');
  const countHint = root.querySelector('#card-count-hint');
  const loadMoreWrap = root.querySelector('#card-load-more-wrap');
  const searchEl = root.querySelector('#card-search');
  const setEl = root.querySelector('#card-set-filter');
  const collabEl = root.querySelector('#card-collab-filter');
  const favoriteEl = root.querySelector('#card-favorite-filter');
  const effectSearchEl = root.querySelector('#card-effect-search');
  const chipEls = [...root.querySelectorAll('[data-effect-chip]')];
  const costMinEl = root.querySelector('#card-cost-min');
  const costMaxEl = root.querySelector('#card-cost-max');
  const bpMinEl = root.querySelector('#card-bp-min');
  const bpMaxEl = root.querySelector('#card-bp-max');
  const advClearEl = root.querySelector('#card-adv-clear');
  const selectedChips = new Set();
  const chipModeEl = root.querySelector('#card-effect-chip-mode');
  const chipCountEl = root.querySelector('#effect-chip-count');
  const sortEl = root.querySelector('#card-sort');
  const awokenEl = root.querySelector('#card-awoken-filter');
  const demoEl = root.querySelector('#card-demo-filter');
  const filterModeEl = root.querySelector('#card-filter-mode');
  const filterTagsEl = root.querySelector('#filter-tags');
  const filterResultEl = root.querySelector('#filter-result-count');
  const dimChipEls = [...root.querySelectorAll('[data-filter-dim]')];
  const selectedDims = { type: new Set(), color: new Set(), rarity: new Set() };
  const ownedEl = root.querySelector('#card-owned-filter');
  const collectionEl = root.querySelector('#collection-book');
  const poolStatusEl = root.querySelector('#pool-status');

  // 卡池已成長到上萬張，一次把符合條件的卡全部畫成DOM節點＋外部卡圖請求會非常卡，
  // 所以改成每次只畫一批（PAGE_SIZE），捲到底再用「顯示更多」按鈕載入下一批。
  // 快速加入回饋：短暫浮動提示「已加入 ×N」，不用跳 alert 打斷連續點卡組牌。
  let toastEl = null;
  let toastTimer = null;
  function showAddToast(text) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'add-card-toast';
      toastEl.setAttribute('role', 'status');
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = text;
    toastEl.classList.add('add-card-toast--show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('add-card-toast--show'), 1400);
  }

  const PAGE_SIZE = CARD_PAGE_SIZE;
  let shownCount = PAGE_SIZE;
  let debounceTimer = null;
  // 卡圖懶載（批次8）：格子圖片先放 data-src，IntersectionObserver
  // 接近可視範圍（提前 400px）才真的載入；重繪前先斷開舊觀察。
  let disconnectLazyArt = null;
  let lazyDisconnects = []; // 批次50：增量追加時舊批次觀察器不能斷（未載卡圖會永遠不載）
  let cachedList = null; // 批次50：上次篩選結果，增量追加不重篩全卡池
  let poolCollectionKey = null; // 批次50：poolStatus/收集冊快取鍵（卡池數＋已擁有集合）
  let loadMoreObserver = null;

  function renderNow(appendFrom = null) { // 批次50：appendFrom!=null＝增量追加下一批
    const q = searchEl.value.trim().toLowerCase();
    const setFilter = setEl.value;
    const collabOnly = collabEl.checked;
    const favoriteOnly = favoriteEl.checked;
    const favoriteIds = loadFavoriteCardIdSet(); // 每次重繪重讀（同步還原後即時反映）
    const ownedIds = loadOwnedIds();
    const ownedFilter = ownedEl.value;
    const showAwoken = awokenEl.checked;
    const editingId = getEditingDeckId();
    const appending = appendFrom !== null && cachedList !== null;

    const terms = q.split(/\s+/).filter(Boolean);
    const effectTerms = effectSearchEl.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const [costMin, costMax] = clampRangePair(costMinEl.value, costMaxEl.value, 0, COST_SLIDER_MAX);
    const [bpMin, bpMax] = clampRangePair(bpMinEl.value, bpMaxEl.value, 0, BP_SLIDER_MAX);
    const advState = { terms: effectTerms, chips: [...selectedChips], chipMode: chipModeEl?.value || 'and', costMin, costMax, bpMin, bpMax };
    if (chipCountEl) chipCountEl.textContent = selectedChips.size
      ? `已選 ${selectedChips.size} 個關鍵字（${advState.chipMode === 'or' ? '任一符合' : '全部符合'}）` : '';
    advClearEl.disabled = !advancedFilterActive(advState);
    const list = appending ? cachedList : db.allCards().filter((c) => {
      if (!showAwoken && c.awokenForm) return false;
      if (!demoCardVisible(c, { showDemo: demoEl?.checked, setFilter })) return false;
      if (!multiFilterMatch(c, {
        types: [...selectedDims.type], colors: [...selectedDims.color],
        rarities: [...selectedDims.rarity], mode: filterModeEl.value,
      }, rarityGroupOf)) return false;
      if (setFilter !== 'all' && c.set !== setFilter) return false;
      if (collabOnly && !c.collab) return false;
      if (favoriteOnly && !favoriteIds.has(c.id)) return false;
      if (ownedFilter === 'owned' && !ownedIds.has(c.id)) return false;
      if (ownedFilter === 'missing' && ownedIds.has(c.id)) return false;
      if (!cardMatchesRanges(c, advState)) return false;
      if (!cardMatchesEffect(c, advState)) return false;
      if (terms.length) {
        // haystack 每張卡只建一次並快取（全卡池每次搜尋重建約 40ms 桌面、手機更久）
        // 中文名覆寫背景載入後 haystack 要重建，中文名才搜得到（日文原名保留）。
        if (!c._haystack || c._haystackNameZh !== (c.nameZh || '')) {
          c._haystackNameZh = c.nameZh || '';
          c._haystack = [
            c.id, c.name, c.nameZh || '', c.set, c.rarity,
            ...(c.family || []),
            c.textZh || '', c.text || '',
          ].join(' ').toLowerCase();
        }
        if (!terms.every((t) => c._haystack.includes(t))) return false;
      }
      return true;
    });
    const sortBy = sortEl.value;
    if (!appending) { if (sortBy === 'cost') list.sort((a, b) => (a.cost ?? 0) - (b.cost ?? 0) || a.id.localeCompare(b.id));
    else if (sortBy === 'bp') list.sort((a, b) => (b.bp ?? 0) - (a.bp ?? 0) || a.id.localeCompare(b.id));
    else if (sortBy === 'name') list.sort((a, b) => (a.nameZh || a.name).localeCompare(b.nameZh || b.name, 'zh-Hant'));
    else list.sort((a, b) => (isDemoCard(a) - isDemoCard(b)) || a.id.localeCompare(b.id)); }
    cachedList = list;
    // 批次76：即時結果數＋已選條件標籤（點 × 移除單一條件）。
    if (filterResultEl) filterResultEl.textContent = `符合 ${list.length} 張`;
    if (filterTagsEl && !appending) {
      const tags = filterTagList({
        query: searchEl.value, types: [...selectedDims.type],
        colors: [...selectedDims.color], rarities: [...selectedDims.rarity],
        set: setFilter, owned: ownedFilter, collab: collabOnly,
        favorite: favoriteOnly, demo: demoEl?.checked, awoken: showAwoken,
        effectQuery: effectSearchEl.value, effectChips: [...selectedChips], effectChipMode: chipModeEl?.value || 'and',
        costMin, costMax, bpMin, bpMax, mode: filterModeEl.value,
      });
      filterTagsEl.innerHTML = tags.length
        ? `<span class="filter-tags-label">已選條件：</span>${tags.map((t) => `<button type="button" class="filter-tag" data-remove-tag="${escHtml(t.id)}" title="移除這個條件">${escHtml(t.label)} ✕</button>`).join('')}<button type="button" class="filter-tag filter-tag--clear" data-remove-tag="__all">清除全部</button>`
        : '';
    }

    const visible = appending ? list.slice(appendFrom, shownCount) : list.slice(0, shownCount);
    countHint.textContent =
      `符合條件共 ${list.length} 張，目前顯示 ${Math.min(shownCount, list.length)} 張。` +
      (editingId
        ? '點卡快速加入卡組，長按（或右鍵）放大看效果。'
        : '要加入卡組請先到「卡組編輯」分頁建立/選擇一副卡組（點卡可先放大看效果）。') +
      (db.isComplete() ? '' : '（完整卡池背景載入中，目前僅標準賽卡包）');

    if (!appending) {
      lazyDisconnects.forEach((d) => d?.()); lazyDisconnects = [];
      disconnectLazyArt?.(); disconnectLazyArt = null;
      grid.innerHTML = '';
    }
    // 批次50：牌組數量查表一次建好（舊版每張卡 find 一次牌組清單）。
    const deckOnce = editingId ? deckStore.get(editingId) : null;
    const deckQty = new Map((deckOnce?.main || []).map((e) => [e.id, e.qty]));
    for (const card of visible) {
      const deck = deckOnce;
      const entry = deckQty.has(card.id) ? { qty: deckQty.get(card.id) } : null;
      const el = renderCardCard(card, {
        quickAdd: !!editingId, // 點卡快速加入；長按/右鍵放大（cardView 處理）
        showQty: entry ? entry.qty : editingId ? 0 : null,
        isContractSelected: deck ? deck.contractCardId === card.id : false,
        onAdd: editingId
          ? () => {
              deckStore.addCard(editingId, card.id, 1);
              const deckNow = deckStore.get(editingId);
              const qty = deckNow?.main.find((e) => e.id === card.id)?.qty || 1;
              const total = (deckNow?.main || []).reduce((n, e) => n + e.qty, 0);
              showAddToast(`＋ 已加入「${card.nameZh || card.name}」×${qty}（牌組 ${total}/40 張，費用曲線已更新）`);
              const scrollY = window.scrollY;
              renderNow();
              window.scrollTo(0, scrollY);
              refreshDeckUI(); // 牌組分析/費用曲線即時更新
            }
          : () => alert('請先到「卡組編輯」分頁建立或選擇一副要編輯的卡組。'),
        onAddContract: editingId
          ? () => {
              // 契約卡本身就是主卡組40張的一部分：如果還沒加進卡組，先加1張，
              // 再把它指定為「開局公開加入手牌」的那一張。
              const deck = deckStore.get(editingId);
              if (!deck.main.some((e) => e.id === card.id)) {
                deckStore.addCard(editingId, card.id, 1);
              }
              deckStore.update(editingId, { contractCardId: card.id });
              renderNow();
              refreshDeckUI();
            }
          : () => alert('請先到「卡組編輯」分頁建立或選擇一副要編輯的卡組。'),
      });
      // 收藏星號（批次9）：疊在卡圖右上角（數量徽章下方），不擋加入按鈕/長按放大；
      // 取消收藏時若正「只看收藏」就重繪讓卡片即時消失。
      const starred = favoriteIds.has(card.id);
      el.style.position = 'relative';
      const starBtn = document.createElement('button');
      starBtn.type = 'button';
      starBtn.className = 'card-favorite-btn';
      starBtn.textContent = starred ? '★' : '☆';
      starBtn.title = starred ? '取消收藏' : '收藏這張卡';
      starBtn.setAttribute('aria-label', `${starred ? '取消收藏' : '收藏'} ${card.nameZh || card.name}`);
      starBtn.setAttribute('aria-pressed', String(starred));
      starBtn.style.cssText = 'position:absolute;right:6px;top:38px;z-index:2;width:34px;height:34px;'
        + 'border-radius:999px;border:1px solid rgba(255,255,255,.35);cursor:pointer;font-size:18px;line-height:1;'
        + (starred
          ? 'background:rgba(245,197,66,.92);color:#221a05;'
          : 'background:rgba(16,18,22,.72);color:#f5c542;');
      starBtn.onclick = (ev) => {
        ev.stopPropagation();
        const nowStarred = toggleFavoriteCard(card.id);
        showAddToast(nowStarred ? `★ 已收藏「${card.nameZh || card.name}」` : `☆ 已取消收藏「${card.nameZh || card.name}」`);
        if (favoriteOnly && !nowStarred) {
          const scrollY = window.scrollY;
          renderNow();
          window.scrollTo(0, scrollY);
        } else {
          starBtn.textContent = nowStarred ? '★' : '☆';
          starBtn.title = nowStarred ? '取消收藏' : '收藏這張卡';
          starBtn.setAttribute('aria-pressed', String(nowStarred));
          starBtn.style.background = nowStarred ? 'rgba(245,197,66,.92)' : 'rgba(16,18,22,.72)';
          starBtn.style.color = nowStarred ? '#221a05' : '#f5c542';
        }
      };
      el.appendChild(starBtn);
      // 已擁有勾選（批次12，收集冊用；與收藏星號分開儲存）
      const owned = ownedIds.has(card.id);
      const ownedBtn = document.createElement('button');
      ownedBtn.type = 'button';
      ownedBtn.className = 'card-owned-btn';
      ownedBtn.textContent = owned ? '✅' : '⬜';
      ownedBtn.title = owned ? '已擁有（點取消）' : '標記已擁有';
      ownedBtn.setAttribute('aria-label', `${owned ? '取消已擁有' : '標記已擁有'} ${card.nameZh || card.name}`);
      ownedBtn.style.cssText = 'position:absolute;right:6px;top:76px;z-index:2;width:34px;height:34px;'
        + 'border-radius:999px;border:1px solid rgba(255,255,255,.35);cursor:pointer;font-size:15px;line-height:1;'
        + (owned ? 'background:rgba(46,125,50,.92);' : 'background:rgba(16,18,22,.72);');
      ownedBtn.onclick = (ev) => {
        ev.stopPropagation();
        const nowOwned = toggleOwned(card.id);
        showAddToast(nowOwned ? `✅ 已擁有「${card.nameZh || card.name}」` : `⬜ 取消已擁有「${card.nameZh || card.name}」`);
        const scrollY = window.scrollY;
        renderNow();
        window.scrollTo(0, scrollY);
      };
      el.appendChild(ownedBtn);
      grid.appendChild(el);
    }
    if (list.length === 0 && !appending) {
      grid.innerHTML = favoriteOnly && favoriteIds.size === 0
        ? '<p class="hint">還沒有收藏的卡片。取消「只看收藏」，點卡片右上角的 ☆ 就能收藏愛用卡；收藏會隨同步碼雲端備份。</p>'
        : '<p class="hint">沒有符合條件的卡片。</p>';
    }
    // 批次50：追加只觀察新批次卡圖（已載入的 img 無 data-src 不受影響），
    // 舊觀察器保留，捲回去未載的卡圖仍會載。
    lazyDisconnects.push(observeLazyCardArt(grid));
    disconnectLazyArt = lazyDisconnects[lazyDisconnects.length - 1];
    // 批次50：poolStatus/收集冊要掃全卡池（15k），只在卡池數或
    // 已擁有集合變了才重算；搜尋/翻頁不重算。
    const pcKey = `${db.allCards().length}|${db.isComplete?.() ? 1 : 0}|${[...ownedIds].sort().join(',')}`;
    if (pcKey !== poolCollectionKey) {
      poolCollectionKey = pcKey;
      if (poolStatusEl) {
        poolStatusEl.innerHTML = poolStatusHtml(computePoolStatus(db.allCards(), {
          complete: typeof db.isComplete !== 'function' || db.isComplete(),
        }));
      }
      renderCollectionBook(ownedIds);
    }

    loadMoreWrap.innerHTML = '';
    loadMoreObserver?.disconnect(); loadMoreObserver = null;
    const pageWin = cardPageWindow(list.length, shownCount, PAGE_SIZE);
    if (pageWin.hasMore) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'card-load-more-btn';
      btn.textContent = `顯示更多（還有 ${pageWin.remaining} 張，捲到底自動載入）`;
      let loading = false;
      const loadMore = () => {
        if (loading) return; loading = true;
        const from = shownCount;
        shownCount = pageWin.nextShown;
        renderNow(from); // 增量追加，不重畫已顯示的卡
      };
      btn.onclick = loadMore;
      loadMoreWrap.appendChild(btn);
      // 批次50：捲近底部自動載下一批（按鈕保留給鍵盤/無 IO 環境）。
      if (typeof IntersectionObserver !== 'undefined') {
        loadMoreObserver = new IntersectionObserver((entries) => {
          if (entries.some((e) => e.isIntersecting)) loadMore();
        }, { rootMargin: '600px 0px' });
        loadMoreObserver.observe(btn);
      }
    } else if (list.length > PAGE_SIZE) {
      loadMoreWrap.innerHTML = `<span class="hint-small">已顯示全部 ${list.length} 張。</span>`;
    }
  }

  // 系列收集冊（批次12）：卡池收錄進度（非官方全彈張數）、收藏分數（非市價）。
  function renderCollectionBook(ownedIds) {
    const prog = collectionProgress(db.allCards(), ownedIds, setsByCode);
    const score = collectionScore(db.allCards(), ownedIds);
    const shown = prog.sets.filter((x) => x.total >= 20);
    const closest = closestIncompleteSet(prog.sets);
    collectionEl.innerHTML = `
      <h3>📚 系列收集冊</h3>
      <p class="hint-small collection-guide">${collectionGuide({ ownedTotal: prog.ownedTotal, total: prog.total, completeSets: prog.completeSets, closestSet: closest })}</p>
      <p class="hint-small batch68-guide" aria-live="polite">${collectionMilestoneGuide({ ownedTotal: prog.ownedTotal, completeSets: prog.completeSets, ownedTargets: TOTAL_OWNED_MILESTONES, setTargets: COMPLETE_SET_MILESTONES })}</p>
      <p class="hint">卡池收錄進度：已擁有 ${prog.ownedTotal}/${prog.total} 張（${(prog.rate * 100).toFixed(1)}%）・完成系列 ${prog.completeSets} 個・收藏分數 ${score}（稀有度加權，非市價；資料無價格欄位）。點系列可篩選，卡片右側 ⬜ 標記已擁有。僅列 20 張以上系列。</p>
      <p class="collection-share-row"><button type="button" id="collection-share-btn" class="collection-share-btn">🖼️ 收藏冊分享圖</button>
      <span class="hint-small" id="collection-share-status" aria-live="polite">產生含完成率、系列進度、稀有度分布與星號卡的 PNG。</span></p>
      <div class="collection-grid">${shown.map((x) => `
        <button type="button" class="collection-set" data-set="${x.code}" style="text-align:left;cursor:pointer;">
          <b>${x.code}</b>${x.complete ? ' 🏆' : ''}<br>
          <span class="hint-small">${x.name || ''}</span><br>
          ${x.owned}/${x.total}（${Math.round(x.rate * 100)}%）
          <div class="collection-bar"><div style="width:${Math.round(x.rate * 100)}%"></div></div>
        </button>`).join('')}</div>`;
    collectionEl.querySelectorAll('.collection-set').forEach((btn) => {
      btn.onclick = () => {
        setEl.value = btn.dataset.set;
        render();
        window.scrollTo(0, 0);
      };
    });
    // 收藏冊分享圖（批次22）：動態 import 保持首屏輕量（同牌組分享圖）。
    const shareBtn = collectionEl.querySelector('#collection-share-btn');
    if (shareBtn) {
      shareBtn.onclick = async () => {
        const status = collectionEl.querySelector('#collection-share-status');
        shareBtn.disabled = true;
        if (status) status.textContent = '⏳ 產生分享圖中…';
        try {
          const { downloadCollectionShareImage } = await import('./collectionShare.js');
          const { usedThumbnails } = await downloadCollectionShareImage({
            cards: db.allCards(),
            ownedIds: loadOwnedIds(),
            favoriteIds: loadFavoriteCardIdSet(),
            nickname: loadNickname().name,
            setsByCode,
          });
          if (status) status.textContent = usedThumbnails
            ? `✅ 已下載分享圖（含 ${usedThumbnails} 張星號卡卡圖）。`
            : '✅ 已下載分享圖（卡圖載不到，星號卡以顏色色塊呈現）。';
        } catch (e) {
          if (status) status.textContent = `⚠️ 分享圖產生失敗：${e.message}`;
        } finally {
          shareBtn.disabled = false;
        }
      };
    }
  }

  // 卡圖離線包（批次20）：預載全部預組卡圖進 SW 快取，離線對戰也能
  // 顯示卡圖。完整卡池未載入時 eternal 預組卡查不到，先提示等待；
  // 下載中不重畫本區（進度由 callback 更新），refreshPool 會補更新狀態。
  const offlinePackEl = root.querySelector('#offline-art-pack');
  let offlineDownload = null; // { cancel } 下載中才有
  function renderOfflinePack() {
    if (!offlinePackEl || offlineDownload) return;
    const pack = collectStarterArtPack(startersData?.starters || [], db);
    const state = loadOfflineArtPackState();
    const poolReady = typeof db.isComplete !== 'function' || db.isComplete();
    const stateText = !state
      ? '尚未下載。'
      : state.status === 'complete'
        ? `✅ 已下載 ${state.loaded}/${state.total} 張（${new Date(state.completedAt).toLocaleString('zh-TW')}），離線對戰可顯示預組卡圖。`
        : `⚠️ 上次${state.status === 'cancelled' ? '已取消' : '部分失敗'}：成功 ${state.loaded}/${state.total} 張、失敗 ${state.failed} 張，可重新下載補齊（已快取的會快速完成）。`;
    offlinePackEl.innerHTML = `
      <h4>📦 卡圖離線包（全部預組）</h4>
      <p class="hint-small">預先下載標準＋永恆＋示範預組共 ${pack.urls.length} 張卡圖（示範卡無官方卡圖、本來就顯示佔位卡框），存進瀏覽器快取，之後沒網路也能打預組對戰看卡圖。${poolReady ? '' : `⏳ 完整卡池背景載入中，目前只收集到 ${pack.urls.length} 張（永恆預組 ${pack.byGroup.eternal.missing} 種卡未載入），建議等載入完成再下載。`}</p>
      <p class="hint-small" id="offline-art-status" aria-live="polite">${stateText}</p>
      <div class="offline-art-row">
        <button type="button" id="offline-art-download" ${pack.urls.length ? '' : 'disabled'}>${state ? '重新下載／補齊離線包' : '⬇ 下載離線包'}</button>
        <button type="button" id="offline-art-cancel" hidden>取消下載</button>
        <progress id="offline-art-progress" max="100" value="0" hidden aria-label="離線包下載進度"></progress>
      </div>`;
    const downloadBtn = offlinePackEl.querySelector('#offline-art-download');
    const cancelBtn = offlinePackEl.querySelector('#offline-art-cancel');
    const progressEl = offlinePackEl.querySelector('#offline-art-progress');
    const statusEl = offlinePackEl.querySelector('#offline-art-status');
    cancelBtn.onclick = () => offlineDownload?.cancel();
    downloadBtn.onclick = async () => {
      const freshPack = collectStarterArtPack(startersData?.starters || [], db);
      downloadBtn.disabled = true;
      cancelBtn.hidden = false;
      progressEl.hidden = false;
      const task = startOfflineArtPackDownload(freshPack, {
        onProgress: ({ total, done, loaded, failed, pct }) => {
          progressEl.value = pct;
          statusEl.textContent = `下載中… ${done}/${total} 張（成功 ${loaded}、失敗 ${failed}，${pct}%）`;
        },
      });
      offlineDownload = task;
      try {
        const result = await task.promise;
        statusEl.textContent = result.status === 'complete'
          ? `✅ 離線包下載完成：${result.loaded}/${result.total} 張，離線對戰可顯示預組卡圖。`
          : result.status === 'cancelled'
            ? `已取消：成功 ${result.loaded}/${result.total} 張，可再按下載補齊。`
            : `⚠️ 部分失敗：成功 ${result.loaded}/${result.total} 張、失敗 ${result.failed} 張，檢查網路後可重新下載補齊。`;
      } finally {
        offlineDownload = null;
        cancelBtn.hidden = true;
        progressEl.hidden = true;
        downloadBtn.disabled = false;
        downloadBtn.textContent = '重新下載／補齊離線包';
      }
    };
  }
  renderOfflinePack();

  function render() {
    // 篩選條件變動時要從頭開始顯示，不然舊的捲動位置對應不上新結果
    shownCount = PAGE_SIZE;
    renderNow();
  }

  function debouncedRender() {
    // 批次41：輸入當下立刻給回饋（舊版防抖 200ms 內畫面毫無變化，
    // 玩家以為搜尋沒反應）；結果出來後 countHint 會換成符合張數。
    const q = (searchEl.value || effectSearchEl.value || '').trim();
    countHint.textContent = q ? `🔍 搜尋「${q}」中…` : '🔍 搜尋中…';
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(render, 120); // 批次43 即時感
  }

  searchEl.oninput = debouncedRender;
  setEl.onchange = render;
  collabEl.onchange = render;
  favoriteEl.onchange = render;
  awokenEl.onchange = render;
  if (demoEl) demoEl.onchange = render;
  effectSearchEl.oninput = debouncedRender;
  chipEls.forEach((btn) => {
    btn.onclick = () => {
      const label = btn.dataset.effectChip;
      if (selectedChips.has(label)) selectedChips.delete(label);
      else selectedChips.add(label);
      btn.classList.toggle('effect-chip--on', selectedChips.has(label));
      btn.setAttribute('aria-pressed', String(selectedChips.has(label)));
      render();
    };
  });
  chipModeEl?.addEventListener('change', () => render()); // 批次77 關鍵字 AND/OR
  // 滑桿：拖動即更新數值標籤並防抖重繪；min 拉過 max 時把另一端推過去，
  // 不讓範圍反轉（手機單指拖曳也維持 min<=max）。
  function bindRangePair(minEl, maxEl, minValId, maxValId, absMax) {
    const minVal = root.querySelector(minValId);
    const maxVal = root.querySelector(maxValId);
    const sync = (moved) => {
      if (Number(minEl.value) > Number(maxEl.value)) {
        if (moved === minEl) maxEl.value = minEl.value;
        else minEl.value = maxEl.value;
      }
      minVal.textContent = minEl.value;
      maxVal.textContent = Number(maxEl.value) >= absMax ? `${absMax}+` : maxEl.value;
    };
    minEl.oninput = () => { sync(minEl); debouncedRender(); };
    maxEl.oninput = () => { sync(maxEl); debouncedRender(); };
    return sync;
  }
  const syncCostRange = bindRangePair(costMinEl, costMaxEl, '#card-cost-min-val', '#card-cost-max-val', COST_SLIDER_MAX);
  const syncBpRange = bindRangePair(bpMinEl, bpMaxEl, '#card-bp-min-val', '#card-bp-max-val', BP_SLIDER_MAX);
  advClearEl.onclick = () => {
    effectSearchEl.value = '';
    if (chipModeEl) chipModeEl.value = 'and'; // 批次77
    selectedChips.clear();
    chipEls.forEach((btn) => {
      btn.classList.remove('effect-chip--on');
      btn.setAttribute('aria-pressed', 'false');
    });
    costMinEl.value = 0; costMaxEl.value = COST_SLIDER_MAX;
    bpMinEl.value = 0; bpMaxEl.value = BP_SLIDER_MAX;
    syncCostRange(costMinEl); syncBpRange(bpMinEl);
    render();
  };
  ownedEl.onchange = render;
  sortEl.onchange = render;
  // 批次76：多選 chip 切換（維度內 OR）；模式切換即時重篩。
  const syncDimChips = () => dimChipEls.forEach((btn) => {
    const on = selectedDims[btn.dataset.filterDim].has(btn.dataset.filterValue);
    btn.classList.toggle('filter-chip--on', on);
    btn.setAttribute('aria-pressed', String(on));
  });
  dimChipEls.forEach((btn) => {
    btn.onclick = () => {
      const set = selectedDims[btn.dataset.filterDim];
      if (set.has(btn.dataset.filterValue)) set.delete(btn.dataset.filterValue);
      else set.add(btn.dataset.filterValue);
      syncDimChips();
      render();
    };
  });
  filterModeEl.onchange = render;
  // 費用數字輸入與滑桿同步（12＝12 以上不限）。
  const costMinNum = root.querySelector('#card-cost-min-num');
  const costMaxNum = root.querySelector('#card-cost-max-num');
  const syncCostNums = () => {
    if (costMinNum) costMinNum.value = costMinEl.value;
    if (costMaxNum) costMaxNum.value = costMaxEl.value;
  };
  costMinEl.addEventListener('input', syncCostNums);
  costMaxEl.addEventListener('input', syncCostNums);
  costMinNum?.addEventListener('change', () => {
    costMinEl.value = Math.min(COST_SLIDER_MAX, Math.max(0, Number(costMinNum.value) || 0));
    syncCostRange(costMinEl); syncCostNums(); render();
  });
  costMaxNum?.addEventListener('change', () => {
    costMaxEl.value = Math.min(COST_SLIDER_MAX, Math.max(0, Number(costMaxNum.value) || 0));
    syncCostRange(costMaxEl); syncCostNums(); render();
  });
  // 已選標籤移除（事件委派，標籤列每次重繪不重綁）。
  filterTagsEl?.addEventListener('click', (e) => {
    const btn = e.target.closest?.('[data-remove-tag]');
    if (!btn) return;
    const id = btn.dataset.removeTag;
    const clearAdv = () => {
      effectSearchEl.value = '';
      if (chipModeEl) chipModeEl.value = 'and'; // 批次77
      selectedChips.clear();
      chipEls.forEach((b) => { b.classList.remove('effect-chip--on'); b.setAttribute('aria-pressed', 'false'); });
      costMinEl.value = 0; costMaxEl.value = COST_SLIDER_MAX;
      bpMinEl.value = 0; bpMaxEl.value = BP_SLIDER_MAX;
      syncCostRange(costMinEl); syncBpRange(bpMinEl); syncCostNums();
    };
    if (id === '__all') {
      searchEl.value = ''; setEl.value = 'all'; ownedEl.value = 'all';
      collabEl.checked = false; favoriteEl.checked = false;
      awokenEl.checked = false; if (demoEl) demoEl.checked = false;
      selectedDims.type.clear(); selectedDims.color.clear(); selectedDims.rarity.clear();
      filterModeEl.value = 'and'; syncDimChips(); clearAdv();
    } else if (id.startsWith('type:')) { selectedDims.type.delete(id.slice(5)); syncDimChips(); }
    else if (id.startsWith('color:')) { selectedDims.color.delete(id.slice(6)); syncDimChips(); }
    else if (id.startsWith('rarity:')) { selectedDims.rarity.delete(id.slice(7)); syncDimChips(); }
    else if (id.startsWith('effect:')) {
      selectedChips.delete(id.slice(7));
      chipEls.forEach((b) => {
        const on = selectedChips.has(b.dataset.effectChip);
        b.classList.toggle('effect-chip--on', on);
        b.setAttribute('aria-pressed', String(on));
      });
    } else if (id === 'query') searchEl.value = '';
    else if (id === 'set') setEl.value = 'all';
    else if (id === 'owned') ownedEl.value = 'all';
    else if (id === 'collab') collabEl.checked = false;
    else if (id === 'favorite') favoriteEl.checked = false;
    else if (id === 'demo' && demoEl) demoEl.checked = false;
    else if (id === 'awoken') awokenEl.checked = false;
    else if (id === 'effectQuery') effectSearchEl.value = '';
    else if (id === 'cost') { costMinEl.value = 0; costMaxEl.value = COST_SLIDER_MAX; syncCostRange(costMinEl); syncCostNums(); }
    else if (id === 'bp') { bpMinEl.value = 0; bpMaxEl.value = BP_SLIDER_MAX; syncBpRange(bpMinEl); }
    else if (id === 'mode') filterModeEl.value = 'and';
    else if (id === 'effectMode' && chipModeEl) chipModeEl.value = 'and'; // 批次77
    render();
  });
  render();

  // 完整卡池背景載入完成後：重建系列選單（保留目前選擇）並重畫搜尋結果
  function refreshPool() {
    const current = setEl.value;
    setEl.innerHTML = `<option value="all">全部卡包／系列</option>${setOptionsHtml()}`;
    setEl.value = [...setEl.options].some((o) => o.value === current) ? current : 'all';
    renderOfflinePack(); // 完整卡池到齊後更新離線包可收集張數
    renderNow();
  }

  return { render, refreshPool };
}
