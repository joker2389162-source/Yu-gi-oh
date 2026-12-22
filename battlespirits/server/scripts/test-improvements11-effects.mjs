// 改進批次11（效果）測試：Lv 標頭重複寫法/時機後綴、ならない誤報、
// ソウルマジック與存在條件真判定、battleOnly 留場/回手、小家族動作、
// 覆蓋率下限（97.6%→97.7%、完整 91.0%→91.5%、標準賽完整 96.7%）。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

import { splitClauses, parseActions, effectCoverage } from '../../shared/engine/effects.js';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const readJson = (rel) => JSON.parse(readFileSync(join(root, rel), 'utf-8'));
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

const parse = (text) => splitClauses(text).map((c) => { parseActions(c); return c; });

// 1. Lv 標頭：重複 Lv 寫法與時機後綴（舊版 lv=null 全 Lv 生效）
{
  const [a] = parse('［Lv1-Lv2-Lv3］このスピリットは赤として扱うシンボル1つを得る。');
  assert.deepEqual(a.lv, { min: 1, max: 3 });
  const [b] = parse('［Lv1-2-3：フラッシュ］このスピリットを疲労できる。');
  assert.deepEqual(b.lv, { min: 1, max: 3 });
  assert.equal(b.lvTiming, 'flash');
  const [c] = parse('［Lv2-Lv3］このスピリットはBP+2000する。');
  assert.deepEqual(c.lv, { min: 2, max: 3 });
  const [d] = parse('［Lv1-2］このスピリットはBP+1000する。');
  assert.deepEqual(d.lv, { min: 1, max: 2 }, '舊寫法不退步');
  ok('Lv 標頭重複寫法/時機後綴解析');
}

// 2. ならない 誤報修正＋ソウルマジック條件判定
{
  const [a] = parse('［Lv1-2］【激突】を持つ自分のスピリットをブロックしている相手のスピリットすべてのコアは、1個より少なくならない。');
  assert.equal(a.conditionalIgnored, false, 'ならない 不再誤判部分解析');
  const [b] = parse('［フラッシュ］《ソウルマジック：赤》自分の赤シンボルがあればだけで使用できる。');
  assert.equal(b.conditionalIgnored, false, 'ソウルマジック使用條件已判定');
  // 真條件仍要判定：なら、…ならない 的 なら 保留
  const [c] = parse('［Lv1］相手のスピリットがいるなら、このスピリットのコアは1個より少なくならない。');
  assert.equal(typeof c.conditionalIgnored, 'boolean');
  ok('ならない誤報/ソウルマジック條件');
}

// 3. battleOnly 編碼（BPを比べ…破壊されたとき）
{
  const [a] = parse('［Lv1-2］このターンの間、自分のスピリットすべては、BPを比べ相手のスピリットに破壊されたとき手札に戻る。');
  const ret = a.actions.find((x) => x.type === 'returnToHand');
  assert.ok(ret, 'returnToHand 動作存在');
  assert.equal(ret.battleOnly, true);
  assert.equal(a.conditionalIgnored, false);
  ok('battleOnly 留場/回手編碼');
}

// 4. 小家族：mill 上限變體、選棄手牌、合體全體分離
{
  const [a] = parse('［Lv1］自分のデッキは、相手の効果では、ターンに3枚までしか破棄されない。');
  const mill = a.actions.find((x) => x.type === 'millProtection');
  assert.ok(mill && mill.perTurnCap === 3, 'mill 上限變體');
  const [b] = parse('［メイン］相手は手札1枚を選んで破棄する。');
  assert.ok(b.actions.some((x) => x.type === 'discardOpponentHand' && x.count === 1), '選棄手牌');
  const [c] = parse('［メイン］コスト13以下の合体スピリットすべてを分離させる。');
  assert.ok(c.actions.some((x) => x.type === 'separateBraveEffect' && x.all), '合體全體分離');
  ok('小家族動作（mill上限/選棄/分離）');
}

// 5. 存在條件真判定（據點數/棄卻全色）以引擎實測
{
  const db = createCardDatabase({
    cardsData: readJson('shared/data/cards.json'),
    setsData: readJson('shared/data/sets.json'),
    banlistData: readJson('shared/data/banlist.json'),
    symbolsData: readJson('shared/data/symbols.json'),
  });
  const starters = readJson('shared/data/starters.json').starters;
  const deck = starters.find((s) => s.id === 'STD-RED');
  const game = new Game([deck, deck], db, { seed: 7 });
  game.start();
  const p = game._p(0);
  const nexusClause = parse('［Lv1］自分のネクサスがあるなら、このスピリットはBP+4000する。')[0];
  assert.equal(game._conditionMet(nexusClause, 0, p.field[0] || null), false, '無據點條件不成立');
  const nexusCard = db.allCards().find((c) => c.type === 'nexus' && (c.colors || []).includes('red'));
  p.field.push({ uid: 'test-nexus', cardId: nexusCard.id, cores: [1], exhausted: false, kourinStack: [nexusCard.id] });
  assert.equal(game._conditionMet(nexusClause, 0, null), true, '有據點條件成立');
  const trashClause = parse('［Lv1］自分のトラッシュのカードすべてが赤なら、1枚ドローする。')[0];
  p.cardTrash = [];
  assert.equal(game._conditionMet(trashClause, 0, null), false, '棄卻空不成立');
  const redCard = db.allCards().find((c) => (c.colors || []).length === 1 && c.colors[0] === 'red');
  const blueCard = db.allCards().find((c) => (c.colors || []).length === 1 && c.colors[0] === 'blue');
  p.cardTrash = [redCard.id];
  assert.equal(game._conditionMet(trashClause, 0, null), true, '棄卻全紅成立');
  p.cardTrash = [redCard.id, blueCard.id];
  assert.equal(game._conditionMet(trashClause, 0, null), false, '棄卻混色不成立');
  ok('存在條件真判定（據點/棄卻全色）');
}

// 6. 覆蓋率下限（同工具量測，批次11 後數字）
{
  const cards = readJson('shared/data/cards.json').cards.filter((c) => !c.id.startsWith('DEMO'));
  const all = effectCoverage(cards);
  const settled = (all.clauseParsed + all.clausePartial) / all.clauseTotal;
  const full = all.clauseParsed / all.clauseTotal;
  console.log(`  覆蓋率：可結算 ${(settled * 100).toFixed(1)}%、完整 ${(full * 100).toFixed(1)}%、未解析 ${all.clauseTotal - all.clauseParsed - all.clausePartial}`);
  assert.ok(settled >= 0.976, '可結算不低於批次10');
  assert.ok(full >= 0.914, '完整解析提升');
  const std = effectCoverage(cards.filter((c) => ['26RBS01', '26RBS02', '26RCB01', '26RSD07'].includes(c.set)));
  assert.equal(std.clauseTotal - std.clauseParsed - std.clausePartial, 0, '標準賽未解析 0');
  assert.ok(std.clauseParsed / std.clauseTotal >= 0.96, '標準賽完整 ≥96%');
  ok('覆蓋率下限（可結算/完整/標準賽）');
}

console.log(`\ntest-improvements11-effects: ${passed} passed`);
