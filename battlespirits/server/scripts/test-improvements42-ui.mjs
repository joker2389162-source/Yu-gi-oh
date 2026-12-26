// 批次42：braveDestroy 玩家指定＋AI 主要步驟分拍＋續局擴充＋文案中文化。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import { aiRunMainStep } from '../../shared/engine/ai.js';
import { TURN_STEPS } from '../../shared/engine/rules.js';
import { APP_VERSION } from '../../client/js/pwa.js';
import { friendlyError } from '../../client/js/playUI.js';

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
assert.equal(APP_VERSION, 'v113-improvements111'); ok('版本號 v46-improvements44');
assert.match(read('client/sw.js'), /bs-shell-v113/); ok('SW v44');

function newGame(humans = [0]) {
  const [a, b] = starters.filter((s) => s.group === 'standard').slice(0, 2);
  const g = new Game([a, b], db, { seed: 42, humanPlayers: humans });
  g.start();
  g.pendingMulligan = null; g.pendingFirstPlayer = null;
  return g;
}
let uidSeq = 42000;
function put(g, idx, cardId, cores = 1, extra = {}) {
  const inst = { uid: `t42-${uidSeq++}`, cardId, cores: Array(cores).fill(1),
    exhausted: false, blockedThisTurn: false, attackedThisTurn: false,
    kourinStack: [cardId], ...extra };
  g.players[idx].field.push(inst); return inst;
}
const allCards = [...load('cards.json').cards, ...load('cards-supplement.json').cards];
const hostCard = allCards.find((c) => c.type === 'spirit' && c.bpLevels?.[0]?.cores === 1);
const braves = allCards.filter((c) => c.type === 'brave' && (c.bp || 0) > 0)
  .sort((a, b) => a.bp - b.bp);
const weakBrave = braves[0];
const strongBrave = braves[braves.length - 1];

// 1. braveDestroy 玩家指定：兩張合體卡可選，選弱的就只破弱的（舊版自動挑強的）
{
  const g = newGame([0]);
  const hostA = put(g, 1, hostCard.id, 1, { bravedWith: [{ uid: 't42-weak', cardId: weakBrave.id }] });
  const hostB = put(g, 1, hostCard.id, 1, { bravedWith: [{ uid: 't42-strong', cardId: strongBrave.id }] });
  const clause = { trigger: 'summon', body: '合体スピリットのブレイヴ1つを破壊する', optional: false };
  const paused = g._maybePauseForChoice(0, null, clause,
    { type: 'braveDestroy', side: 'opponent', count: 1 });
  assert.equal(paused, true, '人類玩家應暫停選合體卡');
  const pending = g.pendingEffectChoice;
  assert.equal(pending.candidates.length, 2, '候選兩張合體卡');
  assert.ok(pending.candidates.every((c) => c.hostCardId && c.label.includes('合體於')),
    '候選標示宿主');
  const weakKey = pending.candidates.find((c) => c.uid === 't42-weak').key;
  g.chooseEffectTarget(0, weakKey);
  assert.equal(hostA.bravedWith.length, 0, '選定的弱合體卡被破壞');
  assert.equal(hostB.bravedWith.length, 1, '未選的強合體卡保留（非自動挑最大）');
  assert.ok(g.players[1].cardTrash.includes(weakBrave.id), '破壞進棄牌區');
  assert.ok(g.players[1].field.includes(hostA), '宿主不受影響');
  ok('braveDestroy 玩家指定 UI（選弱拆弱/宿主保留）');
}

// 2. AI 主要步驟分拍：maxPlays=1 每拍只打一張、moreMain 標記
{
  const g = newGame([]);
  g.activePlayerIndex = 1;
  g.stepIndex = TURN_STEPS.indexOf('main');
  const cheap = allCards.filter((c) => c.type === 'spirit' && c.cost <= 2
    && c.bpLevels?.[0]?.cores === 1).slice(0, 3);
  g.players[1].hand = cheap.map((c) => c.id);
  g.players[1].reserve = 12;
  g.players[1].field = [];
  const beatState = {};
  const first = aiRunMainStep(g, 1, 'normal', { maxPlays: 1, beatState });
  const plays1 = first.filter((a) => a.action.startsWith('play'));
  assert.equal(plays1.length, 1, '第一拍只打一張');
  assert.equal(first.moreMain, true, '還有得打標記 moreMain');
  const fieldAfter1 = g.players[1].field.length;
  const second = aiRunMainStep(g, 1, 'normal', { maxPlays: 1, beatState });
  assert.equal(second.filter((a) => a.action.startsWith('play')).length, 1, '第二拍再打一張');
  assert.ok(g.players[1].field.length > fieldAfter1, '逐張上場');
  // 不給 maxPlays：一次打完（模擬/伺服器行為不變）
  const g2 = newGame([]);
  g2.activePlayerIndex = 1;
  g2.stepIndex = TURN_STEPS.indexOf('main');
  g2.players[1].hand = cheap.map((c) => c.id);
  g2.players[1].reserve = 12;
  g2.players[1].field = [];
  const all = aiRunMainStep(g2, 1, 'normal');
  assert.ok(all.filter((a) => a.action.startsWith('play')).length >= 2, '無限制一次打完');
  assert.ok(!all.moreMain, '無限制不標 moreMain');
  ok('AI 主要步驟分拍演出（逐張召喚/無限制不變）');
}

// 3. 續局快照：待選狀態保存＋還原後可續選（sourceInst 重新接回場上）
{
  const g = newGame([0]);
  const hostA = put(g, 1, hostCard.id, 1, { bravedWith: [{ uid: 't42-snap-weak', cardId: weakBrave.id }] });
  put(g, 1, hostCard.id, 1, { bravedWith: [{ uid: 't42-snap-strong', cardId: strongBrave.id }] });
  const source = put(g, 0, hostCard.id, 1);
  const clause = { trigger: 'summon', body: '合体スピリットのブレイヴ1つを破壊する', optional: false };
  g._enqueueClause(0, source, { ...clause, actions: [{ type: 'braveDestroy', side: 'opponent', count: 1 }] });
  g._processEffects();
  assert.ok(g.pendingEffectChoice, '待選中');
  const snap = JSON.parse(JSON.stringify(g.snapshot()));
  const restored = Game.restore(db, snap);
  assert.ok(restored.pendingEffectChoice, '還原後待選保留');
  assert.equal(restored.pendingEffectChoice.candidates.length, 2, '候選保留');
  assert.ok(restored.players[0].field.includes(restored.pendingEffectChoice.sourceInst),
    'sourceInst 重新接回場上實例');
  const weakKey = restored.pendingEffectChoice.candidates
    .find((c) => c.uid === 't42-snap-weak').key;
  restored.chooseEffectTarget(0, weakKey);
  assert.equal(restored.pendingEffectChoice, null, '續選完成');
  assert.ok(restored.players[1].cardTrash.includes(weakBrave.id), '續選結算正確');
  ok('續局快照待選狀態保存（還原續選/實例重接）');
}

// 4. 續局擴充接線（故事/每日/限時活動 meta＋待選可存）
{
  const src = read('client/js/playUI.js');
  assert.match(src, /story: lm\.story \|\| null, daily: lm\.daily \|\| null/,
    '存檔含故事/每日 meta');
  assert.match(src, /weekly: lm\.weekly \|\| null/, '存檔含限時活動 meta');
  assert.ok(!/lm\.daily \|\| lm\.story \|\| lm\.tournament/.test(src),
    '故事/每日不再被續局排除');
  assert.ok(!/只存自由狀態/.test(src), '待選狀態可存');
  assert.match(src, /pendingLabel/, '續局按鈕標示待選狀態');
  ok('續局擴充接線（故事/每日/活動/待選）');
}

// 5. 文案中文化＋錯誤訊息玩家語言化
{
  assert.equal(friendlyError(new Error('手牌索引無效')),
    '這張手牌已經不在手上了，請重新點選。');
  assert.match(friendlyError(new Error('不合法的效果目標')), /換一個/);
  assert.match(friendlyError(new Error('儲備核心不足，無法支付費用')), /核心不夠/);
  assert.equal(friendlyError(new Error('某個未知錯誤')), '某個未知錯誤', '未知錯誤保留原文');
  const play = read('client/js/playUI.js');
  assert.ok(!play.includes('Life 生命'), 'Life 英文標籤移除');
  assert.ok(!play.includes('>Log 紀錄<'), 'Log 英文標籤移除');
  assert.ok(!play.includes('alert(e.message)'), '錯誤訊息走 friendlyError');
  for (const f of ['client/js/replay.js', 'client/js/tutorial.js', 'client/js/rulesAudit.js']) {
    const s = read(f);
    assert.ok(!/設置ミラージュ|顕現召喚|ミラージュ、顕現/.test(s), `${f} 無日文殘留`);
  }
  ok('文案中文化稽核＋錯誤訊息玩家語言化');
}

console.log(`test-improvements42-ui: ${n} groups passed`);
