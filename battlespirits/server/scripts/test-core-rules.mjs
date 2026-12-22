// 核心規則回歸測試（2026-12-22 修正批次）：
// 步驟流程／Core步驟補核心／疲勞與復甦／任何精靈可攔截／召喚當回合可攻擊／
// 符號傷害／Brave 單獨召喚／AI 真實牌組不崩潰／遊戲結束防護／破壞核心回儲備。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import { aiRunMainStep, aiRunAttackStep } from '../../shared/engine/ai.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const db = createCardDatabase({ cardsData: load('cards.json'), setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData: load('symbols.json') });
const starters = load('starters.json').starters;
const deckA = starters[0], deckB = starters[1];
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };
const inst = (uid, cardId, cores = [1]) => ({ uid, cardId, cores, summonedTurn: 0, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, kourinStack: [cardId] });

// 1. 先攻第一回合跳過 Core／攻擊／第二主要；後攻 Core 步驟補1核心
{
  const g = new Game([deckA, deckB], db); g.start();
  const steps = [g.currentStep];
  const reserve0 = g._p(0).reserve;
  while (g.activePlayerIndex === 0) { g.nextStep(); if (g.activePlayerIndex === 0) steps.push(g.currentStep); }
  assert.deepEqual(steps, ['start', 'draw', 'refresh', 'main', 'end']);
  assert.equal(g._p(0).reserve, reserve0, '先攻第一回合不補核心');
  const before = g._p(1).reserve;
  while (g.currentStep !== 'core') g.nextStep();
  assert.equal(g._p(1).reserve, before + 1, 'Core步驟應補1核心');
  ok('先攻第一回合步驟跳過 + Core步驟補核心');
}

// 2. 永恆賽沒有第二主要步驟
{
  const eternal = { ...deckA, format: 'eternal' };
  const g = new Game([eternal, { ...deckB, format: 'eternal' }], db); g.start();
  const seen = new Set();
  for (let i = 0; i < 30; i++) { seen.add(g.currentStep); g.nextStep(); }
  assert.ok(!seen.has('main2'));
  ok('永恆賽無第二主要步驟');
}

// 3. 召喚當回合可攻擊；疲勞不能攻擊；據點不能攻擊；真實卡可攔截且攔截後疲勞
{
  const g = new Game([deckA, deckB], db); g.start();
  const real = db.allCards().find((c) => c.type === 'spirit' && !c.id.startsWith('DEMO') && !/アタック\/ブロックできない|アタックできない/.test(c.text || ''));
  const atk = inst('atk', real.id); atk.summonedTurn = g.turnNumber;
  const blk = inst('blk', real.id);
  const nexus = db.allCards().find((c) => c.type === 'nexus' && !c.id.startsWith('DEMO'));
  g._p(0).field.push(atk, inst('nx', nexus.id));
  g._p(1).field.push(blk);
  g.stepIndex = 5; // attack
  assert.throws(() => g.declareAttack(0, 'nx'), /只有精靈/);
  g.declareAttack(0, 'atk'); // 當回合登場也可攻擊
  assert.equal(atk.exhausted, true);
  g.declareBlock(1, 'blk'); // 真實卡（無 blocker 關鍵字）也能攔截
  assert.equal(blk.exhausted, true);
  // 疲勞的卡不能再攻擊
  const g2 = new Game([deckA, deckB], db); g2.start();
  const tired = inst('tired', real.id); tired.exhausted = true;
  g2._p(0).field.push(tired); g2.stepIndex = 5;
  assert.throws(() => g2.declareAttack(0, 'tired'), /疲勞/);
  ok('召喚當回合可攻擊 / 疲勞與據點限制 / 真實卡可攔截');
}

// 4. 未攔截傷害＝符號數（雙符號單色卡扣2，符號數來自 symbols.json）
{
  const g = new Game([deckA, deckB], db); g.start();
  const twoColor = db.getCard('BS04-010'); // 雷帝エール・クレル：赤單色、雙符號
  assert.equal((twoColor.colors || []).length, 1);
  assert.equal(g.symbolCount(twoColor), 2);
  assert.equal(g.symbolCount(db.getCard('BS37-XX01')), 3); // 三符號
  assert.equal(g.symbolCount(db.getCard('26RBS01-001')), 1); // 標準賽單符號
  g._p(0).field.push(inst('atk2', twoColor.id));
  g.stepIndex = 5;
  const lifeBefore = g._p(1).life, reserveBefore = g._p(1).reserve;
  g.declareAttack(0, 'atk2');
  const result = g.declareBlock(1, null);
  assert.equal(result.lifeLost, 2);
  assert.equal(g._p(1).life, lifeBefore - 2);
  assert.equal(g._p(1).reserve, reserveBefore + 2);
  ok('符號傷害（雙符號單色扣2生命、核心回儲備）');
}

// 5. Brave 打出後留在場上（不是當魔法丟棄）
{
  const g = new Game([deckA, deckB], db); g.start();
  const brave = db.allCards().find((c) => c.type === 'brave');
  g._p(0).reserve = 30;
  g._p(0).hand.unshift(brave.id);
  const played = g.playCard(0, 0);
  assert.ok(played && g._p(0).field.some((c) => c.uid === played.uid));
  assert.ok(!g._p(0).cardTrash.includes(brave.id));
  ok('Brave 單獨召喚上場');
}

// 6. 被破壞卡片身上的核心回儲備區
{
  const g = new Game([deckA, deckB], db); g.start();
  const strong = db.allCards().find((c) => c.type === 'spirit' && (c.bp || 0) >= 8000);
  const weak = db.allCards().find((c) => c.type === 'spirit' && (c.bp || 0) > 0 && c.bp <= 2000);
  g._p(0).field.push(inst('strong', strong.id, [1, 1, 1]));
  g._p(1).field.push(inst('weak', weak.id, [1, 1]));
  g.stepIndex = 5;
  const reserveBefore = g._p(1).reserve;
  g.declareAttack(0, 'strong');
  g.declareBlock(1, 'weak');
  assert.ok(!g._p(1).field.some((c) => c.uid === 'weak'));
  assert.equal(g._p(1).reserve, reserveBefore + 2);
  ok('破壞後核心回儲備區');
}

// 7. 遊戲結束後不能再攻擊，且 game-end 只記錄一次
{
  const g = new Game([deckA, deckB], db); g.start();
  const real = db.allCards().find((c) => c.type === 'spirit' && !c.id.startsWith('DEMO') && !/アタック\/ブロックできない|アタックできない/.test(c.text || ''));
  g._p(0).field.push(inst('a1', real.id), inst('a2', real.id));
  g._p(1).life = 1;
  g.stepIndex = 5;
  g.declareAttack(0, 'a1');
  g.declareBlock(1, null);
  assert.equal(g.winner, 0);
  assert.throws(() => g.declareAttack(0, 'a2'), /已經結束/);
  assert.equal(g.log.filter((l) => l.type === 'game-end').length, 1);
  ok('遊戲結束防護（不重複判定）');
}

// 8. 牌組歸零在開始步驟判定敗北
{
  const g = new Game([deckA, deckB], db); g.start();
  g._p(1).deck = [];
  while (!(g.activePlayerIndex === 1 && g.currentStep === 'start')) g.nextStep();
  assert.equal(g.winner, 0);
  ok('deck-out 開始步驟判定');
}

// 9. AI 用真實牌組不崩潰（費用＋最低能量一起算）
{
  const realSpirits = db.allCards().filter((c) => c.set === '26RBS02' && c.type === 'spirit').slice(0, 14);
  const realDeck = { id: 'REAL', name: 'real', format: 'unlimited', contractCardId: null,
    main: realSpirits.map((c, i) => ({ id: c.id, qty: i < 12 ? 3 : 2 })) };
  for (let i = 0; i < 30; i++) {
    const g = new Game([realDeck, deckA], db); g.start();
    let safety = 0;
    while (g.winner === null && safety++ < 2000) {
      const step = g.currentStep, active = g.activePlayerIndex;
      if (step === 'main' || step === 'main2') aiRunMainStep(g, active);
      else if (step === 'attack') aiRunAttackStep(g, active);
      if (g.winner !== null) break;
      g.nextStep();
    }
    assert.notEqual(g.winner, null, 'AI 真實牌組對局應能結束');
    assert.equal(g.log.filter((l) => l.type === 'game-end').length, 1);
  }
  ok('AI 真實牌組 30 場不崩潰、正常結束');
}

console.log(`\n全部 ${passed} 項核心規則測試通過`);
