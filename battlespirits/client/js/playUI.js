import { savedOrDefaultServerUrl } from './serverUrl.js';
import { Game } from '../../shared/engine/game.js';
const escHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
import { aiRunMainStep, aiRunCoreStep, aiAutoResolveBurst, aiRunFlashWindows, aiPickAttacker, aiShouldMulligan, AI_DIFFICULTIES, AI_DIFFICULTY_LABELS } from '../../shared/engine/ai.js';
import { validateDeck, FORMATS } from '../../shared/engine/format.js';
import { STEP_LABELS } from '../../shared/engine/rules.js';
import { NetClient, reconnectBanner, normalizeRoomCode, buildRoomInviteUrl, parseRoomInvite } from './netClient.js';
import { dateKeyOf, dailyPlan, loadDailyRecords, recordDailyResult, dailySummary, DAILY_DIFFICULTY_LABELS } from './dailyChallenge.js';
import { cardArtHtml, KEYWORD_LABELS } from './cardView.js';
import { stepHint, tutorialSeen } from './tutorial.js';
import { mountGuidedTutorial, loadGuidedProgress, shouldAutoStartFirstGuided, markGuidedAutoStarted, conceptLessonPlan, conceptMissionPlan, loadConceptMissions, toggleConceptMission } from './guidedTutorial.js'; // 批次22：引導式實戰教學
import {
  CHAPTER2_MISSIONS, applyChapter2Scenario, pickChapter2Cards,
  loadChapter2Progress, markChapter2MissionDone,
} from './tutorialChapter2.js';
import { CHAPTER3_LESSONS, loadChapter3Progress, openTutorialChapter3 } from './tutorialChapter3.js';
import { loadNickname, saveNickname } from './profile.js';
import { addMatchRecord, makeMatchRecordId, dominantDeckColor, deckKindOf, loadMatchRecords } from './matchRecords.js';
import { createReplayRecorder, saveReplay, MAX_REPLAYS } from './replay.js';
import { playSound, playSoundBatch, soundsFromLogEntries, diffRecentLog, dynamicBgmPlan, setBgmIntensity, soundCuePlan97 } from './sound.js'; // 批次95 動態BGM
import { createCoopSession, currentLeg, recordLegResult, coopSummary, saveCoopHistory, saveCoopSession, loadCoopSession, loadCoopHistory } from './coop.js';
import { diffBoardStates, fallbackSoundsFromDiff } from './boardFx.js';
import { EMOTES, CHAT_MAX_LENGTH, shouldShowChat, appendLobbyMessage, LOBBY_CHAT_HISTORY_LIMIT, loadMutedNicknames, saveMutedNicknames, toggleMutedNickname, isLobbyMessageMuted } from '../../shared/engine/chat.js';
import {
  SPECTATOR_EMOTES, DANMAKU_MAX_LENGTH, emoteButtonsHtml, appendDanmaku,
  createDanmakuRateLimiter, danmakuEnabled, setDanmakuEnabled, sanitizeDanmakuText,
} from './emote.js';
import { ensureOwnFriendIdentity } from './friends.js';
import { colorBadgesHtml, battleKeyAction, boardAriaSummary, handCardAriaLabel, fieldCardAriaLabel, loadAccessibility, ANIM_SPEEDS } from './accessibility.js';
import { recordSeasonRating } from './season.js';
import { actionPrompt, handCardStatus, nextStepLabel, shouldAutoAdvance, isOpeningPending, AUTO_STEP_MESSAGES, STEP_PLAIN_LABELS, combatSummary, nextMission, TUTORIAL_MISSIONS, opponentThinking, aiNeedsDrive, boardViewFlags, coreMovePreview, soulCoreStatusLabel, effectChoiceKind, SEARCH_DESTINATION_LABELS } from './boardUx.js';
import { syncPixiField, pixiEnabled, setPixiEnabled } from './pixiField.js'; // 批次119 PixiJS唯讀場地
import { fanTransform, fanOverlap, lifeCrystals, shouldShowRotateOverlay, isPortraitViewport, logLine, opponentSummary, groupLogByTurn, isKeyLogEntry, logTimeline, LOG_FILTERS, filterLogTimeline } from './battlefield.js';
import { recordError, loadErrorLog, formatErrorLog } from './entryGuard.js'; // 批次47 入口稽核＋錯誤緩衝
import { queueWaitState, fieldBadgeText } from './batch52Ux.js'; // 批次52 配對等待
import { shouldDeferRender, gameOverSummary, aiDifficultyGuide } from './batch53Ux.js'; // 批次53 首次點擊/結算/難度說明
import { measuredCoreLayout, storyStageGuide, payBreakdown, attackerLabel, flashTargetGuide } from './batch54Ux.js'; // 批次54 實際卡寬量測/故事導覽
import { handCostLines, flashSkipKey, shouldSkipRestFlash, FLASH_SKIP_REST_LABEL, firstGameGuide } from './batch55Ux.js'; // 批次55 付費全路徑/Flash合併/首局引導
import { flashSkipCancelState, kourinDetailLines, dailyEventGuide, friendRoomGuide } from './batch56Ux.js'; // 批次56 Flash取消/煌臨明細/活動好友引導
import { tournamentGuide, spectateGuide } from './batch57Ux.js'; // 批次57 錦標賽/觀戰引導
import { lobbyLiveGuide, filterRulesAudit, rulesSearchSummary } from './batch58Ux.js'; // 批次58 大廳即時/規則搜尋
import { classifyHandGesture, dragTransform } from './batch59Ux.js'; // 批次59 手牌拖曳
import { createHandDragSession, updateHandDragSession, dragRestoreState, shouldSuppressHandClick } from './batch60Ux.js'; // 批次60 拖曳換節點跟手保留
import { passPlayGuide, coopGuide } from './batch61Ux.js'; // 批次61 雙人同機/合作引導
import { lobbyChatGuide, moderationGuide } from './batch63Ux.js'; // 批次63 大廳聊天/檢舉靜音引導
import { shouldStickChatScroll, chatScrollGuide, diagnosticGuide } from './batch64Ux.js'; // 批次64 聊天捲動/診斷引導
import { chatUnreadState, chatUnreadLabel } from './batch65Ux.js'; // 批次65 聊天未讀精確計算
import { tutorialMissionGuide } from './batch66Ux.js'; // 批次66 教學任務引導
import { createRoomChatDedup, storyProgressGuide, dailyStreakGuide } from './batch67Ux.js'; // 批次67 房間聊天去重/故事每日引導
import { storySideNextLabel, rpsTieText, toastVisible } from './batch68Ux.js'; // 批次68 外傳下一關/平手回饋/toast 過期
import { coreExpandKey, openingBoardFlags, openingZoneValue, decisionButtonLabel, turnCountGuide } from './batch69Ux.js'; // 批次69 實測摩擦修復
import { fieldBadgePlan, fieldTagPlan, coreTrashFold, hasBattleDialog, portraitFieldLayout } from './batch70Ux.js'; // 批次70 標籤碰撞/付掉摺疊/直式場地放大
import { blockClickAction, FLASH_FIRST_BLOCK_HINT } from './batch72Ux.js'; // 批次72 攔截點擊判定
import { createEffectToastQueue, lobbyRoomTags, pickQuickFormatDecks, quickDeckStorageKey, quickAiDeckStorageKey, quickDifficultyStorageKey, resolveQuickDifficulty, resetQuickEntrySettings, nextResetConfirm, RESET_CONFIRM_LABEL, RESET_CONFIRM_WINDOW_MS, tournamentFocusRound, corePipPlan, reservePipPlan, coreFlightPlan, coreFlightGeometry, lifeHitPlan, combatLinkPlan, combatLinkGeometry, portraitHandAudit, payFlightPlan, coreSpendFlightPlan, kourinCoreFlightPlan, targetLinkPlan, portraitFieldAudit, cardFlightPlan, touchTargetLinkPlan, destroyFxPlan, summonEnterPlan, opponentFieldPortraitAudit, magicCastPlan, burstRevealPlan, turnBannerPlan, burstTrashPortraitAudit, coreVanishWarningPlan, coreVanishDialogPlan, burstPeekPlan, effectVanishNoticePlan, magicBurstZoomPortraitAudit, trashZonePeekPlan, lifeZoneInfoPlan, reserveZoneInfoPlan, deckZoneInfoPlan, flashDecisionDelegationPlan, cornerCrowdPortraitAudit, multiCoreNamePlan, flashPromptModePlan, effectTextSegments, opponentEffectCornerPlan, revealFxGatePlan, symbolTrashCountPlan, stepRailPlan, roomSharePlan, vsDeckCyclePlan, flashPacePlan, flashResultSummaryPlan, flashSummarySig, avatarFramePlan97, decisionUiPlan97, fxPacePlan97, decisionCuePlan99, fieldLongPressPlan99, decisionWaitBarPlan100, priorityLampPlan100, ownBurstGhostPlan102, flashToggleChipPlan102, leaveStepGuardPlan102, LEAVE_GUARD_WINDOW_MS, zoneAlertPlan103, handPlayableBadgePlan103, decisionPaceLabelPlan103, blockOutcomePreviewPlan105, turnChipShortPlan105, coreNextLevelPlan105, designatedAttackPreviewPlan106, handCostShortPlan106, attackLethalPlan106, noBlockLifePreviewPlan107, flashPlayableCountPlan107, defenseMarginPlan107, oppThreatPlan108, mainPlayablePlan108, exhaustedRefreshPlan108, oppBlockersPlan109, endTurnDefensePlan109, cheapestHandPlan109, lobbyBlueprintPlan112, mustBlockPlan114, flashAutoChipPlan115, handSheetStillValid124, handSignature124, decisionToastGate127, legitDecisionWait128, stuckHintGate128, battleToastPlan128, gameOverCleanupPlan128 } from './batch73Ux.js'; // 批次97 頭像框/決策精簡/動畫節奏 // 批次94 房間分享/VS選牌 // 批次75 toast 佇列/76 大廳標籤/77 選預組/79 雙入口難度/80 一鍵重置/83 賽程定位
import { openingModeFor, pendingStates, progressSignature, isStuck, renderSafely, stuckContext, attackPhaseGuide, costPreview } from './softLock.js'; // 批次45 防卡死＋46 線上/攻擊導引/費用預覽
import { loadRank, applyRankResult, rankTierFor, rankResultText, RANK_WIN_POINTS, RANK_LOSS_POINTS } from '../../shared/engine/rank.js';
import { preloadDeckArt, preloadStateArt } from './cardArtPreload.js';
import { createTournament, loadTournament, saveTournament, clearTournament, loadChampions, recordMatchResult, yourNextMatch, entrantById, ROUND_NAMES, tournamentSummary } from './tournament.js';
import { loadNotifySettings, saveNotifySettings, requestNotifyPermission, notifyPermission, maybeNotifyDaily } from './dailyNotify.js';
import { simulateOneGame } from './deckSim.js';
import {
  STORY_STAGES, STORY_DIFFICULTY_LABELS, loadStoryProgress, isStoryStageUnlocked,
  nextStoryStage, storyStageById, storyStageIndex, storySpecialText, storySummary, storyPartProgress, storyPartOf,
  recordStoryResult, recordStoryAttempt, applyStoryScenario, checkStoryTurnLimit,
  STORY_SIDE_STAGES, STORY_SIDE_ENV, storyChapterGroups, storySideStageIndex, isStorySideUnlocked, storySideProgress,
  evaluateStorySideGoal, recordStorySideResult,
} from './story.js';
import {
  weeklyEventPlan, applyWeeklyEventScenario, checkWeeklyEventTurnLimit,
  loadWeeklyEventRecords, recordWeeklyEventResult, weeklyEventSummary,
} from './weeklyEvent.js';
import { recommendOpponent, RECOMMEND_DIFFICULTY_LABELS } from './matchRecommend.js';
import {
  starterMeta, starterThemes, filterStarters, randomStarter, groupStarters,
  starterCounts, starterCatalogNo, starterSeriesGroups, STARTER_COLORS, STARTER_SOURCES, STARTER_FORMATS, DIFFICULTY_LABELS,
} from './starterCatalog.js'; // 批次35：預組目錄篩選/隨機/介紹
import { applyStarterSearch, loadStarterFavorites, saveStarterFavorites, toggleStarterFavorite, gameOverActions, GAME_OVER_HINT } from './journeyUx.js'; // 批次48/50
import {
  createMatchTimer, timerObserve, timerSnapshot, formatClock,
  slowReminder, timerDismiss, thinkingPlayerOf, timerSetPaused, decisionWaitingOf,
} from './matchTimer.js'; // 批次94 計時只扣決策等待
import {
  decisionOwner, handoffState, sanitizePassPlayNames, HANDOFF_REASON_LABELS,
} from './passPlay.js'; // 批次21：雙人同機傳遞交接遮罩
import { buildDiagnosticReport, pendingSummary, recoveryHint, stuckHint } from './diagnostics.js'; // 批次26：錯誤回報診斷＋自救提示
import { APP_VERSION } from './pwa.js';
import { loadResumeSlots, saveResumeSlot, clearResumeSlot, listResumeSlots, resumeSlotOf } from './resumeSlots.js'; // 批次43 續局多槽
import { safeCard, safeCardName, coreActionFeedback, shouldAutoPassFlash, FLASH_AUTO_PASS_KEY } from './safeRender.js'; // 批次51 渲染防崩/核心回饋/Flash自動略過
// 批次28：效果選擇框顯示效果種類（玩家知道自己在選什麼）。
const EFFECT_ACTION_LABELS = {
  destroy: '破壞', exhaust: '疲勞', refresh: '回復', bounce: '回手牌',
  bottomDeck: '回牌庫底', topDeck: '回牌庫頂', bpModify: 'BP 修正',
  coreRemove: '移除核心', unblockable: '不可攔截', trashToHand: '棄牌區回收',
  summonFree: '免費召喚', summonPaid: '付費召喚', discardOwnHand: '棄手牌',
  coreToOwnSpirit: '放核心', deployFree: '免費配置', coreFromTrash: '付掉區核心移動',
  coreFromReserve: '儲備核心移動', bpSet: 'BP 設定', forcedAttack: '強制攻擊',
  effectLoss: '失去效果', symbolSet: '符號設定', combatLock: '攻防封鎖',
  lifeBlockTarget: '生命封鎖指定', costUpNamed: '費用修正指定', designateTarget: '指定對象',
  search: '搜尋選卡', exileTrash: '除外棄牌區卡片', discardOpponentHand: '棄手牌', braveDestroy: '破壞合體卡',
  mill: '牌庫送棄牌區', draw: '抽牌', heal: '回復生命', lifeDamage: '生命傷害',
  coreGain: '獲得核心', coreMove: '移動核心', stand: '回復', rest: '疲勞', clash: '強制攔截（CLASH：有可攔截精靈時必須攔截）',
};
// 批次30：候選區域標示（棄牌區/對手棄牌區/除外區/手牌…），ownerIdx
// 與 viewer 不同時標「對手」。
// 批次42：錯誤訊息玩家語言化。引擎/伺服器錯誤多半已是中文，但偏
// 術語（「手牌索引無效」「不合法的效果目標」）；顯示前轉成玩家聽得懂
// 的說法＋下一步提示，未知錯誤保留原文不吞。
const FRIENDLY_ERRORS = [
  [/手牌索引無效|找不到.*手牌/, '這張手牌已經不在手上了，請重新點選。'],
  [/不合法的效果目標/, '這個目標不能選，請換一個符合條件的目標。'],
  [/目前沒有等待選擇的效果/, '現在沒有需要你選擇的效果。'],
  [/不是你選擇效果目標的時機|不是你確認效果發動的時機/, '還沒輪到你做這個選擇，請等對手處理完。'],
  [/現在不是你的回合/, '還沒輪到你的回合。'],
  [/現在不是主要步驟/, '現在不是主要步驟，這個動作要在主要步驟做。'],
  [/攻擊結算中|攻擊尚未結算/, '攻擊還在結算中，請先處理完這次攻擊。'],
  [/目前不是 Flash 時機|現在不是你的 Flash 優先權/, '現在不是你使用 Flash 的時機。'],
  [/儲備核心不足|核心不足/, '核心不夠支付這個費用，可以先從場上卡片移回核心到儲備。'],
  [/找不到場上目標卡片|找不到該爆發卡/, '這張卡已經不在場上了，請重新點選。'],
  [/對局已經結束/, '這場對局已經結束了。'],
  [/玩家編號錯誤/, '操作身分不正確，請重新整理頁面再試。'],
  [/訊息格式錯誤/, '訊息格式不正確，請重新輸入。'],
  [/未知卡片編號|unknown card/i, '這張卡的資料讀不到（可能還在載入），請稍等或重新整理頁面；對局進度會保留。'],
  [/找不到場上來源/, '這張卡已經不在場上了，請重新點選。'],
];
export function friendlyError(err) {
  const msg = String(err?.message || err || '發生未知錯誤');
  for (const [re, text] of FRIENDLY_ERRORS) if (re.test(msg)) return text;
  return msg;
}
function effectZoneLabel(c, viewer) {
  const opp = c.ownerIdx != null && c.ownerIdx !== viewer;
  switch (c.zone) {
    case 'trash': return opp ? '（對手棄牌區）' : '（棄牌區）';
    case 'exile': return opp ? '（對手除外區）' : '（除外區）';
    case 'hand': return opp ? '（對手手牌）' : '（手牌）';
    case 'soul': return '（魂狀態）';
    case 'deckTop': case 'deck': return '（開啟的卡）';
    default: return '（場上）';
  }
}
import { STEP_ACTION_AUDIT, BOARD_INFO_AUDIT } from './rulesAudit.js'; // 批次28：規則速查

// 提示與自動步驟偏好：預設都開（新手打開就知道要做什麼），可關並記住。
function prefOn(key) { try { return localStorage.getItem(key) !== '0'; } catch { return true; } }
function setPref(key, on) { try { localStorage.setItem(key, on ? '1' : '0'); } catch { /* ignore */ } }
const hintsOn = () => prefOn('bs_hints_on');
const autoStepsOn = () => prefOn('bs_auto_steps');
const flashAutoPassOn = () => { try { return localStorage.getItem(FLASH_AUTO_PASS_KEY) === '1'; } catch { return false; } }; // 批次51 預設關
const flashPromptMode = () => { try { return flashPromptModePlan(localStorage.getItem('bs_flash_prompt_mode') || 'auto'); } catch { return flashPromptModePlan('auto'); } }; // 批次92 三檔預設自動

function keywordLabel(k) {
  return KEYWORD_LABELS[k] || k;
}

// 與引擎 Game.playCost 相同的計算（折抵後費用＋召喚最低放置能量），
// 讓手牌的「打得起」灰階判斷跟引擎一致，不會出現按鈕亮著卻打不出去。
function playCostParts(card, me) {
  const isFieldCard = ['spirit', 'nexus', 'ultimate', 'brave'].includes(card.type);
  let minCores = 0;
  if (isFieldCard && Array.isArray(card.bpLevels) && card.bpLevels.length) {
    minCores = card.type === 'ultimate'
      ? (card.bpLevels.find((l) => l.lv === 3) || card.bpLevels[card.bpLevels.length - 1]).cores
      : card.bpLevels[0].cores;
  }
  let alleviation = 0;
  if (card.costAlleviationColor) {
    const matching = me.field.filter((inst) => {
      const c = safeCard(dbRef,inst.cardId);
      return (c.colors || []).includes(card.costAlleviationColor);
    }).length;
    alleviation = Math.min(matching, card.costAlleviationCount || 1);
  }
  const paidCost = Math.max(0, card.cost - alleviation);
  return { paidCost, alleviation, minCores, total: paidCost + minCores };
}
function playCostTotal(card, me) { return playCostParts(card, me).total; }
let dbRef = null;

// AI 難度選擇（單機對電腦）：記在 localStorage，下次開啟沿用上次選擇。
const AI_DIFFICULTY_KEY = 'bs_ai_difficulty';
const AI_DIFFICULTY_DESCRIPTIONS = { easy: aiDifficultyGuide('easy'), normal: aiDifficultyGuide('normal'), hard: aiDifficultyGuide('hard') }; // 批次53 難度說明單一來源
function storedAiDifficulty() {
  try {
    const v = localStorage.getItem(AI_DIFFICULTY_KEY);
    return AI_DIFFICULTIES.includes(v) ? v : 'normal';
  } catch {
    return 'normal';
  }
}
function storeAiDifficulty(v) {
  try { localStorage.setItem(AI_DIFFICULTY_KEY, v); } catch { /* 隱私模式等情況忽略 */ }
}
// 批次40 玩家體驗：記住上次單機對電腦的雙方牌組（選單值），下次進
// 對戰頁直接沿用，不用在 68 副預組裡重選；沒記錄時對手預設與自己
// 不同的標準預組（舊版雙方都預設第一副＝鏡像對局，新手看不出差別）。
const LAST_PVE_DECKS_KEY = 'bs_last_pve_decks_v1';
function loadLastPveDecks() {
  try {
    const v = JSON.parse(localStorage.getItem(LAST_PVE_DECKS_KEY) || 'null');
    return v && typeof v.my === 'string' && typeof v.ai === 'string' ? v : null;
  } catch { return null; }
}
function storeLastPveDecks(my, ai) {
  try { localStorage.setItem(LAST_PVE_DECKS_KEY, JSON.stringify({ my, ai })); } catch { /* 忽略 */ }
}
// 批次41：本機 PvE 續局快照。只在自由狀態（無待選效果/攻擊/爆發/
// 猜拳/重抽）存檔，重新載入後在對戰頁顯示「繼續上一場」；對局結束
// 或主動離開就清掉，避免殭屍續局。
// 批次43：續局多槽（每模式一槽不互相覆蓋，舊單槽自動遷移）。
function clearLocalResume(slot = null) {
  if (slot) clearResumeSlot(slot);
}
// 雙方賽制不一致不可開局（引擎賽制取 deckA，永恆預組在標準賽流程
// 會出現第二主要步驟等規則錯位；隨機預組篩選「全部賽制」時最易踩到）。
function formatMismatchMessage(deckA, deckB) {
  if (!deckA?.format || !deckB?.format || deckA.format === deckB.format) return null;
  return `❌ 雙方賽制不一致（${deckA.format} vs ${deckB.format}）：請把兩副牌組換成同一賽制再開始（可用上方篩選先選賽制，隨機預組也會在同賽制內抽）。`;
}
// 首局（沒選過難度、沒打過任何一場）預設簡單 AI，避免新手第一局
// 就被普通 AI 打爆；選過難度或打過一場後沿用既有偏好/預設普通。
function defaultAiDifficulty() {
  try {
    if (!localStorage.getItem(AI_DIFFICULTY_KEY) && loadMatchRecords().length === 0) {
      return 'easy';
    }
  } catch { /* 隱私模式走原預設 */ }
  return storedAiDifficulty();
}

export function initPlayTab({ db, deckStore, startersData }) {
  dbRef = db;
  const root = document.getElementById('tab-play');
  // 批次53 首次點擊根因：pointerdown→click 間 renderBoard 整批換節點，
  // 原節點移除使 click 不派發。按下期間延後非強制 render，pointerup 後補繪。
  let pointerDownAt = null; let deferredRender = false;
  root.addEventListener('pointerdown', () => { pointerDownAt = Date.now(); }, true);
  const endPointer = () => {
    pointerDownAt = null;
    if (deferredRender) setTimeout(() => { if (deferredRender && match) renderBoard({ force: true }); }, 80);
  };
  root.addEventListener('pointerup', endPointer, true);
  root.addEventListener('pointercancel', endPointer, true);
  // 批次92 摩擦5：防守 Flash/攔截決定按鈕事件委派（只綁一次）。
  // 重繪換節點不再讓按鈕失效；動作對應走 flashDecisionDelegationPlan。
  root.addEventListener('click', (e) => {
    const btn = e.target?.closest?.('#pass-flash-btn, #pass-flash-rest-btn, #cancel-flash-skip-btn, .block-choice-btn, #flash-prompt-mode-btn, #flash-prompt-mode-btn-menu, #flash-toggle-chip');
    if (!btn || !root.contains(btn)) return;
    if (btn.id === 'flash-prompt-mode-btn' || btn.id === 'flash-prompt-mode-btn-menu' || btn.id === 'flash-toggle-chip') {
      playSound(soundCuePlan97('prompt-mode').sound);
      try { localStorage.setItem('bs_flash_prompt_mode', flashPromptMode().next); } catch {}
      flashAutoSig = null; renderBoard(); return;
    }
    const plan = flashDecisionDelegationPlan({ id: btn.id, disabled: btn.disabled,
      isBlockChoice: btn.classList.contains('block-choice-btn'), uid: btn.dataset.uid });
    const cb = lastBoardCallbacks;
    if (!plan.action || !cb) return;
    playSound(soundCuePlan97(plan.action === 'declare-block' ? (plan.uid ? 'prompt-mode' : 'no-block') : plan.action).sound);
    if (plan.action === 'pass-flash') {
      btn.disabled = true; btn.textContent = plan.busyLabel;
      requestAnimationFrame(() => cb.onPassFlash());
    } else if (plan.action === 'pass-flash-rest') {
      btn.disabled = true;
      flashSkipRestKey = flashSkipKey({ turnNumber: lastBoardState?.turnNumber, attackerUid: lastBoardState?.pendingAttack?.attackerUid });
      flashAutoSig = null; cb.onPassFlash();
    } else if (plan.action === 'cancel-flash-skip') {
      flashSkipRestKey = null; flashAutoSig = null;
      coreFeedback = '↩️ 已取消 Flash 合併略過，後續 Flash 恢復詢問';
      renderBoard();
    } else if (plan.action === 'declare-block') {
      cb.onDeclareBlock(plan.uid || null);
    }
  });
  let match = null; // { kind:'local', game, mode, aiIndex } | { kind:'online', net }
  // 線上對局計時器（批次20）：client 端由 state 推導，不需 server 廣播。
  let onlineTimer = null;
  let onlineTimerKey = null;
  let onlineTimerInterval = null;
  let onlineTimerView = null; // { viewer, spectator, names } tick 更新顯示用
  let onlineTimerPauseUntil = 0; // 批次94：動畫演出暫停計時到此時刻
  let onlineTimerWaiting = true; // 批次94：目前是否決策等待（tick 恢復用）
  // 煌臨／究極特殊召喚的「選擇目標」互動狀態：
  //   { type:'kourin', handIndex } 或 { type:'ultimate', handIndex, chosen: [uid,...] }
  let selectionMode = null;
  // 全屏戰場 UI 狀態：點選的手牌（彈操作面板）、Log/選單抽屜、旋轉提示逃生門。
  let selectedHand = null; // { index, cardId }
  let logOpen = false;
  let logFilter = 'all'; // 批次79/80：紀錄篩選 all/effect/attack/summon/core
  let menuOpen = false;
  // 批次47：核心控制列收合——預設只顯示 ◆n 晶片，點開才展開
  // −/＋/搬→/魂按鈕，不再整排蓋住卡面；引導教學中自動展開。
  const coreExpandedUids = new Set();
  let coreExpandedTurnKey = null; // 批次58 展開狀態不延續下一回合
  // 批次51：核心操作回饋（操作後一句確認）＋Flash 自動略過防重複觸發簽章。
  let coreFeedback = null;
  // 批次84：核心飛行/落點回饋——操作當下（render 前）記起訖位置，
  // render 後飛一顆核心過去＋落點脈衝，看得到放去哪。
  let pendingCoreFlight = null;
  let pendingPayFlight = null; // 批次85 付費核心飛行
  let pendingEffectPayFlights = null; // 批次86 效果付費/消耗飛行（state 差異推導）
  let pendingCardFlights = null; // 批次86 抽牌/棄牌飛行（state 差異推導）
  let pendingKourinFlight = null; // 批次86 煌臨消耗飛行（等狀態確認才播）
  let pendingRevealFx = []; // 批次88 魔法/爆發放大翻開佇列
  let pendingTurnBanner = null; // 批次88 回合切換橫幅
  let pendingOppEffectCorner = null; // 批次93 對方發動段落貼角落
  const revealFxSeen = new Set(); // 批次93 大演出每場只播一次（換場 fxReset 清）
  // 批次68：toast（核心回饋/自動步驟訊息）6 秒過期，不再殘留多回合；
  // 文字換了重新計時，過期後排一次重繪讓它真的消失。
  const toastShownAt = new Map();
  let toastExpireTimer = null;
  function freshToast(key, text) {
    if (!text) { toastShownAt.delete(key); return null; }
    const now = Date.now();
    const prev = toastShownAt.get(key);
    if (!prev || prev.text !== text) {
      toastShownAt.set(key, { text, at: now });
      if (toastExpireTimer) clearTimeout(toastExpireTimer);
      toastExpireTimer = setTimeout(() => { try { renderBoard(); } catch { /* 對局已離開 */ } }, 3700); // 批次121 縮短停留
      return text;
    }
    return toastVisible({ text, shownAt: prev.at, now, ttlMs: 3500 }) ? text : null; // 批次121
  }
  // 批次128：對局內錯誤改站內 toast（取代原生 alert 擋畫面，如
  // 儲備無一般核心時點「魂回儲備」）。單一浮層、重複訊息重置
  // 計時、pointer-events:none 不擋決策按鈕；回傳 undefined 讓
  // 既有 `return showBattleToast(...)` 呼叫端行為不變。
  let battleToastEl = null; let battleToastTimer = null;
  function showBattleToast(text) {
    const plan = battleToastPlan128(text);
    if (!plan.show || typeof document === 'undefined') return undefined;
    battleToastEl?.remove();
    if (battleToastTimer) clearTimeout(battleToastTimer);
    const el = document.createElement('div');
    el.className = plan.className;
    el.setAttribute('role', plan.role);
    el.setAttribute('aria-live', plan.ariaLive);
    el.textContent = plan.text;
    document.body.appendChild(el);
    battleToastEl = el;
    battleToastTimer = setTimeout(() => {
      el.remove(); if (battleToastEl === el) battleToastEl = null;
    }, plan.ttlMs);
    return undefined;
  }
  // 批次75：效果 toast 佇列——連續效果依序顯示（每條 1.6 秒），
  // 不再只剩最新一條、也不整排蓋場；新效果以 recentLog 差異入列。
  const effectToastQueue = createEffectToastQueue({ showMs: 1200, maxQueue: 6 }); // 批次121 縮短停留
  let effectToastPrevLog = null;
  let effectToastSeq = 0;
  let effectToastTimer = null;
  let pendingVanishCarry = null; // 批次90 跨批消滅歸因（移除效果與消滅分屬不同批 log）
  function effectToastText(l) {
    const name = (safeCard(db, l.cardId)?.nameZh || safeCard(db, l.cardId)?.name) || l.cardId;
    const target = l.target && !/^u\d+$/.test(l.target) && db.hasCard?.(l.target)
      ? ' → ' + ((safeCard(db, l.target)?.nameZh || safeCard(db, l.target)?.name) || '') : '';
    return `✨ ${name} 效果：${EFFECT_ACTION_LABELS[l.action] || '效果處理'}${target}${l.count ? ' ×' + l.count : ''}${l.amount ? ' BP' + (l.amount > 0 ? '+' : '') + l.amount : ''}`;
  }
  function currentEffectToast(state) {
    const recent = state.recentLog || [];
    if (effectToastPrevLog === null) {
      effectToastPrevLog = recent; // 首繪/續局不重播舊效果
    } else {
      const fresh = diffRecentLog(effectToastPrevLog, recent).filter((l) => l.type === 'effect');
      effectToastPrevLog = recent;
      if (fresh.length) {
        effectToastQueue.enqueue(fresh.map((l) => ({ key: `fx${++effectToastSeq}`, text: effectToastText(l) })), Date.now());
      }
    }
    const cur = effectToastQueue.current(Date.now());
    if (cur && !effectToastTimer) {
      effectToastTimer = setTimeout(() => {
        effectToastTimer = null;
        try { renderBoard(); } catch { /* 對局已離開 */ }
      }, cur.nextInMs + 30);
    }
    return cur;
  }
  let flashAutoSig = null;
  let decisionCueSig = null; // 批次99 決策提示音去重（同決策重繪不重響）
  let decisionStartedAt = null; // 批次100 等待條連續性：新決策才重計時
  let leaveGuardArm = { key: '', at: 0 }; // 批次102 離開步驟守門武裝狀態
  // 批次100：燈號＋等待條共用片段（四種決策面板一致，設定可關）。
  function decisionLampBarHtml(kind, mine, spectator = false) {
    const a11y = loadAccessibility();
    const lamp = priorityLampPlan100({ kind, mine, spectator,
      waitBar: a11y.decisionWaitBar, cueSound: a11y.decisionCueSound });
    if (!lamp.show) return '';
    const bar = lamp.waitBar ? (() => { const w = decisionWaitBarPlan100({
      startedAt: decisionStartedAt ?? Date.now(), now: Date.now() });
      return `<span class="${w.className}" style="${w.style}" aria-hidden="true"></span>`; })() : '';
    const pace = decisionPaceLabelPlan103({ mine, spectator,
      elapsedMs: Date.now() - (decisionStartedAt ?? Date.now()) });
    return `<span class="${lamp.lampClass}" role="status">${lamp.lampLabel}</span>${pace.show ? `<span class="${pace.className}">${pace.text}</span>` : ''}${bar}`;
  }
  // 批次99：新的自己決策（Flash/攔截/效果選擇/爆發）響一聲 decision，
  // 學 Master Duel 優先權切換提示；觀戰/對手決策不響。
  function maybeDecisionCue(state, viewer, spectator, viewFlags) {
    let kind = null, choiceKey = '';
    if (viewFlags?.isFlashPriority) kind = 'flash';
    else if (viewFlags?.isBlockDecision) kind = 'block';
    else if (state?.pendingEffectChoice && state.pendingEffectChoice.playerIdx === viewer) { kind = 'effect'; choiceKey = state.pendingEffectChoice.key || state.pendingEffectChoice.kind || ''; }
    else if (state?.pendingBurstHint && state.pendingBurstHint.ownerIdx === viewer) kind = 'burst';
    const plan = decisionCuePlan99({ kind, mine: !!kind, spectator,
      turnNumber: state?.turnNumber, attackerUid: state?.pendingAttack?.attackerUid,
      phase: state?.pendingAttack?.flashPhase, choiceKey, prevSig: decisionCueSig });
    if (plan.sig !== decisionCueSig) decisionStartedAt = plan.sig ? Date.now() : null;
    decisionCueSig = plan.sig;
    if (plan.sound && loadAccessibility().decisionCueSound !== false) playSound(plan.sound);
    return plan;
  }
  let flashSkipRestKey = null; // 批次55 本次攻擊都不用 Flash
  let handDragSession = null; // 批次60 拖曳 session 跨 render 保存（換節點跟手保留）
  function setCoreFeedback(action, player, uid, { targetUid = null, delta = 0 } = {}) {
    try {
      const inst = (player?.field || []).find((c) => c.uid === uid);
      const target = targetUid ? (player?.field || []).find((c) => c.uid === targetUid) : null;
      const card = inst ? safeCard(db, inst.cardId) : null;
      const cores = inst ? Math.max(0, (inst.cores || []).length + delta) : null;
      const preview = card && cores != null ? coreMovePreview(card, cores, 0, { soulCore: !!inst.soulCore }) : null;
      const flight = ['kourin', 'soul-kourin'].includes(action) ? null // 批次86 煌臨飛行由 queueKourinFlight 處理，避免雙飛
        : coreFlightPlan(action, { uid, targetUid });
      if (flight) {
        const rectOf = (key) => {
          const el = key === 'reserve'
            ? root.querySelector('.bf-corner--bl .bf-reserve')
            : root.querySelector(`.field-card[data-uid="${String(key).replace(/["\\]/g, '\\$&')}"]`);
          const r = el?.getBoundingClientRect?.();
          return r && r.width ? { left: r.left, top: r.top, width: r.width, height: r.height } : null;
        };
        pendingCoreFlight = { ...flight, at: Date.now(),
          fromRect: flight.from ? rectOf(flight.from) : null };
      }
      coreFeedback = coreActionFeedback(action, {
        cardName: card ? (card.nameZh || card.name) : '',
        targetName: target ? safeCardName(db, target.cardId) : '',
        cores, level: preview?.level ?? null, bp: preview?.bp ?? null,
      });
    } catch { coreFeedback = null; }
  }
  function hasPlayableFlash(player) {
    return (player?.hand || []).some((id) => {
      if (!id || typeof id !== 'string') return false;
      const card = safeCard(db, id);
      const usable = (card.type === 'magic' && /フラッシュ/.test(card.text || '')) || !!card.kourin;
      return usable && playCostTotal(card, player) <= (player.reserve || 0);
    });
  }
  let lastBoardDiag = null; // 批次26：最近一次盤面診斷上下文（複製診斷資訊用）
let lastBoardState = null; // 批次28：最近一次盤面 state（棄牌區檢視用）
let lastBoardViewer = 0;
let lastBoardCallbacks = null; // 批次28：棄牌區「從棄卻區使用」回呼
  let rotateOverlayDismissed = false;
  // 好友邀請連結（批次9）：開啟 ?room=XXXX 時解析房號、切到對戰分頁的
  // 連線模式預填；按「加入」才真的進房（不自動加入，避免用錯牌組）。
  // 加入/略過前保留參數，重新整理仍能接續；處理完清掉 URL 參數。
  let pendingInviteCode = parseRoomInvite(
    typeof location !== 'undefined' ? location.href : '',
  );
  // 批次94：觀戰分享連結 ?room=&spectate=1，預填房號提示按觀戰。
  let pendingSpectateInvite = false;
  try { pendingSpectateInvite = !!pendingInviteCode
    && new URLSearchParams(location.search).get('spectate') === '1'; } catch { /* 略過 */ }
  let inviteModeChosen = false; // 使用者手動切模式後不再被邀請強制切回連線
  let waitingRoomCode = null; // 已建立房間等待對手（邀請連結複製鈕顯示用）
  let storySelectedId = null; // 故事模式目前選取關卡（null = 下一關）
  let guidedUi = null; // 批次22：引導式實戰教學引導卡（mountGuidedTutorial 回傳值）
  function clearInviteParam() {
    try {
      const url = new URL(location.href);
      url.searchParams.delete('room');
      url.searchParams.delete('spectate');
      history.replaceState(null, '', url.toString());
    } catch { /* file:// 等環境忽略 */ }
  }
  async function copyInviteLink(code, btn, spectate = false) {
    const url = buildRoomInviteUrl(code, location.href, { spectate });
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      if (btn) {
        const orig = btn.textContent;
        btn.textContent = spectate ? '✅ 已複製觀戰連結' : '✅ 已複製邀請連結';
        setTimeout(() => { btn.textContent = orig; }, 1800);
      }
    } catch {
      prompt('複製這串邀請連結傳給朋友（點開就能加入房間）：', url);
    }
  }
  const deckColorOf = (deck) => dominantDeckColor(
    deck, (id) => (db.hasCard(id) ? safeCard(db,id) : null),
  );

  function tryFullscreen() {
    try {
      if (!document.fullscreenElement) {
        const r = document.documentElement.requestFullscreen?.({ navigationUI: 'hide' });
        r?.catch?.(() => {});
      }
    } catch { /* iPhone Safari 不支援元素全屏，靠橫式版面本身 */ }
  }
  // 旋轉手機時重畫戰場（直式提示 <-> 橫式戰場自動切換）；只在方向改變時重畫，
  // 避免手機鍵盤彈出等 resize 打斷聊天輸入。
  const viewportSize = () => ({
    width: window.visualViewport?.width || window.innerWidth,
    height: window.visualViewport?.height || window.innerHeight,
  });
  let lastPortrait = isPortraitViewport(viewportSize());
  const onViewportChange = () => {
    const portrait = isPortraitViewport(viewportSize());
    if (portrait !== lastPortrait) {
      lastPortrait = portrait;
      if (match) renderBoard();
    }
  };
  window.addEventListener('resize', onViewportChange);
  window.addEventListener('orientationchange', () => setTimeout(onViewportChange, 60));
  window.visualViewport?.addEventListener('resize', onViewportChange);

  // ---- 音效/動畫觸發狀態 ----
  // fxPrevState：上一份盤面快照（只存差異計算需要的欄位，避免本機手牌陣列
  //   被引擎原地修改而污染上一份狀態）。
  // fxLogCursor：本機對局已消費到 game.log 的第幾筆（用長度去重，不重播）。
  // fxPrevRecentLog：線上模式上一份 recentLog（用內容重疊差異去重）。
  // fxBaselinePending：下一個線上 state 是開局/重連後的第一份，只當基準不觸發。
  let fxPrevState = null;
  let fxPrevViewer = null;
  let fxLogCursor = null;
  let fxPrevRecentLog = null;
  let fxBaselinePending = false;

  function fxReset() {
    fxPrevState = null;
    fxPrevViewer = null;
    fxLogCursor = null;
    fxPrevRecentLog = null;
    pendingOppEffectCorner = null;
    revealFxSeen.clear();
  }

  function snapshotFxState(state) {
    return {
      winner: state.winner, activePlayerIndex: state.activePlayerIndex,
      turnNumber: state.turnNumber, step: state.step,
      pendingAttack: state.pendingAttack ? { ...state.pendingAttack } : null,
      players: state.players.map((p) => ({
        life: p.life, reserve: p.reserve, coreTrash: p.coreTrash,
        soulCoreLocation: p.soulCoreLocation, deckCount: p.deckCount,
        handCount: p.handCount ?? p.hand?.length ?? 0,
        cardTrash: new Array(p.cardTrash?.length ?? 0),
        hand: new Array(p.hand?.length ?? p.handCount ?? 0),
        field: (p.field || []).map((c) => ({ uid: c.uid, cardId: c.cardId,
          cores: new Array(c.cores?.length ?? 0), soulCore: !!c.soulCore })),
      })),
    };
  }

  // 計算這次 render 的音效與動畫標記。newEntries 是這次新增的引擎 log；
  // soundViewer 是勝負音視角（PvE/線上=自己，本機雙人=null 播勝利音）。
  function computeFx(state, viewer, newEntries, soundViewer) {
    const diff = diffBoardStates(fxPrevState, state, fxPrevViewer, viewer);
    let sounds = [];
    let attackerUid = diff.attackerUid;
    let blockerUid = diff.blockerUid;
    if (!diff.baseline) {
      sounds = soundsFromLogEntries(newEntries, soundViewer);
      sounds = sounds.concat(fallbackSoundsFromDiff(diff, state, soundViewer, sounds));
      // 戰鬥可能已在同一次操作內結算完（pendingAttack 已消失），
      // 攻擊/攔截動畫改從 log 的宣告事件抓 uid。
      for (const e of newEntries || []) {
        if (e.type === 'declare-attack') attackerUid = e.uid;
        if (e.type === 'declare-block' && e.uid) blockerUid = e.uid;
      }
    }
    if (!diff.baseline && fxPrevState) {
      // 批次86：效果付費/消耗與抽棄牌飛行由 state 差異推導；
      // 已有打出付費飛行時不重複飛同一筆錢。
      if (!pendingPayFlight) {
        const spend = coreSpendFlightPlan(fxPrevState.players, state.players);
        if (spend.flights.length) pendingEffectPayFlights = { plan: spend, viewer, at: Date.now() };
      }
      if (pendingKourinFlight && !pendingKourinFlight.ready) {
        const prevP = fxPrevState.players[pendingKourinFlight.viewer];
        const nextP = state.players[pendingKourinFlight.viewer];
        if (nextP && prevP && nextP.reserve < prevP.reserve) pendingKourinFlight.ready = true;
      }
      const cards = cardFlightPlan(fxPrevState.players, state.players);
      if (cards.flights.length) pendingCardFlights = { plan: cards, viewer, at: Date.now() };
    }
    if (!diff.baseline && fxPrevState) {
      // 批次88：魔法/爆發/回合橫幅由新 log 推導；效果標籤只用
      // 同批已結算 effect 動作，設置爆發不揭露卡面（只播卡背）。
      const entries = newEntries || [];
      entries.forEach((e, i) => {
        if (!['play-magic', 'activate-burst', 'set-burst'].includes(e?.type)) return;
        const card = e.cardId ? safeCard(dbRef, e.cardId) : null;
        const actions = entries.slice(i + 1)
          .filter((x) => x?.type === 'effect' && x.cardId === e.cardId)
          .map((x) => EFFECT_ACTION_LABELS[x.action] || x.action);
        const owner = e.player === viewer ? 'me' : 'opp';
        const plan = e.type === 'play-magic'
          ? magicCastPlan({ cardId: e.cardId, cardName: card?.nameZh || card?.name,
            effectActions: actions, effectText: card?.textZh || card?.text, owner })
          : burstRevealPlan({ cardId: e.cardId, cardName: card?.nameZh || card?.name,
            effectActions: actions, owner, phase: e.type === 'set-burst' ? 'set' : 'activate' });
        if (plan.show) pendingRevealFx.push({ plan, card, at: Date.now() });
      });
      pendingRevealFx = pendingRevealFx.slice(-3);
      // 批次93：對方發動效果段落貼右上角（學 MD），不蓋中央決策。
      const oppCorner = opponentEffectCornerPlan(entries, viewer,
        (id) => safeCard(dbRef, id)?.nameZh || safeCard(dbRef, id)?.name);
      if (oppCorner.show) pendingOppEffectCorner = { plan: oppCorner, at: Date.now() };
      const banner = turnBannerPlan({ prev: fxPrevState, next: state, viewer, newEntries: entries });
      if (banner.show) pendingTurnBanner = { plan: banner, at: Date.now() };
      // 批次89：效果移除核心致消滅提示——進效果 toast 佇列依序播，
      // 講清楚為什麼那張卡進棄牌區（手動移動已確認不重複跳）。
      const vanishNotices = effectVanishNoticePlan({ viewer,
        priorCoreEffect: pendingVanishCarry,
        entries: entries.map((e) => e?.type === 'vanish'
          ? { ...e, cardName: safeCard(dbRef, e.cardId)?.nameZh || safeCard(dbRef, e.cardId)?.name }
          : e) });
      pendingVanishCarry = vanishNotices.carry;
      if (vanishNotices.count) {
        effectToastQueue.enqueue(vanishNotices.notices.map((n) => (
          { key: `vanish${++effectToastSeq}`, text: n.text })), Date.now());
      }
    }
    fxPrevState = snapshotFxState(state);
    fxPrevViewer = viewer;
    return { diff, sounds, attackerUid, blockerUid };
  }

  function prefersReducedMotion() {
    try {
      return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    } catch {
      return false;
    }
  }

  // 破壞/離場淡出：render 前先把將消失的場上卡複製成殘影（ghost），
  // render 後以固定定位疊在原位置播淡出，不擋操作（pointer-events:none）。
  function captureGhosts(goneUids) {
    if (!goneUids?.length || prefersReducedMotion() || loadAccessibility().animSpeed === 'off') return [];
    return goneUids.slice(0, 4).map((uid) => {
      const el = root.querySelector(`.field-card[data-uid="${String(uid).replace(/["\\]/g, '\\$&')}"]`);
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      const clone = el.cloneNode(true);
      clone.classList.add('fx-ghost');
      clone.dataset.owner = el.dataset.owner || 'me';
      clone.querySelectorAll('button').forEach((b) => b.remove());
      // 批次87：碎片＋破壞標籤，碎裂感不只淡出
      const plan = destroyFxPlan({ goneCount: goneUids.length, owner: clone.dataset.owner });
      for (let i = 0; i < plan.shards; i++) {
        const shard = document.createElement('span');
        shard.className = 'fx-shard';
        shard.style.setProperty('--shard-i', String(i));
        clone.appendChild(shard);
      }
      const tag = document.createElement('span');
      tag.className = 'fx-destroy-label'; tag.textContent = plan.label;
      clone.appendChild(tag);
      Object.assign(clone.style, {
        left: `${rect.left}px`, top: `${rect.top}px`,
        width: `${rect.width}px`, height: `${rect.height}px`,
      });
      return clone;
    }).filter(Boolean);
  }

  function spawnGhosts(ghosts) {
    // 批次87：閃白裂開後縮小飛向該方棄牌區（自己右下/對手左上）
    ghosts.forEach((g, i) => {
      document.body.appendChild(g);
      const plan = destroyFxPlan({ goneCount: ghosts.length, owner: g.dataset.owner });
      const trashEl = root.querySelector(plan.trashCorner === 'tl'
        ? '.bf-corner--tl .bf-trash' : '.bf-corner--br .bf-trash');
      const r = g.getBoundingClientRect();
      const tr = trashEl?.getBoundingClientRect?.();
      const dx = tr ? (tr.left + tr.width / 2) - (r.left + r.width / 2) : 0;
      const dy = tr ? (tr.top + tr.height / 2) - (r.top + r.height / 2) : 18;
      try {
        g.animate([
          { transform: 'translate(0,0) scale(1.05)', opacity: 1, filter: 'brightness(2.2) saturate(.4)' },
          { transform: 'translate(0,2px) scale(1) rotate(-1deg)', opacity: 1, filter: 'brightness(1.1) grayscale(.5)', offset: 0.32 },
          { transform: `translate(${dx}px,${dy}px) scale(.32) rotate(${plan.owner === 'opp' ? -8 : 8}deg)`, opacity: 0.15, filter: 'grayscale(1)' },
        ], { duration: plan.durationMs, delay: i * plan.staggerMs, easing: 'cubic-bezier(.3,.7,.4,1)', fill: 'backwards' });
      } catch { /* WAAPI 不可用時 CSS 殘影動畫仍在 */ }
      setTimeout(() => g.remove(), plan.durationMs + i * plan.staggerMs + 120);
    });
  }

  // 批次84：render 後播核心飛行＋落點脈衝。動畫關閉/減少動態
  // 只留文字回饋；線上狀態晚到超過 2.5 秒不補播（位置已變）。
  function spawnCoreFlight() {
    const f = pendingCoreFlight;
    pendingCoreFlight = null;
    if (!f || Date.now() - f.at > 2500) return;
    if (prefersReducedMotion() || loadAccessibility().animSpeed === 'off') return;
    try {
      const targetEl = f.to === 'reserve'
        ? root.querySelector('.bf-corner--bl .bf-reserve')
        : root.querySelector(`.field-card[data-uid="${String(f.to).replace(/["\\]/g, '\\$&')}"]`);
      if (!targetEl) return;
      const tr = targetEl.getBoundingClientRect();
      const geo = f.fly ? coreFlightGeometry(f.fromRect, tr) : null;
      const land = () => {
        targetEl.classList.add('core-landed');
        setTimeout(() => targetEl.classList.remove('core-landed'), f.landingMs);
      };
      if (!geo?.worthFlying) { land(); return; }
      const pip = document.createElement('span');
      pip.className = `${f.pipClass} core-flight-pip`;
      pip.setAttribute('aria-hidden', 'true');
      document.body.appendChild(pip);
      const size = f.soul ? 22 : 17;
      const anim = pip.animate([
        { transform: `translate(${geo.from.x - size / 2}px, ${geo.from.y - size / 2}px) scale(1)`, opacity: 1 },
        { transform: `translate(${geo.mid.x - size / 2}px, ${geo.mid.y - size / 2}px) scale(1.35)`, opacity: 1, offset: 0.55 },
        { transform: `translate(${geo.to.x - size / 2}px, ${geo.to.y - size / 2}px) scale(0.9)`, opacity: 0.95 },
      ], { duration: f.durationMs, easing: 'cubic-bezier(.3,.7,.4,1)' });
      const done = () => { pip.remove(); land(); };
      anim.onfinish = done;
      setTimeout(() => { if (pip.isConnected) done(); }, f.durationMs + 250);
    } catch { /* 飛行回饋失敗不影響對局 */ }
  }

  // 批次85：攻擊/攔截連線層。render 後依 pendingAttack 畫弧線箭頭：
  // 攻擊連防守方生命、攔截連攔截者（誰擋誰），中點標籤寫狀態；
  // 攻擊者/攔截者加常駐框與角色徽章。不擋操作（pointer-events:none），
  // 無 pendingAttack 或離開對局自動移除；resize 重畫對齊新位置。
  function drawCombatLink() {
    try {
      document.querySelector('.combat-link-overlay')?.remove();
      root.querySelectorAll('.field-card--combat-attacker,.field-card--combat-blocker')
        .forEach((el) => { el.classList.remove('field-card--combat-attacker', 'field-card--combat-blocker'); el.removeAttribute('data-combat-role'); });
      const state = lastBoardState;
      if (!match || !state?.pendingAttack) return;
      const plan = combatLinkPlan({ pendingAttack: state.pendingAttack, players: state.players });
      if (!plan.show) return;
      const elOf = (uid) => root.querySelector(`.field-card[data-uid="${String(uid).replace(/["\\]/g, '\\$&')}"]`);
      const atkEl = elOf(plan.attackerUid);
      if (!atkEl) return;
      atkEl.classList.add('field-card--combat-attacker');
      atkEl.dataset.combatRole = '⚔️ 攻擊者';
      for (const u of plan.blockerUids) {
        const b = elOf(u);
        if (b) { b.classList.add('field-card--combat-blocker'); b.dataset.combatRole = '🛡️ 攔截者'; }
      }
      const lifeEl = () => root.querySelector(plan.defenderOwner === lastBoardViewer
        ? '.bf-corner--bl .bf-life' : '.bf-corner--tr .bf-life');
      const paths = [];
      let labelAt = null;
      for (const link of plan.links) {
        const toEl = link.toKind === 'life' ? lifeEl() : elOf(link.toUid);
        if (!toEl) continue;
        const geo = combatLinkGeometry(atkEl.getBoundingClientRect(), toEl.getBoundingClientRect());
        if (!geo?.worthDrawing) continue;
        paths.push(`<path class="combat-link-path combat-link-path--${link.kind}" d="${geo.path}" marker-end="url(#combat-arrow-${link.kind})" />`);
        labelAt = labelAt || geo.mid;
      }
      if (!paths.length) return;
      const overlay = document.createElement('div');
      overlay.className = 'combat-link-overlay';
      overlay.setAttribute('aria-hidden', 'true');
      overlay.innerHTML = `<svg class="combat-link-svg" width="100%" height="100%">
        <defs>
          <marker id="combat-arrow-attack" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" class="combat-arrow-head combat-arrow-head--attack" /></marker>
          <marker id="combat-arrow-block" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" class="combat-arrow-head combat-arrow-head--block" /></marker>
        </defs>${paths.join('')}</svg>
        <span class="combat-link-label combat-link-label--${plan.kind}" style="left:${Math.round(labelAt.x)}px;top:${Math.round(labelAt.y)}px">${escHtml(plan.label)}</span>`;
      document.body.appendChild(overlay);
    } catch { /* 連線層失敗不影響對局，combat-box 文字配對仍在 */ }
  }
  let combatLinkResizeRaf = null;
  window.addEventListener('resize', () => {
    if (combatLinkResizeRaf) return;
    combatLinkResizeRaf = requestAnimationFrame(() => { combatLinkResizeRaf = null; if (match) drawCombatLink(); });
  });

  // 批次85：付費飛行。打出前記來源位置（儲備/場上指定來源），
  // render 後逐顆飛到棄牌區＋落點脈衝，看得到錢從哪付。
  function queuePayFlight(me, card, paySources) {
    try {
      if (!me || !card) return;
      const total = playCostTotal(card, me);
      if (!total) return;
      const reservePaid = Math.min(me.reserve || 0, total);
      const plan = payFlightPlan({ total, reservePaid,
        fieldPicks: Array.isArray(paySources) ? paySources : [] });
      if (!plan.pips.length) return;
      const rectOf = (key) => {
        const el = key === 'reserve'
          ? root.querySelector('.bf-corner--bl .bf-reserve')
          : root.querySelector(`.field-card[data-uid="${String(key).replace(/["\\]/g, '\\$&')}"]`);
        const r = el?.getBoundingClientRect?.();
        return r && r.width ? { left: r.left, top: r.top, width: r.width, height: r.height } : null;
      };
      pendingPayFlight = { plan, at: Date.now(),
        pips: plan.pips.map((pip, i) => ({ fromRect: rectOf(pip.from), delay: i * plan.staggerMs })) };
    } catch { pendingPayFlight = null; }
  }
  function spawnPayFlight() {
    const f = pendingPayFlight;
    pendingPayFlight = null;
    if (!f || Date.now() - f.at > 2500) return;
    if (prefersReducedMotion() || loadAccessibility().animSpeed === 'off') return;
    try {
      const trashEl = root.querySelector('.bf-corner--br .bf-trash');
      if (!trashEl) return;
      const tr = trashEl.getBoundingClientRect();
      let landed = false;
      const land = () => {
        if (landed) return; landed = true;
        trashEl.classList.add('core-landed');
        setTimeout(() => trashEl.classList.remove('core-landed'), 700);
      };
      for (const pip of f.pips) {
        const geo = coreFlightGeometry(pip.fromRect, tr);
        if (!geo?.worthFlying) { land(); continue; }
        const el = document.createElement('span');
        el.className = 'core-pip core-pip--core core-flight-pip pay-flight-pip';
        el.setAttribute('aria-hidden', 'true');
        document.body.appendChild(el);
        const size = 17;
        const anim = el.animate([
          { transform: `translate(${geo.from.x - size / 2}px, ${geo.from.y - size / 2}px) scale(1)`, opacity: 0 },
          { transform: `translate(${geo.from.x - size / 2}px, ${geo.from.y - size / 2}px) scale(1.2)`, opacity: 1, offset: 0.12 },
          { transform: `translate(${geo.mid.x - size / 2}px, ${geo.mid.y - size / 2}px) scale(1.3)`, opacity: 1, offset: 0.6 },
          { transform: `translate(${geo.to.x - size / 2}px, ${geo.to.y - size / 2}px) scale(0.85)`, opacity: 0.9 },
        ], { duration: f.plan.durationMs, delay: pip.delay, easing: 'cubic-bezier(.3,.7,.4,1)', fill: 'backwards' });
        const done = () => { el.remove(); land(); };
        anim.onfinish = done;
        setTimeout(() => { if (el.isConnected) done(); }, f.plan.durationMs + pip.delay + 300);
      }
    } catch { /* 付費飛行失敗不影響對局 */ }
  }

  // 批次86：區域元素定位（依觀看者相對位置，四角固定區）。
  function zoneEl(owner, viewer, zone) {
    const mine = owner === viewer;
    const sel = zone === 'reserve' ? (mine ? '.bf-corner--bl .bf-reserve' : '.bf-corner--tr .bf-reserve')
      : zone === 'deck' ? (mine ? '.bf-corner--br .bf-deck' : '.bf-corner--tl .bf-deck')
      : zone === 'trash' ? (mine ? '.bf-corner--br .bf-trash' : '.bf-corner--tl .bf-trash')
      : zone === 'hand' ? (mine ? '.bf-hand' : '.bf-corner--tl .bf-opphand')
      : null;
    return sel ? root.querySelector(sel) : null;
  }
  function flyPip(fromRect, toEl, { soul = false, delay = 0, durationMs = 520, label = '' } = {}) {
    if (!toEl) return;
    const geo = coreFlightGeometry(fromRect, toEl.getBoundingClientRect());
    const land = () => { toEl.classList.add('core-landed');
      setTimeout(() => toEl.classList.remove('core-landed'), 700); };
    if (!geo?.worthFlying) { land(); return; }
    const el = document.createElement('span');
    el.className = `core-pip core-pip--${soul ? 'soul' : 'core'} core-flight-pip effect-pay-flight-pip`;
    el.setAttribute('aria-hidden', 'true');
    if (label) el.title = label;
    document.body.appendChild(el);
    const size = soul ? 22 : 17;
    const anim = el.animate([
      { transform: `translate(${geo.from.x - size / 2}px, ${geo.from.y - size / 2}px) scale(1)`, opacity: 0 },
      { transform: `translate(${geo.from.x - size / 2}px, ${geo.from.y - size / 2}px) scale(1.25)`, opacity: 1, offset: 0.12 },
      { transform: `translate(${geo.mid.x - size / 2}px, ${geo.mid.y - size / 2}px) scale(1.35)`, opacity: 1, offset: 0.6 },
      { transform: `translate(${geo.to.x - size / 2}px, ${geo.to.y - size / 2}px) scale(0.85)`, opacity: 0.95 },
    ], { duration: durationMs, delay, easing: 'cubic-bezier(.3,.7,.4,1)', fill: 'backwards' });
    const done = () => { el.remove(); land(); };
    anim.onfinish = done;
    setTimeout(() => { if (el.isConnected) done(); }, durationMs + delay + 300);
  }
  // 批次86：效果付費/消耗飛行——付掉核心逐顆飛到棄牌區，
  // 魂核紅色大顆；來源只飛 state 差異確認的儲備/場上核心。
  function spawnEffectPayFlight() {
    const f = pendingEffectPayFlights; pendingEffectPayFlights = null;
    if (!f || Date.now() - f.at > 2500) return;
    if (prefersReducedMotion() || loadAccessibility().animSpeed === 'off') return;
    try {
      for (const flight of f.plan.flights) {
        const trashEl = zoneEl(flight.owner, f.viewer, 'trash');
        flight.pips.forEach((pip, i) => {
          const fromEl = pip.from === 'reserve'
            ? zoneEl(flight.owner, f.viewer, 'reserve')
            : root.querySelector(`.field-card[data-uid="${String(pip.from).replace(/["\\]/g, '\\$&')}"]`);
          const r = fromEl?.getBoundingClientRect?.();
          flyPip(r && r.width ? { left: r.left, top: r.top, width: r.width, height: r.height } : null,
            trashEl, { soul: pip.soul, delay: i * flight.staggerMs,
              durationMs: flight.durationMs, label: flight.label });
        });
      }
    } catch { /* 效果付費飛行失敗不影響對局 */ }
  }
  // 批次86：煌臨消耗——操作前記儲備位置與魂/一般，狀態確認
  // 儲備真的減少後，飛 1 顆到疊放目標＋落點脈衝。
  function queueKourinFlight(player, viewer, targetUid) {
    try {
      const plan = kourinCoreFlightPlan(player);
      if (!plan.total) return;
      const el = zoneEl(viewer, viewer, 'reserve');
      const r = el?.getBoundingClientRect?.();
      pendingKourinFlight = { plan, viewer, targetUid, ready: false, at: Date.now(),
        fromRect: r && r.width ? { left: r.left, top: r.top, width: r.width, height: r.height } : null };
    } catch { pendingKourinFlight = null; }
  }
  function spawnKourinFlight() {
    const f = pendingKourinFlight;
    if (!f) return;
    if (Date.now() - f.at > 4000) { pendingKourinFlight = null; return; }
    if (!f.ready) return;
    pendingKourinFlight = null;
    if (prefersReducedMotion() || loadAccessibility().animSpeed === 'off') return;
    try {
      const targetEl = root.querySelector(
        `.field-card[data-uid="${String(f.targetUid).replace(/["\\]/g, '\\$&')}"]`);
      flyPip(f.fromRect, targetEl, { soul: f.plan.soul,
        durationMs: f.plan.durationMs, label: f.plan.label });
    } catch { /* 煌臨飛行失敗不影響對局 */ }
  }
  // 批次86：抽牌/棄牌飛行——小卡背從牌庫飛到手牌、手牌飛到
  // 棄牌區、牌庫送棄、棄牌回收；不顯示卡面（不洩漏資訊）。
  function spawnCardFlights() {
    const f = pendingCardFlights; pendingCardFlights = null;
    if (!f || Date.now() - f.at > 2500) return;
    if (prefersReducedMotion() || loadAccessibility().animSpeed === 'off') return;
    try {
      for (const flight of f.plan.flights) {
        const fromEl = zoneEl(flight.owner, f.viewer, flight.from);
        const toEl = zoneEl(flight.owner, f.viewer, flight.to);
        if (!fromEl || !toEl) continue;
        const geo = coreFlightGeometry(fromEl.getBoundingClientRect(), toEl.getBoundingClientRect());
        if (!geo?.worthFlying) continue;
        for (let i = 0; i < flight.shown; i++) {
          const el = document.createElement('span');
          el.className = `card-flight-card card-flight-card--${flight.kind}`;
          el.setAttribute('aria-hidden', 'true');
          el.title = flight.label;
          document.body.appendChild(el);
          const w = 34, h = 48;
          const anim = el.animate([
            { transform: `translate(${geo.from.x - w / 2}px, ${geo.from.y - h / 2}px) rotate(-6deg) scale(.8)`, opacity: 0 },
            { transform: `translate(${geo.from.x - w / 2}px, ${geo.from.y - h / 2}px) rotate(-6deg) scale(1)`, opacity: 1, offset: 0.15 },
            { transform: `translate(${geo.mid.x - w / 2}px, ${geo.mid.y - h / 2}px) rotate(4deg) scale(1.08)`, opacity: 1, offset: 0.6 },
            { transform: `translate(${geo.to.x - w / 2}px, ${geo.to.y - h / 2}px) rotate(0deg) scale(.85)`, opacity: 0.95 },
          ], { duration: flight.durationMs, delay: i * flight.staggerMs,
            easing: 'cubic-bezier(.3,.7,.4,1)', fill: 'backwards' });
          const done = () => { el.remove();
            toEl.classList.add('core-landed');
            setTimeout(() => toEl.classList.remove('core-landed'), 600); };
          anim.onfinish = done;
          setTimeout(() => { if (el.isConnected) done(); },
            flight.durationMs + i * flight.staggerMs + 300);
        }
      }
    } catch { /* 抽棄牌飛行失敗不影響對局 */ }
  }
  // 批次88：魔法放大/爆發翻開/回合橫幅。全部 pointer-events:none，
  // 依序播不疊在一起；動畫關閉/減少動態改短暫靜態標籤或不播。
  function spawnRevealFx() {
    const queue = pendingRevealFx; pendingRevealFx = [];
    const banner = pendingTurnBanner; pendingTurnBanner = null;
    const oppCorner = pendingOppEffectCorner; pendingOppEffectCorner = null;
    const reduced = prefersReducedMotion() || loadAccessibility().animSpeed === 'off';
    try {
      if (banner && Date.now() - banner.at <= 2500) {
        document.querySelector('.turn-banner-fx')?.remove();
        const el = document.createElement('div');
        el.className = `turn-banner-fx ${banner.plan.className}`;
        el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite'); // 批次98 無障礙：回合橫幅播報
        el.innerHTML = `<strong>${escHtml(banner.plan.title)}</strong><span>${escHtml(banner.plan.subtitle)}</span>`;
        document.body.appendChild(el);
        setTimeout(() => el.remove(), reduced ? 700 : banner.plan.durationMs);
      }
      // 批次93：大演出分級（每次/每場一次/關閉，設定面板可調）
      const revealMode = loadAccessibility().revealFx || 'always';
      // 批次127：決策面板在時不生成右上效果 toast（body 浮層
      // 不受 topstack 隱藏規則管，舊版直接蓋面板與 Life 欄）。
      const hasDecisionPanel = !!root?.querySelector(
        '.battlefield .flash-box, .battlefield .combat-box,'
        + ' .battlefield .effect-choice-box, .battlefield .burst-box,'
        + ' .battlefield .selection-box');
      if (oppCorner && Date.now() - oppCorner.at <= 3500
        && decisionToastGate127({ hasDecision: hasDecisionPanel,
          kind: 'opp-effect-corner' }).show) {
        document.querySelector('.opp-effect-corner')?.remove();
        const el = document.createElement('div');
        el.className = 'opp-effect-corner';
        el.setAttribute('role', 'status');
        el.innerHTML = oppCorner.plan.items.map((it) => {
          const c = safeCard(dbRef, it.cardId);
          const seg = effectTextSegments(c?.textZh || c?.text || '', { pendingAttack: true })
            .segments.find((x) => x.active)
            || effectTextSegments(c?.textZh || c?.text || '', {}).segments[0];
          return `<div class="opp-effect-corner-item"><strong>${escHtml(it.title)}</strong>${it.action ? `<span>${escHtml(EFFECT_ACTION_LABELS[it.action] || '效果處理')}</span>` : ''}${seg ? `<p>${escHtml(seg.text.slice(0, 90))}${seg.text.length > 90 ? '…' : ''}</p>` : ''}</div>`;
        }).join('');
        document.body.appendChild(el);
        setTimeout(() => el.remove(), reduced ? 1200 : oppCorner.plan.durationMs);
      }
      queue.filter((f) => Date.now() - f.at <= 3500).filter((f) => {
        const gate = revealFxGatePlan({ mode: revealMode, seen: revealFxSeen,
          key: `${f.plan.kind || f.plan.className || 'reveal'}:${f.card?.id || f.plan.cardId || f.plan.title}` });
        if (gate.play && gate.markSeen) revealFxSeen.add(gate.key);
        return gate.play;
      }).forEach((f, i) => {
        const el = document.createElement('div');
        el.className = `card-reveal-fx ${f.plan.className} card-reveal-fx--${f.plan.owner}`;
        el.setAttribute('role', 'status');
        el.style.animationDelay = `${i * (reduced ? 0 : 650)}ms`;
        const art = f.plan.faceDown
          ? '<div class="card-reveal-back" aria-hidden="true">BS</div>'
          : (f.card ? cardArtHtml(f.card, { eager: true }) : '<div class="card-reveal-back">BS</div>');
        el.innerHTML = `<div class="card-reveal-card">${art}</div>
          <div class="card-reveal-title">${escHtml(f.plan.title)}</div>
          <div class="card-reveal-labels">${f.plan.labels.map((l) =>
            `<span>${escHtml(l)}</span>`).join('')}</div>`;
        document.body.appendChild(el);
        setTimeout(() => el.remove(),
          (reduced ? 800 : f.plan.durationMs) + i * (reduced ? 0 : 650) + 120);
      });
    } catch { /* 發動視覺失敗不影響對局 */ }
  }
  // 批次86：目標選擇連線——候選目標高亮，hover/聚焦某一隻時
  // 從效果來源（場上卡/手牌/選擇面板）畫弧線到該目標。
  let targetLinkKeepUntil = 0;
  function drawTargetLink(targetUid, labelSuffix = '') {
    try {
      document.querySelector('.target-link-overlay')?.remove();
      if (!targetUid) return;
      const bf = root.querySelector('.battlefield');
      const sourceUid = bf?.dataset.targetSourceUid || null;
      const sourceKind = bf?.dataset.targetSourceKind || 'panel';
      const fromEl = sourceKind === 'field' && sourceUid
        ? root.querySelector(`.field-card[data-uid="${String(sourceUid).replace(/["\\]/g, '\\$&')}"]`)
        : sourceKind === 'hand'
          ? root.querySelector(`.hand-card[data-idx="${bf?.dataset.targetSourceHand || ''}"]`)
          : root.querySelector('.effect-choice-box, .selection-box');
      const toEl = root.querySelector(
        `.field-card[data-uid="${String(targetUid).replace(/["\\]/g, '\\$&')}"]`);
      if (!fromEl || !toEl || fromEl === toEl) return;
      const geo = combatLinkGeometry(fromEl.getBoundingClientRect(), toEl.getBoundingClientRect());
      if (!geo?.worthDrawing) return;
      const overlay = document.createElement('div');
      overlay.className = 'target-link-overlay';
      overlay.setAttribute('aria-hidden', 'true');
      overlay.innerHTML = `<svg class="target-link-svg" width="100%" height="100%">
        <defs><marker id="target-arrow" viewBox="0 0 10 10" refX="8" refY="5"
          markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0 0L10 5L0 10z" class="target-arrow-head" /></marker></defs>
        <path class="target-link-path" d="${geo.path}" marker-end="url(#target-arrow)" /></svg>
        <span class="target-link-label" style="left:${Math.round(geo.mid.x)}px;top:${Math.round(geo.mid.y)}px">${escHtml((bf?.dataset.targetLinkLabel || '🎯 目標') + labelSuffix)}</span>`;
      document.body.appendChild(overlay);
      toEl.classList.add('field-card--target-hover');
    } catch { /* 目標連線失敗不影響選擇 */ }
  }
  function clearTargetLink(force = false) {
    // 批次87：觸控點選後連線保留一小段時間（無 hover 也看得到選了誰）
    if (!force && Date.now() < targetLinkKeepUntil) {
      setTimeout(() => clearTargetLink(true), targetLinkKeepUntil - Date.now() + 30);
      return;
    }
    document.querySelector('.target-link-overlay')?.remove();
    root.querySelectorAll('.field-card--target-hover')
      .forEach((el) => el.classList.remove('field-card--target-hover'));
  }

  // ---- 錦標賽（批次12）：8 人單淘汰，你的場次親自打、其他場 AI 模擬 ----
  function deckById(id) {
    return startersData.starters.find((x) => x.id === id) || deckStore.all().find((x) => x.id === id) || null;
  }
  // 合作接力存的是選單值（own:<id> / starter:<id>），對局結束畫面不在
  // renderSetup 作用域，用這個版本解析下一場牌組。
  function resolveDeckSafe(value) {
    if (!value) return null;
    const [kind, id] = String(value).split(':');
    if (kind === 'own') return deckStore.get(id);
    if (kind === 'starter') return startersData.starters.find((s) => s.id === id) || null;
    return deckById(value);
  }
  function advanceTournament(t) {
    // 模擬所有「不含你」的待打場次，直到輪到你或產生冠軍。
    let cur = t;
    let guard = 0;
    while (cur && !cur.championId && guard++ < 10) {
      const pending = cur.matches.filter((m) => !m.winnerId && m.aId !== 'you' && m.bId !== 'you');
      if (!pending.length) break;
      for (const m of pending) {
        const a = entrantById(cur, m.aId); const b = entrantById(cur, m.bId);
        const deckA = deckById(a?.deckId); const deckB = deckById(b?.deckId);
        let winnerId = m.aId;
        if (deckA && deckB && db.isComplete()) {
          const r = simulateOneGame(deckA, deckB, db, { myIndex: 0, difficulty: cur.difficulty });
          winnerId = r.winner === 'loss' ? m.bId : m.aId;
        }
        cur = recordMatchResult(cur, m.round, m.index, winnerId);
      }
    }
    saveTournament(cur);
    return cur;
  }
  function tournamentHtml() {
    const t = loadTournament();
    const champs = loadChampions();
    const champLine = champs.length
      ? `<p class="hint-small">🏆 歷屆冠軍：${champs.slice(0, 5).map((c) => escHtml(c.championName) + (c.youWon ? '（你）' : '')).join('、')}</p>` : '';
    if (!t) {
      const std = startersData.starters.filter((x) => x.group === 'standard');
      return `<div class="tournament-head">🏟️ 錦標賽（8 人單淘汰）</div>
        <p class="daily-desc">你＋7 名對手，八強→四強→決賽。你的比賽親自打，其他場次 AI 模擬；冠軍會記錄下來。</p>
        <p class="hint-small tournament-guide">${escHtml(tournamentGuide({ championCount: champs.length }))}</p>
        <div class="daily-row">
          <select id="tourn-deck">${std.map((x) => `<option value="${x.id}">${escHtml(x.name)}</option>`).join('')}</select>
          <select id="tourn-diff"><option value="easy">簡單</option><option value="normal" selected>普通</option><option value="hard">困難</option></select>
          <label><input type="checkbox" id="tourn-aifill" checked> AI 補位</label>
          <button id="tourn-start-btn" type="button">🏟️ 開賽</button>
        </div>${champLine}`;
    }
    const sum = tournamentSummary(t);
    const focusRound = tournamentFocusRound(t.matches, 'you');
    const bracket = [0, 1, 2].map((r) => {
      const ms = t.matches.filter((m) => m.round === r);
      if (!ms.length) return '';
      return `<div class="tourn-round${r === focusRound ? ' tourn-round--focus' : ''}" data-tourn-round="${r}"><b>${ROUND_NAMES[r]}${r === focusRound ? ' 📍目前輪次' : ''}</b>${ms.map((m) => {
        const a = entrantById(t, m.aId); const b = entrantById(t, m.bId);
        const nm = (e) => escHtml(e?.name || '?') + (m.winnerId && m.winnerId === e?.id ? ' ✅' : '');
        return `<div class="tourn-match">${nm(a)} vs ${nm(b)}${m.winnerId ? '' : '（未打）'}</div>`;
      }).join('')}</div>`;
    }).join('');
    const action = t.championId
      ? `<span class="daily-status">${t.championId === 'you' ? '🏆 你是冠軍！' : `🏆 冠軍：${escHtml(sum.championName || '')}`}</span>
         <button id="tourn-clear-btn" type="button">結束本屆</button>`
      : sum.eliminated
        ? `<span class="daily-status">你已被淘汰</span><button id="tourn-sim-btn" type="button">模擬到冠軍</button>
           <button id="tourn-clear-btn" type="button">放棄本屆</button>`
        : `<button id="tourn-play-btn" type="button">⚔️ 打${sum.roundName}</button>
           <button id="tourn-clear-btn" type="button">放棄本屆</button>`;
    return `<div class="tournament-head">🏟️ 錦標賽進行中・${sum.roundName}</div>
      <p class="hint-small tournament-guide">${escHtml(tournamentGuide({ hasTournament: true, champion: t.championId === 'you' ? 'you' : (t.championId ? (sum.championName || '對手') : null), eliminated: sum.eliminated, roundName: sum.roundName, championCount: champs.length }))}</p>${bracket}
      <button id="tourn-locate-btn" type="button" class="tourn-locate-btn">📍 定位到目前輪次</button>
      <div class="daily-row">${action}</div>${champLine}`;
  }
  function wireTournament() {
    const panel = root.querySelector('#tournament-panel');
    if (!panel) return;
    panel.querySelector('#tourn-start-btn')?.addEventListener('click', (e) => guardStart(e.currentTarget, () => {
      const myDeck = deckById(panel.querySelector('#tourn-deck')?.value);
      const opponents = startersData.starters.filter((x) => x.group === 'standard' && x.id !== myDeck?.id);
      const t = createTournament({
        myDeck, starters: opponents.length ? opponents : startersData.starters,
        difficulty: panel.querySelector('#tourn-diff')?.value || 'normal',
        aiFill: panel.querySelector('#tourn-aifill')?.checked !== false,
      });
      if (!t) return alert('預組尚未載入，請稍候再試。');
      advanceTournament(t);
      renderSetup();
    }));
    panel.querySelector('#tourn-locate-btn')?.addEventListener('click', () => {
      panel.querySelector('.tourn-round--focus')
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    panel.querySelector('#tourn-clear-btn')?.addEventListener('click', () => { clearTournament(); renderSetup(); });
    panel.querySelector('#tourn-sim-btn')?.addEventListener('click', () => {
      const t = loadTournament(); if (t) advanceTournament(t); renderSetup();
    });
    panel.querySelector('#tourn-play-btn')?.addEventListener('click', (e) => guardStart(e.currentTarget, () => {
      const t = loadTournament();
      const m = t && yourNextMatch(t);
      if (!m) return renderSetup();
      const me = entrantById(t, 'you');
      const opp = entrantById(t, m.aId === 'you' ? m.bId : m.aId);
      const deckA = deckById(me?.deckId); const deckB = deckById(opp?.deckId);
      if (!deckA || !deckB) return alert('錦標賽牌組尚未載入，請稍候再試。');
      startLocalMatch({
        mode: 'pve', recordMode: 'tournament', deckA, deckB, aiIndex: 1,
        aiDifficulty: t.difficulty, tutorial: false,
        tournament: { id: t.id, round: m.round, index: m.index },
      });
    }));
  }

  function saveLocalResume(lm) {
    // 批次42：續局擴充——故事/每日/限時活動也可續（meta 一併存，
    // 還原時以原模式重開再換上快照，通關/連勝判定不丟）；
    // 待選狀態（效果選擇/爆發窗口/猜拳/重抽/攻擊結算中）也可存，
    // 引擎快照已可序列化待選與爆發結算描述子（見 game.snapshot）。
    // 錦標賽/合作/第二章固定情境仍不存（賽程狀態在別處）。
    if (!lm || lm.mode !== 'pve' || lm.tournament || lm.coop || lm.chapter2) return;
    const g = lm.game;
    if (g.winner !== null) { clearLocalResume(resumeSlotOf(lm)); return; }
    try {
      saveResumeSlot({
        deckAId: lm.deckIds?.[0], deckBId: lm.deckIds?.[1],
        deckAName: lm.deckNames?.[0], deckBName: lm.deckNames?.[1],
        aiDifficulty: lm.aiDifficulty, turnNumber: g.turnNumber,
        recordMode: lm.recordMode, tutorial: !!lm.tutorial,
        story: lm.story || null, daily: lm.daily || null,
        weekly: lm.weekly || null,
        pendingLabel: g.pendingEffectChoice ? '效果選擇中'
          : g.pendingAttack ? '攻擊結算中'
            : g.pendingBurstHint ? '爆發可發動'
              : g.pendingFirstPlayer ? '決定先後攻中'
                : g.pendingMulligan ? '重抽決定中' : null,
        savedAt: Date.now(), game: g.snapshot(),
      });
    } catch { /* 容量不足等情況忽略，續局是加分不是必要 */ }
  }

  // 批次46 P0：開局入口永遠不靜默失敗。點擊立即回饋（停用＋開局中），
  // handler 例外顯示錯誤並恢復按鈕；重複點擊保護。
  function guardStart(btn, fn, busyLabel = '⏳ 開局中…') { // 批次50：結算按鈕共用防連點，文案可換
    if (!btn || btn.disabled) return;
    const original = btn.textContent;
    btn.disabled = true; btn.textContent = busyLabel;
    const fail = (e) => {
      console.error('[start-match]', e);
      recordError(sessionStorage, String(e?.stack || e));
      if (btn.isConnected) { btn.disabled = false; btn.textContent = original; }
      alert(`開局失敗：${friendlyError(e)}。請換一副預組再試，或重新整理頁面。`);
    };
    try {
      const r = fn();
      if (r && typeof r.catch === 'function') {
        // 非同步入口（連線）：失敗也要可見，不靜默；完成後恢復按鈕。
        r.then(() => { if (btn.isConnected) { btn.disabled = false; btn.textContent = original; } }, fail);
        return;
      }
    } catch (e) { fail(e); return; }
    // 成功進對局畫面會整頁重繪；若仍停在選單（被阻擋訊息擋下）恢復按鈕。
    setTimeout(() => { if (btn.isConnected) { btn.disabled = false; btn.textContent = original; } }, 1200);
  }

  function renderSetup() {
    // 回選單＝離開對局，引導卡一併收掉（進度已存 localStorage）。
    if (guidedUi) { const ui = guidedUi; guidedUi = null; ui.close(); }
    document.body.classList.remove('in-battle');
    selectedHand = null;
    logOpen = false;
    menuOpen = false;
    match = null;
    stopOnlineTimer();
    waitingRoomCode = null;
    selectionMode = null;
    fxReset();
    fxBaselinePending = false;
    // 每日挑戰：日期 hash 固定種子，指定預組/難度每日輪替；同日第一場
    // 完成才記錄勝負與連勝（localStorage），重打是練習不覆寫。
    const dailyTodayKey = dateKeyOf();
    const daily = dailyPlan(dailyTodayKey, startersData.starters);
    const dailySum = dailySummary(loadDailyRecords(), dailyTodayKey);
    const dailyStatusText = dailySum.todayStatus === 'win'
      ? '✅ 今日已完成：勝利'
      : dailySum.todayStatus === 'loss'
        ? '❌ 今日已完成：敗北'
        : '⏳ 今日尚未完成';
    root.innerHTML = `
      <div class="play-setup">
        <h3>開始對戰</h3>
        <!-- 批次40：快速開始列置頂。舊版進對戰頁先看到每日挑戰/每週/
             錦標賽/故事 30 關，模式表單與開始按鈕在整頁最下方，新手
             要捲很久才找得到開局；快速列一鍵教學或沿用上次預組打電腦。 -->
        <div class="quick-start" aria-label="快速開始">
          <button id="quick-tutorial-btn" type="button">🎮 第一次玩：教學對局</button>
          <button id="quick-pve-btn" type="button">⚔️ 快速對電腦${loadLastPveDecks() ? '（沿用上次預組）' : ''}</button>
          <button id="quick-pve-standard-btn" type="button">🟦 Standard 標準賽快速對電腦</button>
          <button id="quick-pve-eternal-btn" type="button">🟪 Eternal 永恆賽快速對電腦</button>
          <!-- 批次94：VS 對分選牌組（學官方 VS 雙側切換）。左右切換
               自己/AI 預組（與下方下拉共用選擇記憶），中央 VS，
               確認後按上方賽制按鈕開始。直式上下堆疊不擠。 -->
          ${['standard', 'eternal'].map((format) => `
          <div class="vs-deck" data-vs-format="${format}" aria-label="${format === 'standard' ? '標準賽' : '永恆賽'} VS 選牌組">
            <span class="vs-deck-format">${format === 'standard' ? '🟦 標準' : '🟪 永恆'}</span>
            <span class="vs-deck-side">
              <button type="button" class="vs-deck-arrow" data-vs-cycle="${format}:mine:-1" aria-label="上一個自己的預組">◀</button>
              <span class="vs-deck-name" id="vs-my-${format}">🎲 隨機預組</span>
              <button type="button" class="vs-deck-arrow" data-vs-cycle="${format}:mine:1" aria-label="下一個自己的預組">▶</button>
              <span class="vs-deck-who">你</span>
            </span>
            <span class="vs-deck-vs" aria-hidden="true">VS</span>
            <span class="vs-deck-side">
              <button type="button" class="vs-deck-arrow" data-vs-cycle="${format}:ai:-1" aria-label="上一個 AI 預組">◀</button>
              <span class="vs-deck-name" id="vs-ai-${format}">🎲 隨機預組</span>
              <button type="button" class="vs-deck-arrow" data-vs-cycle="${format}:ai:1" aria-label="下一個 AI 預組">▶</button>
              <span class="vs-deck-who">電腦</span>
            </span>
          </div>`).join('')}
          <label class="quick-deck-pick">標準賽預組
            <select id="quick-deck-standard" aria-label="標準賽快速對電腦使用的預組">
              <option value="">🎲 隨機預組</option>
              ${startersData.starters.filter((x) => x.group === 'standard').map((d) => `<option value="${escHtml(d.id)}">${escHtml(d.name)}</option>`).join('')}
            </select></label>
          <label class="quick-deck-pick">永恆賽預組
            <select id="quick-deck-eternal" aria-label="永恆賽快速對電腦使用的預組">
              <option value="">🎲 隨機預組</option>
              ${startersData.starters.filter((x) => x.group === 'eternal').map((d) => `<option value="${escHtml(d.id)}">${escHtml(d.name)}</option>`).join('')}
            </select></label>
          <label class="quick-deck-pick">標準賽 AI 預組
            <select id="quick-ai-deck-standard" aria-label="標準賽快速對電腦的 AI 預組">
              <option value="">🎲 AI 隨機預組</option>
              ${startersData.starters.filter((x) => x.group === 'standard').map((d) => `<option value="${escHtml(d.id)}">${escHtml(d.name)}</option>`).join('')}
            </select></label>
          <label class="quick-deck-pick">永恆賽 AI 預組
            <select id="quick-ai-deck-eternal" aria-label="永恆賽快速對電腦的 AI 預組">
              <option value="">🎲 AI 隨機預組</option>
              ${startersData.starters.filter((x) => x.group === 'eternal').map((d) => `<option value="${escHtml(d.id)}">${escHtml(d.name)}</option>`).join('')}
            </select></label>
          <label class="quick-deck-pick">標準賽電腦難度
            <select id="quick-difficulty-standard" aria-label="標準賽快速對電腦的電腦難度">
              <option value="easy">簡單（新手推薦）</option><option value="normal">普通</option><option value="hard">困難</option>
            </select></label>
          <label class="quick-deck-pick">永恆賽電腦難度
            <select id="quick-difficulty-eternal" aria-label="永恆賽快速對電腦的電腦難度">
              <option value="easy">簡單（新手推薦）</option><option value="normal">普通</option><option value="hard">困難</option>
            </select></label>
          <span class="hint-small">自己與 AI 的預組都可選（選同一副＝鏡像對局）；選「隨機」則該方隨機。預組與難度選擇會記住，首頁雙入口共用（標準/永恆難度分開記）。</span>
          <button id="quick-entry-reset-btn" type="button" class="quick-entry-reset-btn">↩️ 重置雙入口設定（預組回隨機、難度回全域）</button>
          <span class="hint-small quick-entry-reset-status" id="quick-entry-reset-status" role="status" aria-live="polite"></span>
          <span class="hint-small">想自己選預組/難度，往下捲到「🤖 單機對電腦」表單即可。</span>
        </div>
        ${listResumeSlots(loadResumeSlots()).map(({ slot, label, snap }) => `<div class="quick-start resume-start" aria-label="繼續${label}">
          <button type="button" class="resume-local-btn" data-resume-slot="${slot}">▶️ 繼續${label}（第 ${snap.turnNumber || '?'} 回合・${escHtml(snap.deckAName || '')} vs ${escHtml(snap.deckBName || '')}${snap.pendingLabel ? `・${escHtml(snap.pendingLabel)}` : ''}）</button>
          <button type="button" class="resume-discard-btn" data-resume-slot="${slot}">捨棄這場</button>
          <span class="hint-small">每種模式各保留一場續局，互不覆蓋；捨棄後無法復原。</span>
        </div>`).join('')}
        <div class="daily-challenge">
          <div class="daily-head">📅 每日挑戰 <span class="daily-date">${dailyTodayKey}</span>
            <span class="daily-streak">${dailySum.streak > 0 ? `🔥 連勝 ${dailySum.streak} 天` : '連勝 0 天'}${dailySum.bestStreak > 1 ? `（最佳 ${dailySum.bestStreak} 天）` : ''}</span>
          </div>
          <p class="daily-desc">今日指定：你用「${escHtml(daily.myDeck?.name || '—')}」對 AI「${escHtml(daily.aiDeck?.name || '—')}」（難度：${DAILY_DIFFICULTY_LABELS[daily.difficulty]}）。洗牌由日期種子固定，今天重開手牌都一樣；每天第一場完成才計勝負與連勝。</p>
          <div class="daily-row">
            <span class="daily-status daily-status--${dailySum.todayStatus}">${dailyStatusText}</span>
            <button id="daily-start-btn" type="button">${dailySum.today ? '🔁 再練一場（不計連勝）' : '⚔️ 開始今日挑戰'}</button>
          </div>
          <p class="hint-small daily-event-guide">${escHtml(dailyEventGuide({ todayStatus: dailySum.todayStatus, streak: dailySum.streak, weeklyCleared: weeklyEventSummary(loadWeeklyEventRecords(), weeklyEventPlan(undefined, startersData.starters).weekKey).cleared, weeklyDaysLeft: weeklyEventPlan(undefined, startersData.starters).daysLeft }))}</p>
          <p class="hint-small batch67-guide">${escHtml(dailyStreakGuide({ todayStatus: dailySum.todayStatus, streak: dailySum.streak, bestStreak: dailySum.bestStreak, totalDays: dailySum.totalDays }))}</p>
          <div class="daily-row daily-notify-row">
            <label><input type="checkbox" id="daily-notify-on" ${loadNotifySettings().enabled ? 'checked' : ''}> 🔔 每日提醒通知</label>
            <input type="time" id="daily-notify-time" value="${loadNotifySettings().time}" aria-label="提醒時間">
            <span class="hint-small">${notifyPermission() === 'unsupported' ? '此瀏覽器不支援通知' : notifyPermission() === 'denied' ? '通知已被瀏覽器封鎖，請到網站設定開啟' : '網站開啟/回前景且今日未完成、過提醒時間才通知（每天一次）'}</span>
          </div>
        </div>
        <div class="weekly-event" id="weekly-event-panel"></div>
        <div class="tournament-panel" id="tournament-panel">${tournamentHtml()}</div>
        <div class="story-panel" id="story-panel"></div>
        <div class="mode-tabs">
          <button class="mode-btn active" data-mode="pve">🤖 單機對電腦</button>
          <button class="mode-btn" data-mode="hotseat">👥 雙人同機對戰（傳遞交接）</button>
          <button class="mode-btn" data-mode="coop">🤝 雙人合作 2v2（接力對 AI）</button>
          <button class="mode-btn" data-mode="online">🌐 連線對戰（自架伺服器）</button>
        </div>
        <div class="tutorial-entry">
          <button id="tutorial-match-btn" type="button">🎮 教學對局（簡單 AI＋標準預組＋步驟提示）</button>
          <button id="guided-tutorial-btn" type="button">🧭 引導式實戰教學（逐步點選）${loadGuidedProgress()?.done ? '・已完成 ✅' : ''}</button>
          <button id="tutorial-ch2-btn" type="button">🎓 進階教學第二章（Flash／爆發／煌臨／合體）${loadChapter2Progress().length ? `・已完成 ${loadChapter2Progress().length}/${CHAPTER2_MISSIONS.length}` : ''}</button>
          <button id="tutorial-ch3-btn" type="button">📚 進階教學第三章（組牌／折抵／排名賽）${loadChapter3Progress().length ? `・已完成 ${loadChapter3Progress().length}/${CHAPTER3_LESSONS.length}` : ''}</button>
          ${(() => { const mp = conceptMissionPlan(conceptLessonPlan({ guidedDone: !!loadGuidedProgress()?.done, guidedSteps: loadGuidedProgress()?.completedSteps || 0, chapter2Done: loadChapter2Progress().length, chapter3Done: loadChapter3Progress().length }), loadConceptMissions()); return `<details class="concept-lessons"><summary>🧩 教學一概念一關（獨立任務 ${mp.doneCount}/${mp.total}）</summary><ol>${mp.lessons.map((l) => `<li>${l.status === 'done' ? '✅' : l.status === 'available' ? '▶️' : '🔒'} 第 ${l.index} 關「${escHtml(l.concept)}」<span class="hint-small">（${escHtml(l.where)}・${escHtml(l.reward)}）</span><div class="hint-small">🎯 任務：${escHtml(l.mission)}<br/>❓ 自我檢查：${escHtml(l.check)}</div>${l.status !== 'locked' ? `<button type="button" class="concept-mission-btn" data-concept-mission="${l.id}">${l.missionDone ? '↩️ 取消任務完成' : '✔️ 任務完成'}</button>` : ''}</li>`).join('')}</ol></details>`; })()}
          <span class="hint-small">教學對局固定用簡單 AI 放水，讓你先學流程；第一次玩建議先按上方分頁列「📖 新手教學」看引導，再打教學對局。第二章是固定情境實戰任務（手牌/場面預置），逐步講解可跳過。</span>
        </div>
        <p class="hint-small">打完的對局會自動記到「📊 戰績」分頁（只存這台裝置、不上傳），最近 ${MAX_REPLAYS} 場還可以逐步重播；中途離開的未結束對局不記錄、也不存重播。</p>
        ${db.isComplete() ? '' : '<p class="hint-small eternal-wait-hint">⏳ 完整卡池背景載入中：永恆賽預組（全卡池）需等載入完成才能開局，選了會提示等待、不會缺卡開局；標準賽與示範預組可先玩。</p>'}
        <div id="mode-body"></div>
      </div>
    `;
    root.querySelectorAll('[data-concept-mission]').forEach((b) => { b.onclick = () => { toggleConceptMission(null, b.dataset.conceptMission); renderSetup(); }; });
    root.querySelector('#quick-tutorial-btn').onclick = (e) => guardStart(e.currentTarget, () => startTutorialMatch());
    root.querySelector('#quick-pve-btn').onclick = (e) => guardStart(e.currentTarget, () => {
      const last = loadLastPveDecks();
      const std = startersData.starters.filter((x) => x.group === 'standard');
      const myDeck = (last && resolveDeck(last.my)) || std[0] || startersData.starters[0];
      const aiDeck = (last && startersData.starters.find((x) => x.id === last.ai))
        || std.find((x) => x.id !== myDeck?.id) || startersData.starters[1];
      if (!myDeck || !aiDeck) return alert('預組尚未載入，請稍候再試。');
      const block = deckBlockMessage(myDeck) || deckBlockMessage(aiDeck)
        || formatMismatchMessage(myDeck, aiDeck);
      if (block) return alert(block);
      // 批次41 P0：快速 PvE 舊版傳 tutorial:true，連帶跳過猜拳選先後攻
      // 與官方重抽（startLocalMatch 以 tutorial 判定）。快速對電腦是
      // 一般對局，改 tutorial:false 走完整開局流程；行動提示仍預設開。
      startLocalMatch({ mode: 'pve', deckA: myDeck, deckB: aiDeck, aiIndex: 1,
        aiDifficulty: defaultAiDifficulty(), tutorial: false });
    });
    // 批次76：首頁 Standard/Eternal 雙大入口對應開局。該賽制預組
    // 隨機抽兩副不同預組（玩家/AI）；永恆需完整卡池，未載完明示
    // 等待不缺卡開局。走完整開局流程（猜拳/重抽），非教學模式。
    const startQuickFormat = (format) => {
      const pool = startersData.starters.filter((x) => x.group === format);
      if (!pool.length) return alert('預組尚未載入，請稍候再試。');
      if (format === 'eternal' && !db.isComplete())
        return alert('⏳ 完整卡池背景載入中，永恆賽預組需等載入完成才能開局（標準賽可先玩）。');
      // 批次77：玩家可選預組（首頁/對戰頁共用 localStorage 選擇），
      // 未選或已不存在才隨機；AI 永遠隨機另一副。
      let chosenId = ''; let aiChosenId = '';
      try {
        chosenId = localStorage.getItem(quickDeckStorageKey(format)) || '';
        aiChosenId = localStorage.getItem(quickAiDeckStorageKey(format)) || '';
      } catch { /* 隱私模式略過 */ }
      const picked = pickQuickFormatDecks(pool, chosenId, Math.random, aiChosenId);
      const myDeck = picked?.myDeck;
      const aiDeck = picked?.aiDeck;
      if (!myDeck || !aiDeck) return alert('預組尚未載入，請稍候再試。');
      const block = deckBlockMessage(myDeck) || deckBlockMessage(aiDeck)
        || formatMismatchMessage(myDeck, aiDeck);
      if (block) return alert(block);
      let storedDiff = '';
      try { storedDiff = localStorage.getItem(quickDifficultyStorageKey(format)) || ''; } catch { /* 略過 */ }
      startLocalMatch({ mode: 'pve', deckA: myDeck, deckB: aiDeck, aiIndex: 1,
        aiDifficulty: resolveQuickDifficulty(storedDiff, defaultAiDifficulty()), tutorial: false });
    };
    root.querySelector('#quick-pve-standard-btn').onclick = (e) => guardStart(e.currentTarget, () => startQuickFormat('standard'));
    root.querySelector('#quick-pve-eternal-btn').onclick = (e) => guardStart(e.currentTarget, () => startQuickFormat('eternal'));
    // 批次77：預組下拉與首頁共用選擇（localStorage）。
    for (const format of ['standard', 'eternal']) {
      for (const [selId, keyFn] of [[`#quick-deck-${format}`, quickDeckStorageKey],
        [`#quick-ai-deck-${format}`, quickAiDeckStorageKey]]) {
        const sel = root.querySelector(selId);
        if (!sel) continue;
        try { sel.value = localStorage.getItem(keyFn(format)) || ''; } catch { /* 略過 */ }
        if (sel.value && ![...sel.options].some((o) => o.value === sel.value)) sel.value = '';
        sel.addEventListener('change', () => {
          try { localStorage.setItem(keyFn(format), sel.value); } catch { /* 略過 */ }
        });
      }
      // 批次79：雙入口難度下拉（與首頁共用、未選退回全域難度）。
      const dsel = root.querySelector(`#quick-difficulty-${format}`);
      if (dsel) {
        let storedDiff = '';
        try { storedDiff = localStorage.getItem(quickDifficultyStorageKey(format)) || ''; } catch { /* 略過 */ }
        dsel.value = resolveQuickDifficulty(storedDiff, defaultAiDifficulty());
        dsel.addEventListener('change', () => {
          try { localStorage.setItem(quickDifficultyStorageKey(format), dsel.value); } catch { /* 略過 */ }
        });
      }
    }
    // 批次94：VS 對分切換與下拉/記憶同步。
    const syncVsLabels = () => {
      for (const format of ['standard', 'eternal']) {
        const pool = startersData.starters.filter((x) => x.group === format);
        for (const [who, selId, labelId] of [['mine', `#quick-deck-${format}`, `#vs-my-${format}`],
          ['ai', `#quick-ai-deck-${format}`, `#vs-ai-${format}`]]) {
          const sel = root.querySelector(selId);
          const label = root.querySelector(labelId);
          if (!label) continue;
          const deck = pool.find((d) => d.id === (sel?.value || ''));
          label.textContent = deck ? deck.name : '🎲 隨機預組';
        }
      }
    };
    root.querySelectorAll('[data-vs-cycle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [format, who, dirRaw] = btn.dataset.vsCycle.split(':');
        const pool = startersData.starters.filter((x) => x.group === format);
        const sel = root.querySelector(who === 'mine' ? `#quick-deck-${format}` : `#quick-ai-deck-${format}`);
        const plan = vsDeckCyclePlan(pool, sel?.value || '', Number(dirRaw) || 1);
        if (!plan || !sel) return;
        sel.value = plan.id;
        try {
          localStorage.setItem(who === 'mine' ? quickDeckStorageKey(format)
            : quickAiDeckStorageKey(format), plan.id);
        } catch { /* 隱私模式略過 */ }
        syncVsLabels();
      });
    });
    root.querySelectorAll('#quick-deck-standard,#quick-deck-eternal,#quick-ai-deck-standard,#quick-ai-deck-eternal')
      .forEach((sel) => sel.addEventListener('change', syncVsLabels));
    syncVsLabels();
    // 批次80：雙入口設定一鍵重置（與首頁共用同一批記憶；全域難度不動）。
    // 批次81：加兩段式確認，第一下只待確認、5 秒內再按才真的清。
    let resetArmedAt = null;
    root.querySelector('#quick-entry-reset-btn')?.addEventListener('click', (e) => {
      const btn = e.currentTarget;
      const step = nextResetConfirm(resetArmedAt);
      resetArmedAt = step.armedAt;
      if (!step.confirm) {
        const original = btn.dataset.resetLabel || btn.textContent;
        btn.dataset.resetLabel = original;
        btn.textContent = RESET_CONFIRM_LABEL;
        const st = root.querySelector('#quick-entry-reset-status');
        if (st) st.textContent = '⚠️ 尚未重置：5 秒內再按一次才會清除預組/難度記憶。';
        setTimeout(() => {
          if (resetArmedAt && Date.now() - resetArmedAt >= RESET_CONFIRM_WINDOW_MS) {
            resetArmedAt = null; btn.textContent = original;
            if (st) st.textContent = '';
          }
        }, RESET_CONFIRM_WINDOW_MS + 50);
        return;
      }
      btn.textContent = btn.dataset.resetLabel || btn.textContent;
      resetQuickEntrySettings(localStorage);
      for (const format of ['standard', 'eternal']) {
        for (const selId of [`#quick-deck-${format}`, `#quick-ai-deck-${format}`]) {
          const sel = root.querySelector(selId); if (sel) sel.value = '';
        }
        const dsel = root.querySelector(`#quick-difficulty-${format}`);
        if (dsel) dsel.value = resolveQuickDifficulty('', defaultAiDifficulty());
      }
      syncVsLabels();
      const status = root.querySelector('#quick-entry-reset-status');
      if (status) status.textContent = '✅ 已重置：標準/永恆預組回隨機、難度回全域設定。';
    });
    root.querySelectorAll('.resume-discard-btn').forEach((btn) => btn.addEventListener('click', () => {
      clearLocalResume(btn.dataset.resumeSlot); renderSetup();
    }));
    root.querySelectorAll('.resume-local-btn').forEach((btn) => btn.addEventListener('click', (e) => guardStart(e.currentTarget, () => {
      const snap = loadResumeSlots()[btn.dataset.resumeSlot];
      if (!snap) return renderSetup();
      const findDeck = (id) => startersData.starters.find((s) => s.id === id) || deckStore.get(id);
      const deckA = findDeck(snap.deckAId);
      const deckB = findDeck(snap.deckBId);
      const restored = Game.restore(db, snap.game);
      if (!deckA || !deckB || !restored) {
        clearLocalResume(btn.dataset.resumeSlot);
        return alert('上一場的牌組已不存在或快照損壞，已清除續局記錄，請重新開始。');
      }
      startLocalMatch({ mode: 'pve', recordMode: snap.recordMode || 'pve',
        deckA, deckB, aiIndex: 1,
        aiDifficulty: snap.aiDifficulty || 'normal',
        tutorial: !!snap.tutorial,
        story: snap.story || null, daily: snap.daily || null,
        weekly: snap.weekly || null });
      match.game = restored;
      fxReset();
      // 待選/攻擊結算中還原：先讓玩家處理待選；AI 優先權的 Flash
      // 窗口由 driveAiFlash 續跑，AI 回合自由狀態才整段驅動。
      if (!restored.pendingEffectChoice && restored.winner === null) {
        if (restored.pendingAttack) driveAiFlash();
        if (restored.activePlayerIndex === 1 && !restored.pendingAttack
          && !restored.pendingEffectChoice && !isOpeningPending(restored)) runAiUntilBlocked();
      }
      renderBoard();
    })));
    root.querySelector('#tutorial-match-btn').onclick = (e) => guardStart(e.currentTarget, () => startTutorialMatch());
    root.querySelector('#guided-tutorial-btn').onclick = (e) => guardStart(e.currentTarget, () => startGuidedTutorial());
    root.querySelector('#tutorial-ch2-btn').onclick = (e) => guardStart(e.currentTarget, () => startTutorialChapter2());
    root.querySelector('#tutorial-ch3-btn').onclick = (e) => guardStart(e.currentTarget, () => openTutorialChapter3({ onDone: () => renderSetup() }));
    root.querySelector('#daily-start-btn').onclick = (e) => guardStart(e.currentTarget, () => {
      if (!daily.myDeck || !daily.aiDeck) return alert('每日挑戰預組尚未載入，請稍候再試。');
      const block = deckBlockMessage(daily.myDeck) || deckBlockMessage(daily.aiDeck);
      if (block) return alert(block);
      startLocalMatch({
        mode: 'pve', deckA: daily.myDeck, deckB: daily.aiDeck, aiIndex: 1,
        aiDifficulty: daily.difficulty, tutorial: true, seed: daily.seed,
        daily: {
          dateKey: daily.dateKey, myDeckId: daily.myDeck.id, myDeckName: daily.myDeck.name,
          aiDeckId: daily.aiDeck.id, aiDeckName: daily.aiDeck.name, difficulty: daily.difficulty,
        },
      });
    });
    wireTournament();
    maybeNotifyDaily();
    root.querySelector('#daily-notify-on')?.addEventListener('change', async (e) => {
      const settings = loadNotifySettings();
      if (e.target.checked) {
        const perm = await requestNotifyPermission();
        if (perm !== 'granted') { e.target.checked = false; alert('通知未授權，無法開啟每日提醒。'); return; }
      }
      saveNotifySettings({ ...settings, enabled: e.target.checked, time: root.querySelector('#daily-notify-time')?.value || settings.time });
      maybeNotifyDaily();
    });
    root.querySelector('#daily-notify-time')?.addEventListener('change', (e) => {
      saveNotifySettings({ ...loadNotifySettings(), time: e.target.value });
    });
    // 故事模式（批次15 第一部＋批次16 第二部＋批次18 第三部，共 30 關）：
    // 原創劇情依序解鎖（後一部需先通關前一部），對手預組＋AI 難度遞增，特殊條件
    // （起始生命/儲備/回合上限）見 story.js。玩家自選出戰牌組（我的
    // 卡組或預組皆可），通關記錄存 localStorage 並隨同步碼雲端備份。
    function renderStoryPanel() {
      const panel = root.querySelector('#story-panel');
      if (!panel) return;
      const progress = loadStoryProgress();
      const sum = storySummary(progress);
      const next = nextStoryStage(progress);
      if (!storySelectedId || !storyStageById(storySelectedId)) {
        storySelectedId = (next || STORY_STAGES[STORY_STAGES.length - 1]).id;
      }
      const stage = storyStageById(storySelectedId);
      const stageIdx = storyStageIndex(stage.id);
      const sideIdx = storySideStageIndex(stage.id);
      const isSide = sideIdx >= 0;
      const stageLabel = isSide ? `外傳第 ${sideIdx + 1} 關` : `第 ${stageIdx + 1} 關`;
      const unlocked = isStoryStageUnlocked(stage, progress);
      const cleared = progress.cleared[stage.id];
      const opponentDeck = startersData.starters.find((x) => x.id === stage.opponentDeckId);
      const stageButton = (st) => {
        const i = storyStageIndex(st.id);
        const stUnlocked = isStoryStageUnlocked(st, progress);
        const stCleared = !!progress.cleared[st.id];
        return `<button type="button" class="story-stage-btn${st.id === stage.id ? ' active' : ''}"
          data-story-stage="${st.id}" ${stUnlocked ? '' : 'disabled'}
          aria-pressed="${st.id === stage.id}"
          title="${stUnlocked ? escHtml(st.title) : (i > 0 && i === storyPartOf(st)?.startIndex ? `${storyPartOf(st).unlockHint}${storyPartOf(st).shortLabel}` : '通關前一關後解鎖')}">${stCleared ? '✅' : stUnlocked ? '📖' : '🔒'} ${i + 1}</button>`;
      };
      // 分部顯示：第一部《六色燈塔》1~10 關、第二部《第八色》11~20 關、
      // 第三部《第九色》21~30 關，各顯示該部進度 x/10（總進度 x/30 在標題摘要）。
      const sideProg = storySideProgress(progress);
      const sideRows = `
        <div class="story-chapter story-part-head">外傳《第九色之後》挑戰關卡（${sideProg.clearedCount}/${sideProg.total}）<span class="story-env-chip" title="${escHtml(STORY_SIDE_ENV.envText)}">🌐 ${escHtml(STORY_SIDE_ENV.envLabel)}</span>${sideProg.unlocked ? '' : ' 🔒 通關正傳 30 關後解鎖'}</div>
        <div class="story-stage-row" role="group" aria-label="外傳挑戰關卡選擇">${STORY_SIDE_STAGES.map((st, i) => {
          const stUnlocked = isStorySideUnlocked(st, progress);
          const stCleared = !!progress.cleared[st.id];
          return `<button type="button" class="story-stage-btn${st.id === stage.id ? ' active' : ''}"
            data-story-stage="${st.id}" ${stUnlocked ? '' : 'disabled'}
            aria-pressed="${st.id === stage.id}"
            title="${stUnlocked ? escHtml(st.title) : (i === 0 ? '通關正傳 30 關後解鎖' : '通關前一外傳關後解鎖')}">${stCleared ? '✅' : stUnlocked ? '⭐' : '🔒'} 外${i + 1}</button>`;
        }).join('')}</div>
        <p class="hint-small">外傳每關有特殊勝利條件（見下方關卡說明），只贏對局不夠、達成條件才算通關。外傳進度隨同步碼雲端備份，換裝置還原同步碼即可接續。</p>`;
      const chapterGroups = storyChapterGroups(progress);
      const partRows = storyPartProgress(progress).map((part) => `
        <div class="story-chapter story-part-head">${escHtml(part.label)}（${part.clearedCount}/${part.total}）<span class="story-env-chip" title="${escHtml(part.envText)}">🌐 ${escHtml(part.envLabel)}</span>${part.unlocked ? '' : ` 🔒 ${escHtml(part.unlockHint)}`}</div>
        ${chapterGroups.filter((g) => g.partId === part.id).map((g) => `
        <div class="story-chapter-row"><span class="story-chapter-name">${escHtml(g.chapter)}（${g.clearedCount}/${g.total}）</span>
        <span class="story-stage-row" role="group" aria-label="${escHtml(g.chapter)}關卡選擇">${g.stages.map(stageButton).join('')}</span></div>`).join('')}`).join('');
      panel.innerHTML = `
        <div class="story-head">📖 故事模式《六色燈塔》<span class="story-progress">${escHtml(sum.text)}</span></div>
        <p class="hint-small batch67-guide" aria-live="polite">${escHtml(storyProgressGuide({ cleared: sum.clearedCount, total: sum.total, sideCleared: sideProg.clearedCount, sideTotal: sideProg.total, nextLabel: next ? `第 ${storyStageIndex(next.id) + 1} 關「${next.title}」` : '', nextSideLabel: storySideNextLabel(sideProg.nextStage, sideProg.nextStage ? storySideStageIndex(sideProg.nextStage.id) : 0) }))}</p>
        <p class="daily-desc">原創劇情共 ${STORY_STAGES.length} 關：第一部《六色燈塔》10 關＋第二部《第八色》10 關＋第三部《第九色》10 關，依序解鎖（後一部需先通關前一部）；難度靠 AI 難度、對手預組與特殊條件遞增。通關記錄與稱號（點燈人／六色巡禮者／第七色的見證者／霧海領航者／第八色的守燈人／潮汐圖書館的讀者／第九色的命名者）存在這台裝置並隨同步碼雲端備份，成就頁也看得到。</p>
        ${partRows}
        ${sideRows}
        <div class="story-detail">
          <div class="story-chapter">${escHtml(stage.chapter)}</div>
          <div class="story-title">${stageLabel}「${escHtml(stage.title)}」${cleared ? ' ✅ 已通關' : ''}</div>
          <p class="story-guide" aria-live="polite">${escHtml(storyStageGuide({ stage, unlocked, cleared, isSide, stageNumber: isSide ? sideIdx + 1 : stageIdx + 1 }).statusText)}</p>
          <p class="story-intro">${escHtml(stage.intro)}</p>
          <p class="hint-small">對手：${escHtml(stage.opponentName)}（${escHtml(opponentDeck?.name || stage.opponentDeckId)}・AI ${STORY_DIFFICULTY_LABELS[stage.difficulty]}）<br>
          特殊條件：${escHtml(storySpecialText(stage))}<br>
          攻略提示：${escHtml(stage.hint)}${cleared?.turns ? `<br>最佳通關：${cleared.turns} 回合${cleared.deckName ? `・用「${escHtml(cleared.deckName)}」` : ''}` : ''}</p>
          <div class="daily-row">
            <label>我的出戰卡組 <select id="story-my-deck">${deckSelectOptions()}</select></label>
            <button id="story-start-btn" type="button" ${unlocked ? '' : 'disabled'}>${escHtml(storyStageGuide({ stage, unlocked, cleared, isSide, stageNumber: isSide ? sideIdx + 1 : stageIdx + 1 }).ctaText)}</button>
          </div>
          <div id="story-status" class="deck-status"></div>
        </div>`;
      panel.querySelectorAll('[data-story-stage]').forEach((btn) => {
        btn.onclick = () => { storySelectedId = btn.dataset.storyStage; renderStoryPanel(); };
      });
      const deckSel = panel.querySelector('#story-my-deck');
      const statusEl = panel.querySelector('#story-status');
      const checkStoryStatus = () => {
        const deckA = resolveDeck(deckSel.value);
        const block = deckBlockMessage(deckA) || deckBlockMessage(opponentDeck);
        statusEl.className = 'deck-status ' + (block ? 'bad' : 'ok');
        statusEl.textContent = block || '✅ 牌組合法，可以開始挑戰';
        return block;
      };
      deckSel.onchange = checkStoryStatus;
      checkStoryStatus();
      panel.querySelector('#story-start-btn').onclick = (e) => guardStart(e.currentTarget, () => {
        const block = checkStoryStatus();
        if (block) return alert(block);
        startStoryStage(stage, resolveDeck(deckSel.value));
      });
    }
    function startStoryStage(stage, deckA) {
      const deckB = startersData.starters.find((x) => x.id === stage.opponentDeckId);
      const block = deckBlockMessage(deckA) || deckBlockMessage(deckB);
      if (block) return alert(block);
      recordStoryAttempt(stage.id);
      storySelectedId = stage.id;
      startLocalMatch({
        mode: 'pve', recordMode: 'story', deckA, deckB, aiIndex: 1,
        aiDifficulty: stage.difficulty, tutorial: true,
        story: { stageId: stage.id },
      });
    }
    renderStoryPanel();

    // 限時活動（批次19）：每週特殊規則輪替，AI 預組/難度由週序號決定；
    // 玩家自選出戰牌組，本週戰績存本機（首勝標記）。
    function renderWeeklyPanel() {
      const panel = root.querySelector('#weekly-event-panel');
      if (!panel) return;
      const plan = weeklyEventPlan(undefined, startersData.starters);
      const sum = weeklyEventSummary(loadWeeklyEventRecords(), plan.weekKey);
      panel.innerHTML = `
        <div class="weekly-event-head">
          <span>🎪 限時活動</span>
          <span class="weekly-event-rule">${plan.rule.icon} 本週規則「${escHtml(plan.rule.name)}」</span>
          <span class="weekly-event-meta">${escHtml(plan.label)}・剩 ${plan.daysLeft} 天</span>
        </div>
        <p class="daily-desc">${escHtml(plan.rule.desc)}<br>
        本週對手：AI「${escHtml(plan.aiDeck?.name || '—')}」（難度：${RECOMMEND_DIFFICULTY_LABELS[plan.difficulty]}）。特殊規則雙方同等適用，不計段位分。</p>
        <div class="daily-row">
          <label>我的出戰卡組 <select id="weekly-my-deck">${deckSelectOptions()}</select></label>
          <span class="daily-status">${escHtml(sum.text)}</span>
          <button id="weekly-start-btn" type="button">${sum.cleared ? '🔁 再戰一場' : '⚔️ 挑戰本週活動'}</button>
        </div>
        <div id="weekly-status" class="deck-status"></div>`;
      const deckSel = panel.querySelector('#weekly-my-deck');
      const statusEl = panel.querySelector('#weekly-status');
      const check = () => {
        const block = deckBlockMessage(resolveDeck(deckSel.value))
          || deckBlockMessage(plan.aiDeck);
        statusEl.className = 'deck-status ' + (block ? 'bad' : 'ok');
        statusEl.textContent = block || '✅ 牌組合法，可以開始挑戰';
        return block;
      };
      deckSel.onchange = check;
      check();
      panel.querySelector('#weekly-start-btn').onclick = (e) => guardStart(e.currentTarget, () => {
        const block = check();
        if (block) return alert(block);
        startLocalMatch({
          mode: 'pve', recordMode: 'weekly',
          deckA: resolveDeck(deckSel.value), deckB: plan.aiDeck, aiIndex: 1,
          aiDifficulty: plan.difficulty, tutorial: true,
          weekly: { weekKey: plan.weekKey, ruleId: plan.rule.id },
        });
      });
    }
    renderWeeklyPanel();

    const body = root.querySelector('#mode-body');
    const buttons = root.querySelectorAll('.mode-btn');

    // 批次35：預組依來源（官方/自製/示範）×賽制分組；可傳入篩選後清單。
    function starterOptions(prefix, list = startersData.starters) {
      return groupStarters(list).map((g) =>
        `<optgroup label="${escHtml(g.label)}（${g.list.length} 副）">${g.list.map((s) => `<option value="${prefix}${s.id}">[${escHtml(starterCatalogNo(s, startersData.starters))}] ${escHtml(s.name)}</option>`).join('')}</optgroup>`).join('');
    }
    function starterFilterBarHtml() {
      const counts = starterCounts(startersData.starters);
      const opts = (items) => items.map((x) => `<option value="${x.id}">${escHtml(x.label)}</option>`).join('');
      const themes = [{ id: 'all', label: '全部主題' },
        ...starterThemes(startersData.starters).map((t) => ({ id: t, label: t }))];
      return `<div class="starter-filter" aria-label="預組篩選">
        <span class="starter-count">🃏 預組共 ${counts.total} 副（官方 ${counts.official}・自製 ${counts.custom}・示範 ${counts.demo}）</span>
        <span class="hint-small starter-series-line">📚 系列編目：${starterSeriesGroups(startersData.starters).map((g) => `${escHtml(g.label)} ${g.count} 副`).join('・')}</span>
        <label>賽制 <select id="starter-filter-format">${opts(STARTER_FORMATS)}</select></label>
        <label>顏色 <select id="starter-filter-color">${opts(STARTER_COLORS)}</select></label>
        <label>主題 <select id="starter-filter-theme">${opts(themes)}</select></label>
        <label>來源 <select id="starter-filter-source">${opts(STARTER_SOURCES)}</select></label>
        <label>搜尋 <input type="search" id="starter-search" class="starter-search-input" placeholder="預組名/主題/官方代碼" aria-label="搜尋預組" /></label>
        <label class="chk"><input type="checkbox" id="starter-fav-only" /> ⭐ 只看收藏</label>
        <span class="hint-small" id="starter-filter-count" aria-live="polite"></span>
      </div>`;
    }
    function readStarterFilter(scope) {
      return {
        format: scope.querySelector('#starter-filter-format')?.value || 'all',
        color: scope.querySelector('#starter-filter-color')?.value || 'all',
        theme: scope.querySelector('#starter-filter-theme')?.value || 'all',
        source: scope.querySelector('#starter-filter-source')?.value || 'all',
        query: scope.querySelector('#starter-search')?.value || '',
        favoritesOnly: scope.querySelector('#starter-fav-only')?.checked === true,
      };
    }

    // 兩階段載入：永恆賽預組的卡不在精簡標準包裡，完整卡池背景載入完成前
    // db 還沒有這些卡。此時選了永恆預組要明確提示等待並擋下開局，
    // 不能讓 validateDeck 報「未知卡片」或缺卡開局。載入完成後 app.js 會
    // 重畫對戰設定頁，提示自動消失。賽制跟著牌組走（deck.format），
    // 選永恆預組即自動以永恆賽驗證，不需另外切換賽制選單。
    function missingCardIds(deck) {
      if (!deck) return [];
      const missing = new Set();
      for (const e of deck.main || []) if (!db.hasCard(e.id)) missing.add(e.id);
      if (deck.contractCardId && !db.hasCard(deck.contractCardId)) missing.add(deck.contractCardId);
      return [...missing];
    }
    function waitingMessage(deck) {
      return `⏳ 「${deck.name}」需要完整卡池（永恆賽全卡池），目前背景載入中（尚缺 ${missingCardIds(deck).length} 種卡），請稍候載入完成再開始；標準賽/示範預組可先玩。`;
    }
    function formatLabel(deck) {
      return FORMATS[deck?.format]?.label || deck?.format || '';
    }
    // 回傳 null 表示可開局；否則回傳要顯示的阻擋訊息（等待載入或不合法）。
    function deckBlockMessage(deck) {
      if (!deck) return '尚未選擇卡組';
      if (missingCardIds(deck).length) return waitingMessage(deck);
      const r = validateDeck(deck, db);
      return r.valid ? null : '❌ 卡組不合法：' + r.errors.join('；');
    }

    function deckSelectOptions() {
      const own = deckStore.all().map((d) => `<option value="own:${d.id}">${escHtml(d.name)}</option>`).join('');
      return (own ? `<optgroup label="我的卡組">${own}</optgroup>` : '') + starterOptions('starter:');
    }

    function resolveDeck(value) {
      const [kind, id] = value.split(':');
      if (kind === 'own') return deckStore.get(id);
      return startersData.starters.find((s) => s.id === id);
    }

    function renderPve() {
      let aiDifficulty = defaultAiDifficulty(); // 批次40 首局簡單 AI
      body.innerHTML = `
        <p class="hint">選擇你要出戰的卡組（必須合法），電腦對手使用預組之一（官方預組還原、自製主題或示範教學）。選永恆賽預組會自動以永恆賽驗證。可用下方篩選依賽制/顏色/主題/來源縮小預組清單（自組卡組不受篩選影響）。</p>
        ${starterFilterBarHtml()}
        <label>我的卡組 <select id="pve-my-deck">${deckSelectOptions()}</select></label>
        <button type="button" id="pve-random-my" class="starter-random-btn">🎲 隨機選我的預組</button>
        <button type="button" id="pve-fav-toggle" class="starter-fav-toggle" aria-pressed="false">⭐ 收藏這副預組</button>
        <label>電腦對手卡組
          <select id="pve-ai-deck">${starterOptions('')}</select>
        </label>
        <button type="button" id="pve-random-ai" class="starter-random-btn">🎲 隨機選對手預組</button>
        <div class="difficulty-field">
          <span class="difficulty-label">電腦難度</span>
          <div class="difficulty-row" role="group" aria-label="電腦難度">
            ${AI_DIFFICULTIES.map((d) => `<button type="button" class="difficulty-btn${d === aiDifficulty ? ' active' : ''}" data-difficulty="${d}" aria-pressed="${d === aiDifficulty}">${AI_DIFFICULTY_LABELS[d]}</button>`).join('')}
          </div>
          <span class="hint-small" id="pve-difficulty-desc">${AI_DIFFICULTY_DESCRIPTIONS[aiDifficulty]}</span>
          ${(() => { const g55 = firstGameGuide({ matchCount: loadMatchRecords().length, difficultyChosen: !!localStorage.getItem(AI_DIFFICULTY_KEY), difficulty: aiDifficulty }); return g55.show ? `<span class="hint-small first-game-guide" role="status">${escHtml(g55.text)}</span>` : ''; })()}
        </div>
        <div class="match-recommend" id="pve-recommend" aria-label="配對推薦"></div>
        <div id="pve-vs" class="vs-panel" aria-label="對戰雙方"></div>
        <div id="pve-deck-status" class="deck-status"></div>
        <label class="chk"><input type="checkbox" id="pve-tutorial" checked /> 顯示行動提示（每步驟大字告訴你現在要做什麼）</label>
        <button id="pve-start" class="begin-battle-btn">⚔️ 開始對戰 Begin Battle</button>
      `;
      body.querySelectorAll('.difficulty-btn').forEach((btn) => {
        btn.onclick = () => {
          aiDifficulty = btn.dataset.difficulty;
          storeAiDifficulty(aiDifficulty);
          body.querySelectorAll('.difficulty-btn').forEach((b) => {
            const active = b.dataset.difficulty === aiDifficulty;
            b.classList.toggle('active', active);
            b.setAttribute('aria-pressed', String(active));
          });
          body.querySelector('#pve-difficulty-desc').textContent = AI_DIFFICULTY_DESCRIPTIONS[aiDifficulty];
        };
      });
      const myDeckSel = body.querySelector('#pve-my-deck');
      const aiDeckSel = body.querySelector('#pve-ai-deck');
      // 批次40：沿用上次雙方牌組；沒記錄時對手換一副不同的標準預組。
      {
        const last = loadLastPveDecks();
        if (last) {
          if ([...myDeckSel.options].some((o) => o.value === last.my)) myDeckSel.value = last.my;
          if ([...aiDeckSel.options].some((o) => o.value === last.ai)) aiDeckSel.value = last.ai;
        } else {
          const std = startersData.starters.filter((x) => x.group === 'standard');
          const alt = std.find((x) => `starter:${x.id}` !== myDeckSel.value);
          if (alt) aiDeckSel.value = alt.id;
        }
      }
      const statusEl = body.querySelector('#pve-deck-status');
      function vsHtml(deck, label) {
        // 批次35：核心卡圖＋主題/難度/來源/玩法一句話（自組卡組無 meta 時不顯示）。
        const isStarter = deck && startersData.starters.some((s) => s.id === deck.id);
        const meta = isStarter ? starterMeta(deck) : null;
        const coreId = meta?.coreCardId || deck?.main?.[0]?.id;
        const card = coreId && db.hasCard(coreId) ? safeCard(db,coreId) : null;
        const info = meta ? `<div class="vs-deck-meta">${escHtml(meta.theme)}・難度 ${DIFFICULTY_LABELS[meta.difficulty]}${meta.sourceSet ? `・官方 ${escHtml(meta.sourceSet)}` : ''}</div>
          ${meta.desc ? `<div class="vs-deck-desc">${escHtml(meta.desc)}</div>` : ''}` : '';
        return `<div class="vs-side"><div class="vs-who">${label}</div>
          ${card ? cardArtHtml(card, { small: true }) : '<div class="vs-noart">🂠</div>'}
          <div class="vs-deck-name">${escHtml(deck?.name || '未選擇')}</div>${info}</div>`;
      }
      function checkStatus() {
        const myDeck = resolveDeck(myDeckSel.value);
        const aiDeck = startersData.starters.find((s) => s.id === aiDeckSel.value);
        body.querySelector('#pve-vs').innerHTML =
          vsHtml(myDeck, '你 You') + '<div class="vs-badge">VS</div>' + vsHtml(aiDeck, '對手 Opponent');
        const block = deckBlockMessage(myDeck) || deckBlockMessage(aiDeck)
          || formatMismatchMessage(myDeck, aiDeck);
        const waiting = block && block.startsWith('⏳');
        statusEl.className = 'deck-status ' + (block ? (waiting ? 'waiting' : 'bad') : 'ok');
        statusEl.textContent = block
          || `✅ 卡組合法，可以開始（我的：${formatLabel(myDeck)}／電腦：${formatLabel(aiDeck)}）`;
      }
      myDeckSel.onchange = checkStatus;
      aiDeckSel.onchange = checkStatus;
      checkStatus();
      // 批次35：預組篩選（重建我的/對手預組選項，保留目前選擇與自組卡組）
      // 與隨機選一副（在篩選結果內隨機）。
      const applyStarterFilter = () => {
        const filter = readStarterFilter(body);
        const list = applyStarterSearch(filterStarters(startersData.starters, filter),
          { query: filter.query, favorites: loadStarterFavorites(), favoritesOnly: filter.favoritesOnly });
        const countEl = body.querySelector('#starter-filter-count');
        if (countEl) countEl.textContent = `符合 ${list.length} 副`;
        const myVal = myDeckSel.value;
        const aiVal = aiDeckSel.value;
        const own = deckStore.all().map((d) => `<option value="own:${d.id}">${escHtml(d.name)}</option>`).join('');
        myDeckSel.innerHTML = (own ? `<optgroup label="我的卡組">${own}</optgroup>` : '')
          + starterOptions('starter:', list);
        aiDeckSel.innerHTML = starterOptions('', list);
        if ([...myDeckSel.options].some((o) => o.value === myVal)) myDeckSel.value = myVal;
        if ([...aiDeckSel.options].some((o) => o.value === aiVal)) aiDeckSel.value = aiVal;
        checkStatus();
      };
      body.querySelectorAll('.starter-filter select').forEach((sel) => {
        sel.addEventListener('change', applyStarterFilter);
      });
      body.querySelector('#starter-search')?.addEventListener('input', applyStarterFilter);
      body.querySelector('#starter-fav-only')?.addEventListener('change', applyStarterFilter);
      // 批次48：收藏目前選的預組（自組卡組不收藏，停用並說明）。
      const favBtn = body.querySelector('#pve-fav-toggle');
      const syncFavBtn = () => {
        const deck = resolveDeck(myDeckSel.value);
        const isStarter = deck && startersData.starters.some((x) => x.id === deck.id);
        const fav = isStarter && loadStarterFavorites().includes(deck.id);
        if (favBtn) {
          favBtn.disabled = !isStarter;
          favBtn.textContent = !isStarter ? '⭐ 自組卡組不需收藏' : fav ? '⭐ 已收藏（點按取消）' : '⭐ 收藏這副預組';
          favBtn.setAttribute('aria-pressed', String(!!fav));
        }
      };
      favBtn?.addEventListener('click', () => {
        const deck = resolveDeck(myDeckSel.value);
        if (deck) saveStarterFavorites(toggleStarterFavorite(loadStarterFavorites(), deck.id));
        syncFavBtn(); applyStarterFilter();
      });
      myDeckSel.addEventListener('change', syncFavBtn);
      syncFavBtn();
      applyStarterFilter();
      body.querySelector('#pve-random-my')?.addEventListener('click', () => {
        const f = readStarterFilter(body);
        const pool = applyStarterSearch(filterStarters(startersData.starters, f),
          { query: f.query, favorites: loadStarterFavorites(), favoritesOnly: f.favoritesOnly });
        const deck = pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
        if (deck) { myDeckSel.value = `starter:${deck.id}`; checkStatus(); }
      });
      body.querySelector('#pve-random-ai')?.addEventListener('click', () => {
        const f = readStarterFilter(body);
        const pool = applyStarterSearch(filterStarters(startersData.starters, f),
          { query: f.query, favorites: loadStarterFavorites(), favoritesOnly: f.favoritesOnly })
          .filter((x) => x.id !== aiDeckSel.value);
        const deck = pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
        if (deck) { aiDeckSel.value = deck.id; checkStatus(); }
      });
      // 配對推薦（批次19）：依段位＋近期勝率推薦 AI 難度與對手預組，
      // 一鍵套用；不強制，套用後仍可手動改。
      const renderRecommend = () => {
        const box = body.querySelector('#pve-recommend');
        if (!box) return;
        const myDeck = resolveDeck(myDeckSel.value);
        const rec = recommendOpponent({
          rating: loadRank().rating,
          starters: startersData.starters,
          records: loadMatchRecords(),
          excludeDeckId: myDeck?.id || null,
        });
        box.innerHTML = rec.deck
          ? `<strong>🎯 配對推薦</strong><span>${escHtml(rec.reason)}：對手「${escHtml(rec.deck.name)}」・${RECOMMEND_DIFFICULTY_LABELS[rec.difficulty]} AI</span>
             <button type="button" id="pve-recommend-apply">套用推薦</button>`
          : '<strong>🎯 配對推薦</strong><span>預組載入中，稍候再試。</span>';
        box.querySelector('#pve-recommend-apply')?.addEventListener('click', () => {
          if (rec.deck) aiDeckSel.value = rec.deck.id;
          aiDifficulty = rec.difficulty;
          storeAiDifficulty(aiDifficulty);
          body.querySelectorAll('.difficulty-btn').forEach((b) => {
            const active = b.dataset.difficulty === aiDifficulty;
            b.classList.toggle('active', active);
            b.setAttribute('aria-pressed', String(active));
          });
          body.querySelector('#pve-difficulty-desc').textContent =
            AI_DIFFICULTY_DESCRIPTIONS[aiDifficulty];
          checkStatus();
        });
      };
      renderRecommend();
      myDeckSel.addEventListener('change', renderRecommend);
      body.querySelector('#pve-start').onclick = (e) => guardStart(e.currentTarget, () => {
        const myDeck = resolveDeck(myDeckSel.value);
        const aiDeck = startersData.starters.find((s) => s.id === aiDeckSel.value);
        const block = deckBlockMessage(myDeck) || deckBlockMessage(aiDeck)
          || formatMismatchMessage(myDeck, aiDeck);
        if (block) return alert(block);
        storeLastPveDecks(myDeckSel.value, aiDeckSel.value); // 批次40 記住選擇
        startLocalMatch({ mode: 'pve', deckA: myDeck, deckB: aiDeck, aiIndex: 1, aiDifficulty, hints: body.querySelector('#pve-tutorial').checked });
      });
    }

    function renderHotseat() {
      body.innerHTML = `
        <p class="hint">雙人同機對戰（pass-and-play）：兩位真人共用這台裝置輪流操作，各選一副牌組（自組或標準/永恆預組）。回合交接、Flash/攔截/爆發/效果選擇等對手決策時，會先跳全屏交接畫面遮住手牌——把裝置交給對方、由他按確認後才顯示他的手牌。不計段位分，勝負記入戰績「本機雙人」。</p>
        <label>玩家1 名字 <input id="hs-name-a" type="text" maxlength="12" value="玩家1" /></label>
        <label>玩家1 卡組 <select id="hs-deck-a">${deckSelectOptions()}</select></label>
        <label>玩家2 名字 <input id="hs-name-b" type="text" maxlength="12" value="玩家2" /></label>
        <label>玩家2 卡組 <select id="hs-deck-b">${deckSelectOptions()}</select></label>
        <p class="hint-small" id="hs-guide" aria-live="polite"></p>
        <div id="hs-deck-status" class="deck-status"></div>
        <label class="chk"><input type="checkbox" id="hs-tutorial" checked /> 顯示行動提示</label>
        <button id="hs-start" class="begin-battle-btn">⚔️ 開始對戰 Begin Battle</button>
      `;
      const selA = body.querySelector('#hs-deck-a');
      const selB = body.querySelector('#hs-deck-b');
      const statusEl = body.querySelector('#hs-deck-status');
      function checkStatus() {
        const a = resolveDeck(selA.value);
        const b = resolveDeck(selB.value);
        const blockA = deckBlockMessage(a);
        const blockB = deckBlockMessage(b);
        const waiting = [blockA, blockB].some((m) => m && m.startsWith('⏳'));
        statusEl.className = 'deck-status ' + (!blockA && !blockB ? 'ok' : waiting ? 'waiting' : 'bad');
        statusEl.textContent = (blockA ? '玩家1 ' + blockA : `玩家1 ✅（${formatLabel(a)}）`)
          + ' ／ ' + (blockB ? '玩家2 ' + blockB : `玩家2 ✅（${formatLabel(b)}）`);
        // 批次61：雙人同機引導隨名字/是否同副牌組即時更新
        const hsGuide = body.querySelector('#hs-guide');
        if (hsGuide) hsGuide.textContent = passPlayGuide({
          names: [body.querySelector('#hs-name-a')?.value, body.querySelector('#hs-name-b')?.value],
          sameDeck: !!a && !!b && selA.value === selB.value,
        });
      }
      selA.onchange = checkStatus;
      selB.onchange = checkStatus;
      body.querySelector('#hs-name-a').oninput = checkStatus;
      body.querySelector('#hs-name-b').oninput = checkStatus;
      checkStatus();
      body.querySelector('#hs-start').onclick = (e) => guardStart(e.currentTarget, () => {
        const a = resolveDeck(selA.value);
        const b = resolveDeck(selB.value);
        const block = deckBlockMessage(a) || deckBlockMessage(b);
        if (block) return alert(block);
        startLocalMatch({
          mode: 'hotseat', deckA: a, deckB: b, aiIndex: null,
          hints: body.querySelector('#hs-tutorial').checked,
          playerNames: [body.querySelector('#hs-name-a').value, body.querySelector('#hs-name-b').value],
        });
      });
    }


    // 雙人合作 2v2 接力（批次14）：兩位玩家各一副牌組依序對 AI 兩副，
    // 共享團隊分數（勝+3、敗依對手剩餘生命拿安慰分），兩場結算團隊勝負。
    // 一人也可勾「單人操控兩副」。進行中 session 存 localStorage，重新整理可續打。
    function startCoopLeg(session) {
      const leg = currentLeg(session);
      if (!leg) return;
      const deckA = resolveDeck(leg.deckId);
      const deckB = startersData.starters.find((x) => x.id === leg.aiDeckId);
      const block = deckBlockMessage(deckA) || deckBlockMessage(deckB);
      if (block) return alert(block);
      saveCoopSession(session);
      startLocalMatch({
        mode: 'pve', recordMode: 'coop', deckA, deckB, aiIndex: 1,
        aiDifficulty: session.difficulty, tutorial: true,
        coop: { session, legIndex: leg.index },
      });
    }

    function renderCoop() {
      const saved = loadCoopSession();
      const history = loadCoopHistory();
      const savedHtml = saved && saved.status !== 'finished'
        ? `<div class="deck-status waiting">${escHtml(coopSummary(saved).text).replace(/\n/g, '<br>')}
             <div><button id="coop-resume" type="button">▶ 繼續下一場</button>
             <button id="coop-abandon" type="button">放棄這次合作</button></div></div>`
        : '';
      const historyHtml = history.length
        ? `<p class="hint-small">最近合作紀錄：${history.slice(0, 3).map((h) => `${h.outcome === 'win' ? '🏆團隊勝' : h.outcome === 'draw' ? '🤝平手' : '團隊敗'} ${h.teamScore}:${h.aiScore}`).join('｜')}</p>`
        : '';
      body.innerHTML = `
        <p class="hint">雙人合作 2v2 接力：玩家1、玩家2 各用一副牌組，依序對戰 AI 的兩副牌組，共享團隊分數——每場勝方 +3 分，敗方依勝方剩餘生命拿安慰分（剩 1 生命 +2、剩 2 +1），兩場打完比分數定團隊勝負。同螢幕輪流操作；一個人想操控兩副也可以。</p>
        ${savedHtml}
        <label>玩家1 名字 <input id="coop-name1" type="text" maxlength="12" value="玩家1" /></label>
        <label>玩家1 卡組 <select id="coop-deck1">${deckSelectOptions()}</select></label>
        <label>玩家2 名字 <input id="coop-name2" type="text" maxlength="12" value="玩家2" /></label>
        <label>玩家2 卡組 <select id="coop-deck2">${deckSelectOptions()}</select></label>
        <label>AI 第1副 <select id="coop-ai1">${starterOptions('')}</select></label>
        <label>AI 第2副 <select id="coop-ai2">${starterOptions('')}</select></label>
        <label>AI 難度 <select id="coop-difficulty">
          ${AI_DIFFICULTIES.map((d) => `<option value="${d}"${d === storedAiDifficulty() ? ' selected' : ''}>${AI_DIFFICULTY_LABELS[d]}</option>`).join('')}
        </select></label>
        <label class="chk"><input type="checkbox" id="coop-solo" /> 單人操控兩副（一個人打兩場）</label>
        <p class="hint-small" id="coop-guide" aria-live="polite"></p>
        <div id="coop-status" class="deck-status"></div>
        ${historyHtml}
        <button id="coop-start" class="begin-battle-btn">🤝 開始合作接力（第 1 場）</button>
      `;
      const sel = (id) => body.querySelector(id);
      function checkStatus() {
        // 批次61：合作引導依接力進度/比分/單人模式即時更新
        const coopGuideEl = sel('#coop-guide');
        if (coopGuideEl) {
          const doneLegs = saved ? saved.legs.filter((l) => l.status === 'done').length : 0;
          coopGuideEl.textContent = coopGuide({
            status: saved && saved.status === 'finished' ? 'finished' : doneLegs >= 1 ? 'leg2' : 'new',
            solo: sel('#coop-solo')?.checked,
            teamScore: saved?.teamScore ?? 0, aiScore: saved?.aiScore ?? 0,
            outcome: saved?.outcome ?? null,
          });
        }
        const decks = [resolveDeck(sel('#coop-deck1').value), resolveDeck(sel('#coop-deck2').value),
          startersData.starters.find((x) => x.id === sel('#coop-ai1').value),
          startersData.starters.find((x) => x.id === sel('#coop-ai2').value)];
        const block = decks.map((d) => deckBlockMessage(d)).find(Boolean);
        const el = sel('#coop-status');
        el.className = 'deck-status ' + (block ? 'bad' : 'ok');
        el.textContent = block || '✅ 四副牌組皆合法，可以開始合作接力';
        return block;
      }
      ['#coop-deck1', '#coop-deck2', '#coop-ai1', '#coop-ai2', '#coop-solo'].forEach((id) => { sel(id).onchange = checkStatus; });
      checkStatus();
      sel('#coop-start').onclick = (e) => guardStart(e.currentTarget, () => {
        if (checkStatus()) return alert(checkStatus());
        const solo = sel('#coop-solo').checked;
        const session = createCoopSession({
          players: [
            { name: sel('#coop-name1').value, deckId: sel('#coop-deck1').value, deckName: resolveDeck(sel('#coop-deck1').value)?.name },
            { name: sel('#coop-name2').value, deckId: sel('#coop-deck2').value, deckName: resolveDeck(sel('#coop-deck2').value)?.name },
          ],
          aiDecks: [
            { deckId: sel('#coop-ai1').value, deckName: startersData.starters.find((x) => x.id === sel('#coop-ai1').value)?.name },
            { deckId: sel('#coop-ai2').value, deckName: startersData.starters.find((x) => x.id === sel('#coop-ai2').value)?.name },
          ],
          difficulty: sel('#coop-difficulty').value,
          solo,
        });
        storeAiDifficulty(session.difficulty);
        startCoopLeg(session);
      });
      sel('#coop-resume')?.addEventListener('click', (e) => guardStart(e.currentTarget, () => startCoopLeg(saved)));
      sel('#coop-abandon')?.addEventListener('click', () => { saveCoopSession(null); renderCoop(); });
    }

    function renderOnline() {
      body.innerHTML = `
        <p class="hint">伺服器位址預設自動使用本站同源位址（部署版不用改）；自架測試時可改成你的
        WebSocket 位址（例如同機 <code>ws://localhost:8080</code>），改過的值會記住。</p>
        <label>伺服器位址 <input id="ws-url" type="text" value="${savedOrDefaultServerUrl()}" /></label>
        <label>暱稱（顯示於線上對戰與大廳，最多 24 字） <input id="online-nickname" type="text" maxlength="24" placeholder="未設定（顯示為玩家1/玩家2）" value="${escHtml(loadNickname().name)}" /></label>
        <label>我的卡組 <select id="online-my-deck">${deckSelectOptions()}</select></label>
        ${db.isComplete() ? '' : '<p class="hint-small eternal-wait-hint">⏳ 完整卡池背景載入中：永恆賽預組需等載入完成才能用於連線對戰（對手若用全卡池卡，畫面也要等載入完成才顯示得出來）。</p>'}
        <div class="online-actions">
          <button id="online-queue">🎲 隨機對戰（排位配對）</button>
          <span class="rank-chip" title="段位分隨同步碼備份；隨機配對勝 +${RANK_WIN_POINTS}、敗 -${RANK_LOSS_POINTS}，房號房與再戰不計分">${(() => { const r = loadRank(); const t = rankTierFor(r.rating); return `${t.icon} ${t.label} ${r.rating} 分（排位 ${r.wins} 勝 ${r.losses} 敗）`; })()}</span>
        </div>
        <p class="hint-small">隨機對戰是排位場：優先配同段位/接近段位分的對手，等越久配對範圍越寬（30 秒後不限）。勝 +${RANK_WIN_POINTS} 分、敗 -${RANK_LOSS_POINTS} 分（下限 0），中途離開或投降算敗場；房號房、再戰一場不計分。段位分會隨同步碼雲端備份（戰績分頁上傳/還原），換裝置輸入同步碼即可接續。</p>
        <div id="queue-waiting" class="queue-waiting" hidden role="status" aria-live="polite">
          <span class="queue-spinner" aria-hidden="true"></span>
          <span id="queue-waiting-text">配對等待中…</span>
          <button id="queue-cancel" type="button">取消配對</button>
          <button id="queue-to-ai" type="button" hidden>先去打 AI 練習</button>
        </div>
        ${pendingInviteCode ? `<div class="deck-status ok" id="invite-banner">🔗 朋友邀請你${pendingSpectateInvite ? '觀戰' : '加入'}房間 <strong>${escHtml(pendingInviteCode)}</strong>：${pendingSpectateInvite ? '按下方「觀戰此房號」即可觀戰（不用選牌組）。' : '選好上方牌組後按「加入邀請房間」即可開局。'}
          <button id="invite-join" type="button">${pendingSpectateInvite ? '👀 觀戰邀請房間' : '加入邀請房間'} ${escHtml(pendingInviteCode)}</button>
          <button id="invite-dismiss" type="button">略過邀請</button></div>` : ''}
        <div class="online-actions">
          <button id="online-create">建立房間</button>
          <label class="public-room-label"><input id="online-public" type="checkbox" /> 公開到大廳（別人可一鍵加入；不勾＝私人房號房）</label>
          <label class="public-room-label"><input id="online-spectator-see-hands" type="checkbox" /> 👀 觀戰可看手牌（不勾＝觀戰手牌隱藏；開了大廳會標籤明示）</label>
          <label>篇章環境 <select id="online-chapter"><option value="none">不限篇章</option><option value="classic">📜 經典（BS01–36）</option><option value="mid">📜 中期（BS01–48）</option><option value="modern">📜 近代（BS01–60）</option></select></label>
          <input id="online-room-password" type="password" placeholder="房間密碼（選填 4–16 字）" maxlength="16" style="width:11em" autocomplete="off" />
          <span>或</span>
          <input id="online-code" type="text" placeholder="輸入房號" maxlength="6" style="width:8em" value="${escHtml(pendingInviteCode || '')}" />
          <button id="online-join">加入房間</button>
          <button id="online-spectate" type="button">👀 觀戰此房號</button>
        </div>
<p class="hint-small">房間密碼：建立時填了密碼，別人加入或觀戰都要輸入同一組密碼（公開房會在大廳標 🔒，點加入/觀戰會跳出輸入框；用房號觀戰密碼房時，請先把密碼填在上方密碼欄）。建立房間後會出現「複製邀請連結」按鈕，把連結傳給朋友，點開就能帶入房號加入（對局中 ☰ 選單也能複製）。</p>
        <p class="hint-small friend-room-guide">${escHtml(friendRoomGuide({ hasInviteCode: !!pendingInviteCode }))}</p>
        <p class="hint-small lobby-live-guide" id="lobby-live-guide" role="status" aria-live="polite">${escHtml(lobbyLiveGuide())}</p>
        <p class="hint-small spectate-guide" id="spectate-guide" aria-live="polite">${escHtml(spectateGuide())}</p>
        <p class="hint-small">觀戰是唯讀的：雙方手牌隱藏、只能看場面與公開資訊，不能操作或傳聊天訊息，但可以送彈幕/觀戰表情給全房（可以看玩家聊天，玩家看得到觀戰人數）。不需要選牌組，輸入房號或在大廳點「觀戰」即可。</p>
        <div class="lobby-panel">
          <div class="lobby-title">🏠 大廳 <span id="lobby-summary" class="hint-small">連線到伺服器後顯示…</span></div>
          <div id="lobby-rooms" class="lobby-rooms"></div>
          <div class="lobby-chat">
            <div class="lobby-chat-title">💬 大廳聊天室（公開頻道）</div>
            <p class="hint-small lobby-chat-guide" id="lobby-chat-guide" role="status" aria-live="polite">${escHtml(lobbyChatGuide({ state: 'connecting', historyLimit: LOBBY_CHAT_HISTORY_LIMIT }))}</p>
            <p class="hint-small moderation-guide" id="moderation-guide" role="status" aria-live="polite">${escHtml(moderationGuide({}))}</p>
            <p class="hint-small chat-scroll-guide" id="lobby-chat-scroll-guide" role="status" aria-live="polite">${escHtml(chatScrollGuide({}))}</p>
            <div id="lobby-chat-log" class="lobby-chat-log" aria-live="polite"><p class="hint-small">連上伺服器後顯示最近 ${LOBBY_CHAT_HISTORY_LIMIT} 則訊息。</p></div>
            <button type="button" id="lobby-chat-jump" class="lobby-chat-jump" hidden>↓ 回到最新訊息</button>
            <div class="chat-send lobby-chat-send">
              <input id="lobby-chat-input" type="text" maxlength="${CHAT_MAX_LENGTH}" placeholder="在大廳說點什麼（最多 ${CHAT_MAX_LENGTH} 字，暱稱顯示於上方設定）" aria-label="大廳聊天訊息" />
              <button id="lobby-chat-send-btn" type="button">送出</button>
            </div>
            <p class="hint-small" id="lobby-chat-status">公開頻道：所有在大廳的人都看得到；防洗版限頻（10 秒最多 5 則），歷史保留最近 ${LOBBY_CHAT_HISTORY_LIMIT} 則並存伺服器檔案（免費平台重啟/重新部署可能清空）；每則訊息可檢舉（3 人檢舉自動隱藏）或靜音該暱稱（只影響你自己）。</p>
          </div>
          <p class="hint-small">配對與大廳只在同一台伺服器內有效；伺服器重啟後佇列與房間會清空。公開房進行中會列在下方可觀戰；私人房/配對房知道房號也能觀戰。</p>
        </div>
        <div id="online-status" class="deck-status"></div>
        ${localStorage.getItem('bs_online_session') ? '<button id="online-resume">回到上一場連線對局（斷線重連）</button>' : ''}
      `;
      const statusEl = body.querySelector('#online-status');
      const myDeckSel = body.querySelector('#online-my-deck');
      const nicknameInput = body.querySelector('#online-nickname');
      const currentNickname = () => {
        const result = saveNickname(nicknameInput.value);
        if (!result.ok) alert(result.error);
        nicknameInput.value = result.name;
        return result.name;
      };
      nicknameInput.addEventListener('change', () => {
        const name = currentNickname();
        try { lobbyNet?.lobbySubscribe(name); } catch { /* 大廳未連線時略過 */ }
      });

      body.querySelector('#online-resume')?.addEventListener('click', (e) => guardStart(e.currentTarget, async () => {
        try {
          const session = JSON.parse(localStorage.getItem('bs_online_session'));
          statusEl.textContent = '重連中...';
          await startOnlineMatch({ url: session.url, deck: null, join: null, statusEl, resume: session });
        } catch (e) {
          statusEl.textContent = '重連失敗：' + friendlyError(e);
          recordError(sessionStorage, String(e?.stack || e));
        }
      }));
      function showWaitingInvite() {
        statusEl.className = 'deck-status ok';
        statusEl.innerHTML = `房間已建立，房號：<strong>${escHtml(waitingRoomCode)}</strong>（等待對手加入…）
          <button id="copy-invite-btn" type="button">🔗 複製邀請連結</button>
          <span class="hint-small">把連結傳給朋友，點開選好牌組就能加入。</span>`;
        statusEl.querySelector('#copy-invite-btn').onclick = (e) => copyInviteLink(waitingRoomCode, e.currentTarget);
      }
      function checkOnlineStatus() {
        if (waitingRoomCode) return showWaitingInvite();
        const deck = resolveDeck(myDeckSel.value);
        const block = deckBlockMessage(deck);
        statusEl.className = 'deck-status ' + (block ? (block.startsWith('⏳') ? 'waiting' : 'bad') : 'ok');
        statusEl.textContent = block || `✅ 卡組合法（${formatLabel(deck)}），可以建立/加入房間`;
      }
      myDeckSel.onchange = checkOnlineStatus;
      checkOnlineStatus();
      // 大廳訂閱：獨立一條連線只收 lobby_info；開始對局/切換模式時關閉。
      let lobbyNet = null;
      const closeLobby = () => { try { lobbyNet?.ws?.close(); } catch { /* ignore */ } lobbyNet = null; };
      const lobbySummary = body.querySelector('#lobby-summary');
      const lobbyRoomsEl = body.querySelector('#lobby-rooms');
      // 大廳公開聊天（批次10）：訊息以 server 廣播為準（含自己），id 去重、
      // 上限 50 則；暱稱用上方 profile 暱稱，未設定顯示「匿名玩家」。
      let lobbyMessages = [];
      let lobbyMuted = loadMutedNicknames(); // 靜音暱稱（本機，批次11）
      const lobbyChatLogEl = body.querySelector('#lobby-chat-log');
      // 批次64 聊天捲動：黏底才自動捲，往上翻歷史累計未讀不硬拉。
      let lobbyChatStick = true;
      let lobbyChatUnread = 0;
      let lobbyChatUnreadTruncated = false; // 批次65：已讀界被歷史淘汰
      let lobbyChatLastReadId = null; // 批次65：以訊息 id 為界精確計未讀
      const lobbyChatJumpBtn = body.querySelector('#lobby-chat-jump');
      const syncChatScrollUi = () => {
        const guide = body.querySelector('#lobby-chat-scroll-guide');
        if (guide) guide.textContent = chatScrollGuide({ unread: lobbyChatUnread, atBottom: lobbyChatStick, messageCount: lobbyMessages.length });
        if (lobbyChatJumpBtn) {
          lobbyChatJumpBtn.hidden = lobbyChatStick || lobbyChatUnread <= 0;
          lobbyChatJumpBtn.textContent = chatUnreadLabel({ unread: lobbyChatUnread, truncated: lobbyChatUnreadTruncated });
        }
      };
      lobbyChatLogEl?.addEventListener('scroll', () => {
        lobbyChatStick = shouldStickChatScroll(lobbyChatLogEl);
        if (lobbyChatStick) {
          lobbyChatUnread = 0; lobbyChatUnreadTruncated = false;
          lobbyChatLastReadId = chatUnreadState({ messages: lobbyMessages, mutedNicknames: lobbyMuted, myName: loadNickname().name }).lastVisibleId ?? lobbyChatLastReadId;
        }
        syncChatScrollUi();
      }, { passive: true });
      if (lobbyChatJumpBtn) lobbyChatJumpBtn.onclick = () => {
        lobbyChatStick = true; lobbyChatUnread = 0; lobbyChatUnreadTruncated = false;
        lobbyChatLastReadId = chatUnreadState({ messages: lobbyMessages, mutedNicknames: lobbyMuted, myName: loadNickname().name }).lastVisibleId ?? lobbyChatLastReadId;
        lobbyChatLogEl.scrollTop = lobbyChatLogEl.scrollHeight;
        syncChatScrollUi();
      };
      const lobbyChatStatusEl = body.querySelector('#lobby-chat-status');
      const renderLobbyChat = () => {
        if (!lobbyChatLogEl) return;
        const chatGuideEl = body.querySelector('#lobby-chat-guide');
        if (chatGuideEl) chatGuideEl.textContent = lobbyChatGuide({ state: lobbyNet ? 'live' : 'connecting', messageCount: lobbyMessages.length, mutedCount: lobbyMuted.length, historyLimit: LOBBY_CHAT_HISTORY_LIMIT });
        const myName = loadNickname().name;
        const visible = lobbyMessages.filter((m) => !isLobbyMessageMuted(m, lobbyMuted, myName));
        const mutedBar = lobbyMuted.length
          ? `<div class="chat-row hint-small">🔇 已靜音：${lobbyMuted.map((n) => `${escHtml(n)} <button type="button" class="chat-mini-btn" data-unmute="${escHtml(n)}">解除</button>`).join('、')}</div>`
          : '';
        lobbyChatLogEl.innerHTML = mutedBar + (visible.length
          ? visible.map((m) => `<div class="chat-row"><span class="chat-who">${escHtml(m.nickname || '匿名玩家')}</span> <span class="hint-small">${new Date(m.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span> ${escHtml(m.text)}${m.id && (m.nickname || '') !== myName ? ` <button type="button" class="chat-mini-btn" data-report="${escHtml(m.id)}" title="檢舉這則訊息" aria-label="檢舉這則訊息">🚩 檢舉</button><button type="button" class="chat-mini-btn" data-mute="${escHtml(m.nickname || '匿名玩家')}" title="靜音此暱稱" aria-label="靜音此暱稱">🔇 靜音</button>` : ''}</div>`).join('')
          : '<p class="hint-small">還沒有訊息，來打聲招呼吧。</p>');
        lobbyChatLogEl.querySelectorAll('[data-report]').forEach((btn) => {
          btn.onclick = () => {
            if (!lobbyNet) return;
            if (!confirm('檢舉這則訊息？3 位玩家檢舉後會自動隱藏。')) return;
            try { lobbyNet.lobbyChatReport(btn.dataset.report); } catch { /* 連線中斷 */ }
          };
        });
        lobbyChatLogEl.querySelectorAll('[data-mute]').forEach((btn) => {
          btn.onclick = () => {
            lobbyMuted = saveMutedNicknames(toggleMutedNickname(lobbyMuted, btn.dataset.mute));
            const mg = body.querySelector('#moderation-guide');
            if (mg) mg.textContent = moderationGuide({ event: 'muted', nickname: btn.dataset.mute, mutedCount: lobbyMuted.length });
            renderLobbyChat();
          };
        });
        lobbyChatLogEl.querySelectorAll('[data-unmute]').forEach((btn) => {
          btn.onclick = () => {
            lobbyMuted = saveMutedNicknames(toggleMutedNickname(lobbyMuted, btn.dataset.unmute));
            const mg = body.querySelector('#moderation-guide');
            if (mg) mg.textContent = moderationGuide({ event: 'unmuted', nickname: btn.dataset.unmute, mutedCount: lobbyMuted.length });
            renderLobbyChat();
          };
        });
        // 批次65：未讀以最後已讀 id 精確計算（靜音/淘汰不誤算）；
        // 黏底（或歷史初載）捲到底並把已讀界推進到最新可見訊息。
        if (lobbyChatStick) {
          lobbyChatUnread = 0; lobbyChatUnreadTruncated = false;
          lobbyChatLastReadId = chatUnreadState({ messages: lobbyMessages, mutedNicknames: lobbyMuted, myName: myName }).lastVisibleId ?? lobbyChatLastReadId;
          lobbyChatLogEl.scrollTop = lobbyChatLogEl.scrollHeight;
        } else {
          const st = chatUnreadState({ messages: lobbyMessages, lastReadId: lobbyChatLastReadId, mutedNicknames: lobbyMuted, myName: myName });
          lobbyChatUnread = st.unread; lobbyChatUnreadTruncated = st.truncated;
        }
        syncChatScrollUi();
      };
      const sendLobbyChat = () => {
        const input = body.querySelector('#lobby-chat-input');
        const text = input.value.trim();
        if (!text) return;
        if (!lobbyNet) {
          lobbyChatStatusEl.textContent = '尚未連上伺服器，確認位址後再試。';
          return;
        }
        try {
          lobbyNet.lobbyChat(text, currentNickname());
          input.value = '';
        } catch {
          lobbyChatStatusEl.textContent = '送出失敗，連線可能已中斷。';
        }
      };
      body.querySelector('#lobby-chat-send-btn').onclick = sendLobbyChat;
      body.querySelector('#lobby-chat-input').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') sendLobbyChat();
      });
      async function connectLobby() {
        closeLobby();
        const lg0 = body.querySelector('#lobby-live-guide');
        if (lg0) lg0.textContent = lobbyLiveGuide({ state: 'connecting' });
        const url = body.querySelector('#ws-url').value;
        const net = new NetClient(url);
        lobbyNet = net;
        net.on('lobby_info', (info) => {
          if (!body.isConnected) return closeLobby();
          const q = info.queues || {};
          const lg = body.querySelector('#lobby-live-guide');
          if (lg) lg.textContent = lobbyLiveGuide({ state: 'live', online: info.online, activeGames: info.activeGames, spectators: info.spectators || 0, updatedAt: Date.now() });
          const sg = body.querySelector('#spectate-guide');
          if (sg) sg.textContent = spectateGuide({ spectatableCount: (info.spectatableRooms || []).length, publicCount: (info.publicRooms || []).length, hasPasswordRooms: [...(info.publicRooms || []), ...(info.spectatableRooms || [])].some((r) => r.hasPassword) });
          lobbySummary.textContent = `在線 ${info.online} 人｜配對等待：標準賽 ${q.standard || 0}、永恆賽 ${q.eternal || 0}、無制限 ${q.unlimited || 0}｜進行中對局 ${info.activeGames} 場｜觀戰中 ${info.spectators || 0} 人`;
          // 批次76：房間標籤＋狀態（等待/對戰中、賽制、密碼、等待
          // 分鐘、回合、觀戰數），標籤列獨立一行不擠房主資訊。
          const roomTagsHtml = (r) => `<span class="lobby-room-tags">${lobbyRoomTags(r).tags.map((t) => `<span class="lobby-tag lobby-tag--${t.kind}">${escHtml(t.label)}</span>`).join('')}</span>`;
          const waitingHtml = (info.publicRooms || []).map((r) => `<div class="lobby-room lobby-room--waiting"><span class="lobby-room-main">公開房 ${escHtml(r.code)}・房主：${escHtml(r.hostNickname || '（未設定暱稱）')}・牌組：${escHtml(r.deckName || '未命名')}${roomTagsHtml(r)}</span><span class="lobby-room-actions"><button type="button" data-join-public="${escHtml(r.code)}">加入</button><button type="button" data-spectate-public="${escHtml(r.code)}">👀 觀戰</button><button type="button" data-share-room="${escHtml(r.code)}">🔗 分享</button></span></div>`).join('');
          const spectatableHtml = (info.spectatableRooms || []).map((r) => `<div class="lobby-room lobby-room--playing"><span class="lobby-room-main">${escHtml(r.code)}・${escHtml(r.nicknames?.[0] || '玩家1')} vs ${escHtml(r.nicknames?.[1] || '玩家2')}${roomTagsHtml(r)}</span><span class="lobby-room-actions"><button type="button" data-spectate-public="${escHtml(r.code)}">👀 觀戰</button><button type="button" data-share-spectate="${escHtml(r.code)}">🔗 分享觀戰</button></span></div>`).join('');
          // 批次112 藍本大廳：房間依狀態分區標題＋計數（參考站構圖）。
          const lobbyPlan = lobbyBlueprintPlan112(info);
          const sectionHtml = (key, html) => {
            const sec = lobbyPlan.sections.find((x) => x.key === key);
            return sec?.show ? `<div class="lobby-section-title">${escHtml(sec.label)}</div>` + html : '';
          };
          lobbyRoomsEl.innerHTML = (sectionHtml('waiting', waitingHtml) + sectionHtml('playing', spectatableHtml))
            || '<p class="hint-small">目前沒有公開房間。你可以建立公開房，或按隨機對戰等配對。</p>';
          lobbyRoomsEl.querySelectorAll('[data-spectate-public]').forEach((btn) => {
            btn.onclick = async () => {
              // 觀戰密碼房須密碼（批次24）：等待中/進行中列表都帶
              // hasPassword，比照加入流程先 prompt（取消就不進、
              // 不關大廳連線），密碼經 startOnlineMatch 傳給 server。
              const room = [...(info.publicRooms || []), ...(info.spectatableRooms || [])]
                .find((r) => r.code === btn.dataset.spectatePublic);
              let password = '';
              if (room?.hasPassword) {
                password = window.prompt('此房間需要密碼，請輸入房間密碼（觀戰）：') || '';
                if (!password) return;
              }
              closeLobby();
              statusEl.textContent = '加入觀戰中...';
              try {
                await startOnlineMatch({
                  url: body.querySelector('#ws-url').value, deck: null, join: null,
                  statusEl, spectate: btn.dataset.spectatePublic, nickname: currentNickname(), password,
                });
              } catch (e) { statusEl.textContent = '觀戰失敗：' + e.message; }
            };
          });
          lobbyRoomsEl.querySelectorAll('[data-share-room]').forEach((btn) => {
            btn.onclick = () => copyInviteLink(btn.dataset.shareRoom, btn, false);
          });
          lobbyRoomsEl.querySelectorAll('[data-share-spectate]').forEach((btn) => {
            btn.onclick = () => copyInviteLink(btn.dataset.shareSpectate, btn, true);
          });
          lobbyRoomsEl.querySelectorAll('[data-join-public]').forEach((btn) => {
            btn.onclick = async () => {
              const deck = resolveDeck(myDeckSel.value);
              const block = deckBlockMessage(deck);
              if (block) return alert(block);
              const room = (info.publicRooms || []).find((r) => r.code === btn.dataset.joinPublic);
              let password = '';
              if (room?.hasPassword) {
                password = window.prompt('此房間需要密碼，請輸入房間密碼：') || '';
                if (!password) return;
              }
              closeLobby();
              statusEl.textContent = '連線中...';
              try {
                await startOnlineMatch({ url: body.querySelector('#ws-url').value, deck, join: btn.dataset.joinPublic, statusEl, nickname: currentNickname(), password });
              } catch (e) { statusEl.textContent = '連線失敗：' + e.message; }
            };
          });
        });
        net.on('lobby_chat_history', (m) => {
          if (!body.isConnected) return closeLobby();
          lobbyMessages = [];
          for (const msg of m.messages || []) lobbyMessages = appendLobbyMessage(lobbyMessages, msg);
          renderLobbyChat();
        });
        net.on('lobby_chat', (m) => {
          if (!body.isConnected) return closeLobby();
          lobbyMessages = appendLobbyMessage(lobbyMessages, m.message);
          renderLobbyChat();
        });
        net.on('lobby_chat_reported', (m) => {
          const mgText = moderationGuide({ event: m.hidden ? 'hidden' : 'reported', reportCount: m.reportCount });
          if (lobbyChatStatusEl) lobbyChatStatusEl.textContent = mgText;
          const mgEl = body.querySelector('#moderation-guide');
          if (mgEl) mgEl.textContent = mgText;
        });
        net.on('lobby_chat_removed', (m) => {
          lobbyMessages = lobbyMessages.filter((x) => x.id !== m.messageId);
          renderLobbyChat();
        });
        net.on('error', (m) => {
          if (lobbyChatStatusEl) lobbyChatStatusEl.textContent = `⚠️ ${m.message || '伺服器錯誤'}`;
        });
        try {
          await net.connect();
          net.lobbySubscribe(loadNickname().name);
        } catch {
          const cg = body.querySelector('#lobby-chat-guide');
          if (cg) cg.textContent = lobbyChatGuide({ state: 'disconnected', historyLimit: LOBBY_CHAT_HISTORY_LIMIT });
          lobbySummary.textContent = '（尚未連上伺服器，確認位址後按隨機對戰/建立房間；大廳資訊會在連上後更新）';
          const lg1 = body.querySelector('#lobby-live-guide');
          if (lg1) lg1.textContent = lobbyLiveGuide({ state: 'disconnected' });
        }
      }
      connectLobby();
      body.querySelector('#ws-url').addEventListener('change', connectLobby);

      body.querySelector('#online-queue').onclick = (e) => guardStart(e.currentTarget, async () => {
        const deck = resolveDeck(myDeckSel.value);
        const block = deckBlockMessage(deck);
        if (block) return alert(block);
        closeLobby();
        statusEl.textContent = '連線中...';
        try {
          await startOnlineMatch({
            url: body.querySelector('#ws-url').value, deck, join: null, statusEl, queue: true, nickname: currentNickname(),
            queueUi: {
              panel: body.querySelector('#queue-waiting'),
              text: body.querySelector('#queue-waiting-text'),
              cancelBtn: body.querySelector('#queue-cancel'),
              aiBtn: body.querySelector('#queue-to-ai'),
              queueBtn: body.querySelector('#online-queue'),
              onCancelled: () => renderOnline(),
              onToAi: () => { renderSetup(); document.getElementById('quick-pve-btn')?.click(); },
            },
          });
        } catch (e) {
          statusEl.textContent = '連線失敗：' + friendlyError(e);
          recordError(sessionStorage, String(e?.stack || e));
        }
      });
      body.querySelector('#online-create').onclick = (e) => guardStart(e.currentTarget, async () => {
        const deck = resolveDeck(myDeckSel.value);
        const block = deckBlockMessage(deck);
        if (block) return alert(block);
        statusEl.textContent = '連線中...';
        try {
          closeLobby();
          await startOnlineMatch({ url: body.querySelector('#ws-url').value, deck, join: null, statusEl, isPublic: body.querySelector('#online-public').checked, spectatorSeeHands: body.querySelector('#online-spectator-see-hands')?.checked === true, chapter: body.querySelector('#online-chapter')?.value || 'none', nickname: currentNickname(), password: body.querySelector('#online-room-password').value.trim() });
        } catch (e) {
          statusEl.textContent = '連線失敗：' + friendlyError(e);
          recordError(sessionStorage, String(e?.stack || e));
        }
      });
      body.querySelector('#online-spectate').onclick = (e) => guardStart(e.currentTarget, async () => {
        const code = body.querySelector('#online-code').value.trim().toUpperCase();
        if (!code) return alert('請輸入要觀戰的房號');
        statusEl.textContent = '加入觀戰中...';
        try {
          closeLobby();
          // 房號觀戰不知道該房有無密碼（不像大廳列表有 hasPassword
          // 可先 prompt）：比照房號加入，帶上方密碼欄的值；密碼房
          // 沒填/填錯 server 回「需要密碼才能觀戰/密碼錯誤，無法
          // 觀戰」，填好密碼欄再按一次即可。
          await startOnlineMatch({
            url: body.querySelector('#ws-url').value, deck: null, join: null,
            statusEl, spectate: code, nickname: currentNickname(),
            password: body.querySelector('#online-room-password').value.trim(),
          });
        } catch (e) {
          statusEl.textContent = '觀戰失敗：' + friendlyError(e);
          recordError(sessionStorage, String(e?.stack || e));
        }
      });
      async function joinRoomByCode(rawCode) {
        const deck = resolveDeck(myDeckSel.value);
        const block = deckBlockMessage(deck);
        if (block) return alert(block);
        const code = normalizeRoomCode(rawCode);
        if (!code) return alert('請輸入房號（4–6 碼英數字）');
        statusEl.textContent = '連線中...';
        try {
          closeLobby();
          await startOnlineMatch({ url: body.querySelector('#ws-url').value, deck, join: code, statusEl, nickname: currentNickname(), password: body.querySelector('#online-room-password').value.trim() });
          if (pendingInviteCode === code) { pendingInviteCode = null; clearInviteParam(); }
        } catch (e) {
          statusEl.textContent = '連線失敗：' + e.message;
        }
      }
      body.querySelector('#online-join').onclick = (e) => guardStart(e.currentTarget, () =>
        joinRoomByCode(body.querySelector('#online-code').value));
      body.querySelector('#invite-join')?.addEventListener('click', (e) => guardStart(e.currentTarget, async () => {
        // 批次94：觀戰分享連結走觀戰流程（不用選牌組）。
        if (pendingSpectateInvite) {
          const code = pendingInviteCode;
          closeLobby(); statusEl.textContent = '加入觀戰中...';
          try {
            await startOnlineMatch({ url: body.querySelector('#ws-url').value, deck: null,
              join: null, statusEl, spectate: code, nickname: currentNickname(),
              password: body.querySelector('#online-room-password').value.trim() });
            pendingInviteCode = null; pendingSpectateInvite = false; clearInviteParam();
          } catch (err) { statusEl.textContent = '觀戰失敗：' + err.message; }
          return;
        }
        joinRoomByCode(pendingInviteCode);
      }));
      body.querySelector('#invite-dismiss')?.addEventListener('click', () => {
        pendingInviteCode = null; pendingSpectateInvite = false;
        clearInviteParam();
        renderOnline();
      });
    }

    buttons.forEach((btn) => {
      btn.onclick = () => {
        inviteModeChosen = true;
        buttons.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const m = btn.dataset.mode;
        if (m === 'pve') renderPve();
        else if (m === 'hotseat') renderHotseat();
        else if (m === 'coop') renderCoop();
        else renderOnline();
      };
    });
    if (pendingInviteCode && !inviteModeChosen) {
      buttons.forEach((b) => b.classList.toggle('active', b.dataset.mode === 'online'));
      renderOnline();
    } else {
      renderPve();
    }
  }

  // ---------------- 本機對局（PvE / Hotseat 共用）----------------
  // 教學對局：標準賽真實卡預組（赤 vs 藍）＋步驟提示。
  // 選標準預組而非示範預組：規則單純、效果覆蓋率最高（96.1%），
  // 新手先學基本流程；進階機制展示留給示範預組。
  function startTutorialMatch() {
    const std = startersData.starters.filter((x) => x.group === 'standard');
    const deckA = std.find((x) => x.id === 'STD-RED') || std[0];
    const deckB = std.find((x) => x.id === 'STD-BLUE') || std[1] || std[0];
    // 教學對局預設簡單 AI：對象是第一次玩的人，先學流程不被打爆；
    // 想挑戰再到單機對電腦選普通/困難（教學不覆寫使用者記住的難度選擇）。
    startLocalMatch({ mode: 'pve', recordMode: 'tutorial', deckA, deckB, aiIndex: 1, aiDifficulty: 'easy', tutorial: true });
  }

  // 引導式實戰教學（批次22）：同教學對局路徑開局，再掛底部引導卡
  // 逐步點選（看手牌→召喚→放核心→推進→攻擊→攔截→Flash→結束回合）。
  // 不鎖死玩家：引導卡可跳步/隨時結束，對局照常；事件鉤子在
  // renderLocalBoard 的 action 成功處 notify，狀態推導在 refresh。
  function startGuidedTutorial() {
    if (guidedUi) { const ui = guidedUi; guidedUi = null; ui.close(); }
    startTutorialMatch();
    mountGuided();
  }
  function mountGuided() {
    guidedUi = mountGuidedTutorial({
      onAction: (action) => {
        // 放核心升 Lv：場上點選放核心的既有路徑只在 Core 步驟觸發，
        // 主要步驟點自己精靈是放大看卡，故引導卡按鈕直接執行搬核。
        if (action !== 'attach-core') return;
        const lm = match;
        if (!lm || lm.kind !== 'local') return;
        const g = lm.game;
        const target = g.players[0].field.find((c) => ['spirit', 'ultimate', 'brave'].includes(safeCard(db,c.cardId).type))
          || g.players[0].field[0];
        if (!target) return guidedUi?.showHint('場上還沒有精靈，先召喚一隻再放核心。');
        try {
          g.attachCore(0, target.uid);
        } catch (e) {
          return guidedUi?.showHint(`${e.message}（核心不足或不在主要步驟，可跳過這步）`);
        }
        guidedUi?.notify('attach-core');
        renderBoard();
      },
      onClose: () => { guidedUi = null; },
    });
  }

  // 進階教學第二章：固定情境實戰任務（Flash/爆發/煌臨/合體）。
  // Brave 卡不在精簡標準卡包，完整卡池未載入完成時先擋下提示等待，不缺卡開局。
  function startTutorialChapter2() {
    if (!pickChapter2Cards(db)) {
      return alert('⏳ 第二章需要完整卡池（Brave 合體卡不在精簡標準卡包裡），目前背景載入中，請稍候載入完成再開始；第一章教學對局可先玩。');
    }
    const deckA = startersData.starters.find((x) => x.id === 'STARTER-ADVANCED') || startersData.starters[0];
    const deckB = startersData.starters.find((x) => x.id === 'STARTER-B') || startersData.starters[1] || deckA;
    startLocalMatch({
      mode: 'pve', recordMode: 'tutorial', deckA, deckB, aiIndex: 1,
      aiDifficulty: 'easy', tutorial: true, chapter2: true,
    });
  }

  function startLocalMatch(opts) {
    try {
      startLocalMatchInner(opts);
    } catch (e) {
      console.error('[startLocalMatch]', e);
      recordError(sessionStorage, String(e?.stack || e));
      match = null;
      document.body.classList.remove('in-battle');
      alert(`開局失敗：${friendlyError(e)}。請換一副預組再試，或重新整理頁面。`);
      renderSetup();
    }
  }
  function startLocalMatchInner({ mode, recordMode = null, deckA, deckB, aiIndex, aiDifficulty = 'normal', tutorial = false, hints = null, seed = null, daily = null, chapter2 = false, tournament = null, coop = null, story = null, weekly = null, playerNames = null }) {
    if (!deckA || !deckB) throw new Error('牌組尚未載入完成');
    const game = new Game([deckA, deckB], db, {
      seed, // 每日挑戰固定種子洗牌；一般對局 null = 隨機
      humanPlayers: mode === 'pve' ? [0] : [0, 1],
      // 難度只給 AI 玩家；本機雙人雙方真人、不設定（效果選目標維持原行為）
      aiDifficulties: mode === 'pve' ? { [aiIndex]: aiDifficulty } : {},
      // 批次44 P0：行動提示（hints）與跳過開局流程解耦。舊版選預組
      // 開始時「顯示行動提示」checkbox 預設勾選→tutorial:true→連帶
      // 跳過猜拳與重抽，線上實測開局流程從未出現。只有教學/故事/每日/
      // 第二章/合作等固定情境才跳過，一般對局一律走完整開局。
      // 批次45：開局路徑單一來源（softLock.openingModeFor）。
      mulliganPhase: openingModeFor({ recordMode, story, daily, chapter2, coop }).fullOpening,
      firstPlayerChoice: openingModeFor({ recordMode, story, daily, chapter2, coop }).fullOpening,
    });
    game.start();
    preloadDeckArt([deckA, deckB], db); // 開局預載雙方牌組卡圖（背景、省流量跳過）
    // 第二章固定情境：覆寫手牌/場面/核心/步驟（牌庫保留預組，抽牌照常）。
    if (chapter2) applyChapter2Scenario(game, db);
    // 故事模式特殊條件：起始生命/儲備覆寫（回合上限在 renderLocalBoard 判定）。
    if (story) applyStoryScenario(game, storyStageById(story.stageId));
    // 限時活動特殊規則（批次19）：雙方同等套用。
    const weeklyPlan = weekly ? weeklyEventPlan(weekly.weekKey, startersData.starters) : null;
    if (weeklyPlan) applyWeeklyEventScenario(game, weeklyPlan.rule);
    const recordId = makeMatchRecordId(recordMode || mode);
    match = {
      kind: 'local', game, mode, aiIndex,
      aiDifficulty: mode === 'pve' ? aiDifficulty : null, tutorial: hints ?? tutorial,
      // 戰績紀錄：recordMode 區分教學對局與一般單機；recordId+recorded 防重複記錄
      recordMode: recordMode || mode,
      recordId,
      recorded: false,
      daily, // 每日挑戰資訊（null = 一般對局）；結束時記第一場結果/連勝
      dailyRecorded: null,
      tournament, // 錦標賽場次（null = 一般對局）；結束時推進對戰表
      coop, // 合作接力（null = 一般對局）；結束時結算團隊分數
      coopNextSession: null,
      story, // 故事模式關卡（null = 一般對局）；結束時記通關/稱號
      storyResult: null,
      weekly, // 限時活動（null = 一般對局）；結束時記本週戰績
      weeklyPlan,
      weeklyResult: null,
      chapter2, // 第二章任務清單與完成偵測（見 tutorialChapter2.js）
      missionList: chapter2 ? CHAPTER2_MISSIONS : TUTORIAL_MISSIONS,
      surrenderedBy: null,
      // AI 隨機決策與洗牌共用種子亂數流（每日挑戰整場可重現）
      aiRng: seed !== null && seed !== undefined ? game.rng : null,
      // 再來一場：原樣重開同一組設定（每日挑戰同種子＝同手牌重試，練習不計）
      rematchConfig: { mode, recordMode, deckA, deckB, aiIndex, aiDifficulty, tutorial, seed, daily, chapter2, tournament: null, story, weekly, playerNames },
      // 雙人同機（批次21）：玩家名字＋目前已確認拿到裝置的人
      // （null = 尚未確認，renderLocalBoard 先顯示交接遮罩）
      playerNames: mode === 'hotseat' ? sanitizePassPlayNames(playerNames) : null,
      passHolder: null,
      deckNames: [deckA?.name || null, deckB?.name || null],
      // 批次9 分析欄位：牌組 id/主色/來源（預組或自組）
      deckIds: [deckA?.id || null, deckB?.id || null],
      deckColors: [deckColorOf(deckA), deckColorOf(deckB)],
      deckKinds: [deckKindOf(deckA), deckKindOf(deckB)],
      // 重播記錄：與戰績同 id；只存盤面快照（手牌只記張數）＋完整 log，
      // 對局結束才存檔，中途離開不存（與戰績同一規則）。
      replay: createReplayRecorder({
        id: recordId,
        mode: recordMode || mode,
        myIndex: mode === 'pve' ? 0 : null,
        deckNames: [deckA?.name || null, deckB?.name || null],
        aiDifficulty: mode === 'pve' ? aiDifficulty : null,
      }),
    };
    rotateOverlayDismissed = false;
    startAiWatchdog();
    tryFullscreen();
    match.replay.captureFromEngine(game.getState(null), game.log); // 開局 frame
    selectionMode = null;
    fxReset(); // 開局第一份盤面只當基準，不播開局抽牌等音效/動畫
    // 批次45：固定情境跳過猜拳/換牌時明示，玩家不會以為流程壞掉。
    const opening = openingModeFor({ recordMode, story, daily, chapter2, coop });
    if (opening.notice) match.autoMsg = opening.notice;
    match.lastProgressAt = Date.now();
    match.progressSig = progressSignature(game);
    runAiUntilBlocked();
    const renderedOk = renderBoard();
    // 首局自動引導（批次25）：新手第一場一般 PvE 自動掛引導卡。
    // 批次48：畫面渲染失敗（錯誤邊界）時不掛引導浮層，避免同框混亂。
    if (renderedOk && !guidedUi && shouldAutoStartFirstGuided({
      mode, recordMode,
      special: !!(daily || story || weekly || tournament || coop || chapter2),
      matchRecordCount: loadMatchRecords().length,
      guidedProgress: loadGuidedProgress(),
    })) {
      markGuidedAutoStarted();
      mountGuided();
      renderBoard(); // 同步引導狀態推導＋高亮
    }
  }

  // Flash 窗口推進：AI 有優先權就自動打 Flash/放棄，AI 防守就決定攔截；
  // 輪到人類就停下等 UI 操作。
  // AI 難度參數：每日挑戰把種子亂數流傳給 AI，隨機決策也可重現。
  function aiDiffArg(lm) {
    return lm.aiRng ? { level: lm.aiDifficulty, rng: lm.aiRng } : lm.aiDifficulty;
  }

  function driveAiFlash() {
    const lm = match;
    if (!lm || lm.mode !== 'pve') return;
    // 批次94 P0：AI Flash/攔截不瞬結——先停一拍讓玩家看清
    // 攻擊與決策面板，再結算（慢/標準預設放慢；關閉才同步）。
    const pace = flashPace();
    const pa = lm.game.pendingAttack;
    const aiDeciding = pa && (pa.flashPriority === lm.aiIndex
      || (pa.flashPhase === 'block' && lm.game.activePlayerIndex !== lm.aiIndex));
    if (pace.aiBeatMs > 0 && aiDeciding && !lm.aiFlashPacing) {
      lm.aiFlashPacing = true;
      renderBoard();
      lm.aiFlashTimer = setTimeout(() => {
        lm.aiFlashPacing = false; lm.aiFlashTimer = null;
        if (match !== lm) return;
        aiRunFlashWindows(lm.game, [lm.aiIndex], aiDiffArg(lm));
        aiAutoResolveBurst(lm.game, lm.aiIndex, aiDiffArg(lm));
        renderBoard();
        if (lm.game.activePlayerIndex === lm.aiIndex && !lm.game.pendingAttack
          && !lm.game.pendingEffectChoice) runAiUntilBlocked();
        else if (lm.game.pendingAttack) driveAiFlash();
      }, pace.aiBeatMs);
      return;
    }
    if (lm.aiFlashPacing) return; // 已排程結算，不重入瞬結
    aiRunFlashWindows(lm.game, [lm.aiIndex], aiDiffArg(lm));
    aiAutoResolveBurst(lm.game, lm.aiIndex, aiDiffArg(lm));
  }

  // 批次29：效果選擇（選目標/搜尋選卡/可選確認/選效果）完成後，續跑被
  // 暫停的流程：AI Flash 窗口、或 AI 回合繼續。選擇尚未完成（還要再選）
  // 時 pendingEffectChoice 仍在，直接返回等玩家下一次選擇，不驅動 AI。
  function continueAfterEffectChoice() {
    const lm = match;
    if (!lm || lm.mode !== 'pve') return;
    const g = lm.game;
    if (g.pendingEffectChoice) return;
    if (g.pendingAttack) {
      driveAiFlash();
      if (g.activePlayerIndex === lm.aiIndex && !g.pendingAttack) runAiUntilBlocked();
    } else if (g.activePlayerIndex === lm.aiIndex && !g.pendingAttack) {
      runAiUntilBlocked();
    }
  }

  // 重播 frame：AI 一次跑完整回合若只在 render 時記錄，重播會整回合跳一格；
  // 所以 AI 每推進一個步驟就記一格（記錄器會跳過無變化 frame）。
  function captureLocalReplayFrame(lm) {
    lm.replay?.captureFromEngine(lm.game.getState(null), lm.game.log);
  }

  // 只要輪到 AI 而且沒有卡在「等人類選攔截」的狀態，就一直自動跑下去。
  // 批次41：AI 回合分步演出——舊版整回合同步跑完，玩家只看到結果，
  // 召喚/攻擊動畫全被跳過。改為每「拍」（一個步驟或一次攻擊宣告）
  // render 後停頓 aiBeatMs 再續跑；動畫關閉/reduced-motion 時同步跑完。
  // 演出中顯示「跳過」鈕（skipAiPacing 同步跑完剩餘）。
  function aiBeatMs() {
    if (prefersReducedMotion()) return 0;
    return ANIM_SPEEDS[loadAccessibility().animSpeed]?.aiBeatMs ?? 900;
  }
  // 批次94 P0：Flash 節奏（決策最少停留/結算摘要停留）。
  function flashPace() {
    if (prefersReducedMotion()) return flashPacePlan('off');
    return flashPacePlan(loadAccessibility().animSpeed);
  }
  let prevPendingAttack = false;
  let flashResultHoldEl = null;
  let flashResultHoldTimer = null;
  function showFlashResultHold(state) {
    const pace = flashPace();
    if (!pace.resultHoldMs) return;
    const plan = flashResultSummaryPlan(state?.recentLog || state?.logWindow || []);
    if (!plan) return;
    const sig = flashSummarySig(state?.turnNumber, `${(state?.recentLog || state?.logWindow || []).length}`, plan.parts);
    if (sig === showFlashResultHold.lastSig) return; // 批次96 同結算只播一次
    showFlashResultHold.lastSig = sig;
    flashResultHoldEl?.remove();
    if (flashResultHoldTimer) clearTimeout(flashResultHoldTimer);
    const el = document.createElement('div');
    el.className = plan.className;
    el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite'); // 批次98 無障礙：結算摘要播報
    el.innerHTML = `<span>${escHtml(plan.text)}</span><button type="button">繼續</button>`;
    el.querySelector('button').onclick = () => { el.remove(); flashResultHoldEl = null; };
    document.body.appendChild(el);
    flashResultHoldEl = el;
    flashResultHoldTimer = setTimeout(() => { el.remove(); flashResultHoldEl = null; }, pace.resultHoldMs);
  }
  function runAiUntilBlocked() {
    const lm = match;
    if (!lm || lm.aiPacing) return; // 演出進行中不重入
    const beatMs = aiBeatMs();
    if (!beatMs) { let g = 0; while (g++ < 50 && aiBeat(lm)) { /* 同步跑完 */ } return; }
    lm.aiPacing = true;
    const step = () => {
      if (match !== lm) { lm.aiPacing = false; return; } // 已離開/換局
      lm.aiLastBeatAt = Date.now();
      let more = false;
      // 批次44 P0：aiBeat/render 任一例外都不能讓演出永久卡死——
      // 例外時視為還要繼續（看門狗也會兜底），render 例外不擋排程。
      try { more = aiBeat(lm); } catch (e) { console.error('[aiBeat]', e); more = true; }
      try { renderBoard(); } catch (e) { console.error('[ai render]', e); }
      if (more && match === lm) {
        lm.aiTimer = setTimeout(step, beatMs);
      } else {
        lm.aiPacing = false; lm.aiTimer = null;
        try { renderBoard(); } catch (e) { console.error('[ai render]', e); }
      }
    };
    step();
  }
  // 批次44 P0 看門狗：每秒檢查 AI 是否該動卻沒在動（演出卡死/例外/
  // timer 遺失），是就重新驅動。等真人決策時 aiNeedsDrive 回 false。
  let aiWatchdogStarted = false;
  function startAiWatchdog() {
    if (aiWatchdogStarted || typeof setInterval === 'undefined') return;
    aiWatchdogStarted = true;
    setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return; // 批次98：背景不驅動 AI，回前景看門狗接手
      const lm = match;
      if (!lm || lm.kind !== 'local') return;
      const g = lm.game;
      if (!aiNeedsDrive({ mode: lm.mode, activePlayerIndex: g.activePlayerIndex,
        aiIndex: lm.aiIndex, winner: g.winner,
        pendingEffectChoice: g.pendingEffectChoice,
        pendingBurstHint: g.pendingBurstHint, pendingAttack: g.pendingAttack,
        pendingFirstPlayer: g.pendingFirstPlayer, pendingMulligan: g.pendingMulligan })) return;
      if (lm.aiPacing && lm.aiTimer) return; // 正常演出中
      if (lm.aiPacing && Date.now() - (lm.aiLastBeatAt || 0) < 3000) return;
      lm.aiPacing = false; lm.aiTimer = null; // 卡死重置後重新驅動
      runAiUntilBlocked();
    }, 1000);
    // 批次45：等待真人決策過久（45 秒無進展）顯示逃生提示列，
    // 玩家永遠知道現在在等什麼、怎麼離開，不會以為當機。
    setInterval(() => {
      const lm = match;
      if (!lm) return;
      // 批次46：線上對局也接卡住提示（批次45 只做本機）。線上等待
      // 門檻拉長到 90 秒，避免對手正常思考就跳提示。
      // 批次128：輪到玩家自己合法決策（選破壞目標/Flash/攔截等）
      // 時永遠不誤報「可能卡住了」，已顯示的也立即收掉。
      const g = lm.kind === 'local' ? lm.game : lm.net?.lastState;
      if (!g) return;
      const viewer = lm.kind === 'online' ? (lm.net?.playerIndex ?? 0)
        : (lm.mode === 'hotseat' ? controllingIndex(lm) : 0);
      const mineDecision = legitDecisionWait128(g, viewer,
        lm.kind === 'online' && !!lm.net?.spectator).mine;
      if (mineDecision && lm.stuckHint) {
        lm.stuckHint = false; lm.lastProgressAt = Date.now();
        renderBoard(); return;
      }
      if (lm.stuckHint) return;
      const waiting = pendingStates(g).length > 0 && g.winner === null;
      const thresholdMs = lm.kind === 'online' ? 90000 : 45000;
      const gate = stuckHintGate128({ waiting, mineDecision,
        winner: g.winner, thresholdMs,
        elapsedMs: Date.now() - (lm.lastProgressAt || Date.now()) });
      if (gate.show && isStuck({ now: Date.now(), lastProgressAt: lm.lastProgressAt, waiting, thresholdMs })) {
        lm.stuckHint = true;
        renderBoard();
      }
    }, 5000);
  }
  function skipAiPacing() {
    const lm = match;
    if (!lm?.aiPacing) return;
    if (lm.aiTimer) clearTimeout(lm.aiTimer);
    lm.aiTimer = null; lm.aiPacing = false;
    let g = 0; while (g++ < 50 && aiBeat(lm)) { /* 同步跑完 */ }
    renderBoard();
  }
  // 單拍：回傳 true 表示 AI 還能繼續（呼叫端決定停頓或同步續跑）
  function aiBeat(lm) {
    const g = lm.game;
    // 批次49：開局待決（猜拳/選先後攻/換牌）AI 演出不得推進步驟；
    // AI 的猜拳/換牌由開局按鈕 handler 驅動（driveAiOpening）。
    if (isOpeningPending(g)) return false;
    if (g.winner !== null) { captureLocalReplayFrame(lm); return false; }
    if (lm.mode !== 'pve' || g.activePlayerIndex !== lm.aiIndex) return false;
    if (g.pendingEffectChoice) return false; // 等待人類效果選擇
    if (g.pendingBurstHint && g.pendingBurstHint.ownerIdx === 0) return false;
    if (g.pendingAttack) {
      driveAiFlash();
      captureLocalReplayFrame(lm);
      return !g.pendingAttack; // 還在等人類 Flash/攔截就停
    }
    if (g.currentStep === 'core') {
      aiRunCoreStep(g, lm.aiIndex);
      g.nextStep();
    } else if (g.currentStep === 'main' || g.currentStep === 'main2') {
      // 批次42：主要步驟分拍——每拍只打一張（召喚/究極/魔法），
      // render 後停頓讓玩家逐張看；moreMain 時不推進步驟，下一拍續打。
      // 動畫關閉（beatMs=0 同步跑完）時不限制，一次打完。
      const beatKey = `${g.turnCounter}:${g.currentStep}`;
      if (!lm.aiMainBeat || lm.aiMainBeat.key !== beatKey) {
        lm.aiMainBeat = { key: beatKey, state: {} };
      }
      const actions = aiRunMainStep(g, lm.aiIndex, aiDiffArg(lm),
        aiBeatMs() ? { maxPlays: 1, beatState: lm.aiMainBeat.state } : null);
      captureLocalReplayFrame(lm);
      if (actions.moreMain && g.winner === null && !g.pendingEffectChoice) {
        return true; // 還沒打完，停頓後下一拍
      }
      lm.aiMainBeat = null;
      if (!g.pendingEffectChoice) g.nextStep();
    } else if (g.currentStep === 'attack') {
      const pick = aiPickAttacker(g, lm.aiIndex, aiDiffArg(lm));
      if (!pick) {
        g.nextStep();
      } else {
        g.declareAttack(lm.aiIndex, pick.instance.uid, pick.designatedUid || null);
        captureLocalReplayFrame(lm);
        return false; // 停下來讓玩家看攻擊宣告並決定攔截/Flash
      }
    } else {
      g.nextStep();
    }
    captureLocalReplayFrame(lm);
    return g.winner === null && g.activePlayerIndex === lm.aiIndex;
  }

  function controllingIndex(lm) {
    const g = lm.game;
    if (g.pendingFirstPlayer) {
      if (g.pendingFirstPlayer.phase === 'choose') return g.pendingFirstPlayer.chooser;
      return g.pendingFirstPlayer.choices[0] === undefined ? 0 : 1;
    }
    if (g.pendingMulligan) return g.mulliganPlayerIdx ?? g.pendingMulligan.order?.[g.pendingMulligan.index] ?? g.activePlayerIndex;
    if (g.pendingEffectChoice) return g.pendingEffectChoice.playerIdx;
    if (g.pendingAttack && ['preBlock', 'postBlock'].includes(g.pendingAttack.flashPhase)) {
      return g.pendingAttack.flashPriority;
    }
    if (g.pendingAttack) return g.opponentIndex(g.activePlayerIndex);
    return g.activePlayerIndex;
  }

  function renderBoard(opts = {}) {
    if (!match) return;
    // 批次58/69：核心展開列回合/行動方/步驟/攻擊階段切換自動收合，
    // 不保留到第二主要步驟蓋鄰卡（實測 v68）；線上用最近盤面 state。
    const turnKey = coreExpandKey(match.game || lastBoardState);
    if (turnKey !== coreExpandedTurnKey) { coreExpandedTurnKey = turnKey; coreExpandedUids.clear(); }
    if (shouldDeferRender({ pointerDownAt, force: !!opts.force })) { deferredRender = true; return false; }
    deferredRender = false;
    document.body.classList.add('in-battle');
    // 批次45 錯誤邊界：render 例外不白屏，顯示可恢復面板（重試/回選單）。
    const res = renderSafely(() => {
      if (match.kind === 'online') renderOnlineBoard();
      else renderLocalBoard();
    }, (e) => {
      console.error('[renderBoard]', e);
      recordError(sessionStorage, String(e?.stack || e));
      if (guidedUi) { const ui = guidedUi; guidedUi = null; try { ui.close(); } catch { /* 引導浮層不與錯誤畫面同框 */ } }
      root.innerHTML = `<div class="render-error-panel" role="alert">
        <h3>⚠️ 畫面顯示出問題</h3>
        <p>對局資料還在，先按「重新顯示」；不行就回對戰選單（本機對局會存續局，可從對戰頁接回）。</p>
        <p class="render-error-detail">錯誤：${escHtml(String(e?.message || e || '未知錯誤'))}</p>
        <button type="button" id="render-retry-btn">🔄 重新顯示</button>
        <button type="button" id="render-quit-btn">← 回對戰選單</button>
      </div>`;
      root.querySelector('#render-retry-btn')?.addEventListener('click', () => renderBoard());
      root.querySelector('#render-quit-btn')?.addEventListener('click', () => {
        if (match?.kind === 'local') saveLocalResume(match); // 先存續局再清狀態，恢復路徑成立
        match = null; document.body.classList.remove('in-battle'); renderSetup();
      });
    });
    // 批次60：render 換節點後把拖曳跟手位移套回同 idx 新節點，
    // 按住拖超過 render 延後上限（900ms）卡片不再跳回原位。
    if (res.ok && handDragSession?.dragging) {
      const handIds = [...root.querySelectorAll('.bf-fan .hand-card[data-card-id]')]
        .map((el) => el.dataset.cardId);
      const restore = dragRestoreState(handDragSession, handIds);
      if (restore) {
        const el = root.querySelector(`.bf-fan .hand-card[data-idx="${restore.idx}"]`);
        if (el) { el.classList.add(restore.className); el.style.transform = restore.transform; }
      }
    }
    if (res.ok && match?.kind === 'local') {
      const sig = progressSignature(match.game);
      if (sig !== match.progressSig) {
        match.progressSig = sig;
        match.lastProgressAt = Date.now();
        match.stuckHint = false;
      }
    }
    if (res.ok) {
      drawCombatLink(); spawnPayFlight(); spawnEffectPayFlight(); spawnKourinFlight(); spawnCardFlights();
      // 批次94 P0：攻擊/Flash 結算完成（pendingAttack 消失）顯示
      // 摘要停留，玩家看清發生什麼，可點繼續立即關閉。
      const curState = match.kind === 'online' ? match.net?.lastState : match.game?.getState?.(0);
      // 批次95 動態 BGM：依生命/回合/符號斬殺線升溫（同級不換曲）。
      try {
        const viewer = match.kind === 'online' ? (match.net?.playerIndex ?? 0) : 0;
        const me = curState?.players?.[viewer]; const opp = curState?.players?.[1 - viewer];
        if (me && opp) {
          const sym = (pl) => (pl.field || []).filter((c) => !c.standby)
            .reduce((n, c) => n + (safeCard(db, c.cardId).symbolCount ?? 1), 0);
          setBgmIntensity(dynamicBgmPlan({
            myLife: me.life, oppLife: opp.life, turnCount: curState.turnCount ?? curState.turnNumber ?? 1,
            mySymbols: sym(me), oppSymbols: sym(opp), winner: curState.winner,
          }).id);
        }
      } catch { /* BGM 失敗不擋對局 */ }
      // 批次128：結算清理——winner 已定就清掉攻擊/目標連線、對手
      // 效果角落、Flash 結算停留與 combat 框，不殘留在結算畫面。
      const cleanup128 = gameOverCleanupPlan128({ winner: curState?.winner });
      if (cleanup128.over) {
        for (const sel of cleanup128.selectors) {
          document.querySelectorAll(sel).forEach((el) => el.remove());
        }
        if (cleanup128.clearCombatClasses) {
          root.querySelectorAll('.field-card--combat-attacker,.field-card--combat-blocker')
            .forEach((el) => { el.classList.remove('field-card--combat-attacker', 'field-card--combat-blocker'); el.removeAttribute('data-combat-role'); });
        }
        if (cleanup128.clearStuckHint && match) match.stuckHint = false;
        battleToastEl?.remove(); battleToastEl = null;
      }
      const hasPending = !!curState?.pendingAttack;
      if (prevPendingAttack && !hasPending && curState?.winner === null) showFlashResultHold(curState);
      prevPendingAttack = hasPending;
      // 批次119：PixiJS 唯讀場地同步（失敗自動退 DOM，不擋對局）
      if (curState) {
        const viewer = match.kind === 'online' ? (match.net?.playerIndex ?? 0) : (match.passHolder ?? 0);
        syncPixiField(root, curState, viewer, (id) => safeCard(db, id));
      }
    }
    return res.ok;
  }

  // 對局結束時寫入本機戰績（只寫一次：recorded 旗標 + 紀錄 id 去重雙重防護），
  // 同時把重播存檔（同 id 關聯；容量淘汰只刪舊重播、不影響戰績）。
  // 中途按「離開對局」不會走到這裡（winner 仍為 null），未結束不記錄也不存重播。
  function recordLocalIfEnded(lm) {
    if (lm.recorded || lm.game.winner === null) return;
    lm.recorded = true;
    // 批次43 結算畫面：記錄前後戰績變化（總勝敗＋本副牌組勝敗）。
    const statsOf = () => {
      const recs = loadMatchRecords().filter((r) => r.myIndex === 0 || r.result);
      const mine = recs.filter((r) => r.deckIds?.[0] === lm.deckIds?.[0]);
      const tally = (list) => ({
        w: list.filter((r) => r.result === 'win').length,
        l: list.filter((r) => r.result === 'loss').length,
        d: list.filter((r) => r.result === 'draw').length,
      });
      return { total: tally(recs), deck: tally(mine) };
    };
    const beforeStats = lm.mode === 'pve' ? statsOf() : null;
    const endReason = lm.surrenderedBy !== null && lm.surrenderedBy !== undefined ? 'surrender' : 'game-end';
    addMatchRecord({
      id: lm.recordId,
      mode: lm.recordMode,
      winnerIndex: lm.game.winner,
      myIndex: lm.mode === 'pve' ? 0 : null,
      deckNames: lm.deckNames,
      deckIds: lm.deckIds,
      deckColors: lm.deckColors,
      deckKinds: lm.deckKinds,
      firstPlayerIndex: lm.game.firstPlayerIndex ?? 0, // 批次38 猜拳決定
      turns: lm.game.turnNumber,
      aiDifficulty: lm.aiDifficulty,
      endReason,
    });
    // 每日挑戰：每天只記第一場完成結果，連勝在戰績頁/對戰頁入口顯示。
    if (lm.daily) {
      const { recorded } = recordDailyResult({
        dateKey: lm.daily.dateKey,
        result: lm.game.winner === 0 ? 'win' : 'loss',
        myDeckId: lm.daily.myDeckId, myDeckName: lm.daily.myDeckName,
        aiDeckId: lm.daily.aiDeckId, aiDeckName: lm.daily.aiDeckName,
        difficulty: lm.daily.difficulty,
        turns: lm.game.turnNumber,
      });
      lm.dailyRecorded = recorded;
    }
    if (lm.tournament) {
      const t = loadTournament();
      if (t && t.id === lm.tournament.id) {
        const oppId = t.matches.find((m) => m.round === lm.tournament.round && m.index === lm.tournament.index);
        const winnerId = lm.game.winner === 0 ? 'you' : (oppId?.aId === 'you' ? oppId?.bId : oppId?.aId);
        advanceTournament(recordMatchResult(t, lm.tournament.round, lm.tournament.index, winnerId));
      }
    }
    if (lm.coop) {
      const next = recordLegResult(lm.coop.session, {
        winner: lm.game.winner === 0 ? 'human' : 'ai',
        humanLifeLeft: lm.game.players[0]?.life,
        aiLifeLeft: lm.game.players[1]?.life,
        turns: lm.game.turnNumber,
      });
      lm.coopNextSession = next;
      if (next.status === 'finished') {
        saveCoopHistory(next);
        saveCoopSession(null);
        if (next.outcome === 'win') playSound('tournamentWin');
      } else {
        saveCoopSession(next);
      }
    }
    if (lm.story) {
      const won = lm.game.winner === 0;
      if (storySideStageIndex(lm.story.stageId) >= 0) {
        // 外傳（批次23）：贏＋達成特殊勝利條件才記通關。
        const goal = evaluateStorySideGoal(lm.story.stageId, lm.game);
        lm.storyResult = {
          won, side: true, goalMet: goal.met, goalReason: goal.reason,
          ...recordStorySideResult(lm.story.stageId, {
            won, goalMet: goal.met,
            turns: lm.game.turnNumber, deckName: lm.deckNames[0],
          }),
        };
      } else {
        lm.storyResult = {
          won,
          ...recordStoryResult(lm.story.stageId, {
            won, turns: lm.game.turnNumber, deckName: lm.deckNames[0],
          }),
        };
      }
    }
    if (lm.weekly) {
      lm.weeklyResult = recordWeeklyEventResult({
        weekKey: lm.weekly.weekKey, ruleId: lm.weekly.ruleId,
        won: lm.game.winner === 0,
      });
    }
    saveReplay(lm.replay?.finalize({ winner: lm.game.winner, endReason }));
    if (beforeStats) {
      const after = statsOf();
      const fmt = (t) => `${t.w}勝${t.l}敗${t.d ? `${t.d}和` : ''}`;
      lm.resultSummary = `📊 戰績 ${fmt(beforeStats.total)} → ${fmt(after.total)}`
        + `・本副牌組 ${fmt(beforeStats.deck)} → ${fmt(after.deck)}`
        + `・共 ${lm.game.turnNumber} 回合`;
    }
  }

  // 自動步驟：開始/補核心/抽牌/回復自動推進到出牌階段，並留下白話說明。
  function autoAdvanceLocal(lm) {
    const g = lm.game;
    const msgs = [];
    let guard = 0;
    while (guard++ < 8 && shouldAutoAdvance({
      step: g.currentStep,
      isMyTurn: lm.mode === 'hotseat' || g.activePlayerIndex === 0,
      pendingAttack: g.pendingAttack,
      pendingEffectChoice: g.pendingEffectChoice,
      pendingBurstMine: g.pendingBurstHint && (lm.mode === 'hotseat' || g.pendingBurstHint.ownerIdx === 0),
      pendingBurst: g.pendingBurstHint,
      pendingFirstPlayer: g.pendingFirstPlayer,
      pendingMulligan: g.pendingMulligan,
      winner: g.winner,
      autoEnabled: autoStepsOn(),
    })) {
      if (AUTO_STEP_MESSAGES[g.currentStep]) msgs.push(AUTO_STEP_MESSAGES[g.currentStep]);
      g.nextStep();
      if (lm.mode === 'pve' && g.activePlayerIndex === lm.aiIndex) { runAiUntilBlocked(); }
    }
    if (msgs.length) lm.autoMsg = '⏩ ' + [...new Set(msgs)].join('、');
  }

  // 雙人同機交接遮罩（批次21）：決策權換人時全屏遮住——不渲染盤面，
  // 手牌資訊完全不在 DOM 裡；拿到裝置的人按確認才顯示他的盤面。
  function renderHandoff(lm, hs) {
    selectedHand = null;
    selectionMode = null;
    logOpen = false;
    menuOpen = false;
    const name = lm.playerNames?.[hs.owner] || `玩家${hs.owner + 1}`;
    const reason = HANDOFF_REASON_LABELS[hs.reason] || HANDOFF_REASON_LABELS.turn;
    root.innerHTML = `
      <div class="passplay-handoff" role="dialog" aria-modal="true" aria-label="交接畫面">
        <div class="passplay-handoff-card">
          <div class="passplay-handoff-icon" aria-hidden="true">🙈</div>
          <h3>請交給 ${escHtml(name)}</h3>
          <p class="passplay-handoff-reason">${escHtml(reason)}</p>
          <p class="hint-small">手牌已遮住。把裝置交給 ${escHtml(name)} 後，由他本人按下確認才會顯示手牌與盤面。</p>
          <button id="passplay-confirm" type="button" class="begin-battle-btn">我是 ${escHtml(name)}，開始操作</button>
          <button id="passplay-quit" type="button" class="passplay-quit-btn">離開對局（不記錄）</button>
        </div>
      </div>`;
    root.querySelector('#passplay-confirm').onclick = () => {
      lm.passHolder = hs.owner;
      renderBoard();
    };
    root.querySelector('#passplay-quit').onclick = () => renderSetup();
    root.querySelector('#passplay-confirm').focus();
  }

  function renderLocalBoard() {
    const lm = match;
    const g = lm.game;
    // 故事模式回合上限：AI 回合或自動步驟把回合數推過上限時，
    // 在擷取重播/記錄戰績前判定落敗（引擎本身沒有回合上限）。
    if (lm.story) checkStoryTurnLimit(g, storyStageById(lm.story.stageId));
    if (lm.weeklyPlan) checkWeeklyEventTurnLimit(g, lm.weeklyPlan.rule);
    autoAdvanceLocal(lm);
    if (lm.story) checkStoryTurnLimit(g, storyStageById(lm.story.stageId));
    if (lm.weeklyPlan) checkWeeklyEventTurnLimit(g, lm.weeklyPlan.rule);
    // 批次41：自動步驟訊息只在自己回合顯示，避免 AI 回合還掛著
    // 「你的精靈回復」這類自己視角的橫幅。
    if (lm.mode === 'pve' && g.activePlayerIndex !== 0) lm.autoMsg = null;
    saveLocalResume(lm);
    // 雙人同機（批次21）：決策權（回合/Flash/攔截/爆發/效果選擇）
    // 不在目前持有裝置的人手上 → 先全屏交接遮罩，不渲染盤面。
    if (lm.mode === 'hotseat') {
      const hs = handoffState(g, lm.passHolder);
      if (hs.needsHandoff) {
        renderHandoff(lm, hs);
        return;
      }
    }
    const viewer = lm.mode === 'pve' ? 0 : (decisionOwner(g) ?? controllingIndex(lm));
    const state = g.getState(lm.mode === 'pve' ? 0 : null);
    // 先記重播 frame（含結束盤面）再寫戰績/存重播，順序不能顛倒。
    lm.replay?.captureFromEngine(state, g.log);
    recordLocalIfEnded(lm);

    const viewFlags = boardViewFlags({
      viewer, activePlayerIndex: g.activePlayerIndex, step: g.currentStep,
      pendingAttack: g.pendingAttack, pendingEffectChoice: g.pendingEffectChoice,
      pendingBurstHint: g.pendingBurstHint,
      winner: g.winner, isBlockViewer: controllingIndex(lm) === viewer,
    });

    maybeDecisionCue(state, viewer, false, viewFlags); // 批次99 決策提示音
    // 批次51：Flash 自動略過（玩家開啟且手上沒得打才自動放棄）。
    if (shouldAutoPassFlash({
      enabled: flashPromptMode().autoPassEnabled, isFlashPriority: viewFlags.isFlashPriority,
      hasPlayableFlash: flashPromptMode().autoPassEvenPlayable ? false : hasPlayableFlash(state.players[viewer]),
      winner: g.winner, pendingEffectChoice: !!g.pendingEffectChoice,
    }) || shouldSkipRestFlash({ skipKey: flashSkipRestKey, turnNumber: g.turnNumber, attackerUid: g.pendingAttack?.attackerUid, isFlashPriority: viewFlags.isFlashPriority, winner: g.winner, pendingEffectChoice: !!g.pendingEffectChoice })) {
      const sig = `local:${g.turnNumber}:${g.pendingAttack?.attackerUid}:${g.pendingAttack?.flashPhase}:${viewer}`;
      if (sig !== flashAutoSig) {
        flashAutoSig = sig;
        setTimeout(() => {
          if (match !== lm || g.pendingAttack?.flashPriority !== viewer) return;
          try { g.passFlash(viewer); } catch { return; }
          coreFeedback = '⚡ Flash 自動略過（手上沒有可用的 Flash）';
          driveAiFlash();
          if (lm.mode === 'pve' && g.activePlayerIndex === lm.aiIndex && !g.pendingAttack) runAiUntilBlocked();
          renderBoard();
        }, flashPace().decisionMinMs);
      }
    }
    const hint = (lm.tutorial && hintsOn()) ? stepHint({
      winner: g.winner,
      step: g.currentStep,
      isMyTurn: viewer === g.activePlayerIndex,
      turnNumber: state.turnNumber,
      flashPhase: g.pendingAttack?.flashPhase || null,
      isFlashPriority: viewFlags.isFlashPriority,
      isBlockDecision: viewFlags.isBlockDecision,
      pendingEffectChoiceMine: !!g.pendingEffectChoice && g.pendingEffectChoice.playerIdx === viewer,
      pendingBurstMine: !!state.pendingBurstHint && state.pendingBurstHint.ownerIdx === viewer,
      reserve: state.players[viewer].reserve,
      myFieldCount: state.players[viewer].field.length,
      oppFieldCount: state.players[viewer === 0 ? 1 : 0].field.length,
      hasAffordableHand: state.players[viewer].hand.some((id) => id && playCostTotal(safeCard(db,id), state.players[viewer]) <= state.players[viewer].reserve),
      hasAttacker: state.players[viewer].field.some((c) => ['spirit', 'ultimate', 'brave'].includes(safeCard(db,c.cardId).type) && !c.exhausted),
    }) : null;
    // 音效/動畫：本機直接讀引擎 log，用游標去重（只消費新增筆數）。
    if (fxLogCursor === null) fxLogCursor = g.log.length;
    const newEntries = g.log.slice(fxLogCursor);
    fxLogCursor = g.log.length;
    const fx = computeFx(state, viewer, newEntries, lm.mode === 'pve' ? 0 : null);
    const ghosts = captureGhosts(fx.diff.goneFieldUids);
    // 教學任務：只在教學對局出現，依實際狀態依序講解，可上一個/自動/跳過。
    // 第一章用 trigger 觸發；第二章固定情境、任務常駐顯示，goal 達成自動進下一個
    // 並記錄完成進度（跳過不算完成）。
    let mission = null;
    if (lm.recordMode === 'tutorial' && !lm.missionsSkipped) {
      lm.missionSeen = lm.missionSeen || [];
      const missionList = lm.missionList || TUTORIAL_MISSIONS;
      if (lm.chapter2 && !lm.missionReview) {
        for (const m of missionList) {
          if (lm.missionSeen.includes(m.id)) continue;
          if (!m.goal(g)) break;
          lm.missionSeen.push(m.id);
          markChapter2MissionDone(m.id);
        }
      }
      const mctx = {
        step: g.currentStep, isMyTurn: viewer === g.activePlayerIndex,
        myFieldCount: state.players[viewer].field.length,
        playableHandCount: state.players[viewer].hand.filter((id) => id && playCostTotal(safeCard(db,id), state.players[viewer]) <= state.players[viewer].reserve).length,
        attackerCount: state.players[viewer].field.filter((c) => ['spirit', 'ultimate', 'brave'].includes(safeCard(db,c.cardId).type) && !c.exhausted).length,
        isBlockDecision: viewFlags.isBlockDecision, isFlashPriority: viewFlags.isFlashPriority,
        myLife: state.players[viewer].life, oppLife: state.players[viewer === 0 ? 1 : 0].life,
      };
      const current = lm.missionReview
        ? missionList.find((m) => m.id === lm.missionReview)
        : lm.chapter2
          ? (missionList.find((m) => !lm.missionSeen.includes(m.id))
            || (lm.chapter2DoneShown ? null : {
              id: 'ch2-done', title: '🎉 第二章完成！',
              text: 'Flash、爆發、煌臨、合體四個實戰任務都完成了。之後在一般對局遇到這些機制，記得：Flash 留核心、爆發先埋伏、煌臨不算召喚、合體增加符號。這場可以繼續打完，或離開對局回選單。',
            }))
          : nextMission(mctx, lm.missionSeen);
      if (current) {
        lm.currentMissionId = current.id;
        mission = { ...current, index: Math.min(missionList.indexOf(current), missionList.length - 1),
          total: missionList.length, auto: !!lm.missionAuto,
          chapter2: !!lm.chapter2, done: current.id === 'ch2-done',
          canBack: lm.missionSeen.length > 0 };
        if (lm.missionAuto && !lm.missionReview) {
          clearTimeout(lm.missionTimer);
          lm.missionTimer = setTimeout(() => {
            if (match !== lm) return;
            lm.missionSeen.push(current.id);
            renderBoard();
          }, 6000);
        }
      }
    }
    // 每日挑戰結束訊息：今日是否計入、目前連勝。
    let gameOverExtra = null;
    if (lm.daily && g.winner !== null) {
      const sum = dailySummary(loadDailyRecords(), lm.daily.dateKey);
      gameOverExtra = lm.dailyRecorded
        ? `📅 每日挑戰今日${g.winner === 0 ? '勝利' : '敗北'}已記錄${sum.streak > 0 ? `・🔥 連勝 ${sum.streak} 天` : ''}`
        : '📅 每日挑戰練習場（今日結果已記錄，這場不計連勝）';
    }
    if (lm.tournament && g.winner !== null) {
      const t = loadTournament();
      const sum = t ? tournamentSummary(t) : null;
      gameOverExtra = t?.championId === 'you' ? '🏆 錦標賽冠軍！已記錄'
        : sum?.eliminated ? `🏟️ 錦標賽止步${ROUND_NAMES[lm.tournament.round]}，回對戰頁可模擬到冠軍`
        : `🏟️ 錦標賽晉級！回對戰頁打${sum?.roundName || '下一輪'}`;
    }
    if (lm.coop && g.winner !== null && lm.coopNextSession) {
      const sum = coopSummary(lm.coopNextSession);
      gameOverExtra = sum.status === 'finished'
        ? `${sum.outcome === 'win' ? '🏆' : sum.outcome === 'draw' ? '🤝' : '💪'} 合作接力結束：${sum.outcomeLabel} ${sum.teamScore} : ${sum.aiScore}（回對戰頁看紀錄）`
        : `🤝 第 ${lm.coop.legIndex + 1} 場結束，團隊 ${sum.teamScore} : ${sum.aiScore} AI——按「再來一場」換下一位玩家打第 2 場`;
    }
    if (lm.story && g.winner !== null && lm.storyResult) {
      const stage = storyStageById(lm.story.stageId);
      const idx = storyStageIndex(lm.story.stageId);
      if (lm.storyResult.side) {
        const sideIdx = storySideStageIndex(stage.id);
        gameOverExtra = lm.storyResult.recorded
          ? `⭐ 外傳第 ${sideIdx + 1} 關通關（${lm.storyResult.sideClearedCount}/${STORY_SIDE_STAGES.length}）${lm.storyResult.firstClear ? '' : '（重打）'}${stage?.outro || ''}`
          : lm.storyResult.won
            ? `⭐ 外傳第 ${sideIdx + 1} 關贏了對局，但特殊勝利條件未達成：${lm.storyResult.goalReason || stage?.goalText || ''} 按「再來一場」重試。`
            : `⭐ 外傳第 ${sideIdx + 1} 關「${stage?.title || ''}」挑戰失敗。條件：${stage?.goalText || ''}提示：${stage?.hint || ''}`;
      } else if (lm.storyResult.won) {
        const next = nextStoryStage(lm.storyResult.progress);
        const titleText = lm.storyResult.newTitles.length
          ? `🎖️ 解鎖稱號「${lm.storyResult.newTitles.map((t) => t.title).join('、')}」！` : '';
        gameOverExtra = `📖 第 ${idx + 1} 關通關（${lm.storyResult.clearedCount}/${STORY_STAGES.length}）${lm.storyResult.firstClear ? '' : '（重打）'}${titleText} ${stage?.outro || ''}`
          + (next ? ` 按「再來一場」直接挑戰第 ${storyStageIndex(next.id) + 1} 關「${next.title}」。` : ' 🌈 故事模式全通關！');
      } else {
        gameOverExtra = `📖 第 ${idx + 1} 關「${stage?.title || ''}」挑戰失敗。提示：${stage?.hint || ''} 按「再來一場」重試本關，或回對戰頁換一副牌組。`;
      }
    }
    if (lm.weekly && g.winner !== null && lm.weeklyResult) {
      const rule = lm.weeklyPlan?.rule;
      gameOverExtra = g.winner === 0
        ? `🎪 限時活動「${rule?.name || ''}」挑戰成功！${lm.weeklyResult.firstWin ? '本週首勝達成 ✅' : `本週 ${lm.weeklyResult.record.wins} 勝 / ${lm.weeklyResult.record.attempts} 場`}（下週規則自動輪替）`
        : `🎪 限時活動「${rule?.name || ''}」挑戰失敗，本週 ${lm.weeklyResult.record.attempts} 場尚未獲勝——按「再來一場」重試，或回對戰頁換牌組。`;
    }
    root.innerHTML = boardHtml(state, {
      viewer, mode: lm.mode, selectionMode, tutorialHint: hint, fx, autoMsg: freshToast('auto', lm.autoMsg || null), hintsOn: hintsOn(), autoStepsOn: autoStepsOn(), coreFeedback: freshToast('core', coreFeedback), flashAutoPass: flashAutoPassOn(), flashPrompt: flashPromptMode(), mission,
      opponentThinking: lm.mode === 'pve' && opponentThinking(state, viewer),
      stuckHint: !!lm.stuckHint && !legitDecisionWait128(g, lm.mode === 'hotseat' ? controllingIndex(lm) : 0).mine, pendingLabel: pendingStates(g)[0]?.label || null, pendingEscape: pendingStates(g)[0]?.escape || null,
      gameOverExtra, rematchState: 'local', resultSummary: lm.resultSummary || null,
      winnerReason: g.winnerReason || null, canChangeDeck: lm.mode === 'pve',
      playerNames: lm.playerNames,
      aiDifficultyLabel: lm.mode === 'pve' ? AI_DIFFICULTY_LABELS[lm.aiDifficulty] : null,
      ...viewFlags,
    });
    spawnGhosts(ghosts);
    spawnCoreFlight();
    spawnRevealFx();
    playSoundBatch(fx.sounds);
    wireBoardControls({
      ...viewFlags,
      onPlay: async (handIndex) => {
        const playedType = g.players[viewer].hand[handIndex]
          ? safeCard(db,g.players[viewer].hand[handIndex])?.type : null;
        const wasFlash = !!g.pendingAttack;
        const paySources = await promptPaySources(g.players[viewer],
          safeCard(db,g.players[viewer].hand[handIndex]));
        if (paySources === false) return;
        queuePayFlight(g.players[viewer], safeCard(db,g.players[viewer].hand[handIndex]), paySources);
        try {
          g.playCard(viewer, handIndex, { paySources });
        } catch (e) {
          return showBattleToast(friendlyError(e));
        }
        // 引導教學事件（批次22）：場上卡＝召喚、攻擊中打魔法＝用 Flash。
        if (guidedUi && viewer === 0) {
          if (wasFlash) guidedUi.notify('flash-use');
          else if (['spirit', 'nexus', 'ultimate', 'brave'].includes(playedType)) guidedUi.notify('summon');
        }
        driveAiFlash();
        if (lm.mode === 'pve' && g.activePlayerIndex === lm.aiIndex && !g.pendingAttack) runAiUntilBlocked();
        renderBoard();
      },
      onPlayFromZone: (zone, index) => {
        try { g.playCardFromZone(viewer, zone, index); } catch (e) { return showBattleToast(friendlyError(e)); }
        if (lm.mode === 'pve' && g.activePlayerIndex === lm.aiIndex && !g.pendingAttack) runAiUntilBlocked();
        renderBoard();
      },
      onSetBurst: (handIndex) => {
        try {
          g.setBurst(viewer, handIndex);
        } catch (e) {
          return showBattleToast(friendlyError(e));
        }
        renderBoard();
      },
      onAttachCore: (uid) => {
        try {
          g.attachCore(viewer, uid);
        } catch (e) {
          return showBattleToast(friendlyError(e));
        }
        setCoreFeedback('attach', g.players[viewer], uid);
        if (guidedUi && viewer === 0) guidedUi.notify('attach-core');
        renderBoard();
      },
      // 批次27：核心自由移動（主要步驟）＋魂核心交換。
      onDetachCore: (uid) => {
        try { g.detachCore(viewer, uid); } catch (e) { return showBattleToast(friendlyError(e)); }
        setCoreFeedback('detach', g.players[viewer], uid);
        if (guidedUi && viewer === 0) guidedUi.notify('core-move');
        renderBoard();
      },
      onMoveCore: (sourceUid, targetUid) => {
        try { g.moveCoreBetweenField(viewer, sourceUid, targetUid); } catch (e) { return showBattleToast(friendlyError(e)); }
        setCoreFeedback('move', g.players[viewer], sourceUid, { targetUid });
        if (guidedUi && viewer === 0) guidedUi.notify('core-move');
        renderBoard();
      },
      onSwapSoulCore: (targetUid) => {
        try { g.swapSoulCore(viewer, targetUid); } catch (e) { return showBattleToast(friendlyError(e)); }
        setCoreFeedback('soul-swap', g.players[viewer], targetUid);
        if (guidedUi && viewer === 0) guidedUi.notify('soul-swap');
        renderBoard();
      },
      // 批次28：魂核心當一般核心增減數量（不只等量交換）。
      onAttachSoulCore: (uid) => {
        try { g.attachCore(viewer, uid, 1, { soul: true }); } catch (e) { return showBattleToast(friendlyError(e)); }
        setCoreFeedback('soul-attach', g.players[viewer], uid);
        if (guidedUi && viewer === 0) guidedUi.notify('soul-swap');
        renderBoard();
      },
      onDetachSoulCore: (uid) => {
        try { g.detachCore(viewer, uid, 1, { soul: true }); } catch (e) { return showBattleToast(friendlyError(e)); }
        setCoreFeedback('soul-detach', g.players[viewer], uid);
        if (guidedUi && viewer === 0) guidedUi.notify('soul-swap');
        renderBoard();
      },
      onStartCoreMove: (uid) => {
        selectionMode = { type: 'coreMove', sourceUid: uid };
        renderBoard();
      },
      onStartKourin: (handIndex) => {
        selectionMode = { type: 'kourin', handIndex };
        renderBoard();
      },
      onStartDirectBrave: (handIndex) => {
        selectionMode = { type: 'directBrave', handIndex };
        renderBoard();
      },
      onStartCombine: (braveUid) => {
        selectionMode = { type: 'combine', braveUid };
        renderBoard();
      },
      onSeparateBrave: (hostUid, braveCardId = null) => {
        try {
          g.separateBrave(viewer, hostUid, braveCardId);
        } catch (e) {
          return showBattleToast(friendlyError(e));
        }
        setCoreFeedback('separate', g.players[viewer], hostUid);
        renderBoard();
      },
      onStartUltimate: (handIndex) => {
        selectionMode = { type: 'ultimate', handIndex, chosen: [] };
        renderBoard();
      },
      onSelectMyField: (uid) => {
        if (!selectionMode) return;
        if (selectionMode.type === 'coreMove') {
          const sourceUid = selectionMode.sourceUid;
          selectionMode = null;
          if (sourceUid !== uid) {
            try { g.moveCoreBetweenField(viewer, sourceUid, uid); } catch (e) { return showBattleToast(friendlyError(e)); }
            setCoreFeedback('move', g.players[viewer], sourceUid, { targetUid: uid });
            if (guidedUi && viewer === 0) guidedUi.notify('core-move');
          }
          renderBoard();
        } else if (selectionMode.type === 'soulKourin') {
          const soulUid = selectionMode.soulUid;
          selectionMode = null;
          queueKourinFlight(g.players[viewer], viewer, uid);
          try {
            g.kourinFromSoul(viewer, soulUid, uid);
          } catch (e) {
            return showBattleToast(friendlyError(e));
          }
          setCoreFeedback('soul-kourin', g.players[viewer], uid);
          renderBoard();
        } else if (selectionMode.type === 'kourin') {
          queueKourinFlight(g.players[viewer], viewer, uid);
          try {
            g.kourinPlace(viewer, selectionMode.handIndex, uid);
          } catch (e) {
            return showBattleToast(friendlyError(e));
          }
          setCoreFeedback('kourin', g.players[viewer], uid);
          selectionMode = null;
          renderBoard();
        } else if (selectionMode.type === 'directBrave') {
          try {
            g.playCard(viewer, selectionMode.handIndex, { braveTargetUid: uid });
          } catch (e) {
            return showBattleToast(friendlyError(e));
          }
          selectionMode = null;
          renderBoard();
        } else if (selectionMode.type === 'combine') {
          try {
            g.combineBrave(viewer, selectionMode.braveUid, uid);
          } catch (e) {
            return showBattleToast(friendlyError(e));
          }
          setCoreFeedback('combine', g.players[viewer], uid);
          selectionMode = null;
          renderBoard();
        } else if (selectionMode.type === 'ultimate') {
          const i = selectionMode.chosen.indexOf(uid);
          if (i === -1) selectionMode.chosen.push(uid);
          else selectionMode.chosen.splice(i, 1);
          renderBoard();
        }
      },
      onConfirmUltimate: () => {
        if (!selectionMode || selectionMode.type !== 'ultimate') return;
        try {
          g.playCard(viewer, selectionMode.handIndex, { sacrificeUids: selectionMode.chosen });
        } catch (e) {
          return showBattleToast(friendlyError(e));
        }
        selectionMode = null;
        if (guidedUi && viewer === 0) guidedUi.notify('summon');
        renderBoard();
      },
      onCancelSelection: () => {
        selectionMode = null;
        renderBoard();
      },
      onDeclareAttack: (uid, designatedUid) => {
        try {
          g.declareAttack(viewer, uid, designatedUid || null);
        } catch (e) {
          return showBattleToast(friendlyError(e));
        }
        if (guidedUi && viewer === 0) guidedUi.notify('attack');
        if (lm.mode === 'pve' && !g.pendingEffectChoice) driveAiFlash();
        renderBoard();
      },
      onDeclareBlock: (uid) => {
        const defIdx = controllingIndex(lm);
        try {
          g.declareBlock(defIdx, uid || null);
        } catch (e) {
          return showBattleToast(friendlyError(e));
        }
        if (guidedUi && defIdx === 0) guidedUi.notify('block-decision');
        driveAiFlash();
        if (lm.mode === 'pve' && g.activePlayerIndex === lm.aiIndex && !g.pendingAttack) runAiUntilBlocked();
        renderBoard();
      },
      onSoulKourin: (soulUid, targetUid) => {
        try {
          g.kourinFromSoul(viewer, soulUid, targetUid);
        } catch (e) {
          return showBattleToast(friendlyError(e));
        }
        renderBoard();
      },
      onSoulSummon: (soulUid) => {
        try {
          g.summonFromSoul(viewer, soulUid);
        } catch (e) {
          return showBattleToast(friendlyError(e));
        }
        renderBoard();
      },
      onSetMirage: (handIndex) => {
        try {
          g.setMirage(viewer, handIndex);
        } catch (e) {
          return showBattleToast(friendlyError(e));
        }
        renderBoard();
      },
      onManifest: (handIndex) => {
        try {
          g.manifestSummon(viewer, handIndex);
        } catch (e) {
          return showBattleToast(friendlyError(e));
        }
        renderBoard();
      },
      onPassFlash: () => {
        try {
          g.passFlash(viewer);
        } catch (e) {
          return showBattleToast(friendlyError(e));
        }
        if (guidedUi && viewer === 0) guidedUi.notify('flash-pass');
        driveAiFlash();
        if (lm.mode === 'pve' && g.activePlayerIndex === lm.aiIndex && !g.pendingAttack) runAiUntilBlocked();
        renderBoard();
      },
      onActivateBurst: (uid) => {
        if (!g.pendingBurstHint) return;
        try {
          g.activateBurst(g.pendingBurstHint.ownerIdx, uid);
        } catch (e) {
          return showBattleToast(friendlyError(e));
        }
        if (lm.mode === 'pve' && !g.pendingEffectChoice && g.activePlayerIndex === lm.aiIndex && !g.pendingAttack) runAiUntilBlocked();
        renderBoard();
      },
      // 批次29：target/search/chooseEffect 都走 chooseEffectTarget(key)；
      // search 可少選與 target 可選效果走 skipEffectChoice（「就這樣」）。
      onChooseEffect: (targetKey) => {
        const ownerIdx = g.pendingEffectChoice?.playerIdx;
        try {
          g.chooseEffectTarget(ownerIdx, targetKey);
        } catch (e) {
          return showBattleToast(friendlyError(e));
        }
        continueAfterEffectChoice();
        renderBoard();
      },
      onSkipEffect: () => {
        const ownerIdx = g.pendingEffectChoice?.playerIdx;
        try {
          g.skipEffectChoice(ownerIdx);
        } catch (e) {
          return showBattleToast(friendlyError(e));
        }
        continueAfterEffectChoice();
        renderBoard();
      },
      // 批次29：optional 可選發動確認（本機直接呼叫引擎；hotseat 時
      // ownerIdx 即交接後的決策者，pass-and-play 交接沿用 pendingEffectChoice）。
      onResolveOptional: (accept) => {
        const ownerIdx = g.pendingEffectChoice?.playerIdx;
        try {
          if (typeof g.resolveOptionalChoice !== 'function') {
            throw new Error('引擎尚未支援可選效果確認（resolveOptionalChoice）');
          }
          g.resolveOptionalChoice(ownerIdx, !!accept);
        } catch (e) {
          return showBattleToast(friendlyError(e));
        }
        continueAfterEffectChoice();
        renderBoard();
      },
      onResolveSoulChoice: (accept) => {
        try { g.resolveSoulChoice(g.pendingSoulChoice?.playerIdx ?? viewer, !!accept); }
        catch (e) { return showBattleToast(friendlyError(e)); }
        if (lm.mode === 'pve' && g.activePlayerIndex === lm.aiIndex && !g.pendingAttack) runAiUntilBlocked();
        renderBoard();
      },
      onSkipBurst: () => {
        try { g.skipBurst(g.pendingBurstHint?.ownerIdx ?? viewer); } catch { g.pendingBurstHint = null; }
        if (lm.mode === 'pve' && g.activePlayerIndex === lm.aiIndex && !g.pendingAttack) runAiUntilBlocked();
        renderBoard();
      },
      onMulligan: (redraw) => {
        try { g.mulliganDecision(g.mulliganPlayerIdx, redraw); } catch (e) { return showBattleToast(friendlyError(e)); }
        // PvE：接著 AI 決定重抽（官方順序先攻→後攻，AI 為後攻）
        if (lm.mode === 'pve' && g.pendingMulligan && g.mulliganPlayerIdx === lm.aiIndex) {
          g.mulliganDecision(lm.aiIndex, aiShouldMulligan(g, lm.aiIndex, aiDiffArg(lm)));
        }
        if (lm.mode === 'pve' && !g.pendingMulligan && !g.pendingFirstPlayer && g.activePlayerIndex === lm.aiIndex) runAiUntilBlocked();
        renderBoard();
      },
      onRps: (choice) => {
        try {
          const meIdx = lm.mode === 'pve' ? 0 : controllingIndex(lm);
          g.rpsChoice(meIdx, choice);
          if (lm.mode === 'pve' && g.pendingFirstPlayer?.phase === 'rps'
              && g.pendingFirstPlayer.choices[lm.aiIndex] === undefined) {
            g.rpsChoice(lm.aiIndex, ['rock', 'scissors', 'paper'][Math.floor(Math.random() * 3)]);
          }
          if (lm.mode === 'pve' && g.pendingFirstPlayer?.phase === 'choose'
              && g.pendingFirstPlayer.chooser === lm.aiIndex) {
            g.chooseFirstPlayer(lm.aiIndex, lm.aiIndex); // AI 選先攻
          }
          if (lm.mode === 'pve' && g.pendingMulligan && g.mulliganPlayerIdx === lm.aiIndex) {
            g.mulliganDecision(lm.aiIndex, aiShouldMulligan(g, lm.aiIndex, aiDiffArg(lm)));
          }
        } catch (e) { return showBattleToast(friendlyError(e)); }
        // 批次49：開局結束且 AI 先攻時立即驅動 AI（不等看門狗）。
        if (lm.mode === 'pve' && !isOpeningPending(g) && g.activePlayerIndex === lm.aiIndex) runAiUntilBlocked();
        renderBoard();
      },
      onCoinToss: () => {
        try {
          g.coinToss(lm.mode === 'pve' ? 0 : controllingIndex(lm));
          if (lm.mode === 'pve' && g.pendingFirstPlayer?.phase === 'choose'
              && g.pendingFirstPlayer.chooser === lm.aiIndex) {
            g.chooseFirstPlayer(lm.aiIndex, lm.aiIndex);
          }
          if (lm.mode === 'pve' && g.pendingMulligan && g.mulliganPlayerIdx === lm.aiIndex) {
            g.mulliganDecision(lm.aiIndex, aiShouldMulligan(g, lm.aiIndex, aiDiffArg(lm)));
          }
        } catch (e) { return showBattleToast(friendlyError(e)); }
        // 批次49：開局結束且 AI 先攻時立即驅動 AI（不等看門狗）。
        if (lm.mode === 'pve' && !isOpeningPending(g) && g.activePlayerIndex === lm.aiIndex) runAiUntilBlocked();
        renderBoard();
      },
      onChooseFirst: (first) => {
        try {
          const chooser = g.pendingFirstPlayer?.chooser;
          g.chooseFirstPlayer(chooser, first === 'me' ? chooser : g.opponentIndex(chooser));
          if (lm.mode === 'pve' && g.pendingMulligan && g.mulliganPlayerIdx === lm.aiIndex) {
            g.mulliganDecision(lm.aiIndex, aiShouldMulligan(g, lm.aiIndex, aiDiffArg(lm)));
          }
        } catch (e) { return showBattleToast(friendlyError(e)); }
        // 批次49：開局結束且 AI 先攻時立即驅動 AI（不等看門狗）。
        if (lm.mode === 'pve' && !isOpeningPending(g) && g.activePlayerIndex === lm.aiIndex) runAiUntilBlocked();
        renderBoard();
      },
      onNextStep: () => {
        if (isOpeningPending(g)) return showBattleToast('先完成猜拳與換牌，再開始回合。');
        if (g.pendingAttack) return showBattleToast('攻擊尚未結算完畢');
        if (lm.mode === 'pve' && g.activePlayerIndex === lm.aiIndex) return; // AI回合不給人類推進
        selectionMode = null;
        const stepBefore = g.currentStep;
        g.nextStep();
        if (lm.mode === 'pve') runAiUntilBlocked();
        // 引導教學事件：推進一步；從結束步驟推進＝把回合交給對手。
        if (guidedUi && viewer === 0) {
          guidedUi.notify('next-step');
          if (stepBefore === 'end') guidedUi.notify('end-turn');
        }
        renderBoard();
      },
      onSelectHand: () => {
        if (guidedUi && viewer === 0) guidedUi.notify('select-hand');
      },
      onCloseTutorialHint: () => { lm.tutorial = false; renderBoard(); },
      onSurrender: () => {
        try {
          g.surrender(viewer);
        } catch (e) {
          return showBattleToast(friendlyError(e));
        }
        lm.surrenderedBy = viewer;
        selectionMode = null;
        renderBoard();
      },
      onRematch: () => {
        // 故事模式通關後「再來一場」直接進下一關（同出戰牌組）；
        // 落敗或已全通關則重打本關。
        if (lm.story && lm.storyResult?.won) {
          const next = nextStoryStage(lm.storyResult.progress);
          if (next) {
            const deckB = startersData.starters.find((x) => x.id === next.opponentDeckId);
            if (deckB && lm.rematchConfig.deckA) {
              recordStoryAttempt(next.id);
              storySelectedId = next.id;
              startLocalMatch({
                mode: 'pve', recordMode: 'story',
                deckA: lm.rematchConfig.deckA, deckB, aiIndex: 1,
                aiDifficulty: next.difficulty, tutorial: true,
                story: { stageId: next.id },
              });
              return;
            }
          }
        }
        if (lm.coopNextSession && lm.coopNextSession.status !== 'finished') {
          const leg = currentLeg(lm.coopNextSession);
          const deckA = resolveDeckSafe(leg?.deckId);
          const deckB = startersData.starters.find((x) => x.id === leg?.aiDeckId);
          if (deckA && deckB) {
            startLocalMatch({
              mode: 'pve', recordMode: 'coop', deckA, deckB, aiIndex: 1,
              aiDifficulty: lm.coopNextSession.difficulty, tutorial: true,
              coop: { session: lm.coopNextSession, legIndex: leg.index },
            });
            return;
          }
        }
        startLocalMatch({ ...lm.rematchConfig });
      },
      onQuit: renderSetup,
    });
    // 雙人同機（批次21）：手動遮手牌——要暫時放下裝置/離座時先遮住，
    // 回來按交接確認才再顯示（holder 清空走同一條交接流程）。
    if (lm.mode === 'hotseat' && g.winner === null) {
      const maskBtn = document.createElement('button');
      maskBtn.type = 'button';
      maskBtn.id = 'passplay-mask-btn';
      maskBtn.className = 'passplay-mask-btn';
      maskBtn.textContent = '🙈 遮手牌';
      maskBtn.title = '遮住手牌（交接/暫離時用），按確認才再顯示';
      maskBtn.onclick = () => {
        lm.passHolder = null;
        renderBoard();
      };
      root.appendChild(maskBtn);
    }
    // 引導教學（批次22）：盤面重繪後同步狀態推導＋重掛高亮
    // （引導卡本身在 body，不被盤面 innerHTML 洗掉）。
    if (guidedUi && lm.mode === 'pve') {
      guidedUi.refresh({
        step: g.currentStep,
        isMyTurn: viewer === g.activePlayerIndex,
        turnNumber: state.turnNumber,
        handCount: state.players[viewer].hand.length,
        myFieldCount: state.players[viewer].field.length,
        reserve: state.players[viewer].reserve,
        pendingAttackMine: !!g.pendingAttack && g.activePlayerIndex === viewer,
        isBlockDecision: viewFlags.isBlockDecision,
        isFlashPriority: viewFlags.isFlashPriority,
        winner: g.winner,
      });
    }
  }

  // ---- 線上計時器接線（純邏輯在 matchTimer.js）----
  function stopOnlineTimer() {
    if (onlineTimerInterval) clearInterval(onlineTimerInterval);
    onlineTimerInterval = null;
    onlineTimer = null;
    onlineTimerKey = null;
    onlineTimerView = null;
    onlineTimerPauseUntil = 0;
    onlineTimerWaiting = true;
  }
  function matchTimerChipText(snap) {
    const v = onlineTimerView || { viewer: 0, spectator: false, names: [null, null] };
    const label = (idx) => v.names?.[idx] || (v.spectator ? `玩家${idx + 1}` : idx === v.viewer ? '你' : '對手');
    const order = v.spectator ? [0, 1] : [v.viewer, v.viewer === 0 ? 1 : 0];
    return `⏱ ${label(order[0])} ${formatClock(snap.totalsMs[order[0]])}`
      + `・${label(order[1])} ${formatClock(snap.totalsMs[order[1]])}`
      + `・本回合 ${formatClock(snap.turnElapsedMs)}`
      + (snap.paused && !snap.finished ? '・演出中暫停' : '');
  }
  function onlineTimerTick() {
    if (!onlineTimer || match?.kind !== 'online') { stopOnlineTimer(); return; }
    const now = Date.now();
    // 批次94：動畫暫停窗過了且在決策等待中才恢復計時。
    timerSetPaused(onlineTimer, !onlineTimerWaiting || now < onlineTimerPauseUntil, now);
    const snap = timerSnapshot(onlineTimer, now);
    const chip = root.querySelector('#match-timer-chip');
    if (chip) {
      chip.textContent = matchTimerChipText(snap);
      chip.classList.toggle('match-timer-chip--slow', snap.slowLevel === 1);
      chip.classList.toggle('match-timer-chip--very-slow', snap.slowLevel >= 2);
    }
    const banner = root.querySelector('#match-slow-banner');
    if (banner) {
      const reminder = onlineTimerView?.spectator
        ? null
        : slowReminder(onlineTimer, now, onlineTimerView?.viewer);
      banner.classList.toggle('match-slow-banner--hidden', !reminder);
      banner.classList.toggle('match-slow-banner--strong', reminder?.level >= 2);
      if (reminder) {
        const textEl = banner.querySelector('#match-slow-text');
        if (textEl) textEl.textContent = reminder.text;
      }
    }
    if (snap.finished && onlineTimerInterval) {
      clearInterval(onlineTimerInterval);
      onlineTimerInterval = null;
    }
  }
  // 每份新 state 呼叫：換場（recordId 變）重置、餵入思考方、確保 1 秒 tick。
  // 回傳 boardHtml 用的初始顯示資料。
  function ensureOnlineTimer(net, state, viewer, spectator, fx = null) {
    const key = `${net.roomCode || ''}:${net.recordId || ''}:${spectator ? 's' : 'p'}`;
    if (key !== onlineTimerKey || !onlineTimer) {
      onlineTimer = createMatchTimer();
      onlineTimerKey = key;
    }
    onlineTimerView = { viewer, spectator, names: net.nicknames || [null, null] };
    const now = Date.now();
    // 批次94：有新事件演出（召喚/破壞/飛行/揭示）先暫停約 0.9 秒，
    // 動畫不扣思考時間；非決策步驟整段不扣。
    if (fx && (fx.reveal || fx.diff?.goneFieldUids?.length || fx.sounds?.length)) {
      onlineTimerPauseUntil = Math.max(onlineTimerPauseUntil, now + 900);
    }
    onlineTimerWaiting = decisionWaitingOf(state);
    timerObserve(onlineTimer, {
      turnNumber: state.turnNumber,
      activePlayer: state.activePlayerIndex,
      thinkingPlayer: thinkingPlayerOf(state),
      winner: state.winner,
      waiting: onlineTimerWaiting && now >= onlineTimerPauseUntil,
    }, now);
    if (!onlineTimerInterval && state.winner === null) {
      onlineTimerInterval = setInterval(onlineTimerTick, 1000);
    }
    const snap = timerSnapshot(onlineTimer, now);
    return {
      chipText: matchTimerChipText(snap),
      slowLevel: snap.slowLevel,
      reminder: spectator ? null : slowReminder(onlineTimer, now, viewer),
    };
  }

  function renderOnlineBoard() {
    const net = match.net;
    const state = net.lastState;
    if (!state) {
      const banner = reconnectBanner(net.connStatus, net.connDetail);
      root.innerHTML = `${banner ? `<div class="conn-banner conn-banner--${banner.kind}" role="status">${escHtml(banner.text)}</div>` : ''}<p class="hint">等待對局開始...</p>`;
      return;
    }
    const viewer = net.playerIndex;
    const spectator = !!net.spectator;
    // 批次46：線上進度簽章追蹤（卡住提示用），有進展就重置計時。
    const onlineSig = progressSignature(state);
    if (match.progressSig !== onlineSig) {
      match.progressSig = onlineSig;
      match.lastProgressAt = Date.now();
      match.stuckHint = false;
    } else if (!match.lastProgressAt) {
      match.lastProgressAt = Date.now();
    }
    const onlineStuck = stuckContext(state, { online: true, ranked: !!net.ranked });
    const viewFlags = boardViewFlags({
      viewer, activePlayerIndex: state.activePlayerIndex, step: state.step,
      pendingAttack: state.pendingAttack, pendingEffectChoice: state.pendingEffectChoice,
      pendingBurstHint: state.pendingBurstHint,
      winner: state.winner, spectator, isBlockViewer: viewer !== state.activePlayerIndex,
    });
    maybeDecisionCue(state, viewer, spectator, viewFlags); // 批次99 決策提示音（線上）
    // 批次51：Flash 自動略過（線上同規則，簽章防重複送出）。
    if (shouldAutoPassFlash({
      enabled: flashPromptMode().autoPassEnabled, isFlashPriority: viewFlags.isFlashPriority,
      hasPlayableFlash: flashPromptMode().autoPassEvenPlayable ? false : hasPlayableFlash(state.players[viewer]),
      winner: state.winner, pendingEffectChoice: !!state.pendingEffectChoice, spectator,
    }) || (!spectator && shouldSkipRestFlash({ skipKey: flashSkipRestKey, turnNumber: state.turnNumber, attackerUid: state.pendingAttack?.attackerUid, isFlashPriority: viewFlags.isFlashPriority, winner: state.winner, pendingEffectChoice: !!state.pendingEffectChoice }))) {
      const sig = `online:${state.turnNumber}:${state.pendingAttack?.attackerUid}:${state.pendingAttack?.flashPhase}:${viewer}`;
      if (sig !== flashAutoSig) {
        flashAutoSig = sig;
        setTimeout(() => {
          if (match?.kind !== 'online' || net.lastState?.pendingAttack?.flashPriority !== viewer) return;
          coreFeedback = '⚡ Flash 自動略過（手上沒有可用的 Flash）';
          net.action('pass-flash');
        }, flashPace().decisionMinMs);
      }
    }
    // 音效/動畫：線上只收到 state，用 recentLog 內容差異去重；
    // 第一份 state（開局/重連）fxPrevRecentLog 為 null，只當基準不重播舊事件。
    const newEntries = fxPrevRecentLog === null
      ? []
      : diffRecentLog(fxPrevRecentLog, state.recentLog || []);
    fxPrevRecentLog = state.recentLog || [];
    const fx = computeFx(state, viewer, newEntries, spectator ? null : viewer);
    const ghosts = captureGhosts(fx.diff.goneFieldUids);
    root.innerHTML = boardHtml(state, {
      viewer, mode: 'online', selectionMode, fx, autoMsg: freshToast('auto', net.autoMsg || null), hintsOn: hintsOn(), autoStepsOn: autoStepsOn(), coreFeedback: freshToast('core', coreFeedback), flashAutoPass: flashAutoPassOn(), flashPrompt: flashPromptMode(),
      connBanner: reconnectBanner(net.connStatus, net.connDetail),
      connStatus: net.connStatus || null,
      opponentThinking: !spectator && opponentThinking(state, viewer),
      rematchState: net.rematchState || 'idle',
      winnerReason: state.winnerReason || null, canChangeDeck: !spectator,
      gameOverExtra: net.rankOutcome
        ? `${rankResultText(net.rankOutcome)}。再戰一場不計段位分。`
        : null,
      quitWarning: net.ranked && !spectator && state.winner === null
        ? '這是排位場：中途離開會記錄為敗場並扣段位分。確定離開對局？'
        : null,
      spectator, spectatorCount: net.spectatorCount || 0,
      stuckHint: !!match.stuckHint && !spectator && !legitDecisionWait128(state, viewer, spectator).mine,
      pendingLabel: onlineStuck?.label || null, pendingEscape: onlineStuck?.escape || null,
      playerNames: net.nicknames || [null, null],
      matchTimer: ensureOnlineTimer(net, state, viewer, spectator, fx),
      ...viewFlags,
    }, net.roomCode) + chatPanelHtml(net, viewer);
    spawnGhosts(ghosts);
    spawnCoreFlight();
    spawnRevealFx();
    root.querySelector('#match-slow-dismiss')?.addEventListener('click', () => {
      if (onlineTimer) timerDismiss(onlineTimer, Date.now());
      onlineTimerTick();
    });
    wireChatPanel(net, viewer);
    playSoundBatch(fx.sounds);
    wireBoardControls({
      ...viewFlags,
      quitWarning: net.ranked && !spectator && state.winner === null
        ? '這是排位場：中途離開會記錄為敗場並扣段位分。確定離開對局？'
        : null,
      onPlay: async (handIndex) => {
        const me = state.players[viewer];
        const paySources = await promptPaySources(me, safeCard(db,me.hand?.[handIndex]));
        if (paySources === false) return;
        queuePayFlight(me, safeCard(db,me.hand?.[handIndex]), paySources);
        net.action('play', { handIndex, paySources });
      },
      onSetBurst: (handIndex) => net.action('set-burst', { handIndex }),
      onPlayFromZone: (zone, index) => net.action('play-from-zone', { zone, index }),
      onAttachCore: (uid) => { setCoreFeedback('attach', state.players[viewer], uid, { delta: 1 }); net.action('attach-core', { targetUid: uid }); },
      onDetachCore: (uid) => { setCoreFeedback('detach', state.players[viewer], uid, { delta: -1 }); net.action('detach-core', { sourceUid: uid }); },
      onMoveCore: (sourceUid, targetUid) => { setCoreFeedback('move', state.players[viewer], sourceUid, { targetUid, delta: -1 }); net.action('move-core', { sourceUid, targetUid }); },
      onSwapSoulCore: (targetUid) => { setCoreFeedback('soul-swap', state.players[viewer], targetUid); net.action('swap-soul-core', { targetUid }); },
      onAttachSoulCore: (uid) => net.action('attach-core', { targetUid: uid, amount: 1, soul: true }),
      onDetachSoulCore: (uid) => net.action('detach-core', { sourceUid: uid, amount: 1, soul: true }),
      onStartCoreMove: (uid) => {
        selectionMode = { type: 'coreMove', sourceUid: uid };
        renderBoard();
      },
      onDeclareAttack: (uid, designatedUid) => net.action('declare-attack', { attackerUid: uid, designatedUid: designatedUid || null }),
      onDeclareBlock: (uid) => net.action('declare-block', { blockerUid: uid || null }),
      onActivateBurst: (uid) => net.action('activate-burst', { uid }),
      onPassFlash: () => net.action('pass-flash'),
      onSoulKourin: (soulUid, targetUid) => net.action('soul-kourin', { soulUid, targetUid }),
      onSoulSummon: (soulUid) => net.action('soul-summon', { soulUid }),
      onSetMirage: (handIndex) => net.action('set-mirage', { handIndex }),
      onManifest: (handIndex) => net.action('manifest', { handIndex }),
      onChooseEffect: (targetKey) => net.action('choose-effect', { targetKey }),
      onSkipEffect: () => net.action('skip-effect'),
      onResolveOptional: (accept) => net.action('resolve-optional', { accept: !!accept }),
      onSkipBurst: () => net.action('skip-burst'),
      onResolveSoulChoice: (accept) => net.action('resolve-soul-choice', { accept: !!accept }), // 批次39
      onStartKourin: (handIndex) => {
        selectionMode = { type: 'kourin', handIndex };
        renderBoard();
      },
      onStartDirectBrave: (handIndex) => {
        selectionMode = { type: 'directBrave', handIndex };
        renderBoard();
      },
      onStartCombine: (braveUid) => {
        selectionMode = { type: 'combine', braveUid };
        renderBoard();
      },
      onSeparateBrave: (hostUid, braveCardId = null) => net.action('separate-brave', { hostUid, braveCardId }),
      onStartUltimate: (handIndex) => {
        selectionMode = { type: 'ultimate', handIndex, chosen: [] };
        renderBoard();
      },
      onSelectMyField: (uid) => {
        if (!selectionMode) return;
        if (selectionMode.type === 'coreMove') {
          const sourceUid = selectionMode.sourceUid;
          selectionMode = null;
          if (sourceUid !== uid) net.action('move-core', { sourceUid, targetUid: uid });
          renderBoard();
        } else if (selectionMode.type === 'soulKourin') {
          queueKourinFlight(state.players[viewer], viewer, uid);
          net.action('soul-kourin', { soulUid: selectionMode.soulUid, targetUid: uid });
          selectionMode = null;
          renderBoard();
        } else if (selectionMode.type === 'kourin') {
          queueKourinFlight(state.players[viewer], viewer, uid);
          net.action('kourin', { handIndex: selectionMode.handIndex, targetUid: uid });
          selectionMode = null;
          renderBoard();
        } else if (selectionMode.type === 'directBrave') {
          net.action('play', { handIndex: selectionMode.handIndex, braveTargetUid: uid });
          selectionMode = null;
          renderBoard();
        } else if (selectionMode.type === 'combine') {
          net.action('combine-brave', { braveUid: selectionMode.braveUid, hostUid: uid });
          selectionMode = null;
          renderBoard();
        } else if (selectionMode.type === 'ultimate') {
          const i = selectionMode.chosen.indexOf(uid);
          if (i === -1) selectionMode.chosen.push(uid);
          else selectionMode.chosen.splice(i, 1);
          renderBoard();
        }
      },
      onConfirmUltimate: () => {
        if (!selectionMode || selectionMode.type !== 'ultimate') return;
        net.action('play', { handIndex: selectionMode.handIndex, sacrificeUids: selectionMode.chosen });
        selectionMode = null;
        renderBoard();
      },
      onCancelSelection: () => {
        selectionMode = null;
        renderBoard();
      },
      onMulligan: (redraw) => net.action('mulligan', { redraw: !!redraw }),
      onRps: (choice) => net.action('rps', { choice }),
      onCoinToss: () => net.action('coin-toss'),
      onChooseFirst: (first) => net.action('choose-first', { first }),
      onNextStep: () => {
        selectionMode = null;
        net.action('next-step');
      },
      onSurrender: () => net.surrender(),
      onRematch: () => {
        net.rematchState = 'waiting'; // server 回 rematch_waiting/started 再校正
        net.rematch();
        renderBoard();
      },
      onRematchDecline: () => {
        net.rematchState = 'idle';
        net.rematchDecline();
        renderBoard();
      },
      onQuit: () => {
        document.getElementById('danmaku-layer')?.replaceChildren();
        net.intentionalClose = true;
        if (net.spectator) net.leaveSpectate();
        else {
          net.settleRankedLeave?.(); // 排位場中途離開＝敗場結算（已結束不重複）
          net.leaveRoom();
          localStorage.removeItem('bs_online_session');
        }
        net.ws?.close();
        renderSetup();
      },
    });
  }

  function chatPanelHtml(net, viewer) {
    const spectator = !!net.spectator;
    const whoOf = (e) => {
      if (!spectator && e.from === viewer) return '我';
      if (e.from === undefined || e.from === null) return e.fromNickname || '觀戰者';
      return e.fromNickname || net.nicknames?.[e.from] || (spectator ? `玩家${e.from + 1}` : '對手');
    };
    const rows = (net.chatLog || [])
      .filter((e) => spectator || shouldShowChat({ from: e.from, myIndex: viewer, muted: net.chatMuted }))
      .map((e) => `<div class="chat-row ${!spectator && e.from === viewer ? 'mine' : 'theirs'}"><span class="chat-who">${escHtml(whoOf(e))}</span> ${e.icon ? `${escHtml(e.icon)} ` : e.emote ? '💬 ' : ''}${escHtml(e.text)}</div>`)
      .join('');
    return `<div class="chat-drawer${net.chatOpen ? ' chat-drawer--open' : ''}${spectator ? ' chat-drawer--spectator' : ''}">
      <button type="button" id="chat-toggle-btn" class="chat-toggle-btn" aria-label="對戰聊天">💬${!net.chatOpen && net.chatUnread ? `<span class="chat-unread">${net.chatUnread}</span>` : ''}</button>
      <div class="chat-panel">
      <div class="chat-head"><span>💬 對戰聊天${spectator ? '（觀戰彈幕）' : ''}</span>
        <label class="chat-mute"><input type="checkbox" id="danmaku-toggle" ${net.danmakuOn ? 'checked' : ''} /> 彈幕</label>
        ${spectator ? '' : `<label class="chat-mute"><input type="checkbox" id="chat-muted" ${net.chatMuted ? 'checked' : ''} /> 靜音對手</label>`}</div>
      <div class="chat-log">${rows || `<p class="hint-small">還沒有訊息。玩家聊天傳給同房對手與觀戰者；觀戰者可送彈幕/表情給全房。訊息不保存、重連不重播。</p>`}</div>
      ${spectator
        ? `<div class="chat-emotes">${emoteButtonsHtml(SPECTATOR_EMOTES, 'data-spec-emote')}</div>
      <div class="chat-send">
        <input id="danmaku-input" type="text" maxlength="${DANMAKU_MAX_LENGTH}" placeholder="送彈幕給全房（最多 ${DANMAKU_MAX_LENGTH} 字，10 秒最多 3 則）" value="${escHtml(net.danmakuDraft || '')}" />
        <button type="button" id="danmaku-send-btn">送彈幕</button>
      </div>
      <p class="hint-small chat-readonly-note">👀 觀戰者不能操作或傳聊天訊息，但可以送彈幕與觀戰表情（防洗版限頻）。</p>`
        : `<div class="chat-emotes">${emoteButtonsHtml(EMOTES)}</div>
      <div class="chat-send">
        <input id="chat-input" type="text" maxlength="${CHAT_MAX_LENGTH}" placeholder="傳訊息給對手（最多 ${CHAT_MAX_LENGTH} 字，觀戰者看得到）" value="${escHtml(net.chatDraft || '')}" />
        <button type="button" id="chat-send-btn">送出</button>
      </div>`}
      </div>
    </div>`;
  }

  // 彈幕漂浮層掛在 body（不隨 renderBoard 重畫消失），離開對局時清空。
  function danmakuLayer() {
    let layer = document.getElementById('danmaku-layer');
    if (!layer) {
      layer = document.createElement('div');
      layer.id = 'danmaku-layer';
      layer.className = 'danmaku-layer';
      layer.setAttribute('aria-hidden', 'true');
      document.body.appendChild(layer);
    }
    return layer;
  }
  function showDanmaku(net, entry) {
    if (!net.danmakuOn) return;
    net.danmakuSeq = (net.danmakuSeq || 0) + 1;
    appendDanmaku(danmakuLayer(), entry, net.danmakuSeq);
  }

  function wireChatPanel(net, viewer) {
    root.querySelector('#chat-toggle-btn')?.addEventListener('click', () => {
      net.chatOpen = !net.chatOpen;
      if (net.chatOpen) net.chatUnread = 0;
      renderBoard();
    });
    const danmakuToggle = root.querySelector('#danmaku-toggle');
    if (danmakuToggle) {
      danmakuToggle.onchange = (ev) => {
        net.danmakuOn = ev.target.checked;
        setDanmakuEnabled(net.danmakuOn);
        if (!net.danmakuOn) document.getElementById('danmaku-layer')?.replaceChildren();
      };
    }
    // 觀戰彈幕/表情（批次17）：client 先限頻預檢（與 server 同規則），
    // 送出後等 server 廣播回來才顯示（不本地回顯，避免被限頻時假顯示）。
    const danmakuInput = root.querySelector('#danmaku-input');
    if (danmakuInput) {
      danmakuInput.addEventListener('input', () => { net.danmakuDraft = danmakuInput.value; });
      const sendDanmaku = () => {
        const checked = sanitizeDanmakuText(danmakuInput.value);
        if (!checked.ok) { showBattleToast(checked.error); return; }
        if (!net.danmakuLimiter.tryAcquire()) {
          showBattleToast('彈幕太頻繁，請稍等一下（10 秒最多 3 則）');
          return;
        }
        net.danmaku(checked.text);
        net.danmakuDraft = '';
        danmakuInput.value = '';
      };
      root.querySelector('#danmaku-send-btn').onclick = sendDanmaku;
      danmakuInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') sendDanmaku(); });
      root.querySelectorAll('[data-spec-emote]').forEach((btn) => {
        btn.onclick = () => {
          if (!net.danmakuLimiter.tryAcquire()) {
            showBattleToast('彈幕太頻繁，請稍等一下（10 秒最多 3 則）');
            return;
          }
          net.spectatorEmote(btn.dataset.specEmote);
        };
      });
    }
    const input = root.querySelector('#chat-input');
    if (!input) { // 觀戰：無玩家聊天輸入，只有彈幕/表情與捲動
      const logEl = root.querySelector('.chat-log');
      if (logEl) logEl.scrollTop = logEl.scrollHeight;
      return;
    }
    input.addEventListener('input', () => { net.chatDraft = input.value; });
    const sendChat = () => {
      const text = input.value.trim();
      if (!text) return;
      net.chat(text);
      net.chatLog.push({ from: viewer, text });
      if (net.chatLog.length > 50) net.chatLog.splice(0, net.chatLog.length - 50);
      net.chatDraft = '';
      renderBoard();
    };
    root.querySelector('#chat-send-btn').onclick = sendChat;
    input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') sendChat(); });
    root.querySelectorAll('[data-emote]').forEach((btn) => {
      btn.onclick = () => {
        const emote = EMOTES.find((e) => e.id === btn.dataset.emote);
        if (!emote) return;
        net.emote(emote.id);
        net.chatLog.push({ from: viewer, text: emote.label, emote: true, icon: emote.icon });
        if (net.chatLog.length > 50) net.chatLog.splice(0, net.chatLog.length - 50);
        showDanmaku(net, { text: emote.label, icon: emote.icon, nickname: '我', kind: 'emote' });
        renderBoard();
      };
    });
    root.querySelector('#chat-muted').onchange = (ev) => {
      net.chatMuted = ev.target.checked;
      try { localStorage.setItem('bs_chat_muted', net.chatMuted ? '1' : '0'); } catch { /* ignore */ }
      renderBoard();
    };
    const log = root.querySelector('.chat-log');
    if (log) log.scrollTop = log.scrollHeight;
  }

  async function startOnlineMatch({ url, deck, join, statusEl, resume = null, queue = false, queueUi = null, isPublic = false, spectatorSeeHands = false, chapter = 'none', spectate = null, nickname = '', password = '' }) {
    rotateOverlayDismissed = false;
    tryFullscreen();
    fxReset();
    fxBaselinePending = true; // 第一份 state 只當音效/動畫基準
    localStorage.setItem('bs_server_url', url);
    const net = new NetClient(url);
    net.spectator = !!spectate; // 觀戰：不操作、不記戰績/重播，可送彈幕/觀戰表情
    net.nicknames = [null, null];
    net.friendIds = [null, null]; // 雙方好友 ID（好友對戰戰績用，批次17）
    net.danmakuOn = danmakuEnabled();
    net.danmakuDraft = '';
    net.danmakuSeq = 0;
    net.danmakuLimiter = createDanmakuRateLimiter();
    document.getElementById('danmaku-layer')?.replaceChildren();
    // 自己的好友 ID 隨建房/加入/配對/重連送給 server 轉交對手記錄戰績。
    const ownFriendId = () => {
      try { return ensureOwnFriendIdentity({ nickname: nickname || loadNickname().name }).id; }
      catch { return ''; }
    };
    net.spectatorCount = 0;
    net.roomCode = resume?.code || join || spectate;
    net.lastState = null;
    net.playerIndex = resume?.playerIndex ?? (join ? 1 : 0);
    net.intentionalClose = false;
    // 戰績紀錄識別：recordId 跟著 session 存，斷線重連／重開頁面回到同一場
    // 都用同一個 id，addMatchRecord 以 id 去重，不會重複記錄同一場。
    // 對手牌組資訊伺服器只在對局結束才傳（deckMeta），開局不偷看。
    net.recordId = resume?.recordId || makeMatchRecordId('online');
    // 排位：只有隨機配對（queue）或其斷線重連接回的場次計段位分；
    // 房號房/觀戰/再戰不計（防互刷分）。rankOutcome 結算後顯示於結束橫幅。
    net.ranked = !!queue || !!resume?.ranked;
    net.rankOutcome = null;
    net.opponentRating = null;
    if (deck) preloadDeckArt([deck], db); // 線上先預載自己牌組卡圖
    net.myDeckName = deck?.name || resume?.myDeckName || null;
    net.myDeckId = deck?.id || resume?.myDeckId || null;
    net.myDeckColor = deck ? deckColorOf(deck) : (resume?.myDeckColor || null);
    net.myDeckKind = deck ? deckKindOf(deck) : (resume?.myDeckKind || null);
    net.deckMeta = null; // 伺服器在對局結束才送雙方牌組資訊（防開局偷看對手牌組）
    net.recorded = false;
    net.connStatus = null; // 連線狀態橫幅：reconnecting/reconnected/failed/opponent-*
    net.connDetail = {};
    net.rematchState = 'idle'; // idle|waiting|requested|declined
    net.chatLog = []; // 只存本場訊息（上限 50），重連不重播舊訊息
    net.chatDedup = createRoomChatDedup(); // 批次67：room_ id 去重
    net.chatDraft = '';
    net.chatMuted = localStorage.getItem('bs_chat_muted') === '1';
    // 重播記錄：只記 client 收到的 state/recentLog（對手手牌本來就沒收到，
    // 快照也只存張數）。重開頁面接回（resume）時開頭缺漏，標 partial；
    // 同頁自動重連記錄器還在，但斷線期間超過 recentLog 視窗的事件會缺漏。
    net.replay = createReplayRecorder({
      id: net.recordId,
      mode: 'online',
      myIndex: net.playerIndex,
      deckNames: [null, null],
      partial: !!resume,
    });
    const syncReplayMeta = () => {
      net.replay.meta.myIndex = net.playerIndex;
      net.replay.meta.deckNames = [null, null];
      net.replay.meta.deckNames[net.playerIndex] = net.myDeckName;
    };
    syncReplayMeta();
    const saveSession = (code, token, playerIndex) => {
      net.token = token;
      localStorage.setItem('bs_online_session', JSON.stringify({
        url, code, token, playerIndex, recordId: net.recordId, myDeckName: net.myDeckName,
        myDeckId: net.myDeckId, myDeckColor: net.myDeckColor, myDeckKind: net.myDeckKind,
        ranked: !!net.ranked,
      }));
    };
    // 連線狀態橫幅：更新狀態＋（對局中）重畫盤面讓橫幅即時出現/消失；
    // 還在設定頁等待時同步寫進 statusEl。ok 類橫幅可自動消失。
    let connClearTimer = null;
    const setConn = (status, detail = {}, { clearAfterMs = 0 } = {}) => {
      net.connStatus = status;
      net.connDetail = detail;
      clearTimeout(connClearTimer);
      if (clearAfterMs > 0) {
        connClearTimer = setTimeout(() => {
          if (net.connStatus === status) setConn(null);
        }, clearAfterMs);
      }
      const banner = reconnectBanner(status, detail);
      if (banner && statusEl) statusEl.textContent = banner.text;
      if (match?.kind === 'online' && match.net === net && net.lastState) renderBoard();
    };
    const recordOnline = (winnerIndex, endReason) => {
      if (net.recorded) return;
      net.recorded = true;
      // 對手牌組資訊由伺服器在對局結束的 state 附上（deckMeta）；
      // 對手未結束就離開時沒有，對手欄位留 null（分析歸未知）。
      const meta = net.deckMeta || {};
      const deckNames = Array.isArray(meta.deckNames) ? [...meta.deckNames] : [null, null];
      const deckIds = Array.isArray(meta.deckIds) ? [...meta.deckIds] : [null, null];
      const deckColors = Array.isArray(meta.deckColors) ? [...meta.deckColors] : [null, null];
      const deckKinds = Array.isArray(meta.deckKinds) ? [...meta.deckKinds] : [null, null];
      if (!deckNames[net.playerIndex]) deckNames[net.playerIndex] = net.myDeckName;
      if (!deckIds[net.playerIndex]) deckIds[net.playerIndex] = net.myDeckId;
      if (!deckColors[net.playerIndex]) deckColors[net.playerIndex] = net.myDeckColor;
      if (!deckKinds[net.playerIndex]) deckKinds[net.playerIndex] = net.myDeckKind;
      // 排位結算先算（matchId 去重），戰績帶 ranked/ratingDelta 供
      // 全域榜上報附近期排位摘要驗證一致性（批次23）。
      let rankOutcome = null;
      if (net.ranked && !net.spectator) {
        rankOutcome = applyRankResult({
          matchId: net.recordId,
          result: winnerIndex === net.playerIndex ? 'win' : 'loss',
        });
        net.rankOutcome = rankOutcome;
        if (rankOutcome.applied) recordSeasonRating({ rating: rankOutcome.after });
      }
      addMatchRecord({
        id: net.recordId,
        mode: 'online',
        ranked: !!net.ranked,
        ratingDelta: rankOutcome?.applied ? rankOutcome.delta : null,
        ratingAfter: rankOutcome?.applied ? rankOutcome.after : null,
        winnerIndex,
        myIndex: net.playerIndex,
        deckNames,
        deckIds,
        deckColors,
        deckKinds,
        firstPlayerIndex: meta.firstPlayerIndex === 1 ? 1 : 0,
        turns: net.lastState?.turnNumber ?? null,
        endReason,
        opponentNickname: net.nicknames?.[net.playerIndex === 0 ? 1 : 0] || null,
        opponentFriendId: net.friendIds?.[net.playerIndex === 0 ? 1 : 0] || null,
        // 批次21 本機排行榜：配對時已知的對手段位分（房號房通常 null）
        opponentRating: net.opponentRating ?? null,
      });
      // 對手棄權（opponent-left）也存重播：最後 frame 是離開前的盤面，
      // 勝者由 endReason/winner 標示。自己中途離開不走到這裡、不存
      // （排位場例外：settleRankedLeave 以敗場結算，見下）。
      saveReplay(net.replay?.finalize({ winner: winnerIndex, endReason }));
    };
    // 排位場中途離開＝敗場（防打輸就跳掉躲扣分）；尚未開局/已結束不結算。
    net.settleRankedLeave = () => {
      if (!net.ranked || net.spectator || net.recorded) return;
      if (!net.lastState || net.lastState.winner !== null) return;
      recordOnline(net.playerIndex === 0 ? 1 : 0, 'left');
    };
    await net.connect();
    net.on('error', (m) => showBattleToast('伺服器錯誤：' + m.message));
    const syncNames = (m) => {
      if (m.deckMeta && typeof m.deckMeta === 'object') net.deckMeta = m.deckMeta;
      if (Array.isArray(m.nicknames)) net.nicknames = m.nicknames;
      if (Array.isArray(m.friendIds)) net.friendIds = m.friendIds;
      if (Number.isInteger(m.spectatorCount)) net.spectatorCount = m.spectatorCount;
      if (Number.isInteger(m.count)) net.spectatorCount = m.count;
    };
    net.on('room_created', (m) => {
      syncNames(m);
      net.roomCode = m.code;
      net.playerIndex = m.playerIndex;
      syncReplayMeta();
      saveSession(m.code, m.token, m.playerIndex);
      waitingRoomCode = m.code;
      statusEl.className = 'deck-status ok';
      statusEl.innerHTML = `房間已建立，房號：<strong>${escHtml(m.code)}</strong>（等待對手加入…）
        <button id="copy-invite-btn" type="button">🔗 複製邀請連結</button>
        <span class="hint-small">把連結傳給朋友，點開選好牌組就能加入。</span>`;
      statusEl.querySelector('#copy-invite-btn').onclick = (e) => copyInviteLink(m.code, e.currentTarget);
    });
    net.on('joined', (m) => {
      syncNames(m);
      net.roomCode = m.code;
      net.playerIndex = m.playerIndex;
      syncReplayMeta();
      saveSession(m.code, m.token, m.playerIndex);
    });
    net.on('rejoined', (m) => {
      syncNames(m);
      net.roomCode = m.code;
      net.playerIndex = m.playerIndex;
      syncReplayMeta();
      if (net.replay.frames.length) net.replay.partial = true; // 斷線期間事件可能缺漏
      fxBaselinePending = true; // 重連後第一份 state 不重播斷線期間的舊事件
      setConn('reconnected', {}, { clearAfterMs: 4000 });
    });
    let queueTimer = null;
    const stopQueueUi = () => {
      if (queueTimer) clearInterval(queueTimer);
      queueTimer = null;
      if (queueUi?.panel) queueUi.panel.hidden = true;
    };
    net.on('queue_joined', (m) => {
      const startedAt = Date.now();
      if (queueUi?.panel) queueUi.panel.hidden = false;
      if (queueUi?.queueBtn) queueUi.queueBtn.disabled = true; // 等待中不可重複排
      const tick = () => {
        const sec = Math.floor((Date.now() - startedAt) / 1000);
        const st = queueWaitState(sec, {
          formatLabel: FORMATS[m.format]?.label || m.format,
          tier: m.tier || '', rating: m.rating ?? '', position: m.position,
        });
        if (queueUi?.text) queueUi.text.textContent = st.text;
        if (queueUi?.aiBtn) queueUi.aiBtn.hidden = !st.longWait;
        statusEl.textContent = st.statusText;
      };
      tick();
      queueTimer = setInterval(tick, 1000);
      const leaveQueue = (after) => {
        stopQueueUi();
        if (queueUi?.queueBtn) queueUi.queueBtn.disabled = false;
        net.intentionalClose = true;
        net.queueLeave();
        net.ws?.close();
        after?.();
      };
      if (queueUi?.cancelBtn) {
        queueUi.cancelBtn.onclick = () => leaveQueue(() => {
          statusEl.textContent = '已取消配對。';
          queueUi.onCancelled?.();
        });
      }
      if (queueUi?.aiBtn) {
        queueUi.aiBtn.onclick = () => leaveQueue(() => queueUi.onToAi?.());
      }
    });
    // 批次52：伺服器確認離佇列/連線中斷時清等待面板，不殘留假等待。
    net.on('queue_left', () => {
      stopQueueUi();
      if (queueUi?.queueBtn) queueUi.queueBtn.disabled = false;
    });
    net.on('close', () => {
      if (queueTimer) {
        stopQueueUi();
        if (queueUi?.queueBtn) queueUi.queueBtn.disabled = false;
        if (!net.intentionalClose) statusEl.textContent = '配對連線中斷，已離開佇列，可重新配對。';
      }
    });
    net.on('match_found', (m) => {
      stopQueueUi();
      net.roomCode = m.code;
      net.playerIndex = m.playerIndex;
      net.ranked = m.ranked !== false;
      if (Array.isArray(m.ratings)) {
        net.opponentRating = m.ratings[net.playerIndex === 0 ? 1 : 0];
      }
      syncReplayMeta();
      saveSession(m.code, m.token, m.playerIndex);
      statusEl.textContent = net.opponentRating !== null && net.opponentRating !== undefined
        ? `🎉 配對成功（對手 ${rankTierFor(net.opponentRating).label} ${net.opponentRating} 分），遊戲開始！`
        : '🎉 配對成功，遊戲開始！';
    });
    const pushChat = (entry) => {
      // 批次67：同 id 重複廣播/重連重播只收一次，未讀與彈幕不重複。
      if (net.chatDedup && !net.chatDedup.accept(entry)) return false;
      if (!net.chatOpen) net.chatUnread = (net.chatUnread || 0) + 1;
      net.chatLog.push(entry);
      if (net.chatLog.length > 50) net.chatLog.splice(0, net.chatLog.length - 50);
      if (match?.kind === 'online' && match.net === net) renderBoard();
      return true;
    };
    net.on('chat', (m) => pushChat({ id: m.id || '', from: m.from, text: String(m.text ?? ''), fromNickname: m.fromNickname || '' }));
    net.on('emote', (m) => {
      const added = pushChat({ id: m.id || '', from: m.from, text: String(m.label ?? ''), emote: true, icon: m.icon || '', fromNickname: m.fromNickname || '' });
      if (added && !net.chatMuted) {
        showDanmaku(net, {
          text: String(m.label ?? ''), icon: m.icon || '',
          nickname: m.fromNickname || '對手', kind: 'emote',
        });
      }
    });
    // 觀戰彈幕/表情廣播（批次17）：漂浮顯示＋進聊天紀錄；自己送的也走
    // 這條回來才顯示（server 廣播含送出者）。
    net.on('danmaku', (m) => {
      if (pushChat({ id: m.id || '', from: null, text: String(m.text ?? ''), fromNickname: m.fromNickname || '觀戰者' })) {
        showDanmaku(net, { text: String(m.text ?? ''), nickname: m.fromNickname || '觀戰者', kind: 'danmaku' });
      }
    });
    net.on('spectator_emote', (m) => {
      if (!pushChat({ id: m.id || '', from: null, text: String(m.label ?? ''), emote: true, icon: m.icon || '', fromNickname: m.fromNickname || '觀戰者' })) return;
      showDanmaku(net, {
        text: String(m.label ?? ''), icon: m.icon || '',
        nickname: m.fromNickname || '觀戰者', kind: 'emote',
      });
    });
    net.on('opponent_joined', (m) => {
      waitingRoomCode = null;
      syncNames(m);
      statusEl.textContent = `對手${net.nicknames[1] ? `「${net.nicknames[1]}」` : ''}已加入，遊戲開始！`;
    });
    // 觀戰事件：加入（可能還沒開局，先顯示等待盤面訊息）、人數變化、房間關閉。
    net.on('spectator_joined', (m) => {
      syncNames(m);
      net.roomCode = m.code;
      match = { kind: 'online', net, lastProgressAt: Date.now(), progressSig: null, stuckHint: false }; startAiWatchdog(); // 批次46 線上卡住提示
      if (statusEl) statusEl.textContent = m.started
        ? `👀 觀戰中：${net.nicknames[0] || '玩家1'} vs ${net.nicknames[1] || '玩家2'}（唯讀）`
        : `👀 已加入觀戰房 ${m.code}，等待對局開始…（唯讀）`;
      if (!net.lastState) {
        root.innerHTML = `<p class="hint">👀 觀戰房 ${escHtml(m.code)}：等待雙方開局…房主 ${escHtml(net.nicknames[0] || '（未設定暱稱）')}。雙方手牌隱藏；開局後可送彈幕/觀戰表情。</p>
          <button id="spectate-quit-btn" type="button">離開觀戰</button>`;
        root.querySelector('#spectate-quit-btn').onclick = () => {
          document.getElementById('danmaku-layer')?.replaceChildren();
          net.intentionalClose = true;
          net.leaveSpectate();
          net.ws?.close();
          renderSetup();
        };
      }
    });
    net.on('spectator_count', (m) => {
      syncNames(m);
      if (match?.kind === 'online' && match.net === net && net.lastState) renderBoard();
    });
    net.on('spectator_rematch', (m) => {
      syncNames(m);
      fxBaselinePending = true; // 再戰新局第一份 state 只當基準
      net.chatLog = [];
      net.chatDedup?.reset(); // 批次67：新局 id 重新計
    });
    net.on('room_closed', () => {
      if (!net.spectator) return;
      net.intentionalClose = true;
      renderSetup();
      const st = root.querySelector('#online-status');
      if (st) st.textContent = '👀 房間已關閉，觀戰結束。可以觀戰其他公開房，或自己開一場。';
    });
    net.on('opponent_disconnected', (m) => {
      setConn('opponent-disconnected', { graceMs: m.graceMs });
    });
    net.on('opponent_reconnected', () => {
      setConn('opponent-reconnected', {}, { clearAfterMs: 4000 });
    });
    // 再戰一場協定：waiting=我已邀請、requested=對手邀請我、declined=被婉拒、
    // started=雙方同意開新局（server 交換先後攻，playerIndex/token 更新）。
    net.on('rematch_waiting', () => {
      net.rematchState = 'waiting';
      if (match?.kind === 'online' && match.net === net) renderBoard();
    });
    net.on('rematch_requested', () => {
      net.rematchState = 'requested';
      if (match?.kind === 'online' && match.net === net) renderBoard();
    });
    net.on('rematch_declined', (m) => {
      net.rematchState = m?.reason === 'timeout' ? 'timeout' : 'declined';
      if (match?.kind === 'online' && match.net === net) renderBoard();
    });
    net.on('rematch_started', (m) => {
      syncNames(m);
      net.roomCode = m.code;
      net.playerIndex = m.playerIndex;
      saveSession(m.code, m.token, m.playerIndex);
      // 新的一場：戰績/重播重新計，舊場已在結束時記錄完畢。
      net.recordId = makeMatchRecordId('online');
      net.recorded = false;
      net.deckMeta = null; // 新局結束時伺服器會再送（先後攻已交換）
      net.ranked = false; // 再戰一場不計段位分（防同對手互刷）
      net.rankOutcome = null;
      net.rematchState = 'idle';
      net.lastAutoKey = null;
      net.replay = createReplayRecorder({
        id: net.recordId, mode: 'online', myIndex: net.playerIndex, deckNames: [null, null],
      });
      syncReplayMeta();
      fxBaselinePending = true; // 新局第一份 state 只當音效/動畫基準
      setConn(null);
      if (statusEl) statusEl.textContent = '🔁 再戰一場，遊戲開始！';
      // 不在此重畫：緊接著的 state 才是新局盤面（避免舊盤面左右翻轉閃爍）
    });
    net.on('opponent_left', () => {
      if (net.spectator) return;
      localStorage.removeItem('bs_online_session');
      // 對局已開始才算勝負：對手離開＝棄權，本機玩家獲勝；
      // 若勝負已判定（state 先到）則記實際勝者，recorded/id 去重防重複。
      // 尚未開局（等待加入時對手離開）lastState 為 null，不記錄。
      if (net.lastState) {
        if (net.lastState.winner !== null) recordOnline(net.lastState.winner, 'game-end');
        else recordOnline(net.playerIndex, 'opponent-left');
      }
      renderSetup();
      const st = root.querySelector('#online-status');
      if (st) st.textContent = '🏁 對手已離開，對局結束（戰績已記錄）。可以按隨機對戰再配一場，或建立房號房邀朋友。';
    });
    net.on('close', async () => {
      if (net.intentionalClose || net.spectator || !net.token) return;
      // 自動重連：最多 5 次，間隔遞增；橫幅即時顯示第幾次嘗試。
      for (let attempt = 1; attempt <= 5; attempt++) {
        setConn('reconnecting', { attempt, maxAttempts: 5 });
        await new Promise((r) => setTimeout(r, attempt * 2000));
        if (net.intentionalClose) return;
        try {
          await net.connect();
          net.rejoinRoom(net.roomCode, net.token, nickname, ownFriendId());
          return; // 成功後由 rejoined 事件切成「已重連」橫幅
        } catch { /* 繼續重試 */ }
      }
      setConn('failed');
    });
    net.on('state', (m) => {
      syncNames(m);
      if (fxBaselinePending) {
        fxReset();
        fxBaselinePending = false;
      }
      net.lastState = m.state;
      preloadStateArt(m.state, db); // 對手新出現的卡圖背景補載（去重、只載一次）
      if (!net.spectator) net.replay?.captureOnline(m.state); // 先記 frame（含結束盤面）再存檔
      if (!net.spectator && m.state.winner !== null) {
        const surrendered = (m.state.recentLog || []).some((e) => e.type === 'surrender');
        recordOnline(m.state.winner, surrendered ? 'surrender' : 'game-end');
      }
      match = { kind: 'online', net, lastProgressAt: Date.now(), progressSig: null, stuckHint: false }; startAiWatchdog(); // 批次46 線上卡住提示
      selectionMode = null;
      // 線上自動步驟：輪到我且在自動步驟就送 next-step（每步只送一次）。
      const st = m.state;
      const autoKey = `${st.turnNumber}-${st.step}-${st.activePlayerIndex}`;
      if (!net.spectator && shouldAutoAdvance({
        step: st.step, isMyTurn: st.activePlayerIndex === net.playerIndex,
        pendingAttack: st.pendingAttack, pendingEffectChoice: st.pendingEffectChoice,
        pendingBurstMine: st.pendingBurstHint && st.pendingBurstHint.ownerIdx === net.playerIndex,
        pendingBurst: st.pendingBurstHint,
        pendingFirstPlayer: st.pendingFirstPlayer,
        pendingMulligan: st.pendingMulligan,
        winner: st.winner, autoEnabled: autoStepsOn(),
      }) && net.lastAutoKey !== autoKey) {
        net.lastAutoKey = autoKey;
        net.autoMsg = '⏩ ' + (AUTO_STEP_MESSAGES[st.step] || '自動進行');
        net.action('next-step');
      }
      renderBoard();
    });
    if (resume) {
      net.token = resume.token;
      net.rejoinRoom(resume.code, resume.token, nickname || loadNickname().name, ownFriendId());
    } else if (spectate) net.spectateRoom(spectate, nickname, password); // 觀戰密碼房須密碼（批次24）
    else if (queue) net.queueJoin(deck, nickname, loadRank().rating, ownFriendId());
    else if (join) net.joinRoom(join, deck, nickname, ownFriendId(), password);
    else net.createRoom(deck, { isPublic, spectatorSeeHands, chapter, nickname, friendId: ownFriendId(), password });
  }

  function openCardZoom(card) {
    if (!card) return;
    document.querySelector('.card-zoom-overlay')?.remove();
    const overlay = document.createElement('div');
    overlay.className = 'card-zoom-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', `${card.nameZh || card.name} 效果`);
    overlay.innerHTML = `<div class="card-zoom-panel">
      ${cardArtHtml(card)}
      <div class="card-zoom-name">${escHtml(card.nameZh || card.name)}</div>
      ${card.nameZh && card.nameZh !== card.name ? `<div class="card-zoom-jpname">${escHtml(card.name)}</div>` : ''}
      <div class="card-zoom-meta">費用 ${card.cost}${card.bp != null ? ` ・ BP ${card.bp}` : ''} ・ 點任何地方關閉</div>
      <div class="card-zoom-text">${(() => { const st = lastBoardState; const segPlan = effectTextSegments(card.textZh || card.text || '', st ? { isMyTurn: st.activePlayerIndex === lastBoardViewer, isMyTurnMain: st.activePlayerIndex === lastBoardViewer && ['main', 'main2'].includes(st.step), isMyAttackStep: st.activePlayerIndex === lastBoardViewer && st.step === 'attack', pendingAttack: !!st.pendingAttack, isFlashPriority: !!st.pendingAttack, burstPending: !!st.pendingBurstHint } : {}); return segPlan.segments.length ? segPlan.segments.map((seg) => `<p class="${seg.className}">${seg.label ? `<span class="effect-seg-label">${escHtml(seg.label)}</span>` : ''}${escHtml(seg.text)}</p>`).join('') : '（沒有效果文字）'; })()}</div>
      <button type="button" class="card-zoom-close">關閉</button>
    </div>`;
    overlay.addEventListener('click', () => overlay.remove());
    overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') overlay.remove(); });
    document.body.appendChild(overlay);
    overlay.querySelector('.card-zoom-close')?.focus?.();
  }

  // 批次28：棄牌區內容檢視（雙方皆可看，公開資訊）。
  function openTrashViewer(owner) {
    document.querySelector('.trash-view-overlay')?.remove();
    const st = lastBoardState; if (!st) return;
    const idx = owner === 'me' ? lastBoardViewer : (lastBoardViewer === 0 ? 1 : 0);
    const p = st.players[idx];
    const names = (p.cardTrash || []).map((id) => safeCard(db,id)?.nameZh || safeCard(db,id)?.name || id);
    const canPlayFromTrash = (id) => /トラッシュにあるこのカードは[^。]{0,60}使用できる/.test(safeCard(db,id)?.text || '');
    const overlay = document.createElement('div');
    overlay.className = 'trash-view-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-label', '棄牌區內容');
    const plan = trashZonePeekPlan({ mine: owner === 'me', count: names.length, coreTrash: p.coreTrash });
    overlay.innerHTML = `<div class="trash-view-panel">
      <h3>${escHtml(plan.title)}</h3>
      ${names.length ? `<ol class="trash-view-list">${names.map((n, i) => `<li><button type="button" class="trash-card-btn" data-card-id="${escHtml(p.cardTrash[i])}" aria-label="看 ${escHtml(n)} 的效果">${escHtml(n)} 🔍</button>${owner === 'me' && canPlayFromTrash(p.cardTrash[i]) ? ` <button type="button" class="trash-play-btn" data-index="${i}">從棄卻區使用</button>` : ''}</li>`).join('')}</ol><p class="hint-small">${escHtml(plan.hintText)}</p>` : `<p>${escHtml(plan.emptyText)}</p>`}
      <button type="button" class="trash-view-close">關閉</button></div>`;
    overlay.addEventListener('click', (e) => {
      const cardBtn = e.target.closest('.trash-card-btn');
      if (cardBtn) { openCardZoom(safeCard(db,cardBtn.dataset.cardId)); return; }
      const playBtn = e.target.closest('.trash-play-btn');
      if (playBtn) { overlay.remove(); lastBoardCallbacks?.onPlayFromZone?.('trash', Number(playBtn.dataset.index)); return; }
      if (e.target === overlay || e.target.closest('.trash-view-close')) overlay.remove();
    });
    overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') overlay.remove(); });
    document.body.appendChild(overlay);
    overlay.querySelector('.trash-view-close')?.focus?.();
  }

  // 批次89：核心消滅自製確認對話框（不用原生 confirm）。
  // 取消預設聚焦、點背景/Esc 都取消，危險鈕紅色大按鈕。
  function openCoreVanishDialog(confirmText, onConfirm) {
    document.querySelector('.core-vanish-overlay')?.remove();
    const plan = coreVanishDialogPlan({ confirmText });
    const overlay = document.createElement('div');
    overlay.className = 'core-vanish-overlay';
    overlay.setAttribute('role', plan.role);
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', plan.title);
    overlay.innerHTML = `<div class="core-vanish-panel">
      <h3>${escHtml(plan.title)}</h3>
      <p>${escHtml(plan.body)}</p>
      <div class="core-vanish-actions">
        <button type="button" class="core-vanish-cancel">${escHtml(plan.cancelLabel)}</button>
        <button type="button" class="core-vanish-confirm">${escHtml(plan.confirmLabel)}</button>
      </div></div>`;
    overlay.addEventListener('click', (e) => {
      if (e.target.closest('.core-vanish-confirm')) { overlay.remove(); onConfirm?.(); return; }
      if (e.target === overlay || e.target.closest('.core-vanish-cancel')) overlay.remove();
    });
    overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') overlay.remove(); });
    document.body.appendChild(overlay);
    overlay.querySelector('.core-vanish-cancel')?.focus?.();
  }
  // 批次89：點爆發區看自己埋伏卡；對手/觀戰只顯示覆蓋保密。
  function openBurstPeek(owner) {
    document.querySelector('.burst-peek-overlay')?.remove();
    const st = lastBoardState; if (!st) return;
    const idx = owner === 'me' ? lastBoardViewer : (lastBoardViewer === 0 ? 1 : 0);
    const p = st.players[idx];
    const plan = burstPeekPlan({ mine: owner === 'me', spectator: !!st.spectating,
      count: p.burstZoneCount || 0,
      cards: (p.burstZoneCards || []).map((b) => ({ ...b,
        name: safeCard(db, b.cardId)?.nameZh || safeCard(db, b.cardId)?.name })) });
    const overlay = document.createElement('div');
    overlay.className = 'burst-peek-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', plan.title);
    overlay.innerHTML = `<div class="burst-peek-panel">
      <h3>${escHtml(plan.title)}（${plan.count} 張）</h3>
      ${plan.canPeek && plan.entries.length
        ? `<ol class="burst-peek-list">${plan.entries.map((c) => `<li><button type="button" class="burst-peek-card-btn" data-card-id="${escHtml(c.cardId)}" aria-label="看 ${escHtml(c.name)} 的效果">💥 ${escHtml(c.name)} 🔍</button></li>`).join('')}</ol><p class="hint-small">${escHtml(plan.hintText)}</p>`
        : `<p>${escHtml(plan.count ? plan.hiddenText : plan.emptyText)}</p>`}
      <button type="button" class="burst-peek-close">關閉</button></div>`;
    overlay.addEventListener('click', (e) => {
      const cardBtn = e.target.closest('.burst-peek-card-btn');
      if (cardBtn) { openCardZoom(safeCard(db, cardBtn.dataset.cardId)); return; }
      if (e.target === overlay || e.target.closest('.burst-peek-close')) overlay.remove();
    });
    overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') overlay.remove(); });
    document.body.appendChild(overlay);
    overlay.querySelector('.burst-peek-close')?.focus?.();
  }

  // 批次90：生命區點看說明（怎麼扣、歸零輸、不是可用核心）。
  function openLifeInfo(owner) {
    document.querySelector('.life-info-overlay')?.remove();
    const st = lastBoardState; if (!st) return;
    const idx = owner === 'me' ? lastBoardViewer : (lastBoardViewer === 0 ? 1 : 0);
    const plan = lifeZoneInfoPlan({ mine: owner === 'me', life: st.players[idx].life });
    const overlay = document.createElement('div');
    overlay.className = 'life-info-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', plan.title);
    overlay.innerHTML = `<div class="life-info-panel">
      <h3>${escHtml(plan.title)}</h3>
      <ul class="life-info-list">${plan.lines.map((l) => `<li>${escHtml(l)}</li>`).join('')}</ul>
      <p class="hint-small">${escHtml(plan.hintText)}</p>
      <button type="button" class="life-info-close">關閉</button></div>`;
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay || e.target.closest('.life-info-close')) overlay.remove();
    });
    overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') overlay.remove(); });
    document.body.appendChild(overlay);
    overlay.querySelector('.life-info-close')?.focus?.();
  }

  // 批次91：儲備/牌庫區點看說明（與生命說明共用面板樣式）。
  function openZoneInfoPanel(plan, kind) {
    document.querySelector(`.${kind}-info-overlay`)?.remove();
    const overlay = document.createElement('div');
    overlay.className = `${kind}-info-overlay zone-info-overlay`;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', plan.title);
    overlay.innerHTML = `<div class="${kind}-info-panel zone-info-panel">
      <h3>${escHtml(plan.title)}</h3>
      <ul class="zone-info-list">${plan.lines.map((l) => `<li>${escHtml(l)}</li>`).join('')}</ul>
      <p class="hint-small">${escHtml(plan.hintText)}</p>
      <button type="button" class="zone-info-close">關閉</button></div>`;
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay || e.target.closest('.zone-info-close')) overlay.remove();
    });
    overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') overlay.remove(); });
    document.body.appendChild(overlay);
    overlay.querySelector('.zone-info-close')?.focus?.();
  }
  function openReserveInfo(owner) {
    const st = lastBoardState; if (!st) return;
    const idx = owner === 'me' ? lastBoardViewer : (lastBoardViewer === 0 ? 1 : 0);
    const p = st.players[idx];
    const holder = p.field.find((c) => c.soulCore);
    openZoneInfoPanel(reserveZoneInfoPlan({ mine: owner === 'me', reserve: p.reserve,
      soulLocation: p.soulCoreLocation || (p.soulCoreInReserve === false ? 'field' : 'reserve'),
      holderName: holder ? (safeCard(db, holder.cardId)?.nameZh || safeCard(db, holder.cardId)?.name) : '' }), 'reserve');
  }
  function openDeckInfo(owner) {
    const st = lastBoardState; if (!st) return;
    const idx = owner === 'me' ? lastBoardViewer : (lastBoardViewer === 0 ? 1 : 0);
    openZoneInfoPanel(deckZoneInfoPlan({ mine: owner === 'me',
      count: st.players[idx].deckCount }), 'deck');
  }

  // 批次28：規則速查（八步驟能做什麼＋盤面資訊位置，資料源 rulesAudit.js）。
  function openRulesQuickRef() {
    document.querySelector('.rules-quick-overlay')?.remove();
    const overlay = document.createElement('div');
    overlay.className = 'rules-quick-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-label', '規則速查');
    overlay.innerHTML = `<div class="rules-quick-panel">
      <h3>📜 規則速查：八步驟能做什麼</h3>
      <label class="rules-quick-search-label">搜尋規則 <input type="search" class="rules-quick-search" placeholder="如：魂核心、攔截、爆發、Flash" aria-label="搜尋規則速查" /></label>
      <p class="hint-small rules-quick-summary" role="status" aria-live="polite"></p>
      <div class="rules-quick-body"></div>
      <section class="rules-quick-step"><h4>盤面資訊在哪看</h4>
        <ul>${BOARD_INFO_AUDIT.map((b) => `<li><strong>${escHtml(b.info)}</strong>：${escHtml(b.where)}</li>`).join('')}</ul>
      </section>
      <button type="button" class="rules-quick-close">關閉</button></div>`;
    const searchInput = overlay.querySelector('.rules-quick-search');
    const summaryEl = overlay.querySelector('.rules-quick-summary');
    const bodyEl = overlay.querySelector('.rules-quick-body');
    const renderRules = () => {
      const filtered = filterRulesAudit(STEP_ACTION_AUDIT, searchInput.value);
      summaryEl.textContent = rulesSearchSummary(searchInput.value, filtered, STEP_ACTION_AUDIT);
      bodyEl.innerHTML = filtered.length ? filtered.map((st) => `<section class="rules-quick-step">
        <h4>${escHtml(st.label)}</h4><p class="hint-small">${escHtml(st.auto)}</p>
        <ul>${st.actions.map((a) => `<li><strong>${escHtml(a.name)}</strong>：${escHtml(a.ui)}</li>`).join('')}</ul>
      </section>`).join('') : '<p class="hint-small">沒有符合的步驟，清除搜尋可看全部八步驟。</p>';
    };
    searchInput.addEventListener('input', renderRules);
    renderRules();
    overlay.addEventListener('click', (e) => { if (e.target === overlay || e.target.closest('.rules-quick-close')) overlay.remove(); });
    overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') overlay.remove(); });
    document.body.appendChild(overlay);
    searchInput.focus();
  }

  // 批次38：付費來源點選式面板（取代 prompt 輸入）。儲備不足時逐張
  // 點 +/- 指定場上來源顆數，湊滿所需才可確認；也可自動選擇或取消。
  // 回傳 Promise<null=自動|false=取消|[{uid,count}]>，引擎/伺服器再驗證。
  function promptPaySources(me, card) {
    if (!me || !card) return Promise.resolve(null);
    const parts = playCostParts(card, me); // 批次54：含同色折抵，舊版用未折抵費用誤判不足
    const total = parts.total;
    const need = total - (me.reserve || 0);
    const breakdown = payBreakdown({ cost: card.cost || 0, alleviation: parts.alleviation, minCores: parts.minCores, reserve: me.reserve || 0 });
    if (need <= 0) return Promise.resolve(null);
    const sources = (me.field || [])
      .map((c) => {
        const sc = safeCard(db,c.cardId);
        const keep = sc.bpLevels?.[0]?.cores || 1;
        return { c, excess: Math.max(0, (c.cores || []).length - keep), picked: 0 };
      })
      .filter((x) => x.excess > 0 && !x.c.standby);
    if (!sources.length) return Promise.resolve(null);
    return new Promise((resolve) => {
      document.querySelector('.pay-source-overlay')?.remove();
      const overlay = document.createElement('div');
      overlay.className = 'pay-source-overlay';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-label', '選擇付費來源');
      const render = () => {
        const pickedTotal = sources.reduce((sum, x) => sum + x.picked, 0);
        overlay.innerHTML = `<div class="pay-source-panel">
          <h3>◆ 選擇付費來源</h3>
          <p>${escHtml(breakdown.text)}（已選 ${pickedTotal}/${need}）。點 +/- 指定每張卡出幾顆（保留最低 Lv 核心）。</p>
          ${sources.map((x, j) => `<div class="pay-source-row">
            <span class="pay-source-name">${escHtml(safeCard(db,x.c.cardId).nameZh || safeCard(db,x.c.cardId).name)}（可付 ${x.excess}）<span class="pay-source-pips" role="img" aria-label="已選 ${x.picked} 顆，共可付 ${x.excess} 顆">${Array.from({ length: x.excess }, (_, i) => `<span class="core-pip core-pip--core${i < x.picked ? ' core-pip--picked' : ''}"></span>`).join('')}</span></span>
            <button type="button" class="pay-source-btn" data-j="${j}" data-d="-1" ${x.picked <= 0 ? 'disabled' : ''} aria-label="減少">−</button>
            <span class="pay-source-count">${x.picked}</span>
            <button type="button" class="pay-source-btn" data-j="${j}" data-d="1" ${x.picked >= x.excess || pickedTotal >= need ? 'disabled' : ''} aria-label="增加">＋</button>
          </div>`).join('')}
          <div class="pay-source-actions">
            <button type="button" class="pay-source-confirm" ${pickedTotal !== need ? 'disabled' : ''}>確認打出</button>
            <button type="button" class="pay-source-auto">自動選擇</button>
            <button type="button" class="pay-source-cancel">取消</button>
          </div></div>`;
        overlay.querySelectorAll('.pay-source-btn').forEach((b) => b.addEventListener('click', () => {
          const x = sources[Number(b.dataset.j)];
          x.picked = Math.min(x.excess, Math.max(0, x.picked + Number(b.dataset.d)));
          render();
        }));
        overlay.querySelector('.pay-source-confirm').addEventListener('click', () => {
          overlay.remove();
          resolve(sources.filter((x) => x.picked > 0).map((x) => ({ uid: x.c.uid, count: x.picked })));
        });
        overlay.querySelector('.pay-source-auto').addEventListener('click', () => { overlay.remove(); resolve(null); });
        overlay.querySelector('.pay-source-cancel').addEventListener('click', () => { overlay.remove(); resolve(false); });
      };
      render();
      document.body.appendChild(overlay);
    });
  }

  function boardHtml(state, ctx, roomCode) {
    lastBoardState = state; lastBoardViewer = ctx.viewer;
    // 批次26：記下診斷上下文，選單「複製診斷資訊」一鍵帶版本/模式/步驟。
    lastBoardDiag = {
      mode: ctx.mode || '', step: state.step, turnNumber: state.turnNumber,
      isMyTurn: state.activePlayerIndex === ctx.viewer, spectator: !!ctx.spectator,
      pending: pendingSummary(state), connStatus: ctx.connStatus || '',
      canAdvance: !!ctx.canAdvance,
    };
    lastBoardDiag.hint = stuckHint({
      mode: ctx.mode, winner: state.winner,
      isMyTurn: state.activePlayerIndex === ctx.viewer,
      canAdvance: !!ctx.canAdvance, pendingAttack: state.pendingAttack,
      pendingEffectMine: !!state.pendingEffectChoice && state.pendingEffectChoice.playerIdx === ctx.viewer,
      pendingBurstMine: !!state.pendingBurstHint && state.pendingBurstHint.ownerIdx === ctx.viewer,
      isFlashPriority: !!ctx.isFlashPriority, isBlockDecision: !!ctx.isBlockDecision,
      connStatus: ctx.connStatus, spectator: !!ctx.spectator,
    });
    const me = state.players[ctx.viewer];
    const opp = state.players[ctx.viewer === 0 ? 1 : 0];
    const openingFlags = openingBoardFlags(state); // 批次69 開局背景不誤導
    const sel = ctx.selectionMode;
    const targetPlan = targetLinkPlan({ pending: state.pendingEffectChoice,
      selectionMode: sel, players: state.players, viewer: ctx.viewer });
    const targetCandidateUids = new Set(targetPlan.candidateUids || []);
    const fx = ctx.fx || null;
    const enterUids = new Set(fx?.diff.newFieldUids || []);
    const isCombatType = (c) => ['spirit', 'ultimate', 'brave'].includes(safeCard(db,c.cardId).type) || !!c.animated; // 批次28：animated Nexus 可攻擊/攔截
    const myAttackers = me.field.filter((c) => isCombatType(c) && !c.exhausted);
    const myBlockers = me.field.filter((c) => isCombatType(c) && !c.exhausted);
    const playableCount = ctx.isMyTurnMain
      ? me.hand.filter((id) => id && playCostTotal(safeCard(db,id), me) <= me.reserve).length : 0;
    // 批次107 Flash 可打張數（手牌 Flash 魔法、儲備付得起）
    const flashPlayableCount = ctx.isFlashPriority
      ? me.hand.filter((id) => { const c = id && safeCard(db,id); return c && c.type === 'magic' && /フラッシュ/.test(c.text || '') && playCostTotal(c, me) <= me.reserve; }).length : 0;
    // 批次115：將自動略過 Flash 時不閃決策面板，改小晶片說明。
    const flashAutoChip = flashAutoChipPlan115({ isFlashPriority: ctx.isFlashPriority, spectator: ctx.spectator,
      autoPassEnabled: ctx.flashPrompt?.autoPassEnabled, autoPassEvenPlayable: ctx.flashPrompt?.autoPassEvenPlayable,
      playableCount: flashPlayableCount });
    // 批次102 離開步驟守門（學 MD 離開階段提案）：還有可打/可攻時先提醒再按才離開，設定可關。
    const leaveGuard = leaveStepGuardPlan102({ enabled: loadAccessibility().leaveStepGuard !== false,
      spectator: !!ctx.spectator, canAdvance: !!ctx.canAdvance,
      isMyTurn: state.activePlayerIndex === ctx.viewer, step: state.step,
      turnNumber: state.turnNumber, playableCount,
      attackerCount: myAttackers.length, pendingAttack: !!state.pendingAttack,
      opening: openingFlags.opening });

    const playerName = (idx) => ctx.playerNames?.[idx]
      || (ctx.spectator ? `玩家${idx + 1}` : idx === ctx.viewer ? '你' : '對手');
    const prompt = ctx.spectator
      ? (state.winner !== null
        ? `👀 觀戰結束：${playerName(state.winner)} 獲勝`
        : `👀 觀戰中（唯讀）：${playerName(state.activePlayerIndex)} 的回合・雙方手牌隱藏・觀戰 ${ctx.spectatorCount || 0} 人`)
      : ctx.hintsOn === false ? null : actionPrompt({
      winner: state.winner, viewer: ctx.viewer, step: state.step,
      isMyTurn: state.activePlayerIndex === ctx.viewer,
      turnNumber: state.turnNumber,
      flashPhase: state.pendingAttack?.flashPhase || null,
      isFlashPriority: ctx.isFlashPriority,
      isBlockDecision: ctx.isBlockDecision,
      pendingAttack: state.pendingAttack,
      pendingEffectChoice: state.pendingEffectChoice,
      pendingEffectChoiceMine: !!state.pendingEffectChoice && state.pendingEffectChoice.playerIdx === ctx.viewer,
      pendingBurstMine: !!state.pendingBurstHint && state.pendingBurstHint.ownerIdx === ctx.viewer,
      playableHandCount: playableCount,
      attackerCount: myAttackers.length,
      blockerCount: myBlockers.length,
    });
    const summary = combatSummary(state.recentLog || [], (id) => safeCard(db,id)?.nameZh || safeCard(db,id)?.name, ctx.viewer);
    const attackerInst = state.pendingAttack
      ? state.players[state.activePlayerIndex].field.find((c) => c.uid === state.pendingAttack.attackerUid) : null;
    const attackerCard = attackerInst ? safeCard(db,attackerInst.cardId) : null;
    const attackerSymbols = attackerCard
      ? (Number.isInteger(attackerCard.symbolCount) ? attackerCard.symbolCount : 1)
        + (attackerInst.bravedWith || []).reduce((n, b) => n + (safeCard(db,b.cardId).symbolCount || 0), 0)
      : 1;

    // 批次83 P0：晶核逐顆顯示（藍寶石一般核＋紅色大顆魂核），
    // 核心移動/可選時高亮，不用猜放了幾顆、哪顆是魂核。
    const corePipsHtml = (plan, selectable) => plan.total
      ? `<div class="fc-core-pips${selectable ? ' fc-core-pips--selectable' : ''}${multiCoreNamePlan({ cores: plan.total, soulCore: plan.soul }).className ? ' ' + multiCoreNamePlan({ cores: plan.total, soulCore: plan.soul }).className : ''}" aria-hidden="true" title="${escHtml(plan.label)}">${plan.pips.map((t) => `<span class="core-pip core-pip--${t}"></span>`).join('')}${plan.overflow ? `<span class="core-pip-overflow">+${plan.overflow}</span>` : ''}</div>`
      : '';
    const renderField = (p, owner) => p.field.map((c) => {
      const card = safeCard(db,c.cardId);
      const selectable = owner === 'me' && sel && ['kourin', 'ultimate', 'directBrave', 'combine', 'soulKourin', 'coreMove'].includes(sel.type) && sel.sourceUid !== c.uid;
      const chosen = sel?.type === 'ultimate' && sel.chosen.includes(c.uid);
      const canAttack = owner === 'me' && ctx.isMyAttackStep && isCombatType(c) && !c.exhausted;
      const canBlock = owner === 'me' && ctx.isBlockDecision && isCombatType(c) && !c.exhausted;
      // 批次72：攔截前 Flash 階段我是防守方時，可攔截精靈先標示
      // 「Flash 後點我攔截」，點下去給提示不開詳情（強制攔截路徑直觀化）。
      const canBlockSoon = owner === 'me' && !ctx.spectator && !!state.pendingAttack
        && state.activePlayerIndex !== ctx.viewer
        && state.pendingAttack.flashPhase === 'preBlock'
        && isCombatType(c) && !c.exhausted;
      // 批次87 登場動畫 class：field-card--enter（自己）/field-card--enter-opp（對手）
      const enterPlan = enterUids.has(c.uid)
        ? summonEnterPlan({ count: enterUids.size, index: [...enterUids].indexOf(c.uid), owner }) : null;
      const fxClass = [
        enterPlan ? enterPlan.className : '',
        fx?.attackerUid === c.uid ? (owner === 'me' ? 'field-card--attack-up' : 'field-card--attack-down') : '',
        fx?.blockerUid === c.uid ? 'field-card--block' : '',
      ].filter(Boolean).join(' ');
      return `<div class="field-card${selectable ? ' field-card--selectable' : ''}${targetCandidateUids.has(c.uid) ? ' field-card--target-candidate' : ''}${chosen ? ' field-card--chosen' : ''}${canAttack ? ' field-card--can-attack' : ''}${canBlock ? ' field-card--can-block' : ''}${canBlockSoon ? ' field-card--can-block-soon' : ''}${c.exhausted ? ' field-card--exhausted' : ''}${fxClass ? ' ' + fxClass : ''}" data-uid="${c.uid}" data-owner="${owner}" data-card-id="${card.id}"${enterPlan ? ` style="animation-delay:${enterPlan.delayMs}ms"` : ''} title="點一下放大看效果" tabindex="0" role="button" aria-label="${escHtml(fieldCardAriaLabel(card, c, { owner, canAttack, canBlock }))}">
        ${cardArtHtml(card, { small: true, eager: true })}
        ${Number.isFinite(Number(card.cost)) ? `<span class="fc-cost109" title="費用 ${card.cost}" aria-hidden="true">${card.cost}</span>` : ''}
        ${enterPlan ? `<span class="fc-enter-ring" aria-hidden="true"></span><span class="fc-enter-label" role="status">${escHtml(enterPlan.label)}</span>` : ''}
        <div class="fc-name" title="${escHtml(card.nameZh || card.name)}">${escHtml(card.nameZh || card.name)}</div>
        ${colorBadgesHtml(card.colors)}
        <div class="fc-badges">${fieldBadgePlan({ ...fieldBadgeText(card, c), exhausted: !!c.exhausted, standby: !!c.standby, soulCore: !!c.soulCore, shinKaihou: c.shinKaihou ?? (/[\[［]Lv2[\]］]\s*《真界放》/.test(`${card.text || ''} ${card.textZh || ''}`) && (c.soulCore || (c.cores || []).length >= (card.bpLevels?.find((l) => l.lv === 2)?.cores || 99))) }).map((b) => `<span class="fc-badge fc-badge--${b.kind}${b.kind === 'soul' ? ' fc-soul-core' : b.kind === 'shin' ? ' fc-shin-kaihou' : b.kind === 'standby' ? ' fc-standby' : b.kind === 'lv' ? ' fc-lv' : b.kind === 'bp' ? ' fc-bp' : b.kind === 'cores' ? ' fc-cores' : ''}" title="${escHtml(b.title)}">${escHtml(b.text)}</span>`).join('')}</div>
        ${corePipsHtml(corePipPlan({ cores: (c.cores || []).length, soulCore: !!c.soulCore }), owner === 'me' && (ctx.canMoveCore || selectable))}
        ${owner === 'me' && ctx.canMoveCore && !sel ? (() => {
          const cores = (c.cores || []).length;
          const minus = coreMovePreview(card, cores, -1, { soulCore: !!c.soulCore });
          const plus = coreMovePreview(card, cores, 1, { soulCore: !!c.soulCore });
          // 批次118：文案用引擎實際等級（含真界放），同級寫「維持」
          // 不寫「變」，會消滅明示，不與徽章 Lv 矛盾。
          const curLv = Number.isFinite(Number(c.lv)) && Number(c.lv) > 0
            ? Number(c.lv)
            : coreMovePreview(card, cores, 0, { soulCore: !!c.soulCore }).level;
          const minusLabel = minus.willVanish ? '會消滅'
            : minus.level === curLv ? `維持 Lv${minus.level}${minus.shinKaihou ? '（真界放）' : ''}`
            : `變 Lv${minus.level}`;
          const plusLabel = plus.level === curLv
            ? `維持 Lv${plus.level}${plus.shinKaihou ? '（真界放）' : ''}`
            : `變 Lv${plus.level}`;
          const vanish = coreVanishWarningPlan({ cores, minCores: minus.minCores,
            cardName: card.nameZh || card.name });
          const vanishAttrs = vanish.willVanish
            ? ` data-vanish="1" data-vanish-confirm="${escHtml(vanish.confirmText)}"` : '';
          if (!coreExpandedUids.has(c.uid) && !guidedUi) {
            return `<div class="fc-core-controls fc-core-controls--collapsed" role="group" aria-label="核心移動（收合）">
              <button type="button" class="core-expand-btn${vanish.atMinimum ? ' core-expand-btn--at-minimum' : ''}" data-uid="${c.uid}" aria-expanded="false" title="展開核心移動（−/＋/搬→/魂核心）。${escHtml(vanish.statusText)}">◆${cores} ⚙${vanish.atMinimum ? '<span class="core-minimum-badge">Lv1維持</span>' : ''}</button>
            </div>`;
          }
          return `<div class="fc-core-controls" role="group" aria-label="核心移動">
            <button type="button" class="core-collapse-btn" data-uid="${c.uid}" aria-expanded="true" title="收合核心移動">▾</button>
            <span class="fc-core-maintain${vanish.willVanish ? ' fc-core-maintain--vanish' : ''}" role="status">${escHtml(vanish.statusText)}</span>
            ${(() => { const nx = coreNextLevelPlan105({ cores, bpLevels: card.bpLevels, currentLv: curLv, soulCore: !!c.soulCore, shinKaihou: c.shinKaihou, text: card.text, textZh: card.textZh }); return nx.show ? `<span class="${nx.className}" role="status">${escHtml(nx.text)}</span>` : ''; })()}
            <button type="button" class="core-minus-btn${vanish.willVanish ? ' core-btn--vanish' : ''}" data-uid="${c.uid}" ${vanishAttrs} ${cores < 1 ? 'disabled' : ''} aria-label="移1顆核心回儲備（${minusLabel}${!minus.willVanish && minus.bp != null ? ` BP${minus.bp}` : ''}）" title="移1顆回儲備 → ${minusLabel}${!minus.willVanish && minus.bp != null ? ` BP${minus.bp}` : ''}${minus.willVanish ? '（會消滅！）' : ''}">−</button>
            <span class="fc-core-count">◆${cores}</span>
            <button type="button" class="core-plus-btn" data-uid="${c.uid}" ${(me.reserve - ((me.soulCoreLocation || 'reserve') === 'reserve' ? 1 : 0)) < 1 ? 'disabled' : ''} aria-label="從儲備放1顆一般核心（${plusLabel}${plus.bp != null ? ` BP${plus.bp}` : ''}）" title="${(me.reserve - ((me.soulCoreLocation || 'reserve') === 'reserve' ? 1 : 0)) < 1 ? '儲備只剩魂核心：用「🔴＋」把魂核心放上來，或先移回一般核心' : `從儲備放1顆一般核心 → ${plusLabel}${plus.bp != null ? ` BP${plus.bp}` : ''}`}">＋</button>
            <button type="button" class="core-move-btn${vanish.willVanish ? ' core-btn--vanish' : ''}" data-uid="${c.uid}"${vanishAttrs} ${cores < 1 ? 'disabled' : ''} title="搬1顆核心到自己另一張卡。${escHtml(vanish.statusText)}">搬→</button>
            ${c.soulCore
              ? `<button type="button" class="soul-swap-btn" data-uid="" title="魂核心與儲備一般核心交換（數量不變）">魂回儲備</button>`
              : `<button type="button" class="soul-swap-btn" data-uid="${c.uid}" ${cores < 1 || !['reserve'].includes(me.soulCoreLocation || 'reserve') && !me.soulCoreHolderUid ? 'disabled' : ''} title="把魂核心換到這張卡上（與1顆一般核心同時交換，數量不變）">🔴魂放這</button>`}
            ${!c.soulCore && (me.soulCoreLocation || 'reserve') === 'reserve' ? `<button type="button" class="soul-attach-btn" data-uid="${c.uid}" title="把魂核心放上這張卡（核心數量+1）">🔴＋</button>` : ''}
            ${c.soulCore ? `<button type="button" class="soul-detach-btn${vanish.willVanish ? ' core-btn--vanish' : ''}" data-uid="${c.uid}"${vanishAttrs} title="只把魂核心移回儲備（核心數量-1）。${escHtml(vanish.statusText)}">🔴−</button>` : ''}
          </div>`;
        })() : ''}
        ${(() => { const tags = fieldTagPlan(c, (c.bravedWith || []).map((b) => ({ name: safeCard(db,b.cardId).nameZh || safeCard(db,b.cardId).name, standby: !!b.standby }))); return tags.length ? `<div class="fc-tags">${tags.map((t) => `<span class="tag tag--${t.kind}" data-slot="${t.slot}" title="${escHtml(t.title)}">${escHtml(t.text)}</span>`).join('')}</div>` : ''; })()}
        ${canAttack ? '<div class="fc-action">⚔️ 點我攻擊</div>' : ''}
        ${canBlock ? '<div class="fc-action">🛡️ 點我攔截</div>' : ''}
        ${canBlockSoon ? '<div class="fc-action fc-action--soon">🛡️ Flash 後點我攔截</div>' : ''}
        ${(() => { const rp = exhaustedRefreshPlan108({ exhausted: !!c.exhausted, isCombatType: isCombatType(c), standby: !!c.standby }); return rp.show ? `<span class="${rp.className}" title="${escHtml(rp.title)}" role="img" aria-label="${escHtml(rp.title)}">${escHtml(rp.text)}</span>` : ''; })()}
        ${owner === 'me' && ctx.isMyTurnMain && card.type === 'brave' ? `<button class="combine-btn" data-uid="${c.uid}">合體</button>` : ''}
        ${owner === 'me' && ctx.isMyTurnMain && c.bravedWith?.length ? c.bravedWith.filter((b) => !b.standby).map((b) => `<button class="separate-btn" data-uid="${c.uid}" data-brave-card-id="${b.cardId}" title="把這張 Brave 分離回精靈狀態（主要步驟）">分離「${escHtml(safeCard(db,b.cardId).nameZh || safeCard(db,b.cardId).name)}」</button>`).join('') : ''}
      </div>`;
    }).join('') || `<div class="field-empty">${owner === 'opp' ? '對手場上還沒有精靈' : '你場上還沒有精靈'}</div>`;

    // ---- 全屏戰場佈局（學官方教學 App 佈局模式，CSS 自製不用官方素材）----
    // 四角：左上對手 Trash/Deck、右上對手 Reserve/Life、左下我方 Log/Life/Reserve、
    // 右下我方 Deck/Trash；中央透視梯形場地上下兩半；手牌底部扇形。
    const lifePlanOf = (p, owner) => lifeHitPlan({ life: p.life,
      delta: fx ? fx.diff.lifeDelta[owner === 'me' ? ctx.viewer : (ctx.viewer === 0 ? 1 : 0)] : 0 });
    const crystalsHtml = (p, owner) => {
      const plan = lifePlanOf(p, owner);
      return `<span class="bf-crystals">${lifeCrystals(p.life).map((on, i) =>
        `<span class="bf-crystal${on ? '' : ' bf-crystal--empty'}${plan.shatter.includes(i) ? ' bf-crystal--shatter' : ''}"></span>`).join('')}</span>`;
    };
    const reserveHtml = (p, owner) => {
      const holder = p.field.find((c) => c.soulCore);
      const holderName = holder ? (safeCard(db,holder.cardId).nameZh || safeCard(db,holder.cardId).name) : null;
      const soulLabel = soulCoreStatusLabel(p.soulCoreLocation || (p.soulCoreInReserve === false ? 'field' : 'reserve'), holderName);
      return `
      <div class="bf-zone bf-reserve${openingFlags.preSetup ? ' bf-zone--opening' : ''}${zoneAlertPlan103({ kind: 'reserve', value: p.reserve, opening: openingFlags.preSetup }).className ? ' ' + zoneAlertPlan103({ kind: 'reserve', value: p.reserve, opening: openingFlags.preSetup }).className : ''}" data-reserve-owner="${owner}" role="button" tabindex="0" title="可用核心 Reserve（點開看說明）：${escHtml(soulLabel)}・爆發 ${p.burstZoneCount}・計數 ${p.counter || 0}・除外 ${(p.exileZone || []).length}" aria-label="${owner === 'me' ? '你的' : '對手的'}可用核心 ${p.reserve}，${escHtml(soulLabel)}${zoneAlertPlan103({ kind: 'reserve', value: p.reserve, opening: openingFlags.preSetup }).ariaSuffix}，點開看說明">
        <span class="bf-label bf-label-en">Reserve</span>
        <span class="bf-reserve-row">
          <span class="bf-core-crystal"><strong>${openingZoneValue(p.reserve, openingFlags)}</strong></span>
          <span class="bf-soul-core${p.soulCoreLocation === 'reserve' ? '' : ' bf-soul-core--used'}" title="${escHtml(soulLabel)}"></span>
        </span>
        ${(() => { const plan = reservePipPlan({ reserve: p.reserve, soulInReserve: p.soulCoreLocation === 'reserve' }); return plan.total ? `<span class="bf-reserve-pips${owner === 'me' && ctx.canMoveCore ? ' fc-core-pips--selectable' : ''}" role="img" aria-label="${escHtml(plan.label)}" title="${escHtml(plan.label)}">${plan.pips.map((t) => `<span class="core-pip core-pip--${t}"></span>`).join('')}${plan.overflow ? `<span class="core-pip-overflow">+${plan.overflow}</span>` : ''}</span>` : ''; })()}
        ${p.soulCoreLocation && p.soulCoreLocation !== 'reserve' ? `<span class="bf-soul-chip" title="${escHtml(soulLabel)}">🔴魂・${p.soulCoreLocation === 'trash' ? '付掉' : p.soulCoreLocation === 'life' ? '生命' : p.soulCoreLocation === 'exile' ? '除外' : '場上'}</span>` : ''}
        ${(() => { const sp = symbolTrashCountPlan({ field: (p.field || []).map((c) => ({ symbolCount: safeCard(db, c.cardId).symbolCount ?? 1, standby: !!c.standby, bravedSymbols: (c.bravedWith || []).filter((b) => !b.standby).map((b) => safeCard(db, b.cardId).symbolCount ?? 0) })), coreTrash: p.coreTrash }); return `<span class="${sp.className}" title="${escHtml(sp.title)}" role="img" aria-label="${escHtml(sp.title)}">${escHtml(sp.chipText)}</span>`; })()}
      </div>`;
    };
    const lifeHtml = (p, owner) => {
      const plan = openingFlags.preSetup ? lifeHitPlan({}) : lifePlanOf(p, owner);
      return `
      <div class="bf-zone bf-life${openingFlags.preSetup ? ' bf-zone--opening' : ''}${plan.zoneClass ? ' ' + plan.zoneClass : ''}${zoneAlertPlan103({ kind: 'life', value: p.life, opening: openingFlags.preSetup }).className ? ' ' + zoneAlertPlan103({ kind: 'life', value: p.life, opening: openingFlags.preSetup }).className : ''}" data-life-owner="${owner}" role="button" tabindex="0" title="生命 Life（點開看說明）" aria-label="${owner === 'me' ? '你的' : '對手的'}生命 ${p.life}${zoneAlertPlan103({ kind: 'life', value: p.life, opening: openingFlags.preSetup }).ariaSuffix}，點開看說明">
        <span class="bf-label bf-label-en">Life <strong class="${plan.hit ? 'life-value--hit' : ''}">${openingZoneValue(p.life, openingFlags)}</strong></span>
        ${openingFlags.preSetup ? `<span class="bf-sub">${openingFlags.zoneNote}</span>` : crystalsHtml(p, owner)}
        ${plan.floatText ? `<span class="${plan.floatClass}" role="status" aria-label="生命${plan.hit ? '減少' : '回復'} ${plan.floatText.replace(/^[+-]/, '')}">${plan.floatText}</span>` : ''}
      </div>`;
    };
    const deckTrashHtml = (p, owner) => `
      <div class="bf-zone bf-deck${zoneAlertPlan103({ kind: 'deck', value: p.deckCount, opening: openingFlags.preSetup }).className ? ' ' + zoneAlertPlan103({ kind: 'deck', value: p.deckCount, opening: openingFlags.preSetup }).className : ''}" data-deck-owner="${owner}" role="button" tabindex="0" title="牌庫（點開看剩餘與說明）" aria-label="${owner === 'me' ? '你的' : '對手的'}牌庫剩 ${p.deckCount} 張${zoneAlertPlan103({ kind: 'deck', value: p.deckCount, opening: openingFlags.preSetup }).ariaSuffix}，點開看說明"><span class="bf-label bf-label-en">Deck</span><strong>🂠 ${p.deckCount}</strong></div>
      <div class="bf-zone bf-burst${(p.burstZoneCount || 0) ? ' bf-burst--set' : ''}" data-burst-owner="${owner}" role="button" tabindex="0" title="${owner === 'me' ? '爆發區（點開看自己埋伏的卡）' : '對手爆發區（覆蓋設置，卡面保密）'}" aria-label="${escHtml(burstTrashPortraitAudit({ burstCount: p.burstZoneCount || 0 }).burstLabel)}${owner === 'me' ? '，點開看自己埋伏卡' : '，覆蓋保密'}"><span class="bf-label bf-label-en">Burst</span><span class="bf-burst-back" aria-hidden="true">BS</span><strong>${p.burstZoneCount || 0}</strong>${(() => { const g = ownBurstGhostPlan102({ mine: owner === 'me', spectator: !!ctx.spectator, cards: (p.burstZoneCards || []).map((b) => ({ name: safeCard(db, b.cardId)?.nameZh || safeCard(db, b.cardId)?.name })) }); return g.show ? `<span class="${g.className}" title="${escHtml(g.title)}">${escHtml(g.chipText)}</span>` : ''; })()}</div>
      <div class="bf-zone bf-trash" data-trash-owner="${owner}" role="button" tabindex="0" title="棄牌區（點開看卡片與效果）" aria-label="${owner === 'me' ? '你的' : '對手的'}棄牌區，點開看卡片效果"><span class="bf-label bf-label-en">Trash</span><strong>${p.cardTrash?.length ?? 0}</strong>${coreTrashFold(p, isPortraitViewport(viewportSize())).folded ? `<span class="bf-core-trash-fold" title="付掉的核心數（摺疊顯示）">${coreTrashFold(p, true).chipText}</span>` : `<span class="bf-sub">${coreTrashFold(p, false).trashSub}</span>`}</div>
      <div class="bf-zone bf-opphand" title="${owner === 'opp' ? '對手手牌' : '你的手牌'}"><span class="bf-label bf-label-en">Hand</span><strong>${p.handCount ?? p.hand.length}</strong></div>`;

    // 觀戰者的 pendingBurstHint 已遮蔽（只有 ownerIdx/count），不顯示發動面板。
    const showBurstPanel = !ctx.spectator && state.pendingBurstHint && state.pendingBurstHint.ownerIdx === ctx.viewer && !state.pendingEffectChoice;
    const vp = viewportSize();
    const isPortrait = isPortraitViewport(vp);
    const showRotate = shouldShowRotateOverlay({
      width: vp.width, height: vp.height, dismissed: rotateOverlayDismissed,
    });
    // 點選的手牌操作面板：手牌本身只顯示完整卡圖，操作按鈕集中在面板，
    // 不再每張卡下面掛一塊大按鈕面板。
    // 批次124：手牌簽名守門，召喚後同名卡滑入原 index 面板自動關
    const selHand = handSheetStillValid124(selectedHand, me.hand)
      ? selectedHand : null;
    const handActionsHtml = (card, i, status) => {
      const needsSacrificeUI = card.type === 'ultimate' && card.summonCondition?.type === 'sacrifice';
      return `
        ${ctx.isMyTurnMain && !needsSacrificeUI ? `<button class="play-btn" data-idx="${i}" ${status.playable ? '' : 'disabled'}>${status.verb}</button>` : ''}
        ${ctx.isMyTurnMain && (card.burst || /バースト[:：]/.test(card.text || '')) ? `<button class="setburst-btn" data-idx="${i}" ${(lastBoardState?.burstSetThisTurn || 0) >= 1 ? 'disabled title="本回合已設置過爆發"' : ''}>設置爆發${(lastBoardState?.burstSetThisTurn || 0) >= 1 ? '（本回合已設置）' : ''}</button>` : ''}
        ${(ctx.isMyTurnMain || ctx.isFlashPriority) && (card.kourin || /煌臨/.test(card.text || '')) ? `<button class="kourin-btn" data-idx="${i}">煌臨</button>` : ''}
        ${ctx.isMyTurnMain && card.type === 'brave' ? `<button class="direct-brave-btn" data-idx="${i}" ${status.playable ? '' : 'disabled'}>合體召喚</button>` : ''}
        ${ctx.isMyTurnMain && /ミラージュ：コスト\d+/.test(card.text || '') ? `<button class="set-mirage-btn" data-idx="${i}">設置幻影</button>` : ''}
        ${ctx.isMyTurnMain && /顕現：「/.test(card.text || '') ? `<button class="manifest-btn" data-idx="${i}">顯現召喚</button>` : ''}
        ${ctx.isFlashPriority && card.type === 'magic' && /フラッシュ/.test(card.text || '') ? `<button class="play-btn" data-idx="${i}" ${status.playable ? '' : 'disabled'}>用 Flash 魔法</button>` : ''}
        ${ctx.isMyTurnMain && needsSacrificeUI ? `<button class="ultimate-btn" data-idx="${i}">召喚（需犧牲）</button>` : ''}
        <button type="button" class="hand-zoom-btn" data-zoom-card="${card.id}">🔍 看效果</button>`;
    };
    let handSheetHtml = '';
    if (selHand) {
      const card = safeCard(db,selHand.cardId);
      const costTotal = playCostTotal(card, me);
      const status = handCardStatus(card, {
        isMyTurnMain: ctx.isMyTurnMain, isFlashPriority: ctx.isFlashPriority,
        reserve: me.reserve, costTotal,
      });
      handSheetHtml = `<div class="hand-sheet" role="dialog" aria-label="手牌操作">
        <div class="hand-sheet-head"><strong>${escHtml(card.nameZh || card.name)}</strong>
          <span>${escHtml(costPreview({ cost: card.cost, costTotal, reserve: me.reserve, minCores: playCostParts(card, me).minCores }).text)}${card.bp != null ? ` ・ BP ${card.bp}` : ''} ${colorBadgesHtml(card.colors)}</span>
          <button type="button" id="hand-sheet-close" aria-label="關閉">✕</button></div>
        <div class="hand-cost-lines">${[...handCostLines(card, playCostParts(card, me), me.reserve), ...kourinDetailLines(card, { reserve: me.reserve })].map((l) => `<div>◆ ${escHtml(l)}</div>`).join('')}</div>
        ${status.playable ? '' : `<div class="hc-reason">${escHtml(status.reason)}</div>`}
        <div class="hand-sheet-actions">${handActionsHtml(card, selHand.index, status)}<button type="button" id="hand-sheet-cancel">取消（不打出）</button></div>
      </div>`;
    }

    // 批次29：效果選擇面板依 pendingEffectChoice.kind 分支渲染。
    // 非選擇者（含觀戰者、waiting 遮蔽）只顯示等待文字，絕不渲染
    // candidates——search 開啟的卡面是選擇者的私有資訊，不可外洩。
    const effectChoiceHtml = (() => {
      const pending = state.pendingEffectChoice;
      if (!pending) return '';
      const sourceName = (safeCard(db,pending.sourceCardId)?.nameZh
        || safeCard(db,pending.sourceCardId)?.name) || '';
      const mine = !ctx.spectator && !pending.waiting && pending.playerIdx === ctx.viewer;
      if (!mine) {
        const waitingText = pending.kind === 'opponentDiscard'
          ? `對手正在選要棄掉的手牌（「${sourceName}」效果）...`
          : `對手正在處理「${sourceName}」的效果選擇...`;
        return `<div class="effect-choice-box" role="status">
            <p>✨ ${escHtml(waitingText)}</p>
          </div>`;
      }
      const kind = effectChoiceKind(pending);
      const lampHtml = decisionLampBarHtml('effect', true); // 批次100 燈號複查補齊
      const candidates = Array.isArray(pending.candidates) ? pending.candidates : [];
      const remaining = pending.remaining ?? 1;
      const actionLabel = EFFECT_ACTION_LABELS[pending.actionType] || '選擇目標';
      if (kind === 'optional') {
        return `<div class="effect-choice-box effect-choice-box--optional" role="dialog" aria-label="可選效果確認">${lampHtml}
            <p>✨ 發動『${escHtml(sourceName)}』的效果嗎？</p>
            <button type="button" id="optional-accept-btn" class="effect-optional-btn effect-optional-btn--accept">發動</button>
            <button type="button" id="optional-decline-btn" class="effect-optional-btn">不發動</button>
          </div>`;
      }
      if (kind === 'search') {
        if (pending.phase === 'destination') {
          const buttons = candidates.map((c) =>
            `<button type="button" class="effect-choice-btn effect-option-btn" data-key="${escHtml(c.key)}">${escHtml(c.label || SEARCH_DESTINATION_LABELS[c.destination] || c.key)}</button>`).join('');
          return `<div class="effect-choice-box effect-choice-box--search" role="dialog" aria-label="選擇開啟卡片去向">${lampHtml}
            <p>✨ 「${escHtml(sourceName)}」效果：開啟的卡片要怎麼處理？先選去向</p>
            ${buttons}
            ${pending.optional ? '<button type="button" id="skip-effect-btn">不發動這個效果</button>' : ''}
          </div>`;
        }
        const cards = candidates.map((c) => {
          const card = c.cardId ? safeCard(db,c.cardId) : null;
          const name = (card?.nameZh || card?.name) || c.cardId || c.key;
          const suffix = pending.phase === 'order' && pending.destination === 'topOrBottom'
            ? (c.destination === 'top' ? '（放牌庫頂）' : '（放牌庫底）') : '';
          return `<button type="button" class="effect-choice-btn effect-search-card" data-key="${escHtml(c.key)}" aria-label="選「${escHtml(name)}」${suffix}">
              ${card ? cardArtHtml(card, { small: true }) : ''}
              <span class="effect-search-name">${escHtml(name)}${suffix}</span>
            </button>`;
        }).join('');
        if (pending.phase === 'order') {
          const orderText = pending.destination === 'top'
            ? '依序點選放回牌庫頂的順序：先點的放最上面（最先抽到），最後點的在最下面'
            : pending.destination === 'topOrBottom'
              ? '依序點選每張卡放牌庫頂或底：先點的排在較外側（頂的最上面／底的最下面）'
              : '依序點選放回牌庫底的順序：先點的排在上面（較先抽到），最後點的在最底';
          return `<div class="effect-choice-box effect-choice-box--search" role="dialog" aria-label="未選卡排序放回">${lampHtml}
            <p>✨ 「${escHtml(sourceName)}」效果：${orderText}（還剩 ${remaining} 張）</p>
            <div class="effect-search-grid">${cards}</div>
            <button type="button" id="skip-effect-btn">跳過排序（維持原序）</button>
          </div>`;
        }
        const destLabel = SEARCH_DESTINATION_LABELS[pending.destination] || '拿';
        return `<div class="effect-choice-box effect-choice-box--search" role="dialog" aria-label="牌庫搜尋選卡">${lampHtml}
            <p>✨ 「${escHtml(sourceName)}」效果（${escHtml(actionLabel)}）：點選要${escHtml(destLabel)}的卡（還需選 ${remaining} 個）</p>
            <div class="effect-search-grid">${cards}</div>
            ${pending.optional ? '<button type="button" id="skip-effect-btn">就這樣（不再選）</button>' : ''}
          </div>`;
      }
      if (kind === 'opponentDiscard') {
        // 對手效果由我自己選棄：候選是我的手牌（發動者看不到，引擎遮蔽）。
        return `<div class="effect-choice-box" role="dialog" aria-label="選棄手牌">${lampHtml}
            <p>✨ 對手「${escHtml(sourceName)}」效果：點選你要棄掉的手牌（還需棄 ${remaining} 張）</p>
            ${candidates.map((c) => `<button type="button" class="effect-choice-btn" data-key="${escHtml(c.key)}">${escHtml((safeCard(db,c.cardId)?.nameZh || safeCard(db,c.cardId)?.name) || c.cardId || c.key)}${effectZoneLabel(c, ctx.viewer)}</button>`).join('')}
            ${pending.optional ? '<button type="button" id="skip-effect-btn">就這樣（不再棄）</button>' : ''}
          </div>`;
      }
      if (kind === 'triggerOrder') {
        return `<div class="effect-choice-box effect-choice-box--trigger-order" role="dialog" aria-label="同時誘發順序選擇">${lampHtml}
          <p>⏳ 同時誘發：選擇下一個先結算的效果</p>
          ${candidates.map((c) => `<button type="button" class="effect-choice-btn" data-key="${escHtml(c.key)}">${escHtml(c.label || c.key)}</button>`).join('')}
        </div>`;
      }
      if (kind === 'chooseEffect') {
        const options = candidates.length ? candidates
          : (Array.isArray(pending.options) ? pending.options : []);
        const buttons = options.map((c) => {
          const label = c.label
            || (c.cardId ? (safeCard(db,c.cardId)?.nameZh || safeCard(db,c.cardId)?.name) : null)
            || c.key;
          return `<button type="button" class="effect-choice-btn effect-option-btn" data-key="${escHtml(c.key)}">${escHtml(label)}</button>`;
        }).join('');
        return `<div class="effect-choice-box effect-choice-box--choose" role="dialog" aria-label="選擇效果">${lampHtml}
            <p>✨ 「${escHtml(sourceName)}」效果：點一個選項（還需選 ${remaining} 個）</p>
            ${buttons}
            ${pending.optional ? '<button type="button" id="skip-effect-btn">不發動這個效果</button>' : ''}
          </div>`;
      }
      // kind === 'target'（既有行為；無 kind 的舊狀態也走這裡）
      return `<div class="effect-choice-box" role="dialog" aria-label="效果目標選擇">${lampHtml}
            <p>${escHtml(state.pendingAttack ? flashTargetGuide({ sourceName, remaining }) : `✨ 「${sourceName}」效果（${actionLabel}）：點一個目標（還需選 ${remaining} 個）`)}</p>
            ${candidates.map((c) => `<button type="button" class="effect-choice-btn" data-key="${escHtml(c.key)}" data-target-uid="${targetCandidateUids.has(c.key) ? escHtml(c.key) : ''}">${c.ownerIdx != null ? (c.ownerIdx === ctx.viewer ? '自己・' : '對手・') : ''}${escHtml((safeCard(db,c.cardId)?.nameZh || safeCard(db,c.cardId)?.name) || c.cardId || c.key)}${c.hostCardId ? `（合體於「${escHtml(safeCard(db,c.hostCardId)?.nameZh || safeCard(db,c.hostCardId)?.name || c.hostCardId)}」）` : ''}${c.bp != null ? `（BP ${c.bp}）` : ''}${c.cores != null ? ` ◆${c.cores}` : ''}${c.exhausted ? ' 疲勞中' : ''}${effectZoneLabel(c, ctx.viewer)}</button>`).join('')}
            ${pending.optional ? '<button type="button" id="skip-effect-btn">不發動這個效果</button>' : ''}
          </div>`;
    })();

    // 批次49：Log 依回合分組＋關鍵事件標示（最新回合在上）。
    // 批次77：時間軸——T{n} 回合標籤＋卡名標籤列（借鏡參考站最後一項）。
    const logGroupsAll = logTimeline(state.logWindow || state.recentLog || [], ctx.spectator ? null : ctx.viewer,
      (id) => safeCard(db, id)?.nameZh || safeCard(db, id)?.name);
    const logCounts = { all: 0, effect: 0, attack: 0, summon: 0, core: 0 };
    for (const g of logGroupsAll) for (const r of g.rows) { logCounts.all++; if (logCounts[r.category] !== undefined) logCounts[r.category]++; }
    const logRows = filterLogTimeline(logGroupsAll, logFilter).map((g) =>
      `<div class="bf-log-turn" role="separator"><span class="bf-log-tlabel">${escHtml(g.tLabel)}</span>${escHtml(g.label)}</div>`
      + g.rows.map((r) => `<div class="bf-log-row${r.key ? ' bf-log-row--key' : ''}">${r.key ? '★ ' : ''}${(r.tagItems || []).map((t) => `<button type="button" class="bf-log-tag bf-log-tag--btn" data-zoom-card="${escHtml(t.cardId)}" aria-label="看 ${escHtml(t.label)} 的效果">${escHtml(t.label)} 🔍</button>`).join('')}${escHtml(r.text)}</div>`).join('')
    ).join('');

    return `
      <div class="battlefield${isPortrait ? ' battlefield--portrait' : ''}${cornerCrowdPortraitAudit({ width: typeof window !== 'undefined' ? window.innerWidth : 390, height: typeof window !== 'undefined' ? window.innerHeight : 844, myCount: me.field.length, oppCount: opp.field.length }).className ? ' ' + cornerCrowdPortraitAudit({ width: typeof window !== 'undefined' ? window.innerWidth : 390, height: typeof window !== 'undefined' ? window.innerHeight : 844, myCount: me.field.length, oppCount: opp.field.length }).className : ''} ${portraitFieldLayout({ isPortrait, hasDialog: hasBattleDialog(state, { sel, tutorialHint: ctx.tutorialHint && !ctx.mission, effectLog: state.recentLog?.some((l) => l.type === 'effect'), burstPanel: showBurstPanel }) }).className}" data-orientation="${isPortrait ? 'portrait' : 'landscape'}" data-target-source-kind="${targetPlan.sourceKind || ''}" data-target-source-uid="${targetPlan.sourceUid || ''}" data-target-source-hand="${targetPlan.sourceHandIndex ?? ''}" data-target-link-label="${escHtml(targetPlan.label || '')}">
        ${ctx.connBanner ? `<div class="conn-banner conn-banner--${ctx.connBanner.kind}" role="status" aria-live="polite">${escHtml(ctx.connBanner.text)}</div>` : ''}
        ${(() => { const hint = recoveryHint({ online: typeof navigator === 'undefined' ? true : navigator.onLine, connStatus: ctx.connStatus, inBattle: true, mode: ctx.mode, hasOnlineSession: !!localStorage.getItem('bs_online_session') }); return hint && (ctx.connStatus === 'failed' || (typeof navigator !== 'undefined' && !navigator.onLine)) ? `<div class="recovery-hint recovery-hint--${hint.kind}" role="alert">${escHtml(hint.text)}</div>` : ''; })()}
        <div class="sr-only" role="status" aria-live="polite" aria-atomic="true">${escHtml(boardAriaSummary(state, { viewer: ctx.viewer, prompt, stepLabel: STEP_PLAIN_LABELS[state.step] || STEP_LABELS[state.step] || '' }))}</div>
        <div class="bf-field" aria-label="戰場">
          <div class="bf-emblem" aria-hidden="true">BS</div>
          ${(() => { const vw = typeof window !== 'undefined' ? window.innerWidth : 390; const vh = typeof window !== 'undefined' ? window.innerHeight : 844; const lo = measuredCoreLayout({ count: opp.field.length, viewportW: vw, viewportH: vh }); const lm = measuredCoreLayout({ count: me.field.length, viewportW: vw, viewportH: vh }); const fo = opponentFieldPortraitAudit({ width: vw, height: vh, fieldCount: opp.field.length }); const fm = portraitFieldAudit({ width: vw, height: vh, fieldCount: me.field.length }); return `<div class="bf-half bf-half--opp"><div class="field ${lo.className}${fo.scrollable ? ' field--scrollable' : ''}" data-field-count="${opp.field.length}" data-card-width="${lo.cardWidthPx}" style="--fc-controls-w:${lo.controlsWidthPx}px;--fc-reserve-bottom:${lo.reserveBottomPx}px;--fc-fit-w:${fo.cardW}px;--fc-gap:${fo.gap}px">${renderField(opp, 'opp')}</div>${fo.scrollHint ? `<div class="bf-field-scroll-hint" role="status">${escHtml(fo.scrollHint)}</div>` : fo.countChip ? `<div class="bf-opp-count-chip" role="status">${escHtml(fo.countChip)}</div>` : ''}</div>
          <div class="bf-half bf-half--me"><div class="field ${lm.className}${fm.scrollable ? ' field--scrollable' : ''}" data-field-count="${me.field.length}" data-card-width="${lm.cardWidthPx}" style="--fc-controls-w:${lm.controlsWidthPx}px;--fc-reserve-bottom:${lm.reserveBottomPx}px;--fc-fit-w:${fm.cardW}px;--fc-gap:${fm.gap}px">${renderField(me, 'me')}</div>${fm.scrollHint ? `<div class="bf-field-scroll-hint" role="status">${escHtml(fm.scrollHint)}</div>` : ''}</div>`; })()}
        </div>

        ${(() => { const ao = avatarFramePlan97({ side: 'opp', name: playerName(ctx.viewer === 0 ? 1 : 0), life: opp.life, active: state.activePlayerIndex !== ctx.viewer && state.winner === null }); const am = avatarFramePlan97({ side: 'me', name: playerName(ctx.viewer), life: me.life, active: state.activePlayerIndex === ctx.viewer && state.winner === null }); const fx97 = fxPacePlan97({ reducedMotion: typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches }); return `<div class="${ao.className}" style="--fx-decision:${fx97.cssVars['--fx-decision']};--fx-hand:${fx97.cssVars['--fx-hand']}" role="img" aria-label="${escHtml(ao.label)}"><span class="bf-avatar-name" aria-hidden="true">${escHtml(ao.displayName)}</span><span class="bf-avatar-life" aria-hidden="true">♥${ao.life}</span></div><div class="${am.className}" role="img" aria-label="${escHtml(am.label)}"><span class="bf-avatar-name" aria-hidden="true">${escHtml(am.displayName)}</span><span class="bf-avatar-life" aria-hidden="true">♥${am.life}</span></div>`; })()}
        <div class="bf-opp-handbacks" aria-hidden="true">${Array.from({ length: Math.min(opp.handCount ?? opp.hand?.length ?? 0, 8) }, () => '<span class="bf-cardback"></span>').join('')}</div>
        ${openingFlags.opening ? '' : (() => { const rail = stepRailPlan({ step: state.step, format: state.format, turnNumber: state.turnNumber }); return `<ol class="${rail.className}" aria-label="回合步驟進度">${rail.steps.map((st) => `<li class="${st.className}"${st.state === 'current' ? ' aria-current="step"' : ''}>${st.state === 'current' ? '▶' : ''}${escHtml(st.label)}</li>`).join('')}</ol>`; })()}
        <!-- 批次92 P0：拿掉頂部藥丸列（與區域盒重複且壓回合橫幅） -->
        <div class="bf-corner bf-corner--tl">${deckTrashHtml(opp, 'opp')}</div>
        <div class="bf-corner bf-corner--tr">${reserveHtml(opp, 'opp')}${lifeHtml(opp, 'opp')}</div>
        <div class="bf-corner bf-corner--bl">
          <button type="button" id="bf-log-btn" class="bf-log-btn" title="對局紀錄">📜 紀錄</button>
          <button type="button" id="bf-pixi-btn" class="bf-log-btn bf-pixi-btn" aria-pressed="${pixiEnabled(typeof localStorage !== 'undefined' ? localStorage : null)}" title="場地渲染：PixiJS（流暢）/ DOM（相容）切換，失敗自動退回 DOM">🎨 ${pixiEnabled(typeof localStorage !== 'undefined' ? localStorage : null) ? 'Pixi開' : 'DOM場地'}</button>
          ${lifeHtml(me, 'me')}${reserveHtml(me, 'me')}
        </div>
        <div class="bf-corner bf-corner--br">${deckTrashHtml(me, 'me')}</div>

        <div class="bf-turn-chip" title="${escHtml(turnCountGuide(state.turnNumber))}・${openingFlags.opening ? openingFlags.chipLabel : `第 ${state.turnNumber} 回合（雙方合計）・${STEP_PLAIN_LABELS[state.step] || STEP_LABELS[state.step]}・${ctx.spectator ? `${escHtml(playerName(state.activePlayerIndex))} 的回合` : state.activePlayerIndex === ctx.viewer ? '你的回合' : '對手回合'}`}${ctx.playerNames ? `・${escHtml(playerName(0))} vs ${escHtml(playerName(1))}` : ''}${ctx.spectatorCount ? `・👀 觀戰 ${ctx.spectatorCount} 人` : ''}${ctx.aiDifficultyLabel ? `・電腦：${ctx.aiDifficultyLabel}` : ''}${roomCode ? `・房號 ${roomCode}` : ''}">${escHtml(turnChipShortPlan105({ turnNumber: state.turnNumber, stepLabel: STEP_PLAIN_LABELS[state.step] || STEP_LABELS[state.step], isMine: state.activePlayerIndex === ctx.viewer, spectator: ctx.spectator, activeName: playerName(state.activePlayerIndex), opening: openingFlags.opening, openingLabel: openingFlags.chipLabel }).text)}</div>
        <div class="bf-topstack">
        <div class="bf-topcenter">
          ${ctx.matchTimer ? `<div id="match-timer-chip" class="match-timer-chip${ctx.matchTimer.slowLevel === 1 ? ' match-timer-chip--slow' : ctx.matchTimer.slowLevel >= 2 ? ' match-timer-chip--very-slow' : ''}" role="timer" aria-label="對局計時（雙方累計思考時間與本回合時間）">${escHtml(ctx.matchTimer.chipText)}</div>
          <div id="match-slow-banner" class="match-slow-banner${ctx.matchTimer.reminder ? '' : ' match-slow-banner--hidden'}${ctx.matchTimer.reminder?.level >= 2 ? ' match-slow-banner--strong' : ''}" role="status"><span id="match-slow-text">${escHtml(ctx.matchTimer.reminder?.text || '')}</span><button type="button" id="match-slow-dismiss">知道了</button></div>` : ''}
          ${state.winner === null && ctx.opponentThinking ? '<div class="opp-thinking" role="status">⏳ 對手思考中<span class="opp-thinking-dots" aria-hidden="true"><span>.</span><span>.</span><span>.</span></span></div>' : ''}
          ${state.winner === null && prompt && !state.pendingAttack ? `<div class="action-prompt bf-prompt" role="status">${prompt}</div>` : ''}
          ${state.winner === null && ctx.autoMsg ? `<div class="auto-step-msg bf-automsg">${escHtml(ctx.autoMsg)}</div>` : ''}
          ${state.winner === null && ctx.coreFeedback ? `<div class="core-feedback bf-core-feedback" role="status" aria-live="polite">${escHtml(ctx.coreFeedback)}</div>` : ''}
          ${state.winner === null && summary && !state.pendingAttack ? `<div class="combat-summary bf-summary">${escHtml(summary)}</div>` : ''}
        </div>

        <div class="bf-dialogs">
        ${state.pendingFirstPlayer ? `<div class="mulligan-box first-player-box" role="dialog" aria-label="決定先後攻">
          ${state.pendingFirstPlayer.phase === 'rps'
            ? (state.pendingFirstPlayer.chosen.includes(ctx.viewer) && !ctx.spectator
              ? '<p>✊ 已出拳，等待對手出拳…</p>'
              : `${state.pendingFirstPlayer.lastResult?.tie ? `<p class="rps-tie" role="status" aria-live="polite">${escHtml(rpsTieText(state.pendingFirstPlayer.lastResult, ctx.viewer))}</p>` : ''}<p>✊✌️✋ 猜拳決定先後攻：勝者選擇先攻或後攻</p>
                 <button type="button" class="rps-btn" data-rps="rock">✊ 石頭</button>
                 <button type="button" class="rps-btn" data-rps="scissors">✌️ 剪刀</button>
                 <button type="button" class="rps-btn" data-rps="paper">✋ 布</button>
                 <button type="button" class="coin-btn">🪙 改擲幣</button>`)
            : (state.pendingFirstPlayer.chooser === ctx.viewer && !ctx.spectator
              ? `<p>🎉 你贏得選擇權，要先攻還是後攻？</p>
                 <button type="button" class="first-choice-btn" data-first="me">我先攻</button>
                 <button type="button" class="first-choice-btn" data-first="opp">我後攻</button>`
              : '<p>⏳ 等待對手選擇先攻或後攻…</p>')}
        </div>` : ''}
        ${state.pendingMulligan ? `<div class="mulligan-box" role="dialog" aria-label="開局重抽">
          ${state.pendingMulligan.playerIdx === ctx.viewer
            ? `<p>🃏 開局重抽（官方規則：先攻→後攻各一次）：看一下手牌，要全部回牌庫洗牌重抽 4 張嗎？</p>
               <button type="button" class="mulligan-btn" data-redraw="1">重抽手牌</button>
               <button type="button" class="mulligan-btn" data-redraw="0">保留手牌，開始</button>`
            : '<p>🃏 等待對手決定是否重抽手牌…</p>'}
        </div>` : ''}
        ${state.winner !== null ? `<div class="game-over${fx?.diff.winnerChanged ? ' game-over--pop' : ''}" role="alert">
          ${(() => { const sum = gameOverSummary({ winner: state.winner, viewer: ctx.viewer, spectator: ctx.spectator, winnerReason: ctx.winnerReason, life: [state.players[0].life, state.players[1].life], turnNumber: state.turnNumber, playerNames: ctx.playerNames ? [playerName(0), playerName(1)] : null }); return `<span class="game-over-title">${escHtml(sum.title)}</span>${sum.detail ? `<span class="game-over-reason">${escHtml(sum.detail)}</span>` : ''}<span class="game-over-extra game-over-next">${escHtml(sum.nextHint)}</span>`; })()}
          ${ctx.resultSummary ? `<span class="game-over-extra">${escHtml(ctx.resultSummary)}</span>` : ''}
          ${ctx.gameOverExtra ? `<span class="game-over-extra">${escHtml(ctx.gameOverExtra)}</span>` : ''}
          ${(() => { const ga = gameOverActions({ mode: ctx.mode, rematchState: ctx.rematchState, canChangeDeck: ctx.canChangeDeck, spectator: ctx.spectator }); return `<span class="game-over-extra game-over-hint">${escHtml(GAME_OVER_HINT)}</span><span class="game-over-primary" data-primary="${ga.primary}"></span>`; })()}
          ${ctx.rematchState === 'local' ? `<button id="rematch-btn" type="button" class="game-over-btn--primary"${fx?.diff.winnerChanged ? ' autofocus' : ''}>🔁 再來一場</button>` : ''}
          ${ctx.mode === 'online' && !ctx.spectator && (ctx.rematchState === 'idle' || !ctx.rematchState) ? `<button id="rematch-btn" type="button" class="game-over-btn--primary"${fx?.diff.winnerChanged ? ' autofocus' : ''}>🔁 再戰一場</button>` : ''}
          ${ctx.mode === 'online' && !ctx.spectator && ctx.rematchState === 'waiting' ? '<span class="rematch-status">⏳ 已邀請再戰，等待對手同意（30 秒逾時自動取消）…</span><button id="rematch-decline-btn" type="button">取消邀請</button>' : ''}
          ${ctx.mode === 'online' && !ctx.spectator && ctx.rematchState === 'timeout' ? '<span class="rematch-status">⌛ 再戰邀請逾時（對手未回應），已自動取消。</span><button id="rematch-btn" type="button">再邀請一次</button>' : ''}
          ${ctx.mode === 'online' && !ctx.spectator && ctx.rematchState === 'requested' ? '<span class="rematch-status">🔁 對手邀請再戰一場！</span><button id="rematch-btn" type="button">接受再戰</button><button id="rematch-decline-btn" type="button">婉拒</button>' : ''}
          ${ctx.mode === 'online' && !ctx.spectator && ctx.rematchState === 'declined' ? '<span class="rematch-status">對手婉拒了再戰。</span><button id="rematch-btn" type="button">再邀請一次</button>' : ''}
          ${ctx.canChangeDeck ? '<button id="change-deck-btn" type="button">🃏 換預組再戰</button>' : ''}
          <button id="quit-btn-2" type="button">回到對戰選單</button>
        </div>` : ''}
        ${state.winner === null && ctx.tutorialHint && !ctx.mission && ctx.tutorialHint !== prompt ? `<div class="tutorial-hint-bar"><span>${ctx.tutorialHint}</span><button id="tutorial-hint-close" type="button" title="關閉提示">✕</button></div>` : ''}

        ${flashAutoChip.showChip && state.pendingAttack && ['preBlock', 'postBlock'].includes(state.pendingAttack.flashPhase) ? `<div class="${flashAutoChip.className}" role="status">${escHtml(flashAutoChip.text)}</div>` : ''}
        ${!flashAutoChip.hideDecisionPanel && state.pendingAttack && ['preBlock', 'postBlock'].includes(state.pendingAttack.flashPhase) ? `
          <div class="flash-box flash-box--97">
            ${decisionLampBarHtml('flash', ctx.isFlashPriority, ctx.spectator)}
            <strong class="decision-title">${escHtml(decisionUiPlan97('flash', state.pendingAttack.flashPhase).title)}${ctx.isFlashPriority ? '' : '（對手）'}</strong>
            ${(() => { const fp = flashPlayableCountPlan107({ isFlashPriority: ctx.isFlashPriority, spectator: ctx.spectator, count: flashPlayableCount }); return fp.show ? `<div class="${fp.className}" title="${escHtml(fp.title)}" role="status">${escHtml(fp.text)}</div>` : ''; })()}
            ${ctx.isFlashPriority
              ? `<span class="decision-hint">${escHtml(decisionUiPlan97('flash', state.pendingAttack.flashPhase).hint)}</span><button type="button" id="flash-prompt-mode-btn" title="${escHtml((ctx.flashPrompt?.hint || '') + (ctx.flashAutoPass ? ' Flash 自動略過已開。' : ''))}">${escHtml(ctx.flashPrompt?.label || '⚡提示：自動')}</button><button id="pass-flash-btn" class="decision-primary">${escHtml(decisionUiPlan97('flash', state.pendingAttack.flashPhase).primary)}</button>${state.pendingAttack.flashPhase === 'preBlock' ? `<button id="pass-flash-rest-btn" type="button" title="本次攻擊後續 Flash 都自動略過，不再逐次詢問">${FLASH_SKIP_REST_LABEL}</button>` : ''}`
              : '<span class="decision-hint">等對手決定…</span>'}
            ${(() => { const cs = flashSkipCancelState({ skipKey: flashSkipRestKey, turnNumber: state.turnNumber, attackerUid: state.pendingAttack?.attackerUid, winner: state.winner, pendingAttack: !!state.pendingAttack }); return cs.active ? `<div class="flash-skip-cancel">${escHtml(cs.text)}<button id="cancel-flash-skip-btn" type="button">${escHtml(cs.label)}</button></div>` : ''; })()}
          </div>
        ` : ''}

        ${state.pendingAttack ? `
          <div class="combat-box combat-box--97">
            ${ctx.isBlockDecision ? decisionLampBarHtml('block', true) : ''}
            <strong class="decision-title">⚔️「${escHtml(attackerLabel(attackerCard))}」BP ${attackerInst?.bp ?? ''}</strong>
            ${(() => { const plan = combatLinkPlan({ pendingAttack: state.pendingAttack, players: state.players }); const nameOfUid = (uid) => { const inst = [...state.players[0].field, ...state.players[1].field].find((c) => c.uid === uid); return inst ? `${escHtml(safeCard(db,inst.cardId).nameZh || safeCard(db,inst.cardId).name)}（BP ${inst.bp ?? ''}）` : ''; }; return plan.kind === 'block' ? `<div class="combat-pairing" role="status">🛡️ ${nameOfUid(plan.blockerUids[0])}${plan.blockerUids.length > 1 ? ` 等 ${plan.blockerUids.length} 隻` : ''} 攔截・比 BP</div>` : plan.kind === 'designated' ? `<div class="combat-pairing" role="status">⚔️ 目標：${nameOfUid(state.pendingAttack.designatedUid)}</div>` : `<div class="combat-pairing" role="status">⚔️ 目標：${plan.defenderOwner === ctx.viewer ? '你的' : '對手的'}生命（-${attackerSymbols}）</div>`; })()}
            ${(() => { const guide = attackPhaseGuide(state.pendingAttack); return guide ? `<div class="attack-guide" aria-label="攻擊流程進度">${guide.steps.map((st) => `<span class="attack-guide-step attack-guide-step--${st.state}">${st.state === 'done' ? '✓' : st.state === 'current' ? '▶' : '・'}${st.label}</span>`).join('')}<div class="hint-small">${escHtml(guide.hint)}</div></div>` : ''; })()}
            ${ctx.isBlockDecision ? `
              <div class="block-choices">
                <p class="decision-hint">${escHtml(decisionUiPlan97('block').hint)}，或：</p>
                ${(() => { const dm = defenseMarginPlan107({ isBlockDecision: ctx.isBlockDecision, spectator: ctx.spectator, blockers: myBlockers.length, oppReady: opp.field.filter((c) => isCombatType(c) && !c.exhausted).length }); return dm.show ? `<div class="${dm.className}" title="${escHtml(dm.title)}" role="status">${escHtml(dm.text)}</div>` : ''; })()}
                ${(() => { const readySymbols = opp.field.filter((c) => isCombatType(c) && !c.exhausted && c.uid !== state.pendingAttack?.attackerUid).reduce((n, c) => n + (safeCard(db,c.cardId).symbolCount ?? 1) + (c.bravedWith || []).filter((b) => !b.standby).reduce((m, b) => m + (safeCard(db,b.cardId).symbolCount ?? 0), 0), 0); const th = oppThreatPlan108({ isBlockDecision: ctx.isBlockDecision, spectator: ctx.spectator, attackerSymbols, readySymbols, myLife: me.life }); return th.show ? `<div class="${th.className}" title="${escHtml(th.title)}" role="status">${escHtml(th.text)}</div>` : ''; })()}
                ${myBlockers.map((c) => { const oc = blockOutcomePreviewPlan105({ attackerBp: attackerInst?.bp, blockerBp: c.bp }); return `<button class="block-choice-btn" data-uid="${c.uid}"${oc.show ? ` title="${escHtml(oc.title)}"` : ''}>🛡️「${escHtml(safeCard(db,c.cardId).nameZh || safeCard(db,c.cardId).name)}」BP ${c.bp ?? ''} 攔截${oc.show ? ` <span class="${oc.className}">${escHtml(oc.text)}</span>` : ''}</button>`; }).join('')}
                ${(() => { const mb = mustBlockPlan114({ hasClash: !!(attackerInst?.clash || /激突/.test(attackerCard?.text || '')), blockers: myBlockers.length }); if (mb.mustBlock) return `<button class="${mb.className}" data-uid="" disabled aria-disabled="true" title="${escHtml(mb.title)}">${escHtml(mb.label)}</button>`; const nb = noBlockLifePreviewPlan107({ symbols: attackerSymbols, myLife: me.life }); return `<button class="${nb.className}" data-uid="" title="${escHtml(nb.title)}">${escHtml(nb.text)}</button>`; })()}
              </div>
            ` : `<p class="hint-small">${['preBlock', 'postBlock'].includes(state.pendingAttack.flashPhase) ? 'Flash 時機進行中...' : '等待對手決定是否攔截...'}</p>`}
          </div>
        ` : ''}

        ${(() => { const t = currentEffectToast(state); return t ? `<div class="effect-log" role="status" aria-live="polite"><div>${escHtml(t.text)}${t.remaining ? ` <span class="effect-log-more">＋${t.remaining}</span>` : ''}</div></div>` : ''; })()}

        ${effectChoiceHtml}

        ${showBurstPanel ? `
          <div class="burst-box">
            ${decisionLampBarHtml('burst', true)}
            💥 你的爆發條件達成了！
            ${state.pendingBurstHint.uids.map((uid) => `<button class="burst-activate-btn" data-uid="${uid}">發動爆發</button>`).join('')}
            <button id="skip-burst-btn">先不用</button>
          </div>
        ` : ''}

        ${state.pendingSoulChoice && state.pendingSoulChoice.playerIdx === ctx.viewer ? `
          <div class="burst-box soul-choice-box" role="dialog" aria-label="契約魂狀態選擇">
            👻 契約卡「${escHtml(safeCard(db,state.pendingSoulChoice.cardId).nameZh || safeCard(db,state.pendingSoulChoice.cardId).name)}」因對手離場：要保留為魂狀態嗎？
            <button id="soul-accept-btn">保留魂狀態</button>
            <button id="soul-decline-btn">不保留（進棄牌區）</button>
          </div>
        ` : ''}

        ${state.pendingUTriggerResult ? `
          <div class="utrigger-box">
            🎯 U觸發：翻開${state.pendingUTriggerResult.defenderIdx === ctx.viewer ? '自己' : '對手'}牌庫最上面
            「${escHtml((safeCard(db,state.pendingUTriggerResult.milledCardId).nameZh || safeCard(db,state.pendingUTriggerResult.milledCardId).name))}」（費${state.pendingUTriggerResult.milledCost}），
            ${state.pendingUTriggerResult.hit ? '<strong>命中！</strong>效果發動（抽1張牌）' : '未命中'}
          </div>
        ` : ''}

        ${(opp.soulStateZone?.length || opp.mirageZone?.length) ? `<div class="soul-mirage-zone soul-mirage-zone--opp" aria-label="對手魂狀態與幻影區">
          ${(opp.soulStateZone || []).map((c) => `<span class="tag tag--soul">對手魂狀態：${escHtml(safeCard(db,c.cardId).nameZh || safeCard(db,c.cardId).name)}</span>`).join('')}
          ${(opp.mirageZone || []).map((c) => `<span class="tag tag--mirage">對手幻影設置中：${escHtml(safeCard(db,c.cardId).nameZh || safeCard(db,c.cardId).name)}</span>`).join('')}
        </div>` : ''}
        ${(me.soulStateZone?.length || me.mirageZone?.length) ? `<div class="soul-mirage-zone">
          ${(me.soulStateZone || []).map((c) => `<span class="tag tag--soul">魂狀態：${escHtml((safeCard(db,c.cardId).nameZh || safeCard(db,c.cardId).name))}</span>
            ${ctx.isMyTurnMain || ctx.isFlashPriority ? `<button class="soul-kourin-btn" data-uid="${c.uid}">契約煌臨${ctx.isFlashPriority && !ctx.isMyTurnMain ? '（Flash）' : ''}</button>` : ''}${ctx.isMyTurnMain ? `<button class="soul-summon-btn" data-uid="${c.uid}">重新召喚</button>` : ''}`).join('')}
          ${(me.mirageZone || []).map((c) => `<span class="tag tag--mirage">幻影設置中：${escHtml((safeCard(db,c.cardId).nameZh || safeCard(db,c.cardId).name))}</span>`).join('')}
        </div>` : ''}

        ${sel ? `
          <div class="selection-box">
            ${sel.type === 'kourin' ? (() => {
              const k = safeCard(db,me.hand[sel.handIndex]).kourin || {};
              const condText = k.condition?.text || (k.targetFamily?.length ? `限 ${k.targetFamily.join('/')} 系` : '不限條件');
              return `煌臨：點自己場上要疊放的精靈（${escHtml(condText)}，消耗1點可用核心）`;
            })() : ''}
            ${sel.type === 'ultimate' ? `究極召喚：點選 ${(safeCard(db,me.hand[sel.handIndex]).summonCondition?.value ?? 0)} 張自己場上的卡作為犧牲（已選 ${sel.chosen.length} 張）` : ''}
            ${sel.type === 'soulKourin' ? '契約煌臨：點自己場上要疊放的精靈（消耗1點可用核心）' : ''}
            ${sel.type === 'coreMove' ? '搬核心：點自己另一張卡，把1顆核心搬過去（來源核心太少會消滅）' : ''}
            ${sel.type === 'directBrave' ? '合體召喚：點自己場上要合體的精靈' : ''}
            ${sel.type === 'combine' ? '合體：點自己場上要合體的精靈' : ''}
            ${sel.type === 'ultimate' ? `<button id="confirm-ultimate-btn" ${sel.chosen.length >= (safeCard(db,me.hand[sel.handIndex]).summonCondition?.value ?? 0) ? '' : 'disabled'}>確認召喚</button>` : ''}
            <button id="cancel-selection-btn">取消</button>
          </div>
        ` : ''}

        ${(() => { const lp = attackLethalPlan106({ isMyAttackStep: ctx.isMyAttackStep, spectator: ctx.spectator, oppLife: opp.life, attackers: myAttackers.map((c) => ({ symbolCount: safeCard(db,c.cardId).symbolCount ?? 1, bravedSymbols: (c.bravedWith || []).filter((b) => !b.standby).reduce((n, b) => n + (safeCard(db,b.cardId).symbolCount ?? 0), 0) })) }); const ob = oppBlockersPlan109({ isMyAttackStep: ctx.isMyAttackStep, spectator: ctx.spectator, blockerBps: opp.field.filter((c) => isCombatType(c) && !c.exhausted).map((c) => c.bp) }); if (!lp.show && !ob.show) return ''; const text = [lp.show ? lp.text : '', ob.show ? ob.text : ''].filter(Boolean).join('・'); return `<div class="${lp.show ? lp.className : ob.className}" title="${escHtml([lp.title, ob.title].filter(Boolean).join('；'))}" role="status">${escHtml(text)}</div>`; })()}
        ${(() => { const ed = endTurnDefensePlan109({ step: state.step, isMine: state.activePlayerIndex === ctx.viewer, spectator: ctx.spectator, blockers: myBlockers.length, blockerBps: myBlockers.map((c) => c.bp), exhausted: me.field.filter((c) => isCombatType(c) && c.exhausted).length, playableCount }); if (ed.show) return `<div class="${ed.className}" title="${escHtml(ed.title)}" role="status">${escHtml(ed.text)}</div>`; const ch = cheapestHandPlan109({ isMyTurnMain: ctx.isMyTurnMain, spectator: ctx.spectator, costs: me.hand.filter(Boolean).map((id) => playCostTotal(safeCard(db,id), me)), reserve: me.reserve }); if (ch.show) return `<div class="${ch.className}" title="${escHtml(ch.title)}" role="status">${escHtml(ch.text)}</div>`; const mp = mainPlayablePlan108({ isMyTurnMain: ctx.isMyTurnMain, spectator: ctx.spectator, count: playableCount, reserve: me.reserve, handCount: me.hand.filter(Boolean).length }); return mp.show ? `<div class="${mp.className}" title="${escHtml(mp.title)}" role="status">${escHtml(mp.text)}</div>` : ''; })()}
        ${ctx.isMyAttackStep && myAttackers.some((c) => /指定してアタック/.test(safeCard(db,c.cardId).text || '')) ? `
          <div class="attack-controls">
            <h4>指定攻擊（直接打對手精靈）</h4>
            ${myAttackers.filter((c) => /指定してアタック/.test(safeCard(db,c.cardId).text || '')).map((c) =>
              opp.field.filter((t) => isCombatType(t))
                .map((t) => { const oc = designatedAttackPreviewPlan106({ attackerBp: c.bp, targetBp: t.bp }); return `<button class="attack-btn" data-uid="${c.uid}" data-designated="${t.uid}"${oc.show ? ` title="${escHtml(oc.title)}"` : ''}>${escHtml((safeCard(db,c.cardId).nameZh || safeCard(db,c.cardId).name))} 指定攻擊 ${escHtml((safeCard(db,t.cardId).nameZh || safeCard(db,t.cardId).name))}${oc.show ? ` <span class="${oc.className}">${escHtml(oc.text)}</span>` : ''}</button>`; }).join('')
            ).join('')}
          </div>
        ` : ''}
        </div>
        </div>

        <!-- 批次36：選單/結束回合/任務框移出 bf-topstack。過去它們在
             pointer-events:none 且有 transform 的容器內，直式 bottom:216px
             相對容器（高約100px）計算，結束回合按鈕被推到畫面外消失。
             移到 battlefield 直接子層後，絕對定位相對全屏戰場，橫直式都常駐。 -->
        <button type="button" id="bf-menu-btn" class="bf-menu-btn" aria-label="選單" title="選單"><span class="bf-menu-icon" aria-hidden="true"><span></span><span></span><span></span></span></button>
        ${match?.aiPacing ? '<button type="button" id="ai-skip-btn" class="ai-skip-btn">⏩ 跳過 AI 演出</button>' : ''}
        ${menuOpen ? `<div class="bf-menu" role="menu">
          <button id="quit-btn">← ${ctx.spectator ? '離開觀戰' : '離開對局'}</button>
          ${!ctx.spectator && state.winner === null ? '<button id="surrender-btn" class="bf-menu-surrender">🏳️ 投降</button>' : ''}
          <label class="board-toggle"><input type="checkbox" id="hints-toggle" ${ctx.hintsOn === false ? '' : 'checked'} /> 行動提示</label>
          <label class="board-toggle"><input type="checkbox" id="auto-steps-toggle" ${ctx.autoStepsOn === false ? '' : 'checked'} /> 自動步驟</label>
          <label class="board-toggle" title="手上沒有可用的 Flash 魔法/煌臨時，自動放棄 Flash 優先權，少點兩下"><input type="checkbox" id="flash-auto-pass-toggle" ${ctx.flashAutoPass ? 'checked' : ''} /> Flash 自動略過（沒得打時）</label><button type="button" id="flash-prompt-mode-btn-menu">${escHtml(ctx.flashPrompt?.label || '⚡提示：自動')}（點切換三檔）</button>
          <div class="bf-menu-keys hint-small">⌨️ 鍵盤：1~9 選手牌、Enter 操作卡片、←/→ 移動焦點、E 下一步、P 不用 Flash/不攔截、L 紀錄、M 選單、Esc 關閉</div>
          ${roomCode ? `<div class="room-code">房號：${roomCode}</div>
          <button type="button" id="copy-invite-btn" data-room-code="${escHtml(roomCode)}">🔗 複製邀請連結</button>` : ''}
          <button type="button" class="escape-cancel-btn">🆘 取消目前選擇（卡住時）</button>
          <button type="button" class="escape-rerender-btn">🔄 重新整理畫面</button>
          ${ctx.pendingLabel ? `<div class="bf-menu-hint hint-small">目前狀態：${escHtml(ctx.pendingLabel)}。${escHtml(ctx.pendingEscape || '')}</div>` : ''}
          <button type="button" id="rules-quick-btn">📜 規則速查（八步驟能做什麼）</button>
          <div class="bf-menu-version hint-small">版本 ${APP_VERSION}</div>
          <button type="button" id="copy-diagnostics-btn">🐞 複製診斷資訊（回報問題）</button>
          <div class="bf-menu-hint hint-small diagnostic-guide">${escHtml(diagnosticGuide({ errorCount: loadErrorLog(sessionStorage).length, inBattle: true }))}</div>
          ${lastBoardDiag?.hint ? `<div class="bf-menu-hint hint-small">${escHtml(lastBoardDiag.hint)}</div>` : ''}
        </div>` : ''}

        ${ctx.stuckHint ? `<div class="bf-stuck-hint" role="alert">🆘 好像卡住了：${escHtml(ctx.pendingLabel || '等待操作')}。${escHtml(ctx.pendingEscape || '')}
          <button type="button" class="escape-cancel-btn">取消目前選擇</button>
          <button type="button" class="escape-rerender-btn">重新整理畫面</button>
          <button type="button" id="stuck-dismiss-btn">我知道了</button></div>` : ''}
        <button id="next-step-btn" class="bf-next${openingFlags.hideNextStep ? ' bf-next--opening-hidden' : ''}${state.winner !== null ? ' bf-next--gameover' : ''}" data-leave-guard-key="${escHtml(leaveGuard.key)}" data-leave-guard-label="${escHtml(leaveGuard.confirmLabel)}" ${ctx.canAdvance && !openingFlags.hideNextStep ? '' : 'disabled'}${openingFlags.hideNextStep ? ' aria-hidden="true" tabindex="-1"' : ''}>${ctx.spectator ? '👀 觀戰中（唯讀）' : (decisionButtonLabel({ opening: openingFlags.opening, isMyTurn: state.activePlayerIndex === ctx.viewer, isFlashPriority: ctx.isFlashPriority, isBlockDecision: ctx.isBlockDecision, pendingEffectMine: !!state.pendingEffectChoice && state.pendingEffectChoice.playerIdx === ctx.viewer, pendingBurstMine: !!state.pendingBurstHint && state.pendingBurstHint.ownerIdx === ctx.viewer, pendingAttack: !!state.pendingAttack }) || nextStepLabel({ step: state.step, format: state.format, turnNumber: state.turnNumber, isMyTurn: state.activePlayerIndex === ctx.viewer }))}</button>

        ${(() => { const chip = flashToggleChipPlan102({ mode: ctx.flashPrompt?.mode, spectator: !!ctx.spectator }); return chip.show && state.winner === null && !openingFlags.opening ? `<button type="button" id="flash-toggle-chip" class="${chip.className}" title="${escHtml(chip.hint)}（點切換三檔）" aria-label="${escHtml(chip.ariaLabel)}">${escHtml(chip.label)}</button>` : ''; })()}
        ${ctx.mission ? `<div class="mission-box bf-mission" role="dialog" aria-label="教學任務">
          <div class="mission-head">🎓 ${escHtml(ctx.mission.title)}<span class="mission-count">${ctx.mission.index + 1} / ${ctx.mission.total || TUTORIAL_MISSIONS.length}</span></div>
          <p class="mission-text">${escHtml(ctx.mission.text)}</p>
          <p class="mission-guide" role="status">${escHtml(tutorialMissionGuide({ index: ctx.mission.index, total: ctx.mission.total, chapter2: ctx.mission.chapter2, auto: ctx.mission.auto, done: ctx.mission.done }))}</p>
          <div class="mission-nav">
            <button id="mission-back" type="button" ${ctx.mission.canBack ? '' : 'disabled'}>◀ 上一個</button>
            <button id="mission-auto" type="button" aria-pressed="${!!ctx.mission.auto}">${ctx.mission.auto ? '⏸ 停止自動' : '▶ 自動'}</button>
            <button id="mission-next" type="button">知道了，下一個 ▶</button>
            <button id="mission-skip" type="button">跳過教學</button>
          </div>
        </div>` : ''}


        ${handSheetHtml}

        <div class="hand bf-hand${portraitHandAudit({ width: vp.width, height: vp.height, handCount: me.hand.length }).scrollable ? ' bf-hand--scrollable' : ''}">
          ${(() => { const ha = portraitHandAudit({ width: vp.width, height: vp.height, handCount: me.hand.length }); return ha.scrollHint ? `<div class="bf-hand-scroll-hint" role="status">${escHtml(ha.scrollHint)}</div>` : ''; })()}
          <div class="hand-cards bf-fan" style="--fan-overlap:${fanOverlap(me.hand.length)}px" aria-label="${ctx.spectator ? `${escHtml(playerName(ctx.viewer))} 的手牌（觀戰隱藏）` : '你的手牌'} ${me.hand.length} 張">
            ${me.hand.map((cardId, i) => {
              const fan = fanTransform(i, me.hand.length);
              const fanStyle = `style="--fan-rot:${fan.rotate}deg;--fan-y:${fan.translateY}px;z-index:${selHand && selHand.index === i ? 40 : fan.zIndex}"`;
              if (cardId === null) return `<div class="hand-card hand-card--back" ${fanStyle}>🂠</div>`;
              const card = safeCard(db,cardId);
              const costTotal = playCostTotal(card, me);
              const status = handCardStatus(card, {
                isMyTurnMain: ctx.isMyTurnMain, isFlashPriority: ctx.isFlashPriority,
                reserve: me.reserve, costTotal,
              });
              const drawnCount = Math.min(fx?.diff.handGrewBy || 0, me.hand.length);
              const drawnIdx = i - (me.hand.length - drawnCount);
              const drawnClass = drawnCount > 0 && drawnIdx >= 0 ? ' hand-card--drawn' : '';
              const selectedClass = selHand && selHand.index === i ? ' hand-card--selected' : '';
              return `<div class="hand-card${status.playable ? ' hand-card--playable' : ' hand-card--unplayable'}${drawnClass}${selectedClass}" data-idx="${i}" data-card-id="${card.id}" ${fanStyle} title="${escHtml(card.nameZh || card.name)}（點一下操作、長按看效果）" tabindex="0" role="button" aria-pressed="${selHand && selHand.index === i ? 'true' : 'false'}" aria-label="${escHtml(handCardAriaLabel(card, { index: i, costTotal, playable: status.playable }))}">
                ${cardArtHtml(card, { small: true, eager: true, priority: 'high' })}
                ${(() => { const cs = handCostShortPlan106({ costTotal, reserve: me.reserve, isMyTurnMain: ctx.isMyTurnMain, isFlashPriority: ctx.isFlashPriority, spectator: ctx.spectator }); return `<span class="${cs.className}" title="${escHtml(cs.title)}">${costTotal}${cs.show ? ` ${escHtml(cs.text)}` : ''}</span>`; })()}
                ${(() => { const b = handPlayableBadgePlan103({ playable: status.playable, isMyTurnMain: ctx.isMyTurnMain, isFlashPriority: ctx.isFlashPriority, spectator: ctx.spectator }); return b.show ? `<span class="${b.className}" aria-hidden="true">${b.text}</span>` : ''; })()}
                <div class="hc-name">${escHtml(card.nameZh || card.name)}${card.contractCard ? ' <span class="tag tag--contract">契約</span>' : ''}</div>
                ${colorBadgesHtml(card.colors)}
              </div>`;
            }).join('') || '<p class="hint-small bf-nohand">（沒有手牌）</p>'}
          </div>
        </div>

        ${logOpen ? `<div class="bf-log-drawer" role="dialog" aria-label="對戰紀錄">
          <div class="bf-log-head"><strong>對戰紀錄（★ 關鍵事件・點卡名標籤看效果）</strong><button type="button" id="bf-log-close">✕</button></div>
          <div class="bf-log-filters" role="group" aria-label="紀錄篩選">${LOG_FILTERS.map((f) => `<button type="button" class="bf-log-filter-btn${logFilter === f.id ? ' active' : ''}" data-log-filter="${f.id}" aria-pressed="${logFilter === f.id}">${f.label}（${logCounts[f.id] || 0}）</button>`).join('')}</div>
          <div class="bf-log-guide hint-small">${escHtml(turnCountGuide(state.turnNumber))}</div>
          <div class="bf-log-rows">${logRows || `<div class="bf-log-row">${logFilter === 'all' ? '（還沒有紀錄）' : '（這個篩選還沒有紀錄，換「全部」看完整紀錄）'}</div>`}</div>
        </div>` : ''}

        ${showRotate ? `<div class="bf-rotate-overlay" role="dialog" aria-label="請旋轉手機">
          <div class="bf-rotate-phone" aria-hidden="true">📱</div>
          <div class="bf-rotate-text">請把手機轉成橫式<br><span>戰場會全屏展開，卡圖完整放大</span></div>
          <button type="button" id="bf-rotate-dismiss">仍要直式玩</button>
        </div>` : ''}
      </div>
    `;
  }

  function wireBoardControls(cb) {
    lastBoardCallbacks = cb;
    root.querySelector('#quit-btn')?.addEventListener('click', () => {
      if (confirm(cb.quitWarning || '確定離開對局？')) cb.onQuit();
    });
    root.querySelector('#next-step-btn')?.addEventListener('click', (e) => {
      const btn = e.currentTarget;
      if (btn.disabled) return; // 重複點擊保護：避免連按跳過自己攻擊步驟
      // 批次102 離開步驟守門＋批次118 延長 20 秒（06:00 實測 6 秒
      // 兩次來不及）：第一次只提醒，20 秒內再按才離開；期間做其他
      // 動作使可打/可攻數改變時 key 失效、自動解除。
      const guardKey = btn.dataset.leaveGuardKey || '';
      if (guardKey && !(leaveGuardArm.key === guardKey && Date.now() - leaveGuardArm.at <= LEAVE_GUARD_WINDOW_MS)) {
        leaveGuardArm = { key: guardKey, at: Date.now() };
        btn.textContent = btn.dataset.leaveGuardLabel || '⚠️ 再按一次離開';
        btn.classList.add('bf-next--guard');
        btn.setAttribute('aria-live', 'assertive');
        setTimeout(() => { if (btn.isConnected) renderBoard(); }, LEAVE_GUARD_WINDOW_MS + 100);
        return;
      }
      leaveGuardArm = { key: '', at: 0 };
      btn.disabled = true; const orig = btn.textContent; btn.textContent = '⏳ 處理中…';
      requestAnimationFrame(() => { try { cb.onNextStep(); } finally {
        setTimeout(() => { if (btn.isConnected) { btn.disabled = false; btn.textContent = orig; } }, 600);
      } });
    });
    root.querySelectorAll('.mulligan-btn').forEach((b) => b.addEventListener('click', () => cb.onMulligan?.(b.dataset.redraw === '1')));
    root.querySelectorAll('.rps-btn,.mulligan-btn,.coin-btn,.first-choice-btn').forEach((b) => b.addEventListener('pointerdown', () => b.classList.add('btn--pressed')));
    root.querySelectorAll('.rps-btn').forEach((b) => b.addEventListener('click', () => {
      root.querySelectorAll('.rps-btn,.coin-btn').forEach((x) => { x.disabled = true; });
      b.classList.add('btn--pressed'); b.textContent += '（已出招…）'; // 批次54：第一次出招即時回饋
      cb.onRps?.(b.dataset.rps);
    }));
    root.querySelector('.coin-btn')?.addEventListener('click', () => cb.onCoinToss?.());
    root.querySelectorAll('.first-choice-btn').forEach((b) => b.addEventListener('click', () => cb.onChooseFirst?.(b.dataset.first)));
    root.querySelector('#quit-btn-2')?.addEventListener('click', (e) => guardStart(e.currentTarget, () => cb.onQuit(), '⏳ 回選單…')); // 批次50 防連點
    // 批次43：換預組再戰——回選單並捲到單機表單選預組處。
    root.querySelector('#change-deck-btn')?.addEventListener('click', (e) => guardStart(e.currentTarget, () => {
      cb.onQuit();
      setTimeout(() => {
        document.querySelector('#mode-body')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        document.querySelector('#mode-body select')?.focus?.();
      }, 60);
    }, '⏳ 回選單選預組…'));
    root.querySelector('#surrender-btn')?.addEventListener('click', () => {
      // 投降加確認：防誤觸，投降後對手直接獲勝、本場記敗場。
      if (confirm('確定要投降嗎？投降後對手直接獲勝，本場會記錄為敗場。')) {
        menuOpen = false;
        cb.onSurrender?.();
      }
    });
    root.querySelector('#rematch-btn')?.addEventListener('click', (e) => guardStart(e.currentTarget, () => cb.onRematch?.()));
    root.querySelector('#rematch-decline-btn')?.addEventListener('click', (e) => guardStart(e.currentTarget, () => cb.onRematchDecline?.(), '⏳ 處理中…'));
    root.querySelector('#bf-log-btn')?.addEventListener('click', () => { logOpen = !logOpen; renderBoard(); });
    root.querySelector('#bf-pixi-btn')?.addEventListener('click', () => {
      setPixiEnabled(localStorage, !pixiEnabled(localStorage)); renderBoard();
    });
    root.querySelector('#bf-log-close')?.addEventListener('click', () => { logOpen = false; renderBoard(); });
    root.querySelectorAll('[data-log-filter]').forEach((b) => b.addEventListener('click', () => { logFilter = b.dataset.logFilter; renderBoard(); }));
    root.querySelector('#bf-menu-btn')?.addEventListener('click', () => { menuOpen = !menuOpen; renderBoard(); });
    root.querySelector('#ai-skip-btn')?.addEventListener('click', () => skipAiPacing());
    // 批次45 逃生門：取消選擇/重繪/關閉卡住提示，任何 pending 狀態都可用。
    root.querySelectorAll('.escape-cancel-btn').forEach((b) => b.addEventListener('click', () => {
      selectionMode = null; menuOpen = false;
      if (match) { match.stuckHint = false; match.lastProgressAt = Date.now(); }
      renderBoard();
    }));
    root.querySelectorAll('.escape-rerender-btn').forEach((b) => b.addEventListener('click', () => {
      menuOpen = false;
      if (match) { match.stuckHint = false; match.lastProgressAt = Date.now(); }
      renderBoard();
    }));
    root.querySelector('#stuck-dismiss-btn')?.addEventListener('click', () => {
      if (match) { match.stuckHint = false; match.lastProgressAt = Date.now(); }
      renderBoard();
    });
    root.querySelector('#copy-invite-btn')?.addEventListener('click', (e) =>
      copyInviteLink(e.currentTarget.dataset.roomCode, e.currentTarget));
    root.querySelector('#copy-diagnostics-btn')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const lastError = formatErrorLog(loadErrorLog(sessionStorage))
        || (() => { try { return sessionStorage.getItem('bs_last_error') || ''; } catch { return ''; } })();
      const report = buildDiagnosticReport({
        version: APP_VERSION,
        ...(lastBoardDiag || {}),
        online: navigator.onLine,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        standalone: window.matchMedia?.('(display-mode: standalone)')?.matches || navigator.standalone === true,
        userAgent: navigator.userAgent,
        lastError,
        now: new Date().toISOString(),
      });
      try {
        await navigator.clipboard.writeText(report);
        const orig = btn.textContent;
        btn.textContent = '✅ 已複製，貼給開發者即可';
        setTimeout(() => { btn.textContent = orig; }, 2200);
      } catch {
        prompt('複製這段診斷資訊傳給開發者：', report);
      }
    });
    root.querySelector('#bf-rotate-dismiss')?.addEventListener('click', () => { rotateOverlayDismissed = true; renderBoard(); });
    // 批次89：點爆發區看自己埋伏卡（對手只顯示覆蓋保密）。
    root.querySelectorAll('.bf-burst[data-burst-owner]').forEach((el) => {
      el.addEventListener('click', (e) => { e.stopPropagation(); openBurstPeek(el.dataset.burstOwner); });
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openBurstPeek(el.dataset.burstOwner); }
      });
    });
    // 批次90：棄牌區整區可點看卡效果（看內容鈕保留）；生命區點看說明。
    root.querySelectorAll('.bf-trash[data-trash-owner]').forEach((el) => {
      el.addEventListener('click', (e) => { e.stopPropagation(); openTrashViewer(el.dataset.trashOwner); });
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openTrashViewer(el.dataset.trashOwner); }
      });
    });
    root.querySelectorAll('.bf-life[data-life-owner]').forEach((el) => {
      el.addEventListener('click', (e) => { e.stopPropagation(); openLifeInfo(el.dataset.lifeOwner); });
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openLifeInfo(el.dataset.lifeOwner); }
      });
    });
    // 批次91：儲備/牌庫整區可點看說明（鍵盤 Enter/空白也可開）。
    root.querySelectorAll('.bf-reserve[data-reserve-owner]').forEach((el) => {
      el.addEventListener('click', (e) => { e.stopPropagation(); openReserveInfo(el.dataset.reserveOwner); });
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openReserveInfo(el.dataset.reserveOwner); }
      });
    });
    root.querySelectorAll('.bf-deck[data-deck-owner]').forEach((el) => {
      el.addEventListener('click', (e) => { e.stopPropagation(); openDeckInfo(el.dataset.deckOwner); });
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDeckInfo(el.dataset.deckOwner); }
      });
    });
    root.querySelector('#rules-quick-btn')?.addEventListener('click', () => { menuOpen = false; openRulesQuickRef(); });
    root.querySelector('#hand-sheet-close')?.addEventListener('click', () => { selectedHand = null; renderBoard(); });
    root.querySelector('#hand-sheet-cancel')?.addEventListener('click', () => { selectedHand = null; renderBoard(); });
    root.querySelectorAll('.bf-fan .hand-card[data-card-id]').forEach((el) => {
      // 批次46：長按（450ms）直接放大看效果；批次60：拖曳狀態改存外層
      // handDragSession，render 換節點後新節點 handler 接續同一 session，
      // 跟手位移由 renderBoard 套回，拖曳不再中斷、click 抑制跨節點有效。
      let pressTimer = null;
      const cancelPress = () => { if (pressTimer) clearTimeout(pressTimer); pressTimer = null; };
      const selectThisHand = () => {
        const idx = Number(el.dataset.idx);
        // 批次121：點手牌一律選取＋開操作面板，不 toggle 關閉
        // （舊 toggle 在狀態殘留時第一次點只抬起不開面板）。
        selectedHand = { index: idx, cardId: el.dataset.cardId,
          handSig: handSignature124(lastBoardState?.players?.[lastBoardViewer]?.hand) };
        el.classList.toggle('hand-card--selected', !!selectedHand);
        cb.onSelectHand?.();
        renderBoard({ force: true });
      };
      const mySession = () => (handDragSession
        && handDragSession.idx === Number(el.dataset.idx)
        && handDragSession.cardId === el.dataset.cardId ? handDragSession : null);
      el.addEventListener('pointerdown', (e) => {
        el.classList.add('hand-card--pressed'); // 批次52 首次點擊即時回饋
        handDragSession = createHandDragSession({
          idx: el.dataset.idx, cardId: el.dataset.cardId,
          x: e.clientX || 0, y: e.clientY || 0,
        });
        const session = handDragSession;
        pressTimer = setTimeout(() => {
          if (handDragSession === session && !session.dragging) {
            session.longPressed = true;
            openCardZoom(safeCard(db, el.dataset.cardId));
          }
        }, 450);
      });
      // 批次59 手牌拖曳跟手；批次60 session 跨 render，換節點後繼續跟手。
      el.addEventListener('pointermove', (e) => {
        const session = mySession();
        if (!session || session.longPressed) return;
        updateHandDragSession(session, { x: e.clientX || 0, y: e.clientY || 0 });
        if (session.dragging) {
          cancelPress();
          el.classList.add('hand-card--dragging');
          el.style.transform = dragTransform(session.dx, session.dy);
        }
      });
      // 批次58：短按在 pointerup 直接選取；後續 click 以 session 時間窗抑制。
      el.addEventListener('pointerup', (e) => {
        cancelPress();
        const session = mySession();
        el.classList.remove('hand-card--dragging'); el.style.transform = '';
        if (session && !session.longPressed) {
          updateHandDragSession(session, { x: e.clientX || 0, y: e.clientY || 0 });
          const gesture = classifyHandGesture({
            dx: session.dx, dy: session.dy,
            durationMs: Date.now() - session.downAt,
          });
          if (gesture === 'tap' || gesture === 'drag-up') {
            session.suppressClickUntil = Date.now() + 600;
            selectThisHand();
          } else if (session.dragging) {
            session.suppressClickUntil = Date.now() + 600;
          }
          session.dragging = false;
        }
      });
      el.addEventListener('pointerleave', cancelPress);
      el.addEventListener('pointercancel', () => {
        cancelPress();
        if (mySession()) { handDragSession.dragging = false; handDragSession = null; }
      });
      el.addEventListener('contextmenu', (e) => { if (mySession()?.longPressed) e.preventDefault(); });
      el.addEventListener('click', () => {
        const session = mySession();
        if (session?.longPressed) { session.longPressed = false; return; }
        if (shouldSuppressHandClick(session)) return;
        selectThisHand();
      });
    });
    root.querySelector('#tutorial-hint-close')?.addEventListener('click', () => { setPref('bs_hints_on', false); cb.onCloseTutorialHint?.(); renderBoard(); });
    root.querySelector('#hints-toggle')?.addEventListener('change', (e) => { setPref('bs_hints_on', e.target.checked); renderBoard(); });
    root.querySelector('#rotate-hint-close')?.addEventListener('click', () => { setPref('bs_rotate_hint', false); renderBoard(); });
    root.querySelector('#auto-steps-toggle')?.addEventListener('change', (e) => { setPref('bs_auto_steps', e.target.checked); renderBoard(); });
    root.querySelector('#flash-auto-pass-toggle')?.addEventListener('change', (e) => { setPref(FLASH_AUTO_PASS_KEY, e.target.checked); flashAutoSig = null; renderBoard(); });
    root.querySelector('#mission-next')?.addEventListener('click', () => {
      const lm = match; if (!lm) return;
      clearTimeout(lm.missionTimer);
      if (lm.missionReview) { lm.missionReview = null; }
      else if (lm.currentMissionId === 'ch2-done') { lm.chapter2DoneShown = true; }
      else {
        // 「知道了，下一個」＝跳過目前任務（第二章跳過不記完成進度）。
        const list = lm.missionList || TUTORIAL_MISSIONS;
        const m = list.find((x) => x.id === lm.currentMissionId)
          || list.find((x) => (root.querySelector('.mission-head')?.textContent || '').includes(x.title));
        lm.missionSeen = lm.missionSeen || [];
        if (m && !lm.missionSeen.includes(m.id)) lm.missionSeen.push(m.id);
      }
      renderBoard();
    });
    root.querySelector('#mission-back')?.addEventListener('click', () => {
      const lm = match; if (!lm?.missionSeen?.length) return;
      lm.missionReview = lm.missionSeen[lm.missionSeen.length - 1];
      renderBoard();
    });
    root.querySelector('#mission-auto')?.addEventListener('click', () => {
      const lm = match; if (!lm) return;
      lm.missionAuto = !lm.missionAuto;
      if (!lm.missionAuto) clearTimeout(lm.missionTimer);
      renderBoard();
    });
    root.querySelector('#mission-skip')?.addEventListener('click', () => {
      const lm = match; if (!lm) return;
      clearTimeout(lm.missionTimer);
      lm.missionsSkipped = true;
      renderBoard();
    });
    root.querySelectorAll('[data-zoom-card]').forEach((el) => {
      el.addEventListener('click', () => openCardZoom(safeCard(db,el.dataset.zoomCard)));
    });
    root.querySelectorAll('.play-btn').forEach((btn) => {
      btn.addEventListener('click', () => cb.onPlay(Number(btn.dataset.idx)));
    });
    root.querySelectorAll('.setburst-btn').forEach((btn) => {
      btn.addEventListener('click', () => cb.onSetBurst(Number(btn.dataset.idx)));
    });
    root.querySelectorAll('.direct-brave-btn').forEach((btn) => {
      btn.addEventListener('click', () => cb.onStartDirectBrave(Number(btn.dataset.idx)));
    });
    root.querySelectorAll('.combine-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => { e.stopPropagation(); cb.onStartCombine(btn.dataset.uid); });
    });
    root.querySelectorAll('.separate-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => { e.stopPropagation(); cb.onSeparateBrave(btn.dataset.uid, btn.dataset.braveCardId || null); });
    });
    // 批次27：核心自由移動按鈕（主要步驟）。
    root.querySelectorAll('.core-expand-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => { e.stopPropagation(); coreExpandedUids.clear(); coreExpandedUids.add(btn.dataset.uid); renderBoard(); }); // 批次53 同時只展開一張，擁擠場面不互相重疊
    });
    root.querySelectorAll('.core-collapse-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => { e.stopPropagation(); coreExpandedUids.delete(btn.dataset.uid); renderBoard(); });
    });
    root.querySelectorAll('.core-plus-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => { e.stopPropagation(); cb.onAttachCore?.(btn.dataset.uid); });
    });
    // 批次89：會消滅先跳自製對話框，確認才執行（不用原生 confirm）。
    const guardCoreVanish = (btn, action) => {
      if (!btn.dataset.vanish) { action(); return; }
      openCoreVanishDialog(btn.dataset.vanishConfirm, action);
    };
    root.querySelectorAll('.core-minus-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        guardCoreVanish(btn, () => cb.onDetachCore?.(btn.dataset.uid));
      });
    });
    root.querySelectorAll('.core-move-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        guardCoreVanish(btn, () => cb.onStartCoreMove?.(btn.dataset.uid));
      });
    });
    root.querySelectorAll('.soul-swap-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        cb.onSwapSoulCore?.(btn.dataset.uid || null);
      });
    });
    root.querySelectorAll('.soul-attach-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => { e.stopPropagation(); cb.onAttachSoulCore?.(btn.dataset.uid); });
    });
    root.querySelectorAll('.soul-detach-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        guardCoreVanish(btn, () => cb.onDetachSoulCore?.(btn.dataset.uid));
      });
    });
    root.querySelectorAll('.kourin-btn').forEach((btn) => {
      btn.addEventListener('click', () => cb.onStartKourin(Number(btn.dataset.idx)));
    });
    root.querySelectorAll('.ultimate-btn').forEach((btn) => {
      btn.addEventListener('click', () => cb.onStartUltimate(Number(btn.dataset.idx)));
    });
    root.querySelector('#confirm-ultimate-btn')?.addEventListener('click', cb.onConfirmUltimate);
    root.querySelector('#cancel-selection-btn')?.addEventListener('click', cb.onCancelSelection);
    root.querySelectorAll('.field-card').forEach((el) => {
      // 批次99：長按場上卡放大看效果（短按維持攻擊/攔截/選取），
      // 長按後吞 click 防誤觸攻擊。
      let lpTimer = null, lpFired = false, lpX = 0, lpY = 0;
      el.addEventListener('pointerdown', (e) => {
        lpFired = false; lpX = e.clientX || 0; lpY = e.clientY || 0;
        clearTimeout(lpTimer);
        lpTimer = setTimeout(() => {
          if (fieldLongPressPlan99({ durationMs: 450, dx: 0, dy: 0 }).zoom && el.dataset.cardId) {
            lpFired = true; openCardZoom(safeCard(db, el.dataset.cardId));
          }
        }, 450);
      });
      el.addEventListener('pointermove', (e) => {
        if (lpTimer && !fieldLongPressPlan99({ durationMs: 450, dx: (e.clientX || 0) - lpX, dy: (e.clientY || 0) - lpY }).longPress) { clearTimeout(lpTimer); lpTimer = null; }
      });
      ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) => el.addEventListener(ev, () => { clearTimeout(lpTimer); lpTimer = null; }));
      el.addEventListener('contextmenu', (e) => { if (lpFired) e.preventDefault(); });
      el.addEventListener('click', () => {
        if (lpFired) { lpFired = false; return; }
        // 批次72：攔截判定優先於選取/詳情——攔截階段點精靈直接攔截，
        // 攔截前 Flash 階段點可攔截精靈給提示（不開詳情擋路）。
        const blockAction = blockClickAction({
          mine: el.dataset.owner === 'me',
          combat: el.classList.contains('field-card--can-block')
            || el.classList.contains('field-card--can-block-soon'),
          exhausted: el.classList.contains('field-card--exhausted'),
          isBlockDecision: el.classList.contains('field-card--can-block'),
          isDefender: el.classList.contains('field-card--can-block-soon'),
          flashPhase: el.classList.contains('field-card--can-block-soon') ? 'preBlock' : null,
        });
        if (blockAction === 'block') {
          cb.onDeclareBlock(el.dataset.uid);
        } else if (blockAction === 'flash-first') {
          coreFeedback = FLASH_FIRST_BLOCK_HINT;
          renderBoard();
        } else if (el.dataset.owner === 'me' && (cb.onSelectMyField && el.classList.contains('field-card--selectable'))) {
          cb.onSelectMyField(el.dataset.uid);
        } else if (el.classList.contains('field-card--can-attack')) {
          cb.onDeclareAttack(el.dataset.uid, null);
        } else if (el.dataset.cardId) {
          openCardZoom(safeCard(db,el.dataset.cardId));
        }
      });
    });
    root.querySelectorAll('.attack-btn').forEach((btn) => {
      btn.addEventListener('click', () => cb.onDeclareAttack(btn.dataset.uid, btn.dataset.designated || null));
    });
    // 批次92：攔截/Flash 決定按鈕改 root 委派（見 initPlayTab），重繪不失效。
    root.querySelectorAll('.burst-activate-btn').forEach((btn) => {
      btn.addEventListener('click', () => cb.onActivateBurst(btn.dataset.uid));
    });
    root.querySelector('#skip-burst-btn')?.addEventListener('click', cb.onSkipBurst);
    root.querySelector('#soul-accept-btn')?.addEventListener('click', () => cb.onResolveSoulChoice?.(true));
    root.querySelector('#soul-decline-btn')?.addEventListener('click', () => cb.onResolveSoulChoice?.(false));
    root.querySelectorAll('.soul-summon-btn').forEach((btn) => btn.addEventListener('click', () => cb.onSoulSummon(btn.dataset.uid)));
    root.querySelectorAll('.soul-kourin-btn').forEach((btn) => btn.addEventListener('click', () => {
      selectionMode = { type: 'soulKourin', soulUid: btn.dataset.uid };
      renderBoard();
    }));
    root.querySelectorAll('.set-mirage-btn').forEach((btn) => btn.addEventListener('click', () => cb.onSetMirage(Number(btn.dataset.idx))));
    root.querySelectorAll('.manifest-btn').forEach((btn) => btn.addEventListener('click', () => cb.onManifest(Number(btn.dataset.idx))));
    root.querySelectorAll('.effect-choice-btn').forEach((btn) => {
      btn.addEventListener('click', () => cb.onChooseEffect(btn.dataset.key));
      if (btn.dataset.targetUid) {
        btn.addEventListener('mouseenter', () => drawTargetLink(btn.dataset.targetUid));
        btn.addEventListener('focus', () => drawTargetLink(btn.dataset.targetUid));
        btn.addEventListener('mouseleave', () => clearTargetLink());
        btn.addEventListener('blur', () => clearTargetLink());
        // 批次87：手機無 hover——按下就畫連線並保留，拖移跟著換
        btn.addEventListener('pointerdown', (e) => {
          const plan = touchTargetLinkPlan({ pointerType: e.pointerType, event: 'pointerdown' });
          if (plan.draw) { targetLinkKeepUntil = Date.now() + plan.persistMs;
            drawTargetLink(btn.dataset.targetUid, plan.labelSuffix); }
        });
      }
    });
    root.querySelectorAll('.field-card--target-candidate, .field-card--selectable').forEach((el) => {
      el.addEventListener('mouseenter', () => drawTargetLink(el.dataset.uid));
      el.addEventListener('focus', () => drawTargetLink(el.dataset.uid));
      el.addEventListener('mouseleave', () => clearTargetLink());
      el.addEventListener('blur', () => clearTargetLink());
      // 批次87：觸控按下即連線（不靠 hover），按住拖到另一隻
      // 候選上連線跟著換，放開後保留 1.2 秒看清選了誰。
      el.addEventListener('pointerdown', (e) => {
        const plan = touchTargetLinkPlan({ pointerType: e.pointerType, event: 'pointerdown' });
        if (!plan.draw) return;
        targetLinkKeepUntil = Date.now() + plan.persistMs;
        drawTargetLink(el.dataset.uid, plan.labelSuffix);
        const move = (ev) => {
          const hit = document.elementFromPoint(ev.clientX, ev.clientY)
            ?.closest?.('.field-card--target-candidate, .field-card--selectable');
          if (hit?.dataset.uid) {
            targetLinkKeepUntil = Date.now() + plan.persistMs;
            drawTargetLink(hit.dataset.uid, plan.labelSuffix);
          }
        };
        const up = () => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
          setTimeout(() => clearTargetLink(true), plan.persistMs);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      });
    });
    root.querySelector('#skip-effect-btn')?.addEventListener('click', cb.onSkipEffect);
    // 批次29：optional 發動/不發動（search/chooseEffect/target 共用上方按鈕）。
    root.querySelector('#optional-accept-btn')?.addEventListener('click', () => cb.onResolveOptional?.(true));
    root.querySelector('#optional-decline-btn')?.addEventListener('click', () => cb.onResolveOptional?.(false));

    // 批次19 鍵盤操作：卡片 Enter/Space 等同點擊；全域快捷鍵見
    // accessibility.battleKeyAction。root.onkeydown 用覆寫避免每次
    // 重繪累積 listener；只在戰場存在時作用，設定頁打字不受影響。
    root.querySelectorAll('.hand-card[data-card-id], .field-card').forEach((el) => {
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          el.click();
        }
      });
    });
    root.onkeydown = (e) => {
      if (!root.querySelector('.battlefield')) return;
      const action = battleKeyAction({
        key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey,
        targetTag: e.target?.tagName, targetEditable: e.target?.isContentEditable,
      });
      if (!action) return;
      if (action.type === 'select-hand') {
        const el = root.querySelector(`.bf-fan .hand-card[data-idx="${action.index}"]`);
        if (el) { e.preventDefault(); el.focus(); el.click(); }
      } else if (action.type === 'next-step') {
        const btn = root.querySelector('#next-step-btn');
        if (btn && !btn.disabled) { e.preventDefault(); btn.click(); }
      } else if (action.type === 'pass') {
        const btn = root.querySelector('#pass-flash-btn')
          || root.querySelector('.block-choice-btn--pass');
        if (btn) { e.preventDefault(); btn.click(); }
      } else if (action.type === 'toggle-log') {
        e.preventDefault(); logOpen = !logOpen; renderBoard();
      } else if (action.type === 'toggle-menu') {
        e.preventDefault(); menuOpen = !menuOpen; renderBoard();
      } else if (action.type === 'close') {
        if (selectedHand || logOpen || menuOpen || selectionMode) {
          e.preventDefault();
          selectedHand = null; logOpen = false; menuOpen = false;
          selectionMode = null; // 批次41 P0：Esc 也取消搬核心/合體等選擇狀態
          renderBoard();
        }
      } else if (action.type === 'focus-prev' || action.type === 'focus-next') {
        const focusables = [...root.querySelectorAll(
          '.bf-fan .hand-card[data-card-id], .field-card')];
        if (!focusables.length) return;
        e.preventDefault();
        const cur = focusables.indexOf(document.activeElement);
        const delta = action.type === 'focus-next' ? 1 : -1;
        const next = cur === -1
          ? focusables[0]
          : focusables[(cur + delta + focusables.length) % focusables.length];
        next.focus();
      }
    };
  }

  renderSetup();
  // 邀請連結進站：直接切到對戰分頁（renderSetup 已切連線模式預填房號）。
  if (pendingInviteCode) {
    document.querySelector('.tab-btn[data-tab="play"]')?.click();
  }
  return { renderSetup, hasMatch: () => match !== null, startTutorialMatch, startTutorialChapter2, startGuidedTutorial };
}
