// 產生 client 首次載入用的精簡標準賽卡包 shared/data/cards-standard.json。
//
// 背景：cards.json 全卡池 26.75MB（pretty-print），手機首次開啟要等整包下載+解析
// 才能用。client 改為先載這份精簡包（標準賽新系列 + 示範卡 + 標準/示範預組用到的卡，
// 約 0.4MB）就能搜尋/組牌/打標準賽與預組，完整卡池在背景載入後合併進同一個 db
// （見 client/js/dataLoader.js 與 cardDatabase.addCards）。
// 永恆賽預組（group=eternal）的卡刻意不納入精簡包：6 副約 110 種全卡池卡會讓
// 精簡包明顯變大、拖慢首次載入；改由 UI 在完整卡池載完前提示等待（playUI/deckUI
// 的 missingCardIds 檢查），載完後永恆預組自動可用。
//
// 精簡方式（無損，cardDatabase 載入時還原預設值）：
// - minify（cards.json 是 pretty-print，光空白就佔約 5.8MB）
// - 刪可推導欄位：image（固定為官方站 /images/cardlist/<id>.webp，14813 張全符合）
// - 刪預設值欄位：keywords=[]、burst=null、contractCard=false、collab=false、
//   token=false/缺、collabSeries=null、missingFields、costSymbols={}、workIcon=null
//   （後三者目前沒有任何程式讀取）
// cards.json 更新後請重跑：node tools/build-client-data.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dataDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'shared', 'data');
const cardsData = JSON.parse(readFileSync(join(dataDir, 'cards.json'), 'utf-8'));
const startersData = JSON.parse(readFileSync(join(dataDir, 'starters.json'), 'utf-8'));

// 標準賽新系列（與效果覆蓋率量測同一組）+ 示範卡 + 預組實際用到的卡
export const STANDARD_SETS = ['26RBS01', '26RBS02', '26RCB01', '26RSD07', '26RDB01', '26RSD08', '26RSD09', '26RSD10', '26RBS03', '26RSD11', '26RCB02', '26RSD12'];

export function slimCard(c) {
  const o = { ...c };
  delete o.missingFields;
  delete o.costSymbols;
  delete o.workIcon;
  if (o.image === `https://www.battlespirits.com/images/cardlist/${c.id}.webp`) delete o.image;
  if (!o.collabSeries) delete o.collabSeries;
  if (!o.token) delete o.token;
  if (Array.isArray(o.keywords) && o.keywords.length === 0) delete o.keywords;
  if (o.burst == null) delete o.burst;
  if (o.contractCard === false) delete o.contractCard;
  if (o.collab === false) delete o.collab;
  return o;
}

export function buildStandardPack(cards, starters) {
  const starterIds = new Set();
  for (const s of starters.starters || []) {
    if (s.group === 'eternal') continue; // 永恆預組等完整卡池，不進精簡包（見檔頭取捨說明）
    for (const e of s.main || []) starterIds.add(typeof e === 'string' ? e : e.id);
    if (s.contractCardId) starterIds.add(s.contractCardId);
  }
  const picked = cards.filter(
    (c) => STANDARD_SETS.includes(c.set) || c.id.startsWith('DEMO') || c.id.startsWith('BS-DEMO') || starterIds.has(c.id)
  );
  return { version: 1, sets: STANDARD_SETS, cards: picked.map(slimCard) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // 缺卡補充包（批次32）的新標準賽系列卡也要進精簡包。
  let supplementCards = [];
  try {
    supplementCards = JSON.parse(readFileSync(join(dataDir, 'cards-supplement.json'), 'utf-8')).cards || [];
  } catch { /* 無補充包時只用 cards.json */ }
  const pack = buildStandardPack([...cardsData.cards, ...supplementCards], startersData);
  const out = join(dataDir, 'cards-standard.json');
  writeFileSync(out, JSON.stringify(pack));
  console.log(`cards-standard.json: ${pack.cards.length} 張, ${JSON.stringify(pack).length} chars`);
}
