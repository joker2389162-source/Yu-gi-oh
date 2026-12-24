// 批次40 子任務B：待機常時效果/直前Lv 細節＋玩家體驗總檢＋首屏體積。
//
// 官方依據（綜合規則 Ver.1.1 10-2-2、永恆規則改訂公告「待機状態の統一」）：
//  - 待機中保留進入待機前受的/發揮的常時效果，可被參照、符號可輕減、
//    計入體數；自身只能新發揮待機相關誘發，不再新受非待機效果指定。
//  - 消滅待機以直前Lv 結算；待機可轉換（舊誘發取消、新誘發觸發），
//    但回手/回牌庫/除外待機中消滅不改目的地。
//  - 合體宿主待機時 Brave 維持合體，正式離場才分離。
// 玩家體驗：headless Chromium 被政策擋，改以靜態 DOM/CSS 稽核＋引擎
// 走查（選預組預設→猜拳→重抽→提示→打完一局的入口斷言）替代，據實
// 說明限制；真機四版面仍需使用者實測確認。
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import { parseCardEffects } from '../../shared/engine/effects.js';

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

function newGame(opts = {}) {
  const [a, b] = starters.filter((s) => s.group === 'standard').slice(0, 2);
  const g = new Game([a, b], db, { seed: 40, humanPlayers: [0, 1], ...opts });
  g.start(); return g;
}
let uidSeq = 99000;
function put(g, idx, cardId, cores = 1, extra = {}) {
  const inst = { uid: `t40-${uidSeq++}`, cardId, cores: Array(cores).fill(1),
    exhausted: false, blockedThisTurn: false, attackedThisTurn: false,
    kourinStack: [cardId], ...extra };
  g.players[idx].field.push(inst); return inst;
}
const allCards = load('cards.json').cards;
const lvCard = allCards.find((c) => c.type === 'spirit' && c.bpLevels?.length >= 2
  && c.bpLevels[0].cores === 1 && c.bpLevels[1].cores >= 3);
const redPlain = allCards.find((c) => c.type === 'spirit'
  && JSON.stringify(c.colors) === '["red"]' && !(c.text || '').trim());
const braveCard = allCards.find((c) => c.type === 'brave' && (c.colors || []).length);

// 1. 消滅直前Lv：Lv2（3核心）核心全移走消滅，待機中仍以 Lv2 結算
{
  const g = newGame(); g.humanPlayers = [];
  const inst = put(g, 0, lvCard.id, 3);
  assert.equal(g.levelOf(inst), 2);
  const lv2Bp = lvCard.bpLevels[1].bp;
  assert.equal(g.effectiveBp(inst), lv2Bp);
  g.pendingEffectChoice = { kind: 'target', playerIdx: 0, candidates: [] }; // 擋 sweep 觀察待機
  inst.cores = [];
  g._vanishIfBelowMinLevel(0, inst.uid);
  assert.equal(inst.standby?.destination, 'vanish');
  assert.equal(inst.standby.preLv, 2, '直前Lv=2');
  assert.equal(g.levelOf(inst), 2, '待機中 levelOf 保持直前Lv');
  assert.equal(g.effectiveBp(inst), lv2Bp, '待機中 BP 保持 Lv2 階');
  assert.equal(g._clauseLvActive({ lv: { min: 2, max: 2 } }, inst), true,
    'Lv2 常時條款待機中仍啟用');
  assert.equal(g._clauseLvActive({ lv: { min: 1, max: 1 } }, inst), false);
  g.pendingEffectChoice = null;
  const reserveBefore = g.players[0].reserve;
  g._sweepStandby();
  assert.ok(!g.players[0].field.includes(inst), '結算完離場');
  assert.ok(g.players[0].cardTrash.includes(lvCard.id));
  assert.equal(g.players[0].reserve, reserveBefore, '核心0消滅不憑空生核心');
  ok('消滅待機直前Lv（levelOf/BP/條款啟用）');
}

// 2. 待機中計數/輕減保留：符號輕減與場上體數含待機卡
{
  const g = newGame(); g.humanPlayers = [];
  const inst = put(g, 0, redPlain.id, 1);
  const allevCard = db.getCard(allCards.find((c) => c.costAlleviationColor === 'red'
    && (c.costAlleviationCount || 0) >= 1).id);
  const symBefore = g._fieldSymbolCount(0, 'red');
  const allevBefore = g._costAlleviationAmount(0, allevCard);
  const countBefore = g.players[0].field.length;
  g._enterStandby(inst, 'trash', 'battle');
  assert.equal(g._fieldSymbolCount(0, 'red'), symBefore, '待機中符號仍計入輕減');
  assert.equal(g._costAlleviationAmount(0, allevCard), allevBefore, '輕減額度不變');
  assert.equal(g.players[0].field.length, countBefore, '待機中仍計入體數');
  assert.equal(g.canCombat(inst, 'attack'), false, '待機不能攻擊');
  assert.equal(g.canCombat(inst, 'block'), false, '待機不能攔截');
  ok('待機中計數/符號輕減保留');
}

// 3. 合體宿主待機：Brave 維持合體（顏色/符號/BP），離場才分離
{
  const g = newGame(); g.humanPlayers = [];
  const host = put(g, 0, redPlain.id, 1,
    { bravedWith: [{ uid: 't40-brave', cardId: braveCard.id }] });
  const colorsBefore = g.instanceColors(host);
  const symBefore = g.instanceSymbolCount(host);
  const bpBefore = g.effectiveBp(host);
  g.pendingEffectChoice = { kind: 'target', playerIdx: 0, candidates: [] };
  g._destroy(0, host.uid, 'effect', { byOpponent: true });
  assert.equal(host.standby?.destination, 'trash');
  assert.deepEqual(g.instanceColors(host), colorsBefore, '待機中合體顏色保留');
  assert.equal(g.instanceSymbolCount(host), symBefore, '待機中合體符號保留');
  assert.equal(g.effectiveBp(host), bpBefore, '待機中合體 BP 保留');
  g.pendingEffectChoice = null;
  g.players[0].reserve = 5;
  g._sweepStandby();
  assert.ok(!g.players[0].field.includes(host), '宿主離場');
  assert.ok(g.players[0].field.some((c) => c.cardId === braveCard.id)
    || g.players[0].cardTrash.includes(braveCard.id), 'Brave 離場時分離留場或進棄牌');
  ok('合體宿主待機維持合體、離場分離');
}

// 4. 待機轉換：回手待機中受破壞→轉破壞待機，舊誘發取消、進棄牌不回手
{
  const g = newGame(); g.humanPlayers = [];
  const inst = put(g, 1, redPlain.id, 1);
  g._enterStandby(inst, 'hand', 'bounce');
  const oldGen = inst.standby.gen;
  g._enqueueClause(1, inst,
    { trigger: 'leaveField', body: '舊待機誘發', actions: [{ type: 'draw', count: 1 }] },
    { _standbyGen: oldGen });
  // 佇列頭加一條別人的工作，讓舊誘發不在正在結算的頭部
  const other = put(g, 0, redPlain.id, 1);
  g.effectQueue.unshift({ playerIdx: 0, sourceInst: other, actionIndex: 1,
    clause: { trigger: 'summon', body: 'x', actions: [{ type: 'draw', count: 0 }] },
    context: {} });
  const handBefore = g.players[1].hand.length;
  g.pendingEffectChoice = { kind: 'target', playerIdx: 0, candidates: [] }; // 擋 sweep
  g._destroy(1, inst.uid, 'effect', { byOpponent: true });
  assert.equal(inst.standby?.destination, 'trash', '轉為破壞待機');
  assert.ok(!g.effectQueue.some((j) => j.context?._standbyGen === oldGen),
    '舊待機未結算誘發取消');
  g.effectQueue.length = 0;
  g.pendingEffectChoice = null;
  g._sweepStandby();
  assert.equal(g.players[1].hand.length, handBefore, '不回手');
  assert.ok(g.players[1].cardTrash.includes(redPlain.id), '進棄牌區');
  ok('待機轉換（回手→破壞、舊誘發取消）');
}

// 5. 回手/回牌庫/除外待機中消滅：目的地不變
{
  for (const dest of ['hand', 'deckBottom', 'exile']) {
    const g = newGame(); g.humanPlayers = [];
    const inst = put(g, 0, lvCard.id, 3);
    g.levelOf(inst);
    g._enterStandby(inst, dest, 'bounce');
    inst.cores = []; // 結算中核心被移走至消滅門檻下
    g._vanishIfBelowMinLevel(0, inst.uid);
    assert.equal(inst.standby?.destination, dest, `${dest} 待機消滅不改目的地`);
    g._sweepStandby();
    const p = g.players[0];
    const arrived = dest === 'hand' ? p.hand.includes(lvCard.id)
      : dest === 'deckBottom' ? p.deck[p.deck.length - 1] === lvCard.id
      : (p.exileZone || []).includes(lvCard.id);
    assert.ok(arrived, `${dest} 結算完到達目的地`);
  }
  ok('回手/回牌庫/除外待機消滅目的地保留');
}

// 6. 回手效果走待機：_applyOneTarget bounce 先留場、結算完回手、核心回儲備
{
  const g = newGame(); g.humanPlayers = [];
  const src = put(g, 0, redPlain.id, 1);
  const target = put(g, 1, redPlain.id, 2);
  g.pendingEffectChoice = { kind: 'target', playerIdx: 0, candidates: [] };
  g._applyOneTarget(0, src, { trigger: 'summon', body: 'x' },
    { type: 'bounce', side: 'opponent', count: 1 },
    { uid: target.uid, cardId: target.cardId, ownerIdx: 1 });
  assert.ok(g.players[1].field.includes(target), '回手待機中留場');
  assert.equal(target.standby?.destination, 'hand');
  g.pendingEffectChoice = null;
  const reserveBefore = g.players[1].reserve;
  g._sweepStandby();
  assert.ok(!g.players[1].field.includes(target));
  assert.ok(g.players[1].hand.includes(redPlain.id), '結算完回手');
  assert.equal(g.players[1].reserve, reserveBefore + 2, '核心回儲備');
  ok('回手/回牌庫/除外統一待機入口');
}

// 7. 消滅時/破壞時觸發分流（解析器）＋待機中非待機誘發不新觸發
{
  const vanishCard = db.getCard('BS25-020');
  const clauses = parseCardEffects(vanishCard);
  assert.ok(clauses.some((c) => c.trigger === 'vanished'), '消滅時解析為 vanished');
  const bothCard = db.getCard('P14-21');
  assert.ok(parseCardEffects(bothCard)
    .some((c) => c.trigger === 'destroyedOrVanished'), '消滅/破壞時解析');
  const g = newGame(); g.humanPlayers = [];
  const inst = put(g, 0, 'BS25-020', 1);
  g._enterStandby(inst, 'vanish', 'below-min-level', { preLv: 1 });
  const q0 = g.effectQueue.length;
  g._fireEffects(0, inst, ['attack'], {});
  assert.equal(g.effectQueue.length, q0, '待機中攻擊時誘發不新觸發');
  g._fireEffects(0, inst, ['destroyed'], { destroyReason: 'effect' });
  assert.equal(g.effectQueue.length, q0, '消滅時條款不被破壞觸發');
  ok('消滅時/破壞時分流＋待機誘發閘門');
}

// 8. 待機卡不新受非待機效果指定；破壞/回手可指定（轉換）；核心不能搬
{
  const g = newGame(); g.humanPlayers = [];
  const inst = put(g, 1, redPlain.id, 1);
  const src = put(g, 0, redPlain.id, 1);
  g._enterStandby(inst, 'hand', 'bounce');
  const exhaustCands = g._choiceCandidates(0, src, { type: 'exhaust', side: 'opponent' });
  assert.ok(!exhaustCands.some((c) => c.uid === inst.uid), '疲勞候選排除待機卡');
  const destroyCands = g._choiceCandidates(0, src, { type: 'destroy', side: 'opponent' });
  assert.ok(destroyCands.some((c) => c.uid === inst.uid), '破壞候選含待機卡（轉換）');
  const autoExhaust = g._selectTargets(0, { type: 'exhaust', side: 'opponent', count: 1 }, src);
  assert.ok(!autoExhaust.some((c) => c.uid === inst.uid), '自動選目標排除待機卡');
  // 核心移動守衛（自己主要步驟）
  const g2 = newGame(); g2.humanPlayers = [];
  g2.activePlayerIndex = 0; g2.stepIndex = 4; // main
  const mine = put(g2, 0, redPlain.id, 1);
  g2._enterStandby(mine, 'hand', 'bounce');
  assert.throws(() => g2.attachCore(0, mine.uid, 1), /待機/);
  assert.throws(() => g2.detachCore(0, mine.uid, 1), /待機/);
  ok('待機卡指定/核心移動守衛');
}

// 9. 新手第一局走查（引擎入口）：選預組預設→猜拳→重抽→提示→可推進
{
  const ui = read('client/js/playUI.js');
  assert.match(ui, /quick-start/, '對戰頁快速開始列置頂');
  assert.ok(ui.indexOf('quick-start') < ui.indexOf('daily-challenge'),
    '快速開始在每日挑戰之前');
  assert.match(ui, /loadLastPveDecks/, '沿用上次預組');
  assert.match(ui, /defaultAiDifficulty/, '首局預設難度');
  assert.match(ui, /std\.find\(\(x\) => x\.id !== myDeck\?\.id\)/, '快速對電腦對手不同副');
  const g = newGame({ firstPlayerChoice: true, mulliganPhase: true });
  assert.ok(g.pendingFirstPlayer, '猜拳階段');
  g.rpsChoice(0, 'rock'); const r = g.rpsChoice(1, 'scissors');
  assert.equal(r.chooser, 0);
  g.chooseFirstPlayer(0, 0);
  assert.ok(g.pendingMulligan, '重抽階段');
  g.mulliganDecision(0, false); g.mulliganDecision(1, false);
  assert.equal(g.pendingMulligan, null);
  assert.ok(g.players[0].hand.length >= 4, '重抽後手牌就緒');
  ok('新手流程入口（快速開始/猜拳/重抽）');
}

// 10. 四版面靜態稽核：關鍵按鈕熱區/定位/斷點
{
  const css = read('client/css/style.css');
  assert.match(css, /\.mulligan-box button\{min-height:48px/, '重抽鈕熱區48');
  assert.match(css, /\.rps-btn[^{]*\{[^}]*min-height:44px/, '猜拳鈕熱區44');
  assert.match(css, /\.battlefield > \.bf-next \{[^}]*z-index: 16/, '結束回合鈕常駐層級');
  assert.match(css, /orientation:portrait\)\{\s*\.battlefield--portrait \.field-card\{width:clamp\(40px,min\(17vw,calc\(\(100dvh - 508px\)\*0\.35\)\),84px\)\}/,
    '直式短螢幕場上卡依高度封頂');
  assert.match(css, /orientation:landscape\) and \(max-height:450px\)\{\s*\.battlefield \.bf-fan \.hand-card\{width:clamp\(72px,23dvh,168px\)\}/,
    '橫式手機手牌縮小少遮場地');
  assert.match(css, /\.begin-battle-btn\{position:sticky;bottom:8px/, '手機開始鈕黏底');
  assert.match(css, /@media \(min-width: 1100px\) and \(min-height: 700px\)/, '電腦大螢幕斷點');
  assert.match(css, /\.quick-start button\{min-height:52px/, '快速開始鈕熱區52');
  ok('四版面 CSS 幾何/熱區稽核');
}

// 11. 首屏體積：preload 不含延後分頁模組、SW 預快取瘦身且相依完整
{
  const html = read('client/index.html');
  const preloads = [...html.matchAll(/rel="modulepreload" href="([^"]+)"/g)].map((m) => m[1]);
  for (const heavy of ['js/deckTemplates.js', 'js/replayAnalysis.js',
    'js/playUI.js', '../shared/engine/game.js']) {
    assert.ok(!preloads.includes(heavy), `首屏不 preload ${heavy}`);
  }
  const sw = read('client/sw.js');
  const list = sw.match(/const PRECACHE = \[([\s\S]*?)\];/)[1];
  const entries = [...list.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  for (const opt of ['./js/statsUI.js', './js/dailyPuzzle.js', './js/pushNotify.js']) {
    assert.ok(!entries.includes(opt), `SW 不預快取選配 ${opt}（runtime cache）`);
  }
  // playUI/deckUI 靜態相依必須在預快取，離線首次開局不缺模組
  for (const dep of ['./js/playUI.js', './js/friends.js', './js/tournament.js',
    './js/coop.js', './js/deckUI.js', './js/qrShare.js',
    '../shared/engine/game.js', '../shared/data/cards-standard.json']) {
    assert.ok(entries.includes(dep), `SW 預快取含相依 ${dep}`);
  }
  for (const e of entries) {
    assert.ok(existsSync(resolve(__dirname, '../../client', e)), `預快取檔案存在 ${e}`);
  }
  const app = read('client/js/app.js');
  assert.match(app, /import\('\.\/playUI\.js'\)\.catch/, 'idle 預熱對戰模組');
  assert.match(app, /saveData/, '省流量不預熱');
  ok('首屏體積（preload/SW 瘦身/idle 預熱）');
}

console.log(`test-improvements40-standby: ${n} groups passed`);
