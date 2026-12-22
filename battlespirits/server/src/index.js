// 自架用 WebSocket 連線對戰伺服器。
// 用法： node src/index.js [port]  （預設 port 8080，可用環境變數 PORT 覆蓋）
//
// 通訊協定（JSON, 一行一則訊息）：
//   client -> server:
//     { type:'create_room', deck }                       建立房間，回傳房號
//     { type:'join_room', code, deck }                    加入房間，兩人到齊後自動開局
//     { type:'action', name, payload }                    遊戲內操作，見 ACTION_HANDLERS
//     { type:'chat', text }                                 簡易聊天（廣播給房內雙方）
//     { type:'deck_sync_upload', reqId, code, payload }   牌組雲端同步上傳（合併進雲端）
//     { type:'deck_sync_download', reqId, code }          牌組雲端同步下載
//   server -> client（同步）：
//     { type:'deck_sync_result', reqId, action, collection, stats, persisted, serverTime }
//     同步走同一條 WebSocket（沿用 client 的 bs_server_url），不另開 HTTP/CORS。
//     同步碼即憑證，server 只存 scrypt 雜湊鍵；合併語意見 shared/engine/deckSync.js。
//   server -> client:
//     { type:'room_created', code, playerIndex }
//     { type:'joined', playerIndex }
//     { type:'opponent_joined' }
//     { type:'state', state }                              個人化的對局快照（會隱藏對手手牌）
//     { type:'error', message }
//     { type:'opponent_left' }
//     { type:'chat', from, text }
//
// 本伺服器是「權威端」：所有規則判定都在這裡用 shared/engine 執行，
// client 只是把使用者操作送過來、然後畫出伺服器回傳的狀態。

import { WebSocketServer } from 'ws';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';

import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { validateDeck } from '../../shared/engine/format.js';
import { Game } from '../../shared/engine/game.js';
import { DECK_SYNC_LIMITS, mergeCollections, sanitizeCollection } from '../../shared/engine/deckSync.js';
import { DeckSyncStore, RateLimiter } from './deckSyncStore.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const cardsData = JSON.parse(readFileSync(join(dataDir, 'cards.json'), 'utf-8'));
const setsData = JSON.parse(readFileSync(join(dataDir, 'sets.json'), 'utf-8'));
const banlistData = JSON.parse(readFileSync(join(dataDir, 'banlist.json'), 'utf-8'));
const symbolsData = JSON.parse(readFileSync(join(dataDir, 'symbols.json'), 'utf-8'));
// 中文翻譯覆寫（tools/build-translation.mjs 產生）；缺檔時退回原 textZh，不擋開服。
let textZhOverridesData = null;
try {
  textZhOverridesData = JSON.parse(readFileSync(join(dataDir, 'text-zh-overrides.json'), 'utf-8'));
} catch {
  console.warn('text-zh-overrides.json 不存在，暫用原 textZh');
}
const db = createCardDatabase({ cardsData, setsData, banlistData, symbolsData, textZhOverridesData, complete: true });

const PORT = Number(process.env.PORT) || Number(process.argv[2]) || 8080;

/** @type {Map<string, Room>} */
const rooms = new Map();

function makeCode() {
  let code;
  do {
    code = randomBytes(3).toString('hex').toUpperCase().slice(0, 6);
  } while (rooms.has(code));
  return code;
}

const RECONNECT_GRACE_MS = Number(process.env.RECONNECT_GRACE_MS) || 10 * 60 * 1000;

// 牌組雲端同步儲存：檔案優先（DECK_SYNC_FILE 可指定路徑），寫檔失敗退回記憶體。
// 注意部署平台（如 Render free）檔案系統可能不持久，重啟/重新部署可能清空。
const deckSyncStore = new DeckSyncStore(
  process.env.DECK_SYNC_FILE || join(__dirname, '../data/deck-sync.json'),
  { pepper: process.env.DECK_SYNC_PEPPER || '' },
);
const deckSyncRateLimiter = new RateLimiter(Number(process.env.DECK_SYNC_RATE_LIMIT) || 30);

class Room {
  constructor(code) {
    this.code = code;
    this.sockets = [null, null];
    this.decks = [null, null];
    this.tokens = [null, null]; // 重連 token（每位玩家一組，勿外流）
    this.disconnectTimers = [null, null];
    this.game = null;
  }

  broadcastState() {
    if (!this.game) return;
    for (let i = 0; i < 2; i++) {
      const ws = this.sockets[i];
      if (ws && ws.readyState === ws.OPEN) {
        send(ws, { type: 'state', state: this.game.getState(i) });
      }
    }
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
  const active = game.activePlayerIndex;
  // 效果選目標等待中：只有選擇者能送出選擇，其他動作一律擋下
  if (game.pendingEffectChoice) {
    if (!['choose-effect', 'skip-effect'].includes(name)) throw new Error('請先選擇效果目標');
    if (game.pendingEffectChoice.playerIdx !== idx) throw new Error('不是你選擇效果目標的時機');
    return;
  }
  if (['choose-effect', 'skip-effect'].includes(name)) throw new Error('目前沒有等待選擇的效果');
  // Flash 魔法：攻擊步驟、攻擊結算前，雙方都可以使用
  if (name === 'play' && game.currentStep === 'attack' && game.pendingAttack) {
    const cardId = game._p(idx).hand[payload.handIndex];
    const card = cardId ? db.getCard(cardId) : null;
    if (card?.type === 'magic' && /フラッシュ/.test(card.text || '')) return;
    throw new Error('攻擊步驟只能使用 Flash 魔法');
  }
  const coreActions = ['attach-core', 'detach-core', 'move-core'];
  if (name === 'kourin' && game.currentStep === 'attack') return; // Flash 煌臨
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
  if (name === 'activate-burst') {
    // 任一方在自己的爆發卡可發動時都能發動，這裡不做額外限制。
  }
}

const ACTION_HANDLERS = {
  // 究極卡的犧牲對象透過同一個 'play' 動作的 payload.sacrificeUids 傳入
  // （究極卡跟精靈一樣走一般召喚程序，只是 playCard 內部多一道召喚條件檢查）。
  play: (game, idx, payload) => game.playCard(idx, payload.handIndex, { sacrificeUids: payload.sacrificeUids || [], braveTargetUid: payload.braveTargetUid || null }),
  'set-burst': (game, idx, payload) => game.setBurst(idx, payload.handIndex),
  'attach-core': (game, idx, payload) => game.attachCore(idx, payload.targetUid, payload.amount || 1),
  'detach-core': (game, idx, payload) => game.detachCore(idx, payload.sourceUid, payload.amount || 1),
  'move-core': (game, idx, payload) => game.moveCoreBetweenField(idx, payload.sourceUid, payload.targetUid, payload.amount || 1),
  'declare-attack': (game, idx, payload) => game.declareAttack(idx, payload.attackerUid, payload.designatedUid || null),
  'declare-block': (game, idx, payload) => game.declareBlock(idx, payload.blockerUid || null),
  'pass-flash': (game, idx) => game.passFlash(idx),
  'soul-kourin': (game, idx, payload) => game.kourinFromSoul(idx, payload.soulUid, payload.targetUid),
  'soul-summon': (game, idx, payload) => game.summonFromSoul(idx, payload.soulUid),
  'set-mirage': (game, idx, payload) => game.setMirage(idx, payload.handIndex),
  'manifest': (game, idx, payload) => game.manifestSummon(idx, payload.handIndex),
  'activate-burst': (game, idx, payload) => game.activateBurst(idx, payload.uid),
  kourin: (game, idx, payload) => game.kourinPlace(idx, payload.handIndex, payload.targetUid),
  'combine-brave': (game, idx, payload) => game.combineBrave(idx, payload.braveUid, payload.hostUid),
  'separate-brave': (game, idx, payload) => game.separateBrave(idx, payload.hostUid, payload.braveCardId || null),
  'next-step': (game) => game.nextStep(),
  'choose-effect': (game, idx, payload) => game.chooseEffectTarget(idx, payload.targetKey),
  'skip-effect': (game, idx) => game.skipEffectChoice(idx),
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

// maxPayload 1MB：同步 payload 上限 512KB 在 handleDeckSync 內優雅拒絕，
// 這裡是傳輸層硬上限，防超大訊息吃記憶體（對局訊息遠小於此）。
const wss = new WebSocketServer({ port: PORT, maxPayload: 1024 * 1024 });
console.log(`Battle Spirits 連線對戰伺服器已啟動，監聽 port ${PORT}`);

wss.on('connection', (ws, req) => {
  ws.roomCode = null;
  ws.playerIndex = null;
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

    try {
      if (msg.type === 'create_room') {
        const deck = msg.deck;
        const result = validateDeck(deck, db);
        if (!result.valid) throw new Error('卡組不合法：' + result.errors.join('；'));
        const code = makeCode();
        const room = new Room(code);
        room.sockets[0] = ws;
        room.decks[0] = deck;
        room.tokens[0] = randomBytes(16).toString('hex');
        rooms.set(code, room);
        ws.roomCode = code;
        ws.playerIndex = 0;
        send(ws, { type: 'room_created', code, playerIndex: 0, token: room.tokens[0] });
        return;
      }

      if (msg.type === 'join_room') {
        const room = rooms.get(msg.code);
        if (!room) throw new Error('找不到房間，請確認房號');
        if (room.sockets[1]) throw new Error('房間已滿');
        const result = validateDeck(msg.deck, db);
        if (!result.valid) throw new Error('卡組不合法：' + result.errors.join('；'));
        room.sockets[1] = ws;
        room.decks[1] = msg.deck;
        room.tokens[1] = randomBytes(16).toString('hex');
        ws.roomCode = room.code;
        ws.playerIndex = 1;
        send(ws, { type: 'joined', code: room.code, playerIndex: 1, token: room.tokens[1] });
        send(room.sockets[0], { type: 'opponent_joined' });

        room.game = new Game(room.decks, db, { humanPlayers: [0, 1] });
        room.game.start();
        room.broadcastState();
        return;
      }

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
        send(ws, { type: 'rejoined', code: room.code, playerIndex: idx });
        const other = room.sockets[idx === 0 ? 1 : 0];
        if (other) send(other, { type: 'opponent_reconnected' });
        if (room.game) room.broadcastState();
        return;
      }

      if (msg.type === 'leave_room') {
        const room = rooms.get(ws.roomCode);
        if (room) {
          const other = room.sockets[ws.playerIndex === 0 ? 1 : 0];
          if (other) send(other, { type: 'opponent_left' });
          for (const t of room.disconnectTimers) if (t) clearTimeout(t);
          rooms.delete(room.code);
        }
        ws.roomCode = null;
        ws.playerIndex = null;
        return;
      }

      if (msg.type === 'chat') {
        const room = rooms.get(ws.roomCode);
        if (!room) return;
        for (const s of room.sockets) {
          if (s && s !== ws) send(s, { type: 'chat', from: ws.playerIndex, text: String(msg.text).slice(0, 500) });
        }
        return;
      }

      if (msg.type === 'action') {
        const room = rooms.get(ws.roomCode);
        if (!room || !room.game) throw new Error('尚未開局');
        const handler = ACTION_HANDLERS[msg.name];
        if (!handler) throw new Error('未知操作: ' + msg.name);
        assertCanAct(room.game, ws.playerIndex, msg.name, msg.payload || {});
        handler(room.game, ws.playerIndex, msg.payload || {});
        room.broadcastState();
        return;
      }
    } catch (err) {
      send(ws, { type: 'error', message: err.message || String(err) });
    }
  });

  ws.on('close', () => {
    const room = rooms.get(ws.roomCode);
    if (!room) return;
    const idx = ws.playerIndex;
    if (room.sockets[idx] !== ws) return; // 已被重連的新連線取代
    room.sockets[idx] = null;
    const other = room.sockets[idx === 0 ? 1 : 0];
    if (!room.game) {
      // 尚未開局就斷線：直接關房
      if (other) send(other, { type: 'opponent_left' });
      rooms.delete(room.code);
      return;
    }
    if (other) send(other, { type: 'opponent_disconnected', graceMs: RECONNECT_GRACE_MS });
    room.disconnectTimers[idx] = setTimeout(() => {
      const stillThere = rooms.get(room.code);
      if (!stillThere || stillThere.sockets[idx]) return;
      const otherNow = stillThere.sockets[idx === 0 ? 1 : 0];
      if (otherNow) send(otherNow, { type: 'opponent_left' });
      rooms.delete(room.code);
    }, RECONNECT_GRACE_MS);
  });
});
