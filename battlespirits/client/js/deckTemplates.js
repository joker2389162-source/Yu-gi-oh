// 牌組範本庫（批次15）：六色各一副「熱門構築範本」，組牌頁一鍵匯入
// 為我的卡組。範本不存死卡號清單，而是完整卡池載入後依規則即時組裝：
// 從標準賽合法、單色、非合作/非契約的真實卡池中，依系統（主系統＋
// 副系統）、費用曲線配額、種類配額（精靈/據點/魔法）與 BP 效率
// 確定性挑選 40 張（同卡最多 3 張）。這樣卡池更新/輪替時範本會
// 跟著換成當期合法卡，不會留著已輪替的死卡號；組裝結果由呼叫端
// （deckUI）再用 validateDeck 驗證一次，合法才開放匯入。
//
// 限制（據實）：範本是「曲線與系統配比合理」的入門構築，不是
// 官方/賽場冠軍牌表；完整卡池未載入前不組裝（精簡標準包的卡
// 缺 blockIcon 等欄位，合法性判定不完整），UI 顯示等待提示。
import { analyzeDeck, COLOR_LABELS } from '../../shared/engine/deckAnalysis.js';

export const DECK_TEMPLATE_FORMAT = 'standard';
export const DECK_TEMPLATE_SIZE = 40;

// family/subFamily 為卡池資料中的系統名（日文原文，分析與挑選用）；
// name/desc/playstyle/weakness 為繁中說明（原創文案）。
export const DECK_TEMPLATES = [
  {
    id: 'tpl-red', color: 'red', family: '紅雲', subFamily: '風炎',
    name: '範本：赤・紅雲速攻',
    archetype: '速攻',
    desc: '赤單色紅雲系統範本：低費精靈鋪場吃折抵，中盤用高 BP 精靈連續攻擊壓生命。',
    playstyle: '前兩回合盡量鋪滿低費精靈當折抵來源，3–4 費主力接著登場；攻擊時優先換掉對手攔截者，Flash 魔法留給關鍵戰鬥。生命競速是你的主場，拖到後期會不利。',
    weakness: '怕清場與高 BP 攔截牆；手牌打完後續航弱，攻擊前先想好被攔截的交換是否划算。',
  },
  {
    id: 'tpl-purple', color: 'purple', family: '暗紫', subFamily: '屍骸',
    name: '範本：紫・暗紫消耗',
    archetype: '消耗控制',
    desc: '紫單色暗紫系統範本：中費精靈站場交換，靠系統連動與魔法慢慢磨掉對手資源。',
    playstyle: '不急著搶生命，先用中費精靈站穩場面、逼對手交解場；據點早點配置當折抵與連動來源，魔法留給對手的大型精靈。',
    weakness: '前期展開偏慢，遇到速攻要果斷用精靈攔截換命；高費卡抽太多時容易卡手。',
  },
  {
    id: 'tpl-green', color: 'green', family: '海緑', subFamily: '水精',
    name: '範本：綠・海綠展開',
    archetype: '展開中速',
    desc: '綠單色海綠系統範本：低費展開快、核心運轉順，用數量優勢滾起場面。',
    playstyle: '低費精靈與據點先鋪滿折抵，中費主力連續登場形成數量壓制；場面領先時主動攻擊，逼對手用攔截換你的小精靈。',
    weakness: '單體 BP 不突出，怕大型精靈站場；清場魔法會一次帶走鋪好的場面，留一手後備。',
  },
  {
    id: 'tpl-white', color: 'white', family: '白妙', subFamily: '怪石',
    name: '範本：白・白妙堅守',
    archetype: '防守反擊',
    desc: '白單色白妙系統範本：防守站場厚實，守住前中期後用高費精靈反推。',
    playstyle: '先配置據點與中費精靈守住生命，核心不要一次花完；對手攻勢緩下來後，高費精靈登場反擊，一次把生命差拉回來。',
    weakness: '主動進攻節奏慢，回合拖太久會被對手的大型連動壓過；注意保留 Flash 核心。',
  },
  {
    id: 'tpl-yellow', color: 'yellow', family: '黄玉', subFamily: '呪物',
    name: '範本：黃・黃玉節奏',
    archetype: '節奏中速',
    desc: '黃單色黃玉系統範本：費用曲線平滑，每回合都有事做，靠節奏差取勝。',
    playstyle: '照費用曲線穩穩出牌，不要為了大卡跳過一回合；攻擊與攔截都以交換划算為原則，魔法用在扭轉戰鬥結果的時機。',
    weakness: '爆發力普通，場面落後時翻盤手段有限；對手鋪場比你快時要優先解關鍵精靈。',
  },
  {
    id: 'tpl-blue', color: 'blue', family: '青樹', subFamily: '狩獣',
    name: '範本：藍・青樹壓制',
    archetype: '場面壓制',
    desc: '藍單色青樹系統範本：中高費精靈 BP 扎實，站場後逐步壓制對手場面。',
    playstyle: '低費精靈先當折抵與攔截牆，中盤主力登場後每回合主動攻擊；對手場面被壓住時再補據點擴大優勢。',
    weakness: '高費比例偏高，起手全是高費會很痛苦；前期生命被壓太低時後期也救不回來。',
  },
];

export function deckTemplateById(id) {
  return DECK_TEMPLATES.find((t) => t.id === id) || null;
}

// 組裝配額：[種類, 費用下限, 費用上限, 種數, 每種張數]，合計 40 張。
// 與官方預組（精靈 33/據點 3/魔法 4）刻意不同配比：據點與魔法
// 拉高，讓新手有更多折抵來源與 Flash 手段，曲線也更平滑。
const TEMPLATE_SLOTS = [
  ['spirit', 0, 3, 5, 3], // 低費精靈 15
  ['spirit', 4, 5, 3, 3], // 中費精靈 9
  ['spirit', 6, 99, 1, 3], // 高費主力 3
  ['spirit', 6, 99, 1, 2], // 高費副主力 2
  ['nexus', 0, 99, 2, 3], // 據點 6
  ['magic', 0, 99, 1, 3], // 魔法 3
  ['magic', 0, 99, 1, 2], // 魔法 2
];

const RARITY_BONUS = { X: 1.5, M: 1.2, R: 0.5, C: 0 };

function cardScore(card, template) {
  let score = 0;
  const families = card.family || [];
  if (families.includes(template.family)) score += 3;
  if (template.subFamily && families.includes(template.subFamily)) score += 2;
  // BP 效率：同費用 BP 越高越優先（魔法/據點 bp 為 0，不受影響）。
  if (card.bp) score += card.bp / (1000 * (card.cost + 1));
  score += RARITY_BONUS[card.rarity] || 0;
  // Flash 魔法與爆發卡在實戰更有彈性，優先選入。
  if (card.type === 'magic' && /フラッシュ/.test(card.text || '')) score += 0.8;
  if (card.burst) score += 0.5;
  // 費用折抵顏色與主色一致才吃得到折抵；不一致扣分。
  if (card.costAlleviationColor && card.costAlleviationColor !== template.color) score -= 1;
  score -= (card.cost || 0) * 0.08; // 同分時偏好低費，曲線更順
  return score;
}

/** 範本候選卡池：標準賽合法、單色、非合作/代幣/契約/示範卡。 */
export function templateCardPool(db, template) {
  if (!db?.allCards || !template) return [];
  return db.allCards().filter((card) => {
    if (!card || (card.colors || []).length !== 1 || card.colors[0] !== template.color) return false;
    if (card.collab || card.token || card.contractCard) return false;
    if (String(card.id).startsWith('DEMO')) return false;
    if (!['spirit', 'nexus', 'magic'].includes(card.type)) return false;
    try {
      return db.isCardLegal(card.id, DECK_TEMPLATE_FORMAT);
    } catch {
      return false;
    }
  });
}

/**
 * 組裝一副範本牌組。回傳 { template, ready, deck, total, missing,
 * poolSize, summary }：完整卡池未載入（db.isComplete() 為 false）
 * 或候選池不足以組滿 40 張時 ready=false、deck=null，UI 顯示原因
 * 不要硬湊。summary 為 analyzeDeck 結果（曲線/系統/提示）。
 */
export function buildTemplateDeck(db, templateOrId) {
  const template = typeof templateOrId === 'string'
    ? deckTemplateById(templateOrId) : templateOrId;
  if (!template) return { template: null, ready: false, deck: null, total: 0, missing: [], poolSize: 0, summary: null, reason: '未知範本' };
  const complete = typeof db?.isComplete === 'function' ? db.isComplete() : true;
  if (!complete) {
    return {
      template, ready: false, deck: null, total: 0, missing: [], poolSize: 0,
      summary: null, reason: '完整卡池背景載入中，載入完成後範本會自動組裝',
    };
  }
  const pool = templateCardPool(db, template)
    .map((card) => ({ card, score: cardScore(card, template) }))
    .sort((a, b) => b.score - a.score || (a.card.id < b.card.id ? -1 : 1));
  const chosen = new Map(); // cardId -> qty
  const pick = (predicate, kinds, qtyEach) => {
    let picked = 0;
    for (const { card } of pool) {
      if (picked >= kinds) break;
      if (chosen.has(card.id) || !predicate(card)) continue;
      chosen.set(card.id, qtyEach);
      picked++;
    }
    return picked;
  };
  for (const [type, minCost, maxCost, kinds, qtyEach] of TEMPLATE_SLOTS) {
    const got = pick(
      (c) => c.type === type && c.cost >= minCost && c.cost <= maxCost, kinds, qtyEach,
    );
    if (got < kinds) {
      // 配額桶不足（卡池變動）：先放寬費用、再放寬種類補齊，
      // 張數維持每種 qtyEach，總量不變。
      const rest = kinds - got;
      const got2 = pick((c) => c.type === type, rest, qtyEach);
      if (got2 < rest) pick(() => true, rest - got2, qtyEach);
    }
  }
  const main = [...chosen.entries()]
    .map(([id, qty]) => ({ id, qty }))
    .sort((a, b) => {
      const ca = db.getCard(a.id);
      const cb = db.getCard(b.id);
      return ca.cost - cb.cost || (a.id < b.id ? -1 : 1);
    });
  const total = main.reduce((s, e) => s + e.qty, 0);
  const missing = main.filter((e) => !db.hasCard(e.id)).map((e) => e.id);
  if (total !== DECK_TEMPLATE_SIZE || missing.length) {
    return {
      template, ready: false, deck: null, total, missing,
      poolSize: pool.length, summary: null,
      reason: `候選卡池不足以組滿 ${DECK_TEMPLATE_SIZE} 張（目前 ${total} 張），暫時無法匯入`,
    };
  }
  const deck = {
    id: template.id,
    name: template.name,
    format: DECK_TEMPLATE_FORMAT,
    main,
    contractCardId: null,
  };
  return {
    template, ready: true, deck, total, missing, poolSize: pool.length,
    summary: analyzeDeck(deck, db), reason: null,
  };
}

/** 全部範本組裝結果（組牌頁範本庫列表用）。 */
export function buildAllTemplateDecks(db) {
  return DECK_TEMPLATES.map((t) => buildTemplateDeck(db, t));
}

/** 範本卡片一覽文字（匯入前預覽/測試用）：「3x 卡名（費用）」逐行。 */
export function templateDeckListText(built, db) {
  if (!built?.deck) return '';
  return built.deck.main.map((e) => {
    const card = db?.hasCard(e.id) ? db.getCard(e.id) : null;
    const name = card ? (card.nameZh || card.name) : e.id;
    return `${e.qty}x ${name}（費用 ${card?.cost ?? '?'}）`;
  }).join('\n');
}

export { COLOR_LABELS as TEMPLATE_COLOR_LABELS };
