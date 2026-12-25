// 批次63：Guide null 安全全面守門擴充／卡池張數離線顯示／
// 大廳聊天引導／檢舉靜音引導。純函式，無 DOM；
// UI 由 pwa.js/app.js/playUI.js 接線。

/**
 * Guide hostile 參數集（批次62 自動取樣擴充）：null/undefined/NaN/
 * 空陣列/巢狀 null/型別錯誤都要安全——Guide 是顯示文案，參數來自
 * 各種狀態物件，任何一支拋錯都可能弄崩整個面板渲染。
 * 取樣器以此集合逐支呼叫，拋錯或文案含 NaN/undefined 即守門失敗。
 */
export const HOSTILE_GUIDE_ARG_SETS = [
  [], [undefined], [null], [NaN], [0], [''], [[]], [-1], [Infinity],
  [{ a: null }],
  [{
    online: 'x', poolComplete: 'y', names: 'bad', stage: null,
    progress: null, summary: null, result: null, tasks: null,
  }],
  ['hard', null], [null, null], [undefined, undefined],
  [{ flashPhase: null }],
  [{ names: [null, 123], teamScore: NaN, aiScore: undefined }],
  [{ poolCount: NaN, poolTotal: 'x', messageCount: null, mutedCount: undefined }],
];

/** 安全張數：非有限數/負數/非數字一律 0，顯示時千分位。 */
export function safePoolCount(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/**
 * 卡池張數文案片段（離線顯示用）：完整時報總張數，
 * 未完整時報已載入張數（讓玩家知道離線能組的範圍），
 * 張數未知回空字串（不誤報 0 張）。
 */
export function poolCountText(_opts = {}) {
  const { poolComplete = false, poolCount = 0, poolTotal = 0 } = _opts || {};
  const count = safePoolCount(poolCount);
  const total = safePoolCount(poolTotal);
  if (poolComplete === true) {
    const n = total || count;
    return n ? `完整卡池 ${n.toLocaleString()} 張` : '完整卡池';
  }
  if (count && total && total > count) {
    return `已載入 ${count.toLocaleString()}/${total.toLocaleString()} 張`;
  }
  return count ? `已載入 ${count.toLocaleString()} 張` : '';
}

/**
 * 大廳聊天引導：依連線狀態/訊息數/靜音數給一行下一步，
 * 分清公開頻道、限頻與歷史保留範圍（批次10 聊天、批次63 複查）。
 */
export function lobbyChatGuide(_opts = {}) {
  const {
    state = 'connecting', messageCount = 0, mutedCount = 0, historyLimit = 50,
  } = _opts || {};
  const msgs = safePoolCount(messageCount);
  const muted = safePoolCount(mutedCount);
  const limit = safePoolCount(historyLimit) || 50;
  if (state === 'disconnected') {
    return '💬 大廳聊天尚未連上伺服器：確認上方伺服器位址後，歷史訊息會自動載入。';
  }
  if (state !== 'live') return '💬 大廳聊天連線中：連上後顯示最近訊息，公開頻道所有在大廳的人都看得到。';
  const mutedNote = muted ? `；已靜音 ${muted} 個暱稱（只影響你自己，可在訊息上方解除）` : '';
  if (!msgs) {
    return `💬 大廳還沒有訊息：打聲招呼或約戰吧，公開頻道限頻 10 秒最多 5 則${mutedNote}。`;
  }
  return `💬 大廳聊天進行中（保留最近 ${limit} 則）：約戰請勿公開個人聯絡方式${mutedNote}。`;
}

/**
 * 檢舉/靜音引導與回饋文案：檢舉達門檻自動隱藏、靜音只影響自己，
 * 操作前後都講清楚，避免玩家以為檢舉等於封鎖對方。
 */
export function moderationGuide(_opts = {}) {
  const {
    event = 'idle', reportCount = 0, threshold = 3, nickname = '', mutedCount = 0,
  } = _opts || {};
  const count = safePoolCount(reportCount);
  const limit = safePoolCount(threshold) || 3;
  const muted = safePoolCount(mutedCount);
  const name = typeof nickname === 'string' ? nickname.trim().slice(0, 20) : '';
  if (event === 'hidden') return '🚩 檢舉已達門檻，這則訊息已被自動隱藏，感謝維護大廳秩序。';
  if (event === 'reported') {
    return `🚩 已檢舉（目前 ${count} 人檢舉，${limit} 人自動隱藏）；想立刻眼不見為淨可再按 🔇 靜音該暱稱。`;
  }
  if (event === 'muted') {
    return `🔇 已靜音${name ? `「${name}」` : '該暱稱'}：只影響你自己看不到他的訊息，可在聊天室上方解除。`;
  }
  if (event === 'unmuted') {
    return `🔊 已解除靜音${name ? `「${name}」` : ''}：之後他的大廳訊息會再次顯示。`;
  }
  if (muted) return `🔇 目前靜音 ${muted} 個暱稱（只影響你自己）；檢舉訊息達 ${limit} 人會自動隱藏。`;
  return `🚩 看到不當訊息可按 🚩 檢舉（${limit} 人檢舉自動隱藏），或按 🔇 靜音該暱稱只讓自己看不到。`;
}
