// 批次52：完整一局自動走查擴充、新手教學與快速入口一致性、
// 線上配對等待體驗、牌組編輯同名上限即時提示。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import { queueWaitState, homeQuickLabel, deckCopyLimitState, auditRenderableState, fieldBadgeText, CLASH_LABEL } from '../../client/js/batch52Ux.js';
import { logLine, groupLogByTurn, opponentSummary } from '../../client/js/battlefield.js';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import { aiRunMainStep, aiRunAttackStep, aiRunCoreStep } from '../../shared/engine/ai.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
const load = (f) => JSON.parse(readFileSync(join(__dirname, '../../shared/data', f), 'utf-8'));
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v108-improvements106');
assert.match(read('client/sw.js'), /bs-shell-v108/);
assert.ok(read('client/sw.js').includes("'./js/batch52Ux.js'"), 'SW 預快取 batch52Ux');
ok('版本號 v108-improvements106＋SW v54');

// 1 配對等待狀態
{
  assert.equal(queueWaitState(0, { formatLabel: '標準賽', tier: '銅', rating: 100, position: 1 }).longWait, false);
  assert.ok(queueWaitState(16).text.includes('放寬中'));
  assert.ok(queueWaitState(31).text.includes('不限段位'));
  const long = queueWaitState(75, { formatLabel: '標準賽', position: 2 });
  assert.equal(long.longWait, true);
  assert.ok(long.text.includes('已等 75 秒') && long.text.includes('佇列第 2 位'));
  assert.equal(queueWaitState('x').seconds, 0);
  const ui = read('client/js/playUI.js');
  for (const needle of ['queueWaitState', 'aria-live="polite"', 'queue-to-ai', "net.on('queue_left',",
    '配對連線中斷，已離開佇列', 'queueBtn.disabled = true']) {
    assert.ok(ui.includes(needle), `配對等待接線 ${needle}`);
  }
  assert.ok(read('client/css/style.css').includes('.queue-waiting button { min-height: 44px; }'));
  ok('配對等待（秒數/放寬/長等待改打AI/取消與斷線清面板）');
}

// 2 新手教學與快速入口一致性
{
  assert.equal(homeQuickLabel('quick-tutorial-btn', 'failed'), '🎮 第一次玩：教學對局（載入失敗，請再點一次）');
  assert.equal(homeQuickLabel('quick-pve-btn', 'failed'), '⚔️ 快速對電腦（載入失敗，請再點一次）');
  assert.ok(homeQuickLabel('quick-tutorial-btn', 'in-match').includes('對局進行中'));
  assert.equal(homeQuickLabel('quick-pve-btn'), '⚔️ 快速對電腦');
  const app = read('client/js/app.js');
  assert.ok(app.includes('homeQuickLabel(buttonId'), '首頁入口用一致文案函式');
  assert.ok(!app.includes("btn.textContent = '⚔️ 快速對電腦（載入失敗"), '教學鈕不再誤寫快速對電腦');
  const html = read('client/index.html');
  assert.ok(html.includes('home-quick-tutorial-btn') && html.includes('第一次玩：教學對局'));
  const ui = read('client/js/playUI.js');
  assert.ok(ui.includes('id="quick-tutorial-btn"') && ui.includes('id="quick-pve-btn"'), '對戰頁同名入口');
  ok('新手教學與快速入口文案一致＋對局中明示＋成功還原按鈕');
}

// 3 牌組編輯同名上限即時提示
{
  assert.deepEqual(deckCopyLimitState({ sameNameQty: 2, maxCopies: 3 }),
    { canAdd: true, atLimit: false, text: '同名 2/3 張' });
  assert.equal(deckCopyLimitState({ sameNameQty: 3, maxCopies: 3 }).canAdd, false);
  assert.equal(deckCopyLimitState({ sameNameQty: 1, maxCopies: 1 }).atLimit, true);
  assert.equal(deckCopyLimitState({ sameNameQty: 9, maxCopies: Infinity }).canAdd, true);
  const ui = read('client/js/deckUI.js');
  for (const needle of ['deckCopyLimitState', 'plus.disabled = !limitState.canAdd', 'dc-limit',
    'aria-live="polite"', '增加一張', '減少一張']) {
    assert.ok(ui.includes(needle), `牌組編輯接線 ${needle}`);
  }
  ok('牌組編輯同名上限即時停用＋合法性 aria-live');
}

// 4 log 型別全中文化：引擎所有 log type 都有中文標籤
{
  const engine = read('shared/engine/game.js');
  const types = [...new Set([...engine.matchAll(/type: '([a-z-]+)'/g)].map((m) => m[1]))];
  assert.ok(types.length > 50, `引擎 log 型別 ${types.length} 種`);
  for (const t of types) {
    const line = logLine({ type: t, player: 0 }, () => { throw new Error('x'); });
    assert.ok(line && !/^[a-z][a-z-]*$/.test(line.replace(/^P1 /, '')), `log 型別未中文化: ${t} -> ${line}`);
    assert.ok(!line.includes('[object'), line);
  }
  ok(`引擎 ${types.length} 種 log 型別全中文化且渲染不崩`);
}

// 5 完整一局自動走查：每一步 state 都渲染稽核（核心/合體/煌臨/Flash/爆發路徑 log）
{
  const db = createCardDatabase({
    cardsData: { cards: [...load('cards.json').cards, ...load('cards-supplement.json').cards] },
    setsData: load('sets.json'), banlistData: load('banlist.json'),
    symbolsData: load('symbols.json'),
    costSymbolsOverridesData: load('cost-symbols-overrides.json'),
  });
  const nameOf = (id) => db.getCard(id)?.nameZh || db.getCard(id)?.name;
  const helpers = { logLine, groupLogByTurn, opponentSummary, nameOf };
  // 合成全操作路徑 log（含 uid target/未知卡/怪欄位）先稽核
  const synthetic = {
    players: [{ life: 5, handCount: 4, reserve: 3, deckCount: 36, cardTrash: [], burstZoneCount: 1 }],
    logWindow: [
      { type: 'attach-core', player: 0, target: 'u16', amount: 1 },
      { type: 'move-core', player: 0, source: 'u16', target: 'u17', amount: 1 },
      { type: 'swap-soul-core', player: 0, target: 'u17' },
      { type: 'brave-combine', player: 0, cardId: 'NOPE-1', target: 'u16' },
      { type: 'brave-separate', player: 1, target: 'u20' },
      { type: 'kourin', player: 0, cardId: 'NOPE-2', target: 'u16' },
      { type: 'flash-used', player: 1 }, { type: 'flash-pass', player: 0 },
      { type: 'set-burst', player: 0 }, { type: 'activate-burst', player: 0 },
      { type: 'burst-skipped', player: 1 },
    ],
  };
  assert.deepEqual(auditRenderableState(synthetic, helpers), []);
  assert.ok(auditRenderableState({ logWindow: [{ type: 'unknown-xyz' }], players: [] }, helpers).length > 0,
    '稽核能抓未中文化 log（反例）');
  // 真局走查：AI 對打完整一局，每步稽核渲染
  const starters = load('starters.json').starters.filter((x) => x.group === 'standard');
  let finished = 0; let audited = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const g = new Game([starters[seed % starters.length], starters[(seed + 3) % starters.length]], db, { seed });
    g.start();
    let safety = 0;
    while (g.winner === null && safety++ < 3000) {
      const step = g.currentStep; const active = g.activePlayerIndex;
      if (step === 'core') aiRunCoreStep(g, active);
      else if (step === 'main' || step === 'main2') aiRunMainStep(g, active, 'normal');
      else if (step === 'attack') aiRunAttackStep(g, active, 'normal');
      const problems = auditRenderableState(g.getState(0), helpers);
      assert.deepEqual(problems, [], `seed${seed} step${step}: ${problems.join(';')}`);
      audited++;
      if (g.winner !== null) break;
      g.nextStep();
    }
    if (g.winner !== null) finished++;
  }
  assert.equal(finished, 6, '6 局全打完');
  ok(`完整一局走查 6 局、${audited} 個狀態渲染稽核全過`);
}

// 6 線上 v52 實測摩擦
{
  assert.equal(fieldBadgeText({ type: 'nexus' }, { bp: 0, cores: [1] }).main, '🏛️ 據點');
  assert.equal(fieldBadgeText({ type: 'spirit', bpLevels: [{ lv: 1, cores: 1 }, { lv: 2, cores: 3 }] }, { bp: 5000, cores: [1, 1] }).main, 'Lv1 5000');
  assert.ok(CLASH_LABEL.includes('沒有則照常扣生命'));
  const ui = read('client/js/playUI.js'); const css = read('client/css/style.css');
  for (const needle of ['fieldBadgeText(card, c)', 'bf-menu-version', 'btn--pressed', 'hand-card--pressed']) {
    assert.ok(ui.includes(needle), `實測摩擦接線 ${needle}`);
  }
  for (const needle of ['bottom:-62px', 'fc-core-controls--collapsed{z-index:30', 'touch-action:manipulation',
    '.pay-source-name{flex:1 1 auto', 'overflow-wrap:anywhere']) {
    assert.ok(css.includes(needle), `實測摩擦 CSS ${needle}`);
  }
  assert.ok(read('client/js/cardView.js').includes('沒有則照常扣生命'), 'CLASH 文案不誤解');
  ok('v52 實測摩擦（核心列/首次點擊/彈窗/據點/CLASH/版本號）');
}

console.log(`\n${n} groups passed`);
