// 批次117（2026-12-27 22:00 實測 v118 摩擦）：決策整欄靠右/手牌停靠/
// 核心面板下移/結算中文標籤/跳過鈕可點。CSS 幾何稽核非實測。
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { decisionDockPlan117, handDockPlan117, corePanelPlan117, aiSkipPlan117, effectActionLabel117, flashResultSummaryPlan } from '../../client/js/batch73Ux.js';
import { describeLogEntry } from '../../client/js/replay.js';
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
let groups=0; const ok=(n)=>{groups++;console.log('ok',n);};
{
  for(const [w,h] of [[1536,743],[844,390],[1280,720]]){
    const d=decisionDockPlan117({width:w,height:h});
    assert.equal(d.dock,'right-stack'); assert.ok(d.clearsOpponentCenter,'面板左緣在中央右側');
    assert.ok(d.panelWidthPx<=400&&d.coversAllDecisionPanels&&d.textWrapAnywhere);
    const hand=handDockPlan117({width:w,height:h,count:6});
    assert.ok(hand.clearsCenterAvatar&&hand.clearsTrashCorner&&hand.nameFullyVisible,'手牌避頭像/Trash/卡名完整');
    assert.ok(hand.handLeftPx>w/2,'6張手牌全在右半');
    const core=corePanelPlan117({width:w,height:h});
    assert.ok(!core.coversCard&&!core.coversBadge&&core.bottomOffsetPx<=-96&&core.semiTransparent);
    const skip=aiSkipPlan117({width:w,height:h});
    assert.ok(skip.zIndex>=98&&skip.aboveHand&&skip.clickable);
  }
  const dp=decisionDockPlan117({width:390,height:844});
  assert.ok(dp.portrait,'直式不套橫式停靠');
  ok('117 幾何計畫（橫式三尺寸）');
}
{
  assert.equal(effectActionLabel117('designateTarget'),'指定對象');
  assert.equal(effectActionLabel117('whateverInternal'),'效果處理','未知不外露英文');
  const sum=flashResultSummaryPlan([{type:'effect',action:'designateTarget'}]);
  assert.match(sum.text,/指定對象/); assert.doesNotMatch(sum.text,/designateTarget/);
  const line=describeLogEntry({type:'effect',cardId:'X',action:'designateTarget'},{nameOf:(id)=>id});
  assert.match(line,/指定對象/); assert.doesNotMatch(line,/designateTarget/);
  const play=read('../../client/js/playUI.js');
  assert.doesNotMatch(play,/EFFECT_ACTION_LABELS\[l\.action\] \|\| l\.action/,'toast 不外露');
  assert.doesNotMatch(play,/EFFECT_ACTION_LABELS\[it\.action\] \|\| it\.action/,'對手角落不外露');
  ok('結算/紀錄中文標籤');
}
{
  const css=read('../../client/css/style.css');
  assert.match(css,/bf-topstack:has\(\.flash-box,\.combat-box,\.effect-choice-box,\.burst-box,\.selection-box\)/,'決策整欄停靠含全部面板');
  assert.match(css,/\.battlefield:not\(\.battlefield--portrait\) \.bf-hand\{\s*\n?\s*left:auto;right:calc\(140px/,'手牌取消 left 衝突停靠右下（118 再內縮 156）');
  assert.match(css,/translateY\(calc\(-4% \+ var\(--fan-y,0px\) \* 0\.35\)\)/,'扇形下沉縮小不切卡名');
  assert.match(css,/bottom:-92px;width:min\(320px,86vw\)/,'核心面板落在卡下方（118 兩列）');
  assert.match(css,/\.ai-skip-btn\{z-index:98/,'跳過鈕提層');
  assert.match(read('../../client/js/pwa.js'),/v129-improvements127/);
  assert.match(read('../../client/sw.js'),/bs-shell-v129/);
  ok('CSS 與版號');
}
console.log(`test-improvements117-ui ${groups} groups passed`);
