// 改進批次5：提示不重疊、效果覆蓋批次6、手感動畫/音效。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import { parseCardEffects, effectCoverage } from '../../shared/engine/effects.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const dataDir = join(root, 'shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const read = (f) => readFileSync(join(root, f), 'utf-8');
const db = createCardDatabase({ cardsData: load('cards.json'), setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData: load('symbols.json') });
const starters = load('starters.json').starters;
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };
const inst = (uid, cardId, cores = [1, 1, 1]) => ({ uid, cardId, cores, summonedTurn: 0, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, kourinStack: [cardId] });
const findCard = (pred) => db.allCards().find((c) => !c.id.startsWith('DEMO') && pred(c));
const clauseWith = (card, type) => parseCardEffects(card).find((cl) => cl.actions.some((a) => a.type === type));

// 1. 覆蓋率下限（批次6 後：可結算 >93.5%、完整 >78.5%）
{
  const real = db.allCards().filter((c) => !c.id.startsWith('DEMO'));
  const r = effectCoverage(real);
  const actionable = (r.clauseParsed + r.clausePartial) / r.clauseTotal;
  const full = r.clauseParsed / r.clauseTotal;
  console.log(`   （可結算 ${(100 * actionable).toFixed(1)}%，完整 ${(100 * full).toFixed(1)}%）`);
  assert.ok(actionable > 0.935, `可結算 ${(100 * actionable).toFixed(1)}%`);
  assert.ok(full > 0.785, `完整 ${(100 * full).toFixed(1)}%`);
  ok('覆蓋率下限（批次6）');
}

// 2. 措辭變體解析：ボイドから、コア（逗號）／上限強化／疲勞しない保護
{
  const comma = findCard((c) => /ボイドから、コア\d+個/.test(c.text || '')
    && parseCardEffects(c).some((cl) => cl.actions.some((a) => a.type.startsWith('core'))));
  assert.ok(comma, '逗號核心變體應解析');
  const enh = findCard((c) => /「BP破壊効果」の上限を\+\d+する/.test(c.text || '')
    && parseCardEffects(c).some((cl) => cl.actions.some((a) => a.type === 'enhance' && a.kind === 'destroy')));
  assert.ok(enh, 'BP破壊上限強化應解析為 enhance destroy');
  const noEx = findCard((c) => /相手の効果で疲労しない/.test(c.text || '')
    && parseCardEffects(c).some((cl) => cl.actions.some((a) => a.type === 'protection' && a.noExhaust)));
  assert.ok(noEx, '疲勞しない應解析為 protection noExhaust');
  ok(`措辭變體解析 (${comma.id}/${enh.id}/${noEx.id})`);
}

// 3. topDeck 真結算：對手精靈回牌庫頂
{
  const card = findCard((c) => clauseWith(c, 'topDeck')?.actions.some((a) => a.type === 'topDeck' && a.side === 'opponent'));
  assert.ok(card);
  const spirit = findCard((c) => c.type === 'spirit');
  const g = new Game([starters[0], starters[1]], db); g.start();
  const src = inst('src', spirit.id);
  const victim = inst('victim', spirit.id);
  g._p(0).field.push(src);
  g._p(1).field.push(victim);
  const clause = clauseWith(card, 'topDeck');
  for (const action of clause.actions.filter((a) => a.type === 'topDeck')) {
    g._resolveAction(0, src, clause, action);
  }
  assert.ok(!g._p(1).field.includes(victim), '目標離場');
  assert.equal(g._p(1).deck[0], spirit.id, '回到牌庫頂');
  ok(`topDeck 回牌庫頂 (${card.id})`);
}

// 4. exileTrash 真結算：對手棄卻區除外
{
  // 批次30：exileTrash 解析改取除外句本身張數/規格（不再一律全除外），
  // 本測試挑「すべて除外」條款驗證清空行為。
  const card = findCard((c) => clauseWith(c, 'exileTrash')
    ?.actions.some((a) => a.type === 'exileTrash' && a.all));
  assert.ok(card);
  const spirit = findCard((c) => c.type === 'spirit');
  const g = new Game([starters[0], starters[1]], db); g.start();
  const src = inst('src', spirit.id);
  g._p(0).field.push(src);
  const side = clauseWith(card, 'exileTrash').actions.find((a) => a.type === 'exileTrash').side;
  const targetIdx = side === 'opponent' ? 1 : 0;
  g._p(targetIdx).cardTrash.push(spirit.id, spirit.id);
  const clause = clauseWith(card, 'exileTrash');
  for (const action of clause.actions.filter((a) => a.type === 'exileTrash')) {
    g._resolveAction(0, src, clause, action);
  }
  assert.equal(g._p(targetIdx).cardTrash.length, 0, '棄卻區清空');
  assert.equal((g._p(targetIdx).exileZone || []).length, 2, '進除外區');
  ok(`exileTrash 棄卻除外 (${card.id})`);
}

// 5. 疲勞保護：noExhaust 目標不被效果疲勞
{
  const noEx = findCard((c) => /相手の効果で疲労しない/.test(c.text || '')
    && parseCardEffects(c).some((cl) => cl.actions.some((a) => a.type === 'protection' && a.noExhaust)));
  const spirit = findCard((c) => c.type === 'spirit');
  const g = new Game([starters[0], starters[1]], db); g.start();
  const src = inst('src', spirit.id);
  const guarded = inst('guarded', noEx.id, [1, 1, 1, 1, 1]);
  g._p(0).field.push(src);
  g._p(1).field.push(guarded);
  const clause = { trigger: 'summon', body: '', actions: [{ type: 'exhaust', side: 'opponent', count: 1 }] };
  g._resolveAction(0, src, clause, clause.actions[0]);
  assert.equal(guarded.exhausted, false, '疲勞保護生效');
  ok(`疲勞保護 (${noEx.id})`);
}

// 6. 頂部堆疊不重疊（CSS/DOM 稽核，橫式直式）
{
  const css = read('client/css/style.css');
  const play = read('client/js/playUI.js');
  assert.ok(play.includes('bf-topstack'), 'playUI 有頂部堆疊容器');
  assert.match(css, /\.bf-topstack \{[^}]*position: absolute;[^}]*flex-direction: column/);
  assert.match(css, /\.bf-topcenter \{\s*position: static;/, 'topcenter 在堆疊內流式排列');
  assert.match(css, /\.bf-dialogs \{\s*position: static;/, 'dialogs 在堆疊內流式排列，不再固定 top 互蓋');
  assert.ok(!/\.bf-dialogs \{[^}]*top: 108px/.test(css), '舊固定 top 已移除');
  assert.ok(css.includes('.battlefield:has(.bf-mission) .bf-topstack'), '任務框出現時堆疊避讓');
  assert.ok(css.includes('.battlefield--portrait .bf-topstack'), '直式堆疊版面');
  assert.match(css, /\.battlefield \.bf-mission \{[^}]*max-height: calc\(100dvh - 210px\)/, '任務框高度上限');
  ok('提示堆疊：流式排列不重疊、任務避讓、直式版面');
}

// 7. 手感動畫 CSS + reduced-motion
{
  const css = read('client/css/style.css');
  for (const key of ['@keyframes fx-enter', '@keyframes fx-attack-up', '@keyframes fx-attack-down',
    '@keyframes fx-ghost-out', '@keyframes fx-cracks', '@keyframes fx-crystal-shatter']) {
    assert.ok(css.includes(key), `缺 ${key}`);
  }
  assert.ok(css.includes('.bf-crystal--shatter'), '生命水晶碎裂 class');
  const play = read('client/js/playUI.js');
  assert.ok(play.includes('bf-crystal--shatter'), 'playUI 標記碎裂水晶');
  const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce) {\n  .field-card--enter'));
  for (const cls of ['.field-card--enter', '.fx-ghost', '.bf-crystal--shatter', '.life-value--hit']) {
    assert.ok(reduced.includes(cls), `reduced-motion 應關閉 ${cls}`);
  }
  ok('手感動畫：飛入/衝刺/碎裂/水晶碎裂 + reduced-motion 全關');
}

console.log(`\ntest-improvements5: ${passed} passed`);
