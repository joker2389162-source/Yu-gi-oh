// 批次35：自製主題預組產生器（確定性）。
// 依規格（賽制/顏色/系統/契約卡/主題）從卡池挑 40 張：
// - 費用曲線配額：低費(<=3) 18、中費(4-5) 12、高費(6+) 6、據點/魔法 4
//   （永恆契約組另含契約卡 3 張，配額等比縮減）
// - 評分：系統符合 >> BP 效率 > 稀有度 > Flash/爆發 > 費用折抵同色
// - 同名最多 3 張（或禁限表上限），契約卡只准規格指定的一種
// 用法：node tools/build-starter-decks.mjs [--write]
//   不加 --write 只印出產生的預組 JSON 與驗證結果；
//   --write 把自製預組（id 前綴 STD-CUS-/ETR-CUS-）寫回 starters.json
//   （同 id 取代、其他預組不動）。官方預組還原不在此工具範圍。
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCardDatabase } from '../shared/engine/cardDatabase.js';
import { validateDeck } from '../shared/engine/format.js';

const dataDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'shared', 'data');
const load = (f) => JSON.parse(readFileSync(join(dataDir, f), 'utf-8'));
export const db = createCardDatabase({
  cardsData: { cards: [...load('cards.json').cards, ...load('cards-supplement.json').cards] },
  setsData: load('sets.json'), banlistData: load('banlist.json'), symbolsData: load('symbols.json'),
});

// 自製主題預組規格（批次35）：標準每色 2 副（原生副系統＋合作/主題）、
// 永恆每色 2 副（契約主題，與既有 7 副契約不重複）。
// families: 主系統（評分加權）；fillFamilies: 補曲線的外掛系統。
export const CUSTOM_SPECS = [
  // ---- 標準賽 ----
  { id: 'STD-CUS-RED-FANG', name: '自製預組：風牙疾走（赤・風牙快攻）', format: 'standard', color: 'red', families: ['風牙'], power: 'nerf', theme: '快攻', difficulty: 1, desc: '風牙低費連續登場、手牌補充不斷，靠速度搶生命的赤快攻。' },
  { id: 'STD-CUS-RED-GAIM', name: '自製預組：鎧武極武裝（赤・GAIM）', format: 'standard', color: 'red', families: ['GAIM', '仮面'], theme: '合作主題', difficulty: 2, desc: '假面騎士鎧武主題：中高費武裝精靈站場，後盤大型精靈決勝。' },
  { id: 'STD-CUS-PURPLE-BLOOD', name: '自製預組：血醒貴族（紫・血醒）', format: 'standard', color: 'purple', families: ['血醒'], fillFamilies: ['暗紫'], theme: '控制', difficulty: 2, desc: '血醒系統中速控制，移除對手精靈、慢慢磨掉資源。' },
  { id: 'STD-CUS-PURPLE-ZEZTZ', name: '自製預組：傑茲夢境（紫・ZEZTZ）', format: 'standard', color: 'purple', families: ['ZEZTZ', '仮面'], fillFamilies: ['暗紫'], power: 'boost', theme: '合作主題', difficulty: 2, desc: '假面騎士 ZEZTZ 主題：配置與回收交錯，節奏型紫色構築。' },
  { id: 'STD-CUS-GREEN-TURTLE', name: '自製預組：甲魚堅壁（綠・甲魚）', format: 'standard', color: 'green', families: ['甲魚'], theme: '防守反擊', difficulty: 1, desc: '甲魚系統防守站場、核心運轉順，守住後反推的綠色構築。' },
  { id: 'STD-CUS-GREEN-ABYSS', name: '自製預組：深淵怪鯨（綠・深淵）', format: 'standard', color: 'green', families: ['深淵'], fillFamilies: ['海緑'], theme: '大型中速', difficulty: 2, desc: '深淵大怪中速：前期海綠低費鋪場，中後盤怪鯨級大型精靈壓場。' },
  { id: 'STD-CUS-WHITE-MINER', name: '自製預組：鉱人重工（白・鉱人）', format: 'standard', color: 'white', families: ['鉱人'], theme: '防守反擊', difficulty: 1, desc: '鉱人系統低費充足、站場厚實，彈回對手後大型決勝。' },
  { id: 'STD-CUS-WHITE-RYUKI', name: '自製預組：龍騎鏡界（白・RYUKI）', format: 'standard', color: 'white', families: ['RYUKI', '仮面'], theme: '合作主題', difficulty: 2, desc: '假面騎士龍騎主題：魔法比例高，靠解場與節奏取勝。' },
  { id: 'STD-CUS-YELLOW-DRAGON', name: '自製預組：雷竜轟鳴（黃・雷竜）', format: 'standard', color: 'yellow', families: ['雷竜'], theme: '快攻', difficulty: 1, desc: '雷竜中速快攻，降低對手 BP 後連續攻擊。' },
  { id: 'STD-CUS-YELLOW-DIVA', name: '自製預組：詩姫瞳剣（黃・詩姫）', format: 'standard', color: 'yellow', families: ['瞳剣', '詩姫'], theme: '展開', difficulty: 2, desc: '詩姫瞳剣展開型：隊伍連動鋪場，數量優勢滾起場面。' },
  { id: 'STD-CUS-BLUE-BEAST', name: '自製預組：凶獣蒼淵（藍・凶獣）', format: 'standard', color: 'blue', families: ['凶獣'], theme: '快攻', difficulty: 1, desc: '凶獣低費最充足，據點連動的藍色快攻。' },
  { id: 'STD-CUS-BLUE-EXAID', name: '自製預組：艾克賽德遊戲（藍・EX-AID）', format: 'standard', color: 'blue', families: ['EX-AID', '仮面'], fillFamilies: ['青樹'], power: 'boost', theme: '合作主題', difficulty: 1, desc: '假面騎士 Ex-Aid 主題：曲線平滑的藍色快攻。' },
  // ---- 永恆賽（契約主題）----
  { id: 'ETR-CUS-RED-HIEN', name: '自製預組：緋炎相棒龍（紅・緋炎契約）', format: 'eternal', color: 'red', families: ['緋炎'], contractCardId: 'BS60-CX01', theme: '緋炎契約', difficulty: 2, desc: '經典緋炎契約煌臨：相棒龍グロウ帶領緋炎精靈連續煌臨攻擊。' },
  { id: 'ETR-CUS-RED-APOLLON', name: '自製預組：紅蓮雷皇龍（紅・紅蓮契約）', format: 'eternal', color: 'red', families: ['紅蓮契約', '締皇', '星竜'], contractCardId: 'BS75-CX01', theme: '紅蓮契約', difficulty: 3, desc: '紅蓮契約ジークヴルム與締皇/星竜：大型龍族煌臨決勝。' },
  { id: 'ETR-CUS-PURPLE-FLAG', name: '自製預組：魔軍旗手（紫・旗種）', format: 'eternal', color: 'purple', families: ['旗種', 'フラッグ'], contractCardId: 'BS76-CX01', theme: '旗種', difficulty: 2, desc: '旗種棄牌回收：把旗種精靈送進棄牌區再回收展開。' },
  { id: 'ETR-CUS-PURPLE-HADES', name: '自製預組：魔導契約神（紫・創界神）', format: 'eternal', color: 'purple', families: ['オリン'], contractCardId: 'BS68-CX01', theme: '創界神', difficulty: 3, desc: '創界神ハデス魔導眷屬：墓地利用與移除的紫色控制。' },
  { id: 'ETR-CUS-GREEN-FLAG', name: '自製預組：冒險旗手（綠・旗種）', format: 'eternal', color: 'green', families: ['旗種', 'フラッグ'], contractCardId: 'BS76-CX02', theme: '旗種', difficulty: 2, desc: '旗種池最大的綠色旗手，中費主力連續登場。' },
  { id: 'ETR-CUS-GREEN-HERMES', name: '自製預組：俊足契約神（綠・創界神）', format: 'eternal', color: 'green', families: ['オリン'], contractCardId: 'BS69-CX02', theme: '創界神', difficulty: 3, desc: '創界神ヘルメス勇士眷屬：3–4 費密集的節奏構築。' },
  { id: 'ETR-CUS-WHITE-KNIGHT', name: '自製預組：白銀鐵騎皇（白・戦騎）', format: 'eternal', color: 'white', families: ['戦騎', '動器'], contractCardId: 'BS75-CX02', theme: '契約煌臨', difficulty: 2, desc: '白銀鐵騎皇契約煌臨：疲勞解場後鐵騎連續攻擊。' },
  { id: 'ETR-CUS-WHITE-ATHENA', name: '自製預組：鋼鐵契約神（白・創界神）', format: 'eternal', color: 'white', families: ['オリン'], contractCardId: 'BS68-CX02', theme: '創界神', difficulty: 3, desc: '創界神アテナ鋼鐵乙女眷屬：防守站場厚的白色控制。' },
  { id: 'ETR-CUS-YELLOW-DIVA', name: '自製預組：詩姫絕對舞台（黃・詩姫）', format: 'eternal', color: 'yellow', families: ['詩姫'], power: 'nerf', contractCardId: 'BSC40-CX01', theme: '展開', difficulty: 2, desc: '詩姫隊伍展開：大量詩姫精靈鋪場連動，舞台一開就停不下來。' },
  { id: 'ETR-CUS-YELLOW-FLAG', name: '自製預組：至皇旗手（黃・旗種）', format: 'eternal', color: 'yellow', families: ['旗種', 'フラッグ'], contractCardId: 'BS77-CX02', theme: '旗種', difficulty: 3, desc: '至皇旗手エンキ：旗種回收與高費旗種精靈的爆發構築。' },
  { id: 'ETR-CUS-BLUE-CHRONOS', name: '自製預組：時空契約神（藍・時冠）', format: 'eternal', color: 'blue', families: ['時冠'], contractCardId: 'BSC47-CX04', theme: '創界神', difficulty: 3, desc: '時空契約神クロノス與時冠眷屬：控制節奏的藍色構築。' },
  { id: 'ETR-CUS-BLUE-SEES', name: '自製預組：S.E.E.S. 制壓（藍・合作）', format: 'eternal', color: 'blue', families: ['S.E.E.S.'], fillFamilies: ['蒼波'], power: 'boost', contractCardId: 'CB33-CX01', theme: '合作主題', difficulty: 1, desc: '女神異聞錄3 S.E.E.S. 主題：曲線極低的快攻合作組。' },
];

const RARITY_BONUS = { X: 1.2, M: 0.9, R: 0.4, C: 0, CP: 0.6, CX: 0.6 };

function score(card, spec) {
  let s = 0;
  const fams = card.family || [];
  if (spec.families.some((f) => fams.includes(f))) s += 10;
  else if ((spec.fillFamilies || []).some((f) => fams.includes(f))) s += 4;
  // 平衡微調（批次35 AI 抽測）：boost 副提高 BP 效率權重與外掛系統分，
  // nerf 副降低，讓極端勝率往中間靠（官方預組不調整、保留原牌表）。
  const bpWeight = spec.power === 'boost' ? 2.2 : spec.power === 'nerf' ? 0.25 : 1;
  if (card.bp) s += bpWeight * card.bp / (1000 * ((card.cost || 0) + 1));
  s += (spec.power === 'nerf' ? -1 : 1) * (RARITY_BONUS[card.rarity] || 0);
  if (spec.power === 'boost' && (spec.fillFamilies || []).some((f) => fams.includes(f))) s += 5;
  if (card.type === 'magic' && /フラッシュ/.test(card.text || '')) s += 0.8;
  if (/バースト/.test(card.text || '')) s += 0.4;
  if (card.type === 'brave') s += 0.5;
  s -= (card.cost || 0) * 0.05;
  return s;
}

function poolFor(spec) {
  return db.allCards().filter((card) => {
    if (!card || card.token || String(card.id).startsWith('DEMO')) return false;
    if (!(card.colors || []).includes(spec.color)) return false;
    if (card.contractCard && card.id !== spec.contractCardId) return false;
    if (!['spirit', 'nexus', 'magic', 'brave', 'ultimate'].includes(card.type)) return false;
    try { return db.isCardLegal(card.id, spec.format); } catch { return false; }
  });
}

// 配額槽位：[種類集合, 費用下限, 費用上限, 張數]
function slotsFor(spec) {
  const spiritLike = ['spirit', 'brave', 'ultimate'];
  if (spec.contractCardId) {
    return [
      [spiritLike, 0, 3, 15], [spiritLike, 4, 5, 11], [spiritLike, 6, 99, 5],
      [['nexus'], 0, 99, 3], [['magic'], 0, 99, 3],
    ]; // 37 + 契約 3 = 40
  }
  return [
    [spiritLike, 0, 3, 18], [spiritLike, 4, 5, 12], [spiritLike, 6, 99, 5],
    [['nexus'], 0, 99, 3], [['magic'], 0, 99, 2],
  ]; // 40
}

export function buildCustomDeck(spec) {
  const pool = poolFor(spec).sort((a, b) => score(b, spec) - score(a, spec) || a.id.localeCompare(b.id));
  const picked = new Map(); // id -> qty
  const pickedNames = new Map(); // 同名上限（不同卡號同名也算，如詩姫異圖）
  if (spec.contractCardId) {
    picked.set(spec.contractCardId, 3);
    pickedNames.set(db.getCard(spec.contractCardId).name, 3);
  }
  const maxQty = (card) => Math.min(3, db.maxCopiesFor(card.id, spec.format));
  const take = (types, lo, hi, count) => {
    let got = 0;
    for (const card of pool) {
      if (got >= count) break;
      if (!types.includes(card.type)) continue;
      if ((card.cost || 0) < lo || (card.cost || 0) > hi) continue;
      const room = Math.min(maxQty(card) - (picked.get(card.id) || 0),
        3 - (pickedNames.get(card.name) || 0));
      if (room <= 0) continue;
      const add = Math.min(room, count - got);
      picked.set(card.id, (picked.get(card.id) || 0) + add);
      pickedNames.set(card.name, (pickedNames.get(card.name) || 0) + add);
      got += add;
    }
    return got;
  };
  let short = 0;
  for (const [types, lo, hi, count] of slotsFor(spec)) {
    short += count - take(types, lo, hi, count);
  }
  // 配額不足（系統池太小）時用任意種類/費用補滿，仍優先高分卡。
  if (short > 0) short -= take(['spirit', 'brave', 'ultimate', 'nexus', 'magic'], 0, 99, short);
  const main = [...picked.entries()]
    .map(([id, qty]) => ({ id, qty }))
    .sort((a, b) => (db.getCard(a.id).cost - db.getCard(b.id).cost) || a.id.localeCompare(b.id));
  const core = main
    .map((e) => db.getCard(e.id))
    .filter((c) => spec.families.some((f) => (c.family || []).includes(f)))
    .sort((a, b) => (b.cost || 0) - (a.cost || 0) || (b.bp || 0) - (a.bp || 0))[0];
  return {
    id: spec.id,
    name: spec.name,
    group: spec.format === 'standard' ? 'standard' : 'eternal',
    format: spec.format,
    contractCardId: spec.contractCardId || null,
    main,
    meta: {
      color: spec.color, theme: spec.theme, source: 'custom',
      difficulty: spec.difficulty, desc: spec.desc,
      coreCardId: spec.contractCardId || core?.id || main[0]?.id,
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const decks = CUSTOM_SPECS.map(buildCustomDeck);
  for (const deck of decks) {
    const r = validateDeck(deck, db);
    const total = deck.main.reduce((a, e) => a + e.qty, 0);
    console.log(`${deck.id} total=${total} valid=${r.valid} ${r.errors.join('；')}`);
    if (!r.valid) process.exitCode = 1;
  }
  if (process.argv.includes('--write')) {
    const path = join(dataDir, 'starters.json');
    const data = JSON.parse(readFileSync(path, 'utf-8'));
    const ids = new Set(decks.map((d) => d.id));
    data.starters = [...data.starters.filter((s) => !ids.has(s.id)), ...decks];
    writeFileSync(path, JSON.stringify(data, null, 2) + '\n');
    console.log(`starters.json: ${data.starters.length} decks`);
  } else {
    console.log(JSON.stringify(decks, null, 2));
  }
}
