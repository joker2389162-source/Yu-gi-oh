// 批次45：防卡死總檢（soft-lock 逃生門/錯誤邊界/開局路徑/場上卡可見性）。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import { OPENING_PATHS, openingModeFor, pendingStates, progressSignature, isStuck, renderSafely }
  from '../../client/js/softLock.js';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import { aiRunMainStep, aiRunCoreStep, aiPickAttacker, aiRunFlashWindows, aiAutoResolveBurst } from '../../shared/engine/ai.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v108-improvements106'); ok('版本號 v108-improvements106');
assert.match(read('client/sw.js'), /bs-shell-v108/); ok('SW v47');

// 1 開局路徑全表：每種入口 full/fixed 明確，fixed 必有明示文案
{
  assert.ok(OPENING_PATHS.length >= 11);
  for (const p of OPENING_PATHS) assert.ok(['full', 'fixed'].includes(p.mode), p.id);
  assert.equal(openingModeFor({}).mode, 'full');
  assert.equal(openingModeFor({ recordMode: 'pve' }).fullOpening, true);
  for (const fixed of [{ recordMode: 'tutorial' }, { story: {} }, { daily: {} },
    { chapter2: true }, { coop: {} }]) {
    const o = openingModeFor(fixed);
    assert.equal(o.mode, 'fixed'); assert.ok(o.notice.includes('跳過猜拳'));
  }
  const play = read('client/js/playUI.js');
  assert.ok(play.includes('openingModeFor({ recordMode, story, daily, chapter2, coop })'),
    'startLocalMatch 用單一來源判定開局');
  assert.ok(play.includes('match.autoMsg = opening.notice'), 'fixed 開局明示');
  ok('開局路徑全驗證');
}

// 2 pending 盤點：每種等待都有逃生門
{
  assert.equal(pendingStates({ winner: 0 })[0].id, 'ended');
  const all = pendingStates({ winner: null, pendingFirstPlayer: { phase: 'rps' },
    pendingMulligan: {}, pendingEffectChoice: {}, pendingAttack: { flashPhase: 'preBlock' },
    pendingBurstHint: {} });
  assert.deepEqual(all.map((p) => p.id),
    ['firstPlayer', 'mulligan', 'effectChoice', 'attack', 'burst']);
  for (const p of all) { assert.ok(p.label && p.escape, p.id); }
  assert.deepEqual(pendingStates({ winner: null }), []);
  ok('pending 狀態盤點＋逃生門');
}

// 3 卡住判定＋進度簽章
{
  assert.equal(isStuck({ now: 100000, lastProgressAt: 1000, waiting: true }), true);
  assert.equal(isStuck({ now: 20000, lastProgressAt: 1000, waiting: true }), false);
  assert.equal(isStuck({ now: 100000, lastProgressAt: 1000, waiting: false }), false);
  const a = progressSignature({ turnCounter: 1, currentStep: 'main', log: [1] });
  const b = progressSignature({ turnCounter: 1, currentStep: 'main', log: [1, 2] });
  assert.notEqual(a, b);
  ok('卡住判定');
}

// 4 錯誤邊界：render 例外不拋、onError 被呼叫、onError 本身壞也不拋
{
  let seen = null;
  const bad = renderSafely(() => { throw new Error('boom'); }, (e) => { seen = e; });
  assert.equal(bad.ok, false); assert.equal(seen.message, 'boom');
  assert.equal(renderSafely(() => {}, () => {}).ok, true);
  assert.equal(renderSafely(() => { throw new Error('x'); },
    () => { throw new Error('y'); }).ok, false);
  const play = read('client/js/playUI.js');
  assert.ok(play.includes('render-error-panel') && play.includes('render-retry-btn'),
    '錯誤邊界面板接線');
  assert.ok(play.includes('escape-cancel-btn') && play.includes('bf-stuck-hint'),
    '逃生門接線');
  ok('錯誤邊界');
}

// 5 場上卡可見性 CSS 稽核（自己/對手、直式/橫式）
{
  const css = read('client/css/style.css');
  assert.match(css, /\.battlefield \.field-card \{ visibility: visible/);
  assert.match(css, /\.battlefield \.field-card \.bs-card-art \{ display: block; opacity: 1/);
  assert.match(css, /\.bf-stuck-hint \{[^}]*z-index: 98/);
  assert.match(css, /\.bf-stuck-hint button \{ min-height: 44px/);
  ok('場上卡可見性＋提示列熱區');
}

// 6 引擎走局 20 種子：猜拳→換牌→T1→AI 回合→玩家 T3（防卡死回歸）
{
  const dataDir = join(__dirname, '../../shared/data');
  const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
  const db = createCardDatabase({
    cardsData: { cards: [...load('cards.json').cards, ...load('cards-supplement.json').cards] },
    setsData: load('sets.json'), banlistData: load('banlist.json'),
    symbolsData: load('symbols.json'),
    costSymbolsOverridesData: load('cost-symbols-overrides.json'),
  });
  const starters = load('starters.json').starters.filter((s) => s.group === 'standard');
  let reached = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const g = new Game([starters[seed % starters.length], starters[(seed + 3) % starters.length]], db,
      { seed, humanPlayers: [0], aiDifficulties: { 1: 'easy' },
        mulliganPhase: true, firstPlayerChoice: true });
    g.start();
    assert.ok(g.pendingFirstPlayer, `seed${seed} 猜拳出現`);
    g.rpsChoice(0, 'rock');
    if (g.pendingFirstPlayer?.choices[1] === undefined) g.rpsChoice(1, 'scissors');
    if (g.pendingFirstPlayer?.phase === 'choose') g.chooseFirstPlayer(g.pendingFirstPlayer.chooser, 0);
    assert.ok(g.pendingMulligan, `seed${seed} 換牌出現`);
    while (g.pendingMulligan) g.mulliganDecision(g.mulliganPlayerIdx, false);
    let guard = 0;
    while (g.currentStep !== 'main' && guard++ < 10) g.nextStep();
    for (const id of [...g.players[0].hand]) { try { g.summon(0, id); break; } catch { /* 下一張 */ } }
    guard = 0;
    while (g.activePlayerIndex === 0 && guard++ < 10) g.nextStep();
    assert.equal(g.activePlayerIndex, 1, '交給 AI');
    let beats = 0; let aiMainBeat = null;
    while (g.activePlayerIndex === 1 && g.winner === null && beats++ < 120) {
      if (g.pendingEffectChoice) break;
      if (g.pendingBurstHint?.ownerIdx === 0) { g.declineBurst(0); continue; }
      if (g.pendingAttack) {
        aiRunFlashWindows(g, [1], 'easy'); aiAutoResolveBurst(g, 1, 'easy');
        if (g.pendingAttack?.flashPriority === 0) { g.passFlash(0); continue; }
        if (g.pendingAttack && (g.pendingAttack.flashPhase === 'block' || !g.pendingAttack.flashPhase)) { g.declareBlock(0, null); continue; }
        if (g.pendingAttack) { aiRunFlashWindows(g, [1], 'easy'); continue; }
        continue;
      }
      if (g.currentStep === 'core') { aiRunCoreStep(g, 1); g.nextStep(); }
      else if (g.currentStep === 'main' || g.currentStep === 'main2') {
        const key = `${g.turnCounter}:${g.currentStep}`;
        if (!aiMainBeat || aiMainBeat.key !== key) aiMainBeat = { key, state: {} };
        const acts = aiRunMainStep(g, 1, 'easy', { maxPlays: 1, beatState: aiMainBeat.state });
        if (acts.moreMain && !g.pendingEffectChoice) continue;
        aiMainBeat = null;
        if (!g.pendingEffectChoice) g.nextStep();
      } else if (g.currentStep === 'attack') {
        const pick = aiPickAttacker(g, 1, 'easy');
        if (!pick) g.nextStep();
        else g.declareAttack(1, pick.instance.uid, pick.designatedUid || null);
      } else g.nextStep();
    }
    if (g.activePlayerIndex === 0 && g.turnNumber >= 3) reached++;
  }
  assert.ok(reached >= 18, `推進到玩家 T3: ${reached}/20`);
  ok(`引擎走局到 T3（${reached}/20）`);
}
console.log(`test-improvements45-ui: ${n} groups passed`);
