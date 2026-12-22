// 新手教學測試：引導內容完整性 + 教學對局步驟提示對照。
import assert from 'node:assert/strict';
import { TUTORIAL_PAGES, stepHint } from '../../client/js/tutorial.js';

let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

// 1. 引導頁涵蓋必要主題
{
  assert.ok(TUTORIAL_PAGES.length >= 6, '教學至少 6 頁');
  const all = TUTORIAL_PAGES.map((p) => p.title + p.body).join('\n');
  for (const kw of ['5 點生命', '儲備區', '棄核區', '虛空', '折抵', '最低放置能量',
    '開始', 'Core', '抽牌', '復甦', '主要', '攻擊', '第二主要', '結束',
    '攔截', '疲勞', '符號', 'Flash', '爆發', '牌庫為 0']) {
    assert.ok(all.includes(kw), `教學內容應提到「${kw}」`);
  }
  ok('引導內容涵蓋目標/核心/費用/八步驟/攻擊攔截/Flash/爆發');
}

// 2. 步驟提示：主要步驟/攻擊/Flash/攔截/對手回合/結束
{
  const base = { winner: null, isMyTurn: true, turnNumber: 3, reserve: 4, myFieldCount: 2, hasAffordableHand: true, hasAttacker: true };
  assert.match(stepHint({ ...base, step: 'main' }), /主要步驟/);
  assert.match(stepHint({ ...base, step: 'main', turnNumber: 1, myFieldCount: 0 }), /先攻第一回合/);
  assert.match(stepHint({ ...base, step: 'main', hasAffordableHand: false }), /打不起/);
  assert.match(stepHint({ ...base, step: 'attack' }), /宣告攻擊/);
  assert.match(stepHint({ ...base, step: 'attack', hasAttacker: false }), /沒有可攻擊/);
  assert.match(stepHint({ ...base, step: 'core' }), /Core/);
  assert.match(stepHint({ ...base, step: 'attack', flashPhase: 'preBlock', isFlashPriority: true }), /Flash.*攔截宣告前/);
  assert.match(stepHint({ ...base, step: 'attack', flashPhase: 'postBlock', isFlashPriority: false }), /等對手/);
  assert.match(stepHint({ ...base, step: 'attack', isBlockDecision: true, isMyTurn: false }), /攔截/);
  assert.match(stepHint({ ...base, step: 'main', isMyTurn: false }), /對手回合/);
  assert.match(stepHint({ ...base, step: 'main', pendingEffectChoiceMine: true }), /選擇|目標/);
  assert.match(stepHint({ ...base, step: 'attack', pendingBurstMine: true }), /爆發/);
  assert.equal(stepHint({ ...base, step: 'main', winner: 0 }), null, '對局結束不顯示提示');
  ok('步驟提示對照（主要/攻擊/Flash/攔截/選目標/爆發/對手回合）');
}

console.log(`\ntest-tutorial: ${passed} 項通過`);
