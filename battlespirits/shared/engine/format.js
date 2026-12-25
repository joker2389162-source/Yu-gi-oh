import { parseCardEffects } from './effects.js';

export const FORMATS = {
  standard: { id: 'standard', label: '標準賽 Standard', desc: '僅區塊圖示為英文字母且在輪替期間內的卡可用，另受官方禁限表限制（官方單一清單）。' },
  eternal: { id: 'eternal', label: '永恆賽 Eternal（舊稱大師賽 Master）', desc: '全部歷年卡片皆可用，僅受官方禁限表限制（官方單一清單）；無第二主要步驟。' },
  unlimited: { id: 'unlimited', label: '無制限 Unlimited（自由／娛樂對戰）', desc: '不做輪替與禁限表檢查，僅保留基本張數規則，適合朋友間自由對戰。' },
};

export const DECK_RULES = {
  mainDeckMin: 40,
  maxCopiesDefault: 3,
};

// deck: { name, format, main: [{id, qty}], contractCardId?: string }
// db: createCardDatabase() 的回傳物件
//
// 契約卡（Contract）規則（依官方規則手冊校正）：契約卡本身就是主卡組40張的
// 一部分（不是額外的第41張），只是遊戲開始洗牌前可以先抽出1張背面展示，
// 抽手牌時改成「抽3張＋公開加入這1張＝一樣是4張起始手牌」，而不是「抽4張
// 後再多塞1張」。這件事完全是可選的：deck.contractCardId 有值就代表「這副
// 卡組要使用這個特性」，null 就代表「契約卡直接洗進卡組，正常抽牌」。
// 一副卡組只能收錄同一種契約卡（最多3張同名，跟一般卡片同一套張數限制）。
export function validateDeck(deck, db) {
  const errors = [];
  const warnings = [];

  if (!FORMATS[deck.format]) {
    errors.push(`未知賽制: ${deck.format}`);
    return { valid: false, errors, warnings };
  }

  let total = 0;
  const seen = new Map();
  const contractCardNamesInMain = new Set();

  for (const entry of deck.main) {
    let card;
    try {
      card = db.getCard(entry.id);
    } catch {
      errors.push(`卡組內含未知卡片編號: ${entry.id}`);
      continue;
    }
    if (entry.qty <= 0) {
      errors.push(`${card.nameZh || card.name} 張數必須大於 0`);
      continue;
    }
    total += entry.qty;
    // 批次36 官網對照：同名上限以「卡名」計（綜合規則6-1-1-2），
    // 不同編號的同名再錄卡合計最多3張；禁限表仍以編號判定。
    const nameKey = card.name;
    seen.set(nameKey, (seen.get(nameKey) || 0) + entry.qty);

    if (card.contractCard) {
      contractCardNamesInMain.add(card.name);
    }

    if (!db.isCardLegal(entry.id, deck.format)) {
      errors.push(`${card.nameZh || card.name}（${entry.id}）在「${FORMATS[deck.format].label}」中不合法（輪替範圍外或已被禁止）`);
    }

    // 「デッキに何枚でも入れることができる」卡不受同名張數上限
    const exempt = parseCardEffects(card).some((cl) =>
      cl.actions.some((a) => a.type === 'deckLimitExempt'));
    const maxCopies = exempt ? Infinity : db.maxCopiesFor(entry.id, deck.format);
    if ((seen.get(nameKey) || 0) > maxCopies) {
      errors.push(`${card.nameZh || card.name} 超過張數限制（最多 ${maxCopies} 張）`);
    }
  }

  if (contractCardNamesInMain.size > 1) {
    const names = [...contractCardNamesInMain].map((id) => (db.getCard(id).nameZh || db.getCard(id).name)).join('、');
    errors.push(`卡組只能收錄同一種契約卡，目前混入了多種：${names}`);
  }

  let contractCard = null;
  if (deck.contractCardId) {
    try {
      contractCard = db.getCard(deck.contractCardId);
      if (!contractCard.contractCard) {
        errors.push(`${contractCard.nameZh || contractCard.name} 不是契約卡，不能指定為開局公開的契約卡`);
      } else if (!db.isCardLegal(deck.contractCardId, deck.format)) {
        errors.push(`${contractCard.nameZh || contractCard.name}（${deck.contractCardId}）在「${FORMATS[deck.format].label}」中不合法`);
      } else if (!contractCardNamesInMain.has(contractCard.name)) {
        errors.push(`${contractCard.nameZh || contractCard.name} 要先放進主卡組（main）裡至少1張，才能指定為開局公開的契約卡`);
      }
    } catch {
      errors.push(`未知的契約卡編號: ${deck.contractCardId}`);
    }
  }

  if (total < DECK_RULES.mainDeckMin) {
    errors.push(`主卡組張數不足，至少需要 ${DECK_RULES.mainDeckMin} 張（目前 ${total} 張）`);
  }

  // 官方構築為40張「以上」無上限（綜合規則6-1-1），超過40張合法不警告。

  return { valid: errors.length === 0, errors, warnings, total, contractCard };
}

// ---- 批次96：篇章房間限制（學參考站篇章軸；自製環境，非官方篇章）----
// 系列發售日資料多為佔位不可靠，改以卡號主彈編號 BSnn 分篇章：
// 經典 BS01–36／中期 BS01–48／近代 BS01–60／不限。非 BS 主彈卡
// （SD/CB/BSC 等）在限制環境一律不合法並明列，不假裝能判定年代。
// 各篇章禁限＝官方現行單一清單中落在該篇章的卡（無歷史禁限資料，
// 不硬造）；限制環境仍同時套用賽制禁限（validateDeck 既有檢查）。
export const CHAPTERS = {
  none: { id: 'none', label: '不限篇章', maxBs: Infinity },
  classic: { id: 'classic', label: '經典篇章（BS01–36）', maxBs: 36 },
  mid: { id: 'mid', label: '中期篇章（BS01–48）', maxBs: 48 },
  modern: { id: 'modern', label: '近代篇章（BS01–60）', maxBs: 60 },
};
export function normalizeChapter(id) {
  return CHAPTERS[id] ? id : 'none';
}
export function cardChapterBs(cardId) {
  const m = /^BS(\d+)-/.exec(String(cardId || ''));
  return m ? Number(m[1]) : null;
}
export function cardInChapter(cardId, chapterId) {
  const ch = CHAPTERS[normalizeChapter(chapterId)];
  if (ch.maxBs === Infinity) return true;
  const bs = cardChapterBs(cardId);
  return bs !== null && bs <= ch.maxBs;
}
export function validateChapterDeck(deck, db, chapterId) {
  const id = normalizeChapter(chapterId);
  const ch = CHAPTERS[id];
  if (id === 'none') return { valid: true, chapter: id, errors: [], outCount: 0 };
  const out = [];
  let outCount = 0;
  for (const entry of deck?.main || []) {
    if (!cardInChapter(entry.id, id)) {
      outCount += entry.qty || 1;
      if (out.length < 8) {
        let name = entry.id;
        try { const c = db.getCard(entry.id); name = `${c.nameZh || c.name}（${entry.id}）`; } catch { /* 未知卡保留編號 */ }
        out.push(name);
      }
    }
  }
  const errors = outCount
    ? [`此房間為「${ch.label}」環境，有 ${outCount} 張卡不在篇章內：${out.join('、')}${outCount > out.length ? ' 等' : ''}（非 BS 主彈卡在限制環境不可用）`]
    : [];
  return { valid: !errors.length, chapter: id, errors, outCount };
}
export function chapterBanlistEntries(entries, chapterId) {
  const list = Array.isArray(entries) ? entries : [];
  if (normalizeChapter(chapterId) === 'none') return [...list];
  return list.filter((e) => cardInChapter(e?.cardId, chapterId));
}
