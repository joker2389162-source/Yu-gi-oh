// 批次124：2026-12-31 06:00 定時實測 v125 摩擦修復。
// 疲勞黑底/重疊、Flash 鈕蓋主按鈕、決策面板箭頭/選項、toast 三條、
// 召喚面板殘留、核心點壓 Lv、結算橫幅太快。純函式＋接線稽核（非實測）。
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { planPixiCards, pixiMarkLayout, EXHAUSTED_SCALE } from '../../client/js/pixiField.js';
import { handSheetStillValid124, handSignature124, flashPacePlan } from '../../client/js/batch73Ux.js';
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
let groups = 0; const ok = (n) => { groups++; console.log('ok', n); };
{
  // 疲勞足跡寬 h×scale 必須小於 slot pitch（w＋gap8），多隻不互遮
  for (const w of [58, 90, 128]) {
    const h = w * 88 / 63;
    assert.ok(h * EXHAUSTED_SCALE < w + 8, `w${w} 足跡 ${h * EXHAUSTED_SCALE}`);
  }
  const [plan] = planPixiCards([{ rect: { x: 0, y: 0, width: 143, height: 102 },
    layoutW: 128, layoutH: 179, inst: { uid: 'u1', cardId: 'BS36-028',
      cores: [{}, {}, {}], soulCore: true, exhausted: true, lv: 2, bp: 6000 },
    card: { id: 'BS36-028' } }]);
  const ml = pixiMarkLayout(plan);
  // 標示在足跡內、核心列在 Lv 行上方不重疊（Lv 文字高約 16）
  assert.ok(ml.lvX >= ml.footprint.left && ml.lvBottom <= ml.footprint.bottom + 0.01);
  assert.ok(ml.pipY + ml.soulR < ml.lvBottom - 16, '核心點不壓 Lv 字');
  assert.ok(ml.coreR >= 6 && ml.soulR > ml.coreR, '核心點放大、魂核更大');
  // 8 顆核心間距收窄不溢出足跡
  const many = pixiMarkLayout({ ...plan, pips: Array(8).fill('core') });
  assert.ok(many.pipX + 7 * many.pipStep + many.coreR <= many.footprint.left + many.footprint.width + 0.01);
  // 直立卡標示同樣不重疊
  const up = pixiMarkLayout({ w: 128, h: 179, exhausted: false, pips: ['core'] });
  assert.ok(up.pipY + up.soulR < up.lvBottom - 16);
  assert.equal(up.footprint.width, 128);
  ok('疲勞足跡/標示直立/核心點避 Lv');
}
{
  // 召喚後同名卡滑入原 index：簽名變了面板關；手牌未變保留
  const hand = ['A', 'B', 'A'];
  const sel = { index: 0, cardId: 'A', handSig: handSignature124(hand) };
  assert.equal(handSheetStillValid124(sel, hand), true);
  assert.equal(handSheetStillValid124(sel, ['B', 'A']), false, '召喚後殘留同名卡');
  assert.equal(handSheetStillValid124(sel, ['A', 'B', 'A', 'C']), false, '抽牌後關閉');
  assert.equal(handSheetStillValid124(null, hand), false);
  assert.equal(handSheetStillValid124({ index: 1, cardId: 'B' }, hand), true, '舊狀態相容');
  ok('手牌面板簽名守門');
}
{
  // 結算橫幅停留延長（繼續鈕來得及點），off 仍不停留
  assert.ok(flashPacePlan('normal').resultHoldMs >= 4000);
  assert.ok(flashPacePlan('fast').resultHoldMs >= 2000);
  assert.ok(flashPacePlan('slow').resultHoldMs >= 5000);
  assert.equal(flashPacePlan('off').resultHoldMs, 0);
  ok('結算橫幅停留');
}
{
  const css = read('../../client/css/style.css');
  // 1) pixi-on 容器透明＋疲勞 scale .74（DOM/Pixi 同步）
  assert.match(css, /\.battlefield\.pixi-on \.field-card\{background:transparent/);
  assert.match(css, /\.battlefield \.field-card--exhausted\{transform:rotate\(90deg\) scale\(\.74\)\}/);
  // 2) Flash 鈕右上（主按鈕右下 bottom176、決策面板 top52 起，幾何不重疊）
  assert.match(css, /\.bf-flash-toggle\{\s*\n?\s*top:calc\(8px \+ env\(safe-area-inset-top\)\);bottom:auto;\s*\n?\s*right:calc\(192px/);
  // 3) 箭頭層低於面板、效果選項一列一個＋面板加高、決策面板收窄
  assert.match(css, /\.combat-link-overlay\{z-index:9\}/);
  assert.match(css, /\.target-link-overlay\{z-index:9\}/);
  assert.match(css, /effect-choice-btn:not\(\.effect-search-card\)\{display:block;width:100%/);
  assert.match(css, /\.effect-choice-box\{\s*\n?\s*max-height:calc\(100dvh - 76px\)\}/);
  assert.match(css, /width:min\(300px,32vw\)/);
  // 4) toast 兩條：漏網晶片/opp-thinking/tutorial 組合＋右移避步驟列
  assert.match(css, /has\(\.effect-log\)\s*\n?\s*:is\(\.attack-lethal,\.opp-blockers109/);
  assert.match(css, /has\(\.opp-thinking\):has\(\.bf-prompt\)/);
  assert.match(css, /left:calc\(176px \+ env\(safe-area-inset-left\)\)/);
  // 6) DOM 核心點放大
  assert.match(css, /\.fc-core-pips \.core-pip\{width:16px;height:16px\}/);
  const pixi = read('../../client/js/pixiField.js');
  assert.match(pixi, /批次124/);
  assert.doesNotMatch(pixi, /marks\.rotation/);
  const playUI = read('../../client/js/playUI.js');
  assert.match(playUI, /handSheetStillValid124\(selectedHand, me\.hand\)/);
  assert.match(playUI, /handSig: handSignature124/);
  assert.match(read('../../client/js/pwa.js'), /v127-improvements125/);
  assert.match(read('../../client/sw.js'), /bs-shell-v127/);
  ok('接線/CSS/版號');
}
console.log(`test-improvements124-ui: ${groups} groups passed`);
