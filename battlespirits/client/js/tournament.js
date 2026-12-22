// 錦標賽模式（批次12）：8 人單淘汰對戰表。
//
// 設計原則（同 dailyChallenge.js）：純函式與 storage 分離，storage 可注入
// 假物件，方便 Node 測試。參賽者 = 你 + 7 名對手（AI 補位可選：關閉時
// 對手標示為「選手」但本機仍由 AI 代打——線上房間真人錦標賽需伺服器
// 房間狀態機，列為後續；本批先做本機完整賽程與冠軍記錄）。
// - 對戰表：八強 4 場 → 四強 2 場 → 決賽 1 場，種子序 1v8/4v5/2v7/3v6。
// - 你的比賽由玩家親自打；其他場次由 AI 對打模擬（playUI 注入模擬函式）。
// - 進行中賽事與歷屆冠軍存 localStorage；冠軍產生時記一筆（去重 id）。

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
