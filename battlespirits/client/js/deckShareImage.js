// 牌組分享圖（批次8）：canvas 產生牌組清單圖片（牌組名、卡圖縮圖或
// 顏色色塊、中文名×張數、費用曲線），下載 PNG 分享給朋友。
//
// 設計原則：排版計算（buildDeckShareLayout）是純函式、不碰 DOM/canvas，
// 可在 Node 測試；繪製（drawDeckShareImage）只吃 ctx 與圖片對照表，
// 測試可用假 ctx 驗證繪製指令。卡圖是跨來源官方圖片：先以
// crossOrigin='anonymous' 嘗試載入，載不到或 canvas 被污染（toBlob
// 拋 SecurityError）就退回依卡片顏色畫色塊，保證一定產得出圖。

export const DECK_SHARE_WIDTH = 1080;
const PAD = 48;
const HEADER_H = 168;
const CURVE_H = 216;
const FOOTER_H = 72;
const COLUMNS = 2;
const ROW_H = 108;
const THUMB_W = 72;
const THUMB_H = 100; // 63/88 卡面比例約略

export const SHARE_COLOR_HEX = {
  white: '#c9d3e0', red: '#c62828', yellow: '#f9a825',
  blue: '#1565c0', green: '#2e7d32', purple: '#6a1b9a',
};
const TYPE_LABELS = {
  spirit: '精靈', nexus: '據點', magic: '魔法', brave: 'Brave', ultimate: '究極',
};
const FORMAT_LABELS = { standard: '標準賽', eternal: '永恆賽', unlimited: '無制限' };

// 卡片主色（多色取第一色、無色灰）；色塊與費用徽章共用。
export function shareColorForCard(card) {
  for (const color of card?.colors || []) {
    if (SHARE_COLOR_HEX[color]) return SHARE_COLOR_HEX[color];
  }
  return '#4a5568';
}

// 下載檔名：去掉路徑/非法字元，空名退回預設。
export function deckShareFilename(deckName) {
  const clean = String(deckName || '')
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  return `${clean || 'Battle Spirits 牌組'}-牌組分享.png`;
}

// 純排版：deck {name, format, main:[{id,qty}], contractCardId} + db。
// 列依費用→中文名排序；查不到的卡以卡號顯示（完整卡池未載入時不崩潰）。
export function buildDeckShareLayout(deck, db, { width = DECK_SHARE_WIDTH } = {}) {
  const entries = (deck?.main || []).filter((e) => e && e.qty > 0);
  const rows = entries.map((entry) => {
    const card = db?.hasCard?.(entry.id) ? db.getCard(entry.id) : null;
    return {
      id: entry.id,
      qty: entry.qty,
      name: card ? (card.nameZh || card.name) : entry.id,
      cost: card?.cost ?? null,
      typeLabel: card ? (TYPE_LABELS[card.type] || card.type) : '未知',
      colorHex: shareColorForCard(card),
      colors: (card?.colors || []).filter((c) => SHARE_COLOR_HEX[c]),
      image: card?.image || null,
      isContract: !!deck?.contractCardId && deck.contractCardId === entry.id,
    };
  }).sort((a, b) => (a.cost ?? 99) - (b.cost ?? 99)
    || a.name.localeCompare(b.name, 'zh-Hant') || a.id.localeCompare(b.id));

  const total = rows.reduce((sum, r) => sum + r.qty, 0);
  const curveBuckets = ['0', '1', '2', '3', '4', '5', '6', '7', '8+'];
  const curveCounts = Object.fromEntries(curveBuckets.map((b) => [b, 0]));
  for (const r of rows) {
    if (r.cost === null) continue;
    curveCounts[r.cost >= 8 ? '8+' : String(r.cost)] += r.qty;
  }
  const curveMax = Math.max(1, ...Object.values(curveCounts));
  const curveArea = { x: PAD, y: HEADER_H, w: width - PAD * 2, h: CURVE_H };
  const barSlotW = curveArea.w / curveBuckets.length;
  const curve = curveBuckets.map((label, i) => {
    const count = curveCounts[label];
    const barH = Math.round(((CURVE_H - 72) * count) / curveMax);
    return {
      label, count,
      x: Math.round(curveArea.x + i * barSlotW + barSlotW * 0.22),
      w: Math.round(barSlotW * 0.56),
      barY: curveArea.y + CURVE_H - 44 - barH,
      barH,
      baseY: curveArea.y + CURVE_H - 44,
      centerX: Math.round(curveArea.x + i * barSlotW + barSlotW / 2),
    };
  });

  const listY = HEADER_H + CURVE_H + 24;
  const colW = (width - PAD * 2 - 24) / COLUMNS;
  const rowCount = Math.ceil(rows.length / COLUMNS);
  rows.forEach((row, i) => {
    const col = i % COLUMNS;
    const line = Math.floor(i / COLUMNS);
    row.x = PAD + col * (colW + 24);
    row.y = listY + line * ROW_H;
    row.w = colW;
    row.h = ROW_H;
    row.thumb = { x: row.x, y: row.y + 4, w: THUMB_W, h: THUMB_H };
  });

  const height = listY + Math.max(1, rowCount) * ROW_H + FOOTER_H;
  const contractRow = rows.find((r) => r.isContract);
  return {
    width,
    height,
    title: deck?.name || '未命名牌組',
    subtitle: `${FORMAT_LABELS[deck?.format] || deck?.format || ''}・主卡組 ${total} 張・${rows.length} 種`
      + (contractRow ? `・契約卡：${contractRow.name}` : ''),
    total,
    curve,
    curveArea,
    rows,
    listY,
    footerY: height - FOOTER_H + 44,
    thumbSize: { w: THUMB_W, h: THUMB_H },
  };
}

// 文字截斷：量測寬度超過上限就加省略號（中文名太長不溢出欄位）。
function fitText(ctx, text, maxWidth) {
  const str = String(text ?? '');
  if (ctx.measureText(str).width <= maxWidth) return str;
  let out = str;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

// 繪製：images 為 Map<cardId, HTMLImageElement>（可空，空就全色塊）。
export function drawDeckShareImage(ctx, layout, images = new Map()) {
  const { width, height } = layout;
  ctx.fillStyle = '#14171c';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#f5c542';
  ctx.fillRect(0, 0, width, 10);

  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#f2f4f8';
  ctx.font = '700 54px "Noto Sans TC", "PingFang TC", sans-serif';
  ctx.fillText(fitText(ctx, layout.title, width - PAD * 2), PAD, 84);
  ctx.fillStyle = '#a8b2c1';
  ctx.font = '30px "Noto Sans TC", "PingFang TC", sans-serif';
  ctx.fillText(fitText(ctx, layout.subtitle, width - PAD * 2), PAD, 132);

  // 費用曲線
  ctx.fillStyle = '#a8b2c1';
  ctx.font = '26px "Noto Sans TC", "PingFang TC", sans-serif';
  ctx.fillText('費用曲線', PAD, layout.curveArea.y + 30);
  for (const bar of layout.curve) {
    ctx.fillStyle = '#2a313d';
    ctx.fillRect(bar.x, layout.curveArea.y + 44, bar.w, bar.baseY - layout.curveArea.y - 44);
    if (bar.barH > 0) {
      ctx.fillStyle = '#f5c542';
      ctx.fillRect(bar.x, bar.barY, bar.w, bar.barH);
    }
    ctx.fillStyle = '#f2f4f8';
    ctx.font = '700 28px "Noto Sans TC", sans-serif';
    ctx.textAlign = 'center';
    if (bar.count > 0) ctx.fillText(String(bar.count), bar.centerX, bar.barY - 10);
    ctx.fillStyle = '#a8b2c1';
    ctx.font = '24px "Noto Sans TC", sans-serif';
    ctx.fillText(`${bar.label}費`, bar.centerX, bar.baseY + 34);
    ctx.textAlign = 'left';
  }

  // 卡片清單（兩欄）：縮圖或色塊＋中文名×張數＋費用/種類
  for (const row of layout.rows) {
    const img = images.get(row.id);
    const t = row.thumb;
    if (img) {
      ctx.drawImage(img, t.x, t.y, t.w, t.h);
    } else {
      // 色塊：多色卡分段上色，中央放費用數字
      const colors = row.colors.length ? row.colors : [null];
      const segW = t.w / colors.length;
      colors.forEach((color, i) => {
        ctx.fillStyle = color ? SHARE_COLOR_HEX[color] : '#4a5568';
        ctx.fillRect(t.x + i * segW, t.y, segW, t.h);
      });
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.font = '700 34px "Noto Sans TC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(row.cost === null ? '?' : String(row.cost), t.x + t.w / 2, t.y + t.h / 2 + 12);
      ctx.textAlign = 'left';
    }
    const textX = t.x + t.w + 16;
    const textMaxW = row.x + row.w - textX - 64;
    ctx.fillStyle = '#f2f4f8';
    ctx.font = '700 30px "Noto Sans TC", "PingFang TC", sans-serif';
    ctx.fillText(fitText(ctx, row.name, textMaxW), textX, row.y + 44);
    ctx.fillStyle = '#a8b2c1';
    ctx.font = '24px "Noto Sans TC", "PingFang TC", sans-serif';
    ctx.fillText(
      `${row.cost === null ? '費用?' : `費${row.cost}`}・${row.typeLabel}${row.isContract ? '・契約卡' : ''}`,
      textX, row.y + 82,
    );
    ctx.fillStyle = '#f5c542';
    ctx.font = '700 36px "Noto Sans TC", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`×${row.qty}`, row.x + row.w, row.y + 52);
    ctx.textAlign = 'left';
  }
  if (!layout.rows.length) {
    ctx.fillStyle = '#a8b2c1';
    ctx.font = '30px "Noto Sans TC", sans-serif';
    ctx.fillText('（牌組是空的）', PAD, layout.listY + 48);
  }

  ctx.fillStyle = '#6b7686';
  ctx.font = '24px "Noto Sans TC", sans-serif';
  ctx.fillText('Battle Spirits 線上卡牌遊戲・牌組分享圖', PAD, layout.footerY);
  return layout;
}

// 嘗試載入縮圖（CORS 模式，失敗/逾時就跳過該張、改畫色塊）。
export function loadShareThumbnails(layout, { timeoutMs = 3500, ImageClass } = {}) {
  const Img = ImageClass || (typeof Image !== 'undefined' ? Image : null);
  const wanted = layout.rows.filter((r) => r.image);
  if (!Img || !wanted.length) return Promise.resolve(new Map());
  return Promise.all(wanted.map((row) => new Promise((resolve) => {
    const img = new Img();
    const timer = setTimeout(() => resolve(null), timeoutMs);
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => { clearTimeout(timer); resolve([row.id, img]); };
    img.onerror = () => { clearTimeout(timer); resolve(null); };
    img.src = row.image;
  }))).then((pairs) => new Map(pairs.filter(Boolean)));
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
export async function createDeckSharePng(deck, db, { documentRef } = {}) {
  const doc = documentRef || (typeof document !== 'undefined' ? document : null);
  if (!doc) throw new Error('此環境不支援產生圖片');
  const layout = buildDeckShareLayout(deck, db);
  const canvas = doc.createElement('canvas');
  canvas.width = layout.width;
  canvas.height = layout.height;
  const ctx = canvas.getContext('2d');
  const images = await loadShareThumbnails(layout);
  drawDeckShareImage(ctx, layout, images);
  try {
    return { blob: await canvasToPngBlob(canvas), layout, usedThumbnails: images.size };
  } catch {
    drawDeckShareImage(ctx, layout, new Map());
    return { blob: await canvasToPngBlob(canvas), layout, usedThumbnails: 0 };
  }
}

// 下載入口（deckUI 按鈕用）。
export async function downloadDeckShareImage(deck, db) {
  const { blob, usedThumbnails } = await createDeckSharePng(deck, db);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = deckShareFilename(deck?.name);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { usedThumbnails };
}
