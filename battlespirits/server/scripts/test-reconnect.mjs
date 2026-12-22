// 斷線重連 + 牌組代碼測試：啟動真伺服器子程序實測。
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import WebSocket from 'ws';

import { encodeDeck, decodeDeck } from '../../shared/engine/deckCode.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const starters = JSON.parse(readFileSync(join(dataDir, 'starters.json'), 'utf-8')).starters;
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

// 牌組代碼往返（含中文名稱）
{
  const deck = { name: '我的紅色牌組', format: 'standard', main: [{ id: 'BS76-001', qty: 3 }, { id: '26RBS02-005', qty: 2 }], contractCardId: 'BS76-002' };
  const code = encodeDeck(deck);
  assert.ok(code.startsWith('BSDECK1.'));
  assert.deepEqual(decodeDeck(code), deck);
  assert.throws(() => decodeDeck('hello'), /牌組代碼/);
  assert.throws(() => decodeDeck('BSDECK1.!!!'), /損壞|不完整/);
  ok('牌組代碼往返');
}

const PORT = 18767;
const server = spawn(process.execPath, [join(__dirname, '../src/index.js')], {
  env: { ...process.env, PORT: String(PORT), RECONNECT_GRACE_MS: '3000' },
  stdio: 'ignore',
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await wait(1600); // server 載入完整卡池約 1 秒，800ms 在慢機器會 flaky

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
  };
}

try {
  const a = client(); await a.ready;
  a.send({ type: 'create_room', deck: starters[0] });
  const created = await a.next('room_created');
  assert.ok(created.token, '建房應發重連 token');

  const b = client(); await b.ready;
  b.send({ type: 'join_room', code: created.code, deck: starters[1] });
  const joined = await b.next('joined');
  assert.ok(joined.token);
  await a.next('state');
  await b.next('state');
  ok('建房/加入發 token');

  // B 斷線：A 收到 opponent_disconnected（不是 opponent_left）
  b.ws.close();
  const disc = await a.next('opponent_disconnected');
  assert.ok(disc.graceMs > 0);
  ok('斷線通知（寬限期）');

  // 錯誤 token 重連被拒
  const impostor = client(); await impostor.ready;
  impostor.send({ type: 'rejoin_room', code: created.code, token: 'wrong-token' });
  const err = await impostor.next('error');
  assert.match(err.message, /憑證無效/);
  impostor.ws.close();
  ok('錯誤 token 拒絕');

  // B 用正確 token 重連，拿到狀態，A 收到 opponent_reconnected
  const b2 = client(); await b2.ready;
  b2.send({ type: 'rejoin_room', code: created.code, token: joined.token });
  const rejoined = await b2.next('rejoined');
  assert.equal(rejoined.playerIndex, 1);
  const state = await b2.next('state');
  assert.ok(state.state.players[1].hand, '重連後看得到自己手牌');
  assert.ok(state.state.players[0].hand.every((c) => c === null), '對手手牌仍隱藏');
  await a.next('opponent_reconnected');
  ok('斷線重連回到對局');

  // 主動離開：A 收到 opponent_left，房間關閉
  b2.send({ type: 'leave_room' });
  await a.next('opponent_left');
  const late = client(); await late.ready;
  late.send({ type: 'rejoin_room', code: created.code, token: joined.token });
  const err2 = await late.next('error');
  assert.match(err2.message, /找不到房間/);
  late.ws.close();
  a.ws.close();
  ok('主動離開關房');
} finally {
  server.kill();
}

console.log(`\n全部 ${passed} 項重連/牌組代碼測試通過`);
