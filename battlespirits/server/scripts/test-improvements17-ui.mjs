// 改進批次17 功能測試：
// 1. 好友列表雲端同步（profile 聯集/墓碑）＋好友對戰戰績彙總
// 2. 每週任務推導/獎勵軌/跨週結算歷史/裝備
// 3. 牌組拖放排序邏輯/費用曲線/自訂禁用與賽制合法性檢查
// 4. 觀戰彈幕/表情與對局表情包（shared 驗證/限頻＋真伺服器廣播）
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';

import {
  buildFriendCode, addFriend, removeFriend, loadFriends,
  exportFriendsSyncPayload, replaceFriendsFromSync,
  computeFriendBattleStats, friendBattleStatsText,
} from '../../client/js/friends.js';
import {
  sanitizeProfile, mergeProfiles, sanitizeFriendsSync, mergeFriendsSync,
} from '../../shared/engine/profileSync.js';
import { exportProfilePayload, mergeRemoteProfile } from '../../client/js/profile.js';
import { buildMatchRecord } from '../../client/js/matchRecords.js';
import {
  weekKeyOf, weekRange, isWeekKey, computeWeeklyProgress, rolloverWeeklyPass,
  equipWeeklyReward, weeklyBestPoints, loadWeeklyState, WEEKLY_MAX_POINTS,
} from '../../client/js/weeklyPass.js';
import {
  moveDeckEntry, moveDeckEntryById, computeCostCurve,
  parseCustomBanlist, formatCustomBanlist, checkDeckLegality,
  loadCustomBanlist, saveCustomBanlist,
} from '../../client/js/deckEditorPlus.js';
import {
  EMOTES, SPECTATOR_EMOTES, emoteLabel, spectatorEmoteLabel,
  sanitizeDanmakuText, danmakuRateAllowed, DANMAKU_MAX_LENGTH,
} from '../../shared/engine/chat.js';
import {
  danmakuLaneFor, danmakuDurationMs, createDanmakuRateLimiter, emoteButtonsHtml,
} from '../../client/js/emote.js';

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
const localIso = (y, m, d, h = 12) => new Date(y, m - 1, d, h).toISOString();

// ---------- 1a. 好友同步合併：聯集/較新勝/墓碑刪除/重新加 ----------
{
  const now = Date.now();
  const a = { list: [
    { id: 'ABC234', nickname: '小明', note: '同學', addedAt: now - 3000, updatedAt: now - 3000 },
    { id: 'XYZ789', nickname: '阿哲', note: '', addedAt: now - 2000, updatedAt: now - 2000 },
  ], tombstones: [] };
  const b = { list: [
    { id: 'ABC234', nickname: '明哥', note: '死黨', addedAt: now - 3000, updatedAt: now - 1000 },
    { id: 'DEF456', nickname: '小華', note: '', addedAt: now - 500, updatedAt: now - 500 },
  ], tombstones: [{ id: 'XYZ789', deletedAt: now - 100 }] };
  const { friends, added, removed } = mergeFriendsSync(a, b, { now });
  assert.deepEqual(friends.list.map((f) => f.id), ['ABC234', 'DEF456'], '聯集且墓碑刪掉阿哲');
  assert.equal(friends.list[0].nickname, '明哥', '同 ID 較新者勝');
  assert.equal(friends.list[0].note, '死黨');
  assert.equal(added, 1);
  assert.equal(removed, 1);
  // 反向合併結果一致（交換律，墓碑不因方向復活）
  const back = mergeFriendsSync(b, a, { now });
  assert.deepEqual(back.friends.list.map((f) => f.id), ['ABC234', 'DEF456']);
  // 刪除後重新加（updatedAt 較新）勝過墓碑
  const readded = mergeFriendsSync(friends, {
    list: [{ id: 'XYZ789', nickname: '阿哲', note: '', addedAt: now, updatedAt: now }],
    tombstones: [],
  }, { now });
  assert.ok(readded.friends.list.some((f) => f.id === 'XYZ789'), '重新加好友勝過墓碑');
  assert.ok(!readded.friends.tombstones.some((t) => t.id === 'XYZ789'), '舊墓碑被丟棄');
  // 壞資料清理：壞 ID 丟棄、暱稱清理
  const cleaned = sanitizeFriendsSync({
    list: [{ id: 'bad!', nickname: 'x' }, { id: 'ABC234', nickname: '<小明>', note: 'a'.repeat(60) }],
    tombstones: [{ id: 'XYZ789', deletedAt: now - 200 * 24 * 3600 * 1000 }],
  }, { now });
  assert.equal(cleaned.list.length, 1);
  assert.equal(cleaned.list[0].nickname, '小明');
  assert.equal(cleaned.list[0].note.length, 40);
  assert.equal(cleaned.tombstones.length, 0, '超過 180 天墓碑修剪');
  ok('好友同步合併：聯集/較新勝/墓碑刪除與重新加/壞資料清理');
}

// ---------- 1b. 好友進 profile 同步碼：上傳組裝→雲端合併→另一裝置還原 ----------
{
  const now = Date.now();
  const deviceA = fakeStorage();
  addFriend(buildFriendCode('小明', 'ABC234'), { note: '同學', storage: deviceA, now: now - 2000 });
  addFriend(buildFriendCode('阿哲', 'XYZ789'), { storage: deviceA, now: now - 1000 });
  const payloadA = exportProfilePayload(deviceA);
  assert.equal(payloadA.friends.list.length, 2, '好友進同步 profile');
  // 裝置 B 已有另一位好友＋刪掉阿哲的墓碑
  const deviceB = fakeStorage();
  addFriend(buildFriendCode('小華', 'DEF456'), { storage: deviceB, now: now - 500 });
  addFriend(buildFriendCode('阿哲', 'XYZ789'), { storage: deviceB, now: now - 400 });
  removeFriend('XYZ789', deviceB, now - 100);
  assert.equal(exportFriendsSyncPayload(deviceB).tombstones.length, 1, '刪除寫墓碑');
  // server 端合併（mergeProfiles 即 server 用的同一套）
  const cloud = mergeProfiles(sanitizeProfile(payloadA), exportProfilePayload(deviceB)).profile;
  assert.deepEqual(cloud.friends.list.map((f) => f.id).sort(), ['ABC234', 'DEF456']);
  // 裝置 A 下載合併回來：小華加入、阿哲被墓碑刪除
  const stats = mergeRemoteProfile(cloud, deviceA);
  assert.deepEqual(loadFriends(deviceA).map((f) => f.id).sort(), ['ABC234', 'DEF456']);
  assert.equal(stats.friendsTotal, 2);
  assert.ok(loadFriends(deviceA)[0].code.startsWith('BSF1.'), '寫回後好友碼重組');
  // 舊 profile（無 friends 欄位）不洗掉雲端好友
  const legacy = mergeProfiles(cloud, sanitizeProfile({ nickname: '', matchRecords: [], dailyRecords: {} })).profile;
  assert.equal(legacy.friends.list.length, 2);
  ok('好友雲端同步：profile 組裝/合併/還原/舊版相容');
}

// ---------- 1c. 好友對戰戰績：依 ID 優先、暱稱 fallback、舊紀錄不計 ----------
{
  const friends = [
    { id: 'ABC234', nickname: '小明' },
    { id: 'XYZ789', nickname: '阿哲' },
  ];
  const records = [
    { result: 'win', mode: 'online', opponentFriendId: 'ABC234', opponentNickname: '明哥', finishedAt: '2026-12-20T10:00:00Z' },
    { result: 'loss', mode: 'online', opponentFriendId: 'ABC234', opponentNickname: '小明', finishedAt: '2026-12-21T10:00:00Z' },
    { result: 'win', mode: 'online', opponentFriendId: null, opponentNickname: '阿哲', finishedAt: '2026-12-21T11:00:00Z' },
    { result: 'win', mode: 'online', opponentNickname: '路人', finishedAt: '2026-12-21T12:00:00Z' },
    { result: 'win', mode: 'pve', finishedAt: '2026-12-21T13:00:00Z' }, // 舊紀錄無對手欄位
    { result: null, mode: 'hotseat', opponentFriendId: 'ABC234' },
  ];
  const stats = computeFriendBattleStats(records, friends);
  assert.deepEqual(
    (({ games, wins, losses }) => ({ games, wins, losses }))(stats.get('ABC234')),
    { games: 2, wins: 1, losses: 1 },
  );
  assert.equal(stats.get('ABC234').winRate, 0.5);
  assert.equal(stats.get('XYZ789').wins, 1, '無 ID 時暱稱相同才計');
  assert.match(friendBattleStatsText(stats.get('ABC234')), /1 勝 1 敗/);
  assert.match(friendBattleStatsText(null), /尚無/);
  // matchRecords 寫入對手欄位（線上才存、ID 驗格式）＋ profile 同步保留
  const rec = buildMatchRecord({
    mode: 'online', winnerIndex: 0, myIndex: 0,
    opponentNickname: '小明', opponentFriendId: 'ABC234',
  });
  assert.equal(rec.opponentFriendId, 'ABC234');
  assert.equal(buildMatchRecord({ mode: 'pve', winnerIndex: 0, opponentFriendId: 'ABC234' }).opponentFriendId, null);
  assert.equal(buildMatchRecord({ mode: 'online', winnerIndex: 0, opponentFriendId: 'bad' }).opponentFriendId, null);
  const synced = sanitizeProfile({ matchRecords: [rec] });
  assert.equal(synced.matchRecords[0].opponentFriendId, 'ABC234', '對手 ID 隨戰績同步保留');
  assert.equal(synced.matchRecords[0].opponentNickname, '小明');
  ok('好友對戰戰績彙總與紀錄欄位');
}

// ---------- 2a. 每週任務推導 ----------
{
  // 2026-12-21 是週一（12-23 週三）
  assert.equal(weekKeyOf(new Date(2026, 11, 23)), '2026-12-21');
  assert.equal(weekKeyOf(new Date(2026, 11, 27)), '2026-12-21', '週日屬同一週');
  assert.equal(weekKeyOf(new Date(2026, 11, 28)), '2026-12-28');
  assert.ok(isWeekKey('2026-12-21'));
  assert.ok(!isWeekKey('2026-12-22'), '非週一不是 weekKey');
  assert.deepEqual(weekRange('2026-12-21'), { startKey: '2026-12-21', endKey: '2026-12-27' });

  const records = [
    { result: 'win', mode: 'online', myDeckId: 'd1', opponentFriendId: 'ABC234', finishedAt: localIso(2026, 12, 21) },
    { result: 'win', mode: 'online', myDeckId: 'd2', finishedAt: localIso(2026, 12, 22) },
    { result: 'win', mode: 'pve', myDeckId: 'd3', finishedAt: localIso(2026, 12, 23) },
    { result: 'loss', mode: 'pve', myDeckId: 'd1', finishedAt: localIso(2026, 12, 23, 13) },
    { result: 'loss', mode: 'pve', myDeckId: 'd1', finishedAt: localIso(2026, 12, 24) },
    { result: 'win', mode: 'online', myDeckId: 'd9', finishedAt: localIso(2026, 12, 14) }, // 上週不計
    { result: null, mode: 'hotseat', finishedAt: localIso(2026, 12, 23, 14) }, // 本機雙人不計
  ];
  const dailyRecords = {
    '2026-12-21': { result: 'win' }, '2026-12-22': { result: 'loss' },
    '2026-12-23': { result: 'win' }, '2026-12-14': { result: 'win' },
  };
  const storyProgress = { cleared: { 'story-1': { clearedAt: localIso(2026, 12, 22) }, 'story-2': { clearedAt: localIso(2026, 12, 1) } } };
  const progress = computeWeeklyProgress({ records, dailyRecords, storyProgress }, '2026-12-21');
  assert.equal(progress.metrics.games, 5);
  assert.equal(progress.metrics.wins, 3);
  assert.equal(progress.metrics.onlineGames, 2);
  assert.equal(progress.metrics.dailyDays, 3);
  assert.equal(progress.metrics.distinctDecks, 3);
  assert.equal(progress.metrics.friendGames, 1);
  assert.equal(progress.metrics.storyClears, 1);
  assert.equal(progress.points, WEEKLY_MAX_POINTS, '全任務完成 100 分');
  assert.ok(progress.rewards.every((r) => r.unlocked));
  assert.equal(progress.nextReward, null);
  const empty = computeWeeklyProgress({}, '2026-12-21');
  assert.equal(empty.points, 0);
  assert.equal(empty.nextReward.points, 20);
  ok('每週任務推導：週界/戰績/每日/牌組/好友/故事');
}

// ---------- 2b. 跨週結算歷史保留＋裝備＋同步 ----------
{
  const storage = fakeStorage();
  const input = {
    records: [
      { result: 'win', mode: 'online', myDeckId: 'd1', finishedAt: localIso(2026, 12, 21) },
      { result: 'win', mode: 'online', myDeckId: 'd1', finishedAt: localIso(2026, 12, 22) },
      { result: 'loss', mode: 'pve', myDeckId: 'd1', finishedAt: localIso(2026, 12, 23) },
      { result: 'loss', mode: 'pve', myDeckId: 'd1', finishedAt: localIso(2026, 12, 24) },
      { result: 'loss', mode: 'pve', myDeckId: 'd1', finishedAt: localIso(2026, 12, 25) },
    ],
    dailyRecords: {},
    storyProgress: null,
  };
  // 本週開啟：只記 currentWeekKey，不結算
  let { state, settled } = rolloverWeeklyPass(input, storage, new Date(2026, 11, 23));
  assert.equal(state.currentWeekKey, '2026-12-21');
  assert.equal(settled.length, 0);
  // 下週開啟：上週結算進歷史（5 場+連線2場=35 分），新週進度歸零推導
  ({ state, settled } = rolloverWeeklyPass(input, storage, new Date(2026, 11, 29)));
  assert.equal(state.currentWeekKey, '2026-12-28');
  assert.equal(settled.length, 1);
  assert.equal(state.history[0].weekKey, '2026-12-21');
  assert.equal(state.history[0].points, 35);
  assert.equal(computeWeeklyProgress(input, '2026-12-28').points, 0, '跨週重置');
  // 冪等：再開一次不重複結算
  ({ settled } = rolloverWeeklyPass(input, storage, new Date(2026, 11, 30)));
  assert.equal(settled.length, 0);
  assert.equal(loadWeeklyState(storage).history.length, 1);
  // 裝備：35 分可裝青銅（20），不可裝白銀（40）
  const best = weeklyBestPoints(loadWeeklyState(storage), 0);
  assert.equal(best, 35);
  assert.equal(equipWeeklyReward('silver', { storage, bestPoints: best }).ok, false);
  assert.equal(equipWeeklyReward('bronze', { storage, bestPoints: best }).ok, true);
  assert.equal(loadWeeklyState(storage).equipped.title, '週常新秀');
  // 歷史/裝備隨 profile 同步到另一裝置
  const payload = exportProfilePayload(storage);
  assert.equal(payload.weeklyPass.history.length, 1);
  const other = fakeStorage();
  mergeRemoteProfile(payload, other);
  assert.equal(loadWeeklyState(other).history[0].points, 35);
  assert.equal(loadWeeklyState(other).equipped.frameId, 'bronze');
  ok('每週跨週結算/歷史保留/裝備門檻/同步還原');
}

// ---------- 3. 牌組排序/曲線/禁用檢查 ----------
{
  const main = [{ id: 'A', qty: 3 }, { id: 'B', qty: 2 }, { id: 'C', qty: 1 }, { id: 'D', qty: 3 }];
  assert.deepEqual(moveDeckEntry(main, 0, 2).map((e) => e.id), ['B', 'C', 'A', 'D']);
  assert.deepEqual(moveDeckEntry(main, 3, 0).map((e) => e.id), ['D', 'A', 'B', 'C']);
  assert.deepEqual(moveDeckEntry(main, 1, 1).map((e) => e.id), ['A', 'B', 'C', 'D']);
  assert.deepEqual(moveDeckEntry(main, 9, 0).map((e) => e.id), ['A', 'B', 'C', 'D'], '壞索引不動');
  assert.deepEqual(main.map((e) => e.id), ['A', 'B', 'C', 'D'], '不修改輸入');
  assert.deepEqual(moveDeckEntryById(main, 'B', -1).map((e) => e.id), ['B', 'A', 'C', 'D']);
  assert.deepEqual(moveDeckEntryById(main, 'D', 1).map((e) => e.id), ['A', 'B', 'C', 'D'], '底端下移不動');

  const cards = { A: { cost: 1 }, B: { cost: 3 }, C: { cost: 8 }, D: { cost: 6 } };
  const curve = computeCostCurve({ main: [...main, { id: 'ZZZ', qty: 2 }] }, (id) => cards[id] || null);
  assert.equal(curve.counts['1'], 3);
  assert.equal(curve.counts['3'], 2);
  assert.equal(curve.counts['8+'], 1);
  assert.equal(curve.total, 9);
  assert.equal(curve.unknown, 2, '查不到的卡不進曲線');
  assert.equal(curve.lowCost, 5);
  assert.equal(curve.highCost, 4);
  assert.ok(Math.abs(curve.avgCost - (3 + 6 + 8 + 18) / 9) < 1e-9);

  const parsed = parseCustomBanlist('# 朋友約定\nBS01-001 0\nBS02-010:1\nBS03-005\n壞 行 格式\nBS04-001 3');
  assert.deepEqual(parsed.entries, [
    { cardId: 'BS01-001', limit: 0 },
    { cardId: 'BS02-010', limit: 1 },
    { cardId: 'BS03-005', limit: 0 },
  ]);
  assert.equal(parsed.errors.length, 2);
  assert.equal(formatCustomBanlist(parsed.entries), 'BS01-001 0\nBS02-010 1\nBS03-005 0');
  const storage = fakeStorage();
  saveCustomBanlist(parsed.entries, storage);
  assert.deepEqual(loadCustomBanlist(storage), parsed.entries);

  const deck = { format: 'standard', main: [
    { id: 'BS01-001', qty: 2 }, // 自訂禁用
    { id: 'BS02-010', qty: 3 }, // 自訂限1＋賽制不合法
    { id: 'BS05-001', qty: 4 }, // 同名超上限
    { id: 'BS06-001', qty: 3 },
    { id: 'UNKNOWN-1', qty: 1 },
  ] };
  const check = checkDeckLegality(deck, {
    getCard: (id) => (id === 'UNKNOWN-1' ? null : { id }),
    isCardLegal: (id) => id !== 'BS02-010',
    maxCopiesFor: () => 3,
    customBanlist: parsed.entries,
  });
  assert.equal(check.ok, false);
  assert.deepEqual(check.unknownIds, ['UNKNOWN-1']);
  assert.deepEqual(check.formatViolations.map((v) => v.cardId), ['BS02-010']);
  assert.deepEqual(check.copyViolations.map((v) => v.cardId), ['BS05-001']);
  assert.deepEqual(check.customViolations.map((v) => v.cardId), ['BS01-001', 'BS02-010']);
  assert.match(check.customViolations[0].reason, /非官方/);
  const clean = checkDeckLegality(
    { format: 'standard', main: [{ id: 'BS06-001', qty: 3 }] },
    { getCard: (id) => ({ id }), isCardLegal: () => true, maxCopiesFor: () => 3, customBanlist: parsed.entries },
  );
  assert.equal(clean.ok, true);
  ok('牌組排序/費用曲線/自訂禁用解析與合法性檢查');
}

// ---------- 4a. 表情/彈幕 shared 驗證與限頻（純邏輯）----------
{
  assert.ok(EMOTES.length >= 12 && EMOTES.every((e) => e.icon && e.label));
  assert.equal(emoteLabel('gg'), '打得好（GG）', '舊表情 id 相容');
  assert.equal(emoteLabel('hack'), null);
  assert.ok(SPECTATOR_EMOTES.length >= 6);
  assert.ok(spectatorEmoteLabel('spec-fire'));
  assert.equal(spectatorEmoteLabel('gg'), null, '觀戰表情與玩家表情分開白名單');
  assert.deepEqual(sanitizeDanmakuText('  精彩\n一手  '), { ok: true, text: '精彩 一手' });
  assert.equal(sanitizeDanmakuText('').ok, false);
  assert.equal(sanitizeDanmakuText('字'.repeat(DANMAKU_MAX_LENGTH + 1)).ok, false);
  const times = [];
  for (let i = 0; i < 3; i++) assert.equal(danmakuRateAllowed(times, 1000 + i), true);
  assert.equal(danmakuRateAllowed(times, 1004), false, '10 秒第 4 則擋下');
  assert.equal(danmakuRateAllowed(times, 1000 + 10_001), true, '視窗過後恢復');
  const limiter = createDanmakuRateLimiter();
  assert.ok(limiter.tryAcquire(0) && limiter.tryAcquire(1) && limiter.tryAcquire(2));
  assert.equal(limiter.tryAcquire(3), false);
  assert.equal(limiter.remaining(20_000), 3);
  assert.equal(danmakuLaneFor(5), 1);
  assert.ok(danmakuDurationMs('短') < danmakuDurationMs('長'.repeat(50)));
  assert.match(emoteButtonsHtml(SPECTATOR_EMOTES, 'data-spec-emote'), /data-spec-emote="spec-cheer"/);
  ok('表情包/觀戰表情白名單、彈幕驗證與限頻');
}

// ---------- 接線檢查：新模組入口與 UI 掛載 ----------
{
  const deckUI = read('client/js/deckUI.js');
  assert.match(deckUI, /deckEditorPlus\.js/);
  assert.match(deckUI, /dragstart/);
  assert.match(deckUI, /自訂禁用清單（house rule）/);
  assert.match(deckUI, /非官方即時禁限表/);
  const statsUI = read('client/js/statsUI.js');
  assert.match(statsUI, /weeklyPass\.js/);
  assert.match(statsUI, /weeklySectionHtml/);
  const playUI = read('client/js/playUI.js');
  assert.match(playUI, /from '.\/emote\.js'/);
  assert.match(playUI, /danmaku-input/);
  assert.match(playUI, /opponentFriendId/);
  const app = read('client/js/app.js');
  assert.match(app, /weeklyPass\.js/, 'app.js idle 跨週結算入口');
  const css = read('client/css/style.css');
  assert.match(css, /\.danmaku-layer/);
  assert.match(css, /\.weekly-pass/);
  assert.match(css, /@keyframes danmaku-fly/);
  ok('UI 接線：deckUI/statsUI/playUI/app.js/CSS');
}

// ---------- 4b. 真伺服器：觀戰彈幕/表情廣播＋防洗版＋好友 ID 傳遞 ----------
{
  const PORT = 18797;
  const server = spawn(process.execPath, [join(__dirname, '../src/index.js')], {
    env: { ...process.env, PORT: String(PORT) },
    stdio: 'ignore',
  });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    let up = false;
    for (let i = 0; i < 60 && !up; i++) {
      try {
        const res = await fetch(`http://localhost:${PORT}/healthz`);
        up = res.ok;
      } catch { await wait(250); }
    }
    assert.ok(up, '伺服器啟動');
    function client() {
      const ws = new WebSocket(`ws://localhost:${PORT}`);
      const queue = [];
      const waiters = [];
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        const i = waiters.findIndex((w) => w.pred(msg));
        if (i !== -1) waiters.splice(i, 1)[0].resolve(msg);
        else queue.push(msg);
      });
      return {
        ws,
        ready: new Promise((resolve) => ws.on('open', resolve)),
        send: (obj) => ws.send(JSON.stringify(obj)),
        waitFor(type, pred = () => true, timeoutMs = 10000) {
          const match = (m) => m.type === type && pred(m);
          const i = queue.findIndex(match);
          if (i !== -1) return Promise.resolve(queue.splice(i, 1)[0]);
          return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(`等待 ${type} 逾時`)), timeoutMs);
            waiters.push({ pred: match, resolve: (m) => { clearTimeout(timer); resolve(m); } });
          });
        },
      };
    }
    const starters = JSON.parse(read('shared/data/starters.json')).starters;
    const deck = starters.find((d) => d.group === 'standard') || starters[0];
    const host = client(); await host.ready;
    const guest = client(); await guest.ready;
    const spec = client(); await spec.ready;
    host.send({ type: 'create_room', deck, nickname: '房主', friendId: 'AAA222' });
    const created = await host.waitFor('room_created');
    assert.deepEqual(created.friendIds, ['AAA222', null]);
    guest.send({ type: 'join_room', code: created.code, deck, nickname: '挑戰者', friendId: 'BBB333' });
    const joined = await guest.waitFor('joined');
    assert.deepEqual(joined.friendIds, ['AAA222', 'BBB333'], '雙方好友 ID 互通（戰績記錄用）');
    await host.waitFor('state');
    spec.send({ type: 'spectate_room', code: created.code, nickname: '觀眾甲' });
    await spec.waitFor('spectator_joined');
    // 觀戰彈幕：玩家與觀戰者（含送出者）都收到
    spec.send({ type: 'danmaku', text: '這手漂亮！' });
    const [hostDanmaku, guestDanmaku, specDanmaku] = await Promise.all([
      host.waitFor('danmaku'), guest.waitFor('danmaku'), spec.waitFor('danmaku'),
    ]);
    assert.equal(hostDanmaku.text, '這手漂亮！');
    assert.equal(hostDanmaku.fromNickname, '觀眾甲');
    assert.equal(guestDanmaku.text, '這手漂亮！');
    assert.equal(specDanmaku.text, '這手漂亮！');
    // 觀戰表情廣播（含 icon）
    spec.send({ type: 'spectator_emote', emoteId: 'spec-fire' });
    const specEmote = await host.waitFor('spectator_emote');
    assert.equal(specEmote.label, '精彩！');
    assert.ok(specEmote.icon);
    await spec.waitFor('spectator_emote');
    // 防洗版：彈幕+表情共用視窗，10 秒第 4 則被擋
    spec.send({ type: 'danmaku', text: '第三則' });
    await host.waitFor('danmaku', (m) => m.text === '第三則');
    spec.send({ type: 'danmaku', text: '第四則洗版' });
    const rateErr = await spec.waitFor('error', (m) => /太頻繁/.test(m.message || ''));
    assert.ok(rateErr);
    // 未知觀戰表情/超長彈幕被拒（新連線避開限頻視窗干擾判定順序）
    const spec2 = client(); await spec2.ready;
    spec2.send({ type: 'spectate_room', code: created.code, nickname: '觀眾乙' });
    await spec2.waitFor('spectator_joined');
    spec2.send({ type: 'spectator_emote', emoteId: 'hack' });
    await spec2.waitFor('error', (m) => /未知的觀戰表情/.test(m.message || ''));
    spec2.send({ type: 'danmaku', text: '字'.repeat(DANMAKU_MAX_LENGTH + 1) });
    await spec2.waitFor('error', (m) => /太長/.test(m.message || ''));
    // 玩家不能送彈幕（用 chat/emote）；玩家表情包轉發給對手與觀戰者（含 icon）
    host.send({ type: 'danmaku', text: '玩家彈幕' });
    await host.waitFor('error', (m) => /只有觀戰者/.test(m.message || ''));
    host.send({ type: 'emote', emoteId: 'wow' });
    const [guestEmote, specPlayerEmote] = await Promise.all([
      guest.waitFor('emote'), spec.waitFor('emote'),
    ]);
    assert.equal(guestEmote.label, '哇！');
    assert.equal(guestEmote.icon, '😲');
    assert.equal(specPlayerEmote.emoteId, 'wow');
    // 觀戰者不能用玩家聊天通道
    spec2.send({ type: 'chat', text: '觀戰聊天' });
    await spec2.waitFor('error', (m) => /觀戰者不能傳聊天/.test(m.message || ''));
    for (const c of [host, guest, spec, spec2]) c.ws.close();
    ok('真伺服器：觀戰彈幕/表情廣播、防洗版、玩家表情包、好友 ID 傳遞');
  } finally {
    server.kill();
  }
}

console.log(`\ntest-improvements17-ui: ${passed} 組通過`);
