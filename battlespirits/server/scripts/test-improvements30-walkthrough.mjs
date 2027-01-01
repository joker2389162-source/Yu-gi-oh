// 批次30 子任務B：完整一局自動走查（項目4）。
//
// 目的：模擬人類玩家從 UI 入口對應的引擎 API 走完「教學局」與「一般局」
// 每一步，防止核心動作再漏（教訓：結束回合按不到、核心不能搬、沒魂核心）。
//
// 覆蓋：
//  1. 靜態對照：rulesAudit.STEP_ACTION_AUDIT 八步驟 × 每個動作都有 ui 說明，
//     engine 欄位（/ 分隔逐一）都是 Game.prototype 上真實存在的方法；
//     BOARD_INFO_AUDIT 欄位在 getState 快照真的有；guidedTutorial 11 步的
//     事件在 playUI 都有 notify 來源；TUTORIAL_MISSIONS 依序可達。
//  2. 靜態 UI 入口：playUI 原始碼含核心按鈕 id/class 與 handler 綁定
//     （next-step-btn、核心 −/＋/搬→/魂核心、攔截、Flash pass、爆發、
//     效果選擇、投降選單…），diagnostics pointer-events/觸控熱區稽核通過。
//  3. 構造情境逐一真操作：nextStep 八步驟（先攻首回合跳過 core/attack/main2）、
//     playCard 召喚、attachCore/detachCore/moveCoreBetweenField/swapSoulCore、
//     declareAttack→passFlash×2→declareBlock（不攔截）、setBurst、
//     activateBurst/skipBurst、combineBrave/separateBrave、kourinPlace、
//     pendingEffectChoice 四種 kind（target/search/optional/chooseEffect）
//     以 chooseEffectTarget/skipEffectChoice/resolveOptionalChoice 清空、surrender。
//  4. 完整一局（雙人類、固定 seed、deterministic）：
//     - 教學局 STD-RED vs STD-BLUE（playUI.startTutorialMatch 同預組）：
//       走到 winner（非投降），八步驟全出現，引導事件餵 createGuidedTutorial
//       走完 11 步，TUTORIAL_MISSIONS 8 個任務在真局中依序觸發。
//     - 一般局（永恆）ETR-RED vs ETR-BLUE：走到 winner，驗證永恆無 main2、
//       爆發真觸發後 skip 一次 + activate 至少一次、optional/target 選擇出現。
//     每一步（每個狀態）都斷言 boardUx.boardViewFlags / actionPrompt /
//     stepHint / nextStepLabel 給人類正確可用入口（canAdvance 等）。
//
// 已知限制（非本檔可修，整合者留意）：
//  - rulesAudit 有一個 engine 欄位寫 'getState.cardTrash'（非方法名）；
//    本檔以「getState 方法存在 + 快照 players[].cardTrash 存在」驗證。
//  - 爆發構造情境直接注入 pendingBurstHint（同批次28測試作法）模擬引擎
//    已開的觸發窗口；真觸發窗口由永恆完整局覆蓋（activate/skip 皆真發生）。
//  - chooseEffect 構造情境用 _enqueueClause 直接入列（同批次29測試作法），
//    因自然觸發需特定盤面；UI 入口本身與其他 kind 共用 effect-choice 面板。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import { TURN_STEPS } from '../../shared/engine/rules.js';
import { parseCardEffects } from '../../shared/engine/effects.js';
import {
  boardViewFlags, actionPrompt, nextStepLabel, shouldAutoAdvance, isAutoStep,
  TUTORIAL_MISSIONS, nextMission,
} from '../../client/js/boardUx.js';
import { STEP_ACTION_AUDIT, BOARD_INFO_AUDIT, actionsForStep, auditSummary }
  from '../../client/js/rulesAudit.js';
import { GUIDED_STEPS, createGuidedTutorial } from '../../client/js/guidedTutorial.js';
import { TUTORIAL_PAGES, stepHint } from '../../client/js/tutorial.js';
import { auditPointerEvents, auditTouchTargets } from '../../client/js/diagnostics.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const db = createCardDatabase({
  cardsData: load('cards.json'), setsData: load('sets.json'),
  banlistData: load('banlist.json'), symbolsData: load('symbols.json'),
});
const starters = load('starters.json').starters;
const deckById = (id) => {
  const d = starters.find((s) => s.id === id);
  assert.ok(d, `預組 ${id} 存在`);
  return d;
};

// 斷言計數：check/eq/throwsCheck 每執行一次 +1（含完整局每一步的不變量）。
let checks = 0;
let sections = 0;
const check = (cond, msg) => { checks++; assert.ok(cond, msg); };
const eq = (actual, expected, msg) => { checks++; assert.equal(actual, expected, msg); };
const throwsCheck = (fn, re, msg) => { checks++; assert.throws(fn, re, msg); };
const section = (name) => { sections++; console.log('ok -', name); };

const inst = (uid, cardId, cores = [1, 1, 1]) => ({
  uid, cardId, cores, summonedTurn: 0, exhausted: false,
  blockedThisTurn: false, attackedThisTurn: false, awakened: false,
  kourinStack: [cardId],
});
const findCard = (pred) => db.allCards().find((c) => !c.id.startsWith('DEMO') && pred(c));

// 通用 pendingEffectChoice 處理（UI 效果選擇面板對應操作）：
// optional 按「發動」、其餘點第一候選、無候選按跳過，直到清空。
function resolvePending(g, stats = null) {
  let guard = 0;
  while (g.pendingEffectChoice && guard++ < 100) {
    const p = g.pendingEffectChoice;
    const kind = p.kind || 'target';
    if (stats) { stats.choiceKinds.add(kind); stats.choices++; }
    check(Array.isArray(p.candidates), `pending ${kind} 有 candidates 陣列（UI 面板資料）`);
    if (kind === 'optional') {
      eq(p.candidates.map((c) => c.key).join(','), 'accept,decline',
        'optional 面板有發動/不發動兩顆按鈕');
      g.resolveOptionalChoice(p.playerIdx, true);
      if (stats) stats.optionalAccept++;
    } else if (p.candidates.length) {
      check(p.candidates.every((c) => c.key), `pending ${kind} 每候選有 key（按鈕 data-key）`);
      g.chooseEffectTarget(p.playerIdx, p.candidates[0].key);
    } else {
      g.skipEffectChoice(p.playerIdx);
    }
  }
  check(!g.pendingEffectChoice, 'pendingEffectChoice 已清空（不卡死）');
}

// playUI playCostTotal 的複刻（未 export；playUI.js:84）：教學任務
// playableHandCount 在真 UI 就是這樣算，走查比照同一公式。
function uiPlayCostTotal(card, me) {
  const isFieldCard = ['spirit', 'nexus', 'ultimate', 'brave'].includes(card.type);
  let minCores = 0;
  if (isFieldCard && Array.isArray(card.bpLevels) && card.bpLevels.length) {
    minCores = card.type === 'ultimate'
      ? (card.bpLevels.find((l) => l.lv === 3) || card.bpLevels[card.bpLevels.length - 1]).cores
      : card.bpLevels[0].cores;
  }
  let alleviation = 0;
  if (card.costAlleviationColor) {
    const matching = me.field.filter((x) =>
      (db.getCard(x.cardId).colors || []).includes(card.costAlleviationColor)).length;
    alleviation = Math.min(matching, card.costAlleviationCount || 1);
  }
  return Math.max(0, card.cost - alleviation) + minCores;
}

// 每個盤面狀態的不變量：人類（決策者）一定看得到正確入口與提示，
// canAdvance 與「有無待處理」一致（結束回合按不到的防呆核心斷言）。
function assertUiInvariants(g, label) {
  const active = g.activePlayerIndex;
  const defender = 1 - active;
  const state = g.getState(active);
  eq(state.step, g.currentStep, `${label} getState.step 一致`);
  eq(state.activePlayerIndex, active, `${label} getState.activePlayerIndex 一致`);
  const free = !g.pendingAttack && !g.pendingEffectChoice && !g.pendingBurstHint;
  const flagsActive = boardViewFlags({
    viewer: active, activePlayerIndex: active, step: g.currentStep,
    pendingAttack: g.pendingAttack, pendingEffectChoice: g.pendingEffectChoice,
    pendingBurstHint: g.pendingBurstHint, winner: g.winner, isBlockViewer: false,
  });
  eq(flagsActive.canAdvance, free && g.winner === null,
    `${label} canAdvance=${flagsActive.canAdvance}（step=${g.currentStep} free=${free}）`);
  eq(flagsActive.isMyTurnMain, free && g.winner === null && ['main', 'main2'].includes(g.currentStep), // 批次128 winner 閘門
    `${label} isMyTurnMain 對應主要步驟`);
  eq(flagsActive.canMoveCore, free && g.winner === null && ['main', 'main2'].includes(g.currentStep),
    `${label} canMoveCore 對應主要步驟（核心自由移動入口）`);
  eq(flagsActive.isMyAttackStep, free && g.winner === null && g.currentStep === 'attack',
    `${label} isMyAttackStep 對應攻擊步驟`);
  eq(flagsActive.isBlockDecision, false, `${label} 攻擊方不是攔截決策者`);
  const flagsDef = boardViewFlags({
    viewer: defender, activePlayerIndex: active, step: g.currentStep,
    pendingAttack: g.pendingAttack, pendingEffectChoice: g.pendingEffectChoice,
    pendingBurstHint: g.pendingBurstHint, winner: g.winner, isBlockViewer: true,
  });
  eq(flagsDef.canAdvance, false, `${label} 防守方不能推進步驟`);
  eq(flagsDef.isBlockDecision,
    g.winner === null && !!g.pendingAttack && g.pendingAttack.flashPhase === 'block' && !g.pendingEffectChoice,
    `${label} 防守方 isBlockDecision 對應攔截窗口`);
  if (g.pendingAttack && ['preBlock', 'postBlock'].includes(g.pendingAttack.flashPhase)) {
    const prio = g.pendingAttack.flashPriority;
    const flagsPrio = boardViewFlags({
      viewer: prio, activePlayerIndex: active, step: g.currentStep,
      pendingAttack: g.pendingAttack, pendingEffectChoice: g.pendingEffectChoice,
      pendingBurstHint: g.pendingBurstHint, winner: g.winner,
      isBlockViewer: prio === defender,
    });
    eq(flagsPrio.isFlashPriority, g.winner === null && !g.pendingEffectChoice,
      `${label} Flash 優先權方 isFlashPriority`);
    eq(flagsPrio.canAdvance, false, `${label} Flash 窗口中不能推進（先 passFlash）`);
  }
  eq(shouldAutoAdvance({
    step: g.currentStep, isMyTurn: true, pendingAttack: g.pendingAttack,
    pendingEffectChoice: g.pendingEffectChoice,
    pendingBurstMine: !!g.pendingBurstHint && g.pendingBurstHint.ownerIdx === active,
    pendingBurst: g.pendingBurstHint, winner: g.winner,
  }), isAutoStep(g.currentStep) && free && g.winner === null,
  `${label} 自動步驟判定（start/core/draw/refresh 且無待處理）`);
  // 決策者視角的行動提示與教學提示都不能是空的（玩家不會不知道按什麼）。
  const decider = g.pendingEffectChoice ? g.pendingEffectChoice.playerIdx
    : g.pendingBurstHint ? g.pendingBurstHint.ownerIdx
      : g.pendingAttack?.flashPhase === 'block' ? defender
        : g.pendingAttack && ['preBlock', 'postBlock'].includes(g.pendingAttack.flashPhase)
          ? g.pendingAttack.flashPriority : active;
  const dState = g.getState(decider);
  const dFlags = boardViewFlags({
    viewer: decider, activePlayerIndex: active, step: g.currentStep,
    pendingAttack: g.pendingAttack, pendingEffectChoice: g.pendingEffectChoice,
    pendingBurstHint: g.pendingBurstHint, winner: g.winner,
    isBlockViewer: decider === defender,
  });
  const prompt = actionPrompt({
    winner: g.winner, viewer: decider, step: g.currentStep,
    isMyTurn: decider === active, turnNumber: g.turnNumber,
    flashPhase: g.pendingAttack?.flashPhase || null,
    isFlashPriority: dFlags.isFlashPriority, isBlockDecision: dFlags.isBlockDecision,
    pendingAttack: g.pendingAttack, pendingEffectChoice: dState.pendingEffectChoice,
    pendingEffectChoiceMine: !!g.pendingEffectChoice
      && g.pendingEffectChoice.playerIdx === decider,
    pendingBurstMine: !!g.pendingBurstHint && g.pendingBurstHint.ownerIdx === decider,
    playableHandCount: dState.players[decider].hand
      .filter((id) => id && uiPlayCostTotal(db.getCard(id), dState.players[decider])
        <= dState.players[decider].reserve).length,
    attackerCount: dState.players[decider].field.filter((c) => !c.exhausted).length,
    blockerCount: dState.players[decider].field.filter((c) => !c.exhausted).length,
  });
  check(typeof prompt === 'string' && prompt.length > 0,
    `${label} actionPrompt 給決策者（P${decider}）明確指示：${prompt}`);
  if (g.winner === null) {
    const hint = stepHint({
      winner: g.winner, step: g.currentStep, isMyTurn: decider === active,
      turnNumber: g.turnNumber, flashPhase: g.pendingAttack?.flashPhase || null,
      isFlashPriority: dFlags.isFlashPriority, isBlockDecision: dFlags.isBlockDecision,
      pendingEffectChoiceMine: !!g.pendingEffectChoice
        && g.pendingEffectChoice.playerIdx === decider,
      pendingBurstMine: !!g.pendingBurstHint && g.pendingBurstHint.ownerIdx === decider,
      reserve: dState.players[decider].reserve,
      myFieldCount: dState.players[decider].field.length,
      oppFieldCount: dState.players[1 - decider].field.length,
      hasAffordableHand: true, hasAttacker: true,
    });
    check(typeof hint === 'string' && hint.length > 0,
      `${label} stepHint 教學提示存在（step=${g.currentStep}）`);
  }
  check(nextStepLabel({
    step: g.currentStep, format: g.format, turnNumber: g.turnNumber, isMyTurn: true,
  }).length > 0, `${label} nextStepLabel（推進/結束回合按鈕文字）存在`);
  return { state, flagsActive, flagsDef };
}

// ===========================================================================
// 1. 靜態對照表：八步驟 × 動作 × UI 入口 × 引擎方法
// ===========================================================================
{
  eq(STEP_ACTION_AUDIT.length, 8, 'STEP_ACTION_AUDIT 有八步驟');
  eq(STEP_ACTION_AUDIT.map((s) => s.step).join(','), TURN_STEPS.join(','),
    '稽核表步驟順序與引擎 TURN_STEPS 一致');
  const summary = auditSummary();
  eq(summary.missingUi, 0, '每個動作都有 ui 與 engine 欄位');
  check(summary.totalActions >= 30, `稽核動作總數 ${summary.totalActions} >= 30`);
  // getState 快照（驗 getState.cardTrash 這類欄位型 engine 標記）
  const probe = new Game([deckById('STD-RED'), deckById('STD-BLUE')], db,
    { seed: 30, humanPlayers: [0, 1] });
  probe.start();
  const snap = probe.getState(0);
  for (const s of STEP_ACTION_AUDIT) {
    check(!!s.label && !!s.auto, `${s.step} 有 label/auto 說明`);
    check(actionsForStep(s.step).length >= 1, `${s.step} 至少一個玩家動作`);
    for (const a of s.actions) {
      check(!!a.name && !!a.ui && !!a.engine, `${s.step}「${a.name}」name/ui/engine 齊全`);
      for (const token of a.engine.split('/').map((t) => t.trim())) {
        if (token.includes('.')) {
          // 已知限制：'getState.cardTrash' 是快照欄位而非方法名。
          const [method, field] = token.split('.');
          eq(typeof Game.prototype[method], 'function',
            `${s.step}「${a.name}」engine ${method} 方法存在`);
          check(field in snap.players[0],
            `${s.step}「${a.name}」快照 players[].${field} 欄位存在`);
        } else {
          eq(typeof Game.prototype[token], 'function',
            `${s.step}「${a.name}」engine 方法 Game.prototype.${token} 存在`);
        }
      }
    }
  }
  // 盤面資訊欄位真的在快照裡（生命/儲備/魂核心/手牌數/牌庫/棄牌/爆發…）
  probe._p(0).field.push(inst('probe-field', probe._p(0).hand[0], [1]));
  const snapField = probe.getState(0).players[0].field[0];
  for (const info of BOARD_INFO_AUDIT) {
    check(!!info.info && !!info.where && !!info.field, `盤面資訊「${info.info}」齊全`);
    if (info.field.includes('[].')) {
      // 'field[].cores/bp'：base 在 players[]、子欄位在 field[] 每張卡上
      const [base, subs] = info.field.split('[].');
      check(base in snap.players[0], `盤面資訊「${info.info}」快照欄位 ${base} 存在`);
      for (const sub of subs.split('/').map((t) => t.trim())) {
        check(sub in snapField, `盤面資訊「${info.info}」field[].${sub} 存在`);
      }
      continue;
    }
    for (const token of info.field.split('/').map((t) => t.trim())) {
      check(token in snap.players[0], `盤面資訊「${info.info}」快照欄位 ${token} 存在`);
    }
  }
  section(`規則稽核表：八步驟 ${summary.totalActions} 動作皆有 UI 入口與引擎方法`);
}

// ===========================================================================
// 2. 引導教學 11 步：事件都有 playUI notify 來源 + 狀態機可走完
// ===========================================================================
const playUiSrc = readFileSync(join(__dirname, '../../client/js/playUI.js'), 'utf8');
{
  eq(GUIDED_STEPS.length, 11, 'GUIDED_STEPS 共 11 步');
  eq(new Set(GUIDED_STEPS.map((s) => s.id)).size, 11, '引導步驟 id 不重複');
  for (const s of GUIDED_STEPS) {
    check(!!s.title && !!s.instruction && !!s.target && !!s.hint,
      `引導「${s.id}」title/instruction/target/hint 齊全`);
    check(Array.isArray(s.events) && s.events.length >= 1, `引導「${s.id}」有推進事件`);
    for (const ev of s.events) {
      if (ev === 'confirm') continue; // 引導卡確認按鈕（guidedTutorial 內部）
      check(playUiSrc.includes(`notify('${ev}')`),
        `引導事件 '${ev}' 在 playUI 有 notify 來源（真操作會推進）`);
    }
  }
  // 餵事件走完 11 步（每步餵第一個非 confirm 事件優先）
  const guided = createGuidedTutorial({ storage: null });
  for (const s of GUIDED_STEPS) {
    eq(guided.current()?.id, s.id, `引導目前步驟 ${s.id}`);
    const ev = s.events.find((e) => e !== 'confirm') || 'confirm';
    const r = guided.advance(ev);
    check(r.advanced, `引導「${s.id}」以事件 ${ev} 推進`);
  }
  check(guided.done, '引導 11 步走完 done');
  eq(guided.current(), null, '引導完成後 current=null');
  eq(guided.progress.completed, 11, '引導 completed=11（無跳步）');
  // 錯誤事件不推進且給 hint；下一步事件先發生會排隊接續
  const g2 = createGuidedTutorial({ storage: null });
  const wrong = g2.advance('attack');
  check(!wrong.advanced && !!wrong.hint, '引導錯誤事件不推進並回 hint');
  eq(g2.current()?.id, 'look-hand', '錯誤事件後仍停在 look-hand');
  const queued = g2.advance('summon');
  check(queued.queued, '下一步事件（summon）先發生會排隊');
  g2.advance('confirm');
  eq(g2.current()?.id, 'attach-core', '排隊事件自動接續（look-hand+summon 一起完成）');
  section('引導式教學 11 步：事件來源齊全、狀態機可走完、排隊接續');
}

// ===========================================================================
// 3. 教學任務/引導頁：依序可達 + 每步驟提示
// ===========================================================================
{
  check(TUTORIAL_PAGES.length >= 6, `教學引導頁 ${TUTORIAL_PAGES.length} >= 6`);
  for (const p of TUTORIAL_PAGES) check(!!p.title && !!p.body, `教學頁「${p.title}」齊全`);
  eq(TUTORIAL_MISSIONS.length, 8, 'TUTORIAL_MISSIONS 共 8 個');
  const ctxFor = {
    goal: {},
    cores: { isMyTurn: true, step: 'main' },
    summon: { isMyTurn: true, step: 'main', myFieldCount: 0, playableHandCount: 1 },
    alleviation: { isMyTurn: true, step: 'main', myFieldCount: 1 },
    attack: { isMyTurn: true, step: 'attack', attackerCount: 1 },
    block: { isBlockDecision: true },
    flash: { isFlashPriority: true },
    life: { myLife: 4, oppLife: 5 },
  };
  const seen = [];
  for (const m of TUTORIAL_MISSIONS) {
    check(!!m.title && !!m.text && typeof m.trigger === 'function',
      `任務「${m.id}」title/text/trigger 齊全`);
    eq(nextMission(ctxFor[m.id], seen)?.id, m.id, `任務「${m.id}」依序可達`);
    seen.push(m.id);
  }
  eq(nextMission(ctxFor.life, seen), null, '任務全講完回 null');
  // 八步驟 stepHint（我的回合）皆有提示；對局結束不顯示
  for (const step of TURN_STEPS) {
    const hint = stepHint({
      winner: null, step, isMyTurn: true, turnNumber: 3, reserve: 4,
      myFieldCount: 1, oppFieldCount: 1, hasAffordableHand: true, hasAttacker: true,
    });
    check(typeof hint === 'string' && hint.length > 0, `stepHint ${step} 有提示`);
  }
  eq(stepHint({ winner: 0, step: 'main', isMyTurn: true }), null, '對局結束 stepHint=null');
  section('教學任務 8 個依序可達、八步驟提示齊全');
}

// ===========================================================================
// 4. 靜態 UI 入口：playUI 按鈕 id/class + handler 綁定 + diagnostics 稽核
// ===========================================================================
{
  const needles = [
    // 推進/結束回合（教訓一）
    'id="next-step-btn"', "querySelector('#next-step-btn')", 'cb.onNextStep',
    // 核心自由移動與魂核心（教訓二、三）
    'fc-core-controls', 'core-minus-btn', 'core-plus-btn', 'core-move-btn', '搬→',
    'soul-swap-btn', '🔴魂放這', '魂回儲備', 'soul-attach-btn', 'soul-detach-btn',
    "querySelectorAll('.core-minus-btn')", "querySelectorAll('.core-plus-btn')",
    "querySelectorAll('.core-move-btn')", "querySelectorAll('.soul-swap-btn')",
    "querySelectorAll('.soul-attach-btn')", "querySelectorAll('.soul-detach-btn')",
    // 出牌/設置爆發/煌臨/Brave 合體分離
    'setburst-btn', '設置爆發', 'kourin-btn', 'direct-brave-btn', '合體召喚',
    'combine-btn', 'separate-btn',
    "querySelectorAll('.setburst-btn')", "querySelectorAll('.kourin-btn')",
    "querySelectorAll('.combine-btn')", "querySelectorAll('.separate-btn')",
    // 攔截/不攔截、Flash pass、爆發發動/先不用
    'block-choice-btn--pass', 'noBlockLifePreviewPlan107', "flashDecisionDelegationPlan",
    'id="pass-flash-btn"', 'decision-primary', "querySelector('#pass-flash-btn')",
    'burst-activate-btn', '發動爆發', 'id="skip-burst-btn"', '先不用',
    "querySelectorAll('.burst-activate-btn')", "querySelector('#skip-burst-btn')",
    // 效果選擇面板、投降選單、教學入口
    'effect-choice-box', 'effect-choice-btn', "querySelectorAll('.effect-choice-btn')",
    'id="surrender-btn"', '🏳️ 投降', 'cb.onSurrender',
    'startTutorialMatch', 'startGuidedTutorial',
    // 引擎 API 對應 handler（本機與線上共用入口名稱）
    'onDeclareBlock', 'onPassFlash', 'onActivateBurst', 'onSkipBurst', 'onChooseEffect',
  ];
  for (const n of needles) check(playUiSrc.includes(n), `playUI 含 UI 入口 ${n}`);
  const css = readFileSync(join(__dirname, '../../client/css/style.css'), 'utf8');
  const pointerViolations = auditPointerEvents(css);
  eq(pointerViolations.length, 0,
    `pointer-events 稽核通過（違規 ${JSON.stringify(pointerViolations)}）`);
  const touchViolations = auditTouchTargets(css);
  eq(touchViolations.length, 0,
    `觸控熱區 >=44px 稽核通過（違規 ${JSON.stringify(touchViolations)}）`);
  // 稽核本身不是永遠回空（負控制）
  eq(auditPointerEvents('.x { pointer-events: none; }').length, 1,
    'pointer-events 稽核抓得到未處理 none 容器（負控制）');
  eq(auditTouchTargets('.bf-next { min-height: 30px; }', { targets: ['.bf-next'] }).length, 1,
    '觸控熱區稽核抓得到小熱區（負控制）');
  section(`靜態 UI 入口 ${needles.length} 項 + pointer-events/觸控熱區稽核`);
}

// ===========================================================================
// 5. 構造情境：八步驟推進 + 召喚 + 核心自由移動/魂核心 + 攻擊/Flash/不攔截
// ===========================================================================
{
  const g = new Game([deckById('STD-RED'), deckById('STD-BLUE')], db,
    { seed: 30, humanPlayers: [0, 1] });
  g.start();
  eq(g._p(0).life, 5, '開局生命 5');
  eq(g._p(0).reserve, 4, '開局儲備 3+魂1=4');
  eq(g._p(0).soulCoreLocation, 'reserve', '開局魂核心在儲備');
  eq(g._p(0).hand.length, 4, '開局手牌 4');
  // 先攻第一回合：start→draw→refresh→main（跳過 core/attack/main2）
  const seq = [g.currentStep];
  assertUiInvariants(g, '構造局 start');
  while (g.currentStep !== 'main') { g.nextStep(); seq.push(g.currentStep); }
  eq(seq.join(','), 'start,draw,refresh,main', '先攻首回合步驟序列（跳過 core）');
  assertUiInvariants(g, '構造局 main');
  // 召喚兩隻便宜精靈（playCard 入口；無召喚效果者優先，避免 pending 干擾核心操作）
  const cheap = db.allCards()
    .filter((c) => c.type === 'spirit' && !c.id.startsWith('DEMO') && c.cost <= 3
      && c.bpLevels?.[0]?.cores === 1 && parseCardEffects(c).length === 0)
    .slice(0, 2);
  eq(cheap.length, 2, '找得到兩隻無效果便宜精靈做核心走查');
  g._p(0).reserve = 20;
  g._p(0).hand = [cheap[0].id, cheap[1].id, ...g._p(0).hand];
  g.playCard(0, 0); resolvePending(g);
  g.playCard(0, 0); resolvePending(g);
  eq(g._p(0).field.length, 2, 'playCard 召喚兩隻上場');
  const [a, b] = g._p(0).field;
  check(a.cores.length >= 1 && b.cores.length >= 1, '召喚時放置最低核心');
  // 魂核心先歸位儲備（召喚支付可能已把魂核心放上卡）
  if (g._p(0).soulCoreLocation !== 'reserve') g.swapSoulCore(0, null);
  eq(g._p(0).soulCoreLocation, 'reserve', '魂核心歸位儲備');
  // attachCore（＋）：儲備-1、卡上+1
  const reserve0 = g._p(0).reserve; const aCores0 = a.cores.length;
  g.attachCore(0, a.uid);
  eq(g._p(0).reserve, reserve0 - 1, 'attachCore 儲備 -1');
  eq(a.cores.length, aCores0 + 1, 'attachCore 卡上核心 +1');
  // detachCore（−）：移回儲備
  g.detachCore(0, a.uid);
  eq(g._p(0).reserve, reserve0, 'detachCore 儲備回復');
  eq(a.cores.length, aCores0, 'detachCore 卡上核心回復');
  // moveCoreBetweenField（搬→）：A→B 不經儲備
  const bCores0 = b.cores.length;
  g.attachCore(0, a.uid); // 先讓 A 多一顆，搬走不低於最低 Lv
  g.moveCoreBetweenField(0, a.uid, b.uid);
  eq(a.cores.length, aCores0, 'moveCoreBetweenField 來源 -1');
  eq(b.cores.length, bCores0 + 1, 'moveCoreBetweenField 目標 +1');
  eq(g._p(0).reserve, reserve0 - 1, 'moveCoreBetweenField 不經儲備');
  // swapSoulCore（🔴魂放這）：與 B 上一般核心同時交換，數量不變
  g.swapSoulCore(0, b.uid);
  eq(g._p(0).soulCoreLocation, b.uid, 'swapSoulCore 魂核心移到 B');
  check(b.soulCore, 'B 標記 soulCore');
  eq(b.cores.length, bCores0 + 1, 'swapSoulCore 核心數量不變（不會消滅）');
  // swapSoulCore(null)（魂回儲備）
  g.swapSoulCore(0, null);
  eq(g._p(0).soulCoreLocation, 'reserve', 'swapSoulCore(null) 魂核心回儲備');
  check(!b.soulCore, 'B soulCore 標記清除');
  // attachCore {soul}（🔴＋）/ detachCore {soul}（🔴−）
  const reserve1 = g._p(0).reserve;
  g.attachCore(0, a.uid, 1, { soul: true });
  eq(g._p(0).soulCoreLocation, a.uid, 'attachCore soul 魂核心上 A');
  eq(g._p(0).reserve, reserve1 - 1, 'attachCore soul 儲備 -1');
  g.detachCore(0, a.uid, 1, { soul: true });
  eq(g._p(0).soulCoreLocation, 'reserve', 'detachCore soul 魂核心回儲備');
  // 非自己回合/非主要步驟不能搬核心（UI canMoveCore=false 的引擎守衛）
  throwsCheck(() => g.attachCore(1, a.uid), /回合|主要/, '對手回合不能 attachCore');
  assertUiInvariants(g, '構造局 main 核心操作後');
  // 推進：main→end（首回合跳過 attack/main2）→對手 start→core→draw→refresh→main
  //       →attack，驗證八步驟在第二回合齊全出現
  const seenSteps = new Set(seq);
  let guard = 0;
  while (!(g.activePlayerIndex === 1 && g.currentStep === 'attack') && guard++ < 30) {
    g.nextStep(); seenSteps.add(g.currentStep);
    assertUiInvariants(g, `構造局推進 ${g.currentStep}`);
    resolvePending(g);
  }
  eq(g.currentStep, 'attack', '推進到對手攻擊步驟');
  throwsCheck(() => g.attachCore(1, g._p(1).field[0]?.uid || 'none'), /主要|找不到/,
    '攻擊步驟不能 attachCore');
  // 再推進到對手 main2，八步驟至此齊全（main2 也可搬核心，canMoveCore=true）
  guard = 0;
  while (g.currentStep !== 'main2' && guard++ < 30) {
    g.nextStep(); seenSteps.add(g.currentStep);
    assertUiInvariants(g, `構造局推進 ${g.currentStep}`);
    resolvePending(g);
  }
  eq(g.currentStep, 'main2', '推進到第二主要步驟');
  for (const s of TURN_STEPS) check(seenSteps.has(s), `八步驟中的 ${s} 已出現`);
  // 回到 P0 回合攻擊步驟：declareAttack→Flash A 雙方 pass→不攔截扣生命
  guard = 0;
  while (!(g.activePlayerIndex === 0 && g.currentStep === 'attack') && guard++ < 30) {
    if (g.pendingEffectChoice) { resolvePending(g); continue; }
    if (g.pendingBurstHint) { g.skipBurst(g.pendingBurstHint.ownerIdx); continue; }
    g.nextStep(); resolvePending(g);
  }
  eq(g.currentStep, 'attack', '回到 P0 攻擊步驟');
  const attacker = g._p(0).field.find((c) => g.canCombat(c, 'attack'));
  check(!!attacker, 'P0 有可攻擊精靈（復甦狀態）');
  const lifeBefore = g._p(1).life;
  g.declareAttack(0, attacker.uid);
  resolvePending(g);
  eq(g.pendingAttack?.flashPhase, 'preBlock', '攻擊宣告進 Flash A（preBlock）');
  eq(g.pendingAttack.flashPriority, 1, 'Flash A 防守方先');
  assertUiInvariants(g, '構造局 Flash A');
  throwsCheck(() => g.passFlash(0), /優先權/, '非優先權方不能 passFlash');
  g.passFlash(1);
  eq(g.pendingAttack.flashPriority, 0, 'passFlash 移交攻擊方');
  g.passFlash(0);
  eq(g.pendingAttack.flashPhase, 'block', '雙方 pass 後進攔截宣告');
  assertUiInvariants(g, '構造局攔截宣告');
  g.declareBlock(1, null); // 不攔截
  resolvePending(g);
  eq(g.pendingAttack, null, '不攔截後戰鬥結算、pendingAttack 清空');
  check(g._p(1).life < lifeBefore, `不攔截扣生命 ${lifeBefore}→${g._p(1).life}`);
  check(attacker.exhausted, '攻擊者疲勞（橫置）');
  section('構造情境：八步驟/召喚/核心自由移動/魂核心/攻擊/Flash/不攔截');
}

// ===========================================================================
// 6. 構造情境：Brave 合體召喚→分離→合體、煌臨、設置爆發→skip/activate
// ===========================================================================
{
  // Brave：playCard 合體召喚（braveTargetUid）→ separateBrave → combineBrave
  const brave = findCard((c) => c.type === 'brave' && /合体条件：コスト4以上/.test(c.text || ''));
  const host = findCard((c) => c.type === 'spirit' && c.cost >= 4);
  check(!!brave && !!host, '找得到 Brave 與合體宿主');
  const g = new Game([deckById('STD-RED'), deckById('STD-BLUE')], db,
    { seed: 30, humanPlayers: [0, 1] });
  g.start();
  while (g.currentStep !== 'main') g.nextStep();
  g._p(0).field.push(inst('host', host.id, [1, 1]));
  g._p(0).reserve = 30;
  g._p(0).hand.unshift(brave.id);
  g.playCard(0, 0, { braveTargetUid: 'host' });
  resolvePending(g);
  const hostInst = g._p(0).field.find((c) => c.uid === 'host');
  eq(hostInst.bravedWith?.[0]?.cardId, brave.id, '合體召喚：Brave 合體到宿主');
  const separated = g.separateBrave(0, 'host', brave.id);
  resolvePending(g);
  check(!!separated && g._p(0).field.length === 2, 'separateBrave 分離回場上');
  g.combineBrave(0, separated.uid, 'host');
  resolvePending(g);
  eq(g._p(0).field.length, 1, 'combineBrave 場上合體後剩 1 體');
  eq(hostInst.bravedWith?.[0]?.cardId, brave.id, 'combineBrave 合體成功');
  section(`Brave 合體召喚/分離/合體 (${brave.id} + ${host.id})`);
}
{
  // 煌臨：kourinPlace 疊放（費用條件卡）
  const kourin = findCard((c) => /《煌臨：コスト5以上》/.test(c.text || ''));
  const expensive = findCard((c) => c.type === 'spirit' && c.cost >= 5);
  check(!!kourin && !!expensive, '找得到煌臨卡與疊放對象');
  const g = new Game([deckById('STD-RED'), deckById('STD-BLUE')], db,
    { seed: 30, humanPlayers: [0, 1] });
  g.start();
  while (g.currentStep !== 'main') g.nextStep();
  g._p(0).field.push(inst('exp', expensive.id, [1, 1, 1, 1]));
  g._p(0).reserve = 10;
  g._p(0).hand.unshift(kourin.id);
  const target = g.kourinPlace(0, 0, 'exp');
  resolvePending(g);
  eq(target.cardId, kourin.id, 'kourinPlace 疊放後卡面換成煌臨卡');
  eq(target.kourinStack.join(','), `${expensive.id},${kourin.id}`, '煌臨疊放歷史記錄');
  check(target.cores.length >= 5, '煌臨移動 1 點核心到疊放後卡上');
  section(`煌臨 kourinPlace (${kourin.id})`);
}
{
  // 設置爆發 setBurst（每回合 1 張）→ 觸發窗口 skipBurst / activateBurst
  const burstCard = findCard((c) => c.burst || /バースト[:：]/.test(c.text || ''));
  check(!!burstCard, '找得到爆發卡');
  const mkBurstGame = () => {
    const g = new Game([deckById('STD-RED'), deckById('STD-BLUE')], db,
      { seed: 30, humanPlayers: [0, 1] });
    g.start();
    while (g.currentStep !== 'main') g.nextStep();
    g._p(0).hand.unshift(burstCard.id, burstCard.id);
    return g;
  };
  { // skip 路徑
    const g = mkBurstGame();
    const placed = g.setBurst(0, 0);
    eq(g._p(0).burstZone.length, 1, 'setBurst 覆蓋設置進爆發區');
    eq(g.burstSetThisTurn, 1, 'burstSetThisTurn=1（getState 暴露）');
    throwsCheck(() => g.setBurst(0, 0), /爆發設置次數/, '同回合第二張 setBurst 被擋');
    throwsCheck(() => g.activateBurst(0, placed.uid), /條件尚未達成/,
      '無觸發窗口不能任意 activateBurst');
    g.pendingBurstHint = { ownerIdx: 0, uids: [placed.uid] }; // 引擎開窗的模擬
    assertUiInvariants(g, '爆發窗口 skip 前');
    eq(boardViewFlags({
      viewer: 0, activePlayerIndex: 0, step: g.currentStep,
      pendingBurstHint: g.pendingBurstHint, winner: null,
    }).canAdvance, false, '爆發窗口未處理 canAdvance=false（先發動或先不用）');
    g.skipBurst(0);
    eq(g.pendingBurstHint, null, 'skipBurst 清除窗口');
    eq(g._p(0).burstZone.length, 1, 'skipBurst 後爆發卡留爆發區');
    assertUiInvariants(g, '爆發窗口 skip 後');
  }
  { // activate 路徑
    const g = mkBurstGame();
    const placed = g.setBurst(0, 0);
    g.pendingBurstHint = { ownerIdx: 0, uids: [placed.uid] };
    g.activateBurst(0, placed.uid);
    resolvePending(g);
    eq(g._p(0).burstZone.length, 0, 'activateBurst 後爆發區清空');
    eq(g.pendingBurstHint, null, 'activateBurst 後窗口清除');
  }
  section(`設置爆發 setBurst + skipBurst/activateBurst (${burstCard.id})`);
}

// ===========================================================================
// 7. 構造情境：pendingEffectChoice 四種 kind 的 UI 面板操作
// ===========================================================================
{
  // search：選 1 張後 skipEffectChoice 少選結束
  const weak = findCard((c) => c.type === 'spirit' && (c.bp || 0) > 0 && c.bp <= 3000);
  const g = new Game([deckById('STD-RED'), deckById('STD-BLUE')], db,
    { seed: 30, humanPlayers: [0, 1] });
  g.start();
  while (g.currentStep !== 'main') g.nextStep();
  g._p(0).deck = [weak.id, weak.id, weak.id, weak.id, ...g._p(0).deck.slice(4)];
  g._p(0).reserve = 30;
  g._p(0).hand.unshift('26RBS02-CP01'); // [メイン] 開4選2まで
  g.playCard(0, 0);
  eq(g.pendingEffectChoice?.kind, 'search', 'search 暫停等選牌（kind=search）');
  eq(g.pendingEffectChoice.remaining, 2, 'search 可選 2 張');
  assertUiInvariants(g, 'search 選擇中');
  g.chooseEffectTarget(0, g.pendingEffectChoice.candidates[0].key);
  eq(g.pendingEffectChoice?.remaining, 1, 'search 選 1 張後還可再選');
  g.skipEffectChoice(0);
  // 少選結束後可能進「排序放回」階段（残りは好きな順でデッキの下）：
  // 同樣以面板點選逐張排序，直到清空，不卡死。
  if (g.pendingEffectChoice) {
    eq(g.pendingEffectChoice.kind, 'search', '少選後排序階段仍是 search 面板');
    resolvePending(g);
  }
  eq(g.pendingEffectChoice, null, 'skipEffectChoice 少選結束、面板關閉');
  section('效果選擇 search：chooseEffectTarget + skipEffectChoice');
}
{
  // optional：不發動（resolveOptionalChoice false）跳過整條
  const card = findCard((c) => c.type === 'spirit'
    && parseCardEffects(c).some((cl) => cl.trigger === 'summon' && cl.optional
      && cl.actions.some((a) => a.type === 'destroy' && a.side === 'opponent')));
  const weak = findCard((c) => c.type === 'spirit' && (c.bp || 0) > 0 && c.bp <= 3000);
  check(!!card && !!weak, '找得到可選召喚破壞卡');
  const g = new Game([deckById('STD-RED'), deckById('STD-BLUE')], db,
    { seed: 30, humanPlayers: [0, 1] });
  g.start();
  while (g.currentStep !== 'main') g.nextStep();
  g._p(1).field.push(inst('victim', weak.id, [1]));
  g._p(0).reserve = 30;
  g._p(0).hand.unshift(card.id);
  g.playCard(0, 0);
  eq(g.pendingEffectChoice?.kind, 'optional', 'optional 先確認發不發（kind=optional）');
  assertUiInvariants(g, 'optional 確認中');
  g.resolveOptionalChoice(0, false);
  eq(g.pendingEffectChoice, null, 'resolveOptionalChoice(false) 關閉面板');
  check(g._p(1).field.some((c) => c.uid === 'victim'), '不發動不破壞對手精靈');
  section(`效果選擇 optional：resolveOptionalChoice 不發動 (${card.id})`);
}
{
  // chooseEffect：■選項面板（構造入列，同批次29作法）
  const weak = findCard((c) => c.type === 'spirit' && (c.bp || 0) > 0 && c.bp <= 3000);
  const g = new Game([deckById('STD-RED'), deckById('STD-BLUE')], db,
    { seed: 30, humanPlayers: [0, 1] });
  g.start();
  const nexus = inst('nexus', 'CB17-065', [1, 1]);
  const attacker = inst('atk', weak.id, [1]);
  attacker.exhausted = true;
  g._p(0).field.push(nexus, attacker);
  const clause = parseCardEffects(db.getCard('CB17-065'))
    .find((c) => c.actions.some((a) => a.type === 'chooseEffect'));
  check(!!clause, 'CB17-065 有 chooseEffect 條款');
  g._enqueueClause(0, nexus, clause);
  g._processEffects();
  eq(g.pendingEffectChoice?.kind, 'chooseEffect', 'chooseEffect 暫停選項（kind=chooseEffect）');
  check(g.pendingEffectChoice.candidates.every((c) => c.key && c.label),
    'chooseEffect 選項含 key/label（面板按鈕）');
  throwsCheck(() => g.skipEffectChoice(0), /必須選擇/, 'chooseEffect 必選不可跳');
  const refreshOption = g.pendingEffectChoice.candidates.find((c) => c.label.includes('回復'));
  check(!!refreshOption, 'chooseEffect 有回復選項');
  g.chooseEffectTarget(0, refreshOption.key);
  resolvePending(g); // 後續 target 選擇（自己疲勞精靈）
  eq(attacker.exhausted, false, 'chooseEffect 選的回復效果結算');
  section('效果選擇 chooseEffect：選項面板 + 後續 target');
}
{
  // surrender：☰ 選單入口（任何步驟），投降後 canAdvance=false、提示顯示結束
  const g = new Game([deckById('STD-RED'), deckById('STD-BLUE')], db,
    { seed: 30, humanPlayers: [0, 1] });
  g.start();
  g.surrender(1);
  eq(g.winner, 0, 'surrender 後對手獲勝');
  assertUiInvariants(g, '投降後');
  throwsCheck(() => g.surrender(0), /已經結束/, '對局結束不能再投降');
  section('投降 surrender 入口');
}

// ===========================================================================
// 8. 完整一局驅動：雙人類、以 UI 入口對應 API 操作到 winner
// ===========================================================================
function runFullGame({
  deckAId, deckBId, seed, label,
  guided = null, trackMissions = false, burstSkipFirst = false,
}) {
  const g = new Game([deckById(deckAId), deckById(deckBId)], db,
    { seed, humanPlayers: [0, 1] });
  g.start();
  const stats = {
    actions: 0, stepsVisited: new Set(), firstTurnSteps: [],
    plays: 0, setBursts: 0, attacks: 0, blocks: 0, noBlocks: 0, flashPass: 0,
    burstActivate: 0, burstSkip: 0, choices: 0, choiceKinds: new Set(),
    optionalAccept: 0, coreOps: 0, missionSeen: [],
  };
  if (guided) guided.advance('select-hand'); // 玩家先點手牌看內容
  let tried = new Set();
  let lastKey = '';
  let coreOpsDone = false;
  for (let guard = 0; guard < 3000 && g.winner === null; guard++) {
    stats.actions++;
    const key = `${g.turnCounter}:${g.activePlayerIndex}:${g.currentStep}`;
    if (key !== lastKey) {
      lastKey = key; tried = new Set(); stats.stepsVisited.add(g.currentStep);
      if (g.turnNumber === 1 && g.activePlayerIndex === 0) {
        stats.firstTurnSteps.push(g.currentStep);
      }
    }
    assertUiInvariants(g, `${label} T${g.turnNumber} ${g.currentStep}`);
    if (trackMissions) {
      // 比照 playUI：任務依序顯示、看完標記 seen 後玩家才操作；
      // 一個狀態內可連續講完多個任務（drain），順序由 nextMission 保證。
      const state0 = g.getState(0);
      const flags0 = boardViewFlags({
        viewer: 0, activePlayerIndex: g.activePlayerIndex, step: g.currentStep,
        pendingAttack: g.pendingAttack, pendingEffectChoice: g.pendingEffectChoice,
        pendingBurstHint: g.pendingBurstHint, winner: g.winner,
        isBlockViewer: g.activePlayerIndex !== 0,
      });
      const mctx = {
        step: g.currentStep, isMyTurn: g.activePlayerIndex === 0,
        myFieldCount: state0.players[0].field.length,
        playableHandCount: state0.players[0].hand.filter((id) => id
          && uiPlayCostTotal(db.getCard(id), state0.players[0])
            <= state0.players[0].reserve).length,
        attackerCount: state0.players[0].field.filter((c) => !c.exhausted).length,
        isBlockDecision: flags0.isBlockDecision, isFlashPriority: flags0.isFlashPriority,
        myLife: state0.players[0].life, oppLife: state0.players[1].life,
      };
      let m;
      while ((m = nextMission(mctx, stats.missionSeen))) stats.missionSeen.push(m.id);
    }
    // 1) 效果選擇面板優先（不選完什麼都按不了）
    if (g.pendingEffectChoice) { resolvePending(g, stats); continue; }
    // 2) 爆發窗口：先不用一次、之後發動（兩顆按鈕都真按到）
    if (g.pendingBurstHint) {
      const hint = g.pendingBurstHint;
      if (burstSkipFirst && stats.burstSkip === 0) {
        g.skipBurst(hint.ownerIdx); stats.burstSkip++;
      } else {
        g.activateBurst(hint.ownerIdx, hint.uids[0]); stats.burstActivate++;
      }
      continue;
    }
    // 3) 攻擊結算中：Flash pass / 攔截或不攔截
    if (g.pendingAttack) {
      const pa = g.pendingAttack;
      if (['preBlock', 'postBlock'].includes(pa.flashPhase)) {
        const who = pa.flashPriority;
        g.passFlash(who); stats.flashPass++;
        if (guided && who === 0) guided.advance('flash-pass');
        continue;
      }
      eq(pa.flashPhase, 'block', `${label} pendingAttack 階段合法`);
      const defender = 1 - g.activePlayerIndex;
      const atk = g._p(g.activePlayerIndex).field.find((c) => c.uid === pa.attackerUid);
      const best = g._p(defender).field
        .filter((c) => g.canCombat(c, 'block'))
        .sort((x, y) => g.effectiveBp(y) - g.effectiveBp(x))[0];
      if (best && atk && g.effectiveBp(best) >= g.effectiveBp(atk)) {
        g.declareBlock(defender, best.uid); stats.blocks++;
      } else {
        try { g.declareBlock(defender, null); stats.noBlocks++; } catch {
          check(!!best, `${label} 強制攔截時有可攔截精靈`);
          g.declareBlock(defender, best.uid); stats.blocks++;
        }
      }
      if (guided) guided.advance('block-decision');
      continue;
    }
    const active = g.activePlayerIndex;
    const step = g.currentStep;
    const advanceStep = () => {
      const before = g.currentStep;
      g.nextStep();
      if (guided && active === 0) {
        guided.advance('next-step');
        if (before === 'end') guided.advance('end-turn');
      }
    };
    if (step === 'main' || step === 'main2') {
      const p = g._p(active);
      // 引導核心操作：P0 召喚後在主要步驟真按 ＋/−/魂交換（教訓二、三）
      if (guided && active === 0 && !coreOpsDone && p.field.length > 0
        && p.reserve >= 1 && guided.current()?.id === 'attach-core') {
        const t = p.field[0];
        g.attachCore(0, t.uid); guided.advance('attach-core'); stats.coreOps++;
        g.detachCore(0, t.uid); guided.advance('core-move'); stats.coreOps++;
        if (t.soulCore) g.swapSoulCore(0, null); else g.swapSoulCore(0, t.uid);
        guided.advance('soul-swap'); stats.coreOps++;
        coreOpsDone = true;
        continue;
      }
      // 設置爆發（手牌有爆發卡且本回合未設置）
      if (g.burstSetThisTurn === 0) {
        const bi = p.hand.findIndex((id) => {
          const c = db.getCard(id);
          return c.burst || /バースト[:：]/.test(c.text || '');
        });
        if (bi >= 0 && !tried.has(`burst${bi}`)) {
          tried.add(`burst${bi}`);
          try { g.setBurst(active, bi); stats.setBursts++; continue; } catch { /* 落入出牌 */ }
        }
      }
      // 出牌：最便宜可負擔的場上卡（召喚/配置/Brave 單獨召喚）
      let played = false;
      const cands = p.hand.map((id, i) => ({ id, i, card: db.getCard(id) }))
        .filter((x) => ['spirit', 'nexus', 'brave'].includes(x.card.type)
          && !tried.has(`${x.i}:${x.id}`) && g.canAffordPlay(active, x.card))
        .sort((x, y) => g.playCost(active, x.card).total - g.playCost(active, y.card).total);
      for (const c of cands) {
        tried.add(`${c.i}:${c.id}`);
        try {
          g.playCard(active, c.i); stats.plays++; played = true;
          if (guided && active === 0) guided.advance('summon');
          break;
        } catch { /* 換下一張（限制條款等） */ }
      }
      if (played) continue;
      advanceStep(); continue;
    }
    if (step === 'attack') {
      const atk = g._p(active).field
        .find((c) => g.canCombat(c, 'attack') && !tried.has(`atk${c.uid}`));
      if (atk) {
        tried.add(`atk${atk.uid}`);
        try {
          g.declareAttack(active, atk.uid); stats.attacks++;
          if (guided && active === 0) guided.advance('attack');
          continue;
        } catch { continue; }
      }
      advanceStep(); continue;
    }
    advanceStep();
  }
  check(g.winner !== null, `${label} 走到 winner（非投降、非卡死）`);
  assertUiInvariants(g, `${label} 結束`);
  return { g, stats };
}

// 教學局：同 playUI.startTutorialMatch 預組（STD-RED vs STD-BLUE）
const guided = createGuidedTutorial({ storage: null });
const tut = runFullGame({
  deckAId: 'STD-RED', deckBId: 'STD-BLUE', seed: 30, label: '教學局',
  guided, trackMissions: true,
});
{
  const { g, stats } = tut;
  eq(stats.firstTurnSteps.join(','), 'start,draw,refresh,main,end',
    '教學局先攻首回合跳過 core/attack/main2');
  for (const s of TURN_STEPS) check(stats.stepsVisited.has(s), `教學局步驟 ${s} 出現`);
  check(stats.plays >= 5, `教學局出牌 ${stats.plays} 次`);
  check(stats.attacks >= 5, `教學局攻擊 ${stats.attacks} 次`);
  check(stats.blocks >= 1, `教學局攔截 ${stats.blocks} 次`);
  check(stats.noBlocks >= 1, `教學局不攔截 ${stats.noBlocks} 次`);
  eq(stats.blocks + stats.noBlocks, stats.attacks, '每次攻擊都有攔截決定');
  check(stats.flashPass >= 10, `教學局 Flash pass ${stats.flashPass} 次`);
  check(stats.coreOps === 3, '教學局引導核心操作 attach/detach/魂交換各一次');
  check(g._p(1 - g.winner).life === 0 || g._p(1 - g.winner).deck.length === 0,
    '教學局敗方生命歸零或牌庫歸零');
  check(g._p(0).life + g._p(1).life < 10, '教學局生命有變化');
  check(guided.done, '教學局引導 11 步全走完（真事件推進、無跳步）');
  eq(guided.progress.completed, 11, '教學局引導 completed=11');
  eq(guided.progress.skipped, 0, '教學局引導 skipped=0');
  eq(stats.missionSeen.join(','), TUTORIAL_MISSIONS.map((m) => m.id).join(','),
    '教學局 8 個任務在真局中依序全觸發');
  section(`教學局完整走完：winner=P${g.winner} 第${g.turnNumber}回合 `
    + `生命 ${g._p(0).life}-${g._p(1).life} 出牌${stats.plays} 攻擊${stats.attacks} `
    + `攔截${stats.blocks}/不攔${stats.noBlocks} FlashPass${stats.flashPass}`);
}

// 一般局（永恆賽）：無 main2、爆發真觸發 skip+activate、optional/target 選擇
const etr = runFullGame({
  deckAId: 'ETR-RED', deckBId: 'ETR-BLUE', seed: 30, label: '永恆局',
  burstSkipFirst: true,
});
{
  const { g, stats } = etr;
  eq(g.format, 'eternal', '永恆局 format=eternal');
  check(!stats.stepsVisited.has('main2'), '永恆局沒有第二主要步驟 main2');
  for (const s of TURN_STEPS.filter((x) => x !== 'main2')) {
    check(stats.stepsVisited.has(s), `永恆局步驟 ${s} 出現`);
  }
  eq(nextStepLabel({ step: 'attack', format: 'eternal', turnNumber: 3, isMyTurn: true }),
    '不攻擊了，結束回合 ▶', '永恆局攻擊步驟按鈕直接結束回合');
  check(stats.setBursts >= 1, `永恆局設置爆發 ${stats.setBursts} 次`);
  eq(stats.burstSkip, 1, '永恆局爆發真觸發後 skipBurst 一次');
  check(stats.burstActivate >= 1, `永恆局爆發真觸發後 activateBurst ${stats.burstActivate} 次`);
  check(stats.choiceKinds.has('optional'), '永恆局出現 optional 效果選擇');
  check(stats.choiceKinds.has('target'), '永恆局出現 target 效果選擇');
  check(stats.optionalAccept >= 1, '永恆局 resolveOptionalChoice 發動至少一次');
  check(stats.attacks >= 5 && stats.noBlocks >= 1, '永恆局攻擊/不攔截有發生');
  check(g._p(0).life + g._p(1).life < 10, '永恆局生命有變化');
  section(`永恆局完整走完：winner=P${g.winner} 第${g.turnNumber}回合 `
    + `生命 ${g._p(0).life}-${g._p(1).life} 出牌${stats.plays} 設置爆發${stats.setBursts} `
    + `爆發發動${stats.burstActivate}/放棄${stats.burstSkip} 選擇${stats.choices}次`
    + `（${[...stats.choiceKinds].join('/')}）`);
}

// Deterministic：同 seed 重跑教學局，結果完全一致
{
  const again = runFullGame({
    deckAId: 'STD-RED', deckBId: 'STD-BLUE', seed: 30, label: '教學局重跑',
    guided: createGuidedTutorial({ storage: null }), trackMissions: true,
  });
  const summarize = ({ g, stats }) => JSON.stringify({
    winner: g.winner, turn: g.turnNumber, life: [g._p(0).life, g._p(1).life],
    plays: stats.plays, attacks: stats.attacks, blocks: stats.blocks,
    noBlocks: stats.noBlocks, flashPass: stats.flashPass, actions: stats.actions,
  });
  eq(summarize(again), summarize(tut), '同 seed 重跑結果一致（deterministic）');
  section('Deterministic：固定 seed 重跑一致');
}

console.log(`\ntest-improvements30-walkthrough: ${sections} 區段、${checks} 項斷言全部通過`);
