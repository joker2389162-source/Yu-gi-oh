// 全屏戰場測試：扇形手牌、生命水晶、旋轉提示、Log 文字、佈局 CSS/HTML 稽核。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  fanTransform, fanOverlap, lifeCrystals, shouldShowRotateOverlay, logLine,
} from '../../client/js/battlefield.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (f) => readFileSync(join(root, f), 'utf-8');
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

// 1. 扇形手牌：中央直、兩側對稱傾斜下沉
{
  assert.deepEqual(fanTransform(0, 1), { rotate: 0, translateY: 0, zIndex: 1 });
  const n = 5;
  const mid = fanTransform(2, n);
  assert.equal(mid.rotate, 0);
  assert.equal(mid.translateY, 0);
  assert.equal(fanTransform(0, n).rotate, -fanTransform(4, n).rotate);
  assert.ok(fanTransform(0, n).rotate < 0 && fanTransform(4, n).rotate > 0);
  assert.ok(fanTransform(0, n).translateY > fanTransform(1, n).translateY);
  // 張數多時角度收斂，不扇爆
  assert.ok(Math.abs(fanTransform(0, 12).rotate) < 30);
  assert.ok(fanOverlap(4) > fanOverlap(8), '手牌越多重疊越多');
  assert.equal(fanOverlap(1), 0);
  ok('扇形手牌：對稱傾斜、中央浮起、重疊隨張數增加');
}

// 2. 生命水晶格 3x2
{
  assert.deepEqual(lifeCrystals(5), [true, true, true, true, true, false]);
  assert.deepEqual(lifeCrystals(0), [false, false, false, false, false, false]);
  assert.equal(lifeCrystals(8).length, 8);
  assert.ok(lifeCrystals(8).every(Boolean));
  ok('生命水晶：至少 6 格、超過跟著長');
}

// 3. 直式旋轉提示
{
  assert.equal(shouldShowRotateOverlay({ width: 390, height: 844 }), true);
  assert.equal(shouldShowRotateOverlay({ width: 844, height: 390 }), false);
  assert.equal(shouldShowRotateOverlay({ width: 390, height: 844, dismissed: true }), false);
  assert.equal(shouldShowRotateOverlay({ width: 1200, height: 1400 }), false, '桌面窄視窗不擋');
  ok('旋轉提示：直式手機顯示、橫式/已關閉/桌面不顯示');
}

// 4. Log 文字
{
  const nameOf = (id) => ({ A: '甲精靈', B: '乙精靈' }[id] || null);
  assert.match(logLine({ type: 'declare-attack', player: 0, cardId: 'A' }, nameOf), /P1 宣告攻擊 「甲精靈」/);
  assert.match(logLine({ type: 'effect', cardId: 'A', action: '破壞', target: 'B' }, nameOf), /效果發動 「甲精靈」 破壞 →「乙精靈」/);
  assert.equal(logLine({ type: 'unknown-thing' }, nameOf), 'unknown-thing');
  assert.equal(logLine(null), '');
  ok('Log 抽屜文字：中文動作＋卡名，未知型別不噴 JSON');
}

// 5. 戰場 HTML 結構稽核（playUI）
{
  const play = read('client/js/playUI.js');
  for (const kw of ['class="battlefield', 'bf-corner--tl', 'bf-corner--tr', 'bf-corner--bl', 'bf-corner--br',
    'bf-half--opp', 'bf-half--me', 'bf-emblem', 'bf-fan', 'hand-sheet', 'bf-log-drawer',
    'bf-rotate-overlay', '請把手機轉成橫式', 'chat-drawer', 'bf-next', 'bf-menu-btn',
    "classList.add('in-battle')", "classList.remove('in-battle')",
    '可用核心', '生命 <span class="bf-label-en">Life</span> <strong', '牌庫 <span class="bf-label-en">Deck</span>', '棄牌區 <span class="bf-label-en">Trash</span>', '對局紀錄']) {
    assert.ok(play.includes(kw), `playUI 缺 ${kw}`);
  }
  // 手牌不再每張掛大按鈕面板：操作按鈕只在 hand-sheet 產生
  assert.ok(!play.includes('hc-actions'), '舊手牌按鈕面板應移除');
  ok('戰場 HTML：四角區域/梯形兩半/扇形手牌/操作面板/Log 抽屜/旋轉提示齊全');
}

// 6. 戰場 CSS 稽核：全屏隱藏 chrome、梯形、卡圖不裁切、觸控尺寸
{
  const css = read('client/css/style.css');
  const bf = css.slice(css.indexOf('全屏戰場'));
  assert.ok(bf.length > 3000, '戰場 CSS 區塊存在');
  for (const kw of ['body.in-battle:has(#tab-play.active) .topbar',
    '.battlefield {', 'position: fixed; inset: 0',
    'clip-path: polygon(7% 0, 93% 0, 100% 100%, 0 100%)',
    'aspect-ratio: 63/88; object-fit: contain',
    '.bf-fan .hand-card', 'rotate(var(--fan-rot',
    '.hand-card--selected', '.bf-rotate-overlay', '.bf-log-drawer',
    '.chat-drawer', 'min-height: 52px', 'width: 44px; height: 44px']) {
    assert.ok(bf.includes(kw), `戰場 CSS 缺 ${kw}`);
  }
  // 戰場卡圖不得用 cover 裁切
  assert.ok(!/\.battlefield[^{]*\{[^}]*object-fit: cover/.test(bf), '戰場卡圖不可裁切');
  ok('戰場 CSS：全屏/梯形/卡圖 contain 不裁切/扇形/抽屜/觸控≥44px');
}

// 7. SW 快取升版 + 新模組預快取
{
  const sw = read('client/sw.js');
  assert.match(sw, /bs-shell-v\d+/);
  assert.ok(sw.includes("'./js/battlefield.js'"), 'battlefield.js 需預快取');
  ok('SW 已升版並預快取 battlefield.js');
}

console.log(`\ntest-battlefield: ${passed} passed`);
