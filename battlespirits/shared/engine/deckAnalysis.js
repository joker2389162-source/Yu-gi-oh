// 牌組分析與組牌建議（純函式，可測試）：費用曲線、顏色/系統分布、
// 折抵來源檢查與即時提示。只給建議、不擋組牌；合法性仍由 format.js 判定。

export const COLOR_LABELS = {
  red: '赤', purple: '紫', green: '綠', white: '白', yellow: '黃', blue: '藍',
};
export const TYPE_LABELS = {
  spirit: '精靈', nexus: '據點', magic: '魔法', brave: 'Brave', ultimate: '究極',
};
const FIELD_TYPES = ['spirit', 'nexus', 'ultimate', 'brave'];

/**
 * deck: { main: [{id, qty}] }；db: createCardDatabase() 回傳物件（需 hasCard/getCard）。
 * 回傳 { total, unknown, curve, avgCost, lowCost, highCost, colors, families,
 *        types, alleviation: {demand, sources}, tips: [{level, code, message}] }
 * curve 以費用 0..7 與 '8+' 分桶（張數）。
 */
export function analyzeDeck(deck, db) {
  const curve = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, '8+': 0 };
  const colors = {};
  const families = {};
  const types = {};
  const demand = {}; // 折抵需求：顏色 -> 需要該色折抵的卡張數
  const sources = {}; // 折抵來源：顏色 -> 場上能提供該色折抵的卡張數
  let total = 0;
  let unknown = 0;
  let costSum = 0;
  let lowCost = 0; // 費用 <=3（BS 折抵後 3 費常以 2 費出場，算低費）
  let highCost = 0; // 費用 >=6

  for (const entry of deck?.main || []) {
    const qty = Math.max(0, entry.qty || 0);
    if (!qty) continue;
    if (!db.hasCard(entry.id)) { unknown += qty; continue; }
    const card = db.getCard(entry.id);
    total += qty;
    const cost = card.cost ?? 0;
    costSum += cost * qty;
    curve[cost >= 8 ? '8+' : cost] += qty;
    if (cost <= 3) lowCost += qty;
    if (cost >= 6) highCost += qty;
    types[card.type] = (types[card.type] || 0) + qty;
    for (const color of card.colors || []) {
      if (!COLOR_LABELS[color]) continue; // '-'/'極' 等非標準色不計入分布
      colors[color] = (colors[color] || 0) + qty;
      if (FIELD_TYPES.includes(card.type)) {
        sources[color] = (sources[color] || 0) + qty;
      }
    }
    for (const family of card.family || []) {
      families[family] = (families[family] || 0) + qty;
    }
    if (card.costAlleviationColor && COLOR_LABELS[card.costAlleviationColor]) {
      demand[card.costAlleviationColor] = (demand[card.costAlleviationColor] || 0) + qty;
    }
  }

  const tips = [];
  const tip = (level, code, message) => tips.push({ level, code, message });
  if (total > 0) {
    if (lowCost / total < 0.35) {
      tip('warn', 'low-cost', `低費卡（費用≤3）只有 ${lowCost} 張（${Math.round((lowCost / total) * 100)}%），前期容易卡手；建議至少約三分之一是低費卡鋪場與折抵。`);
    }
    if (highCost / total > 0.25) {
      tip('warn', 'high-cost', `高費卡（費用≥6）有 ${highCost} 張（${Math.round((highCost / total) * 100)}%）偏多，前期抽到會動不了；考慮減少或補低費與折抵來源。`);
    }
    const avgCost = costSum / total;
    if (avgCost > 4.2) {
      tip('warn', 'avg-cost', `平均費用 ${avgCost.toFixed(1)} 偏高，節奏會慢；建議壓到 4 以下。`);
    }
    if (total >= 30 && curve[3] === 0 && curve[4] === 0) {
      tip('warn', 'curve-gap', '費用曲線在 3–4 費斷層：低費鋪完後中盤沒牌可出，考慮補中費卡。');
    } else if (total >= 30 && curve[0] + curve[1] + curve[2] === 0) {
      tip('warn', 'curve-gap-2', '沒有費用≤2 的卡：第一回合節奏容易斷，考慮補低費精靈/據點。');
    }
    for (const [color, need] of Object.entries(demand)) {
      const src = sources[color] || 0;
      if (src === 0) {
        tip('bad', 'alleviation-none', `${need} 張卡需要${COLOR_LABELS[color]}色折抵，但牌組裡沒有${COLOR_LABELS[color]}色場上卡當折抵來源，這些卡永遠要付全額。`);
      } else if (src < 8) {
        tip('warn', 'alleviation-low', `${need} 張卡需要${COLOR_LABELS[color]}色折抵，折抵來源（${COLOR_LABELS[color]}色場上卡）只有 ${src} 張，折抵容易吃不滿；建議補到 8 張以上。`);
      }
    }
    const majorColors = Object.entries(colors).filter(([, n]) => n >= 5);
    if (majorColors.length >= 3) {
      tip('warn', 'multi-color', `牌組混了 ${majorColors.length} 個主要顏色（${majorColors.map(([c, n]) => `${COLOR_LABELS[c]}${n}`).join('、')}），各色折抵來源會被稀釋；混色請確認每色來源都夠。`);
    }
    if ((types.magic || 0) === 0 && total >= 40) {
      tip('info', 'no-magic', '沒有魔法卡：Flash 時機完全沒手段，考慮放幾張 Flash 魔法防禦或解場。');
    }
    if ((types.magic || 0) / total > 0.3) {
      tip('warn', 'too-magic', `魔法卡 ${types.magic} 張（${Math.round((types.magic / total) * 100)}%）偏多，場面容易鋪不起來。`);
    }
    const topFamily = Object.entries(families).sort((a, b) => b[1] - a[1])[0];
    if (total >= 40 && (!topFamily || topFamily[1] < 8)) {
      tip('info', 'family-low', '系統集中度低：沒有任一系統達到 8 張，系統連動效果不容易觸發；可考慮往單一系統靠攏。');
    }
    if (!tips.length) {
      tip('ok', 'balanced', '曲線與折抵來源看起來均衡，沒有明顯問題。');
    }
  }

  return {
    total,
    unknown,
    curve,
    avgCost: total ? costSum / total : 0,
    lowCost,
    highCost,
    colors,
    families: Object.entries(families).sort((a, b) => b[1] - a[1]).slice(0, 8)
      .map(([name, count]) => ({ name, count })),
    types,
    alleviation: { demand, sources },
    tips,
  };
}
