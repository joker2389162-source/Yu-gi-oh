// 批次41：Brave 單獨待機＋profile 首屏拆分＋動畫/AI 演出＋線上體驗。
import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import { parseCardEffects } from '../../shared/engine/effects.js';
import * as core from '../../client/js/profileCore.js';
import * as sync from '../../shared/engine/profileSync.js';
import { sanitizeAccessibility, applyAccessibility, ANIM_SPEEDS } from '../../client/js/accessibility.js';
import { APP_VERSION } from '../../client/js/pwa.js';
import { AUTO_STEPS, shouldAutoAdvance } from '../../client/js/boardUx.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
const db = createCardDatabase({
  cardsData: { cards: [...load('cards.json').cards, ...load('cards-supplement.json').cards] },
  setsData: load('sets.json'), banlistData: load('banlist.json'),
  symbolsData: load('symbols.json'),
  costSymbolsOverridesData: load('cost-symbols-overrides.json'),
});
const starters = load('starters.json').starters;
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v107-improvements105'); ok('版本號 v46-improvements44');

function newGame() {
  const [a, b] = starters.filter((s) => s.group === 'standard').slice(0, 2);
  const g = new Game([a, b], db, { seed: 41, humanPlayers: [0, 1] });
  g.start(); g.humanPlayers = [];
  g.pendingMulligan = null; g.pendingFirstPlayer = null;
  return g;
}
let uidSeq = 41000;
function put(g, idx, cardId, cores = 1, extra = {}) {
  const inst = { uid: `t41-${uidSeq++}`, cardId, cores: Array(cores).fill(1),
    exhausted: false, blockedThisTurn: false, attackedThisTurn: false,
    kourinStack: [cardId], ...extra };
  g.players[idx].field.push(inst); return inst;
}
const allCards = [...load('cards.json').cards, ...load('cards-supplement.json').cards];
const hostCard = allCards.find((c) => c.type === 'spirit'
  && JSON.stringify(c.colors) === '["red"]' && c.bpLevels?.[0]?.cores === 1);
const braveCard = allCards.find((c) => c.type === 'brave'
  && JSON.stringify(c.colors) === '["blue"]' && (c.bp || 0) > 0
  && (load('symbols.json').symbols?.[c.id] ?? load('symbols.json')[c.id] ?? 0) > 0)
  || allCards.find((c) => c.type === 'brave' && (c.bp || 0) > 0);

// 1. Brave 單獨待機：加成即時停、宿主留場、結算完進棄牌區
{
  const g = newGame();
  const host = put(g, 0, hostCard.id, 1, {
    bravedWith: [{ uid: 't41-brave', cardId: braveCard.id }],
  });
  const bpWith = g.effectiveBp(host);
  assert.ok(g.instanceColors(host).includes('blue'), '合體中得藍色');
  const symWith = g.instanceSymbolCount(host);
  g.pendingEffectChoice = { kind: 'target', playerIdx: 0, candidates: [] }; // 擋 sweep 觀察待機
  const entry = g.destroyBraveAlone(0, host.uid, 't41-brave');
  assert.ok(entry?.standby, 'Brave entry 進待機');
  assert.ok(g.players[0].field.includes(host), '宿主留場');
  assert.equal(g.effectiveBp(host), bpWith - (braveCard.bp || 0), 'BP 加成即時停止');
  assert.ok(!g.instanceColors(host).includes('blue'), '顏色即時停止');
  assert.ok(g.instanceSymbolCount(host) < symWith, '符號即時停止');
  assert.ok(!g.players[0].cardTrash.includes(braveCard.id), '待機中未進棄牌區');
  assert.equal(g.destroyBraveAlone(0, host.uid, 't41-brave'), null, '重複破壞待機Brave無效');
  g.pendingEffectChoice = null;
  g._sweepStandby();
  assert.equal(host.bravedWith.length, 0, 'sweep 後 entry 移除');
  assert.ok(g.players[0].cardTrash.includes(braveCard.id), '結算完進棄牌區');
  ok('Brave 單獨待機（加成即停/宿主留場/sweep 離場）');
}

// 2. 解析：合體 Brave 破壞不再誤判破壞宿主；效果結算只破 Brave
{
  const card = db.getCard('BS30-074');
  const actions = parseCardEffects(card).flatMap((c) => c.actions);
  assert.ok(actions.some((a) => a.type === 'braveDestroy' && a.side === 'opponent'),
    'BS30-074 解析為 braveDestroy');
  assert.ok(!actions.some((a) => a.type === 'destroy'), '不再誤判 destroy 宿主');
  const g = newGame();
  const host = put(g, 1, hostCard.id, 1, {
    bravedWith: [{ uid: 't41-brave2', cardId: braveCard.id }],
  });
  const src = put(g, 0, hostCard.id, 1);
  g._resolveAction(0, src, { raw: '', body: '', index: 0 },
    { type: 'braveDestroy', side: 'opponent', count: 1 });
  assert.ok(g.players[1].field.includes(host), '效果結算宿主留場');
  assert.ok(g.players[1].cardTrash.includes(braveCard.id), 'Brave 進棄牌區');
  ok('braveDestroy 解析與結算（不誤傷宿主）');
}

// 3. profileCore 與 profileSync 規則一致＋首屏圖不含重模組
{
  for (const raw of ['  王小明  ', 'a'.repeat(30), 'x\u0001y', 42, null]) {
    assert.equal(core.sanitizeNickname(raw), sync.sanitizeNickname(raw));
    assert.equal(core.validateNickname(raw), sync.validateNickname(raw));
  }
  const favRaw = { 'BS01-001': { starred: true, updatedAt: 100 },
    'bad id': { starred: true, updatedAt: 1 }, 'BS01-002': false };
  assert.deepEqual(core.sanitizeFavoriteCards(favRaw, { now: 1000 }),
    sync.sanitizeFavoriteCards(favRaw, { now: 1000 }));
  const store = new Map();
  const fake = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  assert.equal(core.saveNickname('測試員', fake, 500).ok, true);
  assert.equal(core.loadNickname(fake).name, '測試員');
  assert.equal(core.toggleFavoriteCard('BS01-001', fake, 600), true);
  assert.ok(core.loadFavoriteCardIdSet(fake).has('BS01-001'));
  const app = read('client/js/app.js'); const cards = read('client/js/cardsUI.js');
  assert.ok(app.includes("from './profileCore.js'") && !app.includes("from './profile.js'"));
  assert.ok(cards.includes("from './profileCore.js'") && !cards.includes("from './profile.js'"));
  assert.ok(!/^import/m.test(read('client/js/profileCore.js')), 'profileCore 零相依');
  const index = read('client/index.html');
  assert.ok(index.includes('js/profileCore.js'));
  assert.ok(!index.includes('modulepreload" href="js/profile.js"'));
  assert.ok(!index.includes('modulepreload" href="js/story.js"'));
  assert.ok(!index.includes('modulepreload" href="js/season.js"'));
  assert.ok(!index.includes('modulepreload" href="js/achievements.js"'));
  const coreBytes = statSync(join(__dirname, '../../client/js/profileCore.js')).size;
  const chainBytes = ['shared/engine/profileSync.js', 'client/js/story.js',
    'client/js/season.js', 'client/js/achievements.js']
    .reduce((sum, f) => sum + statSync(join(__dirname, '../..', f)).size, 0);
  assert.ok(coreBytes < chainBytes / 10, `首屏 profile ${coreBytes}B << 舊鏈 ${chainBytes}B`);
  ok(`profileCore 拆分（${coreBytes}B 取代約 ${Math.round(chainBytes / 1024)}KB 相依鏈）`);
}

// 4. 動畫速度設定＋AI 分步演出接線
{
  assert.equal(sanitizeAccessibility(null).animSpeed, 'normal');
  assert.equal(sanitizeAccessibility({ animSpeed: 'fast' }).animSpeed, 'fast');
  assert.equal(sanitizeAccessibility({ animSpeed: 'bogus' }).animSpeed, 'normal');
  assert.ok(ANIM_SPEEDS.normal.aiBeatMs > ANIM_SPEEDS.fast.aiBeatMs);
  assert.equal(ANIM_SPEEDS.off.aiBeatMs, 0);
  const root = { dataset: {}, style: { props: {}, setProperty(k, v) { this.props[k] = v; } } };
  applyAccessibility({ animSpeed: 'fast' }, { documentElement: root });
  assert.equal(root.dataset.animSpeed, 'fast');
  assert.equal(root.style.props['--fx-scale'], '0.45');
  const play = read('client/js/playUI.js');
  assert.ok(play.includes('function aiBeat(lm)'), 'AI 分步演出 aiBeat');
  assert.ok(play.includes('skipAiPacing'), '跳過 AI 演出');
  assert.ok(play.includes('ai-skip-btn'), '跳過按鈕');
  assert.ok(read('client/index.html').includes('a11y-anim-speed'));
  assert.ok(read('client/css/style.css').includes('data-anim-speed="off"'));
  ok('動畫速度設定與 AI 分步演出');
}

// 5. 線上體驗：再戰逾時＋非阻塞提示
{
  const server = read('server/src/index.js');
  assert.ok(server.includes('REMATCH_TIMEOUT_MS'), 'server 再戰逾時');
  assert.ok(server.includes("reason: 'timeout'"), '逾時通知 reason');
  const play = read('client/js/playUI.js');
  assert.ok(play.includes("rematchState === 'timeout'"), 'client 逾時狀態 UI');
  assert.ok(!play.includes("alert('對手已離開"), '對手離開不再 alert');
  assert.ok(!play.includes("alert('房間已關閉"), '房間關閉不再 alert');
  ok('線上再戰逾時與非阻塞提示');
}


// 6. P0 回歸（玩家實測 v41 直式軟卡死/看不見精靈/開局流程）
{
  const play = read('client/js/playUI.js');
  const css = read('client/css/style.css');
  // 快速 PvE 不再以 tutorial:true 跳過猜拳/重抽
  assert.ok(!/quick-pve[\s\S]{0,900}tutorial: true/.test(play), '快速 PvE 不跳過開局流程');
  assert.ok(play.includes('formatMismatchMessage'), '賽制不一致擋開局');
  assert.ok(play.includes('resumeSlots.js'), '本機續局快照');
  assert.ok(play.includes('selectionMode = null; // 批次41 P0'), 'Esc 取消選擇狀態');
  // 覆蓋層不再蓋住操作：z 序與 pointer-events
  assert.ok(css.includes('.battlefield > .hand-sheet { z-index: 95; }'));
  assert.ok(css.includes('body.in-battle .onboarding-card { display: none; }'));
  assert.ok(css.includes('.bf-dialogs > * { pointer-events: none; }'));
  assert.ok(css.includes('.battlefield .field-card {'), '場上卡身底色');
  // 結束步驟自動推進：按一次結束回合就交給對手
  assert.ok(AUTO_STEPS.includes('end'));
  assert.ok(shouldAutoAdvance({ step: 'end', isMyTurn: true, winner: null }));
  assert.ok(!shouldAutoAdvance({ step: 'end', isMyTurn: true, winner: null,
    pendingEffectChoice: { playerIdx: 0 } }), '待選效果未結算不自動推進');
  // 續局快照/還原：狀態一致、uid 不撞號、可繼續推進
  const g = newGame();
  g.start();
  let guard = 0;
  while (g.currentStep !== 'main' && guard++ < 10) g.nextStep();
  const snap = g.snapshot();
  const restored = Game.restore(db, JSON.parse(JSON.stringify(snap)));
  assert.ok(restored, 'restore 成功');
  assert.equal(restored.turnNumber, g.turnNumber);
  assert.equal(restored.currentStep, g.currentStep);
  assert.deepEqual(restored.players[0].hand, g.players[0].hand);
  assert.equal(restored.players[0].reserve, g.players[0].reserve);
  restored.nextStep();
  assert.notEqual(restored.currentStep, 'main', '還原後可推進步驟');
  assert.equal(Game.restore(db, null), null);
  assert.equal(Game.restore(db, { players: [] }), null);
  ok('P0 回歸：開局流程/覆蓋層/結束回合/續局快照');
}

console.log(`test-improvements41: ${n} groups passed`);
