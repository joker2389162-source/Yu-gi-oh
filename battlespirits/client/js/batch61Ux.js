// 批次61：全站引導文案一致性總檢／離線 PWA／雙人同機／2v2 合作引導。
// 純函式，無 DOM；UI 由 pwa.js/playUI.js 接線。
//
// 引導文案規範（批次52–60 累積十餘支 *Guide 後總檢）：
// - 用語統一：牌組（不用「卡組」，除非引用實際按鈕/分頁名如「複製為
//   我的卡組」「卡組編輯」）、核心（不用晶核）、棄牌區（不用墓地）、
//   牌庫、手牌、精靈、生命。日文殘留（手札/山札/トラッシュ）禁止。
// - 不得出現 undefined/NaN/[object Object] 等程式殘留。
// - 一行引導上限 160 字，太長玩家不會讀；結尾用句號或驚嘆號收束。
import { poolCountText } from './batch63Ux.js'; // 批次63 卡池張數文案

export const GUIDE_MAX_LENGTH = 160;

// 禁用詞 → 建議用詞。引用實際 UI 名稱時以 allowlist 例外處理。
export const GUIDE_BANNED_TERMS = [
  { term: '墓地', instead: '棄牌區' },
  { term: '晶核', instead: '核心' },
  { term: '手札', instead: '手牌' },
  { term: '山札', instead: '牌庫' },
  { term: 'トラッシュ', instead: '棄牌區' },
  { term: 'undefined', instead: '（程式殘留）' },
  { term: 'NaN', instead: '（程式殘留）' },
  { term: '[object', instead: '（程式殘留）' },
];

// 實際 UI 名稱含「卡組」者：引導文案引用時不算不一致。
export const GUIDE_UI_NAME_ALLOWLIST = ['複製為我的卡組', '卡組編輯', '加入卡組'];

/** 稽核一條引導文案，回傳問題陣列（空陣列 = 通過）。 */
export function auditGuideText(text) {
  const issues = [];
  const s = typeof text === 'string' ? text.trim() : '';
  if (!s) return ['空文案'];
  if (s.length > GUIDE_MAX_LENGTH) issues.push(`太長（${s.length} 字 > ${GUIDE_MAX_LENGTH}）`);
  for (const { term, instead } of GUIDE_BANNED_TERMS) {
    if (s.includes(term)) issues.push(`禁用詞「${term}」應改「${instead}」`);
  }
  // 「卡組」只允許出現在實際 UI 名稱裡；其餘應寫「牌組」。
  let stripped = s;
  for (const name of GUIDE_UI_NAME_ALLOWLIST) stripped = stripped.split(name).join('');
  if (stripped.includes('卡組')) issues.push('「卡組」應改「牌組」（引用實際按鈕/分頁名除外）');
  if (/ {2,}/.test(s)) issues.push('連續空白');
  if (!/[。！？…」）]$/.test(s)) issues.push('結尾未以標點收束');
  return issues;
}

/** 稽核多條引導文案，回 { total, passed, failures: [{label, text, issues}] }。 */
export function auditGuideTexts(samples = []) {
  const failures = [];
  for (const { label = '', text = '' } of samples) {
    const issues = auditGuideText(text);
    if (issues.length) failures.push({ label, text, issues });
  }
  return { total: samples.length, passed: samples.length - failures.length, failures };
}

/**
 * 離線/PWA 引導：依連線、安裝狀態、完整卡池是否已載入，
 * 說明現在離線能做什麼、不能做什麼（線上對戰/同步需網路）。
 */
export function offlineGuide(_opts = {}) {
  const {
  online = true, standalone = false, hasPrompt = false,
  iosSafari = false, dismissed = false, poolComplete = true,
  poolCount = 0, poolTotal = 0,
} = _opts || {};
  // 批次63：離線顯示已載入卡池張數，玩家知道離線能組的範圍。
  const countText = poolCountText({ poolComplete: poolComplete === true, poolCount, poolTotal });
  if (!online) {
    return poolComplete
      ? `📴 目前離線${countText ? `（${countText}）` : ''}：組牌、打電腦、故事與教學都能玩；線上對戰與同步要等恢復網路。`
      : `📴 目前離線且完整卡池還沒載完${countText ? `（${countText}）` : ''}：先用已載入的卡片組牌打電腦，恢復網路後自動補齊。`;
  }
  if (standalone) return '📱 已安裝到主畫面：沒網路也能組牌、打電腦；線上對戰與同步仍需要網路。';
  if (hasPrompt && !dismissed) return '📱 加入主畫面後像 App 一樣全螢幕開啟，沒網路也能組牌、打電腦。';
  if (iosSafari && !dismissed) return '📱 iPhone/iPad 用 Safari 分享選單「加入主畫面」，離線也能打電腦。';
  return '🌐 目前連線中：完整卡池與線上對戰都可用；加入主畫面後離線也能打電腦。';
}

/**
 * 雙人同機引導：依兩位玩家名字/是否同副牌組，提醒交接遮罩與手牌保密。
 * names 經 sanitize 後傳入亦可，函式內再做基本清理。
 */
export function passPlayGuide(_opts = {}) {
  const { names = [], sameDeck = false } = _opts || {};
  const clean = [0, 1].map((i) => {
    const raw = Array.isArray(names) ? names[i] : null;
    const s = typeof raw === 'string' ? raw.trim().slice(0, 12) : '';
    return s || `玩家${i + 1}`;
  });
  const mirror = sameDeck ? '雙方用同一副牌組（鏡像對戰），先攻優勢更明顯，建議猜拳贏家選後攻。' : '';
  return `👥 ${clean[0]} 與 ${clean[1]} 共用這台裝置：換人決策時會先跳交接畫面遮住手牌，拿到裝置的人按確認才顯示。${mirror}`;
}

/**
 * 2v2 合作引導：依接力進度（未開始/第1場後/已結束）與比分，
 * 說明下一步與安慰分關鍵（把 AI 生命壓低）。
 */
export function coopGuide(_opts = {}) {
  const {
  status = 'new', solo = false, teamScore = 0, aiScore = 0, outcome = null,
} = _opts || {};
  const who = solo ? '你一人操控兩副牌組' : '兩位玩家各打一場';
  if (status === 'finished') {
    const head = outcome === 'win' ? '🏆 團隊勝！' : outcome === 'draw' ? '🤝 平手。' : '團隊敗。';
    return `${head}總分 ${teamScore}:${aiScore}；再來一次可換牌組或調高 AI 難度挑戰。`;
  }
  if (status === 'leg2') {
    const diff = teamScore - aiScore;
    const need = diff > 0
      ? `目前領先 ${diff} 分，第 2 場守住不要大敗就能贏。`
      : diff === 0
        ? '目前平分，第 2 場贏下就團隊勝；輸了也要把 AI 生命壓到 1 拿安慰分拚平手。'
        : `目前落後 ${-diff} 分，第 2 場必須贏，而且要盡量不讓 AI 拿安慰分。`;
    return `🤝 接力第 2 場（${who}）：${need}`;
  }
  return `🤝 合作接力（${who}）：每場勝方 +3 分，敗方依勝方剩餘生命拿安慰分，所以落敗的那場也要把 AI 生命壓低。`;
}
