// 牌組雲端同步測試：合併邏輯單元測試 + 真伺服器子程序往返/上限/雜湊/持久化。
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import WebSocket from 'ws';

import { mergeCollections, sanitizeCollection } from '../../shared/engine/deckSync.js';
import { generateSyncCode, validateSyncCode } from '../../client/js/deckSyncClient.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };
const NOW = Date.now();
const deck = (id, updatedAt, name = id) => ({
  id, name, format: 'standard', main: [{ id: 'BS76-001', qty: 3 }], contractCardId: null, updatedAt,
});

// ---- 合併策略 ----
{
  const local = { decks: [deck('a', NOW - 1000), deck('b', NOW - 1000)], tombstones: [] };
  const remote = { decks: [deck('b', NOW - 500, 'b-new'), deck('c', NOW - 500)], tombstones: [] };
  const merged = mergeCollections(local, remote, { now: NOW });
  assert.deepEqual(merged.decks.map((d) => d.id), ['a', 'b', 'c'], '本機獨有保留、雲端獨有加入');
  assert.equal(merged.decks.find((d) => d.id === 'b').name, 'b-new', '同 id 較新勝出');
  assert.deepEqual(merged.stats, { added: 1, updated: 1, deleted: 0, unchanged: 1 });

  const tie = mergeCollections(
    { decks: [deck('a', NOW, 'local')], tombstones: [] },
    { decks: [deck('a', NOW, 'remote')], tombstones: [] },
    { now: NOW },
  );
  assert.equal(tie.decks[0].name, 'local', '時間相同保留本機');
  ok('合併：聯集不刪、同 id 較新勝、平手保留本機');
}
{
  // 墓碑刪舊牌組並保留傳播；刪除後又編輯的牌組復活、墓碑丟棄。
  const deleted = mergeCollections(
    { decks: [deck('a', NOW - 2000)], tombstones: [] },
    { decks: [], tombstones: [{ id: 'a', deletedAt: NOW - 1000 }] },
    { now: NOW },
  );
  assert.equal(deleted.decks.length, 0);
  assert.equal(deleted.stats.deleted, 1);
  assert.equal(deleted.tombstones.length, 1, '墓碑保留繼續傳播');

  const revived = mergeCollections(
    { decks: [], tombstones: [{ id: 'a', deletedAt: NOW - 1000 }] },
    { decks: [deck('a', NOW - 500)], tombstones: [] },
    { now: NOW },
  );
  assert.equal(revived.decks.length, 1, '刪除後編輯的牌組復活');
  assert.equal(revived.tombstones.length, 0);
  ok('合併：墓碑刪除傳播、較新編輯復活');
}
{
  assert.throws(() => sanitizeCollection({ decks: [deck('a', NOW), { ...deck('b', NOW), main: [{ id: 'X', qty: 0 }] }] }), /數量/);
  assert.throws(
    () => sanitizeCollection({ decks: Array.from({ length: 201 }, (_, i) => deck(`d${i}`, NOW)) }),
    /上限/,
  );
  const cleaned = sanitizeCollection({ decks: [{ ...deck('a', NOW + 999999999), evil: '<script>' }] }, { now: NOW });
  assert.equal(cleaned.decks[0].evil, undefined, '未知欄位丟棄');
  assert.ok(cleaned.decks[0].updatedAt <= NOW + 5 * 60 * 1000, '未來時間夾住');
  ok('驗證：數量/牌組數上限、欄位白名單、時鐘夾制');
}

// ---- 同步碼產生/驗證 ----
{
  const codes = new Set(Array.from({ length: 50 }, () => generateSyncCode()));
  assert.equal(codes.size, 50, '產生碼不重複');
  for (const code of codes) assert.match(code, /^BS(-[A-Z2-9]{4}){4}$/);
  assert.equal(validateSyncCode([...codes][0]), null);
  assert.match(validateSyncCode('short'), /至少 12/);
  assert.match(validateSyncCode('x'.repeat(129)), /最多 128/);
  ok('同步碼產生格式與長度驗證');
}

// ---- deckStore：updatedAt / 墓碑 / mergeRemote ----
{
  const storage = new Map();
  globalThis.localStorage = {
    getItem: (k) => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, v),
    removeItem: (k) => storage.delete(k),
  };
  const { deckStore } = await import('../../client/js/deckStore.js');
  const a = deckStore.create('A', 'standard');
  assert.ok(a.updatedAt > 0, '建立時打 updatedAt');
  deckStore.addCard(a.id, 'BS76-001', 1);
  assert.ok(deckStore.get(a.id).updatedAt >= a.updatedAt);
  const b = deckStore.create('B', 'standard');
  deckStore.remove(b.id);
  const payload = deckStore.exportSyncPayload();
  assert.equal(payload.decks.length, 1);
  assert.deepEqual(payload.tombstones.map((t) => t.id), [b.id], '刪除留墓碑');

  // 雲端有舊版 B 與新牌組 C：B 不應復活，C 加入，A（本機獨有）保留。
  const stats = deckStore.mergeRemote({
    decks: [deck(b.id, NOW - 60000, 'B-old'), deck('cloud-c', NOW, 'C')],
    tombstones: [],
  });
  assert.deepEqual(deckStore.all().map((d) => d.name).sort(), ['A', 'C']);
  assert.equal(stats.added, 1);
  ok('deckStore：updatedAt、刪除墓碑、mergeRemote 不覆蓋本機');
}

// ---- UI 靜態稽核 ----
{
  const deckUI = readFileSync(join(__dirname, '../../client/js/deckUI.js'), 'utf-8');
  assert.match(deckUI, /同步碼等同密碼，不要分享/);
  assert.match(deckUI, /伺服器重啟或部署平台清理可能遺失/);
  assert.match(deckUI, /bs_server_url/, '沿用線上對戰伺服器位址');
  assert.match(deckUI, /bs_deck_sync_code/, '記住同步碼為可選');
  assert.match(deckUI, /上次同步/);
  const css = readFileSync(join(__dirname, '../../client/css/style.css'), 'utf-8');
  assert.match(css, /\.deck-sync-row button \{[^}]*min-height: 42px/, '同步按鈕觸控高度');
  // 批次83：直式同步樣式加在 portrait media（按鈕 52/勾選列 48），
  // 取代舊「不加 media」守門。
  assert.match(css, /\.deck-sync-row button \{ flex: 1 1 42%; min-height: 52px;/,
    '批次83 直式同步按鈕 52');
  ok('UI 靜態稽核（警告文案/位址沿用/手機觸控）');
}

// ---- 真伺服器 ----
const tmp = mkdtempSync(join(tmpdir(), 'bs-deck-sync-'));
const syncFile = join(tmp, 'deck-sync.json');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function startServer(port, extraEnv = {}) {
  return spawn(process.execPath, [join(__dirname, '../src/index.js')], {
    env: { ...process.env, PORT: String(port), DECK_SYNC_FILE: syncFile, ...extraEnv },
    stdio: 'ignore',
  });
}

function client(port) {
  const ws = new WebSocket(`ws://localhost:${port}`);
  const queue = [];
  const waiters = [];
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    const waiter = waiters.find((w) => w.types.includes(msg.type));
    if (waiter) {
      waiters.splice(waiters.indexOf(waiter), 1);
      waiter.resolve(msg);
    } else queue.push(msg);
  });
  let seq = 0;
  return {
    ws,
    ready: new Promise((resolve) => ws.on('open', resolve)),
    async request(msg) {
      const reqId = `t${++seq}`;
      ws.send(JSON.stringify({ ...msg, reqId }));
      const found = queue.findIndex((m) => m.reqId === reqId);
      if (found !== -1) return queue.splice(found, 1)[0];
      return new Promise((resolve, reject) => {
        const waiter = { types: ['deck_sync_result', 'error'], resolve: (m) => {
          if (m.reqId === reqId) resolve(m);
          else queue.push(m);
        } };
        waiters.push(waiter);
        setTimeout(() => reject(new Error('timeout waiting sync result')), 5000);
      });
    },
  };
}

const PORT = 18768;
let server = startServer(PORT);
await wait(3500);
try {
  const c = client(PORT);
  await c.ready;
  const CODE = 'test-sync-code-1234';
  const base = NOW - 100000;

  const unknown = await c.request({ type: 'deck_sync_download', code: CODE });
  assert.equal(unknown.type, 'deck_sync_result');
  assert.deepEqual(unknown.collection, { decks: [], tombstones: [] }, '不存在的同步碼回空');

  const up1 = await c.request({
    type: 'deck_sync_upload', code: CODE,
    payload: { version: 1, decks: [deck('d1', base), deck('d2', base)], tombstones: [] },
  });
  assert.equal(up1.type, 'deck_sync_result');
  assert.equal(up1.persisted, true);
  assert.equal(up1.stats.added, 2);

  const down1 = await c.request({ type: 'deck_sync_download', code: CODE });
  assert.deepEqual(down1.collection.decks.map((d) => d.id).sort(), ['d1', 'd2'], '上傳下載往返');

  const wrong = await c.request({ type: 'deck_sync_download', code: 'wrong-sync-code-9999' });
  assert.deepEqual(wrong.collection, unknown.collection, '錯誤同步碼與不存在回應一致，不洩漏存在與否');
  ok('伺服器：上傳下載往返、錯誤/不存在同步碼一致回空');

  // 裝置 B：d1 較新版本 + 新牌組 d3；d2 本機獨有（雲端）保留。
  const up2 = await c.request({
    type: 'deck_sync_upload', code: CODE,
    payload: { version: 1, decks: [deck('d1', base + 1000, 'd1-new'), deck('d3', base + 1000)], tombstones: [] },
  });
  assert.deepEqual(up2.collection.decks.map((d) => d.id).sort(), ['d1', 'd2', 'd3']);
  assert.equal(up2.collection.decks.find((d) => d.id === 'd1').name, 'd1-new', '同 id 較新勝出');
  assert.deepEqual(
    { added: up2.stats.added, updated: up2.stats.updated, unchanged: up2.stats.unchanged },
    { added: 1, updated: 1, unchanged: 1 },
  );
  ok('伺服器：合併不覆蓋獨有牌組、同 id 較新勝出');

  // 墓碑刪除 d2，舊裝置重傳舊 d2 不復活；刪除後編輯（較新）才復活。
  const up3 = await c.request({
    type: 'deck_sync_upload', code: CODE,
    payload: { version: 1, decks: [], tombstones: [{ id: 'd2', deletedAt: base + 2000 }] },
  });
  assert.deepEqual(up3.collection.decks.map((d) => d.id).sort(), ['d1', 'd3']);
  assert.equal(up3.stats.deleted, 1);
  const up4 = await c.request({
    type: 'deck_sync_upload', code: CODE,
    payload: { version: 1, decks: [deck('d2', base)], tombstones: [] },
  });
  assert.ok(!up4.collection.decks.some((d) => d.id === 'd2'), '舊版重傳不復活已刪牌組');
  const up5 = await c.request({
    type: 'deck_sync_upload', code: CODE,
    payload: { version: 1, decks: [deck('d2', base + 3000, 'd2-revived')], tombstones: [] },
  });
  assert.ok(up5.collection.decks.some((d) => d.id === 'd2'), '刪除後編輯復活');
  ok('伺服器：墓碑刪除傳播與復活規則');

  const short = await c.request({ type: 'deck_sync_download', code: 'short' });
  assert.equal(short.type, 'error');
  assert.match(short.message, /長度需 12/);
  const tooMany = await c.request({
    type: 'deck_sync_upload', code: CODE,
    payload: { decks: Array.from({ length: 201 }, (_, i) => deck(`x${i}`, base)), tombstones: [] },
  });
  assert.equal(tooMany.type, 'error');
  assert.match(tooMany.message, /上限/);
  const oversized = await c.request({
    type: 'deck_sync_upload', code: CODE,
    payload: {
      decks: Array.from({ length: 150 }, (_, i) => ({
        ...deck(`big${i}`, base),
        main: Array.from({ length: 100 }, (_, j) => ({ id: `CARD-${String(j).padStart(27, '0')}`, qty: 99 })),
      })),
      tombstones: [],
    },
  });
  assert.equal(oversized.type, 'error');
  assert.match(oversized.message, /過大/);
  const invalid = await c.request({
    type: 'deck_sync_upload', code: CODE,
    payload: { decks: [{ ...deck('bad', base), main: [{ id: 'X', qty: 0 }] }], tombstones: [] },
  });
  assert.equal(invalid.type, 'error');
  ok('伺服器：同步碼長度/牌組數/資料大小/格式上限拒絕');

  // 儲存檔不含明文同步碼，鍵為 64 hex 的 scrypt 雜湊。
  const fileText = readFileSync(syncFile, 'utf-8');
  assert.ok(!fileText.includes(CODE), '儲存檔不含明文同步碼');
  const stored = JSON.parse(fileText);
  assert.ok(Object.keys(stored.entries).every((k) => /^[0-9a-f]{64}$/.test(k)), '儲存鍵為雜湊');
  c.ws.close();
  ok('伺服器：同步碼雜湊儲存不明文');

  // 重啟後資料還在（檔案持久化）。
  server.kill();
  await wait(300);
  server = startServer(PORT);
  await wait(3500);
  const c2 = client(PORT);
  await c2.ready;
  const afterRestart = await c2.request({ type: 'deck_sync_download', code: CODE });
  assert.deepEqual(afterRestart.collection.decks.map((d) => d.id).sort(), ['d1', 'd2', 'd3'], '重啟後下載得到');
  c2.ws.close();
  ok('伺服器：重啟後同步資料保留（檔案儲存）');
} finally {
  server.kill();
}

// ---- 頻率限制（獨立伺服器，低上限） ----
{
  const rateServer = startServer(18769, { DECK_SYNC_RATE_LIMIT: '5', DECK_SYNC_FILE: join(tmp, 'rate.json') });
  await wait(3500);
  try {
    const c = client(18769);
    await c.ready;
    let last;
    for (let i = 0; i < 6; i++) {
      last = await c.request({ type: 'deck_sync_download', code: 'rate-limit-code-123' });
    }
    assert.equal(last.type, 'error');
    assert.match(last.message, /過於頻繁/);
    c.ws.close();
    ok('伺服器：請求頻率限制');
  } finally {
    rateServer.kill();
  }
}

console.log(`\n全部 ${passed} 項牌組雲端同步測試通過`);
