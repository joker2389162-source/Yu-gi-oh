// 無障礙設定（批次10）：字體大小（小/中/大）與色弱模式。
// - 字體：CSS 變數 --font-scale + html[data-font-size]，style.css 以
//   rem 換算主要文字大小；設定存 localStorage，開啟時先套用避免閃爍。
// - 色弱：核心顏色（赤/紫/綠/白/黃/藍）加形狀＋文字標籤（如 ●赤、▲藍），
//   戰場場上卡、卡片格子、牌組分析、戰績對手顏色都會顯示 .color-badges，
//   CSS 只在 html[data-colorblind="on"] 時顯示，開關即時生效不用重畫。
// 純函式與 storage 分離（storage 可注入假物件），方便 Node 測試。

export const ACCESSIBILITY_KEY = 'bs_accessibility_v1';

export const FONT_SIZES = {
  small: { label: '小', scale: 0.9 },
  medium: { label: '中', scale: 1 },
  large: { label: '大', scale: 1.18 },
};

// 每色一個形狀：紅● 藍▲ 綠■ 黃★ 紫◆ 白○，形狀＋顏色名雙重辨識。
export const COLOR_SYMBOLS = {
  red: '●', blue: '▲', green: '■', yellow: '★', purple: '◆', white: '○',
};
export const COLOR_NAMES = {
  red: '赤', blue: '藍', green: '綠', yellow: '黃', purple: '紫', white: '白',
};

// 批次41：對戰動畫/AI 演出速度。normal=完整演出、fast=加速、off=跳過
// （AI 回合同步結算、CSS 動畫關閉）。舊設定無此欄位預設 normal。
export const ANIM_SPEEDS = {
  // 批次94 P0：新增慢速、標準預設放慢（Flash 看不清回報）。
  slow: { label: '慢速', fxScale: 1.4, aiBeatMs: 1200 },
  normal: { label: '標準', fxScale: 1, aiBeatMs: 900 },
  fast: { label: '快速', fxScale: 0.45, aiBeatMs: 350 },
  off: { label: '關閉', fxScale: 0, aiBeatMs: 0 },
};

// 批次84：疲勞樣式。art=卡圖橫置（預設，名稱徽章正向可讀）、
// card=整卡橫置（像實體卡，名稱徽章反向補正）、dim=只變暗。
export const EXHAUST_STYLE_IDS = ['art', 'card', 'dim'];

// 批次93：魔法/爆發大演出分級（學 Master Duel 開/每場一次/關）。
// always=每次播、once=同卡每場只播第一次、off=不播大演出。
export const REVEAL_FX_IDS = ['always', 'once', 'off'];

export function sanitizeAccessibility(raw) {
  const obj = raw && typeof raw === 'object' ? raw : {};
  return {
    fontSize: FONT_SIZES[obj.fontSize] ? obj.fontSize : 'medium',
    colorblind: obj.colorblind === true,
    animSpeed: ANIM_SPEEDS[obj.animSpeed] ? obj.animSpeed : 'normal',
    exhaustStyle: EXHAUST_STYLE_IDS.includes(obj.exhaustStyle) ? obj.exhaustStyle : 'art',
    revealFx: REVEAL_FX_IDS.includes(obj.revealFx) ? obj.revealFx : 'always',
    // 批次100：決策等待條/提示音開關（預設開，關閉只少提示不影響決策）。
    decisionWaitBar: obj.decisionWaitBar !== false,
    decisionCueSound: obj.decisionCueSound !== false,
    // 批次102：離開步驟守門（還有可打/可攻先提醒，預設開）。
    leaveStepGuard: obj.leaveStepGuard !== false,
  };
}

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadAccessibility(storage = defaultStorage()) {
  if (!storage) return sanitizeAccessibility(null);
  try {
    return sanitizeAccessibility(JSON.parse(storage.getItem(ACCESSIBILITY_KEY) || 'null'));
  } catch {
    return sanitizeAccessibility(null);
  }
}

export function saveAccessibility(settings, storage = defaultStorage()) {
  const clean = sanitizeAccessibility(settings);
  if (storage) {
    try {
      storage.setItem(ACCESSIBILITY_KEY, JSON.stringify(clean));
    } catch { /* 配額滿/隱私模式：設定不保存，但本次仍套用 */ }
  }
  return clean;
}

/**
 * 套用到文件：html dataset + --font-scale 變數。
 * doc 可注入假物件測試（需 documentElement.dataset/style.setProperty）。
 */
export function applyAccessibility(settings, doc = typeof document !== 'undefined' ? document : null) {
  const clean = sanitizeAccessibility(settings);
  if (doc?.documentElement) {
    const root = doc.documentElement;
    root.dataset.fontSize = clean.fontSize;
    root.dataset.colorblind = clean.colorblind ? 'on' : 'off';
    root.dataset.animSpeed = clean.animSpeed;
    root.dataset.exhaustStyle = clean.exhaustStyle;
    root.dataset.revealFx = clean.revealFx;
    root.dataset.decisionWaitBar = clean.decisionWaitBar ? 'on' : 'off';
    root.dataset.decisionCueSound = clean.decisionCueSound ? 'on' : 'off';
    root.dataset.leaveStepGuard = clean.leaveStepGuard ? 'on' : 'off';
    root.style?.setProperty?.('--font-scale', String(FONT_SIZES[clean.fontSize].scale));
    root.style?.setProperty?.('--fx-scale', String(ANIM_SPEEDS[clean.animSpeed].fxScale));
  }
  return clean;
}

/** 單色標籤：色弱模式「●赤」，一般模式「赤」；未知顏色原樣回傳。 */
export function colorLabel(color, { colorblind = false } = {}) {
  const name = COLOR_NAMES[color];
  if (!name) return String(color ?? '');
  return colorblind ? `${COLOR_SYMBOLS[color]}${name}` : name;
}

/** 多色標籤（卡片顏色列）：「●赤/▲藍」或「赤/藍」；無色回「無色」。 */
export function colorLabels(colors, opts = {}) {
  const list = (Array.isArray(colors) ? colors : []).filter(Boolean);
  if (!list.length) return '無色';
  return list.map((c) => colorLabel(c, opts)).join('/');
}

const escHtml = (v) => String(v ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

/**
 * 形狀＋文字顏色徽章 HTML（永遠渲染、CSS 依色弱模式顯示/隱藏，
 * 所以切換開關不用重畫戰場）。未知顏色不產生徽章。
 */
export function colorBadgesHtml(colors) {
  const list = (Array.isArray(colors) ? colors : []).filter((c) => COLOR_SYMBOLS[c]);
  if (!list.length) return '';
  const badges = list.map((c) =>
    `<span class="color-badge color-badge--${c}" title="${COLOR_NAMES[c]}色">${COLOR_SYMBOLS[c]}${COLOR_NAMES[c]}</span>`).join('');
  return `<span class="color-badges" role="img" aria-label="顏色：${escHtml(list.map((c) => COLOR_NAMES[c]).join('、'))}">${badges}</span>`;
}

/**
 * 初始化頂欄無障礙控制（index.html 的 #a11y-font-size / #a11y-colorblind）：
 * 載入設定先套用、綁定變更（存檔＋套用＋onChange 通知重畫文字標籤處）。
 * 找不到控制元素時只套用設定（其他頁面/測試環境不崩潰）。
 */
export function initAccessibility({ doc = typeof document !== 'undefined' ? document : null, storage, onChange } = {}) {
  let settings = applyAccessibility(loadAccessibility(storage), doc);
  const fontSel = doc?.getElementById?.('a11y-font-size');
  const colorChk = doc?.getElementById?.('a11y-colorblind');
  const animSel = doc?.getElementById?.('a11y-anim-speed');
  if (fontSel) fontSel.value = settings.fontSize;
  if (colorChk) colorChk.checked = settings.colorblind;
  if (animSel) animSel.value = settings.animSpeed;
  const update = (patch) => {
    settings = applyAccessibility(saveAccessibility({ ...settings, ...patch }, storage), doc);
    if (fontSel) fontSel.value = settings.fontSize;
    if (colorChk) colorChk.checked = settings.colorblind;
    if (animSel) animSel.value = settings.animSpeed;
    onChange?.(settings);
    return settings;
  };
  fontSel?.addEventListener?.('change', () => update({ fontSize: fontSel.value }));
  colorChk?.addEventListener?.('change', () => update({ colorblind: colorChk.checked === true }));
  animSel?.addEventListener?.('change', () => update({ animSpeed: animSel.value }));
  return { getSettings: () => settings, update };
}

// ---- 批次19：鍵盤操作對戰＋螢幕閱讀器標籤 ----

/**
 * 鍵盤事件 -> 對戰動作（純函式，playUI 依回傳執行）。
 * - 1~9：選取第 N 張手牌（開啟操作面板）
 * - e：下一步/結束步驟；l：開關對戰紀錄；m：開關選單
 * - p：不用 Flash 繼續／不攔截（依當下狀態由 playUI 決定）
 * - Escape：關閉面板/抽屜/選單
 * - ArrowLeft/Right：同組卡片間移動焦點（手牌或場上卡）
 * 輸入框打字、修飾鍵組合不攔截（回 null，讓瀏覽器/輸入法照常）。
 */
export function battleKeyAction(event = {}) {
  const key = String(event.key || '');
  if (!key || event.ctrlKey || event.metaKey || event.altKey) return null;
  const tag = String(event.targetTag || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select' || event.targetEditable) {
    return key === 'Escape' ? { type: 'close' } : null;
  }
  if (/^[1-9]$/.test(key)) return { type: 'select-hand', index: Number(key) - 1 };
  switch (key) {
    case 'e': case 'E': return { type: 'next-step' };
    case 'l': case 'L': return { type: 'toggle-log' };
    case 'm': case 'M': return { type: 'toggle-menu' };
    case 'p': case 'P': return { type: 'pass' };
    case 'Escape': return { type: 'close' };
    case 'ArrowLeft': return { type: 'focus-prev' };
    case 'ArrowRight': return { type: 'focus-next' };
    default: return null;
  }
}

/**
 * 戰場 aria 摘要（螢幕閱讀器 live region 用）：回合/步驟/雙方生命與
 * 場面數量/行動提示，一句話講完目前狀態。state 為引擎 getState 結果，
 * prompt 為畫面上的行動提示（可含 HTML，會剝除標籤）。
 */
export function boardAriaSummary(state, { viewer = 0, prompt = '', stepLabel = '' } = {}) {
  if (!state?.players?.length) return '';
  const me = state.players[viewer];
  const opp = state.players[viewer === 0 ? 1 : 0];
  const plainPrompt = String(prompt || '').replace(/<[^>]*>/g, '').trim();
  if (state.winner !== null && state.winner !== undefined) {
    return `對局結束，${state.winner === 'draw' ? '平手' : state.winner === viewer ? '你獲勝' : '對手獲勝'}。你的生命 ${me.life}，對手生命 ${opp.life}。`;
  }
  const parts = [
    `第 ${state.turnNumber} 回合${stepLabel ? `，${stepLabel}` : ''}`,
    state.activePlayerIndex === viewer ? '你的回合' : '對手回合',
    `你的生命 ${me.life}，可用核心 ${me.reserve}，付掉 ${me.coreTrash}，魂核心${me.soulCoreLocation === 'reserve' ? '在儲備' : '不在儲備'}，手牌 ${me.handCount ?? me.hand?.length ?? 0} 張，牌庫 ${me.deckCount} 張，棄牌 ${(me.cardTrash || []).length} 張，場上 ${me.field.length} 張`,
    `對手生命 ${opp.life}，可用核心 ${opp.reserve}，付掉 ${opp.coreTrash}，手牌 ${opp.handCount ?? opp.hand?.length ?? 0} 張，牌庫 ${opp.deckCount} 張，棄牌 ${(opp.cardTrash || []).length} 張，場上 ${opp.field.length} 張`,
  ];
  if (plainPrompt) parts.push(plainPrompt);
  return parts.join('。') + '。';
}

/** 手牌卡 aria-label：名稱＋費用＋可否打出（螢幕閱讀器逐張讀）。 */
export function handCardAriaLabel(card, { index = 0, costTotal = null, playable = null } = {}) {
  if (!card) return '手牌（隱藏）';
  const name = card.nameZh || card.name || '未知卡片';
  const bits = [`手牌第 ${index + 1} 張：${name}`];
  if (card.cost != null) bits.push(`費用 ${card.cost}${costTotal != null && costTotal !== card.cost ? `，實付 ${costTotal}` : ''}`);
  if (card.bp != null) bits.push(`BP ${card.bp}`);
  if (playable === true) bits.push('可以打出，按 Enter 開啟操作');
  else if (playable === false) bits.push('目前不能打出，按 Enter 看原因');
  return bits.join('，');
}

/** 場上卡 aria-label：誰的＋名稱＋BP＋核心＋狀態＋可否操作。 */
export function fieldCardAriaLabel(card, inst = {}, { owner = 'me', canAttack = false, canBlock = false } = {}) {
  if (!card) return '場上卡片';
  const name = card.nameZh || card.name || '未知卡片';
  const bits = [`${owner === 'me' ? '你的' : '對手的'}${name}`];
  if (inst.bp != null) bits.push(`BP ${inst.bp}`);
  bits.push(`核心 ${(inst.cores || []).length} 個`);
  if (inst.exhausted) bits.push('疲勞狀態');
  if (canAttack) bits.push('可以攻擊，按 Enter 宣告攻擊');
  else if (canBlock) bits.push('可以攔截，按 Enter 宣告攔截');
  else bits.push('按 Enter 放大看效果');
  return bits.join('，');
}
