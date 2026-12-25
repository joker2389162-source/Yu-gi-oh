// 批次88：魔法發動、爆發翻開、直式爆發/棄牌區、回合橫幅。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  magicCastPlan, burstRevealPlan, turnBannerPlan, burstTrashPortraitAudit,
  coreVanishWarningPlan,
} from '../../client/js/batch73Ux.js';

let groups = 0;
const ok = (name) => { groups++; console.log(`ok ${groups} - ${name}`); };
const playUI = readFileSync(new URL('../../client/js/playUI.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../../client/css/style.css', import.meta.url), 'utf8');

// 1. 魔法：放大、效果標籤去重封頂、無動作退卡文摘要、不擋操作
{
  const m = magicCastPlan({ cardId: 'X1', cardName: '測試魔法', owner: 'opp',
    effectActions: ['破壞', '破壞', '抽牌', '疲勞', '回復', '生命傷害'] });
  assert.equal(m.show, true);
  assert.match(m.title, /魔法發動・測試魔法/);
  assert.deepEqual(m.labels, ['破壞', '抽牌', '疲勞', '回復']);
  assert.equal(m.pointerEventsNone, true);
  const fallback = magicCastPlan({ cardId: 'X2', cardName: '摘要魔法',
    effectText: '【フラッシュ】相手のスピリット1体を破壊する。'.repeat(4) });
  assert.ok(fallback.labels[0].endsWith('…'));
  assert.equal(magicCastPlan({}).show, false);
  assert.match(playUI, /play-magic/, '魔法 log 接線');
  assert.match(css, /@keyframes card-reveal-pop/);
  assert.match(css, /\.card-reveal-fx \{[^}]*pointer-events: none/);
  ok('魔法發動視覺');
}
// 2. 爆發：設置只卡背不揭露、發動翻面＋卡名標籤
{
  const set = burstRevealPlan({ cardId: 'B1', cardName: '秘密爆發', phase: 'set' });
  assert.equal(set.faceDown, true);
  assert.doesNotMatch(set.title, /秘密爆發/, '設置不揭露卡名');
  const act = burstRevealPlan({ cardId: 'B1', cardName: '秘密爆發',
    effectActions: ['破壞', '抽牌'] });
  assert.equal(act.flip, true);
  assert.match(act.title, /爆發翻開・秘密爆發/);
  assert.deepEqual(act.labels, ['破壞', '抽牌']);
  assert.match(playUI, /activate-burst/, '爆發 log 接線');
  assert.match(playUI, /set-burst/, '設置 log 接線');
  assert.match(css, /@keyframes burst-flip/);
  ok('爆發翻開視覺');
}
// 3. 直式爆發/棄牌區：獨立格、張數、看內容 44、不溢出
{
  for (const [w, h] of [[390, 844], [360, 640], [540, 1171]]) {
    const a = burstTrashPortraitAudit({ width: w, height: h, burstCount: 2, trashCount: 17 });
    assert.equal(a.burstSeparateZone, true);
    assert.equal(a.burstFaceDown, true);
    assert.equal(a.burstLabel, '爆發 2');
    assert.equal(a.trashLabel, '棄牌 17');
    assert.equal(a.trashViewPx, 44);
    assert.ok(a.noOverflow && a.countReadable);
  }
  assert.equal(burstTrashPortraitAudit({ width: 360, height: 640 }).labelsShort, true);
  assert.match(playUI, /bf-burst/, '爆發區格接線');
  assert.match(css, /\.battlefield--portrait \.bf-burst/);
  assert.match(css, /bf-trash \.trash-view-btn \{ min-height: 44px/);
  ok('直式爆發區/棄牌區');
}
// 4. 回合橫幅：換人才跳、同回合步驟不跳、勝負後不跳
{
  const mine = turnBannerPlan({ prev: { activePlayerIndex: 1, turnNumber: 4 },
    next: { activePlayerIndex: 0, turnNumber: 5, winner: null }, viewer: 0 });
  assert.equal(mine.show, true);
  assert.match(mine.title, /你的回合/);
  assert.match(mine.subtitle, /第 5 回合/);
  const opp = turnBannerPlan({ prev: { activePlayerIndex: 0, turnNumber: 5 },
    next: { activePlayerIndex: 1, turnNumber: 6, winner: null }, viewer: 0 });
  assert.match(opp.title, /對手回合/);
  assert.equal(turnBannerPlan({ prev: { activePlayerIndex: 0, turnNumber: 5 },
    next: { activePlayerIndex: 0, turnNumber: 5, winner: null }, viewer: 0 }).show, false);
  assert.equal(turnBannerPlan({ prev: { activePlayerIndex: 0, turnNumber: 5 },
    next: { activePlayerIndex: 1, turnNumber: 6, winner: 0 }, viewer: 0 }).show, false);
  assert.equal(turnBannerPlan({ next: { activePlayerIndex: 1 } }).show, false);
  assert.match(css, /\.turn-banner-fx \{[^}]*pointer-events: none/);
  assert.match(css, /prefers-reduced-motion[\s\S]*turn-banner-fx/);
  ok('回合切換橫幅');
}
// 5. P0 核心低於 Lv1 維持：確認文案、即時標示、三路徑接線
{
  const zero = coreVanishWarningPlan({ cores: 1, minCores: 1, cardName: '測試精靈' });
  assert.equal(zero.willVanish, true);
  assert.equal(zero.next, 0);
  assert.match(zero.statusText, /Lv1 維持 ◆1・目前 ◆1・移1顆後 ◆0（會消滅！）/);
  assert.match(zero.confirmText, /核心不足 Lv1 維持.*會消滅進入棄牌區，確定要移動嗎？/);
  const below = coreVanishWarningPlan({ cores: 2, minCores: 2, cardName: '高維持' });
  assert.equal(below.willVanish, true, '不足維持（非歸零）也要警告');
  const safe = coreVanishWarningPlan({ cores: 3, minCores: 1 });
  assert.equal(safe.willVanish, false);
  assert.equal(safe.confirmText, '');
  assert.match(playUI, /guardCoreVanish/, '共用確認接線（批次89 自製對話框）');
  assert.match(playUI, /fc-core-maintain/, '維持數即時標示');
  assert.match(playUI, /core-minimum-badge/, '維持下限徽章');
  assert.ok((playUI.match(/vanishAttrs/g) || []).length >= 4, '移回/搬移/魂核三路徑都帶警告');
  assert.match(css, /fc-core-maintain--vanish/);
  ok('P0 核心低於 Lv1 維持警告');
}
// 6. 版號
{
  const pwa = readFileSync(new URL('../../client/js/pwa.js', import.meta.url), 'utf8');
  const sw = readFileSync(new URL('../../client/sw.js', import.meta.url), 'utf8');
  assert.match(pwa, /v103-improvements101/);
  assert.match(sw, /bs-shell-v103/);
  ok('版號 v90');
}
console.log(`test-improvements88-ui: ${groups} groups passed`);
