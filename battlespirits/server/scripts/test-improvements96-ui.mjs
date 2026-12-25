// 批次96：篇章房間限制/各篇章禁限、概念關獨立任務、
// 直式擁擠複查、Flash 節奏複查（清單剩餘＋收尾打磨）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CHAPTERS, normalizeChapter, cardInChapter, validateChapterDeck, chapterBanlistEntries } from '../../shared/engine/format.js';
import { CONCEPT_MISSIONS, conceptLessonPlan, conceptMissionPlan, loadConceptMissions, toggleConceptMission } from '../../client/js/guidedTutorial.js';
import { lobbyRoomTags, portraitCrowdAudit96, flashPaceReviewPlan, flashSummarySig, chapterBanlistFilter } from '../../client/js/batch73Ux.js';

let groups = 0;
const ok = (name) => { groups++; console.log(`ok ${groups} - ${name}`); };
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

// 1. 篇章判定：BS 編號上限、非 BS 限制環境不合法、不限全過
{
  assert.equal(normalizeChapter('bogus'), 'none');
  assert.equal(cardInChapter('BS36-001', 'classic'), true);
  assert.equal(cardInChapter('BS37-001', 'classic'), false);
  assert.equal(cardInChapter('BS48-001', 'mid'), true);
  assert.equal(cardInChapter('SD68-007', 'modern'), false);
  assert.equal(cardInChapter('SD68-007', 'none'), true);
  assert.ok(CHAPTERS.classic.label.includes('BS01'));
  ok('篇章判定');
}
// 2. 牌組篇章驗證：列出超篇章張數、不限不擋
{
  const db = { getCard: (id) => ({ name: id, nameZh: id }) };
  const deck = { main: [{ id: 'BS02-106', qty: 3 }, { id: 'BS72-019', qty: 2 }, { id: 'SD68-007', qty: 1 }] };
  const r = validateChapterDeck(deck, db, 'classic');
  assert.equal(r.valid, false); assert.equal(r.outCount, 3);
  assert.match(r.errors[0], /經典篇章/);
  assert.equal(validateChapterDeck(deck, db, 'none').valid, true);
  ok('牌組篇章驗證');
}
// 3. 各篇章禁限：官方清單落在篇章內、client/server 同規則
{
  const entries = [{ cardId: 'BS02-106', status: 'banned' }, { cardId: 'BS72-019', status: 'banned' }, { cardId: 'SD68-007', status: 'banned' }];
  assert.deepEqual(chapterBanlistEntries(entries, 'classic').map((e) => e.cardId), ['BS02-106']);
  assert.deepEqual(chapterBanlistFilter(entries, 'classic').map((e) => e.cardId), ['BS02-106']);
  assert.equal(chapterBanlistEntries(entries, 'none').length, 3);
  ok('各篇章禁限');
}
// 4. 房間接線：server 建/加入驗證＋大廳標籤＋client 選單
{
  const server = read('../src/index.js');
  assert.match(server, /validateChapterDeck\(deck, db, chapter\)/);
  assert.match(server, /validateChapterDeck\(msg\.deck, db, room\.chapter\)/);
  assert.match(server, /chapter: room\.chapter/);
  const playUI = read('../../client/js/playUI.js');
  assert.match(playUI, /id="online-chapter"/);
  assert.match(read('../../client/js/netClient.js'), /msg\.chapter = chapter/);
  const tags = lobbyRoomTags({ status: 'waiting', format: 'eternal', chapter: 'classic' }).tags;
  assert.ok(tags.some((t) => t.kind === 'chapter' && t.label.includes('經典')));
  assert.match(read('../../client/js/app.js'), /banlist-chapter/);
  ok('篇章房間接線');
}
// 5. 概念關獨立任務：每關任務＋檢查、獨立進度存取、合併計數
{
  assert.equal(Object.keys(CONCEPT_MISSIONS).length, 8);
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  assert.deepEqual(loadConceptMissions(storage), []);
  toggleConceptMission(storage, 'summon');
  assert.deepEqual(loadConceptMissions(storage), ['summon']);
  toggleConceptMission(storage, 'bogus');
  assert.deepEqual(loadConceptMissions(storage), ['summon']);
  const mp = conceptMissionPlan(conceptLessonPlan({}), loadConceptMissions(storage));
  assert.equal(mp.total, 8); assert.equal(mp.doneCount, 1);
  assert.ok(mp.lessons[0].mission && mp.lessons[0].check);
  toggleConceptMission(storage, 'summon');
  assert.deepEqual(loadConceptMissions(storage), []);
  assert.match(read('../../client/js/playUI.js'), /data-concept-mission/);
  ok('概念關獨立任務');
}
// 6. 直式擁擠複查幾何（320–430 寬）
{
  for (const width of [320, 360, 390, 430]) {
    const a = portraitCrowdAudit96({ width, height: 844 });
    assert.ok(a.summaryFits && a.summaryClearsHand && a.cornerNotFull, `${width}`);
    assert.ok(a.centerW > 0 && a.stepRailW > 0);
  }
  assert.ok(portraitCrowdAudit96({ width: 390 }).centerReadable);
  const css = read('../../client/css/style.css');
  assert.match(css, /批次96：直式擁擠複查/);
  ok('直式擁擠複查');
}
// 7. Flash 節奏複查：停留可讀、摘要簽章去重
{
  for (const speed of ['slow', 'normal', 'fast', 'off']) {
    const p = flashPaceReviewPlan(speed);
    assert.ok(p.decisionReadable && p.summaryReadable, speed);
  }
  assert.ok(flashPaceReviewPlan('normal').decisionMinMs >= 1500);
  assert.equal(flashSummarySig(3, '12', ['生命 -1']), flashSummarySig(3, '12', ['生命 -1']));
  assert.notEqual(flashSummarySig(3, '12', ['生命 -1']), flashSummarySig(3, '13', ['生命 -1']));
  assert.match(read('../../client/js/playUI.js'), /同結算只播一次/);
  ok('Flash 節奏複查');
}
// 8. 版號
{
  assert.match(read('../../client/js/pwa.js'), /v103-improvements101/);
  assert.match(read('../../client/sw.js'), /bs-shell-v103/);
  ok('版號 v98');
}
console.log(`test-improvements96-ui: ${groups} groups passed`);
