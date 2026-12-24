// 雙人同機對戰 pass-and-play（批次21）：兩位真人共用一台裝置輪流操作。
//
// 既有 hotseat 模式雙方資訊全開（手牌直接換邊顯示），旁邊的人看得到
// 對方手牌。本模組把「現在輪到誰做決定」抽成純函式，playUI 據此在
// 決策權換人時先顯示全屏交接遮罩（不渲染盤面＝手牌完全遮住），
// 拿到裝置的人按確認後才顯示他的盤面與手牌。
//
// 決策權判定（由急到緩）：
// 1. 效果選擇 pendingEffectChoice：選目標的人
// 2. 爆發決策 pendingBurstHint：爆發持有者（發動/先不用）
// 3. Flash 窗口 pendingAttack preBlock/postBlock：flashPriority 持有者
// 4. 攔截決策 pendingAttack block：防守方（非回合玩家）
// 5. 其他：回合玩家 activePlayerIndex（主要/攻擊等步驟）
// 對局結束（winner 非 null）回 null：不再交接，直接顯示結果盤面。

export const PASS_PLAY_DEFAULT_NAMES = ['玩家1', '玩家2'];

/** 清理玩家名字：去空白、限 12 字，空值用預設名。 */
export function sanitizePassPlayNames(names) {
  return [0, 1].map((i) => {
    const raw = Array.isArray(names) ? names[i] : null;
    const clean = typeof raw === 'string'
      ? raw.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 12)
      : '';
    return clean || PASS_PLAY_DEFAULT_NAMES[i];
  });
}

/**
 * 現在必須由誰操作（0/1），對局結束回 null。
 * gameLike 可為引擎 Game 或 getState() 快照（欄位同名）。
 */
export function decisionOwner(gameLike) {
  const g = gameLike || {};
  if (g.winner !== null && g.winner !== undefined) return null;
  if (g.pendingMulligan && (g.pendingMulligan.playerIdx === 0 || g.pendingMulligan.playerIdx === 1)) {
    return g.pendingMulligan.playerIdx; // 批次36 開局重抽決策者
  }
  if (g.pendingEffectChoice && (g.pendingEffectChoice.playerIdx === 0 || g.pendingEffectChoice.playerIdx === 1)) {
    return g.pendingEffectChoice.playerIdx;
  }
  if (g.pendingBurstHint && (g.pendingBurstHint.ownerIdx === 0 || g.pendingBurstHint.ownerIdx === 1)) {
    return g.pendingBurstHint.ownerIdx;
  }
  const active = g.activePlayerIndex === 1 ? 1 : 0;
  if (g.pendingAttack) {
    const phase = g.pendingAttack.flashPhase;
    if ((phase === 'preBlock' || phase === 'postBlock')
      && (g.pendingAttack.flashPriority === 0 || g.pendingAttack.flashPriority === 1)) {
      return g.pendingAttack.flashPriority;
    }
    // block（攔截決策）或未知階段：防守方決定
    return active === 0 ? 1 : 0;
  }
  return active;
}

/** 交接原因（遮罩文案用）：為什麼現在換這個人操作。 */
export function handoffReason(gameLike, owner) {
  const g = gameLike || {};
  if (owner === null || owner === undefined) return 'game-over';
  if (g.pendingEffectChoice && g.pendingEffectChoice.playerIdx === owner) return 'effect-choice';
  if (g.pendingBurstHint && g.pendingBurstHint.ownerIdx === owner) return 'burst';
  if (g.pendingAttack) {
    const phase = g.pendingAttack.flashPhase;
    if ((phase === 'preBlock' || phase === 'postBlock') && g.pendingAttack.flashPriority === owner) {
      return 'flash';
    }
    return 'block';
  }
  return 'turn';
}

export const HANDOFF_REASON_LABELS = {
  turn: '輪到你的回合',
  flash: 'Flash 決策：要不要發動手牌效果？',
  block: '攔截決策：要不要用精靈攔截攻擊？',
  burst: '爆發決策：要不要發動爆發？',
  'effect-choice': '效果選擇：請選擇效果目標',
  'game-over': '對局結束',
};

/**
 * 交接狀態機（純函式，playUI 保存 holder 並在每次 render 前判定）：
 * - holder：目前已確認拿到裝置的人（null = 尚未有人確認/已手動遮手牌）
 * - owner：decisionOwner(game)
 * 需要交接遮罩 ⇔ owner 非 null 且 holder !== owner。
 * 回 { owner, reason, needsHandoff }。
 */
export function handoffState(gameLike, holder) {
  const owner = decisionOwner(gameLike);
  return {
    owner,
    reason: handoffReason(gameLike, owner),
    needsHandoff: owner !== null && holder !== owner,
  };
}
