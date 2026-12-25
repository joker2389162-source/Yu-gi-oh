// 批次51：Log/渲染防崩總稽核、核心操作回饋、Flash 自動略過、首頁快速入口。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import {
  safeCard, safeCardName, safeNameOf, safeArray, safeNumber, safeText,
  unknownCard, coreActionFeedback, shouldAutoPassFlash, FLASH_AUTO_PASS_KEY,
} from '../../client/js/safeRender.js';
import { logLine, groupLogByTurn, opponentSummary } from '../../client/js/battlefield.js';
import { combatSummary } from '../../client/js/boardUx.js';
import { describeLogEntry } from '../../client/js/replay.js';
import { analyzeReplay } from '../../client/js/replayAnalysis.js';
import { settingsSummary, SETTINGS_GROUPS } from '../../client/js/settingsPanel.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v103-improvements101');
assert.match(read('client/sw.js'), /bs-shell-v103/);
assert.ok(read('client/sw.js').includes("'./js/safeRender.js'"), 'SW 預快取 safeRender');
ok('版本號 v103-improvements101＋SW v53');

// 1 safeCard：查不到/拋錯/怪輸入都回佔位卡，渲染欄位齊全
{
  const db = {
    hasCard: (id) => id === 'BS01-001',
    getCard: (id) => { if (id !== 'BS01-001') throw new Error(`未知卡片編號: ${id}`); return { id, name: 'A', nameZh: '甲', type: 'spirit' }; },
  };
  assert.equal(safeCard(db, 'BS01-001').nameZh, '甲');
  for (const bad of ['u16', 'NOPE-999', '', null, undefined, 42, {}, []]) {
    const c = safeCard(db, bad);
    assert.equal(c.nameZh, '未知卡片');
    assert.ok(Array.isArray(c.colors) && Array.isArray(c.bpLevels));
    assert.equal(typeof c.cost, 'number');
    assert.equal(c.kourin, null);
  }
  assert.equal(safeCard(null, 'BS01-001').nameZh, '未知卡片');
  assert.equal(safeCard({ getCard: () => { throw new Error('x'); } }, 'BS01-001').unknown, true);
  assert.equal(safeCard({ getCard: () => null }, 'BS01-001').unknown, true);
  assert.equal(safeCardName(db, 'BS01-001'), '甲');
  assert.equal(safeCardName(db, 'u16'), '未知卡片');
  assert.equal(unknownCard('X').id, 'X');
  ok('safeCard 防崩（uid/未知id/拋錯/無db）');
}

// 2 safeNameOf/safeArray/safeNumber/safeText
{
  assert.equal(safeNameOf(() => '甲', 'BS01-001'), '甲');
  assert.equal(safeNameOf(() => { throw new Error('x'); }, 'BS01-001'), null);
  assert.equal(safeNameOf(() => 42, 'BS01-001'), null);
  assert.equal(safeNameOf(() => '甲', 'u16'), null, 'uid 不查名');
  assert.equal(safeNameOf(null, 'BS01-001'), null);
  assert.deepEqual(safeArray('x'), []);
  assert.deepEqual(safeArray([1]), [1]);
  assert.equal(safeNumber('3'), 3);
  assert.equal(safeNumber('x', 7), 7);
  assert.equal(safeText({}), '');
  assert.equal(safeText(3), '3');
  ok('safeNameOf/型別防禦純函式');
}

// 3 logLine/groupLogByTurn/opponentSummary 怪欄位不崩、不噴 object
{
  const boom = () => { throw new Error('未知卡片編號'); };
  const lines = [
    logLine({ type: 'attach-core', player: 0, target: 'u16', amount: 1 }, boom),
    logLine({ type: 42, action: {}, count: {}, amount: 'x', step: {} }, boom),
    logLine(null, boom), logLine('x', boom), logLine({}, boom),
    logLine({ type: 'effect', cardId: 'u9', action: 'destroy', target: {} }, boom),
  ];
  for (const l of lines) assert.ok(!l.includes('[object'), l);
  assert.deepEqual(groupLogByTurn('not-array'), []);
  assert.deepEqual(groupLogByTurn(null), []);
  assert.deepEqual(groupLogByTurn([null, 42, { type: 'step', turn: 'x' }]), []);
  const s = opponentSummary({ life: 'x', hand: 'no', reserve: null, deckCount: {}, cardTrash: 'no' });
  assert.ok(s.every((x) => typeof x.value === 'number'));
  assert.ok(opponentSummary(null).every((x) => x.value === 0));
  ok('logLine/分組/對手資訊怪欄位防崩');
}

// 4 combatSummary/describeLogEntry/analyzeReplay nameOf 拋錯不崩
{
  const boom = () => { throw new Error('未知卡片編號: u16'); };
  assert.ok(combatSummary([{ type: 'destroy', cardId: 'u16' }], boom, 0).includes('被破壞'));
  assert.equal(combatSummary('x', boom, 0), null);
  assert.equal(combatSummary([null, 42], boom, 0), null);
  assert.ok(describeLogEntry({ type: 'destroy', cardId: 'u16' }, { nameOf: boom, uidName: boom }));
  assert.ok(describeLogEntry({ type: 'combat-result', destroyed: 'x' }, { nameOf: boom }));
  assert.ok(describeLogEntry({ type: 'attach-core', target: 'u16', amount: 1 }, { nameOf: boom, uidName: boom }));
  const a = analyzeReplay({ frames: [] }, { nameOf: boom });
  assert.ok(a && typeof a === 'object');
  ok('結算摘要/重播Log/分析 nameOf 拋錯防崩');
}

// 5 playUI 渲染路徑不再直接 db.getCard（靜態稽核，防回歸）
{
  const play = read('client/js/playUI.js');
  assert.ok(!play.includes('db.getCard('), 'playUI 無 db.getCard 直接呼叫');
  assert.ok(!play.includes('dbRef.getCard('), 'playUI 無 dbRef.getCard 直接呼叫');
  assert.ok(play.includes("from './safeRender.js'"), 'playUI 匯入 safeRender');
  assert.ok((play.match(/safeCard\(db,/g) || []).length >= 50, 'safeCard 大量接線');
  ok('playUI 渲染防崩接線（靜態稽核）');
}

// 6 核心操作回饋文案＋接線
{
  assert.equal(
    coreActionFeedback('attach', { cardName: '甲', cores: 2, level: 2, bp: 5000 }),
    '✅ 放上核心：「甲」（◆2・Lv2・BP 5000）');
  assert.ok(coreActionFeedback('move', { cardName: '甲', targetName: '乙', cores: 1 }).includes('「甲」 →「乙」'));
  assert.ok(coreActionFeedback('soul-swap', { cardName: '甲' }).includes('魂核心交換'));
  assert.ok(coreActionFeedback('combine', { cardName: '甲' }).includes('Brave 合體'));
  assert.ok(coreActionFeedback('kourin', { cardName: '甲' }).includes('煌臨'));
  assert.ok(coreActionFeedback('unknown-action', {}).includes('核心操作'));
  const play = read('client/js/playUI.js');
  for (const needle of ["setCoreFeedback('attach'", "setCoreFeedback('detach'",
    "setCoreFeedback('move'", "setCoreFeedback('soul-swap'", "setCoreFeedback('soul-attach'",
    "setCoreFeedback('soul-detach'", "setCoreFeedback('combine'", "setCoreFeedback('kourin'",
    "setCoreFeedback('separate'", 'bf-core-feedback', 'aria-live="polite"']) {
    assert.ok(play.includes(needle), `核心回饋接線 ${needle}`);
  }
  assert.ok(read('client/css/style.css').includes('.bf-core-feedback'), '回饋條樣式');
  ok('核心操作全路徑回饋（＋/−/搬/魂/合體/煌臨/分離）');
}

// 7 Flash 自動略過判定＋接線（預設關、有得打不停、觀戰/結束不觸發）
{
  assert.equal(FLASH_AUTO_PASS_KEY, 'bs_flash_auto_pass');
  assert.equal(shouldAutoPassFlash({ enabled: false, isFlashPriority: true }), false, '預設關不自動');
  assert.equal(shouldAutoPassFlash({ enabled: true, isFlashPriority: true, hasPlayableFlash: false }), true);
  assert.equal(shouldAutoPassFlash({ enabled: true, isFlashPriority: true, hasPlayableFlash: true }), false, '有得打停下來');
  assert.equal(shouldAutoPassFlash({ enabled: true, isFlashPriority: false }), false);
  assert.equal(shouldAutoPassFlash({ enabled: true, isFlashPriority: true, winner: 0 }), false);
  assert.equal(shouldAutoPassFlash({ enabled: true, isFlashPriority: true, pendingEffectChoice: true }), false);
  assert.equal(shouldAutoPassFlash({ enabled: true, isFlashPriority: true, spectator: true }), false);
  const play = read('client/js/playUI.js');
  for (const needle of ['shouldAutoPassFlash({', 'hasPlayableFlash(state.players[viewer])',
    'flash-auto-pass-toggle', 'Flash 自動略過（手上沒有可用的 Flash）']) {
    assert.ok(play.includes(needle), `Flash 自動略過接線 ${needle}`);
  }
  assert.ok((play.match(/shouldAutoPassFlash\(\{/g) || []).length >= 2, '本機＋線上都接');
  const hints = SETTINGS_GROUPS.find((g) => g.id === 'hints');
  assert.ok(hints.items.some((i) => i.id === 'flashAutoPass'), '設定面板含 Flash 自動略過');
  assert.ok(settingsSummary({ flashAutoPass: true }).includes('Flash自動略過 開'));
  assert.ok(settingsSummary({}).includes('Flash自動略過 關'));
  assert.ok(read('client/index.html').includes('id="settings-flash-auto-pass"'));
  assert.ok(read('client/js/app.js').includes("setPref('bs_flash_auto_pass'"));
  ok('Flash 自動略過（可選/預設關/有得打不停）');
}

// 8 首頁快速入口
{
  const html = read('client/index.html');
  for (const id of ['home-quick-pve-btn', 'home-quick-tutorial-btn']) {
    assert.ok(html.includes(`id="${id}"`), `首頁入口 ${id}`);
  }
  assert.ok(html.indexOf('home-quick-pve-btn') < html.indexOf('<nav class="tabs">'),
    '快速入口在分頁列之前（首頁可見）');
  const app = read('client/js/app.js');
  for (const needle of ['homeQuickStart', "homeQuickStart('quick-pve-btn'",
    "homeQuickStart('quick-tutorial-btn'", "switchTab('play')", 'ensurePlayUI()']) {
    assert.ok(app.includes(needle), `首頁入口接線 ${needle}`);
  }
  const css = read('client/css/style.css');
  assert.ok(css.includes('.home-quick-btn') && css.includes('min-height: 52px'), '首頁按鈕熱區 52px');
  assert.ok(css.includes('body.in-battle .home-quick { display: none; }'), '對局中隱藏首頁入口');
  assert.ok(css.includes('@media (max-width: 640px)'), '直式版面規則');
  ok('首頁快速入口（快速對電腦/教學首頁可見）');
}

console.log(`\ntest-improvements51-ui: ${n} groups passed`);
