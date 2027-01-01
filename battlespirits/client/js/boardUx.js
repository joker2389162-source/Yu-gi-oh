// 對戰畫面 UX 純邏輯：行動提示、手牌可打判斷、下一步按鈕文字、
// 自動步驟、結算說明。不碰 DOM，可在 Node 測試直接 import。

// 批次41 P0：'end' 也自動推進——舊版按「結束回合」只進結束步驟，
// 還要再按一次才交給對手，玩家誤以為按鈕沒生效。結束步驟效果在
// 進入時已觸發，待選/爆發未結算時 shouldAutoAdvance 仍會擋下。
export const AUTO_STEPS = ['start', 'core', 'draw', 'refresh', 'end'];
export const AUTO_STEP_MESSAGES = {
  start: '回合開始',
  core: '可用核心 +1',
  draw: '抽了 1 張牌',
  refresh: '精靈回復、付掉的核心回到可用區',
  end: '回合結束，交給對手',
};
export function isAutoStep(step) { return AUTO_STEPS.includes(step); }

// 批次44 P0：AI 回合看門狗判定。實測 AI 停在 start 步驟逾 3 分鐘：
// 分拍演出只要有一次例外（aiBeat/render）就會讓 aiPacing 卡死且無人
// 再驅動。看門狗每秒檢查：輪到 AI、未結束、且不是在等真人決策
// （真人效果選擇/爆發/Flash 優先權/攔截）就重新驅動 AI。
// 批次49 開局待決全狀態稽核：猜拳（rps）/選先後攻（choose）/換牌
// （mulligan）期間，任何自動推進（autoAdvance/AI 演出/看門狗/續局
// 驅動）都不得呼叫 nextStep——引擎會拋「先後攻尚未決定」（批次48
// 快速對電腦開局跳錯誤邊界的根因）。單一判定來源，各驅動點共用。
export function openingPending(g = {}) {
  if (g.pendingFirstPlayer) return g.pendingFirstPlayer.phase === 'choose' ? 'choose' : 'rps';
  if (g.pendingMulligan) return 'mulligan';
  return null;
}
export function isOpeningPending(g = {}) { return openingPending(g) !== null; }

export function aiNeedsDrive({ mode, activePlayerIndex, aiIndex, winner,
  pendingEffectChoice = null, pendingBurstHint = null, pendingAttack = null,
  pendingFirstPlayer = null, pendingMulligan = null } = {}) {
  if (mode !== 'pve' || activePlayerIndex !== aiIndex) return false;
  if (winner !== null && winner !== undefined) return false;
  if (isOpeningPending({ pendingFirstPlayer, pendingMulligan })) return false;
  if (pendingEffectChoice && pendingEffectChoice.playerIdx !== aiIndex) return false;
  if (pendingBurstHint && pendingBurstHint.ownerIdx !== aiIndex) return false;
  if (pendingAttack) {
    // 等真人 Flash/攔截時不驅動；AI 優先權或結算中則驅動
    if (pendingAttack.flashPriority !== undefined
      && pendingAttack.flashPriority !== aiIndex
      && ['preBlock', 'postBlock'].includes(pendingAttack.flashPhase)) return false;
    if ((pendingAttack.flashPhase === 'block' || !pendingAttack.flashPhase) && pendingAttack.defenderIdx !== aiIndex) return false;
  }
  return true;
}

// 是否應自動推進：我的回合、自動步驟、沒有待處理攻擊/選目標/爆發、未結束。
export function shouldAutoAdvance({ step, isMyTurn, pendingAttack, pendingEffectChoice, pendingBurstMine, pendingBurst = null, pendingFirstPlayer = null, pendingMulligan = null, winner, autoEnabled = true }) {
  // 批次28：任一方的爆發窗口未處理都不自動推進（避免清掉對手的發動機會）。
  // 批次48 P0：猜拳/換牌待決時 currentStep 仍是 start（自動步驟），
  // 未擋下會呼叫 nextStep 拋「先後攻尚未決定」→ 快速對電腦一開局就
  // 進錯誤邊界（故事/教學跳過開局所以正常）。開局待決一律不自動推進。
  return !!autoEnabled && !!isMyTurn && isAutoStep(step)
    && !pendingAttack && !pendingEffectChoice && !pendingBurstMine && !pendingBurst
    && !isOpeningPending({ pendingFirstPlayer, pendingMulligan })
    && (winner === null || winner === undefined);
}

// 直式小螢幕提示旋轉橫式（官方教學 App 為橫式大卡圖）；桌機大螢幕不提示。
export function shouldShowRotateHint({ width, height, dismissed = false } = {}) {
  if (dismissed) return false;
  if (!width || !height) return false;
  return height > width && width <= 820;
}

// 批次29/30：效果選擇種類（引擎契約 pendingEffectChoice.kind）。
// 舊狀態/舊引擎沒有 kind 時一律視為既有 'target'，面板與提示不變。
// search 另有 phase（destination/pick/order）與 destination 去向。
export const EFFECT_CHOICE_KINDS = ['target', 'search', 'optional', 'chooseEffect', 'opponentDiscard', 'triggerOrder'];
export const SEARCH_DESTINATIONS = ['hand', 'summon', 'deploy', 'trash', 'top', 'bottom', 'summonOrDeploy', 'topOrBottom'];
export const SEARCH_DESTINATION_LABELS = {
  hand: '加入手牌', summon: '召喚上場', deploy: '配置上場', trash: '破棄',
  top: '放回牌庫頂', bottom: '放回牌庫底', summonOrDeploy: '召喚/配置上場',
  topOrBottom: '放回牌庫頂或底',
};
export function effectChoiceKind(pending) {
  return EFFECT_CHOICE_KINDS.includes(pending?.kind) ? pending.kind : 'target';
}

// Flash-only 魔法：只有 [フラッシュ] 標記、沒有 [メイン] 標記的魔法卡。
// 官方規則（批次29 查證，結論：主要步驟可用，UI 不停用）：
// 官方ルールマニュアル［エターナル］「メインステップには、マジックカードの
// 効果のうち、『メイン』か『フラッシュ』いずれかの効果を発揮させることが
// できます」https://www.battlespirits.com/rule/official-rule-manual-eternal/page06.html
// 官方スタンダード総合ルール 9-1-7-1-2：[フラッシュ] 宣言型効果はメイン
// ステップで発揮の宣言をしたときにも発揮できる。
// https://www.battlespirits.com/pdf/comprehensive-rules-standard.pdf
export function isFlashOnlyMagic(card) {
  if (card?.type !== 'magic') return false;
  const text = card.text || '';
  const hasFlash = /\[フラッシュ\]/.test(text) || /フラッシュ/.test(text);
  const hasMain = /\[メイン\]/.test(text);
  return hasFlash && !hasMain;
}

export function playVerb(card) {
  if (!card) return '打出';
  if (card.type === 'magic') return '使用魔法';
  if (card.type === 'nexus') return '配置據點';
  if (card.type === 'brave') return '召喚 Brave';
  return '召喚';
}

// 手牌狀態：playable / 原因。ctx: { isMyTurnMain, isFlashPriority, reserve, costTotal }
// 批次29 官方查證：Flash-only 魔法在自己主要步驟也可使用（依據見
// isFlashOnlyMagic 註解），所以 isMyTurnMain 時不因只有 Flash 效果而停用；
// Flash 時機則只能用帶 Flash 效果的魔法（Main 效果不可在 Flash 時機用）。
export function handCardStatus(card, { isMyTurnMain, isFlashPriority, reserve, costTotal }) {
  const flashMagic = card?.type === 'magic' && /フラッシュ/.test(card.text || '');
  if (!isMyTurnMain && !(isFlashPriority && flashMagic)) {
    return { playable: false, reason: isFlashPriority ? '現在只能用 Flash 魔法' : '還沒輪到你出牌', verb: playVerb(card) };
  }
  if (costTotal > reserve) {
    return { playable: false, reason: `核心不夠（需 ${costTotal}、可用 ${reserve}）`, verb: playVerb(card) };
  }
  return { playable: true, reason: '', verb: playVerb(card) };
}

export function nextStepLabel({ step, format, turnNumber, isMyTurn }) {
  if (!isMyTurn) return '等對手行動…';
  switch (step) {
    case 'main':
      return (turnNumber === 1) ? '結束回合 ▶' : '打完了，前往攻擊步驟 ▶';
    case 'attack':
      return format === 'eternal' ? '不攻擊了，結束回合 ▶' : '不攻擊了，前往第二主要步驟 ▶';
    case 'main2': return '結束回合 ▶';
    case 'end': return '結束回合，交給對手 ▶';
    default: return '下一步 ▶';
  }
}

export const STEP_PLAIN_LABELS = {
  start: '回合開始', core: '補核心', draw: '抽牌', refresh: '回復',
  main: '出牌階段', attack: '攻擊階段', main2: '出牌階段（第二）', end: '回合結束',
};

// 固定大字行動提示。ctx 同 stepHint 再加 playableHandCount/attackerCount/blockerCount。
export function actionPrompt(ctx) {
  if (!ctx) return null;
  if (ctx.winner !== null && ctx.winner !== undefined) {
    if (ctx.winner === 'draw') return '🤝 平手！雙方同時達成勝利條件';
    return ctx.winner === ctx.viewer ? '🏆 你贏了！' : '對局結束，對手獲勝';
  }
  if (ctx.pendingEffectChoiceMine) {
    // 批次29：依 kind 給對應指示（search 選卡/optional 確認/chooseEffect 選項）。
    switch (effectChoiceKind(ctx.pendingEffectChoice)) {
      case 'search': {
        const pending = ctx.pendingEffectChoice;
        if (pending.phase === 'destination') return '👉 先選開啟卡片的去向（加入手牌或上場）';
        if (pending.phase === 'order') {
          return pending.destination === 'top'
            ? '👉 依序點選放回牌庫頂的順序：先點的放最上面（最先抽到），可跳過維持原序'
            : pending.destination === 'topOrBottom'
              ? '👉 依序點選每張卡放牌庫頂或底：先點的排在較外側，可跳過維持原序'
              : '👉 依序點選放回牌庫底的順序：先點的排在上面（較先抽到），最後點的在最底，可跳過維持原序';
        }
        const destLabel = SEARCH_DESTINATION_LABELS[pending.destination];
        return destLabel
          ? `👉 從開啟的卡片中點選要${destLabel}的卡，完成效果`
          : '👉 從開啟的卡片中點選要拿的卡，完成效果';
      }
      case 'opponentDiscard': return '👉 對手效果：點選你要棄掉的手牌';
      case 'optional': return '👉 要發動這個效果嗎？按「發動」或「不發動」';
      case 'chooseEffect': return '👉 點一個選項，完成效果';
      case 'triggerOrder': return '👉 同時誘發：點選下一個先結算的效果';
      default: return '👉 點一個目標，完成效果';
    }
  }
  if (ctx.pendingEffectChoice) return '⏳ 等對手完成效果選擇…';
  if (ctx.pendingBurstMine) return '💥 爆發可以發動：按「發動爆發」或「先不用」';
  if (ctx.isBlockDecision) {
    return ctx.blockerCount > 0
      ? '🛡️ 對手攻擊你！點場上發光的精靈攔截，或按「不攔截」承受傷害'
      : '🛡️ 對手攻擊你！你沒有能攔截的精靈，按「不攔截」承受傷害';
  }
  if (ctx.flashPhase === 'preBlock' || ctx.flashPhase === 'postBlock') {
    return ctx.isFlashPriority
      ? '⚡ 現在可以用 Flash 魔法改變戰局；不用就按「不用 Flash，繼續」'
      : '⏳ 等對手決定要不要用 Flash…';
  }
  if (ctx.pendingAttack) return '⚔️ 攻擊進行中…';
  if (!ctx.isMyTurn) return '⏳ 對手回合，等他行動（他攻擊時會問你要不要攔截）';
  switch (ctx.step) {
    case 'start': case 'core': case 'draw': case 'refresh':
      return '⏩ 自動進行中…（補核心、抽牌、回復）';
    case 'main': case 'main2': {
      const atk = ctx.step === 'main' && ctx.turnNumber !== 1 ? '，或按下方按鈕去攻擊' : '';
      if (ctx.playableHandCount > 0) return `👉 你的回合：點發光的手牌${ctx.step === 'main' ? '召喚精靈' : '出牌'}${atk}`;
      return `👉 你的回合：手牌現在都打不起${atk || '，按下方按鈕結束回合'}`;
    }
    case 'attack':
      return ctx.attackerCount > 0
        ? '⚔️ 點場上發光的精靈攻擊對手；不想打就按下方按鈕'
        : '⚔️ 沒有能攻擊的精靈，按下方按鈕繼續';
    case 'end': return '👉 按下方按鈕，把回合交給對手';
    default: return null;
  }
}

// 攻擊結算說明：從 recentLog 抓最近的破壞/生命變化。
// entries: log 陣列；nameOf(cardId)->name；viewer 視角。
export function combatSummary(entries, nameOf, viewer) {
  if (!Array.isArray(entries) || !entries.length) return null;
  // 批次51：nameOf 查不到會拋錯（getCard），結算摘要不能弄崩盤面。
  const safeName = (id) => {
    try { return (typeof nameOf === 'function' && nameOf(id)) || id || '卡片'; }
    catch { return id || '卡片'; }
  };
  const parts = [];
  for (const e of entries.slice(-6)) {
    if (!e || typeof e !== 'object') continue;
    if (e.type === 'destroy') parts.push(`💥 ${safeName(e.cardId)} 被破壞`);
    if (e.type === 'vanish') parts.push(`💨 ${safeName(e.cardId)} 消滅（核心不足）`);
    if (e.type === 'combat-result' && e.lifeLost > 0) {
      const who = e.defenderIdx === viewer ? '你' : '對手';
      parts.push(`❤️ 沒攔住，${who}生命 -${e.lifeLost}`);
    }
    if (e.type === 'combat-result' && e.blocked && !(e.destroyed || []).length) {
      parts.push('🛡️ 攔截成功，雙方都活著');
    }
  }
  // 批次125：同一事件在 log 重複出現時摘要不要同一句講兩次
  // （12-31 22:00 v126 實測 toast 內重複「攻擊命中」句）。
  const uniq = [...new Set(parts)];
  return uniq.length ? uniq.join('　') : null;
}

export function lifeDots(life, max = 5) {
  const n = Math.max(0, Math.min(max, life || 0));
  return '●'.repeat(n) + '○'.repeat(Math.max(0, max - n));
}

// 教學任務（原創文案）：在教學對局中依實際狀態依序觸發，一次講一個概念。
// trigger(ctx) 判斷現在是否適合講；ctx 同 actionPrompt 再加 myLife/oppLife/myFieldCount。
export const TUTORIAL_MISSIONS = [
  { id: 'goal', title: '任務 1：先認識目標',
    text: '把對手左邊的 5 點生命打到 0 就贏了。你的生命在下方牌墊左邊，紅色圓點就是剩餘生命。',
    trigger: () => true },
  { id: 'cores', title: '任務 2：核心就是錢',
    text: '「可用核心」是你的錢，出牌從這裡付。每回合開始會自動補 1 點、抽 1 張、讓疲勞的精靈回復，你不用自己按。',
    trigger: (c) => c.isMyTurn && ['main', 'main2'].includes(c.step) },
  { id: 'summon', title: '任務 3：召喚第一隻精靈',
    text: '點發光的手牌按「召喚」。費用之外還要把核心放到精靈身上（最低能量），所以實付會比卡面費用多一點；卡上已寫好實付數字。',
    trigger: (c) => c.isMyTurn && c.step === 'main' && c.myFieldCount === 0 && c.playableHandCount > 0 },
  { id: 'alleviation', title: '任務 4：同色折抵',
    text: '場上有同色精靈時，之後的同色卡會變便宜（折抵）。先出便宜的、再出貴的，就是這個遊戲的省錢訣竅。',
    trigger: (c) => c.isMyTurn && ['main', 'main2'].includes(c.step) && c.myFieldCount >= 1 },
  { id: 'attack', title: '任務 5：攻擊！',
    text: '攻擊階段點發光的精靈就能攻擊，召喚當回合也能打。攻擊後精靈會疲勞（橫置），下回合才回復。',
    trigger: (c) => c.isMyTurn && c.step === 'attack' && c.attackerCount > 0 },
  { id: 'block', title: '任務 6：攔截或承受',
    text: '對手攻擊時，點你的精靈攔截：雙方比 BP，輸的被破壞。不攔截就依攻擊者符號扣生命（通常 1 點），生命核心會變成你的可用核心。',
    trigger: (c) => !!c.isBlockDecision },
  { id: 'flash', title: '任務 7：Flash 時機',
    text: '攻擊結算前有 Flash 時機，可以打 Flash 魔法翻盤。沒事就按「不用 Flash，繼續」，不會卡住。',
    trigger: (c) => !!c.isFlashPriority },
  { id: 'life', title: '任務 8：生命被打掉之後',
    text: '生命被打掉的核心會回到可用區，所以落後時反而有更多核心反擊。守住最後 1 點，找機會打回去！',
    trigger: (c) => (c.myLife ?? 5) < 5 || (c.oppLife ?? 5) < 5 },
];

// 回傳下一個該講的任務（依序、未講過、trigger 成立），沒有回 null。
export function nextMission(ctx, seenIds = []) {
  const seen = new Set(seenIds);
  for (const m of TUTORIAL_MISSIONS) {
    if (seen.has(m.id)) continue;
    // 依序教學：前面的任務還沒講完就不跳後面的（trigger 未成立就等）
    return m.trigger(ctx) ? m : null;
  }
  return null;
}

// 對戰主要按鈕可用性（批次25 防呆總檢）：本機/線上共用同一判定，
// 避免兩邊 viewFlags 各寫一份日後漂移。canAdvance＝結束回合/推進按鈕
// 可按：我的回合、無待結算攻擊、無待選效果、未結束、非觀戰。
// isBlockViewer：呼叫端判定「攔截決定權是否在 viewer」（本機看
// controllingIndex、線上看 viewer!==activePlayerIndex）。
export function boardViewFlags({ viewer, activePlayerIndex, step, pendingAttack = null,
  pendingEffectChoice = null, pendingBurstHint = null, winner = null, spectator = false, isBlockViewer = false } = {}) {
  // 批次128：對局結束後不再算「我的步驟」——舊版只擋 canAdvance，
  // 結算畫面仍生成「對手無人可攔截」pill、核心晶片與可攻擊框殘留。
  const mine = !spectator && viewer === activePlayerIndex
    && (winner === null || winner === undefined);
  // 批次28：爆發窗口未處理時不算 free（推進/出牌等先擋下，等發動或放棄）。
  const free = !pendingAttack && !pendingEffectChoice && !pendingBurstHint;
  return {
    isMyTurnMain: mine && ['main', 'main2'].includes(step) && free,
    isMyCoreStep: mine && step === 'core' && free,
    // 批次27：核心自由移動＝自己的主要步驟（官方規則），不再只綁 core 步驟。
    canMoveCore: mine && ['main', 'main2'].includes(step) && free,
    isMyAttackStep: mine && step === 'attack' && free,
    isBlockDecision: !spectator && (winner === null || winner === undefined) && !!pendingAttack && pendingAttack.flashPhase === 'block'
      && !pendingEffectChoice && !!isBlockViewer,
    isFlashPriority: !spectator && (winner === null || winner === undefined) && !!pendingAttack
      && ['preBlock', 'postBlock'].includes(pendingAttack.flashPhase)
      && pendingAttack.flashPriority === viewer && !pendingEffectChoice,
    canAdvance: mine && free && (winner === null || winner === undefined),
  };
}

// 對手思考中指示：輪到對手行動、且不需要我做決定時顯示。
// 我要做決定（攔截/Flash 優先權/效果選目標/爆發）時不顯示，避免跟
// 「輪到你」的提示打架；對局結束也不顯示。
// state: getState 快照形狀 { winner, activePlayerIndex, pendingAttack,
//   pendingEffectChoice, pendingBurstHint }
export function opponentThinking(state, viewer) {
  if (!state || (state.winner !== null && state.winner !== undefined)) return false;
  // 批次50：開局猜拳/選先後攻/換牌期間不顯示「對手思考中」
  // （重抽畫面背景跳思考指示會誤導玩家以為 AI 已開始行動）。
  if (state.pendingFirstPlayer || state.pendingMulligan) return false;
  if (viewer !== 0 && viewer !== 1) return false;
  if (state.pendingEffectChoice) return state.pendingEffectChoice.playerIdx !== viewer;
  if (state.pendingBurstHint && state.pendingBurstHint.ownerIdx === viewer) return false;
  const pa = state.pendingAttack;
  if (pa) {
    if (pa.flashPhase === 'preBlock' || pa.flashPhase === 'postBlock') {
      return pa.flashPriority !== viewer; // 等對手決定 Flash
    }
    // 攔截決定：防守方是我 → 輪到我；防守方是對手 → 對手思考中
    return state.activePlayerIndex === viewer;
  }
  return state.activePlayerIndex !== viewer;
}

// 批次27：核心自由移動預覽（純邏輯）。官方規則：主要步驟可自由在儲備與
// 場上卡之間搬核心升降 Lv；低於維持最低 Lv 所需核心數時卡會消滅。
export function minCoresForCard(card) {
  if (!Array.isArray(card?.bpLevels) || !card.bpLevels.length) return 0;
  if (card.type === 'ultimate') {
    return (card.bpLevels.find((l) => l.lv === 3) || card.bpLevels[card.bpLevels.length - 1]).cores;
  }
  if (card.type === 'nexus') return 0; // 據點 0 核心仍是 Lv1
  return card.bpLevels[0].cores;
}
export function levelForCores(card, cores) {
  if (!Array.isArray(card?.bpLevels) || !card.bpLevels.length) return 1;
  let lv = card.type === 'nexus' ? 1 : 0;
  for (const l of card.bpLevels) if (cores >= l.cores) lv = Math.max(lv, l.lv);
  return lv;
}
export function bpForCores(card, cores) {
  if (!Array.isArray(card?.bpLevels) || !card.bpLevels.length) return card?.bp ?? null;
  let bp = card.bp ?? null;
  for (const l of card.bpLevels) if (cores >= l.cores && l.bp !== null) bp = l.bp;
  return bp;
}
export function coreMovePreview(card, cores, delta, { soulCore = false } = {}) {
  const next = cores + delta;
  const min = minCoresForCard(card);
  let level = levelForCores(card, Math.max(0, next));
  let bp = bpForCores(card, Math.max(0, next));
  // 批次68：[Lv2]《真界放》魂核心在卡上即 Lv2（引擎 effectiveBp 同規則），
  // 預覽提示原本只看核心數，BP 比卡面少算一階（提示3000 vs 卡面5000）。
  // 批次118：減核把最後一顆（魂核心）移走時魂核心離場、真界放
  // 失效，預覽不能再算 Lv2（曾標「變 Lv2」與實際消滅矛盾）。
  const soulCoreAfter = soulCore && next >= 1;
  const shinKaihou = soulCoreAfter
    && /[\[［]Lv2[\]］]\s*《真界放》/.test(`${card?.text || ''} ${card?.textZh || ''}`); // 批次116 全形中文相容
  if (shinKaihou) {
    level = Math.max(level, 2);
    const lv2 = (card.bpLevels || []).find((l) => l.lv === 2);
    if (lv2?.bp != null) bp = Math.max(bp ?? 0, lv2.bp);
  }
  return { cores: next, minCores: min, level, bp, willVanish: next < min,
    soulCoreAfter, shinKaihou };
}
// 魂核心狀態文字：location 'reserve'|'trash'|'life'|'exile'|holder uid。
export function soulCoreStatusLabel(location, holderName = null) {
  if (location === 'reserve' || !location) return '魂核心在儲備區';
  if (location === 'trash') return '魂核心在付掉區（回復步驟回儲備）';
  if (location === 'life') return '魂核心在生命區';
  if (location === 'exile') return '魂核心已被除外';
  return holderName ? `魂核心在「${holderName}」上` : '魂核心在場上卡片上';
}
