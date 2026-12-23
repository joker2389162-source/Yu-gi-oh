// 牌組健檢報告分享圖（批次20）：用 deckAnalysis.analyzeDeck 結果產生
// canvas PNG（健檢分數/評級、費用曲線、顏色與種類分布、優點/缺點/
// 調整建議），下載分享給朋友請人幫看組牌。
//
// 設計原則同 deckShareImage.js：排版（buildDeckHealthLayout）與健檢
// 摘要（deckHealthSummary）是純函式、不碰 DOM/canvas，可在 Node 測試；
// 繪製（drawDeckHealthImage）只吃 ctx，測試可用假 ctx 驗證指令。
// 不畫卡圖縮圖（健檢看的是結構不是卡表），因此沒有跨來源污染問題，
// 一定產得出圖；卡表本身請用牌組分享圖。
import { analyzeDeck, COLOR_LABELS, TYPE_LABELS } from '../../shared/engine/deckAnalysis.js';
import { swapAdviceForTip } from './deckRecommend.js';
import { SHARE_COLOR_HEX } from './deckShareImage.js';

export const DECK_HEALTH_WIDTH = 1080;
const PAD = 48;
const HEADER_H = 196;
const CURVE_H = 232;
const DIST_ROW_H = 44;
const TEXT_LINE_H = 42;
const FOOTER_H = 72;
const FORMAT_LABELS = { standard: '標準賽', eternal: '永恆賽', unlimited: '無制限' };
const TYPE_HEX = {
  spirit: '#f5c542', nexus: '#3e8ef7', magic: '#9e6bd8',
  brave: '#e5484d', ultimate: '#46a758',
};
// 扣分口徑與 deckRecommend.scoreDeck 的 TIP_PENALTY 一致，讓健檢分數
// 與牌組推薦的健康分可互相參照（推薦分另含收藏親和/勝率加成）。
const TIP_PENALTY = { bad: 18, warn: 8, info: 3, ok: 0 };
const UNKNOWN_PENALTY = 15; // 有卡查不到（完整卡池載入中）分析不完整

export function deckHealthFilename(deckName) {
  const clean = String(deckName || '')
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  return `${clean || 'Battle Spirits 牌組'}-健檢報告.png`;
}

export function healthGrade(score) {
  if (!Number.isFinite(score)) return '—';
  if (score >= 90) return 'S';
  if (score >= 80) return 'A';
  if (score >= 70) return 'B';
  if (score >= 60) return 'C';
  return 'D';
}

/**
 * 健檢摘要（純函式）：analysis 為 analyzeDeck 回傳值。
 * 回傳 { score（0-100，空牌組 null）, grade, strengths, weaknesses, advice }
 * weaknesses 取 bad/warn 提示原文；advice 由提示 code 對應換牌方向
 * （deckRecommend.swapAdviceForTip，與推薦區同一套白話建議）。
 */
export function deckHealthSummary(analysis) {
  const a = analysis || {};
  const total = a.total || 0;
  if (!total) {
    return {
      score: null, grade: '—',
      strengths: [],
      weaknesses: ['牌組是空的（或卡片尚未載入），還無法健檢。'],
      advice: ['先加入卡片到 40 張，再回來看健檢報告。'],
    };
  }
  let score = 100;
  for (const tip of a.tips || []) score -= TIP_PENALTY[tip.level] || 0;
  if (a.unknown > 0) score -= UNKNOWN_PENALTY;
  score = Math.max(0, Math.min(100, Math.round(score)));

  const strengths = [];
  const lowRatio = a.lowCost / total;
  const highRatio = a.highCost / total;
  if (lowRatio >= 0.35) strengths.push(`低費卡（費用≤3）${a.lowCost} 張（${Math.round(lowRatio * 100)}%），前期鋪場與折抵節奏穩定。`);
  if (a.avgCost > 0 && a.avgCost <= 3.6) strengths.push(`平均費用 ${a.avgCost.toFixed(1)}，整體節奏偏快、好上手。`);
  if (highRatio <= 0.15) strengths.push(`高費卡（費用≥6）只有 ${a.highCost} 張，不容易前期卡手。`);
  const majorColors = Object.entries(a.colors || {}).filter(([, n]) => n >= 5);
  if (majorColors.length === 1) {
    strengths.push(`單色構築（${COLOR_LABELS[majorColors[0][0]]}色 ${majorColors[0][1]} 張），折抵來源集中穩定。`);
  } else if (majorColors.length === 2) {
    strengths.push(`雙色構築（${majorColors.map(([c, n]) => `${COLOR_LABELS[c]}${n}`).join('、')}），顏色不過度分散。`);
  }
  const topFamily = (a.families || [])[0];
  if (topFamily && topFamily.count >= 8) {
    strengths.push(`系統集中（${topFamily.name} ${topFamily.count} 張），系統連動效果容易觸發。`);
  }
  const magic = a.types?.magic || 0;
  if (magic > 0 && magic / total <= 0.3) strengths.push(`魔法卡 ${magic} 張，Flash 時機有防禦/解場手段。`);
  const demandEntries = Object.entries(a.alleviation?.demand || {});
  if (demandEntries.length
    && demandEntries.every(([c]) => (a.alleviation.sources[c] || 0) >= 8)) {
    strengths.push('各色折抵來源都達 8 張以上，折抵容易吃滿。');
  }
  if (!strengths.length) strengths.push('目前沒有明顯優勢，先依下方建議調整曲線與折抵來源。');

  const weaknesses = [];
  if (a.unknown > 0) {
    weaknesses.push(`有 ${a.unknown} 張卡目前查不到（完整卡池載入中或版本不同），健檢僅供參考。`);
  }
  for (const tip of a.tips || []) {
    if (tip.level === 'bad' || tip.level === 'warn') weaknesses.push(tip.message);
  }
  if (!weaknesses.length) weaknesses.push('曲線與折抵來源看起來均衡，沒有明顯問題。');

  const advice = [];
  for (const tip of a.tips || []) {
    const text = swapAdviceForTip(tip);
    if (text && !advice.includes(text)) advice.push(text);
  }
  if (!advice.length) advice.push('整體均衡，可依對手環境微調解場/防禦卡即可。');

  return {
    score,
    grade: healthGrade(score),
    strengths: strengths.slice(0, 4),
    weaknesses: weaknesses.slice(0, 5),
    advice: advice.slice(0, 5),
  };
}

// 文字寬度估算（全形字 1 單位、半形 0.55）：排版階段先斷行，
// 繪製時不必量測，Node 測試可直接驗證行數與不溢出。
function charUnits(ch) {
  return /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/.test(ch)
    ? 1 : 0.55;
}

export function wrapHealthText(text, maxUnits) {
  const lines = [];
  let line = '';
  let units = 0;
  for (const ch of String(text ?? '')) {
    const u = charUnits(ch);
    if (units + u > maxUnits && line) {
      lines.push(line);
      line = ch === ' ' ? '' : ch;
      units = ch === ' ' ? 0 : u;
    } else {
      line += ch;
      units += u;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

function distributionRows(entries, total, hexOf, labelOf, area) {
  const max = Math.max(1, ...entries.map(([, n]) => n));
  return entries.map(([key, count], i) => ({
    key,
    label: labelOf(key),
    count,
    pct: total ? Math.round((count / total) * 100) : 0,
    hex: hexOf(key),
    x: area.x,
    y: area.y + i * DIST_ROW_H,
    w: area.w,
    barW: Math.round((area.w - 220) * (count / max)),
    barX: area.x + 92,
    barY: area.y + i * DIST_ROW_H + 6,
    barH: 26,
  }));
}

/**
 * 純排版：deck {name, format, main} + db（hasCard/getCard）。
 * options.analysis 可注入已算好的 analyzeDeck 結果（測試/重用）。
 * 回傳 layout 含各區塊座標與已斷行的文字行，高度依內容動態計算。
 */
export function buildDeckHealthLayout(deck, db, { width = DECK_HEALTH_WIDTH, analysis } = {}) {
  const a = analysis || analyzeDeck(deck, db);
  const summary = deckHealthSummary(a);
  const contentW = width - PAD * 2;

  // 費用曲線（幾何同牌組分享圖，標題列多留分數徽章空間）
  const curveBuckets = ['0', '1', '2', '3', '4', '5', '6', '7', '8+'];
  const curveMax = Math.max(1, ...curveBuckets.map((b) => a.curve[b] || 0));
  const curveArea = { x: PAD, y: HEADER_H, w: contentW, h: CURVE_H };
  const barSlotW = curveArea.w / curveBuckets.length;
  const curve = curveBuckets.map((label, i) => {
    const count = a.curve[label] || 0;
    const barH = Math.round(((CURVE_H - 84) * count) / curveMax);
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

  // 顏色/種類分布（左右兩欄；顏色張數含多色卡重複計，% 以主卡組張數為分母）
  const distY = HEADER_H + CURVE_H + 28;
  const colW = (contentW - 32) / 2;
  const colorEntries = Object.entries(a.colors || {}).sort((x, y) => y[1] - x[1]);
  const typeEntries = Object.entries(a.types || {}).sort((x, y) => y[1] - x[1]);
  const colorRows = distributionRows(
    colorEntries, a.total,
    (c) => SHARE_COLOR_HEX[c] || '#4a5568',
    (c) => `${COLOR_LABELS[c] || c}色`,
    { x: PAD, y: distY + 40, w: colW },
  );
  const typeRows = distributionRows(
    typeEntries, a.total,
    (t) => TYPE_HEX[t] || '#4a5568',
    (t) => TYPE_LABELS[t] || t,
    { x: PAD + colW + 32, y: distY + 40, w: colW },
  );
  const distRows = Math.max(colorRows.length, typeRows.length, 1);
  const distH = 40 + distRows * DIST_ROW_H + 12;

  // 系統 + 優缺點/建議文字區塊（先斷行再算高度）
  const maxUnits = Math.floor(contentW / 29); // 28px 字級全形約 29px
  const familyLine = (a.families || []).length
    ? `主要系統：${a.families.slice(0, 4).map((f) => `${f.name} ${f.count} 張`).join('｜')}`
    : '主要系統：無';
  const textSections = [
    { id: 'strengths', title: '✅ 優點', icon: '・', items: summary.strengths },
    { id: 'weaknesses', title: '⚠️ 缺點', icon: '・', items: summary.weaknesses },
    { id: 'advice', title: '🔧 調整建議', icon: '・', items: summary.advice },
  ].map((section) => ({
    ...section,
    lines: section.items.flatMap((item) => wrapHealthText(`${section.icon}${item}`, maxUnits)),
  }));

  let y = distY + distH + 8;
  const familyY = y + 30;
  y += 52;
  for (const section of textSections) {
    section.titleY = y + 36;
    section.linesY = y + 52;
    section.height = 52 + section.lines.length * TEXT_LINE_H + 14;
    y += section.height;
  }
  const height = y + FOOTER_H;

  return {
    width,
    height,
    title: deck?.name || '未命名牌組',
    subtitle: `${FORMAT_LABELS[deck?.format] || deck?.format || ''}・主卡組 ${a.total} 張`
      + `・平均費用 ${a.total ? a.avgCost.toFixed(1) : '—'}`
      + `・低費≤3 共 ${a.lowCost} 張・高費≥6 共 ${a.highCost} 張`
      + (a.unknown ? `・${a.unknown} 張未載入` : ''),
    score: summary.score,
    grade: summary.grade,
    scoreBadge: { cx: width - PAD - 72, cy: 96, r: 68 },
    summary,
    analysis: a,
    curve,
    curveArea,
    distY,
    colorRows,
    typeRows,
    colorTitleX: PAD,
    typeTitleX: PAD + colW + 32,
    familyLine,
    familyY,
    textSections,
    footerY: height - FOOTER_H + 44,
  };
}

function fitText(ctx, text, maxWidth) {
  const str = String(text ?? '');
  if (ctx.measureText(str).width <= maxWidth) return str;
  let out = str;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

// 繪製健檢圖（只吃 ctx 與 layout，假 ctx 可測）。
export function drawDeckHealthImage(ctx, layout) {
  const { width, height } = layout;
  ctx.fillStyle = '#14171c';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#f5c542';
  ctx.fillRect(0, 0, width, 10);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  // 標題（右側留分數徽章空間）
  ctx.fillStyle = '#f2f4f8';
  ctx.font = '700 52px "Noto Sans TC", "PingFang TC", sans-serif';
  ctx.fillText(fitText(ctx, `🩺 ${layout.title}`, width - PAD * 2 - 180), PAD, 86);
  ctx.fillStyle = '#a8b2c1';
  ctx.font = '29px "Noto Sans TC", "PingFang TC", sans-serif';
  ctx.fillText(fitText(ctx, layout.subtitle, width - PAD * 2 - 180), PAD, 134);
  ctx.fillText('牌組健檢報告', PAD, 174);

  // 健檢分數徽章
  const badge = layout.scoreBadge;
  ctx.beginPath();
  ctx.arc(badge.cx, badge.cy, badge.r, 0, Math.PI * 2);
  ctx.fillStyle = '#1f2631';
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = layout.score === null ? '#6b7686'
    : layout.score >= 80 ? '#46a758' : layout.score >= 60 ? '#f5c542' : '#e5484d';
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = '#f2f4f8';
  ctx.font = '700 56px "Noto Sans TC", sans-serif';
  ctx.fillText(layout.score === null ? '—' : String(layout.score), badge.cx, badge.cy + 8);
  ctx.fillStyle = '#a8b2c1';
  ctx.font = '26px "Noto Sans TC", sans-serif';
  ctx.fillText(`健檢 ${layout.grade} 級`, badge.cx, badge.cy + 44);
  ctx.textAlign = 'left';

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
    ctx.textAlign = 'center';
    if (bar.count > 0) {
      ctx.fillStyle = '#f2f4f8';
      ctx.font = '700 28px "Noto Sans TC", sans-serif';
      ctx.fillText(String(bar.count), bar.centerX, bar.barY - 10);
    }
    ctx.fillStyle = '#a8b2c1';
    ctx.font = '24px "Noto Sans TC", sans-serif';
    ctx.fillText(`${bar.label}費`, bar.centerX, bar.baseY + 34);
    ctx.textAlign = 'left';
  }

  // 顏色/種類分布
  ctx.fillStyle = '#a8b2c1';
  ctx.font = '26px "Noto Sans TC", "PingFang TC", sans-serif';
  ctx.fillText('顏色分布', layout.colorTitleX, layout.distY + 28);
  ctx.fillText('種類分布', layout.typeTitleX, layout.distY + 28);
  for (const row of [...layout.colorRows, ...layout.typeRows]) {
    ctx.fillStyle = '#f2f4f8';
    ctx.font = '27px "Noto Sans TC", "PingFang TC", sans-serif';
    ctx.fillText(row.label, row.x, row.y + 28);
    ctx.fillStyle = '#2a313d';
    ctx.fillRect(row.barX, row.barY, row.w - 220, row.barH);
    ctx.fillStyle = row.hex;
    if (row.barW > 0) ctx.fillRect(row.barX, row.barY, row.barW, row.barH);
    ctx.fillStyle = '#a8b2c1';
    ctx.font = '25px "Noto Sans TC", sans-serif';
    ctx.fillText(`${row.count} 張（${row.pct}%）`, row.barX + row.w - 208, row.y + 28);
  }
  if (!layout.colorRows.length && !layout.typeRows.length) {
    ctx.fillStyle = '#a8b2c1';
    ctx.font = '27px "Noto Sans TC", sans-serif';
    ctx.fillText('（尚無卡片資料）', PAD, layout.distY + 72);
  }

  // 系統 + 優缺點/建議
  ctx.fillStyle = '#a8b2c1';
  ctx.font = '27px "Noto Sans TC", "PingFang TC", sans-serif';
  ctx.fillText(fitText(ctx, layout.familyLine, width - PAD * 2), PAD, layout.familyY);
  for (const section of layout.textSections) {
    ctx.fillStyle = '#f2f4f8';
    ctx.font = '700 31px "Noto Sans TC", "PingFang TC", sans-serif';
    ctx.fillText(section.title, PAD, section.titleY);
    ctx.fillStyle = '#d7dde7';
    ctx.font = '28px "Noto Sans TC", "PingFang TC", sans-serif';
    section.lines.forEach((line, i) => {
      ctx.fillText(line, PAD + 8, section.linesY + (i + 1) * TEXT_LINE_H - 10);
    });
  }

  ctx.fillStyle = '#6b7686';
  ctx.font = '24px "Noto Sans TC", sans-serif';
  ctx.fillText('Battle Spirits 線上卡牌遊戲・牌組健檢報告（結構分析，僅供組牌參考）', PAD, layout.footerY);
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

// 產生 PNG Blob（無卡圖，不會被跨來源污染）。
export async function createDeckHealthPng(deck, db, { documentRef } = {}) {
  const doc = documentRef || (typeof document !== 'undefined' ? document : null);
  if (!doc) throw new Error('此環境不支援產生圖片');
  const layout = buildDeckHealthLayout(deck, db);
  const canvas = doc.createElement('canvas');
  canvas.width = layout.width;
  canvas.height = layout.height;
  drawDeckHealthImage(canvas.getContext('2d'), layout);
  return { blob: await canvasToPngBlob(canvas), layout };
}

// 下載入口（deckUI 分析區按鈕用）。
export async function downloadDeckHealthImage(deck, db) {
  const { blob, layout } = await createDeckHealthPng(deck, db);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = deckHealthFilename(deck?.name);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { score: layout.score, grade: layout.grade };
}
