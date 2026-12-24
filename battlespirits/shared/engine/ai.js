// 規則式 AI（非搜尋樹），三級難度：
//  - easy（簡單）：隨機次優選擇、少用 Flash、攔截/爆發常放水，但所有操作仍合法、
//    不會卡死（激突必攔、攻擊放棄有記憶避免無限迴圈）。
//  - normal（普通）：原本的 AI 行為不變（先打最貴的、能打就打、能發就發）。
//  - hard（困難）：費用曲線/折抵規劃（先鋪同色便宜卡再召大卡）、保留核心給
//    Flash 並判斷使用時機、攻擊/攔截交換計算（BP 交換、符號傷害、致命判斷、
//    不做虧本攻擊、保留攔截者防反打）、主要步驟二補場＋貼核心升級、
//    效果目標依威脅度選擇（見 game.js 的 _aiCandidateScore）。
//
// difficulty 參數形式：
//  - 字串 'easy' | 'normal' | 'hard'：套用到該函式的行動玩家。
//  - 物件 { 0: 'hard', 1: 'easy' }：AI 對 AI 時逐玩家指定。
//  - 物件 { level: 'easy', rng: fn }：測試用，可注入亂數來源。
// 未指定時預設 normal，既有呼叫端（simulate/stress/舊測試）行為不變。
// 批次20 困難 lookahead：hard 預設開啟——主要步驟一的「第一張召喚」與
// 攻擊步驟的「第一隻攻擊者」會在 game clone 上模擬「我方行動→對手以
// hard AI 跑完主步驟+攻擊步驟反擊」，以 evaluateBoard 選最佳候選。
// 關閉方式（A/B 對照舊 hard）：{ level:'hard', lookahead:false } 或
// 逐玩家 { 0:'hard', 1:{ level:'hard', lookahead:false } }。
// 可選 lookaheadBudgetMs（每決策時間預算）/ lookaheadCandidates（候選上限）。
// 批次21 困難 lookahead 擴充：攔截決策（攔截者選擇/不攔截）與 Flash
// 使用決策（用哪張/不用）也在 clone 上模擬「本次戰鬥結算＋本攻擊步驟
// 剩餘攻擊（雙方舊 hard）」後以 evaluateBoard 選最佳，baseline 加先驗分。
// 只關戰鬥模擬、保留批次20 主步驟/攻擊模擬（A/B 對照批次20）：
// { level:'hard', combatLookahead:false }；lookahead:false 則全部關閉、
// 行為與批次19 舊 hard 完全一致。戰鬥決策頻率高，預設預算/候選上限
// 比主步驟小（80ms/4 候選），lookaheadBudgetMs/Candidates 有指定時沿用。
// 線上模式雙方都是真人、不呼叫本檔；本機雙人也不呼叫。

import { parseCardEffects } from './effects.js';

// 批次36 官方重抽 AI 判斷：手牌沒有低費可打的卡（費用<=3 的精靈/據點）
// 或全是高費魔法時重抽；簡單難度不重抽（隨意打）。
export function aiShouldMulligan(game, playerIdx, difficulty = 'normal') {
  const level = normalizeDifficulty(difficulty, playerIdx);
  if (level === 'easy') return false;
  const hand = game.players[playerIdx].hand.map((id) => game.db.getCard(id));
  const playable = hand.filter((c) => c.cost <= 3 && c.type !== 'magic');
  return playable.length === 0;
}

export const AI_DIFFICULTIES = ['easy', 'normal', 'hard'];
export const AI_DIFFICULTY_LABELS = { easy: '簡單', normal: '普通', hard: '困難' };

export function normalizeDifficulty(difficulty, playerIdx) {
  if (typeof difficulty === 'string') {
    return AI_DIFFICULTIES.includes(difficulty) ? difficulty : 'normal';
  }
  if (difficulty && typeof difficulty === 'object') {
    let v = playerIdx != null && difficulty[playerIdx] !== undefined
      ? difficulty[playerIdx]
      : difficulty.level;
    if (v && typeof v === 'object') v = v.level; // { 1: { level:'hard', lookahead:false } }
    return AI_DIFFICULTIES.includes(v) ? v : 'normal';
  }
  return 'normal';
}

// 批次20：困難 lookahead 是否開啟（預設開；明確 lookahead:false 才關）。
export function lookaheadEnabled(difficulty, playerIdx) {
  if (normalizeDifficulty(difficulty, playerIdx) !== 'hard') return false;
  if (!difficulty || typeof difficulty !== 'object') return true;
  const perPlayer = playerIdx != null ? difficulty[playerIdx] : undefined;
  if (perPlayer && typeof perPlayer === 'object' && perPlayer.lookahead !== undefined) {
    return perPlayer.lookahead !== false;
  }
  return difficulty.lookahead !== false;
}

// 批次21：戰鬥（攔截/Flash）lookahead 是否開啟。lookahead:false 全關；
// combatLookahead:false 只關戰鬥模擬（= 批次20 行為，A/B 對照用）。
export function combatLookaheadEnabled(difficulty, playerIdx) {
  if (!lookaheadEnabled(difficulty, playerIdx)) return false;
  if (!difficulty || typeof difficulty !== 'object') return true;
  const perPlayer = playerIdx != null ? difficulty[playerIdx] : undefined;
  if (perPlayer && typeof perPlayer === 'object' && perPlayer.combatLookahead !== undefined) {
    return perPlayer.combatLookahead !== false;
  }
  return difficulty.combatLookahead !== false;
}

function lookaheadOptions(difficulty, playerIdx) {
  const perPlayer = difficulty && typeof difficulty === 'object' && playerIdx != null
    ? difficulty[playerIdx] : undefined;
  const src = (perPlayer && typeof perPlayer === 'object') ? perPlayer : difficulty;
  const budgetMs = src && Number.isFinite(src.lookaheadBudgetMs)
    ? Math.max(0, src.lookaheadBudgetMs) : LOOKAHEAD_BUDGET_MS;
  const maxCandidates = src && Number.isFinite(src.lookaheadCandidates)
    ? Math.max(2, Math.floor(src.lookaheadCandidates)) : LOOKAHEAD_MAX_CANDIDATES;
  const horizon = src && src.lookaheadHorizon === 'oppMain' ? 'oppMain' : 'full';
  // 批次21 戰鬥決策：未指定預算/候選時用較小預設（決策頻率高）；
  // 有指定 lookaheadBudgetMs/Candidates 時沿用指定值（測試可放大/歸零）。
  const combatBudgetMs = src && Number.isFinite(src.lookaheadBudgetMs)
    ? Math.max(0, src.lookaheadBudgetMs) : COMBAT_LOOKAHEAD_BUDGET_MS;
  const combatMaxCandidates = src && Number.isFinite(src.lookaheadCandidates)
    ? Math.max(2, Math.floor(src.lookaheadCandidates)) : COMBAT_LOOKAHEAD_MAX_CANDIDATES;
  return { budgetMs, maxCandidates, horizon, combatBudgetMs, combatMaxCandidates };
}

function rngFor(difficulty) {
  return (difficulty && typeof difficulty === 'object' && typeof difficulty.rng === 'function')
    ? difficulty.rng
    : Math.random;
}

// 把難度同步到 game，讓引擎的效果自動選目標（game.js）知道這位玩家是
// 困難（依威脅度）還是簡單（隨機次優）。只同步明確指定的玩家；
// 真人玩家不在 aiDifficulties 裡，維持原本的選目標行為。
function syncDifficulty(game, playerIdx, difficulty) {
  if (playerIdx == null) return;
  if (difficulty && typeof difficulty === 'object'
      && difficulty[playerIdx] === undefined && difficulty.level === undefined) return;
  game.aiDifficulties = game.aiDifficulties || {};
  game.aiDifficulties[playerIdx] = normalizeDifficulty(difficulty, playerIdx);
}

function affordableHandCards(game, playerIdx) {
  const p = game._p(playerIdx);
  return p.hand
    .map((cardId, handIndex) => ({ cardId, handIndex, card: game.db.getCard(cardId) }))
    // 必須把「折抵後費用＋召喚最低放置能量」一起算，只看費用會在真實卡上
    // 選到打不起的卡、讓 playCard 拋例外把 AI 回合卡死。
    .filter(({ card }) => game.canAffordPlay(playerIdx, card));
}

function handCards(game, playerIdx) {
  return game._p(playerIdx).hand
    .map((cardId, handIndex) => ({ cardId, handIndex, card: game.db.getCard(cardId) }));
}

// 批次19 評估函數強化：效果動作依實際收益計價（舊版只看「有沒有
// 效果」一律 +0.7，抽牌/破壞與微小 BP+ 同價，召喚規劃會選錯牌）。
// 觸發型（召喚時/攻擊時）全價、常駐型打折、爆發條款另有 burstSetScore。
const ACTION_VALUE = {
  destroy: 2.6, bounce: 2.2, bottomDeck: 2.4, topDeck: 2.0,
  exhaust: 1.6, coreRemove: 1.8, draw: 1.5, search: 1.6,
  trashToHand: 1.4, summonFree: 2.4, mill: 1.1, discardOpponentHand: 1.5,
  refresh: 1.2, unblockable: 1.3, bpModify: 0.7, coreFromTrash: 0.7,
  coreFromReserve: 0.5, lifeGain: 1.0, damage: 1.8, forcedAttack: 0.9,
  combatLock: 1.1, effectLoss: 1.2, symbolSet: 1.0,
};
const effectValueCache = new WeakMap();
export function effectClauseValue(card) {
  const cached = effectValueCache.get(card);
  if (cached !== undefined) return cached;
  const v = computeEffectClauseValue(card);
  effectValueCache.set(card, v);
  return v;
}
function computeEffectClauseValue(card) {
  let v = 0;
  for (const clause of parseCardEffects(card)) {
    if (!clause.actions.length) continue;
    let clauseValue = 0;
    for (const a of clause.actions) {
      clauseValue += (ACTION_VALUE[a.type] ?? 0.45) * (a.all ? 1.7 : 1)
        * (a.count && a.count > 1 ? 1 + Math.min(2, a.count - 1) * 0.35 : 1);
    }
    // 常駐/條件型效果兌現較慢打折；爆發條款不計（設置價值另算）
    if (clause.kind === 'burst') continue;
    if (clause.trigger === 'static' || clause.conditionalIgnored) clauseValue *= 0.55;
    v += Math.min(3.2, clauseValue);
  }
  return Math.min(4.5, v);
}

// 關鍵字戰鬥價值：激突逼攔、不可攔截/指定攻擊繞防、裝甲/不死抗移除。
const keywordValueCache = new WeakMap();
function keywordValue(card) {
  const cached = keywordValueCache.get(card);
  if (cached !== undefined) return cached;
  const v = computeKeywordValue(card);
  keywordValueCache.set(card, v);
  return v;
}
function computeKeywordValue(card) {
  const text = card.text || '';
  let v = 0;
  if (/激突/.test(text)) v += 0.7;
  if (/ブロックされない|指定してアタック/.test(text)) v += 0.8;
  if (/破壊されない|消滅しない|手札に戻らない/.test(text)) v += 0.7;
  if (/煌臨/.test(text)) v += 0.5;
  if (/バースト/.test(text) || card.burst) v += 0.4;
  return v;
}

// 場上卡片的綜合價值（BP＋符號＋費用＋效果＋關鍵字），供困難 AI 做交換計算。
// 疲勞狀態本回合不能攻守，價值打折；身上核心多代表投資大、被移除損失大。
function instanceValue(game, inst) {
  const card = game.db.getCard(inst.cardId);
  let v = game.effectiveBp(inst) / 1000
    + game.instanceSymbolCount(inst) * 1.3
    + (card.cost || 0) * 0.3
    + effectClauseValue(card) * 0.55
    + keywordValue(card) * 0.6
    + (inst.bravedWith?.length || 0) * 1.5
    + ((inst.kourinStack?.length || 1) > 1 ? 0.8 : 0)
    + Math.max(0, (inst.cores?.length || 0) - 1) * 0.18;
  if (inst.exhausted) v *= 0.82;
  return v;
}

// 手牌卡片打出後的預期價值（召喚規劃用）。只依卡片本身（symbolCount
// 為卡面靜態值），可快取；批次20 lookahead 模擬大量呼叫故加。
const cardValueCache = new WeakMap();
function cardValue(game, card) {
  const cached = cardValueCache.get(card);
  if (cached !== undefined) return cached;
  const v = computeCardValue(game, card);
  cardValueCache.set(card, v);
  return v;
}
function computeCardValue(game, card) {
  const effectValue = effectClauseValue(card);
  if (card.type === 'nexus') return 2.1 + effectValue * 0.8;
  if (card.type === 'magic') return 0.8 + effectValue;
  const lv1Bp = card.bpLevels?.length
    ? (card.bpLevels.find((l) => l.bp != null)?.bp ?? card.bp ?? 0)
    : (card.bp || 0);
  let v = lv1Bp / 1000 + game.symbolCount(card) * 1.3
    + effectValue * 0.75 + keywordValue(card);
  if (card.type === 'brave') v += 1.1; // 合體價值
  if (card.type === 'ultimate') v += 1.0;
  if (card.contractCard) v += 0.6; // 魂狀態保險
  return v;
}

/**
 * 場面評估（批次19）：正值代表 playerIdx 佔優。
 * 生命（越接近致命權重越高）＋場上總價值＋手牌＋儲備核心＋
 * 爆發設置＋牌庫（抽乾判負風險）。供攻擊/攔截/魔法時機的
 * 前瞻比較與測試驗證，不直接取代既有啟發式決策。
 */
export function evaluateBoard(game, playerIdx) {
  const me = game._p(playerIdx);
  const opp = game._p(game.opponentIndex(playerIdx));
  if (game.winner === playerIdx) return 1000;
  if (game.winner !== null && game.winner !== undefined) return -1000;
  const lifeScore = (life) => life * 2.2 + (life <= 2 ? life * 2.5 : 0);
  const side = (p, idx) => lifeScore(p.life)
    + p.field.reduce((s, inst) => s + instanceValue(game, inst), 0)
    + p.hand.length * 0.85
    + Math.min(p.reserve, 8) * 0.32
    + (p.burstZone?.length || 0) * 1.1
    + (p.soulStateZone?.length || 0) * 0.9
    - (p.deck.length <= 5 ? (6 - p.deck.length) * 1.4 : 0);
  return side(me, playerIdx) - side(opp, game.opponentIndex(playerIdx));
}

function isFlashMagic(card) {
  return card.type === 'magic' && /フラッシュ/.test(card.text || '');
}

function flashActions(card) {
  return parseCardEffects(card)
    .filter((c) => c.kind === 'magicFlash')
    .flatMap((c) => c.actions);
}

// 困難 AI 要保留多少儲備核心給 Flash／煌臨，以及每點保留核心的價值。
// 有強力 Flash（破壞/疲勞/回手）在手時保留價值高；只有 BP+ 時中等。
function reservePlan(game, playerIdx) {
  const p = game._p(playerIdx);
  const opp = game._p(game.opponentIndex(playerIdx));
  let target = 0;
  let perCore = 0.3;
  let strong = false;
  // 批次5：保留目標取「價值最高且費用在可達範圍（儲備+2）」的 Flash，
  // 不再取最便宜者（手上有費5破壞時只留3等於沒留）。
  let bestFlashValue = -1;
  for (const { card } of handCards(game, playerIdx)) {
    if (!isFlashMagic(card)) continue;
    const actions = flashActions(card);
    if (!actions.length) continue;
    const isStrong = actions.some((a) => ['destroy', 'exhaust', 'bounce', 'bottomDeck', 'topDeck', 'coreRemove'].includes(a.type));
    const cost = game.playCost(playerIdx, card).total;
    const value = (isStrong ? 3 : 1.5) - Math.max(0, cost - (p.reserve + 2)) * 2;
    if (cost > 0 && value > bestFlashValue) {
      bestFlashValue = value;
      target = cost;
      strong = isStrong;
    }
  }
  if (target > 0) {
    // 保留價值依局面：對手符號威脅接近生命、或自己有攻擊者對上攔截者時提高；
    // 雙方場面空/用不上時降低，避免閒置核心掉節奏。
    const oppThreat = opp.field
      .filter((c) => game.canCombat(c))
      .reduce((sum, c) => sum + game.instanceSymbolCount(c), 0);
    const myAttackers = p.field.filter((c) => game.canCombat(c)).length;
    const oppBlockers = opp.field.filter((c) => game.canCombat(c, 'block')).length;
    const usable = oppThreat > 0 || (myAttackers > 0 && oppBlockers > 0);
    if (!usable) perCore = 0.35;
    else if (strong && (oppThreat >= p.life - 2 || p.life <= 3)) perCore = 1.15;
    else perCore = strong ? 0.85 : 0.6;
  }
  // 手上有煌臨卡且場上有宿主：留 1 點靈魂能量
  const hasKourin = p.hand.some((id) => /煌臨/.test(game.db.getCard(id).text || ''));
  if (hasKourin && p.field.length) {
    target = Math.max(target, 1);
    perCore = Math.max(perCore, 0.7);
  }
  return { target: Math.min(target, 5), perCore, strong };
}

// ---------------------------------------------------------------------------
// 主要步驟共用片段（魂狀態/ミラージュ/顕現、Brave 合體、煌臨、爆發設置）
// ---------------------------------------------------------------------------

function aiSoulMirageManifest(game, playerIdx, diff, rng, actions) {
  try {
    const p0 = game._p(playerIdx);
    for (const soul of [...p0.soulStateZone]) {
      if (diff === 'easy' && rng() < 0.2) continue; // 簡單：有時忘記復活（批次53 0.3→0.2）
      const targets = [...p0.field].sort((a, b) => game.effectiveBp(b) - game.effectiveBp(a));
      let done = false;
      for (const target of targets) {
        try { game.kourinFromSoul(playerIdx, soul.uid, target.uid); done = true; break; } catch { /* 換目標 */ }
      }
      if (!done) {
        try { game.summonFromSoul(playerIdx, soul.uid); done = true; } catch { /* 核心不足 */ }
      }
      if (done) actions.push({ action: 'soul-revive', cardId: soul.cardId });
    }
    let guardM = 0;
    while (guardM++ < 5) {
      const hand = game._p(playerIdx).hand;
      const mirageIdx = hand.findIndex((id) => game.mirageCost(game.db.getCard(id)) !== null
        && game._p(playerIdx).reserve >= game.mirageCost(game.db.getCard(id)) + 2);
      const manifestIdx = hand.findIndex((id) => game.canManifest(playerIdx, game.db.getCard(id)));
      if (manifestIdx !== -1) {
        try { game.manifestSummon(playerIdx, manifestIdx); actions.push({ action: 'manifest' }); continue; } catch { break; }
      }
      if (mirageIdx !== -1 && diff !== 'easy') {
        // 困難：設置ミラージュ前先確認不會吃掉 Flash 保留核心
        if (diff === 'hard') {
          const cost = game.mirageCost(game.db.getCard(hand[mirageIdx]));
          if (game._p(playerIdx).reserve - cost < reservePlan(game, playerIdx).target) break;
        }
        try { game.setMirage(playerIdx, mirageIdx); actions.push({ action: 'set-mirage' }); continue; } catch { break; }
      }
      break;
    }
  } catch { /* 新機制失敗不影響主要步驟 */ }
}

function aiBraveCombine(game, playerIdx, diff, rng, actions) {
  for (const braveInst of [...game._p(playerIdx).field]) {
    const braveCard = game.db.getCard(braveInst.cardId);
    if (braveCard.type !== 'brave') continue;
    if (diff === 'easy' && rng() < 0.25) continue; // 簡單：有時忘記合體（批次53 0.4→0.25）
    let hosts = game._p(playerIdx).field
      .filter((c) => c.uid !== braveInst.uid && game.canBrave(braveCard, c) && game._braveCapacity(c, braveCard));
    if (!hosts.length) continue;
    if (diff === 'easy') {
      hosts = [hosts[Math.floor(rng() * hosts.length)]];
    } else if (diff === 'hard') {
      // 困難：合體到「合體後剛好能壓過對手最大攔截者」的宿主；沒有就合最強的
      const oppIdx = game.opponentIndex(playerIdx);
      const blockers = game._p(oppIdx).field.filter((c) => game.canCombat(c, 'block'));
      const bestBlockerBp = blockers.length ? Math.max(...blockers.map((c) => game.effectiveBp(c))) : 0;
      const braveBp = braveCard.bp || 0;
      hosts.sort((a, b) => {
        const crossA = game.effectiveBp(a) <= bestBlockerBp && game.effectiveBp(a) + braveBp > bestBlockerBp ? 1 : 0;
        const crossB = game.effectiveBp(b) <= bestBlockerBp && game.effectiveBp(b) + braveBp > bestBlockerBp ? 1 : 0;
        return crossB - crossA || game.effectiveBp(b) - game.effectiveBp(a);
      });
    } else {
      hosts.sort((a, b) => game.effectiveBp(b) - game.effectiveBp(a));
    }
    try {
      game.combineBrave(playerIdx, braveInst.uid, hosts[0].uid);
      actions.push({ action: 'brave-combine', cardId: braveInst.cardId });
    } catch { /* 合體失敗就維持精靈狀態 */ }
    if (game.pendingEffectChoice) return;
  }
}

function aiKourin(game, playerIdx, diff, rng, actions) {
  try {
    const pNow = game._p(playerIdx);
    if (diff === 'easy' && rng() < 0.35) return; // 簡單：有時不用煌臨（批次53 0.5→0.35）
    const kourinCards = handCards(game, playerIdx)
      .filter(({ card }) => /煌臨/.test(card.text || ''));
    if (!kourinCards.length || pNow.reserve < 1) return;
    // 普通：第一張；困難：價值最高的煌臨卡；簡單：隨機
    const ordered = diff === 'hard'
      ? [...kourinCards].sort((a, b) => cardValue(game, b.card) - cardValue(game, a.card))
      : diff === 'easy'
        ? [kourinCards[Math.floor(rng() * kourinCards.length)]]
        : [kourinCards[0]];
    for (const { handIndex } of ordered) {
      // 批次19：煌臨疊在最弱的宿主上（煌臨後以煌臨卡為主體），
      // 保留強力精靈獨立作戰；舊版疊最強的等於把兩隻戰力合併成一隻。
      // 例外：宿主有合體 Brave 時保留（合體符號會跟著煌臨體）。
      const hosts = [...game._p(playerIdx).field]
        .sort((a, b) => ((b.bravedWith?.length || 0) - (a.bravedWith?.length || 0))
          || instanceValue(game, a) - instanceValue(game, b));
      let done = false;
      for (const host of hosts) {
        try {
          game.kourinPlace(playerIdx, handIndex, host.uid);
          actions.push({ action: 'kourin', cardId: host.cardId });
          done = true;
          break;
        } catch { /* 換下一個目標 */ }
      }
      if (done) break;
    }
  } catch { /* 煌臨失敗不影響回合 */ }
}

function burstSetScore(game, card) {
  const clauses = parseCardEffects(card).filter((c) => c.kind === 'burst');
  let score = 1;
  for (const clause of clauses) {
    if (/このカードをコストを支払わずに召喚/.test(clause.body)) score += cardValue(game, card); // 免費召喚自己
    for (const a of clause.actions) {
      if (['destroy', 'bounce', 'bottomDeck'].includes(a.type)) score += 3;
      else if (['exhaust', 'coreRemove', 'draw', 'summonFree', 'trashToHand'].includes(a.type)) score += 2;
      else if (a.type === 'bpModify') score += 1;
    }
  }
  return score;
}

function aiSetBurst(game, playerIdx, diff, rng, actions) {
  if (game.burstSetThisTurn >= 1) return;
  if (diff === 'easy' && rng() < 0.35) return; // 簡單：有時忘記設置爆發（批次53 0.5→0.35）
  const candidates = handCards(game, playerIdx)
    .filter(({ card }) => card.burst || parseCardEffects(card).some((c) => c.kind === 'burst'));
  if (!candidates.length) return;
  const choice = diff === 'hard'
    ? [...candidates].sort((a, b) => burstSetScore(game, b.card) - burstSetScore(game, a.card))[0]
    : candidates[0];
  try {
    game.setBurst(playerIdx, choice.handIndex);
    actions.push({ action: 'set-burst', cardId: choice.cardId });
  } catch { /* 設置失敗就跳過 */ }
}

// ---------------------------------------------------------------------------
// 主要步驟：普通（原行為）/ 簡單（隨機次優）
// ---------------------------------------------------------------------------

// 批次42：主要步驟分拍演出——maxPlays 限制本拍實際打出的卡數
// （召喚/究極/魔法），達上限就回傳並在 actions.moreMain 標記還沒
// 打完，UI 停頓後再呼叫下一拍，玩家逐張看 AI 召喚而不是整步跳過。
// 未給 maxPlays 時行為與舊版完全相同（模擬/測試/伺服器 AI）。
function playLimiter(opts) {
  const max = opts?.maxPlays;
  let played = 0;
  return {
    get limited() { return max != null; },
    hit() { return max != null && played >= max; },
    count(actions) {
      played++;
      if (max != null && played >= max) actions.moreMain = true;
      return max != null && played >= max;
    },
  };
}

function aiMainStepBasic(game, playerIdx, diff, rng, opts = {}) {
  const limiter = playLimiter(opts);
  const actions = [];
  aiSoulMirageManifest(game, playerIdx, diff, rng, actions);
  const failed = new Set();
  let played = 0;
  let guard = 0;
  while (guard++ < 20) {
    const playable = affordableHandCards(game, playerIdx)
      .filter(({ card, cardId }) => ['spirit', 'nexus', 'brave'].includes(card.type) && !failed.has(cardId))
      .sort((a, b) => b.card.cost - a.card.cost);
    if (playable.length === 0) break;
    if (diff === 'easy' && played >= 1 && rng() < 0.1) break; // 簡單：有時提早收手（批次53 0.2→0.1）
    if (diff === 'easy' && played >= 2 && rng() < 0.65) break; // 批次54：簡單展開節奏放慢（實測第5回合5隻壓垮新手）
    // 普通：打得起的最貴卡；簡單：隨機挑一張（次優）
    const choice = diff === 'easy'
      ? playable[Math.floor(rng() * playable.length)]
      : playable[0];
    try {
      game.playCard(playerIdx, choice.handIndex);
    } catch {
      failed.add(choice.cardId); // 打不出去就換下一張，不要讓 AI 回合崩潰
      continue;
    }
    played++;
    actions.push({ action: 'play', cardId: choice.cardId });
    aiAutoResolveBurst(game, playerIdx, diff);
    if (game.pendingEffectChoice) return actions;
    if (limiter.count(actions)) return actions;
  }

  guard = 0;
  while (guard++ < 10) {
    const p = game._p(playerIdx);
    const candidates = affordableHandCards(game, playerIdx)
      .filter(({ card, cardId }) => card.type === 'ultimate' && !failed.has(cardId));
    if (candidates.length === 0) break;
    const choice = diff === 'easy'
      ? candidates[Math.floor(rng() * candidates.length)]
      : candidates[0];
    let sacrificeUids = [];
    if (choice.card.summonCondition?.type === 'sacrifice') {
      const need = choice.card.summonCondition.value;
      if (p.field.length < need) break;
      sacrificeUids = [...p.field].sort((a, b) => game.effectiveBp(a) - game.effectiveBp(b)).slice(0, need).map((c) => c.uid);
    }
    try {
      game.playCard(playerIdx, choice.handIndex, { sacrificeUids });
      actions.push({ action: 'play-ultimate', cardId: choice.cardId });
      aiAutoResolveBurst(game, playerIdx, diff);
      if (game.pendingEffectChoice) return actions;
      if (limiter.count(actions)) return actions;
    } catch {
      failed.add(choice.cardId);
    }
    if (game.pendingEffectChoice) return actions;
  }

  guard = 0;
  while (guard++ < 20) {
    const playableMagic = affordableHandCards(game, playerIdx)
      .filter(({ card, cardId }) => card.type === 'magic' && !failed.has(cardId));
    if (playableMagic.length === 0) break;
    if (diff === 'easy' && rng() < 0.2) break; // 簡單：有時留著魔法不用（批次53 0.3→0.2）
    const choice = diff === 'easy'
      ? playableMagic[Math.floor(rng() * playableMagic.length)]
      : playableMagic[0];
    try {
      game.playCard(playerIdx, choice.handIndex);
    } catch {
      failed.add(choice.cardId);
      continue;
    }
    actions.push({ action: 'play-magic', cardId: choice.cardId });
    if (game.pendingEffectChoice) return actions;
    if (limiter.count(actions)) return actions;
  }

  aiBraveCombine(game, playerIdx, diff, rng, actions);
  if (game.pendingEffectChoice) return actions;
  aiKourin(game, playerIdx, diff, rng, actions);
  if (game.pendingEffectChoice) return actions;
  aiSetBurst(game, playerIdx, diff, rng, actions);
  return actions;
}

// ---------------------------------------------------------------------------
// 主要步驟：困難（費用曲線/折抵規劃＋保留 Flash 核心＋補場升級）
// ---------------------------------------------------------------------------

// 規劃召喚順序：在目前儲備與場上顏色下，搜尋「總價值＋保留核心價值」最高的
// 召喚組合與順序。先召同色便宜卡能增加後續大卡的折抵，搜尋會自動找到這種順序。
function planSummons(game, playerIdx, candidates, reserve) {
  const p = game._p(playerIdx);
  const baseColors = {};
  for (const inst of p.field) {
    for (const color of game.instanceColors(inst)) {
      baseColors[color] = (baseColors[color] || 0) + 1;
    }
  }
  const items = [...candidates]
    .sort((a, b) => cardValue(game, b.card) - cardValue(game, a.card))
    // lookahead 模擬內縮小搜尋寬度換速度（真實決策仍用 8）
    .slice(0, game._lookaheadSim ? 5 : 8).map(({ cardId, card }) => ({
    cardId,
    card,
    value: cardValue(game, card),
    minCores: game.playCost(playerIdx, card).minCores,
  }));
  const costOf = (item, colors) => {
    let alleviation = 0;
    if (item.card.costAlleviationColor) {
      alleviation = Math.min(
        colors[item.card.costAlleviationColor] || 0,
        item.card.costAlleviationCount ?? 1,
      );
    }
    return Math.max(0, item.card.cost - alleviation) + item.minCores;
  };
  const memo = new Map();
  function search(remaining, cores, colors) {
    const leftoverBonus = Math.min(cores, reserve.target) * reserve.perCore
      + Math.max(0, cores - reserve.target) * 0.25;
    let best = { score: leftoverBonus, chosen: [], leftover: cores };
    if (!remaining.length) return best;
    const key = remaining.map((i) => i.cardId).sort().join(',')
      + '|' + cores + '|' + Object.entries(colors).sort().map(([c, n]) => c + Math.min(n, 6)).join(',');
    if (memo.has(key)) return memo.get(key);
    for (let i = 0; i < remaining.length; i++) {
      const item = remaining[i];
      const cost = costOf(item, colors);
      if (cost > cores) continue;
      const nextColors = { ...colors };
      for (const color of item.card.colors || []) nextColors[color] = (nextColors[color] || 0) + 1;
      const rest = remaining.filter((_, j) => j !== i);
      const sub = search(rest, cores - cost, nextColors);
      // 批次19 協同獎勵：這張卡的顏色能幫手牌其他卡折抵（或同色
      // 系統湊數），先召它有額外價值；搜尋本來只看費用省多少，
      // 沒算「解鎖後續大卡」這層。封頂避免為協同硬召弱卡。
      let synergy = 0;
      for (const other of rest) {
        if (other.card.costAlleviationColor
            && (item.card.colors || []).includes(other.card.costAlleviationColor)
            && (colors[other.card.costAlleviationColor] || 0)
              < (other.card.costAlleviationCount ?? 1)) {
          synergy += 0.45;
        }
      }
      // 節奏：前期（回合<=3）便宜卡先鋪場價值更高（下回合就能攻擊
      // ＋提供折抵），後期改看原始價值。只微調不翻盤。
      const tempo = game.turnNumber <= 3 && cost <= 3 ? 0.35 : 0;
      const score = item.value + Math.min(0.9, synergy) + tempo + sub.score;
      if (score > best.score) {
        best = { score, chosen: [item, ...sub.chosen], leftover: sub.leftover };
      }
    }
    memo.set(key, best);
    return best;
  }
  return search(items, p.reserve, baseColors);
}

// 場上可回收的核心：高於維持最低 Lv 的部分。回收會降 BP，挑損失最小的。
function detachableCores(game, playerIdx) {
  const p = game._p(playerIdx);
  const sources = [];
  for (const inst of p.field) {
    const card = game.db.getCard(inst.cardId);
    const min = game._minCoresRequired(card);
    const excess = inst.cores.length - min;
    if (excess <= 0) continue;
    // 回收後 BP（依 bpLevels 門檻估算）
    let bpAfter = card.bp || 0;
    if (Array.isArray(card.bpLevels) && card.bpLevels.length) {
      for (const level of card.bpLevels) {
        if (level.bp !== null && min >= level.cores) bpAfter = level.bp;
      }
    } else {
      bpAfter = (card.bp || 0) + min * 1000;
    }
    sources.push({ inst, excess, bpLoss: Math.max(0, game.effectiveBp(inst) - bpAfter) });
  }
  return sources.sort((a, b) => a.bpLoss - b.bpLoss);
}

// 困難：差一點核心就能召大卡時，從場上回收多餘核心湊費用。
function tryDetachForSummon(game, playerIdx, failed, actions) {
  const p = game._p(playerIdx);
  const targets = handCards(game, playerIdx)
    .filter(({ card, cardId }) => ['spirit', 'nexus', 'brave', 'ultimate'].includes(card.type) && !failed.has(cardId))
    .map(({ cardId, card }) => ({ cardId, card, shortfall: game.playCost(playerIdx, card).total - p.reserve }))
    .filter(({ card, shortfall }) => shortfall >= 1 && shortfall <= 2 && cardValue(game, card) >= 4)
    .sort((a, b) => cardValue(game, b.card) - cardValue(game, a.card));
  if (!targets.length) return false;
  const need = targets[0].shortfall;
  const sources = detachableCores(game, playerIdx)
    .filter((s) => s.bpLoss <= 2000); // 降太多 BP 就不值得
  if (sources.reduce((sum, s) => sum + s.excess, 0) < need) return false;
  let remaining = need;
  for (const source of sources) {
    if (remaining <= 0) break;
    const take = Math.min(source.excess, remaining);
    try {
      game.detachCore(playerIdx, source.inst.uid, take);
      actions.push({ action: 'detach-core', cardId: source.inst.cardId, amount: take });
      remaining -= take;
    } catch { return false; }
  }
  return remaining <= 0;
}

// 困難：用多餘核心貼到場上卡升級 BP（跨門檻才貼，不浪費保留核心）。
// 主要步驟一若升級能讓攻擊者壓過對手最大攔截者，允許動用保留核心。
function hardAttachCores(game, playerIdx, actions) {
  const p = game._p(playerIdx);
  const isMain1 = game.currentStep === 'main';
  const oppIdx = game.opponentIndex(playerIdx);
  const blockers = game._p(oppIdx).field.filter((c) => game.canCombat(c, 'block'));
  const bestBlockerBp = blockers.length ? Math.max(...blockers.map((c) => game.effectiveBp(c))) : 0;
  let guard = 0;
  while (guard++ < 6) {
    const floor = reservePlan(game, playerIdx).target;
    const spare = p.reserve - floor;
    let best = null;
    for (const inst of p.field) {
      const card = game.db.getCard(inst.cardId);
      if (!Array.isArray(card.bpLevels) || !card.bpLevels.length) continue;
      const next = card.bpLevels.find((l) => l.cores > inst.cores.length);
      if (!next) continue;
      const need = next.cores - inst.cores.length;
      let gain = next.bp !== null ? next.bp - game.effectiveBp(inst) : 2500; // 據點 Lv2 效果價值
      // 批次19：升 Lv 解鎖新效果條款（［Lv2］等）本身有價值，
      // BP 漲幅小也值得貼（舊版只看 BP 漲幅 <1500 就跳過）。
      const curLv = game.levelOf?.(inst) ?? 1;
      const unlocksClause = parseCardEffects(card)
        .some((c) => c.lv && c.lv.min > curLv && c.lv.min <= next.lv && c.actions.length);
      if (unlocksClause) gain += 1800;
      if (gain < 1500) continue;
      const crossesBlocker = isMain1 && game.canCombat(inst)
        && game.effectiveBp(inst) <= bestBlockerBp
        && game.effectiveBp(inst) + gain > bestBlockerBp;
      const affordable = need <= spare || (crossesBlocker && need <= p.reserve);
      if (!affordable) continue;
      const score = gain / need + (crossesBlocker ? 4000 : 0);
      if (!best || score > best.score) best = { inst, need, gain, score };
    }
    if (!best) break;
    try {
      game.attachCore(playerIdx, best.inst.uid, best.need);
      actions.push({ action: 'attach-core', cardId: best.inst.cardId, amount: best.need });
    } catch { break; }
  }
}

function aiMainStepHard(game, playerIdx, rng, opts = {}) {
  const actions = [];
  const limiter = playLimiter(opts);
  const isMain2 = game.currentStep === 'main2';
  aiSoulMirageManifest(game, playerIdx, 'hard', rng, actions);
  if (game.pendingEffectChoice) return actions;
  const failed = new Set();

  // 召喚規劃：每打出一張就依最新場面（效果抽牌/核心變化）重新規劃。
  // opts（lookahead 選定）：forceFirstCardId 先召這張再照常規劃；
  // skipSummons 本步驟不召喚（保留核心/手牌）。打不出去就退回原規劃。
  let guard = 0;
  let detachTried = 0;
  let forceFirstCardId = opts.forceFirstCardId || null;
  while (!opts.skipSummons && guard++ < 20) {
    if (forceFirstCardId) {
      const cardId = forceFirstCardId;
      forceFirstCardId = null;
      const handIndex = game._p(playerIdx).hand.indexOf(cardId);
      if (handIndex !== -1) {
        try {
          game.playCard(playerIdx, handIndex);
          actions.push({ action: 'play', cardId });
          aiAutoResolveBurst(game, playerIdx, 'hard');
          if (game.pendingEffectChoice) return actions;
          if (limiter.count(actions)) return actions;
          continue;
        } catch { /* 退回原規劃 */ }
      }
    }
    const candidates = handCards(game, playerIdx)
      .filter(({ card, cardId }) => ['spirit', 'nexus', 'brave'].includes(card.type) && !failed.has(cardId));
    if (!candidates.length) break;
    const plan = planSummons(game, playerIdx, candidates, reservePlan(game, playerIdx));
    if (!plan.chosen.length) {
      if (detachTried < 2 && tryDetachForSummon(game, playerIdx, failed, actions)) {
        detachTried++;
        continue;
      }
      break;
    }
    const nextCardId = plan.chosen[0].cardId;
    const handIndex = game._p(playerIdx).hand.indexOf(nextCardId);
    if (handIndex === -1) { failed.add(nextCardId); continue; }
    try {
      game.playCard(playerIdx, handIndex);
    } catch {
      failed.add(nextCardId);
      continue;
    }
    actions.push({ action: 'play', cardId: nextCardId });
    aiAutoResolveBurst(game, playerIdx, 'hard');
    if (game.pendingEffectChoice) return actions;
    if (limiter.count(actions)) return actions;
  }

  // 究極：犧牲價值明顯低於究極價值時才召
  guard = 0;
  while (guard++ < 5) {
    const p = game._p(playerIdx);
    const candidates = affordableHandCards(game, playerIdx)
      .filter(({ card, cardId }) => card.type === 'ultimate' && !failed.has(cardId))
      .sort((a, b) => cardValue(game, b.card) - cardValue(game, a.card));
    if (!candidates.length) break;
    const choice = candidates[0];
    let sacrificeUids = [];
    if (choice.card.summonCondition?.type === 'sacrifice') {
      const need = choice.card.summonCondition.value;
      if (p.field.length < need) break;
      const victims = [...p.field]
        .sort((a, b) => instanceValue(game, a) - instanceValue(game, b))
        .slice(0, need);
      const sacrificeValue = victims.reduce((s, v) => s + instanceValue(game, v), 0);
      if (cardValue(game, choice.card) < sacrificeValue + 1) break; // 虧本犧牲不做
      sacrificeUids = victims.map((c) => c.uid);
    }
    try {
      game.playCard(playerIdx, choice.handIndex, { sacrificeUids });
      actions.push({ action: 'play-ultimate', cardId: choice.cardId });
      aiAutoResolveBurst(game, playerIdx, 'hard');
      if (game.pendingEffectChoice) return actions;
      if (limiter.count(actions)) return actions;
    } catch {
      failed.add(choice.cardId);
    }
    if (game.pendingEffectChoice) return actions;
  }

  // 主要步驟魔法：只打有 [メイン] 條款且效果有用的；Flash 魔法留到 Flash 時機
  // （不像普通 AI 在主要步驟就把 Flash 魔法打掉）。打完仍要保留 Flash 核心，
  // 除非效果是抽牌/破壞等高價值且費用低。
  guard = 0;
  while (guard++ < 10) {
    const p = game._p(playerIdx);
    const reserve = reservePlan(game, playerIdx);
    const candidates = affordableHandCards(game, playerIdx)
      .filter(({ card, cardId }) => card.type === 'magic' && !failed.has(cardId))
      .map((entry) => {
        const mainClauses = parseCardEffects(entry.card).filter((c) => c.kind === 'magicMain');
        const mainActions = mainClauses.flatMap((c) => c.actions);
        const cost = game.playCost(playerIdx, entry.card).total;
        // 批次19 場面感知：移除/疲勞沒目標或目標太弱就留著（舊版
        // 無條件 +3，對手空場也把破壞魔法打掉）；BP+ 要能讓攻擊者
        // 壓過攔截者才有價值；回復生命只在生命告急時值得。
        const oppIdx = game.opponentIndex(playerIdx);
        const oppField = game._p(oppIdx).field
          .filter((c) => ['spirit', 'ultimate', 'brave'].includes(game.db.getCard(c.cardId).type));
        const bestOppValue = oppField.length
          ? Math.max(...oppField.map((c) => instanceValue(game, c))) : 0;
        const myAttackers = p.field.filter((c) => game.canCombat(c));
        const oppBlockers = game._p(oppIdx).field.filter((c) => game.canCombat(c, 'block'));
        const bestBlockerBp = oppBlockers.length
          ? Math.max(...oppBlockers.map((c) => game.effectiveBp(c))) : 0;
        let score = 0;
        for (const a of mainActions) {
          if (['draw', 'search', 'trashToHand', 'summonFree'].includes(a.type)) score += 2.5;
          else if (['destroy', 'bounce', 'bottomDeck', 'topDeck'].includes(a.type)) {
            score += bestOppValue >= 2.2 ? 3.2 : bestOppValue >= 1.4 ? 1.6 : -2;
          } else if (a.type === 'exhaust') {
            const threat = oppField.filter((c) => !c.exhausted)
              .reduce((sum, c) => sum + game.instanceSymbolCount(c), 0);
            score += threat >= 2 ? 2.6 : threat === 1 ? 1.2 : -2;
          } else if (a.type === 'unblockable') {
            score += myAttackers.length && oppBlockers.length ? 2.4 : -1;
          } else if (a.type === 'bpModify' && a.amount > 0) {
            const crosses = myAttackers.some((c) => game.effectiveBp(c) <= bestBlockerBp
              && game.effectiveBp(c) + a.amount > bestBlockerBp);
            score += crosses ? 2.6 : 0.4;
          } else if (a.type === 'bpModify' && a.amount < 0) {
            score += oppField.some((c) => game.effectiveBp(c) + a.amount <= 0) ? 3 : 0.6;
          } else if (a.type === 'lifeGain' || a.type === 'damage') {
            score += p.life <= 3 || a.type === 'damage' ? 2.2 : 0.5;
          } else score += 0.8;
        }
        // 同時是 Flash 魔法時，留著的機會成本更高
        if (isFlashMagic(entry.card)) score -= 1.2;
        return { ...entry, score, cost };
      })
      .filter(({ score, cost }) => score >= 2 && p.reserve - cost >= Math.min(reserve.target, cost <= 1 ? 0 : reserve.target))
      .sort((a, b) => b.score - a.score);
    if (!candidates.length) break;
    const choice = candidates[0];
    try {
      game.playCard(playerIdx, choice.handIndex);
    } catch {
      failed.add(choice.cardId);
      continue;
    }
    actions.push({ action: 'play-magic', cardId: choice.cardId });
    if (game.pendingEffectChoice) return actions;
    if (limiter.count(actions)) return actions;
  }

  aiBraveCombine(game, playerIdx, 'hard', rng, actions);
  if (game.pendingEffectChoice) return actions;
  aiKourin(game, playerIdx, 'hard', rng, actions);
  if (game.pendingEffectChoice) return actions;
  aiSetBurst(game, playerIdx, 'hard', rng, actions);

  // 補場升級：主要步驟二把多餘核心貼上去升級攔截者；主要步驟一則只在
  // 能壓過對手攔截者或核心明顯過剩時貼（保留 Flash 核心優先）。
  hardAttachCores(game, playerIdx, actions);
  if (isMain2) {
    // 主要步驟二若還有打得起的精靈但剛才因保留核心沒召、且對手下回合
    // 威脅不高，補召一隻當攔截者（補場）。
    const p = game._p(playerIdx);
    const oppIdx = game.opponentIndex(playerIdx);
    const oppThreat = game._p(oppIdx).field
      .filter((c) => ['spirit', 'ultimate', 'brave'].includes(game.db.getCard(c.cardId).type))
      .reduce((s, c) => s + game.instanceSymbolCount(c), 0);
    if (p.life > oppThreat) {
      const extra = affordableHandCards(game, playerIdx)
        .filter(({ card, cardId }) => ['spirit', 'brave'].includes(card.type) && !failed.has(cardId))
        .sort((a, b) => cardValue(game, b.card) - cardValue(game, a.card))[0];
      if (extra && p.reserve - game.playCost(playerIdx, extra.card).total >= reservePlan(game, playerIdx).target) {
        try {
          game.playCard(playerIdx, extra.handIndex);
          actions.push({ action: 'play-main2', cardId: extra.cardId });
          aiAutoResolveBurst(game, playerIdx, 'hard');
        } catch { /* 補場失敗不影響回合 */ }
      }
    }
  }
  return actions;
}

export function aiRunMainStep(game, playerIdx, difficulty = 'normal', beatOpts = null) {
  if (game.winner !== null || game.pendingEffectChoice) return [];
  syncDifficulty(game, playerIdx, difficulty);
  const diff = normalizeDifficulty(difficulty, playerIdx);
  const rng = rngFor(difficulty);
  if (diff !== 'hard') return aiMainStepBasic(game, playerIdx, diff, rng, beatOpts || {});
  // 批次20 lookahead：只在主要步驟一評估「第一張召喚」候選（main2 不做，
  // 價值低且省效能）；選不出/預算不足時 opts=null，行為與舊 hard 相同。
  // 批次42 分拍：lookahead 只在第一拍算（beatState 記住），後續拍沿用
  // 規劃方向（forceFirst 已消費、skipSummons 持續），不重算也不翻盤。
  const beatState = beatOpts?.beatState || null;
  let opts;
  if (beatState && beatState.lookaheadDone) {
    opts = beatState.lookaheadOpts || {};
  } else {
    opts = lookaheadEnabled(difficulty, playerIdx) && game.currentStep === 'main'
      ? lookaheadMainChoice(game, playerIdx, difficulty)
      : null;
    if (beatState) {
      beatState.lookaheadDone = true;
      beatState.lookaheadOpts = opts ? { skipSummons: !!opts.skipSummons } : {};
    }
  }
  return aiMainStepHard(game, playerIdx, rng, { ...(opts || {}), maxPlays: beatOpts?.maxPlays });
}

// ---------------------------------------------------------------------------
// 攻擊步驟
// ---------------------------------------------------------------------------

// 簡單 AI「放棄攻擊」的記憶：避免 UI 逐隻詢問時同一個攻擊者被反覆抽中卡住。
const easyDeclined = new WeakMap();
function easyDeclinedSet(game, playerIdx) {
  let entry = easyDeclined.get(game);
  const key = `${game.turnCounter}:${playerIdx}`;
  if (!entry || entry.key !== key) {
    entry = { key, uids: new Set() };
    easyDeclined.set(game, entry);
  }
  return entry.uids;
}

function hardPickAttacker(game, playerIdx) {
  const p = game._p(playerIdx);
  const oppIdx = game.opponentIndex(playerIdx);
  const opp = game._p(oppIdx);
  const attackers = p.field.filter((c) => game.canCombat(c));
  if (!attackers.length) return null;
  const blockers = opp.field.filter((c) => game.canCombat(c, 'block'));
  const bestBlockerBp = blockers.length ? Math.max(...blockers.map((c) => game.effectiveBp(c))) : 0;
  const symbolsOf = (inst) => game.instanceSymbolCount(inst);

  // 致命判斷：未被攔截的符號傷害總和 >= 對手生命就全軍壓上
  const unblockable = attackers.filter((c) => c.unblockableTurn === game.turnCounter);
  const blockable = attackers.filter((c) => c.unblockableTurn !== game.turnCounter)
    .sort((a, b) => symbolsOf(b) - symbolsOf(a));
  const unblockedSymbols = unblockable.reduce((s, c) => s + symbolsOf(c), 0)
    + blockable.slice(blockers.length).reduce((s, c) => s + symbolsOf(c), 0);
  const lethal = unblockedSymbols >= opp.life && opp.life > 0;
  if (lethal) {
    // 先派符號多/激突的逼對手攔截，消耗攔截者
    const ordered = [...attackers].sort((a, b) =>
      symbolsOf(b) - symbolsOf(a) || game.effectiveBp(b) - game.effectiveBp(a));
    return { instance: ordered[0], designatedUid: null, lethal: true };
  }

  // 防守保留：對手下回合（全員復甦）的符號威脅若接近自己生命，
  // 留下足夠的小怪當攔截者，不全軍出擊被反打致命。
  const oppAttackers = opp.field
    .filter((c) => ['spirit', 'ultimate', 'brave'].includes(game.db.getCard(c.cardId).type))
    .sort((a, b) => symbolsOf(b) - symbolsOf(a));
  const oppThreatSymbols = oppAttackers.reduce((s, c) => s + symbolsOf(c), 0);
  const retained = new Set();
  if (oppThreatSymbols >= p.life - 1 && p.life <= 4) {
    // 需要留幾隻攔截者，才能讓未攔截傷害 < 生命
    let needed = 0;
    let remainingThreat = oppThreatSymbols;
    for (const oa of oppAttackers) {
      if (remainingThreat < p.life) break;
      remainingThreat -= symbolsOf(oa);
      needed++;
    }
    // 留最小的當攔截者（擋傷害即可），大怪照常攻擊
    const smallest = [...attackers].sort((a, b) => game.effectiveBp(a) - game.effectiveBp(b));
    for (let i = 0; i < Math.min(needed, smallest.length); i++) retained.add(smallest[i].uid);
    // 若全部都要留、且對手場上沒有攔截者，至少派一隻打傷害
    if (retained.size >= attackers.length && blockers.length === 0) {
      retained.delete(smallest[smallest.length - 1].uid);
    }
  }

  // Flash 支援：手上有打得起的 BP+ Flash 時，攻擊門檻可放寬到含加成
  let flashBoost = 0;
  let flashExhaust = false;
  for (const { card } of handCards(game, playerIdx)) {
    if (!isFlashMagic(card) || !game.canAffordPlay(playerIdx, card)) continue;
    for (const a of flashActions(card)) {
      if (a.type === 'bpModify' && a.side !== 'opponent' && a.amount > 0) {
        flashBoost = Math.max(flashBoost, a.amount);
      }
      if (a.type === 'exhaust' && a.side === 'opponent') flashExhaust = true;
    }
  }

  // 攻擊順序：先派較小的合格攻擊者消耗對手攔截者，大怪留到後面
  // 面對較少攔截者（或直接打生命）。
  const candidates = attackers
    .filter((c) => !retained.has(c.uid))
    .sort((a, b) => game.effectiveBp(a) - game.effectiveBp(b));

  for (const attacker of candidates) {
    const bp = game.effectiveBp(attacker);
    const symbols = symbolsOf(attacker);
    const card = game.db.getCard(attacker.cardId);

    // 指定攻擊：能免費換掉對手高威脅的疲勞精靈時優先
    // 批次37：指定攻擊須條款 Lv 啟用（引擎會驗證），AI 先行檢查。
    if (attacker.designatedAttack || game._allClauses(attacker).some(({ clause }) =>
      game._clauseLvActive(clause, attacker)
      && clause.actions.some((a) => a.type === 'designatedAttack' && !a.exhaustedTarget))) {
      const targets = opp.field
        .filter((c) => ['spirit', 'ultimate', 'brave'].includes(game.db.getCard(c.cardId).type)
          && game.effectiveBp(c) < bp
          && instanceValue(game, c) >= instanceValue(game, attacker) - 0.5
          && (c.exhausted || symbolsOf(c) >= 2 || game.effectiveBp(c) >= 6000))
        .sort((a, b) => instanceValue(game, b) - instanceValue(game, a));
      if (targets.length) return { instance: attacker, designatedUid: targets[0].uid };
    }

    if (attacker.unblockableTurn === game.turnCounter) {
      return { instance: attacker, designatedUid: null };
    }
    if (!blockers.length) return { instance: attacker, designatedUid: null };
    // BP 壓過最大攔截者：攔了贏交換、不攔打生命，必攻
    if (bp > bestBlockerBp) return { instance: attacker, designatedUid: null };
    // 激突：強制攔截。BP 相等同歸於盡只在自己比較便宜時做
    if (game.hasClash(attacker) && bp === bestBlockerBp) {
      const bestBlocker = blockers.find((c) => game.effectiveBp(c) === bestBlockerBp);
      if (bestBlocker && instanceValue(game, attacker) <= instanceValue(game, bestBlocker)) {
        return { instance: attacker, designatedUid: null };
      }
    }
    // BP 相等：便宜換貴、或對手生命告急逼攔截時才攻
    if (bp === bestBlockerBp) {
      const bestBlocker = blockers.find((c) => game.effectiveBp(c) === bestBlockerBp);
      if ((bestBlocker && (card.cost || 0) < (game.db.getCard(bestBlocker.cardId).cost || 0))
          || opp.life <= symbols + 1) {
        return { instance: attacker, designatedUid: null };
      }
      continue;
    }
    // 有 Flash BP+ 能翻盤、或 Flash 疲勞最大攔截者時攻（Flash 時機再實際使用）
    if (flashBoost > 0 && bp + flashBoost > bestBlockerBp) {
      return { instance: attacker, designatedUid: null };
    }
    if (flashExhaust && blockers.length === 1) {
      return { instance: attacker, designatedUid: null };
    }
    // 雙符號且對手生命低：逼對手用攔截者換，或吃 2 點傷害
    if (symbols >= 2 && opp.life <= 3 && bp >= bestBlockerBp * 0.7) {
      return { instance: attacker, designatedUid: null };
    }
    // 批次5 攻擊壓力：便宜小怪即使 BP 輸最大攔截者也攻——對手常選擇吃
    // 1 點傷害保留攔截者，不攻等於白白放棄傷害與疲勞對手攔截者的機會。
    // 價值上限與 BP 下限控制送怪風險；防守保留者已在 candidates 外。
    if (bp >= bestBlockerBp * 0.75 && symbols >= 1 && opp.life >= 3
        && instanceValue(game, attacker) <= 2.9) {
      return { instance: attacker, designatedUid: null };
    }
    // 其餘都是虧本攻擊（被攔截免費送掉、又打不到生命），留著防守
  }
  // 批次5 chump attack：攔截者只有 1 隻時先派最小的消耗它，
  // 後續攻擊者符號和足以打到生命（或差 1 點）就值得。
  if (blockers.length === 1 && candidates.length >= 2) {
    const smallest = candidates[0];
    const restSymbols = candidates.slice(1).reduce((sum, c) => sum + symbolsOf(c), 0);
    if (restSymbols >= opp.life - 1 && instanceValue(game, smallest) <= 3.9) {
      return { instance: smallest, designatedUid: null };
    }
  }
  return null;
}

// 挑下一隻攻擊者。回傳 { instance, designatedUid } 或 null（結束攻擊步驟）。
// UI 逐隻宣告攻擊時也用這個函式，確保三級難度在單機介面一致生效。
export function aiPickAttacker(game, playerIdx, difficulty = 'normal') {
  if (game.winner !== null || game.pendingEffectChoice || game.pendingAttack) return null;
  syncDifficulty(game, playerIdx, difficulty);
  const diff = normalizeDifficulty(difficulty, playerIdx);
  const rng = rngFor(difficulty);
  const p = game._p(playerIdx);
  const candidates = p.field.filter((c) => game.canCombat(c));
  if (!candidates.length) return null;

  // 批次5：被強制攻擊指定的精靈必須先攻擊（所有難度一致）
  const forced = candidates.filter((c) => c.forcedAttackTurn === game.turnCounter);
  if (forced.length) {
    forced.sort((a, b) => game.effectiveBp(b) - game.effectiveBp(a));
    return { instance: forced[0], designatedUid: null };
  }

  if (diff === 'hard') {
    const baseline = hardPickAttacker(game, playerIdx);
    // 批次20 lookahead：只評估攻擊步驟第一隻攻擊者（後續攻擊在模擬中
    // 已由舊 hard 接手，逐隻重模擬成本高且重複）；致命局不 second-guess。
    const alreadyAttacked = p.field.some((c) => c.attackedThisTurn);
    if (!lookaheadEnabled(difficulty, playerIdx) || alreadyAttacked || baseline?.lethal) {
      return baseline;
    }
    // 對手無攔截者且下回合符號威脅不致命：免費打傷害，不必模擬（省效能）
    if (baseline) {
      const oppIdx = game.opponentIndex(playerIdx);
      const oppBlockers = game._p(oppIdx).field.filter((c) => game.canCombat(c, 'block'));
      const oppThreat = game._p(oppIdx).field
        .filter((c) => ['spirit', 'ultimate', 'brave'].includes(game.db.getCard(c.cardId).type))
        .reduce((sum, c) => sum + game.instanceSymbolCount(c), 0);
      if (!oppBlockers.length && oppThreat < p.life - 1) return baseline;
    }
    const chosen = lookaheadAttackChoice(game, playerIdx, difficulty, baseline, candidates);
    return chosen === undefined ? baseline : chosen; // null = lookahead 決定不攻擊
  }

  if (diff === 'easy') {
    const declined = easyDeclinedSet(game, playerIdx);
    const shuffled = [...candidates].sort(() => rng() - 0.5);
    for (const attacker of shuffled) {
      if (declined.has(attacker.uid)) continue;
      // 簡單：約三成機會放棄這隻的攻擊（記住，不反覆詢問）
      if (rng() < 0.3) { declined.add(attacker.uid); continue; }
      return { instance: attacker, designatedUid: null };
    }
    return null;
  }

  // 普通：原行為——BP 不低於對手最大攔截者 0.6 倍就攻
  const defIdx = game.opponentIndex(playerIdx);
  const defBlockers = game._p(defIdx).field.filter((c) => game.canCombat(c, 'block'));
  const bestDefBp = defBlockers.length
    ? Math.max(...defBlockers.map((c) => game.effectiveBp(c)))
    : 0;
  const attacker = candidates.find((c) =>
    game.effectiveBp(c) >= bestDefBp * 0.6 || defBlockers.length === 0);
  return attacker ? { instance: attacker, designatedUid: null } : null;
}

export function aiRunAttackStep(game, playerIdx, difficulty = 'normal') {
  const actions = [];
  if (game.winner !== null || game.pendingEffectChoice) return actions;
  syncDifficulty(game, playerIdx, difficulty);
  const defIdx = game.opponentIndex(playerIdx);
  let guard = 0;
  while (guard++ < 20) {
    if (game.winner !== null || game.pendingAttack || game.pendingEffectChoice) break;
    const pick = aiPickAttacker(game, playerIdx, difficulty);
    if (!pick) break;
    try {
      game.declareAttack(playerIdx, pick.instance.uid, pick.designatedUid || null);
    } catch {
      break;
    }
    actions.push({ action: 'attack', uid: pick.instance.uid, designatedUid: pick.designatedUid || null });
    if (game.pendingEffectChoice) break; // 等人類選目標，之後由 UI 續跑
    aiRunFlashWindows(game, [playerIdx, defIdx].filter((i) => !game.humanPlayers.includes(i)), difficulty);
    if (game.pendingAttack) break; // 等人類 Flash/攔截決定，之後由 UI 續跑
    aiAutoResolveBurst(game, defIdx, difficulty);
    aiAutoResolveBurst(game, playerIdx, difficulty);
  }
  return actions;
}

// ---------------------------------------------------------------------------
// 攔截決策
// ---------------------------------------------------------------------------

function hardBlockChoice(game, defenderIdx, attacker) {
  const p = game._p(defenderIdx);
  const atkIdx = game.opponentIndex(defenderIdx);
  const atkBp = game.effectiveBp(attacker);
  const atkSymbols = game.instanceSymbolCount(attacker);
  const mustBlock = game.hasClash(attacker);
  const candidates = p.field.filter((c) => game.canCombat(c, 'block'));
  if (!candidates.length) return null;

  // 後續攻擊者威脅：攔截者用掉後，還擋不擋得住剩下的攻擊
  const remainingAttackers = game._p(atkIdx).field
    .filter((c) => c.uid !== attacker.uid && game.canCombat(c)
      && c.unblockableTurn !== game.turnCounter)
    .sort((a, b) => game.instanceSymbolCount(b) - game.instanceSymbolCount(a));
  const remainingSymbols = remainingAttackers
    .reduce((s, c) => s + game.instanceSymbolCount(c), 0);

  // 生命價值（批次5 校準）：分段估值 3.2/4.4/5.8（舊 3.4/5.0/6.6）。
  // A/B 驗證：降到 2.2~4.0 會退步（吃太多傷害），此檔位直對舊版約 50%。
  // 批次19：instanceValue 納入效果/關鍵字後整體尺度上升約 15%，
  // 生命估值同步上調，維持攔截/吃傷害的相對權衡。
  const lifeValue = atkSymbols >= p.life
    ? 100
    : p.life >= 4 ? 3.6 : p.life === 3 ? 4.9 : 6.4;
  // 自己手上有打得起的 BP+ Flash 能翻輸攔時，攔截成本大幅降低
  let myFlashBoost = 0;
  let myFlashCost = 0;
  for (const { card } of handCards(game, defenderIdx)) {
    if (!isFlashMagic(card) || !game.canAffordPlay(defenderIdx, card)) continue;
    for (const a of flashActions(card)) {
      if (a.type === 'bpModify' && a.side !== 'opponent' && a.amount > myFlashBoost) {
        myFlashBoost = a.amount;
        myFlashCost = game.playCost(defenderIdx, card).total;
      }
    }
  }
  const oppReserve = game._p(atkIdx).reserve;

  let best = null;
  const consider = (blocker, cost) => {
    if (!best || cost < best.cost) best = { blocker, cost };
  };
  if (!mustBlock) consider(null, atkSymbols * lifeValue);
  for (const blocker of candidates) {
    const bp = game.effectiveBp(blocker);
    let cost;
    if (bp > atkBp) {
      cost = 0.7 + bp / 20000; // 贏交換，只付出疲勞；同樣贏時用最小的，保留大怪
      // 只贏一點且攻擊方儲備充足：可能被 postBlock Flash 翻盤
      if (bp - atkBp <= 2000 && oppReserve >= 3) cost += 1.2;
    } else if (bp === atkBp) {
      cost = Math.max(0.5, instanceValue(game, blocker)
        - instanceValue(game, attacker) - atkSymbols * 0.3);
    } else if (myFlashBoost > 0 && bp + myFlashBoost > atkBp) {
      cost = 0.7 + myFlashCost * 0.55; // Flash 翻盤贏交換
    } else {
      // chump：扣核心回流與破壞時收益，加競速時下回合攻擊價值
      const blockerCard = game.db.getCard(blocker.cardId);
      const hasDestroyedEffect = parseCardEffects(blockerCard)
        .some((cl) => cl.trigger === 'destroyed' && cl.actions.length);
      cost = instanceValue(game, blocker)
        - blocker.cores.length * 0.3
        - (hasDestroyedEffect ? 0.8 : 0)
        + (game._p(atkIdx).life <= 4 ? game.instanceSymbolCount(blocker) * 0.8 : 0);
    }
    // 機會成本：這隻攔截者若是後續大攻擊的唯一防線，先用掉會漏傷害
    const otherBlockers = candidates.filter((c) => c.uid !== blocker.uid).length;
    if (remainingSymbols > 0 && otherBlockers < remainingAttackers.length) {
      const leak = remainingAttackers
        .slice(otherBlockers)
        .reduce((s, c) => s + game.instanceSymbolCount(c), 0);
      if (leak >= p.life) cost += 30; // 會被後續攻擊打死，保留攔截者
      else {
        const cheapestOther = Math.min(...candidates
          .filter((c) => c.uid !== blocker.uid)
          .map((c) => instanceValue(game, c)), leak * lifeValue);
        cost += Math.min(leak * lifeValue, cheapestOther) * 0.5;
      }
    }
    consider(blocker, cost);
  }
  return best ? best.blocker : null;
}

// 當 AI 是防守方時，決定要不要攔截（pendingAttack 存在時呼叫）。
export function aiDecideBlockForOpponent(game, defenderIdx, difficulty = 'normal') {
  if (!game.pendingAttack || game.winner !== null || game.pendingEffectChoice) return null;
  if (game.pendingAttack.flashPhase && game.pendingAttack.flashPhase !== 'block') return null;
  syncDifficulty(game, defenderIdx, difficulty);
  const diff = normalizeDifficulty(difficulty, defenderIdx);
  const rng = rngFor(difficulty);
  const atkIdx = game.opponentIndex(defenderIdx);
  const attacker = game._p(atkIdx).field.find((c) => c.uid === game.pendingAttack.attackerUid);
  if (!attacker) { // 攻擊者已在效果結算中離場，直接結算結束戰鬥
    const result = game.declareBlock(defenderIdx, null);
    return { blockerUid: null, result };
  }
  const atkBp = game.effectiveBp(attacker);
  const atkSymbols = game.instanceSymbolCount(attacker);
  const p = game._p(defenderIdx);

  if (attacker.unblockableTurn === game.turnCounter) {
    const result = game.declareBlock(defenderIdx, null);
    return { blockerUid: null, result };
  }
  const candidates = p.field.filter((c) => game.canCombat(c, 'block'));
  const mustBlock = game.hasClash(attacker);
  let chosen = null;

  if (diff === 'hard') {
    chosen = hardBlockChoice(game, defenderIdx, attacker);
    // 批次21 攔截 lookahead：模擬各攔截者/不攔截的戰鬥結算＋剩餘攻擊。
    // 指定攻擊的攔截者被規則綁定、不可攔截已在上方處理，都不模擬；
    // 選不出/預算不足回 undefined，沿用啟發式 chosen（舊路徑不變）。
    if (combatLookaheadEnabled(difficulty, defenderIdx)
        && !game.pendingAttack.designatedUid) {
      const simulated = lookaheadBlockChoice(
        game, defenderIdx, difficulty, chosen, candidates, attacker);
      if (simulated !== undefined) chosen = simulated;
    }
  } else if (diff === 'easy') {
    // 簡單：常不攔截、或隨機挑攔截者（不做最佳攔截）；激突必須攔時隨機挑
    if (mustBlock && candidates.length) {
      chosen = candidates[Math.floor(rng() * candidates.length)];
    } else if (candidates.length && rng() >= 0.35) {
      chosen = candidates[Math.floor(rng() * candidates.length)];
    } else {
      chosen = null;
    }
    // 致命一擊時多半還是會擋（避免簡單 AI 莫名其妙直接輸掉）
    if (!chosen && candidates.length && p.life <= atkSymbols && rng() < 0.8) {
      chosen = [...candidates].sort((a, b) => game.effectiveBp(b) - game.effectiveBp(a))[0];
    }
  } else {
    // 普通：原行為——優先用「剛好打得贏」的最小攔截者；打不贏時，
    // 若這一擊會致命或傷害>=2，就用最大的怪去換掉。
    const winners = candidates
      .filter((c) => game.effectiveBp(c) >= atkBp)
      .sort((a, b) => game.effectiveBp(a) - game.effectiveBp(b));
    chosen = winners[0] || null;
    if (!chosen && candidates.length && (mustBlock || p.life <= atkSymbols || atkSymbols >= 2)) {
      chosen = [...candidates].sort((a, b) => game.effectiveBp(b) - game.effectiveBp(a))[0];
    }
  }

  // 指定攻擊：只能由被指定的精靈應戰（或不攔截讓指定目標直接戰鬥）
  if (game.pendingAttack.designatedUid) {
    const designated = candidates.find((c) => c.uid === game.pendingAttack.designatedUid);
    chosen = designated || null;
  }

  // 宣告攔截時攻擊者的「被攔截時」效果可能先把攔截者破壞/回手，
  // 讓 declareBlock 拋錯；依序換其他攔截者，最後不攔截，確保不卡死。
  const attempts = chosen
    ? [chosen, ...candidates.filter((c) => c.uid !== chosen.uid), null]
    : mustBlock
      ? [...candidates, null]
      : [null];
  let lastError = null;
  for (const attempt of attempts) {
    if (!game.pendingAttack || game.winner !== null) break;
    if (game.pendingEffectChoice) break;
    try {
      const result = game.declareBlock(defenderIdx, attempt ? attempt.uid : null);
      return { blockerUid: attempt ? attempt.uid : null, result };
    } catch (e) {
      lastError = e;
      if (!/找不到攔截者|不被攔截|疲勞狀態|指定攻擊|激突/.test(e.message)) throw e;
      // 激突必須攔截：不攔截的嘗試失敗就繼續換攔截者（attempts 已含全部候選）
      continue;
    }
  }
  if (lastError && game.pendingAttack && !game.pendingEffectChoice) throw lastError;
  return { blockerUid: null, result: null };
}

// ---------------------------------------------------------------------------
// 爆發發動決策
// ---------------------------------------------------------------------------

export function aiDecideBurstActivation(game, playerIdx, availableUids, difficulty = 'normal') {
  syncDifficulty(game, playerIdx, difficulty);
  const diff = normalizeDifficulty(difficulty, playerIdx);
  const rng = rngFor(difficulty);
  const activated = [];
  for (const uid of availableUids || []) {
    const burstInst = game._p(playerIdx).burstZone.find((b) => b.uid === uid);
    if (!burstInst) continue;
    if (diff === 'easy' && rng() < 0.35) continue; // 簡單：有時不發動（批次53 0.5→0.35）
    if (diff === 'hard') {
      // 困難：效果有實質收益才發動；解析不到收益的留著等下次觸發
      const card = game.db.getCard(burstInst.cardId);
      if (burstSetScore(game, card) <= 1) continue;
      // 批次19 情境判斷：爆發效果主要是移除/疲勞對手精靈、但對手
      // 場上沒值得打的目標時先留著等下次觸發，不空發。
      const burstActions = parseCardEffects(card)
        .filter((c) => c.kind === 'burst').flatMap((c) => c.actions)
        .filter((a) => a.type !== 'enhance'); // enhance 只是強化移除上限
      const removalOnly = burstActions.length > 0 && burstActions.every((a) =>
        ['destroy', 'bounce', 'bottomDeck', 'topDeck', 'exhaust', 'coreRemove'].includes(a.type));
      if (removalOnly) {
        const oppIdx = game.opponentIndex(playerIdx);
        const targets = game._p(oppIdx).field
          .filter((c) => ['spirit', 'ultimate', 'brave'].includes(game.db.getCard(c.cardId).type));
        const bestTarget = targets.length
          ? Math.max(...targets.map((c) => instanceValue(game, c))) : 0;
        if (bestTarget < 2.0) continue;
      }
    }
    try {
      game.activateBurst(playerIdx, uid);
      activated.push(uid);
    } catch { /* 發動失敗就跳過 */ }
  }
  // 決定不發動的爆發不要讓 hint 卡著（卡片仍留在爆發區，下次觸發再判斷）
  if (game.pendingBurstHint && game.pendingBurstHint.ownerIdx === playerIdx) {
    game.pendingBurstHint = null;
  }
  return activated;
}

export function aiAutoResolveBurst(game, aiIdx, difficulty = 'normal') {
  if (game.pendingBurstHint && game.pendingBurstHint.ownerIdx === aiIdx) {
    return aiDecideBurstActivation(game, aiIdx, [...game.pendingBurstHint.uids], difficulty);
  }
  return [];
}

export function aiRunCoreStep() {
  return null;
}

// ---------------------------------------------------------------------------
// Flash 時機
// ---------------------------------------------------------------------------

// 困難 AI 評估一張 Flash 魔法在當前戰鬥脈絡的收益；分數夠高才使用，
// 不像普通 AI 一有優先權就把 Flash 打掉。
function hardFlashScore(game, playerIdx, card) {
  const pa = game.pendingAttack;
  if (!pa) return 0;
  const atkIdx = game.activePlayerIndex;
  const defIdx = game.opponentIndex(atkIdx);
  const attacker = game._p(atkIdx).field.find((c) => c.uid === pa.attackerUid);
  const blocker = pa.blockerUid
    ? game._p(defIdx).field.find((c) => c.uid === pa.blockerUid)
    : null;
  const iAmAttacker = playerIdx === atkIdx;
  const myCombatant = iAmAttacker ? attacker : blocker;
  const oppCombatant = iAmAttacker ? blocker : attacker;
  const oppBlockers = game._p(defIdx).field.filter((c) => game.canCombat(c, 'block'));
  const bestBlockerBp = oppBlockers.length
    ? Math.max(...oppBlockers.map((c) => game.effectiveBp(c)))
    : 0;
  const myLife = game._p(playerIdx).life;
  const oppLife = game._p(game.opponentIndex(playerIdx)).life;

  let score = 0;
  for (const a of flashActions(card)) {
    switch (a.type) {
      case 'bpModify': {
        if (a.amount > 0 && a.side !== 'opponent') {
          if (pa.flashPhase === 'postBlock' && myCombatant && oppCombatant) {
            const mine = game.effectiveBp(myCombatant);
            const theirs = game.effectiveBp(oppCombatant);
            if (mine <= theirs && mine + a.amount > theirs) score += 6; // 翻盤贏交換
            else if (mine === theirs) score += 3;
          } else if (!iAmAttacker && attacker) {
            // 防守：讓最大攔截者壓過攻擊者
            if (bestBlockerBp <= game.effectiveBp(attacker)
                && bestBlockerBp + a.amount > game.effectiveBp(attacker)) score += 5;
          } else if (iAmAttacker && attacker) {
            if (game.effectiveBp(attacker) <= bestBlockerBp
                && game.effectiveBp(attacker) + a.amount > bestBlockerBp) {
              // preBlock BP+ 對手可選擇不攔，價值打折；激突/致命逼攔才全分
              const forced = game.hasClash(attacker)
                || game.instanceSymbolCount(attacker) >= oppLife;
              score += forced ? 8 : 5 * 0.45;
            }
          }
        } else if (a.amount < 0 && a.side === 'opponent') {
          if (pa.flashPhase === 'postBlock' && myCombatant && oppCombatant) {
            const mine = game.effectiveBp(myCombatant);
            const theirs = game.effectiveBp(oppCombatant);
            if (mine <= theirs && mine > theirs + a.amount) score += 6;
            if (theirs + a.amount <= 0) score += 4; // 直接破壞
          } else if (!iAmAttacker && attacker) {
            if (bestBlockerBp > 0 && bestBlockerBp <= game.effectiveBp(attacker)
                && bestBlockerBp > game.effectiveBp(attacker) + a.amount) score += 5;
            if (game.effectiveBp(attacker) + a.amount <= 0) score += 6;
          }
        }
        break;
      }
      case 'exhaust': {
        if (a.side !== 'opponent') break;
        if (iAmAttacker && pa.flashPhase === 'preBlock' && attacker) {
          // 疲勞對手攔截者打開通道；能獲利攔截者不只一隻時價值打折
          const profitableBlockers = oppBlockers
            .filter((c) => game.effectiveBp(c) >= game.effectiveBp(attacker)).length;
          if (profitableBlockers === 1) {
            score += game.instanceSymbolCount(attacker) >= oppLife ? 8 : 4.5;
          } else if (profitableBlockers > 1) {
            score += 1.8;
          }
        } else if (!iAmAttacker && pa.flashPhase === 'preBlock') {
          // 疲勞對手後續攻擊者，減少本回合後續傷害
          const others = game._p(atkIdx).field.filter((c) =>
            c.uid !== pa.attackerUid && game.canCombat(c));
          if (others.length && myLife <= 3) score += 3.5;
          else if (others.length) score += 1.5;
        }
        break;
      }
      case 'destroy':
      case 'bounce':
      case 'bottomDeck':
      case 'topDeck': {
        if (a.side === 'opponent') {
          // 批次5 價值化：依目標實際價值計分，有保護的目標不浪費
          const target = oppCombatant
            || (!iAmAttacker ? attacker : oppBlockers
              .sort((x, y) => instanceValue(game, y) - instanceValue(game, x))[0]);
          if (target && game._hasProtection?.(target)) score += 0;
          else if (target) {
            score += Math.min(8, instanceValue(game, target)
              + game.instanceSymbolCount(target) * 0.8);
          } else score += 3;
        }
        break;
      }
      case 'refresh': {
        // 回復自己的精靈：攻擊方可再攻一次、防守方可再攔一次
        const exhaustedMine = game._p(playerIdx).field.filter((c) => c.exhausted
          && ['spirit', 'ultimate', 'brave'].includes(game.db.getCard(c.cardId).type));
        if (exhaustedMine.length) {
          const best = Math.max(...exhaustedMine.map((c) => game.instanceSymbolCount(c)));
          score += iAmAttacker ? 2 + best * 1.5 : 3;
        }
        break;
      }
      case 'coreRemove': {
        if (a.side === 'opponent') score += 3.5;
        break;
      }
      case 'unblockable': {
        if (iAmAttacker && attacker && pa.flashPhase === 'preBlock') {
          score += game.instanceSymbolCount(attacker) >= oppLife ? 8 : 4;
        }
        break;
      }
      case 'draw':
      case 'search':
      case 'trashToHand': {
        const handSize = game._p(playerIdx).hand.length;
        score += handSize <= 2 ? 3.2 : 2.2; // 手牌少時過牌更值得
        break;
      }
      default:
        score += 0.8;
    }
  }
  return score;
}

function aiFlashChoice(game, playerIdx, difficulty) {
  const diff = normalizeDifficulty(difficulty, playerIdx);
  const rng = rngFor(difficulty);
  const hand = game._p(playerIdx).hand;
  const candidates = hand
    .map((cardId, handIndex) => ({ cardId, handIndex, card: game.db.getCard(cardId) }))
    .filter(({ card }) => isFlashMagic(card) && game.canAffordPlay(playerIdx, card));
  if (!candidates.length) return null;

  if (diff === 'easy') {
    if (rng() < 0.7) return null; // 簡單：少用 Flash
    return candidates[Math.floor(rng() * candidates.length)];
  }
  if (diff === 'hard') {
    const scored = candidates
      .map((entry) => ({
        ...entry,
        score: hardFlashScore(game, playerIdx, entry.card),
        cost: game.playCost(playerIdx, entry.card).total,
      }))
      .sort((a, b) => (b.score - b.cost * 0.3) - (a.score - a.cost * 0.3));
    const best = scored[0];
    // 批次5 門檻隨費用線性：費1→1.75、費3→2.85、費5→3.95
    const threshold = 1.1 + best.cost * 0.48;
    const baseline = best.score >= threshold ? best : null;
    // 批次21 Flash lookahead：模擬「用某張/不用」後的戰鬥結算＋剩餘
    // 攻擊（對手 Flash 回應、攔截選擇都由舊 hard 在 clone 內決定）。
    // 明顯該用（分數遠超門檻）或明顯不用（遠低於門檻）不模擬省效能；
    // 選不出/預算不足回 undefined，沿用啟發式 baseline。
    if (combatLookaheadEnabled(difficulty, playerIdx)
        && best.score < threshold + 6 && best.score > threshold - 3.5) {
      const simulated = lookaheadFlashChoice(game, playerIdx, difficulty, baseline, scored);
      if (simulated !== undefined) return simulated;
    }
    return baseline;
  }
  // 普通：原行為——打一張打得起的 Flash 魔法
  return candidates[0];
}

// Flash 優先權推進：輪到 AI 時依難度決定打 Flash 或放棄；
// 攔截宣告階段由 AI 防守時直接決定攔截。輪到人類就停下等 UI。
export function aiRunFlashWindows(game, aiPlayers, difficulty = 'normal') {
  const ais = Array.isArray(aiPlayers) ? aiPlayers : [aiPlayers];
  for (const idx of ais) syncDifficulty(game, idx, difficulty);
  let guard = 0;
  while (game.pendingAttack && game.winner === null && !game.pendingEffectChoice && guard++ < 30) {
    const pa = game.pendingAttack;
    if (['preBlock', 'postBlock'].includes(pa.flashPhase)) {
      if (!ais.includes(pa.flashPriority)) return;
      const idx = pa.flashPriority;
      let played = false;
      try {
        const choice = aiFlashChoice(game, idx, difficulty);
        if (choice) {
          // 手牌索引可能因效果抽牌變動，重新定位
          const handIndex = game._p(idx).hand.indexOf(choice.cardId);
          if (handIndex !== -1) {
            game.playCard(idx, handIndex);
            played = true;
          }
        }
      } catch { /* 打不出去就放棄優先權 */ }
      if (!played) {
        try { game.passFlash(idx); } catch { return; }
      }
      continue;
    }
    if (pa.flashPhase === 'block') {
      const defIdx = game.opponentIndex(game.activePlayerIndex);
      if (!ais.includes(defIdx)) return;
      aiDecideBlockForOpponent(game, defIdx, difficulty);
      continue;
    }
    return;
  }
}

// ---------------------------------------------------------------------------
// 批次20 困難 lookahead：clone 模擬「我方行動 → 對手 hard 反擊」
// ---------------------------------------------------------------------------
// 候選行動在 game clone 上執行，接著雙方都以舊 hard（lookahead 關閉，
// 避免遞迴）跑到「對手攻擊步驟結束」（對手 main2 開始）為止，
// 以 evaluateBoard（我方視角）評分。原 game 完全不動：clone 共用 db
// （唯讀卡片資料）、rng 換成固定種子（模擬不消耗原局亂數、結果可重現，
// 且所有候選共用同種子做公平比較）、log 不複製（僅顯示用，模擬不讀）。
// 效能上限：候選數上限＋每決策時間預算，baseline 候選永遠先評估，
// 超預算就用已評估者決策（最差退回舊 hard 行為）。
// baseline 候選加小額先驗分：模擬只看一回合多、評估函數非完美，
// lookahead 只在模擬明顯較好時才推翻啟發式決策。

const LOOKAHEAD_BUDGET_MS = 300;
const LOOKAHEAD_MAX_CANDIDATES = 3;
const LOOKAHEAD_BASELINE_BONUS = 0.4;
// 批次21 戰鬥決策（攔截/Flash）每攻擊都可能發生，預算/候選較小；
// horizon 也較短（本次戰鬥＋本攻擊步驟剩餘攻擊），單次模擬便宜。
const COMBAT_LOOKAHEAD_BUDGET_MS = 80;
const COMBAT_LOOKAHEAD_MAX_CANDIDATES = 4;
const SIM_DIFFICULTY = { level: 'hard', lookahead: false };

export const lookaheadStats = {
  decisions: 0, sims: 0, overrides: 0, budgetCuts: 0, abortedSims: 0,
  totalMs: 0, maxDecisionMs: 0, combatDecisions: 0,
  overridesByKind: {
    mainOther: 0, mainSkip: 0, attackOther: 0, attackStop: 0,
    blockOther: 0, blockNone: 0, flashUse: 0, flashPass: 0, flashOther: 0,
  },
};
export function resetLookaheadStats() {
  Object.assign(lookaheadStats, {
    decisions: 0, sims: 0, overrides: 0, budgetCuts: 0, abortedSims: 0,
    totalMs: 0, maxDecisionMs: 0, combatDecisions: 0,
    overridesByKind: {
      mainOther: 0, mainSkip: 0, attackOther: 0, attackStop: 0,
      blockOther: 0, blockNone: 0, flashUse: 0, flashPass: 0, flashOther: 0,
    },
  });
}

function nowMs() {
  return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
}

function lookaheadRng(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function deepClonePlain(value) {
  if (Array.isArray(value)) return value.map(deepClonePlain);
  if (value instanceof Set) return new Set([...value].map(deepClonePlain));
  if (value instanceof Map) {
    return new Map([...value.entries()].map(([k, v]) => [k, deepClonePlain(v)]));
  }
  if (value && typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return value; // 非純資料不複製
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = deepClonePlain(v);
    return out;
  }
  return value;
}

const CLONE_SKIP_KEYS = new Set([
  'db', 'rng', 'log', '_lvCostCache', '_lvCostCacheSig',
  '_computingLvBonus', '_computingBp', '_computingLvCost', '_processingEffects',
]);

export function cloneGameForLookahead(game, seed = 0x2545f491) {
  const clone = Object.create(Object.getPrototypeOf(game));
  for (const key of Object.keys(game)) {
    if (CLONE_SKIP_KEYS.has(key)) continue;
    clone[key] = deepClonePlain(game[key]);
  }
  clone.db = game.db; // 卡片資料唯讀共用
  clone.rng = lookaheadRng(seed); // 不消耗原局亂數、模擬可重現
  clone.log = [];
  clone.humanPlayers = []; // 模擬中雙方 AI 自動選目標，不暫停等人
  clone._lookaheadSim = true;
  clone.aiDifficulties = { 0: 'hard', 1: 'hard' };
  return clone;
}

function lookaheadSeed(game, playerIdx, salt) {
  return (0x2545f491 ^ Math.imul(game.turnCounter + 1, 131)
    ^ Math.imul(playerIdx + 1, 17) ^ salt) >>> 0;
}

// 在 clone 上以舊 hard 推進到 horizon：對手攻擊步驟結束（其 main2 開始），
// 或已輪回我方回合。firstAction 先執行候選行動；advanceAfterFirst 表示
// 候選行動已用掉目前步驟（主要步驟/放棄攻擊），先進下一步再交給 driver。
// 簡化 horizon 的終局威脅懲罰：對手攻擊步驟開始時，未被攔截者擋下的
// 符號傷害期望（依我方生命加權，致命威脅重罰）。用來近似完整攻擊步驟。
function oppThreatPenalty(clone, meIdx) {
  if (clone.winner !== null) return 0;
  const oppIdx = clone.opponentIndex(meIdx);
  const myLife = clone._p(meIdx).life;
  const attackers = clone._p(oppIdx).field
    .filter((c) => clone.canCombat(c))
    .sort((a, b) => clone.instanceSymbolCount(b) - clone.instanceSymbolCount(a));
  const blockers = clone._p(meIdx).field.filter((c) => clone.canCombat(c, 'block')).length;
  const unblocked = attackers.slice(blockers)
    .reduce((sum, c) => sum + clone.instanceSymbolCount(c), 0);
  if (unblocked <= 0) return 0;
  if (unblocked >= myLife) return 400;
  return unblocked * (myLife <= 2 ? 5 : myLife <= 4 ? 3.6 : 2.6);
}

function simulateLookahead(clone, meIdx, firstAction, advanceAfterFirst, horizon = 'full', deadline = Infinity) {
  const oppIdx = clone.opponentIndex(meIdx);
  const startTurnCounter = clone.turnCounter;
  firstAction(clone);
  if (clone.winner === null && advanceAfterFirst
      && !clone.pendingAttack && !clone.pendingEffectChoice) {
    clone.nextStep();
  }
  let guard = 0;
  let aborted = false;
  while (clone.winner === null && guard++ < 40) {
    // 時間預算：步驟之間檢查，超時以威脅懲罰近似終局（單一步驟內無法中斷）
    if (nowMs() > deadline) { aborted = true; break; }
    const step = clone.currentStep;
    const active = clone.activePlayerIndex;
    if (active === oppIdx && step === 'main2') break; // 對手反擊結束
    if (horizon === 'oppMain' && active === oppIdx && step === 'attack') break;
    if (active === meIdx && clone.turnCounter > startTurnCounter) break;
    if (step === 'main' || step === 'main2') aiRunMainStep(clone, active, SIM_DIFFICULTY);
    else if (step === 'attack') aiRunAttackStep(clone, active, SIM_DIFFICULTY);
    if (clone.winner !== null || clone.pendingAttack || clone.pendingEffectChoice) break;
    clone.nextStep();
  }
  const score = evaluateBoard(clone, meIdx);
  if (aborted) {
    lookaheadStats.abortedSims++;
    return score - oppThreatPenalty(clone, meIdx);
  }
  return horizon === 'oppMain' ? score - oppThreatPenalty(clone, meIdx) : score;
}

// 依序評估候選（baseline 必須排第一），回傳最佳候選 index。
// evaluate(candidate) 回傳分數，拋錯/非有限值視為不可行。
function pickByLookahead(candidates, budgetMs, evaluate) {
  const started = nowMs();
  let bestIdx = 0;
  let bestScore = -Infinity;
  for (let i = 0; i < candidates.length; i++) {
    if (i > 0 && nowMs() - started > budgetMs) {
      lookaheadStats.budgetCuts++;
      break;
    }
    let score;
    try {
      score = evaluate(candidates[i], started + budgetMs);
    } catch {
      score = -Infinity;
    }
    lookaheadStats.sims++;
    if (Number.isFinite(score) && score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  const elapsed = nowMs() - started;
  lookaheadStats.decisions++;
  lookaheadStats.totalMs += elapsed;
  lookaheadStats.maxDecisionMs = Math.max(lookaheadStats.maxDecisionMs, elapsed);
  if (bestIdx !== 0) lookaheadStats.overrides++;
  return bestIdx;
}

// 主要步驟一：候選 = baseline 規劃的第一張 + 其他打得起的召喚（依價值）
// + 不召喚。回傳 aiMainStepHard 的 opts；baseline 最佳時回傳 null（原行為）。
function lookaheadMainChoice(game, playerIdx, difficulty) {
  const { budgetMs, maxCandidates, horizon } = lookaheadOptions(difficulty, playerIdx);
  const affordable = affordableHandCards(game, playerIdx)
    .filter(({ card }) => ['spirit', 'nexus', 'brave'].includes(card.type));
  const distinct = [...new Map(affordable.map((e) => [e.cardId, e])).values()];
  if (distinct.length < 2) return null; // 沒得選就不模擬（省效能）
  const planCandidates = handCards(game, playerIdx)
    .filter(({ card }) => ['spirit', 'nexus', 'brave'].includes(card.type));
  const baselinePlan = planSummons(game, playerIdx, planCandidates, reservePlan(game, playerIdx));
  const baselineCardId = baselinePlan.chosen[0]?.cardId ?? null;
  if (baselinePlan.chosen.length >= distinct.length) return null;
  const others = distinct
    .filter(({ cardId }) => cardId !== baselineCardId)
    .sort((a, b) => cardValue(game, b.card) - cardValue(game, a.card))
    .map(({ cardId }) => cardId);
  // baseline 排第一（null = 規劃決定不召喚），其後最佳替代、不召喚
  const ordered = baselineCardId
    ? [baselineCardId, ...others, null]
    : [null, ...others];
  const candidates = [...new Set(ordered)].slice(0, maxCandidates);
  if (candidates.length < 2) return null;
  const seed = lookaheadSeed(game, playerIdx, 0x11);
  const bestIdx = pickByLookahead(candidates, budgetMs, (cardId, deadline) => {
    const clone = cloneGameForLookahead(game, seed);
    const score = simulateLookahead(clone, playerIdx, (c) => {
      aiMainStepHard(c, playerIdx, c.rng,
        cardId ? { forceFirstCardId: cardId } : { skipSummons: true });
    }, true, horizon, deadline);
    return score + (cardId === baselineCardId ? LOOKAHEAD_BASELINE_BONUS : 0);
  });
  const chosen = candidates[bestIdx];
  if (chosen === baselineCardId) return null;
  lookaheadStats.overridesByKind[chosen ? 'mainOther' : 'mainSkip']++;
  return chosen ? { forceFirstCardId: chosen } : { skipSummons: true };
}

// 攻擊步驟第一隻：候選 = baseline 攻擊者 + 不攻擊 + 其他攻擊者。
// 回傳 undefined = 沿用 baseline；null = 不攻擊；物件 = 改派該攻擊者。
function lookaheadAttackChoice(game, playerIdx, difficulty, baseline, attackers) {
  const { budgetMs, maxCandidates, horizon } = lookaheadOptions(difficulty, playerIdx);
  const baselineUid = baseline?.instance?.uid ?? null;
  const others = attackers
    .filter((c) => c.uid !== baselineUid)
    .sort((a, b) => game.instanceSymbolCount(b) - game.instanceSymbolCount(a)
      || game.effectiveBp(b) - game.effectiveBp(a))
    .map((c) => c.uid);
  const ordered = baselineUid ? [baselineUid, ...others, null] : [null, ...others];
  const candidates = ordered.slice(0, maxCandidates);
  if (candidates.length < 2) return undefined;
  const seed = lookaheadSeed(game, playerIdx, 0x77);
  const bestIdx = pickByLookahead(candidates, budgetMs, (uid, deadline) => {
    const clone = cloneGameForLookahead(game, seed);
    const score = simulateLookahead(clone, playerIdx, (c) => {
      if (uid === null) return; // 放棄攻擊：advanceAfterFirst 跳過攻擊步驟
      c.declareAttack(playerIdx, uid,
        uid === baselineUid ? (baseline.designatedUid || null) : null);
      aiRunFlashWindows(c, [0, 1], SIM_DIFFICULTY);
      aiAutoResolveBurst(c, c.opponentIndex(playerIdx), SIM_DIFFICULTY);
      aiAutoResolveBurst(c, playerIdx, SIM_DIFFICULTY);
    }, uid === null, horizon, deadline);
    return score + (uid === baselineUid ? LOOKAHEAD_BASELINE_BONUS : 0);
  });
  const chosenUid = candidates[bestIdx];
  if (chosenUid === baselineUid) return undefined;
  lookaheadStats.overridesByKind[chosenUid === null ? 'attackStop' : 'attackOther']++;
  if (chosenUid === null) return null;
  const instance = attackers.find((c) => c.uid === chosenUid);
  return instance ? { instance, designatedUid: null } : undefined;
}

// ---------------------------------------------------------------------------
// 批次21 戰鬥 lookahead：攔截 / Flash 決策模擬
// ---------------------------------------------------------------------------
// horizon：候選動作 → 本次戰鬥結算（雙方 Flash A/B、攔截、爆發都以舊
// hard 在 clone 內決定）→ 本攻擊步驟剩餘攻擊全跑完 → evaluateBoard。
// 決策者是攻擊方時再扣「下回合對手反打」威脅懲罰（對手全場符號 vs
// 我方未疲勞攔截者；攻擊者疲勞中擋不了反打，evaluateBoard 看不到這點）。
// 決策者是防守方時攻擊步驟結束後就輪到自己回合，不另扣。
// clone 內把 humanPlayers 設為雙方：引擎在無人類時會 _autoPassFlash
// 跳過 Flash B（AI 對 AI 的既有行為），模擬若照跳，攔截決策會看不到
// 「攔了再用 Flash B 翻盤」這條 PvE 真實存在的路線。設為雙方後效果
// 選目標會暫停，改由 resolveSimChoice 以引擎 _aiCandidateScore（與
// 困難 AI 自動選目標同一套威脅度評分）解掉，模擬與真實執行一致；
// Flash 目標因此不另做分支（真實執行也是引擎自動選，分支了也套用
// 不了）。真實 game 的 humanPlayers 完全不動。
// 預算超時/結算卡住的候選回 -Infinity：baseline 先評估且超預算後
// pickByLookahead 不再評估其他候選，最差退回啟發式 baseline。

function resolveSimChoice(clone) {
  const pending = clone.pendingEffectChoice;
  if (!pending) return;
  const candidates = pending.candidates || [];
  if (!candidates.length) {
    if (pending.optional) { clone.skipEffectChoice(pending.playerIdx); return; }
    throw new Error('模擬效果選擇無候選');
  }
  const scoreOf = (cand) => {
    try {
      const s = clone._aiCandidateScore?.(pending.playerIdx, pending.action, cand);
      return Number.isFinite(s) ? s : (cand.bp ?? 0);
    } catch { return cand.bp ?? 0; }
  };
  const pick = [...candidates].sort((a, b) => scoreOf(b) - scoreOf(a))[0];
  try {
    clone.chooseEffectTarget(pending.playerIdx, pick.key);
  } catch (e) {
    if (pending.optional) clone.skipEffectChoice(pending.playerIdx);
    else throw e;
  }
}

// 把 clone 內的待結算事項（效果選目標/爆發/Flash 窗口/攔截）全跑完。
// 回傳 false = 超預算或無進展卡住（呼叫端把該候選視為不可行）。
function settleCombatWindows(clone, deadline) {
  let guard = 0;
  while (clone.winner === null && guard++ < 80) {
    if (nowMs() > deadline) return false;
    if (clone.pendingEffectChoice) { resolveSimChoice(clone); continue; }
    if (clone.pendingBurstHint) {
      aiAutoResolveBurst(clone, clone.pendingBurstHint.ownerIdx, SIM_DIFFICULTY);
      continue;
    }
    if (!clone.pendingAttack) return true;
    const pa = clone.pendingAttack;
    const before = `${pa.flashPhase}|${pa.flashPriority}|${pa.blockerUid}|`
      + `${(pa.flashPasses || []).length}|${clone._p(0).field.length}|`
      + `${clone._p(1).field.length}|${clone._p(0).hand.length}|${clone._p(1).hand.length}`;
    aiRunFlashWindows(clone, [0, 1], SIM_DIFFICULTY);
    if (clone.pendingAttack && !clone.pendingEffectChoice && !clone.pendingBurstHint) {
      const pa2 = clone.pendingAttack;
      const after = `${pa2.flashPhase}|${pa2.flashPriority}|${pa2.blockerUid}|`
        + `${(pa2.flashPasses || []).length}|${clone._p(0).field.length}|`
        + `${clone._p(1).field.length}|${clone._p(0).hand.length}|${clone._p(1).hand.length}`;
      if (after === before) return false; // 無進展，避免無限迴圈
    }
  }
  return clone.winner !== null || !clone.pendingAttack;
}

// 攻擊方視角的下回合反打威脅：對手下回合全員復甦的符號傷害，
// 扣掉我方未疲勞攔截者能擋下的部分（依生命加權，致命重罰）。
function counterThreatPenalty(clone, meIdx) {
  if (clone.winner !== null) return 0;
  const oppIdx = clone.opponentIndex(meIdx);
  const myLife = clone._p(meIdx).life;
  const isCombatant = (inst) => inst.animated
    || ['spirit', 'ultimate', 'brave'].includes(clone.db.getCard(inst.cardId).type);
  const oppSymbols = clone._p(oppIdx).field.filter(isCombatant)
    .map((c) => clone.instanceSymbolCount(c)).sort((a, b) => b - a);
  const myBlockers = clone._p(meIdx).field
    .filter((c) => clone.canCombat(c, 'block')).length;
  const unblocked = oppSymbols.slice(myBlockers).reduce((s, n) => s + n, 0);
  if (unblocked <= 0) return 0;
  if (unblocked >= myLife) return 400;
  return unblocked * (myLife <= 2 ? 5 : myLife <= 4 ? 3.6 : 2.6);
}

function simulateCombat(clone, meIdx, firstAction, deadline) {
  clone.humanPlayers = [0, 1]; // 理由見上方區塊註解；只動 clone
  firstAction(clone);
  let settled = settleCombatWindows(clone, deadline);
  let guard = 0;
  while (settled && clone.winner === null && guard++ < 20) {
    if (nowMs() > deadline) { settled = false; break; }
    if (clone.pendingAttack || clone.pendingEffectChoice || clone.pendingBurstHint) {
      settled = settleCombatWindows(clone, deadline);
      continue;
    }
    const activeIdx = clone.activePlayerIndex;
    const pick = aiPickAttacker(clone, activeIdx, SIM_DIFFICULTY);
    if (!pick) break;
    clone.declareAttack(activeIdx, pick.instance.uid, pick.designatedUid || null);
    settled = settleCombatWindows(clone, deadline);
  }
  if (!settled || (clone.winner === null
      && (clone.pendingAttack || clone.pendingEffectChoice))) {
    lookaheadStats.abortedSims++;
    return -Infinity;
  }
  let score = evaluateBoard(clone, meIdx);
  if (meIdx === clone.activePlayerIndex) score -= counterThreatPenalty(clone, meIdx);
  return score;
}

// 攔截決策：候選 = baseline 攔截者/不攔截 + 其他攔截者（贏交換最小
// 優先、輸交換最便宜優先）。回傳 undefined = 沿用 baseline；null =
// 不攔截；物件 = 改用該攔截者。激突（mustBlock）不含不攔截候選。
function lookaheadBlockChoice(game, defenderIdx, difficulty, baseline, candidates, attacker) {
  const { combatBudgetMs, combatMaxCandidates } = lookaheadOptions(difficulty, defenderIdx);
  if (combatBudgetMs <= 0) return undefined; // 預算歸零直接退回啟發式
  const mustBlock = game.hasClash(attacker);
  const atkBp = game.effectiveBp(attacker);
  if (candidates.length + (mustBlock ? 0 : 1) < 2) return undefined;
  // 明顯正確不模擬：最小贏交換攔截者且對手無後續攻擊者；
  // 或 baseline 不攔且攻擊者零符號（吃不到傷害）。
  const atkIdx = game.opponentIndex(defenderIdx);
  const remainingAttackers = game._p(atkIdx).field
    .filter((c) => c.uid !== attacker.uid && game.canCombat(c)).length;
  if (baseline && game.effectiveBp(baseline) > atkBp && remainingAttackers === 0
      && (game.effectiveBp(baseline) - atkBp > 2000
        || game._p(atkIdx).reserve < 3)) {
    // 贏的幅度小且攻擊方核心充足時可能被 Flash B 翻盤，仍要模擬
    const minWinningBp = Math.min(...candidates
      .filter((c) => game.effectiveBp(c) > atkBp)
      .map((c) => game.effectiveBp(c)));
    if (game.effectiveBp(baseline) === minWinningBp) return undefined;
  }
  if (!baseline && game.instanceSymbolCount(attacker) === 0) return undefined;

  const baselineUid = baseline?.uid ?? null;
  const promise = [...candidates].sort((a, b) => {
    const cat = (c) => (game.effectiveBp(c) > atkBp ? 0 : game.effectiveBp(c) === atkBp ? 1 : 2);
    return cat(a) - cat(b)
      || (cat(a) === 0
        ? game.effectiveBp(a) - game.effectiveBp(b)
        : instanceValue(game, a) - instanceValue(game, b));
  }).map((c) => c.uid);
  const ordered = [baselineUid,
    ...(baselineUid !== null && !mustBlock ? [null] : []),
    ...promise];
  const uids = [...new Set(ordered)].slice(0, combatMaxCandidates);
  if (uids.length < 2) return undefined;
  lookaheadStats.combatDecisions++;
  const seed = lookaheadSeed(game, defenderIdx, 0xb1);
  const bestIdx = pickByLookahead(uids, combatBudgetMs, (uid, deadline) => {
    const clone = cloneGameForLookahead(game, seed);
    const score = simulateCombat(clone, defenderIdx,
      (c) => c.declareBlock(defenderIdx, uid), deadline);
    return score + (uid === baselineUid ? LOOKAHEAD_BASELINE_BONUS : 0);
  });
  const chosenUid = uids[bestIdx];
  if (chosenUid === baselineUid) return undefined;
  lookaheadStats.overridesByKind[chosenUid === null ? 'blockNone' : 'blockOther']++;
  if (chosenUid === null) return null;
  return candidates.find((c) => c.uid === chosenUid) ?? undefined;
}

// Flash 決策：候選 = baseline（用某張/不用）+ 不用/最佳卡 + 其他
// Flash 卡（啟發式分數序）。回傳 undefined = 沿用 baseline；null =
// 不用；物件 = 改用該卡（scored entry，格式同 aiFlashChoice baseline）。
function lookaheadFlashChoice(game, playerIdx, difficulty, baseline, scored) {
  const { combatBudgetMs, combatMaxCandidates } = lookaheadOptions(difficulty, playerIdx);
  if (combatBudgetMs <= 0) return undefined; // 預算歸零直接退回啟發式
  const baselineCardId = baseline?.cardId ?? null;
  const ordered = [baselineCardId,
    ...(baselineCardId !== null ? [null] : []),
    ...scored.map((e) => e.cardId)];
  const cardIds = [...new Set(ordered)].slice(0, combatMaxCandidates);
  if (cardIds.length < 2) return undefined;
  lookaheadStats.combatDecisions++;
  const seed = lookaheadSeed(game, playerIdx, 0xf1);
  const bestIdx = pickByLookahead(cardIds, combatBudgetMs, (cardId, deadline) => {
    const clone = cloneGameForLookahead(game, seed);
    const score = simulateCombat(clone, playerIdx, (c) => {
      if (cardId === null) { c.passFlash(playerIdx); return; }
      const handIndex = c._p(playerIdx).hand.indexOf(cardId);
      if (handIndex === -1) throw new Error('模擬 Flash 卡不在手牌');
      c.playCard(playerIdx, handIndex);
    }, deadline);
    return score + (cardId === baselineCardId ? LOOKAHEAD_BASELINE_BONUS : 0);
  });
  const chosenCardId = cardIds[bestIdx];
  if (chosenCardId === baselineCardId) return undefined;
  lookaheadStats.overridesByKind[
    chosenCardId === null ? 'flashPass' : baselineCardId === null ? 'flashUse' : 'flashOther']++;
  if (chosenCardId === null) return null;
  return scored.find((e) => e.cardId === chosenCardId) ?? undefined;
}
