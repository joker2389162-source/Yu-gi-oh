// 完整一局體驗打磨（批次48）：從首頁到結算的摩擦點清單化，
// 並提供預組搜尋/收藏與無障礙稽核的純函式（不碰 DOM，playUI 渲染）。
import { starterMeta } from './starterCatalog.js';

/** 一局旅程摩擦清單：每步「玩家卡在哪」與本批/既有修法，測試守住不回歸。 */
export const JOURNEY_FRICTIONS = [
  { step: '首頁', friction: '預設停在卡片資料庫，想打牌要先找對戰分頁', fix: '對戰分頁頂部快速開始列一鍵開局（批次40）' },
  { step: '選預組', friction: '68 副只能下拉捲，記得名字也找不到', fix: '關鍵字搜尋（名稱/主題/官方代碼）＋收藏常用＋只看收藏（批次48）' },
  { step: '開局', friction: '猜拳/換牌被提示開關連帶跳過', fix: '開局路徑單一來源判定（批次44/45）' },
  { step: '主要步驟', friction: '核心控制列蓋住自己精靈卡面', fix: '收合晶片，點開才展開（批次47）' },
  { step: '看效果', friction: '棄牌區只列卡名，看不到效果要另外搜', fix: '棄牌區點卡名直接放大看效果（批次48）' },
  { step: '看效果', friction: '放大圖只能點關閉，鍵盤 Esc 無效、焦點不進面板', fix: 'role=dialog＋Esc 關閉＋焦點移至關閉鈕（批次48）' },
  { step: '攻擊', friction: 'Flash 連按兩次不知是誰的時機', fix: '標示你的/對手的 Flash 時機（批次46）' },
  { step: '卡住', friction: '等待狀態無說明、無逃生門', fix: '卡住提示列＋選單逃生門（批次45）' },
  { step: '結算', friction: '不知為何輸贏、再戰要回選單重選', fix: '勝負原因＋戰績變化＋再來一場/換預組（批次43）' },
  { step: '觸控', friction: '部分小按鈕熱區不足 44px、提示字太小', fix: '熱區/字體稽核清單守門（批次48）' },
];

export const STARTER_FAVORITES_KEY = 'bs_starter_favorites_v1';

export function sanitizeFavorites(raw) {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((x) => typeof x === 'string' && x))];
}

export function loadStarterFavorites(storage) {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!store) return [];
  try { return sanitizeFavorites(JSON.parse(store.getItem(STARTER_FAVORITES_KEY) || '[]')); }
  catch { return []; }
}

export function saveStarterFavorites(favorites, storage) {
  const clean = sanitizeFavorites(favorites);
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  try { store?.setItem(STARTER_FAVORITES_KEY, JSON.stringify(clean)); } catch { /* 隱私模式不保存 */ }
  return clean;
}

/** 切換收藏，回傳新清單（不改原陣列）。 */
export function toggleStarterFavorite(favorites, id) {
  const list = sanitizeFavorites(favorites);
  if (!id) return list;
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}

/**
 * 預組關鍵字搜尋：比對名稱/id/主題/玩法說明/官方代碼（不分大小寫）。
 * 空關鍵字回原清單。
 */
export function searchStarters(starters, query = '') {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [...(starters || [])];
  return (starters || []).filter((s) => {
    const m = starterMeta(s);
    return [s.name, s.id, m.theme, m.desc, m.sourceSet]
      .some((v) => String(v || '').toLowerCase().includes(q));
  });
}

/**
 * 搜尋＋收藏整理：favoritesOnly 只留收藏；收藏排前面（⭐ 一眼看到常用）。
 */
export function applyStarterSearch(starters, { query = '', favorites = [], favoritesOnly = false } = {}) {
  const favs = new Set(sanitizeFavorites(favorites));
  let list = searchStarters(starters, query);
  if (favoritesOnly) list = list.filter((s) => favs.has(s.id));
  return [...list].sort((a, b) => Number(favs.has(b.id)) - Number(favs.has(a.id)));
}

// ---- 無障礙稽核（批次48）：對比與觸控熱區 ----

export const TOUCH_TARGET_MIN_PX = 44;
/** 關鍵互動元素選擇器：CSS 必須給 min-height ≥44px（測試掃 style.css）。 */
export const TOUCH_TARGET_SELECTORS = [
  '.trash-view-btn', '.trash-card-btn', '.trash-view-close', '.card-zoom-close',
  '.starter-filter select', '.starter-search-input', '.starter-fav-toggle',
  '.begin-battle-btn', '.difficulty-btn',
];

function luminance(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return null;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(m[1].slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 對比比值（1~21）；顏色格式不對回 null。 */
export function contrastRatio(fg, bg) {
  const a = luminance(fg); const b = luminance(bg);
  if (a === null || b === null) return null;
  const [hi, lo] = a >= b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
}

/** 一般文字需 ≥4.5、大字/粗體 ≥3（WCAG AA）。 */
export function meetsContrast(fg, bg, { large = false } = {}) {
  const ratio = contrastRatio(fg, bg);
  return ratio !== null && ratio >= (large ? 3 : 4.5);
}
