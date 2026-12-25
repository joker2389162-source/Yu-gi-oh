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
import { initSoundControls, setBgmScene, getSoundSettings, setSoundSettings, isBgmEnabled, setBgmEnabled, getBgmSettings, setBgmVolume } from './sound.js';
import { settingsSummary, volumePercent, percentVolume } from './settingsPanel.js'; // 批次49/50
import { initPwa, APP_VERSION, setOfflinePoolStatus } from './pwa.js'; // 批次62/63 卡池即時狀態＋張數
import { buildDiagnosticReport, recoveryHint } from './diagnostics.js'; // 批次26
import { recordError, loadErrorLog, formatErrorLog } from './entryGuard.js'; // 批次47
import { initAccessibility } from './accessibility.js';
import { loadNickname } from './profileCore.js'; // 批次41 首屏輕量
import { homeQuickLabel } from './batch52Ux.js'; // 批次52 入口文案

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
    if ($('settings-muted')) $('settings-muted').checked = !!getSoundSettings().muted;
    if ($('settings-bgm')) $('settings-bgm').checked = isBgmEnabled();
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
  $('settings-muted')?.addEventListener('change', (e) => { setSoundSettings({ muted: e.target.checked }); syncSettingsPanel(); });
  $('settings-bgm')?.addEventListener('change', (e) => { setBgmEnabled(e.target.checked); syncSettingsPanel(); });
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
  // 批次52：教學/快速對電腦文案各自正確；對局中明示不誤觸；
  // 成功開局後還原按鈕，回首頁不會永遠停在「開局中…」。
  if (btn) { btn.disabled = true; btn.textContent = homeQuickLabel(buttonId, 'loading'); }
  try {
    switchTab('play');
    showTabLoading('play');
    await ensurePlayUI();
    if (playUIRef?.hasMatch()) {
      if (btn) { btn.disabled = false; btn.textContent = homeQuickLabel(buttonId, 'in-match'); }
      return;
    }
    if (playUIRef) playUIRef.renderSetup();
    const target = document.getElementById(buttonId);
    if (target) {
      target.click();
      if (btn) { btn.disabled = false; btn.textContent = homeQuickLabel(buttonId); }
    } else if (btn) { btn.disabled = false; btn.textContent = homeQuickLabel(buttonId, 'retry'); }
  } catch (err) {
    console.error(err);
    if (btn) { btn.disabled = false; btn.textContent = homeQuickLabel(buttonId, 'failed'); }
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
document.getElementById('home-quick-pve-btn')?.addEventListener('click', (e) => homeQuickStart('quick-pve-btn', e.currentTarget));
document.getElementById('home-quick-tutorial-btn')?.addEventListener('click', (e) => homeQuickStart('quick-tutorial-btn', e.currentTarget));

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
