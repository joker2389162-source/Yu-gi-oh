// 自架用 WebSocket 連線對戰伺服器。
// 用法： node src/index.js [port]  （預設 port 8080，可用環境變數 PORT 覆蓋）
//
// 通訊協定（JSON, 一行一則訊息）：
//   client -> server:
//     { type:'create_room', deck, public?, password? }    建立房間（public=true 才列入大廳，預設私人；
//                                                         password 選填 4–16 字元，伺服器只存 sha256 雜湊）
//     { type:'join_room', code, deck, password? }          加入房間，兩人到齊後自動開局（密碼房須帶正確
//                                                         password；同連線連錯 5 次暫時拒絕加入）
//     { type:'queue_join', deck, rating? }                隨機配對（排位）：依 deck.format 進佇列，優先配接近段位分者
//     { type:'queue_leave' }                              離開配對佇列
//     { type:'lobby_subscribe', nickname? } / { type:'lobby_unsubscribe' }  訂閱大廳資訊（節流廣播）
//     { type:'lobby_chat', text, nickname? }             大廳公開聊天（需先訂閱大廳，限長限頻沿用 chat.js）
//     { type:'lobby_chat_report', messageId, reason? }   檢舉大廳訊息（3 位不同檢舉者自動隱藏）
//     { type:'action', name, payload }                    遊戲內操作，見 ACTION_HANDLERS（含 surrender 投降）
//     { type:'rematch' } / { type:'rematch_decline' }     對局結束後再戰一場：雙方都同意才開新局
//     { type:'chat', text } / { type:'emote', emoteId }     聊天/對局表情包（同房轉發、限長限頻）
//     { type:'danmaku', text } / { type:'spectator_emote', emoteId }
//                                                         觀戰彈幕/觀戰表情（批次17，僅觀戰者可送，
//                                                         廣播給同房玩家+觀戰者，限長60字/10秒3則防洗版）
//     create_room/join_room/queue_join/rejoin_room 可帶 friendId（自己的好友ID，
//                                                         供對手記錄好友對戰戰績；公開識別碼、無驗證）
//     { type:'deck_sync_upload', reqId, code, payload }   牌組雲端同步上傳（合併進雲端）
//     { type:'deck_sync_download', reqId, code }          牌組雲端同步下載
//     { type:'account_sync_upload', reqId, code, payload:{collection, profile} }
//                                                         帳號同步上傳（牌組+暱稱/戰績/每日挑戰/段位/收藏，同一組同步碼）
//     { type:'account_sync_download', reqId, code }       帳號同步下載
//     { type:'leaderboard_submit', reqId, playerId, nickname, rating, wins, losses, recent? }
//                                                         全域排行榜上報（批次22/23，榮譽榜：
//                                                         段位分本機保存、伺服器無法驗證真偽；
//                                                         recent=最近20場排位結果佐證，沒帶欄位
//                                                         ＝舊版相容，規則見 leaderboardStore.js）
//     { type:'leaderboard_list', reqId, limit? }          全域排行榜前 N 名（預設50，不含 playerId 全文）
//     { type:'spectate_room', code, nickname?, password? } 加入觀戰（唯讀：不能操作/傳訊息，可看聊天；
//                                                         批次24 起密碼房觀戰也須帶正確 password，
//                                                         錯誤限流與 join_room 共用計數）
//     { type:'tourn_create', deck, nickname?, difficulty? } 建立線上錦標賽房（8 人單淘汰、AI 補位）
//     { type:'tourn_join', code, deck, nickname? }        加入錦標賽房（賽制須與房主相同）
//     { type:'tourn_ready', ready }                       準備/取消準備（房主開賽前全員須準備）
//     { type:'tourn_start' }                              房主開賽：不足 8 人 AI 補位，伺服器推進賽程
//     { type:'tourn_leave' }                              離開錦標賽（大廳移除；開賽後該場判負）
//     { type:'tourn_rejoin', code, token }                錦標賽斷線重連（token 於 create/join 回傳）
//     { type:'push_config', reqId }                       查 Web Push 設定（VAPID 公鑰）
//     { type:'push_subscribe', reqId, subscription, notifyTime?, timezone? } 訂閱每日挑戰推播
//     { type:'push_unsubscribe', reqId, endpoint }        取消推播訂閱
//     { type:'push_done_today', reqId, endpoint, dateKey } 回報今日挑戰已完成（今天不再推）
//     { type:'push_test', reqId, endpoint }               對自己的訂閱送一則測試推播
//     { type:'friend_presence', friendId, nickname?, friendIds? } 好友在線登記（批次16）：
//                                                         回 friend_presence{online}，好友上下線另送 friend_presence_update
//     { type:'friend_challenge', toFriendId, roomCode }  挑戰在線好友（需先登記、房間須存在未滿）：
//                                                         對方收 friend_challenge{fromFriendId,fromNickname,roomCode}，
//                                                         自己收 friend_challenge_result{ok,delivered}
//     { type:'leave_spectate' }                           離開觀戰
//     create_room/join_room/queue_join/rejoin_room 可帶 nickname（暱稱，顯示於對戰/大廳）
//   server -> client（同步）：
//     { type:'deck_sync_result', reqId, action, collection, stats, persisted, serverTime }
//     同步走同一條 WebSocket（沿用 client 的 bs_server_url），不另開 HTTP/CORS。
//     同步碼即憑證，server 只存 scrypt 雜湊鍵；合併語意見 shared/engine/deckSync.js。
//   server -> client:
//     { type:'room_created', code, playerIndex, hasPassword }  hasPassword 只標示有無密碼，不回明文/雜湊
//     { type:'joined', playerIndex }
//     { type:'queue_joined', format, position, rating, tier } / { type:'queue_left' }
//     { type:'match_found', code, playerIndex, token, format, ranked, ratings }  配對成功（接著收到 state）
//     { type:'lobby_info', online, queues, activeGames, publicRooms }
//     { type:'lobby_chat_history', messages } / { type:'lobby_chat', message }  大廳聊天歷史（最近 50 則，檔案持久化）與新訊息廣播
//     { type:'lobby_chat_reported', messageId, reportCount, hidden } / { type:'lobby_chat_removed', messageId }
//     { type:'opponent_joined' }
//     { type:'state', state }                              個人化的對局快照（會隱藏對手手牌）
//     { type:'error', message }
//     { type:'opponent_left' }
//     { type:'rematch_waiting' } / { type:'rematch_requested', from }  再戰邀請狀態
//     { type:'rematch_declined' } / { type:'rematch_started', code, playerIndex, token }
//     { type:'chat', from, text, fromNickname } / { type:'emote', from, emoteId, label, icon, fromNickname }
//     { type:'danmaku', text, fromNickname } / { type:'spectator_emote', emoteId, label, icon, fromNickname }
//                                                         觀戰彈幕/表情廣播（玩家與觀戰者都收，含送出者自己）
//     state/joined 等訊息附 friendIds（雙方好友ID，批次17 好友戰績用）
//     { type:'spectator_joined', code, nicknames, spectatorCount, started }
//     { type:'spectator_count', count, nicknames }        觀戰人數變化（玩家與觀戰者都收）
//     { type:'spectator_left' } / { type:'room_closed' }  離開觀戰/房間關閉（觀戰者收）
//     { type:'tourn_state', tournament, you }             錦標賽快照（賽程/參賽者/冠軍；you 含 entrantId/host/ready）
//     { type:'tourn_match', tournamentCode, code, playerIndex, token, round, index, opponentName, vsAi }
//                                                         輪到你：以 code+token 走既有 rejoin_room 進對戰房
//     { type:'push_result', reqId, action, ok, enabled, publicKey, persisted, vapidSource, message? }
//     { type:'leaderboard_result', reqId, action, entries, total, persisted, limits,
//       submit 時另含 entry/rank/clamped/requestedRating/isNew/evicted/verification }
//     錦標賽棄賽：離開對戰房/斷線逾寬限/逾時未進對戰房，該場判負（不 AI 代打）；
//     AI vs AI 場次伺服器快速模擬，真人 vs AI 開對戰房由伺服器驅動 AI 側。
//     state 訊息附 nicknames 與 spectatorCount；對局結束的 state 另附 deckMeta
//     （雙方牌組名/id/主色/來源/先攻，供 client 寫戰績分析；開局不送，
//     避免偷看對手牌組）。觀戰者的 state 雙方手牌皆隱藏
//     （伺服器權威過濾，見 spectator.js），spectating:true。
//
// 本伺服器是「權威端」：所有規則判定都在這裡用 shared/engine 執行，
// client 只是把使用者操作送過來、然後畫出伺服器回傳的狀態。

import { WebSocketServer } from 'ws';
import { createServer } from 'node:http';
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { createGzip } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { validateDeck, FORMATS, normalizeChapter, validateChapterDeck } from '../../shared/engine/format.js';
import { Game } from '../../shared/engine/game.js';
import { DECK_SYNC_LIMITS, mergeCollections, sanitizeCollection, dominantDeckColor, deckKindOf } from '../../shared/engine/deckSync.js';
import { DeckSyncStore, RateLimiter } from './deckSyncStore.js';
import { LobbyChatStore, reporterHash } from './lobbyChatStore.js';
import {
  LeaderboardStore, LEADERBOARD_FIRST_SUBMIT_MAX_RATING,
  LEADERBOARD_MAX_RATING_GAIN, MAX_LEADERBOARD_ENTRIES,
  LEADERBOARD_RECENT_LIMIT,
} from './leaderboardStore.js';
import {
  sanitizeChatText, chatRateAllowed, emoteLabel, emoteIcon,
  sanitizeDanmakuText, danmakuRateAllowed, spectatorEmoteLabel, spectatorEmoteIcon,
  appendLobbyMessage, sanitizeLobbyMessage, LOBBY_CHAT_HISTORY_LIMIT,
} from '../../shared/engine/chat.js';
import {
  PROFILE_SYNC_LIMITS, sanitizeNickname, sanitizeProfile, mergeProfiles,
} from '../../shared/engine/profileSync.js';
import { MAX_SPECTATORS_PER_ROOM, maskStateForSpectator } from './spectator.js';
import { sanitizeRating, rankTierFor, pickQueueOpponent } from '../../shared/engine/rank.js';
import { TournamentRoom, simulateAiMatch, driveServerAi, ONLINE_ROUND_NAMES } from './tournamentRoom.js';
import { PushStore, sanitizeSubscription, duePushSubscriptions, sendPushNotification } from './pushStore.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const cardsData = JSON.parse(readFileSync(join(dataDir, 'cards.json'), 'utf-8'));
// 缺卡補充包（批次32：2026 下半年新彈與 CB23/BS61/PC01-03 等，衍生檔載入合併，
// 不改 cards.json 本體；產生流程見 tools/scrape-card-pool-supplement.mjs）。
try {
  const supplement = JSON.parse(readFileSync(join(dataDir, 'cards-supplement.json'), 'utf-8'));
  const known = new Set(cardsData.cards.map((c) => c.id));
  for (const c of supplement.cards || []) if (!known.has(c.id)) cardsData.cards.push(c);
} catch {
  console.warn('cards-supplement.json 不存在，僅用 cards.json 卡池');
}
const setsData = JSON.parse(readFileSync(join(dataDir, 'sets.json'), 'utf-8'));
const banlistData = JSON.parse(readFileSync(join(dataDir, 'banlist.json'), 'utf-8'));
const symbolsData = JSON.parse(readFileSync(join(dataDir, 'symbols.json'), 'utf-8'));
const startersData = JSON.parse(readFileSync(join(dataDir, 'starters.json'), 'utf-8')).starters;
// 中文翻譯覆寫（tools/build-translation.mjs 產生）；缺檔時退回原 textZh，不擋開服。
let textZhOverridesData = null;
try {
  textZhOverridesData = JSON.parse(readFileSync(join(dataDir, 'text-zh-overrides.json'), 'utf-8'));
} catch {
  console.warn('text-zh-overrides.json 不存在，暫用原 textZh');
}
let nameZhOverridesData = null;
try {
  nameZhOverridesData = JSON.parse(readFileSync(join(dataDir, 'name-zh-overrides.json'), 'utf-8'));
} catch {
  console.warn('name-zh-overrides.json 不存在，暫用日文卡名');
}
let costSymbolsOverridesData = null;
try {
  costSymbolsOverridesData = JSON.parse(readFileSync(join(dataDir, 'cost-symbols-overrides.json'), 'utf-8'));
} catch {
  console.warn('cost-symbols-overrides.json 不存在，多色輕減維持單色路徑');
}
let blockIconOverridesData = null;
try {
  blockIconOverridesData = JSON.parse(readFileSync(join(dataDir, 'block-icon-overrides.json'), 'utf-8'));
} catch {
  console.warn('block-icon-overrides.json 不存在，區塊圖示維持原資料');
}
const db = createCardDatabase({ cardsData, setsData, banlistData, symbolsData, textZhOverridesData, nameZhOverridesData, costSymbolsOverridesData, blockIconOverridesData, complete: true });

const PORT = Number(process.env.PORT) || Number(process.argv[2]) || 8080;

/** @type {Map<string, Room>} */
const rooms = new Map();
// 線上錦標賽房（批次13）：code -> { room: TournamentRoom, decks/sockets/tokens: Map<entrantId, …> }
const tournaments = new Map();

function makeCode() {
  let code;
  do {
    code = randomBytes(3).toString('hex').toUpperCase().slice(0, 6);
  } while (rooms.has(code) || tournaments.has(code));
  return code;
}

// ---- 隨機配對佇列與大廳（批次8 排名配對）----
// 佇列只存在本 server 記憶體：重啟清空、不同 server 之間不互通。
// 段位分由 client 本機保存並在 queue_join 帶上（server 只清理範圍、
// 不驗證真偽——本機分本來就可改，配對只求接近、不做防作弊承諾）。
// 配對優先分差最小者；等待越久視窗越寬（rank.js ratingWindowForWait），
// 逾時放寬到不限，冷門時段也配得到。佇列有等待者時定期重掃，
// 視窗放寬後自動配對，不必等新玩家進佇列才觸發。
const QUEUE_CAP_PER_FORMAT = Number(process.env.QUEUE_CAP_PER_FORMAT) || 200;
const matchQueues = new Map(Object.keys(FORMATS).map((f) => [f, []])); // format -> [{ws, deck, enqueuedAt}]
const queueRateLimiter = new RateLimiter(Number(process.env.QUEUE_RATE_LIMIT) || 20);

// 大廳公開聊天室（批次10/11）：歷史最近 50 則，檔案持久化
// （LOBBY_CHAT_FILE 可指定路徑；免費平台檔案系統不持久、重啟/重新部署
// 可能清空，UI 有說明）。廣播給所有訂閱大廳（lobbyWatch）的連線，含
// 送出者本人（client 不本地回顯，以 server 廣播為準，id 去重）。
// 防洗版沿用 chat.js 限長/限頻，且與房間聊天共用同一條頻率視窗
// （ws.chatTimes），不能兩邊輪流洗。檢舉達 3 位不同檢舉者自動隱藏。
const lobbyChatStore = new LobbyChatStore(
  process.env.LOBBY_CHAT_FILE || join(__dirname, '../data/lobby-chat.json'),
);
let lobbyChatSeq = 0;
let roomChatSeq = 0; // 批次66：房間聊天/表情/彈幕訊息 id 序號
function broadcastLobbyChat(message) {
  for (const client of wss.clients) {
    if (client.lobbyWatch && client.readyState === client.OPEN) {
      send(client, { type: 'lobby_chat', message });
    }
  }
}

// ---- 好友在線/挑戰信令（批次16）----
// 好友碼的隨機 ID 是公開識別碼（無帳號驗證）：client 登記自己的 ID 與
// 好友 ID 清單，server 只回報清單內誰在線、上下線時通知關注者，
// 挑戰信令只轉發「誰挑戰你＋房號」，接受與否/選牌組都在 client 手動完成。
// 在線表只在記憶體，server 重啟清空（client 斷線重連會重新登記）。
const FRIEND_ID_RE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/;
const friendSockets = new Map(); // friendId -> Set<ws>
const friendRateLimiter = new RateLimiter(Number(process.env.FRIEND_RATE_LIMIT) || 30);

// 對局房間內的好友 ID（批次17）：client 在 create/join/queue/rejoin 帶入
// 自己的好友 ID，server 驗格式後存房間並隨 state 廣播，對手 client 用來
// 把這場記進好友對戰戰績。公開識別碼、無帳號驗證（可冒名，見 friends.js）。
function cleanRoomFriendId(raw) {
  const id = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  return FRIEND_ID_RE.test(id) ? id : null;
}

function friendOnlineList(ws) {
  const online = [];
  for (const id of ws.friendWatchIds || []) {
    const sockets = friendSockets.get(id);
    if (!sockets?.size) continue;
    const first = [...sockets].find((s) => s.readyState === s.OPEN);
    if (first) online.push({ friendId: id, nickname: first.friendNickname || '' });
  }
  return online;
}

function notifyFriendWatchers(friendId, online, nickname, exceptWs) {
  for (const client of wss.clients) {
    if (client === exceptWs || client.readyState !== client.OPEN) continue;
    if (client.friendWatchIds?.has(friendId)) {
      send(client, { type: 'friend_presence_update', friendId, online, nickname: nickname || '' });
    }
  }
}

function unregisterFriendPresence(ws) {
  const friendId = ws.friendId;
  ws.friendId = null;
  if (!friendId) return;
  const sockets = friendSockets.get(friendId);
  if (sockets) {
    sockets.delete(ws);
    if (!sockets.size) {
      friendSockets.delete(friendId);
      notifyFriendWatchers(friendId, false, ws.friendNickname, ws);
    }
  }
}

function lobbyInfo() {
  let online = 0;
  for (const ws of wss.clients) if (ws.readyState === ws.OPEN) online++;
  const queues = {};
  for (const [format, list] of matchQueues) {
    queues[format] = list.filter((e) => e.ws.readyState === e.ws.OPEN).length;
  }
  let activeGames = 0;
  let spectators = 0;
  const publicRooms = [];
  const spectatableRooms = [];
  for (const room of rooms.values()) {
    spectators += room.spectators.size;
    if (room.game && room.game.winner === null) activeGames++;
    if (!room.isPublic) continue; // 私人房/配對房不上大廳（知道房號仍可觀戰）
    // 批次94：房間狀態外顯（學參考站四狀態）：waiting 等待對手／
    // choosing 開局選擇中（猜拳/換牌）／playing 對戰中第N回合／
    // finished 已結束（再戰投票中也算）；觀戰手牌權限一併標籤。
    const roomStatus = !room.game ? 'waiting'
      : room.game.winner !== null ? 'finished'
      : (room.game.pendingFirstPlayer || room.game.pendingMulligan) ? 'choosing'
      : 'playing';
    if (!room.game && room.sockets[0] && !room.sockets[1]) {
      publicRooms.push({
        code: room.code,
        format: room.format,
        status: roomStatus,
        deckName: String(room.decks[0]?.name || '').slice(0, 60),
        hostNickname: room.nicknames[0] || '',
        spectatorCount: room.spectators.size,
        spectatorSeeHands: room.spectatorSeeHands === true,
        chapter: room.chapter || 'none',
        waitingSince: room.createdAt,
        hasPassword: !!room.passwordHash, // 批次23/24：只標示有無（加入/觀戰 prompt 用），不回雜湊
      });
    } else if (room.game) {
      spectatableRooms.push({
        code: room.code,
        format: room.format,
        status: roomStatus,
        nicknames: [...room.nicknames],
        spectatorCount: room.spectators.size,
        spectatorSeeHands: room.spectatorSeeHands === true,
        chapter: room.chapter || 'none',
        turnNumber: room.game.turnNumber,
        startedAt: room.createdAt,
        hasPassword: !!room.passwordHash, // 進行中列表同樣標示，觀戰 prompt 用
      });
    }
  }
  publicRooms.sort((a, b) => a.waitingSince - b.waitingSince);
  spectatableRooms.sort((a, b) => a.startedAt - b.startedAt);
  const openTournaments = [...tournaments.values()]
    .filter((t) => t.room.status === 'lobby')
    .map((t) => ({
      code: t.room.code, format: t.room.format,
      players: t.room.humans().length,
      hostNickname: t.room.entrant(t.room.hostId)?.name || '',
    }))
    .slice(0, 20);
  return {
    type: 'lobby_info', online, queues, activeGames, spectators,
    publicRooms: publicRooms.slice(0, 50),
    spectatableRooms: spectatableRooms.slice(0, 50),
    openTournaments,
    activeTournaments: [...tournaments.values()].filter((t) => t.room.status === 'running').length,
  };
}

let lobbyBroadcastTimer = null;
function scheduleLobbyBroadcast() {
  if (lobbyBroadcastTimer) return; // 節流：300ms 內多次變化只廣播一次
  lobbyBroadcastTimer = setTimeout(() => {
    lobbyBroadcastTimer = null;
    const info = lobbyInfo();
    for (const ws of wss.clients) {
      if (ws.lobbyWatch && ws.readyState === ws.OPEN) send(ws, info);
    }
  }, 300);
  lobbyBroadcastTimer.unref?.();
}

function removeFromQueue(ws) {
  if (!ws.queueFormat) return false;
  const list = matchQueues.get(ws.queueFormat) || [];
  const i = list.findIndex((e) => e.ws === ws);
  if (i !== -1) list.splice(i, 1);
  ws.queueFormat = null;
  scheduleLobbyBroadcast();
  return i !== -1;
}

// 配對成功開局：先到者 player 0、後到者 player 1，沿用既有房間/重連機制。
function startQueueMatch(format, first, second) {
  const code = makeCode();
  const room = new Room(code);
  room.format = format;
  room.ranked = true; // 隨機配對＝排位場（client 據此結算段位分）
  room.sockets[0] = first.ws;
  room.decks[0] = first.deck;
  room.tokens[0] = randomBytes(16).toString('hex');
  room.sockets[1] = second.ws;
  room.decks[1] = second.deck;
  room.tokens[1] = randomBytes(16).toString('hex');
  room.nicknames = [first.nickname || '', second.nickname || ''];
  room.friendIds = [first.friendId || null, second.friendId || null];
  room.ratings = [first.rating, second.rating];
  rooms.set(code, room);
  first.ws.queueFormat = null;
  second.ws.queueFormat = null;
  first.ws.roomCode = code;
  first.ws.playerIndex = 0;
  second.ws.roomCode = code;
  second.ws.playerIndex = 1;
  send(first.ws, {
    type: 'match_found', code, playerIndex: 0, token: room.tokens[0], format,
    nicknames: [...room.nicknames], friendIds: [...room.friendIds], ranked: true, ratings: [...room.ratings],
  });
  send(second.ws, {
    type: 'match_found', code, playerIndex: 1, token: room.tokens[1], format,
    nicknames: [...room.nicknames], friendIds: [...room.friendIds], ranked: true, ratings: [...room.ratings],
  });
  room.game = new Game(room.decks, db, { humanPlayers: [0, 1], mulliganPhase: true, firstPlayerChoice: true });
  room.game.start();
  room.broadcastState();
  scheduleLobbyBroadcast();
}

// 掃一條佇列：清死連線後，依先到先配幫等待者挑分差最小且在視窗內的對手。
// 回傳本輪配成的場數。queue_join 當下與定期重掃（視窗放寬）都走這裡。
function tryMatchQueue(format, now = Date.now()) {
  const list = matchQueues.get(format) || [];
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].ws.readyState !== list[i].ws.OPEN) {
      list[i].ws.queueFormat = null;
      list.splice(i, 1);
    }
  }
  let matched = 0;
  for (;;) {
    let paired = false;
    for (const entry of [...list]) {
      const opponent = pickQueueOpponent(list, entry, now);
      if (!opponent) continue;
      list.splice(list.indexOf(entry), 1);
      list.splice(list.indexOf(opponent), 1);
      const [first, second] = entry.enqueuedAt <= opponent.enqueuedAt
        ? [entry, opponent] : [opponent, entry];
      startQueueMatch(format, first, second);
      matched++;
      paired = true;
      break;
    }
    if (!paired) break;
  }
  return matched;
}

// 等待視窗隨時間放寬，需要定期重掃才會在逾時後自動配上。
const RANK_MATCH_TICK_MS = Number(process.env.RANK_MATCH_TICK_MS) || 2000;
const rankMatchTimer = setInterval(() => {
  for (const format of matchQueues.keys()) {
    if (matchQueues.get(format).length >= 2) tryMatchQueue(format);
  }
}, RANK_MATCH_TICK_MS);
rankMatchTimer.unref?.();

const RECONNECT_GRACE_MS = Number(process.env.RECONNECT_GRACE_MS) || 10 * 60 * 1000;
const REMATCH_TIMEOUT_MS = Number(process.env.REMATCH_TIMEOUT_MS) || 30 * 1000; // 批次41 再戰邀請逾時

// 牌組雲端同步儲存：檔案優先（DECK_SYNC_FILE 可指定路徑），寫檔失敗退回記憶體。
// 注意部署平台（如 Render free）檔案系統可能不持久，重啟/重新部署可能清空。
const deckSyncStore = new DeckSyncStore(
  process.env.DECK_SYNC_FILE || join(__dirname, '../data/deck-sync.json'),
  { pepper: process.env.DECK_SYNC_PEPPER || '' },
);
const deckSyncRateLimiter = new RateLimiter(Number(process.env.DECK_SYNC_RATE_LIMIT) || 30);

// 全域排行榜（批次22）：檔案持久化（LEADERBOARD_FILE 可指定路徑），
// 寫檔失敗退回記憶體。榮譽榜性質：段位分本機保存、伺服器無法驗證
// 真偽，上報值可偽造；防洗分靠限流＋首次/單次上漲夾值（見
// leaderboardStore.js）。免費平台檔案系統不持久、重啟可能清空，
// UI 有說明。playerId 是條目憑證，絕不回傳全文（只回雜湊短碼）。
const leaderboardStore = new LeaderboardStore(
  process.env.LEADERBOARD_FILE || join(__dirname, '../data/leaderboard.json'),
);
const leaderboardRateLimiter = new RateLimiter(Number(process.env.LEADERBOARD_RATE_LIMIT) || 10);
const LEADERBOARD_LIMITS = {
  firstSubmitMaxRating: LEADERBOARD_FIRST_SUBMIT_MAX_RATING,
  maxRatingGain: LEADERBOARD_MAX_RATING_GAIN,
  maxEntries: MAX_LEADERBOARD_ENTRIES,
  recentLimit: LEADERBOARD_RECENT_LIMIT,
};

// ---- 房間密碼（批次23 加入＋批次24 觀戰）----
// 建房可設 4–16 字元密碼，伺服器只存 sha256(房號:密碼) 雜湊
// （房號當 salt，同一密碼在不同房雜湊不同），不存明文、不回傳
// 明文或雜湊，lobby/room_created 只給 hasPassword 布林。密碼擋
// join_room 加入對局與 spectate_room 觀戰（批次24 起知房號不能
// 再免費觀戰密碼房）；rejoin 用 token 不需密碼。失敗限流：同一
// ws 連續密碼錯誤 5 次後暫時拒絕 60 秒，加入與觀戰共用同一組
// 計數/封鎖（猜的是同一組房間密碼，分開計會讓嘗試次數翻倍，
// 且封鎖期間兩條路都拒）；計數掛在 ws 上，斷線重連會重置——
// 簡單防爆破，不是強力防護；缺密碼不計次，那是 UI 詢問流程
// 而非猜測；帶正確密碼（任一條路）重置計數。
export const ROOM_PASSWORD_MIN_LENGTH = 4;
export const ROOM_PASSWORD_MAX_LENGTH = 16;
const ROOM_PASSWORD_MAX_FAILURES = 5;
const ROOM_PASSWORD_BLOCK_MS = 60 * 1000;

export function hashRoomPassword(code, password) {
  return createHash('sha256').update(`${code}:${password}`).digest('hex');
}

export function verifyRoomPassword(code, password, expectedHash) {
  if (!expectedHash || typeof password !== 'string') return false;
  const actual = Buffer.from(hashRoomPassword(code, password.trim()), 'hex');
  const expected = Buffer.from(expectedHash, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/**
 * 房間密碼檢查（join_room / spectate_room 共用）：無密碼房直接通過；
 * 密碼房須帶正確 password，否則 throw 中文錯誤（missingMessage /
 * wrongMessage 由呼叫端依動作給，錯誤訊息要讓玩家分得出是加入還是
 * 觀戰被擋）。限流計數掛 ws 且兩條路共用（見上方房間密碼說明）：
 * 連續錯 5 次封鎖 60 秒（封鎖期間連正確密碼也拒）、缺密碼不計次、
 * 正確重置計數。
 */
function assertRoomPassword(ws, room, rawPassword, { missingMessage, wrongMessage }) {
  if (!room.passwordHash) return;
  const nowMs = Date.now();
  if (ws.roomPasswordBlockedUntil && nowMs < ws.roomPasswordBlockedUntil) {
    throw new Error('房間密碼錯誤次數過多，請稍後再試');
  }
  if (ws.roomPasswordBlockedUntil && nowMs >= ws.roomPasswordBlockedUntil) {
    ws.roomPasswordBlockedUntil = 0;
    ws.roomPasswordFailures = 0;
  }
  const provided = typeof rawPassword === 'string' ? rawPassword.trim() : '';
  if (!provided) throw new Error(missingMessage);
  if (!verifyRoomPassword(room.code, provided, room.passwordHash)) {
    ws.roomPasswordFailures = (ws.roomPasswordFailures || 0) + 1;
    if (ws.roomPasswordFailures >= ROOM_PASSWORD_MAX_FAILURES) {
      ws.roomPasswordBlockedUntil = nowMs + ROOM_PASSWORD_BLOCK_MS;
    }
    throw new Error(wrongMessage);
  }
  ws.roomPasswordFailures = 0;
  ws.roomPasswordBlockedUntil = 0;
}

// create_room 的 password 清理：未帶/空字串＝不設密碼（回 null）；
// 有值須為字串且 trim 後 4–16 字元，否則丟錯誤訊息。
function cleanCreateRoomPassword(raw) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') throw new Error('房間密碼格式錯誤，請輸入 4–16 字元');
  const password = raw.trim();
  if (!password) return null;
  const len = [...password].length;
  if (len < ROOM_PASSWORD_MIN_LENGTH || len > ROOM_PASSWORD_MAX_LENGTH) {
    throw new Error(`房間密碼須為 ${ROOM_PASSWORD_MIN_LENGTH}–${ROOM_PASSWORD_MAX_LENGTH} 字元`);
  }
  return password;
}

class Room {
  constructor(code) {
    this.code = code;
    this.sockets = [null, null];
    this.decks = [null, null];
    this.tokens = [null, null]; // 重連 token（每位玩家一組，勿外流）
    this.disconnectTimers = [null, null];
    this.game = null;
    this.rematchVotes = [false, false]; // 再戰一場：雙方都同意才開新局
    this.isPublic = false; // 房號房預設私人，房主主動勾選才公開到大廳
    this.spectatorSeeHands = false; // 批次94：房主開才讓觀戰看手牌（預設隱藏）
    this.passwordHash = null; // 批次23 房間密碼 sha256 雜湊（null=無密碼；明文不保存/不回傳）
    this.format = null;
    this.chapter = 'none'; // 批次96 篇章房間限制
    this.createdAt = Date.now();
    this.nicknames = [null, null]; // 暱稱（client 設定，server 清理後顯示於對戰/大廳）
    this.friendIds = [null, null]; // 雙方好友 ID（批次17，好友戰績記錄用）
    this.spectators = new Set(); // 觀戰者 ws（唯讀：不能操作/傳訊息，可看聊天）
    this.ranked = false; // 隨機配對排位場（房號房 false，不計段位分）
    this.ratings = [null, null]; // 排位場雙方段位分（配對當下）
    this.tournamentRef = null; // 錦標賽場次 {code, round, index, entrantIds:[aId,bId]}（批次13）
    this.aiIndex = null; // 真人 vs AI 錦標賽場：AI 側 playerIndex（伺服器驅動）
    this.aiDifficulty = 'normal';
  }

  // 雙方牌組資訊（戰績分析用）：只在對局結束附上，開局送會讓對手
  // 提前知道你的牌組/顏色。主色判定與 client 共用 deckSync 邏輯。
  deckMeta() {
    const getCard = (id) => (db.hasCard(id) ? db.getCard(id) : null);
    return {
      deckNames: this.decks.map((d) => (d?.name ? String(d.name).slice(0, 100) : null)),
      deckIds: this.decks.map((d) => (typeof d?.id === 'string' ? d.id.slice(0, 64) : null)),
      deckColors: this.decks.map((d) => dominantDeckColor(d, getCard)),
      deckKinds: this.decks.map((d) => deckKindOf(d)),
      firstPlayerIndex: 0, // 引擎固定 player 0 先攻（再戰交換座位後仍是 0）
    };
  }

  broadcastState() {
    if (!this.game) return;
    const meta = { nicknames: [...this.nicknames], friendIds: [...this.friendIds], spectatorCount: this.spectators.size };
    if (this.game.winner !== null) meta.deckMeta = this.deckMeta();
    for (let i = 0; i < 2; i++) {
      const ws = this.sockets[i];
      if (ws && ws.readyState === ws.OPEN) {
        send(ws, { type: 'state', state: this.game.getState(i), ...meta });
      }
    }
    if (this.spectators.size) {
      // 觀戰者：雙方手牌隱藏、只看場面與公開資訊（伺服器權威過濾）。
      const masked = maskStateForSpectator(this.game.getState(this.spectatorSeeHands ? null : 0), { seeHands: this.spectatorSeeHands === true });
      for (const ws of this.spectators) {
        if (ws.readyState === ws.OPEN) {
          send(ws, { type: 'state', state: masked, spectating: true, ...meta });
        }
      }
    }
  }

  // 觀戰人數變化通知玩家與觀戰者（玩家要知道有人在看、且看得到聊天）。
  broadcastSpectatorCount() {
    const msg = {
      type: 'spectator_count', count: this.spectators.size,
      nicknames: [...this.nicknames], friendIds: [...this.friendIds],
    };
    for (const ws of [...this.sockets, ...this.spectators]) {
      if (ws && ws.readyState === ws.OPEN) send(ws, msg);
    }
    scheduleLobbyBroadcast();
  }
}

function send(ws, msg) {
  try {
    ws.send(JSON.stringify(msg));
  } catch {
    /* socket 可能已關閉，忽略 */
  }
}

function assertCanAct(game, idx, name, payload = {}) {
  // 投降：對局未結束時任何時機都可投降（效果選目標等待中也行），
  // 不受回合/步驟限制；已結束則擋下。UI 端另有確認對話框防誤觸。
  if (name === 'surrender') {
    if (game.winner !== null) throw new Error('對局已經結束');
    return;
  }
  // 批次38 先後攻選擇：猜拳雙方可出拳/擲幣，勝者選先後攻，其他擋下
  if (game.pendingFirstPlayer) {
    if (!['rps', 'coin-toss', 'choose-first'].includes(name)) throw new Error('請先決定先後攻');
    if (name === 'choose-first') {
      if (game.pendingFirstPlayer.phase !== 'choose' || game.pendingFirstPlayer.chooser !== idx) throw new Error('由猜拳勝者選擇先後攻');
      if (!['me', 'opp'].includes(payload.first)) throw new Error('choose-first 需要 first=me/opp');
    } else if (game.pendingFirstPlayer.phase !== 'rps') throw new Error('現在不是猜拳階段');
    if (name === 'rps' && !['rock', 'scissors', 'paper'].includes(payload.choice)) throw new Error('猜拳選項不合法');
    return;
  }
  if (['rps', 'coin-toss', 'choose-first'].includes(name)) throw new Error('目前不是決定先後攻階段');
  // 批次36 開局重抽：只有輪到的玩家能決定，其他動作（投降除外）擋下
  if (game.pendingMulligan) {
    if (name !== 'mulligan') throw new Error('請先完成開局重抽決定');
    if (game.mulliganPlayerIdx !== idx) throw new Error('還沒輪到你決定是否重抽');
    if (typeof payload.redraw !== 'boolean') throw new Error('mulligan 需要 redraw 布林值');
    return;
  }
  if (name === 'mulligan') throw new Error('目前不是重抽階段');
  const active = game.activePlayerIndex;
  // 效果選擇等待中（批次29/30：target/search（含 destination/pick/order
  // 三階段）/chooseEffect/opponentDiscard 走 choose/skip，optional 可選
  // 發動確認走 resolve-optional）：只有選擇者（pendingEffectChoice.playerIdx，
  // opponentDiscard 時為被棄牌的對手）能送出對應選擇，其他動作一律擋下；
  // kind 與 action 不符也擋（防繞過確認）。候選合法性由引擎
  // chooseEffectTarget 權威驗證（key 不在候選清單即擋）。
  // 觀戰者在 action 入口已擋（ws.spectatingRoomCode），到不了這裡。
  if (game.pendingEffectChoice) {
    if (!['choose-effect', 'skip-effect', 'resolve-optional'].includes(name)) {
      throw new Error('請先完成效果選擇');
    }
    if (game.pendingEffectChoice.playerIdx !== idx) throw new Error('不是你選擇效果的時機');
    const kind = game.pendingEffectChoice.kind || 'target';
    if (kind === 'optional' && name !== 'resolve-optional') {
      throw new Error('請選擇是否發動效果');
    }
    if (kind !== 'optional' && name === 'resolve-optional') {
      throw new Error('目前不是可選發動確認');
    }
    if (name === 'resolve-optional' && typeof payload.accept !== 'boolean') {
      throw new Error('resolve-optional 需要 accept 布林值');
    }
    return;
  }
  if (['choose-effect', 'skip-effect', 'resolve-optional'].includes(name)) {
    throw new Error('目前沒有等待選擇的效果');
  }
  // 批次28：爆發窗口未處理時，只允許發動/放棄爆發（限擁有者）與投降，
  // 其他動作擋下，避免對手推進步驟清掉發動機會。
  // 批次39：契約魂選擇未處理時只允許擁有者 resolve-soul-choice
  if (game.pendingSoulChoice) {
    if (name !== 'resolve-soul-choice') throw new Error('請先選擇是否保留契約魂狀態');
    if (game.pendingSoulChoice.playerIdx !== idx) throw new Error('不是你的契約魂選擇');
    if (typeof payload.accept !== 'boolean') throw new Error('resolve-soul-choice 需要 accept 布林值');
    return;
  }
  if (name === 'resolve-soul-choice') throw new Error('目前沒有等待選擇的契約魂狀態');
  if (game.pendingBurstHint) {
    if (['activate-burst', 'skip-burst'].includes(name)) {
      if (game.pendingBurstHint.ownerIdx !== idx) throw new Error('不是你的爆發發動機會');
      return;
    }
    throw new Error('請先處理爆發發動機會（發動或先不用）');
  }
  if (['activate-burst', 'skip-burst'].includes(name)) {
    throw new Error('爆發條件尚未達成，不能發動');
  }
  // Flash 魔法/煌臨/契約煌臨：必須在 Flash 窗口且優先權在自己（批次28 嚴格化）
  const flashWindow = game.currentStep === 'attack' && game.pendingAttack
    && ['preBlock', 'postBlock'].includes(game.pendingAttack.flashPhase)
    && game.pendingAttack.flashPriority === idx;
  if (name === 'play' && game.currentStep === 'attack') {
    const cardId = game._p(idx).hand[payload.handIndex];
    const card = cardId ? db.getCard(cardId) : null;
    if (flashWindow && card?.type === 'magic' && /フラッシュ/.test(card.text || '')) return;
    throw new Error('目前不是你的 Flash 時機');
  }
  const coreActions = ['attach-core', 'detach-core', 'move-core', 'swap-soul-core']; // 批次27
  if (['kourin', 'soul-kourin'].includes(name) && game.currentStep === 'attack') {
    if (!flashWindow) throw new Error('目前不是你的 Flash 時機');
    return; // Flash 煌臨/契約煌臨
  }
  // 批次28：顯現/魂狀態召喚/幻影設置限自己主要步驟（引擎亦有守衛，縱深防禦）
  if (['manifest', 'soul-summon', 'set-mirage', 'play-from-zone'].includes(name)) {
    if (game.pendingAttack) throw new Error('攻擊結算中，請先處理完攻擊');
    if (idx !== active) throw new Error('現在不是你的回合');
    if (!['main', 'main2'].includes(game.currentStep)) throw new Error('現在不是主要步驟');
    return;
  }
  if (['combine-brave', 'separate-brave'].includes(name)) {
    if (idx !== active) throw new Error('現在不是你的回合');
    if (!['main', 'main2'].includes(game.currentStep)) throw new Error('合體/分離只能在主要步驟');
    return;
  }
  if (['play', 'set-burst', ...coreActions, 'kourin'].includes(name)) {
    if (game.pendingAttack) throw new Error('攻擊結算中，請先處理完攻擊');
    if (idx !== active) throw new Error('現在不是你的回合');
    // 官方規則校正：能量搬動（貼上/移回/互相搬動）是「自己的主要階段，次數
    // 不限」，不是限定核心步驟一次性動作；這裡沿用引擎內建的核心步驟，另外
    // 放寬到 main/main2 也能用，兩者都可以（實際限制邏輯在 Game._assertOwnMainPhase）。
    if (coreActions.includes(name) && !['main', 'main2'].includes(game.currentStep)) {
      throw new Error('現在不是可以搬動能量的步驟');
    }
    if (['play', 'set-burst', 'kourin'].includes(name) && !['main', 'main2'].includes(game.currentStep)) {
      throw new Error('現在不是主要步驟');
    }
  }
  if (name === 'declare-block') {
    if (!game.pendingAttack) throw new Error('目前沒有待處理的攻擊');
    if (game.pendingAttack.flashPhase && game.pendingAttack.flashPhase !== 'block') {
      throw new Error('Flash 時機尚未結束');
    }
    if (idx === active) throw new Error('攻擊方不能宣告攔截');
  }
  if (name === 'pass-flash') {
    if (!game.pendingAttack || !['preBlock', 'postBlock'].includes(game.pendingAttack.flashPhase)) {
      throw new Error('目前不是 Flash 時機');
    }
    if (game.pendingAttack.flashPriority !== idx) throw new Error('現在不是你的 Flash 優先權');
  }
  if (name === 'declare-attack') {
    if (idx !== active) throw new Error('現在不是你的回合');
  }
  if (name === 'next-step') {
    if (idx !== active) throw new Error('只有現在回合的玩家可以推進步驟');
    if (game.pendingAttack) throw new Error('攻擊結算中，請先處理完攻擊');
  }
  // activate-burst/skip-burst 已在上方爆發窗口判定處理（批次28）。
}

const ACTION_HANDLERS = {
  // 究極卡的犧牲對象透過同一個 'play' 動作的 payload.sacrificeUids 傳入
  // （究極卡跟精靈一樣走一般召喚程序，只是 playCard 內部多一道召喚條件檢查）。
  // 批次37：paySources 由引擎 _planPayment 權威驗證（來源/顆數/上限）。
  play: (game, idx, payload) => game.playCard(idx, payload.handIndex, { sacrificeUids: payload.sacrificeUids || [], braveTargetUid: payload.braveTargetUid || null, paySources: Array.isArray(payload.paySources) ? payload.paySources.slice(0, 20) : null }),
  'set-burst': (game, idx, payload) => game.setBurst(idx, payload.handIndex),
  // 批次27：amount/soul 由引擎驗證（整數、魂核心位置），伺服器權威判定防作弊。
  'attach-core': (game, idx, payload) => game.attachCore(idx, payload.targetUid, payload.amount ?? 1, { soul: !!payload.soul }),
  'detach-core': (game, idx, payload) => game.detachCore(idx, payload.sourceUid, payload.amount ?? 1, { soul: !!payload.soul }),
  'move-core': (game, idx, payload) => game.moveCoreBetweenField(idx, payload.sourceUid, payload.targetUid, payload.amount ?? 1, { soul: !!payload.soul }),
  'swap-soul-core': (game, idx, payload) => game.swapSoulCore(idx, payload.targetUid || null),
  'declare-attack': (game, idx, payload) => game.declareAttack(idx, payload.attackerUid, payload.designatedUid || null),
  'declare-block': (game, idx, payload) => game.declareBlock(idx, payload.blockerUid || null),
  'pass-flash': (game, idx) => game.passFlash(idx),
  'soul-kourin': (game, idx, payload) => game.kourinFromSoul(idx, payload.soulUid, payload.targetUid),
  'soul-summon': (game, idx, payload) => game.summonFromSoul(idx, payload.soulUid),
  'set-mirage': (game, idx, payload) => game.setMirage(idx, payload.handIndex),
  'manifest': (game, idx, payload) => game.manifestSummon(idx, payload.handIndex),
  'activate-burst': (game, idx, payload) => game.activateBurst(idx, payload.uid),
  'skip-burst': (game, idx) => game.skipBurst(idx),
  'play-from-zone': (game, idx, payload) => game.playCardFromZone(idx, payload.zone, payload.index),
  kourin: (game, idx, payload) => game.kourinPlace(idx, payload.handIndex, payload.targetUid),
  'combine-brave': (game, idx, payload) => game.combineBrave(idx, payload.braveUid, payload.hostUid),
  'separate-brave': (game, idx, payload) => game.separateBrave(idx, payload.hostUid, payload.braveCardId || null),
  'next-step': (game) => game.nextStep(),
  mulligan: (game, idx, payload) => game.mulliganDecision(idx, payload.redraw),
  rps: (game, idx, payload) => game.rpsChoice(idx, payload.choice),
  'coin-toss': (game, idx) => game.coinToss(idx),
  'choose-first': (game, idx, payload) => game.chooseFirstPlayer(idx, payload.first === 'me' ? idx : game.opponentIndex(idx)),
  surrender: (game, idx) => game.surrender(idx),
  'choose-effect': (game, idx, payload) => game.chooseEffectTarget(idx, payload.targetKey),
  'skip-effect': (game, idx) => game.skipEffectChoice(idx),
  // 批次29：optional 可選發動確認；accept 已由 assertCanAct 驗證為布林，
  // 呼叫者身分（pendingEffectChoice.playerIdx）亦在 assertCanAct 權威驗證，
  // 執行後由 action 入口 broadcastState 廣播（比照 choose-effect）。
  'resolve-optional': (game, idx, payload) => game.resolveOptionalChoice(idx, payload.accept),
  'resolve-soul-choice': (game, idx, payload) => game.resolveSoulChoice(idx, payload.accept), // 批次39
};

async function handleDeckSync(ws, msg) {
  const reqId = typeof msg.reqId === 'string' ? msg.reqId.slice(0, 64) : null;
  try {
    // 頻率限制最先（便宜）：擋同步碼線上猜測，也避免 scrypt 被當放大攻擊。
    if (!deckSyncRateLimiter.check(ws.clientIp || 'unknown')) {
      throw new Error('同步請求過於頻繁，請稍後再試');
    }
    const code = typeof msg.code === 'string' ? msg.code.trim() : '';
    if (code.length < DECK_SYNC_LIMITS.minCodeLength || code.length > DECK_SYNC_LIMITS.maxCodeLength) {
      throw new Error(`同步碼長度需 ${DECK_SYNC_LIMITS.minCodeLength}–${DECK_SYNC_LIMITS.maxCodeLength} 字元`);
    }
    const now = Date.now();
    const key = await deckSyncStore.keyFor(code);
    const stored = deckSyncStore.get(key);

    if (msg.type === 'deck_sync_download') {
      // 不存在的同步碼與「存在但空」回傳完全相同，不洩漏存在與否。
      return send(ws, {
        type: 'deck_sync_result', reqId, action: 'download',
        collection: stored, stats: null, persisted: true, serverTime: now,
      });
    }

    // upload：整包 collection 合併進雲端（不是覆蓋），回傳合併後結果，
    // client 再把結果合併回本機，兩邊一次到位。
    const payloadJson = JSON.stringify(msg.payload ?? null);
    if (payloadJson.length > DECK_SYNC_LIMITS.maxPayloadBytes) {
      throw new Error(`同步資料過大（上限 ${Math.floor(DECK_SYNC_LIMITS.maxPayloadBytes / 1024)}KB），請減少牌組數量`);
    }
    const incoming = sanitizeCollection(msg.payload, { now });
    const merged = mergeCollections(stored, incoming, { now });
    if (merged.decks.length > DECK_SYNC_LIMITS.maxDecks) {
      throw new Error(`合併後牌組超過上限（最多 ${DECK_SYNC_LIMITS.maxDecks} 副），請先刪除不需要的牌組再同步`);
    }
    const { persisted } = deckSyncStore.save(key, merged);
    send(ws, {
      type: 'deck_sync_result', reqId, action: 'upload',
      collection: { decks: merged.decks, tombstones: merged.tombstones },
      stats: merged.stats, persisted, serverTime: now,
    });
  } catch (err) {
    send(ws, { type: 'error', reqId, message: err.message || String(err) });
  }
}

// 帳號同步：同一組同步碼同時備份牌組 + profile（暱稱/戰績/每日挑戰/段位/收藏）。
// 與 deck_sync 共用儲存鍵與頻率限制；兩邊都聯集合併、不覆蓋較新紀錄
// （合併語意見 shared/engine/deckSync.js 與 profileSync.js）。
async function handleAccountSync(ws, msg) {
  const reqId = typeof msg.reqId === 'string' ? msg.reqId.slice(0, 64) : null;
  try {
    if (!deckSyncRateLimiter.check(ws.clientIp || 'unknown')) {
      throw new Error('同步請求過於頻繁，請稍後再試');
    }
    const code = typeof msg.code === 'string' ? msg.code.trim() : '';
    if (code.length < DECK_SYNC_LIMITS.minCodeLength || code.length > DECK_SYNC_LIMITS.maxCodeLength) {
      throw new Error(`同步碼長度需 ${DECK_SYNC_LIMITS.minCodeLength}–${DECK_SYNC_LIMITS.maxCodeLength} 字元`);
    }
    const now = Date.now();
    const key = await deckSyncStore.keyFor(code);
    const stored = deckSyncStore.getAccount(key);

    if (msg.type === 'account_sync_download') {
      // 不存在的同步碼與「存在但空」回傳完全相同，不洩漏存在與否。
      return send(ws, {
        type: 'account_sync_result', reqId, action: 'download',
        collection: stored.collection, profile: stored.profile,
        stats: null, persisted: true, serverTime: now,
      });
    }

    const payload = msg.payload && typeof msg.payload === 'object' ? msg.payload : {};
    const collectionJson = JSON.stringify(payload.collection ?? null);
    if (collectionJson.length > DECK_SYNC_LIMITS.maxPayloadBytes) {
      throw new Error(`同步資料過大（上限 ${Math.floor(DECK_SYNC_LIMITS.maxPayloadBytes / 1024)}KB），請減少牌組數量`);
    }
    const profileJson = JSON.stringify(payload.profile ?? null);
    if (profileJson.length > PROFILE_SYNC_LIMITS.maxPayloadBytes) {
      throw new Error('戰績同步資料過大，請先清除部分本機戰績再同步');
    }
    const incomingCollection = sanitizeCollection(payload.collection, { now });
    const incomingProfile = sanitizeProfile(payload.profile, { now });
    const mergedCollection = mergeCollections(stored.collection, incomingCollection, { now });
    if (mergedCollection.decks.length > DECK_SYNC_LIMITS.maxDecks) {
      throw new Error(`合併後牌組超過上限（最多 ${DECK_SYNC_LIMITS.maxDecks} 副），請先刪除不需要的牌組再同步`);
    }
    const mergedProfile = mergeProfiles(stored.profile, incomingProfile, { now });
    const { persisted } = deckSyncStore.saveAccount(key, mergedCollection, mergedProfile.profile);
    send(ws, {
      type: 'account_sync_result', reqId, action: 'upload',
      collection: { decks: mergedCollection.decks, tombstones: mergedCollection.tombstones },
      profile: mergedProfile.profile,
      stats: { decks: mergedCollection.stats, profile: mergedProfile.stats },
      persisted, serverTime: now,
    });
  } catch (err) {
    send(ws, { type: 'error', reqId, message: err.message || String(err) });
  }
}

// 全域排行榜（批次22）：上報/查榜走一次性 WS 請求（仿 deck_sync 的
// reqId 模式）。榮譽榜性質見 leaderboardStore.js 檔頭——分數本機
// 保存、無法驗證，夾值與限流只是減緩洗分。
function handleLeaderboard(ws, msg) {
  const reqId = typeof msg.reqId === 'string' ? msg.reqId.slice(0, 64) : null;
  try {
    if (!leaderboardRateLimiter.check(ws.clientIp || 'unknown')) {
      throw new Error('排行榜請求過於頻繁，請稍後再試');
    }
    if (msg.type === 'leaderboard_list') {
      return send(ws, {
        type: 'leaderboard_result', reqId, action: 'list',
        entries: leaderboardStore.list(msg.limit),
        total: leaderboardStore.size,
        persisted: leaderboardStore.persisted,
        limits: LEADERBOARD_LIMITS,
        serverTime: Date.now(),
      });
    }
    // recent 有帶才傳入 store：欄位缺席＝舊版 client 相容路徑，
    // 不能補 undefined/[] 混淆（批次23，見 leaderboardStore.js）。
    const result = leaderboardStore.submit({
      playerId: msg.playerId,
      nickname: sanitizeNickname(msg.nickname),
      rating: sanitizeRating(msg.rating),
      wins: msg.wins,
      losses: msg.losses,
      ...('recent' in msg ? { recent: msg.recent } : {}),
    });
    if (!result.ok) throw new Error(result.error);
    send(ws, {
      type: 'leaderboard_result', reqId, action: 'submit',
      ...result, // 含 verification（批次23 一致性驗證結果）
      verification: result.verification,
      entries: leaderboardStore.list(),
      limits: LEADERBOARD_LIMITS,
      serverTime: Date.now(),
    });
  } catch (err) {
    send(ws, { type: 'error', reqId, message: err.message || String(err) });
  }
}

// 關房：通知觀戰者房間已關閉並解除其觀戰身分（玩家端的 opponent_left 由呼叫端送）。
function closeRoom(room) {
  for (const t of room.disconnectTimers) if (t) clearTimeout(t);
  for (const ws of room.spectators) {
    ws.spectatingRoomCode = null;
    if (ws.readyState === ws.OPEN) send(ws, { type: 'room_closed', code: room.code });
  }
  room.spectators.clear();
  rooms.delete(room.code);
  scheduleLobbyBroadcast();
}

// 觀戰者離開（主動或斷線）：移出房間並通知人數變化。
function removeSpectator(ws) {
  const code = ws.spectatingRoomCode;
  if (!code) return false;
  ws.spectatingRoomCode = null;
  const room = rooms.get(code);
  if (room && room.spectators.delete(ws)) room.broadcastSpectatorCount();
  return true;
}


// ---- Web Push 每日挑戰提醒（批次13）----
// VAPID 金鑰/訂閱儲存見 pushStore.js。限制（據實）：免費平台檔案系統
// 不持久、休眠時定時器不跑——休眠期間不推播，醒來後當天補推一次；
// 金鑰/訂閱遺失時 client 開頁自動重新訂閱。伺服器不知道本機每日挑戰
// 完成狀態，靠 client 回報 push_done_today 跳過當天推播。
const pushStore = new PushStore(
  process.env.PUSH_STORE_FILE || join(__dirname, '../data/push-subscriptions.json'),
);
if (!pushStore.enabled) console.warn(`Web Push 已停用：${pushStore.error || 'VAPID 設定錯誤'}`);
const pushRateLimiter = new RateLimiter(Number(process.env.PUSH_RATE_LIMIT) || 30);
const pushTestRateLimiter = new RateLimiter(Number(process.env.PUSH_TEST_RATE_LIMIT) || 5);
let pushTickRunning = false;
async function pushSchedulerTick(now = Date.now()) {
  if (!pushStore.enabled || pushTickRunning) return;
  pushTickRunning = true;
  try {
    for (const { sub, localDateKey } of duePushSubscriptions(pushStore.list(), now)) {
      pushStore.markAttempt(sub.endpoint, now);
      try {
        const result = await sendPushNotification(sub, {
          title: '📅 Battle Spirits 每日挑戰',
          body: '今日挑戰提醒：來打一場維持連勝！（已完成可忽略）',
          url: '/client/index.html',
          tag: 'bs-daily-challenge',
        }, { vapid: pushStore.vapid, subject: pushStore.subject });
        if (result.gone) pushStore.remove(sub.endpoint);
        else if (result.ok) pushStore.markSent(sub.endpoint, localDateKey);
        else console.warn(`push 發送失敗 status=${result.status}`);
      } catch (err) {
        console.warn(`push 發送錯誤：${err.message || err}`);
      }
    }
  } finally {
    pushTickRunning = false;
  }
}
const pushTimer = setInterval(() => { pushSchedulerTick(); }, Number(process.env.PUSH_TICK_MS) || 60000);
pushTimer.unref?.();

function pushResult(ws, reqId, action, extra = {}) {
  send(ws, {
    type: 'push_result', reqId, action, ok: true,
    enabled: pushStore.enabled,
    publicKey: pushStore.vapid?.publicKey || null,
    persisted: pushStore.persisted,
    vapidSource: pushStore.vapidSource,
    message: pushStore.error || null,
    ...extra,
  });
}

async function handlePush(ws, msg) {
  const reqId = typeof msg.reqId === 'string' ? msg.reqId.slice(0, 64) : null;
  const action = msg.type.replace('push_', '');
  try {
    if (!pushRateLimiter.check(ws.clientIp || 'unknown')) throw new Error('推播請求過於頻繁，請稍後再試');
    if (msg.type === 'push_config') return pushResult(ws, reqId, action);
    if (!pushStore.enabled) throw new Error(`伺服器 Web Push 未啟用：${pushStore.error || 'VAPID 設定錯誤'}`);
    if (msg.type === 'push_subscribe') {
      const clean = sanitizeSubscription(msg.subscription, {
        notifyTime: msg.notifyTime, timezone: msg.timezone,
      });
      pushStore.upsert(clean);
      return pushResult(ws, reqId, action, { endpoint: clean.endpoint });
    }
    const endpoint = typeof msg.endpoint === 'string' ? msg.endpoint : '';
    if (msg.type === 'push_unsubscribe') {
      return pushResult(ws, reqId, action, { removed: pushStore.remove(endpoint) });
    }
    if (msg.type === 'push_done_today') {
      return pushResult(ws, reqId, action, { marked: pushStore.markDone(endpoint, msg.dateKey) });
    }
    if (msg.type === 'push_test') {
      if (!pushTestRateLimiter.check(ws.clientIp || 'unknown')) throw new Error('測試推播過於頻繁，請稍後再試');
      const sub = pushStore.get(endpoint);
      if (!sub) throw new Error('找不到你的推播訂閱，請先開啟推播');
      const result = await sendPushNotification(sub, {
        title: '🔔 Battle Spirits 推播測試',
        body: '推播設定成功！每日挑戰提醒會在你設定的時間送達。',
        url: '/client/index.html',
        tag: 'bs-push-test',
      }, { vapid: pushStore.vapid, subject: pushStore.subject, ttlSeconds: 3600 });
      if (result.gone) pushStore.remove(endpoint);
      if (!result.ok) throw new Error(`推播服務回應 ${result.status}，請重新訂閱後再試`);
      return pushResult(ws, reqId, action, { sent: true, status: result.status });
    }
    throw new Error('未知的推播操作');
  } catch (err) {
    send(ws, {
      type: 'push_result', reqId, action, ok: false,
      enabled: pushStore.enabled,
      publicKey: pushStore.vapid?.publicKey || null,
      persisted: pushStore.persisted,
      vapidSource: pushStore.vapidSource,
      message: err.message || String(err),
    });
  }
}

// ---- 線上錦標賽房（批次13）----
// 錦標賽連線（tourn_*）與對戰房連線分開：輪到某位選手時伺服器開一般
// 對戰房並送 tourn_match {code, token, playerIndex}，client 以既有
// rejoin_room 流程進房（bs_online_session）。AI vs AI 伺服器快速模擬；
// 真人 vs AI 由伺服器驅動 AI 側（driveServerAi）。棄賽判負見
// tournamentRoom.js 檔頭說明。
const TOURN_MATCH_JOIN_MS = Number(process.env.TOURN_MATCH_JOIN_MS) || 5 * 60 * 1000;
const tournRateLimiter = new RateLimiter(Number(process.env.TOURN_RATE_LIMIT) || 30);

function tournYou(t, entrantId) {
  const e = t.room.entrant(entrantId);
  return {
    entrantId,
    host: t.room.hostId === entrantId,
    ready: !!e?.ready,
    eliminated: e?.eliminatedRound !== null && e?.eliminatedRound !== undefined,
    champion: t.room.championId === entrantId,
  };
}

function sendTournState(ws, t, entrantId, extra = {}) {
  send(ws, {
    type: 'tourn_state', tournament: t.room.snapshot(),
    you: tournYou(t, entrantId), ...extra,
  });
}

function broadcastTournament(t) {
  for (const e of t.room.humans()) {
    const ws = t.sockets.get(e.id);
    if (ws && ws.readyState === ws.OPEN) sendTournState(ws, t, e.id);
  }
  scheduleLobbyBroadcast();
}

function aiDecksForFormat(format) {
  const official = startersData.filter((d) => d.group === 'standard' || d.group === 'eternal');
  const same = official.filter((d) => d.format === format);
  return same.length ? same : official;
}

// 為一場含真人的比賽開對戰房並通知選手進房。
function createTournamentBattleRoom(t, match) {
  const entrants = [t.room.entrant(match.aId), t.room.entrant(match.bId)];
  const code = makeCode();
  const room = new Room(code);
  room.format = t.room.format;
  room.decks = entrants.map((e) => t.decks.get(e.id));
  room.nicknames = entrants.map((e) => e.name);
  room.tournamentRef = {
    code: t.room.code, round: match.round, index: match.index,
    entrantIds: [match.aId, match.bId],
  };
  const aiIdx = entrants.findIndex((e) => e.isAi);
  room.aiIndex = aiIdx === -1 ? null : aiIdx;
  room.aiDifficulty = t.room.difficulty;
  entrants.forEach((e, i) => {
    room.tokens[i] = e.isAi ? null : randomBytes(16).toString('hex');
  });
  rooms.set(code, room);
  match.roomCode = code;
  const humanPlayers = entrants.map((e, i) => (e.isAi ? null : i)).filter((i) => i !== null);
  room.game = new Game(room.decks, db, {
    humanPlayers,
    aiDifficulties: room.aiIndex !== null ? { [room.aiIndex]: room.aiDifficulty } : {},
    mulliganPhase: true,
    firstPlayerChoice: true,
  });
  room.game.start();
  if (room.aiIndex !== null) driveServerAi(room.game, room.aiIndex, room.aiDifficulty);
  entrants.forEach((e, i) => {
    if (e.isAi) return;
    const ws = t.sockets.get(e.id);
    if (ws && ws.readyState === ws.OPEN) {
      send(ws, {
        type: 'tourn_match', tournamentCode: t.room.code,
        code, playerIndex: i, token: room.tokens[i],
        round: match.round, index: match.index,
        roundName: ONLINE_ROUND_NAMES[match.round],
        opponentName: entrants[i === 0 ? 1 : 0].name,
        vsAi: entrants[i === 0 ? 1 : 0].isAi,
        joinWithinMs: TOURN_MATCH_JOIN_MS,
      });
    }
    // 逾時未進對戰房判負（rejoin_room 會清除此計時器；進房後斷線改走
    // 既有重連寬限，逾時同樣判負）。
    room.disconnectTimers[i] = setTimeout(() => {
      const still = rooms.get(code);
      if (!still || still.sockets[i] || still.game?.winner !== null) return;
      forfeitTournamentBattle(still, i);
    }, TOURN_MATCH_JOIN_MS);
    room.disconnectTimers[i].unref?.();
  });
  if (room.game.winner !== null) checkTournamentBattleEnd(room);
}

// 推進賽程：AI vs AI 立即模擬結算（可能連鎖產生下一輪 AI 場），
// 含真人場開對戰房。最後廣播最新賽程表。
function advanceTournament(t) {
  let guard = 0;
  while (t.room.status === 'running' && guard++ < 20) {
    let simulated = false;
    for (const match of t.room.pendingMatches()) {
      if (match.roomCode) continue;
      const a = t.room.entrant(match.aId);
      const b = t.room.entrant(match.bId);
      if (a.isAi && b.isAi) {
        const { winnerIndex } = simulateAiMatch(
          t.decks.get(a.id), t.decks.get(b.id), db, { difficulty: t.room.difficulty },
        );
        t.room.recordResult(match.round, match.index, winnerIndex === 0 ? a.id : b.id);
        simulated = true;
      } else {
        createTournamentBattleRoom(t, match);
      }
    }
    if (!simulated) break;
  }
  broadcastTournament(t);
  if (t.room.status === 'finished') {
    // 冠軍產生後保留賽程表供查看，30 分鐘後回收（對戰房另有清理計時）。
    const timer = setTimeout(() => {
      tournaments.delete(t.room.code);
      scheduleLobbyBroadcast();
    }, 30 * 60 * 1000);
    timer.unref?.();
  }
}

// 對戰房分出勝負後寫回賽程並推進（冪等：recordResult 重複回 false）。
function checkTournamentBattleEnd(room, { forfeit = false } = {}) {
  const ref = room.tournamentRef;
  if (!ref || !room.game || room.game.winner === null) return false;
  const t = tournaments.get(ref.code);
  if (!t) return false;
  const winnerId = ref.entrantIds[room.game.winner];
  if (!t.room.recordResult(ref.round, ref.index, winnerId, { forfeit })) return false;
  for (const timer of room.disconnectTimers) if (timer) clearTimeout(timer);
  room.disconnectTimers = [null, null];
  // 結果盤面保留供選手查看，15 分鐘後關房回收。
  const cleanup = setTimeout(() => { if (rooms.has(room.code)) closeRoom(room); }, 15 * 60 * 1000);
  cleanup.unref?.();
  advanceTournament(t);
  return true;
}

// 棄賽判負：以投降結束對局（對手畫面看到勝利），寫回賽程推進。
function forfeitTournamentBattle(room, loserIndex) {
  if (!room.game || room.game.winner !== null) return checkTournamentBattleEnd(room);
  try {
    room.game.surrender(loserIndex);
  } catch { /* 已結束等情況忽略，交給 checkTournamentBattleEnd */ }
  room.broadcastState();
  return checkTournamentBattleEnd(room, { forfeit: true });
}

// 錦標賽連線斷開：大廳階段移除參賽者；開賽後僅標記離線，
// 該場勝負由對戰房進房逾時/斷線寬限判負（可 tourn_rejoin 回來）。
function handleTournamentDisconnect(ws) {
  const t = tournaments.get(ws.tournCode);
  ws.tournCode = null;
  const entrantId = ws.tournEntrantId;
  ws.tournEntrantId = null;
  if (!t || !entrantId) return;
  if (t.sockets.get(entrantId) !== ws) return; // 已被重連取代
  t.sockets.delete(entrantId);
  const entrant = t.room.entrant(entrantId);
  if (entrant) entrant.connected = false;
  if (t.room.status === 'lobby') {
    t.room.removeHuman(entrantId);
    t.decks.delete(entrantId);
    t.tokens.delete(entrantId);
    if (!t.room.humans().length) tournaments.delete(t.room.code);
  }
  broadcastTournament(t);
}

// maxPayload 1MB：同步 payload 上限 512KB 在 handleDeckSync 內優雅拒絕，
// 這裡是傳輸層硬上限，防超大訊息吃記憶體（對局訊息遠小於此）。
// ---- 靜態前端 + 健康檢查（與 WebSocket 同 port，Render 單一服務部署）----
// 只公開 client/ 與 shared/（前端相對路徑 ../shared/... 需要），
// server 原始碼、tools/、README 等一律不 serve。
const projectRoot = join(__dirname, '../..');
const STATIC_ROOTS = ['client', 'shared'];
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};
const GZIP_EXTS = new Set(['.html', '.js', '.css', '.json', '.webmanifest', '.svg']);

function serveStatic(req, res) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    res.writeHead(400).end('Bad Request');
    return;
  }
  // 批次76：首頁在線人數（輕量 JSON，不用先開 WebSocket）。
  // online＝目前 WebSocket 連線數（大廳/好友/對局合計，一人多分頁
  // 會多算），前端文案誠實標示；房間只給數量不給房號/暱稱。
  if (pathname === '/api/presence') {
    const info = lobbyInfo();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({
      online: info.online, queues: info.queues, activeGames: info.activeGames,
      spectators: info.spectators, publicRooms: info.publicRooms.length,
      spectatableRooms: info.spectatableRooms.length,
      openTournaments: info.openTournaments.length, at: Date.now(),
    }));
    return;
  }
  if (pathname === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('ok');
    return;
  }
  if (pathname === '/' || pathname === '/client' || pathname === '/client/') {
    res.writeHead(302, { Location: '/client/index.html' });
    res.end();
    return;
  }
  const rel = normalize(pathname).replace(/^[/\\]+/, '');
  const top = rel.split(sep)[0];
  if (!STATIC_ROOTS.includes(top)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not Found');
    return;
  }
  const filePath = join(projectRoot, rel);
  // 路徑穿越防護：解析後必須仍在允許的目錄內
  if (!filePath.startsWith(join(projectRoot, top) + sep)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not Found');
    return;
  }
  let stat;
  try {
    stat = statSync(filePath);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not Found');
    return;
  }
  if (!stat.isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not Found');
    return;
  }
  const ext = extname(filePath).toLowerCase();
  // ETag（批次8 首屏加速）：no-cache 的 HTML/SW 與短快取資源重訪時
  // 帶 If-None-Match，未改版就回 304 不傳內容（index/JS/JSON 都省流量）。
  const etag = `"${stat.size.toString(36)}-${Math.floor(stat.mtimeMs).toString(36)}"`;
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    ETag: etag,
    // HTML 與 service worker 不快取，確保新版即時生效；其餘短快取
    // 批次71：JS/CSS 改 no-cache（ETag 304 驗證、未改版不傳內容）；
    // 原 max-age=3600 讓手機最長 1 小時吃舊版程式碼不更新。
    'Cache-Control': (ext === '.html' || ext === '.js' || ext === '.css' || filePath.endsWith('sw.js'))
      ? 'no-cache'
      : ext === '.png' || ext === '.webp' ? 'public, max-age=604800' : 'public, max-age=3600',
  };
  const ifNoneMatch = req.headers['if-none-match'];
  if (ifNoneMatch && ifNoneMatch.split(',').map((t) => t.trim()).includes(etag)) {
    res.writeHead(304, headers);
    res.end();
    return;
  }
  const acceptGzip = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  if (acceptGzip && GZIP_EXTS.has(ext) && stat.size > 1024) {
    headers['Content-Encoding'] = 'gzip';
    headers.Vary = 'Accept-Encoding';
    res.writeHead(200, headers);
    if (req.method === 'HEAD') { res.end(); return; }
    createReadStream(filePath).pipe(createGzip()).pipe(res);
    return;
  }
  headers['Content-Length'] = stat.size;
  res.writeHead(200, headers);
  if (req.method === 'HEAD') { res.end(); return; }
  createReadStream(filePath).pipe(res); // 串流傳輸，cards.json 26MB 不全載入記憶體
}

const httpServer = createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end('Method Not Allowed');
    return;
  }
  serveStatic(req, res);
});
const wss = new WebSocketServer({ server: httpServer, maxPayload: 1024 * 1024 });
httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`Battle Spirits 伺服器已啟動（靜態前端 + WebSocket 同 port），監聽 0.0.0.0:${PORT}`);
});

wss.on('connection', (ws, req) => {
  ws.roomCode = null;
  ws.playerIndex = null;
  ws.spectatingRoomCode = null; // 觀戰中的房號（與 player 身分互斥）
  ws.nickname = '';
  ws.queueFormat = null;
  ws.lobbyWatch = false;
  ws.friendId = null; // 好友在線登記（批次16）
  ws.friendNickname = '';
  ws.friendWatchIds = new Set();
  ws.tournCode = null; // 線上錦標賽房（批次13；與對戰房身分分開連線）
  ws.tournEntrantId = null;
  ws.chatTimes = []; // 聊天頻率限制（滑動視窗）
  ws.danmakuTimes = []; // 觀戰彈幕/表情頻率限制（批次17，較嚴）
  // 頻率限制用：部署平台 proxy 後以 x-forwarded-for 第一個為準（僅用於限流，
  // 偽造只會讓自己被限，不影響身分判定）。
  const forwarded = req.headers['x-forwarded-for'];
  ws.clientIp = (typeof forwarded === 'string' && forwarded.split(',')[0].trim())
    || req.socket.remoteAddress || 'unknown';

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return send(ws, { type: 'error', message: '訊息格式錯誤' });
    }

    if (msg.type === 'deck_sync_upload' || msg.type === 'deck_sync_download') {
      handleDeckSync(ws, msg);
      return;
    }
    if (msg.type === 'account_sync_upload' || msg.type === 'account_sync_download') {
      handleAccountSync(ws, msg);
      return;
    }
    if (typeof msg.type === 'string' && msg.type.startsWith('push_')) {
      handlePush(ws, msg);
      return;
    }
    if (msg.type === 'leaderboard_submit' || msg.type === 'leaderboard_list') {
      handleLeaderboard(ws, msg);
      return;
    }

    try {

      if (msg.type === 'friend_presence') {
        if (!friendRateLimiter.check(ws.clientIp || 'unknown')) {
          throw new Error('好友請求過於頻繁，請稍後再試');
        }
        const friendId = typeof msg.friendId === 'string' ? msg.friendId.trim().toUpperCase() : '';
        if (!FRIEND_ID_RE.test(friendId)) throw new Error('好友 ID 格式不正確');
        const watchIds = Array.isArray(msg.friendIds)
          ? [...new Set(msg.friendIds
            .filter((id) => typeof id === 'string' && FRIEND_ID_RE.test(id.trim().toUpperCase()))
            .map((id) => id.trim().toUpperCase()))].slice(0, 100)
          : [];
        if (ws.friendId && ws.friendId !== friendId) unregisterFriendPresence(ws);
        const wasOnline = (friendSockets.get(friendId)?.size || 0) > 0;
        ws.friendId = friendId;
        ws.friendNickname = sanitizeNickname(msg.nickname);
        ws.friendWatchIds = new Set(watchIds.filter((id) => id !== friendId));
        if (!friendSockets.has(friendId)) friendSockets.set(friendId, new Set());
        friendSockets.get(friendId).add(ws);
        send(ws, { type: 'friend_presence', online: friendOnlineList(ws) });
        if (!wasOnline) notifyFriendWatchers(friendId, true, ws.friendNickname, ws);
        return;
      }
      if (msg.type === 'friend_challenge') {
        if (!friendRateLimiter.check(ws.clientIp || 'unknown')) {
          throw new Error('好友請求過於頻繁，請稍後再試');
        }
        if (!ws.friendId) throw new Error('請先登記好友身分再送出挑戰');
        const toFriendId = typeof msg.toFriendId === 'string' ? msg.toFriendId.trim().toUpperCase() : '';
        if (!FRIEND_ID_RE.test(toFriendId)) throw new Error('好友 ID 格式不正確');
        if (toFriendId === ws.friendId) throw new Error('不能挑戰自己');
        const roomCode = typeof msg.roomCode === 'string' ? msg.roomCode.trim().toUpperCase() : '';
        const room = rooms.get(roomCode);
        if (!room) throw new Error('挑戰房間不存在（可能已關閉），請重新建立挑戰房');
        if (room.sockets[1]) throw new Error('挑戰房間已滿');
        const targets = [...(friendSockets.get(toFriendId) || [])]
          .filter((s) => s !== ws && s.readyState === s.OPEN);
        for (const target of targets) {
          send(target, {
            type: 'friend_challenge',
            fromFriendId: ws.friendId,
            fromNickname: ws.friendNickname || ws.nickname || '',
            roomCode,
          });
        }
        send(ws, { type: 'friend_challenge_result', ok: true, delivered: targets.length > 0, toFriendId });
        return;
      }

      if (msg.type === 'lobby_subscribe') {
        ws.lobbyWatch = true;
        if (typeof msg.nickname === 'string') ws.nickname = sanitizeNickname(msg.nickname);
        send(ws, lobbyInfo());
        // 進大廳補送最近歷史（上限 50 則），client 以 id 去重合併。
        send(ws, { type: 'lobby_chat_history', messages: lobbyChatStore.history, persisted: lobbyChatStore.persisted });
        return;
      }
      if (msg.type === 'lobby_chat') {
        if (!ws.lobbyWatch) throw new Error('請先進入大廳才能聊天');
        if (typeof msg.nickname === 'string') ws.nickname = sanitizeNickname(msg.nickname);
        const checked = sanitizeChatText(msg.text);
        if (!checked.ok) throw new Error(checked.error);
        if (!chatRateAllowed(ws.chatTimes)) throw new Error('訊息太頻繁，請稍等一下');
        const message = sanitizeLobbyMessage({
          id: `lobby_${Date.now().toString(36)}_${++lobbyChatSeq}`,
          nickname: ws.nickname || '匿名玩家',
          text: checked.text,
          at: Date.now(),
        });
        // 批次66：廣播實際存入的訊息（id 已保證且不與歷史碰撞）。
        const stored = lobbyChatStore.addMessage(message);
        if (stored) broadcastLobbyChat(stored);
        return;
      }
      if (msg.type === 'lobby_chat_report') {
        if (!ws.lobbyWatch) throw new Error('請先進入大廳才能檢舉');
        if (!chatRateAllowed(ws.chatTimes)) throw new Error('操作太頻繁，請稍等一下');
        const messageId = typeof msg.messageId === 'string' ? msg.messageId.slice(0, 64) : '';
        const result = lobbyChatStore.report(
          messageId, reporterHash(ws.clientIp || 'unknown', ws.nickname || ''), msg.reason,
        );
        if (!result.ok) throw new Error('這則訊息已不存在（可能已被隱藏或過期）');
        send(ws, { type: 'lobby_chat_reported', messageId, reportCount: result.reportCount, hidden: result.hidden, duplicate: result.duplicate });
        if (result.hidden) {
          for (const client of wss.clients) {
            if (client.lobbyWatch && client.readyState === client.OPEN) {
              send(client, { type: 'lobby_chat_removed', messageId });
            }
          }
        }
        return;
      }
      if (msg.type === 'lobby_unsubscribe') {
        ws.lobbyWatch = false;
        return;
      }


      if (typeof msg.type === 'string' && msg.type.startsWith('tourn_')) {
        if (!tournRateLimiter.check(ws.clientIp || 'unknown')) {
          throw new Error('錦標賽請求過於頻繁，請稍後再試');
        }
        if (msg.type === 'tourn_create' || msg.type === 'tourn_join') {
          if (ws.tournCode) throw new Error('你已經在錦標賽房裡了');
          if (ws.roomCode) throw new Error('你已經在對戰房裡了');
          ws.nickname = sanitizeNickname(msg.nickname);
          const result = validateDeck(msg.deck, db);
          if (!result.valid) throw new Error('卡組不合法：' + result.errors.join('；'));
          let t;
          if (msg.type === 'tourn_create') {
            const code = makeCode();
            t = {
              room: new TournamentRoom(code, {
                format: msg.deck.format, difficulty: msg.difficulty,
              }),
              decks: new Map(), sockets: new Map(), tokens: new Map(),
            };
            tournaments.set(code, t);
          } else {
            const code = typeof msg.code === 'string' ? msg.code.trim().toUpperCase() : '';
            t = tournaments.get(code);
            if (!t) throw new Error('找不到錦標賽房，請確認房號');
            if (msg.deck.format !== t.room.format) {
              throw new Error(`賽制不符：此錦標賽為 ${t.room.format}，你的牌組為 ${msg.deck.format}`);
            }
          }
          const entrant = t.room.addHuman({
            name: ws.nickname, deckId: msg.deck.id, deckName: msg.deck.name,
          });
          const token = randomBytes(16).toString('hex');
          t.decks.set(entrant.id, msg.deck);
          t.sockets.set(entrant.id, ws);
          t.tokens.set(entrant.id, token);
          ws.tournCode = t.room.code;
          ws.tournEntrantId = entrant.id;
          sendTournState(ws, t, entrant.id, { token });
          broadcastTournament(t);
          return;
        }
        if (msg.type === 'tourn_rejoin') {
          const code = typeof msg.code === 'string' ? msg.code.trim().toUpperCase() : '';
          const t = tournaments.get(code);
          if (!t) throw new Error('找不到錦標賽房（可能已結束回收）');
          const entrantId = [...t.tokens.entries()].find(([, tok]) => tok === msg.token)?.[0];
          if (!entrantId || !t.room.entrant(entrantId)) throw new Error('錦標賽重連憑證無效');
          const old = t.sockets.get(entrantId);
          if (old && old !== ws) { try { old.close(); } catch { /* ignore */ } }
          t.sockets.set(entrantId, ws);
          ws.tournCode = code;
          ws.tournEntrantId = entrantId;
          t.room.entrant(entrantId).connected = true;
          sendTournState(ws, t, entrantId, { token: msg.token });
          // 若正輪到他打且對戰房已開，補送 tourn_match 讓他進房。
          const pending = t.room.pendingMatches()
            .find((m) => (m.aId === entrantId || m.bId === entrantId) && m.roomCode);
          if (pending) {
            const battle = rooms.get(pending.roomCode);
            const idx = pending.aId === entrantId ? 0 : 1;
            if (battle && battle.game?.winner === null) {
              send(ws, {
                type: 'tourn_match', tournamentCode: code,
                code: pending.roomCode, playerIndex: idx, token: battle.tokens[idx],
                round: pending.round, index: pending.index,
                roundName: ONLINE_ROUND_NAMES[pending.round],
                opponentName: t.room.entrant(idx === 0 ? pending.bId : pending.aId)?.name || '',
                vsAi: !!t.room.entrant(idx === 0 ? pending.bId : pending.aId)?.isAi,
                joinWithinMs: TOURN_MATCH_JOIN_MS,
              });
            }
          }
          broadcastTournament(t);
          return;
        }
        const t = tournaments.get(ws.tournCode);
        if (!t || !ws.tournEntrantId) throw new Error('你不在錦標賽房裡');
        if (msg.type === 'tourn_ready') {
          t.room.setReady(ws.tournEntrantId, msg.ready === true);
          broadcastTournament(t);
          return;
        }
        if (msg.type === 'tourn_start') {
          if (t.room.hostId !== ws.tournEntrantId) throw new Error('只有房主可以開賽');
          const addedAi = t.room.start({ aiDecks: aiDecksForFormat(t.room.format) });
          for (const { entrant, deck } of addedAi) t.decks.set(entrant.id, deck);
          advanceTournament(t);
          return;
        }
        if (msg.type === 'tourn_leave') {
          const entrantId = ws.tournEntrantId;
          ws.tournCode = null;
          ws.tournEntrantId = null;
          t.sockets.delete(entrantId);
          const entrant = t.room.entrant(entrantId);
          if (entrant) entrant.connected = false;
          if (t.room.status === 'lobby') {
            t.room.removeHuman(entrantId);
            t.decks.delete(entrantId);
            t.tokens.delete(entrantId);
            if (!t.room.humans().length) tournaments.delete(t.room.code);
            broadcastTournament(t);
          } else if (t.room.status === 'running') {
            // 開賽後離開＝該場判負（對戰房已開就以投降結束該局）。
            const pending = t.room.pendingMatches()
              .find((m) => m.aId === entrantId || m.bId === entrantId);
            const battle = pending?.roomCode ? rooms.get(pending.roomCode) : null;
            if (battle && battle.game?.winner === null) {
              forfeitTournamentBattle(battle, pending.aId === entrantId ? 0 : 1);
            } else if (t.room.forfeitEntrant(entrantId)) {
              advanceTournament(t);
            } else {
              broadcastTournament(t);
            }
          }
          send(ws, { type: 'tourn_left' });
          return;
        }
        throw new Error('未知的錦標賽操作');
      }

      if (msg.type === 'queue_join') {
        if (!queueRateLimiter.check(ws.clientIp || 'unknown')) {
          throw new Error('配對請求過於頻繁，請稍後再試');
        }
        if (ws.queueFormat) throw new Error('你已經在配對佇列中了');
        if (ws.roomCode) throw new Error('你已經在房間裡了');
        if (ws.spectatingRoomCode) throw new Error('觀戰中不能配對，請先離開觀戰');
        ws.nickname = sanitizeNickname(msg.nickname);
        const deck = msg.deck;
        const result = validateDeck(deck, db);
        if (!result.valid) throw new Error('卡組不合法：' + result.errors.join('；'));
        const format = deck.format;
        const list = matchQueues.get(format);
        // 清掉已斷線的殘留等待者，避免配到死連線
        for (let i = list.length - 1; i >= 0; i--) {
          if (list[i].ws.readyState !== list[i].ws.OPEN) {
            list[i].ws.queueFormat = null;
            list.splice(i, 1);
          }
        }
        if (list.length >= QUEUE_CAP_PER_FORMAT) throw new Error('配對佇列已滿，請稍後再試');
        const rating = sanitizeRating(msg.rating);
        const entry = { ws, deck, nickname: ws.nickname, friendId: cleanRoomFriendId(msg.friendId), rating, enqueuedAt: Date.now() };
        list.push(entry);
        ws.queueFormat = format;
        // 先試著配接近分數的等待者；配不到就留在佇列，視窗隨等待放寬，
        // 定期重掃會在放寬後自動配上（tryMatchQueue）。
        tryMatchQueue(format);
        if (ws.queueFormat === format) {
          send(ws, {
            type: 'queue_joined', format, position: list.indexOf(entry) + 1,
            rating, tier: rankTierFor(rating).label,
          });
          scheduleLobbyBroadcast();
        }
        return;
      }

      if (msg.type === 'queue_leave') {
        removeFromQueue(ws);
        send(ws, { type: 'queue_left' });
        return;
      }

      if (msg.type === 'create_room') {
        if (ws.roomCode) throw new Error('你已經在房間裡了');
        if (ws.spectatingRoomCode) throw new Error('觀戰中不能建立房間，請先離開觀戰');
        ws.nickname = sanitizeNickname(msg.nickname);
        // 房間密碼（批次23）：先驗長度，錯誤不建房、不占房間狀態。
        const roomPassword = cleanCreateRoomPassword(msg.password);
        const deck = msg.deck;
        const result = validateDeck(deck, db);
        if (!result.valid) throw new Error('卡組不合法：' + result.errors.join('；'));
        const chapter = normalizeChapter(msg.chapter);
        const chResult = validateChapterDeck(deck, db, chapter);
        if (!chResult.valid) throw new Error(chResult.errors.join('；'));
        const code = makeCode();
        const room = new Room(code);
        room.isPublic = msg.public === true;
        room.spectatorSeeHands = msg.spectatorSeeHands === true; // 批次94 房主明示才開
        // 只存雜湊（房號當 salt），明文用完即棄、不回傳。
        room.passwordHash = roomPassword ? hashRoomPassword(code, roomPassword) : null;
        room.format = deck.format;
        room.chapter = chapter;
        room.sockets[0] = ws;
        room.decks[0] = deck;
        room.tokens[0] = randomBytes(16).toString('hex');
        room.nicknames[0] = ws.nickname;
        room.friendIds[0] = cleanRoomFriendId(msg.friendId);
        rooms.set(code, room);
        ws.roomCode = code;
        ws.playerIndex = 0;
        send(ws, { type: 'room_created', code, playerIndex: 0, token: room.tokens[0], nicknames: [...room.nicknames], friendIds: [...room.friendIds], hasPassword: !!room.passwordHash, isPublic: room.isPublic, spectatorSeeHands: room.spectatorSeeHands, chapter: room.chapter });
        scheduleLobbyBroadcast();
        return;
      }

      if (msg.type === 'join_room') {
        if (ws.roomCode) throw new Error('你已經在房間裡了');
        if (ws.spectatingRoomCode) throw new Error('觀戰中不能加入對局，請先離開觀戰');
        ws.nickname = sanitizeNickname(msg.nickname);
        const room = rooms.get(msg.code);
        if (!room) throw new Error('找不到房間，請確認房號');
        if (room.sockets[1]) throw new Error('房間已滿（可以改用觀戰加入）');
        // 房間密碼（批次23）：有密碼須帶正確 password；限流與
        // 觀戰共用計數（assertRoomPassword）。
        assertRoomPassword(ws, room, msg.password, {
          missingMessage: '此房間需要密碼',
          wrongMessage: '房間密碼錯誤',
        });
        const result = validateDeck(msg.deck, db);
        if (!result.valid) throw new Error('卡組不合法：' + result.errors.join('；'));
        const chResult = validateChapterDeck(msg.deck, db, room.chapter);
        if (!chResult.valid) throw new Error(chResult.errors.join('；'));
        room.sockets[1] = ws;
        room.decks[1] = msg.deck;
        room.tokens[1] = randomBytes(16).toString('hex');
        room.nicknames[1] = ws.nickname;
        room.friendIds[1] = cleanRoomFriendId(msg.friendId);
        ws.roomCode = room.code;
        ws.playerIndex = 1;
        send(ws, { type: 'joined', code: room.code, playerIndex: 1, token: room.tokens[1], nicknames: [...room.nicknames], friendIds: [...room.friendIds], hasPassword: !!room.passwordHash, chapter: room.chapter || 'none' });
        send(room.sockets[0], { type: 'opponent_joined', nicknames: [...room.nicknames], friendIds: [...room.friendIds] });

        room.game = new Game(room.decks, db, { humanPlayers: [0, 1], mulliganPhase: true, firstPlayerChoice: true });
        room.game.start();
        room.broadcastState();
        scheduleLobbyBroadcast();
        return;
      }

      // 觀戰密碼房須帶正確密碼（批次24；批次23 前知房號即可觀戰
      // 密碼房的限制已移除）。手牌遮蔽見 spectator.js。
      if (msg.type === 'spectate_room') {
        if (ws.roomCode) throw new Error('你已經在對局房間裡了，不能同時觀戰');
        if (ws.queueFormat) throw new Error('配對等待中不能觀戰，請先取消配對');
        if (ws.spectatingRoomCode) throw new Error('你已經在觀戰了，請先離開目前的觀戰');
        const code = typeof msg.code === 'string' ? msg.code.trim().toUpperCase() : '';
        const room = rooms.get(code);
        if (!room) throw new Error('找不到房間，請確認房號（房間可能已結束）');
        // 先驗密碼再查觀戰人數上限：未通過密碼者不需知道房間狀態
        // 細節；限流與加入共用計數（assertRoomPassword）。
        assertRoomPassword(ws, room, msg.password, {
          missingMessage: '此房間需要密碼才能觀戰',
          wrongMessage: '房間密碼錯誤，無法觀戰',
        });
        if (room.spectators.size >= MAX_SPECTATORS_PER_ROOM) {
          throw new Error(`觀戰人數已滿（上限 ${MAX_SPECTATORS_PER_ROOM} 人）`);
        }
        ws.nickname = sanitizeNickname(msg.nickname);
        room.spectators.add(ws);
        ws.spectatingRoomCode = room.code;
        send(ws, {
          type: 'spectator_joined', code: room.code,
          nicknames: [...room.nicknames], friendIds: [...room.friendIds],
          spectatorCount: room.spectators.size,
          started: !!room.game,
        });
        if (room.game) {
          send(ws, {
            type: 'state', state: maskStateForSpectator(room.game.getState(room.spectatorSeeHands ? null : 0), { seeHands: room.spectatorSeeHands === true }),
            spectating: true, nicknames: [...room.nicknames], friendIds: [...room.friendIds],
            spectatorCount: room.spectators.size,
          });
        }
        room.broadcastSpectatorCount();
        return;
      }

      if (msg.type === 'leave_spectate') {
        if (removeSpectator(ws)) send(ws, { type: 'spectator_left' });
        return;
      }

      // rejoin 用 token 驗證，不需房間密碼（批次23）。
      if (msg.type === 'rejoin_room') {
        const room = rooms.get(msg.code);
        if (!room) throw new Error('找不到房間（可能已逾時關閉）');
        const idx = room.tokens.findIndex((t) => t && t === msg.token);
        if (idx === -1) throw new Error('重連憑證無效');
        if (room.disconnectTimers[idx]) {
          clearTimeout(room.disconnectTimers[idx]);
          room.disconnectTimers[idx] = null;
        }
        const old = room.sockets[idx];
        if (old && old !== ws) { try { old.close(); } catch { /* ignore */ } }
        room.sockets[idx] = ws;
        ws.roomCode = room.code;
        ws.playerIndex = idx;
        if (typeof msg.nickname === 'string') {
          ws.nickname = sanitizeNickname(msg.nickname);
          room.nicknames[idx] = ws.nickname;
        }
        const rejoinFriendId = cleanRoomFriendId(msg.friendId);
        if (rejoinFriendId) room.friendIds[idx] = rejoinFriendId;
        send(ws, { type: 'rejoined', code: room.code, playerIndex: idx, nicknames: [...room.nicknames], friendIds: [...room.friendIds], spectatorCount: room.spectators.size });
        const other = room.sockets[idx === 0 ? 1 : 0];
        if (other) send(other, { type: 'opponent_reconnected' });
        if (room.game) room.broadcastState();
        // 對局已結束且對手已邀請再戰：重連回來要補送邀請，不然按鈕狀態遺失。
        if (room.game && room.game.winner !== null && room.rematchVotes[idx === 0 ? 1 : 0]) {
          send(ws, { type: 'rematch_requested', from: idx === 0 ? 1 : 0 });
        }
        return;
      }

      if (msg.type === 'leave_room') {
        const room = rooms.get(ws.roomCode);
        if (room) {
          // 錦標賽對局中途離開＝判負晉級對手（先結算再關房）。
          if (room.tournamentRef && room.game && room.game.winner === null) {
            forfeitTournamentBattle(room, ws.playerIndex);
          }
          const other = room.sockets[ws.playerIndex === 0 ? 1 : 0];
          if (other) send(other, { type: 'opponent_left' });
          closeRoom(room); // 觀戰者收到 room_closed
        }
        ws.roomCode = null;
        ws.playerIndex = null;
        scheduleLobbyBroadcast();
        return;
      }

      if (msg.type === 'rematch' || msg.type === 'rematch_decline') {
        if (ws.spectatingRoomCode) throw new Error('觀戰者不能操作（唯讀觀戰）');
        const room = rooms.get(ws.roomCode);
        if (!room || !room.game) throw new Error('不在對局中，無法再戰');
        if (room.tournamentRef) throw new Error('錦標賽對局不能再戰一場，請回錦標賽房看賽程');
        const idx = ws.playerIndex;
        const otherIdx = idx === 0 ? 1 : 0;
        if (msg.type === 'rematch_decline') {
          room.rematchVotes = [false, false];
          if (room.rematchTimer) { clearTimeout(room.rematchTimer); room.rematchTimer = null; }
          const other = room.sockets[otherIdx];
          if (other) send(other, { type: 'rematch_declined' });
          return;
        }
        if (room.game.winner === null) throw new Error('對局尚未結束，不能再戰一場');
        room.rematchVotes[idx] = true;
        if (!room.rematchVotes[otherIdx]) {
          // 還沒湊齊雙方同意：通知對手有人邀請，自己進等待狀態。
          // 批次41：30 秒逾時自動取消（舊版對手掛機就永遠等下去）。
          send(ws, { type: 'rematch_waiting', timeoutMs: REMATCH_TIMEOUT_MS });
          const other = room.sockets[otherIdx];
          if (other) send(other, { type: 'rematch_requested', from: idx, timeoutMs: REMATCH_TIMEOUT_MS });
          if (room.rematchTimer) clearTimeout(room.rematchTimer);
          room.rematchTimer = setTimeout(() => {
            room.rematchTimer = null;
            if (!room.rematchVotes.some(Boolean)) return;
            room.rematchVotes = [false, false];
            for (const sock of room.sockets) {
              if (sock) send(sock, { type: 'rematch_declined', reason: 'timeout' });
            }
          }, REMATCH_TIMEOUT_MS);
          room.rematchTimer.unref?.();
          return;
        }
        if (room.rematchTimer) { clearTimeout(room.rematchTimer); room.rematchTimer = null; }
        // 雙方同意：同房同牌組開新局，交換先後攻（sockets/decks/tokens 一起換，
        // 重連 token 跟著人走；client 收到 rematch_started 後更新 playerIndex/session）。
        room.rematchVotes = [false, false];
        room.sockets.reverse();
        room.decks.reverse();
        room.tokens.reverse();
        room.disconnectTimers.reverse();
        room.nicknames.reverse(); // 暱稱跟著人走，與 sockets 一起交換
        room.friendIds.reverse(); // 好友 ID 同樣跟著人走
        for (let i = 0; i < 2; i++) {
          const sock = room.sockets[i];
          if (sock) {
            sock.playerIndex = i;
            send(sock, { type: 'rematch_started', code: room.code, playerIndex: i, token: room.tokens[i] });
          }
        }
        for (const spec of room.spectators) {
          if (spec.readyState === spec.OPEN) {
            send(spec, { type: 'spectator_rematch', nicknames: [...room.nicknames], friendIds: [...room.friendIds] });
          }
        }
        room.game = new Game(room.decks, db, { humanPlayers: [0, 1], mulliganPhase: true, firstPlayerChoice: true });
        room.game.start();
        room.broadcastState();
        scheduleLobbyBroadcast();
        return;
      }

      if (msg.type === 'danmaku' || msg.type === 'spectator_emote') {
        // 觀戰彈幕/表情（批次17）：只有觀戰者可送（玩家用 chat/emote），
        // 廣播給同房玩家與全部觀戰者（含送出者，client 不本地回顯）。
        // 防洗版：限長 60 字＋10 秒最多 3 則，彈幕與表情共用視窗；
        // 不保存、重連不重播。觀戰暱稱在 spectate_room 時登記。
        if (!ws.spectatingRoomCode) throw new Error('只有觀戰者能送彈幕/觀戰表情');
        const room = rooms.get(ws.spectatingRoomCode);
        if (!room) throw new Error('觀戰房間已關閉');
        let out;
        if (msg.type === 'spectator_emote') {
          const label = spectatorEmoteLabel(msg.emoteId);
          if (!label) throw new Error('未知的觀戰表情');
          out = {
            type: 'spectator_emote', id: `room_${Date.now().toString(36)}_${++roomChatSeq}`, emoteId: msg.emoteId, label,
            icon: spectatorEmoteIcon(msg.emoteId), fromNickname: ws.nickname || '觀戰者',
          };
        } else {
          const checked = sanitizeDanmakuText(msg.text);
          if (!checked.ok) throw new Error(checked.error);
          out = { type: 'danmaku', id: `room_${Date.now().toString(36)}_${++roomChatSeq}`, text: checked.text, fromNickname: ws.nickname || '觀戰者' };
        }
        if (!danmakuRateAllowed(ws.danmakuTimes)) {
          throw new Error('彈幕太頻繁，請稍等一下（10 秒最多 3 則）');
        }
        for (const sock of [...room.sockets, ...room.spectators]) {
          if (sock && sock.readyState === sock.OPEN) send(sock, out);
        }
        return;
      }

      if (msg.type === 'chat' || msg.type === 'emote') {
        // 玩家聊天/對局表情包：觀戰者不能用這條（改用彈幕/觀戰表情）。
        if (ws.spectatingRoomCode) throw new Error('觀戰者不能傳聊天訊息（聊天唯讀，請用彈幕/觀戰表情）');
        const room = rooms.get(ws.roomCode);
        if (!room) throw new Error('不在房間裡，無法傳訊息');
        let out;
        if (msg.type === 'emote') {
          const label = emoteLabel(msg.emoteId);
          if (!label) throw new Error('未知的表情');
          out = { type: 'emote', id: `room_${Date.now().toString(36)}_${++roomChatSeq}`, from: ws.playerIndex, emoteId: msg.emoteId, label, icon: emoteIcon(msg.emoteId), fromNickname: room.nicknames[ws.playerIndex] || '' };
        } else {
          const checked = sanitizeChatText(msg.text);
          if (!checked.ok) throw new Error(checked.error);
          out = { type: 'chat', id: `room_${Date.now().toString(36)}_${++roomChatSeq}`, from: ws.playerIndex, text: checked.text, fromNickname: room.nicknames[ws.playerIndex] || '' };
        }
        if (!chatRateAllowed(ws.chatTimes)) throw new Error('訊息太頻繁，請稍等一下');
        // 轉發給同房對手與觀戰者（不回送自己，client 本地顯示）；不保存，重連不重播。
        const other = room.sockets[ws.playerIndex === 0 ? 1 : 0];
        if (other) send(other, out);
        for (const spec of room.spectators) {
          if (spec.readyState === spec.OPEN) send(spec, out);
        }
        return;
      }

      if (msg.type === 'action') {
        if (ws.spectatingRoomCode) throw new Error('觀戰者不能操作（唯讀觀戰）');
        const room = rooms.get(ws.roomCode);
        if (!room || !room.game) throw new Error('尚未開局');
        const handler = ACTION_HANDLERS[msg.name];
        if (!handler) throw new Error('未知操作: ' + msg.name);
        assertCanAct(room.game, ws.playerIndex, msg.name, msg.payload || {});
        handler(room.game, ws.playerIndex, msg.payload || {});
        room.broadcastState();
        // 真人 vs AI 錦標賽場：伺服器驅動 AI 側（Flash/攔截/整回合），
        // 推進後再廣播一次；分出勝負寫回錦標賽賽程。
        if (room.aiIndex !== null && room.game.winner === null) {
          if (driveServerAi(room.game, room.aiIndex, room.aiDifficulty)) room.broadcastState();
        }
        checkTournamentBattleEnd(room);
        return;
      }
    } catch (err) {
      send(ws, { type: 'error', message: err.message || String(err) });
    }
  });

  ws.on('close', () => {
    unregisterFriendPresence(ws); // 好友在線登記移除＋通知關注者（批次16）
    handleTournamentDisconnect(ws); // 錦標賽連線斷開（批次13）
    removeFromQueue(ws); // 斷線自動離開配對佇列
    removeSpectator(ws); // 觀戰者斷線：移出並通知人數變化
    scheduleLobbyBroadcast();
    const room = rooms.get(ws.roomCode);
    if (!room) return;
    const idx = ws.playerIndex;
    if (room.sockets[idx] !== ws) return; // 已被重連的新連線取代
    room.sockets[idx] = null;
    const other = room.sockets[idx === 0 ? 1 : 0];
    if (!room.game) {
      // 尚未開局就斷線：直接關房
      if (other) send(other, { type: 'opponent_left' });
      closeRoom(room);
      return;
    }
    if (other) send(other, { type: 'opponent_disconnected', graceMs: RECONNECT_GRACE_MS });
    room.disconnectTimers[idx] = setTimeout(() => {
      const stillThere = rooms.get(room.code);
      if (!stillThere || stillThere.sockets[idx]) return;
      // 錦標賽場斷線逾寬限＝判負（先結算賽程，再通知對手離開）。
      if (stillThere.tournamentRef && stillThere.game && stillThere.game.winner === null) {
        forfeitTournamentBattle(stillThere, idx);
      }
      const otherNow = stillThere.sockets[idx === 0 ? 1 : 0];
      if (otherNow) send(otherNow, { type: 'opponent_left' });
      closeRoom(stillThere);
    }, RECONNECT_GRACE_MS);
  });
});
