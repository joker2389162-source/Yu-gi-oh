// 預組目錄（批次35）：預組大幅擴充後，VS 選牌組需要依賽制/顏色/
// 主題/來源篩選、隨機選一副、與玩法介紹。本模組是純函式（不碰
// DOM），playUI 負責渲染；starters.json 每副帶 meta：
//   color: 'red'|'purple'|'green'|'white'|'yellow'|'blue'|'multi'
//   theme: 主題標籤（快攻/控制/契約/合體/煌臨/爆發/官方預組…）
//   source: 'official'（官方預組還原）|'custom'（自製主題）|'demo'
//   sourceSet: 官方產品代碼（official 才有，如 26RSD01）
//   difficulty: 1 入門 / 2 進階 / 3 熟練
//   desc: 玩法一句話
//   coreCardId: 核心卡（VS 畫面顯示卡圖；缺省用 main 第一張）
// 舊預組若缺 meta，starterMeta() 會依 group/id 推導保底值，不會壞。

export const STARTER_COLORS = [
  { id: 'all', label: '全部顏色' },
  { id: 'red', label: '🔴 赤' },
  { id: 'purple', label: '🟣 紫' },
  { id: 'green', label: '🟢 綠' },
  { id: 'white', label: '⚪ 白' },
  { id: 'yellow', label: '🟡 黃' },
  { id: 'blue', label: '🔵 藍' },
  { id: 'multi', label: '🌈 多色' },
];

export const STARTER_SOURCES = [
  { id: 'all', label: '全部來源' },
  { id: 'official', label: '🏷️ 官方預組' },
  { id: 'custom', label: '🛠️ 自製主題' },
  { id: 'demo', label: '🎓 示範教學' },
];

export const STARTER_FORMATS = [
  { id: 'all', label: '全部賽制' },
  { id: 'standard', label: '標準賽' },
  { id: 'eternal', label: '永恆賽' },
];

export const DIFFICULTY_LABELS = { 1: '入門', 2: '進階', 3: '熟練' };

const COLOR_BY_ID_TOKEN = {
  RED: 'red', PURPLE: 'purple', GREEN: 'green',
  WHITE: 'white', YELLOW: 'yellow', BLUE: 'blue',
};

export function starterMeta(deck) {
  const meta = deck?.meta || {};
  let color = meta.color || null;
  if (!color && deck?.id) {
    for (const [token, c] of Object.entries(COLOR_BY_ID_TOKEN)) {
      if (deck.id.includes(token)) { color = c; break; }
    }
  }
  return {
    color: color || 'multi',
    theme: meta.theme || (deck?.group === 'demo' ? '教學' : '主題構築'),
    source: meta.source || (deck?.group === 'demo' ? 'demo' : 'custom'),
    sourceSet: meta.sourceSet || null,
    difficulty: [1, 2, 3].includes(meta.difficulty) ? meta.difficulty : 2,
    desc: meta.desc || '',
    coreCardId: meta.coreCardId || deck?.contractCardId || deck?.main?.[0]?.id || null,
  };
}

/** 主題清單（依出現順序去重），供篩選下拉。 */
export function starterThemes(starters) {
  const seen = [];
  for (const s of starters || []) {
    const t = starterMeta(s).theme;
    if (t && !seen.includes(t)) seen.push(t);
  }
  return seen;
}

/**
 * 篩選預組。filter: { format, color, theme, source }，'all'/空值=不限。
 * 回傳符合的預組陣列（原順序）。
 */
export function filterStarters(starters, filter = {}) {
  const { format = 'all', color = 'all', theme = 'all', source = 'all' } = filter || {};
  return (starters || []).filter((s) => {
    const m = starterMeta(s);
    if (format !== 'all' && s.format !== format) return false;
    if (color !== 'all' && m.color !== color) return false;
    if (theme !== 'all' && m.theme !== theme) return false;
    if (source !== 'all' && m.source !== source) return false;
    return true;
  });
}

/**
 * 隨機選一副（可先篩選）。rng 可注入（測試用），回傳 deck 或 null。
 * excludeId：避免隨機到跟目前同一副（清單只剩它時仍回傳它）。
 */
export function randomStarter(starters, filter = {}, { rng = Math.random, excludeId = null } = {}) {
  let pool = filterStarters(starters, filter);
  if (!pool.length) return null;
  if (excludeId && pool.length > 1) pool = pool.filter((s) => s.id !== excludeId);
  const idx = Math.min(pool.length - 1, Math.floor(rng() * pool.length));
  return pool[idx];
}

/** 依來源分組（官方/自製/示範），供 optgroup 渲染。 */
export function groupStarters(starters) {
  const groups = [
    { id: 'official-standard', label: '🏷️ 官方預組・標準賽', list: [] },
    { id: 'official-eternal', label: '🏷️ 官方預組・永恆賽', list: [] },
    { id: 'custom-standard', label: '🛠️ 自製主題・標準賽', list: [] },
    { id: 'custom-eternal', label: '🛠️ 自製主題・永恆賽', list: [] },
    { id: 'demo', label: '🎓 示範教學預組', list: [] },
  ];
  for (const s of starters || []) {
    const m = starterMeta(s);
    const key = m.source === 'demo' ? 'demo' : `${m.source}-${s.format}`;
    const g = groups.find((x) => x.id === key) || groups[groups.length - 1];
    g.list.push(s);
  }
  return groups.filter((g) => g.list.length);
}

/** 預組計數摘要（UI 顯示「共 N 副」與測試對帳）。 */
export function starterCounts(starters) {
  const counts = { total: 0, standard: 0, eternal: 0, official: 0, custom: 0, demo: 0 };
  for (const s of starters || []) {
    counts.total++;
    const source = starterMeta(s).source;
    if (source !== 'demo' && s.format === 'standard') counts.standard++;
    if (source !== 'demo' && s.format === 'eternal') counts.eternal++;
    counts[source]++;
  }
  return counts;
}

// ---- 預組編目（批次95，學參考站歷代編號展廊）----
// 官方預組用產品代碼（26RSD01…/SD59…）；自製/示範依賽制內序號
// 編 C-01…/D-01…，展廊與下拉都看得到編號，方便對照與搜尋。
export function starterCatalogNo(deck, starters = []) {
  const m = starterMeta(deck);
  if (m.sourceSet) return m.sourceSet;
  const prefix = m.source === 'demo' ? 'D' : 'C';
  const peers = (starters || []).filter((x) => {
    const xm = starterMeta(x);
    return xm.source === m.source && !xm.sourceSet
      && (m.source === 'demo' || x.format === deck?.format);
  });
  const idx = peers.findIndex((x) => x.id === deck?.id);
  const fmt = m.source === 'demo' ? '' : (deck?.format === 'eternal' ? 'E' : 'S');
  return `${prefix}${fmt}-${String((idx >= 0 ? idx : peers.length) + 1).padStart(2, '0')}`;
}

/** 系列分組：官方依代碼字首（26RSD/SD），自製/示範各一組，附計數。 */
export function starterSeriesGroups(starters) {
  const groups = new Map();
  for (const s of starters || []) {
    const m = starterMeta(s);
    let id, label;
    if (m.sourceSet) {
      const head = m.sourceSet.replace(/\d+$/, '');
      id = `official-${head}`; label = `🏷️ 官方 ${head} 系列`;
    } else if (m.source === 'demo') { id = 'demo'; label = '🎓 示範教學'; }
    else { id = `custom-${s.format}`; label = `🛠️ 自製主題・${s.format === 'eternal' ? '永恆賽' : '標準賽'}`; }
    if (!groups.has(id)) groups.set(id, { id, label, list: [] });
    groups.get(id).list.push(s);
  }
  return [...groups.values()].map((g) => ({ ...g, count: g.list.length }));
}
