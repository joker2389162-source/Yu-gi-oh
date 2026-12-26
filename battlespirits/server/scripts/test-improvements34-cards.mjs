// 批次34：舊卡池costSymbols多色拆分、新彈26RCB02/26RSD12、預組微調、卡池完整性頁。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { validateDeck } from '../../shared/engine/format.js';
import { Game } from '../../shared/engine/game.js';
import { APP_VERSION } from '../../client/js/pwa.js';
import { computePoolStatus, poolStatusHtml, POOL_AUDIT } from '../../client/js/poolStatus.js';
import { parseAlleviationIcons, costSymbolTargets } from '../../tools/scrape-cost-symbols.mjs';

const dataDir = join(dirname(fileURLToPath(import.meta.url)), '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
let n = 0;
const ok = (v, m) => { assert.ok(v, m); n++; };
const eq = (a, b, m) => { assert.equal(a, b, m); n++; };

eq(APP_VERSION, 'v115-improvements113', '版本號 v36');
ok(readFileSync(new URL('../../client/sw.js', import.meta.url), 'utf8').includes('bs-shell-v115'), 'SW v36');
ok(readFileSync(new URL('../../client/sw.js', import.meta.url), 'utf8').includes('poolStatus.js'), 'SW預快取poolStatus');

// costSymbols 覆寫：990/998，多色拆分與特殊符號，總數與 costAlleviationCount 一致
const pool = load('cards.json').cards;
const overrides = load('cost-symbols-overrides.json');
const targets = costSymbolTargets(pool);
eq(targets.length, 998, '多色+異色/特殊目標998張');
eq(Object.keys(overrides.symbols).length, 990, '補齊990張');
eq(overrides.unresolved.length, 8, '未解8張據實記錄');
const byId = new Map(pool.map((c) => [c.id, c]));
let multiSplit = 0; let special = 0;
for (const [id, syms] of Object.entries(overrides.symbols)) {
  const card = byId.get(id);
  ok(card, `${id} 在舊卡池`);
  eq(Object.values(syms).reduce((a, b) => a + b, 0), card.costAlleviationCount, `${id} 輕減總數一致`);
  if (Object.keys(syms).length > 1) multiSplit++;
  if (Object.keys(syms).some((k) => ['all', 'god', 'ultimate'].includes(k))) special++;
}
ok(multiSplit >= 690, `多色拆分 ${multiSplit} 張`);
ok(special >= 200, `特殊符號 ${special} 張`);
// 特殊符號全覆蓋：costAlleviationColor 標 ◇/神/極 者除未解外全在覆寫
for (const c of pool.filter((x) => ['◇', '神', '極'].includes(x.costAlleviationColor))) {
  ok(c.id in overrides.symbols || overrides.unresolved.some((u) => u.id === c.id), `${c.id} 特殊符號已處理`);
}
// 解析器單元
{
  const html = '<dt>軽減コスト</dt><dd><img alt="赤"><img alt="白"><img alt="◇"></dd>';
  const { symbols, unknown } = parseAlleviationIcons(html);
  eq(symbols.red, 1); eq(symbols.white, 1); eq(symbols.all, 1); eq(unknown.length, 0);
}

// 新彈 26RCB02/26RSD12
const supplement = load('cards-supplement.json').cards;
const newCards = supplement.filter((c) => c.set === '26RCB02' || c.set === '26RSD12');
eq(newCards.filter((c) => c.set === '26RCB02').length, 81, '26RCB02 81張');
eq(newCards.filter((c) => c.set === '26RSD12').length, 18, '26RSD12 18張');
const sets = load('sets.json').sets;
for (const code of ['26RCB02', '26RSD12']) {
  const s = sets.find((x) => x.code === code);
  ok(s && s.standardLegal && s.collab && s.releaseDate === '2026-12-26', `${code} 系列條目`);
}
const symbolsData = load('symbols.json');
for (const c of newCards) {
  ok(c.costSymbols && Object.keys(c.costSymbols).length >= 0, `${c.id} costSymbols`);
  eq(Object.values(c.costSymbols).reduce((a, b) => a + b, 0), c.costAlleviationCount, `${c.id} 輕減總數`);
  ok(Number.isInteger(symbolsData[c.id]), `${c.id} 符號數`);
  eq(c.blockIcon, '<A>', `${c.id} 標準賽區塊`);
}

const db = createCardDatabase({
  cardsData: { cards: [...pool, ...supplement] },
  setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData,
  textZhOverridesData: load('text-zh-overrides.json'), nameZhOverridesData: load('name-zh-overrides.json'),
  costSymbolsOverridesData: overrides,
  complete: true,
});
const KANA = /[぀-ヿ]/;
for (const c of newCards) {
  const card = db.getCard(c.id);
  ok(!KANA.test(card.nameZh || card.name), `${c.id} 中文卡名`);
  if (c.text) ok(card.textZh && !KANA.test(card.textZh), `${c.id} 中文效果文`);
  eq(db.isCardLegal(c.id, 'standard'), true, `${c.id} 標準賽合法`);
}
// 精簡包含新彈
const stdPack = load('cards-standard.json');
eq(stdPack.cards.filter((c) => c.set === '26RCB02' || c.set === '26RSD12').length, 99, '精簡包含新彈99張');

// 覆寫套用：多色舊卡引擎逐符號輕減
{
  const dualId = Object.keys(overrides.symbols).find((id) => {
    const ks = Object.keys(overrides.symbols[id]).filter((k) => ['red', 'purple', 'green', 'white', 'yellow', 'blue'].includes(k));
    return ks.length >= 2;
  });
  const dual = db.getCard(dualId);
  ok(Object.keys(dual.costSymbols).length >= 2, '覆寫已套用到 db 卡片');
  ok(!dual.missingFields?.includes('costSymbols'), '缺欄標記移除');
  const game = new Game([
    { name: 'A', format: 'eternal', main: [{ id: dualId, qty: 40 }], contractCardId: null },
    { name: 'B', format: 'eternal', main: [{ id: dualId, qty: 40 }], contractCardId: null },
  ], db, { seed: 34 });
  const [c1] = Object.entries(dual.costSymbols)
    .filter(([k]) => ['red', 'purple', 'green', 'white', 'yellow', 'blue'].includes(k));
  const spirit = db.allCards().find((c) => c.type === 'spirit' && c.colors.includes(c1[0]) && !c.contractCard);
  game.players[0].field = [{ uid: 't1', cardId: spirit.id, cores: [{}], exhausted: false, kourinStack: [spirit.id] }];
  eq(game._costAlleviationAmount(0, dual), Math.min(c1[1], 1), '舊多色卡逐符號折抵');
  // 背景套用路徑
  const db2 = createCardDatabase({
    cardsData: { cards: [JSON.parse(JSON.stringify(byId.get(dualId)))] },
    setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData,
  });
  eq(db2.applyCostSymbolsOverrides(overrides), 1, 'applyCostSymbolsOverrides 變更數');
}

// 預組微調：契約2、Brave3，仍合法40張
const starters = load('starters.json').starters;
const bs77 = starters.find((s) => s.id === 'ETR-BS77-BLUE');
eq(bs77.main.find((e) => e.id === 'BS77-CX03').qty, 2, '契約卡2張');
eq(bs77.main.find((e) => e.id === 'BS77-059').qty, 3, '海殻魔神3張');
{
  const r = validateDeck(bs77, db);
  ok(r.valid, `微調後合法: ${r.errors.join('；')}`);
  eq(r.total, 40);
}

// 卡池完整性
{
  const status = computePoolStatus(db.allCards(), { complete: true });
  eq(status.realTotal, 15609, '真實卡15,609');
  eq(status.demoTotal, 40, '示範卡40');
  eq(status.artMissing, 5, '缺圖5');
  ok(status.setCount > 250, `系列數 ${status.setCount}`);
  const html = poolStatusHtml(status);
  ok(html.includes('卡池完整性') && html.includes('15,609') && html.includes(POOL_AUDIT.updated), '完整性HTML');
  const partial = computePoolStatus(db.allCards().slice(0, 100), { complete: false });
  ok(poolStatusHtml(partial).includes('載入中'), '載入中標示');
}

console.log(`test-improvements34-cards: ${n} assertions passed`);
