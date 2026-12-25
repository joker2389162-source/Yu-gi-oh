// 批次91：儲備區點看說明、牌庫區點看剩餘/說明、
// 直式生命/棄牌說明面板複查、棄牌巢狀按鈕無障礙修正。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  reserveZoneInfoPlan, deckZoneInfoPlan,
  zoneInfoPortraitAudit, trashNestedButtonAudit,
} from '../../client/js/batch73Ux.js';

let groups = 0;
const ok = (name) => { groups++; console.log(`ok ${groups} - ${name}`); };
const playUI = readFileSync(new URL('../../client/js/playUI.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../../client/css/style.css', import.meta.url), 'utf8');

// 1. 儲備區點看說明（用途/魂核/歸零消滅警告）
{
  const info = reserveZoneInfoPlan({ mine: true, reserve: 4, soulLocation: 'reserve' });
  assert.match(info.title, /你的可用核心（儲備 4：一般 3＋魂 1）/);
  assert.ok(info.lines.some((l) => /出牌付費從這裡扣/.test(l)));
  assert.ok(info.lines.some((l) => /低於 Lv1 維持數.*消滅/.test(l)), '歸零消滅先講清楚');
  assert.ok(info.lines.some((l) => /紅色大顆是魂核心/.test(l)));
  const onField = reserveZoneInfoPlan({ mine: false, reserve: 2, soulLocation: 'field', holderName: '測試龍' });
  assert.match(onField.title, /對手的可用核心（儲備 2：一般 2）/);
  assert.ok(onField.lines.some((l) => /魂核心不在儲備.*「測試龍」身上/.test(l)));
  assert.match(reserveZoneInfoPlan({ mine: true, reserve: 0, soulLocation: 'field' }).hintText, /儲備是 0/);
  assert.match(playUI, /data-reserve-owner/, '儲備整區可點');
  assert.match(playUI, /openReserveInfo\(el\.dataset\.reserveOwner\)/);
  assert.match(css, /\.bf-reserve\[data-reserve-owner\]/);
  ok('儲備區點看說明');
}
// 2. 牌庫區點看剩餘/說明（內容保密、歸零判負時機）
{
  const info = deckZoneInfoPlan({ mine: true, count: 23 });
  assert.match(info.title, /你的牌庫（剩 23 張）/);
  assert.equal(info.contentsSecret, true);
  assert.ok(info.lines.some((l) => /內容與順序保密/.test(l)));
  assert.ok(info.lines.some((l) => /開始步驟判定敗北/.test(l)));
  assert.match(deckZoneInfoPlan({ mine: true, count: 3 }).hintText, /只剩 3 張/);
  assert.match(deckZoneInfoPlan({ mine: false, count: 0 }).hintText, /牌庫已空/);
  assert.match(playUI, /data-deck-owner/, '牌庫整區可點');
  assert.match(playUI, /openDeckInfo\(el\.dataset\.deckOwner\)/);
  assert.match(css, /\.bf-deck\[data-deck-owner\]/);
  ok('牌庫區點看剩餘/說明');
}
// 3. 直式生命/棄牌說明面板複查
{
  for (const [w, h] of [[390, 844], [360, 640], [540, 1171], [320, 640]]) {
    const a = zoneInfoPortraitAudit({ width: w, height: h });
    assert.equal(a.portrait, true);
    assert.ok(a.fitsWidth, `${w} 不溢出`);
    assert.ok(a.panelW <= Math.floor(w * 0.92) + 1);
    assert.ok(a.closeButtonH >= 52);
    assert.ok(a.cardButtonH >= 48);
    assert.equal(a.listFontPx, 16);
    assert.equal(a.bottomAligned, true);
    assert.deepEqual(a.panels, ['life', 'trash', 'reserve', 'deck']);
  }
  assert.match(css, /\.zone-info-panel, \.life-info-panel, \.trash-view-panel \{\s*max-width: 92vw; width: 92vw/);
  assert.match(css, /\.zone-info-close, \.life-info-close, \.trash-view-close \{\s*width: 100%; min-height: 52px/);
  ok('直式生命/棄牌說明面板');
}
// 4. 棄牌巢狀按鈕無障礙修正（單一 tab 停靠點）
{
  const a = trashNestedButtonAudit({});
  assert.equal(a.innerInteractive, false);
  assert.equal(a.innerTag, 'span');
  assert.equal(a.tabStops, 1);
  assert.doesNotMatch(playUI, /trash-view-btn" aria-hidden="true">看內容/,
    '批次92 區域盒精簡拿掉看內容字，整區可點');
  assert.doesNotMatch(playUI, /<button type="button" class="trash-view-btn"/);
  assert.doesNotMatch(playUI, /querySelectorAll\('\.trash-view-btn'\)/,
    '不再綁內層按鈕 handler，整區 handler 處理');
  assert.match(playUI, /data-trash-owner="\$\{owner\}" role="button" tabindex="0"/);
  assert.match(css, /\.battlefield--portrait \.bf-trash \.trash-view-btn \{ pointer-events: none; \}/);
  ok('棄牌巢狀按鈕無障礙修正');
}
// 5. 場地視覺大改（截圖對照：石紋/金框/水晶晶核/紅魂核/Lv金字）
{
  assert.match(css, /批次91 P0 場地視覺大改/);
  assert.match(css, /\.bf-half::before, \.bf-half::after \{ background: transparent; clip-path: none; \}/,
    '拿掉灰色梯形墊');
  assert.match(css, /\.bf-zone \{[^}]*border: 1px solid rgba\(201,162,75,\.75\)/,
    '四角金框區域盒');
  assert.match(css, /\.core-pip, \.bf-crystal \{[^}]*#8fd8ff/,
    '淺藍多面體水晶晶核');
  assert.match(css, /\.core-pip--soul, \.bf-soul-core \{[^}]*#e63a2e/,
    '魂核心紅色大顆');
  assert.match(css, /\.battlefield \.field-card \.fc-core-pips \{[^}]*position: absolute/,
    '晶核直接放卡圖上');
  assert.match(css, /\.battlefield \.fc-badges \{[^}]*background: none/,
    '拿掉卡內 BP 黑條');
  assert.match(css, /\.battlefield--portrait \.bf-corner \{[^}]*flex-direction: column/,
    '直式左右金框直欄非資訊條');
  assert.match(css, /\.battlefield--portrait \.bf-zone \{[^}]*overflow: visible/,
    '直式數字不截斷');
  assert.match(playUI, /bf-opp-handbacks/, '對手手牌卡背在上方');
  assert.match(playUI, /bf-label bf-label-en">Reserve</);
  assert.match(playUI, /bf-label bf-label-en">Life/);
  const { fieldBadgeText } = await import('../../client/js/batch52Ux.js');
  assert.equal(fieldBadgeText({ type: 'spirit', bpLevels: [{ lv: 1, cores: 1 }, { lv: 2, cores: 3 }] },
    { bp: 7000, cores: [1, 1, 1] }).main, 'Lv2 7000', 'Lv/BP 金字格式');
  assert.match(css, /body\.in-battle \.pwa-banner-btn \{ display: none; \}/,
    '對局中不常駐新版橫幅');
  assert.match(css, /\.battlefield \.flash-box, \.battlefield \.combat-box \{[^}]*max-height: 36dvh/,
    'Flash/攔截面板限高半透明');
  ok('場地視覺大改');
}
// 6. 版號
{
  const pwa = readFileSync(new URL('../../client/js/pwa.js', import.meta.url), 'utf8');
  const sw = readFileSync(new URL('../../client/sw.js', import.meta.url), 'utf8');
  assert.match(pwa, /v110-improvements108/);
  assert.match(sw, /bs-shell-v110/);
  ok('版號 v93');
}
console.log(`test-improvements91-ui: ${groups} groups passed`);
