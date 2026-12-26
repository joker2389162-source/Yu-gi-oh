// 批次87：手機目標點選連線、破壞/離場飛行碎裂、直式對手場地、召喚登場。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  touchTargetLinkPlan, destroyFxPlan, summonEnterPlan,
  opponentFieldPortraitAudit,
} from '../../client/js/batch73Ux.js';

let groups = 0;
const ok = (name) => { groups++; console.log(`ok ${groups} - ${name}`); };
const playUI = readFileSync(new URL('../../client/js/playUI.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../../client/css/style.css', import.meta.url), 'utf8');

// 1. 手機點選連線：觸控按下即畫、拖移跟隨、放開保留；滑鼠 hover 不變
{
  const down = touchTargetLinkPlan({ pointerType: 'touch', event: 'pointerdown' });
  assert.equal(down.draw, true);
  assert.ok(down.persistMs >= 1000 && down.keepAfterClick);
  assert.match(down.labelSuffix, /已點選/);
  assert.equal(touchTargetLinkPlan({ pointerType: 'pen', event: 'pointermove' }).followDrag, true);
  assert.equal(touchTargetLinkPlan({ pointerType: 'touch', event: 'pointerup' }).keepAfterClick, true);
  assert.equal(touchTargetLinkPlan({ pointerType: 'mouse', event: 'mouseenter' }).draw, true);
  assert.equal(touchTargetLinkPlan({ pointerType: 'mouse', event: 'pointerdown' }).draw, false);
  assert.match(playUI, /elementFromPoint/, '拖移換目標接線');
  assert.match(playUI, /targetLinkKeepUntil/, '點選後保留連線接線');
  assert.match(css, /field-card--target-candidate:active/, '按下金框');
  ok('手機目標點選連線（無 hover）');
}
// 2. 破壞/離場：飛向該方棄牌區、碎片、封頂、不擋操作
{
  const mine = destroyFxPlan({ goneCount: 2, owner: 'me' });
  assert.equal(mine.trashCorner, 'br');
  assert.equal(mine.shards, 8);
  assert.equal(mine.pointerEventsNone, true);
  const opp = destroyFxPlan({ goneCount: 6, owner: 'opp' });
  assert.equal(opp.trashCorner, 'tl');
  assert.equal(opp.shown, 4);
  assert.equal(opp.overflow, 2);
  assert.match(playUI, /fx-shard/, '碎片接線');
  assert.match(playUI, /fx-destroy-label/, '破壞標籤接線');
  assert.match(css, /@keyframes fx-shard-fly/);
  assert.match(css, /prefers-reduced-motion[\s\S]*fx-shard/, '減少動態關碎片');
  ok('破壞/離場飛行與碎裂');
}
// 3. 直式對手場地多隻：隻數、提示不蓋卡、名稱/核心可辨、疲勞不溢出
{
  for (const [w, h] of [[390, 844], [360, 640], [540, 1171]]) {
    const a = opponentFieldPortraitAudit({ width: w, height: h, fieldCount: 6 });
    assert.equal(a.owner, 'opp');
    assert.match(a.countChip, /對手場上 6 隻/);
    assert.ok(a.nameReadable && a.badgeReadable && a.coreReadable);
    assert.ok(a.exhaustedFits && a.exhaustedArtScale < 0.8);
  }
  const eight = opponentFieldPortraitAudit({ width: 390, height: 844, fieldCount: 8 });
  assert.equal(eight.scrollable, true);
  assert.equal(eight.hintCoversCards, false);
  assert.ok(eight.hintClearancePx >= 24);
  assert.equal(opponentFieldPortraitAudit({ width: 390, height: 844, fieldCount: 3 }).countChip, '');
  assert.match(css, /bf-opp-count-chip/);
  assert.match(css, /bf-half--opp \.field--scrollable \{ padding-top: 26px/);
  ok('直式對手場地多隻排版');
}
// 4. 召喚登場：方向、依序延遲、光圈＋標籤
{
  const me = summonEnterPlan({ count: 3, index: 0, owner: 'me' });
  assert.equal(me.from, 'bottom');
  assert.equal(me.delayMs, 0);
  const opp = summonEnterPlan({ count: 3, index: 2, owner: 'opp' });
  assert.equal(opp.from, 'top');
  assert.equal(opp.delayMs, 180);
  assert.equal(opp.className, 'field-card--enter-opp');
  assert.ok(opp.ring && /登場/.test(opp.label));
  assert.ok(summonEnterPlan({ count: 9, index: 8 }).delayMs <= 450, '延遲封頂');
  assert.match(playUI, /fc-enter-ring/, '光圈接線');
  assert.match(css, /@keyframes fx-enter-opp/);
  assert.match(css, /@keyframes fx-enter-ring/);
  ok('召喚登場動畫');
}
// 5. 版號
{
  const pwa = readFileSync(new URL('../../client/js/pwa.js', import.meta.url), 'utf8');
  const sw = readFileSync(new URL('../../client/sw.js', import.meta.url), 'utf8');
  assert.match(pwa, /v115-improvements113/);
  assert.match(sw, /bs-shell-v115/);
  ok('版號 v89');
}
console.log(`test-improvements87-ui: ${groups} groups passed`);
