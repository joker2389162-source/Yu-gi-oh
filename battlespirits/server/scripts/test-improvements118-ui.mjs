// 批次118（2026-12-28 06:00 實測 v119 摩擦）：核心面板真界放提示
// 矛盾/蓋卡、決策動作捲動外、效果大卡切邊、頭像被提示壓、手牌
// 蓋頭像與數據欄、離開守門 6 秒太短、aria undefined、檢索跳過
// 半出界。CSS 幾何稽核非實測（直式裝置離線未測）。
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { coreNextLevelPlan105, leaveStepGuardPlan102,
  LEAVE_GUARD_WINDOW_MS, zoneAlertPlan103, corePanelPlan118,
  decisionActionsPlan118, handDockPlan118, zoomPlan118,
  layoutAudit118 } from '../../client/js/batch73Ux.js';
import { coreMovePreview } from '../../client/js/boardUx.js';
import { measuredCoreLayout } from '../../client/js/batch54Ux.js';
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
let groups=0; const ok=(n)=>{groups++;console.log('ok',n);};
{
  // 1) 真界放魂核心已 Lv2：提示不得出現「再◆N→Lv2」
  const levels=[{lv:1,cores:1,bp:3000},{lv:2,cores:3,bp:6000}];
  const shin={id:'SHIN',type:'spirit',text:'[Lv2]《真界放》',textZh:'［Lv2］《真界放》',bpLevels:levels};
  for(const opts of [
    {cores:1,bpLevels:levels,soulCore:true,shinKaihou:true},
    {cores:1,bpLevels:levels,soulCore:true,text:shin.text},
    {cores:1,bpLevels:levels,soulCore:true,textZh:shin.textZh},
    {cores:1,bpLevels:levels,currentLv:2},
  ]){
    const nx=coreNextLevelPlan105(opts);
    assert.equal(nx.currentLv,2);
    assert.doesNotMatch(nx.text,/再◆\d+→Lv2/,'真界放 Lv2 不誤標再放核升 Lv2');
    assert.match(nx.text,/已最高/);
  }
  // 有 Lv3 時提示下一級需求正確
  const lv3=[...levels,{lv:3,cores:5,bp:9000}];
  assert.equal(coreNextLevelPlan105({cores:1,bpLevels:lv3,soulCore:true,shinKaihou:true}).text,
    '再◆4→Lv3 BP9000');
  // 無真界放維持原行為
  assert.equal(coreNextLevelPlan105({cores:1,bpLevels:levels}).text,'再◆2→Lv2 BP6000');
  // 減核預覽：魂核心是唯一核心時移走＝真界放失效/消滅，不標 Lv2
  const minus=coreMovePreview(shin,1,-1,{soulCore:true});
  assert.equal(minus.soulCoreAfter,false); assert.equal(minus.shinKaihou,false);
  assert.ok(minus.willVanish); assert.notEqual(minus.level,2);
  // 減核後魂核心還在：維持真界放 Lv2
  const minus2=coreMovePreview(shin,2,-1,{soulCore:true});
  assert.equal(minus2.level,2); assert.equal(minus2.bp,6000);
  assert.equal(minus2.shinKaihou,true);
  const play=read('../../client/js/playUI.js');
  assert.match(play,/currentLv: curLv/,'核心提示傳引擎等級');
  assert.match(play,/維持 Lv/,'同級文案寫維持不寫變');
  ok('核心面板真界放提示/減核預覽');
}
{
  // 6) 離開守門 20 秒
  assert.ok(LEAVE_GUARD_WINDOW_MS>=15000,'守門至少 15 秒');
  const base={canAdvance:true,isMyTurn:true,turnNumber:3,step:'main',playableCount:2};
  const g=leaveStepGuardPlan102({...base,now:100000});
  assert.match(g.confirmLabel,/20 秒內再按一次/);
  assert.ok(leaveStepGuardPlan102({...base,now:100000,armedKey:g.key,armedAt:100000-19000}).proceed,'19秒內仍可離開');
  assert.ok(!leaveStepGuardPlan102({...base,now:100000,armedKey:g.key,armedAt:100000-21000}).proceed,'逾20秒重新提醒');
  const play=read('../../client/js/playUI.js');
  assert.match(play,/LEAVE_GUARD_WINDOW_MS/,'playUI 用守門常數不用寫死 6000');
  assert.doesNotMatch(play,/leaveGuardArm\.at <= 6000/);
  ok('離開守門 20 秒');
}
{
  // 7) aria undefined：zoneAlert 全分支 ariaSuffix 為字串；
  // 首頁按鈕皆有 title/aria-label 描述
  for(const opts of [{kind:'reserve',value:0,opening:true},
    {kind:'life',value:1,opening:true},{kind:'deck',value:3,opening:true},
    {kind:'reserve',value:0},{kind:'life',value:5}]){
    const z=zoneAlertPlan103(opts);
    assert.equal(typeof z.ariaSuffix,'string',`ariaSuffix 字串 ${JSON.stringify(opts)}`);
    assert.doesNotMatch(`生命 5${z.ariaSuffix}，點開看說明`,/undefined/);
  }
  const html=read('../../client/index.html');
  const buttons=[...html.matchAll(/<button[^>]*>/g)].map(m=>m[0]);
  assert.ok(buttons.length>=15,'首頁按鈕數');
  for(const b of buttons)
    assert.ok(/title=|aria-label=/.test(b),`按鈕有無障礙描述：${b.slice(0,90)}`);
  assert.doesNotMatch(html,/undefined/,'首頁 HTML 無 undefined 字樣');
  ok('aria undefined 修復');
}
{
  // 2/3/4/5/8 幾何計畫＋四版面稽核
  for(const a of layoutAudit118()){
    assert.ok(a.coreClearsCard&&a.actionsSticky&&a.handOk&&a.zoomOk,
      `版面稽核 ${a.width}x${a.height}`);
    assert.equal(a.auditOnly,true,'稽核非實測');
  }
  const hand=handDockPlan118({width:1536,height:743,count:6});
  assert.ok(hand.handLeftPx>863,'6張手牌左緣避開中央頭像右緣863');
  assert.ok(hand.handRightPx<1412,'手牌右緣避開右數據欄');
  assert.ok(hand.nextClearsDeckColumn,'主按鈕不蓋 Deck 欄');
  const core=corePanelPlan118({width:1536,height:743});
  assert.ok(!core.coversCard&&core.panelWidthPx===320&&core.bottomOffsetPx===-92);
  const lo=measuredCoreLayout({count:2,viewportW:1536,viewportH:743});
  assert.ok(lo.controlsWidthPx>248,'量測上限放寬不再 wraps 蓋卡');
  assert.ok(lo.reserveBottomPx>=96);
  const dec=decisionActionsPlan118({width:1536,height:743});
  assert.ok(dec.blockChoicesStickyBottom&&dec.actionsVisibleWithoutScroll);
  const zoom=zoomPlan118({width:1536,height:743});
  assert.ok(zoom.closeStickyBottom&&zoom.searchSkipStickyBottom);
  const css=read('../../client/css/style.css');
  assert.match(css,/\.battlefield \.field \.fc-core-controls:not\(\.fc-core-controls--collapsed\)\{\s*\n\s*bottom:-92px;width:min\(320px,86vw\)/,'核心面板同 specificity 覆寫');
  assert.match(css,/\.combat-box \.block-choices\{\s*\n\s*position:sticky;bottom:-10px/,'攔截動作 sticky');
  assert.match(css,/\.card-zoom-close\{\s*\n\s*position:sticky;bottom:0/,'關閉鈕 sticky');
  assert.match(css,/\.effect-choice-box #skip-effect-btn/,'檢索跳過 sticky');
  assert.match(css,/bf-topstack:not\(:has\(\.flash-box/,'提示堆疊避頭像');
  assert.match(css,/right:calc\(156px \+ env\(safe-area-inset-right\)\)/,'手牌/主按鈕內縮避數據欄');
  assert.match(css,/\.bf-next--guard\{/,'守門確認醒目');
  ok('幾何計畫/CSS 稽核（非實測）');
}
{
  assert.match(read('../../client/js/pwa.js'),/v130-improvements128/);
  assert.match(read('../../client/sw.js'),/bs-shell-v130/);
  ok('版號 v120');
}
console.log(`test-improvements118-ui ${groups} groups passed`);
