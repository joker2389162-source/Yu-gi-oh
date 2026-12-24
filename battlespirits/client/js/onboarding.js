// 首次進站互動導覽（批次18）：一步步指向主要頁籤/功能的底部小卡導覽。
// 純邏輯（ONBOARDING_STEPS / seen 旗標 / shouldAutoStartOnboarding）不碰
// DOM，可在 Node 測試中直接 import；DOM 部分（startOnboarding）只在瀏覽器呼叫。
// 與新手教學（tutorial.js，講規則）的分工：導覽講「東西在哪」，教學講
// 「怎麼玩」；app.js 讓導覽先跑，結束/跳過後才接教學自動彈出，避免雙彈。

export const ONBOARDING_SEEN_KEY = 'bs_onboarding_seen_v1';

function defaultStorage() {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

export function onboardingSeen(storage = defaultStorage()) {
  try { return storage?.getItem(ONBOARDING_SEEN_KEY) === '1'; } catch { return false; }
}

export function markOnboardingSeen(storage = defaultStorage()) {
  try { storage?.setItem(ONBOARDING_SEEN_KEY, '1'); } catch { /* 隱私模式寫不進去，下次再顯示 */ }
}

export function resetOnboarding(storage = defaultStorage()) {
  try { storage?.removeItem(ONBOARDING_SEEN_KEY); } catch { /* 同上 */ }
}

// 邀請連結（?room= 進房 / ?friend= 加好友）進站不自動跳導覽擋路，
// 也不標記已看——下次正常進站再顯示。已看過就不再自動跳（可從
// 導覽列「🧭 導覽」重看）。
export function shouldAutoStartOnboarding({ seen = false, search = '' } = {}) {
  if (seen) return false;
  const params = new URLSearchParams(search || '');
  return !params.has('room') && !params.has('friend');
}

export function clampStepIndex(index, total) {
  if (!Number.isFinite(index) || total <= 0) return 0;
  return Math.min(total - 1, Math.max(0, Math.trunc(index)));
}

// 每步 target 是要高亮的元素 selector（找不到就只顯示說明卡，不出錯）。
export const ONBOARDING_STEPS = [
  {
    id: 'welcome',
    target: '.tabs',
    title: '👋 歡迎來到 Battle Spirits',
    body: '這是粉絲自製的線上對戰版：查卡、組牌、打 AI 或跟朋友連線對戰都在這一頁。花 30 秒認識主要功能，隨時可按「跳過」。',
  },
  {
    id: 'cards',
    target: '[data-tab="cards"]',
    title: '🔍 卡片資料庫',
    body: '搜尋上萬張卡：卡名、效果關鍵字（例如「破壞」「抽牌」）、顏色、稀有度，還能用費用與 BP 範圍滑桿縮小範圍。點卡就能快速加入正在編輯的卡組，長按放大看效果。',
  },
  {
    id: 'deck',
    target: '[data-tab="deck"]',
    title: '🗂️ 卡組編輯',
    body: '在這裡建立或匯入卡組，也有一鍵套用的預組範本。先選一副卡組，再回卡片資料庫點卡加入，費用曲線與合法性檢查會即時更新。',
  },
  {
    id: 'play',
    target: '[data-tab="play"]',
    title: '⚔️ 對戰',
    body: '單機打 AI、每日挑戰、故事模式，或開房跟朋友連線對戰都在這裡。第一次玩：進對戰頁最上方按「🎮 第一次玩：教學對局」，或「⚔️ 快速對電腦」直接開打（首局自動簡單 AI＋步驟引導）。',
  },
  {
    id: 'stats-friends',
    target: '[data-tab="stats"]',
    title: '📊 戰績與好友',
    body: '戰績頁看勝率、每週任務與成就；上方「👥 好友」可以加好友、互相挑戰，「🏟️ 線上錦標賽／推播」則是賽事房與每日挑戰提醒。',
  },
  {
    id: 'tutorial',
    target: '#tutorial-btn',
    title: '📖 新手教學',
    body: '規則不熟就按「📖 新手教學」，有圖文講解加教學對局。打完第一局後，結算畫面可直接再來一場或換預組。這個導覽之後想重看，按上方「🧭 導覽」即可。祝對戰愉快！',
  },
];

let activeTour = null;

// 啟動導覽。force=true 為手動重看（不看 seen 旗標）。
// onDone(finished)：finished=true 走完、false 跳過；兩者都標記已看。
// 回傳是否真的啟動（已在導覽中或非瀏覽器環境回 false）。
export function startOnboarding({ force = false, onDone = null, storage = defaultStorage() } = {}) {
  if (typeof document === 'undefined' || activeTour) return false;
  if (!force && onboardingSeen(storage)) return false;

  let index = 0;
  let highlighted = null;

  const card = document.createElement('div');
  card.className = 'onboarding-card';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'false');
  card.setAttribute('aria-label', '新手導覽');
  card.innerHTML = `
    <div class="onboarding-progress" aria-live="polite"></div>
    <h3 class="onboarding-title"></h3>
    <p class="onboarding-body"></p>
    <div class="onboarding-actions">
      <button type="button" class="onboarding-skip">跳過</button>
      <span class="onboarding-spacer"></span>
      <button type="button" class="onboarding-prev">上一步</button>
      <button type="button" class="onboarding-next"></button>
    </div>`;
  document.body.appendChild(card);
  const progressEl = card.querySelector('.onboarding-progress');
  const titleEl = card.querySelector('.onboarding-title');
  const bodyEl = card.querySelector('.onboarding-body');
  const skipBtn = card.querySelector('.onboarding-skip');
  const prevBtn = card.querySelector('.onboarding-prev');
  const nextBtn = card.querySelector('.onboarding-next');

  function clearHighlight() {
    highlighted?.classList.remove('onboarding-highlight');
    highlighted = null;
  }

  function show() {
    index = clampStepIndex(index, ONBOARDING_STEPS.length);
    const step = ONBOARDING_STEPS[index];
    progressEl.textContent = `導覽 ${index + 1} / ${ONBOARDING_STEPS.length}`;
    titleEl.textContent = step.title;
    bodyEl.textContent = step.body;
    prevBtn.disabled = index === 0;
    nextBtn.textContent = index === ONBOARDING_STEPS.length - 1 ? '完成，開始玩' : '下一步';
    clearHighlight();
    highlighted = step.target ? document.querySelector(step.target) : null;
    if (highlighted) {
      highlighted.classList.add('onboarding-highlight');
      // 手機分頁列可橫向捲動：把被指的按鈕捲進可視範圍（不捲整頁版面）。
      highlighted.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }
  }

  function close(finished) {
    clearHighlight();
    card.remove();
    document.removeEventListener('keydown', onKeydown);
    activeTour = null;
    markOnboardingSeen(storage);
    onDone?.(finished);
  }

  function onKeydown(e) {
    if (e.key === 'Escape') close(false);
    else if (e.key === 'ArrowRight' && index < ONBOARDING_STEPS.length - 1) { index++; show(); }
    else if (e.key === 'ArrowLeft' && index > 0) { index--; show(); }
  }

  skipBtn.onclick = () => close(false);
  prevBtn.onclick = () => { index--; show(); };
  nextBtn.onclick = () => {
    if (index >= ONBOARDING_STEPS.length - 1) close(true);
    else { index++; show(); }
  };
  document.addEventListener('keydown', onKeydown);

  activeTour = { close };
  show();
  nextBtn.focus({ preventScroll: true });
  return true;
}
