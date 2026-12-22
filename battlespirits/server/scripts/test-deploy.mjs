// 部署形狀測試：單一 server 同 port 提供靜態前端 + WebSocket + /healthz，
// 且不公開 server 原始碼/tools、擋路徑穿越；client 預設伺服器位址同源推導。
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { defaultServerUrl } from '../../client/js/serverUrl.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = 18099;
let passed = 0;
function check(name, cond) {
  if (!cond) throw new Error('FAIL: ' + name);
  passed += 1;
  console.log('ok -', name);
}

// 同源推導（純函式）
check('https 頁面預設 wss 同 host', defaultServerUrl({ protocol: 'https:', host: 'bs.onrender.com' }) === 'wss://bs.onrender.com');
check('http 頁面預設 ws 同 host', defaultServerUrl({ protocol: 'http:', host: 'localhost:8080' }) === 'ws://localhost:8080');
check('無 host 退回本機預設', defaultServerUrl({ protocol: 'file:', host: '' }) === 'ws://localhost:8080');

const child = spawn(process.execPath, [join(__dirname, '../src/index.js')], {
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
try {
  const base = `http://127.0.0.1:${PORT}`;
  // 等 server 起來（載卡池約 1 秒）
  let up = false;
  for (let i = 0; i < 50 && !up; i += 1) {
    try { up = (await fetch(base + '/healthz')).ok; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  check('/healthz 200', up);

  const home = await fetch(base + '/', { redirect: 'manual' });
  check('首頁導向 /client/index.html', home.status === 302 && home.headers.get('location') === '/client/index.html');

  const index = await fetch(base + '/client/index.html');
  check('index.html 200 + HTML MIME', index.ok && (index.headers.get('content-type') || '').includes('text/html'));
  check('index.html no-cache', (index.headers.get('cache-control') || '').includes('no-cache'));

  const js = await fetch(base + '/client/js/app.js');
  check('JS 200 + JS MIME', js.ok && (js.headers.get('content-type') || '').includes('javascript'));

  const manifest = await fetch(base + '/client/manifest.webmanifest');
  check('manifest 200 + MIME', manifest.ok && (manifest.headers.get('content-type') || '').includes('manifest'));

  const data = await fetch(base + '/shared/data/cards-standard.json', { headers: { 'Accept-Encoding': 'gzip' } });
  check('shared JSON 200 + gzip', data.ok && data.headers.get('content-encoding') === 'gzip');
  await data.arrayBuffer();

  const icon = await fetch(base + '/client/icons/icon-192.png');
  check('icon 200 + PNG MIME', icon.ok && (icon.headers.get('content-type') || '').includes('image/png'));
  await icon.arrayBuffer();

  for (const path of ['/server/src/index.js', '/tools/build-symbols.mjs', '/README.md',
    '/client/../server/src/index.js', '/shared/../../server/package.json', '/nope.txt']) {
    const res = await fetch(base + path);
    check(`不公開 ${path}`, res.status === 404);
    await res.arrayBuffer();
  }

  // WebSocket 同 port：大廳訂閱有回應
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}`);
  const lobby = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('lobby timeout')), 5000);
    ws.on('open', () => ws.send(JSON.stringify({ type: 'lobby_subscribe' })));
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'lobby_info') { clearTimeout(timer); resolve(msg); }
    });
    ws.on('error', reject);
  });
  check('WebSocket 同 port 大廳回應', typeof lobby.online === 'number');
  ws.close();

  console.log(`test-deploy: ${passed} passed`);
} finally {
  child.kill();
}
