// 成就分享圖與個人名片（批次23）：canvas 產生個人名片圖片（暱稱、
// 稱號、段位/評分、勝率、已解鎖成就圖示列、故事進度、收藏數、
// 賽季最佳、日期），下載 PNG 分享。
//
// 設計原則同 deckShareImage.js / collectionShare.js：排版計算
// （buildProfileCardLayout）是純函式、不碰 DOM/canvas，可在 Node
// 測試；繪製（drawProfileCard）只吃 ctx，測試可用假 ctx 驗證。
// 本圖不載卡圖（成就圖示為 emoji 文字），canvas 不會被跨來源圖片
// 污染，保證一定產得出圖。所有 input 欄位皆可缺：缺值顯示預設、
// 長文字截斷，不 throw。

export const PROFILE_CARD_WIDTH = 1080;
const PAD = 48;
const HEADER_H = 216;
const STATS_H = 148;
const SECTION_HEAD_H = 52;
const ACH_COLS = 6;
const ACH_CELL_H = 132;
const ACH_LIMIT = 12;
const STORY_H = 96;
const FOOTER_H = 76;

const cleanText = (value, maxLen, fallback = '') => {
  const s = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return fallback;
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
};
const cleanCount = (value) => (Number.isFinite(Number(value)) && Number(value) > 0
  ? Math.floor(Number(value)) : 0);
const hasNumber = (value) => value !== null && value !== undefined
  && value !== '' && Number.isFinite(Number(value));

// 下載檔名：去掉路徑/非法字元，空暱稱退回預設（同 collectionShare 慣例）。
export function profileCardFilename(nickname) {
  const clean = String(nickname || '')
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
  return `${clean ? `${clean}-` : ''}個人名片.png`;
}

/**
 * 純排版：input { nickname, title（稱號）, rankLabel, rating, wins,
 * losses, achievements:[{icon,name,unlocked}], storyCleared,
 * storyTotal, collectionCount, seasonBestLabel, dateLabel? } 皆可缺。
 * options { width=1080, dateLabel? }（dateLabel 也可放 input，
 * 都沒給用今天日期）。回 layout 物件（含 height 與各元素座標/文字）：
 * { width, height, title, subtitle, nickname, playerTitle, rankLabel,
 *   rating, ratingText, wins, losses, winRate, winRateText, stats,
 *   achievements, achievementCount, totalAchievements, achievementsHeadY,
 *   story, storyHeadY, seasonBestLabel, collectionCount, dateLabel,
 *   footerY }
 * achievements 為已解鎖成就格（最多 12 個，含 x/y/w/h 與 icon/name）；
 * story 為 { cleared, total, ratio, text, bar }。
 */
export function buildProfileCardLayout(input = {}, { width = PROFILE_CARD_WIDTH, dateLabel } = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const w = Math.max(320, Math.floor(Number(width)) || PROFILE_CARD_WIDTH);
  const contentW = w - PAD * 2;

  const nickname = cleanText(src.nickname, 20, '未命名玩家');
  const playerTitle = cleanText(src.title, 24, '尚無稱號');
  const rankLabel = cleanText(src.rankLabel, 24, '未定段位');
  const rating = hasNumber(src.rating) ? Math.round(Number(src.rating)) : null;
  const wins = cleanCount(src.wins);
  const losses = cleanCount(src.losses);
  const games = wins + losses;
  const winRate = games ? wins / games : null;
  const collectionCount = hasNumber(src.collectionCount)
    ? Math.max(0, Math.floor(Number(src.collectionCount))) : null;
  const seasonBestLabel = cleanText(src.seasonBestLabel, 36, '');
  const dateText = cleanText(dateLabel ?? src.dateLabel, 24, '')
    || new Date().toLocaleDateString('zh-TW', {
      year: 'numeric', month: '2-digit', day: '2-digit',
    });

  // 成就：只列已解鎖（unlocked 缺漏視為已解鎖，方便呼叫端只傳
  // 已解鎖清單），最多 12 個；總數/已解鎖數另計供標題顯示。
  const achIn = Array.isArray(src.achievements) ? src.achievements : [];
  const unlockedAch = achIn.filter((a) => a && a.unlocked !== false);
  const achCells = unlockedAch.slice(0, ACH_LIMIT);
  const achRows = Math.ceil(achCells.length / ACH_COLS);
  const cellW = contentW / ACH_COLS;

  // 故事進度：storyTotal 缺漏但有 storyCleared 時以正傳 30 關為分母；
  // 兩者都缺顯示「—」。
  const storyCleared = hasNumber(src.storyCleared)
    ? Math.max(0, Math.floor(Number(src.storyCleared))) : null;
  const storyTotal = hasNumber(src.storyTotal)
    ? Math.max(0, Math.floor(Number(src.storyTotal)))
    : (storyCleared !== null ? 30 : null);
  const storyRatio = storyCleared !== null && storyTotal
    ? Math.min(1, storyCleared / storyTotal) : 0;

  // ---- 幾何排版（y 依序往下，全部落在 height 內）----
  const stats = [
    {
      label: '段位',
      value: rating !== null ? `${rankLabel}・${rating}` : rankLabel,
    },
    {
      label: games ? `勝率（${wins} 勝 ${losses} 敗）` : '勝率',
      value: winRate !== null ? `${Math.round(winRate * 100)}%` : '—',
    },
    {
      label: '故事進度',
      value: storyCleared !== null && storyTotal !== null
        ? `${storyCleared} / ${storyTotal}` : '—',
    },
    {
      label: '收藏卡片',
      value: collectionCount !== null ? `${collectionCount} 張` : '—',
    },
  ].map((s, i, arr) => ({
    ...s,
    x: PAD + (contentW / arr.length) * i,
    y: HEADER_H,
    w: contentW / arr.length,
    h: STATS_H,
  }));

  let y = HEADER_H + STATS_H + 8;
  const achievementsHeadY = y;
  y += SECTION_HEAD_H;
  const achievements = achCells.map((a, i) => {
    const col = i % ACH_COLS;
    const line = Math.floor(i / ACH_COLS);
    return {
      icon: cleanText(a.icon, 4, '🏆'),
      name: cleanText(a.name, 12, '成就'),
      x: PAD + col * cellW,
      y: y + line * ACH_CELL_H,
      w: cellW,
      h: ACH_CELL_H,
    };
  });
  y += Math.max(1, achRows) * ACH_CELL_H + 16;

  const storyHeadY = y;
  y += SECTION_HEAD_H;
  const storyBarW = contentW - 220;
  const story = {
    cleared: storyCleared,
    total: storyTotal,
    ratio: storyRatio,
    text: storyCleared !== null && storyTotal !== null
      ? `故事模式 ${storyCleared} / ${storyTotal} 關（${Math.round(storyRatio * 100)}%）`
      : '故事模式進度 —',
    x: PAD,
    y,
    w: contentW,
    h: STORY_H,
    bar: {
      x: PAD, y: y + 12, w: storyBarW, h: 24,
      fillW: Math.round(storyBarW * storyRatio), ratio: storyRatio,
    },
  };
  y += STORY_H;

  const seasonY = seasonBestLabel ? y + 8 : null;
  if (seasonBestLabel) y += 56;

  const height = y + FOOTER_H;
  return {
    width: w,
    height,
    title: nickname,
    subtitle: `稱號「${playerTitle}」・${rankLabel}`
      + (rating !== null ? `・評分 ${rating}` : ''),
    nickname,
    playerTitle,
    rankLabel,
    rating,
    ratingText: rating !== null ? String(rating) : '—',
    wins,
    losses,
    games,
    winRate,
    winRateText: winRate !== null ? `${Math.round(winRate * 100)}%` : '—',
    stats,
    achievements,
    achievementCount: unlockedAch.length,
    totalAchievements: achIn.length,
    achievementsHeadY,
    story,
    storyHeadY,
    seasonBestLabel: seasonBestLabel || null,
    seasonY,
    collectionCount,
    dateLabel: dateText,
    footerY: height - FOOTER_H + 48,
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

// 繪製個人名片（只吃 ctx 與 layout；假 ctx 亦可跑）。
export function drawProfileCard(ctx, layout) {
  const { width, height } = layout;
  ctx.fillStyle = '#14171c';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#f5c542';
  ctx.fillRect(0, 0, width, 10);

  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#f2f4f8';
  ctx.font = '700 60px "Noto Sans TC", "PingFang TC", sans-serif';
  ctx.fillText(fitText(ctx, layout.nickname, width - PAD * 2), PAD, 92);
  ctx.fillStyle = '#f5c542';
  ctx.font = '700 34px "Noto Sans TC", "PingFang TC", sans-serif';
  ctx.fillText(fitText(ctx, `「${layout.playerTitle}」`, width - PAD * 2), PAD, 148);
  ctx.fillStyle = '#a8b2c1';
  ctx.font = '28px "Noto Sans TC", "PingFang TC", sans-serif';
  ctx.fillText(
    fitText(ctx,
      `${layout.rankLabel}${layout.rating !== null ? `・評分 ${layout.rating}` : ''}・${layout.dateLabel}`,
      width - PAD * 2),
    PAD, 192,
  );

  // 總覽數字格（段位/勝率/故事進度/收藏數）
  for (const s of layout.stats) {
    ctx.fillStyle = '#1d232e';
    ctx.fillRect(s.x + 6, s.y, s.w - 12, s.h - 24);
    ctx.fillStyle = '#f2f4f8';
    ctx.font = '700 38px "Noto Sans TC", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(fitText(ctx, s.value, s.w - 28), s.x + s.w / 2, s.y + 58);
    ctx.fillStyle = '#a8b2c1';
    ctx.font = '24px "Noto Sans TC", sans-serif';
    ctx.fillText(fitText(ctx, s.label, s.w - 28), s.x + s.w / 2, s.y + 98);
  }
  ctx.textAlign = 'left';

  // 已解鎖成就圖示列（最多 12 個，6 欄）
  const achHead = layout.totalAchievements
    ? `🏆 已解鎖成就（${layout.achievementCount} / ${layout.totalAchievements}）`
    : '🏆 已解鎖成就';
  sectionHead(ctx, achHead, layout.achievementsHeadY);
  for (const cell of layout.achievements) {
    ctx.fillStyle = '#1d232e';
    ctx.fillRect(cell.x + 6, cell.y + 4, cell.w - 12, cell.h - 16);
    ctx.textAlign = 'center';
    ctx.font = '52px "Noto Sans TC", sans-serif';
    ctx.fillText(cell.icon, cell.x + cell.w / 2, cell.y + 64);
    ctx.fillStyle = '#f2f4f8';
    ctx.font = '700 23px "Noto Sans TC", sans-serif';
    ctx.fillText(fitText(ctx, cell.name, cell.w - 20), cell.x + cell.w / 2, cell.y + 104);
  }
  ctx.textAlign = 'left';
  if (!layout.achievements.length) {
    ctx.fillStyle = '#a8b2c1';
    ctx.font = '28px "Noto Sans TC", sans-serif';
    ctx.fillText('（還沒有解鎖的成就，繼續加油）',
      PAD, layout.achievementsHeadY + SECTION_HEAD_H + 52);
  }

  // 故事進度條
  sectionHead(ctx, '📖 故事進度', layout.storyHeadY);
  const bar = layout.story.bar;
  ctx.fillStyle = '#2a313d';
  ctx.fillRect(bar.x, bar.y, bar.w, bar.h);
  if (bar.fillW > 0) {
    ctx.fillStyle = '#4fc3f7';
    ctx.fillRect(bar.x, bar.y, bar.fillW, bar.h);
  }
  ctx.fillStyle = '#f2f4f8';
  ctx.font = '700 28px "Noto Sans TC", sans-serif';
  ctx.fillText(fitText(ctx, layout.story.text, width - PAD * 2), PAD, bar.y + 68);

  if (layout.seasonBestLabel && layout.seasonY !== null) {
    ctx.fillStyle = '#a8b2c1';
    ctx.font = '28px "Noto Sans TC", sans-serif';
    ctx.fillText(
      fitText(ctx, `🏅 賽季最佳：${layout.seasonBestLabel}`, width - PAD * 2),
      PAD, layout.seasonY + 36,
    );
  }

  ctx.fillStyle = '#6b7686';
  ctx.font = '24px "Noto Sans TC", sans-serif';
  ctx.fillText(
    fitText(ctx,
      `Battle Spirits 線上卡牌遊戲・個人名片・${layout.dateLabel}`,
      width - PAD * 2),
    PAD, layout.footerY,
  );
  return layout;
}

function canvasToPngBlob(canvas) {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('圖片產生失敗'))), 'image/png');
    } catch (err) {
      reject(err);
    }
  });
}

// 產生 PNG Blob（無卡圖，不需 CORS 退回路徑）。回 { blob, layout }。
export async function createProfileCardPng(input = {}, { documentRef, width } = {}) {
  const doc = documentRef || (typeof document !== 'undefined' ? document : null);
  if (!doc) throw new Error('此環境不支援產生圖片');
  const layout = buildProfileCardLayout(input, { width });
  const canvas = doc.createElement('canvas');
  canvas.width = layout.width;
  canvas.height = layout.height;
  drawProfileCard(canvas.getContext('2d'), layout);
  return { blob: await canvasToPngBlob(canvas), layout };
}

// 下載入口（statsUI/個人頁按鈕用，動態 import 保持首屏輕量）。
export async function downloadProfileCard(input = {}) {
  const { blob, layout } = await createProfileCardPng(input);
  const filename = profileCardFilename(input?.nickname);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { filename, layout };
}
