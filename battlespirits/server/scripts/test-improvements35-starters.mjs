// 批次35：預組擴充（官方還原24＋自製主題24）+ 目錄篩選/隨機/UI 接線。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { validateDeck } from '../../shared/engine/format.js';
import {
  starterMeta, starterThemes, filterStarters, randomStarter, groupStarters, starterCounts,
} from '../../client/js/starterCatalog.js';
import { APP_VERSION } from '../../client/js/pwa.js';
import { simulateOneGame } from '../../client/js/deckSim.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
const db = createCardDatabase({
  cardsData: { cards: [...load('cards.json').cards, ...load('cards-supplement.json').cards] },
  setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData: load('symbols.json'),
});
const starters = load('starters.json').starters;
let n = 0;
const ok = (name) => { n++; console.log('ok -', name); };

assert.equal(APP_VERSION, 'v105-improvements103');
ok('版本號 v37');

// 1. 總數與來源分布：20 -> 68（官方24、自製38含既有14、示範6）
{
  const counts = starterCounts(starters);
  assert.deepEqual(counts, { total: 68, standard: 31, eternal: 31, official: 24, custom: 38, demo: 6 });
  const ids = new Set(starters.map((s) => s.id));
  assert.equal(ids.size, starters.length, '預組 id 不重複');
  ok('預組總數 68（標準31/永恆31/官方24/自製38/示範6）');
}

// 2. 全部合法 40 張、meta 完整、核心卡存在
{
  for (const deck of starters) {
    const r = validateDeck(deck, db);
    assert.ok(r.valid, `${deck.id} 合法：${r.errors.join('；')}`);
    assert.equal(r.total, 40, `${deck.id} 40 張`);
    const m = starterMeta(deck);
    assert.ok(m.color && m.theme && m.source && m.desc, `${deck.id} meta 完整`);
    assert.ok([1, 2, 3].includes(m.difficulty), `${deck.id} 難度 1-3`);
    assert.ok(db.hasCard(m.coreCardId), `${deck.id} 核心卡存在 ${m.coreCardId}`);
    if (m.source === 'official') assert.ok(m.sourceSet, `${deck.id} 官方來源代碼`);
  }
  ok('68 副全部合法 40 張、meta/核心卡完整');
}

// 3. 官方預組：26RSD01-12 + SD59-70 齊全、賽制正確
{
  const official = starters.filter((s) => starterMeta(s).source === 'official');
  const codes = official.map((s) => starterMeta(s).sourceSet).sort();
  const expected = [...Array(12)].map((_, i) => `26RSD${String(i + 1).padStart(2, '0')}`)
    .concat([...Array(12)].map((_, i) => `SD${59 + i}`)).sort();
  assert.deepEqual(codes, expected);
  for (const deck of official) {
    const code = starterMeta(deck).sourceSet;
    assert.equal(deck.format, code.startsWith('26RSD') ? 'standard' : 'eternal', `${code} 賽制`);
    // 官方牌表主體應以該產品卡為主（再錄卡除外，至少半副）
    const own = deck.main.filter((e) => e.id.startsWith(code)).reduce((a, e) => a + e.qty, 0);
    assert.ok(own >= 10, `${code} 本產品卡至少 10 張（メガデッキ再錄多）（${own}）`);
  }
  ok('官方預組 24 副齊全（26RSD01-12/SD59-70）');
}

// 4. 自製主題：標準/永恆每色至少新增 2 副（CUS 前綴）
{
  for (const format of ['standard', 'eternal']) {
    for (const color of ['red', 'purple', 'green', 'white', 'yellow', 'blue']) {
      const list = starters.filter((s) => s.id.includes('-CUS-') && s.format === format
        && starterMeta(s).color === color);
      assert.ok(list.length >= 2, `${format}/${color} 自製至少 2 副（${list.length}）`);
      const themes = new Set(list.map((s) => starterMeta(s).theme));
      assert.ok(themes.size >= 2, `${format}/${color} 主題至少 2 種`);
    }
  }
  // 永恆自製契約與既有預組不重複
  const contracts = starters.filter((s) => s.format === 'eternal' && s.contractCardId && starterMeta(s).source !== 'demo')
    .map((s) => s.contractCardId);
  assert.equal(new Set(contracts).size, contracts.length, '永恆契約卡不重複');
  ok('自製主題每色每賽制至少 2 副、契約不重複');
}

// 5. 目錄篩選/隨機/分組純函式
{
  assert.equal(filterStarters(starters, {}).length, 68);
  assert.equal(filterStarters(starters, { format: 'standard' }).length, 37);
  assert.equal(filterStarters(starters, { source: 'official' }).length, 24);
  assert.ok(filterStarters(starters, { color: 'red' }).length >= 8);
  assert.ok(filterStarters(starters, { format: 'eternal', source: 'official' }).length === 12);
  const themes = starterThemes(starters);
  assert.ok(themes.length >= 10, `主題種類 ${themes.length}`);
  for (const theme of themes) {
    assert.ok(filterStarters(starters, { theme }).length >= 1);
  }
  const r1 = randomStarter(starters, { format: 'standard' }, { rng: () => 0 });
  assert.equal(r1.format, 'standard');
  const r2 = randomStarter(starters, {}, { rng: () => 0, excludeId: starters[0].id });
  assert.notEqual(r2.id, starters[0].id);
  assert.equal(randomStarter(starters, { color: 'red', theme: '不存在' }), null);
  const groups = groupStarters(starters);
  assert.equal(groups.reduce((a, g) => a + g.list.length, 0), 68);
  assert.ok(groups.length >= 5);
  ok('篩選/隨機/分組純函式');
}

// 6. UI 接線：playUI 篩選列/隨機按鈕/VS 介紹、SW 預快取、CSS
{
  const playUI = read('client/js/playUI.js');
  for (const needle of ['starterCatalog.js', 'starter-filter-format', 'starter-filter-color',
    'starter-filter-theme', 'starter-filter-source', 'pve-random-my', 'pve-random-ai',
    'vs-deck-desc', 'randomStarter', 'filterStarters']) {
    assert.ok(playUI.includes(needle), `playUI 含 ${needle}`);
  }
  const sw = read('client/sw.js');
  assert.ok(sw.includes("'./js/starterCatalog.js'"), 'SW 預快取 starterCatalog');
  assert.match(sw, /bs-shell-v105/);
  const css = read('client/css/style.css');
  assert.ok(css.includes('.starter-filter'), 'CSS 篩選列');
  ok('UI/SW/CSS 接線');
}

// 7. 新預組 AI 抽測：官方+自製各賽制抽 6 副打既有預組，全結束
{
  const base = {
    standard: starters.filter((s) => /^STD-(RED|PURPLE|GREEN|WHITE|YELLOW|BLUE)$/.test(s.id)),
    eternal: starters.filter((s) => /^ETR-(RED|PURPLE|GREEN|WHITE|YELLOW|BLUE)$/.test(s.id)),
  };
  let games = 0;
  for (const format of ['standard', 'eternal']) {
    const news = starters.filter((s) => s.format === format
      && (s.id.includes('-OFF-') || s.id.includes('-CUS-')));
    for (let i = 0; i < news.length; i += 4) {
      const deck = news[i];
      const r = simulateOneGame(deck, base[format][i % base[format].length], db,
        { myIndex: i % 2, difficulty: 'normal', seed: 355000 + games });
      assert.ok(r.winner, `${deck.id} 對局應結束`);
      games++;
    }
  }
  assert.ok(games >= 12, `抽測場數 ${games}`);
  ok(`新預組 AI 抽測 ${games} 場全結束`);
}

console.log(`test-improvements35-starters: ${n} groups passed`);
