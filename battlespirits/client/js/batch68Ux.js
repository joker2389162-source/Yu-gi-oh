// 批次68：段位下一步引導／牌組健檢優先順序引導／收藏里程碑引導／
// 外傳下一關標籤。純函式，無 DOM；UI 由 statsUI/deckUI/cardsUI/playUI 接線。

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
};
const text = (v, max = 24) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/**
 * 外傳下一關標籤（批次67 限制：外傳進行中只顯示通關數、沒顯示下一關名稱）。
 * stage 為 storySideProgress().nextStage，index 為其在外傳中的序號（0 起）；
 * 無下一關（全通或未解鎖）回空字串，呼叫端據此決定文案。
 */
export function storySideNextLabel(stage, index) {
  if (!stage || typeof stage !== 'object') return '';
  const title = text(stage.title, 24);
  const i = num(index);
  return title ? `外傳第 ${i + 1} 關「${title}」` : `外傳第 ${i + 1} 關`;
}

/**
 * 段位引導：把「還差幾分」換算成玩家聽得懂的「再贏幾場」，
 * 並在只高出本段門檻一點點時提醒輸一場會掉段。
 * 賽季結算看本月最高段位（seasonGuide 已說明），這裡只講當下衝段。
 */
export function rankGuide(_opts = {}) {
  const {
    wins = 0, losses = 0, tierLabel = '', nextLabel = '',
    pointsToNext = 0, pointsAboveFloor = 0, winPoints = 25, lossPoints = 15,
    canDrop = false,
  } = _opts || {};
  const w = num(wins); const l = num(losses);
  const tier = text(tierLabel, 12); const next = text(nextLabel, 12);
  const toNext = num(pointsToNext); const above = num(pointsAboveFloor);
  const winPts = num(winPoints) || 25; const lossPts = num(lossPoints) || 15;
  if (!w && !l) {
    return `🏅 還沒打過排位：隨機配對勝 +${winPts} 分、敗 -${lossPts} 分，先打一場就有段位進度，單機與房號房不計分。`;
  }
  if (!next) {
    return `🏅 已達最高段位${tier ? `「${tier}」` : ''}：之後勝敗只影響分數與本月最高紀錄，月底結算看最高段位。`;
  }
  const winsNeeded = Math.max(1, Math.ceil(toNext / winPts));
  const dropWarn = canDrop && above < lossPts
    ? `注意目前只高出本段門檻 ${above} 分，輸一場就會掉段；`
    : '';
  if (winsNeeded === 1) {
    return `🏅 ${dropWarn}再贏 1 場排位就升上「${next}」（還差 ${toNext} 分），輸了扣 ${lossPts} 分。`;
  }
  return `🏅 ${dropWarn}離「${next}」還差 ${toNext} 分，約再贏 ${winsNeeded} 場排位（勝 +${winPts}／敗 -${lossPts}，連勝最快）。`;
}

/**
 * 牌組健檢引導：分析面板有一排提示時，告訴玩家先修哪一級；
 * 完整卡池未載入（unknown>0）時先講明健檢未計入那些卡，避免誤判。
 */
export function deckHealthGuide(_opts = {}) {
  const {
    total = 0, unknown = 0, badCount = 0, warnCount = 0, infoCount = 0,
  } = _opts || {};
  const t = num(total); const unk = num(unknown);
  const bad = num(badCount); const warn = num(warnCount); const info = num(infoCount);
  if (!t && !unk) return '🩺 牌組還是空的：加入卡片後這裡會即時健檢費用曲線、折抵來源與顏色分布。';
  if (unk) {
    return `🩺 有 ${unk} 張卡尚未載入、健檢未計入：等完整卡池載完再看結論，現在的提示只算已載入的 ${t} 張。`;
  }
  if (bad) return `🩺 健檢先修紅色問題（${bad} 項）：多半是折抵來源不足，修好再看黃色建議，牌組才打得順。`;
  if (warn) return `🩺 健檢有 ${warn} 項黃色建議：先調整費用曲線與低費比例，再用模擬或實戰驗證手感。`;
  if (info) return `🩺 健檢沒有明顯問題，只有 ${info} 項小提醒：可下載健檢分享圖請朋友幫看，或直接實戰測試。`;
  return '🩺 健檢通過：曲線與折抵來源均衡，可下載健檢分享圖，或直接帶這副牌組實戰測試。';
}

/**
 * 下一個收藏里程碑：總收集張數與完成系列數各找第一個未達目標。
 * targets 由呼叫端傳入 collection.js 的常數，避免兩處數字漂移；
 * 未傳時用與 collection.js 相同的預設值。
 */
export function nextCollectionMilestones(_opts = {}) {
  const {
    ownedTotal = 0, completeSets = 0,
    ownedTargets = [50, 100, 250, 500, 1000, 2500, 5000],
    setTargets = [1, 3, 5, 10, 25],
  } = _opts || {};
  const owned = num(ownedTotal); const sets = num(completeSets);
  const pick = (targets, value) => {
    const list = (Array.isArray(targets) ? targets : [])
      .map(num).filter((x) => x > value).sort((a, b) => a - b);
    return list.length ? { target: list[0], remaining: list[0] - value } : null;
  };
  return { nextOwned: pick(ownedTargets, owned), nextSets: pick(setTargets, sets) };
}

/**
 * 收藏里程碑引導：collectionGuide 講最接近完成的系列，
 * 這裡補「離下一個徽章里程碑還差多少」，讓標記已擁有有短期目標。
 */
export function collectionMilestoneGuide(_opts = {}) {
  const { ownedTotal = 0, completeSets = 0 } = _opts || {};
  const owned = num(ownedTotal); const sets = num(completeSets);
  const { nextOwned, nextSets } = nextCollectionMilestones(_opts || {});
  if (!nextOwned && !nextSets) {
    return '🏆 收藏里程碑全達成：總收集與完成系列徽章都拿滿了，可下載收藏冊分享圖留念。';
  }
  const parts = [];
  if (nextOwned) parts.push(`離總收集 ${nextOwned.target} 張還差 ${nextOwned.remaining} 張`);
  if (nextSets) parts.push(`離完成 ${nextSets.target} 個系列還差 ${nextSets.remaining} 個`);
  if (!owned) {
    return `🏆 ${parts.join('、')}：在下方卡片點 ⬜ 標記已擁有的卡，里程碑徽章會自動累積。`;
  }
  return `🏆 已擁有 ${owned} 張、完成 ${sets} 個系列；${parts.join('、')}，先補最接近完成的系列最快。`;
}

/**
 * 猜拳平手回饋（線上實測摩擦：平手只在標題後加括號，像沒反應）：
 * 明講雙方出了什麼、平手、再猜一次。lastResult.choices 以玩家編號為鍵。
 */
const RPS_LABELS = { rock: '✊ 石頭', scissors: '✌️ 剪刀', paper: '✋ 布' };
export function rpsTieText(lastResult, viewer = 0) {
  if (!lastResult || typeof lastResult !== 'object' || !lastResult.tie) return '';
  const choices = lastResult.choices && typeof lastResult.choices === 'object'
    ? lastResult.choices : {};
  const mine = RPS_LABELS[choices[viewer]] || '';
  const theirs = RPS_LABELS[choices[viewer === 0 ? 1 : 0]] || '';
  if (mine && theirs) return `🤝 平手！你出${mine}、對手出${theirs}，再猜一次決定先後攻。`;
  return '🤝 平手！雙方出了一樣的，再猜一次決定先後攻。';
}

/**
 * toast 新鮮度（線上實測摩擦：核心回饋/自動步驟訊息殘留多回合）：
 * 同一文字顯示超過 ttl 就不再顯示；文字換了重新計時（呼叫端保存 shownAt）。
 */
export function toastVisible(_opts = {}) {
  const { text: t = '', shownAt = null, now = Date.now(), ttlMs = 6000 } = _opts || {};
  if (!t || typeof t !== 'string') return false;
  const at = Number(shownAt); const n = Number(now); const ttl = Number(ttlMs);
  if (!Number.isFinite(at) || !Number.isFinite(n)) return true;
  return n - at <= (Number.isFinite(ttl) && ttl > 0 ? ttl : 6000);
}

/**
 * 直式版面幾何稽核（P0 真機截圖：390×844 開局重抽全部擠在一起）。
 * 以 CSS 批次68 直式常數估算各區塊 bounding box，檢查主要區塊互斥：
 * 對手資訊條 / 提示堆疊 / 場地 / 手牌 / 我方資訊條不得互相重疊；
 * 下一步與選單鈕不得壓手牌與我方資訊條（壓場地邊緣為設計）。
 * 回 { boxes, overlaps: [{a,b}] }，overlaps 空才算通過。
 */
export function portraitLayoutAudit(width = 390, height = 844) {
  const w = num(width) || 390; const h = num(height) || 844;
  const handCardW = Math.min(88, Math.max(56, Math.round(w * 0.18)));
  const handH = Math.round(handCardW * 88 / 63);
  const boxes = {
    oppStrip: { x: 8, y: 6, w: w - 16, h: 36 },
    topstack: { x: 8, y: 46, w: w - 16, h: 168 },
    field: { x: 8, y: 218, w: w - 16, h: h - 218 - 150 },
    hand: { x: 8, y: h - 48 - handH, w: w - 16, h: handH },
    myStrip: { x: 8, y: h - 42, w: w - 16, h: 36 },
    nextBtn: { x: w - 164, y: h - 204, w: 104, h: 48 },
    menuBtn: { x: w - 52, y: h - 204, w: 44, h: 44 },
  };
  const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w
    && a.y < b.y + b.h && b.y < a.y + a.h;
  const pairs = [
    ['oppStrip', 'topstack'], ['oppStrip', 'field'], ['topstack', 'field'],
    ['field', 'hand'], ['hand', 'myStrip'], ['topstack', 'hand'],
    ['nextBtn', 'hand'], ['nextBtn', 'myStrip'], ['menuBtn', 'hand'],
    ['menuBtn', 'myStrip'], ['nextBtn', 'menuBtn'],
  ];
  const overlaps = pairs
    .filter(([a, b]) => hit(boxes[a], boxes[b]))
    .map(([a, b]) => ({ a, b }));
  return { boxes, overlaps };
}
