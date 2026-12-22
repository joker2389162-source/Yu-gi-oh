// PWA：註冊 service worker、安裝提示、更新。
// 更新策略（修 Safari 停舊版）：註冊後主動 reg.update()，回前景與每 30 分鐘再查；
// 有新版且不在對局中就自動 skipWaiting+reload 一次，對局中才顯示「有新版，點此更新」。
export const APP_VERSION = 'v12-improvements10';

export function shouldAutoApplyUpdate({ inBattle = false, hasWaiting = false } = {}) {
  return !!hasWaiting && !inBattle;
}

export function initPwa() {
  const verEl = document.getElementById('app-version');
  if (verEl) verEl.textContent = `版本 ${APP_VERSION}`;
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    const inBattle = () => document.body.classList.contains('in-battle');
    const promptUpdate = (worker) => {
      if (!worker || document.getElementById('pwa-update-btn')) return;
      const btn = document.createElement('button');
      btn.id = 'pwa-update-btn';
      btn.type = 'button';
      btn.className = 'pwa-banner-btn';
      btn.textContent = '🔄 有新版，點此更新（對局中請打完再按）';
      btn.onclick = () => worker.postMessage({ type: 'SKIP_WAITING' });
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
    // Safari 不一定在每次開頁檢查 SW 更新，主動查
    const checkUpdate = () => reg.update().catch(() => {});
    checkUpdate();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') checkUpdate();
    });
    setInterval(checkUpdate, 30 * 60 * 1000);
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloading) return;
      reloading = true;
      location.reload();
    });
  }).catch(() => { /* 非 https/localhost 等情況：無離線支援，遊戲照常 */ });

  let deferredPrompt = null;
  window.addEventListener('beforeinstallprompt', (ev) => {
    ev.preventDefault();
    deferredPrompt = ev;
    if (document.getElementById('pwa-install-btn')) return;
    const btn = document.createElement('button');
    btn.id = 'pwa-install-btn';
    btn.type = 'button';
    btn.className = 'pwa-banner-btn';
    btn.textContent = '📱 安裝到主畫面（離線可打 AI）';
    btn.onclick = async () => {
      btn.remove();
      deferredPrompt?.prompt();
      await deferredPrompt?.userChoice.catch(() => {});
      deferredPrompt = null;
    };
    document.body.appendChild(btn);
  });
  window.addEventListener('appinstalled', () => {
    document.getElementById('pwa-install-btn')?.remove();
  });
}
