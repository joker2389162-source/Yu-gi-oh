// 批次101 06:00實測前打磨：檢查清單/全面複查稽核/頂部安全區/效能。
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { playtestChecklist101, preflightAudit101 } from '../../client/js/batch73Ux.js';
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
let groups=0; const ok=(n)=>{groups++;console.log('ok',n);};
{
  const c=playtestChecklist101();
  assert.equal(c.count,9);
  for(const id of ['version','opening','summon','core','attack','block','portrait','safearea','end'])
    assert.ok(c.items.some(i=>i.id===id),id);
  ok('實測檢查清單九項齊全');
}
{
  for(const [w,h] of [[390,844],[320,700],[430,932],[1280,720],[844,390]]){
    const a=preflightAudit101({width:w,height:h});
    assert.ok(a.flowOk&&a.flashReadable&&a.safeAreaTop&&a.safeAreaBottom,`${w}x${h}`);
    assert.ok(a.decisionMinMs>=1500&&a.resultHoldMs>=2800,'Flash節奏可讀');
    assert.equal(a.checklist,9);
  }
  const bad=preflightAudit101({flow:{block:false}});
  assert.ok(!bad.allOk&&bad.flowMissing.includes('block'),'缺入口誠實回報');
  ok('四版面實測前複查稽核');
}
{
  const css=read('../../client/css/style.css');
  assert.match(css,/\.bf-opp-handbacks\{top:calc\(6px \+ env\(safe-area-inset-top\)\)\}/);
  assert.match(css,/\.bf-avatar--opp\{top:calc\(8px \+ env\(safe-area-inset-top\)\)\}/);
  assert.match(css,/\.battlefield \.bf-fan \.hand-card\{will-change:auto\}/);
  const html=read('../../client/index.html');
  assert.match(html,/viewport-fit=cover/);
  ok('頂部安全區/效能 will-change 收斂');
}
{
  assert.match(read('../../client/js/pwa.js'),/v105-improvements103/);
  assert.match(read('../../client/sw.js'),/bs-shell-v105/);
  const readme=read('../../README.md');
  assert.match(readme,/改進批次 101/); assert.match(readme,/06:00 實測檢查清單/);
  ok('版號 v103/README 清單');
}
console.log(`test-improvements101-ui: ${groups} groups passed`);
