// 批次119 PixiJS B路線階段1：唯讀場地渲染層。
// 純函式＋接線稽核（非實測；真瀏覽器幀率/紋理待定時實測）。
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { PIXI_CDN_URL, pixiProxyArtUrl, pixiEnabled, setPixiEnabled,
  planPixiCards, planPixiZones, pixiResolution } from '../../client/js/pixiField.js';
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
let groups = 0; const ok = (n) => { groups++; console.log('ok', n); };
{
  // 1) 代理紋理 URL（階段0：官方無 CORS，wsrv 帶 ACAO）
  assert.equal(pixiProxyArtUrl('BS36-028'),
    'https://wsrv.nl/?url=www.battlespirits.com/images/cardlist/BS36-028.webp&w=384');
  assert.equal(pixiProxyArtUrl('EX027', 256).endsWith('&w=256'), true);
  assert.equal(pixiProxyArtUrl(''), null);
  assert.equal(pixiProxyArtUrl('../evil'), null);
  assert.match(PIXI_CDN_URL, /pixi\.js\/8\.2\.6\/pixi\.min\.js$/);
  ok('代理紋理 URL/CDN');
}
{
  // 2) 開關：預設開、可切 DOM、儲存壞掉不炸
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  assert.equal(pixiEnabled(storage), true);
  setPixiEnabled(storage, false); assert.equal(pixiEnabled(storage), false);
  setPixiEnabled(storage, true); assert.equal(pixiEnabled(storage), true);
  assert.equal(pixiEnabled(null), true);
  assert.equal(pixiEnabled({ getItem() { throw new Error('x'); } }), true);
  ok('Pixi/DOM 開關');
}
{
  // 3) 繪製計畫：引擎 Lv/BP/真界放、核心逐顆含魂核、溢出、疲勞
  const plans = planPixiCards([
    { rect: { x: 10, y: 20, width: 90, height: 126 },
      inst: { uid: 'u1', cardId: 'BS36-028', cores: [1], soulCore: true,
        lv: 2, bp: 6000, shinKaihou: true },
      card: { id: 'BS36-028', nameZh: '測試精靈' } },
    { rect: { x: 120, y: 20, width: 90, height: 126 },
      inst: { uid: 'u2', cardId: 'BS24-069', cores: Array(11), exhausted: true, lv: 3, bp: 9000 },
      card: { id: 'BS24-069', nameZh: '據點' } },
    { rect: { x: 0, y: 0, width: 0, height: 0 }, inst: { uid: 'bad' }, card: null },
  ]);
  assert.equal(plans.length, 2, '零尺寸 rect 丟棄');
  assert.deepEqual(plans[0].pips, ['soul']);
  assert.equal(plans[0].lv, 2); assert.equal(plans[0].bp, 6000);
  assert.equal(plans[0].shinKaihou, true);
  assert.match(plans[0].artUrl, /wsrv\.nl/);
  assert.equal(plans[1].pips.length, 7); assert.equal(plans[1].pipOverflow, 3);
  assert.equal(plans[1].exhausted, true);
  ok('繪製計畫（核心/Lv/BP/真界放）');
}
{
  // 4) 生命/儲備區與解析度上限（直橫式同一套、手機不過熱）
  const z = planPixiZones({ players: [
    { life: 3, reserve: 5, deckCount: 20, trash: [1, 2], handCount: 4 },
    { life: 5, reserve: 2, deck: [1], trash: [], hand: [1, 2, 3] }] }, 0);
  assert.deepEqual(z.me, { life: 3, reserve: 5, deck: 20, trash: 2, hand: 4 });
  assert.equal(z.opp.life, 5); assert.equal(z.opp.deck, 1);
  assert.equal(pixiResolution(3), 2); assert.equal(pixiResolution(1), 1);
  assert.equal(pixiResolution(undefined), 1);
  ok('區域計畫/解析度');
}
{
  // 5) 接線：playUI 同步＋切換鈕、CSS 穿透、SW precache/代理快取、版本
  const play = read('../../client/js/playUI.js');
  assert.match(play, /syncPixiField\(root, curState/);
  assert.match(play, /id="bf-pixi-btn"/);
  assert.match(play, /setPixiEnabled\(localStorage, !pixiEnabled\(localStorage\)\)/);
  const pixi = read('../../client/js/pixiField.js');
  assert.match(pixi, /classList\.toggle\('pixi-on', pixiArtReady/, '卡圖全到才藏 DOM（批次120）');
  assert.match(pixi, /catch \(e\)/, 'sync 不 throw');
  assert.doesNotMatch(pixi, /from '.*engine/, '不改規則引擎');
  const css = read('../../client/css/style.css');
  assert.match(css, /\.pixi-field-canvas \{[^}]*pointer-events: none/);
  assert.match(css, /\.battlefield\.pixi-on \.field-card \.bs-card-art/);
  const sw = read('../../client/sw.js');
  assert.match(sw, /bs-shell-v122/); // pixiField 不進 precache（殼層預算80滿），runtime cache
  assert.match(sw, /wsrv\.nl/);
  assert.match(read('../../client/js/pwa.js'), /v122-improvements120/);
  ok('接線/CSS/SW/版本');
}
console.log(`test-improvements119-ui: ${groups} groups passed`);
