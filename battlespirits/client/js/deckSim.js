// 牌組模擬對打（批次11）：組牌頁一鍵讓 AI 用你的牌組打 20 場，
// 對手輪替同賽制預組、先後攻交替（換邊），估計勝率供組牌參考。
// 純引擎模擬（Game + ai.js），不寫戰績/段位；結果是 AI 對打估計，
// 真人操作與對手牌組不同，勝率僅供相對比較。非同步分批跑避免凍結 UI。
//
// 批次23 批次報告（runDeckSimMatrix）：對全部同賽制正式預組（STD/ETR，
// 排除自己）逐一打固定場數，產出逐對手勝率矩陣＋白話摘要＋繪圖
// 版面資料（buildSimMatrixLayout 純函式，供 canvas/DOM 表格共用）。
import { Game } from '../../shared/engine/game.js';
import { aiRunMainStep, aiRunAttackStep, aiRunCoreStep } from '../../shared/engine/ai.js';

export const DECK_SIM_GAMES = 20;

/** 挑模擬對手：同賽制預組優先（排除同 id），不足時用全部預組輪替。 */
export function pickSimOpponents(deck, starters = [], games = DECK_SIM_GAMES) {
  const all = (Array.isArray(starters) ? starters : []).filter((s) => s && s.id !== deck?.id);
  const sameFormat = all.filter((s) => s.format === deck?.format);
  // 同系列優先（STD- 標準預組互打、ETR- 永恆互打）：示範預組強度與
  // 正式預組差很多，混打會讓勝率估計失真；自組牌組無系列前綴時用同賽制正式預組。
  const prefix = String(deck?.id || '').split('-')[0];
  const sameSeries = sameFormat.filter((s) => String(s.id).split('-')[0] === prefix);
  const official = sameFormat.filter((s) => /^(STD|ETR)-/.test(s.id));
  const pool = sameSeries.length >= 2 ? sameSeries : (official.length ? official : (sameFormat.length ? sameFormat : all));
  if (!pool.length) return [];
  return Array.from({ length: games }, (_, i) => pool[i % pool.length]);
}

/** 跑一場 AI vs AI（myIndex 0=先攻、1=後攻）。回傳 { winner, turns }，winner 為 myIndex 視角。 */
export function simulateOneGame(deck, opponentDeck, db, { myIndex = 0, difficulty = 'normal', seed } = {}) {
  const decks = myIndex === 0 ? [deck, opponentDeck] : [opponentDeck, deck];
  const game = new Game(decks, db, { seed });
  game.start();
  let safety = 0;
  while (game.winner === null && safety < 3000) {
    safety++;
    const step = game.currentStep;
    const active = game.activePlayerIndex;
    if (step === 'core') aiRunCoreStep(game, active);
    else if (step === 'main' || step === 'main2') aiRunMainStep(game, active, difficulty);
    else if (step === 'attack') aiRunAttackStep(game, active, difficulty);
    if (game.winner !== null) break;
    game.nextStep();
  }
  return {
    winner: game.winner === null ? null : (game.winner === myIndex ? 'win' : 'loss'),
    turns: game.turnNumber,
    opponentName: opponentDeck.name || opponentDeck.id || '預組',
    wentFirst: myIndex === 0,
  };
}

export function summarizeSimResults(results = []) {
  const list = Array.isArray(results) ? results : [];
  const wins = list.filter((r) => r.winner === 'win').length;
  const losses = list.filter((r) => r.winner === 'loss').length;
  const draws = list.length - wins - losses;
  const first = list.filter((r) => r.wentFirst);
  const second = list.filter((r) => !r.wentFirst);
  const rate = (xs) => (xs.length ? xs.filter((r) => r.winner === 'win').length / xs.length : null);
  const byOpponent = {};
  for (const r of list) {
    byOpponent[r.opponentName] ||= { games: 0, wins: 0 };
    byOpponent[r.opponentName].games++;
    if (r.winner === 'win') byOpponent[r.opponentName].wins++;
  }
  return {
    games: list.length, wins, losses, draws,
    winRate: list.length ? wins / list.length : 0,
    firstWinRate: rate(first), secondWinRate: rate(second),
    avgTurns: list.length ? list.reduce((s, r) => s + (r.turns || 0), 0) / list.length : 0,
    byOpponent,
  };
}

export function simSummaryText(summary) {
  if (!summary?.games) return '尚無模擬結果';
  const pct = (v) => (v === null || v === undefined ? '—' : `${Math.round(v * 100)}%`);
  return `🤖 模擬 ${summary.games} 場：${summary.wins} 勝 ${summary.losses} 敗`
    + `${summary.draws ? ` ${summary.draws} 未分` : ''}，估計勝率 ${pct(summary.winRate)}`
    + `（先攻 ${pct(summary.firstWinRate)}／後攻 ${pct(summary.secondWinRate)}，平均 ${summary.avgTurns.toFixed(1)} 回合）`;
}

/**
 * 非同步跑完整批模擬：每場之間讓出主執行緒（onProgress(done,total) 更新 UI）。
 * seedBase 固定時結果可重現（測試用）；UI 不傳則每次不同。
 */
export async function runDeckSimulation(deck, starters, db, {
  games = DECK_SIM_GAMES, difficulty = 'normal', seedBase = null, onProgress = null,
} = {}) {
  const opponents = pickSimOpponents(deck, starters, games);
  if (!opponents.length) throw new Error('找不到可用的預組對手（完整卡池可能還在載入）');
  const results = [];
  for (let i = 0; i < opponents.length; i++) {
    results.push(simulateOneGame(deck, opponents[i], db, {
      myIndex: i % 2, // 先後攻交替，消除先攻優勢偏差
      difficulty,
      seed: seedBase === null ? undefined : seedBase + i,
    }));
    onProgress?.(results.length, opponents.length);
    // 讓 UI 有機會重畫進度（每場引擎模擬約數十 ms）。
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return { results, summary: summarizeSimResults(results) };
}

// ---- 批次23：牌組模擬批次報告（逐對手勝率矩陣）----

export const DECK_SIM_MATRIX_GAMES_PER_OPPONENT = 4;

// 勝率顏色分級（版面與 UI 共用）：>=60% 綠（優勢）、>=45% 黃（均勢）、
// 其餘紅（劣勢）。rate 非有限數字回灰。
export const SIM_MATRIX_COLORS = {
  good: '#43a047', even: '#f9a825', bad: '#e53935', none: '#6b7686',
};
export function simWinRateColor(rate) {
  if (!Number.isFinite(rate)) return SIM_MATRIX_COLORS.none;
  if (rate >= 0.6) return SIM_MATRIX_COLORS.good;
  if (rate >= 0.45) return SIM_MATRIX_COLORS.even;
  return SIM_MATRIX_COLORS.bad;
}
export function simWinRateGrade(rate) {
  if (!Number.isFinite(rate)) return '無資料';
  if (rate >= 0.6) return '優勢';
  if (rate >= 0.45) return '均勢';
  return '劣勢';
}

/**
 * 矩陣對手清單：全部同賽制正式預組（id 為 STD-/ETR-，排除自己 id）。
 * deck.format 缺漏時由 id 前綴推賽制（STD→standard、ETR→eternal）；
 * 仍判不出賽制（自組牌組未標 format）則退回全部正式預組。
 */
export const SIM_MATRIX_MAX_OPPONENTS = 8; // 批次35：預組擴充後矩陣抽樣上限
export function pickSimMatrixOpponents(deck, starters = [], limit = SIM_MATRIX_MAX_OPPONENTS) {
  const official = (Array.isArray(starters) ? starters : [])
    .filter((s) => s && s.id !== deck?.id && /^(STD|ETR)-/.test(String(s.id)));
  const prefix = String(deck?.id || '').split('-')[0];
  const format = deck?.format
    || (prefix === 'STD' ? 'standard' : prefix === 'ETR' ? 'eternal' : null);
  const pool = !format ? official
    : (official.filter((s) => s.format === format).length
      ? official.filter((s) => s.format === format) : official);
  // 預組 68 副後同賽制有 30 副，全打矩陣太久：均勻抽樣至多 limit 副
  // （保持原順序、涵蓋官方/自製各段），勝率仍具代表性。
  if (!Number.isFinite(limit) || limit <= 0 || pool.length <= limit) return pool;
  const picked = [];
  for (let i = 0; i < limit; i++) picked.push(pool[Math.floor(i * pool.length / limit)]);
  return [...new Set(picked)];
}

/**
 * 批次模擬矩陣：對每個同賽制正式預組打 gamesPerOpponent 場
 * （每位對手內先後攻交替、由先攻起），非同步逐場讓出主執行緒。
 * onProgress(done, total) 每場後呼叫；seedBase 固定時結果可重現。
 * 回 { rows, totalGames, wins, losses, draws, winRate, best, worst,
 *      deckId, deckName, format, gamesPerOpponent, difficulty }
 * rows 依 starters 原順序，每列 { opponentId, opponentName, games,
 * wins, losses, draws, winRate, avgTurns }；best/worst 為勝率最高/
 * 最低的 rows 元素（平手取先出現者），無對手時 throw（同
 * runDeckSimulation 的錯誤訊息，UI 已有處理）。
 */
export async function runDeckSimMatrix(deck, starters, db, {
  gamesPerOpponent = DECK_SIM_MATRIX_GAMES_PER_OPPONENT,
  difficulty = 'normal', seedBase = null, onProgress = null,
} = {}) {
  const opponents = pickSimMatrixOpponents(deck, starters);
  if (!opponents.length) throw new Error('找不到可用的預組對手（完整卡池可能還在載入）');
  const perOpponent = Number.isFinite(Number(gamesPerOpponent))
    ? Math.max(1, Math.min(50, Math.floor(Number(gamesPerOpponent))))
    : DECK_SIM_MATRIX_GAMES_PER_OPPONENT;
  const total = opponents.length * perOpponent;
  const rows = [];
  let done = 0;
  for (const opponent of opponents) {
    const row = {
      opponentId: opponent.id,
      opponentName: opponent.name || opponent.id,
      games: 0, wins: 0, losses: 0, draws: 0, winRate: 0, avgTurns: 0,
    };
    let turnsSum = 0;
    for (let i = 0; i < perOpponent; i++) {
      const r = simulateOneGame(deck, opponent, db, {
        myIndex: i % 2, // 每位對手內先後攻交替，消除先攻優勢偏差
        difficulty,
        seed: seedBase === null ? undefined : seedBase + done,
      });
      row.games++;
      if (r.winner === 'win') row.wins++;
      else if (r.winner === 'loss') row.losses++;
      else row.draws++;
      turnsSum += r.turns || 0;
      done++;
      onProgress?.(done, total);
      // 讓 UI 有機會重畫進度（每場引擎模擬約數十 ms）。
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    row.winRate = row.games ? row.wins / row.games : 0;
    row.avgTurns = row.games ? turnsSum / row.games : 0;
    rows.push(row);
  }
  const wins = rows.reduce((s, r) => s + r.wins, 0);
  const losses = rows.reduce((s, r) => s + r.losses, 0);
  const draws = rows.reduce((s, r) => s + r.draws, 0);
  const totalGames = rows.reduce((s, r) => s + r.games, 0);
  const played = rows.filter((r) => r.games > 0);
  const best = played.length
    ? played.reduce((a, b) => (b.winRate > a.winRate ? b : a)) : null;
  const worst = played.length
    ? played.reduce((a, b) => (b.winRate < a.winRate ? b : a)) : null;
  return {
    rows,
    totalGames,
    wins,
    losses,
    draws,
    winRate: totalGames ? wins / totalGames : 0,
    best,
    worst,
    deckId: deck?.id || null,
    deckName: deck?.name || null,
    format: deck?.format || null,
    gamesPerOpponent: perOpponent,
    difficulty,
  };
}

/** 矩陣白話摘要（總勝率、最佳/最難對手）；無結果回「尚無模擬結果」。 */
export function simMatrixText(matrix) {
  if (!matrix?.totalGames || !matrix.rows?.length) return '尚無模擬結果';
  const pct = (v) => `${Math.round((Number(v) || 0) * 100)}%`;
  const foe = (row) => `${row.opponentName}（${pct(row.winRate)}，${row.wins}/${row.games} 勝）`;
  let text = `🤖 批次模擬 ${matrix.totalGames} 場（對 ${matrix.rows.length} 副預組）：`
    + `${matrix.wins} 勝 ${matrix.losses} 敗`
    + `${matrix.draws ? ` ${matrix.draws} 未分` : ''}，總勝率 ${pct(matrix.winRate)}`;
  if (matrix.best && matrix.worst && matrix.best !== matrix.worst) {
    text += `｜最佳對手：${foe(matrix.best)}｜最難對手：${foe(matrix.worst)}`;
  } else if (matrix.best) {
    text += `｜對手：${foe(matrix.best)}`;
  }
  return text;
}

/**
 * 矩陣繪圖版面（純函式，不碰 DOM/canvas）：供主代理 canvas 繪製或
 * DOM 表格共用。回 { width, height, title, subtitle, summaryText,
 * rows, totalRow, footerY }；每列含 opponentId/opponentName/戰績/
 * winRate/avgTurns、幾何 {x,y,w,h}、勝率條 bar {x,y,w,h,fillW,ratio,
 * color}、color/grade 分級與現成文字欄位（recordText/winRateText/
 * avgTurnsText）。totalRow 為總計列（同形狀，opponentName「總計」）。
 * 空矩陣也回合法版面（rows 空、總計 0 場），不 throw。
 */
export function buildSimMatrixLayout(matrix, { width = 1080 } = {}) {
  const w = Math.max(320, Math.floor(Number(width)) || 1080);
  const PAD = 48;
  const HEADER_H = 168;
  const ROW_H = 72;
  const FOOTER_H = 72;
  const contentW = w - PAD * 2;
  const nameW = Math.min(430, Math.round(contentW * 0.42));
  const barX = PAD + nameW + 16;
  const barW = Math.max(40, w - PAD - barX - 210);

  const rowsIn = Array.isArray(matrix?.rows) ? matrix.rows : [];
  const toRow = (r, i, isTotal = false) => {
    const games = Math.max(0, Math.floor(Number(r?.games)) || 0);
    const wins = Math.max(0, Math.floor(Number(r?.wins)) || 0);
    const losses = Math.max(0, Math.floor(Number(r?.losses)) || 0);
    const draws = Math.max(0, Math.floor(Number(r?.draws)) || 0);
    const winRate = Number.isFinite(r?.winRate)
      ? Math.min(1, Math.max(0, r.winRate))
      : (games ? wins / games : 0);
    const avgTurns = Number.isFinite(r?.avgTurns) ? r.avgTurns : 0;
    const y = HEADER_H + i * ROW_H;
    const color = games ? simWinRateColor(winRate) : SIM_MATRIX_COLORS.none;
    return {
      opponentId: r?.opponentId || null,
      opponentName: isTotal ? '總計' : String(r?.opponentName || r?.opponentId || '預組'),
      games, wins, losses, draws, winRate, avgTurns,
      isTotal,
      x: PAD, y, w: contentW, h: ROW_H,
      bar: {
        x: barX, y: y + 22, w: barW, h: 24,
        fillW: Math.round(barW * winRate), ratio: winRate, color,
      },
      color,
      grade: games ? simWinRateGrade(winRate) : '無資料',
      recordText: `${wins} 勝 ${losses} 敗${draws ? ` ${draws} 未分` : ''}`,
      winRateText: games ? `${Math.round(winRate * 100)}%` : '—',
      avgTurnsText: games ? `平均 ${avgTurns.toFixed(1)} 回合` : '—',
    };
  };

  const rows = rowsIn.map((r, i) => toRow(r, i));
  const totalRow = toRow({
    games: matrix?.totalGames, wins: matrix?.wins,
    losses: matrix?.losses, draws: matrix?.draws,
    winRate: matrix?.winRate,
    avgTurns: rowsIn.length
      ? rowsIn.reduce((s, r) => s + (Number(r?.avgTurns) || 0) * (Number(r?.games) || 0), 0)
        / Math.max(1, Number(matrix?.totalGames) || 0)
      : 0,
  }, Math.max(1, rows.length), true);
  const height = HEADER_H + (Math.max(1, rows.length) + 1) * ROW_H + FOOTER_H;
  const deckName = String(matrix?.deckName || '').trim();
  return {
    width: w,
    height,
    title: deckName ? `${deckName}・模擬批次報告` : '牌組模擬批次報告',
    subtitle: rows.length
      ? `對 ${rows.length} 副同賽制正式預組・共 ${totalRow.games} 場（AI 對打估計，僅供相對比較）`
      : '尚無模擬結果',
    summaryText: simMatrixText(matrix),
    rows,
    totalRow,
    headerH: HEADER_H,
    rowH: ROW_H,
    footerY: height - FOOTER_H + 44,
  };
}
