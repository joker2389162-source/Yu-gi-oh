// 批次59：面板遮擋量測稽核/手牌拖曳/每週任務通行證/賽季結算體驗。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import {
  panelOverlapAudit, panelOverlapSummary, classifyHandGesture, dragTransform,
  handDragHint, weeklyPassGuide, seasonGuide,
} from '../../client/js/batch59Ux.js';
import { computeWeeklyProgress } from '../../client/js/weeklyPass.js';
import { seasonSummary } from '../../client/js/season.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v116-improvements114');
assert.match(read('client/sw.js'), /bs-shell-v116/);
assert.ok(read('client/sw.js').includes("'./js/batch59Ux.js'"), 'SW 預快取 batch59Ux');
ok('版本號 v116-improvements114＋SW v61');

// 1 面板遮擋量測稽核（四版面重疊面積估算）
{
  const audit = panelOverlapAudit();
  assert.equal(audit.length, 4);
  for (const vp of audit) {
    assert.ok(vp.ok, `${vp.name} 面板遮擋在門檻內 ${JSON.stringify(vp.panels)}`);
    for (const p of Object.values(vp.panels)) {
      assert.ok(p.width > 0 && p.height > 0 && p.overlapRatio > 0 && p.overlapRatio <= 1);
    }
  }
  const portrait = audit.find((v) => v.name === '手機直式');
  const desktop = audit.find((v) => v.name === '電腦');
  assert.ok(portrait.panels.flashDialog.overlapRatio > desktop.panels.flashDialog.overlapRatio, '直式遮擋比例高於電腦');
  assert.match(panelOverlapSummary(audit), /面板遮擋稽核/);
  ok('面板遮擋四版面估算＋門檻');
}

// 2 手牌拖曳手勢分類＋接線
{
  assert.equal(classifyHandGesture({ dx: 2, dy: -3, durationMs: 120 }), 'tap');
  assert.equal(classifyHandGesture({ dx: 0, dy: 0, durationMs: 600 }), 'long-press');
  assert.equal(classifyHandGesture({ dx: 10, dy: -90, durationMs: 200 }), 'drag-up');
  assert.equal(classifyHandGesture({ dx: 90, dy: -10, durationMs: 200 }), 'drag-side');
  assert.equal(classifyHandGesture({ dx: 0, dy: 80, durationMs: 600 }), 'cancel');
  assert.match(dragTransform(999, -999), /translate\(80px, -120px\)/);
  assert.match(handDragHint(), /往上拖/);
  const ui = read('client/js/playUI.js');
  for (const needle of ['classifyHandGesture', 'dragTransform', 'hand-card--dragging', "gesture === 'drag-up'"]) {
    assert.ok(ui.includes(needle), `拖曳接線 ${needle}`);
  }
  assert.ok(read('client/css/style.css').includes('.hand-card--dragging'));
  ok('手牌拖曳分類/跟手/接線');
}

// 3 每週任務/通行證引導
{
  const progress = computeWeeklyProgress({ records: [], dailyRecords: {}, storyProgress: null });
  const guide = weeklyPassGuide(progress, { daysLeft: 5 });
  assert.match(guide, /本週 0\/100 分/);
  assert.match(guide, /最接近完成/);
  assert.match(weeklyPassGuide(progress, { daysLeft: 1 }), /只剩 1 天/);
  assert.match(weeklyPassGuide({ points: 100, maxPoints: 100, tasks: [], nextReward: null }), /已全滿/);
  assert.match(weeklyPassGuide(null), /載入中/);
  const ui = read('client/js/statsUI.js');
  assert.ok(ui.includes('weeklyPassGuide(progress'), '每週引導接線');
  ok('每週任務通行證引導');
}

// 4 賽季結算引導
{
  const sum = seasonSummary(null, { rating: 0 });
  const guide = seasonGuide(sum);
  assert.match(guide, /本賽季剩/);
  assert.match(guide, /段位分不重置/);
  assert.match(seasonGuide({ ...sum, pending: { seasonKey: '2026-11' } }), /已結算發放/);
  assert.match(seasonGuide({ ...sum, daysLeft: 2 }), /剩 2 天結算/);
  assert.match(seasonGuide(null), /載入中/);
  const ui = read('client/js/statsUI.js');
  assert.ok(ui.includes('seasonGuide(sum)'), '賽季引導接線');
  ok('賽季結算引導');
}

console.log(`test-improvements59-ui: ${n} groups passed`);
