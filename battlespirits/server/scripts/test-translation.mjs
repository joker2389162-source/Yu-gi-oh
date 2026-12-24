// 中文翻譯覆寫測試：產生器一致性 + cardDatabase 合併 + 假名清零 + 解析器不受影響。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { effectCoverage } from '../../shared/engine/effects.js';
import { buildOverrides, translateTextZh, PHRASES, EXACT, COMPONENTS, SYLLABLES, SHINJITAI } from '../../tools/build-translation.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
const KANA = /[\u3040-\u309F\u30A0-\u30FF]/;
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

// 1. 覆寫檔與產生器輸出一致（cards.json 更新後要重跑 node tools/build-translation.mjs）
{
  const cards = [...load('cards.json').cards, ...load('cards-supplement.json').cards];
  const file = load('text-zh-overrides.json');
  const rebuilt = buildOverrides(cards, load('text-zh-supplement.json').overrides);
  assert.deepEqual(file.overrides, rebuilt.overrides, '覆寫檔與產生器不一致，請重跑 node tools/build-translation.mjs');
  const byId = new Map(cards.map((c) => [c.id, c]));
  for (const [id, zh] of Object.entries(file.overrides)) {
    assert.ok(byId.has(id), `覆寫 id 不存在: ${id}`);
    assert.notEqual(zh, byId.get(id).textZh, `覆寫未實際變更: ${id}`);
    assert.ok(!KANA.test(zh), `覆寫仍含假名: ${id}`);
  }
  assert.ok(Object.keys(PHRASES).length >= 15 && Object.keys(EXACT).length >= 400);
  assert.ok(Object.keys(COMPONENTS).length >= 200 && Object.keys(SYLLABLES).length >= 100);
  assert.ok(Object.keys(SHINJITAI).length >= 100);
  ok(`覆寫檔 ${Object.keys(file.overrides).length} 筆與產生器一致，對照表規模達標`);
}

// 2. 合併後：假名 4336 -> 0（目標 <500）、無 textZh 454 -> 0
{
  const cardsData = load('cards.json');
  const kanaBefore = cardsData.cards.filter((c) => c.textZh && KANA.test(c.textZh)).length;
  const noZhBefore = cardsData.cards.filter((c) => !c.textZh).length;
  const db = createCardDatabase({
      cardsData, setsData: load('sets.json'), banlistData: load('banlist.json'),
      symbolsData: load('symbols.json'), textZhOverridesData: load('text-zh-overrides.json'), complete: true,
  });
  const kanaAfter = db.allCards().filter((c) => c.textZh && KANA.test(c.textZh)).length;
  const noZhAfter = db.allCards().filter((c) => c.textZh === undefined).length;
  assert.ok(kanaAfter < 500, `假名殘留 ${kanaAfter} 應 <500`);
  assert.equal(kanaAfter, 0, '假名應清零');
  assert.equal(noZhAfter, 0, '每張卡都應有 textZh（無效果文為空字串）');
  const demo = db.allCards().filter((c) => c.id.startsWith('DEMO'));
  assert.ok(demo.length > 0 && demo.every((c) => c.textZh === c.text), '示範卡 textZh 應由中文 text 補上');
  const vanilla = db.allCards().filter((c) => !c.text || !c.text.trim());
  assert.ok(vanilla.length > 0 && vanilla.every((c) => c.textZh === ''), '無效果文卡 textZh 應為空字串');
  ok(`合併後假名 ${kanaBefore} -> ${kanaAfter}，無 textZh ${noZhBefore} -> ${noZhAfter}`);
}

// 3. client 載入順序：精簡包先載 -> 背景套覆寫 -> 背景合併完整卡池，覆寫不被蓋回
{
  const pack = load('cards-standard.json');
  const db = createCardDatabase({
      cardsData: pack, setsData: load('sets.json'), banlistData: load('banlist.json'),
      symbolsData: load('symbols.json'),
  });
  const sample = db.allCards().find((c) => c.textZh && KANA.test(c.textZh));
  assert.ok(sample, '精簡包應有含假名 textZh 的卡可驗證');
  const changed = db.applyTextZhOverrides(load('text-zh-overrides.json'));
  assert.ok(changed > 0, '背景套覆寫應有變更');
  assert.ok(!KANA.test(sample.textZh), '套覆寫後精簡包卡假名應消失');
  const refBefore = db.getCard(sample.id);
  const textZhBefore = sample.textZh;
  db.addCards(load('cards.json').cards, { markComplete: true });
  assert.equal(db.getCard(sample.id), refBefore, '合併後應為同一物件參照');
  assert.equal(db.getCard(sample.id).textZh, textZhBefore, '完整卡池合併不應把 textZh 蓋回未修正版');
  assert.equal(db.allCards().filter((c) => c.textZh && KANA.test(c.textZh)).length, 0);
  assert.equal(db.allCards().filter((c) => c.textZh === undefined).length, 0);
  ok('精簡包 -> 背景覆寫 -> 完整卡池合併，假名清零且覆寫不被蓋回');
}

// 4. 日文 text 欄位不動，效果解析覆蓋率不變
{
  const raw = load('cards.json').cards;
  const db = createCardDatabase({
      cardsData: load('cards.json'), setsData: load('sets.json'), banlistData: load('banlist.json'),
      symbolsData: load('symbols.json'), textZhOverridesData: load('text-zh-overrides.json'), complete: true,
  });
  const rawById = new Map(raw.map((c) => [c.id, c]));
  for (const c of db.allCards()) assert.equal(c.text, rawById.get(c.id).text, `${c.id} text 欄位被更動`);
  const before = effectCoverage(raw.filter((c) => !c.id.startsWith('DEMO')));
  const after = effectCoverage(db.allCards().filter((c) => !c.id.startsWith('DEMO')));
  assert.deepEqual(
    { t: after.clauseTotal, p: after.clauseParsed, q: after.clausePartial },
    { t: before.clauseTotal, p: before.clauseParsed, q: before.clausePartial },
    '套覆寫前後解析覆蓋率應一致',
  );
  ok(`text 欄位未動，解析覆蓋率不變（完整 ${after.clauseParsed}/${after.clauseTotal}）`);
}

// 5. 譯名與格式抽查：術語/專有名詞/分隔符，數字與 Lv 保留
{
  assert.equal(translateTextZh('系統「シャイニーハーツ」'), '系統「閃耀之心」');
  assert.equal(translateTextZh('「仮面ライダー」'), '「假面騎士」');
  assert.equal(translateTextZh('「ウルトラマン」'), '「超人力霸王」');
  assert.equal(translateTextZh('「魔軍の旗手アモン」'), '「魔軍之旗手阿蒙」');
  assert.equal(translateTextZh('〔每回合1次・同名〕'), '〔每回合1次‧同名〕');
  assert.equal(
    translateTextZh('［Lv1-2］指定1隻費用5以下的對手精靈，BP-1000。'),
    '［Lv1-2］指定1隻費用5以下的對手精靈，BP-1000。',
  );
  ok('譯名抽查（閃耀之心/假面騎士/超人力霸王/之/‧）與數字 Lv 保留');
}

console.log(`test-translation: ${passed} passed`);
