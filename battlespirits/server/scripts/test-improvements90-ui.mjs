// 批次90：跨批效果消滅歸因、直式核心消滅對話框複查、
// 棄牌區點看卡效果、生命區點看說明。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  effectVanishNoticePlan, coreVanishPortraitAudit,
  trashZonePeekPlan, lifeZoneInfoPlan,
} from '../../client/js/batch73Ux.js';

let groups = 0;
const ok = (name) => { groups++; console.log(`ok ${groups} - ${name}`); };
const playUI = readFileSync(new URL('../../client/js/playUI.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../../client/css/style.css', import.meta.url), 'utf8');

// 1. 跨批歸因：移除在上一批、消滅在下一批仍講清楚；逾期不猜
{
  const b1 = effectVanishNoticePlan({ viewer: 0, entries: [
    { type: 'effect', action: 'coreRemove', cardId: 'M1' }] });
  assert.equal(b1.count, 0);
  assert.deepEqual(b1.carry, { action: 'coreRemove', ageBatches: 0 });
  const b2 = effectVanishNoticePlan({ viewer: 0, priorCoreEffect: b1.carry, entries: [
    { type: 'vanish', player: 0, cardId: 'S1', cardName: '測試龍' }] });
  assert.equal(b2.count, 1);
  assert.equal(b2.crossBatchCount, 1);
  assert.equal(b2.notices[0].crossBatch, true);
  assert.match(b2.notices[0].text, /你的「測試龍」核心被效果移除、低於 Lv1 維持而消滅/);
  assert.equal(b2.carry, null, '歸因完清掉 carry');
  // 同批已歸因 → 下一批手動消滅不誤歸因
  const same = effectVanishNoticePlan({ viewer: 0, entries: [
    { type: 'effect', action: 'coreMove' },
    { type: 'vanish', player: 1, cardName: '對手獸' }] });
  assert.equal(same.count, 1); assert.equal(same.carry, null);
  const manual = effectVanishNoticePlan({ viewer: 0, priorCoreEffect: same.carry, entries: [
    { type: 'vanish', player: 0, cardName: '手動龍' }] });
  assert.equal(manual.count, 0, '手動消滅不誤歸因');
  // carry 保留 2 批、逾期丟棄
  let c = b1.carry;
  c = effectVanishNoticePlan({ viewer: 0, priorCoreEffect: c, entries: [] }).carry;
  assert.ok(c, '下一批仍保留');
  c = effectVanishNoticePlan({ viewer: 0, priorCoreEffect: c, entries: [] }).carry;
  assert.equal(c, null, '保留 2 批後丟棄');
  const expired = effectVanishNoticePlan({ viewer: 0, priorCoreEffect: c, entries: [
    { type: 'vanish', player: 0, cardName: '太晚龍' }] });
  assert.equal(expired.count, 0, '逾期不猜');
  assert.match(playUI, /pendingVanishCarry/, '跨批 carry 接線');
  assert.match(playUI, /priorCoreEffect: pendingVanishCarry/);
  ok('跨批效果消滅歸因');
}
// 2. 直式核心消滅對話框：92vw、按鈕全寬 ≥52、取消在上
{
  for (const [w, h] of [[390, 844], [360, 640], [540, 1171], [320, 640]]) {
    const a = coreVanishPortraitAudit({ width: w, height: h });
    assert.equal(a.portrait, true);
    assert.ok(a.fitsWidth, `${w} 不溢出`);
    assert.ok(a.panelW <= Math.floor(w * 0.92) + 1);
    assert.ok(a.buttonH >= 52);
    assert.equal(a.cancelFirst, true);
    assert.equal(a.defaultFocus, 'cancel');
  }
  assert.match(css, /\.core-vanish-panel \{ max-width: 92vw; width: 92vw; \}/);
  assert.match(css, /\.core-vanish-cancel, \.core-vanish-confirm \{\s*width: 100%; min-height: 52px/);
  ok('直式核心消滅對話框');
}
// 3. 棄牌區整區可點看卡效果（公開資訊）
{
  const mine = trashZonePeekPlan({ mine: true, count: 3, coreTrash: 5 });
  assert.match(mine.title, /你的棄牌區（3 張・付掉核心 ◆5）/);
  assert.equal(mine.publicInfo, true);
  assert.equal(mine.wholeZoneClickable, true);
  assert.match(mine.hintText, /點卡名看效果/);
  assert.match(trashZonePeekPlan({ mine: false, count: 0 }).title, /對手的棄牌區/);
  assert.match(playUI, /data-trash-owner/, '棄牌整區可點');
  assert.match(playUI, /openTrashViewer\(el\.dataset\.trashOwner\)/);
  assert.match(playUI, /trashZonePeekPlan/);
  assert.match(css, /\.bf-trash\[data-trash-owner\]/);
  ok('棄牌區點看卡效果');
}
// 4. 生命區點看說明
{
  const info = lifeZoneInfoPlan({ mine: true, life: 3 });
  assert.match(info.title, /你的生命（目前 3）/);
  assert.ok(info.lines.some((l) => /歸零就輸/.test(l)));
  assert.ok(info.lines.some((l) => /符號數扣生命/.test(l)));
  assert.ok(info.lines.some((l) => /不是可用核心/.test(l)));
  assert.match(lifeZoneInfoPlan({ mine: true, life: 1 }).hintText, /最後 1 點/);
  assert.match(playUI, /data-life-owner/, '生命整區可點');
  assert.match(playUI, /openLifeInfo\(el\.dataset\.lifeOwner\)/);
  assert.match(css, /\.life-info-panel/);
  ok('生命區點看說明');
}
// 5. 版號
{
  const pwa = readFileSync(new URL('../../client/js/pwa.js', import.meta.url), 'utf8');
  const sw = readFileSync(new URL('../../client/sw.js', import.meta.url), 'utf8');
  assert.match(pwa, /v116-improvements114/);
  assert.match(sw, /bs-shell-v116/);
  ok('版號 v92');
}
console.log(`test-improvements90-ui: ${groups} groups passed`);
