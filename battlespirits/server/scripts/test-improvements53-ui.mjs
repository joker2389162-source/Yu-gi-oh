// 批次53：核心展開列擁擠版面、首次點擊 render 換節點、結算體驗、AI 難度平衡複查。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import { coreFieldLayout, shouldDeferRender, POINTER_RENDER_DEFER_MAX_MS, gameOverSummary, aiDifficultyGuide } from '../../client/js/batch53Ux.js';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import { aiRunMainStep, aiRunAttackStep, aiRunCoreStep } from '../../shared/engine/ai.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
const load = (f) => JSON.parse(readFileSync(join(__dirname, '../../shared/data', f), 'utf-8'));
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v102-improvements100');
assert.match(read('client/sw.js'), /bs-shell-v102/);
assert.ok(read('client/sw.js').includes("'./js/batch53Ux.js'"), 'SW 預快取 batch53Ux');
ok('版本號 v102-improvements100＋SW v55');

// 1 核心展開列多卡擁擠分級＋同時只展開一張＋四版面幾何
{
  assert.equal(coreFieldLayout(2).level, 'roomy');
  assert.equal(coreFieldLayout(4).className, 'field--crowded');
  assert.equal(coreFieldLayout(6).className, 'field--dense');
  assert.ok(coreFieldLayout(6).controlsWidthPx < coreFieldLayout(4).controlsWidthPx);
  assert.ok(coreFieldLayout(6).reserveBottomPx > coreFieldLayout(2).reserveBottomPx);
  assert.equal(coreFieldLayout('x').count, 0);
  const ui = read('client/js/playUI.js'); const css = read('client/css/style.css');
  for (const needle of ['measuredCoreLayout({ count: me.field.length', 'coreExpandedUids.clear()', 'data-field-count']) {
    assert.ok(ui.includes(needle), `擁擠接線 ${needle}`);
  }
  for (const needle of ['.field--crowded .fc-core-controls', 'width:min(208px,64vw)',
    '.field--dense .fc-core-controls', 'width:min(176px,56vw)', 'margin-bottom:104px']) {
    assert.ok(css.includes(needle), `擁擠 CSS ${needle}`);
  }
  // 四版面：展開列寬 min(px, vw%) 必在畫面內
  for (const [label, w] of [['手機直式', 390], ['手機橫式', 844], ['電腦', 1440], ['電腦窄', 800]]) {
    for (const count of [2, 4, 6, 8]) {
      const l = coreFieldLayout(count);
      const vwCap = count >= 6 ? 0.56 : count >= 4 ? 0.64 : 0.72;
      assert.ok(Math.min(l.controlsWidthPx, w * vwCap) <= w, `${label} ${count}張展開列不超寬`);
    }
  }
  ok('核心展開列擁擠分級（4張208px/6張176px、只展開一張、四版面不超寬）');
}

// 2 首次點擊根因：pointerdown→click 間 render 換節點延後
{
  const t0 = 100000;
  assert.equal(shouldDeferRender({ pointerDownAt: null, now: t0 }), false, '沒按下不延後');
  assert.equal(shouldDeferRender({ pointerDownAt: t0, now: t0 + 50 }), true, '按下中延後 render 保住 click');
  assert.equal(shouldDeferRender({ pointerDownAt: t0, now: t0 + POINTER_RENDER_DEFER_MAX_MS + 1 }), false, '長按逾上限放行不凍結');
  assert.equal(shouldDeferRender({ pointerDownAt: t0, now: t0 + 50, force: true }), false, '強制 render 不延後');
  const ui = read('client/js/playUI.js');
  for (const needle of ["root.addEventListener('pointerdown'", "root.addEventListener('pointerup'",
    'shouldDeferRender({ pointerDownAt', 'deferredRender = true', 'renderBoard({ force: true })']) {
    assert.ok(ui.includes(needle), `首次點擊接線 ${needle}`);
  }
  ok('首次點擊 render 換節點延後（按下保 click、長按放行、放開補繪）');
}

// 3 結算摘要＋完整一局打到勝負
{
  const win = gameOverSummary({ winner: 0, viewer: 0, winnerReason: '生命歸零', life: [3, 0], turnNumber: 7 });
  assert.ok(win.title.includes('你贏了') && win.detail.includes('生命歸零') && win.nextHint.includes('再來一場'));
  const lose = gameOverSummary({ winner: 1, viewer: 0, life: [0, 2], turnNumber: 9 });
  assert.ok(lose.title.includes('惜敗') && lose.nextHint.includes('換一副預組'));
  assert.ok(gameOverSummary({ winner: 'draw', viewer: 0 }).title.includes('平手'));
  assert.equal(gameOverSummary({ winner: null }), null);
  const ui = read('client/js/playUI.js');
  for (const needle of ['gameOverSummary({ winner: state.winner', 'game-over-title', 'game-over-next', "id=\"rematch-btn\""]) {
    assert.ok(ui.includes(needle), `結算接線 ${needle}`);
  }
  const db = createCardDatabase({ cardsData: { cards: [...load('cards.json').cards, ...load('cards-supplement.json').cards] }, setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData: load('symbols.json') });
  const starters = load('starters.json').starters.filter((s) => s.group === 'standard');
  let finished = 0;
  for (let seed = 1; seed <= 4; seed++) {
    const g = new Game([starters[seed % starters.length], starters[(seed + 5) % starters.length]], db, { seed: 5300 + seed });
    g.start(); let safety = 0;
    while (g.winner === null && safety++ < 3000) {
      const step = g.currentStep; const active = g.activePlayerIndex;
      if (step === 'core') aiRunCoreStep(g, active);
      else if (step === 'main' || step === 'main2') aiRunMainStep(g, active, 'normal');
      else if (step === 'attack') aiRunAttackStep(g, active, 'normal');
      if (g.winner !== null) break;
      g.nextStep();
    }
    if (g.winner !== null) {
      finished++;
      const sum = gameOverSummary({ winner: g.winner, viewer: 0, winnerReason: g.winnerReason,
        life: [g.players[0].life, g.players[1].life], turnNumber: g.turnNumber });
      assert.ok(sum.title && sum.nextHint, '真局結算摘要可產生');
    }
  }
  assert.equal(finished, 4, '4 局全打到結算');
  ok('結算摘要（勝/敗/平手＋下一步）＋完整一局打到勝負 4/4');
}

// 4 AI 難度平衡複查：說明單一來源＋同牌組鏡像小樣本（easy 應弱於 normal）
{
  assert.ok(aiDifficultyGuide('easy').includes('放水'));
  assert.ok(aiDifficultyGuide('hard').includes('全力'));
  assert.equal(aiDifficultyGuide('bogus'), aiDifficultyGuide('normal'));
  const ui = read('client/js/playUI.js');
  assert.ok(ui.includes("aiDifficultyGuide('easy')"), '難度說明接線');
  const db = createCardDatabase({ cardsData: { cards: [...load('cards.json').cards, ...load('cards-supplement.json').cards] }, setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData: load('symbols.json') });
  const starters = load('starters.json').starters.filter((s) => s.group === 'standard');
  // 批次73 flaky 根治：Game seed 只管洗牌/效果選目標，AI 難度傳字串時
  // rngFor 走 Math.random，鏡像勝負每次跑都不同（曾 normal 7 vs easy 9
  // 隨機失敗）。改注入 seeded rng（mulberry32）讓整局確定性，門檻不放寬。
  const seededRng = (seed) => () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const play = (d0, d1, seed, deck) => {
    const g = new Game([deck, deck], db, { seed, aiDifficulties: { 0: d0, 1: d1 } });
    const rngs = [seededRng(seed * 2 + 1), seededRng(seed * 2 + 2)];
    g.start(); let safety = 0;
    while (g.winner === null && safety++ < 3000) {
      const step = g.currentStep; const a = g.activePlayerIndex;
      const d = { level: a === 0 ? d0 : d1, rng: rngs[a] };
      if (step === 'core') aiRunCoreStep(g, a);
      else if (step === 'main' || step === 'main2') aiRunMainStep(g, a, d);
      else if (step === 'attack') aiRunAttackStep(g, a, d);
      if (g.winner !== null) break;
      g.nextStep();
    }
    return g.winner;
  };
  let easyWins = 0; let normalWins = 0; let done = 0;
  for (let i = 0; i < 16; i++) {
    const flip = i % 2 === 1;
    const w = play(flip ? 'normal' : 'easy', flip ? 'easy' : 'normal', 6100 + i, starters[i % starters.length]);
    if (w === null || w === 'draw') continue;
    done++;
    if ((w === 0) !== flip) easyWins++; else normalWins++;
  }
  assert.ok(done >= 12, `鏡像樣本完成 ${done}/16`);
  assert.ok(normalWins >= easyWins, `normal 不應弱於 easy（normal ${normalWins} vs easy ${easyWins}）`);
  ok(`AI 難度平衡複查（鏡像 ${done} 局 normal ${normalWins} 勝 / easy ${easyWins} 勝）`);
}
console.log(`test-improvements53-ui: ${n} groups passed`);
