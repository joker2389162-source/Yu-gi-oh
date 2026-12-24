// 批次51：Log／渲染防崩總稽核。
// 背景：批次50 修了核心移動 log 的 uid 查名崩盤，但盤面渲染仍有多處
// db.getCard(id)?.nameZh——getCard 查不到是「拋錯」不是回 null，
// optional chain 救不了；舊存檔/續局/線上 state 只要有一張卡 id
// 對不上（卡池未載完、舊版存檔、新彈未同步），整個 renderBoard 就崩。
// 原則：渲染永遠不拋錯。查不到卡 → 佔位卡（顯示「未知卡片」，
// 型別/費用給安全預設讓費用與型別判斷不崩）；log 欄位型別不對 →
// 忽略該欄位。引擎邏輯仍用 getCard 嚴格查（錯誤要在操作時浮現），
// 只有顯示路徑走這裡。

export function unknownCard(id) {
  return {
    id: typeof id === 'string' ? id : '',
    name: '未知卡片', nameZh: '未知卡片',
    type: 'spirit', colors: [], cost: 99, text: '', textZh: '',
    bpLevels: [], symbolCount: 1, costAlleviationColor: null,
    costAlleviationCount: 0, kourin: null, summonCondition: null,
    unknown: true,
  };
}

/** 安全查卡：任何失敗（無 db、id 非字串、查不到、getCard 拋錯）回佔位卡。 */
export function safeCard(db, id) {
  if (!db || typeof id !== 'string' || !id) return unknownCard(id);
  try {
    if (typeof db.hasCard === 'function' && !db.hasCard(id)) return unknownCard(id);
    const card = db.getCard(id);
    return card && typeof card === 'object' ? card : unknownCard(id);
  } catch {
    return unknownCard(id);
  }
}

export function safeCardName(db, id, fallback = '卡片') {
  const card = safeCard(db, id);
  return card.nameZh || card.name || fallback;
}

/** nameOf 函式安全版：拋錯/回非字串都退回 null，給 log 顯示用。 */
export function safeNameOf(nameOf, id) {
  if (typeof nameOf !== 'function' || !id || typeof id !== 'string') return null;
  if (/^u\d+$/.test(id)) return null; // 場上實例 uid 不是 cardId
  try {
    const name = nameOf(id);
    return typeof name === 'string' && name ? name : null;
  } catch {
    return null;
  }
}

export function safeArray(v) {
  return Array.isArray(v) ? v : [];
}

export function safeNumber(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function safeText(v, fallback = '') {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return fallback;
}

// ---- 批次51：核心操作回饋文案（純函式） ----
// 玩家按 ＋/−/搬→/魂/合體/煌臨 後，盤面數字變了但沒有一句話確認
// 「發生了什麼、變成 Lv 幾」，實測容易誤以為沒生效而連按。
const CORE_ACTION_LABELS = {
  attach: '放上核心', detach: '移回核心', move: '搬移核心',
  'soul-attach': '放上魂核心', 'soul-detach': '魂核心移回儲備',
  'soul-swap': '魂核心交換', combine: 'Brave 合體', separate: 'Brave 分離',
  kourin: '煌臨', 'soul-kourin': '契約煌臨',
};
export function coreActionFeedback(action, { cardName = '', targetName = '', cores = null, level = null, bp = null } = {}) {
  const label = CORE_ACTION_LABELS[action] || '核心操作';
  const who = cardName ? `「${cardName}」` : '';
  const to = targetName && targetName !== cardName ? ` →「${targetName}」` : '';
  const state = [
    cores != null ? `◆${cores}` : '',
    level != null ? `Lv${level}` : '',
    bp != null ? `BP ${bp}` : '',
  ].filter(Boolean).join('・');
  return `✅ ${label}${who ? `：${who}` : ''}${to}${state ? `（${state}）` : ''}`;
}

// ---- 批次51：Flash 自動略過（玩家可選，預設關） ----
// 攻擊流程每下都要點 Flash→攔截→Flash；手上沒有可打的 Flash 魔法
// （或打不起）時，這兩次點擊純屬儀式。開啟後：輪到自己 Flash 優先權
// 且手上無可用的 Flash 魔法/煌臨時自動放棄；有得打就停下來讓玩家選。
// 預設關閉，不改變既有玩家習慣；設定面板與對戰選單都可切換。
export const FLASH_AUTO_PASS_KEY = 'bs_flash_auto_pass';
export function shouldAutoPassFlash({
  enabled = false, isFlashPriority = false, hasPlayableFlash = false,
  winner = null, pendingEffectChoice = false, spectator = false,
} = {}) {
  if (!enabled || spectator) return false;
  if (winner !== null && winner !== undefined) return false;
  if (!isFlashPriority || hasPlayableFlash || pendingEffectChoice) return false;
  return true;
}
