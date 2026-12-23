// 改進批次18 子任務B「故事第三部＋賽季結算發放/歷史段位牆」測試：
// 第三部 10 關（story-21~30）資料合法/難度遞增/依序解鎖（需通第二部）、
// 結局稱號 25/30 接成就、進度延續既有儲存與 profile 同步；
// 賽季跨月結算依最高段位發放徽章點數/榮譽稱號且防重複發放
// （重複開啟/確認/舊資料補發/雲端還原重建都只計一次）、歷史段位牆資料。
// 全部純函式/Node 安全路徑，不需瀏覽器與伺服器。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  STORY_STAGES, STORY_TITLES, STORY_PARTS, loadStoryProgress,
  isStoryStageUnlocked, nextStoryStage, storyClearedCount, storyTitles,
  storySummary, storyPartOf, storyPartProgress, storySpecialText,
  recordStoryResult, applyStoryScenario, checkStoryTurnLimit,
} from '../../client/js/story.js';
import {
  SEASON_KEY, SEASON_REWARDS, recordSeasonRating, acknowledgeSeasonSettlement,
  loadSeasonState, seasonSummary, seasonSettlementText, sanitizeSeasonState,
  issueSeasonRewards, seasonRewardTotals, seasonSyncPayload, seasonStateFromSync,
  seasonRewardFor,
} from '../../client/js/season.js';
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

// ---------- 1. 第三部關卡資料合法 ----------
{
  assert.equal(STORY_STAGES.length, 30, '故事共 30 關');
  assert.deepEqual(STORY_STAGES.map((s) => s.id),
    Array.from({ length: 30 }, (_, i) => `story-${i + 1}`), '關卡 id 連續 story-1~30');
  const part3 = STORY_STAGES.slice(20);
  assert.equal(part3.length, 10, '第三部 10 關');
  const starterIds = new Set(starters.map((d) => d.id));
  const DIFF_RANK = { easy: 0, normal: 1, hard: 2 };
  for (const stage of STORY_STAGES) {
    assert.ok(starterIds.has(stage.opponentDeckId),
      `${stage.id} 對手預組 ${stage.opponentDeckId} 存在於 starters.json`);
    assert.ok(stage.chapter && stage.title && stage.opponentName, `${stage.id} 有章/題/對手名`);
    assert.ok(stage.intro.length > 20 && stage.outro.length > 20 && stage.hint.length > 10,
      `${stage.id} 有原創劇情/結尾/提示`);
    assert.ok(stage.difficulty in DIFF_RANK, `${stage.id} 難度合法`);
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
  // 第三部難度遞增：全關困難 AI＋永恆預組；最終關嚴於第二部最終關
  // （同為對手生命 8/儲備 +2，但玩家無儲備加成、回合上限 24 < 26）。
  assert.ok(part3.every((s) => s.difficulty === 'hard'), '第三部全困難 AI');
  assert.ok(part3.every((s) => s.opponentDeckId.startsWith('ETR-')), '第三部對手全永恆預組');
  assert.equal(new Set(part3.map((s) => s.opponentDeckId)).size, 6, '第三部六色永恆預組全登場');
  const final2 = STORY_STAGES[19].special;
  const final3 = part3[9].special;
  assert.equal(final3.opponentLife, final2.opponentLife);
  assert.ok((final3.playerReserveBonus || 0) < final2.playerReserveBonus, '第三部最終關玩家儲備加成較少');
  assert.ok(final3.turnLimit < final2.turnLimit, '第三部最終關回合上限較短');
  assert.match(storySpecialText(part3[9]), /對手起始生命 8/);
  assert.match(storySpecialText(STORY_STAGES[26]), /起始儲備核心 -1/, '負儲備加成有白話說明');
  // 章節接續第九～十二章、分部劃分與解鎖提示
  assert.deepEqual([...new Set(part3.map((s) => s.chapter))],
    ['第九章・未名的潮汐', '第十章・借名之人', '第十一章・塔下之海', '第十二章・第九色']);
  assert.equal(STORY_PARTS.length, 3);
  assert.equal(storyPartOf('story-20').id, 'part-2');
  assert.equal(storyPartOf('story-21').id, 'part-3');
  assert.equal(storyPartOf('story-30').id, 'part-3');
  assert.equal(STORY_PARTS[2].label, '第三部《第九色》');
  assert.equal(STORY_PARTS[2].unlockHint, '通關第二部後解鎖');
  ok('第三部 10 關資料合法（預組存在/特殊條件範圍/全困難/最終關更嚴/分部劃分）');
}

// ---------- 2. 解鎖邏輯：第三部需先通第二部、稱號 25/30 接成就 ----------
{
  const storage = fakeStorage();
  let progress = loadStoryProgress(storage);
  assert.equal(isStoryStageUnlocked('story-21', progress), false, '未通第二部時第 21 關鎖定');
  assert.deepEqual(storyPartProgress(progress).map((p) => [p.clearedCount, p.total, p.unlocked]),
    [[0, 10, true], [0, 10, false], [0, 10, false]]);
  assert.match(storySummary(progress).text, /進度 0\/30・第一部 0\/10・第二部待解鎖（通關第一部後開啟）/);

  // 通關前兩部 19 關：第 21 關仍鎖定，下一關是第 20 關
  clearStages(storage, STORY_STAGES.slice(0, 19));
  progress = loadStoryProgress(storage);
  assert.equal(isStoryStageUnlocked('story-21', progress), false);
  assert.equal(nextStoryStage(progress).id, 'story-20');
  assert.match(storySummary(progress).text, /進度 19\/30・第二部 9\/10・第三部待解鎖（通關第二部後開啟）/);

  // 通關第 20 關：第三部解鎖、稱號 20、摘要顯示第三部 0/10
  const r20 = recordStoryResult('story-20', { won: true, turns: 15 }, storage);
  assert.deepEqual(r20.newTitles.map((t) => t.title), ['第八色的守燈人']);
  progress = loadStoryProgress(storage);
  assert.equal(isStoryStageUnlocked('story-21', progress), true, '通第二部後第 21 關解鎖');
  assert.equal(isStoryStageUnlocked('story-22', progress), false, '第 22 關仍需先通第 21 關');
  assert.equal(nextStoryStage(progress).id, 'story-21');
  assert.deepEqual(storyPartProgress(progress).map((p) => [p.clearedCount, p.completed, p.unlocked]),
    [[10, true, true], [10, true, true], [0, false, true]]);
  assert.match(storySummary(progress).text, /進度 20\/30・第三部 0\/10/);

  // 通到 25 關：稱號「潮汐圖書館的讀者」；通到 30：結局稱號＋全通關摘要
  const r25 = clearStages(storage, STORY_STAGES.slice(20, 25));
  assert.deepEqual(r25.newTitles.map((t) => t.title), ['潮汐圖書館的讀者']);
  const r30 = clearStages(storage, STORY_STAGES.slice(25));
  assert.equal(r30.clearedCount, 30);
  assert.deepEqual(r30.newTitles.map((t) => t.title), ['第九色的命名者']);
  progress = loadStoryProgress(storage);
  assert.equal(nextStoryStage(progress), null);
  assert.match(storySummary(progress).text, /全通關（30\/30）・稱號「第九色的命名者」/);
  assert.equal(storyTitles(progress).current.title, '第九色的命名者');
  assert.deepEqual(STORY_TITLES.map((t) => t.target), [1, 5, 10, 15, 20, 25, 30]);
  // 成就系統同步擴充 25/30，story-20 文案改為第二部（不再是全部）
  const ach25 = computeAchievements({ storyCleared: 25 });
  assert.equal(ach25.achievements.find((a) => a.id === 'story-25').unlocked, true);
  assert.equal(ach25.achievements.find((a) => a.id === 'story-30').unlocked, false);
  const ach30 = computeAchievements({ storyCleared: 30 });
  assert.equal(ach30.achievements.find((a) => a.id === 'story-30').unlocked, true);
  assert.equal(ach30.achievements.find((a) => a.id === 'story-30').title, '第九色的命名者');
  assert.match(ach30.achievements.find((a) => a.id === 'story-20').desc, /第二部 20 關/);
  ok('依序解鎖（第三部需通第二部）/分部進度/結局稱號與成就 25・30');
}

// ---------- 3. 第三部特殊條件套用＋進度延續既有儲存/雲端同步 ----------
{
  const game = {
    players: [{ life: 5, reserve: 4 }, { life: 5, reserve: 4 }],
    log: [], winner: null, turnNumber: 1,
    _endGame(w, reason) { this.winner = w; this.log.push({ type: 'game-end', winner: w, reason }); },
  };
  const applied = applyStoryScenario(game, STORY_STAGES[29]);
  assert.equal(game.players[0].life, 4);
  assert.equal(game.players[1].life, 8);
  assert.equal(game.players[0].reserve, 4, '最終關玩家無儲備加成');
  assert.equal(game.players[1].reserve, 6);
  assert.equal(applied.opponentLife, 8);
  game.turnNumber = 25;
  assert.equal(checkStoryTurnLimit(game, STORY_STAGES[29]), true, '超過 24 回合判定落敗');

  // 舊進度（通關 20 關）延續：第三部直接解鎖，export/merge 還原 21~30
  const deviceA = fakeStorage();
  clearStages(deviceA, STORY_STAGES.slice(0, 23), { deckName: 'A 牌組' });
  const payload = exportProfilePayload(deviceA);
  assert.equal(Object.keys(payload.storyProgress.cleared).length, 23, 'export 含第三部進度');
  const deviceB = fakeStorage();
  const stats = mergeRemoteProfile(payload, deviceB);
  assert.equal(stats.storyClearedTotal, 23);
  const progressB = loadStoryProgress(deviceB);
  assert.equal(storyClearedCount(progressB), 23);
  assert.equal(isStoryStageUnlocked('story-24', progressB), true, '還原後第三部解鎖狀態正確');
  assert.equal(nextStoryStage(progressB).id, 'story-24');
  assert.equal(storyTitles(progressB).current.title, '第八色的守燈人');
  ok('第三部特殊條件套用/回合上限＋進度延續儲存與雲端同步還原');
}

// ---------- 4. 賽季獎勵表與跨月結算發放（防重複） ----------
{
  // 獎勵點數隨段位遞增、榮譽稱號齊全
  const tiers = ['bronze', 'silver', 'gold', 'platinum', 'diamond', 'master'];
  for (let i = 0; i < tiers.length; i++) {
    const r = SEASON_REWARDS[tiers[i]];
    assert.ok(r.badge && r.title && r.honorTitle && r.points > 0, `${tiers[i]} 獎勵齊全`);
    if (i > 0) assert.ok(r.points > SEASON_REWARDS[tiers[i - 1]].points, '點數隨段位遞增');
  }
  assert.equal(seasonRewardFor(450).points, 50);
  assert.equal(seasonRewardFor(450).honorTitle, '黃金騎士');

  const storage = fakeStorage();
  // 2026-12 當月最高 450（黃金），同月不發放
  let r = recordSeasonRating({ rating: 450, now: new Date(2026, 11, 15) }, storage);
  assert.equal(r.settled, null);
  assert.deepEqual(r.newlyGranted, []);
  assert.equal(seasonRewardTotals(r.state).badgePoints, 0);
  r = recordSeasonRating({ rating: 400, now: new Date(2026, 11, 20) }, storage);
  assert.equal(r.state.current.peakRating, 450, '峰值不因掉分下降');

  // 跨月（2027-01）第一次開啟：結算 12 月並發放黃金獎勵 50 點
  r = recordSeasonRating({ rating: 405, now: new Date(2027, 0, 2) }, storage);
  assert.equal(r.settled.seasonKey, '2026-12');
  assert.equal(r.settled.tierId, 'gold');
  assert.equal(r.settled.rewardPoints, 50);
  assert.equal(r.newlyGranted.length, 1, '跨月結算發放一次');
  assert.equal(r.newlyGranted[0].points, 50);
  assert.equal(r.newlyGranted[0].honorTitle, '黃金騎士');
  assert.equal(seasonRewardTotals(r.state).badgePoints, 50);
  assert.match(seasonSettlementText(r.settled), /＋50 徽章點數/);
  assert.match(seasonSettlementText(r.settled), /榮譽稱號「黃金騎士」/);

  // 防重複：重複開啟/結算、確認提示、單獨呼叫發放都不重發
  r = recordSeasonRating({ rating: 405, now: new Date(2027, 0, 3) }, storage);
  assert.equal(r.settled, null);
  assert.deepEqual(r.newlyGranted, [], '重複開啟不重複發放');
  acknowledgeSeasonSettlement(storage);
  const issued = issueSeasonRewards(storage, new Date(2027, 0, 4));
  assert.deepEqual(issued.newlyGranted, [], '確認後不重複發放');
  assert.equal(issued.badgePoints, 50);
  assert.equal(loadSeasonState(storage).grants.length, 1);

  // 1 月衝到 850（鑽石），2 月結算再發 120，累計 170、共 2 季
  recordSeasonRating({ rating: 850, now: new Date(2027, 0, 20) }, storage);
  r = recordSeasonRating({ rating: 800, now: new Date(2027, 1, 1) }, storage);
  assert.equal(r.settled.tierId, 'diamond');
  assert.equal(r.newlyGranted.length, 1);
  assert.equal(r.newlyGranted[0].points, 120);
  const totals = seasonRewardTotals(r.state);
  assert.equal(totals.badgePoints, 170, '徽章點數累計');
  assert.equal(totals.settlements, 2);
  assert.equal(totals.best.seasonKey, '2027-01', '歷季最佳為鑽石季');

  // 歷史段位牆資料：新到舊、逐季段位/點數/榮譽稱號、最佳標記
  const sum = seasonSummary(r.state, { rating: 800, now: new Date(2027, 1, 15) });
  assert.equal(sum.badgePoints, 170);
  assert.equal(sum.settlements, 2);
  assert.deepEqual(sum.historyWall.map((h) => h.seasonKey), ['2027-01', '2026-12']);
  assert.deepEqual(sum.historyWall.map((h) => [h.tierLabel, h.rewardPoints, h.granted, h.isBest]),
    [['鑽石', 120, true, true], ['黃金', 50, true, false]]);
  assert.match(sum.historyWall[0].label, /2027 年 1 月賽季/);
  assert.equal(sum.reward.points, 120, '本月預計獎勵含點數');
  // 賽季成就指標
  const ach = computeAchievements({ seasonSettlements: totals.settlements, seasonBadgePoints: totals.badgePoints });
  assert.equal(ach.achievements.find((a) => a.id === 'season-1').unlocked, true);
  assert.equal(ach.achievements.find((a) => a.id === 'season-points-100').unlocked, true);
  assert.equal(ach.achievements.find((a) => a.id === 'season-points-300').unlocked, false);
  ok('跨月結算發放（依最高段位點數/榮譽稱號）＋防重複發放＋歷史段位牆資料');
}

// ---------- 5. 舊資料補發/帳本清理/雲端還原重建不重複 ----------
{
  // 舊版狀態（批次18 以前：有 history、無 grants）→ 補發一次，之後不重發
  const legacy = fakeStorage();
  legacy.setItem(SEASON_KEY, JSON.stringify({
    current: { seasonKey: '2027-01', peakRating: 300, lastRating: 300, updatedAt: 1 },
    history: [{ seasonKey: '2026-11', peakRating: 250, settledAt: 1000 }],
    pending: null, acknowledgedKeys: ['2026-11'],
  }));
  let issued = issueSeasonRewards(legacy, new Date(2027, 0, 5));
  assert.equal(issued.newlyGranted.length, 1, '舊歷史結算補發一次');
  assert.equal(issued.newlyGranted[0].points, 25, '白銀 25 點');
  issued = issueSeasonRewards(legacy, new Date(2027, 0, 6));
  assert.deepEqual(issued.newlyGranted, [], '補發後不重發');
  assert.equal(issued.badgePoints, 25);

  // 帳本清理：重複 grant 去重、點數竄改以結算推導為準、幽靈 grant 丟棄
  const tampered = sanitizeSeasonState({
    current: null,
    history: [{ seasonKey: '2026-11', peakRating: 250, settledAt: 1000 }],
    pending: null, acknowledgedKeys: [],
    grants: [
      { seasonKey: '2026-11', points: 9999, grantedAt: 2000 },
      { seasonKey: '2026-11', points: 9999, grantedAt: 3000 },
      { seasonKey: '2026-10', points: 9999, grantedAt: 2000 },
      { seasonKey: 'bogus', points: 9999 },
    ],
  });
  assert.equal(tampered.grants.length, 1, '重複/幽靈 grant 清理');
  assert.equal(tampered.grants[0].points, 25, '點數由結算推導，不採信竄改值');
  assert.equal(seasonRewardTotals(tampered).badgePoints, 25);
  assert.deepEqual(sanitizeSeasonState(null).grants, [], '空狀態含空帳本');

  // 同步形狀不變（舊裝置相容）：payload 不帶 grants，
  // 還原時由 history 重建帳本，點數一致且不重複發放。
  const deviceA = fakeStorage();
  recordSeasonRating({ rating: 650, now: new Date(2026, 11, 10) }, deviceA);
  recordSeasonRating({ rating: 600, now: new Date(2027, 0, 2) }, deviceA); // 結算白金 80 點
  const payload = seasonSyncPayload(loadSeasonState(deviceA));
  assert.deepEqual(Object.keys(payload).sort(),
    ['acknowledgedKeys', 'current', 'history', 'pendingKey'], '同步形狀不變');
  const restored = seasonStateFromSync(payload);
  assert.equal(seasonRewardTotals(restored).badgePoints, 80, '還原重建帳本點數一致');
  assert.equal(restored.grants.length, 1);

  // 經 profile 同步碼還原到新裝置：賽季點數與故事進度都在，不重複發放
  clearStages(deviceA, STORY_STAGES.slice(0, 21));
  const deviceB = fakeStorage();
  mergeRemoteProfile(exportProfilePayload(deviceA), deviceB);
  assert.equal(seasonRewardTotals(loadSeasonState(deviceB)).badgePoints, 80);
  assert.equal(storyClearedCount(loadStoryProgress(deviceB)), 21);
  const reissued = issueSeasonRewards(deviceB, new Date(2027, 0, 10));
  assert.deepEqual(reissued.newlyGranted, [], '雲端還原後不重複發放');
  assert.equal(reissued.badgePoints, 80);
  ok('舊資料補發一次/帳本去重防竄改/同步形狀不變與還原重建不重複');
}

// ---------- 6. UI 接線（靜態檢查，比照既有批次風格） ----------
{
  const playUI = read('client/js/playUI.js');
  assert.match(playUI, /第三部《第九色》/, '故事列表顯示第三部');
  assert.match(playUI, /第九色的命名者/, '故事說明含結局稱號');
  assert.match(playUI, /part\.unlockHint/, '分部鎖定提示依分部顯示（通關第二部後解鎖）');
  const statsUI = read('client/js/statsUI.js');
  assert.match(statsUI, /歷史段位牆/, '戰績頁有歷史段位牆');
  assert.match(statsUI, /historyWall/, '段位牆用 seasonSummary 資料');
  assert.match(statsUI, /累計徽章點數/, '顯示徽章點數累計');
  assert.match(statsUI, /seasonBadgePoints/, '成就接賽季徽章點數指標');
  const css = read('client/css/style.css');
  assert.match(css, /\.season-wall-card/, '段位牆樣式');
  ok('playUI 第三部列表與 statsUI 段位牆/成就接線（靜態檢查）');
}

console.log(`\ntest-improvements18-story: ${passed} 組全過`);
