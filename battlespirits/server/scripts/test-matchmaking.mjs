// 隨機配對 + 大廳 + 線上聊天/表情測試：啟動真伺服器子程序實測。
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import WebSocket from 'ws';

import { sanitizeChatText, chatRateAllowed, shouldShowChat, emoteLabel, CHAT_MAX_LENGTH } from '../../shared/engine/chat.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const starters = JSON.parse(readFileSync(join(dataDir, 'starters.json'), 'utf-8')).starters;
const stdDeck = starters.find((s) => s.id === 'STD-RED');
const stdDeck2 = starters.find((s) => s.id === 'STD-BLUE');
const etrDeck = starters.find((s) => s.id === 'ETR-RED');
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

// 聊天純函式：長度、頻率、靜音判定、表情白名單
{
  assert.equal(sanitizeChatText('  好牌  ').text, '好牌');
  assert.equal(sanitizeChatText('').ok, false);
  assert.equal(sanitizeChatText('x'.repeat(CHAT_MAX_LENGTH + 1)).ok, false);
  const times = [];
  for (let i = 0; i < 5; i++) assert.equal(chatRateAllowed(times, 1000 + i), true);
  assert.equal(chatRateAllowed(times, 1006), false, '10 秒內第 6 則應被擋');
  assert.equal(chatRateAllowed(times, 1000 + 10_001), true, '視窗過後恢復');
  assert.equal(shouldShowChat({ from: 1, myIndex: 0, muted: true }), false);
  assert.equal(shouldShowChat({ from: 0, myIndex: 0, muted: true }), true);
  assert.equal(shouldShowChat({ from: 1, myIndex: 0, muted: false }), true);
  assert.ok(emoteLabel('gg'));
  assert.equal(emoteLabel('hack'), null);
  ok('聊天驗證/頻率/靜音純函式');
}

const PORT = 18771;
const server = spawn(process.execPath, [join(__dirname, '../src/index.js')], {
  env: { ...process.env, PORT: String(PORT), RECONNECT_GRACE_MS: '3000' },
  stdio: 'ignore',
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await wait(1600);

function client() {
  const ws = new WebSocket(`ws://localhost:${PORT}`);
  const queue = [];
  const waiters = [];
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    const waiter = waiters.find((w) => w.type === msg.type);
    if (waiter) {
      waiters.splice(waiters.indexOf(waiter), 1);
      waiter.resolve(msg);
    } else queue.push(msg);
  });
  return {
    ws,
    queue,
    ready: new Promise((resolve) => ws.on('open', resolve)),
    send: (obj) => ws.send(JSON.stringify(obj)),
    next: (type, timeoutMs = 3000) => {
      const found = queue.findIndex((m) => m.type === type);
      if (found !== -1) return Promise.resolve(queue.splice(found, 1)[0]);
      return new Promise((resolve, reject) => {
        const waiter = { type, resolve };
        waiters.push(waiter);
        setTimeout(() => reject(new Error(`timeout waiting ${type}`)), timeoutMs);
      });
    },
    // 等到 lobby_info 滿足條件（大廳廣播節流，取最新一份）
    nextLobby: async (pred, timeoutMs = 4000) => {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const infos = queue.filter((m) => m.type === 'lobby_info');
        queue.splice(0, queue.length, ...queue.filter((m) => m.type !== 'lobby_info'));
        const hit = infos.reverse().find(pred);
        if (hit) return hit;
        if (Date.now() > deadline) throw new Error('timeout waiting lobby_info condition');
        await wait(80);
      }
    },
  };
}

try {
  // 大廳訂閱：計數正確
  const lobby = client(); await lobby.ready;
  lobby.send({ type: 'lobby_subscribe' });
  const info0 = await lobby.next('lobby_info');
  assert.equal(info0.online, 1);
  assert.deepEqual(info0.queues, { standard: 0, eternal: 0, unlimited: 0 });
  assert.equal(info0.activeGames, 0);
  assert.deepEqual(info0.publicRooms, []);
  ok('大廳初始計數');

  // 非法牌組拒絕進佇列
  const bad = client(); await bad.ready;
  bad.send({ type: 'queue_join', deck: { name: 'x', format: 'standard', main: [{ id: stdDeck.main[0].id, qty: 1 }] } });
  const badErr = await bad.next('error');
  assert.match(badErr.message, /卡組不合法/);
  bad.ws.close();
  ok('非法牌組拒絕配對');

  // 賽制不混配：標準等、永恆等，互不配對
  const a = client(); await a.ready;
  a.send({ type: 'queue_join', deck: stdDeck });
  const qa = await a.next('queue_joined');
  assert.equal(qa.format, 'standard');
  assert.equal(qa.position, 1);
  // 重複進佇列拒絕
  a.send({ type: 'queue_join', deck: stdDeck });
  assert.match((await a.next('error')).message, /已經在配對佇列/);
  const e = client(); await e.ready;
  e.send({ type: 'queue_join', deck: etrDeck });
  assert.equal((await e.next('queue_joined')).format, 'eternal');
  await wait(300);
  assert.equal(a.queue.some((m) => m.type === 'match_found'), false, '不同賽制不應配對');
  const info1 = await lobby.nextLobby((i) => i.queues.standard === 1 && i.queues.eternal === 1);
  assert.equal(info1.online, 3);
  ok('賽制不混配＋重複進佇列拒絕＋大廳佇列計數');

  // 取消配對：永恆玩家離開佇列
  e.send({ type: 'queue_leave' });
  await e.next('queue_left');
  await lobby.nextLobby((i) => i.queues.eternal === 0);
  e.ws.close();
  ok('取消配對離開佇列');

  // 斷線自動離開佇列：另一標準玩家進佇列前先讓 a 斷線... a 還在等，
  // 改測：c 進永恆佇列後直接斷線，大廳計數歸零。
  const c = client(); await c.ready;
  c.send({ type: 'queue_join', deck: etrDeck });
  await c.next('queue_joined');
  await lobby.nextLobby((i) => i.queues.eternal === 1);
  c.ws.close();
  await lobby.nextLobby((i) => i.queues.eternal === 0);
  ok('斷線自動離開佇列');

  // 配對成功開局：b 進標準佇列與 a 配成，雙方 match_found + state，手牌隱藏
  const b = client(); await b.ready;
  b.send({ type: 'queue_join', deck: stdDeck2 });
  const matchB = await b.next('match_found');
  const matchA = await a.next('match_found');
  assert.equal(matchA.code, matchB.code);
  assert.equal(matchA.playerIndex, 0);
  assert.equal(matchB.playerIndex, 1);
  assert.ok(matchA.token && matchB.token && matchA.token !== matchB.token);
  const stateA = await a.next('state');
  const stateB = await b.next('state');
  assert.ok(stateA.state.players[0].hand.every((x) => x !== null));
  assert.ok(stateA.state.players[1].hand.every((x) => x === null), '對手手牌隱藏');
  assert.ok(stateB.state.players[1].hand.every((x) => x !== null));
  await lobby.nextLobby((i) => i.activeGames === 1 && i.queues.standard === 0);
  ok('配對成功開局＋大廳進行中計數');

  // 聊天：同房送達、表情送達、超長被擋、洗版被擋、非同房收不到
  a.send({ type: 'chat', text: '好牌！<script>alert(1)</script>' });
  const chatMsg = await b.next('chat');
  assert.equal(chatMsg.from, 0);
  assert.match(chatMsg.text, /好牌/); // 原文轉發，XSS 由 client escHtml 處理
  b.send({ type: 'emote', emoteId: 'gg' });
  const emoteMsg = await a.next('emote');
  assert.equal(emoteMsg.from, 1);
  assert.ok(emoteMsg.label);
  a.send({ type: 'chat', text: 'x'.repeat(CHAT_MAX_LENGTH + 1) });
  assert.match((await a.next('error')).message, /太長/);
  a.send({ type: 'emote', emoteId: 'not-real' });
  assert.match((await a.next('error')).message, /未知的表情/);
  // 洗版：a 已送 1 則成功（超長/未知表情不計），再連送 5 則，第 6 則起被擋
  for (let i = 0; i < 5; i++) a.send({ type: 'chat', text: `spam${i}` });
  assert.match((await a.next('error')).message, /太頻繁/);
  // 非同房（lobby 連線）收不到聊天
  await wait(200);
  assert.equal(lobby.queue.some((m) => m.type === 'chat' || m.type === 'emote'), false);
  // 不在房間傳訊息被拒
  lobby.send({ type: 'chat', text: 'hello' });
  assert.match((await lobby.next('error')).message, /不在房間/);
  ok('聊天/表情送達＋超長/洗版/非同房防護');

  // 公開房：預設私人不上大廳；勾公開才出現，別人一鍵加入
  const host = client(); await host.ready;
  host.send({ type: 'create_room', deck: stdDeck });
  const priv = await host.next('room_created');
  await wait(400);
  assert.equal(
    lobby.queue.filter((m) => m.type === 'lobby_info')
      .some((i) => i.publicRooms.some((r) => r.code === priv.code)),
    false, '私人房不應出現在大廳',
  );
  host.send({ type: 'leave_room' });
  await wait(100);
  host.send({ type: 'create_room', deck: stdDeck, public: true });
  const pub = await host.next('room_created');
  const infoPub = await lobby.nextLobby((i) => i.publicRooms.some((r) => r.code === pub.code));
  const listed = infoPub.publicRooms.find((r) => r.code === pub.code);
  assert.equal(listed.format, 'standard');
  assert.ok(listed.deckName);
  const guest = client(); await guest.ready;
  guest.send({ type: 'join_room', code: listed.code, deck: stdDeck2 });
  await guest.next('joined');
  await host.next('state');
  await guest.next('state');
  await lobby.nextLobby((i) => !i.publicRooms.some((r) => r.code === pub.code) && i.activeGames === 2);
  ok('公開房大廳列表＋一鍵加入（私人房不上榜）');

  for (const cl of [a, b, host, guest, lobby]) cl.ws.close();
} finally {
  server.kill();
}

console.log(`\n全部 ${passed} 項配對/大廳/聊天測試通過`);
