import { renderCardCard, observeLazyCardArt } from './cardView.js';
import { loadFavoriteCardIdSet, toggleFavoriteCard } from './profile.js';
import { RARITY_GROUPS, rarityGroupOf, loadOwnedIds, toggleOwned, collectionProgress, collectionScore } from './collection.js';

export function initCardsTab({ db, setsData, getEditingDeckId, deckStore, refreshDeckUI }) {
  const root = document.getElementById('tab-cards');

  // 卡包／系列下拉選單：從目前卡池實際出現過的 set 代碼收集（不是列出sets.json裡全部
  // 定義過的系列，避免出現選了卻一張卡都沒有的空選項），依代碼排序；有對應的系列名稱
  // 就一起顯示，方便辨認。
  const setsByCode = new Map((setsData?.sets || []).map((s) => [s.code, s]));
  // 系列選單依目前卡池實際出現的 set 代碼收集；完整卡池背景載入完成後 refreshPool 重建。
  function setOptionsHtml() {
    const setCodesInPool = [...new Set(db.allCards().map((c) => c.set).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b, 'ja')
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
      <select id="card-type-filter">
        <option value="all">全部種類</option>
        <option value="spirit">Spirit</option>
        <option value="nexus">Nexus</option>
        <option value="magic">Magic</option>
        <option value="ultimate">Ultimate</option>
        <option value="brave">Brave</option>
      </select>
      <select id="card-color-filter">
        <option value="all">全部顏色</option>
        <option value="white">白</option>
        <option value="red">赤</option>
        <option value="yellow">黃</option>
        <option value="blue">藍</option>
        <option value="green">綠</option>
        <option value="purple">紫</option>
      </select>
      <select id="card-set-filter">
        <option value="all">全部卡包／系列</option>
        ${setOptionsHtml()}
      </select>
      <select id="card-cost-filter">
        <option value="all">全部費用</option>
        <option value="0-2">費用 0-2</option>
        <option value="3-4">費用 3-4</option>
        <option value="5-6">費用 5-6</option>
        <option value="7-99">費用 7+</option>
      </select>
      <select id="card-sort">
        <option value="set">排序：卡包</option>
        <option value="cost">排序：費用低→高</option>
        <option value="bp">排序：BP高→低</option>
        <option value="name">排序：卡名</option>
      </select>
      <select id="card-rarity-filter">
        <option value="all">全部稀有度</option>
        ${RARITY_GROUPS.map((g) => `<option value="${g.value}">稀有度 ${g.label}</option>`).join('')}
      </select>
      <select id="card-owned-filter">
        <option value="all">全部（擁有狀態）</option>
        <option value="owned">✅ 已擁有</option>
        <option value="missing">⬜ 缺卡</option>
      </select>
      <label class="chk"><input type="checkbox" id="card-collab-filter" /> 只看合作卡</label>
      <label class="chk"><input type="checkbox" id="card-favorite-filter" /> ⭐ 只看收藏</label>
      <label class="chk"><input type="checkbox" id="card-awoken-filter" /> 顯示轉醒背面卡（僅供查閱，不能直接加入卡組）</label>
    </div>
    <p class="hint" id="card-count-hint">點卡快速加入目前編輯的卡組，長按（或右鍵）放大看效果，點卡片右上角 ☆ 收藏愛用卡（隨同步碼備份）。要加入卡組請先到「卡組編輯」分頁建立/選擇一副卡組。</p>
    <div id="card-grid" class="bs-card-grid"></div>
    <div id="card-load-more-wrap" style="text-align:center;margin:16px 0;"></div>
    <div id="collection-book" class="collection-book"></div>
  `;

  const grid = root.querySelector('#card-grid');
  const countHint = root.querySelector('#card-count-hint');
  const loadMoreWrap = root.querySelector('#card-load-more-wrap');
  const searchEl = root.querySelector('#card-search');
  const typeEl = root.querySelector('#card-type-filter');
  const colorEl = root.querySelector('#card-color-filter');
  const setEl = root.querySelector('#card-set-filter');
  const collabEl = root.querySelector('#card-collab-filter');
  const favoriteEl = root.querySelector('#card-favorite-filter');
  const costEl = root.querySelector('#card-cost-filter');
  const sortEl = root.querySelector('#card-sort');
  const awokenEl = root.querySelector('#card-awoken-filter');
  const rarityEl = root.querySelector('#card-rarity-filter');
  const ownedEl = root.querySelector('#card-owned-filter');
  const collectionEl = root.querySelector('#collection-book');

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

  const PAGE_SIZE = 60;
  let shownCount = PAGE_SIZE;
  let debounceTimer = null;
  // 卡圖懶載（批次8）：格子圖片先放 data-src，IntersectionObserver
  // 接近可視範圍（提前 400px）才真的載入；重繪前先斷開舊觀察。
  let disconnectLazyArt = null;

  function renderNow() {
    const q = searchEl.value.trim().toLowerCase();
    const type = typeEl.value;
    const color = colorEl.value;
    const setFilter = setEl.value;
    const collabOnly = collabEl.checked;
    const favoriteOnly = favoriteEl.checked;
    const favoriteIds = loadFavoriteCardIdSet(); // 每次重繪重讀（同步還原後即時反映）
    const ownedIds = loadOwnedIds();
    const rarityFilter = rarityEl.value;
    const ownedFilter = ownedEl.value;
    const showAwoken = awokenEl.checked;
    const editingId = getEditingDeckId();

    const terms = q.split(/\s+/).filter(Boolean);
    const [costMin, costMax] = costEl.value === 'all' ? [0, 99] : costEl.value.split('-').map(Number);
    const list = db.allCards().filter((c) => {
      if (!showAwoken && c.awokenForm) return false;
      if (type !== 'all' && c.type !== type) return false;
      if (color !== 'all' && !(c.colors || []).includes(color)) return false;
      if (setFilter !== 'all' && c.set !== setFilter) return false;
      if (collabOnly && !c.collab) return false;
      if (favoriteOnly && !favoriteIds.has(c.id)) return false;
      if (rarityFilter !== 'all' && rarityGroupOf(c.rarity) !== rarityFilter) return false;
      if (ownedFilter === 'owned' && !ownedIds.has(c.id)) return false;
      if (ownedFilter === 'missing' && ownedIds.has(c.id)) return false;
      if ((c.cost ?? 0) < costMin || (c.cost ?? 0) > costMax) return false;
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
    if (sortBy === 'cost') list.sort((a, b) => (a.cost ?? 0) - (b.cost ?? 0) || a.id.localeCompare(b.id));
    else if (sortBy === 'bp') list.sort((a, b) => (b.bp ?? 0) - (a.bp ?? 0) || a.id.localeCompare(b.id));
    else if (sortBy === 'name') list.sort((a, b) => (a.nameZh || a.name).localeCompare(b.nameZh || b.name, 'zh-Hant'));
    else list.sort((a, b) => a.id.localeCompare(b.id));

    const visible = list.slice(0, shownCount);
    countHint.textContent =
      `符合條件共 ${list.length} 張，目前顯示 ${visible.length} 張。` +
      (editingId
        ? '點卡快速加入卡組，長按（或右鍵）放大看效果。'
        : '要加入卡組請先到「卡組編輯」分頁建立/選擇一副卡組（點卡可先放大看效果）。') +
      (db.isComplete() ? '' : '（完整卡池背景載入中，目前僅標準賽卡包）');

    disconnectLazyArt?.();
    grid.innerHTML = '';
    for (const card of visible) {
      const deck = editingId ? deckStore.get(editingId) : null;
      const entry = deck ? deck.main.find((e) => e.id === card.id) : null;
      const el = renderCardCard(card, {
        quickAdd: !!editingId, // 點卡快速加入；長按/右鍵放大（cardView 處理）
        showQty: entry ? entry.qty : editingId ? 0 : null,
        isContractSelected: deck ? deck.contractCardId === card.id : false,
        onAdd: editingId
          ? () => {
              deckStore.addCard(editingId, card.id, 1);
              const qty = deckStore.get(editingId)?.main.find((e) => e.id === card.id)?.qty || 1;
              showAddToast(`＋ 已加入「${card.nameZh || card.name}」×${qty}`);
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
    if (list.length === 0) {
      grid.innerHTML = favoriteOnly && favoriteIds.size === 0
        ? '<p class="hint">還沒有收藏的卡片。取消「只看收藏」，點卡片右上角的 ☆ 就能收藏愛用卡；收藏會隨同步碼雲端備份。</p>'
        : '<p class="hint">沒有符合條件的卡片。</p>';
    }
    disconnectLazyArt = observeLazyCardArt(grid);
    renderCollectionBook(ownedIds);

    loadMoreWrap.innerHTML = '';
    if (list.length > shownCount) {
      const btn = document.createElement('button');
      btn.textContent = `顯示更多（還有 ${list.length - shownCount} 張）`;
      btn.onclick = () => {
        shownCount += PAGE_SIZE;
        renderNow();
      };
      loadMoreWrap.appendChild(btn);
    }
  }

  // 系列收集冊（批次12）：卡池收錄進度（非官方全彈張數）、收藏分數（非市價）。
  function renderCollectionBook(ownedIds) {
    const prog = collectionProgress(db.allCards(), ownedIds, setsByCode);
    const score = collectionScore(db.allCards(), ownedIds);
    const shown = prog.sets.filter((x) => x.total >= 20);
    collectionEl.innerHTML = `
      <h3>📚 系列收集冊</h3>
      <p class="hint">卡池收錄進度：已擁有 ${prog.ownedTotal}/${prog.total} 張（${(prog.rate * 100).toFixed(1)}%）・完成系列 ${prog.completeSets} 個・收藏分數 ${score}（稀有度加權，非市價；資料無價格欄位）。點系列可篩選，卡片右側 ⬜ 標記已擁有。僅列 20 張以上系列。</p>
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
  }

  function render() {
    // 篩選條件變動時要從頭開始顯示，不然舊的捲動位置對應不上新結果
    shownCount = PAGE_SIZE;
    renderNow();
  }

  function debouncedRender() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(render, 200);
  }

  searchEl.oninput = debouncedRender;
  typeEl.onchange = render;
  colorEl.onchange = render;
  setEl.onchange = render;
  collabEl.onchange = render;
  favoriteEl.onchange = render;
  awokenEl.onchange = render;
  costEl.onchange = render;
  rarityEl.onchange = render;
  ownedEl.onchange = render;
  sortEl.onchange = render;
  render();

  // 完整卡池背景載入完成後：重建系列選單（保留目前選擇）並重畫搜尋結果
  function refreshPool() {
    const current = setEl.value;
    setEl.innerHTML = `<option value="all">全部卡包／系列</option>${setOptionsHtml()}`;
    setEl.value = [...setEl.options].some((o) => o.value === current) ? current : 'all';
    renderNow();
  }

  return { render, refreshPool };
}
