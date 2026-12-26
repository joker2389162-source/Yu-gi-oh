// 批次70：標籤碰撞整理/log 目標方別/直式付掉摺疊/直式場地放大。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import {
  fieldBadgePlan, fieldTagPlan, coreTrashFold, hasBattleDialog, portraitFieldLayout, portraitInfoBarAudit,
} from '../../client/js/batch70Ux.js';
import { logLine } from '../../client/js/battlefield.js';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const read = (f) => readFileSync(join(root, f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v116-improvements114');
assert.match(read('client/sw.js'), /bs-shell-v116/);
assert.ok(read('client/sw.js').includes("'./js/batch70Ux.js'"), 'SW 預快取 batch70Ux');
ok('版本號 v116-improvements114＋SW v72');

// 1 徽章列互斥排序：BP 第一、疲勞入列、魂縮短、空值不佔位
{
  const plan = fieldBadgePlan({ main: 'Lv2 BP6000', cores: '◆2', exhausted: true, standby: true, soulCore: true, shinKaihou: true });
  assert.deepEqual(plan.map((b) => b.kind), ['lv', 'bp', 'cores', 'exhausted', 'standby', 'soul', 'shin']);
  assert.equal(plan.find((b) => b.kind === 'soul').text, '🔴魂');
  assert.match(plan.find((b) => b.kind === 'soul').title, /魂核心/);
  assert.deepEqual(fieldBadgePlan({ main: 'Lv1 BP3000', cores: '◆1' }).map((b) => b.kind), ['lv', 'bp', 'cores']); // 批次110 Lv/BP 拆色
  assert.deepEqual(fieldBadgePlan(null), []);
  assert.deepEqual(fieldBadgePlan('x'), []);
  const play = read('client/js/playUI.js');
  assert.ok(play.includes('fieldBadgePlan({'), 'renderField 用徽章計畫');
  assert.ok(!play.includes('tag tag--exhausted'), '疲勞不再絕對定位標籤');
  ok('徽章列 BP/核心/疲勞/待機/魂/真界放互斥排序');
}

// 2 左上標籤堆疊 slot 逐列不互蓋
{
  const tags = fieldTagPlan(
    { awakened: true, kourinStack: ['a', 'b'] },
    [{ name: '甲Brave', standby: false }, { name: '乙Brave', standby: true }, { name: '' }, null],
  );
  assert.deepEqual(tags.map((t) => [t.kind, t.slot]),
    [['awaken', 0], ['kourin', 1], ['brave', 2], ['brave-standby', 3]]);
  assert.deepEqual(fieldTagPlan(null, null), []);
  const css = read('client/css/style.css');
  assert.match(css, /\.battlefield \.fc-tags \{[^}]*flex-direction: column/);
  assert.match(css, /\.battlefield \.fc-tags \.tag \{ position: static/);
  ok('左上標籤 flex column 堆疊不碰撞');
}

// 3 log 目標方別：引擎帶 targetPlayer（同名卡消歧＋核心移動＋logLine 顯示）
{
  const dataDir = join(root, 'shared/data');
  const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
  const db = createCardDatabase({ cardsData: load('cards.json'), setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData: load('symbols.json') });
  const starters = load('starters.json').starters;
  const g = new Game([starters[0], starters[1]], db); g.start();
  const spirit = db.allCards().find((c) => c.type === 'spirit' && c.bpLevels?.length >= 2 && c.bpLevels[0].cores === 1);
  const inst = (uid) => ({ uid, cardId: spirit.id, cores: [1], summonedTurn: 0, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, kourinStack: [spirit.id] });
  // 雙方同名卡：無 hint 不誤標、hint 消歧
  g._p(0).field.push(inst('a')); g._p(1).field.push(inst('b'));
  assert.equal(g._logTargetPlayer(spirit.id), undefined);
  assert.equal(g._logTargetPlayer(spirit.id, 1), 1);
  assert.equal(g._logTargetPlayer('b'), 1);
  g._pushEffectLog({ type: 'effect', player: 0, action: 'destroy' }, { target: spirit.id }, 1);
  assert.equal(g.log.at(-1).targetPlayer, 1);
  // 核心移動 log 帶 targetPlayer=自己
  while (g.currentStep !== 'main') g.nextStep();
  g._p(0).reserve = 4;
  g.attachCore(0, 'a', 1);
  const attach = g.log.filter((l) => l.type === 'attach-core').at(-1);
  assert.equal(attach.targetPlayer, 0);
  // logLine 顯示方別
  const line = logLine({ type: 'effect', player: 0, action: 'destroy', target: spirit.id, targetPlayer: 1 },
    (id) => db.getCard(id)?.nameZh || db.getCard(id)?.name, 0);
  assert.match(line, /對手的/);
  const src = read('shared/engine/game.js');
  assert.ok((src.match(/_pushEffectLog/g) || []).length >= 5, 'effect log 入口統一補方別');
  ok('引擎 log targetPlayer 同名消歧＋顯示方別');
}

// 4 直式付掉摺疊：晶片常駐、儲備不重複；橫式維持明細
{
  const port = coreTrashFold({ coreTrash: 3 }, true);
  assert.deepEqual([port.folded, port.chipText, port.reserveSuffix], [true, '◆付3', '']);
  const land = coreTrashFold({ coreTrash: 3 }, false);
  assert.deepEqual([land.folded, land.reserveSuffix, land.trashSub], [false, '・付掉 3', '◆付掉 3']);
  assert.equal(coreTrashFold(null, true).chipText, '◆付0');
  assert.equal(coreTrashFold({ coreTrash: 'x' }, true).chipText, '◆付0');
  const play = read('client/js/playUI.js');
  assert.ok(play.includes('bf-core-trash-fold'), '棄牌區摺疊晶片接線');
  assert.match(read('client/css/style.css'), /\.battlefield--portrait \.bf-core-trash-fold \{ display: inline-flex/);
  ok('直式付掉摺疊晶片、橫式明細不變');
}

// 5 直式無對話框場地放大；有對話框維持分段；四版面幾何
{
  assert.equal(hasBattleDialog({ winner: null }), false);
  assert.equal(hasBattleDialog({ winner: null, pendingAttack: {} }), true);
  assert.equal(hasBattleDialog({ winner: 0 }), true);
  assert.equal(hasBattleDialog({ winner: null }, { sel: {} }), true);
  assert.equal(hasBattleDialog(null, null), false);
  const open = portraitFieldLayout({ isPortrait: true, hasDialog: false });
  assert.deepEqual([open.className, open.fieldTopPx, open.expanded], ['bf-no-dialog', 132, true]);
  const dlg = portraitFieldLayout({ isPortrait: true, hasDialog: true });
  assert.deepEqual([dlg.className, dlg.fieldTopPx, dlg.expanded], ['bf-has-dialog', 218, false]);
  assert.equal(portraitFieldLayout({ isPortrait: false, hasDialog: false }).className, '');
  // 幾何：390×844 直式無對話框場地高 = 844-132-150=562 > 有對話框 476
  assert.ok(844 - open.fieldTopPx - 150 > 844 - dlg.fieldTopPx - 150);
  const css = read('client/css/style.css');
  assert.match(css, /\.battlefield--portrait\.bf-no-dialog \.bf-field \{ top: 132px; \}/);
  assert.match(css, /\.battlefield--portrait\.bf-has-dialog \.bf-field \{ top: 218px; \}/);
  const play = read('client/js/playUI.js');
  assert.ok(play.includes('portraitFieldLayout({ isPortrait, hasDialog: hasBattleDialog(state,'), 'battlefield class 接線');
  ok('直式無對話框場地放大、有對話框不蓋場');
}

// 6 四版面結論（CSS 幾何稽核，非親自實測）：徽章列換行不溢出、
//    標籤堆疊限寬、付掉晶片 nowrap、場地 top 分段
{
  const css = read('client/css/style.css');
  assert.match(css, /\.battlefield \.fc-badges \{ flex-wrap: wrap/);
  assert.match(css, /\.battlefield \.fc-tags \{[^}]*max-width: calc\(100% - 4px\)/);
  // 手機直式 390：卡寬 19vw≈74px，徽章列 wrap 最多兩列不擠掉 BP（flex 0 0 auto）
  assert.match(css, /\.battlefield \.fc-badge \{ flex: 0 0 auto/);
  ok('四版面幾何稽核（非實測）');
}

// 7 直式資訊條數字不截斷（真機 v70 P0）
{
  const audit = portraitInfoBarAudit(390);
  assert.deepEqual(audit.truncated, [], `390 寬截斷格: ${audit.truncated}`);
  assert.equal(audit.cells.length, 11);
  for (const id of ['my-reserve', 'opp-reserve', 'my-deck', 'my-trash', 'my-life', 'my-hand']) {
    assert.ok(audit.cells.find((c) => c.id === id).fits, `${id} 數字完整可見`);
  }
  const css = read('client/css/style.css');
  assert.match(css, /\.battlefield--portrait \.bf-corner--tl \{ width: calc\(54% - 8px\); \}/);
  assert.match(css, /\.battlefield--portrait \.bf-trash \.trash-view-btn \{[^}]*position: absolute/);
  assert.match(css, /\.battlefield--portrait \.bf-label--short \{ display: inline; \}/);
  const play = read('client/js/playUI.js');
  assert.ok(play.includes('bf-label bf-label-en'), '批次92 英文標籤接線');
  ok('直式資訊條每格數字完整可見（390 幾何稽核）');
}

console.log(`\n批次70 測試 ${n} 組全過`);
