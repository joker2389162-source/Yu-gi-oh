// 批次86：效果付費/煌臨消耗飛行、目標選擇連線、直式場地多隻、抽棄牌飛行。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  coreSpendFlightPlan, kourinCoreFlightPlan, targetLinkPlan,
  portraitFieldAudit, cardFlightPlan, coreFlightPlan,
} from '../../client/js/batch73Ux.js';

let groups = 0;
const ok = (name) => { groups++; console.log(`ok ${groups} - ${name}`); };
const P = (o = {}) => ({ reserve: 0, coreTrash: 0, deckCount: 30, handCount: 4,
  cardTrash: [], field: [], soulCoreLocation: 'reserve', ...o });

// 1. 效果付費：儲備＋場上來源逐顆、partial 不假裝
{
  const prev = [P({ reserve: 5, field: [{ uid: 'a', cores: [1, 1, 1] }] }), P()];
  const next = [P({ reserve: 3, coreTrash: 3, field: [{ uid: 'a', cores: [1, 1] }] }), P()];
  const plan = coreSpendFlightPlan(prev, next);
  assert.equal(plan.total, 3);
  assert.equal(plan.flights[0].pips.length, 3);
  assert.equal(plan.flights[0].partial, false);
  assert.match(plan.flights[0].label, /儲備 2＋場上 1/);
  const unknown = coreSpendFlightPlan([P({ reserve: 5 }), P()],
    [P({ reserve: 4, coreTrash: 3 }), P()]);
  assert.equal(unknown.flights[0].partial, true);
  assert.equal(unknown.flights[0].pips.length, 1, '只飛確認來源');
  assert.equal(coreSpendFlightPlan(prev, prev).flights.length, 0);
  ok('效果付費飛行計畫');
}
// 2. 魂核付費/煌臨消耗金色大顆、一般優先
{
  const soulPay = coreSpendFlightPlan([P({ reserve: 1 }), P()],
    [P({ reserve: 0, coreTrash: 1, soulCoreLocation: 'trash' }), P()]);
  assert.equal(soulPay.flights[0].pips[0].soul, true);
  assert.equal(kourinCoreFlightPlan(P({ reserve: 3 })).soul, false);
  assert.equal(kourinCoreFlightPlan(P({ reserve: 1 })).soul, true);
  assert.match(kourinCoreFlightPlan(P({ reserve: 1 })).pipClass, /core-pip--soul/);
  assert.equal(kourinCoreFlightPlan(P({ reserve: 0 })).total, 0);
  assert.equal(coreFlightPlan('kourin', { uid: 'u1' }).fly, true);
  assert.equal(coreFlightPlan('kourin', { uid: 'u1' }).from, 'reserve');
  ok('煌臨消耗飛行（魂/一般）');
}
// 3. 目標連線：效果候選、來源唯一、selectionMode
{
  const players = [{ field: [{ uid: 's1', cardId: 'A' }] },
    { field: [{ uid: 't1', cardId: 'B' }, { uid: 't2', cardId: 'C' }] }];
  const plan = targetLinkPlan({ players, viewer: 0, pending: {
    playerIdx: 0, sourcePlayerIdx: 0, sourceCardId: 'A',
    candidates: [{ key: 't1' }, { key: 't2' }, { key: 'hand:1' }] } });
  assert.equal(plan.show, true);
  assert.equal(plan.sourceUid, 's1');
  assert.deepEqual(plan.candidateUids, ['t1', 't2']);
  const waiting = targetLinkPlan({ players, pending: { waiting: true, candidates: [{ key: 't1' }] } });
  assert.equal(waiting.show, false, '等待遮蔽不畫候選');
  const kourin = targetLinkPlan({ players, viewer: 0,
    selectionMode: { type: 'kourin', handIndex: 2 } });
  assert.equal(kourin.sourceKind, 'hand');
  assert.deepEqual(kourin.candidateUids, ['s1']);
  const ult = targetLinkPlan({ players, viewer: 0,
    selectionMode: { type: 'ultimate', handIndex: 0, chosen: ['s1'] } });
  assert.deepEqual(ult.chosenUids, ['s1']);
  assert.equal(targetLinkPlan({}).show, false);
  ok('目標選擇連線計畫');
}
// 4. 直式場地多隻：縮卡塞下、太多橫捲提示、核心可辨
{
  for (const [w, h] of [[390, 844], [360, 640], [540, 1171]]) {
    const five = portraitFieldAudit({ width: w, height: h, fieldCount: 5 });
    assert.equal(five.portrait, true);
    assert.ok(five.cardW >= 44 && five.tappable);
    assert.ok(five.soulPipPx > five.corePipPx, '魂核大於一般核');
  }
  const eight = portraitFieldAudit({ width: 390, height: 844, fieldCount: 8 });
  assert.ok(eight.cardW >= 44);
  assert.equal(eight.scrollable, true);
  assert.match(eight.scrollHint, /左右滑/);
  assert.equal(portraitFieldAudit({ width: 390, height: 844, fieldCount: 3 }).scrollable, false);
  assert.equal(portraitFieldAudit({ width: 844, height: 390, fieldCount: 6 }).portrait, false);
  ok('直式場地多隻排版稽核');
}
// 5. 抽牌/棄牌/送棄/回收飛行推導
{
  const prev = [P({ deckCount: 30, handCount: 4, cardTrash: [1] }), P()];
  const drawn = cardFlightPlan(prev, [P({ deckCount: 28, handCount: 6, cardTrash: [1] }), P()]);
  assert.equal(drawn.flights[0].kind, 'draw');
  assert.equal(drawn.flights[0].count, 2);
  const discarded = cardFlightPlan(prev, [P({ deckCount: 30, handCount: 3, cardTrash: [1, 2] }), P()]);
  assert.equal(discarded.flights[0].kind, 'discard');
  const milled = cardFlightPlan(prev, [P({ deckCount: 29, handCount: 4, cardTrash: [1, 2] }), P()]);
  assert.equal(milled.flights[0].kind, 'mill');
  const recovered = cardFlightPlan(prev, [P({ deckCount: 30, handCount: 5, cardTrash: [] }), P()]);
  assert.equal(recovered.flights[0].kind, 'recover');
  assert.equal(cardFlightPlan(prev, prev).flights.length, 0);
  const many = cardFlightPlan(prev, [P({ deckCount: 20, handCount: 14, cardTrash: [1] }), P()]);
  assert.ok(many.flights[0].shown <= 4 && many.flights[0].overflow >= 6);
  ok('抽牌/棄牌飛行計畫');
}
// 6. 接線守門
{
  const playUI = readFileSync(new URL('../../client/js/playUI.js', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../../client/css/style.css', import.meta.url), 'utf8');
  for (const needle of ['spawnEffectPayFlight', 'queueKourinFlight', 'spawnKourinFlight',
    'spawnCardFlights', 'drawTargetLink', 'clearTargetLink',
    'field-card--target-candidate', 'data-target-uid', 'bf-field-scroll-hint',
    'card-flight-card', 'coreSpendFlightPlan(fxPrevState.players']) {
    assert.ok(playUI.includes(needle), `playUI 缺 ${needle}`);
  }
  for (const needle of ['.target-link-overlay', '.target-link-path',
    '.field-card--target-candidate', '.card-flight-card',
    'justify-content: safe center', '--fc-fit-w']) {
    assert.ok(css.includes(needle), `CSS 缺 ${needle}`);
  }
  assert.ok(css.includes('.target-link-overlay { position: fixed; inset: 0; z-index: 31; pointer-events: none; }'),
    '目標連線不擋操作');
  ok('飛行/連線/多隻接線守門');
}
console.log(`test-improvements86-ui: ${groups} 組全過`);
