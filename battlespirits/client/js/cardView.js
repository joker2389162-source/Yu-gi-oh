import { colorBadgesHtml, colorLabels, loadAccessibility } from './accessibility.js';

const TYPE_LABELS = { spirit: '精靈 Spirit', nexus: '據點 Nexus', magic: '魔法 Magic', ultimate: '究極 Ultimate', brave: '合體 Brave' }; // 批次50 中文優先

export const KEYWORD_LABELS = {
  blocker: 'Blocker（攔截者）',
  doubleBlocker: 'Blocker×2（連續攔截）',
  flash: 'Flash（瞬間）',
  doubleAttack: 'Double Attack（雙倍傷害）',
  encore: 'Encore（回手牌）',
  clash: '強制攔截 CLASH（對手有可攔截精靈時必須攔截；沒有則照常扣生命）',
  unblockable: '不可攔截', indestructible: '不被破壞',
  cannotAttack: '不能攻擊', cannotBlock: '不能攔截',
};

// 顯示用卡名：中文名優先（nameZh 覆寫），日文原名保留在 card.name 供搜尋/判定。
export function cardDisplayName(card) {
  return card?.nameZh || card?.name || '';
}

function keywordLabel(k) {
  return KEYWORD_LABELS[k] || k;
}

const ELEMENT_GRADIENTS = {
  white: 'linear-gradient(160deg,#e8eef7,#8fa8c8)',
  red: 'linear-gradient(160deg,#ff8a65,#c62828)',
  yellow: 'linear-gradient(160deg,#ffe082,#f9a825)',
  blue: 'linear-gradient(160deg,#81d4fa,#1565c0)',
  green: 'linear-gradient(160deg,#a5d6a7,#2e7d32)',
  purple: 'linear-gradient(160deg,#ce93d8,#6a1b9a)',
};

const ELEMENT_SOLID = {
  white: '#c9d3e0',
  red: '#c62828',
  yellow: '#f9a825',
  blue: '#1565c0',
  green: '#2e7d32',
  purple: '#6a1b9a',
};

function placeholderGradient(card) {
  const colors = card.colors || [];
  if (colors.length === 0) return 'linear-gradient(160deg,#9aa5b4,#4a5568)';
  if (colors.length === 1) return ELEMENT_GRADIENTS[colors[0]] || 'linear-gradient(160deg,#9aa5b4,#4a5568)';
  const stops = colors.map((c) => ELEMENT_SOLID[c] || '#4a5568').join(', ');
  return `linear-gradient(135deg, ${stops})`;
}

const TYPE_ICONS = { spirit: '◆', nexus: '⬟', magic: '✦', ultimate: '★', brave: '⚔' };
export function isDemoCard(card) {
  return String(card?.id || '').startsWith('DEMO-') || String(card?.set || '').startsWith('DEMO');
}
export function placeholderArtHtml(card, small) {
  const grad = placeholderGradient(card);
  const typeLabel = TYPE_LABELS[card.type] || card.type;
  const icon = TYPE_ICONS[card.type] || '◆';
  const demo = isDemoCard(card);
  return `<div class="bs-card-art bs-card-art--placeholder${demo ? ' bs-card-art--demo' : ''}" style="background:${grad}" role="img" aria-label="${cardDisplayName(card)}（${demo ? '示範卡自製卡面' : '無官方卡圖'}）">
    <span class="art-icon" aria-hidden="true">${icon}</span>
    <span class="art-type">${typeLabel}${demo ? '・示範卡' : ''}</span>
    ${!small ? `<span class="art-name">${cardDisplayName(card)}</span>` : ''}
    ${!small && card.bp != null ? `<span class="art-bp">BP ${card.bp}</span>` : ''}
  </div>`;
}

// 官方圖片伺服器上少數卡片的圖檔實際上載不出來（連結失效／尚未上架等），單純顯示壞圖示對
// 使用者沒有意義，所以載入失敗時自動退回跟「沒有圖」時一樣的佔位卡框。
if (typeof window !== 'undefined') window.__bsCardArtFallback = function bsCardArtFallback(imgEl) {
  const card = {
    name: imgEl.dataset.cardName, id: imgEl.dataset.cardId, set: imgEl.dataset.cardSet, bp: imgEl.dataset.cardBp ? Number(imgEl.dataset.cardBp) : null,
    type: imgEl.dataset.cardType,
    colors: imgEl.dataset.cardColors ? imgEl.dataset.cardColors.split(',').filter(Boolean) : [],
  };
  const small = imgEl.dataset.small === '1';
  imgEl.outerHTML = placeholderArtHtml(card, small);
};

// 卡圖：有 image 網址就顯示真圖，沒有就用依屬性色產生的佔位卡框（不是真的官方卡圖）。
// 效能（批次8）：decoding=async 不擋主執行緒；priority 給 fetchpriority
// （搜尋格子/牌組小圖 low、放大圖 high）；deferSrc 時先只放 data-src，
// 由 observeLazyCardArt 以 IntersectionObserver 接近可視範圍才真的載入
// （搜尋頁一頁 60 張，不必讓瀏覽器自己猜 lazy 距離）。
// 批次31 卡圖稽核（抽查 3,603 張）：官方目錄確定缺圖的 5 張，替代 URL 全測皆無，
// 直接用自製卡面，不發注定失敗的請求。其餘 99.86% 官方 .webp 正常。
export const MISSING_OFFICIAL_ART = new Set(['EX027', 'EX028', 'EX029', 'EX030', 'EX031']);
export function cardArtHtml(card, { small, priority, deferSrc, eager } = {}) {
  if (card.image && !MISSING_OFFICIAL_ART.has(card.id)) {
    // 官方圖片伺服器會依 Referer 擋掉非官方網域的請求（防盜連結），
    // 不送 Referer 就能正常載入；少數卡片的圖檔本身在官方伺服器上就載不出來，
    // 這種情況用 onerror 退回佔位卡框，而不是顯示壞掉的圖示。
    const srcAttr = deferSrc ? `data-src="${card.image}"` : `src="${card.image}"`;
    const priorityAttr = priority ? ` fetchpriority="${priority}"` : '';
    return `<img class="bs-card-art" ${srcAttr} alt="${cardDisplayName(card)}" loading="${eager ? 'eager' : 'lazy'}" decoding="async"${priorityAttr} referrerpolicy="no-referrer"
      data-card-name="${cardDisplayName(card)}" data-card-id="${card.id || ''}" data-card-set="${card.set || ''}" data-card-bp="${card.bp ?? ''}" data-card-type="${card.type}" data-card-colors="${(card.colors || []).join(',')}"
      data-small="${small ? '1' : '0'}" onerror="window.__bsCardArtFallback(this)" />`;
  }
  return placeholderArtHtml(card, small);
}

// IntersectionObserver 懶載：root 內 img.bs-card-art[data-src] 接近可視
// 範圍（rootMargin 預設提前 400px）才把 data-src 換成 src 真的載入。
// 不支援 IO 的環境直接全部載入（退回原生行為）。回傳 disconnect 函式。
export function observeLazyCardArt(root, { ObserverClass, rootMargin = '400px 0px' } = {}) {
  if (!root?.querySelectorAll) return () => {};
  const imgs = [...root.querySelectorAll('img.bs-card-art[data-src]')];
  const promote = (img) => {
    if (img.dataset?.src) {
      img.src = img.dataset.src;
      delete img.dataset.src;
    }
  };
  const IO = ObserverClass
    || (typeof IntersectionObserver !== 'undefined' ? IntersectionObserver : null);
  if (!IO) {
    imgs.forEach(promote);
    return () => {};
  }
  const observer = new IO((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        promote(entry.target);
        observer.unobserve(entry.target);
      }
    }
  }, { rootMargin });
  imgs.forEach((img) => observer.observe(img));
  return () => observer.disconnect();
}

const SUMMON_CONDITION_LABELS = {
  always: () => '',
  sacrifice: (c) => `召喚條件：犧牲自己場上${c.value}張卡片`,
  ownFieldBpAtLeast: (c) => `召喚條件：自己場上需有BP${c.value}以上的卡片`,
  lifeAtMost: (c) => `召喚條件：生命Core需在${c.value}個以下`,
};

function summonConditionTag(card) {
  if (!card.summonCondition || card.summonCondition.type === 'always') return '';
  const fn = SUMMON_CONDITION_LABELS[card.summonCondition.type];
  const label = fn ? fn(card.summonCondition) : `召喚條件：${card.summonCondition.type}`;
  return ` ・ <span class="tag tag--ultimate">${label}</span>`;
}

// 煌臨疊放對象的條件說明：優先用新格式的 condition.text，沒有的話退回舊格式
// 的 targetFamily 陣列（相容既有示範資料）。
function kourinConditionLabel(kourin) {
  if (kourin.condition?.text) return `／${kourin.condition.text}`;
  if (kourin.targetFamily?.length) return `／${kourin.targetFamily.join('・')}系`;
  return '';
}

export function cardTitleLine(card) {
  const colors = colorLabels(card.colors, { colorblind: loadAccessibility().colorblind });
  const bp = card.bp != null ? ` BP${card.bp}` : '';
  return `${cardDisplayName(card)}（${TYPE_LABELS[card.type] || card.type}／${colors}／費${card.cost}${bp}）`;
}

function escHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// 點卡放大：完整卡面＋中文效果（搜尋格子只放卡面，效果不在格子裡擠）。
export function openCardZoom(card) {
  if (typeof document === 'undefined' || !card) return;
  document.querySelector('.card-zoom-overlay')?.remove();
  const overlay = document.createElement('div');
  overlay.className = 'card-zoom-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', `${cardDisplayName(card)} 效果`);
  overlay.innerHTML = `<div class="card-zoom-panel">
      ${cardArtHtml(card)}
      <div class="card-zoom-name">${escHtml(cardDisplayName(card))}</div>
      ${card.nameZh && card.nameZh !== card.name ? `<div class="card-zoom-jpname">${escHtml(card.name)}</div>` : ''}
      <div class="card-zoom-meta">${escHtml(cardTitleLine(card))} ・ ${escHtml(card.id)} ・ 點任何地方關閉</div>
      <div class="card-zoom-text">${escHtml(card.textZh || card.text || '（沒有效果文字）')}</div>
      ${card.textZh && card.text && card.textZh !== card.text ? `<details class="card-zoom-jptext"><summary>日文原文對照</summary><div>${escHtml(card.text)}</div></details>` : ''}
      <button type="button" class="card-zoom-close">關閉</button>
    </div>`;
  overlay.querySelector('.card-zoom-jptext')?.addEventListener('click', (e) => e.stopPropagation());
  overlay.addEventListener('click', () => overlay.remove());
  overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') overlay.remove(); });
  document.body.appendChild(overlay);
  overlay.querySelector('.card-zoom-close')?.focus?.();
}

// 長按偵測（牌組編輯手感）：按住 500ms 觸發 onLongPress（放大看效果），
// 短按不觸發、交給 click 處理（快速加入）。移動超過門檻視為捲動、取消長按，
// 避免在手機上捲搜尋結果時一直跳放大。回傳 detach 函式。
// 只用 addEventListener/setTimeout，Node 測試可用假 element 驗證。
export const LONG_PRESS_MS = 500;
export function attachLongPress(el, onLongPress, { ms = LONG_PRESS_MS, moveTolerancePx = 12 } = {}) {
  if (!el || typeof el.addEventListener !== 'function') return () => {};
  let timer = null;
  let startX = 0;
  let startY = 0;
  const cancel = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const onDown = (ev) => {
    // 只認主按鍵/觸控；右鍵走 contextmenu 放大，不啟動長按計時。
    if (ev.button !== undefined && ev.button !== 0) return;
    startX = ev.clientX || 0;
    startY = ev.clientY || 0;
    cancel();
    timer = setTimeout(() => {
      timer = null;
      onLongPress(ev);
    }, ms);
  };
  const onMove = (ev) => {
    if (timer === null) return;
    const dx = (ev.clientX || 0) - startX;
    const dy = (ev.clientY || 0) - startY;
    if (dx * dx + dy * dy > moveTolerancePx * moveTolerancePx) cancel();
  };
  el.addEventListener('pointerdown', onDown);
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', cancel);
  el.addEventListener('pointercancel', cancel);
  el.addEventListener('pointerleave', cancel);
  return () => {
    cancel();
    if (typeof el.removeEventListener === 'function') {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', cancel);
      el.removeEventListener('pointercancel', cancel);
      el.removeEventListener('pointerleave', cancel);
    }
  };
}

// 搜尋/資料庫格子：以完整卡面為主（63/88、contain 不裁切），
// 中文名小字在卡下、費用徽章疊卡角。手感：點卡快速加入目前編輯的卡組，
// 長按 500ms 或右鍵放大看中文效果；沒在編輯卡組（onAdd 為空）或轉醒背面卡
// 點卡就是放大。下方「＋ 加入卡組」按鈕保留，給習慣按按鈕的人。
export function renderCardCard(card, { onAdd, showQty, onAddContract, isContractSelected, quickAdd = false } = {}) {
  // quickAdd：正在編輯卡組時點卡快速加入；沒選卡組時點卡放大（加入按鈕仍在，
  // 按下去會提示先選卡組）。
  const el = document.createElement('div');
  el.className = 'bs-card bs-card--tile';
  if (card.collab) el.classList.add('bs-card--collab');
  if (card.awokenForm) el.classList.add('bs-card--awoken-form');
  const tags = [
    card.contractCard ? '<span class="tag tag--contract">契約</span>' : '',
    card.collab ? '<span class="tag tag--collab">合作</span>' : '',
    card.awakening ? '<span class="tag tag--awaken">轉醒</span>' : '',
    card.awokenForm ? '<span class="tag tag--awaken">轉醒後</span>' : '',
    card.kourin ? '<span class="tag tag--kourin">煌臨</span>' : '',
    card.uTrigger ? '<span class="tag tag--ultimate">U觸發</span>' : '',
  ].filter(Boolean).join(' ');
  el.innerHTML = `
    <button type="button" class="bs-card-art-btn" title="${quickAdd && onAdd && !card.awokenForm ? '點卡快速加入卡組；長按或右鍵放大看效果' : '點卡放大看中文效果'}" aria-label="${escHtml(cardDisplayName(card))}，${quickAdd && onAdd && !card.awokenForm ? '點卡加入卡組，長按看效果' : '點卡放大看效果'}">
      ${cardArtHtml(card, { priority: 'low', deferSrc: true })}
      <span class="bs-card-cost bs-card-cost--overlay">${card.cost}</span>
      ${showQty ? `<span class="bs-card-qty">×${showQty}</span>` : ''}
    </button>
    <div class="bs-card-name" title="${escHtml(cardDisplayName(card))}">${escHtml(cardDisplayName(card))}</div>
    <div class="bs-card-meta">${TYPE_LABELS[card.type] || card.type} ・ ${colorLabels(card.colors, { colorblind: loadAccessibility().colorblind })} ${colorBadgesHtml(card.colors)}${card.bp != null ? ` ・ BP ${card.bp}` : ''}${tags ? ` ${tags}` : ''}</div>
    <div class="bs-card-id">${escHtml(card.id)}</div>
  `;
  const artBtn = el.querySelector('.bs-card-art-btn');
  // 長按觸發放大後，手指放開還會補送一個 click，要吞掉避免又快速加入一張。
  let suppressNextClick = false;
  const zoom = () => openCardZoom(card);
  attachLongPress(artBtn, () => {
    suppressNextClick = true;
    zoom();
  });
  artBtn.addEventListener('contextmenu', (ev) => {
    ev.preventDefault(); // 右鍵放大，不跳瀏覽器選單
    suppressNextClick = true;
    zoom();
  });
  artBtn.addEventListener('click', () => {
    if (suppressNextClick) {
      suppressNextClick = false;
      return;
    }
    if (quickAdd && onAdd && !card.awokenForm) onAdd(card); // 點卡快速加入
    else openCardZoom(card);
  });
  if (card.awokenForm) {
    const note = document.createElement('p');
    note.className = 'hint-small';
    note.textContent = '轉醒背面卡，不能直接加入卡組。';
    el.appendChild(note);
  } else {
    if (onAdd) {
      const btn = document.createElement('button');
      btn.className = 'bs-add-btn';
      btn.textContent = showQty ? `＋ 加入（目前 ${showQty}）` : '＋ 加入卡組';
      btn.onclick = () => onAdd(card);
      el.appendChild(btn);
    }
    if (card.contractCard && onAddContract) {
      const btn = document.createElement('button');
      btn.className = 'bs-add-btn bs-add-btn--contract';
      btn.textContent = isContractSelected ? '✓ 已設為契約卡' : '設為開局契約卡';
      btn.disabled = !!isContractSelected;
      btn.onclick = () => onAddContract(card);
      el.appendChild(btn);
    }
  }
  return el;
}
