// 對戰回放逐手分析（批次15）：讀既有重播資料（replay.js 的 frame
// 快照＋log），逐格比對盤面，標記關鍵轉折並給白話建議，掛在戰績頁
// 重播檢視器下方，可點按跳到該格重播。
//
// 判定原則（據實）：只用重播裡真的有的資訊——雙方生命、場上卡
// （uid/cardId/BP/疲勞）、手牌/牌庫張數與 log 事件。手牌內容重播
// 沒有存，所以不猜「當時應該打哪張手牌」，建議只講盤面層級的
// 原則（留攔截者、留 Flash 核心、不要一次鋪完等）。
// 純函式：nameOf 查卡名可注入，Node 可測（test-improvements15-ui）。
import { decodeFrame } from './replay.js';

export const REPLAY_ANALYSIS_KINDS = {
  'first-blood': { icon: '🩸', label: '首次生命傷害' },
  'life-change': { icon: '💔', label: '生命變化' },
  'big-summon': { icon: '🐉', label: '大型精靈登場' },
  'board-wipe': { icon: '🌊', label: '清場' },
  swing: { icon: '⚖️', label: '場面逆轉' },
  comeback: { icon: '🔥', label: '逆轉勝勢' },
  'lethal-setup': { icon: '🎯', label: '斬殺線' },
  'game-end': { icon: '🏆', label: '對局結束' },
};

// 門檻（集中定義，測試與文案共用）：BP 8000 以上算大型精靈；
// 單格場面總 BP 差變化 6000 以上算場面逆轉；一格消失 2 張以上
// 場上卡（或被清到 0）算清場。
export const REPLAY_ANALYSIS_THRESHOLDS = {
  bigBp: 8000,
  swingBp: 6000,
  wipeCount: 2,
  lethalLife: 2,
};

const fieldBp = (player) => (player?.field || [])
  .reduce((s, c) => s + (Number.isFinite(c.bp) ? c.bp : 0), 0);
const fieldUids = (player) => new Set((player?.field || []).map((c) => c.uid).filter(Boolean));

/**
 * 盤面優勢分（視角玩家 - 對手）：生命差權重最高，其次場面總 BP
 * 與場上張數。正數＝視角玩家領先。只供趨勢/逆轉判定，不是勝率。
 */
export function boardAdvantage(frame, perspective = 0) {
  if (!frame?.players?.[0] || !frame?.players?.[1]) return 0;
  const me = frame.players[perspective];
  const opp = frame.players[perspective === 0 ? 1 : 0];
  return Math.round(
    (me.life - opp.life) * 3000
    + (fieldBp(me) - fieldBp(opp)) / 2
    + (me.field.length - opp.field.length) * 800
    + (me.handCount - opp.handCount) * 300,
  );
}

/**
 * 分析一場重播。replay 為 replay.js finalize/saveReplay 的形狀
 * （frames 為編碼陣列）；也接受已 decode 的 frames（物件陣列）。
 * 回傳 { moments, series, summary }：
 *   moments: [{ frameIndex, turnNumber, kind, icon, title, detail,
 *               advice, severity }]（時間序；severity 1-5）
 *   series:  [{ frameIndex, turnNumber, advantage, myLife, oppLife }]
 *   summary: { totalFrames, turns, winner, perspective, maxDeficit,
 *              comeback, momentCount, text }
 * 資料不足（無 frame）回空分析，不拋錯。
 */
export function analyzeReplay(replay, { nameOf = (id) => id } = {}) {
  const rawFrames = Array.isArray(replay?.frames) ? replay.frames : [];
  const frames = rawFrames
    .map((f) => (Array.isArray(f) ? decodeFrame(f) : f))
    .filter((f) => f && Array.isArray(f.players) && f.players.length >= 2);
  const perspective = replay?.myIndex === 0 || replay?.myIndex === 1
    ? replay.myIndex : 0;
  const oppIdx = perspective === 0 ? 1 : 0;
  const who = (idx) => (replay?.myIndex === 0 || replay?.myIndex === 1
    ? (idx === perspective ? '你' : '對手') : `玩家${idx + 1}`);
  // 批次51：nameOf 拋錯不弄崩分析頁。
  const cardName = (id) => {
    if (!id || typeof id !== 'string') return '卡片';
    try { const n = nameOf(id); return typeof n === 'string' && n ? n : id; }
    catch { return id; }
  };
  const empty = {
    moments: [], series: [],
    summary: {
      totalFrames: 0, turns: 0, winner: replay?.winner ?? null, perspective,
      maxDeficit: 0, comeback: false, momentCount: 0,
      text: '這場重播資料不足，無法逐手分析。',
    },
  };
  if (!frames.length) return empty;

  const moments = [];
  const series = [];
  const T = REPLAY_ANALYSIS_THRESHOLDS;
  let firstBloodDone = false;
  let lethalMarkedFor = new Set(); // 每位玩家斬殺線只標第一次進入
  let maxDeficit = 0; // 視角玩家生命落後的最大值
  let minAdvantage = 0;
  let prevAdvantage = boardAdvantage(frames[0], perspective);

  const push = (frameIndex, frame, kind, title, detail, advice, severity) => {
    moments.push({
      frameIndex,
      turnNumber: frame.turnNumber,
      kind,
      icon: REPLAY_ANALYSIS_KINDS[kind]?.icon || '•',
      title, detail, advice, severity,
    });
  };

  frames.forEach((frame, i) => {
    const advantage = boardAdvantage(frame, perspective);
    series.push({
      frameIndex: i,
      turnNumber: frame.turnNumber,
      advantage,
      myLife: frame.players[perspective].life,
      oppLife: frame.players[oppIdx].life,
    });
    const lifeDeficit = frame.players[oppIdx].life - frame.players[perspective].life;
    if (lifeDeficit > maxDeficit) maxDeficit = lifeDeficit;
    if (advantage < minAdvantage) minAdvantage = advantage;
    if (i === 0) { prevAdvantage = advantage; return; }
    const prev = frames[i - 1];

    // 生命變化（首次傷害另外標記；一次掉 2 以上加重）
    for (const idx of [0, 1]) {
      const delta = frame.players[idx].life - prev.players[idx].life;
      if (delta < 0) {
        const mine = idx === perspective;
        if (!firstBloodDone) {
          firstBloodDone = true;
          push(i, frame, 'first-blood',
            `第 ${frame.turnNumber} 回合・首次生命傷害`,
            `${who(idx)} 生命 ${prev.players[idx].life} → ${frame.players[idx].life}`,
            mine
              ? '先被打中生命不用慌，但要開始算攔截：留一隻能攔截的精靈或 Flash 核心，別讓對手每回合免費打臉。'
              : '先搶到生命領先是好事，之後的交換可以更主動，逼對手用攔截者換你的攻擊者。',
            3);
        } else if (delta <= -2 || frame.players[idx].life <= 1) {
          push(i, frame, 'life-change',
            `第 ${frame.turnNumber} 回合・${who(idx)} 生命大損`,
            `${who(idx)} 生命 ${prev.players[idx].life} → ${frame.players[idx].life}`,
            mine
              ? '生命被一次打掉一大截，通常是攔截者不夠或 Flash 核心花光了。下一回合優先鋪攔截牆、留核心給 Flash。'
              : '對手生命進入危險區，之後每隻能攻擊的精靈都是威脅；注意對手的爆發卡與 Flash 反擊。',
            frame.players[idx].life <= 1 ? 5 : 4);
        }
      } else if (delta > 0 && idx === perspective) {
        push(i, frame, 'life-change',
          `第 ${frame.turnNumber} 回合・你的生命回復`,
          `你的生命 ${prev.players[idx].life} → ${frame.players[idx].life}`,
          '生命回復把斬殺線往後推了，之後可以更安心地用生命換場面優勢。',
          2);
      }
      // 斬殺線：生命降到 2 以下第一次標記
      if (frame.players[idx].life <= T.lethalLife
        && prev.players[idx].life > T.lethalLife
        && !lethalMarkedFor.has(idx)
        && frame.winner === null) {
        lethalMarkedFor.add(idx);
        push(i, frame, 'lethal-setup',
          `第 ${frame.turnNumber} 回合・${who(idx)} 進入斬殺線`,
          `${who(idx)} 生命只剩 ${frame.players[idx].life}`,
          idx === perspective
            ? '你只剩 ' + frame.players[idx].life + ' 生命：每個攔截決定都要算清楚，寧可犧牲精靈也別再掉生命，同時找反擊斬殺的機會。'
            : '對手只剩 ' + frame.players[idx].life + ' 生命：保留能攻擊的精靈與增傷手段，別把攻擊者拿去做無謂交換。',
          4);
      }
    }

    // 大型精靈登場：新 uid 且 BP 達門檻（召喚/煌臨/合體都算登場）
    for (const idx of [0, 1]) {
      const before = fieldUids(prev.players[idx]);
      for (const c of frame.players[idx].field) {
        if (c.uid && !before.has(c.uid) && Number.isFinite(c.bp) && c.bp >= T.bigBp) {
          push(i, frame, 'big-summon',
            `第 ${frame.turnNumber} 回合・${who(idx)} 大型精靈登場`,
            `${cardName(c.cardId)}（BP ${c.bp}）進入場上`,
            idx === perspective
              ? '大型精靈是你的勝負手：攻擊前先想對手可能的解場與攔截，必要時留 Flash 核心保護它。'
              : '對手的大型精靈登場了：優先找解場或用多隻精靈交換，不要讓它每回合免費攻擊；攔截時算好 BP 差。',
            4);
        }
      }
      // 清場：場上卡一格消失 2 張以上，或被清到 0（原本至少 2 張）
      const after = fieldUids(frame.players[idx]);
      const gone = [...before].filter((uid) => !after.has(uid));
      const wipedToZero = frame.players[idx].field.length === 0 && prev.players[idx].field.length >= 2;
      if (gone.length >= T.wipeCount || wipedToZero) {
        push(i, frame, 'board-wipe',
          `第 ${frame.turnNumber} 回合・${who(idx)} 場面被清`,
          `${who(idx)} 場上 ${prev.players[idx].field.length} → ${frame.players[idx].field.length} 張`,
          idx === perspective
            ? '場面被一次清掉很傷：之後鋪場分兩波，不要把手牌精靈一次全下，留一波在清場後重建。'
            : '對手場面被清正是進攻窗口：趁對手重建前主動攻擊壓生命，但留意對手的爆發卡埋伏。',
          4);
      }
    }

    // 場面逆轉：優勢分單格大幅擺盪且方向翻轉（或擺盪量達門檻）
    const swing = advantage - prevAdvantage;
    if (Math.abs(swing) >= T.swingBp * 2
      && Math.sign(advantage) !== Math.sign(prevAdvantage)
      && prevAdvantage !== 0) {
      push(i, frame, 'swing',
        `第 ${frame.turnNumber} 回合・場面逆轉`,
        `盤面優勢${swing > 0 ? '轉向你' : '轉向對手'}（優勢分 ${prevAdvantage} → ${advantage}）`,
        swing > 0
          ? '這一手把場面翻回來了：之後穩住交換節奏，不要為了貪攻把優勢又送回去。'
          : '場面在這一手翻向對手：先止血（攔截/解場），不要急著反打，先把場面差距縮小。',
        5);
    }
    prevAdvantage = advantage;
  });

  // 對局結束＋逆轉勝判定：贏家曾生命落後 3 以上或優勢分深跌後翻盤
  const last = frames[frames.length - 1];
  const winner = replay?.winner === 0 || replay?.winner === 1
    ? replay.winner : last.winner;
  const perspectiveWon = winner === perspective;
  const comeback = perspectiveWon && (maxDeficit >= 3 || minAdvantage <= -9000);
  if (winner === 0 || winner === 1) {
    push(frames.length - 1, last, 'game-end',
      `第 ${last.turnNumber} 回合・對局結束`,
      `${who(winner)} 獲勝（最終生命 ${last.players[perspective].life} : ${last.players[oppIdx].life}）`,
      comeback
        ? `這是一場逆轉勝：你曾落後 ${maxDeficit} 點生命還能翻回來。回看上面標記的轉折，記住翻盤的那一手是怎麼來的。`
        : perspectiveWon
          ? '順利拿下。回看關鍵轉折，確認領先是怎麼建立的，下次用同樣節奏複製。'
          : '這場輸了。從第一個關鍵轉折開始回看：通常勝負在生命首次大損或場面被清的那一手就傾斜了。',
      5);
    if (comeback) {
      moments.push({
        frameIndex: frames.length - 1,
        turnNumber: last.turnNumber,
        kind: 'comeback',
        icon: REPLAY_ANALYSIS_KINDS.comeback.icon,
        title: '逆轉勝',
        detail: `曾落後 ${maxDeficit} 點生命（盤面優勢最低 ${minAdvantage}），最終獲勝`,
        advice: '落後時沒有放棄交換、等到翻盤點，是這場最值得學的地方。',
        severity: 5,
      });
    }
  }

  // 同一格同類標記去重（例如清場同時觸發多次），保持時間序
  const seen = new Set();
  const deduped = moments.filter((m) => {
    const key = `${m.frameIndex}:${m.kind}:${m.title}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const turns = last.turnNumber;
  const summaryText = winner === null || winner === undefined
    ? `共 ${frames.length} 步、${turns} 回合，標記 ${deduped.length} 個關鍵轉折。`
    : `${who(winner)} 獲勝，共 ${turns} 回合，標記 ${deduped.length} 個關鍵轉折`
      + `${comeback ? `，其中包含落後 ${maxDeficit} 生命的逆轉` : ''}。`
      + '點下方轉折可跳到該步重播。';
  return {
    moments: deduped,
    series,
    summary: {
      totalFrames: frames.length,
      turns,
      winner: winner ?? null,
      perspective,
      maxDeficit,
      comeback,
      momentCount: deduped.length,
      text: summaryText,
    },
  };
}

function escAnalysisHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

/**
 * 分析面板 HTML（純字串，statsUI 注入重播檢視器）。
 * 每個轉折是按鈕（data-replay-jump=frameIndex），呼叫端綁點擊跳格。
 * currentFrameIndex 對應的轉折會標示「目前這步」。
 */
export function replayAnalysisHtml(analysis, { currentFrameIndex = null } = {}) {
  if (!analysis?.summary) return '';
  const { moments, summary } = analysis;
  const items = moments.map((m) => `
    <li class="replay-moment${m.frameIndex === currentFrameIndex ? ' replay-moment--current' : ''}">
      <button type="button" class="replay-moment-btn" data-replay-jump="${m.frameIndex}"
        aria-label="跳到第 ${m.frameIndex + 1} 步：${escAnalysisHtml(m.title)}">
        <span class="replay-moment-icon" aria-hidden="true">${m.icon}</span>
        <span class="replay-moment-body">
          <strong>${escAnalysisHtml(m.title)}</strong>
          <small>${escAnalysisHtml(m.detail)}</small>
          <small class="replay-moment-advice">💡 ${escAnalysisHtml(m.advice)}</small>
        </span>
        <span class="replay-moment-step">第 ${m.frameIndex + 1} 步</span>
      </button>
    </li>`).join('');
  return `<div class="replay-analysis" data-replay-analysis>
    <h5>🔍 逐手分析・關鍵轉折</h5>
    <p class="hint-small">${escAnalysisHtml(summary.text)}分析只依重播盤面（生命/場上 BP/張數）判定，手牌內容未記錄、不猜當時手牌。</p>
    ${moments.length
      ? `<ul class="replay-moments">${items}</ul>`
      : '<p class="hint-small">這場沒有偵測到明顯轉折（生命與場面變化平緩）。</p>'}
  </div>`;
}
