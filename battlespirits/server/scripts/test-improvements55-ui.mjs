// 批次55：付費明細全路徑、Flash 合併略過、首局難度引導、載入體驗。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import { actionCostLine, handCostLines, flashSkipKey, shouldSkipRestFlash, FLASH_SKIP_REST_LABEL, firstGameGuide, loadingGuide, PERF_BUDGET } from '../../client/js/batch55Ux.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v104-improvements102');
assert.match(read('client/sw.js'), /bs-shell-v104/);
assert.ok(read('client/sw.js').includes("'./js/batch55Ux.js'"), 'SW 預快取 batch55Ux');
ok('版本號 v104-improvements102＋SW v57');

// 1 付費明細全路徑
{
  const summon = actionCostLine('summon', { cost: 5, alleviation: 2, minCores: 1, reserve: 4 });
  assert.match(summon, /實付 3/); assert.match(summon, /上場放核 1/); assert.match(summon, /合計 4/); assert.match(summon, /剩 0/);
  const magic = actionCostLine('magic', { cost: 3, alleviation: 0, minCores: 0, reserve: 4 });
  assert.match(magic, /合計 3/); assert.match(magic, /剩 1/); assert.ok(!magic.includes('還差'), '實付3儲備4不誤報不足');
  const short = actionCostLine('summon', { cost: 6, alleviation: 0, minCores: 1, reserve: 4 });
  assert.match(short, /還差 3/);
  const kourin = actionCostLine('kourin', { cost: 7, reserve: 4 });
  assert.match(kourin, /不付卡片費用 7/); assert.match(kourin, /消耗 1 顆/); assert.match(kourin, /剩 3/);
  assert.match(actionCostLine('kourin', { cost: 7, reserve: 0 }), /不足/);
  const brave = actionCostLine('braveDirect', { cost: 4, alleviation: 1, minCores: 1, reserve: 5 });
  assert.match(brave, /合體召喚/); assert.match(brave, /合計 4/);
  assert.match(actionCostLine('combine'), /免費/);
  assert.match(actionCostLine('separate'), /免費/);
  // 手牌明細組裝
  assert.equal(handCostLines({ type: 'magic', cost: 3 }, { alleviation: 0, minCores: 0 }, 4).length, 1);
  assert.equal(handCostLines({ type: 'brave', cost: 4 }, { alleviation: 0, minCores: 1 }, 5).length, 2);
  const kLines = handCostLines({ type: 'spirit', cost: 7, kourin: true }, { alleviation: 0, minCores: 1 }, 5);
  assert.equal(kLines.length, 2); assert.match(kLines[1], /煌臨/);
  assert.deepEqual(handCostLines(null, null, 0), []);
  const ui = read('client/js/playUI.js');
  assert.ok(ui.includes('handCostLines(card, playCostParts(card, me), me.reserve)'), '手牌明細接線');
  assert.ok(read('client/css/style.css').includes('.hand-cost-lines'), '明細 CSS');
  ok('付費明細全路徑（召喚/魔法/煌臨/合體召喚/合體/分離）');
}

// 2 Flash 合併略過
{
  const key = flashSkipKey({ turnNumber: 5, attackerUid: 'u9' });
  assert.equal(key, '5:u9');
  assert.ok(shouldSkipRestFlash({ skipKey: key, turnNumber: 5, attackerUid: 'u9', isFlashPriority: true }));
  assert.ok(!shouldSkipRestFlash({ skipKey: key, turnNumber: 5, attackerUid: 'u10', isFlashPriority: true }), '下一隻攻擊者不略過');
  assert.ok(!shouldSkipRestFlash({ skipKey: key, turnNumber: 6, attackerUid: 'u9', isFlashPriority: true }), '下一回合不略過');
  assert.ok(!shouldSkipRestFlash({ skipKey: key, turnNumber: 5, attackerUid: 'u9', isFlashPriority: false }));
  assert.ok(!shouldSkipRestFlash({ skipKey: key, turnNumber: 5, attackerUid: 'u9', isFlashPriority: true, pendingEffectChoice: true }));
  assert.ok(!shouldSkipRestFlash({ skipKey: null, turnNumber: 5, attackerUid: 'u9', isFlashPriority: true }));
  const ui = read('client/js/playUI.js');
  for (const needle of ['pass-flash-rest-btn', 'FLASH_SKIP_REST_LABEL', 'shouldSkipRestFlash({ skipKey: flashSkipRestKey']) {
    assert.ok(ui.includes(needle), `Flash合併接線 ${needle}`);
  }
  assert.ok((ui.match(/shouldSkipRestFlash/g) || []).length >= 3, '本機＋線上都接');
  ok('Flash 合併略過（本次攻擊一次決定）');
}

// 3 首局難度引導
{
  const first = firstGameGuide({ matchCount: 0, difficultyChosen: false });
  assert.ok(first.show && first.stage === 'first'); assert.match(first.text, /簡單/);
  const early = firstGameGuide({ matchCount: 2, difficultyChosen: false });
  assert.ok(early.show && early.stage === 'early');
  assert.ok(!firstGameGuide({ matchCount: 0, difficultyChosen: true }).show, '選過難度不打擾');
  assert.ok(!firstGameGuide({ matchCount: 5, difficultyChosen: false }).show);
  const ui = read('client/js/playUI.js');
  assert.ok(ui.includes('firstGameGuide({ matchCount: loadMatchRecords().length'), '首局引導接線');
  ok('新手首局難度引導');
}

// 4 載入體驗＋效能預算
{
  assert.match(loadingGuide({ phase: 'boot' }), /標準賽卡包/);
  const std = loadingGuide({ phase: 'standard', standardCount: 788 });
  assert.match(std, /788/); assert.match(std, /不用重新整理/); assert.match(std, /可先/);
  assert.match(loadingGuide({ phase: 'complete', totalCount: 15609 }), /15,609/);
  const app = read('client/js/app.js');
  assert.ok(app.includes("loadingGuide({ phase: 'standard' })"), '載入文案接線');
  const sw = read('client/sw.js');
  const shellCount = (sw.match(/'\.\/js\//g) || []).length;
  assert.ok(shellCount <= PERF_BUDGET.shellModulesMax, `殼層模組 ${shellCount} <= ${PERF_BUDGET.shellModulesMax}`);
  ok(`載入體驗文案＋殼層模組預算（${shellCount}）`);
}

// 5 四版面幾何（替代驗證，非親自實測）
{
  const css = read('client/css/style.css');
  assert.ok(css.includes('#pass-flash-rest-btn{min-height:44px'), '合併按鈕熱區44');
  assert.ok(css.includes('.hand-cost-lines div{overflow-wrap:anywhere}'), '明細不截斷');
  ok('四版面幾何稽核（熱區/不截斷）');
}
console.log(`test-improvements55-ui: ${n} groups passed`);
