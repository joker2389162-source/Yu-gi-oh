// 批次48：完整一局摩擦清單/預組搜尋收藏/棄牌看效果/無障礙稽核。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import {
  JOURNEY_FRICTIONS, searchStarters, applyStarterSearch, toggleStarterFavorite,
  loadStarterFavorites, saveStarterFavorites, contrastRatio, meetsContrast,
  TOUCH_TARGET_SELECTORS, TOUCH_TARGET_MIN_PX,
} from '../../client/js/journeyUx.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v112-improvements110');
assert.match(read('client/sw.js'), /bs-shell-v112/);
assert.ok(read('client/sw.js').includes('journeyUx.js'), 'SW 預快取 journeyUx');
ok('版本號 v112-improvements110＋SW v50');

// 1 摩擦清單：首頁到結算每步都有修法
{
  assert.ok(JOURNEY_FRICTIONS.length >= 8);
  for (const step of ['首頁', '選預組', '開局', '攻擊', '結算']) {
    assert.ok(JOURNEY_FRICTIONS.some((f) => f.step === step && f.fix), `摩擦清單含 ${step}`);
  }
  ok('完整一局摩擦清單');
}

// 2 預組搜尋/收藏（真 starters.json）
{
  const starters = JSON.parse(read('shared/data/starters.json')).starters;
  assert.equal(starters.length, 68, '預組 68 副');
  const byName = searchStarters(starters, starters[0].name.slice(0, 2));
  assert.ok(byName.some((s) => s.id === starters[0].id), '依名稱搜到');
  const official = starters.find((s) => s.meta?.sourceSet);
  if (official) assert.ok(searchStarters(starters, official.meta.sourceSet.toLowerCase())
    .some((s) => s.id === official.id), '依官方代碼搜到（不分大小寫）');
  assert.equal(searchStarters(starters, '').length, 68);
  assert.equal(searchStarters(starters, '不存在的預組xyz').length, 0);
  const favs = toggleStarterFavorite([], starters[5].id);
  const sorted = applyStarterSearch(starters, { favorites: favs });
  assert.equal(sorted[0].id, starters[5].id, '收藏排前面');
  assert.deepEqual(applyStarterSearch(starters, { favorites: favs, favoritesOnly: true }).map((s) => s.id), favs);
  assert.deepEqual(toggleStarterFavorite(favs, starters[5].id), [], '再按取消收藏');
  const store = { v: null, getItem() { return this.v; }, setItem(k, v) { this.v = v; } };
  saveStarterFavorites(favs, store);
  assert.deepEqual(loadStarterFavorites(store), favs, '收藏存讀');
  const play = read('client/js/playUI.js');
  for (const needle of ['starter-search', 'starter-fav-only', 'pve-fav-toggle', 'applyStarterSearch']) {
    assert.ok(play.includes(needle), `playUI 接線 ${needle}`);
  }
  ok('預組搜尋/收藏');
}

// 3 對戰中看效果：棄牌點卡放大、放大圖 Esc/焦點/dialog
{
  const play = read('client/js/playUI.js');
  assert.ok(play.includes('trash-card-btn') && play.includes('openCardZoom(safeCard(db,cardBtn.dataset.cardId))'), '棄牌區點卡看效果');
  assert.ok((play.match(/aria-modal/g) || []).length >= 1 && play.includes("e.key === 'Escape'"), '放大圖 dialog＋Esc');
  const cv = read('client/js/cardView.js');
  assert.ok(cv.includes('aria-modal') && cv.includes("e.key === 'Escape'") && cv.includes('card-zoom-close\')?.focus'), '卡表放大圖 Esc＋焦點');
  ok('看效果體驗');
}

// 4 無障礙：對比 AA＋關鍵熱區 ≥44px
{
  assert.ok(meetsContrast('#e8ecf1', '#14171c'), '主文字對比 AA');
  assert.ok(meetsContrast('#9aa5b4', '#262c37'), '次文字對比 AA');
  assert.ok(contrastRatio('#000000', '#ffffff') > 20);
  assert.equal(contrastRatio('red', '#fff'), null);
  const css = read('client/css/style.css');
  for (const sel of TOUCH_TARGET_SELECTORS) {
    assert.ok(css.includes(sel), `CSS 有 ${sel}`);
    let best = 0;
    for (let idx = css.indexOf(sel); idx >= 0; idx = css.indexOf(sel, idx + 1)) {
      const m = /min-height:\s*(\d+)px/.exec(css.slice(idx, idx + 320));
      if (m) best = Math.max(best, Number(m[1]));
    }
    assert.ok(best >= TOUCH_TARGET_MIN_PX, `${sel} 熱區 ≥44px（${best}）`);
  }
  assert.ok(css.includes(':focus-visible'), '焦點可見');
  ok('無障礙對比/熱區');
}
// 5 P0 回歸：快速對電腦開局（猜拳待決）自動步驟不得推進撞錯誤邊界
{
  const { shouldAutoAdvance } = await import('../../client/js/boardUx.js');
  const base = { step: 'start', isMyTurn: true, winner: null, autoEnabled: true };
  assert.equal(shouldAutoAdvance({ ...base, pendingFirstPlayer: { phase: 'rps' } }), false, '猜拳待決不自動推進');
  assert.equal(shouldAutoAdvance({ ...base, pendingMulligan: { playerIdx: 0 } }), false, '換牌待決不自動推進');
  assert.equal(shouldAutoAdvance(base), true, '一般 start 仍自動推進');
  const play = read('client/js/playUI.js');
  assert.ok(play.includes('pendingFirstPlayer: g.pendingFirstPlayer'), '本機 autoAdvance 傳開局待決');
  assert.ok(play.includes('pendingFirstPlayer: st.pendingFirstPlayer'), '線上 autoAdvance 傳開局待決');
  assert.ok(play.includes('render-error-detail') && play.includes('e?.message'), '錯誤面板顯示實際錯誤');
  assert.ok(play.includes('saveLocalResume(match)'), '回選單先存續局');
  assert.ok(play.includes('renderedOk && !guidedUi'), '渲染失敗不掛引導浮層');
  // 引擎走局：完整開局猜拳→選先攻→換牌→進回合不拋錯
  const { createCardDatabase } = await import('../../shared/engine/cardDatabase.js');
  const { Game } = await import('../../shared/engine/game.js');
  const load = (f) => JSON.parse(read(f));
  const db = createCardDatabase({ cardsData: { cards: [...load('shared/data/cards.json').cards, ...load('shared/data/cards-supplement.json').cards] }, setsData: load('shared/data/sets.json'), banlistData: load('shared/data/banlist.json') });
  const std = load('shared/data/starters.json').starters.filter((x) => x.group === 'standard');
  const g = new Game([std[0], std[1]], db, { humanPlayers: [0], aiDifficulties: { 1: 'easy' }, mulliganPhase: true, firstPlayerChoice: true });
  g.start();
  assert.ok(g.pendingFirstPlayer && g.currentStep === 'start');
  g.rpsChoice(0, 'rock'); g.rpsChoice(1, 'scissors');
  if (g.pendingFirstPlayer?.phase === 'choose') g.chooseFirstPlayer(g.pendingFirstPlayer.chooser, 0);
  while (g.pendingMulligan) g.mulliganDecision(g.mulliganPlayerIdx, false);
  assert.equal(g.pendingFirstPlayer, null);
  ok('P0 開局自動推進回歸');
}
console.log(`test-improvements48-ui: ${n} groups passed`);
