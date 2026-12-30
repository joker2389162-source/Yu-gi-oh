// 批次123：2026-12-30 22:00 定時實測 v124 摩擦修復。
// 疲勞卡巨大化根因＝Sprite scale 被覆寫成 0.72（紋理原尺寸×0.72）；
// 改乘上 base scale。同 uid 去重防雙影像。純函式＋接線稽核（非實測）。
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { planPixiCards, exhaustedScale, EXHAUSTED_SCALE } from '../../client/js/pixiField.js';
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
let groups = 0; const ok = (n) => { groups++; console.log('ok', n); };
{
  // Sprite width=90、紋理寬 384 → base scale 90/384≈0.234；
  // 疲勞後寬 = 384×base×0.72 = 64.8（縮小），不是 384×0.72=276（巨大化）
  const base = 90 / 384;
  const s = exhaustedScale(base, 140 / 537);
  assert.ok(Math.abs(384 * s.x - 90 * EXHAUSTED_SCALE) < 0.001, `疲勞寬 ${384 * s.x}`);
  assert.ok(384 * s.x < 90, '疲勞卡必須比直立小');
  // Container base=1 時維持 0.72
  assert.equal(exhaustedScale(1, 1).x, EXHAUSTED_SCALE);
  ok('疲勞縮放乘 base scale 不覆寫');
}
{
  const entry = (uid, x) => ({ rect: { x, y: 0, width: 90, height: 140 },
    layoutW: 90, layoutH: 140, inst: { uid, cardId: 'BS36-028', cores: [{}], exhausted: true },
    card: { id: 'BS36-028' } });
  const plans = planPixiCards([entry('u1', 0), entry('u1', 200), entry('u2', 400)]);
  assert.equal(plans.length, 2, '同 uid 只畫一次');
  ok('同 uid 去重');
}
{
  const pixi = read('../../client/js/pixiField.js');
  assert.match(pixi, /批次123/);
  assert.doesNotMatch(pixi, /obj\.scale\.set\(0\.72\)/);
  const css = read('../../client/css/style.css');
  assert.match(css, /\.flash-box\{max-height:62dvh;overflow-y:auto/);
  assert.match(css, /\.flash-box \.block-choices\{position:sticky;bottom:0/);
  assert.match(css, /width:min\(320px,32vw\)/);
  assert.match(read('../../client/js/pwa.js'), /v126-improvements124/);
  assert.match(read('../../client/sw.js'), /bs-shell-v126/);
  ok('接線/CSS/版號');
}
console.log(`test-improvements123-ui: ${groups} groups passed`);
