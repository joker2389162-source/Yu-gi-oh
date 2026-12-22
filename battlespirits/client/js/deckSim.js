// 牌組模擬對打（批次11）：組牌頁一鍵讓 AI 用你的牌組打 20 場，
// 對手輪替同賽制預組、先後攻交替（換邊），估計勝率供組牌參考。
// 純引擎模擬（Game + ai.js），不寫戰績/段位；結果是 AI 對打估計，
// 真人操作與對手牌組不同，勝率僅供相對比較。非同步分批跑避免凍結 UI。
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
