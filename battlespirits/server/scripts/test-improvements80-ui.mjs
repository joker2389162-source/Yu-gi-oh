// 批次80：直式教學/故事引導、直式每日/謎題、紀錄篩選召喚/核心、
// 雙入口設定一鍵重置。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import { LOG_FILTERS, logEntryCategory, filterLogTimeline, logTimeline } from '../../client/js/battlefield.js';
import {
  quickEntrySettingKeys, resetQuickEntrySettings,
  tutorialStoryPortraitAudit, dailyPuzzlePortraitAudit, logFilterPortraitAudit,
} from '../../client/js/batch73Ux.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v103-improvements101');
assert.match(read('client/sw.js'), /bs-shell-v103/);
ok('版本號 v103-improvements101＋SW v82');
const css = read('client/css/style.css');
const portrait = [[390, 844], [360, 640], [540, 1171]];
const landscape = [[844, 390], [1440, 900]];
{
  // 直式教學/故事對局引導：引導卡避手牌、主按鈕全寬、導覽兩欄
  for (const [w, h] of portrait) {
    const a = tutorialStoryPortraitAudit({ width: w, height: h });
    assert.ok(a.noHorizontalOverflow && a.tappable && a.primaryFullRow, `${w}x${h}`);
    assert.ok(a.cardBottom >= 156 && a.primaryH >= 52 && a.btnH >= 48);
  }
  assert.match(css, /\.guided-tutorial-card \{ left: 8px; right: 124px/);
  assert.match(css, /\.guided-actions \.guided-btn--primary \{ flex-basis: 100%; min-height: 52px/);
  assert.match(css, /\.battlefield--portrait #mission-next \{ flex-basis: 100%/);
  assert.match(css, /\.tutorial-entry button \{ width: 100%; min-height: 56px/);
  ok('直式教學/故事引導（避手牌/主按鈕全寬/導覽兩欄）');
}
{
  // 直式每日挑戰/謎題：開始鈕全寬、提醒時間不放大、選項全寬
  for (const [w, h] of portrait) {
    const a = dailyPuzzlePortraitAudit({ width: w, height: h });
    assert.ok(a.noHorizontalOverflow && a.tappable && a.iosNoZoom, `${w}x${h}`);
    assert.ok(a.startH >= 56 && a.optionH >= 56 && a.timeInputH >= 48);
  }
  assert.match(css, /#daily-start-btn \{ width: 100%; min-height: 56px/);
  assert.match(css, /\.daily-notify-row input\[type="time"\] \{[^}]*font-size: 16px/);
  assert.match(css, /\.daily-puzzle-option \{ width: 100%; min-height: 56px/);
  assert.match(css, /\.daily-puzzle-giveup \{ width: 100%; min-height: 48px/);
  ok('直式每日挑戰/謎題（開始/選項全寬、提醒輸入 16px）');
}
{
  // 紀錄篩選加召喚/核心：分類正確、空組移除、計數接線、五顆兩列
  assert.deepEqual(LOG_FILTERS.map((f) => f.id),
    ['all', 'effect', 'attack', 'summon', 'core']);
  for (const t of ['summon', 'burst-summon', 'soul-summon', 'manifest', 'kourin'])
    assert.equal(logEntryCategory({ type: t }), 'summon', t);
  for (const t of ['attach-core', 'detach-core', 'move-core', 'swap-soul-core', 'pay-cost-from-field'])
    assert.equal(logEntryCategory({ type: t }), 'core', t);
  assert.equal(logEntryCategory({ type: 'effect', action: 'coreToReserve' }), 'core');
  assert.equal(logEntryCategory({ type: 'combat-pay' }), 'attack', '戰鬥付費仍歸攻擊');
  assert.equal(logEntryCategory({ type: 'effect' }), 'effect');
  assert.equal(logEntryCategory(null), 'other');
  const groups = logTimeline([
    { type: 'step', turn: 1, activePlayer: 0 },
    { type: 'summon', player: 0, cardId: 'A' },
    { type: 'attach-core', player: 0, cardId: 'A', amount: 2 },
    { type: 'effect', player: 0, cardId: 'A' },
    { type: 'step', turn: 2, activePlayer: 1 },
    { type: 'move-core', player: 1, amount: 1 },
  ], 0, (id) => id);
  const sum = filterLogTimeline(groups, 'summon');
  assert.equal(sum.length, 1);
  assert.ok(sum.every((g) => g.rows.every((r) => r.category === 'summon')));
  const core = filterLogTimeline(groups, 'core');
  assert.equal(core.length, 2, '兩回合都有核心事件');
  assert.ok(core.every((g) => g.rows.every((r) => r.category === 'core')));
  assert.equal(filterLogTimeline(groups, 'bogus'), groups);
  for (const [w, h] of portrait) {
    const a = logFilterPortraitAudit({ width: w, height: h });
    assert.ok(a.noHorizontalOverflow && a.tappable && a.sticky && a.rows === 2, `${w}x${h}`);
  }
  for (const [w, h] of landscape)
    assert.ok(logFilterPortraitAudit({ width: w, height: h }).noHorizontalOverflow);
  const play = read('client/js/playUI.js');
  assert.ok(play.includes('summon: 0, core: 0'), '計數含召喚/核心');
  assert.match(css, /\.bf-log-filters \{ flex-wrap: wrap; \}/);
  ok('對戰紀錄篩選（加召喚/核心＋計數＋空組移除）');
}
{
  // 雙入口設定一鍵重置：清 6 個記憶、全域難度不動、拋錯防禦、雙頁接線
  const keys = quickEntrySettingKeys();
  assert.equal(keys.length, 6);
  assert.ok(!keys.includes('bs_ai_difficulty'), '全域難度不動');
  const store = new Map([...keys.map((k) => [k, 'x']), ['bs_ai_difficulty', 'hard']]);
  const cleared = resetQuickEntrySettings({
    removeItem: (k) => store.delete(k),
  });
  assert.equal(cleared, 6);
  assert.deepEqual([...store.keys()], ['bs_ai_difficulty']);
  assert.equal(resetQuickEntrySettings(null), 6, '無 storage 不拋錯');
  assert.equal(resetQuickEntrySettings({
    removeItem: () => { throw new Error('denied'); },
  }), 0, '隱私模式逐一吞錯');
  const html = read('client/index.html');
  const app = read('client/js/app.js');
  const play = read('client/js/playUI.js');
  assert.ok(html.includes('home-quick-reset-btn') && app.includes('home-quick-reset-btn'));
  assert.ok(play.includes('quick-entry-reset-btn'));
  assert.ok(app.includes('resetQuickEntrySettings(localStorage)'));
  assert.ok(play.includes('resetQuickEntrySettings(localStorage)'));
  assert.match(css, /\.quick-entry-reset-btn \{ min-height: 48px/);
  ok('雙入口設定一鍵重置（清 6 記憶/全域不動/雙頁共用）');
}
console.log(`test-improvements80-ui: ${n} groups passed`);
