// 批次32：缺卡補齊——cards-supplement.json 完整性、中文覆寫、標準賽合法、
// 組牌驗證與新卡對戰冒煙（AI 互打不卡死）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { validateDeck } from '../../shared/engine/format.js';
import { effectCoverage } from '../../shared/engine/effects.js';
import { Game } from '../../shared/engine/game.js';
import { aiRunMainStep, aiRunAttackStep } from '../../shared/engine/ai.js';
import { APP_VERSION } from '../../client/js/pwa.js';

const dataDir = join(dirname(fileURLToPath(import.meta.url)), '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
let n = 0;
const ok = (v, m) => { assert.ok(v, m); n++; };
const eq = (a, b, m) => { assert.equal(a, b, m); n++; };

eq(APP_VERSION, 'v111-improvements109', '版本號 v34');
ok(readFileSync(new URL('../../client/sw.js', import.meta.url), 'utf8').includes('bs-shell-v111'), 'SW v34');

const pool = load('cards.json').cards;
const supplement = load('cards-supplement.json').cards;
const poolIds = new Set(pool.map((c) => c.id));
eq(new Set(supplement.map((c) => c.id)).size, supplement.length, '補充包 id 無重複');
ok(supplement.every((c) => !poolIds.has(c.id)), '補充包與 cards.json 無重疊');

// 各系列補齊張數（稽核報告對帳）
const bySet = {};
for (const c of supplement) bySet[c.set] = (bySet[c.set] || 0) + 1;
eq(bySet['26RDB01'], 70, '26RDB01 70 張');
eq(bySet['26RBS03'], 113, '26RBS03 113 張');
eq(bySet['BS77'], 117, 'BS77 117 張');
eq(bySet['26RSD08'], 16, '26RSD08 16 張');
eq(bySet['26RSD09'], 15, '26RSD09 新卡 15 張');
eq(bySet['26RSD10'], 16, '26RSD10 新卡 16 張');
eq(bySet['26RSD11'], 14, '26RSD11 新卡 14 張');
eq(bySet['CB23'], 69, 'CB23 全 69 張');
eq(bySet['BS61'], 84, 'BS61 淨缺 84 張');
eq(bySet['PC03'], 8, 'PC03 8 張');
eq(bySet['PC01'], 5, 'PC01 淨缺 5 張');
eq(bySet['PC02'], 5, 'PC02 淨缺 5 張');
ok(supplement.length >= 660, `補充包總數 ${supplement.length}`);

// 欄位完整性：精靈/究極/合體必有 BP、費用為數字、顏色/種類合法、卡圖網址
for (const c of supplement) {
  ok(['spirit', 'ultimate', 'brave', 'nexus', 'magic'].includes(c.type), `${c.id} type`);
  ok(Number.isInteger(c.cost), `${c.id} cost`);
  ok(c.colors.length >= 1, `${c.id} colors`);
  if (['spirit', 'ultimate', 'brave'].includes(c.type)) ok(c.bp > 0, `${c.id} bp`);
  ok(/^https:\/\/www\.battlespirits\.com\/images\/cardlist\/.+\.webp$/.test(c.image), `${c.id} image`);
}

// 合併後 db：中文名/效果文、符號數、搜尋可用
const db = createCardDatabase({
  cardsData: { cards: [...pool, ...supplement] },
  setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData: load('symbols.json'),
  textZhOverridesData: load('text-zh-overrides.json'), nameZhOverridesData: load('name-zh-overrides.json'),
  complete: true,
});
const KANA = /[぀-ヿ]/;
for (const c of supplement) {
  const card = db.getCard(c.id);
  ok(!KANA.test(card.nameZh || card.name), `${c.id} 中文卡名`);
  ok(card.textZh !== undefined && !KANA.test(card.textZh), `${c.id} 中文效果文`);
  ok(Number.isInteger(card.symbolCount), `${c.id} 符號數`);
}
ok((db.getCard('26RBS03-001').nameZh || '').length > 0, '新彈卡可查');
ok(db.getCard('CB23-001').textZh.length > 0, 'CB23 卡中文效果文');

// 標準賽合法性：26R 新彈合法、BS77/CB23/BS61 僅永恆
for (const id of ['26RDB01-001', '26RBS03-001', '26RSD08-001', '26RSD11-001']) {
  ok(db.isCardLegal(id, 'standard'), `${id} 標準賽合法`);
}
for (const id of ['BS77-001', 'CB23-001', 'BS61-001', 'PC03-001']) {
  eq(db.isCardLegal(id, 'standard'), false, `${id} 非標準賽`);
  ok(db.isCardLegal(id, 'eternal'), `${id} 永恆賽合法`);
}

// 組牌：用 26RBS03 紅色卡組 40 張標準賽牌組通過驗證
{
  const reds = supplement.filter((c) => c.set === '26RBS03' && c.colors.includes('red') && !c.token);
  const main = [];
  let total = 0;
  for (const c of reds) {
    const qty = Math.min(3, 40 - total);
    if (qty <= 0) break;
    main.push({ id: c.id, qty });
    total += qty;
  }
  eq(total, 40, '組出 40 張');
  const r = validateDeck({ name: '批次32測試', format: 'standard', main }, db);
  ok(r.valid, `新彈牌組合法: ${r.errors.join('；')}`);
}

// 效果解析覆蓋率（補充包）
{
  const r = effectCoverage(supplement);
  const actionable = (r.clauseParsed + r.clausePartial) / r.clauseTotal;
  console.log(`   （補充包效果條款可結算 ${(100 * actionable).toFixed(1)}%，完整 ${(100 * r.clauseParsed / r.clauseTotal).toFixed(1)}%，共 ${r.clauseTotal} 條）`);
  ok(actionable > 0.9, '補充包效果可結算率 >90%');
}

// 對戰冒煙：新彈牌組 AI 互打一場不卡死
{
  const mkDeck = (set, color) => {
    const cards = supplement.filter((c) => c.set === set && c.colors.includes(color) && !c.token && !c.contractCard);
    const main = [];
    let total = 0;
    for (const c of cards) {
      const qty = Math.min(3, 40 - total);
      if (qty <= 0) break;
      main.push({ id: c.id, qty });
      total += qty;
    }
    return { name: `${set}${color}`, format: 'eternal', main };
  };
  const g = new Game([mkDeck('26RBS03', 'red'), mkDeck('BS77', 'red')], db, { seed: 32 });
  g.start();
  let safety = 0;
  while (g.winner === null && safety++ < 3000) {
    const step = g.currentStep, active = g.activePlayerIndex;
    if (step === 'main' || step === 'main2') aiRunMainStep(g, active);
    else if (step === 'attack') aiRunAttackStep(g, active);
    if (g.winner !== null) break;
    g.nextStep();
  }
  ok(g.winner !== null, '新卡牌組 AI 互打能結束');
  console.log(`   （冒煙對戰 safety=${safety} winner=${g.winner}）`);
}

console.log(`test-improvements32-cards: ${n} 項通過`);
