// 批次44：部署更新體驗、新手引導、對手資訊條、音效/BGM 體驗。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION, parseAppVersion, isNewerVersion, UPDATE_CHECK_MS } from '../../client/js/pwa.js';
import { opponentSummary, opponentSummaryText } from '../../client/js/battlefield.js';
import { ONBOARDING_STEPS } from '../../client/js/onboarding.js';
import { aiNeedsDrive } from '../../client/js/boardUx.js';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import { aiRunMainStep, aiRunCoreStep, aiPickAttacker, aiRunFlashWindows, aiAutoResolveBurst } from '../../shared/engine/ai.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v52-improvements50'); ok('版本號 v52-improvements50');
assert.match(read('client/sw.js'), /bs-shell-v52/); ok('SW v47');

// 1 更新：版本比對＋註冊/檢查策略
{
  assert.deepEqual(parseAppVersion("export const APP_VERSION = 'v52-improvements50';"),
    { shell: 52, batch: 50, label: 'v52-improvements50' });
  assert.equal(parseAppVersion('no version'), null);
  assert.ok(isNewerVersion('v53-improvements51')); // 批次50：相對目前版號的下一版
  assert.ok(isNewerVersion('v52-improvements50', 'v49-improvements46'));
  assert.ok(!isNewerVersion('v52-improvements50'));
  assert.ok(!isNewerVersion('v48-improvements99'));
  assert.equal(UPDATE_CHECK_MS, 5 * 60 * 1000);
  const pwa = read('client/js/pwa.js');
  assert.ok(pwa.includes("updateViaCache: 'none'"), 'SW script 不吃 HTTP 快取');
  assert.ok(pwa.includes("cache: 'no-store'") && pwa.includes('checkRemoteVersion'), '主動比對伺服器版本');
  assert.ok(pwa.includes('pwa-banner-btn--prominent') && pwa.includes("role', 'alert'"), '新版橫幅明顯');
  assert.ok(pwa.includes("'online'") && pwa.includes("'pageshow'"), '回前景/連線立即查');
  const sw = read('client/sw.js');
  assert.ok(sw.includes("cache: 'no-cache'"), '程式碼 fetch 繞 HTTP 快取');
  ok('部署更新體驗（版本比對/檢查頻率/橫幅）');
}

// 2 新手引導指向快速開始
{
  const play = ONBOARDING_STEPS.find((s) => s.id === 'play');
  assert.ok(play.body.includes('第一次玩：教學對局') && play.body.includes('快速對電腦'));
  const last = ONBOARDING_STEPS[ONBOARDING_STEPS.length - 1];
  assert.ok(last.body.includes('再來一場'));
  ok('新手引導指向快速開始與結算再戰');
}

// 3 對手資訊條
{
  const p = { life: 4, handCount: 3, reserve: 5, deckCount: 28, cardTrash: [1, 2], burstZoneCount: 1 };
  const s = opponentSummary(p);
  assert.deepEqual(s.map((x) => x.value), [4, 3, 5, 28, 2, 1]);
  assert.ok(opponentSummaryText(p).includes('生命 4') && opponentSummaryText(p).includes('棄牌 2'));
  assert.deepEqual(opponentSummary({}).map((x) => x.value), [0, 0, 0, 0, 0, 0]);
  const ui = read('client/js/playUI.js');
  assert.ok(ui.includes('bf-opp-summary') && ui.includes('opponentSummary(opp)'));
  const css = read('client/css/style.css');
  assert.ok(css.includes('.bf-opp-summary') && css.includes('pointer-events: none'), '資訊條不擋點擊');
  assert.ok(css.includes('.battlefield--portrait .bf-opp-stat'), '直式縮小');
  ok('對手資訊彙總條');
}

// 4 音效/BGM
{
  const sound = read('client/js/sound.js');
  assert.ok(sound.includes('音效音量 ${pct}%') && sound.includes('aria-valuetext'), '音量百分比');
  assert.ok(sound.includes('拉 BGM 音量＝想聽，自動開啟'), '拉 BGM 音量自動開啟');
  assert.ok(sound.includes('拉動即開啟'));
  ok('音效/BGM 開關與音量體驗');
}

// 5 P0 AI soft-lock：看門狗判定＋演出例外安全
{
  const base = { mode: 'pve', activePlayerIndex: 1, aiIndex: 1, winner: null };
  assert.ok(aiNeedsDrive(base), 'AI start 步驟該驅動');
  assert.ok(!aiNeedsDrive({ ...base, activePlayerIndex: 0 }));
  assert.ok(!aiNeedsDrive({ ...base, pendingEffectChoice: { playerIdx: 0 } }), '等真人選擇不驅動');
  assert.ok(aiNeedsDrive({ ...base, pendingEffectChoice: { playerIdx: 1 } }), 'AI 自己的選擇要驅動');
  assert.ok(!aiNeedsDrive({ ...base, pendingBurstHint: { ownerIdx: 0 } }));
  assert.ok(!aiNeedsDrive({ ...base, pendingAttack: { flashPhase: 'preBlock', flashPriority: 0 } }), '等真人 Flash');
  assert.ok(aiNeedsDrive({ ...base, pendingAttack: { flashPhase: 'preBlock', flashPriority: 1 } }));
  assert.ok(!aiNeedsDrive({ ...base, winner: 0 }));
  const ui = read('client/js/playUI.js');
  assert.ok(ui.includes('startAiWatchdog') && ui.includes('aiNeedsDrive({'), '看門狗接線');
  assert.ok(ui.includes("console.error('[aiBeat]'"), 'aiBeat 例外不卡死');
  ok('P0 AI soft-lock 看門狗');
}

// 6 P0 開局流程：hints 與跳過猜拳/重抽解耦
{
  const ui = read('client/js/playUI.js');
  assert.ok(ui.includes("hints: body.querySelector('#pve-tutorial').checked"), '選預組開始傳 hints 非 tutorial');
  assert.ok(ui.includes('openingModeFor({ recordMode, story, daily, chapter2, coop })'), '只有固定情境跳過開局（批次45 單一來源）');
  assert.ok(!ui.includes('mulliganPhase: !tutorial'), '舊耦合已移除');
  ok('P0 猜拳/換牌不再被提示 checkbox 跳過');
}

// 7 P0 自己精靈可見＋直式重疊 CSS
{
  const css = read('client/css/style.css');
  assert.ok(css.includes('.battlefield .fc-core-controls') && css.includes('position: absolute'), '核心控制列絕對定位');
  assert.ok(css.includes('.bf-half .field { overflow-y: visible'), '場地不裁切卡圖');
  assert.ok(css.includes('.battlefield > .hand-sheet { z-index: 97; }'), '手牌面板在結束回合之上');
  const ui = read('client/js/playUI.js');
  assert.ok(ui.includes('對手場上還沒有精靈') && ui.includes('你場上還沒有精靈'), '空場標示分邊');
  ok('P0 精靈可見與直式重疊');
}

// 8 引擎走局：玩家 T1 召喚→結束回合→AI 完整回合→玩家 T3（多種子）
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
    const a = starters[seed % starters.length];
    const b = starters[(seed + 3) % starters.length];
    const g = new Game([a, b], db, { seed, humanPlayers: [0],
      aiDifficulties: { 1: 'easy' }, mulliganPhase: true, firstPlayerChoice: true });
    g.start();
    assert.ok(g.pendingFirstPlayer, '猜拳階段存在');
    g.rpsChoice(0, 'rock');
    if (g.pendingFirstPlayer?.choices[1] === undefined) g.rpsChoice(1, 'scissors');
    if (g.pendingFirstPlayer?.phase === 'choose') g.chooseFirstPlayer(g.pendingFirstPlayer.chooser, 0);
    assert.ok(g.pendingMulligan, '換牌階段存在');
    while (g.pendingMulligan) g.mulliganDecision(g.mulliganPlayerIdx, false);
    let guard = 0;
    while (g.currentStep !== 'main' && guard++ < 10) g.nextStep();
    for (const id of [...g.players[0].hand]) { try { g.summon(0, id); break; } catch { /* 下一張 */ } }
    guard = 0;
    while (g.activePlayerIndex === 0 && guard++ < 10) g.nextStep();
    assert.equal(g.activePlayerIndex, 1, '交給 AI');
    // AI beats（複刻 playUI aiBeat＋真人 passFlash/不攔截）
    let beats = 0; let aiMainBeat = null;
    while (g.activePlayerIndex === 1 && g.winner === null && beats++ < 120) {
      if (g.pendingEffectChoice) {
        if (g.pendingEffectChoice.playerIdx === 0) break;
        break;
      }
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
    else console.log(`seed ${seed} 未達 T3: active=${g.activePlayerIndex} turn=${g.turnNumber} step=${g.currentStep} beats=${beats} pendingChoice=${g.pendingEffectChoice?.playerIdx}`);
  }
  assert.ok(reached >= 18, `AI 回合推進到玩家 T3: ${reached}/20`);
  ok(`引擎走局 AI 完整回合→玩家 T3（${reached}/20）`);
}

console.log(`test-improvements44-ui: ${n} groups passed`);
