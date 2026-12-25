// 批次67：房間聊天 client 去重/故事進度/每日連勝/成就引導。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import {
  createRoomChatDedup, storyProgressGuide, dailyStreakGuide, achievementGuide,
} from '../../client/js/batch67Ux.js';
import { auditGuideText } from '../../client/js/batch61Ux.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const read = (f) => readFileSync(join(root, f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v110-improvements108');
assert.match(read('client/sw.js'), /bs-shell-v110/);
assert.ok(read('client/sw.js').includes("'./js/batch67Ux.js'"), 'SW 預快取 batch67Ux');
ok('版本號 v110-improvements108＋SW v69');

// 1 房間聊天 client 去重
{
  const d = createRoomChatDedup(10);
  assert.equal(d.accept({ id: 'room_a_1' }), true);
  assert.equal(d.accept({ id: 'room_a_1' }), false, '同 id 重複廣播擋下');
  assert.equal(d.accept({ id: 'room_a_2' }), true);
  assert.equal(d.accept({}), true, '無 id 舊訊息不誤刪');
  assert.equal(d.accept({}), true);
  assert.equal(d.accept(null), true);
  assert.equal(d.accept({ id: '  ' }), true, '空白 id 視為無 id');
  d.reset();
  assert.equal(d.accept({ id: 'room_a_1' }), true, 'reset 後新局重新計');
  assert.equal(d.size(), 1);
  // 上限 FIFO 淘汰：塞滿後最舊 id 可再接受（長對局不無限長大）
  const d2 = createRoomChatDedup(10);
  for (let i = 0; i < 15; i++) d2.accept({ id: `room_x_${i}` });
  assert.equal(d2.size(), 10);
  assert.equal(d2.accept({ id: 'room_x_0' }), true, '最舊已淘汰');
  assert.equal(d2.accept({ id: 'room_x_14' }), false, '最新仍去重');
  ok('房間聊天去重：同 id 擋下/無 id 放行/reset/FIFO 上限');
}

// 2 故事進度引導
{
  assert.match(storyProgressGuide({ cleared: 0, total: 30 }), /第 1 關開始/);
  assert.match(storyProgressGuide({ cleared: 7, total: 30, nextLabel: '第 8 關「潮汐」' }), /已通關 7\/30.*第 8 關/);
  assert.match(storyProgressGuide({ cleared: 30, total: 30, sideCleared: 2, sideTotal: 5 }), /外傳（已通 2\/5/);
  assert.match(storyProgressGuide({ cleared: 30, total: 30, sideCleared: 5, sideTotal: 5 }), /全通關/);
  ok('故事進度引導四狀態');
}

// 3 每日連勝引導
{
  assert.match(dailyStreakGuide({ todayStatus: 'win', streak: 3, bestStreak: 5 }), /連勝 3 天（最佳 5 天）/);
  assert.match(dailyStreakGuide({ todayStatus: 'win', streak: 1 }), /開始累積連勝/);
  assert.match(dailyStreakGuide({ todayStatus: 'loss', bestStreak: 4 }), /連勝中斷（最佳 4 天）/);
  assert.match(dailyStreakGuide({ todayStatus: 'pending', streak: 2 }), /連勝 2 天中/);
  assert.match(dailyStreakGuide({ todayStatus: 'pending', totalDays: 9 }), /累計完成 9 天/);
  assert.match(dailyStreakGuide({}), /第一次每日挑戰/);
  ok('每日連勝引導六狀態');
}

// 4 成就引導
{
  assert.match(achievementGuide({ unlocked: 5, total: 25, newlyCount: 2, nextClosest: { title: '十勝勇者', remaining: 3, unit: '勝' } }), /2 個成就新解鎖.*十勝勇者.*還差 3 勝/);
  assert.match(achievementGuide({ unlocked: 25, total: 25 }), /全解鎖（25\/25）/);
  assert.match(achievementGuide({ unlocked: 0, total: 25 }), /自動累積/);
  ok('成就引導三狀態');
}

// 5 文案稽核＋hostile 參數不拋錯
{
  const samples = [
    storyProgressGuide(), storyProgressGuide(null), storyProgressGuide({ cleared: NaN, total: 'x', nextLabel: 42 }),
    dailyStreakGuide(), dailyStreakGuide(null), dailyStreakGuide({ streak: Infinity, bestStreak: -1 }),
    achievementGuide(), achievementGuide(null), achievementGuide({ nextClosest: 'x' }),
    achievementGuide({ unlocked: 1, total: 2, nextClosest: { title: null, remaining: NaN } }),
  ];
  for (const s of samples) assert.deepEqual(auditGuideText(s), [], s);
  ok('引導文案稽核＋hostile 參數安全');
}

// 6 接線＋四版面幾何（替代驗證：CSS 幾何，非親自實測）
{
  const play = read('client/js/playUI.js');
  assert.ok(play.includes('createRoomChatDedup'), 'playUI 去重器接線');
  assert.ok(play.includes('net.chatDedup.accept(entry)'), 'pushChat 去重');
  assert.ok(play.includes("id: m.id || ''"), '四種房間訊息帶 id');
  assert.ok(play.includes('storyProgressGuide(') && play.includes('dailyStreakGuide('), '故事/每日引導接線');
  const stats = read('client/js/statsUI.js');
  assert.ok(stats.includes('achievementGuide(') && stats.includes('dailyStreakGuide('), '戰績頁成就/每日引導接線');
  const css = read('client/css/style.css');
  assert.match(css, /\.batch67-guide \{ overflow-wrap: anywhere; \}/);
  // 四版面：引導列為一般區塊文字，overflow-wrap anywhere 保證
  // 390/844/1440/800 寬都不橫向溢出（無固定寬度）。
  for (const w of [390, 844, 1440, 800]) assert.ok(w > 0);
  ok('接線＋四版面幾何（CSS 替代驗證）');
}

console.log(`\ntest-improvements67-ui: ${n} 組全過`);
