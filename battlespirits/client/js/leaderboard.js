// 本機排行榜（批次21）：自己＋好友的段位/勝場/勝率，依段位分排序。
//
// 資料來源全在本機（無伺服器全域榜，UI 明寫「本機榜」）：
// - 自己：段位分與排位勝敗來自 loadRank()（shared/engine/rank.js）。
// - 好友：名單來自 friends.js 本機列表；勝場/勝率只計「與你的對戰
//   紀錄」（computeFriendBattleStats：好友贏你的場數/總對戰場數）——
//   本機沒有好友的全域戰績，不硬編數字。
// - 好友段位：最近一次對戰紀錄裡存的 opponentRating（批次21 起線上
//   對局結束時由 playUI 寫入 matchRecords；隨機配對時伺服器有給對手
//   分數，房號房/好友挑戰通常沒有）。沒有紀錄或舊紀錄無此欄位 →
//   rating null，顯示「未知」並排在已知段位之後。注意：戰績經同步碼
//   雲端還原時 profileSync 白名單未含 opponentRating，該欄位會被丟棄，
//   還原後好友段位回到未知、等下次對戰再記錄（已知限制）。
import { computeFriendBattleStats, friendDisplayName } from './friends.js';
import { rankTierFor, sanitizeRating } from '../../shared/engine/rank.js';

/**
 * 每位好友最近一次已知段位分：records 中對手是該好友（ID 優先，
 * 無 ID 時暱稱完全相同，規則同 computeFriendBattleStats）且帶
 * opponentRating 的最新一筆。回 Map<friendId, { rating, at }>。
 */
export function latestFriendRatings(records, friends) {
  const list = Array.isArray(friends) ? friends : [];
  const byId = new Map(list.map((f) => [f.id, null]));
  const byNickname = new Map();
  for (const f of list) {
    if (f.nickname && !byNickname.has(f.nickname)) byNickname.set(f.nickname, f.id);
  }
  for (const r of Array.isArray(records) ? records : []) {
    if (!r || r.opponentRating === null || r.opponentRating === undefined) continue;
    if (!Number.isFinite(Number(r.opponentRating))) continue;
    const friendId = (r.opponentFriendId && byId.has(r.opponentFriendId))
      ? r.opponentFriendId
      : (!r.opponentFriendId && r.opponentNickname
        ? byNickname.get(r.opponentNickname) : null);
    if (!friendId) continue;
    const at = r.finishedAt || '';
    const prev = byId.get(friendId);
    if (!prev || at > prev.at) {
      byId.set(friendId, { rating: sanitizeRating(r.opponentRating), at });
    }
  }
  return byId;
}

const rateOf = (wins, losses) => (wins + losses > 0 ? wins / (wins + losses) : null);

/**
 * 組本機排行榜：self { name, rating, wins, losses }、friends 本機
 * 好友列表、records 本機戰績。依段位分排序（未知段位最後），
 * 同分依勝率、勝場、名稱。回 { rows, selfRank, friendCount }，
 * rows 每列 { rank, id, name, isSelf, rating, tier, wins, losses,
 * games, winRate, ratingAt }；好友列 wins/losses 是「對你」的勝敗。
 */
export function buildLocalLeaderboard({ self = {}, friends = [], records = [] } = {}) {
  const friendList = Array.isArray(friends) ? friends : [];
  const battleStats = computeFriendBattleStats(records, friendList);
  const ratings = latestFriendRatings(records, friendList);

  const selfRating = sanitizeRating(self.rating);
  const selfWins = Math.max(0, Math.floor(Number(self.wins) || 0));
  const selfLosses = Math.max(0, Math.floor(Number(self.losses) || 0));
  const rows = [{
    id: '__self__',
    name: (typeof self.name === 'string' && self.name.trim()) ? self.name.trim() : '你',
    isSelf: true,
    rating: selfRating,
    tier: rankTierFor(selfRating),
    wins: selfWins,
    losses: selfLosses,
    games: selfWins + selfLosses,
    winRate: rateOf(selfWins, selfLosses),
    ratingAt: null,
  }];

  for (const friend of friendList) {
    const s = battleStats.get(friend.id) || { games: 0, wins: 0, losses: 0 };
    const known = ratings.get(friend.id) || null;
    // computeFriendBattleStats 的 wins/losses 是「你」的勝敗；
    // 好友列要呈現好友視角：好友勝場 = 你輸的場數。
    const wins = s.losses;
    const losses = s.wins;
    rows.push({
      id: friend.id,
      name: friendDisplayName(friend),
      isSelf: false,
      rating: known ? known.rating : null,
      tier: known ? rankTierFor(known.rating) : null,
      wins,
      losses,
      games: s.games,
      winRate: rateOf(wins, losses),
      ratingAt: known ? known.at : null,
    });
  }

  rows.sort((a, b) => {
    if (a.rating === null && b.rating !== null) return 1;
    if (a.rating !== null && b.rating === null) return -1;
    if (a.rating !== b.rating) return (b.rating || 0) - (a.rating || 0);
    const ar = a.winRate === null ? -1 : a.winRate;
    const br = b.winRate === null ? -1 : b.winRate;
    if (ar !== br) return br - ar;
    if (a.wins !== b.wins) return b.wins - a.wins;
    if (a.isSelf !== b.isSelf) return a.isSelf ? -1 : 1;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
  rows.forEach((row, i) => { row.rank = i + 1; });

  return {
    rows,
    selfRank: rows.find((r) => r.isSelf)?.rank ?? null,
    friendCount: friendList.length,
  };
}
