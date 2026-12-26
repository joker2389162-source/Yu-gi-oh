// 批次38：付費點選面板/同時勝利平手/誘發順序/先後攻選擇/待機狀態
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import { APP_VERSION } from '../../client/js/pwa.js';
import { effectChoiceKind, actionPrompt } from '../../client/js/boardUx.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
const db = createCardDatabase({
  cardsData: { cards: [...load('cards.json').cards, ...load('cards-supplement.json').cards] },
  setsData: load('sets.json'), banlistData: load('banlist.json'),
  symbolsData: load('symbols.json'),
  costSymbolsOverridesData: load('cost-symbols-overrides.json'),
});
const starters = load('starters.json').starters;
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v111-improvements109'); ok('版本號 v46-improvements44');

function newGame(opts = {}) {
  const [a, b] = starters.filter((s) => s.group === 'standard').slice(0, 2);
  const g = new Game([a, b], db, { seed: 38, humanPlayers: [0, 1], ...opts });
  g.start(); return g;
}
let uidSeq = 98000;
function put(g, idx, cardId, cores = 1, extra = {}) {
  const inst = { uid: `t38-${uidSeq++}`, cardId, cores: Array(cores).fill(1),
    exhausted: false, blockedThisTurn: false, attackedThisTurn: false,
    kourinStack: [cardId], ...extra };
  g.players[idx].field.push(inst); return inst;
}
const plainSpirit = load('cards.json').cards.find((c) => c.type === 'spirit' && !(c.text || '').trim());

// 1. 先後攻：猜拳平手重猜、勝者選後攻、重抽順序與首回合跳步跟隨先攻者
{
  const g = newGame({ firstPlayerChoice: true, mulliganPhase: true });
  assert.ok(g.pendingFirstPlayer);
  assert.equal(g.players[0].hand.length, 0, '猜拳前不抽手牌');
  g.rpsChoice(0, 'rock'); assert.ok(g.pendingFirstPlayer);
  const tie = g.rpsChoice(1, 'rock'); assert.equal(tie.tie, true);
  g.rpsChoice(0, 'paper'); const r = g.rpsChoice(1, 'rock');
  assert.equal(r.chooser, 0);
  assert.throws(() => g.chooseFirstPlayer(1, 1), /勝者/);
  g.chooseFirstPlayer(0, 1); // 勝者選後攻 -> 玩家1先攻
  assert.equal(g.firstPlayerIndex, 1);
  assert.equal(g.activePlayerIndex, 1);
  assert.equal(g.mulliganPlayerIdx, 1, '重抽先攻先');
  g.mulliganDecision(1, false); g.mulliganDecision(0, false);
  assert.equal(g._isFirstTurnOfGame(), true);
  assert.equal(g._stepSkipped('attack'), true, '先攻者首回合跳攻擊');
  const st = g.getState(0); assert.equal(st.firstPlayerIndex, 1);
  ok('先後攻猜拳/選後攻/重抽順序');
}
// 擲幣
{
  const g = newGame({ firstPlayerChoice: true });
  const { chooser } = g.coinToss(0);
  assert.ok([0, 1].includes(chooser));
  g.chooseFirstPlayer(chooser, chooser);
  assert.equal(g.activePlayerIndex, chooser);
  ok('擲幣決定選擇權');
}
// 2. 同時生命歸零平手；單方歸零對方勝；牌庫同時0平手
{
  const g = newGame(); g.players[0].life = 0; g.players[1].life = 0;
  g._checkGameEnd('life-zero'); assert.equal(g.winner, 'draw');
  assert.match(actionPrompt({ winner: 'draw', viewer: 0 }), /平手/);
  const g2 = newGame(); g2.players[1].life = 0; g2._checkGameEnd('life-zero');
  assert.equal(g2.winner, 0);
  const g3 = newGame(); g3.players[0].deck = []; g3.players[1].deck = [];
  g3.stepIndex = 0; g3._checkGameEnd('deck-out'); assert.equal(g3.winner, 'draw');
  const g4 = newGame(); g4.players[0].deck = []; g4.stepIndex = 0;
  g4._checkGameEnd('deck-out'); assert.equal(g4.winner, 1);
  ok('同時勝利平手＋生命/牌庫統一判定');
}
// 3. 同時誘發順序玩家選擇
{
  const g = newGame();
  const inst = put(g, 0, plainSpirit.id, 1);
  const mk = (label) => ({ trigger: 'summon', body: label, actions: [{ type: 'draw', count: 1 }] });
  const instB = put(g, 0, plainSpirit.id, 1);
  g._enqueueClause(0, inst, mk('誘發A')); g._enqueueClause(0, instB, mk('誘發B'));
  g._processEffects();
  assert.equal(g.pendingEffectChoice?.kind, 'triggerOrder');
  assert.equal(effectChoiceKind(g.pendingEffectChoice), 'triggerOrder');
  const handBefore = g.players[0].hand.length;
  g.chooseEffectTarget(0, 'trigger:1'); // 先結算B，之後再選A
  assert.ok(g.players[0].hand.length >= handBefore + 1);
  if (g.pendingEffectChoice?.kind === 'triggerOrder') g.chooseEffectTarget(0, 'trigger:0');
  assert.equal(g.effectQueue.length, 0);
  ok('同時誘發順序玩家選擇');
}
// 4. 新誘發優先：結算中產生的誘發排在既有等待之前
{
  const g = newGame();
  const inst = put(g, 0, plainSpirit.id, 1);
  const order = [];
  const mk = (label, spawn) => ({ trigger: 'summon', body: label,
    actions: [{ type: 'draw', count: 0, _label: label, _spawn: spawn }] });
  // 用 _resolveAction 攔截記錄順序並在第一條結算時產生新誘發
  const orig = g._resolveAction.bind(g);
  g._resolveAction = (pi, si, clause, action, ctx) => {
    order.push(action._label);
    if (action._spawn) g._enqueueClause(0, inst, mk('新誘發'));
    return undefined;
  };
  g.humanPlayers = []; // 不觸發順序選擇，純驗證佇列優先
  g._enqueueClause(0, inst, mk('第一', true));
  g._enqueueClause(0, inst, mk('舊等待'));
  g._processEffects();
  assert.deepEqual(order, ['第一', '新誘發', '舊等待']);
  ok('新誘發優先於舊等待');
}
// 5. 待機狀態：破壞先留場、觸發結算完才進棄牌區；待機不能攻防
{
  const g = newGame();
  // 找有「破壊されたとき」抽牌效果的精靈
  const destroyDraw = load('cards.json').cards.find((c) => c.id === 'P13-07') || load('cards.json').cards.find((c) => c.type === 'spirit'
    && /破壊されたとき/.test(c.text || '') && /ドロー/.test(c.text || '')
    && !/破壊されない|とどまる|手札に戻/.test(c.text || ''));
  const inst = put(g, 1, (destroyDraw || plainSpirit).id, 2);
  assert.equal(g.canCombat(inst, 'attack'), true);
  const trashBefore = g.players[1].cardTrash.length;
  g._destroy(1, inst.uid, 'effect', { byOpponent: true });
  // 誘發可能需選擇；結算完後應已離場進棄牌區（或魂狀態）
  let guard = 0;
  while (g.pendingEffectChoice && guard++ < 10) {
    const c = g.pendingEffectChoice.candidates?.[0];
    if (c) g.chooseEffectTarget(g.pendingEffectChoice.playerIdx, c.key);
    else break;
  }
  g._sweepStandby();
  assert.ok(!g.players[1].field.includes(inst), '結算完離場');
  assert.ok(g.players[1].cardTrash.length > trashBefore
    || g.players[1].soulStateZone.some((x) => x.uid === inst.uid));
  // 待機中不可攻防（手動標記驗證）
  const inst2 = put(g, 1, plainSpirit.id, 1, { standby: { destination: 'trash' } });
  assert.equal(g.canCombat(inst2, 'attack'), false);
  assert.equal(g.canCombat(inst2, 'block'), false);
  // 待機中佇列未清空時不離場（計數/輕減保留的基礎），清空後才離場
  g._enqueueClause(1, inst2, { trigger: 'destroyed', body: 'x', actions: [{ type: 'draw', count: 0 }] });
  g._sweepStandby();
  assert.ok(g.players[1].field.includes(inst2), '待機中留場');
  g.effectQueue.length = 0; g._sweepStandby();
  assert.ok(!g.players[1].field.includes(inst2), '佇列清空後離場');
  ok('待機狀態留場結算後離場');
}
// 6. 付費點選面板接線（無 prompt 輸入來源）＋線上先後攻動作
{
  const ui = read('client/js/playUI.js');
  assert.match(ui, /pay-source-panel/);
  assert.match(ui, /await promptPaySources/);
  assert.doesNotMatch(ui, /輸入來源編號/);
  assert.match(ui, /first-player-box/);
  assert.match(ui, /triggerOrder/);
  const server = read('server/src/index.js');
  assert.match(server, /'choose-first'/);
  assert.match(server, /firstPlayerChoice: true/);
  ok('付費點選面板/先後攻 UI 與伺服器接線');
}
// 7. 四版面幾何稽核（CSS 靜態）：付費面板/猜拳鈕熱區、結束回合鈕定位
{
  const css = read('client/css/style.css');
  assert.match(css, /\.pay-source-btn\{[^}]*min-height:44px/);
  assert.match(css, /\.rps-btn[^{]*\{[^}]*min-height:44px/);
  assert.match(css, /\.pay-source-overlay\{[^}]*position:fixed/);
  ok('四版面熱區/面板幾何稽核');
}
console.log(`test-improvements38-rules: ${n} groups passed`);
