// 批次47：入口全路徑稽核/核心控制列收合/戰場密度/診斷錯誤緩衝。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import { ENTRY_POINTS, auditEntryGuards, pushErrorLog, formatErrorLog, loadErrorLog, recordError }
  from '../../client/js/entryGuard.js';
import { buildDiagnosticReport } from '../../client/js/diagnostics.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v113-improvements111'); ok('版本號 v113-improvements111');
assert.match(read('client/sw.js'), /bs-shell-v113/);
assert.ok(read('client/sw.js').includes('entryGuard.js'), 'SW 預快取 entryGuard');
ok('SW v49＋預快取');

// 1 入口全路徑：每個開始對戰入口 handler 都經 guardStart
{
  const play = read('client/js/playUI.js');
  const violations = auditEntryGuards(play);
  assert.deepEqual(violations, [], `入口未包 guardStart：${JSON.stringify(violations)}`);
  assert.ok(ENTRY_POINTS.length >= 20, '入口清單涵蓋全路徑');
  // 稽核本身有效：拿掉 guardStart 應抓到違規
  const fake = "root.querySelector('#quick-pve-btn').onclick = () => start();";
  assert.equal(auditEntryGuards(fake, { entries: ['quick-pve-btn'] }).length, 1);
  assert.equal(auditEntryGuards("x('#nope-btn')", { entries: ['nope-btn'] })[0].reason.includes('未經'), true);
  // guardStart 非同步失敗可見（promise rejection 不靜默）
  assert.ok(play.includes('r.then(') && play.includes('recordError(sessionStorage'), '非同步入口失敗記錄＋提示');
  ok('入口全路徑 guardStart 稽核');
}

// 2 核心控制列收合：預設晶片、點開展開、引導自動展開
{
  const play = read('client/js/playUI.js');
  assert.ok(play.includes('fc-core-controls--collapsed'), '收合晶片');
  assert.ok(play.includes('core-expand-btn') && play.includes('coreExpandedUids.add'), '點開展開');
  assert.ok(play.includes('core-collapse-btn') && play.includes('coreExpandedUids.delete'), '可收合');
  assert.ok(play.includes('!coreExpandedUids.has(c.uid) && !guidedUi'), '引導教學自動展開');
  const css = read('client/css/style.css');
  assert.ok(css.includes('.core-expand-btn{min-width:52px;min-height:44px'), '晶片觸控熱區 44px');
  ok('核心控制列收合模式');
}

// 3 戰場密度：橫幅封頂、手牌 safe-area 不切截
{
  const css = read('client/css/style.css');
  assert.ok(css.includes('.battlefield .bf-topstack{max-height:32dvh'), '提示堆疊封頂');
  assert.ok(css.includes('.battlefield--portrait .bf-topstack{max-height:26dvh}'), '直式橫幅封頂');
  assert.ok(css.includes('.battlefield .bf-hand{padding-bottom:calc(4px + env(safe-area-inset-bottom))'), '手牌 safe-area');
  ok('戰場資訊密度整理');
}

// 4 診斷錯誤環形緩衝：只留最新 5 筆、格式含時間、報告帶上
{
  let list = [];
  for (let i = 1; i <= 7; i++) list = pushErrorLog(list, `err${i}`, { at: `2026-12-25T02:00:0${i}.000Z` });
  assert.equal(list.length, 5);
  assert.equal(list[0].message, 'err3');
  assert.ok(formatErrorLog(list).includes('02:00:07 err7'));
  assert.equal(formatErrorLog([]), '');
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  recordError(storage, 'boom');
  recordError(storage, 'bang');
  assert.equal(loadErrorLog(storage).length, 2);
  assert.equal(store.get('bs_last_error'), 'bang', '相容欄位同步');
  const report = buildDiagnosticReport({ version: APP_VERSION, lastError: formatErrorLog(loadErrorLog(storage)) });
  assert.ok(report.includes('最近錯誤（最新5筆）') && report.includes('boom') && report.includes('bang'));
  const app = read('client/js/app.js');
  assert.ok(app.includes('recordError(sessionStorage') && app.includes('formatErrorLog(loadErrorLog'), 'app 全域錯誤進緩衝＋診斷帶上');
  ok('診斷回報含最近錯誤');
}

console.log(`test-improvements47-ui: ${n} groups passed`);
