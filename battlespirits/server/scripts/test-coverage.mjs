// 覆蓋率擴充測試：全體BP、指定攻擊、條件判定、付費召喚、覆蓋率下限。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import { parseCardEffects, effectCoverage } from '../../shared/engine/effects.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const db = createCardDatabase({ cardsData: load('cards.json'), setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData: load('symbols.json') });
const starters = load('starters.json').starters;
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };
const inst = (uid, cardId, cores = [1, 1, 1]) => ({ uid, cardId, cores, summonedTurn: 0, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, kourinStack: [cardId] });
const findCard = (pred) => db.allCards().find((c) => !c.id.startsWith('DEMO') && pred(c));

// 1. 覆蓋率下限（擴充後）
{
  const real = db.allCards().filter((c) => !c.id.startsWith('DEMO'));
  const r = effectCoverage(real);
  const actionable = (r.clauseParsed + r.clausePartial) / r.clauseTotal;
  const full = r.clauseParsed / r.clauseTotal;
  console.log(`   （可結算 ${(100 * actionable).toFixed(1)}%，完整 ${(100 * full).toFixed(1)}%）`);
  assert.ok(actionable > 0.70);
  assert.ok(full > 0.50);
  const standard = real.filter((c) => ['26RBS01', '26RBS02', '26RCB01', '26RSD07'].includes(c.set));
  const rs = effectCoverage(standard);
  const stdActionable = (rs.clauseParsed + rs.clausePartial) / rs.clauseTotal;
  console.log(`   （標準賽可結算 ${(100 * stdActionable).toFixed(1)}%）`);
  assert.ok(stdActionable > 0.85);
  ok('覆蓋率下限');
}

// 2. 全體 BP 加成
{
  const card = findCard((c) => parseCardEffects(c).some((cl) => cl.actions.some((a) => a.type === 'bpModify' && a.all && a.side === 'own')));
  assert.ok(card);
  const spirit = findCard((c) => c.type === 'spirit');
  const g = new Game([starters[0], starters[1]], db); g.start();
  const a = inst('a', spirit.id), b = inst('b', spirit.id);
  g._p(0).field.push(a, b);
  const clause = parseCardEffects(card).find((cl) => cl.actions.some((x) => x.type === 'bpModify' && x.all));
  const beforeA = g.effectiveBp(a), beforeB = g.effectiveBp(b);
  for (const action of clause.actions) g._resolveAction(0, a, clause, action);
  assert.ok(g.effectiveBp(a) > beforeA && g.effectiveBp(b) > beforeB, '全體 BP 上升');
  ok(`全體BP加成 (${card.id})`);
}

// 3. 指定攻擊：打疲勞精靈、不能被其他卡攔截
{
  const attacker = findCard((c) => c.type === 'spirit' && (c.bp || 0) >= 6000 && !/アタックできない|疲労させる/.test(c.text || ''));
  const weak = findCard((c) => c.type === 'spirit' && (c.bp || 0) > 0 && c.bp <= 3000);
  const g = new Game([starters[0], starters[1]], db); g.start();
  g._p(0).field.push(inst('atk', attacker.id));
  const tired = inst('tired', weak.id, [1]); tired.exhausted = true;
  g._p(1).field.push(tired, inst('other', weak.id, [1]));
  g.stepIndex = 5;
  g.declareAttack(0, 'atk', 'tired');
  assert.throws(() => g.declareBlock(1, 'other'), /指定攻擊/);
  const lifeBefore = g._p(1).life;
  g.declareBlock(1, null);
  assert.ok(!g._p(1).field.some((c) => c.uid === 'tired'), '指定目標被戰鬥破壞');
  assert.equal(g._p(1).life, lifeBefore, '指定攻擊不扣生命');
  ok('指定攻擊');
}

// 4. 條件判定：精靈數量／計數／手牌
{
  const g = new Game([starters[0], starters[1]], db); g.start();
  const spirit = findCard((c) => c.type === 'spirit');
  g._p(0).field.push(inst('a', spirit.id));
  assert.equal(g._conditionMet({ body: '自分のスピリットが2体以上いるなら、1枚ドローする' }, 0, null), false);
  g._p(0).field.push(inst('b', spirit.id));
  assert.equal(g._conditionMet({ body: '自分のスピリットが2体以上いるなら、1枚ドローする' }, 0, null), true);
  g._p(0).counter = 3;
  assert.equal(g._conditionMet({ body: '自分のカウント3以上なら、1枚ドローする' }, 0, null), true);
  assert.equal(g._conditionMet({ body: '自分のカウント5以上なら、1枚ドローする' }, 0, null), false);
  ok('條件判定（數量/計數）');
}

// 5. 付費召喚解析與結算
{
  const card = findCard((c) => parseCardEffects(c).some((cl) => cl.actions.some((a) => a.type === 'summonPaid')));
  assert.ok(card, '需要付費召喚卡');
  const clause = parseCardEffects(card).find((cl) => cl.actions.some((a) => a.type === 'summonPaid'));
  assert.ok(clause.actions.find((a) => a.type === 'summonPaid'));
  ok(`付費召喚解析 (${card.id})`);
}

console.log(`\n全部 ${passed} 項覆蓋率擴充測試通過`);
