// 批次37：規則官網對照第二批（指定攻擊驗證/場上核心付費/輕減符號數/
// 真界放・継召/步驟觸發順序），以官方綜合規則 Ver.1.1 為準。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import { APP_VERSION } from '../../client/js/pwa.js';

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
let n = 0;
const ok = (name) => { n++; console.log('ok -', name); };

assert.equal(APP_VERSION, 'v105-improvements103');
ok('版本號 v46-improvements44');

function newGame(seed = 37) {
  const [a, b] = starters.filter((s) => s.group === 'standard').slice(0, 2);
  const g = new Game([a, b], db, { seed, humanPlayers: [0, 1] });
  g.start();
  if (g.pendingMulligan) { g.mulliganDecision(0, false); g.mulliganDecision(1, false); }
  return g;
}
let uidSeq = 90000;
function putOnField(g, idx, cardId, cores = 1, extra = {}) {
  const inst = {
    uid: `t37-${uidSeq++}`, cardId, cores: Array(cores).fill(1),
    exhausted: false, blockedThisTurn: false, attackedThisTurn: false,
    kourinStack: [cardId], ...extra,
  };
  g.players[idx].field.push(inst);
  return inst;
}
function gotoStep(g, step) {
  let guard = 0;
  while ((g.currentStep !== step || g.activePlayerIndex !== 0) && guard++ < 60) g.nextStep();
  assert.equal(g.currentStep, step);
  assert.equal(g.activePlayerIndex, 0);
}

// 1. 指定攻擊驗證：無能力者指定攻擊被擋、有能力者可、目標須在對手場上
{
  const g = newGame();
  gotoStep(g, 'main');
  // 找一張有指定攻擊條款與一張沒有的精靈
  const all = [...load('cards.json').cards];
  const designated = all.find((c) => c.type === 'spirit'
    && /相手のスピリット1体を指定してアタックできる/.test(c.text || ''));
  const plain = all.find((c) => c.type === 'spirit' && !/指定してアタック|アタックできない/.test(c.text || '') && (c.text || '').length < 80
    && c.bpLevels?.[0]?.cores === 1);
  assert.ok(designated && plain, '測試卡存在');
  const atkPlain = putOnField(g, 0, plain.id, 1);
  const atkDes = putOnField(g, 0, designated.id, 3);
  const target = putOnField(g, 1, plain.id, 1);
  gotoStep(g, 'attack');
  assert.throws(() => g.declareAttack(0, atkPlain.uid, target.uid), /沒有指定攻擊能力/);
  assert.throws(() => g.declareAttack(0, atkDes.uid, atkPlain.uid), /不在對手場上/);
  assert.throws(() => g.declareAttack(0, atkDes.uid, 'no-such-uid'), /不在對手場上/);
  const pa = g.declareAttack(0, atkDes.uid, target.uid);
  assert.equal(pa.designatedUid, target.uid);
  assert.equal(pa.flashPhase, 'block', '指定攻擊直接攔截宣告');
  // 伺服器走同一引擎，payload paySources/指定目標皆權威驗證
  const server = read('server/src/index.js');
  assert.ok(server.includes("game.declareAttack(idx, payload.attackerUid, payload.designatedUid || null)"));
  ok('指定攻擊引擎/伺服器驗證（防作弊）');
}

// 2. 場上核心付費：儲備不足時可用場上超額核心付費用＋最低 Lv
{
  const g = newGame(38);
  gotoStep(g, 'main');
  const all = [...load('cards.json').cards];
  const cheap = all.find((c) => c.type === 'spirit' && c.cost === 3
    && c.bpLevels?.[0]?.cores === 1 && !c.contractCard);
  const donor = all.find((c) => c.type === 'spirit'
    && c.bpLevels?.[0]?.cores === 1);
  const donorInst = putOnField(g, 0, donor.id, 5); // 超額 4
  g.players[0].reserve = 0;
  g.players[0].soulCoreLocation = 'trash';
  g.players[0].hand = [cheap.id];
  assert.equal(g.canAffordPlay(0, db.getCard(cheap.id)), true, '場上核心可付');
  // 指定來源不合法：超過超額
  assert.throws(() => g.playCard(0, 0, { paySources: [{ uid: donorInst.uid, count: 99 }] }),
    /付費來源/);
  const total37 = g.playCost(0, db.getCard(cheap.id)).total;
  const inst = g.playCard(0, 0, { paySources: [{ uid: donorInst.uid, count: total37 }] });
  assert.ok(inst, '召喚成功');
  assert.equal(inst.cores.length, 1, '最低 Lv 核心已放置');
  assert.equal(donorInst.cores.length, 5 - total37, '來源扣除指定顆數');
  assert.equal(g.players[0].coreTrash, total37 - 1, '費用進棄核區');
  ok('場上核心支付費用＋最低 Lv（指定來源）');
}
{
  // 未指定來源時自動：儲備優先、不足用場上
  const g = newGame(39);
  gotoStep(g, 'main');
  const all = [...load('cards.json').cards];
  const cheap = all.find((c) => c.type === 'spirit' && c.cost === 2
    && c.bpLevels?.[0]?.cores === 1 && !c.contractCard);
  const donorInst = putOnField(g, 0, cheap.id, 4);
  g.players[0].reserve = 1;
  g.players[0].hand = [cheap.id];
  const inst = g.playCard(0, 0);
  assert.ok(inst && inst.cores.length === 1);
  assert.equal(g.players[0].reserve, 0);
  assert.ok(donorInst.cores.length >= 1, '來源不消滅');
  ok('場上核心自動補足付費');
}

// 3. 輕減以符號數計：雙符號卡一張抵 2
{
  const g = newGame(40);
  const sym = load('symbols.json');
  const all = [...load('cards.json').cards, ...load('cards-supplement.json').cards];
  const doubleSym = all.find((c) => c.type === 'spirit' && sym[c.id] === 2
    && (c.colors || []).length === 1);
  assert.ok(doubleSym, '雙符號卡存在');
  const color = doubleSym.colors[0];
  putOnField(g, 0, doubleSym.id, 1);
  assert.equal(g._fieldSymbolCount(0, color), 2, '一張雙符號卡計 2 符號');
  const needy = all.find((c) => c.costAlleviationColor === color
    && (c.costAlleviationCount || 0) >= 2 && !/《継召》/.test(c.text || ''));
  if (needy) {
    assert.ok(g._costAlleviationAmount(0, db.getCard(needy.id)) >= 2,
      '輕減以符號數計');
  }
  ok('費用輕減以顏色符號數計');
}

// 4a. 真界放：魂核心單獨即 Lv2 + Lv2 BP + 狀態判定
{
  const g = newGame(41);
  const shin = db.getCard('26RBS02-005');
  assert.ok(g.hasShinKaihou(shin));
  const inst = putOnField(g, 0, shin.id, 1, { soulCore: true });
  assert.equal(g.levelOf(inst), 2, '魂核心單獨 Lv2');
  assert.equal(g.effectiveBp(inst), 5000, 'Lv2 BP');
  assert.equal(g.isShinKaihouState(inst), true);
  inst.soulCore = false;
  assert.equal(g.levelOf(inst), 1, '無魂核心 1 顆回 Lv1');
  inst.cores = [1, 1, 1];
  assert.equal(g.levelOf(inst), 2, '一般核心達門檻 Lv2');
  assert.equal(g.isShinKaihouState(inst), true, '一般核心 Lv2 亦真界放狀態');
  const playUI = read('client/js/playUI.js');
  assert.ok(playUI.includes('fc-shin-kaihou'), '真界放徽章 UI');
  ok('《真界放》魂核心即 Lv2');
}

// 4b. 継召：棄牌區 EX 符號卡除外填補輕減
{
  const g = newGame(42);
  gotoStep(g, 'main');
  const keisho = db.getCard('26RBS02-003'); // 紅 cost3 継召
  assert.ok(g._hasKeisho(keisho));
  // 棄牌區放紅色 EX 卡（26RBS02 系列 blockIcon <A>）
  g.players[0].cardTrash = ['26RBS02-005', '26RBS02-007'];
  g.players[0].field = [];
  const allev = g._costAlleviationAmount(0, keisho);
  assert.ok(allev >= 1, `継召輕減 ${allev}`);
  g.players[0].reserve = 10;
  g.players[0].hand = [keisho.id];
  const trashBefore = g.players[0].cardTrash.length;
  const inst = g.playCard(0, 0);
  assert.ok(inst, '継召召喚成功');
  assert.ok(g.players[0].cardTrash.length < trashBefore
    || (g.players[0].exileZone || []).length > 0, 'EX 卡已除外');
  assert.ok((g.players[0].exileZone || []).length >= 1);
  ok('《継召》除外棄牌區 EX 符號輕減');
}

// 5. 步驟觸發順序：誘發先於回合處理；結束先失效再觸發
{
  const src = read('shared/engine/game.js');
  const entry = src.slice(src.indexOf('_runStepEntry() {'));
  const triggerPos = entry.indexOf('stepTriggers');
  const corePos = entry.indexOf("step === 'core'");
  assert.ok(triggerPos > 0 && corePos > triggerPos, '誘發效果先於 Core 處理');
  assert.ok(entry.indexOf("step === 'end') this._expireTurnEffects()") < triggerPos,
    '結束步驟先失效再觸發');
  // 行為：結束步驟進入時本回合 BP 修正已失效
  const g = newGame(43);
  const all = [...load('cards.json').cards];
  const plain = all.find((c) => c.type === 'spirit' && c.bpLevels?.[0]?.cores === 1);
  const inst = putOnField(g, 0, plain.id, 1);
  inst.bpModifiers = [{ amount: 3000, expiresTurn: g.turnCounter }];
  const bpBefore = g.effectiveBp(inst);
  gotoStep(g, 'end');
  assert.ok(g.effectiveBp(inst) < bpBefore, '結束步驟暫時 BP 修正失效');
  ok('步驟觸發順序（誘發先行/結束先失效）');
}

// UI 付費來源選擇接線
{
  const playUI = read('client/js/playUI.js');
  assert.ok(playUI.includes('promptPaySources'), '付費來源選擇 UI');
  assert.ok(playUI.includes("net.action('play', { handIndex, paySources })"), '線上傳 paySources');
  const server = read('server/src/index.js');
  assert.ok(server.includes('paySources'), '伺服器傳 paySources 給引擎驗證');
  ok('付費來源 UI/線上接線');
}

console.log(`test-improvements37-rules: ${n} groups passed`);
