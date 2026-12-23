// 牌組對戰配對推薦（批次19）：依段位分＋近期勝率，推薦適合的
// AI 難度與對手預組（標準/永恆），讓單機對戰難度跟著實力走，
// 不用自己猜該打哪一副。純函式，starters/records 由呼叫端注入。
import { rankTierFor, sanitizeRating } from '../../shared/engine/rank.js';

export const RECOMMEND_DIFFICULTY_LABELS = { easy: '簡單', normal: '普通', hard: '困難' };

// 段位 -> 基準推薦（難度、預組組別）。永恆預組含契約/Brave/煌臨等
// 進階機制，鑽石以上才推薦；青銅先用簡單 AI＋標準預組練流程。
const TIER_PLAN = {
  bronze: { difficulty: 'easy', group: 'standard' },
  silver: { difficulty: 'normal', group: 'standard' },
  gold: { difficulty: 'normal', group: 'standard' },
  platinum: { difficulty: 'hard', group: 'standard' },
  diamond: { difficulty: 'hard', group: 'eternal' },
  master: { difficulty: 'hard', group: 'eternal' },
};
const DIFF_ORDER = ['easy', 'normal', 'hard'];

/** 近期（最近 limit 場有勝負紀錄）勝率；場數不足回 null。 */
export function recentWinRate(records = [], limit = 10) {
  const decided = (Array.isArray(records) ? records : [])
    .filter((r) => r && (r.result === 'win' || r.result === 'loss'
      || r.won === true || r.won === false
      || (Number.isInteger(r.winnerIndex) && Number.isInteger(r.myIndex))))
    .slice(0, limit);
  if (decided.length < 5) return null;
  const wins = decided.filter((r) => r.result === 'win' || r.won === true
    || (Number.isInteger(r.winnerIndex) && r.winnerIndex === r.myIndex)).length;
  return { games: decided.length, wins, rate: wins / decided.length };
}

/**
 * 推薦對手：{ difficulty, group, deck, tier, adjusted, reason }
 * - 基準依段位；近期勝率 >=70% 難度升一級（或標準->永恆），
 *   <=30% 降一級（或永恆->標準），避免連勝無聊/連敗挫折。
 * - deck 從目標組別預組中依段位分輪替挑一副（同分穩定、升段換對手），
 *   避開 excludeDeckId（自己正在用的預組）除非沒得選。
 */
export function recommendOpponent({ rating = 0, starters = [], records = [], excludeDeckId = null } = {}) {
  const score = sanitizeRating(rating);
  const tier = rankTierFor(score);
  const base = TIER_PLAN[tier.id] || TIER_PLAN.bronze;
  let difficulty = base.difficulty;
  let group = base.group;
  let adjusted = null;
  const recent = recentWinRate(records);
  if (recent && recent.rate >= 0.7) {
    const i = DIFF_ORDER.indexOf(difficulty);
    if (i < DIFF_ORDER.length - 1) { difficulty = DIFF_ORDER[i + 1]; adjusted = 'up'; }
    else if (group === 'standard') { group = 'eternal'; adjusted = 'up'; }
  } else if (recent && recent.rate <= 0.3) {
    const i = DIFF_ORDER.indexOf(difficulty);
    if (group === 'eternal') { group = 'standard'; adjusted = 'down'; }
    else if (i > 0) { difficulty = DIFF_ORDER[i - 1]; adjusted = 'down'; }
  }
  const all = (Array.isArray(starters) ? starters : []).filter((s) => s && s.id);
  let pool = all.filter((s) => s.group === group);
  if (!pool.length) pool = all.filter((s) => s.group === 'standard');
  if (!pool.length) pool = all;
  const usable = pool.filter((s) => s.id !== excludeDeckId);
  const candidates = usable.length ? usable : pool;
  const deck = candidates.length
    ? candidates[Math.floor(score / 100) % candidates.length]
    : null;
  const groupLabel = group === 'eternal' ? '永恆賽預組' : '標準賽預組';
  let reason = `依你的段位（${tier.icon} ${tier.label} ${score} 分）推薦${RECOMMEND_DIFFICULTY_LABELS[difficulty]} AI＋${groupLabel}`;
  if (adjusted === 'up' && recent) {
    reason += `；近期 ${recent.games} 場勝率 ${Math.round(recent.rate * 100)}%，幫你把挑戰往上調一級`;
  } else if (adjusted === 'down' && recent) {
    reason += `；近期 ${recent.games} 場勝率 ${Math.round(recent.rate * 100)}%，先降一級找回節奏`;
  }
  return { difficulty, group, deck, tier, rating: score, adjusted, recent, reason };
}
