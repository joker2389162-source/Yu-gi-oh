// 卡圖預載策略（批次8 效能）：對局開始先把雙方牌組的卡圖在背景載好，
// 打牌/攔截時卡圖直接從瀏覽器快取出現，不再一張張等官方圖片伺服器。
//
// 策略：
// - 本機對局：開局預載雙方牌組全部卡圖（去重後約 20–30 張）。
// - 線上對局：只知道自己牌組，先預載自己的；對手卡在 state 出現
//   （場上/手牌公開資訊）時再補載，同一張只載一次（全域去重集合）。
// - 並發依網路調整（批次16）：4G/未知 6、3G 3，不跟對局 WebSocket/
//   其他資源搶頻寬；預載圖 fetchPriority=low，正式顯示的卡圖優先。
//   省流量模式（Save-Data）或 2G 網路直接跳過預載，卡圖照常 lazy 載入。
// - 預載過的卡圖由 SW runtime cache（bs-card-art-v1）留住，跨對局/重開
//   頁面直接命中快取（見 client/sw.js）。
// - 純函式（收集 URL/是否預載）與 Image 載入分離，方便 Node 測試。

export const ART_PRELOAD_CONCURRENCY = 6;
const MAX_REMEMBERED_URLS = 600; // 去重集合上限，避免長 session 無限成長
const seenUrls = new Set();
let activeLoads = 0;
const pendingQueue = [];

// 是否值得預載：省流量/慢速網路跳過（connection 為 navigator.connection）。
export function shouldPreloadArt(connection) {
  if (!connection) return true;
  if (connection.saveData) return false;
  if (['slow-2g', '2g'].includes(connection.effectiveType)) return false;
  return true;
}

// 預載並發數：慢網路少開幾條，免得卡圖預載塞住對局訊息與正式卡圖。
export function preloadConcurrencyFor(connection) {
  if (!shouldPreloadArt(connection)) return 0;
  if (connection?.effectiveType === '3g') return 3;
  return ART_PRELOAD_CONCURRENCY;
}

function artUrlOf(db, cardId) {
  if (!cardId || !db?.hasCard?.(cardId)) return null;
  return db.getCard(cardId).image || null;
}

// 牌組（{main:[{id,qty}]}）的卡圖 URL 清單（去重、查不到的卡跳過）。
export function collectDeckArtUrls(decks, db) {
  const urls = new Set();
  for (const deck of Array.isArray(decks) ? decks : [decks]) {
    for (const entry of deck?.main || []) {
      const url = artUrlOf(db, entry.id);
      if (url) urls.add(url);
    }
    const contractUrl = artUrlOf(db, deck?.contractCardId);
    if (contractUrl) urls.add(contractUrl);
  }
  return [...urls];
}

// 對局 state 裡看得到的卡圖：雙方場上（含合體 Brave）＋自己手牌
// （對手手牌是 null 遮蔽，自然跳過）。線上補載對手新出現的卡用。
export function collectStateArtUrls(state, db) {
  const urls = new Set();
  for (const player of state?.players || []) {
    for (const inst of player?.field || []) {
      const url = artUrlOf(db, inst?.cardId);
      if (url) urls.add(url);
      for (const braved of inst?.bravedWith || []) {
        const braveUrl = artUrlOf(db, braved?.cardId);
        if (braveUrl) urls.add(braveUrl);
      }
    }
    for (const cardId of player?.hand || []) {
      const url = artUrlOf(db, cardId);
      if (url) urls.add(url);
    }
  }
  return [...urls];
}

let queueConcurrency = ART_PRELOAD_CONCURRENCY;
function pumpQueue(ImageClass) {
  while (activeLoads < queueConcurrency && pendingQueue.length) {
    const url = pendingQueue.shift();
    activeLoads++;
    const img = new ImageClass();
    const done = () => { activeLoads--; pumpQueue(ImageClass); };
    img.onload = done;
    img.onerror = done; // 載不到就放棄，正式顯示時走既有 onerror 佔位卡框
    img.referrerPolicy = 'no-referrer'; // 與 cardView 顯示時一致（官方防盜連結）
    img.decoding = 'async';
    try { img.fetchPriority = 'low'; } catch { /* 舊瀏覽器忽略 */ }
    img.src = url;
  }
}

// 背景預載一批 URL。回傳實際排入佇列的張數（已載過/不預載回 0）。
export function preloadCardArt(urls, { connection, ImageClass } = {}) {
  const Img = ImageClass || (typeof Image !== 'undefined' ? Image : null);
  if (!Img) return 0;
  const conn = connection !== undefined
    ? connection
    : (typeof navigator !== 'undefined' ? navigator.connection : null);
  if (!shouldPreloadArt(conn)) return 0;
  queueConcurrency = preloadConcurrencyFor(conn) || ART_PRELOAD_CONCURRENCY;
  let queued = 0;
  for (const url of urls || []) {
    if (!url || seenUrls.has(url)) continue;
    if (seenUrls.size >= MAX_REMEMBERED_URLS) seenUrls.clear();
    seenUrls.add(url);
    pendingQueue.push(url);
    queued++;
  }
  if (queued) pumpQueue(Img);
  return queued;
}

export function preloadDeckArt(decks, db, options) {
  return preloadCardArt(collectDeckArtUrls(decks, db), options);
}

export function preloadStateArt(state, db, options) {
  return preloadCardArt(collectStateArtUrls(state, db), options);
}

// 測試/除錯用：目前記住的已預載 URL 數與佇列長度。
export function artPreloadStats() {
  return { remembered: seenUrls.size, queued: pendingQueue.length, active: activeLoads };
}
