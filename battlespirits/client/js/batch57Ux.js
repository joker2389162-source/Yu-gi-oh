// 批次57：錦標賽/觀戰/牌組分享匯入/戰績成就體驗複查（純函式可測）。
// 四個面板資訊都齊全，但玩家進來不知道「現在該做什麼、下一步是什麼」：
// 錦標賽對戰表要自己判讀進度、觀戰入口分散、分享方式三種分不清、
// 戰績頁區塊很多沒有總覽。依狀態給一行下一步引導。

// ---- 1 錦標賽體驗複查 ----
export function tournamentGuide(_opts = {}) {
  const { hasTournament = false, champion = null, eliminated = false, roundName = '', championCount = 0 } = _opts || {};
  if (!hasTournament) {
    return `🏟️ 選一副標準賽預組按「開賽」：你打八強→四強→決賽共 3 場，其他場次 AI 模擬${championCount ? `；歷屆冠軍已記錄 ${championCount} 屆` : ''}。中途離開進度會保留，回來繼續打。`;
  }
  if (champion === 'you') return '🏆 本屆奪冠！按「結束本屆」記錄冠軍後可再開新一屆，換副預組挑戰不同對手。';
  if (champion) return `🏆 本屆冠軍是 ${champion}。按「結束本屆」後可再開新一屆。`;
  if (eliminated) return '🏟️ 你已被淘汰：可按「模擬到冠軍」看完本屆結果，或「放棄本屆」直接開新一屆。';
  return `🏟️ 進行中・${roundName || '下一輪'}：按「打${roundName || '下一輪'}」親自打你的場次，其他場次會自動模擬；輸一場就淘汰。`;
}

// ---- 2 觀戰體驗複查 ----
export function spectateGuide(_opts = {}) {
  const { spectatableCount = 0, publicCount = 0, hasPasswordRooms = false } = _opts || {};
  if (spectatableCount > 0) {
    return `👀 目前有 ${spectatableCount} 場進行中可觀戰：在下方列表點「👀 觀戰」直接看${hasPasswordRooms ? '（🔒 的要先輸入房間密碼）' : ''}；觀戰唯讀、手牌隱藏，可送彈幕。`;
  }
  if (publicCount > 0) {
    return `👀 目前有 ${publicCount} 個公開房等待中：加入打一場，或等開打後在列表點「👀 觀戰」；知道房號也可直接輸入觀戰。`;
  }
  return '👀 目前沒有進行中的公開對局：朋友給你房號時，在上方輸入房號按「觀戰此房號」（密碼房先填密碼）；觀戰唯讀、手牌隱藏，可送彈幕。';
}

// ---- 3 牌組分享/匯入體驗 ----
export function deckShareGuide(_opts = {}) {
  const { deckCount = 0, qrSupported = false, poolComplete = true } = _opts || {};
  if (deckCount === 0) {
    return '🃏 還沒有自己的牌組：可先「複製為我的卡組」從預組開始，或貼上朋友給的牌組代碼匯入；匯入後會自動健檢並列修正建議。';
  }
  const qr = qrSupported
    ? (poolComplete ? '面對面可用牌組 QR 讓朋友掃描匯入' : 'QR 需完整卡池載入完成，載入中先用代碼')
    : '此瀏覽器不支援掃 QR（如 iPhone Safari），請用牌組代碼';
  return `🃏 分享牌組：複製代碼傳給朋友最通用；${qr}；換裝置備份用「匯出全部牌組」檔案或同步碼（同步碼等同密碼，不要分享）。`;
}

// ---- 4 戰績/成就頁體驗 ----
export function statsGuide(_opts = {}) {
  const { total = 0, wins = 0, winRate = null, unlocked = 0, achievementTotal = 0, nextClosest = null } = _opts || {};
  if (!total) {
    const ach0 = achievementTotal ? `成就已解鎖 ${unlocked}/${achievementTotal}${nextClosest ? `，最接近「${nextClosest.title}」還差 ${nextClosest.remaining} ${nextClosest.unit}` : ''}；` : '';
    return `📊 還沒有戰績：${ach0}打完一場快速對電腦就會開始記錄勝負、段位與成就；換裝置可用同步碼還原。`;
  }
  const rate = winRate != null ? `、勝率 ${Math.round(winRate * 100)}%` : '';
  const ach = achievementTotal ? `；成就已解鎖 ${unlocked}/${achievementTotal}` : '';
  const next = nextClosest ? `，最接近「${nextClosest.title}」還差 ${nextClosest.remaining} ${nextClosest.unit}` : '';
  return `📊 已打 ${total} 場、${wins} 勝${rate}${ach}${next}。往下可看各模式/牌組戰績、重播與每週任務。`;
}
