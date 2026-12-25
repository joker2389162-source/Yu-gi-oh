// 批次57：錦標賽/觀戰/牌組分享匯入/戰績成就體驗複查。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import { tournamentGuide, spectateGuide, deckShareGuide, statsGuide } from '../../client/js/batch57Ux.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v104-improvements102');
assert.match(read('client/sw.js'), /bs-shell-v104/);
assert.ok(read('client/sw.js').includes("'./js/batch57Ux.js'"), 'SW 預快取 batch57Ux');
ok('版本號 v104-improvements102＋SW v60');

// 1 錦標賽
{
  assert.match(tournamentGuide(), /開賽/);
  assert.match(tournamentGuide({ championCount: 3 }), /3 屆/);
  assert.match(tournamentGuide({ hasTournament: true, roundName: '四強' }), /打四強/);
  assert.match(tournamentGuide({ hasTournament: true, eliminated: true }), /模擬到冠軍/);
  assert.match(tournamentGuide({ hasTournament: true, champion: 'you' }), /奪冠/);
  assert.match(tournamentGuide({ hasTournament: true, champion: '阿明' }), /阿明/);
  const ui = read('client/js/playUI.js');
  assert.ok(ui.includes('tournament-guide') && ui.includes('tournamentGuide({'), '錦標賽引導接線');
  ok('錦標賽體驗複查');
}
// 2 觀戰
{
  assert.match(spectateGuide(), /沒有進行中/);
  assert.match(spectateGuide({ spectatableCount: 2 }), /2 場進行中/);
  assert.match(spectateGuide({ spectatableCount: 1, hasPasswordRooms: true }), /密碼/);
  assert.match(spectateGuide({ publicCount: 3 }), /3 個公開房/);
  const ui = read('client/js/playUI.js');
  for (const needle of ['spectate-guide', 'spectateGuide({ spectatableCount']) assert.ok(ui.includes(needle), `觀戰接線 ${needle}`);
  ok('觀戰體驗複查');
}
// 3 牌組分享/匯入
{
  assert.match(deckShareGuide({ deckCount: 0 }), /複製為我的卡組/);
  assert.match(deckShareGuide({ deckCount: 2, qrSupported: true, poolComplete: true }), /QR/);
  assert.match(deckShareGuide({ deckCount: 2, qrSupported: true, poolComplete: false }), /載入中先用代碼/);
  assert.match(deckShareGuide({ deckCount: 2, qrSupported: false }), /不支援掃 QR/);
  assert.match(deckShareGuide({ deckCount: 2 }), /同步碼等同密碼/);
  const ui = read('client/js/deckUI.js');
  assert.ok(ui.includes('deck-share-guide') && ui.includes('deckShareGuide({'), '分享引導接線');
  ok('牌組分享/匯入體驗');
}
// 4 戰績/成就
{
  assert.match(statsGuide(), /還沒有戰績/);
  const g = statsGuide({ total: 20, wins: 12, winRate: 0.6, unlocked: 5, achievementTotal: 25, nextClosest: { title: '十勝', remaining: 2, unit: '勝' } });
  assert.match(g, /20 場、12 勝、勝率 60%/); assert.match(g, /5\/25/); assert.match(g, /還差 2 勝/);
  const ui = read('client/js/statsUI.js');
  assert.ok((ui.match(/stats-guide/g) || []).length >= 2, '戰績引導空/有紀錄都接線');
  ok('戰績/成就頁體驗');
}
// 5 幾何：引導文案不截斷（四版面共用 overflow-wrap）
{
  const css = read('client/css/style.css');
  for (const cls of ['.tournament-guide', '.spectate-guide', '.deck-share-guide', '.stats-guide']) {
    assert.ok(css.includes(cls), `CSS ${cls}`);
  }
  assert.match(css, /\.tournament-guide, \.spectate-guide, \.deck-share-guide, \.stats-guide \{ overflow-wrap: anywhere; \}/);
  ok('四版面引導文案幾何');
}
console.log(`test-improvements57-ui: ${n} groups passed`);
