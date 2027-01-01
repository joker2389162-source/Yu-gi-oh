// 批次55：付費明細全路徑、攻擊節奏（Flash 合併略過）、新手首局
// 難度引導、效能與載入體驗（純函式可測）。

// ---- 1 付費明細全路徑 ----
// 批次54 只在付費面板（儲備不足）與手牌預覽講明細；煌臨（消耗
// 1 顆可用核心、不付卡片費用）、合體召喚（付 Brave 費用＋上場
// 放核）、場上合體（免費）三條路徑按鈕上完全沒寫，玩家按下去
// 才知道要付什麼。本批每條路徑一行明細，格式一致。
export function actionCostLine(action, { cost = 0, alleviation = 0, minCores = 0, reserve = 0 } = {}) {
  const paidCost = Math.max(0, cost - alleviation);
  const total = paidCost + minCores;
  const short = Math.max(0, total - reserve);
  const reserveNote = short
    ? `儲備 ${reserve} 還差 ${short}（可從場上卡支付）`
    : `儲備 ${reserve} → 剩 ${reserve - total}`;
  switch (action) {
    case 'summon':
      return `召喚：費用 ${cost}${alleviation ? `（同色折抵 −${alleviation}，實付 ${paidCost}）` : ''}${minCores ? `＋上場放核 ${minCores}（留在精靈身上）` : ''}，合計 ${total} 顆；${reserveNote}`;
    case 'magic':
      return `魔法：費用 ${cost}${alleviation ? `（同色折抵 −${alleviation}，實付 ${paidCost}）` : ''}，合計 ${total} 顆（付掉不留場）；${reserveNote}`;
    case 'braveDirect':
      return `合體召喚：Brave 費用 ${cost}${alleviation ? `（同色折抵 −${alleviation}，實付 ${paidCost}）` : ''}${minCores ? `＋上場放核 ${minCores}（留在 Brave 身上）` : ''}，合計 ${total} 顆；${reserveNote}；再選合體對象`;
    case 'kourin':
      return `煌臨：不付卡片費用 ${cost}，只消耗 1 顆可用核心疊到場上精靈上（核心留在疊放後的精靈身上）；儲備 ${reserve}${reserve >= 1 ? ` → 剩 ${reserve - 1}` : ' 不足，需場上有可支付核心'}`;
    case 'combine':
      return '合體：免費（場上 Brave 疊到精靈上，核心與符號合併計算）';
    case 'separate':
      return '分離：免費（Brave 回到精靈狀態，核心重新分配）';
    default:
      return `費用 ${cost}，合計 ${total} 顆；${reserveNote}`;
  }
}
// 手牌面板要顯示的明細行（依卡種與可用動作組裝，順序＝按鈕順序）。
export function handCostLines(card, parts, reserve = 0) {
  if (!card) return [];
  const lines = [];
  const base = { cost: card.cost || 0, alleviation: parts?.alleviation || 0, minCores: parts?.minCores || 0, reserve };
  if (card.type === 'magic') lines.push(actionCostLine('magic', base));
  else if (card.type === 'brave') {
    lines.push(actionCostLine('summon', base));
    lines.push(actionCostLine('braveDirect', base));
  } else lines.push(actionCostLine('summon', base));
  if (card.kourin || /煌臨/.test(card.text || '')) lines.push(actionCostLine('kourin', base));
  return lines;
}

// ---- 2 攻擊節奏：Flash 合併略過 ----
// 每次攻擊要點兩次「不用 Flash」（攔截前＋攔截後）。批次51 的
// 自動略過只在沒得打時觸發；有得打但確定不用時仍要點兩次。
// 本批加「本次攻擊都不用 Flash」：點一次，後續同一次攻擊的
// Flash 優先權自動放棄（玩家主動選擇，不影響下一隻攻擊者）。
export function flashSkipKey({ turnNumber = 0, attackerUid = '' } = {}) {
  return `${turnNumber}:${attackerUid}`;
}
export function shouldSkipRestFlash({ skipKey = null, turnNumber = 0, attackerUid = '', isFlashPriority = false, winner = null, pendingEffectChoice = false } = {}) {
  if (!skipKey || !isFlashPriority || winner !== null || pendingEffectChoice) return false;
  return skipKey === flashSkipKey({ turnNumber, attackerUid });
}
// 批次128：與決策面板主鈕「不用 Flash，繼續」去重——同畫面只留
// 一個「不用 Flash」按鈕，本鈕改述後續自動略過（功能不變）。
export const FLASH_SKIP_REST_LABEL = '本次攻擊後續都自動略過';

// ---- 3 新手首局難度引導 ----
// 首局已預設簡單 AI（批次40），但畫面沒告訴新手「為什麼是簡單、
// 打完怎麼調」。引導文案依戰績/是否選過難度分三段。
export function firstGameGuide(_opts = {}) {
  const { matchCount = 0, difficultyChosen = false, difficulty = 'easy' } = _opts || {};
  if (matchCount === 0 && !difficultyChosen) {
    return {
      show: true, stage: 'first',
      text: '🌱 第一次玩：已幫你選「簡單」電腦（會放水、展開較慢）＋步驟引導。先打完一局熟悉流程，之後可在這裡調高難度。',
    };
  }
  if (matchCount > 0 && matchCount < 3 && !difficultyChosen) {
    return {
      show: true, stage: 'early',
      text: `🌱 已打 ${matchCount} 局：覺得太輕鬆可改「普通」，想練基本功維持「簡單」即可。`,
    };
  }
  return { show: false, stage: 'settled', text: '' };
}

// ---- 4 載入體驗 ----
// 兩階段載入（標準卡包→完整卡池）文案分段講明「現在能做什麼、
// 還在等什麼」，避免玩家以為卡住或資料不完整（批次41 實測
// 數字跳動疑慮）。
export function loadingGuide(_opts = {}) {
  const { phase = 'standard', standardCount = 0, totalCount = 0 } = _opts || {};
  if (phase === 'boot') return '⏳ 載入中…先準備標準賽卡包，馬上就能查卡與對戰。';
  if (phase === 'standard') {
    return `✅ 標準賽卡包已載入${standardCount ? `（${standardCount.toLocaleString()} 張）` : ''}，可先搜尋／組牌／快速對戰；完整卡池背景載入中，永恆賽預組與全部卡表稍候自動補齊，不用重新整理。`;
  }
  if (phase === 'complete') {
    return `✅ 完整卡池載入完成${totalCount ? `（${totalCount.toLocaleString()} 張）` : ''}，全部預組與卡表可用。`;
  }
  return '⏳ 載入中…';
}
// 首屏資源預算稽核清單（測試守門：關鍵模組存在且 SW 預快取）。
export const PERF_BUDGET = {
  shellModulesMax: 80,
  note: '首屏只載標準卡包＋殼層模組；完整卡池/翻譯/故事等背景懶載入',
};
