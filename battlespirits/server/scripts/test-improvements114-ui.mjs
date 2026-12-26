// 批次114（22:00 實測 v115 摩擦）：激突停用不攔截/決策面板收窄/手牌不切。
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { mustBlockPlan114, decisionPanelPlan114, handFanPlan114 } from '../../client/js/batch73Ux.js';
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
let groups=0; const ok=(n)=>{groups++;console.log('ok',n);};
{
  const mb=mustBlockPlan114({hasClash:true,blockers:2});
  assert.ok(mb.mustBlock&&mb.noBlockDisabled&&mb.noNativeAlert,'激突有攔截者必須攔截');
  assert.match(mb.label,/激突：必須攔截/);
  assert.ok(!mustBlockPlan114({hasClash:true,blockers:0}).mustBlock,'無攔截者不強制');
  assert.ok(!mustBlockPlan114({hasClash:false,blockers:2}).mustBlock,'無激突不強制');
  const play=read('../../client/js/playUI.js');
  assert.match(play,/mustBlockPlan114/,'playUI 接線');
  assert.match(play,/block-choice-btn--must-block|mb\.className/,'停用按鈕');
  assert.match(play,/disabled aria-disabled="true"/,'真的 disabled 不是可點跳 alert');
  ok('激突必須攔截');
}
{
  for(const [w,h] of [[1536,743],[844,390],[390,844],[430,932]]){
    const d=decisionPanelPlan114({width:w,height:h});
    assert.equal(d.portrait,h>w);
    assert.ok(d.textWrapAnywhere&&d.boxSizingBorderBox,'內文不切右緣');
    if(!d.portrait) assert.ok(d.panelMaxWidthPx<=460&&d.panelMaxVw<=62,'橫式面板收窄露對手場');
    const f=handFanPlan114({width:w,height:h});
    assert.ok(f.nextButtonAboveHand&&f.gameOverHidesNext&&f.touchPx>=44);
    if(!f.portrait) assert.ok(f.rightInsetPx>=18&&f.maxWidthVw<=42,'手牌右下留邊');
  }
  ok('決策面板與手牌計畫');
}
{
  const css=read('../../client/css/style.css');
  assert.match(css,/width:min\(460px,62vw\)/,'面板收窄');
  assert.match(css,/\.bf-next--gameover\{display:none!important\}/,'結算殘留鈕隱藏');
  assert.match(css,/block-choice-btn--must-block/,'激突停用樣式');
  assert.match(css,/max-width:42vw/,'手牌寬上限');
  const play=read('../../client/js/playUI.js');
  assert.match(play,/bf-next--gameover/,'結算接線');
  assert.match(read('../../client/js/pwa.js'),/v116-improvements114/);
  assert.match(read('../../client/sw.js'),/bs-shell-v116/);
  ok('CSS 與版號');
}
console.log(`test-improvements114-ui ${groups} groups passed`);
