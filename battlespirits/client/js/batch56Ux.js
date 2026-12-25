// 批次56：Flash 合併略過可取消、煌臨特殊條件明細、每日挑戰/活動
// 與好友/房間體驗複查（純函式可測）。

// ---- 1 Flash 合併略過可取消 ----
// 批次55「本次攻擊都不用 Flash」點了就不能改主意；攔截結果出來後
// 玩家可能想在攔截後 Flash 補救。本批在同一次攻擊期間顯示取消鈕，
// 取消後恢復正常詢問（已略過的那次不回溯）。
export const FLASH_SKIP_CANCEL_LABEL = '↩️ 取消略過，恢復 Flash 詢問';
export function flashSkipCancelState({ skipKey = null, turnNumber = 0, attackerUid = '', winner = null, pendingAttack = true } = {}) {
  const active = !!skipKey && pendingAttack && winner === null
    && skipKey === `${turnNumber}:${attackerUid}`;
  return {
    active,
    text: active ? '⚡ 已設定「本次攻擊都不用 Flash」，後續 Flash 會自動略過。' : '',
    label: FLASH_SKIP_CANCEL_LABEL,
  };
}

// ---- 2 煌臨特殊條件明細 ----
// 批次55 只寫一般煌臨消耗 1 顆；F契約/契約煌臨的煌臨元限制、
// 條件文字、魂狀態/界放可否疊、特殊消耗（生命代替/視為已支付）
// 玩家按下去被擋才知道。本批依卡文解析逐行講明。
export function kourinKindOf(card) {
  const text = card?.text || '';
  if (/《F契約煌臨/.test(text)) return 'flag';
  if (/《[^》]*契約煌臨/.test(text)) return 'contract';
  if (card?.kourin || /煌臨/.test(text)) return 'normal';
  return null;
}
export function kourinConditionText(card) {
  const text = card?.text || '';
  const m = text.match(/《(?:F)?(?:[^》]*契約)?煌臨[：:]([^》]+)》/)
    || text.match(/【煌臨[：:]([^】]+)】/);
  return m ? m[1].trim() : '';
}
export function kourinDetailLines(card, { reserve = 0 } = {}) {
  const kind = kourinKindOf(card);
  if (!kind) return [];
  const cond = kourinConditionText(card);
  const lines = [];
  if (kind === 'flag') {
    lines.push(`F契約煌臨${cond ? `（條件：${cond}）` : ''}：可疊自己場上精靈或界放（魂狀態精靈/界放也可作為煌臨元），不付卡片費用，消耗 1 顆可用核心。`);
  } else if (kind === 'contract') {
    lines.push(`契約煌臨${cond ? `（條件：${cond}）` : ''}：疊自己場上精靈（具「契約煌臨できる」效果的魂狀態卡也可），不付卡片費用，消耗 1 顆可用核心。`);
  } else {
    lines.push(`煌臨${cond ? `（條件：${cond}）` : ''}：疊自己場上符合條件的精靈，不付卡片費用，消耗 1 顆可用核心，繼承煌臨元的核心。`);
  }
  lines.push(reserve >= 1
    ? `儲備 ${reserve} → 煌臨後剩 ${reserve - 1}（核心留在疊放後的精靈身上）；疊放後核心須達最低 Lv 維持需求。`
    : '儲備 0：目前無法煌臨（需 1 顆可用核心；有效果視為已支付時除外）。');
  if (/ライフに置ける|生命/.test(card?.text || '') && /煌臨/.test(card?.text || '')) {
    lines.push('特殊：部分煌臨元效果可把移動的核心改放生命，實際以引擎結算為準。');
  }
  lines.push('時機：自己的主要步驟，或攻擊步驟 Flash 優先權時；煌臨不算召喚，不觸發「精靈召喚」類效果。');
  return lines;
}

// ---- 3 每日挑戰/活動體驗複查 ----
// 每日與每週面板各講各的，玩家不知道「今天先打哪個、打完還剩
// 什麼」。彙總下一步建議一行。
export function dailyEventGuide(_opts = {}) {
  const { todayStatus = 'pending', streak = 0, weeklyCleared = false, weeklyDaysLeft = null } = _opts || {};
  const parts = [];
  if (todayStatus === 'pending') parts.push('📅 今日挑戰還沒打（第一場計連勝）');
  else if (todayStatus === 'win') parts.push(`✅ 今日挑戰已勝利${streak > 1 ? `，連勝 ${streak} 天` : ''}，可再練一場不計連勝`);
  else if (todayStatus === 'loss') parts.push('❌ 今日挑戰已敗北，明天換新指定再挑戰連勝');
  if (!weeklyCleared) parts.push(`🎪 本週限時活動尚未首勝${weeklyDaysLeft != null ? `（剩 ${weeklyDaysLeft} 天）` : ''}`);
  else parts.push('🎪 本週活動已首勝，可再戰練牌組');
  return parts.join('；') + '。';
}

// ---- 4 好友/房間體驗複查 ----
// 好友碼、房號、邀請連結三條路徑分散，玩家常分不清。依狀態給
// 一行下一步。
export function friendRoomGuide(_opts = {}) {
  const { friendCount = 0, hasInviteCode = false, online = false } = _opts || {};
  if (hasInviteCode) return '🔗 已帶入邀請房號：選好牌組按「加入房號房」即可；若是密碼房，先在密碼欄填朋友給的密碼。';
  if (friendCount === 0) return '👥 還沒有好友：複製自己的好友碼傳給朋友，或輸入朋友的好友碼加好友；想直接對戰也可建立房號房傳邀請連結。';
  if (!online) return `👥 已有 ${friendCount} 位好友（在線狀態未連線）：可建立房號房傳邀請連結給朋友加入，不計段位分。`;
  return `👥 已有 ${friendCount} 位好友：好友在線時可直接挑戰，或建立房號房傳邀請連結（不計段位分）。`;
}
