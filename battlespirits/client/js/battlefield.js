// 全屏戰場佈局的純函式（學官方教學 App 的佈局模式，樣式 CSS 自製）：
// 扇形手牌角度、生命水晶格、直式旋轉提示判斷、Log 抽屜文字。
// 抽成純函式讓 node 測試可以直接驗，不需要瀏覽器。
import { logSideLabel, logCardSidePrefix } from './batch69Ux.js'; // 批次69 log 方別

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
  // 批次121：舊值 -48/-60 配最小卡寬 64px 只露出 4–16px，
  // 整張手牌被蓋住點不到。收斂重疊，保證每張至少露出約 26px。
  if (!n || n <= 1) return 0;
  if (n <= 4) return -14;
  if (n <= 6) return -24;
  if (n <= 8) return -32;
  return -38;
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
  'level-change': '等級變化', // 批次110 P0 真界放/Lv 反應
  'effect-accepted': '發動可選效果',
  'battle-ended-by-effect': '效果結束戰鬥',
  'brave-bounce': 'Brave 回手牌',
  'brave-combine-kourin': 'Brave 合體煌臨',
  'brave-destroy-standby': 'Brave 破壞待機',
  'brave-release-locked': 'Brave 解除鎖定',
  'brave-separate-effect': 'Brave 分離效果',
  'brave-separate-trash': 'Brave 分離送棄牌區',
  'brave-standby-leave': 'Brave 待機離場',
  'brave-stays': 'Brave 留場',
  'brave-trash': 'Brave 送棄牌區',
  'burst-skipped': '略過爆發',
  'burst-window-expired': '爆發窗口過期',
  'combat-pay': '戰鬥付費',
  'contract-soul-choice': '契約魂狀態選擇',
  'contract-soul-state': '契約魂狀態',
  'cost-alleviated': '費用輕減',
  destroy: '破壞',
  'effect-chosen': '選擇效果',
  'encore-return': '安可回場',
  'exile-replacement-hand': '除外替代回手牌',
  'exile-replacement-summon': '除外替代召喚',
  'exile-self-next-turn': '下回合除外',
  'flash-pass': '略過 Flash',
  'flash-used': '使用 Flash',
  'keisho-exile': '継召除外',
  kourin: '煌臨',
  'kourin-from-soul-base': '魂狀態煌臨',
  'lose-avoided': '避免敗北',
  'magic-return': '魔法回手牌',
  manifest: '顯現',
  'multi-block': '多重攔截',
  'pay-cost-from-field': '場上核心付費',
  'play-magic': '使用魔法',
  'return-to-hand-instead': '改回手牌',
  sacrifice: '犧牲',
  'search-leftover': '搜尋剩餘卡處理',
  'set-mirage': '設置幻影',
  'soul-kourin': '魂煌臨',
  'soul-summon': '魂召喚',
  'standby-leave': '待機離場',
  'standby-transition': '進入待機',
  survive: '存活',
  tensho: '天翔',
  'trigger-order': '誘發順序選擇',
  'u-trigger': '究極誘發',
  'u-trigger-guard': '究極誘發守衛',
  'u-trigger-hit-effect': '究極誘發命中效果',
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
  clash: '強制攔截（CLASH：有可攔截精靈時必須攔截）', destroy: '破壞', bounce: '回手牌',
  bpModify: 'BP 修正', mill: '牌庫送棄牌區', draw: '抽牌',
  coreToReserve: '核心回儲備', exhaust: '疲勞', refresh: '回復',
};
export function logLine(entry, nameOf = () => null, viewer = null) {
  if (!entry || typeof entry !== 'object') return '';
  // 批次51：欄位型別防禦——舊存檔/線上 state 的 log 可能帶怪型別，
  // 顯示路徑永遠不拋錯、不噴 [object Object]。
  const type = typeof entry.type === 'string' ? entry.type : '';
  const label = LOG_TYPE_LABELS[type] || type || '事件';
  const cardName = safeLogName(nameOf, entry.cardId);
  // 引擎新 log 帶 targetCardId/sourceCardId；舊存檔只有 uid 時不顯示名字。
  const targetName = safeLogName(nameOf, entry.targetCardId)
    || safeLogName(nameOf, entry.target)
    || safeLogName(nameOf, entry.sourceCardId);
  // 批次69：viewer 已知時標你/對手，同名卡分得清是誰的（實測 v68
  // 「太陽斯波恩被破壞」看不出方別）；觀戰維持 P1/P2。
  const side = logSideLabel(entry.player, viewer);
  const who = side ? `${side} ` : '';
  const parts = [who + label];
  if (cardName) parts.push(`「${logCardSidePrefix(entry.player, viewer)}${cardName}」`);
  if (typeof entry.action === 'string' && entry.action) {
    parts.push(LOG_ACTION_LABELS[entry.action] || entry.action);
  }
  if (targetName) {
    const tSide = logCardSidePrefix(entry.targetPlayer ?? entry.ownerIdx, viewer);
    parts.push(`→「${tSide}${targetName}」`);
  }
  const count = Number(entry.count);
  if (Number.isFinite(count) && count) parts.push(`×${count}`);
  const amount = Number(entry.amount);
  // 核心移動 amount 是核心數不是 BP（舊版誤標 BP+1）。
  if (Number.isFinite(amount) && amount && ['attach-core', 'detach-core', 'move-core'].includes(type)) {
    parts.push(`◆×${amount}`);
  } else if (Number.isFinite(amount) && amount) parts.push(`BP${amount > 0 ? '+' : ''}${amount}`);
  if (type === 'level-change' && entry.fromLv != null && entry.toLv != null) {
    parts.push(`Lv${entry.fromLv}→Lv${entry.toLv}${entry.shinKaihou ? '《真界放》' : ''}${entry.bp ? ` BP${entry.bp}` : ''}`);
  }
  if (typeof entry.step === 'string' && entry.step) parts.push(entry.step);
  return parts.join(' ');
}

// 批次44：對手資訊一條看完（生命/手牌/可用核心/牌庫/棄牌/爆發），
// 四角小字在直式太難找，戰場頂部中央加彙總條，純函式可測。
export function opponentSummary(p = {}) {
  const src = p && typeof p === 'object' ? p : {};
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const hand = src.handCount ?? (Array.isArray(src.hand) ? src.hand.length : 0);
  const trash = Array.isArray(src.cardTrash) ? src.cardTrash.length : (src.trashCount ?? 0);
  return [
    { icon: '❤️', label: '生命', value: num(src.life) },
    { icon: '🃏', label: '手牌', value: num(hand) },
    { icon: '◆', label: '可用核心', value: num(src.reserve) },
    { icon: '🂠', label: '牌庫', value: num(src.deckCount) },
    { icon: '🗑️', label: '棄牌', value: num(trash) },
    { icon: '💥', label: '爆發', value: num(src.burstZoneCount) },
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
export function groupLogByTurn(entries = [], viewer = null) {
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
  for (const e of Array.isArray(entries) ? entries : []) { // 批次51：非陣列不拋錯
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
        : `第 ${g.turn} 回合${g.activePlayer === 0 || g.activePlayer === 1 ? `・${viewer === 0 || viewer === 1 ? (g.activePlayer === viewer ? '你的回合' : '對手回合') : `P${g.activePlayer + 1}`}` : ''}`,
      rows: [...g.rows].reverse(),
    }))
    .reverse();
}

// ---- 批次77：對戰紀錄時間軸（T1/T2 分回合＋卡名標籤）----
// 借鏡參考站時間軸概念：回合組標 T{n} 短標籤、每列把涉及卡名抽成
// 標籤（主卡/目標卡，帶方別），掃讀時先看標籤再看內文。純函式、
// 防禦同 logLine（uid 不查名、nameOf 拋錯吞掉），永不弄崩盤面。
export function logCardTags(entry, nameOf = () => null, viewer = null) {
  return logCardTagItems(entry, nameOf, viewer).map((t) => t.label);
}
// 批次78：標籤帶 cardId，紀錄裡點標籤開卡片詳情（zoom）。
// 查不到名（uid/壞資料）不產生標籤，同 logCardTags 防禦。
export function logCardTagItems(entry, nameOf = () => null, viewer = null) {
  if (!entry || typeof entry !== 'object') return [];
  const items = [];
  const main = safeLogName(nameOf, entry.cardId);
  if (main) items.push({ label: `${logCardSidePrefix(entry.player, viewer)}${main}`, cardId: entry.cardId });
  const targetId = [entry.targetCardId, entry.target, entry.sourceCardId]
    .find((id) => safeLogName(nameOf, id));
  if (targetId) {
    const t = `${logCardSidePrefix(entry.targetPlayer ?? entry.ownerIdx, viewer)}${safeLogName(nameOf, targetId)}`;
    if (!items.some((i) => i.label === t)) items.push({ label: t, cardId: targetId });
  }
  return items;
}
// 批次79：對戰紀錄篩選（全部/只看效果/只看攻擊）；
// 批次80：再加召喚/登場與核心兩類，查展開與核心流向不用翻全部。
export const LOG_FILTERS = [
  { id: 'all', label: '全部' },
  { id: 'effect', label: '✨ 只看效果' },
  { id: 'attack', label: '⚔️ 只看攻擊' },
  { id: 'summon', label: '🃏 只看召喚' },
  { id: 'core', label: '◆ 只看核心' },
];
const LOG_SUMMON_TYPES = new Set([
  'summon', 'burst-summon', 'soul-summon', 'exile-replacement-summon',
  'manifest', 'kourin', 'soul-kourin', 'brave-combine-kourin',
  'encore-return', 'play',
]);
const LOG_CORE_TYPES = new Set([
  'attach-core', 'detach-core', 'move-core', 'swap-soul-core', 'level-change',
  'pay-cost-from-field', 'cost-alleviated',
]);
const LOG_EFFECT_TYPES = new Set([
  'effect', 'effect-skipped', 'effect-declined', 'effect-chosen', 'effect-accepted',
  'activate-burst', 'play-magic', 'flash-used', 'trigger-order',
  'u-trigger', 'u-trigger-hit-effect', 'u-trigger-guard',
]);
const LOG_ATTACK_TYPES = new Set([
  'declare-attack', 'declare-block', 'multi-block', 'combat-result',
  'combat-pay', 'life-damage', 'flash-pass',
]);
export function logEntryCategory(entry) {
  if (!entry || typeof entry !== 'object') return 'other';
  // 核心類優先：效果把核心送回儲備（action coreToReserve）也算核心，
  // 查核心流向時找得到；戰鬥付費仍歸攻擊（戰鬥流程的一部分）。
  if (LOG_CORE_TYPES.has(entry.type) || entry.action === 'coreToReserve') return 'core';
  if (LOG_SUMMON_TYPES.has(entry.type)) return 'summon';
  if (LOG_EFFECT_TYPES.has(entry.type)) return 'effect';
  if (LOG_ATTACK_TYPES.has(entry.type)) return 'attack';
  return 'other';
}
/** 篩選時間軸分組：保留回合標籤、空組移除；未知篩選＝全部。 */
export function filterLogTimeline(groups = [], filter = 'all') {
  const list = Array.isArray(groups) ? groups : [];
  if (!LOG_FILTERS.some((f) => f.id === filter && f.id !== 'all')) return list;
  return list
    .map((g) => ({ ...g, rows: (g.rows || []).filter((r) => (r.category || logEntryCategory(r.entry)) === filter) }))
    .filter((g) => g.rows.length);
}
export function logTimeline(entries = [], viewer = null, nameOf = () => null) {
  return groupLogByTurn(entries, viewer).map((g) => ({
    ...g,
    tLabel: typeof g.turn === 'number' ? `T${g.turn}` : (g.label.startsWith('開局') ? '開局' : '更早'),
    rows: g.rows.map((e) => ({
      entry: e,
      category: logEntryCategory(e),
      key: isKeyLogEntry(e),
      text: logLine(e, nameOf, viewer),
      tags: logCardTags(e, nameOf, viewer),
      tagItems: logCardTagItems(e, nameOf, viewer),
    })),
  }));
}
