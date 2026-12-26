// 批次70：場上標籤碰撞整理／直式付掉摺疊／直式無對話框場地放大。
// 純函式，無 DOM；UI 由 playUI 接線，log 方別由引擎 game.js 帶 targetPlayer。

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

/**
 * 場上卡底部徽章列計畫（互斥排序、不重疊）：
 * BP 主徽章永遠第一、核心數第二，其後依序疲勞→待機→魂核心→真界放。
 * 疲勞原本是絕對定位 .tag，與已轉醒/已煌臨/合體標籤同釘左上角互相
 * 蓋住；改入徽章列後左上只剩狀態標籤堆疊。魂核心縮短為「🔴魂」
 * （全名留 title/aria），避免徽章列溢出卡寬把 BP 擠掉。
 */
export function fieldBadgePlan(opts = {}) {
  const o = opts && typeof opts === 'object' ? opts : {};
  // 批次110：Lv 青字與 BP 黃字拆成兩顆徽章（官方卡下式）；
  // 未帶 lvText/bpText 時從 main「Lv2 6000」解析相容舊呼叫端。
  let lvText = String(o.lvText ?? ''), bpText = String(o.bpText ?? '');
  if (!lvText && !bpText) {
    const m = /^Lv(\d+)\s+(.+)$/.exec(String(o.main ?? ''));
    if (m) { lvText = `Lv${m[1]}`; bpText = m[2]; } else bpText = String(o.main ?? '');
  }
  const badges = [
    { kind: 'lv', text: lvText, title: '目前 Lv' },
    { kind: 'bp', text: bpText, title: '目前 BP' },
    { kind: 'cores', text: String(o.cores ?? ''), title: '身上的核心' },
  ];
  if (o.exhausted) badges.push({ kind: 'exhausted', text: '疲勞', title: '疲勞（橫置）：本回合不能攻擊/攔截' });
  if (o.standby) badges.push({ kind: 'standby', text: '待機', title: '待機狀態：誘發效果結算完才離場' });
  if (o.soulCore) badges.push({ kind: 'soul', text: '🔴魂', title: '魂核心在這張卡上' });
  if (o.shinKaihou) badges.push({ kind: 'shin', text: '真界放', title: '真界放狀態（Lv2）' });
  return badges.filter((b) => b.text);
}

/**
 * 左上狀態標籤堆疊計畫：已轉醒/已煌臨/合體 Brave 依序給 slot，
 * 呼叫端放進 flex column 容器逐列排，不再同座標互蓋。
 * braveNames: [{name, standby}]。
 */
export function fieldTagPlan(inst = {}, braveNames = []) {
  const c = inst && typeof inst === 'object' ? inst : {};
  const tags = [];
  if (c.awakened) tags.push({ kind: 'awaken', text: '已轉醒', title: '已轉醒' });
  if (Array.isArray(c.kourinStack) && c.kourinStack.length > 1) {
    tags.push({ kind: 'kourin', text: '已煌臨', title: '已煌臨' });
  }
  for (const b of Array.isArray(braveNames) ? braveNames : []) {
    if (!b || typeof b !== 'object' || !b.name) continue;
    tags.push(b.standby
      ? { kind: 'brave-standby', text: `待機Brave：${b.name}`, title: 'Brave 待機狀態：加成已停止，誘發結算完進棄牌區' }
      : { kind: 'brave', text: `合體：${b.name}`, title: `合體：${b.name}` });
  }
  return tags.map((t, i) => ({ ...t, slot: i }));
}

/**
 * 直式付掉核心摺疊：付掉數原本同時寫在儲備區明細與棄牌區明細，
 * 直式明細列（.bf-sub）被隱藏後兩處都看不到。直式改摺疊成棄牌區
 * 一顆小晶片「◆付掉n」常駐可見，儲備區不再重複；橫式維持明細。
 */
export function coreTrashFold(player = {}, isPortrait = false) {
  const p = player && typeof player === 'object' ? player : {};
  const n = Math.max(0, num(p.coreTrash));
  if (isPortrait) {
    return { folded: true, chipText: `◆付${n}`, reserveSuffix: '', trashSub: '' };
  }
  return { folded: false, chipText: '', reserveSuffix: `・付掉 ${n}`, trashSub: `◆付掉 ${n}` };
}

/**
 * 是否有中央對話框佔提示區（Flash/攔截/效果選擇/開局/結算等）。
 * stateLike 為線上/本地 state；extras 補 UI 層狀態（sel/tutorialHint/
 * effectLog/burstPanel）。
 */
export function hasBattleDialog(stateLike = {}, extras = {}) {
  const s = stateLike && typeof stateLike === 'object' ? stateLike : {};
  const x = extras && typeof extras === 'object' ? extras : {};
  return !!(
    s.pendingFirstPlayer || s.pendingMulligan || s.pendingAttack
    || s.pendingEffectChoice || s.pendingSoulChoice || s.pendingUTriggerResult
    || (s.winner !== null && s.winner !== undefined)
    || x.sel || x.tutorialHint || x.effectLog || x.burstPanel || x.designatedAttack
  );
}

/**
 * 直式場地版面：無對話框時提示區只有回合晶片＋行動提示兩行，
 * 場地 top 由 218px 上移至 132px、卡寬放大，空白還給場地；
 * 有對話框維持原分段（提示堆疊 max-height 168px 不蓋場地）。
 */
export function portraitFieldLayout(opts = {}) {
  const o = opts && typeof opts === 'object' ? opts : {};
  if (!o.isPortrait) return { className: '', fieldTopPx: null, cardWidthVw: null, expanded: false };
  if (o.hasDialog) return { className: 'bf-has-dialog', fieldTopPx: 218, cardWidthVw: 17, expanded: false };
  return { className: 'bf-no-dialog', fieldTopPx: 132, cardWidthVw: 19, expanded: true };
}

/**
 * 直式資訊條文字不截斷稽核（真機 v70 截圖：底部可用核心數字被切、
 * 牌庫 35 被切、棄牌區右緣白條）。以批次70 直式 CSS 常數估算：
 * 上排 tl 202px（牌庫/棄牌/手牌）+ tr 164px（核心/生命），
 * 下排 bl 188px（紀錄/生命/核心）+ br 178px（牌庫/棄牌/手牌），
 * 390 寬、左右邊距 8、格間距 4。contentPx 為標籤（2 字 20px）＋
 * 數字＋圖示＋間距＋內距估算，cellPx 依 flex 比例分配；
 * 每格 contentPx <= cellPx 才算數字完整可見。寬度縮放線性。
 */
export function portraitInfoBarAudit(width = 390) {
  const w = num(width) || 390;
  const scale = (w - 16) / 374;
  const cells = [
    // 上排對手
    { id: 'opp-deck', cellPx: 69, contentPx: 52 },   // 牌庫 35（圖示隱藏）
    { id: 'opp-trash', cellPx: 75, contentPx: 74 },  // 棄牌 0 ◆付0（看鈕覆蓋層）
    { id: 'opp-hand', cellPx: 50, contentPx: 40 },   // 手牌 4
    { id: 'opp-reserve', cellPx: 100, contentPx: 78 }, // 核心 ◆0 🔴魂
    { id: 'opp-life', cellPx: 56, contentPx: 40 },   // 生命 5
    // 下排我方
    { id: 'my-log', cellPx: 50, contentPx: 44 },     // 對局紀錄（兩行）
    { id: 'my-life', cellPx: 44, contentPx: 40 },
    { id: 'my-reserve', cellPx: 82, contentPx: 78 }, // 核心 ◆12 🔴魂
    { id: 'my-deck', cellPx: 54, contentPx: 52 },
    { id: 'my-trash', cellPx: 78, contentPx: 74 },
    { id: 'my-hand', cellPx: 38, contentPx: 38 },
  ].map((c) => ({ ...c, cellPx: Math.floor(c.cellPx * scale), fits: c.contentPx <= Math.floor(c.cellPx * scale) }));
  return { width: w, cells, truncated: cells.filter((c) => !c.fits).map((c) => c.id) };
}
