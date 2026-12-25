// 批次72：直式首頁快速入口/詳情底板/攔截點擊/召喚面板不蓋手牌。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import { homeFoldAudit, cardDetailSheetAudit, blockClickAction, FLASH_FIRST_BLOCK_HINT, handSheetAudit } from '../../client/js/batch72Ux.js';
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (f) => readFileSync(join(root, f), 'utf-8');
let n=0; const ok=(name)=>{n++;console.log('ok -',name);};
assert.equal(APP_VERSION,'v106-improvements104');
assert.match(read('client/sw.js'),/bs-shell-v106/);
assert.ok(read('client/sw.js').includes("'./js/batch72Ux.js'"));
ok('版本號 v106-improvements104＋SW v74 預快取 batch72Ux');
{
  for (const h of [640,740,844,932]) {
    const a=homeFoldAudit({height:h});
    assert.ok(a.quickVisible,`h${h} 快速鈕第一屏`);
    assert.ok(a.difficultyVisible,`h${h} 難度列第一屏`);
  }
  assert.ok(homeFoldAudit(null).quickVisible);
  const css=read('client/css/style.css');
  assert.match(css,/批次72：直式首頁快速入口[\s\S]*?\.a11y-controls, \.sound-controls input\[type="range"\] \{ display: none; \}/);
  assert.match(css,/\.home-quick-btn \{ flex: 1 1 100%; min-height: 56px/);
  assert.match(css,/\.home-quick-difficulty select \{ flex: 1; min-height: 48px/);
  ok('直式首頁快速入口與難度第一屏可見（稽核＋CSS）');
}
{
  for (const [w,h] of [[360,640],[390,844],[540,1171]]) {
    const a=cardDetailSheetAudit({width:w,height:h});
    assert.ok(a.notFullscreen,`${w}x${h} 詳情不佔滿`);
    assert.ok(a.artW<=180);
  }
  assert.ok(cardDetailSheetAudit(null).notFullscreen);
  const css=read('client/css/style.css');
  assert.match(css,/\.card-zoom-overlay \{ align-items: flex-end/);
  assert.match(css,/\.card-zoom-panel \{[\s\S]*?max-height: 68dvh/);
  assert.match(css,/\.card-zoom-panel \.bs-card-art \{[\s\S]*?width: min\(46vw, 180px\)/);
  assert.match(css,/\.card-zoom-close \{ position: sticky/);
  ok('直式卡片詳情底板 68dvh 不佔滿全畫面');
}
{
  const base={mine:true,combat:true,exhausted:false};
  assert.equal(blockClickAction({...base,isBlockDecision:true}),'block');
  assert.equal(blockClickAction({...base,isDefender:true,flashPhase:'preBlock'}),'flash-first');
  assert.equal(blockClickAction({...base,exhausted:true,isBlockDecision:true}),'zoom');
  assert.equal(blockClickAction({...base,mine:false,isBlockDecision:true}),'zoom');
  assert.equal(blockClickAction({...base}),'zoom');
  assert.equal(blockClickAction(null),'zoom');
  assert.match(FLASH_FIRST_BLOCK_HINT,/不用 Flash/);
  const ui=read('client/js/playUI.js');
  assert.ok(ui.includes('field-card--can-block-soon'),'攔截前標示接線');
  assert.ok(ui.includes('Flash 後點我攔截'),'攔截前標籤');
  assert.ok(ui.includes("blockAction === 'block'")&&ui.includes('cb.onDeclareBlock(el.dataset.uid)'),'點精靈直接攔截');
  assert.ok(ui.includes('coreFeedback = FLASH_FIRST_BLOCK_HINT'),'Flash 先決定提示');
  const css=read('client/css/style.css');
  assert.match(css,/\.field-card--can-block-soon \{ outline: 2px dashed/);
  ok('強制攔截點精靈直接攔截（Flash 階段先提示不開詳情）');
}
{
  for (const w of [360,390,430,540]) {
    const a=handSheetAudit({width:w});
    assert.ok(a.clearsHand,`w${w} 面板不蓋手牌`);
    assert.ok(a.clearsSelected,`w${w} 面板不蓋選取卡`);
  }
  assert.ok(handSheetAudit(null).clearsSelected);
  const css=read('client/css/style.css');
  assert.match(css,/\.battlefield--portrait \.hand-sheet \{[\s\S]*?bottom: calc\(196px/);
  assert.match(css,/hand-card--selected \{[\s\S]*?translateY\(-18%\)/);
  ok('直式召喚確認面板不蓋手牌（幾何稽核＋CSS）');
}
{
  // 四版面幾何：直式 390/360、橫式與電腦不受直式規則影響（media 限定）
  const css=read('client/css/style.css');
  assert.match(css,/@media \(orientation: portrait\) and \(max-width: 759px\) \{[\s\S]*?\.home-quick/);
  assert.ok(homeFoldAudit({height:844}).difficultyVisible&&homeFoldAudit({height:640}).difficultyVisible);
  assert.ok(cardDetailSheetAudit({width:390,height:844}).boardVisiblePx>=120);
  ok('四版面幾何稽核（直式限定規則、橫式/電腦不變）');
}
console.log(`improvements72-ui: ${n} groups passed`);
