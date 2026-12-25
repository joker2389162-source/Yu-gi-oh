// 連線對戰的 client 端。純轉發使用者操作到自架的 WebSocket 伺服器，
// 畫面呈現用的狀態一律以伺服器回傳的 state 為準（伺服器是權威端）。
//
// 連線狀態橫幅（批次6）：斷線/重連/對手斷線不再只跳 alert，改成盤面上方
// 持續顯示的狀態橫幅，文字由 reconnectBanner 純函式產生（可單元測試）。
// status: 'reconnecting' | 'reconnected' | 'failed' |
//         'opponent-disconnected' | 'opponent-reconnected' | null
export function reconnectBanner(status, detail = {}) {
  switch (status) {
    case 'reconnecting': {
      const attempt = detail.attempt ? `（第 ${detail.attempt}/${detail.maxAttempts || 5} 次）` : '';
      return { kind: 'warn', text: `🔌 連線中斷，自動重連中${attempt}…對局會保留，請不要關閉頁面。` };
    }
    case 'reconnected':
      return { kind: 'ok', text: '✅ 已重連，回到對局。' };
    case 'failed':
      return { kind: 'bad', text: '❌ 連線中斷且自動重連失敗。請確認網路後，回對戰選單按「回到上一場連線對局」再試；對局在伺服器保留約 10 分鐘。' };
    case 'opponent-disconnected': {
      const mins = Math.max(1, Math.round((detail.graceMs || 600000) / 60000));
      return { kind: 'warn', text: `⏳ 對手斷線了，等待對手重連中（約 ${mins} 分鐘內可回來，逾時判對手棄權）。` };
    }
    case 'opponent-reconnected':
      return { kind: 'ok', text: '✅ 對手已重連，繼續對局。' };
    default:
      return null;
  }
}
// ---- 好友房間邀請連結（批次9）----
// 房號產生 ?room=XXXX 邀請 URL，朋友點開直接帶入加入流程（playUI 解析
// 參數、切到對戰分頁、預填房號並顯示邀請橫幅，按加入才真的進房——
// 不自動加入，避免用錯牌組/誤點連結就開局）。純函式可單元測試。

/** 房號正規化：去空白、轉大寫；不合法（非 4–6 碼英數）回 null。 */
export function normalizeRoomCode(raw) {
  const code = String(raw ?? '').trim().toUpperCase();
  return /^[A-Z0-9]{4,6}$/.test(code) ? code : null;
}

/**
 * 房號 -> 邀請 URL。baseUrl 可傳 location.href 或任意字串；
 * 保留既有路徑、清掉舊的 room 參數與 hash。不合法房號回 null。
 */
export function buildRoomInviteUrl(code, baseUrl, { spectate = false } = {}) {
  const normalized = normalizeRoomCode(code);
  if (!normalized) return null;
  try {
    const url = new URL(baseUrl || 'http://localhost/client/index.html');
    url.searchParams.set('room', normalized);
    if (spectate) url.searchParams.set('spectate', '1');
    else url.searchParams.delete('spectate');
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}

/** 從完整 URL 或 ?a=b 查詢字串解析邀請房號；沒有/不合法回 null。 */
export function parseRoomInvite(input) {
  if (!input || typeof input !== 'string') return null;
  try {
    const url = new URL(input, 'http://localhost/');
    return normalizeRoomCode(url.searchParams.get('room'));
  } catch {
    return null;
  }
}

// ---- 房間密碼（批次23 加入＋批次24 觀戰）----
// 建房可設 4–16 字元密碼（選填），加入與觀戰密碼房都須帶正確
// 密碼（批次24 起知房號不能再免費觀戰）；伺服器只存雜湊、不
// 回傳明文。rejoin 用 token 不需密碼。
export const ROOM_PASSWORD_MIN_LENGTH = 4;
export const ROOM_PASSWORD_MAX_LENGTH = 16;

/** 密碼正規化：非字串回 ''，字串去頭尾空白（與伺服器一致）。 */
export function normalizeRoomPassword(raw) {
  return typeof raw === 'string' ? raw.trim() : '';
}

/** 空字串＝不設密碼（合法）；有值時須 4–16 字元。 */
export function isValidRoomPassword(raw) {
  const password = normalizeRoomPassword(raw);
  if (!password) return true;
  const len = [...password].length;
  return len >= ROOM_PASSWORD_MIN_LENGTH && len <= ROOM_PASSWORD_MAX_LENGTH;
}

export class NetClient {
  constructor(url) {
    this.url = url;
    this.ws = null;
    this.handlers = { state: [], error: [], room_created: [], joined: [], rejoined: [], opponent_joined: [], opponent_left: [], opponent_disconnected: [], opponent_reconnected: [], rematch_waiting: [], rematch_requested: [], rematch_declined: [], rematch_started: [], chat: [], emote: [], queue_joined: [], queue_left: [], match_found: [], lobby_info: [], lobby_chat: [], lobby_chat_history: [], lobby_chat_reported: [], lobby_chat_removed: [], spectator_joined: [], spectator_left: [], spectator_count: [], spectator_rematch: [], danmaku: [], spectator_emote: [], room_closed: [], tourn_state: [], tourn_match: [], tourn_left: [], push_result: [], friend_presence: [], friend_presence_update: [], friend_challenge: [], friend_challenge_result: [], open: [], close: [] };
  }

  on(type, cb) {
    (this.handlers[type] || (this.handlers[type] = [])).push(cb);
  }

  _emit(type, payload) {
    for (const cb of this.handlers[type] || []) cb(payload);
  }

  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.url);
      this.ws.onopen = () => {
        this._emit('open');
        resolve();
      };
      this.ws.onerror = (e) => reject(e);
      this.ws.onclose = () => this._emit('close');
      this.ws.onmessage = (ev) => {
        let msg;
        try {
          msg = JSON.parse(ev.data);
        } catch {
          return;
        }
        this._emit(msg.type, msg);
      };
    });
  }

  send(obj) {
    this.ws.send(JSON.stringify(obj));
  }

  // password（批次23，選填）：4–16 字元，空字串＝不設密碼；
  // 只在有值時帶欄位，舊伺服器忽略未知欄位、向後相容。
  // room_created 回傳 hasPassword（不回密碼/雜湊）。
  createRoom(deck, { isPublic = false, nickname = '', friendId = '', password = '', spectatorSeeHands = false, chapter = 'none' } = {}) {
    const msg = { type: 'create_room', deck, public: isPublic === true, nickname, friendId };
    if (spectatorSeeHands === true) msg.spectatorSeeHands = true; // 批次94
    if (chapter && chapter !== 'none') msg.chapter = chapter; // 批次96 篇章限制
    const cleaned = normalizeRoomPassword(password);
    if (cleaned) msg.password = cleaned;
    this.send(msg);
  }

  // 隨機配對（排位）：帶本機段位分，伺服器優先配接近分數者（rank.js）。
  queueJoin(deck, nickname = '', rating = 0, friendId = '') {
    this.send({ type: 'queue_join', deck, nickname, rating, friendId });
  }

  queueLeave() {
    try { this.send({ type: 'queue_leave' }); } catch { /* ignore */ }
  }

  // 大廳訂閱可帶暱稱（大廳聊天顯示用，profile.js 的暱稱）。
  lobbySubscribe(nickname = '') {
    this.send({ type: 'lobby_subscribe', nickname });
  }

  // 大廳公開聊天：需先 lobbySubscribe；server 廣播含自己，client 不本地回顯。
  lobbyChat(text, nickname = '') {
    this.send({ type: 'lobby_chat', text, nickname });
  }

  lobbyChatReport(messageId, reason = '') {
    this.send({ type: 'lobby_chat_report', messageId, reason });
  }

  lobbyUnsubscribe() {
    try { this.send({ type: 'lobby_unsubscribe' }); } catch { /* ignore */ }
  }

  // ---- 好友系統（批次16）：在線登記＋挑戰信令（friends.js）----
  // 登記自己的好友 ID 與好友 ID 清單，server 回 friend_presence（誰在線），
  // 之後上下線以 friend_presence_update 通知；挑戰送 friend_challenge，
  // 對方在線即時收到（含房號），自己收到 friend_challenge_result。
  friendPresence({ friendId, nickname = '', friendIds = [] } = {}) {
    try {
      this.send({ type: 'friend_presence', friendId, nickname, friendIds });
    } catch { /* 連線未開時略過，重連後會重新登記 */ }
  }

  friendChallenge(toFriendId, roomCode) {
    this.send({ type: 'friend_challenge', toFriendId, roomCode });
  }

  // password（批次23）：尾參數字串，或 options 物件 { password }。
  // 密碼房沒帶/帶錯，伺服器回 error（'此房間需要密碼'／
  // '房間密碼錯誤'；同連線連錯 5 次暫時拒絕）。
  joinRoom(code, deck, nickname = '', friendId = '', password = '') {
    const raw = password && typeof password === 'object' ? password.password : password;
    const msg = { type: 'join_room', code, deck, nickname, friendId };
    const cleaned = normalizeRoomPassword(raw);
    if (cleaned) msg.password = cleaned;
    this.send(msg);
  }

  // rejoin 用 token 驗證，不需房間密碼（批次23）。
  rejoinRoom(code, token, nickname = '', friendId = '') {
    this.send({ type: 'rejoin_room', code, token, nickname, friendId });
  }

  // 觀戰：唯讀加入房間（雙方手牌由伺服器遮蔽；不能操作，可看聊天，
  // 可送彈幕/觀戰表情，見下方 danmaku/spectatorEmote）。
  // password（批次24）：尾參數字串，或 options 物件 { password }，
  // 同 joinRoom 模式。密碼房沒帶/帶錯，伺服器回 error
  // （'此房間需要密碼才能觀戰'／'房間密碼錯誤，無法觀戰'；與加入
  // 共用限流，同連線連錯 5 次暫時拒絕）。無密碼房不帶欄位。
  spectateRoom(code, nickname = '', password = '') {
    const raw = password && typeof password === 'object' ? password.password : password;
    const msg = { type: 'spectate_room', code, nickname };
    const cleaned = normalizeRoomPassword(raw);
    if (cleaned) msg.password = cleaned;
    this.send(msg);
  }

  leaveSpectate() {
    try { this.send({ type: 'leave_spectate' }); } catch { /* ignore */ }
  }

  leaveRoom() {
    try { this.send({ type: 'leave_room' }); } catch { /* ignore */ }
  }

  action(name, payload = {}) {
    this.send({ type: 'action', name, payload });
  }

  chat(text) {
    this.send({ type: 'chat', text });
  }

  emote(emoteId) {
    this.send({ type: 'emote', emoteId });
  }

  // 觀戰彈幕/表情（批次17）：僅觀戰中可送，server 廣播給同房玩家+觀戰者
  // （含自己，client 不本地回顯）；限長 60 字、10 秒最多 3 則（共用視窗）。
  danmaku(text) {
    this.send({ type: 'danmaku', text });
  }

  spectatorEmote(emoteId) {
    this.send({ type: 'spectator_emote', emoteId });
  }

  // 投降（server 驗證對局未結束後判對手獲勝）。UI 端要先跳確認。
  surrender() {
    this.action('surrender');
  }

  // 再戰一場：對局結束後雙方都送 rematch 才開新局（server 交換先後攻）。
  rematch() {
    this.send({ type: 'rematch' });
  }

  rematchDecline() {
    try { this.send({ type: 'rematch_decline' }); } catch { /* ignore */ }
  }

  // ---- 線上錦標賽房（批次13）：錦標賽連線與對戰房連線分開，
  // 輪到自己時 server 送 tourn_match {code, token, playerIndex}，
  // client 以既有 rejoin_room 流程（bs_online_session）進對戰房。----
  tournCreate(deck, nickname = '', difficulty = 'normal') {
    this.send({ type: 'tourn_create', deck, nickname, difficulty });
  }

  tournJoin(code, deck, nickname = '') {
    this.send({ type: 'tourn_join', code, deck, nickname });
  }

  tournReady(ready) {
    this.send({ type: 'tourn_ready', ready: !!ready });
  }

  tournStart() {
    this.send({ type: 'tourn_start' });
  }

  tournLeave() {
    try { this.send({ type: 'tourn_leave' }); } catch { /* ignore */ }
  }

  tournRejoin(code, token) {
    this.send({ type: 'tourn_rejoin', code, token });
  }

  // ---- Web Push（批次13）：reqId 對應 push_result，Promise 化 ----
  pushRequest(type, payload = {}) {
    const reqId = `push_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('推播伺服器回應逾時')), 10000);
      const handler = (msg) => {
        if (msg.reqId !== reqId) return;
        clearTimeout(timer);
        const list = this.handlers.push_result || [];
        const i = list.indexOf(handler);
        if (i !== -1) list.splice(i, 1);
        resolve(msg);
      };
      this.on('push_result', handler);
      try {
        this.send({ type, reqId, ...payload });
      } catch (err) {
        clearTimeout(timer);
        reject(err);
      }
    });
  }

  pushConfig() { return this.pushRequest('push_config'); }
  pushSubscribe(subscription, notifyTime, timezone) {
    return this.pushRequest('push_subscribe', { subscription, notifyTime, timezone });
  }
  pushUnsubscribe(endpoint) { return this.pushRequest('push_unsubscribe', { endpoint }); }
  pushDoneToday(endpoint, dateKey) {
    return this.pushRequest('push_done_today', { endpoint, dateKey });
  }
  pushTest(endpoint) { return this.pushRequest('push_test', { endpoint }); }
}
