// 批次47：入口全路徑點擊稽核。
// 背景：批次46 修了快速對電腦/開始對戰靜默失敗，但其他入口
// （每日/故事/週活動/雙人/合作/錦標賽/連線/教學/續局/再戰）
// handler 例外仍可能靜默吞掉，玩家只看到「按了沒反應」。
// 本模組：
// 1. ENTRY_POINTS：所有「開始對戰」入口按鈕 id 清單（單一來源）。
// 2. auditEntryGuards(source)：靜態稽核 playUI 原始碼，每個入口的
//    handler 必須經 guardStart 包裝（點擊回饋＋錯誤可見＋防重複點），
//    新增入口忘了包，測試就會紅。
// 3. pushErrorLog / formatErrorLog：最近錯誤環形緩衝（診斷複製用）。

export const ENTRY_POINTS = [
  'quick-tutorial-btn', // 快速開始：教學對局
  'quick-pve-btn', // 快速對電腦
  'resume-local-btn', // 續局（class）
  'daily-start-btn', // 每日挑戰
  'weekly-start-btn', // 限時活動
  'story-start-btn', // 故事關卡
  'tourn-start-btn', // 錦標賽建立
  'tourn-play-btn', // 錦標賽打下一場
  'tutorial-match-btn', // 教學對局
  'guided-tutorial-btn', // 引導式實戰教學
  'tutorial-ch2-btn', // 進階教學第二章
  'tutorial-ch3-btn', // 進階教學第三章
  'pve-start', // 單機對電腦表單
  'hs-start', // 雙人同機
  'coop-start', // 雙人合作
  'coop-resume', // 合作續打
  'online-resume', // 連線重連
  'online-queue', // 隨機配對
  'online-create', // 建立房間
  'online-spectate', // 觀戰加入
  'online-join', // 房號加入
  'invite-join', // 邀請連結加入
  'rematch-btn', // 結算再來一場/再戰
];

/**
 * 靜態稽核：對每個入口 id，在原始碼中找它的 handler 綁定
 * （querySelector('#id') / querySelectorAll('.id') 後 400 字內），
 * 必須出現 guardStart。回違規陣列 [{id, reason}]。
 */
export function auditEntryGuards(source, { entries = ENTRY_POINTS, windowChars = 500 } = {}) {
  const src = String(source || '');
  const violations = [];
  for (const id of entries) {
    const needle1 = `'#${id}'`;
    const needle2 = `'.${id}'`;
    let idx = src.indexOf(needle1);
    if (idx === -1) idx = src.indexOf(needle2);
    // 找「綁定」位置：同 id 可能先出現在 HTML 模板，取最後一次出現
    // 通常是 handler 綁定；逐一檢查任一出現後 window 內有 guardStart。
    let guarded = false;
    let found = false;
    for (const needle of [needle1, needle2]) {
      let from = 0;
      while (true) {
        const at = src.indexOf(needle, from);
        if (at === -1) break;
        found = true;
        if (src.slice(at, at + windowChars).includes('guardStart')) guarded = true;
        from = at + needle.length;
      }
    }
    if (!found) violations.push({ id, reason: '入口按鈕不存在於原始碼（清單過期或按鈕被移除）' });
    else if (!guarded) violations.push({ id, reason: 'handler 未經 guardStart 包裝（例外可能靜默失敗）' });
  }
  return violations;
}

/** 最近錯誤環形緩衝：push 後只留最新 max 筆（純函式，回新陣列）。 */
export function pushErrorLog(list, message, { max = 5, at = null } = {}) {
  const entry = {
    at: at || new Date().toISOString(),
    message: String(message ?? 'unknown').replace(/\s+/g, ' ').trim().slice(0, 300),
  };
  return [...(Array.isArray(list) ? list : []), entry].slice(-max);
}

/** 診斷報告用的最近錯誤文字（無錯誤回空字串）。 */
export function formatErrorLog(list) {
  if (!Array.isArray(list) || !list.length) return '';
  return list.map((e) => `${String(e.at || '').slice(11, 19)} ${e.message}`).join('；');
}

/** 從 sessionStorage 讀錯誤緩衝（壞資料回 []）。 */
export function loadErrorLog(storage) {
  try {
    const raw = storage?.getItem('bs_error_log');
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

/** 記錄一筆錯誤到 sessionStorage 環形緩衝＋bs_last_error 相容欄位。 */
export function recordError(storage, message) {
  try {
    const next = pushErrorLog(loadErrorLog(storage), message);
    storage?.setItem('bs_error_log', JSON.stringify(next));
    storage?.setItem('bs_last_error', next[next.length - 1]?.message || '');
    return next;
  } catch { return []; }
}
