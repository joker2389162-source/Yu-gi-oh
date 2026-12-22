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

export function sanitizeAccessibility(raw) {
  const obj = raw && typeof raw === 'object' ? raw : {};
  return {
    fontSize: FONT_SIZES[obj.fontSize] ? obj.fontSize : 'medium',
    colorblind: obj.colorblind === true,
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
    root.style?.setProperty?.('--font-scale', String(FONT_SIZES[clean.fontSize].scale));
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
  if (fontSel) fontSel.value = settings.fontSize;
  if (colorChk) colorChk.checked = settings.colorblind;
  const update = (patch) => {
    settings = applyAccessibility(saveAccessibility({ ...settings, ...patch }, storage), doc);
    if (fontSel) fontSel.value = settings.fontSize;
    if (colorChk) colorChk.checked = settings.colorblind;
    onChange?.(settings);
    return settings;
  };
  fontSel?.addEventListener?.('change', () => update({ fontSize: fontSel.value }));
  colorChk?.addEventListener?.('change', () => update({ colorblind: colorChk.checked === true }));
  return { getSettings: () => settings, update };
}
