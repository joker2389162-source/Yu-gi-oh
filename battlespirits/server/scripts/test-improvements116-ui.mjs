// 批次116 P0（使用者真機「真界放沒有設定進去」）：中文效果文用全形
// 「［Lv2］《真界放》」、継召譯「《繼召》」，偵測 regex 只認半形日文
// 格式時，文案只剩中文的卡（text 被中文覆寫/只有 textZh）魂核心不跳
// Lv2、徽章不顯示。修：引擎/UI 同時看 text+textZh、半形/全形括號。
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import { coreMovePreview } from '../../client/js/boardUx.js';
import { fieldBadgeText } from '../../client/js/batch52Ux.js';
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
const load=(f)=>JSON.parse(read(`../../shared/data/${f}`));
let groups=0; const ok=(n)=>{groups++;console.log('ok',n);};

// 中文文案卡：text 已是中文全形、或只有 textZh（重現根因）
const zhCard={id:'ZH-SHIN',type:'spirit',bp:2000,
  text:'［Lv2］《真界放》『攻擊時』抽1張牌。',
  textZh:'［Lv2］《真界放》『攻擊時』抽1張牌。',
  bpLevels:[{lv:1,bp:2000,cores:1},{lv:2,bp:4000,cores:3}]};
const zhOnly={...zhCard,id:'ZH-ONLY',text:'',textZh:'［Lv2］《真界放》『攻擊時』抽1張牌。'};
const jpCard={...zhCard,id:'JP-SHIN',text:'[Lv2]《真界放》『アタック時』1枚ドローする。',textZh:''};
const spaced={...zhCard,id:'SP-SHIN',text:'［Lv2］ 《真界放》『攻擊時』',textZh:''};
const plain={...zhCard,id:'PLAIN',text:'［Lv2］『攻擊時』抽1張牌。真界放狀態時。',textZh:''};
{
  const db=createCardDatabase({cardsData:{cards:[zhCard,zhOnly,jpCard,spaced,plain,
    ...load('cards.json').cards.slice(0,50)]},
    setsData:load('sets.json'),banlistData:load('banlist.json'),symbolsData:load('symbols.json')});
  const starters=load('starters.json').starters;
  const [a,b]=starters.filter((s)=>s.group==='standard').slice(0,2);
  const g=new Game([a,b],db,{seed:116,humanPlayers:[0,1]});
  for(const card of [zhCard,zhOnly,jpCard,spaced]){
    assert.ok(g.hasShinKaihou(card),`${card.id} 偵測真界放`);
    const inst={uid:`t116-${card.id}`,cardId:card.id,cores:[1],soulCore:true,
      exhausted:false,kourinStack:[card.id]};
    g.players[0].field.push(inst);
    assert.equal(g.levelOf(inst),2,`${card.id} 魂核心 Lv2`);
    assert.equal(g.effectiveBp(inst),4000,`${card.id} Lv2 BP`);
    assert.equal(g.isShinKaihouState(inst),true,`${card.id} 真界放狀態`);
    g.players[0].field.pop();
  }
  assert.ok(!g.hasShinKaihou(plain),'僅提及真界放狀態不誤判');
  // 継召中文譯名《繼召》同類問題
  assert.ok(g._hasKeisho({text:'《繼召》可除外棄牌區EX符號。'}),'中文《繼召》');
  assert.ok(g._hasKeisho({text:'',textZh:'《繼召》可除外。'}),'textZh《繼召》');
  assert.ok(g._hasKeisho({text:'《継召》トラッシュのEXシンボル'}),'日文《継召》');
  ok('引擎真界放/継召中文全形偵測');
}
{
  // UI：核心移動預覽與徽章（無引擎快照 lv 時的退回路徑）
  for(const card of [zhCard,zhOnly,jpCard]){
    const p=coreMovePreview(card,1,0,{soulCore:true});
    assert.equal(p.level,2,`${card.id} 預覽 Lv2`); assert.equal(p.bp,4000);
    const badge=fieldBadgeText(card,{cores:[1],soulCore:true,bp:4000});
    assert.equal(badge.lvText,'Lv2',`${card.id} 徽章 Lv2`);
  }
  const play=read('../../client/js/playUI.js');
  assert.ok(play.includes('[\\[［]Lv2[\\]］]'),'playUI 真界放徽章全形相容');
  ok('UI 預覽/徽章真界放');
}
{
  // 全卡池稽核：具真界放條款的卡引擎全數偵測（216 張）
  const all=[...load('cards.json').cards,...load('cards-supplement.json').cards];
  const shin=all.filter((c)=>/[\[［]Lv2[\]］]\s*《真界放》/.test(`${c.text||''} ${c.textZh||''}`));
  assert.ok(shin.length>=216,`真界放卡數 ${shin.length}`);
  const db=createCardDatabase({cardsData:{cards:all},setsData:load('sets.json'),
    banlistData:load('banlist.json'),symbolsData:load('symbols.json')});
  const starters=load('starters.json').starters;
  const [a,b]=starters.filter((s)=>s.group==='standard').slice(0,2);
  const g=new Game([a,b],db,{seed:1,humanPlayers:[0,1]});
  assert.ok(shin.every((c)=>g.hasShinKaihou(c)),'全卡池真界放全偵測');
  // 中文覆寫檔：115+99 張全形文案亦須偵測（只給中文時）
  const ov={...load('text-zh-overrides.json').overrides,...load('text-zh-supplement.json').overrides};
  const zhShin=Object.values(ov).filter((t)=>t.includes('［Lv2］《真界放》'));
  assert.ok(zhShin.length>=115,`中文全形真界放文案 ${zhShin.length}`);
  assert.ok(zhShin.every((t)=>g.hasShinKaihou({text:t})),'中文文案全偵測');
  ok('全卡池真界放稽核');
}
{
  assert.match(read('../../client/js/pwa.js'),/v123-improvements121/);
  assert.match(read('../../client/sw.js'),/bs-shell-v123/);
  ok('版號 v118');
}
console.log(`test-improvements116-ui ${groups} groups passed`);
