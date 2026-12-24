// 改進批次20 UI 測試（子任務 B）：
// 1. 限時活動戰績雲端同步：sanitize/merge（同週取 max、首勝取最早、
//    26 週上限、舊 profile 相容）＋ profile.js export/mergeRemote 接線
// 2. 活動成就：指標推導與解鎖（首次通關/通關 4・12 週/單週 3 勝/累計 10 勝）
// 3. 牌組健檢分享圖：健檢分數/優缺點建議、layout 幾何與斷行、假 ctx 繪製
// 4. 卡圖離線包：預組收集去重（真實 starters 數字）、下載進度/並發/
//    失敗計數/取消、完成狀態存取
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  sanitizeProfile, mergeProfiles, sanitizeWeeklyEventSync, mergeWeeklyEventSync,
  emptyProfile, PROFILE_SYNC_LIMITS,
} from '../../shared/engine/profileSync.js';
import { exportProfilePayload, mergeRemoteProfile } from '../../client/js/profile.js';
import {
  loadWeeklyEventRecords, replaceWeeklyEventRecords, weeklyEventTotals,
} from '../../client/js/weeklyEvent.js';
import {
  ACHIEVEMENTS, computeAchievements, computeAchievementMetrics,
  weeklyEventMetrics, replaceSeenAchievements, loadSeenAchievements,
} from '../../client/js/achievements.js';
import {
  buildDeckHealthLayout, drawDeckHealthImage, deckHealthSummary,
  deckHealthFilename, healthGrade, wrapHealthText,
} from '../../client/js/deckHealthShare.js';
import {
  collectStarterArtPack, collectStarterArtUrls, downloadOfflineArtPack,
  startOfflineArtPackDownload, loadOfflineArtPackState, saveOfflineArtPackState,
  OFFLINE_ART_PACK_KEY,
} from '../../client/js/cardArtPreload.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const read = (rel) => readFileSync(join(root, rel), 'utf-8');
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
const NOW = Date.parse('2026-12-01T12:00:00Z'); // 過去時間，避免 profile.js 以真實 now 夾限首勝時間

// ---------- 1a. 活動紀錄 sanitize ----------
{
  const clean = sanitizeWeeklyEventSync({
    '2026-12-21': { attempts: 5, wins: 9, ruleId: 'blitz', firstWinAt: NOW - 1000 },
    '2026-12-22': { attempts: 3, wins: 3, ruleId: 'blitz', firstWinAt: NOW }, // 非週一丟棄
    '2026-12-14': { attempts: 2, wins: 0, ruleId: 'bad rule!', firstWinAt: NOW }, // 未勝首勝強制 null、壞 ruleId
    '2026-12-07': { attempts: 'x', wins: -1 },
    junk: { attempts: 1, wins: 1 },
  }, { now: NOW });
  assert.deepEqual(Object.keys(clean), ['2026-12-07', '2026-12-14', '2026-12-21']);
  assert.equal(clean['2026-12-21'].wins, 5, 'wins 不超過 attempts');
  assert.equal(clean['2026-12-14'].firstWinAt, null);
  assert.equal(clean['2026-12-14'].ruleId, null);
  assert.deepEqual(clean['2026-12-07'], { attempts: 0, wins: 0, ruleId: null, firstWinAt: null });
  // 未來首勝時間夾到 now+5 分鐘（時鐘偏差容忍，同其他欄位）
  const future = sanitizeWeeklyEventSync({
    '2026-12-21': { attempts: 1, wins: 1, ruleId: 'blitz', firstWinAt: NOW + 999999999 },
  }, { now: NOW });
  assert.equal(future['2026-12-21'].firstWinAt, NOW + 5 * 60 * 1000);
  assert.deepEqual(sanitizeWeeklyEventSync(null), {});
  assert.deepEqual(sanitizeWeeklyEventSync([1, 2]), {});
  ok('活動紀錄 sanitize（週一判定/計數夾限/首勝一致性）');
}

// ---------- 1b. 活動紀錄 merge：max 不灌水、首勝最早、26 週上限 ----------
{
  const local = {
    '2026-12-14': { attempts: 4, wins: 2, ruleId: 'marathon', firstWinAt: NOW - 5000 },
    '2026-12-21': { attempts: 3, wins: 1, ruleId: 'blitz', firstWinAt: NOW - 1000 },
  };
  const remote = {
    '2026-12-14': { attempts: 6, wins: 1, ruleId: 'marathon', firstWinAt: NOW - 9000 },
    '2026-12-07': { attempts: 2, wins: 2, ruleId: 'core-surge', firstWinAt: NOW - 20000 },
  };
  const { weeklyEvent, weeksAdded } = mergeWeeklyEventSync(local, remote, { now: NOW });
  assert.equal(weeksAdded, 1);
  assert.deepEqual(weeklyEvent['2026-12-14'],
    { attempts: 6, wins: 2, ruleId: 'marathon', firstWinAt: NOW - 9000 },
    'attempts/wins 取 max、firstWinAt 取最早');
  assert.equal(weeklyEvent['2026-12-21'].attempts, 3);
  // 冪等：同一份 remote 再合併一次不灌水
  const again = mergeWeeklyEventSync(weeklyEvent, remote, { now: NOW });
  assert.deepEqual(again.weeklyEvent, weeklyEvent);
  assert.equal(again.weeksAdded, 0);
  // 26 週上限：30 週輸入只留最近 26 週
  const many = {};
  for (let i = 0; i < 30; i++) {
    const d = new Date(Date.UTC(2026, 0, 5) + i * 7 * 86400000); // 2026-01-05 週一
    many[d.toISOString().slice(0, 10)] = { attempts: 1, wins: 1, ruleId: 'blitz', firstWinAt: NOW };
  }
  const capped = sanitizeWeeklyEventSync(many, { now: NOW });
  assert.equal(Object.keys(capped).length, PROFILE_SYNC_LIMITS.maxWeeklyEventWeeks);
  assert.equal(Object.keys(capped)[0], Object.keys(many).sort()[4], '修剪最舊週');
  ok('活動紀錄 merge（max/首勝最早/冪等/26 週上限）');
}

// ---------- 1c. profile 整合與舊版相容 ----------
{
  assert.deepEqual(emptyProfile().weeklyEvent, {});
  assert.deepEqual(sanitizeProfile({}, { now: NOW }).weeklyEvent, {}, '舊 profile 無欄位相容');
  assert.deepEqual(sanitizeProfile(null, { now: NOW }).weeklyEvent, {});
  const local = sanitizeProfile({ weeklyEvent: {
    '2026-12-21': { attempts: 2, wins: 0, ruleId: 'blitz', firstWinAt: null },
  } }, { now: NOW });
  const remote = sanitizeProfile({ weeklyEvent: {
    '2026-12-21': { attempts: 2, wins: 1, ruleId: 'blitz', firstWinAt: NOW - 100 },
    '2026-12-14': { attempts: 1, wins: 1, ruleId: 'marathon', firstWinAt: NOW - 9999 },
  } }, { now: NOW });
  const { profile, stats } = mergeProfiles(local, remote, { now: NOW });
  assert.equal(profile.weeklyEvent['2026-12-21'].wins, 1);
  assert.equal(stats.weeklyEventWeeksAdded, 1);
  assert.equal(stats.weeklyEventWeeksTotal, 2);
  assert.equal(stats.weeklyEventClearedTotal, 2);
  // 空裝置（舊版 client 上傳無活動欄位）不洗掉雲端活動戰績
  const mergedOld = mergeProfiles(profile, sanitizeProfile({}, { now: NOW }), { now: NOW });
  assert.deepEqual(mergedOld.profile.weeklyEvent, profile.weeklyEvent);
  ok('profile 活動欄位整合（stats/舊版不洗掉）');
}

// ---------- 1d. profile.js 本機接線（直接讀寫 bs_weekly_event_v1）----------
{
  const storage = fakeStorage({
    bs_weekly_event_v1: JSON.stringify({
      '2026-12-21': { attempts: 3, wins: 1, ruleId: 'blitz', firstWinAt: NOW - 1000 },
    }),
  });
  const payload = exportProfilePayload(storage);
  assert.equal(payload.weeklyEvent['2026-12-21'].attempts, 3, 'export 帶活動紀錄');
  const stats = mergeRemoteProfile({
    weeklyEvent: {
      '2026-12-21': { attempts: 5, wins: 1, ruleId: 'blitz', firstWinAt: NOW - 2000 },
      '2026-12-14': { attempts: 1, wins: 1, ruleId: 'marathon', firstWinAt: NOW - 5000 },
    },
  }, storage);
  assert.equal(stats.weeklyEventWeeksAdded, 1);
  const written = loadWeeklyEventRecords(storage);
  assert.equal(written['2026-12-21'].attempts, 5, '合併結果寫回本機鍵');
  assert.equal(written['2026-12-21'].firstWinAt, NOW - 2000, '首勝取最早寫回');
  assert.equal(written['2026-12-14'].wins, 1);
  // replaceWeeklyEventRecords 整包取代＋清理
  const replaced = replaceWeeklyEventRecords({
    '2026-12-21': { attempts: 1, wins: 5, ruleId: 'blitz', firstWinAt: NOW },
  }, storage);
  assert.equal(replaced['2026-12-21'].wins, 1);
  assert.equal(loadWeeklyEventRecords(storage)['2026-12-14'], undefined);
  ok('profile.js 活動同步接線（export/mergeRemote 寫回）');
}

// ---------- 2. 活動成就 ----------
{
  const records = {};
  // 12 週通關、其中一週 3 勝、累計 14 勝
  for (let i = 0; i < 12; i++) {
    const d = new Date(Date.UTC(2026, 8, 7) + i * 7 * 86400000); // 2026-09-07 週一
    records[d.toISOString().slice(0, 10)] = {
      attempts: i === 0 ? 4 : 2, wins: i === 0 ? 3 : 1,
      ruleId: 'blitz', firstWinAt: NOW,
    };
  }
  records['2026-12-21'] = { attempts: 2, wins: 0, ruleId: 'blitz', firstWinAt: null };
  const metrics = weeklyEventMetrics(records);
  assert.equal(metrics.weeklyEventClearedWeeks, 12);
  assert.equal(metrics.weeklyEventBestWeekWins, 3);
  assert.equal(metrics.weeklyEventWins, 14);
  // 與 weeklyEvent.weeklyEventTotals 口徑一致（兩處推導交叉驗證）
  const totals = weeklyEventTotals(records);
  assert.equal(totals.clearedWeeks, metrics.weeklyEventClearedWeeks);
  assert.equal(totals.wins, metrics.weeklyEventWins);
  assert.equal(totals.bestWeekWins, metrics.weeklyEventBestWeekWins);
  assert.equal(totals.attempts, metrics.weeklyEventAttempts);

  const result = computeAchievements({ weeklyEventRecords: records });
  const byId = Object.fromEntries(result.achievements.map((a) => [a.id, a]));
  for (const id of ['event-first-clear', 'event-clear-4', 'event-clear-12',
    'event-week-3wins', 'event-wins-10']) {
    assert.ok(byId[id], `成就存在 ${id}`);
    assert.equal(byId[id].unlocked, true, `${id} 已解鎖`);
  }
  // 未通關時不解鎖、進度正確
  const none = computeAchievements({ weeklyEventRecords: {
    '2026-12-21': { attempts: 3, wins: 0, ruleId: 'blitz', firstWinAt: null },
  } });
  const firstClear = none.achievements.find((a) => a.id === 'event-first-clear');
  assert.equal(firstClear.unlocked, false);
  assert.equal(firstClear.value, 0);
  assert.equal(computeAchievementMetrics({}).weeklyEventClearedWeeks, 0, '無紀錄指標為 0');
  // 壞資料不灌水：非週一、wins>attempts
  const dirty = weeklyEventMetrics({
    '2026-12-22': { attempts: 9, wins: 9 },
    '2026-12-21': { attempts: 1, wins: 9 },
  });
  assert.equal(dirty.weeklyEventClearedWeeks, 1);
  assert.equal(dirty.weeklyEventWins, 1);
  // 新成就 id 能進已看過清單（隨同步碼備份）
  const storage = fakeStorage();
  replaceSeenAchievements(['event-first-clear', 'not-a-real-id'], storage);
  assert.deepEqual([...loadSeenAchievements(storage)], ['event-first-clear']);
  assert.ok(ACHIEVEMENTS.every((a) => /^[a-z0-9][a-z0-9-]{0,63}$/.test(a.id)),
    '成就 id 符合 profileSync achievementsSeen 格式');
  // statsUI 接線
  const statsUi = read('client/js/statsUI.js');
  assert.ok(statsUi.includes('weeklyEventRecords: loadWeeklyEventRecords()'), 'statsUI 傳活動紀錄');
  ok('活動成就（指標推導/解鎖/已看過清單/statsUI 接線）');
}

// ---------- 3. 牌組健檢分享圖 ----------
function fakeDb(cards) {
  const map = new Map(cards.map((c) => [c.id, c]));
  return { hasCard: (id) => map.has(id), getCard: (id) => map.get(id) };
}
{
  // 均衡牌組：40 張紅單色、低費充足、系統集中、有魔法、折抵來源足
  const cards = [];
  const main = [];
  const add = (id, qty, card) => { cards.push({ id, ...card }); main.push({ id, qty }); };
  add('A1', 3, { cost: 1, colors: ['red'], type: 'spirit', family: ['炎族'], costAlleviationColor: 'red' });
  add('A2', 3, { cost: 2, colors: ['red'], type: 'spirit', family: ['炎族'], costAlleviationColor: 'red' });
  add('A3', 3, { cost: 3, colors: ['red'], type: 'spirit', family: ['炎族'], costAlleviationColor: 'red' });
  add('A4', 3, { cost: 3, colors: ['red'], type: 'nexus', family: ['炎族'] });
  add('A5', 3, { cost: 4, colors: ['red'], type: 'spirit', family: ['炎族'], costAlleviationColor: 'red' });
  add('A6', 3, { cost: 4, colors: ['red'], type: 'magic', family: [] });
  add('A7', 3, { cost: 5, colors: ['red'], type: 'spirit', family: ['炎族'], costAlleviationColor: 'red' });
  add('A8', 3, { cost: 2, colors: ['red'], type: 'spirit', family: [], costAlleviationColor: 'red' });
  add('A9', 3, { cost: 3, colors: ['red'], type: 'magic', family: [] });
  add('B1', 3, { cost: 6, colors: ['red'], type: 'spirit', family: ['炎族'], costAlleviationColor: 'red' });
  add('B2', 3, { cost: 2, colors: ['red'], type: 'nexus', family: [] });
  add('B3', 3, { cost: 4, colors: ['red'], type: 'spirit', family: [], costAlleviationColor: 'red' });
  add('B4', 4, { cost: 3, colors: ['red'], type: 'spirit', family: ['炎族'], costAlleviationColor: 'red' });
  const deck = { name: '測試紅牌組', format: 'standard', main };
  const layout = buildDeckHealthLayout(deck, fakeDb(cards));
  assert.equal(layout.analysis.total, 40);
  assert.equal(layout.score, 100, `均衡牌組滿分（tips=${JSON.stringify(layout.analysis.tips)}）`);
  assert.equal(layout.grade, 'S');
  assert.ok(layout.summary.strengths.length >= 2);
  assert.ok(layout.summary.weaknesses[0].includes('沒有明顯問題'));
  assert.equal(layout.curve.length, 9);
  assert.equal(layout.curve.reduce((s, b) => s + b.count, 0), 40, '曲線總和＝總張數');
  assert.deepEqual(layout.colorRows.map((r) => [r.label, r.count]), [['赤色', 40]]);
  assert.ok(layout.typeRows.some((r) => r.label === '精靈'));
  assert.ok(layout.height > layout.footerY && layout.width === 1080);
  assert.ok(layout.textSections.every((s) => s.lines.length >= 1));
  assert.equal(deckHealthFilename('我的/牌組:*?'), '我的牌組-健檢報告.png');
  assert.equal(healthGrade(85), 'A');
  assert.equal(healthGrade(null), '—');

  // 問題牌組：全高費魔法、折抵無來源 → 低分＋缺點/建議
  const badCards = [{ id: 'X1', cost: 8, colors: ['purple'], type: 'magic', family: [], costAlleviationColor: 'green' }];
  const badLayout = buildDeckHealthLayout(
    { name: '問題牌組', format: 'eternal', main: [{ id: 'X1', qty: 40 }] }, fakeDb(badCards));
  assert.ok(badLayout.score < 60, `問題牌組低分（${badLayout.score}）`);
  assert.ok(badLayout.summary.weaknesses.length >= 2);
  assert.ok(badLayout.summary.advice.some((t) => t.includes('折抵')), '建議含折抵方向');

  // 空牌組不崩潰、分數 null
  const empty = buildDeckHealthLayout({ name: '', main: [] }, fakeDb([]));
  assert.equal(empty.score, null);
  assert.equal(empty.grade, '—');
  assert.equal(deckHealthSummary(null).score, null);

  // 斷行：長中文斷成多行且不遺失文字
  const long = '這是一段很長的健檢建議文字用來驗證斷行邏輯不會溢出圖片寬度範圍之外繼續延伸';
  const lines = wrapHealthText(long, 10);
  assert.ok(lines.length > 2);
  assert.equal(lines.join(''), long);

  // 假 ctx 繪製：分數/分布/優缺點文字都有畫
  const texts = [];
  let arcs = 0;
  const ctx = {
    fillStyle: '', strokeStyle: '', font: '', textAlign: '', textBaseline: '', lineWidth: 0,
    fillRect() {}, beginPath() {}, fill() {}, stroke() {},
    arc() { arcs++; },
    measureText: (t) => ({ width: [...String(t)].length * 28 }),
    fillText: (t) => texts.push(String(t)),
  };
  drawDeckHealthImage(ctx, layout);
  assert.equal(arcs, 1, '分數徽章圓形');
  assert.ok(texts.includes('100'));
  assert.ok(texts.some((t) => t.includes('健檢 S 級')));
  assert.ok(texts.includes('顏色分布') && texts.includes('種類分布'));
  assert.ok(texts.some((t) => t.includes('優點')));
  assert.ok(texts.some((t) => t.includes('調整建議')));
  // deckUI 分析區按鈕接線
  const deckUi = read('client/js/deckUI.js');
  assert.ok(deckUi.includes('deck-health-share-btn'), 'deckUI 健檢按鈕');
  assert.ok(deckUi.includes("import('./deckHealthShare.js')"), 'deckUI 動態載入健檢模組');
  ok('牌組健檢分享圖（分數/layout/斷行/繪製/deckUI 接線）');
}

// ---------- 4a. 離線包收集（假資料去重＋真實預組數字）----------
{
  const db = fakeDb([
    { id: 'C1', image: 'https://www.battlespirits.com/images/cardlist/C1.webp' },
    { id: 'C2', image: 'https://www.battlespirits.com/images/cardlist/C2.webp' },
    { id: 'C3', image: null },
  ]);
  const starters = [
    { id: 'S1', group: 'standard', contractCardId: 'C1', main: [{ id: 'C1', qty: 3 }, { id: 'C2', qty: 3 }] },
    { id: 'E1', group: 'eternal', contractCardId: null, main: [{ id: 'C2', qty: 2 }, { id: 'ZZ', qty: 1 }] },
    { id: 'D1', group: 'demo', contractCardId: null, main: [{ id: 'C3', qty: 3 }] },
    { id: 'X1', group: 'other', contractCardId: null, main: [{ id: 'C1', qty: 1 }] },
  ];
  const pack = collectStarterArtPack(starters, db);
  assert.equal(pack.urls.length, 2, '跨預組/契約卡去重');
  assert.equal(pack.totalCards, 4);
  assert.deepEqual(pack.missingCardIds, ['C3', 'ZZ'], '無圖/查不到列入 missing');
  assert.deepEqual(pack.byGroup.standard, { decks: 1, cards: 2, urls: 2, missing: 0 });
  assert.deepEqual(collectStarterArtUrls({ starters }, db), pack.urls, '接受 {starters} 形狀');

  // 真實資料：standard 精簡卡包下 standard 全收集、eternal 待完整卡池、
  // demo 無官方卡圖。數字供主代理核對 SW 快取上限（213 > 現行 200）。
  const realStarters = JSON.parse(read('shared/data/starters.json')).starters;
  const standardCards = JSON.parse(read('shared/data/cards-standard.json')).cards;
  // 卡圖 URL 由 cardDatabase 依卡號推導（DEMO 卡無圖），假 db 比照辦理
  const realDb = fakeDb(standardCards.map((c) => ({
    ...c,
    image: c.image || (c.id.startsWith('DEMO') ? null
      : `https://www.battlespirits.com/images/cardlist/${c.id}.webp`),
  })));
  const realPack = collectStarterArtPack(realStarters, realDb);
  assert.equal(realPack.byGroup.standard.urls, 104, 'standard 預組卡圖 104 張（批次33新預組）');
  assert.equal(realPack.byGroup.standard.missing, 0);
  assert.equal(realPack.byGroup.eternal.missing, 145, 'eternal 145 種卡不在精簡包');
  assert.equal(realPack.byGroup.demo.missing, 38, 'demo 38 種卡無官方卡圖');
  assert.equal(realPack.totalCards, 287);
  console.log(`info - 全部預組去重 ${realPack.totalCards} 種卡；完整卡池下可下載 `
    + `${realPack.byGroup.standard.urls + 145} 張（standard 104 + eternal 145），`
    + '超過 SW bs-card-art-v1 現行上限 200，需主代理提高 CARD_ART_MAX_ENTRIES');
  ok('離線包收集（去重/missing/真實預組數字）');
}

// ---------- 4b. 離線包下載：進度/並發/失敗/狀態 ----------
{
  const urls = Array.from({ length: 10 }, (_, i) => `https://img.example/${i}.webp`);
  let active = 0;
  let maxActive = 0;
  const progress = [];
  const storage = fakeStorage();
  const result = await downloadOfflineArtPack([...urls, urls[0]], {
    concurrency: 3,
    storage,
    now: () => NOW,
    onProgress: (p) => progress.push(p),
    loadImage: async (url) => {
      active++; maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      if (url.endsWith('/3.webp') || url.endsWith('/7.webp')) throw new Error('boom');
    },
  });
  assert.equal(result.total, 10, '輸入 URL 去重');
  assert.equal(result.loaded, 8);
  assert.equal(result.failed, 2);
  assert.equal(result.status, 'partial');
  assert.ok(maxActive <= 3 && maxActive > 1, `並發控制（max=${maxActive}）`);
  assert.equal(progress[0].done, 0);
  assert.equal(progress.at(-1).pct, 100);
  assert.ok(progress.every((p, i) => i === 0 || p.done >= progress[i - 1].done), '進度單調');
  const state = loadOfflineArtPackState(storage);
  assert.deepEqual(state, { status: 'partial', total: 10, loaded: 8, failed: 2, completedAt: NOW });
  assert.ok(storage.map.has(OFFLINE_ART_PACK_KEY));

  // 全成功 complete；空包 complete total 0
  const okResult = await downloadOfflineArtPack(urls.slice(0, 2), {
    storage, now: () => NOW, loadImage: async () => {},
  });
  assert.equal(okResult.status, 'complete');
  const emptyResult = await downloadOfflineArtPack([], { storage, loadImage: async () => {} });
  assert.deepEqual([emptyResult.status, emptyResult.total], ['complete', 0]);

  // 狀態存取清理壞資料
  assert.equal(loadOfflineArtPackState(fakeStorage({ [OFFLINE_ART_PACK_KEY]: '{"status":"x"}' })), null);
  assert.equal(loadOfflineArtPackState(fakeStorage()), null);
  const saved = saveOfflineArtPackState(
    { status: 'complete', total: 213, loaded: 213, failed: 0, completedAt: NOW }, storage);
  assert.equal(saved.loaded, 213);
  ok('離線包下載（進度/並發/失敗計數/完成狀態）');
}

// ---------- 4c. 離線包取消 ----------
{
  const storage = fakeStorage();
  const urls = Array.from({ length: 20 }, (_, i) => `https://img.example/c${i}.webp`);
  const task = startOfflineArtPackDownload(urls, {
    concurrency: 2,
    storage,
    now: () => NOW,
    loadImage: () => new Promise((r) => setTimeout(r, 15)),
  });
  await new Promise((r) => setTimeout(r, 25)); // 讓頭幾張完成
  task.cancel();
  const result = await task.promise;
  assert.equal(result.status, 'cancelled');
  assert.ok(result.loaded < result.total, `取消後未全下載（${result.loaded}/${result.total}）`);
  assert.equal(loadOfflineArtPackState(storage).status, 'cancelled', '取消狀態有存、可續下載');
  // cardsUI/app 接線
  const cardsUi = read('client/js/cardsUI.js');
  assert.ok(cardsUi.includes('offline-art-pack') && cardsUi.includes('startOfflineArtPackDownload'),
    'cardsUI 離線包入口');
  assert.ok(read('client/js/app.js').includes('startersData, // 批次20'), 'app 傳 startersData');
  assert.ok(read('client/css/style.css').includes('批次20-B'), 'CSS 追加區塊標記');
  ok('離線包取消與 UI 接線');
}

console.log(`\ntest-improvements20-ui: ${passed} passed`);
