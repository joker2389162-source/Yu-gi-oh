// 改進批次10（B 組）測試：賽季與獎勵、成就徽章、牌組推薦、
// 線上大廳公開聊天室、無障礙（字體大小/色弱模式）。
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import WebSocket from 'ws';

import {
  seasonKeyOf, prevSeasonKey, seasonDaysLeft, seasonRewardFor, nextSeasonReward,
  recordSeasonRating, acknowledgeSeasonSettlement, loadSeasonState,
  seasonSummary, seasonSettlementText, sanitizeSeasonState,
} from '../../client/js/season.js';
import {
  ACHIEVEMENTS, computeAchievements, computeAchievementMetrics,
  loadSeenAchievements, newlyUnlockedIds, markAchievementsSeen,
} from '../../client/js/achievements.js';
import { recommendDecks, collectionProfile, swapAdviceForTip } from '../../client/js/deckRecommend.js';
import {
  FONT_SIZES, COLOR_SYMBOLS, sanitizeAccessibility, loadAccessibility,
  saveAccessibility, applyAccessibility, colorLabel, colorLabels, colorBadgesHtml,
} from '../../client/js/accessibility.js';
import {
  appendLobbyMessage, sanitizeLobbyMessage, LOBBY_CHAT_HISTORY_LIMIT,
} from '../../shared/engine/chat.js';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';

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

// 1. 賽季鍵/獎勵/剩餘天數
{
  assert.equal(seasonKeyOf(new Date(2026, 11, 23)), '2026-12');
  assert.equal(prevSeasonKey('2027-01'), '2026-12', '跨年上月');
  assert.equal(prevSeasonKey('2026-12'), '2026-11');
  assert.equal(seasonDaysLeft(new Date(2026, 11, 31)), 1);
  assert.equal(seasonDaysLeft(new Date(2026, 11, 1)), 31);
  assert.equal(seasonRewardFor(0).tier.id, 'bronze');
  assert.equal(seasonRewardFor(450).title, '黃金賽季徽章');
  assert.equal(seasonRewardFor(1200).badge, '👑');
  assert.equal(nextSeasonReward(450).tier.id, 'platinum');
  assert.equal(nextSeasonReward(450).pointsToNext, 150);
  assert.equal(nextSeasonReward(1200), null, '大師已最高獎勵');
  ok('賽季鍵/跨年/獎勵門檻/剩餘天數');
}

// 2. 賽季峰值追蹤與跨月結算（冪等、隔月、時鐘倒退、確認清除）
{
  const storage = fakeStorage();
  const dec = new Date(2026, 11, 10);
  let r = recordSeasonRating({ rating: 350, now: dec }, storage);
  assert.equal(r.settled, null);
  assert.equal(r.state.current.peakRating, 350);
  r = recordSeasonRating({ rating: 300, now: new Date(2026, 11, 20) }, storage);
  assert.equal(r.state.current.peakRating, 350, '同月峰值不因掉分下降');
  assert.equal(r.state.current.lastRating, 300);
  r = recordSeasonRating({ rating: 420, now: new Date(2026, 11, 21) }, storage);
  assert.equal(r.state.current.peakRating, 420);

  // 跨月：結算 12 月（最高黃金 420），新賽季以目前分起算
  r = recordSeasonRating({ rating: 405, now: new Date(2027, 0, 2) }, storage);
  assert.equal(r.settled.seasonKey, '2026-12');
  assert.equal(r.settled.tierId, 'gold');
  assert.equal(r.settled.peakRating, 420);
  assert.match(seasonSettlementText(r.settled), /2026 年 12 月賽季結算.*黃金/);
  assert.equal(r.state.pending.seasonKey, '2026-12');
  assert.equal(r.state.current.seasonKey, '2027-01');
  assert.equal(r.state.current.peakRating, 405);
  assert.equal(r.state.history.length, 1);
  // 同月重複呼叫不重複結算
  r = recordSeasonRating({ rating: 410, now: new Date(2027, 0, 3) }, storage);
  assert.equal(r.settled, null);
  assert.equal(r.state.history.length, 1);
  // 確認後 pending 清除、history 保留
  acknowledgeSeasonSettlement(storage);
  assert.equal(loadSeasonState(storage).pending, null);
  assert.equal(loadSeasonState(storage).history.length, 1);
  // 隔好幾個月沒開：只結算有紀錄的 1 月
  r = recordSeasonRating({ rating: 410, now: new Date(2027, 3, 1) }, storage);
  assert.equal(r.settled.seasonKey, '2027-01');
  assert.equal(r.state.history.length, 2);
  // 時鐘倒退不誤結算
  r = recordSeasonRating({ rating: 999, now: new Date(2027, 2, 1) }, storage);
  assert.equal(r.settled, null);
  assert.equal(r.state.current.seasonKey, '2027-04');
  // 壞資料清理
  assert.deepEqual(sanitizeSeasonState({ current: { seasonKey: 'bad' }, history: [null, { seasonKey: '2026-13' }] }),
    { current: null, history: [], pending: null, acknowledgedKeys: [], grants: [] }); // 批次18 新增發放帳本
  const sum = seasonSummary(loadSeasonState(storage), { rating: 410, now: new Date(2027, 3, 15) });
  assert.equal(sum.label, '2027 年 4 月賽季');
  assert.equal(sum.daysLeft, 16);
  assert.equal(sum.reward.tier.id, 'gold');
  ok('賽季峰值/跨月結算/冪等/隔月/時鐘倒退/確認清除');
}

// 3. 成就指標與解鎖/進度/新解鎖標示
{
  const rec = (result, day) => ({ result, finishedAt: `2026-12-${String(day).padStart(2, '0')}T10:00:00.000Z` });
  const records = [rec('win', 5), rec('win', 4), rec('win', 3), rec('loss', 2), rec('win', 1),
    { result: null, finishedAt: '2026-12-06T10:00:00.000Z' }]; // 本機雙人不計
  const dailyRecords = {
    '2026-12-01': { result: 'win' }, '2026-12-02': { result: 'win' },
    '2026-12-03': { result: 'win' }, '2026-12-05': { result: 'loss' },
  };
  const metrics = computeAchievementMetrics({
    records, dailyRecords, deckCount: 3, favoriteCount: 12, rating: 450,
  });
  assert.equal(metrics.wins, 4);
  assert.equal(metrics.games, 5);
  assert.equal(metrics.bestWinStreak, 3, '依時間序連勝（最新在前輸入也要算對）');
  assert.equal(metrics.dailyDays, 4);
  assert.equal(metrics.dailyBestStreak, 3);

  const result = computeAchievements({
    records, dailyRecords, deckCount: 3, favoriteCount: 12, rating: 450,
  });
  const byId = Object.fromEntries(result.achievements.map((a) => [a.id, a]));
  assert.equal(byId['first-win'].unlocked, true);
  assert.equal(byId['streak-3'].unlocked, true);
  assert.equal(byId['wins-10'].unlocked, false);
  assert.equal(byId['wins-10'].remaining, 6);
  assert.ok(Math.abs(byId['wins-10'].progress - 0.4) < 1e-9);
  assert.equal(byId['decks-3'].unlocked, true);
  assert.equal(byId['favorites-10'].unlocked, true);
  assert.equal(byId['rank-gold'].unlocked, true);
  assert.equal(byId['rank-diamond'].unlocked, false);
  assert.equal(result.total, ACHIEVEMENTS.length);
  assert.ok(result.unlockedCount >= 8);
  assert.ok(result.nextClosest && !result.nextClosest.unlocked);

  const storage = fakeStorage();
  assert.deepEqual(newlyUnlockedIds(result.achievements, loadSeenAchievements(storage)).sort(),
    result.achievements.filter((a) => a.unlocked).map((a) => a.id).sort());
  markAchievementsSeen(result.achievements, storage);
  assert.deepEqual(newlyUnlockedIds(result.achievements, loadSeenAchievements(storage)), [],
    '標為看過後不再是新解鎖');
  // 空資料不崩、進度 0
  const empty = computeAchievements({});
  assert.equal(empty.unlockedCount, 0);
  assert.equal(empty.achievements[0].progress, 0);
  ok('成就指標/連勝/每日/解鎖進度/新解鎖標示');
}

// 4. 牌組推薦：收藏親和、勝率、弱點與換牌方向（真實標準預組＋精簡卡包）
{
  const load = (f) => JSON.parse(read(join('shared/data', f)));
  const db = createCardDatabase({
    cardsData: load('cards-standard.json'), setsData: load('sets.json'),
    banlistData: load('banlist.json'), symbolsData: load('symbols.json'),
  });
  const starters = load('starters.json').starters;
  const stdRed = starters.find((s) => s.id === 'STD-RED');
  // 收藏：兩副紅色自組（複製紅預組改名）-> 紅色應為最常用、紅預組受親和加分
  const ownDecks = [
    { id: 'own1', name: '我的紅', main: stdRed.main },
    { id: 'own2', name: '我的紅2', main: stdRed.main },
  ];
  const profile = collectionProfile(ownDecks, db);
  assert.equal(profile.favoriteColors[0].color, 'red');
  const { recommendations, all, ownDeckAdvice } = recommendDecks({
    starters: starters.filter((s) => s.group === 'standard'),
    ownDecks,
    byDeck: [{ id: 'STD-BLUE', name: '標準預組：青樹森威（藍單色）', games: 10, wins: 9, losses: 1, winRate: 0.9 }],
    db, topN: 3,
  });
  assert.equal(recommendations.length, 3);
  assert.ok(recommendations[0].score >= recommendations[1].score, '依分數排序');
  const red = all.find((r) => r.deck.id === 'STD-RED');
  assert.ok(red.reasons.some((t) => t.includes('最常用的顏色')), '收藏親和理由');
  assert.ok(red.weaknesses.length && red.swaps.length, '弱點與換牌方向都有');
  const blue = all.find((r) => r.deck.id === 'STD-BLUE');
  assert.ok(blue.reasons.some((t) => t.includes('勝率 90%')), '戰績勝率理由');
  assert.ok(ownDeckAdvice && ownDeckAdvice.swaps.length, '自組牌組調整建議');
  assert.match(swapAdviceForTip({ code: 'low-cost' }), /低費/);
  assert.equal(swapAdviceForTip({ code: 'unknown' }), null);
  // 永恆預組在精簡卡包查不到卡：標 needsFullPool 不崩潰
  const eternal = recommendDecks({
    starters: starters.filter((s) => s.group === 'eternal'), ownDecks: [], byDeck: [], db,
  });
  assert.ok(eternal.all.every((r) => r.needsFullPool), '永恆預組需完整卡池標示');
  ok('牌組推薦（收藏親和/勝率/弱點/換牌/需完整卡池）');
}

// 5. 無障礙：設定清理/保存/套用、色弱形狀標籤
{
  assert.deepEqual(sanitizeAccessibility(null), { fontSize: 'medium', colorblind: false, animSpeed: 'normal', exhaustStyle: 'art', revealFx: 'always', decisionWaitBar: true, decisionCueSound: true, leaveStepGuard: true });
  assert.deepEqual(sanitizeAccessibility({ fontSize: 'huge', colorblind: 'yes' }),
    { fontSize: 'medium', colorblind: false, animSpeed: 'normal', exhaustStyle: 'art', revealFx: 'always', decisionWaitBar: true, decisionCueSound: true, leaveStepGuard: true });
  const storage = fakeStorage();
  saveAccessibility({ fontSize: 'large', colorblind: true, animSpeed: 'normal', exhaustStyle: 'art', revealFx: 'always', decisionWaitBar: true, decisionCueSound: true, leaveStepGuard: true }, storage);
  assert.deepEqual(loadAccessibility(storage), { fontSize: 'large', colorblind: true, animSpeed: 'normal', exhaustStyle: 'art', revealFx: 'always', decisionWaitBar: true, decisionCueSound: true, leaveStepGuard: true });

  const vars = {};
  const fakeDoc = { documentElement: { dataset: {}, style: { setProperty: (k, v) => { vars[k] = v; } } } };
  applyAccessibility({ fontSize: 'large', colorblind: true, animSpeed: 'normal' }, fakeDoc);
  assert.equal(fakeDoc.documentElement.dataset.fontSize, 'large');
  assert.equal(fakeDoc.documentElement.dataset.colorblind, 'on');
  assert.equal(vars['--font-scale'], String(FONT_SIZES.large.scale));
  applyAccessibility({ fontSize: 'small', colorblind: false }, fakeDoc);
  assert.equal(fakeDoc.documentElement.dataset.colorblind, 'off');
  assert.equal(vars['--font-scale'], String(FONT_SIZES.small.scale));

  assert.equal(colorLabel('red', { colorblind: true }), '●赤');
  assert.equal(colorLabel('blue', { colorblind: true }), '▲藍');
  assert.equal(colorLabel('red'), '赤');
  assert.equal(colorLabels(['red', 'blue'], { colorblind: true }), '●赤/▲藍');
  assert.equal(colorLabels([]), '無色');
  // 六色形狀互不相同
  assert.equal(new Set(Object.values(COLOR_SYMBOLS)).size, 6);
  const badges = colorBadgesHtml(['red', 'blue', 'bogus']);
  assert.match(badges, /color-badge--red.*●赤/);
  assert.match(badges, /color-badge--blue.*▲藍/);
  assert.ok(!badges.includes('bogus'));
  assert.equal(colorBadgesHtml([]), '');
  ok('無障礙設定/套用 CSS 變數/色弱形狀標籤');
}

// 6. 大廳聊天純函式：歷史上限/去重/清理
{
  let history = [];
  for (let i = 0; i < LOBBY_CHAT_HISTORY_LIMIT + 5; i++) {
    history = appendLobbyMessage(history, { id: `m${i}`, nickname: 'A', text: `hi${i}`, at: i });
  }
  assert.equal(history.length, LOBBY_CHAT_HISTORY_LIMIT);
  assert.equal(history[0].id, 'm5', '超過上限刪最舊');
  const before = history.length;
  history = appendLobbyMessage(history, { id: 'm10', nickname: 'A', text: 'dup', at: 1 });
  assert.equal(history.length, before, '同 id 去重');
  assert.equal(appendLobbyMessage(history, { text: '' }).length, before, '壞訊息忽略');
  assert.equal(sanitizeLobbyMessage({ text: '  好  ', nickname: '' }).nickname, '匿名玩家');
  assert.equal(sanitizeLobbyMessage({ text: 'x'.repeat(201) }), null, '沿用限長');
  assert.equal(sanitizeLobbyMessage(null), null);
  ok('大廳聊天歷史上限/去重/清理');
}

// 7. 靜態稽核：UI 接線存在
{
  const stats = read('client/js/statsUI.js');
  assert.match(stats, /seasonSectionHtml/);
  assert.match(stats, /achievementsSectionHtml/);
  assert.match(stats, /recordSeasonRating/);
  const deck = read('client/js/deckUI.js');
  assert.match(deck, /recommendDecks/);
  assert.match(deck, /deck-recommend/);
  const play = read('client/js/playUI.js');
  assert.match(play, /lobby-chat-log/);
  assert.match(play, /lobbyChat\(/);
  assert.match(play, /colorBadgesHtml\(card\.colors\)/, '戰場場上卡顏色徽章');
  assert.match(play, /recordSeasonRating/, '排位結算更新賽季峰值');
  const cardView = read('client/js/cardView.js');
  assert.match(cardView, /colorBadgesHtml\(card\.colors\)/, '卡片格子顏色徽章');
  const index = read('client/index.html');
  assert.match(index, /id="a11y-font-size"/);
  assert.match(index, /id="a11y-colorblind"/);
  const css = read('client/css/style.css');
  assert.match(css, /--font-scale/);
  assert.match(css, /html\[data-colorblind="on"\] \.color-badges/);
  const app = read('client/js/app.js');
  assert.match(app, /initAccessibility/);
  const server = read('server/src/index.js');
  assert.match(server, /lobby_chat_history/);
  assert.match(server, /broadcastLobbyChat/);
  ok('靜態稽核：賽季/成就/推薦/大廳聊天/無障礙接線');
}

// 8. 大廳聊天真伺服器：訂閱補歷史、廣播含自己、暱稱、限頻、未訂閱擋下
// LOBBY_CHAT_FILE/PUSH_STORE_FILE 指向獨立 tmp 檔，避免跟真實
// server/data/ 下的大廳歷史、推播訂閱共用（批次11/13 加了檔案持久化後，
// 共用會讓重跑 npm test 時「初始歷史為空」等假設被前一輪留下的資料打破）。
{
  const PORT = 18779;
  const lobbyChatDir = mkdtempSync(join(tmpdir(), 'bs-lobby-chat-'));
  const server = spawn(process.execPath, [join(__dirname, '../src/index.js')], {
    env: {
      ...process.env, PORT: String(PORT),
      LOBBY_CHAT_FILE: join(lobbyChatDir, 'lobby-chat.json'),
      PUSH_STORE_FILE: join(lobbyChatDir, 'push.json'),
    },
    stdio: 'ignore',
  });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    await wait(1600);
    const client = () => {
      const ws = new WebSocket(`ws://localhost:${PORT}`);
      const queue = [];
      const waiters = [];
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        const i = waiters.findIndex((w) => w.type === msg.type);
        if (i >= 0) waiters.splice(i, 1)[0].resolve(msg);
        else queue.push(msg);
      });
      return {
        ws,
        ready: new Promise((resolve) => ws.on('open', resolve)),
        send: (obj) => ws.send(JSON.stringify(obj)),
        next: (type) => {
          const i = queue.findIndex((m) => m.type === type);
          if (i >= 0) return Promise.resolve(queue.splice(i, 1)[0]);
          return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(`等 ${type} 逾時`)), 5000);
            waiters.push({ type, resolve: (m) => { clearTimeout(timer); resolve(m); } });
          });
        },
      };
    };

    const a = client(); const b = client(); const outsider = client();
    await Promise.all([a.ready, b.ready, outsider.ready]);

    // 未訂閱大廳不能聊天
    outsider.send({ type: 'lobby_chat', text: '偷講話' });
    assert.match((await outsider.next('error')).message, /先進入大廳/);

    a.send({ type: 'lobby_subscribe', nickname: '小明' });
    assert.deepEqual((await a.next('lobby_chat_history')).messages, [], '初始歷史為空');
    b.send({ type: 'lobby_subscribe', nickname: '小華' });
    await b.next('lobby_chat_history');

    a.send({ type: 'lobby_chat', text: '大家好', nickname: '小明' });
    const gotB = await b.next('lobby_chat');
    assert.equal(gotB.message.text, '大家好');
    assert.equal(gotB.message.nickname, '小明');
    const gotA = await a.next('lobby_chat');
    assert.equal(gotA.message.id, gotB.message.id, '廣播含送出者本人');

    // 太長擋下（沿用 chat.js 限長）
    a.send({ type: 'lobby_chat', text: 'x'.repeat(201) });
    assert.match((await a.next('error')).message, /太長/);

    // 新進大廳的人拿到歷史
    const c = client();
    await c.ready;
    c.send({ type: 'lobby_subscribe', nickname: '路人' });
    const hist = await c.next('lobby_chat_history');
    assert.equal(hist.messages.length, 1);
    assert.equal(hist.messages[0].text, '大家好');

    // 防洗版：10 秒內第 6 則擋下（b 已用 0 則，連送 6 則）
    for (let i = 0; i < 6; i++) b.send({ type: 'lobby_chat', text: `洗版${i}`, nickname: '小華' });
    assert.match((await b.next('error')).message, /太頻繁/);

    for (const cl of [a, b, c, outsider]) cl.ws.close();
    ok('大廳聊天真伺服器（歷史/廣播/暱稱/限長限頻/未訂閱擋下）');
  } finally {
    server.kill();
  }
}

console.log(`\n全部通過（${passed} 項）`);
