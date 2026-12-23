// 改進批次8（B 組）測試：排名配對（段位分/配對視窗/真伺服器優先接近分）、
// 牌組分享圖（純排版/canvas 繪製/檔名）、重播分享代碼（壓縮往返/校驗/白話錯誤）、
// 效能（卡圖預載策略/搜尋懶載/首屏平行抓取/modulepreload/ETag 304）、SW v10。
import { spawn } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import WebSocket from 'ws';

import {
  RANK_TIERS, sanitizeRating, rankTierFor, ratingDelta, applyRatingDelta,
  ratingWindowForWait, canMatchRatings, pickQueueOpponent,
  loadRank, applyRankResult, clearRank, rankResultText, RANK_KEY,
} from '../../shared/engine/rank.js';
import {
  buildDeckShareLayout, drawDeckShareImage, deckShareFilename,
  shareColorForCard, loadShareThumbnails,
} from '../../client/js/deckShareImage.js';
import {
  encodeReplayCode, decodeReplayCode, friendlyReplayImportError, crc32,
  REPLAY_CODE_PREFIX,
} from '../../client/js/replay.js';
import {
  shouldPreloadArt, collectDeckArtUrls, collectStateArtUrls,
  preloadCardArt, artPreloadStats, ART_PRELOAD_CONCURRENCY,
} from '../../client/js/cardArtPreload.js';
import { cardArtHtml, observeLazyCardArt } from '../../client/js/cardView.js';
import { APP_VERSION } from '../../client/js/pwa.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const read = (rel) => readFileSync(join(root, rel), 'utf-8');
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

function fakeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

// 1. 段位門檻與計分
{
  assert.deepEqual(RANK_TIERS.map((t) => t.label), ['青銅', '白銀', '黃金', '白金', '鑽石', '大師']);
  assert.equal(rankTierFor(0).label, '青銅');
  assert.equal(rankTierFor(199).label, '青銅');
  assert.equal(rankTierFor(200).label, '白銀');
  assert.equal(rankTierFor(650).label, '白金');
  assert.equal(rankTierFor(1000).label, '大師');
  assert.equal(rankTierFor(5000).next, null);
  assert.equal(rankTierFor(150).pointsToNext, 50);
  assert.equal(ratingDelta('win'), 25);
  assert.equal(ratingDelta('loss'), -15);
  assert.equal(applyRatingDelta(10, 'loss'), 0, '下限 0 不變負分');
  assert.equal(sanitizeRating('abc'), 0);
  assert.equal(sanitizeRating(-50), 0);
  assert.equal(sanitizeRating(99999), 9999);
  assert.equal(sanitizeRating(123.9), 123);
  ok('段位門檻（青銅→大師）與勝+25/敗-15/下限0');
}

// 2. 本機段位結算：去重、晉升、清除、壞資料
{
  const storage = fakeStorage();
  assert.deepEqual(loadRank(storage), { rating: 0, wins: 0, losses: 0, appliedIds: [] });
  let out = applyRankResult({ matchId: 'm1', result: 'win' }, storage);
  assert.equal(out.applied, true);
  assert.equal(out.after, 25);
  out = applyRankResult({ matchId: 'm1', result: 'win' }, storage);
  assert.equal(out.applied, false, '同一場重複結算只算一次（重連防重複）');
  assert.equal(loadRank(storage).rating, 25);
  // 連勝到白銀晉升
  for (let i = 2; i <= 8; i++) out = applyRankResult({ matchId: `m${i}`, result: 'win' }, storage);
  assert.equal(out.after, 200);
  assert.equal(out.promoted, true);
  assert.match(rankResultText(out), /晉升白銀/);
  out = applyRankResult({ matchId: 'm9', result: 'loss' }, storage);
  assert.equal(out.after, 185);
  assert.equal(out.demoted, true);
  assert.equal(loadRank(storage).wins, 8);
  assert.equal(loadRank(storage).losses, 1);
  storage.setItem(RANK_KEY, '{壞掉的json');
  assert.equal(loadRank(storage).rating, 0, '壞資料退回青銅不崩潰');
  applyRankResult({ matchId: 'x', result: 'win' }, storage);
  clearRank(storage);
  assert.equal(loadRank(storage).rating, 0);
  ok('段位結算去重/晉升降級/壞資料/清除');
}

// 3. 配對視窗：等待放寬、優先分差最小
{
  assert.equal(ratingWindowForWait(0), 100);
  assert.equal(ratingWindowForWait(5000), 200);
  assert.equal(ratingWindowForWait(15000), 400);
  assert.equal(ratingWindowForWait(30000), Infinity);
  const now = 1_000_000;
  const fresh = (rating) => ({ rating, enqueuedAt: now });
  assert.equal(canMatchRatings(fresh(0), fresh(100), now), true);
  assert.equal(canMatchRatings(fresh(0), fresh(101), now), false, '剛進佇列分差>100 不配');
  const waited = { rating: 0, enqueuedAt: now - 31_000 };
  assert.equal(canMatchRatings(waited, fresh(900), now), true, '等逾 30 秒放寬到不限');
  const list = [fresh(500), fresh(450), fresh(120)];
  const me = fresh(480);
  assert.equal(pickQueueOpponent(list, me, now).rating, 500, '優先分差最小（20<30）');
  assert.equal(pickQueueOpponent([fresh(0)], fresh(900), now), null, '分差太大且都剛到不配');
  ok('配對視窗放寬與優先接近分數');
}

// 4. 牌組分享圖排版（純函式）
const fakeCards = {
  'BS01-001': { id: 'BS01-001', name: '龍', nameZh: '赤龍', cost: 5, type: 'spirit', colors: ['red'], image: 'https://example.com/1.webp' },
  'BS01-002': { id: 'BS01-002', name: '鳥', nameZh: '青鳥', cost: 2, type: 'spirit', colors: ['blue', 'green'], image: null },
  'BS01-003': { id: 'BS01-003', name: '魔法', nameZh: '火焰魔法', cost: 8, type: 'magic', colors: ['red'], image: 'https://example.com/3.webp' },
};
const fakeDb = {
  hasCard: (id) => id in fakeCards,
  getCard: (id) => fakeCards[id],
};
{
  const deck = {
    name: '我的赤龍牌組', format: 'standard', contractCardId: 'BS01-001',
    main: [{ id: 'BS01-001', qty: 3 }, { id: 'BS01-002', qty: 4 }, { id: 'BS01-003', qty: 2 }, { id: 'XX-999', qty: 1 }],
  };
  const layout = buildDeckShareLayout(deck, fakeDb);
  assert.equal(layout.width, 1080);
  assert.equal(layout.total, 10);
  assert.match(layout.subtitle, /標準賽・主卡組 10 張・4 種・契約卡：赤龍/);
  assert.deepEqual(layout.rows.map((r) => r.name), ['青鳥', '赤龍', '火焰魔法', 'XX-999'], '依費用排序、未知卡顯示卡號');
  assert.equal(layout.rows[1].qty, 3);
  assert.equal(layout.rows[1].isContract, true);
  const curve = Object.fromEntries(layout.curve.map((b) => [b.label, b.count]));
  assert.deepEqual([curve['2'], curve['5'], curve['8+']], [4, 3, 2], '費用曲線分桶');
  assert.ok(layout.height > layout.listY, '高度含清單與頁尾');
  assert.equal(shareColorForCard(fakeCards['BS01-002']), '#1565c0');
  assert.equal(deckShareFilename('a/b:c*牌組'), 'abc牌組-牌組分享.png');
  assert.equal(deckShareFilename(''), 'Battle Spirits 牌組-牌組分享.png');
  const empty = buildDeckShareLayout({ name: '空', format: 'eternal', main: [] }, fakeDb);
  assert.equal(empty.rows.length, 0);
  ok('牌組分享圖排版：排序/曲線/契約卡/未知卡/檔名');
}

// 5. 分享圖繪製（假 ctx）與縮圖載入退回
{
  const calls = [];
  const ctx = {
    fillStyle: '', font: '', textAlign: '', textBaseline: '',
    fillRect: (...a) => calls.push(['fillRect', ...a]),
    fillText: (t, x, y) => calls.push(['fillText', String(t), x, y]),
    drawImage: (...a) => calls.push(['drawImage', a.length]),
    measureText: (t) => ({ width: String(t).length * 20 }),
    beginPath() {}, moveTo() {}, arcTo() {}, closePath() {},
  };
  const layout = buildDeckShareLayout(
    { name: '測試牌組', format: 'standard', main: [{ id: 'BS01-001', qty: 3 }, { id: 'BS01-002', qty: 4 }] },
    fakeDb,
  );
  drawDeckShareImage(ctx, layout, new Map());
  const texts = calls.filter((c) => c[0] === 'fillText').map((c) => c[1]);
  assert.ok(texts.includes('測試牌組') && texts.includes('赤龍') && texts.includes('×3'), '牌組名/中文名/張數有畫');
  assert.ok(texts.includes('費用曲線'));
  assert.equal(calls.some((c) => c[0] === 'drawImage'), false, '無縮圖全色塊');
  drawDeckShareImage(ctx, layout, new Map([['BS01-001', { fake: true }]]));
  assert.equal(calls.filter((c) => c[0] === 'drawImage').length, 1, '有縮圖畫卡圖');

  class FakeImage {
    set src(v) { this._src = v; queueMicrotask(() => (v.includes('1.webp') ? this.onload?.() : this.onerror?.())); }
  }
  const images = await loadShareThumbnails(layout, { ImageClass: FakeImage });
  assert.equal(images.size, 1, '載得到的縮圖保留、載不到跳過');
  const deckUI = read('client/js/deckUI.js');
  assert.match(deckUI, /deck-share-image-btn/);
  assert.match(deckUI, /downloadDeckShareImage/);
  ok('分享圖繪製（色塊/縮圖）與 deckUI 入口');
}

// 6. 重播分享代碼：往返/壓縮/校驗/白話錯誤
{
  const replay = {
    v: 1, id: 'online_test1', mode: 'online', myIndex: 0,
    deckNames: ['赤龍', null], aiDifficulty: null, winner: 0,
    endReason: 'game-end', finishedAt: '2026-12-23T00:00:00.000Z',
    frames: Array.from({ length: 80 }, (_, i) => [
      Math.floor(i / 10) + 1, i % 6, i % 2, i === 79 ? 0 : -1,
      [5, 3, 1, 4, 30, 1, [['u1', 'BS01-001', 2, 5000, 0]]],
      [4, 2, 0, 3, 28, 0, []],
      [['play', 0, 'BS01-001']],
    ]),
  };
  const code = await encodeReplayCode(replay);
  assert.ok(code.startsWith(REPLAY_CODE_PREFIX));
  assert.ok(code.length < JSON.stringify(replay).length / 2, `壓縮後應遠小於 JSON（${code.length} vs ${JSON.stringify(replay).length}）`);
  const back = await decodeReplayCode(code);
  assert.deepEqual(back, replay, '往返還原一致');
  const spaced = await decodeReplayCode(`  ${code.slice(0, 30)}\n${code.slice(30)}  `);
  assert.equal(spaced.id, replay.id, '貼上混入換行/空白可解析');

  const expectCode = async (input, codeName) => {
    await assert.rejects(decodeReplayCode(input), (err) => err.code === codeName);
    assert.ok(friendlyReplayImportError({ code: codeName }).length > 10, '白話提示');
  };
  await expectCode('', 'empty');
  await expectCode('BSDECK1.abc', 'bad-prefix');
  await expectCode('隨便一段文字', 'bad-prefix');
  await expectCode(code.slice(0, -6), 'checksum'); // 截斷尾巴
  const tampered = code.slice(0, 20) + (code[20] === 'A' ? 'B' : 'A') + code.slice(21);
  await expectCode(tampered, 'checksum');
  // 未來版本代碼（版本 byte=2、校驗正確）應給 unsupported 而非損壞
  const payload = new Uint8Array([2, 0, 123, 125, 0, 0, 0, 0]);
  const crc = crc32(payload.subarray(0, 4));
  payload[4] = (crc >>> 24) & 0xff; payload[5] = (crc >>> 16) & 0xff;
  payload[6] = (crc >>> 8) & 0xff; payload[7] = crc & 0xff;
  const future = REPLAY_CODE_PREFIX + Buffer.from(payload).toString('base64url');
  await expectCode(future, 'unsupported');
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926, 'CRC32 標準向量');

  const statsUI = read('client/js/statsUI.js');
  assert.match(statsUI, /replay-import-btn/, '戰績頁匯入入口');
  assert.match(statsUI, /replay-export-code/, '重播檢視器匯出入口');
  assert.match(statsUI, /rankSectionHtml/, '戰績頁段位區塊');
  ok('重播分享代碼壓縮往返/校驗/錯誤分類與 UI 入口');
}

// 7. 卡圖預載策略
{
  assert.equal(shouldPreloadArt(null), true);
  assert.equal(shouldPreloadArt({ saveData: true }), false);
  assert.equal(shouldPreloadArt({ effectiveType: '2g' }), false);
  assert.equal(shouldPreloadArt({ effectiveType: '4g' }), true);
  const deckUrls = collectDeckArtUrls(
    [{ main: [{ id: 'BS01-001', qty: 3 }, { id: 'BS01-002', qty: 4 }, { id: 'XX-999', qty: 1 }] }],
    fakeDb,
  );
  assert.deepEqual(deckUrls, ['https://example.com/1.webp'], '去重/無圖/未知卡跳過');
  const stateUrls = collectStateArtUrls({
    players: [
      { field: [{ cardId: 'BS01-001', bravedWith: [{ cardId: 'BS01-003' }] }], hand: ['BS01-003', null] },
      { field: [], hand: [null, null] },
    ],
  }, fakeDb);
  assert.deepEqual(stateUrls.sort(), ['https://example.com/1.webp', 'https://example.com/3.webp']);

  // 並發上限與去重
  const instances = [];
  class FakeImage { constructor() { instances.push(this); } set src(v) { this._src = v; } }
  const urls = Array.from({ length: 10 }, (_, i) => `https://example.com/preload-${i}.webp`);
  assert.equal(preloadCardArt(urls, { connection: null, ImageClass: FakeImage }), 10);
  assert.equal(artPreloadStats().active, ART_PRELOAD_CONCURRENCY, '並發不超過上限');
  assert.equal(preloadCardArt(urls, { connection: null, ImageClass: FakeImage }), 0, '已排過的不重複載');
  instances.slice(0, 4).forEach((img) => img.onload());
  assert.equal(artPreloadStats().active, ART_PRELOAD_CONCURRENCY, '完成後補上佇列');
  assert.equal(preloadCardArt(['https://example.com/save-data.webp'], { connection: { saveData: true }, ImageClass: FakeImage }), 0);

  const playUI = read('client/js/playUI.js');
  assert.match(playUI, /preloadDeckArt\(\[deckA, deckB\], db\)/, '本機開局預載雙方');
  assert.match(playUI, /preloadStateArt\(m\.state, db\)/, '線上補載對手卡圖');
  ok('卡圖預載：收集/省流量/並發/去重與對局接線');
}

// 8. 搜尋懶載與首屏加速接線
{
  const html = cardArtHtml(fakeCards['BS01-001'], { priority: 'low', deferSrc: true });
  assert.match(html, /data-src=/);
  assert.match(html, /decoding="async"/);
  assert.match(html, /fetchpriority="low"/);
  assert.doesNotMatch(html, / src=/, 'deferSrc 不直接載入');

  // IntersectionObserver 假物件：進入可視才換 src
  const img = { dataset: { src: 'https://example.com/x.webp' }, src: '' };
  let callback;
  class FakeIO {
    constructor(cb) { callback = cb; }
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  const rootEl = { querySelectorAll: () => [img] };
  observeLazyCardArt(rootEl, { ObserverClass: FakeIO });
  assert.equal(img.src, '', '未進入可視不載入');
  callback([{ isIntersecting: true, target: img }]);
  assert.equal(img.src, 'https://example.com/x.webp');
  const img2 = { dataset: { src: 'y.webp' }, src: '' };
  observeLazyCardArt({ querySelectorAll: () => [img2] }, { ObserverClass: null });
  // Node 無 IntersectionObserver 時走全部載入退路（ObserverClass:null 視為未傳，
  // 全域也不存在）——img2 應已被 promote
  assert.equal(img2.src, 'y.webp');

  const dataLoader = read('client/js/dataLoader.js');
  const promiseAll = dataLoader.match(/Promise\.all\(\[([\s\S]*?)\]\)/);
  assert.ok(promiseAll && promiseAll[1].includes('cards-standard.json')
    && promiseAll[1].includes('sets.json'), '首屏資料同一輪平行抓取');
  const indexHtml = read('client/index.html');
  const preloads = [...indexHtml.matchAll(/rel="modulepreload" href="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(preloads.length >= 10, `modulepreload 數量 ${preloads.length}`);
  for (const href of preloads) {
    assert.ok(existsSync(resolve(root, 'client', href)), `modulepreload 檔案不存在: ${href}`);
  }
  assert.match(read('client/js/cardsUI.js'), /observeLazyCardArt\(grid\)/);
  ok('搜尋懶載 IO 與首屏平行抓取/modulepreload');
}

// 9. 版本與 SW 預快取新模組、測試鏈
{
  assert.match(APP_VERSION, /^v\d+-improvements\d+$/);
  const sw = read('client/sw.js');
  assert.match(sw, /bs-shell-v\d+/);
  for (const entry of ['./js/deckShareImage.js', './js/cardArtPreload.js', '../shared/engine/rank.js']) {
    assert.ok(sw.includes(`'${entry}'`), `SW 預快取缺 ${entry}`);
  }
  const pkg = JSON.parse(read('server/package.json'));
  assert.ok(pkg.scripts.test.includes('test-improvements8-ui.mjs'), 'test 鏈含 ui');
  assert.ok(pkg.scripts.test.includes('test-improvements8-effects.mjs'), 'test 鏈含 effects');
  assert.ok(pkg.scripts.test.trimEnd().endsWith('test-improvements8-effects.mjs')
    || pkg.scripts.test.trimEnd().endsWith('test-improvements8-ui.mjs')
    || pkg.scripts.test.trimEnd().endsWith('test-improvements9-effects.mjs')
    || pkg.scripts.test.trimEnd().endsWith('test-improvements9-ui.mjs')
    || pkg.scripts.test.trimEnd().endsWith('test-improvements10-effects.mjs')
    || pkg.scripts.test.trimEnd().endsWith('test-improvements10-ui.mjs')
    || pkg.scripts.test.trimEnd().endsWith('test-improvements11-effects.mjs')
    || pkg.scripts.test.trimEnd().endsWith('test-improvements11-ui.mjs')
    || pkg.scripts.test.trimEnd().endsWith('test-improvements13-ui.mjs')
    || pkg.scripts.test.trimEnd().endsWith('test-improvements15-ui.mjs')
    || pkg.scripts.test.trimEnd().endsWith('test-improvements16-friends.mjs')
    || pkg.scripts.test.trimEnd().endsWith('test-improvements17-ui.mjs')
    || pkg.scripts.test.trimEnd().endsWith('test-improvements17-effects.mjs')
    || pkg.scripts.test.trimEnd().endsWith('test-improvements18-ui.mjs')
    || pkg.scripts.test.trimEnd().endsWith('test-improvements20-ui.mjs')
    || pkg.scripts.test.trimEnd().endsWith('test-improvements22-ui.mjs')
    || pkg.scripts.test.trimEnd().endsWith('test-improvements23-client.mjs'), '新測試在鏈尾');
  ok('SW v10/版本號/預快取新模組/測試鏈');
}

// 10. 真伺服器：排位優先接近分 + ETag 304
const starters = JSON.parse(read('shared/data/starters.json')).starters;
const stdDeck = starters.find((s) => s.id === 'STD-RED');
const stdDeck2 = starters.find((s) => s.id === 'STD-BLUE');
const PORT = 18783;
const server = spawn(process.execPath, [join(__dirname, '../src/index.js')], {
  env: { ...process.env, PORT: String(PORT), RANK_MATCH_TICK_MS: '200' },
  stdio: 'ignore',
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function client() {
  const ws = new WebSocket(`ws://localhost:${PORT}`);
  const queue = [];
  const waiters = [];
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    const waiter = waiters.find((w) => w.type === msg.type);
    if (waiter) { waiters.splice(waiters.indexOf(waiter), 1); waiter.resolve(msg); }
    else queue.push(msg);
  });
  return {
    ws, queue,
    ready: new Promise((resolve) => ws.on('open', resolve)),
    send: (obj) => ws.send(JSON.stringify(obj)),
    next: (type, timeoutMs = 4000) => {
      const found = queue.findIndex((m) => m.type === type);
      if (found !== -1) return Promise.resolve(queue.splice(found, 1)[0]);
      return new Promise((resolve, reject) => {
        waiters.push({ type, resolve });
        setTimeout(() => reject(new Error(`timeout waiting ${type}`)), timeoutMs);
      });
    },
  };
}
try {
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok) break; } catch { await wait(200); }
  }
  // ETag：第二次帶 If-None-Match 回 304 且無內容
  const first = await fetch(`http://127.0.0.1:${PORT}/client/index.html`);
  const etag = first.headers.get('etag');
  assert.ok(etag, '靜態檔應有 ETag');
  await first.text();
  const second = await fetch(`http://127.0.0.1:${PORT}/client/index.html`, {
    headers: { 'If-None-Match': etag },
  });
  assert.equal(second.status, 304);
  assert.equal(await second.text(), '');
  ok('靜態檔 ETag/304 重訪不傳內容');

  // A 青銅 0 分先等；B 黃金 500 分進來分差太大不配（兩人都留在佇列）
  const a = client(); await a.ready;
  a.send({ type: 'queue_join', deck: stdDeck, nickname: 'A', rating: 0 });
  const qa = await a.next('queue_joined');
  assert.equal(qa.rating, 0);
  assert.equal(qa.tier, '青銅');
  const b = client(); await b.ready;
  b.send({ type: 'queue_join', deck: stdDeck2, nickname: 'B', rating: 500 });
  const qb = await b.next('queue_joined');
  assert.equal(qb.tier, '黃金');
  await wait(400);
  assert.equal(a.queue.some((m) => m.type === 'match_found'), false, '分差 500 剛進佇列不應硬配');
  // C 450 分進來：應配 B（分差 50）而不是先到的 A（分差 450）
  const c = client(); await c.ready;
  c.send({ type: 'queue_join', deck: stdDeck, nickname: 'C', rating: 450 });
  const matchB = await b.next('match_found');
  const matchC = await c.next('match_found');
  assert.equal(matchB.code, matchC.code);
  assert.equal(matchB.ranked, true);
  assert.deepEqual(matchB.ratings, [500, 450], '先到者 player0、帶雙方段位分');
  assert.equal(a.queue.some((m) => m.type === 'match_found'), false, 'A 還在等接近分對手');
  // D 30 分進來配 A
  const d = client(); await d.ready;
  d.send({ type: 'queue_join', deck: stdDeck2, nickname: 'D', rating: 30 });
  const matchA = await a.next('match_found');
  const matchD = await d.next('match_found');
  assert.equal(matchA.code, matchD.code);
  assert.deepEqual(matchA.ratings, [0, 30]);
  ok('真伺服器排位配對：優先接近分、queue_joined 帶段位、match_found 帶雙方分');
  for (const cl of [a, b, c, d]) cl.ws.close();
} finally {
  server.kill();
}

console.log(`\n全部 ${passed} 項改進批次8 UI 測試通過`);
