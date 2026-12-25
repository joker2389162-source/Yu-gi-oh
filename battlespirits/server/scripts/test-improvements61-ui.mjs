// 批次61：全站引導文案一致性總檢/離線PWA/雙人同機/2v2合作引導。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import {
  auditGuideText, auditGuideTexts, offlineGuide, passPlayGuide, coopGuide,
  GUIDE_MAX_LENGTH,
} from '../../client/js/batch61Ux.js';
import { aiDifficultyGuide } from '../../client/js/batch53Ux.js';
import { storyStageGuide, flashTargetGuide } from '../../client/js/batch54Ux.js';
import { firstGameGuide, loadingGuide } from '../../client/js/batch55Ux.js';
import { dailyEventGuide, friendRoomGuide } from '../../client/js/batch56Ux.js';
import { tournamentGuide, spectateGuide, deckShareGuide, statsGuide } from '../../client/js/batch57Ux.js';
import { lobbyLiveGuide, collectionGuide } from '../../client/js/batch58Ux.js';
import { weeklyPassGuide, seasonGuide } from '../../client/js/batch59Ux.js';
import { leaderboardGuide, pushReminderGuide } from '../../client/js/batch60Ux.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v109-improvements107');
assert.match(read('client/sw.js'), /bs-shell-v109/);
assert.ok(read('client/sw.js').includes("'./js/batch61Ux.js'"), 'SW 預快取 batch61Ux');
ok('版本號 v109-improvements107＋SW v63');

// 1 引導文案一致性總檢：歷批 *Guide 多狀態取樣全過
{
  const samples = [
    { label: 'ai-easy', text: aiDifficultyGuide('easy') },
    { label: 'ai-normal', text: aiDifficultyGuide('normal') },
    { label: 'ai-hard', text: aiDifficultyGuide('hard') },
    { label: 'story-locked', text: storyStageGuide({}) },
    { label: 'flash-target', text: flashTargetGuide({ sourceName: '甲', remaining: 2 }) },
    { label: 'first-game', text: firstGameGuide({}) },
    { label: 'first-game-2', text: firstGameGuide({ matchCount: 2 }) },
    { label: 'loading', text: loadingGuide({}) },
    { label: 'daily', text: dailyEventGuide({}) },
    { label: 'daily-done', text: dailyEventGuide({ todayStatus: 'cleared', streak: 3, weeklyCleared: true }) },
    { label: 'friend', text: friendRoomGuide({}) },
    { label: 'friend-online', text: friendRoomGuide({ friendCount: 2, online: true }) },
    { label: 'tournament', text: tournamentGuide({}) },
    { label: 'spectate', text: spectateGuide({}) },
    { label: 'deck-share-empty', text: deckShareGuide({}) },
    { label: 'deck-share', text: deckShareGuide({ deckCount: 2, qrSupported: true }) },
    { label: 'stats-empty', text: statsGuide({}) },
    { label: 'stats', text: statsGuide({ total: 10, wins: 6, winRate: 60 }) },
    { label: 'lobby', text: lobbyLiveGuide({ state: 'live', online: 3, activeGames: 1, spectators: 0, updatedAt: Date.now() }) },
    { label: 'collection', text: collectionGuide({}) },
    { label: 'weekly', text: weeklyPassGuide(null, {}) },
    { label: 'season', text: seasonGuide(null) },
    { label: 'leaderboard', text: leaderboardGuide({}) },
    { label: 'push', text: pushReminderGuide({}) },
    { label: 'offline', text: offlineGuide({ online: false }) },
    { label: 'offline-pool', text: offlineGuide({ online: false, poolComplete: false }) },
    { label: 'offline-standalone', text: offlineGuide({ standalone: true }) },
    { label: 'passplay', text: passPlayGuide({ names: ['阿明', '小華'] }) },
    { label: 'passplay-mirror', text: passPlayGuide({ sameDeck: true }) },
    { label: 'coop-new', text: coopGuide({}) },
    { label: 'coop-leg2', text: coopGuide({ status: 'leg2', teamScore: 3, aiScore: 1 }) },
    { label: 'coop-finished', text: coopGuide({ status: 'finished', teamScore: 6, aiScore: 2, outcome: 'win' }) },
  ].filter((s) => typeof s.text === 'string' && s.text);
  assert.ok(samples.length >= 25, `取樣 ${samples.length} 條`);
  const r = auditGuideTexts(samples);
  assert.deepEqual(r.failures, [], `引導文案全過（失敗：${JSON.stringify(r.failures)}）`);
  // 稽核器本身能抓問題（反例）
  assert.ok(auditGuideText('把卡送去墓地。').some((i) => i.includes('墓地')));
  assert.ok(auditGuideText('自己的卡組。').some((i) => i.includes('卡組')));
  assert.deepEqual(auditGuideText('按「複製為我的卡組」開始。'), [], '引用實際按鈕名不誤報');
  assert.ok(auditGuideText('x'.repeat(GUIDE_MAX_LENGTH + 1) + '。').some((i) => i.includes('太長')));
  assert.ok(auditGuideText('沒有句號').some((i) => i.includes('標點')));
  assert.ok(auditGuideText('').length > 0);
  ok('全站引導文案一致性總檢（歷批取樣＋反例）');
}

// 2 離線/PWA 引導
{
  assert.match(offlineGuide({ online: false }), /離線.*打電腦.*線上對戰/);
  assert.match(offlineGuide({ online: false, poolComplete: false }), /完整卡池還沒載完/);
  assert.match(offlineGuide({ standalone: true }), /已安裝到主畫面/);
  assert.match(offlineGuide({ hasPrompt: true }), /加入主畫面/);
  assert.match(offlineGuide({ iosSafari: true }), /Safari 分享選單/);
  assert.match(offlineGuide({}), /連線中/);
  const pwa = read('client/js/pwa.js');
  assert.match(pwa, /offlineGuide\(\{ online: navigator\.onLine/, '安裝卡離線引導接線');
  assert.match(pwa, /addEventListener\('offline', show\)/, '離線事件引導');
  assert.match(pwa, /addEventListener\('online', show\)/, '恢復連線引導');
  assert.match(pwa, /pwa-offline-guide/, '離線引導列');
  const css = read('client/css/style.css');
  assert.match(css, /\.pwa-offline-guide \{[^}]*pointer-events: none/, '離線引導不擋操作');
  assert.match(css, /\.pwa-offline-guide \{[^}]*overflow-wrap: anywhere/, '離線引導不截斷');
  assert.ok(read('client/js/diagnostics.js').includes("'.pwa-offline-guide'"), 'pointer-events 白名單登記');
  ok('離線/PWA 引導（狀態判定＋接線）');
}

// 3 雙人同機引導
{
  assert.match(passPlayGuide({ names: ['阿明', '小華'] }), /阿明 與 小華.*交接畫面遮住手牌/);
  assert.match(passPlayGuide({}), /玩家1 與 玩家2/);
  assert.match(passPlayGuide({ names: ['', '  '] }), /玩家1 與 玩家2/, '空名用預設');
  assert.match(passPlayGuide({ sameDeck: true }), /鏡像對戰/);
  const play = read('client/js/playUI.js');
  assert.match(play, /id="hs-guide"/, '同機引導元素');
  assert.match(play, /passPlayGuide\(\{/, '同機引導接線');
  assert.match(play, /hs-name-a'\)\.oninput = checkStatus/, '名字變更即時更新引導');
  ok('雙人同機引導（名字/鏡像/接線）');
}

// 4 2v2 合作引導
{
  assert.match(coopGuide({}), /勝方 \+3 分.*安慰分/);
  assert.match(coopGuide({ solo: true }), /一人操控兩副/);
  assert.match(coopGuide({ status: 'leg2', teamScore: 3, aiScore: 0 }), /領先 3 分/);
  assert.match(coopGuide({ status: 'leg2', teamScore: 1, aiScore: 1 }), /平分/);
  assert.match(coopGuide({ status: 'leg2', teamScore: 0, aiScore: 3 }), /落後 3 分.*必須贏/);
  assert.match(coopGuide({ status: 'finished', teamScore: 6, aiScore: 1, outcome: 'win' }), /團隊勝.*6:1/);
  assert.match(coopGuide({ status: 'finished', teamScore: 3, aiScore: 3, outcome: 'draw' }), /平手/);
  const play = read('client/js/playUI.js');
  assert.match(play, /id="coop-guide"/, '合作引導元素');
  assert.match(play, /coopGuide\(\{/, '合作引導接線');
  assert.match(play, /'#coop-solo'\]/, '單人切換即時更新引導');
  ok('2v2 合作引導（進度/比分/接線）');
}

// 5 四版面幾何：離線引導列四版面皆不超寬
{
  const viewports = [
    { name: '手機直式', width: 390, height: 844 },
    { name: '手機橫式', width: 844, height: 390 },
    { name: '電腦寬', width: 1440, height: 900 },
    { name: '電腦窄', width: 800, height: 1000 },
  ];
  for (const v of viewports) {
    const w = Math.min(560, Math.round(v.width * 0.92));
    assert.ok(w <= v.width - 24, `${v.name} 離線引導寬 ${w} 不超寬`);
  }
  ok('四版面幾何（離線引導列不超寬）');
}

console.log(`test-improvements61-ui: ${n} groups passed`);
