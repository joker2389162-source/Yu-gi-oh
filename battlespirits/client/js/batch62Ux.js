// 批次62：離線卡池即時狀態／文案稽核取樣自動化／回放引導／謎題引導。
// 純函式，無 DOM；UI 由 pwa.js/app.js/statsUI.js/dailyPuzzle.js 接線。

/**
 * 文案稽核取樣自動化（批次61 限制補完）：從模組原始碼掃出所有
 * `export function *Guide`，新 Guide 一加入就自動被取樣守門，
 * 不必再手動加進測試清單。回傳去重排序後的函式名陣列。
 */
export function discoverGuideNames(sourceTexts = []) {
  const names = new Set();
  for (const text of sourceTexts) {
    const src = typeof text === 'string' ? text : '';
    for (const m of src.matchAll(/export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*Guide)\s*\(/g)) {
      names.add(m[1]);
    }
    for (const m of src.matchAll(/export\s+const\s+([A-Za-z_$][\w$]*Guide)\s*=\s*(?:async\s*)?\(/g)) {
      names.add(m[1]);
    }
  }
  return [...names].sort();
}

// 自動取樣的參數組合：涵蓋無參數、物件參數、null 進度、難度字串、
// 攻擊窗口物件。Guide 應對任一組合安全（回字串/null/物件），拋錯者
// 由取樣器記錄為 failure，逼新 Guide 補預設值。
export const GUIDE_SAMPLE_ARG_SETS = [
  [], [{}], [null], ['normal'],
  [{ flashPhase: 'preBlock' }], [{ flashPhase: 'postBlock' }],
  [{ online: false }], [{ online: false, poolComplete: false }],
  [{ stage: {}, unlocked: true, stageNumber: 1 }],
  [undefined], [NaN], [[]], [null, null], // 批次63 hostile 基本組合
];

/**
 * 對單一 Guide 函式自動取樣：逐參數組合呼叫，收集字串結果
 * （物件結果取 hint 欄位，如 attackPhaseGuide），去重。
 * 回 { samples: [{label, text}], errors: [{label, message}] }。
 */
export function sampleGuideFunction(name, fn, argSets = GUIDE_SAMPLE_ARG_SETS) {
  const samples = [];
  const errors = [];
  const seen = new Set();
  if (typeof fn !== 'function') {
    return { samples, errors: [{ label: name, message: '不是函式（掃描到但未匯出）' }] };
  }
  argSets.forEach((args, i) => {
    try {
      const out = fn(...args);
      // 物件型 Guide 取文案欄位（hint/statusText），按鈕標籤 ctaText 不稽核。
      const text = typeof out === 'string' ? out
        : (out && typeof out.hint === 'string' ? out.hint
          : (out && typeof out.statusText === 'string' ? out.statusText
            : (out && typeof out.text === 'string' && out.text ? out.text : null)));
      if (text && !seen.has(text)) {
        seen.add(text);
        samples.push({ label: `${name}#${i}`, text });
      }
    } catch (err) {
      errors.push({ label: `${name}#${i}`, message: String(err?.message || err) });
    }
  });
  return { samples, errors };
}

/**
 * 回放引導：依有無重播、是否開啟、播放位置給下一步，
 * 讓玩家知道重播保留範圍、逐手分析與分享代碼怎麼用。
 */
export function replayGuide(_opts = {}) {
  const {
  replayCount = 0, hasOpen = false, frameIdx = 0, total = 0, playing = false,
} = _opts || {};
  if (!hasOpen) {
    return replayCount > 0
      ? `🎞️ 本機保留最近 ${replayCount} 場重播：在下方最近對局點「▶ 重播」逐步看，也可複製分享代碼給朋友。`
      : '🎞️ 還沒有重播：打完一場對局後會自動保留在這裡，也可貼上朋友的分享代碼匯入觀看。';
  }
  if (total > 0 && frameIdx >= total - 1) {
    return '🎞️ 已看到最後一步：下方逐手分析標出關鍵轉折，點分析條目可跳回該步複盤。';
  }
  if (playing) return '🎞️ 播放中：可調速度或拖進度條跳步；看到關鍵回合先暫停，再看下方逐手分析。';
  return `🎞️ 重播第 ${frameIdx + 1}/${Math.max(total, 1)} 步：用上一步／下一步或進度條移動，逐手分析會標出優勢變化。`;
}

/**
 * 謎題引導：依今日完成/嘗試次數/連勝給下一步，
 * 放棄看解法不計完成、連勝中斷要先講明。
 */
export function puzzleGuide(_opts = {}) {
  const {
  todaySolved = false, revealed = false, attempts = 0, streak = 0, solvedTotal = 0,
} = _opts || {};
  if (todaySolved) {
    return `🧩 今日謎題已完成${streak > 0 ? `，連勝 ${streak} 天` : ''}；明天換新題，解法可留著複習斬殺計算。`;
  }
  if (revealed) return '🧩 已看解法（不計完成、連勝中斷）：對照自己的算法，明天同一時間換新題再挑戰。';
  if (attempts >= 3) {
    return `🧩 已嘗試 ${attempts} 次：先算每隻精靈的符號傷害與攔截交換，再決定出牌順序；放棄看解法不計完成。`;
  }
  if (attempts > 0) return '🧩 還差一點：檢查核心是否夠付、攻擊順序是否讓對手無法攔截，再選一次。';
  return `🧩 今日殘局一回合斬殺：先看對手生命與攔截者，再算手牌費用與符號傷害${solvedTotal > 0 ? `（累計完成 ${solvedTotal} 題）` : ''}。`;
}
