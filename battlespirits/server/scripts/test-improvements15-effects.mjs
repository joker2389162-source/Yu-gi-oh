// 改進批次15 子任務（效果覆蓋率批次16）測試：
// 覆蓋率 98.7%/完整 93.4%/未解析 453 → 可結算 99.989%（36146/36150，
// 剩 4 條 Q&A 污染條款誠實未解析）/完整 95.8%/部分 1510（標準賽完整
// 100%、魔法完整 95.9%）的新模式真結算解析與引擎判定。
// 執行：node server/scripts/test-improvements15-effects.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

import { splitClauses, parseActions, parseCardEffects, effectCoverage } from '../../shared/engine/effects.js';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { Game } from '../../shared/engine/game.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const readJson = (rel) => JSON.parse(readFileSync(join(root, rel), 'utf-8'));
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

const parse = (text) => splitClauses(text).map((c) => { parseActions(c); return c; });
const acts = (text) => parse(text).flatMap((c) => c.actions);
const find = (text, type) => acts(text).find((a) => a.type === type);
const cards = readJson('shared/data/cards.json').cards
  .filter((c) => !c.id.startsWith('DEMO'));
const cardById = (id) => cards.find((c) => c.id === id);

// 1. 審計修正解析（freeOnly/手元限定/配置限定名/対象状態疲勞/使用限定）
{
  const a = find('［Lv1］お互い、コストを支払わなければブレイヴを召喚できない。', 'playRestriction');
  assert.ok(a && a.freeOnly === true && a.target === 'both',
    'コストを支払わなければ＝freeOnly（修正：舊版誤封所有勇者召喚）');
  const b = find('［Lv1］相手は手元にあるカードを使えない。', 'playRestriction');
  assert.ok(b && b.handZoneOnly === true && b.target === 'opponent');
  const c = find('［Lv1］このカードは「テスト」以外の効果では配置できない。', 'protection');
  assert.ok(c && c.deployOnlyByName === 'テスト',
    '配置限定捕捉實際卡名（修正：舊版布林值導致永遠不可配置）');
  const d = find('［Lv1］相手のスピリット1体を指定する。それが、回復状態なら疲労させ、疲労状態なら、重疲労させる。', 'exhaust');
  assert.ok(d && d.heavyIfExhausted === true);
  const e = find('［Lv1］自分のスピリットが0体で自分のトラッシュにスピリットカードが0枚のときしか使えない。1枚ドローする。', 'useRestriction');
  assert.ok(e && e.onlyWhenEmpty === true);
  const clause = parse('［Lv1］自分のスピリットが0体で自分のトラッシュにスピリットカードが0枚のときしか使えない。1枚ドローする。')[0];
  assert.equal(clause.conditionalIgnored, false, '使用限定已由引擎判定，不算部分解析');
  ok('審計修正解析（freeOnly/手元/配置名/重疲勞/使用限定）');
}

// 2. 引用授予不切條款/選擇效果只取第一選項/分身註記不算未判定條件
{
  const cs = parse('［Lv1］自分の手札にある系統：「学園」を持つカードすべては、“［フラッシュ］自分はデッキの下から1枚ドローする”を持つコスト3のマジックカードとして使用できる。');
  assert.equal(cs.length, 1, '引用內的［フラッシュ］不切條款');
  assert.ok(cs[0].actions.some((a) => a.type === 'grantQuote'));
  // BSC28-CP02 同條款多選項：只保留第一選項＋chooseEffect，不同時結算全部
  const kirika = parseCardEffects(cardById('BSC28-CP02'));
  const chooseClause = kirika.find((cl) => cl.actions.some((a) => a.type === 'chooseEffect'));
  assert.ok(chooseClause, 'BSC28-CP02 有 chooseEffect');
  assert.equal(chooseClause.actions.length, 2, '同條款選項只保留第一選項');
  // CB17-065 後續子條款選項：chooseEffect 為唯一動作，引擎自動選第一項
  const revol = parseCardEffects(cardById('CB17-065'));
  const sole = revol.find((cl) => cl.actions.some((a) => a.type === 'chooseEffect'));
  assert.ok(sole && sole.actions.length === 1);
  ok('引用授予切分/選擇效果第一選項');
}

// 3. 標準賽原 9 條部分解析條款現全完整解析
{
  const ids = ['26RBS02-033', '26RBS02-079', '26RBS01-106', '26RBS01-123',
    '26RBS01-X06', '26RBS01-X14', '26RCB01-032', '26RCB01-051', '26RCB01-059'];
  for (const id of ids) {
    const clauses = parseCardEffects(cardById(id));
    assert.ok(clauses.length > 0, `${id} 有條款`);
    for (const cl of clauses) {
      assert.ok(cl.actions.length > 0, `${id} 條款有動作：${cl.body}`);
      assert.equal(cl.conditionalIgnored, false, `${id} 條件已判定：${cl.body}`);
    }
  }
  // 棄卻區符號視為（SD53-005）/使用限定（BS66-080）/勇者付費（P040）
  assert.ok(parseCardEffects(cardById('SD53-005'))
    .some((cl) => cl.actions.some((a) => a.type === 'colorSymbolTreat'
      && a.trashKeyword)));
  assert.ok(parseCardEffects(cardById('BS66-080'))
    .some((cl) => cl.actions.some((a) => a.type === 'useRestriction')));
  assert.ok(parseCardEffects(cardById('P040'))
    .some((cl) => cl.actions.some((a) => a.type === 'playRestriction'
      && a.freeOnly)));
  // Q&A 污染條款誠實保持未解析，不灌水
  const faq = parseCardEffects(cardById('BS46-X02'));
  assert.ok(faq.every((cl) => cl.actions.length === 0),
    'BS46-X02 Q&A 條款保持未解析');
  ok('標準賽 9 卡完整解析/代表卡/Q&A 誠實未解析');
}

// 4. 引擎條件真判定（消滅/計數奇數/魂核心/爆發設置/攻擊攔截事件）
{
  const db = createCardDatabase({
    cardsData: readJson('shared/data/cards.json'),
    setsData: readJson('shared/data/sets.json'),
    banlistData: readJson('shared/data/banlist.json'),
    symbolsData: readJson('shared/data/symbols.json'),
  });
  const starters = readJson('shared/data/starters.json').starters;
  const deck = starters.find((s) => s.id === 'STD-RED') || starters[0];
  const inst = (uid, cardId, cores) => ({
    uid, cardId, cores, summonedTurn: 0, exhausted: false,
    blockedThisTurn: false, attackedThisTurn: false, awakened: false,
    kourinStack: [cardId], bravedWith: [], bpModifiers: [], underCards: [],
  });
  const spirit = cardById('26RBS02-001');
  const g = new Game([deck, deck], db, { seed: 21 });
  g.start();
  const src = inst('src', spirit.id, [1, 1]);
  g._p(0).field = [src];
  g._p(1).field = [];

  const vanishClause = parse('［Lv1］相手のスピリットが消滅していたなら、1枚ドローする。')[0];
  assert.equal(vanishClause.conditionalIgnored, false);
  assert.equal(g._conditionMet(vanishClause, 0, src), false, '未消滅條件不成立');
  g._bumpEvent('vanished', 1, 1, spirit.id);
  assert.equal(g._conditionMet(vanishClause, 0, src), true, '對手消滅事件條件成立');

  const counterClause = parse('［Lv1］自分のカウントが奇数か5以上のとき、1枚ドローする。')[0];
  g._p(0).counter = 2;
  assert.equal(g._conditionMet(counterClause, 0, src), false, '計數2條件不成立');
  g._p(0).counter = 3;
  assert.equal(g._conditionMet(counterClause, 0, src), true, '計數奇數條件成立');
  g._p(0).counter = 6;
  assert.equal(g._conditionMet(counterClause, 0, src), true, '計數>=5條件成立');

  const soulClause = parse('［Lv1］ソウルコアが自分のリザーブにある間、1枚ドローする。')[0];
  g._p(0).soulCoreInReserve = false;
  assert.equal(g._conditionMet(soulClause, 0, src), false, '魂核心不在儲備條件不成立');
  g._p(0).soulCoreInReserve = true;
  assert.equal(g._conditionMet(soulClause, 0, src), true, '魂核心在儲備條件成立');

  const burstClause = parse('［Lv1］相手のバーストがセットされている間、1枚ドローする。')[0];
  g._p(1).burstZone = [];
  assert.equal(g._conditionMet(burstClause, 0, src), false, '對手未設置爆發條件不成立');
  g._p(1).burstZone = [{ uid: 'b1', cardId: spirit.id }];
  assert.equal(g._conditionMet(burstClause, 0, src), true, '對手設置爆發條件成立');

  const attackClause = parse('［Lv1］自分のスピリットがアタックしたとき、1枚ドローする。')[0];
  assert.equal(g._conditionMet(attackClause, 0, src), false, '未攻擊條件不成立');
  src.exhausted = true; // 宣告攻擊時攻擊者疲勞（既有判定依據）
  g._bumpEvent('attacked', 0, 1, spirit.id);
  assert.equal(g._conditionMet(attackClause, 0, src), true, '攻擊事件條件成立');

  const blockClause = parse(`［Lv1］自分の「${spirit.name}」がブロックしたとき、1枚ドローする。`)[0];
  assert.equal(g._conditionMet(blockClause, 0, src), false, '未攔截條件不成立');
  g._bumpEvent('blocked', 0, 1, spirit.id);
  assert.equal(g._conditionMet(blockClause, 0, src), true, '具名攔截事件條件成立');
  ok('引擎條件真判定（消滅/計數/魂核心/爆發/攻擊攔截）');
}

// 5. 引擎真結算（重疲勞/手元限定不誤封/爆發保護/分身禁止合體）
{
  const db = createCardDatabase({
    cardsData: readJson('shared/data/cards.json'),
    setsData: readJson('shared/data/sets.json'),
    banlistData: readJson('shared/data/banlist.json'),
    symbolsData: readJson('shared/data/symbols.json'),
  });
  const starters = readJson('shared/data/starters.json').starters;
  const deck = starters.find((s) => s.id === 'STD-RED') || starters[0];
  const inst = (uid, cardId, cores) => ({
    uid, cardId, cores, summonedTurn: 0, exhausted: false,
    blockedThisTurn: false, attackedThisTurn: false, awakened: false,
    kourinStack: [cardId], bravedWith: [], bpModifiers: [], underCards: [],
  });
  const spirit = cardById('26RBS02-001');
  const g = new Game([deck, deck], db, { seed: 22 });
  g.start();
  const src = inst('src', spirit.id, [1, 1]);
  g._p(0).field = [src];

  // 已疲勞對手被指定 → 重疲勞（heavyExhaustedTurn 記錄，回復步驟跳過一次）
  const oppExhausted = inst('oe', spirit.id, [1, 1]);
  oppExhausted.exhausted = true;
  g._p(1).field = [oppExhausted];
  const exhClause = parse('［Lv1］相手のスピリット1体を指定する。それが、回復状態なら疲労させ、疲労状態なら、重疲労させる。')[0];
  g._resolveAction(0, src, exhClause,
    exhClause.actions.find((a) => a.type === 'exhaust'));
  assert.equal(oppExhausted.heavyExhaustedTurn, g.turnCounter, '疲勞狀態真重疲勞');

  // 手元限定：一般手牌打出不封鎖，明確手元來源才封鎖
  const holderClause = parse('［Lv1・Lv2］相手は手元にあるカードを使えない。')[0];
  const origAll = g._allClauses.bind(g);
  g._allClauses = (i) => (i === src ? [{ clause: holderClause }] : origAll(i));
  assert.equal(g._playRestrictionBlocks(1, spirit, null), false,
    '手元限定不誤封一般打出（修正）');
  assert.equal(g._playRestrictionBlocks(1, spirit, 'handZone'), true,
    '手元來源真封鎖');
  g._allClauses = origAll;

  // 爆發保護：持有 protection burst 條款的爆發不被破棄
  const burstCard = cards.find((c) => parseCardEffects(c)
    .some((cl) => cl.actions.some((a) => a.type === 'protection' && a.burst)));
  assert.ok(burstCard, '存在爆發保護卡');
  g._p(1).burstZone = [{ uid: 'bp1', cardId: burstCard.id }];
  assert.equal(g._burstProtected(1, burstCard.id), true, '爆發保護真判定');
  g._p(1).burstZone = [{ uid: 'bp2', cardId: spirit.id }];
  assert.equal(g._burstProtected(1, spirit.id), false, '無保護爆發不誤判');

  // 分身禁止合體/煌臨宿主
  const clone = inst('clone1', spirit.id, [1, 1]);
  clone.isClone = true;
  g._p(0).field = [clone];
  assert.equal(g.canBrave(0, clone, spirit.id), false, '分身不可合體宿主');
  ok('引擎真結算（重疲勞/手元限定/爆發保護/分身禁止）');
}

// 6. 覆蓋率下限（同 tools/effect-coverage.mjs 量測）
{
  const pct = (cov) => ({
    settled: (cov.clauseParsed + cov.clausePartial) / cov.clauseTotal,
    full: cov.clauseParsed / cov.clauseTotal,
    partial: cov.clausePartial,
    unparsed: cov.clauseTotal - cov.clauseParsed - cov.clausePartial,
  });
  const all = pct(effectCoverage(cards));
  const std = pct(effectCoverage(cards.filter((c) =>
    ['26RBS01', '26RBS02', '26RCB01', '26RSD07'].includes(c.set))));
  const magic = pct(effectCoverage(cards.filter((c) => c.type === 'magic')));
  console.log(`  全部：可結算 ${(all.settled * 100).toFixed(2)}%、完整 ${(all.full * 100).toFixed(1)}%、部分 ${all.partial}、未解析 ${all.unparsed}`);
  console.log(`  標準：可結算 ${(std.settled * 100).toFixed(1)}%、完整 ${(std.full * 100).toFixed(1)}%、未解析 ${std.unparsed}`);
  console.log(`  魔法：可結算 ${(magic.settled * 100).toFixed(1)}%、完整 ${(magic.full * 100).toFixed(1)}%、未解析 ${magic.unparsed}`);
  assert.ok(all.settled >= 0.990, '全部可結算 >= 99.0% 目標');
  assert.ok(all.full > 0.934, '全部完整高於批次14 的 93.4%');
  assert.ok(all.partial < 1929, '部分解析低於批次14 的 1929');
  assert.ok(all.unparsed <= 4, '未解析僅剩 Q&A 污染條款');
  assert.equal(std.unparsed, 0, '標準賽未解析 0');
  assert.ok(std.full >= 1, '標準賽完整 100%');
  assert.ok(magic.settled >= 1, '魔法可結算 100%');
  assert.ok(magic.full > 0.929, '魔法完整高於批次14 的 92.9%');
  ok('覆蓋率下限（全部/標準/魔法）');
}

console.log(`\ntest-improvements15-effects: ${passed} passed`);
