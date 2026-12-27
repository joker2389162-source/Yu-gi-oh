// 對戰重播：記錄每場對局的事件序列與關鍵盤面快照，存在本機
// localStorage（bs_match_replays_v1），與戰績紀錄（matchRecords.js）
// 以同一個對局 id 關聯；戰績頁點「重播」逐步還原場面。
//
// 設計原則：
// - 純函式邏輯（快照編碼／log 精簡／淘汰／文字描述）與 storage 分離，
//   storage 可注入假物件，方便在 Node 測試（server/scripts/test-replay.mjs）。
// - 只存重播需要的必要欄位，全部用位置陣列編碼壓小體積；卡名不存，
//   只存 cardId，重播時查卡片資料庫。手牌只存張數（不存內容），
//   所以 PvE 不會洩漏電腦手牌、線上也不會洩漏對手手牌（本來就沒收到）。
// - 與戰績同一規則：只存「有勝負的已結束對局」；中途離開／未結束不存
//   （棄權例外：線上對手離開視為對手棄權、本機獲勝，照常存）。
// - 容量管理：最多保留最近 MAX_REPLAYS 場且總量不超過
//   MAX_REPLAY_TOTAL_CHARS，超出淘汰最舊重播；淘汰只刪重播資料，
//   不影響戰績統計本身。寫入失敗（配額滿）逐級淘汰重試，
//   最後仍失敗就放棄這場重播、不拋錯、不影響對局與戰績。
//
// Frame 位置陣列格式（decodeFrame 還原）：
//   [turn, stepIdx, activePlayer, winner(-1=未定), player0, player1, log[], pendingAttack?]
//   player = [life, reserve, coreTrash, handCount, deckCount, burstCount, field[]]
//   field 卡 = [uid, cardId, cores, bp, flags, bravedCardIds?]
//     flags 位元：1=疲勞 2=已轉醒 4=已煌臨（kourinStack>1）
//   pendingAttack = [attackerUid, blockerUid, flashPhase]
// Log 條目精簡：依 LOG_FIELDS 白名單順序的位置陣列，尾端 null 省略；
// 不在白名單的欄位（例如 u-trigger 的長 effectText）不存。
import { TURN_STEPS, STEP_LABELS } from '../../shared/engine/rules.js';
import { diffRecentLog } from './sound.js';

export const MATCH_REPLAYS_KEY = 'bs_match_replays_v1';
export const MAX_REPLAYS = 20;
// localStorage 一般約 5MB，且還要放戰績／牌組／同步資料；
// 重播總量上限抓 120 萬字元（多為 ASCII，約 1.2MB），留足餘裕。
export const MAX_REPLAY_TOTAL_CHARS = 1_200_000;
// 單場 frame 上限：超長對局在存檔前抽稀（thinFrames），保留關鍵 frame。
export const MAX_REPLAY_FRAMES = 800;

const LOG_FIELDS = [
  'type', 'player', 'cardId', 'uid', 'target', 'targetUid', 'hostUid', 'source',
  'action', 'trigger', 'amount', 'count', 'winner', 'reason',
  'step', 'turn', 'activePlayer', 'phase', 'fromId', 'toId', 'from',
  'attackerUid', 'blockerUid', 'blocked', 'lifeLost', 'destroyed',
  'milledCardId', 'hit', 'soulEnergyMoved',
];

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

const num = (v, fallback = 0) => (Number.isFinite(v) ? v : fallback);

// ---- 快照編碼（state 形狀＝引擎 getState / 線上收到的 state）----
export function encodePlayerSnapshot(p) {
  const field = (p?.field || []).map((c) => {
    const flags = (c.exhausted ? 1 : 0) | (c.awakened ? 2 : 0)
      | (Array.isArray(c.kourinStack) && c.kourinStack.length > 1 ? 4 : 0);
    const card = [
      c.uid ?? null,
      c.cardId ?? null,
      Array.isArray(c.cores) ? c.cores.length : num(c.cores),
      Number.isFinite(c.bp) ? c.bp : null,
      flags,
    ];
    const braved = (c.bravedWith || []).map((b) => b?.cardId).filter(Boolean);
    if (braved.length) card.push(braved);
    return card;
  });
  return [
    num(p?.life), num(p?.reserve), num(p?.coreTrash),
    num(p?.handCount ?? p?.hand?.length), num(p?.deckCount),
    num(p?.burstZoneCount), field,
  ];
}

export function compactLogEntry(entry) {
  if (!entry || typeof entry !== 'object' || typeof entry.type !== 'string') return null;
  const out = LOG_FIELDS.map((k) => (entry[k] === undefined ? null : entry[k]));
  while (out.length > 1 && out[out.length - 1] === null) out.pop();
  return out;
}

export function expandLogEntry(compact) {
  if (!Array.isArray(compact) || typeof compact[0] !== 'string') return null;
  const entry = {};
  compact.forEach((v, i) => {
    if (v !== null && v !== undefined && LOG_FIELDS[i]) entry[LOG_FIELDS[i]] = v;
  });
  return entry;
}

export function encodeFrame(state, logEntries = []) {
  if (!state || !Array.isArray(state.players) || state.players.length < 2) return null;
  const frame = [
    num(state.turnNumber, 1),
    Math.max(0, TURN_STEPS.indexOf(state.step)),
    state.activePlayerIndex === 1 ? 1 : 0,
    state.winner === 0 || state.winner === 1 ? state.winner : -1,
    encodePlayerSnapshot(state.players[0]),
    encodePlayerSnapshot(state.players[1]),
    (logEntries || []).map(compactLogEntry).filter(Boolean),
  ];
  if (state.pendingAttack) {
    frame.push([
      state.pendingAttack.attackerUid ?? null,
      state.pendingAttack.blockerUid ?? null,
      state.pendingAttack.flashPhase ?? null,
    ]);
  }
  return frame;
}

export function decodePlayerSnapshot(p) {
  const a = Array.isArray(p) ? p : [];
  return {
    life: num(a[0]), reserve: num(a[1]), coreTrash: num(a[2]),
    handCount: num(a[3]), deckCount: num(a[4]), burstZoneCount: num(a[5]),
    field: (Array.isArray(a[6]) ? a[6] : []).map((c) => ({
      uid: c?.[0] ?? null,
      cardId: c?.[1] ?? null,
      cores: num(c?.[2]),
      bp: Number.isFinite(c?.[3]) ? c[3] : null,
      exhausted: !!(c?.[4] & 1),
      awakened: !!(c?.[4] & 2),
      kourined: !!(c?.[4] & 4),
      bravedCardIds: Array.isArray(c?.[5]) ? c[5] : [],
    })),
  };
}

export function decodeFrame(frame) {
  if (!Array.isArray(frame) || frame.length < 7) return null;
  const step = TURN_STEPS[frame[1]] || TURN_STEPS[0];
  return {
    turnNumber: num(frame[0], 1),
    step,
    stepLabel: STEP_LABELS[step] || step,
    activePlayerIndex: frame[2] === 1 ? 1 : 0,
    winner: frame[3] === 0 || frame[3] === 1 ? frame[3] : null,
    players: [decodePlayerSnapshot(frame[4]), decodePlayerSnapshot(frame[5])],
    log: (Array.isArray(frame[6]) ? frame[6] : []).map(expandLogEntry).filter(Boolean),
    pendingAttack: Array.isArray(frame[7])
      ? { attackerUid: frame[7][0] ?? null, blockerUid: frame[7][1] ?? null, flashPhase: frame[7][2] ?? null }
      : null,
  };
}

// ---- 記錄器 ----
// meta：{ id, mode, myIndex, deckNames, aiDifficulty }，id 與戰績紀錄相同。
// partial：斷線重連／重開頁面接回對局時標記（開頭或中段事件可能缺漏）。
export function createReplayRecorder(meta = {}) {
  const frames = [];
  let logCursor = 0; // 本機：已消費到 game.log 的第幾筆
  let prevRecentLog = null; // 線上：上一份 recentLog（內容差異去重）

  const recorder = {
    meta: { ...meta },
    frames,
    partial: !!meta.partial,

    // 通用：給 state 與「這次新增的 log 條目」。
    // 盤面與上一 frame 完全相同且沒有新 log 時跳過（例如 UI 選目標重繪），
    // 避免一堆無變化 frame 灌爆容量。
    capture(state, logEntries = []) {
      const frame = encodeFrame(state, logEntries);
      if (!frame) return false;
      const prev = frames[frames.length - 1];
      if (prev && !frame[6].length
        && JSON.stringify(frame.slice(0, 6)) === JSON.stringify(prev.slice(0, 6))
        && JSON.stringify(frame[7] ?? null) === JSON.stringify(prev[7] ?? null)) {
        return false;
      }
      frames.push(frame);
      return true;
    },

    // 本機 PvE／雙人／教學：傳引擎完整 game.log，游標去重只取新增部分。
    captureFromEngine(state, fullLog) {
      const log = Array.isArray(fullLog) ? fullLog : [];
      if (log.length < logCursor) logCursor = 0; // 防呆：log 被重置
      const entries = log.slice(logCursor);
      logCursor = log.length;
      return recorder.capture(state, entries);
    },

    // 線上：state 只帶 recentLog（最近 10 筆），用內容重疊差異去重；
    // 第一份 state 的 recentLog 全收（開局事件）。斷線期間超過 10 筆的
    // 事件會缺漏，呼叫端在重連時把 partial 設 true 標記。
    captureOnline(state) {
      if (!state) return false;
      const recent = state.recentLog || [];
      const entries = prevRecentLog === null ? [...recent] : diffRecentLog(prevRecentLog, recent);
      prevRecentLog = recent;
      return recorder.capture(state, entries);
    },

    // 組成可存檔的重播物件；沒有 frame 或沒有勝者回 null（不存未結束對局）。
    // winner 允許由呼叫端給（線上對手棄權時最後 frame 的 winner 仍是 null）。
    finalize({ winner, endReason = 'game-end', finishedAt = null } = {}) {
      const w = winner === 0 || winner === 1 ? winner : null;
      if (w === null || !frames.length || !recorder.meta.id) return null;
      return {
        v: 1,
        id: recorder.meta.id,
        mode: recorder.meta.mode || null,
        myIndex: recorder.meta.myIndex === 0 || recorder.meta.myIndex === 1
          ? recorder.meta.myIndex : null,
        deckNames: Array.isArray(recorder.meta.deckNames)
          ? [recorder.meta.deckNames[0] || null, recorder.meta.deckNames[1] || null]
          : [null, null],
        aiDifficulty: recorder.meta.aiDifficulty || null,
        winner: w,
        endReason,
        partial: recorder.partial || undefined,
        finishedAt: finishedAt || new Date().toISOString(),
        frames: thinFrames(frames, MAX_REPLAY_FRAMES),
      };
    },
  };
  return recorder;
}

// frame 抽稀：超過上限時保留首尾、生命變化、勝負判定與含 game-end 的
// frame，其餘每隔一格保留；被刪 frame 的 log 併入下一個保留 frame，
// 事件序列不遺失（只是盤面快照變疏）。
export function thinFrames(frames, maxFrames = MAX_REPLAY_FRAMES) {
  const list = Array.isArray(frames) ? frames : [];
  if (list.length <= maxFrames) return list;
  const keep = new Set([0, list.length - 1]);
  for (let i = 1; i < list.length; i++) {
    const f = list[i];
    const prev = list[i - 1];
    if (f[4]?.[0] !== prev[4]?.[0] || f[5]?.[0] !== prev[5]?.[0]) keep.add(i); // 生命變化
    if (f[3] !== -1) keep.add(i); // 勝負已判定
    if ((f[6] || []).some((e) => e[0] === 'game-end')) keep.add(i);
  }
  // 還超上限就等距補滿到上限為止（關鍵 frame 已先保留，可能略超，接受）
  const stride = Math.ceil(list.length / maxFrames);
  for (let i = 0; i < list.length && keep.size < maxFrames; i += stride) keep.add(i);
  const out = [];
  let carriedLog = [];
  for (let i = 0; i < list.length; i++) {
    if (keep.has(i)) {
      const f = list[i].slice();
      f[6] = [...carriedLog, ...(f[6] || [])];
      carriedLog = [];
      out.push(f);
    } else {
      carriedLog.push(...(list[i][6] || []));
    }
  }
  return out;
}

// ---- 儲存（淘汰只動重播，不動戰績）----
function isValidReplay(r) {
  return !!r && typeof r === 'object' && typeof r.id === 'string' && r.id
    && Array.isArray(r.frames) && r.frames.length > 0
    && (r.winner === 0 || r.winner === 1);
}

export function loadReplays(storage = defaultStorage()) {
  if (!storage) return [];
  try {
    const parsed = JSON.parse(storage.getItem(MATCH_REPLAYS_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidReplay).slice(0, MAX_REPLAYS);
  } catch {
    return [];
  }
}

export function loadReplay(id, storage = defaultStorage()) {
  return loadReplays(storage).find((r) => r.id === id) || null;
}

export function replayIdSet(storage = defaultStorage()) {
  return new Set(loadReplays(storage).map((r) => r.id));
}

// 依場數與總量上限淘汰最舊（陣列尾端）；至少保留最新一場，
// 即使它單場就超過總量上限（寫入時再靠配額降級處理）。
export function evictReplays(replays, {
  maxCount = MAX_REPLAYS,
  maxChars = MAX_REPLAY_TOTAL_CHARS,
} = {}) {
  const list = (Array.isArray(replays) ? replays : []).filter(isValidReplay).slice(0, maxCount);
  while (list.length > 1 && JSON.stringify(list).length > maxChars) list.pop();
  return list;
}

// 存一場重播（最新在前、同 id 取代舊的）。回 { saved, replays, chars }。
// 配額不足時逐級淘汰最舊重試；連只剩這場都寫不進去就放棄（saved:false），
// 不拋錯——重播是加值功能，不能拖垮對局或戰績。
export function saveReplay(replay, storage = defaultStorage(), limits = {}) {
  if (!isValidReplay(replay) || !storage) return { saved: false, replays: [], chars: 0 };
  let list = evictReplays(
    [replay, ...loadReplays(storage).filter((r) => r.id !== replay.id)],
    limits,
  );
  while (list.length) {
    try {
      const raw = JSON.stringify(list);
      storage.setItem(MATCH_REPLAYS_KEY, raw);
      return { saved: true, replays: list, chars: raw.length };
    } catch {
      if (list.length === 1) break;
      list = list.slice(0, Math.max(1, Math.ceil(list.length / 2)));
    }
  }
  return { saved: false, replays: list, chars: 0 };
}

export function clearReplays(storage = defaultStorage()) {
  if (!storage) return false;
  try {
    storage.removeItem(MATCH_REPLAYS_KEY);
    return true;
  } catch {
    return false;
  }
}

// 單場大小（字元數，約等於 bytes；中文 reason 等少數字元以 UTF-16 計 2 倍內）
export function replaySizeChars(replay) {
  try {
    return JSON.stringify(replay).length;
  } catch {
    return 0;
  }
}

// ---- log 條目 → 人看的文字 ----
// nameOf(cardId) 查卡名（查不到回 cardId）；uidName(uid) 由呼叫端用
// 目前/前一 frame 場上卡建對照（攻擊/攔截/破壞 log 只帶 uid）。
// myIndex 有值時玩家標示用「你／對手」，否則「玩家1／玩家2」。
// 批次41：效果 log 動作中文標籤（舊版直接顯示 bpModify/mill 等英文代碼）
const EFFECT_ACTION_LABELS_ZH = {
  destroy: '破壞', exhaust: '疲勞', refresh: '回復', bounce: '回手牌',
  bottomDeck: '回牌庫底', topDeck: '回牌庫頂', bpModify: 'BP 修正',
  mill: '牌庫送棄牌區', draw: '抽牌', coreRemove: '移除核心',
  discardOpponentHand: '棄手牌', discardOwnHand: '棄手牌', search: '搜尋選卡',
  // 批次117：補齊全部 action 中文標籤，未知也不外露英文內部字樣
  unblockable: '不可攔截', trashToHand: '棄牌區回收', summonFree: '免費召喚',
  summonPaid: '付費召喚', coreToOwnSpirit: '放核心', deployFree: '免費配置',
  coreFromTrash: '付掉區核心移動', coreFromReserve: '儲備核心移動',
  bpSet: 'BP 設定', forcedAttack: '強制攻擊', effectLoss: '失去效果',
  symbolSet: '符號設定', combatLock: '攻防封鎖', lifeBlockTarget: '生命封鎖指定',
  costUpNamed: '費用修正指定', designateTarget: '指定對象',
  exileTrash: '除外棄牌區卡片', braveDestroy: '破壞合體卡', heal: '回復生命',
  lifeDamage: '生命傷害', coreGain: '獲得核心', coreMove: '移動核心',
  stand: '回復', rest: '疲勞', clash: '強制攔截', chooseEffect: '選擇效果',
};
export function describeLogEntry(entry, { nameOf = (id) => id, uidName = () => null, myIndex = null } = {}) {
  if (!entry || typeof entry.type !== 'string') return '';
  const who = (idx) => {
    if (idx !== 0 && idx !== 1) return '';
    if (myIndex === 0 || myIndex === 1) return idx === myIndex ? '你' : '對手';
    return `玩家${idx + 1}`;
  };
  // 批次51：nameOf/uidName 拋錯或回怪型別都不弄崩重播 Log。
  const card = (id) => {
    if (!id || typeof id !== 'string') return '';
    try { const n = nameOf(id); return typeof n === 'string' && n ? n : id; }
    catch { return id; }
  };
  const byUid = (uid) => {
    try { const n = uidName(uid); if (typeof n === 'string' && n) return n; } catch { /* fallthrough */ }
    return card(uid) || '卡片';
  };
  const p = who(entry.player);
  const pre = p ? `${p} ` : '';
  switch (entry.type) {
    case 'game-start': return '🏁 對局開始';
    case 'contract-to-hand': return `${pre}契約卡加入手牌：${card(entry.cardId)}`;
    case 'step': return `— 第 ${entry.turn ?? '?'} 回合・${STEP_LABELS[entry.step] || entry.step || ''}（${who(entry.activePlayer)}）`;
    case 'play': return `${pre}召喚／配置 ${card(entry.cardId)}`;
    case 'play-ultimate': return `${pre}究極召喚 ${card(entry.cardId)}`;
    case 'play-magic': return `${pre}使用魔法 ${card(entry.cardId)}`;
    case 'set-burst': return `${pre}設置爆發卡`;
    case 'activate-burst': return `${pre}發動爆發 ${card(entry.cardId)}`;
    case 'burst-summon': return `${pre}爆發召喚 ${card(entry.cardId)}`;
    case 'declare-attack': return `${pre}⚔️ ${byUid(entry.uid)} 攻擊宣告`;
    case 'declare-block': return entry.uid
      ? `${pre}🛡️ ${byUid(entry.uid)} 攔截`
      : `${pre}不攔截`;
    case 'combat-result': {
      const parts = ['戰鬥結果'];
      if (entry.blocked) parts.push('已攔截');
      if (Array.isArray(entry.destroyed) && entry.destroyed.length) parts.push(`破壞 ${entry.destroyed.map(byUid).join('、')}`);
      if (entry.lifeLost) parts.push(`生命 -${entry.lifeLost}`);
      return parts.join('：');
    }
    case 'battle-ended-by-effect': return '戰鬥因效果結束';
    case 'destroy': return `${pre}${card(entry.cardId) || byUid(entry.uid)} 被破壞`;
    case 'vanish': return `${pre}${card(entry.cardId) || byUid(entry.uid)} 消滅`;
    case 'effect': {
      const target = entry.target ? ` → ${card(entry.target) || byUid(entry.target)}` : '';
      const extra = [
        entry.count ? `×${entry.count}` : '',
        entry.amount ? `BP${entry.amount > 0 ? '+' : ''}${entry.amount}` : '',
      ].filter(Boolean).join(' ');
      return `✨ ${pre}${card(entry.cardId)} 效果（${EFFECT_ACTION_LABELS_ZH[entry.action] || '效果'}）${target}${extra ? ' ' + extra : ''}`;
    }
    case 'effect-skipped': return `${pre}略過 ${card(entry.cardId)} 的效果`;
    case 'attach-core': return `${pre}放置核心到 ${byUid(entry.target)}${entry.amount ? ` ×${entry.amount}` : ''}`;
    case 'detach-core': return `${pre}從 ${byUid(entry.source)} 移除核心${entry.amount ? ` ×${entry.amount}` : ''}`;
    case 'move-core': return `${pre}移動核心 ${byUid(entry.source)} → ${byUid(entry.target)}`;
    case 'cost-alleviated': return `${pre}${card(entry.cardId)} 費用折抵 ${entry.amount ?? ''}`;
    case 'sacrifice': return `${pre}犧牲 ${card(entry.cardId) || byUid(entry.uid)}`;
    case 'tensho': return `${pre}轉生：${card(entry.cardId)} → ${card(entry.target)}`;
    case 'kourin': return `${pre}煌臨 ${card(entry.cardId)} → ${byUid(entry.targetUid)}`;
    case 'soul-kourin': return `${pre}魂狀態煌臨 ${card(entry.cardId)}`;
    case 'soul-summon': return `${pre}魂狀態再召喚 ${card(entry.cardId)}`;
    case 'set-mirage': return `${pre}設置幻影 ${card(entry.cardId)}`;
    case 'manifest': return `${pre}顯現召喚 ${card(entry.cardId)}`;
    case 'awaken': return `${pre}轉醒：${card(entry.fromId)} → ${card(entry.toId)}`;
    case 'brave-combine': return `${pre}Brave 合體 ${card(entry.cardId)} → ${byUid(entry.hostUid)}`;
    case 'brave-separate':
    case 'brave-separate-effect': return `${pre}Brave 分離 ${card(entry.cardId)}`;
    case 'brave-stays': return `${pre}Brave ${card(entry.cardId)} 留在場上`;
    case 'brave-trash':
    case 'brave-separate-trash': return `${pre}Brave ${card(entry.cardId)} 送入棄牌區`;
    case 'brave-bounce': return `${pre}Brave ${card(entry.cardId)} 回手牌`;
    case 'flash-pass': return `${pre}放棄 Flash 優先權`;
    case 'flash-used': return `${pre}⚡ 使用 Flash`;
    case 'u-trigger': return `${pre}U觸發：${entry.hit ? '命中' : '未命中'}（${card(entry.milledCardId)}）`;
    case 'u-trigger-hit-effect': return `${pre}U觸發命中效果`;
    case 'survive': return `${pre}${card(entry.cardId) || byUid(entry.uid)} 免於破壞`;
    case 'return-to-hand-instead': return `${pre}${card(entry.cardId) || byUid(entry.uid)} 改回手牌`;
    case 'contract-soul-state': return `${pre}${card(entry.cardId)} 進入魂狀態`;
    case 'encore-return': return `${pre}${card(entry.cardId)} Encore 回場`;
    case 'magic-return': return `${pre}魔法 ${card(entry.cardId)} 回手牌`;
    case 'surrender': return `${pre}🏳️ 投降`;
    case 'game-end': return `🏆 對局結束：${who(entry.winner)} 獲勝${entry.reason === 'surrender' ? '（對手投降）' : entry.reason ? `（${entry.reason}）` : ''}`;
    default: return `${pre}${entry.type}${entry.cardId ? ' ' + card(entry.cardId) : ''}`;
  }
}

// ---- 重播分享代碼（批次8）----
// 格式：BSREPLAY1.<base64url(payload)>，payload = [版本1, 旗標, 內容…, CRC32(4B BE)]
// 內容是重播 JSON 的 UTF-8 bytes；旗標 bit0=1 表示內容經 deflate 壓縮
// （CompressionStream，舊瀏覽器不支援時退回未壓縮、旗標 0，仍可匯入）。
// CRC32 校驗擋下複製截斷/手改字元，錯誤分類比照牌組代碼的白話提示。
// 代碼可能很長（整場盤面快照），屬正常；匯入後同時補一筆戰績紀錄，
// 讓它出現在戰績頁最近對局、可隨時再開重播。
export const REPLAY_CODE_PREFIX = 'BSREPLAY1.';
const REPLAY_CODE_MAX_JSON_CHARS = 2_000_000;
const REPLAY_CODE_MAX_FRAMES = 2000;

export const REPLAY_CODE_ERROR_MESSAGES = {
  empty: '你還沒有貼上重播代碼。請先複製別人分享的整串代碼（以 BSREPLAY1. 開頭），再貼上來匯入。',
  'bad-prefix': '這串文字不是重播代碼（重播代碼應以 BSREPLAY1. 開頭）。請確認你複製的是「複製分享代碼」產生的整串文字，不是牌組代碼（BSDECK1.）或戰績文字，也不要漏掉開頭。',
  checksum: '重播代碼校驗失敗，內容已損壞。常見原因是複製時少了尾巴、或中間被聊天軟體截斷/改字；請重新完整複製整串代碼再貼上（不要手動修改裡面的字元）。',
  corrupt: '重播代碼損壞，無法解析。常見原因是複製不完整或貼上了別的文字；請請分享者重新複製一次代碼，再完整貼上。',
  incomplete: '重播代碼內容不完整（缺少對局畫面資料）。這串代碼可能不是從本遊戲匯出的；請請分享者重新匯出一次。',
  'too-large': '這串重播代碼異常地大，已拒絕匯入以保護瀏覽器。它可能不是真正的重播代碼，或對局異常地長；請確認來源後再試。',
  unsupported: '這串重播代碼是較新版本產生的，目前版本無法解析。請先更新遊戲到最新版，再重新匯入。',
};

function replayCodeError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

export function classifyReplayCodeError(err) {
  const code = err && typeof err.code === 'string' ? err.code : null;
  if (code && REPLAY_CODE_ERROR_MESSAGES[code]) {
    return { code, message: REPLAY_CODE_ERROR_MESSAGES[code] };
  }
  const raw = err?.message ? String(err.message) : '';
  return {
    code: 'unknown',
    message: `匯入失敗${raw ? `（${raw}）` : ''}。請確認貼上的是完整的 BSREPLAY1. 重播代碼，再試一次。`,
  };
}

export function friendlyReplayImportError(err) {
  return classifyReplayCodeError(err).message;
}

// CRC32（IEEE）查表實作，純函式可測（"123456789" -> 0xCBF43926）。
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (const b of bytes) crc = CRC32_TABLE[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function bytesToBase64Url(bytes) {
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(text) {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(b64);
  return Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
}

async function deflateBytes(bytes) {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const stream = new Blob([bytes]).stream()
      .pipeThrough(new CompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}

async function inflateBytes(bytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw replayCodeError('unsupported', '此瀏覽器不支援解壓縮重播代碼');
  }
  const stream = new Blob([bytes]).stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// 重播物件 -> 分享代碼。replay 需是 finalize/saveReplay 的形狀。
export async function encodeReplayCode(replay) {
  if (!isValidReplay(replay)) {
    throw replayCodeError('incomplete', '這場重播資料不完整，無法產生分享代碼');
  }
  const jsonBytes = new TextEncoder().encode(JSON.stringify(replay));
  const compressed = await deflateBytes(jsonBytes);
  const useCompressed = !!compressed && compressed.length < jsonBytes.length;
  const body = useCompressed ? compressed : jsonBytes;
  const payload = new Uint8Array(2 + body.length + 4);
  payload[0] = 1; // 代碼版本
  payload[1] = useCompressed ? 1 : 0;
  payload.set(body, 2);
  const crc = crc32(payload.subarray(0, 2 + body.length));
  payload[2 + body.length] = (crc >>> 24) & 0xff;
  payload[3 + body.length] = (crc >>> 16) & 0xff;
  payload[4 + body.length] = (crc >>> 8) & 0xff;
  payload[5 + body.length] = crc & 0xff;
  return REPLAY_CODE_PREFIX + bytesToBase64Url(payload);
}

// 分享代碼 -> 重播物件（驗校驗碼/大小/形狀，錯誤帶 .code 分類）。
export async function decodeReplayCode(code) {
  if (typeof code !== 'string' || !code.trim()) {
    throw replayCodeError('empty', '重播代碼是空的');
  }
  const compact = code.replace(/\s+/g, '');
  if (!compact.startsWith(REPLAY_CODE_PREFIX)) {
    throw replayCodeError('bad-prefix', '不是有效的重播代碼（應以 BSREPLAY1. 開頭）');
  }
  const bodyText = compact.slice(REPLAY_CODE_PREFIX.length);
  if (!bodyText) throw replayCodeError('corrupt', '重播代碼損壞，無法解析');
  // base64url 長度上限先擋（約對應 2MB JSON 壓縮前大小的寬鬆上限）
  if (bodyText.length > 3_000_000) {
    throw replayCodeError('too-large', '重播代碼過大');
  }
  let payload;
  try {
    payload = base64UrlToBytes(bodyText);
  } catch {
    throw replayCodeError('corrupt', '重播代碼損壞，無法解析');
  }
  if (payload.length < 7) throw replayCodeError('corrupt', '重播代碼損壞，無法解析');
  if (payload[0] !== 1) throw replayCodeError('unsupported', '重播代碼版本不支援');
  const crcExpected = ((payload[payload.length - 4] << 24)
    | (payload[payload.length - 3] << 16)
    | (payload[payload.length - 2] << 8)
    | payload[payload.length - 1]) >>> 0;
  if (crc32(payload.subarray(0, payload.length - 4)) !== crcExpected) {
    throw replayCodeError('checksum', '重播代碼校驗失敗');
  }
  const flags = payload[1];
  let jsonBytes;
  try {
    jsonBytes = flags & 1
      ? await inflateBytes(payload.subarray(2, payload.length - 4))
      : payload.subarray(2, payload.length - 4);
  } catch (err) {
    if (err?.code === 'unsupported') throw err;
    throw replayCodeError('corrupt', '重播代碼損壞，無法解析');
  }
  if (jsonBytes.length > REPLAY_CODE_MAX_JSON_CHARS) {
    throw replayCodeError('too-large', '重播資料過大');
  }
  let replay;
  try {
    replay = JSON.parse(new TextDecoder().decode(jsonBytes));
  } catch {
    throw replayCodeError('corrupt', '重播代碼損壞，無法解析');
  }
  if (!isValidReplay(replay) || replay.frames.length > REPLAY_CODE_MAX_FRAMES
    || !replay.frames.every((f) => Array.isArray(f) && f.length >= 7)) {
    throw replayCodeError('incomplete', '重播代碼內容不完整');
  }
  return replay;
}
