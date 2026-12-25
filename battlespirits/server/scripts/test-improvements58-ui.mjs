// 批次58：戰績成就接線補完/觀戰大廳即時/收藏冊複查/規則速查體驗。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import { achievementGuideArgs, lobbyLiveGuide, collectionGuide, closestIncompleteSet, filterRulesAudit, rulesSearchSummary } from '../../client/js/batch58Ux.js';
import { statsGuide } from '../../client/js/batch57Ux.js';
import { STEP_ACTION_AUDIT } from '../../client/js/rulesAudit.js';
import { computeAchievements } from '../../client/js/achievements.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v108-improvements106');
assert.match(read('client/sw.js'), /bs-shell-v108/);
assert.ok(read('client/sw.js').includes("'./js/batch58Ux.js'"), 'SW 預快取 batch58Ux');
ok('版本號 v108-improvements106＋SW v60');

// 1 戰績成就接線補完
{
  const result = computeAchievements({ records: [] });
  const args = achievementGuideArgs(result);
  assert.equal(args.achievementTotal, result.total);
  assert.ok(args.achievementTotal > 0);
  assert.match(statsGuide({ total: 10, wins: 6, winRate: 0.6, ...args }), /成就已解鎖/);
  assert.match(statsGuide({ ...args }), /成就已解鎖|還沒有戰績/);
  assert.deepEqual(achievementGuideArgs(null), { unlocked: 0, achievementTotal: 0, nextClosest: null });
  const ui = read('client/js/statsUI.js');
  for (const needle of ['achievementGuideArgs(achEmpty)', 'achievementGuideArgs(achResult)', 'achievementsSectionHtml(records, achResult)', 'computeAchievementResult']) {
    assert.ok(ui.includes(needle), `成就接線 ${needle}`);
  }
  ok('戰績成就接線補完');
}
// 2 觀戰大廳即時體驗
{
  assert.match(lobbyLiveGuide(), /即時大廳/);
  assert.match(lobbyLiveGuide({ state: 'connecting' }), /連線中/);
  assert.match(lobbyLiveGuide({ state: 'disconnected' }), /舊資料/);
  assert.match(lobbyLiveGuide({ state: 'live', online: 5, activeGames: 2, spectators: 3, updatedAt: 1000, now: 1000 }), /剛更新.*在線 5 人/);
  assert.match(lobbyLiveGuide({ state: 'live', updatedAt: 0, now: 30000 }), /30 秒前更新/);
  const ui = read('client/js/playUI.js');
  for (const needle of ['lobby-live-guide', "lobbyLiveGuide({ state: 'live'", "lobbyLiveGuide({ state: 'connecting' })", "lobbyLiveGuide({ state: 'disconnected' })", 'spectate-guide" aria-live']) {
    assert.ok(ui.includes(needle), `大廳接線 ${needle}`);
  }
  ok('觀戰大廳即時體驗');
}
// 3 收藏冊體驗複查
{
  assert.match(collectionGuide(), /卡池載入/);
  assert.match(collectionGuide({ total: 100 }), /⬜ 標記/);
  assert.match(collectionGuide({ ownedTotal: 50, total: 100, completeSets: 1, closestSet: { code: 'BS01', name: '測試彈', remaining: 2 } }), /BS01.*還差 2 張/);
  const closest = closestIncompleteSet([
    { code: 'A', total: 50, owned: 49, rate: 0.98, complete: false },
    { code: 'B', total: 50, owned: 50, rate: 1, complete: true },
    { code: 'C', total: 10, owned: 9, rate: 0.9, complete: false },
    { code: 'D', total: 50, owned: 0, rate: 0, complete: false },
  ]);
  assert.equal(closest.code, 'A');
  assert.equal(closest.remaining, 1);
  const ui = read('client/js/cardsUI.js');
  assert.ok(ui.includes('collection-guide') && ui.includes('closestIncompleteSet(prog.sets)'), '收藏冊接線');
  ok('收藏冊體驗複查');
}
// 4 規則速查體驗
{
  assert.equal(filterRulesAudit(STEP_ACTION_AUDIT, '').length, STEP_ACTION_AUDIT.length);
  const soul = filterRulesAudit(STEP_ACTION_AUDIT, '魂核心');
  assert.ok(soul.length >= 1 && soul.some((st) => st.actions.some((a) => a.name.includes('魂核心'))));
  const flash = filterRulesAudit(STEP_ACTION_AUDIT, 'flash');
  assert.ok(flash.length >= 1, 'Flash 大小寫不敏感');
  assert.equal(filterRulesAudit(STEP_ACTION_AUDIT, '不存在的關鍵字xyz').length, 0);
  assert.match(rulesSearchSummary('', STEP_ACTION_AUDIT, STEP_ACTION_AUDIT), /個步驟/);
  assert.match(rulesSearchSummary('魂核心', soul, STEP_ACTION_AUDIT), /相關動作/);
  assert.match(rulesSearchSummary('xyz', [], STEP_ACTION_AUDIT), /沒有找到/);
  const ui = read('client/js/playUI.js');
  for (const needle of ['rules-quick-search', 'filterRulesAudit(STEP_ACTION_AUDIT', 'rulesSearchSummary(', "searchInput.addEventListener('input'"]) {
    assert.ok(ui.includes(needle), `規則速查接線 ${needle}`);
  }
  ok('規則速查體驗');
}
// 5 四版面幾何（替代驗證：CSS 稽核）
{
  const css = read('client/css/style.css');
  assert.match(css, /\.rules-quick-search \{[^}]*min-height:44px/);
  assert.match(css, /\.rules-quick-search \{[^}]*font-size:16px/);
  assert.match(css, /\.lobby-live-guide, \.collection-guide \{ overflow-wrap:anywhere; \}/);
  ok('四版面幾何稽核（搜尋熱區 44px/16px 防 iOS 縮放、引導不截斷）');
}
// 6 線上 v58 實測摩擦
{
  const css = read('client/css/style.css');
  assert.match(css, /\.bf-fan \.hand-card \{ transform: rotate\(var\(--fan-rot, 0deg\)\) translateY\(calc\(3%/);
  assert.match(css, /\.battlefield \.hand-sheet \{ left:12px/);
  assert.match(css, /\.battlefield \.flash-box, \.battlefield \.combat-box \{ max-width:min\(520px,62vw\)/);
  assert.match(css, /\.ai-skip-btn \{ right:12px; bottom:150px; \}/);
  const ui = read('client/js/playUI.js');
  assert.ok(ui.includes('coreExpandedTurnKey') && ui.includes('coreExpandedUids.clear()'), '核心展開回合收合');
  assert.ok(ui.includes('suppressClick') && ui.includes('selectThisHand'), '手牌 pointerup 保底');
  assert.ok(read('client/index.html').includes('home-ai-difficulty'), '首頁難度選項');
  assert.ok(read('client/js/app.js').includes("localStorage.setItem('bs_ai_difficulty'"), '首頁難度持久化');
  ok('v58 實測摩擦（面板/手牌/橫幅/點擊/首頁難度）');
}
console.log(`test-improvements58-ui: ${n} groups passed`);
