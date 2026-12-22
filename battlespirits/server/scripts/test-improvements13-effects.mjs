// 改進批次13（效果+預組平衡）測試：
// 效果覆蓋率 97.8%→98.2%（未解析 796→645）的措辭變體真結算解析，
// 與標準預組平衡換卡（紫補強/黃壓制/紅補強）的合法性與構成下限。
// 執行：node server/scripts/test-improvements13-effects.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

import { splitClauses, parseActions, parseCardEffects, effectCoverage } from '../../shared/engine/effects.js';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { validateDeck } from '../../shared/engine/format.js';
import { Game } from '../../shared/engine/game.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const readJson = (rel) => JSON.parse(readFileSync(join(root, rel), 'utf-8'));
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

const parse = (text) => splitClauses(text).map((c) => { parseActions(c); return c; });
const acts = (text) => parse(text).flatMap((c) => c.actions);
const find = (text, type) => acts(text).find((a) => a.type === type);

// 1. 核心移除變體（無体數/逗號+相手が/上にあるコア/擇一目的地/全體ずつ）
{
  const a = find('［フラッシュ］相手のスピリットのコア3個を、相手が相手のリザーブに置く。', 'coreRemove');
  assert.ok(a && a.count === 3 && a.to === 'reserve' && a.side === 'opponent');
  const b = find('［Lv1］相手のスピリット1体の上に置いてあるコア1個を、相手のリザーブに置く。', 'coreRemove');
  assert.ok(b && b.count === 1 && b.targets === 1);
  const c = find('［Lv1］相手のスピリットのコア1個をリザーブ/トラッシュに置く。', 'coreRemove');
  assert.ok(c && c.to === 'reserve');
  const d = find('［フラッシュ］疲労状態の相手のスピリット/アルティメットすべてのコア3個ずつを、相手のトラッシュに置く。', 'coreRemove');
  assert.ok(d && d.all && d.count === 3 && d.to === 'trash');
  const e = find('［Lv1］相手のスピリット/リザーブのコア3個をトラッシュに置く。', 'coreRemove');
  assert.ok(e && e.count === 3 && e.to === 'trash');
  const f = find('［Lv1］お互いのスピリット上のコア1個をお互いのトラッシュに置く。', 'coreRemove');
  assert.ok(f && acts('［Lv1］お互いのスピリット上のコア1個をお互いのトラッシュに置く。')
    .filter((x) => x.type === 'coreRemove').length === 2, '雙方各移除');
  ok('核心移除措辭變體（真結算）');
}

// 2. 虛空核心放置/儲備核心→生命/棄核核心→場上變體
{
  assert.ok(find('［Lv1］ボイドからこのスピリット上にコア1個を置く。', 'coreToSelf'));
  const all = find('［メイン］ボイドから、コア1個ずつを系統：「氷姫」を持つ自分のスピリットすべての上に置く。', 'coreToOwnSpirit');
  assert.ok(all && all.all && all.family === '氷姫');
  assert.ok(find('［メイン］スピリット1体の上にボイドからコア4個を置く。', 'coreToOwnSpirit'));
  const life = find('［フラッシュ］リザーブから、自分のライフにコア1個を置く。', 'coreToLife');
  assert.ok(life && life.count === 1);
  assert.ok(find('［Lv1］自分のトラッシュのコアを、好きなだけこのスピリットに置ける。', 'coreFromTrash'));
  const soul = find('［Lv1］自分のトラッシュにあるソウルコアをこのアルティメットに置くことができる。', 'coreFromTrash');
  assert.ok(soul && soul.soulCore);
  ok('核心放置/生命/棄核回收變體');
}

// 3. BP 固定值變體（LvBP/全體BP0/そのスピリット型）
{
  const a = find('［フラッシュ］このターンの間、相手のスピリット/アルティメット1体のBPを1000にする。', 'bpSet');
  assert.ok(a && a.bp === 1000 && a.side === 'opponent');
  const b = find('［Lv1］相手のスピリットすべてのLv2BPを1000にする。', 'bpSet');
  assert.ok(b && b.all && b.bp === 1000);
  const c = find('［Lv1］お互いのアルティメットすべてのLv3/Lv4/Lv5BPを1000にする。', 'bpSet');
  assert.ok(c && acts('［Lv1］お互いのアルティメットすべてのLv3/Lv4/Lv5BPを1000にする。')
    .filter((x) => x.type === 'bpSet').length === 2, '雙方 BP 固定');
  const d = find('［Lv1］自分の黄のシンボルが10個以上あるとき、相手のスピリット/アルティメットすべてをBP0にする。', 'bpSet');
  assert.ok(d && d.bp === 0 && d.all);
  ok('BP 固定值變體');
}

// 4. 費用修正變體（手札魔法減費/場上全體をコスト±N/すべてのコストを±N）
{
  const a = find('［Lv1］自分の手札にあるマジックカードすべてのコストを-1する。', 'costDownNamed');
  assert.ok(a && a.cardType === 'magic' && a.amount === 1);
  const b = find('［Lv1］自分の黄のアルティメットすべてをコスト+2する。', 'costUpNamed');
  assert.ok(b && b.fieldOnly && b.color === 'yellow' && b.amount === 2 && b.scope === 'ownTarget');
  const c = find('［Lv1］相手のアルティメットすべてのコストを-2する。', 'costUpNamed');
  assert.ok(c && c.amount === -2 && c.scope === 'opponentTarget');
  const d = find('［Lv1］系統：「天霊」を持つ自分のアルティメットすべてをコスト+2する。', 'costUpNamed');
  assert.ok(d && d.family === '天霊');
  ok('費用修正變體（playCost/_matchesSpec 真判定）');
}

// 5. 靜態封鎖/保護變體（棄卻回手/核心下限/Flash時機/棄核回儲備）
{
  const a = find('［Lv1］相手は、トラッシュからカードを手札に戻せない。', 'trashProtection');
  assert.ok(a && a.both === false);
  const b = find('［Lv1］お互い、トラッシュからカードを手札に加えられない。', 'trashProtection');
  assert.ok(b && b.both === true);
  const c = find('［Lv1］お互い、スピリット/アルティメットすべての、（ソウルコア）以外のコアを取り除けない。', 'coreProtection');
  assert.ok(c && c.minCores === -2);
  const d = find('［Lv1］スピリットすべての（ソウルコア）以外のコアは、取り除くことができない。', 'coreProtection');
  assert.ok(d && d.minCores === -2);
  const e = find('［Lv1］系統：「忍風」を持つ自分のスピリットすべては、相手の効果でコアが3個より少なくならない。', 'coreProtection');
  assert.ok(e && e.minCores === 3);
  const f = find('［Lv1］相手はフラッシュタイミングを行えない。', 'flashLock');
  assert.ok(f && f.target === 'opponent');
  assert.ok(find('［Lv1］相手は、相手のトラッシュのコア2個を相手のリザーブに戻せない。', 'coreReturnLock'));
  assert.ok(find('［Lv1］このスピリットは回復しない。', 'refreshRestriction'));
  ok('靜態封鎖/保護變體');
}

// 6. 棄手牌/回牌庫/步驟結束/強制攻擊/指定封生命變體
{
  const a = find('［Lv1］自分は、相手の手札を3枚になるように、内容を見ないで破棄できる。', 'discardDownTo');
  assert.ok(a && a.side === 'opponent' && a.total === 3);
  assert.ok(find('［Lv1］自分は手札1枚を選んで破棄する。', 'discardOwnHand'));
  const c = find('［メイン］相手の手元にあるカードすべてを破棄する。', 'discardOpponentHand');
  assert.ok(c && c.count === 99);
  assert.ok(find('［Lv1］相手のスピリット1体をデッキの上か下に戻す。', 'bottomDeck'));
  assert.ok(find('［Lv1］スピリット1体を、その持ち主の手札に戻す。', 'bounce'));
  assert.ok(find('［Lv1］自分か相手のスピリット1体を持ち主のデッキの一番上に戻す。', 'topDeck'));
  assert.ok(find('［フラッシュ］ただちにアタックステップを終了させる。', 'endAttackStep'));
  assert.ok(find('［フラッシュ］今行っているバトルをただちに終了させる。', 'endBattle'));
  const i = find('［メイン］相手のスピリット/アルティメット1体を指定する。このターンの間、そのスピリット/アルティメットは、可能ならアタックする。', 'forcedAttack');
  assert.ok(i && i.side === 'opponent');
  assert.ok(find('［Lv1］このスピリットは可能なら必ずアタック/ブロックする。', 'mustAttack'));
  const k = find('［フラッシュ］相手のスピリット2体を指定する。このターンの間、自分のライフは、そのスピリットから減らされない。', 'lifeBlockTarget');
  assert.ok(k && k.targets === 2);
  ok('棄手牌/回牌庫/步驟/強制攻擊變體');
}

// 7. 破壞/召喚/魔法使用/付費攔截/符號/強化變體
{
  const a = acts('［Lv1］BP3000以下のスピリットすべてを破壊する。')
    .filter((x) => x.type === 'destroy');
  assert.equal(a.length, 2, '雙方全體破壞');
  assert.ok(a.every((x) => x.all && x.bpMax === 3000));
  assert.ok(find('［Lv1］バトル終了時、このスピリットは破壊される。', 'destroy'));
  assert.ok(find('［Lv1］自分の手札/手元にある系統：「創造」を持つカード1枚を召喚する。', 'summonFree'));
  assert.ok(find('［Lv1］自分の手札にあるマジックカード1枚をコストを支払わずに使用する。', 'freeMagicHand'));
  const e = find('［Lv1］相手は、コア3個以上の相手のスピリット1体を破壊しなければブロックできない。', 'combatPayRestriction');
  assert.ok(e && e.payKind === 'destroyOwn');
  const f = find('［Lv1］相手は、手札にあるマジックカード1枚を破棄しなければブロックできない。', 'combatPayRestriction');
  assert.ok(f && f.payKind === 'discardHand');
  assert.ok(find('［Lv1］このスピリットは赤/紫/緑/白/黄/青として扱うシンボル1つを得る。', 'symbolAdd'));
  const h = find('［フラッシュ］相手のスピリット/アルティメット1体のシンボルを0に固定する。', 'symbolSet');
  assert.ok(h && h.count === 0 && h.side === 'opponent');
  const i = find('［Lv1］このスピリットの「BP破壊効果」の上限を+10000し、その対象をすべてにする。', 'enhance');
  assert.ok(i && i.kind === 'destroy' && i.amount === 10000);
  const j = find('［Lv1］自分の【粉砕】で破棄する枚数を+3枚する。', 'enhance');
  assert.ok(j && j.kind === 'mill' && j.amount === 3);
  ok('破壞/召喚/魔法/付費攔截/符號/強化變體');
}

// 8. 真實卡抽查：批次13 前未解析的代表卡現在有真結算動作
{
  const cards = readJson('shared/data/cards.json').cards;
  const byId = new Map(cards.map((c) => [c.id, c]));
  const cases = [
    ['BS62-026', 'coreRemove'], ['BS35-090', 'coreRemove'],
    ['BS10-033', 'coreToSelf'], ['BS41-051', 'bpSet'],
    ['BS31-059', 'costDownNamed'], ['BS26-X01', 'costUpNamed'],
    ['BS13-044', 'trashProtection'], ['BS41-031', 'coreProtection'],
    ['BS66-XV03', 'flashLock'], ['BS60-X06', 'discardDownTo'],
    ['BS44-X04', 'bottomDeck'], ['BSC32-038', 'endAttackStep'],
    ['BS35-094', 'forcedAttack'], ['BS53-073', 'lifeBlockTarget'],
    ['PX01', 'destroy'], ['BS34-043', 'freeMagicHand'],
    ['BS63-028', 'combatPayRestriction'], ['P17-06', 'symbolAdd'],
    ['BS06-105', 'coreToLife'], ['BS48-RV001', 'coreFromTrash'],
  ];
  for (const [id, type] of cases) {
    const card = byId.get(id);
    assert.ok(card, `${id} 存在`);
    assert.ok(parseCardEffects(card).some((cl) => cl.actions.some((a) => a.type === type)),
      `${id} 應解析出 ${type}`);
  }
  ok('真實卡代表抽查（20 張）');
}

// 9. 引擎真結算：coreRemove/bpSet/discardDownTo/trashProtection/costDownNamed
{
  const db = createCardDatabase({
    cardsData: readJson('shared/data/cards.json'),
    setsData: readJson('shared/data/sets.json'),
    banlistData: readJson('shared/data/banlist.json'),
    symbolsData: readJson('shared/data/symbols.json'),
  });
  const starters = readJson('shared/data/starters.json').starters;
  const deck = starters.find((s) => s.id === 'STD-RED');
  const inst = (uid, cardId, cores) => ({
    uid, cardId, cores, summonedTurn: 0, exhausted: false,
    blockedThisTurn: false, attackedThisTurn: false, awakened: false,
    kourinStack: [cardId],
  });
  const g = new Game([deck, deck], db, { seed: 13 });
  g.start();
  const oppSpirit = db.allCards().find((c) => c.type === 'spirit' && c.cost >= 4 && !c.id.startsWith('DEMO'));
  const target = inst('t1', oppSpirit.id, [1, 1, 1, 1]);
  g._p(1).field = [target];
  g._p(1).reserve = 0;
  const coreClause = parse('［フラッシュ］相手のスピリットのコア3個を、相手が相手のリザーブに置く。')[0];
  g._resolveAction(0, null, coreClause, coreClause.actions.find((a) => a.type === 'coreRemove'));
  assert.equal(target.cores.length, 1, 'coreRemove 真移除 3 核心');
  assert.equal(g._p(1).reserve, 3, '核心回對手儲備');
  const bpClause = parse('［フラッシュ］相手のスピリット/アルティメット1体のBPを1000にする。')[0];
  g._resolveAction(0, null, bpClause, bpClause.actions.find((a) => a.type === 'bpSet'));
  assert.equal(g.effectiveBp(target), 1000, 'bpSet 真固定 BP');
  g._p(1).hand = [oppSpirit.id, oppSpirit.id, oppSpirit.id, oppSpirit.id, oppSpirit.id];
  const discClause = parse('［Lv1］自分は、相手の手札を3枚になるように、内容を見ないで破棄できる。')[0];
  g._resolveAction(0, null, discClause, discClause.actions.find((a) => a.type === 'discardDownTo'));
  assert.equal(g._p(1).hand.length, 3, 'discardDownTo 真棄到 3 枚');
  // trashProtection：持有者場上條款擋下對手棄卻區回收
  const holder = db.allCards().find((c) => c.id === 'BS13-044');
  g._p(0).field = [inst('h1', holder.id, [1, 1, 1, 1])]; // Lv2 需 4 核心
  assert.equal(g._trashProtected(1), true, '對手棄卻區被封鎖');
  assert.equal(g._trashProtected(0), false, '持有者自己不受影響');
  // costDownNamed：手札魔法全體減費真套用 playCost
  const discounter = db.allCards().find((c) => c.id === 'BS31-059');
  const magic = db.allCards().find((c) => c.type === 'magic' && c.cost >= 3 && !c.id.startsWith('DEMO'));
  g._p(0).field = [];
  g._p(1).field = [];
  const before = g.playCost(0, magic).finalCost;
  g._p(0).field = [inst('h2', discounter.id, [1, 1, 1])]; // Lv2 需 3 核心
  const after = g.playCost(0, magic).finalCost;
  assert.ok(after < before, `手札魔法減費套用（${before}→${after}）`);
  ok('引擎真結算（coreRemove/bpSet/discardDownTo/trashProtection/costDownNamed）');
}

// 10. 標準預組平衡換卡：合法性/40張/精靈與低費下限/換卡落實
{
  const db = createCardDatabase({
    cardsData: readJson('shared/data/cards.json'),
    setsData: readJson('shared/data/sets.json'),
    banlistData: readJson('shared/data/banlist.json'),
    symbolsData: readJson('shared/data/symbols.json'),
  });
  const standard = readJson('shared/data/starters.json').starters
    .filter((s) => s.group === 'standard');
  assert.equal(standard.length, 6);
  const expected = {
    'STD-PURPLE': {
      in: ['26RBS01-024', '26RBS01-021', '26RBS01-094', '26RBS01-022', '26RBS01-025'],
      out: ['26RBS02-022', '26RBS02-019', '26RBS02-076', '26RBS02-018', '26RBS02-020'],
    },
    'STD-YELLOW': {
      in: ['26RBS01-122', '26RBS02-051', '26RBS02-056'],
      out: ['26RBS02-091', '26RBS02-053', '26RBS02-062'],
    },
    'STD-RED': {
      in: ['26RBS02-005', '26RBS01-110', '26RBS01-009'],
      out: ['26RBS01-004', '26RBS02-087', '26RBS02-009'],
    },
  };
  for (const deck of standard) {
    const r = validateDeck(deck, db);
    assert.ok(r.valid, `${deck.id} 合法：${r.errors.join('；')}`);
    assert.equal(r.total, 40, `${deck.id} 40 張`);
    const colors = new Set(deck.main.flatMap((e) => db.getCard(e.id).colors || []));
    assert.equal(colors.size, 1, `${deck.id} 單色`);
    const spirits = deck.main.filter((e) => db.getCard(e.id).type === 'spirit')
      .reduce((s, e) => s + e.qty, 0);
    const lowCost = deck.main.filter((e) => db.getCard(e.id).cost <= 3)
      .reduce((s, e) => s + e.qty, 0);
    assert.ok(spirits >= 30, `${deck.id} 精靈下限（${spirits}）`);
    assert.ok(lowCost >= 12, `${deck.id} 低費下限（${lowCost}）`);
    const exp = expected[deck.id];
    if (exp) {
      const ids = new Set(deck.main.map((e) => e.id));
      for (const id of exp.in) assert.ok(ids.has(id), `${deck.id} 應含換入 ${id}`);
      for (const id of exp.out) assert.ok(!ids.has(id), `${deck.id} 應換出 ${id}`);
    }
  }
  ok('標準預組平衡換卡合法性/構成下限');
}

// 11. 覆蓋率下限（同 tools/effect-coverage.mjs 量測）
{
  const cards = readJson('shared/data/cards.json').cards
    .filter((c) => !c.id.startsWith('DEMO'));
  const all = effectCoverage(cards);
  const settled = (all.clauseParsed + all.clausePartial) / all.clauseTotal;
  const full = all.clauseParsed / all.clauseTotal;
  const unparsed = all.clauseTotal - all.clauseParsed - all.clausePartial;
  console.log(`  覆蓋率：可結算 ${(settled * 100).toFixed(1)}%、完整 ${(full * 100).toFixed(1)}%、未解析 ${unparsed}`);
  assert.ok(settled > 0.978, '可結算高於批次12 的 97.8%');
  assert.ok(settled >= 0.98, '可結算達 98%');
  assert.ok(full >= 0.918, '完整解析提升');
  const std = effectCoverage(cards.filter((c) => ['26RBS01', '26RBS02', '26RCB01', '26RSD07'].includes(c.set)));
  assert.equal(std.clauseTotal - std.clauseParsed - std.clausePartial, 0, '標準賽未解析 0');
  ok('覆蓋率下限（可結算/完整/標準賽）');
}

console.log(`\ntest-improvements13-effects: ${passed} passed`);
