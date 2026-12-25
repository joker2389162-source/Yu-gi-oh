// 批次50：設定面板音量鏡像/Log 視窗截斷修復/結算流程/卡表增量分頁。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import { SETTINGS_GROUPS, settingsSummary, volumePercent, percentVolume } from '../../client/js/settingsPanel.js';
import { groupLogByTurn, logLine } from '../../client/js/battlefield.js';
import { opponentThinking } from '../../client/js/boardUx.js';
import { KEYWORD_LABELS } from '../../client/js/cardView.js';
import { friendlyError } from '../../client/js/playUI.js';
import { gameOverActions, GAME_OVER_HINT, JOURNEY_FRICTIONS } from '../../client/js/journeyUx.js';
import { CARD_PAGE_SIZE, cardPageWindow } from '../../client/js/cardsUI.js';
import { maskStateForSpectator } from '../src/spectator.js';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
const load = (f) => JSON.parse(read(`shared/data/${f}`));
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v103-improvements101');
assert.match(read('client/sw.js'), /bs-shell-v103/);
ok('版本號 v103-improvements101＋SW v52');

// 1 音量鏡像純邏輯＋接線
{
  assert.equal(volumePercent(0.7), 70);
  assert.equal(volumePercent(1.5), 100);
  assert.equal(volumePercent(-1), 0);
  assert.equal(volumePercent('x'), 70);
  assert.equal(volumePercent(undefined, 35), 35);
  assert.equal(percentVolume(35), 0.35);
  assert.equal(percentVolume(200), 1);
  assert.equal(percentVolume('x', 0.35), 0.35);
  const soundGroup = SETTINGS_GROUPS.find((g) => g.id === 'sound');
  assert.deepEqual(soundGroup.items.map((i) => i.id),
    ['muted', 'soundVolume', 'bgm', 'bgmVolume'], '音效組含兩支音量滑桿');
  assert.ok(soundGroup.items.filter((i) => i.kind === 'range').every((i) => i.min === 0 && i.max === 100));
  const s = settingsSummary({ muted: false, soundVolume: 0.7, bgm: true, bgmVolume: 0.35 });
  assert.ok(s.includes('音效 開 70%') && s.includes('背景音樂 開 35%'), '摘要含音量百分比');
  assert.ok(settingsSummary({ muted: true, bgm: false }).includes('音效 靜音'));
  const html = read('client/index.html');
  for (const id of ['settings-sound-volume', 'settings-sound-volume-pct',
    'settings-bgm-volume', 'settings-bgm-volume-pct']) {
    assert.ok(html.includes(`id="${id}"`), `面板 ${id}`);
  }
  assert.ok(!html.includes('音量在頂欄'), '舊「去頂欄調音量」提示移除');
  const app = read('client/js/app.js');
  for (const needle of ["$('settings-sound-volume')?.addEventListener('input'",
    "$('settings-bgm-volume')?.addEventListener('input'",
    "$('sound-volume')?.addEventListener('input'",
    "$('bgm-volume')?.addEventListener('input'",
    'setBgmVolume', 'volumePercent(getSoundSettings().volume)']) {
    assert.ok(app.includes(needle), `音量鏡像接線 ${needle}`);
  }
  const css = read('client/css/style.css');
  assert.ok(css.includes('.settings-group input[type="range"]'), '滑桿樣式/熱區');
  ok('設定面板音量鏡像（面板↔頂欄雙向、拉高自動開）');
}

// 2 Log 截斷：真開局標開局、視窗中途標更早紀錄；logWindow 160＋觀戰遮罩
{
  const opening = groupLogByTurn([
    { type: 'game-start' }, { type: 'first-player', player: 0 },
    { type: 'step', step: 'start', turn: 1, activePlayer: 0 },
    { type: 'summon', player: 0, cardId: 'X' },
  ]);
  assert.ok(opening.some((g) => g.label === '開局'), '真開局標開局');
  const truncated = groupLogByTurn([
    { type: 'summon', player: 1, cardId: 'Y' }, // 視窗從第 5 回合中途開始
    { type: 'step', step: 'main', turn: 6, activePlayer: 0 },
    { type: 'declare-attack', player: 0, uid: 'u1' },
  ]);
  assert.ok(truncated.some((g) => g.label.startsWith('更早紀錄')), '截斷舊事件不誤標開局');
  assert.ok(!truncated.some((g) => g.label === '開局'));
  assert.ok(truncated.some((g) => g.label.includes('第 6 回合')));
  const masked = maskStateForSpectator({
    players: [{ hand: ['A'], handCount: 1 }, { hand: [], handCount: 0 }],
    recentLog: [{ type: 'set-burst', cardId: 'SECRET', uid: 'u' }],
    logWindow: [
      { type: 'set-burst', cardId: 'SECRET2', uid: 'u2' },
      { type: 'effect', cardId: 'PUB', target: 'SECRET-T' },
      { type: 'step', step: 'main', turn: 3, activePlayer: 0 },
    ],
  });
  assert.ok(!JSON.stringify(masked.logWindow).includes('SECRET'), 'logWindow 觀戰遮罩');
  assert.equal(masked.logWindow.length, 3);
  const ui = read('client/js/playUI.js');
  assert.ok(ui.includes('logTimeline(state.logWindow || state.recentLog'), 'Log 抽屜用 logWindow');
  assert.ok(read('shared/engine/game.js').includes('logWindow: this.log.slice(-160)'), '引擎 logWindow 160');
  ok('Log 視窗截斷修復（160 筆＋更早紀錄標示＋觀戰遮罩）');
}

// 3 結算流程
{
  assert.deepEqual(gameOverActions({ mode: 'local', canChangeDeck: true }),
    { primary: 'rematch', actions: ['rematch', 'changeDeck', 'quit'] });
  assert.deepEqual(gameOverActions({ mode: 'local', canChangeDeck: false }).actions,
    ['rematch', 'quit']);
  assert.equal(gameOverActions({ mode: 'online', rematchState: 'waiting', canChangeDeck: true }).primary, 'decline');
  assert.equal(gameOverActions({ mode: 'online', rematchState: 'requested' }).primary, 'rematch');
  assert.deepEqual(gameOverActions({ spectator: true }), { primary: 'quit', actions: ['quit'] });
  assert.ok(GAME_OVER_HINT.includes('換預組再戰'));
  assert.ok(JOURNEY_FRICTIONS.some((f) => f.fix.includes('批次50')), '摩擦清單含結算打磨');
  const ui = read('client/js/playUI.js');
  for (const needle of ['game-over-btn--primary', 'GAME_OVER_HINT', 'gameOverActions(',
    "busyLabel = '⏳ 開局中…'", "'⏳ 回選單…'", 'autofocus']) {
    assert.ok(ui.includes(needle), `結算接線 ${needle}`);
  }
  assert.ok(read('client/css/style.css').includes('.game-over button.game-over-btn--primary'));
  ok('結算→再戰/換預組/回選單（主按鈕＋防連點＋焦點）');
}

// 4 卡表增量分頁
{
  assert.equal(CARD_PAGE_SIZE, 60);
  assert.deepEqual(cardPageWindow(15609, 60),
    { shown: 60, remaining: 15549, nextShown: 120, hasMore: true });
  assert.deepEqual(cardPageWindow(100, 60),
    { shown: 60, remaining: 40, nextShown: 100, hasMore: true });
  assert.deepEqual(cardPageWindow(100, 100),
    { shown: 100, remaining: 0, nextShown: 100, hasMore: false });
  assert.deepEqual(cardPageWindow(0, 60),
    { shown: 0, remaining: 0, nextShown: 0, hasMore: false });
  assert.equal(cardPageWindow(50, 999).shown, 50, 'shown 夾值');
  const ui = read('client/js/cardsUI.js');
  for (const needle of ['function renderNow(appendFrom = null)', 'cachedList',
    'renderNow(from)', 'cardPageWindow(list.length, shownCount, PAGE_SIZE)',
    'loadMoreObserver', 'poolCollectionKey', 'deckQty',
    '已顯示全部']) {
    assert.ok(ui.includes(needle), `卡表接線 ${needle}`);
  }
  ok('卡表增量分頁（追加不重畫＋捲底自動載＋收集冊快取）');
}

// 5 引擎走局：完整開局→推進步驟，logWindow 含開局與回合 step
{
  const db = createCardDatabase({
    cardsData: { cards: [...load('cards.json').cards, ...load('cards-supplement.json').cards] },
    setsData: load('sets.json'), banlistData: load('banlist.json'),
    symbolsData: load('symbols.json'),
    costSymbolsOverridesData: load('cost-symbols-overrides.json'),
  });
  const starters = load('starters.json').starters.filter((x) => x.group === 'standard');
  for (let seed = 1; seed <= 5; seed++) {
    const a = starters[seed % starters.length];
    const b = starters[(seed + 3) % starters.length];
    const g = new Game([a, b], db, { seed, humanPlayers: [0],
      aiDifficulties: { 1: 'easy' }, mulliganPhase: true, firstPlayerChoice: true });
    g.start();
    assert.ok(g.pendingFirstPlayer, '猜拳階段存在');
    g.rpsChoice(0, 'rock');
    if (g.pendingFirstPlayer?.choices[1] === undefined) g.rpsChoice(1, 'scissors');
    if (g.pendingFirstPlayer?.phase === 'choose') g.chooseFirstPlayer(g.pendingFirstPlayer.chooser, 0);
    while (g.pendingMulligan) g.mulliganDecision(g.mulliganPlayerIdx, false);
    let guard = 0;
    while (g.currentStep !== 'main' && guard++ < 10) g.nextStep();
    for (const id of [...g.players[0].hand]) { try { g.summon(0, id); break; } catch { /* 下一張 */ } }
    const st = g.getState(0);
    assert.ok(Array.isArray(st.logWindow) && st.logWindow.length >= st.recentLog.length);
    assert.ok(st.logWindow.length <= 160);
    const groups = groupLogByTurn(st.logWindow);
    assert.ok(groups.some((x) => x.label === '開局'), 'logWindow 含真開局組');
    assert.ok(st.logWindow.some((e) => e.type === 'step' && e.turn === 1), 'logWindow 含第1回合 step');
  }
  ok('引擎走局 5 種子開局→主要步驟＋logWindow 分組');
}

// 6 緊急 P0：移動核心必崩（log target=uid 查卡名拋錯）全路徑回歸
{
  // logLine 對 uid/未知 id/拋錯 nameOf 都不能崩
  const throwingNameOf = (id) => { throw new Error(`未知卡片編號: ${id}`); };
  assert.ok(logLine({ type: 'attach-core', player: 0, target: 'u16', amount: 1 }, throwingNameOf).includes('◆×1'));
  assert.ok(!logLine({ type: 'attach-core', player: 0, target: 'u16', amount: 1 }, throwingNameOf).includes('BP'));
  assert.ok(logLine({ type: 'move-core', player: 0, source: 'u16', target: 'u17', amount: 1 }, throwingNameOf));
  assert.ok(logLine({ type: 'effect', player: 0, cardId: 'NOPE', action: 'clash', target: 'u16' }, throwingNameOf).includes('強制攔截'));
  assert.ok(friendlyError(new Error('未知卡片編號: u16')).includes('資料讀不到'));
  assert.ok(KEYWORD_LABELS.clash.includes('強制攔截'));
  assert.equal(opponentThinking({ winner: null, activePlayerIndex: 1, pendingMulligan: { playerIdx: 0 } }, 0), false, '重抽不顯示AI思考');
  assert.equal(opponentThinking({ winner: null, activePlayerIndex: 1, pendingFirstPlayer: { phase: 'rps' } }, 0), false);
  // 引擎全路徑：＋/−/搬→/魂 attach/detach/swap，uid 形如實機 u16
  const db = createCardDatabase({ cardsData: load('cards.json'), setsData: load('sets.json'),
    banlistData: load('banlist.json'), symbolsData: load('symbols.json') });
  const starters = load('starters.json').starters;
  const spirit = db.allCards().find((c) => c.type === 'spirit' && c.bpLevels?.length >= 2 && c.bpLevels[0].cores === 1);
  const inst = (uid, cores) => ({ uid, cardId: spirit.id, cores: Array(cores).fill(1),
    summonedTurn: 0, exhausted: false, blockedThisTurn: false, attackedThisTurn: false,
    awakened: false, kourinStack: [spirit.id] });
  const nameOf = (id) => db.getCard(id)?.nameZh || db.getCard(id)?.name;
  const renderLog = (g) => groupLogByTurn(g.getState(0).logWindow)
    .flatMap((x) => x.rows.map((e) => logLine(e, nameOf))).join('\n');
  const g = new Game([starters[0], starters[1]], db); g.start();
  while (g.currentStep !== 'main') g.nextStep();
  g._p(0).field.push(inst('u16', 2), inst('u17', 2));
  g._p(0).reserve = 5;
  g.attachCore(0, 'u16'); assert.ok(renderLog(g).includes('放置核心'), '＋後 Log 可渲染');
  g.detachCore(0, 'u16'); assert.ok(renderLog(g));
  g.moveCoreBetweenField(0, 'u16', 'u17'); assert.ok(renderLog(g).includes('移動核心'), '搬→後 Log 可渲染');
  g.attachCore(0, 'u16', 1, { soul: true }); assert.ok(renderLog(g));
  g.swapSoulCore(0, 'u17'); assert.ok(renderLog(g).includes('魂核心交換'));
  g.swapSoulCore(0, null); assert.ok(renderLog(g));
  g.attachCore(0, 'u17', 1, { soul: true });
  g.detachCore(0, 'u17', 1, { soul: true }); assert.ok(renderLog(g));
  // 續局還原後移動核心（毒 log 在快照裡也要能渲染＋繼續操作）
  const snap = JSON.parse(JSON.stringify(g.snapshot()));
  const restored = Game.restore(db, snap);
  assert.ok(renderLog(restored), '還原後 Log 可渲染');
  const rf = restored._p(0).field[0];
  restored._p(0).reserve = Math.max(restored._p(0).reserve, 3);
  restored.attachCore(0, rf.uid);
  assert.ok(renderLog(restored).includes('放置核心'), '還原後＋核心可渲染');
  // 舊存檔毒 log（只有 uid target）直接渲染不崩
  assert.ok(logLine({ type: 'attach-core', player: 0, target: 'u16', amount: 1 }, nameOf));
  ok('P0 核心移動全路徑＋續局還原＋毒log不崩');
}


console.log(`\ntest-improvements50-ui: ${n} groups passed`);
