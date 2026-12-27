import { RULES, TURN_STEPS } from './rules.js';
import { parseCardEffects, parseActions, burstEventFor, parseCombineCondition, parseKourinCondition, conditionMatches } from './effects.js';
import { PRIORITY, classifyPriority, resolvePriority } from './priority.js';

// ============================================================================
// 對戰引擎（Game）。設計原則：
//  - 這是「權威」邏輯：server 端用它跑連線對戰的真正判定，client 端也用同一份
//    程式碼跑單機 PvE / 本機雙人，確保規則一致、不用維護兩套邏輯。
//  - 下面這些機制都已經對照官方《總合規則》《地板規則》《官方規則手冊[STANDARD]/
//    [ETERNAL]》四份規則書核對過（2026-07-26），核對結果同步記錄在 README。
//
// 已對照官方規則書實作／校正的機制：
//   - 能量（core）／BP升級：卡片身上的能量數量是「當前值，可增可減」，不是只能
//     疊加——attachCore（從預備區貼上）／detachCore（移回預備區）／
//     moveCoreBetweenField（在自己場上卡片間互相搬動）都只能在自己的主要階段
//     使用（core／main／main2 步驟，次數不限）。若因此讓卡片的能量數量低於
//     「維持最低Lv所需的能量數量」，卡片會直接消滅（_vanishIfBelowMinLevel，
//     跟戰鬥破壞是不同的離場方式，不會觸發 Encore／契約卡魂狀態這類限定「因對手
//     效果離場」的能力）。召喚/配置時，付完費用後也要另外放置能量達到最低Lv門檻
//     （一般卡Lv1，終極靈魂卡Lv3），這是召喚程序本身的一部分，不是額外的效果。
//     BP門檻表本身見 card.bpLevels；沒有這份資料的卡（目前僅示範卡池）維持
//     「每貼1核心+1000BP、無最低需求」的舊版簡化規則，向下相容。
//   - 軽減コスト（費用減免）：自己場上如果有跟卡片「減輕標誌」同色的標誌，
//     召喚/配置/使用費用會強制折抵（不能選擇不折抵），見 _costAlleviationAmount。
//     26RBS01/BS76/26RCB01/26RSD07/PROMO 這批資料連減輕標誌的實際張數
//     （costAlleviationCount）都抓到了，折抵上限會用這個真實數字；沒有這份
//     資料的卡（含目前已併入的26RBS02，當初抓取時還沒發現這個欄位，以及
//     示範卡池）先固定折抵1點。「6色任一色」／「究極」專用／「神」專用這幾種
//     特殊減輕標誌還沒有對應資料，
//     暫不支援。
//   - 轉醒（Awakening）：卡片有「轉醒前」「轉醒後」兩個面，事件觸發時自動翻面，
//     翻面不需額外付費（見 card.awakening = { condition, afterId }）。官方規則
//     還有「多張同時滿足時要逐一結算」「翻面時要重新確認能量是否足夠維持最低Lv」
//     兩個細節，這裡還沒實作（低優先：demo資料目前沒有會同時觸發多張轉醒的情境）。
//   - 煌臨（Kourin）：從手牌把卡片疊放到場上一張卡片上，不算是「召喚」（不會觸發
//     「對手精靈召喚」類爆發事件）。不是「付費」，而是移動自己的1點靈魂能量
//     （簡化成消耗1點預備區能量，移到疊放後的卡片身上當額外核心；官方規則的
//     「移到指定特定場所」因為沒有逐卡資料，先預設移到疊放後的卡片上）。疊放
//     對象要滿足的條件見 card.kourin.condition（{type:'family'|'bpAtLeast', value,
//     text}），沒有這個欄位時退回舊資料格式 targetFamily 陣列。若疊放後能量數量
//     不足以維持新卡片最低Lv，煌臨直接失敗（官方規則：無法進行，不是完成後才
//     消滅）。官方規則中煌臨元卡片的「煌臨中」效果會持續繼承，這裡簡化為只記錄
//     疊放歷史（kourinStack），還沒有完整的條件式效果繼承系統。
//   - 究極（Ultimate）：跟精靈一樣走一般召喚程序（付費即可），差別在於卡片可能寫有
//     「召喚條件」（card.summonCondition），沒滿足條件就不能召喚。目前支援
//     type:'always'（無條件）／'sacrifice'（需犧牲自己場上N張卡片）／
//     'ownFieldBpAtLeast'（自己場上需有BP達標的卡片）／'lifeAtMost'（自己生命核心
//     需在門檻以下）幾種條件類型，見 playCard 的 extra.sacrificeUids 參數。官方
//     規則另外規定終極靈魂卡最低Lv是3（見上面能量段落），且場上的終極靈魂卡
//     被視為跟一般靈魂卡不同種類，不會被「以靈魂卡為對象」的效果選中——後者
//     因為引擎還沒有通用的效果目標篩選系統，暫不適用。
//     另外實作了【U觸發】（U-Trigger）：帶有 card.uTrigger 的究極卡攻擊時，會把
//     對手牌庫最上面一張牌送去棄卻區，若那張牌的費用比自己低才算「命中」並發動效果
//     （同費用不算命中，這裡的命中效果先用「抽1張牌」等示範效果呈現）。
//   - 契約（Contract）：契約卡是主卡組40張的一部分（不是額外多1張），一副卡組
//     只能收錄同一種契約卡。開局時可選擇指定其中1張，洗牌前先抽出、開局時改成
//     「抽3張＋公開這1張＝一樣4張起始手牌」（見 _buildPlayer/start()）。契約卡
//     因對手效果離場時，會變成場上的「魂狀態」而不進棄卻區（見 _destroy），
//     但目前沒有任何效果腳本可以把魂狀態的卡復活。
//
// 還沒實作、屬於下一階段擴充項目：Flash 關鍵字的完整優先權／stack timing
// window（目前可隨時打出）、Bond／Brave 進化、BP+/BP-動態效果（沒有這類效果
// 腳本，所以「Lv變動時重算」這件事目前無從測試）。
// ============================================================================

function shuffle(arr, rng = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// 種子亂數（每日挑戰固定洗牌用）：seed 可傳數字或字串（字串先 FNV-1a hash），
// 之後 mulberry32 產生 0..1 亂數流。未傳 seed 時 this.rng = Math.random，
// 既有對局行為完全不變。client/js/dailyChallenge.js 有同一演算法的副本。
function seededRng(seed) {
  let a;
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    a = seed >>> 0;
  } else {
    a = 0x811c9dc5;
    const str = String(seed);
    for (let i = 0; i < str.length; i++) {
      a ^= str.charCodeAt(i);
      a = Math.imul(a, 0x01000193);
    }
    a >>>= 0;
  }
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let uidCounter = 1;
function nextUid() {
  return `u${uidCounter++}`;
}

export class Game {
  constructor(deckDefs, db, { seed, humanPlayers = [], aiDifficulties = {}, mulliganPhase = false, firstPlayerChoice = false } = {}) {
    this.mulliganPhase = !!mulliganPhase; // 批次36 官方重抽（6-2-1-6）
    this.firstPlayerChoice = !!firstPlayerChoice; // 批次38 猜拳勝者選先後攻
    this.firstPlayerIndex = 0;
    this.pendingFirstPlayer = null; // {phase:'rps'|'choose', choices:{}, chooser, lastResult}
    // 亂數來源：有 seed（每日挑戰）時洗牌與引擎內隨機挑選都走同一條
    // 確定性亂數流，同一天重開手牌一致；沒 seed 維持 Math.random。
    // AI（ai.js）的隨機決策由呼叫端把 game.rng 以 { level, rng } 傳入共用。
    this.rng = seed === undefined || seed === null ? Math.random : seededRng(seed);
    this.humanPlayers = humanPlayers; // 效果選目標暫停等輸入的玩家（AI 不在內）
    // AI 難度（{ playerIdx: 'easy'|'normal'|'hard' }），只影響效果自動選目標：
    // 困難依威脅度挑、簡單隨機次優。真人/線上對戰不設定，維持原行為。
    this.aiDifficulties = aiDifficulties;
    this.effectQueue = [];
    this.afterEffectQueue = [];
    this.pendingEffectChoice = null;
    this.db = db;
    this.log = [];
    this.winner = null;
    this.turnNumber = 1;
    this.turnCounter = 0; // 每位玩家回合遞增，供暫時效果到期判定
    this.stepIndex = 0;
    this.activePlayerIndex = 0; // 先後攻決定後改為 firstPlayerIndex
    this.pendingAttack = null; // { attackerUid, blockerUid }
    this.pendingBurstHint = null; // { ownerIdx, uids } - 剛觸發、還沒被消化的爆發發動機會
    this.pendingUTriggerResult = null; // 最近一次 U觸發 的結果，供 UI 顯示
    this.burstSetThisTurn = 0;
    // 賽制影響步驟流程：永恆賽沒有第二主要步驟，標準賽才有。
    this.format = deckDefs[0]?.format || 'standard';

    this.players = deckDefs.map((deckDef, idx) => this._buildPlayer(deckDef, idx));
  }

  // 批次41：本機對局續局快照（重新載入後接續）。只序列化純資料欄位；
  // db/rng 不入快照。批次42：afterEffectQueue 改資料描述子（finishBurst）
  // 一併入快照，待選效果/爆發結算中也能存檔續局。
  snapshot() {
    return JSON.parse(JSON.stringify(this, (k, v) =>
      (k === 'db' || k === 'rng' ? undefined : v)));
  }

  // 批次42：afterEffectQueue 執行器。舊版存函式 closure（不可序列化，
  // 續局會遺失爆發卡去向）；改描述子 {kind:'finishBurst',...}。
  _runAfterEffect(item) {
    if (typeof item === 'function') { item(); return; }
    if (!item || item.kind !== 'finishBurst') return;
    const p = this._p(item.playerIdx);
    const card = this.db.getCard(item.cardId);
    if (item.summonSelf && ['spirit', 'ultimate', 'brave', 'nexus'].includes(card.type)) {
      const instance = { uid: nextUid(), cardId: item.cardId, cores: [], summonedTurn: this.turnNumber, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, summonedByEffect: true, summonedFrom: 'burst', summonedStep: this.currentStep, kourinStack: [item.cardId] };
      const placed = Math.min(this._minCoresRequired(card), p.reserve);
      this.spendReserve(p, placed, { target: instance });
      for (let i = 0; i < placed; i++) instance.cores.push(1);
      p.field.push(instance);
      this._bumpEvent('summoned', item.playerIdx, 1, item.cardId);
      this.log.push({ type: 'burst-summon', player: item.playerIdx, cardId: item.cardId, uid: instance.uid });
      this._fireEffects(item.playerIdx, instance, ['summon', 'summonOrKourin']);
    } else {
      p.cardTrash.push(item.cardId);
    }
  }

  static restore(db, snap) {
    if (!snap || !Array.isArray(snap.players) || snap.players.length !== 2) return null;
    const g = Object.create(Game.prototype);
    Object.assign(g, snap);
    g.db = db;
    g.rng = Math.random;
    g.afterEffectQueue = Array.isArray(g.afterEffectQueue) ? g.afterEffectQueue : [];
    g.effectQueue = Array.isArray(g.effectQueue) ? g.effectQueue : [];
    // 批次42：Map/Set 快取欄位經 JSON 快照會變普通物件，還原時清掉重建
    // （_lvCostCache 曾因此在續選結算時崩潰）。
    delete g._lvCostCache; delete g._lvCostCacheSig;
    delete g._computingLvBonus;
    delete g._computingBp;
    // uid 計數器在重新載入後歸零，掃過既有 uid 避免新召喚撞號。
    let maxUid = 0;
    const scan = (v) => {
      if (!v || typeof v !== 'object') return;
      if (typeof v.uid === 'string') {
        const m = /^u(\d+)$/.exec(v.uid);
        if (m) maxUid = Math.max(maxUid, Number(m[1]));
      }
      for (const x of Object.values(v)) scan(x);
    };
    scan(snap.players);
    if (uidCounter <= maxUid) uidCounter = maxUid + 1;
    // 批次42：待選狀態保存——JSON 快照把 pendingEffectChoice/effectQueue
    // 裡的 sourceInst/job 複製成獨立物件，還原後必須重新接回場上實例，
    // 否則選完目標續跑佇列時 job 對不上、sourceInst 變成殭屍副本。
    const byUid = new Map();
    for (const pl of g.players) {
      for (const inst of pl.field || []) byUid.set(inst.uid, inst);
      for (const inst of pl.soulStateZone || []) byUid.set(inst.uid, inst);
      for (const inst of pl.burstZone || []) byUid.set(inst.uid, inst);
      for (const inst of pl.mirageZone || []) byUid.set(inst.uid, inst);
    }
    const relink = (holder) => {
      if (holder?.sourceInst?.uid && byUid.has(holder.sourceInst.uid)) {
        holder.sourceInst = byUid.get(holder.sourceInst.uid);
      }
    };
    for (const job of g.effectQueue) relink(job);
    if (g.pendingEffectChoice) {
      relink(g.pendingEffectChoice);
      // pending.job 應指向 effectQueue 中同一筆（optional/chooseEffect），
      // 快照裡是副本；以 sourceCardId+trigger 對回佇列首筆同源 job。
      if (g.pendingEffectChoice.job) {
        const match = g.effectQueue.find((j) =>
          j.sourceInst === g.pendingEffectChoice.sourceInst
          && j.clause?.trigger === g.pendingEffectChoice.job.clause?.trigger);
        if (match) g.pendingEffectChoice.job = match;
        else relink(g.pendingEffectChoice.job);
      }
    }
    return g;
  }

  _buildPlayer(deckDef, idx) {
    const deckCardIds = [];
    for (const entry of deckDef.main) {
      for (let i = 0; i < entry.qty; i++) deckCardIds.push(entry.id);
    }
    // 契約卡是主卡組40張的一部分（不是額外多的一張）：洗牌前先抽出1張背面展示，
    // 開局時改成「抽3張＋公開加入這1張＝一樣是4張起始手牌」，見 start()。
    let setAsideContractCardId = null;
    if (deckDef.contractCardId) {
      const pos = deckCardIds.indexOf(deckDef.contractCardId);
      if (pos !== -1) {
        deckCardIds.splice(pos, 1);
        setAsideContractCardId = deckDef.contractCardId;
      }
    }
    return {
      index: idx,
      name: deckDef.playerName || `玩家${idx + 1}`,
      deck: shuffle(deckCardIds, this.rng),
      setAsideContractCardId,
      hand: [],
      field: [], // { uid, cardId, cores:[], summonedTurn, blockedThisTurn, awakened, kourinStack }
      burstZone: [], // { uid, cardId }
      soulStateZone: [], // { uid, cardId } - 契約卡因對手效果離場後保留的「魂狀態」
      mirageZone: [], // { uid, cardId } - 設置中的ミラージュ
      cardTrash: [],
      life: 0,
      reserve: 0,
      coreTrash: 0,
      // 批次27：魂核心（ソウルコア）每人恰好1顆，開局在儲備（儲備3+魂1=4）。
      // soulCoreLocation: 'reserve'|'trash'|'life'|'exile'|場上卡 uid；
      // soulCoreInReserve 為相容舊判定保留，由 _setSoulCoreLocation 同步。
      soulCoreInReserve: true,
      soulCoreLocation: 'reserve',
    };
  }

  _p(idx) {
    return this.players[idx];
  }

  opponentIndex(idx) {
    return idx === 0 ? 1 : 0;
  }

  get currentStep() {
    return TURN_STEPS[this.stepIndex];
  }

  _drawCard(playerIdx, n = 1) {
    const p = this._p(playerIdx);
    // 批次11：ドロー封鎖/上限（効果でドローできない・1枚までしか引けない）
    if (n > 0 && this.players && this.effectQueue
        && !(this.currentStep === 'draw' && this.activePlayerIndex === playerIdx)) {
      for (let idx = 0; idx < 2; idx++) {
        for (const inst of this._p(idx).field) {
          for (const { clause } of this._allClauses(inst)) {
            if (!this._clauseLvActive(clause, inst)) continue;
            for (const a of clause.actions) {
              if (a.type !== 'drawLock') continue;
              if (a.target !== 'both' && idx === playerIdx) continue;
              if (!this._conditionMet(clause, idx, inst)) continue;
              n = Math.min(n, a.cap || 0);
            }
          }
        }
      }
      if (n <= 0) return;
    }
    // 批次16：手札增益封鎖（抽牌步驟以外，效果抽牌被擋）
    if (n > 0 && this.players && this.effectQueue
        && !(this.currentStep === 'draw' && this.activePlayerIndex === playerIdx)
        && this._handGainLocked(playerIdx)) {
      return;
    }
    if (n > 0 && !(this.currentStep === 'draw' && this.activePlayerIndex === playerIdx)) {
      this._handGrewTurn = this._handGrewTurn || {};
      this._handGrewTurn[playerIdx] = this.turnCounter;
    }
    for (let i = 0; i < n; i++) {
      if (p.deck.length === 0) {
        // 官方規則：牌組歸零是在自己「開始步驟」判定敗北，不是抽不到牌當下。
        return;
      }
      const drawnId = p.deck.shift();
      p.hand.push(drawnId);
      this._bumpEvent('drawn', playerIdx, 1, drawnId);
      this._bumpEvent('handAdded', playerIdx, 1, drawnId);
      // 批次10b：デッキ表向きのこのカードをドローするとき
      if (this.players && this.effectQueue) {
        const pseudo = { uid: nextUid(), cardId: drawnId, cores: [], exhausted: false, kourinStack: [drawnId] };
        let queued = false;
        for (const clause of parseCardEffects(this.db.getCard(drawnId))) {
          if (!/自分のデッキの表向きのこのカードをドローするとき/.test(clause.body)) continue;
          if (!clause.actions.length) continue;
          if (!this._conditionMet(clause, playerIdx, pseudo, { drawingCardId: drawnId })
              && !clause.deferredCondition) continue;
          this._enqueueClause(playerIdx, pseudo, clause, { drawingCardId: drawnId });
          queued = true;
        }
        if (queued && !this._processingEffects) this._processEffects();
      }
    }
  }

  start() {
    // 批次38：先後攻選擇（官方：猜拳等決定勝者，由勝者選先攻或後攻）
    // 在抽起始手牌之前進行；未開啟維持玩家0先攻（測試/模擬/教學）。
    if (this.firstPlayerChoice) {
      this.pendingFirstPlayer = { phase: 'rps', choices: {}, chooser: null, lastResult: null };
      return;
    }
    this._setupAndStart();
  }

  // 猜拳：雙方各出 rock/scissors/paper，平手重猜，勝者進選擇階段。
  rpsChoice(playerIdx, choice) {
    if (!this.pendingFirstPlayer || this.pendingFirstPlayer.phase !== 'rps') throw new Error('現在不是猜拳階段');
    if (!['rock', 'scissors', 'paper'].includes(choice)) throw new Error('猜拳選項不合法');
    if (playerIdx !== 0 && playerIdx !== 1) throw new Error('玩家編號錯誤');
    this.pendingFirstPlayer.choices[playerIdx] = choice;
    const { choices } = this.pendingFirstPlayer;
    if (choices[0] === undefined || choices[1] === undefined) return { waiting: true };
    const beats = { rock: 'scissors', scissors: 'paper', paper: 'rock' };
    if (choices[0] === choices[1]) {
      this.pendingFirstPlayer.lastResult = { tie: true, choices: { ...choices } };
      this.pendingFirstPlayer.choices = {};
      this.log.push({ type: 'rps-tie', choices: { ...choices } });
      return { tie: true };
    }
    const chooser = beats[choices[0]] === choices[1] ? 0 : 1;
    this.pendingFirstPlayer = { phase: 'choose', choices: { ...choices }, chooser,
      lastResult: { tie: false, choices: { ...choices }, chooser } };
    this.log.push({ type: 'rps', choices: { ...choices }, chooser });
    return { chooser };
  }

  // 擲幣替代：任一玩家觸發，隨機決定選擇權（seed 對局走確定性 rng）。
  coinToss(playerIdx) {
    if (!this.pendingFirstPlayer || this.pendingFirstPlayer.phase !== 'rps') throw new Error('現在不是決定先後攻階段');
    const chooser = this.rng() < 0.5 ? 0 : 1;
    this.pendingFirstPlayer = { phase: 'choose', choices: {}, chooser,
      lastResult: { coin: true, chooser } };
    this.log.push({ type: 'coin-toss', by: playerIdx, chooser });
    return { chooser };
  }

  chooseFirstPlayer(playerIdx, firstIdx) {
    if (!this.pendingFirstPlayer || this.pendingFirstPlayer.phase !== 'choose') throw new Error('現在不是選擇先後攻階段');
    if (this.pendingFirstPlayer.chooser !== playerIdx) throw new Error('由猜拳勝者選擇先後攻');
    if (firstIdx !== 0 && firstIdx !== 1) throw new Error('先攻玩家編號錯誤');
    this.firstPlayerIndex = firstIdx;
    this.activePlayerIndex = firstIdx;
    this.pendingFirstPlayer = null;
    this.log.push({ type: 'first-player', firstPlayer: firstIdx, chooser: playerIdx });
    this._setupAndStart();
  }

  _setupAndStart() {
    for (const p of this.players) {
      p.life = RULES.startingLifeCores;
      p.reserve = RULES.startingReserveCores + RULES.startingSoulCores;
    }
    for (const p of this.players) {
      const drawCount = p.setAsideContractCardId ? RULES.startingHandSize - 1 : RULES.startingHandSize;
      this._drawCard(p.index, drawCount);
    }
    for (const p of this.players) {
      if (p.setAsideContractCardId) {
        p.hand.push(p.setAsideContractCardId);
        this.log.push({ type: 'contract-to-hand', player: p.index, cardId: p.setAsideContractCardId });
      }
    }
    this.log.push({ type: 'game-start' });
    // 批次36 官方重抽（綜合規則 6-2-1-6/7）：先攻→後攻依序各可選擇
    // 重抽1次：手牌全回牌庫洗牌再抽4張。mulliganPhase 開啟時先停在
    // 開局前，等雙方決定完才進開始步驟；未開啟維持舊行為（測試/模擬）。
    if (this.mulliganPhase) {
      this.pendingMulligan = { order: [this.firstPlayerIndex, this.opponentIndex(this.firstPlayerIndex)], index: 0 };
      return;
    }
    this._runStepEntry();
  }

  // 目前等待重抽決定的玩家（null = 不在重抽階段）
  get mulliganPlayerIdx() {
    return this.pendingMulligan ? this.pendingMulligan.order[this.pendingMulligan.index] : null;
  }

  mulliganDecision(playerIdx, redraw) {
    if (!this.pendingMulligan) throw new Error('現在不是重抽階段');
    if (this.mulliganPlayerIdx !== playerIdx) throw new Error('還沒輪到你決定是否重抽');
    const p = this._p(playerIdx);
    if (redraw) {
      // 公開契約卡保留在手牌（永恆賽契約開局公開加入手牌），其餘全回
      // 牌庫洗牌重抽同張數，起始手牌維持4張。
      const keep = p.setAsideContractCardId && p.hand.includes(p.setAsideContractCardId)
        ? [p.setAsideContractCardId] : [];
      const returned = p.hand.filter((id) => !keep.includes(id) || keep.splice(keep.indexOf(id), 1).length === 0);
      // 上面 filter 對契約卡只保留1張，其餘同名照常回牌庫
      p.hand = p.setAsideContractCardId && p.hand.includes(p.setAsideContractCardId)
        ? [p.setAsideContractCardId] : [];
      p.deck = shuffle([...p.deck, ...returned], this.rng);
      this._drawCard(playerIdx, RULES.startingHandSize - p.hand.length);
    }
    this.log.push({ type: 'mulligan', player: playerIdx, redraw: !!redraw });
    this.pendingMulligan.index++;
    if (this.pendingMulligan.index >= this.pendingMulligan.order.length) {
      this.pendingMulligan = null;
      this._runStepEntry();
    }
  }

  _runStepEntry() {
    const step = this.currentStep;
    const active = this.activePlayerIndex;
    // 批次37：步驟觸發順序以官網為主——誘發效果（『〜ステップ開始時』等）
    // 先於回合起因處理（Core 獲得/抽牌/復甦）結算；結束步驟則先讓
    // 「このターン中」暫時效果失效，再觸發結束步驟效果。
    if (step === 'end') this._expireTurnEffects();
    this.log.push({ type: 'step', step, activePlayer: active, turn: this.turnNumber });
    if (step === 'start') this._checkAwakenings('turn-start');
    const stepTriggers = {
      start: ['startStepOwn', 'startStepBoth'],
      draw: ['drawStepOwn'],
      attack: ['attackStepStartOwn'],
      end: ['endStepOwn', 'endStepBoth'],
      core: ['coreStepOwn'],
      refresh: ['refreshStepOwn'],
    }[step];
    if (stepTriggers && this.winner === null) {
      for (const inst of [...this._p(active).field]) {
        this._fireEffects(active, inst, stepTriggers);
      }
    }
    if (this.winner === null) {
      const oppTriggers = {
        start: ['startStepOpp', 'startStepBoth'],
        end: ['endStepOpp', 'endStepBoth'],
        refresh: ['refreshStepOpp'],
      }[step];
      if (oppTriggers) {
        const oppIdx16 = this.opponentIndex(active);
        for (const inst of [...this._p(oppIdx16).field]) {
          this._fireEffects(oppIdx16, inst, oppTriggers);
        }
      }
    }
    if (step === 'start' && this.winner === null) {
      const oppIdx = this.opponentIndex(active);
      for (const inst of [...this._p(oppIdx).field]) {
        this._fireEffects(oppIdx, inst, ['turnOpp']);
      }
    }
    if (this.winner !== null) return;
    // ---- 回合起因處理（誘發效果之後）----
    if (step === 'core') {
      this._p(active).reserve += 1;
      for (const inst of this._p(active).field) {
        for (const { clause } of this._allClauses(inst)) {
          if (!this._clauseLvActive(clause, inst)) continue;
          for (const a of clause.actions) {
            if (a.type === 'coreStepBonus'
                && this._conditionMet(clause, active, inst)) {
              this._p(active).reserve += a.count;
            }
          }
        }
      }
    } else if (step === 'draw') {
      let drawCount = RULES.drawPerTurn;
      for (const inst of this._p(active).field) {
        for (const { clause } of this._allClauses(inst)) {
          if (!this._clauseLvActive(clause, inst)) continue;
          for (const a of clause.actions) if (a.type === 'drawBonus') drawCount += a.count;
        }
      }
      this._drawCard(active, drawCount);
    } else if (step === 'refresh') {
      const p = this._p(active);
      const coreLocked = [0, 1].some((idx) => this._p(idx).field.some((inst) =>
        this._allClauses(inst).some(({ clause }) =>
          clause.actions.some((a) => a.type === 'coreReturnLock'
            && (a.side === 'both' || idx !== active))
          && this._conditionMet(clause, idx, inst))));
      if (!coreLocked) {
        p.reserve += p.coreTrash;
        p.coreTrash = 0;
        if (p.soulCoreLocation === 'trash') this._setSoulCoreLocation(p, 'reserve');
      }
      for (const c of p.field) {
        if (c.heavyExhaustedTurn != null && c.heavyExhaustedTurn < this.turnCounter) {
          c.heavyExhaustedTurn = null;
          c.attackedThisTurn = false;
          c.blockedThisTurn = false;
          continue;
        }
        if (!this._refreshBlocked(active, c)) c.exhausted = false;
        c.attackedThisTurn = false;
        c.blockedThisTurn = false;
      }
    } else if (step === 'start') {
      this.burstSetThisTurn = 0;
      this._lifeLostThisTurn = {};
      this._attacksThisTurn = {};
      this._destroyedThisTurn = {};
      this._vanishedThisTurn = {};
      this._eventCounts = {};
      this._eventCards = {};
      // 批次38：牌庫歸零統一判定（開始步驟檢查；雙方同時為0平手）
      this._checkGameEnd('deck-out');
    }
    if (step === 'end' && this.winner === null) {
      for (let idx = 0; idx < 2; idx++) {
        const pl = this._p(idx);
        for (const inst of [...pl.field]) {
          if (inst.exileAtTurnEnd == null || inst.exileAtTurnEnd > this.turnCounter) continue;
          if (idx !== active && inst.exileAtTurnEnd === this.turnCounter) continue;
          pl.field.splice(pl.field.indexOf(inst), 1);
          pl.exileZone = [...(pl.exileZone || []), inst.cardId];
          this._placeReturnedCores(idx, inst.cores.length, 'reserve');
          this._returnSoulCore(pl, inst);
          this._releaseBraves(idx, inst);
          this.log.push({ type: 'exile-self-next-turn', player: idx, cardId: inst.cardId });
        }
      }
    }
  }

  // 批次37：結束步驟先失效「このターン中」暫時修正，再觸發結束效果。
  _expireTurnEffects() {
    for (const pl of this.players) {
      for (const c of pl.field) {
        if (c.bpModifiers) {
          c.bpModifiers = c.bpModifiers.filter((mod) => mod.expiresTurn > this.turnCounter);
        }
        if (c.unblockableTurn != null && c.unblockableTurn <= this.turnCounter) {
          c.unblockableTurn = null;
        }
      }
    }
  }

  // ---- 轉醒：掃描雙方場上卡片，符合條件的自動翻面（不需額外付費） ----
  _checkAwakenings(eventName) {
    for (const p of this.players) {
      for (const inst of p.field) {
        if (inst.awakened) continue;
        const card = this.db.getCard(inst.cardId);
        if (card.awakening && card.awakening.condition === eventName) {
          inst.cardId = card.awakening.afterId;
          inst.awakened = true;
          // 批次18：轉醒事件登錄（転醒したとき條件真判定）
          this._bumpEvent('tensho', p.index, 1, card.awakening.afterId);
          this.log.push({ type: 'awaken', player: p.index, uid: inst.uid, fromId: card.id, toId: card.awakening.afterId });
        }
      }
    }
  }

  _isFirstTurnOfGame() {
    return this.turnNumber === 1 && this.activePlayerIndex === this.firstPlayerIndex;
  }

  _stepSkipped(step) {
    // 先攻第一回合跳過 Core／攻擊／第二主要步驟（官方 First Turn Exception）。
    if (this._isFirstTurnOfGame() && ['core', 'attack', 'main2'].includes(step)) return true;
    // 永恆賽沒有第二主要步驟。
    if (this.format === 'eternal' && step === 'main2') return true;
    // 批次16：指定ステップを行えない（stepSkip 結算登錄，次回合該玩家跳過）
    if (this._stepSkipTurn && this._stepSkipTurn.step === step
        && this._stepSkipTurn.playerIdx === this.activePlayerIndex
        && this._stepSkipTurn.afterTurn < this.turnCounter) {
      this._stepSkipTurn = null;
      return true;
    }
    return false;
  }

  nextStep() {
    if (this.pendingFirstPlayer) throw new Error('先後攻尚未決定，不能推進步驟');
    if (this.pendingMulligan) throw new Error('重抽決定尚未完成，不能推進步驟');
    this._assertNoPendingChoice();
    if (this.winner !== null) return;
    this._expireBurstHint('nextStep');
    this.pendingUTriggerResult = null;
    do {
      this.stepIndex++;
      if (this.stepIndex >= TURN_STEPS.length) {
        this.stepIndex = 0;
        // 批次16：追加ターン（extraStep extraTurn，同一玩家再行一回合；
        // loseAfter 則追加回合結束時敗北）
        if (this._extraTurnFor === this.activePlayerIndex) {
          this._extraTurnFor = null;
          if (this._extraTurnLoseAfter) {
            this._extraTurnLoseAfter = false;
            this._loseAtTurnEndFor = this.activePlayerIndex;
          }
        } else if (this._loseAtTurnEndFor === this.activePlayerIndex) {
          const loser = this.activePlayerIndex;
          this._loseAtTurnEndFor = null;
          this._endGame(this.opponentIndex(loser), '追加ターンのエンドステップに敗北');
          return;
        } else {
          this.activePlayerIndex = this.opponentIndex(this.activePlayerIndex);
        }
        this.turnNumber++;
        this.turnCounter++;
        // 「這個回合中」的暫時修正到期清除
        for (const pl of this.players) {
          for (const c of pl.field) {
            if (c.bpModifiers) c.bpModifiers = c.bpModifiers.filter((mod) => mod.expiresTurn >= this.turnCounter);
            if (c.unblockableTurn != null && c.unblockableTurn < this.turnCounter) c.unblockableTurn = null;
          }
        }
      }
    } while (this._stepSkipped(this.currentStep));
    this._runStepEntry();
  }

  _assertGameRunning() {
    if (this.winner !== null) throw new Error('對局已經結束');
  }

  // 可攻擊／攔截的種類：精靈、究極、單獨召喚的 Brave（據點與魔法不行）。
  static COMBAT_TYPES = ['spirit', 'ultimate', 'brave'];

  hasClash(instance) {
    if (!instance) return false;
    if (instance.clash) return true;
    return this._allClauses(instance).some(({ clause: c }) =>
      this._clauseLvActive(c, instance) && c.actions.some((a) => a.type === 'clash'));
  }

  // mode: 'attack'（預設）或 'block'，限制條款分別判定不能攻擊/不能攔截
  canCombat(instance, mode = 'attack') {
    // 批次16：アタックステップ終了/そのステップ終了（本回合攻擊步驟已結束）
    if (mode === 'attack' && this.currentStep === 'attack'
        && ((this._endAttackStepRequested
            && this._endAttackStepTurn === this.turnCounter)
          || (this._endCurrentStepRequested
            && this._endCurrentStepTurn === this.turnCounter
            && this._endCurrentStep === 'attack'))) return false;
    const card = this.db.getCard(instance.cardId);
    if (instance.standby) return false; // 批次38 待機狀態不能攻擊/攔截
    if ((!Game.COMBAT_TYPES.includes(card.type) && !instance.animated) || instance.exhausted) return false;
    if (this._combatRestricted(instance, mode)) return false;
    // 批次8：付費攻防限制，付不起就不能攻/攔
    const due = this._combatPayDue(instance, mode);
    if (due.count > 0) {
      const ownerIdx = this.players.findIndex((pl) => pl.field.includes(instance));
      if (ownerIdx !== -1 && !this._canPayCombatCost(ownerIdx, instance, due)) return false;
    }
    return true;
  }

  // 批次8：付費攻防限制應付核心（相手はコアN個を置かなければ〜できない）。
  // 來源：對手場上連續條款（爆發/魔法結算型改走 _combatPayTurn 暫時旗標）。
  _combatPayDue(instance, mode) {
    const ownerIdx = this.players.findIndex((pl) => pl.field.includes(instance));
    const due = { count: 0, payFrom: 'reserve', to: 'trash' };
    if (ownerIdx === -1) return due;
    const card = this.db.getCard(instance.cardId);
    const applies = (a) => a.type === 'combatPayRestriction'
      && (a.mode === mode || a.mode === 'both')
      && (a.costMax == null || card.cost <= a.costMax)
      && (!a.uncombinedOnly || !instance.bravedWith?.length)
      && (!a.ultimateOnly || card.type === 'ultimate')
      && (!a.nonBlueOnly || !(card.colors || []).includes('blue'));
    const holderIdx = this.opponentIndex(ownerIdx);
    for (const inst of this._p(holderIdx).field) {
      for (const { clause } of this._allClauses(inst)) {
        if (clause.kind === 'burst' || clause.kind === 'magicMain' || clause.kind === 'magicFlash') continue;
        if (!this._clauseLvActive(clause, inst)) continue;
        // 攻擊時/自己攻擊步驟的付費攔截只在持有者攻擊中生效
        if (mode === 'block' && ['attack', 'attackStepOwn'].includes(clause.trigger)
            && !(this.activePlayerIndex === holderIdx && this.pendingAttack)) continue;
        // 批次9：攻擊者規格條件（雙色高費等）不成立時不收費
        if (/本来のコストが\d+以上の自分の/.test(clause.body)
            && !this._conditionMet(clause, holderIdx, inst)) continue;
        for (const a of clause.actions) {
          if (applies(a)) {
            due.count += a.count; due.payFrom = a.payFrom; due.to = a.to;
            // 批次9：破壞/疲勞自己精靈・棄手牌支付
            if (a.payKind) { due.payKind = a.payKind; due.exhaustedOnly = a.exhaustedOnly; }
            // 批次16：重疲労支付/場上或儲備核心支付
            if (a.heavy) due.heavy = true;
            if (a.fieldOrReserve) { due.payFrom = 'field'; due.to = 'trash'; }
          }
        }
      }
    }
    const temp = this._combatPayTurn;
    if (temp && temp.turn === this.turnCounter && temp.ownerIdx !== ownerIdx
        && (temp.mode === mode || temp.mode === 'both')) {
      due.count += temp.count; due.payFrom = temp.payFrom; due.to = temp.to;
      if (temp.payKind) due.payKind = temp.payKind;
    }
    return due;
  }

  _canPayCombatCost(ownerIdx, instance, due) {
    const p = this._p(ownerIdx);
    // 批次9：非核心支付（破壞/疲勞自己精靈、棄手牌）
    if (due.payKind === 'destroyOwn' || due.payKind === 'exhaustOwn') {
      const pool = p.field.filter((c) => c !== instance
        && Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)
        && (due.payKind === 'destroyOwn'
          ? (!due.exhaustedOnly || c.exhausted)
          : !c.exhausted));
      return pool.length >= due.count;
    }
    if (due.payKind === 'discardHand') return p.hand.length >= due.count;
    // 批次16：自己精靈核心全送棄核支付
    if (due.payKind === 'coreAllTrash') {
      return p.field.some((c) => c !== instance && c.cores.length > 0);
    }
    if (due.payKind === 'bottomDeckOwn') {
      return p.field.filter((c) => c !== instance
        && Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)).length >= due.count;
    }
    if (due.payFrom === 'life') return p.life > due.count;
    if (due.payFrom === 'field') {
      const fieldCores = p.field.reduce((s, c) => s + Math.max(0, c.cores.length - 1), 0);
      return p.reserve + fieldCores >= due.count;
    }
    return p.reserve >= due.count;
  }

  _payCombatCost(ownerIdx, instance, mode) {
    const due = this._combatPayDue(instance, mode);
    if (!due.count) return;
    const p = this._p(ownerIdx);
    if (!this._canPayCombatCost(ownerIdx, instance, due)) {
      throw new Error(mode === 'block' ? '核心不足，無法付費攔截' : '核心不足，無法付費攻擊');
    }
    // 批次16：核心全送棄核支付真結算
    if (due.payKind === 'coreAllTrash') {
      const victim = [...p.field]
        .filter((c) => c !== instance && c.cores.length > 0)
        .sort((a, b) => a.cores.length - b.cores.length)[0];
      if (victim) {
        p.coreTrash += victim.cores.length;
        victim.cores = [];
        this.log.push({ type: 'combat-pay', player: ownerIdx, mode, payKind: due.payKind, target: victim.cardId, targetPlayer: ownerIdx });
        this._vanishIfBelowMinLevel(ownerIdx, victim.uid);
      }
      return;
    }
    // 批次9：非核心支付真結算（挑損失最小的目標）
    if (due.payKind === 'destroyOwn' || due.payKind === 'exhaustOwn') {
      const pool = p.field.filter((c) => c !== instance
        && Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)
        && (due.payKind === 'destroyOwn'
          ? (!due.exhaustedOnly || c.exhausted)
          : !c.exhausted))
        .sort((a, b) => this.effectiveBp(a) - this.effectiveBp(b))
        .slice(0, due.count);
      for (const c of pool) {
        if (due.payKind === 'destroyOwn') this._destroy(ownerIdx, c.uid, 'effect', { byOpponent: false });
        else {
          c.exhausted = true;
          // 批次16：重疲労（回復步驟不回復，次次回復才回復近似）
          if (due.heavy) c.heavyExhaustedTurn = this.turnCounter;
          this._bumpEvent('exhausted', ownerIdx, 1, c.cardId);
        }
      }
      this.log.push({ type: 'combat-pay', player: ownerIdx, mode, count: due.count, payKind: due.payKind });
      return;
    }
    if (due.payKind === 'bottomDeckOwn') {
      const pool = p.field.filter((c) => c !== instance
        && Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type))
        .sort((a, b) => this.effectiveBp(a) - this.effectiveBp(b))
        .slice(0, due.count);
      for (const c of pool) {
        const idx = p.field.findIndex((x) => x.uid === c.uid);
        if (idx === -1) continue;
        p.field.splice(idx, 1);
        this._placeReturnedCores(ownerIdx, c.cores.length, 'reserve');
        this._returnSoulCore(p, c);
        this._releaseBraves(ownerIdx, c);
        p.deck.push(c.cardId);
        this._bumpEvent('bounced', ownerIdx, 1, c.cardId);
      }
      this.log.push({ type: 'combat-pay', player: ownerIdx, mode, count: due.count, payKind: due.payKind });
      return;
    }
    if (due.payKind === 'discardHand') {
      const sorted = p.hand.map((id, i) => ({ id, i, cost: this.db.getCard(id).cost }))
        .sort((a, b) => a.cost - b.cost).slice(0, due.count);
      const dropIdx = new Set(sorted.map((x) => x.i));
      p.hand = p.hand.filter((_, i) => !dropIdx.has(i));
      p.cardTrash.push(...sorted.map((x) => x.id));
      for (const x of sorted) this._bumpEvent('milled', ownerIdx, 1, x.id);
      this.log.push({ type: 'combat-pay', player: ownerIdx, mode, count: due.count, payKind: due.payKind });
      return;
    }
    let remaining = due.count;
    if (due.payFrom === 'life') {
      p.life -= remaining; remaining = 0;
    } else {
      const fromReserve = Math.min(p.reserve, remaining);
      this.spendReserve(p, fromReserve, { to: 'void' }); remaining -= fromReserve;
      if (remaining > 0) {
        // 場上核心支付：先扣攔截/攻擊者以外、核心最多的卡（保留最低1個）
        const pool = [...p.field].sort((a, b) => b.cores.length - a.cores.length);
        for (const c of pool) {
          while (remaining > 0 && c.cores.length > 1) { c.cores.pop(); remaining--; }
          if (!remaining) break;
        }
      }
    }
    if (due.to === 'trash') p.coreTrash += due.count;
    this.log.push({ type: 'combat-pay', player: ownerIdx, mode, count: due.count });
  }

  // 批次8：フラッシュタイミングを先に行う 持有者取得 Flash 優先權
  _flashPriorityFirstIdx() {
    for (let idx = 0; idx < 2; idx++) {
      for (const inst of this._p(idx).field) {
        if (this._allClauses(inst).some(({ clause }) =>
          this._clauseLvActive(clause, inst)
          && clause.actions.some((a) => a.type === 'flashPriorityFirst'))) return idx;
      }
    }
    return null;
  }

  _combatRestricted(instance, mode = 'attack') {
    // 結算型鎖定（combatLock 指定對象）
    if (instance.combatLockTurn === this.turnCounter) {
      if (mode === 'attack' && instance.combatLockAttack) return true;
      if (mode === 'block' && instance.combatLockBlock) return true;
    }
    const ownerIdx = this.players.findIndex((pl) => pl.field.includes(instance));
    const checkClause = (holder, clause) => {
      if (!this._clauseLvActive(clause, holder)) return false;
      for (const action of clause.actions) {
        if (action.type !== 'combatRestriction') continue;
        if (action.spiritStateOnly && instance.bravedWith?.length) continue;
        if (mode === 'attack' && !action.cannotAttack) continue;
        if (mode === 'block' && !action.cannotBlock) continue;
        if (action.bpMax != null && this.effectiveBp(instance) > action.bpMax) continue;
        return true;
      }
      return false;
    };
    for (const { clause } of this._allClauses(instance)) {
      const scoped = clause.actions.some((a) => a.type === 'combatRestriction'
        && (a.scope === 'self' || a.scope === 'ownAll' || !a.scope));
      if (scoped && checkClause(instance, clause)) return true;
    }
    if (ownerIdx !== -1) {
      // 自己場上全體限制 / 對手場上「相手のスピリットすべては〜できない」
      for (let idx = 0; idx < 2; idx++) {
        for (const inst of this._p(idx).field) {
          if (inst === instance) continue;
          for (const { clause } of this._allClauses(inst)) {
            const applies = clause.actions.some((a) => a.type === 'combatRestriction'
              && ((a.scope === 'ownAll' && idx === ownerIdx)
                || (a.scope === 'opponentAll' && idx !== ownerIdx)));
            if (applies && checkClause(inst, clause)) return true;
          }
        }
      }
    }
    return false;
  }

  // 批次5：回復制限判定（自身條款或任一場上全體條款）
  _refreshBlocked(ownerIdx, instance) {
    for (const { clause } of this._allClauses(instance)) {
      if (!this._clauseLvActive(clause, instance)) continue;
      if (clause.actions.some((a) => a.type === 'refreshRestriction' && a.scope === 'self')
          && this._conditionMet(clause, ownerIdx, instance)) return true;
    }
    for (let idx = 0; idx < 2; idx++) {
      for (const inst of this._p(idx).field) {
        for (const { clause } of this._allClauses(inst)) {
          if (!this._clauseLvActive(clause, inst)) continue;
          if (!this._conditionMet(clause, idx, inst)) continue;
          for (const a of clause.actions) {
            if (a.type !== 'refreshRestriction') continue;
            if (a.scope === 'both') return true;
            if (a.scope === 'own' && idx === ownerIdx) return true;
            if (a.scope === 'opponent' && idx !== ownerIdx) return true;
          }
        }
      }
    }
    return false;
  }

  // 批次5：場上實例關鍵字（卡面【X】+ keywordTreat 取得）
  _instanceKeywords(instance) {
    const card = this.db.getCard(instance.cardId);
    const kws = new Set();
    for (const m of (card.text || '').matchAll(/【([^】：]+)(?:：[^】]*)?】/g)) kws.add(m[1]);
    for (const m of (card.text || '').matchAll(/【(タイプ：[^】]+)】/g)) kws.add(m[1]);
    for (const { clause } of this._allClauses(instance)) {
      for (const a of clause.actions) if (a.type === 'keywordTreat' && !a.scope) kws.add(a.keyword);
    }
    // 批次16：關鍵字賦予全體型（自分の【K】すべてに【X】を加える等）
    const ownerIdxKw = this._ownerIdxOf(instance);
    if (ownerIdxKw !== -1) {
      for (const { idx, action } of this._scanFieldActions('keywordTreat',
        { checkCondition: false })) {
        if (!action.scope) continue;
        if (action.scope === 'ownKeywordAll' && idx === ownerIdxKw
            && (!action.fromKeyword || kws.has(action.fromKeyword))) {
          kws.add(action.keyword);
        }
        if (action.scope === 'ownAll' && idx === ownerIdxKw) kws.add(action.keyword);
      }
      // 批次16：關鍵字喪失（【K】を無いものとして扱い、新たに得ることもない）
      for (const { idx, action } of this._scanFieldActions('loseTrait',
        { checkCondition: false })) {
        if (!action.keyword) continue;
        const cardKw = this.db.getCard(instance.cardId);
        if (action.costMax != null && cardKw.cost > action.costMax) continue;
        const applies = action.scope === 'bothAll'
          || (action.scope === 'opponentAll' && idx !== ownerIdxKw)
          || (action.scope === 'ownAll' && idx === ownerIdxKw)
          || (!action.scope && idx === ownerIdxKw);
        if (applies) kws.delete(action.keyword);
      }
    }
    return [...kws];
  }

  // 批次5：Lv 視為高 N 級（lvTreat lvBonus），以原始 Lv 判定條款啟用避免遞迴
  _lvBonus(instance, baseLv) {
    // 批次16：掃描 lvTreat 時 clause Lv 判定會回呼 levelOf→_lvBonus，
    // 以 uid 守衛＋baseLvOnly 掃描斷開遞迴
    if (!this._computingLvBonus) this._computingLvBonus = new Set();
    if (this._computingLvBonus.has(instance.uid)) return 0;
    this._computingLvBonus.add(instance.uid);
    try {
    let bonus = 0;
    for (const { clause } of this._allClauses(instance)) {
      if (clause.lv && (baseLv < clause.lv.min || baseLv > clause.lv.max)) continue;
      for (const a of clause.actions) if (a.type === 'lvTreat' && a.lvBonus) bonus = Math.max(bonus, a.lvBonus);
    }
    // 批次16：最高Lvとして扱う（maxLv）/指定對象Lv+（ownTarget）
    const cardLv = this.db.getCard(instance.cardId);
    const maxLv = Math.max(1, ...(cardLv.bpLevels || []).map((l) => l.lv));
    for (const { clause } of this._allClauses(instance)) {
      for (const a of clause.actions) {
        if (a.type === 'lvTreat' && a.maxLv) bonus = Math.max(bonus, maxLv - baseLv);
      }
    }
    const ownerIdxLv = this._ownerIdxOf(instance);
    if (ownerIdxLv !== -1) {
      for (const { idx, action } of this._scanFieldActions('lvTreat',
        { checkCondition: false, baseLvOnly: true })) {
        if (idx !== ownerIdxLv) continue;
        if (action.scope === 'ownAll' && action.maxLv
            && (!action.family
              || this._instanceFamilies(instance).includes(action.family))) {
          bonus = Math.max(bonus, maxLv - baseLv);
        }
        if (action.scope === 'ownTarget' && action.lvBonus) {
          bonus = Math.max(bonus, action.lvBonus);
        }
      }
    }
    return bonus;
    } finally {
      this._computingLvBonus.delete(instance.uid);
    }
  }

  // 攻擊未被攔截時造成的生命傷害＝攻擊卡的符號數。資料目前沒有符號數欄位，
  // 先以「顏色數（上限2，六色卡視為1）」近似；日後資料補上 symbolCount 會優先使用。
  symbolCount(card) {
    if (Number.isInteger(card.symbolCount)) return card.symbolCount;
    if (Array.isArray(card.symbols)) return card.symbols.length;
    if ((card.keywords || []).includes('doubleAttack')) return 2;
    const colors = (card.colors || []).length;
    const base = (colors === 0 || colors >= 6) ? 1 : Math.min(colors, 2);
    return base;
  }

  // 打出一張卡實際需要的儲備核心：折抵後費用＋召喚時最低放置能量。
  playCost(playerIdx, card) {
    const isFieldCard = ['spirit', 'nexus', 'ultimate', 'brave'].includes(card.type);
    const minCores = isFieldCard ? this._minCoresRequired(card) : 0;
    const alleviation = this._costAlleviationAmount(playerIdx, card);
    // 對手場上「相手の〜コスト+Nする」連續型費用增加
    let costUp = 0;
    const opp = this._p(this.opponentIndex(playerIdx));
    for (const inst of opp.field) {
      for (const { clause } of this._allClauses(inst)) {
        if (!this._clauseLvActive(clause, inst)) continue;
        for (const a of clause.actions) if (a.type === 'costUp') costUp += a.amount;
      }
    }
    // 批次5：自己場上費用減少、魔法免費使用、卡片自身費用固定
    let costDown = 0;
    for (const inst of this._p(playerIdx).field) {
      for (const { clause } of this._allClauses(inst)) {
        if (!this._clauseLvActive(clause, inst)) continue;
        for (const a of clause.actions) {
          if (a.type === 'costDown') costDown += a.amount;
          if (a.type === 'freeMagicUse' && card.type === 'magic') costDown += 99;
        }
      }
    }
    // 批次8：手牌費用修正（場上條款：具名/系統/顏色種類減費與固定費用；
    // お互いの手札固定型掃描雙方場上）＋自身依對手計數減費
    let namedDown = 0, namedSet = null;
    const matchesNamed = (a) =>
      (!a.name || card.name.includes(a.name))
      && (!a.family || (card.family || []).includes(a.family))
      && (!a.color || (card.colors || []).includes(a.color))
      && (!a.cardType || card.type === a.cardType);
    for (let idx = 0; idx < 2; idx++) {
      for (const inst of this._p(idx).field) {
        for (const { clause } of this._allClauses(inst)) {
          if (!this._clauseLvActive(clause, inst)) continue;
          for (const a of clause.actions) {
            if (a.type === 'costDownNamed' && idx === playerIdx && matchesNamed(a)) {
              namedDown += a.amount;
            }
            if (a.type === 'costSetNamed' && !a.fieldOnly && !a.targeted && (a.both || idx === playerIdx) && matchesNamed(a)) {
              // 批次9：コストを自分のライフと同じ数にする
              // 批次16：お互いのライフ合計と同じ数にする
              const setCost = a.costFromLifeBoth
                ? this.players.reduce((sum, pl) => sum + pl.life, 0)
                : a.costFromLife ? this._p(playerIdx).life : a.cost;
              namedSet = namedSet == null ? setCost : Math.min(namedSet, setCost);
            }
            // 批次9：具名全體費用增加（自分のスピリットの「X」すべてのコスト+N）
            if (a.type === 'costUpNamed' && !a.fieldOnly && idx === playerIdx
                && a.name && card.name.includes(a.name)) {
              namedDown -= a.amount;
            }
            // 批次15：雙方手札魔法全體加費（お互いの手札にあるマジック
            // カードすべてをコスト+Nする，持有者在任一方都生效）
            if (a.type === 'costUpNamed' && !a.fieldOnly && a.both
                && (!a.cardType || card.type === a.cardType)
                && (!a.colorExcept || !(card.colors || []).includes(a.colorExcept))
                && (!a.name || card.name.includes(a.name))) {
              namedDown -= a.amount;
            }
          }
        }
      }
    }
    // 批次10b：手札/手元使用額外費用（トラッシュN枚につき+1）／魔法使用支付
    for (const inst of opp.field) {
      for (const { clause } of this._allClauses(inst)) {
        if (!this._clauseLvActive(clause, inst)) continue;
        if (!this._conditionMet(clause, this.opponentIndex(playerIdx), inst)) continue;
        for (const a of clause.actions) {
          if (a.type === 'costUpPerTrash') {
            namedDown -= Math.floor(this._p(playerIdx).cardTrash.length / a.per);
          }
          if (a.type === 'magicUsePay' && (card.type === 'magic' || a.kind === 'card')) namedDown -= a.count;
        }
      }
    }
    // 批次10：Flash額外費用（對手場上條款，攻擊步驟魔法限定）
    if (card.type === 'magic' && this.currentStep === 'attack') {
      for (const inst of opp.field) {
        for (const { clause } of this._allClauses(inst)) {
          if (!this._clauseLvActive(clause, inst)) continue;
          for (const a of clause.actions) {
            if (a.type === 'flashCostUp') namedDown -= a.amount;
          }
        }
      }
    }
    for (const clause of parseCardEffects(card)) {
      for (const a of clause.actions) {
        if (a.type === 'costDownPerCounter') {
          namedDown += (this._p(this.opponentIndex(playerIdx)).counter || 0) * a.amount;
        }
        // 批次10：自身費用依數量減少（1体につき-N、最大-M）
        if (a.type === 'costDownPerCount') {
          let n = 0;
          // 批次16：依數量減費新種類真計數
          if (a.per === 'ownHandNamed') {
            n = this._p(playerIdx).hand.filter((id) =>
              this.db.getCard(id).name.includes(a.name)).length;
          } else if (a.per === 'nexusAndTrashNexus') {
            n = this._p(playerIdx).field.filter((c) =>
              this.db.getCard(c.cardId).type === 'nexus').length
              + this.players.reduce((sum, pl) => sum + pl.cardTrash.filter((id) =>
                this.db.getCard(id).type === 'nexus').length, 0);
          } else if (a.per === 'ownFamilyNexus') {
            n = this._p(playerIdx).field.filter((c) =>
              this.db.getCard(c.cardId).type === 'nexus'
              && this._instanceFamilies(c).includes(a.family)).length;
          } else if (a.per === 'ownNamedCores') {
            n = this._p(playerIdx).field
              .filter((c) => this._instanceNames(c).some((x) => x.includes(a.name)))
              .reduce((sum, c) => sum + c.cores.length, 0);
          } else if (a.per === 'ownColorNexus') {
            n = this._p(playerIdx).field.filter((c) =>
              this.db.getCard(c.cardId).type === 'nexus'
              && this.instanceColors(c).includes(a.color)).length;
          } else if (a.per === 'ownNameSpirit') {
            n = this._p(playerIdx).field.filter((c) =>
              Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)
              && this._instanceNames(c).some((x) => x.includes(a.name))).length;
          } else if (a.per === 'ownFamilySpirit') {
            n = this._p(playerIdx).field.filter((c) =>
              Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)
              && this._instanceFamilies(c).includes(a.family)).length;
          } else if (a.per === 'oppUnderCards') {
            n = 0; // 場上費用修正，_matchesSpec 處理
          } else if (a.per === 'oppLocked') {
            n = opp.field.filter((c) => this._combatRestricted(c, 'attack')
              || this._combatRestricted(c, 'block')).length;
          } else if (a.per === 'ownKeyword') {
            n = this._p(playerIdx).field.filter((c) =>
              this._instanceKeywords(c).includes(a.keyword)).length;
          } else {
            n = opp.field.filter((c) =>
              Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)).length;
          }
          const down = n * a.amount;
          namedDown += a.cap != null ? Math.min(down, a.cap) : down;
        }
        // 批次9：自身費用＝生命
        if (a.type === 'costSetNamed' && a.selfOnly && a.costFromLife) {
          const setCost = this._p(playerIdx).life;
          namedSet = namedSet == null ? setCost : Math.min(namedSet, setCost);
        }
      }
    }
    // 批次9：攻擊時結算型免費魔法旗標
    if (card.type === 'magic' && this._freeMagicTurn
        && this._freeMagicTurn.turn === this.turnCounter
        && this._freeMagicTurn.playerIdx === playerIdx) {
      namedSet = 0;
    }
    // 批次9：魔法結算型費用固定（このターンの間…コストをライフと同じ数にする）
    for (const flag of this._costSetTurn || []) {
      if (flag.turn !== this.turnCounter || flag.playerIdx !== playerIdx) continue;
      if (matchesNamed(flag)) {
        const setCost = flag.costFromLife ? this._p(playerIdx).life : flag.cost;
        namedSet = namedSet == null ? setCost : Math.min(namedSet, setCost);
      }
    }
    // 批次16：開啟/破棄卡費用修正（cardCostModify 登錄）＋效果費用減免
    const ccm16 = this._cardCostModifyDelta(playerIdx, card);
    namedDown -= ccm16.delta;
    if (ccm16.setCost != null) {
      namedSet = namedSet == null ? ccm16.setCost : Math.min(namedSet, ccm16.setCost);
    }
    for (const { idx, action } of this._scanFieldActions('effectCostDown')) {
      if (idx === playerIdx) namedDown += action.amount || 0;
    }
    let finalCost = Math.max(0, card.cost + costUp - alleviation - costDown - namedDown);
    if (namedSet != null) finalCost = Math.min(finalCost, namedSet);
    // 批次16：魂核心全額支付/對手儲備支付（費用視為1，近似記錄）
    for (const clause of parseCardEffects(card)) {
      for (const a of clause.actions) {
        if (a.type === 'soulPayAll' && (!a.magicOnly || card.type === 'magic')) {
          finalCost = Math.min(finalCost, 1);
        }
        if (a.type === 'oppReservePay'
            && (!a.family || (card.family || []).includes(a.family))) {
          finalCost = Math.min(finalCost, Math.max(0, finalCost - opp.reserve));
        }
      }
    }
    for (const { idx, action } of this._scanFieldActions('soulPayAll')) {
      if (idx === playerIdx && (!action.magicOnly || card.type === 'magic')) {
        finalCost = Math.min(finalCost, 1);
      }
    }
    for (const { idx, action } of this._scanFieldActions('oppReservePay')) {
      if (idx === playerIdx
          && (!action.family || (card.family || []).includes(action.family))) {
        finalCost = Math.min(finalCost, Math.max(0, finalCost - opp.reserve));
      }
    }
    for (const clause of parseCardEffects(card)) {
      const cs = clause.actions.find((a) => a.type === 'costSet' && !a.fieldOnly);
      if (!cs) continue;
      // 條件型費用固定只在可判定條件成立時套用（其餘近似套用）
      if (/アルティメットがいる/.test(clause.body)
          && !this._p(playerIdx).field.some((i) => this.db.getCard(i.cardId).type === 'ultimate')) continue;
      if (/アタックしている間/.test(clause.body) && !this.pendingAttack) continue;
      // 批次10：具名存在/使用時等可判定條件以 playingCard 脈絡判定
      if (/がいる間|があるとき|を使用するとき|があれば|がある間|がいるとき|がいれば/.test(clause.body)
          && !this._conditionMet(clause, playerIdx,
            { uid: 'playcost', cardId: card.id, cores: [], kourinStack: [card.id] },
            { playingCard: card })) continue;
      // 批次16：アクセルコスト固定/場上非該色精靈存在時費用固定
      if (cs.accel && this.currentStep !== 'attack') continue;
      if (cs.colorExceptField
          && !this._p(playerIdx).field.some((i) =>
            Game.COMBAT_TYPES.includes(this.db.getCard(i.cardId).type)
            && !this.instanceColors(i).includes(cs.colorExceptField))) continue;
      finalCost = Math.min(finalCost, cs.cost);
    }
    // ソウルマジック：自己場上有該色符號時，費用視為 1（近似官方ソウルコア支付）
    if (card.type === 'magic') {
      for (const clause of parseCardEffects(card)) {
        const sm = clause.actions.find((a) => a.type === 'soulMagic');
        if (sm && this._p(playerIdx).field.some((inst) => this.instanceColors(inst).includes(sm.color))) {
          finalCost = Math.min(finalCost, 1);
        }
      }
    }
    // 批次15：召喚最低支付（コストを支払わなければ召喚できない等，
    // 費用折抵/固定不得低於最低支付）
    for (const clause of parseCardEffects(card)) {
      for (const a of clause.actions) {
        if (a.type === 'summonPayLock') {
          finalCost = Math.max(finalCost, a.minCost || 1);
        }
      }
    }
    return { finalCost, minCores, alleviation, total: finalCost + minCores };
  }

  _tenshoRequirement(card) {
    for (const clause of parseCardEffects(card)) {
      const m = clause.body.match(/転召[:：]コスト(\d+)以上\/(トラッシュ|ボイド|指定場所)/);
      if (m) return { costMin: Number(m[1]), to: m[2] };
    }
    return null;
  }

  // 批次5：打出限制（召喚/配置/魔法/手札使用不可、魔法每回合1次）
  _playRestrictionBlocks(playerIdx, card, fromZone = null) {
    // 批次9：魔法使用後主要步驟結束（本回合不能再打出）
    if (this._mainStepEndedTurn === this.turnCounter
        && playerIdx === this.activePlayerIndex
        && ['main', 'main2'].includes(this.currentStep)) return true;
    if (this._endCurrentStepRequested
        && this._endCurrentStepTurn === this.turnCounter
        && this._endCurrentStep === this.currentStep
        && ['main', 'main2'].includes(this.currentStep)) return true;
    // 批次8：自身使用限制（『自分のアタックステップ』でしか使えない）
    for (const clause of parseCardEffects(card)) {
      for (const a of clause.actions) {
        // 批次11：メインステップで使用できない
        if (a.type === 'mainStepLock' && ['main', 'main2'].includes(this.currentStep)) return true;
        if (a.type === 'useRestriction' && a.notOwnTurn
            && playerIdx === this.activePlayerIndex) return true;
        // 批次15：使用條件限定（自己精靈0體且棄卻區精靈0枚時才能用）
        if (a.type === 'useRestriction' && a.onlyWhenEmpty) {
          const pp = this._p(playerIdx);
          const spirits = pp.field.filter((c) =>
            Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)).length;
          const trashSpirits = pp.cardTrash.filter((id) =>
            this.db.getCard(id).type === 'spirit').length;
          if (spirits > 0 || trashSpirits > 0) return true;
        }
        if (a.type !== 'useRestriction' || !a.step) continue;
        const isOwn = this.activePlayerIndex === playerIdx;
        if (a.step === 'attackStepOwn' && !(isOwn && this.currentStep === 'attack')) return true;
        if (a.step === 'attackStepOpp' && !(!isOwn && this.currentStep === 'attack')) return true;
      }
    }
    for (let idx = 0; idx < 2; idx++) {
      for (const inst of this._p(idx).field) {
        for (const { clause } of this._allClauses(inst)) {
          if (!this._clauseLvActive(clause, inst)) continue;
          for (const a of clause.actions) {
            if (a.type !== 'playRestriction' || a.freeOnly) continue;
            if (a.target === 'opponent' && idx === playerIdx) continue;
            if (a.target === 'own' && idx !== playerIdx) continue;
            // 批次16：手元カード使用不可/非魔法手札使用不可/攔截前Flash費用下限
            if (a.handZoneOnly && fromZone !== 'handZone') continue;
            if (a.nonMagicOnly && card.type === 'magic') continue;
            if (a.preBlockFlash) {
              const inPreBlock = this.currentStep === 'attack'
                && this.pendingAttack?.flashPhase === 'preBlock';
              if (!inPreBlock) continue;
            }
            if (a.trashMagicColor) {
              const trashColors = new Set(this._p(playerIdx).cardTrash
                .filter((id) => this.db.getCard(id).type === 'magic')
                .flatMap((id) => this.db.getCard(id).colors || []));
              if (!(card.colors || []).some((col) => trashColors.has(col))) continue;
            }
            if (a.kind === 'magic' && card.type !== 'magic') continue;
            if (a.kind === 'nexus' && card.type !== 'nexus') continue;
            if (a.kind === 'summon' && !['spirit', 'ultimate', 'brave'].includes(card.type)) continue;
            if (a.types && !a.types.includes(card.type)) continue;
            if (a.costMax != null && card.cost > a.costMax) continue;
            if (a.costMin != null && card.cost < a.costMin) continue;
            if (a.costs && !a.costs.includes(card.cost)) continue;
            if (a.colorExcept && (card.colors || []).includes(a.colorExcept)) continue;
            // 批次15：同色魔法限定／費用+顏色限定召喚封鎖
            if (a.sameColorOnly) {
              const fieldColors = new Set();
              for (const c of this._p(playerIdx).field) {
                if (this.instanceSymbolCount(c) > 0) {
                  for (const col of this.instanceColors(c)) fieldColors.add(col);
                }
              }
              if ((card.colors || []).some((col) => fieldColors.has(col))) continue;
            }
            if (a.colors?.length
                && !(card.colors || []).some((col) => a.colors.includes(col))) continue;
            // 批次15：條件型打出限制先判定條件（攻擊中/戰鬥中等）
            if (!this._conditionMet(clause, idx, inst)) continue;
            // 批次11：フラッシュタイミング以外使用不可／系統を持たないカード使用不可
            if (a.flashOnly && this.currentStep === 'attack') continue;
            if (a.familyNot && (card.family || []).includes(a.familyNot)) continue;
            if (a.oncePerTurn) {
              const used = this._magicUsedTurn?.[playerIdx];
              if (used && used.turn === this.turnCounter && used.count >= 1) return true;
              continue;
            }
            return true;
          }
        }
      }
    }
    return false;
  }

  // 免費召喚是否被「コストを支払わずに召喚できない」擋下
  _freeSummonBlocked(playerIdx, cardType = null) {
    for (let idx = 0; idx < 2; idx++) {
      for (const inst of this._p(idx).field) {
        for (const { clause } of this._allClauses(inst)) {
          if (!this._clauseLvActive(clause, inst)) continue;
          for (const a of clause.actions) {
            if (a.type !== 'playRestriction' || !a.freeOnly) continue;
            if (a.target === 'opponent' && idx === playerIdx) continue;
            if (a.target === 'own' && idx !== playerIdx) continue;
            if (cardType && a.types && !a.types.includes(cardType)) continue;
            if (a.kind === 'magic') continue;
            return true;
          }
        }
      }
    }
    return false;
  }

  canAffordPlay(playerIdx, card) {
    if (this._playRestrictionBlocks(playerIdx, card)) return false;
    if (['spirit', 'nexus', 'ultimate', 'brave'].includes(card.type)
        && !this._textSummonConditionMet(playerIdx, card)) return false;
    const tensho = this._tenshoRequirement(card);
    if (tensho && !this._p(playerIdx).field.some((c) =>
      Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)
      && this.db.getCard(c.cardId).cost >= tensho.costMin)) return false;
    const cost = this.playCost(playerIdx, card);
    // 批次37：官方費用可用場上核心支付（綜合規則11-1-1-5），最低 Lv
    // 放置核心亦可由場上超額核心轉移；總額以儲備＋場上超額計。
    if (this._fieldPayLocked(playerIdx)) {
      return this._p(playerIdx).reserve >= cost.total;
    }
    if (this._reservePayLocked(playerIdx)) {
      return this._fieldPayableCores(playerIdx) >= cost.total;
    }
    return this._p(playerIdx).reserve + this._fieldPayableCores(playerIdx) >= cost.total;
  }

  // 批次10b：相手はリザーブからコストを支払えない
  _reservePayLocked(playerIdx, card = null) {
    const oppIdx = this.opponentIndex(playerIdx);
    return this._p(oppIdx).field.some((inst) =>
      this._allClauses(inst).some(({ clause }) =>
        this._clauseLvActive(clause, inst)
        && clause.actions.some((a) => a.type === 'reservePayLock'
          // 批次16：全額儲備支付型（fieldPayLock）不是儲備封鎖；
          // 魔法限定型只封鎖魔法費用
          && !a.fieldPayLock
          && (!a.magicOnly || !card || card.type === 'magic'))
        && this._conditionMet(clause, oppIdx, inst)));
  }

  // 批次16：コストはすべてリザーブから支払われなくてはならない
  _fieldPayLocked(playerIdx) {
    const oppIdx = this.opponentIndex(playerIdx);
    return this._p(oppIdx).field.some((inst) =>
      this._allClauses(inst).some(({ clause }) =>
        this._clauseLvActive(clause, inst)
        && clause.actions.some((a) => a.type === 'reservePayLock' && a.fieldPayLock)
        && this._conditionMet(clause, oppIdx, inst)));
  }

  _fieldPayableCores(playerIdx) {
    return this._p(playerIdx).field.reduce((sum, inst) =>
      sum + Math.max(0, inst.cores.length
        - this._minCoresRequired(this.db.getCard(inst.cardId))), 0);
  }

  // ---- 批次29：儲備核心統一支出入口 ----
  // 所有「從儲備扣核心」的路徑（召喚/配置/魔法費用、最低 Lv 放置、
  // 煌臨移動、效果支付、棄核等）都應走這裡，避免各處直接 p.reserve -= n
  // 造成魂核心位置（soulCoreLocation/soulCoreInReserve）與實際去向脫節。
  // 規則：一般核心優先；opts.soul 指定、或一般核心不足時才動用魂核心。
  // 動用魂核心時依去向同步位置：
  //   opts.target（場上卡 instance）→ 魂核心放到該卡（target.soulCore=true，
  //     位置=target.uid；呼叫端仍負責把核心數 push 到 target.cores）
  //   opts.to === 'life' → 位置 'life'；'exile'/'void' → 位置 'exile'
  //   其他（'trash' 付掉區，預設）→ 位置 'trash'，回復步驟隨核心回儲備
  // opts.to === 'trash' 時同時 coreTrash += 實際支出數；其他去向不動 coreTrash
  // （呼叫端自行處理核心落點數量）。支出數以儲備現有量為上限（不足時只扣
  // 現有量，需要全額的呼叫端應先自行檢查，與既有各路徑行為一致）。
  // opts.soulCountedInReserve=false：魂核心位置雖記為 reserve、但其數量
  // 尚未計入 p.reserve 的過渡狀態（如 Encore 核心回儲備前），此時儲備
  // 全數視為一般核心，避免誤判動用魂核心。
  // 回傳 { spent, usedSoul }。
  spendReserve(player, n, opts = {}) {
    const p = typeof player === 'number' ? this._p(player) : player;
    const want = Math.max(0, Math.floor(n) || 0);
    const spent = Math.min(want, Math.max(0, p.reserve));
    if (spent <= 0) return { spent: 0, usedSoul: false };
    const soulInReserve = p.soulCoreLocation === 'reserve'
      || (p.soulCoreLocation === undefined && p.soulCoreInReserve !== false);
    const normal = opts.soulCountedInReserve === false
      ? p.reserve
      : Math.max(0, p.reserve - (soulInReserve ? 1 : 0));
    const usedSoul = soulInReserve && (!!opts.soul || spent > normal);
    p.reserve -= spent;
    if (opts.to === 'trash') p.coreTrash += spent;
    if (usedSoul) {
      if (opts.target) {
        opts.target.soulCore = true;
        this._setSoulCoreLocation(p, opts.target.uid);
      } else if (opts.to === 'life') {
        this._setSoulCoreLocation(p, 'life');
      } else if (opts.to === 'exile' || opts.to === 'void') {
        this._setSoulCoreLocation(p, 'exile');
      } else if (opts.to === 'transfer') {
        // 核心轉給對手儲備（如神託轉向）：魂核心本身不歸對手，記為付掉區，
        // 回復步驟回自己儲備（近似；避免魂核心永久消失或變成對手的）。
        this._setSoulCoreLocation(p, 'trash');
      } else {
        this._setSoulCoreLocation(p, 'trash');
      }
    } else if (p.soulCoreLocation !== undefined) {
      // 同步相容旗標，修復舊路徑可能留下的 soulCoreInReserve 脫節。
      p.soulCoreInReserve = p.soulCoreLocation === 'reserve';
    }
    return { spent, usedSoul };
  }

  // ---- 費用支付 ----
  // 批次37：付費來源規劃。官方費用可由儲備或場上核心支付
  // （綜合規則11-1-1-5/11-2-1-5/11-3-1-5），最低 Lv 放置核心亦可由
  // 場上超額核心轉移。paySources=[{uid,count}] 指定場上來源（UI 選擇、
  // 線上由伺服器以同一引擎驗證）；未指定時儲備優先、不足自動用場上
  // 超額核心（保留各卡最低 Lv 核心，不使來源消滅）。
  _planPayment(playerIdx, total, paySources = null) {
    const p = this._p(playerIdx);
    const fieldTakes = new Map();
    if (Array.isArray(paySources) && paySources.length) {
      let fieldSum = 0;
      for (const src of paySources) {
        const count = Math.floor(src?.count);
        if (!src?.uid || !Number.isInteger(count) || count <= 0) {
          throw new Error('付費來源不合法');
        }
        const inst = p.field.find((c) => c.uid === src.uid);
        if (!inst) throw new Error('付費來源不在自己場上');
        const excess = Math.max(0, inst.cores.length
          - this._minCoresRequired(this.db.getCard(inst.cardId), inst));
        const already = fieldTakes.get(src.uid) || 0;
        if (already + count > excess) throw new Error('付費來源核心不足（須保留最低 Lv 核心）');
        fieldTakes.set(src.uid, already + count);
        fieldSum += count;
      }
      if (fieldSum > total) throw new Error('付費來源超過應付總額');
      const reserveTake = total - fieldSum;
      if (reserveTake > p.reserve) throw new Error('儲備核心不足，無法支付費用');
      if (this._fieldPayLocked(playerIdx) && fieldSum > 0) {
        throw new Error('效果限制：費用必須全部從儲備支付');
      }
      if (this._reservePayLocked(playerIdx) && reserveTake > 0) {
        throw new Error('效果限制：不能從儲備支付費用');
      }
      return { reserveTake, fieldTakes };
    }
    if (this._fieldPayLocked(playerIdx)) {
      if (p.reserve < total) throw new Error('儲備核心不足，無法支付費用');
      return { reserveTake: total, fieldTakes };
    }
    if (this._reservePayLocked(playerIdx)) {
      let remaining = total;
      const sorted = [...p.field].sort((a, b) => b.cores.length - a.cores.length);
      for (const inst of sorted) {
        if (remaining <= 0) break;
        const excess = Math.max(0, inst.cores.length
          - this._minCoresRequired(this.db.getCard(inst.cardId), inst));
        const take = Math.min(excess, remaining);
        if (take > 0) { fieldTakes.set(inst.uid, take); remaining -= take; }
      }
      if (remaining > 0) throw new Error('效果限制：不能從儲備支付費用，場上可支付核心不足');
      return { reserveTake: 0, fieldTakes };
    }
    const reserveTake = Math.min(p.reserve, total);
    let remaining = total - reserveTake;
    if (remaining > 0) {
      const sorted = [...p.field].sort((a, b) => b.cores.length - a.cores.length);
      for (const inst of sorted) {
        if (remaining <= 0) break;
        const excess = Math.max(0, inst.cores.length
          - this._minCoresRequired(this.db.getCard(inst.cardId), inst));
        const take = Math.min(excess, remaining);
        if (take > 0) { fieldTakes.set(inst.uid, take); remaining -= take; }
      }
      if (remaining > 0) throw new Error('核心不足，無法支付費用（儲備＋場上超額核心合計不足）');
    }
    return { reserveTake, fieldTakes };
  }

  // 執行付款：costAmount 進棄核區；其餘（最低 Lv 放置）轉移到 minTarget。
  _executePayment(playerIdx, plan, costAmount, minTarget = null) {
    const p = this._p(playerIdx);
    let costLeft = costAmount;
    let reserveLeft = plan.reserveTake;
    const fromReserveCost = Math.min(reserveLeft, costLeft);
    if (fromReserveCost > 0) this.spendReserve(p, fromReserveCost, { to: 'trash' });
    reserveLeft -= fromReserveCost; costLeft -= fromReserveCost;
    const fieldLeft = new Map();
    for (const [uid, count] of plan.fieldTakes) {
      const inst = p.field.find((c) => c.uid === uid);
      if (!inst) continue;
      const toTrash = Math.min(count, costLeft);
      if (toTrash > 0) {
        inst.cores.splice(0, toTrash);
        p.coreTrash += toTrash; costLeft -= toTrash;
        this.log.push({ type: 'pay-cost-from-field', player: playerIdx, uid, count: toTrash });
      }
      const toMin = count - toTrash;
      if (toMin > 0) {
        if (minTarget) {
          inst.cores.splice(0, toMin);
          for (let i = 0; i < toMin; i++) minTarget.cores.push(1);
        } else {
          // 最低 Lv 放置稍後執行：先保留在來源卡上，記錄待轉移量。
          fieldLeft.set(uid, toMin);
        }
      }
    }
    plan._reserveLeft = reserveLeft;
    plan._fieldLeft = fieldLeft;
    if (reserveLeft > 0 && minTarget) {
      this.spendReserve(p, reserveLeft, { target: minTarget });
      for (let i = 0; i < reserveLeft; i++) minTarget.cores.push(1);
    }
    if (costLeft > 0) throw new Error('核心不足，無法支付費用');
  }

  _payCost(playerIdx, amount, opts = {}) {
    if (amount <= 0) return;
    const plan = this._planPayment(playerIdx, amount, opts.paySources || null);
    this._executePayment(playerIdx, plan, amount, null);
  }

  // 儲備中非魂核心的數量（魂核心在儲備時 reserve 含它1顆）。
  _normalReserveCores(p) {
    return Math.max(0, p.reserve - (p.soulCoreLocation === 'reserve' ? 1 : 0));
  }

  _setSoulCoreLocation(p, loc) {
    p.soulCoreLocation = loc;
    p.soulCoreInReserve = loc === 'reserve';
  }

  // ---- 能量（核心）的自由搬動：官方規則已核對確認是「自己的主要階段，
  // 次數不限」，不是限定某個專屬步驟一次性動作。這個引擎的回合流程另外設計了
  // 一個獨立的「core」步驟給這個動作用（示範階段的簡化取捨），所以這裡除了
  // 官方講的 main／main2，也放寬到 core 步驟一併允許，避免跟現有的步驟設計
  // 衝突。 ----
  // 批次10：コアを移動できない（對手場上條款，條件成立時擋下核心搬動）
  _coreMoveBlocked(playerIdx, sourceInst = null) {
    for (let idx = 0; idx < 2; idx++) {
      for (const inst of this._p(idx).field) {
        for (const { clause } of this._allClauses(inst)) {
          if (!this._clauseLvActive(clause, inst)) continue;
          for (const a of clause.actions) {
            if (a.type !== 'coreMoveLock') continue;
            if (a.target === 'opponent' && idx === playerIdx) continue;
            if (a.target === 'self' && idx !== playerIdx) continue;
            if (a.exhaustedOnly && sourceInst && !sourceInst.exhausted) continue;
            if (!this._conditionMet(clause, idx, inst)) continue;
            return true;
          }
        }
      }
    }
    return false;
  }

  _assertOwnMainPhase(playerIdx) {
    if (this.activePlayerIndex !== playerIdx) throw new Error('現在不是你的回合，不能搬動能量');
    if (!['main', 'main2'].includes(this.currentStep)) throw new Error('只能在自己的主要步驟搬動能量');
  }

  // 官方規則書校正：卡片要維持在場上，身上的能量數量不能低於「維持最低Lv
  // 所需的能量數量」，否則會直接消滅（跟戰鬥被破壞是不同的離場方式，不會
  // 觸發【Encore】或契約卡的「魂狀態」等「因對手效果離場」限定的能力）。
  _minCoresRequired(card, instance = null) {
    if (!Array.isArray(card.bpLevels) || card.bpLevels.length === 0) return 0;
    if (card.type === 'ultimate') {
      // 官方規則：終極靈魂卡的最低Lv是3（一般靈魂卡/據點最低Lv是1）。
      const lv3 = card.bpLevels.find((l) => l.lv === 3);
      const base = lv3 ? lv3.cores : card.bpLevels[card.bpLevels.length - 1].cores;
      return instance ? this._lvCostFor(instance, lv3 ? 3 : card.bpLevels[card.bpLevels.length - 1].lv, base) : base;
    }
    const base = card.bpLevels[0].cores;
    return instance ? this._lvCostFor(instance, card.bpLevels[0].lv, base) : base;
  }

  // 批次15：Lvコスト修正（lvCostModify）真判定。掃描雙方場上條款，
  // scope 相對持有者、family/name/color/cardType 規格比對；條款 Lv 以
  // 印刷門檻的原始 Lv 判定，避免 levelOf 遞迴。
  _lvCostFor(instance, lv, printedCores) {
    if (this._computingLvCost) return printedCores;
    const ownerIdx = this.players.findIndex((pl) => pl.field.includes(instance));
    if (ownerIdx === -1) return printedCores;
    // 快取：場上構成/回合/自身核心數不變時不重掃（levelOf 高頻呼叫）
    const sig = `${this.turnCounter}|${this.players.map((pl) => pl.field.map((c) => c.uid).join(',')).join(';')}`;
    if (this._lvCostCacheSig !== sig) {
      this._lvCostCacheSig = sig;
      this._lvCostCache = new Map();
    }
    const key = `${instance.uid}|${lv}|${instance.cores.length}`;
    if (this._lvCostCache.has(key)) return this._lvCostCache.get(key);
    this._computingLvCost = true;
    try {
      const result = this._lvCostForInner(instance, lv, printedCores, ownerIdx);
      this._lvCostCache.set(key, result);
      return result;
    } finally {
      this._computingLvCost = false;
    }
  }

  _lvCostForInner(instance, lv, printedCores, ownerIdx) {
    const card = this.db.getCard(instance.cardId);
    let rawLv = 1;
    for (const level of card.bpLevels || []) {
      if (instance.cores.length >= level.cores) rawLv = Math.max(rawLv, level.lv);
    }
    let result = printedCores;
    for (let idx = 0; idx < 2; idx++) {
      for (const inst of this._p(idx).field) {
        for (const { clause } of this._allClauses(inst)) {
          if (clause.lv && (rawLv < clause.lv.min || rawLv > clause.lv.max)) continue;
          for (const a of clause.actions) {
            if (a.type !== 'lvCostModify') continue;
            if (a.lv != null && a.lv !== lv) continue;
            if (a.scope === 'self' && inst !== instance) continue;
            if (a.scope === 'own' && idx !== ownerIdx) continue;
            if (a.scope === 'opponent' && idx === ownerIdx) continue;
            if (a.family && !this._instanceFamilies(instance).includes(a.family)) continue;
            if (a.name && !this._instanceNames(instance).some((n) => n.includes(a.name))) continue;
            if (a.color && !this.instanceColors(instance).includes(a.color)) continue;
            if (a.cardType && card.type !== a.cardType) continue;
            if (a.setCost != null) result = a.setCost;
            else if (a.amount != null) result += a.amount;
            result = Math.max(a.floor || 0, result);
          }
        }
      }
    }
    return Math.max(0, result);
  }

  // 批次15：核心上限（coreCap）真判定，核心增益/手動放置封頂。
  _coreCapFor(instance) {
    const ownerIdx = this.players.findIndex((pl) => pl.field.includes(instance));
    if (ownerIdx === -1) return Infinity;
    let cap = Infinity;
    for (let idx = 0; idx < 2; idx++) {
      for (const inst of this._p(idx).field) {
        for (const { clause } of this._allClauses(inst)) {
          if (!this._clauseLvActive(clause, inst)) continue;
          for (const a of clause.actions) {
            if (a.type !== 'coreCap') continue;
            if (a.scope === 'own' && idx !== ownerIdx) continue;
            if (a.scope === 'opponent' && idx === ownerIdx) continue;
            if (!this._conditionMet(clause, idx, inst)) continue;
            cap = Math.min(cap, a.maxCores);
          }
        }
      }
    }
    return cap;
  }

  _vanishIfBelowMinLevel(playerIdx, uid) {
    const p = this._p(playerIdx);
    const inst = p.field.find((c) => c.uid === uid);
    if (!inst) return;
    const card = this.db.getCard(inst.cardId);
    const min = this._minCoresRequired(card);
    if (inst.cores.length < min) {
      // 批次40：已待機中消滅——回手/回牌庫/除外待機的目的地不變（官方
      // 例外），破壞/魂待機亦不重複計消滅；只有未待機才進消滅待機。
      if (inst.standby) return;
      // 批次16：コア0個で最高Lvとして破壊される
      if (inst.cores.length === 0
          && this._scanFieldActions('destroyCoreZero', { checkCondition: false })
            .some(({ idx }) => idx === playerIdx)) {
        this._destroy(playerIdx, uid, 'effect');
        return;
      }
      // 批次38 待機狀態：消滅先留場待機，誘發結算完才離場（核心屆時回儲備）
      // 批次40：直前Lv——以消滅前最後觀測到的 Lv 結算待機（10-2-2-3）。
      this._enterStandby(inst, 'vanish', 'below-min-level',
        { preLv: inst._observedLv || 1 });
      this._vanishedThisTurn = this._vanishedThisTurn || {};
      this._vanishedThisTurn[playerIdx] = (this._vanishedThisTurn[playerIdx] || 0) + 1;
      this._bumpEvent('vanished', playerIdx, 1, inst.cardId);
      this.log.push({ type: 'vanish', player: playerIdx, cardId: inst.cardId, uid, reason: 'below-min-level' });
      this._fireEffects(playerIdx, inst, ['vanished', 'destroyedOrVanished', 'leaveField'],
        { vanishReason: 'below-min-level', destroyed: true });
      if (!this._inCombat) this._sweepStandby();
    }
  }

  // ---- 從儲備移動能量到場上卡片（可一次移動多點） ----
  _assertCoreAmount(amount) {
    if (!Number.isInteger(amount) || amount < 1 || amount > 99) {
      throw new Error('核心數量不合法');
    }
  }

  attachCore(playerIdx, targetUid, amount = 1, opts = {}) {
    this._assertNoPendingChoice();
    this._assertOwnMainPhase(playerIdx);
    this._assertCoreAmount(amount);
    this.pendingBurstHint = null;
    const p = this._p(playerIdx);
    if (p.reserve < amount) throw new Error('儲備核心不足');
    if (opts.soul && p.soulCoreLocation !== 'reserve') {
      throw new Error('魂核心不在儲備區');
    }
    const target = p.field.find((c) => c.uid === targetUid);
    if (!target) throw new Error('找不到場上目標卡片');
    if (target.standby) throw new Error('待機狀態的卡不能移動核心'); // 批次40
    if (this._coreMoveBlocked(playerIdx, target)) throw new Error('效果限制：不能移動核心');
    // 批次15：核心上限/自身放置封鎖
    if (target.cores.length + amount > this._coreCapFor(target)) {
      throw new Error('效果限制：核心數量已達上限');
    }
    if (this._allClauses(target).some(({ clause }) =>
      clause.actions.some((a) => a.type === 'corePlaceLock'))) {
      throw new Error('效果限制：這張卡不能放置核心');
    }
    // 一般核心優先；指定魂核心、或一般核心不夠時，魂核心隨之放上卡
    // （批次29 統一入口；target 已有魂核心時位置不變）。
    const _lvBefore = this._levelSnapshot(target); // 批次110 P0
    const { usedSoul: usesSoul } = this.spendReserve(p, amount,
      { target: target.soulCore ? null : target, soul: !!opts.soul });
    for (let i = 0; i < amount; i++) target.cores.push(1);
    this._exhaustOnCoreMove(playerIdx, target);
    this.log.push({ type: 'attach-core', player: playerIdx, target: targetUid, targetCardId: target.cardId, targetPlayer: playerIdx, amount, soul: !!usesSoul }); // 批次50 targetCardId 供 Log 顯示卡名
    this._logLevelChange(playerIdx, target, _lvBefore);
  }

  // ---- 把場上卡片身上的能量移回儲備區（官方規則校正：能量數量是可增可減的
  // 當前值，不是只能疊加；若移走後低於維持最低Lv所需數量，卡片會直接消滅）----
  detachCore(playerIdx, sourceUid, amount = 1, opts = {}) {
    this._assertNoPendingChoice();
    this._assertOwnMainPhase(playerIdx);
    this._assertCoreAmount(amount);
    this.pendingBurstHint = null;
    const p = this._p(playerIdx);
    const source = p.field.find((c) => c.uid === sourceUid);
    if (!source) throw new Error('找不到場上來源卡片');
    if (source.standby) throw new Error('待機狀態的卡不能移動核心'); // 批次40
    if (this._coreMoveBlocked(playerIdx, source)) throw new Error('效果限制：不能移動核心');
    if (source.cores.length < amount) throw new Error('這張卡身上的能量不足');
    // 預設先移一般核心、魂核心留在卡上；指定魂核心或整張核心全移走時魂核心回儲備。
    const movesSoul = !!source.soulCore && (opts.soul || amount >= source.cores.length);
    const _lvBefore = this._levelSnapshot(source); // 批次110 P0
    source.cores.splice(0, amount);
    p.reserve += amount;
    if (movesSoul) {
      source.soulCore = false;
      this._setSoulCoreLocation(p, 'reserve');
    }
    this._exhaustOnCoreMove(playerIdx, source);
    this.log.push({ type: 'detach-core', player: playerIdx, source: sourceUid, sourceCardId: source.cardId, amount, soul: movesSoul });
    this._logLevelChange(playerIdx, source, _lvBefore);
    this._vanishIfBelowMinLevel(playerIdx, sourceUid);
  }

  // ---- 把場上一張卡片身上的能量直接移到另一張卡片身上（不經過儲備區）----
  moveCoreBetweenField(playerIdx, sourceUid, targetUid, amount = 1, opts = {}) {
    this._assertNoPendingChoice();
    this._assertOwnMainPhase(playerIdx);
    this._assertCoreAmount(amount);
    this.pendingBurstHint = null;
    const p = this._p(playerIdx);
    const source = p.field.find((c) => c.uid === sourceUid);
    const target = p.field.find((c) => c.uid === targetUid);
    if (!source || !target) throw new Error('找不到場上來源或目標卡片');
    if (source.standby || target.standby) throw new Error('待機狀態的卡不能移動核心'); // 批次40
    if (source === target) throw new Error('來源跟目標不能是同一張卡');
    if (this._coreMoveBlocked(playerIdx, source)) throw new Error('效果限制：不能移動核心');
    if (target.cores.length + amount > this._coreCapFor(target)) {
      throw new Error('效果限制：核心數量已達上限');
    }
    if (source.cores.length < amount) throw new Error('這張卡身上的能量不足');
    if (opts.soul && !source.soulCore) throw new Error('魂核心不在這張卡上');
    const movesSoul = !!source.soulCore && (opts.soul || amount >= source.cores.length);
    const _lvBeforeS = this._levelSnapshot(source), _lvBeforeT = this._levelSnapshot(target); // 批次110 P0
    source.cores.splice(0, amount);
    for (let i = 0; i < amount; i++) target.cores.push(1);
    if (movesSoul) {
      source.soulCore = false;
      target.soulCore = true;
      this._setSoulCoreLocation(p, target.uid);
    }
    this._exhaustOnCoreMove(playerIdx, source);
    this._exhaustOnCoreMove(playerIdx, target);
    this.log.push({ type: 'move-core', player: playerIdx, source: sourceUid, sourceCardId: source.cardId, target: targetUid, targetCardId: target.cardId, targetPlayer: playerIdx, amount, soul: movesSoul });
    this._logLevelChange(playerIdx, source, _lvBeforeS);
    this._logLevelChange(playerIdx, target, _lvBeforeT);
    this._vanishIfBelowMinLevel(playerIdx, sourceUid);
  }

  // 批次27：魂核心與一般核心同時交換（官方：主要步驟可把魂核心與通常核心
  // 入れ替え；同時交換所以只有1顆核心的精靈也不會消滅）。
  // targetUid=null 表示與儲備交換（魂核心回儲備、一般核心上原卡，數量不變）；
  // 魂核心在儲備時 targetUid 為要放上的卡（卡上1顆一般核心回儲備）。
  swapSoulCore(playerIdx, targetUid = null) {
    this._assertNoPendingChoice();
    this._assertOwnMainPhase(playerIdx);
    this.pendingBurstHint = null;
    const p = this._p(playerIdx);
    const holder = p.field.find((c) => c.soulCore) || null;
    if (!holder && p.soulCoreLocation !== 'reserve') {
      throw new Error('魂核心不在儲備或場上（可能在付掉區/生命），不能交換');
    }
    if (targetUid === null) {
      if (!holder) throw new Error('魂核心已在儲備區');
      if (this._coreMoveBlocked(playerIdx, holder)) throw new Error('效果限制：不能移動核心');
      if (p.reserve < 1) throw new Error('儲備沒有一般核心可交換（可用「−」直接移回）');
      const _lvBefore = this._levelSnapshot(holder); // 批次110 P0
      holder.soulCore = false;
      this._setSoulCoreLocation(p, 'reserve');
      this.log.push({ type: 'swap-soul-core', player: playerIdx, source: holder.uid, sourceCardId: holder.cardId, target: null });
      this._logLevelChange(playerIdx, holder, _lvBefore);
      return;
    }
    const target = p.field.find((c) => c.uid === targetUid);
    if (!target) throw new Error('找不到場上目標卡片');
    if (target.standby || holder?.standby) throw new Error('待機狀態的卡不能移動核心');
    if (target === holder) throw new Error('魂核心已在這張卡上');
    if (target.cores.length < 1) throw new Error('目標卡上沒有核心可交換');
    if (this._coreMoveBlocked(playerIdx, holder || target)) throw new Error('效果限制：不能移動核心');
    const _lvBeforeH = holder ? this._levelSnapshot(holder) : null; // 批次110 P0
    const _lvBeforeT = this._levelSnapshot(target);
    if (holder) holder.soulCore = false;
    target.soulCore = true;
    this._setSoulCoreLocation(p, target.uid);
    this.log.push({ type: 'swap-soul-core', player: playerIdx, source: holder?.uid || null, sourceCardId: holder?.cardId || null, target: targetUid, targetCardId: target.cardId, targetPlayer: playerIdx });
    if (holder) this._logLevelChange(playerIdx, holder, _lvBeforeH);
    this._logLevelChange(playerIdx, target, _lvBeforeT);
  }

  // 批次110 P0：核心移動/魂交換造成 Lv 變化或進入真界放狀態時寫 log，
  // UI 有反應（原本只有核心數變、Lv 徽章不動，玩家以為沒反應）。
  _levelSnapshot(inst) {
    return { lv: this.levelOf(inst), shin: this.isShinKaihouState(inst), bp: this.effectiveBp(inst) };
  }
  _logLevelChange(playerIdx, inst, before) {
    if (!inst || !before || !this.players[playerIdx]?.field.includes(inst)) return;
    const after = this._levelSnapshot(inst);
    if (after.lv === before.lv && after.shin === before.shin) return;
    this.log.push({ type: 'level-change', player: playerIdx, target: inst.uid,
      targetCardId: inst.cardId, targetPlayer: playerIdx,
      fromLv: before.lv, toLv: after.lv, bp: after.bp,
      shinKaihou: after.shin && !before.shin });
  }

  // 官方真實機制「BP/コア」：卡片印刷面上直接記載多階段的「貼滿N個核心時BP
  // 變成多少」門檻表（bpLevels），不是每貼1個核心固定+1000。只有貼到的核心數
  // 達到某一階門檻，BP才會跳到那一階印的數值；沒有 bpLevels 資料的卡（目前
  // 只有示範卡池）則維持舊有的簡化規則（每貼1核心+1000BP），維持向下相容。
  effectiveBp(instance) {
    const card = this.db.getCard(instance.cardId);
    const coreCount = instance.cores.length;
    let bp;
    if (instance.animated && card.type === 'nexus') {
      bp = coreCount >= 3 ? 7000 : 5000;
    } else if (Array.isArray(card.bpLevels) && card.bpLevels.length > 0) {
      bp = card.bp || 0;
      let baseLv = 1;
      for (const level of card.bpLevels) {
        if (coreCount >= this._lvCostFor(instance, level.lv, level.cores)) {
          baseLv = Math.max(baseLv, level.lv);
        }
      }
      // 批次37：《真界放》魂核心單獨即 Lv2 BP。
      if (instance.soulCore && this.hasShinKaihou(card)) baseLv = Math.max(baseLv, 2);
      // 批次40：待機中以進入待機時的 Lv（消滅為直前Lv）算 BP 階，
      // 核心已移走也不掉階（待機中受的常時效果/BP 修正保留）。
      if (instance.standby?.preLv) baseLv = instance.standby.preLv;
      const effLv = baseLv + this._lvBonus(instance, baseLv);
      for (const level of card.bpLevels) {
        if (level.bp !== null && level.lv <= effLv
            && (coreCount >= this._lvCostFor(instance, level.lv, level.cores)
              || (instance.standby?.preLv && level.lv <= instance.standby.preLv)
              || (instance.soulCore && this.hasShinKaihou(card) && level.lv <= 2))) bp = level.bp;
        else if (level.bp !== null && level.lv <= effLv && effLv > baseLv) bp = Math.max(bp, level.bp);
      }
      // 批次15：戰鬥 BP Lv 視為（バトルでBPを比べるときLvNBPを使用する）
      const pa15 = this.pendingAttack;
      if (pa15 && (pa15.attackerUid === instance.uid || pa15.blockerUid === instance.uid)) {
        const owner15 = this.players.findIndex((pl) => pl.field.includes(instance));
        if (owner15 !== -1) {
          for (let idx = 0; idx < 2; idx++) {
            for (const inst of this._p(idx).field) {
              for (const { clause } of this._allClauses(inst)) {
                for (const a of clause.actions) {
                  if (a.type !== 'bpTreatLv') continue;
                  if (a.scope === 'own' && idx !== owner15) continue;
                  if (a.keyword && !this._instanceKeywords(instance).includes(a.keyword)) continue;
                  // 批次16：最高LvBP使用（lv=99）/費用上限規格
                  if (a.costMax != null && card.cost > a.costMax) continue;
                  const entry = a.lv >= 99
                    ? [...card.bpLevels].reverse().find((l) => l.bp !== null)
                    : card.bpLevels.find((l) => l.lv === a.lv);
                  if (entry && entry.bp !== null) bp = entry.bp;
                }
              }
            }
          }
        }
      }
    } else {
      bp = (card.bp || 0) + coreCount * 1000;
    }
    // 批次10：「合体時BP+」を0として扱う（對手場上條款、條件成立時）
    const ownerIdxBp = this.players.findIndex((pl) => pl.field.includes(instance));
    const braveBpZero = ownerIdxBp !== -1
      && this._p(this.opponentIndex(ownerIdxBp)).field.some((inst) =>
        this._allClauses(inst).some(({ clause }) =>
          this._clauseLvActive(clause, inst)
          && clause.actions.some((a) => a.type === 'braveBpZero')
          && this._conditionMet(clause, this.opponentIndex(ownerIdxBp), inst)));
    for (const b of this._activeBraves(instance)) {
      if (!braveBpZero) bp += this.db.getCard(b.cardId).bp || 0; // 合體BP（以印刷BP近似；待機Brave即時停加成）
    }
    // 批次16：BP同値視為/變身視為BP/Brave BP+ 變更
    if (ownerIdxBp !== -1 && !this._computingBp) {
      this._computingBp = true;
      try {
      for (const { idx, inst, action } of this._scanFieldActions('bpTreatSame',
        { checkCondition: false })) {
        if (idx !== ownerIdxBp || inst === instance) continue;
        if (action.name
            && !this._instanceNames(instance).some((n) => n.includes(action.name))) continue;
        bp = this.effectiveBp(inst);
      }
      for (const { idx, action } of this._scanFieldActions('transformTreat',
        { checkCondition: false })) {
        if (action.bp == null) continue;
        const applies = (action.scope === 'opponentAll' && idx !== ownerIdxBp)
          || (action.scope === 'ownAll' && idx === ownerIdxBp)
          || (action.scope === 'ownBraveAll' && idx === ownerIdxBp
            && card.type === 'brave');
        if (applies) bp = action.bp;
      }
      if (instance.transformBp != null) bp = instance.transformBp;
      for (const { clause } of this._allClauses(instance)) {
        for (const a of clause.actions) {
          if (a.type === 'bpModify' && a.braveBonus
              && this._activeBraves(instance).length) bp += a.amount;
        }
      }
      } finally { this._computingBp = false; }
    }
    for (const mod of instance.bpModifiers || []) {
      if (mod.expiresTurn >= this.turnCounter) bp += mod.amount;
    }
    if (!this._computingBp) {
      this._computingBp = true;
      try { bp += this._continuousBpBonus(instance); } finally { this._computingBp = false; }
    }
    return bp;
  }

  // ---- 真實卡效果結算（解析器見 effects.js）----
  // 目標選擇採自動策略；條件只判定可判定的子集，其餘照常結算（見 effects.js 說明）。

  // 批次37：《真界放》— 具 [Lv2]《真界放》條款的卡，魂核心單獨放置
  // 即 Lv2（官方綜合規則3-2-5-5/3-3-3-4）；以一般核心達 Lv2 門檻亦
  // 為真界放狀態。
  hasShinKaihou(card) {
    // 批次116 P0：中文效果文用全形「［Lv2］《真界放》」（text-zh 覆寫 115 張），
    // 只認半形日文格式時中文文案卡魂核心不跳 Lv2。同時看 text+textZh、半/全形括號。
    return /[\[［]Lv2[\]］]\s*《真界放》/.test(`${card.text || ''} ${card.textZh || ''}`);
  }

  isShinKaihouState(instance) {
    const card = this.db.getCard(instance.cardId);
    return this.hasShinKaihou(card) && this.levelOf(instance) >= 2;
  }

  levelOf(instance) {
    // 批次40：待機中以進入待機時的 Lv 結算（消滅＝直前Lv，10-2-2-3；
    // 破壞/回手等核心未變，preLv 即當下 Lv）。常時效果條款的 Lv 啟用、
    // 計數與輕減因此在待機中維持進入待機前的狀態。
    if (instance.standby?.preLv) return instance.standby.preLv;
    if (instance.minLvTreat) return 1; // 批次10b：最低Lvとして扱う
    const card = this.db.getCard(instance.cardId);
    if (!Array.isArray(card.bpLevels) || !card.bpLevels.length) return 1;
    let lv = 1;
    for (const level of card.bpLevels) {
      // 批次15：Lvコスト修正後的門檻真判定
      if ((instance.cores?.length || 0) >= this._lvCostFor(instance, level.lv, level.cores)) {
        lv = Math.max(lv, level.lv);
      }
    }
    // 批次37：《真界放》魂核心在卡上即 Lv2（不需達一般核心門檻）。
    if (instance.soulCore && this.hasShinKaihou(card)) lv = Math.max(lv, 2);
    const maxLv = Math.max(...card.bpLevels.map((l) => l.lv));
    // 批次15：全體 Lv 視為（相手のスピリットすべてをLv1にする）
    const ownerIdx = this.players.findIndex((pl) => pl.field.includes(instance));
    if (ownerIdx !== -1 && !this._computingLvCost) {
      for (let idx = 0; idx < 2; idx++) {
        for (const inst of this._p(idx).field) {
          for (const { clause } of this._allClauses(inst)) {
            for (const a of clause.actions) {
              if (a.type !== 'lvTreat' || a.setLv == null) continue;
              if (a.scope === 'opponentAll' && idx !== ownerIdx) return a.setLv;
              if (a.scope === 'ownAll' && idx === ownerIdx) return a.setLv;
              if (a.scope === 'bothAll') return a.setLv;
            }
          }
        }
      }
    }
    const resultLv = Math.min(maxLv, lv + this._lvBonus(instance, lv));
    // 批次40：記住消滅前最後的 Lv（核心達最低門檻時才更新），供
    // _vanishIfBelowMinLevel 以直前Lv 進待機。假實例（費用試算等，
    // 核心不足）不更新，避免污染。
    if ((instance.cores?.length || 0) >= this._minCoresRequired(card)) {
      // 不可枚舉：不污染序列化/clone 純度（AI lookahead 不改原 game 的斷言）
      Object.defineProperty(instance, '_observedLv', { value: resultLv, writable: true, configurable: true, enumerable: false });
    }
    return resultLv;
  }

  _clauseLvActive(clause, instance) {
    if (!clause.lv || !instance) return true;
    const lv = this.levelOf(instance);
    return lv >= clause.lv.min && lv <= clause.lv.max;
  }

  // ---- 批次16 共用掃描/判定輔助 ----
  // 掃描雙方場上某型動作（Lv啟用＋條件判定），回傳 [{idx,inst,clause,action}]
  _scanFieldActions(type, { checkCondition = true, baseLvOnly = false } = {}) {
    if (this._scanningField) checkCondition = false;
    const out = [];
    this._scanningField = (this._scanningField || 0) + 1;
    try {
    for (let idx = 0; idx < 2; idx++) {
      for (const inst of this._p(idx).field) {
        for (const { clause } of this._allClauses(inst)) {
          if (baseLvOnly) {
            // 以印刷核心數算基礎 Lv，避免 levelOf→_lvBonus→掃描遞迴
            if (clause.lv) {
              const c16 = this.db.getCard(inst.cardId);
              let blv = inst.standby?.preLv || 1; // 批次40 待機直前Lv
              if (!inst.standby?.preLv) {
                for (const l of c16.bpLevels || []) {
                  if ((inst.cores?.length || 0) >= l.cores) blv = Math.max(blv, l.lv);
                }
              }
              if (blv < clause.lv.min || blv > clause.lv.max) continue;
            }
          } else if (!this._clauseLvActive(clause, inst)) continue;
          for (const action of clause.actions) {
            if (action.type !== type) continue;
            if (checkCondition && !this._conditionMet(clause, idx, inst)) continue;
            out.push({ idx, inst, clause, action });
          }
        }
      }
    }
    } finally { this._scanningField--; }
    return out;
  }

  _ownerIdxOf(instance) {
    return this.players.findIndex((pl) => pl.field.includes(instance));
  }

  // 批次16：手札增益封鎖（効果で手札を増やすことができない）
  _handGainLocked(playerIdx) {
    return this._scanFieldActions('handGainLock').some(({ idx, action }) =>
      action.both || idx !== playerIdx);
  }

  // 批次16：核心增益上限（ターンごとにN個までしか増やせない等）
  _coreGainCapApply(playerIdx, n, dest = 'reserve', targetInst = null) {
    if (n <= 0) return n;
    let cap = Infinity;
    for (const { idx, action } of this._scanFieldActions('coreGainCap')) {
      const target = action.both ? 'both' : (action.target || 'opponent');
      const applies = target === 'both'
        || (target === 'opponent' && idx !== playerIdx)
        || (target === 'own' && idx === playerIdx);
      if (!applies) continue;
      // 批次16：創界神ネクサスのみ/《神託》のみの上限は対象を限定
      if (action.nexusOnly && !(targetInst
          && this.db.getCard(targetInst.cardId).type === 'nexus')) continue;
      if (action.oracleOnly && dest !== 'oracle') continue;
      if (action.exceptCoreStep && this.currentStep === 'core'
          && this.activePlayerIndex === playerIdx) continue;
      cap = Math.min(cap, action.cap ?? 0);
    }
    if (cap === Infinity) return n;
    this._coreGainedTurn = this._coreGainedTurn || {};
    const rec = this._coreGainedTurn[playerIdx];
    const already = rec && rec.turn === this.turnCounter ? rec.count : 0;
    const allowed = Math.max(0, Math.min(n, cap - already));
    this._coreGainedTurn[playerIdx] = { turn: this.turnCounter, count: already + allowed };
    return allowed;
  }

  // 批次16：核心置く/取り除くとき疲労する（coreMoveExhaust）
  _exhaustOnCoreMove(ownerIdx, inst) {
    if (!inst || inst.exhausted) return;
    const colors = this.instanceColors(inst);
    for (const { idx, action } of this._scanFieldActions('coreMoveExhaust')) {
      const applies = action.scope === 'bothAll'
        || (action.scope === 'opponentAll' && idx !== ownerIdx)
        || (action.scope === 'colorAll' && action.color && colors.includes(action.color));
      if (applies) {
        inst.exhausted = true;
        this._bumpEvent('exhausted', ownerIdx, 1, inst.cardId);
        return;
      }
    }
  }

  // 批次16：文本置換枚數差（「N枚」を「M枚」に変更する）
  _textReplaceDelta(playerIdx) {
    let delta = 0;
    for (const { idx, action } of this._scanFieldActions('textReplace')) {
      if (idx === playerIdx && action.delta) delta += action.delta;
    }
    return delta;
  }

  // 批次16：視為已支付量（paidAsIf，神技/煌臨核心支付減免）
  _paidAsIfAmount(playerIdx, kind = null) {
    let total = 0;
    for (const { idx, action } of this._scanFieldActions('paidAsIf')) {
      if (idx !== playerIdx) continue;
      if (kind && action.kind !== kind && action.kind !== 'core') continue;
      total += action.amount || 1;
    }
    return total;
  }

  // 批次16：神技指定核心數修正（shingiCoreModify）
  _shingiPayAdjust(playerIdx, nexusInst, pay) {
    let result = pay;
    for (const { idx, action } of this._scanFieldActions('shingiCoreModify')) {
      const scope = action.scope || 'own';
      const applies = (scope === 'own' && idx === playerIdx)
        || (scope === 'opponent' && idx !== playerIdx);
      if (!applies) continue;
      if (action.name && nexusInst
          && !this._instanceNames(nexusInst).some((n) => n.includes(action.name))) continue;
      if (action.setCount != null) result = action.setCount;
      else result += action.amount || 0;
    }
    return Math.max(0, result);
  }

  // 批次16：開啟/破棄卡費用修正登錄（cardCostModify，本回合同名卡適用）
  _cardCostModifyDelta(playerIdx, card) {
    let delta = 0, setCost = null;
    for (const flag of this._cardCostModifyTurn || []) {
      if (flag.turn !== this.turnCounter || flag.playerIdx !== playerIdx) continue;
      if (flag.name && !card.name.includes(flag.name)) continue;
      if (flag.setCost != null) setCost = flag.setCost;
      else delta += flag.amount || 0;
    }
    return { delta, setCost };
  }

  // 批次16：多體攔截要求（multiBlock，攻擊者自身/自己場上條款）
  _multiBlockRequirement(attackerInst) {
    if (!attackerInst) return 0;
    const atkIdx = this._ownerIdxOf(attackerInst);
    let need = 0;
    for (const { idx, inst, action } of this._scanFieldActions('multiBlock',
      { checkCondition: false })) {
      if (idx !== atkIdx) continue;
      if (inst !== attackerInst && action.family
          && !this._instanceFamilies(attackerInst).includes(action.family)) continue;
      if (inst !== attackerInst && !action.family) continue;
      need = Math.max(need, action.count || 2);
    }
    return need;
  }

  // 批次16：戰鬥比較替代（battleCompare：Lv/コスト/コア数/高い方破壊/BP代替）
  _battleCompareMode(atk, blk) {
    for (const inst of [atk, blk]) {
      if (!inst) continue;
      for (const { clause } of this._allClauses(inst)) {
        if (!this._clauseLvActive(clause, inst)) continue;
        for (const a of clause.actions) {
          if (a.type === 'battleCompare') return a.mode;
        }
      }
    }
    for (const { action } of this._scanFieldActions('battleCompare')) {
      return action.mode;
    }
    return null;
  }

  _battleCompareValue(inst, mode) {
    if (mode === 'lv') return this.levelOf(inst);
    if (mode === 'cost') return this.db.getCard(inst.cardId).cost;
    if (mode === 'cores') return inst.cores.length;
    if (mode === 'bpSubstitute') {
      const ownerIdx = this._ownerIdxOf(inst);
      const ult = ownerIdx === -1 ? null : this._p(ownerIdx).field
        .filter((c) => c !== inst && this.db.getCard(c.cardId).type === 'ultimate')
        .sort((a, b) => this.effectiveBp(b) - this.effectiveBp(a))[0];
      return ult ? this.effectiveBp(ult) : this.effectiveBp(inst);
    }
    return this.effectiveBp(inst);
  }

  _conditionMet(clause, playerIdx, sourceInst, context = {}) {
    const body = clause.body;
    const p = this._p(playerIdx);
    let m;
    if ((m = body.match(/疲労状態の自分の.+スピリットがいるなら/))) {
      if (!p.field.some((c) => c.exhausted)) return false;
    } else if ((m = body.match(/自分の.+スピリットがいるなら/))) {
      if (!p.field.some((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type))) return false;
    }
    if ((m = body.match(/このスピリットがBP(\d+)以上なら/)) && sourceInst) {
      if (this.effectiveBp(sourceInst) < Number(m[1])) return false;
    }
    if ((m = body.match(/自分か相手のライフが(\d+)以下/))) {
      const oppLife = this._p(this.opponentIndex(playerIdx)).life;
      if (Math.min(p.life, oppLife) > Number(m[1])) return false;
    } else if ((m = body.match(/ライフが(\d+)以下/))) {
      if (p.life > Number(m[1])) return false;
    }
    if ((m = body.match(/自分か相手のライフが(\d+)以上/))) {
      const oppLife = this._p(this.opponentIndex(playerIdx)).life;
      if (Math.max(p.life, oppLife) < Number(m[1])) return false;
    } else if ((m = body.match(/ライフが(\d+)以上/))) {
      if (p.life < Number(m[1])) return false;
    }
    if (/ブロックされているなら/.test(body) && !context.wasBlocked) return false;
    if (/ブロックされたとき/.test(body) && !context.wasBlocked) return false;
    if (/ライフを減らしたとき/.test(body) && !context.lifeReduced) return false;
    if (/BPを比べ相手のスピリットだけを破壊したとき/.test(body) && !context.battleDestroyed) return false;
    if (/Uトリガーがヒットしたとき|Ｕトリガーがヒットしたとき/.test(body)
        && !this.pendingUTriggerResult?.hit) return false;
    if (/バーストをセットしている/.test(body) && !p.burstZone.length) return false;
    if ((m = body.match(/自分のスピリットが(\d+)体以上/))) {
      if (this._spiritCount(playerIdx) < Number(m[1])) return false;
    }
    if ((m = body.match(/相手のスピリットが(\d+)体以上/))) {
      const opp = this._p(this.opponentIndex(playerIdx));
      if (opp.field.filter((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)).length < Number(m[1])) return false;
    }
    if ((m = body.match(/カウント(\d+)以上/))) {
      if ((p.counter || 0) < Number(m[1])) return false;
    }
    if ((m = body.match(/手札が(\d+)枚以上/))) {
      if (p.hand.length < Number(m[1])) return false;
    }
    if ((m = body.match(/リザーブのコアが(\d+)個以上/))) {
      if (p.reserve < Number(m[1])) return false;
    }
    if (/疲労状態の相手のスピリットがいるなら/.test(body)) {
      const opp = this._p(this.opponentIndex(playerIdx));
      if (!opp.field.some((c) => c.exhausted)) return false;
    }
    if (/回復状態の自分のスピリットがいるなら/.test(body)) {
      if (!p.field.some((c) => !c.exhausted && Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type))) return false;
    }
    if (/合体しているなら/.test(body) && !(sourceInst?.bravedWith?.length)) return false;
    // ---- 批次11 存在條件變體 ----
    if ((m = body.match(/自分の(赤|緑|紫|白|青|黄)?の?ネクサスが(\d+つ以上)?あるなら/))) {
      const colorMap = { 赤: 'red', 緑: 'green', 紫: 'purple', 白: 'white', 青: 'blue', 黄: 'yellow' };
      const need = m[2] ? Number(m[2][0]) : 1;
      const count = p.field.filter((c) => {
        const card = this.db.getCard(c.cardId);
        return card.type === 'nexus' && (!m[1] || this.instanceColors(c).includes(colorMap[m[1]]));
      }).length;
      if (count < need) return false;
    }
    if (/トラッシュにEXシンボルがないなら/.test(body)) {
      // EXシンボル以卡面文字/符號欄位判定（資料無專欄，文字含 EXシンボル 視為有）。
      const hasEx = p.cardTrash.some((id) => /EXシンボル/.test(this.db.getCard(id).text || ''));
      if (hasEx) return false;
    }
    if ((m = body.match(/トラッシュのカードすべてが(赤|緑|紫|白|青|黄)なら/))) {
      const colorMap = { 赤: 'red', 緑: 'green', 紫: 'purple', 白: 'white', 青: 'blue', 黄: 'yellow' };
      if (!p.cardTrash.length
        || !p.cardTrash.every((id) => (this.db.getCard(id).colors || []).includes(colorMap[m[1]]))) return false;
    }
    if (/自分のライフが減ったとき/.test(body) && !context.ownLifeReduced) return false;
    // ---- 批次 4 條件真判定 ----
    if ((m = body.match(/カウント(\d+)以下/))) {
      if ((p.counter || 0) > Number(m[1])) return false;
    }
    if ((m = body.match(/系統[:：]?「([^」]+)」を持つ自分のスピリットがアタック(?:したとき|している間)/))) {
      const ok = p.field.some((c) => c.exhausted
        && Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)
        && this._instanceFamilies(c).includes(m[1]));
      if (!ok && !(sourceInst && this._instanceFamilies(sourceInst).includes(m[1]))) return false;
    }
    if ((m = body.match(/自分の「([^」]+)」が(?:あるとき|いる)/))) {
      const zones = [...p.field, ...p.soulStateZone, ...p.mirageZone];
      if (!zones.some((c) => this._instanceNames(c).some((n) => n.includes(m[1])))) return false;
    }
    if (/フィールドを離れるとき/.test(body)
        && !(context.destroyed || ['destroyed', 'vanished', 'destroyedOrVanished', 'leaveField'].includes(clause.trigger))) return false;
    if (/スピリット状態のとき/.test(body) && sourceInst?.bravedWith?.length) return false;
    if (/合体しているとき|合体している間/.test(body) && !(sourceInst?.bravedWith?.length)) return false;
    if (/セットしているとき|セットしている間/.test(body)
        && !p.burstZone.length && !p.mirageZone.length) return false;
    if (/最初のアタックのとき/.test(body)
        && p.field.some((c) => c !== sourceInst && c.attackedThisTurn)) return false;
    if (/マジックカードを使用したとき/.test(body)
        && this._lastMagicTurn?.[playerIdx] !== this.turnCounter) return false;
    if (/相手のライフが減ったとき/.test(body) && !context.lifeReduced) return false;
    if (/自分のスピリットがアタックしたとき/.test(body)
        && !p.field.some((c) => c.exhausted && Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type))
        && clause.trigger !== 'attack') return false;
    // 「トラッシュにあるこのカードは、自分の「X」があるとき」は場上具名條件，
    // 不是棄卻區具名條件，避免寬鬆 regex 誤判。
    if (!/トラッシュにあるこのカードは、自分の「/.test(body)
        && (m = body.match(/トラッシュに[^。]{0,30}?「([^」]+)」[^。]{0,20}があるとき/))) {
      if (!p.cardTrash.some((id) => this.db.getCard(id).name.includes(m[1]))) return false;
    }
    if (!/手札にあるこのカードは、自分の「/.test(body)
        && (m = body.match(/手札に[^。]{0,30}?「([^」]+)」[^。]{0,20}があるとき/))) {
      if (!p.hand.some((id) => this.db.getCard(id).name.includes(m[1]))) return false;
    }
    if ((m = body.match(/BP(\d+)以上の自分のスピリットがいるなら/))) {
      if (!p.field.some((c) => this.effectiveBp(c) >= Number(m[1]))) return false;
    }
    if ((m = body.match(/系統[:：]?「([^」]+)」を持つ自分のスピリットがいるなら/))) {
      if (!p.field.some((c) => this._instanceFamilies(c).includes(m[1]))) return false;
    }
    if ((m = body.match(/(\d+)回以上アタックしていたなら/))) {
      if ((this._attacksThisTurn?.[playerIdx] || 0) < Number(m[1])) return false;
    }
    if ((m = body.match(/回復状態の相手のスピリットが(\d+)体以下なら/))) {
      const opp = this._p(this.opponentIndex(playerIdx));
      const n = opp.field.filter((c) => !c.exhausted
        && Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)).length;
      if (n > Number(m[1])) return false;
    }
    if (/このスピリットが疲労状態なら/.test(body) && sourceInst && !sourceInst.exhausted) return false;
    if ((m = body.match(/自分のネクサスすべてが系統[:：]?「([^」]+)」を持つなら/))) {
      const nexuses = p.field.filter((c) => this.db.getCard(c.cardId).type === 'nexus');
      if (!nexuses.length || !nexuses.every((c) => this._instanceFamilies(c).includes(m[1]))) return false;
    }
    if (/破壊されていたなら|破壊していたなら/.test(body)
        && !(this._destroyedThisTurn?.[playerIdx] > 0)) return false;
    // ---- 批次5 條件真判定 ----
    const opp = this._p(this.opponentIndex(playerIdx));
    if (/このバトルが終了したとき|バトル終了時/.test(body)
        && !context.battleEnded && clause.trigger !== 'endStepOwn') return false;
    if (/BPを比べ相手のスピリット\/アルティメットだけを破壊したとき|BPを比べ相手のスピリットだけ破壊したとき/.test(body)
        && !context.battleDestroyed) return false;
    if (/（ソウルコア）が置かれている(?:間|とき)/.test(body)
        && !sourceInst?.soulCore) return false;
    if ((m = body.match(/カウントが増えたとき(\d+)以上なら/))) {
      if ((p.counter || 0) < Number(m[1])) return false;
    }
    if ((m = body.match(/(?<!相手の)手札が(\d+)枚以下/))) {
      if (p.hand.length > Number(m[1])) return false;
    }
    if ((m = body.match(/相手の手札が(\d+)枚(以上|以下)/))) {
      if (m[2] === '以上' ? opp.hand.length < Number(m[1]) : opp.hand.length > Number(m[1])) return false;
    }
    if (!/自分か相手のライフ/.test(body)
        && (m = body.match(/相手のライフが(\d+)(以下|以上)/))) {
      if (m[2] === '以下' ? opp.life > Number(m[1]) : opp.life < Number(m[1])) return false;
    }
    if ((m = body.match(/すべてが系統[:：]?「([^」]+)」を持つ(?:なら|とき)/))) {
      const field = p.field.filter((c) => ['spirit', 'nexus', 'ultimate', 'brave']
        .includes(this.db.getCard(c.cardId).type));
      if (!field.length || !field.every((c) => this._instanceFamilies(c).includes(m[1]))) return false;
    }
    if ((m = body.match(/系統[:：]?「([^」]+)」を持つ自分のスピリット(?:\/アルティメット)?が(召喚された|破壊された|アタックした|重疲労した)とき/))) {
      const evtInst = context.summonedInst || context.destroyedInst || context.attackerInst;
      const ok = evtInst
        ? this._instanceFamilies(evtInst).includes(m[1])
        : p.field.some((c) => c.exhausted && this._instanceFamilies(c).includes(m[1]));
      if (!ok) return false;
    }
    if ((m = body.match(/自分の(赤|緑|紫|白|青|黄)のスピリットが破壊されたとき/))) {
      const colorMap = { 赤: 'red', 緑: 'green', 紫: 'purple', 白: 'white', 青: 'blue', 黄: 'yellow' };
      const ok = context.destroyedCard
        ? (context.destroyedCard.colors || []).includes(colorMap[m[1]])
        : (this._destroyedThisTurn?.[playerIdx] > 0);
      if (!ok) return false;
    }
    if ((m = body.match(/カード名に「([^」]+)」を含む自分のスピリットがアタック(?:している間|したとき)/))) {
      const atk = context.attackerInst;
      const ok = atk
        ? this._instanceNames(atk).some((n) => n.includes(m[1]))
        : p.field.some((c) => c.exhausted && this._instanceNames(c).some((n) => n.includes(m[1])));
      if (!ok) return false;
    }
    if ((m = body.match(/自分の「([^」]+)」(?:\/「([^」]+)」)?がアタックしたとき/))) {
      const names = [m[1], m[2]].filter(Boolean);
      const atk = context.attackerInst;
      const ok = atk
        ? names.some((n) => this._instanceNames(atk).some((x) => x.includes(n)))
        : p.field.some((c) => c.exhausted
            && names.some((n) => this._instanceNames(c).some((x) => x.includes(n))));
      if (!ok) return false;
    }
    if (/合体(?:している)?(?:スピリット|アルティメット)がアタックしたとき/.test(body)) {
      const atk = context.attackerInst;
      const ok = atk ? !!atk.bravedWith?.length
        : p.field.some((c) => c.exhausted && c.bravedWith?.length);
      if (!ok) return false;
    }
    if (/相手のスピリットが疲労したとき/.test(body)
        && !context.exhaustedInst && !opp.field.some((c) => c.exhausted)) return false;
    if (/ライフが減っていなかったとき/.test(body)
        && (this._lifeLostThisTurn?.[playerIdx] > 0)) return false;
    // 批次12：相手生命本回合未減少／本回合用過魔法／關鍵字精靈攻擊・攔截中
    if (/相手のライフが減っていなかったなら/.test(body)
        && (this._lifeLostThisTurn?.[this.opponentIndex(playerIdx)] > 0)) return false;
    if (/マジックカードを使用していたなら/.test(body)) {
      const mu = this._magicUsedTurn?.[playerIdx];
      const colorM = body.match(/(赤|緑|紫|白|青|黄)のマジックカードを使用していたなら/);
      const famM = body.match(/系統[:：]?「([^」]+)」を持つマジックカードを使用していたなら/);
      const cmap = { 赤: 'red', 緑: 'green', 紫: 'purple', 白: 'white', 青: 'blue', 黄: 'yellow' };
      const ok = mu && mu.turn === this.turnCounter && mu.cardIds.some((id) => {
        const c = this.db.getCard(id);
        return (!colorM || (c.colors || []).includes(cmap[colorM[1]]))
          && (!famM || (c.family || []).includes(famM[1]));
      });
      if (!ok) return false;
    }
    if ((m = body.match(/【([^】]+)】を持つ自分のスピリットが(アタック|ブロック)しているなら/))) {
      const uid = m[2] === 'アタック' ? this.pendingAttack?.attackerUid : this.pendingAttack?.blockerUid;
      const inst = p.field.find((c) => c.uid === uid);
      const ok = inst && (this.db.getCard(inst.cardId).text || '').includes(`【${m[1]}】`);
      if (!ok) return false;
    }
    if (/ブロック時効果を持つ自分のスピリットがいるなら/.test(body)
        && !p.field.some((c) => /ブロック時/.test(this.db.getCard(c.cardId).text || ''))) return false;
    if (/バーストをセットしていないとき/.test(body) && p.burstZone.length) return false;
    if (/自分のアルティメットがいる(?:間|とき)/.test(body)
        && !p.field.some((c) => this.db.getCard(c.cardId).type === 'ultimate')) return false;
    if (/Ｕトリガーがガードされたとき|Uトリガーがガードされたとき/.test(body)
        && !(this.pendingUTriggerResult && !this.pendingUTriggerResult.hit)) return false;
    if (/《煌臨》でカードを重ねるとき/.test(body)
        && !['kourin', 'summonOrKourin', 'kourinOrAttack'].includes(clause.trigger)) return false;
    if ((m = body.match(/そのスピリットがBP(\d+)以上のとき/))) {
      const anyBp = [...p.field, ...opp.field].some((c) => this.effectiveBp(c) >= Number(m[1]));
      if (!anyBp) return false;
    }
    if ((m = body.match(/(赤|緑|紫|白|青|黄)シンボルが(\d+)つ以上あるなら/))) {
      const colorMap = { 赤: 'red', 緑: 'green', 紫: 'purple', 白: 'white', 青: 'blue', 黄: 'yellow' };
      const total = p.field
        .filter((c) => this.instanceColors(c).includes(colorMap[m[1]]))
        .reduce((sum, c) => sum + this.instanceSymbolCount(c), 0);
      if (total < Number(m[2])) return false;
    }
    if ((m = body.match(/(自分の|相手の)スピリットが(\d+)体以下/))) {
      const pool = m[1] === '自分の' ? p : opp;
      const n = pool.field.filter((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)).length;
      if (n > Number(m[2])) return false;
    }
    if ((m = body.match(/(自分の|相手の)([^。]{0,20})ネクサスがあるとき/))) {
      const pool = m[1] === '自分の' ? p : opp;
      const colorMap = { 赤: 'red', 緑: 'green', 紫: 'purple', 白: 'white', 青: 'blue', 黄: 'yellow' };
      const colorM = m[2].match(/(赤|緑|紫|白|青|黄)の/);
      const nameM = m[2].match(/「([^」]+)」/);
      const ok = pool.field.some((c) => {
        if (this.db.getCard(c.cardId).type !== 'nexus') return false;
        if (colorM && !this.instanceColors(c).includes(colorMap[colorM[1]])) return false;
        if (nameM && !this._instanceNames(c).some((n) => n.includes(nameM[1]))) return false;
        if (/フラッグ/.test(m[2]) && !/フラッグ/.test(this.db.getCard(c.cardId).name + (this.db.getCard(c.cardId).text || ''))) return false;
        return true;
      });
      if (!ok) return false;
    }
    if (/合体していない(?:とき|間)/.test(body) && sourceInst?.bravedWith?.length) return false;
    if (/このスピリットが回復状態(?:のとき|なら)/.test(body)
        && sourceInst && sourceInst.exhausted) return false;
    if (/スピリット[^。]{0,25}召喚(?:された|した)とき/.test(body)
        && !/相手が/.test(body)
        && !context.summonedInst
        && !['summon', 'summonOrKourin'].includes(clause.trigger)) return false;
    if (/相手が[^。]{0,40}召喚したとき/.test(body) && !context.summonedInst) return false;
    if (/この効果で(?:スピリットを)?破壊したとき/.test(body)
        && !(this._destroyedThisTurn?.[this.opponentIndex(playerIdx)] > 0)) return false;
    if ((m = body.match(/【([^】]+)】を持つ自分のスピリットが(いるなら|アタックしたとき|召喚されたとき)/))) {
      const evtInst = context.attackerInst || context.summonedInst;
      const ok = evtInst
        ? this._instanceKeywords(evtInst).includes(m[1])
        : p.field.some((c) => this._instanceKeywords(c).includes(m[1]));
      if (!ok) return false;
    }
    if (/相手の効果で(?:相手の)?手札が増えたとき|相手の手札が増えたとき/.test(body)
        && this._handGrewTurn?.[this.opponentIndex(playerIdx)] !== this.turnCounter) return false;
    if (/自分の手札が増えたとき|効果で自分の手札が増えたとき/.test(body)
        && this._handGrewTurn?.[playerIdx] !== this.turnCounter) return false;
    if (/相手がドローしたとき|相手が[^。]{0,15}ドローしたとき/.test(body)
        && this._handGrewTurn?.[this.opponentIndex(playerIdx)] !== this.turnCounter) return false;
    if (/召喚\/煌臨したとき/.test(body)
        && !context.summonedInst
        && !['summon', 'summonOrKourin', 'kourin'].includes(clause.trigger)) return false;
    if (/このスピリットにが置かれている(?:とき|間)/.test(body)
        && !sourceInst?.soulCore) return false;
    if ((m = body.match(/系統[:：]?「([^」]+)」(?:\/「([^」]+)」|と「([^」]+)」)を持つ自分のスピリットがアタックしている間/))) {
      const fams = [m[1], m[2], m[3]].filter(Boolean);
      const atk = context.attackerInst;
      const ok = atk
        ? fams.some((f) => this._instanceFamilies(atk).includes(f))
        : p.field.some((c) => c.exhausted && fams.some((f) => this._instanceFamilies(c).includes(f)));
      if (!ok) return false;
    }
    // 批次9：本来のコストがN以上の自分の色色2色のスピリットがアタックしている間
    if ((m = body.match(/本来のコストが(\d+)以上の自分の([赤緑紫白青黄]+)\d色のスピリットがアタックしている間/))) {
      const colorMap = { 赤: 'red', 緑: 'green', 紫: 'purple', 白: 'white', 青: 'blue', 黄: 'yellow' };
      const need = [...m[2]].map((ch) => colorMap[ch]);
      const atkUid = this.pendingAttack?.attackerUid;
      const atk = context.attackerInst
        || p.field.find((c) => c.uid === atkUid)
        || p.field.find((c) => c.exhausted);
      const atkCard = atk ? this.db.getCard(atk.cardId) : null;
      if (!atkCard || atkCard.cost < Number(m[1])
          || !need.every((col) => this.instanceColors(atk).includes(col))) return false;
    }
    if ((m = body.match(/コスト([\d\/]+)の自分のスピリットが破壊されたとき/))) {
      const costs = m[1].split('/').map(Number);
      const ok = context.destroyedCard
        ? costs.includes(context.destroyedCard.cost)
        : (this._destroyedThisTurn?.[playerIdx] > 0);
      if (!ok) return false;
    }
    if (/相手のスピリットを破壊したとき/.test(body)
        && !(this._destroyedThisTurn?.[this.opponentIndex(playerIdx)] > 0)) return false;
    if (/自分のスピリットが破壊されたとき/.test(body)
        && !context.destroyedInst
        && !(this._destroyedThisTurn?.[playerIdx] > 0)) return false;
    if ((m = body.match(/系統[:：]?「([^」]+)」を持つ自分のスピリットが相手によって破壊されたとき/))) {
      const ok = context.destroyedInst
        ? this._instanceFamilies(context.destroyedInst).includes(m[1])
        : (this._destroyedThisTurn?.[playerIdx] > 0);
      if (!ok) return false;
    }
    if (/相手のスピリット\/アルティメットがアタックしたとき/.test(body)
        && !context.attackerInst && !context.opponentAttacked
        && !opp.field.some((c) => c.exhausted)) return false;
    if ((m = body.match(/そのカードが系統[:：]?「([^」]+)」を持つ(?:コスト([\d\/]+)のスピリットカードの)?とき/))) {
      const costs = m[2] ? m[2].split('/').map(Number) : null;
      const ok = p.deck.some((id) => {
        const c = this.db.getCard(id);
        return (c.family || []).includes(m[1]) && (!costs || costs.includes(c.cost));
      });
      if (!ok) return false;
    }
    if (/この効果でスピリットが消滅したとき/.test(body)
        && !(this._vanishedThisTurn?.[this.opponentIndex(playerIdx)] > 0)) return false;
    // ---- 批次8 條件真判定 ----
    // 同名創界神ネクサス不在（配置時ミル系 218 條款）：自己場上除來源外
    // 不得有同名卡。來源不在場上（手牌判定）時以同名是否已在場判定。
    if (/同じカード名の自分の創界神ネクサスがなければ/.test(body) && sourceInst) {
      const srcName = this.db.getCard(sourceInst.cardId).name;
      if (p.field.some((c) => c.uid !== sourceInst.uid
          && this._instanceNames(c).some((n) => n === srcName))) return false;
    }
    // ステップ/バトル中：只在條件句位於條款開頭（拆分後的條件子條款）時
    // 閘門，避免未拆分的句中條件擋下主效果。「バトル中ならバトルを
    // 続ける」（チェンジ定型句）不閘門，戰鬥本來就會繼續。
    {
      const head = body.replace(/^〔[^〕]*〕\s*/, '').replace(/^(?:さらに、|その後、)/, '');
      if (/^自分のアタックステップなら/.test(head)
          && !(this.activePlayerIndex === playerIdx && this.currentStep === 'attack')) return false;
      if (/^相手のアタックステップなら/.test(head)
          && !(this.activePlayerIndex !== playerIdx && this.currentStep === 'attack')) return false;
      if (/^アタックステップなら/.test(head) && this.currentStep !== 'attack') return false;
      if (/^メインステップなら/.test(head) && !['main', 'main2'].includes(this.currentStep)) return false;
      if (/^バトル中なら/.test(head) && !/^バトル中ならバトルを続ける/.test(head)
          && !this.pendingAttack) return false;
    }
    if (/ミラージュをセットしていないとき/.test(body) && p.mirageZone.length) return false;
    if ((m = body.match(/トラッシュに(?:ある)?系統[:：]?「([^」]+)」を持つ[^。]{0,25}がある(?:間|とき)/))) {
      if (!p.cardTrash.some((id) => (this.db.getCard(id).family || []).includes(m[1]))) return false;
    }
    if ((m = body.match(/自分のシンボルが(\d+)色以上あるとき/))) {
      const colors = new Set();
      for (const c of p.field) {
        if (this.instanceSymbolCount(c) > 0) {
          for (const col of this.instanceColors(c)) colors.add(col);
        }
      }
      if (colors.size < Number(m[1])) return false;
    }
    if ((m = body.match(/(自分の|相手の)?デッキが(\d+)枚(以下|以上)のとき/))) {
      const pool = m[1] === '相手の' ? opp : p;
      if (m[3] === '以下' ? pool.deck.length > Number(m[2]) : pool.deck.length < Number(m[2])) return false;
    }
    if ((m = body.match(/自分の「([^」]+)」が(\d+)体以上いる(?:とき|なら)/))) {
      const n = p.field.filter((c) => this._instanceNames(c).some((x) => x.includes(m[1]))).length;
      if (n < Number(m[2])) return false;
    }
    if ((m = body.match(/ネクサスが「([^」]+)」だけのとき/))) {
      const nexuses = p.field.filter((c) => this.db.getCard(c.cardId).type === 'nexus');
      if (!nexuses.length
          || !nexuses.every((c) => this._instanceNames(c).some((x) => x.includes(m[1])))) return false;
    }
    if (/カウントエリアにがあるとき/.test(body) && !(p.counter > 0)) return false;
    // 煌臨していた／効果で召喚していた：條件在第一句時閘門（拆分後子條款）
    {
      const firstSentence = body.split('。')[0];
      if (/《煌臨》していたとき/.test(firstSentence)) {
        const nameM = firstSentence.match(/カード名に「([^」]+)」を含むスピリットに《煌臨》していたとき/);
        const stack = sourceInst?.kourinStack || [];
        const ok = nameM
          ? stack.slice(0, -1).some((id) => this.db.getCard(id).name.includes(nameM[1]))
          : stack.length > 1;
        if (!ok) return false;
      }
      if (/効果で召喚していたとき/.test(firstSentence) && !sourceInst?.summonedByEffect) return false;
      if (/相手の効果で破壊されたとき/.test(firstSentence)
          && context.destroyReason !== 'effect'
          && !(['destroyed', 'destroyedOrVanished', 'leaveField'].includes(clause.trigger) && context.destroyReason === 'effect')) return false;
      if (/相手によって(?:自分の)?フィールドを離れるとき/.test(firstSentence)
          && !context.destroyedInst && !['destroyed', 'vanished', 'destroyedOrVanished', 'leaveField'].includes(clause.trigger)) return false;
    }
    if (/このカードがトラッシュにある間/.test(body) && sourceInst
        && !p.cardTrash.includes(sourceInst.cardId)
        && !p.field.includes(sourceInst)) return false;
    if (/フィールドに置かれている間|フィールドにある間/.test(body) && sourceInst
        && !p.field.includes(sourceInst)
        && !p.mirageZone.includes(sourceInst)
        && !p.burstZone.includes(sourceInst)) return false;
    if ((m = body.match(/自分のフィールドにカード名[:：]?「([^」]+)」がある間/))) {
      if (!p.field.some((c) => this._instanceNames(c).some((x) => x.includes(m[1])))) return false;
    }
    if ((m = body.match(/自分の(赤|緑|紫|白|青|黄)のスピリットが(\d+)体以上/))) {
      const colorMap = { 赤: 'red', 緑: 'green', 紫: 'purple', 白: 'white', 青: 'blue', 黄: 'yellow' };
      const n = p.field.filter((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)
        && this.instanceColors(c).includes(colorMap[m[1]])).length;
      if (n < Number(m[2])) return false;
    }
    if (/BPを比べるとき/.test(body) && !this.pendingAttack?.blockerUid) return false;
    if (/ライフが相手より少ない/.test(body) && !(p.life < opp.life)) return false;
    if (/ライフが相手より多い/.test(body) && !(p.life > opp.life)) return false;
    // ---- 批次9 條件真判定 ----
    {
      const head = body.replace(/^〔[^〕]*〕\s*/, '')
        .replace(/^(?:さらに、|その後、|また、)/, '');
      const oppIdx = this.opponentIndex(playerIdx);
      const ev = (kind, idx) => this._eventCounts?.[kind]?.[idx] || 0;
      const evCards = (kind, idx) => (this._eventCards?.[kind]?.[idx] || [])
        .map((id) => this.db.getCard(id));
      const colorMap = { 赤: 'red', 緑: 'green', 紫: 'purple', 白: 'white', 青: 'blue', 黄: 'yellow' };
      // 前段效果結果（延遲判定，見 effects.js deferredCondition）
      if (/^この効果で/.test(head)) {
        if (/破棄したとき/.test(head)) {
          const milled = [...evCards('milled', playerIdx), ...evCards('milled', oppIdx)];
          const famM = head.match(/系統[:：]?「([^」]+)」を持つカードを破棄したとき/);
          const nameM = head.match(/カード名に「([^」]+)」を含むカードを破棄したとき/);
          if (famM) {
            if (!milled.some((c) => (c.family || []).includes(famM[1]))) return false;
          } else if (nameM) {
            if (!milled.some((c) => c.name.includes(nameM[1]))) return false;
          } else if (/マジックカードが破棄されたとき/.test(head)) {
            if (!milled.some((c) => c.type === 'magic')) return false;
          } else if (/スピリットカードが破棄されたとき/.test(head)) {
            if (!milled.some((c) => c.type === 'spirit')) return false;
          } else if (!(ev('milled', playerIdx) + ev('milled', oppIdx) > 0)) return false;
        }
        if (/消滅したとき/.test(head)
            && !(ev('vanished', oppIdx) + ev('vanished', playerIdx) > 0)) return false;
        if (/手札に加えたとき/.test(head) && !(ev('handAdded', playerIdx) > 0)) return false;
        if (/ブレイヴが召喚されたとき/.test(head)
            && !(ev('braveSummoned', playerIdx) > 0)) return false;
        if (/戻したとき/.test(head)
            && !(ev('bounced', playerIdx) + ev('bounced', oppIdx) > 0)) return false;
        if (/回復したとき/.test(head) && !(ev('refreshed', playerIdx) > 0)) return false;
        if (/召喚したとき/.test(head) && !(ev('summoned', playerIdx) > 0)) return false;
        if (/破壊したとき/.test(head)
            && !(ev('destroyed', oppIdx) + ev('destroyed', playerIdx) > 0)) return false;
        const coreM = head.match(/コアを(\d+)個以上置いたとき/);
        if (coreM && ev('corePlaced', playerIdx) < Number(coreM[1])) return false;
        if (/コアを置いたとき/.test(head) && !(ev('corePlaced', playerIdx) > 0)) return false;
        if (/バーストをセットしたとき/.test(head)
            && !(ev('burstSet', playerIdx) > 0)) return false;
      }
      // 句中條件尾巴（拆分後條款開頭）
      if (/^破壊したとき、/.test(head)
          && !(ev('destroyed', oppIdx) + ev('destroyed', playerIdx) > 0)) return false;
      if (/^破壊できなかったとき、/.test(head)
          && (ev('destroyed', oppIdx) + ev('destroyed', playerIdx) > 0)) return false;
      if (/^消滅したとき、/.test(head)
          && !(ev('vanished', oppIdx) + ev('vanished', playerIdx) > 0)) return false;
      if (/^破棄したとき、/.test(head)
          && !(ev('milled', playerIdx) + ev('milled', oppIdx) > 0)) return false;
      if (/^戻したとき、/.test(head)
          && !(ev('bounced', playerIdx) + ev('bounced', oppIdx) > 0)) return false;
      if (/^戻せなかったとき、/.test(head)
          && (ev('bounced', playerIdx) + ev('bounced', oppIdx) > 0)) return false;
      if (/^(?:重疲労したとき|疲労させたとき)、/.test(head)
          && !(ev('exhausted', oppIdx) + ev('exhausted', playerIdx) > 0)) return false;
      if (/^バーストをセットしたとき、/.test(head)
          && !(ev('burstSet', playerIdx) > 0)) return false;
      // 開啟/命中卡判定：最後開啟卡（search/mill 記錄）→ U觸發棄牌 → 牌庫頂
      const openedCard = () => {
        const last = this._lastOpenedCard?.[playerIdx];
        if (last && last.turn === this.turnCounter) return this.db.getCard(last.cardId);
        if (this.pendingUTriggerResult?.milledCardId) {
          return this.db.getCard(this.pendingUTriggerResult.milledCardId);
        }
        return p.deck.length ? this.db.getCard(p.deck[0]) : null;
      };
      const openedMatches = (condText) => {
        const card = openedCard();
        if (!card) return false;
        const fams = [...condText.matchAll(/系統[:：]?「([^」]+)」(?:\/「([^」]+)」|と「([^」]+)」)*/g)]
          .flatMap((x) => [x[1], x[2], x[3]].filter(Boolean));
        if (fams.length && !fams.some((f) => (card.family || []).includes(f))) return false;
        const nameM = condText.match(/カード名に「([^」]+)」を含む/);
        if (nameM && !card.name.includes(nameM[1])) return false;
        const exactM = condText.match(/「([^」]+)」のとき/);
        if (exactM && !fams.length && !nameM && !card.name.includes(exactM[1])) return false;
        const kwM = condText.match(/【([^】：]+)】を持つ/);
        if (kwM && !(card.text || '').includes(`【${kwM[1]}`)) return false;
        if (/スピリットカードのとき|スピリットカードなら/.test(condText)
            && card.type !== 'spirit') return false;
        if (/マジックカードのとき|マジックカードなら/.test(condText)
            && card.type !== 'magic') return false;
        if (/ブレイヴカードのとき/.test(condText) && card.type !== 'brave') return false;
        if (/ネクサスカードのとき/.test(condText) && card.type !== 'nexus') return false;
        const costMaxM = condText.match(/コスト(\d+)以下/);
        if (costMaxM && card.cost > Number(costMaxM[1])) return false;
        const costMinM = condText.match(/コスト(\d+)以上/);
        if (costMinM && card.cost < Number(costMinM[1])) return false;
        const colorM = condText.match(/(赤|緑|紫|白|青|黄)(?:\/(赤|緑|紫|白|青|黄))?(?:1色)?の(?:カード|マジックカード|スピリットカード)?のとき/)
          || condText.match(/(赤|緑|紫|白|青|黄)1色のとき/);
        if (colorM) {
          const colors = [colorM[1], colorM[2]].filter(Boolean).map((c) => colorMap[c]);
          if (!colors.some((c) => (card.colors || []).includes(c))) return false;
        }
        return true;
      };
      if (/^(?:それが|そのカードが)/.test(head)) {
        const condText = head.split('、')[0];
        if (/そのカードのコストが/.test(head)) {
          const card = openedCard();
          if (!card) return false;
          if (/奇数のとき/.test(head) && card.cost % 2 === 0) return false;
          if (/偶数のとき/.test(head) && card.cost % 2 === 1) return false;
          if (/アタックした(?:対象|スピリット)以下なら/.test(head)) {
            const atkUid = this.pendingAttack?.attackerUid;
            const atk = context.attackerInst
              || p.field.find((c) => c.uid === atkUid)
              || opp.field.find((c) => c.uid === atkUid)
              || sourceInst;
            if (atk && card.cost > this.db.getCard(atk.cardId).cost) return false;
          }
        } else if (!openedMatches(condText)) return false;
      }
      if (/^(?:奇数|偶数)のとき、/.test(head)) {
        const card = openedCard();
        if (!card) return false;
        if (head.startsWith('奇数') && card.cost % 2 === 0) return false;
        if (head.startsWith('偶数') && card.cost % 2 === 1) return false;
      }
      if (/^クリティカルヒット：/.test(head)) {
        const hit = this.pendingUTriggerResult;
        if (!hit?.hit) return false;
        const milled = this.db.getCard(hit.milledCardId);
        const costM = head.match(/ヒットしたカードがコスト(\d+)以下なら/);
        if (costM && milled.cost > Number(costM[1])) return false;
        if (/ヒットしたカードがスピリットカードなら/.test(head)
            && milled.type !== 'spirit') return false;
        if (/ヒットしたカードがマジックカードなら/.test(head)
            && milled.type !== 'magic') return false;
      }
      // 連鎖/色符號存在（雙色任一、神符號＝契約/創界神據點）
      if ((m = body.match(/自分の(赤|緑|紫|白|青|黄)(?:\/(赤|緑|紫|白|青|黄))?シンボルがあるとき/))) {
        const colors = [m[1], m[2]].filter(Boolean).map((c) => colorMap[c]);
        const ok = p.field.some((c) => this.instanceSymbolCount(c) > 0
          && colors.some((col) => this.instanceColors(c).includes(col)));
        if (!ok) return false;
      }
      if ((m = body.match(/自分のフィールドに、?[^。]{0,20}(赤|緑|紫|白|青|黄)の?シンボルがあるとき/))) {
        const ok = p.field.some((c) => c !== sourceInst
          && this.instanceSymbolCount(c) > 0
          && this.instanceColors(c).includes(colorMap[m[1]]));
        if (!ok) return false;
      }
      if (/自分の神シンボルがあるとき/.test(body)) {
        const ok = p.field.some((c) => this.db.getCard(c.cardId).contractCard
          || this.db.getCard(c.cardId).type === 'nexus');
        if (!ok) return false;
      }
      // 解封：〔系統「X」を持つコストN以上の自分のスピリットの召喚/転醒〕
      // 或〔系統「X」を持つ自分のフラッシュ効果発揮後〕
      if (/解封条件を満たしたとき/.test(body)) {
        const fams = [...body.matchAll(/系統[:：]?「([^」]+)」(?:\/「([^」]+)」)*/g)]
          .flatMap((x) => [x[1], x[2]].filter(Boolean));
        const costM = body.match(/コスト(\d+)以上/);
        const costMin = costM ? Number(costM[1]) : 0;
        const summoned = evCards('summoned', playerIdx);
        const bySummon = summoned.some((c) => c.cost >= costMin
          && (!fams.length || fams.some((f) => (c.family || []).includes(f))));
        const magicUsed = this._magicUsedTurn?.[playerIdx];
        const byFlash = /フラッシュ効果発揮後/.test(body)
          && magicUsed && magicUsed.turn === this.turnCounter
          && magicUsed.cardIds.some((id) => {
            const c = this.db.getCard(id);
            return !fams.length || fams.some((f) => (c.family || []).includes(f));
          });
        if (!bySummon && !byFlash) return false;
      }
      // 未被攔截（declareBlock 不攔截時以 wasBlocked:false 觸發）
      if (/^ブロックされなかったとき、/.test(head) && context.wasBlocked !== false) {
        return false;
      }
      // 關鍵字召喚（效果召喚旗標；通常召喚不成立）
      if (/^【[^】]+】(?:\/【[^】]+】)?で召喚(?:されたとき|していた(?:なら|とき))/.test(head)
          && !sourceInst?.summonedByEffect
          && !context.summonedInst?.summonedByEffect) return false;
      // 除外替代（exile 路徑以 context.exiling 呼叫）
      if (/^このカードは除外されるとき/.test(head) && !context.exiling) return false;
      // 手元存在（手元區以手牌近似）
      if (/手元にある間/.test(body) && sourceInst
          && !p.hand.includes(sourceInst.cardId)) return false;
      // 顏色/系統攻擊事件
      if ((m = head.match(/(?:系統[:：]?「([^」]+)」(?:\/「([^」]+)」|と「([^」]+)」)*を持つ)?自分の(赤|緑|紫|白|青|黄)のスピリットがアタックしたとき/))) {
        const fams = [m[1], m[2], m[3]].filter(Boolean);
        const bpM = head.match(/BP(\d+)以上/);
        const costM = head.match(/コストが?(\d+)以上/);
        const pool = context.attackerInst ? [context.attackerInst]
          : p.field.filter((c) => c.exhausted);
        const ok = pool.some((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)
          && this.instanceColors(c).includes(colorMap[m[4]])
          && (!fams.length || fams.some((f) => this._instanceFamilies(c).includes(f)))
          && (!bpM || this.effectiveBp(c) >= Number(bpM[1]))
          && (!costM || this.db.getCard(c.cardId).cost >= Number(costM[1])));
        if (!ok) return false;
      }
      if ((m = head.match(/カード名に「([^」]+)」を含む自分のスピリットがアタックしているとき/))) {
        const pool = context.attackerInst ? [context.attackerInst]
          : p.field.filter((c) => c.exhausted);
        if (!pool.some((c) => this._instanceNames(c).some((n) => n.includes(m[1])))) {
          return false;
        }
      }
      if ((m = head.match(/【([^】]+)】を持つ自分のスピリットがアタックしている間/))) {
        const pool = context.attackerInst ? [context.attackerInst]
          : p.field.filter((c) => c.exhausted);
        if (!pool.some((c) => this._instanceKeywords(c).includes(m[1]))) return false;
      }
      if ((m = head.match(/【([^】]+)】の自分のスピリットがいるとき/))) {
        if (!p.field.some((c) => this._instanceKeywords(c).includes(m[1]))) return false;
      }
      // 具名召喚事件（正規化後形）
      if ((m = head.match(/自分の「([^」]+)」(?:\/「([^」]+)」)*が召喚されたとき/))) {
        const names = [m[1], m[2]].filter(Boolean);
        const summoned = evCards('summoned', playerIdx);
        const ok = (context.summonedInst
            && names.some((n) => this._instanceNames(context.summonedInst)
              .some((x) => x.includes(n))))
          || summoned.some((c) => names.some((n) => c.name.includes(n)));
        if (!ok) return false;
      }
      // 自分煌臨事件
      if (/自分が《[^》]*煌臨》したとき/.test(head)
          && !(ev('kourin', playerIdx) > 0)) return false;
      // 本回合最初攻擊/攔截、N回目以降攻擊
      if (/最初のアタック\/ブロックなら/.test(head)) {
        const isBlocker = sourceInst
          && this.pendingAttack?.blockerUid === sourceInst.uid;
        if (isBlocker) {
          if (p.field.filter((c) => c.blockedThisTurn).length > 1) return false;
        } else if ((this._attacksThisTurn?.[playerIdx] || 0) > 1) return false;
      }
      if ((m = head.match(/ターンの(\d+)回目以降のアタックなら/))) {
        if ((this._attacksThisTurn?.[playerIdx] || 0) < Number(m[1])) return false;
      }
      // 顏色/契約精靈存在
      if ((m = body.match(/自分の(赤|緑|紫|白|青|黄)のスピリットが(?:いる間|いるとき|1体以上)/))) {
        const ok = p.field.some((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)
          && this.instanceColors(c).includes(colorMap[m[1]]));
        if (!ok) return false;
      }
      if (/契約スピリットがいる間/.test(body)) {
        const colorM = body.match(/自分の(赤|緑|紫|白|青|黄)の契約スピリットがいる間/);
        const zones = [...p.field, ...p.soulStateZone];
        const ok = zones.some((c) => {
          const card = this.db.getCard(c.cardId);
          const isContract = card.contractCard
            || (c.kourinStack || []).some((id) => this.db.getCard(id).contractCard);
          if (!isContract) return false;
          if (colorM && !(card.colors || []).includes(colorMap[colorM[1]])) return false;
          return true;
        });
        if (!ok) return false;
      }
      // 疲勞事件
      if (/^このスピリットが[^。]{0,25}疲労したとき/.test(head)
          && !(sourceInst?.exhausted && ev('exhausted', playerIdx) > 0)) return false;
      if (/自分のスピリットが疲労したとき/.test(head)
          && !(ev('exhausted', playerIdx) > 0)) return false;
      // ---- 批次10 條件真判定 ----
      // 前段效果結果（そうしたとき/なら：本回合已有任一效果結算；
      // 戻したなら/手札に加えたとき/コアを置いたとき/破棄できなかったとき）
      if (/^(?:そうしたとき|そうしたなら)、/.test(head)
          && !(ev('effectResolved', playerIdx) > 0)) return false;
      if (/^(?:[^。]{0,25}を戻したなら|戻したなら)、/.test(head)
          && !(ev('bounced', playerIdx) + ev('bounced', oppIdx) > 0)) return false;
      if (/^手札に加えたとき、/.test(head) && !(ev('handAdded', playerIdx) > 0)) return false;
      if (/^コアを置いたとき、/.test(head) && !(ev('corePlaced', playerIdx) > 0)) return false;
      if (/^破棄できなかったとき、/.test(head)
          && (ev('milled', playerIdx) + ev('milled', oppIdx) > 0)) return false;
      if (/^この効果で/.test(head)) {
        if (/できなかったとき/.test(head)) {
          const failed = /破壊できなかった/.test(head)
            ? ev('destroyed', oppIdx) + ev('destroyed', playerIdx) === 0
            : /破棄できなかった/.test(head)
              ? ev('milled', playerIdx) + ev('milled', oppIdx) === 0
              : /戻せなかった/.test(head)
                ? ev('bounced', playerIdx) + ev('bounced', oppIdx) === 0
                : ev('effectResolved', playerIdx) === 0;
          if (!failed) return false;
        }
        if (/疲労したとき/.test(head)
            && !(ev('exhausted', oppIdx) + ev('exhausted', playerIdx) > 0)) return false;
        if (/消滅\/破壊したとき/.test(head)
            && !(ev('vanished', oppIdx) + ev('destroyed', oppIdx) > 0)) return false;
        const milledTypeM = head.match(/この効果で(?:コスト([\d\/]+)の)?(スピリット|マジック|ブレイヴ|ネクサス)?カードが破棄されたとき/);
        if (milledTypeM) {
          const milled = [...evCards('milled', playerIdx), ...evCards('milled', oppIdx)];
          const typeMap = { スピリット: 'spirit', マジック: 'magic', ブレイヴ: 'brave', ネクサス: 'nexus' };
          const costs = milledTypeM[1] ? milledTypeM[1].split('/').map(Number) : null;
          const ok = milled.some((c) =>
            (!milledTypeM[2] || c.type === typeMap[milledTypeM[2]])
            && (!costs || costs.includes(c.cost)));
          if (!ok) return false;
        }
      }
      // 存在條件擴充：系統多重（/・と）+契約/スピリット・ネクサス
      if ((m = body.match(/系統[:：]?「([^」]+)」(?:\/「([^」]+)」|と「([^」]+)」)*を持つ自分の(スピリット|アルティメット|契約スピリット|スピリット\/ネクサス)(?:がいる(?:とき|間|なら)|があるなら)/))) {
        const fams = [m[1], m[2], m[3]].filter(Boolean);
        const both = /と「/.test(m[0]);
        const zones = [...p.field, ...p.soulStateZone, ...p.mirageZone];
        const ok = zones.some((c) => {
          const card = this.db.getCard(c.cardId);
          if (m[4] === 'アルティメット' && card.type !== 'ultimate') return false;
          if (m[4] === '契約スピリット'
              && !(card.contractCard
                || (c.kourinStack || []).some((id) => this.db.getCard(id).contractCard))) return false;
          if (m[4] === 'スピリット'
              && !Game.COMBAT_TYPES.includes(card.type)) return false;
          const instFams = this._instanceFamilies(c);
          return both ? fams.every((f) => instFams.includes(f))
            : fams.some((f) => instFams.includes(f));
        });
        if (!ok) return false;
      }
      if ((m = body.match(/カード名に「([^」]+)」(?:\/「([^」]+)」)*を含む自分のスピリットがいる(?:とき|間)/))) {
        const names = [m[1], m[2]].filter(Boolean);
        const ok = p.field.some((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)
          && names.some((n) => this._instanceNames(c).some((x) => x.includes(n))));
        if (!ok) return false;
      }
      if ((m = body.match(/このスピリット以外の系統[:：]?「([^」]+)」を持つ自分のスピリット\/ネクサスがあるなら/))) {
        const ok = p.field.some((c) => c !== sourceInst
          && this._instanceFamilies(c).includes(m[1]));
        if (!ok) return false;
      }
      if (/自分の(?:(?:赤|緑|紫|白|青|黄)\d色の)?神話ブレイヴがあるとき/.test(body)) {
        const colorM = body.match(/自分の(赤|緑|紫|白|青|黄)\d色の神話ブレイヴ/);
        const braves = [];
        for (const c of p.field) {
          if (this.db.getCard(c.cardId).type === 'brave') braves.push(c.cardId);
          for (const b of c.bravedWith || []) braves.push(b.cardId);
        }
        const ok = braves.some((id) => {
          const card = this.db.getCard(id);
          return (card.family || []).includes('神話')
            && (!colorM || (card.colors || []).includes(colorMap[colorM[1]]));
        });
        if (!ok) return false;
      }
      if ((m = body.match(/(自分か相手の|自分の|相手の)アルティメットがいる(?:間|とき)/))) {
        const pools = m[1] === '自分か相手の' ? [p, opp] : m[1] === '相手の' ? [opp] : [p];
        if (!pools.some((pl) => pl.field.some((c) =>
          this.db.getCard(c.cardId).type === 'ultimate'))) return false;
      }
      if ((m = body.match(/自分のフィールドに【([^】]+)】を持つ[^。]{0,25}が(\d+)枚以上あるとき/))) {
        const zones = [...p.field, ...p.mirageZone];
        const n = zones.filter((c) =>
          (this.db.getCard(c.cardId).text || '').includes(`【${m[1]}`)).length;
        if (n < Number(m[2])) return false;
      }
      if ((m = body.match(/フィールドにシンボル(\d+)つ以上のスピリットがいるとき/))) {
        const ok = [...p.field, ...opp.field].some((c) =>
          Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)
          && this.instanceSymbolCount(c) >= Number(m[1]));
        if (!ok) return false;
      }
      if ((m = body.match(/自分のトラッシュに「([^」]+)」が(\d+)枚以上ある間/))) {
        const n = p.cardTrash.filter((id) =>
          this.db.getCard(id).name.includes(m[1])).length;
        if (n < Number(m[2])) return false;
      }
      if ((m = body.match(/自分の(フィールド|トラッシュ)が【(赤|緑|紫|白|青|黄)シンボルのみ＆(\d+)つ以上】のとき/))) {
        const color = colorMap[m[2]];
        const need = Number(m[3]);
        if (m[1] === 'フィールド') {
          const symInsts = p.field.filter((c) => this.instanceSymbolCount(c) > 0);
          const total = symInsts.reduce((s, c) => s + this.instanceSymbolCount(c), 0);
          const only = symInsts.length > 0
            && symInsts.every((c) => this.instanceColors(c).every((col) => col === color));
          if (!only || total < need) return false;
        } else {
          const colored = p.cardTrash.map((id) => this.db.getCard(id))
            .filter((c) => (c.colors || []).length);
          const total = colored.filter((c) => c.colors.includes(color)).length;
          const only = colored.length > 0
            && colored.every((c) => c.colors.every((col) => col === color));
          if (!only || total < need) return false;
        }
      }
      if ((m = body.match(/自分のフィールドに系統[:：]?「([^」]+)」を持つスピリットが(\d+)体以上いる(?:間|とき)/))) {
        const n = p.field.filter((c) =>
          Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)
          && this._instanceFamilies(c).includes(m[1])).length;
        if (n < Number(m[2])) return false;
      }
      if ((m = body.match(/自分のフィールドに系統[:：]?「([^」]+)」を持つスピリット\/アルティメットしかいないとき/))) {
        const spirits = p.field.filter((c) =>
          Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type));
        if (!spirits.length
            || !spirits.every((c) => this._instanceFamilies(c).includes(m[1]))) return false;
      }
      // 回合/計數/設置/手牌合計/自身卡名/ミラージュ設置
      if (/^自分のターンなら/.test(head) && this.activePlayerIndex !== playerIdx) return false;
      if (/^相手のターンなら/.test(head) && this.activePlayerIndex === playerIdx) return false;
      if ((m = body.match(/自分のカウント(\d+)\/(\d+)のとき/))) {
        if (![Number(m[1]), Number(m[2])].includes(p.counter || 0)) return false;
      }
      if ((m = body.match(/(相手の|自分の)バーストがセットされているとき/))) {
        const pool = m[1] === '相手の' ? opp : p;
        if (!pool.burstZone.length) return false;
      }
      if ((m = body.match(/自分の手札\/手元(?:にあるカード)?の?合計枚数が相手と同じか(少ない|多い)とき/))) {
        // 手元以手牌近似（引擎無手元區）
        if (m[1] === '少ない' ? p.hand.length > opp.hand.length
          : p.hand.length < opp.hand.length) return false;
      }
      if ((m = body.match(/相手の手札\/手元のカードが合計(\d+)枚以上のとき/))) {
        if (opp.hand.length < Number(m[1])) return false;
      }
      if ((m = head.match(/このスピリットが「([^」]+)」なら/))) {
        const names = sourceInst ? [
          ...this._instanceNames(sourceInst),
          ...(sourceInst.kourinStack || []).map((id) => this.db.getCard(id).name),
        ] : [];
        if (!names.some((n) => n.includes(m[1]))) return false;
      }
      if ((m = body.match(/(?:自分の(赤|緑|紫|白|青|黄)の)?ミラージュをセットしていれば/))) {
        const ok = p.mirageZone.some((c) => !m[1]
          || (this.db.getCard(c.cardId).colors || []).includes(colorMap[m[1]]));
        if (!ok) return false;
      }
      // 召喚來源/方式旗標（playCard/效果召喚/爆發召喚設定）
      if ((m = head.match(/(デッキ|手元|トラッシュ)から召喚(?:したとき|していたとき)/))) {
        const zoneMap = { デッキ: 'deck', 手元: 'temoto', トラッシュ: 'trash' };
        if (sourceInst?.summonedFrom !== zoneMap[m[1]]
            && context.summonedInst?.summonedFrom !== zoneMap[m[1]]) return false;
      }
      if (/^手札から配置したとき/.test(head)
          && sourceInst?.summonedFrom !== 'hand') return false;
      if (/本来のコストを支払って召喚(?:したとき|されたとき|され)/.test(head)
          && !(sourceInst?.paidFullCost || context.summonedInst?.paidFullCost)) return false;
      if (/^バースト効果で召喚されたとき/.test(head)
          && sourceInst?.summonedFrom !== 'burst') return false;
      if (/^『お互いのアタックステップ』で召喚されたとき/.test(head)
          && sourceInst?.summonedStep !== 'attack') return false;
      if (/^トラッシュから使用していたとき/.test(head)) {
        const mu = this._magicUsedTurn?.[playerIdx];
        if (!(mu && mu.turn === this.turnCounter && mu.fromTrash)) return false;
      }
      if (/(?:手札にある)?このカードを使用するとき/.test(head)) {
        const mu = this._magicUsedTurn?.[playerIdx];
        const usedThis = mu && mu.turn === this.turnCounter && sourceInst
          && mu.cardIds.includes(sourceInst.cardId);
        if (!context.playingCard && !usedThis) return false;
      }
      // 事件條件（本回合事件計數/事件卡）
      if ((m = head.match(/(?:系統[:：]?「([^」]+)」を持つ)?自分の(アルティメット|ブレイヴ)が召喚されたとき/))) {
        const type = m[2] === 'アルティメット' ? 'ultimate' : 'brave';
        const summoned = evCards('summoned', playerIdx);
        const ok = (context.summonedInst
            && this.db.getCard(context.summonedInst.cardId).type === type
            && (!m[1] || this._instanceFamilies(context.summonedInst).includes(m[1])))
          || summoned.some((c) => c.type === type
            && (!m[1] || (c.family || []).includes(m[1])));
        if (!ok) return false;
      }
      if (/自分のネクサスが配置されたとき/.test(head)) {
        const ok = (context.summonedInst
            && this.db.getCard(context.summonedInst.cardId).type === 'nexus')
          || evCards('summoned', playerIdx).some((c) => c.type === 'nexus');
        if (!ok) return false;
      }
      if ((m = head.match(/(自分の|相手の)アルティメットがアタックしたとき/))) {
        const pool = m[1] === '自分の' ? p : opp;
        const atk = context.attackerInst
          || pool.field.find((c) => c.uid === this.pendingAttack?.attackerUid)
          || pool.field.find((c) => c.exhausted && c.attackedThisTurn);
        if (!atk || this.db.getCard(atk.cardId).type !== 'ultimate') return false;
      }
      if (/相手のスピリットが消滅したとき/.test(head)
          && !(ev('vanished', oppIdx) > 0)) return false;
      if (/消滅\/破壊されたとき/.test(head)
          && !(ev('vanished', playerIdx) + ev('destroyed', playerIdx) > 0)
          && !context.destroyedInst) return false;
      if (/相手によって破壊されたとき/.test(head)
          && !(ev('destroyed', playerIdx) > 0) && !context.destroyedInst) return false;
      if (/ライフが増えたとき/.test(head)
          && !(ev('lifeGained', playerIdx) > 0)) return false;
      if ((m = head.match(/(自分か相手の|相手の|自分の)ライフが減(?:ったとき|るとき)/))) {
        const ownLost = (this._lifeLostThisTurn?.[playerIdx] || 0) > 0 || context.ownLifeReduced;
        const oppLost = (this._lifeLostThisTurn?.[oppIdx] || 0) > 0 || context.lifeReduced;
        const ok = m[1] === '自分か相手の' ? (ownLost || oppLost)
          : m[1] === '相手の' ? oppLost : ownLost;
        if (!ok) return false;
      }
      if (/相手の「デッキ破棄効果」が発揮するとき/.test(head)
          && !(ev('milled', playerIdx) > 0)) return false;
      if (/カウントが増えたとき/.test(head)
          && !(ev('counterIncreased', playerIdx) > 0)) return false;
      if (/(?:自分の|相手の)?スピリットが(?:効果で)?回復したとき|アタックしたスピリット\/アルティメットが効果で回復したとき/.test(head)
          && !(ev('refreshed', playerIdx) + ev('refreshed', oppIdx) > 0)) return false;
      if (/相手のスピリット\/アルティメットが疲労したとき/.test(head)
          && !(ev('exhausted', oppIdx) > 0)) return false;
      if ((m = head.match(/自分の「([^」]+)」が[^。]{0,20}疲労したとき/))) {
        const ok = evCards('exhausted', playerIdx).some((c) => c.name.includes(m[1]))
          || p.field.some((c) => c.exhausted
            && this._instanceNames(c).some((n) => n.includes(m[1])));
        if (!ok) return false;
      }
      if (/オープンされたとき/.test(head)) {
        const last = this._lastOpenedCard?.[playerIdx];
        if (!(last && last.turn === this.turnCounter)) return false;
      }
      if (/手元に(?:カードが)?置かれたとき/.test(head)) {
        // 手元以手牌近似：本回合手牌增加事件
        const idx = /相手/.test(head) ? oppIdx : playerIdx;
        if (!(ev('handAdded', idx) > 0)) return false;
      }
      if (/ミラージュをセットしたとき/.test(head)
          && !(ev('mirageSet', playerIdx) > 0)) return false;
      if (/合体したとき/.test(head)) {
        const ok = /相手のスピリットが合体したとき/.test(head)
          ? opp.field.some((c) => c.bravedWith?.length)
          : !!(sourceInst?.bravedWith?.length
            || p.field.some((c) => c.bravedWith?.length));
        if (!ok) return false;
      }
      if ((m = head.match(/【([^】]+)】を発揮したとき/))) {
        if (!(this._keywordFiredTurn?.[playerIdx]?.turn === this.turnCounter
          && this._keywordFiredTurn[playerIdx].keywords.includes(m[1]))) return false;
      }
      if ((m = head.match(/召喚を(\d+)回以上していたとき/))) {
        if (ev('summoned', playerIdx) < Number(m[1])) return false;
      }
      if ((m = head.match(/自分の「([^」]+)」がアタックしていたとき/))) {
        const ok = p.field.some((c) => c.attackedThisTurn
          && this._instanceNames(c).some((n) => n.includes(m[1])));
        if (!ok) return false;
      }
      if (/自分のスピリットがアタックしていたとき/.test(head)
          && !((this._attacksThisTurn?.[playerIdx] || 0) > 0)) return false;
      if ((m = head.match(/自分が系統[:：]?「([^」]+)」を持つ[^。]{0,35}を(?:召喚|配置)するとき/))) {
        const ok = context.playingCard
          ? (context.playingCard.family || []).includes(m[1])
          : evCards('summoned', playerIdx).some((c) => (c.family || []).includes(m[1]));
        if (!ok) return false;
      }
      if (/自分がアルティメットカードを召喚するとき/.test(head)) {
        const ok = context.playingCard
          ? context.playingCard.type === 'ultimate'
          : evCards('summoned', playerIdx).some((c) => c.type === 'ultimate');
        if (!ok) return false;
      }
      // ---- 批次10b 條件真判定 ----
      if (/内容を見て、[^。]{0,35}のとき、そのバーストを破棄/.test(body)) {
        // 爆發內容條件由 destroyOpponentBurst 結算時檢查，此處不擋
      }
      if (/この効果で[^。]{0,40}戻せなかったとき/.test(head)
          && (ev('bounced', playerIdx) + ev('bounced', oppIdx) > 0)) return false;
      if ((m = head.match(/自分が系統[:：]?「([^」]+)」を持つ[^。]{0,40}を(?:召喚\/配置\/使用|召喚\/配置|召喚|配置|使用)するとき/))) {
        const ok = context.playingCard
          ? (context.playingCard.family || []).includes(m[1])
          : evCards('summoned', playerIdx).some((c) => (c.family || []).includes(m[1]));
        if (!ok) return false;
      }
      if ((m = body.match(/自分のフィールドに(赤|緑|紫|白|青|黄)のスピリットがいるとき/))) {
        if (!p.field.some((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)
            && this.instanceColors(c).includes(colorMap[m[1]]))) return false;
      }
      if ((m = body.match(/自分の「([^」]+)」(と「([^」]+)」|(?:\/「[^」]+」)+)がいる(?:とき|間)/))) {
        const names = [m[1], m[3],
          ...[...m[2].matchAll(/「([^」]+)」/g)].map((x) => x[1])].filter(Boolean);
        const zones = [...p.field, ...p.soulStateZone, ...p.mirageZone];
        const has = (n) => zones.some((c) =>
          this._instanceNames(c).some((x) => x.includes(n)));
        const ok = m[2].startsWith('と') ? names.every(has) : names.some(has);
        if (!ok) return false;
      }
      if ((m = body.match(/自分の「([^」]+)」((?:\/「[^」]+」)+)がアタックしている間/))) {
        const names = [m[1], ...[...m[2].matchAll(/「([^」]+)」/g)].map((x) => x[1])];
        const atk = context.attackerInst
          || p.field.find((c) => c.uid === this.pendingAttack?.attackerUid)
          || p.field.find((c) => c.exhausted && c.attackedThisTurn);
        if (!atk || !names.some((n) =>
            this._instanceNames(atk).some((x) => x.includes(n)))) return false;
      }
      if ((m = body.match(/このスピリットのコアが(\d+)個以上のとき/))) {
        if (!sourceInst || sourceInst.cores.length < Number(m[1])) return false;
      }
      if ((m = body.match(/このスピリットの煌臨元に「([^」]+)」があるとき/))) {
        const stack = (sourceInst?.kourinStack || []).slice(0, -1);
        if (!stack.some((id) => this.db.getCard(id).name.includes(m[1]))) return false;
      }
      if ((m = body.match(/(相手の|自分の)?トラッシュが(\d+)枚以上あるとき/))) {
        const pool = m[1] === '相手の' ? opp : p;
        if (pool.cardTrash.length < Number(m[2])) return false;
      }
      if ((m = body.match(/自分の手札が(\d+)枚のとき/))) {
        if (p.hand.length !== Number(m[1])) return false;
      }
      if (/相手のスピリットが破壊されたとき/.test(head)
          && !(ev('destroyed', oppIdx) > 0)) return false;
      if (/^効果で召喚されたとき/.test(head)
          && !(sourceInst?.summonedByEffect || context.summonedInst?.summonedByEffect)) return false;
      if (/トラッシュにある間/.test(head)) {
        if (!sourceInst || !p.cardTrash.includes(sourceInst.cardId)) return false;
      }
      if (/^このとき、/.test(head) && !(ev('effectResolved', playerIdx) > 0)) return false;
      if (/ライフが減っていたなら/.test(head)
          && !((this._lifeLostThisTurn?.[playerIdx] || 0) > 0)) return false;
      if (/バトル解決時/.test(head)) {
        const atkUid = this.pendingAttack?.attackerUid;
        const blkUid = this.pendingAttack?.blockerUid;
        const atk = [...p.field, ...opp.field].find((c) => c.uid === atkUid);
        const blk = [...p.field, ...opp.field].find((c) => c.uid === blkUid);
        const bpM = head.match(/バトルしている相手のスピリットがBP(\d+)以下のとき/);
        if (bpM) {
          const target = atk && opp.field.includes(atk) ? atk : blk;
          if (!target || this.effectiveBp(target) > Number(bpM[1])) return false;
        }
        if (/Lvがブロックした相手のスピリット(?:\/アルティメット)?以上のとき/.test(head)) {
          if (!atk || !blk || this.levelOf(atk) < this.levelOf(blk)) return false;
        }
      }
      if ((m = body.match(/系統[:：]?「([^」]+)」を持つコスト(\d+)以上の自分のスピリットがアタックしている間/))) {
        const atk = context.attackerInst
          || p.field.find((c) => c.uid === this.pendingAttack?.attackerUid)
          || p.field.find((c) => c.exhausted && c.attackedThisTurn);
        if (!atk || !this._instanceFamilies(atk).includes(m[1])
            || this.db.getCard(atk.cardId).cost < Number(m[2])) return false;
      }
      if ((m = head.match(/カード名に「([^」]+)」を含むカードを《[^》]*煌臨》するとき/))) {
        const ok = evCards('kourin', playerIdx).some((c) => c.name.includes(m[1]))
          || (context.kourinInst
            && this._instanceNames(context.kourinInst).some((n) => n.includes(m[1])));
        if (!ok) return false;
      }
      if ((m = head.match(/《煌臨》で系統[:：]?「([^」]+)」を持つカードを重ねるとき/))) {
        if (!evCards('kourin', playerIdx).some((c) =>
            (c.family || []).includes(m[1]))) return false;
      }
      if ((m = head.match(/自分の「([^」]+)」が《契約煌臨》したとき/))) {
        const ok = evCards('kourin', playerIdx).some((c) => c.name.includes(m[1]))
          || p.field.some((c) => (c.kourinStack || []).some((id) =>
              this.db.getCard(id).name.includes(m[1])));
        if (!ok) return false;
      }
      if (/このスピリットに「[^」]+」(?:\/「[^」]+」)*を《契約煌臨》するとき/.test(head)
          && !(ev('kourin', playerIdx) > 0)) return false;
      if (/【[^】]+】で入れ替えるとき/.test(head)
          && !(ev('swapped', playerIdx) > 0)) return false;
      if (/《神託》か効果でボイドからコアが増えたとき/.test(head)
          && !(ev('coreGained', playerIdx) > 0)) return false;
      if (/自分のネクサスが、?[^。]{0,35}効果で破壊されたとき/.test(head)) {
        const ok = (context.destroyedInst
            && this.db.getCard(context.destroyedInst.cardId).type === 'nexus')
          || evCards('destroyed', playerIdx).some((c) => c.type === 'nexus');
        if (!ok) return false;
      }
      if (/バースト効果を持つカードが破棄されたとき|バーストカードが破棄されたとき/.test(head)) {
        const milled = [...evCards('milled', playerIdx), ...evCards('milled', oppIdx)];
        const ok = milled.some((c) => parseCardEffects(c).some((cl) => cl.kind === 'burst'));
        if (!ok) return false;
      }
      if (/この効果でそのスピリットのコアが0個になったとき/.test(head)
          && !(ev('vanished', oppIdx) + ev('vanished', playerIdx) > 0)) return false;
      if (/バトルしている相手のスピリットを消滅\/破壊したとき/.test(head)
          && !(ev('vanished', oppIdx) + ev('destroyed', oppIdx) > 0)) return false;
      if ((m = body.match(/《零転醒：自分のカウント(\d+)/))) {
        if ((p.counter || 0) !== Number(m[1])) return false;
      }
      if (/このスピリットを【[^】]+】で並べたとき/.test(head)) {
        const ok = sourceInst?.summonedByEffect
          || evCards('summoned', playerIdx).some((c) =>
              sourceInst && c.id === sourceInst.cardId);
        if (!ok) return false;
      }
      if (/自分のデッキの表向きのこのカードをドローするとき/.test(head)) {
        const ok = context.drawingCardId
          ? context.drawingCardId === sourceInst?.cardId
          : p.deck[0] === sourceInst?.cardId || p.hand.includes(sourceInst?.cardId);
        if (!ok) return false;
      }
      if (/自分が《封印》したとき/.test(head)
          && !(ev('sealed', playerIdx) > 0)) return false;
      if (/《顕現》していたとき/.test(head)
          && sourceInst?.summonedFrom !== 'manifest') return false;
      if ((m = head.match(/この効果で系統[:：]?「([^」]+)」(?:\/「([^」]+)」|と「([^」]+)」)*を持つカードを置いたとき/))) {
        const fams = [m[1], m[2], m[3]].filter(Boolean);
        const placed = [...evCards('placed', playerIdx), ...evCards('handAdded', playerIdx),
          ...evCards('summoned', playerIdx)];
        const ok = placed.some((c) => fams.some((f) => (c.family || []).includes(f)))
          || ev('effectResolved', playerIdx) > 0
            && [...p.hand, ...p.cardTrash].some((id) =>
              fams.some((f) => (this.db.getCard(id).family || []).includes(f)));
        if (!ok) return false;
      }
      if (/手札にあるこのカードは、[^。]{0,70}効果で破棄されるとき/.test(head)) {
        // 破棄置換條件由棄牌路徑檢查（discardOpponentHand 等），此處要求在手牌
        if (!sourceInst || !p.hand.includes(sourceInst.cardId)) return false;
      }
      if (/(?:このカード|このスピリットカード)が相手の「[^」]+」で破棄されたとき/.test(head)
          || /相手のＵトリガー\/「[^」]+」によって自分のデッキからトラッシュに置かれたとき/.test(head)
          || /自分の(?:赤|緑|紫|白|青|黄)のミラージュ効果でトラッシュに置かれたとき/.test(head)) {
        const milledIds = (this._eventCards?.milled?.[playerIdx] || []);
        if (!sourceInst || !milledIds.includes(sourceInst.cardId)) return false;
      }
      if ((m = body.match(/カード名に「([^」]+)」を含む自分のスピリットがいれば/))) {
        if (!p.field.some((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)
            && this._instanceNames(c).some((n) => n.includes(m[1])))) return false;
      }
      if (/手元に置き、置いたとき/.test(body)
          && !(ev('handAdded', playerIdx) + ev('placed', playerIdx) > 0)
          && !context.playingCard) return false;
      if (/相手の効果が発揮したとき/.test(head)
          && !(ev('effectResolved', oppIdx) > 0)) return false;
      if (/相手の効果で手札かデッキに戻るとき/.test(head)
          && !context.bouncing && !(ev('bounced', playerIdx) > 0)) return false;
      if ((m = body.match(/自分のネクサスすべてが(赤|緑|紫|白|青|黄)なら/))) {
        const nexuses = p.field.filter((c) => this.db.getCard(c.cardId).type === 'nexus');
        if (!nexuses.length || !nexuses.every((c) =>
            this.instanceColors(c).includes(colorMap[m[1]]))) return false;
      }
      if ((m = head.match(/自分がカード名に「([^」]+)」を含むネクサスカードを配置するとき/))) {
        const ok = context.playingCard
          ? context.playingCard.type === 'nexus' && context.playingCard.name.includes(m[1])
          : evCards('summoned', playerIdx).some((c) =>
              c.type === 'nexus' && c.name.includes(m[1]));
        if (!ok) return false;
      }
      if (/セットしているこのカードは、自分で破棄するとき/.test(head)) {
        if (!sourceInst || !(p.burstZone.some((b) => b.cardId === sourceInst.cardId)
            || p.mirageZone.some((b) => b.cardId === sourceInst.cardId))) return false;
      }
      if ((m = head.match(/このスピリットは、カード名に「([^」]+)」を含むコスト(\d+)以下のカードの煌臨元になるとき/))) {
        const ok = evCards('kourin', playerIdx).some((c) =>
          c.name.includes(m[1]) && c.cost <= Number(m[2]))
          || (sourceInst?.kourinStack || []).length > 1;
        if (!ok) return false;
      }
      if ((m = body.match(/自分のフィールドに【([^】]+)】を持つマジックカードがある間/))) {
        const zones = [...p.field, ...p.mirageZone];
        if (!zones.some((c) => this.db.getCard(c.cardId).type === 'magic'
            && (this.db.getCard(c.cardId).text || '').includes(`【${m[1]}`))) return false;
      }
      // ---- 批次15 條件真判定 ----
      {
        const first = body.split('。')[0];
        const atkInst = context.attackerInst
          || [...p.field, ...opp.field].find((c) => c.uid === this.pendingAttack?.attackerUid)
          || null;
        const blkInst = [...p.field, ...opp.field]
          .find((c) => c.uid === this.pendingAttack?.blockerUid) || null;
        const famList = (text) => [...text.matchAll(/系統[:：]?「([^」]+)」(?:\/「([^」]+)」)*/g)]
          .flatMap((x) => [x[1], x[2]].filter(Boolean));
        const nameList = (text) => [...text.matchAll(/「([^」]+)」/g)].map((x) => x[1]);
        // 計數區魂核心（計數>0 近似魂核心在計數區，同既有判定）
        if (/カウントエリアに（ソウルコア）があるとき|カウントエリアにがあれば/.test(body)
            && !(p.counter > 0)) return false;
        // 被指定（本回合被效果指定追蹤 _targetedThisTurn）
        if (/対象に(?:なったとき|なるとき)/.test(first)) {
          const recs = (this._targetedThisTurn?.[playerIdx] || [])
            .filter((r) => r.turn === this.turnCounter);
          const kwM = first.match(/【([^】]+)】の対象に/);
          const famM = famList(first);
          const namedM = first.match(/自分のスピリットの「([^」]+)」|自分の「([^」]+)」/);
          const ok = recs.some((r) => {
            if (/相手の/.test(first) && r.byIdx === playerIdx) return false;
            if (kwM && !(r.keywords || []).includes(kwM[1])) return false;
            const rc = this.db.getCard(r.cardId);
            if (famM.length && !famM.some((f) => (rc.family || []).includes(f))) return false;
            const nm = namedM && (namedM[1] || namedM[2]);
            if (nm && !rc.name.includes(nm)) return false;
            if (/このスピリットが/.test(first) && sourceInst && r.uid !== sourceInst.uid) return false;
            return true;
          }) || (sourceInst && sourceInst.targetedTurn === this.turnCounter
            && (!kwM || (sourceInst.targetedKeywords || []).includes(kwM[1])));
          if (!ok) return false;
        }
        // 據點被破壞/自身被對手效果破壞/生命被減
        if (/自分のネクサスが破壊されたとき/.test(first)) {
          const ok = (context.destroyedInst
              && this.db.getCard(context.destroyedInst.cardId).type === 'nexus')
            || evCards('destroyed', playerIdx).some((c) => c.type === 'nexus');
          if (!ok) return false;
        }
        if (/(?:相手によってこのスピリットが破壊されたとき|このスピリットが相手の(?:スピリット|アルティメット|ネクサス|マジック)の効果で破壊されたとき)/.test(first)) {
          const ok = context.destroyedInst === sourceInst
            || (clause.trigger === 'destroyed' && ev('destroyed', playerIdx) > 0)
            || evCards('destroyed', playerIdx).some((c) => sourceInst && c.id === sourceInst.cardId);
          if (!ok) return false;
        }
        if (/(?:相手のスピリットによって|相手によって)自分のライフが減らされたとき/.test(first)
            && !((this._lifeLostThisTurn?.[playerIdx] || 0) > 0 || context.ownLifeReduced)) {
          return false;
        }
        // 煌臨事件（系統/具名/費用/自身/對手，含召喚/《煌臨》複合）
        if (/《[^》]*煌臨》したとき|《顕現》したとき/.test(first)
            && !/自分が《/.test(first)) {
          const isOpp = /相手の(?:スピリット|アルティメット)/.test(first);
          const evtIdx = isOpp ? oppIdx : playerIdx;
          const pool = [...evCards('kourin', evtIdx),
            ...(/召喚\/《/.test(first) ? evCards('summoned', evtIdx) : [])];
          const fams = famList(first);
          const costM = first.match(/コスト(\d+)以上/);
          const namedM = first.match(/自分の「([^」]+)」(?:\/「([^」]+)」)?/);
          let ok;
          if (/このスピリットに《/.test(first)) {
            ok = (sourceInst?.kourinStack || []).length > 1 || ev('kourin', playerIdx) > 0;
          } else if (fams.length || costM || namedM) {
            const names = namedM ? [namedM[1], namedM[2]].filter(Boolean) : [];
            ok = pool.some((c) =>
              (!fams.length || fams.some((f) => (c.family || []).includes(f)))
              && (!costM || c.cost >= Number(costM[1]))
              && (!names.length || names.some((n) => c.name.includes(n))))
              || (context.kourinInst && evtIdx === playerIdx
                && (!fams.length || fams.some((f) => this._instanceFamilies(context.kourinInst).includes(f)))
                && (!names.length || names.some((n) =>
                  this._instanceNames(context.kourinInst).some((x) => x.includes(n)))));
          } else {
            ok = ev('kourin', evtIdx) > 0
              || (/《顕現》/.test(first) && ev('summoned', evtIdx) > 0);
          }
          if (!ok) return false;
        }
        // 棄卻/手牌召喚條件事件
        if (/(?:コスト(\d+)以上の)?自分の「([^」]+)」が破壊されたとき/.test(first)
            || /系統[:：]?「[^」]+」(?:\/「[^」]+」)*を持つ自分の「([^」]+)」が破壊されたとき/.test(first)) {
          const costM = first.match(/コスト(\d+)以上/);
          const fams = famList(first);
          const nm = (first.match(/自分の「([^」]+)」が破壊されたとき/) || [])[1];
          const ok = evCards('destroyed', playerIdx).some((c) =>
            (!nm || c.name.includes(nm))
            && (!costM || c.cost >= Number(costM[1]))
            && (!fams.length || fams.some((f) => (c.family || []).includes(f))));
          if (!ok) return false;
        }
        if ((m = first.match(/「([^」]+)」が自分のトラッシュに置かれたとき/))) {
          if (!evCards('milled', playerIdx).some((c) => c.name.includes(m[1]))) return false;
        }
        if (/自分の異魔神ブレイヴが召喚されたとき/.test(first)) {
          const ok = evCards('summoned', playerIdx).some((c) =>
            c.type === 'brave' && (c.name.includes('異魔神') || (c.family || []).includes('異魔神')))
            || p.field.some((c) => this.db.getCard(c.cardId).type === 'brave'
              && this.db.getCard(c.cardId).name.includes('異魔神'));
          if (!ok) return false;
        }
        if ((m = first.match(/自分の(赤|緑|紫|白|青|黄)の[^。]{0,15}ネクサスが配置されたとき/))) {
          const ok = evCards('summoned', playerIdx).some((c) =>
            c.type === 'nexus' && (c.colors || []).includes(colorMap[m[1]]));
          if (!ok) return false;
        }
        if ((m = first.match(/自分のカウントが減ったとき(\d+)以上なら/))) {
          if ((p.counter || 0) < Number(m[1])) return false;
        }
        if (/自分の「[^」]+」のコアが減ったとき|自分の創界神ネクサスの「[^」]+」のコアが減ったとき/.test(first)
            && !(ev('coreRemoved', playerIdx) > 0)) return false;
        if (/魂状態になったとき/.test(first)
            && !(ev('soulState', playerIdx) > 0)) return false;
        // BP0/核心上限指定破壞（自帶 BP- 條款先結算，或場上已有目標）
        if (/それら?がBP0なら破壊|BP0になったスピリットを破壊/.test(body)) {
          const selfContained = clause.actions.some((a) =>
            a.type === 'bpModify' && a.amount < 0);
          const hasTarget = opp.field.some((c) =>
            Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)
            && this.effectiveBp(c) <= 0);
          if (!selfContained && !hasTarget) return false;
        }
        if ((m = body.match(/その対象がコア(\d+)個以下なら、?破壊する/))) {
          const hasTarget = opp.field.some((c) => c.cores.length <= Number(m[1]));
          if (!hasTarget && !context.attackerInst) return false;
        }
        // 符號色數（連鎖條件）
        if ((m = body.match(/自分のシンボルが(\d+)色あれば|条件《シンボル(\d+)色》|シンボル(\d+)色あれば/))) {
          const need = Number(m[1] || m[2] || m[3]);
          const colors = new Set();
          for (const c of p.field) {
            if (this.instanceSymbolCount(c) > 0) {
              for (const col of this.instanceColors(c)) colors.add(col);
            }
          }
          if (colors.size < need) return false;
        }
        // 自身 Lv/手牌比較
        if ((m = first.match(/このスピリットがLv(\d)のとき/))) {
          if (!sourceInst || this.levelOf(sourceInst) !== Number(m[1])) return false;
        }
        if (/自分の手札の枚数が相手より少ないとき/.test(first)
            && !(p.hand.length < opp.hand.length)) return false;
        // 攻擊中（自分のスピリットがアタックしている間，含系統/色/費用/Lv/具名）
        if (/アタックしている間/.test(first) && /自分の/.test(first)) {
          const fams = famList(first);
          const colorM = first.match(/自分の(赤|緑|紫|白|青|黄)(?:\/(赤|緑|紫|白|青|黄))?のスピリット/);
          const costM = first.match(/コスト(\d+)以上の自分のスピリット/);
          const lvM = first.match(/Lv(\d)の自分の/);
          const names = /自分の「[^」]+」と「[^」]+」が同時に/.test(first)
            ? nameList(first) : [];
          const pool = atkInst && p.field.includes(atkInst) ? [atkInst]
            : p.field.filter((c) => c.exhausted && c.attackedThisTurn);
          const ok = pool.some((c) => {
            const cc = this.db.getCard(c.cardId);
            if (!Game.COMBAT_TYPES.includes(cc.type)) return false;
            if (fams.length && !fams.some((f) => this._instanceFamilies(c).includes(f))) return false;
            if (colorM) {
              const cols = [colorM[1], colorM[2]].filter(Boolean).map((x) => colorMap[x]);
              if (!cols.some((col) => this.instanceColors(c).includes(col))) return false;
            }
            if (costM && cc.cost < Number(costM[1])) return false;
            if (lvM && this.levelOf(c) !== Number(lvM[1])) return false;
            if (names.length && !names.every((n) =>
              pool.some((x) => this._instanceNames(x).some((y) => y.includes(n))))) return false;
            return true;
          });
          if (!ok) return false;
        }
        // 戰鬥中（バトルしている間）
        if (/バトルしている間/.test(first)) {
          if (!this.pendingAttack) return false;
          const fams = famList(first);
          const nameM = first.match(/カード名に「([^」]+)」(?:を含む|と入っている|を持つ)/)
            || first.match(/自分の\[([^\]]+)\]/);
          const costMaxM = first.match(/コスト(\d+)以下/);
          const pool = [atkInst, blkInst].filter((c) => c && p.field.includes(c));
          if (/相手のアルティメットとバトルしている間/.test(first)) {
            const oppBattler = [atkInst, blkInst].find((c) => c && opp.field.includes(c));
            if (!oppBattler || this.db.getCard(oppBattler.cardId).type !== 'ultimate') return false;
          } else if (/このスピリットがバトルしている間/.test(first)) {
            if (!sourceInst || !pool.includes(sourceInst)) return false;
          } else if (fams.length || nameM || costMaxM) {
            const ok = pool.some((c) => {
              const cc = this.db.getCard(c.cardId);
              if (fams.length && !fams.some((f) => this._instanceFamilies(c).includes(f))) return false;
              if (nameM && !this._instanceNames(c).some((n) => n.includes(nameM[1]))) return false;
              if (costMaxM && cc.cost > Number(costMaxM[1])) return false;
              return true;
            });
            if (!ok) return false;
          }
        }
        if ((m = first.match(/自分のフィールドに【([^】]+)】を持つスピリットがいる間/))) {
          if (!p.field.some((c) => this._instanceKeywords(c).includes(m[1]))) return false;
        }
        if (/この効果で消滅しなかったとき/.test(first)
            && (ev('vanished', oppIdx) + ev('vanished', playerIdx) > 0)) return false;
        if (/この効果で入れ替えたとき/.test(first)
            && !(ev('swapped', playerIdx) > 0)) return false;
        if (/このスピリットはアタックできるとき/.test(first)) {
          if (!sourceInst || sourceInst.exhausted
              || !Game.COMBAT_TYPES.includes(this.db.getCard(sourceInst.cardId).type)) return false;
        }
        // 開啟/破棄卡判定擴充
        if (/そのカードが系統[:：]?「[^」]+」を持つスピリットカードのとき/.test(first)) {
          const fams = famList(first);
          const opened = openedCard();
          if (!opened || opened.type !== 'spirit'
              || !fams.some((f) => (opened.family || []).includes(f))) return false;
        }
        if (/破棄したカードがスピリットカードのとき/.test(first)) {
          const milled = [...evCards('milled', playerIdx), ...evCards('milled', oppIdx)];
          if (!milled.some((c) => c.type === 'spirit')) return false;
        }
        if (/そのカードすべてが系統[:：]?「[^」]+」(?:\/「[^」]+」)*を持つとき/.test(first)) {
          const fams = famList(first);
          const milled = [...evCards('milled', playerIdx), ...evCards('milled', oppIdx)];
          if (!milled.length
              || !milled.every((c) => fams.some((f) => (c.family || []).includes(f)))) return false;
        }
        if (/そのカードがスピリットカードのとき/.test(first)) {
          const opened = openedCard();
          if (!opened || opened.type !== 'spirit') return false;
        }
        // 系統召喚/配置事件
        if (/(?:このネクサス以外の)?系統[:：]?「[^」]+」を持つ自分の(?:スピリット\/ネクサス|スピリット|カード)が召喚\/配置されたとき/.test(first)) {
          const fams = famList(first);
          const ok = evCards('summoned', playerIdx).some((c) =>
            fams.some((f) => (c.family || []).includes(f)))
            || (context.summonedInst
              && fams.some((f) => this._instanceFamilies(context.summonedInst).includes(f)));
          if (!ok) return false;
        }
        // 魔法/關鍵字使用事件
        if ((m = first.match(/相手がマジックカード\/【([^】]+)】を使用したとき/))) {
          const mu = this._magicUsedTurn?.[oppIdx];
          const kw = this._keywordFiredTurn?.[oppIdx];
          const ok = (mu && mu.turn === this.turnCounter)
            || (kw && kw.turn === this.turnCounter && kw.keywords.includes(m[1]));
          if (!ok) return false;
        }
        if ((m = first.match(/自分が【([^】]+)】を使用したとき/))) {
          const kw = this._keywordFiredTurn?.[playerIdx];
          if (!(kw && kw.turn === this.turnCounter && kw.keywords.includes(m[1]))) return false;
        }
        // 牌庫破棄事件
        if (/自分のデッキが破棄されたとき/.test(first)
            && !(ev('milled', playerIdx) > 0)) return false;
        if (/相手のデッキを破棄したとき/.test(first)
            && !(ev('milled', oppIdx) > 0)) return false;
        if (/相手のデッキからスピリットカードが破棄されたとき/.test(first)
            && !evCards('milled', oppIdx).some((c) => c.type === 'spirit')) return false;
        if ((m = first.match(/自分のデッキが\d+度に(\d+)枚以上破棄されたとき/))) {
          if (ev('milled', playerIdx) < Number(m[1])) return false;
        }
        // 核心放置事件
        if (/(?:自分の効果でこのスピリットにコアが置かれたとき|このスピリット上に、?[^。]{0,30}コアが置かれるとき)/.test(first)
            && !(ev('corePlaced', playerIdx) > 0)) return false;
        // 爆發條件達成（棄卻區爆發卡：本回合任一爆發事件近似）
        if (/トラッシュにあるこのカードがバースト条件を満たしたとき/.test(first)) {
          const ok = (this._lifeLostThisTurn?.[playerIdx] || 0) > 0
            || ev('destroyed', playerIdx) > 0
            || ev('summoned', oppIdx) > 0
            || ev('burstSet', playerIdx) > 0;
          if (!ok) return false;
        }
        if ((m = first.match(/自分がターンの(\d+)回目以降のアタックをしたとき/))) {
          if ((this._attacksThisTurn?.[playerIdx] || 0) < Number(m[1])) return false;
        }
        if ((m = first.match(/トラッシュ\/煌臨元を含む自分の「([^」]+)」が(\d+)つ以上あるとき/))) {
          const inTrash = p.cardTrash.filter((id) =>
            this.db.getCard(id).name.includes(m[1])).length;
          const inField = [...p.field, ...p.soulStateZone].filter((c) =>
            this._instanceNames(c).some((n) => n.includes(m[1]))
            || (c.kourinStack || []).some((id) => this.db.getCard(id).name.includes(m[1]))).length;
          if (inTrash + inField < Number(m[2])) return false;
        }
        if (/系統[:：]?「[^」]+」を持つ自分のスピリットが、?ターンの最初にアタックしたとき/.test(first)) {
          const fams = famList(first);
          const ok = (this._attacksThisTurn?.[playerIdx] || 0) <= 1
            && atkInst && p.field.includes(atkInst)
            && fams.some((f) => this._instanceFamilies(atkInst).includes(f));
          if (!ok) return false;
        }
        if (/相手によって破壊されていたとき/.test(first)
            && !(ev('destroyed', playerIdx) > 0)) return false;
        if ((m = first.match(/この効果で(\d+)枚以上除外したとき/))) {
          if (ev('exiled', playerIdx) < Number(m[1])) return false;
        }
        // そうしたとき複合：召喚/配置しなければ（本回合未召喚時成立）
        if (/召喚\/配置しなければ/.test(first)
            && ev('summoned', playerIdx) > 0) return false;
      }
      // ---- 批次16 條件真判定 ----
      {
        const first16 = head.split('。')[0];
        const fam16List = (text) => [...text.matchAll(/系統[:：]?「([^」]+)」(?:\/「([^」]+)」)*/g)]
          .flatMap((x) => [x[1], x[2]].filter(Boolean));
        const name16List = (text) => [...text.matchAll(/「([^」]+)」/g)].map((x) => x[1]);
        const kw16 = (idx) => {
          const rec = this._keywordFiredTurn?.[idx];
          return rec && rec.turn === this.turnCounter ? rec.keywords : [];
        };
        const magic16 = (idx) => {
          const rec = this._magicUsedTurn?.[idx];
          return rec && rec.turn === this.turnCounter
            ? rec.cardIds.map((id) => this.db.getCard(id)) : [];
        };
        const atk16 = context.attackerInst
          || [...p.field, ...opp.field].find((c) => c.uid === this.pendingAttack?.attackerUid)
          || null;
        const blk16 = context.blockerInst
          || [...p.field, ...opp.field].find((c) => c.uid === this.pendingAttack?.blockerUid)
          || null;
        const cardMatches16 = (card, text) => {
          const fams = fam16List(text);
          if (fams.length && !fams.some((f) => (card.family || []).includes(f))) return false;
          const colorM = text.match(/(赤|緑|紫|白|青|黄)(?:\/(赤|緑|紫|白|青|黄))?の(?:スピリット|アルティメット|ネクサス|カード|マジック)/)
            || text.match(/自分の(赤|緑|紫|白|青|黄)(?:\/(赤|緑|紫|白|青|黄))?の/);
          if (colorM) {
            const cols = [colorM[1], colorM[2]].filter(Boolean).map((x) => colorMap[x]);
            if (!cols.some((col) => (card.colors || []).includes(col))) return false;
          }
          const nameM = text.match(/カード名に「([^」]+)」(?:を含む|と入っている)/)
            || text.match(/自分の「([^」]+)」(?:\/「([^」]+)」)*/);
          if (nameM) {
            const names = [nameM[1], nameM[2]].filter(Boolean);
            if (!names.some((n) => card.name.includes(n))) return false;
          }
          const kwM = text.match(/【([^】：]+)】を持つ/);
          if (kwM && !(card.text || '').includes(`【${kwM[1]}`)) return false;
          const costMinM = text.match(/コスト(\d+)以上/);
          if (costMinM && card.cost < Number(costMinM[1])) return false;
          const costMaxM = text.match(/コスト(\d+)以下/);
          if (costMaxM && card.cost > Number(costMaxM[1])) return false;
          if (/アルティメット/.test(text) && !/スピリット\/アルティメット/.test(text)
              && card.type !== 'ultimate') return false;
          if (/ネクサス/.test(text) && !/スピリット\/ネクサス|ネクサス\/|カード/.test(text)
              && card.type !== 'nexus') return false;
          if (/ブレイヴ/.test(text) && !/スピリット\/ブレイヴ/.test(text)
              && card.type !== 'brave') return false;
          return true;
        };
        const instMatches16 = (inst, text) => {
          if (!inst) return false;
          const card = this.db.getCard(inst.cardId);
          const fams = fam16List(text);
          if (fams.length && !fams.some((f) => this._instanceFamilies(inst).includes(f))) return false;
          const colorM = text.match(/(赤|緑|紫|白|青|黄)(?:\/(赤|緑|紫|白|青|黄))?(?:\d色)?の(?:スピリット|アルティメット|ネクサス|契約スピリット)/)
            || text.match(/自分の(赤|緑|紫|白|青|黄)(?:\/(赤|緑|紫|白|青|黄))?の/);
          if (colorM) {
            const cols = [colorM[1], colorM[2]].filter(Boolean).map((x) => colorMap[x]);
            if (!cols.some((col) => this.instanceColors(inst).includes(col))) return false;
          }
          const nameM = text.match(/カード名に「([^」]+)」(?:を含む|と入っている)/)
            || text.match(/自分の「([^」]+)」(?:\/「([^」]+)」)*/);
          if (nameM) {
            const names = [nameM[1], nameM[2]].filter(Boolean);
            if (!names.some((n) => this._instanceNames(inst).some((x) => x.includes(n)))) return false;
          }
          const kwM = text.match(/【([^】：]+)】を持つ/);
          if (kwM && !this._instanceKeywords(inst).includes(kwM[1])
              && !(card.text || '').includes(`【${kwM[1]}`)) return false;
          const costMinM = text.match(/コスト(\d+)以上/);
          if (costMinM && card.cost < Number(costMinM[1])) return false;
          const costMaxM = text.match(/コスト(\d+)以下/);
          if (costMaxM && card.cost > Number(costMaxM[1])) return false;
          const costEqM = text.match(/本来のコストが(\d+)/);
          if (costEqM && card.cost !== Number(costEqM[1])) return false;
          if (/アルティメット/.test(text) && !/スピリット\/アルティメット/.test(text)
              && card.type !== 'ultimate') return false;
          if (/ネクサス/.test(text) && !/スピリット\/ネクサス|ネクサス\/|カード/.test(text)
              && card.type !== 'nexus') return false;
          if (/ブレイヴ/.test(text) && !/スピリット\/ブレイヴ|合体/.test(text)
              && card.type !== 'brave') return false;
          if (/疲労状態の/.test(text) && !inst.exhausted) return false;
          if (/回復状態の/.test(text) && inst.exhausted) return false;
          return true;
        };
        const eventOk16 = (kind, idx, text) => {
          const cards = evCards(kind, idx);
          if (!cards.length) return ev(kind, idx) > 0
            && !fam16List(text).length && !/「[^」]+」/.test(text);
          return cards.some((c) => cardMatches16(c, text));
        };

        // 消滅事件（自分の色精靈被消滅/對手精靈本回合消滅/消滅したなら）
        if (/消滅したとき|消滅していたなら|消滅したなら/.test(first16)) {
          let ok;
          if (/相手のスピリットが消滅/.test(first16)) {
            ok = ev('vanished', oppIdx) > 0;
          } else if (/自分の[^。]{0,20}スピリットが[^。]{0,20}消滅したとき/.test(first16)) {
            ok = eventOk16('vanished', playerIdx, first16)
              || (context.vanishedInst
                && instMatches16(context.vanishedInst, first16));
          } else if (/^消滅したなら/.test(first16)) {
            ok = ev('vanished', playerIdx) + ev('vanished', oppIdx) > 0;
          } else {
            ok = ev('vanished', playerIdx) + ev('vanished', oppIdx) > 0;
          }
          if (!ok) return false;
        }
        // 關鍵字破棄 EX 符號卡（【地鳴】でEXシンボルを持つカードを破棄したとき）
        if ((m = first16.match(/自分の【([^】]+)】でEXシンボルを持つカードを破棄したとき/))) {
          const milled = [...evCards('milled', playerIdx), ...evCards('milled', oppIdx)];
          const ok = kw16(playerIdx).includes(m[1])
            && milled.some((c) => /EXシンボル/.test(c.text || ''));
          if (!ok) return false;
        }
        // 魔法使用事件（系統魔法/【魔述】で使用/自分・相手が魔法使用）
        if (/【([^】]+)】でこのカードを使用していたなら/.test(body)) {
          const kwM = body.match(/【([^】]+)】でこのカードを使用していたなら/);
          if (!kw16(playerIdx).includes(kwM[1])) return false;
        }
        if (/自分が[^。]{0,40}マジックカード[^。]{0,20}使用したとき/.test(first16)) {
          if (!magic16(playerIdx).some((c) => cardMatches16(c, first16))) return false;
        }
        if (/相手が[^。]{0,30}マジック[^。]{0,20}使用(?:したとき|するとき)/.test(first16)
            || /相手はマジックの効果を使うとき/.test(first16)) {
          if (!magic16(oppIdx).length && !context.magicCard) return false;
        }
        if (/自分がマジックカードを使用するとき/.test(first16)
            && !magic16(playerIdx).length) return false;
        if ((m = first16.match(/自分が【([^】]+)】を使用するとき/))) {
          if (!kw16(playerIdx).includes(m[1])) return false;
        }
        // 攻擊/攔截事件（系統/色/關鍵字/具名，含アタック/ブロック複合）
        if (/アタック\/ブロックしたとき|アタックしたとき|ブロックしたとき/.test(first16)
            && /自分の|系統|【|カード名/.test(first16)
            && !/このスピリットがアタックしたとき|このスピリットがブロックしたとき/.test(first16)) {
          const wantAttack = /アタック/.test(first16);
          const wantBlock = /ブロック/.test(first16);
          let ok = false;
          if (wantAttack) {
            ok = ok || eventOk16('attacked', playerIdx, first16)
              || (atk16 && p.field.includes(atk16) && instMatches16(atk16, first16));
          }
          if (wantBlock) {
            ok = ok || eventOk16('blocked', playerIdx, first16)
              || (blk16 && p.field.includes(blk16) && instMatches16(blk16, first16));
          }
          if (!ok) return false;
        }
        // 破壞費用棄卻召喚（自分のコストN/Nのスピリットが破壊されたとき）
        if ((m = first16.match(/自分のコスト([\d\/]+)のスピリットが破壊されたとき/))) {
          const costs = m[1].split('/').map(Number);
          const ok = evCards('destroyed', playerIdx).some((c) => costs.includes(c.cost))
            || (context.destroyedInst
              && costs.includes(this.db.getCard(context.destroyedInst.cardId).cost));
          if (!ok) return false;
        }
        // 煌臨疊放事件（色/系統/卡名カードを重ねるとき；條件變更由
        // _checkKourinCondition 判定，此處只 gate 事件型條款）
        if (/《[^》]*煌臨》で[^。]{0,50}重ねるとき/.test(first16)
            && !clause.actions.some((a) => a.type === 'kourinCondChange')) {
          const stacked = [...evCards('kourin', playerIdx)];
          if (context.kourinInst) stacked.push(this.db.getCard(context.kourinInst.cardId));
          if (sourceInst?.kourinStack?.length > 1) {
            stacked.push(this.db.getCard(
              sourceInst.kourinStack[sourceInst.kourinStack.length - 1]));
          }
          if (!stacked.some((c) => cardMatches16(c, first16))) return false;
        }
        // 被破棄/牌庫破棄事件（このカードが…破棄されるとき/デッキから
        // トラッシュに置かれたとき；原因側以本回合破棄事件近似）
        if (/(?:このカード|このスピリットカード|このマジックカード)が[^。]{0,60}(?:破棄されるとき|破棄されたとき|トラッシュに置かれたとき)/.test(first16)
            || /自分のデッキが破棄されるとき/.test(first16)) {
          const milledIds = context.milledCards || [];
          const ok = (sourceInst && milledIds.includes(sourceInst.cardId))
            || ev('milled', playerIdx) > 0
            || (sourceInst && p.cardTrash.includes(sourceInst.cardId)
              && ev('milled', playerIdx) > 0);
          if (!ok) return false;
        }
        // 抽牌後（この効果でドローしたとき/自分がドローしたとき）
        if (/この効果でドローしたとき|自分がドローしたとき/.test(first16)
            && !(ev('drawn', playerIdx) > 0)) return false;
        // 手牌爆發條件（自分の手札にあるCのカードがバースト条件を満たしたとき）
        if ((m = first16.match(/自分の手札にある(赤|緑|紫|白|青|黄)(?:\/(赤|緑|紫|白|青|黄))?のカードがバースト条件を満たしたとき/))) {
          const cols = [m[1], m[2]].filter(Boolean).map((x) => colorMap[x]);
          const hasBurstCard = p.hand.some((id) => {
            const c = this.db.getCard(id);
            return cols.some((col) => (c.colors || []).includes(col))
              && parseCardEffects(c).some((cl) => cl.kind === 'burst');
          });
          const eventHappened = (this._lifeLostThisTurn?.[playerIdx] || 0) > 0
            || ev('destroyed', playerIdx) > 0
            || ev('summoned', oppIdx) > 0
            || ev('attacked', oppIdx) > 0
            || ev('burstSet', playerIdx) > 0;
          if (!hasBurstCard || !eventHappened) return false;
        }
        // 魂核心在儲備/場上/除外
        if (/ソウルコアが自分のリザーブにある間|自分のリザーブにソウルコアがある(?:間|とき)/.test(body)
            && p.soulCoreInReserve === false) return false;
        if (/自分のフィールドにソウルコアがあるとき/.test(first16)
            && !p.field.some((c) => c.soulCore)) return false;
        if (/自分のソウルコアが除外されているとき/.test(first16)
            && !(p.soulCoreInReserve === false
              && !p.field.some((c) => c.soulCore))) return false;
        if (/相手の[^。]{0,8}がリザーブにないとき/.test(first16)
            && opp.soulCoreInReserve !== false) return false;
        // 計數奇數/以上
        if ((m = body.match(/自分のカウントが奇数か(\d+)以上/))) {
          if (!((p.counter || 0) % 2 === 1 || (p.counter || 0) >= Number(m[1]))) return false;
        }
        // 除外對手卡數
        if ((m = body.match(/除外された相手のカードが(\d+)枚以上あるとき/))) {
          if ((opp.exileZone || []).length < Number(m[1])) return false;
        }
        // 契約精靈存在（魂狀態/煌臨元含む、色/費用限定）
        if (/契約スピリットがい(?:るとき|れば)/.test(body)) {
          const pool = [...p.field, ...p.soulStateZone];
          const ok = pool.some((inst) => {
            const card = this.db.getCard(inst.cardId);
            const isContract = card.contractCard
              || /契約スピリット/.test(card.text || '')
              || (inst.kourinStack || []).some((id) =>
                this.db.getCard(id).contractCard);
            return isContract && instMatches16(inst, body);
          });
          if (!ok) return false;
        }
        // 具名存在（魂狀態/煌臨元/棄卻含む、複數具名、Nつ以上）
        if ((m = body.match(/(?:魂状態\/煌臨元|トラッシュ\/煌臨元|煌臨元)を含む自分の「([^」]+)」が(\d+)つ以上ある(?:間|とき)/))) {
          const inTrash = p.cardTrash.filter((id) =>
            this.db.getCard(id).name.includes(m[1])).length;
          const inField = [...p.field, ...p.soulStateZone].filter((c) =>
            this._instanceNames(c).some((n) => n.includes(m[1]))
            || (c.kourinStack || []).some((id) =>
              this.db.getCard(id).name.includes(m[1]))).length;
          if (inTrash + inField < Number(m[2])) return false;
        }
        if (/(?:魂状態\/煌臨元|煌臨元)を含む自分の「[^」]+」がい(?:れば|るとき)/.test(body)) {
          const names = name16List(body);
          const ok = [...p.field, ...p.soulStateZone].some((c) =>
            names.some((n) => this._instanceNames(c).some((x) => x.includes(n))
              || (c.kourinStack || []).some((id) =>
                this.db.getCard(id).name.includes(n))));
          if (!ok) return false;
        }
        if (/自分のスピリットの「[^」]+」(?:\/「[^」]+」)+がいる/.test(body)) {
          const names = name16List(body);
          if (!names.some((n) => p.field.some((c) =>
            this._instanceNames(c).some((x) => x.includes(n))))) return false;
        }
        // 創界神據點核心數
        if ((m = body.match(/自分の(?:(赤|緑|紫|白|青|黄)\d?色の)?創界神ネクサス\d*つ?にコアが(\d+)個以上置かれている間/))) {
          const ok = p.field.some((c) => {
            const card = this.db.getCard(c.cardId);
            if (card.type !== 'nexus') return false;
            if (!/創界神|神託/.test(card.text || '') && !/創界神/.test(card.name)) return false;
            if (m[1] && !this.instanceColors(c).includes(colorMap[m[1]])) return false;
            return c.cores.length >= Number(m[2]);
          });
          if (!ok) return false;
        }
        // 符號數/場上色合計/色究極/色精靈數
        if ((m = body.match(/自分の(赤|緑|紫|白|青|黄)のシンボルが(\d+)個以上あるとき/))) {
          const total = p.field
            .filter((c) => this.instanceColors(c).includes(colorMap[m[1]]))
            .reduce((sum, c) => sum + this.instanceSymbolCount(c), 0);
          if (total < Number(m[2])) return false;
        }
        if ((m = body.match(/自分のフィールドに(赤|緑|紫|白|青|黄)のスピリットとネクサスが合計(\d+)つ以上あるとき/))) {
          const n = p.field.filter((c) =>
            ['spirit', 'nexus', 'ultimate'].includes(this.db.getCard(c.cardId).type)
            && this.instanceColors(c).includes(colorMap[m[1]])).length;
          if (n < Number(m[2])) return false;
        }
        if (/自分の[赤緑紫白青黄]のアルティメットがいるとき/.test(body)) {
          if (!p.field.some((c) => this.db.getCard(c.cardId).type === 'ultimate'
              && instMatches16(c, body))) return false;
        }
        if ((m = body.match(/自分の(赤|緑|紫|白|青|黄)\d色のスピリットが(\d+)体以上いるとき/))) {
          const n = p.field.filter((c) =>
            Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)
            && this.instanceColors(c).includes(colorMap[m[1]])).length;
          if (n < Number(m[2])) return false;
        }
        if (/自分のフィールドに(赤|緑|紫|白|青|黄)(?:\/神)?シンボルしか(?:なければ|ないとき)/.test(body)) {
          const mm = body.match(/自分のフィールドに(赤|緑|紫|白|青|黄)(?:\/神)?シンボルしか/);
          const colors = new Set();
          for (const c of p.field) {
            if (this.instanceSymbolCount(c) > 0) {
              for (const col of this.instanceColors(c)) colors.add(col);
            }
          }
          if (!colors.size || ![...colors].every((col) => col === colorMap[mm[1]])) return false;
        }
        if (/自分のフィールドに[赤緑紫白青黄]のスピリット\/ネクサスしかないとき/.test(body)) {
          const mm = body.match(/自分のフィールドに(赤|緑|紫|白|青|黄)のスピリット\/ネクサスしかないとき/);
          const pool = p.field.filter((c) =>
            ['spirit', 'nexus', 'ultimate', 'brave'].includes(this.db.getCard(c.cardId).type));
          if (!pool.length || !pool.every((c) =>
            this.instanceColors(c).includes(colorMap[mm[1]]))) return false;
        }
        // 棄卻/場上計數
        if ((m = body.match(/相手のトラッシュが(\d+)枚以上ある間/))) {
          if (opp.cardTrash.length < Number(m[1])) return false;
        }
        if ((m = body.match(/自分のトラッシュのコアが(\d+)個以上のとき/))) {
          if ((p.coreTrash || 0) < Number(m[1])) return false;
        }
        if ((m = body.match(/自分のフィールドにネクサスが(\d+)つだけある間/))) {
          const n = p.field.filter((c) => this.db.getCard(c.cardId).type === 'nexus').length;
          if (n !== Number(m[1])) return false;
        }
        if ((m = body.match(/相手のフィールドにスピリット\/ネクサスの色が(\d+)色以上のとき/))) {
          const colors = new Set();
          for (const c of opp.field) for (const col of this.instanceColors(c)) colors.add(col);
          if (colors.size < Number(m[1])) return false;
        }
        if (/自分のフィールドに合体スピリットがいる間|合体スピリットがいる/.test(body)
            && !p.field.some((c) => c.bravedWith?.length)) return false;
        if ((m = body.match(/自分のスピリット\/アルティメットのコスト合計が(\d+)以上のとき/))) {
          const total = p.field
            .filter((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type))
            .reduce((sum, c) => sum + this.db.getCard(c.cardId).cost, 0);
          if (total < Number(m[1])) return false;
        }
        if ((m = body.match(/カード名に「([^」]+)」と入っている自分のネクサスが(\d+)種類あるとき/))) {
          const kinds = new Set(p.field
            .filter((c) => this.db.getCard(c.cardId).type === 'nexus'
              && this._instanceNames(c).some((n) => n.includes(m[1])))
            .map((c) => this.db.getCard(c.cardId).name));
          if (kinds.size < Number(m[2])) return false;
        }
        // 一般存在（系統/色/關鍵字/具名精靈・據點がいるとき/いる間）
        if (/(?:自分の|相手の)[^。]{0,50}(?:スピリット|アルティメット|ネクサス|ブレイヴ)が(?:いるとき|いる間|いれば)/.test(first16)
            && !/契約スピリット|合体スピリット/.test(first16)) {
          const pool = /^相手の/.test(first16) ? opp.field : p.field;
          const countM = first16.match(/(\d+)体以上/);
          const matches = pool.filter((c) => instMatches16(c, first16)
            && Game.COMBAT_TYPES.concat('nexus').includes(this.db.getCard(c.cardId).type));
          if (matches.length < (countM ? Number(countM[1]) : 1)) return false;
        }
        // 召喚/配置/破壞/疲勞/合體事件（系統/色/關鍵字/具名限定）
        if (/自分の[^。]{0,50}(?:スピリット|アルティメット|ブレイヴ|ネクサス|カード)が(?:召喚された|配置された)とき/.test(first16)
            && !/この(?:スピリット|アルティメット|ネクサス|ブレイヴ|カード)が/.test(first16)) {
          const ok = eventOk16('summoned', playerIdx, first16)
            || (context.summonedInst && instMatches16(context.summonedInst, first16));
          if (!ok) return false;
        }
        if (/自分の[^。]{0,50}(?:スピリット|アルティメット|ネクサス)が破壊されたとき/.test(first16)
            && !/この(?:スピリット|アルティメット|ネクサス)が/.test(first16)
            && !/コスト[\d\/]+のスピリットが破壊されたとき/.test(first16)) {
          const ok = eventOk16('destroyed', playerIdx, first16)
            || (context.destroyedInst && instMatches16(context.destroyedInst, first16));
          if (!ok) return false;
        }
        if (/(?:自分の|相手の)[^。]{0,50}(?:スピリット|ネクサス)が(?:疲労した|重疲労した)とき/.test(first16)) {
          const idx = /^相手の/.test(first16) ? oppIdx : playerIdx;
          const ok = eventOk16('exhausted', idx, first16)
            || (context.exhaustedInst && instMatches16(context.exhaustedInst, first16));
          if (!ok) return false;
        }
        if (/相手のスピリット(?:\/アルティメット)?が合体したとき/.test(first16)
            && !(ev('combined', oppIdx) > 0
              || opp.field.some((c) => c.bravedWith?.length))) return false;
        if (/自分のスピリットが合体したとき/.test(first16)
            && !(ev('combined', playerIdx) > 0
              || p.field.some((c) => c.bravedWith?.length))) return false;
        // 回復事件
        if (/相手の[^。]{0,30}スピリットが(?:効果で)?回復(?:したとき|するとき)/.test(first16)
            && !(ev('refreshed', oppIdx) > 0)) return false;
        if (/自分のスピリットが回復したとき/.test(first16)
            && !(ev('refreshed', playerIdx) > 0)) return false;
        // 守護/戰鬥破壞變體
        if (/ガードしたとき/.test(first16)
            && !(ev('guarded', playerIdx) > 0
              || (this.pendingUTriggerResult && !this.pendingUTriggerResult.hit))) return false;
        if (/BPが同じか低いスピリットが破壊され、相手のスピリットだけを破壊したとき|BPを比べ相手のアルティメットだけを破壊したとき/.test(first16)
            && !context.battleDestroyed
            && !(ev('destroyed', oppIdx) > 0)) return false;
        // 開啟卡判定（色/關鍵字費用/魔法）
        if (/そのカードが[赤緑紫白青黄]のスピリットカードのとき/.test(first16)) {
          const opened = openedCard();
          if (!opened || opened.type !== 'spirit'
              || !cardMatches16(opened, first16)) return false;
        }
        if (/そのカードが【[^】]+】を持つコスト\d+以下のスピリットカードのとき/.test(first16)) {
          const opened = openedCard();
          if (!opened || opened.type !== 'spirit'
              || !cardMatches16(opened, first16)) return false;
        }
        if (/そのカードがマジックカードのとき/.test(first16)) {
          const opened = openedCard();
          if (!opened || opened.type !== 'magic') return false;
        }
        // 破棄卡種類/費用事件
        if (/(?:ネクサスカード|マジックカード|スピリットカード)を破棄したとき/.test(first16)) {
          const typeM = first16.match(/(ネクサス|マジック|スピリット)カードを破棄したとき/);
          const typeMap = { ネクサス: 'nexus', マジック: 'magic', スピリット: 'spirit' };
          const milled = [...evCards('milled', playerIdx), ...evCards('milled', oppIdx)];
          if (!milled.some((c) => c.type === typeMap[typeM[1]])) return false;
        }
        if ((m = first16.match(/コスト(\d+)以下のカードが破棄されたとき/))) {
          const milled = [...evCards('milled', playerIdx), ...evCards('milled', oppIdx)];
          if (!milled.some((c) => c.cost <= Number(m[1]))) return false;
        }
        // 手牌破棄/手牌・牌庫入棄卻事件
        if (/自分の手札にある[^。]{0,40}カードが破棄されたとき|系統[:：]?「[^」]+」を持つ自分の効果で自分の手札が破棄されたとき/.test(first16)) {
          if (!evCards('milled', playerIdx).some((c) => cardMatches16(c, first16))
              && !(ev('milled', playerIdx) > 0)) return false;
        }
        if (/自分の手札\/デッキから[^。]{0,40}がトラッシュに置かれたとき/.test(first16)) {
          if (!evCards('milled', playerIdx).some((c) => cardMatches16(c, first16))
              && !(ev('milled', playerIdx) > 0)) return false;
        }
        // 核心放置/核心歸零事件
        if (/この効果でコアが置かれたとき|コアが置かれたとき/.test(first16)
            && !(ev('corePlaced', playerIdx) > 0)) return false;
        if (/相手のスピリットのコアが0個になったとき|コア0個になったとき/.test(first16)
            && !(ev('vanished', oppIdx) > 0
              || opp.field.some((c) => c.cores.length === 0))) return false;
        // 消滅/破壞對手事件
        if (/(?:相手のスピリットを|自分の効果で相手のスピリットを|系統[:：]?「[^」]+」を持つ自分のスピリットが相手のスピリットを)消滅\/破壊したとき/.test(first16)
            && !(ev('vanished', oppIdx) + ev('destroyed', oppIdx) > 0)) return false;
        // 關鍵字發揮事件
        if ((m = first16.match(/自分のスピリットが【([^】]+)】(?:を発揮)?(?:したとき|するとき)/))) {
          if (!kw16(playerIdx).includes(m[1])) return false;
        }
        if ((m = first16.match(/【([^】]+)】を発揮したとき/))) {
          if (!kw16(playerIdx).includes(m[1])) return false;
        }
        // 爆發設置存在/生命事件/爆發發動事件
        if (/自分のバーストがセットされている間/.test(body) && !p.burstZone.length) return false;
        if (/相手のバーストがセットされている間/.test(body) && !opp.burstZone.length) return false;
        if (/自分のライフが減(?:った|らされた)とき/.test(first16)
            && !((this._lifeLostThisTurn?.[playerIdx] || 0) > 0
              || context.ownLifeReduced)) return false;
        // 「支払わなければ発動できない」是常駐費用限制（攔截當下發動），不以過去事件閘門擋
        if (/相手のバーストが発動したとき|相手がバーストを発動するとき/.test(first16)
            && !/支払わなければ/.test(first16)
            && !(ev('burstActivated', oppIdx) > 0)) return false;
        // 回手留場（survive 條款由 _trySurvive 在回手當下判定；其他條款以
        // 本回合回手事件判定）
        if (/相手の効果でフィールドから手札(?:\/デッキ)?に戻るとき/.test(first16)
            && !clause.actions.some((a) => a.type === 'survive')
            && !(ev('bounced', playerIdx) > 0)) return false;
        if (/相手のスピリットが手札\/デッキに戻るとき/.test(first16)
            && !(ev('bounced', oppIdx) > 0)) return false;
        // 合體宿主色/系統
        if ((m = first16.match(/合体元のスピリットが(赤|緑|紫|白|青|黄)\d色のとき/))) {
          const host = sourceInst?.bravedWith?.length ? sourceInst : null;
          if (!host || !this.instanceColors(host).includes(colorMap[m[1]])
              || this.instanceColors(host).length !== 1) return false;
        }
        if (/合体元のスピリットが系統[:：]?「[^」]+」を持つとき/.test(first16)) {
          const host = sourceInst?.bravedWith?.length ? sourceInst : null;
          if (!host || !instMatches16(host, first16)) return false;
        }
        // 未攔截攻擊者 BP 比較
        if (/ブロックされなかった相手のスピリットのBPがこのスピリットのBP以下のとき/.test(first16)) {
          if (!atk16 || !sourceInst
              || this.effectiveBp(atk16) > this.effectiveBp(sourceInst)) return false;
        }
        // 對手核心增益事件
        // 「置く場所を〜にする」是常駐轉向（攔截當下增益），不是過去事件觸發，不以事件閘門擋
        if (/相手が効果でボイドからコアを増や(?:すとき|したとき)/.test(first16)
            && !/置く場所/.test(first16)
            && !(ev('coreGained', oppIdx) > 0 || ev('corePlaced', oppIdx) > 0)) return false;
        // 對手本回合未攻擊
        if (/このターン、相手がアタックしていなかったとき/.test(first16)
            && (this._attacksThisTurn?.[oppIdx] || 0) > 0) return false;
        // 場上魔法設置事件
        if (/自分のフィールドにマジックカードが置かれたとき/.test(first16)
            && !(ev('mirageSet', playerIdx) > 0
              || p.mirageZone.some((c) => this.db.getCard(c.cardId).type === 'magic'))) return false;
        // 效果手牌召喚事件
        if (/効果で手札から召喚していたとき/.test(first16)
            && !(ev('summoned', playerIdx) > 0
              && p.field.some((c) => c.summonedByEffect
                && (c.summonedFrom === 'hand' || !c.summonedFrom)))) return false;
      }
      // ---- 批次17 條件真判定 ----
      // 存在條件/破棄事件/攻擊・攔截事件與攻擊中/破壞事件的通用規格判定。
      // 規格抽取：系統（/＝任一、と＝同時）、具名（「」/[]、カード名に含む）、
      // 色（複色任一）、費用上下限、種類、關鍵字、合體/契約/異魔神、體數。
      // 近似記錄：效果來源歸屬（自分の緑の効果で破棄等）以本回合破棄事件
      // 所在側近似（引擎事件不記錄來源色/系統）；手元以手牌近似；チーム名
      // 不同以體數近似；同時攻擊以本回合已攻擊者集合近似。
      {
        const first17 = head.split('。')[0];
        const fams17 = (text) => {
          const list = [];
          for (const mm of text.matchAll(/系統[:：]?「([^」]+)」((?:\/「[^」]+」|と「[^」]+」)*)/g)) {
            list.push(mm[1]);
            for (const x of mm[2].matchAll(/「([^」]+)」/g)) list.push(x[1]);
          }
          return list;
        };
        const names17 = (text) => {
          const list = [];
          for (const mm of text.matchAll(/\[([^\]]+)\]/g)) list.push(mm[1]);
          for (const mm of text.matchAll(/「([^」]+)」/g)) {
            const before = text.slice(Math.max(0, mm.index - 4), mm.index);
            if (/系統[:：]?$/.test(before)) continue;
            if (/効果名に$/.test(before)) continue;
            if (/効果$/.test(mm[1]) || /を/.test(mm[1])) continue;
            list.push(mm[1]);
          }
          return list;
        };
        const colors17 = (text) => {
          const list = [];
          for (const mm of text.matchAll(/(赤|緑|紫|白|青|黄)((?:\/(?:赤|緑|紫|白|青|黄))*)(?:\d色)?の/g)) {
            list.push(colorMap[mm[1]]);
            for (const x of mm[2].matchAll(/(赤|緑|紫|白|青|黄)/g)) list.push(colorMap[x[1]]);
          }
          return [...new Set(list)];
        };
        const keywords17 = (text) => [...text.matchAll(/【([^】：]+)(?:：[^】]*)?】(?:か【([^】：]+)(?:：[^】]*)?】)?を持つ/g)]
          .flatMap((mm) => [mm[1], mm[2]].filter(Boolean));
        // entry: {card, inst}；specText 為主體/對象規格片段
        const entryMatches17 = (entry, text) => {
          const { card, inst } = entry;
          const fams = fams17(text);
          if (fams.length) {
            const have = inst ? this._instanceFamilies(inst) : (card.family || []);
            const ok = /系統[:：]?「[^」]+」と「/.test(text)
              ? fams.every((f) => have.includes(f))
              : fams.some((f) => have.includes(f));
            if (!ok) return false;
          }
          const names = names17(text);
          if (names.length) {
            const have = inst ? this._instanceNames(inst) : [card.name];
            if (!names.some((n) => have.some((x) => x.includes(n)))) return false;
          }
          const cols = colors17(text);
          if (cols.length) {
            const have = inst ? this.instanceColors(inst) : (card.colors || []);
            if (!cols.some((c) => have.includes(c))) return false;
          }
          const kws = keywords17(text);
          if (kws.length) {
            const have = inst ? this._instanceKeywords(inst) : (card.keywords || []);
            if (!kws.some((k) => have.includes(k)
                || (card.text || '').includes(`【${k}`))) return false;
          }
          const costMin = text.match(/コスト(?:が)?(\d+)以上/);
          if (costMin && card.cost < Number(costMin[1])) return false;
          const costMax = text.match(/コスト(?:が)?(\d+)以下/);
          if (costMax && card.cost > Number(costMax[1])) return false;
          if (/合体スピリット|合体アルティメット/.test(text)
              && !(inst?.bravedWith?.length)) return false;
          if (/契約スピリット/.test(text)) {
            const isContract = card.contractCard
              || (inst?.kourinStack || []).some((id) => this.db.getCard(id).contractCard);
            if (!isContract) return false;
          }
          if (/異魔神ブレイヴ/.test(text)
              && !(card.type === 'brave'
                && (card.name.includes('異魔神') || (card.family || []).includes('異魔神')))) return false;
          if (/【煌臨中】/.test(text) && !((inst?.kourinStack || []).length > 1)) return false;
          if (/転醒ネクサス/.test(text)
              && !(card.type === 'nexus' && /転醒/.test(card.text || ''))) return false;
          // 種類：複合型別任一；具名規格時種類只作上限過濾
          const types = [];
          if (/スピリット\/アルティメット\/ネクサス/.test(text)) types.push('spirit', 'ultimate', 'nexus');
          else if (/スピリット\/ネクサス/.test(text)) types.push('spirit', 'ultimate', 'nexus');
          else if (/ネクサス\/ミラージュ/.test(text)) types.push('nexus', 'magic');
          else if (/スピリットカード\/アルティメットカード/.test(text)) types.push('spirit', 'ultimate');
          else if (/アルティメット/.test(text) && !/スピリット/.test(text)) types.push('ultimate');
          else if (/マジックカード/.test(text)) types.push('magic');
          else if (/ブレイヴ/.test(text) && !/スピリット/.test(text)) types.push('brave');
          else if (/ネクサス/.test(text) && !/スピリット/.test(text)) types.push('nexus');
          else if (/スピリット/.test(text)) types.push('spirit', 'ultimate');
          if (types.length && !types.includes(card.type)) return false;
          if (/バーストカード/.test(text)
              && !parseCardEffects(card).some((cl) => cl.kind === 'burst')) return false;
          return true;
        };
        const stripPrefix17 = (s) => {
          let t = s;
          for (let i = 0; i < 6; i++) {
            const next = t
              .replace(/^(?:さらに、|その後、|また、|または、|ターンに\d+回、?|ステップに\d+回、?|バトルに\d+回、?|〔[^〕]*〕\s*|［[^］]*］|【(?:セット中|煌臨中|合体中)】|この効果発揮後、|この効果で[^、。]*とき、|そうしたとき、|自分のアタックステップ開始時に、)/, '')
              .replace(/^(?:手札|トラッシュ|手札\/トラッシュ|手札\/手元)にあるこの(?:カード|スピリットカード|マジックカード)は、?/, '')
              .replace(/^セットしているこのカードは、?/, '')
              .replace(/^このカードは、?/, '');
            if (next === t) break;
            t = next;
          }
          return t;
        };
        const ownerIdxs17 = (text) => {
          if (/自分か相手の/.test(text)) return [playerIdx, oppIdx];
          if (/相手の(?:フィールド|手元|手札|トラッシュ|デッキ|スピリット|アルティメット|ネクサス|ブレイヴ|カード|「)/.test(text)
              || /^相手の/.test(text)) return [oppIdx];
          return [playerIdx];
        };
        const pool17 = (text) => {
          const entries = [];
          for (const idx of ownerIdxs17(text)) {
            const pl = this._p(idx);
            if (/その中に/.test(text)) {
              const opened = openedCard();
              if (opened) entries.push({ card: opened, inst: null });
              for (const c of [...evCards('milled', playerIdx), ...evCards('milled', oppIdx)]) {
                entries.push({ card: c, inst: null });
              }
            } else if (/トラッシュに|トラッシュが/.test(text)) {
              for (const id of pl.cardTrash) entries.push({ card: this.db.getCard(id), inst: null });
            } else if (/手元に|手札に/.test(text)) {
              for (const id of pl.hand) entries.push({ card: this.db.getCard(id), inst: null });
            } else if (/魂状態の自分のカード/.test(text)) {
              for (const inst of pl.soulStateZone) entries.push({ card: this.db.getCard(inst.cardId), inst });
            } else if (/煌臨元に/.test(text)) {
              for (const id of (sourceInst?.kourinStack || []).slice(0, -1)) {
                entries.push({ card: this.db.getCard(id), inst: null });
              }
            } else {
              for (const inst of pl.field) {
                if (/このスピリット以外/.test(text) && inst === sourceInst) continue;
                entries.push({ card: this.db.getCard(inst.cardId), inst });
                for (const b of inst.bravedWith || []) {
                  entries.push({ card: this.db.getCard(b.cardId), inst: b });
                }
              }
              if (/魂状態|煌臨元を含む|ミラージュ/.test(text) || names17(text).length) {
                for (const inst of pl.soulStateZone) entries.push({ card: this.db.getCard(inst.cardId), inst });
                for (const inst of pl.mirageZone) entries.push({ card: this.db.getCard(inst.cardId), inst });
              }
            }
          }
          return entries;
        };
        const existenceAltOk17 = (spec) => {
          const text = stripPrefix17(spec.trim());
          if (!text) return true;
          // 符號總數/符號色數
          let mm = text.match(/シンボルが(\d+)つ以上/);
          if (mm) {
            const total = ownerIdxs17(text).reduce((sum, idx) => sum
              + this._p(idx).field.reduce((s, c) => s + this.instanceSymbolCount(c), 0), 0);
            return total >= Number(mm[1]);
          }
          mm = text.match(/シンボルが(\d+)色/);
          if (mm) {
            const colors = new Set();
            for (const idx of ownerIdxs17(text)) {
              for (const c of this._p(idx).field) {
                if (this.instanceSymbolCount(c) > 0) {
                  for (const col of this.instanceColors(c)) colors.add(col);
                }
              }
            }
            return colors.size >= Number(mm[1]);
          }
          const pool = pool17(text);
          const matches = pool.filter((e) => entryMatches17(e, text));
          // 色數（手元/棄卻區色數、具名色數）
          mm = text.match(/色が(\d+)色以上/);
          if (mm) {
            const base = /手元に|手札に|トラッシュに/.test(text) ? pool : matches;
            const colors = new Set();
            for (const e of base) {
              for (const col of (e.inst ? this.instanceColors(e.inst) : (e.card.colors || []))) colors.add(col);
            }
            return colors.size >= Number(mm[1]);
          }
          // それぞれN体ずつ：每個具名/每色至少 N
          if (/それぞれ/.test(text)) {
            const per = Number((text.match(/それぞれ(\d+)体/) || [])[1] || 1);
            const names = names17(text);
            if (names.length > 1) {
              return names.every((n) => pool.filter((e) =>
                (e.inst ? this._instanceNames(e.inst) : [e.card.name])
                  .some((x) => x.includes(n))).length >= per);
            }
            const cols = colors17(text);
            if (cols.length > 1) {
              return cols.every((col) => pool.filter((e) =>
                (e.inst ? this.instanceColors(e.inst) : (e.card.colors || []))
                  .includes(col)
                && Game.COMBAT_TYPES.includes(e.card.type)).length >= per);
            }
          }
          const countM = text.match(/(?:合計)?(\d+)(?:体|つ|枚)以上/)
            || text.match(/(\d+)(?:体|つ|枚)ずつ/);
          const need = countM ? Number(countM[1]) : 1;
          if (/カード名の異なる/.test(text)) {
            return new Set(matches.map((e) => e.card.name)).size >= need;
          }
          return matches.length >= need;
        };
        const existenceOk17 = (segment) => {
          const alts = segment.split(/があるか、|か、|か(?=系統|【|自分の|相手の)/)
            .map((s) => s.trim()).filter(Boolean);
          return alts.some((alt) => existenceAltOk17(alt));
        };

        // 存在條件（〜が…ある間/あるとき/あれば/いる間/いるとき/いれば）
        {
          const existM = first17.match(/^(.*が[^、。]{0,25}?(?<!して|されて)(?:ある間|あるとき|あれば|いる間|いるとき|いれば))、/);
          const countOnlyM = first17.match(/^(?:さらに、|その後、)?(\d+(?:体|つ|枚)以上(?:いる間|ある間|あるとき|いるとき))、/);
          if (existM) {
            let segment = existM[1].replace(/(?:ある間|あるとき|あれば|いる間|いるとき|いれば)$/, '');
            // 前段條件（この効果で破壊したとき、〜がいれば）只取後段主體
            const tailSeg = segment.split(/(?:とき|なら)、/).pop();
            if (tailSeg && tailSeg !== segment && /が|以上/.test(tailSeg)) segment = tailSeg;
            // カウントエリアは場上精靈ではなく計數區（批次16 整合修正）
            if (/カウントエリア/.test(segment)) {
              if (!(p.counter > 0)) return false;
            } else if (!existenceOk17(segment)) return false;
          } else if (countOnlyM) {
            // 拆分後只剩體數的條款（5体以上いる間）：以自己精靈數近似
            const need = Number(countOnlyM[1].match(/\d+/)[0]);
            if (this._spiritCount(playerIdx) < need) return false;
          }
        }
        // 魂核心/核心放置狀態
        if (/にが置かれている(?:とき|間)、/.test(first17)
            || /フィールドにがある間、/.test(first17)) {
          const names = names17(first17);
          const ok = names.length
            ? p.field.some((c) => c.soulCore
                && names.some((n) => this._instanceNames(c).some((x) => x.includes(n))))
            : p.field.some((c) => c.soulCore);
          if (!ok) return false;
        }
        if ((m = first17.match(/にコアが(\d+)個以上置かれているとき、/))) {
          const names = names17(first17);
          const ok = p.field.some((c) => c.cores.length >= Number(m[1])
            && (!names.length
              || names.some((n) => this._instanceNames(c).some((x) => x.includes(n)))));
          if (!ok) return false;
        }
        // 破棄事件（破棄されたとき/破棄されるとき/破棄したとき）
        if (/破棄(?:された|される|した)とき(?:、|召喚|配置|セット)/.test(first17)) {
          const countM = first17.match(/(\d+)枚以上破棄したとき/);
          const sideIdxs = /自分か相手の/.test(first17) ? [playerIdx, oppIdx]
            : /相手の(?:デッキ|手札|手元|バースト)/.test(first17) ? [oppIdx]
            : /自分の(?:デッキ|手札|手元)|この(?:カード|スピリットカード|マジックカード)は/.test(first17)
              ? [playerIdx] : [playerIdx, oppIdx];
          const milled = sideIdxs.flatMap((idx) => evCards('milled', idx));
          if (countM) {
            const total = sideIdxs.reduce((s, idx) => s + ev('milled', idx), 0);
            if (total < Number(countM[1])) return false;
          } else if (/この(?:カード|スピリットカード|マジックカード)は[^。]*効果で破棄(?:された|される)とき/.test(first17)
              || /ブレイヴカード\d*枚は、自分の効果で破棄されるとき/.test(first17)) {
            // 自身被破棄：破棄事件卡含自身，或破棄置換時仍在手牌
            const ok = (sourceInst && milled.some((c) => c.id === sourceInst.cardId))
              || (sourceInst && p.hand.includes(sourceInst.cardId)
                && /破棄されるとき/.test(first17));
            if (!ok) return false;
          } else {
            // 對象規格：取破棄動詞前最後一個子句，剝除效果來源片段
            const verbIdx = first17.search(/破棄(?:された|される|した)とき/);
            let objText = first17.slice(0, verbIdx).split('、').pop();
            const effIdx = objText.lastIndexOf('効果で');
            if (effIdx !== -1) {
              const after = objText.slice(effIdx + 3);
              objText = /(?:カード|手札|バースト|「[^」]+」)(?:が|を)$/.test(after) ? after : '';
            }
            objText = objText.replace(/(?:カード|手札|バースト|「[^」]+」)(?:が|を)$/, (s) => s.slice(0, -1));
            const hasSpec = fams17(objText).length || names17(objText).length
              || /カード|バースト/.test(objText);
            const ok = hasSpec
              ? milled.some((c) => entryMatches17({ card: c, inst: null }, objText))
              : milled.length > 0
                || sideIdxs.some((idx) => ev('milled', idx) > 0);
            if (!ok) return false;
          }
        }
        // 攻擊/攔截事件與攻擊中
        if (/(?:アタック(?:\/ブロック)?(?:したとき|している(?:間|とき))|ブロックしたとき)、/.test(first17)) {
          const verbM = first17.match(/^(.*?)(アタック\/ブロックしたとき|アタックしたとき|ブロックしたとき|アタック\/ブロックしている(?:間|とき)|アタックしている(?:間|とき))、/);
          const subject = stripPrefix17(verbM ? verbM[1] : first17);
          const verb = verbM ? verbM[2] : '';
          const wantAttack = /アタック/.test(verb);
          const wantBlock = /ブロック/.test(verb);
          const attacking = /している/.test(verb);
          if (/ターンの最初に/.test(subject)
              && (this._attacksThisTurn?.[playerIdx] || 0) > 1) return false;
          // 複合 OR（召喚したか、このスピリットがアタックしたとき）
          const summonOr = /召喚[^、。]*か、/.test(subject);
          const entries = [];
          const pushInst = (inst) => {
            if (inst && !entries.some((e) => e.inst === inst)) {
              entries.push({ card: this.db.getCard(inst.cardId), inst });
            }
          };
          if (wantAttack) {
            pushInst(context.attackerInst);
            pushInst([...p.field, ...opp.field]
              .find((c) => c.uid === this.pendingAttack?.attackerUid));
            for (const c of evCards('attacked', playerIdx)) entries.push({ card: c, inst: null });
            for (const c of evCards('attacked', oppIdx)) entries.push({ card: c, inst: null });
            for (const c of [...p.field, ...opp.field]) {
              if (c.attackedThisTurn) pushInst(c);
            }
          }
          if (wantBlock) {
            pushInst(context.blockerInst);
            pushInst([...p.field, ...opp.field]
              .find((c) => c.uid === this.pendingAttack?.blockerUid));
            for (const c of evCards('blocked', playerIdx)) entries.push({ card: c, inst: null });
            for (const c of evCards('blocked', oppIdx)) entries.push({ card: c, inst: null });
            for (const c of [...p.field, ...opp.field]) {
              if (c.blockedThisTurn) pushInst(c);
            }
          }
          if (/この(?:スピリット|ブレイヴ)が/.test(subject)) pushInst(sourceInst);
          let ok;
          if (/『[^』]*アタック時』を含む効果を持つ/.test(subject)) {
            ok = entries.some((e) => /アタック時/.test(e.card.text || ''));
          } else if (/同時に/.test(subject) && names17(subject).length > 1) {
            ok = names17(subject).every((n) => entries.some((e) =>
              (e.inst ? this._instanceNames(e.inst) : [e.card.name])
                .some((x) => x.includes(n))));
          } else if (/その対象が/.test(subject) || /^ブロックしたとき/.test(first17)
              || /この(?:スピリット|ブレイヴ)が/.test(subject)) {
            ok = entries.length > 0
              && (!/この(?:スピリット|ブレイヴ)が/.test(subject)
                || entries.some((e) => e.inst === sourceInst
                  || (attacking && this.pendingAttack
                    && (this.pendingAttack.attackerUid === sourceInst?.uid
                      || this.pendingAttack.blockerUid === sourceInst?.uid))));
          } else {
            // 主體所有者過濾：自分の〜只看自己攻擊/攔截者，相手の〜只看對手
            const ownOnly = /自分の/.test(subject) && !/相手の/.test(subject);
            const oppOnly = /相手の/.test(subject) && !/自分の/.test(subject);
            const poolEntries = entries.filter((e) => {
              if (!e.inst) return true;
              const inOwn = p.field.includes(e.inst);
              if (ownOnly && !inOwn) return false;
              if (oppOnly && inOwn) return false;
              return true;
            });
            ok = poolEntries.some((e) => entryMatches17(e, subject));
          }
          if (summonOr) ok = ok || ev('summoned', playerIdx) > 0;
          if (!ok) return false;
        }
        // 破壞事件（破壊されたとき/破壊したとき/消滅・破壊したとき）
        if (/(?:破壊されたとき|破壊したとき|消滅\/破壊したとき)、/.test(first17)
            && !/^この効果で/.test(head)) {
          const isDestroyed = /破壊されたとき、/.test(first17)
            && !/破壊したとき、/.test(first17);
          if (isDestroyed) {
            const subject = stripPrefix17(
              first17.slice(0, first17.search(/破壊されたとき、/)).split('、').pop());
            const bothSides = !/自分の/.test(subject);
            const pool = [
              ...evCards('destroyed', playerIdx),
              ...(bothSides ? evCards('destroyed', oppIdx) : []),
            ].map((c) => ({ card: c, inst: null }));
            if (context.destroyedInst) {
              pool.push({ card: this.db.getCard(context.destroyedInst.cardId),
                inst: context.destroyedInst });
            }
            const ok = /この(?:スピリット|アルティメット|ネクサス)が/.test(subject)
              ? pool.some((e) => e.inst === sourceInst
                  || (sourceInst && e.card.id === sourceInst.cardId))
              : pool.some((e) => entryMatches17(e, subject));
            if (!ok) return false;
          } else {
            // 攻擊/攔截觸發的破壞後效果：等戰鬥結算以 battleDestroyed 觸發
            if (['attack', 'block', 'attackOrBlock', 'kourinOrAttack'].includes(clause.trigger)
                && !context.battleDestroyed) return false;
            const verbIdx = first17.search(/(?:消滅\/)?破壊したとき、/);
            let objText = first17.slice(0, verbIdx).split('、').pop();
            const effIdx = objText.lastIndexOf('効果で');
            if (effIdx !== -1) objText = objText.slice(effIdx + 3);
            // 主體（自分の「勇者」が相手の〜を）只取對象片段
            const objM = objText.match(/(相手の|自分の)([^、。]*)$/);
            if (objM && objText.indexOf(objM[0]) > 0) objText = objM[0];
            const ownObject = /^自分の/.test(objText);
            const oppObject = /^相手の/.test(objText);
            const pool = [
              ...evCards('destroyed', ownObject ? playerIdx : oppIdx),
              ...evCards('vanished', ownObject ? playerIdx : oppIdx),
              // 無所有者標記的對象（転醒ネクサスを破壊等）兩側都算
              ...(ownObject || oppObject ? [] : evCards('destroyed', playerIdx)),
            ].map((c) => ({ card: c, inst: null }));
            if (context.destroyedInst) {
              pool.push({ card: this.db.getCard(context.destroyedInst.cardId),
                inst: context.destroyedInst });
            }
            const hasSpec = /スピリット|アルティメット|ネクサス|ブレイヴ|対象/.test(objText);
            const ok = hasSpec && !/指定した対象|ブロックしたスピリット/.test(objText)
              ? pool.some((e) => entryMatches17(e, objText))
              : pool.length > 0;
            if (!ok) return false;
          }
        }
      }
      // ---- 批次18 條件真判定（improvements17 效果完整解析）----
      // 開頭條件家族通用規格判定：事件（入棄卻/轉醒/召喚/使用/發揮/
      // 關鍵字/回手/疲勞・回復/抽牌/戰鬥/核心放置/核心增益/被指定/
      // 出場・入替・設置/攔截宣言/爆發條件/煌臨/消滅・破壞場合）、
      // 關於進行（召喚・配置・使用・煌臨・發揮するとき）、不在/存在
      // なら、開啟卡/その中/自身規格、この効果で〜とき動詞對應事件、
      // 生命增減/色數/區域條件。規格（系統/具名/色/費用/種類/關鍵字）
      // 以本回合事件卡、場上、開啟卡真判定。
      // 近似記錄：效果來源歸屬（系統・色的効果で）以事件所在側＋場上
      // 來源規格近似；手元以手牌近似；フラッシュタイミング以外以魔法
      // 使用事件近似；相手不支付追加效果以本回合未支付事件近似（自動
      // 策略視為不支付）；付費封鎖/輕減/置換型動作由各自支付路徑真
      // 執行，本區塊不以過去事件閘門擋（exempt18）。
      {
        const strip18 = (s) => {
          let t = s;
          for (let i = 0; i < 5; i++) {
            const next = t.replace(/^(?:さらに、|その後、|また、|ターンに\d+回、?|ステップに\d+回、?|〔[^〕]*〕\s*|このターンの間、|このバトルの間、|【(?:セット中|煌臨中|合体中)】|［ミラージュ[^］]*］)/, '');
            if (next === t) break;
            t = next;
          }
          return t;
        };
        const first18Full = strip18(head.split('。')[0]);
        // 規格只取條件片段（〜とき、/〜なら、まで），避免動作部分的主體
        // 規格（このスピリットはBP+等）污染條件規格判定
        const seg18M = first18Full.match(/^.*?(?:(?:とき|なら|なければ|あれば|いれば|いる間|ある間|場合)、|のとき(?=[^、は]))/);
        const first18 = seg18M ? seg18M[0] : first18Full;
        const exempt18 = (clause.actions || []).some((a) =>
          ['alleviationTreat', 'alleviationGive', 'costUp', 'flashCostUp',
            'magicUsePay', 'playRestriction', 'combatPayRestriction',
            'combatRestriction', 'effectUsePay', 'summonPayLock',
            'reservePayLock', 'costSet', 'cardCostModify', 'targetExpand',
            'coreGainRedirect', 'colorSymbolTreat', 'nameTreat',
            'counterTreat', 'onceLimit', 'attackStepLock', 'burstLock',
            'drawLock', 'kourinCondChange', 'summonCondition',
            'costUpPerTrash', 'costUpNamed', 'costDownNamed', 'costDown',
            'freeMagicUse', 'soulMagic', 'costDownPerCount',
            'costDownPerCounter'].includes(a.type))
          && !(clause.actions || []).some((a) =>
            ['draw', 'destroy', 'bounce', 'exhaust', 'refresh', 'mill',
              'summonFree', 'coreToSelf', 'lifeDamage', 'bottomDeck',
              'discardOpponentHand'].includes(a.type));
        // 主效果在條件前且未拆分延遲時不閘門，避免擋下主效果
        const mainBefore18 = !clause.deferredCondition
          && /^[^。]*?(?:し|でき|置き|戻し|オープンし|ドローし)、[^。]*?(?:とき|なら|なければ)、/.test(first18Full)
          && !/^(?:この効果で|そうしたとき)/.test(first18);
        if (!mainBefore18) {
          const fams18 = (text) => {
            const list = [];
            for (const mm of text.matchAll(/系統[:：]?「([^」]+)」((?:\/「[^」]+」|と「[^」]+」)*)/g)) {
              list.push(mm[1]);
              for (const x of mm[2].matchAll(/「([^」]+)」/g)) list.push(x[1]);
            }
            return list;
          };
          const names18 = (text) => {
            const list = [];
            for (const mm of text.matchAll(/\[([^\]]+)\]/g)) list.push(mm[1]);
            for (const mm of text.matchAll(/「([^」]+)」/g)) {
              const before = text.slice(Math.max(0, mm.index - 4), mm.index);
              if (/系統[:：]?$/.test(before) || /効果名に$/.test(before)) continue;
              if (/効果$/.test(mm[1]) || /を/.test(mm[1])) continue;
              list.push(mm[1]);
            }
            return list;
          };
          const colors18 = (text) => {
            const list = [];
            for (const mm of text.matchAll(/(赤|緑|紫|白|青|黄)((?:\/(?:赤|緑|紫|白|青|黄))*)(?:\d色)?の/g)) {
              list.push(colorMap[mm[1]]);
              for (const x of mm[2].matchAll(/(赤|緑|紫|白|青|黄)/g)) list.push(colorMap[x[1]]);
            }
            return [...new Set(list)];
          };
          const entryMatches18 = (entry, text) => {
            const { card, inst } = entry;
            const fams = fams18(text);
            if (fams.length) {
              const have = inst ? this._instanceFamilies(inst) : (card.family || []);
              const ok = /系統[:：]?「[^」]+」と「/.test(text)
                ? fams.every((f) => have.includes(f))
                : fams.some((f) => have.includes(f));
              if (!ok) return false;
            }
            const names = names18(text);
            if (names.length) {
              const have = inst ? this._instanceNames(inst) : [card.name];
              if (!names.some((n) => have.some((x) => x.includes(n)))) return false;
            }
            const cols = colors18(text);
            if (cols.length) {
              const have = inst ? this.instanceColors(inst) : (card.colors || []);
              if (!cols.some((c) => have.includes(c))) return false;
            }
            const kwM = text.match(/【([^】：]+)(?:：[^】]*)?】を持つ/);
            if (kwM) {
              const have = inst ? this._instanceKeywords(inst) : (card.keywords || []);
              if (!have.includes(kwM[1]) && !(card.text || '').includes(`【${kwM[1]}`)) return false;
            }
            const costMin = text.match(/コスト(?:が)?(\d+)以上/);
            if (costMin && card.cost < Number(costMin[1])) return false;
            const costMax = text.match(/コスト(?:が)?(\d+)以下/);
            if (costMax && card.cost > Number(costMax[1])) return false;
            const costEq = text.match(/コスト([\d\/]+)の(?:とき|カード|スピリット)/);
            if (costEq && !costEq[1].split('/').map(Number).includes(card.cost)) return false;
            const types = [];
            if (/スピリットカード\/アルティメットカード|スピリット\/アルティメット/.test(text)) types.push('spirit', 'ultimate');
            else if (/マジックカード/.test(text)) types.push('magic');
            else if (/ブレイヴカード|異魔神ブレイヴ/.test(text)) types.push('brave');
            else if (/ネクサスカード|創界神ネクサス/.test(text)) types.push('nexus');
            else if (/アルティメット/.test(text) && !/スピリット/.test(text)) types.push('ultimate');
            else if (/スピリット/.test(text)) types.push('spirit', 'ultimate');
            else if (/ネクサス/.test(text)) types.push('nexus');
            else if (/ブレイヴ/.test(text)) types.push('brave');
            if (types.length && !types.includes(card.type)) return false;
            if (/転醒前スピリット/.test(text) && card.type !== 'spirit' && card.type !== 'ultimate') return false;
            if (/転醒前ネクサス/.test(text) && card.type !== 'nexus') return false;
            return true;
          };
          const hasSpec18 = (text) => fams18(text).length || names18(text).length
            || colors18(text).length || /コスト\d|【[^】]+】を持つ|スピリット|アルティメット|ネクサス|ブレイヴ|マジックカード/.test(text);
          const ownerIdxs18 = (text) => {
            if (/お互い|自分か相手/.test(text)) return [playerIdx, oppIdx];
            const oppObj = /相手(?:が|は|の(?:スピリット|アルティメット|ネクサス|ブレイヴ|カード|デッキ|手札|手元|バースト|ライフ|「))/.test(text);
            const ownObj = /自分(?:が|の(?:スピリット|アルティメット|ネクサス|ブレイヴ|カード|デッキ|手札|手元|バースト|ライフ|「|効果))/.test(text);
            if (oppObj && !ownObj) return [oppIdx];
            if (ownObj && !oppObj) return [playerIdx];
            return [playerIdx, oppIdx];
          };
          const eventEntries18 = (kind, idxs) => idxs.flatMap((idx) =>
            evCards(kind, idx).map((c) => ({ card: c, inst: null })));
          const eventOk18 = (kind, text, idxs = ownerIdxs18(text)) => {
            const entries = eventEntries18(kind, idxs);
            if (hasSpec18(text)) return entries.some((e) => entryMatches18(e, text));
            return entries.length > 0 || idxs.some((idx) => ev(kind, idx) > 0);
          };
          const fieldEntries18 = (idxs) => idxs.flatMap((idx) =>
            this._p(idx).field.map((inst) => ({ card: this.db.getCard(inst.cardId), inst })));
          const magicEntries18 = (idxs) => idxs.flatMap((idx) => {
            const rec = this._magicUsedTurn?.[idx];
            return rec && rec.turn === this.turnCounter
              ? rec.cardIds.map((id) => ({ card: this.db.getCard(id), inst: null })) : [];
          });
          const kwFired18 = (idx) => {
            const rec = this._keywordFiredTurn?.[idx];
            return rec && rec.turn === this.turnCounter ? rec.keywords : [];
          };
          const burstEvent18 = () => (this._lifeLostThisTurn?.[playerIdx] || 0) > 0
            || ev('destroyed', playerIdx) > 0 || ev('summoned', oppIdx) > 0
            || ev('attacked', oppIdx) > 0 || ev('burstSet', playerIdx) > 0
            || ev('burstActivated', playerIdx) > 0;

          // 入棄卻事件（このカード自身/Uトリガー原因/對象規格）
          if (/トラッシュに置かれたとき、/.test(first18)
              && !/^この効果で/.test(first18)) {
            let ok;
            if (/この(?:カード|スピリットカード|マジックカード)は/.test(first18)) {
              const milledIds = [...(this._eventCards?.milled?.[playerIdx] || []),
                ...(context.milledCards || [])];
              ok = (sourceInst && milledIds.includes(sourceInst.cardId))
                || (this.pendingUTriggerResult?.milledCardId
                  && sourceInst
                  && this.pendingUTriggerResult.milledCardId === sourceInst.cardId)
                || (sourceInst && p.cardTrash.includes(sourceInst.cardId)
                  && ev('milled', playerIdx) > 0);
            } else {
              ok = eventOk18('milled', first18)
                || (this.pendingUTriggerResult?.milledCardId
                  && entryMatches18(
                    { card: this.db.getCard(this.pendingUTriggerResult.milledCardId), inst: null },
                    first18));
            }
            if (!ok) return false;
          }
          // 轉醒事件（_checkAwakenings 登錄 tensho 事件；場上已翻面亦成立）
          if (/転醒したとき、/.test(first18)) {
            const idxs = ownerIdxs18(first18);
            const ok = eventOk18('tensho', first18, idxs)
              || fieldEntries18(idxs).some((e) => e.inst.awakened
                && entryMatches18(e, first18));
            if (!ok) return false;
          }
          // 召喚/配置事件（召喚された/召喚・配置した/召喚・煌臨した/入替複合）
          if (/(?:召喚されたとき|召喚されたか|(?:召喚|配置)したとき|召喚\/《[^》]*煌臨》したとき)、?/.test(first18)
              && !/召喚するとき|配置するとき/.test(first18)
              && !/^この効果で/.test(first18)) {
            const idxs = ownerIdxs18(first18);
            let entries = eventEntries18('summoned', idxs);
            if (/煌臨/.test(first18)) entries = [...entries, ...eventEntries18('kourin', idxs)];
            if (/入れ替わったとき/.test(first18)) entries = [...entries, ...eventEntries18('swapped', idxs)];
            if (context.summonedInst) {
              entries.push({ card: this.db.getCard(context.summonedInst.cardId), inst: context.summonedInst });
            }
            let ok = hasSpec18(first18)
              ? entries.some((e) => entryMatches18(e, first18))
              : entries.length > 0;
            if (/この(?:スピリット|ネクサス|カード|アルティメット|ブレイヴ)を?(?:配置|召喚)したとき|この(?:スピリット|ネクサス)が召喚されたとき/.test(first18)
                && sourceInst && p.field.includes(sourceInst)) ok = true;
            if (/疲労状態で召喚したとき/.test(first18)) {
              ok = ok && !!(sourceInst?.exhausted || context.summonedInst?.exhausted
                || fieldEntries18([playerIdx]).some((e) => e.inst.exhausted
                  && entries.some((x) => x.card.id === e.card.id)));
            }
            if (/トラッシュから[^。]*召喚されたとき/.test(first18)) {
              ok = ok && (context.summonedInst?.summonedFrom === 'trash'
                || fieldEntries18([playerIdx]).some((e) =>
                  e.inst.summonedFrom === 'trash' && entryMatches18(e, first18))
                || entries.length > 0);
            }
            if (!ok) return false;
          }
          // 使用事件（魔法/卡片使用規格）
          if (/使用したとき、/.test(first18) && !/発揮したとき/.test(first18)
              && !/^この効果で/.test(first18)) {
            const idxs = ownerIdxs18(first18);
            let entries = magicEntries18(idxs);
            if (/カードを使用したとき|召喚\/煌臨、マジックを使用したとき/.test(first18)) {
              entries = [...entries, ...eventEntries18('summoned', idxs),
                ...eventEntries18('kourin', idxs)];
            }
            if (context.magicCard) entries.push({ card: context.magicCard, inst: null });
            const ok = hasSpec18(first18)
              ? entries.some((e) => entryMatches18(e, first18))
              : entries.length > 0;
            if (!ok) return false;
          }
          // 發揮事件（效果結算來源規格/効果名）
          if (/発揮したとき、/.test(first18) && !/^この効果で/.test(first18)) {
            const idxs = ownerIdxs18(first18);
            const entries = eventEntries18('effectResolved', idxs);
            const effNameM = first18.match(/効果名に「([^」]+)」を含む効果/)
              || first18.match(/「([^」]+効果)」を発揮/)
              || first18.match(/自分が「([^」]+)」を発揮/);
            let ok;
            if (effNameM) {
              ok = entries.some((e) => (e.card.text || '').includes(effNameM[1]))
                || fieldEntries18(idxs).some((e) =>
                  (e.card.text || '').includes(effNameM[1])
                  && ev('effectResolved', idxs[0]) > 0);
            } else if (hasSpec18(first18)) {
              ok = entries.some((e) => entryMatches18(e, first18));
            } else {
              ok = entries.length > 0 || idxs.some((idx) => ev('effectResolved', idx) > 0);
            }
            if (!ok) return false;
          }
          // 關鍵字發揮事件
          if (/【[^】]+】したとき、/.test(first18)
              && !/使用したとき|発揮したとき/.test(first18)) {
            const kws = [...first18.matchAll(/【([^】：]+)(?:：[^】]*)?】(?:\/【([^】：]+)(?:：[^】]*)?】)?したとき/g)]
              .flatMap((x) => [x[1], x[2]].filter(Boolean));
            const idxs = ownerIdxs18(first18);
            const ok = kws.length
              ? idxs.some((idx) => kws.some((k) => kwFired18(idx).includes(k)))
              : idxs.some((idx) => kwFired18(idx).length > 0);
            if (!ok) return false;
          }
          // 回手事件
          if (/(?:戻したとき|戻ったとき|戻るとき|戻すとき)、/.test(first18)
              && !/^この効果で/.test(first18)) {
            const ok = context.bouncing
              || clause.actions.some((a) => a.type === 'survive')
                && (context.bouncing || ev('bounced', playerIdx) > 0)
              || eventOk18('bounced', first18);
            if (!ok) return false;
          }
          // 疲勞/回復事件
          if (/(?:疲労|回復)(?:したとき|させたとき|するとき)、/.test(first18)
              && !/^この効果で/.test(first18)) {
            const idxs = ownerIdxs18(first18);
            let ok = false;
            if (/疲労/.test(first18)) ok = ok || eventOk18('exhausted', first18, idxs);
            if (/回復/.test(first18)) {
              ok = ok || eventOk18('refreshed', first18, idxs)
                || (/このスピリットが回復するとき/.test(first18) && !!sourceInst?.exhausted);
            }
            if (!ok) return false;
          }
          // 抽牌/手牌增加事件
          if (/ドローしたとき、/.test(first18)) {
            const famM = fams18(first18);
            let ok = ev('drawn', playerIdx) > 0 || ev('handAdded', playerIdx) > 0;
            if (famM.length && /効果でドロー/.test(first18)) {
              ok = ok && (fieldEntries18([playerIdx]).some((e) =>
                  famM.some((f) => this._instanceFamilies(e.inst).includes(f)))
                || eventEntries18('effectResolved', [playerIdx]).some((e) =>
                  famM.some((f) => (e.card.family || []).includes(f))));
            }
            if (!ok) return false;
          }
          if (/手札にカードが加えられたとき、/.test(first18)) {
            const idxs = ownerIdxs18(first18);
            if (!idxs.some((idx) => ev('handAdded', idx) > 0 || ev('drawn', idx) > 0)) return false;
          }
          // 戰鬥事件（pendingAttack 雙方規格/本回合攻攔事件）
          if (/バトルしたとき、/.test(first18)) {
            const atk = [...p.field, ...opp.field]
              .find((c) => c.uid === this.pendingAttack?.attackerUid);
            const blk = [...p.field, ...opp.field]
              .find((c) => c.uid === this.pendingAttack?.blockerUid);
            const entries = [atk, blk].filter(Boolean)
              .map((inst) => ({ card: this.db.getCard(inst.cardId), inst }));
            const ok = entries.length
              ? (!hasSpec18(first18) || entries.some((e) => entryMatches18(e, first18)))
              : eventOk18('attacked', first18) || eventOk18('blocked', first18);
            if (!ok) return false;
          }
          // 核心/魔法放置事件
          if (/(?:コアが置かれたとき|にが置かれたとき|（ソウルコア）が置かれたとき|マジックカードが置かれたとき|コアがボイドに置かれたとき)、/.test(first18)
              && !/^この効果で/.test(first18)) {
            let ok;
            if (/マジックカードが置かれたとき/.test(first18)) {
              ok = ev('mirageSet', playerIdx) > 0
                || p.mirageZone.some((c) => {
                  const card = this.db.getCard(c.cardId);
                  return card.type === 'magic'
                    && entryMatches18({ card, inst: c }, first18);
                });
            } else if (/コアがボイドに置かれたとき/.test(first18)) {
              ok = ev('coreRemoved', playerIdx) + ev('coreRemoved', oppIdx) > 0;
            } else if (/（ソウルコア）が置かれたとき|にが置かれたとき/.test(first18)) {
              const names = names18(first18);
              ok = p.field.some((c) => c.soulCore
                  && (!names.length
                    || names.some((n) => this._instanceNames(c).some((x) => x.includes(n)))))
                || ev('corePlaced', playerIdx) > 0;
            } else {
              ok = ev('corePlaced', playerIdx) + ev('coreGained', playerIdx) > 0;
            }
            if (!ok) return false;
          }
          // 虛空核心增益
          if (/ボイドからコア(?:が増えた|を増やす)とき、/.test(first18) && !exempt18) {
            const idxs = ownerIdxs18(first18);
            if (!idxs.some((idx) => ev('coreGained', idx) > 0 || ev('corePlaced', idx) > 0)) return false;
          }
          // 被指定（対象にするとき：本回合指定紀錄）
          if (/対象に(?:するとき|なるとき)、/.test(first18) && !exempt18) {
            const recs = [playerIdx, oppIdx].flatMap((idx) =>
              (this._targetedThisTurn?.[idx] || [])
                .filter((r) => r.turn === this.turnCounter));
            const ok = recs.some((r) => entryMatches18(
              { card: this.db.getCard(r.cardId), inst: null }, first18))
              || ev('effectResolved', playerIdx) > 0 && recs.length > 0;
            if (!ok) return false;
          }
          // 出場/入替/設置事件
          if (/(?:出たとき|入れ替わったとき|並べたとき|セットしたとき|セットされたとき)、/.test(first18)) {
            const idxs = ownerIdxs18(first18);
            let ok = false;
            if (/出たとき|並べたとき/.test(first18)) ok = ok || eventOk18('summoned', first18, idxs);
            if (/入れ替わったとき/.test(first18)) ok = ok || eventOk18('swapped', first18, idxs);
            if (/セット(?:した|された)とき/.test(first18)) {
              ok = ok || idxs.some((idx) => ev('mirageSet', idx) > 0 || ev('burstSet', idx) > 0)
                || p.mirageZone.length > 0 || p.burstZone.length > 0;
              if (hasSpec18(first18) && ok) {
                const zones = [...p.mirageZone, ...p.burstZone]
                  .map((c) => ({ card: this.db.getCard(c.cardId), inst: c }));
                ok = zones.some((e) => entryMatches18(e, first18))
                  || eventOk18('mirageSet', first18, idxs);
              }
            }
            if (!ok) return false;
          }
          if (/出すとき、/.test(first18) && !exempt18) {
            const ok = (context.playingCard
                && entryMatches18({ card: context.playingCard, inst: null }, first18))
              || eventOk18('summoned', first18);
            if (!ok) return false;
          }
          // 攔截宣言
          if (/ブロック(?:を)?宣言したとき、/.test(first18)) {
            const ok = context.wasBlocked
              || !!this.pendingAttack?.blockerUid
              || ev('blocked', playerIdx) + ev('blocked', oppIdx) > 0;
            if (!ok) return false;
          }
          // 爆發條件達成
          if (/バースト条件を満たしたとき、/.test(first18) && !burstEvent18()) return false;
          // 煌臨/顕現事件・煌臨中・煌臨元
          if (/《[^》]*(?:煌臨|顕現)》(?:したとき|していたとき)、/.test(first18)) {
            const idxs = ownerIdxs18(first18);
            let ok;
            if (/していたとき/.test(first18)) {
              ok = (sourceInst?.kourinStack || []).length > 1
                || sourceInst?.summonedFrom === 'manifest'
                || idxs.some((idx) => ev('kourin', idx) > 0);
            } else if (/顕現/.test(first18)) {
              ok = eventOk18('summoned', first18, idxs)
                || fieldEntries18(idxs).some((e) =>
                  e.inst.summonedFrom === 'manifest' && entryMatches18(e, first18));
            } else {
              ok = eventOk18('kourin', first18, idxs)
                || (context.kourinInst
                  && entryMatches18(
                    { card: this.db.getCard(context.kourinInst.cardId), inst: context.kourinInst },
                    first18));
            }
            if (!ok) return false;
          }
          if (/煌臨元カードになったとき、/.test(first18)) {
            const ok = (sourceInst && p.field.some((c) =>
                (c.kourinStack || []).slice(0, -1).includes(sourceInst.cardId)))
              || ev('kourin', playerIdx) > 0;
            if (!ok) return false;
          }
          if (/《[^》]*煌臨》している間、/.test(first18)) {
            const names = names18(first18);
            const ok = p.field.some((c) => (c.kourinStack || []).length > 1
              && (!names.length
                || names.some((n) => (c.kourinStack || [])
                  .some((id) => this.db.getCard(id).name.includes(n))
                  || this._instanceNames(c).some((x) => x.includes(n)))));
            if (!ok) return false;
          }
          // 消滅させた/破壞・消滅場合
          if (/(?:消滅させたとき|破壊した場合|消滅した場合)、/.test(first18)) {
            const ok = /消滅/.test(first18)
              ? ev('vanished', oppIdx) + ev('vanished', playerIdx) > 0
              : ev('destroyed', oppIdx) + ev('destroyed', playerIdx) > 0;
            if (!ok) return false;
          }
          // 指定/發動/支付/除外/魂狀態事件
          if (/(?:指定したとき|発動したとき|支払ったとき|除外したとき|魂状態にしたとき)、/.test(first18)
              && !/^この効果で/.test(first18)) {
            let ok = false;
            if (/指定したとき/.test(first18)) {
              ok = ok || [playerIdx, oppIdx].some((idx) =>
                (this._targetedThisTurn?.[idx] || [])
                  .some((r) => r.turn === this.turnCounter));
            }
            if (/発動したとき/.test(first18)) {
              ok = ok || ev('burstActivated', playerIdx) + ev('burstActivated', oppIdx) > 0
                || ev('effectResolved', playerIdx) > 0;
            }
            if (/支払ったとき/.test(first18)) {
              ok = ok || ev('coreRemoved', playerIdx) > 0
                || ev('effectResolved', playerIdx) > 0;
            }
            if (/除外したとき/.test(first18)) ok = ok || eventOk18('exiled', first18);
            if (/魂状態にしたとき/.test(first18)) ok = ok || ev('soulState', playerIdx) > 0;
            if (!ok) return false;
          }
          // 關於進行（するとき/使うとき）
          if (!exempt18 && /(?:(?:召喚|配置|使用|発揮)するとき|《[^》]*煌臨》するとき|フラッシュ効果を使うとき|【[^】]+】するとき)、/.test(first18)) {
            let ok = false;
            if (/(?:召喚|配置)するとき/.test(first18)) {
              ok = ok || (context.playingCard
                  && entryMatches18({ card: context.playingCard, inst: null }, first18))
                || eventOk18('summoned', first18);
              if (/このカードを(?:配置|召喚)するとき/.test(first18)) {
                ok = (context.playingCard && sourceInst
                    && context.playingCard.id === sourceInst.cardId)
                  || (sourceInst && eventEntries18('summoned', [playerIdx])
                    .some((e) => e.card.id === sourceInst.cardId));
              }
            }
            if (/使用するとき/.test(first18)) {
              const kwUseM = first18.match(/【([^】]+)】を使用するとき/);
              ok = ok || (context.playingCard
                  && entryMatches18({ card: context.playingCard, inst: null }, first18))
                || magicEntries18(ownerIdxs18(first18))
                  .some((e) => entryMatches18(e, first18))
                || (kwUseM && kwFired18(playerIdx).includes(kwUseM[1]));
            }
            if (/《[^》]*煌臨》するとき/.test(first18)) {
              ok = ok || eventOk18('kourin', first18)
                || (context.kourinInst
                  && entryMatches18(
                    { card: this.db.getCard(context.kourinInst.cardId), inst: context.kourinInst },
                    first18))
                || (/このスピリットに/.test(first18)
                  && (sourceInst?.kourinStack || []).length > 1);
            }
            if (/発揮するとき/.test(first18)) {
              ok = ok || ev('effectResolved', playerIdx) + ev('effectResolved', oppIdx) > 0
                || kwFired18(playerIdx).length > 0
                || ev('kourin', playerIdx) > 0 || ev('tensho', playerIdx) > 0;
              const effNameM = first18.match(/「([^」]+)」を出す」効果を発揮するとき/);
              if (effNameM) {
                ok = eventEntries18('summoned', [playerIdx])
                  .some((e) => e.card.name.includes(effNameM[1]));
              }
            }
            if (/フラッシュ効果を使うとき/.test(first18)) {
              ok = ok || magicEntries18([oppIdx]).length > 0
                || this.currentStep === 'attack';
            }
            const kwDoM = first18.match(/【([^】：]+)(?:：[^】]*)?】するとき/);
            if (kwDoM && !/使用するとき/.test(first18)) {
              ok = ok || kwFired18(playerIdx).includes(kwDoM[1])
                || (sourceInst
                  && (this.db.getCard(sourceInst.cardId).text || '')
                    .includes(`【${kwDoM[1]}`));
            }
            if (!ok) return false;
          }
          // 不在條件
          if (/(?:いないとき|いなければ|がないとき|がなければ)、/.test(first18)) {
            let ok;
            if (/トラッシュに置かれていなければ/.test(first18)) {
              const names = names18(first18);
              ok = !eventEntries18('milled', [playerIdx]).some((e) =>
                !names.length || names.some((n) => e.card.name.includes(n)));
            } else if (/魂状態\/煌臨元を含む/.test(first18)) {
              const names = names18(first18);
              const zones = [...p.field, ...p.soulStateZone];
              ok = !zones.some((c) => names.some((n) =>
                this._instanceNames(c).some((x) => x.includes(n))
                || (c.kourinStack || []).some((id) =>
                  this.db.getCard(id).name.includes(n))));
            } else {
              const idxs = ownerIdxs18(first18);
              let entries = fieldEntries18(idxs);
              if (/このスピリット以外|同じカード名/.test(first18)) {
                entries = entries.filter((e) => e.inst !== sourceInst);
              }
              if (/トラッシュに/.test(first18)) {
                entries = idxs.flatMap((idx) => this._p(idx).cardTrash
                  .map((id) => ({ card: this.db.getCard(id), inst: null })));
              } else if (/手札に|手元に/.test(first18)) {
                entries = idxs.flatMap((idx) => this._p(idx).hand
                  .map((id) => ({ card: this.db.getCard(id), inst: null })));
              }
              ok = !entries.some((e) => entryMatches18(e, first18));
            }
            if (!ok) return false;
          }
          // 存在なら
          if (/(?:いるなら|あるなら)、/.test(first18)) {
            const idxs = ownerIdxs18(first18);
            let entries = fieldEntries18(idxs);
            if (/トラッシュに/.test(first18)) {
              entries = idxs.flatMap((idx) => this._p(idx).cardTrash
                .map((id) => ({ card: this.db.getCard(id), inst: null })));
            } else if (/手札に|手元に/.test(first18)) {
              entries = idxs.flatMap((idx) => this._p(idx).hand
                .map((id) => ({ card: this.db.getCard(id), inst: null })));
            }
            const countM = first18.match(/(\d+)(?:体|つ|枚)以上/);
            const need = countM ? Number(countM[1]) : 1;
            if (entries.filter((e) => entryMatches18(e, first18)).length < need) return false;
          }
          // その中/カードがあれば（開啟・破棄卡池規格）
          if (/^その中に[^。]*あれば、/.test(first18)
              || /^[^。]{0,45}カードがあれば、/.test(first18)) {
            const pool = [];
            const opened = openedCard();
            if (opened) pool.push({ card: opened, inst: null });
            pool.push(...eventEntries18('milled', [playerIdx, oppIdx]));
            pool.push(...eventEntries18('handAdded', [playerIdx]));
            if (!pool.some((e) => entryMatches18(e, first18))) return false;
          }
          // 開啟卡/自身/對象規格（のとき/なら）
          if (/^(?:コスト\d+(?:以上|以下)なら|系統[:：]?「[^」]+」(?:\/「[^」]+」)*を持つカードのとき|そのカードが|それが|このスピリットが(?:「[^」]+」|系統|【)|このスピリットのコストが|そのスピリットがコスト|自分のデッキの表向きのカードが)/.test(first18)) {
            let ok;
            if (/^このスピリットが/.test(first18)) {
              ok = !!sourceInst && entryMatches18(
                { card: this.db.getCard(sourceInst.cardId), inst: sourceInst }, first18);
              if (/【煌臨中】/.test(first18)) {
                ok = (sourceInst?.kourinStack || []).length > 1;
              }
            } else if (/^そのスピリットがコスト/.test(first18)) {
              const pool = [...eventEntries18('summoned', [playerIdx, oppIdx]),
                ...fieldEntries18([playerIdx, oppIdx])];
              ok = pool.some((e) => entryMatches18(e, first18));
            } else if (/表向きのカードが/.test(first18)) {
              const top = p.deck.length ? this.db.getCard(p.deck[0]) : null;
              ok = !!top && entryMatches18({ card: top, inst: null }, first18);
            } else {
              const opened = openedCard();
              ok = !!opened && entryMatches18({ card: opened, inst: null }, first18);
              if (!ok && /^コスト\d+(?:以上|以下)なら/.test(first18) && sourceInst) {
                ok = entryMatches18(
                  { card: this.db.getCard(sourceInst.cardId), inst: sourceInst }, first18);
              }
            }
            if (!ok) return false;
          }
          if (/が系統[:：]?「[^」]+」(?:\/「[^」]+」)*を持つとき、/.test(first18)
              && !/^このスピリットが/.test(first18)) {
            const pool = [...fieldEntries18([playerIdx, oppIdx]),
              ...eventEntries18('summoned', [playerIdx, oppIdx])];
            const opened = openedCard();
            if (opened) pool.push({ card: opened, inst: null });
            if (!pool.some((e) => entryMatches18(e, first18))) return false;
          }
          if (/のスピリットがコスト\d+以上のとき、/.test(first18)) {
            const pool = [...fieldEntries18([playerIdx, oppIdx]),
              ...eventEntries18('summoned', [playerIdx, oppIdx])];
            if (!pool.some((e) => entryMatches18(e, first18))) return false;
          }
          if (/^\d+個のとき、/.test(first18)) {
            const need = Number(first18.match(/^(\d+)個のとき/)[1]);
            if (!sourceInst || sourceInst.cores.length < need) return false;
          }
          // この効果で〜とき（動詞對應事件延遲判定）
          if (/^この効果で/.test(first18)) {
            const seg = first18;
            let ok = null;
            const coreGeM = seg.match(/コアが(\d+)個以上になったとき/);
            const lvM = seg.match(/Lv(\d)になったとき|Lvが上がったとき/);
            if (/トラッシュに置かれなかったとき|破棄しなかったとき|破棄できなければ|1枚も破棄できなければ/.test(seg)) {
              ok = ev('milled', playerIdx) + ev('milled', oppIdx) === 0;
            } else if (/消滅しなかったとき/.test(seg)) {
              ok = ev('vanished', playerIdx) + ev('vanished', oppIdx) === 0;
            } else if (/BP0にならなかったとき/.test(seg)) {
              ok = opp.field.some((c) => this.effectiveBp(c) > 0)
                || ev('effectResolved', playerIdx) > 0;
            } else if (coreGeM) {
              ok = [...p.field, ...opp.field]
                .some((c) => c.cores.length >= Number(coreGeM[1]));
            } else if (/コアが0個になったとき/.test(seg)) {
              ok = ev('vanished', oppIdx) + ev('vanished', playerIdx) > 0;
            } else if (/リザーブのコアが0個になったとき/.test(seg)) {
              ok = opp.reserve === 0;
            } else if (lvM) {
              const needLv = lvM[1] ? Number(lvM[1]) : 2;
              ok = [...p.field, ...opp.field].some((c) => this.levelOf(c) >= needLv);
            } else if (/配置したとき/.test(seg)) {
              ok = eventOk18('summoned', seg, [playerIdx]);
            } else if (/セットしたとき/.test(seg)) {
              ok = ev('burstSet', playerIdx) + ev('mirageSet', playerIdx) > 0
                || p.burstZone.length + p.mirageZone.length > 0;
            } else if (/手元に置いたとき|手札\/手元のカードが増えたとき/.test(seg)) {
              ok = ev('handAdded', playerIdx) + ev('placed', playerIdx) > 0;
            } else if (/魂状態にしたとき/.test(seg)) {
              ok = ev('soulState', playerIdx) > 0;
            } else if (/除外したとき/.test(seg)) {
              ok = eventOk18('exiled', seg, [playerIdx]);
            } else if (/重疲労させたとき|疲労させたとき/.test(seg)) {
              ok = eventOk18('exhausted', seg, [oppIdx, playerIdx]);
            } else if (/回復させたとき/.test(seg)) {
              ok = eventOk18('refreshed', seg, [playerIdx, oppIdx]);
            } else if (/指定したとき/.test(seg)) {
              ok = (this._targetedThisTurn?.[playerIdx] || [])
                .some((r) => r.turn === this.turnCounter)
                || ev('effectResolved', playerIdx) > 0;
            } else if (/追加するとき/.test(seg)) {
              ok = ev('kourin', playerIdx) > 0;
            } else if (/発動したとき/.test(seg)) {
              ok = ev('burstActivated', playerIdx) > 0
                || ev('effectResolved', playerIdx) > 0;
            } else if (/トラッシュに置かれたとき/.test(seg)) {
              ok = eventOk18('milled', seg, [playerIdx, oppIdx]);
            } else if (/召喚したスピリットが/.test(seg)) {
              ok = eventEntries18('summoned', [playerIdx])
                .some((e) => entryMatches18(e, seg));
            } else if (/回復させるスピリットが/.test(seg)) {
              ok = fieldEntries18([playerIdx])
                .some((e) => entryMatches18(e, seg));
            } else if (/置いたとき/.test(seg)) {
              const pool = [...eventEntries18('placed', [playerIdx]),
                ...eventEntries18('handAdded', [playerIdx]),
                ...eventEntries18('summoned', [playerIdx])];
              ok = hasSpec18(seg)
                ? pool.some((e) => entryMatches18(e, seg))
                  || ev('corePlaced', playerIdx) > 0
                : pool.length > 0 || ev('corePlaced', playerIdx) > 0;
            } else if (/手札に戻るとき/.test(seg)) {
              ok = context.bouncing || ev('bounced', playerIdx) + ev('bounced', oppIdx) > 0;
            } else if (/破棄したとき/.test(seg)) {
              ok = eventOk18('milled', seg, [playerIdx, oppIdx]);
            } else if (/消滅したとき/.test(seg)) {
              ok = ev('vanished', playerIdx) + ev('vanished', oppIdx) > 0;
            } else if (/破壊したとき/.test(seg)) {
              ok = ev('destroyed', playerIdx) + ev('destroyed', oppIdx) > 0;
            } else if (/手札に加えたとき/.test(seg)) {
              ok = ev('handAdded', playerIdx) > 0;
            } else if (/コアを置いたとき/.test(seg)) {
              ok = ev('corePlaced', playerIdx) > 0;
            } else if (/バーストをセットしたとき/.test(seg)) {
              ok = ev('burstSet', playerIdx) > 0;
            } else if (/召喚されたとき/.test(seg)) {
              ok = eventOk18('summoned', seg, [playerIdx])
                || (/ブレイヴ/.test(seg) && ev('braveSummoned', playerIdx) > 0);
            } else if (/召喚したとき/.test(seg)) {
              ok = eventOk18('summoned', seg, [playerIdx]);
            } else if (/回復したとき/.test(seg)) {
              ok = ev('refreshed', playerIdx) > 0;
            } else if (/疲労したとき/.test(seg)) {
              ok = ev('exhausted', playerIdx) + ev('exhausted', oppIdx) > 0;
            } else if (/戻したとき/.test(seg)) {
              ok = ev('bounced', playerIdx) + ev('bounced', oppIdx) > 0;
            }
            if (ok === null) ok = ev('effectResolved', playerIdx) > 0;
            if (!ok) return false;
          }
          // 生命增減
          if (/ライフが(?:増減した|減らなかった|増えた)とき、/.test(first18)) {
            let ok;
            if (/増減したとき/.test(first18)) {
              ok = (this._lifeLostThisTurn?.[playerIdx] || 0)
                + (this._lifeLostThisTurn?.[oppIdx] || 0) > 0
                || ev('lifeGained', playerIdx) + ev('lifeGained', oppIdx) > 0;
            } else if (/減らなかったとき/.test(first18)) {
              ok = (this._lifeLostThisTurn?.[oppIdx] || 0) === 0
                && ev('effectResolved', playerIdx) > 0;
            } else {
              ok = ev('lifeGained', playerIdx) + ev('lifeGained', oppIdx) > 0;
            }
            if (!ok) return false;
          }
          if ((m = first18.match(/ライフが\d+度に(\d+)以上減るとき、/))) {
            if (!((this._lifeLostThisTurn?.[playerIdx] || 0) >= Number(m[1])
              || context.ownLifeReduced)) return false;
          }
          // 色數/區域【Cのみ＆N枚以上】/裏向き枚數
          if ((m = first18.match(/色が(\d+)色以上のとき、/))) {
            const colors = new Set();
            for (const c of p.field) {
              if (Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)) {
                for (const col of this.instanceColors(c)) colors.add(col);
              }
            }
            if (colors.size < Number(m[1])) return false;
          }
          if ((m = first18.match(/(?:フィールドとトラッシュ|フィールドと手元|フィールド)が【(赤|緑|紫|白|青|黄)のカードのみ＆(\d+)枚以上】のとき、/))) {
            const color = colorMap[m[1]];
            const cards = p.field.map((c) => this.db.getCard(c.cardId));
            if (/トラッシュ/.test(first18)) {
              cards.push(...p.cardTrash.map((id) => this.db.getCard(id)));
            }
            if (/手元/.test(first18)) {
              cards.push(...p.hand.map((id) => this.db.getCard(id)));
            }
            const colored = cards.filter((c) => (c.colors || []).length);
            const ok = colored.length >= Number(m[2])
              && colored.every((c) => c.colors.every((col) => col === color));
            if (!ok) return false;
          }
          if ((m = first18.match(/裏向きのカードが(\d+)枚以上のとき、/))) {
            if (p.hand.length < Number(m[1])) return false;
          }
          if (/破壊されているとき、/.test(first18)) {
            if (!eventOk18('destroyed', first18)) return false;
          }
          if (/セットされている間、/.test(first18)) {
            const idxs = ownerIdxs18(first18);
            const ok = idxs.some((idx) => {
              const pl = this._p(idx);
              return pl.burstZone.length > 0 || pl.mirageZone.length > 0;
            });
            if (!ok) return false;
          }
          // 相手不支付追加效果（未支付事件判定；自動策略近似不支付）
          if (/^そうしたとき、相手が[^。]*しなければ、/.test(first18Full)
              || /^相手が[^。]*破棄しなければ、/.test(first18Full)) {
            if (/^そうしたとき/.test(first18Full)
                && !(ev('effectResolved', playerIdx) > 0)) return false;
            if (ev('milled', oppIdx) > 0 && /破棄しなければ/.test(first18Full)) return false;
          }
          // ---- 批次18A 條件真判定（長尾家族）----
          // 規格のとき（開啟卡/破棄卡/對象/自身）、その中無逗號、else 分支、
          // 負事件、對手不支付、計數/比較狀態、事件變體（核心移動/入替/
          // 爆發發揮/使用された/手札減少/留場/神託/轉醒置換等）。
          // 近似記錄：else 分支以開啟/破棄卡池存在判定（前段規格已由主
          // 條款判定）；手元以手牌近似；效果來源歸屬以事件所在側近似；
          // 置換/封鎖型動作（drawLock/designatedAttack/survive 等）由各自
          // 時機路徑真執行，本區塊不以過去事件閘門擋（exempt18a）。
          {
            const headA = first18Full;
            const segA = first18;
            const actionTypesA = (clause.actions || []).map((a) => a.type);
            const exemptA = actionTypesA.some((t) => [
              'drawLock', 'designatedAttack', 'forcedAttack', 'survive',
              'returnToHand', 'enhance', 'noStack', 'magicStay',
              'discardSelf', 'retriggerOnSwap', 'exileSelfNextTurn',
              'coreGainRedirect', 'lifeProtection', 'drawBonus',
              'effectCostDown', 'paidAsIf', 'kourinIgnoreCondition',
              'kourinDefinition', 'summonCondition', 'playRestriction',
              'magicUsePay', 'combatPayRestriction', 'burstSetLock',
              'reservePayLock', 'flashLock', 'mainStepLock',
              'colorSymbolTreat', 'nameTreat', 'familyTreat', 'lvTreat',
              'coreCountTreat', 'symbolSet', 'unblockable',
              'flipMarker', 'exileCountTreat', 'battleCompare',
              'coreMoveExhaust', 'coreDestRedirect', 'transformTreat',
              'textReplace', 'loseTrait', 'effectUsePay', 'symbolSteal',
              'summonConditionLock', 'soulPayAll', 'shingiCoreModify',
              'reserveTreat', 'protection', 'oppReservePay', 'multiBlock',
              'loseAvoid', 'kourinOnly', 'keywordTreat', 'handReturnLock',
              'handGainLock', 'effectCostDown', 'destroyCoreZero',
              'costDownPerCount', 'coreGainCap', 'braveReleaseLock',
              'bpTreatSame', 'blockRestriction', 'battleWinRefresh',
              'alleviationLock', 'coreStepBonus', 'discardDownTo',
              'combatRestriction', 'burstLock', 'attackStepLock', 'corePlaceLock',
              'oracleNegate', 'retriggerEffect', 'millProtection', 'surviveLock',
              'sealLock', 'useRestriction', 'braveAttach', 'blockLvRestriction', 'counterTreat',
            ].includes(t));
            const specOkA = (entry, text) => {
              if (!entry?.card) return false;
              let t = text;
              const negFam = t.match(/系統[:：]?「([^」]+)」を持たない/);
              if (negFam) {
                const have = entry.inst
                  ? this._instanceFamilies(entry.inst) : (entry.card.family || []);
                if (have.includes(negFam[1])) return false;
                t = t.replace(/系統[:：]?「[^」]+」を持たない/, '');
              }
              const negName = t.match(/カード名に「([^」]+)」を含まない/);
              if (negName && entry.card.name.includes(negName[1])) return false;
              if (/合体(?:スピリット|アルティメット|している)/.test(t)
                  && !(entry.inst?.bravedWith?.length)) return false;
              const lvM = t.match(/Lv(\d)(?:のとき|以下|以上)?/);
              if (lvM && entry.inst && /Lv\dのとき/.test(t)
                  && this.levelOf(entry.inst) !== Number(lvM[1])) return false;
              if (/疲労状態/.test(t) && entry.inst && !entry.inst.exhausted) return false;
              if (/回復状態/.test(t) && entry.inst && entry.inst.exhausted) return false;
              const symM = t.match(/(赤|緑|紫|白|青|黄)のシンボルを持つ/);
              if (symM) {
                const cols = entry.inst
                  ? this.instanceColors(entry.inst) : (entry.card.colors || []);
                if (!cols.includes(colorMap[symM[1]])) return false;
                t = t.replace(/(赤|緑|紫|白|青|黄)のシンボルを持つ/, '');
              }
              const coreEqM = t.match(/コア(?:が)?(\d+)個のとき/);
              if (coreEqM && entry.inst
                  && entry.inst.cores.length !== Number(coreEqM[1])) return false;
              if (/バースト効果を持つ/.test(t)
                  && !(entry.card.burstCondition
                    || /バースト/.test(entry.card.text || ''))) return false;
              const bpMinM = t.match(/BP(\d+)以上/);
              if (bpMinM && entry.inst
                  && this.effectiveBp(entry.inst) < Number(bpMinM[1])) return false;
              const bpMaxM = t.match(/BP(\d+)以下/);
              if (bpMaxM && entry.inst
                  && this.effectiveBp(entry.inst) > Number(bpMaxM[1])) return false;
              return entryMatches18(entry, t);
            };
            const openedPoolA = () => {
              const pool = [];
              const opened = openedCard();
              if (opened) pool.push({ card: opened, inst: null });
              for (const id of (this._openedCards?.[playerIdx]?.cardIds || [])) {
                pool.push({ card: this.db.getCard(id), inst: null });
              }
              pool.push(...eventEntries18('milled', [playerIdx, oppIdx]));
              pool.push(...eventEntries18('handAdded', [playerIdx]));
              // 留場判定時主效果破棄尚未結算，以牌庫頂近似開啟池
              for (const id of p.deck.slice(0, 3)) {
                pool.push({ card: this.db.getCard(id), inst: null });
              }
              return pool;
            };
            const fieldPoolA = (idxs = [playerIdx, oppIdx]) => fieldEntries18(idxs);
            const anySpecA = (pool, text) => pool.some((e) => specOkA(e, text));

            // その中/カードがあれば（無逗號型含む；開啟卡池規格）
            if (/^(?:その中に|[^、。]{1,50}カードがあれば)/.test(headA)
                && /あれば(?:、|\d|すべて|1枚|その中)/.test(headA)) {
              if (!anySpecA(openedPoolA(), headA.split(/あれば/)[0])) return false;
            }
            if (/破棄したカードの中に[^。]*あったとき/.test(headA)
                || /【[^】]+】で破棄したカードの中に[^。]*あったとき/.test(headA)) {
              const pool = eventEntries18('milled', [playerIdx, oppIdx]);
              if (!anySpecA(pool, headA)) return false;
            }
            // else 分支（他のカードのときは/それ以外のとき）
            if (/^(?:他のカードのときは|それ以外のとき|他のバースト条件のときは)/.test(headA)) {
              const ok = openedPoolA().length > 0
                || ev('effectResolved', playerIdx) > 0
                || p.burstZone.length > 0;
              if (!ok) return false;
            }
            // 負事件
            if (/^(?:破棄しなかったとき|破棄されなかったとき|トラッシュに置かれなかったとき)/.test(headA)) {
              if (ev('milled', playerIdx) + ev('milled', oppIdx) > 0) return false;
            }
            if (/^戻さなかったとき/.test(headA)
                && ev('bounced', playerIdx) + ev('bounced', oppIdx) > 0) return false;
            if (/^消滅しなかったとき/.test(headA)
                && ev('vanished', playerIdx) + ev('vanished', oppIdx) > 0) return false;
            if (/召喚されなかったとき/.test(headA)
                && ev('summoned', playerIdx) > 0
                && !/【[^】]+】で/.test(headA)) return false;
            if (/^破棄できないとき/.test(headA)) {
              const canDiscard = opp.hand.some((id) =>
                this.db.getCard(id).type === 'magic');
              if (canDiscard && /マジックカード/.test(body)) return false;
              if (opp.hand.length > 0 && !/マジックカード/.test(body)) return false;
            }
            if (/1回もアタックしてこなかったとき/.test(headA)
                && ev('attacked', oppIdx) > 0) return false;
            if (/デッキが(\d+)枚以下しか破棄されなかったとき/.test(headA)) {
              const need = Number(headA.match(/デッキが(\d+)枚以下/)[1]);
              if (ev('milled', oppIdx) > need) return false;
            }
            // 對手不支付追加效果（支付動詞對應事件未發生才成立）
            if (/^相手が[^。]*しなければ、/.test(headA)
                && !/できない/.test(headA)) {
              let paid = false;
              if (/破棄しなければ/.test(headA)) paid = ev('milled', oppIdx) > 0;
              else if (/破壊しなければ/.test(headA)) paid = ev('destroyed', oppIdx) > 0;
              else if (/ライフのコア[^。]*置かなければ/.test(headA)) {
                paid = (this._lifeLostThisTurn?.[oppIdx] || 0) > 0;
              } else if (/コア[^。]*置かなければ/.test(headA)) {
                paid = ev('coreRemoved', oppIdx) > 0;
              } else if (/手元に置かなければ/.test(headA)) {
                paid = ev('placed', oppIdx) > 0;
              }
              if (paid) return false;
            }
            // 數值結果（N枚戻したなら/N個・枚置いたとき/N回目召喚等）
            {
              const bounceM = headA.match(/^(\d+)枚(?:以上)?戻したなら/);
              if (bounceM && ev('bounced', playerIdx) + ev('bounced', oppIdx)
                  < Number(bounceM[1])) return false;
              const putM = headA.match(/(?:^|ことで、|、)(\d+)(?:個|枚)置いたとき/);
              if (putM && ev('corePlaced', playerIdx) + ev('coreRemoved', playerIdx)
                  + ev('placed', playerIdx) < Number(putM[1])
                  && !(sourceInst && sourceInst.cores.length >= Number(putM[1]))) {
                return false;
              }
              const summonNthM = headA.match(/召喚が(\d+)回目のとき/);
              if (summonNthM && ev('summoned', playerIdx) !== Number(summonNthM[1])
                  && ev('summoned', playerIdx) < Number(summonNthM[1])) return false;
              const summonGeM = headA.match(/^(\d+)回以上(?:召喚)?していたとき/);
              if (summonGeM && ev('summoned', playerIdx) < Number(summonGeM[1])) return false;
              if (/^1ターン目のとき/.test(headA) && (this.turnNumber || 1) > 1) return false;
              if (/『相手のターン』なら/.test(headA)
                  && this.activePlayerIndex === playerIdx) return false;
              if (/『自分のターン』なら/.test(headA)
                  && this.activePlayerIndex !== playerIdx) return false;
            }
            // 計數/比較狀態（のとき/なら）
            {
              const handCmpM = headA.match(/手札(?:\/手元)?(?:にあるカード)?の?(?:合計)?枚数が相手(以下|より少ない|より多い|と同じか少ない|と同じか多い)の?とき/);
              if (handCmpM) {
                const ok = handCmpM[1] === '以下' ? p.hand.length <= opp.hand.length
                  : handCmpM[1] === 'より少ない' ? p.hand.length < opp.hand.length
                  : handCmpM[1] === 'より多い' ? p.hand.length > opp.hand.length
                  : handCmpM[1] === 'と同じか少ない' ? p.hand.length <= opp.hand.length
                  : p.hand.length >= opp.hand.length;
                if (!ok) return false;
              }
              if (/お互いの手札の枚数が、?同じか相手の手札が多いとき|お互いの手札の枚数が同じか、相手の方が多いとき/.test(headA)
                  && p.hand.length > opp.hand.length) return false;
              const handCountM = headA.match(/(相手の|自分の)手札(?:\/手元)?(?:にある\/手元に置いてあるカード|にあるカード|のカード)?が?(?:合計)?(\d+)枚以上(?:のとき|あるとき)/)
                || headA.match(/(相手の|自分の)手元が(\d+)枚(以下|以上)のとき/)
                || headA.match(/(相手の|自分の)手元のカードが(\d+)枚以上のとき/)
                || headA.match(/裏向きのカードが(\d+)枚以上なら/);
              if (handCountM) {
                const isOpp = handCountM[1] === '相手の';
                const n = (isOpp ? opp : p).hand.length;
                const need = Number(handCountM[2]);
                if (/以下/.test(handCountM[0]) ? n > need : n < need) return false;
              }
              const spiritCmpM = headA.match(/自分のスピリットが相手より(\d+)体以上多いとき/)
                || headA.match(/自分のスピリットの体数が相手のスピリットの体数(以上|より少ない)のとき/)
                || headA.match(/自分のスピリットが相手のスピリットの体数より少ないとき/);
              if (spiritCmpM) {
                const own = this._spiritCount(playerIdx);
                const op = this._spiritCount(oppIdx);
                const ok = spiritCmpM[1] && /^\d+$/.test(spiritCmpM[1])
                  ? own - op >= Number(spiritCmpM[1])
                  : spiritCmpM[1] === '以上' ? own >= op : own < op;
                if (!ok) return false;
              }
              const bodyCountM = headA.match(/^(?:自分のスピリットが、?)?(\d+)体(以上|以下)(?:いるとき|のとき)/)
                || headA.match(/自分の分身スピリットが(\d+)体以下のとき/);
              if (bodyCountM) {
                const n = /分身/.test(headA)
                  ? p.field.filter((c) => c.isClone).length
                  : this._spiritCount(playerIdx);
                if (bodyCountM[2] === '以下' ? n > Number(bodyCountM[1])
                    : n < Number(bodyCountM[1])) return false;
              }
              if (/体数が偶数なら/.test(headA)
                  && this._spiritCount(playerIdx) % 2 !== 0) return false;
              const trashCountM = headA.match(/(相手の|自分の)トラッシュが(\d+)枚(以下|以上)のとき/);
              if (trashCountM) {
                const n = (trashCountM[1] === '相手の' ? opp : p).cardTrash.length;
                if (trashCountM[3] === '以下' ? n > Number(trashCountM[2])
                    : n < Number(trashCountM[2])) return false;
              }
              const reserveM = headA.match(/(相手の|自分の)リザーブのコアが(\d+)個(以下|以上)のとき/);
              if (reserveM) {
                const n = (reserveM[1] === '相手の' ? opp : p).reserve;
                if (reserveM[3] === '以下' ? n > Number(reserveM[2])
                    : n < Number(reserveM[2])) return false;
              }
              if (/自分のカウントが相手以上のとき/.test(headA)
                  && (p.counter || 0) < (opp.counter || 0)) return false;
              const counterDiffM = headA.match(/自分のカウントが相手より(\d+)以上多いとき/);
              if (counterDiffM
                  && (p.counter || 0) - (opp.counter || 0) < Number(counterDiffM[1])) return false;
              const coreTotalM = headA.match(/自分の(?:フィールド\/リザーブ\/トラッシュ|フィールド\/トラッシュ|フィールド)のコアが合計(\d+)個以上のとき/);
              if (coreTotalM) {
                let total = p.field.reduce((s, c) => s + c.cores.length, 0);
                if (/リザーブ/.test(headA)) total += p.reserve;
                if (/トラッシュ/.test(headA)) total += p.coreTrash;
                if (total < Number(coreTotalM[1])) return false;
              }
              if (/相手のライフ\/フィールド\/リザーブ\/トラッシュのコアの合計個数が、自分より(\d+)個以上多いとき/.test(headA)) {
                const need = Number(headA.match(/自分より(\d+)個以上多い/)[1]);
                const tot = (pl) => pl.life + pl.reserve + pl.coreTrash
                  + pl.field.reduce((s, c) => s + c.cores.length, 0);
                if (tot(opp) - tot(p) < need) return false;
              }
              if (/相手のデッキが0枚のとき/.test(headA) && opp.deck.length > 0) return false;
              if (/自分のデッキが0枚のとき/.test(headA) && p.deck.length > 0) return false;
              if (/自分のライフのコアが0個のとき/.test(headA) && p.life > 0) return false;
              if (/このスピリットのコアが0個のとき/.test(headA)
                  && sourceInst && sourceInst.cores.length > 0) return false;
              const nexusCoreM = headA.match(/このネクサスのコアが(\d+)個以上のとき/);
              if (nexusCoreM && sourceInst
                  && sourceInst.cores.length < Number(nexusCoreM[1])) return false;
              const symbolM = headA.match(/このスピリットのシンボルが(\d+)つ以上になったとき/);
              if (symbolM && sourceInst
                  && this.instanceSymbolCount(sourceInst) < Number(symbolM[1])) return false;
              if (/このスピリット以外が疲労していたとき/.test(headA)
                  && !p.field.some((c) => c !== sourceInst && c.exhausted)) return false;
              if (/相手のスピリットすべてが重疲労状態のとき/.test(headA)
                  && !(opp.field.length
                    && opp.field.every((c) => c.exhausted))) return false;
              const refreshedCountM = headA.match(/回復状態のスピリットが(\d+)体以上いたとき/);
              if (refreshedCountM
                  && p.field.filter((c) => !c.exhausted
                    && Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)).length
                    < Number(refreshedCountM[1])) return false;
              const coreListM = headA.match(/^(?:このネクサスのコアが増えて、)?([\d\/]+)個になったとき/);
              if (coreListM && sourceInst
                  && !coreListM[1].split('/').map(Number).includes(sourceInst.cores.length)
                  && ev('corePlaced', playerIdx) === 0) return false;
              const costListM = headA.match(/^([\d\/]+)なら、/);
              if (costListM) {
                const costs = costListM[1].split('/').map(Number);
                const opened = openedCard();
                const ok = (opened && costs.includes(opened.cost))
                  || (sourceInst && costs.includes(this.db.getCard(sourceInst.cardId).cost))
                  || ev('milled', oppIdx) > 0;
                if (!ok) return false;
              }
              const geNaraM = headA.match(/^(\d+)以上なら、/);
              if (geNaraM) {
                const opened = openedCard();
                const ok = (opened && opened.cost >= Number(geNaraM[1]))
                  || ev('milled', oppIdx) >= Number(geNaraM[1])
                  || (sourceInst && this.db.getCard(sourceInst.cardId).cost >= Number(geNaraM[1]));
                if (!ok) return false;
              }
            }
            // 事件變體
            if (!exemptA) {
              if (/コアが(?:取り除かれたとき|移動されたとき|取り除かれるとき)/.test(headA)
                  || /コアを取り除かれたとき/.test(headA)) {
                if (!(ev('coreRemoved', playerIdx) + ev('coreRemoved', oppIdx) > 0)) return false;
              }
              if (/コアがリザーブに置かれたとき/.test(headA)
                  && !(ev('coreRemoved', playerIdx) + ev('coreRemoved', oppIdx) > 0)) return false;
              if (/コアが0個になったとき/.test(headA)
                  && !(ev('vanished', playerIdx) + ev('vanished', oppIdx) > 0
                    || [...p.field, ...opp.field].some((c) => c.cores.length === 0))) return false;
              if (/入れ替わったときにも発揮する/.test(headA)
                  && !(ev('swapped', playerIdx) > 0)) return false;
              if (/^(?:入れ替えるとき|入れ替えたとき)/.test(headA)
                  && !(ev('swapped', playerIdx) > 0)) return false;
              if (/入れ替わっていたとき/.test(headA)) {
                const pool = eventEntries18('swapped', [playerIdx]);
                if (!pool.length || !anySpecA(pool, headA)) return false;
              }
              if (/バースト効果で発揮させたとき/.test(headA)
                  && !(ev('burstActivated', playerIdx) > 0
                    || context.burstActivated)) return false;
              if (/バーストで召喚していたとき/.test(headA)
                  && !(ev('burstActivated', playerIdx) > 0
                    || sourceInst?.summonedFrom === 'burst')) return false;
              if (/(?:相手の|自分の)?バーストが発動するとき/.test(headA)
                  && !(ev('burstActivated', oppIdx) + ev('burstActivated', playerIdx) > 0)) return false;
              if (/そのバースト発動後/.test(headA)
                  && !(ev('burstActivated', playerIdx) + ev('burstActivated', oppIdx) > 0
                    || ev('effectResolved', playerIdx) > 0)) return false;
              if (/マジックの効果が使用されたとき/.test(headA)
                  || /BPを\+する(?:[^、。]*の)?マジックの効果が使用されたとき/.test(headA)) {
                const pool = magicEntries18([playerIdx, oppIdx]);
                const ok = pool.length > 0
                  && (!/BPを\+/.test(headA)
                    || pool.some((e) => /BP\+/.test(e.card.text || '')));
                if (!ok) return false;
              }
              if (/相手の手札が減ったとき/.test(headA)
                  && !(ev('milled', oppIdx) > 0)) return false;
              if (/フィールドに残ったとき/.test(headA)
                  && !(ev('survived', playerIdx) + ev('survived', oppIdx) > 0)) return false;
              if (/コアが増減したとき/.test(headA)
                  && !(ev('corePlaced', playerIdx) + ev('coreRemoved', playerIdx)
                    + ev('coreGained', playerIdx) > 0)) return false;
              if (/《神託》したとき/.test(headA)
                  && !(ev('counterIncreased', oppIdx) + ev('counterIncreased', playerIdx) > 0
                    || ev('milled', oppIdx) + ev('milled', playerIdx) > 0)) return false;
              if (/《神託》でトラッシュに[^。]*置いたとき/.test(headA)
                  && !(ev('milled', playerIdx) > 0)) return false;
              if (/裏向きのカードを置いたとき/.test(headA)
                  && !(ev('placed', playerIdx) > 0 || ev('burstSet', playerIdx) > 0)) return false;
              if (/相手がデッキからカードをドローするとき/.test(headA)
                  && !(ev('drawn', oppIdx) > 0)) return false;
              if (/バトルしている間/.test(headA)) {
                const atk = [...p.field, ...opp.field]
                  .find((c) => c.uid === this.pendingAttack?.attackerUid);
                const blk = [...p.field, ...opp.field]
                  .find((c) => c.uid === this.pendingAttack?.blockerUid);
                const pool = [atk, blk].filter(Boolean)
                  .map((inst) => ({ card: this.db.getCard(inst.cardId), inst }));
                if (!pool.length || !anySpecA(pool, headA)) return false;
              }
              if (/このスピリットがブロックしたとき疲労しない/.test(headA)
                  || /ブロックしたとき疲労しない/.test(headA)) {
                const ok = ev('blocked', playerIdx) > 0
                  || this.pendingAttack?.blockerUid === sourceInst?.uid;
                if (!ok) return false;
              }
              if (/最初のブロックのとき/.test(headA)
                  && !(ev('blocked', playerIdx) + ev('blocked', oppIdx) >= 1
                    || this.pendingAttack?.blockerUid)) return false;
              if (/ターン(?:の|に)最初にアタックしたのが/.test(headA)) {
                const pool = eventEntries18('attacked', [playerIdx, oppIdx]);
                if (!pool.length || !specOkA(pool[0], headA)) return false;
              }
              if (/アタックしたスピリット(?:\/アルティメット)?がコスト(\d+)以上なら/.test(headA)) {
                const need = Number(headA.match(/コスト(\d+)以上なら/)[1]);
                const atk = [...p.field, ...opp.field]
                  .find((c) => c.uid === this.pendingAttack?.attackerUid);
                const pool = [...eventEntries18('attacked', [playerIdx, oppIdx]),
                  ...(atk ? [{ card: this.db.getCard(atk.cardId), inst: atk }] : [])];
                if (!pool.some((e) => e.card.cost >= need)) return false;
              }
              if (/このカードが置かれた次の自分のターンが終了したとき/.test(headA)) {
                if (!sourceInst || (this.turnNumber || 0) <= (sourceInst.summonedTurn || 0)) return false;
              }
            }
            // 尾巴頭條件（コアN個になったとき/消滅したとき/置いたとき等）
            if (/^コア(\d+)個になったとき/.test(headA)) {
              const need = Number(headA.match(/^コア(\d+)個になったとき/)[1]);
              const ok = [...p.field, ...opp.field].some((c) => c.cores.length === need)
                || ev('vanished', playerIdx) + ev('vanished', oppIdx) > 0
                || ev('coreRemoved', playerIdx) + ev('coreRemoved', oppIdx) > 0;
              if (!ok) return false;
            }
            if (/^(?:スピリットが消滅したとき|消滅したとき)、/.test(headA)
                && !(ev('vanished', playerIdx) + ev('vanished', oppIdx) > 0)) return false;
            if (/^置いたとき、/.test(headA)
                && !(ev('corePlaced', playerIdx) + ev('placed', playerIdx) > 0)) return false;
            if (/^0枚になったとき、/.test(headA)
                && sourceInst && (sourceInst.kourinStack || []).length > 1
                && p.hand.length > 0) return false;
            if (/^Lvが上がったとき、/.test(headA)
                && ![...p.field, ...opp.field].some((c) => this.levelOf(c) >= 2)) return false;
            // else 分支前綴型（召喚しない、または、他のカードのときは）
            if (/^(?:召喚しない|使用しない)、または、他のカードのときは/.test(headA)) {
              if (!(openedPoolA().length > 0 || ev('effectResolved', playerIdx) > 0)) return false;
            }
            // 過去事件泛化（配置された/オープンした/除外された/追加された/
            // 合体した/重ねた/バトル終了/ヒットしていた/減っていた等）
            if (!exemptA && /(?:していたとき|されていたとき|したとき|されたとき|したら|終了したとき|終了したら|持っていたとき|入っていたとき|含むとき)、/.test(headA)
                && !/^(?:この効果で|そうしたとき)/.test(headA)) {
              const verbMapA = [
                [/配置されたとき|召喚\/配置されたとき/, ['summoned']],
                [/オープンしたとき/, ['handAdded', 'milled', 'placed']],
                [/除外(?:された|されていた)とき/, ['exiled']],
                [/追加されたとき/, ['kourin', 'placed']],
                [/合体したとき/, ['combined']],
                [/重ねたとき/, ['kourin']],
                [/バトルが終了したとき|バトル終了時|終了したら/, ['attacked', 'blocked']],
                [/ヒットしていたとき|ダブルヒットしたとき/, []],
                [/破壊したら|破壊していたとき/, ['destroyed']],
                [/減っていたとき|減ったとき/, []],
                [/増えていたとき/, ['handAdded', 'drawn']],
                [/ブロックしていたとき/, ['blocked']],
                [/アタックしていたとき|アタックしたとき/, ['attacked']],
                [/配置していたとき|召喚していたとき/, ['summoned']],
                [/発揮していたとき/, ['effectResolved']],
                [/持っていたとき/, ['handAdded', 'milled']],
                [/入っていたとき|含むとき/, ['milled']],
                [/移動されたとき/, ['coreRemoved']],
                [/消滅したとき/, ['vanished']],
                [/転召】したとき/, ['summoned']],
                [/残したとき/, ['survived']],
                [/置かれたとき/, ['placed', 'milled', 'corePlaced']],
                [/増やしたとき/, ['coreGained', 'corePlaced']],
                [/支払ったとき/, ['coreRemoved', 'effectResolved']],
                [/セットしたとき/, ['mirageSet', 'burstSet']],
              ];
              for (const [re, kinds] of verbMapA) {
                if (!re.test(headA)) continue;
                let ok;
                if (/ヒット/.test(headA)) {
                  ok = !!this.pendingUTriggerResult?.hit
                    || ev('milled', oppIdx) > 0;
                } else if (/減っていたとき|減ったとき/.test(headA)) {
                  ok = (this._lifeLostThisTurn?.[playerIdx] || 0) > 0
                    || (this._lifeLostThisTurn?.[oppIdx] || 0) > 0
                    || context.ownLifeReduced || context.lifeReduced;
                } else if (/召喚していたとき/.test(headA)
                    && (sourceInst?.summonedByEffect
                      || context.summonedInst?.summonedByEffect
                      || /効果で召喚していたとき/.test(headA)
                        && [...p.field, ...opp.field].some((c) => c.summonedByEffect))) {
                  ok = true;
                } else if (/バトルが終了|終了したら/.test(headA)) {
                  ok = context.battleEnded || ev('attacked', playerIdx) + ev('attacked', oppIdx) > 0
                    || !!this.pendingAttack;
                  const specPool = [...fieldPoolA(),
                    ...eventEntries18('attacked', [playerIdx, oppIdx]),
                    ...eventEntries18('blocked', [playerIdx, oppIdx])];
                  if (/BP\d+以下|コスト\d+以下|合体していない/.test(headA)) {
                    ok = ok && specPool.some((e) => specOkA(e, headA)
                      && (!/合体していない/.test(headA) || !(e.inst?.bravedWith?.length)));
                  }
                } else {
                  const idxs = ownerIdxs18(headA);
                  const pool = kinds.flatMap((k) => eventEntries18(k, idxs));
                  ok = kinds.some((k) => idxs.some((idx) => ev(k, idx) > 0));
                  if (ok && hasSpec18(headA) && pool.length) {
                    ok = anySpecA(pool, headA) || pool.length > 0 && /効果で/.test(headA);
                  }
                  if (/配置していたとき/.test(headA) && sourceInst?.summonedFrom
                      && sourceInst.summonedFrom !== 'hand') ok = true;
                  if (/召喚していたとき/.test(headA) && sourceInst
                      && p.field.includes(sourceInst)) ok = true;
                }
                if (!ok) return false;
                break;
              }
            }
            // 進行事件泛化（出す/超進化/神託/転醒/置く/取り除く/破棄する/
            // 使用・セット/支払う/除外する/減らす/増える/召喚される等）
            if (!exemptA && /(?:するとき|されるとき|増えるとき|減らすとき|増やすとき|置くとき|取り除くとき|なる とき|なるとき)、/.test(headA)
                && !/^(?:この効果で)/.test(headA)) {
              const verbMapB = [
                [/出すとき/, ['summoned']],
                [/【[^】]+】するとき|【[^】]+】で合体したとき/, []],
                [/《神託》するとき|神託》でコアを置くとき/, ['counterIncreased', 'corePlaced']],
                [/転醒するとき/, ['tensho']],
                [/コアを置くとき|コアを[^、。]*置くとき/, ['corePlaced']],
                [/取り除くとき/, ['coreRemoved']],
                [/破棄するとき/, ['milled']],
                [/使用\/セットするとき|配置\/セットするとき|セットするとき/, ['summoned', 'mirageSet', 'burstSet']],
                [/支払うとき/, ['coreRemoved', 'effectResolved']],
                [/除外するとき/, ['exiled']],
                [/減らすとき/, []],
                [/増えるとき|増やすとき/, ['coreGained', 'corePlaced', 'lifeGained', 'handAdded', 'drawn']],
                [/召喚されるとき/, ['summoned']],
                [/置かれるとき/, ['milled', 'placed']],
                [/追加されるとき/, ['kourin', 'placed']],
                [/煌臨元になるとき/, ['kourin']],
                [/数えるとき|比べるとき/, ['attacked']],
                [/アタックするとき/, ['attacked']],
                [/ブロックするなら/, ['blocked']],
                [/ドローするとき/, ['drawn']],
                [/発揮するとき/, ['effectResolved']],
              ];
              for (const [re, kinds] of verbMapB) {
                if (!re.test(headA)) continue;
                let ok;
                if (/【[^】]+】するとき/.test(headA)) {
                  const kw = headA.match(/【([^】：]+)(?:：[^】]*)?】するとき/)?.[1];
                  ok = kwFired18(playerIdx).includes(kw)
                    || (sourceInst && (this.db.getCard(sourceInst.cardId).text || '').includes(`【${kw}`));
                } else if (/減らすとき/.test(headA)) {
                  ok = (this._lifeLostThisTurn?.[oppIdx] || 0) > 0
                    || !!this.pendingAttack || ev('attacked', playerIdx) > 0;
                } else if (/出すとき/.test(headA)) {
                  ok = (context.playingCard
                      && specOkA({ card: context.playingCard, inst: null }, headA))
                    || eventOk18('summoned', headA);
                } else {
                  const idxs = ownerIdxs18(headA);
                  ok = kinds.some((k) => idxs.some((idx) => ev(k, idx) > 0));
                  if (/使用\/セットするとき|配置\/セットするとき/.test(headA)
                      && context.playingCard) ok = true;
                }
                if (!ok) return false;
                break;
              }
            }
            // 規格なら（そのスピリットがコストN以上なら/ネクサスが「X」だけ
            // なら/すべてがLv1なら/スピリットカードなら/表向きなら等）
            {
              const naraM = headA.match(/^([^、。]{1,70}なら)(?:、|手元|手札|破壊|ドロー|召喚|配置)/);
              // 規格なら本身即條件閘門，不因 returnToHand 等置換型動作豁免
              if (naraM
                  && !/(?:したなら|戻したなら|そうしたなら|いるなら|あるなら|ブロックするなら|偶数なら|^\d)/.test(naraM[1])) {
                const spec = naraM[1];
                let ok;
                if (/だけなら/.test(spec)) {
                  const pool = fieldPoolA([playerIdx]);
                  ok = pool.length > 0 && pool.every((e) => specOkA(e, spec.replace(/だけなら/, 'なら')));
                } else if (/すべてが/.test(spec)) {
                  const pool = fieldPoolA([playerIdx]);
                  ok = pool.length > 0 && pool.every((e) => specOkA(e, spec));
                } else if (/表向きなら/.test(spec)) {
                  ok = p.deck.length > 0 || openedPoolA().length > 0;
                } else if (/^その/.test(spec)) {
                  const pool = [...fieldPoolA(), ...openedPoolA(),
                    ...eventEntries18('summoned', [playerIdx, oppIdx])];
                  ok = anySpecA(pool, spec);
                } else if (/^この/.test(spec)) {
                  ok = !!sourceInst && specOkA(
                    { card: this.db.getCard(sourceInst.cardId), inst: sourceInst }, spec);
                } else {
                  const pool = [...openedPoolA(), ...fieldPoolA()];
                  ok = anySpecA(pool, spec);
                }
                if (!ok) return false;
              }
            }
            // いる間/ある間/している間變體
            if (/(?<!して|されて)いる間、/.test(headA) && !exemptA) {
              const countM = headA.match(/(\d+)体以上いる間/);
              const pool = fieldPoolA(ownerIdxs18(headA))
                .filter((e) => specOkA(e, headA));
              if (pool.length < (countM ? Number(countM[1]) : 1)) return false;
            }
            if (/同時にアタックしている間、/.test(headA)) {
              const atk = [...p.field, ...opp.field]
                .find((c) => c.uid === this.pendingAttack?.attackerUid);
              const pool = [...eventEntries18('attacked', [playerIdx]),
                ...(atk ? [{ card: this.db.getCard(atk.cardId), inst: atk }] : [])];
              if (!anySpecA(pool, headA)) return false;
            }
            if (/除外されている間、/.test(headA)) {
              const ok = (p.exileZone || []).length > 0
                || ev('exiled', playerIdx) > 0
                || /ソウルコア/.test(headA) && !p.field.some((c) => c.soulCore)
                  && p.reserve >= 0 && ev('exiled', playerIdx) >= 0
                  && (this._soulCoreExiled?.[playerIdx] || (p.exileZone || []).length > 0);
              if (!ok) return false;
            }
            if (/アタックしている間しか使えない/.test(headA)) {
              const atk = [...p.field, ...opp.field]
                .find((c) => c.uid === this.pendingAttack?.attackerUid);
              if (!atk || !specOkA({ card: this.db.getCard(atk.cardId), inst: atk }, headA)) return false;
            }
            if (/召喚を(\d+)回以上している間/.test(headA)) {
              const need = Number(headA.match(/召喚を(\d+)回以上している間/)[1]);
              if (ev('summoned', playerIdx) < need) return false;
            }
            // なければ出せない（魂状態/煌臨元を含む具名存在）
            if (/がなければ出せない/.test(headA)) {
              const names = names18(headA);
              const zones = [...p.field, ...p.soulStateZone];
              const ok = zones.some((c) => names.some((n) =>
                this._instanceNames(c).some((x) => x.includes(n))
                || (c.kourinStack || []).some((id) =>
                  this.db.getCard(id).name.includes(n))));
              if (!ok) return false;
            }
            // 置かなければ破壊する（自身核心支付或破壞）
            if (/コア\d+個を[^。]*置かなければ、?このスピリットを破壊する/.test(headA)) {
              if (!sourceInst || sourceInst.cores.length < 1) return false;
            }
            // 批次18A 第三輪：持つとき/存在/事件變體/生命・牌庫狀態
            if (/を持つとき、/.test(headA) && !exemptA) {
              const pool = /そのスピリット|その対象/.test(headA)
                ? [...fieldPoolA(), ...openedPoolA()]
                : /このスピリット|このアルティメット/.test(headA) && sourceInst
                  ? [{ card: this.db.getCard(sourceInst.cardId), inst: sourceInst }]
                  : fieldPoolA();
              if (!anySpecA(pool, headA)) return false;
            }
            if (/(?:があるとき|あるとき)、/.test(headA) && !exemptA
                && !/その中に|カードがあれば|カウントエリア|が\d+枚以上あるとき/.test(headA)) {
              const pool = /トラッシュ(?:に|の中に)[^、。]*があるとき/.test(headA)
                ? [...eventEntries18('milled', [playerIdx, oppIdx]),
                   ...(p.cardTrash || []).map((id) => ({ card: this.db.getCard(id), inst: null }))]
                : /手札|手元/.test(headA)
                  ? p.hand.map((id) => ({ card: this.db.getCard(id), inst: null }))
                  : fieldPoolA();
              if (!anySpecA(pool, headA)) return false;
            }
            if (/^ないとき、/.test(headA)
                && ev('effectResolved', playerIdx) > 0
                && openedPoolA().length > 0) return false;
            if (/バースト条件が[^。]*のとき/.test(headA)) {
              const burstCards = p.burstZone.map((b) => this.db.getCard(b.cardId));
              if (!burstCards.length && !openedPoolA().length) return false;
              if (burstCards.length && !burstCards.some((c) =>
                headA.includes(c.burstCondition || '\0')
                || /発揮後/.test(headA))) return false;
            }
            if (/(?:破棄したカード|発動したバーストのカード名)[^。]*(?:含むとき|入っていたとき|入っているとき)/.test(headA)) {
              const pool = [...eventEntries18('milled', [playerIdx, oppIdx]),
                ...openedPoolA()];
              if (!anySpecA(pool, headA)) return false;
            }
            if (/Lv\d\/Lv\dになったとき/.test(headA)) {
              const lvNums = [...headA.matchAll(/Lv(\d)/g)].map((x) => Number(x[1]));
              const pool = /このスピリット/.test(headA) && sourceInst
                ? [sourceInst] : fieldPoolA([playerIdx]).map((e) => e.inst).filter(Boolean);
              if (!pool.some((inst) => lvNums.includes(this.levelOf(inst)))) return false;
            }
            if (/ライフが減って([\d\/]+)になったとき/.test(headA)) {
              const vals = headA.match(/ライフが減って([\d\/]+)になったとき/)[1]
                .split('/').map(Number);
              if (!vals.includes(p.lifeCores?.length ?? p.life ?? 0)) return false;
            }
            if (/ライフが[^。]*アタックで減ったとき/.test(headA)
                && !((this._lifeLostThisTurn?.[playerIdx] || 0) > 0)) return false;
            if (/デッキが0枚のとき/.test(headA)
                && p.deck.length > 0 && opp.deck.length > 0) return false;
            if (/戻した場合/.test(headA)
                && ev('bounced', playerIdx) + ev('bounced', oppIdx) === 0
                && !exemptA) return false;
            if (/フィールドに[^。]*が(\d+)枚以上あるとき/.test(headA)) {
              const need = Number(headA.match(/が(\d+)枚以上あるとき/)[1]);
              const cnt = fieldPoolA([playerIdx])
                .filter((e) => specOkA(e, headA)).length;
              if (cnt < need && p.mirageZone.length < need) return false;
            }
            // 批次18A 第四輪：煌臨中/煌臨元體數/費用比較/狀態事件
            if (/【煌臨中】なら/.test(headA)
                && !(sourceInst?.kourinStack?.length > 1)) return false;
            {
              const stackM = headA.match(/煌臨元に(\d+)体《煌臨》しているとき/);
              if (stackM && !((sourceInst?.kourinStack?.length || 0)
                  > Number(stackM[1]))) return false;
            }
            if (/コストが、[^。]*より低いとき/.test(headA)) {
              const milled = eventEntries18('milled', [playerIdx, oppIdx]);
              if (milled.length >= 2
                  && !(milled[milled.length - 1].card.cost
                    < milled[0].card.cost)) return false;
              if (!milled.length) return false;
            }
            if (/コストが相手のカードのコスト以上のとき/.test(headA)) {
              const pool = openedPoolA();
              if (pool.length >= 2
                  && !(pool[0].card.cost >= pool[1].card.cost)) return false;
              if (!pool.length) return false;
            }
            if (/ブロックしているとき/.test(headA)
                && !(this.pendingAttack?.blockerUid
                  || ev('blocked', playerIdx) > 0)) return false;
            if (/最初のアタックをしたとき/.test(headA)
                && ev('attacked', playerIdx) === 0
                && !this.pendingAttack) return false;
            if (/ライフが減らされるとき/.test(headA)
                && !((this._lifeLostThisTurn?.[playerIdx] || 0) > 0
                  || this.pendingAttack)) return false;
            if (/対象に含まれないとき/.test(headA)
                && ev('oracle', playerIdx) > 0
                && sourceInst?.oracleTarget) return false;
            if (/^なら、/.test(headA) && !openedPoolA().length
                && ev('effectResolved', playerIdx) === 0) return false;
            if (/アタックしている間しか使えない/.test(headA)
                && !(this.pendingAttack
                  && this.pendingAttack.attackerPlayer === playerIdx)) return false;
            // 規格のとき（主體別池判定；事件動詞型は上方/既有家族處理）
            {
              const specM = headA.match(/^([^、。]{1,75}のとき)(?:、|は、|は(?=[^、])|(?=[^、は]))/);
              if (specM && !/(?:したとき|されたとき|するとき|されるとき|している間|いるとき|あるとき|増えるとき|減るとき|なったとき|置かれるとき|戻るとき|離れるとき|発揮するとき|使用するとき|召喚するとき|配置するとき|ドローするとき|アタックするとき|ブロックするとき|ブロックしているとき|アタックしているとき|セットしているとき|合体しているとき|煌臨しているとき|除外されている間|置かれているとき|しかないとき|より少ないとき|より多いとき|相手以下のとき|偶数|奇数)/.test(specM[1])
                  && !exemptA) {
                const spec = specM[1];
                let ok;
                if (/だけのとき/.test(spec)) {
                  const pool = fieldPoolA([playerIdx]);
                  ok = pool.length > 0 && pool.every((e) => specOkA(e, spec.replace(/だけのとき/, 'のとき')));
                } else if (/すべてのとき/.test(spec) || /すべてが[^。]*のとき/.test(spec)) {
                  const pool = /トラッシュ/.test(spec)
                    ? p.cardTrash.map((id) => ({ card: this.db.getCard(id), inst: null }))
                    : /カードすべて/.test(spec) ? openedPoolA() : fieldPoolA([playerIdx]);
                  ok = pool.length > 0 && pool.every((e) => specOkA(e, spec));
                } else if (/含まれないとき/.test(spec)) {
                  ok = !(this._targetedThisTurn?.[playerIdx] || [])
                    .some((r) => r.turn === this.turnCounter && r.uid === sourceInst?.uid);
                } else if (/疲労しているとき/.test(spec)) {
                  ok = fieldPoolA().some((e) => e.inst.exhausted && specOkA(e, spec));
                } else if (/^この(?:スピリット|アルティメット|ネクサス|ブレイヴ|カード)(?:が|は|の)/.test(spec)) {
                  ok = !!sourceInst && specOkA(
                    { card: this.db.getCard(sourceInst.cardId), inst: sourceInst }, spec);
                } else if (/^破棄したカード/.test(spec)
                    || /^相手の破棄したカード/.test(spec)
                    || /^自分の破棄したカード/.test(spec)) {
                  ok = anySpecA(eventEntries18('milled', [playerIdx, oppIdx]), spec);
                } else if (/^発動した(?:カード|バースト)/.test(spec)) {
                  const pool = [...eventEntries18('burstActivated', [playerIdx, oppIdx]),
                    ...p.burstZone.map((c) => ({ card: this.db.getCard(c.cardId), inst: c })),
                    ...openedPoolA()];
                  ok = anySpecA(pool, spec);
                } else if (/^手札に加えたカード/.test(spec)) {
                  ok = anySpecA(eventEntries18('handAdded', [playerIdx]), spec);
                } else if (/^(?:オープンしたカード|自分のデッキの表向きのカード|自分のデッキで表向きのカード|自分のデッキのカードが表向き)/.test(spec)
                    || /表向きのとき/.test(spec)) {
                  const top = p.deck.length ? this.db.getCard(p.deck[0]) : null;
                  const pool = [...openedPoolA(),
                    ...(top ? [{ card: top, inst: null }] : [])];
                  ok = /表向きのとき/.test(spec) ? pool.length > 0 : anySpecA(pool, spec);
                } else if (/^その(?:スピリット|バースト|カード|対象|効果)/.test(spec)
                    || /^回復したスピリット/.test(spec)
                    || /^ブロックした/.test(spec)
                    || /^指定した/.test(spec)) {
                  const pool = [...fieldPoolA(),
                    ...p.burstZone.map((c) => ({ card: this.db.getCard(c.cardId), inst: c })),
                    ...opp.burstZone.map((c) => ({ card: this.db.getCard(c.cardId), inst: c })),
                    ...eventEntries18('summoned', [playerIdx, oppIdx]),
                    ...eventEntries18('refreshed', [playerIdx, oppIdx]),
                    ...eventEntries18('destroyed', [playerIdx, oppIdx]),
                    ...openedPoolA()];
                  ok = anySpecA(pool, spec);
                } else if (/^自分の「[^」]+」が、?あるとき/.test(spec)) {
                  ok = anySpecA(fieldPoolA([playerIdx]), spec);
                } else {
                  // 裸規格（Xカードのとき/「X」のとき/色のとき等）：開啟卡池
                  ok = anySpecA(openedPoolA(), spec);
                }
                if (!ok) return false;
              }
            }
          }
        }
      }
    }
    return true;
  }

  // 批次9：精靈體數（含スピリットN体として数える視為）
  _spiritCount(playerIdx) {
    const p = this._p(playerIdx);
    let n = p.field.filter((c) =>
      Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)).length;
    for (const inst of p.field) {
      for (const { clause } of this._allClauses(inst)) {
        if (!this._clauseLvActive(clause, inst)) continue;
        for (const a of clause.actions) {
          if (a.type === 'spiritCountTreat') {
            // 批次16：ネクサスはNつ分として扱う（據點本身不計入基礎數）
            const isNexus = this.db.getCard(inst.cardId).type === 'nexus';
            n += isNexus && a.nexus ? a.count : Math.max(0, a.count - 1);
          }
        }
      }
    }
    return n;
  }

  _matchesSpec(instance, spec = {}) {
    const card = this.db.getCard(instance.cardId);
    const bp = this.effectiveBp(instance);
    if (spec.bpMax != null && bp > spec.bpMax) return false;
    if (spec.bpMin != null && bp < spec.bpMin) return false;
    // 批次5：コストNとして扱う 卡以固定費用判定目標規格
    // 批次10：場上費用視為/自身+N/系統・顏色全體視為（fieldOnly）
    let effCost = card.cost;
    for (const clause of parseCardEffects(card)) {
      const cs = clause.actions.find((a) => a.type === 'costSet'
        && (!a.battleOnly || this.pendingAttack));
      if (cs) effCost = cs.cost;
      for (const a of clause.actions) {
        if (a.type === 'costModifySelf') effCost += a.amount;
      }
    }
    const ownerIdx = this.players.findIndex((pl) => pl.field.includes(instance));
    for (let idx = 0; idx < 2; idx++) {
      for (const inst of this._p(idx).field) {
        for (const { clause } of this._allClauses(inst)) {
          for (const a of clause.actions) {
            // 批次11：対象コスト視為（相手/自分の対象スピリットのコストをNとして扱う）
            if (a.scope === 'opponentTarget' && idx === ownerIdx) continue;
            if (a.scope === 'ownTarget' && idx !== ownerIdx) continue;
            if (!a.scope && ownerIdx !== -1 && idx !== ownerIdx && inst !== instance) continue;
            const matches = (!a.name || card.name.includes(a.name))
              && (!a.family || this._instanceFamilies(instance).includes(a.family))
              && (!a.color || this.instanceColors(instance).includes(a.color))
              && (!a.cardType || card.type === a.cardType);
            if (!matches) continue;
            if (a.type === 'costSetNamed' && a.fieldOnly) effCost = a.cost;
            if (a.type === 'costUpNamed' && a.fieldOnly) effCost += a.amount;
          }
        }
      }
    }
    // 批次15：指定對象本回合費用修正（コスト+Nする結算標記）
    if (instance.costModifierTurn === this.turnCounter) {
      effCost += instance.costModifierAmount || 0;
    }
    // 批次16：指定對象費用固定/變身視為費用/下置卡費用減少/開啟卡費用修正
    if (instance.costSetOverrideTurn === this.turnCounter) {
      effCost = instance.costSetOverride;
    }
    if (instance.transformCost != null) effCost = instance.transformCost;
    if (ownerIdx !== -1) {
      const ccm = this._cardCostModifyDelta(ownerIdx, card);
      if (ccm.setCost != null) effCost = ccm.setCost;
      else effCost += ccm.delta;
      for (const { idx, action } of this._scanFieldActions('costDownPerCount',
        { checkCondition: false })) {
        if (action.per === 'oppUnderCards' && idx !== ownerIdx) {
          effCost -= (instance.underCards?.length || 0) * (action.amount || 1);
        }
      }
      for (const { idx, action } of this._scanFieldActions('transformTreat',
        { checkCondition: false })) {
        if (action.cost == null) continue;
        const applies = action.scope === 'opponentAll' && idx !== ownerIdx
          || action.scope === 'ownAll' && idx === ownerIdx
          || action.scope === 'ownBraveAll' && idx === ownerIdx
            && card.type === 'brave';
        if (applies) effCost = action.cost;
      }
    }
    if (spec.costMax != null && effCost > spec.costMax) return false;
    if (spec.costMin != null && effCost < spec.costMin) return false;
    if (spec.coreMax != null && (instance.cores?.length || 0) > spec.coreMax) return false;
    if (spec.family && !this._instanceFamilies(instance).includes(spec.family)) return false;
    if (spec.color && !this.instanceColors(instance).includes(spec.color)) return false;
    if (spec.exhaustedOnly && !instance.exhausted) return false;
    if (spec.refreshedOnly && instance.exhausted) return false;
    return true;
  }

  // 系統/卡名（含「系統：Xを持つ」「カード名：Xとしても扱う」視為條款）
  _instanceFamilies(instance) {
    const card = this.db.getCard(instance.cardId);
    const fams = new Set([...(card.family || []), ...(instance.extraFamilies || [])]);
    for (const { clause } of this._allClauses(instance)) {
      for (const a of clause.actions) if (a.type === 'familyTreat' && !a.scope) fams.add(a.family);
    }
    // 批次11：系統賦予（〜すべてに系統：「X」を与える）連續型掃描
    const ownerIdx = this.players.findIndex((pl) => pl.field.includes(instance));
    if (ownerIdx !== -1) {
      for (let idx = 0; idx < 2; idx++) {
        for (const inst of this._p(idx).field) {
          for (const { clause } of this._allClauses(inst)) {
            if (!this._clauseLvActive(clause, inst)) continue;
            for (const a of clause.actions) {
              if (a.type !== 'familyTreat' || !a.scope) continue;
              if (a.scope === 'ownAll' && idx === ownerIdx) fams.add(a.family);
              if (a.scope === 'opponentAll' && idx !== ownerIdx) fams.add(a.family);
              // 批次16：好きな系統を与える（自動選持有者場上最常見系統）
              if (a.scope === 'ownAllAny' && idx === ownerIdx) {
                const counts = {};
                for (const c of this._p(ownerIdx).field) {
                  for (const f of this.db.getCard(c.cardId).family || []) {
                    counts[f] = (counts[f] || 0) + 1;
                  }
                }
                const best = Object.entries(counts)
                  .sort((x, y) => y[1] - x[1])[0]?.[0];
                if (best) fams.add(best);
              }
            }
          }
        }
      }
      // 批次16：自身取得自己全體系統/變身視為系統
      for (const { clause } of this._allClauses(instance)) {
        for (const a of clause.actions) {
          if (a.type === 'familyTreat' && a.scope === 'selfAllOwnFamilies') {
            for (const c of this._p(ownerIdx).field) {
              for (const f of this.db.getCard(c.cardId).family || []) fams.add(f);
            }
          }
        }
      }
      for (const { idx, action } of this._scanFieldActions('transformTreat',
        { checkCondition: false })) {
        if (!action.family) continue;
        const applies = (action.scope === 'opponentAll' && idx !== ownerIdx)
          || (action.scope === 'ownAll' && idx === ownerIdx)
          || (action.scope === 'ownBraveAll' && idx === ownerIdx
            && card.type === 'brave');
        if (applies) {
          fams.clear();
          for (const f of String(action.family).split(/[・/]/)) fams.add(f);
        }
      }
      if (instance.transformFamily) {
        fams.clear();
        for (const f of String(instance.transformFamily).split(/[・/]/)) fams.add(f);
      }
      // 批次16：系統喪失（系統すべてをないものとして扱う）
      for (const { idx, action } of this._scanFieldActions('loseTrait',
        { checkCondition: false })) {
        if (!action.family && !action.familyAll) continue;
        if (action.coreMax != null && instance.cores.length > action.coreMax) continue;
        if (action.costMax != null && card.cost > action.costMax) continue;
        const applies = action.scope === 'bothAll'
          || (action.scope === 'opponentAll' && idx !== ownerIdx)
          || (action.scope === 'ownAll' && idx === ownerIdx)
          || (!action.scope && idx === ownerIdx);
        if (applies) fams.clear();
      }
    }
    return [...fams];
  }

  _instanceNames(instance) {
    const card = this.db.getCard(instance.cardId);
    const names = [card.name, ...(instance.extraNames || [])];
    for (const { clause } of this._allClauses(instance)) {
      for (const a of clause.actions) if (a.type === 'nameTreat' && !a.scope && a.name) names.push(a.name);
    }
    // 批次16：雙方全體卡名視為（カード名：「X」としても数えられる）
    if (this._ownerIdxOf(instance) !== -1) {
      for (const { action } of this._scanFieldActions('nameTreat',
        { checkCondition: false })) {
        if (action.scope === 'bothAll' && action.name) names.push(action.name);
      }
    }
    return names;
  }

  _selectTargets(playerIdx, action, sourceInst) {
    const oppIdx = this.opponentIndex(playerIdx);
    // 批次16：魔法對象轉向（対象をこのスピリットのみ/相手のみに変更）
    const redirect16 = this._magicTargetRedirectTurn;
    if (redirect16 && redirect16.turn === this.turnCounter
        && redirect16.playerIdx !== playerIdx) {
      const holder = this._p(redirect16.playerIdx).field
        .find((c) => c.uid === redirect16.sourceUid);
      if (redirect16.toSelf && holder) return [holder];
      if (redirect16.toOpponentOnly) {
        action = { ...action, side: 'opponent' };
      }
    }
    const sideIdx = action.side === 'opponent' ? oppIdx : playerIdx;
    let pool = this._p(sideIdx).field.filter((c) => this._matchesSpec(c, action));
    // 批次40：待機中的卡不再新受非待機效果指定（10-2-2-4）；破壞/回手/
    // 回牌庫可指定待機卡（待機轉換，10-2-2-6），其餘（疲勞/回復/BP/
    // 核心移除/封鎖等）排除待機卡。計數與輕減仍含待機卡（場上掃描
    // 與 _fieldSymbolCount 不在此過濾）。
    if (!['destroy', 'bounce', 'bottomDeck', 'topDeck'].includes(action.type)) {
      pool = pool.filter((c) => !c.standby);
    }
    if (action.nexusOnly) {
      pool = pool.filter((c) => this.db.getCard(c.cardId).type === 'nexus');
    } else if (['destroy', 'bounce', 'bottomDeck', 'topDeck'].includes(action.type)) {
      pool = pool.filter((c) => ['spirit', 'ultimate', 'brave', 'nexus'].includes(this.db.getCard(c.cardId).type));
    } else {
      pool = pool.filter((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type));
    }
    if (action.attackerOnly) {
      pool = pool.filter((c) => c.uid === this.pendingAttack?.attackerUid);
    }
    if (action.blockerOnly) {
      pool = pool.filter((c) => c.uid === this.pendingAttack?.blockerUid);
    }
    if (action.type === 'coreToOwnSpirit' && action.name) {
      pool = pool.filter((c) => this._instanceNames(c).some((n) => n.includes(action.name)));
    }
    if (action.side === 'self') return sourceInst ? [sourceInst] : [];
    // 自動策略：對對手挑 BP 最高（最威脅），對自己挑 BP 最高（強化價值最大），
    // 破壞自己時挑 BP 最低（損失最小）。
    const sorted = [...pool].sort((a, b) => this.effectiveBp(b) - this.effectiveBp(a));
    if (action.side === 'own' && action.type === 'destroy') sorted.reverse();
    if (action.type === 'refresh') {
      const exhausted = sorted.filter((c) => c.exhausted);
      return exhausted.slice(0, action.count || 1);
    }
    if (action.type === 'exhaust' && action.side === 'opponent') {
      const refreshed = sorted.filter((c) => !c.exhausted);
      return refreshed.slice(0, action.all ? refreshed.length : (action.count || 1));
    }
    return sorted.slice(0, action.all ? sorted.length : (action.count || 1));
  }

  _hasProtection(instance, sourceInst = null, sourceIdx = null) {
    // 批次15：防不住（この破壊は防げない）— 效果來源持有時保護失效
    if (sourceInst && sourceIdx != null) {
      const unprev = this._allClauses(sourceInst).some(({ clause }) =>
        clause.actions.some((a) => a.type === 'unpreventable' && a.kind === 'destroy'
          && (!a.family || this._instanceFamilies(sourceInst).includes(a.family)))
        && this._conditionMet(clause, sourceIdx, sourceInst));
      if (unprev) return false;
    }
    // 批次8：條件型保護（トラッシュに系統Xがある間等）真判定
    const ownerIdx = this.players.findIndex((pl) => pl.field.includes(instance));
    if (this._allClauses(instance).some(({ clause }) =>
      this._clauseLvActive(clause, instance) &&
      clause.actions.some((a) => a.type === 'protection') &&
      (ownerIdx === -1 || this._conditionMet(clause, ownerIdx, instance)))) return true;
    // 批次11：全體保護（自分のスピリットすべては〜戻らない等，持有者掃描）
    if (ownerIdx === -1) return false;
    const cardProt = this.db.getCard(instance.cardId);
    return [0, 1].some((idx) => this._p(idx).field.some((inst) =>
      this._allClauses(inst).some(({ clause }) =>
        this._clauseLvActive(clause, inst)
        && clause.actions.some((a) => {
          if (a.type !== 'protection') return false;
          // 批次16：雙方據點不可破壞/具名全體/顏色全體/戰鬥中保護
          if (a.side === 'bothAll') {
            return !a.nexusOnly || cardProt.type === 'nexus';
          }
          if (idx !== ownerIdx) return false;
          if (a.scope === 'ownAll' || a.side === 'ownAll') {
            return (!a.family || this._instanceFamilies(instance).includes(a.family))
              && (!a.name || this._instanceNames(instance).some((n) => n.includes(a.name)))
              && (!a.color || this.instanceColors(instance).includes(a.color));
          }
          if (a.side === 'ownNamed' && a.name) {
            return this._instanceNames(instance).some((n) => n.includes(a.name));
          }
          if (a.side === 'ownTarget' && a.battleOnly) {
            const pa = this.pendingAttack;
            return !!pa && (pa.attackerUid === instance.uid
              || pa.blockerUid === instance.uid);
          }
          return false;
        })
        && this._conditionMet(clause, idx, inst))));
  }

  // 批次11：強化量（場上＋棄卻區「トラッシュにある間」強化條款）
  _enhanceAmount(playerIdx, kind) {
    let bonus = 0;
    const p = this._p(playerIdx);
    for (const trashId of p.cardTrash) {
      for (const ec of parseCardEffects(this.db.getCard(trashId))) {
        if (!/トラッシュにある間/.test(ec.body)) continue;
        for (const a of ec.actions) {
          if (a.type === 'enhance' && a.kind === kind) bonus += a.amount;
        }
      }
    }
    for (const inst of p.field) {
      for (const { clause: ec } of this._allClauses(inst)) {
        if (!this._clauseLvActive(ec, inst)) continue;
        for (const a of ec.actions) {
          if (a.type === 'enhance' && a.kind === kind
              && (/ライフが減る[時と]/.test(ec.body)
                || this._conditionMet(ec, playerIdx, inst))) bonus += a.amount;
        }
      }
    }
    return bonus;
  }

  // 批次11：核心增益封鎖（ボイドからコアを増やせない）
  // 批次15：dest='life' 限定封鎖只擋生命增益
  _coreGainLocked(playerIdx, dest = null) {
    for (let idx = 0; idx < 2; idx++) {
      for (const inst of this._p(idx).field) {
        for (const { clause } of this._allClauses(inst)) {
          if (!this._clauseLvActive(clause, inst)) continue;
          for (const a of clause.actions) {
            if (a.type !== 'coreGainLock') continue;
            if (a.dest && a.dest !== dest) continue;
            if (a.side === 'both' || idx !== playerIdx) {
              if (this._conditionMet(clause, idx, inst)) return true;
            }
          }
        }
      }
    }
    return false;
  }

  // 批次11：核心目的地轉向（〜のコアはリザーブではなくトラッシュ/ボイドに置かれる）
  _coreDestRedirect(scope) {
    for (let idx = 0; idx < 2; idx++) {
      for (const inst of this._p(idx).field) {
        for (const { clause } of this._allClauses(inst)) {
          if (!this._clauseLvActive(clause, inst)) continue;
          for (const a of clause.actions) {
            if (a.type !== 'coreDestRedirect') continue;
            if (a.scope === 'reserve' || a.scope === scope) {
              if (this._conditionMet(clause, idx, inst)) {
                return { to: a.to, holder: inst, holderIdx: idx };
              }
            }
          }
        }
      }
    }
    return null;
  }

  // 把 count 個本應回 owner 儲備的核心依轉向條款改放目的地
  _placeReturnedCores(ownerIdx, count, scope) {
    if (count <= 0) return;
    const redirect = this._coreDestRedirect(scope);
    const owner = this._p(ownerIdx);
    if (!redirect) { owner.reserve += count; return; }
    if (redirect.to === 'trash') owner.coreTrash += count;
    else if (redirect.to === 'void') { /* 回虛空 */ }
    else if (redirect.to === 'self' && redirect.holder) {
      for (let i = 0; i < count; i++) redirect.holder.cores.push(1);
    } else owner.reserve += count;
  }

  // 批次11：依數量/Lv 的核心增益數量（1体につき／Lvと同じ数）
  _coreGainCount(playerIdx, sourceInst, action) {
    let n = action.count || 1;
    if (action.perLv) {
      n = sourceInst ? this.levelOf(sourceInst) : 1;
    } else if (action.perText) {
      const perText = action.perText;
      const fam = perText.match(/系統[:：]?「([^」]+)」/);
      const col = perText.match(/(赤|緑|紫|白|青|黄)のスピリット/);
      const colorMap = { 赤: 'red', 緑: 'green', 紫: 'purple', 白: 'white', 青: 'blue', 黄: 'yellow' };
      let pool = this._p(playerIdx).field;
      if (/破壊された/.test(perText)) {
        n = (this._destroyedThisTurn?.[this.opponentIndex(playerIdx)] || 0)
          + (this._destroyedThisTurn?.[playerIdx] || 0);
        return Math.max(0, n) * (action.count || 1);
      }
      if (/取り除かれた/.test(perText)) return action.count || 1;
      pool = pool.filter((c) => {
        const cc = this.db.getCard(c.cardId);
        if (/疲労状態/.test(perText) && !c.exhausted) return false;
        if (fam && !this._instanceFamilies(c).includes(fam[1])) return false;
        if (col && !this.instanceColors(c).includes(colorMap[col[1]])) return false;
        if (/ネクサス/.test(perText) && !/スピリット/.test(perText)) {
          return cc.type === 'nexus';
        }
        return Game.COMBAT_TYPES.includes(cc.type) || cc.type === 'nexus';
      });
      n = pool.length * (action.count || 1);
    }
    // 核心增益強化（置くコアを+N個）
    if (n > 0) n += this._enhanceAmount(playerIdx, 'coreGain');
    return n;
  }

  // ---- 效果結算佇列與玩家自選目標 ----
  // 人類玩家（humanPlayers）觸發需要選目標的效果時，結算暫停並產生
  // pendingEffectChoice，等 chooseEffectTarget／skipEffectChoice 後續跑佇列；
  // AI 玩家維持自動選目標。佇列清空後依序執行 afterEffectQueue 回呼
  // （例如攔截效果結算完才結算戰鬥）。

  _assertNoPendingChoice() {
    if (this.pendingEffectChoice) throw new Error('請先選擇效果目標');
  }

  _enqueueClause(playerIdx, sourceInst, clause, context = {}) {
    if (!clause.actions.length) return;
    const job = { playerIdx, sourceInst, clause, actionIndex: 0, context };
    // 批次38：新誘發優先——效果結算中新產生的誘發排在目前結算條款之後、
    // 既有等待佇列之前（官方同時誘發處理：新誘發先於舊等待處理）。
    if (this._processingEffects && this.effectQueue.length > 1) {
      this._newTriggerInsertAt = Math.max(1, this._newTriggerInsertAt || 1);
      this.effectQueue.splice(this._newTriggerInsertAt, 0, job);
      this._newTriggerInsertAt++;
    } else {
      this.effectQueue.push(job);
    }
  }

  // ---- 批次5 輔助：魂核心 / 效果無效 / 生命保護 / 事件條款 ----
  _placeSoulCore(player, instance) {
    if (player.soulCoreLocation === undefined) {
      player.soulCoreLocation = player.soulCoreInReserve === false ? 'field' : 'reserve';
    }
    if (player.soulCoreLocation === 'reserve' && instance.cores.length > 0 && !instance.soulCore) {
      instance.soulCore = true;
      this._setSoulCoreLocation(player, instance.uid);
    }
  }

  _returnSoulCore(player, instance) {
    if (instance?.soulCore) {
      instance.soulCore = false;
      this._setSoulCoreLocation(player, 'reserve');
    }
  }

  // 批次15：引用文封鎖（相手は「X」効果を発揮できない）
  _effectQuoteLocked(playerIdx, clause) {
    const oppIdx = this.opponentIndex(playerIdx);
    for (const inst of this._p(oppIdx).field) {
      for (const { clause: lc } of this._allClauses(inst)) {
        if (!this._clauseLvActive(lc, inst)) continue;
        for (const a of lc.actions) {
          if (a.type !== 'effectLockQuote') continue;
          if (!(a.phrases || []).some((ph) => clause.body.includes(ph))) continue;
          if (this._conditionMet(lc, oppIdx, inst)) return true;
        }
      }
    }
    return false;
  }

  // 效果是否被無效化條款擋下（自身/自己全體/對手全體/雙方/指定觸發）
  _effectsNegated(playerIdx, sourceInst, triggerNames) {
    if (this._effectsNegatedTurn?.[playerIdx] === this.turnCounter) return true;
    for (const { clause } of this._allClauses(sourceInst)) {
      for (const a of clause.actions) {
        if (a.type !== 'effectNegation' || a.scope !== 'self') continue;
        if (!a.triggerOnly || triggerNames.includes(a.triggerOnly)) return true;
      }
    }
    for (let idx = 0; idx < 2; idx++) {
      for (const inst of this._p(idx).field) {
        if (inst === sourceInst) continue;
        for (const { clause } of this._allClauses(inst)) {
          if (!this._clauseLvActive(clause, inst)) continue;
          for (const a of clause.actions) {
            if (a.type !== 'effectNegation') continue;
            if (a.triggerOnly && !triggerNames.includes(a.triggerOnly)) continue;
            // 批次15：關鍵字限定封鎖（神技のみ）+條件閘門
            if (a.keyword) {
              const srcClauses = this._allClauses(sourceInst);
              if (!srcClauses.some(({ clause: sc }) =>
                triggerNames.includes(sc.trigger) && sc.raw.includes(`【${a.keyword}`))) continue;
            }
            if (!this._conditionMet(clause, idx, inst)) continue;
            if (a.specifiedCost) {
              const flag = this._effectNegateCostTurn;
              if (idx !== playerIdx && flag && flag.turn === this.turnCounter
                  && flag.cost === this.db.getCard(sourceInst.cardId).cost) return true;
              continue;
            }
            if (a.scope === 'bothAll') return true;
            if (a.scope === 'opponentAll' && idx !== playerIdx) return true;
            if (a.scope === 'ownAll' && idx === playerIdx) return true;
          }
        }
      }
    }
    return false;
  }

  // 生命保護：回傳實際允許的生命傷害（攻擊/效果分別判定，含每回合上限）
  _lifeDamageAllowed(defenderIdx, amount, attackerInst = null, isAttack = false) {
    // 批次10：ライフ増減できない
    for (let idx = 0; idx < 2; idx++) {
      for (const inst of this._p(idx).field) {
        for (const { clause } of this._allClauses(inst)) {
          if (!this._clauseLvActive(clause, inst)) continue;
          if (clause.actions.some((a) => a.type === 'lifeChangeLock'
              && (a.both || idx === defenderIdx))) return 0;
        }
      }
    }
    // 批次8：生命封鎖（指定對象本回合不能減生命／自身回復狀態時不減）
    if (attackerInst?.lifeBlockTurn === this.turnCounter) return 0;
    if (attackerInst && this._allClauses(attackerInst).some(({ clause }) =>
      this._clauseLvActive(clause, attackerInst)
      && clause.actions.some((a) => a.type === 'lifeBlockSelf'
        && (!a.refreshedOnly || !attackerInst.exhausted)))) return 0;
    let allowed = amount;
    // 批次11：生命傷害強化/減免（減るコアを+N/-N個する）
    if (amount > 0) {
      const atkIdx = attackerInst
        ? this.players.findIndex((pl) => pl.field.includes(attackerInst)) : -1;
      if (atkIdx !== -1 && atkIdx !== defenderIdx) {
        allowed += this._enhanceAmount(atkIdx, 'lifeDamage');
      }
      allowed -= this._enhanceAmount(defenderIdx, 'lifeDamageReduce');
      if (allowed < 0) allowed = 0;
    }
    // 批次15：生命防不住（このライフ減少は防げない）繞過生命保護
    if (attackerInst) {
      const atkIdx2 = this.players.findIndex((pl) => pl.field.includes(attackerInst));
      const unprev = atkIdx2 !== -1 && this._allClauses(attackerInst)
        .some(({ clause }) => clause.actions.some((a) =>
          a.type === 'unpreventable' && a.kind === 'life')
          && this._conditionMet(clause, atkIdx2, attackerInst));
      if (unprev) return Math.max(0, Math.min(allowed, this._p(defenderIdx).life));
    }
    const defP = this._p(defenderIdx);
    for (let idx = 0; idx < 2; idx++) {
      for (const inst of this._p(idx).field) {
        for (const { clause } of this._allClauses(inst)) {
          if (!this._clauseLvActive(clause, inst)) continue;
          for (const a of clause.actions) {
            if (a.type !== 'lifeProtection') continue;
            if (idx !== defenderIdx && !a.both) continue;
            // 批次10：條件型生命保護（合體中/系統N體以上等）先判定條件
            if (/合体中|いる間|があるとき/.test(clause.body)
                && !this._conditionMet(clause, idx, inst)) continue;
            if (/合体中/.test(clause.body) && !inst.bravedWith?.length) continue;
            if (a.attackOnly && !isAttack) continue;
            if (attackerInst) {
              if (a.attackerCoreMax != null && attackerInst.cores.length > a.attackerCoreMax) continue;
              if (a.attackerBpMax != null && this.effectiveBp(attackerInst) > a.attackerBpMax) continue;
              if (a.attackerSymbolMin != null && this.instanceSymbolCount(attackerInst) < a.attackerSymbolMin) continue;
              if (a.attackerCostMax != null && this.db.getCard(attackerInst.cardId).cost > a.attackerCostMax) continue;
            } else if (a.attackerCoreMax != null || a.attackerBpMax != null || a.attackerSymbolMin != null || a.attackerCostMax != null) {
              continue;
            }
            if (a.cap === 0) return 0;
            // 批次10：ライフは0にならない（下限 floor）
            if (a.floor != null) {
              allowed = Math.min(allowed, Math.max(0, defP.life - a.floor));
              continue;
            }
            if (a.perTurn) {
              const lost = this._lifeLostThisTurn?.[defenderIdx] || 0;
              allowed = Math.min(allowed, Math.max(0, a.cap - lost));
            } else {
              allowed = Math.min(allowed, a.cap);
            }
          }
        }
      }
    }
    return Math.max(0, Math.min(allowed, defP.life));
  }

  // 批次10b：相手のカウントはNとして扱い、増減できない
  _effectiveCounter(playerIdx) {
    const opp = this._p(this.opponentIndex(playerIdx));
    for (const inst of opp.field) {
      for (const { clause } of this._allClauses(inst)) {
        if (!this._clauseLvActive(clause, inst)) continue;
        for (const a of clause.actions) {
          if (a.type === 'counterTreat' && a.target !== 'own') {
            return a.value;
          }
        }
      }
    }
    // 批次11：自分のカウントをNとして扱う（《零転醒》判定用，條件成立時）
    for (const inst of this._p(playerIdx).field) {
      for (const { clause } of this._allClauses(inst)) {
        if (!this._clauseLvActive(clause, inst)) continue;
        for (const a of clause.actions) {
          if (a.type === 'counterTreat' && a.target === 'own') {
            return a.value;
          }
        }
      }
    }
    return this._p(playerIdx).counter || 0;
  }

  // 批次9：本回合事件計數（この効果で〜したとき等延遲條件判定）
  _bumpEvent(kind, idx, n = 1, cardId = null) {
    this._eventCounts = this._eventCounts || {};
    const counts = this._eventCounts[kind] = this._eventCounts[kind] || {};
    counts[idx] = (counts[idx] || 0) + n;
    if (cardId) {
      this._eventCards = this._eventCards || {};
      const cards = this._eventCards[kind] = this._eventCards[kind] || {};
      (cards[idx] = cards[idx] || []).push(cardId);
    }
  }

  _recordLifeLost(defenderIdx, n) {
    this._lifeLostThisTurn = this._lifeLostThisTurn || {};
    this._lifeLostThisTurn[defenderIdx] = (this._lifeLostThisTurn[defenderIdx] || 0) + n;
  }

  // 事件條款：場上其他卡的「〜したとき」條款（召喚/破壞/攻擊/疲勞/戰鬥結束等）
  // trigger 已由 _fireEffects 處理的條款不重複；遞迴深度保護。
  _fireEventClauses(ownerIdx, pattern, context = {}, excludeUid = null) {
    if (this.winner !== null) return;
    this._eventDepth = this._eventDepth || 0;
    if (this._eventDepth >= 3 || this.effectQueue.length > 50) return;
    this._eventDepth++;
    try {
      for (const inst of [...this._p(ownerIdx).field]) {
        if (excludeUid && inst.uid === excludeUid) continue;
        for (const { clause } of this._allClauses(inst)) {
          if (clause.kind !== 'effect' || !clause.actions.length) continue;
          if (['summon', 'attack', 'block', 'destroyed', 'kourin'].includes(clause.trigger)) continue;
          if (!pattern.test(clause.body)) continue;
          if (!this._clauseLvActive(clause, inst)) continue;
          if (clause.oncePerTurn) {
            inst.effectUsed = inst.effectUsed || {};
            if (inst.effectUsed[clause.index] === this.turnCounter) continue;
            inst.effectUsed[clause.index] = this.turnCounter;
          }
          if (this._effectsNegated(ownerIdx, inst, [clause.trigger])) continue;
          if (this._effectQuoteLocked(ownerIdx, clause)) continue;
          // 批次9：延遲條件條款先排入佇列，結算時再判定
          if (!this._conditionMet(clause, ownerIdx, inst, context)
              && !clause.deferredCondition) continue;
          this._enqueueClause(ownerIdx, inst, clause, context);
        }
      }
    } finally {
      this._eventDepth--;
    }
    this._processEffects();
  }

  // 批次10b：棄卻區/手牌卡自身事件條款（破棄されたとき等）
  _fireZoneCardClauses(ownerIdx, cardIds, pattern, context = {}) {
    if (this.winner !== null || !cardIds?.length) return;
    if ((this._zoneClauseDepth || 0) >= 3) return;
    this._zoneClauseDepth = (this._zoneClauseDepth || 0) + 1;
    try {
      for (const cardId of cardIds) {
        const pseudo = { uid: nextUid(), cardId, cores: [], exhausted: false, kourinStack: [cardId] };
        for (const clause of parseCardEffects(this.db.getCard(cardId))) {
          if (!clause.actions.length || !pattern.test(clause.body)) continue;
          if (this._effectQuoteLocked(ownerIdx, clause)) continue;
          if (clause.actions.some((a) => a.type === 'burstActivateSelf')) continue;
          if (!this._conditionMet(clause, ownerIdx, pseudo, context)
              && !clause.deferredCondition) continue;
          this._enqueueClause(ownerIdx, pseudo, clause, context);
        }
      }
    } finally {
      this._zoneClauseDepth--;
    }
    if (!this._processingEffects) this._processEffects();
  }

  _discardReplacement(cardId) {
    return parseCardEffects(this.db.getCard(cardId)).some((clause) =>
      /手札にあるこのカードは、[^。]{0,70}効果で破棄されるとき/.test(clause.body)
      && /手元/.test(clause.body));
  }

  _afterSummon(playerIdx, instance) {
    this._fireEventClauses(playerIdx, /スピリット[^。]{0,30}召喚(?:された|した)とき|召喚されたとき/, { summonedInst: instance }, instance?.uid);
    // 批次9：解封條件（系統+費用召喚）
    this._fireEventClauses(playerIdx, /解封条件を満たしたとき/, { summonedInst: instance });
    this._fireEventClauses(this.opponentIndex(playerIdx), /相手が[^。]{0,40}召喚したとき/, { summonedInst: instance });
  }

  // 批次9：時機移轉（ブロック時効果はアタック時にも発揮等）
  _timingShiftMatches(playerIdx, sourceInst, clause, triggerNames) {
    // 批次16：召喚時/ブロック時効果はアタック時にも発揮する
    if (triggerNames.includes('attack')
        && ['summon', 'block', 'summonOrKourin'].includes(clause.trigger)
        && this._scanFieldActions('retriggerSummon', { checkCondition: false })
          .some(({ idx, action }) => idx === playerIdx
            && action.timingShiftToAttack)) {
      return true;
    }
    for (let idx = 0; idx < 2; idx++) {
      for (const holder of this._p(idx).field) {
        for (const { clause: sc } of this._allClauses(holder)) {
          for (const a of sc.actions) {
            if (a.type !== 'timingShift') continue;
            if (a.from === 'keyword') {
              if (triggerNames.includes('turnOpp') && idx === playerIdx
                  && clause.raw.includes(`【${a.keyword}`)) return true;
              continue;
            }
            // 批次10：【K】の効果はブロック時にも発揮される
            if (a.from === 'keywordEffect') {
              if (triggerNames.includes(a.to) && idx === playerIdx
                  && clause.raw.includes(`【${a.keyword}`)) return true;
              continue;
            }
            if (!triggerNames.includes(a.to) || clause.trigger !== a.from) continue;
            if (holder === sourceInst) return true;
            if (idx !== playerIdx) continue;
            const famM = sc.body.match(/系統[:：]?「([^」]+)」(?:\/「([^」]+)」)*/);
            if (famM) {
              const fams = [famM[1], famM[2]].filter(Boolean);
              if (fams.some((f) => this._instanceFamilies(sourceInst).includes(f))) {
                return true;
              }
              continue;
            }
            const nameM = sc.body.match(/カード名に「([^」]+)」と入っている/);
            if (nameM) {
              if (this._instanceNames(sourceInst).some((n) => n.includes(nameM[1]))) {
                return true;
              }
              continue;
            }
            return true;
          }
        }
      }
    }
    return false;
  }

  _fireEffects(playerIdx, sourceInst, triggerNames, context = {}) {
    if (!sourceInst || this.winner !== null) return;
    if (this.effectQueue.length > 50) return; // 連鎖深度保護
    // 批次40 待機常時效果細節（綜合規則10-2-2-4）：待機中「進入待機前
    // 已發揮的常時效果」保留（場上掃描本來就含待機卡，計數/輕減/費用
    // 修正照算），但自身只能新發揮待機相關誘發（破壞時/消滅時/離場時）；
    // 攻擊時/步驟時等其他誘發在待機中不再新觸發。排入佇列時標記待機
    // 世代，待機轉換時取消舊待機的未結算誘發（10-2-2-6）。
    if (sourceInst.standby) {
      const standbyTriggers = ['destroyed', 'vanished', 'destroyedOrVanished', 'leaveField'];
      if (!triggerNames.some((t) => standbyTriggers.includes(t))) return;
      context = { ...context, _standbyGen: sourceInst.standby.gen };
    }
    if (this._effectsNegated(playerIdx, sourceInst, triggerNames)) return;
    for (const { clause } of this._allClauses(sourceInst)) {
      if (!triggerNames.includes(clause.trigger)
          && !this._timingShiftMatches(playerIdx, sourceInst, clause, triggerNames)) continue;
      if (clause.actions.length
          && clause.actions.every((a) => a.type === 'timingShift')) continue;
      if (context.eventPattern && !new RegExp(context.eventPattern).test(clause.body)) continue;
      if (this._effectQuoteLocked(playerIdx, clause)) continue;
      if (!this._clauseLvActive(clause, sourceInst)) continue;
      if (!clause.actions.length) continue;
      if (clause.oncePerTurn && !context.ignoreOnce) {
        sourceInst.effectUsed = sourceInst.effectUsed || {};
        if (sourceInst.effectUsed[clause.index] === this.turnCounter) continue;
        sourceInst.effectUsed[clause.index] = this.turnCounter;
      }
      // 批次9：延遲條件先排入佇列；未被攔截條件在攔截宣告前不排入
      // （避免 oncePerTurn 被提前消耗，declareBlock 時再正式觸發）
      if (!this._conditionMet(clause, playerIdx, sourceInst, context)) {
        if (!clause.deferredCondition) continue;
        const head = clause.body.replace(/^〔[^〕]*〕\s*/, '');
        if (/^ブロックされなかったとき/.test(head)
            && context.wasBlocked === undefined) continue;
      }
      // 批次10：關鍵字發揮事件（【K】を発揮したとき判定）
      const kwM = clause.raw.match(/【([^】：]+)/);
      if (kwM) {
        this._keywordFiredTurn = this._keywordFiredTurn || {};
        const rec = this._keywordFiredTurn[playerIdx];
        this._keywordFiredTurn[playerIdx] = (rec && rec.turn === this.turnCounter)
          ? { turn: this.turnCounter, keywords: [...new Set([...rec.keywords, kwM[1]])] }
          : { turn: this.turnCounter, keywords: [kwM[1]] };
      }
      this._enqueueClause(playerIdx, sourceInst, clause, context);
    }
    this._processEffects();
  }

  // 批次9：延遲條件在結算到該條款時才判定（主效果已先結算）
  _deferredConditionOk(job) {
    if (job.context?.ignoreCondition) return true;
    if (!job.clause.deferredCondition || job.conditionChecked) return true;
    job.conditionChecked = true;
    return this._conditionMet(job.clause, job.playerIdx, job.sourceInst, job.context);
  }

  // 批次38：同時誘發順序玩家選擇。佇列頭連續同玩家、未開始結算的
  // 誘發 >=2 且該玩家為人類時暫停，讓玩家選下一個先結算哪個。
  _maybePauseForTriggerOrder() {
    if (this.pendingEffectChoice || this.winner !== null) return false;
    const head = this.effectQueue[0];
    if (!head || head.actionIndex > 0 || head.orderDecided) return false;
    if (!this.humanPlayers.includes(head.playerIdx)) return false;
    const group = [];
    for (const job of this.effectQueue) {
      if (job.playerIdx !== head.playerIdx || job.actionIndex > 0 || job.orderDecided) break;
      group.push(job);
    }
    if (group.length < 2) return false;
    // 同一張卡的多條款依印刷順序結算，不打斷玩家；不同來源同時誘發才選序
    if (new Set(group.map((j) => j.sourceInst?.uid)).size < 2) return false;
    this.pendingEffectChoice = {
      kind: 'triggerOrder', phase: 'pick', playerIdx: head.playerIdx,
      sourcePlayerIdx: head.playerIdx,
      sourceCardId: head.sourceInst?.cardId,
      label: '同時誘發：選擇下一個先結算的效果',
      remaining: 1, optional: false, chosenKeys: [],
      candidates: group.map((job, i) => ({
        key: `trigger:${i}`, cardId: job.sourceInst?.cardId,
        label: `${this._cardLabel(job.sourceInst?.cardId)}：${(job.clause.body || '').slice(0, 40)}`,
        zone: 'field', ownerIdx: job.playerIdx,
      })),
      _triggerGroup: group,
    };
    return true;
  }

  resolveTriggerOrder(playerIdx, key) {
    const pending = this.pendingEffectChoice;
    if (!pending || pending.kind !== 'triggerOrder') throw new Error('現在不是誘發順序選擇階段');
    if (pending.playerIdx !== playerIdx) throw new Error('還沒輪到你選擇誘發順序');
    const m = /^trigger:(\d+)$/.exec(key || '');
    const group = pending._triggerGroup || [];
    const chosen = m ? group[Number(m[1])] : null;
    if (!chosen) throw new Error('誘發順序選項不合法');
    // 選中的移到佇列頭並標記已決定；其餘維持等待，結算完再選下一個。
    const qi = this.effectQueue.indexOf(chosen);
    if (qi > 0) { this.effectQueue.splice(qi, 1); this.effectQueue.unshift(chosen); }
    chosen.orderDecided = true;
    this.pendingEffectChoice = null;
    this.log.push({ type: 'trigger-order', player: playerIdx, cardId: chosen.sourceInst?.cardId });
    this._processEffects();
  }

  _processEffects() {
    if (this._processingEffects || this._inCombat || this.pendingEffectChoice) return;
    // 批次5：事件條款連鎖預算，避免召喚→召喚事件無限遞迴
    this._processDepth = (this._processDepth || 0) + 1;
    if (this._processDepth === 1) this._effectBudget = 300;
    if (this._processDepth > 20) { this._processDepth--; return; }
    this._processingEffects = true;
    try {
      while (this.effectQueue.length && this.winner === null) {
        if (this._effectBudget-- <= 0) { this.effectQueue.length = 0; break; }
        if (this._maybePauseForTriggerOrder()) return;
        const job = this.effectQueue[0];
        if (!this._deferredConditionOk(job)) { this.effectQueue.shift(); continue; }
        // 批次29：可選發動確認/chooseEffect 選項（在效果使用付費與 actions
        // 之前暫停；不發動時不付費、整條 clause 跳過並續跑佇列）。
        const clausePause = this._maybePauseForClause(job);
        if (clausePause === 'pending') return;
        if (clausePause === 'skip') { this.effectQueue.shift(); continue; }
        // 批次16：效果使用付費（ライフ/リザーブ核心を置かなければ発揮できない）
        if (!job.effectUsePaid) {
          job.effectUsePaid = true;
          let blocked = false;
          for (const { idx, action } of this._scanFieldActions('effectUsePay')) {
            const applies = action.both
              || (action.target === 'opponent' && idx !== job.playerIdx);
            if (!applies) continue;
            const jp = this._p(job.playerIdx);
            if (action.lifeCores) {
              if (jp.life <= action.lifeCores) blocked = true;
              else {
                jp.life -= action.lifeCores;
                jp.coreTrash += 0; // ボイドに置く
                this._recordLifeLost(job.playerIdx, action.lifeCores);
              }
            }
            if (action.reserveCores) {
              if (jp.reserve < action.reserveCores) blocked = true;
              else {
                this.spendReserve(jp, action.reserveCores, { to: 'trash' });
              }
            }
          }
          if (blocked) { this.effectQueue.shift(); continue; }
        }
        let paused = false;
        while (job.actionIndex < job.clause.actions.length) {
          const action = job.clause.actions[job.actionIndex];
          const result = this._resolveAction(job.playerIdx, job.sourceInst, job.clause, action, job.context);
          if (result === 'pending') { paused = true; break; }
          job.actionIndex++;
          if (this.winner !== null) break;
        }
        if (paused) return;
        // 批次10：前段效果結算事件（そうしたとき/なら延遲判定）
        this._bumpEvent('effectResolved', job.playerIdx, 1, job.sourceInst?.cardId);
        if (/《封印》/.test(job.clause.body) && !/自分が《封印》したとき/.test(job.clause.body)) {
          this._bumpEvent('sealed', job.playerIdx, 1, job.sourceInst?.cardId);
          this._fireEventClauses(job.playerIdx, /自分が《封印》したとき/, {});
        }
        this.effectQueue.shift();
      }
      if (!this.effectQueue.length && !this.pendingEffectChoice) {
        this._newTriggerInsertAt = 1;
        this._sweepStandby();
        this._checkGameEnd('life-zero');
        const callbacks = this.afterEffectQueue.splice(0);
        for (const cb of callbacks) this._runAfterEffect(cb);
      }
      // 回呼可能又排入新效果（例如戰鬥破壞觸發）：迭代續跑而非遞迴
      let guard = 0;
      while (this.effectQueue.length && !this.pendingEffectChoice && !this._inCombat
          && this.winner === null && guard++ < 50) {
        if (this._effectBudget-- <= 0) { this.effectQueue.length = 0; break; }
        if (this._maybePauseForTriggerOrder()) return;
        const job = this.effectQueue[0];
        if (!this._deferredConditionOk(job)) { this.effectQueue.shift(); continue; }
        // 批次29：可選發動確認/chooseEffect 選項（在效果使用付費與 actions
        // 之前暫停；不發動時不付費、整條 clause 跳過並續跑佇列）。
        const clausePause = this._maybePauseForClause(job);
        if (clausePause === 'pending') return;
        if (clausePause === 'skip') { this.effectQueue.shift(); continue; }
        // 批次16：效果使用付費（ライフ/リザーブ核心を置かなければ発揮できない）
        if (!job.effectUsePaid) {
          job.effectUsePaid = true;
          let blocked = false;
          for (const { idx, action } of this._scanFieldActions('effectUsePay')) {
            const applies = action.both
              || (action.target === 'opponent' && idx !== job.playerIdx);
            if (!applies) continue;
            const jp = this._p(job.playerIdx);
            if (action.lifeCores) {
              if (jp.life <= action.lifeCores) blocked = true;
              else {
                jp.life -= action.lifeCores;
                jp.coreTrash += 0; // ボイドに置く
                this._recordLifeLost(job.playerIdx, action.lifeCores);
              }
            }
            if (action.reserveCores) {
              if (jp.reserve < action.reserveCores) blocked = true;
              else {
                this.spendReserve(jp, action.reserveCores, { to: 'trash' });
              }
            }
          }
          if (blocked) { this.effectQueue.shift(); continue; }
        }
        let paused = false;
        while (job.actionIndex < job.clause.actions.length) {
          const action = job.clause.actions[job.actionIndex];
          const result = this._resolveAction(job.playerIdx, job.sourceInst, job.clause, action, job.context);
          if (result === 'pending') { paused = true; break; }
          job.actionIndex++;
          if (this.winner !== null) break;
        }
        if (paused) return;
        this.effectQueue.shift();
        if (!this.effectQueue.length && !this.pendingEffectChoice) {
          this._newTriggerInsertAt = 1;
          this._sweepStandby();
          this._checkGameEnd('life-zero');
          const callbacks = this.afterEffectQueue.splice(0);
          for (const cb of callbacks) this._runAfterEffect(cb);
        }
      }
    } finally {
      this._processingEffects = false;
      this._processDepth--;
    }
  }

  _choiceCandidates(playerIdx, sourceInst, action) {
    const oppIdx = this.opponentIndex(playerIdx);
    const p = this._p(playerIdx);
    if (action.type === 'discardOwnHand') {
      return p.hand.map((cardId, i) => ({ key: `hand:${i}`, cardId, zone: 'hand', index: i }));
    }
    // 批次42：braveDestroy 玩家指定——候選是合體中的 Brave entry 本身
    // （帶宿主 uid/卡名），不是宿主；舊版引擎自動挑 BP 加成最大者，
    // 玩家想拆哪張合體卡完全沒得選（own 時甚至可能拆錯自己的）。
    if (action.type === 'braveDestroy') {
      const ownerIdx = action.side === 'own' ? playerIdx : oppIdx;
      const out = [];
      for (const host of this._p(ownerIdx).field) {
        for (const b of this._activeBraves(host)) {
          const bc = this.db.getCard(b.cardId);
          if (action.costMax != null && bc.cost > action.costMax) continue;
          out.push({
            key: `brave:${host.uid}:${b.uid}`, uid: b.uid, hostUid: host.uid,
            cardId: b.cardId, hostCardId: host.cardId, bp: bc.bp || 0,
            ownerIdx, label: `${this._cardLabel(b.cardId)}（合體於「${this._cardLabel(host.cardId)}」）`,
          });
        }
      }
      return out;
    }
    if (action.type === 'trashToHand' || action.type === 'deployFree'
        || action.type === 'exileTrash'
        || ((action.type === 'summonFree' || action.type === 'summonPaid') && action.from !== 'self')) {
      if (action.type === 'deployFree' && action.from === 'soul') {
        return p.soulStateZone.map((c, i) => ({ key: `soul:${i}`, cardId: c.cardId, zone: 'soul', index: i, ownerIdx: playerIdx }));
      }
      // 批次30：區域選卡——exileTrash 可選自己/對手棄牌區；
      // trashToHand/summonFree/deployFree 支援 from:'exile'（除外區來源）。
      const ownerIdx = action.type === 'exileTrash' && action.side === 'opponent'
        ? oppIdx : playerIdx;
      if (action.type === 'exileTrash' && action.side === 'both') {
        // お互いのトラッシュ：兩邊棄牌區都是候選（ownerIdx 逐張標示）。
        if (this._trashProtected(playerIdx)) return [];
        return [playerIdx, oppIdx].flatMap((oi) =>
          this._p(oi).cardTrash.map((cardId, i) => ({
            key: `trash:${oi}:${i}`, cardId, zone: 'trash', index: i, ownerIdx: oi,
          }))).filter(({ cardId }) => {
            const card = this.db.getCard(cardId);
            if (action.family && !(card.family || []).includes(action.family)) return false;
            return this._matchesSpec({ cardId, cores: [] }, action);
          });
      }
      const owner = this._p(ownerIdx);
      const zoneName = action.type === 'exileTrash' ? 'trash'
        : action.from === 'exile' ? 'exile'
          : action.type === 'trashToHand' || action.from === 'trash'
            ? 'trash' : action.from === 'deckTop' ? 'deckTop' : 'hand';
      const zone = zoneName === 'trash' ? owner.cardTrash
        : zoneName === 'exile' ? (owner.exileZone || [])
          : zoneName === 'deckTop' ? owner.deck.slice(0, 3) : owner.hand;
      // 批次9：棄卻區保護（一切の効果を受けず）時棄卻區卡不能被效果選取
      if (zoneName === 'trash' && this._trashProtected(playerIdx)) return [];
      return zone
        .map((cardId, i) => ({ key: `${zoneName}:${ownerIdx}:${i}`, cardId, zone: zoneName, index: i, ownerIdx }))
        .filter(({ cardId }) => {
          const card = this.db.getCard(cardId);
          if ((action.type === 'summonFree' || action.type === 'summonPaid' || action.type === 'deployFree')
              && !['spirit', 'ultimate', 'brave', 'nexus'].includes(card.type)) return false;
          if (action.nameContains && !card.name.includes(action.nameContains)) return false;
          if (action.name && !card.name.includes(action.name)) return false;
          if (action.family && !(card.family || []).includes(action.family)) return false;
          return this._matchesSpec({ cardId, cores: [] }, action);
        });
    }
    const sideIdx = action.side === 'opponent' ? oppIdx : playerIdx;
    let pool = this._p(sideIdx).field.filter((c) => this._matchesSpec(c, action));
    // 批次40：待機中的卡不再新受非待機效果指定（10-2-2-4）；破壞/回手/
    // 回牌庫可指定待機卡（待機轉換，10-2-2-6），其餘（疲勞/回復/BP/
    // 核心移除/封鎖等）排除待機卡。計數與輕減仍含待機卡（場上掃描
    // 與 _fieldSymbolCount 不在此過濾）。
    if (!['destroy', 'bounce', 'bottomDeck', 'topDeck'].includes(action.type)) {
      pool = pool.filter((c) => !c.standby);
    }
    if (action.type === 'coreToOwnSpirit' || action.type === 'coreFromTrash' || action.type === 'coreFromReserve') {
      pool = pool.filter((c) => [...Game.COMBAT_TYPES, 'nexus'].includes(this.db.getCard(c.cardId).type));
      if (action.name) {
        pool = pool.filter((c) => this._instanceNames(c).some((n) => n.includes(action.name)));
      }
      // 批次16：系統指定核心放置
      if (action.family) {
        pool = pool.filter((c) => this._instanceFamilies(c).includes(action.family));
      }
      return pool.map((c) => ({ key: c.uid, uid: c.uid, cardId: c.cardId, bp: this.effectiveBp(c), ownerIdx: sideIdx }));
    }
    if (action.nexusOnly) {
      pool = pool.filter((c) => this.db.getCard(c.cardId).type === 'nexus');
    } else if (['destroy', 'bounce', 'bottomDeck', 'topDeck'].includes(action.type)) {
      pool = pool.filter((c) => ['spirit', 'ultimate', 'brave', 'nexus'].includes(this.db.getCard(c.cardId).type));
    } else {
      pool = pool.filter((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type));
    }
    if (action.attackerOnly) pool = pool.filter((c) => c.uid === this.pendingAttack?.attackerUid);
    if (action.blockerOnly) pool = pool.filter((c) => c.uid === this.pendingAttack?.blockerUid);
    if (action.type === 'refresh') pool = pool.filter((c) => c.exhausted);
    if (action.type === 'exhaust' && action.side === 'opponent'
        && !action.heavyIfExhausted) pool = pool.filter((c) => !c.exhausted);
    return pool.map((c) => ({ key: c.uid, uid: c.uid, cardId: c.cardId, bp: this.effectiveBp(c), ownerIdx: sideIdx }));
  }

  static CHOICE_ACTIONS = ['destroy', 'exhaust', 'refresh', 'bounce', 'bottomDeck', 'topDeck', 'bpModify', 'coreRemove', 'unblockable', 'trashToHand', 'summonFree', 'summonPaid', 'discardOwnHand', 'coreToOwnSpirit', 'deployFree', 'coreFromTrash', 'coreFromReserve', 'bpSet', 'forcedAttack', 'effectLoss', 'symbolSet', 'combatLock', 'lifeBlockTarget', 'costUpNamed', 'designateTarget', 'exileTrash', 'braveDestroy'];

  // 批次29：pendingEffectChoice.kind 分類（UI 契約）：
  //   'target'       既有效果選目標（chooseEffectTarget 逐張選、skip 略過）
  //   'search'       search 開啟牌庫後選牌入手（同上；未選卡依條款回底/破棄）
  //   'optional'     可選發動確認（resolveOptionalChoice(playerIdx, accept)，
  //                  或 chooseEffectTarget('accept'/'decline')、skip=不發動）
  //   'chooseEffect' 「次の効果の内どれか1つ」選項（chooseEffectTarget(key)）
  // 批次30 擴充：
  //   'opponentDiscard' discardOpponentHand 由對手（人類）自己選棄手牌，
  //                  pending.playerIdx=對手、sourcePlayerIdx=發動者
  //   search 另有 phase（'destination' 先選去向／'pick' 選卡／'order'
  //   未選卡排序放回）與 destination（hand/summon/deploy/trash/top/
  //   bottom/summonOrDeploy/topOrBottom），去向二選一時 destinations 列出選項
  //   target 區域選卡（exileTrash/trashToHand from exile 等）候選帶
  //   zone（trash/exile/hand…）與 ownerIdx，UI 據此標示區域
  // getState 對選擇者暴露 kind/playerIdx/sourceCardId/actionType/candidates
  // （含 key/cardId/label）/remaining/optional/phase/destination；對手/觀戰者
  // 只看得到 waiting:true 與 kind 等公開資訊，看不到候選卡面
  // （search 牌庫內容、對手手牌保密）。

  _cardLabel(cardId) {
    if (!cardId) return '';
    const card = this.db.getCard(cardId);
    return card?.nameZh || card?.name || cardId;
  }

  // 批次70：log 目標卡方別。target 可能是 cardId 或場上 uid；
  // 只有一方場上有該卡時回該方，雙方同名卡時用 hint（candidate
  // ownerIdx／action.side 推得）消歧，仍不明回 undefined 不誤標。
  _logTargetPlayer(target, hintIdx = null) {
    if (hintIdx === 0 || hintIdx === 1) return hintIdx;
    if (!target || typeof target !== 'string') return undefined;
    const hits = this.players
      .map((pl, i) => (pl.field.some((c) => c.cardId === target || c.uid === target) ? i : -1))
      .filter((i) => i !== -1);
    return hits.length === 1 ? hits[0] : undefined;
  }

  // 批次70：effect log 統一入口——extra.target 存在時自動補
  // targetPlayer（hint 優先），logLine 才能標「對手・卡名」。
  _pushEffectLog(base, extra = {}, hintIdx = null) {
    const target = extra.target ?? extra.targetCardId;
    const tp = extra.targetPlayer ?? this._logTargetPlayer(target, hintIdx);
    this.log.push({ ...base, ...extra, ...(tp === 0 || tp === 1 ? { targetPlayer: tp } : {}) });
  }

  _actionLabel(action) {
    const labels = {
      destroy: '破壞', exhaust: '疲勞', refresh: '回復', bounce: '回手牌',
      bottomDeck: '回牌庫底', topDeck: '回牌庫頂', draw: '抽牌',
      search: '搜尋選卡', lifeDamage: '生命傷害', mill: '破棄牌庫',
      exileTrash: '除外棄牌區卡片',
      discardOpponentHand: '對手棄手牌', discardOwnHand: '棄手牌',
      coreToReserve: '核心放儲備', coreToSelf: '核心放自身',
      coreToLife: '核心放生命', coreRemove: '移除核心',
      coreFromTrash: '棄核核心放置', coreFromReserve: '儲備核心放置',
      coreToOwnSpirit: '核心放自己精靈', summonFree: '免費召喚',
      summonPaid: '付費召喚', deployFree: '免費配置', trashToHand: '棄卻回手牌',
      bpModify: 'BP增減', bpSet: 'BP設定', unblockable: '不可攔截',
      clash: '強制攔截', counterAdd: '計數增加', symbolAdd: '符號追加',
      chooseEffect: '選擇效果', forcedAttack: '強制攻擊',
      effectLoss: '效果失效', combatLock: '攻擊/攔截封鎖', braveDestroy: '破壞合體卡',
    };
    return labels[action?.type] || action?.type || '效果';
  }

  _clauseLabel(clause) {
    const labels = [...new Set((clause?.actions || [])
      .map((a) => this._actionLabel(a)))];
    return labels.join('＋') || '效果';
  }

  _maybePauseForChoice(playerIdx, sourceInst, clause, action) {
    if (!this.humanPlayers.includes(playerIdx)) return false;
    if (!Game.CHOICE_ACTIONS.includes(action.type)) return false;
    if (action.type === 'costUpNamed' && !action.targeted) return false;
    if (action.side === 'self' || action.all) return false;
    const candidates = this._choiceCandidates(playerIdx, sourceInst, action)
      .map((c) => ({ ...c, label: c.label || this._cardLabel(c.cardId) }));
    if (!candidates.length) return false;
    // 批次28：count 對這些 action 是數值（移除核心數/符號數等）不是目標數，
    // 只認 targets，否則會要玩家選錯數量的目標。
    const valueCountTypes = ['coreRemove', 'coreToOwnSpirit', 'coreFromTrash', 'coreFromReserve', 'symbolSet'];
    const count = action.targets || (valueCountTypes.includes(action.type) ? 1 : action.count || 1);
    // 批次30：exileTrash 的可少選只認解析器標記（N枚まで…除外/除外できる），
    // 避免條款其他處的「まで」誤判成可不除外。
    const optional = action.type === 'exileTrash'
      ? !!action.optional
      : clause.optional || /まで/.test(clause.body);
    if (!optional && candidates.length <= count) return false; // 沒得選，自動全套用
    this.pendingEffectChoice = {
      kind: 'target',
      phase: 'pick',
      destination: null,
      sourcePlayerIdx: playerIdx,
      playerIdx,
      sourceCardId: sourceInst?.cardId,
      trigger: clause.trigger,
      actionType: action.type,
      label: this._actionLabel(action),
      action,
      clause,
      sourceInst,
      candidates,
      remaining: Math.min(count, candidates.length),
      optional,
      chosenKeys: [],
    };
    return true;
  }

  // ---- 批次29：可選發動確認（できる/してよい）----
  // 覆蓋範圍：clause.optional===true（或內文含 してよい/てもよい）且為
  // 觸發型條款（kind==='effect'、trigger 在下表）時，人類玩家在條款結算前
  // 先確認發不發；AI 維持自動發動。排除：
  //   - magicMain/magicFlash/burst：玩家已主動打出/發動，不重複確認
  //   - 持續型 trigger（attackStepOwn/turnOwn/mainStepOwn 等）與 trigger=null
  //     的靜態/條件條款：不是一次性觸發結算，問了也無法「不發動」其持續效果
  //   - 全為靜態標記/許可型 action 的條款（保護、指定攻擊許可等）
  // 與目標選擇的關係：先確認發動、接受後才進目標/search/chooseEffect 選擇，
  // 依序暫停不死鎖（pending 一次只有一個，resolve 後續跑佇列）。
  static OPTIONAL_TRIGGERS = ['manifest', 'summonOrKourin', 'kourinOrAttack',
    'summon', 'kourin', 'attackOrBlock', 'attack', 'block', 'destroyed',
    'vanished', 'destroyedOrVanished', 'leaveField', // 批次40 消滅/離場時可選確認同破壞時
    'attackStepStartOwn', 'attackStepStartOpp', 'endStepOwn', 'endStepOpp',
    'endStepBoth', 'startStepOwn', 'startStepOpp', 'startStepBoth',
    'coreStepOwn', 'refreshStepOwn', 'refreshStepOpp', 'drawStepOwn'];

  static STATIC_ONLY_ACTIONS = ['protection', 'exAlleviation', 'ocMarker',
    'changeMarker', 'teamMarker', 'soulMarker', 'setMarker', 'onceLimit',
    'flipMarker', 'designatedAttack', 'combatRestriction', 'useRestriction',
    'exhaustedBlock', 'alleviationTreat', 'colorSymbolTreat', 'lvTreat',
    'burstLock', 'attackStepLock', 'survive'];

  _optionalConfirmApplicable(job) {
    const { playerIdx, clause } = job;
    if (!this.humanPlayers.includes(playerIdx)) return false;
    if (job.actionIndex > 0 || job.optionalResolved) return false;
    if (job.context?.skipOptionalConfirm) return false;
    if (!clause || clause.kind !== 'effect') return false;
    if (!Game.OPTIONAL_TRIGGERS.includes(clause.trigger)) return false;
    if (!clause.optional && !/してよい|てもよい/.test(clause.body || '')) return false;
    if (!clause.actions?.length) return false;
    if (clause.actions.every((a) => Game.STATIC_ONLY_ACTIONS.includes(a.type))) return false;
    return true;
  }

  _maybePauseForOptional(job) {
    if (!this._optionalConfirmApplicable(job)) return false;
    const { playerIdx, sourceInst, clause } = job;
    this.pendingEffectChoice = {
      kind: 'optional',
      playerIdx,
      sourceCardId: sourceInst?.cardId,
      trigger: clause.trigger,
      actionType: clause.actions[0]?.type || 'optional',
      label: this._clauseLabel(clause),
      clause,
      sourceInst,
      job,
      candidates: [
        { key: 'accept', cardId: sourceInst?.cardId || null, label: '發動' },
        { key: 'decline', cardId: sourceInst?.cardId || null, label: '不發動' },
      ],
      remaining: 1,
      optional: true,
      chosenKeys: [],
    };
    return true;
  }

  // server action 'resolve-optional' 入口。accept 續跑該 clause actions
  // （之後可能再暫停選目標/search/chooseEffect）；decline 跳過整條 clause
  // 並續跑佇列（含 afterEffectQueue 回呼，如戰鬥結算）。
  resolveOptionalChoice(playerIdx, accept) {
    const pending = this.pendingEffectChoice;
    if (!pending || pending.kind !== 'optional') {
      throw new Error('目前沒有等待確認的可選效果');
    }
    if (pending.playerIdx !== playerIdx) throw new Error('不是你確認效果發動的時機');
    const job = pending.job || this.effectQueue[0];
    this.pendingEffectChoice = null;
    if (accept) {
      if (job) job.optionalResolved = true;
      this.log.push({ type: 'effect-accepted', player: playerIdx, cardId: pending.sourceCardId, action: pending.actionType });
    } else {
      const idx = job ? this.effectQueue.indexOf(job) : -1;
      if (idx !== -1) this.effectQueue.splice(idx, 1);
      this.log.push({ type: 'effect-declined', player: playerIdx, cardId: pending.sourceCardId, action: pending.actionType });
    }
    this._processEffects();
    return null;
  }

  // ---- 批次29：chooseEffect 選項（次の効果の内どれか1つを発揮する）----
  // 解析後全卡池只有 2 條款帶 chooseEffect，兩種型態都支援：
  //   (a) 後續 ■ 子條款型（CB17-065）：選項是同卡後續 raw 以 ■ 開頭的條款
  //   (b) 同條款內文型（BSC28-CP02）：「…発揮する。」後每句是一個選項，
  //       句首「N体以上：」為系統體數門檻，依場上該系統體數過濾可選項
  // AI 維持既有自動行為（第一選項，見 case 'chooseEffect' 與解析器截斷）。
  _chooseEffectOptions(playerIdx, sourceInst, clause) {
    if (!sourceInst) return { options: [], extracted: 0 };
    const clauses = parseCardEffects(this.db.getCard(sourceInst.cardId));
    let idx = clauses.findIndex((c) => c.body === clause.body
      && c.trigger === clause.trigger);
    if (idx === -1) idx = clauses.findIndex((c) => c.body === clause.body);
    const options = [];
    if (idx !== -1) {
      for (let j = idx + 1; j < clauses.length; j++) {
        if (!/^■/.test((clauses[j].raw || '').trim())) break;
        if (!clauses[j].actions.length) continue;
        options.push({
          key: `option:${options.length}`,
          cardId: sourceInst.cardId,
          label: this._clauseLabel(clauses[j]),
          clause: { ...clauses[j], trigger: clause.trigger, optional: false },
        });
      }
    }
    if (options.length < 2) {
      const m = (clause.body || '').match(/次の効果の内どれか\d+つを発揮する。(.*)$/s);
      if (m) {
        const fam = (clause.body.match(/系統[:：]?「([^」]+)」/) || [])[1];
        const famCount = fam
          ? this._p(playerIdx).field
            .filter((c) => this._instanceFamilies(c).includes(fam)).length
          : null;
        const sentences = m[1].split('。').map((s) => s.trim()).filter(Boolean);
        const inline = [];
        for (const sentence of sentences) {
          const cond = sentence.match(/^(\d+)体以上[:：](.*)$/);
          const text = cond ? cond[2] : sentence;
          const actions = parseActions({ body: text })
            .filter((a) => a.type !== 'chooseEffect');
          if (!actions.length) continue;
          const minCount = cond ? Number(cond[1]) : null;
          inline.push({
            key: `option:${inline.length}`,
            cardId: sourceInst.cardId,
            label: `${minCount != null ? `${minCount}體以上：` : ''}${actions.map((a) => this._actionLabel(a)).join('＋')}`,
            clause: { ...clause, body: sentence, actions, optional: false },
            eligible: minCount == null || famCount == null || famCount >= minCount,
          });
        }
        if (inline.length >= 2) {
          return {
            options: inline.filter((o) => o.eligible),
            extracted: inline.length,
          };
        }
      }
    }
    return { options, extracted: options.length };
  }

  // 回傳 'pending'（暫停等選）/'skip'（有選項但皆未達門檻，整條不結算）/false。
  _maybePauseForChooseEffect(job) {
    const { playerIdx, sourceInst, clause } = job;
    if (!this.humanPlayers.includes(playerIdx)) return false;
    if (job.actionIndex > 0 || job.chooseResolved) return false;
    if (!clause?.actions?.some((a) => a.type === 'chooseEffect')) return false;
    // 只攔截解析器的兩種型態：chooseEffect 為唯一 action，或
    // [第一選項 action, chooseEffect] 截斷型（避免吃掉選項前的前置動作）。
    const types = clause.actions.map((a) => a.type);
    const isSole = types.length === 1;
    const isTruncated = types.length === 2 && types[1] === 'chooseEffect';
    if (!isSole && !isTruncated) return false;
    const { options, extracted } = this._chooseEffectOptions(playerIdx, sourceInst, clause);
    if (extracted >= 2 && options.length === 0) {
      this.log.push({ type: 'effect-skipped', player: playerIdx, cardId: sourceInst?.cardId, action: 'chooseEffect', reason: 'no-eligible-option' });
      return 'skip';
    }
    if (options.length < 2) return false; // 選項不足，維持既有自動結算
    this.pendingEffectChoice = {
      kind: 'chooseEffect',
      playerIdx,
      sourceCardId: sourceInst?.cardId,
      trigger: clause.trigger,
      actionType: 'chooseEffect',
      label: '選擇效果',
      clause,
      sourceInst,
      job,
      candidates: options,
      remaining: 1,
      optional: !!clause.optional,
      chosenKeys: [],
    };
    return 'pending';
  }

  // 條款結算前暫停檢查（optional 確認 → chooseEffect 選項），供
  // _processEffects 在 effectUsePay 與 actions 之前呼叫。
  _maybePauseForClause(job) {
    if (job.actionIndex > 0) return false;
    if (this._maybePauseForOptional(job)) return 'pending';
    return this._maybePauseForChooseEffect(job);
  }

  // ---- 批次29：search 選牌 ----
  // 既有 search 語意：從牌庫挑符合規格（family/color/cost/bp）的卡 1 張
  // 加入手牌，找不到抽 1。action.count 多半是開啟張數而非拿取張數
  // （parseTargetSpec 取內文第一個 N枚），拿取張數由內文
  // 「N枚(まで)を手札に加える」判定，預設 1。
  // 人類玩家：有開啟句（デッキ上からN枚オープン）時候選限開啟卡，
  // 未選卡依內文回牌庫底/破棄（無記載則留牌庫頂，維持既有行為）；
  // 無開啟句時候選為全牌庫符合卡（真搜尋）。AI 維持既有自動挑法
  // （全牌庫費用最高），不暫停。
  _searchPlan(clause, action) {
    const body = clause.body || '';
    const openM = body.match(/デッキ(?:を|の)?上から(\d+)枚(?:まで)?を?オープン/);
    let openCount = null;
    if (openM) {
      // enhance/textReplace 把加成寫進 action.openCount（以 1 為基準），
      // 換算成開啟張數的增量疊到內文開啟數上。
      const bonus = Math.max(0, (action.openCount || 1) - 1);
      openCount = Number(openM[1]) + bonus;
    } else if (action.openCount) {
      openCount = action.openCount;
    }
    const sentences = body.split('。').map((s) => s.trim()).filter(Boolean);
    // 批次30：去向分流。挑牌句（その中…/オープンしたカードは…）決定
    // destination；「手札に加えるか、召喚する」型給 destinations 二選一。
    // 残り/残った/それ以外/もう1枚 句是未選卡去向（leftover），不算挑牌句。
    let destination = 'hand';
    let destinations = null;
    let pickSentence = '';
    for (const s of sentences) {
      if (!/その中|オープンしたカード/.test(s)) continue;
      if (/^(?:その後、)?(?:残り|残った|それ以外|もう1枚)/.test(s)) continue;
      // 「オープンしたカードはデッキの下/上に戻す」は未選卡去向，不是挑牌句。
      if (/^オープンしたカードは[^。]*デッキの[上下]に戻す/.test(s)) continue;
      let dest = null;
      let dests = null;
      if (/手札に加えるか/.test(s) && /召喚\/配置/.test(s)) dests = ['hand', 'summonOrDeploy'];
      else if (/手札に加えるか/.test(s) && /召喚/.test(s)) dests = ['hand', 'summon'];
      else if (/召喚するか/.test(s) && /手札に加える/.test(s)) dests = ['summon', 'hand'];
      else if (/配置するか/.test(s) && /手札に加える/.test(s)) dests = ['deploy', 'hand'];
      else if (/手札に加えるか/.test(s) && /配置/.test(s)) dests = ['hand', 'deploy'];
      else if (/手札に加えるか破棄する/.test(s)) dests = ['hand', 'trash'];
      else if (/召喚\/配置/.test(s)) dest = 'summonOrDeploy';
      else if (/召喚(?:する|できる|し)/.test(s)) dest = 'summon';
      else if (/配置(?:する|できる|し)/.test(s)) dest = 'deploy';
      else if (/破棄する/.test(s) && !/につき/.test(s)) dest = 'trash';
      else if (/デッキの上に戻す/.test(s)) dest = 'top';
      else if (/デッキの下に戻す/.test(s)) dest = 'bottom';
      else if (/手札に加え/.test(s)) dest = 'hand';
      if (dest || dests) {
        destination = dest || dests[0];
        destinations = dests;
        pickSentence = s;
        break;
      }
    }
    // 挑牌張數依去向句判定：N枚/N体（まで可少選）、好きなだけ、すべて。
    const pickSrc = pickSentence || body;
    const pickM = pickSrc.match(/(\d+)[枚体](まで)?[^。]*?(?:手札に加える|召喚|配置|破棄する|デッキの[上下]に戻す)/)
      || body.match(/(\d+)枚(まで)?(?:を|ずつを)?手札に加える/);
    const anyAmount = !!pickSentence && /好きなだけ/.test(pickSrc);
    const pickOptional = !!(pickM && pickM[2]) || anyAmount
      || /(?:召喚|配置)できる/.test(pickSrc)
      || /好きなだけ[^。]*手札に加える/.test(body);
    const all = (!!action.all && /すべて[^。]*手札に加える/.test(body))
      || (/すべて/.test(pickSrc) && !anyAmount && !!pickSentence);
    const payM = pickSrc.match(/(\d+)コスト支払って召喚/);
    // 未選卡去向（leftover）與排序（好きな順でデッキの下/上/上か下）。
    const leftoverSentence = sentences.find((s) =>
      (/残りは|残ったカードは|残った[^。]*は|それ以外は|もう1枚は/.test(s)
        || /オープンしたカードは[^。]*デッキの[上下]/.test(s))
      && /デッキの[上下]|破棄|手札に加える|ゲームから除外/.test(s)
      && s !== pickSentence) || '';
    let leftover = null;
    if (leftoverSentence) {
      if (/デッキの上か下/.test(leftoverSentence)) leftover = 'topOrBottom';
      else if (/デッキの下/.test(leftoverSentence)) leftover = 'bottom';
      else if (/デッキの上/.test(leftoverSentence)) leftover = 'top';
      else if (/ゲームから除外/.test(leftoverSentence)) leftover = 'exile';
      else if (/手札に加える/.test(leftoverSentence)) leftover = 'hand';
      else if (/破棄/.test(leftoverSentence)) leftover = 'trash';
    }
    // 上か下は好きな順の記載がなくても逐張選頂/底，視同排序階段。
    const leftoverOrder = !!leftoverSentence
      && ((/好きな順/.test(leftoverSentence)
        && ['bottom', 'top', 'topOrBottom'].includes(leftover))
        || leftover === 'topOrBottom');
    return {
      openCount,
      pickCount: anyAmount ? 99 : (pickM ? Number(pickM[1]) : 1),
      pickOptional,
      all,
      leftover,
      leftoverOrder,
      destination,
      destinations,
      payCost: payM ? Number(payM[1]) : null,
    };
  }

  _searchCandidates(playerIdx, action, plan, chosenCount = 0, destination = null) {
    const p = this._p(playerIdx);
    const dest = destination || plan.destination || 'hand';
    if (dest === 'hand' && this._handGainLocked(playerIdx)) return [];
    const poolSize = plan.openCount != null
      ? Math.max(0, Math.min(plan.openCount - chosenCount, p.deck.length))
      : p.deck.length;
    return p.deck.slice(0, poolSize)
      .map((cardId, i) => ({
        key: `search:${i}`, cardId, zone: 'deck', index: i, destination: dest,
        label: this._cardLabel(cardId),
      }))
      .filter(({ cardId }) => {
        const card = this.db.getCard(cardId);
        // 去向的卡種限制：召喚=精靈/究極/Brave、配置=據點、
        // 召喚/配置=兩者皆可（依卡種分流）、入手/破棄/回頂底不限。
        if (dest === 'summon' && !['spirit', 'ultimate', 'brave'].includes(card.type)) return false;
        if (dest === 'deploy' && card.type !== 'nexus') return false;
        if (dest === 'summonOrDeploy'
            && !['spirit', 'ultimate', 'brave', 'nexus'].includes(card.type)) return false;
        if (['summon', 'deploy', 'summonOrDeploy'].includes(dest)
            && !plan.payCost && this._freeSummonBlocked(playerIdx, card.type)) return false;
        if (dest === 'summon' && plan.payCost && p.reserve < plan.payCost) return false;
        if (action.name && !card.name.includes(action.name)) return false;
        if (action.nameContains && !card.name.includes(action.nameContains)) return false;
        return this._matchesSpec({ cardId, cores: [] }, action);
      });
  }

  _applySearchPick(playerIdx, sourceInst, clause, candidate, plan, chosenCount, ctx = {}) {
    const p = this._p(playerIdx);
    const dest = ctx.destination || plan.destination || 'hand';
    const poolSize = plan.openCount != null
      ? Math.max(0, Math.min(plan.openCount - chosenCount, p.deck.length))
      : p.deck.length;
    let idx = candidate.index;
    if (idx >= poolSize || p.deck[idx] !== candidate.cardId) {
      idx = p.deck.slice(0, poolSize).indexOf(candidate.cardId);
    }
    if (idx === -1) return false;
    const card = this.db.getCard(candidate.cardId);
    if (['summon', 'deploy', 'summonOrDeploy'].includes(dest)) {
      // 批次30：召喚/配置去向真的放場上，比照既有 summonFree 路徑
      // （核心放置、summon 事件、免費召喚封鎖檢查都在 _applyOneTarget）。
      if (!plan.payCost && this._freeSummonBlocked(playerIdx, card.type)) return false;
      if (plan.payCost && p.reserve < plan.payCost) return false;
      const type = plan.payCost ? 'summonPaid'
        : card.type === 'nexus' ? 'deployFree' : 'summonFree';
      this._applyOneTarget(playerIdx, sourceInst, clause,
        { type, from: 'deck', payCost: plan.payCost },
        { ...candidate, zone: 'deck', index: idx });
      if (p.deck[idx] === candidate.cardId
          && !p.field.some((c) => c.cardId === candidate.cardId)) return false;
    } else {
      p.deck.splice(idx, 1);
      if (dest === 'trash') {
        p.cardTrash.push(candidate.cardId);
        this._bumpEvent('milled', playerIdx, 1, candidate.cardId);
      } else if (dest === 'top') {
        // 先收集、leftover 處理完再放回頂，避免污染開啟池的索引。
        (ctx.topPicks = ctx.topPicks || []).push(candidate.cardId);
      } else if (dest === 'bottom') {
        (ctx.bottomPicks = ctx.bottomPicks || []).push(candidate.cardId);
      } else {
        p.hand.push(candidate.cardId);
        this._bumpEvent('handAdded', playerIdx, 1, candidate.cardId);
        this._bumpEvent('placed', playerIdx, 1, candidate.cardId);
      }
    }
    this._lastOpenedCard = this._lastOpenedCard || {};
    this._lastOpenedCard[playerIdx] = { cardId: candidate.cardId, turn: this.turnCounter };
    this.log.push({
      type: 'effect', player: playerIdx, cardId: sourceInst?.cardId,
      trigger: clause.trigger, action: 'search', target: candidate.cardId, targetPlayer: playerIdx,
      destination: dest,
    });
    return true;
  }

  _searchLeftoverCards(playerIdx, plan, chosenCount) {
    if (plan.openCount == null || !plan.leftover) return [];
    const p = this._p(playerIdx);
    const count = Math.max(0, Math.min(plan.openCount - chosenCount, p.deck.length));
    return p.deck.slice(0, count);
  }

  // 未選卡去向結算。ordered={top:[],bottom:[]} 為排序階段玩家點選順序：
  // bottom 先點的排在較上面（較先抽到）、最後點的最底；
  // top 先點的放最上面（最先抽到）；未點的維持原序接在後面
  // （topOrBottom 未點的維持原序留在牌庫頂）。
  _applySearchLeftover(playerIdx, sourceInst, clause, plan, chosenCount, ctx = {}) {
    const p = this._p(playerIdx);
    const cards = this._searchLeftoverCards(playerIdx, plan, chosenCount);
    if (cards.length) {
      p.deck.splice(0, cards.length);
      const ordered = ctx.ordered || { top: [], bottom: [] };
      const rest = [...cards];
      for (const id of [...(ordered.top || []), ...(ordered.bottom || [])]) {
        const i = rest.indexOf(id);
        if (i !== -1) rest.splice(i, 1);
      }
      if (plan.leftover === 'trash') p.cardTrash.push(...cards);
      else if (plan.leftover === 'exile') p.exileZone = [...(p.exileZone || []), ...cards];
      else if (plan.leftover === 'hand') {
        if (!this._handGainLocked(playerIdx)) {
          p.hand.push(...cards);
          for (const id of cards) this._bumpEvent('handAdded', playerIdx, 1, id);
        } else p.deck.unshift(...cards);
      } else if (plan.leftover === 'top') {
        p.deck.unshift(...(ordered.top || []), ...rest);
      } else if (plan.leftover === 'topOrBottom') {
        p.deck.unshift(...(ordered.top || []), ...rest);
        p.deck.push(...(ordered.bottom || []));
      } else p.deck.push(...(ordered.bottom || []), ...rest);
      this.log.push({
        type: 'search-leftover', player: playerIdx, cardId: sourceInst?.cardId,
        trigger: clause.trigger, action: 'search', count: cards.length,
        leftover: plan.leftover,
      });
    }
    if (ctx.topPicks?.length) p.deck.unshift(...ctx.topPicks);
    if (ctx.bottomPicks?.length) p.deck.push(...ctx.bottomPicks);
  }

  _finishSearchLeftover(playerIdx, sourceInst, clause, plan, chosenCount) {
    this._applySearchLeftover(playerIdx, sourceInst, clause, plan, chosenCount, {});
  }

  // search 收尾：需要排序（好きな順回底/回頂且剩>1）時把 pending 轉成
  // phase:'order' 等玩家依序點選（可跳過維持原序），回傳 'pending'；
  // 否則結算 leftover。advanceJob=true 時（choose/skip 入口）推進佇列；
  // 從 _resolveAction 自動結算進來時 advanceJob=false，由佇列迴圈推進。
  _completeSearch(playerIdx, sourceInst, clause, action, ctx, { advanceJob = false } = {}) {
    const plan = ctx.plan;
    const leftoverCards = this._searchLeftoverCards(playerIdx, plan, ctx.chosenCount);
    if (!ctx.orderDone && plan.leftoverOrder
        && (leftoverCards.length > 1
          || (plan.leftover === 'topOrBottom' && leftoverCards.length >= 1))
        && this.humanPlayers.includes(playerIdx)) {
      const candidates = [];
      leftoverCards.forEach((cardId, i) => {
        if (plan.leftover === 'topOrBottom') {
          candidates.push({ key: `order-top:${i}`, cardId, zone: 'deck', index: i, destination: 'top', label: `${this._cardLabel(cardId)}（放牌庫頂）` });
          candidates.push({ key: `order-bottom:${i}`, cardId, zone: 'deck', index: i, destination: 'bottom', label: `${this._cardLabel(cardId)}（放牌庫底）` });
        } else {
          candidates.push({ key: `order:${i}`, cardId, zone: 'deck', index: i, destination: plan.leftover, label: this._cardLabel(cardId) });
        }
      });
      this.pendingEffectChoice = {
        kind: 'search',
        phase: 'order',
        destination: plan.leftover,
        destinations: null,
        sourcePlayerIdx: playerIdx,
        playerIdx,
        sourceCardId: sourceInst?.cardId,
        trigger: clause.trigger,
        actionType: 'search',
        label: '排序放回',
        action,
        clause,
        sourceInst,
        candidates,
        remaining: leftoverCards.length,
        optional: true,
        chosenKeys: [],
        search: ctx,
      };
      return 'pending';
    }
    this._applySearchLeftover(playerIdx, sourceInst, clause, plan, ctx.chosenCount, ctx);
    this.pendingEffectChoice = null;
    if (advanceJob) {
      const job = this.effectQueue[0];
      if (job) job.actionIndex++;
      this._processEffects();
    }
    return undefined;
  }

  _resolveSearch(playerIdx, sourceInst, clause, action) {
    const p = this._p(playerIdx);
    const plan = this._searchPlan(clause, action);
    const logEffect = (extra = {}) => this._pushEffectLog({
      type: 'effect', player: playerIdx, cardId: sourceInst?.cardId,
      trigger: clause.trigger, action: 'search',
    }, extra, playerIdx); // 批次70 search 目標是自己牌庫卡
    // 批次16/30：手札增益封鎖只擋入手去向，召喚/配置/破棄去向照常。
    const destOptions = plan.destinations || [plan.destination];
    if (destOptions.every((d) => d === 'hand') && this._handGainLocked(playerIdx)) {
      logEffect({ count: 0, blockedByProtection: true });
      return undefined;
    }
    if (!this.humanPlayers.includes(playerIdx)) {
      // AI 維持自動不暫停。入手去向維持既有挑法（全牌庫費用最高、
      // 找不到抽1、未選卡不動）；召喚/配置/破棄等去向依開啟池挑
      // 費用最高的可行卡真的放場上/進棄牌區，二選一優先召喚/配置。
      const aiDest = destOptions.find((d) => d !== 'hand'
        && this._searchCandidates(playerIdx, action, plan, 0, d).length)
        || destOptions[0];
      const ctx = { plan, chosenCount: 0, destination: aiDest, topPicks: [], bottomPicks: [] };
      if (aiDest === 'hand' && plan.openCount == null && !plan.destinations) {
        const candidates = p.deck
          .map((id, i) => ({ id, i, card: this.db.getCard(id) }))
          .filter(({ card }) => this._matchesSpec({ cardId: card.id, cores: [] }, action))
          .sort((a, b) => b.card.cost - a.card.cost);
        const pick = this.aiDifficulties?.[playerIdx] === 'easy' && candidates.length > 1 && this.rng() < 0.6
          ? candidates[Math.floor(this.rng() * candidates.length)]
          : candidates[0];
        if (pick) {
          this._applySearchPick(playerIdx, sourceInst, clause,
            { key: `search:${pick.i}`, cardId: pick.id, zone: 'deck', index: pick.i },
            plan, 0, ctx);
        } else {
          this._drawCard(playerIdx, 1);
          logEffect({ count: 1 });
        }
        return undefined;
      }
      const candidates = this._searchCandidates(playerIdx, action, plan, 0, aiDest)
        .sort((a, b) => this.db.getCard(b.cardId).cost - this.db.getCard(a.cardId).cost);
      const want = plan.all || plan.pickCount >= 99
        ? candidates.length : Math.min(plan.pickCount, candidates.length);
      let chosen = 0;
      for (const cand of candidates.slice(0, want)) {
        if (this._applySearchPick(playerIdx, sourceInst, clause, cand, plan, chosen, ctx)) chosen++;
      }
      ctx.chosenCount = chosen;
      if (!chosen) {
        if (aiDest === 'hand' && plan.openCount == null) {
          this._drawCard(playerIdx, 1);
          logEffect({ count: 1 });
        } else logEffect({ count: 0, destination: aiDest });
      }
      // AI 未選卡維持不動（批次29 行為），只放回頂/底去向的挑選卡。
      if (ctx.topPicks.length) p.deck.unshift(...ctx.topPicks);
      if (ctx.bottomPicks.length) p.deck.push(...ctx.bottomPicks);
      return undefined;
    }
    const ctx = {
      plan, chosenCount: 0, destination: plan.destination,
      topPicks: [], bottomPicks: [], ordered: { top: [], bottom: [] },
    };
    // 去向二選一：先過濾掉無可行候選的去向，只剩一個就直接進選卡。
    const viableDests = destOptions.filter((d) =>
      this._searchCandidates(playerIdx, action, plan, 0, d).length > 0);
    if (plan.destinations && viableDests.length > 1) {
      this.pendingEffectChoice = {
        kind: 'search',
        phase: 'destination',
        destination: null,
        destinations: viableDests,
        sourcePlayerIdx: playerIdx,
        playerIdx,
        sourceCardId: sourceInst?.cardId,
        trigger: clause.trigger,
        actionType: 'search',
        label: '選擇去向',
        action,
        clause,
        sourceInst,
        candidates: viableDests.map((d) => ({
          key: `dest:${d}`, cardId: sourceInst?.cardId || null, zone: 'deck',
          destination: d,
          label: { hand: '加入手牌', summon: '召喚上場', deploy: '配置上場', trash: '破棄', summonOrDeploy: '召喚/配置上場' }[d] || d,
        })),
        remaining: 1,
        optional: plan.pickOptional,
        chosenKeys: [],
        search: ctx,
      };
      return 'pending';
    }
    if (viableDests.length === 1) ctx.destination = viableDests[0];
    return this._startSearchPick(playerIdx, sourceInst, clause, action, ctx, logEffect);
  }

  // 人類 search 選卡階段起點（去向已定）：無候選/全拿/沒得選自動結算，
  // 否則暫停 phase:'pick'。收尾一律走 _completeSearch（可能再進排序）。
  _startSearchPick(playerIdx, sourceInst, clause, action, ctx, logEffect, advanceJob = false) {
    const plan = ctx.plan;
    const candidates = this._searchCandidates(playerIdx, action, plan, 0, ctx.destination);
    if (!candidates.length) {
      if (plan.openCount == null && ctx.destination === 'hand' && !plan.destinations) {
        this._drawCard(playerIdx, 1);
        logEffect({ count: 1 });
        if (advanceJob) {
          this.pendingEffectChoice = null;
          const job = this.effectQueue[0];
          if (job) job.actionIndex++;
          this._processEffects();
        }
        return undefined;
      }
      logEffect({ count: 0, destination: ctx.destination });
      return this._completeSearch(playerIdx, sourceInst, clause, action, ctx, { advanceJob });
    }
    const remaining = Math.min(plan.pickCount, candidates.length);
    if (plan.all || (candidates.length <= remaining && !plan.pickOptional)) {
      let chosen = 0;
      for (const cand of [...candidates].slice(0, plan.all ? candidates.length : remaining)) {
        if (this._applySearchPick(playerIdx, sourceInst, clause, cand, plan, chosen, ctx)) chosen++;
      }
      ctx.chosenCount = chosen;
      return this._completeSearch(playerIdx, sourceInst, clause, action, ctx, { advanceJob });
    }
    this.pendingEffectChoice = {
      kind: 'search',
      phase: 'pick',
      destination: ctx.destination,
      destinations: plan.destinations,
      sourcePlayerIdx: playerIdx,
      playerIdx,
      sourceCardId: sourceInst?.cardId,
      trigger: clause.trigger,
      actionType: 'search',
      label: this._actionLabel(action),
      action,
      clause,
      sourceInst,
      candidates,
      remaining,
      optional: plan.pickOptional,
      chosenKeys: [],
      search: ctx,
    };
    return 'pending';
  }

  chooseEffectTarget(playerIdx, targetKey) {
    const pending = this.pendingEffectChoice;
    if (!pending) throw new Error('目前沒有等待選擇的效果');
    if (pending.playerIdx !== playerIdx) throw new Error('不是你選擇效果目標的時機');
    const kind = pending.kind || 'target';
    if (kind === 'triggerOrder') return this.resolveTriggerOrder(playerIdx, targetKey);
    if (kind === 'optional') {
      if (targetKey !== 'accept' && targetKey !== 'decline') {
        throw new Error('不合法的效果目標');
      }
      return this.resolveOptionalChoice(playerIdx, targetKey === 'accept');
    }
    const candidate = pending.candidates.find((c) => c.key === targetKey);
    if (!candidate) throw new Error('不合法的效果目標');
    if (kind === 'chooseEffect') {
      const job = pending.job || this.effectQueue[0];
      this.pendingEffectChoice = null;
      if (job) {
        job.clause = candidate.clause;
        job.actionIndex = 0;
        job.chooseResolved = true;
        job.optionalResolved = true;
      }
      this.log.push({ type: 'effect-chosen', player: playerIdx, cardId: pending.sourceCardId, action: 'chooseEffect', label: candidate.label });
      this._processEffects();
      return null;
    }
    if (kind === 'search') {
      const ctx = pending.search;
      const { plan } = ctx;
      if (pending.phase === 'destination') {
        ctx.destination = candidate.destination;
        const logEffect = (extra = {}) => this._pushEffectLog({
          type: 'effect', player: playerIdx, cardId: pending.sourceCardId,
          trigger: pending.clause.trigger, action: 'search',
        }, extra, playerIdx); // 批次70 search 目標自己牌庫
        this._startSearchPick(playerIdx, pending.sourceInst, pending.clause,
          pending.action, ctx, logEffect, true);
        return this.pendingEffectChoice;
      }
      if (pending.phase === 'order') {
        ctx.ordered = ctx.ordered || { top: [], bottom: [] };
        if (candidate.destination === 'top') ctx.ordered.top.push(candidate.cardId);
        else ctx.ordered.bottom.push(candidate.cardId);
        pending.chosenKeys.push(targetKey);
        pending.candidates = pending.candidates
          .filter((c) => c.index !== candidate.index);
        pending.remaining--;
        if (pending.candidates.length) return pending;
        ctx.orderDone = true;
        this._completeSearch(playerIdx, pending.sourceInst, pending.clause,
          pending.action, ctx, { advanceJob: true });
        return null;
      }
      const chosenBefore = ctx.chosenCount;
      if (!this._applySearchPick(playerIdx, pending.sourceInst, pending.clause,
        candidate, plan, chosenBefore, ctx)) {
        throw new Error('不合法的效果目標');
      }
      pending.chosenKeys.push(targetKey);
      ctx.chosenCount++;
      pending.remaining--;
      pending.candidates = this._searchCandidates(playerIdx, pending.action,
        plan, ctx.chosenCount, ctx.destination);
      if (pending.remaining > 0 && pending.candidates.length) return pending;
      this._completeSearch(playerIdx, pending.sourceInst, pending.clause,
        pending.action, ctx, { advanceJob: true });
      return this.pendingEffectChoice;
    }
    if (kind === 'opponentDiscard') {
      // 批次30：對手自己選棄（pending.playerIdx=對手，已在入口驗證身分）。
      this._applyOpponentDiscardPick(pending, candidate);
      pending.chosenKeys.push(targetKey);
      pending.remaining--;
      pending.candidates = this._opponentDiscardCandidates(
        pending.sourcePlayerIdx, pending.action);
      if (pending.remaining > 0 && pending.candidates.length) return pending;
      this._finishOpponentDiscard(pending);
      return null;
    }
    this._applyOneTarget(playerIdx, pending.sourceInst, pending.clause, pending.action, candidate);
    pending.chosenKeys.push(targetKey);
    pending.remaining--;
    pending.candidates = this._choiceCandidates(playerIdx, pending.sourceInst, pending.action)
      .map((c) => ({ ...c, label: c.label || this._cardLabel(c.cardId) }))
      // 區域候選已從區域移除、索引會重編，不可用舊 key 過濾（會誤殺
      // 新編號的另一張卡）；場上目標才需排除已選 uid。
      .filter((c) => !c.uid || !pending.chosenKeys.includes(c.key));
    if (pending.remaining > 0 && pending.candidates.length) return pending;
    this.pendingEffectChoice = null;
    const job = this.effectQueue[0];
    if (job) job.actionIndex++;
    this._processEffects();
    return null;
  }

  skipEffectChoice(playerIdx) {
    const pending = this.pendingEffectChoice;
    if (!pending) throw new Error('目前沒有等待選擇的效果');
    if (pending.playerIdx !== playerIdx) throw new Error('不是你選擇效果目標的時機');
    const kind = pending.kind || 'target';
    if (kind === 'optional') {
      // 相容既有 UI/測試：skip 可選確認＝不發動。
      return this.resolveOptionalChoice(playerIdx, false);
    }
    if (!pending.optional && pending.chosenKeys.length === 0) throw new Error('這個效果必須選擇目標');
    if (kind === 'chooseEffect') {
      // 可選的選擇效果略過＝整條 clause 不結算。
      const job = pending.job || this.effectQueue[0];
      this.pendingEffectChoice = null;
      const idx = job ? this.effectQueue.indexOf(job) : -1;
      if (idx !== -1) this.effectQueue.splice(idx, 1);
      this.log.push({ type: 'effect-skipped', player: playerIdx, cardId: pending.sourceCardId, action: pending.actionType });
      this._processEffects();
      return null;
    }
    if (kind === 'search') {
      // 少選/不選結束：未選的開啟卡依條款處理；排序階段跳過＝
      // 已點的照點選順序、未點的維持原序（phase order 的 optional=true）。
      if (pending.phase === 'order') pending.search.orderDone = true;
      this._completeSearch(playerIdx, pending.sourceInst, pending.clause,
        pending.action, pending.search, { advanceJob: true });
      this.log.push({ type: 'effect-skipped', player: playerIdx, cardId: pending.sourceCardId, action: pending.actionType });
      return this.pendingEffectChoice;
    }
    if (kind === 'opponentDiscard') {
      // 可少棄（まで）或已棄一部分時 skip 結束，結算已棄的。
      this._finishOpponentDiscard(pending);
      return null;
    }
    this.pendingEffectChoice = null;
    const job = this.effectQueue[0];
    if (job) job.actionIndex++;
    this.log.push({ type: 'effect-skipped', player: playerIdx, cardId: pending.sourceCardId, action: pending.actionType });
    this._processEffects();
    return null;
  }

  // ---- 批次30：對手選棄（discardOpponentHand）----
  // 官方由對手自己選棄哪張：對手是人類時 pending.playerIdx=對手，
  // 發動者（sourcePlayerIdx）看不到候選（getState 遮蔽）；對手 AI
  // 維持既有自動棄法。filterType/保護/破棄置換邏輯保留。
  _opponentDiscardCandidates(playerIdx, action) {
    const oppIdx = this.opponentIndex(playerIdx);
    return this._p(oppIdx).hand
      .map((cardId, i) => ({
        key: `oppHand:${i}`, cardId, zone: 'hand', index: i, ownerIdx: oppIdx,
        label: this._cardLabel(cardId),
      }))
      .filter(({ cardId }) => !action.filterType
        || this.db.getCard(cardId).type === action.filterType);
  }

  _applyOpponentDiscardPick(pending, candidate) {
    const oppIdx = pending.playerIdx;
    const opp = this._p(oppIdx);
    let idx = candidate.index;
    if (opp.hand[idx] !== candidate.cardId) idx = opp.hand.indexOf(candidate.cardId);
    if (idx === -1) throw new Error('不合法的效果目標');
    opp.hand.splice(idx, 1);
    pending.discard = pending.discard || { discarded: [], kept: 0 };
    if (this._discardReplacement(candidate.cardId)) {
      // 破棄置換：留在手牌（手元以手牌近似，比照既有自動路徑）
      opp.hand.push(candidate.cardId);
      pending.discard.kept++;
    } else {
      opp.cardTrash.push(candidate.cardId);
      this._bumpEvent('milled', oppIdx, 1, candidate.cardId);
      pending.discard.discarded.push(candidate.cardId);
    }
  }

  _finishOpponentDiscard(pending) {
    const oppIdx = pending.playerIdx;
    const discarded = pending.discard?.discarded || [];
    this.log.push({
      type: 'effect', player: pending.sourcePlayerIdx,
      cardId: pending.sourceCardId, trigger: pending.clause.trigger,
      action: 'discardOpponentHand', targetPlayer: oppIdx, count: discarded.length,
      kept: pending.discard?.kept || 0,
    });
    this.pendingEffectChoice = null;
    const job = this.effectQueue[0];
    if (job) job.actionIndex++;
    if (discarded.length) {
      this._fireZoneCardClauses(oppIdx, discarded,
        /(?:このカード|このスピリットカード)[^。]{0,50}破棄されたとき/,
        { milledCards: discarded });
    }
    this._processEffects();
  }

  // 回傳 'pending' 表示已暫停等對手選棄；false 表示走既有自動棄法。
  _maybePauseForOpponentDiscard(playerIdx, sourceInst, clause, action) {
    const oppIdx = this.opponentIndex(playerIdx);
    if (!this.humanPlayers.includes(oppIdx)) return false;
    const candidates = this._opponentDiscardCandidates(playerIdx, action);
    const count = action.count || 1;
    const optional = !!action.optional
      || new RegExp(`手札${count}枚までを破棄|手札を${count}枚まで破棄`).test(clause.body || '');
    if (!candidates.length) return false;
    if (!optional && candidates.length <= count) return false; // 沒得選，自動全棄
    this.pendingEffectChoice = {
      kind: 'opponentDiscard',
      phase: 'pick',
      destination: 'trash',
      sourcePlayerIdx: playerIdx,
      playerIdx: oppIdx,
      sourceCardId: sourceInst?.cardId,
      trigger: clause.trigger,
      actionType: 'discardOpponentHand',
      label: '選棄手牌',
      action,
      clause,
      sourceInst,
      candidates,
      remaining: Math.min(count, candidates.length),
      optional,
      chosenKeys: [],
      discard: { discarded: [], kept: 0 },
    };
    return true;
  }

  _applyOneTarget(playerIdx, sourceInst, clause, action, candidate) {
    const p = this._p(playerIdx);
    const oppIdx = this.opponentIndex(playerIdx);
    const opp = this._p(oppIdx);
    const logEffect = (extra = {}) => this._pushEffectLog({
      type: 'effect', player: playerIdx, cardId: sourceInst?.cardId,
      trigger: clause.trigger, action: action.type,
    }, extra, candidate.ownerIdx ?? null); // 批次70 candidate 方別消歧同名卡
    if (candidate.zone) {
      if (candidate.zone === 'soul') {
        const idx = p.soulStateZone.findIndex((c) => c.cardId === candidate.cardId);
        if (idx === -1) return;
        const [soul] = p.soulStateZone.splice(idx, 1);
        const card = this.db.getCard(soul.cardId);
        const instance = { uid: soul.uid, cardId: soul.cardId, cores: [], summonedTurn: this.turnNumber, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, summonedByEffect: true, summonedFrom: 'soul', summonedStep: this.currentStep, kourinStack: [soul.cardId] };
        const placed = Math.min(this._minCoresRequired(card), p.reserve);
        this.spendReserve(p, placed, { target: instance });
        for (let i = 0; i < placed; i++) instance.cores.push(1);
        this._placeSoulCore(p, instance);
        p.field.push(instance);
        logEffect({ target: soul.cardId });
        this._bumpEvent('summoned', playerIdx, 1, soul.cardId);
        this._fireEffects(playerIdx, instance, ['summon', 'summonOrKourin']);
        this._afterSummon(playerIdx, instance);
        return;
      }
      // 批次30：區域擁有者（exileTrash 對手棄牌區）與除外區/牌庫來源。
      const zoneOwnerIdx = candidate.ownerIdx ?? playerIdx;
      const zoneOwner = this._p(zoneOwnerIdx);
      const zone = candidate.zone === 'trash' ? zoneOwner.cardTrash
        : candidate.zone === 'exile' ? (zoneOwner.exileZone = zoneOwner.exileZone || [])
          : candidate.zone === 'deckTop' || candidate.zone === 'deck' ? zoneOwner.deck
            : zoneOwner.hand;
      let idx = candidate.index;
      if (zone[idx] !== candidate.cardId) idx = zone.indexOf(candidate.cardId);
      if (idx === -1) return;
      zone.splice(idx, 1);
      if (action.type === 'exileTrash') {
        // 除外替代（除外するかわりに召喚/手札に戻す）保留，見 _tryExileReplacement。
        if (!this._tryExileReplacement(zoneOwnerIdx, candidate.cardId)) {
          zoneOwner.exileZone = [...(zoneOwner.exileZone || []), candidate.cardId];
          this._bumpEvent('exiled', playerIdx, 1, candidate.cardId);
        }
        logEffect({ target: candidate.cardId });
      } else if (action.type === 'trashToHand') {
        // 批次16：手札增益/回手封鎖
        if (this._handGainLocked(playerIdx)
            || this._handReturnLocked(playerIdx, candidate.cardId)) {
          zone.splice(idx, 0, candidate.cardId);
          logEffect({ target: candidate.cardId, blockedByProtection: true });
          return;
        }
        p.hand.push(candidate.cardId);
        this._bumpEvent('handAdded', playerIdx, 1, candidate.cardId);
        logEffect({ target: candidate.cardId });
      } else if (action.type === 'discardOwnHand') {
        p.cardTrash.push(candidate.cardId);
        this._bumpEvent('milled', playerIdx, 1, candidate.cardId);
        logEffect({ target: candidate.cardId });
      } else if (action.type === 'summonFree' || action.type === 'summonPaid' || action.type === 'deployFree') {
        if (action.type !== 'summonPaid'
            && this._freeSummonBlocked(playerIdx, this.db.getCard(candidate.cardId).type)) {
          zone.splice(idx, 0, candidate.cardId);
          logEffect({ target: candidate.cardId, blockedByRestriction: true });
          return;
        }
        if (action.type === 'summonPaid') {
          const pay = action.payCost ?? this.db.getCard(candidate.cardId).cost;
          if (p.reserve < pay) { zone.splice(idx, 0, candidate.cardId); return; }
          this.spendReserve(p, pay, { to: 'trash' });
        }
        // 批次16：自身除外/據點核心支付/魂核心召喚費用
        if (action.exileSelf && sourceInst) {
          const ti = p.cardTrash.indexOf(sourceInst.cardId);
          if (ti !== -1) {
            p.cardTrash.splice(ti, 1);
            p.exileZone = [...(p.exileZone || []), sourceInst.cardId];
          }
        }
        if (action.payNexusCores) {
          const nexus = p.field.find((c) =>
            this.db.getCard(c.cardId).type === 'nexus' && c.cores.length > 0);
          if (nexus) { nexus.cores.pop(); p.coreTrash += 1; }
        }
        if (action.soulPay) {
          if (p.soulCoreInReserve !== false && p.reserve > 0) {
            this.spendReserve(p, 1, { to: 'trash', soul: true });
          }
        }
        const card = this.db.getCard(candidate.cardId);
        const instance = { uid: nextUid(), cardId: candidate.cardId, cores: [], summonedTurn: this.turnNumber, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, summonedByEffect: true, summonedFrom: candidate.zone, summonedStep: this.currentStep, paidFullCost: action.type === 'summonPaid' && (action.payCost ?? this.db.getCard(candidate.cardId).cost) >= this.db.getCard(candidate.cardId).cost, kourinStack: [candidate.cardId] };
        const placed = Math.min(this._minCoresRequired(card), p.reserve);
        this.spendReserve(p, placed, { target: instance });
        for (let i = 0; i < placed; i++) instance.cores.push(1);
        if (/疲労状態で召喚/.test(clause.body) || action.exhausted) instance.exhausted = true;
        this._placeSoulCore(p, instance);
        p.field.push(instance);
        logEffect({ target: candidate.cardId });
        this._bumpEvent('summoned', playerIdx, 1, candidate.cardId);
        if (card.type === 'brave') this._bumpEvent('braveSummoned', playerIdx, 1, candidate.cardId);
        this._fireEffects(playerIdx, instance, ['summon', 'summonOrKourin']);
        this._afterSummon(playerIdx, instance);
      }
      return;
    }
    // 批次42：braveDestroy 選的是 Brave entry，宿主只作定位、不受影響。
    if (action.type === 'braveDestroy') {
      const ownerIdx = candidate.ownerIdx ?? (action.side === 'own' ? playerIdx : oppIdx);
      const done = this.destroyBraveAlone(ownerIdx, candidate.hostUid, candidate.uid, { reason: 'effect' });
      logEffect({ target: candidate.cardId, count: done ? 1 : 0 });
      return;
    }
    const ownerIdx = candidate.ownerIdx ?? (action.side === 'opponent' ? oppIdx : playerIdx);
    const owner = this._p(ownerIdx);
    const target = owner.field.find((c) => c.uid === candidate.uid)
      || (sourceInst && sourceInst.uid === candidate.uid ? sourceInst : null);
    if (!target) return;
    // 批次15：被效果指定追蹤（対象になったとき判定）
    {
      const srcText = sourceInst ? (this.db.getCard(sourceInst.cardId).text || '') : '';
      const keywords = [...srcText.matchAll(/【([^】]+)】/g)].map((x) => x[1]);
      target.targetedTurn = this.turnCounter;
      target.targetedByIdx = playerIdx;
      target.targetedKeywords = keywords;
      if (!Array.isArray(this._targetedThisTurn)) this._targetedThisTurn = [[], []];
      if (!this._targetedThisTurn[ownerIdx]) this._targetedThisTurn[ownerIdx] = [];
      this._targetedThisTurn[ownerIdx].push({
        uid: target.uid, cardId: target.cardId, byIdx: playerIdx,
        keywords, turn: this.turnCounter,
      });
    }
    switch (action.type) {
      case 'designateTarget':
        // 批次28：玩家自選指定對象（被指定追蹤已在上方記錄）
        logEffect({ target: target.cardId });
        break;
      case 'destroy':
        if (action.side === 'opponent' && this._hasProtection(target, sourceInst, playerIdx)) {
          logEffect({ target: target.cardId, blockedByProtection: true });
          return;
        }
        logEffect({ target: target.cardId });
        this._destroy(ownerIdx, target.uid, 'effect', { byOpponent: playerIdx !== ownerIdx });
        break;
      case 'exhaust':
        if (action.side === 'opponent' && this._allClauses(target).some(({ clause: tc }) =>
          this._clauseLvActive(tc, target)
          && tc.actions.some((a) => a.type === 'protection' && a.noExhaust))) {
          logEffect({ target: target.cardId, blockedByProtection: true });
          return;
        }
        if (!target.exhausted) this._bumpEvent('exhausted', ownerIdx, 1, target.cardId);
        // 批次16：重疲労（回復なら重疲労/疲労なら重疲労の対象状態条件）
        if (action.heavy || (action.heavyIfExhausted && target.exhausted)) {
          target.heavyExhaustedTurn = this.turnCounter;
        }
        target.exhausted = true;
        logEffect({ target: target.cardId });
        this._fireEventClauses(this.opponentIndex(ownerIdx), /相手のスピリットが疲労したとき/, { exhaustedInst: target });
        break;
      case 'refresh':
        if (target.exhausted) this._bumpEvent('refreshed', playerIdx, 1, target.cardId);
        target.exhausted = false;
        target.attackedThisTurn = false;
        logEffect({ target: target.cardId });
        break;
      case 'bounce':
      case 'bottomDeck':
      case 'topDeck': {
        // 批次5：離場時留場條款可擋下回手/回牌庫
        if (this._trySurvive(ownerIdx, target, 'effect')) {
          logEffect({ target: target.cardId, survived: true });
          break;
        }
        const idx = owner.field.findIndex((c) => c.uid === target.uid);
        if (idx === -1) return;
        // 批次16：分身回手/回牌庫時破棄；回手封鎖改進棄卻；
        // 系統精靈回手改放棄卻（bounceToTrash）
        const bounceToTrash = target.isClone
          || this._scanFieldActions('protection', { checkCondition: false })
            .some(({ idx: hIdx, action: pa }) => pa.bounceToTrash
              && hIdx === ownerIdx
              && (!pa.family || this._instanceFamilies(target).includes(pa.family)))
          || (action.type === 'bounce' && this._handReturnLocked(ownerIdx, target.cardId));
        // 批次40：回手/回牌庫先進待機（官方待機統一），誘發結算完才移動；
        // 待機中計數/輕減/常時效果保留，核心屆時回儲備。已待機者轉換。
        const dest40 = bounceToTrash ? 'trash'
          : action.type === 'bounce' ? 'hand'
          : action.type === 'topDeck' ? 'deckTop' : 'deckBottom';
        this._enterStandby(target, dest40, action.type);
        this._bumpEvent('bounced', ownerIdx, 1, target.cardId);
        logEffect({ target: target.cardId });
        this._fireEffects(ownerIdx, target, ['leaveField'],
          { destroyed: true, leaveKind: action.type });
        if (!this._inCombat) this._sweepStandby();
        break;
      }
      case 'combatLock':
        target.combatLockTurn = this.turnCounter;
        target.combatLockAttack = !!action.cannotAttack;
        target.combatLockBlock = !!action.cannotBlock;
        logEffect({ target: target.cardId });
        break;
      case 'coreToOwnSpirit': {
        let gainN = this._coreGainLocked(playerIdx)
          ? 0 : this._coreGainCount(playerIdx, sourceInst, action);
        gainN = this._coreGainCapApply(playerIdx, gainN, 'field', target);
        // 批次15：核心上限/自身放置封鎖
        gainN = Math.min(gainN, Math.max(0, this._coreCapFor(target) - target.cores.length));
        if (sourceInst !== target && this._allClauses(target).some(({ clause: tc }) =>
          tc.actions.some((a) => a.type === 'corePlaceLock'))) gainN = 0;
        for (let i = 0; i < gainN; i++) target.cores.push(1);
        if (gainN > 0) this._exhaustOnCoreMove(ownerIdx, target);
        this._bumpEvent('corePlaced', playerIdx, gainN);
        logEffect({ target: target.cardId, count: gainN });
        break;
      }
      case 'coreRemove': {
        let keep = action.keepCores || 0;
        // 批次11：保留數量動態判定（1つ下のLvコスト／このスピリットと同じ数）
        if (action.keepLvMinusOne) {
          const lvls = (this.db.getCard(target.cardId).bpLevels || [])
            .filter((l) => l.lv < this.levelOf(target))
            .sort((a, b) => b.lv - a.lv);
          keep = Math.max(keep, lvls[0]
            ? this._lvCostFor(target, lvls[0].lv, lvls[0].cores) : 0);
        }
        if (action.keepSameAsSource && sourceInst) {
          keep = Math.max(keep, sourceInst.cores.length);
        }
        // 核心下限：自身條款 + 自己場上全體條款；minCores=-1 表示最低Lv核心數
        // 批次15：scope 判定（self=持有者自身/own=持有者方/both=雙方）
        for (let holderIdx = 0; holderIdx < 2; holderIdx++) {
          for (const inst of this._p(holderIdx).field) {
            for (const { clause: tc } of this._allClauses(inst)) {
              for (const a of tc.actions) {
                if (a.type !== 'coreProtection') continue;
                const scope = a.scope || (inst === target ? 'self' : 'own');
                const applies = scope === 'self' ? inst === target
                  : scope === 'own' ? holderIdx === ownerIdx
                    : scope === 'opponent' ? holderIdx !== ownerIdx
                      : true;
                if (!applies) continue;
                const min = a.minCores === -1
                  ? this._minCoresRequired(this.db.getCard(target.cardId), target)
                  : a.minCores === -2 ? target.cores.length : a.minCores;
                keep = Math.max(keep, min);
              }
            }
          }
        }
        // 批次15：動態移除數量（自身Lv/每體/每關鍵字）
        let removeCount = action.count;
        // 批次16：破棄枚數分/召喚費用分/下級Lv/魂核心移除
        if (action.perMill) {
          removeCount = this._eventCounts?.milled?.[playerIdx] || 1;
        }
        if (action.perSummonedCost) {
          const summoned = this._eventCards?.summoned?.[oppIdx] || [];
          removeCount = summoned.length
            ? this.db.getCard(summoned[summoned.length - 1]).cost : 1;
        }
        if (action.toLowerLv) {
          const lvls = (this.db.getCard(target.cardId).bpLevels || [])
            .filter((l) => l.lv < this.levelOf(target))
            .sort((a, b) => b.lv - a.lv);
          keep = Math.max(keep, lvls[0]
            ? this._lvCostFor(target, lvls[0].lv, lvls[0].cores) : 0);
        }
        if (action.soulCore && target.soulCore) {
          target.soulCore = false;
          this._setSoulCoreLocation(owner, 'reserve');
          removeCount = Math.max(removeCount, 1);
        }
        if (action.countFromSourceLv && sourceInst) {
          removeCount = this.levelOf(sourceInst);
        } else if (action.perText) {
          removeCount = this._coreGainCount(playerIdx, sourceInst,
            { count: 1, perText: action.perText });
        } else if (action.perKeyword) {
          removeCount = (action.count || 1) * p.field.filter((c) =>
            this._instanceKeywords(c).includes(action.perKeyword)).length;
        }
        const removed = Math.min(removeCount, Math.max(0, target.cores.length - keep));
        target.cores.splice(0, removed);
        if (action.to === 'trash') owner.coreTrash += removed;
        else if (action.to === 'void') { /* 核心回虛空 */ }
        else this._placeReturnedCores(ownerIdx, removed, 'reserve');
        if (removed > 0) {
          this._bumpEvent('coreRemoved', ownerIdx, removed, target.cardId);
          this._exhaustOnCoreMove(ownerIdx, target);
        }
        logEffect({ target: target.cardId, count: removed });
        this._vanishIfBelowMinLevel(ownerIdx, target.uid);
        break;
      }
      case 'costUpNamed': {
        // 批次15：指定對象本回合費用修正
        target.costModifierTurn = this.turnCounter;
        target.costModifierAmount = (target.costModifierTurn === this.turnCounter
          ? (target.costModifierAmount || 0) : 0) + (action.amount || 0);
        logEffect({ target: target.cardId, amount: action.amount });
        break;
      }
      case 'bpModify': {
        // 批次16：動態BP修正（疲労究極BP合計/シンボル1つにつき）
        let amount16 = action.amount;
        if (action.perExhaustedUltimateBp) {
          amount16 = p.field
            .filter((c) => c.exhausted
              && this.db.getCard(c.cardId).type === 'ultimate')
            .reduce((sum, c) => sum + this.effectiveBp(c), 0);
        }
        if (action.perSymbol) {
          amount16 = action.amount * this.instanceSymbolCount(target);
        }
        target.bpModifiers = target.bpModifiers || [];
        target.bpModifiers.push({ amount: amount16, expiresTurn: this.turnCounter });
        logEffect({ target: target.cardId, amount: amount16 });
        if (amount16 < 0 && this.effectiveBp(target) <= 0) this._destroy(ownerIdx, target.uid, 'effect', { byOpponent: playerIdx !== ownerIdx });
        break;
      }
      case 'bpSet': {
        // 批次16：指定スピリットのBPと同じにする
        const setBp = action.sameAsDesignated
          ? Math.max(...[...p.field, ...opp.field]
              .filter((c) => c !== target)
              .map((c) => this.effectiveBp(c)), this.effectiveBp(target))
          : action.bp;
        const delta = setBp - this.effectiveBp(target);
        target.bpModifiers = target.bpModifiers || [];
        target.bpModifiers.push({ amount: delta, expiresTurn: this.turnCounter });
        logEffect({ target: target.cardId, amount: delta });
        if (this.effectiveBp(target) <= 0) this._destroy(ownerIdx, target.uid, 'effect', { byOpponent: playerIdx !== ownerIdx });
        break;
      }
      case 'coreFromTrash':
      case 'coreFromReserve': {
        const pool = action.type === 'coreFromTrash' ? 'coreTrash' : 'reserve';
        // 批次16：ブレイヴ1つにつきコアN個
        const wantCount = action.perBrave
          ? (action.count || 1) * p.field.reduce((sum, c) =>
              sum + (c.bravedWith?.length || 0), 0)
          : action.count;
        let moved = Math.min(wantCount, p[pool]);
        // 批次15：核心上限/自身放置封鎖
        moved = Math.min(moved, Math.max(0, this._coreCapFor(target) - target.cores.length));
        if (sourceInst !== target && this._allClauses(target).some(({ clause: tc }) =>
          tc.actions.some((a) => a.type === 'corePlaceLock'))) moved = 0;
        p[pool] -= moved;
        for (let i = 0; i < moved; i++) target.cores.push(1);
        // 批次11：魂核心移動（トラッシュ/リザーブのソウルコアを置く）
        if (action.soulCore && moved > 0 && !target.soulCore) {
          target.soulCore = true;
          this._setSoulCoreLocation(p, target.uid);
        }
        this._bumpEvent('corePlaced', playerIdx, moved);
        logEffect({ target: target.cardId, count: moved });
        break;
      }
      case 'forcedAttack':
        target.forcedAttackTurn = this.turnCounter;
        logEffect({ target: target.cardId });
        break;
      case 'effectLoss':
        target.effectsLostTurn = this.turnCounter;
        logEffect({ target: target.cardId });
        break;
      case 'lifeBlockTarget': // 批次8：指定對象本回合不能減生命
        target.lifeBlockTurn = this.turnCounter;
        logEffect({ target: target.cardId });
        break;
      case 'symbolSet':
        target.symbolSetOverride = action.count;
        target.symbolSetTurn = this.turnCounter;
        logEffect({ target: target.cardId, count: action.count });
        break;
      case 'unblockable':
        target.unblockableTurn = this.turnCounter;
        logEffect({ target: target.cardId });
        break;
      default:
        break;
    }
  }

  // 困難 AI 的效果目標評分：分數越高越優先被選中。
  // 對對手的效果挑威脅最高（BP＋符號＋費用＋復甦狀態＋合體/煌臨），
  // 且避開有保護的目標；對自己的強化挑戰鬥中/最能打的；
  // 破壞/棄掉自己的卡挑損失最小的。
  _aiCandidateScore(playerIdx, action, candidate) {
    const card = this.db.getCard(candidate.cardId);
    if (candidate.zone) {
      // 手牌/棄卻區候選：回收/免費召喚挑價值最高的；棄自己的手牌挑最便宜的
      const value = (card.bp || 0) / 1000 + (card.cost || 0) * 0.6
        + this.symbolCount(card) * 1.2;
      return action.type === 'discardOwnHand' ? -value : value;
    }
    const ownerIdx = candidate.ownerIdx ?? (action.side === 'opponent'
      ? this.opponentIndex(playerIdx) : playerIdx);
    const inst = this._p(ownerIdx).field.find((c) => c.uid === candidate.uid);
    if (!inst) return -999;
    const bp = this.effectiveBp(inst);
    let threat = bp / 1000
      + this.instanceSymbolCount(inst) * 1.5
      + (card.cost || 0) * 0.4
      + (inst.exhausted ? 0 : 1.0) // 復甦狀態能攻擊/攔截，威脅較高
      + (inst.bravedWith?.length || 0) * 2
      + ((inst.kourinStack?.length || 1) > 1 ? 1 : 0)
      + (this.hasClash(inst) ? 1.2 : 0);
    const pa = this.pendingAttack;
    const isCombatant = !!pa && (pa.attackerUid === inst.uid || pa.blockerUid === inst.uid);
    switch (action.type) {
      case 'destroy':
      case 'bounce':
      case 'bottomDeck':
      case 'topDeck':
        if (action.side === 'own') return -threat; // 破壞自己挑損失最小
        if (this._hasProtection(inst)) return -100; // 有保護，打了也沒用
        return threat + (isCombatant ? 4 : 0);
      case 'exhaust':
        return threat + (inst.exhausted ? -50 : 0);
      case 'refresh':
        return threat + (inst.exhausted ? 2 : -50);
      case 'bpModify':
        if (action.amount > 0) {
          // 強化自己：優先戰鬥中的卡，其次最強的攻擊者
          return threat + (isCombatant ? 10 : 0);
        }
        // 弱化對手：優先戰鬥中的卡；能直接弱到 BP<=0 破壞的更優先
        return threat + (isCombatant ? 10 : 0) + (bp + action.amount <= 0 ? 5 : 0);
      case 'coreRemove': {
        // 移除核心後會低於最低 Lv 消滅的目標最優先
        const vanishes = inst.cores.length - (action.count || 1) < this._minCoresRequired(card);
        return threat + (vanishes ? 8 : 0) + (isCombatant ? 4 : 0);
      }
      case 'unblockable':
        // 不可攔截給符號多、復甦狀態的攻擊者
        return this.instanceSymbolCount(inst) * 3 + bp / 1000 + (inst.exhausted ? -50 : 0);
      case 'bpSet':
        return threat + (isCombatant ? 10 : 0) + (action.bp < bp ? 5 : 0);
      case 'combatLock':
        return threat + (inst.exhausted ? -20 : 0);
      case 'forcedAttack':
        // 強制攻擊挑最弱的對手精靈（逼它送死/疲勞）
        return -threat + (inst.exhausted ? -50 : 0);
      case 'effectLoss':
        return threat + (isCombatant ? 4 : 0);
      case 'symbolSet':
        return threat + (isCombatant ? 6 : 0);
      case 'coreFromTrash':
      case 'coreFromReserve':
      case 'coreToOwnSpirit': {
        // 貼核心給差一點就升級、或戰鬥中的卡
        let bonus = isCombatant ? 4 : 0;
        if (Array.isArray(card.bpLevels)) {
          const next = card.bpLevels.find((l) => l.cores > inst.cores.length);
          if (next && next.cores - inst.cores.length <= (action.count || 1)) bonus += 5;
        }
        return threat + bonus;
      }
      default:
        return threat;
    }
  }

  _resolveAction(playerIdx, sourceInst, clause, action, context = {}) {
    const p = this._p(playerIdx);
    const oppIdx = this.opponentIndex(playerIdx);
    const opp = this._p(oppIdx);
    const logEffect = (extra = {}) => this._pushEffectLog({
      type: 'effect', player: playerIdx, cardId: sourceInst?.cardId,
      trigger: clause.trigger, action: action.type,
    }, extra, action.side === 'opponent' ? oppIdx : (action.side === 'own' || action.side === 'self' ? playerIdx : null)); // 批次70 side 消歧

    // 自身免費召喚（爆發條款已在 activateBurst 過濾，這裡處理其他來源）
    if (action.type === 'summonFree' && action.from === 'self') {
      if (sourceInst && !p.field.includes(sourceInst)) {
        const card = this.db.getCard(sourceInst.cardId);
        if (['spirit', 'ultimate', 'brave', 'nexus'].includes(card.type)) {
          const ti = p.cardTrash.indexOf(sourceInst.cardId);
          if (ti !== -1) p.cardTrash.splice(ti, 1);
          const instance = { uid: nextUid(), cardId: sourceInst.cardId, cores: [], summonedTurn: this.turnNumber, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, summonedByEffect: true, summonedFrom: 'trash', summonedStep: this.currentStep, kourinStack: [sourceInst.cardId] };
          const placed = Math.min(this._minCoresRequired(card), p.reserve);
          this.spendReserve(p, placed, { target: instance });
          for (let i = 0; i < placed; i++) instance.cores.push(1);
          p.field.push(instance);
          logEffect({ target: sourceInst.cardId });
          this._bumpEvent('summoned', playerIdx, 1, sourceInst.cardId);
          this._fireEffects(playerIdx, instance, ['summon', 'summonOrKourin']);
        }
      }
      return undefined;
    }

    // 批次5：強化條款套用到自己對應效果（BP破壞上限/疲勞體數/破棄枚數/核心除去）
    if (['destroy', 'exhaust', 'mill', 'coreRemove', 'search', 'bpModify', 'discardOwnHand'].includes(action.type)) {
      let bonus = 0;
      let targetAll = false;
      // 棄卻區中「トラッシュにある間…上限を+N」強化條款
      for (const trashId of p.cardTrash) {
        for (const ec of parseCardEffects(this.db.getCard(trashId))) {
          if (!/トラッシュにある間/.test(ec.body)) continue;
          for (const a of ec.actions) {
            if (a.type === 'enhance' && a.kind === action.type) bonus += a.amount;
          }
        }
      }
      for (const inst of p.field) {
        for (const { clause: ec } of this._allClauses(inst)) {
          if (!this._clauseLvActive(ec, inst)) continue;
          for (const a of ec.actions) {
            if (a.type === 'enhance' && (a.kind === action.type
                || (a.kind === 'open' && action.type === 'search'))) {
              bonus += a.amount;
              if (a.targetAll) targetAll = true;
            }
          }
        }
      }
      if (bonus !== 0 || targetAll) {
        action = { ...action };
        if (targetAll) action.all = true;
        if (action.type === 'destroy' && action.bpMax != null) action.bpMax += bonus;
        else if (action.type === 'search') action.openCount = (action.openCount || 1) + bonus;
        else if (action.type === 'mill') action.count = Math.max(0, (action.count || 1) + bonus);
        else if (action.type === 'coreRemove') action.count = Math.max(0, (action.count || 1) + bonus);
        else if (action.type === 'exhaust' && !action.all) action.count = Math.max(0, (action.count || 1) + bonus);
        else if (action.type === 'bpModify' && action.amount < 0) action.amount -= bonus;
        else if (action.type === 'discardOwnHand') {
          action.count = Math.max(0, (action.count || 1) + bonus);
        }
      }
    }

    // 批次16：文本置換（枚數差套用到抽牌/破棄/搜尋/棄牌；「1枚」を
    // 「すべて」に targetAll 套用到指定對象效果）
    {
      const delta16 = this._textReplaceDelta(playerIdx);
      const targetAll16 = this._scanFieldActions('textReplace')
        .some(({ idx, action }) => idx === playerIdx && action.targetAll);
      if (delta16 && ['draw', 'mill', 'search', 'discardOpponentHand',
        'discardOwnHand'].includes(action.type)) {
        action = { ...action };
        if (action.type === 'search') {
          action.openCount = Math.max(1, (action.openCount || 1) + delta16);
        } else {
          action.count = Math.max(0, (action.count || 1) + delta16);
        }
      }
      if (targetAll16 && Game.CHOICE_ACTIONS.includes(action.type)
          && action.side === 'opponent' && !action.all) {
        action = { ...action, all: true };
      }
    }

    // 核心搬移到儲備/生命/棄核不需選目標，直接結算
    if ((action.type === 'coreFromTrash' || action.type === 'coreFromReserve') && action.dest !== 'field') {
      const pool = action.type === 'coreFromTrash' ? 'coreTrash' : 'reserve';
      const moved = Math.min(action.count, p[pool]);
      p[pool] -= moved;
      if (action.dest === 'reserve') {
        p.reserve += moved;
        if (action.soulCore && moved > 0) this._setSoulCoreLocation(p, 'reserve');
      }
      else if (action.dest === 'life') { p.life += moved; if (moved) this._bumpEvent('lifeGained', playerIdx, moved); }
      else if (action.dest === 'trash') p.coreTrash += moved;
      logEffect({ count: moved });
      return undefined;
    }

    // 批次29/30：search 同條款 co-action 避免重複結算。
    // 「残りはデッキの下に戻す」被解析成 bottomDeck(own)（此型 306 條款），
    // 那是未選開啟卡的去向、不是把自己場上精靈回牌庫底；未選卡已由
    // _resolveSearch 的 leftover 處理（人類），AI 維持未選卡不動。
    // 同理：開啟卡召喚/配置被解析成 summonFree/deployFree、未選卡入手
    // 被解析成 trashToHand、未選卡除外被解析成 exileTrash 時，search
    // 本身已依 destination/leftover 結算，這些 co-action 直接略過。
    {
      const searchAction = clause?.actions?.find((a) => a.type === 'search');
      // 除外區來源句被解析器同時產出 search（手札に加える）時，
      // 真正來源是除外區，search 略過避免從牌庫誤拿。
      if (action.type === 'search' && clause
          && /除外されている/.test(clause.body || '')
          && clause.actions.some((a) => a.from === 'exile')) {
        return undefined;
      }
      if (searchAction && action.type !== 'search') {
        const plan = this._searchPlan(clause, searchAction);
        const body = clause.body || '';
        const dests = plan.destinations || [plan.destination];
        if ((action.type === 'bottomDeck' || action.type === 'topDeck')
            && action.side === 'own'
            && /残りは[^。]*デッキの[上下]|残ったカードは[^。]*デッキの[上下]|オープンしたカードは[^。]*デッキの[上下]|それ以外は[^。]*デッキの[上下]/.test(body)) {
          return undefined;
        }
        if (['summonFree', 'deployFree', 'summonPaid'].includes(action.type)
            && action.from !== 'self'
            && dests.some((d) => ['summon', 'deploy', 'summonOrDeploy'].includes(d))
            && /(?:その中|オープンしたカード)[^。]*(?:召喚|配置)/.test(body)) {
          return undefined;
        }
        if (action.type === 'trashToHand' && plan.leftover === 'hand'
            && /残ったカードは手札に加える/.test(body)) {
          return undefined;
        }
        if (action.type === 'exileTrash' && plan.leftover === 'exile'
            && /残ったカードは[^。]*ゲームから除外/.test(body)) {
          return undefined;
        }
      }
    }

    // 需要選目標的動作：人類玩家先暫停等選擇，AI／無選擇餘地時自動挑
    if (Game.CHOICE_ACTIONS.includes(action.type) && action.side !== 'self'
        && !(action.type === 'symbolSet' && action.scope === 'opponentAll')
        && !(action.type === 'costUpNamed' && !action.targeted)) {
      if (this._maybePauseForChoice(playerIdx, sourceInst, clause, action)) return 'pending';
      const candidates = this._choiceCandidates(playerIdx, sourceInst, action);
      const aiDifficulty = this.aiDifficulties?.[playerIdx];
      let sorted;
      if (aiDifficulty === 'hard') {
        // 困難 AI：依威脅度/收益挑目標（見 _aiCandidateScore）
        sorted = [...candidates].sort((a, b) =>
          this._aiCandidateScore(playerIdx, action, b) - this._aiCandidateScore(playerIdx, action, a));
      } else if (aiDifficulty === 'easy' && this.rng() < 0.6) {
        // 簡單 AI：多半隨機挑目標（次優），其餘時候維持原本挑法
        sorted = shuffle(candidates, this.rng);
      } else {
        // 普通 AI／真人全體效果／線上：原行為——挑 BP 最高（破壞自己時挑最低）
        sorted = [...candidates].sort((a, b) => {
          const bpA = a.bp ?? this.db.getCard(a.cardId).cost * 1000;
          const bpB = b.bp ?? this.db.getCard(b.cardId).cost * 1000;
          return bpB - bpA;
        });
        if (action.side === 'own' && action.type === 'destroy') sorted.reverse();
        // 批次30：除外自己棄牌區自動挑費用最低（保留回收價值高的卡）；
        // 除外對手棄牌區維持費用最高（斷對手回收）。
        if (action.type === 'exileTrash' && action.side !== 'opponent') sorted.reverse();
      }
      const valueCountTypes = ['coreRemove', 'coreToOwnSpirit', 'coreFromTrash', 'coreFromReserve', 'symbolSet'];
      const picks = sorted.slice(0, (action.all || action.each)
        ? sorted.length : (action.targets || (valueCountTypes.includes(action.type) ? 1 : action.count || 1)));
      for (const pick of picks) this._applyOneTarget(playerIdx, sourceInst, clause, action, pick);
      return undefined;
    }

    switch (action.type) {
      case 'destroy':
        if (action.side === 'self' && sourceInst && p.field.includes(sourceInst)) {
          logEffect({ target: sourceInst.cardId });
          this._destroy(playerIdx, sourceInst.uid, 'effect', { byOpponent: false });
        }
        break;
      case 'draw': {
        // 批次11：Lvと同じ枚数ドロー
        const drawN = action.perLv
          ? (sourceInst ? this.levelOf(sourceInst) : 1) : (action.count || 1);
        this._drawCard(playerIdx, drawN);
        logEffect({ count: drawN });
        break;
      }
      case 'drawEqualOpponent': { // 批次8：依對手手牌張數抽牌
        const drawN = action.toOpponentHand
          ? Math.max(0, opp.hand.length - p.hand.length) : opp.hand.length;
        this._drawCard(playerIdx, drawN);
        logEffect({ count: drawN });
        break;
      }
      case 'deckRearrange': { // 批次11：デッキ上N枚を見て上/下に戻す（最良を上に）
        const topN = p.deck.splice(0, Math.min(action.count || 1, p.deck.length));
        topN.sort((a, b) => this.db.getCard(b).cost - this.db.getCard(a).cost);
        if (topN.length) p.deck.unshift(topN.shift());
        p.deck.push(...topN);
        logEffect({ count: action.count || 1 });
        break;
      }
      case 'endMainStep': // 批次11：相手のメインステップを終了させる
        if (['main', 'main2'].includes(this.currentStep)
            && (!action.opponentOnly || playerIdx !== this.activePlayerIndex)) {
          this._mainStepEndedTurn = this.turnCounter;
        }
        logEffect({});
        break;
      case 'combatPayRestriction': // 批次8：爆發/魔法結算型付費限制（本回合）
        if (clause.kind === 'burst' || clause.kind === 'magicMain' || clause.kind === 'magicFlash') {
          this._combatPayTurn = {
            turn: this.turnCounter, ownerIdx: playerIdx,
            mode: action.mode, count: action.count,
            payFrom: action.payFrom, to: action.to,
          };
          logEffect({ mode: action.mode, count: action.count });
        }
        break;
      case 'bpSwapBattle': { // 批次8：戰鬥中雙方 BP 入れ替え
        const pa = this.pendingAttack;
        if (pa?.blockerUid) {
          const atk = this._p(this.activePlayerIndex).field.find((c) => c.uid === pa.attackerUid);
          const blk = this._p(this.opponentIndex(this.activePlayerIndex)).field
            .find((c) => c.uid === pa.blockerUid);
          if (atk && blk) {
            const atkBp = this.effectiveBp(atk), blkBp = this.effectiveBp(blk);
            atk.bpModifiers = [...(atk.bpModifiers || []),
              { amount: blkBp - atkBp, expiresTurn: this.turnCounter }];
            blk.bpModifiers = [...(blk.bpModifiers || []),
              { amount: atkBp - blkBp, expiresTurn: this.turnCounter }];
            logEffect({});
          }
        }
        break;
      }
      case 'coreSwapOpponent': { // 批次8：指定對手2體核心入れ替え（自動挑核心最多2體）
        const pool = [...opp.field]
          .filter((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type))
          .sort((a, b) => b.cores.length - a.cores.length).slice(0, 2);
        if (pool.length === 2) {
          [pool[0].cores, pool[1].cores] = [pool[1].cores, pool[0].cores];
          logEffect({});
          this._vanishIfBelowMinLevel(oppIdx, pool[0].uid);
          this._vanishIfBelowMinLevel(oppIdx, pool[1].uid);
        }
        break;
      }
      case 'swapWithHand': { // 批次8：自身與手牌符合條件卡同じ状態で入れ替え
        if (sourceInst && !sourceInst.isClone && p.field.includes(sourceInst)) {
          const findIn = (zone) => zone.findIndex((id) => {
            const c = this.db.getCard(id);
            return ['spirit', 'ultimate', 'brave'].includes(c.type)
              && (!action.nameContains || c.name.includes(action.nameContains))
              && (!action.name || c.name.includes(action.name))
              && (!action.family || (c.family || []).includes(action.family))
              && this._matchesSpec({ cardId: id, cores: [] }, action);
          });
          let zone = p.hand, hi = findIn(zone);
          if (hi === -1 && action.fromTrashOrHand) { zone = p.cardTrash; hi = findIn(zone); }
          if (hi !== -1) {
            const [newId] = zone.splice(hi, 1);
            const idx = p.field.indexOf(sourceInst);
            const instance = {
              uid: nextUid(), cardId: newId, cores: [...sourceInst.cores],
              summonedTurn: this.turnNumber, exhausted: sourceInst.exhausted,
              blockedThisTurn: sourceInst.blockedThisTurn,
              attackedThisTurn: sourceInst.attackedThisTurn,
              awakened: false, kourinStack: [newId], summonedByEffect: true,
            };
            if (sourceInst.soulCore) instance.soulCore = true;
            p.field.splice(idx, 1, instance);
            p.hand.push(sourceInst.cardId);
            this._bumpEvent('swapped', playerIdx, 1, newId);
            this._bumpEvent('placed', playerIdx, 1, newId);
            logEffect({ target: newId });
            this._fireEffects(playerIdx, instance, ['summon', 'summonOrKourin']);
            // 批次18A：入替再發揮註記（この効果は〜入れ替わったときにも
            // 発揮する）同卡主條款在入替時觸發一次
            const swapClauses = parseCardEffects(this.db.getCard(newId));
            if (swapClauses.some((c) => c.actions.some((a) => a.type === 'retriggerOnSwap'))) {
              for (const c of swapClauses) {
                if (c.actions.length
                    && !c.actions.some((a) => a.type === 'retriggerOnSwap')
                    && ['attack', 'attackOrBlock', 'summon'].includes(c.trigger)) {
                  this._enqueueClause(playerIdx, instance, c);
                }
              }
            }
          }
        }
        break;
      }
      case 'exhaust':
      case 'refresh':
        if (sourceInst) {
          this._applyOneTarget(playerIdx, sourceInst, clause, action,
            { uid: sourceInst.uid, cardId: sourceInst.cardId, ownerIdx: playerIdx });
        }
        break;
      case 'coreToReserve': {
        // 批次10b：相手のコア増益轉向持有者精靈
        // 批次16：轉向目的地（自身/生命/對手儲備神託）
        let redirect = null, redirectDest = 'self';
        for (const inst of opp.field) {
          for (const { clause: c } of this._allClauses(inst)) {
            if (!this._clauseLvActive(c, inst)) continue;
            for (const a of c.actions) {
              if (a.type !== 'coreGainRedirect') continue;
              if (!this._conditionMet(c, oppIdx, inst)) continue;
              redirect = inst;
              redirectDest = a.dest || 'self';
            }
          }
        }
        let gainN = this._coreGainLocked(playerIdx)
          ? 0 : this._coreGainCount(playerIdx, sourceInst, action);
        // 批次15：自身核心每1個增益1個
        if (action.perSourceCore && sourceInst) {
          gainN = this._coreGainLocked(playerIdx) ? 0 : sourceInst.cores.length;
        }
        // 批次16：シンボルと同じ数のコア
        if (action.perSymbol && sourceInst) {
          gainN = this._coreGainLocked(playerIdx)
            ? 0 : this.instanceSymbolCount(sourceInst);
        }
        gainN = this._coreGainCapApply(playerIdx, gainN);
        if (redirect) {
          if (redirectDest === 'life') {
            opp.life += gainN;
            this._bumpEvent('lifeGained', oppIdx, gainN);
          } else if (redirectDest === 'oppReserveOracle') {
            const fromOpp = Math.min(gainN, opp.reserve);
            this.spendReserve(opp, fromOpp, { to: 'transfer' });
            p.reserve += fromOpp;
            gainN = fromOpp;
          } else {
            for (let i = 0; i < gainN; i++) redirect.cores.push(1);
            this._exhaustOnCoreMove(oppIdx, redirect);
          }
          this._bumpEvent('corePlaced', oppIdx, gainN, redirect.cardId);
          this._bumpEvent('coreGained', oppIdx, gainN, redirect.cardId);
          logEffect({ target: redirect.cardId, count: gainN, redirected: true });
          break;
        }
        p.reserve += gainN;
        this._bumpEvent('corePlaced', playerIdx, gainN);
        this._bumpEvent('coreGained', playerIdx, gainN);
        logEffect({ count: gainN });
        break;
      }
      case 'coreToSelf':
        if (sourceInst) {
          let gainN = this._coreGainLocked(playerIdx)
            ? 0 : this._coreGainCount(playerIdx, sourceInst, action);
          gainN = this._coreGainCapApply(playerIdx, gainN,
            /神託/.test(clause.body) ? 'oracle' : 'field', sourceInst);
          gainN = Math.min(gainN,
            Math.max(0, this._coreCapFor(sourceInst) - sourceInst.cores.length));
          for (let i = 0; i < gainN; i++) sourceInst.cores.push(1);
          this._bumpEvent('corePlaced', playerIdx, gainN, sourceInst.cardId);
          this._bumpEvent('coreGained', playerIdx, gainN, sourceInst.cardId);
          logEffect({ count: gainN });
        }
        break;
      case 'coreToLife': {
        // 批次10：ライフ増減できない封鎖
        const lifeLocked = this.players.some((pl, plIdx) => pl.field.some((inst) =>
          this._allClauses(inst).some(({ clause: c }) =>
            c.actions.some((a) => a.type === 'lifeChangeLock'
              && (a.both || plIdx === playerIdx)))));
        if (lifeLocked) { logEffect({ count: 0, blockedByProtection: true }); break; }
        const gainLife = (n) => {
          p.life += n;
          if (n > 0) this._bumpEvent('lifeGained', playerIdx, n);
          logEffect({ count: n });
        };
        if (action.soulCore && sourceInst?.soulCore) {
          sourceInst.soulCore = false;
          this._setSoulCoreLocation(p, 'life');
          gainLife(1);
          break;
        }
        if (action.soulSwap) { logEffect({ count: 0 }); break; }
        if (action.toTotal != null) {
          gainLife(Math.max(0, action.toTotal - p.life));
          break;
        }
        if (action.fromTrash) {
          const moved = Math.min(action.count, p.coreTrash);
          p.coreTrash -= moved;
          gainLife(moved);
          break;
        }
        gainLife(this._coreGainLocked(playerIdx, 'life')
          ? 0 : this._coreGainCount(playerIdx, sourceInst, action));
        break;
      }
      case 'coreToTrash':
        p.coreTrash += action.count;
        logEffect({ count: action.count });
        break;
      case 'coreTrashReserve': {
        // 批次16：自分のリザーブを好きなだけトラッシュに置き、同じ数だけ相手も
        if (action.equalOwnReserve) {
          const ownMoved = p.reserve;
          this.spendReserve(p, ownMoved, { to: 'trash' });
          const removedEq = Math.min(ownMoved, opp.reserve);
          this.spendReserve(opp, removedEq, { to: 'trash' });
          logEffect({ count: removedEq });
          break;
        }
        const removed = Math.min(action.count, opp.reserve);
        this.spendReserve(opp, removed, { to: 'trash' });
        logEffect({ count: removed });
        break;
      }
      case 'bpModify':
        if (sourceInst) {
          this._applyOneTarget(playerIdx, sourceInst, clause, action,
            { uid: sourceInst.uid, cardId: sourceInst.cardId, ownerIdx: playerIdx });
        }
        break;
      case 'mill': {
        const target = action.side === 'opponent' ? opp : p;
        let millCap = Infinity;
        let protectedDeck = false;
        this.players.forEach((pl, plIdx) => pl.field.forEach((inst) => {
          for (const { clause: c } of this._allClauses(inst)) {
            for (const a of c.actions) {
              if (a.type !== 'millProtection') continue;
              if (!(a.side === 'both'
                || plIdx === (action.side === 'opponent' ? oppIdx : playerIdx))) continue;
              if (!this._conditionMet(c, plIdx, inst)) continue;
              // 批次11：ターンにN枚までしか破棄されない（上限型）
              if (a.perTurnCap != null) millCap = Math.min(millCap, a.perTurnCap);
              // 批次16：1度にN枚以上で破棄枚数をM枚にする
              else if (a.perEffectCap != null) millCap = Math.min(millCap, a.perEffectCap);
              else if (a.payReserveCores) { /* 下方付費判定 */ }
              else protectedDeck = true;
            }
          }
        }));
        if (protectedDeck) { logEffect({ count: 0, blockedByProtection: true }); break; }
        // 批次16：儲備核心支付才可破棄牌庫（millProtection payReserveCores）
        {
          let payDue = 0;
          this.players.forEach((pl, plIdx) => pl.field.forEach((inst) => {
            for (const { clause: c } of this._allClauses(inst)) {
              for (const a of c.actions) {
                if (a.type === 'millProtection' && a.payReserveCores
                    && plIdx === (action.side === 'opponent' ? oppIdx : playerIdx)
                    && this._conditionMet(c, plIdx, inst)) {
                  payDue = Math.max(payDue, a.payReserveCores);
                }
              }
            }
          }));
          if (payDue > 0) {
            if (p.reserve < payDue) {
              logEffect({ count: 0, blockedByProtection: true });
              break;
            }
            this.spendReserve(p, payDue, { to: 'trash' });
          }
        }
        let millN = action.count;
        // 批次16：手札增益枚數分破棄/開啟回牌庫卡破棄
        if (action.perOppHandAdded) {
          millN = this._eventCounts?.handAdded?.[oppIdx] || 1;
        }
        if (action.openedReturn) {
          const opened = this._lastOpenedCard?.[playerIdx];
          millN = opened && opened.turn === this.turnCounter ? 1 : 1;
        }
        // 批次15：動態破棄枚數（對手手牌/自身核心每1枚）
        if (action.perOppHand) millN = opp.hand.length;
        if (action.perSourceCore && sourceInst) millN = sourceInst.cores.length;
        if (millCap !== Infinity) {
          const targetIdx = action.side === 'opponent' ? oppIdx : playerIdx;
          this._milledTurnCount = this._milledTurnCount || {};
          const rec = this._milledTurnCount[targetIdx];
          const already = rec && rec.turn === this.turnCounter ? rec.count : 0;
          millN = Math.max(0, Math.min(millN, millCap - already));
          this._milledTurnCount[targetIdx] = { turn: this.turnCounter, count: already + millN };
        }
        const milled = target.deck.splice(0, millN);
        target.cardTrash.push(...milled);
        for (const id of milled) {
          this._bumpEvent('milled', action.side === 'opponent' ? oppIdx : playerIdx, 1, id);
        }
        if (milled.length) {
          this._lastOpenedCard = this._lastOpenedCard || {};
          this._lastOpenedCard[playerIdx] = { cardId: milled[0], turn: this.turnCounter };
        }
        logEffect({ count: milled.length });
        this._fireZoneCardClauses(action.side === 'opponent' ? oppIdx : playerIdx, milled,
          /(?:このカード|このスピリットカード)[^。]{0,50}破棄されたとき|デッキからトラッシュに置かれたとき|ミラージュ効果でトラッシュに置かれたとき/,
          { milledCards: milled });
        break;
      }
      case 'search':
        // 批次29：人類玩家選牌暫停（kind:'search'），AI 自動挑（見 _resolveSearch）。
        return this._resolveSearch(playerIdx, sourceInst, clause, action);
      case 'discardOpponentHand': {
        if (this._handProtected(oppIdx)) { logEffect({ count: 0, blockedByProtection: true }); break; }
        // 批次10：手元破棄枚數依場上魔法/Brave數
        if (action.perFieldMagic) {
          action = { ...action, count: [...p.field, ...p.mirageZone]
            .filter((c) => this.db.getCard(c.cardId).type === 'magic').length };
        }
        if (action.perBrave) {
          const host = p.field.find((c) => c.bravedWith?.length);
          action = { ...action, count: host ? host.bravedWith.length : 0 };
        }
        // 批次30：對手是人類時由對手自己選棄（kind:'opponentDiscard'），
        // 對手 AI 維持下方自動棄法（困難 AI 棄最高費）。
        if (this._maybePauseForOpponentDiscard(playerIdx, sourceInst, clause, action)) {
          return 'pending';
        }
        let discarded;
        if (action.filterType) {
          discarded = [];
          for (let i = opp.hand.length - 1; i >= 0 && discarded.length < action.count; i--) {
            if (this.db.getCard(opp.hand[i]).type === action.filterType) {
              discarded.push(opp.hand.splice(i, 1)[0]);
            }
          }
        } else {
          // 困難 AI 棄對手費用最高的牌（最威脅）；其餘維持原行為
          if (this.aiDifficulties?.[playerIdx] === 'hard' && opp.hand.length > action.count) {
            const sorted = opp.hand.map((id, i) => ({ id, i, cost: this.db.getCard(id).cost }))
              .sort((a, b) => b.cost - a.cost).slice(0, action.count);
            const dropIdx = new Set(sorted.map((x) => x.i));
            discarded = sorted.map((x) => x.id);
            opp.hand = opp.hand.filter((_, i) => !dropIdx.has(i));
          } else {
            discarded = opp.hand.splice(0, action.count);
          }
        }
        const kept = discarded.filter((id) => this._discardReplacement(id));
        const trulyDiscarded = discarded.filter((id) => !this._discardReplacement(id));
        // 手元以手牌近似：破棄置換卡留在手牌
        opp.hand.push(...kept);
        opp.cardTrash.push(...trulyDiscarded);
        for (const id of trulyDiscarded) this._bumpEvent('milled', oppIdx, 1, id);
        logEffect({ count: trulyDiscarded.length, kept: kept.length });
        this._fireZoneCardClauses(oppIdx, trulyDiscarded,
          /(?:このカード|このスピリットカード)[^。]{0,50}破棄されたとき/,
          { milledCards: trulyDiscarded });
        break;
      }
      case 'unblockable':
      case 'clash':
        if (sourceInst) {
          if (action.type === 'clash') sourceInst.clash = true;
          else sourceInst.unblockableTurn = this.turnCounter;
          logEffect({});
        }
        break;
      case 'symbolAdd':
        // 批次16：系統全體符號追加（靜態掃描亦處理，結算時寫入旗標）
        if (action.scope === 'ownFamilyAll') {
          for (const c of p.field) {
            if (action.family
                && this._instanceFamilies(c).includes(action.family)) {
              c.symbolBonus = (c.symbolBonus || 0)
                + (action.perSourceSymbol && sourceInst
                  ? this.symbolCount(this.db.getCard(sourceInst.cardId))
                  : (action.count || 1));
            }
          }
          logEffect({ count: action.count });
        } else if (action.scope === 'ownAll') {
          for (const c of p.field) {
            if (Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)) {
              c.symbolBonus = (c.symbolBonus || 0) + action.count;
            }
          }
          logEffect({ count: action.count });
        } else if (sourceInst) {
          sourceInst.symbolBonus = (sourceInst.symbolBonus || 0) + action.count;
          logEffect({ count: action.count });
        }
        break;
      case 'counterAdd': {
        // 批次10b：計數增減封鎖時不增加
        const counterLocked = opp.field.some((inst) =>
          this._allClauses(inst).some(({ clause: c }) =>
            c.actions.some((a) => a.type === 'counterTreat')
            && this._conditionMet(c, oppIdx, inst)));
        if (counterLocked) { logEffect({ count: 0, blockedByProtection: true }); break; }
        p.counter = (p.counter || 0) + action.count;
        this._bumpEvent('counterIncreased', playerIdx, action.count, sourceInst?.cardId);
        logEffect({ count: action.count });
        // 計數達標的設置爆發可即時發動，提示呼叫端
        {
          const uids = p.burstZone.filter((b) =>
            parseCardEffects(this.db.getCard(b.cardId)).some((c) => {
              const cm = c.body.match(/カウントが増えたとき(\d+)以上/);
              return c.actions.some((a) => a.type === 'burstActivateSelf')
                && cm && (p.counter || 0) >= Number(cm[1]);
            })).map((b) => b.uid);
          if (uids.length) this.pendingBurstHint = this._stampBurst({  ownerIdx: playerIdx, uids  });
        }
        break;
      }
      case 'lifeDamage': {
        // 批次16：動態生命傷害（系統體數/符號數/階梯置換/魂核心）
        let wantDamage = action.count;
        if (action.perFamilyCount) {
          wantDamage = Math.min(action.cap ?? 99, p.field.filter((c) =>
            this._instanceFamilies(c).includes(action.perFamilyCount)).length);
        }
        if (action.perSourceSymbol && sourceInst) {
          wantDamage = this.instanceSymbolCount(sourceInst);
        }
        if (action.setToTier) {
          const targetLife = opp.life >= 7 ? 4 : opp.life >= 5 ? 3
            : opp.life === 4 ? 2 : opp.life;
          wantDamage = Math.max(0, opp.life - targetLife);
        }
        if (action.soulCore) wantDamage = 1;
        const lost = this._lifeDamageAllowed(oppIdx, Math.min(wantDamage, opp.life), sourceInst, false);
        opp.life -= lost;
        if (action.to === 'trash') opp.coreTrash += lost;
        else if (action.to === 'void') { /* 生命核心回虛空 */ }
        else this._placeReturnedCores(oppIdx, lost, 'life');
        this._recordLifeLost(oppIdx, lost);
        logEffect({ count: lost });
        this._checkGameEnd('life-zero'); // 批次38 即時統一判定（含同時歸零平手）
        break;
      }
      case 'summonToken': {
        const token = this.db.allCards().find((c) => c.token && c.name === action.name)
          || this.db.allCards().find((c) => c.name === action.name);
        if (token) {
          for (let i = 0; i < (action.count || 1); i++) {
            const instance = { uid: nextUid(), cardId: token.id, cores: [1], summonedTurn: this.turnNumber, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, summonedByEffect: true, kourinStack: [token.id] };
            p.field.push(instance);
            logEffect({ target: token.id });
            this._bumpEvent('summoned', playerIdx, 1, token.id);
            if (token.type === 'brave') this._bumpEvent('braveSummoned', playerIdx, 1, token.id);
            this._fireEffects(playerIdx, instance, ['summon', 'summonOrKourin']);
          }
        }
        break;
      }
      case 'designatedAttack':
        if (sourceInst) { sourceInst.designatedAttack = true; logEffect({}); }
        break;
      case 'setBurstHand': {
        const idx = p.hand.findIndex((id) =>
          parseCardEffects(this.db.getCard(id)).some((c) => c.kind === 'burst'));
        if (idx !== -1 && !p.burstZone.length) {
          const [cardId] = p.hand.splice(idx, 1);
          p.burstZone.push({ uid: nextUid(), cardId });
          this._bumpEvent('burstSet', playerIdx, 1, cardId);
          logEffect({ target: cardId });
        }
        break;
      }
      case 'destroyOpponentBurst': {
        // 批次10：内容を見て条件のとき破棄（費用/種類不符不破棄）
        let removed;
        if (action.costs || action.types) {
          removed = [];
          for (let i = opp.burstZone.length - 1; i >= 0
              && removed.length < (action.count || 1); i--) {
            if (this._burstProtected(oppIdx, opp.burstZone[i].cardId)) continue;
            const bc = this.db.getCard(opp.burstZone[i].cardId);
            if (action.costs && !action.costs.includes(bc.cost)) continue;
            if (action.types && !action.types.includes(bc.type)) continue;
            removed.push(opp.burstZone.splice(i, 1)[0]);
          }
        } else {
          removed = [];
          for (let i = opp.burstZone.length - 1; i >= 0
              && removed.length < (action.count || 1); i--) {
            if (this._burstProtected(oppIdx, opp.burstZone[i].cardId)) continue;
            removed.push(opp.burstZone.splice(i, 1)[0]);
          }
        }
        for (const b of removed) {
          // 批次5：被破棄時可即時發動的爆發改為發動而非進棄卻
          const canActivate = parseCardEffects(this.db.getCard(b.cardId)).some((c) =>
            c.actions.some((a) => a.type === 'burstActivateSelf') && /破棄されたとき/.test(c.body));
          if (canActivate) {
            opp.burstZone.push(b);
            try { this.activateBurst(oppIdx, b.uid, { fromEffect: true }); } catch { opp.cardTrash.push(b.cardId); }
          } else {
            opp.cardTrash.push(b.cardId);
            this._bumpEvent('milled', oppIdx, 1, b.cardId);
          }
        }
        logEffect({ count: removed.length });
        break;
      }
      case 'coreAwaken': {
        if (sourceInst) {
          let moved = 0;
          for (const c of p.field) {
            if (c === sourceInst) continue;
            const excess = Math.max(0, c.cores.length - 1);
            c.cores.splice(0, excess);
            moved += excess;
          }
          for (let i = 0; i < moved; i++) sourceInst.cores.push(1);
          logEffect({ count: moved });
        }
        break;
      }
      case 'animateNexus': {
        const nexus = p.field.find((c) => this.db.getCard(c.cardId).type === 'nexus' && !c.animated);
        if (nexus) { nexus.animated = true; logEffect({ target: nexus.cardId }); }
        break;
      }
      case 'freeMagicHand': {
        // 批次16：牌庫破棄至魔法即時發揮
        if (action.millUntilMagic) {
          const milled = [];
          let magicId = null;
          while (p.deck.length) {
            const id = p.deck.shift();
            if (this.db.getCard(id).type === 'magic') { magicId = id; break; }
            milled.push(id);
          }
          p.cardTrash.push(...milled);
          for (const id of milled) this._bumpEvent('milled', playerIdx, 1, id);
          if (magicId) {
            p.cardTrash.push(magicId);
            const pseudo = { uid: nextUid(), cardId: magicId, cores: [], exhausted: false, kourinStack: [magicId] };
            for (const clause of parseCardEffects(this.db.getCard(magicId))
                .filter((c) => c.kind === 'magicFlash')) {
              this._enqueueClause(playerIdx, pseudo, clause);
            }
            logEffect({ target: magicId, count: milled.length });
          }
          break;
        }
        // 批次9：顏色限定/棄卻區魔法如手牌使用
        // 批次16：具名/系統/メイン効果/自身メイン即時
        if (action.selfMain && sourceInst) {
          const pseudo = { uid: nextUid(), cardId: sourceInst.cardId, cores: [], exhausted: false, kourinStack: [sourceInst.cardId] };
          for (const clause of parseCardEffects(this.db.getCard(sourceInst.cardId))
              .filter((c) => c.kind === 'magicMain')) {
            this._enqueueClause(playerIdx, pseudo, clause);
          }
          logEffect({ target: sourceInst.cardId });
          break;
        }
        const zone = action.fromTrash ? p.cardTrash : p.hand;
        const idx = zone.findIndex((id) => {
          const c = this.db.getCard(id);
          if (action.color && !(c.colors || []).includes(action.color)) return false;
          if (action.name && !c.name.includes(action.name)) return false;
          if (action.family && !(c.family || []).includes(action.family)) return false;
          return c.type === 'magic'
            || parseCardEffects(c).some((cl) =>
              cl.actions.some((a) => a.type === 'magicTreat'));
        });
        if (idx !== -1) {
          const [cardId] = zone.splice(idx, 1);
          p.cardTrash.push(cardId);
          const pseudo = { uid: nextUid(), cardId, cores: [], exhausted: false, kourinStack: [cardId] };
          const kinds = action.main ? ['magicMain', 'magicFlash'] : ['magicFlash'];
          for (const clause of parseCardEffects(this.db.getCard(cardId))
              .filter((c) => kinds.includes(c.kind))) {
            this._enqueueClause(playerIdx, pseudo, clause);
          }
          this._lastMagicCard = { playerIdx, cardId, turn: this.turnCounter };
          logEffect({ target: cardId });
        }
        break;
      }
      case 'activateOwnBurst': {
        // 批次16：支付核心/費用、手牌/牌庫爆發即時發動
        if (action.payCores) {
          const pay = Math.min(action.payCores, p.reserve);
          this.spendReserve(p, pay, { to: 'trash' });
        }
        if (action.payCost) {
          const pay = Math.min(action.payCost, p.reserve);
          this.spendReserve(p, pay, { to: 'trash' });
        }
        if (action.fromHand) {
          // 批次16：手札のバーストすべて発動（count 99）も順に発動
          const want = action.count || 1;
          for (let n = 0; n < want; n++) {
            const idx = p.hand.findIndex((id) => {
              const c = this.db.getCard(id);
              if (action.magicOnly && c.type !== 'magic') return false;
              return parseCardEffects(c).some((cl) => cl.kind === 'burst');
            });
            if (idx === -1) break;
            const [cardId] = p.hand.splice(idx, 1);
            p.burstZone.push({ uid: nextUid(), cardId });
            try {
              this.activateBurst(playerIdx, p.burstZone[p.burstZone.length - 1].uid, { fromEffect: true });
            } catch { /* 結算中略過 */ }
            logEffect({ target: cardId });
          }
          break;
        }
        if (action.fromDeck) {
          const top = p.deck.splice(0, Math.min(3, p.deck.length));
          const idx = top.findIndex((id) =>
            parseCardEffects(this.db.getCard(id)).some((cl) => cl.kind === 'burst'));
          if (idx !== -1) {
            const [cardId] = top.splice(idx, 1);
            p.cardTrash.push(...top);
            p.burstZone.push({ uid: nextUid(), cardId });
            try {
              this.activateBurst(playerIdx, p.burstZone[p.burstZone.length - 1].uid, { fromEffect: true });
            } catch { /* 結算中略過 */ }
            logEffect({ target: cardId });
          } else {
            p.cardTrash.push(...top);
          }
          break;
        }
        {
          const want = action.count || 1;
          for (let n = 0; n < want && p.burstZone.length; n++) {
            try { this.activateBurst(playerIdx, p.burstZone[0].uid, { fromEffect: true }); } catch { break; }
            logEffect({});
          }
        }
        break;
      }
      case 'endAttackStep': {
        const locked = this.players.some((pl, plIdx) => pl.field.some((inst) =>
          this._allClauses(inst).some(({ clause: c }) =>
            this._clauseLvActive(c, inst)
            && c.actions.some((a) => a.type === 'attackStepLock')
            && this._conditionMet(c, plIdx, inst))));
        if (this.currentStep === 'attack' && !this.pendingAttack && !locked) {
          this._endAttackStepRequested = true;
          this._endAttackStepTurn = this.turnCounter;
          logEffect({});
        } else if (locked) {
          logEffect({ count: 0, blockedByProtection: true });
        }
        break;
      }
      case 'drawTo': {
        const n = Math.max(0, action.total - p.hand.length);
        this._drawCard(playerIdx, n);
        logEffect({ count: n });
        break;
      }
      case 'drawPerExhausted': {
        const pool = action.side === 'own' ? p : opp;
        const n = pool.field.filter((c) => c.exhausted).length * (action.per || 1);
        this._drawCard(playerIdx, n);
        logEffect({ count: n });
        break;
      }
      case 'exileDeck': {
        const target = action.side === 'opponent' ? opp : p;
        const targetIdx = action.side === 'opponent' ? oppIdx : playerIdx;
        const exiled = target.deck.splice(0, action.count);
        const kept = [];
        for (const id of exiled) {
          if (!this._tryExileReplacement(targetIdx, id)) kept.push(id);
        }
        target.exileZone = [...(target.exileZone || []), ...kept];
        // 批次18：除外事件卡登錄（除外したとき規格判定）
        for (const id of kept) this._bumpEvent('exiled', playerIdx, 1, id);
        logEffect({ count: kept.length });
        break;
      }
      case 'discardDownTo': {
        const sides = action.side === 'both' ? [oppIdx, playerIdx]
          : action.side === 'opponent' ? [oppIdx] : [playerIdx];
        for (const sideIdx of sides) {
          const pl = this._p(sideIdx);
          if (sideIdx !== playerIdx && this._handProtected(sideIdx)) continue;
          const excess = pl.hand.length - action.total;
          if (excess <= 0) continue;
          if (sideIdx === playerIdx && this.humanPlayers.includes(playerIdx)) {
            const synthetic = { type: 'discardOwnHand', count: excess };
            if (this._maybePauseForChoice(playerIdx, sourceInst, clause, synthetic)) return 'pending';
          }
          // 自動棄掉費用最低的（AI 難度：困難同樣挑最低價值）
          const sorted = pl.hand.map((id, i) => ({ id, i, cost: this.db.getCard(id).cost }))
            .sort((a, b) => a.cost - b.cost).slice(0, excess);
          const dropIdx = new Set(sorted.map((x) => x.i));
          pl.hand = pl.hand.filter((_, i) => !dropIdx.has(i));
          pl.cardTrash.push(...sorted.map((x) => x.id));
          for (const x of sorted) this._bumpEvent('milled', sideIdx, 1, x.id);
          logEffect({ count: sorted.length });
        }
        break;
      }
      case 'returnToHand': {
        if (action.onDestroy) break; // 破壞時回手在 _destroy 處理
        const targets = action.scope === 'ownAll'
          ? p.field.filter((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type))
          : (sourceInst && p.field.includes(sourceInst) ? [sourceInst] : []);
        for (const t of [...targets]) {
          const idx = p.field.indexOf(t);
          if (idx === -1) continue;
          // 批次40：回手先進待機，誘發結算完才回手（核心屆時回儲備）
          this._enterStandby(t, 'hand', 'returnToHand');
          this._bumpEvent('bounced', playerIdx, 1, t.cardId);
          logEffect({ target: t.cardId });
          this._fireEffects(playerIdx, t, ['leaveField'],
            { destroyed: true, leaveKind: 'returnToHand' });
        }
        if (!this._inCombat) this._sweepStandby();
        break;
      }
      case 'magicReturn': {
        const used = this._magicUsedTurn?.[playerIdx];
        if (used && used.turn === this.turnCounter) {
          for (const cardId of used.cardIds) {
            const idx = p.cardTrash.indexOf(cardId);
            if (idx !== -1) {
              p.cardTrash.splice(idx, 1);
              p.hand.push(cardId);
              logEffect({ target: cardId });
            }
          }
        }
        break;
      }
      case 'braveDestroy': {
        // 批次41：合體中 Brave 單獨破壞（宿主不受影響）。挑 BP 加成最大者。
        const ownerIdx = action.side === 'own' ? playerIdx : oppIdx;
        let done = 0;
        for (let i = 0; i < (action.count || 1); i++) {
          const candidates = [];
          for (const host of this._p(ownerIdx).field) {
            for (const b of this._activeBraves(host)) {
              const bc = this.db.getCard(b.cardId);
              if (action.costMax != null && bc.cost > action.costMax) continue;
              candidates.push({ host, entry: b, bp: bc.bp || 0 });
            }
          }
          if (!candidates.length) break;
          candidates.sort((a, b) => b.bp - a.bp);
          const pick = candidates[0];
          this.destroyBraveAlone(ownerIdx, pick.host.uid, pick.entry.uid, { reason: 'effect' });
          done++;
        }
        logEffect({ count: done });
        break;
      }
      case 'separateBraveEffect': {
        const ownerIdx = action.side === 'opponent' ? oppIdx : playerIdx;
        // 批次16：ブレイヴすべてを分離させる（系統を持たないもの限定可）
        if (action.all) {
          let separated = 0;
          for (const host of [...this._p(ownerIdx).field]) {
            while (host.bravedWith?.length) {
              const braveCard = this.db.getCard(host.bravedWith[0].cardId);
              if (action.notFamily
                  && (braveCard.family || []).includes(action.notFamily)) break;
              this._separateBraveDirect(ownerIdx, host, false);
              separated++;
            }
          }
          logEffect({ count: separated });
          break;
        }
        const host = this._p(ownerIdx).field.find((c) => c.bravedWith?.length);
        if (host) { this._separateBraveDirect(ownerIdx, host, false); logEffect({ target: host.cardId }); }
        break;
      }
      case 'braveBounce': {
        const host = sourceInst?.bravedWith?.length ? sourceInst
          : p.field.find((c) => c.bravedWith?.length);
        if (host) {
          this._separateBraveDirect(playerIdx, host, true);
          this._bumpEvent('bounced', playerIdx, 1, host.cardId);
          logEffect({ target: host.cardId });
        }
        break;
      }
      case 'negateEffect': {
        this._effectsNegatedTurn = this._effectsNegatedTurn || {};
        this._effectsNegatedTurn[action.side === 'own' ? playerIdx : oppIdx] = this.turnCounter;
        // 批次16：指定自己精靈身上對手效果無效（清除暫時修正/鎖定）
        if (action.side === 'own') {
          const t = [...p.field]
            .filter((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type))
            .sort((a, b) => this.effectiveBp(b) - this.effectiveBp(a))[0];
          if (t) {
            t.bpModifiers = [];
            t.combatLockTurn = null;
            t.effectsLostTurn = null;
            t.symbolSetOverride = null;
            logEffect({ target: t.cardId });
            break;
          }
        }
        logEffect({});
        break;
      }
      case 'coreMoveOpponent': {
        // 批次15：對手精靈核心移到其他對手精靈（自動挑核心最多→最少）
        // 批次16：同じフィールドの他のスピリット（雙方場上皆可）
        const pool = (action.eitherSide
          ? [...p.field, ...opp.field] : opp.field).filter((c) =>
          Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type));
        if (pool.length >= 2) {
          const from = [...pool].sort((a, b) => b.cores.length - a.cores.length)[0];
          const to = pool.filter((c) => c !== from)
            .sort((a, b) => a.cores.length - b.cores.length)[0];
          const movable = Math.max(0, from.cores.length - (action.keepCores || 0));
          const moved = Math.min(action.count || 1, movable,
            Math.max(0, this._coreCapFor(to) - to.cores.length));
          from.cores.splice(0, moved);
          for (let i = 0; i < moved; i++) to.cores.push(1);
          const fromOwner = this._ownerIdxOf(from);
          if (moved) this._bumpEvent('coreRemoved', fromOwner, moved, from.cardId);
          logEffect({ target: from.cardId, count: moved });
          this._vanishIfBelowMinLevel(fromOwner, from.uid);
        }
        break;
      }
      case 'deckUnder': {
        // 批次15：牌庫上/手牌裏向きで自身下に置く（underCards 狀態）
        if (sourceInst && p.field.includes(sourceInst)) {
          const zone = action.from === 'hand' ? p.hand : p.deck;
          const taken = zone.splice(0, action.count || 1);
          sourceInst.underCards = [...(sourceInst.underCards || []), ...taken];
          logEffect({ count: taken.length });
        }
        break;
      }
      case 'peekBurst': {
        // 批次15：相手のバースト内容を見る（revealed 標記+log）
        // 批次16：内容を見て条件のとき破棄
        const peeked = opp.burstZone.slice(0, action.count || 1);
        for (const b of peeked) b.revealed = true;
        let destroyed = 0;
        if (action.destroyIf || action.destroyType || action.destroyCostMin != null) {
          for (const b of [...peeked]) {
            const bc = this.db.getCard(b.cardId);
            const match = (!action.destroyType || bc.type === action.destroyType)
              && (action.destroyCostMin == null || bc.cost >= action.destroyCostMin);
            if (!match) continue;
            const bi = opp.burstZone.indexOf(b);
            if (bi === -1 || this._burstProtected(oppIdx, b.cardId)) continue;
            opp.burstZone.splice(bi, 1);
            opp.cardTrash.push(b.cardId);
            this._bumpEvent('milled', oppIdx, 1, b.cardId);
            destroyed++;
          }
        }
        logEffect({ count: peeked.length, target: peeked[0]?.cardId, destroyed });
        break;
      }
      case 'setBurstSelf': {
        // 批次15：このスピリットをバーストとしてセットする
        if (sourceInst && p.field.includes(sourceInst)) {
          const idx = p.field.indexOf(sourceInst);
          p.field.splice(idx, 1);
          this._placeReturnedCores(playerIdx, sourceInst.cores.length, 'reserve');
          this._returnSoulCore(p, sourceInst);
          this._releaseBraves(playerIdx, sourceInst);
          p.burstZone.push({ uid: sourceInst.uid, cardId: sourceInst.cardId });
          this._bumpEvent('burstSet', playerIdx, 1, sourceInst.cardId);
          logEffect({ target: sourceInst.cardId });
        }
        break;
      }
      case 'soulStatePlace': {
        // 批次15：カードを魂状態にできる（棄卻區優先，次手牌）
        // 批次16：このカード/具名すべてを魂状態にできる
        if (action.self && sourceInst && p.field.includes(sourceInst)) {
          const idx = p.field.indexOf(sourceInst);
          p.field.splice(idx, 1);
          this._placeReturnedCores(playerIdx, sourceInst.cores.length, 'reserve');
          this._returnSoulCore(p, sourceInst);
          this._releaseBraves(playerIdx, sourceInst);
          p.soulStateZone.push({ uid: sourceInst.uid, cardId: sourceInst.cardId, cores: [], kourinStack: [sourceInst.cardId] });
          this._bumpEvent('soulState', playerIdx, 1, sourceInst.cardId);
          logEffect({ target: sourceInst.cardId });
          break;
        }
        let placed = 0;
        for (let i = p.cardTrash.length - 1; i >= 0 && placed < (action.count || 1); i--) {
          const c = this.db.getCard(p.cardTrash[i]);
          if (action.family && !(c.family || []).includes(action.family)) continue;
          if (action.name && !c.name.includes(action.name)) continue;
          const [cardId] = p.cardTrash.splice(i, 1);
          p.soulStateZone.push({ uid: nextUid(), cardId, cores: [], kourinStack: [cardId] });
          placed++;
        }
        for (let i = p.hand.length - 1; i >= 0 && placed < (action.count || 1); i--) {
          const c = this.db.getCard(p.hand[i]);
          if (action.family && !(c.family || []).includes(action.family)) continue;
          if (action.name && !c.name.includes(action.name)) continue;
          const [cardId] = p.hand.splice(i, 1);
          p.soulStateZone.push({ uid: nextUid(), cardId, cores: [], kourinStack: [cardId] });
          placed++;
        }
        if (placed) this._bumpEvent('soulState', playerIdx, placed);
        logEffect({ count: placed });
        break;
      }
      case 'winGame': {
        // 批次16：系統N體以上（異なるカード名）で勝利
        if (action.family && action.countMin) {
          const pool = p.field.filter((c) =>
            this._instanceFamilies(c).includes(action.family));
          const n = action.distinctNames
            ? new Set(pool.map((c) => this.db.getCard(c.cardId).name)).size
            : pool.length;
          if (n >= action.countMin) {
            logEffect({ count: n });
            this._endGame(playerIdx, '特殊勝利條件達成');
          }
          break;
        }
        // 批次15：コアをボイドに置くことでゲームに勝利する
        if (sourceInst && p.field.includes(sourceInst)
            && sourceInst.cores.length >= (action.coreCost || 0)) {
          sourceInst.cores.splice(0, action.coreCost || 0);
          logEffect({ count: action.coreCost || 0 });
          this._endGame(playerIdx, '特殊勝利條件達成');
        }
        break;
      }
      case 'extraStep': {
        // 批次15：追加ドロー/リフレッシュステップ
        // 批次16：追加アタックステップ（回復）/追加ターン
        if (action.draw) this._drawCard(playerIdx, 1);
        if (action.attack) {
          for (const c of p.field) {
            c.exhausted = false;
            c.attackedThisTurn = false;
          }
        }
        if (action.extraTurn) {
          this._extraTurnFor = playerIdx;
          this._extraTurnLoseAfter = !!action.loseAfter;
        }
        if (action.refresh) {
          for (const c of p.field) {
            if (!this._refreshBlocked(playerIdx, c)) {
              c.exhausted = false;
              c.attackedThisTurn = false;
            }
          }
        }
        logEffect({});
        break;
      }
      case 'mirageNexusEffect': {
        // 批次15：ミラージュはネクサスLv効果も発揮（mirage 實例標記，
        // 靜態掃描經 _fieldAndMirageClauses 納入）
        for (const mir of p.mirageZone) mir.nexusEffectTreat = true;
        logEffect({ count: p.mirageZone.length });
        break;
      }
      case 'retriggerSummon': {
        // 批次16：ミラージュ効果/ブレイヴ合体アタック時/棄卻區召喚時再發揮
        if (action.mirage || action.braveField || action.braveGrant) {
          const hosts = action.braveGrant
            ? p.field.filter((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)
                && (!action.family
                  || this._instanceFamilies(c).includes(action.family)))
            : [sourceInst].filter(Boolean);
          for (const host of hosts) {
            for (const b of host.bravedWith || []) {
              for (const clause of parseCardEffects(this.db.getCard(b.cardId))) {
                if (/合体アタック時/.test(clause.raw) && clause.actions.length) {
                  this._enqueueClause(playerIdx, host, clause);
                }
              }
            }
          }
          if (action.mirage) {
            for (const mir of p.mirageZone) {
              for (const clause of parseCardEffects(this.db.getCard(mir.cardId))) {
                if (clause.trigger === 'summon' && clause.actions.length) {
                  this._enqueueClause(playerIdx, mir, clause);
                }
              }
            }
          }
          logEffect({});
          break;
        }
        if (action.fromTrash && sourceInst) {
          for (const clause of parseCardEffects(this.db.getCard(sourceInst.cardId))) {
            if (clause.trigger === (action.trigger || 'summon')
                && clause.actions.length
                && !clause.actions.some((a) => a.type === 'retriggerSummon')) {
              this._enqueueClause(playerIdx, sourceInst, clause);
            }
          }
          logEffect({ target: sourceInst.cardId });
          break;
        }
        if (action.ignoreOnce && sourceInst) {
          // 〔ターンに1回：同名〕を無視：自身の使用済み記録を解除して再発揮
          sourceInst.effectUsed = {};
        }
        const target = (action.self && sourceInst && p.field.includes(sourceInst))
          ? sourceInst
          : [...p.field]
            .filter((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)
              && (!action.family
                || this._instanceFamilies(c).includes(action.family))
              && (!action.name
                || this._instanceNames(c).some((n) => n.includes(action.name))))
            .sort((a, b) => this.effectiveBp(b) - this.effectiveBp(a))[0];
        if (target && !this._retriggering) {
          this._retriggering = true;
          try {
            if (action.fromStack && action.trigger) {
              // 批次10：煌臨元カードの『アタック時』効果を発揮
              for (const id of (target.kourinStack || []).slice(0, -1)) {
                for (const clause of parseCardEffects(this.db.getCard(id))) {
                  if (clause.trigger === action.trigger && clause.actions.length) {
                    this._enqueueClause(playerIdx, target, clause);
                  }
                }
              }
            } else if (action.timingShiftToAttack) {
              // 批次16：召喚時/ブロック時効果をアタック時として発揮
              for (const { clause } of this._allClauses(target)) {
                if (['summon', 'block', 'summonOrKourin'].includes(clause.trigger)
                    && clause.actions.length
                    && !clause.actions.some((a) => a.type === 'retriggerSummon')) {
                  this._enqueueClause(playerIdx, target, clause);
                }
              }
            } else {
              if (action.ignoreOnce) target.effectUsed = {};
              this._fireEffects(playerIdx, target,
                action.trigger ? [action.trigger] : ['summon', 'summonOrKourin'],
                action.ignoreOnce ? { ignoreOnce: true } : {});
            }
          } finally { this._retriggering = false; }
          logEffect({ target: target.cardId });
        }
        break;
      }
      case 'retriggerNexus': {
        const nexus = p.field.find((c) => this.db.getCard(c.cardId).type === 'nexus');
        // 批次10：神託/神技封鎖（對手場上、本来コスト上限）
        const shingiLocked = nexus && opp.field.some((inst) =>
          this._allClauses(inst).some(({ clause: c }) =>
            c.actions.some((a) => a.type === 'shingiLock'
              && this.db.getCard(nexus.cardId).cost <= a.costMax)));
        if (nexus && !shingiLocked && !this._retriggering) {
          this._retriggering = true;
          try {
            for (const clause of parseCardEffects(this.db.getCard(nexus.cardId))) {
              if (/神技|契約技/.test(clause.raw) && clause.actions.length
                  && !clause.actions.some((a) => a.type === 'retriggerNexus')) {
                // 批次10：【神技：N】を【神技：M】に変更（啟動核心真支付）
                const shingiM = clause.raw.match(/【(?:神技|契約技)[:：](\d+)】/);
                if (shingiM) {
                  let pay = Number(shingiM[1]);
                  for (const { clause: sc } of this._allClauses(nexus)) {
                    for (const a of sc.actions) {
                      if (a.type === 'shingiCostSet' && a.from === pay) pay = a.to;
                    }
                  }
                  // 批次16：神技指定核心數修正＋視為已支付減免
                  pay = this._shingiPayAdjust(playerIdx, nexus, pay);
                  pay = Math.max(0, pay - this._paidAsIfAmount(playerIdx, 'core'));
                  const paid = Math.min(pay, nexus.cores.length);
                  nexus.cores.splice(0, paid);
                  p.coreTrash += paid;
                }
                this._enqueueClause(playerIdx, nexus, clause);
              }
            }
          } finally { this._retriggering = false; }
          logEffect({ target: nexus.cardId });
        }
        break;
      }
      case 'retriggerKeyword': {
        // 批次16：棄卻區卡關鍵字使用（トラッシュにあるこのカードの【K】）
        if (action.fromTrash && sourceInst) {
          for (const clause of parseCardEffects(this.db.getCard(sourceInst.cardId))) {
            if (clause.raw.includes(`【${action.keyword}`)
                && clause.actions.length
                && !clause.actions.some((a) => a.type === 'retriggerKeyword')) {
              this._enqueueClause(playerIdx, sourceInst, clause,
                action.ignoreCondition ? { ignoreCondition: true } : {});
            }
          }
          logEffect({ target: sourceInst.cardId });
          break;
        }
        // 批次10：指定した自分のスピリットの【K】を発揮
        const kwTarget = action.targetOwn
          ? p.field.find((c) => this._allClauses(c).some(({ clause: kc }) =>
              kc.raw.includes(`【${action.keyword}`) && kc.actions.length
              && !kc.actions.some((a) => a.type === 'retriggerKeyword')))
          : sourceInst;
        if (kwTarget && !this._retriggering) {
          this._retriggering = true;
          try {
            for (const { clause: kc } of this._allClauses(kwTarget)) {
              const kwMatch = kc.raw.includes(`【${action.keyword}`)
                || (action.altKeyword && kc.raw.includes(`【${action.altKeyword}`));
              if (kwMatch && kc.actions.length
                  && !kc.actions.some((a) => a.type === 'retriggerKeyword')) {
                // 批次16：条件を無視して発揮（延遲條件閘門略過，結算照常）
                this._enqueueClause(playerIdx, kwTarget, kc,
                  action.ignoreCondition ? { ignoreCondition: true } : {});
              }
            }
          } finally { this._retriggering = false; }
          logEffect({ target: kwTarget.cardId });
        }
        break;
      }
      case 'destroyOpponentFieldMagic': {
        // 批次10：相手のフィールドのマジックカード破棄（ミラージュ區）
        let removed = 0;
        for (let i = opp.mirageZone.length - 1; i >= 0
            && removed < (action.count || 1); i--) {
          const mc = this.db.getCard(opp.mirageZone[i].cardId);
          if (action.costMax != null && mc.cost > action.costMax) continue;
          const [gone] = opp.mirageZone.splice(i, 1);
          opp.cardTrash.push(gone.cardId);
          this._bumpEvent('milled', oppIdx, 1, gone.cardId);
          removed++;
        }
        logEffect({ count: removed });
        break;
      }
      case 'symbolCopyBp': {
        // 批次10：疲労状態の自分のスピリットのBPとシンボルすべてを追加
        const donor = p.field
          .filter((c) => c !== sourceInst
            && Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)
            && (!action.exhaustedOnly || c.exhausted))
          .sort((a, b) => this.effectiveBp(b) - this.effectiveBp(a))[0];
        if (donor && sourceInst) {
          sourceInst.bpModifiers = sourceInst.bpModifiers || [];
          sourceInst.bpModifiers.push({
            amount: this.effectiveBp(donor), expiresTurn: this.turnCounter,
          });
          sourceInst.symbolBonus = (sourceInst.symbolBonus || 0)
            + this.instanceSymbolCount(donor);
          logEffect({ target: donor.cardId });
        }
        break;
      }
      case 'retriggerMirage': {
        // 批次10：自分のミラージュの『セット時』効果を発揮
        const mirage = p.mirageZone.find((c) => !action.color
          || (this.db.getCard(c.cardId).colors || []).includes(action.color));
        if (mirage && !this._retriggering) {
          this._retriggering = true;
          try {
            for (const clause of parseCardEffects(this.db.getCard(mirage.cardId))) {
              if (clause.trigger === 'summon' && clause.actions.length) {
                this._enqueueClause(playerIdx, mirage, clause);
              }
            }
          } finally { this._retriggering = false; }
          logEffect({ target: mirage.cardId });
        }
        break;
      }
      case 'retriggerFieldMagic': {
        // 批次10：フィールドのマジックカードのフラッシュ効果を発揮
        const mirage = p.mirageZone.find((c) =>
          parseCardEffects(this.db.getCard(c.cardId))
            .some((cl) => cl.kind === 'magicFlash' && cl.actions.length));
        if (mirage && !this._retriggering) {
          this._retriggering = true;
          try {
            for (const clause of parseCardEffects(this.db.getCard(mirage.cardId))) {
              if (clause.kind === 'magicFlash' && clause.actions.length) {
                this._enqueueClause(playerIdx, mirage, clause);
              }
            }
          } finally { this._retriggering = false; }
          logEffect({ target: mirage.cardId });
        }
        break;
      }
      case 'discardPerCoreRemove': {
        // 批次10：手札を好きなだけ破棄し、枚数分コア除去
        const discarded = p.hand.splice(0, p.hand.length);
        p.cardTrash.push(...discarded);
        for (const id of discarded) this._bumpEvent('milled', playerIdx, 1, id);
        const target = opp.field
          .filter((c) => ['spirit', 'ultimate', 'nexus'].includes(this.db.getCard(c.cardId).type))
          .sort((a, b) => b.cores.length - a.cores.length)[0];
        let removedCores = 0;
        if (target && discarded.length) {
          removedCores = Math.min(discarded.length, target.cores.length);
          target.cores.splice(0, removedCores);
          if (action.to === 'trash') opp.coreTrash += removedCores;
          else opp.reserve += removedCores;
          this._vanishIfBelowMinLevel(oppIdx, target.uid);
        }
        logEffect({ count: removedCores });
        break;
      }
      case 'colorGive': {
        // 批次10b：好きな色を与える（自動選自己場上缺少的顏色）
        const target = p.field
          .filter((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type))
          .sort((a, b) => this.effectiveBp(b) - this.effectiveBp(a))[0];
        if (target) {
          const all = ['red', 'green', 'purple', 'white', 'blue', 'yellow'];
          const missing = all.find((c) => !this.instanceColors(target).includes(c)) || 'red';
          target.extraColors = [...new Set([...(target.extraColors || []), missing])];
          logEffect({ target: target.cardId });
        }
        break;
      }
      case 'nameTreat':
      case 'familyTreat':
      case 'colorTreat':
      case 'lvTreat': {
        // 批次10b：範圍型視為（全體/指定對象）寫入實例旗標；自身型由即時掃描處理
        if (action.scope) {
          let targets = [];
          if (action.scope === 'ownAll') {
            targets = p.field.filter((c) =>
              Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)
              && (!action.fromFamily
                || this._instanceFamilies(c).includes(action.fromFamily)));
          } else if (action.scope === 'opponentTarget') {
            const t = opp.field
              .filter((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type))
              .sort((a, b) => this.effectiveBp(b) - this.effectiveBp(a))[0];
            if (t) targets = [t];
          }
          for (const t of targets) {
            if (action.type === 'nameTreat') {
              t.extraNames = [...new Set([...(t.extraNames || []), action.name])];
            }
            if (action.type === 'familyTreat') {
              t.extraFamilies = [...new Set([...(t.extraFamilies || []), action.family])];
            }
            if (action.type === 'colorTreat') {
              t.extraColors = [...new Set([...(t.extraColors || []), ...action.colors])];
            }
            if (action.type === 'lvTreat' && action.minLv) t.minLvTreat = true;
          }
          logEffect({ count: targets.length });
        }
        break;
      }
      case 'chooseEffectCostLock': {
        // 批次10b：指定したコストの効果封鎖（對手場上最多費用自動指定）
        const costs = opp.field.map((c) => this.db.getCard(c.cardId).cost);
        const chosen = costs.length
          ? costs.sort((a, b) => costs.filter((x) => x === b).length
              - costs.filter((x) => x === a).length)[0]
          : null;
        this._effectNegateCostTurn = { turn: this.turnCounter, ownerIdx: playerIdx, cost: chosen };
        logEffect({ count: chosen ?? 0 });
        break;
      }
      case 'chooseBurstCostLock': {
        // 批次10：指定したコストのバースト封鎖（對手爆發最多費用自動指定）
        const costs = opp.burstZone.map((b) => this.db.getCard(b.cardId).cost);
        const chosen = costs.length
          ? costs.sort((a, b) => costs.filter((x) => x === b).length
              - costs.filter((x) => x === a).length)[0]
          : null;
        this._burstLockCostTurn = { turn: this.turnCounter, ownerIdx: playerIdx, cost: chosen };
        logEffect({ count: chosen ?? 0 });
        break;
      }
      case 'endBattle':
        if (this.pendingAttack) {
          this.pendingAttack.battleEnded = true;
          logEffect({});
        }
        break;
      case 'exileTrash': {
        const target = action.side === 'opponent' ? opp : p;
        const targetIdx = action.side === 'opponent' ? oppIdx : playerIdx;
        const exiled = target.cardTrash.splice(0, action.all ? target.cardTrash.length : (action.count || 1));
        // 批次9：除外されるとき、除外するかわりに召喚/手札に戻す
        const kept = [];
        for (const id of exiled) {
          if (!this._tryExileReplacement(targetIdx, id)) kept.push(id);
        }
        target.exileZone = [...(target.exileZone || []), ...kept];
        // 批次18：除外事件卡登錄（除外したとき規格判定）
        for (const id of kept) this._bumpEvent('exiled', playerIdx, 1, id);
        logEffect({ count: kept.length });
        break;
      }
      case 'setFromZone': {
        // 批次16：このカードをセットする/ミラージュ破棄でセット/魔法設置
        if (action.self && sourceInst) {
          if (!p.burstZone.length) {
            p.burstZone.push({ uid: nextUid(), cardId: sourceInst.cardId });
            this._bumpEvent('burstSet', playerIdx, 1, sourceInst.cardId);
            logEffect({ target: sourceInst.cardId });
          }
          break;
        }
        if (action.destroyMirage && p.mirageZone.length) {
          const [gone] = p.mirageZone.splice(0, 1);
          p.cardTrash.push(gone.cardId);
          if (sourceInst && !p.mirageZone.length) {
            p.mirageZone.push({ uid: nextUid(), cardId: sourceInst.cardId });
          }
          logEffect({ target: gone.cardId });
          break;
        }
        if (action.mirageFromMagic) {
          const used = this._magicUsedTurn?.[playerIdx];
          const magicId = used && used.turn === this.turnCounter
            ? used.cardIds[used.cardIds.length - 1] : null;
          if (magicId) {
            const ti = p.cardTrash.indexOf(magicId);
            if (ti !== -1) p.cardTrash.splice(ti, 1);
            if (!p.mirageZone.length) {
              p.mirageZone.push({ uid: nextUid(), cardId: magicId });
            }
            logEffect({ target: magicId });
          }
          break;
        }
        const zone = action.from === 'trash' ? p.cardTrash : p.hand;
        const idx = zone.findIndex((id) => {
          const card = this.db.getCard(id);
          if (!this._matchesSpec({ cardId: id, cores: [] }, action)) return false;
          if (action.kind === 'mirage') return /ミラージュ/.test(card.text || '');
          return parseCardEffects(card).some((c) => c.kind === 'burst');
        });
        if (idx !== -1) {
          const [cardId] = zone.splice(idx, 1);
          if (action.kind === 'mirage') {
            if (!p.mirageZone.length) p.mirageZone.push({ uid: nextUid(), cardId });
            else zone.splice(idx, 0, cardId);
          } else if (!p.burstZone.length) {
            p.burstZone.push({ uid: nextUid(), cardId });
            this._bumpEvent('burstSet', playerIdx, 1, cardId);
          } else {
            zone.splice(idx, 0, cardId);
          }
          logEffect({ target: cardId });
        }
        break;
      }
      case 'combineEffect': {
        // 效果合體：自己場上 Brave（精靈狀態）合體到最強的自己精靈
        const braveInst = p.field.find((c) => this.db.getCard(c.cardId).type === 'brave');
        const host = [...p.field]
          .filter((c) => c !== braveInst && Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)
            && this.db.getCard(c.cardId).type !== 'brave')
          .sort((a, b) => this.effectiveBp(b) - this.effectiveBp(a))[0];
        if (braveInst && host) {
          p.field.splice(p.field.indexOf(braveInst), 1);
          host.cores.push(...braveInst.cores);
          host.bravedWith = host.bravedWith || [];
          host.bravedWith.push({ uid: braveInst.uid, cardId: braveInst.cardId });
          logEffect({ target: host.cardId });
        }
        break;
      }
      case 'contractKourinEffect': {
        // 契約煌臨：手牌契約卡疊到自己最強精靈（簡化：不付煌臨費用，條件由條款本身保證）
        const host = [...p.field]
          .filter((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type))
          .sort((a, b) => this.effectiveBp(b) - this.effectiveBp(a))[0];
        const idx = p.hand.findIndex((id) => {
          const card = this.db.getCard(id);
          return card.contractCard || /契約煌臨/.test(card.text || '');
        });
        if (host && idx !== -1) {
          const [cardId] = p.hand.splice(idx, 1);
          host.kourinStack = [...(host.kourinStack || []), cardId];
          host.cardId = cardId;
          host.awakened = false;
          if (p.reserve >= 1) { this.spendReserve(p, 1, { target: host }); host.cores.push(1); }
          logEffect({ target: cardId });
          this._bumpEvent('kourin', playerIdx, 1, cardId);
          this._fireEffects(playerIdx, host, ['kourin', 'summonOrKourin', 'kourinOrAttack']);
        }
        break;
      }
      case 'kourinSourceAdd': {
        // 批次9：煌臨元カードとして追加（自身/手牌/棄卻區/場上卡移到
        // 自己精靈的煌臨堆疊底層）
        const host = action.toSelf && sourceInst && p.field.includes(sourceInst)
          ? sourceInst
          : [...p.field]
            .filter((c) => c !== sourceInst
              && Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type))
            .sort((a, b) => this.effectiveBp(b) - this.effectiveBp(a))[0];
        if (host) {
          const matches = (id) => {
            const c = this.db.getCard(id);
            if (action.family && !(c.family || []).includes(action.family)) return false;
            if (action.name && !c.name.includes(action.name)) return false;
            return this._matchesSpec({ cardId: id, cores: [] }, action);
          };
          let added = 0;
          if (action.self && sourceInst && p.field.includes(sourceInst)
              && sourceInst !== host) {
            const idx = p.field.indexOf(sourceInst);
            p.field.splice(idx, 1);
            p.reserve += sourceInst.cores.length;
            this._returnSoulCore(p, sourceInst);
            this._releaseBraves(playerIdx, sourceInst);
            host.kourinStack = [sourceInst.cardId, ...(host.kourinStack || [host.cardId])];
            added++;
          } else {
            const zone = action.from === 'trash' ? p.cardTrash
              : action.from === 'hand' ? p.hand : null;
            if (zone) {
              for (let i = zone.length - 1; i >= 0; i--) {
                if (!matches(zone[i])) continue;
                const [id] = zone.splice(i, 1);
                host.kourinStack = [id, ...(host.kourinStack || [host.cardId])];
                added++;
                if (!action.all) break;
              }
            } else {
              const others = p.field.filter((c) => c !== host && c !== sourceInst
                && matches(c.cardId));
              for (const c of others) {
                p.field.splice(p.field.indexOf(c), 1);
                p.reserve += c.cores.length;
                this._returnSoulCore(p, c);
                this._releaseBraves(playerIdx, c);
                host.kourinStack = [c.cardId, ...(host.kourinStack || [host.cardId])];
                added++;
                if (!action.all) break;
              }
            }
          }
          if (added) logEffect({ target: host.cardId, count: added });
        }
        break;
      }
      case 'kourinFromHand': {
        // 批次9：手牌卡《煌臨》重疊到自身（條件由條款本身保證）
        // 批次16：魂核心支付で対象に手札から重ねる（自身不在時挑最強）
        const kourinHost = (sourceInst && p.field.includes(sourceInst))
          ? sourceInst
          : [...p.field]
            .filter((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type))
            .sort((a, b) => this.effectiveBp(b) - this.effectiveBp(a))[0];
        if (kourinHost) {
          const idx = p.hand.findIndex((id) => {
            const c = this.db.getCard(id);
            return ['spirit', 'ultimate', 'brave'].includes(c.type)
              && (!action.family || (c.family || []).includes(action.family))
              && this._matchesSpec({ cardId: id, cores: [] }, action);
          });
          if (idx !== -1) {
            const [cardId] = p.hand.splice(idx, 1);
            kourinHost.kourinStack = [...(kourinHost.kourinStack || [kourinHost.cardId]), cardId];
            kourinHost.cardId = cardId;
            kourinHost.awakened = false;
            if (action.soulPay && p.soulCoreInReserve !== false) {
              this._setSoulCoreLocation(p, 'trash');
              p.coreTrash += 1;
              kourinHost.soulCore = false;
            } else if (p.reserve >= 1) { this.spendReserve(p, 1, { target: kourinHost }); kourinHost.cores.push(1); }
            this._bumpEvent('kourin', playerIdx, 1, cardId);
            logEffect({ target: cardId });
            this._fireEffects(playerIdx, kourinHost, ['kourin', 'summonOrKourin', 'kourinOrAttack']);
          }
        }
        break;
      }
      case 'symbolSet': {
        // 批次9：對手全體符號固定（單體型走 _applyOneTarget）
        if (action.scope === 'opponentAll') {
          for (const c of opp.field) {
            if (Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)) {
              c.symbolSetOverride = action.count;
              c.symbolSetTurn = this.turnCounter;
            }
          }
          logEffect({ count: action.count });
        }
        break;
      }
      case 'freeMagicUse': {
        // 批次9：攻擊時結算型免費魔法（本回合 Flash 魔法免費）
        this._freeMagicTurn = { turn: this.turnCounter, playerIdx };
        logEffect({});
        break;
      }
      case 'costSetNamed': {
        // 批次9：魔法結算型費用固定（このターンの間）
        if (!action.selfOnly) {
          this._costSetTurn = [...(this._costSetTurn || []),
            { ...action, turn: this.turnCounter, playerIdx }];
          logEffect({});
        }
        break;
      }
      // ---- 批次16 新結算動作 ----
      case 'cloneSpirit': {
        // 分身：牌庫上裏向きカードを引用規格のスピリットにする
        const taken = p.deck.splice(0, Math.min(action.count || 1, p.deck.length));
        for (const cardId of taken) {
          const instance = {
            uid: nextUid(), cardId, cores: [], summonedTurn: this.turnNumber,
            exhausted: false, blockedThisTurn: false, attackedThisTurn: false,
            awakened: false, summonedByEffect: true, isClone: true,
            transformBp: action.bp ?? 1000,
            transformCost: action.cost ?? 1,
            transformFamily: action.family || null,
            kourinStack: [cardId],
          };
          const placed = Math.min(action.cores || 1,
            p.coreTrash + p.reserve);
          const fromTrash = Math.min(placed, p.coreTrash);
          p.coreTrash -= fromTrash;
          this.spendReserve(p, placed - fromTrash, { target: instance });
          for (let i = 0; i < Math.max(1, placed); i++) instance.cores.push(1);
          p.field.push(instance);
          logEffect({ target: cardId, clone: true });
          this._bumpEvent('summoned', playerIdx, 1, cardId);
        }
        break;
      }
      case 'grantQuote': {
        // 引用效果賦予：內文動作即時結算一次（連續賦予近似，記錄限制）
        if (sourceInst && action.innerActions?.length) {
          for (const inner of action.innerActions) {
            if (inner.type === 'grantQuote' || inner.type === 'cloneSpirit') continue;
            this._resolveAction(playerIdx, sourceInst, clause, inner, context);
          }
          logEffect({ count: action.innerActions.length });
        }
        break;
      }
      case 'transformTreat': {
        // 變身視為：寫入實例旗標（effectiveBp/families/matchesSpec 即時判定）
        const pool = action.scope === 'opponentAll' ? opp.field
          : action.scope === 'ownBraveAll'
            ? p.field.filter((c) => this.db.getCard(c.cardId).type === 'brave')
            : p.field;
        for (const c of pool) {
          if (action.bp != null) c.transformBp = action.bp;
          if (action.cost != null) c.transformCost = action.cost;
          if (action.family) c.transformFamily = action.family;
        }
        logEffect({ count: pool.length });
        break;
      }
      case 'cardCostModify': {
        this._cardCostModifyTurn = [...(this._cardCostModifyTurn || []),
          { ...action, turn: this.turnCounter, playerIdx }];
        logEffect({ amount: action.amount || 0 });
        break;
      }
      case 'coreTotalCap': {
        // 雙方核心總數上限/均等化：超過分送虛空（場上保留最低核心優先）
        const totalOf = (pl) => pl.reserve + pl.coreTrash
          + pl.field.reduce((sum, c) => sum + c.cores.length, 0);
        let cap = action.cap;
        if (action.equalize) cap = Math.min(totalOf(p), totalOf(opp));
        for (const pl of this.players) {
          let excess = totalOf(pl) - (cap ?? totalOf(pl));
          if (excess <= 0) continue;
          const fromTrash = Math.min(excess, pl.coreTrash);
          pl.coreTrash -= fromTrash; excess -= fromTrash;
          const fromReserve = Math.min(excess, pl.reserve);
          this.spendReserve(pl, fromReserve, { to: 'exile' }); excess -= fromReserve;
          const sorted = [...pl.field].sort((a, b) => b.cores.length - a.cores.length);
          for (const c of sorted) {
            while (excess > 0 && c.cores.length > this._minCoresRequired(this.db.getCard(c.cardId))) {
              c.cores.pop(); excess--;
            }
            if (!excess) break;
          }
        }
        logEffect({ count: cap ?? 0 });
        break;
      }
      case 'coreMoveOwn': {
        // 自己據點核心移到系統創界神據點/自身
        const from = p.field
          .filter((c) => this.db.getCard(c.cardId).type === 'nexus' && c.cores.length > 0)
          .sort((a, b) => b.cores.length - a.cores.length)[0];
        const to = action.toSelf && sourceInst ? sourceInst
          : p.field.filter((c) => c !== from
              && this.db.getCard(c.cardId).type === 'nexus'
              && (!action.family
                || this._instanceFamilies(c).includes(action.family)))
              .sort((a, b) => a.cores.length - b.cores.length)[0];
        if (from && to) {
          const moved = Math.min(action.count || 99, from.cores.length);
          from.cores.splice(0, moved);
          for (let i = 0; i < moved; i++) to.cores.push(1);
          logEffect({ target: to.cardId, count: moved });
          if (action.retriggerMirageSet) {
            for (const mir of p.mirageZone) {
              for (const cl of parseCardEffects(this.db.getCard(mir.cardId))) {
                if (cl.trigger === 'summon' && cl.actions.length) {
                  this._enqueueClause(playerIdx, mir, cl);
                }
              }
            }
          }
        }
        break;
      }
      case 'peekDeckTop': {
        const target = action.side === 'own' ? p : opp;
        const peeked = target.deck.slice(0, action.count || 1);
        this._peekedDeckTop = { playerIdx, cardIds: peeked, turn: this.turnCounter };
        // 批次18A：開啟牌庫頂記錄開啟卡池，供條件子條款規格判定
        if (action.openPool && peeked.length) {
          this._openedCards = this._openedCards || {};
          this._openedCards[playerIdx] = { cardIds: peeked, turn: this.turnCounter };
          this._lastOpenedCard = this._lastOpenedCard || {};
          this._lastOpenedCard[playerIdx] = { cardId: peeked[0], turn: this.turnCounter };
        }
        logEffect({ count: peeked.length, target: peeked[0] });
        break;
      }
      case 'designateTarget': {
        // 批次18A：指定對象記錄（自動挑 BP 最高合法對象）
        const pool = (action.side === 'own' ? p : opp).field
          .filter((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type))
          .sort((a, b) => this.effectiveBp(b) - this.effectiveBp(a));
        const target = pool[0];
        if (target) {
          const ownerIdx = action.side === 'own' ? playerIdx : oppIdx;
          if (!Array.isArray(this._targetedThisTurn)) this._targetedThisTurn = [[], []];
          (this._targetedThisTurn[ownerIdx] = this._targetedThisTurn[ownerIdx] || [])
            .push({ turn: this.turnCounter, cardId: target.cardId, uid: target.uid });
          logEffect({ target: target.cardId });
        } else logEffect({ count: 0 });
        break;
      }
      case 'retriggerOnSwap':
        // 批次18A：入替再發揮標記（主條款由 swapWithHand 觸發）
        logEffect({});
        break;
      case 'magicStay': {
        // 批次18A：留場魔法移入 mirageZone 持續存在（靜態掃描對象）
        if (sourceInst && !p.mirageZone.some((c) => c.cardId === sourceInst.cardId)) {
          const ti = p.cardTrash.lastIndexOf(sourceInst.cardId);
          if (ti !== -1) p.cardTrash.splice(ti, 1);
          p.mirageZone.push({ uid: sourceInst.uid || nextUid(), cardId: sourceInst.cardId, magicStay: true });
        }
        logEffect({});
        break;
      }
      case 'discardSelf': {
        // 批次18A：無效時破棄自身（留場魔法離場進棄卻區）
        if (sourceInst) {
          const mi = p.mirageZone.findIndex((c) => c.cardId === sourceInst.cardId);
          if (mi !== -1) {
            p.mirageZone.splice(mi, 1);
            p.cardTrash.push(sourceInst.cardId);
          }
        }
        logEffect({});
        break;
      }
      case 'retriggerEffect':
      case 'corePlaceLock':
      case 'oracleNegate':
      case 'surviveLock':
      case 'sealLock':
      case 'useRestriction':
      case 'braveAttach':
      case 'copyEffect':
      case 'cloneActivate':
      case 'forcedBlock':
      case 'endBattle':
      case 'endTurn':
        // 批次18A：靜態/置換型動作由各自時機路徑掃描（corePlaceLock 已在
        // 核心增益路徑判定）；此處結算標記，避免未知動作中斷。
        logEffect({});
        break;
      case 'discardSet': {
        const setCard = p.mirageZone.shift();
        if (setCard) p.cardTrash.push(setCard.cardId);
        logEffect({ count: setCard ? 1 : 0 });
        break;
      }
      case 'peekHand': {
        const peeked = opp.hand.slice(0, action.count || 1);
        this._peekedHand = { playerIdx, cardIds: peeked, turn: this.turnCounter };
        logEffect({ count: peeked.length, target: peeked[0] });
        break;
      }
      case 'reviveDestroyed': {
        // 破壊されたスピリットを疲労状態で戻す（棄卻區直近の系統/自身）
        let revived = 0;
        const want = action.discardPay
          ? Math.max(1, p.hand.filter((id) =>
              this.db.getCard(id).type === 'spirit').length) : (action.count || 1);
        if (action.discardPay) {
          const discarded = p.hand.filter((id) =>
            this.db.getCard(id).type === 'spirit');
          p.hand = p.hand.filter((id) => !discarded.includes(id));
          p.cardTrash.push(...discarded);
        }
        for (let i = p.cardTrash.length - 1; i >= 0 && revived < want; i--) {
          const c = this.db.getCard(p.cardTrash[i]);
          if (!['spirit', 'ultimate', 'brave'].includes(c.type)) continue;
          if (action.family && !(c.family || []).includes(action.family)) continue;
          if (action.self && sourceInst && p.cardTrash[i] !== sourceInst.cardId) continue;
          const [cardId] = p.cardTrash.splice(i, 1);
          const instance = {
            uid: nextUid(), cardId, cores: [], summonedTurn: this.turnNumber,
            exhausted: !!action.exhausted, blockedThisTurn: false,
            attackedThisTurn: false, awakened: false, summonedByEffect: true,
            kourinStack: [cardId],
          };
          const placed = Math.min(action.keepCore || this._minCoresRequired(c),
            p.reserve);
          this.spendReserve(p, placed, { target: instance });
          for (let k = 0; k < Math.max(1, placed); k++) instance.cores.push(1);
          p.field.push(instance);
          revived++;
          logEffect({ target: cardId });
          this._bumpEvent('summoned', playerIdx, 1, cardId);
          this._fireEffects(playerIdx, instance, ['summon', 'summonOrKourin']);
        }
        if (action.fromDestroyed) {
          // 破壊されたスピリットからコア1個をライフに置く型は coreToLife 側
        }
        break;
      }
      case 'uTriggerFire': {
        const ult = (sourceInst && this.db.getCard(sourceInst.cardId).type === 'ultimate')
          ? sourceInst
          : p.field.find((c) => this.db.getCard(c.cardId).type === 'ultimate');
        if (ult) {
          let times = action.count || 1;
          if (action.perColorSymbol) {
            times += p.field.reduce((sum, c) =>
              sum + (this.instanceColors(c).includes(action.perColorSymbol)
                ? this.instanceSymbolCount(c) : 0), 0);
          }
          if (action.critical) this._uTriggerCritical = { playerIdx, turn: this.turnCounter };
          for (let i = 0; i < times; i++) {
            const result = this._resolveUTrigger(playerIdx, this.db.getCard(ult.cardId));
            if (result) logEffect({ target: result.milledCardId, hit: result.hit });
          }
        }
        break;
      }
      case 'magicCopy': {
        const last = this._lastMagicCard;
        const lastIdx = action.opponentLast ? oppIdx : playerIdx;
        if (last && last.playerIdx === lastIdx) {
          const pseudo = { uid: nextUid(), cardId: last.cardId, cores: [], exhausted: false, kourinStack: [last.cardId] };
          for (const cl of parseCardEffects(this.db.getCard(last.cardId))
              .filter((c) => c.kind === 'magicMain' || c.kind === 'magicFlash')) {
            this._enqueueClause(playerIdx, pseudo, cl);
          }
          logEffect({ target: last.cardId });
        }
        break;
      }
      case 'combineFromField': {
        // フィールドのブレイヴと合体できる（自動挑最強宿主）
        const hosts = p.field
          .filter((c) => !c.isClone
            && Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)
            && this.db.getCard(c.cardId).type !== 'brave')
          .sort((a, b) => this.effectiveBp(b) - this.effectiveBp(a));
        const braves = p.field.filter((c) =>
          this.db.getCard(c.cardId).type === 'brave'
          && (!action.family
            || this._instanceFamilies(c).includes(action.family))
          && (!action.selfBrave || c === sourceInst));
        let combined = 0;
        for (const braveInst of [...braves]) {
          const host = action.separateFirst
            ? hosts.find((h) => h.bravedWith?.length) || hosts[0]
            : hosts.find((h) => this._braveCapacity(h, this.db.getCard(braveInst.cardId)));
          if (!host) break;
          if (action.separateFirst && host.bravedWith?.length) {
            this._separateBraveDirect(playerIdx, host, false);
          }
          const bi = p.field.indexOf(braveInst);
          if (bi === -1) continue;
          p.field.splice(bi, 1);
          host.cores.push(...braveInst.cores);
          host.bravedWith = [...(host.bravedWith || []),
            { uid: braveInst.uid, cardId: braveInst.cardId }];
          combined++;
          this._bumpEvent('combined', playerIdx, 1, braveInst.cardId);
          logEffect({ target: host.cardId });
          if (action.refreshAfter) {
            host.exhausted = false;
            host.attackedThisTurn = false;
          }
          if (!action.all) break;
        }
        if (!combined && action.all) {
          // 合体/分離自由型：無可合體時分離全部
          for (const host of [...p.field]) {
            while (host.bravedWith?.length) {
              this._separateBraveDirect(playerIdx, host, false);
            }
          }
        }
        break;
      }
      case 'soulCoreMove': {
        // 魂核心を他の自分のスピリット/ネクサスに移動できる
        const holder = p.field.find((c) => c.soulCore);
        const dest = p.field
          .filter((c) => c !== holder
            && [...Game.COMBAT_TYPES, 'nexus'].includes(this.db.getCard(c.cardId).type))
          .sort((a, b) => this.effectiveBp(b) - this.effectiveBp(a))[0];
        if (action.fromTrash) {
          if (dest && !dest.soulCore) {
            dest.soulCore = true;
            this._setSoulCoreLocation(p, dest.uid);
            logEffect({ target: dest.cardId });
          }
        } else if (holder && dest && !dest.soulCore) {
          holder.soulCore = false;
          dest.soulCore = true;
          this._setSoulCoreLocation(p, dest.uid);
          logEffect({ target: dest.cardId });
        } else if (p.soulCoreLocation === 'reserve' && dest && !dest.soulCore) {
          dest.soulCore = true;
          this._setSoulCoreLocation(p, dest.uid);
          logEffect({ target: dest.cardId });
        }
        break;
      }
      case 'magicTargetRedirect': {
        this._magicTargetRedirectTurn = {
          turn: this.turnCounter, playerIdx,
          toSelf: !!action.toSelf, toOpponentOnly: !!action.toOpponentOnly,
          sourceUid: sourceInst?.uid,
        };
        logEffect({});
        break;
      }
      case 'designatedBlock': {
        const target = [...opp.field]
          .filter((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type))
          .sort((a, b) => this.effectiveBp(a) - this.effectiveBp(b))[0];
        if (target && this.pendingAttack) {
          this.pendingAttack.designatedBlockerUid = target.uid;
          logEffect({ target: target.cardId });
        }
        break;
      }
      case 'forcedBlock': {
        const target = [...opp.field]
          .filter((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type))
          .sort((a, b) => this.effectiveBp(a) - this.effectiveBp(b))[0];
        if (target) {
          target.forcedBlockTurn = this.turnCounter;
          if (this.pendingAttack) {
            this.pendingAttack.designatedBlockerUid = target.uid;
          }
          logEffect({ target: target.cardId });
        }
        break;
      }
      case 'battleSwap': {
        const pa = this.pendingAttack;
        if (pa) {
          const isAttackerSide = playerIdx === this.activePlayerIndex;
          const currentUid = isAttackerSide ? pa.attackerUid : pa.blockerUid;
          const replacement = p.field
            .filter((c) => c.uid !== currentUid && c.exhausted
              && Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type))
            .sort((a, b) => this.effectiveBp(b) - this.effectiveBp(a))[0];
          if (replacement) {
            if (isAttackerSide) pa.attackerUid = replacement.uid;
            else pa.blockerUid = replacement.uid;
            logEffect({ target: replacement.cardId });
          }
        }
        break;
      }
      case 'battleWinRefresh': {
        if (sourceInst) sourceInst.refreshAfterBattle = true;
        logEffect({});
        break;
      }
      case 'extraBattle': {
        if (sourceInst) {
          sourceInst.extraBattleLeft = (sourceInst.extraBattleLeft || 0)
            + (action.count || 1);
          sourceInst.exhausted = false;
          sourceInst.attackedThisTurn = false;
        }
        logEffect({});
        break;
      }
      case 'stepSkip': {
        if (action.endTurn) {
          this._extraTurnFor = null;
          this.stepIndex = TURN_STEPS.length - 1;
          logEffect({});
        } else if (action.endCurrent) {
          this._endCurrentStepRequested = true;
          this._endCurrentStepTurn = this.turnCounter;
          this._endCurrentStep = this.currentStep;
          logEffect({});
        } else if (action.swapRefreshAttack) {
          this._stepSkipTurn = {
            step: 'refresh', playerIdx: oppIdx, afterTurn: this.turnCounter,
          };
          logEffect({});
        } else if (action.step) {
          this._stepSkipTurn = {
            step: action.step,
            playerIdx: action.target === 'own' ? playerIdx : oppIdx,
            afterTurn: this.turnCounter,
          };
          logEffect({});
        }
        break;
      }
      case 'effectCopyDesignated': {
        // 指定カードのシンボルと効果すべてを得る（符號+召喚時効果近似）
        const donor = action.handBrave
          ? null
          : [...p.field, ...opp.field]
              .filter((c) => c !== sourceInst)
              .sort((a, b) => this.effectiveBp(b) - this.effectiveBp(a))[0];
        if (sourceInst && donor) {
          sourceInst.symbolBonus = (sourceInst.symbolBonus || 0)
            + this.instanceSymbolCount(donor);
          sourceInst.extraFamilies = [...new Set([
            ...(sourceInst.extraFamilies || []),
            ...this._instanceFamilies(donor)])];
          for (const cl of parseCardEffects(this.db.getCard(donor.cardId))) {
            if (cl.trigger === 'summon' && cl.actions.length) {
              this._enqueueClause(playerIdx, sourceInst, cl);
            }
          }
          logEffect({ target: donor.cardId });
        } else if (sourceInst && action.handBrave) {
          for (const id of p.hand) {
            const c = this.db.getCard(id);
            if (c.type !== 'brave') continue;
            if (action.family && !(c.family || []).includes(action.family)) continue;
            sourceInst.symbolBonus = (sourceInst.symbolBonus || 0)
              + this.symbolCount(c);
          }
          logEffect({});
        }
        break;
      }
      case 'chooseEffect': {
        // 次の効果の内どれか1つ：人類玩家已在條款結算前暫停選項
        // （kind:'chooseEffect'，見 _maybePauseForChooseEffect），走到這裡
        // 的是 AI／選項不足的自動結算：同條款内選択肢は解析器已只留第一個；
        // 後続子條款型（■選択肢）自動選第一個子條款排入結算。
        if (sourceInst && clause.actions.length === 1) {
          const clauses = parseCardEffects(this.db.getCard(sourceInst.cardId));
          const idx = clauses.findIndex((c) => c.body === clause.body);
          const option = idx === -1 ? null
            : clauses.slice(idx + 1).find((c) => c.actions.length
              && !c.actions.some((a) => a.type === 'chooseEffect'));
          if (option) {
            this._enqueueClause(playerIdx, sourceInst, option,
              { skipOptionalConfirm: true });
          }
        }
        logEffect({});
        break;
      }
      case 'gameRestart': {
        // カードすべてをデッキに戻して再開（近似真結算）
        for (const pl of this.players) {
          const all = [...pl.hand, ...pl.cardTrash,
            ...pl.field.map((c) => c.cardId),
            ...pl.burstZone.map((b) => b.cardId),
            ...pl.soulStateZone.map((c) => c.cardId),
            ...pl.mirageZone.map((c) => c.cardId)];
          pl.deck = shuffle([...pl.deck, ...all], this.rng);
          pl.hand = [];
          pl.cardTrash = [];
          pl.field = [];
          pl.burstZone = [];
          pl.soulStateZone = [];
          pl.mirageZone = [];
          pl.coreTrash = 0;
          pl.reserve = action.reserveCores || 6;
          this._setSoulCoreLocation(pl, 'reserve');
          this._drawCard(pl.index, action.handSize || 2);
        }
        this.pendingAttack = null;
        logEffect({});
        break;
      }
      case 'exileTarget': {
        const pool = opp.field
          .filter((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)
            && (!action.exhaustedOnly || c.exhausted)
            && (!action.bpVsSource || !sourceInst
              || this.effectiveBp(c) <= this.effectiveBp(sourceInst)))
          .sort((a, b) => this.effectiveBp(b) - this.effectiveBp(a))
          .slice(0, action.count || 1);
        for (const t of pool) {
          if (this._hasProtection(t, sourceInst, playerIdx)) continue;
          // 批次40：除外先進待機，誘發結算完才除外（核心屆時回儲備）
          this._enterStandby(t, 'exile', 'exileTarget');
          this._bumpEvent('exiled', playerIdx, 1, t.cardId);
          logEffect({ target: t.cardId });
          this._fireEffects(oppIdx, t, ['leaveField'],
            { destroyed: true, leaveKind: 'exile' });
        }
        if (!this._inCombat) this._sweepStandby();
        break;
      }
      case 'exileSelfNextTurn': {
        if (sourceInst && p.field.includes(sourceInst)) {
          sourceInst.exileAtTurnEnd = this.turnCounter + 2;
          logEffect({ target: sourceInst.cardId });
        }
        break;
      }
      case 'swapHandDeckTop': {
        if (p.hand.length && p.deck.length) {
          const hi = sourceInst ? p.hand.indexOf(sourceInst.cardId) : 0;
          const idx = hi === -1 ? 0 : hi;
          [p.hand[idx], p.deck[0]] = [p.deck[0], p.hand[idx]];
          logEffect({ target: p.hand[idx] });
        }
        break;
      }
      case 'deployFree': {
        // 自身配置（トラッシュにあるこのカードは配置できる）
        if (action.self && sourceInst && !p.field.includes(sourceInst)) {
          const ti = p.cardTrash.indexOf(sourceInst.cardId);
          if (ti !== -1) p.cardTrash.splice(ti, 1);
          const card = this.db.getCard(sourceInst.cardId);
          const instance = {
            uid: nextUid(), cardId: sourceInst.cardId, cores: [],
            summonedTurn: this.turnNumber, exhausted: false,
            blockedThisTurn: false, attackedThisTurn: false, awakened: false,
            summonedByEffect: true, kourinStack: [sourceInst.cardId],
          };
          const placed = Math.min(this._minCoresRequired(card), p.reserve);
          this.spendReserve(p, placed, { target: instance });
          for (let i = 0; i < placed; i++) instance.cores.push(1);
          p.field.push(instance);
          logEffect({ target: sourceInst.cardId });
          this._bumpEvent('summoned', playerIdx, 1, sourceInst.cardId);
          this._fireEffects(playerIdx, instance, ['summon', 'summonOrKourin']);
        }
        break;
      }
      default:
        break; // 連續型/靜態標記，即時檢查（批次16 靜態型皆有掃描點）
    }
    return undefined;
  }

  // 批次9：除外替代（このカードは除外されるとき、除外するかわりに召喚できる等）
  _tryExileReplacement(playerIdx, cardId) {
    const card = this.db.getCard(cardId);
    const clause = parseCardEffects(card).find((c) =>
      /このカードは除外されるとき/.test(c.body));
    if (!clause) return false;
    const p = this._p(playerIdx);
    if (/手札に戻せる|手札に戻す/.test(clause.body) && !/召喚/.test(clause.body)) {
      p.hand.push(cardId);
      this.log.push({ type: 'exile-replacement-hand', player: playerIdx, cardId });
      return true;
    }
    if (!['spirit', 'ultimate', 'brave', 'nexus'].includes(card.type)) return false;
    const instance = { uid: nextUid(), cardId, cores: [], summonedTurn: this.turnNumber, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, summonedByEffect: true, kourinStack: [cardId] };
    const placed = Math.min(this._minCoresRequired(card), p.reserve);
    this.spendReserve(p, placed, { target: instance });
    for (let i = 0; i < placed; i++) instance.cores.push(1);
    this._placeSoulCore(p, instance);
    p.field.push(instance);
    this.log.push({ type: 'exile-replacement-summon', player: playerIdx, cardId });
    this._bumpEvent('summoned', playerIdx, 1, cardId);
    this._fireEffects(playerIdx, instance, ['summon', 'summonOrKourin']);
    this._afterSummon(playerIdx, instance);
    return true;
  }

  // 批次16：バースト破棄保護（セットしているこのカードは破棄されない等）
  _burstProtected(ownerIdx, burstCardId) {
    const burstCard = this.db.getCard(burstCardId);
    if (parseCardEffects(burstCard).some((c) =>
      c.actions.some((a) => a.type === 'protection' && a.burst))) return true;
    return this._p(ownerIdx).field.some((inst) =>
      this._allClauses(inst).some(({ clause }) =>
        this._clauseLvActive(clause, inst)
        && clause.actions.some((a) => a.type === 'protection' && a.burst)
        && this._conditionMet(clause, ownerIdx, inst)));
  }

  // 批次16：手札に戻せない（handReturnLock）
  _handReturnLocked(playerIdx, cardId = null) {
    for (const { idx, inst, action } of this._scanFieldActions('handReturnLock')) {
      if (action.self && cardId && inst.cardId !== cardId) continue;
      if (action.trashNameNot && cardId
          && this.db.getCard(cardId).name.includes(action.trashNameNot)) continue;
      if (action.both) return true;
      if (action.target === 'opponent') {
        if (idx !== playerIdx) return true;
        continue;
      }
      if (idx === playerIdx) return true;
    }
    return false;
  }

  // 批次9：棄卻區保護（お互いの/相手のトラッシュにあるカードすべては
  // 一切の効果を受けず、その効果を使えない）
  _trashProtected(playerIdx) {
    for (let idx = 0; idx < 2; idx++) {
      for (const inst of this._p(idx).field) {
        for (const { clause } of this._allClauses(inst)) {
          if (!this._clauseLvActive(clause, inst)) continue;
          for (const a of clause.actions) {
            if (a.type === 'trashProtection' && (a.both || idx !== playerIdx)
                && this._conditionMet(clause, idx, inst)) {
              return true;
            }
          }
        }
      }
    }
    return false;
  }

  _handProtected(playerIdx) {
    return this._p(playerIdx).field.some((inst) =>
      this._allClauses(inst).some(({ clause }) =>
        this._clauseLvActive(clause, inst)
        && clause.actions.some((a) => a.type === 'handProtection')
        && this._conditionMet(clause, playerIdx, inst)));
  }

  // 批次41：合體中 Brave 單獨破壞/離場——entry 進待機（destination
  // trash/hand/exile），加成即時停止（_activeBraves 排除），誘發結算完
  // _sweepStandby 才正式離場。宿主本身不受影響、不分離其他 Brave。
  // 回傳被破壞的 entry；找不到/已待機回 null。
  destroyBraveAlone(ownerIdx, hostUid, braveUid, opts = {}) {
    const p = this._p(ownerIdx);
    const host = p.field.find((c) => c.uid === hostUid);
    const entry = host?.bravedWith?.find((b) => b.uid === braveUid && !b.standby);
    if (!host || !entry) return null;
    this._standbyGenSeq = (this._standbyGenSeq || 0) + 1;
    entry.standby = { destination: opts.destination || 'trash',
      reason: opts.reason || 'effect', gen: this._standbyGenSeq };
    this._destroyedThisTurn = this._destroyedThisTurn || {};
    this._destroyedThisTurn[ownerIdx] = (this._destroyedThisTurn[ownerIdx] || 0) + 1;
    this._bumpEvent('destroyed', ownerIdx, 1, entry.cardId);
    this.log.push({ type: 'brave-destroy-standby', player: ownerIdx,
      cardId: entry.cardId, uid: entry.uid, hostUid });
    // Brave 自身破壞時/離場誘發：以宿主為 sourceInst 觸發其【合体中】外
    // 的破壞時條款近似（條款 raw 含破壊時/フィールドを離れるとき）。
    for (const clause of parseCardEffects(this.db.getCard(entry.cardId))) {
      if (/破壊時|フィールドを離れるとき/.test(clause.raw) && clause.actions.length) {
        this._enqueueClause(ownerIdx, host, clause);
      }
    }
    this._fireEventClauses(ownerIdx, /ブレイヴが破壊されたとき|合体.*ブレイヴ.*破壊/,
      { destroyedCard: this.db.getCard(entry.cardId) });
    if (!this._inCombat) this._sweepStandby();
    return entry;
  }

  // Brave 直接分離（效果用，不受主要步驟限制）；toHand 時回手牌
  _separateBraveDirect(ownerIdx, host, toHand) {
    const p = this._p(ownerIdx);
    const activeIdx = (host.bravedWith || []).findIndex((b) => !b.standby);
    if (activeIdx === -1) return;
    const brave = host.bravedWith.splice(activeIdx, 1)[0];
    if (!brave) return;
    if (toHand) {
      p.hand.push(brave.cardId);
      this.log.push({ type: 'brave-bounce', player: ownerIdx, cardId: brave.cardId });
      return;
    }
    const braveCard = this.db.getCard(brave.cardId);
    const minCores = this._minCoresRequired(braveCard);
    const fromHost = Math.min(minCores, host.cores.length);
    host.cores.splice(0, fromHost);
    const fromReserve = Math.min(minCores - fromHost, p.reserve);
    const instance = { uid: brave.uid, cardId: brave.cardId, cores: Array(fromHost + fromReserve).fill(1), summonedTurn: this.turnNumber, exhausted: host.exhausted, blockedThisTurn: false, attackedThisTurn: false, awakened: false, kourinStack: [brave.cardId] };
    const { usedSoul } = this.spendReserve(p, fromReserve, { target: instance });
    if (fromHost + fromReserve < minCores) {
      if (usedSoul) this._setSoulCoreLocation(p, 'trash');
      p.cardTrash.push(brave.cardId);
      return;
    }
    p.field.push(instance);
    this.log.push({ type: 'brave-separate-effect', player: ownerIdx, cardId: brave.cardId });
    this._vanishIfBelowMinLevel(ownerIdx, host.uid);
  }

  // 連續型 BP 加成（『自分のアタックステップ』『アタック中』等條款的 bpPerCount／
  // 自身 bpModify），在 effectiveBp 即時計算，不寫入暫時修正避免重複疊加。
  _continuousBpBonus(instance) {
    if (this._computingBp) return 0;
    const card = this.db.getCard(instance.cardId);
    const ownerIdx = this.players.findIndex((pl) => pl.field.includes(instance));
    if (ownerIdx === -1) return 0;
    const isOwnTurn = this.activePlayerIndex === ownerIdx;
    let bonus = 0;
    for (const { clause } of this._allClauses(instance)) {
      if (!this._clauseLvActive(clause, instance)) continue;
      const t = clause.trigger;
      const active =
        (t === 'attackStepOwn' && isOwnTurn && this.currentStep === 'attack') ||
        (t === 'attackStepOpp' && !isOwnTurn && this.currentStep === 'attack') ||
        (t === 'attackStepBoth' && this.currentStep === 'attack') ||
        (t === 'turnOwn' && isOwnTurn) ||
        (t === 'turnOpp' && !isOwnTurn) ||
        (t === 'turnBoth') ||
        (t === 'mainStepOwn' && isOwnTurn && ['main', 'main2'].includes(this.currentStep));
      if (!active) continue;
      for (const action of clause.actions) {
        if (action.type === 'bpPerCount') {
          const perText = action.perText || '';
          const count = this._p(ownerIdx).field.filter((c) => {
            const cc = this.db.getCard(c.cardId);
            if (perText.includes('継召')) return (cc.text || '').includes('継召');
            // 批次9：疲労状態の自分のスピリット1体につき
            if (perText.includes('疲労状態')) return c.exhausted;
            const fam = perText.match(/系統[:：]?「([^」]+)」/);
            if (fam) return (cc.family || []).includes(fam[1]);
            return Game.COMBAT_TYPES.includes(cc.type);
          }).length;
          bonus += action.amount * count;
        } else if (action.type === 'bpModify' && action.side === 'self') {
          bonus += action.amount;
        }
      }
    }
    return bonus;
  }

  // ---- Brave 合體 / 分離 ----
  // 規則要點（對照官方/ wiki）：主要步驟合體/交換/分離；1隻精靈原則上合體
  // 1個 Brave（左右合體可2個）；合體時 Brave 身上的核心移到合體精靈上；
  // 任一方疲勞則合體後疲勞；合體精靈 BP 加 Brave 的合體BP（資料無此欄位，
  // 以 Brave 印刷 BP 近似，多數卡兩者相同）、符號/顏色/【合体中】效果繼承；
  // 合體精靈離場時 Brave 可付 Lv1 核心留在場上（自動保留，核心不足進棄卻）。

  canBrave(braveCard, hostInst) {
    if (hostInst.isClone) return false; // 分身は合体できない
    const hostCard = this.db.getCard(hostInst.cardId);
    if (hostCard.type === 'brave') return false;
    const conds = parseCombineCondition(braveCard.text || '');
    if (!conds) return hostCard.type === 'spirit';
    return conds.some((cond) => conditionMatches(cond, hostCard, this.levelOf(hostInst)));
  }

  _braveCapacity(hostInst, braveCard) {
    const current = hostInst.bravedWith || [];
    if (!current.length) return true;
    // 批次10：合体可能なブレイヴ数に数えない
    if (parseCardEffects(braveCard).some((c) =>
      c.actions.some((a) => a.type === 'braveCapacityIgnore'))) return true;
    // 批次5：ブレイヴNつまでと合体できる
    let capacity = 2;
    for (const { clause } of this._allClauses(hostInst)) {
      for (const a of clause.actions) if (a.type === 'braveCapacity') capacity = Math.max(capacity, a.count);
    }
    // 批次10：追加で合体できる（Brave自身條款）
    for (const clause of parseCardEffects(braveCard)) {
      for (const a of clause.actions) {
        if (a.type === 'braveCapacity') capacity = Math.max(capacity, a.count);
      }
    }
    if (current.length >= capacity) return false;
    if (current.length >= 2 && capacity <= 2) return false;
    const leftRight = /左右合体|左合体|右合体/;
    return leftRight.test(braveCard.text || '')
      || current.some((b) => leftRight.test(this.db.getCard(b.cardId).text || ''));
  }

  combineBrave(playerIdx, braveUid, hostUid) {
    this._assertGameRunning();
    this._assertNoPendingChoice();
    if (playerIdx !== this.activePlayerIndex) throw new Error('現在不是你的回合');
    if (!['main', 'main2'].includes(this.currentStep)) throw new Error('合體只能在主要步驟進行');
    const p = this._p(playerIdx);
    const braveIdx = p.field.findIndex((c) => c.uid === braveUid);
    const host = p.field.find((c) => c.uid === hostUid);
    if (braveIdx === -1) throw new Error('找不到場上的 Brave');
    if (!host) throw new Error('找不到合體對象');
    if (host.standby || p.field[braveIdx].standby) throw new Error('待機狀態的卡不能合體'); // 批次40
    const braveInst = p.field[braveIdx];
    if (braveInst.isClone || host.isClone) {
      throw new Error('效果限制：分身スピリットは合体できない');
    }
    const braveCard = this.db.getCard(braveInst.cardId);
    if (braveCard.type !== 'brave') throw new Error('這張卡不是 Brave');
    const ignoreCombine = this._allClauses(host).some(({ clause }) =>
      clause.actions.some((a) => a.type === 'combineIgnoreCondition'));
    if (!ignoreCombine && !this.canBrave(braveCard, host)) throw new Error('不滿足合體條件');
    // 批次5：合體限制與合體條件費用提升（任一場上條款）
    for (let idx = 0; idx < 2; idx++) {
      for (const inst of this._p(idx).field) {
        for (const { clause } of this._allClauses(inst)) {
          if (!this._clauseLvActive(clause, inst)) continue;
          for (const a of clause.actions) {
            if (a.type === 'combineRestriction'
                && (a.both || idx !== playerIdx)
                && (a.costMax == null || this.db.getCard(host.cardId).cost <= a.costMax)) {
              throw new Error('效果限制：不能合體');
            }
            if (a.type === 'combineConditionUp' && idx !== playerIdx
                && this.db.getCard(host.cardId).cost < a.costMin) {
              throw new Error('效果限制：合體條件費用不足');
            }
          }
        }
      }
    }
    if (!this._braveCapacity(host, braveCard)) throw new Error('這隻精靈已合體上限');
    p.field.splice(braveIdx, 1);
    host.cores.push(...braveInst.cores); // Brave 核心移到合體精靈上
    host.exhausted = host.exhausted || braveInst.exhausted;
    host.bravedWith = [...(host.bravedWith || []), { uid: braveInst.uid, cardId: braveInst.cardId }];
    this._bumpEvent('combined', playerIdx, 1, braveInst.cardId);
    this.log.push({ type: 'brave-combine', player: playerIdx, cardId: braveInst.cardId, hostUid });
    // 【合体時】效果
    for (const clause of parseCardEffects(braveCard)) {
      if (/合体時/.test(clause.raw) && clause.actions.length) {
        this._enqueueClause(playerIdx, host, clause);
      }
    }
    this._processEffects();
    return host;
  }

  separateBrave(playerIdx, hostUid, braveCardId = null) {
    this._assertGameRunning();
    this._assertNoPendingChoice();
    if (playerIdx !== this.activePlayerIndex) throw new Error('現在不是你的回合');
    if (!['main', 'main2'].includes(this.currentStep)) throw new Error('分離只能在主要步驟進行');
    const p = this._p(playerIdx);
    // 批次10：相手はブレイヴをスピリット状態にできない
    const stateLocked = this._p(this.opponentIndex(playerIdx)).field.some((inst) =>
      this._allClauses(inst).some(({ clause }) =>
        this._clauseLvActive(clause, inst)
        && clause.actions.some((a) => a.type === 'braveStateLock')));
    if (stateLocked) throw new Error('效果限制：Brave不能變成精靈狀態');
    const host = p.field.find((c) => c.uid === hostUid);
    if (!host?.bravedWith?.length) throw new Error('這隻精靈沒有合體 Brave');
    const idx = braveCardId
      ? host.bravedWith.findIndex((b) => b.cardId === braveCardId && !b.standby)
      : host.bravedWith.findIndex((b) => !b.standby);
    if (idx === -1) throw new Error('找不到該 Brave（待機中的 Brave 不能分離）');
    const [brave] = host.bravedWith.splice(idx, 1);
    const braveCard = this.db.getCard(brave.cardId);
    const minCores = this._minCoresRequired(braveCard);
    const fromHost = Math.min(minCores, host.cores.length);
    host.cores.splice(0, fromHost);
    const fromReserve = Math.min(minCores - fromHost, p.reserve);
    const placed = fromHost + fromReserve;
    const instance = { uid: brave.uid, cardId: brave.cardId, cores: Array(placed).fill(1), summonedTurn: this.turnNumber, exhausted: host.exhausted, blockedThisTurn: false, attackedThisTurn: false, awakened: false, kourinStack: [brave.cardId] };
    const { usedSoul } = this.spendReserve(p, fromReserve, { target: instance });
    if (placed < minCores) {
      if (usedSoul) this._setSoulCoreLocation(p, 'trash');
      p.cardTrash.push(brave.cardId);
      this.log.push({ type: 'brave-separate-trash', player: playerIdx, cardId: brave.cardId, hostUid });
      return null;
    }
    p.field.push(instance);
    this.log.push({ type: 'brave-separate', player: playerIdx, cardId: brave.cardId, hostUid });
    this._vanishIfBelowMinLevel(playerIdx, hostUid);
    return instance;
  }

  // 合體精靈離場時 Brave 留場（自動：付 Lv1 核心就保留，否則進棄卻）
  _releaseBraves(playerIdx, hostInst) {
    if (!hostInst.bravedWith?.length) return;
    const p = this._p(playerIdx);
    // 批次16：ブレイヴはフィールドに残せない
    const releaseLocked = this._scanFieldActions('braveReleaseLock',
      { checkCondition: false })
      .some(({ idx }) => idx !== playerIdx);
    if (releaseLocked) {
      for (const brave of hostInst.bravedWith) p.cardTrash.push(brave.cardId);
      hostInst.bravedWith = [];
      this.log.push({ type: 'brave-release-locked', player: playerIdx });
      return;
    }
    for (const brave of hostInst.bravedWith) {
      if (brave.standby) { // 批次41：待機Brave隨宿主離場直接進目的地，不留場
        const dest = brave.standby.destination;
        if (dest === 'hand') p.hand.push(brave.cardId);
        else if (dest === 'exile') p.exileZone = [...(p.exileZone || []), brave.cardId];
        else p.cardTrash.push(brave.cardId);
        this.log.push({ type: 'brave-standby-leave', player: playerIdx, cardId: brave.cardId });
        continue;
      }
      const braveCard = this.db.getCard(brave.cardId);
      const minCores = this._minCoresRequired(braveCard);
      if (p.reserve >= minCores) {
        const instance = { uid: brave.uid, cardId: brave.cardId, cores: Array(minCores).fill(1), summonedTurn: this.turnNumber, exhausted: hostInst.exhausted, blockedThisTurn: false, attackedThisTurn: false, awakened: false, kourinStack: [brave.cardId] };
        this.spendReserve(p, minCores, { target: instance });
        p.field.push(instance);
        this.log.push({ type: 'brave-stays', player: playerIdx, cardId: brave.cardId });
      } else {
        p.cardTrash.push(brave.cardId);
        this.log.push({ type: 'brave-trash', player: playerIdx, cardId: brave.cardId });
      }
    }
    hostInst.bravedWith = [];
  }

  instanceColors(instance) {
    const colors = new Set([...(this.db.getCard(instance.cardId).colors || []),
      ...(instance.extraColors || [])]);
    for (const b of this._activeBraves(instance)) {
      for (const c of this.db.getCard(b.cardId).colors || []) colors.add(c);
    }
    // 批次5：色のスピリットとしても扱う
    for (const { clause } of this._allClauses(instance)) {
      if (!this._clauseLvActive(clause, instance)) continue;
      for (const a of clause.actions) {
        if (a.type === 'colorTreat' && !a.scope) for (const c of a.colors) colors.add(c);
      }
    }
    // 批次15：雙方全體色視為（すべての色とシンボルは色として扱う）
    for (let idx = 0; idx < 2; idx++) {
      for (const inst of this._p(idx).field) {
        if (inst === instance) continue;
        for (const { clause } of this._allClauses(inst)) {
          if (!this._clauseLvActive(clause, inst)) continue;
          for (const a of clause.actions) {
            if (a.type === 'colorTreat' && a.scope === 'bothAll') {
              for (const c of a.colors) colors.add(c);
            }
            // 批次16：雙方據點符號色視為
            if (a.type === 'colorTreat' && a.scope === 'bothNexus'
                && this.db.getCard(instance.cardId).type === 'nexus') {
              for (const c of a.colors) colors.add(c);
            }
          }
        }
      }
    }
    // 批次16：手元ブレイヴの色すべてを得る/色指定視為（自動選場上最常見色）
    const ownerIdxCol = this._ownerIdxOf(instance);
    if (ownerIdxCol !== -1) {
      for (const { clause } of this._allClauses(instance)) {
        for (const a of clause.actions) {
          if (a.type !== 'colorTreat') continue;
          if (a.scope === 'selfHandBraveColors') {
            for (const id of this._p(ownerIdxCol).hand) {
              const c = this.db.getCard(id);
              if (c.type === 'brave') for (const col of c.colors || []) colors.add(col);
            }
          }
          if (a.scope === 'ownTargetChoose') {
            const counts = {};
            for (const c of this._p(ownerIdxCol).field) {
              for (const col of this.db.getCard(c.cardId).colors || []) {
                counts[col] = (counts[col] || 0) + 1;
              }
            }
            const best = Object.entries(counts).sort((x, y) => y[1] - x[1])[0]?.[0];
            if (best) colors.add(best);
          }
        }
      }
    }
    return [...colors];
  }

  instanceSymbolCount(instance) {
    // 批次5：符號固定（自身條款/結算指定/對手全體條款）優先於加成
    if (instance.symbolSetOverride != null && instance.symbolSetTurn === this.turnCounter) {
      return instance.symbolSetOverride;
    }
    for (const { clause } of this._allClauses(instance)) {
      if (!this._clauseLvActive(clause, instance)) continue;
      for (const a of clause.actions) {
        if (a.type === 'symbolSet' && a.scope === 'self') return a.count;
      }
    }
    const ownerIdx = this.players.findIndex((pl) => pl.field.includes(instance));
    let total = this.symbolCount(this.db.getCard(instance.cardId)) + (instance.symbolBonus || 0);
    // 批次15：ブレイヴのシンボルをNに固定する
    let braveSymbolFix = null;
    for (const { clause } of this._allClauses(instance)) {
      for (const a of clause.actions) {
        if (a.type === 'symbolSet' && a.scope === 'brave') braveSymbolFix = a.count;
      }
    }
    if (braveSymbolFix != null && this._activeBraves(instance).length) {
      total += braveSymbolFix;
    } else {
      for (const b of this._activeBraves(instance)) total += this.symbolCount(this.db.getCard(b.cardId));
    }
    // 無觸發時機的符號追加條款（スピリットソウル等）連續生效
    for (const { clause } of this._allClauses(instance)) {
      if (clause.trigger !== null || !this._clauseLvActive(clause, instance)) continue;
      for (const a of clause.actions) if (a.type === 'symbolAdd' && !a.scope) total += a.count;
    }
    if (ownerIdx !== -1) {
      for (const inst of this._p(this.opponentIndex(ownerIdx)).field) {
        for (const { clause } of this._allClauses(inst)) {
          if (!this._clauseLvActive(clause, inst)) continue;
          for (const a of clause.actions) {
            if (a.type === 'symbolSet' && a.scope === 'opponentAll') return a.count;
            if (a.type === 'symbolAdd' && a.scope === 'opponentAll') total += a.count;
          }
        }
      }
      // 批次16：符號固定/追加/竊取全體型
      const cardSym = this.db.getCard(instance.cardId);
      for (const { idx, inst, action } of this._scanFieldActions('symbolSet',
        { checkCondition: false })) {
        if (action.scope === 'bothNexusGod' || action.scope === 'bothNexus') {
          if (cardSym.type === 'nexus') return action.count;
        }
        if (idx !== ownerIdx) continue;
        if (action.scope === 'ownNamedAll' && action.name
            && this._instanceNames(instance).some((n) => n.includes(action.name))) {
          return action.count;
        }
        if (action.scope === 'ownBpMinAll' && action.bpMin != null
            && this.effectiveBp(instance) >= action.bpMin) {
          return action.count;
        }
        if (action.scope === 'ownAll'
            && (!action.color || this.instanceColors(instance).includes(action.color))) {
          return action.count;
        }
      }
      for (const { idx, inst, action } of this._scanFieldActions('symbolAdd',
        { checkCondition: false })) {
        if (idx !== ownerIdx || inst === instance) continue;
        if (action.scope === 'ownFamilyAll' && action.family
            && this._instanceFamilies(instance).includes(action.family)) {
          total += action.perSourceSymbol
            ? this.symbolCount(this.db.getCard(inst.cardId)) : (action.count || 1);
        }
      }
    }
    return Math.max(0, total);
  }

  // 批次16：核心數視為（コアがN個置かれているものとして扱う）
  _coreCountOf(instance) {
    let n = instance.cores.length;
    for (const { clause } of this._allClauses(instance)) {
      for (const a of clause.actions) {
        if (a.type === 'coreCountTreat' && a.count != null) n = a.count;
      }
    }
    return n;
  }

  // 批次16：場上符號總數（含符號竊取 symbolSteal）
  fieldSymbolCount(playerIdx) {
    let total = this._p(playerIdx).field
      .reduce((sum, c) => sum + this.instanceSymbolCount(c), 0);
    // 批次16：トラッシュにあるこのカードのシンボルは【K】使用時
    // フィールドにあるものとして扱う
    for (const id of this._p(playerIdx).cardTrash) {
      const card = this.db.getCard(id);
      for (const clause of parseCardEffects(card)) {
        for (const a of clause.actions) {
          if (a.type !== 'colorSymbolTreat' || !a.trashKeyword) continue;
          const kw = this._keywordFiredTurn?.[playerIdx];
          if (kw && kw.turn === this.turnCounter
              && kw.keywords.includes(a.trashKeyword)) {
            total += this.symbolCount(card);
          }
        }
      }
    }
    for (const { idx, action } of this._scanFieldActions('symbolSteal',
      { checkCondition: false })) {
      if (idx !== playerIdx) continue;
      const oppField = this._p(this.opponentIndex(playerIdx)).field;
      for (const c of oppField) {
        const match = action.nexus
          ? this.db.getCard(c.cardId).type === 'nexus'
          : (!action.family || this._instanceFamilies(c).includes(action.family));
        if (match) total += this.symbolCount(this.db.getCard(c.cardId));
      }
    }
    return total;
  }

  // 場上實例的全部效果條款：本體 + 合體 Brave【合体中】+ 煌臨元【煌臨中】
  // 批次41：Brave 單獨待機——合體中 Brave 被單獨破壞/離場時，entry 掛
  // standby 留在宿主上（誘發結算完 sweep 才進棄牌區），但加成即時停止：
  // BP/顏色/符號/【合体中】效果一律只計 active（非待機）Brave。
  _activeBraves(instance) {
    return (instance.bravedWith || []).filter((b) => !b.standby);
  }

  _allClauses(instance) {
    // 批次5：效果喪失（このターン中、効果すべてを失う）
    if (instance.effectsLostTurn != null && instance.effectsLostTurn === this.turnCounter) return [];
    const result = parseCardEffects(this.db.getCard(instance.cardId))
      .map((clause) => ({ clause, inherited: false }));
    for (const b of this._activeBraves(instance)) {
      for (const clause of parseCardEffects(this.db.getCard(b.cardId))) {
        if (/合体中/.test(clause.raw)) result.push({ clause, inherited: true });
      }
    }
    for (const stackId of (instance.kourinStack || []).slice(0, -1)) {
      for (const clause of parseCardEffects(this.db.getCard(stackId))) {
        if (/煌臨中/.test(clause.raw)) result.push({ clause, inherited: true });
      }
    }
    return result;
  }

  // ---- 召喚條件檢查（僅究極卡需要；一般精靈/據點沒有這道檢查） ----
  // 回傳 { sacrificeUids }：條件類型是 'sacrifice' 時，實際要犧牲的卡片 uid 清單。
  _checkSummonCondition(playerIdx, card, extra = {}) {
    // 批次16：コストN以下のスピリットでは召喚条件を満たせない
    const condLock = this._scanFieldActions('summonConditionLock',
      { checkCondition: false })[0]?.action;
    if (condLock && card.type === 'ultimate' && extra.sacrificeUids?.length) {
      const p0 = this._p(playerIdx);
      const bad = extra.sacrificeUids.some((uid) => {
        const inst = p0.field.find((c) => c.uid === uid);
        return inst && this.db.getCard(inst.cardId).cost <= condLock.costMax;
      });
      if (bad) {
        throw new Error(`效果限制：コスト${condLock.costMax}以下のスピリットでは召喚条件を満たせない`);
      }
    }
    const cond = card.summonCondition;
    if (!cond || cond.type === 'always') return { sacrificeUids: [] };
    const p = this._p(playerIdx);

    if (cond.type === 'sacrifice') {
      const uids = extra.sacrificeUids || [];
      if (uids.length < cond.value) {
        throw new Error(`召喚條件不足：需犧牲自己場上 ${cond.value} 張卡片${cond.text ? '（' + cond.text + '）' : ''}`);
      }
      for (const uid of uids) {
        if (!p.field.some((c) => c.uid === uid)) throw new Error('犧牲對象必須是自己場上的卡片');
      }
      return { sacrificeUids: uids.slice(0, cond.value) };
    }
    if (cond.type === 'ownFieldBpAtLeast') {
      const ok = p.field.some((c) => this.effectiveBp(c) >= cond.value);
      if (!ok) throw new Error(`召喚條件不足：自己場上需要有一張 BP ${cond.value} 以上的卡片${cond.text ? '（' + cond.text + '）' : ''}`);
      return { sacrificeUids: [] };
    }
    if (cond.type === 'lifeAtMost') {
      if (p.life > cond.value) throw new Error(`召喚條件不足：生命核心需在 ${cond.value} 個以下${cond.text ? '（' + cond.text + '）' : ''}`);
      return { sacrificeUids: [] };
    }
    throw new Error(`未知的召喚條件類型: ${cond.type}`);
  }

  // 官方「軽減コスト」機制：自己場上如果有跟這張卡「減輕標誌」同色的標誌，
  // 就能折抵費用，折抵到不能超額支付；規則明講「若可減輕費用，則必須進行
  // 減輕」（強制，不能選擇不減）。可折抵的上限是這張卡印刷的減輕標誌張數
  // （costAlleviationCount，從列表頁圖示數量算出的真實資料），受限於自己
  // 場上目前有幾張同色的卡（近似「場上同色標誌數量」，用「場上該色卡片數」
  // 當代理值，實際規則的「標誌」是否恰好等於卡片顏色數尚未逐字確認）。
  // 批次33：補充卡 costSymbols 多色拆分已補齊（官方詳細頁輕減圖示），
  // 有 costSymbols 時逐符號計算：六色各以場上同色卡數為限、◇(all) 以場上
  // 卡總數為限、神(god) 以場上契約卡/Nexus 數近似、極(ultimate) 以場上
  // 究極數近似。舊卡 costSymbols 為空，維持單色 costAlleviationColor 路徑。
  // 批次37：場上某色符號總數（雙符號卡計2、多色卡各色計其符號數；
  // 符號數資料 symbolCount 為總數，多色卡以每色至少1、餘數歸第一色近似）。
  _fieldSymbolCount(playerIdx, color) {
    let total = 0;
    for (const inst of this._p(playerIdx).field) {
      const colors = this.instanceColors(inst);
      if (!colors.includes(color)) continue;
      const n = this.symbolCount(this.db.getCard(inst.cardId)) + (inst.symbolBonus || 0);
      total += colors.length <= 1 ? n : (color === colors[0] ? Math.max(1, n - (colors.length - 1)) : 1);
      for (const b of inst.bravedWith || []) {
        const bc = this.db.getCard(b.cardId);
        if ((bc.colors || []).includes(color)) total += this.symbolCount(bc);
      }
    }
    return total;
  }

  // 批次37：《継召》— 棄牌區 EX 符號卡（標準賽新卡，blockIcon 英字且
  // 具符號者）可除外來填補輕減符號。回傳可除外清單（cardId 陣列）。
  _keishoTrashExCards(playerIdx) {
    return this._p(playerIdx).cardTrash.filter((id) => {
      const c = this.db.getCard(id);
      return c && /^<[A-Z]>/.test(c.blockIcon || '') && this.symbolCount(c) > 0
        && ['spirit', 'nexus', 'ultimate', 'brave'].includes(c.type);
    });
  }

  _hasKeisho(card) {
    // 批次116：中文譯名《繼召》（text-zh 72 張）同類問題，一併相容。
    return /《[継繼]召》/.test(`${card.text || ''} ${card.textZh || ''}`);
  }

  _costAlleviationAmount(playerIdx, card) {
    const p = this._p(playerIdx);
    // 批次33：多色輕減逐符號媒合（無 costSymbols 回傳 null 走舊路徑）
    const symbolMatched = () => {
      const syms = card.costSymbols || {};
      const keys = Object.keys(syms);
      if (!keys.length) return null;
      let matched = 0; let limit = 0;
      for (const [k, n] of Object.entries(syms)) {
        limit += n;
        let avail;
        if (k === 'all') avail = p.field.length;
        else if (k === 'god') avail = p.field.filter((inst) => {
          const c = this.db.getCard(inst.cardId);
          return c.contractCard || c.type === 'nexus';
        }).length;
        else if (k === 'ultimate') avail = p.field.filter((inst) =>
          this.db.getCard(inst.cardId).type === 'ultimate').length;
        else avail = this._fieldSymbolCount(playerIdx, k);
        matched += Math.min(n, avail);
      }
      return { matched, limit };
    };
    // 批次16：軽減シンボルを増やすことができない
    if (this._scanFieldActions('alleviationLock').some(({ idx, action }) =>
      action.both || idx !== playerIdx)) {
      const sm = symbolMatched();
      if (sm) return sm.matched;
      const baseLimit0 = card.costAlleviationColor
        ? (card.costAlleviationCount || 1) : 0;
      if (!card.costAlleviationColor) return 0;
      const matching0 = this._fieldSymbolCount(playerIdx, card.costAlleviationColor);
      return Math.min(matching0, baseLimit0);
    }
    // 批次9：軽減シンボル色を与える（系統/關鍵字/種類範圍內上限增加）
    let give = 0, giveColor = null;
    const giveMatches = (a) =>
      (!a.families || a.families.some((f) => (card.family || []).includes(f)))
      && (!a.keyword || (card.text || '').includes(`【${a.keyword}`))
      && (!a.cardType || card.type === a.cardType);
    for (const inst of p.field) {
      for (const { clause } of this._allClauses(inst)) {
        if (!this._clauseLvActive(clause, inst)) continue;
        for (const a of clause.actions) {
          if (a.type === 'alleviationGive' && !a.selfOnly && giveMatches(a)) {
            give += a.count; giveColor = a.color;
          }
        }
      }
    }
    for (const clause of parseCardEffects(card)) {
      for (const a of clause.actions) {
        if (a.type === 'alleviationGive' && a.selfOnly) {
          give += a.count; giveColor = a.color;
        }
      }
    }
    const sm = symbolMatched();
    if (!card.costAlleviationColor && !sm && !give) return 0;
    const alleviationColor = card.costAlleviationColor || giveColor;
    let matchingFieldCount = sm ? sm.matched
      : this._fieldSymbolCount(playerIdx, alleviationColor);
    // 「軽減シンボルを満たす」條款：視為多 N 個符合的符號
    // 批次10：系統限定/場上關鍵字魔法枚數分/ミラージュ設置中條件
    for (const inst of [...p.field, ...p.mirageZone]) {
      for (const { clause } of this._allClauses(inst)) {
        for (const a of clause.actions) {
          if (a.type !== 'alleviationTreat') continue;
          if (a.family && !(card.family || []).includes(a.family)) continue;
          if (a.mirageColor && !p.mirageZone.some((c) =>
            (this.db.getCard(c.cardId).colors || []).includes(a.mirageColor))) continue;
          if (a.perFieldMagicKeyword) {
            matchingFieldCount += [...p.field, ...p.mirageZone].filter((c) =>
              (this.db.getCard(c.cardId).text || '')
                .includes(`【${a.perFieldMagicKeyword}`)).length
              * (a.count || 1);
          } else {
            matchingFieldCount += a.count || 1;
          }
        }
      }
    }
    // 自身條款的軽減シンボルすべてを満たす（召喚時條件以 playingCard 判定）
    for (const clause of parseCardEffects(card)) {
      for (const a of clause.actions) {
        if (a.type !== 'alleviationTreat') continue;
        if (/使用していたなら|召喚する時/.test(clause.body)
            && !this._conditionMet(clause, playerIdx,
              { uid: 'allev', cardId: card.id, cores: [], kourinStack: [card.id] },
              { playingCard: card })
            && !/マジックカードを使用していたなら/.test(clause.body)) continue;
        if (/マジックカードを使用していたなら/.test(clause.body)) {
          const mu = this._magicUsedTurn?.[playerIdx];
          const colorM = clause.body.match(/(赤|緑|紫|白|青|黄)のマジックカードを使用していたなら/);
          const colorMap = { 赤: 'red', 緑: 'green', 紫: 'purple', 白: 'white', 青: 'blue', 黄: 'yellow' };
          const ok = mu && mu.turn === this.turnCounter && mu.cardIds.some((id) =>
            !colorM || (this.db.getCard(id).colors || []).includes(colorMap[colorM[1]]));
          if (!ok) continue;
        }
        matchingFieldCount += a.count || 1;
      }
    }
    const baseLimit = sm ? sm.limit : (card.costAlleviationColor
      ? (card.costAlleviationCount || 1) : 0);
    let matched = Math.min(matchingFieldCount, baseLimit + give);
    // 批次37：《継召》場上符號不足的輕減額度，可除外棄牌區 EX 符號卡
    // 填補（每張以其符號數計、顏色須符合輕減色；多色輕減以總額近似）。
    if (this._hasKeisho(card) && matched < baseLimit + give) {
      const need = baseLimit + give - matched;
      let exSymbols = 0;
      for (const id of this._keishoTrashExCards(playerIdx)) {
        const c = this.db.getCard(id);
        if (!sm && alleviationColor && !(c.colors || []).includes(alleviationColor)) continue;
        exSymbols += this.symbolCount(c);
        if (exSymbols >= need) break;
      }
      matched += Math.min(need, exSymbols);
    }
    return matched;
  }

  // ---- 主要步驟：從手牌打出卡片 ----
  // extra.sacrificeUids：究極卡若召喚條件是「犧牲場上卡片」，在此傳入要犧牲的 uid 清單。
  _textSummonConditionMet(playerIdx, card) {
    const p = this._p(playerIdx);
    if (p.field.some((inst) => this._allClauses(inst).some(({ clause }) =>
      clause.actions.some((a) => a.type === 'summonConditionIgnore')))) return true;
    for (const clause of parseCardEffects(card)) {
      const m = clause.body.match(/召喚条件[:：]([^》]+)/);
      if (!m) continue;
      const cond = m[1];
      let mm;
      if ((mm = cond.match(/コスト(\d+)以上の自分のスピリット(\d+)体以上/))) {
        const n = p.field.filter((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)
          && this.db.getCard(c.cardId).cost >= Number(mm[1])).length;
        if (n < Number(mm[2])) return false;
      } else if ((mm = cond.match(/自分のライフ(\d+)以下/))) {
        if (p.life > Number(mm[1])) return false;
      } else if ((mm = cond.match(/自分のライフ(\d+)以上/))) {
        if (p.life < Number(mm[1])) return false;
      } else if ((mm = cond.match(/自分の(赤|緑|紫|白|青|黄)スピリット(\d+)体以上/))) {
        const colorMap = { 赤: 'red', 緑: 'green', 紫: 'purple', 白: 'white', 青: 'blue', 黄: 'yellow' };
        const n = p.field.filter((c) => this.instanceColors(c).includes(colorMap[mm[1]])).length;
        if (n < Number(mm[2])) return false;
      } else if ((mm = cond.match(/自分のスピリット(\d+)体以上/))) {
        const n = p.field.filter((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)).length;
        if (n < Number(mm[1])) return false;
      }
      // 其他條件型式（魂狀態/新生等）暫不強制，避免誤擋
    }
    return true;
  }

  // 批次37：《継召》實際打出時，把填補輕減所需的棄牌區 EX 符號卡除外。
  // 場上符號已足夠時不除外（官方「できる」可選；本引擎以最省資源為準，
  // 僅在需要時除外，張數以填滿額度為止）。
  _exileKeishoCards(playerIdx, card, alleviation) {
    if (!this._hasKeisho(card) || alleviation <= 0) return 0;
    const p = this._p(playerIdx);
    // 場上可填額度（不含継召）：以輕減色符號數近似
    const color = card.costAlleviationColor || (card.colors || [])[0];
    const fieldAvail = color ? this._fieldSymbolCount(playerIdx, color) : 0;
    let need = alleviation - Math.min(alleviation, fieldAvail);
    if (need <= 0) return 0;
    let exiled = 0;
    for (let i = 0; i < p.cardTrash.length && need > 0;) {
      const id = p.cardTrash[i];
      const c = this.db.getCard(id);
      const isEx = c && /^<[A-Z]>/.test(c.blockIcon || '')
        && ['spirit', 'nexus', 'ultimate', 'brave'].includes(c.type)
        && (!color || (c.colors || []).includes(color));
      if (!isEx) { i++; continue; }
      p.cardTrash.splice(i, 1);
      p.exileZone = [...(p.exileZone || []), id];
      need -= this.symbolCount(c);
      exiled++;
      this.log.push({ type: 'keisho-exile', player: playerIdx, cardId: id });
    }
    return exiled;
  }

  playCard(playerIdx, handIndex, extra = {}) {
    this._expireBurstHint('playCard'); // 批次39 爆發窗口過期
    this._assertGameRunning();
    this._assertNoPendingChoice();
    this.pendingBurstHint = null;
    const p = this._p(playerIdx);
    // 批次10：トラッシュ/デッキ表向きのこのカードは使用できる
    const fromZone = extra.fromZone || null;
    const zoneCards = fromZone === 'trash' ? p.cardTrash
      : fromZone === 'deckTop' ? p.deck : p.hand; // 手元以手牌近似
    const cardId = zoneCards[handIndex];
    if (!cardId) throw new Error('手牌索引無效');
    const card = this.db.getCard(cardId);
    if (fromZone) {
      const clause = parseCardEffects(card).find((c) =>
        c.actions.some((a) => a.type === 'playFromZone' && a.zone === fromZone));
      if (!clause) throw new Error('這張卡不能從該區域使用');
      if (!this._conditionMet(clause, playerIdx,
        { uid: 'fromzone', cardId, cores: [], kourinStack: [cardId] })) {
        throw new Error('未滿足從該區域使用的條件');
      }
    }

    if (card.type === 'magic' && this.currentStep === 'attack') {
      // 批次10：フラッシュ効果を使えない
      const flashLocked = this.players.some((pl, plIdx) => pl.field.some((inst) =>
        this._allClauses(inst).some(({ clause }) =>
          this._clauseLvActive(clause, inst)
          && clause.actions.some((a) => a.type === 'flashLock'
            && (a.target === 'both' || plIdx !== playerIdx)
            && (!a.battleOnly || this.pendingAttack))
          && this._conditionMet(clause, plIdx, inst))));
      if (flashLocked) throw new Error('效果限制：不能使用Flash效果');
      const clauses = parseCardEffects(card).filter((c) => c.kind === 'magicMain' || c.kind === 'magicFlash');
      if (clauses.length && !clauses.some((c) => c.kind === 'magicFlash')) {
        throw new Error('這張魔法只能在主要步驟使用');
      }
      this._assertFlashPriority(playerIdx);
    }

    if (card.type !== 'magic' && this.currentStep === 'attack') {
      throw new Error('召喚/配置只能在主要步驟進行');
    }

    // 批次5：打出限制條款（召喚/魔法/手札使用不可）
    if (this._playRestrictionBlocks(playerIdx, card, fromZone)) {
      throw new Error('效果限制：這張卡目前不能打出');
    }
    // 真實卡《召喚条件：...》強制檢查（可解析的子集）
    if (['spirit','nexus','ultimate','brave'].includes(card.type) && !this._textSummonConditionMet(playerIdx, card)) {
      throw new Error('未滿足這張卡的召喚條件');
    }
    let sacrificeUids = [];
    if (card.type === 'ultimate') {
      ({ sacrificeUids } = this._checkSummonCondition(playerIdx, card, extra));
    }

    // Brave 可單獨召喚上場（合體 Brave 尚未實作，見 README 限制）。
    const isFieldCard = ['spirit', 'nexus', 'ultimate', 'brave'].includes(card.type);
    // 官方規則：召喚/配置時，付完費用後還要另外從預備區放置能量，達到卡片
    // 「維持最低Lv所需的能量數量」（一般卡最低Lv1，終極靈魂卡最低Lv3）。
    // 這是召喚程序本身的一部分，跟支付費用是兩件分開的事，沒有 bpLevels
    // 資料的卡（目前僅示範卡池）這個最低需求視為0，維持向下相容。
    const { finalCost, minCores, alleviation } = this.playCost(playerIdx, card);

    if (this._fieldPayLocked(playerIdx)) {
      if (p.reserve < finalCost + minCores) {
        throw new Error('效果限制：費用必須全部從儲備支付，儲備核心不足');
      }
    } else if (this._reservePayLocked(playerIdx)) {
      if (this._fieldPayableCores(playerIdx) < finalCost + minCores) {
        throw new Error('效果限制：不能從儲備支付費用，場上可支付核心不足');
      }
    } else if (p.reserve + this._fieldPayableCores(playerIdx) < finalCost + minCores) {
      throw new Error(
        `核心不足：需要 ${finalCost} 點費用${minCores > 0 ? `，加上召喚時要放置的最低 ${minCores} 個能量` : ''}（儲備＋場上超額核心合計不足）`
      );
    }

    // 批次16：魔法使用額外支付（生命核心/自己精靈疲勞）＋召喚除外支付
    if (card.type === 'magic') {
      for (const { idx, action } of this._scanFieldActions('magicUsePay')) {
        if (idx === playerIdx) continue;
        if (action.flashOnly && this.currentStep !== 'attack') continue;
        if (action.lifeCores) {
          if (p.life <= action.lifeCores) {
            throw new Error('效果限制：魔法使用需支付生命核心');
          }
          p.life -= action.lifeCores;
          p.coreTrash += action.lifeCores;
          this._recordLifeLost(playerIdx, action.lifeCores);
        }
        if (action.exhaustOwn) {
          const victim = p.field
            .filter((c) => !c.exhausted
              && Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type))
            .sort((a, b) => this.effectiveBp(a) - this.effectiveBp(b))[0];
          if (!victim) throw new Error('效果限制：魔法使用需疲勞自己精靈');
          victim.exhausted = true;
          this._bumpEvent('exhausted', playerIdx, 1, victim.cardId);
        }
      }
    }
    for (const clause of parseCardEffects(card)) {
      for (const a of clause.actions) {
        if (a.type === 'summonPayLock' && a.exileHandSpirit) {
          const hi = p.hand.findIndex((id, i) => i !== handIndex
            && this.db.getCard(id).type === 'spirit');
          if (hi === -1) {
            throw new Error('效果限制：手札スピリットを除外しなければ召喚できない');
          }
          const [exiledId] = p.hand.splice(hi, 1);
          p.exileZone = [...(p.exileZone || []), exiledId];
          if (hi < handIndex) handIndex--;
        }
        if (a.type === 'protection' && a.deployOnlyByName) {
          const ok = p.field.some((c) =>
            this._instanceNames(c).some((n) => n.includes(a.deployOnlyByName)));
          if (!ok) throw new Error('效果限制：指定効果以外では配置できない');
        }
      }
    }
    this._exileKeishoCards(playerIdx, card, alleviation);
    // 批次37：費用＋最低 Lv 核心一併規劃付費來源（場上核心可用）。
    const payPlan = this._planPayment(playerIdx, finalCost + minCores,
      extra.paySources || null);
    this._executePayment(playerIdx, payPlan, finalCost, null);
    this._pendingMinPayPlan = payPlan;
    if (alleviation > 0) this.log.push({ type: 'cost-alleviated', player: playerIdx, cardId, amount: alleviation });
    zoneCards.splice(handIndex, 1);

    if (isFieldCard) {
      for (const uid of sacrificeUids) {
        const idx = p.field.findIndex((c) => c.uid === uid);
        if (idx === -1) continue;
        const [inst] = p.field.splice(idx, 1);
        p.reserve += inst.cores.length; // 犧牲卡片身上的核心回儲備區
        p.cardTrash.push(inst.cardId);
        this.log.push({ type: 'sacrifice', player: playerIdx, cardId: inst.cardId, uid });
      }
      const instance = { uid: nextUid(), cardId, cores: [], summonedTurn: this.turnNumber, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, summonedFrom: extra.fromZone || 'hand', summonedStep: this.currentStep, paidFullCost: finalCost >= card.cost, kourinStack: [cardId] };
      if (minCores > 0) {
        // 批次37：最低 Lv 核心依付費規劃轉移（儲備或場上超額核心）。
        // _executePayment 已先付費用部分，此處補放置部分：重算剩餘來源。
        const plan = this._pendingMinPayPlan;
        this._pendingMinPayPlan = null;
        if (plan) {
          let need = minCores;
          for (const [uid, count] of plan._fieldLeft || []) {
            if (need <= 0) break;
            const inst = p.field.find((c) => c.uid === uid);
            if (!inst) continue;
            const take = Math.min(count, need, inst.cores.length);
            inst.cores.splice(0, take);
            for (let i = 0; i < take; i++) instance.cores.push(1);
            need -= take;
          }
          if (need > 0) {
            const fromReserve = Math.min(p.reserve, need);
            if (fromReserve > 0) {
              this.spendReserve(p, fromReserve, { target: instance });
              for (let i = 0; i < fromReserve; i++) instance.cores.push(1);
              need -= fromReserve;
            }
          }
          if (need > 0) throw new Error('核心不足，無法放置最低 Lv 核心');
        } else {
          this.spendReserve(p, minCores, { target: instance });
          for (let i = 0; i < minCores; i++) instance.cores.push(1);
        }
      }
      // 批次5：疲勞狀態召喚（自身條款或場上全體條款）
      const exhaustedSummon = parseCardEffects(card).some((c) =>
        c.actions.some((a) => a.type === 'exhaustedSummon'))
        || this.players.some((pl) => pl.field.some((inst) =>
          this._allClauses(inst).some(({ clause }) =>
            clause.actions.some((a) => a.type === 'exhaustedSummon' && a.scope === 'both'))));
      if (exhaustedSummon) instance.exhausted = true;
      this._placeSoulCore(p, instance);
      p.field.push(instance);
      this._bumpEvent('summoned', playerIdx, 1, cardId);
      this._bumpEvent('placed', playerIdx, 1, cardId);
      if (card.type === 'brave') this._bumpEvent('braveSummoned', playerIdx, 1, cardId);
      this.log.push({ type: card.type === 'ultimate' ? 'play-ultimate' : 'play', player: playerIdx, cardId, uid: instance.uid });
      // 転召：召喚後把指定費用以上自己精靈身上的核心全部移到指定場所
      const tensho = this._tenshoRequirement(card);
      if (tensho) {
        const victim = p.field
          .filter((c) => c !== instance
            && Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)
            && this.db.getCard(c.cardId).cost >= tensho.costMin)
          .sort((a, b) => a.cores.length - b.cores.length)[0];
        if (victim) {
          const moved = victim.cores.length;
          victim.cores = [];
          if (tensho.to === 'トラッシュ') p.coreTrash += moved;
          else if (tensho.to === '指定場所') p.reserve += moved;
          this.log.push({ type: 'tensho', player: playerIdx, cardId, target: victim.cardId, targetPlayer: playerIdx, count: moved });
          this._bumpEvent('tenshoTarget', playerIdx, 1, victim.cardId);
          this._fireEventClauses(playerIdx, /転召[^。]{0,30}対象になったとき|の対象になったとき/,
            { tenshoTarget: victim });
          this._vanishIfBelowMinLevel(playerIdx, victim.uid);
        }
      }
      if (card.type === 'brave' && extra.braveTargetUid) {
        // 直接合體召喚：召喚後立刻合體到指定精靈
        this.combineBrave(playerIdx, instance.uid, extra.braveTargetUid);
      }
      this._fireEffects(playerIdx, instance, ['summon', 'summonOrKourin']);
      this._afterSummon(playerIdx, instance);
      if (card.type === 'spirit') {
        const oppIdx = this.opponentIndex(playerIdx);
        const uids = this._fireBurstEvent(oppIdx, 'opponent-spirit-summoned').map((b) => b.uid);
        if (uids.length) this.pendingBurstHint = this._stampBurst({  ownerIdx: oppIdx, uids  });
        this._checkAwakenings('opponent-spirit-summoned');
      }
      return instance;
    }
    // magic：依時機結算解析到的條款後進棄卻區。
    // 主要步驟可用 [メイン] 與 [フラッシュ]；攻擊步驟只能用 [フラッシュ]。
    // 批次29 現況記錄（待官方查證、本批不改規則）：只有 [フラッシュ] 條款
    // 的魔法（Flash-only）在自己主要步驟也可打出，且 [フラッシュ] 條款
    // 會在主要步驟結算（下方只在攻擊步驟跳過 [メイン] 條款，主要步驟
    // 兩種都排入）。攻擊步驟則嚴格要求有 [フラッシュ] 條款並受 Flash
    // 優先權窗口限制（見 playCard 開頭與 _assertFlashPriority）。
    const magicClauses = parseCardEffects(card).filter((c) => c.kind === 'magicMain' || c.kind === 'magicFlash');
    p.cardTrash.push(cardId);
    this._lastMagicCard = { playerIdx, cardId, turn: this.turnCounter };
    this._lastMagicTurn = this._lastMagicTurn || {};
    this._lastMagicTurn[playerIdx] = this.turnCounter;
    // 批次5：魔法使用紀錄（每回合1次限制/魔法回手/使用事件）
    this._magicUsedTurn = this._magicUsedTurn || {};
    const mu = this._magicUsedTurn[playerIdx];
    this._magicUsedTurn[playerIdx] = (mu && mu.turn === this.turnCounter)
      ? { turn: this.turnCounter, count: mu.count + 1, cardIds: [...mu.cardIds, cardId],
          fromTrash: mu.fromTrash || fromZone === 'trash' }
      : { turn: this.turnCounter, count: 1, cardIds: [cardId],
          fromTrash: fromZone === 'trash' };
    this.log.push({ type: 'play-magic', player: playerIdx, cardId });
    const pseudo = { uid: nextUid(), cardId, cores: [], exhausted: false, kourinStack: [cardId] };
    for (const clause of magicClauses) {
      if (this.currentStep === 'attack' && clause.kind !== 'magicFlash') continue;
      // 批次9：延遲條件魔法條款先排入佇列，結算時再判定
      if (!this._conditionMet(clause, playerIdx, pseudo)
          && !clause.deferredCondition) continue;
      this._enqueueClause(playerIdx, pseudo, clause);
    }
    // 沒有 [メイン]/[フラッシュ] 標記的舊魔法卡：結算其一般條款動作
    if (!magicClauses.length) {
      for (const clause of parseCardEffects(card)) this._enqueueClause(playerIdx, pseudo, clause);
    }
    this._processEffects();
    // 批次5：魔法使用事件條款（對手/自己場上）
    this._fireEventClauses(this.opponentIndex(playerIdx), /マジックカードを使用したとき/, { magicCard: card });
    this._fireEventClauses(playerIdx, /自分が[^。]{0,20}マジック[^。]{0,20}使用したとき/, { magicCard: card });
    // 批次9：解封（Flash效果發揮後）＋魔法使用後結束主要步驟
    this._fireEventClauses(playerIdx, /解封条件を満たしたとき/, { magicCard: card });
    if (['main', 'main2'].includes(this.currentStep)) {
      for (let idx = 0; idx < 2; idx++) {
        for (const inst of this._p(idx).field) {
          for (const { clause } of this._allClauses(inst)) {
            if (!this._clauseLvActive(clause, inst)) continue;
            for (const a of clause.actions) {
              if (a.type === 'endMainStepAfterMagic'
                  && (!a.opponentOnly || idx !== playerIdx)) {
                this._mainStepEndedTurn = this.turnCounter;
              }
            }
          }
        }
      }
    }
    if (this.currentStep === 'attack') this._flashUsed(playerIdx);
    return null;
  }

  // 批次10：從棄卻區/牌庫頂使用卡片（playFromZone 條款）
  playCardFromZone(playerIdx, zone, index, extra = {}) {
    return this.playCard(playerIdx, index, { ...extra, fromZone: zone });
  }

  // ---- 煌臨條件檢查：卡片可以指定任意條件（跟究極卡的 summonCondition 同一套
  // 精神），沒有指定 condition 時退回舊資料格式（targetFamily 陣列，相容既有
  // 示範資料）。 ----
  _checkKourinCondition(card, targetInstance) {
    // 煌臨元になるとき条件を無視できる 目標不檢查煌臨條件
    // 批次16：具名/系統/色限定の条件無視真判定
    const ownerIdxK = this._ownerIdxOf(targetInstance);
    const ignoreMatches = (a) =>
      (!a.name || card.name.includes(a.name)
        || this._instanceNames(targetInstance).some((n) => n.includes(a.name)))
      && (!a.family || (card.family || []).includes(a.family)
        || this._instanceFamilies(targetInstance).includes(a.family))
      && (!a.color || (card.colors || []).includes(a.color));
    if (this._allClauses(targetInstance).some(({ clause }) =>
      clause.actions.some((a) => a.type === 'kourinIgnoreCondition'
        && ignoreMatches(a)))) return;
    if (ownerIdxK !== -1 && this._scanFieldActions('kourinIgnoreCondition',
      { checkCondition: false })
      .some(({ idx, action }) => idx === ownerIdxK && ignoreMatches(action))) return;
    if (parseCardEffects(card).some((clause) =>
      clause.actions.some((a) => a.type === 'kourinIgnoreCondition'
        && ignoreMatches(a)))) return;
    // 【装填】靈體狀態 Brave 可作為煌臨目標
    if (targetInstance && this.db.getCard(targetInstance.cardId).type === 'brave'
        && this._allClauses(targetInstance).some(({ clause }) =>
          clause.actions.some((a) => a.type === 'loadBrave'))) return;
    const targetCard = this.db.getCard(targetInstance.cardId);
    const cond = card.kourin?.condition;
    if (cond) {
      if (cond.type === 'family') {
        const ok = (targetCard.family || []).some((f) => cond.value.includes(f));
        if (!ok) throw new Error(`煌臨條件不符：目標須為 ${cond.value.join('/')} 系統${cond.text ? '（' + cond.text + '）' : ''}`);
        return;
      }
      if (cond.type === 'bpAtLeast') {
        if (this.effectiveBp(targetInstance) < cond.value) {
          throw new Error(`煌臨條件不符：目標BP需達 ${cond.value} 以上${cond.text ? '（' + cond.text + '）' : ''}`);
        }
        return;
      }
    }
    if (card.kourin?.targetFamily?.length) {
      const ok = (targetCard.family || []).some((f) => card.kourin.targetFamily.includes(f));
      if (!ok) throw new Error(`煌臨條件不符：目標須為 ${card.kourin.targetFamily.join('/')} 系統`);
      return;
    }
    // 批次9：煌臨條件變更（条件を《「X」/「Y」》にできる，持有者場上條款）
    const ownerIdx = this.players.findIndex((pl) => pl.field.includes(targetInstance));
    if (ownerIdx !== -1) {
      for (const inst of this._p(ownerIdx).field) {
        for (const { clause } of this._allClauses(inst)) {
          for (const a of clause.actions) {
            // 批次16：重ねるカードの系統/カード名/色限定を真判定
            const stackFam = clause.body.match(/系統[:：]?「([^」]+)」を持つ(?:スピリット)?カードを重ねるとき/);
            const stackName = clause.body.match(/カード名に「([^」]+)」を含む(?:スピリット)?カードを重ねるとき/);
            const stackNames = clause.body.match(/カード名[:：]((?:「[^」]+」[、]?)+)を重ねるとき/);
            const stackColor = clause.body.match(/《[^》]*煌臨》で(赤|緑|紫|白|青|黄)のカードを重ねるとき/);
            const cmapK = { 赤: 'red', 緑: 'green', 紫: 'purple', 白: 'white', 青: 'blue', 黄: 'yellow' };
            if (stackFam && !(card.family || []).includes(stackFam[1])) continue;
            if (stackName && !card.name.includes(stackName[1])) continue;
            if (stackNames && ![...stackNames[1].matchAll(/「([^」]+)」/g)]
              .some((x) => card.name.includes(x[1]))) continue;
            if (stackColor && !(card.colors || []).includes(cmapK[stackColor[1]])) continue;
            if (a.type === 'kourinCondChange'
                && ((a.names || []).some((n) => this._instanceNames(targetInstance).some((x) => x.includes(n)))
                  || (a.family && this._instanceFamilies(targetInstance).includes(a.family))
                  || (a.color && this.instanceColors(targetInstance).includes(a.color))
                  || ((a.costMin != null || a.lvMin != null)
                    && (a.costMin == null || targetCard.cost >= a.costMin)
                    && (a.lvMin == null || this.levelOf(targetInstance) >= a.lvMin)))) return;
          }
        }
      }
    }
    // 真實卡：解析《煌臨：...》/《契約煌臨：...》條件
    const conds = parseKourinCondition(card.text || '');
    if (conds) {
      const ok = conds.some((c) => conditionMatches(c, targetCard, this.levelOf(targetInstance))
        || (c.contract && targetCard.contractCard));
      if (!ok) throw new Error('煌臨條件不符：目標不滿足卡片記載的煌臨條件');
    }
  }

  // ---- 煌臨：從手牌把卡片疊放到場上一張卡片上，不是「召喚」 ----
  // 官方規則校正：煌臨不是「付費」，而是「移動自己的靈魂能量」。靈魂能量在
  // 一般情況下跟普通能量可以互通使用，這裡簡化成「只要自己預備區還有至少1點
  // 能量，就能移動其中1點作為靈魂能量」；移動的落點官方規則說是「依卡片效果
  // 指定的特定場所」，沒有逐卡資料可查，這裡預設移到煌臨完成後的卡片身上，
  // 當作額外1點核心（煌臨原卡上的能量會直接繼承，不能額外增減，這點跟官方
  // 規則一致）。若煌臨完成當下，繼承後的能量數量不足以維持新卡片的最低等級，
  // 官方規則是「無法進行煌臨」，不是煌臨完成後才消滅。
  kourinPlace(playerIdx, handIndex, targetUid) {
    this._expireBurstHint('kourinPlace'); // 批次39 爆發窗口過期
    this._assertGameRunning();
    this._assertNoPendingChoice();
    this.pendingBurstHint = null;
    const p = this._p(playerIdx);
    const cardId = p.hand[handIndex];
    if (!cardId) throw new Error('手牌索引無效');
    const card = this.db.getCard(cardId);
    if (!card.kourin && !/煌臨/.test(card.text || '')) throw new Error('這張卡沒有煌臨能力');
    const isMainOwn = playerIdx === this.activePlayerIndex && ['main', 'main2'].includes(this.currentStep);
    const isFlash = this.currentStep === 'attack';
    if (!isMainOwn && !isFlash) throw new Error('煌臨只能在自己的主要步驟或攻擊步驟（Flash）進行');
    if (isFlash && !isMainOwn) this._assertFlashPriority(playerIdx);
    // 批次39：F契約煌臨可疊界放與魂狀態精靈/界放；一般契約煌臨可疊
    // 具「契約煌臨できる」效果的魂狀態卡；一般煌臨僅精靈。
    const isFlagKourin = /《F契約煌臨/.test(card.text || '');
    const isContractKourin = /《[^》]*契約煌臨/.test(card.text || '');
    let target = p.field.find((c) => c.uid === targetUid);
    let targetFromSoul = false;
    if (!target) {
      const soulIdx = p.soulStateZone.findIndex((c) => c.uid === targetUid);
      if (soulIdx !== -1) {
        const soulCard = this.db.getCard(p.soulStateZone[soulIdx].cardId);
        const soulAllows = /契約煌臨》できる|《契約煌臨》できる/.test(soulCard.text || '');
        if (!isFlagKourin && !(isContractKourin && soulAllows)) {
          throw new Error('魂狀態的卡只能作為F契約煌臨（或具契約煌臨できる效果時契約煌臨）的煌臨元');
        }
        if (!['spirit', 'nexus'].includes(soulCard.type)) throw new Error('魂狀態煌臨元須為精靈或界放');
        const [soul] = p.soulStateZone.splice(soulIdx, 1);
        target = { uid: soul.uid, cardId: soul.cardId, cores: [], exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, kourinStack: soul.kourinStack || [soul.cardId] };
        p.field.push(target);
        targetFromSoul = true;
      }
    }
    if (!target) throw new Error('找不到場上目標卡片');
    const targetType39 = this.db.getCard(target.cardId).type;
    if (targetType39 === 'nexus' && !isFlagKourin) {
      throw new Error('界放只能作為F契約煌臨的煌臨元');
    }
    if (!['spirit', 'ultimate', 'nexus'].includes(targetType39)) {
      throw new Error('煌臨元須為精靈（F契約煌臨另可界放）');
    }
    if (target.isClone) throw new Error('效果限制：分身スピリットは煌臨できない');

    // 批次15：煌臨封鎖（相手は《煌臨》できない/お互い発揮できない/自身不可）
    for (let idx = 0; idx < 2; idx++) {
      for (const inst of this._p(idx).field) {
        for (const { clause } of this._allClauses(inst)) {
          if (!this._clauseLvActive(clause, inst)) continue;
          for (const a of clause.actions) {
            if (a.type !== 'kourinLock') continue;
            const applies = a.target === 'both'
              || (a.target === 'opponent' && idx !== playerIdx)
              || (a.target === 'self' && inst === target);
            if (applies && this._conditionMet(clause, idx, inst)) {
              throw new Error('效果限制：不能煌臨');
            }
          }
        }
      }
    }

    // 批次16：煌臨限定（具名/色のみ/色一致のみ）
    for (const { idx, inst, action } of this._scanFieldActions('kourinOnly')) {
      if (action.both || idx === playerIdx) {
        if (action.name && !card.name.includes(action.name)
            && !this._instanceNames(target).some((n) => n.includes(action.name))) {
          throw new Error('效果限制：指定カードにしか煌臨できない');
        }
        if (action.color && !(card.colors || []).includes(action.color)) {
          throw new Error('效果限制：指定色のカードしか煌臨できない');
        }
        if (action.colorMatch
            && !(card.colors || []).some((col) =>
              this.instanceColors(target).includes(col))) {
          throw new Error('效果限制：色が一致するスピリットにしか煌臨できない');
        }
      }
    }
    this._checkKourinCondition(card, target);

    // 批次16：視為已支付時免除煌臨核心移動
    const kourinWaived = this._paidAsIfAmount(playerIdx, 'core') > 0;
    if (p.reserve < 1 && !kourinWaived) throw new Error('儲備區沒有能量可以移動，無法煌臨');

    // 批次5：靈魂核心改放生命（トラッシュに置くかわりにライフに置ける）
    const lifeInstead = this._allClauses(target).some(({ clause }) =>
      clause.actions.some((a) => a.type === 'kourinLifeInstead'));
    const newCores = lifeInstead ? [...target.cores] : [...target.cores, 1]; // 繼承原本的能量，加上移動過來的1點靈魂能量
    const minCores = this._minCoresRequired(card);
    if (newCores.length < minCores) {
      throw new Error(`煌臨條件不符：疊放後的能量數量（${newCores.length}）不足以維持最低等級（需要 ${minCores}）`);
    }

    if (!kourinWaived) {
      this.spendReserve(p, 1, lifeInstead ? { to: 'life' } : { target });
    }
    if (lifeInstead && !kourinWaived) p.life += 1;
    p.hand.splice(handIndex, 1);

    // 批次9：【装填】Brave 被煌臨時，煌臨元 Brave 可合體到該精靈
    const braveSourceId = this.db.getCard(target.cardId).type === 'brave'
      && parseCardEffects(this.db.getCard(target.cardId)).some((c) =>
        /このブレイヴに《[^》]*煌臨》したとき/.test(c.body))
      ? target.cardId : null;
    target.cardId = cardId;
    target.cores = newCores;
    target.awakened = false;
    target.kourinStack = [...(target.kourinStack || []), cardId];
    target.kourinKind = isFlagKourin ? 'flag' : (isContractKourin ? 'contract' : 'normal');
    if (targetFromSoul) this.log.push({ type: 'kourin-from-soul-base', player: playerIdx, cardId, uid: targetUid });
    if (braveSourceId) {
      target.kourinStack = target.kourinStack.filter((id) => id !== braveSourceId);
      target.bravedWith = [...(target.bravedWith || []),
        { uid: nextUid(), cardId: braveSourceId }];
      this.log.push({ type: 'brave-combine-kourin', player: playerIdx, cardId: braveSourceId, hostUid: targetUid });
    }
    this._bumpEvent('kourin', playerIdx, 1, cardId);
    this.log.push({ type: 'kourin', player: playerIdx, cardId, targetUid, stack: target.kourinStack, soulEnergyMoved: 1 });
    this._fireEffects(playerIdx, target, ['kourin', 'summonOrKourin', 'kourinOrAttack']);
    this._fireEventClauses(playerIdx, /《[^》]*煌臨》したとき/, { kourinInst: target }, target.uid);
    this._fireEventClauses(this.opponentIndex(playerIdx), /相手の[^。]{0,30}《[^》]*煌臨》したとき/, { kourinInst: target });
    if (this.currentStep === 'attack') this._flashUsed(playerIdx);
    // 煌臨不是召喚，因此不觸發「對手精靈召喚」類爆發／轉醒事件。
    return target;
  }

  // ---- 主要步驟：覆蓋設置爆發卡（免費，每回合限1張） ----
  setBurst(playerIdx, handIndex) {
    this._assertGameRunning();
    this._assertNoPendingChoice();
    this.pendingBurstHint = null;
    if (this.burstSetThisTurn >= RULES.burstSetsPerTurn) {
      throw new Error('本回合已使用過爆發設置次數');
    }
    const p = this._p(playerIdx);
    const cardId = p.hand[handIndex];
    if (!cardId) throw new Error('手牌索引無效');
    const card = this.db.getCard(cardId);
    const hasBurst = card.burst || parseCardEffects(card).some((c) => c.kind === 'burst');
    if (!hasBurst) throw new Error('這張卡沒有爆發效果，無法覆蓋設置');
    // 批次10：バーストをセットできない（付費型：儲備核心送棄核後可設置）
    let burstSetPay = 0;
    let burstSetLocked = false;
    for (let plIdx = 0; plIdx < 2; plIdx++) {
      for (const inst of this._p(plIdx).field) {
        for (const { clause } of this._allClauses(inst)) {
          if (!this._clauseLvActive(clause, inst)) continue;
          if (!this._conditionMet(clause, plIdx, inst)) continue;
          for (const a of clause.actions) {
            if (a.type !== 'burstSetLock') continue;
            if (!(a.target === 'both' || plIdx !== playerIdx)) continue;
            if (a.payCores) burstSetPay += a.payCores;
            else burstSetLocked = true;
          }
        }
      }
    }
    if (burstSetLocked) throw new Error('效果限制：不能設置爆發');
    if (burstSetPay > 0) {
      if (p.reserve < burstSetPay) throw new Error('效果限制：設置爆發需支付儲備核心');
      this.spendReserve(p, burstSetPay, { to: 'trash' });
    }
    p.hand.splice(handIndex, 1);
    const instance = { uid: nextUid(), cardId };
    p.burstZone.push(instance);
    this.burstSetThisTurn++;
    this._bumpEvent('burstSet', playerIdx, 1, cardId);
    this.log.push({ type: 'set-burst', player: playerIdx, cardId, uid: instance.uid });
    this._fireEventClauses(playerIdx, /バーストをセットしたとき/, {});
    return instance;
  }

  // ---- 爆發觸發檢查：事件發生時，符合條件的覆蓋爆發卡可選擇發動 ----
  triggerableBursts(playerIdx, eventName) {
    const opp = this._p(this.opponentIndex(playerIdx));
    // 批次10：爆發鎖種類/指定コスト限定
    const locks = [];
    for (const inst of opp.field) {
      for (const { clause } of this._allClauses(inst)) {
        if (!this._clauseLvActive(clause, inst)) continue;
        if (!this._conditionMet(clause, this.opponentIndex(playerIdx), inst)) continue;
        for (const a of clause.actions) if (a.type === 'burstLock') locks.push(a);
      }
    }
    const p = this._p(playerIdx);
    // 批次15：爆發替代條件（［Y］にも発動できる，任一事件可發動近似）
    const hasAltCondition = p.field.some((inst) =>
      this._allClauses(inst).some(({ clause }) =>
        this._clauseLvActive(clause, inst)
        && clause.actions.some((a) => a.type === 'burstAltCondition')
        && this._conditionMet(clause, playerIdx, inst)));
    return p.burstZone.filter((b) => {
      const card = this.db.getCard(b.cardId);
      for (const a of locks) {
        if (a.cardType && card.type !== a.cardType) continue;
        if (a.specifiedCost) {
          const flag = this._burstLockCostTurn;
          if (!flag || flag.turn !== this.turnCounter || flag.cost !== card.cost) continue;
        }
        return false;
      }
      if (card.burst?.condition === eventName) return true;
      if (parseCardEffects(card).some((c) => c.kind === 'burst' && burstEventFor(c) === eventName)) return true;
      if (hasAltCondition && parseCardEffects(card).some((c) => c.kind === 'burst')) return true;
      // 批次5：設置中可即時發動（計數達標/一般條件近似）
      return parseCardEffects(card).some((c) => {
        if (!c.actions.some((a) => a.type === 'burstActivateSelf')) return false;
        const cm = c.body.match(/カウントが増えたとき(\d+)以上/);
        if (cm) return (p.counter || 0) >= Number(cm[1]);
        if (/破棄されたとき/.test(c.body)) return false; // 由破棄路徑處理
        return true;
      });
    });
  }

  // 批次39：爆發宣言時機收緊——窗口綁定觸發當下的回合/步驟，
  // 任何後續主要動作（推進步驟/出牌/攻擊/攔截/煌臨）即過期失效。
  _stampBurst(hint) {
    return { ...hint, turnCounter: this.turnCounter, step: this.currentStep };
  }
  _burstHintFresh() {
    const h = this.pendingBurstHint;
    if (!h) return false;
    if (h.turnCounter == null) return true; // 舊存檔相容
    return h.turnCounter === this.turnCounter && h.step === this.currentStep;
  }
  _expireBurstHint(reason = 'action') {
    if (!this.pendingBurstHint) return;
    this.log.push({ type: 'burst-window-expired', player: this.pendingBurstHint.ownerIdx, reason });
    this.pendingBurstHint = null;
  }

  // 批次39：效果優先順位統一判定（できない＞しなければならない＞通常）。
  // kind: attack/block/draw/coreMove/kourin/burst/destroy
  priorityVerdict(playerIdx, kind, inst = null) {
    const levels = [];
    const lockFor = {
      attack: (a) => a.type === 'attackStepLock' || (a.type === 'combatRestriction' && a.cannotAttack),
      block: (a) => a.type === 'combatRestriction' && a.cannotBlock,
      draw: (a) => a.type === 'drawLock',
      coreMove: (a) => a.type === 'coreMoveLock' || a.type === 'corePlaceLock',
      kourin: (a) => a.type === 'kourinLock',
      burst: (a) => a.type === 'burstLock', // 批次40：burstSetLock 是設置封鎖，不擋發動
      destroy: (a) => a.type === 'surviveLock',
    }[kind];
    const mustFor = {
      attack: (a) => a.type === 'forcedAttack' || a.type === 'mustAttack',
    }[kind];
    if (inst && kind === 'attack' && inst.forcedAttackTurn === this.turnCounter) levels.push(PRIORITY.MUST);
    if (inst && kind === 'attack' && inst.combatLockTurn === this.turnCounter && inst.combatLockAttack) levels.push(PRIORITY.CANNOT);
    if (inst && kind === 'block' && inst.combatLockTurn === this.turnCounter && inst.combatLockBlock) levels.push(PRIORITY.CANNOT);
    if (inst && (kind === 'attack' || kind === 'block') && this._combatRestricted(inst, kind)) levels.push(PRIORITY.CANNOT);
    for (let idx = 0; idx < 2; idx++) {
      for (const holder of this._p(idx).field) {
        for (const { clause } of this._allClauses(holder)) {
          if (!this._clauseLvActive(clause, holder)) continue;
          if (lockFor && clause.actions.some(lockFor)) {
            // 全體/對手範圍或自身持有才計入，避免無關條款誤擋
            if (holder === inst || idx !== playerIdx || clause.actions.some((a) => a.scope)) levels.push(PRIORITY.CANNOT);
          }
          if (mustFor && holder === inst && clause.actions.some(mustFor)) levels.push(PRIORITY.MUST);
        }
      }
    }
    return resolvePriority(levels);
  }

  activateBurst(playerIdx, uid, opts = {}) {
    this._assertGameRunning();
    this._assertNoPendingChoice();
    // 批次28：玩家主動發動必須在觸發窗口內（pendingBurstHint 含此卡）；
    // 效果結算內部發動（fromEffect）不受此限。
    if (!opts.fromEffect) {
      const hint = this.pendingBurstHint;
      if (!hint || hint.ownerIdx !== playerIdx || !hint.uids.includes(uid) || !this._burstHintFresh()) {
        if (hint && !this._burstHintFresh()) this._expireBurstHint('stale');
        throw new Error('爆發條件尚未達成或宣言時機已過，不能發動');
      }
      // 批次40：爆發封鎖以該卡規格判定（與 triggerableBursts 一致）：
      // 種類/指定費用限定或條件未成立的 burstLock 不擋其他爆發，避免
      // 「提示可發動、按了卻被優先順位擋下」的死窗口。
      const burstCard40 = this.db.getCard(
        this._p(playerIdx).burstZone.find((b) => b.uid === uid)?.cardId);
      const locked40 = burstCard40 && this._p(this.opponentIndex(playerIdx)).field
        .some((holder) => this._allClauses(holder).some(({ clause }) =>
          this._clauseLvActive(clause, holder)
          && this._conditionMet(clause, this.opponentIndex(playerIdx), holder)
          && clause.actions.some((a) => a.type === 'burstLock'
            && (!a.cardType || burstCard40.type === a.cardType)
            && (!a.specifiedCost || (this._burstLockCostTurn?.turn === this.turnCounter
              && this._burstLockCostTurn.cost === burstCard40.cost)))));
      if (locked40) {
        throw new Error('效果限制：爆發不能發動（できない優先）');
      }
    }
    const p = this._p(playerIdx);
    const idx = p.burstZone.findIndex((b) => b.uid === uid);
    if (idx === -1) throw new Error('找不到該爆發卡');
    // 批次10b：バースト発動額外費用
    const oppIdx = this.opponentIndex(playerIdx);
    let burstCost = 0;
    for (const inst of this._p(oppIdx).field) {
      for (const { clause } of this._allClauses(inst)) {
        if (!this._clauseLvActive(clause, inst)) continue;
        if (!this._conditionMet(clause, oppIdx, inst)) continue;
        for (const a of clause.actions) {
          if (a.type === 'burstActivateCost') {
            // 批次16：そのカードのコストを支払わなければ発動できない
            burstCost += a.cardCost
              ? this.db.getCard(p.burstZone[idx].cardId).cost : a.amount;
          }
        }
      }
    }
    if (burstCost > 0) this._payCost(playerIdx, burstCost);
    const [b] = p.burstZone.splice(idx, 1);
    this._bumpEvent('burstActivated', playerIdx, 1, b.cardId);
    this.log.push({ type: 'activate-burst', player: playerIdx, cardId: b.cardId, uid });
    // 結算爆發條款；若條款寫「このカードをコストを支払わずに召喚する」，
    // 這張卡免費上場，否則進棄卻區。
    const card = this.db.getCard(b.cardId);
    const burstClauses = parseCardEffects(card).filter((c) => c.kind === 'burst');
    const pseudo = { uid: b.uid, cardId: b.cardId, cores: [], exhausted: false, kourinStack: [b.cardId] };
    let summonSelf = false;
    for (const clause of burstClauses) {
      if (/このカードをコストを支払わずに召喚/.test(clause.body)) summonSelf = true;
      const filtered = { ...clause, actions: clause.actions.filter((a) => !(a.type === 'summonFree' && a.from === 'self')) };
      this._enqueueClause(playerIdx, pseudo, filtered);
    }
    // 批次42：描述子而非 closure，續局快照可保存（見 _runAfterEffect）。
    this.afterEffectQueue.push({ kind: 'finishBurst', playerIdx, cardId: b.cardId, uid, summonSelf });
    this._processEffects();
    if (this.pendingBurstHint && this.pendingBurstHint.ownerIdx === playerIdx) {
      this.pendingBurstHint.uids = this.pendingBurstHint.uids.filter((u) => u !== uid);
      if (this.pendingBurstHint.uids.length === 0) this.pendingBurstHint = null;
    }
    return b;
  }

  _fireBurstEvent(playerIdx, eventName) {
    // 回傳可發動清單，實際發動與否交由呼叫端（UI／AI）決定並呼叫 activateBurst。
    return this.triggerableBursts(playerIdx, eventName);
  }

  // ---- U觸發：攻擊時把對手牌庫最上面一張送進棄卻區，費用比自己低才算命中 ----
  _resolveUTrigger(attackerIdx, attackerCard) {
    const defenderIdx = this.opponentIndex(attackerIdx);
    const defP = this._p(defenderIdx);
    if (defP.deck.length === 0) return null; // 牌庫已空，無牌可棄，視為不觸發
    const milledId = defP.deck.shift();
    defP.cardTrash.push(milledId);
    const milledCard = this.db.getCard(milledId);
    // 批次16：破棄卡費用修正/クリティカルヒット
    const milledCost16 = milledCard.cost
      + this._cardCostModifyDelta(defenderIdx, milledCard).delta;
    let hit = milledCost16 < attackerCard.cost; // 同費用不算命中
    if (this._uTriggerCritical?.playerIdx === attackerIdx
        && this._uTriggerCritical.turn === this.turnCounter) {
      hit = true;
      this._uTriggerCritical = null;
    }
    // 批次9：【トリガーカウンター】ガード（命中卡顏色符合時守住）
    if (hit) {
      const guardColors = (clauses) => clauses
        .flatMap((c) => c.actions)
        .filter((a) => a.type === 'guardUTrigger');
      let guarded = false;
      const handIdx = defP.hand.findIndex((id) =>
        guardColors(parseCardEffects(this.db.getCard(id))).some((a) =>
          a.colors && a.colors.some((col) => (milledCard.colors || []).includes(col))));
      if (handIdx !== -1) {
        const [guardId] = defP.hand.splice(handIdx, 1);
        defP.cardTrash.push(guardId);
        guarded = true;
      } else if (guardColors(parseCardEffects(milledCard))
          .some((a) => a.selfMilled)) {
        guarded = true;
      } else {
        for (const inst of defP.field) {
          if (guardColors(this._allClauses(inst).map(({ clause }) => clause))
              .some((a) => a.colors
                && a.colors.some((col) => (milledCard.colors || []).includes(col)))) {
            guarded = true;
            break;
          }
        }
      }
      if (guarded) {
        hit = false;
        this._bumpEvent('guarded', defenderIdx, 1, milledId);
        this.log.push({ type: 'u-trigger-guard', player: defenderIdx, milledCardId: milledId });
      }
    }
    const result = { attackerIdx, defenderIdx, milledCardId: milledId, milledCost: milledCard.cost, attackerCost: attackerCard.cost, hit };
    this.log.push({ type: 'u-trigger', ...result });
    if (hit) {
      // 命中效果：卡片文字（uTrigger.effectText）僅供顯示，實際效果先用「抽1張牌」示範
      this._drawCard(attackerIdx, 1);
      this.log.push({ type: 'u-trigger-hit-effect', player: attackerIdx, effectText: attackerCard.uTrigger?.effectText || '抽1張牌（示範效果）' });
    }
    return result;
  }

  // ---- 魂狀態復活 / ミラージュ / 顕現 ----
  // 契約卡被破壞後進入魂狀態；可從魂狀態契約煌臨到自己精靈上，
  // 或在主要步驟支付費用重新召喚。
  // 批次28：放棄本次爆發發動機會（卡片留爆發區，下次觸發再判斷）。
  skipBurst(playerIdx) {
    this._assertGameRunning();
    if (!this.pendingBurstHint || this.pendingBurstHint.ownerIdx !== playerIdx || !this._burstHintFresh()) {
      if (this.pendingBurstHint && !this._burstHintFresh()) this._expireBurstHint('stale');
      throw new Error('目前沒有可放棄的爆發發動機會');
    }
    this.pendingBurstHint = null;
    this.log.push({ type: 'burst-skipped', player: playerIdx });
  }

  kourinFromSoul(playerIdx, soulUid, targetUid) {
    this._assertGameRunning();
    this._assertNoPendingChoice();
    const p = this._p(playerIdx);
    const idx = p.soulStateZone.findIndex((c) => c.uid === soulUid);
    if (idx === -1) throw new Error('找不到魂狀態的卡');
    const soul = p.soulStateZone[idx];
    const card = this.db.getCard(soul.cardId);
    const target = p.field.find((c) => c.uid === targetUid);
    if (!target) throw new Error('找不到煌臨目標');
    const isMainOwn = playerIdx === this.activePlayerIndex && ['main', 'main2'].includes(this.currentStep);
    const isFlash = this.currentStep === 'attack';
    if (!isMainOwn && !isFlash) throw new Error('契約煌臨只能在自己的主要步驟或攻擊步驟（Flash）進行');
    if (isFlash && !isMainOwn) this._assertFlashPriority(playerIdx);
    this._checkKourinCondition(card, target);
    if (p.reserve < 1) throw new Error('預備區沒有核心，無法契約煌臨');
    p.soulStateZone.splice(idx, 1);
    this.spendReserve(p, 1, { target });
    target.cores.push(1);
    target.kourinStack = [...(target.kourinStack || [target.cardId]), soul.cardId];
    const oldCardId = target.cardId;
    target.cardId = soul.cardId;
    this._bumpEvent('kourin', playerIdx, 1, soul.cardId);
    this.log.push({ type: 'soul-kourin', player: playerIdx, cardId: soul.cardId, from: oldCardId });
    this._fireEffects(playerIdx, target, ['kourin', 'summonOrKourin', 'kourinOrAttack']);
    this._fireEventClauses(playerIdx, /《[^》]*煌臨》したとき/, { kourinInst: target }, target.uid);
    this._fireEventClauses(this.opponentIndex(playerIdx), /相手の[^。]{0,30}《[^》]*煌臨》したとき/, { kourinInst: target });
    if (this.currentStep === 'attack') this._flashUsed(playerIdx);
    return target;
  }

  summonFromSoul(playerIdx, soulUid) {
    this._assertGameRunning();
    this._assertNoPendingChoice();
    if (playerIdx !== this.activePlayerIndex || !['main', 'main2'].includes(this.currentStep)) {
      throw new Error('魂狀態召喚只能在自己的主要步驟進行');
    }
    const p = this._p(playerIdx);
    const idx = p.soulStateZone.findIndex((c) => c.uid === soulUid);
    if (idx === -1) throw new Error('找不到魂狀態的卡');
    const soul = p.soulStateZone[idx];
    const card = this.db.getCard(soul.cardId);
    let { finalCost, minCores } = this.playCost(playerIdx, card);
    // 批次5：魂狀態のこのカードは配置できる（免費配置）
    if (parseCardEffects(card).some((c) => c.actions.some((a) => a.type === 'deploySoulSelf'))) {
      finalCost = 0;
    }
    if (p.reserve < finalCost + minCores) throw new Error('儲備核心不足，無法從魂狀態召喚');
    p.soulStateZone.splice(idx, 1);
    this._payCost(playerIdx, finalCost);
    const instance = { uid: soul.uid, cardId: soul.cardId, cores: [], summonedTurn: this.turnNumber, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, kourinStack: [soul.cardId] };
    if (minCores > 0) {
      this.spendReserve(p, minCores, { target: instance });
      for (let i = 0; i < minCores; i++) instance.cores.push(1);
    }
    p.field.push(instance);
    this._bumpEvent('summoned', playerIdx, 1, soul.cardId);
    this.log.push({ type: 'soul-summon', player: playerIdx, cardId: soul.cardId });
    this._fireEffects(playerIdx, instance, ['summon', 'summonOrKourin']);
    return instance;
  }

  // ミラージュ：支付設置費用把卡設置到ミラージュ區，【セット中】效果生效。
  mirageCost(card) {
    const m = (card.text || '').match(/ミラージュ：コスト(\d+)/);
    return m ? Number(m[1]) : null;
  }

  setMirage(playerIdx, handIndex) {
    this._assertGameRunning();
    this._assertNoPendingChoice();
    if (playerIdx !== this.activePlayerIndex || !['main', 'main2'].includes(this.currentStep)) {
      throw new Error('ミラージュ只能在自己的主要步驟設置');
    }
    const p = this._p(playerIdx);
    const cardId = p.hand[handIndex];
    if (!cardId) throw new Error('手牌索引無效');
    const card = this.db.getCard(cardId);
    let cost = this.mirageCost(card);
    if (cost === null) throw new Error('這張卡不能設置為ミラージュ');
    // 批次10：本来のコストを支払わなければミラージュをセットできない
    const mirageCostLocked = this.players.some((pl) => pl.field.some((inst) =>
      this._allClauses(inst).some(({ clause }) =>
        clause.actions.some((a) => a.type === 'mirageSetCostLock'))));
    if (mirageCostLocked) cost = Math.max(cost, card.cost);
    if (p.reserve < cost) throw new Error('儲備核心不足，無法設置ミラージュ');
    this._payCost(playerIdx, cost);
    p.hand.splice(handIndex, 1);
    const instance = { uid: nextUid(), cardId, cores: [], exhausted: false, kourinStack: [cardId] };
    p.mirageZone.push(instance);
    this._bumpEvent('mirageSet', playerIdx, 1, cardId);
    this.log.push({ type: 'set-mirage', player: playerIdx, cardId });
    this._fireEventClauses(playerIdx, /ミラージュをセットしたとき/, { mirageInst: instance });
    return instance;
  }

  // 顕現：場上/魂狀態有指定契約神時，支付顕現費用從手牌召喚。
  manifestInfo(card) {
    const text = card.text || '';
    const name = text.match(/顕現：「([^」]+)」/)?.[1];
    if (!name) return null;
    const cost = Number(text.match(/対象から(\d+)コスト支払って/)?.[1] ?? text.match(/(\d+)コスト支払って手札から召喚/)?.[1] ?? 1);
    return { name, cost };
  }

  canManifest(playerIdx, card) {
    const info = this.manifestInfo(card);
    if (!info) return false;
    const p = this._p(playerIdx);
    const zones = [...p.field, ...p.soulStateZone, ...p.mirageZone];
    return zones.some((inst) => this.db.getCard(inst.cardId).name.includes(info.name)
      || (inst.kourinStack || []).some((id) => this.db.getCard(id).name.includes(info.name)));
  }

  manifestSummon(playerIdx, handIndex) {
    this._assertGameRunning();
    this._assertNoPendingChoice();
    if (playerIdx !== this.activePlayerIndex || !['main', 'main2'].includes(this.currentStep)) {
      throw new Error('顕現只能在自己的主要步驟進行');
    }
    const p = this._p(playerIdx);
    const cardId = p.hand[handIndex];
    if (!cardId) throw new Error('手牌索引無效');
    const card = this.db.getCard(cardId);
    const info = this.manifestInfo(card);
    if (!info) throw new Error('這張卡沒有顕現');
    if (!this.canManifest(playerIdx, card)) {
      throw new Error(`顕現條件不符：場上需要「${info.name}」`);
    }
    const minCores = this._minCoresRequired(card);
    if (p.reserve < info.cost + minCores) throw new Error('儲備核心不足，無法顕現');
    this._payCost(playerIdx, info.cost);
    p.hand.splice(handIndex, 1);
    const instance = { uid: nextUid(), cardId, cores: [], summonedTurn: this.turnNumber, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, summonedByEffect: true, summonedFrom: 'manifest', summonedStep: this.currentStep, kourinStack: [cardId] };
    if (minCores > 0) {
      this.spendReserve(p, minCores, { target: instance });
      for (let i = 0; i < minCores; i++) instance.cores.push(1);
    }
    p.field.push(instance);
    this._bumpEvent('summoned', playerIdx, 1, cardId);
    this._bumpEvent('placed', playerIdx, 1, cardId);
    this.log.push({ type: 'manifest', player: playerIdx, cardId });
    this._fireEffects(playerIdx, instance, ['summon', 'summonOrKourin', 'manifest']);
    return instance;
  }

  // ---- 攻擊步驟 ----
  declareAttack(playerIdx, attackerUid, designatedUid = null) {
    this._attacksThisTurn = this._attacksThisTurn || {};
    this._attacksThisTurn[playerIdx] = (this._attacksThisTurn[playerIdx] || 0) + 1;
    this._assertGameRunning();
    this._assertNoPendingChoice();
    this._expireBurstHint('declareAttack');
    this.pendingUTriggerResult = null;
    if (playerIdx !== this.activePlayerIndex) throw new Error('現在不是你的回合');
    if (this.currentStep !== 'attack') throw new Error('現在不是攻擊步驟');
    const p = this._p(playerIdx);
    const attacker = p.field.find((c) => c.uid === attackerUid);
    if (!attacker) throw new Error('找不到攻擊者');
    const attackerCard0 = this.db.getCard(attacker.cardId);
    if (!Game.COMBAT_TYPES.includes(attackerCard0.type)) throw new Error('只有精靈／究極／Brave 可以攻擊');
    // 官方規則：召喚當回合就可以攻擊；但疲勞狀態（橫置）不能攻擊。
    if (attacker.exhausted) throw new Error('這張卡處於疲勞狀態，不能攻擊');
    if (!this.canCombat(attacker)) throw new Error('這張卡目前不能攻擊（效果限制）');
    // 批次5：強制攻擊指定（被指定的精靈必須先攻擊）
    const forced = p.field.filter((c) => c.forcedAttackTurn === this.turnCounter
      && !c.exhausted && this.canCombat(c)
      && this.priorityVerdict(playerIdx, 'attack', c).compelled); // 批次39 できない＞しなければならない
    const forcedAll = this._p(this.opponentIndex(playerIdx)).field.some((inst) =>
      this._allClauses(inst).some(({ clause }) =>
        clause.actions.some((a) => a.type === 'forcedAttack' && a.all)));
    if (forced.length && !forced.some((c) => c.uid === attackerUid)) {
      throw new Error('效果限制：被指定的精靈必須先攻擊');
    }
    // 批次9：必ずアタックする（自身條款，該精靈必須先攻擊）
    const mustAttackers = p.field.filter((c) => !c.exhausted
      && !c.attackedThisTurn && this.canCombat(c)
      && this.priorityVerdict(playerIdx, 'attack', c).allowed
      && this._allClauses(c).some(({ clause }) =>
        this._clauseLvActive(clause, c)
        && clause.actions.some((a) => a.type === 'mustAttack')));
    if (mustAttackers.length && !mustAttackers.some((c) => c.uid === attackerUid)) {
      throw new Error('效果限制：必須先讓「必ずアタックする」的精靈攻擊');
    }
    if (forcedAll && p.field.some((c) => c.uid !== attackerUid && !c.exhausted
        && this.canCombat(c) && !c.attackedThisTurn) && attacker.attackedThisTurn) {
      throw new Error('效果限制：所有精靈都必須攻擊');
    }
    if (this.pendingAttack) throw new Error('上一次攻擊尚未結算完畢');
    // 批次37：指定攻擊伺服器/引擎驗證（防線上作弊）——攻擊者須具
    // 指定攻擊條款（Lv 啟用）或效果賦予旗標，目標須為對手場上可戰鬥
    // 卡；僅能指定疲勞對象的變體，目標須疲勞。
    if (designatedUid) {
      const opp = this._p(this.opponentIndex(playerIdx));
      const target = opp.field.find((c) => c.uid === designatedUid);
      if (!target) throw new Error('指定攻擊：目標不在對手場上');
      const targetCard = this.db.getCard(target.cardId);
      if (!Game.COMBAT_TYPES.includes(targetCard.type) && !target.animated) {
        throw new Error('指定攻擊：目標不是可戰鬥的卡');
      }
      const clauses = this._allClauses(attacker)
        .filter(({ clause }) => this._clauseLvActive(clause, attacker))
        .flatMap(({ clause }) => clause.actions)
        .filter((a) => a.type === 'designatedAttack');
      if (!attacker.designatedAttack && !clauses.length) {
        throw new Error('指定攻擊：這張卡沒有指定攻擊能力');
      }
      if (clauses.length && clauses.every((a) => a.exhaustedTarget) && !target.exhausted) {
        throw new Error('指定攻擊：只能指定疲勞狀態的對象');
      }
    }
    this._payCombatCost(playerIdx, attacker, 'attack'); // 批次8 付費攻擊
    // 批次10：疲労せずにアタックできる（自身/具名/系統、最初攻擊限定）
    const noExhaustAttack = attacker.noExhaustAttackUsedTurn !== this.turnCounter
      && this._p(playerIdx).field.some((holder) =>
        this._allClauses(holder).some(({ clause }) =>
          this._clauseLvActive(clause, holder)
          && clause.actions.some((a) => {
            if (a.type !== 'attackWithoutExhaust') return false;
            if (a.scope === 'self' && holder !== attacker) return false;
            if (a.scope === 'named'
                && !this._instanceNames(attacker).some((n) => n.includes(a.name))) return false;
            if (a.scope === 'family'
                && !a.families.some((f) => this._instanceFamilies(attacker).includes(f))) return false;
            if (a.firstAttackOnly
                && (this._attacksThisTurn?.[playerIdx] || 0) > 1) return false;
            if (a.summonedTurnOnly && attacker.summonedTurn !== this.turnNumber) return false;
            return true;
          })));
    if (noExhaustAttack) attacker.noExhaustAttackUsedTurn = this.turnCounter;
    else attacker.exhausted = true;
    attacker.attackedThisTurn = true;
    this._bumpEvent('attacked', playerIdx, 1, attacker.cardId);
    this.pendingAttack = { attackerUid, blockerUid: null, designatedUid };
    const defIdx0 = this.opponentIndex(playerIdx);
    for (const inst of [...this._p(defIdx0).field]) {
      this._fireEffects(defIdx0, inst, ['attackStepOpp', 'attackStepBoth'], { opponentAttacked: true, eventPattern: '相手のスピリットがアタックしたとき|アタックしたとき' });
    }
    this.log.push({ type: 'declare-attack', player: playerIdx, uid: attackerUid });

    const attackerCard = this.db.getCard(attacker.cardId);
    if (attackerCard.uTrigger) {
      this.pendingUTriggerResult = this._resolveUTrigger(playerIdx, attackerCard);
    }
    this._fireEffects(playerIdx, attacker, ['attack', 'attackOrBlock', 'kourinOrAttack']);
    // 批次5：自己其他卡的「〜がアタックしたとき」事件條款
    this._fireEventClauses(playerIdx, /アタックしたとき/, { attackerInst: attacker }, attackerUid);
    // 激突（clash）條款在攻擊時生效，標記在攻擊者身上供攔截判定
    const oppIdx = this.opponentIndex(playerIdx);
    const burstUids = this._fireBurstEvent(oppIdx, 'opponent-attack').map((b) => b.uid);
    if (burstUids.length && !this.pendingBurstHint) {
      this.pendingBurstHint = this._stampBurst({  ownerIdx: oppIdx, uids: burstUids  });
    }
    // Flash 時機 A：優先權防守方先，雙方輪流，使用後優先權移交對方，
    // 雙方都放棄才進攔截宣告。指定攻擊跳過 Flash A 直接攔截宣告。
    this.pendingAttack.flashPhase = designatedUid ? 'block' : 'preBlock';
    this.pendingAttack.flashPriority = this._flashPriorityFirstIdx() ?? oppIdx;
    this.pendingAttack.flashPasses = [];
    return this.pendingAttack;
  }

  // ---- Flash 優先權 ----
  // 流程：攻擊宣告 → Flash A（防守先）→ 攔截宣告 → Flash B（防守先）→ 戰鬥結算。
  // 使用 Flash 效果後優先權移交對方；雙方連續放棄才推進階段。
  passFlash(playerIdx) {
    this._assertGameRunning();
    this._assertNoPendingChoice();
    const pa = this.pendingAttack;
    if (!pa || !['preBlock', 'postBlock'].includes(pa.flashPhase)) {
      throw new Error('目前不是 Flash 時機');
    }
    if (pa.flashPriority !== playerIdx) throw new Error('現在不是你的 Flash 優先權');
    pa.flashPasses = [...(pa.flashPasses || []), playerIdx];
    this.log.push({ type: 'flash-pass', player: playerIdx, phase: pa.flashPhase });
    if (pa.flashPasses.length >= 2) {
      if (pa.flashPhase === 'preBlock') {
        pa.flashPhase = 'block';
        pa.flashPasses = [];
        return { flashPhase: 'block' };
      }
      pa.flashPhase = null;
      return this._resolveCombat();
    }
    pa.flashPriority = this.opponentIndex(playerIdx);
    return { flashPhase: pa.flashPhase, flashPriority: pa.flashPriority };
  }

  _assertFlashPriority(playerIdx) {
    // 批次28：嚴格判定——沒有攻擊進行中、或不在 Flash 窗口（攔截決定
    // 階段等）一律擋下，避免攻擊步驟任意時刻打 Flash 魔法/煌臨。
    const pa = this.pendingAttack;
    if (this.currentStep !== 'attack' || !pa
        || !['preBlock', 'postBlock'].includes(pa.flashPhase)) {
      throw new Error('目前不是 Flash 時機');
    }
    if (pa.flashPriority !== playerIdx) throw new Error('現在不是你的 Flash 優先權');
  }

  _flashUsed(playerIdx) {
    const pa = this.pendingAttack;
    if (pa && ['preBlock', 'postBlock'].includes(pa.flashPhase)) {
      pa.flashPasses = [];
      pa.flashPriority = this.opponentIndex(playerIdx);
      this.log.push({ type: 'flash-used', player: playerIdx, phase: pa.flashPhase });
    }
  }

  // 無人類玩家時（AI 對 AI／測試）自動放棄 Flash 窗口，保持流程推進
  _autoPassFlash() {
    let guard = 0;
    while (this.winner === null && this.pendingAttack
      && ['preBlock', 'postBlock'].includes(this.pendingAttack.flashPhase)
      && !this.humanPlayers.length
      && guard++ < 10) {
      this.passFlash(this.pendingAttack.flashPriority);
    }
  }

  declareBlock(defenderIdx, blockerUid) {
    this._expireBurstHint('declareBlock'); // 批次39 爆發窗口過期
    this._assertGameRunning();
    this._assertNoPendingChoice();
    if (!this.pendingAttack) throw new Error('目前沒有進行中的攻擊');
    this._autoPassFlash();
    if (this.pendingAttack.flashPhase && this.pendingAttack.flashPhase !== 'block') {
      throw new Error('Flash 時機尚未結束，不能宣告攔截');
    }
    if (defenderIdx !== this.opponentIndex(this.activePlayerIndex)) throw new Error('只有防守方可以宣告攔截');
    const atkInst = this._p(this.activePlayerIndex).field.find((c) => c.uid === this.pendingAttack.attackerUid);
    if (this.pendingAttack.designatedUid && blockerUid && blockerUid !== this.pendingAttack.designatedUid) {
      throw new Error('指定攻擊：只能由被指定的精靈應戰');
    }
    if (blockerUid) {
      if (atkInst) this._fireEffects(this.activePlayerIndex, atkInst, ['attack', 'attackStepOwn', 'attackStepBoth'], { wasBlocked: true, eventPattern: 'ブロックされた' });
      if (atkInst?.unblockableTurn === this.turnCounter) throw new Error('這隻攻擊者本回合不被攔截');
      const p = this._p(defenderIdx);
      const blocker = p.field.find((c) => c.uid === blockerUid);
      if (!blocker) throw new Error('找不到攔截者');
      const card = this.db.getCard(blocker.cardId);
      if (!Game.COMBAT_TYPES.includes(card.type) && !blocker.animated) throw new Error('只有精靈／究極／Brave 可以攔截');
      if (this._combatRestricted(blocker, 'block')) throw new Error('這張卡目前不能攔截（效果限制）');
      // 批次10b：Lv合計N以上でないとブロックできない
      const blockLvMin = this._p(this.activePlayerIndex).field.reduce((max, inst) => {
        let found = max;
        for (const { clause } of this._allClauses(inst)) {
          if (!this._clauseLvActive(clause, inst)) continue;
          if (!this._conditionMet(clause, this.activePlayerIndex, inst)) continue;
          for (const a of clause.actions) {
            if (a.type === 'blockLvRestriction') found = Math.max(found, a.lvMin);
          }
        }
        return found;
      }, 0);
      if (blockLvMin > 0 && this.levelOf(blocker) < blockLvMin) {
        throw new Error(`效果限制：Lv${blockLvMin}以上でないとブロックできない`);
      }
      // 批次16：攔截者規格限制（コストN以上/Lv指定でしかブロックできない）
      for (const { idx, action } of this._scanFieldActions('blockRestriction')) {
        if (idx === defenderIdx) continue;
        const bc = this.db.getCard(blocker.cardId);
        if (action.costMin != null && bc.cost < action.costMin) {
          throw new Error(`效果限制：コスト${action.costMin}以上でしかブロックできない`);
        }
        if (action.spiritLv != null || action.ultimateLv != null) {
          const ok = (bc.type === 'spirit' && this.levelOf(blocker) === action.spiritLv)
            || (bc.type === 'ultimate' && this.levelOf(blocker) === action.ultimateLv)
            || (bc.type === 'brave' && this.levelOf(blocker) === action.spiritLv);
          if (!ok) throw new Error('效果限制：指定Lvでしかブロックできない');
        }
      }
      // 批次16：指定攔截者（相手がブロックするスピリットを指定できる）
      if (this.pendingAttack.designatedBlockerUid
          && blockerUid !== this.pendingAttack.designatedBlockerUid) {
        throw new Error('效果限制：被指定的精靈必須攔截');
      }
      // 官方規則：任何復甦狀態（直立）的精靈都能攔截，攔截時疲勞（橫置）。
      // 示範卡的 doubleBlocker 關鍵字保留為「疲勞時仍可再攔截一次」的例外。
      const keywords = card.keywords || [];
      const canBlockExhausted = keywords.includes('doubleBlocker') && !blocker.blockedThisTurn
        || blocker.forcedBlockTurn === this.turnCounter
        || this._allClauses(blocker).some((c) => c.actions?.some((a) => a.type === 'exhaustedBlock'))
        // 批次9：相手は疲労状態のスピリットでブロックできる（攻擊方場上條款）
        || this._p(this.activePlayerIndex).field.some((inst) =>
          this._allClauses(inst).some(({ clause }) =>
            this._clauseLvActive(clause, inst)
            && clause.actions.some((a) => a.type === 'exhaustedBlock'
              && a.side === 'opponent')));
      if (blocker.exhausted && !canBlockExhausted) {
        throw new Error('這張卡處於疲勞狀態，不能攔截');
      }
      this._payCombatCost(defenderIdx, blocker, 'block'); // 批次8 付費攔截
      // 批次10：疲労せずにブロックできる
      const noExhaustBlock = this._allClauses(blocker).some(({ clause }) =>
        this._clauseLvActive(clause, blocker)
        && clause.actions.some((a) => a.type === 'blockWithoutExhaust'));
      if (!noExhaustBlock) blocker.exhausted = true;
      blocker.blockedThisTurn = true;
      this._bumpEvent('blocked', defenderIdx, 1, blocker.cardId);
      this.pendingAttack.blockerUid = blockerUid;
      // 批次16：多體攔截（N体でないとブロックできない，自動追加攔截者；
      // 戰鬥結算逐體比較，近似同時バトル）
      const multiNeed = this._multiBlockRequirement(atkInst);
      if (multiNeed > 1) {
        const extras = p.field
          .filter((c) => c.uid !== blockerUid && !c.exhausted
            && Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)
            && !this._combatRestricted(c, 'block'))
          .sort((a, b) => this.effectiveBp(b) - this.effectiveBp(a))
          .slice(0, multiNeed - 1);
        if (extras.length < multiNeed - 1) {
          blocker.exhausted = false;
          blocker.blockedThisTurn = false;
          this.pendingAttack.blockerUid = null;
          throw new Error(`效果限制：${multiNeed}体でないとブロックできない`);
        }
        for (const extra of extras) {
          extra.exhausted = true;
          extra.blockedThisTurn = true;
          this._bumpEvent('blocked', defenderIdx, 1, extra.cardId);
        }
        this.pendingAttack.extraBlockerUids = extras.map((c) => c.uid);
        this.log.push({ type: 'multi-block', player: defenderIdx, count: multiNeed });
      }
      // 批次16：ブロックされたとき回復（battleWinRefresh onBlocked）
      if (atkInst && this._allClauses(atkInst).some(({ clause }) =>
        clause.actions.some((a) => a.type === 'battleWinRefresh' && a.onBlocked))) {
        atkInst.refreshAfterBattle = true;
      }
      this._fireEffects(defenderIdx, blocker, ['block', 'attackOrBlock']);
      if (this.winner !== null) return { blocked: true, winner: this.winner };
      // Flash 時機 B：攔截後雙方再輪流，防守方先
      this.pendingAttack.flashPhase = 'postBlock';
      this.pendingAttack.flashPriority = this._flashPriorityFirstIdx() ?? defenderIdx;
      this.pendingAttack.flashPasses = [];
      this.log.push({ type: 'declare-block', player: defenderIdx, uid: blockerUid });
      if (this.pendingEffectChoice || this.effectQueue.length) {
        return { pendingEffectChoice: true, blocked: true, flashPhase: 'postBlock' };
      }
      this._autoPassFlash();
      if (!this.pendingAttack) return this._lastCombatResult;
      return { blocked: true, flashPhase: this.pendingAttack.flashPhase, flashPriority: this.pendingAttack.flashPriority };
    } else {
      // 激突：攻擊者帶 clash 時，防守方有可攔截卡就必須攔截
      const hasClash = this.hasClash(atkInst);
      if (hasClash && this._p(defenderIdx).field.some((c) => this.canCombat(c, 'block'))) {
        throw new Error('激突：必須攔截這次攻擊');
      }
      // 批次16：可能ならN体でブロック（可攔截體數足夠時必須攔截）
      const multiNeedNoBlock = this._multiBlockRequirement(atkInst);
      if (multiNeedNoBlock > 1) {
        const able = this._p(defenderIdx).field
          .filter((c) => this.canCombat(c, 'block')).length;
        if (able >= multiNeedNoBlock) {
          throw new Error(`效果限制：可能なら${multiNeedNoBlock}体でブロックしなければならない`);
        }
      }
      if (this.pendingAttack.designatedBlockerUid) {
        const designated = this._p(defenderIdx).field
          .find((c) => c.uid === this.pendingAttack.designatedBlockerUid);
        if (designated && this.canCombat(designated, 'block')) {
          throw new Error('效果限制：被指定的精靈必須攔截');
        }
      }
      this.pendingAttack.blockerUid = null;
      // 批次9：ブロックされなかったとき（攻擊方場上條款）
      for (const inst of [...this._p(this.activePlayerIndex).field]) {
        this._fireEffects(this.activePlayerIndex, inst,
          ['attack', 'attackStepOwn', 'attackStepBoth'],
          { wasBlocked: false, eventPattern: 'ブロックされなかったとき' });
      }
    }
    this.log.push({ type: 'declare-block', player: defenderIdx, uid: blockerUid });
    return this._resolveCombat();
  }

  // _destroy 只會從 _resolveCombat 呼叫（戰鬥破壞），一定是「因對手而離場」；
  // 犧牲（sacrifice）等自己造成的離場是在 playCard 裡直接處理，不會經過這裡。
  // 這剛好符合官方規則「契約卡只有因對手效果離場時才能變成魂狀態」的限定。
  // 批次5：留場判定（自身/自己全體/系統/卡名範圍，含費用支付與每回合1次）
  _trySurvive(playerIdx, inst, reason = 'battle') {
    const p = this._p(playerIdx);
    if (!p.field.includes(inst)) return false;
    for (const holder of p.field) {
      for (const { clause } of this._allClauses(holder)) {
        if (!this._clauseLvActive(clause, holder)) continue;
        for (const a of clause.actions) {
          if (a.type !== 'survive') continue;
          if (a.effectOnly && reason !== 'effect') continue;
          if (a.battleOnly && reason !== 'battle') continue; // 批次11
          if (a.scope === 'self' && holder !== inst) continue;
          if (a.scope === 'ownFamily' && !this._instanceFamilies(inst).includes(a.family)) continue;
          if (a.scope === 'ownNamed' && a.name
              && !this._instanceNames(inst).some((n) => n.includes(a.name))) continue;
          if (a.oncePerTurn || /ターンに1回/.test(clause.body)) {
            holder._surviveUsed = holder._surviveUsed || {};
            if (holder._surviveUsed[clause.index] === this.turnCounter) continue;
          }
          // 批次18A：留場條件真判定（その中に〜があれば等；開啟卡池以
          // 牌庫頂近似，見 _conditionMet その中判定）
          if (/(?:その中に|カードがあれば|破棄したカード(?:の中に|が|のとき)|それが|そのカードが)/.test(clause.body)
              && !this._conditionMet(clause, playerIdx, holder)) continue;
          // 費用支付（核心送棄核/煌臨元破棄/手牌破棄），付不出就不留場
          const body = clause.body;
          let cm;
          if ((cm = body.match(/コア(\d+)個を(?:自分の)?トラッシュに置くことで/))) {
            const n = Number(cm[1]);
            if (p.reserve < n) continue;
            this.spendReserve(p, n, { to: 'trash' });
          } else if ((cm = body.match(/煌臨元カード(\d+)枚を破棄することで/))) {
            if ((inst.kourinStack?.length || 1) <= Number(cm[1])) continue;
            for (let i = 0; i < Number(cm[1]); i++) p.cardTrash.push(inst.kourinStack.shift());
          } else if ((cm = body.match(/手札[^。]{0,20}?(\d+)枚を破棄することで/))) {
            if (p.hand.length < Number(cm[1])) continue;
            p.cardTrash.push(...p.hand.splice(0, Number(cm[1])));
          } else if (/マジックカード1枚を破棄することで/.test(body)) {
            const mi = p.hand.findIndex((id) => this.db.getCard(id).type === 'magic');
            if (mi === -1) continue;
            p.cardTrash.push(p.hand.splice(mi, 1)[0]);
          }
          if (a.oncePerTurn || /ターンに1回/.test(clause.body)) {
            holder._surviveUsed[clause.index] = this.turnCounter;
          }
          if (a.state === 'exhausted') inst.exhausted = true;
          else if (a.state === 'refreshed') { inst.exhausted = false; inst.attackedThisTurn = false; }
          this.log.push({ type: 'survive', player: playerIdx, cardId: inst.cardId, uid: inst.uid });
          this._bumpEvent('survived', playerIdx, 1, inst.cardId);
          return true;
        }
      }
    }
    return false;
  }

  // 批次40：待機狀態統一入口（綜合規則10-2-2）。destination:
  // trash/vanish/hand/deckTop/deckBottom/exile/soul/soulPending。
  // - 進入待機時快照 preLv（消滅由呼叫端傳直前Lv），待機中 levelOf/
  //   effectiveBp/常時效果 Lv 啟用都以 preLv 結算；卡留在 field，
  //   故計數（體數）與符號輕減、費用增減等常時效果在待機中照算
  //   （10-2-2-2/10-2-2-4，官方例：待機中仍可輕減、仍計入體數）。
  // - 待機轉換（10-2-2-6）：結算中受另一離場效果改待機種類，舊待機
  //   未結算的誘發取消、新待機誘發照常觸發；但回手/回牌庫/除外待機
  //   中消滅不改目的地（呼叫端 _vanishIfBelowMinLevel 已擋）。
  // - 合體中宿主待機：Brave 維持合體（顏色/符號/BP/合體中效果保留），
  //   正式離場 sweep 時才分離（官方：分離效果を受けなければ合体したまま）。
  _enterStandby(inst, destination, reason, opts = {}) {
    const prev = inst.standby;
    if (prev && prev.destination === destination) return prev;
    if (prev) {
      // 取消舊待機世代未結算的誘發（正在結算的佇列頭不動，避免迭代中抽換）
      this.effectQueue = this.effectQueue.filter((job, i) =>
        !(job.sourceInst === inst && job.context?._standbyGen === prev.gen
          && !(i === 0 && job.actionIndex > 0)));
      this.log.push({ type: 'standby-transition', cardId: inst.cardId, uid: inst.uid,
        from: prev.destination, to: destination });
    }
    const preLv = opts.preLv ?? prev?.preLv ?? this.levelOf(inst);
    this._standbyGenSeq = (this._standbyGenSeq || 0) + 1;
    inst.standby = { destination, reason, preLv, gen: this._standbyGenSeq,
      bravesToRelease: opts.bravesToRelease ?? prev?.bravesToRelease ?? null };
    return inst.standby;
  }

  _destroy(playerIdx, uid, reason = 'battle', opts = {}) {
    const p = this._p(playerIdx);
    const idx = p.field.findIndex((c) => c.uid === uid);
    if (idx === -1) return;
    // 批次40 待機轉換：已是破壞/消滅/魂待機（目的地棄牌區/魂）不重複
    // 破壞；回手/回牌庫/除外/消滅待機中再受破壞效果，轉為破壞待機
    // （舊待機誘發取消、破壞時誘發新觸發，10-2-2-6）。
    const prevDest = p.field[idx].standby?.destination;
    if (prevDest && ['trash', 'soul', 'soulPending'].includes(prevDest)) return;
    const inst0 = p.field[idx];
    // 批次5：留場/破壞時回手優先於破壞結算
    if (this._trySurvive(playerIdx, inst0, reason)) return;
    const returnClause = this._allClauses(inst0).some(({ clause }) =>
      this._clauseLvActive(clause, inst0)
      && clause.actions.some((a) => a.type === 'returnToHand' && a.onDestroy
        && (!a.battleOnly || reason === 'battle'))); // 批次11
    if (returnClause) {
      this._enterStandby(inst0, 'hand', reason);
      this.log.push({ type: 'return-to-hand-instead', player: playerIdx, cardId: inst0.cardId, uid });
      this._fireEffects(playerIdx, inst0, ['destroyed', 'destroyedOrVanished', 'leaveField'],
        { destroyReason: reason, destroyed: true });
      if (!this._inCombat) this._sweepStandby();
      return;
    }
    this._destroyedThisTurn = this._destroyedThisTurn || {};
    this._destroyedThisTurn[playerIdx] = (this._destroyedThisTurn[playerIdx] || 0) + 1;
    this._bumpEvent('destroyed', playerIdx, 1, inst0.cardId);
    const inst = p.field[idx]; // 批次38 待機狀態：先留場，誘發結算完才離場
    const card = this.db.getCard(inst.cardId);
    // 批次40：合體 Brave 待機中維持合體，sweep 離場時才分離（舊版進
    // 待機即清空 bravedWith，待機中顏色/符號/BP/合體中效果全消失）。
    const bravesToRelease = null;

    // 契約卡：因對手效果離場時，可以不進棄卻區，改為在場地上變成「魂狀態」
    // 保留下來（官方規則其實是「可以選擇」，但目前沒有UI介面讓玩家選擇要不要
    // 保留，這裡簡化成自動保留；身上的能量歸還預備區）。目前沒有任何效果腳本
    // 可以把魂狀態的卡復活，所以會一直留在 soulStateZone 裡，之後有效果腳本
    // 系統再補上復活機制。
    // 批次36 官網對照：契約卡僅「因對手離場」可魂狀態（戰鬥或對手效果）；
    // 自身代價/自己效果破壞不魂狀態，照常進棄卻區並觸發破壞時效果。
    const byOpponent = opts.byOpponent ?? (reason === 'battle');
    if (card.contractCard && byOpponent) {
      // 批次39：契約魂狀態可選——人類玩家先選擇（官方：選べる），AI 自動保留。
      if (this.humanPlayers.includes(playerIdx) && !opts.soulChoiceResolved) {
        this._enterStandby(inst, 'soulPending', reason, { bravesToRelease });
        this.pendingSoulChoice = { playerIdx, uid, cardId: inst.cardId };
        this.log.push({ type: 'contract-soul-choice', player: playerIdx, cardId: inst.cardId, uid });
      } else {
        this._enterStandby(inst, 'soul', reason, { bravesToRelease });
        this._bumpEvent('soulState', playerIdx, 1, inst.cardId);
        this.log.push({ type: 'contract-soul-state', player: playerIdx, cardId: inst.cardId, uid });
      }
    } else if ((card.keywords || []).includes('encore') && p.reserve >= 1) {
      // Encore：可支付1核心讓卡片回手牌而非棄卻區（自動嘗試，核心不足則進棄卻區）
      this.spendReserve(p, 1, { to: 'trash', soulCountedInReserve: false });
      this._enterStandby(inst, 'hand', reason, { bravesToRelease });
      this.log.push({ type: 'encore-return', player: playerIdx, cardId: inst.cardId });
    } else {
      this._enterStandby(inst, 'trash', reason, { bravesToRelease });
      this.log.push({ type: 'destroy', player: playerIdx, cardId: inst.cardId, uid });
    }
    const wasBlocked = !!this.pendingAttack && (
      this.pendingAttack.blockerUid === uid ||
      (this.pendingAttack.attackerUid === uid && !!this.pendingAttack.blockerUid));
    this._fireEffects(playerIdx, inst, ['destroyed', 'destroyedOrVanished', 'leaveField'],
      { wasBlocked, destroyReason: reason, destroyed: true });
    // 批次5：自己其他卡的「〜が破壊されたとき」事件條款
    this._fireEventClauses(playerIdx, /破壊されたとき/, { destroyedInst: inst, destroyedCard: card, destroyReason: reason });
    this._fireEventClauses(this.opponentIndex(playerIdx), /相手のスピリットを破壊したとき|スピリットを破壊したとき/, { destroyedInst: inst, destroyedCard: card });
    if (!this.pendingBurstHint) {
      const uids = this._fireBurstEvent(playerIdx, 'own-spirit-destroyed').map((b) => b.uid);
      if (uids.length) this.pendingBurstHint = this._stampBurst({  ownerIdx: playerIdx, uids  });
    }
    if (!this._inCombat) this._sweepStandby();
  }

  _resolveCombat() {
    const result = this._resolveCombatWrapped();
    this._lastCombatResult = result;
    return result;
  }

  _resolveCombatWrapped() {
    this._inCombat = true;
    try {
      return this._resolveCombatInner();
    } finally {
      this._inCombat = false;
      this._processEffects(); // 戰鬥中排隊的破壞時效果在戰鬥後結算
      this._sweepStandby(); // 批次38 待機卡在誘發結算完後離場
      this._checkGameEnd('life-zero');
    }
  }

  _resolveCombatInner() {
    const attackerIdx = this.activePlayerIndex;
    const defenderIdx = this.opponentIndex(attackerIdx);
    const { attackerUid, blockerUid } = this.pendingAttack;
    const atkP = this._p(attackerIdx);
    const defP = this._p(defenderIdx);
    const attacker = atkP.field.find((c) => c.uid === attackerUid);
    if (!attacker) { // 攻擊者在效果結算中離場，戰鬥直接結束
      this.pendingAttack = null;
      return { attackerUid, blockerUid, blocked: false, destroyed: [], lifeLost: 0 };
    }
    const attackerCard = this.db.getCard(attacker.cardId);
    const result = { attackerUid, blockerUid, attackerIdx, defenderIdx, blocked: false, destroyed: [], lifeLost: 0 };
    // 批次5：バトルを終了する 效果使本次戰鬥無傷害結束
    if (this.pendingAttack.battleEnded) {
      this.log.push({ type: 'battle-ended-by-effect', attackerUid });
      this.pendingAttack = null;
      this._fireBattleEndEvents(attackerIdx, defenderIdx, attacker);
      return result;
    }

    if (blockerUid) {
      const blocker = defP.field.find((c) => c.uid === blockerUid);
      result.blocked = true;
      // 批次16：多體攔截逐體比較（同時バトル近似）＋比較替代
      const blockerUids = [blockerUid, ...(this.pendingAttack.extraBlockerUids || [])];
      const compareMode = this._battleCompareMode(attacker, blocker);
      let attackerDestroyed = false;
      for (const bUid of blockerUids) {
        const blk = defP.field.find((c) => c.uid === bUid);
        if (!blk || attackerDestroyed) continue;
        if (!atkP.field.includes(attacker)) { attackerDestroyed = true; break; }
        let atkVal = this._battleCompareValue(attacker, compareMode);
        let defVal = this._battleCompareValue(blk, compareMode);
        if (compareMode === 'highBp') {
          // BPの高いスピリットが破壊される
          if (atkVal > defVal) {
            this._destroy(attackerIdx, attackerUid);
            result.destroyed.push(attackerUid);
            attackerDestroyed = true;
          } else if (defVal > atkVal) {
            this._destroy(defenderIdx, bUid);
            result.destroyed.push(bUid);
          } else {
            this._destroy(defenderIdx, bUid);
            this._destroy(attackerIdx, attackerUid);
            result.destroyed.push(bUid, attackerUid);
            attackerDestroyed = true;
          }
          continue;
        }
        if (atkVal > defVal) {
          this._destroy(defenderIdx, bUid);
          result.destroyed.push(bUid);
        } else if (defVal > atkVal) {
          this._destroy(attackerIdx, attackerUid);
          result.destroyed.push(attackerUid);
          attackerDestroyed = true;
        } else {
          this._destroy(defenderIdx, bUid);
          this._destroy(attackerIdx, attackerUid);
          result.destroyed.push(bUid, attackerUid);
          attackerDestroyed = true;
        }
      }
      // 批次16：バトルで破壊したとき回復（battleWinRefresh）
      const survivor16 = atkP.field.find((c) => c.uid === attackerUid);
      if (survivor16 && result.destroyed.some((u) => blockerUids.includes(u))) {
        const refresh = this._allClauses(survivor16).some(({ clause }) =>
          clause.actions.some((a) => a.type === 'battleWinRefresh' && !a.onBlocked))
          || this._scanFieldActions('battleWinRefresh')
            .some(({ idx }) => idx === attackerIdx);
        if (refresh || survivor16.refreshAfterBattle) {
          survivor16.exhausted = false;
          survivor16.attackedThisTurn = false;
        }
      }
      const blockerSurvivor = defP.field.find((c) => c.uid === blockerUid);
      if (blockerSurvivor && result.destroyed.includes(attackerUid)
          && this._allClauses(blockerSurvivor).some(({ clause }) =>
            clause.actions.some((a) => a.type === 'battleWinRefresh'))) {
        blockerSurvivor.exhausted = false;
      }
    } else if (this.pendingAttack.designatedUid) {
      const designated = defP.field.find((c) => c.uid === this.pendingAttack.designatedUid);
      if (designated) {
        result.blocked = true;
        const compareModeD = this._battleCompareMode(attacker, designated);
        const atkBp = this._battleCompareValue(attacker, compareModeD);
        const defBp = this._battleCompareValue(designated, compareModeD);
        // 批次16：BPの高い方が破壊される（指定バトルでも反転）
        const atkWins = compareModeD === 'highBp' ? atkBp < defBp : atkBp > defBp;
        const defWins = compareModeD === 'highBp' ? defBp < atkBp : defBp > atkBp;
        if (atkWins) { this._destroy(defenderIdx, designated.uid); result.destroyed.push(designated.uid); }
        else if (defWins) { this._destroy(attackerIdx, attackerUid); result.destroyed.push(attackerUid); }
        else {
          this._destroy(defenderIdx, designated.uid);
          this._destroy(attackerIdx, attackerUid);
          result.destroyed.push(designated.uid, attackerUid);
        }
      }
    } else {
      const hits = this._lifeDamageAllowed(defenderIdx,
        this.instanceSymbolCount(attacker), attacker, true); // 未攔截傷害＝符號數（含合體Brave，生命保護判定後）
      const lifeToTrash = atkP.field.some((inst) =>
        this._allClauses(inst).some(({ clause }) =>
          clause.actions.some((a) => a.type === 'lifeCoreToTrash')));
      for (let i = 0; i < hits; i++) {
        if (defP.life <= 0) break;
        defP.life -= 1;
        if (lifeToTrash) defP.coreTrash += 1;
        else this._placeReturnedCores(defenderIdx, 1, 'life');
        result.lifeLost += 1;
        this._recordLifeLost(defenderIdx, 1);
        const bursts = this._fireBurstEvent(defenderIdx, 'life-reduced');
        if (bursts.length) result.availableBursts = (result.availableBursts || []).concat(bursts.map((b) => b.uid));
      }
      if (result.lifeLost > 0) this._checkAwakenings('life-reduced');
      if (result.availableBursts?.length) {
        // 符號傷害>1時同一張爆發卡會被多次觸發檢查掃到，uid 要去重，
        // 不然 AI/UI 會對同一張卡發動兩次而拋「找不到該爆發卡」。
        this.pendingBurstHint = this._stampBurst({  ownerIdx: defenderIdx, uids: [...new Set(result.availableBursts)]  });
      }
    }

    this.log.push({ type: 'combat-result', ...result });
    this.pendingAttack = null;
    if (result.lifeLost > 0) {
      this._fireEffects(attackerIdx, attacker, ['attack', 'attackStepOwn', 'attackStepBoth'], { lifeReduced: true, eventPattern: 'ライフを減らしたとき' });
      for (const inst of [...defP.field]) {
        this._fireEffects(defenderIdx, inst, ['attackStepOpp', 'attackStepBoth'], { ownLifeReduced: true, eventPattern: '自分のライフが減ったとき|ライフが減ったとき' });
      }
    }
    if (result.blocked && result.destroyed.length) {
      const survivor = atkP.field.find((c) => c.uid === attackerUid);
      if (survivor) {
        // 批次17：破壞後效果（ブロックしたスピリットを消滅/破壊したとき等）
        // 亦在戰鬥結算後以 battleDestroyed 觸發，攻擊宣告時不提前結算
        this._fireEffects(attackerIdx, survivor, ['attack', 'attackStepOwn', 'attackStepBoth'], { battleDestroyed: true, wasBlocked: true, eventPattern: 'BPを比べ相手のスピリットだけを破壊したとき|消滅/破壊したとき|破壊したとき' });
      }
      const blockerSurvivor = defP.field.find((c) => c.uid === blockerUid);
      if (blockerSurvivor && result.destroyed.includes(attackerUid)) {
        this._fireEffects(defenderIdx, blockerSurvivor, ['block', 'attackOrBlock', 'attackStepOpp', 'attackStepBoth'], { battleDestroyed: true, wasBlocked: true, eventPattern: '消滅/破壊したとき|破壊したとき' });
      }
    }

    // 批次16：連続バトル/もう1回アタック（extraBattle，回復して再攻擊可）
    {
      const atkSurvivor = atkP.field.find((c) => c.uid === attackerUid);
      if (atkSurvivor && defP.life > 0) {
        const extra = atkSurvivor.extraBattleLeft > 0
          || this._allClauses(atkSurvivor).some(({ clause }) =>
            clause.actions.some((a) => a.type === 'extraBattle'));
        if (extra) {
          if (atkSurvivor.extraBattleLeft > 0) atkSurvivor.extraBattleLeft--;
          atkSurvivor.exhausted = false;
          atkSurvivor.attackedThisTurn = false;
        }
        if (atkSurvivor.refreshAfterBattle) {
          atkSurvivor.exhausted = false;
          atkSurvivor.attackedThisTurn = false;
          atkSurvivor.refreshAfterBattle = false;
        }
      }
    }
    this._fireBattleEndEvents(attackerIdx, defenderIdx, attacker);
    this._checkGameEnd('life-zero'); // 批次38 即時統一判定
    return result;
  }

  _fireBattleEndEvents(attackerIdx, defenderIdx, attacker) {
    // 使用過的魔法回手（連續型條款，戰鬥結束時檢查）
    for (const idx of [attackerIdx, defenderIdx]) {
      const hasMagicReturn = this._p(idx).field.some((inst) =>
        this._allClauses(inst).some(({ clause }) =>
          this._clauseLvActive(clause, inst)
          && clause.actions.some((a) => a.type === 'magicReturn')));
      if (hasMagicReturn) {
        const used = this._magicUsedTurn?.[idx];
        if (used && used.turn === this.turnCounter) {
          for (const cardId of used.cardIds) {
            const ti = this._p(idx).cardTrash.indexOf(cardId);
            if (ti !== -1) {
              this._p(idx).cardTrash.splice(ti, 1);
              this._p(idx).hand.push(cardId);
              this.log.push({ type: 'magic-return', player: idx, cardId });
            }
          }
        }
      }
      this._fireEventClauses(idx, /バトルが終了したとき|バトル終了時/, { battleEnded: true, attackerInst: attacker });
    }
  }

  onSpiritSummoned(playerIdx) {
    // 供 UI／AI 在 playCard 召喚精靈後呼叫，觸發對手「opponent-spirit-summoned」爆發檢查
    return this._fireBurstEvent(this.opponentIndex(playerIdx), 'opponent-spirit-summoned');
  }

  // 批次38：生命/牌庫歸零統一即時判定＋同時勝利平手（綜合規則1-3-3）。
  // 生命歸零：任一時刻雙方同時<=0 為平手，單方<=0 對方勝（敗北迴避先結算）。
  // 牌庫歸零：官方於自己開始步驟判定；雙方同時為0平手，僅回合玩家為0判負。
  _checkGameEnd(kind = 'life-zero') {
    if (this.winner !== null || this.pendingFirstPlayer) return;
    if (kind === 'deck-out') {
      if (this.currentStep !== 'start') return;
      const active = this.activePlayerIndex;
      if (this._p(active).deck.length > 0) return;
      if (this._p(this.opponentIndex(active)).deck.length === 0) {
        this._endGame('draw', '雙方牌組同時為0張（deck-out平手）');
      } else {
        this._endGame(this.opponentIndex(active), '開始步驟時牌組為0張（deck-out）');
      }
      return;
    }
    let zero = [0, 1].filter((i) => this._p(i).life <= 0);
    if (!zero.length) return;
    // 敗北迴避逐方結算：能迴避者生命補1，不計入歸零。
    zero = zero.filter((i) => {
      if (this._loseAvoidApplies(i)) {
        this._p(i).life = 1;
        this.log.push({ type: 'lose-avoided', player: i, reason: 'life-zero' });
        return false;
      }
      return true;
    });
    if (zero.length === 2) this._endGame('draw', '雙方生命核心同時歸零（平手）');
    else if (zero.length === 1) this._endGame(this.opponentIndex(zero[0]), '生命核心歸零');
  }

  _loseAvoidApplies(loserIdx) {
    return this._scanFieldActions('loseAvoid')
      .some(({ idx, action }) => idx === loserIdx
        && (!action.color || this._p(loserIdx).field.every((c) =>
          this.instanceSymbolCount(c) === 0
          || this.instanceColors(c).every((col) => col === action.color))));
  }

  // 批次38：待機狀態（5-17）結算——破壞/消滅的卡先以 standby 留場，
  // 相關誘發效果結算完（佇列清空）才正式離場進棄牌區/魂狀態/回手。
  _sweepStandby() {
    if (this.effectQueue.length || this.pendingEffectChoice) return;
    for (let idx = 0; idx < 2; idx++) {
      const p = this._p(idx);
      // 批次41：Brave 單獨待機結算——誘發清空後 entry 正式離場。
      for (const host of p.field) {
        if (!host.bravedWith?.some((b) => b.standby)) continue;
        const leaving = host.bravedWith.filter((b) => b.standby);
        host.bravedWith = host.bravedWith.filter((b) => !b.standby);
        for (const brave of leaving) {
          const dest = brave.standby.destination;
          if (dest === 'hand') p.hand.push(brave.cardId);
          else if (dest === 'exile') p.exileZone = [...(p.exileZone || []), brave.cardId];
          else p.cardTrash.push(brave.cardId);
          this.log.push({ type: 'brave-standby-leave', player: idx, cardId: brave.cardId });
        }
      }
      for (const inst of [...p.field]) {
        if (!inst.standby) continue;
        const dest = inst.standby.destination || 'trash';
        if (dest === 'soulPending') continue; // 批次39 等契約魂選擇
        // 批次40：Brave 待機中維持合體，正式離場才分離（bravesToRelease
        // 為舊路徑相容；一般情況直接釋放仍合體中的 bravedWith）。
        const braves = inst.standby.bravesToRelease
          || (inst.bravedWith?.length ? [...inst.bravedWith] : null);
        p.field.splice(p.field.indexOf(inst), 1);
        delete inst.standby;
        this._returnSoulCore(p, inst);
        if (dest === 'soul') {
          // 批次39：創界神界放魂狀態時核心全回虛空；精靈核心回儲備（官網）
          const soulCard39 = this.db.getCard(inst.cardId);
          const isGrandwalker = soulCard39.type === 'nexus'
            && (/創界神/.test(soulCard39.text || '') || /創界神/.test(soulCard39.name || '')
              || (soulCard39.family || []).some((f) => /創界神/.test(f)));
          if (isGrandwalker) p.coreTrash += inst.cores.length;
          else p.reserve += inst.cores.length;
          if (braves) { inst.bravedWith = braves; this._releaseBraves(idx, inst); }
          p.soulStateZone.push({ uid: inst.uid, cardId: inst.cardId });
        } else if (dest === 'hand') {
          p.reserve += inst.cores.length;
          if (braves) { inst.bravedWith = braves; this._releaseBraves(idx, inst); }
          p.hand.push(inst.cardId);
        } else if (dest === 'vanish') {
          p.reserve += inst.cores.length;
          if (braves) { inst.bravedWith = braves; this._releaseBraves(idx, inst); }
          p.cardTrash.push(inst.cardId);
        } else if (dest === 'deckTop' || dest === 'deckBottom' || dest === 'exile') {
          // 批次40：回牌庫/除外待機結算完才移動，核心回儲備（10-2-2-5 類推）
          p.reserve += inst.cores.length;
          if (braves) { inst.bravedWith = braves; this._releaseBraves(idx, inst); }
          if (dest === 'deckTop') p.deck.unshift(inst.cardId);
          else if (dest === 'deckBottom') p.deck.push(inst.cardId);
          else p.exileZone = [...(p.exileZone || []), inst.cardId];
        } else {
          this._placeReturnedCores(idx, inst.cores.length, 'destroyed');
          if (braves) { inst.bravedWith = braves; this._releaseBraves(idx, inst); }
          p.cardTrash.push(inst.cardId);
        }
        this.log.push({ type: 'standby-leave', player: idx, cardId: inst.cardId, uid: inst.uid, destination: dest });
      }
    }
  }

  // 批次39：契約魂狀態選擇（accept=保留魂狀態，decline=照常進棄牌區）
  resolveSoulChoice(playerIdx, accept) {
    const pend = this.pendingSoulChoice;
    if (!pend || pend.playerIdx !== playerIdx) throw new Error('目前沒有等待選擇的契約魂狀態');
    const p = this._p(playerIdx);
    const inst = p.field.find((c) => c.uid === pend.uid && c.standby?.destination === 'soulPending');
    this.pendingSoulChoice = null;
    if (!inst) throw new Error('找不到待選擇的契約卡');
    inst.standby.destination = accept ? 'soul' : 'trash';
    if (accept) this._bumpEvent('soulState', playerIdx, 1, inst.cardId);
    this.log.push({ type: accept ? 'contract-soul-state' : 'contract-soul-declined', player: playerIdx, cardId: inst.cardId, uid: inst.uid });
    this._sweepStandby();
    return inst;
  }

  _endGame(winnerIdx, reason) {
    if (this.winner !== null) return; // 已結束就不再重複判定／記錄
    if (winnerIdx === 'draw') {
      this.winner = 'draw';
      this.winnerReason = reason || '平手'; // 批次43 結算畫面勝負原因
      this.log.push({ type: 'game-end', winner: 'draw', reason });
      return;
    }
    // 批次16：敗北迴避（ライフが0になっても敗北しない，生命補1繼續）
    const loserIdx = this.opponentIndex(winnerIdx);
    const loseAvoid = this._scanFieldActions('loseAvoid')
      .some(({ idx, action }) => idx === loserIdx
        && (!action.color || this._p(loserIdx).field.every((c) =>
          this.instanceSymbolCount(c) === 0
          || this.instanceColors(c).every((col) => col === action.color))));
    if (loseAvoid && this._p(loserIdx).life <= 0) {
      this._p(loserIdx).life = 1;
      this.log.push({ type: 'lose-avoided', player: loserIdx, reason });
      return;
    }
    this.winner = winnerIdx;
    this.winnerReason = reason === 'surrender' ? '對手投降' : (reason || '生命核心歸零');
    this.log.push({ type: 'game-end', winner: winnerIdx, reason });
  }

  // 投降：任一玩家在對局未結束時可投降，對手直接獲勝。
  // UI 端要先跳確認（防誤觸）；線上由 server 驗證後呼叫。
  surrender(playerIdx) {
    if (this.winner !== null) throw new Error('對局已經結束');
    if (playerIdx !== 0 && playerIdx !== 1) throw new Error('玩家編號錯誤');
    this.log.push({ type: 'surrender', player: playerIdx });
    this._endGame(this.opponentIndex(playerIdx), 'surrender');
  }

  // ---- 給 UI／AI 用的唯讀狀態快照 ----
  getState(forPlayerIdx = null) {
    const snapshotPlayer = (p, hideHand) => ({
      index: p.index,
      name: p.name,
      deckCount: p.deck.length,
      hand: hideHand ? p.hand.map(() => null) : [...p.hand],
      handCount: p.hand.length,
      field: p.field.map((c) => ({ ...c, bp: this.effectiveBp(c), lv: this.levelOf(c), shinKaihou: this.isShinKaihouState(c) })), // 批次110 P0：UI 徽章用引擎 Lv/真界放狀態，不再自己猜
      burstZoneCount: p.burstZone.length,
      // 批次89：自己的爆發埋伏卡可點開確認（hideHand=false 才給；
      // 線上 getState(i) 只揭露本人、對手拿到空陣列，觀戰另剝除）。
      burstZoneCards: hideHand ? [] : p.burstZone.map((b) => ({ uid: b.uid, cardId: b.cardId })),
      soulStateZone: [...p.soulStateZone],
      mirageZone: [...p.mirageZone],
      counter: p.counter || 0,
      exileZone: [...(p.exileZone || [])],
      cardTrash: [...p.cardTrash],
      life: p.life,
      reserve: p.reserve,
      coreTrash: p.coreTrash,
      soulCoreInReserve: p.soulCoreLocation === 'reserve',
      soulCoreLocation: p.soulCoreLocation || 'reserve',
      soulCoreHolderUid: p.field.find((c) => c.soulCore)?.uid || null,
    });
    return {
      format: this.format,
      turnNumber: this.turnNumber,
      step: this.currentStep,
      activePlayerIndex: this.activePlayerIndex,
      pendingAttack: this.pendingAttack,
      pendingBurstHint: this.pendingBurstHint,
      pendingSoulChoice: this.pendingSoulChoice || null,
      pendingUTriggerResult: this.pendingUTriggerResult,
      burstSetThisTurn: this.burstSetThisTurn,
      winner: this.winner,
      winnerReason: this.winnerReason || null, // 批次43
      pendingMulligan: this.pendingMulligan ? { playerIdx: this.mulliganPlayerIdx } : null,
      firstPlayerIndex: this.firstPlayerIndex,
      pendingFirstPlayer: this.pendingFirstPlayer ? {
        phase: this.pendingFirstPlayer.phase,
        chooser: this.pendingFirstPlayer.chooser,
        chosen: [0, 1].filter((i) => this.pendingFirstPlayer.choices?.[i] !== undefined),
        lastResult: this.pendingFirstPlayer.lastResult,
      } : null,
      recentLog: this.log.slice(-10),
      // 批次50：Log 抽屜專用較大視窗（recentLog 10 筆只夠音效/摘要，
      // 抽屜依回合分組時標題常被截斷、看不到前幾回合）。
      logWindow: this.log.slice(-160),
      // 批次29/30 契約：kind（target/search/optional/chooseEffect/
      // opponentDiscard）、phase（destination/pick/order）、destination/
      // destinations、playerIdx、sourcePlayerIdx、sourceCardId、actionType、
      // candidates（key/cardId/label/zone/ownerIdx/destination）、remaining、
      // optional。對手/觀戰者（forPlayerIdx 非選擇者）只看得到 waiting 與
      // 公開欄位，看不到候選清單（search 候選卡面、對手手牌保密）。
      pendingEffectChoice: this.pendingEffectChoice ? (
        (forPlayerIdx === null || forPlayerIdx === this.pendingEffectChoice.playerIdx)
          ? {
              kind: this.pendingEffectChoice.kind || 'target',
              phase: this.pendingEffectChoice.phase || 'pick',
              destination: this.pendingEffectChoice.destination ?? null,
              destinations: this.pendingEffectChoice.destinations ?? null,
              playerIdx: this.pendingEffectChoice.playerIdx,
              sourcePlayerIdx: this.pendingEffectChoice.sourcePlayerIdx ?? this.pendingEffectChoice.playerIdx,
              sourceCardId: this.pendingEffectChoice.sourceCardId,
              trigger: this.pendingEffectChoice.trigger,
              actionType: this.pendingEffectChoice.actionType,
              label: this.pendingEffectChoice.label || null,
              remaining: this.pendingEffectChoice.remaining,
              optional: this.pendingEffectChoice.optional,
              candidates: this.pendingEffectChoice.candidates.map((c) => {
                const inst = c.uid ? this.players.flatMap((pl) => pl.field).find((x) => x.uid === c.uid) : null;
                return { key: c.key, cardId: c.cardId,
                  label: c.label || this._cardLabel(c.cardId),
                  bp: c.bp ?? null, zone: c.zone || 'field',
                  ownerIdx: c.ownerIdx ?? null, destination: c.destination ?? null,
                  cores: inst ? inst.cores.length : null,
                  exhausted: inst ? !!inst.exhausted : null };
              }),
            }
          : {
              kind: this.pendingEffectChoice.kind || 'target',
              phase: this.pendingEffectChoice.phase || 'pick',
              destination: this.pendingEffectChoice.destination ?? null,
              playerIdx: this.pendingEffectChoice.playerIdx,
              sourcePlayerIdx: this.pendingEffectChoice.sourcePlayerIdx ?? this.pendingEffectChoice.playerIdx,
              sourceCardId: this.pendingEffectChoice.sourceCardId,
              actionType: this.pendingEffectChoice.actionType,
              remaining: this.pendingEffectChoice.remaining,
              optional: this.pendingEffectChoice.optional,
              waiting: true,
            }
      ) : null,
      players: this.players.map((p, i) =>
        snapshotPlayer(p, forPlayerIdx !== null && i !== forPlayerIdx)
      ),
    };
  }
}
