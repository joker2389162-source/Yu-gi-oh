// 簡易規則式 AI（非搜尋樹、非機率計算），用來讓「單機對電腦」可以真的玩起來。
// 之後要做更強的 AI，可以在不改變 Game 介面的前提下，替換這個檔案的策略邏輯。

function affordableHandCards(game, playerIdx) {
  const p = game._p(playerIdx);
  return p.hand
    .map((cardId, handIndex) => ({ cardId, handIndex, card: game.db.getCard(cardId) }))
    // 必須把「折抵後費用＋召喚最低放置能量」一起算，只看費用會在真實卡上
    // 選到打不起的卡、讓 playCard 拋例外把 AI 回合卡死。
    .filter(({ card }) => game.canAffordPlay(playerIdx, card));
}

// 主要步驟：盡量打出手牌（先打生物/據點/Brave，優先打得起的最貴卡，最後用
// 剩餘核心打魔法），並在還沒設置過爆發卡時，若手上有爆發卡就設置一張。
export function aiRunMainStep(game, playerIdx) {
  const actions = [];
  if (game.winner !== null || game.pendingEffectChoice) return actions;
  // 魂狀態復活：優先契約煌臨到最強精靈，否則重新召喚
  try {
    const p0 = game._p(playerIdx);
    for (const soul of [...p0.soulStateZone]) {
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
    // ミラージュ設置與顕現召喚
    let guardM = 0;
    while (guardM++ < 5) {
      const hand = game._p(playerIdx).hand;
      const mirageIdx = hand.findIndex((id) => game.mirageCost(game.db.getCard(id)) !== null
        && game._p(playerIdx).reserve >= game.mirageCost(game.db.getCard(id)) + 2);
      const manifestIdx = hand.findIndex((id) => game.canManifest(playerIdx, game.db.getCard(id)));
      if (manifestIdx !== -1) {
        try { game.manifestSummon(playerIdx, manifestIdx); actions.push({ action: 'manifest' }); continue; } catch { break; }
      }
      if (mirageIdx !== -1) {
        try { game.setMirage(playerIdx, mirageIdx); actions.push({ action: 'set-mirage' }); continue; } catch { break; }
      }
      break;
    }
  } catch { /* 新機制失敗不影響主要步驟 */ }
  const failed = new Set();
  let guard = 0;
  while (guard++ < 20) {
    const playable = affordableHandCards(game, playerIdx)
      .filter(({ card, cardId }) => ['spirit', 'nexus', 'brave'].includes(card.type) && !failed.has(cardId))
      .sort((a, b) => b.card.cost - a.card.cost);
    if (playable.length === 0) break;
    const choice = playable[0];
    try {
      game.playCard(playerIdx, choice.handIndex);
    } catch {
      failed.add(choice.cardId); // 打不出去就換下一張，不要讓 AI 回合崩潰
      continue;
    }
    actions.push({ action: 'play', cardId: choice.cardId });
    aiAutoResolveBurst(game, playerIdx);
  }

  // 究極卡：跟精靈一樣走一般召喚程序，只是可能要滿足召喚條件（見 game.js 的
  // _checkSummonCondition）。條件不符時 playCard 會丟例外，這裡直接跳過該張卡。
  guard = 0;
  while (guard++ < 10) {
    const p = game._p(playerIdx);
    const candidates = affordableHandCards(game, playerIdx)
      .filter(({ card, cardId }) => card.type === 'ultimate' && !failed.has(cardId));
    if (candidates.length === 0) break;
    const choice = candidates[0];
    let sacrificeUids = [];
    if (choice.card.summonCondition?.type === 'sacrifice') {
      const need = choice.card.summonCondition.value;
      if (p.field.length < need) break; // 場上卡片不夠犧牲，跳過本輪
      sacrificeUids = [...p.field].sort((a, b) => game.effectiveBp(a) - game.effectiveBp(b)).slice(0, need).map((c) => c.uid);
    }
    try {
      game.playCard(playerIdx, choice.handIndex, { sacrificeUids });
      actions.push({ action: 'play-ultimate', cardId: choice.cardId });
      aiAutoResolveBurst(game, playerIdx);
    } catch {
      failed.add(choice.cardId);
    }
  }

  // 剩餘核心打魔法卡（效果腳本尚未實作，打出只會進棄卻區，先保留原行為）
  guard = 0;
  while (guard++ < 20) {
    const playableMagic = affordableHandCards(game, playerIdx)
      .filter(({ card, cardId }) => card.type === 'magic' && !failed.has(cardId));
    if (playableMagic.length === 0) break;
    const choice = playableMagic[0];
    try {
      game.playCard(playerIdx, choice.handIndex);
    } catch {
      failed.add(choice.cardId);
      continue;
    }
    actions.push({ action: 'play-magic', cardId: choice.cardId });
  }

  // Brave 合體到最強的合法宿主
  for (const braveInst of [...game._p(playerIdx).field]) {
    const braveCard = game.db.getCard(braveInst.cardId);
    if (braveCard.type !== 'brave') continue;
    const hosts = game._p(playerIdx).field
      .filter((c) => c.uid !== braveInst.uid && game.canBrave(braveCard, c) && game._braveCapacity(c, braveCard))
      .sort((a, b) => game.effectiveBp(b) - game.effectiveBp(a));
    if (!hosts.length) continue;
    try {
      game.combineBrave(playerIdx, braveInst.uid, hosts[0].uid);
      actions.push({ action: 'brave-combine', cardId: braveInst.cardId });
    } catch { /* 合體失敗就維持精靈狀態 */ }
    if (game.pendingEffectChoice) return actions;
  }

  // 煌臨：手牌有煌臨卡且場上有合法目標時疊放（每回合最多一次嘗試）
  try {
    const pNow = game._p(playerIdx);
    const kourinIdx = pNow.hand.findIndex((cardId) => /煌臨/.test(game.db.getCard(cardId).text || ''));
    if (kourinIdx !== -1 && pNow.reserve >= 1) {
      const hosts = [...pNow.field].sort((a, b) => game.effectiveBp(b) - game.effectiveBp(a));
      for (const host of hosts) {
        try {
          game.kourinPlace(playerIdx, kourinIdx, host.uid);
          actions.push({ action: 'kourin', cardId: host.cardId });
          break;
        } catch { /* 換下一個目標 */ }
      }
    }
  } catch { /* 煌臨失敗不影響回合 */ }
  if (game.pendingEffectChoice) return actions;

  if (game.burstSetThisTurn < 1) {
    const p = game._p(playerIdx);
    const burstIdx = p.hand.findIndex((cardId) => game.db.getCard(cardId).burst);
    if (burstIdx !== -1) {
      const cardId = p.hand[burstIdx];
      game.setBurst(playerIdx, burstIdx);
      actions.push({ action: 'set-burst', cardId });
    }
  }

  return actions;
}

// 攻擊步驟：所有能攻擊（復甦狀態的精靈／究極／Brave，召喚當回合也可以）、
// 且戰力沒有明顯劣勢的場上卡片都拿去攻擊。
export function aiRunAttackStep(game, playerIdx) {
  const actions = [];
  if (game.winner !== null || game.pendingEffectChoice) return actions;
  const p = game._p(playerIdx);
  const defIdx = game.opponentIndex(playerIdx);
  const defBlockers = game._p(defIdx).field.filter((c) => game.canCombat(c));
  const bestOpponentBlockerBp = defBlockers.length
    ? Math.max(...defBlockers.map((c) => game.effectiveBp(c)))
    : 0;

  for (const attacker of [...p.field]) {
    if (game.winner !== null) break; // 致命一擊後不要再宣告攻擊
    if (!game.canCombat(attacker)) continue;
    const bp = game.effectiveBp(attacker);
    // 太弱、會被輕鬆換掉又打不穿場面的卡就先留著防守
    if (bp < bestOpponentBlockerBp * 0.6 && defBlockers.length > 0) continue;
    try {
      game.declareAttack(playerIdx, attacker.uid);
    } catch {
      continue;
    }
    actions.push({ action: 'attack', uid: attacker.uid });
    if (game.pendingEffectChoice) break; // 等人類選目標，之後由 UI 續跑
    aiRunFlashWindows(game, [playerIdx, defIdx].filter((i) => !game.humanPlayers.includes(i)));
    if (game.pendingAttack) break; // 等人類 Flash/攔截決定，之後由 UI 續跑
    aiAutoResolveBurst(game, defIdx);
    aiAutoResolveBurst(game, playerIdx);
  }
  return actions;
}

// 當 AI 是防守方時，決定要不要攔截（pendingAttack 存在時呼叫）。
// 官方規則：任何復甦狀態的精靈／究極／Brave 都能攔截，攔截後疲勞。
export function aiDecideBlockForOpponent(game, defenderIdx) {
  if (!game.pendingAttack || game.winner !== null || game.pendingEffectChoice) return null;
  if (game.pendingAttack.flashPhase && game.pendingAttack.flashPhase !== 'block') return null;
  const atkIdx = game.opponentIndex(defenderIdx);
  const attacker = game._p(atkIdx).field.find((c) => c.uid === game.pendingAttack.attackerUid);
  if (!attacker) { // 攻擊者已在效果結算中離場，直接結算結束戰鬥
    const result = game.declareBlock(defenderIdx, null);
    return { blockerUid: null, result };
  }
  const atkBp = game.effectiveBp(attacker);
  const atkSymbols = game.symbolCount(game.db.getCard(attacker.cardId));
  const p = game._p(defenderIdx);

  if (attacker.unblockableTurn === game.turnCounter) {
    const result = game.declareBlock(defenderIdx, null);
    return { blockerUid: null, result };
  }
  const candidates = p.field.filter((c) => game.canCombat(c));
  // 優先用「剛好打得贏」的最小攔截者，保留大怪；打不贏時，若這一擊會致命
  // 或傷害>=2，就用最大的怪去換掉（同歸於盡也比掉生命好）。
  const winners = candidates
    .filter((c) => game.effectiveBp(c) >= atkBp)
    .sort((a, b) => game.effectiveBp(a) - game.effectiveBp(b));
  let chosen = winners[0] || null;
  const mustBlock = game.hasClash(attacker);
  if (!chosen && candidates.length && (mustBlock || p.life <= atkSymbols || atkSymbols >= 2)) {
    chosen = [...candidates].sort((a, b) => game.effectiveBp(b) - game.effectiveBp(a))[0];
  }

  const result = game.declareBlock(defenderIdx, chosen ? chosen.uid : null);
  return { blockerUid: chosen ? chosen.uid : null, result };
}

// 爆發觸發時，AI 一律選擇發動（示範策略：能發就發）。
export function aiDecideBurstActivation(game, playerIdx, availableUids) {
  const activated = [];
  for (const uid of availableUids || []) {
    game.activateBurst(playerIdx, uid);
    activated.push(uid);
  }
  return activated;
}

// 若 game.pendingBurstHint 屬於這個 AI，自動發動（能發就發的簡單策略）。
export function aiAutoResolveBurst(game, aiIdx) {
  if (game.pendingBurstHint && game.pendingBurstHint.ownerIdx === aiIdx) {
    return aiDecideBurstActivation(game, aiIdx, [...game.pendingBurstHint.uids]);
  }
  return [];
}

// Core步驟本身只是從虛空補1核心（引擎自動處理），搬動能量是主要步驟的動作，
// 所以這裡不再做事；保留函式讓呼叫端不用改。
export function aiRunCoreStep() {
  return null;
}

// Flash 優先權推進：輪到 AI 時打一張打得起的 Flash 魔法，否則放棄；
// 攔截宣告階段由 AI 防守時直接決定攔截。輪到人類就停下等 UI。
export function aiRunFlashWindows(game, aiPlayers) {
  const ais = Array.isArray(aiPlayers) ? aiPlayers : [aiPlayers];
  let guard = 0;
  while (game.pendingAttack && game.winner === null && !game.pendingEffectChoice && guard++ < 30) {
    const pa = game.pendingAttack;
    if (['preBlock', 'postBlock'].includes(pa.flashPhase)) {
      if (!ais.includes(pa.flashPriority)) return;
      const idx = pa.flashPriority;
      let played = false;
      try {
        const hand = game._p(idx).hand;
        const flashIdx = hand.findIndex((cardId) => {
          const card = game.db.getCard(cardId);
          return card.type === 'magic' && /フラッシュ/.test(card.text || '') && game.canAffordPlay(idx, card);
        });
        if (flashIdx !== -1) {
          game.playCard(idx, flashIdx);
          played = true;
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
      aiDecideBlockForOpponent(game, defIdx);
      continue;
    }
    return;
  }
}
