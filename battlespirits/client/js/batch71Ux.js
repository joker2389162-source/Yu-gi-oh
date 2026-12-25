// 批次71：小螢幕資訊條稽核／快取更新決策／導覽列捲動提示。純函式。
const num=(v)=>{const n=Number(v);return Number.isFinite(n)?n:0;};
/**
 * 360 寬直式資訊條稽核：批次71 CSS（max-width:380px）縮字體/間距後
 * 各格內容寬估算 vs 格寬（依 flex 比例、邊距 8、格距 3）。
 * 標籤 9px×2字=18、數字 12px 等寬約 7/位、核心水晶 17、魂 14。
 */
export function smallInfoBarAudit(width=360){
  const w=num(width)||360; const avail=w-16;
  // [id, 佔比(該排), 內容px]
  const rows=[
    [['opp-deck',.54*1.25/(1.25+1.4+.9),46],['opp-trash',.54*1.4/(1.25+1.4+.9),62],['opp-hand',.54*.9/(1.25+1.4+.9),36],['opp-reserve',.44*1.7/(1.7+.95),66],['opp-life',.44*.95/(1.7+.95),36]],
    [['my-log',44/avail,40],['my-life',(.49*avail-44-6)*1/(1+1.85)/avail,36],['my-reserve',(.49*avail-44-6)*1.85/(1+1.85)/avail,66],['my-deck',.49*1.25/(1.25+1.4+.9),46],['my-trash',.49*1.4/(1.25+1.4+.9),62],['my-hand',.49*.9/(1.25+1.4+.9),36]],
  ];
  const cells=rows.flat().map(([id,frac,contentPx])=>{
    const cellPx=Math.floor(avail*frac)-3;
    return {id,cellPx,contentPx,fits:contentPx<=cellPx};
  });
  return {width:w,cells,truncated:cells.filter(c=>!c.fits).map(c=>c.id)};
}
/**
 * 快取更新決策（手機吃舊版 v68 不更新）：伺服器版本較新時，
 * 對局外直接自動重載（不等 SW waiting、不等使用者點橫幅），
 * 同版本只自動重載一次防迴圈（alreadyTried）；對局中只提示。
 */
export function updateAction(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  if(!o.remoteNewer) return 'none';
  if(o.inBattle) return 'prompt';
  if(o.hasWaiting) return 'skip-waiting';
  if(o.alreadyTried) return 'prompt';
  return 'auto-reload';
}
export const AUTO_UPDATE_KEY='bs_auto_update_tried';
/** 導覽列是否需要捲動提示（右側漸層）：內容寬>可視寬且未捲到底。 */
export function tabsScrollHint(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const sw=num(o.scrollWidth),cw=num(o.clientWidth),sl=num(o.scrollLeft);
  if(!sw||!cw||sw<=cw+1) return {scrollable:false,showFade:false};
  return {scrollable:true,showFade:sl+cw<sw-4};
}
