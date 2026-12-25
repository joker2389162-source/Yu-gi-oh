// PWA：註冊 service worker、安裝提示、更新。
// 更新策略（修 Safari 停舊版）：註冊後主動 reg.update()，回前景與每 30 分鐘再查；
// 有新版且不在對局中就自動 skipWaiting+reload 一次，對局中才顯示「有新版，點此更新」。
//
// 安裝引導（批次21）：
// - Chromium 系：監聽 beforeinstallprompt 保存事件，頂欄「加入主畫面」
//   按鈕與底部引導卡的安裝鈕都觸發 prompt()，並等 userChoice；
//   appinstalled 後全部隱藏。
// - 已安裝（display-mode: standalone 或 iOS navigator.standalone）不顯示。
// - iOS Safari 沒有 beforeinstallprompt：顯示說明卡（分享→加入主畫面），
//   頂欄按鈕可隨時重開說明卡。
// - 引導卡可關閉並記住（localStorage），之後不再自動彈；頂欄按鈕保留
//   作為低調入口（使用者主動點才再顯示/觸發），不每次打擾。
import { offlineGuide } from './batch61Ux.js'; // 批次61 離線/PWA 引導
import { updateAction, AUTO_UPDATE_KEY } from './batch71Ux.js'; // 批次71 快取更新決策

export const APP_VERSION = 'v103-improvements101';

// 批次62：完整卡池即時狀態（app.js 載入後傳入）。null＝尚未得知，
// 離線引導先以「還沒載完」文案顯示，不誤稱完整卡池可用；
// 狀態變更時即時更新已顯示的離線引導列與安裝卡說明。
let offlinePoolComplete = null;
let offlinePoolCount = 0; // 批次63：已載入張數（離線顯示）
let offlinePoolTotal = 0;
export function getOfflinePoolComplete() { return offlinePoolComplete; }
export function getOfflinePoolStatus() {
  return { complete: offlinePoolComplete, count: offlinePoolCount, total: offlinePoolTotal };
}
export function setOfflinePoolStatus(_opts = {}) {
  const { complete = false, count = 0, total = 0 } = _opts || {};
  const safe = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : 0);
  if (safe(count)) offlinePoolCount = safe(count);
  if (safe(total)) offlinePoolTotal = safe(total);
  return setOfflinePoolComplete(complete);
}
export function setOfflinePoolComplete(complete) {
  offlinePoolComplete = complete === true;
  if (typeof document === 'undefined') return offlinePoolComplete;
  const bar = document.getElementById('pwa-offline-guide');
  if (bar) bar.textContent = offlineGuide({
    online: navigator.onLine !== false,
    standalone: isStandaloneDisplay({
      matchMediaMatches: typeof window.matchMedia === 'function'
        && window.matchMedia('(display-mode: standalone)').matches,
      navigatorStandalone: window.navigator?.standalone === true,
    }),
    poolComplete: offlinePoolComplete, poolCount: offlinePoolCount, poolTotal: offlinePoolTotal,
  });
  // 安裝卡說明只在離線時受卡池狀態影響（online 分支不看 poolComplete），
  // 離線時才覆寫，避免蓋掉 iOS/安裝專屬文案。
  const desc = document.querySelector('#pwa-install-card .pwa-install-desc');
  if (desc && navigator.onLine === false) desc.textContent = offlineGuide({
    online: false,
    poolComplete: offlinePoolComplete, poolCount: offlinePoolCount, poolTotal: offlinePoolTotal,
  });
  return offlinePoolComplete;
}

// 批次44：版本比對純函式。實測曾等 6 分鐘仍舊版：SW script 被 HTTP
// 快取、檢查間隔 30 分鐘太久。改 updateViaCache:'none'＋5 分鐘檢查
// ＋回前景/focus/online 立即查＋主動抓伺服器 pwa.js 版本號比對，
// 伺服器較新就顯示明顯橫幅（不在對局中自動更新）。
export const UPDATE_CHECK_MS = 2 * 60 * 1000; // 批次71：2 分鐘（原5）
export function parseAppVersion(text) {
  const m = String(text || '').match(/v(\d+)-improvements(\d+)/);
  return m ? { shell: Number(m[1]), batch: Number(m[2]), label: m[0] } : null;
}
export function isNewerVersion(remote, local = APP_VERSION) {
  const r = typeof remote === 'string' ? parseAppVersion(remote) : remote;
  const l = typeof local === 'string' ? parseAppVersion(local) : local;
  if (!r || !l) return false;
  return r.shell > l.shell || (r.shell === l.shell && r.batch > l.batch);
}

export const INSTALL_DISMISS_KEY = 'bs_pwa_install_dismissed_v1';

export function shouldAutoApplyUpdate({ inBattle = false, hasWaiting = false } = {}) {
  return !!hasWaiting && !inBattle;
}

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadInstallDismissed(storage = defaultStorage()) {
  try {
    return storage?.getItem(INSTALL_DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveInstallDismissed(storage = defaultStorage()) {
  if (!storage) return false;
  try {
    storage.setItem(INSTALL_DISMISS_KEY, '1');
    return true;
  } catch {
    return false; // 隱私模式存不下：這次關閉有效，下次可能再出現
  }
}

// 是否已以安裝版（standalone）開啟：Chromium/Android 看 display-mode，
// iOS Safari 看 navigator.standalone（舊式專有屬性）。
export function isStandaloneDisplay({ matchMediaMatches = false, navigatorStandalone = false } = {}) {
  return !!matchMediaMatches || !!navigatorStandalone;
}

// iOS Safari 判定：iPhone/iPad/iPod 的 Safari，或 iPadOS 桌面版 UA
// （Macintosh＋多點觸控＋Safari）。CriOS/FxiOS/EdgiOS 等 iOS 其他
// 瀏覽器排除（加入主畫面步驟不同，不給錯誤引導）。
export function isIosSafari({ userAgent = '', platform = '', maxTouchPoints = 0 } = {}) {
  const ua = String(userAgent || '');
  if (/CriOS|FxiOS|EdgiOS|OPiOS|YaBrowser/i.test(ua)) return false;
  if (!/Safari/i.test(ua)) return false;
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  const isIpadDesktopUa = /Macintosh/i.test(ua)
    || (platform === 'MacIntel' && Number(maxTouchPoints) > 1);
  return isIpadDesktopUa && Number(maxTouchPoints) > 1;
}

/**
 * 安裝引導 UI 狀態（純函式）：
 * 回 { banner: 'none'|'install'|'ios', topButton: boolean }
 * - 已安裝/standalone：全隱藏
 * - 有 beforeinstallprompt：可安裝；引導卡被關閉記住後只留頂欄按鈕
 * - iOS Safari：說明卡；關閉記住後只留頂欄按鈕（點了重開說明）
 * - 其他（無安裝事件的桌面瀏覽器等）：不顯示，避免給做不到的引導
 */
export function installUiState({
  standalone = false,
  installed = false,
  dismissed = false,
  hasPrompt = false,
  iosSafari = false,
} = {}) {
  if (standalone || installed) return { banner: 'none', topButton: false };
  if (hasPrompt) return { banner: dismissed ? 'none' : 'install', topButton: true };
  if (iosSafari) return { banner: dismissed ? 'none' : 'ios', topButton: true };
  return { banner: 'none', topButton: false };
}

export function initPwa() {
  const verEl = document.getElementById('app-version');
  if (verEl) verEl.textContent = `版本 ${APP_VERSION}`;
  initInstallPrompt();
  initOfflineGuide();
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((reg) => {
    const inBattle = () => document.body.classList.contains('in-battle');
    const promptUpdate = (worker, remoteLabel = '') => {
      if (document.getElementById('pwa-update-btn')) return;
      const btn = document.createElement('button');
      btn.id = 'pwa-update-btn';
      btn.type = 'button';
      btn.className = 'pwa-banner-btn pwa-banner-btn--prominent';
      btn.setAttribute('role', 'alert');
      btn.textContent = `🔄 有新版${remoteLabel ? ` ${remoteLabel}` : ''}，點此立即更新${inBattle() ? '（對局中：打完這局再按）' : ''}`;
      btn.onclick = () => {
        btn.disabled = true;
        btn.textContent = '🔄 更新中…';
        if (worker) worker.postMessage({ type: 'SKIP_WAITING' });
        // SW 沒接手（舊 SW 卡住）時 2.5 秒後直接重載：程式碼網路優先，
        // 重載就會拿到新版，不讓玩家卡在舊版。
        setTimeout(() => location.reload(), 2500);
      };
      document.body.appendChild(btn);
    };
    const handleWaiting = (worker) => {
      if (!worker || !navigator.serviceWorker.controller) return;
      if (shouldAutoApplyUpdate({ inBattle: inBattle(), hasWaiting: true })) {
        worker.postMessage({ type: 'SKIP_WAITING' });
      } else {
        promptUpdate(worker);
      }
    };
    if (reg.waiting) handleWaiting(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const worker = reg.installing;
      worker?.addEventListener('statechange', () => {
        if (worker.state === 'installed') handleWaiting(worker);
      });
    });
    // Safari 不一定在每次開頁檢查 SW 更新，主動查（批次44：5 分鐘＋
    // 回前景/focus/重新連線立即查，並比對伺服器版本號）
    const checkRemoteVersion = async () => {
      try {
        const res = await fetch(`./js/pwa.js?check=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) return;
        const remote = parseAppVersion(await res.text());
        if (remote && isNewerVersion(remote)) {
          // 批次71：對局外不等 SW waiting/使用者點擊，直接自動重載
          // （JS/CSS 已改 no-cache+ETag，重載必拿新版）；同版本只試一次。
          let tried = '';
          try { tried = sessionStorage.getItem(AUTO_UPDATE_KEY) || ''; } catch { /* 隱私模式 */ }
          const act = updateAction({
            remoteNewer: true, inBattle: inBattle(),
            hasWaiting: !!reg.waiting, alreadyTried: tried === remote.label,
          });
          if (act === 'skip-waiting') reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          else if (act === 'auto-reload') {
            try { sessionStorage.setItem(AUTO_UPDATE_KEY, remote.label); } catch { /* 同上 */ }
            location.reload();
          } else promptUpdate(reg.waiting, remote.label);
        }
      } catch { /* 離線：下次再查 */ }
    };
    const checkUpdate = () => { reg.update().catch(() => {}); checkRemoteVersion(); };
    checkUpdate();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') checkUpdate();
    });
    window.addEventListener('focus', checkUpdate);
    window.addEventListener('pageshow', checkUpdate);
    window.addEventListener('online', checkUpdate);
    setInterval(checkUpdate, UPDATE_CHECK_MS);
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloading) return;
      reloading = true;
      location.reload();
    });
  }).catch(() => { /* 非 https/localhost 等情況：無離線支援，遊戲照常 */ });
}

// 安裝引導 DOM 接線：頂欄按鈕（index.html #pwa-install-top-btn）＋
// 底部引導卡（動態建立）。狀態判定全走 installUiState 純函式。
function initInstallPrompt() {
  let deferredPrompt = null;
  let installed = false;
  let forceShowCard = false; // 使用者主動點頂欄按鈕（iOS 重看說明）

  const standaloneNow = () => isStandaloneDisplay({
    matchMediaMatches: typeof window.matchMedia === 'function'
      && window.matchMedia('(display-mode: standalone)').matches,
    navigatorStandalone: window.navigator?.standalone === true,
  });
  const iosSafariNow = () => isIosSafari({
    userAgent: window.navigator?.userAgent || '',
    platform: window.navigator?.platform || '',
    maxTouchPoints: window.navigator?.maxTouchPoints || 0,
  });

  function removeCard() {
    document.getElementById('pwa-install-card')?.remove();
  }

  function render() {
    const dismissed = loadInstallDismissed() && !forceShowCard;
    const state = installUiState({
      standalone: standaloneNow(),
      installed,
      dismissed,
      hasPrompt: !!deferredPrompt,
      iosSafari: iosSafariNow(),
    });
    const topBtn = document.getElementById('pwa-install-top-btn');
    if (topBtn) topBtn.hidden = !state.topButton;
    removeCard();
    if (state.banner === 'none') return;
    const card = document.createElement('div');
    card.id = 'pwa-install-card';
    card.className = 'pwa-install-card';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', '加入主畫面');
    if (state.banner === 'ios') {
      card.innerHTML = `
        <strong>📱 加入主畫面，離線也能打 AI</strong>
        <p class="pwa-install-desc">${offlineGuide({ online: navigator.onLine !== false, iosSafari: true, poolComplete: offlinePoolComplete === true, poolCount: offlinePoolCount, poolTotal: offlinePoolTotal })}</p>
        <ol class="pwa-install-steps">
          <li>點 Safari 下方（或上方）的「分享」按鈕 <span aria-hidden="true">⎋</span></li>
          <li>往下找，點「加入主畫面」</li>
          <li>點右上角「新增」，桌面就會出現 Battle Spirits 圖示</li>
        </ol>
        <div class="pwa-install-actions">
          <button type="button" id="pwa-install-dismiss">知道了，不要再提醒</button>
        </div>`;
    } else {
      card.innerHTML = `
        <strong>📱 安裝到主畫面（離線可打 AI）</strong>
        <p class="pwa-install-desc">${offlineGuide({ online: navigator.onLine !== false, hasPrompt: true, poolComplete: offlinePoolComplete === true, poolCount: offlinePoolCount, poolTotal: offlinePoolTotal })}</p>
        <div class="pwa-install-actions">
          <button type="button" id="pwa-install-btn" class="pwa-install-primary">加入主畫面</button>
          <button type="button" id="pwa-install-dismiss">不要再提醒</button>
        </div>`;
    }
    document.body.appendChild(card);
    card.querySelector('#pwa-install-dismiss')?.addEventListener('click', () => {
      saveInstallDismissed();
      forceShowCard = false;
      render(); // 卡片消失，頂欄按鈕保留（主動點才再顯示）
    });
    card.querySelector('#pwa-install-btn')?.addEventListener('click', () => {
      triggerInstallPrompt();
    });
  }

  async function triggerInstallPrompt() {
    if (!deferredPrompt) {
      // iOS：沒有系統安裝彈窗，重開說明卡
      forceShowCard = true;
      render();
      return;
    }
    const promptEvent = deferredPrompt;
    deferredPrompt = null; // prompt() 只能用一次，先清掉避免重複觸發
    removeCard();
    try {
      promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice?.outcome === 'dismissed') {
        // 使用者拒絕系統安裝窗：記住不再自動彈（頂欄按鈕等下次
        // beforeinstallprompt 事件再出現，不給按了沒反應的按鈕）
        saveInstallDismissed();
      }
    } catch { /* prompt 失敗（已用過/瀏覽器拒絕）：靜默，頂欄按鈕隨狀態隱藏 */ }
    forceShowCard = false;
    render();
  }

  document.getElementById('pwa-install-top-btn')
    ?.addEventListener('click', () => triggerInstallPrompt());

  window.addEventListener('beforeinstallprompt', (ev) => {
    ev.preventDefault(); // 擋下瀏覽器預設迷你提示，改用站內引導
    deferredPrompt = ev;
    render();
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    deferredPrompt = null;
    forceShowCard = false;
    render(); // 卡片與頂欄按鈕全部隱藏
  });
  render(); // iOS Safari 一進站就依狀態顯示（已關閉記住則只留頂欄按鈕）
}

// 批次61：離線/恢復連線時顯示一行引導（離線能玩什麼、什麼要等網路），
// 8 秒後自動消失，不擋操作（pointer-events 由 CSS 關閉）。
function initOfflineGuide() {
  const show = () => {
    document.getElementById('pwa-offline-guide')?.remove();
    const el = document.createElement('div');
    el.id = 'pwa-offline-guide';
    el.className = 'pwa-offline-guide';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.textContent = offlineGuide({
      online: navigator.onLine !== false,
      standalone: isStandaloneDisplay({
        matchMediaMatches: typeof window.matchMedia === 'function'
          && window.matchMedia('(display-mode: standalone)').matches,
        navigatorStandalone: window.navigator?.standalone === true,
      }),
      poolComplete: offlinePoolComplete === true,
    });
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 8000);
  };
  window.addEventListener('offline', show);
  window.addEventListener('online', show);
  if (navigator.onLine === false) show(); // 離線開啟（主畫面 App）立即說明
}
