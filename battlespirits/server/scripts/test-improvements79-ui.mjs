// 批次79：直式觀戰/結算重賽/首頁雙入口難度/紀錄篩選。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import { LOG_FILTERS, logEntryCategory, filterLogTimeline, logTimeline } from '../../client/js/battlefield.js';
import {
  quickDifficultyStorageKey, resolveQuickDifficulty,
  spectatorPortraitAudit, gameOverPortraitAudit, logFilterPortraitAudit,
} from '../../client/js/batch73Ux.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v104-improvements102');
assert.match(read('client/sw.js'), /bs-shell-v104/);
ok('版本號 v104-improvements102＋SW v81');
const css = read('client/css/style.css');
const portrait = [[390, 844], [360, 640], [540, 1171]];
const landscape = [[844, 390], [1440, 900]];
{
  // 直式觀戰：抽屜 92vw、彈幕輸入 16px/48、表情 44、彈幕層避頂部
  for (const [w, h] of portrait) {
    const a = spectatorPortraitAudit({ width: w, height: h });
    assert.ok(a.noHorizontalOverflow && a.tappable && a.iosNoZoom, `${w}x${h}`);
    assert.ok(a.danmakuTop >= 112 && a.chatLogMaxH > 0);
  }
  for (const [w, h] of landscape) assert.ok(spectatorPortraitAudit({ width: w, height: h }).panelW <= 340);
  assert.match(css, /\.chat-drawer--open \.chat-panel \{ width: min\(340px, 92vw\)/);
  assert.match(css, /\.danmaku-layer \{ top: 112px/);
  assert.ok(read('client/js/playUI.js').includes('chat-drawer--spectator'), '觀戰抽屜標記');
  ok('直式觀戰（抽屜不溢出/彈幕輸入/表情熱區/彈幕層避頂部）');
}
{
  // 直式結算/重賽：主按鈕 sticky 常駐 56、次要 48、一屏內
  for (const [w, h] of portrait) {
    const a = gameOverPortraitAudit({ width: w, height: h });
    assert.ok(a.noHorizontalOverflow && a.tappable && a.primarySticky, `${w}x${h}`);
    assert.ok(a.primaryH >= 52 && a.secondaryH >= 44 && a.maxH <= h * 0.62 + 1);
  }
  assert.match(css, /\.game-over button\.game-over-btn--primary \{\s*\n?\s*position: sticky/);
  assert.match(css, /\.rematch-status \{ display: block/);
  ok('直式結算/重賽（主按鈕常駐可見）');
}
{
  // 首頁雙入口難度：分開記、未選退回全域、首頁/對戰頁共用
  assert.equal(quickDifficultyStorageKey('standard'), 'bs_quick_difficulty_standard');
  assert.equal(quickDifficultyStorageKey('eternal'), 'bs_quick_difficulty_eternal');
  assert.equal(resolveQuickDifficulty('hard', 'easy'), 'hard');
  assert.equal(resolveQuickDifficulty('', 'easy'), 'easy', '未選退回全域');
  assert.equal(resolveQuickDifficulty('bogus', 'bogus'), 'normal');
  const html = read('client/index.html');
  const app = read('client/js/app.js');
  const play = read('client/js/playUI.js');
  for (const id of ['home-difficulty-standard', 'home-difficulty-eternal'])
    assert.ok(html.includes(id) && app.includes('home-difficulty-'), id);
  for (const id of ['quick-difficulty-standard', 'quick-difficulty-eternal'])
    assert.ok(play.includes(id), id);
  assert.ok(play.includes('resolveQuickDifficulty(storedDiff, defaultAiDifficulty())'), '開局用賽制難度');
  ok('首頁雙入口難度選擇（分開記/退回全域/雙頁共用）');
}
{
  // 紀錄篩選：分類正確、空組移除、未知篩選＝全部、計數鈕接線
  assert.equal(logEntryCategory({ type: 'effect' }), 'effect');
  assert.equal(logEntryCategory({ type: 'activate-burst' }), 'effect');
  assert.equal(logEntryCategory({ type: 'declare-attack' }), 'attack');
  assert.equal(logEntryCategory({ type: 'life-damage' }), 'attack');
  assert.equal(logEntryCategory({ type: 'summon' }), 'summon'); // 批次80 起召喚自成一類
  assert.equal(logEntryCategory(null), 'other');
  const groups = logTimeline([
    { type: 'step', turn: 1, activePlayer: 0 },
    { type: 'summon', player: 0, cardId: 'A' },
    { type: 'effect', player: 0, cardId: 'A' },
    { type: 'declare-attack', player: 0, cardId: 'A' },
    { type: 'step', turn: 2, activePlayer: 1 },
    { type: 'effect', player: 1, cardId: 'B' },
  ], 0, (id) => id);
  const eff = filterLogTimeline(groups, 'effect');
  assert.equal(eff.length, 2);
  assert.ok(eff.every((g) => g.rows.every((r) => r.category === 'effect')));
  const atk = filterLogTimeline(groups, 'attack');
  assert.equal(atk.length, 1, '無攻擊的回合組移除');
  assert.equal(filterLogTimeline(groups, 'all'), groups);
  assert.equal(filterLogTimeline(groups, 'bogus'), groups);
  assert.deepEqual(LOG_FILTERS.map((f) => f.id), ['all', 'effect', 'attack', 'summon', 'core']); // 批次80 加召喚/核心
  for (const [w, h] of portrait) {
    const a = logFilterPortraitAudit({ width: w, height: h });
    assert.ok(a.noHorizontalOverflow && a.tappable && a.sticky, `${w}x${h}`);
  }
  const play = read('client/js/playUI.js');
  assert.ok(play.includes('data-log-filter') && play.includes('logCounts'), '篩選鈕＋計數');
  assert.match(css, /\.bf-log-filters \{[^}]*position: sticky/);
  ok('對戰紀錄篩選（只看效果/攻擊＋計數＋空組移除）');
}
console.log(`test-improvements79-ui: ${n} groups passed`);
