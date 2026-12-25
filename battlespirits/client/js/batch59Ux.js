// 批次59：面板遮擋量測稽核/手牌拖曳/每週任務通行證/賽季結算體驗（純函式可測）。

// ---- 1 面板遮擋真機量測替代稽核（重疊面積估算）----
// 以 CSS 幾何常數估算各面板在四版面遮住戰場的面積比例，
// 取代真機量測：面板寬/高上限取自 style.css 現行規則，
// 戰場區約為視窗扣除頂欄（~48px）與手牌區（~22dvh）。
export const PANEL_GEOMETRY = {
  // 召喚確認 hand-sheet：橫向左偏寬 min(420px,40vw)、直式置中 min(420px,92vw)，高上限橫向 58dvh/直式 40dvh（批次59 稽核修復）
  handSheet: { landscapeW: (w) => Math.min(420, w * 0.4), portraitW: (w) => Math.min(420, w * 0.92), maxH: (h, p) => h * (p ? 0.40 : 0.58) },
  // Flash/攔截對話框：寬 min(520px,62vw)，堆疊高上限 34dvh（直式 30dvh）
  flashDialog: { landscapeW: (w) => Math.min(520, w * 0.62), portraitW: (w) => Math.min(520, w * 0.86), maxH: (h, p) => h * (p ? 0.22 : 0.34) }, // 批次60 直式 86vw/22dvh
  // 核心展開列：寬 min(248px,72vw)，高約 96px（兩列按鈕）
  coreControls: { landscapeW: (w) => Math.min(248, w * 0.72), portraitW: (w) => Math.min(248, w * 0.72), maxH: () => 96 },
  // 結算面板：寬 min(520px,92vw)，高上限 72dvh（直式 62dvh）
  settlement: { landscapeW: (w) => Math.min(520, w * 0.92), portraitW: (w) => Math.min(520, w * 0.92), maxH: (h, p) => h * (p ? 0.62 : 0.72) },
};

export function panelOverlapAudit(viewports = [
  { name: '手機直式', width: 390, height: 844 },
  { name: '手機橫式', width: 844, height: 390 },
  { name: '電腦', width: 1440, height: 900 },
  { name: '電腦窄', width: 800, height: 1000 },
]) {
  return viewports.map((vp) => {
    const portrait = vp.height > vp.width;
    const fieldArea = vp.width * Math.max(1, vp.height - 48 - vp.height * 0.22);
    const panels = {};
    for (const [key, geo] of Object.entries(PANEL_GEOMETRY)) {
      const w = portrait ? geo.portraitW(vp.width) : geo.landscapeW(vp.width);
      const h = geo.maxH(vp.height, portrait);
      const ratio = Math.min(1, (w * h) / fieldArea);
      panels[key] = { width: Math.round(w), height: Math.round(h), overlapRatio: Number(ratio.toFixed(3)) };
    }
    // 判定：操作中面板（非結算）遮擋應 < 55% 戰場，結算可較大但 < 85%。
    const ok = panels.handSheet.overlapRatio < 0.55
      && panels.flashDialog.overlapRatio < 0.55
      && panels.coreControls.overlapRatio < 0.3
      && panels.settlement.overlapRatio < 0.85;
    return { name: vp.name, width: vp.width, height: vp.height, portrait, panels, ok };
  });
}

export function panelOverlapSummary(audit = panelOverlapAudit()) {
  const worst = audit.flatMap((vp) => Object.entries(vp.panels)
    .filter(([k]) => k !== 'settlement')
    .map(([k, p]) => ({ vp: vp.name, panel: k, ratio: p.overlapRatio })))
    .sort((a, b) => b.ratio - a.ratio)[0];
  return `🪟 面板遮擋稽核（估算）：操作面板最遮的是${worst.vp}的 ${worst.panel}，約遮戰場 ${Math.round(worst.ratio * 100)}%；面板皆半透明/可捲，結算面板較大屬預期。`;
}

// ---- 2 手牌拖曳體驗 ----
// 手勢分類：短按選取、長按看效果、往上拖＝出牌意圖（開操作面板）、
// 橫拖＝瀏覽手牌不選取、拖太遠放開取消。門檻與既有 450ms 長按一致。
export const DRAG_UP_PX = 56;
export const DRAG_SIDE_PX = 40;
export function classifyHandGesture({ dx = 0, dy = 0, durationMs = 0 } = {}) {
  if (durationMs >= 450 && Math.abs(dx) < DRAG_SIDE_PX && Math.abs(dy) < DRAG_UP_PX) return 'long-press';
  if (dy <= -DRAG_UP_PX && Math.abs(dy) >= Math.abs(dx)) return 'drag-up';
  if (Math.abs(dx) >= DRAG_SIDE_PX && Math.abs(dx) > Math.abs(dy)) return 'drag-side';
  if (durationMs < 450) return 'tap';
  return 'cancel';
}
// 拖曳中卡片跟手位移（夾限，避免飛出畫面）：回傳 transform 字串。
export function dragTransform(dx = 0, dy = 0) {
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  return `translate(${Math.round(clamp(dx, -80, 80))}px, ${Math.round(clamp(dy, -120, 24))}px) scale(1.06)`;
}
export function handDragHint() {
  return '🖐️ 手牌操作：點一下開操作面板、往上拖也是出牌、長按放大看效果。';
}

// ---- 3 每週任務/通行證體驗 ----
// 依進度給下一步：最接近完成的任務、離下一獎勵差幾分、剩餘天數提醒。
export function weeklyPassGuide(progress, _opts = {}) {
  const { daysLeft = null } = _opts || {}; // 批次63：第二參數 null 安全
  if (!progress || !Array.isArray(progress.tasks)) return '🗓️ 每週任務載入中…';
  const points = progress.points || 0;
  const max = progress.maxPoints || 100;
  if (points >= max) return `👑 本週通行證已全滿（${points}/${max} 分），獎勵全解鎖；下週一重置，歷史保留在下方。`;
  const open = progress.tasks.filter((t) => !t.done)
    .sort((a, b) => (a.remaining / a.target) - (b.remaining / b.target) || b.points - a.points);
  const next = open[0];
  const reward = progress.nextReward
    ? `離下一獎勵 ${progress.nextReward.badge}「${progress.nextReward.title}」還差 ${progress.nextReward.points - points} 分`
    : '獎勵軌已全解鎖';
  const urgency = daysLeft != null && daysLeft <= 2 ? `本週只剩 ${daysLeft} 天，` : '';
  return next
    ? `🗓️ ${urgency}本週 ${points}/${max} 分，${reward}；最接近完成的是${next.icon}「${next.title}」，還差 ${next.remaining} ${next.unit}（+${next.points} 分）。`
    : `🗓️ 本週 ${points}/${max} 分，${reward}。`;
}

// ---- 4 賽季結算體驗 ----
// 依賽季摘要給下一步：待確認結算優先、月底倒數、離下一段位獎勵差幾分。
export function seasonGuide(summary) {
  if (!summary || !summary.peakTier) return '🗓️ 賽季資料載入中…';
  if (summary.pending) {
    return '🎉 上月賽季已結算發放（見下方橫幅），按「知道了」確認；本月新賽季已開始累計最高段位。';
  }
  const days = summary.daysLeft;
  const countdown = days != null && days <= 3
    ? `本賽季剩 ${days} 天結算，月底前衝一段最划算；`
    : `本賽季剩 ${days} 天，`;
  const next = summary.nextReward
    ? `再 ${summary.nextReward.pointsToNext} 分達${summary.nextReward.tier.label}，結算獎勵升級為 ${summary.nextReward.badge}「${summary.nextReward.title}」。`
    : '已是最高獎勵段位，守住月底結算即可。';
  return `🗓️ ${countdown}目前最高 ${summary.peakTier.icon} ${summary.peakTier.label}（${summary.peakRating} 分）；${next}段位分不重置，只結算榮譽。`;
}
