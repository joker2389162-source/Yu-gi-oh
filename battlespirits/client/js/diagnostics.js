// 批次26：UI 點擊攔截總檢＋錯誤回報診斷＋斷線/異常自救提示。
//
// 背景：批次25 修了「結束回合不能按」——bf-topstack 是
// pointer-events:none 容器，裡面的互動按鈕沒恢復 auto，看得到按不到。
// 本模組把這類問題變成可自動稽核：
// 1. auditPointerEvents(css)：掃所有 pointer-events:none 的選擇器，
//    每個都必須「有子互動元素恢復 auto 的規則」或「在裝飾層白名單
//    明確登記（無互動子元素）」，否則回報違規。新增 none 容器忘了
//    處理子按鈕，測試就會紅。
// 2. auditTouchTargets(css, selectors)：戰場關鍵按鈕的 min-height
//    （含媒體查詢覆寫）不得低於 44px（Apple HIG 觸控熱區）。
// 3. buildDiagnosticReport(...)：一鍵複製的診斷文字（版本/模式/步驟/
//    連線/裝置），不含同步碼、房間密碼、好友碼等憑證。
// 4. recoveryHint(...)：斷線/離線/狀態異常時的自救步驟文案（純函式）。

// 裝飾/唯讀層白名單：這些 pointer-events:none 選擇器底下沒有互動
// 元素（純裝飾、動畫殘影、唯讀提示），不需要恢復 auto。
// 新增 none 容器時：有子按鈕就寫 auto 規則；確定無互動才登記這裡。
export const POINTER_NONE_DECORATIVE = [
  '.bf-emblem', // 中央紋章裝飾字
  '.fx-ghost', // 破壞殘影動畫
  '.add-card-toast', // 唯讀 toast（無按鈕）
  '.danmaku-layer', // 觀戰彈幕漂浮層（唯讀）
  '.battlefield .recovery-hint', // 戰場自救提示（唯讀文字，不擋操作）
  '.conn-banner', // 連線狀態橫幅（唯讀文字）
  '.sr-only', // 螢幕閱讀器專用（1px 唯讀）
  '.bf-opp-summary', // 對手資訊彙總條（唯讀，批次44）
  '.battlefield .field-empty', // 空場提示文字（唯讀，批次44）
  '.bf-core-feedback', // 核心操作回饋條（唯讀，批次51）
  '.battlefield .fc-badges', // BP/核心徽章（唯讀，不擋核心晶片，批次52）
  '.pwa-offline-guide', // 離線引導列（唯讀文字，批次61）
  '.battlefield .effect-log', // 效果 toast 小膠囊（唯讀文字，批次74 P0 不擋點擊）
  '.card-reveal-fx', // 魔法/爆發放大視覺（批次88，唯讀不擋操作）
  '.turn-banner-fx', // 回合切換橫幅（批次88，唯讀不擋操作）
  '.core-flight-pip', // 核心飛行回饋（唯讀動畫，批次84）
  '.bf-life-float', // 生命受傷浮字（唯讀動畫，批次84）
  '.combat-link-overlay', // 攻擊/攔截連線層（唯讀箭頭，批次85）
  '.bf-hand-scroll-hint', // 手牌捲動提示（唯讀文字，批次85）
  '.card-flight-card', // 抽棄牌飛行小卡背（唯讀動畫，批次86）
  '.target-link-overlay', // 目標選擇連線層（唯讀箭頭，批次86）
  '.bf-field-scroll-hint', // 場地捲動提示（唯讀文字，批次86）
  '.fx-shard', // 破壞碎片（唯讀動畫，批次87）
  '.fx-destroy-label', // 破壞標籤（唯讀文字，批次87）
  '.fc-enter-ring', // 登場光圈（唯讀動畫，批次87）
  '.fc-enter-label', // 登場標籤（唯讀文字，批次87）
  '.bf-avatar', // 上下中央頭像框（唯讀名字/生命，批次97；批次98複查補登記）
  '.opp-effect-corner', // 對方發動段落角落貼（唯讀，批次93）
  '.battlefield .bf-step-rail', // 步驟列常駐高亮（唯讀，批次93）
  '.bf-opp-count-chip', // 對手隻數標示（唯讀文字，批次87）
  '.bf-opp-handbacks', // 對手手牌卡背列（唯讀裝飾，批次91）
  '.battlefield--portrait .bf-trash .trash-view-btn', // 棄牌看內容裝飾 span（批次91）
  '.battlefield .field-card .fc-core-pips', // 卡圖上晶核逐顆（唯讀，批次91）
  '.hc-playable-badge', // 手牌可打徽章（唯讀文字，批次103）
  '.fc-rest108', // 疲勞復甦晶片（唯讀文字，批次108）
  '.fc-cost109', // 費用黑圈徽章（唯讀文字，批次109）
  '.flash-auto-chip115', // Flash 自動略過說明小晶片（唯讀文字，批次115）
  '.pixi-field-canvas', // PixiJS 唯讀場地 canvas（本身無子元素，點擊穿透回 DOM，批次119）
  '.battlefield .bf-automsg', // 自動步驟訊息膠囊（唯讀文字，批次121）
  '.battlefield .bf-core-feedback', // 核心操作回饋膠囊（唯讀文字，批次121）
  '.battlefield .bf-prompt', // 提示膠囊（唯讀文字，批次122）
  '.battlefield .bf-summary', // 回合摘要膠囊（唯讀文字，批次122）
  '.battlefield .opp-thinking', // 對手思考中膠囊（唯讀文字，批次122）
  '.battlefield .fc-name', // 卡名列（唯讀文字，批次127改絕對定位疊回卡圖內）
  '.battlefield.pixi-on .field-card--exhausted:is(.field-card--selectable, .field-card--chosen,.field-card--can-attack,.field-card--can-block, .field-card--target-candidate,:focus-visible)::after', // 疲勞選取框裝飾邊框（唯讀，批次127）
  '.battlefield.pixi-on .field-card--exhausted:is( .field-card--combat-attacker,.field-card--combat-blocker)::before', // 攻擊者/攔截者橫置足跡框（唯讀，批次128）
  '.battlefield.pixi-on .field-card--exhausted.field-card--can-block-soon:not( .field-card--selectable):not(.field-card--chosen):not( .field-card--target-candidate)::after', // 可攔截預告虛線足跡框（唯讀，批次128）
  '.bf-action-toast128', // 對局內錯誤 toast（唯讀文字，取代 alert，批次128）
  '.bf-menu-icon', // 選單鈕 CSS 三條線圖示（唯讀裝飾，按鈕本身可點，批次128）
];

// 批次127：逗號切選擇器清單時要跳過括號內（:is(a,b,c) 的逗號
// 不是選擇器分隔，否則像 :is(.a,.b)::after 這種規則會被切成
// 好幾個不存在的假選擇器，pointer-events 稽核誤判違規。
function splitSelectorList(prelude) {
  const out = [];
  let depth = 0, start = 0;
  for (let k = 0; k < prelude.length; k++) {
    const ch = prelude[k];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ',' && depth === 0) { out.push(prelude.slice(start, k)); start = k + 1; }
  }
  out.push(prelude.slice(start));
  return out;
}

// 解析 CSS（去註解、攤平 @media 內容）成 [{selectors:[...], body}]。
// 不處理 @keyframes 內部（百分比選擇器不會有 pointer-events 需求，
// 但為避免誤判，keyframes 區塊整段跳過）。
export function parseCssRules(css) {
  const text = String(css || '').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const open = text.indexOf('{', i);
    if (open === -1) break;
    const prelude = text.slice(i, open).trim();
    // 找對應的 }（巢狀計數）
    let depth = 1;
    let j = open + 1;
    while (j < n && depth > 0) {
      if (text[j] === '{') depth++;
      else if (text[j] === '}') depth--;
      j++;
    }
    const body = text.slice(open + 1, j - 1);
    if (/^@media\b/.test(prelude) || /^@supports\b/.test(prelude)) {
      rules.push(...parseCssRules(body));
    } else if (/^@/.test(prelude)) {
      // @keyframes 等跳過
    } else if (prelude) {
      const selectors = splitSelectorList(prelude).map((s) => s.trim().replace(/\s+/g, ' ')).filter(Boolean);
      rules.push({ selectors, body });
    }
    i = j;
  }
  return rules;
}

function pointerEventsOf(body) {
  const m = /pointer-events\s*:\s*(none|auto)\b/.exec(body);
  return m ? m[1] : null;
}

/**
 * pointer-events 稽核：回傳違規陣列 [{selector, reason}]。
 * 規則：每個宣告 pointer-events:none 的選擇器 S，必須滿足其一：
 * - S 在 POINTER_NONE_DECORATIVE 白名單（無互動子元素），或
 * - 存在 pointer-events:auto 規則，其選擇器以「S 」開頭（子孫）或
 *   「S >」開頭（子代），代表子互動元素已恢復可點。
 * 注意：這是靜態稽核，抓的是「容器 none、子元素沒人管」的型態；
 * 子元素本身被其他 overlay 蓋住不在此範圍（靠 z-index 慣例與實機）。
 */
export function auditPointerEvents(css, { decorative = POINTER_NONE_DECORATIVE } = {}) {
  const rules = parseCssRules(css);
  const noneSelectors = [];
  const autoSelectors = [];
  for (const rule of rules) {
    const pe = pointerEventsOf(rule.body);
    if (pe === 'none') noneSelectors.push(...rule.selectors);
    else if (pe === 'auto') autoSelectors.push(...rule.selectors);
  }
  const violations = [];
  for (const sel of new Set(noneSelectors)) {
    if (decorative.includes(sel)) continue;
    const restored = autoSelectors.some((a) => a.startsWith(`${sel} `) || a.startsWith(`${sel}>`));
    if (!restored) {
      violations.push({
        selector: sel,
        reason: 'pointer-events:none 容器沒有子互動元素恢復 auto 的規則，也未登記裝飾層白名單',
      });
    }
  }
  return violations;
}

// 戰場關鍵觸控目標：結束回合/選單/對話框/手牌操作等手機上必點的按鈕。
export const BATTLE_TOUCH_TARGETS = [
  '.bf-next',
  '.bf-menu-btn',
  '.bf-log-btn',
  '.bf-menu button',
  '.hand-sheet-actions button',
  '.battlefield .game-over button',
  '.battlefield .combine-btn',
  '.battlefield .separate-btn',
  '.block-choice-btn',
  '.burst-activate-btn',
  '.attack-btn',
  '.attack-controls button',
  '.selection-box button',
  '.tutorial-hint-bar button',
  '.match-slow-banner button',
  '.chat-toggle-btn',
  '.chat-emotes button',
  '.chat-send button',
  '.guided-btn',
  '.soul-mirage-zone button',
  '.chat-mute',
];

/**
 * 觸控熱區稽核：對每個目標選擇器，收集所有「選擇器清單包含它」的
 * 規則宣告的 min-height/height（px），以檔案順序最後一個為準
 * （同特異性後宣告勝出；媒體查詢裡縮小若排在後面也會被抓到）。
 * 小於 minPx 或完全沒宣告尺寸都算違規。回 [{selector, minHeightPx}]。
 * height 與 min-height 都看：固定高度按鈕（如 44x44 選單鈕）以 height 計。
 */
export function auditTouchTargets(css, { targets = BATTLE_TOUCH_TARGETS, minPx = 44 } = {}) {
  const rules = parseCssRules(css);
  const violations = [];
  for (const target of targets) {
    let effective = null;
    for (const rule of rules) {
      if (!rule.selectors.includes(target)) continue;
      for (const m of rule.body.matchAll(/(?:min-height|height)\s*:\s*(\d+(?:\.\d+)?)px/g)) {
        effective = Number(m[1]);
      }
    }
    if (effective === null || effective < minPx) {
      violations.push({ selector: target, minHeightPx: effective });
    }
  }
  return violations;
}

const clean = (v, max = 80) => {
  const s = String(v ?? '').replace(/[\r\n]+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max)}…` : s;
};

/**
 * 一鍵複製的診斷報告（純函式）：玩家按「複製診斷資訊」後貼給開發者，
 * 不用再描述「哪個模式、卡在哪一步」。
 * 安全：只放版本/模式/步驟/回合/待處理狀態/連線/裝置尺寸與 UA 摘要；
 * 絕不放同步碼、房間密碼、好友碼、暱稱以外的個資（暱稱也不放）。
 */
export function buildDiagnosticReport({
  version = '',
  mode = '',
  step = '',
  turnNumber = null,
  isMyTurn = null,
  spectator = false,
  pending = '',
  canAdvance = null,
  hint = '',
  connStatus = '',
  online = null,
  viewport = null,
  standalone = false,
  userAgent = '',
  lastError = '',
  now = null,
} = {}) {
  const lines = ['【Battle Spirits 問題回報】'];
  lines.push(`版本：${clean(version) || '未知'}`);
  lines.push(`模式：${clean(mode) || '未知'}${spectator ? '（觀戰）' : ''}`);
  if (step || turnNumber != null) {
    lines.push(`進度：第 ${turnNumber ?? '?'} 回合・步驟 ${clean(step) || '?'}・${isMyTurn === null ? '回合歸屬未知' : isMyTurn ? '我的回合' : '對手回合'}`);
  }
  if (pending) lines.push(`待處理：${clean(pending)}`);
  if (canAdvance !== null) lines.push(`結束回合鈕：${canAdvance ? '可用' : '停用（規則或等待中）'}`);
  if (hint) lines.push(`自救判定：${clean(hint, 160)}`);
  lines.push(`連線：${online === null ? '未知' : online ? '線上' : '離線'}${connStatus ? `・狀態 ${clean(connStatus)}` : ''}`);
  if (viewport?.width && viewport?.height) {
    lines.push(`畫面：${Math.round(viewport.width)}×${Math.round(viewport.height)}${standalone ? '・已安裝版（主畫面開啟）' : '・瀏覽器開啟'}`);
  }
  if (userAgent) lines.push(`裝置：${clean(userAgent, 140)}`);
  if (lastError) lines.push(`最近錯誤（最新5筆）：${clean(lastError, 600)}`);
  if (now) lines.push(`時間：${clean(now)}`);
  lines.push('（請在這行下面補充：你按了什麼、畫面發生什麼事，最好附截圖）');
  return lines.join('\n');
}

/** 待處理狀態的人話摘要（診斷報告用）。 */
export function pendingSummary(state) {
  if (!state) return '';
  const parts = [];
  if (state.winner !== null && state.winner !== undefined) parts.push('對局已結束');
  if (state.pendingAttack) parts.push(`攻擊結算中（Flash 階段 ${state.pendingAttack.flashPhase || '?'}）`);
  if (state.pendingEffectChoice) parts.push('等待選效果目標');
  if (state.pendingBurstHint) parts.push('等待爆發決定');
  return parts.join('、');
}

/**
 * 「卡住了」自救判定（純函式）：依盤面狀態告訴玩家現在該做什麼，
 * 區分「被規則擋住（正常）」與「真的按不動（請回報）」。
 * 本機對局只在記憶體，文案絕不建議重新整理（會遺失對局）；
 * 線上對局才可建議回選單重連。
 */
export function stuckHint({
  mode = '', winner = null, isMyTurn = false, canAdvance = false,
  pendingAttack = null, pendingEffectMine = false, pendingBurstMine = false,
  isFlashPriority = false, isBlockDecision = false, connStatus = null,
  spectator = false,
} = {}) {
  if (spectator) return '👀 觀戰模式是唯讀的，不能操作盤面；要離開按 ☰ 選單。';
  if (winner !== null && winner !== undefined) return '🏆 對局已結束：按「再來一場」或「回到對戰選單」。';
  if (connStatus === 'failed') return '❌ 連線已中斷：回對戰選單按「回到上一場連線對局」重連（約 10 分鐘內有效）。';
  if (connStatus === 'reconnecting') return '🔌 自動重連中：先不要按任何按鈕、不要關頁面，等橫幅變綠。';
  if (pendingEffectMine) return '🎯 正在等你選效果目標：點發光的卡，或按「不選/跳過」。選完才能結束回合。';
  if (pendingBurstMine) return '💥 正在等你決定爆發：按「發動爆發」或「不發動」。';
  if (isBlockDecision) return '🛡️ 正在等你攔截決定：點場上發光的精靈攔截，或按「不攔截」。';
  if (isFlashPriority) return '⚡ Flash 時機輪到你：點手牌用 Flash 魔法，或按「不用 Flash，繼續」。';
  if (pendingAttack) return '⚔️ 攻擊結算中：等對手做完 Flash/攔截決定，結束回合鈕暫時不能按是正常的。';
  if (!isMyTurn) return mode === 'online'
    ? '⏳ 現在是對手回合：結束回合鈕不能按是正常的，等對手行動完換你。'
    : '⏳ 現在是對手（電腦）回合：等它行動完，結束回合鈕會亮起來。';
  if (canAdvance) return '✅ 現在可以操作：右側橘色按鈕就是推進/結束回合。若按了沒反應，請按下方「複製診斷資訊」回報（附截圖更好）。';
  return '🤔 目前狀態不明：請按下方「複製診斷資訊」回報，附上截圖與你剛按了什麼。';
}

/**
 * 斷線/異常自救提示（純函式）：依狀態回 {kind, text} 或 null。
 * kind: 'bad'|'warn'|'info'。文案給「下一步按什麼」，不只報錯誤。
 */
export function recoveryHint({
  online = true,
  connStatus = null,
  inBattle = false,
  mode = '',
  hasOnlineSession = false,
} = {}) {
  if (online === false) {
    return {
      kind: 'bad',
      text: inBattle && mode === 'online'
        ? '📴 裝置目前離線：連線對局會在伺服器保留約 10 分鐘。先確認 Wi-Fi/行動網路，恢復後不用重開頁面，遊戲會自動重連；若超過時間，回對戰選單按「回到上一場連線對局」。'
        : '📴 裝置目前離線：單機對戰與已下載的卡圖可以繼續玩；連線對戰、同步與排行榜要等網路恢復。',
    };
  }
  switch (connStatus) {
    case 'failed':
      return {
        kind: 'bad',
        text: hasOnlineSession
          ? '❌ 自動重連失敗。自救：①確認網路正常 ②回對戰選單按「回到上一場連線對局」再試（伺服器保留約 10 分鐘）③還是不行就重新整理頁面再按一次；仍失敗請用選單「複製診斷資訊」回報。'
          : '❌ 連線失敗。自救：確認網路後重新整理頁面再進對戰；伺服器免費方案閒置會休眠，第一次連線可能要等 30–60 秒喚醒。',
      };
    case 'reconnecting':
      return {
        kind: 'warn',
        text: '🔌 正在自動重連：請不要關閉或重新整理頁面，對局在伺服器保留中。若超過 1 分鐘還沒回來，檢查網路後回對戰選單按「回到上一場連線對局」。',
      };
    case 'opponent-disconnected':
      return {
        kind: 'warn',
        text: '⏳ 對手斷線等待中：你不用做任何事，對手約 10 分鐘內可重連回來，逾時判對手棄權。等待期間不要關閉頁面。',
      };
    default:
      return null;
  }
}
