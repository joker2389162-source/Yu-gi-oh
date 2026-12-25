// 批次99 學習第二輪：決策提示音/優先權燈號/等待條/場上卡長按放大。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decisionCuePlan99, decisionWaitBarPlan99, fieldLongPressPlan99, feelAudit99 } from '../../client/js/batch73Ux.js';
let groups=0; const ok=(n)=>{groups++;console.log(`ok ${groups} - ${n}`);};
const read=(r)=>readFileSync(new URL(r,import.meta.url),'utf8');
{
  const a=decisionCuePlan99({kind:'flash',mine:true,turnNumber:3,attackerUid:'u1',phase:'preBlock'});
  assert.equal(a.sound,'decision'); assert.ok(a.isNew&&a.waitBar);
  assert.match(a.lampLabel,/輪到你決定/); assert.match(a.lampClass,/--mine/);
  const b=decisionCuePlan99({kind:'flash',mine:true,turnNumber:3,attackerUid:'u1',phase:'preBlock',prevSig:a.sig});
  assert.equal(b.sound,null); assert.ok(!b.isNew); // 同決策重繪不重響
  const c=decisionCuePlan99({kind:'block',mine:true,turnNumber:3,attackerUid:'u1',prevSig:a.sig});
  assert.equal(c.sound,'decision'); // 換決策種類再響
  assert.equal(decisionCuePlan99({kind:'flash',mine:false}).sound,null);
  assert.equal(decisionCuePlan99({kind:'flash',mine:true,spectator:true}).sound,null);
  assert.equal(decisionCuePlan99({kind:'nope',mine:true}).sound,null);
  assert.match(decisionCuePlan99({kind:'flash',mine:false}).lampLabel,/等對手/);
  ok('決策提示音去重/燈號');
}
{
  assert.equal(decisionWaitBarPlan99(0).pct,0);
  assert.equal(decisionWaitBarPlan99(30000).level,1);
  assert.equal(decisionWaitBarPlan99(60000).pct,100);
  assert.equal(decisionWaitBarPlan99(999999).level,2);
  assert.equal(decisionWaitBarPlan99(-5).pct,0);
  ok('決策等待條節奏');
}
{
  assert.ok(fieldLongPressPlan99({durationMs:450}).zoom);
  assert.ok(!fieldLongPressPlan99({durationMs:200}).zoom);
  assert.ok(!fieldLongPressPlan99({durationMs:600,dx:40}).zoom); // 移動=捲動不放大
  assert.ok(fieldLongPressPlan99({durationMs:600}).suppressClick);
  ok('場上卡長按放大');
}
{
  for(const [w,h] of [[390,844],[320,700],[844,390],[1536,743]]){
    const a=feelAudit99({width:w,height:h});
    assert.ok(a.lampInsidePanel&&a.noNewOverlay&&a.decisionMaxH<h*0.4,`${w}x${h}`);
  }
  ok('四版面手感稽核');
}
{
  const ui=read('../../client/js/playUI.js');
  assert.match(ui,/maybeDecisionCue\(state, viewer, false, viewFlags\)/);
  assert.match(ui,/maybeDecisionCue\(state, viewer, spectator, viewFlags\)/);
  assert.match(ui,/decision-lamp|decisionCuePlan99/);
  assert.match(ui,/fieldLongPressPlan99/);
  const css=read('../../client/css/style.css');
  assert.match(css,/批次99/); assert.match(css,/\.decision-lamp--mine/);
  assert.match(css,/decision-wait-fill 60s/);
  assert.match(read('../../client/js/pwa.js'),/v104-improvements102/);
  assert.match(read('../../client/sw.js'),/bs-shell-v104/);
  ok('接線/CSS/版本 v101');
}
console.log(`test-improvements99-ui: ${groups} groups passed`);
