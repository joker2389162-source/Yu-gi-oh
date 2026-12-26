// 批次84：核心放置飛行/落點回饋、疲勞整卡旋轉選項評估、
// 直式場地四角區複查、生命核心受傷動畫。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import {
  coreFlightPlan, coreFlightGeometry, lifeHitPlan,
  EXHAUST_STYLES, exhaustStylePlan, portraitCornerAudit,
} from '../../client/js/batch73Ux.js';
import { sanitizeAccessibility, applyAccessibility } from '../../client/js/accessibility.js';
import { SETTINGS_GROUPS, settingsSummary } from '../../client/js/settingsPanel.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v114-improvements112');
assert.match(read('client/sw.js'), /bs-shell-v114/);
ok('版本號 v114-improvements112＋SW v86');
const css = read('client/css/style.css');
const playUI = read('client/js/playUI.js');
const portrait = [[390, 844], [360, 640], [540, 1171], [320, 640]];
const landscape = [[844, 390], [1440, 900]];
{
  // 核心飛行計畫：起訖/魂核/落點
  assert.deepEqual(
    (({ from, to, soul, fly }) => ({ from, to, soul, fly }))(coreFlightPlan('attach', { uid: 'u1' })),
    { from: 'reserve', to: 'u1', soul: false, fly: true });
  assert.equal(coreFlightPlan('detach', { uid: 'u1' }).to, 'reserve');
  assert.equal(coreFlightPlan('move', { uid: 'u1', targetUid: 'u2' }).from, 'u1');
  assert.equal(coreFlightPlan('move', { uid: 'u1', targetUid: 'u2' }).to, 'u2');
  assert.equal(coreFlightPlan('soul-attach', { uid: 'u1' }).soul, true);
  assert.match(coreFlightPlan('soul-detach', { uid: 'u1' }).pipClass, /core-pip--soul/);
  assert.equal(coreFlightPlan('kourin', { uid: 'u1' }).fly, true); // 批次86 煌臨消耗飛行
  assert.equal(coreFlightPlan('kourin', { uid: 'u1' }).to, 'u1');
  assert.equal(coreFlightPlan('attach', {}), null);
  assert.equal(coreFlightPlan('bogus', {}), null);
  const geo = coreFlightGeometry(
    { left: 10, top: 700, width: 80, height: 36 },
    { left: 150, top: 400, width: 90, height: 120 });
  assert.ok(geo.worthFlying && geo.mid.y < (geo.from.y + geo.to.y) / 2);
  assert.equal(coreFlightGeometry(null, { left: 0, top: 0 }), null);
  assert.equal(coreFlightGeometry(
    { left: 0, top: 0, width: 10, height: 10 },
    { left: 4, top: 4, width: 10, height: 10 }).worthFlying, false);
  // 接線：操作記位置、render 後播、動畫關閉不播、過期不補播
  assert.match(playUI, /pendingCoreFlight = \{ \.\.\.flight, at: Date\.now\(\)/);
  assert.equal((playUI.match(/spawnCoreFlight\(\);/g) || []).length, 2);
  assert.match(playUI, /Date\.now\(\) - f\.at > 2500/);
  assert.match(playUI, /prefersReducedMotion\(\) \|\| loadAccessibility\(\)\.animSpeed === 'off'/);
  assert.match(playUI, /pip\.animate\(/);
  assert.match(css, /\.core-flight-pip \{[^}]*position: fixed;[^}]*pointer-events: none;/);
  assert.match(css, /@keyframes core-landed-pulse/);
  ok('核心放置飛行/落點回饋');
}
{
  // 疲勞樣式：預設卡圖橫置名稱可讀、整卡/只變暗可選
  assert.equal(exhaustStylePlan('card').rotateCard, true);
  assert.equal(exhaustStylePlan('dim').rotateArt, false);
  assert.equal(exhaustStylePlan('bogus').key, 'art');
  assert.ok(Object.values(EXHAUST_STYLES).every((s) => s.badgesReadable));
  assert.equal(sanitizeAccessibility({}).exhaustStyle, 'art');
  assert.equal(sanitizeAccessibility({ exhaustStyle: 'card' }).exhaustStyle, 'card');
  assert.equal(sanitizeAccessibility({ exhaustStyle: 'x' }).exhaustStyle, 'art');
  const doc = { documentElement: { dataset: {}, style: { setProperty() {} } } };
  applyAccessibility({ exhaustStyle: 'dim' }, doc);
  assert.equal(doc.documentElement.dataset.exhaustStyle, 'dim');
  const item = SETTINGS_GROUPS.flatMap((g) => g.items).find((i) => i.id === 'exhaustStyle');
  assert.ok(item && item.options.length === 3);
  assert.match(settingsSummary({ exhaustStyle: 'card' }), /疲勞 整卡橫置/);
  assert.match(read('client/index.html'), /id="settings-exhaust-style"/);
  assert.match(read('client/js/app.js'), /settings-exhaust-style/);
  // 整卡旋轉時名稱/徽章/逐顆反向補正、只變暗不旋轉
  assert.match(css, /html\[data-exhaust-style="card"\][^{]*\.field-card--exhausted \{\s*\n?\s*transform: rotate\(90deg\)/);
  assert.match(css, /data-exhaust-style="card"\][\s\S]{0,400}rotate\(-90deg\)/);
  assert.match(css, /html\[data-exhaust-style="dim"\][^{]*\.bs-card-art \{\s*\n?\s*transform: none;/);
  ok('疲勞整卡旋轉選項（預設名稱可讀）');
}
{
  // 直式四角區：儲備逐顆限寬縮小裁逐顆不裁數字、浮字不撐高
  for (const [w, h] of portrait) {
    const a = portraitCornerAudit({ width: w, height: h });
    assert.ok(a.noHorizontalOverflow && a.tappable && a.numbersKept, `${w}x${h}`);
    assert.ok(a.barH === 36 && a.reservePipsMaxW <= 58);
    assert.ok(a.reserveSoulPipPx > a.reservePipPx);
  }
  for (const [w, h] of landscape)
    assert.ok(portraitCornerAudit({ width: w, height: h }).noHorizontalOverflow);
  assert.match(css, /\.battlefield--portrait \.bf-reserve-pips \{\s*\n?\s*flex: 0 1 auto; max-width: 58px; overflow: hidden;/);
  assert.match(css, /\.battlefield--portrait \.bf-reserve-pips \.core-pip \{ width: 8px;/);
  assert.match(css, /\.battlefield--portrait \.bf-life \{ overflow: visible; \}/);
  ok('直式場地四角區複查');
}
{
  // 生命受傷：多顆同時碎裂、-N 浮字、區震動；回復 +N
  assert.deepEqual(lifeHitPlan({ life: 3, delta: -2 }).shatter, [3, 4]);
  assert.equal(lifeHitPlan({ life: 3, delta: -2 }).floatText, '-2');
  assert.equal(lifeHitPlan({ life: 0, delta: -3 }).shatter.length, 3);
  assert.equal(lifeHitPlan({ life: 4, delta: 1 }).floatText, '+1');
  assert.equal(lifeHitPlan({ life: 4, delta: 1 }).shatter.length, 0);
  assert.equal(lifeHitPlan({ life: 4, delta: 0 }).hit, false);
  assert.match(playUI, /plan\.shatter\.includes\(i\)/);
  assert.match(playUI, /plan\.floatText/);
  assert.match(css, /@keyframes bf-life-float-up/);
  assert.match(css, /@keyframes bf-life-shake/);
  assert.match(css, /\.bf-life-float--hit \{ color: #ff8a80; \}/);
  assert.match(css, /html\[data-anim-speed="off"\] \.bf-life-float/);
  ok('生命核心受傷動畫');
}
console.log(`test-improvements84-ui: ${n} groups passed`);
