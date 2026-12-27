// 批次54：擁擠場面實際卡寬量測分級、教學/故事走查輔助（純函式可測）。

// ---- 1 擁擠場面實際量測 ----
// 批次53 只依場上張數分級（4張208px/6張176px），未量測實際卡寬：
// 同樣 6 張，手機直式卡寬約 66px、電腦橫式約 128px，展開列重疊程度
// 完全不同。本批依 CSS 實際規則量測：
//   場地寬 = 視窗寬 − bf-field 左右邊距（直式 8+8、橫式小高 112*2、
//            一般 132*2、桌面大螢幕 170*2）
//   卡寬   = 直式 clamp(52,17vw,84)；橫式 clamp(58,20dvh,128)
//   欄寬   = 場地內寬（扣 padding 6%*2）均分給 count 張（含 gap 8）
// 展開列寬上限 = min(248, max(欄寬*2, 132))：最多跨兩欄、不窄於
// 可操作下限 132px（按鈕兩列緊湊仍可點），且不超視窗 72vw。
// 分級改看「欄寬/卡寬」比：欄寬 >= 卡寬 roomy；>=0.72 crowded；其餘 dense。
export function measuredCoreLayout({ count = 0, viewportW = 390, viewportH = 844 } = {}) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  const w = Math.max(240, Number(viewportW) || 390);
  const h = Math.max(240, Number(viewportH) || 844);
  const portrait = h >= w;
  const fieldInset = portrait ? 16
    : (w >= 1100 && h >= 700) ? 340
    : h <= 450 ? 224 : 264;
  const fieldWidthPx = Math.max(160, w - fieldInset);
  const innerWidthPx = fieldWidthPx * 0.88; // .bf-half .field padding 4px 6%
  const cardWidthPx = portrait
    ? Math.min(84, Math.max(52, w * 0.17))
    : Math.min(128, Math.max(58, h * 0.20));
  const slotWidthPx = n > 0
    ? Math.max(24, (innerWidthPx - 8 * (n - 1)) / n)
    : innerWidthPx;
  const ratio = slotWidthPx / cardWidthPx;
  const level = n === 0 || ratio >= 1 ? 'roomy' : ratio >= 0.72 ? 'crowded' : 'dense';
  // 批次118：上限 248 讓核心面板 wraps 成約 150px 高向上蓋卡；
  // 放寬 320 兩列約 88px，預留底距 96 整塊落在卡下方。
  const controlsWidthPx = Math.round(Math.min(320, w * 0.86,
    Math.max(160, slotWidthPx * 2.6)));
  const reserveBottomPx = level === 'dense' ? 104 : 96;
  return {
    count: n, portrait, level,
    className: level === 'roomy' ? '' : `field--${level}`,
    fieldWidthPx: Math.round(fieldWidthPx),
    cardWidthPx: Math.round(cardWidthPx),
    slotWidthPx: Math.round(slotWidthPx),
    controlsWidthPx, reserveBottomPx,
  };
}

// ---- 2 教學走查清單 ----
// 教學全流程（引導頁→引導對局→第二章任務→第三章測驗）的完整性
// 檢查清單，測試以此逐項驗證；UI 文案與實際按鈕名稱一致性也列入。
export const TUTORIAL_WALKTHROUGH = [
  { id: 'pages', label: '引導頁逐頁可讀（目標/核心/卡面/折抵/八步驟/攻擊/Flash/開局）' },
  { id: 'step-hints', label: '教學對局八步驟＋Flash/攔截/爆發/效果選擇皆有提示' },
  { id: 'guided', label: '引導式實戰 11 步可依序完成（事件或確認/跳過）' },
  { id: 'chapter2', label: '第二章任務清單齊全且可標記完成' },
  { id: 'chapter3', label: '第三章測驗每題有正解且可判分' },
  { id: 'labels', label: '教學文案按鈕名稱與實際 UI 一致（不用 Flash/前往攻擊步驟/結束回合）' },
];

// ---- 3 故事模式關卡導覽摘要 ----
// 關卡詳情一行摘要：狀態（未解鎖/可挑戰/已通關＋最佳回合/嘗試次數）
// 與下一步 CTA，讓玩家不用讀完整段劇情就知道現在能做什麼。
export function storyStageGuide(_opts = {}) {
  const { stage = null, unlocked = false, cleared = null,
  isSide = false, stageNumber = null } = _opts || {};
  if (!stage) return null;
  const label = isSide ? `外傳第 ${stageNumber} 關` : `第 ${stageNumber} 關`;
  const statusText = !unlocked
    ? '🔒 尚未解鎖：先通關前一關。'
    : cleared
      ? `✅ 已通關${cleared.turns ? `・最佳 ${cleared.turns} 回合` : ''}${cleared.attempts > 1 ? `・挑戰 ${cleared.attempts} 次` : ''}。`
      : '📖 可挑戰。';
  const ctaText = !unlocked ? '🔒 通關前一關後解鎖'
    : cleared ? `🔁 重打${label}` : `⚔️ 挑戰${label}`;
  return { label, statusText, ctaText };
}

// ---- 4 付費明細（批次54 實測：實付3儲備4卻說不足需場上補1）----
// 根因是付費面板用未折抵費用計算；明細把折抵與上場放核分開講明，
// 玩家看得出「為什麼要付這麼多、儲備夠不夠」。
export function payBreakdown({ cost = 0, alleviation = 0, minCores = 0, reserve = 0 } = {}) {
  const paidCost = Math.max(0, cost - alleviation);
  const total = paidCost + minCores;
  const needFromField = Math.max(0, total - reserve);
  const parts = [`費用 ${cost}`];
  if (alleviation > 0) parts.push(`同色折抵 −${alleviation}`);
  if (minCores > 0) parts.push(`上場放核 ${minCores}（留在精靈身上升 Lv，不是付掉）`);
  return {
    paidCost, total, needFromField,
    text: `${parts.join('，')}，合計需 ${total} 顆；儲備 ${reserve} 顆${needFromField ? `，還差 ${needFromField} 顆需從場上卡支付` : '，儲備足夠'}`,
  };
}

// ---- 5 Flash/攻擊者標示 ----
export function attackerLabel(card) {
  return card?.nameZh || card?.name || '攻擊精靈';
}
export function flashTargetGuide(_opts = {}) {
  const { sourceName = '', remaining = 1 } = _opts || {};
  return `⚡ Flash 效果${sourceName ? `「${sourceName}」` : ''}：點下方發光的目標完成結算（還需選 ${remaining} 個）；選完自動回到攻擊結算，不用再按其他按鈕。`;
}
