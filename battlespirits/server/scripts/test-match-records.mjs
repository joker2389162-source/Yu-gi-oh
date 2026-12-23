// 本機對戰紀錄與勝負統計測試：紀錄建立／去重／上限／清除／統計計算，
// 以及戰績分頁的靜態接線（分頁、清除二次確認、手機版 CSS）。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

import {
  buildMatchRecord, addMatchRecord, loadMatchRecords, clearMatchRecords,
  computeMatchStats, formatWinRate, MATCH_RECORDS_KEY, MAX_MATCH_RECORDS,
} from '../../client/js/matchRecords.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const clientDir = join(__dirname, '../../client');
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

function fakeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    _map: map,
  };
}

// 1. 紀錄建立：勝負視角、模式、牌組、回合、難度、日期
{
  const win = buildMatchRecord({
    id: 'a', mode: 'pve', winnerIndex: 0, myIndex: 0,
    deckNames: ['我的紅', '電腦藍'], turns: 9, aiDifficulty: 'hard',
    finishedAt: '2026-12-22T10:00:00.000Z',
  });
  assert.equal(win.result, 'win');
  assert.equal(win.myDeckName, '我的紅');
  assert.equal(win.opponentDeckName, '電腦藍');
  assert.equal(win.turns, 9);
  assert.equal(win.aiDifficulty, 'hard');
  assert.equal(win.finishedAt, '2026-12-22T10:00:00.000Z');

  const loss = buildMatchRecord({ mode: 'online', winnerIndex: 0, myIndex: 1, deckNames: [null, '我的綠'], turns: 12 });
  assert.equal(loss.result, 'loss');
  assert.equal(loss.myDeckName, '我的綠');
  assert.equal(loss.opponentDeckName, null); // 線上對手牌組名未知
  assert.equal(loss.aiDifficulty, null);

  const hotseat = buildMatchRecord({ mode: 'hotseat', winnerIndex: 1, deckNames: ['甲', '乙'], aiDifficulty: 'easy' });
  assert.equal(hotseat.result, null); // 本機雙人記勝者玩家編號，不分你我
  assert.equal(hotseat.winnerIndex, 1);
  assert.equal(hotseat.myIndex, null);
  assert.equal(hotseat.aiDifficulty, null);

  const tutorial = buildMatchRecord({ mode: 'tutorial', winnerIndex: 0, deckNames: ['赤', '藍'], aiDifficulty: 'easy' });
  assert.equal(tutorial.result, 'win');
  assert.equal(tutorial.aiDifficulty, 'easy');
  ok('紀錄建立（勝負視角／雙人勝者編號／教學難度／線上未知牌組）');
}

// 2. 未結束／不合法不記錄
{
  assert.equal(buildMatchRecord({ mode: 'pve', winnerIndex: null }), null);
  assert.equal(buildMatchRecord({ mode: 'pve' }), null);
  assert.equal(buildMatchRecord({ mode: 'bogus', winnerIndex: 0 }), null);
  const storage = fakeStorage();
  assert.equal(addMatchRecord({ mode: 'pve', winnerIndex: null }, storage).added, false);
  assert.equal(loadMatchRecords(storage).length, 0);
  ok('未結束／不合法模式不記錄');
}

// 3. 新增、id 去重（線上重連重複收到結束只記一次）、最新在前
{
  const storage = fakeStorage();
  const rec = { id: 'online_1', mode: 'online', winnerIndex: 0, myIndex: 0, deckNames: ['我的紅', null], turns: 7 };
  assert.equal(addMatchRecord(rec, storage).added, true);
  assert.equal(addMatchRecord(rec, storage).added, false, '同一 id 不得重複記錄');
  assert.equal(addMatchRecord({ ...rec, endReason: 'opponent-left' }, storage).added, false);
  addMatchRecord({ id: 'pve_1', mode: 'pve', winnerIndex: 1, deckNames: ['我的紅', '電腦藍'], aiDifficulty: 'normal' }, storage);
  const records = loadMatchRecords(storage);
  assert.equal(records.length, 2);
  assert.equal(records[0].id, 'pve_1', '最新在前');
  assert.ok(storage._map.has(MATCH_RECORDS_KEY));
  ok('新增與 id 去重（重連／對手離開不重複）');
}

// 4. 上限 200 場：超出刪最舊
{
  const storage = fakeStorage();
  for (let i = 0; i < MAX_MATCH_RECORDS + 5; i++) {
    addMatchRecord({ id: `m${i}`, mode: 'pve', winnerIndex: 0, deckNames: ['A', 'B'] }, storage);
  }
  const records = loadMatchRecords(storage);
  assert.equal(records.length, MAX_MATCH_RECORDS);
  assert.equal(records[0].id, `m${MAX_MATCH_RECORDS + 4}`, '最新保留');
  assert.ok(!records.some((r) => r.id === 'm0'), '最舊被刪');
  assert.ok(!records.some((r) => r.id === 'm4'));
  assert.ok(records.some((r) => r.id === 'm5'));
  ok(`上限 ${MAX_MATCH_RECORDS} 場，超出刪最舊`);
}

// 5. 壞資料容錯與清除
{
  const storage = fakeStorage();
  storage.setItem(MATCH_RECORDS_KEY, '{不是JSON');
  assert.deepEqual(loadMatchRecords(storage), []);
  storage.setItem(MATCH_RECORDS_KEY, JSON.stringify([{ mode: 'pve' }, null, { id: 'x', mode: 'pve', winnerIndex: 0, deckNames: ['A', 'B'] }]));
  assert.equal(loadMatchRecords(storage).length, 1, '不合法筆數丟棄、合法保留');
  assert.equal(clearMatchRecords(storage), true);
  assert.deepEqual(loadMatchRecords(storage), []);

  const throwing = {
    getItem: () => { throw new Error('blocked'); },
    setItem: () => { throw new Error('quota'); },
    removeItem: () => { throw new Error('blocked'); },
  };
  assert.deepEqual(loadMatchRecords(throwing), []);
  assert.equal(addMatchRecord({ mode: 'pve', winnerIndex: 0 }, throwing).added, true, '寫入失敗不拋錯');
  assert.equal(clearMatchRecords(throwing), false);
  ok('壞資料／storage 異常容錯與清除');
}

// 6. 統計計算：總場次、勝率（雙人不進分母）、模式、難度、牌組
{
  const records = [
    buildMatchRecord({ id: '1', mode: 'pve', winnerIndex: 0, deckNames: ['紅', '電腦藍'], aiDifficulty: 'hard', turns: 8 }),
    buildMatchRecord({ id: '2', mode: 'pve', winnerIndex: 1, deckNames: ['紅', '電腦藍'], aiDifficulty: 'easy', turns: 6 }),
    buildMatchRecord({ id: '3', mode: 'tutorial', winnerIndex: 0, deckNames: ['教學赤', '教學藍'], aiDifficulty: 'easy', turns: 5 }),
    buildMatchRecord({ id: '4', mode: 'online', winnerIndex: 1, myIndex: 0, deckNames: ['紅', null], turns: 11, endReason: 'game-end' }),
    buildMatchRecord({ id: '5', mode: 'hotseat', winnerIndex: 1, deckNames: ['甲', '乙'], turns: 10 }),
  ];
  const s = computeMatchStats(records);
  assert.equal(s.total, 5);
  assert.equal(s.wins, 2);
  assert.equal(s.losses, 2);
  assert.equal(s.winRate, 0.5, '本機雙人不進勝率分母');
  assert.deepEqual(s.hotseatPlayerWins, [0, 1]);
  assert.deepEqual(
    [s.byMode.pve.games, s.byMode.pve.wins, s.byMode.pve.losses, s.byMode.pve.winRate],
    [2, 1, 1, 0.5],
  );
  assert.equal(s.byMode.online.losses, 1);
  assert.equal(s.byMode.tutorial.wins, 1);
  assert.equal(s.byMode.hotseat.games, 1);
  assert.equal(s.byMode.hotseat.winRate, null);
  assert.deepEqual([s.byDifficulty.easy.games, s.byDifficulty.easy.wins, s.byDifficulty.easy.losses], [2, 1, 1]);
  assert.deepEqual([s.byDifficulty.hard.games, s.byDifficulty.hard.wins], [1, 1]);
  assert.equal(s.byDifficulty.normal.games, 0);

  const deck = Object.fromEntries(s.byDeck.map((d) => [d.name, d]));
  assert.deepEqual([deck['紅'].games, deck['紅'].wins, deck['紅'].losses], [3, 1, 2], '自己牌組跨模式累計');
  assert.deepEqual([deck['教學赤'].games, deck['教學赤'].wins], [1, 1]);
  assert.deepEqual([deck['甲'].games, deck['甲'].losses], [1, 1], '雙人敗者牌組記敗');
  assert.deepEqual([deck['乙'].games, deck['乙'].wins], [1, 1], '雙人勝者牌組記勝');
  assert.ok(!deck['電腦藍'], 'AI 牌組不進牌組戰績');
  assert.equal(s.byDeck[0].name, '紅', '使用次數多者排前');
  assert.equal(s.recent.length, 5);

  const empty = computeMatchStats([]);
  assert.equal(empty.total, 0);
  assert.equal(empty.winRate, null);
  assert.equal(formatWinRate(null), '—');
  assert.equal(formatWinRate(0.5), '50%');
  assert.equal(formatWinRate(1), '100%');
  ok('統計計算（總場次／勝率／模式／難度／牌組）');
}

// 7. 戰績分頁靜態接線：分頁存在、切換重讀、清除二次確認、空狀態、隱私註明、手機 CSS
{
  const indexHtml = readFileSync(join(clientDir, 'index.html'), 'utf-8');
  assert.ok(indexHtml.includes('data-tab="stats"') && indexHtml.includes('id="tab-stats"'), '戰績分頁存在');
  const appJs = readFileSync(join(clientDir, 'js/app.js'), 'utf-8');
  assert.ok(appJs.includes('initStatsTab') && appJs.includes("tab === 'stats'") && appJs.includes('statsUIRef.render()'), '切到戰績重讀（批次16 懶載入）');
  const statsUi = readFileSync(join(clientDir, 'js/statsUI.js'), 'utf-8');
  assert.ok((statsUi.match(/confirm\(/g) || []).length >= 2, '清除二次確認');
  assert.ok(statsUi.includes('還沒有對戰紀錄'), '空狀態文案');
  // 批次7：戰績可主動用同步碼雲端備份，隱私文案改為預設本機/備份才上傳/重播不上傳
  assert.ok(statsUi.includes('預設只存在這台裝置') && statsUi.includes('重播不上傳'), '隱私註明');
  const playUi = readFileSync(join(clientDir, 'js/playUI.js'), 'utf-8');
  assert.ok(playUi.includes('recordLocalIfEnded') && playUi.includes("recordMode: 'tutorial'"), '本機/教學結束記錄');
  assert.ok(playUi.includes('recordId: net.recordId') && playUi.includes("'opponent-left'"), '線上 session 防重與對手離開記勝');
  const css = readFileSync(join(clientDir, 'css/style.css'), 'utf-8');
  const mobileStats = css.slice(css.lastIndexOf('@media (max-width: 760px)'));
  assert.ok(mobileStats.includes('.stats-table') && mobileStats.includes('.stats-clear-btn'), '手機版戰績樣式');
  assert.ok(css.includes('.stats-table-wrap { overflow-x: auto'), '表格可橫滑不溢出');
  ok('戰績分頁接線（分頁／二次確認／空狀態／隱私／手機 CSS）');
}

console.log(`test-match-records: ${passed} passed`);
