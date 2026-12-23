// 改進批次24 子任務B 測試：
// 1. 牌組匯入健檢自動修正 deckFix：同名超上限/不足40補牌/超40移除/
//    未知卡/賽制不合法替換/契約卡（多種、指定缺失、指定錯誤）/
//    未知賽制/張數異常/補牌只用卡池存在的卡/apply 不改原物件/冪等，
//    並以真實卡池 db + validateDeck 驗證修正後合法。
// 2. 每日謎題 dailyPuzzle：16 題逐題自洽（恰好一解、錯誤選項不斬殺、
//    開局不直接斬殺）、日期種子確定性（同日同題同選項順序、連續日輪替）、
//    判定純函式（費用/手牌/回復合法性、組合行動）、進度/連勝 storage。
// 3. 音效/BGM sound：新音效事件與配方、BGM 4 曲目（進行/BPM/音色相異）、
//    場景對照與 setBgmScene/setBgmTrack、設定 normalize 相容舊形狀。
// 4. deckUI 匯入健檢接線靜態稽核（代碼/檔案/QR 匯入後檢查、一鍵套用、
//    套用後重新驗證）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  suggestDeckFixes, applyDeckFixes, requiredDeckFixes, DECK_FIX_TARGET_TOTAL,
} from '../../client/js/deckFix.js';
import {
  DAILY_PUZZLES, puzzleForDate, puzzleIndexForDate, puzzleSeedForDate,
  checkPuzzleSolution, validatePuzzle, getPuzzleById,
  loadPuzzleProgress, recordPuzzleAttempt, computePuzzleStreak, puzzleStats,
  DAILY_PUZZLE_KEY,
} from '../../client/js/dailyPuzzle.js';
import {
  SOUND_EVENTS, SOUND_RECIPES, selectSoundBatch, playSound,
  BGM_TRACKS, BGM_TRACK_IDS, BGM_SCENES, BGM_BPM, BGM_PROGRESSION,
  normalizeBgmSettings, normalizeBgmSceneSettings, resolveBgmTrackForScene,
  setBgmScene, setBgmTrack, getBgmScene, getBgmTrack, getBgmSceneSettings,
  setBgmSettings, getBgmSettings, isBgmPlaying, getPlayingBgmTrack,
} from '../../client/js/sound.js';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { validateDeck } from '../../shared/engine/format.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const read = (rel) => readFileSync(join(root, rel), 'utf-8');
const readJson = (rel) => JSON.parse(read(rel));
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

// ---------- 假卡池（deckFix 純函式測試） ----------
function fakePool() {
  const cards = [];
  const colors = ['red', 'blue', 'green'];
  for (const color of colors) {
    for (let i = 0; i < 16; i++) {
      cards.push({
        id: `${color.toUpperCase()}-${String(i + 1).padStart(2, '0')}`,
        name: `${color}精靈${i + 1}`, type: i % 5 === 4 ? 'magic' : 'spirit',
        colors: [color], cost: (i % 7) + 1, bp: 2000 + i * 500,
        family: [`${color}族`],
      });
    }
  }
  cards.push(
    { id: 'CONTRACT-R', name: '紅契約者', type: 'spirit', colors: ['red'], cost: 3, bp: 3000, family: ['red族'], contractCard: true },
    { id: 'CONTRACT-B', name: '藍契約者', type: 'spirit', colors: ['blue'], cost: 3, bp: 3000, family: ['blue族'], contractCard: true },
    { id: 'BANNED-1', name: '禁止卡', type: 'spirit', colors: ['red'], cost: 2, bp: 9000, family: ['red族'], legalFormats: ['eternal', 'unlimited'] },
    { id: 'LIMITED-1', name: '限制卡', type: 'spirit', colors: ['red'], cost: 2, bp: 5000, family: ['red族'], maxCopies: 1 },
    { id: 'TOKEN-1', name: '衍生物', type: 'spirit', colors: ['red'], cost: 1, bp: 1000, family: [], token: true },
    { id: 'SWARM-1', name: '群體卡', type: 'spirit', colors: ['green'], cost: 2, bp: 2000, family: ['green族'], text: 'このカードはデッキに何枚でも入れることができる。' },
  );
  return new Map(cards.map((c) => [c.id, c]));
}
const pool = fakePool();
const redDeck = (n, qty = 3) => Array.from({ length: n }, (_, i) => ({
  id: `RED-${String(i + 1).padStart(2, '0')}`, qty,
}));
const totalOf = (deck) => deck.main.reduce((s, e) => s + e.qty, 0);
const qtyOf = (deck, id) => deck.main.find((e) => e.id === id)?.qty || 0;

// 1a. 同名超上限（含限制1）→ 減至上限，補回 40
{
  const deck = {
    name: 't', format: 'standard', contractCardId: null,
    main: [...redDeck(12), { id: 'RED-13', qty: 5 }, { id: 'LIMITED-1', qty: 3 }],
  }; // 36+5+3=44，修正後 trim 至 3/1 再移除超量至 40
  const fixes = suggestDeckFixes(deck, pool, 'standard');
  const trims = fixes.filter((f) => f.type === 'trim-copies');
  assert.equal(trims.length, 2);
  assert.equal(trims.find((f) => f.cardId === 'RED-13').toQty, 3);
  assert.equal(trims.find((f) => f.cardId === 'LIMITED-1').toQty, 1, 'limited1 上限 1');
  const fixed = applyDeckFixes(deck, requiredDeckFixes(fixes), pool);
  assert.equal(qtyOf(fixed, 'RED-13'), 3);
  assert.equal(qtyOf(fixed, 'LIMITED-1'), 1);
  assert.equal(totalOf(fixed), DECK_FIX_TARGET_TOTAL);
  assert.equal(deck.main.find((e) => e.id === 'RED-13').qty, 5, '原 deck 不被修改');
  ok('deckFix 同名超上限/限制1 減至上限並調整至 40 張');
}

// 1b. 張數不足 → 依主色/曲線補牌，只用卡池存在的卡、不補 token/契約卡
{
  const deck = { name: 't', format: 'standard', contractCardId: null, main: redDeck(8) }; // 24 張
  const fixes = suggestDeckFixes(deck, pool, 'standard');
  const adds = fixes.filter((f) => f.type === 'add-cards');
  assert.ok(adds.length > 0);
  for (const f of adds) {
    assert.ok(pool.has(f.addId), `補牌 ${f.addId} 必須存在於卡池`);
    assert.ok(!pool.get(f.addId).token && !pool.get(f.addId).contractCard, '不補 token/契約卡');
    assert.ok(pool.get(f.addId).colors.includes('red'), '補牌優先主色紅');
  }
  const fixed = applyDeckFixes(deck, requiredDeckFixes(fixes), pool);
  assert.equal(totalOf(fixed), 40);
  for (const e of fixed.main) assert.ok(e.qty <= 3, '補牌不超同名上限');
  assert.equal(requiredDeckFixes(suggestDeckFixes(fixed, pool, 'standard')).length, 0, '修正後冪等');
  ok('deckFix 不足 40 依主色補牌（只用卡池卡、不超上限、冪等）');
}

// 1c. 張數超 40 → 移除低優先（高費/雜色先走）
{
  const main = [...redDeck(13), { id: 'BLUE-07', qty: 3 }]; // 42 張，BLUE-07 為 7 費雜色
  const deck = { name: 't', format: 'standard', contractCardId: null, main };
  const fixes = suggestDeckFixes(deck, pool, 'standard');
  const excess = fixes.filter((f) => f.type === 'trim-excess');
  assert.equal(excess.reduce((s, f) => s + f.qty, 0), 2);
  assert.ok(excess.every((f) => f.cardId === 'BLUE-07'), '高費雜色優先移除');
  const fixed = applyDeckFixes(deck, requiredDeckFixes(fixes), pool);
  assert.equal(totalOf(fixed), 40);
  ok('deckFix 超 40 移除低優先（高費雜色）');
}

// 1d. 未知卡 id / 張數異常 → 移除後補牌
{
  const deck = {
    name: 't', format: 'standard', contractCardId: null,
    main: [...redDeck(13), { id: 'NOPE-999', qty: 2 }, { id: 'RED-14', qty: 0 }],
  };
  const fixes = suggestDeckFixes(deck, pool, 'standard');
  assert.ok(fixes.some((f) => f.type === 'remove-unknown' && f.cardId === 'NOPE-999'));
  assert.ok(fixes.some((f) => f.type === 'remove-invalid-qty'));
  const fixed = applyDeckFixes(deck, requiredDeckFixes(fixes), pool);
  assert.equal(qtyOf(fixed, 'NOPE-999'), 0);
  assert.equal(totalOf(fixed), 40);
  ok('deckFix 未知卡/張數異常移除並補至 40');
}

// 1e. 賽制不合法 → 替換同色合法卡；unlimited 不判不合法
{
  const deck = {
    name: 't', format: 'standard', contractCardId: null,
    main: [...redDeck(12), { id: 'BANNED-1', qty: 3 }, { id: 'RED-13', qty: 1 }],
  }; // 40 張
  const fixes = suggestDeckFixes(deck, pool, 'standard');
  const rep = fixes.find((f) => f.type === 'replace-illegal');
  assert.ok(rep && rep.cardId === 'BANNED-1' && rep.addId, '不合法卡給替換建議');
  assert.ok(pool.has(rep.addId) && pool.get(rep.addId).colors.includes('red'), '替換為同色卡池卡');
  const fixed = applyDeckFixes(deck, requiredDeckFixes(fixes), pool);
  assert.equal(qtyOf(fixed, 'BANNED-1'), 0);
  assert.equal(totalOf(fixed), 40);
  const unlimitedFixes = suggestDeckFixes({ ...deck, format: 'unlimited' }, pool, 'unlimited');
  assert.ok(!unlimitedFixes.some((f) => f.type === 'replace-illegal'), 'unlimited 不做禁限檢查');
  ok('deckFix 賽制不合法替換建議（unlimited 豁免）');
}

// 1f. 契約卡：多種只留一種 / 指定不在主卡組補入 / 指定錯誤取消 /
//     有契約卡未指定只給 optional 建議
{
  const multi = {
    name: 't', format: 'standard', contractCardId: 'CONTRACT-B',
    main: [...redDeck(12), { id: 'CONTRACT-R', qty: 2 }, { id: 'CONTRACT-B', qty: 2 }],
  }; // 40 張
  const fixes = suggestDeckFixes(multi, pool, 'standard');
  const extra = fixes.find((f) => f.type === 'remove-extra-contract');
  assert.equal(extra.cardId, 'CONTRACT-R', '保留指定的契約卡、移除另一種');
  const fixed = applyDeckFixes(multi, requiredDeckFixes(fixes), pool);
  assert.equal(qtyOf(fixed, 'CONTRACT-R'), 0);
  assert.ok(qtyOf(fixed, 'CONTRACT-B') >= 1);
  assert.equal(fixed.contractCardId, 'CONTRACT-B');
  assert.equal(totalOf(fixed), 40);

  const missing = {
    name: 't', format: 'standard', contractCardId: 'CONTRACT-R',
    main: [...redDeck(13), { id: 'RED-14', qty: 1 }],
  }; // 40 張但契約卡不在主卡組
  const mf = suggestDeckFixes(missing, pool, 'standard');
  assert.ok(mf.some((f) => f.type === 'add-contract' && f.addId === 'CONTRACT-R'));
  const mFixed = applyDeckFixes(missing, requiredDeckFixes(mf), pool);
  assert.equal(qtyOf(mFixed, 'CONTRACT-R'), 1, '補入指定契約卡 1 張');
  assert.equal(totalOf(mFixed), 40, '契約卡算在 40 張裡（超量另行移除）');
  assert.equal(mFixed.contractCardId, 'CONTRACT-R');

  const wrong = { ...missing, contractCardId: 'RED-01' }; // 不是契約卡
  const wf = suggestDeckFixes(wrong, pool, 'standard');
  assert.ok(wf.some((f) => f.type === 'clear-contract'));
  assert.equal(applyDeckFixes(wrong, requiredDeckFixes(wf), pool).contractCardId, null);

  const unknownContract = { ...missing, contractCardId: 'NOPE-1' };
  assert.ok(suggestDeckFixes(unknownContract, pool, 'standard')
    .some((f) => f.type === 'clear-contract'), '未知契約卡取消指定');

  const undesignated = {
    name: 't', format: 'standard', contractCardId: null,
    main: [...redDeck(12), { id: 'CONTRACT-R', qty: 3 }, { id: 'RED-13', qty: 1 }],
  };
  const uf = suggestDeckFixes(undesignated, pool, 'standard');
  assert.equal(requiredDeckFixes(uf).length, 0, '未指定契約卡不是錯誤');
  assert.ok(uf.some((f) => f.type === 'designate-contract' && f.optional), '只給 optional 建議');
  ok('deckFix 契約卡（多種/指定缺失/指定錯誤/未指定 optional）');
}

// 1g. 未知賽制、deckLimitExempt、卡池不足、apply 防呆
{
  const deck = { name: 't', format: 'weird-format', contractCardId: null, main: redDeck(13).concat({ id: 'RED-14', qty: 1 }) };
  const fixes = suggestDeckFixes(deck, pool);
  assert.ok(fixes.some((f) => f.type === 'set-format' && f.format === 'standard'));
  assert.equal(applyDeckFixes(deck, requiredDeckFixes(fixes), pool).format, 'standard');

  const swarm = {
    name: 't', format: 'standard', contractCardId: null,
    main: [{ id: 'SWARM-1', qty: 10 }, ...Array.from({ length: 10 }, (_, i) => ({ id: `GREEN-${String(i + 1).padStart(2, '0')}`, qty: 3 }))],
  }; // 40 張，群體卡 10 張不受上限
  assert.ok(!suggestDeckFixes(swarm, pool, 'standard').some((f) => f.type === 'trim-copies'),
    '「何枚でも」卡不受同名上限');

  const tinyPool = new Map([['RED-01', pool.get('RED-01')]]);
  const tinyFixes = suggestDeckFixes(
    { name: 't', format: 'standard', contractCardId: null, main: [] }, tinyPool, 'standard');
  assert.ok(tinyFixes.some((f) => f.type === 'fill-unavailable'), '卡池不足明說補不滿');
  const tinyFixed = applyDeckFixes(
    { name: 't', format: 'standard', contractCardId: null, main: [] },
    requiredDeckFixes(tinyFixes), tinyPool);
  assert.equal(totalOf(tinyFixed), 3, '只補到上限 3 張、不捏造卡號');

  // apply 防呆：addId 不在卡池略過、原物件不動、空 fixes 原樣複製
  const orig = { name: 't', format: 'standard', contractCardId: null, main: redDeck(2) };
  const applied = applyDeckFixes(orig, [
    { type: 'add-cards', addId: 'GHOST-1', qty: 5 },
    { type: 'add-cards', addId: 'RED-03', qty: 99 },
  ], pool);
  assert.equal(qtyOf(applied, 'GHOST-1'), 0);
  assert.equal(qtyOf(applied, 'RED-03'), 3, '補入被同名上限夾住');
  assert.equal(orig.main.length, 2);
  assert.notEqual(applyDeckFixes(orig, [], pool), orig);
  assert.deepEqual(applyDeckFixes(orig, [], pool).main, orig.main);
  // cardById 形狀：陣列/純物件也可用
  assert.ok(suggestDeckFixes(orig, [...pool.values()], 'standard').length > 0);
  assert.ok(suggestDeckFixes(orig, Object.fromEntries(pool), 'standard').length > 0);
  ok('deckFix 未知賽制/上限豁免/卡池不足/apply 防呆與 cardById 形狀');
}

// 1h. 真實卡池：db 形狀 cardById，修正後 validateDeck 合法
{
  const db = createCardDatabase({
    cardsData: readJson('shared/data/cards.json'),
    setsData: readJson('shared/data/sets.json'),
    banlistData: readJson('shared/data/banlist.json'),
    symbolsData: readJson('shared/data/symbols.json'),
    complete: true,
  });
  const legalReds = db.allCards().filter((c) =>
    db.isCardLegal(c.id, 'standard') && c.colors?.includes('red')
    && c.type === 'spirit' && !c.contractCard);
  assert.ok(legalReds.length >= 14);
  const illegal = db.allCards().find((c) => !db.isCardLegal(c.id, 'standard') && c.type === 'spirit');
  const broken = {
    name: '匯入的壞牌組', format: 'standard', contractCardId: null,
    main: [
      ...legalReds.slice(0, 10).map((c) => ({ id: c.id, qty: 3 })),
      { id: legalReds[0].id, qty: 2 }, // 同名共 5 張
      { id: illegal.id, qty: 2 }, // 標準賽不合法
      { id: 'NOPE-999', qty: 2 }, // 未知卡
    ],
  };
  assert.equal(validateDeck(broken, db).valid, false);
  const fixes = suggestDeckFixes(broken, db, 'standard');
  for (const type of ['remove-unknown', 'replace-illegal', 'trim-copies']) {
    assert.ok(fixes.some((f) => f.type === type), `應有 ${type} 建議`);
  }
  const fixed = applyDeckFixes(broken, requiredDeckFixes(fixes), db);
  const result = validateDeck(fixed, db);
  assert.equal(result.valid, true, `修正後應合法：${result.errors.join('；')}`);
  assert.equal(totalOf(fixed), 40);
  assert.equal(requiredDeckFixes(suggestDeckFixes(fixed, db, 'standard')).length, 0, '真實卡池冪等');
  ok('deckFix 真實卡池 db 修正後 validateDeck 合法');
}

// ---------- 2. 每日謎題 ----------
{
  assert.ok(DAILY_PUZZLES.length >= 14, '至少 14 道殘局');
  assert.equal(new Set(DAILY_PUZZLES.map((p) => p.id)).size, DAILY_PUZZLES.length, '題目 id 不重複');
  for (const puzzle of DAILY_PUZZLES) {
    const v = validatePuzzle(puzzle);
    assert.ok(v.valid, `${puzzle.id} 應自洽：${v.errors.join('；')}`);
    assert.equal(v.lethalOptionIds.length, 1);
    assert.ok(puzzle.explanation.length > 10, `${puzzle.id} 附解法說明`);
    assert.ok(puzzle.board.myField.length && puzzle.board.hand.length, `${puzzle.id} 有盤面與手牌`);
    for (const option of puzzle.options) {
      const r = checkPuzzleSolution(puzzle, option.id);
      if (option.id === v.lethalOptionIds[0]) {
        assert.ok(r.lethal && r.damage >= puzzle.board.oppLife, `${puzzle.id} 正解真的斬殺`);
      } else {
        assert.ok(!r.lethal && r.damage < puzzle.board.oppLife,
          `${puzzle.id} 錯誤選項 ${option.id} 不應斬殺（damage=${r.damage}）`);
      }
    }
  }
  ok(`每日謎題 ${DAILY_PUZZLES.length} 題逐題自洽（恰好一解、錯選項不斬殺）`);
}

{
  // 日期種子確定性：同日同題同選項順序、連續日輪替不重複、種子穩定
  const a = puzzleForDate('2026-12-23');
  const b = puzzleForDate('2026-12-23');
  assert.equal(a.id, b.id);
  assert.deepEqual(a.options.map((o) => o.id), b.options.map((o) => o.id), '同日選項順序相同');
  assert.equal(puzzleSeedForDate('2026-12-23'), puzzleSeedForDate('2026-12-23'));
  assert.notEqual(puzzleSeedForDate('2026-12-23'), puzzleSeedForDate('2026-12-24'));
  const ids = Array.from({ length: DAILY_PUZZLES.length }, (_, i) => {
    const d = new Date(Date.UTC(2026, 11, 23 + i)).toISOString().slice(0, 10);
    return puzzleForDate(d).id;
  });
  assert.equal(new Set(ids).size, DAILY_PUZZLES.length, '連續一輪每題各出現一次');
  assert.equal(puzzleIndexForDate('2026-12-23'), puzzleIndexForDate('2026-12-23'));
  assert.equal(getPuzzleById(a.id).id, a.id);
  assert.equal(getPuzzleById('nope'), null);
  // 洗牌不動原資料
  assert.deepEqual(DAILY_PUZZLES.find((p) => p.id === a.id).options.map((o) => o.id),
    ['a', 'b', 'c', 'd']);
  ok('每日謎題日期種子確定性與輪替');
}

{
  // 判定純函式：費用/手牌/回復合法性、組合行動、未知行動
  const p1 = getPuzzleById('puzzle-01');
  assert.equal(checkPuzzleSolution(p1, 'a').correct, true);
  assert.equal(checkPuzzleSolution(p1, 'c').damage, 1);
  const p7 = getPuzzleById('puzzle-07');
  const overCost = checkPuzzleSolution(p7, 'a'); // 費用 4 > 儲備 3
  assert.equal(overCost.valid, false);
  assert.equal(overCost.lethal, false);
  assert.ok(overCost.reasons.some((r) => r.includes('費用')));
  const fakeHand = checkPuzzleSolution(p1, { id: 'x', effects: { cost: 0, usesHand: '不存在的卡', directDamage: 99 } });
  assert.equal(fakeHand.valid, false, '手牌沒有的卡不能用');
  const fakeRefresh = checkPuzzleSolution(p1, { id: 'x', effects: { refresh: ['緋紅劍士'] } });
  assert.equal(fakeRefresh.valid, false, '沒疲勞的精靈不能回復');
  assert.equal(checkPuzzleSolution(p1, 'zzz').valid, false, '未知行動');
  // 組合行動：puzzle-02 直傷 1（c）＋增援（d）費用共 3 > 儲備 2 不合法；
  // 改用自訂組合驗證效果合併（破壞攔截者＋直傷）
  const combo = checkPuzzleSolution(p1, [
    { id: 'x', effects: { cost: 2, usesHand: '碎岩魔法', destroyBlockersMaxBp: 5000 } },
    { id: 'y', effects: { cost: 1, usesHand: '占卜魔法', directDamage: 1 } },
  ]);
  assert.equal(combo.damage, 3, '組合行動效果合併計算');
  assert.equal(combo.lethal, true);
  ok('每日謎題判定（費用/手牌/回復/組合行動）');
}

{
  // 進度與連勝
  const storage = fakeStorage();
  recordPuzzleAttempt({ dateKey: '2026-12-21', puzzleId: 'puzzle-01', solved: false }, storage);
  recordPuzzleAttempt({ dateKey: '2026-12-21', puzzleId: 'puzzle-01', solved: true }, storage);
  recordPuzzleAttempt({ dateKey: '2026-12-22', puzzleId: 'puzzle-02', solved: true }, storage);
  let days = loadPuzzleProgress(storage);
  assert.equal(days['2026-12-21'].attempts, 2);
  assert.equal(days['2026-12-21'].solved, true);
  assert.ok(days['2026-12-21'].solvedAt);
  assert.equal(computePuzzleStreak(days, '2026-12-23'), 2, '今天未解連勝算到昨天');
  assert.equal(computePuzzleStreak(days, '2026-12-22'), 2);
  recordPuzzleAttempt({ dateKey: '2026-12-23', puzzleId: 'puzzle-03', solved: true }, storage);
  days = loadPuzzleProgress(storage);
  assert.equal(computePuzzleStreak(days, '2026-12-23'), 3);
  assert.deepEqual(puzzleStats(days, '2026-12-23'),
    { solvedTotal: 3, streak: 3, todaySolved: true, todayAttempts: 1 });
  assert.equal(computePuzzleStreak(days, '2026-12-25'), 0, '中斷一天連勝歸零');
  // 壞資料不爆
  const bad = fakeStorage({ [DAILY_PUZZLE_KEY]: '{"days":{"bad":{},"2026-12-23":{"solved":"yes"}}}' });
  assert.equal(loadPuzzleProgress(bad)['2026-12-23'].solved, false);
  assert.deepEqual(loadPuzzleProgress(fakeStorage({ [DAILY_PUZZLE_KEY]: 'not-json' })), {});
  assert.deepEqual(loadPuzzleProgress(null), {});
  ok('每日謎題進度/連勝 storage（壞資料降級）');
}

// ---------- 3. 音效 / BGM ----------
{
  for (const ev of ['puzzleClear', 'fixApply', 'passwordError', 'sceneChange']) {
    assert.ok(SOUND_EVENTS.includes(ev), `新音效事件 ${ev}`);
    assert.equal(typeof SOUND_RECIPES[ev], 'function', `${ev} 有合成配方`);
    assert.equal(playSound(ev), false, 'Node 未解鎖靜默降級');
  }
  assert.deepEqual(Object.keys(SOUND_RECIPES).sort(), [...SOUND_EVENTS].sort(),
    '配方表與事件清單完全對應');
  assert.ok(selectSoundBatch(['puzzleClear', 'draw', 'set'], 2).includes('puzzleClear'),
    'puzzleClear 高優先保留');
  ok('新音效事件 puzzleClear/fixApply/passwordError/sceneChange');
}

{
  assert.ok(BGM_TRACK_IDS.length >= 3, '至少 3 首 BGM 曲目');
  for (const id of ['lobby', 'battle', 'story', 'puzzle']) {
    const track = BGM_TRACKS[id];
    assert.ok(track, `曲目 ${id}`);
    assert.ok(track.bpm >= 60 && track.bpm <= 160);
    assert.equal(track.progression.length, 4, '四小節進行');
    assert.equal(track.arpPattern.length, 8);
    for (const chord of track.progression) {
      assert.ok(chord.bass > 0 && chord.tones.length === 4 && chord.tones.every((f) => f > 0));
    }
  }
  const bpms = new Set(BGM_TRACK_IDS.map((id) => BGM_TRACKS[id].bpm));
  assert.equal(bpms.size, BGM_TRACK_IDS.length, '各曲目 BPM 相異');
  const progressions = new Set(BGM_TRACK_IDS.map((id) =>
    BGM_TRACKS[id].progression.map((c) => c.name).join('>')));
  assert.equal(progressions.size, BGM_TRACK_IDS.length, '各曲目和弦進行相異');
  const waves = new Set(BGM_TRACK_IDS.map((id) => `${BGM_TRACKS[id].bassWave}/${BGM_TRACKS[id].arpWave}`));
  assert.ok(waves.size >= 3, '音色組合有區別');
  assert.equal(BGM_BPM, BGM_TRACKS.lobby.bpm, '舊匯出 BGM_BPM 相容');
  assert.equal(BGM_PROGRESSION, BGM_TRACKS.lobby.progression, '舊匯出 BGM_PROGRESSION 相容');
  ok('BGM 4 首原創曲目（進行/BPM/音色相異、舊匯出相容）');
}

{
  // 場景對照與設定 normalize（舊形狀相容）
  assert.equal(resolveBgmTrackForScene('lobby'), 'lobby');
  assert.equal(resolveBgmTrackForScene('battle'), 'battle');
  assert.equal(resolveBgmTrackForScene('story'), 'story');
  assert.equal(resolveBgmTrackForScene('puzzle'), 'puzzle');
  assert.equal(resolveBgmTrackForScene('deck'), 'lobby');
  assert.equal(resolveBgmTrackForScene('tournament'), 'battle');
  assert.equal(resolveBgmTrackForScene('nope'), null);
  for (const [scene, track] of Object.entries(BGM_SCENES)) {
    assert.ok(BGM_TRACKS[track], `場景 ${scene} 對應曲目存在`);
  }
  assert.deepEqual(normalizeBgmSettings(null), { enabled: false, volume: 0.35 },
    '舊 normalize 形狀不變');
  assert.deepEqual(normalizeBgmSettings({ bgmEnabled: true, bgmVolume: 0.5 }),
    { enabled: true, volume: 0.5 });
  assert.deepEqual(normalizeBgmSceneSettings(null), { scene: 'lobby', track: 'lobby' },
    '舊使用者無場景 key → 預設 lobby');
  assert.deepEqual(normalizeBgmSceneSettings({ scene: 'battle' }), { scene: 'battle', track: 'battle' });
  assert.deepEqual(normalizeBgmSceneSettings({ bgmTrack: 'puzzle' }), { scene: 'puzzle', track: 'puzzle' });
  assert.deepEqual(normalizeBgmSceneSettings({ scene: 'deck', track: 'story' }),
    { scene: 'deck', track: 'story' }, '場景與曲目可分別保存');
  assert.deepEqual(normalizeBgmSceneSettings({ scene: 'bogus', track: 'bogus' }),
    { scene: 'lobby', track: 'lobby' });

  // setBgmScene / setBgmTrack（Node 無 AudioContext：只記設定不播放）
  assert.deepEqual(setBgmScene('battle'), { scene: 'battle', track: 'battle' });
  assert.equal(getBgmScene(), 'battle');
  assert.equal(getBgmTrack(), 'battle');
  assert.equal(isBgmPlaying(), false, '未解鎖不啟動');
  assert.equal(getPlayingBgmTrack(), null);
  assert.equal(setBgmScene('nope'), null, '未知場景回 null');
  assert.equal(getBgmScene(), 'battle', '未知場景不動目前設定');
  assert.deepEqual(setBgmTrack('puzzle'), { scene: 'puzzle', track: 'puzzle' });
  assert.equal(setBgmTrack('nope'), null);
  // setBgmSettings 轉交 track/scene、回傳形狀不變
  const before = getBgmSettings();
  assert.deepEqual(setBgmSettings({ scene: 'story' }), before);
  assert.equal(getBgmTrack(), 'story');
  assert.deepEqual(getBgmSceneSettings(), { scene: 'story', track: 'story' });
  setBgmScene('lobby'); // 還原預設，避免影響其他測試檔的模組狀態假設
  ok('BGM 場景切換 API 與設定 normalize 相容舊形狀');
}

// ---------- 4. 接線靜態稽核 ----------
{
  const deckUI = read('client/js/deckUI.js');
  assert.ok(deckUI.includes("from './deckFix.js'"), 'deckUI import deckFix');
  assert.ok(deckUI.includes('checkImportedDeck(deck)'), '匯入後健檢');
  assert.ok((deckUI.match(/checkImportedDeck\(/g) || []).length >= 4,
    '代碼/QR/檔案匯入皆接健檢');
  assert.ok(deckUI.includes('一鍵套用修正'), '一鍵套用按鈕');
  assert.ok(deckUI.includes('applyDeckFixes(deck, required, db)'), '套用修正');
  assert.ok(deckUI.includes('重新驗證'), '套用後重新驗證顯示結果');
  assert.ok(deckUI.includes("playSound('fixApply')"), '套用播放 fixApply');
  const puzzle = read('client/js/dailyPuzzle.js');
  assert.ok(puzzle.includes('export function renderDailyPuzzle'), '匯出 renderDailyPuzzle');
  assert.ok(puzzle.includes('export const initDailyPuzzle'), '匯出 initDailyPuzzle');
  assert.ok(puzzle.includes("emitSound('puzzleClear')"), '解題播放 puzzleClear');
  const sound = read('client/js/sound.js');
  assert.ok(sound.includes('bs_bgm_scene_settings'), '場景偏好保存');
  assert.ok(sound.includes('retireBgmVoice'), '換曲淡出舊 voice');
  assert.ok(!/\.mp3|\.wav|\.ogg|new Audio\(/.test(sound), '不引用外部音檔');
  ok('deckUI 匯入健檢/dailyPuzzle/sound 接線靜態稽核');
}

console.log(`\ntest-improvements24-b: ${passed} 項通過`);
