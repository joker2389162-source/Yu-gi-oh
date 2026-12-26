// 批次75：攔截面板一屏/效果 toast 佇列/直式設定/直式好友聊天。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import {
  decisionPanelAudit, createEffectToastQueue,
  settingsPortraitAudit, friendsChatPortraitAudit,
} from '../../client/js/batch73Ux.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v111-improvements109');
assert.match(read('client/sw.js'), /bs-shell-v111/);
ok('版本號 v111-improvements109＋SW v78');
const css = read('client/css/style.css');
const sizes = [[390, 844], [360, 640], [540, 1171]];
{
  for (const [w, h] of sizes) {
    for (const blockers of [0, 1, 2, 4]) {
      const a = decisionPanelAudit({ width: w, height: h, blockers });
      assert.ok(a.allVisibleWithoutScroll && a.btnTappable, `${w}x${h} 攔截${blockers}隻一屏`);
    }
  }
  const a6 = decisionPanelAudit({ width: 390, height: 844, blockers: 6 });
  assert.ok(a6.allVisibleWithoutScroll, '390x844 攔截6隻一屏');
  assert.equal(decisionPanelAudit(null).width, 390);
  assert.equal(decisionPanelAudit({ blockers: 'x' }).blockers, 0);
  for (const needle of [
    '.battlefield .block-choices { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }',
    '.battlefield .block-choice-btn--pass { grid-column: 1 / -1; }',
  ]) assert.ok(css.includes(needle), needle);
  ok('攔截精靈鈕兩欄格狀、決定面板整體一屏不需捲動');
}
{
  const q = createEffectToastQueue({ showMs: 1600, maxQueue: 6 });
  q.enqueue([{ key: 'a', text: 'A' }, { key: 'b', text: 'B' }, { key: 'a', text: 'A2' }], 0);
  assert.equal(q.size, 2, '同 key 去重');
  assert.equal(q.current(0).text, 'A');
  assert.equal(q.current(0).remaining, 1);
  assert.equal(q.current(1599).text, 'A', '未到時不換');
  assert.equal(q.current(1600).text, 'B', '依序顯示下一條');
  assert.equal(q.current(3200), null, '播完消失不殘留');
  const q2 = createEffectToastQueue({ showMs: 1000, maxQueue: 3 });
  q2.enqueue([1, 2, 3, 4, 5].map((i) => ({ key: `k${i}`, text: `T${i}` })), 0);
  assert.equal(q2.size, 3, '佇列上限');
  assert.equal(q2.dropped, 2, '超過丟最舊待播並計數');
  assert.equal(q2.current(0).text, 'T1', '正在播的不丟');
  assert.equal(createEffectToastQueue(null).current(0), null);
  const play = read('client/js/playUI.js');
  for (const needle of ['createEffectToastQueue', 'currentEffectToast(state)', 'effect-log-more'])
    assert.ok(play.includes(needle), needle);
  assert.ok(css.includes('.battlefield .effect-log-more {'), '剩餘數徽章');
  ok('效果 toast 佇列依序顯示、去重、上限、播完消失');
}
{
  for (const [w, h] of sizes) {
    const a = settingsPortraitAudit({ width: w, height: h });
    assert.ok(a.noHorizontalOverflow && a.rowH >= 48 && a.selectFontPx >= 16 && a.checkboxPx >= 24, `${w} 設定`);
  }
  for (const needle of [
    '.settings-group select { flex: 1 1 100%; min-height: 48px; font-size: 16px; }',
    '.settings-group input[type="checkbox"] { width: 24px; height: 24px; flex: none; }',
  ]) assert.ok(css.includes(needle), needle);
  ok('直式設定面板（48px列、select全寬16px、checkbox24）');
}
{
  for (const [w, h] of sizes) {
    const a = friendsChatPortraitAudit({ width: w, height: h });
    assert.ok(a.noHorizontalOverflow && a.tappable && a.inputFontPx >= 16, `${w} 好友聊天`);
  }
  for (const needle of [
    '.friend-item .friends-row button { flex: 1 1 30%; min-height: 48px; }',
    '.lobby-chat-send button { flex: none; width: 64px; min-height: 48px; }',
  ]) assert.ok(css.includes(needle), needle);
  ok('直式好友/大廳聊天（操作鈕三等分48、輸入16px、送出列不擠）');
}
{
  const cv = read('client/js/cardView.js');
  for (const needle of ['card-zoom-jptext', '日文原文對照', 'stopPropagation'])
    assert.ok(cv.includes(needle), needle);
  assert.ok(css.includes('.card-zoom-jptext summary { min-height: 44px;'), '原文切換熱區44');
  ok('參考站借鏡：卡詳情日文原文對照切換');
}
console.log(`test-improvements75-ui: ${n} groups passed`);
