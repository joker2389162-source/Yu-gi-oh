// 卡片收藏冊分享圖（批次22）：canvas 產生收藏冊總覽圖片（擁有數/
// 完成率/完成系列/收藏分數、前幾名系列進度條、稀有度分布、收藏
// 星號卡），下載 PNG 分享。
//
// 設計原則同 deckShareImage.js：排版（buildCollectionShareLayout）
// 是純函式、不碰 DOM/canvas，可在 Node 測試；繪製只吃 ctx 與圖片
// 對照表。卡圖跨來源：先以 CORS 模式嘗試載入（複用 loadShareThumbnails），
// 載不到或 canvas 被污染就退回依卡片顏色畫色塊（複用 SHARE_COLOR_HEX /
// shareColorForCard），保證一定產得出圖。
// 數字口徑同 collection.js：分母是「卡池收錄張數」非官方全彈張數，
// 收藏分數是稀有度加權、非市價（圖上明標）。

import { SHARE_COLOR_HEX, shareColorForCard, loadShareThumbnails } from './deckShareImage.js';
import { RARITY_GROUPS, rarityGroupOf, collectionProgress, collectionScore } from './collection.js';

export const COLLECTION_SHARE_WIDTH = 1080;
const PAD = 48;
const HEADER_H = 176;
const STATS_H = 148;
const SECTION_HEAD_H = 52;
const SET_ROW_H = 64;
const RARITY_ROW_H = 46;
const FAV_COLS = 4;
const FAV_CELL_H = 252;
const THUMB_W = 132;
const THUMB_H = 184; // 63/88 卡面比例約略
const FOOTER_H = 76;

// 星號卡排序用的稀有度高低（分布圖則用 RARITY_GROUPS 順序）。
const RARITY_RANK = { XV: 8, XX: 7, X: 6, M: 5, special: 4, R: 3, U: 2, C: 1, unknown: 0 };

function toIdSet(ids) {
  if (ids instanceof Set) return ids;
  return new Set(Array.isArray(ids) ? ids.filter((x) => typeof x === 'string') : []);
}

function setsMapOf(setsByCode) {
  if (setsByCode instanceof Map) return setsByCode;
  if (setsByCode && typeof setsByCode === 'object') return new Map(Object.entries(setsByCode));
  return new Map();
}

// 下載檔名：去掉路徑/非法字元，空暱稱退回預設。
export function collectionShareFilename(nickname) {
  const clean = String(nickname || '')
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
  return `${clean ? `${clean}-` : ''}收藏冊分享.png`;
}

/**
 * 純排版：{ cards, ownedIds, favoriteIds, nickname, setsByCode,
 *           width?, topSets?, favoriteLimit?, dateLabel? }
 * ownedIds/favoriteIds 可傳 Set 或陣列；setsByCode 可傳 Map 或物件。
 */
export function buildCollectionShareLayout({
  cards = [], ownedIds = new Set(), favoriteIds = new Set(),
  nickname = '', setsByCode = new Map(), width = COLLECTION_SHARE_WIDTH,
  topSets = 5, favoriteLimit = 8, dateLabel = '',
} = {}) {
  const owned = toIdSet(ownedIds);
  const favorites = toIdSet(favoriteIds);
  const setsBy = setsMapOf(setsByCode);
  const all = Array.isArray(cards) ? cards : [];

  const prog = collectionProgress(all, owned, setsBy);
  const score = collectionScore(all, owned);

  // 前幾名系列：有擁有的優先；有 20 張以上系列時只比大系列，
  // 避免 1/1 的小系列以 100% 洗版（與收集冊顯示門檻一致）。
  // 排序：完成率 → 已擁有數 → 系列總數 → 代碼。
  let candidates = prog.sets.filter((s) => s.owned > 0);
  if (candidates.some((s) => s.total >= 20)) candidates = candidates.filter((s) => s.total >= 20);
  if (!candidates.length) candidates = prog.sets;
  const topSetRows = [...candidates]
    .sort((a, b) => b.rate - a.rate || b.owned - a.owned || b.total - a.total
      || a.code.localeCompare(b.code))
    .slice(0, Math.max(0, topSets));

  // 稀有度分布：已擁有卡依稀有度群組（RARITY_GROUPS 順序，含 0）。
  const rarityCounts = Object.fromEntries(RARITY_GROUPS.map((g) => [g.value, 0]));
  let ownedInPool = 0;
  for (const c of all) {
    if (c.set?.startsWith('DEMO')) continue;
    if (!owned.has(c.id)) continue;
    ownedInPool++;
    rarityCounts[rarityGroupOf(c.rarity)]++;
  }
  const rarityMax = Math.max(1, ...Object.values(rarityCounts));

  // 收藏星號卡：稀有度高 → 費用高 → 中文名，取前 N 張。
  const favCards = all
    .filter((c) => favorites.has(c.id))
    .sort((a, b) => (RARITY_RANK[rarityGroupOf(b.rarity)] - RARITY_RANK[rarityGroupOf(a.rarity)])
      || (b.cost ?? -1) - (a.cost ?? -1)
      || String(a.nameZh || a.name).localeCompare(String(b.nameZh || b.name), 'zh-Hant')
      || a.id.localeCompare(b.id))
    .slice(0, Math.max(0, favoriteLimit));

  // ---- 幾何排版（y 依序往下，全部落在 height 內）----
  const contentW = width - PAD * 2;
  const stats = [
    { label: '已擁有', value: `${prog.ownedTotal} / ${prog.total}` },
    { label: '完成率', value: `${(prog.rate * 100).toFixed(1)}%` },
    { label: '完成系列', value: `${prog.completeSets} 個` },
    { label: '收藏分數（非市價）', value: String(score) },
  ].map((s, i, arr) => ({
    ...s,
    x: PAD + (contentW / arr.length) * i,
    y: HEADER_H,
    w: contentW / arr.length,
    h: STATS_H,
  }));

  let y = HEADER_H + STATS_H + 8;
  const setsHeadY = y;
  y += SECTION_HEAD_H;
  const setRows = topSetRows.map((s, i) => {
    const rowY = y + i * SET_ROW_H;
    const barX = PAD + 430;
    const barW = width - PAD - barX - 170;
    return {
      code: s.code, name: s.name || '', owned: s.owned, total: s.total,
      rate: s.rate, complete: s.complete,
      x: PAD, y: rowY, w: contentW, h: SET_ROW_H,
      bar: { x: barX, y: rowY + 14, w: barW, h: 22, fillW: Math.round(barW * s.rate) },
    };
  });
  y += Math.max(1, setRows.length) * SET_ROW_H + 16;

  const rarityHeadY = y;
  y += SECTION_HEAD_H;
  const rarityRows = RARITY_GROUPS.map((g, i) => {
    const rowY = y + i * RARITY_ROW_H;
    const barX = PAD + 190;
    const barW = width - PAD - barX - 150;
    const count = rarityCounts[g.value];
    return {
      value: g.value, label: g.label, count,
      rate: ownedInPool ? count / ownedInPool : 0,
      x: PAD, y: rowY, w: contentW, h: RARITY_ROW_H,
      bar: { x: barX, y: rowY + 8, w: barW, h: 20, fillW: Math.round((barW * count) / rarityMax) },
    };
  });
  y += rarityRows.length * RARITY_ROW_H + 16;

  const favHeadY = y;
  y += SECTION_HEAD_H;
  const favRowsCount = Math.ceil(favCards.length / FAV_COLS);
  const cellW = contentW / FAV_COLS;
  const favoriteRows = favCards.map((card, i) => {
    const col = i % FAV_COLS;
    const line = Math.floor(i / FAV_COLS);
    const cellX = PAD + col * cellW;
    const cellY = y + line * FAV_CELL_H;
    return {
      id: card.id,
      name: card.nameZh || card.name || card.id,
      rarity: rarityGroupOf(card.rarity),
      rarityLabel: RARITY_GROUPS.find((g) => g.value === rarityGroupOf(card.rarity))?.label || '',
      cost: card.cost ?? null,
      owned: owned.has(card.id),
      colorHex: shareColorForCard(card),
      colors: (card.colors || []).filter((c) => SHARE_COLOR_HEX[c]),
      image: card.image || null,
      x: cellX, y: cellY, w: cellW, h: FAV_CELL_H,
      thumb: { x: cellX + (cellW - THUMB_W) / 2, y: cellY, w: THUMB_W, h: THUMB_H },
    };
  });
  y += Math.max(1, favRowsCount) * FAV_CELL_H;

  const height = y + FOOTER_H;
  const nick = String(nickname || '').trim();
  return {
    width,
    height,
    title: nick ? `${nick} 的收藏冊` : '我的收藏冊',
    subtitle: `卡池收錄進度（非官方全彈張數）・收藏星號 ${favorites.size} 張${dateLabel ? `・${dateLabel}` : ''}`,
    ownedTotal: prog.ownedTotal,
    total: prog.total,
    rate: prog.rate,
    completeSets: prog.completeSets,
    score,
    favoriteCount: favorites.size,
    stats,
    setsHeadY,
    setRows,
    rarityHeadY,
    rarityRows,
    favHeadY,
    favoriteRows,
    rows: favoriteRows, // loadShareThumbnails 以 rows[].image/id 載縮圖
    footerY: height - FOOTER_H + 48,
    thumbSize: { w: THUMB_W, h: THUMB_H },
  };
}

// 文字截斷（同 deckShareImage：量測超過上限加省略號）。
function fitText(ctx, text, maxWidth) {
  const str = String(text ?? '');
  if (ctx.measureText(str).width <= maxWidth) return str;
  let out = str;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

function sectionHead(ctx, text, y) {
  ctx.fillStyle = '#f5c542';
  ctx.font = '700 32px "Noto Sans TC", "PingFang TC", sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(text, PAD, y + 36);
}

// 繪製：images 為 Map<cardId, HTMLImageElement>（可空，空就全色塊）。
export function drawCollectionShareImage(ctx, layout, images = new Map()) {
  const { width, height } = layout;
  ctx.fillStyle = '#14171c';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#f5c542';
  ctx.fillRect(0, 0, width, 10);

  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#f2f4f8';
  ctx.font = '700 54px "Noto Sans TC", "PingFang TC", sans-serif';
  ctx.fillText(fitText(ctx, layout.title, width - PAD * 2), PAD, 84);
  ctx.fillStyle = '#a8b2c1';
  ctx.font = '28px "Noto Sans TC", "PingFang TC", sans-serif';
  ctx.fillText(fitText(ctx, layout.subtitle, width - PAD * 2), PAD, 130);

  // 總覽數字格
  for (const s of layout.stats) {
    ctx.fillStyle = '#1d232e';
    ctx.fillRect(s.x + 6, s.y, s.w - 12, s.h - 24);
    ctx.fillStyle = '#f2f4f8';
    ctx.font = '700 40px "Noto Sans TC", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(fitText(ctx, s.value, s.w - 28), s.x + s.w / 2, s.y + 58);
    ctx.fillStyle = '#a8b2c1';
    ctx.font = '24px "Noto Sans TC", sans-serif';
    ctx.fillText(fitText(ctx, s.label, s.w - 28), s.x + s.w / 2, s.y + 98);
  }
  ctx.textAlign = 'left';

  // 前幾名系列進度條
  sectionHead(ctx, '🏆 系列進度前幾名', layout.setsHeadY);
  for (const row of layout.setRows) {
    ctx.fillStyle = '#f2f4f8';
    ctx.font = '700 27px "Noto Sans TC", sans-serif';
    const label = `${row.code}${row.complete ? ' 🏆' : ''}${row.name ? `｜${row.name}` : ''}`;
    ctx.fillText(fitText(ctx, label, row.bar.x - PAD - 16), PAD, row.y + 34);
    ctx.fillStyle = '#2a313d';
    ctx.fillRect(row.bar.x, row.bar.y, row.bar.w, row.bar.h);
    if (row.bar.fillW > 0) {
      ctx.fillStyle = row.complete ? '#f5c542' : '#4fc3f7';
      ctx.fillRect(row.bar.x, row.bar.y, row.bar.fillW, row.bar.h);
    }
    ctx.fillStyle = '#a8b2c1';
    ctx.font = '25px "Noto Sans TC", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`${row.owned}/${row.total}（${Math.round(row.rate * 100)}%）`, width - PAD, row.y + 34);
    ctx.textAlign = 'left';
  }
  if (!layout.setRows.length) {
    ctx.fillStyle = '#a8b2c1';
    ctx.font = '28px "Noto Sans TC", sans-serif';
    ctx.fillText('（還沒有系列資料）', PAD, layout.setsHeadY + SECTION_HEAD_H + 36);
  }

  // 稀有度分布（已擁有）
  sectionHead(ctx, '💎 稀有度分布（已擁有）', layout.rarityHeadY);
  for (const row of layout.rarityRows) {
    ctx.fillStyle = '#f2f4f8';
    ctx.font = '25px "Noto Sans TC", sans-serif';
    ctx.fillText(fitText(ctx, row.label, row.bar.x - PAD - 14), PAD, row.y + 26);
    ctx.fillStyle = '#2a313d';
    ctx.fillRect(row.bar.x, row.bar.y, row.bar.w, row.bar.h);
    if (row.bar.fillW > 0) {
      ctx.fillStyle = '#ba68c8';
      ctx.fillRect(row.bar.x, row.bar.y, row.bar.fillW, row.bar.h);
    }
    ctx.fillStyle = '#a8b2c1';
    ctx.textAlign = 'right';
    ctx.fillText(`${row.count} 張`, width - PAD, row.y + 26);
    ctx.textAlign = 'left';
  }

  // 收藏星號卡（縮圖或色塊）
  sectionHead(ctx, '⭐ 收藏星號卡', layout.favHeadY);
  for (const row of layout.favoriteRows) {
    const img = images.get(row.id);
    const t = row.thumb;
    if (img) {
      ctx.drawImage(img, t.x, t.y, t.w, t.h);
    } else {
      const colors = row.colors.length ? row.colors : [null];
      const segW = t.w / colors.length;
      colors.forEach((color, i) => {
        ctx.fillStyle = color ? SHARE_COLOR_HEX[color] : '#4a5568';
        ctx.fillRect(t.x + i * segW, t.y, segW, t.h);
      });
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.font = '700 44px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(row.cost === null ? '★' : String(row.cost), t.x + t.w / 2, t.y + t.h / 2 + 16);
      ctx.textAlign = 'left';
    }
    ctx.fillStyle = '#f2f4f8';
    ctx.font = '700 25px "Noto Sans TC", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(fitText(ctx, `★ ${row.name}`, row.w - 16), row.x + row.w / 2, t.y + t.h + 34);
    ctx.fillStyle = '#a8b2c1';
    ctx.font = '22px "Noto Sans TC", sans-serif';
    ctx.fillText(`${row.rarityLabel}${row.owned ? '・已擁有' : ''}`, row.x + row.w / 2, t.y + t.h + 64);
    ctx.textAlign = 'left';
  }
  if (!layout.favoriteRows.length) {
    ctx.fillStyle = '#a8b2c1';
    ctx.font = '28px "Noto Sans TC", sans-serif';
    ctx.fillText('（還沒有收藏星號卡，點卡片右上角 ☆ 就能收藏）', PAD, layout.favHeadY + SECTION_HEAD_H + 40);
  }

  ctx.fillStyle = '#6b7686';
  ctx.font = '24px "Noto Sans TC", sans-serif';
  ctx.fillText('Battle Spirits 線上卡牌遊戲・收藏冊分享圖（收藏分數為稀有度加權，非市價）', PAD, layout.footerY);
  return layout;
}

function canvasToPngBlob(canvas) {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('圖片產生失敗'))), 'image/png');
    } catch (err) {
      reject(err); // canvas 被跨來源圖片污染時 toBlob 拋 SecurityError
    }
  });
}

// 產生 PNG Blob：先試帶卡圖版，被污染就重畫色塊版再匯出，保證成功。
export async function createCollectionSharePng(input = {}, { documentRef } = {}) {
  const doc = documentRef || (typeof document !== 'undefined' ? document : null);
  if (!doc) throw new Error('此環境不支援產生圖片');
  const layout = buildCollectionShareLayout(input);
  const canvas = doc.createElement('canvas');
  canvas.width = layout.width;
  canvas.height = layout.height;
  const ctx = canvas.getContext('2d');
  const images = await loadShareThumbnails(layout);
  drawCollectionShareImage(ctx, layout, images);
  try {
    return { blob: await canvasToPngBlob(canvas), layout, usedThumbnails: images.size };
  } catch {
    drawCollectionShareImage(ctx, layout, new Map());
    return { blob: await canvasToPngBlob(canvas), layout, usedThumbnails: 0 };
  }
}

// 下載入口（cardsUI 收集冊按鈕用，動態 import 保持首屏輕量）。
export async function downloadCollectionShareImage(input = {}) {
  const dateLabel = input.dateLabel
    || new Date().toLocaleDateString('zh-TW', { year: 'numeric', month: '2-digit', day: '2-digit' });
  const { blob, usedThumbnails } = await createCollectionSharePng({ ...input, dateLabel });
  const filename = collectionShareFilename(input.nickname);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { usedThumbnails, filename };
}
