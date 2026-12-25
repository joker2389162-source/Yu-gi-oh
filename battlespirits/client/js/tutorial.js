// 新手教學：首次引導內容、教學對局步驟提示。
// 純邏輯（TUTORIAL_PAGES / stepHint）不碰 DOM，可在 Node 測試中直接 import；
// DOM 部分（openTutorial）只在瀏覽器呼叫。

export const TUTORIAL_SEEN_KEY = 'bs_tutorial_seen_v1';

function storage() {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

export function tutorialSeen() {
  return storage()?.getItem(TUTORIAL_SEEN_KEY) === '1';
}

export function markTutorialSeen() {
  storage()?.setItem(TUTORIAL_SEEN_KEY, '1');
}

// 引導頁內容：每頁 title + body（body 為受信任的靜態 HTML，勿放使用者輸入）。
export const TUTORIAL_PAGES = [
  {
    title: '歡迎來到 Battle Spirits',
    body: `
      <p><strong>遊戲目標</strong>：把對手的 <strong>5 點生命核心</strong>全部打掉，或讓對手在自己回合開始時牌庫為 0 張，你就獲勝。</p>
      <p>開局每人：生命 5、儲備區核心 3＋靈魂核心 1、手牌 4 張。先攻第一回合比較特別，會跳過 Core／攻擊／第二主要步驟。</p>
      <p>一般對局開局會先猜拳／擲幣決定先後攻，勝者選先攻或後攻，接著可以重抽一次手牌（換牌）；教學與故事模式固定由你先攻、跳過這段。</p><p>這份教學約 2 分鐘，看完可以直接打一場有步驟提示的教學對局。隨時可按「跳過」，之後在上方分頁列按「📖 新手教學」重看。</p>`,
  },
  {
    title: '核心就是你的資源',
    body: `
      <ul>
        <li><strong>儲備區</strong>：你能花的核心都在這裡。召喚、打魔法都從這裡付。</li>
        <li><strong>棄核區</strong>：付掉的費用先進這裡，自己的復甦步驟會全數回到儲備區。</li>
        <li><strong>虛空</strong>：無限的核心來源。Core 步驟從虛空補 1 點到儲備區。</li>
        <li><strong>生命核心</strong>：被打掉時移到儲備區（反而變成可用資源），但 5 點全沒就輸了。</li>
        <li><strong>🔴 魂核心</strong>：每人恰好 1 顆的特殊核心，開局在儲備區（儲備 3＋魂 1）。跟一般核心一樣可支付費用、放上精靈升 Lv；很多卡的效果會指定魂核心（例如「魂核心在這張卡上時」）。盤面儲備區會標示魂核心目前在哪。</li>
      </ul>
      <p>精靈身上的核心決定它的等級（Lv）：核心越多，Lv 與 BP 通常越高；核心被移除到低於 Lv1 需求，精靈會消滅。</p><p><strong>核心可以自由移動</strong>：在自己的主要步驟，點自己場上卡片下方的「＋／−」就能在儲備與卡之間搬核心升降 Lv，「搬→」可把核心搬到另一張卡；「🔴魂放這」把魂核心與卡上 1 顆一般核心同時交換（數量不變，只有 1 顆核心的精靈也不會消滅）。對手回合不能搬。</p>`,
  },
  {
    title: '看懂一張卡',
    body: `
      <div class="tut-card-diagram" aria-label="卡片欄位示意">
        <div class="tut-card-row"><span class="tut-card-cost">3</span><span class="tut-card-name">精靈名稱</span><span class="tut-card-symbols">◆</span></div>
        <div class="tut-card-meta">赤｜系統：紅雲</div>
        <div class="tut-card-art">卡圖</div>
        <div class="tut-card-meta">Lv1（核心1）BP 3000 ／ Lv2（核心3）BP 6000</div>
        <div class="tut-card-text">［Lv1-2］『召喚時』效果文字寫在這裡……</div>
      </div>
      <ul>
        <li><strong>左上數字＝費用</strong>：打出要付的核心數。</li>
        <li><strong>顏色／系統</strong>：影響費用折抵與效果對象。</li>
        <li><strong>Lv 與 BP</strong>：身上核心達到需求就升 Lv，BP 是戰鬥力。</li>
        <li><strong>符號（◆）</strong>：攻擊沒被攔截時，依符號數扣對手生命（多數卡 1 個，少數 2 個以上）。</li>
      </ul>`,
  },
  {
    title: '召喚與費用折抵',
    body: `
      <p>主要步驟點手牌再按操作面板的召喚／配置／使用。費用算法：</p>
      <p class="tut-formula">實際支出 ＝（費用 − 折抵）＋ 最低放置能量</p>
      <ul>
        <li><strong>折抵（軽減）</strong>：場上有同色卡，每張幫你少付 1 點（有上限）。先召喚便宜的同色精靈，後面的大卡就更便宜。</li>
        <li><strong>最低放置能量</strong>：召喚時還要另外把核心放到精靈身上達到 Lv1，精靈離場時這些核心回儲備區。</li>
        <li>手牌灰掉代表現在付不起；儲備區核心數要同時夠付費用＋放置能量。</li>
      </ul>`,
  },
  {
    title: '一回合的八個步驟',
    body: `
      <ol class="tut-steps">
        <li><strong>開始</strong>：檢查牌庫是否為 0（0 張判負）。</li>
        <li><strong>Core</strong>：從虛空補 1 點核心到儲備區。</li>
        <li><strong>抽牌</strong>：抽 1 張。</li>
        <li><strong>復甦</strong>：自己的卡從疲勞回復，棄核區核心回儲備區。</li>
        <li><strong>主要</strong>：召喚、魔法、設置爆發、搬動能量都在這裡。</li>
        <li><strong>攻擊</strong>：宣告攻擊與攔截（下一頁）。</li>
        <li><strong>第二主要</strong>：再召喚／調整場面（永恆賽沒有這步）。</li>
        <li><strong>結束</strong>：回合交給對手。</li>
      </ol>
      <p>畫面上方會顯示目前步驟；不確定能做什麼時，教學提示條會告訴你。按右側橘色推進按鈕（「打完了，前往攻擊步驟 ▶」／「結束回合 ▶」）往下走。</p>`,
  },
  {
    title: '攻擊、攔截與疲勞',
    body: `
      <ul>
        <li>攻擊步驟選一隻<strong>復甦狀態</strong>的精靈宣告攻擊，宣告後它進入<strong>疲勞</strong>（橫置），到自己下回合復甦步驟才回復。召喚當回合就可以攻擊。</li>
        <li>防守方可以選一隻復甦狀態的精靈<strong>攔截</strong>，攔截者也疲勞，雙方比 BP：低的一方被破壞（同 BP 雙方都破壞）。</li>
        <li><strong>不攔截</strong>的話，攻擊精靈依<strong>符號數</strong>扣防守方生命（通常 1 點）。</li>
        <li>所以攻擊前先看：對手場上有沒有 BP 比你高、又復甦著的精靈？有就可能被換掉。</li>
      </ul>`,
  },
  {
    title: 'Flash 時機與爆發',
    body: `
      <p>攻擊宣告後不是馬上結算，中間有兩個 <strong>Flash 時機</strong>可以打 Flash 魔法或煌臨：</p>
      <ol class="tut-steps">
        <li>攻擊宣告 → <strong>Flash A</strong>（攔截宣告前，防守方先決定）</li>
        <li>攔截宣告（或不攔截）</li>
        <li><strong>Flash B</strong>（攔截宣告後）→ 戰鬥結算</li>
      </ol>
      <p>輪到你時可以用 Flash，或按「不用 Flash，繼續」；雙方都放棄才往下走。不攔截就跳過 Flash B。</p>
      <p><strong>爆發</strong>：主要步驟可把爆發卡覆蓋設置在爆發區（每回合 1 張），條件達成時（例如生命被打掉）會跳出發動提示，免費結算效果。</p>`,
  },
  {
    title: '準備好了嗎？',
    body: `
      <p>建議第一場用<strong>標準賽真實卡預組</strong>打教學對局：規則單純、效果覆蓋率高，每一步都有提示條告訴你現在能做什麼，提示隨時可關閉，不會把你鎖死。</p>
      <p>進階機制（Brave 合體、煌臨、契約魂狀態、幻影、顯現）先不用學，示範教學預組裡有展示，玩熟基本流程再碰。</p>`,
  },
];

// 教學對局步驟提示：依目前狀態回傳一句提示（null = 不顯示）。
// ctx: { winner, step, isMyTurn, turnNumber, flashPhase, isFlashPriority,
//        isBlockDecision, pendingEffectChoiceMine, pendingBurstMine,
//        reserve, myFieldCount, oppFieldCount, hasAffordableHand, hasAttacker }
export function stepHint(ctx) {
  if (!ctx || ctx.winner !== null && ctx.winner !== undefined) return null;
  if (ctx.pendingEffectChoiceMine) return '✨ 效果發動中：點一個合法目標完成結算（可選效果可以按「不發動／略過」）。';
  if (ctx.pendingBurstMine) return '💥 你的爆發條件達成了：按「發動」免費結算效果，或按「不發動」保留。';
  if (ctx.isBlockDecision) return '🛡️ 對手攻擊中：選一隻復甦精靈攔截（比 BP，輸的被破壞），或不攔截、依攻擊者符號數扣生命。';
  if (ctx.flashPhase === 'preBlock' || ctx.flashPhase === 'postBlock') {
    const when = ctx.flashPhase === 'preBlock' ? '攔截宣告前' : '攔截宣告後';
    return ctx.isFlashPriority
      ? `⚡ Flash 時機（${when}）：可以打手牌的 Flash 魔法／煌臨改變戰局，沒事就按「不用 Flash，繼續」。`
      : `⚡ Flash 時機（${when}）：等對手決定是否使用 Flash。`;
  }
  if (!ctx.isMyTurn) return '⏳ 對手回合：看對手怎麼出牌；他攻擊時你會被問要不要攔截，Flash 時機也會輪到你。';
  switch (ctx.step) {
    case 'start': return '▶️ 開始步驟：確認牌庫還有牌，按右側推進按鈕。';
    case 'core': return '🔵 Core 步驟：已從虛空補 1 點核心到儲備區，按右側推進按鈕。';
    case 'draw': return '🃏 抽牌步驟：抽 1 張牌，按右側推進按鈕。';
    case 'refresh': return '🔄 復甦步驟：你的精靈回復、棄核區核心回儲備區，按右側推進按鈕。';
    case 'main':
    case 'main2': {
      const label = ctx.step === 'main' ? '主要步驟' : '第二主要步驟';
      if (ctx.turnNumber === 1 && ctx.myFieldCount === 0) {
        return `🟢 ${label}（先攻第一回合沒有攻擊步驟）：點手牌精靈召喚，記得費用之外還要放最低能量；先召喚便宜的同色精靈，之後的卡有折抵。`;
      }
      if (!ctx.hasAffordableHand) return `🟢 ${label}：手牌現在都打不起（儲備 ${ctx.reserve} 點）。可以推進到攻擊步驟，或結束回合等核心累積。`;
      return `🟢 ${label}：點手牌再按操作面板的召喚／配置／使用；同色精靈在場能折抵費用。留一點核心給 Flash 或爆發也很好。`;
    }
    case 'attack':
      return ctx.hasAttacker
        ? '⚔️ 攻擊步驟：點發光的精靈宣告攻擊（召喚當回合也能打）。先看對手有沒有復甦中、BP 更高的精靈會攔截你；不想打就推進步驟。'
        : '⚔️ 攻擊步驟：沒有可攻擊的精靈（都在疲勞或場上沒精靈），按右側推進按鈕。';
    case 'end': return '⏹️ 結束步驟：按右側推進按鈕把回合交給對手。';
    default: return null;
  }
}

// 開啟教學引導視窗。onStartTutorialMatch 由呼叫端提供（切到對戰分頁並開教學對局）。
export function openTutorial({ onStartTutorialMatch = null } = {}) {
  document.querySelector('.tut-overlay')?.remove();
  let page = 0;
  const overlay = document.createElement('div');
  overlay.className = 'tut-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', '新手教學');

  function close() {
    markTutorialSeen();
    overlay.remove();
  }

  function render() {
    const p = TUTORIAL_PAGES[page];
    const last = page === TUTORIAL_PAGES.length - 1;
    overlay.innerHTML = `
      <div class="tut-panel">
        <div class="tut-head">
          <span class="tut-progress">新手教學 ${page + 1} / ${TUTORIAL_PAGES.length}</span>
          <button class="tut-skip" type="button">跳過 ✕</button>
        </div>
        <h3 class="tut-title">${p.title}</h3>
        <div class="tut-body">${p.body}</div>
        <div class="tut-nav">
          <button class="tut-prev" type="button" ${page === 0 ? 'disabled' : ''}>← 上一頁</button>
          ${last
            ? `${onStartTutorialMatch ? '<button class="tut-start" type="button">🎮 開始教學對局</button>' : ''}<button class="tut-done" type="button">先逛逛</button>`
            : '<button class="tut-next" type="button">下一頁 →</button>'}
        </div>
      </div>`;
    overlay.querySelector('.tut-skip').onclick = close;
    overlay.querySelector('.tut-prev').onclick = () => { page--; render(); };
    overlay.querySelector('.tut-next')?.addEventListener('click', () => { page++; render(); });
    overlay.querySelector('.tut-done')?.addEventListener('click', close);
    overlay.querySelector('.tut-start')?.addEventListener('click', () => { close(); onStartTutorialMatch(); });
  }

  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
  document.body.appendChild(overlay);
  render();
  return overlay;
}
