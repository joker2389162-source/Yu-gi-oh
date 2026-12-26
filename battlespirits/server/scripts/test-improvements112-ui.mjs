// 批次112 藍本深化：大廳分區/構築流程，功能全保留。
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { lobbyBlueprintPlan112, deckBlueprintPlan112, blueprintDeepenPlan112 } from '../../client/js/batch73Ux.js';
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
let groups=0; const ok=(n)=>{groups++;console.log('ok',n);};
{
  const a=lobbyBlueprintPlan112({publicRooms:[{},{}],spectatableRooms:[{}]});
  assert.equal(a.waiting,2); assert.equal(a.playing,1); assert.equal(a.total,3);
  assert.match(a.sections[0].label,/等待加入（2）/); assert.ok(a.sections[0].show);
  assert.match(a.sections[1].label,/對戰中・可觀戰（1）/); assert.ok(a.sections[1].show);
  assert.ok(!a.emptyHint&&a.quickMatchAboveList&&a.createAboveList,'配對建房在列表上方');
  assert.ok(a.roomTagsKept&&a.shareKept&&a.spectateKept&&a.noFeatureRemoved&&a.noNewOverlay,'大廳功能全保留');
  const e=lobbyBlueprintPlan112({});
  assert.ok(e.emptyHint&&!e.sections[0].show&&!e.sections[1].show,'空大廳不顯示分區標題');
  ok('藍本大廳分區計畫');
}
{
  for(const [w,h] of [[1280,720],[844,390],[390,844],[430,932],[320,700]]){
    const d=deckBlueprintPlan112({width:w,height:h});
    assert.equal(d.columns,h>w?1:2,`${w}x${h} 構築欄數`);
    assert.ok(d.presetGalleryCopy&&d.filterMultiSelect&&d.chineseSearchKept,'預組複製/篩選/中文搜尋');
    assert.ok(d.healthCheckKept&&d.syncKept&&d.flowStrip&&d.noFeatureRemoved&&d.noNewOverlay,`${w} 功能全保留`);
    assert.ok(d.touchPx>=44,`${w} 觸控`);
  }
  ok('藍本構築版面計畫');
}
{
  const play=read('../../client/js/playUI.js');
  assert.match(play,/lobbyBlueprintPlan112\(info\)/,'大廳分區接線');
  assert.match(play,/lobby-section-title/,'分區標題渲染');
  assert.match(play,/data-join-public/); assert.match(play,/data-spectate-public/); assert.match(play,/data-share-room/);
  const deck=read('../../client/js/deckUI.js');
  assert.match(deck,/class="deck-flow"/,'構築流程一行');
  assert.match(deck,/左邊選／複製預組/); assert.match(deck,/中文名可搜/);
  assert.match(deck,/starter-import-btn/,'預組複製保留');
  const css=read('../../client/css/style.css');
  assert.match(css,/\.lobby-section-title\{/); assert.match(css,/\.deck-flow\{/);
  assert.match(read('../../client/js/pwa.js'),/v116-improvements114/);
  assert.match(read('../../client/sw.js'),/bs-shell-v116/);
  ok('接線與版號');
}
{
  for(const [w,h] of [[1280,720],[844,390],[390,844],[320,700]]){
    const d=blueprintDeepenPlan112({width:w,height:h});
    assert.equal(d.lobbyColumns,h>w?1:2,`${w} 大廳欄數`);
    assert.equal(d.cardDrawer,h>w?'bottom-sheet':'right-drawer',`${w} 抽屜方向`);
    assert.ok(d.lobbyOnePage&&d.deckSummarySticky&&d.deckGridPlusMinus,'藍本三項');
    assert.ok(d.gpuTransformOpacityOnly&&d.contentVisibilityLists&&d.instantTapFeedback,'流暢三項');
    assert.ok(d.noFeatureRemoved&&d.touchPx>=44);
  }
  const css=read('../../client/css/style.css');
  assert.match(css,/\.lobby-panel\{display:grid;grid-template-columns:1fr 1fr/,'大廳一頁兩欄');
  assert.match(css,/\.deck-summary-strip\{position:sticky/,'摘要常駐');
  assert.match(css,/content-visibility:auto/,'離屏跳過渲染');
  assert.match(css,/button:active\{transform:scale/,'即時回饋');
  assert.match(read('../../client/js/deckUI.js'),/deck-summary-strip/,'摘要接線');
  ok('藍本深化與流暢度');
}
console.log(`test-improvements112-ui: ${groups} 組全過`);
