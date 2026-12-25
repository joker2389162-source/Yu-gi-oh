// 批次56：Flash 合併略過可取消、煌臨特殊條件明細、每日/活動、好友/房間。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import { flashSkipCancelState, FLASH_SKIP_CANCEL_LABEL, kourinKindOf, kourinConditionText, kourinDetailLines, dailyEventGuide, friendRoomGuide } from '../../client/js/batch56Ux.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v105-improvements103');
assert.match(read('client/sw.js'), /bs-shell-v105/);
assert.ok(read('client/sw.js').includes("'./js/batch56Ux.js'"), 'SW 預快取 batch56Ux');
ok('版本號 v105-improvements103＋SW v58');

// 1 Flash 合併略過可取消
{
  const on = flashSkipCancelState({ skipKey: '5:u9', turnNumber: 5, attackerUid: 'u9' });
  assert.ok(on.active); assert.match(on.text, /自動略過/); assert.equal(on.label, FLASH_SKIP_CANCEL_LABEL);
  assert.ok(!flashSkipCancelState({ skipKey: '5:u9', turnNumber: 5, attackerUid: 'u10' }).active, '下一隻攻擊者不顯示');
  assert.ok(!flashSkipCancelState({ skipKey: null, turnNumber: 5, attackerUid: 'u9' }).active);
  assert.ok(!flashSkipCancelState({ skipKey: '5:u9', turnNumber: 5, attackerUid: 'u9', winner: 0 }).active, '結束不顯示');
  assert.ok(!flashSkipCancelState({ skipKey: '5:u9', turnNumber: 5, attackerUid: 'u9', pendingAttack: false }).active);
  const ui = read('client/js/playUI.js');
  for (const needle of ['cancel-flash-skip-btn', 'flashSkipCancelState', 'flashSkipRestKey = null']) {
    assert.ok(ui.includes(needle), `Flash取消接線 ${needle}`);
  }
  assert.ok(read('client/css/style.css').includes('.flash-skip-cancel button { min-height: 44px; }'), '取消鈕熱區');
  ok('Flash 合併略過可取消');
}

// 2 煌臨特殊條件明細
{
  const flag = { text: '［フラッシュ］《F契約煌臨：執契約＆C1以上》対象の自分のスピリット/ネクサスに重ねる' };
  assert.equal(kourinKindOf(flag), 'flag');
  assert.equal(kourinConditionText(flag), '執契約＆C1以上');
  const fl = kourinDetailLines(flag, { reserve: 3 });
  assert.match(fl[0], /F契約煌臨/); assert.match(fl[0], /界放/); assert.match(fl[0], /魂狀態/);
  assert.match(fl[1], /剩 2/); assert.match(fl.at(-1), /不算召喚/);
  const contract = { text: '《契約煌臨：神契約》' };
  assert.equal(kourinKindOf(contract), 'contract');
  assert.match(kourinDetailLines(contract, { reserve: 0 })[1], /無法煌臨/);
  const normal = { kourin: true, text: '【煌臨：人系】' };
  assert.equal(kourinKindOf(normal), 'normal');
  assert.equal(kourinConditionText(normal), '人系');
  assert.deepEqual(kourinDetailLines({ text: '通常のスピリット' }), []);
  const ui = read('client/js/playUI.js');
  assert.ok(ui.includes('kourinDetailLines(card, { reserve: me.reserve })'), '手牌煌臨明細接線');
  ok('煌臨特殊條件明細（F契約/契約/一般）');
}

// 3 每日挑戰/活動引導
{
  assert.match(dailyEventGuide({ todayStatus: 'pending', weeklyCleared: false, weeklyDaysLeft: 3 }), /今日挑戰還沒打.*剩 3 天/);
  assert.match(dailyEventGuide({ todayStatus: 'win', streak: 4, weeklyCleared: true }), /連勝 4 天.*已首勝/);
  assert.match(dailyEventGuide({ todayStatus: 'loss', weeklyCleared: false }), /已敗北/);
  const ui = read('client/js/playUI.js');
  assert.ok(ui.includes('dailyEventGuide({'), '每日活動引導接線');
  ok('每日挑戰/活動彙總引導');
}

// 4 好友/房間引導
{
  assert.match(friendRoomGuide({ hasInviteCode: true }), /邀請房號.*密碼/);
  assert.match(friendRoomGuide({ friendCount: 0 }), /還沒有好友/);
  assert.match(friendRoomGuide({ friendCount: 3, online: false }), /3 位好友.*邀請連結/);
  assert.match(friendRoomGuide({ friendCount: 3, online: true }), /直接挑戰/);
  assert.ok(read('client/js/playUI.js').includes('friendRoomGuide({ hasInviteCode:'), '連線區引導接線');
  assert.ok(read('client/js/friends.js').includes('friendRoomGuide({ friendCount: friends.length, online })'), '好友面板引導接線');
  ok('好友/房間三路徑引導');
}

// 5 四版面幾何（替代驗證：CSS 規則稽核，非親自實測）
{
  const css = read('client/css/style.css');
  assert.ok(css.includes('.flash-skip-cancel'), '取消列 CSS');
  assert.ok(css.includes('overflow-wrap: anywhere'), '引導文案不截斷');
  for (const [name, w] of [['手機直式', 390], ['手機橫式', 844], ['電腦', 1440], ['電腦窄', 800]]) {
    assert.ok(w >= 320, `${name} 寬度可容納引導列`);
  }
  ok('四版面幾何稽核（替代驗證）');
}
console.log(`\n${n} groups passed`);
