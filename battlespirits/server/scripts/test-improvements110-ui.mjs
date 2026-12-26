// 批次110 官方同構圖收尾：Lv青/BP黃拆色、頭像/手牌/疲勞複查、直式同構圖。
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { fieldBadgeText } from '../../client/js/batch52Ux.js';
import { fieldBadgePlan } from '../../client/js/batch70Ux.js';
import { switchLayoutPlan110, blueprintPlan110 } from '../../client/js/batch73Ux.js';
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
let groups=0; const ok=(n)=>{groups++;console.log('ok',n);};
{
  const t=fieldBadgeText({type:'spirit',bpLevels:[{lv:1,cores:1},{lv:2,cores:3}]},{bp:5000,cores:[1,1]});
  assert.equal(t.main,'Lv1 5000','main 相容合併字串');
  assert.equal(t.lvText,'Lv1'); assert.equal(t.bpText,'5000');
  const nx=fieldBadgeText({type:'nexus'},{bp:0,cores:[1]});
  assert.equal(nx.lvText,''); assert.match(nx.bpText,/據點/);
  const plan=fieldBadgePlan({...t,cores:'◆2'});
  assert.deepEqual(plan.map((b)=>b.kind),['lv','bp','cores']);
  assert.equal(plan[0].text,'Lv1'); assert.equal(plan[1].text,'5000');
  // 舊呼叫端只帶 main 也拆得開
  assert.deepEqual(fieldBadgePlan({main:'Lv2 6000',cores:'◆3'}).map((b)=>b.kind),['lv','bp','cores']);
  assert.deepEqual(fieldBadgePlan({main:'🏛️ 據點',cores:'◆1'}).map((b)=>b.kind),['bp','cores']);
  assert.deepEqual(fieldBadgePlan(null),[]);
  ok('Lv青/BP黃拆色徽章');
}
{
  for(const [w,h] of [[1280,720],[844,390],[390,844],[430,932],[320,700]]){
    const a=switchLayoutPlan110({width:w,height:h});
    assert.ok(a.lvCyanSeparate&&a.bpYellowSeparate&&a.lvBpSplitBadges,`${w}x${h} 拆色`);
    assert.ok(a.avatarTopBottomCenter&&a.avatarWideHex&&a.avatarSafeArea,`${w}x${h} 頭像`);
    assert.ok(a.exhaustedSideways&&a.exhaustedWholeCardSideways,`${w}x${h} 疲勞橫置`);
    assert.ok(a.handClearsRails&&a.handClearsAvatar,`${w}x${h} 手牌不蓋`);
    if(w>=390) assert.ok(a.centerReadable,`${w} 中央可讀`);
    if(h>w) assert.ok(a.portraitSameComposition&&a.handFanBottomCenter,`${w} 直式同構圖`);
    else assert.ok(a.handFanBottomRight,`${w} 手牌右下`);
  }
  const css=read('../../client/css/style.css');
  assert.match(css,/\.battlefield \.fc-badge--lv[^{]*\{color:#35e0d4/,'Lv 青字');
  assert.match(css,/\.battlefield \.fc-badge--bp[^{]*\{color:#ffd83d/,'BP 黃字');
  assert.match(css,/\.bf-avatar--opp\{top:calc\(2px \+ env\(safe-area-inset-top\)\)\}/,'頭像避安全區');
  assert.match(css,/\.battlefield \.bf-hand\{max-width:46vw\}/,'手牌右下不蓋頭像');
  assert.match(css,/\.battlefield--portrait \.bf-hand\{max-width:calc\(100vw - 140px\)\}/,'直式手牌不蓋直欄');
  assert.match(css,/\.battlefield \.field-card--exhausted\{transform:rotate\(90deg\)/,'疲勞整卡橫置');
  const play=read('../../client/js/playUI.js');
  assert.ok(play.includes("' fc-lv'"),'Lv 徽章接線');
  ok('官方同構圖收尾稽核/接線');
}
{
  assert.match(read('../../client/js/pwa.js'),/v114-improvements112/);
  assert.match(read('../../client/sw.js'),/bs-shell-v114/);
  assert.match(read('../../README.md'),/改進批次 110/);
  ok('版號 v112/README');
}
{
  // P0 真界放/等級反應（真機回報）：引擎 Lv2 時徽章不得再顯示 Lv1
  const shin={type:'spirit',text:'[Lv2]《真界放》『アタック時』',bpLevels:[{lv:1,bp:2000,cores:1},{lv:2,bp:4000,cores:3}]};
  const b1=fieldBadgeText(shin,{cores:[1],soulCore:true,bp:4000});
  assert.equal(b1.lvText,'Lv2','魂核心真界放徽章 Lv2'); assert.equal(b1.bpText,'4000');
  const b2=fieldBadgeText(shin,{cores:[1],soulCore:true,bp:4000,lv:2});
  assert.equal(b2.lvText,'Lv2','引擎 lv 快照優先');
  const b3=fieldBadgeText(shin,{cores:[1],soulCore:false,bp:2000,lv:1});
  assert.equal(b3.lvText,'Lv1');
  const game=read('../../shared/engine/game.js');
  assert.ok(game.includes('lv: this.levelOf(c)'),'快照帶 lv');
  assert.ok(game.includes('shinKaihou: this.isShinKaihouState(c)'),'快照帶真界放');
  assert.ok(game.includes("'level-change'"),'等級變化 log');
  const bf=read('../../client/js/battlefield.js');
  assert.ok(bf.includes("'level-change': '等級變化'"),'log 標籤');
  assert.ok(bf.includes('《真界放》'),'log 顯示真界放');
  ok('P0 真界放/等級反應');
}
{ const b=blueprintPlan110();
  assert.ok(b.referenceSiteBlueprint&&b.fieldSwitchOfficial&&b.assetsSelfDrawn);
  assert.ok(b.lobbyDualEntry&&b.filterMultiSelect&&b.banlistPage&&b.roomTags);
  assert.ok(b.oursChineseSearch&&b.oursVsAi&&b.oursStoryRank&&b.oursVanishWarning);
  ok('參考站藍本＋我們的功能方向'); }
console.log(`test-improvements110-ui: ${groups} groups passed`);
