// 改進批次9（B 組）測試：段位雲端備份、好友房間邀請連結、
// 卡片收藏/愛用標記、對局數據分析（牌組/對手顏色/先後攻勝率）。
import { spawn } from 'node:child_process';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import WebSocket from 'ws';

import {
  loadRank, loadRankSync, replaceRank, applyRankResult,
  sanitizeRankSync, mergeRankSync,
} from '../../shared/engine/rank.js';
import {
  sanitizeProfile, mergeProfiles, emptyProfile,
  sanitizeFavoriteCards, favoriteCardIds,
} from '../../shared/engine/profileSync.js';
import { dominantDeckColor, deckKindOf } from '../../shared/engine/deckSync.js';
import {
  loadFavoriteCards, loadFavoriteCardIdSet, toggleFavoriteCard, isFavoriteCard,
  exportProfilePayload, mergeRemoteProfile,
} from '../../client/js/profile.js';
import {
  normalizeRoomCode, buildRoomInviteUrl, parseRoomInvite,
} from '../../client/js/netClient.js';
import {
  buildMatchRecord, computeMatchStats,
} from '../../client/js/matchRecords.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const read = (rel) => readFileSync(join(root, rel), 'utf-8');
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

function fakeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}
const NOW = Date.now();

// 1. 段位同步清理與合併：較新整包勝、平手取較高分、空裝置不洗掉雲端
{
  assert.deepEqual(sanitizeRankSync(null), { rating: 0, wins: 0, losses: 0, appliedIds: [], updatedAt: 0 });
  const cleaned = sanitizeRankSync({
    rating: 123.9, wins: -1, losses: 3.7, appliedIds: ['a', 'a', 42, 'x'.repeat(65)], updatedAt: NOW + 99999999,
  }, { now: NOW });
  assert.equal(cleaned.rating, 123);
  assert.equal(cleaned.wins, 0);
  assert.equal(cleaned.losses, 3);
  assert.deepEqual(cleaned.appliedIds, ['a'], 'appliedIds 去重/型別/長度清理');
  assert.equal(cleaned.updatedAt, NOW + 5 * 60 * 1000, '未來時間夾到 now+5 分鐘');

  const cloud = { rating: 500, wins: 24, losses: 4, appliedIds: ['m1'], updatedAt: NOW - 10000 };
  // 空裝置（0 分、時間 0）下載還原：雲端勝
  assert.equal(mergeRankSync(null, cloud, { now: NOW }).rank.rating, 500);
  assert.equal(mergeRankSync(null, cloud, { now: NOW }).source, 'remote');
  // 較新的敗場扣分（485）勝過較舊的 500：不會只升不降
  const afterLoss = { rating: 485, wins: 24, losses: 5, appliedIds: ['m2', 'm1'], updatedAt: NOW - 1000 };
  const merged = mergeRankSync(cloud, afterLoss, { now: NOW });
  assert.equal(merged.rank.rating, 485, '較新整包勝（扣分同步）');
  assert.equal(merged.source, 'remote');
  // 較舊的高分不能覆蓋較新資料
  assert.equal(mergeRankSync(afterLoss, cloud, { now: NOW }).rank.rating, 485);
  // 舊資料雙方無時間：取較高分（首次備份）
  assert.equal(mergeRankSync({ rating: 0 }, { rating: 300 }).rank.rating, 300);
  assert.equal(mergeRankSync({ rating: 300 }, { rating: 0 }).rank.rating, 300);
  ok('段位合併：較新整包勝/平手較高分/空裝置不洗掉/清理防呆');
}

// 2. 段位結算寫 updatedAt、整包寫回還原
{
  const storage = fakeStorage();
  const out = applyRankResult({ matchId: 'rank-m1', result: 'win' }, storage);
  assert.equal(out.after, 25);
  assert.ok(loadRankSync(storage).updatedAt > 0, '結算寫入 updatedAt 供合併判定');
  assert.deepEqual(loadRank(storage), { rating: 25, wins: 1, losses: 0, appliedIds: ['rank-m1'] },
    'loadRank 形狀不變（既有 UI 相容）');
  replaceRank({ rating: 650, wins: 30, losses: 8, appliedIds: ['x'], updatedAt: NOW - 5000 }, storage);
  assert.equal(loadRank(storage).rating, 650, '雲端還原整包寫回');
  assert.equal(loadRankSync(storage).updatedAt, NOW - 5000);
  ok('段位結算 updatedAt/還原寫回/loadRank 相容');
}

// 3. profile：段位＋收藏合併、取消收藏墓碑傳播、壞資料清理
{
  const local = sanitizeProfile({
    rank: { rating: 200, wins: 10, losses: 2, appliedIds: [], updatedAt: NOW - 20000 },
    favoriteCards: {
      'BS01-001': { starred: true, updatedAt: NOW - 20000 },
      'BS01-002': { starred: true, updatedAt: NOW - 20000 },
    },
  }, { now: NOW });
  const remote = sanitizeProfile({
    rank: { rating: 185, wins: 10, losses: 3, appliedIds: [], updatedAt: NOW - 10000 },
    favoriteCards: {
      'BS01-002': { starred: false, updatedAt: NOW - 10000 }, // 取消收藏（較新墓碑）
      'BS01-003': { starred: true, updatedAt: NOW - 10000 },
      'bad id!': { starred: true, updatedAt: NOW },
      'BS01-004': { starred: 'yes', updatedAt: NOW },
    },
  }, { now: NOW });
  const { profile, stats } = mergeProfiles(local, remote, { now: NOW });
  assert.equal(profile.rank.rating, 185, '段位較新整包勝');
  assert.equal(stats.rankFrom, 'remote');
  assert.equal(stats.rankRating, 185);
  assert.deepEqual(favoriteCardIds(profile.favoriteCards).sort(), ['BS01-001', 'BS01-003'],
    '收藏聯集＋取消墓碑傳播＋壞資料丟棄');
  assert.equal(stats.favoritesTotal, 2);
  assert.equal(stats.favoritesAdded, 1, '只計新加入的收藏');
  // 舊版 profile（沒有 rank/favoriteCards）視為空，不洗掉現有
  const legacy = mergeProfiles(profile, { nickname: '', matchRecords: [], dailyRecords: {} }, { now: NOW });
  assert.equal(legacy.profile.rank.rating, 185);
  assert.equal(legacy.stats.favoritesTotal, 2);
  assert.deepEqual(emptyProfile().favoriteCards, {});
  assert.equal(emptyProfile().rank.rating, 0);
  // 陣列形狀收藏相容
  assert.deepEqual(favoriteCardIds(sanitizeFavoriteCards(['A-1', 'A-2', 'bad id'])), ['A-1', 'A-2']);
  ok('profile 段位/收藏合併、墓碑傳播、舊版相容、stats');
}

// 4. client profile：收藏標星/取消、本機匯出與雲端合併寫回（段位＋收藏）
{
  const storage = fakeStorage();
  assert.equal(toggleFavoriteCard('BS01-001', storage, NOW - 30000), true);
  assert.equal(isFavoriteCard('BS01-001', storage), true);
  toggleFavoriteCard('BS01-002', storage, NOW - 30000);
  assert.equal(toggleFavoriteCard('BS01-002', storage, NOW - 20000), false, '再次點按取消');
  assert.deepEqual([...loadFavoriteCardIdSet(storage)], ['BS01-001']);
  assert.equal(loadFavoriteCards(storage)['BS01-002'].starred, false, '取消保留墓碑');

  applyRankResult({ matchId: 'local-rank', result: 'win' }, storage);
  const payload = exportProfilePayload(storage);
  assert.equal(payload.rank.rating, 25, '匯出含段位');
  assert.equal(payload.favoriteCards['BS01-001'].starred, true, '匯出含收藏');

  // 換裝置還原：雲端段位較新、收藏多一張
  const stats = mergeRemoteProfile({
    rank: { rating: 425, wins: 20, losses: 5, appliedIds: ['cloud-m'], updatedAt: NOW + 60000 },
    favoriteCards: { 'BS01-009': { starred: true, updatedAt: NOW } },
    matchRecords: [], dailyRecords: {},
  }, storage);
  assert.equal(stats.rankRating, 425);
  assert.equal(loadRank(storage).rating, 425, '段位還原寫回本機');
  assert.ok(loadFavoriteCardIdSet(storage).has('BS01-009'), '收藏還原寫回');
  assert.ok(loadFavoriteCardIdSet(storage).has('BS01-001'), '本機收藏保留（聯集）');
  ok('client 收藏標星/墓碑、段位+收藏匯出與還原寫回');
}

// 5. 好友邀請連結純函式
{
  assert.equal(normalizeRoomCode(' ab12cd '), 'AB12CD');
  assert.equal(normalizeRoomCode('abc'), null, '太短不合法');
  assert.equal(normalizeRoomCode('AB-123'), null, '非英數不合法');
  assert.equal(normalizeRoomCode(null), null);
  const url = buildRoomInviteUrl('ab12cd', 'https://example.com/client/index.html?room=OLD99#frag');
  assert.equal(url, 'https://example.com/client/index.html?room=AB12CD', '覆寫舊 room、清 hash');
  assert.equal(buildRoomInviteUrl('!!', 'https://example.com/'), null);
  assert.equal(parseRoomInvite(url), 'AB12CD');
  assert.equal(parseRoomInvite('?room=xyz789'), 'XYZ789');
  assert.equal(parseRoomInvite('https://example.com/client/index.html'), null);
  assert.equal(parseRoomInvite('?room=bad-code!'), null);
  assert.equal(parseRoomInvite(''), null);
  ok('邀請連結產生/解析/房號正規化');
}

// 6. 對局分析欄位與統計：主色判定、舊紀錄未知、先後攻/對手顏色/牌組來源
{
  const cards = {
    R1: { colors: ['red'] }, R2: { colors: ['red', 'purple'] },
    B1: { colors: ['blue'] }, N1: { colors: [] },
  };
  const getCard = (id) => cards[id] || null;
  assert.equal(dominantDeckColor({ main: [{ id: 'R1', qty: 3 }, { id: 'B1', qty: 2 }] }, getCard), 'red');
  assert.equal(dominantDeckColor({ main: [{ id: 'R2', qty: 2 }, { id: 'B1', qty: 3 }] }, getCard), 'blue',
    '多色卡每色各計、數量加權');
  assert.equal(dominantDeckColor({ main: [{ id: 'N1', qty: 3 }] }, getCard), null, '無色回 null');
  assert.equal(dominantDeckColor(null, getCard), null);
  assert.equal(deckKindOf({ group: 'standard' }), 'starter');
  assert.equal(deckKindOf({ name: '自組' }), 'own');
  assert.equal(deckKindOf(null), null);

  const rec = (id, extra) => buildMatchRecord({
    id, mode: 'online', winnerIndex: 0, myIndex: 0,
    deckNames: ['我的紅預組', '對手藍組'], deckIds: ['STD-RED', 'deck_9'],
    deckColors: ['red', 'blue'], deckKinds: ['starter', 'own'],
    firstPlayerIndex: 0, ...extra,
  });
  const r1 = rec('a1');
  assert.equal(r1.myColor, 'red');
  assert.equal(r1.opponentColor, 'blue');
  assert.equal(r1.myDeckKind, 'starter');
  assert.equal(r1.wentFirst, true);
  const r2 = rec('a2', { winnerIndex: 1, firstPlayerIndex: 1 }); // 後攻敗
  assert.equal(r2.wentFirst, false);
  assert.equal(r2.result, 'loss');
  const old = buildMatchRecord({ // 舊紀錄：沒有分析欄位
    id: 'old1', mode: 'pve', winnerIndex: 0, myIndex: 0, deckNames: ['舊牌組', 'AI'],
  });
  assert.equal(old.opponentColor, null);
  assert.equal(old.wentFirst, null);

  const s = computeMatchStats([r1, r2, old]);
  assert.deepEqual(s.byOpponentColor.map((b) => [b.color, b.games, b.wins, b.losses]),
    [['blue', 2, 1, 1]], '依對手顏色（主色）統計');
  assert.equal(s.byOpponentColor[0].label, '藍');
  assert.equal(s.unknownOpponentColorGames, 1, '舊紀錄歸未知不污染勝率');
  assert.deepEqual([s.byFirstSecond.first.games, s.byFirstSecond.first.wins], [1, 1]);
  assert.deepEqual([s.byFirstSecond.second.games, s.byFirstSecond.second.losses], [1, 1]);
  assert.equal(s.unknownFirstSecondGames, 1);
  const deckBucket = s.byDeck.find((b) => b.id === 'STD-RED');
  assert.equal(deckBucket.kind, 'starter', '牌組統計標示預組來源');
  assert.equal(deckBucket.games, 2);
  // profileSync 白名單保留分析欄位且推導一致
  const synced = sanitizeProfile({ matchRecords: [{ ...r1, opponentColor: 'purple', wentFirst: false }] });
  assert.equal(synced.matchRecords[0].opponentColor, 'blue', '推導欄位不信任上傳值');
  assert.equal(synced.matchRecords[0].wentFirst, true);
  assert.equal(synced.matchRecords[0].myDeckId, 'STD-RED');
  ok('分析欄位/主色判定/對手顏色/先後攻/舊紀錄相容/profile 白名單');
}

// 7. UI 接線（原始碼檢查）：邀請流程、收藏篩選、圖表、文案不再說段位不上雲
{
  const playUI = read('client/js/playUI.js');
  assert.match(playUI, /parseRoomInvite\(/, 'playUI 解析邀請參數');
  assert.match(playUI, /pendingInviteCode/, '邀請房號預填');
  assert.match(playUI, /invite-join/, '邀請加入按鈕（使用者確認才加入）');
  assert.match(playUI, /copyInviteLink/, '複製邀請連結');
  assert.match(playUI, /data-tab="play"/, '邀請進站切到對戰分頁');
  assert.match(playUI, /deckMeta/, '線上紀錄用伺服器 deckMeta');
  assert.ok(!playUI.includes('不隨同步碼備份'), 'playUI 段位文案已更新');

  const cardsUI = read('client/js/cardsUI.js');
  assert.match(cardsUI, /card-favorite-filter/, '只看收藏篩選');
  assert.match(cardsUI, /toggleFavoriteCard/, '卡片標星');
  assert.match(cardsUI, /card-favorite-btn/, '星號按鈕');

  const statsUI = read('client/js/statsUI.js');
  assert.match(statsUI, /analysisSectionHtml/, '戰績頁分析圖表');
  assert.match(statsUI, /byOpponentColor/, '對手顏色圖表');
  assert.match(statsUI, /byFirstSecond/, '先後攻圖表');
  assert.match(statsUI, /winRateBarRow/, 'CSS 橫條圖表（不引外部庫）');
  assert.ok(!statsUI.includes('段位分不上雲端'), '清除文案已更新');
  assert.ok(!statsUI.includes('不隨同步碼備份'), '段位文案已更新');

  const server = read('server/src/index.js');
  assert.match(server, /deckMeta\(\)/, '伺服器結束時附 deckMeta');
  assert.match(server, /winner !== null\) meta\.deckMeta/, '只在對局結束送（不偷看對手牌組）');
  ok('UI/伺服器接線與文案');
}

// 8. 真伺服器：帳號同步段位+收藏往返、房間結束 deckMeta
const starters = JSON.parse(read('shared/data/starters.json')).starters;
const stdRed = starters.find((s) => s.id === 'STD-RED');
const stdBlue = starters.find((s) => s.id === 'STD-BLUE');
const PORT = 18791;
const syncDir = mkdtempSync(join(tmpdir(), 'bs9-sync-'));
const server = spawn(process.execPath, [join(__dirname, '../src/index.js')], {
  env: { ...process.env, PORT: String(PORT), DECK_SYNC_FILE: join(syncDir, 'sync.json') },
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
    if (waiter) { waiters.splice(waiters.indexOf(waiter), 1); waiter.resolve(msg); }
    else queue.push(msg);
  });
  return {
    ws, queue,
    ready: new Promise((resolve) => ws.on('open', resolve)),
    send: (obj) => ws.send(JSON.stringify(obj)),
    next: (type, timeoutMs = 5000) => {
      const found = queue.findIndex((m) => m.type === type);
      if (found !== -1) return Promise.resolve(queue.splice(found, 1)[0]);
      return new Promise((resolve, reject) => {
        waiters.push({ type, resolve });
        setTimeout(() => reject(new Error(`timeout waiting ${type}`)), timeoutMs);
      });
    },
  };
}
try {
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok) break; } catch { await wait(200); }
  }
  const code = 'BS9-TEST-SYNC-CODE-01';
  const up = client(); await up.ready;
  up.send({
    type: 'account_sync_upload', reqId: 'r1', code,
    payload: {
      collection: { decks: [], tombstones: [] },
      profile: {
        nickname: '批次9', nicknameUpdatedAt: NOW,
        matchRecords: [{
          id: 'srv1', finishedAt: new Date(NOW).toISOString(), mode: 'online',
          winnerIndex: 0, myIndex: 0, deckNames: ['紅預組', '藍預組'],
          deckIds: ['STD-RED', 'STD-BLUE'], deckColors: ['red', 'blue'],
          deckKinds: ['starter', 'starter'], firstPlayerIndex: 0,
          turns: 7, endReason: 'game-end',
        }],
        dailyRecords: {},
        rank: { rating: 425, wins: 20, losses: 5, appliedIds: ['srv-m'], updatedAt: NOW - 10000 },
        favoriteCards: { '26RBS01-001': { starred: true, updatedAt: NOW - 10000 } },
      },
    },
  });
  const upResult = await up.next('account_sync_result');
  assert.equal(upResult.profile.rank.rating, 425, '伺服器保存段位');
  assert.equal(upResult.profile.favoriteCards['26RBS01-001'].starred, true, '伺服器保存收藏');
  assert.equal(upResult.profile.matchRecords[0].opponentColor, 'blue', '分析欄位隨同步保存');
  assert.equal(upResult.stats.profile.rankRating, 425);

  // 較舊的段位上傳不能覆蓋雲端較新段位；較新的扣分可以
  up.send({
    type: 'account_sync_upload', reqId: 'r2', code,
    payload: {
      collection: { decks: [], tombstones: [] },
      profile: { rank: { rating: 999, wins: 99, losses: 0, appliedIds: [], updatedAt: NOW - 99999 } },
    },
  });
  assert.equal((await up.next('account_sync_result')).profile.rank.rating, 425, '舊段位不覆蓋雲端');
  up.send({
    type: 'account_sync_upload', reqId: 'r3', code,
    payload: {
      collection: { decks: [], tombstones: [] },
      profile: { rank: { rating: 410, wins: 20, losses: 6, appliedIds: [], updatedAt: NOW } },
    },
  });
  assert.equal((await up.next('account_sync_result')).profile.rank.rating, 410, '較新扣分同步');

  const down = client(); await down.ready;
  down.send({ type: 'account_sync_download', reqId: 'r4', code });
  const downResult = await down.next('account_sync_result');
  assert.equal(downResult.profile.rank.rating, 410, '換裝置下載還原段位');
  assert.deepEqual(favoriteCardIds(downResult.profile.favoriteCards), ['26RBS01-001']);
  ok('真伺服器帳號同步：段位/收藏/分析欄位往返與合併規則');
  up.ws.close(); down.ws.close();

  // 房間：開局 state 不帶 deckMeta，投降結束後才帶雙方牌組資訊
  const host = client(); await host.ready;
  host.send({ type: 'create_room', deck: stdRed, nickname: '房主' });
  const created = await host.next('room_created');
  assert.ok(normalizeRoomCode(created.code), '房號可產生邀請連結');
  assert.ok(buildRoomInviteUrl(created.code, 'https://example.com/client/index.html')
    .includes(`?room=${created.code}`));
  const guest = client(); await guest.ready;
  guest.send({ type: 'join_room', code: created.code, deck: stdBlue, nickname: '朋友' });
  await guest.next('joined');
  const startState = await host.next('state');
  assert.equal(startState.deckMeta, undefined, '開局不送對手牌組資訊');
  await guest.next('state');
  host.send({ type: 'action', name: 'surrender', payload: {} });
  const endState = await guest.next('state');
  assert.equal(endState.state.winner, 1);
  assert.deepEqual(endState.deckMeta.deckIds, ['STD-RED', 'STD-BLUE']);
  assert.deepEqual(endState.deckMeta.deckColors, ['red', 'blue'], '伺服器主色判定');
  assert.deepEqual(endState.deckMeta.deckKinds, ['starter', 'starter']);
  assert.equal(endState.deckMeta.firstPlayerIndex, 0);
  ok('真伺服器房間：邀請房號、結束才送 deckMeta（主色/來源/先攻）');
  host.ws.close(); guest.ws.close();
} finally {
  server.kill();
}

console.log(`\n全部 ${passed} 項改進批次9 UI 測試通過`);
