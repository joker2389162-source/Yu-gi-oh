// 卡池完整性透明化（批次34）：遊戲內顯示卡池總數/系列數/缺圖數/最近更新。
// 總數與系列數由目前載入的卡池即時計算（完整卡池背景載入完成前會標示載入中）；
// 缺圖與稽核數字來自批次33/34 對官方卡表的全查（shared/data/card-pool-audit.json
// 同步維護），寫死在此供離線顯示，更新卡池時一併更新本檔與稽核檔。
export const POOL_AUDIT = {
  updated: '2026-12-24',
  // 官方確定無卡圖、改顯示自製卡面的卡（批次33 全查 15,484 張僅此 5 張）
  artMissingIds: ['EX027', 'EX028', 'EX029', 'EX030', 'EX031'],
  note: '卡圖為官方網站熱連結；示範卡（DEMO）為系統測試用自製卡，無官方卡圖。',
};

export function computePoolStatus(cards, { complete = true } = {}) {
  const real = cards.filter((c) => !String(c.id).startsWith('DEMO'));
  const demo = cards.length - real.length;
  const sets = new Set(real.map((c) => c.set).filter(Boolean));
  const artMissing = real.filter((c) => POOL_AUDIT.artMissingIds.includes(c.id)).length;
  const byType = {};
  for (const c of real) byType[c.type] = (byType[c.type] || 0) + 1;
  return {
    total: cards.length,
    realTotal: real.length,
    demoTotal: demo,
    setCount: sets.size,
    artMissing,
    byType,
    complete,
    updated: POOL_AUDIT.updated,
  };
}

export function poolStatusHtml(status) {
  const typeLabel = { spirit: '精靈', ultimate: '究極', brave: 'Brave', nexus: 'Nexus', magic: '魔法' };
  const types = Object.entries(status.byType)
    .map(([t, n]) => `${typeLabel[t] || t} ${n.toLocaleString()}`)
    .join('・');
  return `
    <h3>🗂️ 卡池完整性</h3>
    <p class="hint">真實卡 <b>${status.realTotal.toLocaleString()}</b> 張・系列 <b>${status.setCount}</b> 個・示範卡 ${status.demoTotal} 張${status.complete ? '' : '（⏳ 完整卡池背景載入中，數字會再增加）'}</p>
    <p class="hint-small">${types}</p>
    <p class="hint-small">官方缺圖 ${status.artMissing} 張（${POOL_AUDIT.artMissingIds.join('、')}，顯示自製卡面）・最近更新 ${status.updated}。${POOL_AUDIT.note}</p>`;
}
