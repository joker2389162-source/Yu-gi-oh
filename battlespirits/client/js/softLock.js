// 批次45 防卡死總檢：soft-lock 防禦純函式（無 DOM 相依，可單測）。
// 背景：實測連續出現「玩家無路可走」的卡死（覆蓋層擋點擊、AI 演出
// 例外卡死、開局流程被跳過）。本模組把三件事收斂成單一來源：
// 1) 開局路徑：每種入口是完整開局（猜拳＋換牌）還是固定情境跳過，
//    跳過時必須明示，玩家不會以為流程壞掉。
// 2) pending 狀態盤點：目前在等什麼、逃生門是什麼。
// 3) 卡住判定＋錯誤邊界：render 例外不白屏、等待過久給逃生提示。

// 開局路徑表：full=猜拳選先後攻＋官方重抽；fixed=固定情境跳過並明示。
export const OPENING_PATHS = [
  { id: 'quick-pve', label: '快速對電腦', mode: 'full' },
  { id: 'preset-pve', label: '選預組對電腦', mode: 'full' },
  { id: 'hotseat', label: '雙人同機', mode: 'full' },
  { id: 'online', label: '連線對戰', mode: 'full' },
  { id: 'tournament', label: '錦標賽', mode: 'full' },
  { id: 'weekly', label: '限時活動', mode: 'full' },
  { id: 'tutorial', label: '教學對局', mode: 'fixed' },
  { id: 'story', label: '故事模式', mode: 'fixed' },
  { id: 'daily', label: '每日挑戰', mode: 'fixed' },
  { id: 'chapter2', label: '進階教學第二章', mode: 'fixed' },
  { id: 'coop', label: '雙人合作', mode: 'fixed' },
];

// 由 startLocalMatch 參數判定開局模式（單一來源，取代散落的條件式）。
export function openingModeFor({ recordMode = null, story = null, daily = null,
  chapter2 = false, coop = null } = {}) {
  const fixed = recordMode === 'tutorial' || !!story || !!daily || !!chapter2 || !!coop;
  return fixed
    ? { mode: 'fixed', fullOpening: false,
        notice: '固定情境開局：跳過猜拳與換牌，由你先攻（教學/故事/每日挑戰專用）。' }
    : { mode: 'full', fullOpening: true, notice: null };
}

// 目前 pending/等待狀態盤點。每項含玩家看得懂的說明與逃生門。
// gameLike 可為引擎 Game 或伺服器 state（欄位同名）。
export function pendingStates(g = {}) {
  const out = [];
  if (g.winner !== null && g.winner !== undefined) {
    out.push({ id: 'ended', label: '對局已結束', escape: '再來一場或回對戰選單' });
    return out;
  }
  if (g.pendingFirstPlayer) {
    out.push({ id: 'firstPlayer',
      label: g.pendingFirstPlayer.phase === 'choose' ? '等待猜拳勝者選擇先後攻' : '等待雙方猜拳',
      escape: '點選猜拳/先後攻按鈕；卡住可離開對局重開' });
  }
  if (g.pendingMulligan) {
    out.push({ id: 'mulligan', label: '等待換牌決定',
      escape: '點「保留手牌」或「重抽一次」；卡住可離開對局重開' });
  }
  if (g.pendingEffectChoice) {
    out.push({ id: 'effectChoice', label: '等待效果選擇',
      escape: '點選畫面上的候選目標；沒有候選時按選單「取消目前選擇」或離開對局' });
  }
  if (g.pendingAttack) {
    const phase = g.pendingAttack.flashPhase;
    out.push({ id: 'attack',
      label: phase === 'preBlock' || phase === 'postBlock'
        ? '等待 Flash 優先權決定' : '等待攔截決定',
      escape: '可用 Flash 或按「不用 Flash/不攔截」推進' });
  }
  if (g.pendingBurstHint) {
    out.push({ id: 'burst', label: '等待爆發發動決定',
      escape: '發動爆發或選擇不發動即可推進' });
  }
  return out;
}

// 盤面進度簽章：簽章不變＝沒有進展（供卡住判定）。
export function progressSignature(g = {}) {
  const pend = pendingStates(g).map((p) => p.id).join(',');
  // 批次49：開局待決的進展也要算進簽章——猜拳一方已出、平手重猜、
  // 換牌輪到下一位都是進展，否則卡住提示會誤報「45 秒無進展」。
  const fp = g.pendingFirstPlayer;
  const opening = fp
    ? `fp:${fp.phase}:${Object.keys(fp.choices || {}).length}:${fp.chooser ?? ''}:${fp.lastResult?.tie ? 'tie' : ''}`
    : g.pendingMulligan
      ? `mul:${g.pendingMulligan.index ?? ''}:${g.pendingMulligan.playerIdx ?? g.mulliganPlayerIdx ?? ''}`
      : '';
  return [g.turnCounter ?? g.turnNumber ?? 0, g.currentStep ?? g.step ?? '',
    g.activePlayerIndex ?? '', pend, opening, (g.log || g.recentLog || []).length,
    g.winner ?? ''].join('|');
}

// 等待真人決策過久（預設 45 秒）才提示逃生門，避免打擾正常思考。
export function isStuck({ now, lastProgressAt, waiting, thresholdMs = 45000 } = {}) {
  if (!waiting || !lastProgressAt) return false;
  return now - lastProgressAt >= thresholdMs;
}

// 錯誤邊界：render 例外不白屏，交給 onError 顯示可恢復提示。
export function renderSafely(fn, onError) {
  try {
    fn();
    return { ok: true, error: null };
  } catch (error) {
    try { onError?.(error); } catch { /* 錯誤提示本身失敗也不能再拋 */ }
    return { ok: false, error };
  }
}

// 批次46：線上對局卡住提示文案。線上等待可能是對手思考，逃生門
// 與本機不同（重連/離開，排位離開記敗），不能叫玩家取消選擇就好。
export function stuckContext(g = {}, { online = false, ranked = false } = {}) {
  const pend = pendingStates(g)[0] || null;
  if (!pend) return null;
  if (!online) return { label: pend.label, escape: pend.escape };
  return {
    label: pend.label,
    escape: `線上對局：若畫面沒更新，先按「重新整理畫面」；仍無反應可離開對局後用「回到上一場連線對局」重連${ranked ? '（排位場中途離開會記敗場，請先確認不是對手在思考）' : ''}。`,
  };
}

// 批次46：攻擊步驟階段導引（宣告→Flash→攔截→Flash→傷害結算）。
// 玩家實測常搞不清現在在哪個窗口、按了會發生什麼；純函式供 UI 渲染
// 進度 chips 與單測。flashPhase: preBlock/postBlock/null(攔截決定中)。
export function attackPhaseGuide(pendingAttack) {
  if (!pendingAttack) return null;
  const phase = pendingAttack.flashPhase;
  const steps = [
    { id: 'declare', label: '攻擊宣告' },
    { id: 'flashPre', label: 'Flash（攔截前）' },
    { id: 'block', label: '攔截決定' },
    { id: 'flashPost', label: 'Flash（攔截後）' },
    { id: 'damage', label: '傷害結算' },
  ];
  const currentId = phase === 'preBlock' ? 'flashPre'
    : phase === 'postBlock' ? 'flashPost' : 'block';
  const idx = steps.findIndex((s) => s.id === currentId);
  return {
    currentId,
    steps: steps.map((s, i) => ({ ...s, state: i < idx ? 'done' : i === idx ? 'current' : 'todo' })),
    hint: currentId === 'flashPre' ? '雙方依序可用 Flash，之後才決定攔截。'
      : currentId === 'block' ? '防守方決定攔截或承受生命傷害，之後還有一次 Flash。'
        : '最後的 Flash 窗口，雙方都放棄後結算傷害。',
  };
}

// 批次46：手牌費用預覽（輕減多少、實付多少、付完剩多少可用核心）。
export function costPreview({ cost = 0, costTotal = 0, reserve = 0, minCores = 0 } = {}) {
  const paidCost = Math.max(0, costTotal - minCores);
  const reduction = Math.max(0, cost - paidCost);
  const remaining = reserve - costTotal;
  return {
    reduction, remaining, affordable: remaining >= 0,
    text: `費用 ${cost}${reduction ? `（同色折抵 −${reduction}）` : ''}${minCores ? `＋上場放核 ${minCores}（留在精靈身上）` : ''}，合計需 ${costTotal}，儲備 ${reserve} → ${remaining >= 0 ? `剩 ${remaining}` : `還差 ${-remaining}（可從場上卡支付）`}`,
  };
}
