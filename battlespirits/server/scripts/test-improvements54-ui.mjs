// 批次54：AI 平衡全量（60局鏡像）、擁擠實際卡寬量測、教學全流程走查、故事模式複查。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import { measuredCoreLayout, storyStageGuide, TUTORIAL_WALKTHROUGH, payBreakdown, attackerLabel, flashTargetGuide } from '../../client/js/batch54Ux.js';
import { costPreview } from '../../client/js/softLock.js';
import { TUTORIAL_PAGES, stepHint } from '../../client/js/tutorial.js';
import { GUIDED_STEPS, createGuidedTutorial } from '../../client/js/guidedTutorial.js';
import { CHAPTER2_MISSIONS } from '../../client/js/tutorialChapter2.js';
import { CHAPTER3_LESSONS, gradeChapter3Answer } from '../../client/js/tutorialChapter3.js';
import { STORY_STAGES, STORY_SIDE_STAGES, STORY_DIFFICULTY_LABELS, storySpecialText, isStoryStageUnlocked, nextStoryStage } from '../../client/js/story.js';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import { aiRunMainStep, aiRunAttackStep, aiRunCoreStep } from '../../shared/engine/ai.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
const load = (f) => JSON.parse(readFileSync(join(__dirname, '../../shared/data', f), 'utf-8'));
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v128-improvements126');
assert.match(read('client/sw.js'), /bs-shell-v128/);
assert.ok(read('client/sw.js').includes("'./js/batch54Ux.js'"), 'SW 預快取 batch54Ux');
ok('版本號 v128-improvements126＋SW v57');

// 1 擁擠實際卡寬量測分級（四版面）
{
  const views = [['手機直式', 390, 844], ['手機橫式', 844, 390], ['電腦', 1440, 900], ['電腦窄', 800, 1000]];
  for (const [label, w, h] of views) {
    for (const count of [1, 2, 4, 6, 8]) {
      const l = measuredCoreLayout({ count, viewportW: w, viewportH: h });
      assert.ok(l.controlsWidthPx <= Math.min(320, w * 0.86) + 1, `${label} ${count}張展開列不超上限（批次118 放寬兩列不蓋卡）`);
      assert.ok(l.controlsWidthPx >= 132 || l.controlsWidthPx >= w * 0.86 - 1, `${label} 展開列可操作下限`);
      assert.ok(l.cardWidthPx >= 52 && l.cardWidthPx <= 128, `${label} 卡寬量測合理 ${l.cardWidthPx}`);
    }
    const few = measuredCoreLayout({ count: 2, viewportW: w, viewportH: h });
    const many = measuredCoreLayout({ count: 8, viewportW: w, viewportH: h });
    assert.ok(many.slotWidthPx < few.slotWidthPx, `${label} 張數多欄寬變窄`);
    assert.ok(many.controlsWidthPx <= few.controlsWidthPx, `${label} 擁擠展開列不變寬`);
  }
  // 同張數不同版面量測不同：直式 6 張比電腦 6 張更擠
  const phone = measuredCoreLayout({ count: 6, viewportW: 390, viewportH: 844 });
  const desk = measuredCoreLayout({ count: 6, viewportW: 1440, viewportH: 900 });
  assert.ok(phone.slotWidthPx < desk.slotWidthPx, '直式欄寬小於電腦');
  assert.equal(measuredCoreLayout({ count: 'x' }).count, 0);
  const ui = read('client/js/playUI.js'); const css = read('client/css/style.css');
  for (const needle of ['measuredCoreLayout({ count: me.field.length', '--fc-controls-w:', 'data-card-width']) {
    assert.ok(ui.includes(needle), `量測接線 ${needle}`);
  }
  assert.ok(css.includes('width:min(var(--fc-controls-w,248px),72vw)'), '量測 CSS');
  ok('擁擠實際卡寬量測（四版面欄寬/卡寬/展開列上限）');
}

// 2 教學全流程走查
{
  assert.equal(TUTORIAL_WALKTHROUGH.length, 6);
  assert.ok(TUTORIAL_PAGES.length >= 8, '引導頁齊全');
  const allText = TUTORIAL_PAGES.map((p) => p.title + p.body).join('');
  for (const needle of ['猜拳', '重抽', '魂核心', '不用 Flash']) {
    assert.ok(allText.includes(needle), `教學頁含 ${needle}`);
  }
  assert.ok(!allText.includes('推進到下一步驟') && !allText.includes('放棄 Flash 優先權'),
    '教學文案無舊按鈕名稱');
  for (const step of ['start', 'core', 'draw', 'refresh', 'main', 'attack', 'main2', 'end']) {
    const hint = stepHint({ winner: null, step, isMyTurn: true, turnNumber: 3, reserve: 4, myFieldCount: 1, hasAffordableHand: true, hasAttacker: true });
    assert.ok(typeof hint === 'string' && hint.length > 0, `stepHint ${step}`);
    assert.ok(!hint.includes('推進到下一步驟'), `stepHint ${step} 無舊按鈕名`);
  }
  // 引導 11 步依序以事件/確認完成
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  const tut = createGuidedTutorial({ storage });
  let guard = 0;
  while (!tut.done && guard++ < 30) {
    const step = tut.current();
    tut.advance(step.events.includes('confirm') ? 'confirm' : step.events[0]);
  }
  assert.ok(tut.done, '引導 11 步可走完');
  assert.equal(GUIDED_STEPS.length, 11);
  assert.ok(CHAPTER2_MISSIONS.length >= 4 && CHAPTER2_MISSIONS.every((m) => m.title && m.text && typeof m.goal === 'function'));
  for (const lesson of CHAPTER3_LESSONS) {
    assert.ok(gradeChapter3Answer(lesson.id, lesson.quiz.answer).correct, `第三章 ${lesson.id} 正解可判分`);
    assert.ok(!gradeChapter3Answer(lesson.id, (lesson.quiz.answer + 1) % lesson.quiz.choices.length).correct);
  }
  ok('教學全流程走查（引導頁/八步驟提示/引導11步/第二章/第三章/文案一致）');
}

// 3 故事模式複查：35 關資料完整＋導覽摘要
{
  const starters = load('starters.json').starters;
  const starterIds = new Set(starters.map((s) => s.id));
  for (const stage of [...STORY_STAGES, ...STORY_SIDE_STAGES]) {
    assert.ok(stage.title && stage.intro && stage.outro && stage.hint, `${stage.id} 劇情齊全`);
    assert.ok(starterIds.has(stage.opponentDeckId), `${stage.id} 對手預組存在 ${stage.opponentDeckId}`);
    assert.ok(STORY_DIFFICULTY_LABELS[stage.difficulty], `${stage.id} 難度合法`);
    assert.ok(typeof storySpecialText(stage) === 'string' && storySpecialText(stage).length > 0);
  }
  assert.equal(STORY_STAGES.length, 30); assert.equal(STORY_SIDE_STAGES.length, 5);
  const fresh = { cleared: {}, updatedAt: 0 };
  assert.ok(isStoryStageUnlocked(STORY_STAGES[0], fresh));
  assert.ok(!isStoryStageUnlocked(STORY_STAGES[1], fresh));
  assert.equal(nextStoryStage(fresh).id, 'story-1');
  const locked = storyStageGuide({ stage: STORY_STAGES[1], unlocked: false, stageNumber: 2 });
  assert.ok(locked.statusText.includes('尚未解鎖') && locked.ctaText.includes('通關前一關'));
  const cleared = storyStageGuide({ stage: STORY_STAGES[0], unlocked: true, cleared: { turns: 6, attempts: 3 }, stageNumber: 1 });
  assert.ok(cleared.statusText.includes('最佳 6 回合') && cleared.ctaText.includes('重打'));
  const ui = read('client/js/playUI.js');
  assert.ok(ui.includes('storyStageGuide({ stage, unlocked, cleared'), '故事導覽接線');
  ok('故事模式複查（35關資料完整/解鎖鏈/導覽摘要）');
}

// 4 AI 平衡全量：同牌組鏡像各 60 局（種子固定可重現）
{
  const db = createCardDatabase({ cardsData: { cards: [...load('cards.json').cards, ...load('cards-supplement.json').cards] }, setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData: load('symbols.json') });
  const starters = load('starters.json').starters.filter((s) => s.group === 'standard');
  const play = (d0, d1, seed, deck) => {
    const g = new Game([deck, deck], db, { seed, aiDifficulties: { 0: d0, 1: d1 } });
    g.start(); let safety = 0;
    while (g.winner === null && safety++ < 3000) {
      const step = g.currentStep; const a = g.activePlayerIndex; const d = a === 0 ? d0 : d1;
      if (step === 'core') aiRunCoreStep(g, a);
      else if (step === 'main' || step === 'main2') aiRunMainStep(g, a, d);
      else if (step === 'attack') aiRunAttackStep(g, a, d);
      if (g.winner !== null) break;
      g.nextStep();
    }
    return g.winner;
  };
  const mirror60 = (d0, d1) => {
    let w0 = 0; let w1 = 0; let other = 0;
    for (let i = 0; i < 60; i++) {
      const winner = play(d0, d1, 54000 + i * 7, starters[i % starters.length]);
      if (winner === 0) w0++; else if (winner === 1) w1++; else other++;
    }
    console.log(`  mirror60 ${d0} vs ${d1}: ${w0}:${w1} other=${other}`);
    return { w0, w1, other };
  };
  const en = mirror60('easy', 'normal');
  assert.ok(en.w0 < en.w1, `easy 弱於 normal（${en.w0}:${en.w1}）`);
  assert.ok(en.w0 >= 8, `easy 不至於完全放水（勝 ${en.w0}/60）`);
  const nh = mirror60('normal', 'hard');
  assert.ok(nh.w0 < nh.w1, `hard 強於 normal（${nh.w0}:${nh.w1}）`);
  const nn = mirror60('normal', 'normal');
  assert.ok(nn.w0 + nn.w1 >= 55, 'normal 鏡像多數分勝負');
  ok('AI 平衡全量 60 局鏡像（easy<normal<hard、easy 不過度放水）');
}

// 5 v54 完整一局實測摩擦修復
{
  // 付費明細：費用5折抵2上場放核0? 實付3儲備4應足夠不需場上補
  const b = payBreakdown({ cost: 5, alleviation: 2, minCores: 0, reserve: 4 });
  assert.equal(b.total, 3); assert.equal(b.needFromField, 0);
  assert.ok(b.text.includes('同色折抵') && b.text.includes('儲備足夠'));
  const b2 = payBreakdown({ cost: 4, alleviation: 1, minCores: 2, reserve: 4 });
  assert.equal(b2.total, 5); assert.equal(b2.needFromField, 1);
  assert.ok(b2.text.includes('上場放核 2') && b2.text.includes('還差 1'));
  assert.ok(costPreview({ cost: 4, costTotal: 5, reserve: 4, minCores: 2 }).text.includes('上場放核'));
  assert.equal(attackerLabel(null), '攻擊精靈');
  assert.ok(flashTargetGuide({ sourceName: '閃光', remaining: 1 }).includes('自動回到攻擊結算'));
  const ui = read('client/js/playUI.js'); const css = read('client/css/style.css');
  for (const needle of ['playCostParts(card, me)', '已出招…', 'state.winner === null && prompt',
    'state.winner === null && ctx.opponentThinking', 'attackerLabel(attackerCard)', 'flashTargetGuide({ sourceName, remaining })']) {
    assert.ok(ui.includes(needle), `摩擦接線 ${needle}`);
  }
  assert.ok(!ui.includes('const total = (card.cost || 0) + minCores'), '付費面板不再用未折抵費用');
  for (const needle of ['.battlefield .game-over{max-height:72dvh', '.bf-dialogs{max-height:34dvh}']) {
    assert.ok(css.includes(needle), `摩擦 CSS ${needle}`);
  }
  const ai = read('shared/engine/ai.js');
  assert.ok(ai.includes('簡單展開節奏放慢'), '簡單 AI 展開放慢');
  ok('v54 實測摩擦（猜拳回饋/手牌同步/結算清理/面板不遮/付費明細/Flash引導/簡單節奏）');
}
console.log(`test-improvements54-ui: ${n} groups passed`);
