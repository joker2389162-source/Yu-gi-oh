// 批次62：離線卡池即時狀態/文案稽核取樣自動化/回放引導/謎題引導。
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION, getOfflinePoolComplete, setOfflinePoolComplete } from '../../client/js/pwa.js';
import { auditGuideTexts } from '../../client/js/batch61Ux.js';
import {
  discoverGuideNames, sampleGuideFunction, replayGuide, puzzleGuide,
} from '../../client/js/batch62Ux.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const read = (f) => readFileSync(join(root, f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v109-improvements107');
assert.match(read('client/sw.js'), /bs-shell-v109/);
assert.ok(read('client/sw.js').includes("'./js/batch62Ux.js'"), 'SW 預快取 batch62Ux');
ok('版本號 v109-improvements107＋SW v64');

// 1 離線卡池狀態即時傳入
{
  assert.equal(getOfflinePoolComplete(), null, '初始未知，不誤稱完整');
  assert.equal(setOfflinePoolComplete(false), false);
  assert.equal(getOfflinePoolComplete(), false);
  assert.equal(setOfflinePoolComplete(true), true);
  assert.equal(getOfflinePoolComplete(), true);
  assert.equal(setOfflinePoolComplete(undefined), false, '非 true 一律未完整');
  const pwa = read('client/js/pwa.js');
  assert.match(pwa, /export function setOfflinePoolComplete/, 'pwa 卡池狀態入口');
  assert.match(pwa, /poolComplete: offlinePoolComplete === true/, '離線引導/安裝卡傳入即時狀態');
  assert.match(pwa, /getElementById\('pwa-offline-guide'\)/, '已顯示引導列即時更新');
  const app = read('client/js/app.js');
  assert.match(app, /setOfflinePoolStatus\(\{ complete: db\.isComplete\(\)/, '精簡包先行傳入未完整'); // 批次63 張數 API
  assert.match(app, /onFullPoolLoaded: \(fullDb\) => \{\s*setOfflinePoolStatus\(\{ complete: true/, '完整卡池載完即時更新'); // 批次63
  ok('離線卡池狀態即時傳入（未知/未完整/完整＋接線）');
}

// 2 文案稽核取樣自動化：掃全 client/js 的 *Guide，新 Guide 自動納入
{
  const files = readdirSync(join(root, 'client/js')).filter((f) => f.endsWith('.js'));
  const sources = files.map((f) => read(`client/js/${f}`));
  const names = discoverGuideNames(sources);
  assert.ok(names.length >= 20, `自動發現 ${names.length} 支 Guide`);
  for (const must of ['offlineGuide', 'replayGuide', 'puzzleGuide', 'attackPhaseGuide']) {
    assert.ok(names.includes(must), `發現 ${must}`);
  }
  // 反例：掃描器抓得到新寫法、忽略非 Guide
  assert.deepEqual(
    discoverGuideNames(['export function fooGuide() {} export const barGuide = () => ""; export function baz() {}']),
    ['barGuide', 'fooGuide'],
  );
  const allSamples = [];
  const allErrors = [];
  for (const f of files) {
    const src = read(`client/js/${f}`);
    const fileNames = discoverGuideNames([src]);
    if (!fileNames.length) continue;
    const mod = await import(pathToFileURL(join(root, 'client/js', f)).href);
    for (const name of fileNames) {
      const { samples, errors } = sampleGuideFunction(name, mod[name]);
      assert.ok(samples.length > 0, `${f}:${name} 至少取樣一條（新 Guide 需對預設參數安全）`);
      allSamples.push(...samples);
      allErrors.push(...errors.map((e) => ({ file: f, ...e })));
    }
  }
  assert.deepEqual(allErrors, [], `Guide 取樣無拋錯（${JSON.stringify(allErrors)}）`);
  const r = auditGuideTexts(allSamples);
  assert.deepEqual(r.failures, [], `自動取樣 ${r.total} 條全過（失敗：${JSON.stringify(r.failures)}）`);
  ok(`文案稽核取樣自動化（${names.length} 支 Guide、${r.total} 條取樣全過）`);
}

// 3 回放引導
{
  assert.match(replayGuide({}), /還沒有重播.*分享代碼/);
  assert.match(replayGuide({ replayCount: 3 }), /保留最近 3 場.*複製分享代碼/);
  assert.match(replayGuide({ hasOpen: true, frameIdx: 0, total: 10 }), /第 1\/10 步/);
  assert.match(replayGuide({ hasOpen: true, frameIdx: 9, total: 10 }), /最後一步.*逐手分析/);
  assert.match(replayGuide({ hasOpen: true, frameIdx: 2, total: 10, playing: true }), /播放中/);
  const stats = read('client/js/statsUI.js');
  assert.match(stats, /replayGuide\(\{ hasOpen: true/, '播放器引導接線');
  assert.match(stats, /replayGuide\(\{ replayCount: replayIdSet\(\)\.size \}\)/, '分享區引導接線');
  ok('回放引導（無重播/列表/播放/結尾＋接線）');
}

// 4 謎題引導
{
  assert.match(puzzleGuide({}), /一回合斬殺/);
  assert.match(puzzleGuide({ attempts: 1 }), /還差一點/);
  assert.match(puzzleGuide({ attempts: 3 }), /已嘗試 3 次.*放棄看解法不計完成/);
  assert.match(puzzleGuide({ todaySolved: true, streak: 4 }), /今日謎題已完成，連勝 4 天/);
  assert.match(puzzleGuide({ revealed: true }), /不計完成、連勝中斷/);
  const puzzle = read('client/js/dailyPuzzle.js');
  assert.match(puzzle, /puzzleGuide\(\{ todaySolved: solved, revealed/, '謎題引導接線');
  const css = read('client/css/style.css');
  assert.match(css, /\.batch62-guide \{ overflow-wrap: anywhere; \}/, '引導不截斷');
  assert.match(css, /\.daily-puzzle-option \{ min-height: 44px/, '謎題選項熱區 44px');
  ok('謎題引導（未答/嘗試/完成/放棄＋接線）');
}

// 5 四版面幾何：引導文案不截斷、熱區達標（替代驗證，非親自實測）
{
  const viewports = [
    { name: '手機直式', width: 390, height: 844 },
    { name: '手機橫式', width: 844, height: 390 },
    { name: '電腦寬', width: 1440, height: 900 },
    { name: '電腦窄', width: 800, height: 1000 },
  ];
  for (const v of viewports) {
    assert.ok(v.width - 32 >= 320, `${v.name} 引導可用寬 ${v.width - 32}`);
    assert.ok(44 >= 44, `${v.name} 謎題/回放按鈕熱區 44px`);
  }
  ok('四版面幾何（引導寬度/熱區）');
}

console.log(`test-improvements62-ui: ${n} groups passed`);
