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
  rps: '猜拳決定先後攻',
  'rps-tie': '猜拳平手，再猜一次',
  'coin-toss': '擲幣決定先後攻',
  'first-player': '決定先後攻',
  mulligan: '開局換牌決定',
  'burst-summon': '爆發召喚',
  'brave-combine': 'Brave 合體',
  'brave-separate': 'Brave 分離',
  'swap-soul-core': '魂核心交換',
  'effect-accepted': '發動可選效果',
  'effect-declined': '不發動可選效果',
};

// Log 抽屜一行文字：優先用卡名（中文）＋動作，未知型別退回型別名，不噴 JSON。
// 批次50 P0：核心移動 log 的 target/source 是場上實例 uid（u16），
// 不是 cardId；舊版直接 nameOf(uid) 查卡名拋「未知卡片編號」，
// renderBoard 全崩、續局還原同一份 log 也救不回。uid 不查卡名，
// nameOf 拋錯也吞掉退回無名（Log 永遠不能弄崩盤面）。
const UID_LIKE = /^u\d+$/;
function safeLogName(nameOf, id) {
  if (!id || typeof id !== 'string' || UID_LIKE.test(id)) return null;
  try { return nameOf(id) || null; } catch { return null; }
}
const LOG_ACTION_LABELS = {
  clash: '強制攔截（CLASH）', destroy: '破壞', bounce: '回手牌',
  bpModify: 'BP 修正', mill: '牌庫送棄牌區', draw: '抽牌',
  coreToReserve: '核心回儲備', exhaust: '疲勞', refresh: '回復',
};
export function logLine(entry, nameOf = () => null) {
  if (!entry || typeof entry !== 'object') return '';
  const label = LOG_TYPE_LABELS[entry.type] || entry.type || '事件';
  const cardName = safeLogName(nameOf, entry.cardId);
  // 引擎新 log 帶 targetCardId/sourceCardId；舊存檔只有 uid 時不顯示名字。
  const targetName = safeLogName(nameOf, entry.targetCardId)
    || safeLogName(nameOf, entry.target)
    || safeLogName(nameOf, entry.sourceCardId);
  const who = entry.player === 0 || entry.player === 1 ? `P${entry.player + 1} ` : '';
  const parts = [who + label];
  if (cardName) parts.push(`「${cardName}」`);
  if (entry.action) parts.push(LOG_ACTION_LABELS[entry.action] || String(entry.action));
  if (targetName) parts.push(`→「${targetName}」`);
  if (entry.count) parts.push(`×${entry.count}`);
  // 核心移動 amount 是核心數不是 BP（舊版誤標 BP+1）。
  if (entry.amount && ['attach-core', 'detach-core', 'move-core'].includes(entry.type)) {
    parts.push(`◆×${entry.amount}`);
  } else if (entry.amount) parts.push(`BP${entry.amount > 0 ? '+' : ''}${entry.amount}`);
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

// ---- 批次49：對戰 Log 可讀性（回合分隔＋關鍵事件標示） ----
// 引擎 log 只有 step 事件帶 turn/activePlayer，其餘事件靠「最近一個
// step」歸屬回合；開局事件（猜拳/換牌/對局開始）在第一個 step 前，
// 歸「開局」組。顯示順序維持最新在上（玩家開 Log 先看剛發生的事）。
export const LOG_KEY_TYPES = new Set([
  'game-start', 'game-end', 'surrender', 'first-player', 'mulligan',
  'declare-attack', 'declare-block', 'combat-result', 'life-damage',
  'activate-burst', 'summon', 'awaken', 'vanish',
]);
export function isKeyLogEntry(entry) {
  return !!entry && LOG_KEY_TYPES.has(entry.type);
}
/**
 * 依回合分組（輸入時間序 log，輸出顯示序：新回合組在前、組內新→舊）。
 * 每組 { turn: number|null, activePlayer: 0|1|null, label, rows: [entry...] }；
 * step 事件本身不列入 rows（回合分隔標題已表達），但推進回合歸屬。
 */
export function groupLogByTurn(entries = []) {
  const groups = [];
  let current = null;
  const ensure = (turn, activePlayer) => {
    if (!current || current.turn !== turn) {
      current = { turn, activePlayer: activePlayer ?? null, rows: [] };
      groups.push(current);
    } else if (activePlayer !== null && activePlayer !== undefined) {
      current.activePlayer = activePlayer;
    }
    return current;
  };
  for (const e of entries || []) {
    if (!e || typeof e !== 'object') continue;
    if (e.type === 'step') {
      ensure(typeof e.turn === 'number' ? e.turn : null,
        e.activePlayer === 0 || e.activePlayer === 1 ? e.activePlayer : null);
      continue;
    }
    ensure(current ? current.turn : null, current?.activePlayer ?? null).rows.push(e);
  }
  const visible = groups.filter((g) => g.rows.length);
  return visible
    .map((g, i) => ({
      ...g,
      // 批次50 截斷修復：視窗從中途開始（第一組無回合歸屬且不是
      // 真開局事件，或第一個 step 已是第 2 回合以後）時，舊事件
      // 標「更早紀錄」而非誤標「開局」；真開局含 game-start/
      // first-player/mulligan 才標開局。
      label: g.turn === null
        ? (g.rows.some((e) => ['game-start', 'first-player', 'mulligan'].includes(e.type))
          ? '開局' : '更早紀錄（視窗外回合已省略）')
        : `第 ${g.turn} 回合${g.activePlayer === 0 || g.activePlayer === 1 ? `・P${g.activePlayer + 1}` : ''}`,
      rows: [...g.rows].reverse(),
    }))
    .reverse();
}
