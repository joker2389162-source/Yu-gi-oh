// 批次104 06:00實測前收尾：核心流程/直式不擠/晶核不切/Flash節奏/安全區四邊。
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { corePipFitPlan104, preflightAudit104, flashPacePlan } from '../../client/js/batch73Ux.js';
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
let groups=0; const ok=(n)=>{groups++;console.log('ok',n);};
{
  for(const [w,h] of [[390,844],[320,700],[430,932],[1280,720],[844,390]]){
    const a=preflightAudit104({width:w,height:h});
    assert.ok(a.flowOk&&a.coresNotClipped&&a.flashReadable,`${w}x${h}`);
    assert.ok(a.safeAreaTop&&a.safeAreaBottom&&a.safeAreaLeft&&a.safeAreaRight,'安全區四邊');
    assert.ok(a.decisionMinMs>=1500&&a.resultHoldMs>=2800,'Flash節奏下限');
    assert.equal(a.checklist,9);
    if(w>=390) assert.ok(a.centerReadable,`${w} 中央可讀`);
  }
  const bad=preflightAudit104({flow:{block:false}});
  assert.ok(!bad.allOk&&bad.flowMissing.includes('block'),'缺入口誠實回報');
  ok('收尾稽核四版面');
}
{
  for(const cores of [1,3,5,8,12]){
    const p=corePipFitPlan104({cardW:64,cores,soulCore:true,portrait:true});
    assert.ok(p.fitsWidth&&p.rowsCapped&&p.soulDistinct,`直式 ${cores} 核不切`);
    assert.equal(p.visible+p.overflow,cores,'可見+溢出=總數');
  }
  const many=corePipFitPlan104({cardW:64,cores:12,soulCore:true,portrait:true});
  assert.ok(many.overflow>0&&/^\+\d+$/.test(many.label),'多核 +n 徽章');
  const few=corePipFitPlan104({cardW:96,cores:3,soulCore:true});
  assert.equal(few.overflow,0); assert.equal(few.rows,1);
  ok('晶核列幾何不切');
}
{
  assert.ok(flashPacePlan('normal').decisionMinMs>=1500);
  assert.ok(flashPacePlan('slow').resultHoldMs>=3800);
  assert.equal(flashPacePlan('off').decisionMinMs,0,'關閉尊重玩家');
  const css=read('../../client/css/style.css');
  assert.match(css,/\.bf-corner--tl,\.bf-corner--bl\{left:max\(8px,env\(safe-area-inset-left\)\)\}/);
  assert.match(css,/\.bf-corner--tr,\.bf-corner--br\{right:max\(8px,env\(safe-area-inset-right\)\)\}/);
  assert.match(css,/fc-core-pips\{flex-wrap:wrap-reverse;overflow:visible\}/);
  assert.match(css,/viewport-fit|safe-area-inset-top/);
  assert.match(read('../../client/index.html'),/viewport-fit=cover/);
  ok('Flash節奏/安全區CSS');
}
{
  assert.match(read('../../client/js/pwa.js'),/v112-improvements110/);
  assert.match(read('../../client/sw.js'),/bs-shell-v112/);
  assert.match(read('../../README.md'),/改進批次 104/);
  ok('版號 v106/README');
}
console.log(`test-improvements104-ui: ${groups} groups passed`);
