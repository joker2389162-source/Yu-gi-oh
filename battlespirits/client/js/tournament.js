// 錦標賽模式（批次12）：8 人單淘汰對戰表。
//
// 設計原則（同 dailyChallenge.js）：純函式與 storage 分離，storage 可注入
// 假物件，方便 Node 測試。參賽者 = 你 + 7 名對手（AI 補位可選：關閉時
// 對手標示為「選手」但本機仍由 AI 代打——線上房間真人錦標賽需伺服器
// 房間狀態機，列為後續；本批先做本機完整賽程與冠軍記錄）。
// - 對戰表：八強 4 場 → 四強 2 場 → 決賽 1 場，種子序 1v8/4v5/2v7/3v6。
// - 你的比賽由玩家親自打；其他場次由 AI 對打模擬（playUI 注入模擬函式）。
// - 進行中賽事與歷屆冠軍存 localStorage；冠軍產生時記一筆（去重 id）。
//
// 批次13 線上錦標賽房：真人 8 人淘汰房（不足 AI 補位），伺服器推進
// 賽程（server/src/tournamentRoom.js）。本檔下半部為線上賽程表渲染與
// 面板 UI；對戰房交接走既有 bs_online_session + rejoin_room 流程。

export const TOURNAMENT_KEY = 'bs_tournament_v1';
export const TOURNAMENT_SIZE = 8;
export const ROUND_NAMES = ['八強', '四強', '決賽'];
const SEED_ORDER = [0, 7, 3, 4, 1, 6, 2, 5]; // 種子序配對：1v8、4v5、2v7、3v6

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

const AI_NAMES = ['蒼藍', '緋紅', '翠綠', '琥珀', '紫苑', '銀雪', '金砂'];

// 建立賽事：entrants[0] 是你，其餘 7 名對手各帶一副預組（輪替）。
// starters 至少 1 副；aiFill=false 時對手顯示「選手N（AI 代打）」。
export function createTournament({ myDeck, starters = [], difficulty = 'normal', aiFill = true, now = new Date() } = {}) {
  const pool = (Array.isArray(starters) ? starters : []).filter(Boolean);
  if (!myDeck || !pool.length) return null;
  const entrants = [{ id: 'you', name: '你', deckId: myDeck.id, deckName: myDeck.name, isYou: true }];
  for (let i = 0; i < TOURNAMENT_SIZE - 1; i++) {
    const deck = pool[i % pool.length];
    entrants.push({
      id: `opp-${i + 1}`,
      name: aiFill ? `AI・${AI_NAMES[i]}` : `選手${i + 2}（AI 代打）`,
      deckId: deck.id,
      deckName: deck.name,
      isYou: false,
    });
  }
  const seeded = SEED_ORDER.map((i) => entrants[i]);
  const matches = [];
  for (let m = 0; m < 4; m++) {
    matches.push({ round: 0, index: m, aId: seeded[m * 2].id, bId: seeded[m * 2 + 1].id, winnerId: null });
  }
  return {
    id: `t-${now.getTime().toString(36)}`,
    createdAt: now.toISOString(),
    difficulty,
    aiFill: !!aiFill,
    entrants,
    matches,
    championId: null,
    finishedAt: null,
  };
}

export function entrantById(t, id) {
  return t?.entrants?.find((e) => e.id === id) || null;
}

// 目前輪次（0/1/2），全部打完回 3。
export function currentRound(t) {
  if (!t || t.championId) return 3;
  for (let r = 0; r < 3; r++) {
    const ms = t.matches.filter((m) => m.round === r);
    if (ms.length && ms.some((m) => !m.winnerId)) return r;
  }
  return 3;
}

// 你下一場待打的比賽（你還活著且該場未打）；淘汰或冠軍回 null。
export function yourNextMatch(t) {
  if (!t || t.championId) return null;
  return t.matches.find((m) => !m.winnerId && (m.aId === 'you' || m.bId === 'you')) || null;
}

export function isEliminated(t) {
  if (!t) return false;
  return t.matches.some((m) => m.winnerId && (m.aId === 'you' || m.bId === 'you') && m.winnerId !== 'you');
}

// 記錄一場結果並推進對戰表：同輪全打完自動產生下一輪配對；
// 決賽打完設定 championId。回傳新的賽事物件（不改原物件）。
export function recordMatchResult(t, round, index, winnerId, now = new Date()) {
  if (!t) return t;
  const next = JSON.parse(JSON.stringify(t));
  const match = next.matches.find((m) => m.round === round && m.index === index);
  if (!match || match.winnerId) return next;
  if (winnerId !== match.aId && winnerId !== match.bId) return next;
  match.winnerId = winnerId;
  const roundMatches = next.matches.filter((m) => m.round === round).sort((a, b) => a.index - b.index);
  if (roundMatches.every((m) => m.winnerId)) {
    if (round === 2) {
      next.championId = winnerId;
      next.finishedAt = now.toISOString();
    } else if (!next.matches.some((m) => m.round === round + 1)) {
      for (let i = 0; i < roundMatches.length; i += 2) {
        next.matches.push({
          round: round + 1, index: i / 2,
          aId: roundMatches[i].winnerId, bId: roundMatches[i + 1].winnerId, winnerId: null,
        });
      }
    }
  }
  return next;
}

// ---- storage：進行中賽事 + 歷屆冠軍 ----

function loadRaw(storage) {
  if (!storage) return { current: null, champions: [] };
  try {
    const parsed = JSON.parse(storage.getItem(TOURNAMENT_KEY) || 'null');
    if (!parsed || typeof parsed !== 'object') return { current: null, champions: [] };
    return {
      current: parsed.current && Array.isArray(parsed.current.entrants) ? parsed.current : null,
      champions: Array.isArray(parsed.champions) ? parsed.champions.filter((c) => c && c.id) : [],
    };
  } catch {
    return { current: null, champions: [] };
  }
}

function saveRaw(data, storage) {
  if (!storage) return false;
  try {
    storage.setItem(TOURNAMENT_KEY, JSON.stringify({ version: 1, ...data }));
    return true;
  } catch {
    return false;
  }
}

export function loadTournament(storage = defaultStorage()) {
  return loadRaw(storage).current;
}

export function saveTournament(t, storage = defaultStorage()) {
  const data = loadRaw(storage);
  data.current = t;
  // 冠軍產生時記入歷屆（同賽事 id 去重），上限保留最近 50 屆。
  if (t?.championId && !data.champions.some((c) => c.id === t.id)) {
    const champ = entrantById(t, t.championId);
    data.champions.unshift({
      id: t.id,
      championName: champ?.name || t.championId,
      championDeckName: champ?.deckName || null,
      youWon: t.championId === 'you',
      difficulty: t.difficulty,
      finishedAt: t.finishedAt || new Date().toISOString(),
    });
    data.champions = data.champions.slice(0, 50);
  }
  saveRaw(data, storage);
  return data;
}

export function loadChampions(storage = defaultStorage()) {
  return loadRaw(storage).champions;
}

export function clearTournament(storage = defaultStorage()) {
  const data = loadRaw(storage);
  data.current = null;
  return saveRaw(data, storage);
}

export function tournamentSummary(t) {
  if (!t) return null;
  const champ = t.championId ? entrantById(t, t.championId) : null;
  return {
    round: currentRound(t),
    roundName: champ ? '已結束' : ROUND_NAMES[currentRound(t)] || '已結束',
    championName: champ?.name || null,
    youWon: t.championId === 'you',
    eliminated: isEliminated(t),
    yourNext: yourNextMatch(t),
  };
}

// ---- 線上錦標賽（批次13）----

import { NetClient } from './netClient.js';
import { savedOrDefaultServerUrl } from './serverUrl.js';
import { tournamentFocusRound, tournamentFocusKey } from './batch73Ux.js'; // 批次83 賽程捲動定位

export const ONLINE_TOURNAMENT_SESSION_KEY = 'bs_tournament_session_v1';

function escTournHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

/** 線上賽程表 HTML（純字串；snapshot 為 server tourn_state.tournament）。 */
export function onlineBracketHtml(snapshot, myEntrantId = null) {
  if (!snapshot) return '';
  const byId = new Map((snapshot.entrants || []).map((e) => [e.id, e]));
  const nameOf = (id) => {
    const e = byId.get(id);
    if (!e) return '？';
    return escTournHtml(e.name) + (id === myEntrantId ? '（你）' : '');
  };
  if (snapshot.status === 'lobby') {
    const rows = (snapshot.entrants || []).map((e) => `<div class="tourn-match">
      ${e.isHost ? '👑 ' : ''}${nameOf(e.id)}・${escTournHtml(e.deckName || '未命名牌組')}
      ${e.ready ? '✅ 已準備' : '⏳ 未準備'}${e.connected ? '' : '（離線）'}</div>`).join('');
    return `<div class="tourn-round"><b>等待開賽（${(snapshot.entrants || []).length}/8 人，不足由 AI 補位）</b>${rows}</div>`;
  }
  const focusRound = tournamentFocusRound(snapshot.matches || [], myEntrantId);
  const rounds = [0, 1, 2].map((r) => {
    const ms = (snapshot.matches || []).filter((m) => m.round === r);
    if (!ms.length) return '';
    return `<div class="tourn-round${r === focusRound ? ' tourn-round--focus' : ''}" data-tourn-round="${r}"><b>${ROUND_NAMES[r]}${r === focusRound ? ' 📍目前輪次' : ''}</b>${ms.map((m) => {
      const mark = (id) => (m.winnerId === id ? ' ✅' : '');
      const suffix = m.winnerId
        ? (m.forfeit ? '（棄賽判負）' : '')
        : (m.roomCode ? '（對戰中）' : '（未打）');
      return `<div class="tourn-match">${nameOf(m.aId)}${mark(m.aId)} vs ${nameOf(m.bId)}${mark(m.bId)}${suffix}</div>`;
    }).join('')}</div>`;
  }).join('');
  const champ = snapshot.championId
    ? `<div class="daily-status">🏆 冠軍：${nameOf(snapshot.championId)}</div>` : '';
  return rounds + champ;
}

/** 線上錦標賽狀態一句話（純函式）。 */
export function onlineTournamentStatusText(snapshot, you = null) {
  if (!snapshot) return '尚未加入錦標賽房';
  if (snapshot.status === 'lobby') {
    return you?.host ? '你是房主：全員準備後按「開賽」（不足 8 人 AI 補位）' : '等待房主開賽，請先按準備';
  }
  if (snapshot.status === 'finished') {
    return you?.champion ? '🏆 你是冠軍！' : `🏆 冠軍：${snapshot.championName || '？'}`;
  }
  if (you?.eliminated) return `你已被淘汰，可留下來看賽程到冠軍產生（目前${snapshot.roundName}）`;
  return `${snapshot.roundName}進行中，輪到你時會出現「進入對戰房」按鈕`;
}

export function loadOnlineTournamentSession(storage = defaultStorage()) {
  if (!storage) return null;
  try {
    const parsed = JSON.parse(storage.getItem(ONLINE_TOURNAMENT_SESSION_KEY) || 'null');
    return parsed?.code && parsed?.token ? parsed : null;
  } catch {
    return null;
  }
}

export function saveOnlineTournamentSession(session, storage = defaultStorage()) {
  if (!storage) return false;
  try {
    if (session) storage.setItem(ONLINE_TOURNAMENT_SESSION_KEY, JSON.stringify(session));
    else storage.removeItem(ONLINE_TOURNAMENT_SESSION_KEY);
    return true;
  } catch {
    return false;
  }
}

/**
 * 線上錦標賽面板 UI（app.js 掛載）。
 * - getDecks(): [{id,name,format,...}] 可選牌組（自組＋預組）
 * - getNickname(): 暱稱
 * - onEnterBattle(session): 寫好 bs_online_session 後由 app.js 切到
 *   對戰分頁並觸發既有「回到上一場連線對局」進房；回傳 false 時
 *   面板顯示手動進房指示。
 */
export function initOnlineTournamentPanel(root, {
  getDecks, getNickname, onEnterBattle, serverUrl,
} = {}) {
  if (!root) return null;
  const url = serverUrl || savedOrDefaultServerUrl();
  let net = null;
  let snapshot = null;
  let you = null;
  let pendingMatch = null;
  let statusText = '';
  let lastFocusKey = ''; // 批次83：焦點輪次改變才自動捲動定位

  const deckOptions = () => (getDecks?.() || [])
    .map((d, i) => `<option value="${i}">${escTournHtml(d.name)}（${escTournHtml(d.format || '')}）</option>`)
    .join('');

  function render() {
    const saved = loadOnlineTournamentSession();
    if (!snapshot) {
      root.innerHTML = `
        <div class="online-tourn-panel">
          <div class="tournament-head">🌐 線上錦標賽房（真人 8 人淘汰・AI 補位）</div>
          <p class="daily-desc">建房或輸入房號加入，八強→四強→決賽由伺服器推進；不足 8 人 AI 補位，
          AI 對 AI 場次伺服器快速結算，輪到你會開對戰房親自打。離開/斷線逾時該場判負。</p>
          <div class="daily-row">
            <select id="otourn-deck" aria-label="錦標賽牌組">${deckOptions()}</select>
            <select id="otourn-diff" aria-label="AI 難度">
              <option value="easy">AI 簡單</option>
              <option value="normal" selected>AI 普通</option>
              <option value="hard">AI 困難</option>
            </select>
            <button id="otourn-create" type="button">建立錦標賽房</button>
            <input id="otourn-code" type="text" placeholder="房號" maxlength="6" style="width:7em" aria-label="錦標賽房號">
            <button id="otourn-join" type="button">加入</button>
            ${saved ? `<button id="otourn-rejoin" type="button">回到錦標賽房 ${escTournHtml(saved.code)}</button>` : ''}
          </div>
          <div class="hint-small" id="otourn-status">${escTournHtml(statusText)}</div>
        </div>`;
    } else {
      const isLobby = snapshot.status === 'lobby';
      root.innerHTML = `
        <div class="online-tourn-panel">
          <div class="tournament-head">🌐 線上錦標賽房 ${escTournHtml(snapshot.code)}・${escTournHtml(snapshot.roundName)}</div>
          <p class="daily-desc">${escTournHtml(onlineTournamentStatusText(snapshot, you))}</p>
          ${onlineBracketHtml(snapshot, you?.entrantId)}
          ${isLobby ? '' : '<button id="otourn-locate" type="button" class="tourn-locate-btn">📍 定位到目前輪次</button>'}
          <div class="daily-row">
            ${isLobby && !you?.host ? `<button id="otourn-ready" type="button">${you?.ready ? '取消準備' : '✅ 準備好了'}</button>` : ''}
            ${isLobby && you?.host ? '<button id="otourn-start" type="button">🏟️ 開賽（AI 補位）</button>' : ''}
            ${pendingMatch ? `<button id="otourn-enter" type="button">⚔️ 進入對戰房（${escTournHtml(pendingMatch.roundName)} vs ${escTournHtml(pendingMatch.opponentName)}）</button>` : ''}
            <button id="otourn-leave" type="button">${isLobby ? '離開房間' : '離開錦標賽（該場判負）'}</button>
          </div>
          <div class="hint-small" id="otourn-status">${escTournHtml(statusText)}</div>
        </div>`;
    }
    wire();
    // 批次83：直式賽程捲動定位——焦點輪次改變（進新一輪/輪到你）
    // 才捲到該輪，不在每次狀態更新時把畫面拉走；定位鈕隨時可按。
    if (snapshot && snapshot.status !== 'lobby') {
      const key = tournamentFocusKey(snapshot.matches || [], you?.entrantId, snapshot.status);
      if (key && key !== lastFocusKey) {
        const first = !lastFocusKey;
        lastFocusKey = key;
        if (!first && typeof matchMedia !== 'undefined'
          && matchMedia('(orientation: portrait)').matches) {
          root.querySelector('.tourn-round--focus')
            ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }
    } else {
      lastFocusKey = '';
    }
  }

  async function ensureNet() {
    if (net?.ws?.readyState === WebSocket.OPEN) return net;
    net = new NetClient(url);
    net.on('tourn_state', (m) => {
      snapshot = m.tournament;
      you = m.you;
      if (m.token && snapshot?.code) {
        saveOnlineTournamentSession({ url, code: snapshot.code, token: m.token });
      }
      if (snapshot?.status === 'finished') pendingMatch = null;
      render();
    });
    net.on('tourn_match', (m) => {
      pendingMatch = m;
      statusText = `⚔️ 輪到你了：${m.roundName} vs ${m.opponentName}${m.vsAi ? '（AI）' : ''}，請在 ${Math.round((m.joinWithinMs || 300000) / 60000)} 分鐘內進入對戰房，逾時判負。`;
      render();
    });
    net.on('tourn_left', () => {
      snapshot = null; you = null; pendingMatch = null;
      saveOnlineTournamentSession(null);
      statusText = '已離開錦標賽房。';
      render();
    });
    net.on('error', (m) => {
      statusText = `⚠️ ${m.message || '伺服器錯誤'}`;
      render();
    });
    net.on('close', () => {
      if (snapshot && snapshot.status !== 'finished') {
        statusText = '🔌 錦標賽連線中斷，可按「回到錦標賽房」重連（對戰房進房逾時仍會判負）。';
        snapshot = null; you = null; pendingMatch = null;
        render();
      }
    });
    await net.connect();
    return net;
  }

  function selectedDeck() {
    const decks = getDecks?.() || [];
    const idx = Number(root.querySelector('#otourn-deck')?.value || 0);
    return decks[idx] || null;
  }

  function wire() {
    root.querySelector('#otourn-create')?.addEventListener('click', async () => {
      const deck = selectedDeck();
      if (!deck) { statusText = '尚未選擇牌組'; return render(); }
      statusText = '建立房間中…'; render();
      try {
        const n = await ensureNet();
        n.tournCreate(deck, getNickname?.() || '', root.querySelector('#otourn-diff')?.value || 'normal');
      } catch { statusText = '連線失敗，請確認伺服器位址/網路'; render(); }
    });
    root.querySelector('#otourn-join')?.addEventListener('click', async () => {
      const deck = selectedDeck();
      const code = root.querySelector('#otourn-code')?.value?.trim().toUpperCase();
      if (!deck || !code) { statusText = '請選牌組並輸入房號'; return render(); }
      statusText = '加入中…'; render();
      try {
        const n = await ensureNet();
        n.tournJoin(code, deck, getNickname?.() || '');
      } catch { statusText = '連線失敗，請確認伺服器位址/網路'; render(); }
    });
    root.querySelector('#otourn-rejoin')?.addEventListener('click', async () => {
      const saved = loadOnlineTournamentSession();
      if (!saved) return;
      statusText = '重連中…'; render();
      try {
        const n = await ensureNet();
        n.tournRejoin(saved.code, saved.token);
      } catch { statusText = '連線失敗，請確認伺服器位址/網路'; render(); }
    });
    root.querySelector('#otourn-locate')?.addEventListener('click', () => {
      root.querySelector('.tourn-round--focus')
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    root.querySelector('#otourn-ready')?.addEventListener('click', () => {
      net?.tournReady(!you?.ready);
    });
    root.querySelector('#otourn-start')?.addEventListener('click', () => {
      statusText = '開賽中…';
      net?.tournStart();
    });
    root.querySelector('#otourn-leave')?.addEventListener('click', () => {
      if (snapshot?.status === 'running' && !you?.eliminated
        && !confirm('開賽後離開，該場將判負。確定離開？')) return;
      net?.tournLeave();
    });
    root.querySelector('#otourn-enter')?.addEventListener('click', () => {
      if (!pendingMatch) return;
      const session = {
        url, code: pendingMatch.code, token: pendingMatch.token,
        playerIndex: pendingMatch.playerIndex,
        recordId: `online-tourn-${pendingMatch.tournamentCode}-${pendingMatch.round}-${pendingMatch.index}`,
        myDeckName: null, myDeckId: null, myDeckColor: null, myDeckKind: null,
        ranked: false,
      };
      try {
        localStorage.setItem('bs_online_session', JSON.stringify(session));
        localStorage.setItem('bs_server_url', url);
      } catch { /* ignore */ }
      const entered = onEnterBattle?.(session);
      statusText = entered
        ? '已切到對戰分頁進房；打完回這裡看賽程，下一輪會再通知。'
        : '請切到「⚔️ 對戰」分頁 → 連線對戰 → 按「回到上一場連線對局」進入對戰房。';
      pendingMatch = null;
      render();
    });
  }

  render();
  return { render, getSnapshot: () => snapshot };
}
