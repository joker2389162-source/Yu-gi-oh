// 批次103 持續打磨：區域警示/手牌可打徽章/決策節奏/直式可讀。
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { zoneAlertPlan103, handPlayableBadgePlan103, decisionPaceLabelPlan103, portraitReadabilityAudit103 } from '../../client/js/batch73Ux.js';
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
let groups=0; const ok=(n)=>{groups++;console.log('ok',n);};
{
  assert.equal(zoneAlertPlan103({kind:'reserve',value:0}).level,'alert');
  assert.equal(zoneAlertPlan103({kind:'reserve',value:1}).level,'warn');
  assert.equal(zoneAlertPlan103({kind:'reserve',value:3}).level,'none');
  assert.equal(zoneAlertPlan103({kind:'deck',value:5}).level,'warn');
  assert.equal(zoneAlertPlan103({kind:'deck',value:0}).level,'alert');
  assert.equal(zoneAlertPlan103({kind:'deck',value:20}).level,'none');
  assert.equal(zoneAlertPlan103({kind:'life',value:1}).level,'alert');
  assert.equal(zoneAlertPlan103({kind:'life',value:2}).level,'warn');
  assert.equal(zoneAlertPlan103({kind:'life',value:1,opening:true}).level,'none','開局不警示');
  assert.match(zoneAlertPlan103({kind:'life',value:1}).ariaSuffix,/注意/);
  const ui=read('../../client/js/playUI.js');
  assert.match(ui,/zoneAlertPlan103\(\{ kind: 'reserve'/);
  assert.match(ui,/zoneAlertPlan103\(\{ kind: 'life'/);
  assert.match(ui,/zoneAlertPlan103\(\{ kind: 'deck'/);
  ok('區域警示分級/接線');
}
{
  assert.ok(handPlayableBadgePlan103({playable:true,isMyTurnMain:true}).show);
  assert.match(handPlayableBadgePlan103({playable:true,isFlashPriority:true}).text,/Flash/);
  assert.ok(!handPlayableBadgePlan103({playable:false,isMyTurnMain:true}).show);
  assert.ok(!handPlayableBadgePlan103({playable:true,isMyTurnMain:true,spectator:true}).show,'觀戰不顯示');
  assert.ok(!handPlayableBadgePlan103({playable:true}).show,'非自己時機不顯示');
  assert.match(read('../../client/js/playUI.js'),/hc-playable-badge|handPlayableBadgePlan103/);
  ok('手牌可打徽章');
}
{
  assert.equal(decisionPaceLabelPlan103({mine:true,elapsedMs:3000}).text,'思考中');
  assert.equal(decisionPaceLabelPlan103({mine:true,elapsedMs:20000}).level,'thinking');
  assert.equal(decisionPaceLabelPlan103({mine:true,elapsedMs:45000}).text,'想久了');
  assert.equal(decisionPaceLabelPlan103({mine:true,elapsedMs:90000}).level,'very-slow');
  assert.ok(!decisionPaceLabelPlan103({mine:false,elapsedMs:90000}).show,'對手決策不顯示');
  assert.ok(!decisionPaceLabelPlan103({mine:true,spectator:true,elapsedMs:90000}).show);
  assert.match(read('../../client/js/playUI.js'),/decisionPaceLabelPlan103/);
  ok('決策節奏標籤分級');
}
{
  for(const [w,h] of [[390,844],[320,700],[430,932],[1280,720],[844,390]]){
    const a=portraitReadabilityAudit103({width:w,height:h});
    assert.ok(a.noNewOverlay&&a.badgeInCard&&a.alertInZoneBox&&a.paceLabelInline&&a.minTouchPx>=44,`${w}x${h}`);
    if(w>=390) assert.ok(a.centerReadable,`${w} 中央可讀 ${a.centerPx}`);
  }
  const css=read('../../client/css/style.css');
  assert.match(css,/\.bf-zone--alert\{/); assert.match(css,/\.bf-zone--warn\{/);
  assert.match(css,/\.hc-playable-badge\{/); assert.match(css,/\.decision-pace\{/);
  ok('直式可讀性稽核/CSS');
}
{
  assert.match(read('../../client/js/pwa.js'),/v111-improvements109/);
  assert.match(read('../../client/sw.js'),/bs-shell-v111/);
  assert.match(read('../../README.md'),/改進批次 103/);
  ok('版號 v105/README');
}
console.log(`test-improvements103-ui: ${groups} groups passed`);
