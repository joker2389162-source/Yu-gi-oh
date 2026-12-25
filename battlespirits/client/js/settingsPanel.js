// 設定面板（批次49）：動畫/音效/提示散在頂欄與對戰選單，玩家找不到。
// 本模組只放純邏輯（設定清單＋目前值摘要），DOM 接線在 app.js；
// 面板控制與頂欄既有控制鏡像同步，不另存一份設定（單一來源）。
export const SETTINGS_GROUPS = [
  { id: 'anim', title: '🎬 動畫', items: [
    { id: 'animSpeed', label: '對戰動畫與 AI 演出速度', kind: 'select',
      options: [['slow', '慢速（看清 Flash 結算）'], ['normal', '標準'], ['fast', '快速'], ['off', '關閉（AI 直接結算）']] },
    { id: 'fontSize', label: '字體大小', kind: 'select',
      options: [['small', '小'], ['medium', '中'], ['large', '大']] },
    { id: 'colorblind', label: '色弱模式（顏色加形狀標籤）', kind: 'checkbox' },
    { id: 'exhaustStyle', label: '疲勞樣式', kind: 'select',
      options: [['art', '卡圖橫置（名稱可讀）'], ['card', '整卡橫置（像實體卡）'], ['dim', '只變暗（不旋轉）']] },
    { id: 'revealFx', label: '魔法/爆發大演出', kind: 'select',
      options: [['always', '每次播'], ['once', '每場只播一次'], ['off', '關閉（只看提示）']] },
  ] },
  { id: 'sound', title: '🔊 音效', items: [
    { id: 'muted', label: '音效靜音', kind: 'checkbox' },
    { id: 'soundVolume', label: '音效音量', kind: 'range', min: 0, max: 100 },
    { id: 'bgm', label: '背景音樂', kind: 'checkbox' },
    { id: 'bgmVolume', label: '背景音樂音量', kind: 'range', min: 0, max: 100 },
  ] },
  { id: 'hints', title: '💡 提示', items: [
    { id: 'hints', label: '行動提示（每步驟告訴你現在要做什麼）', kind: 'checkbox' },
    { id: 'autoSteps', label: '自動步驟（開始/補核心/抽牌/回復自動推進）', kind: 'checkbox' },
    { id: 'flashAutoPass', label: 'Flash 自動略過（沒得打時自動放棄，預設關）', kind: 'checkbox' },
    { id: 'decisionWaitBar', label: '決策等待條（輪到你決定時顯示等待進度）', kind: 'checkbox' },
    { id: 'decisionCueSound', label: '決策提示音（輪到你決定時響一聲）', kind: 'checkbox' },
    { id: 'leaveStepGuard', label: '離開步驟守門（還有可打/可攻時先提醒再按才離開）', kind: 'checkbox' },
  ] },
];

// 批次50：音量鏡像——面板滑桿與頂欄滑桿同一來源（sound.js 設定），
// 百分比顯示共用此函式，0..1 與 0..100 互轉夾值。
export function volumePercent(v, fallback = 70) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.min(1, Math.max(0, n)) * 100);
}
export function percentVolume(pct, fallback = 0.7) {
  const n = Number(pct);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(100, Math.max(0, n)) / 100;
}

const ANIM_LABELS = { slow: '慢速', normal: '標準', fast: '快速', off: '關閉' };
const FONT_LABELS = { small: '小', medium: '中', large: '大' };
const EXHAUST_LABELS = { art: '卡圖橫置', card: '整卡橫置', dim: '只變暗' };
const REVEAL_FX_LABELS = { always: '每次播', once: '每場一次', off: '關閉' };

/** 目前設定一行摘要，讓玩家一頁看懂現在是什麼狀態。 */
export function settingsSummary(s = {}) {
  const onOff = (v) => (v ? '開' : '關');
  return [
    `動畫 ${ANIM_LABELS[s.animSpeed] || '標準'}`,
    `字體 ${FONT_LABELS[s.fontSize] || '中'}`,
    `色弱 ${onOff(s.colorblind)}`,
    `疲勞 ${EXHAUST_LABELS[s.exhaustStyle] || '卡圖橫置'}`,
    `大演出 ${REVEAL_FX_LABELS[s.revealFx] || '每次播'}`,
    `音效 ${s.muted ? '靜音' : `開 ${volumePercent(s.soundVolume)}%`}`,
    `背景音樂 ${s.bgm ? `開 ${volumePercent(s.bgmVolume, 35)}%` : '關'}`,
    `行動提示 ${onOff(s.hints !== false)}`,
    `自動步驟 ${onOff(s.autoSteps !== false)}`,
    `Flash自動略過 ${onOff(!!s.flashAutoPass)}`,
    `等待條 ${onOff(s.decisionWaitBar !== false)}`,
    `決策提示音 ${onOff(s.decisionCueSound !== false)}`,
    `離開守門 ${onOff(s.leaveStepGuard !== false)}`,
  ].join('・');
}
