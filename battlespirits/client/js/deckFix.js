// 牌組匯入健檢自動修正（批次24）：純函式，不碰 DOM / storage。
//
// 規則依據 shared/engine/format.js 的 validateDeck：
// - 主卡組至少 40 張（官方標準構築剛好 40 張，超過只警告；本模組以 40 為
//   修正目標，超量移除低優先、不足依顏色/費用曲線補牌）。
// - 同名上限預設 3 張、禁限表 limited1 為 1 張、「デッキに何枚でも入れる
//   ことができる」卡不受上限（deckLimitExempt）。
// - 賽制不合法（輪替外/禁止）不可用；unlimited 不做輪替與禁限檢查，
//   但同名上限仍依 validateDeck 行為套用。
// - 契約卡只能收錄同一種；contractCardId 指定者必須是契約卡、賽制合法，
//   且至少 1 張在主卡組內。契約卡本身算在 40 張裡、指定與否皆可
//   （未指定只是正常洗進卡組），所以「場上有契約卡但未指定」只給
//   optional 建議，不列入一鍵套用的必修清單。
//
// cardById 可傳入任一種形狀：
// - Map<id, card> / 純物件 { [id]: card } / 卡片陣列
// - db 物件（createCardDatabase 回傳值）：{ getCard, allCards, hasCard?,
//   isCardLegal?, maxCopiesFor? }，deckUI 直接傳 db 才能判賽制合法性。
// 補牌/替換只會用 cardById 中存在的卡；查不到合法補牌時給
// fill-unavailable 說明，不捏造卡號。

export const DECK_FIX_TARGET_TOTAL = 40;
export const DECK_FIX_FORMATS = ['standard', 'eternal', 'unlimited'];
const FORMAT_LABELS = { standard: '標準賽', eternal: '永恆賽', unlimited: '無制限' };

// 理想費用曲線配額（40 張）：補牌時優先補缺口大的費用帶。
const CURVE_TARGET = [
  { max: 1, want: 4 }, { max: 2, want: 8 }, { max: 3, want: 10 },
  { max: 4, want: 8 }, { max: 5, want: 5 }, { max: 6, want: 3 },
  { max: Infinity, want: 2 },
];

function cardName(card, id) {
  return card ? (card.nameZh || card.name || id) : id;
}

function isDbLike(pool) {
  return pool && typeof pool === 'object'
    && (typeof pool.getCard === 'function' || typeof pool.allCards === 'function');
}

// 把各種 cardById 形狀正規化成 { get(id), all(), isLegal(id, format), cap(id, format, card) }
function normalizePool(cardById) {
  let map = new Map();
  let db = null;
  if (cardById instanceof Map) {
    map = new Map(cardById);
  } else if (Array.isArray(cardById)) {
    for (const c of cardById) if (c && c.id) map.set(c.id, c);
  } else if (isDbLike(cardById)) {
    db = cardById;
    const all = typeof db.allCards === 'function' ? db.allCards() : [];
    for (const c of all || []) if (c && c.id) map.set(c.id, c);
  } else if (cardById && typeof cardById === 'object') {
    for (const [id, c] of Object.entries(cardById)) {
      if (c && typeof c === 'object') map.set(c.id || id, c);
    }
  }
  const get = (id) => {
    if (map.has(id)) return map.get(id);
    if (db && typeof db.getCard === 'function') {
      try { const c = db.getCard(id); if (c) { map.set(id, c); return c; } } catch { /* 未知卡 */ }
    }
    return null;
  };
  const isLegal = (id, format) => {
    if (format === 'unlimited') return true;
    if (db && typeof db.isCardLegal === 'function') {
      try { return !!db.isCardLegal(id, format); } catch { return false; }
    }
    const card = get(id);
    if (!card) return false;
    if (card.legal === false || card.banStatus === 'banned' || card.status === 'banned') return false;
    const legalFormats = card.legalFormats || card.formats;
    if (Array.isArray(legalFormats)) return legalFormats.includes(format);
    const banned = card.bannedFormats || card.bannedIn;
    if (Array.isArray(banned) && banned.includes(format)) return false;
    return true;
  };
  const cap = (id, format, card) => {
    const c = card || get(id);
    if (c && (c.deckLimitExempt === true
      || (typeof c.text === 'string' && c.text.includes('デッキに何枚でも')))) return Infinity;
    if (db && typeof db.maxCopiesFor === 'function') {
      try {
        const v = db.maxCopiesFor(id, format);
        if (Number.isFinite(v) && v >= 0) return v;
      } catch { /* 落回下方預設 */ }
    }
    if (c) {
      if (Number.isFinite(c.maxCopies)) return Math.max(0, Math.floor(c.maxCopies));
      if (c.banStatus === 'limited1' || c.status === 'limited1' || c.limited === 1) return 1;
    }
    return 3;
  };
  return { get, all: () => [...map.values()], isLegal, cap, has: (id) => !!get(id) };
}

function curveBucket(cost) {
  const c = Number.isFinite(cost) ? cost : 3;
  return CURVE_TARGET.findIndex((b) => c <= b.max);
}

// 補牌/替換候選評分：主色、費用曲線缺口、種類、系統親和。
function fillScore(card, ctx) {
  let score = 0;
  const colors = Array.isArray(card.colors) ? card.colors : [];
  if (ctx.mainColor && colors.includes(ctx.mainColor)) score += 6;
  else if (colors.some((c) => ctx.colorWeights.get(c) > 0)) score += 2;
  else if (ctx.mainColor) score -= 5;
  if (card.type === 'spirit' || card.type === 'ultimate') score += 3;
  else if (card.type === 'nexus') score += 1;
  else if (card.type === 'magic') score += ctx.magicCount >= 8 ? -3 : 1;
  const bucket = curveBucket(card.cost);
  const deficit = CURVE_TARGET[bucket].want - (ctx.curve[bucket] || 0);
  score += Math.max(-2, Math.min(6, deficit));
  const families = Array.isArray(card.family) ? card.family : [];
  if (ctx.mainFamily && families.includes(ctx.mainFamily)) score += 2;
  if (Number.isFinite(card.bp) && Number.isFinite(card.cost) && card.cost > 0) {
    score += Math.min(2, card.bp / card.cost / 1000);
  }
  return score;
}

function deckContext(projected, pool) {
  const colorWeights = new Map();
  const familyWeights = new Map();
  const curve = CURVE_TARGET.map(() => 0);
  let magicCount = 0;
  for (const [id, qty] of projected) {
    const card = pool.get(id);
    if (!card) continue;
    for (const c of card.colors || []) colorWeights.set(c, (colorWeights.get(c) || 0) + qty);
    for (const f of card.family || []) familyWeights.set(f, (familyWeights.get(f) || 0) + qty);
    curve[curveBucket(card.cost)] += qty;
    if (card.type === 'magic') magicCount += qty;
  }
  const top = (m) => [...m.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))[0]?.[0] || null;
  return { colorWeights, mainColor: top(colorWeights), mainFamily: top(familyWeights), curve, magicCount };
}

// 挑一張可補入的卡（合法、非 token、非契約卡、不超同名上限）。
// prefer: { colors?, type?, nearCost? } 替換不合法卡時用來找相近卡。
function pickFillCard(pool, projected, format, prefer = {}) {
  const ctx = deckContext(projected, pool);
  if (!ctx.mainColor && !prefer.colors?.length) {
    // 空牌組：選合法低費精靈最多的顏色當主色，避免補成彩虹牌組。
    const counts = new Map();
    for (const card of pool.all()) {
      if (card.token || card.contractCard || !pool.isLegal(card.id, format)) continue;
      if (card.type !== 'spirit' || (card.cost ?? 99) > 4) continue;
      for (const c of card.colors || []) counts.set(c, (counts.get(c) || 0) + 1);
    }
    ctx.mainColor = [...counts.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))[0]?.[0] || null;
  }
  let best = null;
  let bestScore = -Infinity;
  for (const card of pool.all()) {
    if (!card.id || card.token || card.contractCard) continue;
    if (!pool.isLegal(card.id, format)) continue;
    const room = pool.cap(card.id, format, card) - (projected.get(card.id) || 0);
    if (room <= 0) continue;
    let score = fillScore(card, ctx);
    if (prefer.colors?.length) {
      score += (card.colors || []).some((c) => prefer.colors.includes(c)) ? 8 : -8;
    }
    if (prefer.type) score += card.type === prefer.type ? 4 : -2;
    if (Number.isFinite(prefer.nearCost)) score -= Math.abs((card.cost ?? 3) - prefer.nearCost) * 1.5;
    if (score > bestScore || (score === bestScore && best && card.id < best.id)) {
      best = card;
      bestScore = score;
    }
  }
  return best;
}

// 超量移除的保留價值：越低越先移除（高費、雜色、魔法過多、同名已滿者優先）。
function keepScore(card, ctx, qty, isDesignatedContract) {
  if (isDesignatedContract) return 100;
  let score = 0;
  const colors = Array.isArray(card?.colors) ? card.colors : [];
  if (ctx.mainColor && colors.includes(ctx.mainColor)) score += 3;
  else if (ctx.mainColor) score -= 3;
  if (card?.type === 'spirit' || card?.type === 'ultimate') score += 2;
  else if (card?.type === 'nexus') score += 1;
  const cost = Number.isFinite(card?.cost) ? card.cost : 3;
  if (cost >= 2 && cost <= 4) score += 2;
  else if (cost === 5 || cost === 6) score += 1;
  else if (cost >= 8) score -= 3;
  else if (cost === 7) score -= 2;
  if (qty >= 3) score -= 1;
  const families = Array.isArray(card?.family) ? card.family : [];
  if (ctx.mainFamily && families.includes(ctx.mainFamily)) score += 1;
  if (card?.contractCard) score += 10;
  return score;
}

/**
 * 檢查牌組並回傳修正建議清單（不修改 deck）。
 * 每筆 fix: { id, type, severity, optional?, cardId?, addId?, qty?,
 *             fromQty?, toQty?, format?, message }
 * type: set-format / remove-unknown / remove-invalid-qty / replace-illegal /
 *       trim-copies / remove-extra-contract / clear-contract /
 *       add-contract / designate-contract(optional) / trim-excess /
 *       add-cards / fill-unavailable
 */
export function suggestDeckFixes(deck, cardById, format, options = {}) {
  const pool = normalizePool(cardById);
  const target = Number.isFinite(options.targetTotal) && options.targetTotal > 0
    ? Math.floor(options.targetTotal) : DECK_FIX_TARGET_TOTAL;
  const fixes = [];
  let seq = 0;
  const push = (fix) => fixes.push({ id: `fix-${++seq}`, severity: 'error', ...fix });

  const rawFormat = format || deck?.format || 'standard';
  const fmt = DECK_FIX_FORMATS.includes(rawFormat) ? rawFormat : 'standard';
  if (fmt !== rawFormat) {
    push({
      type: 'set-format', format: fmt, severity: 'error',
      message: `未知賽制「${rawFormat}」，改為${FORMAT_LABELS[fmt]}。`,
    });
  }

  // 合併重複列、檢查張數欄位；projected 是套用修正後的預估構築。
  const projected = new Map();
  const order = [];
  for (const entry of deck?.main || []) {
    const id = entry?.id;
    const qty = Math.floor(Number(entry?.qty));
    if (typeof id !== 'string' || !id || !Number.isFinite(qty) || qty <= 0) {
      push({
        type: 'remove-invalid-qty', cardId: typeof id === 'string' ? id : null,
        message: `移除張數異常的列（${id || '無卡號'} × ${entry?.qty}）。`,
      });
      continue;
    }
    if (!projected.has(id)) order.push(id);
    projected.set(id, (projected.get(id) || 0) + qty);
  }

  // 未知卡 id → 移除
  for (const id of [...projected.keys()]) {
    if (!pool.get(id)) {
      push({
        type: 'remove-unknown', cardId: id, qty: projected.get(id),
        message: `移除未知卡片 ${id}（×${projected.get(id)}，卡池中查不到，可能是舊版本代碼）。`,
      });
      projected.delete(id);
    }
  }

  // 賽制不合法 → 替換成同色/同種類/費用相近的合法卡（找不到就移除，後面補牌）
  for (const id of [...projected.keys()]) {
    if (pool.isLegal(id, fmt)) continue;
    const card = pool.get(id);
    const qty = projected.get(id);
    projected.delete(id);
    const replacement = pickFillCard(pool, projected, fmt, {
      colors: card?.colors, type: card?.type, nearCost: card?.cost,
    });
    if (replacement) {
      const room = pool.cap(replacement.id, fmt, replacement) - (projected.get(replacement.id) || 0);
      const addQty = Math.min(qty, room);
      projected.set(replacement.id, (projected.get(replacement.id) || 0) + addQty);
      push({
        type: 'replace-illegal', cardId: id, addId: replacement.id, qty, addQty,
        message: `${cardName(card, id)}（${id}）在${FORMAT_LABELS[fmt]}不合法，替換為 ${cardName(replacement, replacement.id)}（${replacement.id}）×${addQty}。`,
      });
    } else {
      push({
        type: 'replace-illegal', cardId: id, addId: null, qty, addQty: 0,
        message: `${cardName(card, id)}（${id}）在${FORMAT_LABELS[fmt]}不合法且找不到合適替換，先移除 ×${qty}（之後依曲線補牌）。`,
      });
    }
  }

  // 同名超上限 → 減至上限
  for (const id of [...projected.keys()]) {
    const card = pool.get(id);
    const cap = pool.cap(id, fmt, card);
    const qty = projected.get(id);
    if (qty > cap) {
      push({
        type: 'trim-copies', cardId: id, fromQty: qty, toQty: cap, qty: qty - cap,
        message: `${cardName(card, id)}（${id}）同名 ${qty} 張超過上限 ${cap} 張，減至 ${cap} 張。`,
      });
      if (cap <= 0) projected.delete(id);
      else projected.set(id, cap);
    }
  }

  // 契約卡：只能一種；指定者優先保留
  const designated = typeof deck?.contractCardId === 'string' && deck.contractCardId
    ? deck.contractCardId : null;
  const contractIds = [...projected.keys()].filter((id) => pool.get(id)?.contractCard);
  let keepContract = null;
  if (contractIds.length) {
    keepContract = designated && contractIds.includes(designated)
      ? designated
      : [...contractIds].sort((a, b) =>
        (projected.get(b) - projected.get(a)) || order.indexOf(a) - order.indexOf(b))[0];
    for (const id of contractIds) {
      if (id === keepContract) continue;
      push({
        type: 'remove-extra-contract', cardId: id, qty: projected.get(id),
        message: `卡組只能收錄同一種契約卡，移除 ${cardName(pool.get(id), id)}（${id}）×${projected.get(id)}，保留 ${cardName(pool.get(keepContract), keepContract)}。`,
      });
      projected.delete(id);
    }
  }

  // contractCardId 指定檢查
  if (designated) {
    const card = pool.get(designated);
    if (!card || !card.contractCard || !pool.isLegal(designated, fmt)) {
      push({
        type: 'clear-contract', cardId: designated,
        message: !card
          ? `指定的契約卡 ${designated} 查不到，取消開局公開指定。`
          : !card.contractCard
            ? `${cardName(card, designated)} 不是契約卡，取消開局公開指定。`
            : `${cardName(card, designated)} 在${FORMAT_LABELS[fmt]}不合法，取消開局公開指定。`,
      });
    } else if (!projected.has(designated)) {
      if (keepContract && keepContract !== designated) {
        // 主卡組已有另一種契約卡：不能再塞第二種，改取消指定
        push({
          type: 'clear-contract', cardId: designated,
          message: `主卡組已有契約卡 ${cardName(pool.get(keepContract), keepContract)}，指定的 ${cardName(card, designated)} 不在主卡組內，取消開局公開指定（只能收錄同一種契約卡）。`,
        });
      } else {
        push({
          type: 'add-contract', cardId: designated, addId: designated, qty: 1,
          message: `指定的契約卡 ${cardName(card, designated)}（${designated}）不在主卡組內，補入 1 張（契約卡算在 ${target} 張裡）。`,
        });
        projected.set(designated, 1);
        keepContract = designated;
      }
    }
  } else if (keepContract) {
    push({
      type: 'designate-contract', cardId: keepContract, severity: 'info', optional: true,
      message: `主卡組已有契約卡 ${cardName(pool.get(keepContract), keepContract)} 但未指定開局公開（可選）：指定後開局改成抽 3 張＋公開這 1 張；不指定則正常洗進卡組，一鍵套用不會自動指定。`,
    });
  }

  // 張數調整到剛好 target
  const totalOf = () => [...projected.values()].reduce((s, n) => s + n, 0);
  let total = totalOf();
  if (total > target) {
    const removed = new Map();
    while (total > target && projected.size) {
      const ctx = deckContext(projected, pool);
      let worstId = null;
      let worstScore = Infinity;
      for (const [id, qty] of projected) {
        const card = pool.get(id);
        // 指定契約卡至少留 1 張
        if (id === designated && qty <= 1) continue;
        const score = keepScore(card, ctx, qty, id === designated);
        const cost = Number.isFinite(card?.cost) ? card.cost : 0;
        const worstCost = Number.isFinite(pool.get(worstId)?.cost) ? pool.get(worstId).cost : 0;
        if (score < worstScore || (score === worstScore && (cost > worstCost
          || (cost === worstCost && id > worstId)))) {
          worstId = id;
          worstScore = score;
        }
      }
      if (!worstId) break;
      const left = projected.get(worstId) - 1;
      if (left <= 0) projected.delete(worstId);
      else projected.set(worstId, left);
      removed.set(worstId, (removed.get(worstId) || 0) + 1);
      total--;
    }
    for (const [id, qty] of removed) {
      push({
        type: 'trim-excess', cardId: id, qty, severity: 'warning',
        message: `主卡組超過 ${target} 張，移除低優先的 ${cardName(pool.get(id), id)}（${id}）×${qty}（高費/雜色/重複張數優先移除）。`,
      });
    }
  } else if (total < target) {
    const added = new Map();
    while (total < target) {
      const card = pickFillCard(pool, projected, fmt);
      if (!card) break;
      projected.set(card.id, (projected.get(card.id) || 0) + 1);
      added.set(card.id, (added.get(card.id) || 0) + 1);
      total++;
    }
    for (const [id, qty] of added) {
      const card = pool.get(id);
      push({
        type: 'add-cards', cardId: id, addId: id, qty,
        message: `主卡組不足 ${target} 張，依主色與費用曲線補入 ${cardName(card, id)}（${id}，${card?.cost ?? '?'}費）×${qty}。`,
      });
    }
    if (total < target) {
      push({
        type: 'fill-unavailable', severity: 'warning',
        message: `卡池中合法可補的卡不足，補完仍只有 ${total} 張（需 ${target} 張），請等完整卡池載入後再修正或手動補牌。`,
      });
    }
  }

  return fixes;
}

/**
 * 套用修正清單，回傳新牌組（不修改原 deck 與 fixes）。
 * addId 若不在 cardById 中會略過該筆補入（不捏造卡號）；補入張數
 * 會被同名上限夾住。套用後若指定的契約卡已不在主卡組，自動取消指定。
 */
export function applyDeckFixes(deck, fixes, cardById) {
  const pool = cardById !== undefined ? normalizePool(cardById) : null;
  const next = {
    ...(deck || {}),
    main: (deck?.main || []).map((e) => ({ ...e })),
    contractCardId: deck?.contractCardId || null,
  };
  const qtyMap = new Map();
  const order = [];
  for (const entry of next.main) {
    if (typeof entry?.id !== 'string') continue;
    const qty = Math.floor(Number(entry.qty));
    if (!qtyMap.has(entry.id)) order.push(entry.id);
    qtyMap.set(entry.id, (qtyMap.get(entry.id) || 0) + (Number.isFinite(qty) ? qty : 0));
  }
  const setQty = (id, qty) => {
    if (!qtyMap.has(id) && qty > 0) order.push(id);
    if (qty <= 0) qtyMap.delete(id);
    else qtyMap.set(id, qty);
  };
  const addCard = (id, qty) => {
    if (!id || !(qty > 0)) return;
    if (pool && !pool.get(id)) return; // 補牌只能用卡池中存在的卡
    let add = Math.floor(qty);
    if (pool) {
      const room = pool.cap(id, next.format || 'standard', pool.get(id)) - (qtyMap.get(id) || 0);
      add = Math.min(add, Math.max(0, room));
    }
    if (add > 0) setQty(id, (qtyMap.get(id) || 0) + add);
  };

  for (const fix of fixes || []) {
    if (!fix || typeof fix.type !== 'string') continue;
    switch (fix.type) {
      case 'set-format':
        if (DECK_FIX_FORMATS.includes(fix.format)) next.format = fix.format;
        break;
      case 'remove-unknown':
      case 'remove-extra-contract':
        setQty(fix.cardId, 0);
        break;
      case 'remove-invalid-qty':
        if (fix.cardId) {
          const q = qtyMap.get(fix.cardId) || 0;
          if (q <= 0) setQty(fix.cardId, 0);
        }
        break;
      case 'replace-illegal':
        setQty(fix.cardId, 0);
        if (fix.addId) addCard(fix.addId, fix.addQty ?? fix.qty ?? 0);
        break;
      case 'trim-copies':
        if (Number.isFinite(fix.toQty)) setQty(fix.cardId, Math.max(0, Math.floor(fix.toQty)));
        break;
      case 'trim-excess':
        setQty(fix.cardId, (qtyMap.get(fix.cardId) || 0) - Math.floor(fix.qty || 0));
        break;
      case 'add-cards':
      case 'add-contract':
        addCard(fix.addId || fix.cardId, fix.qty || 0);
        break;
      case 'clear-contract':
        if (!fix.cardId || next.contractCardId === fix.cardId) next.contractCardId = null;
        break;
      case 'designate-contract':
        if (fix.cardId && (qtyMap.get(fix.cardId) || 0) > 0) next.contractCardId = fix.cardId;
        break;
      default:
        break; // fill-unavailable 等說明型 fix 不動作
    }
  }

  next.main = order
    .filter((id) => (qtyMap.get(id) || 0) > 0)
    .map((id) => ({ id, qty: qtyMap.get(id) }));
  if (next.contractCardId && !(qtyMap.get(next.contractCardId) > 0)) {
    next.contractCardId = null;
  }
  return next;
}

// 一鍵套用預設只套必修（非 optional）；UI 顯示清單時可分開呈現。
export function requiredDeckFixes(fixes) {
  return (fixes || []).filter((f) => f && !f.optional && f.type !== 'fill-unavailable');
}
