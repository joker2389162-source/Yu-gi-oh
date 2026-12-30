// 批次120 緊急修復：Pixi 卡圖佔位框（wsrv URL 無副檔名，Assets.load 判型失敗）
// ＋紋理晚到 stale closure 不重繪＋斜線過密。純函式＋接線稽核（非實測）。
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { loadArtTexture, pixiArtReady, planPixiCards } from '../../client/js/pixiField.js';
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
let groups = 0; const ok = (n) => { groups++; console.log('ok', n); };
const fakePIXI = { Texture: { from: (img) => ({ img }) } };
class FakeImage {
  set src(v) { this._src = v; queueMicrotask(() => this.onload?.()); }
  get src() { return this._src; }
}
class FailImage {
  set src(v) { this._src = v; queueMicrotask(() => this.onerror?.()); }
  get src() { return this._src; }
}
{
  // 1) 無副檔名 wsrv URL 以 Image+Texture.from 載入，crossOrigin 設定
  let seen = null;
  class Img extends FakeImage { set src(v) { seen = this; super.src = v; } }
  const tex = await loadArtTexture(fakePIXI,
    'https://wsrv.nl/?url=www.battlespirits.com/images/cardlist/BS36-028.webp&w=384', Img);
  assert.ok(tex.img); assert.equal(seen.crossOrigin, 'anonymous');
  ok('手動 Image 紋理載入（繞過副檔名判型）');
}
{
  // 2) 失敗重試一次仍失敗才 reject（上層退 DOM）
  let tries = 0;
  class Img extends FailImage { set src(v) { tries++; super.src = v; } }
  await assert.rejects(loadArtTexture(fakePIXI, 'https://wsrv.nl/?url=x', Img));
  assert.equal(tries, 2);
  ok('紋理失敗重試一次');
}
{
  // 3) 卡圖全到才 pixi-on；未到不藏 DOM
  const plans = planPixiCards([{ rect: { x: 0, y: 0, width: 90, height: 126 },
    inst: { uid: 'u1', cardId: 'BS36-028', cores: [1] }, card: { id: 'BS36-028' } }]);
  assert.equal(pixiArtReady(plans, new Map()), false);
  assert.equal(pixiArtReady(plans, new Map([[plans[0].artUrl, {}]])), true);
  assert.equal(pixiArtReady([{ artUrl: null }], new Map()), true);
  ok('卡圖就緒判定');
}
{
  // 4) 接線：不用 Assets.load、latestRedraw、失敗退 DOM、canvas 未就緒隱藏、斜線調淡
  const js = read('../../client/js/pixiField.js');
  assert.ok(!js.includes('PIXI.Assets.load'), '不再用 Assets.load');
  assert.match(js, /latestRedraw/);
  assert.match(js, /failed = true;[\s\S]{0,200}pixi-on/);
  const css = read('../../client/css/style.css');
  assert.match(css, /\.pixi-field-canvas \{[^}]*visibility: hidden/);
  assert.match(css, /\.battlefield\.pixi-on \.pixi-field-canvas \{ visibility: visible; \}/);
  assert.ok(!css.includes('rgba(255,255,255,.035) 0 1px,transparent 1px 30px'), '斜線不再過密');
  assert.match(read('../../client/js/pwa.js'), /v125-improvements123/);
  assert.match(read('../../client/sw.js'), /bs-shell-v125/);
  ok('接線/斜線/版號');
}
console.log(`test-improvements120-ui: ${groups} groups passed`);
