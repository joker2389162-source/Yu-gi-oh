// 批次33：卡圖全查、costSymbols補齊、37散卡補完、新彈預組。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { validateDeck } from '../../shared/engine/format.js';
import { Game } from '../../shared/engine/game.js';
import { APP_VERSION } from '../../client/js/pwa.js';
import { MISSING_OFFICIAL_ART } from '../../client/js/cardView.js';

const dataDir = join(dirname(fileURLToPath(import.meta.url)), '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
let n = 0;
const ok = (v, m) => { assert.ok(v, m); n++; };
const eq = (a, b, m) => { assert.equal(a, b, m); n++; };

eq(APP_VERSION, 'v114-improvements112', '版本號 v35');
ok(readFileSync(new URL('../../client/sw.js', import.meta.url), 'utf8').includes('bs-shell-v114'), 'SW v35');

// 卡圖全查結論
const audit = load('card-pool-audit.json');
eq(audit.artChecked, 15484); eq(audit.artOk, 15479); eq(audit.artErrors, 0);
eq(audit.artMissing.join(','), 'EX027,EX028,EX029,EX030,EX031');
eq([...MISSING_OFFICIAL_ART].sort().join(','), audit.artMissing.join(','), '缺圖集合與全查一致');

// 補充包：697張、costSymbols全補、散卡26入池
const supplement = load('cards-supplement.json').cards;
eq(supplement.length, 796, '補充包796張（批次34新彈+99）');
ok(supplement.every((c) => c.costSymbols && typeof c.costSymbols === 'object'), 'costSymbols全有');
ok(supplement.every((c) => !c.missingFields?.includes('costSymbols')), '無costSymbols缺欄標記');
const multi = supplement.filter((c) => Object.keys(c.costSymbols).length > 1);
ok(multi.length >= 62, `多色輕減拆分 ${multi.length} 張`);
const special = supplement.filter((c) => Object.keys(c.costSymbols).some((k) => ['all','god','ultimate'].includes(k)));
ok(special.length >= 20, `特殊輕減符號 ${special.length} 張`);
for (const c of supplement) {
  eq(Object.values(c.costSymbols).reduce((a,b)=>a+b,0), c.costAlleviationCount, `${c.id} 輕減總數一致`);
}
const scatteredIds = ['BS01-014A','BS01-014B','BSC37-RVX01','BSC44-RVX03','BSC47-RVX02','PB39-RVX05','PB44-RVX01','PB17-RVX01','X004A','X004B','SD41-RVX01','SD65-RVX01','SD68-RVX01','SD69-RVX02'];
for (const id of scatteredIds) ok(supplement.some((c) => c.id === id), `散卡 ${id} 入池`);

const pool = load('cards.json').cards;
eq(pool.length + supplement.length, 15649, '卡池15,649張（批次34）');
const db = createCardDatabase({
  cardsData: { cards: [...pool, ...supplement] },
  setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData: load('symbols.json'),
  textZhOverridesData: load('text-zh-overrides.json'), nameZhOverridesData: load('name-zh-overrides.json'),
  complete: true,
});
const KANA = /[぀-ヿ]/;
for (const id of scatteredIds) {
  const card = db.getCard(id);
  ok(card && !KANA.test(card.nameZh || card.name), `${id} 中文卡名`);
  ok(card.textZh && !KANA.test(card.textZh), `${id} 中文效果文`);
  ok(Number.isInteger(card.symbolCount), `${id} 符號數`);
  eq(db.isCardLegal(id, 'eternal'), id !== 'SD41-RVX01', `${id} 永恆合法性（SD41-RVX01 官方2026-11-21禁限表禁止）`);
}

// 新彈預組
const starters = load('starters.json').starters;
for (const id of ['STD-26RBS03-PURPLE', 'ETR-BS77-BLUE']) {
  const deck = starters.find((s) => s.id === id);
  ok(deck, `${id} 存在`);
  const r = validateDeck(deck, db);
  ok(r.valid, `${id} 合法: ${r.errors.join('；')}`);
  eq(r.total, 40, `${id} 40張`);
}
eq(starters.find((s) => s.id === 'ETR-BS77-BLUE').contractCardId, 'BS77-CX03');

// 多色輕減引擎：找一張雙色輕減補充卡，場上各色卡數決定折抵
const dual = supplement.find((c) => Object.keys(c.costSymbols).filter((k) =>
  ['red','purple','green','white','yellow','blue'].includes(k)).length >= 2);
ok(dual, '有雙色輕減卡可測');
{
  const game = new Game([
    { name: 'A', format: 'eternal', main: [{ id: dual.id, qty: 40 }], contractCardId: null },
    { name: 'B', format: 'eternal', main: [{ id: dual.id, qty: 40 }], contractCardId: null },
  ], db, { seed: 33 });
  const p = game.players[0];
  const [c1, c2] = Object.entries(dual.costSymbols)
    .filter(([k]) => ['red','purple','green','white','yellow','blue'].includes(k));
  const mk = (color) => {
    const card = [...pool, ...supplement].find((c) => c.type === 'spirit' && c.colors.includes(color) && !c.contractCard);
    return { uid: `t-${color}-${Math.random()}`, cardId: card.id, cores: [{}], exhausted: false, kourinStack: [card.id] };
  };
  p.field = [mk(c1[0])];
  eq(game._costAlleviationAmount(0, dual), Math.min(c1[1], 1), '單色場面只折該色');
  p.field = [mk(c1[0]), mk(c2[0])];
  eq(game._costAlleviationAmount(0, dual), Math.min(c1[1],1) + Math.min(c2[1],1), '雙色場面逐符號折抵');
}

console.log(`test-improvements33-cards: ${n} assertions passed`);
