// 批次49：開局待決全狀態稽核/預組收藏雲端同步/Log 可讀性/設定面板。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import { openingPending, isOpeningPending, shouldAutoAdvance, aiNeedsDrive } from '../../client/js/boardUx.js';
import { progressSignature, pendingStates } from '../../client/js/softLock.js';
import { groupLogByTurn, isKeyLogEntry, logLine } from '../../client/js/battlefield.js';
import { SETTINGS_GROUPS, settingsSummary } from '../../client/js/settingsPanel.js';
import {
  loadStarterFavorites, saveStarterFavorites, loadStarterFavoritesMeta,
} from '../../client/js/journeyUx.js';
import {
  sanitizeProfile, mergeProfiles, sanitizeStarterFavorites, starterFavoriteIds,
} from '../../shared/engine/profileSync.js';
import { exportProfilePayload, mergeRemoteProfile } from '../../client/js/profile.js';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v130-improvements128');
assert.match(read('client/sw.js'), /bs-shell-v130/);
assert.ok(read('client/sw.js').includes('settingsPanel.js'), 'SW 預快取 settingsPanel');
ok('版本號 v130-improvements128＋SW v51');

// 1 開局待決：判定單一來源＋所有自動驅動擋下
{
  assert.equal(openingPending({ pendingFirstPlayer: { phase: 'rps' } }), 'rps');
  assert.equal(openingPending({ pendingFirstPlayer: { phase: 'choose' } }), 'choose');
  assert.equal(openingPending({ pendingMulligan: { index: 0 } }), 'mulligan');
  assert.equal(openingPending({}), null);
  for (const pend of [{ pendingFirstPlayer: { phase: 'rps' } },
    { pendingFirstPlayer: { phase: 'choose' } }, { pendingMulligan: { index: 1 } }]) {
    assert.ok(isOpeningPending(pend));
    assert.ok(!shouldAutoAdvance({ step: 'start', isMyTurn: true, winner: null, ...pend }),
      '自動步驟不推進');
    assert.ok(!aiNeedsDrive({ mode: 'pve', activePlayerIndex: 1, aiIndex: 1, winner: null, ...pend }),
      '看門狗不驅動 AI');
  }
  const ui = read('client/js/playUI.js');
  assert.ok(ui.includes('if (isOpeningPending(g)) return false;'), 'aiBeat 開局守衛');
  assert.ok(ui.includes('!isOpeningPending(restored)'), '續局還原不誤驅動');
  assert.ok(ui.includes("showBattleToast('先完成猜拳與換牌，再開始回合。')"), 'onNextStep 開局擋下（批次128 改站內 toast）');
  assert.ok((ui.match(/開局結束且 AI 先攻時立即驅動/g) || []).length >= 3,
    '猜拳/擲幣/選先後攻後 AI 先攻立即驅動');
  assert.ok(ui.includes('if (g.pendingMulligan) return g.mulliganPlayerIdx'), '換牌決策者判定');
  // 卡住簽章：開局進展算進展（不誤報卡住）
  const s1 = progressSignature({ pendingFirstPlayer: { phase: 'rps', choices: {} } });
  const s2 = progressSignature({ pendingFirstPlayer: { phase: 'rps', choices: { 0: 'rock' } } });
  const s3 = progressSignature({ pendingMulligan: { index: 0 }, mulliganPlayerIdx: 0 });
  const s4 = progressSignature({ pendingMulligan: { index: 1 }, mulliganPlayerIdx: 1 });
  assert.notEqual(s1, s2); assert.notEqual(s3, s4);
  assert.equal(pendingStates({ pendingMulligan: { index: 0 }, winner: null })[0].id, 'mulligan');
  ok('開局待決全狀態稽核（自動推進/看門狗/aiBeat/續局/簽章）');
}

// 2 引擎開局走局＋快照還原在猜拳/換牌中途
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
  const g = new Game([starters[0], starters[1]], db,
    { seed: 49, humanPlayers: [0], aiDifficulties: { 1: 'easy' }, mulliganPhase: true, firstPlayerChoice: true });
  g.start();
  assert.equal(openingPending(g), 'rps');
  const restored1 = Game.restore(db, g.snapshot());
  assert.equal(openingPending(restored1), 'rps', '猜拳中續局還原');
  g.rpsChoice(0, 'rock'); g.rpsChoice(1, 'scissors');
  assert.equal(openingPending(g), 'choose');
  g.chooseFirstPlayer(0, 1); // AI 先攻
  assert.equal(openingPending(g), 'mulligan');
  const restored2 = Game.restore(db, g.snapshot());
  assert.equal(openingPending(restored2), 'mulligan', '換牌中續局還原');
  while (g.pendingMulligan) g.mulliganDecision(g.mulliganPlayerIdx, false);
  assert.equal(openingPending(g), null);
  assert.equal(g.activePlayerIndex, 1, 'AI 先攻');
  ok('引擎開局猜拳→選先攻→換牌＋中途快照還原');
}

// 3 預組收藏雲端同步（墓碑傳播/舊資料相容）
{
  const mkStore = () => {
    const m = new Map();
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), _m: m };
  };
  const store = mkStore();
  saveStarterFavorites(['STD-A', 'STD-B'], store, 1000);
  assert.deepEqual(loadStarterFavorites(store).sort(), ['STD-A', 'STD-B']);
  saveStarterFavorites(['STD-A'], store, 2000); // 取消 B → 墓碑
  assert.deepEqual(loadStarterFavorites(store), ['STD-A']);
  assert.equal(loadStarterFavoritesMeta(store)['STD-B'].starred, false, '取消留墓碑');
  // 舊版只有陣列鍵
  const legacy = mkStore();
  legacy.setItem('bs_starter_favorites_v1', JSON.stringify(['OLD-1']));
  assert.deepEqual(loadStarterFavorites(legacy), ['OLD-1'], '舊陣列鍵相容');
  // profile 合併：較新墓碑勝過舊收藏；舊 profile 無欄位不洗掉
  const local = sanitizeProfile({ starterFavorites: { 'STD-B': { starred: true, updatedAt: 1000 } } });
  const remote = sanitizeProfile({ starterFavorites: {
    'STD-B': { starred: false, updatedAt: 2000 }, 'STD-C': { starred: true, updatedAt: 2000 } } });
  const { profile, stats } = mergeProfiles(local, remote);
  assert.deepEqual(starterFavoriteIds(profile.starterFavorites), ['STD-C'], '墓碑傳播＋新收藏聯集');
  assert.equal(stats.starterFavoritesTotal, 1);
  const mergedOld = mergeProfiles(profile, sanitizeProfile({}));
  assert.deepEqual(starterFavoriteIds(mergedOld.profile.starterFavorites), ['STD-C'], '舊 profile 不洗掉');
  assert.deepEqual(sanitizeStarterFavorites(['X-1']), { 'X-1': { starred: true, updatedAt: 0 } });
  // client export/merge 寫回
  const devA = mkStore(); saveStarterFavorites(['STD-A'], devA, 3000);
  const payload = exportProfilePayload(devA);
  assert.deepEqual(starterFavoriteIds(payload.starterFavorites), ['STD-A'], 'export 帶預組收藏');
  const devB = mkStore();
  mergeRemoteProfile(payload, devB);
  assert.deepEqual(loadStarterFavorites(devB), ['STD-A'], '換裝置還原預組收藏');
  ok('預組收藏雲端同步（墓碑/相容/export/還原）');
}

// 4 Log 可讀性：回合分隔＋關鍵事件
{
  const entries = [
    { type: 'rps', choices: {} }, { type: 'mulligan', player: 0, redraw: false },
    { type: 'step', step: 'start', turn: 1, activePlayer: 0 },
    { type: 'summon', player: 0, cardId: 'X' },
    { type: 'step', step: 'main', turn: 1, activePlayer: 0 },
    { type: 'declare-attack', player: 0, cardId: 'X' },
    { type: 'step', step: 'start', turn: 2, activePlayer: 1 },
    { type: 'life-damage', player: 0, count: 1 },
  ];
  const groups = groupLogByTurn(entries);
  assert.deepEqual(groups.map((g) => g.label), ['第 2 回合・P2', '第 1 回合・P1', '開局'],
    '最新回合在上、開局組獨立');
  assert.equal(groups[1].rows[0].type, 'declare-attack', '組內最新在上');
  assert.ok(!groups.some((g) => g.rows.some((r) => r.type === 'step')), 'step 不重複列');
  assert.ok(isKeyLogEntry({ type: 'life-damage' }) && isKeyLogEntry({ type: 'summon' }));
  assert.ok(!isKeyLogEntry({ type: 'move-core' }));
  assert.ok(logLine({ type: 'mulligan', player: 0 }).includes('開局換牌'));
  assert.ok(logLine({ type: 'rps-tie' }).includes('平手'));
  const ui = read('client/js/playUI.js');
  assert.ok(ui.includes('logTimeline(state.logWindow || state.recentLog') && ui.includes('bf-log-row--key'), 'Log 抽屜接線');
  const css = read('client/css/style.css');
  assert.ok(css.includes('.bf-log-turn') && css.includes('.bf-log-row--key'), 'Log 分隔/關鍵樣式');
  ok('對戰 Log 回合分隔＋關鍵事件標示');
}

// 5 設定面板一頁看懂
{
  assert.deepEqual(SETTINGS_GROUPS.map((g) => g.id), ['anim', 'sound', 'hints']);
  const s = settingsSummary({ animSpeed: 'fast', fontSize: 'large', colorblind: true,
    muted: false, bgm: true, hints: true, autoSteps: false });
  for (const needle of ['動畫 快速', '字體 大', '色弱 開', '背景音樂 開', '自動步驟 關']) {
    assert.ok(s.includes(needle), `摘要含 ${needle}`);
  }
  const html = read('client/index.html');
  for (const id of ['settings-btn', 'settings-panel', 'settings-anim-speed', 'settings-muted',
    'settings-bgm', 'settings-hints', 'settings-auto-steps', 'settings-summary']) {
    assert.ok(html.includes(`id="${id}"`), `設定面板 ${id}`);
  }
  const app = read('client/js/app.js');
  assert.ok(app.includes('settingsSummary') && app.includes("setPref('bs_hints_on'"), '設定接線');
  assert.ok(app.includes('a11y?.update?.'), '與頂欄無障礙控制鏡像');
  const css = read('client/css/style.css');
  assert.ok(css.includes('.settings-panel') && css.includes('.settings-grid'), '設定面板樣式');
  ok('設定面板（動畫/音效/提示一頁看懂）');
}

console.log(`\ntest-improvements49-ui: ${n} groups passed`);
