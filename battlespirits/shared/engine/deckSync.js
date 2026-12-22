// 牌組雲端同步的共用邏輯（client 與 server 共用同一套合併語意，避免兩邊判定不一致）。
//
// 同步模型（無帳號，同步碼即憑證）：
//   collection = { decks: [deck...], tombstones: [{ id, deletedAt }...] }
//   deck = { id, name, format, main: [{ id, qty }], contractCardId, updatedAt }
//
// 合併策略 mergeCollections(local, remote)：
//   - 依牌組 id 取聯集：本機獨有的保留、雲端獨有的加入，永遠不因「對方沒有」而刪除。
//   - 同 id 兩邊都有：updatedAt 較新者勝；時間相同保留 local（同一毫秒的異內容
//     無法判定先後，以本機為準，是已知限制）。
//   - 刪除靠墓碑（tombstone）傳播：deletedAt >= deck.updatedAt 時牌組被刪除且
//     墓碑保留（繼續傳給其他裝置）；deck 在刪除之後又被編輯（updatedAt 較新）
//     則牌組復活、墓碑丟棄。
//   - 墓碑保留 180 天、上限 500 筆（取最新）；超過保留期的裝置若再上傳舊牌組，
//     已刪除的牌組可能復活——這是無帳號同步的已知限制，UI 有提示保留代碼備份。

// 牌組主色（批次9 對局數據分析用，client/server 共用同一套判定）：
// 依 main 每張卡的數量加權統計顏色（多色卡每色各計一份），取最高者；
// 平手依 DECK_COLORS 順序（白→紫）取先者，結果穩定可重現。
// 無色/查不到卡/空牌組回 null（分析歸「未知」不硬猜）。
export const DECK_COLORS = ['white', 'red', 'yellow', 'blue', 'green', 'purple'];
export const DECK_COLOR_LABELS = {
  white: '白', red: '赤', yellow: '黃', blue: '藍', green: '綠', purple: '紫',
};

export function dominantDeckColor(deck, getCard) {
  if (!deck || !Array.isArray(deck.main) || typeof getCard !== 'function') return null;
  const counts = new Map(DECK_COLORS.map((c) => [c, 0]));
  for (const entry of deck.main) {
    let card = null;
    try { card = getCard(entry?.id); } catch { card = null; }
    if (!card) continue;
    const qty = Number.isFinite(entry.qty) && entry.qty > 0 ? entry.qty : 1;
    for (const color of card.colors || []) {
      if (counts.has(color)) counts.set(color, counts.get(color) + qty);
    }
  }
  let best = null;
  let bestCount = 0;
  for (const color of DECK_COLORS) {
    if (counts.get(color) > bestCount) { best = color; bestCount = counts.get(color); }
  }
  return best;
}

// 牌組來源：預組物件帶 group（standard/eternal/demo），自組牌組沒有。
export function deckKindOf(deck) {
  if (!deck || typeof deck !== 'object') return null;
  return deck.group ? 'starter' : 'own';
}

export const DECK_SYNC_LIMITS = {
  maxDecks: 200, // 單一同步碼的牌組上限（上傳與合併後都檢查）
  maxTombstones: 500,
  maxPayloadBytes: 512 * 1024, // 上傳 payload 的 JSON 大小上限
  maxMainEntries: 100, // 單副牌組 main 的卡種上限（正常牌組約 15 種上下）
  minCodeLength: 12,
  maxCodeLength: 128,
  tombstoneRetentionMs: 180 * 24 * 60 * 60 * 1000,
};

const ID_RE = /^[^\s\u0000-\u001f]{1,64}$/;
const CARD_ID_RE = /^[^\s\u0000-\u001f]{1,32}$/;
// 容忍裝置時鐘稍微超前；超過的 updatedAt 一律夾到 server 現在時間 + 5 分鐘，
// 避免一台時鐘錯誤的裝置讓某副牌組「永遠最新」、其他裝置再也改不動。
const CLOCK_SKEW_MS = 5 * 60 * 1000;

function cleanTimestamp(value, now) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(Math.floor(n), now + CLOCK_SKEW_MS);
}

function sanitizeDeck(raw, now) {
  if (!raw || typeof raw !== 'object') throw new Error('牌組資料格式錯誤');
  if (typeof raw.id !== 'string' || !ID_RE.test(raw.id)) throw new Error('牌組 id 格式錯誤');
  if (typeof raw.name !== 'string' || raw.name.length > 100) throw new Error('牌組名稱過長或格式錯誤');
  if (typeof raw.format !== 'string' || raw.format.length < 1 || raw.format.length > 32) {
    throw new Error('牌組賽制格式錯誤');
  }
  if (!Array.isArray(raw.main) || raw.main.length > DECK_SYNC_LIMITS.maxMainEntries) {
    throw new Error('牌組卡表格式錯誤或卡種過多');
  }
  const byCard = new Map();
  for (const entry of raw.main) {
    if (!entry || typeof entry.id !== 'string' || !CARD_ID_RE.test(entry.id)) {
      throw new Error('牌組卡片 id 格式錯誤');
    }
    const qty = Number(entry.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > 99) throw new Error('牌組卡片數量格式錯誤');
    byCard.set(entry.id, Math.min(99, (byCard.get(entry.id) || 0) + qty));
  }
  let contractCardId = null;
  if (raw.contractCardId != null) {
    if (typeof raw.contractCardId !== 'string' || !CARD_ID_RE.test(raw.contractCardId)) {
      throw new Error('契約卡 id 格式錯誤');
    }
    contractCardId = raw.contractCardId;
  }
  // 白名單重建：未知欄位一律丟棄，伺服器不儲存任意夾帶資料。
  return {
    id: raw.id,
    name: raw.name || '未命名卡組',
    format: raw.format,
    main: [...byCard.entries()].map(([id, qty]) => ({ id, qty })),
    contractCardId,
    updatedAt: cleanTimestamp(raw.updatedAt, now),
  };
}

function sanitizeTombstone(raw, now) {
  if (!raw || typeof raw !== 'object') throw new Error('刪除紀錄格式錯誤');
  if (typeof raw.id !== 'string' || !ID_RE.test(raw.id)) throw new Error('刪除紀錄 id 格式錯誤');
  return { id: raw.id, deletedAt: cleanTimestamp(raw.deletedAt, now) };
}

/**
 * 驗證並清理一份 collection。格式不符直接 throw（附中文原因），
 * 不默默丟棄——一副壞牌組擋下同步、讓使用者知道，比悄悄遺失好。
 */
export function sanitizeCollection(raw, { now = Date.now() } = {}) {
  if (!raw || typeof raw !== 'object') throw new Error('同步資料格式錯誤');
  const rawDecks = raw.decks ?? [];
  const rawTombstones = raw.tombstones ?? [];
  if (!Array.isArray(rawDecks) || !Array.isArray(rawTombstones)) throw new Error('同步資料格式錯誤');
  if (rawDecks.length > DECK_SYNC_LIMITS.maxDecks) {
    throw new Error(`牌組數量超過上限（最多 ${DECK_SYNC_LIMITS.maxDecks} 副），請先刪除不需要的牌組`);
  }
  if (rawTombstones.length > DECK_SYNC_LIMITS.maxTombstones) {
    throw new Error('刪除紀錄數量超過上限');
  }
  // 同 id 重複出現時保留較新的一份。
  const deckById = new Map();
  for (const rawDeck of rawDecks) {
    const deck = sanitizeDeck(rawDeck, now);
    const prev = deckById.get(deck.id);
    if (!prev || deck.updatedAt > prev.updatedAt) deckById.set(deck.id, deck);
  }
  const tombById = new Map();
  for (const rawTomb of rawTombstones) {
    const tomb = sanitizeTombstone(rawTomb, now);
    const prev = tombById.get(tomb.id);
    if (!prev || tomb.deletedAt > prev.deletedAt) tombById.set(tomb.id, tomb);
  }
  return { decks: [...deckById.values()], tombstones: [...tombById.values()] };
}

/**
 * 把 remote 合併進 local，回傳 { decks, tombstones, stats }。
 * stats 相對於 local：added（新加入）/ updated（被較新版本取代）/
 * deleted（被墓碑刪除）/ unchanged（本機原樣保留）。
 * 輸入應先經 sanitizeCollection；本函式不修改輸入。
 */
export function mergeCollections(local, remote, { now = Date.now() } = {}) {
  const localDecks = new Map((local.decks || []).map((d) => [d.id, d]));
  const remoteDecks = new Map((remote.decks || []).map((d) => [d.id, d]));
  const tombById = new Map();
  for (const tomb of [...(local.tombstones || []), ...(remote.tombstones || [])]) {
    const prev = tombById.get(tomb.id);
    if (!prev || tomb.deletedAt > prev.deletedAt) tombById.set(tomb.id, tomb);
  }

  const stats = { added: 0, updated: 0, deleted: 0, unchanged: 0 };
  const decks = [];
  const ids = [...localDecks.keys(), ...[...remoteDecks.keys()].filter((id) => !localDecks.has(id))];
  for (const id of ids) {
    const localDeck = localDecks.get(id);
    const remoteDeck = remoteDecks.get(id);
    let winner;
    let source;
    if (localDeck && remoteDeck) {
      if (remoteDeck.updatedAt > localDeck.updatedAt) { winner = remoteDeck; source = 'remote'; }
      else { winner = localDeck; source = 'local'; }
    } else if (localDeck) { winner = localDeck; source = 'local'; }
    else { winner = remoteDeck; source = 'remote'; }

    const tomb = tombById.get(id);
    if (tomb && tomb.deletedAt >= winner.updatedAt) {
      if (localDeck) stats.deleted++;
      continue; // 墓碑勝：牌組不保留，墓碑留在下方繼續傳播
    }
    if (tomb) tombById.delete(id); // 牌組在刪除後又被編輯：復活，墓碑丟棄

    decks.push(winner);
    if (!localDeck) stats.added++;
    else if (source === 'remote') stats.updated++;
    else stats.unchanged++;
  }

  const cutoff = now - DECK_SYNC_LIMITS.tombstoneRetentionMs;
  const tombstones = [...tombById.values()]
    .filter((t) => t.deletedAt >= cutoff)
    .sort((a, b) => b.deletedAt - a.deletedAt)
    .slice(0, DECK_SYNC_LIMITS.maxTombstones);

  return { decks, tombstones, stats };
}
