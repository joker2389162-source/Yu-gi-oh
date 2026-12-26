// 批次95：動態 BGM 三段升溫、故事篇章制環境、預組系列編目、
// 教學一概念一關（參考清單 P2，學 Master Duel/參考站/官方課綱）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BGM_TRACKS, dynamicBgmPlan, setBgmIntensity, getBgmIntensity,
  setBgmScene, getBgmTrack, setDynamicBgmEnabled, isDynamicBgmEnabled,
} from '../../client/js/sound.js';
import { STORY_PARTS, STORY_SIDE_ENV, storyChapterGroups } from '../../client/js/story.js';
import { starterCatalogNo, starterSeriesGroups } from '../../client/js/starterCatalog.js';
import { CONCEPT_LESSONS, conceptLessonPlan } from '../../client/js/guidedTutorial.js';

let groups = 0;
const ok = (name) => { groups++; console.log(`ok ${groups} - ${name}`); };
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const playUI = read('../../client/js/playUI.js');
const css = read('../../client/css/style.css');

// 1. 動態 BGM 判定：平穩 base、危險/長局 key、斬殺/剩1 climax、結束 base
{
  assert.equal(dynamicBgmPlan({ myLife: 5, oppLife: 5, turnCount: 3 }).id, 'base');
  assert.equal(dynamicBgmPlan({ myLife: 2, oppLife: 5, turnCount: 5 }).id, 'key');
  assert.equal(dynamicBgmPlan({ myLife: 5, oppLife: 5, turnCount: 12 }).id, 'key');
  assert.equal(dynamicBgmPlan({ myLife: 5, oppLife: 1, turnCount: 5 }).id, 'climax');
  assert.equal(dynamicBgmPlan({ myLife: 4, oppLife: 3, mySymbols: 3 }).id, 'climax');
  assert.equal(dynamicBgmPlan({ myLife: 2, oppLife: 5, oppSymbols: 2 }).id, 'climax');
  assert.equal(dynamicBgmPlan({ myLife: 1, oppLife: 1, winner: 0 }).id, 'base');
  assert.ok(BGM_TRACKS.battleKey.bpm > BGM_TRACKS.battle.bpm);
  assert.ok(BGM_TRACKS.battleClimax.bpm > BGM_TRACKS.battleKey.bpm);
  ok('動態 BGM 三段判定');
}

// 2. 強度切換只在對戰場景、關閉固定 base、離開對戰重置
{
  setDynamicBgmEnabled(true);
  setBgmScene('lobby');
  assert.equal(setBgmIntensity('climax'), 'base', '大廳不升溫');
  setBgmScene('battle');
  assert.equal(setBgmIntensity('key'), 'key');
  assert.equal(getBgmTrack(), 'battleKey');
  assert.equal(setBgmIntensity('key'), 'key', '同級冪等');
  setDynamicBgmEnabled(false);
  assert.equal(isDynamicBgmEnabled(), false);
  assert.equal(getBgmIntensity(), 'base', '關閉回到平穩');
  assert.equal(getBgmTrack(), 'battle');
  setDynamicBgmEnabled(true);
  setBgmIntensity('climax');
  setBgmScene('lobby');
  assert.equal(getBgmIntensity(), 'base', '離開對戰重置');
  assert.match(playUI, /dynamicBgmPlan\(/);
  assert.match(read('../../client/index.html'), /settings-dynamic-bgm/);
  ok('動態 BGM 切換與設定');
}

// 3. 故事篇章環境：三部環境遞進、外傳特殊環境、章節分組完整
{
  assert.deepEqual(STORY_PARTS.map((p) => p.env), ['standard', 'eternal', 'eternal-hard']);
  assert.ok(STORY_SIDE_ENV.envLabel.includes('特殊勝利'));
  const groupsAll = storyChapterGroups({ cleared: { 'story-1': {}, 'story-2': {} } });
  assert.equal(groupsAll.reduce((n, g) => n + g.total, 0), 30, '章節涵蓋正傳 30 關');
  assert.equal(groupsAll[0].clearedCount, 2);
  assert.ok(groupsAll.every((g) => g.envLabel), '每章帶環境標籤');
  assert.match(playUI, /story-env-chip/);
  assert.match(css, /\.story-env-chip/);
  ok('故事篇章制環境');
}

// 4. 預組編目：官方代碼、自製/示範序號不重複、系列分組計數對帳
{
  const starters = JSON.parse(read('../../shared/data/starters.json')).starters;
  assert.equal(starters.length, 68);
  const nos = starters.map((s) => starterCatalogNo(s, starters));
  assert.equal(new Set(nos).size, 68, '編號全不重複');
  assert.ok(nos.includes('26RSD01') && nos.includes('SD59'), '官方代碼保留');
  assert.ok(nos.some((n) => /^CS-\d\d$/.test(n)) && nos.some((n) => /^CE-\d\d$/.test(n)));
  assert.ok(nos.some((n) => /^D-\d\d$/.test(n)));
  const series = starterSeriesGroups(starters);
  assert.equal(series.reduce((n, g) => n + g.count, 0), 68);
  assert.ok(series.some((g) => g.id === 'official-26RSD' && g.count === 12));
  assert.ok(series.some((g) => g.id === 'official-SD' && g.count === 12));
  assert.match(playUI, /starterCatalogNo\(s, startersData\.starters\)/);
  assert.match(playUI, /starter-series-line/);
  ok('預組系列編目');
}

// 5. 教學一概念一關：依序解鎖、進度推導、UI 收合清單不擠
{
  assert.equal(CONCEPT_LESSONS.length, 8);
  const fresh = conceptLessonPlan({});
  assert.equal(fresh[0].status, 'available');
  assert.ok(fresh.slice(1).every((l) => l.status === 'locked'));
  const mid = conceptLessonPlan({ guidedSteps: 8 });
  assert.ok(mid.slice(0, 5).every((l) => l.status === 'done'));
  assert.equal(mid[5].status, 'available');
  const all = conceptLessonPlan({ guidedDone: true, chapter2Done: 2, chapter3Done: 1 });
  assert.ok(all.every((l) => l.status === 'done'));
  assert.match(playUI, /concept-lessons/);
  assert.match(css, /\.concept-lessons summary \{[^}]*min-height: 44px/);
  ok('教學一概念一關');
}

// 6. 版號
{
  assert.match(read('../../client/js/pwa.js'), /v111-improvements109/);
  assert.match(read('../../client/sw.js'), /bs-shell-v111/);
  ok('版號 v97');
}

console.log(`test-improvements95-ui: ${groups} groups passed`);
