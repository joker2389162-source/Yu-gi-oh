// 批次77：對戰紀錄時間軸/首頁雙入口可選預組/效果關鍵字多選 AND-OR/直式禁限與標籤列。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import { logTimeline, logCardTags } from '../../client/js/battlefield.js';
import {
  pickQuickFormatDecks, quickDeckStorageKey, homeDeckSelectAudit,
  banlistFilterPortraitAudit, filterTagList,
} from '../../client/js/batch73Ux.js';
import { cardMatchesEffect, EFFECT_KEYWORD_CHIPS } from '../../client/js/cardsUI.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v112-improvements110');
assert.match(read('client/sw.js'), /bs-shell-v112/);
ok('版本號 v112-improvements110＋SW v79');
const css = read('client/css/style.css');
const portrait = [[390, 844], [360, 640], [540, 1171]];
const landscape = [[844, 390], [1440, 900]];
{
  // 時間軸：T1/T2 分回合、卡名標籤、開局組、uid/壞資料不崩
  const names = { A: '龍騎士', B: '小精靈' };
  const nameOf = (id) => names[id] || null;
  const entries = [
    { type: 'game-start' },
    { type: 'step', turn: 1, activePlayer: 0 },
    { type: 'summon', player: 0, cardId: 'A' },
    { type: 'step', turn: 2, activePlayer: 1 },
    { type: 'declare-attack', player: 1, cardId: 'B', targetCardId: 'A', targetPlayer: 0 },
    { type: 'effect', player: 1, cardId: 'u16', target: 'u9' },
    null, 'junk',
  ];
  const tl = logTimeline(entries, 0, nameOf);
  assert.deepEqual(tl.map((g) => g.tLabel), ['T2', 'T1', '開局'], '新回合在前、T 標籤');
  assert.match(tl[0].label, /第 2 回合・對手回合/);
  const atk = tl[0].rows.find((r) => r.entry.type === 'declare-attack');
  assert.equal(atk.key, true);
  assert.ok(atk.tags.some((t) => t.includes('小精靈')), '主卡標籤');
  assert.ok(atk.tags.some((t) => t.includes('龍騎士')), '目標卡標籤');
  const eff = tl[0].rows.find((r) => r.entry.type === 'effect');
  assert.deepEqual(eff.tags, [], 'uid 不查名不崩');
  assert.deepEqual(logCardTags(null, nameOf, 0), []);
  assert.deepEqual(logTimeline(null, 0, nameOf), []);
  assert.deepEqual(logTimeline('junk', null, () => { throw new Error('x'); }), []);
  const play = read('client/js/playUI.js');
  for (const needle of ['logTimeline', 'bf-log-tlabel', 'bf-log-tag'])
    assert.ok(play.includes(needle), needle);
  assert.ok(css.includes('.bf-log-tlabel {'));
  assert.ok(css.includes('.bf-log-tag {'));
  ok('對戰紀錄時間軸（T1/T2 分回合＋卡名標籤＋壞資料防禦）');
}
{
  // 雙入口可選預組：選了用那副、未選/不存在隨機、AI 不同副
  const pool = [{ id: 's1' }, { id: 's2' }, { id: 's3' }];
  const seq = [0.99, 0];
  const rng = () => seq.shift() ?? 0;
  const chosen = pickQuickFormatDecks(pool, 's2', rng);
  assert.equal(chosen.myDeck.id, 's2');
  assert.equal(chosen.chosen, true);
  assert.notEqual(chosen.aiDeck.id, 's2', 'AI 另一副');
  const random = pickQuickFormatDecks(pool, '', () => 0);
  assert.equal(random.myDeck.id, 's1');
  assert.equal(random.chosen, false);
  assert.notEqual(random.aiDeck.id, 's1');
  const stale = pickQuickFormatDecks(pool, 'gone', () => 0);
  assert.equal(stale.chosen, false, '已不存在的選擇退回隨機');
  assert.equal(pickQuickFormatDecks([], 's1'), null);
  assert.equal(pickQuickFormatDecks(null), null);
  assert.equal(pickQuickFormatDecks([{ id: 'only' }], 'only', () => 0).aiDeck.id, 'only');
  assert.equal(quickDeckStorageKey('standard'), 'bs_quick_deck_standard');
  assert.equal(quickDeckStorageKey('eternal'), 'bs_quick_deck_eternal');
  const html = read('client/index.html');
  const app = read('client/js/app.js');
  const play = read('client/js/playUI.js');
  for (const needle of ['home-deck-standard', 'home-deck-eternal'])
    assert.ok(html.includes(needle), needle);
  for (const needle of ['quick-deck-standard', 'quick-deck-eternal', 'pickQuickFormatDecks', 'quickDeckStorageKey'])
    assert.ok(play.includes(needle), needle);
  assert.ok(app.includes('home-deck-') && app.includes('quickDeckStorageKey'), '首頁下拉接線');
  for (const [w, h] of [...portrait, ...landscape]) {
    const a = homeDeckSelectAudit({ width: w, height: h });
    assert.ok(a.noHorizontalOverflow && a.tappable && a.iosNoZoom, `${w}x${h} 預組下拉`);
  }
  assert.ok(css.includes('.home-deck-pick select'));
  ok('首頁雙入口可選預組（選/隨機/AI 另一副/首頁與對戰頁共用選擇）');
}
{
  // 效果關鍵字多選：AND 預設、OR 任一、擴充 chips、標籤
  const card = { textZh: '【召喚時】破壞對手1隻精靈。', text: '' };
  assert.equal(cardMatchesEffect(card, { chips: ['破壞', '召喚時'] }), true, 'AND 全命中');
  assert.equal(cardMatchesEffect(card, { chips: ['破壞', '抽牌'] }), false, 'AND 缺一不命中');
  assert.equal(cardMatchesEffect(card, { chips: ['破壞', '抽牌'], chipMode: 'or' }), true, 'OR 任一命中');
  assert.equal(cardMatchesEffect(card, { chips: ['抽牌', '封印'], chipMode: 'or' }), false);
  assert.equal(cardMatchesEffect(card, { chips: [] }), true);
  assert.equal(cardMatchesEffect(card, { terms: ['破壞'], chips: ['抽牌'], chipMode: 'or' }), false, '自由詞仍 AND');
  for (const label of ['召喚時', '攻擊時', '破壞時', '手牌', '核心', '生命'])
    assert.ok(EFFECT_KEYWORD_CHIPS.some((c) => c.label === label), label);
  const tags = filterTagList({ effectChips: ['破壞', '抽牌'], effectChipMode: 'or' });
  assert.ok(tags.some((t) => t.id === 'effectMode'), 'OR 模式標籤可移除');
  assert.ok(!filterTagList({ effectChips: ['破壞'], effectChipMode: 'or' })
    .some((t) => t.id === 'effectMode'), '單選不顯示模式標籤');
  const cards = read('client/js/cardsUI.js');
  for (const needle of ['card-effect-chip-mode', 'effect-chip-count', 'chipMode', 'effectMode'])
    assert.ok(cards.includes(needle), needle);
  ok('篩選器效果關鍵字多選（AND/OR 切換＋擴充關鍵字＋已選數）');
}
{
  // 直式禁限表/篩選標籤列
  for (const [w, h] of [...portrait, ...landscape]) {
    const a = banlistFilterPortraitAudit({ width: w, height: h });
    assert.ok(a.noHorizontalOverflow && a.tappable && a.tagsScrollable, `${w}x${h} 禁限/標籤`);
  }
  assert.ok(css.includes('.banlist-format-row { flex-wrap: nowrap; }'));
  assert.ok(css.includes('.filter-tags { flex-wrap: nowrap; overflow-x: auto;'));
  assert.ok(css.includes('.filter-tag { flex: none; min-height: 44px; }'));
  ok('直式禁限表/篩選標籤列複查（賽制鈕一列三等分、標籤列橫捲、熱區44）');
}
console.log(`test-improvements77-ui: ${n} 組全過`);
