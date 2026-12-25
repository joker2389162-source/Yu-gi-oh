// 批次67：房間聊天 client 去重／故事進度引導／每日連勝引導／成就引導。
// 純函式（去重器為閉包狀態），無 DOM；UI 由 playUI.js 與 statsUI.js 接線。

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
};
const text = (v, max = 40) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/**
 * 房間聊天去重器（批次66 server 廣播已帶 room_ id，client 原本忽略）：
 * 同一 id 只接受一次，避免重連重播/重複廣播讓聊天紀錄、未讀數與
 * 彈幕重複出現。無 id 的舊 server 訊息一律接受（不誤刪）。
 * seen 上限 FIFO 淘汰，長對局不無限長大；reset 供再戰新局清空。
 */
export function createRoomChatDedup(limit = 200) {
  const cap = Math.max(10, num(limit) || 200);
  const seen = new Set();
  const order = [];
  return {
    accept(entry) {
      const id = entry && typeof entry === 'object' ? text(entry.id, 120) : '';
      if (!id) return true;
      if (seen.has(id)) return false;
      seen.add(id);
      order.push(id);
      while (order.length > cap) seen.delete(order.shift());
      return true;
    },
    reset() { seen.clear(); order.length = 0; },
    size() { return seen.size; },
  };
}

/**
 * 故事進度引導：面板上方一行講清現在推進到哪、下一步打哪關；
 * 正傳全通後指向外傳，外傳也全通給重打刷最佳回合的建議。
 */
export function storyProgressGuide(_opts = {}) {
  const {
    cleared = 0, total = 0, sideCleared = 0, sideTotal = 0, nextLabel = '',
    nextSideLabel = '',
  } = _opts || {};
  const c = num(cleared); const t = num(total);
  const sc = num(sideCleared); const st = num(sideTotal);
  const next = text(nextLabel, 30);
  if (t && c >= t) {
    if (st && sc >= st) return '📖 正傳與外傳都全通關了：可重打任一關刷更少回合的最佳通關紀錄。';
    const sideNext = text(nextSideLabel, 30);
    return `📖 正傳 ${t} 關已全通關：接著挑戰外傳（已通 ${sc}/${st || 5} 關）${sideNext ? `，下一關是${sideNext}` : ''}，每關要達成特殊勝利條件才算通關。`;
  }
  if (!c) return '📖 故事從第 1 關開始依序解鎖：先選好出戰牌組，通關後自動開啟下一關。';
  return `📖 已通關 ${c}/${t || 30} 關${next ? `，下一關是${next}` : ''}：卡關時換一副牌組或看下方攻略提示再試。`;
}

/**
 * 每日連勝引導：講清連勝怎麼算、今天不打/打輸的後果，
 * 避免玩家以為重打練習也能補連勝。
 */
export function dailyStreakGuide(_opts = {}) {
  const {
    todayStatus = 'pending', streak = 0, bestStreak = 0, totalDays = 0,
  } = _opts || {};
  const s = num(streak); const best = num(bestStreak); const days = num(totalDays);
  if (todayStatus === 'win') {
    return s > 1
      ? `🔥 連勝 ${s} 天（最佳 ${Math.max(best, s)} 天）：明天第一場再贏就延續，今天重打只是練習、不影響連勝。`
      : '🔥 今日已獲勝：明天第一場再贏就開始累積連勝，今天重打只是練習、不影響紀錄。';
  }
  if (todayStatus === 'loss') {
    return `📅 今日已敗北、連勝中斷${best > 1 ? `（最佳 ${best} 天）` : ''}：明天換新指定牌組再重新累積，今天重打不改紀錄。`;
  }
  if (s > 0) return `🔥 連勝 ${s} 天中：今天第一場贏了延續、輸了或沒打就中斷，先看清今日指定牌組再開始。`;
  return days
    ? `📅 累計完成 ${days} 天：每天第一場獲勝累積連勝，中斷一天或敗北就歸零。`
    : '📅 第一次每日挑戰：每天第一場獲勝累積連勝，指定牌組與洗牌每天固定、隔天換新。';
}

/**
 * 成就引導：講清已解鎖數、新解鎖與最接近的下一個目標，
 * 避免玩家只看到一牆徽章不知道先衝哪個。
 */
export function achievementGuide(_opts = {}) {
  const {
    unlocked = 0, total = 0, newlyCount = 0, nextClosest = null,
  } = _opts || {};
  const u = num(unlocked); const t = num(total); const newly = num(newlyCount);
  const nc = nextClosest && typeof nextClosest === 'object' ? nextClosest : null;
  const title = nc ? text(nc.title, 24) : '';
  const remaining = nc ? num(nc.remaining) : 0;
  const unit = nc ? text(nc.unit, 6) : '';
  if (t && u >= t) return `🏅 成就全解鎖（${u}/${t}）：可下載個人名片分享，或回故事與每日挑戰刷紀錄。`;
  const head = newly ? `🏅 有 ${newly} 個成就新解鎖（共 ${u}/${t || '?'}）：` : `🏅 已解鎖 ${u}/${t || '?'} 個成就：`;
  if (title && remaining) return `${head}最接近的是「${title}」，還差 ${remaining} ${unit || '次'}，先衝這個最快。`;
  return `${head}打對戰、每日挑戰與故事模式都會自動累積，不用另外領取。`;
}
