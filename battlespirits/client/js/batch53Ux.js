// 批次53：核心展開列擁擠版面、首次點擊 render 換節點、結算摘要、AI 難度說明（純函式可測）。

// ---- 1 核心展開列多卡擁擠：場上卡越多，展開列越窄、讓位越高 ----
// 批次52 展開列下移卡外（bottom:-62px）解決蓋卡面，但多卡時 248px 寬
// 展開列會與左右鄰卡重疊、margin-bottom 64px 也推擠下一列。依場上張數分級：
// crowded(>=4) 寬 208px、dense(>=6) 寬 176px 且按鈕兩列緊湊，
// 讓位高度同步增加避免與手牌/下一列互蓋；同時只允許一張展開（playUI 保證）。
export function coreFieldLayout(fieldCount = 0) {
  const n = Math.max(0, Math.floor(Number(fieldCount) || 0));
  if (n >= 6) return { count: n, level: 'dense', className: 'field--dense', controlsWidthPx: 176, reserveBottomPx: 104 };
  if (n >= 4) return { count: n, level: 'crowded', className: 'field--crowded', controlsWidthPx: 208, reserveBottomPx: 88 };
  return { count: n, level: 'roomy', className: '', controlsWidthPx: 248, reserveBottomPx: 64 };
}

// ---- 2 首次點擊根因：pointerdown→click 之間 renderBoard 以 innerHTML
// 整批換節點（AI 演出拍/看門狗/卡住提示/自動步驟都可能在此時重繪），
// 原節點被移除，瀏覽器不派發 click，玩家感覺「第一次點沒反應」。
// 修法：指標按下期間延後非強制 render，pointerup 後（click 已派發）補繪；
// 按住超過上限（長按看效果）則放行，避免畫面凍結。
export const POINTER_RENDER_DEFER_MAX_MS = 900;
export function shouldDeferRender({ pointerDownAt = null, now = Date.now(), force = false } = {}) {
  if (force || pointerDownAt == null) return false;
  const held = now - pointerDownAt;
  return held >= 0 && held < POINTER_RENDER_DEFER_MAX_MS;
}

// ---- 3 結算摘要：勝/敗/平手一句話＋下一步建議（玩家語言）----
export function gameOverSummary({ winner = null, viewer = 0, spectator = false, winnerReason = null,
  life = [null, null], turnNumber = null, playerNames = null } = {}) {
  if (winner === null || winner === undefined) return null;
  const draw = winner === 'draw';
  const iWon = !draw && !spectator && winner === viewer;
  const title = draw ? '🤝 平手！勢均力敵'
    : spectator || playerNames ? `🏆 ${playerNames?.[winner] || `玩家${winner + 1}`} 獲勝！`
      : iWon ? '🏆 你贏了！' : '💪 這局惜敗，再接再厲';
  const parts = [];
  if (winnerReason) parts.push(`勝負原因：${winnerReason}`);
  if (life[0] != null && life[1] != null) parts.push(`雙方生命 ${life[0]} : ${life[1]}`);
  if (turnNumber != null) parts.push(`第 ${turnNumber} 回合結束`);
  const nextHint = draw ? '按「再來一場」分高下，或換預組再戰。'
    : iWon ? '按「再來一場」乘勝追擊，或換預組挑戰不同打法。'
      : '按「再來一場」重試本局，或換一副預組調整打法。';
  return { title, detail: parts.join('・'), nextHint, iWon, draw };
}

// ---- 4 AI 難度體驗說明：明示放水程度與建議玩家（平衡複查後文案）----
export const AI_DIFFICULTY_GUIDE = {
  easy: '放水：隨機出牌、少用 Flash、攔截不精準——第一次玩或練新預組選這個。',
  normal: '正常強度：會正常出牌、攻擊與攔截——熟悉規則後的主力難度。',
  hard: '全力：規劃折抵、保留 Flash 核心、計算交換與致命——想挑戰再選。',
};
export function aiDifficultyGuide(level) {
  return AI_DIFFICULTY_GUIDE[level] || AI_DIFFICULTY_GUIDE.normal;
}
