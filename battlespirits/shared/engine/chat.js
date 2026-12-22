// 線上聊天與預設表情的共用定義（server 驗證 + client 顯示共用同一份）。
// 靜音是 client 端行為：被靜音後不顯示對手訊息/表情（server 照常轉發，
// 對手不會知道自己被靜音）。訊息不存 server，斷線重連不重播舊訊息。

export const CHAT_MAX_LENGTH = 200;
export const CHAT_RATE_LIMIT = { maxMessages: 5, windowMs: 10_000 }; // 每 10 秒最多 5 則

export const EMOTES = [
  { id: 'good-play', label: '好牌！' },
  { id: 'thanks', label: '謝謝' },
  { id: 'gg', label: '打得好（GG）' },
  { id: 'sorry', label: '抱歉' },
  { id: 'thinking', label: '讓我想一下…' },
  { id: 'surrender', label: '我要認輸了' },
  { id: 'hello', label: '你好！' },
  { id: 'rematch', label: '再來一場？' },
];

export function emoteLabel(id) {
  return EMOTES.find((e) => e.id === id)?.label || null;
}

/** 驗證聊天文字：回傳 { ok, text } 或 { ok:false, error }。 */
export function sanitizeChatText(raw) {
  if (typeof raw !== 'string') return { ok: false, error: '訊息格式錯誤' };
  const text = raw.trim();
  if (!text) return { ok: false, error: '訊息不能是空的' };
  if (text.length > CHAT_MAX_LENGTH) {
    return { ok: false, error: `訊息太長（上限 ${CHAT_MAX_LENGTH} 字）` };
  }
  return { ok: true, text };
}

/** 滑動視窗頻率限制：times 為既有時間戳陣列（會被就地修剪）。 */
export function chatRateAllowed(times, now = Date.now()) {
  const cutoff = now - CHAT_RATE_LIMIT.windowMs;
  while (times.length && times[0] <= cutoff) times.shift();
  if (times.length >= CHAT_RATE_LIMIT.maxMessages) return false;
  times.push(now);
  return true;
}

/** client 顯示判定：靜音對手時不顯示其訊息/表情；自己的永遠顯示。 */
export function shouldShowChat({ from, myIndex, muted }) {
  if (from === myIndex) return true;
  return !muted;
}

// ---- 線上大廳公開聊天室（批次10）----
// 公開頻道：server 廣播給所有訂閱大廳的人，歷史只存 server 記憶體
// 最近 LOBBY_CHAT_HISTORY_LIMIT 則（重啟清空、進大廳時補送）。
// 防洗版沿用上方 sanitizeChatText（限長）與 chatRateAllowed（限頻）。
export const LOBBY_CHAT_HISTORY_LIMIT = 50;

/**
 * 把一則大廳訊息加入歷史（純函式，不修改輸入）：
 * 訊息形狀 { id, nickname, text, at }；同 id 去重（廣播與歷史補送
 * 可能重疊），超過上限刪最舊。壞訊息（無 text）直接忽略。
 */
export function appendLobbyMessage(history, message, limit = LOBBY_CHAT_HISTORY_LIMIT) {
  const list = Array.isArray(history) ? history : [];
  if (!message || typeof message.text !== 'string' || !message.text) return [...list];
  if (message.id && list.some((m) => m.id === message.id)) return [...list];
  const cap = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : LOBBY_CHAT_HISTORY_LIMIT;
  return [...list, message].slice(-cap);
}

/** 清理一則大廳訊息（server 廣播/歷史、client 顯示共用）；不合法回 null。 */
export function sanitizeLobbyMessage(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const checked = sanitizeChatText(raw.text);
  if (!checked.ok) return null;
  const nickname = typeof raw.nickname === 'string' && raw.nickname.trim()
    ? raw.nickname.trim().slice(0, 24) : '匿名玩家';
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 64) : null,
    nickname,
    text: checked.text,
    at: Number.isFinite(raw.at) && raw.at > 0 ? Math.floor(raw.at) : Date.now(),
  };
}
