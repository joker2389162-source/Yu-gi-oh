// 改進批次22 同步修復測試：
// 1. 好友段位同步：profileSync 白名單 opponentRating（僅 online、
//    夾 0-9999 整數、非 online/缺失/壞值 null）
// 2. 牌組版本歷史雲端同步：sanitizeDeckHistorySync 丟壞資料/上限/
//    整包大小修剪、mergeDeckHistorySync 逐副聯集去重截斷
// 3. profile 整合：舊 profile 無 deckHistory 欄位相容、mergeProfiles
//    stats、client profile.js export/merge 寫回 bs_deck_history_v1
//    （含孤兒 prune 與 profile-only 還原不誤清）
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  sanitizeProfile, mergeProfiles, emptyProfile,
  sanitizeDeckHistorySync, mergeDeckHistorySync, emptyDeckHistorySync,
  PROFILE_SYNC_LIMITS,
} from '../../shared/engine/profileSync.js';
import { exportProfilePayload, mergeRemoteProfile } from '../../client/js/profile.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const read = (rel) => readFileSync(join(root, rel), 'utf-8');
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

const NOW = Date.UTC(2026, 11, 23, 12, 0, 0);
const snap = (savedAt, overrides = {}) => ({
  savedAt,
  reason: 'edit',
  name: '測試牌組',
  format: 'standard',
  main: [{ id: 'BS01-001', qty: 3 }, { id: 'BS01-002', qty: 2 }],
  contractCardId: null,
  total: 5,
  kinds: 2,
  ...overrides,
});
function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    map,
  };
}

// ---------- 1. opponentRating 白名單 ----------
{
  const record = (mode, opponentRating) => ({
    id: `r-${mode}-${String(opponentRating)}`,
    mode,
    winnerIndex: 0,
    myIndex: 0,
    finishedAt: '2026-12-23T00:00:00Z',
    ...(opponentRating === undefined ? {} : { opponentRating }),
  });
  const ratingOf = (mode, value) => sanitizeProfile(
    { matchRecords: [record(mode, value)] }, { now: NOW },
  ).matchRecords[0].opponentRating;

  assert.equal(ratingOf('online', 650), 650, 'online 保留對手段位');
  assert.equal(ratingOf('online', 650.9), 650, '取整');
  assert.equal(ratingOf('online', 99999), 9999, '夾上限 9999');
  assert.equal(ratingOf('online', -50), 0, '夾下限 0');
  assert.equal(ratingOf('online', 0), 0, '0 分是有效值不是缺失');
  assert.equal(ratingOf('online', undefined), null, '缺失 null（舊紀錄）');
  assert.equal(ratingOf('online', null), null, 'null 維持 null');
  assert.equal(ratingOf('online', 'abc'), null, '壞值 null');
  assert.equal(ratingOf('online', NaN), null, 'NaN null');
  for (const mode of ['pve', 'hotseat', 'tutorial']) {
    assert.equal(ratingOf(mode, 650), null, `非 online（${mode}）不存`);
  }
  // 合併後保留：雲端紀錄帶 opponentRating 還原到本機 profile
  const cloud = sanitizeProfile({ matchRecords: [record('online', 720)] }, { now: NOW });
  const merged = mergeProfiles(emptyProfile(), cloud, { now: NOW });
  assert.equal(merged.profile.matchRecords[0].opponentRating, 720, 'mergeProfiles 保留 opponentRating');
  ok('opponentRating 白名單（online 保留/夾值/非 online 與缺失 null）');
}

// ---------- 2a. deckHistory sanitize 丟壞資料 ----------
{
  assert.deepEqual(sanitizeDeckHistorySync(null, { now: NOW }), {});
  assert.deepEqual(sanitizeDeckHistorySync([], { now: NOW }), {});
  assert.deepEqual(sanitizeDeckHistorySync('garbage', { now: NOW }), {});
  assert.deepEqual(emptyDeckHistorySync(), {});

  const cleaned = sanitizeDeckHistorySync({
    'bad deck id': [snap(NOW - 1000)], // deckId 含空白丟棄
    ['x'.repeat(65)]: [snap(NOW - 1000)], // deckId 過長丟棄
    deck_not_array: 'nope',
    deck_empty: [],
    deck_all_bad: [null, 42, { savedAt: NOW }, snap(0), snap(-5), snap(NaN),
      { ...snap(NOW - 1000), main: 'nope' }],
    deck_a: [snap(NOW - 1000)],
  }, { now: NOW });
  assert.deepEqual(Object.keys(cleaned), ['deck_a'], '壞 deckId/壞快照逐筆丟棄、空歷史不保留');

  // 未來時間夾 clock skew（now + 5 分鐘），不能永遠最新
  const future = sanitizeDeckHistorySync({ d: [snap(NOW + 365 * 24 * 3600 * 1000)] }, { now: NOW });
  assert.equal(future.d[0].savedAt, NOW + 5 * 60 * 1000, 'savedAt 夾 clock skew');
  ok('deckHistory sanitize 丟壞資料＋savedAt 夾 clock skew');
}

// ---------- 2b. deckHistory 快照欄位清理 ----------
{
  const [clean] = sanitizeDeckHistorySync({
    deck_a: [{
      savedAt: NOW - 1000,
      reason: 'r'.repeat(40),
      name: `名\u0007稱${'長'.repeat(120)}`,
      format: 'eternal',
      main: [
        { id: 'BS01-001', qty: 1000 }, // 夾 99
        { id: 'BS01-001', qty: 50 }, // 重複合併後仍夾 99
        { id: 'BS01-002', qty: 0 }, // 夾 1
        { id: 'BS01-003', qty: 2.9 }, // 取整 2
        { id: 'bad id', qty: 3 }, // 壞卡 id 丟棄
        { id: '', qty: 3 },
        { id: 'BS01-004', qty: 'x' }, // 壞 qty 丟棄該卡
        { id: 123, qty: 3 },
        null,
      ],
      contractCardId: 'bad id',
      total: 9999, // 不信任上傳值，重算
      kinds: 9999,
      evil: 'drop me', // 未知欄位丟棄
    }],
  }, { now: NOW }).deck_a;
  assert.equal(clean.reason.length, 24, 'reason 上限 24');
  assert.equal(clean.name.length, 100, 'name 上限 100');
  assert.ok(!clean.name.includes('\u0007'), 'name 去控制字元');
  assert.equal(clean.format, 'eternal', 'format 白名單保留');
  assert.deepEqual(clean.main, [
    { id: 'BS01-001', qty: 99 },
    { id: 'BS01-002', qty: 1 },
    { id: 'BS01-003', qty: 2 },
  ], 'main 清理：qty 夾 1-99/重複合併/壞卡丟棄');
  assert.equal(clean.contractCardId, null, '壞 contractCardId → null');
  assert.equal(clean.total, 102, 'total 重算');
  assert.equal(clean.kinds, 3, 'kinds 重算');
  assert.ok(!('evil' in clean), '未知欄位白名單丟棄');

  const formats = sanitizeDeckHistorySync({
    d: [
      snap(NOW - 3000, { format: 'unlimited', name: 'a' }),
      snap(NOW - 2000, { format: 'master', name: 'b' }), // 舊稱不在白名單
      snap(NOW - 1000, { format: undefined, name: 'c', reason: '', contractCardId: 'BS01-001' }),
    ],
  }, { now: NOW }).d;
  assert.deepEqual(formats.map((s) => s.format), ['standard', 'standard', 'unlimited'],
    '未知 format 降 standard 保留內容（最新在前）');
  assert.equal(formats[0].reason, 'edit', '空 reason 補 edit');
  assert.equal(formats[0].contractCardId, 'BS01-001', '合法 contractCardId 保留');

  // main 卡種上限 60
  const bigMain = Array.from({ length: 80 }, (_, i) => ({ id: `BS01-${String(i).padStart(3, '0')}`, qty: 1 }));
  const [big] = sanitizeDeckHistorySync({ d: [snap(NOW - 1000, { main: bigMain })] }, { now: NOW }).d;
  assert.equal(big.main.length, PROFILE_SYNC_LIMITS.maxDeckHistoryMainEntries, 'main 上限 60 種');
  assert.equal(big.kinds, 60);
  ok('deckHistory 快照欄位清理（name/reason/format/qty/main 上限/total 重算）');
}

// ---------- 2c. deckHistory 去重/排序/版本與牌組數上限 ----------
{
  const base = snap(NOW - 1000);
  const reordered = snap(NOW - 1000, {
    reason: 'import',
    main: [{ id: 'BS01-002', qty: 2 }, { id: 'BS01-001', qty: 3 }], // 卡序不同不算差異
  });
  const deduped = sanitizeDeckHistorySync({ d: [base, reordered] }, { now: NOW }).d;
  assert.equal(deduped.length, 1, '同 savedAt＋同內容去重');
  assert.equal(deduped[0].reason, 'edit', '去重保留先出現者 reason');

  const distinct = sanitizeDeckHistorySync({
    d: [
      snap(NOW - 3000, { name: '舊' }),
      snap(NOW - 1000, { name: '新' }),
      snap(NOW - 1000, { name: '同時間不同內容' }),
      snap(NOW - 2000, { name: '中' }),
    ],
  }, { now: NOW }).d;
  assert.equal(distinct.length, 4, '同時間不同內容/同內容不同時間都保留');
  assert.deepEqual(distinct.map((s) => s.savedAt),
    [NOW - 1000, NOW - 1000, NOW - 2000, NOW - 3000], '最新在前排序');

  const many = Array.from({ length: 25 }, (_, i) => snap(NOW - (25 - i) * 1000, { name: `v${i}` }));
  const capped = sanitizeDeckHistorySync({ d: many }, { now: NOW }).d;
  assert.equal(capped.length, PROFILE_SYNC_LIMITS.maxDeckHistoryVersions, '每副上限 20 版');
  assert.equal(capped[0].name, 'v24', '保留最新版');
  assert.equal(capped.at(-1).name, 'v5', '刪最舊版');

  const decks = {};
  for (let i = 0; i < 60; i++) decks[`deck_${i}`] = [snap(NOW - (60 - i) * 1000, { name: `d${i}` })];
  const cappedDecks = sanitizeDeckHistorySync(decks, { now: NOW });
  assert.equal(Object.keys(cappedDecks).length, PROFILE_SYNC_LIMITS.maxDeckHistoryDecks,
    '牌組數上限 50 副');
  assert.ok(cappedDecks.deck_59 && !cappedDecks.deck_0, '保留最新活動者、刪最久未活動者');
  ok('deckHistory 去重/排序/20 版與 50 副上限');
}

// ---------- 2d. deckHistory 整包大小修剪（160KB） ----------
{
  const decks = {};
  for (let d = 0; d < 50; d++) {
    decks[`deck_${d}`] = Array.from({ length: 20 }, (_, v) => snap(NOW - (20 - v) * 60000, {
      name: `牌組${d}第${v}版${'長'.repeat(90)}`,
      main: Array.from({ length: 15 }, (_, i) => ({ id: `BS${String(i).padStart(2, '0')}-001`, qty: 3 })),
    }));
  }
  const rawBytes = Buffer.byteLength(JSON.stringify(decks));
  assert.ok(rawBytes > PROFILE_SYNC_LIMITS.maxDeckHistoryBytes, '測試資料本身超過上限');
  const trimmed = sanitizeDeckHistorySync(decks, { now: NOW });
  const trimmedBytes = Buffer.byteLength(JSON.stringify(trimmed));
  assert.ok(trimmedBytes <= PROFILE_SYNC_LIMITS.maxDeckHistoryBytes,
    `修剪後 ≤160KB（實際 ${trimmedBytes}）`);
  assert.equal(Object.keys(trimmed).length, 50, '修剪優先刪舊版、不先刪整副');
  for (let d = 0; d < 50; d++) {
    assert.ok(trimmed[`deck_${d}`][0].name.startsWith(`牌組${d}第19版`),
      `deck_${d} 最新版保留`);
  }
  const totalVersions = Object.values(trimmed).reduce((s, v) => s + v.length, 0);
  assert.ok(totalVersions < 50 * 20, '最舊版被逐副刪掉');
  ok('deckHistory 整包 160KB 修剪（逐副刪最舊版、保每副最新版）');
}

// ---------- 3. mergeDeckHistorySync 聯集去重截斷 ----------
{
  const local = {
    deck_a: [snap(NOW - 2000, { name: '共用版', reason: 'edit' }), snap(NOW - 4000, { name: '本機舊版' })],
  };
  const remote = {
    deck_a: [snap(NOW - 1000, { name: '雲端新版' }), snap(NOW - 2000, { name: '共用版', reason: 'import' })],
    deck_b: [snap(NOW - 1500, { name: '雲端獨有牌組' })],
  };
  const localBefore = JSON.stringify(local);
  const { deckHistory, versionsAdded, decksAdded } = mergeDeckHistorySync(local, remote, { now: NOW });
  assert.deepEqual(deckHistory.deck_a.map((s) => s.name), ['雲端新版', '共用版', '本機舊版'],
    '逐副聯集、最新在前');
  assert.equal(deckHistory.deck_a[1].reason, 'edit', '同版去重保留 local reason');
  assert.equal(deckHistory.deck_b.length, 1, '雲端獨有牌組加入');
  assert.equal(versionsAdded, 2, 'versionsAdded 相對於 local');
  assert.equal(decksAdded, 1, 'decksAdded 相對於 local');
  assert.equal(JSON.stringify(local), localBefore, '不修改輸入');

  const again = mergeDeckHistorySync(deckHistory, remote, { now: NOW });
  assert.equal(again.versionsAdded, 0, '重複合併冪等');
  assert.deepEqual(again.deckHistory, deckHistory);

  const kept = mergeDeckHistorySync(deckHistory, {}, { now: NOW });
  assert.deepEqual(kept.deckHistory, deckHistory, '對方無歷史不洗掉本機');
  assert.equal(kept.versionsAdded, 0);

  // 合併後截 20 版：兩邊各 15 版交錯時間，保留最新 20
  const mk = (offset) => Array.from({ length: 15 }, (_, i) => snap(NOW - (30 - (i * 2 + offset)) * 1000, { name: `v${i * 2 + offset}` }));
  const merged20 = mergeDeckHistorySync({ d: mk(0) }, { d: mk(1) }, { now: NOW }).deckHistory.d;
  assert.equal(merged20.length, 20, '合併後上限 20 版');
  assert.equal(merged20[0].name, 'v29', '保留最新');
  assert.equal(merged20.at(-1).name, 'v10', '刪最舊');
  ok('mergeDeckHistorySync 聯集去重截斷＋added 計數＋冪等');
}

// ---------- 4. profile 整合與舊 profile 相容 ----------
{
  assert.deepEqual(emptyProfile().deckHistory, {});
  assert.deepEqual(sanitizeProfile({}, { now: NOW }).deckHistory, {}, '舊 profile 無欄位 → 空');
  assert.deepEqual(sanitizeProfile(null, { now: NOW }).deckHistory, {});
  assert.deepEqual(sanitizeProfile({ deckHistory: 'garbage' }, { now: NOW }).deckHistory, {},
    '壞 deckHistory 不 throw、視為空');

  const cloud = sanitizeProfile({ deckHistory: { deck_a: [snap(NOW - 1000)] } }, { now: NOW });
  const legacyLocal = sanitizeProfile({ nickname: '舊裝置', matchRecords: [], dailyRecords: {} }, { now: NOW });
  const restored = mergeProfiles(legacyLocal, cloud, { now: NOW });
  assert.equal(restored.profile.deckHistory.deck_a.length, 1, '舊裝置還原雲端歷史');
  assert.equal(restored.stats.deckHistoryVersionsAdded, 1);
  assert.equal(restored.stats.deckHistoryVersionsTotal, 1);
  assert.equal(restored.stats.deckHistoryDecksAdded, 1);
  assert.equal(restored.stats.deckHistoryDecksTotal, 1);

  const kept = mergeProfiles(cloud, legacyLocal, { now: NOW });
  assert.equal(kept.profile.deckHistory.deck_a.length, 1, '舊 profile 上傳不洗掉雲端歷史');
  assert.equal(kept.stats.deckHistoryVersionsAdded, 0);
  ok('profile 整合：舊 profile 相容＋mergeProfiles stats');
}

// ---------- 5. client profile round-trip ----------
{
  const t0 = Date.now() - 10000;
  const historyA = {
    deck_a: [snap(t0, { name: 'A 最新版' }), snap(t0 - 60000, { name: 'A 舊版' })],
    deck_orphan: [snap(t0, { name: '已刪牌組孤兒' })],
  };
  const deviceA = fakeStorage({
    bs_decks_v1: JSON.stringify([{ id: 'deck_a' }, { id: 'deck_b' }]),
    bs_deck_history_v1: JSON.stringify(historyA),
    bs_match_records_v1: JSON.stringify([{
      id: 'online-1', mode: 'online', winnerIndex: 0, myIndex: 0,
      finishedAt: new Date(t0).toISOString(), opponentNickname: '小明',
      opponentFriendId: 'AAAAAA', opponentRating: 720,
    }]),
  });
  const payload = exportProfilePayload(deviceA);
  assert.deepEqual(Object.keys(payload.deckHistory), ['deck_a'],
    'export 帶 deckHistory 且孤兒先 prune');
  assert.equal(payload.deckHistory.deck_a.length, 2);
  assert.equal(payload.matchRecords[0].opponentRating, 720, 'export 戰績帶 opponentRating');

  // 換裝置：牌組先由 deckStore.mergeRemote 寫入（bs_decks_v1 已有牌組），
  // 再 mergeRemoteProfile 寫回歷史與戰績。
  const deviceB = fakeStorage({
    bs_decks_v1: JSON.stringify([{ id: 'deck_a' }, { id: 'deck_b' }]),
  });
  const stats = mergeRemoteProfile(payload, deviceB);
  assert.equal(stats.deckHistoryVersionsAdded, 2);
  assert.equal(stats.deckHistoryDecksTotal, 1);
  assert.deepEqual(JSON.parse(deviceB.map.get('bs_deck_history_v1')), payload.deckHistory,
    'mergeRemoteProfile 寫回 bs_deck_history_v1');
  const recordsB = JSON.parse(deviceB.map.get('bs_match_records_v1'));
  assert.equal(recordsB[0].opponentRating, 720, '還原後好友段位保留');

  // B 本機新增一版後再合併舊 payload：聯集保留、added 0
  const historyB = JSON.parse(deviceB.map.get('bs_deck_history_v1'));
  historyB.deck_a.unshift(snap(Date.now(), { name: 'B 新版' }));
  deviceB.map.set('bs_deck_history_v1', JSON.stringify(historyB));
  const stats2 = mergeRemoteProfile(payload, deviceB);
  assert.equal(stats2.deckHistoryVersionsAdded, 0, '重複下載冪等');
  assert.equal(JSON.parse(deviceB.map.get('bs_deck_history_v1')).deck_a.length, 3,
    '本機獨有版本保留');

  // 雲端孤兒歷史（已刪牌組）下載不寫回本機
  mergeRemoteProfile({ deckHistory: { deck_ghost: [snap(Date.now())] } }, deviceB);
  assert.ok(!('deck_ghost' in JSON.parse(deviceB.map.get('bs_deck_history_v1'))),
    '孤兒歷史寫回時 prune');

  // profile 先於牌組還原（無 bs_decks_v1）：不誤清歷史
  const deviceC = fakeStorage();
  mergeRemoteProfile(payload, deviceC);
  assert.equal(JSON.parse(deviceC.map.get('bs_deck_history_v1')).deck_a.length, 2,
    '無牌組清單時不 prune（profile-only 還原）');
  ok('client profile round-trip（export/寫回/孤兒 prune/opponentRating 還原）');
}

// ---------- 6. 文案與接線靜態稽核 ----------
{
  const profile = read('client/js/profile.js');
  assert.match(profile, /bs_deck_history_v1/, 'profile.js 直接讀寫歷史鍵');
  assert.ok(!profile.includes("from './deckHistory.js'"), 'profile.js 不 import deckHistory.js（首屏輕量）');
  assert.match(read('client/js/deckUI.js'), /歷史會隨同步碼一起備份/, 'deckUI 文案已更新');
  assert.ok(!read('client/js/deckUI.js').includes('不隨同步碼備份'), 'deckUI 舊文案移除');
  assert.ok(!read('client/js/leaderboard.js').includes('白名單未含 opponentRating'),
    'leaderboard 已知限制註解已更新');
  assert.ok(!read('client/js/deckHistory.js').includes('不進同步碼 payload'),
    'deckHistory 舊設計註解已更新');
  ok('文案與接線靜態稽核');
}

console.log(`\nPASS ${passed} 項`);
