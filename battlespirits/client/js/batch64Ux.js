// 批次64：聊天列高度與捲動／雲端同步／暱稱好友碼／錯誤診斷引導。
// 純函式，無 DOM；UI 由 playUI.js/statsUI.js/deckUI.js/friends.js/app.js 接線。

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
};
const text = (v, max = 24) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/**
 * 聊天捲動黏底判定：距底部 threshold px 內視為在看最新訊息，
 * 新訊息到達時自動捲到底；玩家往上翻歷史時不硬拉回底部，
 * 改顯示未讀跳轉按鈕（批次63 檢舉鈕 44px 後列高增加，硬拉更擾人）。
 */
export function shouldStickChatScroll(_opts = {}) {
  const { scrollTop = 0, scrollHeight = 0, clientHeight = 0, threshold = 64 } = _opts || {};
  const top = Number(scrollTop); const height = Number(scrollHeight); const view = Number(clientHeight);
  if (![top, height, view].every(Number.isFinite) || height <= view) return true;
  const gap = height - view - Math.max(0, top);
  return gap <= Math.max(0, Number(threshold) || 0);
}

/** 聊天捲動引導：黏底/未讀/空聊天各一句，講清不會被新訊息拉走。 */
export function chatScrollGuide(_opts = {}) {
  const { unread = 0, atBottom = true, messageCount = 0 } = _opts || {};
  const un = num(unread); const msgs = num(messageCount);
  if (un > 0 && atBottom !== true) {
    return `💬 有 ${un} 則新訊息在下方：按「回到最新」跳下去，往上翻歷史時不會被自動拉走。`;
  }
  if (!msgs) return '💬 聊天列會保留最近訊息：往上翻看歷史時，新訊息不會把畫面拉回底部。';
  return '💬 正在看最新訊息：往上翻歷史後新訊息只會累計未讀，按「回到最新」再跳回底部。';
}

/**
 * 雲端同步引導：依有無同步碼/記住/進行中/上次同步/未持久化給下一步，
 * 分清上傳與下載合併，避免玩家把同步碼當好友碼分享。
 */
export function cloudSyncGuide(_opts = {}) {
  const {
    hasCode = false, remembered = false, state = 'idle',
    lastSyncAt = 0, now = 0, persisted = null,
  } = _opts || {};
  if (state === 'uploading') return '☁️ 上傳備份中：完成前請勿關閉頁面，牌組與戰績會一起備份。';
  if (state === 'downloading') return '☁️ 下載合併中：本機獨有紀錄會保留，不會被雲端舊資料蓋掉。';
  if (state === 'error') return '☁️ 同步失敗：先確認網路與同步碼大小寫，本機牌組與戰績未受影響，可直接重試。';
  if (persisted === false) return '☁️ 已同步但伺服器未寫入檔案：重啟可能遺失，請保留同步碼並匯出檔案備份。';
  if (!hasCode) return '☁️ 尚未設定同步碼：產生一組並抄下來保存，之後上傳備份就能換裝置還原。';
  const last = num(lastSyncAt); const cur = num(now);
  if (last && cur && cur >= last) {
    const mins = Math.floor((cur - last) / 60000);
    const when = mins < 1 ? '剛剛' : mins < 60 ? `${mins} 分鐘前` : `${Math.floor(mins / 60)} 小時前`;
    return `☁️ 上次同步在${when}：改過牌組或打完對局後，再按上傳備份更新雲端。`;
  }
  return remembered
    ? '☁️ 這台裝置已記住同步碼：按上傳備份更新雲端，或下載合併還原其他裝置的進度。'
    : '☁️ 已輸入同步碼：上傳會備份本機進度，下載會把雲端紀錄合併進來。';
}

/**
 * 暱稱/好友碼引導：分清暱稱（顯示名）、好友碼（公開識別、可分享）
 * 與同步碼（等同密碼、不可分享），避免玩家貼錯碼。
 */
export function nicknameFriendGuide(_opts = {}) {
  const { nickname = '', friendCount = 0, onlineCount = 0 } = _opts || {};
  const name = text(nickname); const friends = num(friendCount); const online = num(onlineCount);
  if (!name || name === '玩家') {
    return '👤 先設定暱稱再分享好友碼：好友碼可以公開傳給朋友，同步碼等同密碼絕對不要分享。';
  }
  if (!friends) {
    return `👤 暱稱「${name}」已設定：把好友碼傳給朋友就能互加，改名後好友碼的暱稱段會跟著變。`;
  }
  return online
    ? `👤 已有 ${friends} 位好友、${online} 位在線：點挑戰會即時通知，離線時改傳挑戰連結。`
    : `👤 已有 ${friends} 位好友目前離線：挑戰連結用任何通訊軟體傳過去也能加入。`;
}

/**
 * 錯誤診斷引導：講清診斷含什麼、不含什麼（同步碼/密碼/好友碼），
 * 讓玩家放心複製貼上回報，並提醒補充操作步驟與截圖。
 */
export function diagnosticGuide(_opts = {}) {
  const { errorCount = 0, inBattle = false, copied = false } = _opts || {};
  const errors = num(errorCount);
  if (copied) return '🐞 診斷已複製：貼給開發者時補一句你剛按了什麼，附截圖會更快定位。';
  if (errors > 0) {
    return `🐞 已記錄 ${errors} 筆最近錯誤：複製診斷會帶版本與錯誤摘要，不含同步碼或密碼。`;
  }
  return inBattle
    ? '🐞 對局卡住先別重新整理：複製診斷會帶回合與步驟，不含同步碼或密碼，可放心貼上回報。'
    : '🐞 畫面怪怪的就複製診斷回報：內容只有版本、連線與裝置摘要，不含同步碼或密碼。';
}
