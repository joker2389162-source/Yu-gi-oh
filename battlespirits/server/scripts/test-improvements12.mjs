// 改進批次12 測試：覆蓋率正規化、錦標賽、稀有度/收集冊、每日提醒、SW 版本（批次13 升 v15）。
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

import { parseCardEffects } from '../../shared/engine/effects.js';
import {
  createTournament, recordMatchResult, yourNextMatch, isEliminated,
  saveTournament, loadTournament, loadChampions, tournamentSummary,
} from '../../client/js/tournament.js';
import {
  normalizeRarity, rarityGroupOf, toggleOwned, loadOwnedIds,
  collectionProgress, collectionScore,
} from '../../client/js/collection.js';
import {
  loadNotifySettings, saveNotifySettings, shouldNotifyDaily,
} from '../../client/js/dailyNotify.js';
import { APP_VERSION } from '../../client/js/pwa.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const read = (rel) => readFileSync(join(root, rel), 'utf-8');
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

function fakeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

// 1. 覆蓋率正規化：漢字時/魂核心還原/コア+N/破棄まで
{
  const clauses = parseCardEffects({ id: 'T1', text: '[Lv1-Lv2] 自分のライフが減った時、ボイドからコア1個を自分のリザーブに置く。' });
  assert.ok(clauses.length && clauses[0].actions.length, '漢字時條款有動作');
  const c2 = parseCardEffects({ id: 'T2', text: '[Lv1] 契約神ニュクスにコア+1できる。' });
  assert.ok(c2[0].actions.some((a) => a.type === 'coreToOwnSpirit'), 'コア+1 解析');
  const c3 = parseCardEffects({ id: 'T3', text: '[メイン] 自分のデッキを上から3枚まで破棄する。' });
  assert.ok(c3[0].actions.some((a) => a.type === 'mill' && a.count === 3), '破棄まで 解析');
  const c4 = parseCardEffects({ id: 'T4', text: '[Lv1] このスピリットにが置かれている間、自分のスピリット1体をBP+2000する。' });
  assert.ok(c4[0].actions.length, '魂核心圖示還原後有動作');
  ok('覆蓋率正規化（漢字時/コア+N/millまで/魂核心還原）');
}

// 2. 錦標賽對戰表推進與冠軍記錄
{
  const starters = Array.from({ length: 6 }, (_, i) => ({ id: `S${i}`, name: `預組${i}` }));
  let t = createTournament({ myDeck: starters[0], starters: starters.slice(1), difficulty: 'normal' });
  assert.equal(t.entrants.length, 8);
  assert.equal(t.matches.length, 4);
  const mine = yourNextMatch(t);
  assert.ok(mine && (mine.aId === 'you' || mine.bId === 'you'));
  // 你一路贏，其他場第一位贏
  let guard = 0;
  while (!t.championId && guard++ < 20) {
    const pending = t.matches.filter((m) => !m.winnerId);
    for (const m of pending) {
      const winner = (m.aId === 'you' || m.bId === 'you') ? 'you' : m.aId;
      t = recordMatchResult(t, m.round, m.index, winner);
    }
  }
  assert.equal(t.championId, 'you');
  assert.equal(tournamentSummary(t).youWon, true);
  const storage = fakeStorage();
  saveTournament(t, storage);
  saveTournament(t, storage); // 去重
  assert.equal(loadChampions(storage).length, 1);
  assert.equal(loadTournament(storage).championId, 'you');
  // 淘汰判定
  let t2 = createTournament({ myDeck: starters[0], starters: starters.slice(1) });
  const m2 = yourNextMatch(t2);
  t2 = recordMatchResult(t2, m2.round, m2.index, m2.aId === 'you' ? m2.bId : m2.aId);
  assert.equal(isEliminated(t2), true);
  assert.equal(yourNextMatch(t2), null);
  ok('錦標賽 8 人單淘汰推進/冠軍記錄/淘汰判定');
}

// 3. 稀有度與收集冊
{
  assert.equal(normalizeRarity('Ｃ'), 'C');
  assert.equal(normalizeRarity('-'), 'unknown');
  assert.equal(rarityGroupOf('CP'), 'special');
  assert.equal(rarityGroupOf('X'), 'X');
  const storage = fakeStorage();
  assert.equal(toggleOwned('A-1', storage), true);
  assert.equal(toggleOwned('A-2', storage), true);
  assert.equal(toggleOwned('A-1', storage), false);
  assert.deepEqual([...loadOwnedIds(storage)], ['A-2']);
  const cards = [
    { id: 'A-1', set: 'BS01', rarity: 'C' }, { id: 'A-2', set: 'BS01', rarity: 'X' },
    { id: 'B-1', set: 'BS02', rarity: 'M' }, { id: 'D-1', set: 'DEMO-SET', rarity: 'C' },
  ];
  const prog = collectionProgress(cards, new Set(['A-1', 'A-2']));
  assert.equal(prog.total, 3); // 示範卡排除
  assert.equal(prog.ownedTotal, 2);
  assert.equal(prog.completeSets, 1);
  assert.ok(collectionScore(cards, new Set(['A-2'])) > collectionScore(cards, new Set(['A-1'])));
  ok('稀有度正規化/已擁有儲存/系列進度/收藏分數');
}

// 4. 每日提醒判定
{
  const storage = fakeStorage();
  saveNotifySettings({ enabled: true, time: '20:00' }, storage);
  const settings = loadNotifySettings(storage);
  const evening = new Date(2026, 11, 23, 20, 30);
  const morning = new Date(2026, 11, 23, 9, 0);
  assert.equal(shouldNotifyDaily({ settings, records: {}, now: evening }), true);
  assert.equal(shouldNotifyDaily({ settings, records: {}, now: morning }), false);
  assert.equal(shouldNotifyDaily({ settings, records: { '2026-12-23': { result: 'win' } }, now: evening }), false);
  assert.equal(shouldNotifyDaily({
    settings: { ...settings, lastNotifiedDate: '2026-12-23' }, records: {}, now: evening,
  }), false);
  assert.equal(shouldNotifyDaily({ settings: { ...settings, enabled: false }, records: {}, now: evening }), false);
  ok('每日提醒判定（時間/已完成/每日一次/開關）');
}

// 5. UI 接線與版本
{
  assert.equal(APP_VERSION, 'v103-improvements101');
  const sw = read('client/sw.js');
  assert.match(sw, /bs-shell-v103/);
  for (const mod of ['tournament.js', 'dailyNotify.js', 'collection.js']) {
    assert.ok(sw.includes(mod), `SW 預快取 ${mod}`);
  }
  const play = read('client/js/playUI.js');
  assert.match(play, /tournament-panel/);
  assert.match(play, /daily-notify-on/);
  const cards = read('client/js/cardsUI.js');
  assert.match(cards, /card-rarity-filter/);
  assert.match(cards, /collection-book/);
  ok('UI 接線/SW v15/版本號');
}

console.log(`\ntest-improvements12: ${passed} passed`);
