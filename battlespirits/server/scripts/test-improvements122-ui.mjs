// 批次122：2026-12-30 06:00 定時實測 v123 摩擦修復。
// toast 容器靠左限量/結算淺字/Pixi 尺寸夾限/攔截鈕常駐。純函式＋接線稽核（非實測）。
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { planPixiCards } from '../../client/js/pixiField.js';
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
let groups = 0; const ok = (n) => { groups++; console.log('ok', n); };
{
  // 異常巨大 layout（400x120 橫條）必須夾限＋強制直式長寬比
  const [big] = planPixiCards([{ rect: { x: 0, y: 0, width: 300, height: 90 },
    layoutW: 400, layoutH: 120, inst: { uid: 'u1', cardId: 'BS36-028', cores: [], exhausted: true },
    card: { id: 'BS36-028' } }]);
  assert.ok(big.w <= 190 && big.h > big.w, `夾限 ${big.w}x${big.h}`);
  // 正常尺寸不變
  const [normal] = planPixiCards([{ rect: { x: 100, y: 50, width: 112, height: 72 },
    layoutW: 90, layoutH: 140, inst: { uid: 'u2', cardId: 'BS36-028', cores: [] },
    card: { id: 'BS36-028' } }]);
  assert.equal(normal.w, 90); assert.ok(Math.abs(normal.h-90*88/63)<0.01,'批次126比例校正63:88');
  ok('Pixi 尺寸夾限與長寬比');
}
{
  const css = read('../../client/css/style.css');
  assert.match(css, /bf-topstack:not\(:has\(\.flash-box[\s\S]{0,200}transform:none/);
  assert.match(css, /\.bf-topstack:has\(\.flash-box,\.combat-box\) \.effect-log/);
  assert.match(css, /\.battlefield \.game-over\{color:#f5f7fa\}/);
  assert.match(css, /\.combat-box \.block-choices\{bottom:0/);
  assert.match(css, /\.bf-flash-toggle\{\s*\n?\s*top:calc\(8px/); // 批次124 移右上
  const pixi = read('../../client/js/pixiField.js');
  assert.match(pixi, /批次122/); assert.match(pixi, /exhaustedScale/);
  assert.match(read('../../client/js/pwa.js'), /v129-improvements127/);
  assert.match(read('../../client/sw.js'), /bs-shell-v129/);
  ok('接線/CSS/版號');
}
console.log(`test-improvements122-ui: ${groups} groups passed`);
