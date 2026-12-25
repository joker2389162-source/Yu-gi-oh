// 卡片資料庫：對 cards.json / sets.json / banlist.json 做索引與合法性判斷。
// 刻意不直接 import JSON（Node ESM 的 JSON import 語法在不同版本差異大，
// 瀏覽器端則要用 fetch），改用依賴注入方式讓 server/client 各自載入資料後傳入。

export function createCardDatabase({ cardsData, setsData, banlistData, symbolsData, textZhOverridesData, nameZhOverridesData, costSymbolsOverridesData, blockIconOverridesData, complete: initiallyComplete = false }) {
  const cardsById = new Map();
  // 中文翻譯覆寫（shared/data/text-zh-overrides.json，tools/build-translation.mjs 產生）：
  // cards.json 的 textZh 仍含專有名詞假名，覆寫在載入時蓋過 textZh；
  // 日文 text 欄位不動，效果解析器不受影響。接受 { overrides: {id: textZh} } 或純 map。
  let textZhOverrides = normalizeTextZhOverrides(textZhOverridesData);
  function normalizeTextZhOverrides(data) {
    if (!data) return null;
    return data.overrides || data;
  }
  function applyTextZhOverride(c) {
    if (textZhOverrides && Object.prototype.hasOwnProperty.call(textZhOverrides, c.id)) {
      c.textZh = textZhOverrides[c.id];
    }
  }
  // 卡名中文覆寫（shared/data/name-zh-overrides.json，tools/build-name-translation.mjs 產生）：
  // 合併成 nameZh 供 UI 顯示；日文 name 不動，效果判定與日文搜尋不受影響。
  let nameZhOverrides = normalizeTextZhOverrides(nameZhOverridesData);
  function applyNameZhOverride(c) {
    if (nameZhOverrides && Object.prototype.hasOwnProperty.call(nameZhOverrides, c.id)) {
      c.nameZh = nameZhOverrides[c.id];
    }
  }
  // 輕減符號拆分覆寫（shared/data/cost-symbols-overrides.json，批次34，
  // tools/scrape-cost-symbols.mjs 產生）：cards.json 本體 costSymbols 為空，
  // 多色/特殊符號卡的逐符號拆分由此合併，引擎逐符號媒合輕減。
  let costSymbolsOverrides = costSymbolsOverridesData?.symbols || null;
  function applyCostSymbolsOverride(c) {
    if (costSymbolsOverrides && Object.prototype.hasOwnProperty.call(costSymbolsOverrides, c.id)) {
      c.costSymbols = costSymbolsOverrides[c.id];
      if (Array.isArray(c.missingFields)) c.missingFields = c.missingFields.filter((f) => f !== 'costSymbols');
    }
  }
  // 區塊圖示覆寫（shared/data/block-icon-overrides.json，批次40，
  // tools/scrape-block-icons.mjs 全量核對官方詳細頁）：icons 為補到的圖示，
  // empty 為官方確認無圖示（舊印刷版），failures 為官方查無頁面維持未知。
  // 確認無圖示＝標準賽不可用，不再走系列日期 fallback 誤判。
  let blockIconOverrides = blockIconOverridesData?.icons || null;
  let blockIconConfirmedEmpty = new Set((blockIconOverridesData?.empty || []).map((e) => e.id || e));
  function applyBlockIconOverride(c) {
    if (blockIconOverrides && Object.prototype.hasOwnProperty.call(blockIconOverrides, c.id)) {
      c.blockIcon = blockIconOverrides[c.id];
    }
  }
  function applyBlockIconOverrides(data) {
    blockIconOverrides = data?.icons || null;
    blockIconConfirmedEmpty = new Set((data?.empty || []).map((e) => e.id || e));
    let changed = 0;
    for (const c of allCardsList) {
      const before = c.blockIcon;
      applyBlockIconOverride(c);
      if (c.blockIcon !== before) changed += 1;
    }
    return changed;
  }

  // client 首次載入先用精簡標準賽包（cards-standard.json，見 tools/build-client-data.mjs），
  // 完整卡池背景載入後用 addCards 合併進同一個 db，UI 不用重建。
  const allCardsList = [];

  function registerCard(c) {
    // 精簡包刪掉的可推導/預設值欄位在這裡還原，引擎與 UI 看到的卡片形狀不變。
    if (!c.image && !c.id.startsWith('DEMO') && !c.id.startsWith('BS-DEMO')) {
      c.image = `https://www.battlespirits.com/images/cardlist/${c.id}.webp`;
    }
    if (!c.keywords) c.keywords = [];
    if (c.burst === undefined) c.burst = null;
    if (c.contractCard === undefined) c.contractCard = false;
    if (c.collab === undefined) c.collab = false;
    if (c.token === undefined) c.token = false;
    if (c.collabSeries === undefined) c.collabSeries = null;
    // 符號數獨立放在 shared/data/symbols.json（id -> 符號數），載入時合併，
    // 讓引擎 symbolCount() 優先使用真實符號數而非顏色數近似。
    if (symbolsData && Number.isInteger(symbolsData[c.id])) c.symbolCount = symbolsData[c.id];
    const existing = cardsById.get(c.id);
    if (existing) {
      // 背景合併完整卡池時，精簡包已有的卡用完整資料覆寫同一個物件，
      // 已經拿著參照的 UI/引擎不用換物件。
      Object.assign(existing, c);
      // 完整資料的 textZh 是未修正版，合併後重新套翻譯覆寫蓋回去。
      applyTextZhOverride(existing);
      applyNameZhOverride(existing);
      applyCostSymbolsOverride(existing);
      applyBlockIconOverride(existing);
      return existing;
    }
    applyTextZhOverride(c);
    applyNameZhOverride(c);
    applyCostSymbolsOverride(c);
    applyBlockIconOverride(c);
    cardsById.set(c.id, c);
    allCardsList.push(c);
    return c;
  }

  // client 背景載入覆寫檔後呼叫：更新已載入卡片的 textZh，之後 addCards 的卡也會套用。
  // 回傳實際變更張數。
  function applyTextZhOverrides(data) {
    textZhOverrides = normalizeTextZhOverrides(data);
    if (!textZhOverrides) return 0;
    let changed = 0;
    for (const c of allCardsList) {
      const before = c.textZh;
      applyTextZhOverride(c);
      if (c.textZh !== before) changed += 1;
    }
    return changed;
  }

  // client 背景載入卡名覆寫檔後呼叫：更新已載入卡片的 nameZh。回傳變更張數。
  function applyNameZhOverrides(data) {
    nameZhOverrides = normalizeTextZhOverrides(data);
    if (!nameZhOverrides) return 0;
    let changed = 0;
    for (const c of allCardsList) {
      const before = c.nameZh;
      applyNameZhOverride(c);
      if (c.nameZh !== before) changed += 1;
    }
    return changed;
  }

  // client 背景載入輕減覆寫後呼叫：更新已載入卡片的 costSymbols。回傳變更張數。
  function applyCostSymbolsOverrides(data) {
    costSymbolsOverrides = data?.symbols || null;
    if (!costSymbolsOverrides) return 0;
    let changed = 0;
    for (const c of allCardsList) {
      if (Object.prototype.hasOwnProperty.call(costSymbolsOverrides, c.id)
        && c.costSymbols !== costSymbolsOverrides[c.id]) {
        applyCostSymbolsOverride(c);
        changed += 1;
      }
    }
    return changed;
  }

  for (const c of cardsData.cards) registerCard(c);

  // 背景載入完整卡池後合併；回傳新增張數。complete 標記讓 UI 知道搜尋範圍是否完整。
  let complete = initiallyComplete;
  function addCards(cards, { markComplete = false } = {}) {
    let added = 0;
    for (const c of cards) {
      if (!cardsById.has(c.id)) added += 1;
      registerCard(c);
    }
    if (markComplete) complete = true;
    return added;
  }

  const setsByCode = new Map();
  for (const s of setsData.sets) setsByCode.set(s.code, s);

  const standardCutoff = new Date(setsData.standardRotation.cutoffDate);

  function getCard(id) {
    const c = cardsById.get(id);
    if (!c) throw new Error(`未知卡片編號: ${id}`);
    return c;
  }

  function allCards() {
    return allCardsList;
  }

  function hasCard(id) {
    return cardsById.has(id);
  }

  function isComplete() {
    return complete;
  }

  function getSet(code) {
    return setsByCode.get(code) || null;
  }

  function banEntry(cardId, format) {
    const list = banlistData[format] || [];
    return list.find((e) => e.cardId === cardId) || null;
  }

  // 判斷單張卡在指定賽制下是否合法可用。
  // format: 'standard' | 'eternal' | 'unlimited'
  function isCardLegal(cardId, format) {
    if (format === 'unlimited') return true; // 無制限：無輪替、無禁限，僅娛樂規則

    const card = getCard(cardId);
    const set = getSet(card.set);
    const ban = banEntry(cardId, format);
    if (ban && ban.status === 'banned') return false;

    if (format === 'eternal') {
      // 永恆賽（舊稱大師賽）：全卡皆可用，只看禁限表
      return true;
    }

    if (format === 'standard') {
      if (!set) return false;
      if (set.standardLegal === false) return false;

      if (card.blockIcon) {
        // 官方真正的標準賽判定依據：卡片印刷面的「區塊圖示」是英文字母才能用，
        // 且要落在該字母對應的官方公告輪替期間內（《官方規則手冊[STANDARD]》
        // 第7頁）。區塊圖示是數字或沒有區塊圖示＝僅永恆賽可用，不是標準賽。
        // 複合圖示（如 <A><13>）：取英字區塊判定（批次36/40），數字區塊不影響。
        const groups = [...String(card.blockIcon).matchAll(/<([^<>]+)>/g)].map((m) => m[1].trim());
        const letter = groups.find((g) => /^[A-Za-z]+$/.test(g));
        if (!letter) return false;
        const window = setsData.standardRotation.blockWindows?.[letter];
        if (!window) return false;
        const now = new Date();
        if (now < new Date(window.from) || now > new Date(window.to)) return false;
        return true;
      }

      // 批次40：官方全量核對確認無圖示的舊印刷卡，標準賽不可用。
      if (blockIconConfirmedEmpty.has(cardId)) return false;
      // 其餘無 blockIcon 資料者（示範卡、官方查無頁面7張）：退回系列日期判斷。
      const releaseDate = new Date(set.releaseDate);
      if (releaseDate < standardCutoff) return false;
      return true;
    }

    throw new Error(`未知賽制: ${format}`);
  }

  function maxCopiesFor(cardId, format) {
    // 契約卡跟一般卡片同一套張數限制（最多3張），不是只能1張——這是先前的
    // 錯誤假設：官方規則書FAQ明講「契約卡合計最多只能放入3張」，見
    // shared/data/cards.json schema 裡 contractCard 欄位的說明。
    const ban = banEntry(cardId, format);
    if (ban && ban.status === 'limited1') return 1;
    if (ban && ban.status === 'limited2') return 2;
    if (ban && ban.status === 'limited20') return 20;
    return 3;
  }

  // 批次76：禁限表頁用。官方單一清單（standard/eternal 同內容），
  // unlimited 無禁限回空清單；來源/適用日原樣帶出供 UI 誠實標示。
  function banlist(format) {
    return {
      format,
      entries: format === 'unlimited' ? [] : [...(banlistData[format] || [])],
      updatedAt: banlistData.updatedAt || '',
      source: banlistData.source || '',
      readme: banlistData._readme || '',
    };
  }

  return { getCard, allCards, getSet, isCardLegal, maxCopiesFor, banEntry, banlist, addCards, hasCard, isComplete, applyTextZhOverrides, applyNameZhOverrides, applyCostSymbolsOverrides, applyBlockIconOverrides };
}
