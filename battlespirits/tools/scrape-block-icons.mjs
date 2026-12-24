// blockIcon 資料補齊工具（批次40 子任務A）：
// cards.json / cards-supplement.json 中無 blockIcon 的真實卡（示範卡 DEMO-* 除外），
// 從官方詳細頁「ブロックアイコン」欄位抓取，產出衍生覆寫檔
// shared/data/block-icon-overrides.json（server/client 載入時合併，不改 cards 本體；
// 整合由主代理在 cardDatabase 比照 cost-symbols-overrides 方式接上）。
//
// 禮貌限速：併發預設 4（上限 6），每 worker 請求間隔預設 300ms；
// 失敗重試 3 次（指數退避）；HTTP 429 立即中止整批（已抓進度先存檔）。
// 可中斷重跑：已成功/已確認官方空值者跳過，失敗者重試。
//
// 分類（據實記錄，不臆測補值）：
//   icons    成功取得 blockIcon（如 "<5>"、"<A>"、"<4><5>"）
//   empty    官方頁面確認無值：reason=no-field（頁面無ブロックアイコン欄位，
//            舊卡本無圖示）/ page-empty（欄位存在但空值/破折號）
//   failures 抓取失敗或頁面無法辨識為該卡詳細頁（記錄原因與嘗試次數）
//
// 使用方式：
//   node tools/scrape-block-icons.mjs --validate 30   # 對照已有 blockIcon 的卡抽查解析一致率
//   node tools/scrape-block-icons.mjs --ids BS02-034,BS01-014A
//   node tools/scrape-block-icons.mjs [--limit N] [--concurrency 4] [--delay 300]

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../shared/data');
const outFile = join(dataDir, 'block-icon-overrides.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36',
  Referer: 'https://www.battlespirits.com/cardlist/',
};

function loadJson(file, fallback) {
  try { return JSON.parse(readFileSync(file, 'utf-8')); } catch { return fallback; }
}

export function allCards() {
  const cards = loadJson(join(dataDir, 'cards.json'), { cards: [] }).cards;
  const supp = loadJson(join(dataDir, 'cards-supplement.json'), { cards: [] }).cards;
  return [...cards, ...supp];
}

export function blockIconTargets(cards) {
  return cards.filter((c) => !c.blockIcon && !c.id.startsWith('DEMO'));
}

function decodeEntities(s) {
  return s
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
}

function stripTags(html) {
  return decodeEntities(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

// 解析詳細頁：回傳 { status: 'ok'|'no-field'|'page-empty'|'invalid-page', blockIcon }
// 與 scrape-card-detail.mjs 相同判準：dt 標籤以「ブロックアイコン」開頭（避免 FAQ 誤判），
// 取第一個出現的欄位；空值/破折號視為官方空值。
export function parseBlockIcon(html) {
  const pairs = [...html.matchAll(/<dt[^>]*>([\s\S]*?)<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/g)]
    .map((m) => [stripTags(m[1]), stripTags(m[2])]);
  const field = pairs.find(([label]) => label.startsWith('ブロックアイコン'));
  if (field) {
    const val = field[1].replace(/\s+/g, '');
    if (!val || /^[-－−]+$/.test(val)) return { status: 'page-empty', blockIcon: null };
    return { status: 'ok', blockIcon: val };
  }
  // 無此欄位：先確認這確實是卡片詳細頁（有カテゴリー等基本欄位），
  // 否則可能是查無此卡/錯誤頁，不能據此判定「舊卡本無圖示」。
  const looksLikeDetail = pairs.some(([label]) => label.startsWith('カテゴリー'))
    && pairs.some(([label]) => label.startsWith('コスト'));
  return looksLikeDetail
    ? { status: 'no-field', blockIcon: null }
    : { status: 'invalid-page', blockIcon: null, labels: pairs.map(([l]) => l).slice(0, 10) };
}

class RateLimitError extends Error {}

async function fetchDetailHtml(cardNo, cardNo2 = cardNo) {
  const url = `https://www.battlespirits.com/cardlist/detail_iframe.php?card_no=${encodeURIComponent(cardNo)}&card_no2=${encodeURIComponent(cardNo2)}`;
  const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(20000) });
  if (r.status === 429) throw new RateLimitError(`HTTP 429 (${id})`);
  if (!r.ok) throw new Error(`detail HTTP ${r.status}`);
  return r.text();
}

// 少數卡官方 card_no 帶空格（scrape-card-detail 註記：BS43-RVX01～06 查詢用
// "BS43-RV X01"）。一般編號查不到詳細頁時，依序試這些變體。
export function lookupVariants(id) {
  const variants = [id];
  if (/-RVX\d/.test(id)) variants.push(id.replace('-RVX', '-RV X'));
  // 尾綴異圖卡（如 BS01-014A/B）：官方可能只登錄去尾綴編號
  if (/-\d+[A-Z]$/.test(id)) variants.push(id.replace(/[A-Z]$/, ''));
  return variants;
}

async function fetchBlockIcon(id, { retries = 3 } = {}) {
  let lastErr = null;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      let invalid = null;
      for (const variant of lookupVariants(id)) {
        // card_no2 一律用本機乾淨編號（scrape-card-detail 的 _lookupId 慣例）
        const html = await fetchDetailHtml(variant, id);
        const parsed = parseBlockIcon(html);
        // 變體查詢必須能在頁面中找到本機乾淨編號（如卡圖檔名），
        // 否則可能是別的印刷版的頁面，不能把其圖示歸給這張卡。
        if (parsed.status !== 'invalid-page' && (variant === id || html.includes(id))) {
          return { ...parsed, variant, attempts: attempt };
        }
        invalid = parsed;
        if (variant !== id) await sleep(300);
      }
      // 所有變體都不是詳細頁：視為失敗（不重試同一結果），記錄原因
      return { status: 'failure', reason: `invalid-page labels=${JSON.stringify(invalid?.labels || [])}`, attempts: attempt };
    } catch (e) {
      if (e instanceof RateLimitError) throw e;
      lastErr = e;
      if (attempt < retries) await sleep(1000 * 2 ** (attempt - 1));
    }
  }
  return { status: 'failure', reason: String(lastErr?.message || lastErr), attempts: retries };
}

function summarize(out, targetsTotal) {
  const bySet = {};
  const bump = (id, kind) => {
    const set = id.includes('-') ? id.split('-')[0] : id.replace(/\d+$/, '');
    bySet[set] = bySet[set] || { ok: 0, empty: 0, failure: 0 };
    bySet[set][kind]++;
  };
  Object.keys(out.icons).forEach((id) => bump(id, 'ok'));
  out.empty.forEach((e) => bump(e.id, 'empty'));
  out.failures.forEach((f) => bump(f.id, 'failure'));
  const emptyReasons = {};
  out.empty.forEach((e) => { emptyReasons[e.reason] = (emptyReasons[e.reason] || 0) + 1; });
  out.meta = {
    version: 1,
    updated: new Date().toISOString().slice(0, 10),
    source: 'https://www.battlespirits.com/cardlist/detail_iframe.php ブロックアイコン欄位',
    targets: targetsTotal,
    succeeded: Object.keys(out.icons).length,
    officialEmpty: out.empty.length,
    officialEmptyReasons: emptyReasons,
    failed: out.failures.length,
    bySet,
    _readme: '批次40 blockIcon 補齊：cards.json+cards-supplement.json 無 blockIcon 的真實卡（DEMO 示範卡除外）'
      + '自官方詳細頁抓取。icons 只含成功取得者；empty 為官方確認無值（no-field=頁面無此欄位/舊卡本無圖示，'
      + 'page-empty=欄位空值）；failures 為抓取失敗清單（重跑本工具會重試）。整合：cardDatabase 載入時'
      + '比照 cost-symbols-overrides 合併 icons 至缺 blockIcon 的卡。',
  };
}

function save(out, targetsTotal) {
  summarize(out, targetsTotal);
  // icons 依 id 排序，diff 穩定
  out.icons = Object.fromEntries(Object.entries(out.icons).sort(([a], [b]) => a.localeCompare(b)));
  out.empty.sort((a, b) => a.id.localeCompare(b.id));
  out.failures.sort((a, b) => a.id.localeCompare(b.id));
  writeFileSync(outFile, JSON.stringify(out, null, 1));
}

async function runPool(items, concurrency, delay, worker) {
  let idx = 0;
  let fatal = null;
  async function lane() {
    while (idx < items.length && !fatal) {
      const item = items[idx++];
      try { await worker(item); } catch (e) { fatal = e; }
      if (idx < items.length && !fatal) await sleep(delay);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, lane));
  if (fatal) throw fatal;
}

async function validate(n, concurrency, delay) {
  const have = allCards().filter((c) => c.blockIcon);
  // 依 blockIcon 值分層抽樣，確保每種值（含多重圖示/<A>）都驗到
  const byVal = new Map();
  for (const c of have) {
    if (!byVal.has(c.blockIcon)) byVal.set(c.blockIcon, []);
    byVal.get(c.blockIcon).push(c);
  }
  const sample = [];
  const vals = [...byVal.keys()].sort();
  let round = 0;
  while (sample.length < n) {
    let added = false;
    for (const v of vals) {
      const arr = byVal.get(v);
      // 每層等距取樣，避免只取同系列開頭
      const pick = arr[Math.floor((round + 0.5) * arr.length / Math.ceil(n / vals.length))] || arr[round];
      if (pick && !sample.includes(pick)) { sample.push(pick); added = true; }
      if (sample.length >= n) break;
    }
    round++;
    if (!added) break;
  }
  console.log(`驗證抽樣 ${sample.length} 張（blockIcon 值種類 ${vals.length}）`);
  let match = 0;
  const mismatches = [];
  await runPool(sample, concurrency, delay, async (card) => {
    const r = await fetchBlockIcon(card.id);
    if (r.status === 'ok' && r.blockIcon === card.blockIcon) match++;
    else mismatches.push({ id: card.id, expected: card.blockIcon, got: r.blockIcon, status: r.status, reason: r.reason });
  });
  console.log(`一致 ${match}/${sample.length} (${(100 * match / sample.length).toFixed(1)}%)`);
  for (const m of mismatches) console.log('不一致', JSON.stringify(m));
  return mismatches.length === 0;
}

async function main() {
  const args = process.argv.slice(2);
  const argVal = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
  const concurrency = Math.min(6, Math.max(1, Number(argVal('--concurrency')) || 4));
  const delay = Number(argVal('--delay')) || 300;

  if (args.includes('--validate')) {
    const ok = await validate(Number(argVal('--validate')) || 30, concurrency, delay);
    process.exit(ok ? 0 : 2);
  }

  const cards = allCards();
  const byId = new Map(cards.map((c) => [c.id, c]));
  const allTargets = blockIconTargets(cards);
  const idsArg = argVal('--ids');
  const limit = Number(argVal('--limit')) || Infinity;

  const out = existsSync(outFile)
    ? loadJson(outFile, { icons: {}, empty: [], failures: [] })
    : { icons: {}, empty: [], failures: [] };
  out.icons = out.icons || {};
  out.empty = out.empty || [];
  out.failures = out.failures || [];
  // 覆寫檔只保留目標卡（--ids 手動驗證非目標卡時不殘留）
  const targetIds = new Set(allTargets.map((c) => c.id));
  out.icons = Object.fromEntries(Object.entries(out.icons).filter(([id]) => targetIds.has(id)));
  out.empty = out.empty.filter((e) => targetIds.has(e.id));
  out.failures = out.failures.filter((f) => targetIds.has(f.id));
  const emptyIds = new Set(out.empty.map((e) => e.id));
  const failureMap = new Map(out.failures.map((f) => [f.id, f]));

  let targets = idsArg
    ? idsArg.split(',').map((id) => byId.get(id) || { id })
    : allTargets.filter((c) => !(c.id in out.icons) && !emptyIds.has(c.id));
  targets = targets.slice(0, limit);
  console.log(`目標總數 ${allTargets.length}，已成功 ${Object.keys(out.icons).length}，`
    + `官方空值 ${out.empty.length}，本次待抓 ${targets.length}（併發 ${concurrency}，間隔 ${delay}ms）`);

  let done = 0;
  const t0 = Date.now();
  try {
    await runPool(targets, concurrency, delay, async (card) => {
      const r = await fetchBlockIcon(card.id);
      if (r.status === 'ok') {
        out.icons[card.id] = r.blockIcon;
        failureMap.delete(card.id);
      } else if (r.status === 'no-field' || r.status === 'page-empty') {
        if (!emptyIds.has(card.id)) { out.empty.push({ id: card.id, reason: r.status }); emptyIds.add(card.id); }
        failureMap.delete(card.id);
      } else {
        failureMap.set(card.id, { id: card.id, reason: r.reason, attempts: r.attempts });
        console.log(card.id, '失敗', r.reason);
      }
      done++;
      if (done % 100 === 0) {
        out.failures = [...failureMap.values()];
        save(out, allTargets.length);
        const rate = done / ((Date.now() - t0) / 1000);
        console.log(`進度 ${done}/${targets.length} 成功 ${Object.keys(out.icons).length}`
          + ` 空值 ${out.empty.length} 失敗 ${failureMap.size}`
          + ` (${rate.toFixed(1)}/s，預估剩 ${Math.ceil((targets.length - done) / rate / 60)} 分)`);
      }
    });
  } catch (e) {
    out.failures = [...failureMap.values()];
    save(out, allTargets.length);
    console.error('中止（進度已存檔）:', e.message);
    process.exit(3);
  }
  out.failures = [...failureMap.values()];
  save(out, allTargets.length);
  console.log(`完成 目標 ${allTargets.length} 成功 ${Object.keys(out.icons).length}`
    + ` 官方空值 ${out.empty.length} 失敗 ${out.failures.length}，寫入 ${outFile}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
