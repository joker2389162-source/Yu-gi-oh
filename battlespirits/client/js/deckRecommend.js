// 牌組推薦（批次10）：依你的收藏牌組（deckStore）與戰績勝率
// （matchRecords 的 byDeck），替每副預組評分並給調整建議：
// 哪副適合你、弱點是什麼、建議往哪個方向換牌。分析沿用
// shared/engine/deckAnalysis.js 的 analyzeDeck（曲線/折抵/提示）。
// 純函式：db 需 hasCard/getCard（createCardDatabase 形狀），可 Node 測試。
import { analyzeDeck, COLOR_LABELS } from '../../shared/engine/deckAnalysis.js';

const TIP_PENALTY = { bad: 18, warn: 8, info: 3, ok: 0 };

// analyzeDeck 的 tip code -> 換牌方向建議（給玩家看的白話）。
const SWAP_ADVICE = {
  'low-cost': '換入低費（費用≤3）精靈/據點補前期鋪場與折抵，換出部分高費卡。',
  'high-cost': '換出部分高費（費用≥6）卡，換入低費卡或折抵來源降低卡手。',
  'avg-cost': '整體往低費調整：平均費用壓到 4 以下，節奏會順很多。',
  'curve-gap': '補 3–4 費中費卡銜接中盤，避免低費鋪完後斷檔。',
  'curve-gap-2': '補費用≤2 的低費精靈/據點，讓第一回合就能動。',
  'alleviation-none': '補上對應顏色的場上卡（精靈/據點）當折抵來源，否則那些卡永遠付全額。',
  'alleviation-low': '補對應顏色的場上卡到 8 張以上，折抵才吃得滿。',
  'multi-color': '收斂到 1–2 個主色，或確認每色折抵來源都夠，避免被稀釋。',
  'no-magic': '換入幾張 Flash 魔法，Flash 時機才有防禦/解場手段。',
  'too-magic': '換出部分魔法卡，換入精靈把場面鋪起來。',
  'family-low': '往單一系統靠攏（同系統 8 張以上），連動效果才容易觸發。',
  balanced: '曲線與折抵已均衡，可依對手環境微調解場/防禦卡即可。',
};

export function swapAdviceForTip(tip) {
  return SWAP_ADVICE[tip?.code] || null;
}

function deckCardIds(deck) {
  return new Set((deck?.main || []).map((e) => e.id));
}

function dominantColors(analysis) {
  return Object.entries(analysis?.colors || {})
    .sort((a, b) => b[1] - a[1])
    .map(([color, count]) => ({ color, label: COLOR_LABELS[color] || color, count }));
}

/** 你的收藏輪廓：常用顏色（依自組牌組顏色分布加總）、牌組數。 */
export function collectionProfile(ownDecks = [], db) {
  const colorTotals = {};
  const decks = Array.isArray(ownDecks) ? ownDecks.filter(Boolean) : [];
  for (const deck of decks) {
    if (!db) break;
    const a = analyzeDeck(deck, db);
    for (const [color, n] of Object.entries(a.colors)) {
      colorTotals[color] = (colorTotals[color] || 0) + n;
    }
  }
  const favoriteColors = Object.entries(colorTotals)
    .sort((a, b) => b[1] - a[1])
    .map(([color, count]) => ({ color, label: COLOR_LABELS[color] || color, count }));
  return { deckCount: decks.length, favoriteColors };
}

function recordFor(deck, byDeck) {
  if (!Array.isArray(byDeck)) return null;
  return byDeck.find((b) => (deck.id && b.id === deck.id) || b.name === deck.name) || null;
}

function scoreDeck({ deck, analysis, profile, ownDecks, record }) {
  let score = 100;
  const reasons = [];
  const weaknesses = [];
  const swaps = [];
  for (const tip of analysis.tips) {
    score -= TIP_PENALTY[tip.level] || 0;
    if (tip.level === 'bad' || tip.level === 'warn') weaknesses.push(tip.message);
    const advice = swapAdviceForTip(tip);
    if (advice && !swaps.includes(advice)) swaps.push(advice);
  }
  if (!weaknesses.length) weaknesses.push('曲線與折抵來源均衡，沒有明顯弱點。');
  if (analysis.unknown > 0) {
    // 完整卡池未載入（永恆預組）或卡號查不到：分析不完整，降分並明說。
    score -= 25;
    weaknesses.unshift(`有 ${analysis.unknown} 張卡目前查不到（完整卡池載入中或版本不同），分析僅供參考。`);
  }

  // 收藏親和：主色是你常用的顏色 +分；與自組牌組重疊卡越多越好上手。
  const colors = dominantColors(analysis);
  const mainColor = colors[0] || null;
  const favRank = mainColor
    ? profile.favoriteColors.findIndex((c) => c.color === mainColor.color) : -1;
  if (favRank === 0) { score += 12; reasons.push(`主色${mainColor.label}色正是你收藏牌組最常用的顏色，上手最快。`); }
  else if (favRank > 0 && favRank < 3) { score += 6; reasons.push(`主色${mainColor.label}色是你常用的顏色之一。`); }

  const ids = deckCardIds(deck);
  let overlap = 0;
  for (const own of ownDecks) {
    for (const id of deckCardIds(own)) if (ids.has(id)) overlap++;
  }
  const overlapBonus = Math.min(10, overlap);
  if (overlapBonus >= 3) {
    score += overlapBonus;
    reasons.push(`與你的自組牌組重疊 ${overlap} 種卡，熟悉的卡多。`);
  }

  // 戰績：用過且樣本夠（≥3 場）才依勝率調整，避免 1 場定生死。
  if (record && record.games >= 3 && record.winRate !== null) {
    const adj = Math.round((record.winRate - 0.5) * 40);
    score += adj;
    reasons.push(`你用這副打過 ${record.games} 場，勝率 ${Math.round(record.winRate * 100)}%（${record.wins} 勝 ${record.losses} 敗）。`);
  } else if (record && record.games > 0) {
    reasons.push(`你用這副打過 ${record.games} 場（樣本少，勝率僅供參考）。`);
  }

  if (analysis.avgCost > 0 && analysis.avgCost <= 3.6) {
    reasons.push(`平均費用 ${analysis.avgCost.toFixed(1)}，節奏偏快、好上手。`);
  }
  const topFamily = analysis.families[0];
  if (topFamily && topFamily.count >= 8) {
    reasons.push(`系統集中（${topFamily.name} ${topFamily.count} 張），連動效果容易觸發。`);
  }
  if (!reasons.length) reasons.push('整體均衡，適合作為嘗試新打法的起點。');

  return {
    deck,
    score: Math.max(0, Math.min(130, Math.round(score))),
    reasons,
    weaknesses: weaknesses.slice(0, 3),
    swaps: swaps.slice(0, 3),
    mainColor,
    colors,
    record: record
      ? { games: record.games, wins: record.wins, losses: record.losses, winRate: record.winRate }
      : null,
    needsFullPool: analysis.unknown > 0,
    analysis: {
      total: analysis.total,
      avgCost: analysis.avgCost,
      lowCost: analysis.lowCost,
      highCost: analysis.highCost,
    },
  };
}

/**
 * 推薦預組：starters 為預組清單、ownDecks 為收藏牌組、byDeck 為
 * computeMatchStats(records).byDeck、db 為卡片資料庫。
 * 回傳 { profile, recommendations（依分數排序取 topN）, ownDeckAdvice }
 * ownDeckAdvice：你自己的牌組中分析最弱/勝率最低的一副調整建議（沒有
 * 自組牌組回 null）。
 */
export function recommendDecks({ starters = [], ownDecks = [], byDeck = [], db, topN = 3 } = {}) {
  const own = Array.isArray(ownDecks) ? ownDecks.filter(Boolean) : [];
  const profile = collectionProfile(own, db);
  const scored = (Array.isArray(starters) ? starters : [])
    .filter(Boolean)
    .map((deck) => scoreDeck({
      deck,
      analysis: analyzeDeck(deck, db),
      profile,
      ownDecks: own,
      record: recordFor(deck, byDeck),
    }))
    .sort((a, b) => b.score - a.score || a.deck.name.localeCompare(b.deck.name));

  let ownDeckAdvice = null;
  if (own.length && db) {
    const ownScored = own
      .filter((d) => (d.main || []).some((e) => e.qty > 0))
      .map((deck) => scoreDeck({
        deck,
        analysis: analyzeDeck(deck, db),
        profile,
        ownDecks: own.filter((d) => d !== deck),
        record: recordFor(deck, byDeck),
      }))
      .sort((a, b) => a.score - b.score);
    ownDeckAdvice = ownScored[0] || null;
  }

  return {
    profile,
    recommendations: scored.slice(0, Math.max(1, topN)),
    all: scored,
    ownDeckAdvice,
  };
}
