// 批次69：實測摩擦修復（核心展開收合／開局背景／決定按鈕文案／
// log 方別與回合計數說明）。純函式，無 DOM；UI 由 playUI/battlefield 接線。

const idx = (v) => (v === 0 || v === 1 ? v : null);
const str = (v) => (typeof v === 'string' ? v : '');

/**
 * 核心展開面板的收合鍵：回合、行動方、步驟、攻擊/Flash 階段任一
 * 改變就換鍵，呼叫端據此清空展開狀態。批次58 只看回合＋行動方，
 * 主要→攻擊→第二主要步驟同回合展開面板會留著蓋鄰卡（實測 v68）。
 * stateLike 可為引擎 game（turnCounter/currentStep）或線上 state
 * （turnNumber/step）；未知輸入回固定鍵不拋錯。
 */
export function coreExpandKey(stateLike) {
  const s = stateLike && typeof stateLike === 'object' ? stateLike : {};
  const turn = Number.isFinite(Number(s.turnCounter ?? s.turnNumber))
    ? Number(s.turnCounter ?? s.turnNumber) : 0;
  const active = idx(s.activePlayerIndex) ?? -1;
  const step = str(s.currentStep || s.step) || '-';
  const atk = s.pendingAttack && typeof s.pendingAttack === 'object'
    ? `atk:${str(s.pendingAttack.flashPhase) || 'block'}:${str(s.pendingAttack.attackerUid)}`
    : '-';
  const opening = s.pendingFirstPlayer ? 'rps' : s.pendingMulligan ? 'mulligan' : '-';
  return `${turn}:${active}:${step}:${atk}:${opening}`;
}

/**
 * 開局背景盤面旗標：猜拳/選先後攻時引擎尚未 setup，生命與儲備
 * 都是 0，背景顯示「生命 0」像已輸；換牌時生命已是 5 但下一步
 * 按鈕仍在，易誤以為可略過開局。opening 期間隱藏下一步按鈕，
 * preSetup 期間生命/儲備顯示「—」並標示開局準備中。
 */
export function openingBoardFlags(state) {
  const s = state && typeof state === 'object' ? state : {};
  const preSetup = !!s.pendingFirstPlayer;
  const mulligan = !!s.pendingMulligan;
  return {
    opening: preSetup || mulligan,
    preSetup,
    mulligan,
    hideNextStep: preSetup || mulligan,
    chipLabel: preSetup ? '開局・決定先後攻' : mulligan ? '開局・重抽決定中' : '',
    zoneNote: preSetup ? '開局準備中' : '',
  };
}

/** 開局 preSetup 時數值區顯示「—」，不顯示誤導的 0。 */
export function openingZoneValue(value, flags) {
  if (flags && flags.preSetup) return '—';
  const n = Number(value);
  return Number.isFinite(n) ? String(n) : '0';
}

/**
 * 右下主按鈕文案：不是自己回合但輪到自己做決定（Flash/攔截/
 * 效果選擇/爆發）時，不再寫「等對手行動…」與中央提示矛盾，
 * 改「👉 輪到你決定」。回 null 表示沿用 nextStepLabel。
 */
export function decisionButtonLabel(opts = {}) {
  const o = opts && typeof opts === 'object' ? opts : {};
  if (o.spectator) return null;
  if (o.opening) return '開局決定中…';
  if (o.isFlashPriority) return '👉 輪到你決定（Flash）';
  if (o.isBlockDecision) return '👉 輪到你決定（攔截）';
  if (o.pendingEffectMine) return '👉 輪到你決定（效果選擇）';
  if (o.pendingBurstMine) return '👉 輪到你決定（爆發）';
  if (o.isMyTurn && o.pendingAttack && !o.isFlashPriority && !o.isBlockDecision) {
    return '等對手決定…';
  }
  return null;
}

/**
 * log 方別標籤：viewer 已知時把 P1/P2 換成你/對手；觀戰或未知
 * viewer 維持 P1/P2。player 非 0/1 回空字串。
 */
export function logSideLabel(player, viewer) {
  const p = idx(player);
  if (p === null) return '';
  const v = idx(viewer);
  if (v === null) return `P${p + 1}`;
  return p === v ? '你' : '對手';
}

/** 卡名方別前綴：「你的」/「對手的」，viewer 未知回空字串。 */
export function logCardSidePrefix(player, viewer) {
  const p = idx(player); const v = idx(viewer);
  if (p === null || v === null) return '';
  return p === v ? '你的' : '對手的';
}

/** 回合計數說明：回合數是雙方合計的全局計數，不是自己第幾回合。 */
export function turnCountGuide(turnNumber) {
  const n = Number(turnNumber);
  const cur = Number.isFinite(n) && n > 0 ? `目前第 ${Math.floor(n)} 回合；` : '';
  return `ℹ️ ${cur}回合數是雙方合計（先攻第 1 回合、後攻第 2 回合，依此類推），不是你自己的第幾回合。`;
}
