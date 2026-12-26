// 批次106 持續打磨：指定攻擊預覽/手牌缺核/斬殺線/直式不擠。
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { designatedAttackPreviewPlan106, handCostShortPlan106,
  attackLethalPlan106, portraitPolishAudit106 } from '../../client/js/batch73Ux.js';
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
let groups=0; const ok=(n)=>{groups++;console.log('ok',n);};
{
  assert.equal(designatedAttackPreviewPlan106({attackerBp:5000,targetBp:3000}).outcome,'win');
  assert.match(designatedAttackPreviewPlan106({attackerBp:5000,targetBp:3000}).text,/贏/);
  assert.equal(designatedAttackPreviewPlan106({attackerBp:3000,targetBp:3000}).outcome,'draw');
  assert.equal(designatedAttackPreviewPlan106({attackerBp:2000,targetBp:8000}).outcome,'lose');
  assert.match(designatedAttackPreviewPlan106({attackerBp:2000,targetBp:8000}).title,/Flash 效果可能改變/);
  assert.equal(designatedAttackPreviewPlan106({}).show,false,'BP 不明不亂標');
  assert.equal(designatedAttackPreviewPlan106(null).show,false);
  ok('指定攻擊結果預覽');
}
{
  const s=handCostShortPlan106({costTotal:6,reserve:4,isMyTurnMain:true});
  assert.equal(s.show,true); assert.equal(s.short,2); assert.match(s.text,/缺◆2/);
  assert.match(s.title,/還缺 2 顆/);
  assert.equal(handCostShortPlan106({costTotal:4,reserve:4,isMyTurnMain:true}).show,false,'夠付不標');
  assert.equal(handCostShortPlan106({costTotal:6,reserve:4}).show,false,'非自己時機不標');
  assert.equal(handCostShortPlan106({costTotal:6,reserve:4,isFlashPriority:true}).show,true);
  assert.equal(handCostShortPlan106({costTotal:6,reserve:4,isMyTurnMain:true,spectator:true}).show,false,'觀戰不標');
  assert.equal(handCostShortPlan106(null).show,false);
  ok('手牌缺核標示');
}
{
  const l=attackLethalPlan106({isMyAttackStep:true,oppLife:3,
    attackers:[{symbolCount:2},{symbolCount:1,bravedSymbols:1}]});
  assert.equal(l.totalSymbols,4); assert.equal(l.lethal,true);
  assert.match(l.text,/斬殺線/); assert.match(l.text,/對手剩 3/);
  const n=attackLethalPlan106({isMyAttackStep:true,oppLife:5,attackers:[{symbolCount:1}]});
  assert.equal(n.lethal,false); assert.doesNotMatch(n.text,/斬殺線/);
  assert.equal(attackLethalPlan106({oppLife:3,attackers:[{symbolCount:9}]}).show,false,'非攻擊步驟不顯示');
  assert.equal(attackLethalPlan106({isMyAttackStep:true,oppLife:3,attackers:[]}).show,false);
  assert.equal(attackLethalPlan106(null).show,false);
  ok('攻擊步驟斬殺線');
}
{
  for(const [w,h] of [[390,844],[320,700],[430,932],[1280,720],[844,390]]){
    const a=portraitPolishAudit106({width:w,height:h});
    assert.ok(a.noNewOverlay&&a.previewInButton&&a.shortInBadge&&a.lethalOneLine,`${w}x${h}`);
    if(w>=390) assert.ok(a.centerReadable,`${w} 中央可讀`);
  }
  const play=read('../../client/js/playUI.js');
  assert.ok(play.includes('designatedAttackPreviewPlan106'),'指定攻擊接線');
  assert.ok(play.includes('handCostShortPlan106'),'缺核接線');
  assert.ok(play.includes('attackLethalPlan106'),'斬殺線接線');
  const css=read('../../client/css/style.css');
  assert.match(css,/\.hc-cost-badge--short/);
  assert.match(css,/\.attack-lethal--lethal/);
  ok('直式不擠稽核/接線');
}
{
  assert.match(read('../../client/js/pwa.js'),/v113-improvements111/);
  assert.match(read('../../client/sw.js'),/bs-shell-v113/);
  assert.match(read('../../README.md'),/改進批次 106/);
  ok('版號 v108/README');
}
console.log(`test-improvements106-ui: ${groups} groups passed`);
