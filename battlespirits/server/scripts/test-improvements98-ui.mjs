// 批次98 v100 里程碑品質複查：核心流程清單/四版面稽核/
// safe-area(viewport-fit)/skip link/效能輪詢/aria 播報。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { coreFlowChecklist98, milestoneAudit98 } from '../../client/js/batch73Ux.js';
let groups=0; const ok=(n)=>{groups++;console.log(`ok ${groups} - ${n}`);};
const read=(r)=>readFileSync(new URL(r,import.meta.url),'utf8');
{
  const c=coreFlowChecklist98({});
  assert.equal(c.items.length,8); assert.ok(c.allOk);
  assert.deepEqual(coreFlowChecklist98({flash:false,block:false}).missing,['flash','block']);
  assert.ok(coreFlowChecklist98(null).allOk);
  ok('核心流程清單');
}
{
  for(const [w,h] of [[390,844],[320,700],[844,390],[1536,743]]){
    const a=milestoneAudit98({width:w,height:h});
    assert.ok(a.centerReadable&&a.summaryClearsHand&&a.touchOk&&a.flashReadable,`${w}x${h}`);
    assert.ok(a.decisionMaxH>0&&a.decisionMaxH<h*0.4);
  }
  assert.ok(!milestoneAudit98({speed:'off'}).flashReadable===false); // off=不停留屬可讀
  ok('四版面里程碑稽核');
}
{
  const html=read('../../client/index.html');
  assert.match(html,/viewport-fit=cover/);
  assert.match(html,/skip-link/); assert.match(html,/id="main-content"/);
  const css=read('../../client/css/style.css');
  assert.match(css,/批次98 v100/); assert.match(css,/\.skip-link:focus/);
  assert.match(css,/flash-box,.battlefield .combat-box\{max-height:36dvh/);
  ok('safe-area/skip link/決策限高');
}
{
  assert.match(read('../../client/js/app.js'),/clearInterval\(banTimer\)/);
  const ui=read('../../client/js/playUI.js');
  assert.match(ui,/document\.hidden\) return; \/\/ 批次98/);
  assert.match(ui,/aria-live', 'polite'\); \/\/ 批次98 無障礙：結算摘要播報/);
  ok('效能輪詢/aria 播報');
}
{
  assert.match(read('../../client/js/pwa.js'),/v115-improvements113/);
  assert.match(read('../../client/sw.js'),/bs-shell-v115/);
  ok('版本 v100');
}
console.log(`test-improvements98-ui: ${groups} groups passed`);
