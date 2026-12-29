// Service Worker：PWA 離線支援。
// 策略：
// - install 預快取 app shell（HTML/CSS/JS 模組/引擎）＋精簡標準賽卡包與小資料檔，
//   離線可開、可組牌、可打 AI（標準/示範預組）。
// - 批次40 預快取瘦身：戰績/每日謎題/推播/分享圖/排行榜等選配入口
//   模組移出 install 預快取，改由 fetch handler runtime cache 在第一
//   次線上使用時存入，之後離線照常可用。首屏＋對戰＋組牌＋教學的
//   靜態相依圖（含 playUI 相依的 friends/tournament/coop 等）維持
//   預快取，離線首次開局不缺模組。
// - 完整卡池 cards.json（26MB）與翻譯覆寫不進 SW 快取，仍由 dataLoader 的
//   Cache API（bs-data-v1）stale-while-revalidate 管理，兩者不衝突；
//   SW 對這兩個檔直接放行不攔截。
// - 卡圖（批次16）：跨來源官方圖片（www.battlespirits.com/images/cardlist/）
//   走 runtime cache stale-while-revalidate（bs-card-art-v1，上限 200 張
//   FIFO 清理）：看過/預載過的卡圖跨對局、重開頁面直接命中，背景再更新；
//   離線也能顯示快取過的卡圖，未快取的走既有 onerror 佔位卡框。
//   跨來源 no-cors 回應是 opaque，瀏覽器配額計算較膨脹，所以上限刻意
//   壓在 200 張，避免擠掉 shell/data 快取。
// - 更新：改版時 bump SHELL_CACHE 版本；不在對局中自動套用（pwa.js），對局中等使用者點「更新」
//   （client/js/pwa.js 顯示提示）才 skipWaiting，避免對局中被換版。
//   activate 時清掉舊版 bs-shell-* 快取，不動 bs-data-v1。
const SHELL_CACHE = 'bs-shell-v123';
const PRECACHE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/style.css',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './js/app.js',
  './js/accessibility.js',
  './js/achievements.js',
  './js/battlefield.js',
  './js/boardFx.js',
  './js/boardUx.js',
  './js/softLock.js',
  './js/entryGuard.js',
  './js/journeyUx.js',
  './js/settingsPanel.js',
  './js/safeRender.js',
  './js/batch52Ux.js',
  './js/batch53Ux.js',
  './js/batch54Ux.js',
  './js/batch55Ux.js',
  './js/batch56Ux.js',
  './js/batch57Ux.js',
  './js/batch58Ux.js',
  './js/batch59Ux.js',
  './js/batch60Ux.js',
  './js/batch61Ux.js',
  './js/batch62Ux.js',
  './js/batch63Ux.js',
  './js/batch64Ux.js',
  './js/batch65Ux.js',
  './js/batch66Ux.js',
  './js/batch67Ux.js',
  './js/batch68Ux.js',
  './js/batch69Ux.js',
  './js/batch70Ux.js',
  './js/batch71Ux.js',
  './js/batch72Ux.js',
  './js/batch73Ux.js',
  './js/cardArtPreload.js',
  './js/cardView.js',
  './js/cardsUI.js',
  './js/dataLoader.js',
  './js/deckStore.js',
  './js/deckSyncClient.js',
  './js/dailyChallenge.js',
  './js/collection.js',
  './js/story.js',
  './js/deckTemplates.js',
  './js/dailyNotify.js',
  './js/deckSim.js',
  './js/deckUI.js',
  './js/matchRecords.js',
  './js/netClient.js',
  './js/playUI.js',
  './js/resumeSlots.js',
  './js/profile.js',
  './js/profileCore.js',
  './js/pwa.js',
  './js/replay.js',
  './js/season.js',
  './js/serverUrl.js',
  './js/sound.js',
  './js/tutorial.js',
  './js/tutorialChapter2.js',
  './js/tutorialChapter3.js',
  './js/onboarding.js',
  './js/matchRecommend.js',
  './js/matchTimer.js',
  './js/passPlay.js',
  './js/deckHistory.js',
  './js/guidedTutorial.js',
  './js/diagnostics.js',
  './js/rulesAudit.js',
  './js/poolStatus.js',
  './js/starterCatalog.js',
  './js/friends.js',
  './js/qrShare.js',
  './js/tournament.js',
  './js/deckRecommend.js',
  './js/weeklyPass.js',
  './js/deckEditorPlus.js',
  './js/weeklyEvent.js',
  './js/coop.js',
  './js/emote.js',
  './js/deckFix.js',
  '../shared/engine/ai.js',
  '../shared/engine/cardDatabase.js',
  '../shared/engine/chat.js',
  '../shared/engine/deckAnalysis.js',
  '../shared/engine/deckCode.js',
  '../shared/engine/deckSync.js',
  '../shared/engine/effects.js',
  '../shared/engine/format.js',
  '../shared/engine/game.js',
  '../shared/engine/profileSync.js',
  '../shared/engine/rank.js',
  '../shared/engine/rules.js',
  '../shared/data/cards-standard.json',
  '../shared/data/sets.json',
  '../shared/data/banlist.json',
  '../shared/data/starters.json',
  '../shared/data/symbols.json',
];
// 由 dataLoader Cache API 管理的大檔，SW 不攔截
const PASSTHROUGH = ['/shared/data/cards.json', '/shared/data/text-zh-overrides.json', '/shared/data/name-zh-overrides.json'];

// 卡圖 runtime cache（批次16）：只收官方卡圖路徑，其他跨來源一律放行。
const CARD_ART_CACHE = 'bs-card-art-v1';
const CARD_ART_MAX_ENTRIES = 1200; // 批次35：預組擴充至68副，離線包去重卡圖大增＋對局補載餘裕
function isCardArtUrl(url) {
  return (url.hostname === 'www.battlespirits.com' || url.hostname === 'battlespirits.com')
    && url.pathname.startsWith('/images/cardlist/')
    && /\.(?:webp|png|jpg|jpeg)$/i.test(url.pathname);
}
// 超過上限時從最舊的開始刪（cache.keys() 依寫入順序），回傳刪掉張數。
async function trimCardArtCache(cache, maxEntries = CARD_ART_MAX_ENTRIES) {
  const keys = await cache.keys();
  const excess = keys.length - maxEntries;
  if (excess <= 0) return 0;
  await Promise.all(keys.slice(0, excess).map((k) => cache.delete(k)));
  return excess;
}
async function cardArtStaleWhileRevalidate(request) {
  const cache = await caches.open(CARD_ART_CACHE);
  const hit = await cache.match(request);
  const network = fetch(request)
    .then(async (res) => {
      // opaque（status 0，no-cors 卡圖）與 ok 都存；錯誤回應不存。
      if (res.ok || res.type === 'opaque') {
        await cache.put(request, res.clone());
        await trimCardArtCache(cache);
      }
      return res;
    })
    .catch(() => hit);
  return hit || network;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(PRECACHE)),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k.startsWith('bs-shell-') && k !== SHELL_CACHE)
          .map((k) => caches.delete(k)),
      ))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET') return;
  // 批次119：PixiJS 場地代理卡圖（wsrv.nl，可讀回應）runtime cache，
  // 離線也能顯示看過的場地紋理；失敗由 Pixi 層 fallback 自製卡面。
  if (url.hostname === 'wsrv.nl') {
    event.respondWith(cardArtStaleWhileRevalidate(event.request));
    return;
  }
  // 官方卡圖（跨來源）：runtime cache SWR（批次16）。
  if (isCardArtUrl(url)) {
    event.respondWith(cardArtStaleWhileRevalidate(event.request));
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (PASSTHROUGH.some((p) => url.pathname.endsWith(p))) return;

  if (event.request.mode === 'navigate') {
    // 導覽：網路優先（拿新版 HTML），離線退回快取的 index.html
    event.respondWith(
      fetch(event.request).catch(() => caches.match('./index.html')),
    );
    return;
  }
  // 程式碼（JS/CSS/HTML）：網路優先，避免新 HTML 配舊 JS 的版本混雜（Safari 停舊版主因）；
  // 離線退回快取。其他靜態資源 stale-while-revalidate。
  const isCode = /\.(?:js|css|html)$/.test(url.pathname);
  event.respondWith(
    caches.open(SHELL_CACHE).then(async (cache) => {
      const hit = await cache.match(event.request);
      // 批次44：程式碼繞過 HTTP 快取（no-cache 重新驗證），部署後不再吃舊 JS
      const network = fetch(event.request, isCode ? { cache: 'no-cache' } : undefined)
        .then((res) => {
          if (res.ok) cache.put(event.request, res.clone());
          return res;
        })
        .catch(() => hit);
      return isCode ? network : (hit || network);
    }),
  );
});

// Web Push（批次13）：伺服器推播每日挑戰提醒。payload 為 JSON
// {title, body, url, tag}；解析失敗退回預設文案（userVisibleOnly
// 訂閱必須顯示通知，不能靜默吞掉）。
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    try { data = { body: event.data.text() }; } catch { data = {}; }
  }
  const title = data.title || '📅 Battle Spirits 每日挑戰';
  const options = {
    body: data.body || '今日挑戰提醒：來打一場維持連勝！',
    icon: './icons/icon-192.png',
    badge: './icons/icon-192.png',
    tag: data.tag || 'bs-daily-challenge',
    data: { url: data.url || './index.html' },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

// 點通知：聚焦既有分頁並導向目標，否則開新分頁。
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || './index.html', self.location.href).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          if ('navigate' in client) client.navigate(target).catch(() => {});
          return client.focus();
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});

// 訂閱被瀏覽器輪換：用舊金鑰重新訂閱，並通知開著的分頁把新訂閱
// 回報伺服器（pushNotify.syncPushSubscription 開頁時也會補同步）。
self.addEventListener('pushsubscriptionchange', (event) => {
  const key = event.oldSubscription?.options?.applicationServerKey;
  event.waitUntil(
    self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
      .then(() => self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
      .then((clients) => {
        for (const client of clients) client.postMessage({ type: 'bs-push-subscription-changed' });
      })
      .catch(() => { /* 下次開頁 syncPushSubscription 會重新訂閱 */ }),
  );
});
