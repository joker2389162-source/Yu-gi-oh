import { createCardDatabase } from '../../shared/engine/cardDatabase.js';

// 載入策略（手機首次開啟優化）：
// 0. 首屏關鍵資料（sets/banlist/starters/symbols/cards-standard）同一輪
//    全部平行抓取（批次8：原本精簡包等小檔抓完才開始抓，多一輪 RTT）。
// 1. 先載精簡標準賽包 cards-standard.json（389 張、約 326KB，gzip 約 37KB），
//    UI 立刻可用：搜尋/組牌/標準賽與標準/示範預組對戰都不用等完整卡池。
//    永恆賽預組（group=eternal）的卡刻意不放進精簡包（避免精簡包變大拖慢
//    首次載入），完整卡池載完前 UI 對永恆預組顯示等待提示並擋下開局/匯入。
// 2. 完整卡池 cards.json（26.75MB）背景載入，完成後合併進同一個 db 並通知 UI 重畫；
//    在那之前搜尋範圍只有標準賽包，UI 會顯示提示（db.isComplete()）。
// 3. 所有資料檔走 Cache API 快取（stale-while-revalidate）：第二次開啟直接用快取，
//    背景再抓新版更新快取，下次開啟生效。Cache API 需要 secure context
//    （https 或 localhost），不支援時自動退回一般 fetch。
// 精簡包不存在（舊部署）時退回原本一次載完整卡池的行為。
// 4. 中文翻譯覆寫 text-zh-overrides.json（約 2.2MB，gzip 約 326KB）背景載入，
//    不擋首次 UI；載完套用到 db 並通知 UI 重畫（onTextZhOverridesLoaded）。
//    精簡包與完整卡池內的 textZh 都是未修正版，覆寫在 cardDatabase 載入時蓋過，
//    所以精簡包不需為翻譯重跑產生器。覆寫載入失敗時退回原 textZh，功能不受影響。
// 5. 載入優先序（批次16）：首屏五檔在 index.html 以 preload as=fetch 提前
//    與 HTML/JS 平行下載（不再等整個模組圖下載解析完才開始抓資料）；
//    背景大檔（完整卡池/翻譯覆寫）fetch priority=low，不跟首屏卡圖與
//    使用者操作搶頻寬；快取命中的背景更新同樣 low。不支援 priority 的
//    瀏覽器自動忽略該選項。
const CACHE_NAME = 'bs-data-v1';

function fetchWithPriority(url, priority) {
  return priority ? fetch(url, { priority }) : fetch(url);
}

async function fetchJson(url, priority) {
  const res = await fetchWithPriority(url, priority);
  if (!res.ok) throw new Error(`${url} 載入失敗（HTTP ${res.status}）`);
  return res.json();
}

async function fetchJsonCached(url, { priority } = {}) {
  if (!('caches' in window)) return fetchJson(url, priority);
  try {
    const cache = await caches.open(CACHE_NAME);
    const hit = await cache.match(url);
    if (hit) {
      // stale-while-revalidate 的背景更新永遠低優先序，不搶首屏資源。
      fetchWithPriority(url, 'low')
        .then((res) => {
          if (res.ok) return cache.put(url, res);
        })
        .catch(() => {});
      return hit.json();
    }
    const res = await fetchWithPriority(url, priority);
    if (!res.ok) throw new Error(`${url} 載入失敗（HTTP ${res.status}）`);
    cache.put(url, res.clone()).catch(() => {});
    return res.json();
  } catch (err) {
    if (err.message && err.message.includes('載入失敗')) throw err;
    return fetchJson(url, priority);
  }
}

export async function loadDatabase({ onFullPoolLoaded, onTextZhOverridesLoaded } = {}) {
  // 首屏關鍵資料一輪平行抓完（精簡包不再排在小檔後面串行等待）。
  const [setsData, banlistData, startersData, symbolsData, standardData] = await Promise.all([
    fetchJsonCached('../shared/data/sets.json', { priority: 'high' }),
    fetchJsonCached('../shared/data/banlist.json', { priority: 'high' }),
    fetchJsonCached('../shared/data/starters.json', { priority: 'high' }),
    fetchJsonCached('../shared/data/symbols.json', { priority: 'high' }).catch(() => null),
    fetchJsonCached('../shared/data/cards-standard.json', { priority: 'high' }).catch(() => null),
  ]);

  if (!standardData) {
    const [cardsData, supplementData, textZhOverridesData, nameZhOverridesData, costSymbolsOverridesData, blockIconOverridesData] = await Promise.all([
      fetchJsonCached('../shared/data/cards.json'),
      fetchJsonCached('../shared/data/cards-supplement.json').catch(() => null),
      fetchJsonCached('../shared/data/text-zh-overrides.json').catch(() => null),
      fetchJsonCached('../shared/data/name-zh-overrides.json').catch(() => null),
      fetchJsonCached('../shared/data/cost-symbols-overrides.json').catch(() => null),
      fetchJsonCached('../shared/data/block-icon-overrides.json').catch(() => null),
    ]);
    if (supplementData?.cards) cardsData.cards.push(...supplementData.cards);
    const db = createCardDatabase({ cardsData, setsData, banlistData, symbolsData, textZhOverridesData, nameZhOverridesData, costSymbolsOverridesData, blockIconOverridesData, complete: true });
    return { db, startersData, setsData };
  }

  const db = createCardDatabase({ cardsData: standardData, setsData, banlistData, symbolsData });
  // 效果文與卡名中文覆寫都背景載入，任一到達就通知 UI 重畫（卡名先到先中文）。
  fetchJsonCached('../shared/data/text-zh-overrides.json', { priority: 'low' })
    .then((textZhOverridesData) => {
      if (db.applyTextZhOverrides(textZhOverridesData) > 0 && onTextZhOverridesLoaded) {
        onTextZhOverridesLoaded(db);
      }
    })
    .catch((err) => console.warn('中文翻譯覆寫背景載入失敗，暫用原 textZh', err));
  fetchJsonCached('../shared/data/name-zh-overrides.json', { priority: 'low' })
    .then((nameZhOverridesData) => {
      if (db.applyNameZhOverrides(nameZhOverridesData) > 0 && onTextZhOverridesLoaded) {
        onTextZhOverridesLoaded(db);
      }
    })
    .catch((err) => console.warn('卡名中文覆寫背景載入失敗，暫用日文卡名', err));
  // 輕減符號拆分覆寫（批次34，多色/特殊符號卡）：小檔背景載入套用，
  // 之後 addCards 的完整卡池也會在 registerCard 時套用。
  fetchJsonCached('../shared/data/cost-symbols-overrides.json', { priority: 'low' })
    .then((costSymbolsOverridesData) => { db.applyCostSymbolsOverrides(costSymbolsOverridesData); })
    .catch((err) => console.warn('輕減覆寫背景載入失敗，多色輕減維持單色路徑', err));
  // 區塊圖示核對覆寫（批次40）：背景載入，確認無圖示者標準賽判定正確化。
  fetchJsonCached('../shared/data/block-icon-overrides.json', { priority: 'low' })
    .then((blockIconOverridesData) => { db.applyBlockIconOverrides(blockIconOverridesData); })
    .catch((err) => console.warn('區塊圖示覆寫背景載入失敗，維持原判定', err));
  Promise.all([
    fetchJsonCached('../shared/data/cards.json', { priority: 'low' }),
    // 缺卡補充包（批次32 新彈/CB23/BS61 等）與完整卡池一起背景合併；
    // 新標準賽系列已在精簡包內，補充包主要補 BS77/CB23/BS61/PC 等永恆賽卡。
    fetchJsonCached('../shared/data/cards-supplement.json', { priority: 'low' }).catch(() => null),
  ])
    .then(([cardsData, supplementData]) => {
      db.addCards(cardsData.cards);
      if (supplementData?.cards) db.addCards(supplementData.cards);
      db.addCards([], { markComplete: true });
      if (onFullPoolLoaded) onFullPoolLoaded(db);
    })
    .catch((err) => console.warn('完整卡池背景載入失敗，目前僅標準賽卡包可用', err));
  return { db, startersData, setsData };
}
