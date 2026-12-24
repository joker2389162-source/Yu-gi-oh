// 線上錦標賽房（批次13）：8 人單淘汰狀態機（真人＋AI 補位）。
//
// 純狀態機與傳輸/對局執行分離：本模組只管參賽者、賽程推進、棄賽與
// 快照（不含牌組內容/token，廣播安全）；WebSocket 協定、對戰房建立、
// AI 模擬執行在 index.js（simulateAiMatch / driveServerAi 亦在此，
// 供 index 與測試共用）。種子序與本機錦標賽（client/js/tournament.js）
// 一致：1v8、4v5、2v7、3v6（依加入順序為種子）。
//
// 斷線/棄賽規則（據實）：
// - 大廳階段（未開賽）離開/斷線：直接移除參賽者，房主離開由下一位接任。
// - 開賽後離開錦標賽或對戰房、或對戰房斷線逾寬限、或逾時未進對戰房：
//   該場判負（forfeit），對手晉級；不做 AI 代打（真人牌組由 AI 代打
//   會讓「贏」失去意義，且代打期間真人回來無法接手）。
// - AI vs AI 場次由伺服器用 shared engine 快速模擬結算；
//   真人 vs AI／真人 vs 真人開一般對戰房親自打。

import { Game } from '../../shared/engine/game.js';
import {
  aiRunMainStep, aiRunAttackStep, aiRunCoreStep, aiPickAttacker,
  aiRunFlashWindows, aiAutoResolveBurst, aiShouldMulligan,
} from '../../shared/engine/ai.js';

export const ONLINE_TOURNAMENT_SIZE = 8;
export const ONLINE_ROUND_NAMES = ['八強', '四強', '決賽'];
const SEED_ORDER = [0, 7, 3, 4, 1, 6, 2, 5];
const AI_NAMES = ['蒼藍', '緋紅', '翠綠', '琥珀', '紫苑', '銀雪', '金砂'];

let entrantSeq = 0;

export class TournamentRoom {
  constructor(code, { format = 'standard', difficulty = 'normal', now = Date.now() } = {}) {
    this.code = code;
    this.format = format;
    this.difficulty = ['easy', 'normal', 'hard'].includes(difficulty) ? difficulty : 'normal';
    this.status = 'lobby'; // lobby | running | finished
    this.createdAt = now;
    this.startedAt = null;
    this.finishedAt = null;
    this.hostId = null;
    this.entrants = []; // {id,name,isAi,deckId,deckName,ready,connected,eliminatedRound}
    this.matches = []; // {round,index,aId,bId,winnerId,forfeit,roomCode}
    this.championId = null;
  }

  entrant(id) {
    return this.entrants.find((e) => e.id === id) || null;
  }

  humans() {
    return this.entrants.filter((e) => !e.isAi);
  }

  /** 加入真人參賽者（大廳階段、上限 8）。回傳 entrant 或 throw。 */
  addHuman({ name, deckId = null, deckName = null } = {}) {
    if (this.status !== 'lobby') throw new Error('錦標賽已開賽，不能再加入');
    if (this.entrants.length >= ONLINE_TOURNAMENT_SIZE) throw new Error('錦標賽房已滿（8 人）');
    const entrant = {
      id: `h${++entrantSeq}`,
      name: String(name || '').trim().slice(0, 24) || `選手${this.entrants.length + 1}`,
      isAi: false,
      deckId: typeof deckId === 'string' ? deckId.slice(0, 64) : null,
      deckName: typeof deckName === 'string' ? deckName.slice(0, 100) : null,
      ready: false,
      connected: true,
      eliminatedRound: null,
    };
    this.entrants.push(entrant);
    if (!this.hostId) this.hostId = entrant.id;
    return entrant;
  }

  setReady(id, ready) {
    const e = this.entrant(id);
    if (!e || e.isAi) throw new Error('找不到參賽者');
    if (this.status !== 'lobby') throw new Error('錦標賽已開賽');
    e.ready = !!ready;
    return e;
  }

  /** 大廳階段移除（離開/斷線）。房主離開由剩餘真人第一位接任。 */
  removeHuman(id) {
    if (this.status !== 'lobby') return false;
    const i = this.entrants.findIndex((e) => e.id === id && !e.isAi);
    if (i === -1) return false;
    this.entrants.splice(i, 1);
    if (this.hostId === id) this.hostId = this.humans()[0]?.id || null;
    return true;
  }

  /**
   * 開賽（房主觸發）：不足 8 人以 AI 補位（aiDecks 為同賽制預組清單，
   * 輪替使用；至少 1 副）。除房主外真人須全員 ready（房主按開賽即視為
   * ready）。產生八強對戰表。回傳補位 AI 參賽者清單（index.js 據此
   * 保存 AI 牌組）。
   */
  start({ aiDecks = [], now = Date.now() } = {}) {
    if (this.status !== 'lobby') throw new Error('錦標賽已開賽');
    const humans = this.humans();
    if (!humans.length) throw new Error('沒有參賽者');
    const notReady = humans.filter((e) => e.id !== this.hostId && !e.ready);
    if (notReady.length) throw new Error(`還有選手未準備：${notReady.map((e) => e.name).join('、')}`);
    const pool = (Array.isArray(aiDecks) ? aiDecks : []).filter(Boolean);
    const need = ONLINE_TOURNAMENT_SIZE - this.entrants.length;
    if (need > 0 && !pool.length) throw new Error('找不到 AI 補位預組（賽制不符）');
    const addedAi = [];
    for (let i = 0; i < need; i++) {
      const deck = pool[i % pool.length];
      const entrant = {
        id: `ai${++entrantSeq}`,
        name: `AI・${AI_NAMES[i % AI_NAMES.length]}`,
        isAi: true,
        deckId: deck.id || null,
        deckName: deck.name || null,
        ready: true,
        connected: true,
        eliminatedRound: null,
      };
      this.entrants.push(entrant);
      addedAi.push({ entrant, deck });
    }
    const host = this.entrant(this.hostId);
    if (host) host.ready = true;
    const seeded = SEED_ORDER.map((i) => this.entrants[i]);
    this.matches = [];
    for (let m = 0; m < 4; m++) {
      this.matches.push({
        round: 0, index: m,
        aId: seeded[m * 2].id, bId: seeded[m * 2 + 1].id,
        winnerId: null, forfeit: false, roomCode: null,
      });
    }
    this.status = 'running';
    this.startedAt = now;
    return addedAi;
  }

  currentRound() {
    if (this.status === 'finished') return 3;
    for (let r = 0; r < 3; r++) {
      const ms = this.matches.filter((m) => m.round === r);
      if (ms.length && ms.some((m) => !m.winnerId)) return r;
    }
    return this.status === 'running' ? 3 : 0;
  }

  /** 待打場次（已產生配對、未分勝負）。 */
  pendingMatches() {
    return this.matches.filter((m) => !m.winnerId);
  }

  matchOf(round, index) {
    return this.matches.find((m) => m.round === round && m.index === index) || null;
  }

  /**
   * 記錄一場結果並推進：同輪全打完產生下一輪；決賽打完產生冠軍。
   * 重複記錄/非參賽者勝出回傳 false（冪等，防對局結束事件重複觸發）。
   */
  recordResult(round, index, winnerId, { forfeit = false, now = Date.now() } = {}) {
    const match = this.matchOf(round, index);
    if (!match || match.winnerId) return false;
    if (winnerId !== match.aId && winnerId !== match.bId) return false;
    match.winnerId = winnerId;
    match.forfeit = !!forfeit;
    const loserId = winnerId === match.aId ? match.bId : match.aId;
    const loser = this.entrant(loserId);
    if (loser) loser.eliminatedRound = round;
    const roundMatches = this.matches.filter((m) => m.round === round)
      .sort((a, b) => a.index - b.index);
    if (roundMatches.every((m) => m.winnerId)) {
      if (round === 2) {
        this.championId = winnerId;
        this.status = 'finished';
        this.finishedAt = now;
      } else if (!this.matches.some((m) => m.round === round + 1)) {
        for (let i = 0; i < roundMatches.length; i += 2) {
          this.matches.push({
            round: round + 1, index: i / 2,
            aId: roundMatches[i].winnerId, bId: roundMatches[i + 1].winnerId,
            winnerId: null, forfeit: false, roomCode: null,
          });
        }
      }
    }
    return true;
  }

  /**
   * 某參賽者棄賽：其待打場次判對手勝。已淘汰/已結束/無待打場次回 false。
   * （大廳階段請用 removeHuman；此處只處理開賽後。）
   */
  forfeitEntrant(id, opts = {}) {
    if (this.status !== 'running') return false;
    const match = this.pendingMatches().find((m) => m.aId === id || m.bId === id);
    if (!match) return false;
    const winnerId = match.aId === id ? match.bId : match.aId;
    return this.recordResult(match.round, match.index, winnerId, { ...opts, forfeit: true });
  }

  /** 廣播用快照：不含牌組內容/token；含賽程、參賽者、冠軍。 */
  snapshot() {
    return {
      code: this.code,
      format: this.format,
      difficulty: this.difficulty,
      status: this.status,
      hostId: this.hostId,
      round: this.currentRound(),
      roundName: this.status === 'lobby' ? '等待開賽'
        : this.status === 'finished' ? '已結束'
          : ONLINE_ROUND_NAMES[this.currentRound()] || '已結束',
      entrants: this.entrants.map((e) => ({
        id: e.id, name: e.name, isAi: e.isAi,
        deckName: e.deckName, ready: e.ready, connected: e.connected,
        eliminatedRound: e.eliminatedRound,
        isHost: e.id === this.hostId,
        isChampion: e.id === this.championId,
      })),
      matches: this.matches.map((m) => ({
        round: m.round, index: m.index, aId: m.aId, bId: m.bId,
        winnerId: m.winnerId, forfeit: m.forfeit, roomCode: m.roomCode,
      })),
      championId: this.championId,
      championName: this.championId ? (this.entrant(this.championId)?.name || null) : null,
      createdAt: this.createdAt,
      startedAt: this.startedAt,
      finishedAt: this.finishedAt,
    };
  }
}

/**
 * AI vs AI 快速結算（同 client deckSim.simulateOneGame 邏輯，伺服器版）。
 * 回傳勝者 playerIndex（0/1）；安全上限內未分勝負以生命核心多者勝、
 * 平手取先攻（淘汰賽必須產生勝者，據實標示於呼叫端 log）。
 */
export function simulateAiMatch(deckA, deckB, db, { difficulty = 'normal', seed } = {}) {
  const game = new Game([deckA, deckB], db, { seed });
  game.start();
  let safety = 0;
  while (game.winner === null && safety < 3000) {
    safety++;
    const step = game.currentStep;
    const active = game.activePlayerIndex;
    if (step === 'core') aiRunCoreStep(game, active);
    else if (step === 'main' || step === 'main2') aiRunMainStep(game, active, difficulty);
    else if (step === 'attack') aiRunAttackStep(game, active, difficulty);
    if (game.winner !== null) break;
    game.nextStep();
  }
  if (game.winner !== null) return { winnerIndex: game.winner, turns: game.turnNumber, decidedBy: 'game' };
  const life = [game.players[0].life, game.players[1].life];
  return {
    winnerIndex: life[1] > life[0] ? 1 : 0,
    turns: game.turnNumber,
    decidedBy: 'life-tiebreak',
  };
}

/**
 * 伺服器驅動真人 vs AI 對局的 AI 側（鏡像 client playUI.runAiUntilBlocked
 * + driveAiFlash 的判定）：AI 回合自動推進，直到卡在真人決策
 * （攔截/Flash/爆發/效果選目標）或分出勝負。真人攻擊後的 AI Flash/
 * 攔截決策也由本函式處理（pendingAttack 時先跑 Flash 窗口）。
 * 回傳是否推進了任何一步。
 */
export function driveServerAi(game, aiIndex, difficulty = 'normal') {
  if (!game || game.winner !== null) return false;
  // 批次36 開局重抽：輪到 AI 時自動決定
  if (game.pendingMulligan && game.mulliganPlayerIdx === aiIndex) {
    game.mulliganDecision(aiIndex, aiShouldMulligan(game, aiIndex, difficulty));
    return true;
  }
  let moved = false;
  const driveFlash = () => {
    aiRunFlashWindows(game, [aiIndex], difficulty);
    aiAutoResolveBurst(game, aiIndex, difficulty);
  };
  // 真人回合中的待處理攻擊（真人宣告攻擊、AI 防守）或 AI 爆發機會：
  // 先讓 AI 做 Flash/攔截/爆發決策；仍卡住表示等真人。
  if (game.pendingAttack || (game.pendingBurstHint && game.pendingBurstHint.ownerIdx === aiIndex)) {
    driveFlash();
    moved = true;
    if (game.winner !== null || game.pendingAttack) return moved;
  }
  let guard = 0;
  while (guard++ < 50) {
    if (game.winner !== null) return moved;
    if (game.activePlayerIndex !== aiIndex) return moved;
    if (game.pendingEffectChoice) return moved; // 等真人選效果目標
    if (game.pendingBurstHint && game.pendingBurstHint.ownerIdx !== aiIndex) return moved;
    if (game.pendingAttack) {
      driveFlash();
      moved = true;
      if (game.pendingAttack) return moved; // 等真人 Flash/攔截
      continue;
    }
    const step = game.currentStep;
    if (step === 'core') {
      aiRunCoreStep(game, aiIndex);
      game.nextStep();
    } else if (step === 'main' || step === 'main2') {
      aiRunMainStep(game, aiIndex, difficulty);
      game.nextStep();
    } else if (step === 'attack') {
      const pick = aiPickAttacker(game, aiIndex, difficulty);
      if (!pick) {
        game.nextStep();
      } else {
        game.declareAttack(aiIndex, pick.instance.uid, pick.designatedUid || null);
        moved = true;
        driveFlash();
        if (game.pendingAttack) return moved; // 等真人攔截/Flash
        continue;
      }
    } else {
      game.nextStep();
    }
    moved = true;
  }
  return moved;
}
