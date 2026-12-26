// 改進批次21 UI 測試：
// 1. PWA 安裝引導：installUiState 狀態矩陣、iOS Safari 判定、
//    standalone 判定、關閉記住存取＋pwa.js/index.html 靜態稽核
// 2. 雙人同機 pass-and-play：決策權判定（效果/爆發/Flash/攔截/回合）、
//    交接遮罩狀態、名字清理＋playUI 接線靜態稽核
// 3. 牌組版本歷史：編輯前存版/內容未變不存/60 秒合併/20 版上限/
//    回復 patch/刪除清歷史/孤兒修剪＋deckStore 整合（假 localStorage）
// 4. 本機排行榜：依段位排序（未知最後）、自己名次、好友勝場視角、
//    最近已知段位、opponentRating 紀錄欄位＋statsUI 靜態稽核
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  installUiState, isIosSafari, isStandaloneDisplay,
  loadInstallDismissed, saveInstallDismissed, INSTALL_DISMISS_KEY, APP_VERSION,
} from '../../client/js/pwa.js';
import {
  decisionOwner, handoffState, handoffReason, sanitizePassPlayNames,
  HANDOFF_REASON_LABELS,
} from '../../client/js/passPlay.js';
import {
  recordDeckVersionBeforeEdit, listDeckHistory, deckVersionPatch,
  clearDeckHistory, pruneDeckHistories, deckContentKey,
  MAX_DECK_VERSIONS, DECK_HISTORY_COALESCE_MS, DECK_HISTORY_KEY,
} from '../../client/js/deckHistory.js';
import { buildLocalLeaderboard, latestFriendRatings } from '../../client/js/leaderboard.js';
import { buildMatchRecord } from '../../client/js/matchRecords.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const read = (rel) => readFileSync(join(root, rel), 'utf-8');
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    map,
  };
}

// ---------- 1a. 安裝引導狀態矩陣 ----------
{
  // 已安裝/standalone：全隱藏（就算有 prompt 事件/iOS）
  assert.deepEqual(installUiState({ standalone: true, hasPrompt: true }),
    { banner: 'none', topButton: false });
  assert.deepEqual(installUiState({ installed: true, iosSafari: true }),
    { banner: 'none', topButton: false });
  // Chromium 有 prompt：引導卡＋頂欄按鈕；關閉記住後只留頂欄按鈕
  assert.deepEqual(installUiState({ hasPrompt: true }),
    { banner: 'install', topButton: true });
  assert.deepEqual(installUiState({ hasPrompt: true, dismissed: true }),
    { banner: 'none', topButton: true });
  // iOS Safari 無 prompt：說明卡；關閉記住後只留頂欄按鈕
  assert.deepEqual(installUiState({ iosSafari: true }),
    { banner: 'ios', topButton: true });
  assert.deepEqual(installUiState({ iosSafari: true, dismissed: true }),
    { banner: 'none', topButton: true });
  // 無安裝能力的瀏覽器：不給做不到的引導
  assert.deepEqual(installUiState({}), { banner: 'none', topButton: false });
  assert.deepEqual(installUiState(), { banner: 'none', topButton: false });
  ok('安裝引導狀態矩陣（standalone/prompt/iOS/關閉記住）');
}

// ---------- 1b. iOS Safari / standalone 判定 ----------
{
  const iphoneSafari = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
  assert.equal(isIosSafari({ userAgent: iphoneSafari, platform: 'iPhone', maxTouchPoints: 5 }), true);
  const ipadDesktop = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15';
  assert.equal(isIosSafari({ userAgent: ipadDesktop, platform: 'MacIntel', maxTouchPoints: 5 }), true, 'iPadOS 桌面 UA');
  assert.equal(isIosSafari({ userAgent: ipadDesktop, platform: 'MacIntel', maxTouchPoints: 0 }), false, '真 Mac 不算');
  const chromeIos = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0 Mobile/15E148 Safari/604.1';
  assert.equal(isIosSafari({ userAgent: chromeIos, platform: 'iPhone', maxTouchPoints: 5 }), false, 'iOS Chrome 排除');
  const androidChrome = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';
  assert.equal(isIosSafari({ userAgent: androidChrome, platform: 'Linux armv8l', maxTouchPoints: 5 }), false);
  assert.equal(isStandaloneDisplay({ matchMediaMatches: true }), true);
  assert.equal(isStandaloneDisplay({ navigatorStandalone: true }), true);
  assert.equal(isStandaloneDisplay({}), false);
  ok('iOS Safari 判定（含 iPadOS 桌面 UA）＋standalone 判定');
}

// ---------- 1c. 關閉記住存取 ----------
{
  const storage = fakeStorage();
  assert.equal(loadInstallDismissed(storage), false);
  assert.equal(saveInstallDismissed(storage), true);
  assert.equal(storage.map.get(INSTALL_DISMISS_KEY), '1');
  assert.equal(loadInstallDismissed(storage), true);
  assert.equal(loadInstallDismissed(null), false, '無 storage 不 throw');
  assert.equal(saveInstallDismissed(null), false);
  ok('安裝引導關閉記住（localStorage 存取）');
}

// ---------- 1d. pwa.js / index.html 靜態稽核 ----------
{
  const pwa = read('client/js/pwa.js');
  assert.match(pwa, /beforeinstallprompt/, '監聽 beforeinstallprompt');
  assert.match(pwa, /deferredPrompt = ev/, '保存安裝事件');
  assert.match(pwa, /promptEvent\.prompt\(\)/, '點擊觸發 prompt()');
  assert.match(pwa, /await promptEvent\.userChoice/, '處理 userChoice');
  assert.match(pwa, /appinstalled/, 'appinstalled 後隱藏');
  assert.match(pwa, /display-mode: standalone/, 'standalone 不顯示');
  assert.match(pwa, /加入主畫面/, 'iOS 說明卡步驟');
  assert.equal(APP_VERSION, 'v116-improvements114', '批次21 版本號');
  const html = read('client/index.html');
  assert.match(html, /id="pwa-install-top-btn"[^>]*hidden/, '頂欄加入主畫面按鈕（預設隱藏）');
  const sw = read('client/sw.js');
  assert.match(sw, /bs-shell-v116/, '批次21 SW 快取版本');
  for (const mod of ['passPlay.js', 'deckHistory.js']) { // leaderboard 批次40瘦身改 runtime cache
    assert.ok(sw.includes(`./js/${mod}`), `SW 預快取含 ${mod}`);
  }
  ok('pwa.js/index.html/sw.js 靜態稽核（版本字串未動、新模組入預快取）');
}

// ---------- 2a. 決策權判定 ----------
{
  const base = { winner: null, activePlayerIndex: 0, pendingAttack: null, pendingEffectChoice: null, pendingBurstHint: null };
  assert.equal(decisionOwner(base), 0, '回合玩家操作');
  assert.equal(decisionOwner({ ...base, activePlayerIndex: 1 }), 1);
  // 攔截決策：防守方
  assert.equal(decisionOwner({ ...base, pendingAttack: { flashPhase: 'block' } }), 1);
  assert.equal(decisionOwner({ ...base, activePlayerIndex: 1, pendingAttack: { flashPhase: 'block' } }), 0);
  // Flash 窗口：flashPriority 持有者（來回換手都要交接）
  assert.equal(decisionOwner({ ...base, pendingAttack: { flashPhase: 'preBlock', flashPriority: 1 } }), 1);
  assert.equal(decisionOwner({ ...base, pendingAttack: { flashPhase: 'postBlock', flashPriority: 0 } }), 0);
  // 爆發決策優先於 Flash/回合
  assert.equal(decisionOwner({
    ...base, pendingBurstHint: { ownerIdx: 1 },
    pendingAttack: { flashPhase: 'preBlock', flashPriority: 0 },
  }), 1);
  // 效果選擇最優先
  assert.equal(decisionOwner({
    ...base, pendingEffectChoice: { playerIdx: 1 }, pendingBurstHint: { ownerIdx: 0 },
  }), 1);
  // 對局結束：不再交接
  assert.equal(decisionOwner({ ...base, winner: 1 }), null);
  assert.equal(handoffReason(base, 0), 'turn');
  assert.equal(handoffReason({ ...base, pendingAttack: { flashPhase: 'block' } }, 1), 'block');
  assert.equal(handoffReason({ ...base, pendingAttack: { flashPhase: 'preBlock', flashPriority: 1 } }, 1), 'flash');
  assert.equal(handoffReason({ ...base, pendingBurstHint: { ownerIdx: 1 } }, 1), 'burst');
  assert.equal(handoffReason({ ...base, pendingEffectChoice: { playerIdx: 0 } }, 0), 'effect-choice');
  for (const key of ['turn', 'flash', 'block', 'burst', 'effect-choice']) {
    assert.ok(HANDOFF_REASON_LABELS[key], `交接原因文案 ${key}`);
  }
  ok('決策權判定（效果>爆發>Flash>攔截>回合，結束不交接）');
}

// ---------- 2b. 交接遮罩狀態＋名字 ----------
{
  const base = { winner: null, activePlayerIndex: 0, pendingAttack: null, pendingEffectChoice: null, pendingBurstHint: null };
  assert.deepEqual(handoffState(base, null), { owner: 0, reason: 'turn', needsHandoff: true }, '開局先交給玩家1確認');
  assert.equal(handoffState(base, 0).needsHandoff, false, '持有者就是決策者不遮');
  assert.equal(handoffState({ ...base, activePlayerIndex: 1 }, 0).needsHandoff, true, '換回合要交接');
  assert.equal(handoffState({ ...base, winner: 0 }, 1).needsHandoff, false, '結束顯示結果不遮');
  assert.deepEqual(sanitizePassPlayNames([' 阿明 ', '']), ['阿明', '玩家2']);
  assert.deepEqual(sanitizePassPlayNames(null), ['玩家1', '玩家2']);
  assert.deepEqual(sanitizePassPlayNames(['一二三四五六七八九十甲乙丙丁', 'B'])[0].length, 12, '限 12 字');
  ok('交接遮罩狀態＋玩家名字清理');
}

// ---------- 2c. playUI 接線靜態稽核 ----------
{
  const play = read('client/js/playUI.js');
  assert.match(play, /from '\.\/passPlay\.js'/, '匯入 passPlay');
  assert.match(play, /id="hs-name-a"/, '玩家1 名字輸入');
  assert.match(play, /id="hs-name-b"/, '玩家2 名字輸入');
  assert.match(play, /請交給/, '交接遮罩文案');
  assert.match(play, /passplay-confirm/, '交接確認按鈕');
  assert.match(play, /handoffState\(g, lm\.passHolder\)/, 'render 前判定交接');
  assert.match(play, /decisionOwner\(g\)/, 'viewer 跟決策權走');
  assert.match(play, /passplay-mask-btn/, '手動遮手牌按鈕');
  assert.match(play, /playerNames: lm\.playerNames/, '盤面顯示玩家名字');
  assert.match(play, /不計段位分/, '設定頁說明不計段位');
  ok('playUI 交接遮罩接線靜態稽核');
}

// ---------- 3a. 版本歷史存版/合併/上限 ----------
{
  const storage = fakeStorage();
  const deck = { id: 'd1', name: '赤炎', format: 'standard', main: [{ id: 'A', qty: 3 }], contractCardId: null };
  const t0 = 1_700_000_000_000;
  let r = recordDeckVersionBeforeEdit(deck, { storage, now: t0, reason: 'create' });
  assert.equal(r.recorded, true);
  assert.equal(r.history[0].total, 3);
  assert.equal(r.history[0].kinds, 1);
  // 內容未變（順序不同也不算變）不存
  r = recordDeckVersionBeforeEdit(
    { ...deck, main: [{ id: 'A', qty: 3 }] },
    { storage, now: t0 + DECK_HISTORY_COALESCE_MS + 1 },
  );
  assert.deepEqual([r.recorded, r.why], [false, 'unchanged']);
  assert.equal(deckContentKey({ ...deck, main: [{ id: 'B', qty: 1 }, { id: 'A', qty: 3 }] }),
    deckContentKey({ ...deck, main: [{ id: 'A', qty: 3 }, { id: 'B', qty: 1 }] }), '順序不算內容差異');
  // 合併窗內連續編輯不逐筆存（歷史停在編輯開始前）
  const edited = { ...deck, main: [{ id: 'A', qty: 3 }, { id: 'B', qty: 2 }] };
  r = recordDeckVersionBeforeEdit(edited, { storage, now: t0 + 1000 });
  assert.deepEqual([r.recorded, r.why], [false, 'coalesced']);
  assert.equal(listDeckHistory('d1', storage).length, 1);
  // 過合併窗再編輯：存新的基準版
  r = recordDeckVersionBeforeEdit(edited, { storage, now: t0 + DECK_HISTORY_COALESCE_MS + 1 });
  assert.equal(r.recorded, true);
  assert.equal(r.history[0].total, 5);
  assert.equal(r.history.length, 2);
  // force 跳過合併窗（回復前存現況），但內容相同仍不重複存
  const edited2 = { ...edited, name: '赤炎改' };
  r = recordDeckVersionBeforeEdit(edited2, { storage, now: t0 + DECK_HISTORY_COALESCE_MS + 2000, force: true, reason: 'before-restore' });
  assert.equal(r.recorded, true);
  assert.equal(r.history[0].reason, 'before-restore');
  r = recordDeckVersionBeforeEdit(edited2, { storage, now: t0 + DECK_HISTORY_COALESCE_MS + 3000, force: true });
  assert.deepEqual([r.recorded, r.why], [false, 'unchanged']);
  ok('版本歷史存版（未變不存/60 秒合併/force 存現況）');
}
{
  // 20 版上限：存 25 版只留最新 20 版
  const storage = fakeStorage();
  const t0 = 1_700_000_000_000;
  for (let i = 0; i < 25; i++) {
    recordDeckVersionBeforeEdit(
      { id: 'd2', name: `版${i}`, format: 'standard', main: [{ id: 'A', qty: i + 1 }], contractCardId: null },
      { storage, now: t0 + i * (DECK_HISTORY_COALESCE_MS + 1) },
    );
  }
  const history = listDeckHistory('d2', storage);
  assert.equal(history.length, MAX_DECK_VERSIONS);
  assert.equal(history[0].name, '版24', '最新在前');
  assert.equal(history[history.length - 1].name, '版5', '最舊被擠掉');
  // 回復 patch 以 savedAt 指定
  const patch = deckVersionPatch('d2', history[1].savedAt, storage);
  assert.equal(patch.name, '版23');
  assert.deepEqual(patch.main, [{ id: 'A', qty: 24 }]);
  assert.equal(deckVersionPatch('d2', 12345, storage), null, '找不到的版回 null');
  // 刪除清歷史＋孤兒修剪
  recordDeckVersionBeforeEdit(
    { id: 'd3', name: '孤兒', format: 'standard', main: [], contractCardId: null },
    { storage, now: t0 },
  );
  assert.equal(pruneDeckHistories(['d2'], storage), 1, '修剪不存在牌組的歷史');
  assert.equal(listDeckHistory('d3', storage).length, 0);
  assert.equal(clearDeckHistory('d2', storage), true);
  assert.equal(clearDeckHistory('d2', storage), false, '重複清回 false');
  assert.equal(listDeckHistory('d2', storage).length, 0);
  ok('版本歷史上限 20 版/回復 patch/刪除與孤兒清理');
}
{
  // 壞資料不 throw、逐筆丟棄
  const storage = fakeStorage({ [DECK_HISTORY_KEY]: '{"d1":[{"savedAt":"x","main":[]},{"savedAt":1000,"name":"好","format":"standard","main":[{"id":"A","qty":2},{"id":"","qty":9}]}],"d2":"junk"}' });
  const history = listDeckHistory('d1', storage);
  assert.equal(history.length, 1);
  assert.equal(history[0].total, 2, '壞卡片條目丟棄、張數重算');
  assert.deepEqual(listDeckHistory('d2', storage), []);
  const broken = fakeStorage({ [DECK_HISTORY_KEY]: 'not-json' });
  assert.deepEqual(listDeckHistory('d1', broken), []);
  ok('版本歷史壞資料容錯');
}

// ---------- 3b. deckStore 整合（假 localStorage） ----------
{
  const storage = fakeStorage();
  globalThis.localStorage = storage;
  try {
    const { deckStore } = await import('../../client/js/deckStore.js');
    const deck = deckStore.create('整合測試', 'standard');
    assert.equal(deckStore.history(deck.id).length, 1, '建立時存基準版');
    deckStore.addCard(deck.id, 'BS01-001', 3);
    deckStore.addCard(deck.id, 'BS01-002', 2);
    assert.equal(deckStore.get(deck.id).main.reduce((s, e) => s + e.qty, 0), 5);
    assert.equal(deckStore.history(deck.id).length, 1, '連續編輯合併、歷史停在建立時');
    // 回復建立時版本：先存現況（5 張）再回復成空牌組
    const createdAt = deckStore.history(deck.id)[0].savedAt;
    const restored = deckStore.restoreVersion(deck.id, createdAt);
    assert.equal(restored.main.length, 0, '回復成空牌組');
    const afterRestore = deckStore.history(deck.id);
    assert.equal(afterRestore[0].total, 5, '回復前現況已存版');
    assert.equal(afterRestore[0].reason, 'before-restore');
    // 再回復回 5 張版
    deckStore.restoreVersion(deck.id, afterRestore[0].savedAt);
    assert.equal(deckStore.get(deck.id).main.reduce((s, e) => s + e.qty, 0), 5, '可回復回來');
    // 牌組同步 payload 不含歷史（批次22 起改走 profile payload，見
    // test-improvements22-sync；舊 profile 相容）
    const payload = deckStore.exportSyncPayload();
    assert.ok(!('history' in payload), '牌組同步 payload 無 history 欄位');
    assert.ok(payload.decks.every((d) => !('history' in d)), '同步牌組無 history 欄位');
    // 刪除牌組清歷史
    deckStore.remove(deck.id);
    assert.equal(deckStore.history(deck.id).length, 0, '刪牌組清歷史');
  } finally {
    delete globalThis.localStorage;
  }
  ok('deckStore 版本歷史整合（建立/合併/回復存現況/牌組同步不含歷史/刪除清理）');
}

// ---------- 3c. deckUI 靜態稽核 ----------
{
  const deckUI = read('client/js/deckUI.js');
  assert.match(deckUI, /版本歷史/, '牌組頁版本歷史區');
  assert.match(deckUI, /deck-history-restore/, '回復按鈕');
  assert.match(deckUI, /restoreVersion\(deck\.id/, '回復走 deckStore');
  assert.match(deckUI, /歷史會隨同步碼一起備份/, '說明歷史隨同步碼備份（批次22）');
  ok('deckUI 版本歷史靜態稽核');
}

// ---------- 4a. 本機排行榜排序 ----------
{
  const friends = [
    { id: 'AAAAAA', nickname: '小明', note: '' },
    { id: 'BBBBBB', nickname: '小華', note: '' },
    { id: 'CCCCCC', nickname: '阿強', note: '' },
  ];
  const records = [
    // 小明：你 1 勝 2 敗（好友勝場 2），最近段位 650（舊的 500 不算）
    { result: 'loss', opponentFriendId: 'AAAAAA', opponentNickname: '小明', opponentRating: 500, finishedAt: '2026-12-01T00:00:00Z' },
    { result: 'win', opponentFriendId: 'AAAAAA', opponentNickname: '小明', opponentRating: null, finishedAt: '2026-12-02T00:00:00Z' },
    { result: 'loss', opponentFriendId: 'AAAAAA', opponentNickname: '小明', opponentRating: 650, finishedAt: '2026-12-03T00:00:00Z' },
    // 小華：無 ID 舊紀錄靠暱稱對上，你勝；無段位紀錄 → 未知排最後
    { result: 'win', opponentFriendId: null, opponentNickname: '小華', opponentRating: null, finishedAt: '2026-12-02T00:00:00Z' },
    // 阿強：段位 900 最高
    { result: 'win', opponentFriendId: 'CCCCCC', opponentNickname: '阿強', opponentRating: 900, finishedAt: '2026-12-02T00:00:00Z' },
  ];
  const board = buildLocalLeaderboard({
    self: { name: '我', rating: 700, wins: 10, losses: 5 },
    friends, records,
  });
  assert.deepEqual(board.rows.map((r) => r.name), ['阿強', '我', '小明', '小華'], '依段位分排序、未知最後');
  assert.equal(board.selfRank, 2, '自己名次');
  assert.equal(board.friendCount, 3);
  const xiaoming = board.rows.find((r) => r.id === 'AAAAAA');
  assert.equal(xiaoming.rating, 650, '好友段位取最近一次對戰紀錄');
  assert.equal(xiaoming.wins, 2, '好友勝場＝贏你的場數');
  assert.equal(xiaoming.losses, 1);
  assert.ok(Math.abs(xiaoming.winRate - 2 / 3) < 1e-9);
  assert.equal(xiaoming.tier.label, '白金');
  const xiaohua = board.rows.find((r) => r.id === 'BBBBBB');
  assert.equal(xiaohua.rating, null, '無段位紀錄顯示未知');
  assert.equal(xiaohua.tier, null);
  const self = board.rows.find((r) => r.isSelf);
  assert.equal(self.winRate, 10 / 15);
  assert.equal(self.rank, 2);
  // 無好友：只有自己、名次 1（UI 顯示加好友引導）
  const solo = buildLocalLeaderboard({ self: { name: '', rating: 0, wins: 0, losses: 0 }, friends: [], records: [] });
  assert.equal(solo.rows.length, 1);
  assert.equal(solo.selfRank, 1);
  assert.equal(solo.friendCount, 0);
  assert.equal(solo.rows[0].name, '你', '無暱稱顯示「你」');
  assert.equal(solo.rows[0].winRate, null, '無排位場次勝率 —');
  // latestFriendRatings：ID 對不上不亂配
  const ratings = latestFriendRatings(
    [{ opponentFriendId: 'ZZZZZZ', opponentNickname: '小明', opponentRating: 800, finishedAt: '2026-12-09T00:00:00Z' }],
    friends,
  );
  assert.equal(ratings.get('AAAAAA'), null, '有 ID 但不是好友時不退回暱稱配對');
  ok('本機排行榜排序/名次/好友視角勝場/最近段位');
}

// ---------- 4b. opponentRating 紀錄欄位 ----------
{
  const online = buildMatchRecord({
    mode: 'online', winnerIndex: 0, myIndex: 0, opponentRating: 650.7,
  });
  assert.equal(online.opponentRating, 650, '線上紀錄存對手段位（取整）');
  assert.equal(buildMatchRecord({ mode: 'online', winnerIndex: 0, opponentRating: 99999 }).opponentRating, 9999, '夾上限');
  assert.equal(buildMatchRecord({ mode: 'online', winnerIndex: 0 }).opponentRating, null, '無資料 null');
  assert.equal(buildMatchRecord({ mode: 'pve', winnerIndex: 0, opponentRating: 650 }).opponentRating, null, '非線上不存');
  const play = read('client/js/playUI.js');
  assert.match(play, /opponentRating: net\.opponentRating/, 'playUI 寫入對手段位');
  ok('opponentRating 紀錄欄位（線上 only/夾限/寫入接線）');
}

// ---------- 4c. statsUI 靜態稽核＋CSS ----------
{
  const stats = read('client/js/statsUI.js');
  assert.match(stats, /本機排行榜/, '戰績頁排行榜區');
  assert.match(stats, /不是伺服器全域榜/, '明寫本機榜');
  assert.match(stats, /leaderboard-row--self/, '自己名次高亮');
  assert.match(stats, /還沒有好友/, '無好友引導文字');
  assert.match(stats, /buildLocalLeaderboard/, '排序走 leaderboard 模組');
  const css = read('client/css/style.css');
  for (const cls of ['.pwa-install-card', '.passplay-handoff', '.passplay-mask-btn',
    '.deck-history', '.leaderboard-stats', '.leaderboard-row--self']) {
    assert.ok(css.includes(cls), `CSS 含 ${cls}`);
  }
  ok('statsUI 排行榜靜態稽核＋批次21 CSS');
}

console.log(`\n全部 ${passed} 項批次21 UI 測試通過`);
