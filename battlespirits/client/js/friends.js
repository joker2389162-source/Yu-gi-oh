// 好友系統（批次16）：本機好友碼＋好友列表＋挑戰房間連結＋線上在線/挑戰通知。
//
// 好友碼格式：BSF1.<base64url(暱稱)>.<6 碼隨機 ID>.<2 碼校驗>
// - 隨機 ID 一次產生後存 localStorage（bs_friend_identity_v1）保持穩定，
//   暱稱改了只換碼裡的暱稱段，ID 不變——好友那邊存的 ID 仍對得上，
//   在線狀態/挑戰信令都以 ID 為鍵，不因改名失效。
// - 校驗碼擋打錯字；解析可從整段分享文字或 ?friend= 連結裡撈出好友碼。
// - 好友列表存 localStorage（bs_friends_v1，上限 100），可刪、可改備註；
//   批次17 起隨同步碼 profile 雲端備份（聯集合併、刪除墓碑傳播，見
//   shared/engine/profileSync.js friends 欄位）。注意：同步的是好友
//   列表，不含自己的好友身分 ID——換裝置還原列表後自己的好友碼是新
//   裝置產生的那組，要把新碼傳給朋友重新加（在線/挑戰以新 ID 為準）。
// - 好友對戰戰績（批次17）：線上對局結束時戰績紀錄附對手好友 ID/暱稱
//   （playUI 寫入 matchRecords），面板依 ID（優先）或暱稱（無 ID 的
//   紀錄）彙總每位好友的勝敗；舊紀錄沒有對手欄位，不計入。
// - 挑戰：選牌組→用既有 create_room 建私人房→產生 ?room=XXXX&friend=自己好友碼
//   的邀請連結複製/分享；好友在線時另走伺服器信令即時通知（friend_challenge），
//   對方點「接受挑戰」開邀請連結選牌組加入（不自動加入，避免用錯牌組）。
//   建房連線交接沿用錦標賽模式：寫 bs_online_session 後切對戰分頁按
//   「回到上一場連線對局」rejoin 進房等待（舊連線由伺服器在 rejoin 時關閉）。
// - 在線狀態：背景一條 WebSocket 向伺服器登記自己的 ID 與好友 ID 清單，
//   伺服器只回報「清單內誰在線」並在上下線時通知（見 server/src/index.js）。
//   限制：沒有帳號驗證，好友碼本身就是公開識別碼——知道碼的人能冒名
//   顯示在線或收到挑戰通知（挑戰仍要手動點接受才進房）；要換碼用
//   「換新好友碼」重新產生 ID（舊好友需重新加）。離線/關頁面就收不到通知，
//   挑戰連結仍可經任何通訊軟體傳送。
// 純函式（好友碼/列表 CRUD/連結）與 DOM 分離，storage 可注入，方便 Node 測試。
import { friendRoomGuide } from './batch56Ux.js'; // 批次56 好友/房間引導
import { nicknameFriendGuide } from './batch64Ux.js'; // 批次64 暱稱/好友碼引導
import { NetClient, buildRoomInviteUrl, normalizeRoomCode } from './netClient.js';
import { savedOrDefaultServerUrl } from './serverUrl.js';
import { sanitizeFriendsSync } from '../../shared/engine/profileSync.js';
import { loadMatchRecords } from './matchRecords.js';
import { equippedWeeklyReward } from './weeklyPass.js';

export const FRIEND_IDENTITY_KEY = 'bs_friend_identity_v1';
export const FRIENDS_KEY = 'bs_friends_v1';
export const FRIEND_TOMBSTONES_KEY = 'bs_friend_tombstones_v1'; // 雲端同步刪除墓碑
export const MAX_FRIENDS = 100;
export const FRIEND_CODE_PREFIX = 'BSF1';
// 去掉易混淆字元（0/O、1/I/L）的隨機 ID 字元集。
const ID_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const FRIEND_ID_PATTERN = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/;

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** 暱稱/備註清理：去控制字元與 HTML 特殊字元、壓空白、限長。 */
export function sanitizeFriendText(raw, maxLength = 16) {
  return String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f<>&"']/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function base64UrlEncode(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(encoded) {
  const padded = encoded.replace(/-/g, '+').replace(/_/g, '/')
    + '='.repeat((4 - (encoded.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function checksumOf(nicknameSegment, id) {
  const s = `${FRIEND_CODE_PREFIX}.${nicknameSegment}.${id}`;
  let h1 = 0;
  let h2 = 7;
  for (let i = 0; i < s.length; i++) {
    h1 = (h1 * 31 + s.charCodeAt(i)) >>> 0;
    h2 = (h2 * 17 + s.charCodeAt(i) * (i + 1)) >>> 0;
  }
  return ID_ALPHABET[h1 % ID_ALPHABET.length] + ID_ALPHABET[h2 % ID_ALPHABET.length];
}

/** 產生 6 碼隨機好友 ID。rng 可注入（回傳 [0,1)），預設 crypto。 */
export function generateFriendId(rng) {
  let id = '';
  if (typeof rng === 'function') {
    for (let i = 0; i < 6; i++) {
      id += ID_ALPHABET[Math.min(ID_ALPHABET.length - 1, Math.floor(rng() * ID_ALPHABET.length))];
    }
    return id;
  }
  const buf = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(buf);
  else for (let i = 0; i < 6; i++) buf[i] = Math.floor(Math.random() * 256);
  for (const b of buf) id += ID_ALPHABET[b % ID_ALPHABET.length];
  return id;
}

/** 暱稱＋ID 組好友碼；暱稱空時用「玩家」，ID 不合法回 null。 */
export function buildFriendCode(nickname, id) {
  const cleanId = String(id ?? '').trim().toUpperCase();
  if (!FRIEND_ID_PATTERN.test(cleanId)) return null;
  const name = sanitizeFriendText(nickname) || '玩家';
  const segment = base64UrlEncode(name);
  return `${FRIEND_CODE_PREFIX}.${segment}.${cleanId}.${checksumOf(segment, cleanId)}`;
}

/**
 * 解析好友碼：接受純碼、整段分享文字或含 ?friend= 的連結。
 * 回傳 { code, id, nickname }，不合法/校驗不過回 null。
 */
export function parseFriendCode(input) {
  if (!input || typeof input !== 'string') return null;
  let text = input.trim();
  // 連結形式：先撈 friend 參數（撈不到再從全文找碼）。
  try {
    const url = new URL(text, 'http://localhost/');
    const fromParam = url.searchParams.get('friend');
    if (fromParam) text = fromParam;
  } catch { /* 不是 URL 就當純文字處理 */ }
  const match = text.match(/BSF1\.([A-Za-z0-9_-]{1,64})\.([A-Za-z0-9]{6})\.([A-Za-z0-9]{2})/i);
  if (!match) return null;
  const [, segment, rawId, rawCheck] = match;
  const id = rawId.toUpperCase();
  if (!FRIEND_ID_PATTERN.test(id)) return null;
  if (checksumOf(segment, id) !== rawCheck.toUpperCase()) return null;
  let nickname;
  try {
    nickname = sanitizeFriendText(base64UrlDecode(segment));
  } catch {
    return null;
  }
  if (!nickname) return null;
  return { code: buildFriendCode(nickname, id), id, nickname };
}

/** 自己的好友身分：ID 穩定保存，碼隨目前暱稱重組。 */
export function ensureOwnFriendIdentity({ nickname = '', storage = defaultStorage(), rng, now = Date.now() } = {}) {
  let identity = null;
  try {
    const parsed = JSON.parse(storage?.getItem(FRIEND_IDENTITY_KEY) || 'null');
    if (parsed && FRIEND_ID_PATTERN.test(String(parsed.id || ''))) identity = parsed;
  } catch { /* 壞資料就重新產生 */ }
  if (!identity) {
    identity = { id: generateFriendId(rng), createdAt: now };
    try { storage?.setItem(FRIEND_IDENTITY_KEY, JSON.stringify(identity)); } catch { /* 存不了就本次有效 */ }
  }
  const name = sanitizeFriendText(nickname) || '玩家';
  return { id: identity.id, code: buildFriendCode(name, identity.id), nickname: name, createdAt: identity.createdAt || now };
}

/** 換新好友 ID（舊碼作廢，好友需重新加）。 */
export function regenerateOwnFriendIdentity({ nickname = '', storage = defaultStorage(), rng, now = Date.now() } = {}) {
  try { storage?.removeItem(FRIEND_IDENTITY_KEY); } catch { /* ignore */ }
  return ensureOwnFriendIdentity({ nickname, storage, rng, now });
}

function sanitizeFriendEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const parsed = parseFriendCode(typeof raw.code === 'string' ? raw.code : '');
  const id = FRIEND_ID_PATTERN.test(String(raw.id || '')) ? String(raw.id) : parsed?.id;
  if (!id) return null;
  const nickname = sanitizeFriendText(raw.nickname) || parsed?.nickname || '玩家';
  return {
    id,
    code: buildFriendCode(nickname, id),
    nickname,
    note: sanitizeFriendText(raw.note, 40),
    addedAt: Number.isFinite(raw.addedAt) ? raw.addedAt : 0,
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0,
  };
}

/** 讀好友列表（依加入時間排序，壞資料自動濾掉、ID 去重）。 */
export function loadFriends(storage = defaultStorage()) {
  try {
    const parsed = JSON.parse(storage?.getItem(FRIENDS_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    const byId = new Map();
    for (const raw of parsed) {
      const entry = sanitizeFriendEntry(raw);
      if (entry && !byId.has(entry.id)) byId.set(entry.id, entry);
    }
    return [...byId.values()].sort((a, b) => a.addedAt - b.addedAt).slice(0, MAX_FRIENDS);
  } catch {
    return [];
  }
}

function saveFriends(friends, storage) {
  try {
    storage?.setItem(FRIENDS_KEY, JSON.stringify(friends.slice(0, MAX_FRIENDS)));
    return true;
  } catch {
    return false;
  }
}

/** 讀好友刪除墓碑 [{ id, deletedAt }]（雲端同步傳播刪除用，批次17）。 */
export function loadFriendTombstones(storage = defaultStorage()) {
  try {
    const parsed = JSON.parse(storage?.getItem(FRIEND_TOMBSTONES_KEY) || '[]');
    return sanitizeFriendsSync({ list: [], tombstones: parsed }).tombstones;
  } catch {
    return [];
  }
}

function saveFriendTombstones(tombstones, storage) {
  try {
    storage?.setItem(FRIEND_TOMBSTONES_KEY, JSON.stringify(tombstones));
    return true;
  } catch {
    return false; // 墓碑存不下只影響跨裝置刪除傳播
  }
}

/**
 * 加好友：輸入好友碼（或含碼的分享文字/連結）＋選填備註。
 * 已存在同 ID 時更新暱稱/碼/備註並回 duplicate:true，不重複新增。
 */
export function addFriend(input, { note = '', ownId = '', storage = defaultStorage(), now = Date.now() } = {}) {
  const parsed = parseFriendCode(typeof input === 'string' ? input : '');
  if (!parsed) return { ok: false, error: '好友碼格式不正確，請確認整串複製完整（BSF1. 開頭）。' };
  if (ownId && parsed.id === ownId) return { ok: false, error: '這是你自己的好友碼，不能加自己。' };
  const friends = loadFriends(storage);
  const existing = friends.find((f) => f.id === parsed.id);
  const cleanNote = sanitizeFriendText(note, 40);
  if (existing) {
    existing.nickname = parsed.nickname;
    existing.code = parsed.code;
    if (cleanNote) existing.note = cleanNote;
    existing.updatedAt = now;
    saveFriends(friends, storage);
    return { ok: true, duplicate: true, friend: existing, friends };
  }
  if (friends.length >= MAX_FRIENDS) return { ok: false, error: `好友已達上限 ${MAX_FRIENDS} 人，請先刪除不用的好友。` };
  const friend = {
    id: parsed.id, code: parsed.code, nickname: parsed.nickname,
    note: cleanNote, addedAt: now, updatedAt: now,
  };
  friends.push(friend);
  saveFriends(friends, storage);
  // 刪除後重新加：清掉舊墓碑，同步時不會被自己的刪除紀錄又刪掉。
  const tombstones = loadFriendTombstones(storage).filter((t) => t.id !== parsed.id);
  saveFriendTombstones(tombstones, storage);
  return { ok: true, duplicate: false, friend, friends };
}

/** 刪好友並寫墓碑（同步時傳播刪除到其他裝置）。回傳是否真的刪到。 */
export function removeFriend(id, storage = defaultStorage(), now = Date.now()) {
  const friends = loadFriends(storage);
  const next = friends.filter((f) => f.id !== id);
  if (next.length === friends.length) return false;
  saveFriends(next, storage);
  const tombstones = loadFriendTombstones(storage).filter((t) => t.id !== id);
  tombstones.push({ id, deletedAt: now });
  saveFriendTombstones(tombstones.slice(-200), storage);
  return true;
}

/** 同步用好友 payload（profileSync friends 形狀）：列表＋刪除墓碑。 */
export function exportFriendsSyncPayload(storage = defaultStorage()) {
  return sanitizeFriendsSync({
    list: loadFriends(storage).map((f) => ({
      id: f.id, nickname: f.nickname, note: f.note,
      addedAt: f.addedAt, updatedAt: f.updatedAt,
    })),
    tombstones: loadFriendTombstones(storage),
  });
}

/**
 * 把雲端合併後的好友列表寫回本機（同步碼下載/上傳回傳走這裡）：
 * 好友碼由暱稱+ID 重組；墓碑一併保存，之後上傳不會把已刪好友復活。
 * 回傳寫回的好友陣列（含 code）。
 */
export function replaceFriendsFromSync(friendsSync, storage = defaultStorage()) {
  const clean = sanitizeFriendsSync(friendsSync);
  const friends = clean.list.map((f) => ({ ...f, code: buildFriendCode(f.nickname, f.id) }));
  saveFriends(friends, storage);
  saveFriendTombstones(clean.tombstones, storage);
  return friends;
}

/**
 * 好友對戰戰績彙總（純函式）：records 為戰績陣列，friends 為好友列表。
 * 對手以 opponentFriendId 對好友 ID（優先）；紀錄沒有 ID 時退回
 * opponentNickname 與好友暱稱完全相同才計（暱稱可重複/可改名，屬
 * 輔助判定，UI 文案有說明）。只算有勝負視角的紀錄。
 * 回傳 Map<friendId, { games, wins, losses, winRate, lastPlayedAt }>。
 */
export function computeFriendBattleStats(records, friends) {
  const stats = new Map((Array.isArray(friends) ? friends : []).map((f) => [f.id, {
    games: 0, wins: 0, losses: 0, winRate: null, lastPlayedAt: null,
  }]));
  const byNickname = new Map();
  for (const f of Array.isArray(friends) ? friends : []) {
    if (f.nickname && !byNickname.has(f.nickname)) byNickname.set(f.nickname, f.id);
  }
  for (const r of Array.isArray(records) ? records : []) {
    if (!r || (r.result !== 'win' && r.result !== 'loss')) continue;
    const friendId = (r.opponentFriendId && stats.has(r.opponentFriendId))
      ? r.opponentFriendId
      : (!r.opponentFriendId && r.opponentNickname
        ? byNickname.get(r.opponentNickname) : null);
    if (!friendId) continue;
    const s = stats.get(friendId);
    s.games++;
    if (r.result === 'win') s.wins++;
    else s.losses++;
    if (r.finishedAt && (!s.lastPlayedAt || r.finishedAt > s.lastPlayedAt)) {
      s.lastPlayedAt = r.finishedAt;
    }
  }
  for (const s of stats.values()) {
    s.winRate = s.games ? s.wins / s.games : null;
  }
  return stats;
}

/** 好友戰績一行字（面板顯示用）。 */
export function friendBattleStatsText(stats) {
  if (!stats || !stats.games) return '⚔️ 尚無對戰紀錄';
  return `⚔️ 對戰 ${stats.wins} 勝 ${stats.losses} 敗（勝率 ${Math.round(stats.winRate * 100)}%・共 ${stats.games} 場）`;
}

/** 改備註（空字串＝清除備註）。回傳更新後的好友或 null。 */
export function updateFriendNote(id, note, { storage = defaultStorage(), now = Date.now() } = {}) {
  const friends = loadFriends(storage);
  const friend = friends.find((f) => f.id === id);
  if (!friend) return null;
  friend.note = sanitizeFriendText(note, 40);
  friend.updatedAt = now;
  saveFriends(friends, storage);
  return friend;
}

/** 好友顯示名：有備註先顯示備註，暱稱不同時附上。 */
export function friendDisplayName(friend) {
  if (!friend) return '';
  if (friend.note && friend.note !== friend.nickname) return `${friend.note}（${friend.nickname}）`;
  return friend.note || friend.nickname || '玩家';
}

/** 挑戰邀請連結：既有 ?room= 機制＋自己的好友碼（對方點開可順便加你）。 */
export function buildChallengeLink({ roomCode, baseUrl, ownCode = '' } = {}) {
  const url = buildRoomInviteUrl(roomCode, baseUrl);
  if (!url) return null;
  const parsed = ownCode ? parseFriendCode(ownCode) : null;
  if (!parsed) return url;
  const u = new URL(url);
  u.searchParams.set('friend', parsed.code);
  return u.toString();
}

/** 分享好友碼的文字（附 ?friend= 連結，對方點開直接預填加好友）。 */
export function buildFriendShareText({ code, nickname = '', baseUrl = '' } = {}) {
  const parsed = parseFriendCode(code || '');
  if (!parsed) return '';
  const name = sanitizeFriendText(nickname) || parsed.nickname;
  let link = '';
  if (baseUrl) {
    try {
      const u = new URL(baseUrl);
      u.searchParams.delete('room');
      u.searchParams.set('friend', parsed.code);
      u.hash = '';
      link = `\n點開連結加好友：${u.toString()}`;
    } catch { /* baseUrl 不合法就只給碼 */ }
  }
  return `⚔️ Battle Spirits 好友碼（${name}）：${parsed.code}${link}`;
}

/** 挑戰分享文字。 */
export function buildChallengeShareText({ link, friendName = '', nickname = '' } = {}) {
  if (!link) return '';
  const to = sanitizeFriendText(friendName, 40);
  const from = sanitizeFriendText(nickname);
  return `⚔️ ${from ? `${from} ` : ''}邀請${to ? ` ${to} ` : '你'}來一場 Battle Spirits 對戰！點開連結選好牌組就能加入房間：${link}`;
}

// ---- 在線狀態 / 挑戰通知（背景 WebSocket，單例）----
const presence = {
  net: null,
  online: new Map(), // friendId -> nickname
  getNickname: () => '',
  storage: null,
  onPresenceChange: null,
  onChallenge: null,
  reconnectTimer: null,
  reconnectDelayMs: 3000,
  started: false,
};

export function friendPresenceOnline() {
  return new Map(presence.online);
}

function registerPresence() {
  if (!presence.net?.ws || presence.net.ws.readyState !== 1) return;
  const nickname = presence.getNickname() || '';
  const own = ensureOwnFriendIdentity({ nickname, storage: presence.storage || defaultStorage() });
  presence.net.friendPresence({
    friendId: own.id,
    nickname: own.nickname,
    friendIds: loadFriends(presence.storage || defaultStorage()).map((f) => f.id),
  });
}

/** 好友列表/暱稱變更後重新登記（在線清單跟著更新）。 */
export function refreshFriendPresence() {
  registerPresence();
}

function showChallengeToast(msg) {
  if (typeof document === 'undefined') return;
  const roomCode = normalizeRoomCode(msg.roomCode);
  if (!roomCode) return;
  document.querySelector('.friend-challenge-toast')?.remove();
  const link = buildChallengeLink({
    roomCode, baseUrl: location.href,
    ownCode: buildFriendCode(msg.fromNickname || '好友', msg.fromFriendId || '') || '',
  });
  const toast = document.createElement('div');
  toast.className = 'friend-challenge-toast';
  toast.setAttribute('role', 'alert');
  const from = sanitizeFriendText(msg.fromNickname) || '好友';
  toast.innerHTML = `<span>⚔️ <strong></strong> 挑戰你！房號 ${roomCode}</span>
    <a class="friend-challenge-accept" href="">接受挑戰</a>
    <button type="button" class="friend-challenge-dismiss">稍後</button>`;
  toast.querySelector('strong').textContent = from;
  toast.querySelector('.friend-challenge-accept').href = link || `?room=${roomCode}`;
  toast.querySelector('.friend-challenge-dismiss').onclick = () => toast.remove();
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 60000);
}

/**
 * 啟動在線登記（冪等）。沒有好友時不連線（省一條 WebSocket），
 * 加了好友後由面板呼叫 refresh/再次 start 補連。
 */
export function startFriendPresence({ getNickname, storage, onPresenceChange, onChallenge } = {}) {
  if (getNickname) presence.getNickname = getNickname;
  if (storage) presence.storage = storage;
  if (onPresenceChange) presence.onPresenceChange = onPresenceChange;
  if (onChallenge) presence.onChallenge = onChallenge;
  if (presence.net) {
    registerPresence();
    return presence.net;
  }
  const store = presence.storage || defaultStorage();
  if (!loadFriends(store).length) return null;
  presence.started = true;
  const net = new NetClient(savedOrDefaultServerUrl());
  presence.net = net;
  net.on('friend_presence', (msg) => {
    presence.online = new Map((msg.online || [])
      .filter((e) => e && FRIEND_ID_PATTERN.test(String(e.friendId || '')))
      .map((e) => [e.friendId, sanitizeFriendText(e.nickname)]));
    presence.onPresenceChange?.(friendPresenceOnline());
  });
  net.on('friend_presence_update', (msg) => {
    if (!FRIEND_ID_PATTERN.test(String(msg.friendId || ''))) return;
    if (msg.online) presence.online.set(msg.friendId, sanitizeFriendText(msg.nickname));
    else presence.online.delete(msg.friendId);
    presence.onPresenceChange?.(friendPresenceOnline());
  });
  net.on('friend_challenge', (msg) => {
    showChallengeToast(msg);
    presence.onChallenge?.(msg);
  });
  net.on('close', () => {
    if (presence.net !== net) return;
    presence.net = null;
    presence.online.clear();
    presence.onPresenceChange?.(friendPresenceOnline());
    if (!presence.started) return;
    // 斷線自動重連（退避上限 30 秒）；沒好友了就不再連。
    clearTimeout(presence.reconnectTimer);
    presence.reconnectTimer = setTimeout(() => {
      if (loadFriends(presence.storage || defaultStorage()).length) startFriendPresence();
    }, presence.reconnectDelayMs);
    presence.reconnectDelayMs = Math.min(30000, presence.reconnectDelayMs * 2);
  });
  net.connect()
    .then(() => {
      presence.reconnectDelayMs = 3000;
      registerPresence();
    })
    .catch(() => { /* 連不上就等 close 的重連排程（onerror 後會 close） */ });
  return net;
}

// ---- 好友面板 UI ----
function escHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

async function copyText(text, btn, doneLabel = '✅ 已複製') {
  try {
    await navigator.clipboard.writeText(text);
    if (btn) {
      const orig = btn.textContent;
      btn.textContent = doneLabel;
      setTimeout(() => { btn.textContent = orig; }, 1800);
    }
    return true;
  } catch {
    prompt('複製這串文字：', text);
    return false;
  }
}

async function shareText(text, title) {
  if (navigator.share) {
    try {
      await navigator.share({ title, text });
      return true;
    } catch {
      return false; // 使用者取消分享，不再跳複製
    }
  }
  return copyText(text, null);
}

/**
 * 初始化好友面板。
 * opts: { getNickname, getDecks, onEnterBattle, storage }
 * getDecks 回傳可挑戰牌組清單（自己的卡組＋預組）；onEnterBattle 沿用
 * 錦標賽交接（session 已寫好，切對戰分頁按 rejoin），回 false 表示要手動進房。
 */
export function initFriendsPanel(root, { getNickname = () => '', getDecks = () => [], onEnterBattle = () => false, storage = defaultStorage() } = {}) {
  if (!root) return null;
  let challenge = null; // { net, roomCode, token, link, friend, deck, entered }

  const ownIdentity = () => ensureOwnFriendIdentity({ nickname: getNickname(), storage });

  function render(statusText = '', statusKind = '') {
    // 在線狀態更新會觸發重畫，先保留輸入中/選取中的值，避免打字被洗掉。
    const prevAddCode = root.querySelector('#friend-add-code')?.value;
    const prevAddNote = root.querySelector('#friend-add-note')?.value;
    const prevDeckSel = root.querySelector('#friend-challenge-deck')?.value;
    const own = ownIdentity();
    const friends = loadFriends(storage);
    const battleStats = computeFriendBattleStats(loadMatchRecords(storage), friends);
    const equipped = equippedWeeklyReward(storage); // 每週獎勵軌裝備的頭像框/稱號
    const online = friendPresenceOnline();
    const decks = getDecks() || [];
    const prefill = parseFriendCode(typeof location !== 'undefined' ? location.href : '');
    root.innerHTML = `
      <div class="friends-panel">
        <div class="friends-head">👥 好友</div>
        <p class="hint-small friend-room-guide">${escHtml(friendRoomGuide({ friendCount: friends.length, online }))}</p>
        <p class="hint-small nickname-friend-guide">${escHtml(nicknameFriendGuide({ nickname: own.nickname, friendCount: friends.length, onlineCount: online.size }))}</p>
        <div class="friends-own">
          <div>${equipped ? `<span class="avatar-frame ${escHtml(equipped.frameClass)}" title="每週獎勵軌：${escHtml(equipped.title)}">${escHtml(equipped.badge)}</span> ` : ''}我的好友碼（暱稱「${escHtml(own.nickname)}」${equipped ? `・稱號「${escHtml(equipped.title)}」` : ''}）</div>
          <code class="friends-own-code">${escHtml(own.code)}</code>
          <div class="friends-row">
            <button type="button" id="friend-copy-code">📋 複製好友碼</button>
            <button type="button" id="friend-share-code">📤 分享好友碼</button>
            <button type="button" id="friend-regen-code" title="舊碼作廢，好友需重新加你">換新好友碼</button>
          </div>
          <p class="hint-small">把好友碼傳給朋友，對方在下方輸入就能加你；暱稱在對戰頁設定，改名後好友碼的暱稱段會跟著變、ID 不變。</p>
        </div>
        <div class="friends-add">
          <label>加好友
            <input id="friend-add-code" type="text" placeholder="貼上好友碼或分享連結（BSF1. 開頭）"
              value="${prefill && prefill.id !== own.id ? escHtml(prefill.code) : ''}" autocomplete="off" />
          </label>
          <label>備註（選填）
            <input id="friend-add-note" type="text" maxlength="40" placeholder="例如：小明" autocomplete="off" />
          </label>
          <button type="button" id="friend-add-btn">➕ 加好友</button>
        </div>
        <div class="friends-challenge-deck">
          <label>挑戰用牌組
            <select id="friend-challenge-deck">
              ${decks.map((d, i) => `<option value="${i}">${escHtml(d.name || d.id || `牌組 ${i + 1}`)}</option>`).join('')}
            </select>
          </label>
          ${decks.length ? '' : '<span class="hint-small">尚無可用牌組，先到卡組編輯建立或用預組。</span>'}
        </div>
        <div id="friends-status" class="deck-status ${escHtml(statusKind)}" ${statusText ? '' : 'hidden'}>${escHtml(statusText)}</div>
        <div id="friend-challenge-result"></div>
        <ul class="friends-list">
          ${friends.length ? friends.map((f) => `
            <li class="friend-item" data-friend-id="${escHtml(f.id)}">
              <span class="friend-presence ${online.has(f.id) ? 'online' : 'offline'}"
                title="${online.has(f.id) ? '在線（同一台伺服器）' : '離線或未開頁面'}">${online.has(f.id) ? '🟢' : '⚪'}</span>
              <span class="friend-name">${escHtml(friendDisplayName(f))}</span>
              <span class="friend-record">${escHtml(friendBattleStatsText(battleStats.get(f.id)))}</span>
              <span class="friend-code-small">${escHtml(f.code)}</span>
              <span class="friends-row">
                <button type="button" data-friend-challenge="${escHtml(f.id)}" ${decks.length ? '' : 'disabled'}>⚔️ 挑戰</button>
                <button type="button" data-friend-note="${escHtml(f.id)}">✏️ 備註</button>
                <button type="button" data-friend-remove="${escHtml(f.id)}">🗑️ 刪除</button>
              </span>
            </li>`).join('') : '<li class="hint-small">還沒有好友，把你的好友碼傳給朋友，或在上方輸入朋友的好友碼。</li>'}
        </ul>
        <p class="hint-small">🟢 在線＝對方正開著本頁並連上同一台伺服器，挑戰會即時跳通知；離線時把挑戰連結用任何通訊軟體傳過去也能加入。好友列表會隨同步碼雲端備份（在卡組編輯/戰績頁上傳同步，刪除也會同步到其他裝置）；但自己的好友碼不隨同步還原，換裝置後要把新碼傳給朋友重新加。對戰戰績依對手好友 ID 記錄（舊版對局沒有記錄對手，不計入）。</p>
      </div>`;
    if (prevAddCode) root.querySelector('#friend-add-code').value = prevAddCode;
    if (prevAddNote) root.querySelector('#friend-add-note').value = prevAddNote;
    if (prevDeckSel) root.querySelector('#friend-challenge-deck').value = prevDeckSel;
    bind();
    if (challenge) renderChallengeResult();
  }

  function setStatus(text, kind = '') {
    const el = root.querySelector('#friends-status');
    if (!el) return;
    el.hidden = !text;
    el.className = `deck-status ${kind}`;
    el.textContent = text;
  }

  function renderChallengeResult(extraText = '') {
    const box = root.querySelector('#friend-challenge-result');
    if (!box || !challenge) return;
    const friendName = friendDisplayName(challenge.friend);
    box.innerHTML = `
      <div class="friend-challenge-box">
        <div>⚔️ 已建立挑戰房 <strong>${escHtml(challenge.roomCode)}</strong>（對手：${escHtml(friendName)}）${extraText ? `　${escHtml(extraText)}` : ''}</div>
        <input id="friend-challenge-link" type="text" readonly value="${escHtml(challenge.link)}" aria-label="挑戰邀請連結" />
        <div class="friends-row">
          <button type="button" id="friend-challenge-copy">📋 複製連結</button>
          <button type="button" id="friend-challenge-share">📤 分享</button>
          <button type="button" id="friend-challenge-enter">🚪 進入房間等待</button>
          <button type="button" id="friend-challenge-cancel">取消挑戰</button>
        </div>
        <p class="hint-small">把連結傳給 ${escHtml(friendName)}，對方點開選好牌組就能加入；你按「進入房間等待」進對戰頁等對方。</p>
      </div>`;
    box.querySelector('#friend-challenge-copy').onclick = (e) => copyText(challenge.link, e.currentTarget, '✅ 已複製連結');
    box.querySelector('#friend-challenge-share').onclick = () => shareText(
      buildChallengeShareText({ link: challenge.link, friendName, nickname: getNickname() }),
      'Battle Spirits 挑戰邀請',
    );
    box.querySelector('#friend-challenge-enter').onclick = () => enterChallengeRoom();
    box.querySelector('#friend-challenge-cancel').onclick = () => cancelChallenge();
  }

  function enterChallengeRoom() {
    if (!challenge) return;
    try {
      localStorage.setItem('bs_online_session', JSON.stringify({
        url: challenge.url, code: challenge.roomCode, token: challenge.token,
        playerIndex: 0, myDeckName: challenge.deck?.name || null,
        myDeckId: challenge.deck?.id || null, ranked: false,
      }));
    } catch { /* 存不了 session 就靠手動輸入房號 */ }
    const ok = onEnterBattle();
    if (ok) {
      // 對戰頁 rejoin 後伺服器會關掉這條建房連線，這裡不要主動關（關了房就沒了）。
      challenge.entered = true;
      challenge = null;
      render('已進入挑戰房等待好友加入。', 'ok');
    } else {
      setStatus(`請切到「⚔️ 對戰」分頁，選連線對戰後按「回到上一場連線對局」進房（房號 ${challenge.roomCode}）。`, 'waiting');
    }
  }

  function cancelChallenge() {
    if (!challenge) return;
    try { challenge.net?.ws?.close(); } catch { /* ignore */ }
    challenge = null;
    render('已取消挑戰，房間已關閉。');
  }

  async function startChallenge(friend) {
    const decks = getDecks() || [];
    const sel = root.querySelector('#friend-challenge-deck');
    const deck = decks[Number(sel?.value || 0)];
    if (!deck) {
      setStatus('請先準備一副可用牌組再挑戰。', 'bad');
      return;
    }
    if (challenge) cancelChallenge();
    setStatus(`建立挑戰房中（對手：${friendDisplayName(friend)}）…`, 'waiting');
    const url = savedOrDefaultServerUrl();
    const net = new NetClient(url);
    const own = ownIdentity();
    try {
      const created = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('伺服器回應逾時')), 15000);
        net.on('room_created', (m) => { clearTimeout(timer); resolve(m); });
        net.on('error', (m) => { clearTimeout(timer); reject(new Error(m.message || '伺服器錯誤')); });
      });
      await net.connect();
      // 先登記身分，伺服器才接受挑戰信令（from 以登記的 ID 為準）。
      net.friendPresence({
        friendId: own.id, nickname: own.nickname,
        friendIds: loadFriends(storage).map((f) => f.id),
      });
      net.createRoom(deck, { isPublic: false, nickname: getNickname() });
      const m = await created;
      const link = buildChallengeLink({ roomCode: m.code, baseUrl: location.href, ownCode: own.code });
      challenge = { net, url, roomCode: m.code, token: m.token, link, friend, deck, entered: false };
      // 好友在線就即時通知；不在線也沒關係，連結照樣能傳。
      let deliveredText = '';
      const delivered = new Promise((resolve) => {
        const timer = setTimeout(() => resolve(null), 3000);
        net.on('friend_challenge_result', (r) => { clearTimeout(timer); resolve(r); });
      });
      net.friendChallenge(friend.id, m.code);
      net.on('opponent_joined', () => {
        if (challenge?.roomCode === m.code) renderChallengeResult('🎉 好友已加入，快進入房間開局！');
      });
      const result = await delivered;
      if (result?.delivered) deliveredText = '🟢 已即時通知在線的好友。';
      else if (result) deliveredText = '⚪ 好友目前不在線，請把連結傳給對方。';
      render('', '');
      renderChallengeResult(deliveredText);
    } catch (err) {
      try { net.ws?.close(); } catch { /* ignore */ }
      challenge = null;
      setStatus(`挑戰建房失敗：${err.message}（請確認連線伺服器可用、牌組合法）`, 'bad');
    }
  }

  function bind() {
    root.querySelector('#friend-copy-code').onclick = (e) => copyText(ownIdentity().code, e.currentTarget, '✅ 已複製好友碼');
    root.querySelector('#friend-share-code').onclick = () => shareText(
      buildFriendShareText({ code: ownIdentity().code, nickname: getNickname(), baseUrl: location.href }),
      'Battle Spirits 好友碼',
    );
    root.querySelector('#friend-regen-code').onclick = () => {
      if (!confirm('換新好友碼後，舊碼立即作廢，朋友需用新碼重新加你。在線通知也會換新 ID。確定要換嗎？')) return;
      regenerateOwnFriendIdentity({ nickname: getNickname(), storage });
      startFriendPresence({ getNickname, storage, onPresenceChange: () => render() });
      refreshFriendPresence();
      render('已換新好友碼，請把新碼傳給朋友。', 'ok');
    };
    root.querySelector('#friend-add-btn').onclick = () => {
      const codeInput = root.querySelector('#friend-add-code');
      const noteInput = root.querySelector('#friend-add-note');
      const result = addFriend(codeInput.value, {
        note: noteInput.value, ownId: ownIdentity().id, storage,
      });
      if (!result.ok) {
        setStatus(result.error, 'bad');
        return;
      }
      // 處理完清掉 URL 的 friend 參數，避免重新整理又預填。
      try {
        const u = new URL(location.href);
        if (u.searchParams.has('friend')) {
          u.searchParams.delete('friend');
          history.replaceState(null, '', u.toString());
        }
      } catch { /* ignore */ }
      startFriendPresence({ getNickname, storage, onPresenceChange: () => render() });
      refreshFriendPresence();
      render(result.duplicate
        ? `已更新好友「${friendDisplayName(result.friend)}」的資料。`
        : `已加入好友「${friendDisplayName(result.friend)}」。`, 'ok');
    };
    root.querySelectorAll('[data-friend-challenge]').forEach((btn) => {
      btn.onclick = () => {
        const friend = loadFriends(storage).find((f) => f.id === btn.dataset.friendChallenge);
        if (friend) startChallenge(friend);
      };
    });
    root.querySelectorAll('[data-friend-note]').forEach((btn) => {
      btn.onclick = () => {
        const friend = loadFriends(storage).find((f) => f.id === btn.dataset.friendNote);
        if (!friend) return;
        const note = prompt(`「${friend.nickname}」的備註（清空＝移除備註）：`, friend.note || '');
        if (note === null) return;
        updateFriendNote(friend.id, note, { storage });
        render('備註已更新。', 'ok');
      };
    });
    root.querySelectorAll('[data-friend-remove]').forEach((btn) => {
      btn.onclick = () => {
        const friend = loadFriends(storage).find((f) => f.id === btn.dataset.friendRemove);
        if (!friend || !confirm(`確定刪除好友「${friendDisplayName(friend)}」？`)) return;
        removeFriend(friend.id, storage);
        refreshFriendPresence();
        render('好友已刪除。', 'ok');
      };
    });
  }

  render();
  startFriendPresence({
    getNickname,
    storage,
    onPresenceChange: () => render(),
    onChallenge: (msg) => setStatus(`⚔️ ${sanitizeFriendText(msg.fromNickname) || '好友'} 挑戰你！房號 ${normalizeRoomCode(msg.roomCode) || ''}，點上方通知接受。`, 'waiting'),
  });
  return { render, refresh: () => render() };
}
