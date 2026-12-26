// 批次92：換牌框被回合橫幅壓（摩擦3）、防守 Flash 鈕重繪
// 失效（摩擦5）、直式左右區域盒多隻擁擠、多核蓋卡名優化。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  turnBannerPlan, flashDecisionDelegationPlan,
  cornerCrowdPortraitAudit, multiCoreNamePlan, portraitFieldAudit, flashPromptModePlan,
} from '../../client/js/batch73Ux.js';

let groups = 0;
const ok = (name) => { groups++; console.log(`ok ${groups} - ${name}`); };
const playUI = readFileSync(new URL('../../client/js/playUI.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../../client/css/style.css', import.meta.url), 'utf8');

// 1. 換牌框被回合橫幅壓：開局猜拳/換牌待決不跳橫幅
{
  const prev = { activePlayerIndex: 1, turnNumber: 1 };
  const mulligan = turnBannerPlan({ prev,
    next: { activePlayerIndex: 0, turnNumber: 1, pendingMulligan: { playerIdx: 0 } },
    viewer: 0, newEntries: [{ type: 'step', step: 'start', activePlayer: 0 }] });
  assert.equal(mulligan.show, false, '換牌待決不跳橫幅壓換牌框');
  assert.equal(mulligan.suppressed, 'opening');
  const rps = turnBannerPlan({ prev,
    next: { activePlayerIndex: 0, turnNumber: 1, pendingFirstPlayer: { phase: 'rps' } },
    viewer: 0 });
  assert.equal(rps.show, false, '猜拳待決不跳橫幅');
  const normal = turnBannerPlan({ prev,
    next: { activePlayerIndex: 0, turnNumber: 2 }, viewer: 0 });
  assert.equal(normal.show, true, '一般換人照常跳橫幅');
  assert.match(css, /\.turn-banner-fx \{ z-index: 40;/, '橫幅降到對話框之下');
  assert.match(css, /\.battlefield \.mulligan-box \{ position: relative; z-index: 61; \}/);
  ok('換牌框不被回合橫幅壓');
}
// 2. 防守 Flash 鈕重繪失效：root 事件委派、節點換掉仍有效
{
  assert.equal(flashDecisionDelegationPlan({ id: 'pass-flash-btn' }).action, 'pass-flash');
  assert.match(flashDecisionDelegationPlan({ id: 'pass-flash-btn' }).busyLabel, /已放棄 Flash/);
  assert.equal(flashDecisionDelegationPlan({ id: 'pass-flash-rest-btn' }).action, 'pass-flash-rest');
  assert.equal(flashDecisionDelegationPlan({ id: 'cancel-flash-skip-btn' }).action, 'cancel-flash-skip');
  assert.deepEqual(flashDecisionDelegationPlan({ isBlockChoice: true, uid: 'u7' }),
    { action: 'declare-block', uid: 'u7' });
  assert.equal(flashDecisionDelegationPlan({ isBlockChoice: true, uid: '' }).uid, null,
    '不攔截 uid 空');
  assert.equal(flashDecisionDelegationPlan({ id: 'pass-flash-btn', disabled: true }).action, null,
    'disabled 不重複觸發');
  assert.equal(flashDecisionDelegationPlan({ id: 'next-step-btn' }).action, null);
  assert.match(playUI, /root\.addEventListener\('click', \(e\) => \{[\s\S]{0,200}closest\?\.\('#pass-flash-btn/,
    'root 委派只綁一次');
  assert.match(playUI, /flashDecisionDelegationPlan\(\{ id: btn\.id/);
  assert.doesNotMatch(playUI, /querySelector\('#pass-flash-btn'\)\?\.addEventListener/,
    '不再逐顆綁定（重繪換節點失效根因）');
  assert.doesNotMatch(playUI, /querySelectorAll\('\.block-choice-btn'\)\.forEach\(\(btn\) => \{\s*\n\s*btn\.addEventListener/,
    '攔截鈕同走委派');
  ok('防守 Flash 鈕委派不失效');
}
// 3. 直式左右區域盒多隻擁擠：>=5 隻縮欄讓位、avail 扣區域盒
{
  for (const [w, h] of [[390, 844], [360, 640], [540, 1171], [320, 640]]) {
    const few = cornerCrowdPortraitAudit({ width: w, height: h, myCount: 3, oppCount: 2 });
    assert.equal(few.crowded, false);
    assert.equal(few.cornerW, 64, '直式預設縮欄');
    const many = cornerCrowdPortraitAudit({ width: w, height: h, myCount: 7, oppCount: 5 });
    assert.equal(many.crowded, true, `${w} 多隻擁擠模式`);
    assert.equal(many.cornerW, 56);
    assert.equal(many.fieldMargin, 64);
    assert.ok(many.fieldW > few.fieldW, '場地變寬');
    assert.ok(many.cardW >= 44 || many.scrollable, '卡可點或橫捲');
    assert.equal(many.numbersKept, true, '數字不截斷');
    assert.equal(many.className, 'battlefield--portrait-crowded');
  }
  const land = cornerCrowdPortraitAudit({ width: 844, height: 390, myCount: 8, oppCount: 8 });
  assert.equal(land.crowded, false, '橫式不縮欄');
  // avail 誠實扣區域盒：390 寬 5 隻卡寬不再高估
  const five = portraitFieldAudit({ width: 390, height: 844, fieldCount: 5 });
  assert.equal(five.avail, 390 - 144);
  assert.ok(five.cardW >= 44 && five.tappable);
  assert.equal(portraitFieldAudit({ width: 390, height: 844, fieldCount: 3 }).avail, 390 - 144);
  assert.match(playUI, /cornerCrowdPortraitAudit\(\{ width:/, '擁擠 class 接線');
  assert.match(css, /\.battlefield--portrait-crowded \.bf-corner \{ width: 64px;/);
  assert.match(css, /\.battlefield--portrait-crowded \.bf-field \{ left: 72px; right: 72px; \}/);
  ok('直式區域盒多隻擁擠複查');
}
// 4. 多核蓋卡名：核多縮小兩列往上堆、卡名墊高
{
  assert.equal(multiCoreNamePlan({ cores: 3 }).level, 'normal');
  assert.equal(multiCoreNamePlan({ cores: 3 }).className, '');
  const many = multiCoreNamePlan({ cores: 6, soulCore: true });
  assert.equal(many.level, 'many');
  assert.equal(many.className, 'fc-core-pips--many');
  assert.ok(many.rows <= 2 && many.stackUp && many.nameZAbove);
  assert.ok(many.soulDistinct, '魂核仍大於一般核');
  const dense = multiCoreNamePlan({ cores: 10, soulCore: true });
  assert.equal(dense.level, 'dense');
  assert.ok(dense.pipPx < many.pipPx, '核越多逐顆越小');
  assert.ok(dense.rows <= dense.maxRows);
  assert.match(playUI, /multiCoreNamePlan\(\{ cores: plan\.total/, '多核 class 接線');
  assert.match(playUI, /<div class="fc-name" title=/, '卡名全名 title');
  assert.match(css, /\.battlefield \.fc-name \{ z-index: 7; \}/, '卡名墊高不被晶核遮');
  assert.match(css, /\.fc-core-pips--dense \{[^}]*flex-wrap: wrap-reverse/,
    '兩列往上堆不壓卡名');
  ok('多核蓋卡名優化');
}
// 5. P0 區域盒精簡（真機擋畫面）：只留英文標籤、拿掉藥丸列
{
  assert.match(playUI, /bf-label bf-label-en">Reserve</);
  assert.match(playUI, /bf-label bf-label-en">Life/);
  assert.doesNotMatch(playUI, /爆發區 <span class="bf-label-en">Burst/, '不重複爆發區Burst爆發');
  assert.doesNotMatch(playUI, /class="bf-opp-summary"/, '拿掉頂部藥丸列');
  assert.match(playUI, /bf-soul-chip/, '魂核心短字不溢出');
  assert.doesNotMatch(playUI, /魂核心在「/, '魂核心長文案不進區域盒');
  assert.match(css, /批次92 P0（使用者真機/, 'P0 CSS');
  assert.match(css, /\.battlefield--portrait \.bf-corner \{ width: 64px;/, '直式直欄縮窄');
  assert.match(css, /\.battlefield > \.bf-next \{[^}]*width: 104px/, '下一步鈕改小');
  assert.match(css, /\.battlefield \.bf-log-btn \{[^}]*border-radius: 999px/, '紀錄鈕小標籤');
  assert.match(playUI, /noBlockLifePreviewPlan107/, '不攔截鈕生命預覽短文案不切字（批次107）');
  assert.match(playUI, /prompt && !state\.pendingAttack/, '決策時提示不重複蓋精靈');
  assert.match(css, /太擠了/, '決策面板精簡 CSS');
  assert.match(css, /\.battlefield--portrait \.attack-guide \{ display: none; \}/);
  assert.equal(flashPromptModePlan('auto').autoPassEnabled, true);
  assert.equal(flashPromptModePlan('on').autoPassEnabled, false);
  assert.equal(flashPromptModePlan('off').autoPassEvenPlayable, true);
  assert.equal(flashPromptModePlan('auto').next, 'on');
  assert.match(playUI, /flash-prompt-mode-btn/, '對局中一鍵切換三檔');
  assert.match(playUI, /取消（不打出）/, '拖曳放開確認可取消');
  assert.match(css, /連結鬥士/, 'Switch 官方佈局概念');
  assert.match(css, /\.fc-badge--lv \{ color: #35e0d4/, 'Lv 青字');
  assert.match(css, /\.fc-badge--bp[^{]*\{[^}]*color: #ffd83d/, 'BP 黃字');
  ok('P0 區域盒精簡不擋畫面');
}
// 6. 版號
{
  const pwa = readFileSync(new URL('../../client/js/pwa.js', import.meta.url), 'utf8');
  const sw = readFileSync(new URL('../../client/sw.js', import.meta.url), 'utf8');
  assert.match(pwa, /v113-improvements111/);
  assert.match(sw, /bs-shell-v113/);
  ok('版號 v94');
}
console.log(`test-improvements92-ui: ${groups} groups passed`);
