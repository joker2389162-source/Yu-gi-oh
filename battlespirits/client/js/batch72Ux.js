// 批次72：直式首頁快速入口可見性／卡片詳情底板／攔截點擊判定／
// 召喚確認面板不蓋手牌。純函式幾何稽核（CSS 估算，非真機量測）。
const num=(v)=>{const n=Number(v);return Number.isFinite(n)?n:0;};
/**
 * 直式首頁第一屏稽核：批次72 CSS 直式頂欄壓縮（隱藏 a11y/音量滑桿，
 * 設定面板有鏡像控制）後估算：頂欄 54＋載入狀態 34＋home-quick
 * （padding 20＋快速鈕 56＋教學鈕 52＋難度列 48＋提示 36＋gap 30）。
 * 快速鈕與難度列都應落在第一屏（height）內。
 */
export function homeFoldAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const height=num(o.height)||844;
  const topbar=54,status=34,quickTop=topbar+status+8;
  const quickBtnBottom=quickTop+10+56;
  const difficultyBottom=quickBtnBottom+10+52+10+48;
  return {height,quickTop,quickBtnBottom,difficultyBottom,
    quickVisible:quickBtnBottom<=height,
    difficultyVisible:difficultyBottom<=height};
}
/**
 * 直式卡片詳情底板稽核：面板 max-height 68dvh、卡圖寬 min(46vw,180px)，
 * 不再 92vh 佔滿全畫面；上方至少留 32% 看得到戰場。
 */
export function cardDetailSheetAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390,height=num(o.height)||844;
  const panelMaxH=Math.round(height*0.68);
  const artW=Math.min(Math.round(width*0.46),180);
  return {width,height,panelMaxH,artW,artH:Math.round(artW*88/63),
    boardVisiblePx:height-panelMaxH,
    notFullscreen:panelMaxH<=height*0.7&&height-panelMaxH>=120};
}
/**
 * 點自己場上精靈的判定（攔截路徑）：
 * - 攔截決定階段＋可攔截 → 直接攔截（不開詳情）。
 * - 攔截前 Flash 階段＋我是防守方＋可攔截 → 提示先決定 Flash
 *   （原本開詳情，玩家以為強制攔截點精靈沒用）。
 * - 其餘 → 開詳情。
 */
export function blockClickAction(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  if(!o.mine||!o.combat||o.exhausted) return 'zoom';
  if(o.isBlockDecision) return 'block';
  if(o.isDefender&&o.flashPhase==='preBlock') return 'flash-first';
  return 'zoom';
}
export const FLASH_FIRST_BLOCK_HINT='🛡️ 先決定 Flash：按「不用 Flash」後，點這隻精靈就能攔截（長按看效果）。';
/**
 * 直式召喚確認面板（hand-sheet）不蓋手牌稽核：
 * 手牌 bottom 48＋卡高（寬 clamp(56,18vw,88)×88/63），選取卡上浮 18%；
 * 面板 bottom 196＋safe，面板下緣須高於選取卡上緣。
 */
export function handSheetAudit(opts={}){
  const o=opts&&typeof opts==='object'?opts:{};
  const width=num(o.width)||390;
  const cardW=Math.max(56,Math.min(Math.round(width*0.18),88));
  const cardH=Math.round(cardW*88/63);
  const handTopFromBottom=48+cardH;
  const selectedTopFromBottom=handTopFromBottom+Math.round(cardH*0.18);
  const sheetBottom=196;
  return {width,cardW,cardH,handTopFromBottom,selectedTopFromBottom,sheetBottom,
    clearsHand:sheetBottom>=handTopFromBottom,
    clearsSelected:sheetBottom>=selectedTopFromBottom};
}
