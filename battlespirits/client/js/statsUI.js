// 「戰績」分頁：本機對戰紀錄統計＋勝率圖表＋對戰重播＋帳號雲端備份。
// 資料預設只存在這台裝置的 localStorage（戰績 bs_match_records_v1、
// 重播 bs_match_replays_v1）；使用者主動用同步碼備份時，暱稱/戰績摘要/
// 每日挑戰/段位分/卡片收藏才上傳（重播不上傳）。清除按鈕刪本機資料，雲端副本還在，
// 下次下載合併會回來（無刪除傳播，文案有說明）。
// 重播只保留最近 MAX_REPLAYS 場（容量淘汰只刪重播、不影響戰績），
// 舊紀錄／已被淘汰的場次顯示「無重播」。
import {
  loadMatchRecords, clearMatchRecords, computeMatchStats, formatWinRate,
  addMatchRecord,
  MATCH_MODES, MATCH_MODE_LABELS, AI_DIFFICULTY_LABELS, MAX_MATCH_RECORDS,
} from './matchRecords.js';
import {
  loadReplay, replayIdSet, clearReplays, decodeFrame, describeLogEntry,
  saveReplay, encodeReplayCode, decodeReplayCode, friendlyReplayImportError,
  MAX_REPLAYS,
} from './replay.js';
import {
  loadRank, clearRank, rankTierFor, RANK_TIERS, RANK_WIN_POINTS, RANK_LOSS_POINTS,
} from '../../shared/engine/rank.js';
import {
  dateKeyOf, loadDailyRecords, clearDailyRecords, dailySummary, DAILY_DIFFICULTY_LABELS,
} from './dailyChallenge.js';
import { deckStore } from './deckStore.js';
import { savedOrDefaultServerUrl } from './serverUrl.js';
import { generateSyncCode, validateSyncCode, uploadAccount, downloadAccount } from './deckSyncClient.js';
import { loadNickname, saveNickname, exportProfilePayload, mergeRemoteProfile, loadFavoriteCardIdSet } from './profile.js';
import {
  recordSeasonRating, seasonSummary, seasonSettlementText,
  acknowledgeSeasonSettlement, clearSeason, loadSeasonState, seasonRewardTotals,
} from './season.js';
import {
  computeAchievements, loadSeenAchievements, newlyUnlockedIds,
  markAchievementsSeen, clearSeenAchievements,
} from './achievements.js';
import { colorLabel, loadAccessibility } from './accessibility.js';
import { recordsToCsv, monthlyReport, monthlyReportSvg, downloadTextFile, recordsCsvFilename, monthlyReportFilename } from './statsExport.js';
import { analyzeReplay, replayAnalysisHtml } from './replayAnalysis.js';
import { loadStoryProgress, storyClearedCount, storyTitles } from './story.js';
import { loadOwnedIds } from './collection.js'; // 批次23：個人名片收藏數
import { replayCopyFeedback, REPLAY_COPY_FEEDBACK_MS } from './batch73Ux.js'; // 批次83 回放複製回饋
import {
  computeWeeklyProgress, rolloverWeeklyPass, weeklyPassSectionHtml,
  equipWeeklyReward, weeklyBestPoints,
} from './weeklyPass.js';
import { loadWeeklyEventRecords } from './weeklyEvent.js'; // 批次20：活動成就指標來源
import { loadFriends } from './friends.js'; // 批次21：本機排行榜好友名單
import { statsGuide } from './batch57Ux.js'; // 批次57 戰績總覽引導
import { achievementGuideArgs } from './batch58Ux.js'; // 批次58 成就接線補完
import { weeklyPassGuide, seasonGuide } from './batch59Ux.js'; // 批次59 每週/賽季引導
import { leaderboardGuide } from './batch60Ux.js'; // 批次60 排行榜引導
import { replayGuide } from './batch62Ux.js'; // 批次62 回放引導
import { cloudSyncGuide, nicknameFriendGuide } from './batch64Ux.js'; // 批次64 同步/暱稱引導
import { crossDeviceSyncGuide, deviceLabel } from './batch65Ux.js'; // 批次65 跨裝置同步提示
import { achievementGuide, dailyStreakGuide } from './batch67Ux.js'; // 批次67 成就/每日連勝引導
import { rankGuide } from './batch68Ux.js'; // 批次68 段位下一步引導
import { weekDaysLeft } from './weeklyPass.js';
import {
  buildLocalLeaderboard, // 批次21：本機排行榜排序
  loadOrCreateLeaderboardPlayerId, buildLeaderboardSubmitPayload, buildRecentRankedSummary,
  buildGlobalLeaderboardRows, leaderboardPlayerIdHash, submitGlobalLeaderboard,
  LEADERBOARD_FIRST_SUBMIT_MAX_RATING, LEADERBOARD_MAX_RATING_GAIN,
  GLOBAL_LEADERBOARD_LIMIT,
} from './leaderboard.js'; // 批次22：全域排行榜（伺服器榮譽榜）

const escHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

function formatDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function resultText(r) {
  if (r.mode === 'hotseat') return `玩家${r.winnerIndex + 1} 勝`;
  const base = r.result === 'win' ? '🏆 勝' : '敗';
  if (r.endReason === 'opponent-left') return `${base}（對手離開）`;
  if (r.endReason === 'left') return `${base}（中途離開）`;
  if (r.endReason === 'surrender') return r.result === 'win' ? `${base}（對手投降）` : `${base}（投降）`;
  return base;
}

function bucketRow(label, b, extra = '') {
  return `<tr>
    <td class="stats-name">${escHtml(label)}${extra}</td>
    <td>${b.games}</td><td>${b.wins}</td><td>${b.losses}</td>
    <td>${formatWinRate(b.winRate)}</td>
  </tr>`;
}

// ---- 對局數據分析圖表（批次9）：純 CSS 橫條（inline style 寬度），不引外部庫 ----
// 每列：標籤｜勝率條（寬度=勝率，50% 處有刻度）｜勝率%（勝-敗/場次）。
// 場次 <5 標「樣本少」提醒不要過度解讀。
const COLOR_BAR_HEX = {
  white: '#d8d8d8', red: '#e5484d', yellow: '#f5c542',
  blue: '#3e8ef7', green: '#46a758', purple: '#9e6bd8',
};
function winRateBarRow(label, b, hex = '#4f9cf9') {
  const pct = b.winRate === null ? 0 : Math.round(b.winRate * 100);
  return `<div style="display:flex;align-items:center;gap:8px;margin:5px 0;font-size:13px">
    <span style="flex:0 0 34%;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escHtml(label)}">${escHtml(label)}</span>
    <span style="flex:1 1 auto;position:relative;height:14px;border-radius:7px;background:rgba(127,127,127,.22);overflow:hidden" role="img" aria-label="${escHtml(label)} 勝率 ${formatWinRate(b.winRate)}，${b.wins} 勝 ${b.losses} 敗">
      <span style="display:block;height:100%;width:${pct}%;background:${hex};border-radius:7px"></span>
      <span style="position:absolute;left:50%;top:0;bottom:0;width:1px;background:rgba(0,0,0,.35)"></span>
    </span>
    <span style="flex:0 0 auto;min-width:118px;text-align:right">${formatWinRate(b.winRate)}（${b.wins}勝${b.losses}敗/${b.games}場）${b.games < 5 ? ' <span class="hint-small">樣本少</span>' : ''}</span>
  </div>`;
}

function analysisSectionHtml(s) {
  const deckRows = s.byDeck.slice(0, 10).map((b) => winRateBarRow(
    `${b.kind === 'starter' ? '預組・' : b.kind === 'own' ? '自組・' : ''}${b.name}`, b,
  )).join('');
  const colorRows = s.byOpponentColor.map((b) =>
    winRateBarRow(`對手${colorLabel(b.color, { colorblind: loadAccessibility().colorblind })}色`, b, COLOR_BAR_HEX[b.color])).join('');
  const firstRows = [
    winRateBarRow('先攻', s.byFirstSecond.first, '#f5c542'),
    winRateBarRow('後攻', s.byFirstSecond.second, '#9e6bd8'),
  ].join('');
  const unknownNotes = [
    s.unknownOpponentColorGames ? `對手顏色未知 ${s.unknownOpponentColorGames} 場（舊紀錄或對手未結束離開）` : '',
    s.unknownFirstSecondGames ? `先後攻未知 ${s.unknownFirstSecondGames} 場（舊紀錄）` : '',
  ].filter(Boolean).join('；');
  return `<div class="stats-analysis">
    <h4>📈 對局數據分析（勝率圖表）</h4>
    <p class="hint-small">橫條長度＝勝率，中間刻度是 50%。只算你的勝負視角（本機雙人不計入對手顏色/先後攻）。</p>
    <h5 style="margin:12px 0 4px">依牌組／預組${s.byDeck.length > 10 ? `（顯示場次前 10，共 ${s.byDeck.length} 副）` : ''}</h5>
    ${deckRows || '<p class="hint-small">尚無牌組戰績。</p>'}
    <h5 style="margin:12px 0 4px">依對手顏色（對手牌組主色）</h5>
    ${colorRows || '<p class="hint-small">尚無對手顏色資料（新對局結束後會自動記錄）。</p>'}
    <h5 style="margin:12px 0 4px">依先攻／後攻</h5>
    ${firstRows}
    ${unknownNotes ? `<p class="hint-small">${unknownNotes}，未計入上方圖表。</p>` : ''}
  </div>`;
}

const REPLAY_SPEEDS = [0.5, 1, 2, 4];

export function initStatsTab({ db = null } = {}) {
  const root = document.getElementById('tab-stats');
  if (!root) return { render: () => {} };

  // 重播播放狀態（切分頁重繪時保留位置、停止播放）
  let openReplay = null;
  let openReplayAnalysis = null; // 逐手分析快取（同一場重播只算一次）
  let frameIdx = 0;
  let playTimer = null;
  let playSpeed = 1;

  const nameOf = (cardId) => {
    if (!cardId) return '';
    try {
      const c = db?.hasCard(cardId) ? db.getCard(cardId) : null;
      return (c ? (c.nameZh || c.name) : null) || cardId;
    } catch {
      return cardId; // 完整卡池未載入等情況：先顯示 cardId，不崩潰
    }
  };

  function stopPlaying() {
    if (playTimer !== null) clearInterval(playTimer);
    playTimer = null;
  }

  function playerLabel(replay, idx) {
    if (replay.myIndex === 0 || replay.myIndex === 1) {
      return idx === replay.myIndex ? '你' : '對手';
    }
    return `玩家${idx + 1}`;
  }

  function replayPlayerHtml(replay, frame, idx) {
    const p = frame.players[idx];
    const deckName = replay.deckNames?.[idx];
    const cards = p.field.map((c) => `<div class="replay-card${c.exhausted ? ' replay-card--exhausted' : ''}">
        <span class="replay-card-name">${escHtml(nameOf(c.cardId))}</span>
        <span class="replay-card-meta">${c.bp !== null ? `BP ${c.bp}` : ''}・核心 ${c.cores}${c.exhausted ? '・疲勞' : ''}${c.awakened ? '・已轉醒' : ''}${c.kourined ? '・已煌臨' : ''}</span>
        ${c.bravedCardIds.length ? `<span class="replay-card-meta">合體：${c.bravedCardIds.map((id) => escHtml(nameOf(id))).join('、')}</span>` : ''}
      </div>`).join('') || '<p class="hint-small">（場上沒有卡片）</p>';
    return `<div class="replay-player${frame.activePlayerIndex === idx ? ' replay-player--active' : ''}">
      <div class="replay-player-head">
        <strong>${playerLabel(replay, idx)}</strong>${deckName ? `・${escHtml(deckName)}` : ''}
        <span>生命 ${p.life}・儲備 ${p.reserve}・棄核 ${p.coreTrash}・手牌 ${p.handCount} 張・牌庫 ${p.deckCount} 張・爆發區 ${p.burstZoneCount} 張</span>
      </div>
      <div class="replay-field">${cards}</div>
    </div>`;
  }

  function renderViewer(scroll = false) {
    const box = root.querySelector('#replay-viewer');
    if (!box) return;
    if (!openReplay) { box.innerHTML = ''; return; }
    const total = openReplay.frames.length;
    if (!openReplayAnalysis || openReplayAnalysis._replayId !== openReplay.id
      || openReplayAnalysis._frameCount !== total) {
      openReplayAnalysis = analyzeReplay(openReplay, { nameOf });
      openReplayAnalysis._replayId = openReplay.id;
      openReplayAnalysis._frameCount = total;
    }
    frameIdx = Math.min(Math.max(0, frameIdx), total - 1);
    const frame = decodeFrame(openReplay.frames[frameIdx]);
    if (!frame) { box.innerHTML = '<p class="hint-small">這場重播資料已損壞，無法播放。</p>'; return; }

    // uid→卡名對照：本格＋前一格（被破壞的卡只在前一格場上）
    const uidNames = new Map();
    for (const f of [openReplay.frames[frameIdx - 1], openReplay.frames[frameIdx]]) {
      const decoded = f ? decodeFrame(f) : null;
      for (const p of decoded?.players || []) {
        for (const c of p.field) if (c.uid) uidNames.set(c.uid, nameOf(c.cardId));
      }
    }
    const uidName = (uid) => uidNames.get(uid) || null;
    const bottomIdx = openReplay.myIndex === 1 ? 1 : 0;
    const topIdx = bottomIdx === 0 ? 1 : 0;
    const isLast = frameIdx === total - 1;
    const logLines = frame.log
      .map((e) => describeLogEntry(e, { nameOf, uidName, myIndex: openReplay.myIndex }))
      .filter(Boolean);

    box.innerHTML = `
      <div class="replay-wrap">
        <div class="replay-head">
          <h4>▶ 重播：${MATCH_MODE_LABELS[openReplay.mode] || ''}・${formatDate(openReplay.finishedAt)}</h4>
          <span class="replay-head-actions">
            <button id="replay-export-code" type="button" class="replay-btn replay-btn--small" aria-live="polite">🔗 複製分享代碼</button>
            <button id="replay-close" type="button" class="replay-btn replay-btn--small">✕ 關閉重播</button>
          </span>
        </div>
        <p class="hint-small">${escHtml(openReplay.deckNames?.[bottomIdx] || playerLabel(openReplay, bottomIdx))}
          vs ${escHtml(openReplay.deckNames?.[topIdx] || playerLabel(openReplay, topIdx))}
          ・結果：${playerLabel(openReplay, openReplay.winner)} 獲勝${openReplay.endReason === 'opponent-left' ? '（對手離開棄權）' : ''}
          ${openReplay.partial ? '・⚠️ 斷線重連接回的對局，事件可能缺漏' : ''}</p>
        <p class="hint-small batch62-guide">${escHtml(replayGuide({ hasOpen: true, frameIdx, total, playing: playTimer !== null }))}</p>
        <div class="replay-status">第 ${frame.turnNumber} 回合・${frame.stepLabel}・輪到 ${playerLabel(openReplay, frame.activePlayerIndex)}
          ${frame.pendingAttack ? `・⚔️ ${escHtml(uidName(frame.pendingAttack.attackerUid) || '攻擊者')} 攻擊中${frame.pendingAttack.blockerUid ? `，${escHtml(uidName(frame.pendingAttack.blockerUid) || '攔截者')} 攔截` : ''}` : ''}
          ${frame.winner !== null ? `・🏆 ${playerLabel(openReplay, frame.winner)} 獲勝` : (isLast && openReplay.endReason === 'opponent-left' ? '・對手在此離開' : '')}
        </div>
        ${replayPlayerHtml(openReplay, frame, topIdx)}
        ${replayPlayerHtml(openReplay, frame, bottomIdx)}
        <div class="replay-log">${logLines.length
          ? logLines.map((l) => `<div>${escHtml(l)}</div>`).join('')
          : '<div class="hint-small">（這一步沒有事件）</div>'}</div>
        ${replayAnalysisHtml(openReplayAnalysis, { currentFrameIndex: frameIdx })}
        <div class="replay-controls">
          <button id="replay-prev" type="button" class="replay-btn" ${frameIdx === 0 ? 'disabled' : ''}>⏮ 上一步</button>
          <button id="replay-play" type="button" class="replay-btn">${playTimer !== null ? '⏸ 暫停' : '▶ 播放'}</button>
          <button id="replay-next" type="button" class="replay-btn" ${isLast ? 'disabled' : ''}>下一步 ⏭</button>
          <label class="replay-speed">速度
            <select id="replay-speed">${REPLAY_SPEEDS.map((s) => `<option value="${s}" ${s === playSpeed ? 'selected' : ''}>${s}×</option>`).join('')}</select>
          </label>
        </div>
        <div class="replay-progress">
          <input id="replay-slider" type="range" min="0" max="${total - 1}" step="1" value="${frameIdx}" aria-label="重播進度" />
          <span id="replay-step-label">第 ${frameIdx + 1} / ${total} 步</span>
        </div>
      </div>`;

    const goTo = (idx) => { frameIdx = idx; renderViewer(); };
    box.querySelectorAll('[data-replay-jump]').forEach((btn) => {
      btn.onclick = () => { stopPlaying(); goTo(Number(btn.dataset.replayJump) || 0); };
    });
    box.querySelector('#replay-export-code').onclick = async (e) => {
      const btn = e.currentTarget;
      // 批次83：一鍵複製回饋——狀態文案集中管理、成功高亮、
      // 3.5 秒後還原；剪貼簿不可用與失敗也給明確下一步。
      const showFeedback = (state, len = 0) => {
        const fb = replayCopyFeedback(state, len);
        btn.textContent = fb.label;
        btn.disabled = fb.disabled;
        btn.title = fb.announce;
        btn.classList.toggle('replay-copy--done', state === 'copied');
        if (state !== 'copying') {
          setTimeout(() => {
            if (!btn.isConnected) return; // 已重繪/關閉就不動新節點
            const idle = replayCopyFeedback('idle');
            btn.textContent = idle.label;
            btn.title = '';
            btn.classList.remove('replay-copy--done');
          }, REPLAY_COPY_FEEDBACK_MS);
        }
      };
      showFeedback('copying');
      try {
        const code = await encodeReplayCode(openReplay);
        try {
          await navigator.clipboard.writeText(code);
          showFeedback('copied', code.length);
        } catch {
          prompt('複製這串重播分享代碼（很長屬正常，整串貼給朋友匯入）：', code);
          showFeedback('manual', code.length);
        }
      } catch (err) {
        alert('產生分享代碼失敗：' + friendlyReplayImportError(err));
        showFeedback('failed');
      }
    };
    box.querySelector('#replay-close').onclick = () => {
      stopPlaying();
      openReplay = null;
      openReplayAnalysis = null;
      renderViewer();
    };
    box.querySelector('#replay-prev').onclick = () => { stopPlaying(); goTo(frameIdx - 1); };
    box.querySelector('#replay-next').onclick = () => { stopPlaying(); goTo(frameIdx + 1); };
    // 拖曳中只更新步數標籤（整區重繪會換掉 slider 元素、打斷拖曳），放開才跳格
    box.querySelector('#replay-slider').oninput = (e) => {
      const label = box.querySelector('#replay-step-label');
      if (label) label.textContent = `第 ${Number(e.target.value) + 1} / ${total} 步`;
    };
    box.querySelector('#replay-slider').onchange = (e) => {
      stopPlaying();
      goTo(Number(e.target.value));
    };
    box.querySelector('#replay-speed').onchange = (e) => {
      playSpeed = Number(e.target.value) || 1;
      if (playTimer !== null) { stopPlaying(); startPlaying(); }
    };
    box.querySelector('#replay-play').onclick = () => {
      if (playTimer !== null) { stopPlaying(); renderViewer(); } else startPlaying();
    };
    if (scroll) box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function startPlaying() {
    stopPlaying();
    if (!openReplay) return;
    if (frameIdx >= openReplay.frames.length - 1) frameIdx = 0; // 播完再按播放＝重頭
    playTimer = setInterval(() => {
      if (!openReplay || frameIdx >= openReplay.frames.length - 1) {
        stopPlaying();
        renderViewer();
        return;
      }
      frameIdx++;
      renderViewer();
    }, Math.round(1100 / playSpeed));
    renderViewer();
  }

  // 段位區塊（批次8）：本機段位分/段位/進度條/各段位門檻。
  function rankSectionHtml() {
    const rank = loadRank();
    const tier = rankTierFor(rank.rating);
    const ladder = RANK_TIERS.map((t) => `<span class="rank-ladder-step${t.id === tier.id ? ' rank-ladder-step--current' : ''}">${t.icon} ${t.label} ${t.min}+</span>`).join('');
    return `<div class="rank-stats">
      <h4>🏅 段位（隨機配對排位）</h4>
      <div class="rank-stats-row">
        <span class="rank-current">${tier.icon} ${tier.label}・${rank.rating} 分</span>
        <span class="hint-small">排位 ${rank.wins} 勝 ${rank.losses} 敗${tier.next ? `・距${tier.next.label}還差 ${tier.pointsToNext} 分` : '・已達最高段位'}</span>
      </div>
      <div class="rank-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(tier.progress * 100)}" aria-label="段位進度">
        <div class="rank-progress-bar" style="width:${Math.round(tier.progress * 100)}%"></div>
      </div>
      <div class="rank-ladder">${ladder}</div>
      <p class="hint-small batch68-guide" aria-live="polite">${escHtml(rankGuide({ wins: rank.wins, losses: rank.losses, tierLabel: tier.label, nextLabel: tier.next?.label || '', pointsToNext: tier.pointsToNext, pointsAboveFloor: rank.rating - tier.min, canDrop: tier.index > 0, winPoints: RANK_WIN_POINTS, lossPoints: RANK_LOSS_POINTS }))}</p>
      <p class="hint-small">隨機對戰勝 +${RANK_WIN_POINTS} 分、敗 -${RANK_LOSS_POINTS} 分（下限 0）；配對優先找接近分數的對手，等越久範圍越寬。房號房、再戰、單機與教學不計分。段位分會隨下方同步碼雲端備份：換裝置輸入同一組同步碼下載還原即可接續（合併以較新的段位整包為準，敗場扣分也會同步；兩台同時打排位再同步，後同步者勝）。</p>
      ${seasonSectionHtml(rank.rating)}
    </div>`;
  }

  // 本機排行榜（批次21）：自己＋好友依段位分排序。無伺服器全域榜，
  // 全是本機資料：自己的段位/排位勝敗、好友名單與「與你的對戰」
  // 勝敗、好友最近一次對戰時記錄到的段位（未知顯示未知、排後面）。
  function leaderboardSectionHtml(records) {
    const rank = loadRank();
    const board = buildLocalLeaderboard({
      self: { name: loadNickname().name || '你', rating: rank.rating, wins: rank.wins, losses: rank.losses },
      friends: loadFriends(),
      records,
    });
    const rows = board.rows.map((r) => `<tr class="${r.isSelf ? 'leaderboard-row--self' : ''}">
        <td>${r.rank === 1 ? '🥇' : r.rank === 2 ? '🥈' : r.rank === 3 ? '🥉' : r.rank}</td>
        <td class="stats-name">${escHtml(r.name)}${r.isSelf ? ' <span class="leaderboard-self-tag">你・第 ' + r.rank + ' 名</span>' : ''}</td>
        <td>${r.tier ? `${r.tier.icon} ${r.tier.label}・${r.rating} 分` : '<span class="hint-small">段位未知</span>'}</td>
        <td>${r.wins}</td>
        <td>${r.winRate === null ? '—' : formatWinRate(r.winRate)}</td>
        <td class="hint-small">${r.isSelf ? `排位 ${r.wins} 勝 ${r.losses} 敗` : (r.games ? `對你 ${r.wins} 勝 ${r.losses} 敗（共 ${r.games} 場）` : '尚無對戰紀錄')}</td>
      </tr>`).join('');
    return `<div class="leaderboard-stats">
      <h4>🏆 本機排行榜（你與好友・依段位分排序）</h4>
      <p class="hint-small batch60-guide">${escHtml(leaderboardGuide({ localRows: board.rows, globalRows: globalBoard?.rows ?? null, selfRank: globalBoard?.selfRank ?? null, submitted: !!globalBoard }))}</p>
      <p class="hint-small">這是本機榜、不是伺服器全域榜：只用這台裝置的資料。你的段位與勝場是排位成績；好友勝場/勝率只計「與你的對戰紀錄」，好友段位是最近一次對戰時記錄到的分數（沒記錄到顯示未知、排在已知段位之後）。</p>
      ${board.friendCount === 0
        ? '<p class="hint-small">還沒有好友——點上方「👥 好友」用好友碼加朋友，打過對戰後這裡就會出現你們的段位排名。</p>'
        : ''}
      <div class="stats-table-wrap"><table class="stats-table leaderboard-table">
        <thead><tr><th>名次</th><th>玩家</th><th>段位</th><th>勝場</th><th>勝率</th><th>備註</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
    </div>
    <div id="global-leaderboard">${globalLeaderboardSectionHtml()}</div>`;
  }

  // 全域排行榜（批次22）：伺服器榮譽榜。只有使用者主動按按鈕才
  // 上報（暱稱/段位分/排位勝敗＋本機隨機 playerId），不自動上報。
  // 誠實限制寫在文案：段位分本機保存、伺服器無法驗證真偽，上報值
  // 可偽造；防洗分靠限流＋首次上報上限＋單次上漲上限夾值；免費
  // 平台重啟/重新部署可能清空。狀態保留在 closure，切分頁重繪不消失。
  let globalBoard = null; // { rows, selfRank, total, rank, clamped, requestedRating, entry, evicted, persisted }
  let globalBoardStatus = '';
  let globalBoardBusy = false;

  function globalLeaderboardSectionHtml() {
    const rows = globalBoard?.rows?.map((r) => `<tr class="${r.isSelf ? 'leaderboard-row--self' : ''}">
        <td>${r.rank === 1 ? '🥇' : r.rank === 2 ? '🥈' : r.rank === 3 ? '🥉' : r.rank}</td>
        <td class="stats-name">${escHtml(r.name)}${r.isSelf ? ' <span class="leaderboard-self-tag">你・第 ' + r.rank + ' 名</span>' : ''}</td>
        <td>${r.tier.icon} ${r.tier.label}・${r.rating} 分</td>
        <td>${r.wins}</td>
        <td>${r.winRate === null ? '—' : formatWinRate(r.winRate)}</td>
        <td class="hint-small">${r.updatedAt ? formatDate(new Date(r.updatedAt).toISOString()) : '—'}</td>
      </tr>`).join('') || '';
    return `<div class="leaderboard-stats">
      <h4>🌐 全域排行榜（伺服器榮譽榜・前 ${GLOBAL_LEADERBOARD_LIMIT} 名）</h4>
      <p class="hint-small">這是榮譽榜、不是防作弊的權威排名：段位分存在你的裝置本機，伺服器無法驗證真偽，上報值理論上可偽造。防洗分只能減緩：上報有限流、首次上報上限 ${LEADERBOARD_FIRST_SUBMIT_MAX_RATING} 分、之後單次上漲上限 +${LEADERBOARD_MAX_RATING_GAIN} 分（下降不限；真實分數較高者要分多次上報逐步爬升）。榜單存在伺服器檔案，免費平台重啟或重新部署可能清空；換裝置或清除瀏覽器資料會變成新條目，舊條目留在榜上直到被擠出上限。</p>
      <p class="hint-small">只有按下方按鈕才會上報你的暱稱、段位分與排位勝敗（附一組本機隨機 ID 認你的條目，不要分享這組 ID），不會自動上報。</p>
      <div class="deck-sync-row">
        <button id="global-leaderboard-submit" type="button" ${globalBoardBusy ? 'disabled' : ''}>🌐 上報我的段位並看全域榜</button>
      </div>
      <p class="deck-sync-status" id="global-leaderboard-status" aria-live="polite">${escHtml(globalBoardStatus)}</p>
      ${globalBoard
        ? (globalBoard.rows.length
          ? `<div class="stats-table-wrap"><table class="stats-table leaderboard-table">
              <thead><tr><th>名次</th><th>玩家</th><th>段位</th><th>勝場</th><th>勝率</th><th>更新</th></tr></thead>
              <tbody>${rows}</tbody>
            </table></div>
            <p class="hint-small">榜上共 ${globalBoard.total} 位玩家，顯示前 ${Math.min(globalBoard.rows.length, GLOBAL_LEADERBOARD_LIMIT)} 名。</p>`
          : '<p class="hint-small">全域榜目前是空的——你可能是第一位上報的玩家。</p>')
        : '<p class="hint-small">尚未載入全域榜，按上方按鈕上報並查看。</p>'}
    </div>`;
  }

  function refreshGlobalLeaderboardSection() {
    const box = root.querySelector('#global-leaderboard');
    if (box) box.innerHTML = globalLeaderboardSectionHtml();
    wireGlobalLeaderboardSection();
  }

  function wireGlobalLeaderboardSection() {
    const btn = root.querySelector('#global-leaderboard-submit');
    if (!btn) return;
    btn.onclick = async () => {
      const nickname = loadNickname().name;
      if (!nickname) {
        globalBoardStatus = '❌ 請先設定暱稱再上報全域榜（在下方「👤 帳號與雲端戰績」輸入暱稱並儲存）。';
        refreshGlobalLeaderboardSection();
        const input = root.querySelector('#account-nickname');
        input?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        input?.focus();
        return;
      }
      const rank = loadRank();
      const playerId = loadOrCreateLeaderboardPlayerId();
      globalBoardBusy = true;
      globalBoardStatus = '上報段位並載入全域榜中…';
      refreshGlobalLeaderboardSection();
      try {
        const result = await submitGlobalLeaderboard(
          savedOrDefaultServerUrl(),
          buildLeaderboardSubmitPayload({
            playerId, nickname, rating: rank.rating, wins: rank.wins, losses: rank.losses,
            // 批次23 防洗分：附附近期排位摘要供伺服器驗證一致性
            // （只含勝敗/分數變化/時間，不含對手資訊）。
            recent: buildRecentRankedSummary(loadMatchRecords()),
          }),
        );
        const { rows, selfRank } = buildGlobalLeaderboardRows(
          result.entries, leaderboardPlayerIdHash(playerId),
        );
        globalBoard = {
          rows,
          selfRank,
          total: Number(result.total) || rows.length,
          rank: result.rank ?? null,
          clamped: !!result.clamped,
          requestedRating: result.requestedRating,
          entry: result.entry || null,
          evicted: !!result.evicted,
          persisted: result.persisted,
        };
        const notes = [];
        if (globalBoard.evicted) {
          notes.push('⚠️ 榜單已滿，你的分數未擠進保留上限，這次上報未留在榜上（提高段位後再上報）。');
        } else if (globalBoard.rank) {
          notes.push(`✅ 已上報：${globalBoard.entry ? `${globalBoard.entry.rating} 分` : ''}，目前全域第 ${globalBoard.rank} 名${selfRank ? '' : `（未進前 ${GLOBAL_LEADERBOARD_LIMIT} 名顯示範圍）`}。`);
        } else {
          notes.push('✅ 已上報，全域榜已更新。');
        }
        if (globalBoard.clamped) {
          notes.push(`你的本機段位是 ${globalBoard.requestedRating} 分，超過${result.isNew ? `首次上報上限 ${LEADERBOARD_FIRST_SUBMIT_MAX_RATING} 分` : `單次上漲上限 +${LEADERBOARD_MAX_RATING_GAIN} 分`}，榜上先記 ${globalBoard.entry?.rating} 分；之後再按上報可逐步爬升（有限流，請稍等再按）。`);
        }
        const verification = result.verification;
        if (verification && !verification.ok
          && !(verification.issues || []).every((i) => i === 'recent-missing-legacy')) {
          notes.push(`🛡️ 伺服器一致性驗證未完全通過（採信近期排位 ${verification.recentGames ?? 0} 場）：分數上漲需有近期排位勝場佐證，舊紀錄未標記排位的場次不採信；多打幾場排位後再上報即可逐步爬升。`);
        } else if (verification?.ok) {
          notes.push(`🛡️ 近期排位摘要驗證通過（採信 ${verification.recentGames} 場）。`);
        }
        if (globalBoard.persisted === false) {
          notes.push('⚠️ 伺服器未能寫入檔案，榜單目前只存在記憶體，伺服器重啟後會遺失。');
        }
        globalBoardStatus = notes.join(' ');
      } catch (err) {
        globalBoardStatus = `❌ 上報全域榜失敗：${err.message}`;
      } finally {
        globalBoardBusy = false;
        refreshGlobalLeaderboardSection();
      }
    };
  }

  // 賽季與獎勵（批次10＋批次18 發放/段位牆）：每月結算當月最高段位，
  // 跨月結算時依最高段位發放徽章＋榮譽稱號＋徽章點數（同一賽季只發
  // 一次，見 season.js grants 帳本），歷季最高段位展示在歷史段位牆。
  // recordSeasonRating 冪等：同月更新峰值、跨月自動結算上月並發放。
  function seasonSectionHtml(rating) {
    const { state } = recordSeasonRating({ rating });
    const sum = seasonSummary(state, { rating });
    const wallHtml = sum.historyWall.length
      ? `<div class="season-wall" aria-label="歷史段位牆">${sum.historyWall.map((h) => `
        <div class="season-wall-card season-wall-card--${escHtml(h.tierId)}${h.isBest ? ' season-wall-card--best' : ''}" title="${escHtml(h.rewardDesc)}">
          <span class="season-wall-badge" aria-hidden="true">${h.badge}</span>
          <strong>${escHtml(h.label)}</strong>
          <span>${h.tierIcon} ${escHtml(h.tierLabel)}・最高 ${h.peakRating} 分</span>
          <small>「${escHtml(h.honorTitle)}」＋${h.rewardPoints} 徽章點數${h.isBest ? '・歷季最佳' : ''}</small>
        </div>`).join('')}</div>`
      : '<p class="hint-small">尚無已結算賽季；本月結束後，下個月第一次開啟會結算本月最高段位並發放獎勵，歷季段位會展示在這面歷史段位牆上。</p>';
    return `<div class="season-stats">
      <h5>🗓️ ${escHtml(sum.label)}（剩 ${sum.daysLeft} 天）</h5>
      <p class="hint-small batch59-guide">${escHtml(seasonGuide(sum))}</p>
      ${sum.pending ? `<div class="season-settlement" role="status">
        <span>${escHtml(seasonSettlementText(sum.pending))}</span>
        <button id="season-ack-btn" type="button">知道了</button>
      </div>` : ''}
      <p class="hint-small">本月最高 ${sum.peakTier.icon} ${sum.peakTier.label}（${sum.peakRating} 分），月底結算預計獲得 ${sum.reward.badge} ${escHtml(sum.reward.title)}＋${sum.reward.points} 徽章點數（榮譽稱號「${escHtml(sum.reward.honorTitle)}」）。${sum.nextReward ? `再 ${sum.nextReward.pointsToNext} 分達${sum.nextReward.tier.label}，獎勵升級為 ${sum.nextReward.badge} ${escHtml(sum.nextReward.title)}＋${sum.nextReward.points} 點。` : '已是最高獎勵。'}賽季只結算榮譽，段位分不重置；同一賽季獎勵只發放一次。</p>
      <p class="season-points">🎖️ 累計徽章點數 ${sum.badgePoints} 點・已結算 ${sum.settlements} 季${sum.bestHistory ? `・歷季最佳 ${sum.bestHistory.tierIcon} ${escHtml(sum.bestHistory.tierLabel)}（${sum.bestHistory.peakRating} 分）` : ''}</p>
      <h6 class="season-wall-title">🧱 歷史段位牆</h6>
      ${wallHtml}
    </div>`;
  }

  function wireSeasonSection() {
    root.querySelector('#season-ack-btn')?.addEventListener('click', () => {
      acknowledgeSeasonSettlement();
      render();
    });
  }

  // 成就徽章（批次10）：依戰績/每日挑戰/收藏牌組/收藏卡/段位即時推導。
  let lastAchievements = null;
  function computeAchievementResult(records) {
    return computeAchievements({
      records,
      dailyRecords: loadDailyRecords(),
      deckCount: deckStore.all().length,
      favoriteCount: loadFavoriteCardIdSet().size,
      rating: loadRank().rating,
      storyCleared: storyClearedCount(loadStoryProgress()),
      // 賽季榮譽指標（批次18）：段位區已先 recordSeasonRating 結算/發放，
      // 這裡讀帳本累計即可（歷史隨同步碼還原後帳本自動重建）。
      ...(() => {
        const totals = seasonRewardTotals(loadSeasonState());
        return { seasonSettlements: totals.settlements, seasonBadgePoints: totals.badgePoints };
      })(),
      // 限時活動成就（批次20）：活動每週戰績推導通關週數/單週最佳勝場。
      weeklyEventRecords: loadWeeklyEventRecords(),
    });
  }
  function achievementsSectionHtml(records, precomputed = null) {
    const result = precomputed || computeAchievementResult(records);
    lastAchievements = result.achievements;
    const newly = new Set(newlyUnlockedIds(result.achievements, loadSeenAchievements()));
    const cards = result.achievements.map((a) => `<div class="achievement-card${a.unlocked ? ' achievement-card--unlocked' : ''}" title="${escHtml(a.desc)}">
      <span class="achievement-icon" aria-hidden="true">${a.unlocked ? a.icon : '🔒'}</span>
      <span class="achievement-body">
        <strong>${escHtml(a.title)}${newly.has(a.id) ? ' <span class="achievement-new">新解鎖</span>' : ''}</strong>
        <small>${escHtml(a.desc)}</small>
        <span class="achievement-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(a.progress * 100)}" aria-label="${escHtml(a.title)}進度"><span style="width:${Math.round(a.progress * 100)}%"></span></span>
        <small>${a.unlocked ? '✅ 已解鎖' : `${a.value} / ${a.target} ${a.unit}（還差 ${a.remaining}）`}</small>
      </span>
    </div>`).join('');
    return `<div class="achievements-stats">
      <h4>🏅 成就徽章（已解鎖 ${result.unlockedCount} / ${result.total}）</h4>
      <p class="hint-small batch67-guide" aria-live="polite">${escHtml(achievementGuide({ unlocked: result.unlockedCount, total: result.total, newlyCount: newly.size, nextClosest: result.nextClosest }))}</p>
      <p class="hint-small">依勝場、連勝、每日挑戰、收藏牌組、段位、故事模式通關、賽季結算榮譽與限時活動通關自動解鎖；用同步碼還原戰績後徽章會跟著回來。${result.nextClosest ? `最接近解鎖：${result.nextClosest.icon} ${escHtml(result.nextClosest.title)}（還差 ${result.nextClosest.remaining} ${result.nextClosest.unit}）。` : '全部成就已解鎖！'}</p>
      <div class="achievements-grid">${cards}</div>
      <p><button id="profile-card-download" type="button">🪪 下載個人名片／成就分享圖（PNG）</button></p>
      <p class="hint-small">名片含暱稱、稱號、段位、排位勝率、已解鎖成就、故事進度與收藏數，本機產生圖片、不上傳。</p>
    </div>`;
  }

  function wireAchievementsSection() {
    // 顯示過就標為看過，下次不再標「新解鎖」（成就本身即時推導、不受影響）。
    if (lastAchievements) markAchievementsSeen(lastAchievements);
    const btn = root.querySelector('#profile-card-download');
    if (!btn) return;
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        const { downloadProfileCard } = await import('./profileCardShare.js');
        const rank = loadRank();
        const tier = rankTierFor(rank.rating);
        const progress = loadStoryProgress();
        await downloadProfileCard({
          nickname: loadNickname().name,
          title: storyTitles(progress).current?.title || '',
          rankLabel: `${tier.icon} ${tier.label}`,
          rating: rank.rating, wins: rank.wins, losses: rank.losses,
          achievements: (lastAchievements || [])
            .filter((a) => a.unlocked)
            .map((a) => ({ icon: a.icon, name: a.title, unlocked: true })),
          storyCleared: storyClearedCount(progress), storyTotal: 30,
          collectionCount: loadOwnedIds().size,
        });
      } catch (err) {
        alert('個人名片產生失敗：' + err.message);
      } finally {
        btn.disabled = false;
      }
    };
  }

  // 每週任務與獎勵軌（批次17）：開啟戰績頁先跨週結算（冪等），
  // 本週進度由戰績/每日/故事紀錄即時推導，獎勵框可裝備/卸下。
  let lastWeekly = null; // { progress, state }
  function weeklySectionHtml(records) {
    const input = {
      records,
      dailyRecords: loadDailyRecords(),
      storyProgress: loadStoryProgress(),
    };
    const { state } = rolloverWeeklyPass(input);
    const progress = computeWeeklyProgress(input);
    lastWeekly = { progress, state };
    return `<p class="hint-small batch59-guide">${escHtml(weeklyPassGuide(progress, { daysLeft: weekDaysLeft() }))}</p>` + weeklyPassSectionHtml(progress, state);
  }

  function wireWeeklySection() {
    root.querySelectorAll('[data-weekly-equip]').forEach((btn) => {
      btn.onclick = () => {
        if (!lastWeekly) return;
        const frameId = btn.dataset.weeklyEquip || null;
        const result = equipWeeklyReward(frameId, {
          bestPoints: weeklyBestPoints(lastWeekly.state, lastWeekly.progress.points),
        });
        if (!result.ok) alert(result.error);
        render();
      };
    });
  }

  // 重播分享代碼匯入（批次8）：貼上 BSREPLAY1. 代碼還原別人的對局重播。
  let replayImportStatus = '';
  function replayShareSectionHtml() {
    return `<div class="replay-share">
      <h4>🎞️ 重播分享代碼</h4>
      <p class="hint-small batch62-guide">${escHtml(replayGuide({ replayCount: replayIdSet().size }))}</p>
      <p class="hint-small">把別人分享的整串代碼（BSREPLAY1. 開頭，可能很長，屬正常）貼上來匯入，就能在這裡看他的對局重播；匯入後會出現在下方最近對局。想分享自己的：在最近對局點「▶ 重播」，再按「複製分享代碼」。</p>
      <textarea id="replay-import-code" rows="3" placeholder="貼上 BSREPLAY1. 開頭的重播代碼" aria-label="重播分享代碼"></textarea>
      <div class="deck-sync-row">
        <button id="replay-import-btn" type="button">匯入重播代碼</button>
      </div>
      <p class="deck-sync-status" id="replay-import-status" aria-live="polite">${escHtml(replayImportStatus)}</p>
    </div>`;
  }

  function wireReplayShareSection() {
    const btn = root.querySelector('#replay-import-btn');
    if (!btn) return;
    btn.onclick = async () => {
      const statusEl = root.querySelector('#replay-import-status');
      const code = root.querySelector('#replay-import-code').value;
      btn.disabled = true;
      if (statusEl) statusEl.textContent = '匯入中…';
      try {
        const replay = await decodeReplayCode(code);
        saveReplay(replay);
        // 補一筆戰績紀錄，匯入的重播才會列在最近對局、可隨時再開。
        addMatchRecord({
          id: replay.id,
          mode: MATCH_MODES.includes(replay.mode) ? replay.mode : 'online',
          winnerIndex: replay.winner,
          myIndex: replay.myIndex,
          deckNames: replay.deckNames,
          aiDifficulty: replay.aiDifficulty,
          endReason: replay.endReason || 'game-end',
          finishedAt: replay.finishedAt,
        });
        replayImportStatus = `✅ 已匯入重播（${replay.frames.length} 步），在下方播放中。`;
        openReplay = loadReplay(replay.id) || replay;
        frameIdx = 0;
        render();
        renderViewer(true);
      } catch (err) {
        replayImportStatus = `❌ ${friendlyReplayImportError(err)}`;
        if (statusEl) statusEl.textContent = replayImportStatus;
        btn.disabled = false;
      }
    };
  }

  // 每日挑戰區塊：今日狀態、連勝、累計、最近 7 天（資料來自 dailyChallenge）。
  function dailySectionHtml() {
    const sum = dailySummary(loadDailyRecords(), dateKeyOf());
    const todayText = sum.todayStatus === 'win'
      ? `✅ 今日已完成：勝利${sum.today?.aiDeckName ? `（vs ${escHtml(sum.today.aiDeckName)}${sum.today.difficulty ? `・${DAILY_DIFFICULTY_LABELS[sum.today.difficulty]}` : ''}）` : ''}`
      : sum.todayStatus === 'loss'
        ? `❌ 今日已完成：敗北${sum.today?.aiDeckName ? `（vs ${escHtml(sum.today.aiDeckName)}${sum.today.difficulty ? `・${DAILY_DIFFICULTY_LABELS[sum.today.difficulty]}` : ''}）` : ''}`
        : '⏳ 今日尚未完成（到「⚔️ 對戰」分頁開始今日挑戰）';
    const dots = sum.recent7.map((d) => {
      const mark = d.result === 'win' ? '🏆' : d.result === 'loss' ? '✖' : '·';
      const cls = d.result === 'win' ? 'daily-dot--win' : d.result === 'loss' ? 'daily-dot--loss' : 'daily-dot--none';
      return `<span class="daily-dot ${cls}${d.isToday ? ' daily-dot--today' : ''}" title="${d.dateKey}${d.isToday ? '（今天）' : ''}：${d.result === 'win' ? '勝' : d.result === 'loss' ? '敗' : '未完成'}">${mark}<small>${d.dateKey.slice(5).replace('-', '/')}</small></span>`;
    }).join('');
    return `<div class="daily-stats">
      <h4>📅 每日挑戰</h4>
      <div class="daily-stats-row">
        <span class="daily-status daily-status--${sum.todayStatus}">${todayText}</span>
        <span class="daily-streak">${sum.streak > 0 ? `🔥 連勝 ${sum.streak} 天` : '連勝 0 天'}${sum.bestStreak > 1 ? `（最佳 ${sum.bestStreak} 天）` : ''}</span>
      </div>
      <p class="hint-small">累計完成 ${sum.totalDays} 天（${sum.wins} 勝 ${sum.losses} 敗）。每天第一場完成才計勝負與連勝，中斷一天或敗北連勝歸零。</p>
      <p class="hint-small batch67-guide">${escHtml(dailyStreakGuide({ todayStatus: sum.todayStatus, streak: sum.streak, bestStreak: sum.bestStreak, totalDays: sum.totalDays }))}</p>
      <div class="daily-dots" aria-label="最近 7 天每日挑戰">${dots}</div>
    </div>`;
  }

  // 帳號與雲端戰績：暱稱設定＋同步碼備份/還原（與牌組同步同一組碼、
  // 同一支 account_sync；換裝置輸入同步碼下載即可還原牌組/暱稱/戰績/連勝）。
  let accountStatus = '';
  function accountSectionHtml() {
    const { name } = loadNickname();
    let remembered = '';
    try { remembered = localStorage.getItem('bs_deck_sync_code') || ''; } catch { /* ignore */ }
    return `<div class="account-sync deck-sync">
      <h4>👤 帳號與雲端戰績</h4>
      <p class="deck-sync-warn">⚠️ 同步碼等同密碼，不要分享給任何人（拿到的人能讀寫你的全部牌組、暱稱、戰績、段位、收藏與牌組版本歷史）。伺服器重啟或部署平台清理可能遺失雲端資料，同步不是備份——請保留同步碼。合併規則：戰績與每日挑戰聯集合併、不覆蓋較新紀錄；段位以較新整包為準；收藏逐卡較新勝（取消收藏也會同步）；本機清除不會刪雲端副本，下次下載會合併回來。</p>
      <label>暱稱（顯示於線上對戰與大廳）
        <span class="deck-sync-row">
          <input id="account-nickname" type="text" maxlength="24" placeholder="未設定（顯示為玩家1/玩家2）" value="${escHtml(name)}" />
          <button id="account-nickname-save" type="button">儲存暱稱</button>
        </span>
      </label>
      <input id="account-sync-code" type="password" placeholder="同步碼（至少 12 字元，區分大小寫）" autocomplete="off" maxlength="128" value="${escHtml(remembered)}" />
      <div class="deck-sync-row">
        <button id="account-sync-generate" type="button">產生同步碼</button>
        <label class="deck-sync-check"><input id="account-sync-show" type="checkbox" /> 顯示同步碼</label>
        <label class="deck-sync-check"><input id="account-sync-remember" type="checkbox" ${remembered ? 'checked' : ''} /> 在這台裝置記住同步碼（共用裝置請勿勾選）</label>
      </div>
      <div class="deck-sync-row">
        <button id="account-sync-upload" type="button">⬆ 上傳備份（牌組＋戰績＋段位＋收藏）</button>
        <button id="account-sync-download" type="button">⬇ 下載還原/合併</button>
      </div>
      <p class="hint-small cloud-sync-guide" id="cloud-sync-guide" role="status" aria-live="polite">${escHtml(cloudSyncGuide({ hasCode: !!remembered, remembered: !!remembered }))}</p>
      <p class="hint-small nickname-friend-guide" id="nickname-friend-guide" role="status" aria-live="polite">${escHtml(nicknameFriendGuide({ nickname: name }))}</p>
      <p class="deck-sync-status" id="account-sync-status" aria-live="polite">${escHtml(accountStatus)}</p>
    </div>`;
  }

  function wireAccountSection() {
    const statusEl = root.querySelector('#account-sync-status');
    if (!statusEl) return;
    const setStatus = (text) => { accountStatus = text; statusEl.textContent = text; };
    const syncGuideEl = root.querySelector('#cloud-sync-guide');
    const lastSync = () => { try { return JSON.parse(localStorage.getItem('bs_deck_sync_last') || 'null'); } catch { return null; } };
    const updateSyncGuide = (state = 'idle', persisted = null) => {
      const last = lastSync();
      const hasCode = !!root.querySelector('#account-sync-code')?.value.trim();
      if (syncGuideEl) syncGuideEl.textContent = cloudSyncGuide({
        hasCode,
        remembered: !!root.querySelector('#account-sync-remember')?.checked,
        state, lastSyncAt: last?.at || 0, now: Date.now(), persisted,
      }) + ' ' + crossDeviceSyncGuide({
        hasCode, lastSyncAt: last?.at || 0, lastAction: last?.action || '',
        lastDevice: last?.device || '', thisDevice: deviceLabel(navigator.userAgent), now: Date.now(),
      });
    };
    updateSyncGuide();
    root.querySelector('#account-nickname-save').onclick = () => {
      const input = root.querySelector('#account-nickname');
      const result = saveNickname(input.value);
      if (!result.ok) return setStatus(`❌ ${result.error}`);
      input.value = result.name;
      setStatus(result.name
        ? `✅ 暱稱已設為「${result.name}」，線上對戰與大廳會顯示；按上傳備份可同步到其他裝置。`
        : '✅ 暱稱已清空，線上將顯示為玩家1/玩家2。');
      const ng = root.querySelector('#nickname-friend-guide');
      if (ng) ng.textContent = nicknameFriendGuide({ nickname: result.name });
    };
    const codeInput = root.querySelector('#account-sync-code');
    root.querySelector('#account-sync-show').onchange = (e) => {
      codeInput.type = e.target.checked ? 'text' : 'password';
    };
    root.querySelector('#account-sync-generate').onclick = () => {
      codeInput.value = generateSyncCode();
      codeInput.type = 'text';
      root.querySelector('#account-sync-show').checked = true;
      setStatus('已產生新同步碼，請抄下來保存（遺失無法找回）。按「上傳備份」後，其他裝置輸入同一組碼即可下載還原。');
      updateSyncGuide();
    };
    const runAccountSync = async (action) => {
      const code = codeInput.value.trim();
      const codeError = validateSyncCode(code);
      if (codeError) return setStatus(`❌ ${codeError}`);
      const buttons = ['#account-sync-generate', '#account-sync-upload', '#account-sync-download']
        .map((sel) => root.querySelector(sel));
      buttons.forEach((b) => { b.disabled = true; });
      setStatus(action === 'upload' ? '上傳備份中…' : '下載還原/合併中…');
      updateSyncGuide(action === 'upload' ? 'uploading' : 'downloading');
      try {
        const url = savedOrDefaultServerUrl();
        const result = action === 'upload'
          ? await uploadAccount(url, code, {
            collection: deckStore.exportSyncPayload(),
            profile: exportProfilePayload(),
          })
          : await downloadAccount(url, code);
        const deckStats = deckStore.mergeRemote(result.collection);
        const profileStats = mergeRemoteProfile(result.profile);
        try {
          if (root.querySelector('#account-sync-remember').checked) {
            localStorage.setItem('bs_deck_sync_code', code);
          } else {
            localStorage.removeItem('bs_deck_sync_code');
          }
        } catch { /* ignore */ }
        const nickname = loadNickname().name;
        let text = action === 'upload'
          ? `✅ 備份完成：牌組共 ${deckStore.all().length} 副、戰績 ${profileStats.recordsTotal} 場、每日挑戰 ${profileStats.dailyTotal} 天、段位 ${profileStats.rankRating} 分、收藏 ${profileStats.favoritesTotal} 張${nickname ? `、暱稱「${nickname}」` : ''}。換裝置輸入同一組同步碼即可還原。`
          : `✅ 還原/合併完成：牌組共 ${deckStore.all().length} 副（新增 ${deckStats.added}）、戰績 ${profileStats.recordsTotal} 場（新增 ${profileStats.recordsAdded}）、每日挑戰 ${profileStats.dailyTotal} 天（新增 ${profileStats.dailyAdded}）、段位 ${profileStats.rankRating} 分、收藏 ${profileStats.favoritesTotal} 張（新增 ${profileStats.favoritesAdded}）${nickname ? `、暱稱「${nickname}」` : ''}。本機獨有紀錄保留、不覆蓋較新紀錄。`;
        if (action === 'upload' && result.persisted === false) {
          text += ' ⚠️ 伺服器未能寫入檔案，目前只存在記憶體，伺服器重啟後會遺失。';
        }
        try { localStorage.setItem('bs_deck_sync_last', JSON.stringify({ at: Date.now(), action, total: deckStore.all().length, device: deviceLabel(navigator.userAgent) })); } catch { /* ignore */ }
        accountStatus = `${text}（${new Date().toLocaleTimeString()}）`;
        render(); // 戰績/暱稱已合併寫回，整頁重畫顯示最新統計
      } catch (err) {
        setStatus(`❌ ${action === 'upload' ? '上傳備份' : '下載還原'}失敗：${err.message}`);
        updateSyncGuide('error');
        buttons.forEach((b) => { b.disabled = false; });
      }
    };
    root.querySelector('#account-sync-upload').onclick = () => runAccountSync('upload');
    root.querySelector('#account-sync-download').onclick = () => runAccountSync('download');
  }


  // 戰績匯出（批次14）：CSV（Excel 可開）＋月報 SVG 圖，皆本機產生下載。
  function exportSectionHtml(records) {
    const now = new Date();
    const months = [];
    for (let i = 0; i < 12; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      months.push({ year: d.getFullYear(), month: d.getMonth() + 1 });
    }
    return `<div class="stats-export">
      <h4>📤 匯出戰績</h4>
      <div class="stats-export-row">
        <button id="stats-export-csv" type="button" ${records.length ? '' : 'disabled'}>⬇ 下載 CSV（全部 ${records.length} 場）</button>
        <label>月報月份 <select id="stats-export-month">
          ${months.map((m) => `<option value="${m.year}-${m.month}">${m.year} 年 ${m.month} 月</option>`).join('')}
        </select></label>
        <button id="stats-export-monthly" type="button">⬇ 下載月報圖（SVG）</button>
        <button id="stats-preview-monthly" type="button">👁 預覽月報</button>
      </div>
      <p class="hint-small">CSV 含每場日期/模式/牌組/結果/回合（UTF-8，Excel 直接開）；月報圖是每日場次與勝率長條圖 SVG，可分享或列印。皆在本機產生、不上傳。</p>
      <div id="stats-monthly-preview" class="stats-monthly-preview"></div>
    </div>`;
  }
  function wireExportSection(records) {
    const selectedMonth = () => {
      const v = root.querySelector('#stats-export-month')?.value || '';
      const [year, month] = v.split('-').map(Number);
      const now = new Date();
      return { year: year || now.getFullYear(), month: month || now.getMonth() + 1 };
    };
    root.querySelector('#stats-export-csv')?.addEventListener('click', () => {
      downloadTextFile(recordsCsvFilename(), recordsToCsv(records), 'text/csv;charset=utf-8');
    });
    root.querySelector('#stats-export-monthly')?.addEventListener('click', () => {
      const report = monthlyReport(records, selectedMonth());
      downloadTextFile(monthlyReportFilename(report), monthlyReportSvg(report), 'image/svg+xml;charset=utf-8');
    });
    root.querySelector('#stats-preview-monthly')?.addEventListener('click', () => {
      const report = monthlyReport(records, selectedMonth());
      const box = root.querySelector('#stats-monthly-preview');
      if (box) box.innerHTML = monthlyReportSvg(report);
    });
  }

  function render() {
    stopPlaying();
    const records = loadMatchRecords();
    if (openReplay && !loadReplay(openReplay.id)) openReplay = null; // 已被淘汰/清除
    if (!records.length) {
      openReplay = null;
      const achEmpty = computeAchievementResult(records);
      root.innerHTML = `
        <div class="stats-wrap">
          <h3>📊 戰績</h3>
          <p class="hint-small stats-guide">${escHtml(statsGuide({ ...achievementGuideArgs(achEmpty) }))}</p>
          ${rankSectionHtml()}
          ${leaderboardSectionHtml(records)}
          ${dailySectionHtml()}
          ${weeklySectionHtml(records)}
          ${achievementsSectionHtml(records, achEmpty)}
          ${replayShareSectionHtml()}
          ${accountSectionHtml()}
          ${exportSectionHtml(records)}
          <p class="stats-empty">還沒有對戰紀錄。打完一場（單機對電腦／本機雙人／連線對戰／教學對局）後，
          勝負會自動記在這裡；中途離開的未結束對局不記錄。換裝置來的話，在上方輸入同步碼下載還原即可。</p>
          <p class="hint-small">紀錄預設只存在這台裝置的瀏覽器（localStorage）；用上方同步碼備份才會上傳。最多保留最近 ${MAX_MATCH_RECORDS} 場。</p>
        </div>`;
      wireAccountSection();
      wireGlobalLeaderboardSection();
      wireReplayShareSection();
      wireSeasonSection();
      wireWeeklySection();
      wireAchievementsSection();
      wireExportSection(records);
      return;
    }

    const s = computeMatchStats(records);
    const achResult = computeAchievementResult(records);
    const replayIds = replayIdSet();
    root.innerHTML = `
      <div class="stats-wrap">
        <h3>📊 戰績</h3>
        <p class="hint-small stats-guide">${escHtml(statsGuide({ total: s.total, wins: s.wins, winRate: s.winRate, ...achievementGuideArgs(achResult) }))}</p>
        ${rankSectionHtml()}
          ${leaderboardSectionHtml(records)}
        ${dailySectionHtml()}
        ${weeklySectionHtml(records)}
        ${achievementsSectionHtml(records, achResult)}
        ${replayShareSectionHtml()}
        ${accountSectionHtml()}
        <div class="stats-summary">
          <div class="stats-card"><span class="stats-num">${s.total}</span><span class="stats-label">總場次</span></div>
          <div class="stats-card"><span class="stats-num">${s.wins}</span><span class="stats-label">勝場</span></div>
          <div class="stats-card"><span class="stats-num">${s.losses}</span><span class="stats-label">敗場</span></div>
          <div class="stats-card"><span class="stats-num">${formatWinRate(s.winRate)}</span><span class="stats-label">勝率</span></div>
        </div>
        <p class="hint-small">勝率以你的視角計算（單機／連線／教學）；本機雙人不計入勝率分母，
        玩家1 勝 ${s.hotseatPlayerWins[0]} 場、玩家2 勝 ${s.hotseatPlayerWins[1]} 場。
        紀錄預設只存在這台裝置的瀏覽器，用上方同步碼備份才上傳（重播不上傳）；最多保留最近 ${MAX_MATCH_RECORDS} 場，超出自動刪最舊。
        重播保留最近 ${MAX_REPLAYS} 場（容量不足時先淘汰舊重播，不影響戰績統計）。</p>

        ${analysisSectionHtml(s)}

        <h4>各模式</h4>
        <div class="stats-table-wrap"><table class="stats-table">
          <thead><tr><th>模式</th><th>場次</th><th>勝</th><th>敗</th><th>勝率</th></tr></thead>
          <tbody>${MATCH_MODES.map((m) => bucketRow(MATCH_MODE_LABELS[m], s.byMode[m],
            m === 'hotseat' && s.byMode[m].games ? ` <span class="hint-small">（玩家1 勝 ${s.hotseatPlayerWins[0]}／玩家2 勝 ${s.hotseatPlayerWins[1]}）</span>` : '')).join('')}</tbody>
        </table></div>

        <h4>電腦難度（單機＋教學）</h4>
        <div class="stats-table-wrap"><table class="stats-table">
          <thead><tr><th>難度</th><th>場次</th><th>勝</th><th>敗</th><th>勝率</th></tr></thead>
          <tbody>${Object.keys(AI_DIFFICULTY_LABELS).map((d) => bucketRow(AI_DIFFICULTY_LABELS[d], s.byDifficulty[d])).join('')}</tbody>
        </table></div>

        <h4>各牌組戰績</h4>
        ${s.byDeck.length ? `<div class="stats-table-wrap"><table class="stats-table">
          <thead><tr><th>牌組</th><th>使用次數</th><th>勝</th><th>敗</th><th>勝率</th></tr></thead>
          <tbody>${s.byDeck.map((b) => bucketRow(b.name, b)).join('')}</tbody>
        </table></div>
        <p class="hint-small">只算你自己用的牌組（本機雙人雙方都算）；對手／電腦的牌組不計入。</p>`
        : '<p class="hint-small">尚無牌組戰績。</p>'}

        <h4>最近對局</h4>
        <div class="stats-table-wrap"><table class="stats-table stats-recent">
          <thead><tr><th>日期</th><th>模式</th><th>牌組（你／對手）</th><th>結果</th><th>回合</th><th>重播</th></tr></thead>
          <tbody>${s.recent.map((r) => `<tr>
            <td class="stats-date">${formatDate(r.finishedAt)}</td>
            <td>${MATCH_MODE_LABELS[r.mode]}${r.aiDifficulty ? `（${AI_DIFFICULTY_LABELS[r.aiDifficulty]}）` : ''}</td>
            <td class="stats-name">${r.mode === 'hotseat'
              ? `${escHtml(r.deckNames[0] || '玩家1')} vs ${escHtml(r.deckNames[1] || '玩家2')}`
              : `${escHtml(r.myDeckName || '（未知）')} vs ${escHtml(r.opponentDeckName || '（未知）')}`}</td>
            <td class="${r.result === 'win' ? 'stats-win' : r.result === 'loss' ? 'stats-loss' : ''}">${resultText(r)}</td>
            <td>${r.turns ?? '—'}</td>
            <td>${replayIds.has(r.id)
              ? `<button type="button" class="replay-open-btn" data-replay-id="${escHtml(r.id)}">▶ 重播</button>`
              : '<span class="hint-small" title="舊紀錄或重播已被容量淘汰">無重播</span>'}</td>
          </tr>`).join('')}</tbody>
        </table></div>
        <div id="replay-viewer"></div>

        ${exportSectionHtml(records)}
        <button id="stats-clear" type="button" class="stats-clear-btn">清除全部紀錄</button>
      </div>`;

    root.querySelectorAll('.replay-open-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const replay = loadReplay(btn.dataset.replayId);
        if (!replay) { render(); return; } // 剛被淘汰：重繪成「無重播」不崩潰
        stopPlaying();
        openReplay = replay;
        frameIdx = 0;
        renderViewer(true);
      });
    });

    root.querySelector('#stats-clear')?.addEventListener('click', () => {
      if (!confirm(`確定清除本機全部 ${records.length} 場對戰紀錄、重播、每日挑戰紀錄（含連勝）與段位分？此動作無法復原，段位會回到青銅 0 分。注意：已用同步碼備份到雲端的戰績與段位副本不會被刪，下次下載合併會回來（卡片收藏不在清除範圍）。`)) return;
      if (!confirm('再次確認：真的要把本機戰績、重播、每日挑戰與段位分全部刪掉嗎？')) return;
      stopPlaying();
      openReplay = null;
      clearMatchRecords();
      clearReplays();
      clearDailyRecords();
      clearRank();
      clearSeason();
      clearSeenAchievements();
      render();
    });

    wireAccountSection();
    wireGlobalLeaderboardSection();
    wireReplayShareSection();
    wireSeasonSection();
    wireWeeklySection();
    wireAchievementsSection();
    wireExportSection(records);
    if (openReplay) renderViewer();
  }

  render();
  return { render };
}
