// 批次113 流暢度深化＋藍本剩餘：轉場/賽制說明/勝負一鍵再來。
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { fluencyPlan113, formatGuidePlan113, rematchBannerPlan113 } from '../../client/js/batch73Ux.js';
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
let groups=0; const ok=(n)=>{groups++;console.log('ok',n);};
{
  for(const [w,h] of [[1280,720],[844,390],[390,844],[430,932],[320,700]]){
    const f=fluencyPlan113({width:w,height:h});
    assert.equal(f.portrait,h>w,`${w}x${h} 直橫`);
    assert.ok(f.sectionTransitionMs<=200&&f.panelEntranceMs<=200,'轉場短不拖');
    assert.ok(f.gpuTransformOpacityOnly&&f.instantTapFeedback&&f.passiveScroll,'GPU/即時回饋/被動捲動');
    assert.ok(f.reducedMotionRespected&&f.noFeatureRemoved&&f.noNewOverlay&&f.touchPx>=44,`${w} 守門`);
  }
  ok('流暢度計畫');
}
{
  const g=formatGuidePlan113();
  assert.match(g.standard,/第二主要步驟/); assert.match(g.standard,/新手/);
  assert.match(g.eternal,/無第二主要步驟/); assert.match(g.eternal,/全卡池/);
  const html=read('../../client/index.html');
  assert.match(html,/有第二主要步驟，新手推薦/,'首頁標準賽說明');
  assert.match(html,/無第二主要步驟，老玩家完整環境/,'首頁永恆賽說明');
  ok('賽制說明');
}
{
  const r=rematchBannerPlan113({});
  assert.equal(r.primaryAction,'rematch'); assert.ok(r.oneTapRematch&&r.autofocusOnWinChange);
  assert.ok(r.primaryMinHeightPx>=48,'主按鈕夠大');
  assert.equal(rematchBannerPlan113({spectator:true}).primaryAction,'quit');
  const play=read('../../client/js/playUI.js');
  assert.match(play,/id="rematch-btn"/,'再來一場接線保留');
  assert.match(play,/game-over-btn--primary/,'勝負主按鈕');
  ok('勝負橫幅一鍵再來');
}
{
  const css=read('../../client/css/style.css');
  assert.match(css,/@keyframes bs-fade-slide/,'轉場動畫');
  assert.match(css,/prefers-reduced-motion:reduce/,'減少動態尊重');
  assert.match(css,/game-over-btn--primary\{min-height:52px/,'主按鈕放大');
  assert.match(css,/overscroll-behavior:contain/,'捲動不串連');
  assert.match(read('../../client/js/pwa.js'),/v116-improvements114/);
  assert.match(read('../../client/sw.js'),/bs-shell-v116/);
  ok('CSS流暢度與版號');
}
console.log(`test-improvements113-ui ${groups} groups passed`);
