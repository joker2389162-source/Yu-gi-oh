// 批次89：核心消滅自製對話框、爆發區看自己埋伏卡、
// 效果移除核心致消滅提示、直式魔法/爆發放大卡複查。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  coreVanishDialogPlan, burstPeekPlan, effectVanishNoticePlan,
  magicBurstZoomPortraitAudit,
} from '../../client/js/batch73Ux.js';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';
import { maskStateForSpectator } from '../src/spectator.js';

let groups = 0;
const ok = (name) => { groups++; console.log(`ok ${groups} - ${name}`); };
const playUI = readFileSync(new URL('../../client/js/playUI.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../../client/css/style.css', import.meta.url), 'utf8');

// 1. 自製對話框：取消預設聚焦、危險鈕、不用原生 confirm
{
  const d = coreVanishDialogPlan({
    confirmText: '「龍」核心不足 Lv1 維持（需 ◆1，移動後剩 ◆0），這張卡會消滅進入棄牌區，確定要移動嗎？' });
  assert.equal(d.role, 'alertdialog');
  assert.equal(d.defaultFocus, 'cancel');
  assert.equal(d.backdropCancels, true);
  assert.equal(d.escapeCancels, true);
  assert.ok(d.buttonMinPx >= 52);
  assert.match(d.confirmLabel, /確定移動（會消滅）/);
  assert.match(d.cancelLabel, /取消，保留核心/);
  assert.match(playUI, /openCoreVanishDialog/, '自製對話框接線');
  assert.match(playUI, /guardCoreVanish/, '三路徑共用守門');
  assert.doesNotMatch(playUI, /confirmCoreVanish/, '原生 confirm 路徑已移除');
  assert.match(css, /\.core-vanish-confirm \{[^}]*min-height: 52px|\.core-vanish-cancel, \.core-vanish-confirm \{[^}]*min-height: 52px/);
  ok('核心消滅自製對話框');
}
// 2. 爆發區查看：自己看得到、對手/觀戰清空不外洩（真引擎驗證）
{
  const mine = burstPeekPlan({ mine: true, count: 1,
    cards: [{ uid: 'u1', cardId: 'B1', name: '埋伏爆發' }] });
  assert.equal(mine.canPeek, true);
  assert.equal(mine.entries[0].name, '埋伏爆發');
  const opp = burstPeekPlan({ mine: false, count: 1,
    cards: [{ uid: 'u1', cardId: 'B1', name: '埋伏爆發' }] });
  assert.equal(opp.canPeek, false);
  assert.deepEqual(opp.entries, [], '對手爆發不外洩');
  assert.match(opp.hiddenText, /保密/);
  assert.deepEqual(burstPeekPlan({ mine: true, spectator: true, count: 1,
    cards: [{ cardId: 'B1' }] }).entries, [], '觀戰不外洩');

  const load = (f) => JSON.parse(readFileSync(new URL(`../../shared/data/${f}`, import.meta.url), 'utf8'));
  const starters = load('starters.json').starters;
  const db = createCardDatabase({ cardsData: load('cards.json'), setsData: load('sets.json'),
    banlistData: load('banlist.json'), symbolsData: load('symbols.json') });
  const g = new Game([starters[0], starters[1]], db); g.start();
  g.players[0].burstZone.push({ uid: 'test-burst', cardId: starters[0].main[0] });
  const own = g.getState(0);
  assert.equal(own.players[0].burstZoneCards.length, 1, '本人看得到自己埋伏卡');
  assert.deepEqual(own.players[1].burstZoneCards, []);
  const foe = g.getState(1);
  assert.deepEqual(foe.players[0].burstZoneCards, [], '對手看不到');
  assert.equal(foe.players[0].burstZoneCount, 1, '張數仍公開');
  const masked = maskStateForSpectator(own);
  assert.deepEqual(masked.players[0].burstZoneCards, [], '觀戰剝除');
  assert.match(playUI, /openBurstPeek/, '爆發區點開接線');
  assert.match(playUI, /data-burst-owner/, '爆發區可點');
  ok('點爆發區看自己埋伏卡');
}
// 3. 效果移除核心致消滅：只認效果歸因、手動消滅不重複跳
{
  const n = effectVanishNoticePlan({ viewer: 0, entries: [
    { type: 'effect', action: 'coreRemove', cardId: 'M1' },
    { type: 'vanish', player: 0, cardId: 'S1', cardName: '測試龍' },
  ] });
  assert.equal(n.count, 1);
  assert.match(n.notices[0].text, /你的「測試龍」核心被效果移除、低於 Lv1 維持而消滅/);
  const manual = effectVanishNoticePlan({ viewer: 0, entries: [
    { type: 'vanish', player: 0, cardId: 'S1', cardName: '測試龍' }] });
  assert.equal(manual.count, 0, '手動移動已確認不重複提示');
  const foe = effectVanishNoticePlan({ viewer: 0, entries: [
    { type: 'effect', action: 'coreMove' },
    { type: 'vanish', player: 1, cardName: '對手獸' }] });
  assert.match(foe.notices[0].text, /對手的「對手獸」/);
  assert.match(playUI, /effectVanishNoticePlan/, '提示接線');
  ok('效果移除核心致消滅提示');
}
// 4. 直式魔法/爆發放大卡：vw 封頂、不溢出、不蓋決定按鈕
{
  for (const [w, h] of [[390, 844], [360, 640], [540, 1171], [320, 640]]) {
    const a = magicBurstZoomPortraitAudit({ width: w, height: h });
    assert.equal(a.portrait, true);
    assert.ok(a.fitsWidth, `${w} 寬不溢出`);
    assert.ok(a.cardW <= Math.floor(w * 0.44) + 1);
    assert.equal(a.coversDecisionButtons, false);
    assert.equal(a.pointerEventsNone, true);
    assert.ok(a.heightShare < 0.55, '不蓋滿直式畫面');
  }
  assert.match(css, /@media \(orientation: portrait\) \{[^}]*\.card-reveal-fx \{ width: min\(240px, 62vw\)/s);
  assert.match(css, /\.card-reveal-card \{ width: min\(168px, 44vw\)/);
  ok('直式魔法/爆發放大卡');
}
// 5. 版號
{
  const pwa = readFileSync(new URL('../../client/js/pwa.js', import.meta.url), 'utf8');
  const sw = readFileSync(new URL('../../client/sw.js', import.meta.url), 'utf8');
  assert.match(pwa, /v113-improvements111/);
  assert.match(sw, /bs-shell-v113/);
  ok('版號 v91');
}
console.log(`test-improvements89-ui: ${groups} groups passed`);
