// 改進批次23 子任務B（client 模組）測試：
// 1. 故事外傳挑戰關卡 story-x1~x5：資料合法/goal 五型別/解鎖鏈
//    （x1 需 story-30）/goal 判定（五型別＋deck-out 實際引擎理由）/
//    只有 won&&goalMet 才記錄/正傳計數不受影響/雲端寫回保留本機外傳
// 2. 牌組模擬批次報告：對手挑選（同賽制正式預組、排除自己）、真跑
//    矩陣小場數、摘要文字、版面純函式（顏色分級邊界/勝率條/空矩陣）
// 3. 個人名片分享圖：版面純函式（缺值/截斷/成就上限12/故事進度）、
//    假 ctx 繪製、假 document 產 PNG、檔名清理
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  STORY_STAGES, STORY_SIDE_STAGES, loadStoryProgress, cleanStoryProgress,
  replaceStoryProgress, storyStageById, allStoryStageById,
  storySideStageById, isStoryStageUnlocked, isStorySideUnlocked,
  storyClearedCount, storySideClearedCount, storySideProgress,
  evaluateStorySideGoal, recordStoryResult, recordStorySideResult,
  storySpecialText,
} from '../../client/js/story.js';
import {
  runDeckSimMatrix, pickSimMatrixOpponents, simMatrixText,
  buildSimMatrixLayout, simWinRateColor, simWinRateGrade,
  SIM_MATRIX_COLORS,
} from '../../client/js/deckSim.js';
import {
  buildProfileCardLayout, drawProfileCard, createProfileCardPng,
  profileCardFilename, PROFILE_CARD_WIDTH,
} from '../../client/js/profileCardShare.js';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const read = (rel) => readFileSync(join(root, rel), 'utf-8');
const starters = JSON.parse(read('shared/data/starters.json')).starters;
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    map,
  };
}
const progressWith = (...ids) => ({
  cleared: Object.fromEntries(ids.map((id) => [id, { attempts: 1 }])),
  updatedAt: 0,
});

// ---------- 1a. 外傳關卡資料合法 ----------
{
  assert.equal(STORY_SIDE_STAGES.length, 5);
  assert.deepEqual(STORY_SIDE_STAGES.map((s) => s.id),
    ['story-x1', 'story-x2', 'story-x3', 'story-x4', 'story-x5']);
  assert.deepEqual(STORY_SIDE_STAGES.map((s) => s.goal.type),
    ['minLife', 'maxTurns', 'noLifeLoss', 'deckOut', 'lowLifeComeback'],
    '五關 goal 型別各不相同');
  const starterIds = new Set(starters.map((d) => d.id));
  for (const stage of STORY_SIDE_STAGES) {
    assert.ok(starterIds.has(stage.opponentDeckId),
      `${stage.id} 對手預組 ${stage.opponentDeckId} 存在`);
    assert.match(stage.opponentDeckId, /^ETR-/, `${stage.id} 用永恆預組`);
    assert.ok(stage.chapter && stage.title && stage.opponentName);
    assert.ok(stage.intro.length > 20 && stage.outro.length > 20
      && stage.hint.length > 10, `${stage.id} 有原創劇情/結尾/提示`);
    assert.equal(stage.difficulty, 'hard');
    assert.ok(stage.goalText && stage.goalText.length > 5, `${stage.id} 有 goalText`);
    for (const key of Object.keys(stage.special || {})) {
      assert.ok(['playerLife', 'opponentLife', 'playerReserveBonus',
        'opponentReserveBonus', 'turnLimit'].includes(key),
      `${stage.id} special 欄位 ${key} 為既有欄位`);
    }
    assert.match(storySpecialText(stage), /特殊勝利條件/,
      `${stage.id} 特殊條件文字含 goalText`);
  }
  // 查詢：storyStageById 正傳＋外傳都查得到（playUI 套 special 用）
  assert.equal(storyStageById('story-1').id, 'story-1');
  assert.equal(storyStageById('story-x3').id, 'story-x3');
  assert.equal(allStoryStageById('story-x5').goal.type, 'lowLifeComeback');
  assert.equal(storySideStageById('story-1'), null, '外傳查詢不含正傳');
  assert.equal(storyStageById('story-x9'), null);
  ok('外傳 5 關資料合法（goal 五型別/預組存在/查詢分流）');
}

// ---------- 1b. 外傳解鎖鏈 ----------
{
  const none = progressWith();
  assert.equal(isStorySideUnlocked('story-x1', none), false, '未通正傳 x1 鎖定');
  assert.equal(storySideProgress(none).unlocked, false);
  const mainDone = progressWith('story-30');
  assert.equal(isStorySideUnlocked('story-x1', mainDone), true, '通 story-30 解鎖 x1');
  assert.equal(isStorySideUnlocked('story-x2', mainDone), false, 'x2 需先通 x1');
  assert.equal(isStorySideUnlocked(STORY_SIDE_STAGES[0], mainDone), true, '物件形狀');
  assert.equal(isStorySideUnlocked(0, mainDone), true, '序號形狀');
  assert.equal(isStoryStageUnlocked('story-x1', mainDone), true,
    'isStoryStageUnlocked 對外傳 id 走外傳規則');
  const x1Done = progressWith('story-30', 'story-x1');
  assert.equal(isStorySideUnlocked('story-x2', x1Done), true);
  assert.equal(isStorySideUnlocked('story-x9', x1Done), false, '未知關卡不解鎖');
  const sp = storySideProgress(x1Done);
  assert.equal(sp.stages.length, 5);
  assert.equal(sp.clearedCount, 1);
  assert.equal(sp.total, 5);
  assert.equal(sp.unlocked, true);
  assert.equal(sp.unlockedCount, 2);
  assert.equal(sp.completed, false);
  assert.equal(sp.nextStage.id, 'story-x2');
  // 正傳計數/成就口徑不受外傳影響
  const all = progressWith(...STORY_STAGES.map((s) => s.id),
    ...STORY_SIDE_STAGES.map((s) => s.id));
  assert.equal(storyClearedCount(all), 30, 'storyClearedCount 只計正傳');
  assert.equal(storySideClearedCount(all), 5);
  assert.equal(storySideProgress(all).completed, true);
  ok('外傳解鎖鏈（x1 需 story-30、依序解鎖、正傳計數不變）');
}

// ---------- 1c. goal 判定五型別 ----------
{
  const [x1, x2, x3, x4, x5] = STORY_SIDE_STAGES;
  const game = (over = {}) => ({
    winner: 0, turnNumber: 10,
    players: [{ life: 5 }, { life: 0 }], log: [], ...over,
  });
  // minLife 3
  assert.equal(evaluateStorySideGoal(x1, game({ players: [{ life: 3 }, { life: 0 }] })).met, true);
  assert.equal(evaluateStorySideGoal(x1, game({ players: [{ life: 2 }, { life: 0 }] })).met, false);
  // maxTurns 14
  assert.equal(evaluateStorySideGoal(x2, game({ turnNumber: 14 })).met, true);
  assert.equal(evaluateStorySideGoal(x2, game({ turnNumber: 15 })).met, false);
  // noLifeLoss（起始 5）
  assert.equal(evaluateStorySideGoal(x3, game({ players: [{ life: 5 }, { life: 0 }] })).met, true);
  assert.equal(evaluateStorySideGoal(x3, game({ players: [{ life: 6 }, { life: 0 }] })).met, true,
    '回復超過起始也算無傷（>= 起始）');
  assert.equal(evaluateStorySideGoal(x3, game({ players: [{ life: 4 }, { life: 0 }] })).met, false);
  // deckOut：引擎實際結束理由字串（game.js nextStep）
  const deckOutGame = game({
    players: [{ life: 4 }, { life: 8 }],
    log: [{ type: 'game-end', winner: 0, reason: '開始步驟時牌組為0張（deck-out）' }],
  });
  assert.equal(evaluateStorySideGoal(x4, deckOutGame).met, true, 'deck-out 理由命中');
  assert.equal(evaluateStorySideGoal(x4, game({
    log: [{ type: 'game-end', winner: 0, reason: '對手生命核心歸零' }],
  })).met, false, '生命歸零不算 deckOut');
  assert.equal(evaluateStorySideGoal(x4, game({ endReason: '對手牌庫抽乾' })).met, true,
    'endReason 欄位也判定');
  // lowLifeComeback 1（x5 起始生命 3）
  assert.equal(evaluateStorySideGoal('story-x5',
    game({ players: [{ life: 1 }, { life: 0 }] })).met, true, 'id 形狀可傳');
  assert.equal(evaluateStorySideGoal(x5, game({ players: [{ life: 2 }, { life: 0 }] })).met, false);
  // 未獲勝/未結束/壞輸入
  assert.equal(evaluateStorySideGoal(x1, game({ winner: 1 })).met, false);
  assert.equal(evaluateStorySideGoal(x1, game({ winner: null })).met, false);
  assert.equal(evaluateStorySideGoal(null, game()).met, false);
  assert.equal(evaluateStorySideGoal(x1, null).met, false);
  assert.match(evaluateStorySideGoal(x1, game({ players: [{ life: 2 }, { life: 0 }] })).reason,
    /未達至少 3 格/, 'reason 白話含實際數字');
  ok('外傳 goal 判定（五型別/邊界/deck-out 引擎理由/未獲勝）');
}

// ---------- 1d. 外傳記錄（只有 won&&goalMet 才通關） ----------
{
  const storage = fakeStorage();
  // 只贏沒達成 goal：不記錄
  let r = recordStorySideResult('story-x1',
    { won: true, goalMet: false, turns: 12, deckName: '測試牌組' }, storage);
  assert.equal(r.recorded, false);
  assert.equal(r.clearedCount, 0);
  assert.equal(loadStoryProgress(storage).cleared['story-x1'], undefined);
  // 落敗但 goalMet：不記錄
  r = recordStorySideResult('story-x1', { won: false, goalMet: true }, storage);
  assert.equal(r.recorded, false);
  // won&&goalMet：記錄，且最佳回合取少
  r = recordStorySideResult('story-x1',
    { won: true, goalMet: true, turns: 12, deckName: '甲牌組' }, storage);
  assert.equal(r.recorded, true);
  assert.equal(r.firstClear, true);
  assert.equal(r.sideClearedCount, 1);
  assert.equal(r.storyClearedCount, 0, '正傳計數不被外傳灌水');
  r = recordStorySideResult('story-x1',
    { won: true, goalMet: true, turns: 9, deckName: '乙牌組' }, storage);
  assert.equal(r.firstClear, false);
  assert.equal(loadStoryProgress(storage).cleared['story-x1'].turns, 9);
  assert.equal(loadStoryProgress(storage).cleared['story-x1'].deckName, '乙牌組');
  // 用 game 推導 won/goalMet/turns
  r = recordStorySideResult('story-x2', {
    game: { winner: 0, turnNumber: 11, players: [{ life: 2 }, { life: 0 }], log: [] },
  }, storage);
  assert.equal(r.recorded, true, 'game 推導 goalMet（11<=14）');
  assert.equal(loadStoryProgress(storage).cleared['story-x2'].turns, 11);
  r = recordStorySideResult('story-x3', {
    game: { winner: 0, turnNumber: 20, players: [{ life: 4 }, { life: 0 }], log: [] },
  }, storage);
  assert.equal(r.recorded, false, 'game 推導未達 goal 不記錄');
  assert.match(r.goalReason, /不是無傷/);
  // 正傳 recordStoryResult 不接受外傳 id（防繞過 goal）
  const main = recordStoryResult('story-x4', { won: true, turns: 30 }, storage);
  assert.equal(main.firstClear, false);
  assert.equal(loadStoryProgress(storage).cleared['story-x4'], undefined);
  // cleanStoryProgress 接受外傳 id、丟棄未知 id
  const cleaned = cleanStoryProgress({
    cleared: { 'story-x1': { turns: 9 }, 'story-99': { turns: 1 }, bogus: {} },
    updatedAt: 5,
  });
  assert.deepEqual(Object.keys(cleaned.cleared), ['story-x1']);
  ok('外傳記錄（won&&goalMet 才通關/最佳回合/game 推導/正傳防繞過）');
}

// ---------- 1e. 雲端寫回保留本機外傳（不同步雲端限制的本機保護） ----------
{
  const storage = fakeStorage();
  recordStorySideResult('story-x1', { won: true, goalMet: true, turns: 10 }, storage);
  // 雲端合併結果只有正傳（profileSync 白名單剝掉外傳）寫回本機
  const replaced = replaceStoryProgress(
    { cleared: { 'story-30': { turns: 15, attempts: 1 } }, updatedAt: 100 }, storage);
  assert.ok(replaced.cleared['story-30'], '正傳寫回');
  assert.ok(replaced.cleared['story-x1'], '本機外傳不被雲端寫回洗掉');
  assert.equal(loadStoryProgress(storage).cleared['story-x1'].turns, 10);
  ok('replaceStoryProgress 保留本機外傳紀錄（雲端不同步外傳）');
}

// ---------- 2a. 矩陣對手挑選 ----------
{
  const stdRed = starters.find((s) => s.id === 'STD-RED');
  const foes = pickSimMatrixOpponents(stdRed, starters);
  assert.equal(foes.length, 8, '批次35：矩陣對手抽樣上限 8 副');
  assert.ok(foes.every((s) => s.format === 'standard' && s.id !== 'STD-RED'
    && /^(STD|ETR)-/.test(s.id)), '同賽制正式預組、排除自己、不含示範預組');
  const etrBlue = starters.find((s) => s.id === 'ETR-BLUE');
  assert.equal(pickSimMatrixOpponents(etrBlue, starters).length, 8);
  assert.ok(pickSimMatrixOpponents(etrBlue, starters)
    .every((s) => s.format === 'eternal'));
  // 自組牌組（無正式 id、有 format）：同賽制正式預組抽樣 8 副
  assert.equal(pickSimMatrixOpponents(
    { id: 'my-deck-1', format: 'standard' }, starters).length, 8);
  ok('矩陣對手挑選（同賽制 STD/ETR、排除自己）');
}

// ---------- 2b. 矩陣真跑（小場數） ----------
{
  const db = createCardDatabase({
    cardsData: { cards: [...JSON.parse(read('shared/data/cards.json')).cards, ...JSON.parse(read('shared/data/cards-supplement.json')).cards] },
    setsData: JSON.parse(read('shared/data/sets.json')),
    banlistData: JSON.parse(read('shared/data/banlist.json')),
    symbolsData: JSON.parse(read('shared/data/symbols.json')),
  });
  const deck = starters.find((s) => s.id === 'STD-RED');
  let progressCalls = 0;
  let lastProgress = null;
  const matrix = await runDeckSimMatrix(deck, starters, db, {
    gamesPerOpponent: 2, seedBase: 23000,
    onProgress: (done, total) => { progressCalls++; lastProgress = [done, total]; },
  });
  assert.equal(matrix.rows.length, 8, '對 8 副同賽制正式預組（抽樣）');
  assert.equal(matrix.totalGames, 16);
  assert.equal(progressCalls, 16);
  assert.deepEqual(lastProgress, [16, 16]);
  for (const row of matrix.rows) {
    assert.equal(row.games, 2);
    assert.equal(row.wins + row.losses + row.draws, 2);
    assert.ok(row.winRate >= 0 && row.winRate <= 1);
    assert.ok(row.avgTurns > 0);
    assert.ok(row.opponentId && row.opponentName);
  }
  assert.equal(matrix.wins + matrix.losses + matrix.draws, 16);
  assert.equal(matrix.winRate, matrix.wins / 16);
  assert.ok(matrix.best.winRate >= matrix.worst.winRate);
  assert.ok(matrix.rows.includes(matrix.best) && matrix.rows.includes(matrix.worst));
  console.log(`  矩陣實跑：${simMatrixText(matrix)}`);
  // 無對手 throw（同 runDeckSimulation 訊息）
  await assert.rejects(
    runDeckSimMatrix(deck, [deck], db, { gamesPerOpponent: 1 }),
    /找不到可用的預組對手/);
  ok('矩陣真跑 10 場（逐對手/進度/best-worst/無對手 throw）');
}

// ---------- 2c. 矩陣摘要與版面（純函式） ----------
{
  const matrix = {
    deckName: '測試紅雲', totalGames: 12, wins: 7, losses: 5, draws: 0,
    winRate: 7 / 12,
    rows: [
      { opponentId: 'STD-GREEN', opponentName: '綠色預組', games: 4, wins: 3, losses: 1, draws: 0, winRate: 0.75, avgTurns: 11.5 },
      { opponentId: 'STD-BLUE', opponentName: '藍色預組', games: 4, wins: 2, losses: 2, draws: 0, winRate: 0.5, avgTurns: 14 },
      { opponentId: 'STD-WHITE', opponentName: '白色預組', games: 4, wins: 2, losses: 2, draws: 0, winRate: 0.5, avgTurns: 13 },
    ],
  };
  matrix.best = matrix.rows[0];
  matrix.worst = matrix.rows[1];
  const text = simMatrixText(matrix);
  assert.match(text, /批次模擬 12 場/);
  assert.match(text, /總勝率 58%/);
  assert.match(text, /最佳對手：綠色預組（75%/);
  assert.match(text, /最難對手：藍色預組（50%/);
  assert.equal(simMatrixText(null), '尚無模擬結果');
  assert.equal(simMatrixText({ rows: [], totalGames: 0 }), '尚無模擬結果');

  // 顏色分級邊界
  assert.equal(simWinRateColor(0.6), SIM_MATRIX_COLORS.good);
  assert.equal(simWinRateColor(0.59), SIM_MATRIX_COLORS.even);
  assert.equal(simWinRateColor(0.45), SIM_MATRIX_COLORS.even);
  assert.equal(simWinRateColor(0.449), SIM_MATRIX_COLORS.bad);
  assert.equal(simWinRateGrade(0.75), '優勢');
  assert.equal(simWinRateGrade(0.5), '均勢');
  assert.equal(simWinRateGrade(0.2), '劣勢');

  const layout = buildSimMatrixLayout(matrix);
  assert.equal(layout.width, 1080);
  assert.match(layout.title, /測試紅雲/);
  assert.equal(layout.rows.length, 3);
  assert.equal(layout.rows[0].color, SIM_MATRIX_COLORS.good);
  assert.equal(layout.rows[0].grade, '優勢');
  assert.equal(layout.rows[0].bar.ratio, 0.75);
  assert.equal(layout.rows[0].bar.fillW, Math.round(layout.rows[0].bar.w * 0.75));
  assert.equal(layout.rows[0].winRateText, '75%');
  assert.equal(layout.rows[0].recordText, '3 勝 1 敗');
  assert.equal(layout.totalRow.opponentName, '總計');
  assert.equal(layout.totalRow.games, 12);
  assert.ok(layout.totalRow.y > layout.rows[2].y, '總計列在最後');
  assert.ok(layout.height > layout.totalRow.y + layout.totalRow.h, '高度容納總計列');
  assert.equal(layout.summaryText, text);
  // 空矩陣/壞輸入不 throw
  const empty = buildSimMatrixLayout(null);
  assert.deepEqual(empty.rows, []);
  assert.equal(empty.totalRow.games, 0);
  assert.ok(empty.height > 0);
  const narrow = buildSimMatrixLayout(matrix, { width: 640 });
  assert.equal(narrow.width, 640);
  assert.ok(narrow.rows[0].bar.w > 0 && narrow.rows[0].bar.x + narrow.rows[0].bar.w <= 640);
  ok('矩陣摘要/版面（顏色邊界/勝率條/總計列/空矩陣/窄寬）');
}

// ---------- 3a. 個人名片版面（純函式） ----------
{
  const achievements = Array.from({ length: 15 }, (_, i) => ({
    icon: '🏆', name: `成就${i + 1}`, unlocked: i < 13,
  }));
  const layout = buildProfileCardLayout({
    nickname: '小鏡', title: '第九色的命名者', rankLabel: '鑽石 III',
    rating: 1520, wins: 60, losses: 40, achievements,
    storyCleared: 30, storyTotal: 30, collectionCount: 1234,
    seasonBestLabel: '2026-12 賽季鑽石', dateLabel: '2026/12/23',
  });
  assert.equal(layout.width, PROFILE_CARD_WIDTH);
  assert.equal(layout.nickname, '小鏡');
  assert.equal(layout.playerTitle, '第九色的命名者');
  assert.equal(layout.winRate, 0.6);
  assert.equal(layout.winRateText, '60%');
  assert.equal(layout.achievements.length, 12, '已解鎖成就最多列 12 個');
  assert.equal(layout.achievementCount, 13);
  assert.equal(layout.totalAchievements, 15);
  assert.equal(layout.story.ratio, 1);
  assert.equal(layout.story.bar.fillW, layout.story.bar.w);
  assert.equal(layout.collectionCount, 1234);
  assert.equal(layout.dateLabel, '2026/12/23');
  assert.equal(layout.stats.length, 4);
  assert.ok(layout.height > layout.footerY, '高度容納頁尾');
  for (const cell of layout.achievements) {
    assert.ok(cell.y + cell.h <= layout.height, '成就格落在高度內');
  }

  // 全缺值不 throw、顯示預設
  const empty = buildProfileCardLayout();
  assert.equal(empty.nickname, '未命名玩家');
  assert.equal(empty.playerTitle, '尚無稱號');
  assert.equal(empty.rankLabel, '未定段位');
  assert.equal(empty.winRate, null);
  assert.equal(empty.winRateText, '—');
  assert.deepEqual(empty.achievements, []);
  assert.equal(empty.story.cleared, null);
  assert.ok(empty.dateLabel.length > 0, '日期預設今天');
  assert.doesNotThrow(() => buildProfileCardLayout(null));
  assert.doesNotThrow(() => buildProfileCardLayout({ achievements: '壞資料' }));

  // 長文字截斷、storyTotal 缺漏以 30 為分母、unlocked 缺漏視為已解鎖
  const long = buildProfileCardLayout({
    nickname: '超'.repeat(40), title: '稱'.repeat(40),
    achievements: [{ icon: '🌈', name: '第一個成就' }],
    storyCleared: 15,
  });
  assert.ok(long.nickname.length <= 20 && long.nickname.endsWith('…'));
  assert.ok(long.playerTitle.length <= 24);
  assert.equal(long.achievements.length, 1);
  assert.equal(long.story.total, 30);
  assert.equal(long.story.ratio, 0.5);
  ok('個人名片版面（完整/缺值預設/截斷/成就上限/故事進度）');
}

// ---------- 3b. 個人名片繪製/PNG/檔名 ----------
{
  const texts = [];
  const fakeCtx = {
    fillStyle: '', font: '', textAlign: '', textBaseline: '',
    fillRect() {},
    fillText(t) { texts.push(String(t)); },
    measureText(t) { return { width: String(t).length * 20 }; },
  };
  const layout = buildProfileCardLayout({
    nickname: '小鏡', title: '點燈人', rankLabel: '白金', rating: 1200,
    wins: 3, losses: 1,
    achievements: [{ icon: '🕯️', name: '點燈人', unlocked: true }],
    storyCleared: 5, storyTotal: 30, collectionCount: 88,
    seasonBestLabel: '白金 I', dateLabel: '2026/12/23',
  });
  assert.equal(drawProfileCard(fakeCtx, layout), layout);
  assert.ok(texts.some((t) => t.includes('小鏡')));
  assert.ok(texts.some((t) => t.includes('已解鎖成就（1 / 1）')));
  assert.ok(texts.some((t) => t.includes('故事模式 5 / 30')));
  assert.ok(texts.some((t) => t.includes('賽季最佳')));
  assert.doesNotThrow(() => drawProfileCard(fakeCtx, buildProfileCardLayout()));

  // 假 document 產 PNG
  let canvasSize = null;
  const fakeDoc = {
    createElement: () => ({
      set width(v) { canvasSize = [v, canvasSize?.[1]]; },
      set height(v) { canvasSize = [canvasSize?.[0], v]; },
      getContext: () => fakeCtx,
      toBlob(cb, type) { cb({ type, size: 123 }); },
    }),
  };
  const { blob, layout: pngLayout } = await createProfileCardPng(
    { nickname: '小鏡' }, { documentRef: fakeDoc });
  assert.equal(blob.type, 'image/png');
  assert.deepEqual(canvasSize, [pngLayout.width, pngLayout.height]);
  await assert.rejects(
    createProfileCardPng({}, { documentRef: null }),
    /此環境不支援產生圖片/);

  assert.equal(profileCardFilename('小鏡'), '小鏡-個人名片.png');
  assert.equal(profileCardFilename('a/b:c*?'), 'abc-個人名片.png');
  assert.equal(profileCardFilename(''), '個人名片.png');
  assert.equal(profileCardFilename(undefined), '個人名片.png');
  ok('個人名片繪製/假 PNG/檔名清理');
}

console.log(`\ntest-improvements23-client: ${passed} 組全過`);
