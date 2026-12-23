// 改進批次22 子任務B 測試：全域排行榜伺服器版（榮譽榜）。
// 1. leaderboardStore：首次/單次上漲夾值、下降不限、排序、上限淘汰、
//    持久化/壞檔改名/寫失敗退記憶體、list 不洩漏 playerId 全文
// 2. client leaderboard.js 純函式：playerId 產生/讀存、雜湊短碼與
//    server 一致、submit payload、buildGlobalLeaderboardRows 標記自己、
//    一次性 WS 請求（注入假 WebSocket）
// 3. 真伺服器子程序：leaderboard_submit/list 往返、夾值、限流
// 4. statsUI/index.js 靜態稽核：主動上報按鈕、榮譽榜限制文案、env
//
// 誠實限制：段位分本機保存、伺服器無法驗證真偽，上報值可偽造；
// 本測試驗的是夾值/限流等「減緩洗分」機制，不是防作弊保證。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

import {
  LeaderboardStore, leaderboardIdHash, isValidLeaderboardPlayerId,
  MAX_LEADERBOARD_ENTRIES, LEADERBOARD_FIRST_SUBMIT_MAX_RATING,
  LEADERBOARD_MAX_RATING_GAIN, LEADERBOARD_DEFAULT_LIMIT,
} from '../src/leaderboardStore.js';
import {
  generateLeaderboardPlayerId, loadOrCreateLeaderboardPlayerId,
  leaderboardPlayerIdHash, buildLeaderboardSubmitPayload,
  buildGlobalLeaderboardRows, submitGlobalLeaderboard, fetchGlobalLeaderboard,
  LEADERBOARD_ID_KEY,
  LEADERBOARD_FIRST_SUBMIT_MAX_RATING as CLIENT_FIRST_MAX,
  LEADERBOARD_MAX_RATING_GAIN as CLIENT_MAX_GAIN,
} from '../../client/js/leaderboard.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const read = (rel) => readFileSync(join(root, rel), 'utf-8');
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

const tmp = mkdtempSync(join(tmpdir(), 'bs-leaderboard-'));
const idOf = (n) => `lb_${n.toString(16).padStart(32, '0')}`;

// ---------- 1a. 上報與夾值 ----------
{
  const store = new LeaderboardStore(join(tmp, 'a.json'));
  const me = idOf(1);
  const first = store.submit(
    { playerId: me, nickname: '  阿明  ', rating: 9999, wins: 50, losses: 10 }, 1000,
  );
  assert.equal(first.ok, true);
  assert.equal(first.isNew, true);
  assert.equal(first.clamped, true, '首次上報超過上限要夾值');
  assert.equal(first.requestedRating, 9999);
  assert.equal(first.entry.rating, LEADERBOARD_FIRST_SUBMIT_MAX_RATING, '首次上限 600');
  assert.equal(first.entry.nickname, '阿明', '暱稱清理');
  assert.equal(first.rank, 1);
  assert.equal(first.persisted, true);

  const gain = store.submit(
    { playerId: me, nickname: '阿明二號', rating: 5000, wins: 60, losses: 12 }, 2000,
  );
  assert.equal(gain.isNew, false);
  assert.equal(gain.clamped, true);
  assert.equal(gain.entry.rating, 600 + LEADERBOARD_MAX_RATING_GAIN, '單次上漲上限 +200');
  assert.equal(gain.entry.nickname, '阿明二號', '同 ID 更新暱稱');
  assert.equal(gain.entry.wins, 60, '同 ID 更新勝敗');

  const within = store.submit(
    { playerId: me, nickname: '阿明二號', rating: 850, wins: 61, losses: 12 }, 3000,
  );
  assert.equal(within.clamped, false, '上漲在上限內不夾');
  assert.equal(within.entry.rating, 850);

  const drop = store.submit(
    { playerId: me, nickname: '阿明二號', rating: 10, wins: 61, losses: 99 }, 4000,
  );
  assert.equal(drop.clamped, false, '下降不限');
  assert.equal(drop.entry.rating, 10);

  const underFirst = store.submit(
    { playerId: idOf(2), nickname: '小華', rating: 300, wins: -5, losses: 1e9 }, 5000,
  );
  assert.equal(underFirst.clamped, false, '首次未超上限不夾');
  assert.equal(underFirst.entry.wins, 0, '勝場負數夾 0');
  assert.equal(underFirst.entry.losses, 999999, '敗場上限夾值');
  ok('store 上報：首次600/單次+200夾值、下降不限、同ID更新、勝敗清理');
}

// ---------- 1b. 輸入驗證 ----------
{
  const store = new LeaderboardStore(join(tmp, 'b.json'));
  for (const bad of ['', 'lb_xyz', 'LB_' + 'a'.repeat(32), 'lb_' + 'a'.repeat(31), 123, null]) {
    const r = store.submit({ playerId: bad, nickname: 'x', rating: 100 });
    assert.equal(r.ok, false, `playerId 格式錯誤應拒絕：${bad}`);
  }
  assert.equal(store.submit({ playerId: idOf(3), nickname: '   ', rating: 100 }).ok, false,
    '空暱稱拒絕');
  assert.equal(store.submit({ playerId: idOf(3), nickname: null, rating: 100 }).ok, false);
  assert.equal(store.size, 0, '拒絕的上報不入榜');
  assert.equal(isValidLeaderboardPlayerId(idOf(3)), true);
  ok('store 驗證：playerId 格式、空暱稱拒絕且不入榜');
}

// ---------- 1c. 排序與 list ----------
{
  const store = new LeaderboardStore(join(tmp, 'c.json'));
  const put = (n, nickname, rating, wins, losses, at) =>
    store.submit({ playerId: idOf(n), nickname, rating, wins, losses }, at);
  put(1, '低分', 100, 99, 1, 9000);
  put(2, '高分低勝率', 500, 1, 9, 1000);
  put(3, '高分高勝率舊', 500, 9, 1, 1000);
  put(4, '高分高勝率新', 500, 9, 1, 2000);
  put(5, '高分無場次', 500, 0, 0, 9999);
  const list = store.list();
  assert.deepEqual(list.map((e) => e.nickname),
    ['高分高勝率新', '高分高勝率舊', '高分低勝率', '高分無場次', '低分'],
    'rating 降冪→勝率→updatedAt 新到舊');
  assert.equal(store.list(2).length, 2, 'limit 生效');
  assert.equal(store.list(0).length, 5, 'limit 不合法退預設（榜上只有5）');
  assert.equal(store.list(99999).length, 5, 'limit 超上限夾住');
  assert.equal(LEADERBOARD_DEFAULT_LIMIT, 50);
  const json = JSON.stringify(list);
  for (let n = 1; n <= 5; n++) {
    assert.ok(!json.includes(idOf(n)), 'list 不含 playerId 全文');
  }
  assert.deepEqual(Object.keys(list[0]).sort(),
    ['idHash', 'losses', 'nickname', 'rating', 'updatedAt', 'wins'],
    '公開條目只有暱稱/分數/勝敗/更新時間/雜湊短碼');
  assert.equal(list[0].idHash, leaderboardIdHash(idOf(4)));
  assert.equal(store.rankOf(idOf(1)), 5);
  assert.equal(store.rankOf(idOf(99)), null);
  ok('store 排序/list：名次規則、limit、不洩漏 playerId 全文');
}

// ---------- 1d. 上限淘汰 ----------
{
  assert.equal(MAX_LEADERBOARD_ENTRIES, 500, '預設上限 500 條');
  const store = new LeaderboardStore(join(tmp, 'd.json'), { maxEntries: 3 });
  const put = (n, rating, at) =>
    store.submit({ playerId: idOf(n), nickname: `p${n}`, rating, wins: 0, losses: 0 }, at);
  put(1, 600, 1000); put(2, 500, 2000); put(3, 400, 3000);
  const evicted = put(4, 300, 4000);
  assert.equal(evicted.evicted, true, '榜滿且最低分：剛上報就被淘汰要回報');
  assert.equal(evicted.rank, null);
  assert.equal(store.size, 3);
  const kicked = put(5, 450, 5000);
  assert.equal(kicked.evicted, false);
  assert.deepEqual(store.list().map((e) => e.nickname), ['p1', 'p2', 'p5'],
    '超限刪最低分');
  // 同分刪最舊
  const tie = new LeaderboardStore(join(tmp, 'd2.json'), { maxEntries: 2 });
  const putTie = (n, at) =>
    tie.submit({ playerId: idOf(n), nickname: `t${n}`, rating: 100, wins: 1, losses: 1 }, at);
  putTie(1, 1000); putTie(2, 2000); putTie(3, 3000);
  assert.deepEqual(tie.list().map((e) => e.nickname), ['t3', 't2'], '同分刪最舊');
  ok('store 上限：超限刪最低分/同分最舊、被淘汰回報 evicted');
}

// ---------- 1e. 持久化 / 壞檔 / 寫失敗 ----------
{
  const file = join(tmp, 'e.json');
  const s1 = new LeaderboardStore(file);
  s1.submit({ playerId: idOf(7), nickname: '持久', rating: 321, wins: 3, losses: 2 }, 12345);
  const s2 = new LeaderboardStore(file);
  assert.equal(s2.size, 1, '重開讀回');
  assert.equal(s2.list()[0].nickname, '持久');
  assert.equal(s2.list()[0].rating, 321);
  // 夾值基準跟著持久化：重開後單次上漲仍以榜上分數為準
  const again = s2.submit({ playerId: idOf(7), nickname: '持久', rating: 9999, wins: 3, losses: 2 }, 20000);
  assert.equal(again.entry.rating, 321 + LEADERBOARD_MAX_RATING_GAIN);

  const corruptFile = join(tmp, 'corrupt.json');
  writeFileSync(corruptFile, '{not json!!');
  const s3 = new LeaderboardStore(corruptFile);
  assert.equal(s3.size, 0, '壞檔從空開始不擋開服');
  assert.ok(readdirSync(tmp).some((f) => f.startsWith('corrupt.json.corrupt-')),
    '壞檔改名保留');
  const after = s3.submit({ playerId: idOf(8), nickname: '重生', rating: 100, wins: 0, losses: 0 }, 1000);
  assert.equal(after.ok, true);
  assert.equal(after.persisted, true, '壞檔改名後可正常寫入');

  // 寫失敗：路徑在一般檔案底下，mkdir 必失敗 → 退記憶體
  const blocker = join(tmp, 'blocker');
  writeFileSync(blocker, 'x');
  const s4 = new LeaderboardStore(join(blocker, 'lb.json'));
  const r = s4.submit({ playerId: idOf(9), nickname: '記憶體', rating: 100, wins: 0, losses: 0 }, 1000);
  assert.equal(r.ok, true, '寫失敗不擋上報');
  assert.equal(r.persisted, false, '寫失敗回報 persisted:false');
  assert.equal(s4.list().length, 1, '記憶體榜仍可用');
  ok('store 持久化：重開讀回、壞檔改名、寫失敗退記憶體 persisted:false');
}

// ---------- 2a. client playerId / 雜湊 / payload ----------
{
  assert.equal(LEADERBOARD_ID_KEY, 'bs_leaderboard_id_v1');
  const fixed = generateLeaderboardPlayerId(new Uint8Array(16).map((_, i) => i));
  assert.equal(fixed, 'lb_000102030405060708090a0b0c0d0e0f');
  assert.ok(isValidLeaderboardPlayerId(generateLeaderboardPlayerId()), '隨機產生格式合法');
  assert.notEqual(generateLeaderboardPlayerId(), generateLeaderboardPlayerId(), '隨機不重複');

  const map = new Map();
  const storage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
  };
  const created = loadOrCreateLeaderboardPlayerId(storage);
  assert.ok(isValidLeaderboardPlayerId(created));
  assert.equal(loadOrCreateLeaderboardPlayerId(storage), created, '讀存穩定不變');
  map.set(LEADERBOARD_ID_KEY, 'garbage');
  const regenerated = loadOrCreateLeaderboardPlayerId(storage);
  assert.ok(isValidLeaderboardPlayerId(regenerated), '壞值重新產生');
  assert.equal(loadOrCreateLeaderboardPlayerId(null).length, 35, '無 storage 仍產生');

  for (const id of [idOf(1), idOf(42), fixed]) {
    assert.equal(leaderboardPlayerIdHash(id), leaderboardIdHash(id),
      'client/server 雜湊短碼一致');
    assert.equal(leaderboardPlayerIdHash(id).length, 16);
  }
  assert.equal(CLIENT_FIRST_MAX, LEADERBOARD_FIRST_SUBMIT_MAX_RATING, '夾值常數兩邊一致');
  assert.equal(CLIENT_MAX_GAIN, LEADERBOARD_MAX_RATING_GAIN);

  const payload = buildLeaderboardSubmitPayload({
    playerId: idOf(5), nickname: '  阿 明 ', rating: 1234.9, wins: 10, losses: -1,
  });
  assert.deepEqual(payload, {
    type: 'leaderboard_submit', playerId: idOf(5), nickname: '阿 明',
    rating: 1234, wins: 10, losses: 0,
  });
  assert.equal(buildLeaderboardSubmitPayload({ playerId: 'bad' }).playerId, '',
    '不合法 playerId 不送出原文');
  ok('client 純函式：playerId 產生/讀存、雜湊一致、payload 清理');
}

// ---------- 2b. buildGlobalLeaderboardRows ----------
{
  const me = idOf(11);
  const entries = [
    { idHash: leaderboardPlayerIdHash(idOf(12)), nickname: '冠軍', rating: 1000, wins: 30, losses: 10, updatedAt: 5000 },
    { idHash: leaderboardPlayerIdHash(me), nickname: '我', rating: 650, wins: 13, losses: 7, updatedAt: 6000 },
    null,
    { idHash: 'x', nickname: '', rating: 'bad', wins: 0, losses: 0, updatedAt: 0 },
  ];
  const { rows, selfRank } = buildGlobalLeaderboardRows(entries, leaderboardPlayerIdHash(me));
  assert.equal(rows.length, 3, '不合法條目過濾');
  assert.equal(selfRank, 2);
  assert.equal(rows[1].isSelf, true, '標記自己');
  assert.equal(rows[0].isSelf, false);
  assert.equal(rows[0].tier.label, '大師');
  assert.equal(rows[1].tier.label, '白金');
  assert.equal(rows[1].winRate, 13 / 20);
  assert.equal(rows[2].name, '（無暱稱）');
  assert.equal(rows[2].winRate, null);
  assert.equal(buildGlobalLeaderboardRows(null, '').selfRank, null);
  assert.equal(buildGlobalLeaderboardRows(entries, '').rows.some((r) => r.isSelf), false,
    '無自己短碼不誤標');
  ok('client buildGlobalLeaderboardRows：標記自己、段位/勝率、清理');
}

// ---------- 2c. 一次性 WS 請求（假 WebSocket） ----------
{
  class FakeWS {
    static instances = [];
    constructor(url) { this.url = url; this.sent = []; FakeWS.instances.push(this); queueMicrotask(() => this.onopen?.()); }
    send(text) {
      this.sent.push(JSON.parse(text));
      const msg = this.sent[0];
      queueMicrotask(() => {
        this.onmessage?.({ data: JSON.stringify({ type: 'leaderboard_result', reqId: 'other' }) });
        this.onmessage?.({
          data: JSON.stringify({
            type: 'leaderboard_result', reqId: msg.reqId, action: 'submit', entries: [],
          }),
        });
      });
    }
    close() { this.closed = true; }
  }
  const payload = buildLeaderboardSubmitPayload({
    playerId: idOf(21), nickname: '假連線', rating: 100, wins: 1, losses: 0,
  });
  const result = await submitGlobalLeaderboard('ws://example', payload, { WebSocketImpl: FakeWS });
  assert.equal(result.action, 'submit');
  const sent = FakeWS.instances[0].sent[0];
  assert.equal(sent.type, 'leaderboard_submit');
  assert.equal(sent.playerId, idOf(21));
  assert.ok(sent.reqId, '帶 reqId');
  assert.equal(FakeWS.instances[0].closed, true, '收到結果就關閉一次性連線');

  class ErrWS {
    constructor() { queueMicrotask(() => this.onopen?.()); }
    send(text) {
      const msg = JSON.parse(text);
      queueMicrotask(() => this.onmessage?.({
        data: JSON.stringify({ type: 'error', reqId: msg.reqId, message: '請求過於頻繁' }),
      }));
    }
    close() {}
  }
  await assert.rejects(
    fetchGlobalLeaderboard('ws://example', { WebSocketImpl: ErrWS }),
    /請求過於頻繁/,
    'server error 轉 reject',
  );
  ok('client 一次性 WS：submit/list、reqId 對應、error reject、關閉連線');
}

// ---------- 3. 真伺服器往返 + 限流 ----------
{
  const PORT = 18795;
  const lbFile = join(tmp, 'server-leaderboard.json');
  const server = spawn(process.execPath, [join(__dirname, '../src/index.js')], {
    env: {
      ...process.env,
      PORT: String(PORT),
      LEADERBOARD_FILE: lbFile,
      LEADERBOARD_RATE_LIMIT: '3',
      DECK_SYNC_FILE: join(tmp, 'deck-sync.json'),
      LOBBY_CHAT_FILE: join(tmp, 'lobby-chat.json'),
      PUSH_STORE_FILE: join(tmp, 'push.json'),
    },
    stdio: 'ignore',
  });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    await wait(1600);
    const request = (msg) => new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://localhost:${PORT}`);
      const reqId = `t_${Math.random().toString(36).slice(2)}`;
      const timer = setTimeout(() => { ws.close(); reject(new Error('timeout')); }, 5000);
      ws.on('open', () => ws.send(JSON.stringify({ ...msg, reqId })));
      ws.on('message', (raw) => {
        const data = JSON.parse(raw.toString());
        if (data.reqId !== reqId) return;
        clearTimeout(timer);
        ws.close();
        resolve(data);
      });
      ws.on('error', reject);
    });

    const me = idOf(31);
    const submitted = await request({
      type: 'leaderboard_submit', playerId: me,
      nickname: ' 伺服器玩家 ', rating: 9999, wins: 40, losses: 5,
    });
    assert.equal(submitted.type, 'leaderboard_result');
    assert.equal(submitted.action, 'submit');
    assert.equal(submitted.clamped, true, '伺服器夾首次上報');
    assert.equal(submitted.entry.rating, 600);
    assert.equal(submitted.entry.nickname, '伺服器玩家');
    assert.equal(submitted.rank, 1);
    assert.equal(submitted.entries.length, 1);
    assert.ok(!JSON.stringify(submitted).includes(me), '回傳不含 playerId 全文');
    assert.equal(submitted.limits.firstSubmitMaxRating, 600);
    assert.ok(existsSync(lbFile), 'LEADERBOARD_FILE 有寫入');

    const listed = await request({ type: 'leaderboard_list', limit: 50 });
    assert.equal(listed.action, 'list');
    assert.equal(listed.total, 1);
    assert.equal(listed.entries[0].idHash, leaderboardPlayerIdHash(me),
      'client 短碼認得出自己');

    const bad = await request({
      type: 'leaderboard_submit', playerId: 'nope', nickname: 'x', rating: 1,
    });
    assert.equal(bad.type, 'error', '格式錯誤回 error');

    // LEADERBOARD_RATE_LIMIT=3：上面已用 3 次，第 4 次應被限流
    const limited = await request({ type: 'leaderboard_list' });
    assert.equal(limited.type, 'error');
    assert.match(limited.message, /過於頻繁/, '限流生效');
    ok('真伺服器：submit/list 往返、夾值、不洩漏 playerId、限流');
  } finally {
    server.kill();
  }
}

// ---------- 4. 靜態稽核 ----------
{
  const index = read('server/src/index.js');
  assert.match(index, /leaderboard_submit/, 'server 處理上報');
  assert.match(index, /leaderboard_list/, 'server 處理查榜');
  assert.match(index, /LEADERBOARD_FILE/, 'env 指定儲存檔');
  assert.match(index, /LEADERBOARD_RATE_LIMIT/, 'env 限流');
  assert.match(index, /leaderboardRateLimiter = new RateLimiter/, 'RateLimiter 限流');
  assert.match(index, /sanitizeNickname\(msg\.nickname\)/, '暱稱清理');
  assert.match(index, /sanitizeRating\(msg\.rating\)/, '分數清理');

  const stats = read('client/js/statsUI.js');
  assert.match(stats, /🌐 上報我的段位並看全域榜/, '主動上報按鈕');
  assert.match(stats, /榮譽榜/, '明寫榮譽榜性質');
  assert.match(stats, /伺服器無法驗證真偽/, '明寫無法驗證');
  assert.match(stats, /不會自動上報/, '明寫不自動上報');
  assert.match(stats, /首次上報上限/, '明寫首次上限');
  assert.match(stats, /單次上漲上限/, '明寫單次上漲上限');
  assert.match(stats, /重啟或重新部署可能清空/, '明寫免費平台可能清空');
  assert.match(stats, /請先設定暱稱再上報全域榜/, '暱稱未設定先提示');
  assert.match(stats, /submitGlobalLeaderboard\(\s*savedOrDefaultServerUrl\(\)/,
    'serverUrl 用 savedOrDefaultServerUrl');
  assert.match(stats, /leaderboard-row--self/, '自己高亮');
  const localIdx = stats.indexOf('🏆 本機排行榜（你與好友');
  const globalIdx = stats.indexOf('🌐 全域排行榜（伺服器榮譽榜');
  assert.ok(localIdx !== -1 && globalIdx > localIdx, '全域榜在本機榜區塊下方');
  ok('靜態稽核：server 接線、UI 按鈕/限制文案/位置');
}

console.log(`\n${passed} passed`);
