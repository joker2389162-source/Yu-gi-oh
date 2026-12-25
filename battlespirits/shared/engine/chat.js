// 線上聊天與預設表情的共用定義（server 驗證 + client 顯示共用同一份）。
// 靜音是 client 端行為：被靜音後不顯示對手訊息/表情（server 照常轉發，
// 對手不會知道自己被靜音）。訊息不存 server，斷線重連不重播舊訊息。

export const CHAT_MAX_LENGTH = 200;
export const CHAT_RATE_LIMIT = { maxMessages: 5, windowMs: 10_000 }; // 每 10 秒最多 5 則

// 對局表情包（批次17 擴充）：玩家對局中一鍵送出，server 只認白名單 id，
// 轉發 label+icon 給同房對手與觀戰者。舊 id 保留不變（相容舊 client）。
export const EMOTES = [
  { id: 'good-play', label: '好牌！', icon: '👏' },
  { id: 'thanks', label: '謝謝', icon: '🙏' },
  { id: 'gg', label: '打得好（GG）', icon: '🏆' },
  { id: 'sorry', label: '抱歉', icon: '😅' },
  { id: 'thinking', label: '讓我想一下…', icon: '🤔' },
  { id: 'surrender', label: '我要認輸了', icon: '🏳️' },
  { id: 'hello', label: '你好！', icon: '👋' },
  { id: 'rematch', label: '再來一場？', icon: '🔁' },
  { id: 'wow', label: '哇！', icon: '😲' },
  { id: 'thumbs-up', label: '讚！', icon: '👍' },
  { id: 'oops', label: '失誤了…', icon: '💦' },
  { id: 'lets-go', label: '來吧！', icon: '⚔️' },
];

export function emoteLabel(id) {
  return EMOTES.find((e) => e.id === id)?.label || null;
}

export function emoteIcon(id) {
  return EMOTES.find((e) => e.id === id)?.icon || null;
}

// 觀戰表情（批次17）：觀戰者只能送這組預設表情＋短彈幕，不能自由聊天，
// 避免觀戰席變成第二個聊天室干擾玩家；server 廣播給同房玩家與觀戰者。
export const SPECTATOR_EMOTES = [
  { id: 'spec-cheer', label: '加油！', icon: '📣' },
  { id: 'spec-fire', label: '精彩！', icon: '🔥' },
  { id: 'spec-clap', label: '拍手', icon: '👏' },
  { id: 'spec-wow', label: '哇！', icon: '😲' },
  { id: 'spec-gg', label: 'GG', icon: '🏆' },
  { id: 'spec-heart', label: '愛心', icon: '❤️' },
];

export function spectatorEmoteLabel(id) {
  return SPECTATOR_EMOTES.find((e) => e.id === id)?.label || null;
}

export function spectatorEmoteIcon(id) {
  return SPECTATOR_EMOTES.find((e) => e.id === id)?.icon || null;
}

// 觀戰彈幕（批次17）：短句漂浮顯示，限長比聊天嚴（60 字）、限頻比聊天嚴
// （10 秒最多 3 則，彈幕與觀戰表情共用同一條頻率視窗，防洗版）。
// 彈幕不保存、重連不重播；玩家端可關閉彈幕顯示（client 本機設定）。
export const DANMAKU_MAX_LENGTH = 60;
export const DANMAKU_RATE_LIMIT = { maxMessages: 3, windowMs: 10_000 };

/** 驗證彈幕文字：去控制字元/換行、壓空白、限長。回傳 { ok, text } 或錯誤。 */
export function sanitizeDanmakuText(raw) {
  if (typeof raw !== 'string') return { ok: false, error: '彈幕格式錯誤' };
  const text = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return { ok: false, error: '彈幕不能是空的' };
  if ([...text].length > DANMAKU_MAX_LENGTH) {
    return { ok: false, error: `彈幕太長（上限 ${DANMAKU_MAX_LENGTH} 字）` };
  }
  return { ok: true, text };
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
export function rateAllowed(times, now = Date.now(), limit = CHAT_RATE_LIMIT) {
  const cutoff = now - limit.windowMs;
  while (times.length && times[0] <= cutoff) times.shift();
  if (times.length >= limit.maxMessages) return false;
  times.push(now);
  return true;
}

export function chatRateAllowed(times, now = Date.now()) {
  return rateAllowed(times, now, CHAT_RATE_LIMIT);
}

/** 觀戰彈幕/表情限頻（比聊天嚴，見 DANMAKU_RATE_LIMIT）。 */
export function danmakuRateAllowed(times, now = Date.now()) {
  return rateAllowed(times, now, DANMAKU_RATE_LIMIT);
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
 * 訊息 id 全面保證（批次66）：任何進歷史/廣播的訊息都必有非空
 * 字串 id，未讀計算（批次65）與檢舉/去重才不會退化。已有合法
 * id 原樣保留（截 64 字）；缺 id 的舊資料以內容雜湊產生
 * legacy_ id，並在 existingIds 內避開碰撞（同內容同時間的兩則
 * 會拿到不同 id，不會被去重誤刪）。
 */
export function ensureMessageId(message, existingIds = []) {
  const raw = message && typeof message.id === 'string' ? message.id.trim() : '';
  if (raw) return raw.slice(0, 64);
  const taken = new Set((Array.isArray(existingIds) ? existingIds : []).map((v) => String(v)));
  const seed = `${message?.nickname || ''}|${message?.text || ''}|${message?.at || ''}`;
  let h = 5381;
  for (let i = 0; i < seed.length; i++) h = ((h << 5) + h + seed.charCodeAt(i)) >>> 0;
  const base = `legacy_${h.toString(36)}`;
  let candidate = base;
  for (let n = 2; taken.has(candidate); n++) candidate = `${base}_${n}`;
  return candidate;
}

/**
 * 把一則大廳訊息加入歷史（純函式，不修改輸入）：
 * 訊息形狀 { id, nickname, text, at }；同 id 去重（廣播與歷史補送
 * 可能重疊），超過上限刪最舊。壞訊息（無 text）直接忽略。
 * 缺 id 時先補 legacy_ id（ensureMessageId）再加入，歷史內
 * 每則必有 id。
 */
export function appendLobbyMessage(history, message, limit = LOBBY_CHAT_HISTORY_LIMIT) {
  const list = Array.isArray(history) ? history : [];
  if (!message || typeof message.text !== 'string' || !message.text) return [...list];
  if (message.id && list.some((m) => m.id === message.id)) return [...list];
  const cap = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : LOBBY_CHAT_HISTORY_LIMIT;
  const withId = { ...message, id: ensureMessageId(message, list.map((m) => m?.id)) };
  return [...list, withId].slice(-cap);
}

/**
 * 清理一則大廳訊息（server 廣播/歷史、client 顯示共用）；不合法回 null。
 * 回傳必有 id（批次66）：缺 id 補 legacy_ id；傳入 existingIds
 * （目前歷史的 id 清單）時保證不與既有訊息碰撞——server 重啟後
 * 序號歸零、同毫秒產生的 id 也不會撞掉舊訊息。
 */
export function sanitizeLobbyMessage(raw, existingIds = []) {
  if (!raw || typeof raw !== 'object') return null;
  const checked = sanitizeChatText(raw.text);
  if (!checked.ok) return null;
  const nickname = typeof raw.nickname === 'string' && raw.nickname.trim()
    ? raw.nickname.trim().slice(0, 24) : '匿名玩家';
  const at = Number.isFinite(raw.at) && raw.at > 0 ? Math.floor(raw.at) : Date.now();
  const taken = new Set((Array.isArray(existingIds) ? existingIds : []).map((v) => String(v)));
  let id = ensureMessageId({ id: raw.id, nickname, text: checked.text, at }, existingIds);
  if (taken.has(id)) id = ensureMessageId({ nickname, text: checked.text, at }, existingIds);
  return { id, nickname, text: checked.text, at };
}

// ---- 大廳檢舉/靜音（批次11）----
// 檢舉：server 累計不同檢舉者，達門檻自動隱藏訊息（無人工審核後台）。
// 靜音：client 本機依暱稱靜音（localStorage），被靜音者訊息不顯示，
// 對方不會知道；暱稱可改名繞過，屬輕量防騷擾、非封鎖。
export const LOBBY_REPORT_HIDE_THRESHOLD = 3;
export const LOBBY_MUTE_KEY = 'bs_lobby_muted_v1';
export const MAX_LOBBY_MUTED = 100;

export function sanitizeMutedNicknames(raw) {
  return [...new Set((Array.isArray(raw) ? raw : [])
    .filter((n) => typeof n === 'string' && n.trim())
    .map((n) => n.trim().slice(0, 24)))].slice(-MAX_LOBBY_MUTED);
}

export function loadMutedNicknames(storage) {
  try {
    const s = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    return sanitizeMutedNicknames(JSON.parse(s?.getItem(LOBBY_MUTE_KEY) || '[]'));
  } catch { return []; }
}

export function saveMutedNicknames(list, storage) {
  const clean = sanitizeMutedNicknames(list);
  try {
    const s = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    s?.setItem(LOBBY_MUTE_KEY, JSON.stringify(clean));
  } catch { /* 配額滿：靜音只在本次有效 */ }
  return clean;
}

/** 切換靜音某暱稱，回傳新清單。 */
export function toggleMutedNickname(list, nickname) {
  const name = String(nickname || '').trim().slice(0, 24);
  if (!name) return sanitizeMutedNicknames(list);
  const clean = sanitizeMutedNicknames(list);
  return clean.includes(name) ? clean.filter((n) => n !== name) : [...clean, name].slice(-MAX_LOBBY_MUTED);
}

export function isLobbyMessageMuted(message, mutedList, myNickname = '') {
  const name = message?.nickname || '';
  if (!name || name === myNickname) return false; // 自己的訊息永遠顯示
  return sanitizeMutedNicknames(mutedList).includes(name);
}
