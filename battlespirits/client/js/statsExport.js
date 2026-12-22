// 戰績匯出（批次14）：CSV 下載＋月報彙總＋SVG 月報圖。
//
// 設計原則（同 matchRecords.js）：純函式（CSV/彙總/SVG 字串生成）與
// DOM 下載分離，Node 可測。輸入 records 為 matchRecords 格式
// （buildMatchRecord 的形狀）；不合法/未結束的紀錄自動略過。
// 月份以「本地時間」計（finishedAt 轉本地年月），與玩家看到的日期一致。

import {
  buildMatchRecord, computeMatchStats,
  MATCH_MODES, MATCH_MODE_LABELS, AI_DIFFICULTY_LABELS,
  DECK_COLORS, DECK_COLOR_LABELS,
} from './matchRecords.js';

const normalize = (records) => (Array.isArray(records) ? records : [])
  .map((r) => buildMatchRecord(r))
  .filter(Boolean);

const pad2 = (n) => String(n).padStart(2, '0');

// 本地時間格式化 YYYY/MM/DD HH:mm:ss（CSV 用，Excel 可直接解析）。
export function formatRecordDateTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} `
    + `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

// CSV 欄位跳脫：含逗號/引號/換行 → 雙引號包覆、內部引號加倍。
// 另防 CSV 公式注入：以 = + - @ 開頭的文字（牌組名等）前綴單引號，
// 避免 Excel/Sheets 把它當公式執行。
export function csvEscape(value) {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\r\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

export const CSV_HEADERS = [
  '日期時間', '模式', '結果', '我的牌組', '對手牌組', '我的主色', '對手主色',
  '先後攻', '回合數', 'AI難度', '結束原因', '紀錄ID',
];

function resultLabel(r) {
  if (r.result === 'win') return '勝';
  if (r.result === 'loss') return '敗';
  return r.winnerIndex === 0 ? '玩家1勝' : '玩家2勝'; // 本機雙人
}

// 戰績 → CSV 字串（UTF-8 BOM 開頭，Excel 開中文不亂碼；CRLF 換行）。
// 順序沿用輸入順序（loadMatchRecords 為最新在前）。
// opts.bom=false 可關閉 BOM（給其他程式串接用）。
export function recordsToCsv(records, { bom = true } = {}) {
  const rows = [CSV_HEADERS.join(',')];
  for (const r of normalize(records)) {
    const hotseat = r.mode === 'hotseat';
    rows.push([
      formatRecordDateTime(r.finishedAt),
      MATCH_MODE_LABELS[r.mode] || r.mode,
      resultLabel(r),
      hotseat ? (r.deckNames[0] || '') : (r.myDeckName || ''),
      hotseat ? (r.deckNames[1] || '') : (r.opponentDeckName || ''),
      r.myColor ? DECK_COLOR_LABELS[r.myColor] : '',
      r.opponentColor ? DECK_COLOR_LABELS[r.opponentColor] : '',
      r.wentFirst === null ? '' : (r.wentFirst ? '先攻' : '後攻'),
      r.turns ?? '',
      r.aiDifficulty ? AI_DIFFICULTY_LABELS[r.aiDifficulty] : '',
      r.endReason || '',
      r.id,
    ].map(csvEscape).join(','));
  }
  return `${bom ? '\uFEFF' : ''}${rows.join('\r\n')}\r\n`;
}

const rate = (wins, losses) => (wins + losses > 0 ? wins / (wins + losses) : null);
const emptyBucket = () => ({ games: 0, wins: 0, losses: 0, winRate: null });
const finishBucket = (b) => { b.winRate = rate(b.wins, b.losses); return b; };

// 月報彙總：{ year, month } month 為 1–12，省略時用目前本地年月。
// 回傳物件欄位：
//   year/month/label、total/wins/losses/winRate/hotseatGames、
//   byMode（四模式，含 label）、byDeck（同 computeMatchStats 排序）、
//   byMyColor/byOpponentColor（只含出現過的顏色，含 label）、
//   byDifficulty、byFirstSecond、
//   longestWinStreak/longestLossStreak（依時間序，只算有勝負視角的
//     對局；本機雙人不計也不中斷連勝）、
//   avgTurns/totalTurns（只算有回合數的紀錄）、
//   mostPlayedDeck（場次最多）、bestWinRateDeck（至少 3 場中勝率最高，
//     無則 null）、daily（該月每日 {day,games,wins,losses}，全月補齊）
export function monthlyReport(records, { year, month } = {}) {
  const now = new Date();
  const y = year === undefined ? now.getFullYear() : Math.floor(year);
  const m = month === undefined ? now.getMonth() + 1 : Math.floor(month);
  if (!Number.isInteger(y) || y < 1970 || y > 9999 || !Number.isInteger(m) || m < 1 || m > 12) {
    throw new RangeError(`月報年月不合法：year=${year}, month=${month}（month 應為 1–12）`);
  }
  const inMonth = normalize(records).filter((r) => {
    const d = new Date(r.finishedAt);
    return d.getFullYear() === y && d.getMonth() + 1 === m;
  });
  const stats = computeMatchStats(inMonth);

  const byMode = Object.fromEntries(MATCH_MODES.map((mode) => [
    mode, { mode, label: MATCH_MODE_LABELS[mode], ...stats.byMode[mode] },
  ]));
  const byDifficulty = Object.fromEntries(Object.keys(AI_DIFFICULTY_LABELS).map((d) => [
    d, { difficulty: d, label: AI_DIFFICULTY_LABELS[d], ...stats.byDifficulty[d] },
  ]));
  const colorBuckets = (pick) => {
    const map = new Map(DECK_COLORS.map((c) => [
      c, { color: c, label: DECK_COLOR_LABELS[c], ...emptyBucket() },
    ]));
    for (const r of inMonth) {
      if (r.result !== 'win' && r.result !== 'loss') continue;
      const color = pick(r);
      if (!color || !map.has(color)) continue;
      const b = map.get(color);
      b.games++;
      if (r.result === 'win') b.wins++; else b.losses++;
    }
    return [...map.values()].filter((b) => b.games > 0)
      .map(finishBucket)
      .sort((a, b) => b.games - a.games || b.wins - a.wins);
  };

  // 連勝/連敗：依時間由舊到新，只看有勝負視角的對局
  const chronological = [...inMonth]
    .filter((r) => r.result === 'win' || r.result === 'loss')
    .sort((a, b) => Date.parse(a.finishedAt) - Date.parse(b.finishedAt));
  let longestWinStreak = 0;
  let longestLossStreak = 0;
  let curWin = 0;
  let curLoss = 0;
  for (const r of chronological) {
    if (r.result === 'win') { curWin++; curLoss = 0; } else { curLoss++; curWin = 0; }
    longestWinStreak = Math.max(longestWinStreak, curWin);
    longestLossStreak = Math.max(longestLossStreak, curLoss);
  }

  const withTurns = inMonth.filter((r) => r.turns !== null);
  const totalTurns = withTurns.reduce((s, r) => s + r.turns, 0);

  const daysInMonth = new Date(y, m, 0).getDate();
  const daily = Array.from({ length: daysInMonth }, (_, i) => ({
    day: i + 1, games: 0, wins: 0, losses: 0,
  }));
  for (const r of inMonth) {
    const bucket = daily[new Date(r.finishedAt).getDate() - 1];
    bucket.games++;
    if (r.result === 'win') bucket.wins++;
    if (r.result === 'loss') bucket.losses++;
  }

  const bestWinRateDeck = stats.byDeck
    .filter((d) => d.games >= 3 && d.winRate !== null)
    .sort((a, b) => b.winRate - a.winRate || b.games - a.games)[0] || null;

  return {
    year: y,
    month: m,
    label: `${y}年${m}月`,
    total: stats.total,
    wins: stats.wins,
    losses: stats.losses,
    winRate: stats.winRate,
    hotseatGames: stats.byMode.hotseat.games,
    byMode,
    byDeck: stats.byDeck,
    byMyColor: colorBuckets((r) => r.myColor),
    byOpponentColor: stats.byOpponentColor,
    byDifficulty,
    byFirstSecond: stats.byFirstSecond,
    longestWinStreak,
    longestLossStreak,
    totalTurns,
    avgTurns: withTurns.length ? totalTurns / withTurns.length : null,
    mostPlayedDeck: stats.byDeck[0] || null,
    bestWinRateDeck,
    daily,
  };
}

const escXml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
}[c]));
const pct = (v) => (v === null || v === undefined ? '—' : `${Math.round(v * 100)}%`);
const COLOR_HEX = {
  white: '#c9ced6', red: '#d64545', yellow: '#e3b505',
  blue: '#3b82c4', green: '#3f9e4d', purple: '#8b5cf6',
};

// 月報 → 可下載的 SVG 圖字串（純字串生成、無外部資源、文字皆 XML 跳脫）。
// 內容：標題/總覽、每日場次長條圖（勝=綠、敗=紅堆疊）、依模式勝率橫條、
// 依牌組（前 5）勝率橫條、依對手主色勝率橫條。
export function monthlyReportSvg(report, { width = 800 } = {}) {
  const r = report || {};
  const W = Math.max(480, Math.floor(width) || 800);
  const pad = 28;
  const innerW = W - pad * 2;
  const parts = [];
  let y = 0;
  const text = (x, yy, str, { size = 14, weight = 'normal', fill = '#222', anchor = 'start' } = {}) => {
    parts.push(`<text x="${x}" y="${yy}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}" font-family="'Noto Sans TC','Microsoft JhengHei',sans-serif">${escXml(str)}</text>`);
  };
  const barRow = (label, bucket, yy, color = '#3b82c4') => {
    const labelW = 150;
    const barW = innerW - labelW - 130;
    const w = bucket.winRate === null || bucket.winRate === undefined
      ? 0 : Math.round(barW * bucket.winRate);
    text(pad, yy + 13, label, { size: 13 });
    parts.push(`<rect x="${pad + labelW}" y="${yy}" width="${barW}" height="14" rx="3" fill="#e8e8e8"/>`);
    if (w > 0) parts.push(`<rect x="${pad + labelW}" y="${yy}" width="${w}" height="14" rx="3" fill="${color}"/>`);
    text(pad + labelW + barW + 10, yy + 13,
      `${bucket.wins}勝 ${bucket.losses}敗（${pct(bucket.winRate)}）`, { size: 13, fill: '#555' });
    return yy + 24;
  };
  const section = (title, yy) => {
    text(pad, yy + 16, title, { size: 16, weight: 'bold' });
    return yy + 28;
  };

  y = 44;
  text(pad, y, `⚔️ Battle Spirits 戰績月報・${r.label || ''}`, { size: 24, weight: 'bold' });
  y += 34;
  const avgText = r.avgTurns === null || r.avgTurns === undefined ? '—' : r.avgTurns.toFixed(1);
  text(pad, y,
    `共 ${r.total || 0} 場・${r.wins || 0} 勝 ${r.losses || 0} 敗・勝率 ${pct(r.winRate)}`
    + `・最長連勝 ${r.longestWinStreak || 0}・平均 ${avgText} 回合`
    + (r.hotseatGames ? `・本機雙人 ${r.hotseatGames} 場` : ''),
    { size: 15, fill: '#444' });
  y += 16;
  parts.push(`<line x1="${pad}" y1="${y}" x2="${W - pad}" y2="${y}" stroke="#ccc"/>`);
  y += 10;

  // 每日場次（堆疊長條：勝綠、敗紅、雙人灰）
  y = section('每日場次', y);
  const daily = Array.isArray(r.daily) ? r.daily : [];
  const maxGames = Math.max(1, ...daily.map((d) => d.games));
  const chartH = 110;
  const slot = daily.length ? innerW / daily.length : innerW;
  const barW = Math.max(2, Math.floor(slot * 0.7));
  daily.forEach((d, i) => {
    const x = pad + i * slot + (slot - barW) / 2;
    const other = Math.max(0, d.games - d.wins - d.losses);
    let cy = y + chartH;
    for (const [n, color] of [[d.wins, '#3f9e4d'], [d.losses, '#d64545'], [other, '#999']]) {
      if (!n) continue;
      const h = Math.max(2, Math.round((chartH * n) / maxGames));
      cy -= h;
      parts.push(`<rect x="${x.toFixed(1)}" y="${cy}" width="${barW}" height="${h}" fill="${color}"><title>${d.day}日：${d.games}場 ${d.wins}勝 ${d.losses}敗</title></rect>`);
    }
    if (d.day === 1 || d.day % 5 === 0 || d.day === daily.length) {
      text(x + barW / 2, y + chartH + 16, String(d.day), { size: 11, fill: '#777', anchor: 'middle' });
    }
  });
  parts.push(`<line x1="${pad}" y1="${y + chartH}" x2="${W - pad}" y2="${y + chartH}" stroke="#ccc"/>`);
  y += chartH + 30;

  y = section('依模式勝率', y);
  for (const mode of MATCH_MODES) {
    const b = r.byMode?.[mode];
    if (b && b.games > 0) y = barRow(`${b.label}（${b.games}場）`, b, y);
  }
  y += 8;

  const topDecks = (Array.isArray(r.byDeck) ? r.byDeck : []).slice(0, 5);
  if (topDecks.length) {
    y = section('依牌組勝率（前 5）', y);
    for (const d of topDecks) y = barRow(`${d.name}（${d.games}場）`, d, y, '#8b5cf6');
    y += 8;
  }

  const oppColors = Array.isArray(r.byOpponentColor) ? r.byOpponentColor : [];
  if (oppColors.length) {
    y = section('依對手主色勝率', y);
    for (const b of oppColors) {
      y = barRow(`${b.label}色（${b.games}場）`, b, y, COLOR_HEX[b.color] || '#3b82c4');
    }
    y += 8;
  }

  if (!r.total) {
    text(pad, y + 16, '本月尚無對戰紀錄。', { size: 15, fill: '#888' });
    y += 36;
  }
  const H = y + pad;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escXml(`戰績月報 ${r.label || ''}`)}">`
    + `<title>戰績月報 ${escXml(r.label || '')}</title>`
    + `<rect width="${W}" height="${H}" fill="#ffffff"/>`
    + parts.join('')
    + '</svg>';
}

// 建議檔名（UI 下載用）。
export function recordsCsvFilename(date = new Date()) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  return `battle-spirits-戰績-${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}.csv`;
}
export function monthlyReportFilename(report, ext = 'svg') {
  return `battle-spirits-月報-${report?.year || ''}-${pad2(report?.month || 1)}.${ext}`;
}

// DOM 下載輔助：瀏覽器用 Blob＋暫時 <a> 觸發下載，回 true；
// Node/不支援環境安全 no-op 回 false（不拋錯，UI 可據此提示）。
export function downloadTextFile(filename, content, mime = 'text/plain;charset=utf-8') {
  try {
    if (typeof document === 'undefined' || typeof URL === 'undefined'
      || typeof URL.createObjectURL !== 'function' || typeof Blob === 'undefined') {
      return false;
    }
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename || 'download.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}
