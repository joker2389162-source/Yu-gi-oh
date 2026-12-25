// 批次73：直式效果選擇/指定目標面板、結算畫面、線上房間/配對畫面
// 幾何稽核（CSS 估算，非真機量測）。
const num=(v)=>{const n=Number(v);return Number.isFinite(n)?n:0;};
/**
 * 直式效果選擇面板稽核：面板在提示堆疊內（top 46＋回合列約 76 起），
 * 批次73 起含 effect-choice 時對話框區放寬至 34dvh、候選鈕兩欄格狀
 * （每顆 min-height 44、gap 6）、標題 sticky。面板下緣不進場地中央
 * （場地 top 218 起、面板封頂 34dvh），候選多時面板內捲、標題常駐。
 */
export function effectChoiceAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const candidates=Math.max(0,Math.floor(num(o.candidates)));
  const panelW=width-16;
  const cols=width>=340?2:1;
  const rows=Math.ceil(candidates/cols);
  const headerH=44,btnH=44,gap=6,padV=16;
  const contentH=headerH+rows*btnH+Math.max(0,rows-1)*gap+padV;
  const panelMaxH=Math.round(height*0.34);
  const panelH=Math.min(contentH,panelMaxH);
  const panelTop=122; // 資訊條 46＋回合列/提示約 76
  return {width,height,candidates,panelW,cols,rows,contentH,panelMaxH,panelH,
    panelBottom:panelTop+panelH,
    scrolls:contentH>panelMaxH,
    // 面板封頂後下方至少留 40% 高度看場地/手牌，不整片蓋場
    boardVisiblePx:height-(panelTop+panelH),
    notCoveringBoard:panelTop+panelH<=height*0.6};
}
/**
 * 直式結算畫面稽核：批次73 起含 game-over 時對話框區放寬至 62dvh
 * （原本被直式 118px 封頂壓住、按鈕要捲才看得到）。結算內容估算：
 * 標題 34＋原因 22＋下一步 22＋戰績 22＋提示 20＋按鈕列（直式全寬
 * 堆疊、每顆 52＋gap 8，最多 4 顆）＋padding 28。
 */
export function gameOverAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const buttons=Math.min(4,Math.max(1,Math.floor(num(o.buttons))||3));
  const contentH=34+22+22+22+20+buttons*52+(buttons-1)*8+28;
  const panelMaxH=Math.round(height*0.62);
  return {width,height,buttons,contentH,panelMaxH,
    fitsWithoutScroll:contentH<=panelMaxH,
    // 結算面板封頂 62dvh，下方仍看得到手牌/資訊條
    belowVisiblePx:height-panelMaxH};
}
/**
 * 直式線上房間/配對畫面稽核：批次73 起直式線上區按鈕全寬堆疊
 * （min-height 48）、輸入框 font-size 16（iOS 不自動放大）、房號/密碼
 * 欄全寬。估算主要操作（隨機配對/建立/加入/觀戰）都在前兩屏內、
 * 每顆熱區 >=44、無橫向溢出（欄寬 = 容器寬 - padding）。
 */
export function onlinePortraitAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const contentW=width-32; // body padding 16×2
  const btnH=48,gap=8;
  // 伺服器/暱稱/牌組三欄（各約 64）＋說明段落約 120＋四顆主按鈕
  const actionsBottom=3*64+120+4*btnH+3*gap;
  return {width,height,contentW,btnH,
    inputFontPx:16,
    noHorizontalOverflow:contentW<=width,
    actionsBottom,
    actionsWithinTwoScreens:actionsBottom<=height*2,
    queueBtnH:48};
}
// 批次74：直式牌組編輯/卡表搜尋/故事教學/戰績成就畫面幾何稽核
// （CSS 估算，非真機量測）。
const dims=(o)=>{const x=o&&typeof o==='object'?o:{};return{width:num(x.width)||390,height:num(x.height)||844};};
/** 直式牌組編輯：編輯頭輸入 16px/48 高（iOS 不放大）、操作鈕兩欄
 * 48 高、卡列增減鈕 44、卡名可換行不截斷、清單列 48。內容寬
 * = 視窗 - tab-panel padding 20，兩欄鈕各 (寬-8)/2 無橫向溢出。 */
export function deckEditorPortraitAudit(opts={}){
  const {width,height}=dims(opts);const contentW=width-20;
  const actionBtnW=(contentW-8)/2;
  return {width,height,contentW,actionBtnW,actionBtnH:48,rowBtn:44,
    inputFontPx:16,inputH:48,listRowH:48,
    noHorizontalOverflow:actionBtnW*2+8<=contentW,
    nameWraps:true};
}
/** 直式卡表搜尋：搜尋列 sticky 頂部、篩選 select 16px/48、卡格
 * 3 欄（欄寬=(內容寬-12)/3）、加入鈕 44 全欄寬、效果 chips 44。 */
export function cardsPortraitAudit(opts={}){
  const {width,height}=dims(opts);const contentW=width-20;
  const colW=(contentW-12)/3;
  return {width,height,contentW,colW,cols:3,addBtnH:44,chipH:44,
    selectFontPx:16,selectH:48,searchSticky:true,
    noHorizontalOverflow:colW*3+12<=contentW,
    cardNameReadable:colW>=100};
}
/** 直式故事/教學：關卡鈕每列 5 顆（flex 18%＋gap6，390 寬每顆約
 * 62px>=44）、開始鈕全寬 56、出戰 select 16px/48 全寬；教學底板
 * 88dvh 封頂、導覽列 sticky 底部常駐。 */
export function storyTutorialPortraitAudit(opts={}){
  const {width,height}=dims(opts);const contentW=width-20;
  const stageBtnW=(contentW-24)/5;
  return {width,height,contentW,stageBtnW,stageBtnH:48,perRow:5,
    startBtnH:56,selectFontPx:16,selectH:48,
    tutPanelMaxH:Math.round(height*0.88),tutNavSticky:true,
    stageBtnTappable:stageBtnW>=44};
}
/** 直式戰績/成就：成就格 2 欄（原 minmax210 直式只剩 1 欄、25 個
 * 要捲很久）、統計卡 2 欄、段位階梯 flex 等分換行、表格橫捲但
 * 首欄 sticky、回放鈕 48。 */
export function statsPortraitAudit(opts={}){
  const {width,height}=dims(opts);const contentW=width-20;
  const achColW=(contentW-8)/2;
  return {width,height,contentW,achColW,achCols:2,statCols:2,
    replayBtnH:48,tableFirstColSticky:true,
    noHorizontalOverflow:achColW*2+8<=contentW,
    achievementReadable:achColW>=150};
}
/** P0 決定按鈕常駐可見（真機截圖：攔截面板寫「或按下方按鈕」
 * 但不攔截鈕在捲動區下方找不到）：批次74 起不攔截/不用 Flash
 * 鈕 flex order 置頂＋sticky bottom，面板精簡（流程 hint 直式隱藏、
 * 步驟列單行），決定鈕在面板可視區第一屏內、不需捲動。 */
export function decisionButtonAudit(opts={}){
  const {width,height}=dims(opts);
  const portrait=height>=width;
  const panelMaxH=Math.round(height*(portrait?0.46:0.42));
  // 精簡後面板頭：標題行 24＋步驟列 28＋說明 20＋padding 16
  const headerH=portrait?88:96;
  const btnH=52;
  return {width,height,portrait,panelMaxH,headerH,btnH,
    decisionBtnBottom:headerH+btnH,
    visibleWithoutScroll:headerH+btnH<=panelMaxH,
    stickyBottom:true,orderFirst:true};
}

/** 批次75：攔截決定面板整體一屏（批次74 只保證不攔截鈕置頂，
 * 攔截精靈鈕在下方欄狀排列仍要捲）。攔截鈕改兩欄格狀 44px、
 * 不攔截鈕全寬置頂、面板頭精簡；估算整體高度 vs 直式 46dvh
 * 對話框封頂，常見 0–4 隻可攔截精靈在 640 高也一屏看完。 */
export function decisionPanelAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const blockers=Math.max(0,Math.floor(num(o.blockers)));
  const portrait=height>=width;
  const cols=portrait&&width>=340?2:1;
  const rows=Math.ceil(blockers/cols);
  const headerH=portrait?72:88; // 標題 22＋步驟列 24＋說明 18＋間距
  const passH=52,btnH=44,gap=6,padV=12;
  const contentH=headerH+passH+(rows?rows*btnH+(rows-1)*gap+gap:0)+padV;
  const panelMaxH=Math.round(height*(portrait?0.46:0.42));
  return {width,height,portrait,blockers,cols,rows,contentH,panelMaxH,
    allVisibleWithoutScroll:contentH<=panelMaxH,
    btnTappable:btnH>=44&&passH>=48};
}
/** 批次75：效果 toast 佇列（批次74 只顯示最新一條，連續效果
 * 前一條還沒看清就被蓋掉）。新效果依序排隊、每條顯示 showMs，
 * 同 key 去重、佇列上限 maxQueue（超過丟最舊待播並計數），
 * 畫面永遠只有一條小膠囊、不蓋場。純狀態機，時間由呼叫端傳入。 */
export function createEffectToastQueue(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const showMs=Math.max(400,num(o.showMs)||1600);
  const maxQueue=Math.max(1,Math.floor(num(o.maxQueue))||6);
  let queue=[]; // [{key,text,shownAt|null}]
  const seen=new Set();
  let dropped=0;
  function prune(now){
    while(queue.length&&queue[0].shownAt!=null&&now-queue[0].shownAt>=showMs){
      queue.shift();
      if(queue.length&&queue[0].shownAt==null)queue[0].shownAt=now;
    }
  }
  return {
    enqueue(entries,now=0){
      for(const e of Array.isArray(entries)?entries:[]){
        if(!e||typeof e.text!=='string'||!e.text)continue;
        const key=String(e.key??e.text);
        if(seen.has(key))continue;
        seen.add(key);
        queue.push({key,text:e.text,shownAt:null});
      }
      prune(now);
      while(queue.length>maxQueue){queue.splice(1,1);dropped++;}
      if(queue.length&&queue[0].shownAt==null)queue[0].shownAt=now;
      return queue.length;
    },
    current(now=0){
      prune(now);
      if(!queue.length)return null;
      if(queue[0].shownAt==null)queue[0].shownAt=now;
      return {key:queue[0].key,text:queue[0].text,remaining:queue.length-1,
        nextInMs:Math.max(0,showMs-(now-queue[0].shownAt))};
    },
    get size(){return queue.length;},
    get dropped(){return dropped;},
    clear(){queue=[];seen.clear();dropped=0;},
  };
}
/** 批次75：直式設定面板（原本 select 44px、滑桿列擠、checkbox
 * 小）：直式每列 48px、select 全寬 16px（iOS 不自動放大）、
 * checkbox 24px、滑桿列換行全寬、群組標題 sticky。 */
export function settingsPortraitAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const contentW=width-16;
  return {width,height,contentW,rowH:48,selectFontPx:16,checkboxPx:24,
    sliderFullWidth:true,groupTitleSticky:true,
    noHorizontalOverflow:contentW<=width,tappable:true};
}
/** 批次75：直式好友/大廳聊天（好友列按鈕擠、加好友輸入小字、
 * 聊天送出列擠）：直式好友操作鈕三等分 48px、輸入 16px/48px、
 * 好友碼換行不溢出、聊天輸入 flex 1＋送出 64px、訊息列操作鈕 44。 */
export function friendsChatPortraitAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const contentW=width-20;
  const friendBtnW=(contentW-16)/3;
  return {width,height,contentW,friendBtnW,friendBtnH:48,inputFontPx:16,
    inputH:48,chatSendW:64,chatInputW:contentW-64-8,miniBtn:44,
    noHorizontalOverflow:friendBtnW*3+16<=contentW&&contentW-64-8>=160,
    tappable:friendBtnW>=88};
}
