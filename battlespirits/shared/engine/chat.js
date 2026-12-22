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
