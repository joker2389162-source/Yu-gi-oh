// PWA：註冊 service worker、安裝提示、更新提示。
// 需要 https 或 localhost；不支援的瀏覽器靜默略過，遊戲照常。
// 離線能力：app shell＋精簡標準賽卡包預快取，離線可開可打 AI；
// 卡圖（官方跨來源）與連線對戰/雲端同步需要網路，離線退回佔位卡框。

export function initPwa() {
  if (!('serviceWorker' in navigator)) return;
  // file:// 或非 secure context 註冊會失敗，catch 掉不影響遊戲
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    const promptUpdate = (worker) => {
      if (!worker || document.getElementById('pwa-update-btn')) return;
      const btn = document.createElement('button');
      btn.id = 'pwa-update-btn';
      btn.type = 'button';
      btn.className = 'pwa-banner-btn';
      btn.textContent = '🔄 有新版本，點此更新（對局中請打完再按）';
      btn.onclick = () => {
        worker.postMessage({ type: 'SKIP_WAITING' });
      };
      document.body.appendChild(btn);
    };
    if (reg.waiting && navigator.serviceWorker.controller) promptUpdate(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const worker = reg.installing;
      worker?.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) {
          promptUpdate(worker);
        }
      });
    });
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloading) return;
      reloading = true;
      location.reload();
    });
  }).catch(() => { /* 非 https/localhost 等情況：無離線支援，遊戲照常 */ });

  // 安裝提示（Chrome/Android 的 beforeinstallprompt；iOS 需手動「加入主畫面」）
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
