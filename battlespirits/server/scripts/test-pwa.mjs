// PWA 測試：manifest/SW 檔案存在、快取清單指向真實檔案、不快取大檔。
// （無法真機安裝驗證；此處驗證檔案與清單正確性。）
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import assert from 'node:assert/strict';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const clientDir = join(root, 'client');
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

// manifest 合法且圖示存在、尺寸正確
{
  const manifest = JSON.parse(readFileSync(join(clientDir, 'manifest.webmanifest'), 'utf-8'));
  assert.ok(manifest.name && manifest.short_name);
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.start_url && manifest.scope);
  assert.ok(manifest.theme_color && manifest.background_color);
  const sizes = manifest.icons.map((i) => i.sizes);
  assert.ok(sizes.includes('192x192') && sizes.includes('512x512'), '需 192+512 圖示');
  for (const icon of manifest.icons) {
    const path = join(clientDir, icon.src);
    assert.ok(existsSync(path), `圖示不存在: ${icon.src}`);
    const buf = readFileSync(path);
    assert.equal(buf.subarray(1, 4).toString(), 'PNG', `${icon.src} 不是 PNG`);
    const [w, h] = icon.sizes.split('x').map(Number);
    assert.equal(buf.readUInt32BE(16), w, `${icon.src} 寬度不符`);
    assert.equal(buf.readUInt32BE(20), h, `${icon.src} 高度不符`);
  }
  ok('manifest 合法＋圖示存在且尺寸正確');
}

// index.html 掛了 manifest/theme/apple icon，app.js 註冊 SW
{
  const html = readFileSync(join(clientDir, 'index.html'), 'utf-8');
  assert.match(html, /rel="manifest" href="manifest\.webmanifest"/);
  assert.match(html, /name="theme-color"/);
  assert.match(html, /apple-touch-icon/);
  const app = readFileSync(join(clientDir, 'js/app.js'), 'utf-8');
  assert.match(app, /initPwa\(\)/);
  const pwa = readFileSync(join(clientDir, 'js/pwa.js'), 'utf-8');
  assert.match(pwa, /serviceWorker\.register\('\.\/sw\.js', \{ updateViaCache: 'none' \}\)/);
  assert.match(pwa, /beforeinstallprompt/);
  ok('index/app/pwa 掛載正確');
}

// SW 預快取清單每項都指向真實檔案；不預快取完整卡池/翻譯大檔
{
  const sw = readFileSync(join(clientDir, 'sw.js'), 'utf-8');
  const listMatch = sw.match(/const PRECACHE = \[([\s\S]*?)\];/);
  assert.ok(listMatch, '找不到 PRECACHE 清單');
  const entries = [...listMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(entries.length >= 30, `預快取項目太少: ${entries.length}`);
  for (const entry of entries) {
    const path = resolve(clientDir, entry);
    assert.ok(existsSync(path), `預快取檔案不存在: ${entry}`);
  }
  assert.ok(entries.includes('../shared/data/cards-standard.json'), '應預快取精簡卡包（離線打 AI）');
  assert.ok(!entries.some((e) => e.endsWith('shared/data/cards.json')), '不應預快取 26MB 完整卡池');
  assert.ok(!entries.some((e) => e.includes('text-zh-overrides')), '不應預快取翻譯大檔');
  assert.match(sw, /PASSTHROUGH[\s\S]*cards\.json/, '大檔應放行給 dataLoader 快取');
  assert.match(sw, /bs-shell-/, 'shell 快取需版本化');
  assert.ok(!/caches\.delete\(['"]bs-data/.test(sw), 'SW 不應刪 dataLoader 的 bs-data 快取');
  ok(`SW 預快取清單 ${entries.length} 項全存在＋大檔放行`);
}

console.log(`\n全部 ${passed} 項 PWA 測試通過`);
