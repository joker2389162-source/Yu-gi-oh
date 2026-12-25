// 批次108 持續打磨：對手這波威脅/主要步驟可打張數/疲勞復甦/直式不擠。
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { oppThreatPlan108, mainPlayablePlan108,
  exhaustedRefreshPlan108, portraitPolishAudit108 } from '../../client/js/batch73Ux.js';
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
let groups=0; const ok=(n)=>{groups++;console.log('ok',n);};
{
  const a=oppThreatPlan108({isBlockDecision:true,attackerSymbols:2,readySymbols:3,myLife:5});
  assert.equal(a.lethal,true); assert.equal(a.totalSymbols,5);
  assert.match(a.text,/總符號 5/); assert.match(a.text,/扣完你的生命 5/);
  assert.match(a.className,/lethal/);
  const b=oppThreatPlan108({isBlockDecision:true,attackerSymbols:1,readySymbols:1,myLife:5});
  assert.equal(b.lethal,false); assert.match(b.text,/扣不完/);
  assert.equal(oppThreatPlan108({attackerSymbols:9,readySymbols:9,myLife:1}).show,false,'非攔截決策不顯示');
  assert.equal(oppThreatPlan108({isBlockDecision:true,spectator:true,attackerSymbols:9,myLife:1}).show,false,'觀戰不顯示');
  assert.equal(oppThreatPlan108({isBlockDecision:true,attackerSymbols:0,readySymbols:0,myLife:5}).show,false);
  assert.equal(oppThreatPlan108(null).show,false);
  ok('對手這波斬殺威脅');
}
{
  const a=mainPlayablePlan108({isMyTurnMain:true,count:2,reserve:4,handCount:5});
  assert.equal(a.show,true); assert.match(a.text,/可打 2 張/); assert.match(a.text,/儲備 ◆4/);
  const b=mainPlayablePlan108({isMyTurnMain:true,count:0,reserve:1,handCount:4});
  assert.match(b.text,/打不起/); assert.match(b.text,/前往攻擊/);
  assert.equal(mainPlayablePlan108({count:2,handCount:5}).show,false,'非自己主要步驟不顯示');
  assert.equal(mainPlayablePlan108({isMyTurnMain:true,spectator:true,count:2,handCount:5}).show,false,'觀戰不顯示');
  assert.equal(mainPlayablePlan108({isMyTurnMain:true,count:0,handCount:0}).show,false,'沒手牌不顯示');
  ok('主要步驟可打張數');
}
{
  const a=exhaustedRefreshPlan108({exhausted:true,isCombatType:true});
  assert.equal(a.show,true); assert.match(a.text,/復甦/); assert.match(a.title,/刷新步驟回復/);
  assert.equal(exhaustedRefreshPlan108({exhausted:false,isCombatType:true}).show,false);
  assert.equal(exhaustedRefreshPlan108({exhausted:true,isCombatType:false}).show,false,'非戰鬥型不標');
  assert.equal(exhaustedRefreshPlan108({exhausted:true,isCombatType:true,standby:true}).show,false,'standby 不標');
  ok('疲勞復甦標示');
}
{
  for(const [w,h] of [[390,844],[320,700],[430,932],[1280,720],[844,390]]){
    const a=portraitPolishAudit108({width:w,height:h});
    assert.ok(a.noNewOverlay&&a.threatOneLine&&a.playableOneLine&&a.restChipAbsolute,`${w}x${h}`);
    if(w>=390) assert.ok(a.centerReadable,`${w} 中央可讀`);
  }
  const play=read('../../client/js/playUI.js');
  assert.ok(play.includes('oppThreatPlan108'),'威脅接線');
  assert.ok(play.includes('mainPlayablePlan108'),'可打張數接線');
  assert.ok(play.includes('exhaustedRefreshPlan108'),'疲勞晶片接線');
  const css=read('../../client/css/style.css');
  assert.match(css,/\.opp-threat108--lethal/);
  assert.match(css,/\.main-playable108--has/);
  assert.match(css,/\.fc-rest108\{position:absolute/,'疲勞晶片絕對定位不增卡高');
  ok('直式不擠稽核/接線');
}
{
  assert.match(read('../../client/js/pwa.js'),/v110-improvements108/);
  assert.match(read('../../client/sw.js'),/bs-shell-v110/);
  assert.match(read('../../README.md'),/改進批次 108/);
  ok('版號 v110/README');
}
console.log(`test-improvements108-ui: ${groups} groups passed`);
