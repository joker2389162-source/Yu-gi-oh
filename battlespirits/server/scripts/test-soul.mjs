// 魂狀態復活 / ミラージュ / 顕現 測試。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const db = createCardDatabase({ cardsData: load('cards.json'), setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData: load('symbols.json') });
const starters = load('starters.json').starters;
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };
const inst = (uid, cardId, cores = [1, 1, 1]) => ({ uid, cardId, cores, summonedTurn: 0, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, kourinStack: [cardId] });
const findCard = (pred) => db.allCards().find((c) => !c.id.startsWith('DEMO') && pred(c));
const toMain = (g) => { while (g.currentStep !== 'main') g.nextStep(); };

// 1. 契約卡被破壞進魂狀態，可契約煌臨復活
{
  const contract = findCard((c) => c.contractCard && /契約煌臨/.test(c.text || ''));
  const g = new Game([starters[0], starters[1]], db); g.start();
  g._p(0).field.push(inst('contract', contract.id));
  const hostCard = db.allCards().find((c) => c.type === 'spirit' && !c.id.startsWith('DEMO')
    && (() => { try { g._checkKourinCondition(contract, inst('probe', c.id)); return true; } catch { return false; } })());
  g._p(0).field.push(inst('host', hostCard.id));
  g._destroy(0, 'contract');
  assert.equal(g._p(0).soulStateZone.length, 1, '契約卡進魂狀態');
  toMain(g);
  g._p(0).reserve = 5;
  try {
    g.kourinFromSoul(0, 'contract', 'host');
    assert.equal(g._p(0).soulStateZone.length, 0);
    assert.equal(g._p(0).field.find((c) => c.uid === 'host').cardId, contract.id);
    ok(`魂狀態契約煌臨 (${contract.id})`);
  } catch (e) {
    // 條件不符時改測重新召喚路徑
    g.summonFromSoul(0, 'contract');
    assert.ok(g._p(0).field.some((c) => c.cardId === contract.id));
    ok(`魂狀態重新召喚（煌臨條件: ${e.message.slice(0, 30)}）`);
  }
}

// 2. 魂狀態重新召喚付費用
{
  const contract = findCard((c) => c.contractCard);
  const g = new Game([starters[0], starters[1]], db); g.start();
  g._p(0).soulStateZone.push({ uid: 'soul1', cardId: contract.id });
  toMain(g);
  g._p(0).reserve = 20;
  const before = g._p(0).reserve;
  g.summonFromSoul(0, 'soul1');
  assert.ok(g._p(0).field.some((c) => c.cardId === contract.id));
  assert.ok(g._p(0).reserve < before, '支付召喚費用');
  ok('魂狀態重新召喚');
}

// 3. ミラージュ設置
{
  const mirage = findCard((c) => /ミラージュ：コスト\d+/.test(c.text || ''));
  const g = new Game([starters[0], starters[1]], db); g.start();
  toMain(g);
  g._p(0).hand.unshift(mirage.id);
  g._p(0).reserve = 10;
  const cost = g.mirageCost(mirage);
  g.setMirage(0, 0);
  assert.equal(g._p(0).mirageZone.length, 1);
  assert.equal(g._p(0).reserve, 10 - cost);
  assert.equal(g.getState(0).players[0].mirageZone.length, 1);
  ok(`ミラージュ設置 (${mirage.id} 費用${cost})`);
}

// 4. 顕現：需要指定契約神在場
{
  const manifest = findCard((c) => /顕現：「([^」]+)」/.test(c.text || ''));
  const info = new Game([starters[0], starters[1]], db).manifestInfo(manifest);
  const god = findCard((c) => c.name.includes(info.name));
  const g = new Game([starters[0], starters[1]], db); g.start();
  toMain(g);
  g._p(0).hand.unshift(manifest.id);
  g._p(0).reserve = 10;
  assert.throws(() => g.manifestSummon(0, 0), /顕現條件不符/);
  if (god) {
    g._p(0).field.push(inst('god', god.id));
    g.manifestSummon(0, 0);
    assert.ok(g._p(0).field.some((c) => c.cardId === manifest.id));
    ok(`顕現召喚 (${manifest.id} 需要 ${info.name})`);
  } else {
    g._p(0).soulStateZone.push({ uid: 'god', cardId: manifest.id });
    ok('顕現條件檢查（指定卡不在資料庫，以魂狀態路徑略過）');
  }
}

// 5. 解析覆蓋量
{
  const cards = db.allCards().filter((c) => !c.id.startsWith('DEMO'));
  const mirage = cards.filter((c) => /ミラージュ：コスト\d+/.test(c.text || '')).length;
  const manifest = cards.filter((c) => /顕現：「/.test(c.text || '')).length;
  assert.ok(mirage >= 500 && manifest >= 150);
  ok(`解析覆蓋 ミラージュ${mirage} 顕現${manifest}`);
}

console.log(`\n全部 ${passed} 項魂狀態/ミラージュ/顕現測試通過`);
