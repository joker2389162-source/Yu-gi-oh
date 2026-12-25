// 引導式實戰教學（批次22）：在真實教學對局上逐步點選學習。
//
// 設計原則：
// - 純邏輯狀態機（GUIDED_STEPS / createGuidedTutorial）不碰 DOM，
//   可在 Node 測試；DOM 引導卡（mountGuidedTutorial）只在瀏覽器呼叫。
// - 不鎖死玩家：每步可「跳過這步」、隨時「結束引導」，對局照常進行；
//   觀念型步驟（看攔截判定等）有確認按鈕，實作型步驟由對局事件推進。
// - 事件推進：playUI 在既有 action 成功處呼叫 notify(event)
//   （summon / attach-core / next-step / attack / block-decision /
//   flash-pass / end-turn / select-hand）。錯誤事件不推進、回 hint。
// - 先發生一步的事件（例如攔截判定步驟中先按了不用 Flash）會被
//   排隊（queue），輪到該步時自動接續，不必重做一次。
// - 狀態推導：sync(ctx) 以盤面狀態補推進（例如看手牌時就先召喚了，
//   召喚步驟直接算完成），ctx 形狀同 tutorial.stepHint 的參數再加
//   handCount / pendingAttackMine。
// - 進度存 localStorage bs_guided_tutorial_v1（完成步數/完成時間）。

export const GUIDED_TUTORIAL_KEY = 'bs_guided_tutorial_v1';

// 批次81：引導卡可收合。收合只留標題列讓出盤面；步驟推進/
// 提示出現/完成時自動展開，避免玩家錯過新指示（純函式可測）。
export function nextGuidedCollapsed(current, event) {
  if (event === 'toggle') return !current;
  if (['advance', 'hint', 'done', 'skip'].includes(event)) return false;
  return !!current;
}

// 批次82：引導卡收合狀態記憶。只記玩家手動切換的偏好
// （localStorage bs_guided_collapsed_v1）；步驟推進/提示的自動
// 展開不覆寫偏好，下次開引導仍照玩家上次手動選擇的狀態。
// 讀寫都防隱私模式/損壞值，storage 可注入供測試。
export const GUIDED_COLLAPSED_KEY = 'bs_guided_collapsed_v1';
export function loadGuidedCollapsed(storage) {
  const store = storage === undefined ? defaultStorage() : storage;
  if (!store) return false;
  try { return store.getItem(GUIDED_COLLAPSED_KEY) === '1'; } catch { return false; }
}
export function saveGuidedCollapsed(storage, collapsed) {
  const store = storage === undefined ? defaultStorage() : storage;
  if (!store) return false;
  try {
    store.setItem(GUIDED_COLLAPSED_KEY, collapsed ? '1' : '0');
    return true;
  } catch { return false; }
}

// 步驟定義：events = 可推進本步的事件；target = 高亮選擇器（找不到不崩潰）；
// manualLabel = 引導卡上的確認按鈕文字（送出 confirm，或 action 指定動作）；
// check(ctx) = 狀態推導（true 代表這步已由盤面狀態證明完成）。
export const GUIDED_STEPS = [
  {
    id: 'look-hand',
    title: '先看你的手牌',
    instruction: '下方是你的手牌。點一張手牌可以看費用與效果：左上數字是費用，費用之外召喚時還要另外放最低核心到精靈身上。先點一張看看。',
    events: ['select-hand', 'confirm'],
    target: '.bf-hand',
    manualLabel: '看好了，下一步 ▶',
    hint: '先點下方一張手牌看內容，或按引導卡的「看好了」。',
  },
  {
    id: 'summon',
    title: '召喚一隻精靈',
    instruction: '主要步驟點一張打得起的手牌精靈，按「召喚」打出。先召喚便宜的同色精靈，之後同色卡的費用會有折抵。灰掉的卡代表現在核心不夠。',
    events: ['summon'],
    target: '.hand-card--playable, .bf-hand',
    hint: '點手牌精靈再按「召喚」；打不起就選費用低一點的。',
    check: (ctx) => (ctx?.myFieldCount || 0) > 0,
  },
  {
    id: 'attach-core',
    title: '放核心升 Lv',
    instruction: '精靈身上的核心決定 Lv 與 BP：核心越多通常越強，低於 Lv1 需求會消滅。按精靈下方的「＋」從儲備放核心、「−」移回儲備、「搬→」搬到另一張卡（主要步驟自由搬動；🔴魂核心是每人1顆的特殊核心，可用「魂放這」交換上卡）。核心不足可跳過這步。',
    events: ['attach-core'],
    target: '.field-card[data-owner="me"]',
    manualLabel: '＋ 放 1 核心到我的精靈',
    action: 'attach-core',
    hint: '按引導卡的「＋ 放 1 核心」；儲備核心不足就先跳過這步。',
  },
  {
    id: 'core-move',
    title: '核心自由移動',
    instruction: '主要步驟可以自由搬核心：精靈下方「−」把核心移回儲備、「＋」放上去升 Lv；有兩隻以上精靈時按「搬→」再點另一張卡，把 1 顆核心搬過去。注意：核心低於 Lv1 需求精靈會消滅（會先跳確認）。先試著搬一次；場上只有一隻或核心剛好時，按引導卡確認即可。',
    events: ['core-move', 'confirm'],
    target: '.fc-core-controls, .field-card[data-owner="me"]',
    manualLabel: '看懂核心移動了 ▶',
    hint: '按精靈下方的「−」或「搬→」搬一顆核心，或按引導卡確認。',
  },
  {
    id: 'soul-core',
    title: '🔴 魂核心',
    instruction: '每人有 1 顆特殊的魂核心，開局在儲備區（儲備 3＋魂 1），盤面 Reserve 區會標示它在哪。按精靈下方「🔴魂放這」可把魂核心與卡上 1 顆一般核心同時交換（數量不變、精靈不會消滅），「魂回儲備」換回來。很多卡的效果會指定魂核心在自己身上時才發動。試著交換一次，或按引導卡確認。',
    events: ['soul-swap', 'confirm'],
    target: '.soul-swap-btn, .bf-soul-label',
    manualLabel: '看懂魂核心了 ▶',
    hint: '按精靈下方的「🔴魂放這」交換魂核心，或按引導卡確認。',
  },
  {
    id: 'next-step',
    title: '推進步驟',
    instruction: '按「推進」按鈕往下一個步驟走。先攻第一回合沒有攻擊步驟，會直接到結束步驟；之後自己的回合，主要步驟推進後就是攻擊步驟。',
    events: ['next-step'],
    target: '#next-step-btn',
    hint: '按畫面上的推進按鈕（前往攻擊步驟／結束回合）往下走。',
    check: (ctx) => !!ctx && (!ctx.isMyTurn || ['attack', 'main2', 'end'].includes(ctx.step)),
  },
  {
    id: 'attack',
    title: '宣告攻擊',
    instruction: '到你的攻擊步驟時，點一隻發光（復甦狀態）的精靈宣告攻擊，召喚當回合就能打。還沒輪到攻擊步驟就先推進步驟、等對手回合結束。攻擊前先看對手有沒有 BP 更高又復甦著的精靈。',
    events: ['attack'],
    target: '.field-card--can-attack, #next-step-btn',
    hint: '在攻擊步驟點發光的精靈攻擊；還沒到攻擊步驟就先推進。',
    check: (ctx) => !!ctx?.pendingAttackMine,
  },
  {
    id: 'block-decision',
    title: '對手的攔截判定',
    instruction: '你攻擊後，對手可以選一隻復甦精靈攔截：雙方比 BP，低的一方被破壞（同 BP 雙方都破壞）；不攔截就依你攻擊精靈的符號數扣他的生命。看這次對手怎麼決定。',
    events: ['block-decision', 'confirm'],
    target: '.combat-box, .bf-hand',
    manualLabel: '看懂攔截判定了 ▶',
    hint: '觀察對手攔截或承受生命傷害後，按「看懂攔截判定了」。',
  },
  {
    id: 'flash-pass',
    title: 'Flash 時機',
    instruction: '攻擊結算前有 Flash 時機可以打 Flash 魔法改變戰局（攔截宣告前後各一次）。輪到你時沒事就按「不用 Flash，繼續」；這次沒出現 Flash 時機（對手沒攔截直接結算）就按引導卡確認。',
    events: ['flash-pass', 'flash-use', 'confirm'],
    target: '#pass-flash-btn, .flash-box',
    manualLabel: '沒出現 Flash／已處理，繼續 ▶',
    hint: '輪到你 Flash 時按「不用 Flash，繼續」，或按引導卡確認。',
  },
  {
    id: 'end-turn',
    title: '結束回合',
    instruction: '攻擊後是第二主要步驟（可再召喚／調整），再推進到結束步驟，按「結束回合，交給對手」。回合交出去後，換對手行動，你的精靈下回合復甦步驟才回復。',
    events: ['end-turn'],
    target: '#next-step-btn',
    hint: '一路按推進按鈕，到結束步驟把回合交給對手。',
    check: (ctx) => !!ctx && ctx.isMyTurn === false,
  },
  {
    id: 'defend-block',
    title: '換你攔截',
    instruction: '對手回合他攻擊時，換你決定：點一隻復甦精靈攔截（比 BP），或按「不攔截」承受生命傷害、保留精靈下回合反擊。對手這回合沒攻擊的話，按引導卡確認即可完成引導。',
    events: ['block-decision', 'confirm'],
    target: '.block-choices, .field-card--can-block, .bf-hand',
    manualLabel: '對手沒攻擊／已處理，完成引導 🎉',
    hint: '對手攻擊時選攔截或不攔截；沒攻擊就按引導卡完成。',
  },
];

function defaultStorage() {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

// 首局自動引導（批次25）：從沒打過任何一場、也沒看過引導的新手，
// 第一場一般 PvE 自動開引導卡（可隨時結束、不鎖死）。教學/故事/每日/
// 活動/錦標賽/合作/雙人/線上不自動開，避免打擾有目的的對局。
export function shouldAutoStartFirstGuided({ mode, recordMode = null, special = false,
  matchRecordCount = 0, guidedProgress = null } = {}) {
  if (mode !== 'pve' || special) return false;
  if (recordMode && recordMode !== 'pve') return false;
  if (matchRecordCount > 0) return false;
  if (guidedProgress) return false; // 看過/完成/自動開過就不重複打擾
  return true;
}
// 自動開過就記一筆（即使馬上關掉也不再自動彈；手動入口永遠可重開）。
export function markGuidedAutoStarted(storage = defaultStorage(), now = () => new Date()) {
  if (!storage || loadGuidedProgress(storage)) return false;
  try {
    storage.setItem(GUIDED_TUTORIAL_KEY, JSON.stringify({
      version: 1, completedSteps: 0, reachedSteps: 0,
      totalSteps: GUIDED_STEPS.length, done: false,
      completedAt: null, updatedAt: now().toISOString(),
    }));
    return true;
  } catch { return false; }
}

// 讀已存進度（無/損壞回 null）。形狀：
// { version, completedSteps, reachedSteps, totalSteps, done, completedAt, updatedAt }
export function loadGuidedProgress(storage = defaultStorage()) {
  if (!storage) return null;
  try {
    const parsed = JSON.parse(storage.getItem(GUIDED_TUTORIAL_KEY) || 'null');
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      version: 1,
      completedSteps: Math.max(0, Math.floor(parsed.completedSteps) || 0),
      reachedSteps: Math.max(0, Math.floor(parsed.reachedSteps) || 0),
      totalSteps: Math.max(0, Math.floor(parsed.totalSteps) || 0),
      done: parsed.done === true,
      completedAt: typeof parsed.completedAt === 'string' ? parsed.completedAt : null,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
    };
  } catch {
    return null;
  }
}

/**
 * 建立引導狀態機。
 * current() 目前步驟（完成回 null）；advance(event, ctx?) 事件推進，
 * 回 { advanced, queued, done, step, hint }；skip() 跳過目前步；
 * sync(ctx) 依盤面狀態補推進；progress / done 為唯讀屬性。
 */
export function createGuidedTutorial({ steps = GUIDED_STEPS, storage = defaultStorage(), now = () => new Date() } = {}) {
  const list = Array.isArray(steps) && steps.length ? steps : GUIDED_STEPS;
  let index = 0;
  const completedIds = [];
  const skippedIds = [];
  const queued = new Set();
  let completedAt = null;

  const isDone = () => index >= list.length;

  function persist() {
    if (!storage) return;
    try {
      storage.setItem(GUIDED_TUTORIAL_KEY, JSON.stringify({
        version: 1,
        completedSteps: completedIds.length,
        reachedSteps: Math.min(index, list.length),
        totalSteps: list.length,
        done: isDone(),
        completedAt,
        updatedAt: now().toISOString(),
      }));
    } catch { /* 配額滿/隱私模式不影響引導 */ }
  }

  // 完成目前步並往後走；接著消化排隊事件（先做掉的下一步事件）。
  function completeCurrent(skipped = false) {
    const step = list[index];
    if (!step) return;
    (skipped ? skippedIds : completedIds).push(step.id);
    index++;
    while (!isDone()) {
      const hit = list[index].events.find((e) => e !== 'confirm' && queued.has(e));
      if (!hit) break;
      queued.delete(hit);
      completedIds.push(list[index].id);
      index++;
    }
    if (isDone() && !completedAt) completedAt = now().toISOString();
    persist();
  }

  function sync(ctx) {
    let advanced = 0;
    while (!isDone() && typeof list[index].check === 'function' && list[index].check(ctx)) {
      completeCurrent(false);
      advanced++;
    }
    return advanced;
  }

  return {
    steps: list,
    current: () => (isDone() ? null : list[index]),
    get done() { return isDone(); },
    get progress() {
      return {
        index: Math.min(index, list.length),
        total: list.length,
        completed: completedIds.length,
        skipped: skippedIds.length,
        completedIds: [...completedIds],
        skippedIds: [...skippedIds],
        done: isDone(),
        completedAt,
        percent: list.length ? Math.round((Math.min(index, list.length) / list.length) * 100) : 100,
      };
    },
    advance(event, ctx = null) {
      if (isDone()) return { advanced: false, queued: false, done: true, step: null, hint: null };
      const step = list[index];
      if (step.events.includes(event)) {
        completeCurrent(false);
        if (ctx) sync(ctx);
        return { advanced: true, queued: false, done: isDone(), step: isDone() ? null : list[index], hint: null };
      }
      // 下一步的事件先發生了（例如攔截判定中先按不用 Flash）：排隊接續。
      const next = list[index + 1];
      if (event !== 'confirm' && next && next.events.includes(event)) {
        queued.add(event);
        return {
          advanced: false, queued: true, done: false, step,
          hint: `已記錄你的操作，完成「${step.title}」後會自動接續下一步。`,
        };
      }
      return { advanced: false, queued: false, done: false, step, hint: step.hint || `這一步先完成「${step.title}」。` };
    },
    skip() {
      if (isDone()) return { advanced: false, done: true, step: null };
      completeCurrent(true);
      return { advanced: true, done: isDone(), step: isDone() ? null : list[index] };
    },
    sync,
    reset() {
      index = 0;
      completedIds.length = 0;
      skippedIds.length = 0;
      queued.clear();
      completedAt = null;
      persist();
    },
  };
}

// ---- DOM：底部引導卡（非全屏遮罩，不擋盤面操作）----

/**
 * 掛上引導卡。root 預設 document.body（盤面 innerHTML 重繪不會洗掉）。
 * onAction(action) 處理步驟的實作按鈕（如 attach-core，由 playUI 執行）；
 * onComplete() 完成時呼叫一次；onClose() 結束引導時呼叫。
 * 回傳 { el, tutorial, notify(event, ctx), refresh(ctx), showHint(text), close() }。
 */
export function mountGuidedTutorial({ root = null, tutorial = createGuidedTutorial(), onAction = null, onComplete = null, onClose = null, storage = undefined } = {}) {
  const doc = root?.ownerDocument || (typeof document !== 'undefined' ? document : null);
  if (!doc) return null;
  const host = root || doc.body;
  doc.querySelector('.guided-tutorial-card')?.remove();

  const el = doc.createElement('div');
  el.className = 'guided-tutorial-card';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', '引導式實戰教學');
  el.setAttribute('aria-live', 'polite');
  host.appendChild(el);

  let lastHint = null;
  // 批次82：初始收合狀態讀玩家上次手動偏好（無記憶＝展開）
  let collapsed = loadGuidedCollapsed(storage);
  let completeFired = false;
  let highlighted = null;

  function clearHighlight() {
    if (highlighted) {
      highlighted.classList.remove('guided-highlight');
      highlighted.removeAttribute('data-guided');
      highlighted = null;
    }
    // 盤面重繪後舊節點已消失，這裡再掃一次殘留（找不到就算了）。
    doc.querySelectorAll('.guided-highlight').forEach((n) => {
      n.classList.remove('guided-highlight');
      n.removeAttribute('data-guided');
    });
  }

  function applyHighlight() {
    clearHighlight();
    const step = tutorial.current();
    if (!step?.target) return;
    try {
      const found = doc.querySelector(step.target);
      if (found && !el.contains(found)) {
        found.classList.add('guided-highlight');
        found.setAttribute('data-guided', step.id);
        highlighted = found;
      }
    } catch { /* 選擇器無效/目標不存在：不崩潰、不高亮 */ }
  }

  function button(label, className, onClick) {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.textContent = label;
    btn.onclick = onClick;
    return btn;
  }

  function render() {
    el.classList.toggle('guided-tutorial-card--collapsed', collapsed && !tutorial.done);
    el.replaceChildren();
    const p = tutorial.progress;
    if (tutorial.done) {
      const head = doc.createElement('div');
      head.className = 'guided-head';
      head.textContent = `🧭 引導式實戰教學 ${p.total} / ${p.total}`;
      const title = doc.createElement('h3');
      title.className = 'guided-title';
      title.textContent = '🎉 引導完成！';
      const body = doc.createElement('p');
      body.className = 'guided-instruction';
      body.textContent = `你完成了 ${p.completed} 步${p.skipped ? `（跳過 ${p.skipped} 步）` : ''}：召喚、放核心、推進、攻擊、攔截、Flash、結束回合都走過一遍了。這場可以繼續打完，之後在一般對局遇到同樣流程就照這樣操作。`;
      const actions = doc.createElement('div');
      actions.className = 'guided-actions';
      actions.appendChild(button('關閉引導，繼續對局', 'guided-btn guided-btn--primary', () => close()));
      el.append(head, title, body, actions);
      clearHighlight();
      if (!completeFired) {
        completeFired = true;
        onComplete?.(p);
      }
      return;
    }
    const step = tutorial.current();
    const head = doc.createElement('div');
    head.className = 'guided-head';
    const headText = doc.createElement('span');
    headText.textContent = `🧭 引導式實戰教學 ${p.index + 1} / ${p.total}`;
    const bar = doc.createElement('span');
    bar.className = 'guided-progress-bar';
    const fill = doc.createElement('span');
    fill.style.width = `${p.percent}%`;
    bar.appendChild(fill);
    const toggleBtn = button(collapsed ? '展開 ▴' : '收合 ▾',
      'guided-collapse-btn', () => {
        collapsed = nextGuidedCollapsed(collapsed, 'toggle');
        saveGuidedCollapsed(storage, collapsed); // 批次82：手動偏好記憶
        render(); applyHighlight();
      });
    toggleBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    toggleBtn.setAttribute('aria-label', collapsed ? '展開引導卡' : '收合引導卡');
    head.append(headText, bar, toggleBtn);

    const title = doc.createElement('h3');
    title.className = 'guided-title';
    title.textContent = step.title;
    if (collapsed) { el.append(head, title); return; }
    const body = doc.createElement('p');
    body.className = 'guided-instruction';
    body.textContent = step.instruction;
    el.append(head, title, body);

    if (lastHint) {
      const hint = doc.createElement('p');
      hint.className = 'guided-hint';
      hint.textContent = lastHint;
      el.appendChild(hint);
    }

    const actions = doc.createElement('div');
    actions.className = 'guided-actions';
    if (step.manualLabel) {
      actions.appendChild(button(step.manualLabel, 'guided-btn guided-btn--primary', () => {
        if (step.action) onAction?.(step.action);
        else notify('confirm');
      }));
    }
    actions.appendChild(button('跳過這步', 'guided-btn', () => {
      collapsed = nextGuidedCollapsed(collapsed, 'skip');
      lastHint = null;
      tutorial.skip();
      render();
      applyHighlight();
    }));
    actions.appendChild(button('結束引導 ✕', 'guided-btn guided-btn--quiet', () => close()));
    el.appendChild(actions);
  }

  function notify(event, ctx = null) {
    const result = tutorial.advance(event, ctx);
    collapsed = nextGuidedCollapsed(collapsed, result.advanced ? 'advance' : 'hint');
    lastHint = result.advanced ? null : result.hint;
    render();
    applyHighlight();
    return result;
  }

  function refresh(ctx = null) {
    if (ctx) tutorial.sync(ctx);
    if (tutorial.done) collapsed = nextGuidedCollapsed(collapsed, 'done');
    render();
    applyHighlight();
  }

  function showHint(text) {
    collapsed = nextGuidedCollapsed(collapsed, 'hint');
    lastHint = text;
    render();
    applyHighlight();
  }

  function close() {
    clearHighlight();
    el.remove();
    onClose?.();
  }

  render();
  applyHighlight();
  return { el, tutorial, notify, refresh, showHint, close,
    get collapsed() { return collapsed; },
    toggleCollapsed() {
      collapsed = nextGuidedCollapsed(collapsed, 'toggle');
      saveGuidedCollapsed(storage, collapsed); // 批次82：手動偏好記憶
      render(); applyHighlight(); return collapsed;
    } };
}

// ---- 教學一概念一關（批次95，學 Master Duel Gate＋官方課綱序）----
// 每關只教一個概念，依序解鎖；狀態由既有進度推導（引導步數/
// 第二章任務/第三章課程），不另存一份進度避免不一致。
export const CONCEPT_LESSONS = [
  { id: 'summon', concept: '召喚與費用', where: '引導式實戰教學', reward: '解鎖：看懂費用與最低核心' },
  { id: 'reduction', concept: '輕減符號', where: '引導式實戰教學', reward: '解鎖：同色折抵觀念' },
  { id: 'core-move', concept: '核心移動升降 Lv', where: '引導式實戰教學', reward: '解鎖：自由搬核心' },
  { id: 'soul-core', concept: '魂核心', where: '引導式實戰教學', reward: '解鎖：魂核交換' },
  { id: 'attack-block', concept: '攻擊與攔截', where: '引導式實戰教學', reward: '解鎖：BP 判定' },
  { id: 'flash', concept: 'Flash 時機', where: '進階教學第二章', reward: '解鎖：反應時機' },
  { id: 'burst-kourin', concept: '爆發與煌臨', where: '進階教學第二章', reward: '解鎖：埋伏與疊放' },
  { id: 'deck-build', concept: '組牌與折抵構築', where: '進階教學第三章', reward: '解鎖：自己組一副' },
];
export function conceptLessonPlan({ guidedDone = false, guidedSteps = 0,
  chapter2Done = 0, chapter3Done = 0 } = {}) {
  const guidedAt = (n) => guidedDone || guidedSteps >= n;
  const doneById = {
    summon: guidedAt(2), reduction: guidedAt(2), 'core-move': guidedAt(4),
    'soul-core': guidedAt(5), 'attack-block': guidedAt(8),
    flash: chapter2Done >= 1, 'burst-kourin': chapter2Done >= 2,
    'deck-build': chapter3Done >= 1,
  };
  let prevDone = true;
  return CONCEPT_LESSONS.map((lesson, i) => {
    const done = !!doneById[lesson.id];
    const status = done ? 'done' : (prevDone ? 'available' : 'locked');
    prevDone = done;
    return { ...lesson, index: i + 1, status };
  });
}

// ---- 批次96：概念關獨立任務（學 MD Gate 一概念一關＋任務）----
// 每關獨立任務文字＋自我檢查，進度存本機 bs_concept_missions_v1，
// 與既有推導進度合併（任一完成即完成），不互相覆寫。
export const CONCEPT_MISSIONS = {
  summon: { task: '在引導教學召喚 1 隻精靈，並說出它付了幾顆核心', check: '費用 4、輕減 1 時要付幾顆？（答：3 顆，且至少留 Lv1 維持）' },
  reduction: { task: '用同色符號輕減打出 1 張卡', check: '場上 2 個紅符號打費用 5 紅卡付幾顆？（答：3 顆）' },
  'core-move': { task: '主要步驟把 1 顆核心移到精靈上升 Lv', check: '核心移走低於 Lv1 維持會怎樣？（答：消滅進棄牌區）' },
  'soul-core': { task: '把魂核心放到精靈上或用它付費一次', check: '魂核心每人幾顆？（答：1 顆，紅色大顆）' },
  'attack-block': { task: '宣告攻擊一次，並看懂攔截後比 BP', check: '未攔截時扣幾點生命？（答：依攻擊者符號數）' },
  flash: { task: '在 Flash 時機打出魔法或選擇不用 Flash', check: 'Flash 誰先有優先權？（答：防守方先）' },
  'burst-kourin': { task: '設置 1 張爆發，或完成一次煌臨疊放', check: '爆發被攻擊觸發時誰決定發動？（答：設置者）' },
  'deck-build': { task: '組一副 40 張合法牌組並通過健檢', check: '同名卡最多幾張？（答：3 張，禁限表另計）' },
};
export const CONCEPT_MISSION_KEY = 'bs_concept_missions_v1';
export function loadConceptMissions(storage) {
  try {
    const raw = (storage || globalThis.localStorage)?.getItem(CONCEPT_MISSION_KEY);
    const arr = JSON.parse(raw || '[]');
    return Array.isArray(arr) ? arr.filter((id) => CONCEPT_MISSIONS[id]) : [];
  } catch { return []; }
}
export function toggleConceptMission(storage, id) {
  if (!CONCEPT_MISSIONS[id]) return loadConceptMissions(storage);
  const cur = new Set(loadConceptMissions(storage));
  if (cur.has(id)) cur.delete(id); else cur.add(id);
  const next = [...cur];
  try { (storage || globalThis.localStorage)?.setItem(CONCEPT_MISSION_KEY, JSON.stringify(next)); } catch { /* 存不了不擋 */ }
  return next;
}
export function conceptMissionPlan(plan, doneIds = []) {
  const done = new Set(doneIds);
  const lessons = (Array.isArray(plan) ? plan : []).map((l) => ({
    ...l,
    mission: CONCEPT_MISSIONS[l.id]?.task || '',
    check: CONCEPT_MISSIONS[l.id]?.check || '',
    missionDone: done.has(l.id),
    status: (l.status === 'done' || done.has(l.id)) ? 'done' : l.status,
  }));
  return { lessons, doneCount: lessons.filter((l) => l.status === 'done').length, total: lessons.length };
}
