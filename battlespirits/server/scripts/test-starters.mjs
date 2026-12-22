// 預組牌組測試：標準賽真實卡預組合法性 + AI 互打。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { validateDeck } from '../../shared/engine/format.js';
import { Game } from '../../shared/engine/game.js';
import { aiRunMainStep, aiRunAttackStep } from '../../shared/engine/ai.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const db = createCardDatabase({ cardsData: load('cards.json'), setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData: load('symbols.json') });
const starters = load('starters.json').starters;
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

const standard = starters.filter((s) => s.group === 'standard');
const demo = starters.filter((s) => s.group === 'demo');

// 1. 六色標準預組齊全、全部真實卡、40 張、通過標準賽驗證
{
  assert.equal(standard.length, 6, '應有 6 副標準賽真實卡預組');
  const colors = new Set();
  for (const deck of standard) {
    const r = validateDeck(deck, db);
    assert.ok(r.valid, `${deck.name} 應合法: ${r.errors.join('；')}`);
    assert.equal(r.total, 40, `${deck.name} 應剛好 40 張`);
    for (const e of deck.main) {
      const card = db.getCard(e.id);
      assert.ok(!e.id.startsWith('DEMO'), `${deck.name} 不應含示範卡`);
      assert.ok(['26RBS01', '26RBS02', '26RCB01', '26RSD07'].includes(card.set),
        `${e.id} 應屬標準賽新系列`);
      colors.add(card.colors[0]);
    }
    const spirits = deck.main.filter((e) => db.getCard(e.id).type === 'spirit')
      .reduce((a, e) => a + e.qty, 0);
    const lowCost = deck.main.filter((e) => db.getCard(e.id).cost <= 3)
      .reduce((a, e) => a + e.qty, 0);
    assert.ok(spirits >= 30, `${deck.name} 精靈應足夠 (${spirits})`);
    assert.ok(lowCost >= 12, `${deck.name} 低費卡應足夠 (${lowCost})`);
  }
  assert.equal(colors.size, 6, '六副預組應涵蓋六色');
  ok('標準賽真實卡預組合法性（6 副 × 40 張）');
}

// 2. 示範教學預組保留且合法
{
  assert.ok(demo.length >= 6, '示範教學預組應保留');
  for (const deck of demo) {
    const r = validateDeck(deck, db);
    assert.ok(r.valid, `${deck.name} 應合法: ${r.errors.join('；')}`);
  }
  ok('示範教學預組保留且合法');
}

// 3. 標準預組 AI 互打 30 場（輪替配對）全結束、效果有結算
{
  let effectCount = 0;
  for (let i = 0; i < 30; i++) {
    const a = standard[i % 6];
    const b = standard[(i + 1 + (i % 5)) % 6];
    const g = new Game([a, b], db); g.start();
    let safety = 0;
    while (g.winner === null && safety++ < 3000) {
      const step = g.currentStep, active = g.activePlayerIndex;
      if (step === 'main' || step === 'main2') aiRunMainStep(g, active);
      else if (step === 'attack') aiRunAttackStep(g, active);
      if (g.winner !== null) break;
      g.nextStep();
    }
    assert.notEqual(g.winner, null, `${a.name} vs ${b.name} 對局應能結束`);
    effectCount += g.log.filter((l) => l.type === 'effect').length;
  }
  assert.ok(effectCount > 0, '對局中應有效果實際結算');
  console.log(`   （30 場共結算效果 ${effectCount} 次）`);
  ok('標準預組 AI 互打 30 場');
}

console.log(`\n全部 ${passed} 項預組測試通過`);
