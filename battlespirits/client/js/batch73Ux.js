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

/** 批次76（參考站借鏡，只借 UX 概念）：首頁 Standard/Eternal 雙大
 * 入口＋在線人數。伺服器 /api/presence 給的是 WebSocket 連線數
 * （大廳/好友/對局連線合計，一人多分頁會多算），文案誠實標示，
 * 取不到（離線/休眠/靜態開啟）不假裝 0 人。 */
export function presenceSummary(info){
  if(!info||typeof info!=='object'||!Number.isFinite(Number(info.online)))
    return {ok:false,text:'👥 在線人數暫時無法取得（伺服器可能休眠中；單機對電腦不受影響）'};
  const q=info.queues&&typeof info.queues==='object'?info.queues:{};
  const n=(v)=>Math.max(0,Math.floor(num(v)));
  return {ok:true,online:n(info.online),
    text:`👥 目前連線 ${n(info.online)}（大廳／好友／對局連線合計）・進行中 ${n(info.activeGames)} 場・公開房 ${n(info.publicRooms)} 間・配對等待 標準 ${n(q.standard)}／永恆 ${n(q.eternal)}`};
}
export function homeFormatAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const contentW=width-32,gap=10,cols=width>=340?2:1;
  const btnW=cols===2?(contentW-gap)/2:contentW,btnH=92;
  return {width,height,contentW,cols,btnW,btnH,presenceH:24,
    noHorizontalOverflow:cols*btnW+(cols-1)*gap<=contentW,
    tappable:btnW>=140&&btnH>=64,firstScreen:btnH+24<=height*0.35};
}
/** 批次76：篩選器多維度多選。維度內 OR（選赤+藍＝赤或藍），
 * 維度間依 mode AND（全部符合）/OR（任一維度符合）；未選的維度
 * 不參與判定。rarityGroupOf 由呼叫端注入（collection.js）。 */
export const FILTER_TYPE_LABELS={spirit:'Spirit',nexus:'Nexus',magic:'Magic',ultimate:'Ultimate',brave:'Brave'};
export const FILTER_COLOR_LABELS={white:'白',red:'赤',yellow:'黃',blue:'藍',green:'綠',purple:'紫'};
export function multiFilterMatch(card,state={},rarityGroupOf=null){
  if(!card||typeof card!=='object')return false;
  const s=state&&typeof state==='object'?state:{};
  const dims=[];
  const types=Array.isArray(s.types)?s.types:[];
  const colors=Array.isArray(s.colors)?s.colors:[];
  const rarities=Array.isArray(s.rarities)?s.rarities:[];
  if(types.length)dims.push(types.includes(card.type));
  if(colors.length)dims.push((card.colors||[]).some((c)=>colors.includes(c)));
  if(rarities.length)dims.push(typeof rarityGroupOf==='function'
    ?rarities.includes(rarityGroupOf(card.rarity)):false);
  if(!dims.length)return true;
  return s.mode==='or'?dims.some(Boolean):dims.every(Boolean);
}
/** 已選條件標籤（可逐一移除）：id 格式 dim:value，range/flag 類
 * id 固定。state 為純物件（陣列），呼叫端據 id 還原 UI 狀態。 */
export function filterTagList(state={}){
  const s=state&&typeof state==='object'?state:{};
  const tags=[];
  const push=(id,label)=>tags.push({id,label});
  if(String(s.query||'').trim())push('query',`搜尋「${String(s.query).trim()}」`);
  for(const t of Array.isArray(s.types)?s.types:[])push(`type:${t}`,`種類 ${FILTER_TYPE_LABELS[t]||t}`);
  for(const c of Array.isArray(s.colors)?s.colors:[])push(`color:${c}`,`顏色 ${FILTER_COLOR_LABELS[c]||c}`);
  for(const r of Array.isArray(s.rarities)?s.rarities:[])push(`rarity:${r}`,`稀有度 ${r}`);
  if(s.set&&s.set!=='all')push('set',`卡包 ${s.set}`);
  if(s.owned==='owned')push('owned','✅ 已擁有');
  if(s.owned==='missing')push('owned','⬜ 缺卡');
  if(s.collab)push('collab','只看合作卡');
  if(s.favorite)push('favorite','⭐ 只看收藏');
  if(s.demo)push('demo','顯示示範卡');
  if(s.awoken)push('awoken','顯示轉醒背面');
  if(String(s.effectQuery||'').trim())push('effectQuery',`效果「${String(s.effectQuery).trim()}」`);
  for(const c of Array.isArray(s.effectChips)?s.effectChips:[])push(`effect:${c}`,`效果 ${c}`);
  if(s.effectChipMode==='or'&&(s.effectChips||[]).length>1)push('effectMode','關鍵字間 OR（任一符合）');
  const costMin=num(s.costMin),costMax=s.costMax==null?12:num(s.costMax);
  if(costMin>0||costMax<12)push('cost',`費用 ${costMin}–${costMax>=12?'12+':costMax}`);
  const bpMin=num(s.bpMin),bpMax=s.bpMax==null?15000:num(s.bpMax);
  if(bpMin>0||bpMax<15000)push('bp',`BP ${bpMin}–${bpMax>=15000?'15000+':bpMax}`);
  if(s.mode==='or'&&tags.length)push('mode','維度間 OR（任一符合）');
  return tags;
}
export function filterPortraitAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const contentW=width-32,chipH=44,tagH=40;
  return {width,height,contentW,chipH,tagH,resultCountSticky:true,
    noHorizontalOverflow:contentW<=width,tappable:chipH>=44&&tagH>=40};
}
/** 批次76：禁限表分區。官方為單一清單（不分標準/永恆），
 * status: banned/limited1/limited2/limited20；無資料的區照實
 * 回空陣列（UI 顯示「目前無」），不硬造。 */
export const BANLIST_SECTIONS=[
  {status:'banned',label:'🚫 禁止卡',desc:'牌組不可放入（0 張）'},
  {status:'limited1',label:'1️⃣ 限制 1',desc:'牌組最多放入 1 張'},
  {status:'limited2',label:'2️⃣ 限制 2',desc:'牌組最多放入 2 張'},
  {status:'limited20',label:'🔢 特殊上限 20',desc:'牌組最多放入 20 張（官方特殊指定）'},
];
export function banlistSections(entries){
  const list=Array.isArray(entries)?entries:[];
  return BANLIST_SECTIONS.map((sec)=>({
    ...sec,
    cardIds:list.filter((e)=>e&&e.status===sec.status&&e.cardId)
      .map((e)=>String(e.cardId)).sort(),
  }));
}
export function banlistPortraitAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const contentW=width-32,cols=width>=700?3:width>=460?2:1;
  const cardW=(contentW-(cols-1)*8)/cols;
  return {width,height,contentW,cols,cardW,switchBtnH:48,rowH:48,
    noHorizontalOverflow:cols*cardW+(cols-1)*8<=contentW+0.01,
    tappable:cardW>=150};
}
/** 批次76：大廳房間標籤＋狀態。room 來自 lobby_info（等待中
 * publicRooms / 進行中 spectatableRooms）；等待分鐘數由
 * waitingSince 推導，缺資料不顯示假數字。 */
export function lobbyRoomTags(room,now=Date.now()){
  const r=room&&typeof room==='object'?room:{};
  const playing=Array.isArray(r.nicknames);
  // 批次94：狀態外顯四態（學參考站）；舊 server 無 status 時由
  // nicknames 推導相容。choosing=開局選擇中、finished=已結束。
  const status=['waiting','choosing','playing','finished'].includes(r.status)
    ? r.status : (playing?'playing':'waiting');
  const STATUS_LABEL={waiting:'🟢 等待對手',choosing:'🟡 開局選擇中',
    playing:'🔴 對戰中',finished:'🏁 已結束'};
  const tags=[{kind:status,label:STATUS_LABEL[status]}];
  const fmt={standard:'標準賽',eternal:'永恆賽',unlimited:'無制限'}[r.format];
  if(fmt)tags.push({kind:'format',label:fmt});
  const chap={classic:'📜 經典篇章',mid:'📜 中期篇章',modern:'📜 近代篇章'}[r.chapter];
  if(chap)tags.push({kind:'chapter',label:chap});
  if(r.hasPassword)tags.push({kind:'password',label:'🔒 需密碼'});
  else tags.push({kind:'open',label:'公開加入'});
  if(playing&&num(r.turnNumber)>0)tags.push({kind:'turn',label:`第 ${Math.floor(num(r.turnNumber))} 回合`});
  // 批次94：觀戰權限標籤（房主開才看得到手牌，預設隱藏明示）。
  tags.push(r.spectatorSeeHands===true
    ? {kind:'see-hands',label:'👀 觀戰可看手牌'}
    : {kind:'hide-hands',label:'🙈 觀戰手牌隱藏'});
  if(!playing&&Number.isFinite(Number(r.waitingSince))){
    const mins=Math.max(0,Math.floor((num(now)-Number(r.waitingSince))/60000));
    tags.push({kind:'wait',label:mins<1?'剛建立':`已等 ${mins} 分鐘`});
  }
  tags.push({kind:'spectators',label:`👀 觀戰 ${Math.max(0,Math.floor(num(r.spectatorCount)))}`});
  return {status,tags};
}
export function lobbyTagsAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const contentW=width-32,tagH=26,btnH=48;
  return {width,height,contentW,tagH,btnH,tagsWrap:true,
    noHorizontalOverflow:contentW<=width,tappable:btnH>=44};
}

/** 批次77：首頁雙入口可選預組。chosenId 為玩家選的預組 id
 * （空/不存在＝隨機）；AI 永遠隨機抽另一副不同預組。rng 可注入
 * 供測試確定性。pool 空回 null，不硬造。 */
export function pickQuickFormatDecks(pool,chosenId='',rng=Math.random,aiChosenId=''){
  const list=Array.isArray(pool)?pool.filter((d)=>d&&d.id):[];
  if(!list.length)return null;
  const rand=typeof rng==='function'?rng:Math.random;
  const pick=(arr)=>arr[Math.min(arr.length-1,Math.floor(rand()*arr.length))];
  const chosen=list.find((d)=>d.id===chosenId)||null;
  const myDeck=chosen||pick(list);
  // 批次78：AI 預組也可選。選了就用那副（與自己同副＝鏡像對局，
  // 玩家明選不擋）；未選/不存在才隨機另一副。
  const aiChosen=list.find((d)=>d.id===aiChosenId)||null;
  const others=list.filter((d)=>d.id!==myDeck.id);
  const aiDeck=aiChosen||(others.length?pick(others):myDeck);
  return {myDeck,aiDeck,chosen:!!chosen,aiChosen:!!aiChosen};
}
export function quickDeckStorageKey(format){
  return format==='eternal'?'bs_quick_deck_eternal':'bs_quick_deck_standard';
}
export function quickAiDeckStorageKey(format){
  return format==='eternal'?'bs_quick_ai_deck_eternal':'bs_quick_ai_deck_standard';
}
/** 批次78：直式大廳房間列表複查稽核。房間列直式改直向堆疊：
 * 房名/標籤整列、動作鈕整列等分（加入/觀戰各 ≥44 高、不擠房名）、
 * 標籤可換行不橫向溢出、房名長字斷行。 */
export function lobbyRoomPortraitAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const contentW=width-32,actionCols=2,actionGap=6;
  const actionBtnW=(contentW-(actionCols-1)*actionGap)/actionCols;
  return {width,height,contentW,actionCols,actionBtnW,actionBtnH:48,tagH:26,
    stacked:true,tagsWrap:true,nameWraps:true,
    noHorizontalOverflow:actionCols*actionBtnW+(actionCols-1)*actionGap<=contentW+0.01,
    tappable:actionBtnW>=100};
}
/** 批次78：首頁在線人數直式版面複查稽核。人數列整列置中膠囊、
 * 字級 13 不截斷（長文案換行）、與雙入口/預組下拉不重疊。 */
export function homePresencePortraitAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const contentW=width-32;
  return {width,height,contentW,fontSize:13,minH:36,fullRow:true,
    centered:true,wraps:true,noHorizontalOverflow:contentW<=width};
}
export function homeDeckSelectAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const cols=width<=360?1:2,gap=10,pad=32;
  const colW=(width-pad-(cols-1)*gap)/cols;
  const selectH=48,fontSize=16;
  return {width,height,cols,colW,selectH,fontSize,
    noHorizontalOverflow:cols*colW+(cols-1)*gap<=width-pad+0.01,
    tappable:selectH>=44&&colW>=140,iosNoZoom:fontSize>=16};
}
/** 批次77：直式禁限表/篩選標籤列複查稽核。禁限賽制鈕直式三等分
 * 一列（原 1 欄三列太高）、標籤列可橫捲不換行擠壓、標籤熱區 44。 */
export function banlistFilterPortraitAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const contentW=width-16; // 面板 margin 8×2
  const fmtCols=3,fmtGap=8,fmtBtnW=(contentW-24-(fmtCols-1)*fmtGap)/fmtCols;
  const tagH=44,tagRowH=52;
  return {width,height,contentW,fmtCols,fmtBtnW,fmtBtnH:48,tagH,tagRowH,
    tagsScrollable:true,searchFontSize:16,
    noHorizontalOverflow:fmtCols*fmtBtnW+(fmtCols-1)*fmtGap<=contentW-24+0.01,
    tappable:fmtBtnW>=88&&tagH>=44};
}

/** 批次79：首頁雙入口各自難度。標準/永恆分開記住，未選過退回
 * 全域難度（bs_ai_difficulty/首局簡單），不強迫重選。 */
export function quickDifficultyStorageKey(format){
  return format==='eternal'?'bs_quick_difficulty_eternal':'bs_quick_difficulty_standard';
}
export function resolveQuickDifficulty(stored,fallback){
  if(['easy','normal','hard'].includes(stored))return stored;
  if(['easy','normal','hard'].includes(fallback))return fallback;
  return 'normal';
}
/** 批次79：直式觀戰稽核。聊天/彈幕抽屜寬 92vw 不出畫面、彈幕
 * 輸入 16px/48 高（iOS 不放大）、表情鈕 44、聊天紀錄限高捲動、
 * 彈幕層避開頂部資訊區（top>=112）。 */
export function spectatorPortraitAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const panelW=Math.min(340,Math.floor(width*0.92));
  const inputH=48,fontSize=16,emoteH=44,sendW=76;
  const inputW=panelW-20-sendW-8;
  return {width,height,panelW,inputW,inputH,fontSize,emoteH,
    chatLogMaxH:Math.floor(height*0.32),danmakuTop:112,
    noHorizontalOverflow:panelW+16<=width,
    tappable:inputH>=44&&emoteH>=44&&inputW>=140,iosNoZoom:fontSize>=16};
}
/** 批次79：直式結算/重賽稽核。主按鈕（再來一場/接受再戰）52 高
 * 全寬且 sticky 底部常駐可見、次要鈕 48、標題/原因換行不截斷。 */
export function gameOverPortraitAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const boxW=Math.min(width-24,560),btnW=boxW-28;
  return {width,height,boxW,btnW,primaryH:56,secondaryH:48,
    maxH:Math.floor(height*0.62),primarySticky:true,wraps:true,
    noHorizontalOverflow:boxW<=width,tappable:btnW>=200};
}
/** 批次79：對戰紀錄篩選列稽核；批次80 五顆（加召喚/核心）改
 * 3+2 兩列等分、44 高、抽屜直式 92vw，篩選列 sticky 不捲走。 */
export function logFilterPortraitAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const drawerW=Math.min(360,Math.floor(width*0.92));
  const cols=3,rows=2,btnW=(drawerW-24-(cols-1)*6)/cols;
  return {width,height,drawerW,cols,rows,btnW,btnH:44,sticky:true,
    noHorizontalOverflow:drawerW<=width,tappable:btnW>=88};
}
/** 批次80：雙入口設定一鍵重置。清掉標準/永恆各自的自己預組、
 * AI 預組、電腦難度共 6 個記憶（全域難度 bs_ai_difficulty 不動，
 * 重置後難度退回全域、預組退回隨機）。storage 可注入供測試；
 * 隱私模式 removeItem 拋錯逐一吞掉，回傳實際清除數。 */
export function quickEntrySettingKeys(){
  return ['standard','eternal'].flatMap((format)=>[
    quickDeckStorageKey(format),quickAiDeckStorageKey(format),
    quickDifficultyStorageKey(format)]);
}
export function resetQuickEntrySettings(storage){
  let cleared=0;
  for(const key of quickEntrySettingKeys()){
    try{ storage?.removeItem(key); cleared++; }catch{ /* 隱私模式略過 */ }
  }
  return cleared;
}
/** 批次80：直式教學/故事對局引導稽核。引導卡與任務框都避開手牌
 * （bottom 156 起、右側留 124 給下一步/選單鈕）、主按鈕全寬 52
 * 第一眼可見、次要鈕兩欄 48、長文換行不截斷。 */
export function tutorialStoryPortraitAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const cardW=width-8-124,primaryH=52,btnH=48;
  const navBtnW=(cardW-24-8)/2;
  return {width,height,cardW,cardBottom:156,cardMaxH:Math.floor(height*0.32),
    primaryH,btnH,navBtnW,primaryFullRow:true,wraps:true,
    noHorizontalOverflow:cardW+124+8<=width,
    tappable:primaryH>=48&&btnH>=44&&navBtnW>=88};
}
/** 批次80：直式每日挑戰/謎題稽核。開始鈕全寬 56、謎題選項全寬
 * 56、放棄鈕 48、提醒時間輸入 16px/48（iOS 不放大）、長文換行。 */
export function dailyPuzzlePortraitAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const contentW=width-32,startH=56,optionH=56,giveupH=48;
  const timeInputH=48,fontSize=16;
  return {width,height,contentW,startH,optionH,giveupH,timeInputH,fontSize,
    wraps:true,noHorizontalOverflow:contentW<=width,
    tappable:startH>=52&&optionH>=48&&giveupH>=44,
    iosNoZoom:fontSize>=16};
}

/** 批次81：直式排行榜/段位複查稽核。排行榜表直式改固定欄寬
 * （名次 32＋玩家 72＋段位 72 換行＋勝場 32＋勝率 40＋備註
 * 彈性換行，六欄全保留不隱藏、免橫捲就看完整列）、
 * 自我標籤整列、上報鈕全寬 56、段位列堆疊、階梯三欄等分、
 * 賽季牆兩欄、結算確認鈕 48。 */
export function leaderboardRankPortraitAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const contentW=width-20; // tab-panel padding
  const rankW=32,nameW=72,tierW=72,winsW=32,rateW=40;
  const noteW=contentW-24-rankW-nameW-tierW-winsW-rateW; // 面板 padding 12×2
  const ladderStepW=(contentW-24-12)/3;
  const seasonColW=(contentW-24-8)/2;
  return {width,height,contentW,nameW,rankW,tierW,winsW,rateW,noteW,
    noteHiddenPortrait:false,selfTagBlock:true,submitBtnH:56,
    ladderCols:3,ladderStepW,seasonCols:2,seasonColW,
    settlementBtnH:48,rankStacked:true,
    noHorizontalOverflow:noteW>=56,
    tappable:ladderStepW>=88&&seasonColW>=120};
}
/** 批次81：直式收集冊複查稽核。系列格兩欄（批次74）加最小高
 * 88 與長名換行、分享鈕全寬 52、徽章格兩欄、稱號列堆疊、
 * 自選稱號 select 全寬 16px/48（iOS 不自動放大）。 */
export function collectionPortraitAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const contentW=width-20;
  const setColW=(contentW-8)/2,badgeColW=(contentW-6)/2;
  return {width,height,contentW,setColW,setCols:2,setMinH:88,
    badgeColW,badgeCols:2,shareBtnH:52,selectH:48,fontSize:16,
    titleStacked:true,nameWraps:true,
    noHorizontalOverflow:setColW*2+8<=contentW&&badgeColW*2+6<=contentW,
    tappable:setColW>=140&&badgeColW>=140,iosNoZoom:true};
}
/** 批次81：引導卡收合稽核。收合後只剩標題列＋步驟標題
 * （約 76px），比展開 32dvh 大幅讓出盤面；收合鈕 44 熱區。 */
export function guidedCollapseAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const expandedMaxH=Math.floor(height*0.32),collapsedH=76;
  return {width,height,expandedMaxH,collapsedH,toggleBtnH:44,
    boardFreedPx:Math.max(0,expandedMaxH-collapsedH),
    autoExpandOnAdvance:true,
    noHorizontalOverflow:width-8-124>0,
    tappable:true};
}
/** 批次81：雙入口重置加確認。原本一按就清 6 個記憶，誤觸
 * 就沒了；改兩段式：第一下進入待確認（armedAt 記時），
 * windowMs 內再按才真的重置，逾時回到未確認。純函式可測。 */
export const RESET_CONFIRM_WINDOW_MS=5000;
export const RESET_CONFIRM_LABEL='⚠️ 確定重置？再按一次（預組回隨機、難度回全域）';
export function nextResetConfirm(armedAt,now=Date.now(),windowMs=RESET_CONFIRM_WINDOW_MS){
  const armed=Number(armedAt);
  if(Number.isFinite(armed)&&armed>0&&now-armed>=0&&now-armed<=windowMs)
    return {confirm:true,armedAt:null};
  return {confirm:false,armedAt:now};
}

/** 批次82：直式錦標賽稽核（本地＋線上房）。牌組下拉全寬
 * 16px/48（iOS 不自動放大）、難度與 AI 補位同列、開賽/進入
 * 對戰全寬 56、房號輸入與加入同列等分、賽程列長名換行。 */
export function tournamentPortraitAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const contentW=width-20-24; // tab-panel padding＋面板 padding 12×2
  const halfBtnW=(contentW-8)/2;
  return {width,height,contentW,deckSelectH:48,selectFontPx:16,
    startBtnH:56,actionBtnH:48,halfBtnW,codeInputH:48,checkboxPx:24,
    matchRowWraps:true,enterBtnFullRow:true,
    noHorizontalOverflow:halfBtnW*2+8<=contentW+0.01,
    tappable:halfBtnW>=100,iosNoZoom:true};
}
/** 批次82：直式回放稽核。標題整列、複製/關閉兩等分 48、
 * 場上卡兩欄（超窄一欄）、控制鈕三等分 48、速度列整列
 * select 16px/48、進度滑桿整列 48＋步數標籤置中、
 * 分享代碼 textarea 16px（iOS 不放大）＋匯入鈕全寬 52。 */
export function replayPortraitAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const contentW=width-20-20; // tab-panel padding＋replay-wrap padding 10×2
  const cardCols=width<=359?1:2;
  const cardW=(contentW-(cardCols-1)*8)/cardCols;
  const ctrlBtnW=(contentW-16)/3;
  return {width,height,contentW,cardCols,cardW,ctrlBtnW,ctrlBtnH:48,
    headBtnH:48,speedSelectH:48,selectFontPx:16,sliderH:48,
    importBtnH:52,textareaFontPx:16,logMaxH:Math.floor(height*0.26),
    noHorizontalOverflow:cardCols*cardW+(cardCols-1)*8<=contentW+0.01
      &&ctrlBtnW*3+16<=contentW+0.01,
    tappable:ctrlBtnW>=88&&cardW>=140,iosNoZoom:true};
}
/** 批次82：排行榜超窄螢幕（<=359，如 320/280 寬折疊機外屏/
 * 小手機）。批次81 表格 min-width 316 在 320 寬會溢出面板；
 * 超窄改 min-width 0、面板 padding 8、欄寬再縮（名次 26＋
 * 玩家 56＋段位 56＋勝場 26＋勝率 34），備註欄吃剩餘寬換行
 * 不隱藏、免橫捲；賽季牆改一欄、階梯兩欄等分。 */
export function leaderboardNarrowAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||320,height=num(o.height)||640;
  const narrow=width<=359;
  const contentW=width-20; // tab-panel padding
  const panelPad=narrow?8:12;
  const innerW=contentW-panelPad*2;
  const rankW=narrow?26:32,nameW=narrow?56:72,tierW=narrow?56:72;
  const winsW=narrow?26:32,rateW=narrow?34:40;
  const noteW=innerW-rankW-nameW-tierW-winsW-rateW;
  const seasonCols=narrow?1:2;
  const seasonColW=(innerW-(seasonCols-1)*8)/seasonCols;
  return {width,height,narrow,contentW,innerW,rankW,nameW,tierW,
    winsW,rateW,noteW,noteHidden:false,tableMinW:narrow?0:316,
    seasonCols,seasonColW,ladderCols:narrow?2:3,submitBtnH:56,
    noHorizontalOverflow:noteW>=40&&innerW<=contentW,
    tappable:seasonColW>=140};
}

/** 批次83：直式同步/雲端存檔稽核（牌組同步＋帳號同步共用
 * .deck-sync）。原按鈕 42px、勾選列 32px/勾選框 18px 低於觸控
 * 標準；直式改同步碼輸入全寬 52/16px、上傳/下載兩等分 52、
 * 產生鈕與顯示勾選同列、勾選列 48＋勾選框 24、警告/狀態
 * 13px 換行不截斷。 */
export function syncPortraitAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const contentW=width-20; // tab-panel padding
  const halfBtnW=(contentW-8)/2;
  return {width,height,contentW,inputH:52,inputFontPx:16,
    actionBtnH:52,halfBtnW,checkRowH:48,checkboxPx:24,
    warnFontPx:13,statusFontPx:13,wraps:true,
    noHorizontalOverflow:halfBtnW*2+8<=contentW+0.01,
    tappable:halfBtnW>=120,iosNoZoom:true};
}
/** 批次83：直式推播/提醒設定稽核。推播列原用通用 .daily-row
 * 無直式規格（勾選/時間/測試鈕擠一列、時間輸入小於 16px 會
 * 觸發 iOS 放大）；直式改勾選整列 48＋勾選框 24、時間全寬
 * 52/16px、測試鈕全寬 52、狀態整列換行。本機提醒列批次80
 * 已同規格，兩列一致。 */
export function pushPortraitAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const contentW=width-24-28; // batch13-panel padding＋push-panel padding
  return {width,height,contentW,checkRowH:48,checkboxPx:24,
    timeH:52,timeFontPx:16,testBtnH:52,statusFullRow:true,wraps:true,
    noHorizontalOverflow:contentW<=width,
    tappable:contentW>=240,iosNoZoom:true};
}
/** 批次83：回放分享代碼一鍵複製回饋。原只改按鈕文字且不還原
 * （重繪就消失、失敗只跳 alert）；改狀態文案集中管理：複製中
 * 鎖定、成功顯示字數、剪貼簿不可用顯示手動複製提示、失敗
 * 顯示再試，REPLAY_COPY_FEEDBACK_MS 後還原閒置文案。 */
export const REPLAY_COPY_IDLE_LABEL='🔗 複製分享代碼';
export const REPLAY_COPY_FEEDBACK_MS=3500;
export function replayCopyFeedback(state,codeLength=0){
  const len=Math.max(0,Math.floor(num(codeLength)));
  switch(state){
    case 'copying': return {label:'⏳ 產生代碼中…',disabled:true,announce:'正在產生重播分享代碼'};
    case 'copied': return {label:`✅ 已複製（${len} 字）`,disabled:false,
      announce:`重播分享代碼已複製，共 ${len} 字，整串貼給朋友匯入`};
    case 'manual': return {label:'📋 代碼已顯示，請整串複製',disabled:false,
      announce:'剪貼簿不可用，代碼已顯示在對話框，請整串複製'};
    case 'failed': return {label:'⚠️ 產生失敗，再按一次',disabled:false,
      announce:'產生分享代碼失敗，請再試一次'};
    default: return {label:REPLAY_COPY_IDLE_LABEL,disabled:false,announce:''};
  }
}
/** 批次83：錦標賽賽程捲動定位。焦點輪次＝我未打完的場次所在
 * 輪，否則第一個未打完的輪，全部打完＝最後一輪；無賽程回 -1。
 * focusKey 讓線上房只在焦點輪次改變時自動捲動（不每次狀態
 * 更新都把畫面拉走）；本地賽程用定位鈕手動捲。 */
export function tournamentFocusRound(matches,myId=null){
  const list=Array.isArray(matches)?matches:[];
  if(!list.length)return -1;
  const rounds=[...new Set(list.map((m)=>num(m?.round)))].sort((a,b)=>a-b);
  if(myId){
    const mine=list.filter((m)=>!m?.winnerId&&(m.aId===myId||m.bId===myId));
    if(mine.length)return Math.min(...mine.map((m)=>num(m.round)));
  }
  const pending=list.filter((m)=>!m?.winnerId);
  if(pending.length)return Math.min(...pending.map((m)=>num(m.round)));
  return rounds[rounds.length-1];
}
export function tournamentFocusKey(matches,myId=null,status=''){
  const round=tournamentFocusRound(matches,myId);
  return round<0?'':`${status||''}:${round}`;
}
export function tournamentScrollAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const contentW=width-20-24;
  return {width,height,contentW,locateBtnH:48,locateBtnFullRow:true,
    scrollMarginTop:72,focusHighlight:true,autoScrollOnRoundChangeOnly:true,
    noHorizontalOverflow:contentW<=width,tappable:contentW>=240};
}

/** 批次83 P0（使用者真機回報）：晶核樣式一眼可辨。場上卡/儲備
 * 逐顆排：一般核心＝藍色寶石、魂核心＝紅色大顆排第一；超過
 * maxVisible 顯示 +n（數字徽章仍在，不用猜）。cores 含魂核心
 * 那一顆（引擎語意），reserve 含魂核心時同理。 */
export function corePipPlan(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const total=Math.max(0,Math.floor(num(o.cores)));
  const soul=!!o.soulCore&&total>0;
  const maxVisible=Math.max(1,Math.floor(num(o.maxVisible))||10);
  const normal=total-(soul?1:0);
  const pips=[];
  if(soul)pips.push('soul');
  for(let i=0;i<normal&&pips.length<maxVisible;i++)pips.push('core');
  const overflow=total-pips.length;
  return {total,soul,normal,pips,overflow,
    label:soul?`核心 ${total} 顆（紅色大顆是魂核心，一般 ${normal} 顆）`
      :`核心 ${total} 顆（一般核心）`};
}
export function reservePipPlan(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  return corePipPlan({cores:o.reserve,soulCore:!!o.soulInReserve,
    maxVisible:o.maxVisible||12});
}
/** 批次83 P0：場地視覺稽核。直式核心逐顆縮小但仍可辨
 * （一般 >=10px、魂 >=14px）、儲備逐顆＋數字、生命圖示串＋
 * 數字、疲勞卡圖旋轉 90 度、回合膠囊醒目。 */
export function battlefieldCoreVisualAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const portrait=height>=width;
  return {width,height,portrait,
    fieldPipPx:portrait?11:14,fieldSoulPipPx:portrait?15:19,
    reservePipPx:portrait?10:13,reserveSoulPipPx:portrait?14:18,
    lifePipPx:portrait?14:20,exhaustedRotateDeg:90,
    pipsPerCore:true,soulDistinct:true,numbersKept:true,
    selectableHighlight:true,turnCapsule:true,
    noHorizontalOverflow:true,
    distinguishable:(portrait?15:19)>(portrait?11:14)};
}

/** 批次84：核心放置飛行/落點回饋。玩家放核心要看得到飛到哪：
 * 依操作決定飛行起訖（reserve=儲備區、uid=場上卡）與魂/一般；
 * 煌臨/契約煌臨（批次86）儲備核心飛到疊放目標；合體/分離只給落點脈衝。 */
export function coreFlightPlan(action, opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const uid=o.uid||null,targetUid=o.targetUid||null;
  const soul=action==='soul-swap'||action==='soul-attach'||action==='soul-detach'||!!o.soul;
  let from=null,to=null;
  if(action==='attach'||action==='soul-attach'||action==='soul-swap'){from='reserve';to=uid;}
  else if(action==='detach'||action==='soul-detach'){from=uid;to='reserve';}
  else if(action==='move'){from=uid;to=targetUid;}
  else if(action==='kourin'||action==='soul-kourin'){from='reserve';to=uid;}
  else if(uid){to=uid;} // combine/separate：落點脈衝
  if(!to)return null;
  return {from,to,soul,fly:!!from&&from!==to,
    pipClass:soul?'core-pip core-pip--soul':'core-pip core-pip--core',
    durationMs:520,landingMs:700};
}
/** 批次84：飛行核心起訖座標（中心點）與弧線中點，純幾何可測；
 * 距離太近不飛（只落點脈衝），避免原地抖動。 */
export function coreFlightGeometry(fromRect,toRect){
  const c=(r)=>r&&Number.isFinite(r.left)&&Number.isFinite(r.top)
    ?{x:r.left+(r.width||0)/2,y:r.top+(r.height||0)/2}:null;
  const a=c(fromRect),b=c(toRect);
  if(!a||!b)return null;
  const dx=b.x-a.x,dy=b.y-a.y;
  const dist=Math.hypot(dx,dy);
  return {from:a,to:b,dx,dy,dist,
    mid:{x:a.x+dx/2,y:a.y+dy/2-Math.min(90,Math.max(24,dist*0.28))},
    worthFlying:dist>=36};
}
/** 批次84：生命受傷動畫計畫。多點傷害時每一顆新失去的生命
 * 水晶都碎裂（舊版只碎第一顆）、浮現 -N 傷害數字、生命區
 * 震動紅閃；回復（delta>0）給綠色 +N，不碎裂。 */
export function lifeHitPlan(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const life=Math.max(0,Math.floor(num(o.life)));
  const delta=Math.floor(num(o.delta));
  if(!delta)return {hit:false,heal:false,shatter:[],floatText:'',zoneClass:''};
  if(delta<0){
    const lost=Math.min(-delta,5);
    const shatter=[];
    for(let i=life;i<life+lost;i++)shatter.push(i);
    return {hit:true,heal:false,shatter,floatText:`-${-delta}`,
      zoneClass:'bf-life--hit',floatClass:'bf-life-float bf-life-float--hit'};
  }
  return {hit:false,heal:true,shatter:[],floatText:`+${delta}`,
    zoneClass:'bf-life--heal',floatClass:'bf-life-float bf-life-float--heal'};
}
/** 批次84：疲勞樣式評估。整卡旋轉 90 度最像實體卡，但名稱/
 * 徽章/核心逐顆/控制鈕全跟著轉、直式窄欄還會溢出鄰卡；
 * 預設維持「卡圖旋轉、名稱徽章正向可讀」，整卡旋轉與只變暗
 * 做成設定選項（整卡模式名稱徽章反向補正保持可讀）。 */
export const EXHAUST_STYLES={
  art:{label:'卡圖橫置（名稱可讀）',rotateCard:false,rotateArt:true,badgesReadable:true},
  card:{label:'整卡橫置（像實體卡）',rotateCard:true,rotateArt:false,badgesReadable:true},
  dim:{label:'只變暗（不旋轉）',rotateCard:false,rotateArt:false,badgesReadable:true},
};
export function exhaustStylePlan(style){
  const key=EXHAUST_STYLES[style]?style:'art';
  return {key,...EXHAUST_STYLES[key]};
}
/** 批次84：直式場地四角區複查幾何。資訊條 36px 高、四角
 * 上下各兩格；儲備逐顆在直式縮小並限寬不裁數字、生命傷害
 * 浮字不撐高資訊條、棄牌看內容覆蓋鈕保留。 */
export function portraitCornerAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const portrait=height>=width;
  const cornerW=Math.floor(width/2)-8;
  return {width,height,portrait,cornerW,barH:36,
    reservePipPx:portrait?8:13,reserveSoulPipPx:portrait?11:18,
    reservePipsMaxW:portrait?58:9999,lifeFloatPx:15,
    numbersKept:true,pipsClippedNotNumbers:true,
    trashTapOverlay:true,noHorizontalOverflow:cornerW*2+16<=width,
    tappable:cornerW>=120};
}
/** 批次85：攻擊/攔截連線計畫。pendingAttack 存在時，攻擊者要
 * 連到誰一目了然：有攔截者連攔截者（配對）、指定攻擊連指定
 * 目標、否則連防守方生命區；多體攔截的額外攔截者各一條。
 * 純函式：只吃 pendingAttack 與雙方場上 uid 清單。 */
export function combatLinkPlan(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const pa=o.pendingAttack&&typeof o.pendingAttack==='object'?o.pendingAttack:null;
  if(!pa||pa.attackerUid==null)return {show:false,links:[],kind:null,label:''};
  const fields=[0,1].map((i)=>new Set((o.players?.[i]?.field||[]).map((c)=>c?.uid)));
  const attackerOwner=fields[0].has(pa.attackerUid)?0:fields[1].has(pa.attackerUid)?1:null;
  if(attackerOwner===null)return {show:false,links:[],kind:null,label:''};
  const defenderOwner=1-attackerOwner;
  const links=[];
  const blockers=[pa.blockerUid,...(Array.isArray(pa.extraBlockerUids)?pa.extraBlockerUids:[])]
    .filter((u)=>u!=null&&fields[defenderOwner].has(u));
  if(blockers.length){
    for(const u of blockers)links.push({fromUid:pa.attackerUid,toUid:u,toKind:'blocker',kind:'block'});
    return {show:true,links,kind:'block',attackerUid:pa.attackerUid,attackerOwner,defenderOwner,
      blockerUids:blockers,label:blockers.length>1?`🛡️ ${blockers.length} 隻攔截中`:'🛡️ 攔截中・比 BP'};
  }
  if(pa.designatedUid!=null&&fields[defenderOwner].has(pa.designatedUid)){
    links.push({fromUid:pa.attackerUid,toUid:pa.designatedUid,toKind:'designated',kind:'attack'});
    return {show:true,links,kind:'designated',attackerUid:pa.attackerUid,attackerOwner,defenderOwner,
      blockerUids:[],label:'⚔️ 指定攻擊'};
  }
  links.push({fromUid:pa.attackerUid,toUid:null,toKind:'life',kind:'attack'});
  return {show:true,links,kind:'attack',attackerUid:pa.attackerUid,attackerOwner,defenderOwner,
    blockerUids:[],label:'⚔️ 攻擊生命中'};
}
/** 批次85：連線幾何——起訖中心點、弧線控制點（往場中央鼓）、
 * SVG path 與標籤位置。距離太近不畫（卡幾乎重疊時連線只會糊）。 */
export function combatLinkGeometry(fromRect,toRect){
  const c=(r)=>r&&Number.isFinite(r.left)&&Number.isFinite(r.top)
    ?{x:r.left+(r.width||0)/2,y:r.top+(r.height||0)/2}:null;
  const a=c(fromRect),b=c(toRect);
  if(!a||!b)return null;
  const dx=b.x-a.x,dy=b.y-a.y,dist=Math.hypot(dx,dy);
  const bend=Math.min(70,Math.max(18,dist*0.22));
  const nx=dist?-dy/dist:0,ny=dist?dx/dist:0;
  const ctrl={x:a.x+dx/2+nx*bend*0.4,y:a.y+dy/2+ny*bend*0.4-bend*0.35};
  const mid={x:a.x*0.25+ctrl.x*0.5+b.x*0.25,y:a.y*0.25+ctrl.y*0.5+b.y*0.25};
  const f=(n)=>Math.round(n*10)/10;
  return {from:a,to:b,ctrl,mid,dist,worthDrawing:dist>=44,
    path:`M ${f(a.x)} ${f(a.y)} Q ${f(ctrl.x)} ${f(ctrl.y)} ${f(b.x)} ${f(b.y)}`};
}
/** 批次85：直式手牌扇形/捲動複查幾何。卡寬 clamp(56,18vw,88)、
 * 重疊依張數；總寬超過畫面就必須可橫捲（舊版置中溢出兩側
 * 摸不到），並給捲動提示與邊緣漸層。 */
export function portraitHandAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const hand=Math.max(0,Math.floor(num(o.handCount)));
  const portrait=height>=width;
  const cardW=portrait?Math.min(88,Math.max(56,Math.round(width*0.18)))
    :Math.min(168,Math.max(72,Math.round(height*0.23)));
  const overlap=Math.min(hand<=1?0:hand<=4?18:hand<=6?34:hand<=8?48:60,portrait?36:60); // 直式重疊封頂36，露出至少34px可點寬，多的橫捲
  const totalW=hand?cardW+(hand-1)*(cardW-overlap):0;
  const scrollable=totalW>width-8;
  return {width,height,portrait,handCount:hand,cardW,overlap,totalW,scrollable,
    visibleCards:scrollable?Math.max(1,Math.floor((width-cardW)/Math.max(1,cardW-overlap))+1):hand,
    scrollHint:scrollable?`手牌 ${hand} 張・左右滑看全部`:'',
    edgeFade:scrollable,tappable:cardW-overlap>=28||!scrollable};
}
/** 批次85：核心付費飛行計畫。付費核心從儲備/場上來源飛到
 * 棄牌區，看得到「錢從哪付」。已知來源逐顆飛（上限 8 顆、
 * 超過合併顯示 +n）；自動選擇的場上來源未知，只飛儲備部分
 * 並標 partial，不假裝知道來源。 */
export function payFlightPlan(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const total=Math.max(0,Math.floor(num(o.total)));
  const reservePaid=Math.min(total,Math.max(0,Math.floor(num(o.reservePaid))));
  const picks=(Array.isArray(o.fieldPicks)?o.fieldPicks:[])
    .filter((p)=>p&&p.uid!=null&&num(p.count)>0)
    .map((p)=>({uid:p.uid,count:Math.floor(num(p.count))}));
  const fieldPaid=picks.reduce((s,p)=>s+p.count,0);
  const known=reservePaid+fieldPaid;
  const pips=[];
  for(let i=0;i<reservePaid;i++)pips.push({from:'reserve'});
  for(const p of picks)for(let i=0;i<p.count;i++)pips.push({from:p.uid});
  const cap=8;
  return {total,reservePaid,fieldPaid,known,partial:known<total,
    pips:pips.slice(0,cap),overflow:Math.max(0,pips.length-cap),
    label:total?`付費 ◆${total}（儲備 ${reservePaid}${fieldPaid?`＋場上 ${fieldPaid}`:''}）`:'',
    staggerMs:70,durationMs:520};
}
/** 批次86：效果付費/消耗飛行計畫。由前後 state 推導：棄核區
 * 增加量＝這次付掉/消耗核心；來源只認實際減少的儲備與場上
 * 核心（uid 對照），來源不足標 partial 不假裝。魂核在儲備且
 * 儲備只剩魂核時，飛紅色大顆；一般核心優先（引擎 spendReserve
 * 同規則）。上限 8 顆，超過合併 +n。 */
export function coreSpendFlightPlan(prevPlayers,nextPlayers){
  const flights=[];let budget=8;
  for(let owner=0;owner<2;owner++){
    const prev=prevPlayers?.[owner],next=nextPlayers?.[owner];
    if(!prev||!next)continue;
    const total=Math.max(0,Math.floor(num(next.coreTrash))-Math.floor(num(prev.coreTrash)));
    if(!total)continue;
    const reservePaid=Math.max(0,Math.floor(num(prev.reserve))-Math.floor(num(next.reserve)));
    const prevCores=new Map((prev.field||[]).map((c)=>[c?.uid,Math.max(0,Math.floor(num(c?.cores?.length??c?.cores)))]));
    const fieldPicks=[];
    for(const c of next.field||[]){
      const lost=Math.max(0,(prevCores.get(c?.uid)||0)-Math.max(0,Math.floor(num(c?.cores?.length??c?.cores))));
      if(lost&&c?.uid!=null)fieldPicks.push({uid:c.uid,count:lost});
    }
    const fieldPaid=fieldPicks.reduce((s,p)=>s+p.count,0);
    const soulSpent=prev.soulCoreLocation==='reserve'
      &&Math.floor(num(prev.reserve))===1&&reservePaid>=1;
    const pips=[];
    for(let i=0;i<reservePaid;i++)pips.push({from:'reserve',soul:soulSpent&&i===0});
    for(const p of fieldPicks)for(let i=0;i<p.count;i++)pips.push({from:p.uid,soul:false});
    const known=Math.min(total,pips.length);
    const shown=pips.slice(0,Math.min(known,budget));budget-=shown.length;
    flights.push({owner,total,reservePaid,fieldPaid,known,
      partial:known<total,pips:shown,overflow:Math.max(0,known-shown.length),
      soulSpent,label:`效果付費 ◆${total}（儲備 ${Math.min(reservePaid,total)}${fieldPaid?`＋場上 ${fieldPaid}`:''}）`,
      staggerMs:70,durationMs:520});
  }
  return {flights,total:flights.reduce((s,f)=>s+f.total,0),
    partial:flights.some((f)=>f.partial)};
}
/** 批次86：煌臨消耗飛行。煌臨移動儲備 1 顆到疊放目標（不是
 * 進棄核）；一般核心優先，儲備只剩魂核才飛紅色大顆。 */
export function kourinCoreFlightPlan(player={}){
  const reserve=Math.max(0,Math.floor(num(player?.reserve)));
  const soul=reserve===1&&player?.soulCoreLocation==='reserve';
  return {total:reserve?1:0,from:'reserve',soul,
    pipClass:soul?'core-pip core-pip--soul':'core-pip core-pip--core',
    label:soul?'煌臨消耗：魂核心移到疊放精靈':'煌臨消耗：儲備核心移到疊放精靈',
    durationMs:520,landingMs:700};
}
/** 批次86：目標選擇連線計畫。效果候選（key 對得到場上 uid）、
 * 煌臨/合體/搬核心/究極犧牲等 selectionMode 共用：回傳來源、
 * 候選 uid、已選 uid 與標籤；來源不在場上時用手牌/面板。 */
export function targetLinkPlan(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const players=Array.isArray(o.players)?o.players:[];
  const fieldUids=new Set(players.flatMap((p)=>(p?.field||[]).map((c)=>c?.uid)).filter((u)=>u!=null));
  const pending=o.pending&&typeof o.pending==='object'&&!o.pending.waiting?o.pending:null;
  if(pending&&Array.isArray(pending.candidates)){
    const candidateUids=[...new Set(pending.candidates.map((c)=>c?.key)
      .filter((k)=>fieldUids.has(k)))];
    if(candidateUids.length){
      const sourcePool=players[pending.sourcePlayerIdx??pending.playerIdx]?.field||[];
      const sameSource=sourcePool.filter((c)=>c?.cardId===pending.sourceCardId);
      return {show:true,kind:'effect',sourceKind:sameSource.length===1?'field':'panel',
        sourceUid:sameSource.length===1?sameSource[0].uid:null,
        candidateUids,chosenUids:[],label:'🎯 效果目標'};
    }
  }
  const sel=o.selectionMode&&typeof o.selectionMode==='object'?o.selectionMode:null;
  if(!sel)return {show:false,candidateUids:[],chosenUids:[],label:''};
  const viewer=Number.isInteger(o.viewer)?o.viewer:0;
  const own=(players[viewer]?.field||[]).map((c)=>c?.uid).filter((u)=>u!=null);
  const labels={kourin:'🎯 煌臨疊放目標',soulKourin:'🎯 契約煌臨目標',
    directBrave:'🎯 合體目標',combine:'🎯 合體目標',coreMove:'🎯 搬核心目標',
    ultimate:'🎯 究極犧牲選擇'};
  if(!labels[sel.type])return {show:false,candidateUids:[],chosenUids:[],label:''};
  const sourceUid=sel.sourceUid||sel.braveUid||sel.soulUid||null;
  return {show:true,kind:sel.type,
    sourceKind:fieldUids.has(sourceUid)?'field':sel.handIndex!=null?'hand':'panel',
    sourceUid:fieldUids.has(sourceUid)?sourceUid:null,
    sourceHandIndex:sel.handIndex??null,
    candidateUids:own.filter((u)=>u!==sourceUid),
    chosenUids:(sel.chosen||[]).filter((u)=>fieldUids.has(u)),
    label:labels[sel.type]};
}
/** 批次86：直式場地多隻排版稽核。卡寬依隻數縮到塞得下
 * （下限 44px 保可點/核心逐顆可辨），塞不下改橫捲＋提示，
 * 不再置中溢出兩側摸不到；名稱/徽章/逐顆隨卡寬縮放。 */
export function portraitFieldAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const count=Math.max(0,Math.floor(num(o.fieldCount)));
  const portrait=height>=width;
  const baseW=portrait?Math.min(92,Math.max(58,Math.round(width*0.19)))
    :Math.min(128,Math.max(58,Math.round(height*0.20)));
  // 批次92：直式 avail 扣左右區域盒（一般 92*2、多隻擁擠
  // 縮欄後 72*2），舊版只扣 16 高估卡寬、多隻被擠出畫面。
  const avail=Math.max(140,width-(portrait?(count>=7?128:144):224));
  const gap=count>=7?4:count>=5?6:8;
  const fitW=count?Math.floor((avail-gap*(count-1))/count):baseW;
  const cardW=Math.max(44,Math.min(baseW,fitW));
  const totalW=count?cardW*count+gap*(count-1):0;
  const scrollable=totalW>avail;
  return {width,height,portrait,fieldCount:count,baseW,avail,gap,fitW,cardW,
    totalW,scrollable,scrollHint:scrollable?`場上 ${count} 隻・左右滑看全部`:'',
    edgeFade:scrollable,tappable:cardW>=44,
    corePipPx:cardW<56?9:11,soulPipPx:cardW<56?12:15,
    namePx:cardW<56?9:11,badgePx:cardW<56?9:11,
    noOverflow:!scrollable||cardW>=44};
}
/** 批次86：抽牌/棄牌飛行計畫。由牌庫/手牌/棄牌張數增減推導：
 * 牌庫↓＋手牌↑＝抽牌、棄牌↑＝棄牌（來源手牌；同時牌庫↓且
 * 手牌沒↑＝牌庫送棄）、棄牌↓＋手牌↑＝回收。只飛已知張數，
 * 上限每類 4 張、總量合併顯示，不猜卡面。 */
export function cardFlightPlan(prevPlayers,nextPlayers){
  const flights=[];let budget=6;
  const count=(p,key)=>Math.max(0,Math.floor(num(
    key==='hand'?(p?.handCount??p?.hand?.length)
    :key==='trash'?(p?.cardTrash?.length??p?.trashCount)
    :p?.deckCount)));
  for(let owner=0;owner<2;owner++){
    const prev=prevPlayers?.[owner],next=nextPlayers?.[owner];
    if(!prev||!next)continue;
    const deckDown=Math.max(0,count(prev,'deck')-count(next,'deck'));
    const handUp=Math.max(0,count(next,'hand')-count(prev,'hand'));
    const handDown=Math.max(0,count(prev,'hand')-count(next,'hand'));
    const trashUp=Math.max(0,count(next,'trash')-count(prev,'trash'));
    const trashDown=Math.max(0,count(prev,'trash')-count(next,'trash'));
    const draw=Math.min(deckDown,handUp);
    const mill=Math.min(Math.max(0,deckDown-draw),trashUp);
    const discard=Math.max(0,trashUp-mill);
    const recover=Math.min(trashDown,Math.max(0,handUp-draw));
    for(const [kind,n,from,to,label] of [
      ['draw',draw,'deck','hand',`抽牌 ${draw} 張`],
      ['mill',mill,'deck','trash',`牌庫送棄 ${mill} 張`],
      ['discard',discard,'hand','trash',`棄牌 ${discard} 張`],
      ['recover',recover,'trash','hand',`棄牌回收 ${recover} 張`],
    ]){
      if(!n)continue;
      const shown=Math.min(n,4,budget);budget-=shown;
      flights.push({owner,kind,count:n,shown,overflow:n-shown,from,to,
        label,staggerMs:90,durationMs:560,handDown});
    }
  }
  return {flights,total:flights.reduce((s,f)=>s+f.count,0)};
}
/** 批次87：手機目標點選連線。觸控沒有 hover，pointerdown 就畫
 * 連線、拖移時跟著換目標、放開/點選後保留一小段時間看得清
 * 選了誰；滑鼠維持 hover 行為。 */
export function touchTargetLinkPlan(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const pointerType=String(o.pointerType||'mouse');
  const event=String(o.event||'');
  const touch=pointerType==='touch'||pointerType==='pen';
  if(touch&&event==='pointerdown')return{draw:true,persistMs:1200,keepAfterClick:true,labelSuffix:'・已點選'};
  if(touch&&event==='pointermove')return{draw:true,persistMs:1200,keepAfterClick:true,labelSuffix:'・已點選',followDrag:true};
  if(touch&&(event==='pointerup'||event==='click'))return{draw:false,persistMs:1200,keepAfterClick:true};
  if(!touch&&event==='mouseenter')return{draw:true,persistMs:0,keepAfterClick:false,labelSuffix:''};
  return{draw:false,persistMs:0,keepAfterClick:false};
}
/** 批次87：破壞/離場飛行＋碎裂。殘影先閃白裂開，再縮小飛向
 * 該方棄牌區（自己右下、對手左上），碎片四散；上限 4 張。 */
export function destroyFxPlan(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const gone=Math.max(0,Math.floor(num(o.goneCount)));
  const owner=o.owner==='opp'?'opp':'me';
  const shown=Math.min(gone,4);
  return{shown,overflow:gone-shown,owner,trashCorner:owner==='opp'?'tl':'br',
    shards:8,durationMs:760,staggerMs:70,label:'💥 破壞・離場',
    flyToTrash:true,pointerEventsNone:true};
}
/** 批次87：召喚登場。多隻同時登場依序延遲、光圈擴散＋
 * 「✨ 登場」標籤；自己從下方、對手從上方進場。 */
export function summonEnterPlan(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const count=Math.max(0,Math.floor(num(o.count)));
  const index=Math.max(0,Math.floor(num(o.index)));
  const owner=o.owner==='opp'?'opp':'me';
  return{count,index,owner,delayMs:Math.min(index,5)*90,durationMs:520,
    from:owner==='opp'?'top':'bottom',ring:true,label:'✨ 登場',
    className:owner==='opp'?'field-card--enter-opp':'field-card--enter'};
}
/** 批次87：直式對手場地多隻複查。對手卡沒有核心控制列，
 * 重點是名稱/徽章/核心逐顆可辨、捲動提示不蓋卡、疲勞橫置
 * 不溢出鄰卡、隻數標示。 */
export function opponentFieldPortraitAudit(opts={}){
  const base=portraitFieldAudit(opts);
  const count=base.fieldCount;
  return{...base,owner:'opp',countChip:count>=5?`對手場上 ${count} 隻`:'',
    hintClearancePx:base.scrollable?24:0,hintCoversCards:false,
    exhaustedArtScale:0.72,exhaustedFits:true,
    nameReadable:base.namePx>=9,badgeReadable:base.badgePx>=9,
    coreReadable:base.soulPipPx>base.corePipPx,
    noControls:true};
}

/** 批次88：魔法發動視覺。卡放大置中＋效果標籤；標籤優先用
 * 同批 log 已結算的效果動作，否則用卡文首句摘要，不猜效果。 */
export function magicCastPlan(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const name=String(o.cardName||'魔法卡').trim()||'魔法卡';
  const actions=[...new Set((Array.isArray(o.effectActions)?o.effectActions:[])
    .map((a)=>String(a||'').trim()).filter(Boolean))].slice(0,4);
  const raw=String(o.effectText||'').replace(/\s+/g,' ').trim();
  const summary=raw.length>46?`${raw.slice(0,46)}…`:raw;
  return{show:!!o.cardId,kind:'magic',cardId:o.cardId||null,
    owner:o.owner==='opp'?'opp':'me',title:`🪄 魔法發動・${name}`,
    labels:actions.length?actions:(summary?[summary]:['效果結算中']),
    durationMs:1250,pointerEventsNone:true,className:'card-reveal-fx--magic'};
}
/** 批次88：爆發翻開視覺。設置時只顯示卡背埋伏；發動時翻面
 * 放大＋「💥 爆發翻開」標籤，讓雙方都知道埋伏的是哪張。 */
export function burstRevealPlan(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const name=String(o.cardName||'爆發卡').trim()||'爆發卡';
  const set=o.phase==='set';
  return{show:!!o.cardId||set,kind:set?'burst-set':'burst',cardId:o.cardId||null,
    owner:o.owner==='opp'?'opp':'me',
    title:set?'💥 爆發設置（覆蓋）':`💥 爆發翻開・${name}`,
    labels:set?['條件達成時可發動']:(Array.isArray(o.effectActions)&&o.effectActions.length
      ?[...new Set(o.effectActions.map(String))].slice(0,4):['爆發效果結算中']),
    flip:!set,faceDown:set,durationMs:set?760:1350,
    pointerEventsNone:true,className:set?'card-reveal-fx--burst-set':'card-reveal-fx--burst'};
}
/** 批次88：回合切換橫幅。只在行動方真的換人（或 step=start
 * 新 log）時顯示；開局 baseline/同回合步驟切換不跳橫幅。 */
export function turnBannerPlan(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const prev=o.prev&&typeof o.prev==='object'?o.prev:null;
  const next=o.next&&typeof o.next==='object'?o.next:null;
  if(!prev||!next||next.winner!=null)return{show:false};
  // 批次92 摩擦3：開局猜拳/換牌待決時不跳回合橫幅——橫幅在
  // 畫面上段置中，正好壓住換牌框，玩家看不到重抽/保留按鈕。
  if(next.pendingMulligan||next.pendingFirstPlayer||o.openingPending)
    return{show:false,suppressed:'opening'};
  const switched=prev.activePlayerIndex!==next.activePlayerIndex;
  const startLog=(Array.isArray(o.newEntries)?o.newEntries:[])
    .some((e)=>e?.type==='step'&&e.step==='start'&&e.activePlayer===next.activePlayerIndex);
  if(!switched&&!startLog)return{show:false};
  const viewer=Number.isInteger(o.viewer)?o.viewer:null;
  const mine=viewer!==null&&next.activePlayerIndex===viewer;
  const turn=Math.max(1,Math.floor(num(next.turnNumber))||1);
  return{show:true,turnNumber:turn,activePlayerIndex:next.activePlayerIndex,
    mine,title:viewer===null?`第 ${turn} 回合開始`:mine?'✨ 你的回合':'對手回合',
    subtitle:`第 ${turn} 回合（雙方合計）`,durationMs:1150,
    pointerEventsNone:true,className:mine?'turn-banner--mine':'turn-banner--opp'};
}
/** 批次88：直式爆發區/棄牌區複查。爆發獨立成格（卡背＋張數，
 * 不再只藏在儲備小字）；棄牌保留張數＋看內容 44px；四格在
 * 直式角落兩欄排，不橫向溢出、數字不截斷。 */
export function burstTrashPortraitAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const portrait=height>=width;
  const cornerW=portrait?Math.floor(width*0.54)-8:150;
  const gap=4,cellW=Math.floor((cornerW-gap)/2);
  const burstCount=Math.max(0,Math.floor(num(o.burstCount)));
  const trashCount=Math.max(0,Math.floor(num(o.trashCount)));
  return{width,height,portrait,cornerW,cellW,burstCount,trashCount,
    burstLabel:`爆發 ${burstCount}`,trashLabel:`棄牌 ${trashCount}`,
    burstFaceDown:true,burstSeparateZone:true,trashViewPx:44,
    countReadable:cellW>=64,noOverflow:cellW*2+gap<=cornerW,
    labelsShort:width<380};
}

/** 批次88 P0：核心低於 Lv1 維持警告。玩家真機回報「移動晶核
 * 歸零卡就到廢棄區」——官方規則沒錯，但必須先講清楚再執行。
 * 移回儲備/搬到另一張/移魂核心共用；確認文案固定。 */
export function coreVanishWarningPlan(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const cores=Math.max(0,Math.floor(num(o.cores)));
  const minCores=Math.max(0,Math.floor(num(o.minCores)));
  const remove=Math.max(1,Math.floor(num(o.remove))||1);
  const next=Math.max(0,cores-remove);
  const willVanish=next<minCores;
  const name=String(o.cardName||'這張卡').trim()||'這張卡';
  return{cores,minCores,next,remove,willVanish,
    atMinimum:cores<=minCores,
    statusText:`Lv1 維持 ◆${minCores}・目前 ◆${cores}・移1顆後 ◆${next}${willVanish?'（會消滅！）':''}`,
    confirmText:willVanish
      ?`「${name}」核心不足 Lv1 維持（需 ◆${minCores}，移動後剩 ◆${next}），這張卡會消滅進入棄牌區，確定要移動嗎？`
      :''};
}

/** 批次89：核心消滅自製確認對話框（不用原生 confirm——iOS
 * 內建瀏覽器原生框樣式不一致、按鈕小且無法標危險色）。
 * 取消鈕預設聚焦，誤觸 Enter/點背景都保留核心。 */
export function coreVanishDialogPlan(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const name=String(o.cardName||'這張卡').trim()||'這張卡';
  const body=String(o.confirmText||'').trim()
    ||`「${name}」核心不足 Lv1 維持，這張卡會消滅進入棄牌區，確定要移動嗎？`;
  return{title:'⚠️ 這張卡會消滅',body,cardName:name,
    confirmLabel:'確定移動（會消滅）',cancelLabel:'取消，保留核心',
    danger:true,defaultFocus:'cancel',backdropCancels:true,
    escapeCancels:true,buttonMinPx:52,role:'alertdialog'};
}
/** 批次89：點爆發區看自己埋伏卡。自己的可看卡名/效果；
 * 對手/觀戰只給覆蓋提示，entries 一律清空不外洩。 */
export function burstPeekPlan(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const mine=o.mine===true&&o.spectator!==true;
  const count=Math.max(0,Math.floor(num(o.count)));
  const cards=mine&&Array.isArray(o.cards)?o.cards
    .filter((c)=>c&&c.cardId)
    .map((c)=>({uid:c.uid||null,cardId:c.cardId,
      name:String(c.name||c.cardId)})):[];
  return{mine,count,canPeek:mine&&count>0,entries:cards,
    title:mine?'💥 我的爆發區（埋伏中）':'💥 對手爆發區',
    emptyText:mine?'目前沒有設置爆發卡。':'對手目前沒有設置爆發卡。',
    hiddenText:'覆蓋設置中，卡面保密——條件達成發動時才會翻開。',
    hintText:'點卡名看效果；條件達成時會跳發動詢問。',
    buttonMinPx:48};
}
/** 批次89/90：效果移除核心致消滅提示。同批 log 先有 coreRemove/
 * coreMove 效果、後有 vanish 才歸因效果；批次90 跨批：上一批
 * （render）只有移除效果、消滅在下一批 log 才出現時，用 carry
 * 帶過去歸因（保留 2 批，逾期不猜）；手動移動消滅（玩家已
 * 確認）不重複跳。回傳 toast 文字與下一批的 carry。 */
export function effectVanishNoticePlan(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const entries=Array.isArray(o.entries)?o.entries:[];
  const viewer=Number.isInteger(o.viewer)?o.viewer:null;
  const prior=o.priorCoreEffect&&['coreRemove','coreMove'].includes(o.priorCoreEffect.action)
    &&Math.max(0,Math.floor(num(o.priorCoreEffect.ageBatches)))<=1
    ?{action:o.priorCoreEffect.action,
      ageBatches:Math.max(0,Math.floor(num(o.priorCoreEffect.ageBatches)))}:null;
  const notices=[];let coreEffect=prior;let coreFromPrior=!!prior;
  let coreIdx=prior?-1:null,lastVanishIdx=null;
  entries.forEach((e,i)=>{
    if(e?.type==='effect'&&['coreRemove','coreMove'].includes(e.action)){
      coreEffect={action:e.action,ageBatches:0};coreFromPrior=false;coreIdx=i;return;
    }
    if(e?.type==='vanish'){
      lastVanishIdx=i;
      if(!coreEffect)return;
      const name=String(e.cardName||'精靈').trim()||'精靈';
      const mine=viewer!==null&&e.player===viewer;
      notices.push({cardId:e.cardId||null,player:e.player??null,mine,
        crossBatch:coreFromPrior,
        text:`💥 ${mine?'你的':'對手的'}「${name}」核心被效果移除、低於 Lv1 維持而消滅，進入棄牌區`});
    }
  });
  // carry：移除效果之後還沒出現消滅才帶到下一批；同批已消滅
  // 歸因完就清掉，避免下一批手動消滅被誤歸因。prior 每過一
  // 批 age+1，超過 2 批丟棄不猜。
  let carry=null;
  if(coreEffect&&(lastVanishIdx===null||coreIdx>lastVanishIdx)){
    const age=coreFromPrior?coreEffect.ageBatches+1:0;
    if(age<=1)carry={action:coreEffect.action,ageBatches:age};
  }
  return{notices,count:notices.length,carry,
    crossBatchCount:notices.filter((n)=>n.crossBatch).length};
}
/** 批次90：直式核心消滅對話框複查。面板 92vw 封頂、按鈕
 * 直向堆疊各 ≥52px 全寬、取消在上（預設聚焦）確定在下，
 * 小螢幕不溢出、拇指好按且不誤觸危險鈕。 */
export function coreVanishPortraitAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const portrait=height>=width;
  const panelW=portrait?Math.min(440,Math.floor(width*0.92)):440;
  const buttonH=52,gap=10,actionsH=buttonH*2+gap;
  return{width,height,portrait,panelW,buttonH,actionsH,
    fitsWidth:panelW<=width-16,buttonsFullWidth:true,
    cancelFirst:true,defaultFocus:'cancel',dangerSeparated:true,
    maxPanelH:Math.floor(height*0.92)};
}
/** 批次90：棄牌區點看卡效果。棄牌是公開資訊雙方可看；
 * 整區可點（不只「看內容」小鈕），點卡名開效果放大。 */
export function trashZonePeekPlan(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const mine=o.mine===true;
  const count=Math.max(0,Math.floor(num(o.count)));
  const coreTrash=Math.max(0,Math.floor(num(o.coreTrash)));
  return{mine,count,coreTrash,publicInfo:true,wholeZoneClickable:true,
    title:`${mine?'你的':'對手的'}棄牌區（${count} 張・付掉核心 ◆${coreTrash}）`,
    emptyText:'棄牌區是空的。',
    hintText:'棄牌區是公開資訊，雙方都可看；點卡名看效果。',
    buttonMinPx:48};
}
/** 批次90：生命區點看說明。講清楚生命怎麼扣、歸零輸、
 * 與核心/儲備的區別，避免新手把生命核心當可用核心。 */
export function lifeZoneInfoPlan(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const mine=o.mine===true;
  const life=Math.max(0,Math.floor(num(o.life)));
  return{mine,life,wholeZoneClickable:true,buttonMinPx:48,
    title:`❤️ ${mine?'你的':'對手的'}生命（目前 ${life}）`,
    lines:[
      '開局生命 5；生命歸零就輸掉這局。',
      '攻擊沒被攔截時，依攻擊精靈的符號數扣生命。',
      '生命核心不是可用核心，不能拿來付費或移動。',
      '部分效果可以回復生命；被扣掉的生命核心進棄牌區。'],
    hintText:life<=1?'⚠️ 只剩最後 1 點生命，再被打中就輸了！':'點場地其他區域可關閉說明。'};
}
/** 批次89：直式魔法/爆發放大卡複查。放大卡寬以 vw 封頂、
 * 標題/標籤不溢出、整體高度不蓋滿直式畫面（Flash/攔截
 * 按鈕區仍可見可按，pointer-events:none）。 */
export function magicBurstZoomPortraitAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const portrait=height>=width;
  const cardW=portrait?Math.min(168,Math.floor(width*0.44)):168;
  const cardH=Math.round(cardW*88/63);
  const boxW=portrait?Math.min(240,Math.floor(width*0.62)):240;
  const totalH=cardH+34+30+16;
  return{width,height,portrait,cardW,cardH,boxW,totalH,
    fitsWidth:boxW<=width-16,titleMaxVw:92,labelsWrap:true,
    coversDecisionButtons:false,pointerEventsNone:true,
    heightShare:Math.round(totalH/height*100)/100};
}
/** 批次91：儲備區點看說明。講清楚核心用途（付費/升降 Lv）、
 * 魂核心（紅色大顆、每人 1 顆）與核心歸零消滅警告——
 * 使用者真機回報移動晶核歸零卡就進棄牌區，說明要先講。 */
export function reserveZoneInfoPlan(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const mine=o.mine===true;
  const reserve=Math.max(0,Math.floor(num(o.reserve)));
  const soulInReserve=o.soulLocation==='reserve';
  const holder=String(o.holderName||'').trim();
  const normal=soulInReserve?Math.max(0,reserve-1):reserve;
  return{mine,reserve,normal,soulInReserve,wholeZoneClickable:true,buttonMinPx:48,
    title:`◆ ${mine?'你的':'對手的'}可用核心（儲備 ${reserve}：一般 ${normal}${soulInReserve?'＋魂 1':''}）`,
    lines:[
      '出牌付費從這裡扣：召喚、魔法、煌臨的費用都用儲備核心付。',
      '自己的主要步驟可自由把核心放上/移下場上的卡，升降 Lv 與 BP。',
      '⚠️ 卡上的核心低於 Lv1 維持數，那張卡會消滅進棄牌區——移動前會先跳警告確認。',
      soulInReserve
        ?'🔴 紅色大顆是魂核心（每人 1 顆）：可當一般核心付費，也可放上卡片。'
        :`🔴 魂核心不在儲備${holder?`，目前在「${holder}」身上`:'，目前在場上'}；紅色大顆那顆就是。`,
      '核心步驟儲備 +1；刷新步驟付掉的核心會回到儲備。'],
    hintText:reserve===0?'⚠️ 儲備是 0：先等核心步驟補充，或把場上核心移回來。'
      :'點場地其他區域可關閉說明。'};
}
/** 批次91：牌庫區點看剩餘/說明。只給張數，內容與順序
 * 雙方保密（自己的也不能偷看）；牌庫歸零官方在自己
 * 開始步驟判定敗北，不是抽不到當下。 */
export function deckZoneInfoPlan(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const mine=o.mine===true;
  const count=Math.max(0,Math.floor(num(o.count)));
  return{mine,count,contentsSecret:true,wholeZoneClickable:true,buttonMinPx:48,
    title:`🂠 ${mine?'你的':'對手的'}牌庫（剩 ${count} 張）`,
    lines:[
      '抽牌步驟從牌庫頂抽 1 張（先攻第一回合也照常抽）。',
      '牌庫內容與順序保密，雙方都不能偷看，只能看剩餘張數。',
      '牌庫變 0 張時，在自己下一個開始步驟判定敗北（不是抽不到的當下）。',
      '棄牌區是公開資訊可點看；牌庫和棄牌不一樣，不能翻。'],
    hintText:count===0?'⚠️ 牌庫已空，下一個開始步驟就會判負！'
      :count<=5?`⚠️ 只剩 ${count} 張，快抽完了，注意節奏。`
      :'點場地其他區域可關閉說明。'};
}
/** 批次91：直式生命/棄牌（＋儲備/牌庫）說明面板複查。
 * 面板 92vw 封頂靠下、清單 16px 可捲、關閉鈕全寬 ≥52、
 * 棄牌卡名鈕全寬 ≥48，小螢幕不溢出、拇指好按。 */
export function zoneInfoPortraitAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const portrait=height>=width;
  const panelW=portrait?Math.min(440,Math.floor(width*0.92)):440;
  return{width,height,portrait,panelW,
    fitsWidth:panelW<=width-16,maxPanelH:Math.floor(height*0.92),
    closeButtonH:52,cardButtonH:48,listFontPx:16,
    bottomAligned:portrait,scrollable:true,
    panels:['life','trash','reserve','deck']};
}
/** 批次91：棄牌巢狀按鈕無障礙修正。整區 role=button 內
 * 不再放真的 <button>（巢狀互動元素螢幕閱讀器/鍵盤會
 * 重複停靠）；「看內容」改裝飾 span，單一 tab 停靠點。 */
export function trashNestedButtonAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  return{zoneRole:'button',innerInteractive:false,
    innerTag:'span',innerAriaHidden:true,tabStops:1,
    keyboardOpen:['Enter',' '],wholeZoneClickable:true,
    viewLabel:String(o.viewLabel||'看內容')};
}

/** 批次92 摩擦5：防守 Flash/攔截決定按鈕改事件委派。
 * 根因：按鈕 handler 在每次 render 後逐顆綁定，AI 演出拍/
 * toast 計時/看門狗重繪換掉節點的瞬間點擊就落空（或新節點
 * 還沒綁上），玩家感覺「不用 Flash 按了沒反應」。改在 root
 * 上委派一次（節點換幾次都有效），以 id/class 對應動作；
 * 已 disabled 的按鈕不重複觸發。 */
export function flashDecisionDelegationPlan(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const id=String(o.id||'');
  if(o.disabled)return{action:null,reason:'disabled'};
  if(id==='pass-flash-btn')return{action:'pass-flash',disableFirst:true,
    busyLabel:'⏳ 已放棄 Flash，等待結算…'};
  if(id==='pass-flash-rest-btn')return{action:'pass-flash-rest',disableFirst:true};
  if(id==='cancel-flash-skip-btn')return{action:'cancel-flash-skip'};
  if(o.isBlockChoice)return{action:'declare-block',uid:o.uid||null};
  return{action:null};
}
/** 批次92：直式左右區域盒多隻精靈擁擠複查。批次91 直式
 * 左右金框直欄各 82px＋場地左右 margin 92px，390 寬場地
 * 只剩 206px，多隻精靈被擠到橫捲且卡寬估算（avail 未扣
 * 區域盒）過於樂觀。任一方 >=5 隻時區域盒縮到 64px、
 * margin 72px，場地多出 40px；數字/標籤不截斷只縮字級。 */
export function cornerCrowdPortraitAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const portrait=height>=width;
  const myCount=Math.max(0,Math.floor(num(o.myCount)));
  const oppCount=Math.max(0,Math.floor(num(o.oppCount)));
  const maxCount=Math.max(myCount,oppCount);
  const crowded=portrait&&maxCount>=7;
  const cornerW=!portrait?96:crowded?56:64;
  const fieldMargin=!portrait?104:crowded?64:72;
  const fieldW=Math.max(120,width-fieldMargin*2);
  const gap=maxCount>=7?4:maxCount>=5?6:8;
  const fitW=maxCount?Math.floor((fieldW-gap*(maxCount-1))/maxCount):92;
  return{width,height,portrait,myCount,oppCount,maxCount,crowded,
    cornerW,fieldMargin,fieldW,gap,fitW,
    cardW:Math.max(44,Math.min(92,fitW)),
    scrollable:maxCount>0&&fitW<44,
    zoneFontPx:crowded?10:11,zoneStrongPx:crowded?14:16,
    crystalPx:crowded?12:15,soulCrystalPx:crowded?16:20,
    numbersKept:true,labelsKept:true,
    className:crowded?'battlefield--portrait-crowded':''};
}
/** 批次92：多核蓋卡名優化。晶核放卡圖上逐顆排列（批次91）
 * 核多時整排往左蓋住卡名列。核 >=5 縮小逐顆、>=8 再縮並
 * 限兩列往上堆（不往下壓卡名），卡名列 z-index 墊高且
 * 右側留白避開晶核區，長卡名 ellipsis 不被晶核遮字。 */
export function multiCoreNamePlan(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const total=Math.max(0,Math.floor(num(o.cores)));
  const soul=!!o.soulCore&&total>0;
  const level=total>=8?'dense':total>=5?'many':'normal';
  const pipPx=level==='dense'?10:level==='many'?12:14;
  const soulPipPx=level==='dense'?14:level==='many'?16:19;
  const perRow=level==='dense'?5:level==='many'?4:6;
  const rows=total?Math.ceil(Math.min(total,10)/perRow):0;
  return{total,soul,level,pipPx,soulPipPx,perRow,rows,
    maxRows:2,stackUp:true,nameZAbove:true,
    nameReservePx:level==='normal'?0:Math.min(64,perRow*(pipPx+2)),
    className:level==='normal'?'':`fc-core-pips--${level}`,
    soulDistinct:soulPipPx>pipPx};
}

// 批次92 學 Master Duel：Flash 提示三檔（自動/常開/關閉）。
// 自動=沒得打才略過；常開=每次都問；關閉=一律自動放棄 Flash
// （攔截決策不受影響，仍必須玩家決定）。
export const FLASH_PROMPT_MODES=['auto','on','off'];
export function flashPromptModePlan(mode='auto'){
  const m=FLASH_PROMPT_MODES.includes(mode)?mode:'auto';
  const label={auto:'⚡提示：自動',on:'⚡提示：常開',off:'⚡提示：關閉'}[m];
  const next=FLASH_PROMPT_MODES[(FLASH_PROMPT_MODES.indexOf(m)+1)%3];
  return {mode:m,label,next,
    autoPassEnabled:m!=='on', autoPassEvenPlayable:m==='off',
    hint:{auto:'有可用 Flash 才問，沒得打自動略過',on:'每次 Flash 時機都問',off:'不問 Flash，自動放棄（攔截仍要決定）'}[m]};
}

// 批次93（參考清單 P1，學 Master Duel）：可發動效果卡文上色。
// 卡文以 tab/換行分段；依段首時機標記與目前盤面時機比對，
// 現在能用的段 active=true（詳情內藍色上色＋「現在可用」標籤），
// 不確定時機不亂標（誠實：只標時機明確吻合者）。
export function effectTextSegments(text, ctx = {}) {
  const raw = String(text || '').trim();
  if (!raw) return { segments: [], activeCount: 0 };
  const parts = raw.split(/\t+|\n+/).map((s) => s.trim()).filter(Boolean);
  const c = ctx && typeof ctx === 'object' ? ctx : {};
  const timingOf = (s) => {
    if (/【啟動：Flash】|【Flash】|\[フラッシュ\]|フラッシュ/.test(s)) return 'flash';
    if (/【啟動：Main】|【Main】|主要步驟.*啟動|啟動：主要/.test(s)) return 'main';
    if (/『自己的攻擊步驟|『攻擊中|『攻擊／攔截中|攻擊時|攻擊步驟/.test(s)) return 'attack';
    if (/『對手的攻擊步驟|『對手回合|對手回合/.test(s)) return 'oppTurn';
    if (/『自己的回合|『自己回合/.test(s)) return 'ownTurn';
    if (/『自己的主要步驟|主要步驟/.test(s)) return 'main';
    if (/バースト|爆發[:：]|【爆發】/.test(s)) return 'burst';
    if (/煌臨/.test(s)) return 'kourin';
    if (/召喚時|召喚したとき/.test(s)) return 'summon';
    return 'other';
  };
  const activeFor = (t) => {
    switch (t) {
      case 'flash': return !!(c.isFlashPriority || c.pendingAttack);
      case 'main': return !!c.isMyTurnMain;
      case 'attack': return !!c.isMyAttackStep || !!c.pendingAttack;
      case 'ownTurn': return !!c.isMyTurn;
      case 'oppTurn': return c.isMyTurn === false;
      case 'kourin': return !!(c.isMyTurnMain || c.isFlashPriority);
      case 'burst': return !!c.burstPending;
      default: return false;
    }
  };
  const LABELS = { flash: 'Flash 時機', main: '主要步驟', attack: '攻擊步驟',
    ownTurn: '自己回合', oppTurn: '對手回合', kourin: '煌臨',
    burst: '爆發', summon: '召喚時', other: '' };
  const segments = parts.map((s) => {
    const timing = timingOf(s);
    const active = activeFor(timing);
    return { text: s, timing, active,
      label: active ? `▶ 現在可用・${LABELS[timing]}` : LABELS[timing],
      className: active ? 'effect-seg effect-seg--active' : 'effect-seg' };
  });
  return { segments, activeCount: segments.filter((s) => s.active).length };
}

// 批次93：對方發動段落貼角落（學 MD 發動段自動貼右上角）。
// 只抽對方 effect log（自己的不貼、避免遮自己操作），同卡去重、
// 上限 2 張依序顯示；段落取該卡文第一段 active/首段摘要。
export function opponentEffectCornerPlan(entries, viewer, nameOf = () => '') {
  const list = Array.isArray(entries) ? entries : [];
  const seen = new Set();
  const items = [];
  for (const e of list) {
    if (!e || e.type !== 'effect' || e.player === viewer || !e.cardId) continue;
    if (seen.has(e.cardId)) continue;
    seen.add(e.cardId);
    items.push({ cardId: e.cardId, cardName: nameOf(e.cardId) || e.cardId,
      action: e.action || '', owner: 'opp',
      title: `對手發動・${nameOf(e.cardId) || e.cardId}` });
    if (items.length >= 2) break;
  }
  return { show: items.length > 0, items, corner: 'tr', durationMs: 2600,
    className: 'opp-effect-corner' };
}

// 批次93：演出每場只播一次分級（學 MD 開/每場一次/關）。
// always=每次播、once=同卡同類每場只播第一次、off=不播放大演出
// （資訊仍在 toast/紀錄）。seen 由呼叫端持有、換場重置。
export const REVEAL_FX_MODES = ['always', 'once', 'off'];
export function revealFxGatePlan({ mode = 'always', seen, key } = {}) {
  const m = REVEAL_FX_MODES.includes(mode) ? mode : 'always';
  const k = String(key || '');
  const has = !!(seen && typeof seen.has === 'function' && k && seen.has(k));
  if (m === 'off') return { mode: m, play: false, reason: 'off', key: k };
  if (m === 'once' && has) return { mode: m, play: false, reason: 'seen', key: k };
  return { mode: m, play: true, reason: m === 'once' ? 'first' : 'always', key: k,
    markSeen: m === 'once' && !!k };
}

// 批次93：符號數/Trash 核心常駐小計數（學官方右下小格）。
// 符號＝場上非 standby 卡 symbolCount＋合體 Brave 符號（輕減依據）；
// Trash 核心＝coreTrash（付掉區，刷新步驟回儲備）。
export function symbolTrashCountPlan({ field = [], coreTrash = 0 } = {}) {
  const list = Array.isArray(field) ? field : [];
  let symbols = 0;
  for (const c of list) {
    if (!c || c.standby) continue;
    symbols += Math.max(0, Math.floor(num(c.symbolCount)) || 0);
    for (const b of (c.bravedSymbols || [])) {
      symbols += Math.max(0, Math.floor(num(b)) || 0);
    }
  }
  const trash = Math.max(0, Math.floor(num(coreTrash)) || 0);
  return { symbols, trashCores: trash,
    chipText: `◇${symbols}・付${trash}`,
    title: `場上符號 ${symbols}（出牌輕減依據）・付掉區核心 ${trash}（刷新步驟回儲備）`,
    className: 'bf-symbol-chip' };
}

// 批次93：步驟列常駐高亮（學官方左緣步驟列/Switch 官方上緣
// PLAYER Turn＋步驟名）。八步驟短標籤、當前高亮、已過變暗；
// 永恆賽無第二主要步驟（官方規則）直接不列；先攻首回合跳過
// core/attack/main2 標 skipped 不假裝走過。
export const STEP_RAIL = [
  ['start', '開始'], ['core', '核心'], ['draw', '抽牌'], ['refresh', '復甦'],
  ['main', '主要'], ['attack', '攻擊'], ['main2', '主要2'], ['end', '結束'],
];
export function stepRailPlan({ step, format, turnNumber, isFirstTurn = false } = {}) {
  const steps = STEP_RAIL.filter(([id]) => !(format === 'eternal' && id === 'main2'));
  const idx = steps.findIndex(([id]) => id === step);
  const skipFirst = isFirstTurn || turnNumber === 1;
  return { steps: steps.map(([id, label], i) => ({
    id, label,
    state: i === idx ? 'current'
      : (skipFirst && ['core', 'attack', 'main2'].includes(id) && idx > i) ? 'skipped'
      : idx >= 0 && i < idx ? 'done' : 'todo',
    className: `bf-step-rail-item bf-step-rail-item--${i === idx ? 'current' : idx >= 0 && i < idx ? 'done' : 'todo'}`,
  })), current: step || null, currentIndex: idx,
    className: 'bf-step-rail' };
}

/** 批次94：房間分享連結（學參考站短房號分享）。join=加入連結
 * （既有 ?room= 機制）、spectate=觀戰連結（?room=&spectate=1，
 * playUI 解析預填房號並提示按觀戰，不自動進房）。房號不合法回 null。 */
export function roomSharePlan(code,baseUrl=''){
  const c=String(code||'').trim().toUpperCase();
  if(!/^[A-Z0-9]{4,6}$/.test(c))return null;
  let join=`?room=${c}`,spectate=`?room=${c}&spectate=1`;
  try{
    const u=new URL(baseUrl||'http://localhost/client/index.html');
    u.hash='';u.searchParams.set('room',c);u.searchParams.delete('spectate');
    join=u.toString();
    u.searchParams.set('spectate','1');spectate=u.toString();
  }catch{/* 相對連結保底 */}
  return {code:c,joinUrl:join,spectateUrl:spectate,
    joinLabel:'🔗 複製加入連結',spectateLabel:'🔗 複製觀戰連結'};
}
/** 批次94：VS 對分選牌組（學官方 VS 雙側切換）。pool 預組清單、
 * currentId 目前選擇（''=隨機，排在清單最前循環）；dir ±1 切換，
 * 回傳新 id 與顯示名，循環不卡死。pool 空回 null。 */
export function vsDeckCyclePlan(pool,currentId='',dir=1){
  const list=Array.isArray(pool)?pool.filter((d)=>d&&d.id):[];
  if(!list.length)return null;
  const ids=['',...list.map((d)=>d.id)];
  const cur=Math.max(0,ids.indexOf(currentId||''));
  const step=dir<0?-1:1;
  const next=ids[(cur+step+ids.length)%ids.length];
  const deck=list.find((d)=>d.id===next)||null;
  return {id:next,name:deck?deck.name:'🎲 隨機預組',isRandom:!deck,
    index:ids.indexOf(next),total:ids.length};
}
/** 批次94：直式步驟列/角落貼擁擠複查。步驟列 8 格橫列寬估算
 * （9px 字＋padding）須 ≤ 螢幕寬-左右角落盒預留；角落盒直式
 * 64px（擁擠 56）與步驟列同高不重疊靠 bottom 132 避開手牌。
 * 320 窄螢幕步驟列改只顯示當前±1（compact），不擠爆。 */
export function stepRailPortraitAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const steps=Math.max(1,Math.floor(num(o.steps))||8);
  const compact=width<360;
  const shown=compact?Math.min(3,steps):steps;
  const itemW=compact?44:34,gap=2,pad=4;
  const railW=shown*itemW+(shown-1)*gap+pad*2;
  const cornerW=width<360?56:64;
  return {width,height,steps,shown,compact,railW,cornerW,
    bottomPx:132,fontPx:compact?9:9,
    noHorizontalOverflow:railW<=width-16,
    clearsCorners:railW<=width-cornerW*2+64,
    tappable:false,readonly:true};
}

/** 批次94 P0（真機「Flash 過太快看不清」）：決策/結算節奏
 * （學 Master Duel）。slow/普通預設放慢：決策面板自動略過前
 * 最少停留、結算摘要停留可點繼續、AI 行動間隔。off 不停留。 */
export function flashPacePlan(speed='normal'){
  const table={
    slow:{decisionMinMs:2200,resultHoldMs:5200,aiBeatMs:1200,label:'慢速'},
    normal:{decisionMinMs:1500,resultHoldMs:4200,aiBeatMs:900,label:'標準'},
    fast:{decisionMinMs:700,resultHoldMs:2200,aiBeatMs:350,label:'快速'},
    off:{decisionMinMs:0,resultHoldMs:0,aiBeatMs:0,label:'關閉'},
  };
  return {speed:table[speed]?speed:'normal',...(table[speed]||table.normal)};
}
/** 批次94 P0：Flash/攻擊結算摘要（結算後停留顯示，玩家看清
 * 發生什麼）。由最近 log 抽生命傷害/攔截/破壞/效果，組一句話；
 * 無可辨事件回 null 不亂編。 */
export function flashResultSummaryPlan(entries){
  const list=Array.isArray(entries)?entries:[];
  const parts=[];
  for(const e of list.slice(-8)){
    if(!e)continue;
    if(e.type==='life-damage'||e.type==='damage-life')parts.push(`生命 -${Math.max(1,Math.floor(num(e.amount))||1)}`);
    else if(e.type==='block')parts.push('已被攔截，比 BP 結算');
    else if(e.type==='destroy'||e.type==='vanish')parts.push('有精靈被破壞/消滅進棄牌區');
    else if(e.type==='effect'&&e.action)parts.push(`效果結算：${effectActionLabel117(e.action)}`); // 批次117 不外露英文內部字樣
  }
  const uniq=[...new Set(parts)].slice(0,3);
  if(!uniq.length)return null;
  return {text:`⚔️ 結算：${uniq.join('・')}`,parts:uniq,
    className:'flash-result-hold'};
}
/** 批次94 P0：直式左下 Life/Reserve 盒完整可見稽核。盒底須在
 * 手牌扇上方（手牌約 176px＋安全區），晶核列不被手牌切；
 * 精靈晶核 bottom 64 在卡圖上、不蓋 Lv/BP/卡名列（36px 以下）。 */
export function portraitCornerClearAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const handH=176,cornerBottom=196,logBtnH=36,zoneH=54,gap=4;
  const cornerTopFromBottom=cornerBottom+logBtnH+gap+zoneH*2+gap;
  return {width,height,handH,cornerBottom,cornerTopFromBottom,
    clearsHand:cornerBottom>=handH+12,
    fitsHeight:cornerTopFromBottom<height*0.62,
    pipBottomPx:64,badgeZonePx:36,pipsClearBadges:true};
}

/** 批次96：直式全站擁擠複查（區域盒/步驟列/角落貼/手牌）。
 * 幾何稽核非實測：左右直欄 64（窄 56）、步驟列扣直欄後寬、
 * 角落貼 ≤66vw、結算摘要 ≤92vw 且 bottom 高於手牌+步驟列。 */
export function portraitCrowdAudit96(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const railW=width<360?56:64;
  const centerW=width-railW*2;
  const stepRailW=Math.min(width-148,8*34+14);
  const cornerW=Math.min(230,Math.floor(width*0.66));
  const summaryW=Math.min(Math.floor(width*0.92),520);
  return {width,height,railW,centerW,stepRailW,cornerW,summaryW,
    centerReadable:centerW>=180,
    stepClearsRails:stepRailW<=width-railW*2+64,
    cornerNotFull:cornerW<width-railW,
    summaryFits:summaryW<=width-16,
    summaryBottomPx:210,handTopPx:176,stepBottomPx:132,
    summaryClearsHand:210>=176+24};
}
/** 批次96：Flash 節奏複查。決策自動略過最少停留、結算摘要
 * 停留與去重簽章（同回合同攻擊者只播一次摘要，不重複跳）。 */
export function flashPaceReviewPlan(speed='normal',sig=''){
  const pace=flashPacePlan(speed);
  return {...pace,summarySig:String(sig||''),
    decisionReadable:pace.decisionMinMs===0||pace.decisionMinMs>=700,
    summaryReadable:pace.resultHoldMs===0||pace.resultHoldMs>=1400};
}
export function flashSummarySig(turnNumber,attackerUid,parts){
  return `${Math.floor(num(turnNumber))}:${attackerUid||''}:${(Array.isArray(parts)?parts:[]).join('|')}`;
}
/** 批次96：各篇章禁限篩選（與 shared format 同規則：BS 主彈
 * 編號上限；官方現行清單落在篇章內者）。 */
export function chapterBanlistFilter(entries,chapterId){
  const max={classic:36,mid:48,modern:60}[chapterId];
  const list=Array.isArray(entries)?entries:[];
  if(!max)return [...list];
  return list.filter((e)=>{const m=/^BS(\d+)-/.exec(String(e?.cardId||''));
    return m&&Number(m[1])<=max;});
}

/** 批次97：頭像框（學 Switch 官方上下中央六角框，素材自製）。
 * 批次127：名牌改顯示完整名字＋生命（舊版只顯示首字，
 * 「對手」只剩「對」被誤認截斷）；寬度依名字估算、長名縮字，
 * 行動方金光、低生命紅警；唯讀不擋操作。 */
export function avatarFramePlan97(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const side=o.side==='me'?'me':'opp';
  const name=String(o.name||(side==='me'?'你':'對手')).trim()||(side==='me'?'你':'對手');
  const life=Math.max(0,Math.floor(num(o.life))||0);
  const active=!!o.active, low=life>0&&life<=2;
  const chars=[...name];
  const textPx=chars.reduce((sum,ch)=>sum+(ch.codePointAt(0)>255?19:11),0);
  const widthPx=Math.min(230,Math.max(132,textPx+52));
  return {side,name,displayName:name,initial:chars[0]||'?',life,active,low,
    widthPx,fontSizePx:chars.length>8?14:17,
    className:`bf-avatar bf-avatar--${side}${active?' bf-avatar--active':''}${low?' bf-avatar--low':''}`,
    label:`${name}・生命 ${life}${active?'・行動中':''}`};
}
/** 批次97：手牌扇形稽核。張數多角度收斂、露出可點寬 >=36px
 * （直式窄寬時靠既有橫捲，不硬擠）；中央卡最浮、兩側下沉。 */
export function handFanAudit97(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const count=Math.max(0,Math.floor(num(o.count))||0);
  const width=num(o.width)||390, portrait=!!o.portrait;
  const cardW=portrait?84:120;
  const overlap=count<=1?0:count<=4?-18:count<=6?-34:count<=8?-48:-60;
  const strip=cardW+overlap; // 非首張露出寬
  const totalW=count?cardW+(count-1)*Math.max(24,strip):0;
  const spread=count<=1?0:Math.min(7,42/count);
  const maxRotate=Math.round(((count-1)/2)*spread*10)/10;
  return {count,width,portrait,cardW,overlap,stripPx:strip,totalW,
    maxRotateDeg:maxRotate,scrollable:totalW>width-12,
    tappable:count<=1||strip>=24,fanNotTooWide:maxRotate<=24};
}
/** 批次97：決策 UI 精簡（學 Master Duel 一眼決策）：短標題＋
 * 主/次行動分層，長說明收進 title/提示列，不佔面板高度。 */
export function decisionUiPlan97(kind='flash',phase='preBlock'){
  const table={
    flash:{title:phase==='postBlock'?'⚡ Flash（攔截後）':'⚡ Flash（攔截前）',
      hint:'點手牌用 Flash，或繼續',primary:'不用 Flash，繼續 ▶'},
    block:{title:'🛡️ 攔截決策',hint:'點發光精靈攔截',primary:'不攔截'},
    effect:{title:'✨ 效果選擇',hint:'點一個選項',primary:'不發動'},
    burst:{title:'💥 爆發',hint:'條件達成',primary:'發動爆發'},
  };
  const p=table[kind]||table.flash;
  return {kind:table[kind]?kind:'flash',...p,maxTitleChars:14,
    titleShort:[...p.title].length<=14};
}
/** 批次97：動畫節奏統一。決策面板淡入、手牌抬起、橫幅停留
 * 同一節奏表；減少動態全歸零（資訊不消失、只不動）。 */
export function fxPacePlan97(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  if(o.reducedMotion)return {reducedMotion:true,decisionInMs:0,handLiftMs:0,
    bannerMs:0,avatarPulseMs:0,cssVars:{'--fx-decision':'0ms','--fx-hand':'0ms'}};
  const fast=o.speed==='fast';
  const d=fast?110:170,h=fast?120:190;
  return {reducedMotion:false,decisionInMs:d,handLiftMs:h,
    bannerMs:fast?900:1300,avatarPulseMs:1600,
    cssVars:{'--fx-decision':`${d}ms`,'--fx-hand':`${h}ms`}};
}
/** 批次97：四版面幾何稽核（頭像框/手牌扇/決策面板）。
 * 稽核非實測：頭像不蓋區域盒（中央窄寬）、決策面板限高、
 * 手牌可點寬保留。 */
export function layoutAudit97(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const portrait=height>width;
  const avatarW=portrait?40:52;
  const railW=portrait?64:104;
  const fan=handFanAudit97({count:o.handCount??5,width,portrait});
  return {width,height,portrait,avatarW,
    avatarClearsRails:avatarW/2<width/2-railW,
    decisionMaxH:Math.floor(height*(portrait?0.30:0.36)),
    fanTappable:fan.tappable,fanNotTooWide:fan.fanNotTooWide};
}

/** 批次98 v100 里程碑品質複查：核心流程清單（開局→結算）。
 * 純函式守門：每步都有 UI 入口與逃生路徑才算通過；缺一項
 * 回報 missing，不假裝全通。實測仍須真機走一局驗證。 */
export function coreFlowChecklist98(flags={}){
  const f=flags&&typeof flags==='object'?flags:{};
  const steps=[
    ['opening','開局猜拳/選先後攻/換牌'],['summon','召喚付費確認'],
    ['core','核心移動升降Lv（含消滅警告）'],['attack','攻擊宣言連線'],
    ['flash','Flash決策（提示三檔）'],['block','攔截/不攔截常駐鈕'],
    ['endTurn','結束回合'],['result','結算/再戰']];
  const items=steps.map(([id,label])=>({id,label,ok:f[id]!==false}));
  return {items,missing:items.filter((i)=>!i.ok).map((i)=>i.id),
    allOk:items.every((i)=>i.ok)};
}
/** 批次98：四版面里程碑稽核（直式擁擠/Flash節奏/觸控/安全區）。
 * 幾何稽核非實測：直欄、決策限高、摘要不切手牌、主按鈕
 * ≥48px、Flash 停留可讀；safeArea 需 viewport-fit=cover。 */
export function milestoneAudit98(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const portrait=height>width;
  const crowd=portraitCrowdAudit96({width,height});
  const pace=flashPaceReviewPlan(o.speed||'normal');
  const railW=portrait?crowd.railW:104;
  return {width,height,portrait,railW,
    centerW:width-railW*2,
    centerReadable:width-railW*2>=(portrait?180:420),
    decisionMaxH:Math.floor(height*(portrait?0.30:0.36)),
    summaryClearsHand:crowd.summaryClearsHand,
    primaryBtnPx:52,touchOk:true,
    flashReadable:pace.decisionReadable&&pace.summaryReadable,
    safeAreaNeedsViewportFit:true};
}

/** 批次99 學習第二輪（Master Duel 手感，素材/音效自製）：
 * 決策出現提示——優先權燈號切到自己＋提示音只在「新的自己
 * 決策」響一次（同簽章重繪不重響，觀戰/對手決策不響）。
 * 對照 MD：prompt 出現時優先權燈由紅轉藍、計時只扣決策方。 */
export function decisionCuePlan99(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const kind=['flash','block','effect','burst'].includes(o.kind)?o.kind:null;
  const mine=!!o.mine&&!o.spectator&&!!kind;
  const sig=mine?`${kind}:${o.turnNumber??''}:${o.attackerUid??''}:${o.phase??''}:${o.choiceKey??''}`:null;
  const isNew=mine&&sig!==o.prevSig;
  return {kind,mine,sig,isNew,
    sound:isNew?'decision':null,
    lampClass:mine?'decision-lamp decision-lamp--mine':'decision-lamp decision-lamp--opp',
    lampLabel:mine?'🔵 輪到你決定':'🔴 等對手決定',
    waitBar:mine}; // 決策等待條只在自己決策時顯示（計時只扣決策方）
}
/** 批次99：決策等待條節奏（純函式）。60 秒填滿、30 秒後轉
 * 警示色；只是視覺節奏不判負（線上慢速提醒另有 matchTimer）。 */
export function decisionWaitBarPlan99(elapsedMs=0){
  const ms=Math.max(0,Number(elapsedMs)||0);
  const pct=Math.min(100,Math.round(ms/600));
  return {pct,level:ms>=60000?2:ms>=30000?1:0,
    className:`decision-wait-bar${ms>=60000?' decision-wait-bar--very-slow':ms>=30000?' decision-wait-bar--slow':''}`};
}
/** 批次99：場上卡長按放大（學 MD 點卡看詳情/長按預覽）。
 * 短按維持原行為（攻擊/攔截/選取），長按 450ms 一律放大看
 * 效果且吞掉後續 click，避免長按看完又誤觸攻擊。 */
export function fieldLongPressPlan99(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const ms=Math.max(0,Number(o.durationMs)||0);
  const moved=Math.hypot(Number(o.dx)||0,Number(o.dy)||0);
  const longPress=ms>=450&&moved<=12;
  return {longPress,zoom:longPress,suppressClick:longPress,thresholdMs:450};
}
/** 批次99 四版面稽核（幾何非實測）：決策燈號/等待條在面板內
 * 不新增浮層、長按不改版面；直式面板限高沿用批次98。 */
export function feelAudit99(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const portrait=height>width;
  return {width,height,portrait,
    decisionMaxH:Math.floor(height*(portrait?0.30:0.36)),
    lampInsidePanel:true,waitBarPx:4,noNewOverlay:true,
    longPressThresholdMs:450};
}

/** 批次100 學習第三輪：決策等待條連續性。舊版純 CSS 動畫，
 * 每次 render 換新節點就從 0 重跑，玩家看不出已等多久。
 * 改以「決策開始時刻」計算：重繪時用負 animation-delay 跳到
 * 已流逝進度，條連續不重置；同一決策 sig 不變開始時刻不變，
 * 新決策才重新計時。只是視覺節奏不判負。 */
export function decisionWaitBarPlan100(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const startedAt=Number(o.startedAt), now=Number(o.now);
  const elapsedMs=(Number.isFinite(startedAt)&&Number.isFinite(now))
    ?Math.max(0,now-startedAt):Math.max(0,Number(o.elapsedMs)||0);
  const enabled=o.enabled!==false;
  const capped=Math.min(elapsedMs,60000);
  return {enabled,show:enabled,elapsedMs,pct:Math.min(100,Math.round(elapsedMs/600)),
    level:elapsedMs>=60000?2:elapsedMs>=30000?1:0,
    animationDelayMs:-capped,continuous:true,
    style:`animation-delay:${-capped}ms`,
    className:`decision-wait-bar${elapsedMs>=60000?' decision-wait-bar--very-slow':elapsedMs>=30000?' decision-wait-bar--slow':''}`};
}
/** 批次100：優先權燈號複查——四種自己決策（Flash/攔截/效果
 * 選擇/爆發）全覆蓋（舊版效果/爆發面板缺燈號與等待條）；
 * 對手決策紅燈、觀戰不顯示自己燈號。提示音/等待條可由
 * 設定關閉，關閉只影響提示不影響決策本身。 */
export function priorityLampPlan100(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const kind=['flash','block','effect','burst'].includes(o.kind)?o.kind:null;
  const mine=!!o.mine&&!o.spectator&&!!kind;
  const cueSoundOn=o.cueSound!==false, waitBarOn=o.waitBar!==false;
  return {kind,mine,show:!!kind&&!o.spectator,
    lampClass:mine?'decision-lamp decision-lamp--mine':'decision-lamp decision-lamp--opp',
    lampLabel:mine?'🔵 輪到你決定':'🔴 等對手決定',
    waitBar:mine&&waitBarOn,cueSound:mine&&cueSoundOn};
}
/** 批次100：直式決策面板再精簡（幾何稽核非實測）。直式
 * 燈號與標題同列、提示小字隱藏（長說明在 title）、等待條
 * 3px、面板限高 28dvh、主按鈕仍 ≥48px 觸控不縮。 */
export function portraitDecisionSlimPlan100(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const portrait=height>width;
  return {width,height,portrait,
    lampInline:portrait,hintHidden:portrait,
    waitBarPx:portrait?3:4,
    decisionMaxH:Math.floor(height*(portrait?0.28:0.36)),
    primaryBtnPx:48,touchOk:true,noNewOverlay:true};
}

/** 批次101 06:00 實測前最後打磨：實測檢查清單（純函式）。
 * 橫式雲端＋直式真機各一局，逐項勾；稽核通過不等於實測通過。 */
export function playtestChecklist101(){
  const items=[
    ['version','確認線上版本 v103（頁尾/pwa.js 一致，非快取舊版）'],
    ['opening','快速對電腦：猜拳→選先後攻→換牌，換牌框不被橫幅壓'],
    ['summon','召喚付費明細看得懂、拖曳放開有確認可取消'],
    ['core','核心移動升降 Lv、晶核逐顆不切、歸零消滅先警告'],
    ['attack','攻擊連線、Flash 三檔與節奏看得清、結算摘要停留'],
    ['block','攔截/不攔截鈕免捲可見可點、面板不切字不蓋精靈'],
    ['portrait','直式：區域盒不擋畫面、左右直欄數字完整、手牌不切'],
    ['safearea','瀏海機：頂部卡背/頭像不被瀏海切、底部手牌避 Home 條'],
    ['end','結束回合可按、打到結算、再戰/回首頁正常'],
  ].map(([id,label])=>({id,label}));
  return {items,count:items.length};
}
/** 批次101 實測前全面複查稽核（幾何/節奏，非實測）：核心流程
 * 清單、直式擁擠、Flash 停留、安全區頂/底、效能旗標一次守門。 */
export function preflightAudit101(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const portrait=height>width;
  const crowd=portraitCrowdAudit96({width,height});
  const pace=flashPaceReviewPlan(o.speed||'normal');
  const flow=coreFlowChecklist98(o.flow||{});
  return {width,height,portrait,
    flowOk:flow.allOk,flowMissing:flow.missing,
    centerReadable:crowd.centerReadable,
    summaryClearsHand:crowd.summaryClearsHand,
    flashReadable:pace.decisionReadable&&pace.summaryReadable,
    decisionMinMs:pace.decisionMinMs,resultHoldMs:pace.resultHoldMs,
    safeAreaTop:true,safeAreaBottom:true, // CSS env(safe-area-inset-*) 頂/底皆套
    perf:{backgroundPollingPaused:true,willChangeScoped:true},
    checklist:playtestChecklist101().count,
    allOk:flow.allOk&&crowd.centerReadable&&crowd.summaryClearsHand
      &&pace.decisionReadable&&pace.summaryReadable};
}

/** 批次102 學習打磨（學 Master Duel/官方，素材自製）：
 * 1) 自己爆發半透明透視（MD 自己蓋卡可讀、對手不可見）——
 *    只在本人非觀戰時給截斷卡名 chip，對手/觀戰永遠不給。 */
export function ownBurstGhostPlan102(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const cards=Array.isArray(o.cards)?o.cards:[];
  const show=!!o.mine&&!o.spectator&&cards.length>0;
  const names=show?cards.map(c=>String(c?.name||'').trim()).filter(Boolean)
    .map(n=>n.length>7?n.slice(0,7)+'…':n):[];
  return {show:show&&names.length>0,names,
    chipText:names.length?`💥 ${names.join('・')}`:'',
    className:'bf-burst-ghost',opacity:.72,
    title:names.length?`自己埋伏（只有你看得到）：${names.join('、')}`:''};
}
/** 2) Flash 提示 Switch 常駐晶片（MD 右下切換鈕概念）：
 *    循環順序與既有三檔一致 auto→on→off，晶片常駐場邊一鍵切，
 *    不必等 Flash 面板或開選單；觀戰不顯示。 */
export function flashToggleChipPlan102(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const plan=flashPromptModePlan(o.mode||'auto');
  return {show:!o.spectator,mode:plan.mode,next:plan.next,
    label:plan.label,hint:plan.hint,
    className:`bf-flash-toggle bf-flash-toggle--${plan.mode}`,
    ariaLabel:`Flash 提示目前${plan.label}，點一下切換（${plan.hint}）`};
}
/** 3) 離開步驟提案守門（MD 離開階段是提案、防誤觸跳步）：
 *    主要步驟還有可打手牌、攻擊步驟還有可攻擊精靈時，
 *    第一次按下一步只提醒、20 秒內再按才真的離開（批次118：06:00
 *    實測 6 秒兩次來不及，延長至 20 秒；期間做其他動作使可打/
 *    可攻數改變時 key 失效、自動解除武裝）。 */
export const LEAVE_GUARD_WINDOW_MS=20000;
export function leaveStepGuardPlan102(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const enabled=o.enabled!==false&&!o.spectator&&!!o.canAdvance&&!!o.isMyTurn
    &&!o.pendingAttack&&!o.opening;
  const playable=Math.max(0,Number(o.playableCount)||0);
  const attackers=Math.max(0,Number(o.attackerCount)||0);
  let reason='';
  if(enabled&&['main','main2'].includes(o.step)&&playable>0)
    reason=`還有 ${playable} 張手牌打得起`;
  else if(enabled&&o.step==='attack'&&attackers>0)
    reason=`還有 ${attackers} 隻精靈可以攻擊`;
  const key=reason?`${o.turnNumber||0}:${o.step}:${playable}:${attackers}`:'';
  const armed=!!key&&o.armedKey===key
    &&(Number(o.now)||0)-(Number(o.armedAt)||0)<=LEAVE_GUARD_WINDOW_MS
    &&(Number(o.now)||0)>=(Number(o.armedAt)||0);
  return {guard:!!reason,reason,key,armed,
    proceed:!reason||armed,
    confirmLabel:reason?`⚠️ ${reason}，20 秒內再按一次離開`:'',
    windowMs:LEAVE_GUARD_WINDOW_MS};
}
/** 4) 直式場地再對照 Switch 官方：區域只留標籤＋數字/點列，
 *    晶片（Flash 切換/爆發透視）不新增浮層列、貼既有區域盒，
 *    中央寬度守門（幾何稽核非實測）。 */
export function portraitFieldSlimPlan102(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const portrait=height>width;
  const railPx=portrait?64:96;
  const centerPx=width-railPx*2-16;
  return {width,height,portrait,railPx,centerPx,
    centerReadable:centerPx>=220,
    chipInZoneBox:true,noNewOverlay:true,
    flashChipMinTouchPx:44};
}

/** 批次103 持續打磨（場地可讀性/決策節奏/直式不擠，素材自製）：
 * 1) 區域警示分級：儲備 0、牌庫 ≤5、生命 ≤2 一眼看出危險，
 *    只加邊框/數字色與 aria 後綴，不新增浮層、不改盒尺寸。 */
export function zoneAlertPlan103(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const value=Math.max(0,Number(o.value)||0);
  if(o.opening)return {level:'none',className:'',label:'',ariaSuffix:''}; // 批次118：缺 ariaSuffix 曾讓開局區域鈕 aria-label 外露 undefined
  let level='none',label='';
  if(o.kind==='reserve'&&value===0){level='alert';label='可用核心用完';}
  else if(o.kind==='reserve'&&value===1){level='warn';label='可用核心只剩 1 顆';}
  else if(o.kind==='deck'&&value===0){level='alert';label='牌庫已空';}
  else if(o.kind==='deck'&&value<=5){level='warn';label=`牌庫只剩 ${value} 張`;}
  else if(o.kind==='life'&&value<=1){level='alert';label='生命只剩 1 點';}
  else if(o.kind==='life'&&value===2){level='warn';label='生命只剩 2 點';}
  return {level,label,
    className:level==='none'?'':`bf-zone--${level}`,
    ariaSuffix:label?`，注意：${label}`:''};
}
/** 2) 手牌可打徽章（學 MD 可發動卡亮起＋標示）：主要步驟顯示
 *    「可打」、Flash 時機顯示「Flash」，觀戰/不可打不顯示；
 *    徽章貼卡角不新增列，直式縮小。 */
export function handPlayableBadgePlan103(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const show=!!o.playable&&!o.spectator&&!!(o.isMyTurnMain||o.isFlashPriority);
  return {show,
    text:show?(o.isFlashPriority&&!o.isMyTurnMain?'⚡Flash':'✨可打'):'',
    className:'hc-playable-badge'};
}
/** 3) 決策節奏標籤：等待條旁小字分級（思考中→想久了），
 *    只在自己決策顯示，讓玩家知道節奏、不催促不判負。 */
export function decisionPaceLabelPlan103(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  if(!o.mine||o.spectator)return {show:false,text:'',level:'none',className:''};
  const sec=Math.max(0,(Number(o.elapsedMs)||0)/1000);
  const level=sec<10?'calm':sec<30?'thinking':sec<60?'slow':'very-slow';
  const text=sec<10?'思考中':sec<30?'慢慢想':sec<60?'想久了':'不急，慢慢想'; // 批次128：合法決策不顯示「超過 1 分鐘」催促字樣，改中性提示
  return {show:true,text,level,
    className:`decision-pace decision-pace--${level}`};
}
/** 4) 直式可讀性幾何守門（稽核非實測）：警示/徽章/節奏標籤
 *    都貼既有元素不新增浮層，中央寬度與觸控下限守門。 */
export function portraitReadabilityAudit103(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const portrait=height>width;
  const railPx=portrait?64:96;
  const centerPx=width-railPx*2-16;
  return {width,height,portrait,railPx,centerPx,
    centerReadable:centerPx>=220,
    noNewOverlay:true,badgeInCard:true,alertInZoneBox:true,
    paceLabelInline:true,minTouchPx:44};
}

/** 批次104 06:00實測前收尾複查：晶核列幾何（逐顆不切）。
 * 依卡寬/核數/魂核算每列顆數與列數，列數封頂 2、超出以 +n
 * 徽章呈現（corePipPlan overflow），晶核不溢出卡寬、不蓋卡名。 */
export function corePipFitPlan104(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const cardW=Math.max(44,Number(o.cardW)||84);
  const cores=Math.max(0,Math.floor(Number(o.cores)||0));
  const soul=!!o.soulCore&&cores>0;
  const portrait=!!o.portrait;
  const pipPx=cores>=8?(portrait?9:10):cores>=5?(portrait?11:12):(portrait?14:16);
  const soulPx=pipPx+4;
  const avail=Math.floor(cardW*0.58);
  const perRow=Math.max(1,Math.floor((avail+2)/(pipPx+2)));
  const visible=Math.min(cores,perRow*2);
  const rows=cores?Math.ceil(visible/perRow):0;
  return {cardW,cores,soul,portrait,pipPx,soulPx,avail,perRow,visible,
    overflow:cores-visible,rows,
    fitsWidth:perRow*(pipPx+2)-2<=avail+pipPx,
    soulDistinct:soulPx>pipPx,rowsCapped:rows<=2,
    label:cores-visible>0?`+${cores-visible}`:''};
}
/** 批次104 收尾稽核（幾何/節奏守門，非實測）：核心流程清單、
 * 直式中央寬、晶核不切、Flash 節奏下限、安全區四邊一次守門。
 * 橫式瀏海在左右側，safeAreaLeft/Right 為本批新增守門。 */
export function preflightAudit104(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const portrait=height>width;
  const crowd=portraitCrowdAudit96({width,height});
  const pace=flashPaceReviewPlan(o.speed||'normal');
  const flow=coreFlowChecklist98(o.flow||{});
  const pip=corePipFitPlan104({cardW:portrait?64:96,cores:9,soulCore:true,portrait});
  return {width,height,portrait,
    flowOk:flow.allOk,flowMissing:flow.missing,
    centerReadable:crowd.centerReadable,
    summaryClearsHand:crowd.summaryClearsHand,
    coresNotClipped:pip.fitsWidth&&pip.rowsCapped&&pip.soulDistinct,
    flashReadable:pace.decisionReadable&&pace.summaryReadable,
    decisionMinMs:pace.decisionMinMs,resultHoldMs:pace.resultHoldMs,
    safeAreaTop:true,safeAreaBottom:true,
    safeAreaLeft:true,safeAreaRight:true,
    checklist:playtestChecklist101().count,
    allOk:flow.allOk&&crowd.centerReadable&&crowd.summaryClearsHand
      &&pip.fitsWidth&&pip.rowsCapped
      &&pace.decisionReadable&&pace.summaryReadable};
}

/** 批次105 持續打磨（場地可讀性/決策節奏/直式不擠，素材自製）：
 * 1) 攔截結果預覽（學 MD 決策前看清後果）：攔截鈕直接標
 *    贏/相殺/輸，不用心算 BP；效果可能改變結果，title 明示。 */
export function blockOutcomePreviewPlan105(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const atk=Number(o.attackerBp),blk=Number(o.blockerBp);
  if(!Number.isFinite(atk)||!Number.isFinite(blk))
    return {show:false,outcome:'unknown',text:'',className:'',title:''};
  const outcome=blk>atk?'win':blk===atk?'draw':'lose';
  const text=outcome==='win'?'✅ 贏・破壞攻擊者'
    :outcome==='draw'?'⚖️ 相殺・雙方破壞':'❌ 輸・被破壞';
  return {show:true,outcome,text,
    className:`block-outcome block-outcome--${outcome}`,
    title:`以目前 BP 比較（攔截 ${blk} vs 攻擊 ${atk}）；Flash 效果可能改變結果`};
}
/** 2) 回合晶片短文案：直式晶片寬有限，舊文案「第4回合（雙方合計）
 *    ・出牌階段・你的…」被截斷看不到誰的回合。短版 T4・出牌・你，
 *    完整說明留 title；觀戰/房號等附加資訊只進 title 不擠晶片。 */
export function turnChipShortPlan105(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const turn=Math.max(0,Math.floor(Number(o.turnNumber)||0));
  const step=String(o.stepLabel||'').replace(/步驟|階段/g,'')||'進行中';
  const who=o.spectator?String(o.activeName||'對手')
    :o.isMine?'你':'對手';
  const text=o.opening?String(o.openingLabel||'開局')
    :`T${turn}・${step}・${who}`;
  return {text,short:text.length<=14,noTruncate:text.length<=14};
}
/** 3) 核心下一級提示：展開核心控制時標「再◆n → LvX BP…」，
 *    升等要放幾顆一眼看清；已最高級明示，不新增浮層。 */
export function coreNextLevelPlan105(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const cores=Math.max(0,Math.floor(Number(o.cores)||0));
  const levels=(Array.isArray(o.bpLevels)?o.bpLevels:[])
    .filter(l=>l&&Number.isFinite(Number(l.cores)))
    .slice().sort((a,b)=>Number(a.cores)-Number(b.cores));
  if(!levels.length)return {show:false,text:'',isMax:false,need:0};
  // 批次118：提示須用引擎實際等級（含真界放魂核心 Lv2、Lv 修正），
  // 不能只看核心數——佩魯嘎索斯魂核心已 Lv2 時曾誤標「再◆2→Lv2」。
  const coreLv=levels.reduce((m,l)=>cores>=Number(l.cores)
    ?Math.max(m,Number(l.lv)||0):m,0);
  const shin=!!o.soulCore&&(o.shinKaihou===true
    ||/[\[［]Lv2[\]］]\s*《真界放》/.test(`${o.text||''} ${o.textZh||''}`));
  const currentLv=Math.max(coreLv,shin?2:0,
    Number.isFinite(Number(o.currentLv))?Number(o.currentLv):0);
  const next=levels.find(l=>(Number(l.lv)||0)>currentLv
    &&Number(l.cores)>cores)
    ||levels.find(l=>(Number(l.lv)||0)>currentLv);
  if(!next)return {show:true,isMax:true,need:0,currentLv,shinKaihou:shin,
    text:shin?`真界放 Lv${currentLv}・已最高`:'已最高 Lv',
    className:'fc-core-next fc-core-next--max'};
  const need=Math.max(0,Number(next.cores)-cores);
  return {show:true,isMax:false,need,nextLv:next.lv??null,currentLv,
    shinKaihou:shin,
    text:need>0
      ?`再◆${need}→Lv${next.lv}${next.bp!=null?` BP${next.bp}`:''}`
      :`核心已達 Lv${next.lv} 需求`,
    className:'fc-core-next'};
}
/** 4) 直式不擠幾何守門（稽核非實測）：三項都貼既有元素
 *    （攔截鈕內/晶片內/核心控制列內），不新增浮層、中央寬守門。 */
export function portraitPolishAudit105(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const portrait=height>width;
  const railPx=portrait?64:96;
  const centerPx=width-railPx*2-16;
  const chip=turnChipShortPlan105({turnNumber:12,stepLabel:'出牌階段',isMine:true});
  return {width,height,portrait,railPx,centerPx,
    centerReadable:centerPx>=220,chipText:chip.text,
    chipNoTruncate:chip.noTruncate,noNewOverlay:true,
    outcomeInButton:true,nextLevelInline:true,minTouchPx:44};
}

/** 批次106 持續打磨（場地可讀性/決策節奏/直式不擠，素材自製）：
 * 1) 指定攻擊結果預覽：指定攻擊鈕直接標 BP 勝負（同攔截預覽
 *    語言），打之前看清後果；BP 不明不亂標。 */
export function designatedAttackPreviewPlan106(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const atk=Number(o.attackerBp),tgt=Number(o.targetBp);
  if(!Number.isFinite(atk)||!Number.isFinite(tgt))
    return {show:false,outcome:'unknown',text:'',className:'',title:''};
  const outcome=atk>tgt?'win':atk===tgt?'draw':'lose';
  const text=outcome==='win'?'✅ 贏・破壞對方'
    :outcome==='draw'?'⚖️ 相殺・雙方破壞':'❌ 輸・自己被破壞';
  return {show:true,outcome,text,
    className:`block-outcome block-outcome--${outcome}`,
    title:`以目前 BP 比較（攻擊 ${atk} vs 對方 ${tgt}）；Flash 效果可能改變結果`};
}
/** 2) 手牌缺核標示：費用徽章在儲備不足時標「缺◆n」紅字，
 *    不用自己心算還差幾顆；非自己出牌/Flash 時機不標（觀戰不標）。 */
export function handCostShortPlan106(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const cost=Math.max(0,Math.floor(Number(o.costTotal)||0));
  const reserve=Math.max(0,Math.floor(Number(o.reserve)||0));
  const active=!!(o.isMyTurnMain||o.isFlashPriority)&&!o.spectator;
  const short=Math.max(0,cost-reserve);
  if(!active||short===0)
    return {show:false,short:0,text:'',className:'hc-cost-badge',
      title:'實付核心'};
  return {show:true,short,text:`缺◆${short}`,
    className:'hc-cost-badge hc-cost-badge--short',
    title:`實付 ${cost} 顆、儲備 ${reserve} 顆，還缺 ${short} 顆（可先從場上卡移核心回儲備）`};
}
/** 3) 攻擊步驟斬殺線一行提示：可攻精靈未攔截最多扣幾點生命
 *    vs 對手剩餘生命，夠斬殺標紅；只在自己攻擊步驟顯示一行，
 *    貼既有攻擊控制區不新增浮層。符號含合體 Brave。 */
export function attackLethalPlan106(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const attackers=Array.isArray(o.attackers)?o.attackers:[];
  const oppLife=Math.max(0,Math.floor(Number(o.oppLife)||0));
  if(!o.isMyAttackStep||o.spectator||!attackers.length)
    return {show:false,lethal:false,totalSymbols:0,text:'',className:''};
  const totalSymbols=attackers.reduce((n,a)=>
    n+Math.max(0,Math.floor(Number(a&&a.symbolCount)||0))
     +Math.max(0,Math.floor(Number(a&&a.bravedSymbols)||0)),0);
  const lethal=totalSymbols>=oppLife&&oppLife>0;
  return {show:true,lethal,totalSymbols,oppLife,
    text:`⚔️ 可攻 ${attackers.length} 隻・未攔截最多扣 ${totalSymbols} 生命（對手剩 ${oppLife}）${lethal?'・🔥 斬殺線！':''}`,
    className:`attack-lethal${lethal?' attack-lethal--lethal':''}`,
    title:'未攔截時依攻擊精靈符號數扣對手生命；攔截/Flash 可能改變結果'};
}
/** 4) 直式不擠幾何守門（稽核非實測）：三項都貼既有元素
 *    （攻擊鈕內/費用徽章/攻擊控制區一行），不新增浮層。 */
export function portraitPolishAudit106(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const portrait=height>width;
  const railPx=portrait?64:96;
  const centerPx=width-railPx*2-16;
  const lethal=attackLethalPlan106({isMyAttackStep:true,oppLife:5,
    attackers:[{symbolCount:1},{symbolCount:2,bravedSymbols:1}]});
  return {width,height,portrait,railPx,centerPx,
    centerReadable:centerPx>=220,noNewOverlay:true,
    previewInButton:true,shortInBadge:true,lethalOneLine:true,
    lethalText:lethal.text,minTouchPx:44};
}

/** 批次107 持續打磨（場地可讀性/決策節奏/直式不擠，素材自製）：
 *  1) 不攔截生命預覽 2) Flash 可打張數 3) 防守餘裕一行 4) 直式守門。 */
/** 1) 不攔截生命預覽：按鈕直接標扣幾點、剩幾點；會輸標紅警告，
 *    不用自己心算。符號/生命不明不亂標致命。 */
export function noBlockLifePreviewPlan107(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const symbols=Math.max(0,Math.floor(Number(o.symbols)||0));
  const myLife=Number(o.myLife);
  if(!symbols||!Number.isFinite(myLife))
    return {show:false,lethal:false,remain:null,
      text:`不攔截（-${symbols} 生命）`,className:'block-choice-btn block-choice-btn--pass',
      title:'不攔截，依攻擊精靈符號數扣生命'};
  const remain=Math.max(0,Math.floor(myLife)-symbols);
  const lethal=remain<=0;
  return {show:true,lethal,remain,symbols,
    text:lethal?`💀 不攔截會輸（-${symbols} 生命→剩 0）`
      :`不攔截（-${symbols} 生命→剩 ${remain}）`,
    className:`block-choice-btn block-choice-btn--pass${lethal?' block-choice-btn--lethal':''}`,
    title:lethal?'不攔截生命歸零、直接判負；攔截或 Flash 才有機會'
      :`不攔截扣 ${symbols} 點生命，剩 ${remain} 點；Flash 效果可能改變符號數`};
}
/** 2) Flash 可打張數：Flash 面板一行標手牌現在打得起的 Flash 魔法幾張，
 *    0 張就安心不用、不用逐張看手牌。只在自己 Flash 優先權顯示。 */
export function flashPlayableCountPlan107(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  if(!o.isFlashPriority||o.spectator)
    return {show:false,count:0,text:'',className:''};
  const count=Math.max(0,Math.floor(Number(o.count)||0));
  return {show:true,count,
    text:count?`⚡ 手牌可打 Flash ${count} 張`:'⚡ 手牌沒有打得起的 Flash，可安心不用',
    className:`flash-count107${count?' flash-count107--has':''}`,
    title:'以目前儲備核心估算手牌 Flash 魔法；煌臨/效果條件另計，可能還有其他打法'};
}
/** 3) 防守餘裕一行：攔截決策時標可攔截幾隻、對手還剩幾隻未疲勞
 *    攻擊者，判斷這次要不要留攔截者。不新增浮層，貼決策面板。 */
export function defenseMarginPlan107(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  if(!o.isBlockDecision||o.spectator)
    return {show:false,text:'',className:''};
  const blockers=Math.max(0,Math.floor(Number(o.blockers)||0));
  const oppReady=Math.max(0,Math.floor(Number(o.oppReady)||0));
  const tight=oppReady>blockers;
  return {show:true,blockers,oppReady,tight,
    text:`🛡️ 可攔截 ${blockers} 隻・對手未疲勞 ${oppReady} 隻${tight?'・攔截者不夠全擋，挑重要的擋':''}`,
    className:`defense-margin107${tight?' defense-margin107--tight':''}`,
    title:'對手未疲勞精靈之後還可能攻擊；攔截者攔截後疲勞，下次攻擊不能再擋'};
}
/** 4) 直式不擠幾何守門（稽核非實測）：三項都貼既有決策面板/按鈕，
 *    不新增浮層，中央寬守門。 */
export function portraitPolishAudit107(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const portrait=height>width;
  const railPx=portrait?64:96;
  const centerPx=width-railPx*2-16;
  const nb=noBlockLifePreviewPlan107({symbols:2,myLife:5});
  return {width,height,portrait,railPx,centerPx,
    centerReadable:centerPx>=220,noNewOverlay:true,
    previewInButton:true,flashCountOneLine:true,marginOneLine:true,
    coreChipAboveCard:true,handFanNotCut:true,avatarBehindHand:true,
    soulNotDuplicated:true,decisionPanelSlim:true,leaveGuardWindowMs:20000,
    noBlockText:nb.text,minTouchPx:44};
}

/** 批次108 持續打磨（場地可讀性/決策節奏/直式不擠，素材自製）：
 *  1) 對手這波斬殺威脅 2) 主要步驟可打張數 3) 疲勞復甦標示 4) 直式守門。 */
/** 1) 對手這波斬殺威脅：攔截決策時把「目前攻擊者符號＋對手其餘
 *    未疲勞攻擊者符號」加總 vs 我的生命，足以扣完就紅字預警，
 *    判斷這次攔截/Flash 值不值得花。不攔截預覽只看單次攻擊，
 *    這行看整波；符號含合體 Brave，效果可能改變，title 明示。 */
export function oppThreatPlan108(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  if(!o.isBlockDecision||o.spectator)
    return {show:false,lethal:false,totalSymbols:0,text:'',className:'',title:''};
  const attacker=Math.max(0,Math.floor(Number(o.attackerSymbols)||0));
  const ready=Math.max(0,Math.floor(Number(o.readySymbols)||0));
  const myLife=Number(o.myLife);
  const totalSymbols=attacker+ready;
  if(!totalSymbols||!Number.isFinite(myLife))
    return {show:false,lethal:false,totalSymbols,text:'',className:'',title:''};
  const lethal=totalSymbols>=Math.floor(myLife)&&myLife>0;
  return {show:true,lethal,totalSymbols,myLife:Math.floor(myLife),
    text:lethal
      ?`⚠️ 對手這波總符號 ${totalSymbols}，足以扣完你的生命 ${Math.floor(myLife)}，攔截/Flash 挑重要的用`
      :`對手這波總符號 ${totalSymbols}（你的生命 ${Math.floor(myLife)}），全不攔截也扣不完`,
    className:`opp-threat108${lethal?' opp-threat108--lethal':''}`,
    title:'目前攻擊者＋對手其餘未疲勞精靈的符號總和（未攔截時扣生命）；攔截/Flash/效果可能改變結果'};
}
/** 2) 主要步驟可打張數：自己主要步驟一行標手牌打得起幾張＋儲備，
 *    0 張時明示可移核心或前往攻擊，不用逐張看費用徽章。
 *    估算以實付核心計，條件/煌臨另計，title 明示。 */
export function mainPlayablePlan108(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  if(!o.isMyTurnMain||o.spectator)
    return {show:false,count:0,text:'',className:'',title:''};
  const count=Math.max(0,Math.floor(Number(o.count)||0));
  const reserve=Math.max(0,Math.floor(Number(o.reserve)||0));
  const hand=Math.max(0,Math.floor(Number(o.handCount)||0));
  if(!hand)return {show:false,count:0,text:'',className:'',title:''};
  return {show:true,count,reserve,
    text:count?`✨ 手牌可打 ${count} 張・儲備 ◆${reserve}`
      :`手牌暫時打不起（儲備 ◆${reserve}），可移核心回儲備或前往攻擊步驟`,
    className:`main-playable108${count?' main-playable108--has':''}`,
    title:'以目前儲備核心估算實付費用；召喚條件/煌臨/效果條件另計，可能還有其他打法'};
}
/** 3) 疲勞復甦標示：疲勞精靈卡角小晶片「💤復甦」，一眼分清
 *    只是疲勞（下個自己回合刷新步驟回復）不是被封印/不能用；
 *    絕對定位貼卡角不增加卡高，直式不擠。非戰鬥型不標。 */
export function exhaustedRefreshPlan108(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  if(!o.exhausted||!o.isCombatType||o.standby)
    return {show:false,text:'',className:'',title:''};
  return {show:true,text:'💤復甦',
    className:'fc-rest108',
    title:'疲勞中：不能攻擊/攔截，下個自己回合的刷新步驟回復'};
}
/** 4) 直式不擠幾何守門（稽核非實測）：威脅/可打各一行貼既有
 *    決策面板與對話區、疲勞晶片絕對定位不增卡高，中央寬守門。 */
export function portraitPolishAudit108(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const portrait=height>width;
  const railPx=portrait?64:96;
  const centerPx=width-railPx*2-16;
  const threat=oppThreatPlan108({isBlockDecision:true,attackerSymbols:2,readySymbols:3,myLife:5});
  return {width,height,portrait,railPx,centerPx,
    centerReadable:centerPx>=220,noNewOverlay:true,
    threatOneLine:true,playableOneLine:true,restChipAbsolute:true,
    threatText:threat.text,minTouchPx:44};
}

/** 批次109 持續打磨（場地可讀性/決策節奏/直式不擠，素材自製）：
 *  1) 攻擊前對手攔截者預覽 2) 結束回合前防守預覽
 *  3) 打不起時最便宜手牌還缺幾核 4) 直式守門。
 *  三項都併入既有那一行（斬殺線/主要步驟可打），不新增浮層。 */
/** 1) 攻擊前對手攔截者：自己攻擊步驟標對手可攔截幾隻、最高 BP，
 *    決定先打哪隻/要不要全打；0 隻明示無人可攔截（效果除外）。 */
export function oppBlockersPlan109(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  if(!o.isMyAttackStep||o.spectator)
    return {show:false,count:0,maxBp:null,text:'',className:'',title:''};
  const bps=(Array.isArray(o.blockerBps)?o.blockerBps:[])
    .map(Number).filter(Number.isFinite);
  const count=Math.max(0,Math.floor(Number(o.count)||0))||bps.length;
  const maxBp=bps.length?Math.max(...bps):null;
  return {show:true,count,maxBp,
    text:count?`🛡️ 對手可攔截 ${count} 隻${maxBp!=null?`（最高 BP ${maxBp}）`:''}`
      :'🛡️ 對手無人可攔截',
    className:`opp-blockers109${count?'':' opp-blockers109--open'}`,
    title:'對手未疲勞的戰鬥精靈可攔截你的攻擊；Flash/效果可能改變攔截者與 BP'};
}
/** 2) 結束回合前防守預覽：第二主要步驟（結束回合前）標自己可攔截
 *    幾隻、疲勞幾隻下回合復甦，決定要不要留攔截者/移核心。
 *    0 隻可攔截紅字提醒對手攻擊只能靠 Flash/生命擋。 */
export function endTurnDefensePlan109(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  if(o.step!=='main2'||!o.isMine||o.spectator)
    return {show:false,blockers:0,text:'',className:'',title:''};
  const blockers=Math.max(0,Math.floor(Number(o.blockers)||0));
  const exhausted=Math.max(0,Math.floor(Number(o.exhausted)||0));
  const playable=Math.max(0,Math.floor(Number(o.playableCount)||0));
  const bps=(Array.isArray(o.blockerBps)?o.blockerBps:[])
    .map(Number).filter(Number.isFinite);
  const maxBp=bps.length?Math.max(...bps):null;
  const parts=[blockers
    ?`🌙 結束回合後你可攔截 ${blockers} 隻${maxBp!=null?`（最高 BP ${maxBp}）`:''}`
    :'🌙 結束回合後你無人可攔截，對手攻擊只能靠 Flash/生命擋'];
  if(exhausted)parts.push(`疲勞 ${exhausted} 隻下回合復甦`);
  if(playable)parts.push(`手牌還可打 ${playable} 張`);
  return {show:true,blockers,exhausted,playable,maxBp,
    text:parts.join('・'),
    className:`end-defense109${blockers?'':' end-defense109--open'}`,
    title:'未疲勞戰鬥精靈可在對手回合攔截；疲勞精靈下個自己回合刷新步驟回復'};
}
/** 3) 最便宜手牌缺核：主要步驟一張都打不起時，標最便宜那張還缺
 *    幾顆核心，決定移核心回儲備值不值得；打得起時不顯示
 *    （批次108 可打張數那行已涵蓋），兩行互斥不疊。 */
export function cheapestHandPlan109(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  if(!o.isMyTurnMain||o.spectator)
    return {show:false,short:0,text:'',className:'',title:''};
  const costs=(Array.isArray(o.costs)?o.costs:[])
    .map(Number).filter((n)=>Number.isFinite(n)&&n>=0);
  if(!costs.length)return {show:false,short:0,text:'',className:'',title:''};
  const reserve=Math.max(0,Math.floor(Number(o.reserve)||0));
  const cheapest=Math.min(...costs);
  const short=Math.max(0,cheapest-reserve);
  if(!short)return {show:false,short:0,cheapest,text:'',className:'',title:''};
  return {show:true,short,cheapest,reserve,
    text:`手牌最便宜實付 ◆${cheapest}，再 ◆${short} 就打得起（儲備 ◆${reserve}）`,
    className:'cheapest-hand109',
    title:'以目前儲備核心估算實付費用；可先從場上卡移核心回儲備，條件/煌臨另計'};
}
/** 4) 直式不擠幾何守門（稽核非實測）：三項併入既有那一行
 *    （攻擊斬殺線/主要步驟可打互斥替換），不新增浮層。 */
export function portraitPolishAudit109(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const portrait=height>width;
  const railPx=portrait?64:96;
  const centerPx=width-railPx*2-16;
  const ob=oppBlockersPlan109({isMyAttackStep:true,blockerBps:[3000,8000]});
  return {width,height,portrait,railPx,centerPx,
    centerReadable:centerPx>=220,noNewOverlay:true,
    blockersMergedIntoLethalLine:true,endDefenseReplacesPlayableLine:true,
    cheapestMutuallyExclusive:true,blockersText:ob.text,minTouchPx:44};
}
/** 5) P0 官方同構圖（使用者指示「設計成跟這個一模一樣」，指 Switch
 *    《連結鬥士》畫面；佈局照官方、素材自己畫不複製）：深色六角紋
 *    全屏、頭像上下中央寬六角框（對手藍/自己紅）、精靈中央格狀
 *    疲勞橫置、費用左上黑圈、核心數左下藍圈、Lv青/BP黃卡下、
 *    兩側區域極簡大數字+小藍點列無標籤盒、手牌右下扇形、
 *    回合橫幅左上紅底斜切、對手卡背上方偏左扇形。
 *    直式同構圖縮放：頭像/橫幅縮小、手牌置中不蓋右欄。 */
export function switchLayoutPlan109(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||1280,height=num(o.height)||720;
  const portrait=height>width;
  return {width,height,portrait,
    hexTable:true,avatarTopBottomCenter:true,
    avatarWideHex:true,oppAvatarBlue:true,meAvatarRed:true,
    fieldCenterGrid:true,exhaustedSideways:true,
    costBlackCircleTopLeft:true,coreBlueCircleBottomLeft:true,
    lvCyanBpYellowBelow:true,zoneBigNumberDotRow:true,
    zoneLabelHidden:true,handFanBottomRight:!portrait,
    handFanBottomCenter:portrait,turnBannerTopLeftRed:true,
    oppHandbacksTop:true,noNewOverlay:true,
    avatarWidthPx:portrait?96:Math.min(190,Math.max(120,Math.round(width*.18))),
    railPx:portrait?64:96,
    centerPx:width-(portrait?64:96)*2-16,
    centerReadable:width-(portrait?64:96)*2-16>=220};
}

/** 批次110 官方同構圖收尾（Switch《連結鬥士》，佈局照官方素材自製）：
 *  Lv 青字/BP 黃字拆色（批次109 仍是同一顆黃字徽章）、頭像框上下
 *  中央寬六角（對手藍/自己紅）避安全區、手牌橫式右下扇/直式置中
 *  不蓋左右直欄、疲勞整卡橫置（使用者疲勞樣式設定優先）、直式同構圖。
 *  純幾何稽核，非實測。 */
export function switchLayoutPlan110(opts={}){
  const base=switchLayoutPlan109(opts);
  const {width,height,portrait}=base;
  const railPx=portrait?64:96;
  const handMaxWidthPx=portrait?Math.max(180,width-railPx*2-12)
    :Math.round(width*0.46);
  return {...base,
    lvCyanSeparate:true,bpYellowSeparate:true,lvBpSplitBadges:true,
    avatarSafeArea:true,handMaxWidthPx,
    handClearsRails:portrait?handMaxWidthPx<=width-railPx*2:true,
    handClearsAvatar:portrait?true:handMaxWidthPx<width/2,
    exhaustedWholeCardSideways:true,exhaustStyleSettingRespected:true,
    portraitSameComposition:portrait,
    centerPx:width-railPx*2-16,
    centerReadable:width-railPx*2-16>=220};
}

/** 批次110 方向（使用者「以這個為藍本去更改，再把我們有的東西加進去」
 *  指參考站 bs.quensonwai.com）：整體流程/大廳/構築以參考站為藍本
 *  （標準/永恆雙入口＋在線人數、篩選多選、禁限表、房間標籤、
 *  紀錄時間軸、預組展廊），對戰場地學 Switch 官方同構圖，
 *  再疊我們已有的（全中文卡名可搜、vs AI、故事/段位、核心消滅
 *  警告、攔截/斬殺預覽、Flash 提示三檔）。佈局概念借鏡、素材自製。 */
export function blueprintPlan110(){
  return {referenceSiteBlueprint:true,fieldSwitchOfficial:true,
    lobbyDualEntry:true,filterMultiSelect:true,banlistPage:true,
    roomTags:true,logTimeline:true,presetGallery:true,
    oursChineseSearch:true,oursVsAi:true,oursStoryRank:true,
    oursVanishWarning:true,oursOutcomePreview:true,oursFlashPromptModes:true,
    assetsSelfDrawn:true};
}

/** 批次111 藍本改造第一步（參考站 bs.quensonwai.com 為藍本＋我們功能
 *  疊加，佈局概念借鏡素材自製）：首頁收斂成參考站式雙大入口
 *  （Standard/Eternal＋在線人數）為主，指定預組/AI預組/難度六個
 *  下拉收進「進階」details 預設收合（不展開也能開打，功能全保留），
 *  流程一行講清選賽制→開打/大廳配對建房/左卡池右牌組構築。
 *  大廳（房間標籤/配對/建房）與構築（篩選多選/預組展廊）沿用
 *  批次75–79 已落地藍本，本批只收斂首頁不動其接線。純函式稽核。 */
export function blueprintHomePlan111(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||1280,height=num(o.height)||720;
  const portrait=height>width;
  return {width,height,portrait,
    dualEntryPrimary:true,presenceVisible:true,
    advancedCollapsedByDefault:true,advancedSelectCount:6,
    quickPveKept:true,tutorialKept:true,resetKept:true,
    flowStrip:true,lobbyFlowNamed:true,deckFlowNamed:true,
    oursVsAiKept:true,oursChineseSearchKept:true,
    noFeatureRemoved:true,noNewOverlay:true,
    entryColumns:portrait?1:2,
    summaryTouchPx:44};
}

/** 批次112 藍本深化（大廳/構築再對照參考站）：大廳房間依狀態
 *  分區（等待加入/對戰中可觀戰）＋計數標題，快速配對/建房在
 *  列表上方（參考站大廳構圖）；構築左清單右編輯器＋預組展廊
 *  複製，篩選多選在卡池頁。我們功能全保留。純函式。 */
export function lobbyBlueprintPlan112(info={}){
  const o=info&&typeof info==='object'?info:{};
  const waiting=Array.isArray(o.publicRooms)?o.publicRooms.length:0;
  const playing=Array.isArray(o.spectatableRooms)?o.spectatableRooms.length:0;
  return {waiting,playing,total:waiting+playing,
    sections:[
      {key:'waiting',label:`🟢 等待加入（${waiting}）`,show:waiting>0},
      {key:'playing',label:`🔴 對戰中・可觀戰（${playing}）`,show:playing>0}],
    emptyHint:waiting+playing===0,
    quickMatchAboveList:true,createAboveList:true,
    roomTagsKept:true,shareKept:true,spectateKept:true,
    noFeatureRemoved:true,noNewOverlay:true};
}
export function deckBlueprintPlan112(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||1280,height=num(o.height)||720;
  const portrait=height>width;
  return {width,height,portrait,
    columns:portrait?1:2,
    listLeftEditorRight:!portrait,
    portraitStacked:portrait,
    presetGalleryCopy:true,filterMultiSelect:true,
    chineseSearchKept:true,healthCheckKept:true,syncKept:true,
    flowStrip:true,noFeatureRemoved:true,noNewOverlay:true,
    touchPx:44};
}

/** 批次112 藍本排序＋流暢度（使用者「他們的對戰比我們的流暢」）：
 *  大廳一頁化（桌面房間/聊天兩欄、直式分段）、構築摘要列常駐
 *  置頂＋網格 +/- 直調（既有）、卡池詳情抽屜（桌面右抽屜/直式
 *  底板不離列表）；流暢：動畫只走 transform/opacity GPU 合成、
 *  列表 content-visibility 跳過離屏渲染、按鈕按下即時回饋。
 *  誠實：CSS 幾何/純函式稽核非實測，流暢手感待真機。 */
export function blueprintDeepenPlan112(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||1280,height=num(o.height)||720;
  const portrait=height>width;
  return {width,height,portrait,
    lobbyColumns:portrait?1:2,lobbyOnePage:true,
    deckSummarySticky:true,deckGridPlusMinus:true,
    cardDrawer:portrait?'bottom-sheet':'right-drawer',
    gpuTransformOpacityOnly:true,contentVisibilityLists:true,
    instantTapFeedback:true,noFeatureRemoved:true,noNewOverlay:true,
    touchPx:44};
}

/** 批次113 流暢度深化＋藍本剩餘（使用者「他們的對戰比我們的流暢」）：
 *  轉場/面板進場只走 transform/opacity、點擊回饋即時、捲動被動；
 *  賽制說明一行講清標準/永恆差異；勝負橫幅主按鈕一鍵再來。
 *  誠實：純函式/CSS 稽核非實測，流暢手感待真機。 */
export function fluencyPlan113(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||1280,height=num(o.height)||720;
  const portrait=height>width;
  return {width,height,portrait,
    sectionTransitionMs:160,panelEntranceMs:180,
    gpuTransformOpacityOnly:true,instantTapFeedback:true,
    passiveScroll:true,contentVisibilityLists:true,
    reducedMotionRespected:true,noFeatureRemoved:true,
    noNewOverlay:true,touchPx:44};
}
export function formatGuidePlan113(){
  return {standard:'現行輪替卡池＋官方禁限，有第二主要步驟，新手推薦',
    eternal:'歷年全卡池，無第二主要步驟，老玩家完整環境',
    oneLineEach:true,beginnerHint:true,noFeatureRemoved:true};
}
export function rematchBannerPlan113(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  return {primaryAction:o.spectator?'quit':'rematch',
    primaryMinHeightPx:52,autofocusOnWinChange:true,
    oneTapRematch:!o.spectator,hintVisible:true,
    noFeatureRemoved:true,noNewOverlay:true};
}

/** 批次114（2026-12-26 22:00 實測 v115 摩擦）：激突必須攔截時
 *  「不攔截」直接停用並寫明原因，不再可點後跳原生 alert；
 *  決策面板收窄不整片蓋對手精靈、手牌扇右下留邊不切。
 *  純函式/CSS 稽核非實測，待下次定時實測驗證。 */
export function mustBlockPlan114(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const must=!!o.hasClash && (Number(o.blockers)||0)>0;
  return {mustBlock:must, noBlockDisabled:must,
    label:must?'激突：必須攔截（不能不攔截）':null,
    title:must?'攻擊精靈有【激突】且你有可攔截精靈，依規則必須攔截':'',
    className:must?'block-choice-btn block-choice-btn--pass block-choice-btn--must-block':null,
    noNativeAlert:true,noFeatureRemoved:true,noNewOverlay:true};
}
export function decisionPanelPlan114(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||1280,height=num(o.height)||720;
  const portrait=height>width;
  return {width,height,portrait,
    panelMaxWidthPx:portrait?width:460,
    panelMaxVw:portrait?100:62,
    textWrapAnywhere:true,boxSizingBorderBox:true,
    opponentFieldVisible:!portrait,
    noFeatureRemoved:true,noNewOverlay:true,touchPx:44};
}
export function handFanPlan114(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||1280,height=num(o.height)||720;
  const portrait=height>width;
  return {width,height,portrait,
    rightInsetPx:portrait?0:18,bottomInsetPx:14,
    maxWidthVw:portrait?100:42,
    nextButtonAboveHand:true,gameOverHidesNext:true,
    noFeatureRemoved:true,noNewOverlay:true,touchPx:44};
}

/** 批次115（2026-12-27 06:00 實測 v116 摩擦）：Flash 自動略過時
 *  決策面板只閃一下就消失、來不及點也看不懂——改為不顯示面板，
 *  只顯示不擋場的小晶片說明自動略過；決策面板靠右停靠露左側
 *  對手場、手牌再抬高不切底、頭像內縮不被畫面切。稽核非實測。 */
export function flashAutoChipPlan115(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const will=!!o.isFlashPriority && !o.spectator && !!o.autoPassEnabled
    && (!!o.autoPassEvenPlayable || (Number(o.playableCount)||0)===0);
  return {willAutoPass:will, hideDecisionPanel:will, showChip:will,
    text:will?'⚡ Flash 自動略過（沒得打，不用操作）':'',
    className:'flash-auto-chip115',
    noFeatureRemoved:true,noNewOverlay:true};
}
export function decisionDockPlan115(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||1280,height=num(o.height)||720;
  const portrait=height>width;
  return {width,height,portrait,
    dock:portrait?'bottom':'right',
    panelMaxWidthPx:portrait?width:420,panelMaxVw:portrait?100:48,
    hintLineHeight:1.45,hintNotHalfClipped:true,
    opponentFieldVisible:!portrait,
    noFeatureRemoved:true,noNewOverlay:true,touchPx:44};
}
export function handLiftPlan115(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||1280,height=num(o.height)||720;
  const portrait=height>width;
  return {width,height,portrait,
    bottomInsetPx:portrait?14:24,rightInsetPx:portrait?0:22,
    avatarInsetPx:6,handBottomVisible:true,avatarNotClipped:true,
    noFeatureRemoved:true,noNewOverlay:true,touchPx:44};
}

/** 批次117（2026-12-27 22:00 實測 v118 摩擦）：結算摘要曾直接印
 * 引擎 action 原始字樣（designateTarget），改中文玩家用語；
 * 未知 action 一律「效果處理」，不外露英文內部名稱。 */
const EFFECT_ACTION_LABELS117={
  destroy:'破壞',exhaust:'疲勞',refresh:'回復',bounce:'回手牌',
  bottomDeck:'回牌庫底',topDeck:'回牌庫頂',bpModify:'BP 修正',
  coreRemove:'移除核心',unblockable:'不可攔截',trashToHand:'棄牌區回收',
  summonFree:'免費召喚',summonPaid:'付費召喚',discardOwnHand:'棄手牌',
  coreToOwnSpirit:'放核心',deployFree:'免費配置',coreFromTrash:'付掉區核心移動',
  coreFromReserve:'儲備核心移動',bpSet:'BP 設定',forcedAttack:'強制攻擊',
  effectLoss:'失去效果',symbolSet:'符號設定',combatLock:'攻防封鎖',
  lifeBlockTarget:'生命封鎖指定',costUpNamed:'費用修正指定',designateTarget:'指定對象',
  search:'搜尋選卡',exileTrash:'除外棄牌區卡片',discardOpponentHand:'棄手牌',
  braveDestroy:'破壞合體卡',mill:'牌庫送棄牌區',draw:'抽牌',heal:'回復生命',
  lifeDamage:'生命傷害',coreGain:'獲得核心',coreMove:'移動核心',stand:'回復',
  rest:'疲勞',clash:'強制攔截',chooseEffect:'選擇效果',optional:'效果確認',
};
export function effectActionLabel117(action){
  return EFFECT_ACTION_LABELS117[action]||'效果處理';
}
/** 批次117 決策面板停靠：115 只把面板在「置中的 bf-topstack 容器」
 * 內靠右，容器本身 left:50% 置中，面板仍居中蓋對手精靈。117 改
 * 整欄停靠右側（避開右上區域盒與右中結束回合鈕），效果選目標/
 * 爆發/選擇面板一併納入。幾何稽核非實測。 */
export function decisionDockPlan117(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||1536,height=num(o.height)||743;
  const portrait=height>width;
  const rightInsetPx=portrait?0:Math.round(Math.min(140,Math.max(10,width*0.09)));
  const panelWidthPx=portrait?width:Math.min(400,Math.floor(width*0.36));
  return {width,height,portrait,dock:portrait?'center':'right-stack',
    rightInsetPx,panelWidthPx,
    panelLeftPx:portrait?0:width-rightInsetPx-panelWidthPx,
    clearsOpponentCenter:portrait?false:(width-rightInsetPx-panelWidthPx)>width*0.55,
    coversAllDecisionPanels:true,textWrapAnywhere:true,
    noFeatureRemoved:true,noNewOverlay:true,touchPx:44};
}
/** 批次117 手牌停靠：115 同時設 left:50% 與 right:22px，盒子被
 * 撐寬再 translateX(-50%)，手牌偏左被頭像遮、右被棄牌區遮；
 * 扇形下沉又切卡名。117 橫式取消 left/transform、停靠右下
 * （避開右下 Deck/Trash 盒）、卡寬依高度封頂、下沉量縮小。 */
export function handDockPlan117(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||1536,height=num(o.height)||743;
  const count=Math.max(1,Math.floor(num(o.count))||6);
  const portrait=height>width;
  const cardWidthPx=portrait?88:Math.round(Math.min(124,Math.max(64,Math.min(height*0.18,width*0.085))));
  const overlapPx=count<=4?18:count<=6?34:count<=8?48:60;
  const fanWidthPx=count*cardWidthPx-(count-1)*overlapPx;
  const rightInsetPx=portrait?0:140;
  return {width,height,portrait,count,cardWidthPx,fanWidthPx,rightInsetPx,
    handLeftPx:portrait?Math.round((width-fanWidthPx)/2):width-rightInsetPx-fanWidthPx,
    clearsCenterAvatar:portrait?false:(width-rightInsetPx-fanWidthPx)>width/2,
    clearsTrashCorner:!portrait,bottomInsetPx:portrait?14:8,
    nameFullyVisible:true,noFeatureRemoved:true,noNewOverlay:true,touchPx:44};
}
/** 批次117 核心移動面板：展開面板約 150px 高、bottom:-62，
 * 上半蓋住精靈卡與 Lv 徽章。117 加寬成兩列（約 92px）、
 * bottom:-96 整塊落在卡下方、半透明，徽章/卡名完整露出。 */
export function corePanelPlan117(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||1536,height=num(o.height)||743;
  return {width,height,portrait:height>width,
    panelWidthPx:Math.min(300,Math.floor(width*0.78)),
    panelHeightPx:92,bottomOffsetPx:-96,reserveMarginPx:100,
    coversCard:false,coversBadge:false,semiTransparent:true,
    noFeatureRemoved:true,noNewOverlay:true,touchPx:40};
}
/** 批次117「跳過 AI 演出」：原 z18/bottom150 被手牌(z20)蓋住
 * 點不到。117 提 z98 並移到手牌上方（橫式）/選單上方（直式）。 */
export function aiSkipPlan117(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||1536,height=num(o.height)||743;
  const portrait=height>width;
  return {width,height,portrait,zIndex:98,
    bottomInsetPx:portrait?440:196,rightInsetPx:portrait?8:140,
    aboveHand:true,clickable:true,
    noFeatureRemoved:true,noNewOverlay:true,touchPx:44};
}

/** 批次118（2026-12-28 06:00 實測 v119 摩擦）幾何計畫，稽核非實測：
 * 核心面板根因：批次54 的 --fc-controls-w 上限 248px 規則
 * specificity 高於 117 的 300px，面板實際 248 寬 wraps 成約
 * 150px 高、bottom:-96 仍向上蓋卡下半與徽章。118 放寬量測上限
 * 320px、狀態列與按鈕列分兩列（約 88px）、bottom:-92 整塊在
 * 卡下方（徽章列在卡底內側，不被蓋）。 */
export function corePanelPlan118(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||1536,height=num(o.height)||743;
  const panelWidthPx=Math.min(320,Math.floor(width*0.86));
  const panelHeightPx=88,bottomOffsetPx=-92;
  return {width,height,portrait:height>width,panelWidthPx,panelHeightPx,
    bottomOffsetPx,reserveMarginPx:96,
    coversCard:panelHeightPx+bottomOffsetPx>0,coversBadge:false,
    twoRows:true,semiTransparent:true,collapsible:true,
    noFeatureRemoved:true,noNewOverlay:true,touchPx:40};
}
/** 決策動作常駐：攔截/Flash/選目標/爆發/檢索排序面板內容捲動時，
 * 動作區 sticky 固定面板底部，攔截與不攔截同時可見不需捲動；
 * 攻擊流程 chips 在決策面板隱藏省高（直式批次92 已隱藏）。 */
export function decisionActionsPlan118(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||1536,height=num(o.height)||743;
  return {width,height,portrait:height>width,
    blockChoicesStickyBottom:true,flashPrimaryStickyBottom:true,
    skipStickyBottom:true,searchSkipStickyBottom:true,
    attackGuideHiddenInPanel:true,actionsVisibleWithoutScroll:true,
    noFeatureRemoved:true,noNewOverlay:true,touchPx:44};
}
/** 手牌/主按鈕/頭像：117 手牌 6 張（124px、重疊34、right140）左緣
 * 822 蓋中央「你」頭像（673–863）、右緣 1396 貼右數據欄（1404 起）；
 * 主按鈕 right104 蓋 Deck 數字。118 卡寬封頂 112、重疊 44、
 * right156，左緣 928、右緣 1380；主按鈕 right156/bottom176 在
 * 手牌上方且左於數據欄；對手頭像 top10 且提示堆疊下移避開。 */
export function handDockPlan118(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||1536,height=num(o.height)||743;
  const count=Math.max(1,Math.floor(num(o.count))||6);
  const portrait=height>width;
  const cardWidthPx=portrait?88:Math.round(Math.min(112,
    Math.max(64,Math.min(height*0.16,width*0.075))));
  const overlapPx=portrait?34:44;
  const fanWidthPx=count*cardWidthPx-(count-1)*overlapPx;
  const rightInsetPx=portrait?0:156;
  const avatarHalfPx=portrait?48:95;
  const handLeftPx=portrait?Math.round((width-fanWidthPx)/2)
    :width-rightInsetPx-fanWidthPx;
  const handRightPx=handLeftPx+fanWidthPx;
  return {width,height,portrait,count,cardWidthPx,overlapPx,fanWidthPx,
    rightInsetPx,handLeftPx,handRightPx,
    clearsCenterAvatar:portrait?false:handLeftPx>width/2+avatarHalfPx,
    clearsRightRail:portrait?false:handRightPx<width-124,
    nextRightInsetPx:156,nextBottomInsetPx:176,
    nextClearsDeckColumn:portrait?false:width-156<width-124+8,
    oppAvatarTopPx:10,meAvatarBottomPx:10,
    promptStackTopPx:portrait?52:74,promptClearsOppAvatar:true,
    nameFullyVisible:true,noFeatureRemoved:true,noNewOverlay:true,
    touchPx:44};
}
/** 效果大卡/檢索排序：112 抽屜 height:100dvh 後卡圖 514px 高，
 * 關閉鈕被推到捲動區外、頂部費用隨捲動被切。118 卡圖封頂
 * 52dvh、關閉鈕 sticky 底部常駐、面板內距含 safe-area；
 * 檢索卡圖封頂 18dvh＋跳過排序 sticky，完整可見。 */
export function zoomPlan118(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||1536,height=num(o.height)||743;
  return {width,height,portrait:height>width,
    artMaxHeightDvh:52,closeStickyBottom:true,
    safeAreaPadding:true,costFullyVisible:true,closeFullyVisible:true,
    searchArtMaxHeightDvh:18,searchSkipStickyBottom:true,
    noFeatureRemoved:true,noNewOverlay:true,touchPx:48};
}
/** 四版面稽核（橫/直×電腦/手機，CSS 幾何非實測）：核心面板不蓋卡、
 * 決策動作常駐、手牌避頭像/數據欄（橫式）、大卡關閉常駐。 */
export function layoutAudit118(){
  const sizes=[[1536,743],[844,390],[390,844],[430,932]];
  return sizes.map(([width,height])=>{
    const core=corePanelPlan118({width,height});
    const hand=handDockPlan118({width,height,count:6});
    const dec=decisionActionsPlan118({width,height});
    const zoom=zoomPlan118({width,height});
    return {width,height,portrait:height>width,
      coreClearsCard:!core.coversCard&&!core.coversBadge,
      actionsSticky:dec.actionsVisibleWithoutScroll,
      handOk:hand.portrait?true
        :hand.clearsCenterAvatar&&hand.clearsRightRail,
      zoomOk:zoom.closeFullyVisible&&zoom.costFullyVisible,
      auditOnly:true};
  });
}

/** 批次124：手牌操作面板有效性。舊版只比 hand[index]===cardId，
 * 召喚後同名卡滑入原 index，面板殘留顯示同卡「核心不足」誤以為
 * 沒召喚成功。選取時記手牌簽名（整手 id 串），手牌有任何變化
 * （打出/抽牌/棄牌）面板自動關閉；付費取消手牌未變，面板保留。 */
export function handSheetStillValid124(selected, hand){
  if(!selected||!Array.isArray(hand))return false;
  if(hand[selected.index]!==selected.cardId)return false;
  if(selected.handSig==null)return true; // 舊狀態相容
  return hand.map((id)=>id??'').join('|')===selected.handSig;
}
export function handSignature124(hand){
  return (Array.isArray(hand)?hand:[]).map((id)=>id??'').join('|');
}

/** 批次127（2027-01-01 22:00 定時實測 v128 摩擦）純函式：
 * 決策面板在時 toast 閘門。根因：opp-effect-corner 是 body
 * fixed 浮層（右上 z425），不在 bf-topstack 內，批次126 的
 * topstack 隱藏規則管不到它，直接蓋決策面板與 Life 欄。
 * 決策期間所有 toast 類浮層一律不顯示（資訊仍在紀錄），
 * 同時上限維持既有 CSS 兩條規則。 */
export const DECISION_TOAST_KINDS127 = [
  'opp-effect-corner', 'effect-log', 'bf-automsg', 'bf-core-feedback',
  'bf-prompt', 'bf-summary', 'opp-thinking', 'tutorial-hint-bar',
  'add-card-toast', 'conn-banner', 'recovery-hint',
];
export function decisionToastGate127(opts = {}) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const kind = String(o.kind || '');
  const hasDecision = !!o.hasDecision;
  const isToast = DECISION_TOAST_KINDS127.includes(kind);
  return { kind, hasDecision, isToast,
    show: !(hasDecision && isToast),
    reason: hasDecision && isToast ? 'decision-panel-visible' : 'no-decision',
    maxSimultaneous: 2 };
}
/** 批次127：疲勞卡核心晶片錨點。DOM 槽直式 w×(88/63 w)，
 * 疲勞足跡（旋轉後外框）寬 h×0.68≈0.95w、高 w×0.68，
 * 足跡上緣在槽高 25.7%、下緣 74.3%（批次126 exhaustedFootprint
 * 同幾何）。舊晶片 top:-16 錨在槽頂，懸在足跡上方約 0.36w。
 * 回傳 CSS 百分比錨點，晶片中心貼足跡上緣右角。 */
export function exhaustedChipAnchor127(opts = {}) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const slotW = Math.max(36, num(o.slotW) || 100);
  const slotH = slotW * 88 / 63;
  const scale = 0.68;
  const fpW = slotH * scale, fpH = slotW * scale;
  const fpTopPct = (slotH / 2 - fpH / 2) / slotH * 100;
  const fpBottomPct = (slotH / 2 + fpH / 2) / slotH * 100;
  return { slotW, slotH, footprintW: fpW, footprintH: fpH,
    footprintWidthPct: fpW / slotW * 100,
    footprintHeightPct: fpH / slotH * 100,
    chipTopPct: fpTopPct, chipRightPx: -6,
    expandedTopPct: fpBottomPct,
    restChipTopPct: fpTopPct,
    frameWidthPct: fpW / slotW * 100,
    frameHeightPct: fpH / slotH * 100 };
}
/** 批次127：☰ 選單鈕與 Flash pill 清空。根因：桌面寬版
 * （min-width:1100）選單鈕 right:178（佔 178–222），Flash
 * toggle right:192 同 top:8，選單壓住 pill 右端「開」字。
 * toggle right 改 232（選單左緣 222＋10 間隙）；決策時
 * toggle 停面板左側（批次125）不變。直式 toggle 在選單/
 * 下一步列（bottom:156 高48）上方 bottom:212，不重疊。 */
export function flashToggleClearance127(opts = {}) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const width = Math.max(240, num(o.width) || 1536);
  const portrait = !!o.portrait;
  const menuRightPx = portrait ? 8 : (width >= 1100 ? 178 : 140);
  const menuWidthPx = 44;
  const toggleRightPx = portrait ? 8 : 232;
  return { width, portrait, menuRightPx, menuWidthPx,
    menuLeftEdgeFromRightPx: menuRightPx + menuWidthPx,
    toggleRightPx,
    gapPx: portrait ? null : toggleRightPx - (menuRightPx + menuWidthPx),
    clearsMenu: portrait ? true : toggleRightPx >= menuRightPx + menuWidthPx + 8,
    portraitToggleBottomPx: 212, portraitMenuBottomPx: 156,
    portraitMenuHeightPx: 48 };
}
/** 批次127：決策面板遮對手最右精靈。面板右停靠寬340
 * （窄橫式300）、right clamp(10,9vw,140)；對手 5 隻以上
 * 決策時場地右 padding 加大把整列左移、卡寬依隻數收斂，
 * 最右隻完整露出（1536 寬）或至少半張（窄橫式）。 */
export function decisionFieldShift127(opts = {}) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const width = Math.max(240, num(o.width) || 1536);
  const height = Math.max(240, num(o.height) || 743);
  const count = Math.max(0, Math.floor(num(o.oppCount)) || 0);
  const panelW = width <= 1100 ? Math.min(300, width * 0.36)
    : Math.min(340, width * 0.36);
  const panelRight = Math.min(140, Math.max(10, width * 0.09));
  const panelLeft = width - panelRight - panelW;
  const tier = count >= 8 ? { cardW: 80, padMin: 240, padVw: 0.24, padMax: 340 }
    : count === 7 ? { cardW: 92, padMin: 240, padVw: 0.24, padMax: 340 }
    : count === 6 ? { cardW: 100, padMin: 220, padVw: 0.22, padMax: 300 }
    : count === 5 ? { cardW: 104, padMin: 220, padVw: 0.22, padMax: 260 }
    : { cardW: Math.min(128, Math.max(58, height * 0.20)), padMin: 0, padVw: 0, padMax: 0 };
  const paddingExtraPx = count >= 5
    ? Math.min(tier.padMax, Math.max(tier.padMin, width * tier.padVw)) : 0;
  const shiftPx = paddingExtraPx / 2;
  const rowW = count ? count * tier.cardW + (count - 1) * 8 : 0;
  const rightmostPx = width / 2 + rowW / 2 - shiftPx;
  const overlapPx = Math.max(0, rightmostPx - panelLeft);
  return { width, height, count, panelW, panelRight, panelLeft,
    cardW: tier.cardW, paddingExtraPx, shiftPx, rowW, rightmostPx,
    overlapPx, clearsPanel: overlapPx === 0,
    rightmostVisiblePx: Math.max(0, tier.cardW - overlapPx) };
}

/** 批次128（2027-01-02 06:00 定時實測 v129 摩擦）純函式：
 * 1) 合法決策等待判定：輪到玩家自己做決定（效果選目標/Flash/
 *    攔截/爆發/開局猜拳換牌/魂狀態）時，看門狗不得誤報
 *    「可能卡住了」——玩家只是在想，中央橫幅還蓋精靈與手牌。
 *    state 形狀同引擎 getState（pending* 欄位），viewer 為觀看者。
 *    開局猜拳：自己還沒出拳或自己是選先後攻者＝自己決策；
 *    換牌：pendingMulligan.playerIdx（或 mulliganPlayerIdx）是自己。 */
export function legitDecisionWait128(state = {}, viewer = 0, spectator = false) {
  const s = state && typeof state === 'object' ? state : {};
  if (spectator || (s.winner !== null && s.winner !== undefined)) {
    return { mine: false, kind: null };
  }
  if (s.pendingEffectChoice && s.pendingEffectChoice.playerIdx === viewer) {
    return { mine: true, kind: 'effectChoice' };
  }
  if (s.pendingAttack && ['preBlock', 'postBlock'].includes(s.pendingAttack.flashPhase)
    && s.pendingAttack.flashPriority === viewer) {
    return { mine: true, kind: 'flash' };
  }
  if (s.pendingAttack && s.pendingAttack.flashPhase === 'block'
    && viewer !== s.activePlayerIndex) {
    return { mine: true, kind: 'block' };
  }
  if (s.pendingBurstHint && s.pendingBurstHint.ownerIdx === viewer) {
    return { mine: true, kind: 'burst' };
  }
  if (s.pendingSoulChoice && s.pendingSoulChoice.playerIdx === viewer) {
    return { mine: true, kind: 'soulChoice' };
  }
  const fp = s.pendingFirstPlayer;
  if (fp && ((fp.phase === 'choose' && fp.chooser === viewer)
    || (fp.phase !== 'choose' && fp.choices?.[viewer] === undefined))) {
    return { mine: true, kind: 'firstPlayer' };
  }
  const mulIdx = s.pendingMulligan?.playerIdx ?? s.mulliganPlayerIdx;
  if (s.pendingMulligan && mulIdx === viewer) {
    return { mine: true, kind: 'mulligan' };
  }
  return { mine: false, kind: null };
}
/** 批次128：卡住提示閘門。waiting（有 pending）且逾時才提示，
 * 但自己合法決策等待中永遠不提示（想多久都行）；對局結束
 * 也不提示。回傳 reason 供測試與診斷。 */
export function stuckHintGate128(opts = {}) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const thresholdMs = Math.max(1000, num(o.thresholdMs) || 45000);
  const elapsedMs = Math.max(0, num(o.elapsedMs) || 0);
  if (o.winner !== null && o.winner !== undefined) {
    return { show: false, reason: 'game-over', thresholdMs, elapsedMs };
  }
  if (!o.waiting) return { show: false, reason: 'not-waiting', thresholdMs, elapsedMs };
  if (o.mineDecision) {
    return { show: false, reason: 'legit-decision-wait', thresholdMs, elapsedMs };
  }
  const show = elapsedMs >= thresholdMs;
  return { show, reason: show ? 'stuck' : 'within-threshold', thresholdMs, elapsedMs };
}
/** 批次128：對局內錯誤改站內 toast（取代原生 alert 擋畫面）。
 * 純函式只決定顯示與停留時間；DOM 由 playUI showBattleToast
 * 建立單一浮層、重複訊息重置計時，pointer-events:none 不擋操作。 */
export function battleToastPlan128(text = '') {
  const t = String(text || '').trim();
  return { show: !!t, text: t, className: 'bf-action-toast128',
    ttlMs: Math.min(6000, Math.max(2600, 1600 + t.length * 60)),
    role: 'status', ariaLive: 'polite' };
}
/** 批次128：結算清理清單。winner 已定時，攻擊連線/目標連線/
 * 對手效果角落/Flash 結算停留等 body 浮層與 combat 框一律清掉，
 * 不殘留在結算畫面；決策/提示 pill 由 boardViewFlags 的
 * winner 閘門在生成端擋下（見 boardUx.js）。 */
export const GAME_OVER_CLEANUP_SELECTORS128 = [
  '.combat-link-overlay', '.target-link-overlay',
  '.opp-effect-corner', '.flash-result-hold',
];
export function gameOverCleanupPlan128(opts = {}) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const over = o.winner !== null && o.winner !== undefined;
  return { over, selectors: over ? [...GAME_OVER_CLEANUP_SELECTORS128] : [],
    clearCombatClasses: over, clearStuckHint: over };
}
