// 「戰績」分頁：本機對戰紀錄統計。資料只存在這台裝置的 localStorage
// （bs_match_records_v1），不上傳；清除按鈕會把全部紀錄刪掉。
import {
  loadMatchRecords, clearMatchRecords, computeMatchStats, formatWinRate,
  MATCH_MODES, MATCH_MODE_LABELS, AI_DIFFICULTY_LABELS, MAX_MATCH_RECORDS,
} from './matchRecords.js';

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
  return r.endReason === 'opponent-left' ? `${base}（對手離開）` : base;
}

function bucketRow(label, b, extra = '') {
  return `<tr>
    <td class="stats-name">${escHtml(label)}${extra}</td>
    <td>${b.games}</td><td>${b.wins}</td><td>${b.losses}</td>
    <td>${formatWinRate(b.winRate)}</td>
  </tr>`;
}

export function initStatsTab() {
  const root = document.getElementById('tab-stats');
  if (!root) return { render: () => {} };

  function render() {
    const records = loadMatchRecords();
    if (!records.length) {
      root.innerHTML = `
        <div class="stats-wrap">
          <h3>📊 戰績</h3>
          <p class="stats-empty">還沒有對戰紀錄。打完一場（單機對電腦／本機雙人／連線對戰／教學對局）後，
          勝負會自動記在這裡；中途離開的未結束對局不記錄。</p>
          <p class="hint-small">紀錄只存在這台裝置的瀏覽器（localStorage），不會上傳到任何伺服器；最多保留最近 ${MAX_MATCH_RECORDS} 場。</p>
        </div>`;
      return;
    }

    const s = computeMatchStats(records);
    root.innerHTML = `
      <div class="stats-wrap">
        <h3>📊 戰績</h3>
        <div class="stats-summary">
          <div class="stats-card"><span class="stats-num">${s.total}</span><span class="stats-label">總場次</span></div>
          <div class="stats-card"><span class="stats-num">${s.wins}</span><span class="stats-label">勝場</span></div>
          <div class="stats-card"><span class="stats-num">${s.losses}</span><span class="stats-label">敗場</span></div>
          <div class="stats-card"><span class="stats-num">${formatWinRate(s.winRate)}</span><span class="stats-label">勝率</span></div>
        </div>
        <p class="hint-small">勝率以你的視角計算（單機／連線／教學）；本機雙人不計入勝率分母，
        玩家1 勝 ${s.hotseatPlayerWins[0]} 場、玩家2 勝 ${s.hotseatPlayerWins[1]} 場。
        紀錄只存在這台裝置的瀏覽器，不會上傳；最多保留最近 ${MAX_MATCH_RECORDS} 場，超出自動刪最舊。</p>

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
          <thead><tr><th>日期</th><th>模式</th><th>牌組（你／對手）</th><th>結果</th><th>回合</th></tr></thead>
          <tbody>${s.recent.map((r) => `<tr>
            <td class="stats-date">${formatDate(r.finishedAt)}</td>
            <td>${MATCH_MODE_LABELS[r.mode]}${r.aiDifficulty ? `（${AI_DIFFICULTY_LABELS[r.aiDifficulty]}）` : ''}</td>
            <td class="stats-name">${r.mode === 'hotseat'
              ? `${escHtml(r.deckNames[0] || '玩家1')} vs ${escHtml(r.deckNames[1] || '玩家2')}`
              : `${escHtml(r.myDeckName || '（未知）')} vs ${escHtml(r.opponentDeckName || '（未知）')}`}</td>
            <td class="${r.result === 'win' ? 'stats-win' : r.result === 'loss' ? 'stats-loss' : ''}">${resultText(r)}</td>
            <td>${r.turns ?? '—'}</td>
          </tr>`).join('')}</tbody>
        </table></div>

        <button id="stats-clear" type="button" class="stats-clear-btn">清除全部紀錄</button>
      </div>`;

    root.querySelector('#stats-clear')?.addEventListener('click', () => {
      if (!confirm(`確定清除全部 ${records.length} 場對戰紀錄？此動作無法復原。`)) return;
      if (!confirm('再次確認：真的要把本機戰績全部刪掉嗎？')) return;
      clearMatchRecords();
      render();
    });
  }

  render();
  return { render };
}
