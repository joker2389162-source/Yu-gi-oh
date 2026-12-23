// 改進批次23 子任務A 測試：全域排行榜防洗分強化＋房間密碼。
// 1. client leaderboard.js：buildRecentRankedSummary / payload recent 清理
// 2. leaderboardStore：recent 一致性驗證、總場次不可倒退、嚴格模式
//    上漲須新增勝場＋recent 佐證、首次重播上限、舊版相容與
//    verified 鎖定（批次22 測試的無 recent 重複漲分走相容路徑）
// 3. netClient：createRoom/joinRoom password 參數（向後相容）
// 4. 真伺服器 WS：leaderboard verification 回傳、房間密碼
//    建立/加入/限流/大廳 hasPassword、觀戰與 rejoin 不需密碼
//
// 誠實限制：recent 由 client 自報、可偽造時間與結果，本測試驗的
// 是「一致性夾值」減緩洗分，不是防作弊保證（見 leaderboardStore
// 檔頭）。從未驗證的條目省略 recent 仍走舊版 +200 相容路徑。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

import {
  LeaderboardStore, sanitizeLeaderboardRecent, replayLeaderboardRating,
  LEADERBOARD_RECENT_LIMIT,
} from '../src/leaderboardStore.js';
import {
  buildRecentRankedSummary, buildLeaderboardSubmitPayload,
  sanitizeLeaderboardRecent as clientSanitizeRecent,
} from '../../client/js/leaderboard.js';
import {
  NetClient, normalizeRoomPassword, isValidRoomPassword,
} from '../../client/js/netClient.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

const tmp = mkdtempSync(join(tmpdir(), 'bs-improvements23-'));
const idOf = (n) => `lb_${n.toString(16).padStart(32, '0')}`;
const NOW = Date.UTC(2026, 11, 23, 12, 0, 0);
const MIN = 60 * 1000;
const winAt = (at) => ({ result: 'win', delta: 25, at });
const lossAt = (at, delta = -15) => ({ result: 'loss', delta, at });
const winsFrom = (n, startAt, step = MIN) =>
  Array.from({ length: n }, (_, i) => winAt(startAt + i * step));

// ---------- 1. client buildRecentRankedSummary ----------
{
  const iso = (ms) => new Date(ms).toISOString();
  const records = [
    { ranked: true, winnerIndex: 0, myIndex: 1, finishedAt: iso(NOW - 2000), ratingDelta: -10 },
    { ranked: true, winnerIndex: 0, myIndex: 0, finishedAt: iso(NOW - 3000) }, // delta 缺→+25
    { ranked: true, result: 'loss', finishedAt: iso(NOW - 1000) }, // 無 index 退回 result，delta 缺→-15
    { ranked: false, winnerIndex: 0, myIndex: 0, finishedAt: iso(NOW - 500) }, // 非排位跳過
    { ranked: 'true', winnerIndex: 0, myIndex: 0, finishedAt: iso(NOW - 400) }, // 非 boolean 跳過
    { ranked: true, winnerIndex: null, myIndex: 0, result: null, finishedAt: iso(NOW - 300) }, // 不可判定
    { ranked: true, winnerIndex: 1, myIndex: 1, finishedAt: 'not-a-date' }, // 時間壞跳過
    null,
  ];
  assert.deepEqual(buildRecentRankedSummary(records), [
    { result: 'win', delta: 25, at: NOW - 3000 },
    { result: 'loss', delta: -10, at: NOW - 2000 },
    { result: 'loss', delta: -15, at: NOW - 1000 },
  ], '篩 ranked/可判定、delta 預設、時間升冪');
  assert.equal(buildRecentRankedSummary(records, 2).length, 2, 'limit 取最新');
  assert.equal(buildRecentRankedSummary(records, 2)[0].at, NOW - 2000);
  const many = Array.from({ length: 25 }, (_, i) => ({
    ranked: true, winnerIndex: 0, myIndex: 0, finishedAt: iso(NOW - (25 - i) * MIN),
  }));
  const summary = buildRecentRankedSummary(many);
  assert.equal(summary.length, LEADERBOARD_RECENT_LIMIT, '預設最多 20 筆');
  assert.equal(summary[0].at, NOW - 20 * MIN, '取最新 20 筆');
  assert.deepEqual(buildRecentRankedSummary(null), []);
  assert.deepEqual(buildRecentRankedSummary(records, 0), []);

  // payload：沒傳 recent 不帶欄位（舊版相容，批次22 測試形狀不變）
  const legacy = buildLeaderboardSubmitPayload({
    playerId: idOf(1), nickname: '阿明', rating: 100, wins: 1, losses: 0,
  });
  assert.ok(!('recent' in legacy), '未傳 recent 不補欄位');
  const withRecent = buildLeaderboardSubmitPayload({
    playerId: idOf(1), nickname: '阿明', rating: 100, wins: 2, losses: 1,
    recent: [
      { result: 'loss', delta: -99, at: NOW - 1000 }, // delta 夾 -15
      { result: 'win', delta: 999, at: NOW - 2000 }, // 勝場固定 +25、排序升冪
      { result: 'draw', delta: 0, at: NOW }, // 不合法丟棄
      { result: 'win', delta: 25, at: 'bad' },
    ],
  });
  assert.deepEqual(withRecent.recent, [
    { result: 'win', delta: 25, at: NOW - 2000 },
    { result: 'loss', delta: -15, at: NOW - 1000 },
  ], 'payload recent 清理');
  assert.deepEqual(
    buildLeaderboardSubmitPayload({ playerId: idOf(1), recent: [] }).recent, [],
    '傳空陣列就附空陣列（嚴格模式）',
  );
  assert.equal(clientSanitizeRecent(winsFrom(30, NOW - 30 * MIN)).length, 20);
  ok('client buildRecentRankedSummary/payload recent 清理與舊版形狀');
}

// ---------- 2. server recent 清理 ----------
{
  const { recent, issues } = sanitizeLeaderboardRecent([
    winAt(NOW - 10_000),
    winAt(NOW + 10 * MIN), // 未來超過 5 分鐘
    lossAt(NOW - 9_000, -10),
    winAt(NOW - 9_500), // 倒退（與上一保留筆比）
    { result: 'win', delta: 50, at: NOW - 8_000 }, // 勝 delta 須 25
    { result: 'loss', delta: -20, at: NOW - 7_000 }, // 敗 delta 超範圍
    { result: 'draw', delta: 0, at: NOW - 6_000 },
    { result: 'win', delta: 25, at: 'bad' },
    winAt(NOW - 181 * 24 * 60 * MIN), // 早於 180 天
  ], NOW);
  assert.deepEqual(recent, [winAt(NOW - 10_000), lossAt(NOW - 9_000, -10)]);
  for (const code of [
    'recent-future', 'recent-out-of-order', 'recent-invalid-delta',
    'recent-invalid-entry', 'recent-too-old',
  ]) assert.ok(issues.includes(code), `issue ${code}`);

  const truncated = sanitizeLeaderboardRecent(winsFrom(25, NOW - 25 * MIN), NOW);
  assert.equal(truncated.recent.length, 20, '最多 20 筆取尾端');
  assert.equal(truncated.recent[0].at, NOW - 20 * MIN);
  assert.ok(truncated.issues.includes('recent-truncated'));
  assert.deepEqual(sanitizeLeaderboardRecent('nope', NOW),
    { recent: [], issues: ['recent-invalid'] });
  // 邊界：未來剛好 +5 分鐘、剛好 180 天前都保留
  assert.equal(sanitizeLeaderboardRecent([winAt(NOW + 5 * MIN)], NOW).recent.length, 1);
  assert.equal(
    sanitizeLeaderboardRecent([winAt(NOW - 180 * 24 * 60 * MIN)], NOW).recent.length, 1,
  );
  assert.equal(replayLeaderboardRating([
    lossAt(1), winAt(2), lossAt(3), winAt(4),
  ]), 35, '重播：0→0→25→10→35（下限 0）');
  ok('server recent 清理：未來/過舊/倒退/delta/截斷 issue 代碼');
}

// ---------- 3. 首次上報：重播上限與相容 ----------
{
  const store = new LeaderboardStore(join(tmp, 'first.json'));
  const replay = store.submit({
    playerId: idOf(1), nickname: '重播', rating: 600, wins: 3, losses: 1,
    recent: [winAt(NOW - 4 * MIN), lossAt(NOW - 3 * MIN), winAt(NOW - 2 * MIN), winAt(NOW - MIN)],
  }, NOW);
  assert.equal(replay.entry.rating, 60, '涵蓋全部場次夾到重播 25-15+25+25=60');
  assert.equal(replay.clamped, true);
  assert.deepEqual(replay.verification, {
    ok: false, issues: ['rating-exceeds-replay'],
    recentGames: 4, recentWins: 3, recentLosses: 1,
  });

  const exact = store.submit({
    playerId: idOf(2), nickname: '剛好', rating: 50, wins: 2, losses: 0,
    recent: winsFrom(2, NOW - 2 * MIN),
  }, NOW);
  assert.equal(exact.entry.rating, 50);
  assert.equal(exact.verification.ok, true, '分數=重播通過驗證');
  assert.deepEqual(exact.verification.issues, []);

  const partial = store.submit({
    playerId: idOf(3), nickname: '老玩家', rating: 9999, wins: 100, losses: 0,
    recent: winsFrom(20, NOW - 20 * MIN),
  }, NOW);
  assert.equal(partial.entry.rating, 600, 'recent 未涵蓋全部只受首次 600 上限');
  assert.ok(!partial.verification.issues.includes('rating-exceeds-replay'));

  const legacy = store.submit(
    { playerId: idOf(4), nickname: '舊版', rating: 9999, wins: 0, losses: 0 }, NOW,
  );
  assert.equal(legacy.entry.rating, 600, '無 recent 首次仍可到 600（舊玩家相容）');
  assert.deepEqual(legacy.verification.issues, ['recent-missing-legacy']);
  assert.equal(legacy.verification.ok, false, '未驗證標示 ok=false');

  const exceeds = store.submit({
    playerId: idOf(5), nickname: '灌水', rating: 600, wins: 1, losses: 0,
    recent: winsFrom(2, NOW - 2 * MIN),
  }, NOW);
  assert.equal(exceeds.verification.recentWins, 1, 'recent 勝場超過總勝場不採信超出部分');
  assert.ok(exceeds.verification.issues.includes('recent-exceeds-totals'));
  assert.equal(exceeds.entry.rating, 25, '採信筆涵蓋全部場次→重播上限 25');
  ok('首次上報：重播夾值、未涵蓋/舊版 600、recent 超總場次夾值');
}

// ---------- 4. 既有條目嚴格模式：新增勝場＋佐證 ----------
{
  const store = new LeaderboardStore(join(tmp, 'strict.json'));
  const me = idOf(10);
  const t0 = NOW - 60 * MIN;
  const first = store.submit({
    playerId: me, nickname: '嚴格', rating: 100, wins: 4, losses: 0,
    recent: winsFrom(4, t0 - 4 * MIN),
  }, t0);
  assert.equal(first.entry.rating, 100);

  // 新增 2 勝＋2 佐證勝場（上次上報後）：上漲上限 50
  const gain = store.submit({
    playerId: me, nickname: '嚴格', rating: 999, wins: 6, losses: 0,
    recent: winsFrom(2, t0 + 10 * MIN),
  }, t0 + 20 * MIN);
  assert.equal(gain.entry.rating, 150, '上漲夾到 25×新增勝場');
  assert.ok(!gain.verification.issues.includes('unverified-gain'));

  // 同樣勝場重複上報：newWins=0，不能重複佐證漲分
  const repeat = store.submit({
    playerId: me, nickname: '嚴格', rating: 999, wins: 6, losses: 0,
    recent: winsFrom(2, t0 + 10 * MIN),
  }, t0 + 25 * MIN);
  assert.equal(repeat.entry.rating, 150, '重複上報不漲分');
  assert.ok(repeat.verification.issues.includes('unverified-gain'));

  // 新增勝場但空 recent：無佐證，上漲上限 0
  const noEvidence = store.submit({
    playerId: me, nickname: '嚴格', rating: 999, wins: 7, losses: 0, recent: [],
  }, t0 + 30 * MIN);
  assert.equal(noEvidence.entry.rating, 150, '空 recent 想漲分上限 0');
  assert.ok(noEvidence.verification.issues.includes('unverified-gain'));

  // 新增 2 勝但只有 1 佐證：夾到 25
  const partialEvidence = store.submit({
    playerId: me, nickname: '嚴格', rating: 999, wins: 9, losses: 0,
    recent: winsFrom(1, t0 + 35 * MIN),
  }, t0 + 40 * MIN);
  assert.equal(partialEvidence.entry.rating, 175, '佐證不足夾到 25×佐證勝場');
  assert.ok(partialEvidence.verification.issues.includes('unverified-gain'));

  // 佐證勝場太舊（上次上報 5 分鐘寬容之前）不算
  const stale = store.submit({
    playerId: me, nickname: '嚴格', rating: 999, wins: 10, losses: 0,
    recent: winsFrom(1, t0 + 20 * MIN),
  }, t0 + 50 * MIN);
  assert.equal(stale.entry.rating, 175, '舊勝場不能佐證新上漲');

  // 總場次倒退夾回、下降不限
  const decreased = store.submit({
    playerId: me, nickname: '嚴格', rating: 10, wins: 5, losses: 0, recent: [],
  }, t0 + 55 * MIN);
  assert.equal(decreased.entry.wins, 10, 'wins 不可減少夾回上次');
  assert.equal(decreased.entry.rating, 10, '下降不限');
  assert.ok(decreased.verification.issues.includes('totals-decreased'));

  // 單次 +200 上限仍在（新增/佐證都夠時）
  const big = idOf(11);
  store.submit({
    playerId: big, nickname: '大漲', rating: 200, wins: 8, losses: 0,
    recent: winsFrom(8, t0 - 8 * MIN),
  }, t0);
  const bigGain = store.submit({
    playerId: big, nickname: '大漲', rating: 9999, wins: 20, losses: 0,
    recent: winsFrom(12, t0 + MIN),
  }, t0 + 20 * MIN);
  assert.equal(bigGain.entry.rating, 400, '嚴格模式單次上漲仍上限 +200');
  ok('嚴格模式：新增勝場/佐證夾值、重複上報不漲、場次倒退、+200 上限');
}

// ---------- 5. 舊版相容與 verified 鎖定 ----------
{
  const file = join(tmp, 'legacy.json');
  const store = new LeaderboardStore(file);
  const me = idOf(20);
  store.submit({ playerId: me, nickname: '舊版', rating: 600, wins: 50, losses: 10 }, NOW);
  const legacyGain = store.submit(
    { playerId: me, nickname: '舊版', rating: 5000, wins: 50, losses: 10 }, NOW + MIN,
  );
  assert.equal(legacyGain.entry.rating, 800,
    '從未驗證＋沒帶 recent：舊規則 +200（批次22 測試相容）');
  assert.ok(legacyGain.verification.issues.includes('recent-missing-legacy'));

  // 帶一次 recent（即使空）→ verified 鎖定
  const becomeVerified = store.submit({
    playerId: me, nickname: '舊版', rating: 800, wins: 50, losses: 10, recent: [],
  }, NOW + 2 * MIN);
  assert.equal(becomeVerified.verification.ok, true);
  const omitted = store.submit(
    { playerId: me, nickname: '舊版', rating: 9999, wins: 60, losses: 10 }, NOW + 3 * MIN,
  );
  assert.equal(omitted.entry.rating, 800, '已驗證條目省略 recent 不能退回舊路徑漲分');
  assert.ok(omitted.verification.issues.includes('recent-missing'));
  assert.ok(omitted.verification.issues.includes('unverified-gain'));

  // verified 持久化：重開 store 仍鎖定，且公開條目不外洩 verified
  const reopened = new LeaderboardStore(file);
  const afterReopen = reopened.submit(
    { playerId: me, nickname: '舊版', rating: 9999, wins: 70, losses: 10 }, NOW + 4 * MIN,
  );
  assert.equal(afterReopen.entry.rating, 800, 'verified 跨重啟持久化');
  assert.ok(!('verified' in reopened.list()[0]), '公開條目不含 verified');
  assert.ok(!JSON.stringify(reopened.list()).includes(me), '公開條目不含 playerId');

  // 相容路徑也擋總場次倒退
  const other = idOf(21);
  store.submit({ playerId: other, nickname: '倒退', rating: 100, wins: 10, losses: 5 }, NOW);
  const dec = store.submit(
    { playerId: other, nickname: '倒退', rating: 100, wins: 3, losses: 5 }, NOW + MIN,
  );
  assert.equal(dec.entry.wins, 10);
  assert.ok(dec.verification.issues.includes('totals-decreased'));
  ok('舊版相容 +200、verified 鎖定（含持久化）、相容路徑擋場次倒退');
}

// ---------- 6. netClient password 參數 ----------
{
  const sent = [];
  const net = new NetClient('ws://example');
  net.send = (msg) => sent.push(msg);
  net.createRoom({ id: 'd' }, { isPublic: true, nickname: '房主', password: '  secret123  ' });
  assert.deepEqual(sent.at(-1), {
    type: 'create_room', deck: { id: 'd' }, public: true,
    nickname: '房主', friendId: '', password: 'secret123',
  }, 'createRoom 帶 trim 後密碼');
  net.createRoom({ id: 'd' });
  assert.ok(!('password' in sent.at(-1)), '沒設密碼不帶欄位（向後相容）');
  net.joinRoom('ABC123', { id: 'd' }, '客人', '', 'secret123');
  assert.equal(sent.at(-1).password, 'secret123', 'joinRoom 尾參數密碼');
  net.joinRoom('ABC123', { id: 'd' }, '客人', '', { password: ' secret123 ' });
  assert.equal(sent.at(-1).password, 'secret123', 'joinRoom options 物件密碼');
  net.joinRoom('ABC123', { id: 'd' });
  assert.ok(!('password' in sent.at(-1)), 'joinRoom 無密碼不帶欄位');
  assert.equal(normalizeRoomPassword('  ab  '), 'ab');
  assert.equal(normalizeRoomPassword(123), '');
  assert.equal(isValidRoomPassword(''), true, '空＝不設密碼');
  assert.equal(isValidRoomPassword('abc'), false);
  assert.equal(isValidRoomPassword('abcd'), true);
  assert.equal(isValidRoomPassword('x'.repeat(17)), false);
  ok('netClient createRoom/joinRoom password 向後相容');
}

// ---------- 7. 真伺服器：verification＋房間密碼 ----------
{
  const starters = JSON.parse(
    readFileSync(join(root, 'shared/data/starters.json'), 'utf-8'),
  ).starters;
  const stdDeck = starters.find((s) => s.id === 'STD-RED');
  const stdDeck2 = starters.find((s) => s.id === 'STD-BLUE');
  const PORT = 18796;
  const server = spawn(process.execPath, [join(__dirname, '../src/index.js')], {
    env: {
      ...process.env,
      PORT: String(PORT),
      LEADERBOARD_FILE: join(tmp, 'ws-leaderboard.json'),
      DECK_SYNC_FILE: join(tmp, 'ws-deck-sync.json'),
      LOBBY_CHAT_FILE: join(tmp, 'ws-lobby-chat.json'),
      PUSH_STORE_FILE: join(tmp, 'ws-push.json'),
    },
    stdio: 'ignore',
  });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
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
      next: (type, timeoutMs = 4000) => {
        const found = queue.findIndex((m) => m.type === type);
        if (found !== -1) return Promise.resolve(queue.splice(found, 1)[0]);
        return new Promise((resolve, reject) => {
          const waiter = { type, resolve };
          waiters.push(waiter);
          setTimeout(() => reject(new Error(`timeout waiting ${type}`)), timeoutMs);
        });
      },
      nextLobby: async (pred, timeoutMs = 4000) => {
        const deadline = Date.now() + timeoutMs;
        for (;;) {
          const infos = queue.filter((m) => m.type === 'lobby_info');
          queue.splice(0, queue.length, ...queue.filter((m) => m.type !== 'lobby_info'));
          const hit = infos.reverse().find(pred);
          if (hit) return hit;
          if (Date.now() > deadline) throw new Error('timeout waiting lobby_info');
          await wait(80);
        }
      },
    };
  }
  const request = (msg) => new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://localhost:${PORT}`);
    const reqId = `t23_${Math.random().toString(36).slice(2)}`;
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

  const clients = [];
  try {
    await wait(1600);

    // leaderboard：recent 傳入 store、verification 回傳
    const nowReal = Date.now();
    const submitted = await request({
      type: 'leaderboard_submit', playerId: idOf(31), nickname: '驗證玩家',
      rating: 600, wins: 2, losses: 0,
      recent: winsFrom(2, nowReal - 2 * MIN),
    });
    assert.equal(submitted.type, 'leaderboard_result');
    assert.equal(submitted.entry.rating, 50, '伺服器重播夾值');
    assert.deepEqual(submitted.verification, {
      ok: false, issues: ['rating-exceeds-replay'],
      recentGames: 2, recentWins: 2, recentLosses: 0,
    }, '回傳 verification');
    assert.equal(submitted.limits.recentLimit, 20);
    const legacySubmit = await request({
      type: 'leaderboard_submit', playerId: idOf(32), nickname: '舊版玩家',
      rating: 600, wins: 0, losses: 0,
    });
    assert.equal(legacySubmit.entry.rating, 600, '沒帶 recent 走相容路徑');
    assert.ok(legacySubmit.verification.issues.includes('recent-missing-legacy'));
    ok('真伺服器 leaderboard：recent 驗證與 verification 回傳');

    // 房間密碼
    const lobby = client(); clients.push(lobby); await lobby.ready;
    lobby.send({ type: 'lobby_subscribe' });
    await lobby.next('lobby_info');

    const host = client(); clients.push(host); await host.ready;
    host.send({ type: 'create_room', deck: stdDeck, public: true, password: 'abc' });
    assert.match((await host.next('error')).message, /密碼須為 4–16 字元/,
      '密碼太短丟錯誤且不建房');
    host.send({ type: 'create_room', deck: stdDeck, public: true, password: '  secret123  ' });
    const created = await host.next('room_created');
    assert.equal(created.hasPassword, true, 'room_created 回 hasPassword');
    assert.ok(!JSON.stringify(created).includes('secret123'), '不回傳密碼明文');
    assert.ok(!JSON.stringify(created).includes('passwordHash'), '不回傳雜湊');
    const info = await lobby.nextLobby(
      (i) => i.publicRooms.some((r) => r.code === created.code),
    );
    const listed = info.publicRooms.find((r) => r.code === created.code);
    assert.equal(listed.hasPassword, true, '大廳 publicRooms 標 hasPassword');
    assert.ok(!JSON.stringify(listed).includes('secret123'));

    // 觀戰密碼房也需密碼（批次24 補上批次23 限制）
    const spectator = client(); clients.push(spectator); await spectator.ready;
    spectator.send({ type: 'spectate_room', code: created.code, nickname: '觀眾' });
    assert.equal((await spectator.next('error')).message, '此房間需要密碼才能觀戰');
    spectator.send({ type: 'spectate_room', code: created.code, nickname: '觀眾', password: 'secret123' });
    assert.equal((await spectator.next('spectator_joined')).code, created.code,
      '帶正確密碼可觀戰密碼房');

    // 加入：缺密碼→需要密碼；錯 5 次→暫時拒絕（正確也拒）
    const attacker = client(); clients.push(attacker); await attacker.ready;
    attacker.send({ type: 'join_room', code: created.code, deck: stdDeck2 });
    assert.equal((await attacker.next('error')).message, '此房間需要密碼');
    for (let i = 0; i < 5; i++) {
      attacker.send({
        type: 'join_room', code: created.code, deck: stdDeck2, password: `wrong${i}`,
      });
      assert.equal((await attacker.next('error')).message, '房間密碼錯誤', `第 ${i + 1} 次錯誤`);
    }
    attacker.send({
      type: 'join_room', code: created.code, deck: stdDeck2, password: 'secret123',
    });
    assert.match((await attacker.next('error')).message, /次數過多/,
      '連錯 5 次後暫時拒絕（同 ws）');

    // 另一連線帶正確密碼（建房時 trim）可加入
    const guest = client(); clients.push(guest); await guest.ready;
    guest.send({
      type: 'join_room', code: created.code, deck: stdDeck2, password: 'secret123',
    });
    const joined = await guest.next('joined');
    assert.equal(joined.hasPassword, true);
    assert.ok(joined.token);
    await host.next('state');
    await guest.next('state');

    // rejoin 用 token、不需密碼
    const rejoiner = client(); clients.push(rejoiner); await rejoiner.ready;
    rejoiner.send({ type: 'rejoin_room', code: created.code, token: joined.token });
    assert.equal((await rejoiner.next('rejoined')).playerIndex, 1,
      'rejoin 不需房間密碼');

    // 無密碼房：hasPassword false、無密碼可加入
    const host2 = client(); clients.push(host2); await host2.ready;
    host2.send({ type: 'create_room', deck: stdDeck });
    const created2 = await host2.next('room_created');
    assert.equal(created2.hasPassword, false);
    const guest2 = client(); clients.push(guest2); await guest2.ready;
    guest2.send({ type: 'join_room', code: created2.code, deck: stdDeck2 });
    assert.equal((await guest2.next('joined')).hasPassword, false);
    ok('真伺服器房間密碼：建立/大廳標示/加入驗證/限流/觀戰與 rejoin 免密碼');
  } finally {
    for (const cl of clients) { try { cl.ws.close(); } catch { /* ignore */ } }
    server.kill();
  }
}

console.log(`\n${passed} passed`);
