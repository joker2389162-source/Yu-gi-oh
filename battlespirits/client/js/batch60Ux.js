// 批次60：拖曳 render 換節點跟手保留/直式 Flash 面板遮擋/排行榜/推播提醒（純函式可測）。
import { dragTransform } from './batch59Ux.js';

// ---- 1 拖曳 render 換節點跟手保留 ----
// 批次53 render 延後上限 900ms：按住拖曳超過上限（或強制 render）時
// renderBoard 以 innerHTML 整批換節點，舊節點的 transform 與 closure
// 狀態（downAt/downX/dragging）全失，卡片跳回原位、後續 pointermove/up
// 被新節點 closure 的 downAt=0 擋掉，拖曳等同中斷。
// 修法：拖曳 session 提升到 playUI 外層變數跨 render 保存；render 後
// 依 session 把跟手 transform 重新套回同 idx 的新節點。
export function createHandDragSession({ idx, cardId, x = 0, y = 0, now = Date.now() } = {}) {
  return {
    idx: Number(idx), cardId: String(cardId ?? ''),
    downX: x, downY: y, dx: 0, dy: 0, downAt: now,
    dragging: false, longPressed: false, suppressClickUntil: 0,
  };
}
export function updateHandDragSession(session, { x = 0, y = 0 } = {}) {
  if (!session) return null;
  session.dx = x - session.downX;
  session.dy = y - session.downY;
  if (Math.abs(session.dx) > 8 || Math.abs(session.dy) > 8) session.dragging = true;
  return session;
}
// render 換節點後要套回新節點的跟手狀態；手牌已變（idx 超界或卡不同）
// 或還沒開始拖（只是按住）則不套，避免把 transform 套到別張卡。
export function dragRestoreState(session, handCardIds = []) {
  if (!session || !session.dragging || session.longPressed) return null;
  if (!Number.isInteger(session.idx) || session.idx < 0 || session.idx >= handCardIds.length) return null;
  if (String(handCardIds[session.idx] ?? '') !== session.cardId) return null;
  return { idx: session.idx, transform: dragTransform(session.dx, session.dy), className: 'hand-card--dragging' };
}
// pointerup 已處理手勢後，後續 click（可能落在換過的新節點上）要抑制，
// 否則 selectThisHand 再切換一次＝選了又取消。時間窗 600ms。
export function shouldSuppressHandClick(session, now = Date.now()) {
  return !!session && session.suppressClickUntil > now;
}
export function handDragRestoreHint() {
  return '🖐️ 拖曳手牌時畫面更新也不會跳回原位，跟手位移會保留。';
}

// ---- 2 直式 Flash 面板遮擋降低 ----
// 直式 Flash/攔截面板原寬 92vw、高上限 26dvh（topstack），估遮戰場
// 約三成且蓋住對手整排精靈 BP。直式改寬 min(520px,86vw)、topstack
// 高上限 22dvh、面板半透明＋可捲，估遮比例下降且對手卡緣露出。
export const PORTRAIT_FLASH_GEOMETRY = {
  widthRatio: 0.86, maxWidthPx: 520, stackMaxDvh: 0.22,
};
export function portraitFlashOverlap({ width = 390, height = 844 } = {}) {
  const w = Math.min(PORTRAIT_FLASH_GEOMETRY.maxWidthPx, width * PORTRAIT_FLASH_GEOMETRY.widthRatio);
  const h = height * PORTRAIT_FLASH_GEOMETRY.stackMaxDvh;
  const fieldArea = width * Math.max(1, height - 48 - height * 0.22);
  return {
    width: Math.round(w), height: Math.round(h),
    overlapRatio: Number(Math.min(1, (w * h) / fieldArea).toFixed(3)),
  };
}

// ---- 3 排行榜體驗複查 ----
// 依本機榜/全域榜狀態給下一步：還沒上報、自己名次、離上一名差幾分、
// 榜上人數太少、好友還沒加入。rows 為 buildGlobalLeaderboardRows 形狀。
export function leaderboardGuide(_opts = {}) {
  const { localRows = [], globalRows = null, selfRank = null, submitted = false } = _opts || {};
  const local = Array.isArray(localRows) ? localRows : [];
  const friends = local.filter((r) => r && !r.isSelf).length;
  if (!submitted || !Array.isArray(globalRows)) {
    const friendPart = friends
      ? `本機榜有你和 ${friends} 位好友`
      : '本機榜目前只有你（好友頁加好友碼後會一起排名）';
    return `🏆 ${friendPart}；按下方按鈕上報段位就能看全域榮譽榜前 50 名（不上報不會公開你的暱稱與分數）。`;
  }
  if (!globalRows.length) return '🌐 全域榜目前是空的，你上報後就是第一名；榜單在免費伺服器重啟後可能清空。';
  const self = globalRows.find((r) => r && r.isSelf);
  if (!self) {
    return `🌐 全域榜有 ${globalRows.length} 人，你還不在前 ${globalRows.length} 名內；打排位升段位分後再上報一次。`;
  }
  const rank = selfRank ?? self.rank;
  if (rank === 1) return `👑 你是全域榜第 1 名（${self.rating} 分）；守住段位，別人上報超過你就會換位。`;
  const above = globalRows.find((r) => r && r.rank === rank - 1);
  const gap = above ? Math.max(0, above.rating - self.rating + 1) : null;
  return gap != null
    ? `🌐 你在全域榜第 ${rank} 名（${self.rating} 分），再 ${gap} 分就超過上一名「${above.name}」；段位分變動後記得重新上報。`
    : `🌐 你在全域榜第 ${rank} 名（${self.rating} 分）；段位分變動後記得重新上報。`;
}

// ---- 4 推播/提醒體驗複查 ----
// 依支援度/權限/開關/今日狀態給一行下一步，分清伺服器推播（關站也收到）
// 與本機通知（開站才提醒），避免玩家以為開了就一定會響。
export function pushReminderGuide(_opts = {}) {
  const {
  support = 'supported', permission = 'default',
  pushEnabled = false, localEnabled = false,
  time = '20:00', todayDone = false,
} = _opts || {};
  if (todayDone && (pushEnabled || localEnabled)) {
    return `✅ 今日挑戰已完成，今天 ${time} 不會再提醒；明天未完成才會在 ${time} 提醒。`;
  }
  if (pushEnabled) {
    return `🔔 伺服器推播已開啟：每天 ${time} 若今日挑戰未完成就提醒，網站關閉也收到（免費伺服器休眠時醒來當天補推）。`;
  }
  if (support !== 'supported') {
    return localEnabled
      ? `🔕 此瀏覽器不支援伺服器推播，已用本機通知：網站開啟或回前景、過 ${time} 且今日未完成才提醒（iOS 請先加入主畫面再開推播）。`
      : `🔕 此瀏覽器不支援伺服器推播；可開本機通知（開站才提醒），iOS 請先加入主畫面再試推播。`;
  }
  if (permission === 'denied') {
    return '🚫 通知權限已被瀏覽器封鎖，推播開不起來；請到瀏覽器網站設定允許通知後再回來開啟。';
  }
  if (localEnabled) {
    return `🔔 本機通知已開啟（開站才提醒）；改開上方伺服器推播，網站關閉也能在 ${time} 收到。`;
  }
  return `🔔 尚未開啟提醒：開伺服器推播後，每天 ${time} 今日挑戰未完成就提醒，網站關閉也收到。`;
}
