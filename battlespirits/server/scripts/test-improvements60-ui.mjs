// 批次60：拖曳換節點跟手保留/直式 Flash 遮擋/排行榜/推播提醒體驗。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import {
  createHandDragSession, updateHandDragSession, dragRestoreState,
  shouldSuppressHandClick, portraitFlashOverlap, PORTRAIT_FLASH_GEOMETRY,
  leaderboardGuide, pushReminderGuide,
} from '../../client/js/batch60Ux.js';
import { panelOverlapAudit } from '../../client/js/batch59Ux.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v105-improvements103');
assert.match(read('client/sw.js'), /bs-shell-v105/);
assert.ok(read('client/sw.js').includes("'./js/batch60Ux.js'"), 'SW 預快取 batch60Ux');
ok('版本號 v105-improvements103＋SW v62');

// 1 拖曳 session 跨 render 跟手保留
{
  const s = createHandDragSession({ idx: 2, cardId: 'BS01-001', x: 100, y: 500, now: 1000 });
  assert.equal(dragRestoreState(s, ['a', 'b', 'BS01-001']), null, '未拖曳不套 transform');
  updateHandDragSession(s, { x: 104, y: 430 });
  assert.equal(s.dragging, true);
  const r = dragRestoreState(s, ['a', 'b', 'BS01-001']);
  assert.equal(r.idx, 2);
  assert.match(r.transform, /translate\(4px, -70px\)/);
  assert.equal(r.className, 'hand-card--dragging');
  assert.equal(dragRestoreState(s, ['a', 'b', 'OTHER']), null, '手牌已變不套到別張');
  assert.equal(dragRestoreState(s, ['a']), null, 'idx 超界不套');
  s.longPressed = true;
  assert.equal(dragRestoreState(s, ['a', 'b', 'BS01-001']), null, '長按不套拖曳');
  s.longPressed = false;
  s.suppressClickUntil = 2000;
  assert.equal(shouldSuppressHandClick(s, 1500), true, 'pointerup 後 click 抑制');
  assert.equal(shouldSuppressHandClick(s, 2500), false, '時間窗外不抑制');
  assert.equal(shouldSuppressHandClick(null), false);
  const play = read('client/js/playUI.js');
  assert.match(play, /handDragSession = createHandDragSession/, 'session 外層保存');
  assert.match(play, /dragRestoreState\(handDragSession, handIds\)/, 'render 後套回跟手');
  assert.match(play, /shouldSuppressHandClick\(session\)/, 'click 抑制跨節點');
  ok('拖曳 session 跨 render 跟手保留＋接線');
}

// 2 直式 Flash 面板遮擋降低
{
  const p = portraitFlashOverlap({ width: 390, height: 844 });
  assert.equal(p.width, Math.round(390 * 0.86));
  assert.ok(p.overlapRatio < 0.3, `直式 Flash 估遮 ${p.overlapRatio} < 30%`);
  const audit = panelOverlapAudit();
  const portrait = audit.find((v) => v.name === '手機直式');
  assert.ok(portrait.panels.flashDialog.overlapRatio < 0.3, '稽核幾何同步更新');
  assert.ok(audit.every((v) => v.ok), '四版面遮擋門檻全過');
  const css = read('client/css/style.css');
  assert.match(css, /\.battlefield--portrait \.flash-box, \.battlefield--portrait \.combat-box \{[^}]*86vw/, '直式 Flash 86vw');
  assert.match(css, /\.battlefield--portrait \.bf-topstack \{ max-height: 22dvh; \}/, '直式 topstack 22dvh');
  assert.equal(PORTRAIT_FLASH_GEOMETRY.stackMaxDvh, 0.22);
  ok('直式 Flash 面板遮擋降低（86vw/22dvh）');
}

// 3 排行榜引導
{
  assert.match(leaderboardGuide({ localRows: [{ isSelf: true }] }), /本機榜目前只有你/);
  assert.match(leaderboardGuide({ localRows: [{ isSelf: true }, { isSelf: false }] }), /1 位好友/);
  assert.match(leaderboardGuide({ submitted: true, globalRows: [] }), /第一名/);
  const rows = [
    { rank: 1, name: '甲', rating: 900, isSelf: false },
    { rank: 2, name: '你', rating: 850, isSelf: true },
  ];
  assert.match(leaderboardGuide({ submitted: true, globalRows: rows, selfRank: 2 }), /第 2 名.*再 51 分.*甲/);
  assert.match(leaderboardGuide({
    submitted: true, selfRank: 1,
    globalRows: [{ rank: 1, name: '你', rating: 900, isSelf: true }],
  }), /第 1 名/);
  assert.match(leaderboardGuide({
    submitted: true, globalRows: [{ rank: 1, name: '甲', rating: 900, isSelf: false }],
  }), /不在前 1 名/);
  assert.match(read('client/js/statsUI.js'), /leaderboardGuide\(\{ localRows: board\.rows/, '戰績頁接線');
  ok('排行榜引導（未上報/名次/差分）');
}

// 4 推播/提醒引導
{
  assert.match(pushReminderGuide({}), /尚未開啟提醒/);
  assert.match(pushReminderGuide({ pushEnabled: true }), /伺服器推播已開啟.*網站關閉也收到/);
  assert.match(pushReminderGuide({ pushEnabled: true, todayDone: true }), /今日挑戰已完成.*不會再提醒/);
  assert.match(pushReminderGuide({ support: 'unsupported' }), /不支援伺服器推播/);
  assert.match(pushReminderGuide({ support: 'unsupported', localEnabled: true }), /本機通知/);
  assert.match(pushReminderGuide({ permission: 'denied' }), /權限已被瀏覽器封鎖/);
  assert.match(pushReminderGuide({ localEnabled: true, time: '21:30' }), /21:30/);
  assert.match(read('client/js/pushNotify.js'), /pushReminderGuide\(\{/, '推播面板接線');
  ok('推播/提醒引導（支援/權限/今日完成）');
}

// 5 四版面幾何：直式 Flash 寬不超版面、引導不截斷
{
  for (const vp of [{ width: 390, height: 844 }, { width: 844, height: 390 },
    { width: 1440, height: 900 }, { width: 800, height: 1000 }]) {
    const p = portraitFlashOverlap(vp);
    assert.ok(p.width <= vp.width && p.overlapRatio <= 1);
  }
  assert.match(read('client/css/style.css'), /\.batch60-guide \{ overflow-wrap: anywhere; \}/);
  ok('四版面幾何＋引導不截斷');
}
console.log(`test-improvements60-ui: ${n} groups passed`);
