// 缺卡補充包抓取工具（批次32）：從官方卡表補齊 cards.json 缺的卡，
// 產出 shared/data/cards-supplement.json（衍生檔，server/client 載入時合併，
// 不改 cards.json 本體）與 shared/data/real/<SET>.json 清單。
//
// 流程（禮貌限速：詳細頁每張間隔 400ms，個人/非商業用途）：
//   1. POST https://www.battlespirits.com/cardlist/index.php?search=true（prodid）
//      取得該彈列表（卡號/稀有度/卡名/費用/輕減圖示/屬性/類別/系統）。
//   2. 逐張 GET detail_iframe.php 補 BP/等級核心/效果文/區塊圖示/作品圖示/卡圖。
//      魂核心是圖示（ico_soulcore.png），解析時還原成（ソウルコア），
//      否則效果文會缺字、解析器也判不到魂核心條件。
//   3. 已在 cards.json 的再錄卡跳過；其餘轉成引擎卡片格式併入補充包。
//
// 使用方式：node tools/scrape-card-pool-supplement.mjs 26RBS03:62306 BS77:62307
//   （代碼:prodid；prodid 可在官方卡表頁的収録弾選單 option value 查到）
// 抓完後還要：補 text-zh-supplement.json 中文效果文、重跑
//   node tools/build-translation.mjs && node tools/build-name-translation.mjs
//   && node tools/build-client-data.mjs，並在 sets.json 新增系列條目、
//   symbols.json 補符號數（預設：魔法0、其餘顏色數上限2）。
//
// 散卡模式：node tools/scrape-card-pool-supplement.mjs --scattered
//   讀 real/*.json 清單中 cards.json 沒有的卡，逐張抓詳細頁補齊；
//   官方詳細頁為空的卡（多為 -RV X 復刻/EX 類）列出未補清單，不硬造資料。

import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../shared/data');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36',
  Referer: 'https://www.battlespirits.com/cardlist/',
};
const COLOR = { '赤': 'red', '紫': 'purple', '緑': 'green', '白': 'white', '黄': 'yellow', '青': 'blue' };
const TYPE = {
  'スピリット': 'spirit', 'アルティメット': 'ultimate', 'ブレイヴ': 'brave',
  'ネクサス': 'nexus', 'マジック': 'magic', '契約スピリット': 'spirit',
  '契約アルティメット': 'ultimate', '契約ネクサス': 'nexus',
  'トークンスピリット': 'spirit', 'トークンネクサス': 'nexus',
};
const strip = (s) => (s || '')
  .replace(/<img[^>]*ico_soulcore[^>]*>/g, '（ソウルコア）')
  .replace(/<br\s*\/?>/g, ' ')
  .replace(/<[^>]+>/g, '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
  .trim();

async function fetchList(prodid) {
  const r = await fetch('https://www.battlespirits.com/cardlist/index.php?search=true', {
    method: 'POST',
    headers: { ...HEADERS, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ prodid: String(prodid) }),
  });
  if (!r.ok) throw new Error(`list HTTP ${r.status}`);
  const t = await r.text();
  const entries = [];
  for (const b of t.split('<li class="cardCol').slice(1)) {
    const id = b.match(/<span class="num">([^<]+)<\/span>/)?.[1]?.trim();
    if (!id) continue;
    const allevBlock = b.match(/<dd class="alleviationVal">([\s\S]*?)<\/dd>/)?.[1] || '';
    entries.push({
      id,
      rarity: b.match(/<span class="rarity">([^<]+)<\/span>/)?.[1]?.trim() || null,
      name: strip(b.match(/<h3 class="name">([\s\S]*?)<\/h3>/)?.[1]),
      cost: Number(b.match(/<dd class="costVal">\s*(\d+)\s*<\/dd>/)?.[1] ?? NaN),
      allevIcons: [...allevBlock.matchAll(/alt="([^"]+)"/g)].map((m) => m[1]),
      attr: strip(b.match(/<span class="attribute">([\s\S]*?)<\/span>/)?.[1]),
      category: strip(b.match(/<span class="category">([\s\S]*?)<\/span>/)?.[1]),
      system: strip(b.match(/<span class="system">([\s\S]*?)<\/span>/)?.[1]),
    });
  }
  return entries;
}

function parseLevels(val) {
  const atoms = (val || '').match(/\d+|[-－−]/g) || [];
  const levels = [];
  for (let i = 0; i + 1 < atoms.length; i += 2) {
    const isDash = /^[-－−]$/.test(atoms[i]);
    levels.push({ lv: levels.length + 1, bp: isDash ? null : Number(atoms[i]), cores: Number(atoms[i + 1]) });
  }
  return levels;
}

export async function fetchDetail(id) {
  const url = `https://www.battlespirits.com/cardlist/detail_iframe.php?card_no=${encodeURIComponent(id)}&card_no2=${encodeURIComponent(id)}`;
  const r = await fetch(url, { headers: HEADERS });
  if (!r.ok) throw new Error(`detail HTTP ${r.status}`);
  const t = await r.text();
  const fields = {};
  for (const m of t.matchAll(/<dt[^>]*>([\s\S]*?)<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/g)) {
    const k = strip(m[1]);
    if (!(k in fields)) fields[k] = strip(m[2]).replace(/\s+/g, ' ');
  }
  const levels = parseLevels(fields['BP/コア']);
  const withBp = levels.find((l) => l.bp !== null);
  const isEmpty = (s) => !s || s === '-' || s === '－';
  const img = t.match(/\/images\/cardlist\/[A-Za-z0-9\-]+\.webp/);
  return {
    bp: withBp ? withBp.bp : null,
    bpLevels: levels,
    text: isEmpty(fields['能力・効果']) ? null : fields['能力・効果'],
    blockIcon: isEmpty(fields['ブロックアイコン']) ? null : fields['ブロックアイコン'],
    workIcon: isEmpty(fields['作品アイコン']) ? null : fields['作品アイコン'],
    image: img ? `https://www.battlespirits.com${img[0]}` : null,
    category: fields['カテゴリー'] || null,
    attr: fields['属性'] || null,
    cost: fields['コスト'] ? Number(fields['コスト']) : null,
    system: fields['系統'] || null,
  };
}

export function toEngineCard(entry, detail, setsByCode) {
  const category = detail.category || entry.category;
  const attr = detail.attr || entry.attr || '';
  const setCode = entry.set || entry.id.replace(/-[^-]+$/, '');
  const meta = setsByCode.get(setCode) || {};
  const allev = entry.allevIcons || [];
  return {
    id: entry.id,
    name: entry.name,
    set: setCode,
    type: TYPE[category] || entry.type,
    colors: entry.colors || [...new Set([...attr].map((ch) => COLOR[ch]).filter(Boolean))],
    cost: detail.cost ?? entry.cost,
    costSymbols: {},
    bp: detail.bp,
    lv: 1,
    family: entry.family || (detail.system || entry.system || '').split(/[・･]/).map((s) => s.trim()).filter((s) => s && s !== '-'),
    keywords: [],
    burst: null,
    text: detail.text,
    contractCard: /契約/.test(category || '') || !!entry.contractCard,
    token: /トークン/.test(category || '') || !!entry.token,
    collab: !!meta.collab,
    collabSeries: meta.collabSeries || null,
    rarity: entry.rarity || null,
    image: detail.image || entry.image || `https://www.battlespirits.com/images/cardlist/${entry.id}.webp`,
    bpLevels: detail.bpLevels || [],
    blockIcon: detail.blockIcon,
    workIcon: detail.workIcon,
    costAlleviationColor: entry.costAlleviationColor
      || [...new Set(allev.map((a) => COLOR[a]).filter(Boolean))][0] || null,
    costAlleviationCount: entry.costAlleviationCount ?? allev.length,
    missingFields: ['costSymbols'],
  };
}

function loadJson(file, fallback) {
  try { return JSON.parse(readFileSync(join(dataDir, file), 'utf-8')); } catch { return fallback; }
}

async function main() {
  const pool = new Set(loadJson('cards.json', { cards: [] }).cards.map((c) => c.id));
  const setsByCode = new Map(loadJson('sets.json', { sets: [] }).sets.map((s) => [s.code, s]));
  const supplement = loadJson('cards-supplement.json', { version: 1, cards: [] });
  const byId = new Map(supplement.cards.map((c) => [c.id, c]));
  const unresolved = [];

  async function addEntry(entry) {
    if (pool.has(entry.id)) return 'in-pool';
    const detail = await fetchDetail(entry._lookupId || entry.id);
    await sleep(400);
    const card = toEngineCard(entry, detail, setsByCode);
    if (!detail.category || (['spirit', 'ultimate', 'brave'].includes(card.type) && card.bp === null)) {
      unresolved.push(entry.id);
      return 'unresolved';
    }
    byId.set(card.id, card);
    return 'added';
  }

  if (process.argv[2] === '--scattered') {
    const seen = new Set();
    for (const file of readdirSync(join(dataDir, 'real'))) {
      if (!file.endsWith('.json')) continue;
      for (const c of loadJson(join('real', file), { cards: [] }).cards || []) {
        if (pool.has(c.id) || byId.has(c.id) || seen.has(c.id)) continue;
        seen.add(c.id);
        console.log(c.id, await addEntry(c));
      }
    }
  } else {
    for (const arg of process.argv.slice(2)) {
      const [code, prodid] = arg.split(':');
      if (!code || !prodid) { console.error(`用法: node tools/scrape-card-pool-supplement.mjs <代碼:prodid>...`); process.exit(1); }
      const entries = await fetchList(prodid);
      const uniq = [...new Map(entries.map((e) => [e.id, e])).values()];
      console.log(code, '列表', entries.length, '唯一', uniq.length);
      const list = [];
      for (const e of uniq) {
        const status = await addEntry(e);
        const card = byId.get(e.id);
        list.push({
          id: e.id, name: e.name, set: e.id.replace(/-[^-]+$/, ''), rarity: e.rarity,
          bp: card?.bp ?? null, text: card?.text ?? null, blockIcon: card?.blockIcon ?? null,
          image: card?.image ?? null, dataComplete: status !== 'unresolved',
        });
        console.log(' ', e.id, status);
      }
      writeFileSync(join(dataDir, 'real', `${code}.json`), JSON.stringify({
        _readme: '官方卡表列表頁+詳細頁抓取清單（tools/scrape-card-pool-supplement.mjs），完整卡片資料併入 shared/data/cards-supplement.json。',
        source: 'https://www.battlespirits.com/cardlist/', setCode: code, cardCount: list.length, cards: list,
      }, null, 2));
      await sleep(1000);
    }
  }

  supplement.cards = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
  writeFileSync(join(dataDir, 'cards-supplement.json'), JSON.stringify(supplement, null, 1));
  console.log(`cards-supplement.json: ${supplement.cards.length} 張`);
  if (unresolved.length) console.log(`官方詳細頁為空未補 ${unresolved.length} 張: ${unresolved.join(', ')}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!existsSync(join(dataDir, 'cards.json'))) { console.error('找不到 shared/data/cards.json'); process.exit(1); }
  main();
}
