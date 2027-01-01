// 批次121：2026-12-29 22:00 定時實測 v122 摩擦修復。
// 疲勞卡圖壓扁（Pixi 量測）/toast 疊蓋/召喚動畫/手牌露出與點選/
// Flash·攔截面板蓋右欄。純函式＋接線稽核（非實測）。
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { planPixiCards } from '../../client/js/pixiField.js';
import { fanOverlap } from '../../client/js/battlefield.js';
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
let groups = 0; const ok = (n) => { groups++; console.log('ok', n); };
{
  // 1) 疲勞：DOM rect 是旋轉後橫框（112x72），layout 是直式（90x140）；
  //    plan 必須用直式尺寸、中心對齊 rect 中心，長寬比不壓縮
  const [plan] = planPixiCards([{
    rect: { x: 100, y: 50, width: 112, height: 72 },
    layoutW: 90, layoutH: 140,
    inst: { uid: 'u1', cardId: 'BS36-028', cores: [1], exhausted: true },
    card: { id: 'BS36-028' },
  }]);
  assert.equal(plan.w, 90); assert.ok(Math.abs(plan.h-90*88/63)<0.01,'批次126比例校正63:88');
  assert.equal(plan.x + plan.w / 2, 100 + 112 / 2, '中心對齊');
  assert.equal(plan.y + plan.h / 2, 50 + 72 / 2, '中心對齊');
  assert.ok(plan.h > plan.w, '直式長寬比保持');
  // 無 layout 時退回 rect（舊呼叫相容）
  const [legacy] = planPixiCards([{
    rect: { x: 0, y: 0, width: 90, height: 126 },
    inst: { uid: 'u2', cardId: 'BS36-028', cores: [] }, card: { id: 'BS36-028' },
  }]);
  assert.equal(legacy.w, 90); assert.equal(legacy.h, 126);
  ok('疲勞 plan 用 layout 直式尺寸＋中心定位');
}
{
  // 2) 手牌露出寬：最小卡寬 64px 時每張至少露出 26px 可點
  for (const n of [2, 4, 5, 6, 7, 8, 9, 12]) {
    assert.ok(64 + fanOverlap(n) >= 26, `n=${n} 露出 ${64 + fanOverlap(n)}px`);
  }
  assert.equal(fanOverlap(1), 0);
  ok('手牌最小露出寬');
}
{
  // 3) 接線：Pixi 只旋轉一次/動畫重同步/toast 限量靠邊/結算半透明/
  //    召喚動畫減弱/點手牌必開面板/面板收窄/版號
  const pixi = read('../../client/js/pixiField.js');
  assert.match(pixi, /layoutW: el\.offsetWidth/);
  assert.match(pixi, /lastAnimatedResyncKey/);
  assert.ok(!pixi.includes('sp.scale.x *= 0.8'), '不再二次壓縮');
  const css = read('../../client/css/style.css');
  assert.match(css, /\.bf-topstack:has\(\.effect-log\) \.bf-automsg\{display:none\}/);
  assert.match(css, /\.battlefield \.game-over\{[^}]*rgba\(12,16,24,\.86\)/);
  assert.match(css, /@keyframes fx-enter\{\s*0%\{opacity:\.35;transform:translateY\(18px\) scale\(\.92\)/);
  assert.match(css, /margin-left:var\(--fan-overlap,-24px\)/);
  assert.match(css, /width:min\(360px,36vw\)/);
  assert.match(css, /\.combat-pairing\{white-space:normal;overflow-wrap:anywhere/);
  assert.match(css, /\.field-card--exhausted \.fc-rest108\{top:6px;right:6px/);
  const play = read('../../client/js/playUI.js');
  assert.match(play, /ttlMs: 3500/);
  assert.match(play, /showMs: 1200/);
  assert.match(play, /點手牌一律選取＋開操作面板/);
  assert.match(read('../../client/js/pwa.js'), /v129-improvements127/);
  assert.match(read('../../client/sw.js'), /bs-shell-v129/);
  ok('接線/CSS/版號');
}
console.log(`test-improvements121-ui: ${groups} groups passed`);
