// 批次111 藍本改造第一步：首頁雙入口為主、進階收合、流程一行，功能全保留。
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { blueprintHomePlan111, blueprintPlan110 } from '../../client/js/batch73Ux.js';
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
let groups=0; const ok=(n)=>{groups++;console.log('ok',n);};
{
  for(const [w,h] of [[1280,720],[844,390],[390,844],[430,932],[320,700]]){
    const a=blueprintHomePlan111({width:w,height:h});
    assert.ok(a.dualEntryPrimary&&a.presenceVisible,`${w}x${h} 雙入口+人數`);
    assert.ok(a.advancedCollapsedByDefault&&a.advancedSelectCount===6,`${w} 進階收合六下拉`);
    assert.ok(a.quickPveKept&&a.tutorialKept&&a.resetKept&&a.noFeatureRemoved,`${w} 功能全保留`);
    assert.ok(a.flowStrip&&a.lobbyFlowNamed&&a.deckFlowNamed,`${w} 流程一行`);
    assert.ok(a.summaryTouchPx>=44&&a.noNewOverlay,`${w} 觸控/不新增浮層`);
    assert.equal(a.entryColumns,h>w?1:2,`${w} 入口欄數`);
  }
  const b=blueprintPlan110();
  assert.ok(b.referenceSiteBlueprint&&b.fieldSwitchOfficial&&b.oursVsAi,'藍本方向延續');
  ok('藍本首頁計畫稽核');
}
{
  const html=read('../../client/index.html');
  for(const id of ['home-format-standard-btn','home-format-eternal-btn','home-presence',
    'home-quick-pve-btn','home-quick-tutorial-btn','home-deck-standard','home-deck-eternal',
    'home-ai-deck-standard','home-ai-deck-eternal','home-difficulty-standard',
    'home-difficulty-eternal','home-quick-reset-btn'])
    assert.ok(html.includes(`id="${id}"`),`保留 ${id}`);
  const adv=html.indexOf('class="home-advanced"');
  const firstPick=html.indexOf('id="home-deck-standard"');
  const presence=html.indexOf('id="home-presence"');
  assert.ok(adv>0&&adv<firstPick&&firstPick<presence,'進階 details 包住下拉、在人數之前');
  assert.ok(!/<details class="home-advanced"[^>]*\bopen\b/.test(html),'進階預設收合');
  assert.match(html,/進階：指定預組／AI 預組／難度（不展開也能直接開打）/);
  assert.match(html,/class="home-flow"/);
  assert.match(html,/選賽制（標準／永恆）/);
  assert.match(html,/大廳配對／建房/);
  assert.match(html,/左卡池右牌組/);
  const css=read('../../client/css/style.css');
  assert.match(css,/\.home-advanced\{grid-column:1\/-1/,'進階整列不擠雙入口');
  assert.match(css,/\.home-advanced>summary\{min-height:44px/,'summary 觸控');
  assert.match(css,/\.home-flow\{flex:1 1 100%/,'流程整列');
  ok('首頁收斂接線/樣式');
}
{
  assert.match(read('../../client/js/pwa.js'),/v115-improvements113/);
  assert.match(read('../../client/sw.js'),/bs-shell-v115/);
  assert.match(read('../../README.md'),/改進批次 111/);
  ok('版號 v113/README');
}
console.log(`test-improvements111-ui: ${groups} 組全過`);
