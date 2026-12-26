// 批次39：效果優先順位/爆發宣言時機/F契約煌臨/契約魂可選UI/創界神核心回虛空
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import { APP_VERSION } from '../../client/js/pwa.js';
import { PRIORITY, classifyPriority, resolvePriority } from '../../shared/engine/priority.js';
import { parseKourinCondition, conditionMatches } from '../../shared/engine/effects.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
const allCards = [...load('cards.json').cards, ...load('cards-supplement.json').cards];
const db = createCardDatabase({
  cardsData: { cards: allCards }, setsData: load('sets.json'),
  banlistData: load('banlist.json'), symbolsData: load('symbols.json'),
  costSymbolsOverridesData: load('cost-symbols-overrides.json'),
});
const starters = load('starters.json').starters;
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v112-improvements110'); ok('版本號 v46-improvements44');

function newGame(opts = {}) {
  const [a, b] = starters.filter((s) => s.group === 'standard').slice(0, 2);
  const g = new Game([a, b], db, { seed: 39, humanPlayers: [0, 1], ...opts });
  g.start(); return g;
}
let uidSeq = 99000;
function put(g, idx, cardId, cores = 1, extra = {}) {
  const inst = { uid: `t39-${uidSeq++}`, cardId, cores: Array(cores).fill(1),
    exhausted: false, blockedThisTurn: false, attackedThisTurn: false,
    kourinStack: [cardId], ...extra };
  g.players[idx].field.push(inst); return inst;
}
const plainSpirit = allCards.find((c) => c.type === 'spirit' && !(c.text || '').trim());
const plainNexus = allCards.find((c) => c.type === 'nexus');

// 1. 優先順位建模：できない＞しなければならない＞通常
{
  assert.equal(classifyPriority({ body: 'アタックできない', actions: [] }), PRIORITY.CANNOT);
  assert.equal(classifyPriority({ body: 'アタックしなければならない', actions: [] }), PRIORITY.MUST);
  assert.equal(classifyPriority({ body: '1枚ドローする', actions: [] }), PRIORITY.NORMAL);
  const v = resolvePriority([PRIORITY.MUST, PRIORITY.CANNOT]);
  assert.equal(v.allowed, false); assert.equal(v.compelled, false, '禁止壓過義務');
  const g = newGame();
  const inst = put(g, 0, plainSpirit.id, 1, { forcedAttackTurn: g.turnCounter, combatLockTurn: g.turnCounter, combatLockAttack: true });
  const verdict = g.priorityVerdict(0, 'attack', inst);
  assert.equal(verdict.cannot, true); assert.equal(verdict.compelled, false);
  ok('優先順位 できない＞しなければならない');
}

// 2. 爆發宣言時機：窗口綁回合/步驟，後續動作即過期
{
  const g = newGame();
  const burstCard = allCards.find((c) => /バースト/.test(c.text || ''));
  g.players[0].burstZone.push({ uid: 'b39', cardId: burstCard.id });
  g.pendingBurstHint = g._stampBurst({ ownerIdx: 0, uids: ['b39'] });
  assert.equal(g._burstHintFresh(), true);
  g.stepIndex = (g.stepIndex + 1) % 8; // 步驟已推進 -> 窗口過期
  assert.equal(g._burstHintFresh(), false);
  assert.throws(() => g.activateBurst(0, 'b39'), /宣言時機已過/);
  assert.equal(g.pendingBurstHint, null, '過期窗口被清除');
  // 後續主要動作使窗口失效
  g.pendingBurstHint = g._stampBurst({ ownerIdx: 0, uids: ['b39'] });
  g._expireBurstHint('playCard');
  assert.equal(g.pendingBurstHint, null);
  assert.ok(g.log.some((l) => l.type === 'burst-window-expired'));
  ok('爆發窗口過期收緊');
}

// 3. F契約煌臨區分：可疊界放/魂狀態，一般契約/一般煌臨不可疊界放
{
  const flag = parseKourinCondition('《F契約煌臨：赫契約》');
  assert.equal(flag[0].flag, true); assert.equal(flag[0].contract, true);
  assert.equal(conditionMatches(flag[0], { ...plainNexus, contractCard: true }), true, 'F可疊界放');
  const normal = parseKourinCondition('《契約煌臨：刃契約》');
  assert.equal(conditionMatches(normal[0], { ...plainNexus, contractCard: true }), false, '一般契約不可疊界放');
  const flagCard = allCards.find((c) => /《F契約煌臨/.test(c.text || ''));
  assert.ok(flagCard, '卡池有F契約煌臨卡');
  const g = newGame();
  g.activePlayerIndex = 0; g.stepIndex = 4; // main
  const nexus = put(g, 0, plainNexus.id, 1);
  g.players[0].hand = [flagCard.id];
  g.players[0].reserve = 5;
  const res = g.kourinPlace(0, 0, nexus.uid);
  assert.equal(res.kourinKind, 'flag');
  // 魂狀態界放作煌臨元
  const g2 = newGame();
  g2.activePlayerIndex = 0; g2.stepIndex = 4;
  g2.players[0].soulStateZone.push({ uid: 'soul39', cardId: plainNexus.id, cores: [], kourinStack: [plainNexus.id] });
  g2.players[0].hand = [flagCard.id]; g2.players[0].reserve = 5;
  const res2 = g2.kourinPlace(0, 0, 'soul39');
  assert.equal(res2.kourinKind, 'flag');
  assert.equal(g2.players[0].soulStateZone.length, 0);
  ok('F契約煌臨疊界放/魂狀態');
}

// 4. 契約魂可選：人類先選擇，decline 進棄牌區、accept 保留魂狀態
{
  const contract = allCards.find((c) => c.contractCard && c.type === 'spirit');
  assert.ok(contract);
  const g = newGame();
  const inst = put(g, 0, contract.id, 2);
  g._destroy(0, inst.uid, 'battle', { byOpponent: true });
  assert.ok(g.pendingSoulChoice, '人類玩家出現魂狀態選擇');
  assert.equal(g.players[0].soulStateZone.length, 0, '選擇前不自動保留');
  assert.throws(() => g.resolveSoulChoice(1, true), /沒有等待/);
  g.resolveSoulChoice(0, false);
  assert.equal(g.players[0].soulStateZone.length, 0);
  assert.ok(g.players[0].cardTrash.includes(contract.id), 'decline 進棄牌區');
  const g2 = newGame();
  const inst2 = put(g2, 0, contract.id, 2);
  const reserveBefore = g2.players[0].reserve;
  g2._destroy(0, inst2.uid, 'battle', { byOpponent: true });
  g2.resolveSoulChoice(0, true);
  assert.equal(g2.players[0].soulStateZone.length, 1, 'accept 保留魂狀態');
  assert.equal(g2.players[0].reserve, reserveBefore + 2, '精靈核心回儲備');
  ok('契約魂狀態可選UI（引擎）');
}

// 5. 創界神界放魂狀態核心回虛空（不回儲備）
{
  const gw = allCards.find((c) => c.contractCard && c.type === 'nexus' && /創界神/.test(c.text || ''));
  assert.ok(gw, '卡池有創界神契約界放');
  const g = newGame({ humanPlayers: [] }); // AI 自動保留
  const inst = put(g, 0, gw.id, 3);
  const reserveBefore = g.players[0].reserve;
  const trashBefore = g.players[0].coreTrash;
  g._destroy(0, inst.uid, 'battle', { byOpponent: true });
  g._sweepStandby();
  assert.equal(g.players[0].soulStateZone.length, 1);
  assert.equal(g.players[0].reserve, reserveBefore, '創界神核心不回儲備');
  assert.equal(g.players[0].coreTrash, trashBefore + 3, '核心回虛空');
  ok('創界神據點核心回虛空');
}

// 6. UI/伺服器接線
{
  const ui = read('client/js/playUI.js');
  assert.match(ui, /soul-accept-btn/); assert.match(ui, /resolve-soul-choice/);
  const srv = read('server/src/index.js');
  assert.match(srv, /resolve-soul-choice/); assert.match(srv, /pendingSoulChoice/);
  assert.match(read('client/sw.js'), /bs-shell-v112/);
  ok('魂選擇UI/伺服器接線/SW v41');
}
console.log(`test-improvements39-rules: ${n} groups passed`);
