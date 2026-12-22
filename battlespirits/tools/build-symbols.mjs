// 產生 shared/data/symbols.json（卡片 id -> 符號數）。
//
// 背景：官方卡表頁（battlespirits.com/cardlist）沒有符號數欄位，cards.json
// 因此缺這項資料，引擎原本以顏色數近似（雙符號單色卡會少扣生命）。
// 本工具的做法：
//   1. 預設值：魔法=0；其餘以顏色數近似（上限2，六色視為1）。
//   2. 例外覆寫：Battle Spirits Wiki (Fandom) 的 Double/Triple/No symbol
//      分類（每張卡 wikitext 的 |symbols = 欄位圖示數），以卡號或日文卡名對照。
//   3. batspi wiki（バトルスピリッツ wiki）已驗證清單覆寫：雙符號究極14張、
//      雙符號 Brave 9張、三符號以上精靈。
// 抓取節制：MediaWiki API 批量查詢（每批25張）、請求間隔1.1秒。
// 使用方式：node tools/build-symbols.mjs（需要連外網）
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../shared/data');
const cards = JSON.parse(readFileSync(join(dataDir, 'cards.json'), 'utf-8')).cards;
const real = cards.filter((c) => !c.id.startsWith('DEMO'));

const symbols = {};
for (const c of real) {
  symbols[c.id] = c.type === 'magic' ? 0
    : (c.colors.length === 6 ? 1 : Math.min(Math.max(c.colors.length, 1), 2));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(params) {
  const url = 'https://battle-spirits.fandom.com/api.php?' +
    new URLSearchParams({ format: 'json', ...params });
  await sleep(1100);
  const res = await fetch(url, { headers: { 'User-Agent': 'BattleSpiritsFanGame/1.0 (personal project; symbol data)' } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}
async function categoryRows(cat) {
  const titles = [];
  let cont;
  do {
    const j = await api({ action: 'query', list: 'categorymembers', cmtitle: `Category:${cat}`, cmlimit: '500', ...(cont ? { cmcontinue: cont } : {}) });
    for (const m of j.query.categorymembers) if (m.ns === 0) titles.push(m.title);
    cont = j.continue?.cmcontinue;
  } while (cont);
  const rows = [];
  for (let i = 0; i < titles.length; i += 25) {
    const j = await api({ action: 'query', prop: 'revisions', rvprop: 'content', rvsection: '0', rvslots: 'main', titles: titles.slice(i, i + 25).join('|') });
    for (const p of Object.values(j.query.pages)) {
      const text = p.revisions?.[0]?.slots?.main?.['*'] || '';
      const img = text.match(/\|\s*image\s*=\s*([A-Za-z0-9][A-Za-z0-9\- ]*?)(?:\s|_|\.)/);
      const jp = text.match(/\|\s*(?:jpname|kanji)\s*=\s*([^\n|]+)/);
      const sym = text.match(/\|\s*symbols\s*=([^\n]*)/);
      rows.push({
        imageId: img ? img[1].trim() : null,
        jpname: jp ? jp[1].trim() : null,
        symCount: sym ? (sym[1].match(/core\.png/g) || []).length : null,
      });
    }
  }
  return rows;
}

const byId = new Map(cards.map((c) => [c.id, c]));
const norm = (s) => (s || '').replace(/{{[^}]*}}/g, '').replace(/[［\[]2[］\]]/g, '')
  .replace(/[\s・]/g, '').replace(/\(.*\)/g, '');
const byName = new Map();
for (const c of cards) {
  const k = norm(c.name);
  if (!byName.has(k)) byName.set(k, []);
  byName.get(k).push(c);
}

let applied = 0;
for (const cat of ['Double symbol', 'Triple symbol', 'No symbol']) {
  for (const r of await categoryRows(cat)) {
    if (!Number.isInteger(r.symCount)) continue;
    let c = r.imageId && byId.get(r.imageId.replace(/ /g, ''));
    if (!c && r.jpname && byName.get(norm(r.jpname))?.length === 1) c = byName.get(norm(r.jpname))[0];
    if (c && !c.id.startsWith('DEMO')) { symbols[c.id] = r.symCount; applied++; }
  }
}

// batspi wiki 已驗證清單（2026-12-22 查證）
const batspi = {
  2: ['BS30-X04', 'BS30-X05', 'BS30-X07', 'BS34-XX01', 'BS45-070', 'BS45-10thX01',
    'BS47-078', 'BS47-084', 'BS48-068', 'BS74-AX01', 'BS74-AX03', 'CB04-X04',
    'CB04-XX01', 'SD65-X01', // 雙符號究極
    'BS39-049', 'BS39-051', 'BS39-052', 'BS39-055', 'BS39-057', 'BS39-059',
    'BS44-10thX03', 'BS51-CP01', 'X13-12'], // 雙符號 Brave
  3: ['BS37-XX01', 'BS43-X01', 'BS45-X02', 'BS55-XX01'],
  6: ['P16-16', 'X015'],
};
for (const [n, ids] of Object.entries(batspi)) {
  for (const id of ids) if (byId.has(id)) symbols[id] = Number(n);
}

const sorted = Object.fromEntries(Object.entries(symbols).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(join(dataDir, 'symbols.json'), JSON.stringify(sorted));
const dist = {};
for (const c of real) dist[symbols[c.id]] = (dist[symbols[c.id]] || 0) + 1;
console.log(`完成：${real.length} 張，Fandom 例外套用 ${applied} 張，分布`, dist);
