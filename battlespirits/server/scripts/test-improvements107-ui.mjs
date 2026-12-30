// 批次107 持續打磨：不攔截生命預覽/Flash張數/防守餘裕/直式不擠。
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { noBlockLifePreviewPlan107, flashPlayableCountPlan107,
  defenseMarginPlan107, portraitPolishAudit107, leaveStepGuardPlan102, LEAVE_GUARD_WINDOW_MS } from '../../client/js/batch73Ux.js';
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
let groups=0; const ok=(n)=>{groups++;console.log('ok',n);};
{
  const a=noBlockLifePreviewPlan107({symbols:2,myLife:5});
  assert.equal(a.lethal,false); assert.equal(a.remain,3);
  assert.match(a.text,/不攔截（-2 生命→剩 3）/);
  const b=noBlockLifePreviewPlan107({symbols:5,myLife:5});
  assert.equal(b.lethal,true); assert.match(b.text,/不攔截會輸/);
  assert.match(b.className,/lethal/);
  assert.equal(noBlockLifePreviewPlan107({symbols:0,myLife:5}).show,false);
  assert.equal(noBlockLifePreviewPlan107(null).show,false);
  ok('不攔截生命預覽');
}
{
  const a=flashPlayableCountPlan107({isFlashPriority:true,count:2});
  assert.equal(a.show,true); assert.match(a.text,/可打 Flash 2 張/);
  assert.match(flashPlayableCountPlan107({isFlashPriority:true,count:0}).text,/安心不用/);
  assert.equal(flashPlayableCountPlan107({count:2}).show,false,'非自己優先權不顯示');
  assert.equal(flashPlayableCountPlan107({isFlashPriority:true,count:2,spectator:true}).show,false,'觀戰不顯示');
  ok('Flash 可打張數');
}
{
  const a=defenseMarginPlan107({isBlockDecision:true,blockers:1,oppReady:3});
  assert.equal(a.tight,true); assert.match(a.text,/可攔截 1 隻/); assert.match(a.text,/不夠全擋/);
  const b=defenseMarginPlan107({isBlockDecision:true,blockers:3,oppReady:2});
  assert.equal(b.tight,false); assert.doesNotMatch(b.text,/不夠全擋/);
  assert.equal(defenseMarginPlan107({blockers:1,oppReady:3}).show,false);
  assert.equal(defenseMarginPlan107(null).show,false);
  ok('防守餘裕一行');
}
{
  for(const [w,h] of [[390,844],[320,700],[430,932],[1280,720],[844,390]]){
    const a=portraitPolishAudit107({width:w,height:h});
    assert.ok(a.noNewOverlay&&a.previewInButton&&a.flashCountOneLine&&a.marginOneLine,`${w}x${h}`);
    if(w>=390) assert.ok(a.centerReadable,`${w} 中央可讀`);
  }
  const play=read('../../client/js/playUI.js');
  assert.ok(play.includes('noBlockLifePreviewPlan107'),'不攔截接線');
  assert.ok(play.includes('flashPlayableCountPlan107'),'Flash張數接線');
  assert.ok(play.includes('defenseMarginPlan107'),'防守餘裕接線');
  const css=read('../../client/css/style.css');
  assert.match(css,/\.block-choice-btn--lethal/);
  assert.match(css,/\.flash-count107/);
  assert.match(css,/\.defense-margin107/);
  ok('直式不擠稽核/接線');
}
{
  // 06:00 實測摩擦 P0
  assert.equal(LEAVE_GUARD_WINDOW_MS,20000,'批次118 防呆警告停留 20 秒');
  const g=leaveStepGuardPlan102({enabled:true,canAdvance:true,isMyTurn:true,step:'main',playableCount:2,turnNumber:4});
  assert.match(g.confirmLabel,/20 秒內再按一次/);
  const css=read('../../client/css/style.css');
  assert.match(css,/fc-core-controls--collapsed\{bottom:auto;top:-16px/,'核心晶片移卡上方不蓋 BP');
  assert.match(css,/\.bf-avatar--me\{z-index:3/,'頭像在手牌後方');
  assert.match(css,/\.battlefield \.bf-soul-core\{display:none\}/,'儲備魂核不重複顯示');
  assert.match(css,/flash-box,\.battlefield \.combat-box\{max-height:30dvh;width:min\(540px,74vw\)/,'決策面板瘦身');
  const a=portraitPolishAudit107({width:844,height:390});
  assert.ok(a.coreChipAboveCard&&a.handFanNotCut&&a.avatarBehindHand&&a.soulNotDuplicated&&a.decisionPanelSlim);
  assert.equal(a.leaveGuardWindowMs,20000);
  ok('06:00 實測摩擦 P0');
}
{
  assert.match(read('../../client/js/pwa.js'),/v125-improvements123/);
  assert.match(read('../../client/sw.js'),/bs-shell-v125/);
  assert.match(read('../../README.md'),/改進批次 107/);
  ok('版號 v109/README');
}
console.log(`test-improvements107-ui: ${groups} groups passed`);
