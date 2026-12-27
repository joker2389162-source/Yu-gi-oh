// 批次52：完整走查/教學入口/配對等待/牌組編輯的純函式（不碰 DOM，可測）。

// ---- 配對等待狀態：秒數→提示文案與長等待替代方案 ----
export function queueWaitState(sec, { formatLabel = '', tier = '', rating = '', position = '' } = {}) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const hint = s >= 60 ? '。等超過 60 秒了：可以先取消去打 AI 練習，或建立房號房邀朋友'
    : s >= 30 ? '（配對範圍已放寬到不限段位）'
      : s >= 15 ? '（配對範圍放寬中）' : '（優先配接近段位分的對手）';
  const who = [formatLabel, tier, rating === '' || rating == null ? '' : `${rating} 分`].filter(Boolean).join('・');
  const pos = position === '' || position == null ? '' : `，佇列第 ${position} 位`;
  return {
    seconds: s,
    longWait: s >= 60,
    text: `🎲 排位配對等待中${who ? `（${who}${pos}）` : ''}已等 ${s} 秒${hint}`,
    statusText: `配對等待中…已等 ${s} 秒${hint}`,
  };
}

// ---- 首頁快速入口按鈕文案：教學/快速對電腦各自正確標籤，失敗不寫錯 ----
export const HOME_QUICK_LABELS = {
  'quick-pve-btn': '⚔️ 快速對電腦',
  'quick-tutorial-btn': '🎮 第一次玩：教學對局',
};
export function homeQuickLabel(buttonId, state = 'idle') {
  const base = HOME_QUICK_LABELS[buttonId] || '⚔️ 快速開始';
  if (state === 'loading') return '⏳ 開局中…';
  if (state === 'retry') return `${base}（載入中，請再點一次）`;
  if (state === 'failed') return `${base}（載入失敗，請再點一次）`;
  if (state === 'in-match') return `${base}（對局進行中）`;
  return base;
}

// ---- 牌組編輯同名上限即時狀態：＋鈕在上限先停用，不等合法性報錯 ----
export function deckCopyLimitState({ sameNameQty = 0, maxCopies = 3 } = {}) {
  const qty = Math.max(0, Math.floor(Number(sameNameQty) || 0));
  const max = maxCopies === Infinity ? Infinity : Math.max(0, Math.floor(Number(maxCopies) || 0));
  if (max === Infinity) return { canAdd: true, atLimit: false, text: `同名 ${qty} 張（此卡不限張數）` };
  const atLimit = qty >= max;
  return {
    canAdd: !atLimit,
    atLimit,
    text: atLimit ? `同名已達上限 ${qty}/${max} 張` : `同名 ${qty}/${max} 張`,
  };
}

// ---- 完整走查渲染稽核：任一 state 的 log/資訊渲染永遠不崩、不噴英文型別 ----
// helpers 由呼叫端注入（logLine/groupLogByTurn/opponentSummary），避免循環相依。
export function auditRenderableState(state, { logLine, groupLogByTurn, opponentSummary, nameOf = () => null } = {}) {
  const problems = [];
  const log = Array.isArray(state?.logWindow) ? state.logWindow
    : Array.isArray(state?.recentLog) ? state.recentLog
      : Array.isArray(state?.log) ? state.log : [];
  for (const entry of log) {
    let line = '';
    try { line = logLine(entry, nameOf); } catch (e) { problems.push(`logLine 拋錯 ${entry?.type}: ${e.message}`); continue; }
    if (typeof line !== 'string') problems.push(`logLine 非字串 ${entry?.type}`);
    else if (line.includes('[object')) problems.push(`logLine 噴 object: ${line}`);
    else if (/^[a-z][a-z-]*$/.test(line.trim())) problems.push(`log 未中文化: ${line}`);
  }
  try {
    const groups = groupLogByTurn(log);
    if (!Array.isArray(groups)) problems.push('groupLogByTurn 非陣列');
  } catch (e) { problems.push(`groupLogByTurn 拋錯: ${e.message}`); }
  for (const p of (Array.isArray(state?.players) ? state.players : [])) {
    try {
      const s = opponentSummary(p);
      if (!Array.isArray(s) || s.some((x) => typeof x.value !== 'number')) problems.push('opponentSummary 值非數字');
    } catch (e) { problems.push(`opponentSummary 拋錯: ${e.message}`); }
  }
  return problems;
}

// ---- 場上卡徽章：據點不顯示 BP0（像精靈混淆），改標卡種 ----
export function fieldBadgeText(card, inst) {
  const type = card?.type || '';
  const cores = Array.isArray(inst?.cores) ? inst.cores.length : 0;
  if (type === 'nexus' && !inst?.animated) return { main: '🏛️ 據點', lvText: '', bpText: '🏛️ 據點', cores: `◆${cores}` };
  const bp = Number(inst?.bp);
  // 批次91：卡下方金字「Lv1 3000」式（像參考站），不再 BP 黑條。
  const levels = Array.isArray(card?.bpLevels) ? card.bpLevels : [];
  let lv = levels.filter((l) => cores >= (l.cores || 0))
    .reduce((m, l) => Math.max(m, l.lv || 0), 0);
  // 批次110 P0（真機「真界放跟等級沒有反應」）：徽章原本只看核心數，
  // 魂核心真界放（引擎 Lv2/BP 跳階）徽章仍顯示 Lv1，像沒反應。
  // 優先用引擎快照帶的 lv（涵蓋 Lv 修正/視為），真界放魂核心至少 Lv2。
  if (Number.isFinite(Number(inst?.lv)) && Number(inst.lv) > 0) lv = Number(inst.lv);
  else if (inst?.soulCore && /[\[［]Lv2[\]］]\s*《真界放》/.test(`${card?.text || ''} ${card?.textZh || ''}`)) lv = Math.max(lv, 2); // 批次116 全形中文相容
  // 批次110 官方同構圖收尾：Lv 與 BP 拆開（Lv 青字/BP 黃字，官方卡下式），
  // main 保留合併字串相容舊呼叫端/測試。
  const hasBp = Number.isFinite(bp) && bp > 0;
  return { main: hasBp ? `${lv ? `Lv${lv} ` : ''}${bp}` : 'BP —',
    lvText: hasBp && lv ? `Lv${lv}` : '', bpText: hasBp ? `${bp}` : 'BP —',
    cores: `◆${cores}` };
}
export const CLASH_LABEL = '強制攔截（CLASH：對手有可攔截精靈時必須攔截；沒有則照常扣生命）';
