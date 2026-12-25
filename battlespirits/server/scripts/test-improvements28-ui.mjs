// 批次28：規則完整性總檢（八步驟入口稽核、時機守衛、盤面資訊、教學補核心/魂核心）。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import { TURN_STEPS } from '../../shared/engine/rules.js';
import { STEP_ACTION_AUDIT, BOARD_INFO_AUDIT, actionsForStep, auditSummary } from '../../client/js/rulesAudit.js';
import { GUIDED_STEPS, createGuidedTutorial } from '../../client/js/guidedTutorial.js';
import { boardViewFlags, shouldAutoAdvance } from '../../client/js/boardUx.js';
import { APP_VERSION } from '../../client/js/pwa.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const db = createCardDatabase({ cardsData: load('cards.json'), setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData: load('symbols.json') });
const starters = load('starters.json').starters;
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };
const toMain = (g) => { while (g.currentStep !== 'main') g.nextStep(); };

// 1. 八步驟稽核表：順序與引擎一致、每動作都有 UI 入口與引擎對應
{
  assert.deepEqual(STEP_ACTION_AUDIT.map((s) => s.step), TURN_STEPS, '步驟順序=引擎 TURN_STEPS');
  const sum = auditSummary();
  assert.equal(sum.steps, 8);
  assert.ok(sum.totalActions >= 30, `動作總數 ${sum.totalActions}`);
  assert.equal(sum.missingUi, 0, '每個動作都有 UI 入口');
  for (const name of ['召喚精靈／配置據點／使用魔法', 'Brave 分離（可選哪張）', '核心自由移動（升降 Lv）', '魂核心交換', '宣告攻擊', '攔截／不攔截（防守方）', '投降']) {
    assert.ok(STEP_ACTION_AUDIT.some((s) => s.actions.some((a) => a.name === name)), `稽核含 ${name}`);
  }
  assert.ok(actionsForStep('main').length >= 10);
  assert.ok(BOARD_INFO_AUDIT.length >= 10);
  for (const info of ['生命', '儲備核心', '付掉核心（棄核區）', '魂核心位置', '手牌數', '牌庫數', '棄牌區張數與內容']) {
    assert.ok(BOARD_INFO_AUDIT.some((b) => b.info === info), `盤面資訊含 ${info}`);
  }
  ok('八步驟×UI入口稽核表＋盤面資訊清單');
}

// 2. Flash 嚴格守衛：無攻擊/攔截階段不能打 Flash 魔法或煌臨
{
  const flashMagic = db.allCards().find((c) => c.type === 'magic' && /フラッシュ/.test(c.text || ''));
  const g = new Game([starters[0], starters[1]], db, { humanPlayers: [0, 1] }); g.start();
  g.stepIndex = TURN_STEPS.indexOf('attack');
  g._p(0).reserve = 30; g._p(0).hand.unshift(flashMagic.id);
  assert.throws(() => g.playCard(0, 0), /Flash 時機/, '無攻擊進行中不能打 Flash 魔法');
  // 攔截決定階段（block）也不能打
  const spirit = db.allCards().find((c) => c.type === 'spirit' && (c.bp || 0) >= 4000 && !/アタックできない/.test(c.text || ''));
  g._p(0).field.push({ uid: 'atk', cardId: spirit.id, cores: [1, 1, 1], exhausted: false, kourinStack: [spirit.id] });
  g.declareAttack(0, 'atk');
  assert.equal(g.pendingAttack.flashPhase, 'preBlock');
  g.passFlash(1); g.passFlash(0);
  assert.equal(g.pendingAttack.flashPhase, 'block');
  g._p(1).reserve = 30; g._p(1).hand.unshift(flashMagic.id);
  assert.throws(() => g.playCard(1, 0), /Flash|手牌/, '攔截階段不能打 Flash');
  ok('Flash 嚴格守衛（無攻擊/攔截階段擋下）');
}

// 3. 爆發窗口守衛：條件未達成不能發動；窗口內可發動/放棄；skipBurst
{
  const burstCard = db.allCards().find((c) => c.burst || /バースト[:：]/.test(c.text || ''));
  const g = new Game([starters[0], starters[1]], db); g.start(); toMain(g);
  g._p(0).burstZone.push({ uid: 'b1', cardId: burstCard.id });
  assert.throws(() => g.activateBurst(0, 'b1'), /條件尚未達成/, '無窗口不能任意發動爆發');
  assert.throws(() => g.skipBurst(0), /沒有可放棄/);
  g.pendingBurstHint = { ownerIdx: 0, uids: ['b1'] };
  assert.throws(() => g.activateBurst(1, 'b1'), /條件尚未達成|找不到/, '非擁有者不能發動');
  g.skipBurst(0);
  assert.equal(g.pendingBurstHint, null);
  assert.equal(g._p(0).burstZone.length, 1, '放棄後卡留爆發區');
  g.pendingBurstHint = { ownerIdx: 0, uids: ['b1'] };
  g.activateBurst(0, 'b1');
  assert.equal(g._p(0).burstZone.length, 0, '窗口內可發動');
  ok('爆發窗口守衛＋skipBurst');
}

// 4. 顯現限自己主要步驟；getState 暴露 burstSetThisTurn
{
  const manifest = db.allCards().find((c) => /顕現：「([^」]+)」/.test(c.text || ''));
  const g = new Game([starters[0], starters[1]], db); g.start();
  g._p(0).hand.unshift(manifest.id); g._p(0).reserve = 30;
  assert.throws(() => g.manifestSummon(0, 0), /主要步驟/, '開始步驟不能顯現');
  const st = g.getState(0);
  assert.equal(typeof st.burstSetThisTurn, 'number');
  assert.equal(typeof st.players[0].handCount, 'number');
  assert.ok(Array.isArray(st.players[1].cardTrash), '對手棄牌區內容可見（公開資訊）');
  ok('顯現步驟守衛＋狀態欄位完整');
}

// 5. 爆發窗口擋推進/自動步驟（任一方）
{
  const base = { viewer: 0, activePlayerIndex: 0, step: 'main', pendingAttack: null, pendingEffectChoice: null, winner: null };
  assert.equal(boardViewFlags(base).canAdvance, true);
  assert.equal(boardViewFlags({ ...base, pendingBurstHint: { ownerIdx: 1, uids: ['x'] } }).canAdvance, false, '對手爆發窗口未處理不能推進');
  assert.equal(boardViewFlags({ ...base, pendingBurstHint: { ownerIdx: 0, uids: ['x'] } }).isMyTurnMain, false);
  assert.equal(shouldAutoAdvance({ step: 'core', isMyTurn: true, pendingBurst: { ownerIdx: 1 } }), false);
  assert.equal(shouldAutoAdvance({ step: 'core', isMyTurn: true }), true);
  ok('爆發窗口擋推進與自動步驟');
}

// 6. 引導教學補核心移動＋魂核心實作步（11 步、事件推進）
{
  const ids = GUIDED_STEPS.map((s) => s.id);
  assert.ok(ids.includes('core-move') && ids.includes('soul-core'), '含核心移動與魂核心步');
  assert.ok(ids.indexOf('core-move') > ids.indexOf('attach-core'));
  assert.ok(ids.indexOf('soul-core') > ids.indexOf('core-move'));
  const t = createGuidedTutorial({ storage: null });
  // 依序推進到 core-move
  t.advance('select-hand'); t.advance('summon'); t.advance('attach-core');
  assert.equal(t.current().id, 'core-move');
  t.advance('core-move');
  assert.equal(t.current().id, 'soul-core');
  t.advance('soul-swap');
  assert.equal(t.current().id, 'next-step');
  ok('引導教學核心移動/魂核心實作步');
}

// 7. UI/伺服器接線（原始碼檢查）＋版本
{
  const playUI = readFileSync(join(__dirname, '../../client/js/playUI.js'), 'utf-8');
  for (const needle of ['data-trash-owner', 'openTrashViewer', 'rules-quick-btn', 'openRulesQuickRef',
    "net.action('skip-burst')", "net.action('play-from-zone'", 'onPlayFromZone',
    'data-brave-card-id', 'soul-mirage-zone--opp', 'c.animated',
    "guidedUi.notify('core-move')", "guidedUi.notify('soul-swap')"]) {
    assert.ok(playUI.includes(needle), `playUI 含 ${needle}`);
  }
  assert.ok(!playUI.includes('cb.isMyCoreStep'), '核心步驟殘留入口已移除');
  const server = readFileSync(join(__dirname, '../src/index.js'), 'utf-8');
  for (const needle of ["'skip-burst'", "'play-from-zone'", 'flashWindow', 'pendingBurstHint']) {
    assert.ok(server.includes(needle), `server 含 ${needle}`);
  }
  assert.equal(APP_VERSION, 'v102-improvements100');
  const sw = readFileSync(join(__dirname, '../../client/sw.js'), 'utf-8');
  assert.ok(/bs-shell-v102/.test(sw) && sw.includes('rulesAudit.js'), 'SW v30＋預快取 rulesAudit');
  ok('UI/伺服器接線＋版本 v30');
}

console.log(`\ntest-improvements28: ${passed} 項通過`);
