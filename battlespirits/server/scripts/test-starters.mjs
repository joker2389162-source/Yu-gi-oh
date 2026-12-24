// 預組牌組測試：標準賽真實卡預組合法性 + AI 互打。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { validateDeck } from '../../shared/engine/format.js';
import { parseCardEffects, parseKourinCondition, parseCombineCondition, conditionMatches } from '../../shared/engine/effects.js';
import { Game } from '../../shared/engine/game.js';
import { aiRunMainStep, aiRunAttackStep } from '../../shared/engine/ai.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const db = createCardDatabase({ cardsData: { cards: [...load('cards.json').cards, ...load('cards-supplement.json').cards] }, setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData: load('symbols.json') });
const starters = load('starters.json').starters;
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

const standard = starters.filter((s) => s.group === 'standard');
const eternal = starters.filter((s) => s.group === 'eternal');
const demo = starters.filter((s) => s.group === 'demo');

// 進階機制判定（與引擎同一套解析：爆發條款/煌臨條件/ミラージュ/顕現文字）
function mechKinds(card) {
  const m = [];
  if (card.contractCard) m.push('contract');
  if (card.type === 'brave') m.push('brave');
  if (parseCardEffects(card).some((c) => c.kind === 'burst' && c.actions.length)) m.push('burst');
  if (parseKourinCondition(card.text || '')) m.push('kourin');
  if (/ミラージュ：コスト\d+/.test(card.text || '')) m.push('mirage');
  if (/顕現：「/.test(card.text || '')) m.push('manifest');
  if (card.type === 'ultimate') m.push('ultimate');
  return m;
}
function clauseCoverage(card) {
  const clauses = parseCardEffects(card);
  if (!clauses.length) return 1;
  return clauses.filter((c) => c.actions.length).length / clauses.length;
}

// 1. 六色標準預組齊全、全部真實卡、40 張、通過標準賽驗證
{
  assert.equal(standard.length, 31, '應有 31 副標準賽預組（批次35：官方12+自製19）');
  const colors = new Set();
  for (const deck of standard) {
    const r = validateDeck(deck, db);
    assert.ok(r.valid, `${deck.name} 應合法: ${r.errors.join('；')}`);
    assert.equal(r.total, 40, `${deck.name} 應剛好 40 張`);
    for (const e of deck.main) {
      const card = db.getCard(e.id);
      assert.ok(!e.id.startsWith('DEMO'), `${deck.name} 不應含示範卡`);
      assert.ok(db.isCardLegal(e.id, 'standard'), `${e.id} 應為標準賽合法卡`);
      colors.add(card.colors[0]);
    }
    const spirits = deck.main.filter((e) => db.getCard(e.id).type === 'spirit')
      .reduce((a, e) => a + e.qty, 0);
    const lowCost = deck.main.filter((e) => db.getCard(e.id).cost <= 3)
      .reduce((a, e) => a + e.qty, 0);
    assert.ok(spirits >= 24, `${deck.name} 精靈應足夠 (${spirits})`);
    assert.ok(lowCost >= 10, `${deck.name} 低費卡應足夠 (${lowCost})`);
  }
  assert.equal(colors.size, 6, '六副預組應涵蓋六色');
  ok('標準賽真實卡預組合法性（31 副 × 40 張）');
}

// 2. 示範教學預組保留且合法
{
  assert.ok(demo.length >= 6, '示範教學預組應保留');
  for (const deck of demo) {
    const r = validateDeck(deck, db);
    assert.ok(r.valid, `${deck.name} 應合法: ${r.errors.join('；')}`);
  }
  ok('示範教學預組保留且合法');
}

// 3. 標準預組 AI 互打 30 場（輪替配對）全結束、效果有結算
{
  let effectCount = 0;
  for (let i = 0; i < 30; i++) {
    const a = standard[i % 6];
    const b = standard[(i + 1 + (i % 5)) % 6];
    const g = new Game([a, b], db); g.start();
    let safety = 0;
    while (g.winner === null && safety++ < 3000) {
      const step = g.currentStep, active = g.activePlayerIndex;
      if (step === 'main' || step === 'main2') aiRunMainStep(g, active);
      else if (step === 'attack') aiRunAttackStep(g, active);
      if (g.winner !== null) break;
      g.nextStep();
    }
    assert.notEqual(g.winner, null, `${a.name} vs ${b.name} 對局應能結束`);
    effectCount += g.log.filter((l) => l.type === 'effect').length;
  }
  assert.ok(effectCount > 0, '對局中應有效果實際結算');
  console.log(`   （30 場共結算效果 ${effectCount} 次）`);
  ok('標準預組 AI 互打 30 場');
}

// 4. 永恆賽預組：6 副六色、真實卡、40 張、通過永恆賽驗證（含禁限表）、契約卡與進階機制齊全
{
  assert.equal(eternal.length, 31, '應有 31 副永恆賽預組（批次35：官方12+自製19）');
  const colors = new Set();
  const overallKinds = new Set();
  for (const deck of eternal) {
    assert.equal(deck.format, 'eternal', `${deck.name} format 應為 eternal（選預組自動以永恆賽驗證）`);
    const r = validateDeck(deck, db);
    assert.ok(r.valid, `${deck.name} 應通過永恆賽驗證: ${r.errors.join('；')}`);
    assert.equal(r.total, 40, `${deck.name} 應剛好 40 張`);
    // 契約卡：指定開局公開、本身在 main 裡、全副只有同一種契約卡
    if (deck.contractCardId) {
      const contractCard = db.getCard(deck.contractCardId);
      assert.ok(contractCard.contractCard, `${contractCard.name} 應為契約卡`);
      const contractEntry = deck.main.find((e) => e.id === deck.contractCardId);
      assert.ok(contractEntry && contractEntry.qty >= 1, `${deck.name} 契約卡應在 main 裡`);
    }
    const contractKinds = deck.main.filter((e) => db.getCard(e.id).contractCard);
    assert.ok(contractKinds.length <= 1, `${deck.name} 只能收錄同一種契約卡`);
    // 真實卡、單色、同名不超上限、費用曲線與效果覆蓋
    const deckColors = new Set();
    const nameQty = new Map();
    let spirits = 0, lowCost = 0, covSum = 0;
    const kinds = {}, copies = {};
    for (const e of deck.main) {
      const card = db.getCard(e.id);
      assert.ok(!e.id.startsWith('DEMO'), `${deck.name} 不應含示範卡`);
      assert.ok(!card.token, `${deck.name} 不應含 token 卡 ${e.id}`);
      card.colors.forEach((c) => deckColors.add(c));
      nameQty.set(card.name, (nameQty.get(card.name) || 0) + e.qty);
      if (['spirit','ultimate','brave'].includes(card.type)) spirits += e.qty;
      if (card.cost <= 3) lowCost += e.qty;
      covSum += clauseCoverage(card) * e.qty;
      for (const k of mechKinds(card)) {
        kinds[k] = (kinds[k] || 0) + 1;
        copies[k] = (copies[k] || 0) + e.qty;
        overallKinds.add(k);
      }
    }
    assert.ok(deckColors.size >= 1, `${deck.name} 應有顏色`);
    deckColors.forEach((c) => colors.add(c));
    for (const [name, qty] of nameQty) assert.ok(qty <= 3, `${deck.name} 同名卡 ${name} 超過 3 張`);
    assert.ok(spirits >= 18, `${deck.name} 精靈應足夠 (${spirits})`);
    assert.ok(lowCost >= 8, `${deck.name} 低費卡應足夠 (${lowCost})`);
    assert.ok(covSum / 40 >= 0.9, `${deck.name} 效果解析覆蓋應 >=90% (${(covSum / 40).toFixed(3)})`);
    // 原六色每副至少含數種進階機制；批次33 BS77 新彈預組以展示新彈為主，
    // 只要求契約卡（上方已驗）與合法性，不套舊六副的機制配額。
    if (/^ETR-(RED|PURPLE|GREEN|WHITE|YELLOW|BLUE)$/.test(deck.id)) {
      assert.ok(kinds.brave >= 2 && copies.brave >= 4, `${deck.name} Brave 應至少 2 種 4 張`);
      assert.ok(kinds.burst >= 2 && copies.burst >= 4, `${deck.name} 爆發應至少 2 種 4 張`);
      assert.ok(kinds.kourin >= 2 && copies.kourin >= 4, `${deck.name} 煌臨應至少 2 種 4 張`);
      assert.ok(kinds.mirage >= 1, `${deck.name} 應含ミラージュ`);
    }
    // Brave 合體條件在副內要有可合體的宿主（原六色自製組嚴格檢查；
    // 官方原牌表可能含跨色宿主條件，批次35 不套此配額）
    const hosts = deck.main.map((e) => db.getCard(e.id)).filter((c) => c.type !== 'brave');
    for (const e of deck.main) {
      const card = db.getCard(e.id);
      if (card.type !== 'brave') continue;
      const conds = parseCombineCondition(card.text || '');
      if (/^ETR-(RED|PURPLE|GREEN|WHITE|YELLOW|BLUE)$/.test(deck.id)) assert.ok(conds && hosts.some((h) => conds.some((cd) => conditionMatches(cd, h, 2))),
        `${deck.name} 的 Brave ${card.name} 在副內應有可合體宿主`);
    }
    console.log(`   （${deck.id} 契約=${deck.contractCardId || '無'} 機制種類=${JSON.stringify(kinds)} 覆蓋=${(covSum / 40).toFixed(3)}）`);
  }
  assert.equal(colors.size, 6, '六副永恆預組應涵蓋六色');
  // 整體涵蓋：顕現（紅組ゼウス）與究極也要有
  for (const k of ['contract', 'brave', 'burst', 'kourin', 'mirage', 'manifest', 'ultimate']) {
    assert.ok(overallKinds.has(k), `永恆預組整體應涵蓋 ${k}`);
  }
  const red = eternal.find((d) => d.id === 'ETR-RED');
  const manifestCards = red.main.map((e) => db.getCard(e.id)).filter((c) => mechKinds(c).includes('manifest'));
  assert.ok(manifestCards.length >= 3, '紅組顕現應至少 3 種');
  for (const c of manifestCards) {
    const god = (c.text || '').match(/顕現：「([^」]+)」/)?.[1];
    assert.ok(db.getCard(red.contractCardId).name.includes(god), `顕現指定契約神 ${god} 應為紅組契約卡`);
  }
  ok('永恆賽預組合法性（31 副 × 40 張、契約/進階機制/覆蓋率）');
}

// 5. 永恆預組 AI 互打 30 場全結束、進階機制實際觸發
{
  const logCount = {};
  const triggerTypes = ['effect', 'brave-combine', 'kourin', 'activate-burst', 'set-mirage', 'manifest'];
  // 顕現只在紅組且條件較嚴，30 場隨機偶爾未觸發（批次15實測約 1/7 flaky）；
  // 最多打到 120 場、全部機制都觸發就提早停，斷言強度不變。
  let gamesPlayed = 0;
  for (let i = 0; i < 120; i++) {
    gamesPlayed++;
    const a = eternal[i % 6];
    const b = eternal[(i + 1) % 6];
    const g = new Game([a, b], db); g.start();
    let safety = 0;
    while (g.winner === null && safety++ < 3000) {
      const step = g.currentStep, active = g.activePlayerIndex;
      if (step === 'main' || step === 'main2') aiRunMainStep(g, active);
      else if (step === 'attack') aiRunAttackStep(g, active);
      if (g.winner !== null) break;
      g.nextStep();
    }
    assert.notEqual(g.winner, null, `${a.name} vs ${b.name} 對局應能結束`);
    for (const l of g.log) logCount[l.type] = (logCount[l.type] || 0) + 1;
    if (gamesPlayed >= 30 && triggerTypes.every((t) => logCount[t] > 0)) break;
  }
  for (const t of triggerTypes) {
    assert.ok(logCount[t] > 0, `永恆預組對局應實際觸發 ${t}（目前 ${logCount[t] || 0}）`);
  }
  console.log(`   （${gamesPlayed} 場效果 ${logCount.effect}、Brave合體 ${logCount['brave-combine']}、煌臨 ${logCount.kourin}、爆發 ${logCount['activate-burst']}、ミラージュ設置 ${logCount['set-mirage']}、顕現 ${logCount.manifest}）`);
  ok(`永恆預組 AI 互打 ${gamesPlayed} 場（進階機制有觸發）`);
}

// 6. UI 分組與兩階段載入等待提示（靜態稽核：PvE/雙人/線上共用 starterOptions、牌組匯入、手機 CSS）
{
  const readClient = (f) => readFileSync(join(__dirname, '../../client', f), 'utf-8');
  const playUI = readClient('js/playUI.js');
  const deckUI = readClient('js/deckUI.js');
  const css = readClient('css/style.css');
  const catalog = readClient('js/starterCatalog.js');
  assert.ok(catalog.includes('官方預組・永恆賽') && catalog.includes('自製主題・永恆賽'), '目錄應有永恆預組分組標籤');
  for (const [label, src] of [['playUI', playUI], ['deckUI', deckUI]]) {
    assert.ok(src.includes('groupStarters'), `${label} 應以 starterCatalog 分組（批次35）`);
    assert.ok(src.includes('missingCardIds'), `${label} 應檢查完整卡池未載入的缺卡`);
    assert.ok(src.includes('需要完整卡池'), `${label} 應有等待完整卡池的明確提示`);
  }
  assert.ok(playUI.includes('deckBlockMessage'), 'playUI 開局前應擋下缺卡/不合法牌組');
  assert.ok(deckUI.includes('匯入後自動設為永恆賽'), 'deckUI 應提示匯入永恆預組自動設為永恆賽');
  const mobile = css.slice(css.indexOf('@media'));
  assert.ok(mobile.includes('.starter-import select'), '手機版預組選單應有專屬尺寸');
  assert.ok(mobile.includes('.eternal-wait-hint'), '手機版等待提示應可讀');
  ok('永恆預組 UI 分組/等待提示/手機版（靜態稽核）');
}

console.log(`\n全部 ${passed} 項預組測試通過`);
