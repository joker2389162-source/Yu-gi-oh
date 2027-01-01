// 批次102 學習打磨：爆發半透明/Flash常駐切換/離開守門/直式精簡。
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { ownBurstGhostPlan102, flashToggleChipPlan102, leaveStepGuardPlan102, portraitFieldSlimPlan102 } from '../../client/js/batch73Ux.js';
import { sanitizeAccessibility } from '../../client/js/accessibility.js';
import { settingsSummary } from '../../client/js/settingsPanel.js';
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
let groups=0; const ok=(n)=>{groups++;console.log('ok',n);};
{
  const mine=ownBurstGhostPlan102({mine:true,cards:[{name:'很長很長的爆發卡名測試'}]});
  assert.ok(mine.show&&mine.chipText.includes('…')&&mine.opacity<1);
  assert.ok(!ownBurstGhostPlan102({mine:false,cards:[{name:'秘密'}]}).show,'對手不透視');
  assert.ok(!ownBurstGhostPlan102({mine:true,spectator:true,cards:[{name:'秘密'}]}).show,'觀戰不透視');
  assert.ok(!ownBurstGhostPlan102({mine:true,cards:[]}).show);
  ok('自己爆發半透明透視/對手觀戰保密');
}
{
  assert.equal(flashToggleChipPlan102({mode:'auto'}).next,'on');
  assert.equal(flashToggleChipPlan102({mode:'on'}).next,'off');
  assert.equal(flashToggleChipPlan102({mode:'off'}).next,'auto');
  assert.ok(!flashToggleChipPlan102({spectator:true}).show);
  const ui=read('../../client/js/playUI.js');
  assert.match(ui,/flash-toggle-chip/); assert.match(ui,/bf-burst-ghost|ownBurstGhostPlan102/);
  ok('Flash提示常駐切換晶片三檔循環');
}
{
  const base={canAdvance:true,isMyTurn:true,turnNumber:3,now:10000};
  const g=leaveStepGuardPlan102({...base,step:'main',playableCount:2});
  assert.ok(g.guard&&!g.proceed&&g.confirmLabel.includes('2 張'));
  assert.ok(leaveStepGuardPlan102({...base,step:'main',playableCount:2,armedKey:g.key,armedAt:9000}).proceed,'20秒內再按離開');
  assert.ok(!leaveStepGuardPlan102({...base,step:'main',playableCount:2,armedKey:g.key,armedAt:-20000}).proceed,'逾時重新提醒（批次118 20秒）');
  assert.ok(leaveStepGuardPlan102({...base,step:'attack',attackerCount:1}).guard);
  assert.ok(!leaveStepGuardPlan102({...base,step:'main',playableCount:0}).guard);
  assert.ok(!leaveStepGuardPlan102({...base,step:'main',playableCount:2,enabled:false}).guard,'設定可關');
  assert.ok(!leaveStepGuardPlan102({...base,step:'main',playableCount:2,pendingAttack:true}).guard);
  assert.equal(sanitizeAccessibility(null).leaveStepGuard,true);
  assert.equal(sanitizeAccessibility({leaveStepGuard:false}).leaveStepGuard,false);
  assert.match(settingsSummary({}),/離開守門 開/);
  ok('離開步驟守門/設定開關');
}
{
  for(const [w,h] of [[390,844],[320,700],[430,932],[1280,720],[844,390]]){
    const a=portraitFieldSlimPlan102({width:w,height:h});
    assert.ok(a.noNewOverlay&&a.chipInZoneBox&&a.flashChipMinTouchPx>=44,`${w}x${h}`);
    if(w>=390) assert.ok(a.centerReadable,`${w} 中央可讀 ${a.centerPx}`);
  }
  const css=read('../../client/css/style.css');
  assert.match(css,/\.bf-burst-ghost\{/); assert.match(css,/\.bf-flash-toggle\{/);
  assert.match(css,/\.bf-next--guard\{/);
  ok('直式場地精簡稽核/CSS');
}
{
  assert.match(read('../../client/js/pwa.js'),/v130-improvements128/);
  assert.match(read('../../client/sw.js'),/bs-shell-v130/);
  assert.match(read('../../README.md'),/改進批次 102/);
  assert.match(read('../../client/index.html'),/settings-leave-step-guard/);
  ok('版號 v104/README/設定接線');
}
console.log(`test-improvements102-ui: ${groups} groups passed`);
