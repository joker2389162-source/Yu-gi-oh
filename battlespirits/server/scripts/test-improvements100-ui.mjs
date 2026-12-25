// 批次100 學習第三輪：等待條連續性/燈號複查/直式精簡/設定開關。
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { decisionWaitBarPlan100, priorityLampPlan100, portraitDecisionSlimPlan100 } from '../../client/js/batch73Ux.js';
import { sanitizeAccessibility } from '../../client/js/accessibility.js';
import { SETTINGS_GROUPS, settingsSummary } from '../../client/js/settingsPanel.js';
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
let groups=0; const ok=(n)=>{groups++;console.log('ok',n);};
{
  // 連續性：同一開始時刻、重繪時刻越晚進度越前，delay 為負已流逝
  const a=decisionWaitBarPlan100({startedAt:1000,now:11000});
  assert.equal(a.elapsedMs,10000); assert.equal(a.pct,17);
  assert.equal(a.animationDelayMs,-10000); assert.ok(a.continuous);
  const b=decisionWaitBarPlan100({startedAt:1000,now:41000});
  assert.ok(b.pct>a.pct&&b.level===1&&/--slow/.test(b.className));
  const c=decisionWaitBarPlan100({startedAt:1000,now:999000});
  assert.equal(c.pct,100); assert.equal(c.level,2);
  assert.equal(c.animationDelayMs,-60000); // 封頂不溢出
  assert.equal(decisionWaitBarPlan100({startedAt:5000,now:1000}).elapsedMs,0);
  assert.equal(decisionWaitBarPlan100({enabled:false}).show,false);
  ok('等待條以開始時刻連續計算');
}
{
  for(const kind of ['flash','block','effect','burst']){
    const m=priorityLampPlan100({kind,mine:true});
    assert.ok(m.show&&m.waitBar&&m.cueSound&&/輪到你/.test(m.lampLabel),kind);
  }
  assert.match(priorityLampPlan100({kind:'flash',mine:false}).lampLabel,/等對手/);
  assert.equal(priorityLampPlan100({kind:'flash',mine:true,spectator:true}).show,false);
  assert.equal(priorityLampPlan100({kind:'flash',mine:true,waitBar:false}).waitBar,false);
  assert.equal(priorityLampPlan100({kind:'flash',mine:true,cueSound:false}).cueSound,false);
  assert.equal(priorityLampPlan100({kind:'nope',mine:true}).show,false);
  ok('優先權燈號四決策覆蓋/設定閘門');
}
{
  const p=portraitDecisionSlimPlan100({width:390,height:844});
  assert.ok(p.portrait&&p.lampInline&&p.hintHidden&&p.waitBarPx===3);
  assert.equal(p.decisionMaxH,Math.floor(844*0.28)); assert.ok(p.primaryBtnPx>=48);
  const l=portraitDecisionSlimPlan100({width:1280,height:720});
  assert.ok(!l.portrait&&!l.hintHidden&&l.waitBarPx===4);
  ok('直式決策面板精簡稽核');
}
{
  const d=sanitizeAccessibility(null);
  assert.equal(d.decisionWaitBar,true); assert.equal(d.decisionCueSound,true);
  const off=sanitizeAccessibility({decisionWaitBar:false,decisionCueSound:false});
  assert.equal(off.decisionWaitBar,false); assert.equal(off.decisionCueSound,false);
  const hints=SETTINGS_GROUPS.find((g)=>g.id==='hints');
  assert.ok(hints.items.some((i)=>i.id==='decisionWaitBar'));
  assert.ok(hints.items.some((i)=>i.id==='decisionCueSound'));
  assert.match(settingsSummary({}),/等待條 開/);
  assert.match(settingsSummary({decisionCueSound:false}),/決策提示音 關/);
  ok('設定開關預設開/摘要');
}
{
  const ui=read('../../client/js/playUI.js');
  assert.match(ui,/decisionStartedAt/); assert.match(ui,/decisionLampBarHtml\('effect'/);
  assert.match(ui,/decisionLampBarHtml\('burst'/);
  assert.match(ui,/decisionCueSound !== false/);
  const css=read('../../client/css/style.css');
  assert.match(css,/battlefield--portrait \.flash-box[^{]*\{max-height:28dvh/);
  assert.match(css,/decision-wait-bar--very-slow/);
  const html=read('../../client/index.html');
  assert.match(html,/settings-decision-wait-bar/); assert.match(html,/settings-decision-cue-sound/);
  assert.match(read('../../client/js/pwa.js'),/v106-improvements104/);
  assert.match(read('../../client/sw.js'),/bs-shell-v106/);
  ok('接線/CSS/版本 v102');
}
console.log(`test-improvements100-ui: ${groups} groups passed`);
