// 批次127（2027-01-01 22:00 定時實測 v128 摩擦）
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const css = read('../../client/css/style.css');
const playUI = read('../../client/js/playUI.js');
assert.match(read('../../client/js/pwa.js'), /v129-improvements127/);
assert.match(read('../../client/sw.js'), /bs-shell-v129/);

const { avatarFramePlan97, decisionToastGate127, exhaustedChipAnchor127,
  flashToggleClearance127, decisionFieldShift127, DECISION_TOAST_KINDS127 } =
  await import('../../client/js/batch73Ux.js');

// 1) 疲勞卡黑底：槽高＝卡圖高（名牌/徽章絕對定位疊回卡圖內）、
//    不灰階不半透明、疲勞隱藏 DOM 卡名列、選取框貼橫置足跡
assert.match(css, /\.battlefield \.fc-name\{position:absolute;left:0;right:0;bottom:18px/);
assert.match(css, /\.battlefield \.fc-badges\{position:absolute;left:0;right:0;bottom:0;height:18px/);
assert.match(css, /\.battlefield \.field-card--exhausted\{opacity:1\}/);
assert.match(css, /\.battlefield \.field-card--exhausted \.bs-card-art\{filter:none\}/);
assert.match(css, /\.battlefield \.field-card--exhausted \.fc-name\{display:none\}/);
assert.match(css, /pixi-on \.field-card--exhausted:is\(\.field-card--selectable,[\s\S]*?::after\{\s*content:"";position:absolute;left:50%;top:50%;width:95%;height:48\.7%/);
const anchor = exhaustedChipAnchor127({ slotW: 100 });
assert.ok(Math.abs(anchor.footprintWidthPct - 95) < 0.1, '足跡寬 95% 槽寬');
assert.ok(Math.abs(anchor.footprintHeightPct - 48.7) < 0.1, '足跡高 48.7% 槽高');
assert.ok(Math.abs(anchor.chipTopPct - 25.7) < 0.1, '晶片錨足跡上緣 25.7%');
assert.ok(Math.abs(anchor.expandedTopPct - 74.3) < 0.1, '展開面板錨足跡下緣 74.3%');
// Pixi 足跡幾何與 CSS 框一致（同一 0.68 縮放）
const { planPixiCards, exhaustedFootprint } =
  await import('../../client/js/pixiField.js');
const [plan] = planPixiCards([{ uid: 'a',
  inst: { uid: 'a', exhausted: true, cores: [1], lv: 1, bp: 1000 },
  card: { id: 'BS01-001', nameZh: '測試' }, layoutW: 100, layoutH: 140,
  rect: { x: 0, y: 0, width: 100, height: 140 } }]);
const fp = exhaustedFootprint(plan);
assert.ok(Math.abs(fp.width / plan.w * 100 - anchor.frameWidthPct) < 0.5,
  'CSS 選取框寬與 Pixi 足跡一致');
assert.ok(Math.abs(fp.height / plan.h * 100 - anchor.frameHeightPct) < 0.5,
  'CSS 選取框高與 Pixi 足跡一致');

// 2) toast 不蓋決策面板：body 浮層閘門＋CSS 全藏＋上限兩條
for (const kind of DECISION_TOAST_KINDS127) {
  assert.equal(decisionToastGate127({ hasDecision: true, kind }).show, false, kind);
  assert.equal(decisionToastGate127({ hasDecision: false, kind }).show, true, kind);
}
assert.equal(decisionToastGate127({ hasDecision: true, kind: 'opp-effect-corner' })
  .maxSimultaneous, 2);
assert.match(css, /body:has\(\.battlefield \.flash-box[\s\S]*?:is\(\.opp-effect-corner,\.add-card-toast\)\{\s*display:none\}/);
assert.match(css, /> :is\(\.conn-banner,\.recovery-hint\)\{\s*display:none\}/);
assert.match(playUI, /decisionToastGate127\(\{ hasDecision: hasDecisionPanel/);
// 既有同時最多兩條規則仍在
assert.match(css, /bf-topstack:has\(\.effect-log\) \.bf-automsg\{display:none\}/);

// 3) ☰ 不壓 Flash pill：桌面/一般橫式 toggle 清空選單鈕、直式在選單列上方
for (const width of [1536, 1280, 1024, 844]) {
  const c = flashToggleClearance127({ width, portrait: false });
  assert.ok(c.clearsMenu && c.gapPx >= 8, `landscape ${width} gap=${c.gapPx}`);
}
const cp = flashToggleClearance127({ width: 390, portrait: true });
assert.ok(cp.portraitToggleBottomPx >=
  cp.portraitMenuBottomPx + cp.portraitMenuHeightPx + 8, '直式 toggle 在選單列上方');
assert.match(css, /\.bf-flash-toggle\{\s*right:calc\(232px \+ env\(safe-area-inset-right\)\)\}/);
assert.match(css, /\.battlefield--portrait \.bf-flash-toggle\{[\s\S]*?bottom:calc\(212px/);

// 4) 名牌完整名字＋生命、橫幅不蓋名牌
const opp = avatarFramePlan97({ side: 'opp', name: '對手', life: 4, active: true });
assert.equal(opp.displayName, '對手');
assert.equal(opp.life, 4);
assert.ok(opp.widthPx >= 132 && opp.widthPx <= 230);
const long = avatarFramePlan97({ side: 'opp', name: '很長很長的對手名字測試', life: 5 });
assert.equal(long.displayName, '很長很長的對手名字測試');
assert.ok(long.widthPx <= 230 && long.fontSizePx === 14, '長名縮字不溢出');
assert.match(playUI, /bf-avatar-name" aria-hidden="true">\$\{escHtml\(ao\.displayName\)\}/);
assert.match(css, /\.bf-avatar-name\{font-size:17px/);
assert.match(css, /\.turn-banner-fx\{top:calc\(6px[\s\S]*?left:calc\(50% - 112px\);transform:translateX\(-100%\)/);
assert.match(css, /@media \(orientation:portrait\)\{[\s\S]*?\.turn-banner-fx\{left:8px;transform:none;\s*top:calc\(62px/);

// 5) 決策面板不遮對手最右精靈：1536 寬 5–7 隻完整露出、
//    窄橫式 1024 寬 5 隻至少半張可見
for (const oppCount of [5, 6, 7]) {
  const s = decisionFieldShift127({ width: 1536, height: 743, oppCount });
  assert.ok(s.clearsPanel, `1536 count=${oppCount} rightmost=${s.rightmostPx} panelLeft=${s.panelLeft}`);
}
const narrow = decisionFieldShift127({ width: 1024, height: 600, oppCount: 5 });
assert.ok(narrow.rightmostVisiblePx >= narrow.cardW / 2,
  `1024 count=5 visible=${narrow.rightmostVisiblePx}/${narrow.cardW}`);
assert.match(css, /bf-half--opp \.field\[data-field-count="5"\]\{\s*padding-right:calc\(6% \+ clamp\(220px,22vw,260px\)\)\}/);
assert.match(css, /bf-half--opp \.field\[data-field-count="7"\] \.field-card\{width:92px\}/);

// 6) 核心晶片錨足跡（Pixi 路徑貼上緣右角、非 Pixi 反向補正直立）
assert.match(css, /pixi-on \.field-card--exhausted \.fc-core-controls--collapsed\{\s*left:auto;right:-6px;top:calc\(25\.7% - 22px\)/);
assert.match(css, /\.field-card--exhausted \.fc-core-controls--collapsed\{\s*left:calc\(16% - 32px\);right:auto;top:calc\(16% - 22px\);bottom:auto;\s*transform:rotate\(-90deg\)\}/);
assert.match(css, /pixi-on \.field-card--exhausted\s*\.fc-core-controls:not\(\.fc-core-controls--collapsed\)\{\s*top:calc\(74\.3% \+ 6px\)/);
console.log('test-improvements127-ui ok');
