// 改進批次11（UI/同步/大廳/模擬/教學）測試：賽季與成就雲端同步、
// 大廳聊天檢舉/靜音/歷史持久化、牌組模擬對打、教學第三章、SW v13。
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

import {
  sanitizeProfile, mergeProfiles, sanitizeSeasonSync, mergeSeasonSync,
  sanitizeAchievementsSeen,
} from '../../shared/engine/profileSync.js';
import {
  loadSeasonState, recordSeasonRating, acknowledgeSeasonSettlement,
  seasonSyncPayload, seasonStateFromSync, replaceSeasonState,
} from '../../client/js/season.js';
import { loadSeenAchievements, markAchievementsSeen, computeAchievements } from '../../client/js/achievements.js';
import { exportProfilePayload, mergeRemoteProfile } from '../../client/js/profile.js';
import {
  toggleMutedNickname, isLobbyMessageMuted, loadMutedNicknames, saveMutedNicknames,
  LOBBY_REPORT_HIDE_THRESHOLD,
} from '../../shared/engine/chat.js';
import { LobbyChatStore, reporterHash } from '../src/lobbyChatStore.js';
import {
  pickSimOpponents, simulateOneGame, summarizeSimResults, simSummaryText,
  runDeckSimulation, DECK_SIM_GAMES,
} from '../../client/js/deckSim.js';
import {
  CHAPTER3_LESSONS, gradeChapter3Answer, loadChapter3Progress, markChapter3LessonDone,
} from '../../client/js/tutorialChapter3.js';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { APP_VERSION } from '../../client/js/pwa.js';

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

// 1. 賽季同步清理與合併（峰值取高、已確認不重跳、舊賽季併入歷史）
{
  const a = sanitizeSeasonSync({
    current: { seasonKey: '2026-12', peakRating: 500, lastRating: 450, updatedAt: 100 },
    history: [{ seasonKey: '2026-11', peakRating: 300, settledAt: 50 }],
    pendingKey: '2026-11', acknowledgedKeys: ['bad', '2026-10'],
  });
  assert.equal(a.pendingKey, '2026-11');
  assert.deepEqual(a.acknowledgedKeys, ['2026-10']);
  const b = sanitizeSeasonSync({
    current: { seasonKey: '2026-12', peakRating: 650, lastRating: 600, updatedAt: 200 },
    acknowledgedKeys: ['2026-11'],
  });
  const merged = mergeSeasonSync(a, b);
  assert.equal(merged.current.peakRating, 650, '峰值取高');
  assert.equal(merged.current.lastRating, 600, 'lastRating 取較新');
  assert.equal(merged.pendingKey, null, '任一裝置確認過不再跳提示');
  assert.equal(merged.history[0].peakRating, 300);
  // 跨月：新賽季 current、舊賽季峰值進 history 不遺失
  const c = mergeSeasonSync(a, { current: { seasonKey: '2027-01', peakRating: 520, lastRating: 520, updatedAt: 300 } });
  assert.equal(c.current.seasonKey, '2027-01');
  assert.equal(c.history.find((h) => h.seasonKey === '2026-12').peakRating, 500);
  // 空裝置不洗掉雲端峰值
  assert.equal(mergeSeasonSync({}, a).current.peakRating, 500);
  ok('賽季同步清理/合併（峰值取高/已確認/跨月）');
}

// 2. 成就已看過同步（聯集、壞 id 丟棄）＋ profile 整包合併
{
  assert.deepEqual(sanitizeAchievementsSeen(['wins-10', 'BAD ID!', 'wins-10', 42]), ['wins-10']);
  const local = sanitizeProfile({ achievementsSeen: ['wins-10'] });
  const remote = sanitizeProfile({ achievementsSeen: ['wins-50', 'first-win'] });
  const { profile, stats } = mergeProfiles(local, remote);
  assert.deepEqual(profile.achievementsSeen, ['first-win', 'wins-10', 'wins-50']);
  assert.equal(stats.achievementsSeenAdded, 2);
  ok('成就已看過聯集合併');
}

// 3. 本機 profile 匯出/合併寫回（含賽季與成就）
{
  const storage = fakeStorage();
  recordSeasonRating({ rating: 480, now: new Date(2026, 10, 15) }, storage);
  recordSeasonRating({ rating: 430, now: new Date(2026, 11, 3) }, storage); // 跨月結算 11 月
  assert.equal(loadSeasonState(storage).pending.seasonKey, '2026-11');
  markAchievementsSeen(computeAchievements({ records: [{ result: 'win', finishedAt: '2026-12-01T00:00:00Z' }] }).achievements, storage);
  const payload = exportProfilePayload(storage);
  assert.equal(payload.season.current.seasonKey, '2026-12');
  assert.equal(payload.season.history[0].peakRating, 480);
  assert.ok(payload.achievementsSeen.includes('first-win'));
  // 換裝置：空 storage 合併雲端 payload 後還原
  const fresh = fakeStorage();
  mergeRemoteProfile(payload, fresh);
  assert.equal(loadSeasonState(fresh).history[0].peakRating, 480);
  assert.equal(loadSeasonState(fresh).pending.seasonKey, '2026-11', '未確認結算在新裝置提示');
  assert.ok(loadSeenAchievements(fresh).has('first-win'));
  // 新裝置確認後同步回舊裝置，不再跳提示
  acknowledgeSeasonSettlement(fresh);
  mergeRemoteProfile(exportProfilePayload(fresh), storage);
  assert.equal(loadSeasonState(storage).pending, null, '已確認傳播回舊裝置');
  // season 形狀互轉冪等
  const round = seasonStateFromSync(seasonSyncPayload(loadSeasonState(storage)));
  assert.equal(round.current.seasonKey, '2026-12');
  replaceSeasonState(round, fakeStorage());
  ok('本機 profile 賽季/成就匯出與換裝置還原');
}

// 4. 大廳靜音（本機暱稱清單、自己訊息不靜音）
{
  const storage = fakeStorage();
  let muted = toggleMutedNickname([], '吵鬧君');
  muted = saveMutedNicknames(muted, storage);
  assert.deepEqual(loadMutedNicknames(storage), ['吵鬧君']);
  assert.equal(isLobbyMessageMuted({ nickname: '吵鬧君', text: 'x' }, muted, '我'), true);
  assert.equal(isLobbyMessageMuted({ nickname: '吵鬧君', text: 'x' }, muted, '吵鬧君'), false, '自己不靜音');
  assert.equal(isLobbyMessageMuted({ nickname: '別人', text: 'x' }, muted, '我'), false);
  assert.deepEqual(toggleMutedNickname(muted, '吵鬧君'), [], '再按解除');
  ok('大廳靜音切換/持久化/自己不靜音');
}

// 5. 大廳歷史持久化與檢舉自動隱藏（檔案、重載、去重、門檻）
{
  const dir = mkdtempSync(join(tmpdir(), 'bs-lobby-'));
  const file = join(dir, 'lobby-chat.json');
  try {
    const store = new LobbyChatStore(file);
    store.addMessage({ id: 'm1', nickname: '甲', text: '哈囉', at: 1000 });
    store.addMessage({ id: 'm2', nickname: '乙', text: '廣告廣告', at: 2000 });
    // 重載檔案：歷史還在
    const reloaded = new LobbyChatStore(file);
    assert.equal(reloaded.history.length, 2, '歷史檔案持久化');
    // 檢舉去重：同一檢舉者不重複計數
    const r1 = reloaded.report('m2', reporterHash('1.1.1.1', '丙'), '廣告');
    assert.equal(r1.reportCount, 1);
    assert.equal(reloaded.report('m2', reporterHash('1.1.1.1', '丙')).duplicate, true);
    assert.equal(reloaded.report('m2', reporterHash('2.2.2.2', '丁')).hidden, false);
    const r3 = reloaded.report('m2', reporterHash('3.3.3.3', '戊'));
    assert.equal(r3.reportCount, LOBBY_REPORT_HIDE_THRESHOLD);
    assert.equal(r3.hidden, true, '達門檻自動隱藏');
    assert.equal(reloaded.history.some((m) => m.id === 'm2'), false);
    assert.equal(new LobbyChatStore(file).history.length, 1, '隱藏結果持久化');
    assert.equal(reloaded.report('不存在', 'x').ok, false);
    assert.notEqual(reporterHash('1.1.1.1', '丙'), reporterHash('1.1.1.1', '丁'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  ok('大廳歷史持久化/檢舉去重/門檻隱藏');
}

// 6. 牌組模擬對打（對手輪替、先後攻交替、彙總、真跑 20 場）
{
  const startersData = JSON.parse(read('shared/data/starters.json'));
  const db = createCardDatabase({
    cardsData: { cards: [...JSON.parse(read('shared/data/cards.json')).cards, ...JSON.parse(read('shared/data/cards-supplement.json')).cards] },
    setsData: JSON.parse(read('shared/data/sets.json')),
    banlistData: JSON.parse(read('shared/data/banlist.json')),
    symbolsData: JSON.parse(read('shared/data/symbols.json')),
  });
  const deck = startersData.starters.find((s) => s.format === 'standard') || startersData.starters[0];
  const opponents = pickSimOpponents(deck, startersData.starters, DECK_SIM_GAMES);
  assert.equal(opponents.length, 20);
  assert.ok(opponents.every((o) => o.format === deck.format || !startersData.starters.some((s) => s.format === deck.format && s.id !== deck.id)));
  const one = simulateOneGame(deck, opponents[0], db, { myIndex: 0, seed: 42 });
  assert.ok(['win', 'loss', null].includes(one.winner));
  assert.ok(one.turns > 0);
  const summary = summarizeSimResults([
    { winner: 'win', turns: 8, opponentName: 'A', wentFirst: true },
    { winner: 'loss', turns: 10, opponentName: 'A', wentFirst: false },
    { winner: 'win', turns: 6, opponentName: 'B', wentFirst: true },
    { winner: null, turns: 30, opponentName: 'B', wentFirst: false },
  ]);
  assert.equal(summary.wins, 2);
  assert.equal(summary.winRate, 0.5);
  assert.equal(summary.firstWinRate, 1);
  assert.match(simSummaryText(summary), /估計勝率 50%/);
  let progress = 0;
  const { results, summary: full } = await runDeckSimulation(deck, startersData.starters, db, {
    seedBase: 1000, onProgress: (done) => { progress = done; },
  });
  assert.equal(results.length, 20);
  assert.equal(progress, 20);
  assert.equal(results.filter((r) => r.wentFirst).length, 10, '先後攻各半');
  assert.ok(full.wins + full.losses + full.draws === 20);
  console.log(`  模擬實跑：${simSummaryText(full)}`);
  ok('牌組模擬對打 20 場（輪替/交替/彙總）');
}

// 7. 教學第三章（課程完整、批改、進度）
{
  assert.equal(CHAPTER3_LESSONS.length, 5);
  for (const lesson of CHAPTER3_LESSONS) {
    assert.ok(lesson.title && lesson.body && lesson.quiz.question && lesson.quiz.explain);
    assert.ok(lesson.quiz.choices.length >= 3);
    assert.ok(lesson.quiz.answer >= 0 && lesson.quiz.answer < lesson.quiz.choices.length);
    assert.equal(gradeChapter3Answer(lesson.id, lesson.quiz.answer).correct, true);
    assert.equal(gradeChapter3Answer(lesson.id, (lesson.quiz.answer + 1) % lesson.quiz.choices.length).correct, false);
  }
  assert.equal(gradeChapter3Answer('不存在', 0).correct, false);
  const storage = fakeStorage();
  markChapter3LessonDone(CHAPTER3_LESSONS[0].id, storage);
  markChapter3LessonDone(CHAPTER3_LESSONS[0].id, storage);
  assert.deepEqual(loadChapter3Progress(storage), [CHAPTER3_LESSONS[0].id]);
  ok('教學第三章課程/批改/進度');
}

// 8. UI 接線與版本（靜態稽核）
{
  assert.equal(APP_VERSION, 'v109-improvements107');
  const sw = read('client/sw.js');
  assert.match(sw, /bs-shell-v109/);
  assert.match(sw, /deckSim\.js/);
  assert.match(sw, /tutorialChapter3\.js/);
  assert.match(read('client/js/deckUI.js'), /deck-sim-btn/);
  assert.match(read('client/js/playUI.js'), /tutorial-ch3-btn/);
  assert.match(read('client/js/playUI.js'), /data-report/);
  assert.match(read('server/src/index.js'), /lobby_chat_report/);
  assert.match(read('server/src/index.js'), /LOBBY_CHAT_FILE/);
  ok('UI 接線/SW v13/版本號');
}

console.log(`\ntest-improvements11-ui: ${passed} passed`);
