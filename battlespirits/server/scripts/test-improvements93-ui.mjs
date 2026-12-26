// 批次93：效果卡文上色、對方發動貼角落、演出每場一次、
// 符號/Trash 常駐計數、步驟列常駐高亮（參考清單 P1）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  effectTextSegments, opponentEffectCornerPlan, revealFxGatePlan,
  symbolTrashCountPlan, stepRailPlan,
} from '../../client/js/batch73Ux.js';
import { sanitizeAccessibility } from '../../client/js/accessibility.js';
import { settingsSummary } from '../../client/js/settingsPanel.js';

let groups = 0;
const ok = (name) => { groups++; console.log(`ok ${groups} - ${name}`); };
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const playUI = read('../../client/js/playUI.js');
const css = read('../../client/css/style.css');
const index = read('../../client/index.html');

// 1. 可發動效果卡文上色：時機吻合才標 active，不確定不亂標
{
  const text = '［Lv1］『自己的回合』【啟動：Flash】抽1張。\t［Lv2］『自己的攻擊步驟』BP+1000。\t常時效果。';
  const flash = effectTextSegments(text, { isFlashPriority: true, isMyTurn: true });
  assert.equal(flash.segments.length, 3);
  assert.equal(flash.segments[0].active, true);
  assert.match(flash.segments[0].label, /現在可用・Flash/);
  assert.equal(flash.segments[1].active, false, '攻擊段在 Flash 時機不標');
  assert.equal(flash.segments[2].active, false, '常時段不亂標');
  const atk = effectTextSegments(text, { isMyAttackStep: true });
  assert.equal(atk.segments[1].active, true);
  assert.equal(effectTextSegments('', {}).segments.length, 0);
  assert.match(playUI, /effectTextSegments\(card\.textZh/);
  assert.match(css, /\.effect-seg--active \{/);
  ok('可發動效果卡文上色');
}
// 2. 對方發動段落貼角落：只抽對方、同卡去重、上限2
{
  const plan = opponentEffectCornerPlan([
    { type: 'effect', player: 1, cardId: 'A', action: 'destroy' },
    { type: 'effect', player: 1, cardId: 'A', action: 'draw' },
    { type: 'effect', player: 0, cardId: 'B', action: 'draw' },
    { type: 'effect', player: 1, cardId: 'C', action: 'mill' },
    { type: 'effect', player: 1, cardId: 'D', action: 'mill' },
  ], 0, (id) => `卡${id}`);
  assert.equal(plan.show, true);
  assert.deepEqual(plan.items.map((i) => i.cardId), ['A', 'C']);
  assert.equal(plan.corner, 'tr');
  assert.equal(opponentEffectCornerPlan([], 0).show, false);
  assert.match(playUI, /opp-effect-corner/);
  assert.match(css, /\.opp-effect-corner \{[^}]*pointer-events: none;/);
  ok('對方發動段落貼角落');
}
// 3. 演出每場只播一次分級
{
  const seen = new Set(['magic:X']);
  assert.equal(revealFxGatePlan({ mode: 'always', seen, key: 'magic:X' }).play, true);
  assert.equal(revealFxGatePlan({ mode: 'once', seen, key: 'magic:X' }).play, false);
  const first = revealFxGatePlan({ mode: 'once', seen, key: 'magic:Y' });
  assert.equal(first.play, true); assert.equal(first.markSeen, true);
  assert.equal(revealFxGatePlan({ mode: 'off', seen, key: 'magic:Y' }).play, false);
  assert.equal(revealFxGatePlan({ mode: 'bad', seen, key: 'k' }).mode, 'always');
  assert.equal(sanitizeAccessibility({ revealFx: 'once' }).revealFx, 'once');
  assert.equal(sanitizeAccessibility({}).revealFx, 'always');
  assert.match(settingsSummary({ revealFx: 'once' }), /大演出 每場一次/);
  assert.match(index, /id="settings-reveal-fx"/);
  assert.match(playUI, /revealFxSeen\.clear\(\)/, '換場重置每場一次');
  ok('演出每場只播一次分級');
}
// 4. 符號數/Trash 核心常駐小計數
{
  const plan = symbolTrashCountPlan({
    field: [
      { symbolCount: 2, bravedSymbols: [1] },
      { symbolCount: 1 },
      { symbolCount: 3, standby: true },
    ], coreTrash: 4 });
  assert.equal(plan.symbols, 4, 'standby 不計、合體符號計入');
  assert.equal(plan.trashCores, 4);
  assert.equal(plan.chipText, '◇4・付4');
  assert.match(playUI, /symbolTrashCountPlan\(\{ field:/);
  assert.match(css, /\.bf-symbol-chip \{/);
  ok('符號/Trash 常駐小計數');
}
// 5. 步驟列常駐高亮：永恆無主要2、當前高亮、已過變暗
{
  const rail = stepRailPlan({ step: 'attack', format: 'standard', turnNumber: 3 });
  assert.equal(rail.steps.length, 8);
  assert.equal(rail.steps.find((s) => s.id === 'attack').state, 'current');
  assert.equal(rail.steps.find((s) => s.id === 'main').state, 'done');
  assert.equal(rail.steps.find((s) => s.id === 'end').state, 'todo');
  const eternal = stepRailPlan({ step: 'main', format: 'eternal', turnNumber: 2 });
  assert.equal(eternal.steps.length, 7, '永恆賽不列第二主要');
  assert.ok(!eternal.steps.some((s) => s.id === 'main2'));
  const first = stepRailPlan({ step: 'main', format: 'standard', turnNumber: 1 });
  assert.equal(first.steps.find((s) => s.id === 'core').state, 'skipped');
  assert.match(playUI, /stepRailPlan\(\{ step: state\.step/);
  assert.match(css, /\.bf-step-rail-item--current \{/);
  assert.match(css, /\.bf-step-rail \{[^}]*pointer-events: none;/);
  ok('步驟列常駐高亮');
}
// 6. 版號與四版面幾何（稽核，非實測）
{
  assert.match(read('../../client/js/pwa.js'), /v114-improvements112/);
  assert.match(read('../../client/sw.js'), /bs-shell-v114/);
  // 直式步驟列橫列在手牌上方、字級縮小不溢出；橫式左緣直列
  assert.match(css, /battlefield--portrait \.bf-step-rail \{[\s\S]{0,200}flex-direction: row;/);
  assert.match(css, /\.bf-step-rail \{[\s\S]{0,160}flex-direction: column;/);
  assert.match(css, /@media \(orientation: portrait\) \{[\s\S]{0,400}\.opp-effect-corner \{ width: min\(230px, 66vw\); \}/);
  ok('版號與四版面幾何稽核');
}
console.log(`test-improvements93-ui: ${groups} groups passed`);
