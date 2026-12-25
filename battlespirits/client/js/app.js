// 首屏只靜態載入卡片資料庫分頁需要的模組（批次16 效能）：
// 對戰（playUI＋引擎 game/effects/ai）、卡組編輯、戰績、教學、
// 錦標賽/推播、好友面板改動態 import，點到才抓——首屏 JS 從
// 約 1.67MB（51 模組）降到約 0.24MB（20 模組），手機首次開啟
// 不必等整個遊戲引擎下載解析完才看得到卡片搜尋。
// 例外：?room= 邀請連結進站會在資料載完後主動載 playUI 進對戰分頁；
// 推播同步/圖鑑徽章/好友在線登記在 idle 時背景載入，不擋首屏。
import { loadingGuide } from './batch55Ux.js'; // 批次55 載入體驗
import { diagnosticGuide } from './batch64Ux.js'; // 批次64 診斷引導
import { soundBgmGuide, keyboardGuide } from './batch65Ux.js'; // 批次65 音效/鍵盤引導
import { fontColorGuide, animSpeedGuide } from './batch66Ux.js'; // 批次66 字體色弱/動畫引導
import { loadDatabase } from './dataLoader.js';
import { deckStore } from './deckStore.js';
import { initCardsTab } from './cardsUI.js';
import { initSoundControls, setBgmScene, getSoundSettings, setSoundSettings, isBgmEnabled, setBgmEnabled, getBgmSettings, setBgmVolume, isDynamicBgmEnabled, setDynamicBgmEnabled } from './sound.js';
import { settingsSummary, volumePercent, percentVolume } from './settingsPanel.js'; // 批次49/50
import { initPwa, APP_VERSION, setOfflinePoolStatus } from './pwa.js'; // 批次62/63 卡池即時狀態＋張數
import { buildDiagnosticReport, recoveryHint } from './diagnostics.js'; // 批次26
import { recordError, loadErrorLog, formatErrorLog } from './entryGuard.js'; // 批次47
import { initAccessibility } from './accessibility.js';
import { loadNickname } from './profileCore.js'; // 批次41 首屏輕量
import { homeQuickLabel } from './batch52Ux.js'; // 批次52 入口文案
import { presenceSummary, banlistSections, chapterBanlistFilter, quickDeckStorageKey, quickAiDeckStorageKey, quickDifficultyStorageKey, resolveQuickDifficulty, resetQuickEntrySettings, nextResetConfirm, RESET_CONFIRM_LABEL, RESET_CONFIRM_WINDOW_MS } from './batch73Ux.js'; // 批次76 在線人數/禁限表/77 選預組/79 雙入口難度/80 一鍵重置

// 音效控制（頂欄靜音/音量）與首次互動解鎖 AudioContext，
// 在資料載入前就綁好，使用者第一下點擊就能解鎖。
initSoundControls();
initPwa(); // PWA 離線/安裝（不支援時靜默略過）

// 批次26：錯誤回報＋斷線自救。
// - 全域錯誤只記最近一筆到 sessionStorage（不含個資），診斷報告帶上。
// - 頂欄「🐞 回報問題」一鍵複製診斷（版本/所在分頁/連線/裝置）。
// - offline/online 事件顯示/隱藏離線自救橫幅（對局中另有盤面提示）。
try {
  window.addEventListener('error', (e) => {
    recordError(sessionStorage, `${e.message || 'error'} @ ${String(e.filename || '').split('/').pop()}:${e.lineno || '?'}`);
  });
  window.addEventListener('unhandledrejection', (e) => {
    recordError(sessionStorage, `promise: ${e.reason?.message || e.reason || 'unknown'}`);
  });
} catch { /* 非瀏覽器環境略過 */ }
{
  const reportBtn = document.getElementById('report-issue-btn');
  if (reportBtn) reportBtn.title = diagnosticGuide({ errorCount: loadErrorLog(sessionStorage).length });
  reportBtn?.addEventListener('click', async () => {
    const activeTab = document.querySelector('.tab-btn.active')?.dataset.tab || '';
    const lastError = formatErrorLog(loadErrorLog(sessionStorage));
    const report = buildDiagnosticReport({
      version: APP_VERSION,
      mode: document.body.classList.contains('in-battle') ? '對戰中' : `分頁:${activeTab || '未知'}`,
      online: navigator.onLine,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      standalone: window.matchMedia?.('(display-mode: standalone)')?.matches || navigator.standalone === true,
      userAgent: navigator.userAgent,
      lastError,
      now: new Date().toISOString(),
    });
    try {
      await navigator.clipboard.writeText(report);
      const orig = reportBtn.textContent;
      reportBtn.textContent = '✅ 已複製診斷';
      reportBtn.title = diagnosticGuide({ copied: true });
      setTimeout(() => { reportBtn.textContent = orig; }, 2200);
    } catch {
      prompt('複製這段診斷資訊傳給開發者：', report);
    }
  });
  const offlineBanner = document.getElementById('offline-banner');
  const syncOfflineBanner = () => {
    if (!offlineBanner) return;
    const hint = recoveryHint({ online: navigator.onLine, inBattle: document.body.classList.contains('in-battle') });
    offlineBanner.hidden = !hint;
    if (hint) offlineBanner.textContent = hint.text;
  };
  window.addEventListener('offline', syncOfflineBanner);
  window.addEventListener('online', syncOfflineBanner);
  syncOfflineBanner();
}
// 無障礙（批次10）：字體大小/色弱模式先套用再載資料，避免字體閃爍；
// 切換時重畫文字型顏色標籤處（戰場徽章靠 CSS 即時顯示，不用重畫對局）。
const a11y = initAccessibility({
  onChange: () => {
    if (cardsUIRef) cardsUIRef.render();
    if (deckUIRef) deckUIRef.renderEditor();
    if (statsUIRef) statsUIRef.render();
  },
});

// 設定面板（批次49）：與頂欄控制鏡像同步（改哪邊都一樣），
// 行動提示/自動步驟沿用 playUI 的 localStorage key。
{
  const panel = document.getElementById('settings-panel');
  const btn = document.getElementById('settings-btn');
  const $ = (id) => document.getElementById(id);
  const prefOn = (key) => { try { return localStorage.getItem(key) !== '0'; } catch { return true; } };
  const setPref = (key, on) => { try { localStorage.setItem(key, on ? '1' : '0'); } catch { /* ignore */ } };
  const syncSettingsPanel = () => {
    const a = a11y?.getSettings?.() || {};
    if ($('settings-anim-speed')) $('settings-anim-speed').value = a.animSpeed || 'normal';
    if ($('settings-font-size')) $('settings-font-size').value = a.fontSize || 'medium';
    if ($('settings-colorblind')) $('settings-colorblind').checked = !!a.colorblind;
    if ($('settings-exhaust-style')) $('settings-exhaust-style').value = a.exhaustStyle || 'art';
    if ($('settings-reveal-fx')) $('settings-reveal-fx').value = a.revealFx || 'always';
    if ($('settings-decision-wait-bar')) $('settings-decision-wait-bar').checked = a.decisionWaitBar !== false;
    if ($('settings-decision-cue-sound')) $('settings-decision-cue-sound').checked = a.decisionCueSound !== false;
    if ($('settings-leave-step-guard')) $('settings-leave-step-guard').checked = a.leaveStepGuard !== false;
    if ($('settings-muted')) $('settings-muted').checked = !!getSoundSettings().muted;
    if ($('settings-bgm')) $('settings-bgm').checked = isBgmEnabled();
    if ($('settings-dynamic-bgm')) $('settings-dynamic-bgm').checked = isDynamicBgmEnabled();
    // 批次50 音量鏡像：面板滑桿/百分比跟著 sound.js 單一來源走。
    const sv = volumePercent(getSoundSettings().volume);
    const bv = volumePercent(getBgmSettings().volume, 35);
    if ($('settings-sound-volume')) $('settings-sound-volume').value = String(sv);
    if ($('settings-sound-volume-pct')) $('settings-sound-volume-pct').textContent = `${sv}%`;
    if ($('settings-bgm-volume')) $('settings-bgm-volume').value = String(bv);
    if ($('settings-bgm-volume-pct')) $('settings-bgm-volume-pct').textContent = `${bv}%`;
    if ($('settings-hints')) $('settings-hints').checked = prefOn('bs_hints_on');
    if ($('settings-auto-steps')) $('settings-auto-steps').checked = prefOn('bs_auto_steps');
    if ($('settings-flash-auto-pass')) $('settings-flash-auto-pass').checked = (() => { try { return localStorage.getItem('bs_flash_auto_pass') === '1'; } catch { return false; } })();
    if ($('settings-sound-guide')) {
      $('settings-sound-guide').textContent = soundBgmGuide({
        muted: getSoundSettings().muted, soundVolume: getSoundSettings().volume,
        bgm: isBgmEnabled(), bgmVolume: getBgmSettings().volume,
      });
    }
    if ($('settings-font-guide')) {
      $('settings-font-guide').textContent = fontColorGuide({
        fontSize: a.fontSize, colorblind: a.colorblind,
      });
    }
    if ($('settings-anim-guide')) {
      let reducedMotion = false;
      try { reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true; } catch { /* ignore */ }
      $('settings-anim-guide').textContent = animSpeedGuide({
        animSpeed: a.animSpeed, reducedMotion,
      });
    }
    if ($('settings-keyboard-guide')) {
      $('settings-keyboard-guide').textContent = keyboardGuide({
        fontSize: a.fontSize, colorblind: a.colorblind,
      });
    }
    if ($('settings-summary')) {
      $('settings-summary').textContent = '目前：' + settingsSummary({
        ...a, muted: getSoundSettings().muted, bgm: isBgmEnabled(),
        soundVolume: getSoundSettings().volume, bgmVolume: getBgmSettings().volume,
        hints: prefOn('bs_hints_on'), autoSteps: prefOn('bs_auto_steps'),
        flashAutoPass: (() => { try { return localStorage.getItem('bs_flash_auto_pass') === '1'; } catch { return false; } })(),
      });
    }
  };
  btn?.addEventListener('click', () => {
    if (!panel) return;
    panel.hidden = !panel.hidden;
    btn.setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden) syncSettingsPanel();
  });
  $('settings-anim-speed')?.addEventListener('change', (e) => { a11y?.update?.({ animSpeed: e.target.value }); syncSettingsPanel(); });
  $('settings-font-size')?.addEventListener('change', (e) => { a11y?.update?.({ fontSize: e.target.value }); syncSettingsPanel(); });
  $('settings-colorblind')?.addEventListener('change', (e) => { a11y?.update?.({ colorblind: e.target.checked }); syncSettingsPanel(); });
  $('settings-exhaust-style')?.addEventListener('change', (e) => { a11y?.update?.({ exhaustStyle: e.target.value }); syncSettingsPanel(); });
  $('settings-reveal-fx')?.addEventListener('change', (e) => { a11y?.update?.({ revealFx: e.target.value }); syncSettingsPanel(); });
  $('settings-decision-wait-bar')?.addEventListener('change', (e) => { a11y?.update?.({ decisionWaitBar: e.target.checked }); syncSettingsPanel(); });
  $('settings-decision-cue-sound')?.addEventListener('change', (e) => { a11y?.update?.({ decisionCueSound: e.target.checked }); syncSettingsPanel(); });
  $('settings-leave-step-guard')?.addEventListener('change', (e) => { a11y?.update?.({ leaveStepGuard: e.target.checked }); syncSettingsPanel(); });
  $('settings-muted')?.addEventListener('change', (e) => { setSoundSettings({ muted: e.target.checked }); syncSettingsPanel(); });
  $('settings-bgm')?.addEventListener('change', (e) => { setBgmEnabled(e.target.checked); syncSettingsPanel(); });
  $('settings-dynamic-bgm')?.addEventListener('change', (e) => { setDynamicBgmEnabled(e.target.checked); syncSettingsPanel(); });
  // 批次50：面板拉音量＝頂欄同義（拉高自動取消靜音/開啟 BGM，與頂欄行為一致）；
  // 頂欄拉音量時若面板開著也即時鏡像回來，避免兩邊數字不一致。
  $('settings-sound-volume')?.addEventListener('input', (e) => {
    const v = percentVolume(e.target.value);
    setSoundSettings({ volume: v, muted: v <= 0 ? getSoundSettings().muted : false });
    syncSettingsPanel();
  });
  $('settings-bgm-volume')?.addEventListener('input', (e) => {
    const v = percentVolume(e.target.value, 0.35);
    setBgmVolume(v);
    if (v > 0 && !isBgmEnabled()) setBgmEnabled(true);
    if (v <= 0 && isBgmEnabled()) setBgmEnabled(false);
    syncSettingsPanel();
  });
  $('sound-volume')?.addEventListener('input', () => { if (panel && !panel.hidden) syncSettingsPanel(); });
  $('bgm-volume')?.addEventListener('input', () => { if (panel && !panel.hidden) syncSettingsPanel(); });
  $('sound-mute-btn')?.addEventListener('click', () => { if (panel && !panel.hidden) syncSettingsPanel(); });
  $('bgm-toggle-btn')?.addEventListener('click', () => { if (panel && !panel.hidden) syncSettingsPanel(); });
  $('settings-hints')?.addEventListener('change', (e) => { setPref('bs_hints_on', e.target.checked); syncSettingsPanel(); });
  $('settings-auto-steps')?.addEventListener('change', (e) => { setPref('bs_auto_steps', e.target.checked); syncSettingsPanel(); });
  $('settings-flash-auto-pass')?.addEventListener('change', (e) => { setPref('bs_flash_auto_pass', e.target.checked); syncSettingsPanel(); });
}

const tabButtons = document.querySelectorAll('.tab-btn');
const tabPanels = document.querySelectorAll('.tab-panel');

function switchTab(name) {
  tabButtons.forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  // 批次71：直式導覽列可橫捲，active 分頁自動捲入可視範圍（不切掉）
  document.querySelector('.tab-btn.active')
    ?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  tabPanels.forEach((p) => p.classList.toggle('active', p.id === `tab-${name}`));
  // BGM 場景切換（批次24）：對戰頁 battle 曲、其餘 lobby 曲；
  // BGM 未開啟時只記場景偏好，不會自己出聲。
  try { setBgmScene(name === 'play' ? 'battle' : 'lobby'); } catch { /* 音效失敗不擋切頁 */ }
}

let playUIRef = null;
let statsUIRef = null;
let cardsUIRef = null;
let deckUIRef = null;
let editingDeckId = null;
let dbState = null; // { db, startersData, setsData }，資料載完後才有
const lazyPromises = {};

function showTabLoading(name) {
  const panel = document.getElementById(`tab-${name}`);
  if (panel && !panel.innerHTML.trim()) {
    panel.innerHTML = '<p class="hint-small">載入中…</p>';
  }
}

// 延後載入的分頁模組：第一次點到才 dynamic import＋init，之後共用。
function ensureDeckUI() {
  if (deckUIRef) return Promise.resolve(deckUIRef);
  if (!dbState) return Promise.resolve(null);
  lazyPromises.deck ??= import('./deckUI.js').then(({ initDeckTab }) => {
    deckUIRef = initDeckTab({
      db: dbState.db,
      deckStore,
      startersData: dbState.startersData,
      getEditingDeckId: () => editingDeckId,
      setEditingDeckId: (id) => {
        editingDeckId = id;
      },
      cardsUIRef,
    });
    return deckUIRef;
  });
  return lazyPromises.deck;
}

function ensurePlayUI() {
  if (playUIRef) return Promise.resolve(playUIRef);
  if (!dbState) return Promise.resolve(null);
  lazyPromises.play ??= import('./playUI.js').then(({ initPlayTab }) => {
    playUIRef = initPlayTab({
      db: dbState.db, deckStore, startersData: dbState.startersData,
    });
    return playUIRef;
  });
  return lazyPromises.play;
}

function ensureStatsUI() {
  if (statsUIRef) return Promise.resolve(statsUIRef);
  if (!dbState) return Promise.resolve(null);
  lazyPromises.stats ??= import('./statsUI.js').then(({ initStatsTab }) => {
    statsUIRef = initStatsTab({ db: dbState.db }); // 重播用 cardId 查卡名
    return statsUIRef;
  });
  return lazyPromises.stats;
}

// 對戰房交接（錦標賽/好友挑戰共用）：session 已寫入 bs_online_session，
// 切到對戰分頁後依序點「連線對戰」與既有「回到上一場連線對局」
// （rejoin_room）；playUI 還沒載入時先載入再交接（回 true 表示已接手），
// 已在對局中或找不到按鈕回 false，呼叫端顯示手動進房指示。
function enterBattleRoom() {
  if (playUIRef?.hasMatch()) return false;
  switchTab('play');
  const handoff = () => {
    if (!playUIRef || playUIRef.hasMatch()) return false;
    playUIRef.renderSetup();
    document.querySelector('.mode-btn[data-mode="online"]')?.click();
    const resumeBtn = document.getElementById('online-resume');
    if (!resumeBtn) return false;
    resumeBtn.click();
    return true;
  };
  if (playUIRef) return handoff();
  showTabLoading('play');
  ensurePlayUI().then(handoff).catch(() => { /* 載入失敗時對戰分頁會顯示錯誤 */ });
  return true;
}

tabButtons.forEach((btn) => {
  btn.addEventListener('click', async () => {
    const tab = btn.dataset.tab;
    if (!tab) return; // 教學/錦標賽/好友按鈕各自處理，不切分頁
    switchTab(tab);
    try {
      if (tab === 'play') {
        showTabLoading('play');
        await ensurePlayUI();
        if (playUIRef && !playUIRef.hasMatch()) playUIRef.renderSetup();
      }
      if (tab === 'deck') {
        showTabLoading('deck');
        await ensureDeckUI(); // init 時已 renderList/renderEditor
      }
      // 切到「卡片資料庫」分頁時要重新 render：editingDeckId 可能在「卡組編輯」
      // 分頁被改過（新增/匯入/切換卡組），卡片頁的按鈕（加入卡組／設為開局公開
      // 的契約卡）需要用最新的 editingDeckId 才能正確運作，不然按鈕還是綁著
      // 上一次 render 當下（可能是「尚未選擇卡組」）的舊狀態。
      if (tab === 'cards' && cardsUIRef) cardsUIRef.render();
      // 切到「戰績」時重讀 localStorage，剛打完的對局才會立刻出現。
      if (tab === 'stats') {
        showTabLoading('stats');
        await ensureStatsUI();
        if (statsUIRef) statsUIRef.render();
      }
    } catch (err) {
      const panel = document.getElementById(`tab-${tab}`);
      if (panel) panel.innerHTML = `<p class="hint-small">載入失敗：${err.message}（請確認網路後重新整理）</p>`;
      console.error(err);
    }
  });
});

// 批次51：首頁快速入口——切到對戰分頁、載入 playUI 後直接點既有
// 快速開始按鈕（沿用 guardStart 防靜默失敗與完整開局流程，不另開路徑）。
async function homeQuickStart(buttonId, btn) {
  const origHtml = btn?.innerHTML; // 批次76：雙大入口含名稱/說明兩行，還原不壓成一行
  const restoreBtn = (state) => {
    if (!btn) return;
    btn.disabled = false;
    if (origHtml && origHtml.includes('home-format-name')) {
      btn.innerHTML = state ? `${origHtml}<span class="home-format-desc">${homeQuickLabel(buttonId, state)}</span>` : origHtml;
    } else btn.textContent = homeQuickLabel(buttonId, state);
  };
  // 批次52：教學/快速對電腦文案各自正確；對局中明示不誤觸；
  // 成功開局後還原按鈕，回首頁不會永遠停在「開局中…」。
  if (btn) { btn.disabled = true; btn.textContent = homeQuickLabel(buttonId, 'loading'); }
  try {
    switchTab('play');
    showTabLoading('play');
    await ensurePlayUI();
    if (playUIRef?.hasMatch()) {
      restoreBtn('in-match');
      return;
    }
    if (playUIRef) playUIRef.renderSetup();
    const target = document.getElementById(buttonId);
    if (target) {
      target.click();
      restoreBtn();
    } else restoreBtn('retry');
  } catch (err) {
    console.error(err);
    restoreBtn('failed');
  }
}
// 批次58：首頁快速對電腦難度選項（與對戰頁共用 bs_ai_difficulty 偏好；
  // 從未選過且沒打過一場＝簡單，新手首局不被普通 AI 打爆）。
  (() => {
    const sel = document.getElementById('home-ai-difficulty');
    if (!sel) return;
    try {
      const stored = localStorage.getItem('bs_ai_difficulty');
      const hasRecords = (JSON.parse(localStorage.getItem('bs_match_records_v1') || '[]') || []).length > 0;
      sel.value = ['easy', 'normal', 'hard'].includes(stored) ? stored : (hasRecords ? 'normal' : 'easy');
    } catch { sel.value = 'easy'; }
    sel.addEventListener('change', () => {
      try { localStorage.setItem('bs_ai_difficulty', sel.value); } catch { /* 隱私模式略過 */ }
    });
  })();
// 批次79：首頁雙入口各自難度（未選過退回上方全域難度選擇）。
for (const format of ['standard', 'eternal']) {
  const dsel = document.getElementById(`home-difficulty-${format}`);
  if (!dsel) continue;
  try {
    dsel.value = resolveQuickDifficulty(
      localStorage.getItem(quickDifficultyStorageKey(format)),
      document.getElementById('home-ai-difficulty')?.value);
  } catch { dsel.value = 'easy'; }
  dsel.addEventListener('change', () => {
    try { localStorage.setItem(quickDifficultyStorageKey(format), dsel.value); } catch { /* 隱私模式略過 */ }
  });
}
// 批次80：首頁雙入口設定一鍵重置（與對戰頁共用記憶；全域難度不動）。
// 批次81：加兩段式確認，第一下只待確認、5 秒內再按才真的清。
let homeResetArmedAt = null;
document.getElementById('home-quick-reset-btn')?.addEventListener('click', (e) => {
  const btn = e.currentTarget;
  const step = nextResetConfirm(homeResetArmedAt);
  homeResetArmedAt = step.armedAt;
  if (!step.confirm) {
    const original = btn.dataset.resetLabel || btn.textContent;
    btn.dataset.resetLabel = original;
    btn.textContent = RESET_CONFIRM_LABEL;
    const st = document.getElementById('home-quick-reset-status');
    if (st) st.textContent = '⚠️ 尚未重置：5 秒內再按一次才會清除預組/難度記憶。';
    setTimeout(() => {
      if (homeResetArmedAt && Date.now() - homeResetArmedAt >= RESET_CONFIRM_WINDOW_MS) {
        homeResetArmedAt = null; btn.textContent = original;
        if (st) st.textContent = '';
      }
    }, RESET_CONFIRM_WINDOW_MS + 50);
    return;
  }
  btn.textContent = btn.dataset.resetLabel || btn.textContent;
  resetQuickEntrySettings(localStorage);
  for (const format of ['standard', 'eternal']) {
    for (const selId of [`home-deck-${format}`, `home-ai-deck-${format}`]) {
      const sel = document.getElementById(selId); if (sel) sel.value = '';
    }
    const dsel = document.getElementById(`home-difficulty-${format}`);
    if (dsel) dsel.value = resolveQuickDifficulty('',
      document.getElementById('home-ai-difficulty')?.value);
  }
  const status = document.getElementById('home-quick-reset-status');
  if (status) status.textContent = '✅ 已重置：標準/永恆預組回隨機、難度回全域設定。';
});
document.getElementById('home-quick-pve-btn')?.addEventListener('click', (e) => homeQuickStart('quick-pve-btn', e.currentTarget));
document.getElementById('home-quick-tutorial-btn')?.addEventListener('click', (e) => homeQuickStart('quick-tutorial-btn', e.currentTarget));
// 批次76：Standard/Eternal 雙大入口（playUI 對應 quick-pve-*-btn）。
document.getElementById('home-format-standard-btn')?.addEventListener('click', (e) => homeQuickStart('quick-pve-standard-btn', e.currentTarget));
document.getElementById('home-format-eternal-btn')?.addEventListener('click', (e) => homeQuickStart('quick-pve-eternal-btn', e.currentTarget));
// 批次76：首頁在線人數。/api/presence 即時連線數；失敗誠實顯示
// 無法取得（不假裝 0）。每 60 秒更新，對局中/分頁隱藏時跳過。
{
  const presenceEl = document.getElementById('home-presence');
  const refreshPresence = async () => {
    if (!presenceEl || document.hidden || document.body.classList.contains('in-battle')) return;
    try {
      const res = await fetch(new URL('../api/presence', location.href), { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      presenceEl.textContent = presenceSummary(await res.json()).text;
    } catch {
      presenceEl.textContent = presenceSummary(null).text;
    }
  };
  refreshPresence();
  setInterval(refreshPresence, 60000);
}
// 批次76：禁限表頁。賽制切換（官方單一清單，標準/永恆同表；
// 無制限不套用）、禁止/限制1/限制2/特殊上限分區、卡號搜尋、
// 點卡跳卡片資料庫查卡。來源與適用日照 banlist.json 標示。
{
  const panel = document.getElementById('banlist-panel');
  const btn = document.getElementById('banlist-btn');
  const rootEl = document.getElementById('banlist-root');
  let banFormat = 'standard';
  let banQuery = '';
  let banChapter = 'none'; // 批次96 各篇章禁限
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const renderBanlist = () => {
    if (!rootEl) return;
    if (!dbState?.db?.banlist) { rootEl.innerHTML = '<p class="hint-small">卡片資料載入中，稍候再開禁限表…</p>'; return; }
    const db = dbState.db;
    const data = db.banlist(banFormat);
    const q = banQuery.trim().toLowerCase();
    const nameOf = (id) => (db.hasCard(id) ? (db.getCard(id).nameZh || db.getCard(id).name) : '');
    const sections = banlistSections(chapterBanlistFilter(data.entries, banChapter)).map((sec) => {
      const ids = sec.cardIds.filter((id) => !q || id.toLowerCase().includes(q) || nameOf(id).toLowerCase().includes(q));
      return { ...sec, ids };
    });
    const fmtBtn = (f, label) => `<button type="button" class="banlist-format-btn${banFormat === f ? ' banlist-format-btn--on' : ''}" data-ban-format="${f}" aria-pressed="${banFormat === f}">${label}</button>`;
    rootEl.innerHTML = `
      <h3>🚫 禁止・限制卡表</h3>
      <div class="banlist-format-row" role="group" aria-label="賽制切換">
        ${fmtBtn('standard', '🟦 Standard 標準賽')}${fmtBtn('eternal', '🟪 Eternal 永恆賽')}${fmtBtn('unlimited', '♾️ 無制限')}
      </div>
      <p class="hint-small banlist-source">${banFormat === 'unlimited'
        ? '無制限（自由／娛樂對戰）不套用禁限表，僅保留基本張數規則。'
        : `官方為單一清單、不分標準／永恆，兩賽制同表。資料來源：${esc(data.source || 'banlist.json')}（適用日 ${esc(data.updatedAt || '未標示')}）。本頁僅呈現專案內建清單，不即時連官方網站；官方若更新，以官方公告為準。`}</p>
      <label>篇章 <select id="banlist-chapter"><option value="none">全部篇章</option><option value="classic">📜 經典（BS01–36）</option><option value="mid">📜 中期（BS01–48）</option><option value="modern">📜 近代（BS01–60）</option></select></label>
      <p class="hint-small">各篇章禁限＝官方現行單一清單落在該篇章的卡（無歷史禁限資料，不硬造）；篇章房間同時套用此表。</p>
      <input id="banlist-search" type="search" placeholder="搜尋卡號／卡名（例：BS02-106）" aria-label="禁限表搜尋" value="${esc(banQuery)}" />
      ${banFormat === 'unlimited' ? '' : sections.map((sec) => `
        <div class="banlist-section">
          <h4>${sec.label} <span class="banlist-count">${sec.cardIds.length} 張</span></h4>
          <p class="hint-small">${sec.desc}</p>
          ${sec.ids.length ? `<div class="banlist-grid">${sec.ids.map((id) => `
            <button type="button" class="banlist-card" data-ban-lookup="${esc(id)}" title="到卡片資料庫查這張卡">
              <b>${esc(nameOf(id) || '（卡名待完整卡池載入）')}</b><span>${esc(id)}</span>
            </button>`).join('')}</div>`
            : `<p class="hint-small">${q ? '沒有符合搜尋的卡。' : '目前無。'}</p>`}
        </div>`).join('')}`;
    const chapSel = rootEl.querySelector('#banlist-chapter');
    if (chapSel) { chapSel.value = banChapter; chapSel.onchange = () => { banChapter = chapSel.value; renderBanlist(); }; }
    rootEl.querySelectorAll('[data-ban-format]').forEach((b) => {
      b.onclick = () => { banFormat = b.dataset.banFormat; renderBanlist(); };
    });
    const search = rootEl.querySelector('#banlist-search');
    search?.addEventListener('input', () => {
      banQuery = search.value;
      const pos = search.selectionStart;
      renderBanlist();
      const again = rootEl.querySelector('#banlist-search');
      again?.focus(); again?.setSelectionRange(pos, pos);
    });
    rootEl.querySelectorAll('[data-ban-lookup]').forEach((b) => {
      b.onclick = () => {
        panel.hidden = true; btn?.setAttribute('aria-expanded', 'false');
        switchTab('cards');
        const input = document.getElementById('card-search');
        if (input) { input.value = b.dataset.banLookup; input.dispatchEvent(new Event('input', { bubbles: true })); }
        window.scrollTo(0, 0);
      };
    });
  };
  btn?.addEventListener('click', () => {
    if (!panel) return;
    panel.hidden = !panel.hidden;
    btn.setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden) { renderBanlist(); panel.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  });
  // 完整卡池載完後若禁限表開著，補上卡名（只在未完整→完整時重畫一次，
  // 不打斷搜尋輸入）。
  let banRenderedComplete = false;
  const banTimer = setInterval(() => {
    if (document.hidden) return; // 批次98 效能：背景分頁不輪詢
    const complete = !!dbState?.db?.isComplete?.();
    if (panel && !panel.hidden && complete && !banRenderedComplete) renderBanlist();
    banRenderedComplete = complete;
    if (complete) clearInterval(banTimer); // 完整後停輪詢，不永久每5秒醒來
  }, 5000);
}

function onIdle(fn) {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(fn, { timeout: 3000 });
  else setTimeout(fn, 1200);
}

async function main() {
  const statusEl = document.getElementById('load-status');
  try {
    const { db, startersData, setsData } = await loadDatabase({
      // 完整卡池背景載入完成後重畫，讓搜尋範圍/系列選單/牌組顯示更新到全卡池。
      // 對戰進行中不重畫 play 頁，避免打斷對局（db 已原地合併，效果照常）。
      // 尚未載入的延後分頁不用重畫，init 時直接拿到完整 db。
      onFullPoolLoaded: (fullDb) => {
        setOfflinePoolStatus({ complete: true, count: fullDb?.allCards?.().length || 0, total: fullDb?.allCards?.().length || 0 }); // 批次63：離線引導即時更新完整卡池張數
        statusEl.remove();
        if (cardsUIRef) cardsUIRef.refreshPool();
        if (deckUIRef) deckUIRef.renderEditor();
        if (playUIRef && !playUIRef.hasMatch()) playUIRef.renderSetup();
      },
      // 翻譯覆寫背景載完後重畫卡文（不刪載入狀態提示，完整卡池可能還沒到）。
      onTextZhOverridesLoaded: () => {
        if (cardsUIRef) cardsUIRef.refreshPool();
        if (deckUIRef) deckUIRef.renderEditor();
        if (playUIRef && !playUIRef.hasMatch()) playUIRef.renderSetup();
      },
    });
    dbState = { db, startersData, setsData };
    // 批次77：首頁雙入口預組下拉（與對戰頁共用 localStorage 選擇；
    // 選了就用那副、未選隨機，AI 隨機另一副）。
    for (const format of ['standard', 'eternal']) {
      // 批次78：自己與 AI 預組都可選，兩下拉共用同一套接線。
      for (const [selId, keyFn, randomLabel] of [
        [`home-deck-${format}`, quickDeckStorageKey, '🎲 隨機預組'],
        [`home-ai-deck-${format}`, quickAiDeckStorageKey, '🎲 AI 隨機預組'],
      ]) {
        const sel = document.getElementById(selId);
        if (!sel) continue;
        sel.innerHTML = `<option value="">${randomLabel}</option>` + startersData.starters
          .filter((d) => d.group === format)
          .map((d) => `<option value="${String(d.id).replace(/"/g, '&quot;')}">${String(d.name).replace(/</g, '&lt;')}</option>`).join('');
        try { sel.value = localStorage.getItem(keyFn(format)) || ''; } catch { /* 略過 */ }
        if (sel.value && ![...sel.options].some((o) => o.value === sel.value)) sel.value = '';
        sel.addEventListener('change', () => {
          try { localStorage.setItem(keyFn(format), sel.value); } catch { /* 略過 */ }
        });
      }
    }
    setOfflinePoolStatus({ complete: db.isComplete(), count: db.allCards().length }); // 批次63：精簡包先行顯示已載入張數、不誤稱完整
    if (db.isComplete()) {
      statusEl.remove();
    } else {
      statusEl.textContent = loadingGuide({ phase: 'standard' });
    }

    cardsUIRef = initCardsTab({
      db,
      setsData,
      startersData, // 批次20：卡圖離線包收集全部預組卡圖
      deckStore,
      getEditingDeckId: () => editingDeckId,
      refreshDeckUI: () => deckUIRef?.renderEditor(),
    });

    // 批次13：線上錦標賽房＋Web Push 面板（導覽列按鈕開關，第一次開才
    // 載入模組）、圖鑑徽章注入收集冊/成就區、推播訂閱開頁同步（金鑰
    // 遺失自動重訂、今日挑戰已完成回報伺服器跳過推播）——後兩者 idle
    // 背景載入，不擋首屏。
    const batch13Panel = document.getElementById('batch13-panel');
    const batch13Btn = document.getElementById('batch13-btn');
    let batch13Inited = false;
    batch13Btn?.addEventListener('click', async () => {
      const open = batch13Panel.hidden;
      batch13Panel.hidden = !open;
      batch13Btn.setAttribute('aria-expanded', String(open));
      if (!open) return;
      batch13Panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (batch13Inited) return;
      batch13Inited = true;
      const [{ initOnlineTournamentPanel }, { initPushPanel }] = await Promise.all([
        import('./tournament.js'),
        import('./pushNotify.js'),
      ]);
      initOnlineTournamentPanel(document.getElementById('online-tournament-root'), {
        getDecks: () => [
          ...deckStore.all(),
          ...startersData.starters.filter((d) => d.group === 'standard' || d.group === 'eternal'),
        ],
        getNickname: () => loadNickname().name,
        onEnterBattle: enterBattleRoom,
      });
      initPushPanel(document.getElementById('push-root'));
    });
    onIdle(async () => {
      try {
        const [{ syncPushSubscription }, { initCollectionBadges }] = await Promise.all([
          import('./pushNotify.js'),
          import('./collection.js'),
        ]);
        syncPushSubscription().catch(() => { /* 推播同步失敗下次開頁再試 */ });
        initCollectionBadges({
          db,
          setsByCode: new Map((setsData?.sets || []).map((x) => [x.code, x])),
        });
      } catch { /* 背景功能載入失敗不影響首屏，下次開頁再試 */ }
    });
    navigator.serviceWorker?.addEventListener('message', (e) => {
      if (e.data?.type === 'bs-push-subscription-changed') {
        import('./pushNotify.js')
          .then(({ syncPushSubscription }) => syncPushSubscription())
          .catch(() => { /* 下次開頁再同步 */ });
      }
    });

    // 好友系統（批次16）：面板第一次開才載入 friends.js；已有好友時
    // idle 背景登記在線狀態，挑戰通知不用先開面板也收得到。
    const friendsPanel = document.getElementById('friends-panel');
    const friendsBtn = document.getElementById('friends-btn');
    let friendsInited = false;
    const openFriendsPanel = async () => {
      friendsPanel.hidden = false;
      friendsBtn?.setAttribute('aria-expanded', 'true');
      friendsPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (friendsInited) return;
      friendsInited = true;
      const { initFriendsPanel } = await import('./friends.js');
      initFriendsPanel(document.getElementById('friends-root'), {
        getNickname: () => loadNickname().name,
        getDecks: () => [
          ...deckStore.all(),
          ...startersData.starters.filter((d) => d.group === 'standard' || d.group === 'eternal'),
        ],
        onEnterBattle: enterBattleRoom,
      });
    };
    friendsBtn?.addEventListener('click', () => {
      if (friendsPanel.hidden) openFriendsPanel();
      else {
        friendsPanel.hidden = true;
        friendsBtn.setAttribute('aria-expanded', 'false');
      }
    });
    // 每日謎題殘局（批次24）：面板第一次開才載入 dailyPuzzle.js。
    const puzzlePanel = document.getElementById('puzzle-panel');
    const puzzleBtn = document.getElementById('puzzle-btn');
    let puzzleInited = false;
    puzzleBtn?.addEventListener('click', async () => {
      if (!puzzlePanel.hidden) {
        puzzlePanel.hidden = true;
        puzzleBtn.setAttribute('aria-expanded', 'false');
        try { setBgmScene('lobby'); } catch { /* 同上 */ }
        return;
      }
      puzzlePanel.hidden = false;
      puzzleBtn.setAttribute('aria-expanded', 'true');
      puzzlePanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
      try { setBgmScene('puzzle'); } catch { /* 同上 */ }
      if (puzzleInited) return;
      puzzleInited = true;
      const { renderDailyPuzzle } = await import('./dailyPuzzle.js');
      renderDailyPuzzle(document.getElementById('puzzle-root'));
    });
    // 每週任務跨週結算（批次17）：idle 背景把已結束週次結算進歷史，
    // 不用先開戰績頁；本週進度在戰績頁即時推導顯示。
    onIdle(async () => {
      try {
        const [{ rolloverWeeklyPass }, { loadMatchRecords }, { loadDailyRecords }, { loadStoryProgress }] = await Promise.all([
          import('./weeklyPass.js'),
          import('./matchRecords.js'),
          import('./dailyChallenge.js'),
          import('./story.js'),
        ]);
        rolloverWeeklyPass({
          records: loadMatchRecords(),
          dailyRecords: loadDailyRecords(),
          storyProgress: loadStoryProgress(),
        });
      } catch { /* 結算失敗下次開頁/開戰績頁再補，不影響首屏 */ }
    });
    // 批次40：首屏閒置時預熱對戰模組圖（playUI＋引擎約 530KB gzip），
    // 使用者點「⚔️ 對戰」時不用再等下載解析；只暖快取不 init，不擋
    // 首屏。省流量/慢速網路不預熱（點了才抓，維持原行為）。
    onIdle(() => {
      const conn = navigator.connection;
      if (conn && (conn.saveData || /(^|-)2g$/.test(conn.effectiveType || ''))) return;
      import('./playUI.js').catch(() => { /* 預熱失敗點分頁時再抓 */ });
    });
    onIdle(() => {
      try {
        const friends = JSON.parse(localStorage.getItem('bs_friends_v1') || '[]');
        if (!Array.isArray(friends) || !friends.length) return;
      } catch {
        return;
      }
      import('./friends.js')
        .then(({ startFriendPresence }) => startFriendPresence({
          getNickname: () => loadNickname().name,
        }))
        .catch(() => { /* 在線登記失敗不影響其他功能 */ });
    });

    const startTutorial = async () => {
      switchTab('play');
      showTabLoading('play');
      await ensurePlayUI();
      playUIRef?.startTutorialMatch();
    };
    document.getElementById('tutorial-btn')?.addEventListener('click', async () => {
      const { openTutorial } = await import('./tutorial.js');
      openTutorial({ onStartTutorialMatch: startTutorial });
    });
    // 首次進站互動導覽（批次18）：指向主要頁籤的底部小卡，可跳過、
    // 看過記 localStorage，導覽列「🧭 導覽」可重看。導覽結束/跳過後
    // 才接新手教學自動彈出，避免兩個彈窗疊在一起；邀請連結（?room=/
    // ?friend=）不跳導覽擋進房，也不標記已看，下次正常進站再顯示。
    document.getElementById('onboarding-btn')?.addEventListener('click', async () => {
      const { startOnboarding } = await import('./onboarding.js');
      startOnboarding({ force: true });
    });
    // 首次開啟自動顯示新手教學（可跳過，看過後不再自動跳出）。
    // 先查 localStorage 旗標，沒看過才載入教學模組。
    const maybeOpenTutorial = async () => {
      let tutorialAlreadySeen = false;
      try {
        tutorialAlreadySeen = !!localStorage.getItem('bs_tutorial_seen_v1');
      } catch { /* 隱私模式當作沒看過 */ }
      if (!tutorialAlreadySeen) {
        const { openTutorial, tutorialSeen } = await import('./tutorial.js');
        if (!tutorialSeen()) openTutorial({ onStartTutorialMatch: startTutorial });
      }
    };
    let onboardingAlreadySeen = false;
    try {
      onboardingAlreadySeen = !!localStorage.getItem('bs_onboarding_seen_v1');
    } catch { /* 隱私模式當作沒看過 */ }
    const inviteParams = new URLSearchParams(location.search);
    if (!onboardingAlreadySeen && !inviteParams.has('room') && !inviteParams.has('friend')) {
      const { startOnboarding } = await import('./onboarding.js');
      const started = startOnboarding({ onDone: () => { maybeOpenTutorial(); } });
      if (!started) await maybeOpenTutorial();
    } else {
      await maybeOpenTutorial();
    }

    // 邀請連結進站：?room= 直接載入對戰分頁（playUI 解析邀請預填房號）；
    // ?friend= 開好友面板預填加好友（挑戰連結兩者都有時以進房為優先，
    // 好友碼留在 URL，之後開面板仍可加）。
    const params = new URLSearchParams(location.search);
    if (params.has('room')) {
      showTabLoading('play');
      ensurePlayUI().catch((err) => console.error(err));
    } else if (params.has('friend')) {
      openFriendsPanel();
    }
  } catch (err) {
    statusEl.textContent = '資料載入失敗：' + err.message + '（請確認是透過 http server 開啟，而不是直接雙擊 index.html）';
    statusEl.classList.add('error');
    console.error(err);
  }
}

main();
