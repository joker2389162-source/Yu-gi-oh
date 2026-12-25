// 批次97：場地視覺（頭像框/六角紋/手牌扇）＋決策精簡＋
// 動畫節奏＋決策音效。幾何稽核非實測。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { avatarFramePlan97, handFanAudit97, decisionUiPlan97, fxPacePlan97, layoutAudit97 } from '../../client/js/batch73Ux.js';
import { SOUND_EVENTS, SOUND_RECIPES, soundCuePlan97, selectSoundBatch } from '../../client/js/sound.js';

let groups = 0;
const ok = (name) => { groups++; console.log(`ok ${groups} - ${name}`); };
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

// 1. 頭像框：上下中央、行動金光、低生命紅警、壞資料不崩
{
  const me = avatarFramePlan97({ side: 'me', name: '你', life: 2, active: true });
  assert.match(me.className, /bf-avatar--me/);
  assert.match(me.className, /bf-avatar--active/);
  assert.match(me.className, /bf-avatar--low/);
  assert.equal(me.initial, '你');
  const opp = avatarFramePlan97({ side: 'opp', name: '', life: -3 });
  assert.equal(opp.name, '對手'); assert.equal(opp.life, 0);
  assert.ok(!opp.className.includes('--low'));
  assert.match(read('../../client/js/playUI.js'), /avatarFramePlan97/);
  ok('頭像框');
}
// 2. 手牌扇形：可點寬、角度收斂、多張可捲不硬擠
{
  for (const count of [1, 4, 6, 8, 10]) {
    const a = handFanAudit97({ count, width: 390, portrait: true });
    assert.ok(a.tappable && a.fanNotTooWide, `${count}`);
  }
  assert.ok(handFanAudit97({ count: 12, width: 320, portrait: true }).scrollable);
  ok('手牌扇形稽核');
}
// 3. 決策精簡：短標題、主行動明確、未知 kind 退回 Flash
{
  for (const kind of ['flash', 'block', 'effect', 'burst']) {
    const p = decisionUiPlan97(kind);
    assert.ok(p.titleShort && p.primary && p.hint, kind);
  }
  assert.equal(decisionUiPlan97('bogus').kind, 'flash');
  assert.match(decisionUiPlan97('flash', 'postBlock').title, /攔截後/);
  const ui = read('../../client/js/playUI.js');
  assert.match(ui, /decision-title/); assert.match(ui, /decision-primary/);
  ok('決策 UI 精簡');
}
// 4. 動畫節奏：統一表、減少動態歸零、CSS 尊重 reduced-motion
{
  const p = fxPacePlan97({});
  assert.ok(p.decisionInMs > 0 && p.handLiftMs > p.decisionInMs);
  const r = fxPacePlan97({ reducedMotion: true });
  assert.equal(r.decisionInMs + r.handLiftMs + r.bannerMs, 0);
  const css = read('../../client/css/style.css');
  assert.match(css, /批次97 深度打磨/);
  assert.match(css, /prefers-reduced-motion: reduce\) \{\n  \.bf-avatar--active/);
  assert.match(css, /repeating-linear-gradient\(60deg/); // 六角紋桌面
  ok('動畫節奏');
}
// 5. 決策音效：新事件齊全、對照正確、批次節流不丟高優先
{
  for (const e of ['decision', 'confirm', 'cancel']) {
    assert.ok(SOUND_EVENTS.includes(e), e);
    assert.equal(typeof SOUND_RECIPES[e], 'function', e);
  }
  assert.equal(soundCuePlan97('pass-flash').sound, 'confirm');
  assert.equal(soundCuePlan97('no-block').sound, 'confirm');
  assert.equal(soundCuePlan97('cancel-skip').sound, 'cancel');
  assert.equal(soundCuePlan97('bogus').sound, null);
  assert.ok(selectSoundBatch(['select', 'decision', 'draw'], 2).includes('decision'));
  assert.match(read('../../client/js/playUI.js'), /soundCuePlan97/);
  ok('決策音效回饋');
}
// 6. 四版面幾何：直式/橫式/桌面/窄直式頭像不蓋直欄、決策限高
{
  const cases = [
    { width: 390, height: 844 }, { width: 844, height: 390 },
    { width: 1440, height: 900 }, { width: 320, height: 640 },
  ];
  for (const c of cases) {
    const a = layoutAudit97({ ...c, handCount: 6 });
    assert.ok(a.avatarClearsRails, JSON.stringify(c));
    assert.ok(a.decisionMaxH < c.height * 0.4);
    assert.ok(a.fanTappable && a.fanNotTooWide);
  }
  ok('四版面幾何稽核（非實測）');
}
// 7. 版號
{
  assert.match(read('../../client/js/pwa.js'), /v109-improvements107/);
  assert.match(read('../../client/sw.js'), /bs-shell-v109/);
  ok('版號 v99');
}
console.log(`test-improvements97-ui: ${groups} groups passed`);
