// 改進批次18 UI 測試（子任務C）：
// 1. 卡片搜尋進階：效果關鍵字（自由輸入＋常用 chip，中日別名）、
//    費用/BP 範圍滑桿邏輯（上限=以上不限、BP 啟動排除無 BP 卡）、清除狀態
// 2. 首次進站互動導覽：步驟指向、seen 旗標、邀請連結不自動跳、重看入口接線
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EFFECT_KEYWORD_CHIPS, COST_SLIDER_MAX, BP_SLIDER_MAX,
  clampRangePair, cardEffectText, cardMatchesEffect,
  cardMatchesRanges, advancedFilterActive,
} from '../../client/js/cardsUI.js';
import {
  ONBOARDING_SEEN_KEY, ONBOARDING_STEPS,
  onboardingSeen, markOnboardingSeen, resetOnboarding,
  shouldAutoStartOnboarding, clampStepIndex, startOnboarding,
} from '../../client/js/onboarding.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const read = (rel) => readFileSync(join(root, rel), 'utf-8');
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

function fakeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

// ---------- 1a. 效果關鍵字：chip 定義與中日別名 ----------
{
  const labels = EFFECT_KEYWORD_CHIPS.map((c) => c.label);
  for (const want of ['破壞', '抽牌', '煌臨', '回復', '疲勞', '封印']) {
    assert.ok(labels.includes(want), `chip 含 ${want}`);
  }
  // 只查效果文：卡名含破壞但效果沒有 → 不命中
  const nameOnly = { name: '破壞神', nameZh: '破壞神', textZh: '無效果', text: '' };
  assert.equal(cardMatchesEffect(nameOnly, { chips: ['破壞'] }), false);
  // 中文效果文命中
  assert.equal(cardMatchesEffect({ textZh: '破壞對手1隻精靈', text: '' }, { chips: ['破壞'] }), true);
  // 日文原文別名命中（破壊/ドロー/疲労/転醒）
  assert.equal(cardMatchesEffect({ textZh: '', text: '相手のスピリット1体を破壊する' }, { chips: ['破壞'] }), true);
  assert.equal(cardMatchesEffect({ textZh: '', text: 'カードをドローする' }, { chips: ['抽牌'] }), true);
  assert.equal(cardMatchesEffect({ textZh: '', text: '疲労状態にする' }, { chips: ['疲勞'] }), true);
  // chip 之間 AND
  const both = { textZh: '破壞對手精靈，自己抽1張牌', text: '' };
  assert.equal(cardMatchesEffect(both, { chips: ['破壞', '抽牌'] }), true);
  assert.equal(cardMatchesEffect(both, { chips: ['破壞', '封印'] }), false);
  // 自由輸入 terms 全部命中（AND），大小寫不敏感
  assert.equal(cardMatchesEffect({ textZh: '［Flash］回復這隻精靈', text: '' }, { terms: ['flash', '回復'] }), true);
  assert.equal(cardMatchesEffect({ textZh: '回復', text: '' }, { terms: ['回復', '破壞'] }), false);
  // 無條件全通過
  assert.equal(cardMatchesEffect({ textZh: '', text: '' }, {}), true);
  // textZh 背景覆寫後快取失效重建
  const card = { textZh: '', text: '破壊する' };
  assert.ok(cardEffectText(card).includes('破壊'));
  card.textZh = '破壞對手精靈';
  assert.ok(cardEffectText(card).includes('破壞'), 'textZh 更新後效果文重建');
  ok('效果關鍵字 chip/自由輸入（中日別名、AND、只查效果文）');
}

// ---------- 1b. 費用/BP 範圍 ----------
{
  assert.deepEqual(clampRangePair(5, 3, 0, 12), [3, 5], 'min>max 自動交換');
  assert.deepEqual(clampRangePair(-2, 99, 0, 12), [0, 12], '夾進邊界');
  assert.deepEqual(clampRangePair('x', undefined, 0, 15000), [0, 15000], '非數字退回邊界');

  const c = (cost, bp) => ({ cost, bp });
  assert.equal(cardMatchesRanges(c(3, 4000), {}), true, '預設全通過');
  assert.equal(cardMatchesRanges(c(30, 30000), {}), true, '上限拉滿=以上不限，極端值不被排除');
  assert.equal(cardMatchesRanges(c(2, 4000), { costMin: 3 }), false);
  assert.equal(cardMatchesRanges(c(7, 4000), { costMax: 6 }), false);
  assert.equal(cardMatchesRanges(c(13, 4000), { costMax: COST_SLIDER_MAX }), true, '費用上限 12 代表 12+');
  assert.equal(cardMatchesRanges(c(3, 2000), { bpMin: 3000 }), false);
  assert.equal(cardMatchesRanges(c(3, 9000), { bpMax: 8000 }), false);
  assert.equal(cardMatchesRanges(c(3, 20000), { bpMax: BP_SLIDER_MAX }), true, 'BP 上限 15000 代表 15000+');
  // BP 篩選啟動才排除無 BP 卡；未啟動不排除 Magic/Nexus
  assert.equal(cardMatchesRanges(c(3, null), {}), true);
  assert.equal(cardMatchesRanges(c(3, null), { bpMin: 1000 }), false);
  assert.equal(cardMatchesRanges(c(3, null), { bpMax: 5000 }), false);
  assert.equal(cardMatchesRanges(c(3, null), { costMin: 3, costMax: 3 }), true, '只動費用不影響無 BP 卡');

  assert.equal(advancedFilterActive({}), false);
  assert.equal(advancedFilterActive({ chips: ['破壞'] }), true);
  assert.equal(advancedFilterActive({ terms: ['抽'] }), true);
  assert.equal(advancedFilterActive({ costMin: 1 }), true);
  assert.equal(advancedFilterActive({ bpMax: 10000 }), true);
  ok('費用/BP 範圍（夾值、以上不限、無 BP 卡規則、清除鈕狀態）');
}

// ---------- 1c. 真卡池命中數合理＋疊加縮小 ----------
{
  const db = JSON.parse(read('shared/data/cards.json'));
  const cards = db.cards;
  assert.ok(cards.length > 10000, '真卡池載入');
  const count = (fn) => cards.filter(fn).length;
  const destroy = count((c) => cardMatchesEffect(c, { chips: ['破壞'] }));
  const draw = count((c) => cardMatchesEffect(c, { chips: ['抽牌'] }));
  const kourin = count((c) => cardMatchesEffect(c, { chips: ['煌臨'] }));
  const both = count((c) => cardMatchesEffect(c, { chips: ['破壞', '抽牌'] }));
  assert.ok(destroy > 3000 && draw > 1500 && kourin > 1000, `chip 命中數合理（破壞${destroy}/抽牌${draw}/煌臨${kourin}）`);
  assert.ok(both > 0 && both < Math.min(destroy, draw), 'chip 疊加（AND）結果縮小');
  const cheapBig = count((c) => cardMatchesRanges(c, { costMax: 3, bpMin: 6000 }));
  assert.ok(cheapBig > 0 && cheapBig < count((c) => cardMatchesRanges(c, { costMax: 3 })), '費用+BP 疊加縮小');
  const noBpExcluded = count((c) => cardMatchesRanges(c, { bpMin: 1000 }));
  assert.ok(noBpExcluded < cards.length && cards.filter((c) => c.bp == null).every((c) => !cardMatchesRanges(c, { bpMin: 1000 })));
  ok(`真卡池：破壞${destroy} 抽牌${draw} 煌臨${kourin} 兩者${both} 低費大BP${cheapBig}`);
}

// ---------- 1d. cardsUI 接線（靜態） ----------
{
  const src = read('client/js/cardsUI.js');
  for (const id of ['card-effect-search', 'card-cost-min', 'card-cost-max', 'card-bp-min', 'card-bp-max', 'card-adv-clear']) {
    assert.ok(src.includes(`id="${id}"`), `cardsUI 有 #${id}`);
  }
  assert.ok(src.includes('data-effect-chip'), 'chip 按鈕渲染');
  assert.ok(src.includes('aria-pressed'), 'chip 有 aria-pressed');
  assert.ok(!src.includes('card-cost-filter'), '舊費用粗分下拉已移除（改滑桿）');
  assert.ok(src.includes('cardMatchesEffect(c, advState)') && src.includes('cardMatchesRanges(c, advState)'), 'renderNow 疊加進階篩選');
  assert.ok(src.includes('selectedChips.clear()'), '清除進階篩選清 chip');
  ok('cardsUI 進階篩選接線');
}

// ---------- 2a. 導覽步驟與 seen 旗標 ----------
{
  assert.ok(ONBOARDING_STEPS.length >= 5 && ONBOARDING_STEPS.length <= 8, '步驟數適中');
  const indexHtml = read('client/index.html');
  for (const step of ONBOARDING_STEPS) {
    assert.ok(step.title && step.body.length >= 20, `步驟 ${step.id} 有繁中文案`);
    const tab = step.target.match(/data-tab="(\w+)"/);
    if (tab) assert.ok(indexHtml.includes(`data-tab="${tab[1]}"`), `步驟 ${step.id} 指向存在的頁籤 ${tab[1]}`);
    if (step.target.startsWith('#')) assert.ok(indexHtml.includes(`id="${step.target.slice(1)}"`), `步驟 ${step.id} 指向存在的 #${step.target.slice(1)}`);
  }
  const st = fakeStorage();
  assert.equal(onboardingSeen(st), false);
  markOnboardingSeen(st);
  assert.equal(st.getItem(ONBOARDING_SEEN_KEY), '1');
  assert.equal(onboardingSeen(st), true);
  resetOnboarding(st);
  assert.equal(onboardingSeen(st), false);
  assert.equal(clampStepIndex(-1, 6), 0);
  assert.equal(clampStepIndex(99, 6), 5);
  assert.equal(clampStepIndex(2, 6), 2);
  // Node 無 DOM：startOnboarding 安全回 false，不拋錯
  assert.equal(startOnboarding({ force: true, storage: st }), false);
  ok('導覽步驟指向/seen 旗標/步進夾值');
}

// ---------- 2b. 自動啟動條件與 app/index/CSS 接線 ----------
{
  assert.equal(shouldAutoStartOnboarding({ seen: false, search: '' }), true, '首次進站自動跳');
  assert.equal(shouldAutoStartOnboarding({ seen: true, search: '' }), false, '看過不再自動跳');
  assert.equal(shouldAutoStartOnboarding({ seen: false, search: '?room=ABC123' }), false, '邀請進房不擋路');
  assert.equal(shouldAutoStartOnboarding({ seen: false, search: '?friend=XYZ' }), false, '好友連結不擋路');

  const indexHtml = read('client/index.html');
  assert.ok(indexHtml.includes('id="onboarding-btn"'), '導覽列有重看入口');
  const app = read('client/js/app.js');
  assert.ok(app.includes("import('./onboarding.js')"), 'app 動態載入導覽（不進首屏）');
  assert.ok(app.includes('bs_onboarding_seen_v1'), 'app 先查 seen 旗標');
  assert.ok(app.includes('onDone: () => { maybeOpenTutorial(); }'), '導覽結束才接教學（不雙彈）');
  assert.ok(app.includes('startOnboarding({ force: true })'), '重看入口 force 啟動');

  const css = read('client/css/style.css');
  const tail = css.slice(css.indexOf('批次18'));
  for (const sel of ['.adv-filter', '.effect-chip--on', '.adv-range-row', '.onboarding-card', '.onboarding-highlight']) {
    assert.ok(tail.includes(sel), `CSS 尾端有 ${sel}`);
  }
  assert.ok(tail.includes('@media (max-width: 759.98px)'), '手機版用 759.98px 保護慣例');
  assert.ok(tail.includes('env(safe-area-inset-bottom'), '導覽卡避開手機安全區');
  ok('導覽自動啟動條件與接線/CSS');
}

console.log(`\n全部通過：${passed} 組`);
