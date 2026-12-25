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
