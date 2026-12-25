// 批次58：戰績成就接線補完/觀戰大廳即時體驗/收藏冊複查/規則速查體驗（純函式可測）。

// ---- 1 戰績成就接線補完 ----
// computeAchievements 結果 → statsGuide 參數（批次57 函式已支援但未接）。
export function achievementGuideArgs(result) {
  if (!result) return { unlocked: 0, achievementTotal: 0, nextClosest: null };
  const nc = result.nextClosest;
  return {
    unlocked: result.unlockedCount || 0,
    achievementTotal: result.total || 0,
    nextClosest: nc ? { title: nc.title, remaining: nc.remaining, unit: nc.unit } : null,
  };
}

// ---- 2 觀戰大廳即時體驗 ----
// 大廳連線狀態文案：未連上/連線中/已連上（含更新時間）/斷線，
// 避免玩家盯著舊列表以為沒人、或斷線了還以為即時。
export function lobbyLiveGuide(_opts = {}) {
  const { state = 'idle', online = 0, activeGames = 0, spectators = 0, updatedAt = null, now = Date.now() } = _opts || {};
  if (state === 'connecting') return '🏠 大廳連線中…連上後會即時顯示公開房與可觀戰對局。';
  if (state === 'disconnected') return '🏠 大廳已斷線：下方列表是舊資料，確認伺服器位址後重新整理或改位址重連。';
  if (state !== 'live') return '🏠 連線到伺服器後顯示即時大廳（公開房／可觀戰對局／在線人數）。';
  const ago = updatedAt != null ? Math.max(0, Math.round((now - updatedAt) / 1000)) : null;
  const fresh = ago == null ? '' : ago <= 2 ? '（剛更新）' : `（${ago} 秒前更新）`;
  return `🏠 大廳即時中${fresh}：在線 ${online} 人・進行中 ${activeGames} 場・觀戰中 ${spectators} 人，列表會自動更新不用重新整理。`;
}

// ---- 3 收藏冊體驗複查 ----
// 依完成度給下一步：沒開始怎麼標、接近完成的系列先補哪個、全完成。
export function collectionGuide(_opts = {}) {
  const { ownedTotal = 0, total = 0, completeSets = 0, closestSet = null } = _opts || {};
  if (!total) return '📚 卡池載入完成後顯示系列收集進度。';
  if (!ownedTotal) {
    return '📚 還沒標記已擁有：在下方卡片點 ⬜ 標記你有的卡，收集冊會算各系列完成度（分母是卡池收錄張數）；星號收藏與已擁有是分開的。';
  }
  if (closestSet && closestSet.remaining > 0) {
    return `📚 已完成 ${completeSets} 個系列；最接近完成的是 ${closestSet.code}${closestSet.name ? `「${closestSet.name}」` : ''}，還差 ${closestSet.remaining} 張——點該系列篩選後補標最快。`;
  }
  return `📚 已擁有 ${ownedTotal}/${total} 張、完成 ${completeSets} 個系列；點系列可篩選該系列卡片補標。`;
}

// 最接近完成的系列（未完成、已擁有>0、剩餘最少；同剩餘取完成率高者）。
export function closestIncompleteSet(sets, minTotal = 20) {
  const candidates = (sets || [])
    .filter((s) => s && s.total >= minTotal && !s.complete && s.owned > 0)
    .map((s) => ({ ...s, remaining: s.total - s.owned }))
    .sort((a, b) => a.remaining - b.remaining || b.rate - a.rate);
  return candidates[0] || null;
}

// ---- 4 規則速查體驗 ----
// 關鍵字搜尋八步驟表：比對步驟名/自動說明/動作名/UI 入口，
// 回傳過濾後步驟（動作只留命中者；步驟名命中則整步保留）。
export function filterRulesAudit(audit, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return (audit || []).map((st) => ({ ...st, actions: [...(st.actions || [])] }));
  const hit = (s) => String(s || '').toLowerCase().includes(q);
  const out = [];
  for (const st of audit || []) {
    if (hit(st.label) || hit(st.auto)) { out.push({ ...st, actions: [...(st.actions || [])] }); continue; }
    const actions = (st.actions || []).filter((a) => hit(a.name) || hit(a.ui));
    if (actions.length) out.push({ ...st, actions });
  }
  return out;
}

export function rulesSearchSummary(query, filtered, audit) {
  const q = String(query || '').trim();
  if (!q) return `共 ${(audit || []).length} 個步驟；輸入關鍵字（如「魂核心」「攔截」「爆發」）快速找入口。`;
  const actions = (filtered || []).reduce((sum, st) => sum + (st.actions?.length || 0), 0);
  return actions
    ? `「${q}」找到 ${(filtered || []).length} 個步驟、${actions} 個相關動作。`
    : `「${q}」沒有找到相關規則，換個關鍵字試試（如「核心」「攻擊」「Flash」）。`;
}
