// 舊卡池 costSymbols 多色拆分補齊工具（批次34）：
// cards.json 本體 costSymbols 為空（missingFields 標記），引擎走單色
// costAlleviationColor 路徑，多色卡輕減媒合不正確。本工具從官方詳細頁
// 「軽減コスト」圖示 alt 解析逐符號拆分，產出衍生覆寫檔
// shared/data/cost-symbols-overrides.json（server/client 載入時合併，
// 不改 cards.json 本體）。
//
// 目標（分批）：多色卡＋單色但輕減色與卡色不同者，且輕減數 >0。
// 單色同色卡維持單色路徑即正確，唯特殊符號（◇/神/極）單色卡無法從
// 本機資料判別，留後續全池抓取時補（量化見覆寫檔 _readme）。
//
// 禮貌限速：詳細頁每張間隔 400ms，可中斷重跑（已抓跳過）。
// 使用方式：node tools/scrape-cost-symbols.mjs [--limit N] [--ids ID,ID]

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../shared/data');
const outFile = join(dataDir, 'cost-symbols-overrides.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36',
  Referer: 'https://www.battlespirits.com/cardlist/',
};
// 官方輕減圖示 alt 對照（批次33 補充卡已驗證六色；特殊符號 alt 於本批實測補齊）
export const SYMBOL_ALT = {
  '赤': 'red', '紫': 'purple', '緑': 'green', '白': 'white', '黄': 'yellow', '青': 'blue',
  '◇': 'all', '全': 'all', '神': 'god', '極': 'ultimate',
};

export function parseAlleviationIcons(html) {
  const dd = html.match(/<dt[^>]*>\s*軽減コスト\s*<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/)?.[1] || '';
  const alts = [...dd.matchAll(/alt="([^"]+)"/g)].map((m) => m[1].trim());
  const symbols = {};
  const unknown = [];
  for (const alt of alts) {
    const key = SYMBOL_ALT[alt] || SYMBOL_ALT[alt.replace(/シンボル|軽減/g, '')];
    if (key) symbols[key] = (symbols[key] || 0) + 1;
    else unknown.push(alt);
  }
  return { symbols, alts, unknown };
}

async function fetchDetailHtml(id) {
  const url = `https://www.battlespirits.com/cardlist/detail_iframe.php?card_no=${encodeURIComponent(id)}&card_no2=${encodeURIComponent(id)}`;
  const r = await fetch(url, { headers: HEADERS });
  if (!r.ok) throw new Error(`detail HTTP ${r.status}`);
  return r.text();
}

function loadJson(file, fallback) {
  try { return JSON.parse(readFileSync(file, 'utf-8')); } catch { return fallback; }
}

export function costSymbolTargets(cards) {
  return cards.filter((c) => !c.id.startsWith('DEMO')
    && (c.costAlleviationCount || 0) > 0
    && (c.colors.length > 1
      || (c.colors.length === 1 && c.costAlleviationColor && c.costAlleviationColor !== c.colors[0])));
}

async function main() {
  const args = process.argv.slice(2);
  const limit = Number(args[args.indexOf('--limit') + 1]) || Infinity;
  const idsArg = args.includes('--ids') ? args[args.indexOf('--ids') + 1].split(',') : null;
  const cards = loadJson(join(dataDir, 'cards.json'), { cards: [] }).cards;
  const byId = new Map(cards.map((c) => [c.id, c]));
  const out = loadJson(outFile, { version: 1, symbols: {}, unresolved: [] });
  out.symbols = out.symbols || {};
  const unresolved = new Map((out.unresolved || []).map((u) => [u.id, u]));
  let targets = idsArg
    ? idsArg.map((id) => byId.get(id) || { id, costAlleviationCount: null })
    : costSymbolTargets(cards);
  targets = targets.filter((c) => !(c.id in out.symbols)).slice(0, limit);
  console.log('待抓', targets.length, '已抓', Object.keys(out.symbols).length);
  let done = 0;
  for (const card of targets) {
    try {
      const html = await fetchDetailHtml(card.id);
      const { symbols, alts, unknown } = parseAlleviationIcons(html);
      const sum = Object.values(symbols).reduce((a, b) => a + b, 0);
      if (unknown.length) {
        unresolved.set(card.id, { id: card.id, reason: `未知圖示 alt: ${unknown.join('/')}`, alts });
        console.log(card.id, '未知alt', unknown);
      } else if (card.costAlleviationCount != null && sum !== card.costAlleviationCount) {
        unresolved.set(card.id, { id: card.id, reason: `總數 ${sum} != costAlleviationCount ${card.costAlleviationCount}`, symbols });
        console.log(card.id, '總數不符', sum, card.costAlleviationCount, JSON.stringify(symbols));
      } else {
        out.symbols[card.id] = symbols;
        unresolved.delete(card.id);
      }
    } catch (e) {
      unresolved.set(card.id, { id: card.id, reason: String(e.message || e) });
      console.log(card.id, '失敗', e.message);
    }
    done++;
    if (done % 50 === 0) {
      out.unresolved = [...unresolved.values()];
      writeFileSync(outFile, JSON.stringify(out, null, 1));
      console.log('進度', done, '/', targets.length);
    }
    await sleep(400);
  }
  out.unresolved = [...unresolved.values()];
  out.updated = new Date().toISOString().slice(0, 10);
  writeFileSync(outFile, JSON.stringify(out, null, 1));
  console.log('完成 已抓', Object.keys(out.symbols).length, '未解', out.unresolved.length);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
