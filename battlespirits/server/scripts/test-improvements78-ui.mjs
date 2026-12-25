// 批次78：AI 預組也可選/紀錄卡名標籤開詳情/直式大廳房間列表/首頁在線人數直式。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import { logTimeline, logCardTagItems } from '../../client/js/battlefield.js';
import {
  pickQuickFormatDecks, quickAiDeckStorageKey,
  lobbyRoomPortraitAudit, homePresencePortraitAudit,
} from '../../client/js/batch73Ux.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v108-improvements106');
assert.match(read('client/sw.js'), /bs-shell-v108/);
ok('版本號 v108-improvements106＋SW v80');
const css = read('client/css/style.css');
const portrait = [[390, 844], [360, 640], [540, 1171]];
const landscape = [[844, 390], [1440, 900]];
{
  // AI 預組也可選：選了用那副、同副鏡像不擋、未選/不存在隨機另一副
  const pool = [{ id: 's1' }, { id: 's2' }, { id: 's3' }];
  const both = pickQuickFormatDecks(pool, 's2', () => 0, 's3');
  assert.equal(both.myDeck.id, 's2'); assert.equal(both.aiDeck.id, 's3');
  assert.equal(both.chosen, true); assert.equal(both.aiChosen, true);
  const mirror = pickQuickFormatDecks(pool, 's1', () => 0, 's1');
  assert.equal(mirror.aiDeck.id, 's1', '明選同副＝鏡像對局');
  const aiOnly = pickQuickFormatDecks(pool, '', () => 0, 's3');
  assert.equal(aiOnly.myDeck.id, 's1'); assert.equal(aiOnly.aiDeck.id, 's3');
  const gone = pickQuickFormatDecks(pool, 's1', () => 0, 'nope');
  assert.notEqual(gone.aiDeck.id, 's1', 'AI 選擇不存在退回隨機另一副');
  assert.equal(gone.aiChosen, false);
  assert.equal(pickQuickFormatDecks([], 's1', Math.random, 's2'), null);
  assert.equal(quickAiDeckStorageKey('standard'), 'bs_quick_ai_deck_standard');
  assert.equal(quickAiDeckStorageKey('eternal'), 'bs_quick_ai_deck_eternal');
  const play = read('client/js/playUI.js');
  const app = read('client/js/app.js');
  const html = read('client/index.html');
  for (const id of ['quick-ai-deck-standard', 'quick-ai-deck-eternal'])
    assert.ok(play.includes(id), id);
  for (const id of ['home-ai-deck-standard', 'home-ai-deck-eternal'])
    assert.ok(html.includes(id) && app.includes('home-ai-deck-'), id);
  assert.ok(play.includes('quickAiDeckStorageKey(format)'), '對戰頁讀 AI 選擇');
  ok('AI 預組也可選（雙入口/快速對電腦共用選擇、鏡像不擋）');
}
{
  // 紀錄點卡名標籤開詳情：tagItems 帶 cardId、按鈕走 data-zoom-card
  const names = { A: '龍騎士', B: '小精靈' };
  const nameOf = (id) => names[id] || null;
  const items = logCardTagItems(
    { type: 'declare-attack', player: 1, cardId: 'B', targetCardId: 'A', targetPlayer: 0 },
    nameOf, 0);
  assert.deepEqual(items.map((i) => i.cardId), ['B', 'A']);
  assert.ok(items[0].label.includes('小精靈') && items[1].label.includes('龍騎士'));
  assert.deepEqual(logCardTagItems({ type: 'effect', cardId: 'u16' }, nameOf, 0), [], 'uid 不產生標籤');
  assert.deepEqual(logCardTagItems(null, nameOf, 0), []);
  const tl = logTimeline([
    { type: 'step', turn: 1, activePlayer: 0 },
    { type: 'summon', player: 0, cardId: 'A' },
  ], 0, nameOf);
  assert.equal(tl[0].rows[0].tagItems[0].cardId, 'A');
  assert.ok(tl[0].rows[0].tags[0].includes('龍騎士'), '舊 tags 字串相容');
  const play = read('client/js/playUI.js');
  assert.ok(play.includes('bf-log-tag--btn'), '標籤按鈕化');
  assert.ok(play.includes('data-zoom-card="${escHtml(t.cardId)}"'), '點標籤開詳情');
  assert.ok(css.includes('.bf-log-tag--btn {'));
  ok('對戰紀錄點卡名標籤開詳情');
}
{
  for (const [w, h] of [...portrait, ...landscape]) {
    const a = lobbyRoomPortraitAudit({ width: w, height: h });
    assert.equal(a.noHorizontalOverflow, true, `lobby ${w}`);
    assert.equal(a.actionBtnH, 48);
    const p = homePresencePortraitAudit({ width: w, height: h });
    assert.equal(p.noHorizontalOverflow, true, `presence ${w}`);
    assert.equal(p.fullRow, true);
  }
  assert.ok(css.includes('.lobby-room { flex-direction: column;'), '直式房間列堆疊');
  assert.ok(css.includes('.home-presence { flex: 1 1 100%; text-align: center;'), '在線人數整列置中');
  ok('直式大廳房間列表＋首頁在線人數版面稽核');
}
console.log(`test-improvements78-ui: ${n} groups passed`);
