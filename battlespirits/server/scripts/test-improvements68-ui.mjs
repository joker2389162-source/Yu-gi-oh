// 批次68：外傳下一關名稱/段位引導/牌組健檢引導/收藏里程碑引導。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import {
  storySideNextLabel, rankGuide, deckHealthGuide,
  nextCollectionMilestones, collectionMilestoneGuide,
  rpsTieText, toastVisible, portraitLayoutAudit,
} from '../../client/js/batch68Ux.js';
import { storyProgressGuide } from '../../client/js/batch67Ux.js';
import { auditGuideText } from '../../client/js/batch61Ux.js';
import { storySideProgress, STORY_SIDE_STAGES } from '../../client/js/story.js';
import { TOTAL_OWNED_MILESTONES, COMPLETE_SET_MILESTONES } from '../../client/js/collection.js';
import { coreMovePreview } from '../../client/js/boardUx.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const read = (f) => readFileSync(join(root, f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v115-improvements113');
assert.match(read('client/sw.js'), /bs-shell-v115/);
assert.ok(read('client/sw.js').includes("'./js/batch68Ux.js'"), 'SW 預快取 batch68Ux');
ok('版本號 v115-improvements113＋SW v70');

// 1 外傳下一關名稱
{
  assert.equal(storySideNextLabel({ title: '雪原上不留腳印' }, 2), '外傳第 3 關「雪原上不留腳印」');
  assert.equal(storySideNextLabel(null, 0), '');
  assert.equal(storySideNextLabel({}, 0), '外傳第 1 關');
  assert.equal(storySideNextLabel({ title: 42 }, -1), '外傳第 1 關');
  const withNext = storyProgressGuide({
    cleared: 30, total: 30, sideCleared: 2, sideTotal: 5,
    nextSideLabel: storySideNextLabel(STORY_SIDE_STAGES[2], 2),
  });
  assert.match(withNext, /下一關是外傳第 3 關「雪原上不留腳印」/);
  // 無下一關標籤時維持批次67 文案（不出現空的「下一關是」）
  assert.doesNotMatch(
    storyProgressGuide({ cleared: 30, total: 30, sideCleared: 2, sideTotal: 5 }),
    /下一關是，|下一關是。/);
  // 真實進度物件：正傳全通＋外傳通 2 關 → nextStage 是第 3 關
  const cleared = {};
  for (let i = 1; i <= 30; i++) cleared[`story-${i}`] = { turns: 5 };
  cleared[STORY_SIDE_STAGES[0].id] = { turns: 5 };
  cleared[STORY_SIDE_STAGES[1].id] = { turns: 5 };
  const prog = storySideProgress({ cleared });
  assert.equal(prog.nextStage?.id, STORY_SIDE_STAGES[2].id);
  ok('外傳下一關名稱：標籤/接線文案/真實 nextStage');
}

// 2 段位引導
{
  assert.match(rankGuide({}), /還沒打過排位.*勝 \+25/);
  assert.match(rankGuide({ wins: 3, losses: 2, tierLabel: '白銀', nextLabel: '黃金', pointsToNext: 20, pointsAboveFloor: 180, canDrop: true }), /再贏 1 場.*升上「黃金」/);
  assert.match(rankGuide({ wins: 3, losses: 9, nextLabel: '黃金', pointsToNext: 190, pointsAboveFloor: 10, canDrop: true }), /只高出本段門檻 10 分，輸一場就會掉段.*約再贏 8 場/);
  // 剛好站在門檻上（above=0）輸了也掉段，要提醒；青銅不能掉段不提醒
  assert.match(rankGuide({ wins: 1, losses: 0, nextLabel: '黃金', pointsToNext: 200, pointsAboveFloor: 0, canDrop: true }), /掉段/);
  assert.doesNotMatch(rankGuide({ wins: 0, losses: 3, nextLabel: '白銀', pointsToNext: 200, pointsAboveFloor: 0, canDrop: false }), /掉段/);
  assert.match(rankGuide({ wins: 50, losses: 10, tierLabel: '大師' }), /已達最高段位「大師」/);
  ok('段位引導：未打/差一場/掉段警告/門檻上/最高段位');
}

// 3 牌組健檢引導
{
  assert.match(deckHealthGuide({}), /牌組還是空的/);
  assert.match(deckHealthGuide({ total: 35, unknown: 5, badCount: 2 }), /5 張卡尚未載入.*只算已載入的 35 張/, '未載入優先於紅色問題');
  assert.match(deckHealthGuide({ total: 40, badCount: 2, warnCount: 3 }), /先修紅色問題（2 項）/);
  assert.match(deckHealthGuide({ total: 40, warnCount: 3 }), /3 項黃色建議/);
  assert.match(deckHealthGuide({ total: 40, infoCount: 1 }), /1 項小提醒/);
  assert.match(deckHealthGuide({ total: 40 }), /健檢通過/);
  ok('牌組健檢引導六狀態（未載入優先）');
}

// 4 收藏里程碑引導
{
  assert.deepEqual(
    nextCollectionMilestones({ ownedTotal: 240, completeSets: 4, ownedTargets: TOTAL_OWNED_MILESTONES, setTargets: COMPLETE_SET_MILESTONES }),
    { nextOwned: { target: 250, remaining: 10 }, nextSets: { target: 5, remaining: 1 } });
  assert.deepEqual(nextCollectionMilestones({ ownedTotal: 6000, completeSets: 30 }),
    { nextOwned: null, nextSets: null });
  assert.match(collectionMilestoneGuide({}), /離總收集 50 張還差 50 張.*標記已擁有/);
  assert.match(collectionMilestoneGuide({ ownedTotal: 240, completeSets: 4 }), /已擁有 240 張.*還差 10 張.*還差 1 個/);
  assert.match(collectionMilestoneGuide({ ownedTotal: 6000, completeSets: 30 }), /里程碑全達成/);
  // 剛好達標不算還差 0，直接指下一個
  assert.match(collectionMilestoneGuide({ ownedTotal: 50, completeSets: 1 }), /離總收集 100 張還差 50 張/);
  ok('收藏里程碑：下一個目標/全達成/剛好達標');
}

// 5 文案稽核＋hostile 安全
{
  const samples = [
    rankGuide(null), rankGuide({ wins: NaN, pointsToNext: Infinity, nextLabel: {} }),
    deckHealthGuide(null), deckHealthGuide({ total: 'x', unknown: -3 }),
    collectionMilestoneGuide(null),
    collectionMilestoneGuide({ ownedTotal: NaN, ownedTargets: 'bad', setTargets: null }),
    storyProgressGuide({ cleared: 30, total: 30, sideCleared: 0, sideTotal: 5, nextSideLabel: storySideNextLabel(STORY_SIDE_STAGES[0], 0) }),
  ];
  for (const s of samples) assert.deepEqual(auditGuideText(s), [], s);
  ok('文案稽核＋hostile 參數安全');
}

// 6 接線與四版面幾何（CSS 替代驗證，非真機實測）
{
  assert.ok(read('client/js/playUI.js').includes('storySideNextLabel(sideProg.nextStage'), 'playUI 外傳下一關接線');
  assert.ok(read('client/js/statsUI.js').includes('rankGuide({'), 'statsUI 段位引導接線');
  assert.ok(read('client/js/deckUI.js').includes('deckHealthGuide({'), 'deckUI 健檢引導接線');
  assert.ok(read('client/js/cardsUI.js').includes('collectionMilestoneGuide({'), 'cardsUI 里程碑引導接線');
  assert.ok(read('client/js/cardsUI.js').includes('TOTAL_OWNED_MILESTONES'), '里程碑目標用 collection 常數不漂移');
  const css = read('client/css/style.css');
  assert.match(css, /\.batch68-guide \{ overflow-wrap: anywhere; \}/);
  // 四版面：引導為流動文字（無固定寬度），390/844/1440/800 寬皆不橫向溢出
  assert.doesNotMatch(css, /\.batch68-guide \{[^}]*width:/);
  ok('接線完整＋四版面幾何（overflow-wrap、無固定寬）');
}

// 7 P0 直式版面重整＋線上實測摩擦（Flash 面板/手牌裁切/toast/平手）
{
  const audit = portraitLayoutAudit(390, 844);
  assert.deepEqual(audit.overlaps, [], JSON.stringify(audit.overlaps));
  assert.deepEqual(portraitLayoutAudit(360, 640).overlaps, [], '360×640 亦互斥');
  const css = read('client/css/style.css');
  const portrait68 = css.slice(css.indexOf('批次68 P0 直式版面重整'));
  assert.match(portrait68, /\.bf-opp-summary \{ display: none; \}/, '直式隱藏重複膠囊');
  assert.match(portrait68, /\.bf-topstack \{[^}]*top: 46px/, '提示堆疊在資訊條下方');
  assert.match(portrait68, /\.bf-field \{[^}]*top: 218px; bottom: 150px/, '場地分段');
  assert.match(portrait68, /\.bf-hand \{ bottom: calc\(48px/, '手牌在資訊條上方');
  assert.match(portrait68, /\.bf-zone \{[^}]*height: 36px/, '資訊條緊湊 36px');
  assert.match(css, /.flash-box button, .battlefield .combat-box button \{[^}]*display: block; width: 100%/, 'Flash 按鈕整排');
  assert.match(css, /\.bf-dialogs \{ max-height: 42dvh; overflow-y: auto; \}/, '對話框可捲不切按鈕');
  assert.match(css, /\.core-expand-btn \{ background: rgba\(10,14,24,\.88\); color: #fff; \}/, '核心晶片深底白字');
  assert.equal(rpsTieText({ tie: true, choices: { 0: 'rock', 1: 'rock' } }, 0),
    '🤝 平手！你出✊ 石頭、對手出✊ 石頭，再猜一次決定先後攻。');
  assert.equal(rpsTieText({ tie: false }, 0), '');
  assert.equal(rpsTieText(null, 0), '');
  assert.equal(toastVisible({ text: 'x', shownAt: 1000, now: 5000 }), true);
  assert.equal(toastVisible({ text: 'x', shownAt: 1000, now: 9000 }), false, 'toast 6 秒過期');
  assert.equal(toastVisible({ text: '', shownAt: 1000, now: 1000 }), false);
  const play = read('client/js/playUI.js');
  assert.ok(play.includes("freshToast('core', coreFeedback)"), '核心回饋 toast 過期接線');
  assert.ok(play.includes('rpsTieText(state.pendingFirstPlayer.lastResult'), '平手回饋接線');
  // 真界放 BP 預覽：魂核心在卡上即 Lv2，提示不再少算一階
  const shinCard = { type: 'spirit', bp: 3000, text: '[Lv2]《真界放》テスト',
    bpLevels: [{ lv: 1, cores: 1, bp: 3000 }, { lv: 2, cores: 3, bp: 5000 }] };
  assert.equal(coreMovePreview(shinCard, 1, 0).bp, 3000);
  assert.equal(coreMovePreview(shinCard, 1, 0, { soulCore: true }).bp, 5000);
  assert.equal(coreMovePreview(shinCard, 1, 0, { soulCore: true }).level, 2);
  assert.ok(play.includes('myBlockers.map'), '攔截按鈕列（不只靠點精靈）');
  assert.match(css, /\.bf-rotate-overlay \{ z-index: 120; \}/, '旋轉覆蓋層蓋過按鈕');
  ok('P0 直式幾何互斥＋Flash/手牌/toast/平手/攔截按鈕/真界放BP');
}

console.log(`\n批次68 測試 ${n} 組全過`);
