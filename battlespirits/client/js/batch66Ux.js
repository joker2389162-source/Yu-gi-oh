// 批次66：字體/色弱設定、動畫速度設定、教學任務引導。
// 純函式，無 DOM；UI 由 app.js（設定面板）與 playUI.js（任務框）接線。
// 訊息 id 全面保證在 shared/engine/chat.js（ensureMessageId）。

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
};

/**
 * 字體/色弱設定引導：講清目前字體倍率、色弱形狀標籤長什麼樣、
 * 在哪裡看得到（場上卡/卡片格子/牌組分析），避免開了卻不知道
 * 有沒有生效。形狀對照與 accessibility.js COLOR_SYMBOLS 一致。
 */
export function fontColorGuide(_opts = {}) {
  const { fontSize = '', colorblind = false } = _opts || {};
  const font = fontSize === 'large' ? '大（約放大 18%）'
    : fontSize === 'small' ? '小（約縮小 10%）' : '中（標準大小）';
  return colorblind
    ? `🔤 字體${font}、色弱標籤已開：顏色旁會加形狀（●赤 ▲藍 ■綠 ★黃 ◆紫 ○白），場上卡與卡片格子都看得到。`
    : `🔤 字體${font}、色弱標籤未開：分不清顏色時開啟上方開關，顏色旁會加形狀標籤（●赤 ▲藍 ■綠）輔助辨識。`;
}

/**
 * 動畫速度設定引導：分清標準/快速/關閉差在哪（AI 演出節奏＋
 * 畫面動畫），並提醒系統「減少動態效果」會另外停掉部分動畫，
 * 避免玩家以為設定沒生效。
 */
export function animSpeedGuide(_opts = {}) {
  const { animSpeed = '', reducedMotion = false } = _opts || {};
  const base = animSpeed === 'off'
    ? '🎬 動畫已關閉：AI 回合直接結算、畫面動畫停用，適合想快速打完或容易暈動畫時使用。'
    : animSpeed === 'fast'
      ? '🎬 動畫快速：AI 演出節奏加快、畫面動畫縮短，流程看得懂又不拖時間。'
      : '🎬 動畫標準：AI 一步步演出、畫面動畫完整，第一次玩建議用這個看清流程。';
  return reducedMotion
    ? `${base}另外你的裝置開了「減少動態效果」，部分淡出動畫會自動停用。`
    : base;
}

/**
 * 教學任務引導：任務框下方一行講清現在第幾個、還剩幾個、
 * 自動/跳過的後果（第二章跳過不算完成），避免新手不知道
 * 任務會不會自己消失、跳過會不會錯過進度。
 */
export function tutorialMissionGuide(_opts = {}) {
  const {
    index = 0, total = 0, chapter2 = false, auto = false, done = false,
  } = _opts || {};
  const t = num(total);
  if (done || (t && num(index) >= t)) {
    return '🎓 教學任務都完成了：這場可以繼續打完練手，或離開對局回選單打一般對戰。';
  }
  const cur = Math.min(num(index) + 1, t || num(index) + 1);
  const left = t ? Math.max(0, t - cur) : 0;
  const progress = t ? `第 ${cur} / ${t} 個任務${left ? `，後面還有 ${left} 個` : '，這是最後一個'}。` : '';
  if (auto) return `🎓 ${progress}自動模式中，每個任務停留約 6 秒就換下一個，按「停止自動」可慢慢看。`;
  return chapter2
    ? `🎓 ${progress}照任務實際操作就會自動進下一個；按「知道了，下一個」是跳過，不算完成進度。`
    : `🎓 ${progress}任務會依對局狀態依序出現，看懂按「知道了，下一個」，想重看按「上一個」。`;
}
