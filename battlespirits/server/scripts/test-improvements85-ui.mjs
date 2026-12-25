// 批次85：攻擊箭頭/攔截配對連線、直式手牌捲動、核心付費飛行。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  combatLinkPlan, combatLinkGeometry, portraitHandAudit, payFlightPlan,
} from '../../client/js/batch73Ux.js';

let groups = 0;
const ok = (name) => { groups++; console.log(`ok ${groups} - ${name}`); };
const players = [{ field: [{ uid: 'a1' }] }, { field: [{ uid: 'b1' }, { uid: 'b2' }] }];

// 1. 攻擊宣言：連防守方生命
{
  const plan = combatLinkPlan({ pendingAttack: { attackerUid: 'a1', blockerUid: null }, players });
  assert.equal(plan.show, true);
  assert.equal(plan.kind, 'attack');
  assert.equal(plan.links[0].toKind, 'life');
  assert.equal(plan.defenderOwner, 1);
  assert.match(plan.label, /攻擊生命/);
  ok('攻擊連線指向防守方生命');
}
// 2. 攔截配對：連攔截者、多體攔截各一條
{
  const plan = combatLinkPlan({
    pendingAttack: { attackerUid: 'a1', blockerUid: 'b1', extraBlockerUids: ['b2'] }, players,
  });
  assert.equal(plan.kind, 'block');
  assert.deepEqual(plan.blockerUids, ['b1', 'b2']);
  assert.equal(plan.links.length, 2);
  assert.ok(plan.links.every((l) => l.toKind === 'blocker'));
  ok('攔截配對連線（含多體）');
}
// 3. 指定攻擊與防禦性輸入
{
  const plan = combatLinkPlan({ pendingAttack: { attackerUid: 'a1', designatedUid: 'b2' }, players });
  assert.equal(plan.kind, 'designated');
  assert.equal(plan.links[0].toUid, 'b2');
  assert.equal(combatLinkPlan({}).show, false);
  assert.equal(combatLinkPlan({ pendingAttack: { attackerUid: 'ghost' }, players }).show, false);
  assert.equal(combatLinkPlan(null).show, false);
  ok('指定攻擊與壞資料防禦');
}
// 4. 連線幾何
{
  const geo = combatLinkGeometry({ left: 100, top: 600, width: 80, height: 110 },
    { left: 300, top: 100, width: 80, height: 110 });
  assert.equal(geo.worthDrawing, true);
  assert.match(geo.path, /^M 140 655 Q /);
  assert.ok(geo.mid.y > 155 && geo.mid.y < 655);
  assert.equal(combatLinkGeometry({ left: 0, top: 0, width: 10, height: 10 },
    { left: 12, top: 12, width: 10, height: 10 }).worthDrawing, false);
  assert.equal(combatLinkGeometry(null, null), null);
  ok('連線弧線幾何');
}
// 5. 直式手牌：重疊封頂、塞不下可捲＋提示
{
  for (const [w, h] of [[390, 844], [360, 640], [540, 1171]]) {
    const a = portraitHandAudit({ width: w, height: h, handCount: 9 });
    assert.equal(a.portrait, true);
    assert.ok(a.overlap <= 36, '直式重疊封頂 36');
    assert.ok(a.cardW - a.overlap >= 28, '露出可點寬');
  }
  const many = portraitHandAudit({ width: 390, height: 844, handCount: 12 });
  assert.equal(many.scrollable, true);
  assert.match(many.scrollHint, /左右滑/);
  assert.equal(many.edgeFade, true);
  assert.equal(portraitHandAudit({ width: 390, height: 844, handCount: 4 }).scrollable, false);
  assert.equal(portraitHandAudit({ width: 844, height: 390, handCount: 7 }).portrait, false);
  ok('直式手牌扇形/捲動稽核');
}
// 6. 付費飛行計畫
{
  const plan = payFlightPlan({ total: 5, reservePaid: 2, fieldPicks: [{ uid: 'x', count: 3 }] });
  assert.equal(plan.pips.length, 5);
  assert.equal(plan.partial, false);
  assert.match(plan.label, /儲備 2＋場上 3/);
  const auto = payFlightPlan({ total: 5, reservePaid: 2, fieldPicks: [] });
  assert.equal(auto.partial, true, '自動選擇來源未知標 partial');
  assert.equal(auto.pips.length, 2);
  const big = payFlightPlan({ total: 12, reservePaid: 12 });
  assert.equal(big.pips.length, 8);
  assert.equal(big.overflow, 4);
  assert.equal(payFlightPlan({ total: 0 }).pips.length, 0);
  ok('核心付費飛行計畫');
}
// 7. 接線守門：playUI/CSS 真的有連線層與捲動手牌
{
  const playUI = readFileSync(new URL('../../client/js/playUI.js', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../../client/css/style.css', import.meta.url), 'utf8');
  for (const needle of ['drawCombatLink', 'combat-link-overlay', 'combat-pairing',
    'queuePayFlight', 'spawnPayFlight', 'bf-hand-scroll-hint', 'data-combat-role']) {
    assert.ok(playUI.includes(needle), `playUI 缺 ${needle}`);
  }
  for (const needle of ['.combat-link-path--attack', '.combat-link-path--block',
    '.field-card--combat-attacker', '.field-card--combat-blocker',
    'justify-content: safe center', 'mask-image: linear-gradient(90deg']) {
    assert.ok(css.includes(needle), `CSS 缺 ${needle}`);
  }
  assert.ok(css.includes('pointer-events: none; }') && css.includes('.combat-link-overlay'),
    '連線層不擋操作');
  ok('連線/飛行/捲動接線守門');
}
console.log(`test-improvements85-ui: ${groups} 組全過`);
