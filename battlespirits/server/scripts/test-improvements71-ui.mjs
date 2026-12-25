// 批次71：360資訊條/快取更新/場地平滑/導覽列捲動。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION, UPDATE_CHECK_MS } from '../../client/js/pwa.js';
import { smallInfoBarAudit, updateAction, tabsScrollHint } from '../../client/js/batch71Ux.js';
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (f) => readFileSync(join(root, f), 'utf-8');
let n=0; const ok=(name)=>{n++;console.log('ok -',name);};
assert.equal(APP_VERSION,'v105-improvements103');
assert.match(read('client/sw.js'),/bs-shell-v105/);
assert.ok(read('client/sw.js').includes("'./js/batch71Ux.js'"));
ok('版本號 v105-improvements103＋SW v73 預快取 batch71Ux');
{
  assert.deepEqual(smallInfoBarAudit(360).truncated,[],'360 無截斷');
  assert.deepEqual(smallInfoBarAudit(390).truncated,[]);
  assert.deepEqual(smallInfoBarAudit(null).truncated,[]);
  const css=read('client/css/style.css');
  assert.match(css,/max-width: 380px[\s\S]*?bf-core-crystal \{ width: 17px/);
  ok('360 小螢幕資訊條不截斷（稽核＋CSS）');
}
{
  assert.equal(updateAction({remoteNewer:true}),'auto-reload');
  assert.equal(updateAction({remoteNewer:true,inBattle:true}),'prompt');
  assert.equal(updateAction({remoteNewer:true,hasWaiting:true}),'skip-waiting');
  assert.equal(updateAction({remoteNewer:true,alreadyTried:true}),'prompt');
  assert.equal(updateAction({}),'none'); assert.equal(updateAction(null),'none');
  assert.equal(UPDATE_CHECK_MS,2*60*1000);
  const pwa=read('client/js/pwa.js');
  assert.ok(pwa.includes('updateAction({')&&pwa.includes('AUTO_UPDATE_KEY'),'pwa 接線自動更新');
  const srv=read('server/src/index.js');
  assert.match(srv,/ext === '\.js' \|\| ext === '\.css'/,'JS/CSS no-cache');
  ok('快取更新：對局外自動重載＋JS/CSS no-cache ETag＋2分鐘檢查');
}
{
  const css=read('client/css/style.css');
  assert.match(css,/bf-field \{ transition: top \.35s ease/);
  assert.match(css,/prefers-reduced-motion: reduce[\s\S]*?transition: none/);
  ok('場地放大切換平滑（transition＋減少動態尊重）');
}
{
  assert.deepEqual(tabsScrollHint({scrollWidth:800,clientWidth:360,scrollLeft:0}),{scrollable:true,showFade:true});
  assert.equal(tabsScrollHint({scrollWidth:800,clientWidth:360,scrollLeft:440}).showFade,false);
  assert.equal(tabsScrollHint({scrollWidth:300,clientWidth:360}).scrollable,false);
  assert.equal(tabsScrollHint(null).scrollable,false);
  const css=read('client/css/style.css');
  assert.match(css,/\.tabs \{[\s\S]*?mask-image: linear-gradient/);
  assert.ok(read('client/js/app.js').includes('scrollIntoView'),'active 分頁捲入');
  ok('首頁導覽列可捲＋漸層提示＋active 自動捲入');
}
{
  // 四版面幾何：360/390 直式資訊條、橫式/電腦導覽不遮（mask 僅 <=760）
  for (const w of [360,390]) assert.deepEqual(smallInfoBarAudit(w).truncated,[]);
  const css=read('client/css/style.css');
  assert.match(css,/@media \(max-width: 759px\) \{[\s\S]*?\.tabs \{/);
  ok('四版面幾何稽核（360/390直式、橫式/電腦不受 mask 影響）');
}
console.log(`improvements71-ui: ${n} groups passed`);
