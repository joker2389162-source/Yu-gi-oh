// 批次46：線上防卡死接線/攻擊階段導引/手牌長按與費用預覽/卡圖效能。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import { stuckContext, attackPhaseGuide, costPreview, isStuck }
  from '../../client/js/softLock.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v110-improvements108'); ok('版本號 v110-improvements108');
assert.match(read('client/sw.js'), /bs-shell-v110/); ok('SW v48');

// 1 線上卡住文案：逃生門含重連、排位提醒；本機維持原逃生門
{
  const g = { winner: null, pendingAttack: { flashPhase: 'preBlock' } };
  const online = stuckContext(g, { online: true });
  assert.ok(online.escape.includes('重新整理畫面') && online.escape.includes('重連'));
  assert.ok(stuckContext(g, { online: true, ranked: true }).escape.includes('記敗場'));
  assert.ok(!stuckContext(g, {}).escape.includes('重連'));
  assert.equal(stuckContext({ winner: null }, { online: true }), null);
  const play = read('client/js/playUI.js');
  assert.ok(play.includes("lm.kind === 'online' ? 90000 : 45000"), '線上卡住門檻 90 秒');
  assert.ok(play.includes('stuckContext(state, { online: true'), '線上 render 接 stuckContext');
  assert.ok(play.includes('match.progressSig !== onlineSig'), '線上進度簽章追蹤');
  assert.ok((play.match(/startAiWatchdog\(\); \/\/ 批次46/g) || []).length >= 2, '線上開局啟動 watchdog');
  assert.equal(isStuck({ now: 100000, lastProgressAt: 1, waiting: true, thresholdMs: 90000 }), true);
  ok('線上防卡死接線');
}

// 2 攻擊階段導引：三窗口 current 正確、done/todo 順序
{
  assert.equal(attackPhaseGuide(null), null);
  const pre = attackPhaseGuide({ flashPhase: 'preBlock' });
  assert.equal(pre.currentId, 'flashPre');
  assert.equal(pre.steps[0].state, 'done'); assert.equal(pre.steps[2].state, 'todo');
  assert.equal(attackPhaseGuide({ flashPhase: null }).currentId, 'block');
  const post = attackPhaseGuide({ flashPhase: 'postBlock' });
  assert.equal(post.currentId, 'flashPost');
  assert.equal(post.steps.at(-1).state, 'todo');
  assert.ok(post.hint.includes('結算傷害'));
  const play = read('client/js/playUI.js');
  assert.ok(play.includes('attackPhaseGuide(state.pendingAttack)'), 'combat-box 渲染導引');
  assert.match(read('client/css/style.css'), /\.attack-guide-step--current/);
  ok('攻擊階段導引');
}

// 3 費用預覽：輕減/剩餘/不足
{
  const a = costPreview({ cost: 5, costTotal: 3, reserve: 4 });
  assert.equal(a.reduction, 2); assert.equal(a.remaining, 1); assert.ok(a.affordable);
  assert.ok(a.text.includes('同色折抵 −2') && a.text.includes('剩 1'));
  const b = costPreview({ cost: 5, costTotal: 5, reserve: 2 });
  assert.ok(!b.affordable && b.text.includes('還差 3'));
  const play = read('client/js/playUI.js');
  assert.ok(play.includes('costPreview({ cost: card.cost, costTotal, reserve: me.reserve, minCores:'), '手牌面板費用預覽');
  ok('費用預覽');
}

// 4 長按看效果＋卡圖效能
{
  const play = read('client/js/playUI.js');
  assert.ok(play.includes("addEventListener('pointerdown'") && play.includes('450'), '長按 450ms');
  assert.ok(play.includes('if (session?.longPressed) { session.longPressed = false; return; }'), '長按抑制 click（批次60 session）');
  assert.ok(play.includes("cardArtHtml(card, { small: true, eager: true, priority: 'high' })"), '手牌卡圖 eager+high');
  ok('長按看效果與卡圖效能');
}
// 5 P0 入口不靜默失敗＋即時回饋＋版面修正
{
  const play = read('client/js/playUI.js');
  const css = read('client/css/style.css');
  assert.ok(play.includes('function guardStart(btn, fn, busyLabel'), 'guardStart 存在');
  assert.ok(play.includes("guardStart(e.currentTarget, () => {"), '快速/單機入口有 guard');
  assert.ok(play.includes('開局失敗：'), '開局失敗有錯誤提示');
  assert.ok(play.includes('function startLocalMatchInner'), 'startLocalMatch 防例外包裝');
  assert.ok(play.includes('重複點擊保護'), 'next-step 重複點擊保護');
  assert.ok(play.includes('busyLabel') && read('client/js/batch73Ux.js').includes('已放棄 Flash，等待結算'), 'pass-flash 即時回饋（批次92 委派）');
  assert.ok(play.includes("el.classList.toggle('hand-card--selected'"), '手牌點擊即時回饋');
  assert.ok(play.includes('decisionUiPlan97') && read('client/js/batch73Ux.js').includes('Flash（攔截前）'), 'Flash 標示時機（批次97 短標題）');
  assert.ok(css.includes('批次46 P0 實測修正'), 'P0 CSS 修正');
  assert.ok(css.includes('.bf-next{clip-path:none'), '結束回合鈕不切邊');
  ok('P0 入口/回饋/版面修正');
}
console.log(`test-improvements46-ui: ${n} groups passed`);
