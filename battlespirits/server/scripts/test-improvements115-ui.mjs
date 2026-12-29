// 批次115（06:00 實測 v116 摩擦）：Flash 自動略過不閃面板/決策靠右/手牌抬高。
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { flashAutoChipPlan115, decisionDockPlan115, handLiftPlan115 } from '../../client/js/batch73Ux.js';
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
let groups=0; const ok=(n)=>{groups++;console.log('ok',n);};
{
  const auto=flashAutoChipPlan115({isFlashPriority:true,autoPassEnabled:true,playableCount:0});
  assert.ok(auto.willAutoPass&&auto.hideDecisionPanel&&auto.showChip,'沒得打自動略過不閃面板');
  assert.match(auto.text,/自動略過/);
  assert.ok(!flashAutoChipPlan115({isFlashPriority:true,autoPassEnabled:true,playableCount:1}).willAutoPass,'有得打要問玩家');
  assert.ok(!flashAutoChipPlan115({isFlashPriority:true,autoPassEnabled:false,playableCount:0}).willAutoPass,'常開模式要問');
  assert.ok(flashAutoChipPlan115({isFlashPriority:true,autoPassEnabled:true,autoPassEvenPlayable:true,playableCount:2}).willAutoPass,'關閉模式一律略過');
  assert.ok(!flashAutoChipPlan115({isFlashPriority:false,autoPassEnabled:true,playableCount:0}).willAutoPass,'非自己優先權不略過');
  const play=read('../../client/js/playUI.js');
  assert.match(play,/flashAutoChipPlan115/,'playUI 接線');
  assert.match(play,/flashAutoChip\.hideDecisionPanel/,'面板隱藏接線');
  ok('Flash 自動略過晶片');
}
{
  for(const [w,h] of [[1536,743],[844,390],[390,844],[430,932]]){
    const d=decisionDockPlan115({width:w,height:h});
    assert.equal(d.portrait,h>w);
    assert.ok(d.hintNotHalfClipped&&d.hintLineHeight>=1.4);
    if(!d.portrait) assert.ok(d.dock==='right'&&d.panelMaxWidthPx<=420&&d.panelMaxVw<=48&&d.opponentFieldVisible,'橫式靠右露對手場');
    const f=handLiftPlan115({width:w,height:h});
    assert.ok(f.handBottomVisible&&f.avatarNotClipped&&f.touchPx>=44);
    if(!f.portrait) assert.ok(f.bottomInsetPx>=24&&f.rightInsetPx>=22,'手牌抬高不切底');
  }
  ok('決策停靠與手牌抬高計畫');
}
{
  const css=read('../../client/css/style.css');
  assert.match(css,/flash-auto-chip115/,'晶片樣式');
  assert.match(css,/width:min\(420px,48vw\)/,'面板靠右收窄');
  assert.match(css,/bottom:calc\(24px \+ env\(safe-area-inset-bottom\)\)/,'手牌抬高');
  assert.match(read('../../client/js/pwa.js'),/v123-improvements121/);
  assert.match(read('../../client/sw.js'),/bs-shell-v123/);
  ok('CSS 與版號');
}
console.log(`test-improvements115-ui ${groups} groups passed`);
