// 設定面板（批次49）：動畫/音效/提示散在頂欄與對戰選單，玩家找不到。
// 本模組只放純邏輯（設定清單＋目前值摘要），DOM 接線在 app.js；
// 面板控制與頂欄既有控制鏡像同步，不另存一份設定（單一來源）。
export const SETTINGS_GROUPS = [
  { id: 'anim', title: '🎬 動畫', items: [
    { id: 'animSpeed', label: '對戰動畫與 AI 演出速度', kind: 'select',
      options: [['normal', '標準'], ['fast', '快速'], ['off', '關閉（AI 直接結算）']] },
    { id: 'fontSize', label: '字體大小', kind: 'select',
      options: [['small', '小'], ['medium', '中'], ['large', '大']] },
    { id: 'colorblind', label: '色弱模式（顏色加形狀標籤）', kind: 'checkbox' },
  ] },
  { id: 'sound', title: '🔊 音效', items: [
    { id: 'muted', label: '音效靜音', kind: 'checkbox' },
    { id: 'bgm', label: '背景音樂', kind: 'checkbox' },
  ] },
  { id: 'hints', title: '💡 提示', items: [
    { id: 'hints', label: '行動提示（每步驟告訴你現在要做什麼）', kind: 'checkbox' },
    { id: 'autoSteps', label: '自動步驟（開始/補核心/抽牌/回復自動推進）', kind: 'checkbox' },
  ] },
];

const ANIM_LABELS = { normal: '標準', fast: '快速', off: '關閉' };
const FONT_LABELS = { small: '小', medium: '中', large: '大' };

/** 目前設定一行摘要，讓玩家一頁看懂現在是什麼狀態。 */
export function settingsSummary(s = {}) {
  const onOff = (v) => (v ? '開' : '關');
  return [
    `動畫 ${ANIM_LABELS[s.animSpeed] || '標準'}`,
    `字體 ${FONT_LABELS[s.fontSize] || '中'}`,
    `色弱 ${onOff(s.colorblind)}`,
    `音效 ${s.muted ? '靜音' : '開'}`,
    `背景音樂 ${onOff(s.bgm)}`,
    `行動提示 ${onOff(s.hints !== false)}`,
    `自動步驟 ${onOff(s.autoSteps !== false)}`,
  ].join('・');
}
