// 量測效果解析器覆蓋率：node tools/effect-coverage.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { effectCoverage } from '../shared/engine/effects.js';

const dataDir = join(dirname(fileURLToPath(import.meta.url)), '../shared/data');
const cards = JSON.parse(readFileSync(join(dataDir, 'cards.json'), 'utf-8')).cards;
try {
  const supplement = JSON.parse(readFileSync(join(dataDir, 'cards-supplement.json'), 'utf-8'));
  cards.push(...(supplement.cards || []));
} catch { /* 無補充包 */ }
const real = cards.filter((c) => !c.id.startsWith('DEMO'));
const pct = (a, b) => b ? (100 * a / b).toFixed(1) + '%' : '-';

for (const [label, subset] of [
  ['全部真實卡', real],
  ['標準賽新系列 (26RBS01/02/03, 26RCB01, 26RDB01, 26RSD07-11)', real.filter((c) => ['26RBS01', '26RBS02', '26RBS03', '26RCB01', '26RDB01', '26RSD07', '26RSD08', '26RSD09', '26RSD10', '26RSD11'].includes(c.set))],
  ['魔法卡', real.filter((c) => c.type === 'magic')],
]) {
  const r = effectCoverage(subset);
  console.log(`\n== ${label}（${subset.length} 張）==`);
  console.log(`條款：共 ${r.clauseTotal}，完整解析 ${r.clauseParsed}（${pct(r.clauseParsed, r.clauseTotal)}），部分解析（動作有、條件未判定）${r.clausePartial}（${pct(r.clausePartial, r.clauseTotal)}），可結算 ${r.clauseParsed + r.clausePartial}（${pct(r.clauseParsed + r.clausePartial, r.clauseTotal)}），未解析 ${r.clauseTotal - r.clauseParsed - r.clausePartial}`);
  console.log(`卡片：完整 ${r.cardFull}（${pct(r.cardFull, subset.length)}，含無效果文素體卡），部分 ${r.cardPartial}（${pct(r.cardPartial, subset.length)}），未解析 ${r.cardNone}，無效果文 ${r.cardNoText}`);
}
