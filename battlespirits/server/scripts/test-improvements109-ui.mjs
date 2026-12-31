// 批次109 持續打磨：對手攔截者/結束回合防守/最便宜缺核/直式不擠。
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { oppBlockersPlan109, endTurnDefensePlan109,
  cheapestHandPlan109, portraitPolishAudit109, switchLayoutPlan109 } from '../../client/js/batch73Ux.js';
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
let groups=0; const ok=(n)=>{groups++;console.log('ok',n);};
{
  const a=oppBlockersPlan109({isMyAttackStep:true,blockerBps:[3000,8000]});
  assert.equal(a.count,2); assert.equal(a.maxBp,8000);
  assert.match(a.text,/可攔截 2 隻/); assert.match(a.text,/最高 BP 8000/);
  const b=oppBlockersPlan109({isMyAttackStep:true,blockerBps:[]});
  assert.equal(b.count,0); assert.match(b.text,/無人可攔截/);
  assert.match(b.className,/open/);
  assert.equal(oppBlockersPlan109({blockerBps:[9000]}).show,false,'非攻擊步驟不顯示');
  assert.equal(oppBlockersPlan109({isMyAttackStep:true,spectator:true,blockerBps:[9000]}).show,false,'觀戰不顯示');
  assert.equal(oppBlockersPlan109(null).show,false);
  ok('攻擊前對手攔截者預覽');
}
{
  const a=endTurnDefensePlan109({step:'main2',isMine:true,blockers:2,blockerBps:[2000,6000],exhausted:1,playableCount:1});
  assert.equal(a.show,true); assert.match(a.text,/可攔截 2 隻/);
  assert.match(a.text,/最高 BP 6000/); assert.match(a.text,/疲勞 1 隻下回合復甦/);
  assert.match(a.text,/手牌還可打 1 張/);
  const b=endTurnDefensePlan109({step:'main2',isMine:true,blockers:0,exhausted:0});
  assert.match(b.text,/無人可攔截/); assert.match(b.className,/open/);
  assert.equal(endTurnDefensePlan109({step:'main',isMine:true,blockers:2}).show,false,'第一主要不顯示');
  assert.equal(endTurnDefensePlan109({step:'main2',isMine:false,blockers:2}).show,false,'非自己回合不顯示');
  assert.equal(endTurnDefensePlan109({step:'main2',isMine:true,spectator:true,blockers:2}).show,false,'觀戰不顯示');
  ok('結束回合前防守預覽');
}
{
  const a=cheapestHandPlan109({isMyTurnMain:true,costs:[5,3,7],reserve:1});
  assert.equal(a.show,true); assert.equal(a.cheapest,3); assert.equal(a.short,2);
  assert.match(a.text,/再 ◆2 就打得起/);
  assert.equal(cheapestHandPlan109({isMyTurnMain:true,costs:[1,5],reserve:2}).show,false,'打得起不顯示（108那行涵蓋）');
  assert.equal(cheapestHandPlan109({isMyTurnMain:true,costs:[],reserve:0}).show,false,'沒手牌不顯示');
  assert.equal(cheapestHandPlan109({costs:[9],reserve:0}).show,false,'非主要步驟不顯示');
  assert.equal(cheapestHandPlan109({isMyTurnMain:true,spectator:true,costs:[9],reserve:0}).show,false,'觀戰不顯示');
  ok('最便宜手牌缺核');
}
{
  for(const [w,h] of [[390,844],[320,700],[430,932],[1280,720],[844,390]]){
    const a=portraitPolishAudit109({width:w,height:h});
    assert.ok(a.noNewOverlay&&a.blockersMergedIntoLethalLine
      &&a.endDefenseReplacesPlayableLine&&a.cheapestMutuallyExclusive,`${w}x${h}`);
    if(w>=390) assert.ok(a.centerReadable,`${w} 中央可讀`);
  }
  const play=read('../../client/js/playUI.js');
  assert.ok(play.includes('oppBlockersPlan109'),'攔截者接線');
  assert.ok(play.includes('endTurnDefensePlan109'),'結束防守接線');
  assert.ok(play.includes('cheapestHandPlan109'),'最便宜缺核接線');
  const css=read('../../client/css/style.css');
  assert.match(css,/\.end-defense109--open/);
  assert.match(css,/\.cheapest-hand109\{/);
  ok('直式不擠稽核/接線');
}
{
  assert.match(read('../../client/js/pwa.js'),/v128-improvements126/);
  assert.match(read('../../client/sw.js'),/bs-shell-v128/);
  assert.match(read('../../README.md'),/改進批次 109/);
  ok('版號 v111/README');
}
{
  // P0 官方同構圖（Switch《連結鬥士》，佈局照官方素材自製）
  const land=switchLayoutPlan109({width:1280,height:720});
  assert.ok(land.hexTable&&land.avatarWideHex&&land.oppAvatarBlue&&land.meAvatarRed);
  assert.ok(land.costBlackCircleTopLeft&&land.coreBlueCircleBottomLeft&&land.lvCyanBpYellowBelow);
  assert.ok(land.zoneBigNumberDotRow&&land.zoneLabelHidden&&land.handFanBottomRight);
  assert.ok(land.turnBannerTopLeftRed&&land.oppHandbacksTop&&land.exhaustedSideways);
  const port=switchLayoutPlan109({width:390,height:844});
  assert.ok(port.portrait&&port.handFanBottomCenter&&port.centerReadable,'直式同構圖不擠');
  const play=read('../../client/js/playUI.js');
  assert.ok(play.includes('fc-cost109'),'費用黑圈接線');
  assert.ok(play.indexOf('bf-turn-chip')<play.indexOf('bf-topstack'),'回合橫幅移出堆疊左上');
  const css=read('../../client/css/style.css');
  assert.match(css,/\.battlefield>\.bf-turn-chip\{position:absolute;top:calc\(0px/,'橫幅左上');
  assert.match(css,/background:linear-gradient\(90deg,#c62828/,'橫幅紅底');
  assert.match(css,/\.bf-avatar--opp\{background:linear-gradient\(165deg,#274b8f/,'對手頭像藍');
  assert.match(css,/\.bf-avatar--me\{background:linear-gradient\(165deg,#8f2727/,'自己頭像紅');
  assert.match(css,/\.fc-cost109\{position:absolute;top:-9px;left:-7px/,'費用黑圈左上');
  assert.match(css,/\.battlefield \.fc-badge--cores\{position:absolute;left:-7px;bottom:16px/,'核心藍圈左下');
  assert.match(css,/\.battlefield \.bf-hand\{left:auto;right:max/,'手牌右下');
  assert.match(css,/\.bf-zone \.bf-label-en\{font-size:10px/,'區域標籤小字可見（批次126恢復）');
  assert.match(css,/\.battlefield \.field-card--exhausted\{transform:rotate\(90deg\)/,'疲勞橫置');
  ok('P0 官方同構圖');
}
console.log(`test-improvements109-ui: ${groups} groups passed`);
