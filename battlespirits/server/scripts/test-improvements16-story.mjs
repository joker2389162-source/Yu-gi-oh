// 改進批次16 子任務B「故事第二部＋進度雲端同步」測試：
// 第二部 10 關（story-11~20）資料合法/難度遞增/依序解鎖（需通第一部）、
// 稱號 15/20、storyProgress 進 profileSync 的 sanitize/merge 取優、
// profile.js export/merge 寫回還原、舊 profile 無 storyProgress 相容。
// 全部純函式/Node 安全路徑，不需瀏覽器與伺服器。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  STORY_STAGES, STORY_TITLES, STORY_PARTS, loadStoryProgress, cleanStoryProgress,
  replaceStoryProgress, isStoryStageUnlocked, nextStoryStage, storyClearedCount,
  storyTitles, storySummary, storyPartOf, storyPartProgress, storySpecialText,
  recordStoryResult, recordStoryAttempt, applyStoryScenario, checkStoryTurnLimit,
} from '../../client/js/story.js';
import {
  sanitizeProfile, mergeProfiles, emptyProfile,
  sanitizeStoryProgress, mergeStoryProgress, emptyStoryProgress,
} from '../../shared/engine/profileSync.js';
import { exportProfilePayload, mergeRemoteProfile } from '../../client/js/profile.js';
import { computeAchievements } from '../../client/js/achievements.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const read = (rel) => readFileSync(join(root, rel), 'utf-8');
const starters = JSON.parse(
  readFileSync(join(__dirname, '../../shared/data/starters.json'), 'utf-8'),
).starters;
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
const clearStages = (storage, stages, opts = {}) => {
  let r = null;
  for (const s of stages) r = recordStoryResult(s.id, { won: true, turns: 12, ...opts }, storage);
  return r;
};

// ---------- 1. 第二部關卡資料合法 ----------
{
  assert.equal(STORY_STAGES.length, 30, '故事共 30 關（批次18 第三部）');
  assert.deepEqual(STORY_STAGES.map((s) => s.id),
    Array.from({ length: 30 }, (_, i) => `story-${i + 1}`), '關卡 id 連續 story-1~30');
  const part2 = STORY_STAGES.slice(10, 20);
  assert.equal(part2.length, 10, '第二部 10 關');
  const starterIds = new Set(starters.map((d) => d.id));
  const DIFF_RANK = { easy: 0, normal: 1, hard: 2 };
  for (const stage of STORY_STAGES) {
    assert.ok(starterIds.has(stage.opponentDeckId),
      `${stage.id} 對手預組 ${stage.opponentDeckId} 存在於 starters.json`);
    assert.ok(stage.opponentDeckId.startsWith('STD-') || stage.opponentDeckId.startsWith('ETR-'),
      `${stage.id} 對手預組為既有 STD/ETR`);
    assert.ok(stage.chapter && stage.title && stage.opponentName, `${stage.id} 有章/題/對手名`);
    assert.ok(stage.intro.length > 20 && stage.outro.length > 20 && stage.hint.length > 10,
      `${stage.id} 有原創劇情/結尾/提示`);
    assert.ok(stage.difficulty in DIFF_RANK, `${stage.id} 難度合法`);
    // 特殊條件只用既有欄位且在合理範圍（引擎可實作的生命/儲備/回合上限）
    const sp = stage.special || {};
    for (const key of Object.keys(sp)) {
      assert.ok(['playerLife', 'opponentLife', 'playerReserveBonus',
        'opponentReserveBonus', 'turnLimit'].includes(key),
      `${stage.id} 特殊條件欄位 ${key} 為既有欄位`);
    }
    if (sp.playerLife !== undefined) assert.ok(sp.playerLife >= 3 && sp.playerLife <= 5, `${stage.id} playerLife 範圍`);
    if (sp.opponentLife !== undefined) assert.ok(sp.opponentLife >= 5 && sp.opponentLife <= 8, `${stage.id} opponentLife 範圍`);
    if (sp.playerReserveBonus !== undefined) assert.ok(sp.playerReserveBonus >= -1 && sp.playerReserveBonus <= 2, `${stage.id} playerReserveBonus 範圍`);
    if (sp.opponentReserveBonus !== undefined) assert.ok(sp.opponentReserveBonus >= 0 && sp.opponentReserveBonus <= 2, `${stage.id} opponentReserveBonus 範圍`);
    if (sp.turnLimit !== undefined) assert.ok(sp.turnLimit >= 18 && sp.turnLimit <= 26, `${stage.id} turnLimit 範圍`);
  }
  // 第二部難度遞增：11~12 普通緩衝、13 起困難；對手全永恆預組；
  // 最終關特殊條件嚴於第一部最終關（對手生命 8 > 7）。
  assert.deepEqual(part2.slice(0, 2).map((s) => s.difficulty), ['normal', 'normal']);
  assert.ok(part2.slice(2).every((s) => s.difficulty === 'hard'), '第二部 13~20 困難 AI');
  assert.ok(part2.every((s) => s.opponentDeckId.startsWith('ETR-')), '第二部對手全永恆預組');
  for (let i = 1; i < part2.length; i++) {
    assert.ok(DIFF_RANK[part2[i].difficulty] >= DIFF_RANK[part2[i - 1].difficulty],
      '第二部 AI 難度不遞減');
  }
  assert.ok(part2[9].special.opponentLife > STORY_STAGES[9].special.opponentLife,
    '第二部最終關對手生命高於第一部最終關');
  assert.match(storySpecialText(part2[9]), /對手起始生命 8/);
  assert.match(storySpecialText(STORY_STAGES[16]), /起始儲備核心 -1/, '負儲備加成有白話說明');
  // 分部劃分
  assert.equal(STORY_PARTS.length, 3);
  assert.equal(storyPartOf('story-1').id, 'part-1');
  assert.equal(storyPartOf('story-10').id, 'part-1');
  assert.equal(storyPartOf('story-11').id, 'part-2');
  assert.equal(storyPartOf('story-20').id, 'part-2');
  assert.equal(storyPartOf('bogus'), null);
  ok('第二部 10 關資料合法（預組存在/特殊條件範圍/難度遞增/分部劃分）');
}

// ---------- 2. 解鎖邏輯：第二部需先通第一部 ----------
{
  const storage = fakeStorage();
  let progress = loadStoryProgress(storage);
  assert.equal(isStoryStageUnlocked('story-11', progress), false, '未通第一部時第 11 關鎖定');
  let parts = storyPartProgress(progress);
  assert.deepEqual(parts.map((p) => [p.clearedCount, p.total, p.unlocked]),
    [[0, 10, true], [0, 10, false], [0, 10, false]]);
  assert.match(storySummary(progress).text, /進度 0\/30/);
  assert.match(storySummary(progress).text, /第二部待解鎖/);

  // 通關第一部 9 關：第 11 關仍鎖定，下一關是第 10 關
  clearStages(storage, STORY_STAGES.slice(0, 9));
  progress = loadStoryProgress(storage);
  assert.equal(isStoryStageUnlocked('story-11', progress), false);
  assert.equal(nextStoryStage(progress).id, 'story-10');

  // 通關第 10 關：第二部解鎖、稱號 10、摘要顯示第二部 0/10
  const r10 = recordStoryResult('story-10', { won: true, turns: 15 }, storage);
  assert.deepEqual(r10.newTitles.map((t) => t.title), ['第七色的見證者']);
  progress = loadStoryProgress(storage);
  assert.equal(isStoryStageUnlocked('story-11', progress), true, '通第一部後第 11 關解鎖');
  assert.equal(isStoryStageUnlocked('story-12', progress), false, '第 12 關仍需先通第 11 關');
  assert.equal(nextStoryStage(progress).id, 'story-11');
  parts = storyPartProgress(progress);
  assert.deepEqual(parts.map((p) => [p.clearedCount, p.completed, p.unlocked]),
    [[10, true, true], [0, false, true], [0, false, false]]);
  assert.match(storySummary(progress).text, /進度 10\/30・第二部 0\/10/);

  // 通到 15 關：稱號「霧海領航者」；通到 20：全通關稱號＋摘要
  const r15 = clearStages(storage, STORY_STAGES.slice(10, 15));
  assert.deepEqual(r15.newTitles.map((t) => t.title), ['霧海領航者']);
  assert.equal(storyTitles(loadStoryProgress(storage)).current.title, '霧海領航者');
  const r20 = clearStages(storage, STORY_STAGES.slice(15, 20));
  assert.equal(r20.clearedCount, 20);
  assert.deepEqual(r20.newTitles.map((t) => t.title), ['第八色的守燈人']);
  progress = loadStoryProgress(storage);
  assert.equal(nextStoryStage(progress).id, 'story-21', '第二部通關解鎖第三部');
  assert.match(storySummary(progress).text, /進度 20\/30・第三部 0\/10/);
  assert.equal(storyTitles(progress).current.title, '第八色的守燈人');
  assert.deepEqual(STORY_TITLES.map((t) => t.target), [1, 5, 10, 15, 20, 25, 30]);
  // 成就系統同步擴充 15/20
  const ach15 = computeAchievements({ storyCleared: 15 });
  assert.equal(ach15.achievements.find((a) => a.id === 'story-15').unlocked, true);
  assert.equal(ach15.achievements.find((a) => a.id === 'story-20').unlocked, false);
  const ach20 = computeAchievements({ storyCleared: 20 });
  assert.equal(ach20.achievements.find((a) => a.id === 'story-20').unlocked, true);
  ok('依序解鎖（第二部需通第一部）/分部進度/稱號與成就 15・20');
}

// ---------- 3. 最佳紀錄與特殊條件套用（第二部） ----------
{
  const storage = fakeStorage();
  const t1 = new Date('2026-12-23T00:00:00Z');
  recordStoryResult('story-11', { won: true, turns: 14, deckName: '甲牌組', now: t1 }, storage);
  // 重打較差成績：最佳 turns/deckName 保留，首次通關時間保留，updatedAt 更新
  recordStoryResult('story-11', {
    won: true, turns: 18, deckName: '乙牌組', now: new Date('2026-12-24T00:00:00Z'),
  }, storage);
  let rec = loadStoryProgress(storage).cleared['story-11'];
  assert.equal(rec.turns, 14, '最佳回合取最少');
  assert.equal(rec.deckName, '甲牌組', 'deckName 跟著最佳那場');
  assert.equal(rec.clearedAt, t1.toISOString(), '首次通關時間保留');
  assert.equal(rec.updatedAt, Date.parse('2026-12-24T00:00:00Z'));
  // 重打更好成績：最佳更新
  recordStoryResult('story-11', { won: true, turns: 9, deckName: '乙牌組' }, storage);
  rec = loadStoryProgress(storage).cleared['story-11'];
  assert.equal(rec.turns, 9);
  assert.equal(rec.deckName, '乙牌組');
  assert.ok(loadStoryProgress(storage).updatedAt >= rec.updatedAt, '進度 updatedAt 隨紀錄更新');
  assert.equal(recordStoryAttempt('story-11', storage), 2);

  // 第二部最終關特殊條件套用＋回合上限
  const game = {
    players: [{ life: 5, reserve: 4 }, { life: 5, reserve: 4 }],
    log: [], winner: null, turnNumber: 1,
    _endGame(w, reason) { this.winner = w; this.log.push({ type: 'game-end', winner: w, reason }); },
  };
  const applied = applyStoryScenario(game, STORY_STAGES[19]);
  assert.equal(game.players[0].life, 4);
  assert.equal(game.players[1].life, 8);
  assert.equal(game.players[0].reserve, 5);
  assert.equal(game.players[1].reserve, 6);
  assert.equal(applied.opponentLife, 8);
  game.turnNumber = 27;
  assert.equal(checkStoryTurnLimit(game, STORY_STAGES[19]), true, '超過 26 回合判定落敗');
  // 負儲備加成（第 17 關）不低於 0
  const game2 = {
    players: [{ life: 5, reserve: 4 }, { life: 5, reserve: 4 }],
    log: [], winner: null, turnNumber: 1,
  };
  applyStoryScenario(game2, STORY_STAGES[16]);
  assert.equal(game2.players[0].reserve, 3);
  assert.equal(game2.players[1].life, 6);
  ok('最佳紀錄取優/updatedAt/第二部特殊條件套用與回合上限');
}

// ---------- 4. profileSync storyProgress sanitize/merge ----------
{
  const now = Date.parse('2026-12-23T12:00:00Z');
  // sanitize：壞 id/壞值丟棄、陣列形狀、舊紀錄 updatedAt 推導
  const cleaned = sanitizeStoryProgress({
    cleared: {
      'story-2': { clearedAt: '2026-12-20T00:00:00Z', turns: 11, deckName: ' 紅雲 ', attempts: 3 },
      'story-1': { clearedAt: 'not-a-date', turns: -5, deckName: 42, attempts: 0, updatedAt: now },
      'bogus': { turns: 1 },
      'story-9999': { turns: 1 },
      'story-3': 'x',
    },
    updatedAt: now,
  }, { now });
  assert.deepEqual(Object.keys(cleaned.cleared), ['story-1', 'story-2'], '只留合法關卡且依編號排序');
  assert.equal(cleaned.cleared['story-2'].deckName, '紅雲');
  assert.equal(cleaned.cleared['story-2'].updatedAt, Date.parse('2026-12-20T00:00:00Z'),
    '無 updatedAt 以 clearedAt 推導');
  assert.equal(cleaned.cleared['story-1'].clearedAt, null);
  assert.equal(cleaned.cleared['story-1'].turns, null);
  assert.equal(cleaned.cleared['story-1'].attempts, 1);
  assert.deepEqual(Object.keys(sanitizeStoryProgress(['story-5', 'nope', 'story-4'], { now }).cleared),
    ['story-4', 'story-5'], '陣列形狀視為已通關');
  assert.deepEqual(sanitizeStoryProgress(undefined, { now }), emptyStoryProgress());
  assert.deepEqual(sanitizeStoryProgress(null, { now }), emptyStoryProgress());
  assert.deepEqual(sanitizeStoryProgress('junk', { now }), emptyStoryProgress());
  // 時鐘超前夾制（同其他 profile 欄位）
  const skewed = sanitizeStoryProgress(
    { cleared: { 'story-1': { updatedAt: now + 999 * 24 * 3600 * 1000 } } }, { now },
  );
  assert.ok(skewed.cleared['story-1'].updatedAt <= now + 5 * 60 * 1000, 'updatedAt 夾到 now+5 分鐘');

  // merge：聯集＋每關取優（最早 clearedAt/最少 turns+deckName/max attempts・updatedAt）
  const local = {
    cleared: {
      'story-1': { clearedAt: '2026-12-20T00:00:00Z', turns: 12, deckName: '本機牌組', attempts: 2, updatedAt: now - 1000 },
      'story-11': { clearedAt: '2026-12-22T00:00:00Z', turns: 14, deckName: '本機牌組', attempts: 1, updatedAt: now - 500 },
    },
    updatedAt: now - 500,
  };
  const remote = {
    cleared: {
      'story-1': { clearedAt: '2026-12-19T00:00:00Z', turns: 9, deckName: '雲端牌組', attempts: 5, updatedAt: now - 2000 },
      'story-12': { clearedAt: '2026-12-23T00:00:00Z', turns: null, deckName: null, attempts: 1, updatedAt: now },
    },
    updatedAt: now,
  };
  const merged = mergeStoryProgress(local, remote, { now });
  assert.deepEqual(Object.keys(merged.cleared), ['story-1', 'story-11', 'story-12'], '已通關聯集');
  assert.equal(merged.cleared['story-1'].clearedAt, '2026-12-19T00:00:00.000Z', '首次通關取最早');
  assert.equal(merged.cleared['story-1'].turns, 9, '最佳回合取最少');
  assert.equal(merged.cleared['story-1'].deckName, '雲端牌組', 'deckName 跟著最佳那場');
  assert.equal(merged.cleared['story-1'].attempts, 5, 'attempts 取 max 不相加');
  assert.equal(merged.cleared['story-1'].updatedAt, now - 1000, 'updatedAt 取 max');
  assert.equal(merged.updatedAt, now);
  // 交換順序結果一致（聯集合併可交換，空裝置不洗掉進度）
  assert.deepEqual(mergeStoryProgress(remote, local, { now }), merged);
  assert.deepEqual(mergeStoryProgress(emptyStoryProgress(), remote, { now }).cleared,
    sanitizeStoryProgress(remote, { now }).cleared, '空裝置合併不遺失雲端進度');
  assert.deepEqual(mergeStoryProgress(local, undefined, { now }).cleared,
    sanitizeStoryProgress(local, { now }).cleared, '對方無欄位不洗掉本機進度');
  ok('storyProgress sanitize（壞資料/陣列/時鐘夾制）與 merge 取優/聯集');
}

// ---------- 5. profile 層：舊 profile 相容＋mergeProfiles stats ----------
{
  const now = Date.parse('2026-12-23T12:00:00Z');
  // 舊版 profile（批次15 以前，無 storyProgress）sanitize 不 throw、補空進度
  const legacy = sanitizeProfile({
    version: 1, nickname: '舊裝置', nicknameUpdatedAt: 1,
    matchRecords: [], dailyRecords: {}, updatedAt: 1,
  }, { now });
  assert.deepEqual(legacy.storyProgress, emptyStoryProgress(), '舊 profile 無欄位補空進度');
  assert.deepEqual(emptyProfile().storyProgress, emptyStoryProgress());
  assert.deepEqual(sanitizeProfile(null, { now }).storyProgress, emptyStoryProgress());

  // 舊裝置（空進度）與雲端（有進度）合併：進度保留；反之亦然
  const cloud = sanitizeProfile({
    ...emptyProfile(),
    storyProgress: { cleared: { 'story-1': { turns: 10 }, 'story-20': { turns: 21 } }, updatedAt: now },
  }, { now });
  const restored = mergeProfiles(legacy, cloud, { now });
  assert.equal(restored.stats.storyClearedAdded, 2);
  assert.equal(restored.stats.storyClearedTotal, 2);
  assert.deepEqual(Object.keys(restored.profile.storyProgress.cleared), ['story-1', 'story-20']);
  const kept = mergeProfiles(cloud, legacy, { now });
  assert.equal(kept.stats.storyClearedAdded, 0, '舊裝置上傳不洗掉雲端故事進度');
  assert.equal(kept.stats.storyClearedTotal, 2);
  ok('舊 profile 相容（無 storyProgress 不 throw/不洗掉雲端進度）＋merge stats');
}

// ---------- 6. profile.js export/merge 寫回（換裝置還原） ----------
{
  // 裝置 A：通關第一部＋第 11 關，export 上傳
  const deviceA = fakeStorage();
  clearStages(deviceA, STORY_STAGES.slice(0, 11), { deckName: 'A 牌組' });
  const payload = exportProfilePayload(deviceA);
  assert.equal(Object.keys(payload.storyProgress.cleared).length, 11, 'export 含故事進度');
  assert.equal(payload.storyProgress.cleared['story-11'].deckName, 'A 牌組');

  // 裝置 B（全新）：merge 還原後進度/解鎖/稱號都在
  const deviceB = fakeStorage();
  const stats = mergeRemoteProfile(payload, deviceB);
  assert.equal(stats.storyClearedAdded, 11);
  assert.equal(stats.storyClearedTotal, 11);
  const progressB = loadStoryProgress(deviceB);
  assert.equal(storyClearedCount(progressB), 11);
  assert.equal(isStoryStageUnlocked('story-12', progressB), true, '還原後第二部解鎖狀態正確');
  assert.equal(nextStoryStage(progressB).id, 'story-12');
  assert.equal(storyTitles(progressB).current.title, '第七色的見證者');

  // 裝置 B 自己通第 12 關（最佳 8 回合）後，再合併 A 的舊 payload：
  // 本機獨有進度不被洗掉；A 之後也通 12 關但較差（15 回合），合併取 B 的最佳。
  recordStoryResult('story-12', { won: true, turns: 8, deckName: 'B 牌組' }, deviceB);
  mergeRemoteProfile(payload, deviceB);
  assert.equal(storyClearedCount(loadStoryProgress(deviceB)), 12, '舊 payload 不洗掉本機新進度');
  recordStoryResult('story-12', { won: true, turns: 15, deckName: 'A 牌組' }, deviceA);
  const stats2 = mergeRemoteProfile(exportProfilePayload(deviceA), deviceB);
  assert.equal(stats2.storyClearedTotal, 12);
  const rec12 = loadStoryProgress(deviceB).cleared['story-12'];
  assert.equal(rec12.turns, 8, '跨裝置最佳紀錄取優');
  assert.equal(rec12.deckName, 'B 牌組');

  // 未知關卡 id（較新版本 client）寫回本機時丟棄，已知關卡不受影響
  const future = exportProfilePayload(deviceB);
  future.storyProgress.cleared['story-99'] = { turns: 1, attempts: 1, updatedAt: Date.now() };
  mergeRemoteProfile(future, deviceB);
  assert.equal(loadStoryProgress(deviceB).cleared['story-99'], undefined, '未知關卡寫回時丟棄');
  assert.equal(storyClearedCount(loadStoryProgress(deviceB)), 12);

  // replaceStoryProgress/cleanStoryProgress 基本行為
  const storage = fakeStorage();
  const replaced = replaceStoryProgress(
    { cleared: { 'story-1': { turns: 7 }, bogus: { turns: 1 } }, updatedAt: 123 }, storage,
  );
  assert.deepEqual(Object.keys(replaced.cleared), ['story-1']);
  assert.equal(loadStoryProgress(storage).cleared['story-1'].turns, 7);
  assert.deepEqual(cleanStoryProgress(null), { cleared: {}, updatedAt: 0 });
  ok('profile.js export/merge 寫回還原（解鎖/稱號/最佳取優/未知關卡丟棄）');
}

// ---------- 7. playUI 接線（靜態檢查，比照批次15 風格） ----------
{
  const playUI = read('client/js/playUI.js');
  assert.match(playUI, /storyPartProgress/, 'playUI 用分部進度渲染');
  assert.match(playUI, /unlockHint/, '分部鎖定提示通用化（批次18）');
  assert.match(playUI, /第二部《第八色》/, '故事列表顯示第二部');
  assert.match(playUI, /隨同步碼雲端備份/, '通關記錄雲端備份文案');
  assert.match(playUI, /最佳通關/, '最佳紀錄顯示');
  const profileJs = read('client/js/profile.js');
  assert.match(profileJs, /storyProgress: loadStoryProgress\(storage\)/, 'export 帶故事進度');
  assert.match(profileJs, /replaceStoryProgress\(profile\.storyProgress, storage\)/, 'merge 寫回故事進度');
  ok('playUI 分部列表/x/30 摘要與 profile 接線（靜態檢查）');
}

console.log(`\ntest-improvements16-story: ${passed} 組全過`);
