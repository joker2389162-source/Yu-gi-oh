// 改進批次22 UI 測試（子任務C）：
// 1. 引導式實戰教學：步驟定義、狀態機推進/錯誤事件不推進回 hint/
//    下一步事件排隊接續/跳過/狀態推導 sync/完成與進度存取
// 2. 收藏冊分享圖：排版數字（擁有/總數/完成率/完成系列/分數）、
//    系列排序（大系列優先、完成率排序）、稀有度分布、星號卡排序、
//    假 ctx 繪製不崩（色塊與卡圖兩路徑）、檔名清理
// 3. 靜態稽核：playUI 入口與事件鉤子、cardsUI 動態 import 按鈕、CSS
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  GUIDED_STEPS, GUIDED_TUTORIAL_KEY, createGuidedTutorial,
  loadGuidedProgress, mountGuidedTutorial,
} from '../../client/js/guidedTutorial.js';
import {
  buildCollectionShareLayout, drawCollectionShareImage,
  collectionShareFilename, createCollectionSharePng,
} from '../../client/js/collectionShare.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const read = (rel) => readFileSync(join(root, rel), 'utf-8');
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    map,
  };
}

// ---------- 1a. 步驟定義 ----------
{
  assert.ok(GUIDED_STEPS.length >= 8 && GUIDED_STEPS.length <= 12, '8-12 步');
  assert.equal(new Set(GUIDED_STEPS.map((s) => s.id)).size, GUIDED_STEPS.length, 'id 不重複');
  const allEvents = GUIDED_STEPS.flatMap((s) => s.events);
  for (const e of ['summon', 'next-step', 'attack', 'block-decision', 'flash-pass', 'end-turn']) {
    assert.ok(allEvents.includes(e), `含事件 ${e}`);
  }
  for (const s of GUIDED_STEPS) {
    assert.ok(s.title && s.instruction && s.events.length, `${s.id} 有標題/指示/事件`);
    assert.ok(s.target, `${s.id} 有高亮選擇器`);
  }
  assert.equal(GUIDED_TUTORIAL_KEY, 'bs_guided_tutorial_v1');
  ok('引導步驟定義（11 步、事件齊全）');
}

// ---------- 1b. 狀態機完整走完＋進度存取 ----------
{
  const storage = fakeStorage();
  const fixed = new Date('2026-12-23T06:00:00.000Z');
  const t = createGuidedTutorial({ storage, now: () => fixed });
  assert.equal(t.current().id, 'look-hand');
  assert.equal(t.done, false);
  assert.deepEqual(
    { index: t.progress.index, total: t.progress.total, completed: t.progress.completed },
    { index: 0, total: GUIDED_STEPS.length, completed: 0 },
  );
  const walk = ['select-hand', 'summon', 'attach-core', 'core-move', 'soul-swap', 'next-step', 'attack',
    'confirm', 'flash-pass', 'end-turn', 'block-decision'];
  for (const e of walk) {
    const r = t.advance(e);
    assert.equal(r.advanced, true, `事件 ${e} 推進`);
  }
  assert.equal(t.done, true);
  assert.equal(t.current(), null);
  assert.equal(t.progress.completed, GUIDED_STEPS.length);
  assert.equal(t.progress.percent, 100);
  assert.equal(t.progress.completedAt, fixed.toISOString());
  // 完成後再送事件不崩、不重複計
  assert.equal(t.advance('summon').advanced, false);
  const saved = loadGuidedProgress(storage);
  assert.equal(saved.done, true);
  assert.equal(saved.completedSteps, GUIDED_STEPS.length);
  assert.equal(saved.totalSteps, GUIDED_STEPS.length);
  assert.equal(saved.completedAt, fixed.toISOString());
  ok('狀態機完整走完＋進度存 localStorage（完成步數/時間）');
}

// ---------- 1c. 錯誤事件不推進並回 hint ----------
{
  const t = createGuidedTutorial({ storage: fakeStorage() });
  const r = t.advance('attack'); // 還在看手牌
  assert.equal(r.advanced, false);
  assert.equal(r.queued, false);
  assert.ok(r.hint && r.hint.includes('手牌'), '回目前步驟 hint');
  assert.equal(t.current().id, 'look-hand');
  assert.equal(t.progress.completed, 0);
  ok('錯誤事件不推進並回 hint');
}

// ---------- 1d. 下一步事件先發生 → 排隊自動接續 ----------
{
  const t = createGuidedTutorial({ storage: fakeStorage() });
  for (const e of ['select-hand', 'summon', 'attach-core', 'core-move', 'soul-swap', 'next-step', 'attack']) t.advance(e);
  assert.equal(t.current().id, 'block-decision');
  // 攔截判定步驟中先按了不用 Flash：排隊，不推進目前步
  const q = t.advance('flash-pass');
  assert.equal(q.advanced, false);
  assert.equal(q.queued, true);
  assert.ok(q.hint);
  assert.equal(t.current().id, 'block-decision');
  // 確認攔截判定後，Flash 步自動接續完成，直接到結束回合
  const r = t.advance('confirm');
  assert.equal(r.advanced, true);
  assert.equal(t.current().id, 'end-turn');
  assert.ok(t.progress.completedIds.includes('flash-pass'));
  ok('下一步事件排隊（Flash 先按、攔截確認後自動接續）');
}

// ---------- 1e. 跳過不鎖死、進度分開計 ----------
{
  const storage = fakeStorage();
  const t = createGuidedTutorial({ storage });
  t.skip();
  assert.equal(t.current().id, 'summon');
  assert.equal(t.progress.skipped, 1);
  assert.equal(t.progress.completed, 0);
  while (!t.done) t.skip();
  assert.equal(t.progress.skipped, GUIDED_STEPS.length);
  const saved = loadGuidedProgress(storage);
  assert.equal(saved.done, true);
  assert.equal(saved.completedSteps, 0, '全跳過不算完成步數');
  assert.ok(saved.completedAt, '走到最後仍記完成時間');
  ok('跳過每步可走到完成（不鎖死、完成步數分開計）');
}

// ---------- 1f. 狀態推導 sync(ctx) ----------
{
  const t = createGuidedTutorial({ storage: fakeStorage() });
  t.advance('confirm'); // 看手牌
  assert.equal(t.current().id, 'summon');
  assert.equal(t.sync({ myFieldCount: 0, isMyTurn: true, step: 'main' }), 0);
  // 看手牌時就先召喚了：場上有精靈 → 召喚步自動完成
  assert.equal(t.sync({ myFieldCount: 1, isMyTurn: true, step: 'main' }), 1);
  assert.equal(t.current().id, 'attach-core');
  t.advance('attach-core');
  t.advance('core-move'); // 批次28：核心移動實作步
  t.advance('soul-swap'); // 批次28：魂核心實作步
  // 已推進到攻擊步驟 → 推進步自動完成
  assert.equal(t.sync({ isMyTurn: true, step: 'attack' }), 1);
  assert.equal(t.current().id, 'attack');
  // 攻擊宣告中（pendingAttackMine）→ 攻擊步自動完成
  assert.equal(t.sync({ isMyTurn: true, step: 'attack', pendingAttackMine: true }), 1);
  assert.equal(t.current().id, 'block-decision');
  t.advance('confirm');
  t.advance('confirm'); // flash 步確認
  assert.equal(t.current().id, 'end-turn');
  // 已是對手回合 → 結束回合步自動完成
  assert.equal(t.sync({ isMyTurn: false, step: 'main' }), 1);
  assert.equal(t.current().id, 'defend-block');
  ok('狀態推導 sync（召喚/推進/攻擊/結束回合）');
}

// ---------- 1g. 進度讀取防損壞＋Node 無 DOM 不崩 ----------
{
  assert.equal(loadGuidedProgress(fakeStorage()), null);
  assert.equal(loadGuidedProgress(fakeStorage({ [GUIDED_TUTORIAL_KEY]: '{壞掉' })), null);
  assert.equal(loadGuidedProgress(null), null);
  const partial = loadGuidedProgress(fakeStorage({
    [GUIDED_TUTORIAL_KEY]: JSON.stringify({ completedSteps: 3, done: false }),
  }));
  assert.equal(partial.completedSteps, 3);
  assert.equal(partial.done, false);
  assert.equal(mountGuidedTutorial(), null, '無 document 回 null 不崩');
  ok('進度讀取防損壞、無 DOM 環境安全');
}

// ---------- 2. 收藏冊分享圖排版 ----------
function makeCards() {
  const cards = [];
  for (let i = 0; i < 20; i++) {
    cards.push({ id: `A-${i}`, name: `甲${i}`, nameZh: `甲${i}`, set: 'BS-A', rarity: 'C', cost: 1, colors: ['red'], image: null });
  }
  for (let i = 0; i < 20; i++) {
    cards.push({
      id: `B-${i}`, name: `乙${i}`, nameZh: `乙${i}`, set: 'BS-B',
      rarity: i < 10 ? 'U' : 'R', cost: 3, colors: ['blue'], image: i === 15 ? 'https://example.invalid/b15.png' : null,
    });
  }
  for (let i = 0; i < 2; i++) {
    cards.push({ id: `C-${i}`, name: `丙${i}`, nameZh: `丙${i}`, set: 'BS-C', rarity: 'XV', cost: 8, colors: ['purple', 'red'], image: null });
  }
  cards.push({ id: 'DEMO-1', name: '示範', set: 'DEMO-X', rarity: 'XV', cost: 5, colors: [], image: null });
  return cards;
}
const cards = makeCards();
const ownedIds = new Set([
  ...Array.from({ length: 10 }, (_, i) => `A-${i}`),
  ...Array.from({ length: 20 }, (_, i) => `B-${i}`),
  'C-0', 'C-1',
]);
const setsByCode = new Map([
  ['BS-A', { code: 'BS-A', name: '甲系列' }],
  ['BS-B', { code: 'BS-B', name: '乙系列' }],
  ['BS-C', { code: 'BS-C', name: '丙系列' }],
]);

{
  const layout = buildCollectionShareLayout({
    cards, ownedIds,
    favoriteIds: new Set(['A-0', 'B-0', 'B-15', 'C-0', 'missing-id']),
    nickname: '小鏡', setsByCode, dateLabel: '2026/12/23',
  });
  // 數字：總數排除 DEMO、擁有 32、完成系列 B+C=2
  assert.equal(layout.total, 42);
  assert.equal(layout.ownedTotal, 32);
  assert.ok(Math.abs(layout.rate - 32 / 42) < 1e-9);
  assert.equal(layout.completeSets, 2);
  // 分數：A 10×C1 + B 10×U3+10×R8 + C 2×XV200 = 10+110+400
  assert.equal(layout.score, 520);
  assert.equal(layout.title, '小鏡 的收藏冊');
  assert.ok(layout.subtitle.includes('非官方全彈張數'));
  assert.ok(layout.subtitle.includes('2026/12/23'));
  assert.deepEqual(layout.stats.map((s) => s.value), ['32 / 42', '76.2%', '2 個', '520']);
  assert.ok(layout.stats[3].label.includes('非市價'));
  ok('收藏冊排版數字（擁有/總數/完成率/完成系列/分數非市價）');

  // 系列排序：有 20+ 系列時小系列 C（2/2）不洗版；B 100% 在 A 50% 前
  assert.deepEqual(layout.setRows.map((r) => r.code), ['BS-B', 'BS-A']);
  assert.equal(layout.setRows[0].complete, true);
  assert.equal(layout.setRows[0].bar.fillW, layout.setRows[0].bar.w, '完成系列進度條全滿');
  assert.ok(Math.abs(layout.setRows[1].bar.fillW - layout.setRows[1].bar.w / 2) <= 1, '50% 進度條半滿');
  ok('系列排序（大系列優先、完成率排序、進度條比例）');

  // 稀有度分布：C10 U10 R10 XV2，其餘 0，總和=已擁有
  const byValue = Object.fromEntries(layout.rarityRows.map((r) => [r.value, r]));
  assert.equal(byValue.C.count, 10);
  assert.equal(byValue.U.count, 10);
  assert.equal(byValue.R.count, 10);
  assert.equal(byValue.XV.count, 2);
  assert.equal(byValue.M.count, 0);
  assert.equal(layout.rarityRows.reduce((s, r) => s + r.count, 0), 32);
  assert.equal(byValue.C.bar.fillW, byValue.C.bar.w, '最高分布條全滿');
  assert.ok(byValue.XV.bar.fillW < byValue.C.bar.w);
  ok('稀有度分布（計數/總和/條長比例）');

  // 星號卡：XV > R > U > C；查不到的 id 不列但計數保留
  assert.deepEqual(layout.favoriteRows.map((r) => r.id), ['C-0', 'B-15', 'B-0', 'A-0']);
  assert.equal(layout.favoriteCount, 5);
  assert.equal(layout.favoriteRows[0].colorHex, '#6a1b9a', '多色取第一色（紫）');
  assert.deepEqual(layout.favoriteRows[0].colors, ['purple', 'red']);
  assert.equal(layout.favoriteRows[1].image, 'https://example.invalid/b15.png');
  assert.equal(layout.rows, layout.favoriteRows, 'rows 供縮圖載入複用');
  ok('收藏星號卡排序與色塊資料（複用 shareColorForCard）');

  // 幾何不溢出畫布
  for (const row of [...layout.setRows, ...layout.rarityRows, ...layout.favoriteRows]) {
    assert.ok(row.y >= 0 && row.y + row.h <= layout.height, '列在畫布高度內');
    assert.ok(row.x >= 0 && row.x + row.w <= layout.width + 1, '列在畫布寬度內');
  }
  assert.ok(layout.footerY < layout.height);
  ok('排版幾何不溢出');
}

// ---------- 2b. 空收藏/陣列輸入/檔名 ----------
{
  const empty = buildCollectionShareLayout({ cards: [], ownedIds: [], favoriteIds: [] });
  assert.equal(empty.total, 0);
  assert.equal(empty.rate, 0);
  assert.equal(empty.title, '我的收藏冊');
  assert.deepEqual(empty.setRows, []);
  assert.deepEqual(empty.favoriteRows, []);
  assert.ok(empty.height > 0);
  // ownedIds/favoriteIds 傳陣列、setsByCode 傳物件也可
  const arr = buildCollectionShareLayout({
    cards, ownedIds: [...ownedIds], favoriteIds: ['C-1'],
    setsByCode: { 'BS-B': { name: '乙系列' } },
  });
  assert.equal(arr.ownedTotal, 32);
  assert.equal(arr.setRows[0].name, '乙系列');
  assert.equal(collectionShareFilename('小鏡'), '小鏡-收藏冊分享.png');
  assert.equal(collectionShareFilename('a/b:c*d'), 'abcd-收藏冊分享.png');
  assert.equal(collectionShareFilename(''), '收藏冊分享.png');
  assert.equal(collectionShareFilename(null), '收藏冊分享.png');
  ok('空收藏不崩、陣列/物件輸入、檔名清理');
}

// ---------- 2c. 假 ctx 繪製不崩（色塊＋卡圖） ----------
function fakeCtx() {
  const calls = { fillText: [], fillRect: 0, drawImage: 0 };
  return {
    calls,
    fillStyle: '', font: '', textAlign: 'left', textBaseline: 'alphabetic',
    measureText: (s) => ({ width: String(s).length * 20 }),
    fillRect: () => { calls.fillRect++; },
    fillText: (s) => { calls.fillText.push(String(s)); },
    drawImage: () => { calls.drawImage++; },
  };
}
{
  const layout = buildCollectionShareLayout({
    cards, ownedIds, favoriteIds: new Set(['C-0', 'B-15']), nickname: '小鏡', setsByCode,
  });
  const ctx1 = fakeCtx();
  drawCollectionShareImage(ctx1, layout, new Map());
  assert.equal(ctx1.calls.drawImage, 0, '無卡圖全色塊');
  assert.ok(ctx1.calls.fillRect > 20, '色塊/進度條有畫');
  assert.ok(ctx1.calls.fillText.some((s) => s.includes('小鏡 的收藏冊')));
  assert.ok(ctx1.calls.fillText.some((s) => s.includes('非市價')), '圖上明標非市價');
  assert.ok(ctx1.calls.fillText.some((s) => s.includes('32 / 42')));

  const ctx2 = fakeCtx();
  drawCollectionShareImage(ctx2, layout, new Map([['B-15', { fake: 'img' }]]));
  assert.equal(ctx2.calls.drawImage, 1, '有卡圖畫縮圖、其餘色塊');

  const ctx3 = fakeCtx();
  drawCollectionShareImage(ctx3, buildCollectionShareLayout({}), new Map());
  assert.ok(ctx3.calls.fillText.some((s) => s.includes('還沒有收藏星號卡')));

  await assert.rejects(() => createCollectionSharePng({ cards }), /不支援產生圖片/);
  ok('假 ctx 繪製不崩（色塊/卡圖/空收藏）、無 document 明確報錯');
}

// ---------- 3. 靜態稽核：接線 ----------
{
  const playUI = read('client/js/playUI.js');
  assert.ok(playUI.includes('🧭 引導式實戰教學（逐步點選）'), '教學入口按鈕');
  assert.ok(playUI.includes("from './guidedTutorial.js'"));
  assert.ok(playUI.includes('mountGuidedTutorial'), '掛引導卡');
  assert.ok(playUI.includes('startGuidedTutorial'));
  for (const e of ['summon', 'attach-core', 'next-step', 'attack', 'block-decision', 'flash-pass', 'end-turn', 'select-hand']) {
    assert.ok(playUI.includes(`notify('${e}')`), `playUI 事件鉤子 ${e}`);
  }
  assert.ok(playUI.includes('guidedUi.refresh({'), '盤面重繪同步引導狀態');

  const cardsUI = read('client/js/cardsUI.js');
  assert.ok(cardsUI.includes('🖼️ 收藏冊分享圖'), '收集冊分享圖按鈕');
  assert.ok(cardsUI.includes("await import('./collectionShare.js')"), '動態 import');
  assert.ok(cardsUI.includes('downloadCollectionShareImage'));

  const share = read('client/js/collectionShare.js');
  assert.ok(share.includes('SHARE_COLOR_HEX') && share.includes('shareColorForCard')
    && share.includes('loadShareThumbnails'), '複用 deckShareImage 色塊/縮圖');

  const css = read('client/css/style.css');
  for (const cls of ['.guided-tutorial-card', '.guided-highlight', '.collection-share-btn']) {
    assert.ok(css.includes(cls), `CSS ${cls}`);
  }
  ok('靜態稽核（playUI 鉤子/cardsUI 動態 import/CSS）');
}

console.log(`\ntest-improvements22-ui: ${passed} passed`);
