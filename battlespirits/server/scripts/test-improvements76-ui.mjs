// 批次76：首頁雙賽制入口＋在線人數/多維度多選篩選/禁限表頁/大廳標籤。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import {
  presenceSummary, homeFormatAudit, multiFilterMatch, filterTagList,
  filterPortraitAudit, banlistSections, banlistPortraitAudit,
  lobbyRoomTags, lobbyTagsAudit,
} from '../../client/js/batch73Ux.js';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v104-improvements102');
assert.match(read('client/sw.js'), /bs-shell-v104/);
ok('版本號 v104-improvements102＋SW v78');
const css = read('client/css/style.css');
const portrait = [[390, 844], [360, 640], [540, 1171]];
const landscape = [[844, 390], [1440, 900]];
{
  // 在線人數：誠實標示連線合計；取不到不假裝 0
  const p = presenceSummary({ online: 3, queues: { standard: 1, eternal: 2 }, activeGames: 2, publicRooms: 1 });
  assert.ok(p.ok && p.online === 3);
  assert.match(p.text, /目前連線 3（大廳／好友／對局連線合計）/);
  assert.match(p.text, /進行中 2 場・公開房 1 間・配對等待 標準 1／永恆 2/);
  for (const bad of [null, undefined, {}, { online: 'x' }]) {
    const f = presenceSummary(bad);
    assert.equal(f.ok, false);
    assert.match(f.text, /無法取得/);
    assert.doesNotMatch(f.text, /連線 0/);
  }
  assert.equal(presenceSummary({ online: 0 }).ok, true, '真 0 連線照實顯示');
  const html = read('client/index.html');
  const app = read('client/js/app.js');
  const play = read('client/js/playUI.js');
  const server = read('server/src/index.js');
  for (const needle of ['home-format-standard-btn', 'home-format-eternal-btn', 'home-presence'])
    assert.ok(html.includes(needle), needle);
  for (const needle of ['quick-pve-standard-btn', 'quick-pve-eternal-btn', "startQuickFormat('standard')", "startQuickFormat('eternal')", '../api/presence', 'presenceSummary'])
    assert.ok(app.includes(needle) || play.includes(needle), needle);
  assert.ok(server.includes("pathname === '/api/presence'"), 'presence 端點');
  assert.ok(server.includes('publicRooms: info.publicRooms.length'), '只給數量不給房號');
  for (const [w, h] of [...portrait, ...landscape]) {
    const a = homeFormatAudit({ width: w, height: h });
    assert.ok(a.noHorizontalOverflow && a.tappable, `${w}x${h} 雙入口`);
  }
  assert.ok(css.includes('.home-format { flex: 1 1 100%; display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }'));
  ok('首頁 Standard/Eternal 雙大入口＋在線人數（誠實標示/取不到不假裝）');
}
{
  // 多維度多選：維度內 OR、維度間 AND/OR
  const rg = (r) => (['C', 'U', 'R'].includes(r) ? r : 'special');
  const red = { type: 'spirit', colors: ['red'], rarity: 'R' };
  const blueMagic = { type: 'magic', colors: ['blue'], rarity: 'C' };
  assert.equal(multiFilterMatch(red, {}, rg), true, '未選不擋');
  assert.equal(multiFilterMatch(red, { colors: ['red', 'blue'] }, rg), true, '維度內 OR');
  assert.equal(multiFilterMatch(blueMagic, { colors: ['red', 'blue'] }, rg), true);
  assert.equal(multiFilterMatch(red, { types: ['spirit'], colors: ['blue'] }, rg), false, 'AND 全符合');
  assert.equal(multiFilterMatch(red, { types: ['spirit'], colors: ['blue'], mode: 'or' }, rg), true, 'OR 任一符合');
  assert.equal(multiFilterMatch(red, { rarities: ['R', 'X'] }, rg), true);
  assert.equal(multiFilterMatch(null, { types: ['spirit'] }, rg), false);
  assert.equal(multiFilterMatch(red, null, rg), true);
  // 已選標籤
  const tags = filterTagList({
    query: '龍', types: ['spirit'], colors: ['red', 'blue'], rarities: ['X'],
    set: 'BS01', owned: 'missing', favorite: true, effectChips: ['破壞'],
    costMin: 2, costMax: 12, bpMin: 0, bpMax: 9000, mode: 'or',
  });
  const ids = tags.map((t) => t.id);
  for (const id of ['query', 'type:spirit', 'color:red', 'color:blue', 'rarity:X', 'set', 'owned', 'favorite', 'effect:破壞', 'cost', 'bp', 'mode'])
    assert.ok(ids.includes(id), id);
  assert.match(tags.find((t) => t.id === 'cost').label, /費用 2–12\+/);
  assert.deepEqual(filterTagList({}), []);
  assert.deepEqual(filterTagList(null), []);
  const cards = read('client/js/cardsUI.js');
  for (const needle of ['data-filter-dim', 'card-filter-mode', 'filter-result-count', 'data-remove-tag', 'card-cost-min-num', 'multiFilterMatch', 'filterTagList'])
    assert.ok(cards.includes(needle), needle);
  for (const [w, h] of [...portrait, ...landscape]) {
    const a = filterPortraitAudit({ width: w, height: h });
    assert.ok(a.noHorizontalOverflow && a.tappable && a.resultCountSticky, `${w} 篩選`);
  }
  assert.ok(css.includes('.filter-chip { min-height: 44px;'));
  assert.ok(css.includes('.filter-tag { min-height: 40px;'));
  ok('篩選器多維度多選 OR/AND、費用數字同步、標籤可移除、即時結果數');
}
{
  // 禁限表：真實 banlist.json 分區＋db accessor＋誠實來源
  const banlistData = JSON.parse(read('shared/data/banlist.json'));
  const db = createCardDatabase({
    cardsData: { cards: [] }, setsData: { sets: [], standardRotation: { cutoffDate: '2020-01-01', blockWindows: {} } }, banlistData,
  });
  const std = db.banlist('standard');
  const ete = db.banlist('eternal');
  assert.equal(std.entries.length, banlistData.standard.length);
  assert.deepEqual(std.entries, ete.entries, '官方單一清單兩賽制同表');
  assert.equal(db.banlist('unlimited').entries.length, 0, '無制限不套用');
  assert.ok(std.updatedAt && std.source, '來源/適用日帶出');
  const sections = banlistSections(std.entries);
  assert.deepEqual(sections.map((s) => s.status), ['banned', 'limited1', 'limited2', 'limited20']);
  const total = sections.reduce((sum, s) => sum + s.cardIds.length, 0);
  assert.equal(total, std.entries.length, '分區總數＝清單總數');
  assert.ok(sections[0].cardIds.length > 0 && sections[1].cardIds.length > 0);
  assert.deepEqual(banlistSections(null).map((s) => s.cardIds.length), [0, 0, 0, 0], '無資料不硬造');
  const html = read('client/index.html');
  const app = read('client/js/app.js');
  for (const needle of ['banlist-btn', 'banlist-panel', 'banlist-root'])
    assert.ok(html.includes(needle), needle);
  for (const needle of ['data-ban-format', 'data-ban-lookup', '目前無', '官方為單一清單', 'banlistSections'])
    assert.ok(app.includes(needle), needle);
  for (const [w, h] of [...portrait, ...landscape]) {
    const a = banlistPortraitAudit({ width: w, height: h });
    assert.ok(a.noHorizontalOverflow && a.tappable && a.switchBtnH >= 48, `${w} 禁限表`);
  }
  assert.ok(css.includes('.banlist-format-btn { flex: 1 1 30%; min-height: 48px;'));
  ok(`禁限表頁（賽制切換/四分區共 ${total} 張/來源標示/無資料不硬造）`);
}
{
  // 大廳標籤＋狀態
  const now = 1_700_000_000_000;
  const waiting = lobbyRoomTags(
    { format: 'standard', hasPassword: true, waitingSince: now - 5 * 60000, spectatorCount: 2 }, now);
  assert.equal(waiting.status, 'waiting');
  assert.deepEqual(waiting.tags.map((t) => t.kind),
    ['waiting', 'format', 'password', 'hide-hands', 'wait', 'spectators']); // 批次94 觀戰權限標籤
  assert.match(waiting.tags[4].label, /已等 5 分鐘/);
  const playing = lobbyRoomTags(
    { format: 'eternal', nicknames: ['A', 'B'], turnNumber: 7, spectatorCount: 0 }, now);
  assert.equal(playing.status, 'playing');
  assert.ok(playing.tags.some((t) => t.label === '🔴 對戰中'));
  assert.ok(playing.tags.some((t) => t.label === '第 7 回合'));
  assert.ok(playing.tags.some((t) => t.label === '公開加入'));
  const bare = lobbyRoomTags(null, now);
  assert.equal(bare.status, 'waiting');
  assert.ok(!bare.tags.some((t) => t.kind === 'wait'), '缺 waitingSince 不顯示假分鐘');
  const play = read('client/js/playUI.js');
  for (const needle of ['lobbyRoomTags', 'lobby-room-tags', 'lobby-room--waiting', 'lobby-room--playing'])
    assert.ok(play.includes(needle), needle);
  for (const [w, h] of [...portrait, ...landscape]) {
    const a = lobbyTagsAudit({ width: w, height: h });
    assert.ok(a.noHorizontalOverflow && a.tappable && a.tagsWrap, `${w} 大廳標籤`);
  }
  assert.ok(css.includes('.lobby-tag { display: inline-flex;'));
  ok('大廳房間標籤＋狀態（等待/對戰中/賽制/密碼/等待分鐘/回合/觀戰）');
}
console.log(`test-improvements76-ui: ${n} 組全過`);
