// 批次126（2027-01-01 06:00 定時實測 v127 摩擦）
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
const css=read('../../client/css/style.css');
const pixi=read('../../client/js/pixiField.js');
assert.match(read('../../client/js/pwa.js'),/v129-improvements127/);
assert.match(read('../../client/sw.js'),/bs-shell-v129/);
assert.doesNotMatch(css,/\.battlefield \.bf-zone \.bf-label-en\{font-size:0/);
// 1) 疲勞卡幾何：足跡=旋轉後 sprite 外框，寬<h、不溢出 slot pitch、
//    標示落在足跡內；比例校正不壓扁；不暗化/無灰 tint
const { planPixiCards, pixiMarkLayout, exhaustedFootprint, EXHAUSTED_SCALE } =
  await import('../../client/js/pixiField.js');
const [plan]=planPixiCards([{uid:'a',inst:{uid:'a',exhausted:true,cores:[1,1],lv:2,bp:6000},
  card:{id:'BS01-001',nameZh:'測試'},layoutW:100,layoutH:150,
  rect:{x:200,y:100,width:100,height:140}}]);
assert.ok(Math.abs(plan.h/plan.w-88/63)<0.01,'卡面比例校正 63:88');
const fp=exhaustedFootprint(plan);
assert.ok(Math.abs(fp.width-plan.h*EXHAUSTED_SCALE)<1e-9);
assert.ok(Math.abs(fp.height-plan.w*EXHAUSTED_SCALE)<1e-9);
assert.ok(fp.width<plan.w*1.0,'橫置寬小於直式寬，不壓鄰卡');
assert.ok(Math.abs((fp.left+fp.right)/2-plan.w/2)<1e-9,'足跡置中');
const ml=pixiMarkLayout(plan);
assert.ok(ml.lvX>=fp.left&&ml.lvBottom<=fp.bottom+0.01,'Lv 晶片在足跡內');
assert.ok(ml.pipY>fp.top&&ml.pipY<fp.bottom,'核心點在足跡內');
assert.doesNotMatch(pixi,/sp\.tint/);
assert.match(pixi,/obj\.alpha = 1/);
assert.match(css,/pixi-on \.field-card--exhausted\{background:transparent/);
assert.match(css,/field-card--exhausted \.fc-name,[\s\S]*?background:transparent/);
assert.match(css,/fc-rest108\{top:calc\(24% - 9px\)/);
// 2) Flash 藥丸停面板左側外、決策時 toast 全藏、切換鈕降層
assert.match(css,/bf-topstack:has\(\.flash-box[\s\S]*?\.flash-auto-chip115\{\s*right:calc\(100% \+ 10px\)/);
assert.match(css,/:is\(\.bf-automsg,\.bf-core-feedback,\.bf-prompt,\.bf-summary,\.opp-thinking,\.effect-log,\.tutorial-hint-bar\)\{display:none\}/);
assert.match(css,/\.bf-flash-toggle\{z-index:9\}/);
// 3) 回合橫幅頂部單行小條
assert.match(css,/\.turn-banner-fx\{top:calc\(4px \+ env\(safe-area-inset-top\)\)/);
assert.match(css,/\.turn-banner-fx strong\{display:inline-block;font-size:17px\}/);
// 4) 決策面板外層不裁、加寬、捲軸槽、標題換行
assert.match(css,/width:min\(340px,36vw\);max-height:calc\(100dvh - 60px\);overflow:visible/);
assert.match(css,/scrollbar-gutter:stable;scroll-padding-bottom:76px/);
assert.match(css,/\.combat-pairing\{\s*white-space:normal;overflow-wrap:anywhere/);
// 5) 側欄英文標籤恢復小字（同級 selector 蓋掉 font-size:0）
assert.match(css,/\.battlefield \.bf-zone \.bf-label-en\{font-size:10px/);
// 6) 小摩擦：bf-next 不溢出、燈藥丸不切、hand-sheet 避左欄
assert.match(css,/\.battlefield>\.bf-next\{width:auto;min-width:104px;max-width:172px/);
assert.match(css,/\.decision-lamp,\.battlefield \.decision-pace\{max-width:calc\(100% - 4px\)/);
assert.match(css,/\.hand-sheet\{\s*left:calc\(176px/);
console.log('test-improvements126-ui ok');
