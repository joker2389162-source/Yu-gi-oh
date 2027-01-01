// 批次125（2026-12-31 22:00 v126 實測摩擦）
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
const css=read('../../client/css/style.css');
const pixi=read('../../client/js/pixiField.js');
assert.match(read('../../client/js/pwa.js'),/v130-improvements128/);
assert.match(read('../../client/sw.js'),/bs-shell-v130/);
// 疲勞縮小不重疊、pixi-on DOM 不再二次旋轉、非互動子元素全藏
assert.match(pixi,/EXHAUSTED_SCALE = 0\.68/);
assert.match(css,/\.battlefield\.pixi-on \.field-card--exhausted\{transform:none\}/);
assert.match(css,/scale\(\.68\)/);
assert.match(css,/pixi-on \.field-card>\*:not\(button\)/);
// Flash 切換鈕避決策面板、toast 收窄換行、回合橫幅上移、側欄標籤
assert.match(css,/has\(\.bf-topstack \.flash-box[\s\S]*?\.bf-flash-toggle/);
assert.match(css,/width:min\(380px,38vw\)/);
assert.match(css,/\.turn-banner-fx\{top:calc\(6%/);
assert.match(css,/\.battlefield \.bf-label-en\{font-size:11px/);
// combatSummary 去重
const { combatSummary } = await import('../../client/js/boardUx.js');
const dup=combatSummary([{type:'destroy',cardId:'A'},{type:'destroy',cardId:'A'}],(id)=>id,0);
assert.equal(dup,'💥 A 被破壞');
console.log('test-improvements125-ui ok');
