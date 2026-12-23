// 每週任務與通行證式獎勵軌（批次17）：
// - 週期：本機時區週一 00:00 到週日 23:59（weekKey＝該週週一日期 YYYY-MM-DD）。
// - 進度不另存計數，一律由既有紀錄推導：戰績（matchRecords.finishedAt）、
//   每日挑戰（dailyRecords 日期鍵）、故事通關時間（storyProgress.clearedAt）。
//   換裝置用同步碼還原上述紀錄後，本週進度自動跟著回來；跨週後舊週紀錄
//   不再計入新週（重置），但結算快照保留在 history（上限 52 週）。
// - 獎勵是榮譽制（稱號/徽章/頭像框），不發放影響對局的資源；已解鎖的
//   頭像框/稱號可裝備，顯示於戰績頁本區與好友面板自己的暱稱旁。
// - history 與裝備狀態隨同步碼 profile 備份（見 profileSync.js 的
//   weeklyPass 欄位：歷史依 weekKey 聯集取較高分、裝備以 updatedAt 較新勝）。
// 純函式與 storage 分離（storage 可注入），方便 Node 測試。
import { dateKeyOf, shiftDateKey, isDateKey } from './dailyChallenge.js';

export const WEEKLY_PASS_KEY = 'bs_weekly_pass_v1';
export const MAX_WEEKLY_HISTORY = 52;

// metric 對應 computeWeeklyProgress 的 metrics 欄位；points 為完成給分。
export const WEEKLY_TASKS = [
  { id: 'games-5', icon: '🎮', title: '完成 5 場對局', metric: 'games', target: 5, points: 20, unit: '場' },
  { id: 'wins-3', icon: '⚔️', title: '贏下 3 場對局', metric: 'wins', target: 3, points: 20, unit: '勝' },
  { id: 'online-2', icon: '🌐', title: '完成 2 場連線對戰', metric: 'onlineGames', target: 2, points: 15, unit: '場' },
  { id: 'daily-3', icon: '📅', title: '完成 3 天每日挑戰', metric: 'dailyDays', target: 3, points: 15, unit: '天' },
  { id: 'decks-3', icon: '🗂️', title: '用 3 副不同牌組出戰', metric: 'distinctDecks', target: 3, points: 10, unit: '副' },
  { id: 'friend-1', icon: '👥', title: '與好友完成 1 場對戰', metric: 'friendGames', target: 1, points: 10, unit: '場' },
  { id: 'story-1', icon: '📖', title: '通關 1 關故事模式', metric: 'storyClears', target: 1, points: 10, unit: '關' },
];
export const WEEKLY_MAX_POINTS = WEEKLY_TASKS.reduce((s, t) => s + t.points, 0); // 100

// 獎勵軌里程碑：points 門檻 → 徽章/稱號/頭像框（frameClass 對應 style.css）。
export const WEEKLY_REWARDS = [
  { points: 20, badge: '🥉', title: '週常新秀', frameId: 'bronze', frameLabel: '青銅框', frameClass: 'avatar-frame--bronze' },
  { points: 40, badge: '🥈', title: '週常鬥士', frameId: 'silver', frameLabel: '白銀框', frameClass: 'avatar-frame--silver' },
  { points: 60, badge: '🥇', title: '週常菁英', frameId: 'gold', frameLabel: '黃金框', frameClass: 'avatar-frame--gold' },
  { points: 80, badge: '🌈', title: '週常大師', frameId: 'rainbow', frameLabel: '虹彩框', frameClass: 'avatar-frame--rainbow' },
  { points: 100, badge: '👑', title: '全勤王者', frameId: 'crown', frameLabel: '皇冠框', frameClass: 'avatar-frame--crown' },
];

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** 某日期所在週的週一日期鍵（本機時區）。不合法日期回 null。 */
export function weekKeyOf(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const dow = (monday.getDay() + 6) % 7; // 週一=0 … 週日=6
  monday.setDate(monday.getDate() - dow);
  return dateKeyOf(monday);
}

export function isWeekKey(v) {
  if (!isDateKey(v)) return false;
  // weekKey 必須真的是週一，避免手改/舊資料把任意日期當週鍵結算。
  const d = new Date(`${v}T12:00:00`);
  return weekKeyOf(d) === v;
}

/** 週區間 { startKey, endKey }（週一～週日，含端點）。 */
export function weekRange(weekKey) {
  if (!isWeekKey(weekKey)) return null;
  return { startKey: weekKey, endKey: shiftDateKey(weekKey, 6) };
}

export function weekLabel(weekKey) {
  const range = weekRange(weekKey);
  if (!range) return '未知週次';
  const fmt = (k) => `${Number(k.slice(5, 7))}/${Number(k.slice(8, 10))}`;
  return `${fmt(range.startKey)}–${fmt(range.endKey)} 那週`;
}

/** 本週還剩幾天（含今天；週日回 1）。 */
export function weekDaysLeft(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  return 7 - ((d.getDay() + 6) % 7);
}

const inWeek = (dateKey, range) => !!dateKey && dateKey >= range.startKey && dateKey <= range.endKey;

/**
 * 由既有紀錄推導某一週的任務進度（純函式）：
 * - records：戰績陣列（只算有勝負視角 result win/loss，本機雙人不計，
 *   與成就/勝率口徑一致；finishedAt 以本機日期歸週）。
 * - dailyRecords：{ [dateKey]: record }，只算落在該週的日期。
 * - storyProgress：{ cleared: { [stageId]: { clearedAt } } }，通關時間落在
 *   該週才計（舊通關不灌進本週）。
 * 回傳 { weekKey, metrics, tasks:[{...定義,value,done,progress}], points,
 *        maxPoints, rewards:[{...里程碑,unlocked}], nextReward }。
 */
export function computeWeeklyProgress({ records = [], dailyRecords = {}, storyProgress = null } = {}, weekKey = weekKeyOf()) {
  const range = weekRange(weekKey) || weekRange(weekKeyOf());
  const metrics = {
    games: 0, wins: 0, onlineGames: 0, dailyDays: 0,
    distinctDecks: 0, friendGames: 0, storyClears: 0,
  };
  const deckKeys = new Set();
  for (const r of Array.isArray(records) ? records : []) {
    if (!r || (r.result !== 'win' && r.result !== 'loss')) continue;
    const day = r.finishedAt ? dateKeyOf(new Date(r.finishedAt)) : null;
    if (!inWeek(day, range)) continue;
    metrics.games++;
    if (r.result === 'win') metrics.wins++;
    if (r.mode === 'online') metrics.onlineGames++;
    if (r.opponentFriendId) metrics.friendGames++;
    const deckKey = r.myDeckId || r.myDeckName;
    if (deckKey) deckKeys.add(deckKey);
  }
  metrics.distinctDecks = deckKeys.size;
  if (dailyRecords && typeof dailyRecords === 'object') {
    metrics.dailyDays = Object.keys(dailyRecords).filter((k) => inWeek(k, range)).length;
  }
  const cleared = storyProgress?.cleared;
  if (cleared && typeof cleared === 'object') {
    for (const rec of Object.values(cleared)) {
      const day = rec?.clearedAt ? dateKeyOf(new Date(rec.clearedAt)) : null;
      if (inWeek(day, range)) metrics.storyClears++;
    }
  }
  const tasks = WEEKLY_TASKS.map((def) => {
    const value = metrics[def.metric] || 0;
    return {
      ...def, value,
      done: value >= def.target,
      progress: Math.min(1, value / def.target),
      remaining: Math.max(0, def.target - value),
    };
  });
  const points = tasks.filter((t) => t.done).reduce((s, t) => s + t.points, 0);
  const rewards = WEEKLY_REWARDS.map((r) => ({ ...r, unlocked: points >= r.points }));
  return {
    weekKey: range.startKey,
    range,
    metrics,
    tasks,
    points,
    maxPoints: WEEKLY_MAX_POINTS,
    rewards,
    nextReward: rewards.find((r) => !r.unlocked) || null,
  };
}

// ---- 本機狀態（歷史快照＋裝備）----
const FRAME_IDS = new Set(WEEKLY_REWARDS.map((r) => r.frameId));

export function sanitizeWeeklyState(raw) {
  const empty = { currentWeekKey: null, history: [], equipped: null, updatedAt: 0 };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return empty;
  const byWeek = new Map();
  for (const h of Array.isArray(raw.history) ? raw.history : []) {
    if (!h || !isWeekKey(h.weekKey)) continue;
    const entry = {
      weekKey: h.weekKey,
      points: Number.isFinite(h.points)
        ? Math.min(WEEKLY_MAX_POINTS, Math.max(0, Math.floor(h.points))) : 0,
      completedTaskIds: [...new Set((Array.isArray(h.completedTaskIds) ? h.completedTaskIds : [])
        .filter((id) => WEEKLY_TASKS.some((t) => t.id === id)))],
      settledAt: Number.isFinite(h.settledAt) && h.settledAt > 0 ? Math.floor(h.settledAt) : 0,
    };
    const prev = byWeek.get(entry.weekKey);
    if (!prev || entry.points > prev.points) byWeek.set(entry.weekKey, entry);
  }
  const history = [...byWeek.values()]
    .sort((a, b) => b.weekKey.localeCompare(a.weekKey))
    .slice(0, MAX_WEEKLY_HISTORY);
  let equipped = null;
  if (raw.equipped && typeof raw.equipped === 'object' && FRAME_IDS.has(raw.equipped.frameId)) {
    const reward = WEEKLY_REWARDS.find((r) => r.frameId === raw.equipped.frameId);
    equipped = {
      frameId: reward.frameId,
      title: reward.title, // 稱號跟著獎勵定義，不信任外部字串
      badge: reward.badge,
      updatedAt: Number.isFinite(raw.equipped.updatedAt) && raw.equipped.updatedAt > 0
        ? Math.floor(raw.equipped.updatedAt) : 0,
    };
  }
  return {
    currentWeekKey: isWeekKey(raw.currentWeekKey) ? raw.currentWeekKey : null,
    history,
    equipped,
    updatedAt: Number.isFinite(raw.updatedAt) && raw.updatedAt > 0 ? Math.floor(raw.updatedAt) : 0,
  };
}

export function loadWeeklyState(storage = defaultStorage()) {
  if (!storage) return sanitizeWeeklyState(null);
  try {
    return sanitizeWeeklyState(JSON.parse(storage.getItem(WEEKLY_PASS_KEY) || 'null'));
  } catch {
    return sanitizeWeeklyState(null);
  }
}

function saveWeeklyState(state, storage) {
  if (!storage) return false;
  try {
    storage.setItem(WEEKLY_PASS_KEY, JSON.stringify(sanitizeWeeklyState(state)));
    return true;
  } catch {
    return false; // 配額滿/隱私模式：歷史寫不進去不影響任務推導
  }
}

/**
 * 跨週結算（冪等，戰績頁開啟時呼叫）：把已結束的週依紀錄推導成快照
 * 存進 history（同週取較高分，不會被較少紀錄的裝置洗低），currentWeekKey
 * 推到本週。隔了多週沒開：中間每一週都結算（有紀錄才留快照，0 分的
 * 中間週不佔歷史；但最後記錄的那週即使 0 分也留，證明有來過）。
 * 時鐘倒退（now 的週比 current 早）不結算、不倒退。
 * 回傳 { state, settled: [本次新結算的快照...] }。
 */
export function rolloverWeeklyPass(input = {}, storage = defaultStorage(), now = new Date()) {
  const state = loadWeeklyState(storage);
  const thisWeek = weekKeyOf(now);
  if (!thisWeek) return { state, settled: [] };
  if (!state.currentWeekKey) {
    state.currentWeekKey = thisWeek;
    state.updatedAt = Date.now();
    saveWeeklyState(state, storage);
    return { state, settled: [] };
  }
  if (state.currentWeekKey >= thisWeek) return { state, settled: [] };
  const settled = [];
  let cursor = state.currentWeekKey;
  let guard = 0;
  while (cursor < thisWeek && guard++ < MAX_WEEKLY_HISTORY + 4) {
    const progress = computeWeeklyProgress(input, cursor);
    const snapshot = {
      weekKey: cursor,
      points: progress.points,
      completedTaskIds: progress.tasks.filter((t) => t.done).map((t) => t.id),
      settledAt: (now instanceof Date ? now : new Date(now)).getTime(),
    };
    if (snapshot.points > 0 || cursor === state.currentWeekKey) {
      const prev = state.history.find((h) => h.weekKey === cursor);
      if (!prev || snapshot.points > prev.points) {
        state.history = [snapshot, ...state.history.filter((h) => h.weekKey !== cursor)];
        settled.push(snapshot);
      }
    }
    cursor = shiftDateKey(cursor, 7);
  }
  state.history = state.history
    .sort((a, b) => b.weekKey.localeCompare(a.weekKey))
    .slice(0, MAX_WEEKLY_HISTORY);
  state.currentWeekKey = thisWeek;
  state.updatedAt = Date.now();
  saveWeeklyState(state, storage);
  return { state, settled };
}

/** 歷史＋本週的最高分（判斷獎勵是否已永久解鎖：解鎖過就不收回）。 */
export function weeklyBestPoints(state, currentPoints = 0) {
  const clean = sanitizeWeeklyState(state);
  return Math.max(currentPoints || 0, ...clean.history.map((h) => h.points), 0);
}

/**
 * 裝備某里程碑的頭像框/稱號。bestPoints 為歷史＋本週最高分，
 * 未達門檻回 { ok:false } 不寫入。frameId 傳 null 卸下。
 */
export function equipWeeklyReward(frameId, { storage = defaultStorage(), bestPoints = 0, now = Date.now() } = {}) {
  const state = loadWeeklyState(storage);
  if (frameId === null) {
    state.equipped = null;
    state.updatedAt = now;
    saveWeeklyState(state, storage);
    return { ok: true, state };
  }
  const reward = WEEKLY_REWARDS.find((r) => r.frameId === frameId);
  if (!reward) return { ok: false, error: '未知的頭像框', state };
  if (bestPoints < reward.points) {
    return { ok: false, error: `尚未解鎖（需單週達 ${reward.points} 分，目前最佳 ${bestPoints} 分）`, state };
  }
  state.equipped = { frameId: reward.frameId, title: reward.title, badge: reward.badge, updatedAt: now };
  state.updatedAt = now;
  saveWeeklyState(state, storage);
  return { ok: true, state };
}

/** 目前裝備的獎勵定義（含 frameClass），未裝備回 null。 */
export function equippedWeeklyReward(storage = defaultStorage()) {
  const { equipped } = loadWeeklyState(storage);
  if (!equipped) return null;
  return WEEKLY_REWARDS.find((r) => r.frameId === equipped.frameId) || null;
}

// ---- 同步（profileSync.weeklyPass 形狀）----
export function weeklySyncPayload(state = loadWeeklyState()) {
  const clean = sanitizeWeeklyState(state);
  return {
    currentWeekKey: clean.currentWeekKey,
    history: clean.history,
    equipped: clean.equipped,
    updatedAt: clean.updatedAt,
  };
}

/** 整包取代本機每週狀態（雲端合併結果寫回用）。 */
export function replaceWeeklyState(state, storage = defaultStorage()) {
  const clean = sanitizeWeeklyState(state);
  saveWeeklyState(clean, storage);
  return clean;
}

const escHtml = (v) => String(v ?? '').replace(/[&<>\"']/g, (ch) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[ch]));

/**
 * 戰績頁每週任務區 HTML（純字串組裝，呼叫端負責綁 [data-weekly-equip]）。
 * progress 為 computeWeeklyProgress 本週結果，state 為 rollover 後狀態。
 */
export function weeklyPassSectionHtml(progress, state, { now = new Date() } = {}) {
  const clean = sanitizeWeeklyState(state);
  const best = weeklyBestPoints(clean, progress.points);
  const equippedId = clean.equipped?.frameId || null;
  const taskRows = progress.tasks.map((t) => `
    <div class="weekly-task${t.done ? ' weekly-task--done' : ''}">
      <span class="weekly-task-icon" aria-hidden="true">${t.icon}</span>
      <span class="weekly-task-body">
        <strong>${escHtml(t.title)}</strong>
        <span class="weekly-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100"
          aria-valuenow="${Math.round(t.progress * 100)}" aria-label="${escHtml(t.title)}進度">
          <span style="width:${Math.round(t.progress * 100)}%"></span></span>
        <small>${t.done ? '✅ 已完成' : `${t.value} / ${t.target} ${t.unit}（還差 ${t.remaining}）`}・+${t.points} 分</small>
      </span>
    </div>`).join('');
  const rewardCells = progress.rewards.map((r) => {
    const unlockedEver = best >= r.points;
    const isEquipped = equippedId === r.frameId;
    return `<div class="weekly-reward${unlockedEver ? ' weekly-reward--unlocked' : ''}">
      <span class="avatar-frame ${r.frameClass}" aria-hidden="true">${unlockedEver ? r.badge : '🔒'}</span>
      <strong>${r.points} 分</strong>
      <small>${escHtml(r.title)}・${escHtml(r.frameLabel)}</small>
      ${unlockedEver
        ? `<button type="button" data-weekly-equip="${isEquipped ? '' : escHtml(r.frameId)}">${isEquipped ? '卸下' : '裝備'}</button>`
        : `<small>還差 ${r.points - progress.points} 分（本週）</small>`}
    </div>`;
  }).join('');
  const historyHtml = clean.history.length
    ? `<div class="weekly-history">${clean.history.slice(0, 8).map((h) => {
      const top = [...WEEKLY_REWARDS].reverse().find((r) => h.points >= r.points);
      return `<span class="weekly-history-item" title="完成 ${h.completedTaskIds.length} 個任務">${escHtml(weekLabel(h.weekKey))}：${h.points} 分${top ? ` ${top.badge} ${escHtml(top.title)}` : ''}</span>`;
    }).join('')}</div>`
    : '<p class="hint-small">尚無歷史週次；本週結束後，下週第一次開啟戰績頁會結算並保留在這裡。</p>';
  return `<div class="weekly-pass">
    <h4>🎫 每週任務與獎勵軌（${escHtml(weekLabel(progress.weekKey))}・剩 ${weekDaysLeft(now)} 天）</h4>
    <p class="hint-small">本週 <strong>${progress.points} / ${progress.maxPoints} 分</strong>${progress.nextReward
      ? `，再 ${progress.nextReward.points - progress.points} 分解鎖 ${progress.nextReward.badge} ${escHtml(progress.nextReward.title)}（${escHtml(progress.nextReward.frameLabel)}）`
      : '，本週獎勵軌全解鎖！'}任務進度由戰績/每日挑戰/故事通關自動推導，週一重置；獎勵為榮譽稱號與頭像框，解鎖後永久保留、可裝備顯示於好友面板。歷史最佳單週 ${best} 分。</p>
    <div class="weekly-progress weekly-progress--main" role="progressbar" aria-valuemin="0" aria-valuemax="100"
      aria-valuenow="${progress.points}" aria-label="本週獎勵軌進度"><span style="width:${progress.points}%"></span></div>
    <div class="weekly-tasks">${taskRows}</div>
    <div class="weekly-rewards">${rewardCells}</div>
    ${historyHtml}
  </div>`;
}
