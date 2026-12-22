import { loadDatabase } from './dataLoader.js';
import { deckStore } from './deckStore.js';
import { initCardsTab } from './cardsUI.js';
import { initDeckTab } from './deckUI.js';
import { initPlayTab } from './playUI.js';
import { initStatsTab } from './statsUI.js';
import { openTutorial, tutorialSeen } from './tutorial.js';
import { initSoundControls } from './sound.js';
import { initPwa } from './pwa.js';
import { initAccessibility } from './accessibility.js';
import { initOnlineTournamentPanel } from './tournament.js';
import { initCollectionBadges } from './collection.js';
import { initPushPanel, syncPushSubscription } from './pushNotify.js';
import { loadNickname } from './profile.js';

// 音效控制（頂欄靜音/音量）與首次互動解鎖 AudioContext，
// 在資料載入前就綁好，使用者第一下點擊就能解鎖。
initSoundControls();
initPwa(); // PWA 離線/安裝（不支援時靜默略過）
// 無障礙（批次10）：字體大小/色弱模式先套用再載資料，避免字體閃爍；
// 切換時重畫文字型顏色標籤處（戰場徽章靠 CSS 即時顯示，不用重畫對局）。
initAccessibility({
  onChange: () => {
    if (cardsUIRef) cardsUIRef.render();
    if (deckUIRef) deckUIRef.renderEditor();
    if (statsUIRef) statsUIRef.render();
  },
});

const tabButtons = document.querySelectorAll('.tab-btn');
const tabPanels = document.querySelectorAll('.tab-panel');

function switchTab(name) {
  tabButtons.forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  tabPanels.forEach((p) => p.classList.toggle('active', p.id === `tab-${name}`));
}

let playUIRef = null;
let statsUIRef = null;
let cardsUIRef = null;
let deckUIRef = null;
tabButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    switchTab(btn.dataset.tab);
    if (btn.dataset.tab === 'play' && playUIRef && !playUIRef.hasMatch()) playUIRef.renderSetup();
    // 切到「卡片資料庫」分頁時要重新 render：editingDeckId 可能在「卡組編輯」
    // 分頁被改過（新增/匯入/切換卡組），卡片頁的按鈕（加入卡組／設為開局公開
    // 的契約卡）需要用最新的 editingDeckId 才能正確運作，不然按鈕還是綁著
    // 上一次 render 當下（可能是「尚未選擇卡組」）的舊狀態。
    if (btn.dataset.tab === 'cards' && cardsUIRef) cardsUIRef.render();
    // 切到「戰績」時重讀 localStorage，剛打完的對局才會立刻出現。
    if (btn.dataset.tab === 'stats' && statsUIRef) statsUIRef.render();
  });
});

async function main() {
  const statusEl = document.getElementById('load-status');
  try {
    const { db, startersData, setsData } = await loadDatabase({
      // 完整卡池背景載入完成後重畫，讓搜尋範圍/系列選單/牌組顯示更新到全卡池。
      // 對戰進行中不重畫 play 頁，避免打斷對局（db 已原地合併，效果照常）。
      onFullPoolLoaded: () => {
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
    if (db.isComplete()) {
      statusEl.remove();
    } else {
      statusEl.textContent = '標準賽卡包已載入，可先搜尋/組牌/對戰；完整卡池背景載入中（永恆賽預組需等完整卡池）…';
    }

    let editingDeckId = null;
    cardsUIRef = initCardsTab({
      db,
      setsData,
      deckStore,
      getEditingDeckId: () => editingDeckId,
      refreshDeckUI: () => deckUIRef.renderEditor(),
    });
    deckUIRef = initDeckTab({
      db,
      deckStore,
      startersData,
      getEditingDeckId: () => editingDeckId,
      setEditingDeckId: (id) => {
        editingDeckId = id;
      },
      cardsUIRef,
    });
    playUIRef = initPlayTab({ db, deckStore, startersData });
    statsUIRef = initStatsTab({ db }); // 重播用 cardId 查卡名

    // 批次13：線上錦標賽房＋Web Push 面板（導覽列按鈕開關）、
    // 圖鑑徽章注入收集冊/成就區、推播訂閱開頁同步（金鑰遺失自動重訂、
    // 今日挑戰已完成回報伺服器跳過推播）。
    const batch13Panel = document.getElementById('batch13-panel');
    const batch13Btn = document.getElementById('batch13-btn');
    batch13Btn?.addEventListener('click', () => {
      const open = batch13Panel.hidden;
      batch13Panel.hidden = !open;
      batch13Btn.setAttribute('aria-expanded', String(open));
      if (open) batch13Panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    initOnlineTournamentPanel(document.getElementById('online-tournament-root'), {
      getDecks: () => [
        ...deckStore.all(),
        ...startersData.starters.filter((d) => d.group === 'standard' || d.group === 'eternal'),
      ],
      getNickname: () => loadNickname().name,
      // 對戰房交接：session 已寫入 bs_online_session，切到對戰分頁後
      // 依序點「連線對戰」與既有「回到上一場連線對局」（rejoin_room）；
      // 找不到按鈕（已在對局中等）回 false，面板顯示手動進房指示。
      onEnterBattle: () => {
        if (playUIRef?.hasMatch()) return false;
        switchTab('play');
        if (playUIRef && !playUIRef.hasMatch()) playUIRef.renderSetup();
        document.querySelector('.mode-btn[data-mode="online"]')?.click();
        const resumeBtn = document.getElementById('online-resume');
        if (!resumeBtn) return false;
        resumeBtn.click();
        return true;
      },
    });
    initPushPanel(document.getElementById('push-root'));
    syncPushSubscription().catch(() => { /* 推播同步失敗下次開頁再試 */ });
    navigator.serviceWorker?.addEventListener('message', (e) => {
      if (e.data?.type === 'bs-push-subscription-changed') {
        syncPushSubscription().catch(() => { /* 下次開頁再同步 */ });
      }
    });
    initCollectionBadges({
      db,
      setsByCode: new Map((setsData?.sets || []).map((x) => [x.code, x])),
    });

    const startTutorial = () => {
      switchTab('play');
      playUIRef.startTutorialMatch();
    };
    document.getElementById('tutorial-btn')?.addEventListener('click', () =>
      openTutorial({ onStartTutorialMatch: startTutorial }));
    // 首次開啟自動顯示新手教學（可跳過，看過後不再自動跳出）。
    if (!tutorialSeen()) openTutorial({ onStartTutorialMatch: startTutorial });
  } catch (err) {
    statusEl.textContent = '資料載入失敗：' + err.message + '（請確認是透過 http server 開啟，而不是直接雙擊 index.html）';
    statusEl.classList.add('error');
    console.error(err);
  }
}

main();
