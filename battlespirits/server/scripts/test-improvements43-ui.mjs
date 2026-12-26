// 批次43：同條款 Brave＋一般破壞雙結算、續局多槽、結算畫面、卡表回饋。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { parseActions } from '../../shared/engine/effects.js';
import { APP_VERSION } from '../../client/js/pwa.js';
import {
  parseResumeSlots, upsertResumeSlot, removeResumeSlot, listResumeSlots, resumeSlotOf,
} from '../../client/js/resumeSlots.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v115-improvements113'); ok('版本號 v46-improvements44');
assert.match(read('client/sw.js'), /bs-shell-v115/); ok('SW v45');
assert.ok(read('client/sw.js').includes('resumeSlots.js')); ok('SW 預快取 resumeSlots');

// 1 同條款雙破壞
{
  const acts = parseActions({ body: '相手のスピリット1体と合体スピリットのブレイヴ1つを破壊する' });
  assert.ok(acts.some((a) => a.type === 'braveDestroy'), '有 braveDestroy');
  const d = acts.find((a) => a.type === 'destroy');
  assert.ok(d && d.side === 'opponent' && d.count === 1, '一般破壞 count=1 不被 Brave 數污染');
  ok('同條款 Brave＋一般破壞雙結算');
  const only = parseActions({ body: '相手の合体スピリットのブレイヴ1つを破壊する' });
  assert.ok(only.some((a) => a.type === 'braveDestroy') && !only.some((a) => a.type === 'destroy'),
    '只破 Brave 不誤判宿主');
  ok('只破 Brave 不連宿主');
  const two = parseActions({ body: '相手の合体スピリットのブレイヴ1つを破壊し、相手のネクサス1つを破壊する' });
  assert.ok(two.some((a) => a.type === 'braveDestroy') && two.some((a) => a.type === 'destroy'),
    '兩句雙結算');
  ok('兩句 Brave＋界放破壞雙結算');
}
// 2 續局多槽
{
  const snap = (extra) => ({ game: {}, deckAId: 'a', deckBId: 'b', savedAt: 1, ...extra });
  let slots = {};
  slots = upsertResumeSlot(slots, snap({ story: { stageId: 's1' } }));
  slots = upsertResumeSlot(slots, snap({ daily: { dateKey: '2026-12-24' }, savedAt: 2 }));
  slots = upsertResumeSlot(slots, snap({ weekly: { weekKey: 'w' }, savedAt: 3 }));
  slots = upsertResumeSlot(slots, snap({ savedAt: 4 }));
  assert.equal(Object.keys(slots).length, 4, '四模式四槽不覆蓋');
  slots = upsertResumeSlot(slots, snap({ story: { stageId: 's2' }, savedAt: 5 }));
  assert.equal(slots.story.story.stageId, 's2', '同模式覆蓋自己槽');
  assert.ok(slots.daily && slots.weekly && slots.pve, '其他槽保留');
  assert.equal(listResumeSlots(slots)[0].slot, 'story', '清單依 savedAt 新到舊');
  slots = removeResumeSlot(slots, 'daily');
  assert.ok(!slots.daily && slots.story, '只清指定槽');
  const migrated = parseResumeSlots(null, JSON.stringify(snap({ daily: {} })));
  assert.ok(migrated.daily, '舊單槽遷移');
  assert.equal(resumeSlotOf(snap({})), 'pve');
  ok('續局多槽（每模式一槽/遷移/清單）');
  const play = read('client/js/playUI.js');
  assert.ok(play.includes('resume-local-btn') && play.includes('data-resume-slot'), '續局 UI 多按鈕');
  ok('續局多槽 UI 接線');
}
// 3 結算畫面
{
  const play = read('client/js/playUI.js');
  const game = read('shared/engine/game.js');
  assert.ok(game.includes('winnerReason') && game.includes('對手投降'), '引擎 winnerReason');
  assert.ok((play.includes('勝負原因') || read('client/js/batch53Ux.js').includes('勝負原因')) && play.includes('resultSummary'), '結算原因＋戰績變化'); // 批次53 結算摘要抽至 batch53Ux
  assert.ok(play.includes('change-deck-btn') && play.includes('換預組再戰'), '換預組入口');
  assert.ok(play.includes('rematch-btn'), '再來一場入口保留');
  ok('結算畫面（原因/戰績/再來一場/換預組）');
}
// 4 卡表回饋
{
  const cards = read('client/js/cardsUI.js');
  assert.ok(cards.includes('牌組 ${total}/40'), '加入回饋含牌組張數');
  assert.ok(cards.includes('費用曲線已更新') && cards.includes('refreshDeckUI()'), '曲線即時更新提示');
  assert.ok(cards.includes('搜尋「${q}」中'), '搜尋即時回饋含關鍵字');
  ok('卡表/組牌即時回饋');
}
console.log(`test-improvements43-ui: ${n} groups passed`);
