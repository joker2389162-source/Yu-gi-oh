// Flash 優先權測試：攻擊後窗口、優先權輪替、攔截後窗口、指定攻擊跳過。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import { aiRunFlashWindows, aiRunMainStep, aiRunAttackStep } from '../../shared/engine/ai.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const db = createCardDatabase({ cardsData: load('cards.json'), setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData: load('symbols.json') });
const starters = load('starters.json').starters;
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };
const inst = (uid, cardId, cores = [1, 1, 1]) => ({ uid, cardId, cores, summonedTurn: 0, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, kourinStack: [cardId] });
const findCard = (pred) => db.allCards().find((c) => !c.id.startsWith('DEMO') && pred(c));
const spirit = () => findCard((c) => c.type === 'spirit' && (c.bp || 0) >= 4000 && !/アタックできない/.test(c.text || ''));
const flashMagic = () => findCard((c) => c.type === 'magic' && /\[フラッシュ\]|［フラッシュ］/.test(c.text || '') && c.cost <= 3);

// 1. 優先權順序：防守先，雙方放棄才進攔截宣告
{
  const g = new Game([starters[0], starters[1]], db, { humanPlayers: [0, 1] }); g.start();
  g._p(0).field.push(inst('atk', spirit().id));
  g._p(1).field.push(inst('blk', spirit().id));
  g.stepIndex = 5;
  g.declareAttack(0, 'atk');
  assert.equal(g.pendingAttack.flashPhase, 'preBlock');
  assert.equal(g.pendingAttack.flashPriority, 1, '防守方先');
  assert.throws(() => g.passFlash(0), /優先權/);
  assert.throws(() => g.declareBlock(1, 'blk'), /Flash/);
  g.passFlash(1);
  assert.equal(g.pendingAttack.flashPriority, 0, '移交攻擊方');
  g.passFlash(0);
  assert.equal(g.pendingAttack.flashPhase, 'block');
  ok('Flash A 優先權輪替');
}

// 2. 使用 Flash 後優先權移交對方，且對方放棄後自己還能再用
{
  const magic = flashMagic();
  const g = new Game([starters[0], starters[1]], db, { humanPlayers: [0, 1] }); g.start();
  g._p(0).field.push(inst('atk', spirit().id));
  g._p(1).field.push(inst('blk', spirit().id));
  g._p(1).reserve = 10;
  g._p(1).hand.unshift(magic.id);
  g.stepIndex = 5;
  g.declareAttack(0, 'atk');
  assert.throws(() => g.playCard(0, 0), /優先權|魔法|費用|核心|召喚/);
  g.playCard(1, 0);
  assert.equal(g.pendingAttack.flashPriority, 0, '使用後移交攻擊方');
  assert.deepEqual(g.pendingAttack.flashPasses, []);
  g.passFlash(0);
  assert.equal(g.pendingAttack.flashPriority, 1, '攻擊方放棄後回到防守方');
  g.passFlash(1);
  assert.equal(g.pendingAttack.flashPhase, 'block');
  ok(`Flash 使用移交優先權 (${magic.id})`);
}

// 3. 攔截後 Flash B，雙方放棄才結算戰鬥；不攔截跳過 Flash B
{
  const g = new Game([starters[0], starters[1]], db, { humanPlayers: [0, 1] }); g.start();
  const strong = findCard((c) => c.type === 'spirit' && (c.bp || 0) >= 9000 && !/疲労させる/.test(c.text || ''));
  const weak = findCard((c) => c.type === 'spirit' && (c.bp || 0) > 0 && c.bp <= 3000 && !/ブロックできない/.test(c.text || ''));
  g._p(0).field.push(inst('atk', strong.id));
  g._p(1).field.push(inst('blk', weak.id, [1]));
  g.stepIndex = 5;
  g.declareAttack(0, 'atk');
  g.passFlash(1); g.passFlash(0);
  const result = g.declareBlock(1, 'blk');
  assert.equal(result.flashPhase, 'postBlock');
  assert.ok(g._p(1).field.some((c) => c.uid === 'blk'), 'Flash B 結束前戰鬥未結算');
  g.passFlash(1); g.passFlash(0);
  assert.equal(g.pendingAttack, null);
  assert.ok(!g._p(1).field.some((c) => c.uid === 'blk'), '結算後攔截者被破壞');
  ok('Flash B 攔截後窗口');
}

// 4. 指定攻擊跳過 Flash A
{
  const g = new Game([starters[0], starters[1]], db, { humanPlayers: [0, 1] }); g.start();
  const desCard = findCard((c) => c.type === 'spirit' && /指定してアタックできる/.test(c.text || ''));
  g._p(0).field.push(inst('atk', desCard.id, [1, 1, 1]));
  g._p(1).field.push(inst('tgt', spirit().id));
  g.stepIndex = 5;
  g.declareAttack(0, 'atk', 'tgt');
  assert.equal(g.pendingAttack.flashPhase, 'block', '指定攻擊直接攔截宣告');
  ok('指定攻擊跳過 Flash A');
}

// 5. AI Flash 窗口推進 + 真實牌組對局不卡死
{
  const pool = db.allCards().filter((c) => ['26RBS01', '26RBS02'].includes(c.set)
    && ['spirit', 'magic', 'nexus', 'brave'].includes(c.type));
  const makeDeck = (offset) => ({
    id: 'STD' + offset, name: 'standard', format: 'unlimited', contractCardId: null,
    main: pool.slice(offset, offset + 14).map((c, i) => ({ id: c.id, qty: i < 12 ? 3 : 2 })),
  });
  for (let i = 0; i < 20; i++) {
    const g = new Game([makeDeck(i % 40), makeDeck(40 + (i % 40))], db, { humanPlayers: [0] }); g.start();
    let safety = 0;
    while (g.winner === null && safety++ < 3000) {
      const step = g.currentStep, active = g.activePlayerIndex;
      if (g.pendingEffectChoice) {
        const choice = g.pendingEffectChoice;
        if (choice.candidates.length) g.chooseEffectTarget(choice.playerIdx, choice.candidates[0].key);
        else g.skipEffectChoice(choice.playerIdx);
        continue;
      }
      if (g.pendingAttack) {
        aiRunFlashWindows(g, [1]);
        if (g.pendingAttack) {
          // 人類方自動放棄/不攔截，模擬玩家操作
          const pa = g.pendingAttack;
          if (['preBlock', 'postBlock'].includes(pa.flashPhase) && pa.flashPriority === 0) g.passFlash(0);
          else if (pa.flashPhase === 'block') {
            try { g.declareBlock(0, null); } catch {
              const blocker = g._p(0).field.find((c) => g.canCombat(c));
              g.declareBlock(0, blocker?.uid || null);
            }
          }
        }
        continue;
      }
      if (step === 'main' || step === 'main2') aiRunMainStep(g, active);
      else if (step === 'attack') aiRunAttackStep(g, active);
      if (g.winner !== null) break;
      if (!g.pendingAttack && !g.pendingEffectChoice) g.nextStep();
    }
    assert.notEqual(g.winner, null, `第 ${i} 場應結束`);
  }
  ok('AI Flash 推進與對局完成');
}

console.log(`\n全部 ${passed} 項 Flash 優先權測試通過`);
