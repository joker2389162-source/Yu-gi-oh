// 全屏戰場佈局的純函式（學官方教學 App 的佈局模式，樣式 CSS 自製）：
// 扇形手牌角度、生命水晶格、直式旋轉提示判斷、Log 抽屜文字。
// 抽成純函式讓 node 測試可以直接驗，不需要瀏覽器。

// 扇形手牌：第 i 張（共 n 張）的旋轉角與下沉量。
// 中央最直、最浮起，兩側逐漸傾斜下沉，像握在手裡的扇子。
export function fanTransform(i, n) {
  if (!n || n <= 1) return { rotate: 0, translateY: 0, zIndex: 1 };
  const mid = (n - 1) / 2;
  const offset = i - mid;
  const spread = Math.min(7, 42 / n); // 張數多時每張角度收斂，避免扇太開
  return {
    rotate: Math.round(offset * spread * 10) / 10,
    translateY: Math.round(Math.abs(offset) * Math.abs(offset) * 2.2),
    zIndex: i + 1,
  };
}

// 扇形手牌重疊量（px，負值 margin）：手牌越多重疊越多，
// 保證一排塞得進戰場中央寬度；點選抬起後看得清。
export function fanOverlap(n) {
  if (!n || n <= 1) return 0;
  if (n <= 4) return -18;
  if (n <= 6) return -34;
  if (n <= 8) return -48;
  return -60;
}

// 生命水晶格：固定至少 3x2=6 格（官方佈局），生命超過 6 時格子跟著長。
export function lifeCrystals(life) {
  const filled = Math.max(0, Math.floor(life) || 0);
  const total = Math.max(6, filled);
  return Array.from({ length: total }, (_, i) => i < filled);
}

// 直式手機進對戰：全屏提示旋轉（橫過來自動消失）。
// 桌面窄視窗（寬 > 900）不擋；使用者按過「仍要直式玩」就不再擋。
export function isPortraitViewport({ width, height } = {}) {
  if (!width || !height) return false;
  return height > width;
}

export function shouldShowRotateOverlay({ width, height, dismissed = false } = {}) {
  if (dismissed) return false;
  if (!width || !height) return false;
  return isPortraitViewport({ width, height }) && width <= 900;
}

const LOG_TYPE_LABELS = {
  'game-start': '對局開始',
  step: '步驟推進',
  'declare-attack': '宣告攻擊',
  'declare-block': '宣告攔截',
  'combat-result': '戰鬥結算',
  effect: '效果發動',
  'effect-skipped': '略過效果',
  summon: '召喚',
  play: '打出卡片',
  'set-burst': '設置爆發',
  'activate-burst': '發動爆發',
  'attach-core': '放置核心',
  'detach-core': '移除核心',
  'move-core': '移動核心',
  vanish: '卡片消失',
  awaken: '轉醒',
  'contract-to-hand': '契約卡入手',
  'game-end': '對局結束',
  surrender: '投降',
  draw: '抽牌',
  'life-damage': '生命傷害',
};

// Log 抽屜一行文字：優先用卡名（中文）＋動作，未知型別退回型別名，不噴 JSON。
export function logLine(entry, nameOf = () => null) {
  if (!entry || typeof entry !== 'object') return '';
  const label = LOG_TYPE_LABELS[entry.type] || entry.type || '事件';
  const cardName = entry.cardId ? nameOf(entry.cardId) : null;
  const targetName = entry.target && typeof entry.target === 'string' ? nameOf(entry.target) : null;
  const who = entry.player === 0 || entry.player === 1 ? `P${entry.player + 1} ` : '';
  const parts = [who + label];
  if (cardName) parts.push(`「${cardName}」`);
  if (entry.action) parts.push(String(entry.action));
  if (targetName) parts.push(`→「${targetName}」`);
  if (entry.count) parts.push(`×${entry.count}`);
  if (entry.amount) parts.push(`BP${entry.amount > 0 ? '+' : ''}${entry.amount}`);
  if (entry.step) parts.push(String(entry.step));
  return parts.join(' ');
}

// 批次44：對手資訊一條看完（生命/手牌/可用核心/牌庫/棄牌/爆發），
// 四角小字在直式太難找，戰場頂部中央加彙總條，純函式可測。
export function opponentSummary(p = {}) {
  const hand = p.handCount ?? (Array.isArray(p.hand) ? p.hand.length : 0);
  const trash = Array.isArray(p.cardTrash) ? p.cardTrash.length : (p.trashCount ?? 0);
  return [
    { icon: '❤️', label: '生命', value: p.life ?? 0 },
    { icon: '🃏', label: '手牌', value: hand },
    { icon: '◆', label: '可用核心', value: p.reserve ?? 0 },
    { icon: '🂠', label: '牌庫', value: p.deckCount ?? 0 },
    { icon: '🗑️', label: '棄牌', value: trash },
    { icon: '💥', label: '爆發', value: p.burstZoneCount ?? 0 },
  ];
}
export function opponentSummaryText(p = {}) {
  return opponentSummary(p).map((s) => `${s.label} ${s.value}`).join('・');
}
