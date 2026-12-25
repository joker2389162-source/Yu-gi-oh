// 批次105 持續打磨：攔截結果預覽/回合晶片短文案/核心下一級/直式不擠。
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { blockOutcomePreviewPlan105, turnChipShortPlan105,
  coreNextLevelPlan105, portraitPolishAudit105 } from '../../client/js/batch73Ux.js';
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
let groups=0; const ok=(n)=>{groups++;console.log('ok',n);};
{
  assert.equal(blockOutcomePreviewPlan105({attackerBp:3000,blockerBp:5000}).outcome,'win');
  assert.match(blockOutcomePreviewPlan105({attackerBp:3000,blockerBp:5000}).text,/贏/);
  assert.equal(blockOutcomePreviewPlan105({attackerBp:5000,blockerBp:5000}).outcome,'draw');
  assert.match(blockOutcomePreviewPlan105({attackerBp:5000,blockerBp:5000}).text,/相殺/);
  assert.equal(blockOutcomePreviewPlan105({attackerBp:8000,blockerBp:3000}).outcome,'lose');
  assert.match(blockOutcomePreviewPlan105({attackerBp:8000,blockerBp:3000}).title,/Flash 效果可能改變/);
  assert.equal(blockOutcomePreviewPlan105({}).show,false,'BP 不明不亂標');
  assert.equal(blockOutcomePreviewPlan105(null).show,false);
  ok('攔截結果預覽');
}
{
  assert.equal(turnChipShortPlan105({turnNumber:4,stepLabel:'出牌階段',isMine:true}).text,'T4・出牌・你');
  assert.equal(turnChipShortPlan105({turnNumber:12,stepLabel:'攻擊步驟',isMine:false}).text,'T12・攻擊・對手');
  assert.equal(turnChipShortPlan105({opening:true,openingLabel:'開局選擇'}).text,'開局選擇');
  assert.ok(turnChipShortPlan105({turnNumber:99,stepLabel:'主要步驟',spectator:true,activeName:'小明'}).noTruncate);
  const play=read('../../client/js/playUI.js');
  assert.ok(play.includes('turnChipShortPlan105'),'晶片接線');
  assert.ok(play.includes('第 ${state.turnNumber} 回合（雙方合計）'),'完整文案留 title');
  ok('回合晶片短文案不截斷');
}
{
  const levels=[{lv:1,cores:1,bp:3000},{lv:2,cores:3,bp:5000},{lv:3,cores:5,bp:8000}];
  const n=coreNextLevelPlan105({cores:1,bpLevels:levels});
  assert.equal(n.need,2); assert.match(n.text,/再◆2→Lv2 BP5000/);
  assert.equal(coreNextLevelPlan105({cores:5,bpLevels:levels}).isMax,true);
  assert.equal(coreNextLevelPlan105({cores:9,bpLevels:levels}).text,'已最高 Lv');
  assert.equal(coreNextLevelPlan105({cores:1,bpLevels:[]}).show,false);
  assert.equal(coreNextLevelPlan105(null).show,false);
  ok('核心下一級提示');
}
{
  for(const [w,h] of [[390,844],[320,700],[430,932],[1280,720],[844,390]]){
    const a=portraitPolishAudit105({width:w,height:h});
    assert.ok(a.chipNoTruncate&&a.noNewOverlay&&a.outcomeInButton,`${w}x${h}`);
    if(w>=390) assert.ok(a.centerReadable,`${w} 中央可讀`);
  }
  const play=read('../../client/js/playUI.js');
  assert.ok(play.includes('blockOutcomePreviewPlan105'),'攔截鈕接線');
  assert.ok(play.includes('coreNextLevelPlan105'),'核心控制接線');
  const css=read('../../client/css/style.css');
  assert.match(css,/\.block-outcome--win/);
  assert.match(css,/\.fc-core-next/);
  ok('直式不擠稽核/接線');
}
{
  assert.match(read('../../client/js/pwa.js'),/v110-improvements108/);
  assert.match(read('../../client/sw.js'),/bs-shell-v110/);
  assert.match(read('../../README.md'),/改進批次 105/);
  ok('版號 v107/README');
}
console.log(`test-improvements105-ui: ${groups} groups passed`);
