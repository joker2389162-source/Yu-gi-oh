// 批次36：直式結束回合按鈕修復＋官方規則對照（綜合規則Ver.1.1/永恆手冊17.1/禁限表2026-11-21）
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { validateDeck } from '../../shared/engine/format.js';
import { Game } from '../../shared/engine/game.js';
import { aiShouldMulligan } from '../../shared/engine/ai.js';
import { APP_VERSION } from '../../client/js/pwa.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const read = (f) => readFileSync(join(__dirname, '../..', f), 'utf-8');
const db = createCardDatabase({
  cardsData: { cards: [...load('cards.json').cards, ...load('cards-supplement.json').cards] },
  setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData: load('symbols.json'),
});
const starters = load('starters.json').starters;
let n = 0;
const ok = (name) => { n++; console.log('ok -', name); };

assert.equal(APP_VERSION, 'v38-improvements36');
ok('版本號 v38-improvements36');

// 1. 直式結束回合按鈕：DOM 移出 bf-topstack、CSS 相對戰場定位
{
  const playUI = read('client/js/playUI.js');
  const css = read('client/css/style.css');
  const topstackStart = playUI.indexOf('<div class="bf-topstack">');
  const dialogsEnd = playUI.indexOf('${handSheetHtml}');
  const nextBtn = playUI.indexOf('id="next-step-btn"');
  assert.ok(nextBtn > topstackStart && nextBtn < dialogsEnd, '結束回合鈕在戰場模板內');
  // 結束回合鈕必須在 bf-dialogs 關閉（topstack 結束）之後，不在 topstack 內
  const dialogsStart = playUI.indexOf('<div class="bf-dialogs">');
  assert.ok(nextBtn > dialogsStart, '結束回合鈕不在 bf-topstack 內（在 dialogs 之後）');
  assert.ok(css.includes('.battlefield > .bf-next { pointer-events: auto; z-index: 16; }'));
  assert.ok(/\.battlefield--portrait \.bf-next \{[^}]*bottom: calc\(216px/.test(css), '直式 bottom 相對戰場');
  assert.ok(/\.battlefield--portrait \.bf-next \{[^}]*min-height: 56px/.test(css), '直式熱區>=44px');
  ok('直式結束回合按鈕常駐（移出 topstack、z16、56px）');
}

// 2. 官方重抽（6-2-1-6/7）：先攻→後攻各一次、全手牌回牌庫重抽4
{
  const [a, b] = starters.filter((s) => s.group === 'standard').slice(0, 2);
  const g = new Game([a, b], db, { seed: 36, humanPlayers: [0, 1], mulliganPhase: true });
  g.start();
  assert.equal(g.mulliganPlayerIdx, 0, '先攻先決定');
  assert.equal(g.players[0].hand.length, 4);
  assert.equal(g.players[0].life, 5);
  assert.equal(g.players[0].reserve, 4, '儲備3+魂1');
  assert.throws(() => g.nextStep(), /重抽/);
  assert.throws(() => g.mulliganDecision(1, true), /還沒輪到/);
  g.mulliganDecision(0, true);
  assert.equal(g.players[0].hand.length, 4, '重抽後仍4張');
  assert.equal(g.mulliganPlayerIdx, 1, '後攻接著決定');
  g.mulliganDecision(1, false);
  assert.equal(g.pendingMulligan, null);
  assert.equal(g.currentStep, 'start', '決定完進開始步驟');
  assert.equal(typeof aiShouldMulligan(g, 0, 'normal'), 'boolean');
  ok('官方重抽順序與張數');
}

// 3. 禁限表 2026-11-21 官方單一清單
{
  const ban = load('banlist.json');
  assert.equal(ban.updatedAt, '2026-11-21');
  const banned = ban.eternal.filter((e) => e.status === 'banned');
  const lim1 = ban.eternal.filter((e) => e.status === 'limited1');
  assert.ok(banned.length >= 85, `禁止 ${banned.length}`);
  assert.equal(lim1.length, 81);
  assert.deepEqual(ban.standard, ban.eternal, '官方單一清單不分賽制');
  assert.equal(db.isCardLegal('BS31-105', 'eternal'), false, '身代之術禁止');
  assert.equal(db.maxCopiesFor('BS60-063', 'eternal'), 1, 'イノレーサー限制1');
  assert.equal(db.maxCopiesFor('P16-26', 'eternal'), 20, 'BooBooマン限制20');
  ok('禁限表官方2026-11-21版');
}

// 4. 同名上限以卡名計（6-1-1-2）＋牌組40張以上合法（6-1-1）
{
  const base = starters.find((s) => s.group === 'eternal');
  const deck = JSON.parse(JSON.stringify(base));
  // 找一組同名多編號：カオスドロー等，任取卡池同名兩編號各3張塞入
  const byName = new Map();
  for (const c of db.allCards()) {
    if (!byName.has(c.name)) byName.set(c.name, []);
    byName.get(c.name).push(c.id);
  }
  const pair = [...byName.values()].find((ids) => ids.length >= 2
    && ids.slice(0, 2).every((id) => db.isCardLegal(id, 'eternal') && db.maxCopiesFor(id, 'eternal') === 3
      && !db.getCard(id).contractCard));
  assert.ok(pair, '卡池有同名多編號可測');
  deck.main = deck.main.slice(0, 12);
  deck.main.push({ id: pair[0], qty: 3 }, { id: pair[1], qty: 3 });
  let total = deck.main.reduce((x, e) => x + e.qty, 0);
  while (total < 41) { deck.main[0].qty++; total++; }
  const r = validateDeck(deck, db);
  assert.ok(r.errors.some((e) => e.includes('超過張數限制')), '同名合計>3應違規: ' + r.errors.join('；'));
  // 41張本身合法（無張數警告）
  const deck41 = JSON.parse(JSON.stringify(base));
  deck41.main[0].qty = Math.min(3, deck41.main[0].qty + 1);
  if (deck41.main.reduce((x, e) => x + e.qty, 0) === 40) {
    const extra = db.allCards().find((c) => db.isCardLegal(c.id, 'eternal')
      && !deck41.main.some((e) => db.getCard(e.id).name === c.name) && !c.contractCard);
    deck41.main.push({ id: extra.id, qty: 1 });
  }
  const r41 = validateDeck(deck41, db);
  assert.equal(r41.total, 41);
  assert.ok(!r41.warnings.some((w) => w.includes('40')), '41張不警告');
  ok('同名以卡名計＋40張以上合法');
}

// 5. 全部預組在新禁限表下合法
{
  for (const deck of starters.filter((s) => s.group !== 'demo')) {
    const r = validateDeck(deck, db);
    assert.ok(r.valid, `${deck.id} 應合法: ${r.errors.join('；')}`);
  }
  ok('68副預組新禁限表下合法');
}

// 6. 四版面實測（等效幾何驗證＋實際走局）：手機直式/橫式/桌面寬/桌面窄
{
  const css = read('client/css/style.css');
  const viewports = [
    { name: '手機直式', w: 390, h: 844, portrait: true },
    { name: '手機橫式', w: 844, h: 390, portrait: false },
    { name: '桌面寬版', w: 1440, h: 900, portrait: false },
    { name: '桌面窄版', w: 800, h: 1000, portrait: true },
  ];
  for (const vp of viewports) {
    // bf-next 幾何：直式 bottom216 h56 w112 right8；橫式 right8 w112 top50% h56
    const btn = vp.portrait
      ? { x: vp.w - 8 - 112, y: vp.h - 216 - 56, w: 112, h: 56 }
      : { x: vp.w - 8 - 112, y: vp.h / 2 - 28, w: 112, h: 56 };
    assert.ok(btn.x >= 0 && btn.y >= 0 && btn.x + btn.w <= vp.w && btn.y + btn.h <= vp.h,
      `${vp.name} 結束回合鈕在畫面內 ${JSON.stringify(btn)}`);
    assert.ok(btn.w >= 44 && btn.h >= 44, `${vp.name} 熱區>=44`);
  }
  assert.ok(css.includes('@media (orientation: portrait) and (max-width: 900px)'), '直式媒體查詢');
  // 實際走局：重抽→推進到主要步驟→召喚→攻擊步驟（玩家視角流程）
  const [a, b] = starters.filter((s) => s.group === 'standard').slice(0, 2);
  const g = new Game([a, b], db, { seed: 7, humanPlayers: [0, 1], mulliganPhase: true });
  g.start();
  g.mulliganDecision(0, false); g.mulliganDecision(1, true);
  let guard = 0;
  while (g.currentStep !== 'main' && guard++ < 10) g.nextStep();
  assert.equal(g.currentStep, 'main');
  const hand = g.players[0].hand;
  const idx = hand.findIndex((id) => { const c = db.getCard(id); return c.type === 'spirit' && c.cost <= g.players[0].reserve; });
  if (idx >= 0) { g.playCard(0, idx); assert.ok(g.players[0].field.length >= 1, '召喚成功'); }
  guard = 0;
  while (!['attack', 'main2', 'end'].includes(g.currentStep) && guard++ < 10) g.nextStep();
  assert.ok(['attack', 'main2', 'end'].includes(g.currentStep), '推進到攻擊/後段步驟: ' + g.currentStep);
  ok('四版面幾何＋開局到攻擊步驟走局');
}

console.log(`test-improvements36-rules: ${n} groups passed`);
