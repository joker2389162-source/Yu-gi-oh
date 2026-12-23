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

// ---- 卡圖離線包（批次20）：預載全部預組卡圖供離線對戰 ----
// 收集 standard+eternal+demo 全部預組的卡圖 URL（去重），逐張以
// Image 載入——請求被 SW 攔截進 bs-card-art-v1 runtime cache，之後
// 離線開局卡圖直接命中快取。示範預組卡無官方卡圖（image=null，
// 本來就畫佔位卡框），不列入下載。eternal 預組卡不在精簡卡包內，
// 完整卡池背景載入完成前收集不到（missingCardIds 會列出），UI 應
// 提示等載入完成再下載，否則只下載到 standard 部分。
// 注意 SW 快取上限：現行 bs-card-art-v1 上限 200 張 FIFO，全部預組
// 去重後 213 張（standard 86 + eternal 127，2026-12 資料），超過
// 上限時最舊的會被修剪、離線包不完整——需主代理把 sw.js 的
// CARD_ART_MAX_ENTRIES 提高到 400（離線包 213 + 對局補載餘裕），
// 並把 deckHealthShare.js 加入 PRECACHE、Bump SHELL_CACHE。
export const OFFLINE_ART_PACK_KEY = 'bs_offline_art_pack_v1';
export const OFFLINE_ART_GROUPS = ['standard', 'eternal', 'demo'];

/**
 * 收集預組離線包清單（純函式）：starters 為預組陣列（或 {starters}）。
 * 回傳 { urls（去重）, totalCards（去重卡數，含無圖/查不到）,
 *        missingCardIds（db 查不到或無卡圖的卡 id，去重排序）,
 *        byGroup: { [group]: { decks, cards, urls, missing } } }。
 */
export function collectStarterArtPack(starters, db, { groups = OFFLINE_ART_GROUPS } = {}) {
  const list = (Array.isArray(starters) ? starters : starters?.starters || [])
    .filter((s) => s && groups.includes(s.group));
  const urls = new Set();
  const cardIds = new Set();
  const missing = new Set();
  const byGroup = {};
  for (const group of groups) byGroup[group] = { decks: 0, cards: new Set(), urls: new Set(), missing: new Set() };
  for (const deck of list) {
    const bucket = byGroup[deck.group];
    bucket.decks++;
    const ids = [...(deck.main || []).map((e) => e?.id), deck.contractCardId].filter(Boolean);
    for (const id of ids) {
      cardIds.add(id);
      bucket.cards.add(id);
      const url = artUrlOf(db, id);
      if (url) {
        urls.add(url);
        bucket.urls.add(url);
      } else {
        missing.add(id);
        bucket.missing.add(id);
      }
    }
  }
  return {
    urls: [...urls],
    totalCards: cardIds.size,
    missingCardIds: [...missing].sort(),
    byGroup: Object.fromEntries(Object.entries(byGroup).map(([group, b]) => [group, {
      decks: b.decks, cards: b.cards.size, urls: b.urls.size, missing: b.missing.size,
    }])),
  };
}

// 全部預組卡圖 URL 清單（去重；查不到/無圖的卡跳過，細節見 collectStarterArtPack）。
export function collectStarterArtUrls(starters, db, options) {
  return collectStarterArtPack(starters, db, options).urls;
}

function defaultPackStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** 讀離線包完成狀態：{ status, total, loaded, failed, completedAt } 或 null。 */
export function loadOfflineArtPackState(storage = defaultPackStorage()) {
  if (!storage) return null;
  try {
    const parsed = JSON.parse(storage.getItem(OFFLINE_ART_PACK_KEY) || 'null');
    if (!parsed || typeof parsed !== 'object') return null;
    if (!['complete', 'partial', 'cancelled'].includes(parsed.status)) return null;
    return {
      status: parsed.status,
      total: Math.max(0, Math.floor(Number(parsed.total) || 0)),
      loaded: Math.max(0, Math.floor(Number(parsed.loaded) || 0)),
      failed: Math.max(0, Math.floor(Number(parsed.failed) || 0)),
      completedAt: Number.isFinite(parsed.completedAt) && parsed.completedAt > 0
        ? Math.floor(parsed.completedAt) : null,
    };
  } catch {
    return null;
  }
}

export function saveOfflineArtPackState(state, storage = defaultPackStorage()) {
  const clean = loadOfflineArtPackState({
    getItem: () => JSON.stringify(state),
  });
  if (storage && clean) {
    try { storage.setItem(OFFLINE_ART_PACK_KEY, JSON.stringify(clean)); } catch { /* 配額滿不擋下載 */ }
  }
  return clean;
}

function loadArtImage(url, ImageClass) {
  return new Promise((resolve, reject) => {
    const img = new ImageClass();
    img.onload = () => resolve(url);
    img.onerror = () => reject(new Error(`卡圖載入失敗：${url}`));
    img.referrerPolicy = 'no-referrer'; // 與顯示時一致，SW 才攔得到同一請求
    img.decoding = 'async';
    try { img.fetchPriority = 'low'; } catch { /* 舊瀏覽器忽略 */ }
    img.src = url;
  });
}

/**
 * 下載離線包：urls 為 URL 陣列或 collectStarterArtPack 回傳物件。
 * options：onProgress({total,done,loaded,failed,remaining,pct,status})
 * 初始與每張完成時回報；signal 為 {aborted}（AbortSignal 亦可）取消
 * ——取消後不再派新工作，進行中的載完即停，回傳 status:'cancelled'；
 * concurrency 並發上限（預設依網路 preloadConcurrencyFor，明確下載
 * 不受 Save-Data 阻擋、但慢網路自動降並發）；loadImage 可注入（測試）；
 * storage/now 供完成狀態寫入（complete/partial/cancelled 都存張數與
 * 時間，partial/cancelled 可重按續下載，已快取的會快速命中）。
 * 回傳 { status, total, loaded, failed, completedAt }。
 */
export async function downloadOfflineArtPack(urlsOrPack, {
  onProgress, signal, concurrency, ImageClass, loadImage,
  connection, storage = defaultPackStorage(), now = Date.now,
} = {}) {
  const rawUrls = Array.isArray(urlsOrPack) ? urlsOrPack : urlsOrPack?.urls;
  const urls = [...new Set((rawUrls || []).filter((u) => typeof u === 'string' && u))];
  const total = urls.length;
  const conn = connection !== undefined
    ? connection
    : (typeof navigator !== 'undefined' ? navigator.connection : null);
  const limit = Math.max(1, Math.min(12, Math.floor(concurrency)
    || preloadConcurrencyFor(conn) || 3));
  const Img = ImageClass || (typeof Image !== 'undefined' ? Image : null);
  const load = loadImage || (Img ? (url) => loadArtImage(url, Img) : null);

  let loaded = 0;
  let failed = 0;
  let next = 0;
  const report = (status) => {
    const done = loaded + failed;
    onProgress?.({
      total, done, loaded, failed,
      remaining: total - done,
      pct: total ? Math.round((done / total) * 100) : 100,
      status,
    });
  };
  report('downloading');

  if (!load && total) {
    failed = total; // 無 Image 環境：整包失敗，不假裝成功
  } else {
    const worker = async () => {
      while (next < total && !signal?.aborted) {
        const url = urls[next++];
        try {
          await load(url);
          loaded++;
          // 記入預載去重集合，開局 preload 不重複排同一張。
          if (seenUrls.size >= MAX_REMEMBERED_URLS) seenUrls.clear();
          seenUrls.add(url);
        } catch {
          failed++;
        }
        report(signal?.aborted ? 'cancelled' : 'downloading');
      }
    };
    await Promise.all(Array.from({ length: Math.min(limit, total) }, worker));
  }

  const status = signal?.aborted && loaded + failed < total
    ? 'cancelled'
    : failed > 0 ? 'partial' : 'complete';
  const result = { status, total, loaded, failed, completedAt: now() };
  saveOfflineArtPackState(result, storage);
  report(status);
  return result;
}

/**
 * 可取消的下載入口（UI 按鈕用）：回傳 { promise, cancel }。
 * cancel 後 promise 以 status:'cancelled' 完成（不 reject）。
 */
export function startOfflineArtPackDownload(urlsOrPack, options = {}) {
  const signal = { aborted: false };
  const promise = downloadOfflineArtPack(urlsOrPack, { ...options, signal });
  return { promise, cancel: () => { signal.aborted = true; } };
}
