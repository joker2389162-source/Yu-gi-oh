// 批次27：核心自由移動＋魂核心（使用者實機回報修復）。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import { boardViewFlags, coreMovePreview, soulCoreStatusLabel } from '../../client/js/boardUx.js';
import { APP_VERSION } from '../../client/js/pwa.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const db = createCardDatabase({ cardsData: load('cards.json'), setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData: load('symbols.json') });
const starters = load('starters.json').starters;
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };
const spirit = db.allCards().find((c) => c.type === 'spirit' && c.bpLevels?.length >= 2 && c.bpLevels[0].cores === 1);
const inst = (uid, cores) => ({ uid, cardId: spirit.id, cores: Array(cores).fill(1), summonedTurn: 0, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, kourinStack: [spirit.id] });
const toMain = (g) => { while (g.currentStep !== 'main') g.nextStep(); };

// 1. 開局魂核心在儲備（3+1），getState 暴露位置
{
  const g = new Game([starters[0], starters[1]], db); g.start();
  assert.equal(g._p(0).reserve, 4);
  assert.equal(g._p(0).soulCoreLocation, 'reserve');
  const st = g.getState(0);
  assert.equal(st.players[0].soulCoreLocation, 'reserve');
  assert.equal(st.players[0].soulCoreInReserve, true);
  ok('開局魂核心在儲備、狀態可見');
}

// 2. 主要步驟自由搬：attach/detach/move；對手回合與非主要步驟擋下；金額驗證
{
  const g = new Game([starters[0], starters[1]], db); g.start(); toMain(g);
  g._p(0).field.push(inst('a', 1), inst('b', 1));
  g._p(0).reserve = 4;
  g.attachCore(0, 'a', 2);
  assert.equal(g._p(0).field[0].cores.length, 3);
  assert.equal(g._p(0).reserve, 2);
  assert.equal(g._p(0).field[0].soulCore, undefined, '一般核心優先，魂核心留在儲備');
  g.detachCore(0, 'a', 1);
  assert.equal(g._p(0).reserve, 3);
  g.moveCoreBetweenField(0, 'a', 'b', 1);
  assert.equal(g._p(0).field[1].cores.length, 2);
  assert.throws(() => g.attachCore(1, 'a', 1), /不是你的回合/);
  assert.throws(() => g.attachCore(0, 'a', -1), /不合法/);
  assert.throws(() => g.detachCore(0, 'a', 1.5), /不合法/);
  assert.throws(() => g.moveCoreBetweenField(0, 'a', 'a', 1), /同一張/);
  ok('主要步驟 attach/detach/move＋合法性驗證');
}

// 3. 降到最低 Lv 以下消滅、核心回儲備、魂核心回儲備
{
  const g = new Game([starters[0], starters[1]], db); g.start(); toMain(g);
  const a = inst('a', 1); a.soulCore = true;
  g._p(0).field.push(a);
  g._p(0).reserve = 3;
  g._setSoulCoreLocation(g._p(0), 'a');
  g.detachCore(0, 'a', 1);
  assert.equal(g._p(0).field.length, 0, '核心0消滅');
  assert.equal(g._p(0).reserve, 4);
  assert.equal(g._p(0).soulCoreLocation, 'reserve');
  ok('低於最低Lv消滅＋魂核心回儲備');
}

// 4. 魂核心交換：1顆核心精靈交換不消滅、數量不變；換回儲備
{
  const g = new Game([starters[0], starters[1]], db); g.start(); toMain(g);
  g._p(0).field.push(inst('a', 1), inst('b', 2));
  g._p(0).reserve = 4;
  g.swapSoulCore(0, 'a');
  assert.equal(g._p(0).field[0].soulCore, true);
  assert.equal(g._p(0).field[0].cores.length, 1);
  assert.equal(g._p(0).reserve, 4, '交換數量不變');
  assert.equal(g._p(0).soulCoreLocation, 'a');
  g.swapSoulCore(0, 'b');
  assert.equal(g._p(0).field[0].soulCore, false);
  assert.equal(g._p(0).field[1].soulCore, true);
  g.swapSoulCore(0, null);
  assert.equal(g._p(0).soulCoreLocation, 'reserve');
  assert.equal(g._p(0).field[1].soulCore, false);
  assert.throws(() => g.swapSoulCore(0, null), /已在儲備/);
  ok('魂核心同時交換（不消滅、數量不變）');
}

// 5. 指定魂核心 attach；一般核心不足時自動動用魂核心；detach 預設保留魂核心
{
  const g = new Game([starters[0], starters[1]], db); g.start(); toMain(g);
  g._p(0).field.push(inst('a', 2));
  g._p(0).reserve = 4;
  g.attachCore(0, 'a', 1, { soul: true });
  assert.equal(g._p(0).field[0].soulCore, true);
  g.detachCore(0, 'a', 1);
  assert.equal(g._p(0).field[0].soulCore, true, '先移一般核心，魂核心留卡上');
  g.detachCore(0, 'a', 1, { soul: true });
  assert.equal(g._p(0).field[0].soulCore, false);
  assert.equal(g._p(0).soulCoreLocation, 'reserve');
  // 儲備只剩魂核心時 attach 動用它
  g._p(0).reserve = 1;
  g.attachCore(0, 'a', 1);
  assert.equal(g._p(0).field[0].soulCore, true);
  ok('指定/自動動用魂核心、detach 保留魂核心');
}

// 6. 支付費用動用魂核心→付掉區；回復步驟回儲備
{
  const g = new Game([starters[0], starters[1]], db); g.start(); toMain(g);
  g._p(0).reserve = 4;
  g._payCost(0, 3);
  assert.equal(g._p(0).soulCoreLocation, 'reserve', '一般核心夠付不動魂核心');
  g._payCost(0, 1);
  assert.equal(g._p(0).soulCoreLocation, 'trash');
  assert.equal(g._p(0).coreTrash, 4);
  // 推進到自己下回合 refresh（main→attack? 先攻首回合流程以 nextStep 走到 refresh）
  let guard = 0;
  while (!(g.currentStep === 'refresh' && g.activePlayerIndex === 0) && guard++ < 40) g.nextStep();
  assert.equal(g._p(0).soulCoreLocation, 'reserve', '回復步驟魂核心回儲備');
  ok('魂核心支付進付掉區、回復回儲備');
}

// 7. UI 純邏輯：canMoveCore 只在自己主要步驟；預覽 Lv/BP/消滅；魂核心標籤
{
  const base = { viewer: 0, activePlayerIndex: 0, pendingAttack: null, pendingEffectChoice: null, winner: null };
  assert.equal(boardViewFlags({ ...base, step: 'main' }).canMoveCore, true);
  assert.equal(boardViewFlags({ ...base, step: 'main2' }).canMoveCore, true);
  assert.equal(boardViewFlags({ ...base, step: 'attack' }).canMoveCore, false);
  assert.equal(boardViewFlags({ ...base, step: 'main', activePlayerIndex: 1 }).canMoveCore, false);
  const pv = coreMovePreview(spirit, 1, -1);
  assert.equal(pv.willVanish, true);
  const pv2 = coreMovePreview(spirit, spirit.bpLevels[1].cores - 1, 1);
  assert.equal(pv2.level, spirit.bpLevels[1].lv);
  assert.equal(soulCoreStatusLabel('reserve'), '魂核心在儲備區');
  assert.match(soulCoreStatusLabel('uid1', '測試精靈'), /測試精靈/);
  ok('canMoveCore/預覽/魂核心標籤');
}

// 8. UI/伺服器接線（原始碼檢查）＋版本
{
  const playUI = readFileSync(join(__dirname, '../../client/js/playUI.js'), 'utf-8');
  for (const needle of ['core-plus-btn', 'core-minus-btn', 'core-move-btn', 'soul-swap-btn', 'fc-soul-core', 'bf-soul-chip', "net.action('swap-soul-core'", "net.action('detach-core'", "net.action('move-core'"]) {
    assert.ok(playUI.includes(needle), `playUI 含 ${needle}`);
  }
  const server = readFileSync(join(__dirname, '../src/index.js'), 'utf-8');
  assert.ok(server.includes("'swap-soul-core'"), '伺服器 swap-soul-core 動作');
  assert.equal(APP_VERSION, 'v115-improvements113');
  const sw = readFileSync(join(__dirname, '../../client/sw.js'), 'utf-8');
  assert.ok(/bs-shell-v115/.test(sw), 'SW v29');
  ok('UI/伺服器接線＋版本 v29');
}

console.log(`\ntest-improvements27: ${passed} 項通過`);
