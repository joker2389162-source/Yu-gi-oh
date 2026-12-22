import { RULES, TURN_STEPS } from './rules.js';
import { parseCardEffects, burstEventFor, parseCombineCondition, parseKourinCondition, conditionMatches } from './effects.js';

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
  constructor(deckDefs, db, { seed, humanPlayers = [], aiDifficulties = {} } = {}) {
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
    this.activePlayerIndex = 0;
    this.pendingAttack = null; // { attackerUid, blockerUid }
    this.pendingBurstHint = null; // { ownerIdx, uids } - 剛觸發、還沒被消化的爆發發動機會
    this.pendingUTriggerResult = null; // 最近一次 U觸發 的結果，供 UI 顯示
    this.burstSetThisTurn = 0;
    // 賽制影響步驟流程：永恆賽沒有第二主要步驟，標準賽才有。
    this.format = deckDefs[0]?.format || 'standard';

    this.players = deckDefs.map((deckDef, idx) => this._buildPlayer(deckDef, idx));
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
    this._runStepEntry();
  }

  _runStepEntry() {
    const step = this.currentStep;
    const active = this.activePlayerIndex;
    if (step === 'core') {
      // Core步驟：從虛空放1個核心到儲備區（先攻第一回合在 nextStep 跳過本步驟）。
      this._p(active).reserve += 1;
      // 批次9：コアステップで得られるコアを+N個する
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
      // 批次5：棄核核心不回儲備（coreReturnLock，對手場上條款）
      // 批次15：雙方型（side both）任一方場上都封鎖
      const coreLocked = [0, 1].some((idx) => this._p(idx).field.some((inst) =>
        this._allClauses(inst).some(({ clause }) =>
          clause.actions.some((a) => a.type === 'coreReturnLock'
            && (a.side === 'both' || idx !== active))
          && this._conditionMet(clause, idx, inst))));
      if (!coreLocked) {
        p.reserve += p.coreTrash;
        p.coreTrash = 0;
      }
      // 復甦步驟只復甦回合玩家自己的卡片；防守時疲勞的卡要等自己回合才復甦。
      // 批次5：回復できない 限制（自身/自己全體/對手全體/雙方）
      for (const c of p.field) {
        if (!this._refreshBlocked(active, c)) c.exhausted = false;
        c.attackedThisTurn = false;
        c.blockedThisTurn = false;
      }
    } else if (step === 'start') {
      this.burstSetThisTurn = 0;
      this._lifeLostThisTurn = {};
      this._attacksThisTurn = {};
      this._destroyedThisTurn = {};
      // 批次9：本回合事件計數（この効果で〜したとき延遲條件判定）
      this._vanishedThisTurn = {};
      this._eventCounts = {};
      this._eventCards = {};
      if (this._p(active).deck.length === 0) {
        this._endGame(this.opponentIndex(active), '開始步驟時牌組為0張（deck-out）');
      }
    }
    this.log.push({ type: 'step', step, activePlayer: active, turn: this.turnNumber });
    if (step === 'start') this._checkAwakenings('turn-start');
    // 步驟觸發效果（開始／抽牌／攻擊步驟開始／結束）
    const stepTriggers = {
      start: ['startStepOwn'], draw: ['drawStepOwn'],
      attack: ['attackStepStartOwn'], end: ['endStepOwn'],
    }[step];
    if (stepTriggers && this.winner === null) {
      for (const inst of [...this._p(active).field]) {
        this._fireEffects(active, inst, stepTriggers);
      }
    }
    // 批次9：【X】は『相手のターン』にも発揮される（timingShift）
    if (step === 'start' && this.winner === null) {
      const oppIdx = this.opponentIndex(active);
      for (const inst of [...this._p(oppIdx).field]) {
        this._fireEffects(oppIdx, inst, ['turnOpp']);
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
          this.log.push({ type: 'awaken', player: p.index, uid: inst.uid, fromId: card.id, toId: card.awakening.afterId });
        }
      }
    }
  }

  _isFirstTurnOfGame() {
    return this.turnNumber === 1 && this.activePlayerIndex === 0;
  }

  _stepSkipped(step) {
    // 先攻第一回合跳過 Core／攻擊／第二主要步驟（官方 First Turn Exception）。
    if (this._isFirstTurnOfGame() && ['core', 'attack', 'main2'].includes(step)) return true;
    // 永恆賽沒有第二主要步驟。
    if (this.format === 'eternal' && step === 'main2') return true;
    return false;
  }

  nextStep() {
    this._assertNoPendingChoice();
    if (this.winner !== null) return;
    this.pendingBurstHint = null;
    this.pendingUTriggerResult = null;
    do {
      this.stepIndex++;
      if (this.stepIndex >= TURN_STEPS.length) {
        this.stepIndex = 0;
        this.activePlayerIndex = this.opponentIndex(this.activePlayerIndex);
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
    const card = this.db.getCard(instance.cardId);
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
        if (due.payKind === 'destroyOwn') this._destroy(ownerIdx, c.uid, 'effect');
        else { c.exhausted = true; this._bumpEvent('exhausted', ownerIdx, 1, c.cardId); }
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
      p.reserve -= fromReserve; remaining -= fromReserve;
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
      for (const a of clause.actions) if (a.type === 'keywordTreat') kws.add(a.keyword);
    }
    return [...kws];
  }

  // 批次5：Lv 視為高 N 級（lvTreat lvBonus），以原始 Lv 判定條款啟用避免遞迴
  _lvBonus(instance, baseLv) {
    let bonus = 0;
    for (const { clause } of this._allClauses(instance)) {
      if (clause.lv && (baseLv < clause.lv.min || baseLv > clause.lv.max)) continue;
      for (const a of clause.actions) if (a.type === 'lvTreat' && a.lvBonus) bonus = Math.max(bonus, a.lvBonus);
    }
    return bonus;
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
            if (a.type === 'costSetNamed' && !a.fieldOnly && (a.both || idx === playerIdx) && matchesNamed(a)) {
              // 批次9：コストを自分のライフと同じ数にする
              const setCost = a.costFromLife ? this._p(playerIdx).life : a.cost;
              namedSet = namedSet == null ? setCost : Math.min(namedSet, setCost);
            }
            // 批次9：具名全體費用增加（自分のスピリットの「X」すべてのコスト+N）
            if (a.type === 'costUpNamed' && !a.fieldOnly && idx === playerIdx
                && a.name && card.name.includes(a.name)) {
              namedDown -= a.amount;
            }
            // 批次15：雙方手札魔法全體加費（お互いの手札にあるマジック
            // カードすべてをコスト+Nする，持有者在任一方都生效）
            if (a.type === 'costUpNamed' && !a.fieldOnly && a.both && matchesNamed(a)) {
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
          if (a.per === 'oppLocked') {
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
    let finalCost = Math.max(0, card.cost + costUp - alleviation - costDown - namedDown);
    if (namedSet != null) finalCost = Math.min(finalCost, namedSet);
    for (const clause of parseCardEffects(card)) {
      const cs = clause.actions.find((a) => a.type === 'costSet' && !a.fieldOnly);
      if (!cs) continue;
      // 條件型費用固定只在可判定條件成立時套用（其餘近似套用）
      if (/アルティメットがいる/.test(clause.body)
          && !this._p(playerIdx).field.some((i) => this.db.getCard(i.cardId).type === 'ultimate')) continue;
      if (/アタックしている間/.test(clause.body) && !this.pendingAttack) continue;
      // 批次10：具名存在/使用時等可判定條件以 playingCard 脈絡判定
      if (/がいる間|があるとき|を使用するとき|があれば/.test(clause.body)
          && !this._conditionMet(clause, playerIdx,
            { uid: 'playcost', cardId: card.id, cores: [], kourinStack: [card.id] },
            { playingCard: card })) continue;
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
  _playRestrictionBlocks(playerIdx, card) {
    // 批次9：魔法使用後主要步驟結束（本回合不能再打出）
    if (this._mainStepEndedTurn === this.turnCounter
        && playerIdx === this.activePlayerIndex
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
  _freeSummonBlocked(playerIdx) {
    const opp = this._p(this.opponentIndex(playerIdx));
    return opp.field.some((inst) => this._allClauses(inst).some(({ clause }) =>
      this._clauseLvActive(clause, inst)
      && clause.actions.some((a) => a.type === 'playRestriction' && a.freeOnly)));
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
    if (this._reservePayLocked(playerIdx)) {
      return this._fieldPayableCores(playerIdx) >= cost.finalCost
        && this._p(playerIdx).reserve >= cost.minCores;
    }
    return this._p(playerIdx).reserve >= cost.total;
  }

  // 批次10b：相手はリザーブからコストを支払えない
  _reservePayLocked(playerIdx) {
    const oppIdx = this.opponentIndex(playerIdx);
    return this._p(oppIdx).field.some((inst) =>
      this._allClauses(inst).some(({ clause }) =>
        this._clauseLvActive(clause, inst)
        && clause.actions.some((a) => a.type === 'reservePayLock')
        && this._conditionMet(clause, oppIdx, inst)));
  }

  _fieldPayableCores(playerIdx) {
    return this._p(playerIdx).field.reduce((sum, inst) =>
      sum + Math.max(0, inst.cores.length
        - this._minCoresRequired(this.db.getCard(inst.cardId))), 0);
  }

  // ---- 費用支付 ----
  _payCost(playerIdx, amount) {
    const p = this._p(playerIdx);
    if (amount > 0 && this._reservePayLocked(playerIdx)) {
      if (this._fieldPayableCores(playerIdx) < amount) {
        throw new Error('效果限制：不能從儲備支付費用，場上可支付核心不足');
      }
      let remaining = amount;
      const sorted = [...p.field].sort((a, b) => b.cores.length - a.cores.length);
      for (const inst of sorted) {
        if (remaining <= 0) break;
        const excess = Math.max(0, inst.cores.length
          - this._minCoresRequired(this.db.getCard(inst.cardId)));
        const take = Math.min(excess, remaining);
        inst.cores.splice(0, take);
        remaining -= take;
      }
      p.coreTrash += amount;
      this.log.push({ type: 'pay-cost-from-field', player: playerIdx, count: amount });
      return;
    }
    if (p.reserve < amount) throw new Error('儲備核心不足，無法支付費用');
    p.reserve -= amount;
    p.coreTrash += amount;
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
      const idx = p.field.findIndex((c) => c.uid === uid);
      p.field.splice(idx, 1);
      p.reserve += inst.cores.length; // 離場卡片身上的核心回儲備區
      this._returnSoulCore(p, inst);
      this._releaseBraves(playerIdx, inst);
      p.cardTrash.push(inst.cardId);
      this._vanishedThisTurn = this._vanishedThisTurn || {};
      this._vanishedThisTurn[playerIdx] = (this._vanishedThisTurn[playerIdx] || 0) + 1;
      this._bumpEvent('vanished', playerIdx, 1, inst.cardId);
      this.log.push({ type: 'vanish', player: playerIdx, cardId: inst.cardId, uid, reason: 'below-min-level' });
    }
  }

  // ---- 從儲備移動能量到場上卡片（可一次移動多點） ----
  attachCore(playerIdx, targetUid, amount = 1) {
    this._assertNoPendingChoice();
    this._assertOwnMainPhase(playerIdx);
    this.pendingBurstHint = null;
    const p = this._p(playerIdx);
    if (p.reserve < amount) throw new Error('儲備核心不足');
    const target = p.field.find((c) => c.uid === targetUid);
    if (!target) throw new Error('找不到場上目標卡片');
    if (this._coreMoveBlocked(playerIdx, target)) throw new Error('效果限制：不能移動核心');
    // 批次15：核心上限/自身放置封鎖
    if (target.cores.length + amount > this._coreCapFor(target)) {
      throw new Error('效果限制：核心數量已達上限');
    }
    if (this._allClauses(target).some(({ clause }) =>
      clause.actions.some((a) => a.type === 'corePlaceLock'))) {
      throw new Error('效果限制：這張卡不能放置核心');
    }
    p.reserve -= amount;
    for (let i = 0; i < amount; i++) target.cores.push(1);
    this.log.push({ type: 'attach-core', player: playerIdx, target: targetUid, amount });
  }

  // ---- 把場上卡片身上的能量移回儲備區（官方規則校正：能量數量是可增可減的
  // 當前值，不是只能疊加；若移走後低於維持最低Lv所需數量，卡片會直接消滅）----
  detachCore(playerIdx, sourceUid, amount = 1) {
    this._assertNoPendingChoice();
    this._assertOwnMainPhase(playerIdx);
    this.pendingBurstHint = null;
    const p = this._p(playerIdx);
    const source = p.field.find((c) => c.uid === sourceUid);
    if (!source) throw new Error('找不到場上來源卡片');
    if (this._coreMoveBlocked(playerIdx, source)) throw new Error('效果限制：不能移動核心');
    if (source.cores.length < amount) throw new Error('這張卡身上的能量不足');
    source.cores.splice(0, amount);
    p.reserve += amount;
    this.log.push({ type: 'detach-core', player: playerIdx, source: sourceUid, amount });
    this._vanishIfBelowMinLevel(playerIdx, sourceUid);
  }

  // ---- 把場上一張卡片身上的能量直接移到另一張卡片身上（不經過儲備區）----
  moveCoreBetweenField(playerIdx, sourceUid, targetUid, amount = 1) {
    this._assertNoPendingChoice();
    this._assertOwnMainPhase(playerIdx);
    this.pendingBurstHint = null;
    const p = this._p(playerIdx);
    const source = p.field.find((c) => c.uid === sourceUid);
    const target = p.field.find((c) => c.uid === targetUid);
    if (!source || !target) throw new Error('找不到場上來源或目標卡片');
    if (source === target) throw new Error('來源跟目標不能是同一張卡');
    if (this._coreMoveBlocked(playerIdx, source)) throw new Error('效果限制：不能移動核心');
    if (target.cores.length + amount > this._coreCapFor(target)) {
      throw new Error('效果限制：核心數量已達上限');
    }
    if (source.cores.length < amount) throw new Error('這張卡身上的能量不足');
    source.cores.splice(0, amount);
    for (let i = 0; i < amount; i++) target.cores.push(1);
    this.log.push({ type: 'move-core', player: playerIdx, source: sourceUid, target: targetUid, amount });
    this._vanishIfBelowMinLevel(playerIdx, sourceUid);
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
      const effLv = baseLv + this._lvBonus(instance, baseLv);
      for (const level of card.bpLevels) {
        if (level.bp !== null && level.lv <= effLv
            && coreCount >= this._lvCostFor(instance, level.lv, level.cores)) bp = level.bp;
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
                  const entry = card.bpLevels.find((l) => l.lv === a.lv);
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
    for (const b of instance.bravedWith || []) {
      if (!braveBpZero) bp += this.db.getCard(b.cardId).bp || 0; // 合體BP（以印刷BP近似）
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

  levelOf(instance) {
    if (instance.minLvTreat) return 1; // 批次10b：最低Lvとして扱う
    const card = this.db.getCard(instance.cardId);
    if (!Array.isArray(card.bpLevels) || !card.bpLevels.length) return 1;
    let lv = 1;
    for (const level of card.bpLevels) {
      // 批次15：Lvコスト修正後的門檻真判定
      if (instance.cores.length >= this._lvCostFor(instance, level.lv, level.cores)) {
        lv = Math.max(lv, level.lv);
      }
    }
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
    return Math.min(maxLv, lv + this._lvBonus(instance, lv));
  }

  _clauseLvActive(clause, instance) {
    if (!clause.lv || !instance) return true;
    const lv = this.levelOf(instance);
    return lv >= clause.lv.min && lv <= clause.lv.max;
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
        && !(context.destroyed || clause.trigger === 'destroyed')) return false;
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
          && !(clause.trigger === 'destroyed' && context.destroyReason === 'effect')) return false;
      if (/相手によって(?:自分の)?フィールドを離れるとき/.test(firstSentence)
          && !context.destroyedInst && clause.trigger !== 'destroyed') return false;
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
          if (a.type === 'spiritCountTreat') n += Math.max(0, a.count - 1);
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
    if (spec.costMax != null && effCost > spec.costMax) return false;
    if (spec.costMin != null && effCost < spec.costMin) return false;
    if (spec.coreMax != null && (instance.cores?.length || 0) > spec.coreMax) return false;
    if (spec.family && !this._instanceFamilies(instance).includes(spec.family)) return false;
    if (spec.color && !this.instanceColors(instance).includes(spec.color)) return false;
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
            }
          }
        }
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
    return names;
  }

  _selectTargets(playerIdx, action, sourceInst) {
    const oppIdx = this.opponentIndex(playerIdx);
    const sideIdx = action.side === 'opponent' ? oppIdx : playerIdx;
    let pool = this._p(sideIdx).field.filter((c) => this._matchesSpec(c, action));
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
    return this._p(ownerIdx).field.some((inst) => inst !== instance
      && this._allClauses(inst).some(({ clause }) =>
        this._clauseLvActive(clause, inst)
        && clause.actions.some((a) => a.type === 'protection'
          && a.scope === 'ownAll'
          && (!a.family || this._instanceFamilies(instance).includes(a.family)))
        && this._conditionMet(clause, ownerIdx, inst)));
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
    this.effectQueue.push({ playerIdx, sourceInst, clause, actionIndex: 0, context });
  }

  // ---- 批次5 輔助：魂核心 / 效果無效 / 生命保護 / 事件條款 ----
  _placeSoulCore(player, instance) {
    if (player.soulCoreInReserve === undefined) player.soulCoreInReserve = true;
    if (player.soulCoreInReserve && instance.cores.length > 0 && !instance.soulCore) {
      instance.soulCore = true;
      player.soulCoreInReserve = false;
    }
  }

  _returnSoulCore(player, instance) {
    if (instance?.soulCore) {
      instance.soulCore = false;
      player.soulCoreInReserve = true;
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
          if (a.type === 'counterTreat' && a.target !== 'own'
              && this._conditionMet(clause, this.opponentIndex(playerIdx), inst)) {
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
          if (a.type === 'counterTreat' && a.target === 'own'
              && this._conditionMet(clause, playerIdx, inst)) {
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
      if (clause.oncePerTurn) {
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
    if (!job.clause.deferredCondition || job.conditionChecked) return true;
    job.conditionChecked = true;
    return this._conditionMet(job.clause, job.playerIdx, job.sourceInst, job.context);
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
        const job = this.effectQueue[0];
        if (!this._deferredConditionOk(job)) { this.effectQueue.shift(); continue; }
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
        const callbacks = this.afterEffectQueue.splice(0);
        for (const cb of callbacks) cb();
      }
      // 回呼可能又排入新效果（例如戰鬥破壞觸發）：迭代續跑而非遞迴
      let guard = 0;
      while (this.effectQueue.length && !this.pendingEffectChoice && !this._inCombat
          && this.winner === null && guard++ < 50) {
        if (this._effectBudget-- <= 0) { this.effectQueue.length = 0; break; }
        const job = this.effectQueue[0];
        if (!this._deferredConditionOk(job)) { this.effectQueue.shift(); continue; }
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
          const callbacks = this.afterEffectQueue.splice(0);
          for (const cb of callbacks) cb();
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
    if (action.type === 'trashToHand' || action.type === 'deployFree'
        || ((action.type === 'summonFree' || action.type === 'summonPaid') && action.from !== 'self')) {
      if (action.type === 'deployFree' && action.from === 'soul') {
        return p.soulStateZone.map((c, i) => ({ key: `soul:${i}`, cardId: c.cardId, zone: 'soul', index: i }));
      }
      const zoneName = action.type === 'trashToHand' || action.from === 'trash' ? 'trash' : 'hand';
      const zone = zoneName === 'trash' ? p.cardTrash : p.hand;
      // 批次9：棄卻區保護（一切の効果を受けず）時棄卻區卡不能被效果選取
      if (zoneName === 'trash' && this._trashProtected(playerIdx)) return [];
      return zone
        .map((cardId, i) => ({ key: `${zoneName}:${i}`, cardId, zone: zoneName, index: i }))
        .filter(({ cardId }) => {
          const card = this.db.getCard(cardId);
          if ((action.type === 'summonFree' || action.type === 'summonPaid' || action.type === 'deployFree')
              && !['spirit', 'ultimate', 'brave', 'nexus'].includes(card.type)) return false;
          if (action.nameContains && !card.name.includes(action.nameContains)) return false;
          return this._matchesSpec({ cardId, cores: [] }, action);
        });
    }
    const sideIdx = action.side === 'opponent' ? oppIdx : playerIdx;
    let pool = this._p(sideIdx).field.filter((c) => this._matchesSpec(c, action));
    if (action.type === 'coreToOwnSpirit' || action.type === 'coreFromTrash' || action.type === 'coreFromReserve') {
      pool = pool.filter((c) => [...Game.COMBAT_TYPES, 'nexus'].includes(this.db.getCard(c.cardId).type));
      if (action.name) {
        pool = pool.filter((c) => this._instanceNames(c).some((n) => n.includes(action.name)));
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
    if (action.type === 'exhaust' && action.side === 'opponent') pool = pool.filter((c) => !c.exhausted);
    return pool.map((c) => ({ key: c.uid, uid: c.uid, cardId: c.cardId, bp: this.effectiveBp(c), ownerIdx: sideIdx }));
  }

  static CHOICE_ACTIONS = ['destroy', 'exhaust', 'refresh', 'bounce', 'bottomDeck', 'topDeck', 'bpModify', 'coreRemove', 'unblockable', 'trashToHand', 'summonFree', 'summonPaid', 'discardOwnHand', 'coreToOwnSpirit', 'deployFree', 'coreFromTrash', 'coreFromReserve', 'bpSet', 'forcedAttack', 'effectLoss', 'symbolSet', 'combatLock', 'lifeBlockTarget', 'costUpNamed'];

  _maybePauseForChoice(playerIdx, sourceInst, clause, action) {
    if (!this.humanPlayers.includes(playerIdx)) return false;
    if (!Game.CHOICE_ACTIONS.includes(action.type)) return false;
    if (action.type === 'costUpNamed' && !action.targeted) return false;
    if (action.side === 'self' || action.all) return false;
    const candidates = this._choiceCandidates(playerIdx, sourceInst, action);
    if (!candidates.length) return false;
    const count = action.targets || action.count || 1;
    const optional = clause.optional || /まで/.test(clause.body);
    if (!optional && candidates.length <= count) return false; // 沒得選，自動全套用
    this.pendingEffectChoice = {
      playerIdx,
      sourceCardId: sourceInst?.cardId,
      trigger: clause.trigger,
      actionType: action.type,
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

  chooseEffectTarget(playerIdx, targetKey) {
    const pending = this.pendingEffectChoice;
    if (!pending) throw new Error('目前沒有等待選擇的效果');
    if (pending.playerIdx !== playerIdx) throw new Error('不是你選擇效果目標的時機');
    const candidate = pending.candidates.find((c) => c.key === targetKey);
    if (!candidate) throw new Error('不合法的效果目標');
    this._applyOneTarget(playerIdx, pending.sourceInst, pending.clause, pending.action, candidate);
    pending.chosenKeys.push(targetKey);
    pending.remaining--;
    pending.candidates = this._choiceCandidates(playerIdx, pending.sourceInst, pending.action)
      .filter((c) => !pending.chosenKeys.includes(c.key));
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
    if (!pending.optional && pending.chosenKeys.length === 0) throw new Error('這個效果必須選擇目標');
    this.pendingEffectChoice = null;
    const job = this.effectQueue[0];
    if (job) job.actionIndex++;
    this.log.push({ type: 'effect-skipped', player: playerIdx, cardId: pending.sourceCardId, action: pending.actionType });
    this._processEffects();
    return null;
  }

  _applyOneTarget(playerIdx, sourceInst, clause, action, candidate) {
    const p = this._p(playerIdx);
    const oppIdx = this.opponentIndex(playerIdx);
    const opp = this._p(oppIdx);
    const logEffect = (extra = {}) => this.log.push({
      type: 'effect', player: playerIdx, cardId: sourceInst?.cardId,
      trigger: clause.trigger, action: action.type, ...extra,
    });
    if (candidate.zone) {
      if (candidate.zone === 'soul') {
        const idx = p.soulStateZone.findIndex((c) => c.cardId === candidate.cardId);
        if (idx === -1) return;
        const [soul] = p.soulStateZone.splice(idx, 1);
        const card = this.db.getCard(soul.cardId);
        const instance = { uid: soul.uid, cardId: soul.cardId, cores: [], summonedTurn: this.turnNumber, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, summonedByEffect: true, summonedFrom: 'soul', summonedStep: this.currentStep, kourinStack: [soul.cardId] };
        const placed = Math.min(this._minCoresRequired(card), p.reserve);
        p.reserve -= placed;
        for (let i = 0; i < placed; i++) instance.cores.push(1);
        this._placeSoulCore(p, instance);
        p.field.push(instance);
        logEffect({ target: soul.cardId });
        this._bumpEvent('summoned', playerIdx, 1, soul.cardId);
        this._fireEffects(playerIdx, instance, ['summon', 'summonOrKourin']);
        this._afterSummon(playerIdx, instance);
        return;
      }
      const zone = candidate.zone === 'trash' ? p.cardTrash : p.hand;
      let idx = candidate.index;
      if (zone[idx] !== candidate.cardId) idx = zone.indexOf(candidate.cardId);
      if (idx === -1) return;
      zone.splice(idx, 1);
      if (action.type === 'trashToHand') {
        p.hand.push(candidate.cardId);
        this._bumpEvent('handAdded', playerIdx, 1, candidate.cardId);
        logEffect({ target: candidate.cardId });
      } else if (action.type === 'discardOwnHand') {
        p.cardTrash.push(candidate.cardId);
        this._bumpEvent('milled', playerIdx, 1, candidate.cardId);
        logEffect({ target: candidate.cardId });
      } else if (action.type === 'summonFree' || action.type === 'summonPaid' || action.type === 'deployFree') {
        if (action.type !== 'summonPaid' && this._freeSummonBlocked(playerIdx)) {
          zone.splice(idx, 0, candidate.cardId);
          logEffect({ target: candidate.cardId, blockedByRestriction: true });
          return;
        }
        if (action.type === 'summonPaid') {
          const pay = action.payCost ?? this.db.getCard(candidate.cardId).cost;
          if (p.reserve < pay) { zone.splice(idx, 0, candidate.cardId); return; }
          p.reserve -= pay;
          p.coreTrash += pay;
        }
        const card = this.db.getCard(candidate.cardId);
        const instance = { uid: nextUid(), cardId: candidate.cardId, cores: [], summonedTurn: this.turnNumber, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, summonedByEffect: true, summonedFrom: candidate.zone, summonedStep: this.currentStep, paidFullCost: action.type === 'summonPaid' && (action.payCost ?? this.db.getCard(candidate.cardId).cost) >= this.db.getCard(candidate.cardId).cost, kourinStack: [candidate.cardId] };
        const placed = Math.min(this._minCoresRequired(card), p.reserve);
        p.reserve -= placed;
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
      if (!this._targetedThisTurn) this._targetedThisTurn = [[], []];
      this._targetedThisTurn[ownerIdx].push({
        uid: target.uid, cardId: target.cardId, byIdx: playerIdx,
        keywords, turn: this.turnCounter,
      });
    }
    switch (action.type) {
      case 'destroy':
        if (action.side === 'opponent' && this._hasProtection(target, sourceInst, playerIdx)) {
          logEffect({ target: target.cardId, blockedByProtection: true });
          return;
        }
        logEffect({ target: target.cardId });
        this._destroy(ownerIdx, target.uid, 'effect');
        break;
      case 'exhaust':
        if (action.side === 'opponent' && this._allClauses(target).some(({ clause: tc }) =>
          this._clauseLvActive(tc, target)
          && tc.actions.some((a) => a.type === 'protection' && a.noExhaust))) {
          logEffect({ target: target.cardId, blockedByProtection: true });
          return;
        }
        if (!target.exhausted) this._bumpEvent('exhausted', ownerIdx, 1, target.cardId);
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
        owner.field.splice(idx, 1);
        this._placeReturnedCores(ownerIdx, target.cores.length, 'reserve');
        this._returnSoulCore(owner, target);
        this._releaseBraves(ownerIdx, target);
        if (action.type === 'bounce') owner.hand.push(target.cardId);
        else if (action.type === 'topDeck') owner.deck.unshift(target.cardId);
        else owner.deck.push(target.cardId);
        this._bumpEvent('bounced', ownerIdx, 1, target.cardId);
        logEffect({ target: target.cardId });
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
        // 批次15：核心上限/自身放置封鎖
        gainN = Math.min(gainN, Math.max(0, this._coreCapFor(target) - target.cores.length));
        if (sourceInst !== target && this._allClauses(target).some(({ clause: tc }) =>
          tc.actions.some((a) => a.type === 'corePlaceLock'))) gainN = 0;
        for (let i = 0; i < gainN; i++) target.cores.push(1);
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
        if (removed > 0) this._bumpEvent('coreRemoved', ownerIdx, removed, target.cardId);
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
        target.bpModifiers = target.bpModifiers || [];
        target.bpModifiers.push({ amount: action.amount, expiresTurn: this.turnCounter });
        logEffect({ target: target.cardId, amount: action.amount });
        if (action.amount < 0 && this.effectiveBp(target) <= 0) this._destroy(ownerIdx, target.uid, 'effect');
        break;
      }
      case 'bpSet': {
        const delta = action.bp - this.effectiveBp(target);
        target.bpModifiers = target.bpModifiers || [];
        target.bpModifiers.push({ amount: delta, expiresTurn: this.turnCounter });
        logEffect({ target: target.cardId, amount: delta });
        if (this.effectiveBp(target) <= 0) this._destroy(ownerIdx, target.uid, 'effect');
        break;
      }
      case 'coreFromTrash':
      case 'coreFromReserve': {
        const pool = action.type === 'coreFromTrash' ? 'coreTrash' : 'reserve';
        let moved = Math.min(action.count, p[pool]);
        // 批次15：核心上限/自身放置封鎖
        moved = Math.min(moved, Math.max(0, this._coreCapFor(target) - target.cores.length));
        if (sourceInst !== target && this._allClauses(target).some(({ clause: tc }) =>
          tc.actions.some((a) => a.type === 'corePlaceLock'))) moved = 0;
        p[pool] -= moved;
        for (let i = 0; i < moved; i++) target.cores.push(1);
        // 批次11：魂核心移動（トラッシュ/リザーブのソウルコアを置く）
        if (action.soulCore && moved > 0 && !target.soulCore) {
          target.soulCore = true;
          p.soulCoreInReserve = false;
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
    const logEffect = (extra = {}) => this.log.push({
      type: 'effect', player: playerIdx, cardId: sourceInst?.cardId,
      trigger: clause.trigger, action: action.type, ...extra,
    });

    // 自身免費召喚（爆發條款已在 activateBurst 過濾，這裡處理其他來源）
    if (action.type === 'summonFree' && action.from === 'self') {
      if (sourceInst && !p.field.includes(sourceInst)) {
        const card = this.db.getCard(sourceInst.cardId);
        if (['spirit', 'ultimate', 'brave', 'nexus'].includes(card.type)) {
          const ti = p.cardTrash.indexOf(sourceInst.cardId);
          if (ti !== -1) p.cardTrash.splice(ti, 1);
          const instance = { uid: nextUid(), cardId: sourceInst.cardId, cores: [], summonedTurn: this.turnNumber, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, summonedByEffect: true, summonedFrom: 'trash', summonedStep: this.currentStep, kourinStack: [sourceInst.cardId] };
          const placed = Math.min(this._minCoresRequired(card), p.reserve);
          p.reserve -= placed;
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

    // 核心搬移到儲備/生命/棄核不需選目標，直接結算
    if ((action.type === 'coreFromTrash' || action.type === 'coreFromReserve') && action.dest !== 'field') {
      const pool = action.type === 'coreFromTrash' ? 'coreTrash' : 'reserve';
      const moved = Math.min(action.count, p[pool]);
      p[pool] -= moved;
      if (action.dest === 'reserve') {
        p.reserve += moved;
        if (action.soulCore && moved > 0) p.soulCoreInReserve = true;
      }
      else if (action.dest === 'life') { p.life += moved; if (moved) this._bumpEvent('lifeGained', playerIdx, moved); }
      else if (action.dest === 'trash') p.coreTrash += moved;
      logEffect({ count: moved });
      return undefined;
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
      }
      const picks = sorted.slice(0, action.all ? sorted.length : (action.targets || action.count || 1));
      for (const pick of picks) this._applyOneTarget(playerIdx, sourceInst, clause, action, pick);
      return undefined;
    }

    switch (action.type) {
      case 'destroy':
        if (action.side === 'self' && sourceInst && p.field.includes(sourceInst)) {
          logEffect({ target: sourceInst.cardId });
          this._destroy(playerIdx, sourceInst.uid, 'effect');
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
        if (sourceInst && p.field.includes(sourceInst)) {
          const findIn = (zone) => zone.findIndex((id) => {
            const c = this.db.getCard(id);
            return ['spirit', 'ultimate', 'brave'].includes(c.type)
              && (!action.nameContains || c.name.includes(action.nameContains))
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
        const redirect = opp.field.find((inst) =>
          this._allClauses(inst).some(({ clause: c }) =>
            this._clauseLvActive(c, inst)
            && c.actions.some((a) => a.type === 'coreGainRedirect')
            && this._conditionMet(c, oppIdx, inst)));
        let gainN = this._coreGainLocked(playerIdx)
          ? 0 : this._coreGainCount(playerIdx, sourceInst, action);
        // 批次15：自身核心每1個增益1個
        if (action.perSourceCore && sourceInst) {
          gainN = this._coreGainLocked(playerIdx) ? 0 : sourceInst.cores.length;
        }
        if (redirect) {
          for (let i = 0; i < gainN; i++) redirect.cores.push(1);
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
        const removed = Math.min(action.count, opp.reserve);
        opp.reserve -= removed;
        opp.coreTrash += removed;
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
              else protectedDeck = true;
            }
          }
        }));
        if (protectedDeck) { logEffect({ count: 0, blockedByProtection: true }); break; }
        let millN = action.count;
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
      case 'search': {
        const candidates = p.deck
          .map((id, i) => ({ id, i, card: this.db.getCard(id) }))
          .filter(({ card }) => this._matchesSpec({ cardId: card.id, cores: [] }, action))
          .sort((a, b) => b.card.cost - a.card.cost);
        // 簡單 AI 搜尋時有時隨機拿一張（次優）；普通/困難拿費用最高的
        const pick = this.aiDifficulties?.[playerIdx] === 'easy' && candidates.length > 1 && this.rng() < 0.6
          ? candidates[Math.floor(this.rng() * candidates.length)]
          : candidates[0];
        if (pick) {
          p.deck.splice(pick.i, 1);
          p.hand.push(pick.id);
          this._bumpEvent('handAdded', playerIdx, 1, pick.id);
          this._bumpEvent('placed', playerIdx, 1, pick.id);
          this._lastOpenedCard = this._lastOpenedCard || {};
          this._lastOpenedCard[playerIdx] = { cardId: pick.id, turn: this.turnCounter };
          logEffect({ target: pick.id });
        } else {
          this._drawCard(playerIdx, 1);
          logEffect({ count: 1 });
        }
        break;
      }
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
        if (action.scope === 'ownAll') {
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
          if (uids.length) this.pendingBurstHint = { ownerIdx: playerIdx, uids };
        }
        break;
      }
      case 'lifeDamage': {
        const lost = this._lifeDamageAllowed(oppIdx, Math.min(action.count, opp.life), sourceInst, false);
        opp.life -= lost;
        if (action.to === 'trash') opp.coreTrash += lost;
        else if (action.to === 'void') { /* 生命核心回虛空 */ }
        else this._placeReturnedCores(oppIdx, lost, 'life');
        this._recordLifeLost(oppIdx, lost);
        logEffect({ count: lost });
        if (opp.life <= 0) this._endGame(playerIdx, '效果使對手生命核心歸零');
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
            const bc = this.db.getCard(opp.burstZone[i].cardId);
            if (action.costs && !action.costs.includes(bc.cost)) continue;
            if (action.types && !action.types.includes(bc.type)) continue;
            removed.push(opp.burstZone.splice(i, 1)[0]);
          }
        } else {
          removed = opp.burstZone.splice(0, action.count || 1);
        }
        for (const b of removed) {
          // 批次5：被破棄時可即時發動的爆發改為發動而非進棄卻
          const canActivate = parseCardEffects(this.db.getCard(b.cardId)).some((c) =>
            c.actions.some((a) => a.type === 'burstActivateSelf') && /破棄されたとき/.test(c.body));
          if (canActivate) {
            opp.burstZone.push(b);
            try { this.activateBurst(oppIdx, b.uid); } catch { opp.cardTrash.push(b.cardId); }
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
        // 批次9：顏色限定/棄卻區魔法如手牌使用
        const zone = action.fromTrash ? p.cardTrash : p.hand;
        const idx = zone.findIndex((id) => {
          const c = this.db.getCard(id);
          if (action.color && !(c.colors || []).includes(action.color)) return false;
          return c.type === 'magic'
            || parseCardEffects(c).some((cl) =>
              cl.actions.some((a) => a.type === 'magicTreat'));
        });
        if (idx !== -1) {
          const [cardId] = zone.splice(idx, 1);
          p.cardTrash.push(cardId);
          const pseudo = { uid: nextUid(), cardId, cores: [], exhausted: false, kourinStack: [cardId] };
          for (const clause of parseCardEffects(this.db.getCard(cardId))
              .filter((c) => c.kind === 'magicFlash')) {
            this._enqueueClause(playerIdx, pseudo, clause);
          }
          logEffect({ target: cardId });
        }
        break;
      }
      case 'activateOwnBurst': {
        if (p.burstZone.length) {
          try { this.activateBurst(playerIdx, p.burstZone[0].uid); } catch { /* 已在結算中則略過 */ }
          logEffect({});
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
        if (kept.length) this._bumpEvent('exiled', playerIdx, kept.length);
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
          p.field.splice(idx, 1);
          p.reserve += t.cores.length;
          this._returnSoulCore(p, t);
          this._releaseBraves(playerIdx, t);
          p.hand.push(t.cardId);
          this._bumpEvent('bounced', playerIdx, 1, t.cardId);
          logEffect({ target: t.cardId });
        }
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
      case 'separateBraveEffect': {
        const ownerIdx = action.side === 'opponent' ? oppIdx : playerIdx;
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
      case 'negateEffect':
        this._effectsNegatedTurn = this._effectsNegatedTurn || {};
        this._effectsNegatedTurn[action.side === 'own' ? playerIdx : oppIdx] = this.turnCounter;
        logEffect({});
        break;
      case 'coreMoveOpponent': {
        // 批次15：對手精靈核心移到其他對手精靈（自動挑核心最多→最少）
        const pool = opp.field.filter((c) =>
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
          if (moved) this._bumpEvent('coreRemoved', oppIdx, moved, from.cardId);
          logEffect({ target: from.cardId, count: moved });
          this._vanishIfBelowMinLevel(oppIdx, from.uid);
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
        const peeked = opp.burstZone.slice(0, action.count || 1);
        for (const b of peeked) b.revealed = true;
        logEffect({ count: peeked.length, target: peeked[0]?.cardId });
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
        let placed = 0;
        for (let i = p.cardTrash.length - 1; i >= 0 && placed < (action.count || 1); i--) {
          const c = this.db.getCard(p.cardTrash[i]);
          if (action.family && !(c.family || []).includes(action.family)) continue;
          const [cardId] = p.cardTrash.splice(i, 1);
          p.soulStateZone.push({ uid: nextUid(), cardId, cores: [], kourinStack: [cardId] });
          placed++;
        }
        for (let i = p.hand.length - 1; i >= 0 && placed < (action.count || 1); i--) {
          const c = this.db.getCard(p.hand[i]);
          if (action.family && !(c.family || []).includes(action.family)) continue;
          const [cardId] = p.hand.splice(i, 1);
          p.soulStateZone.push({ uid: nextUid(), cardId, cores: [], kourinStack: [cardId] });
          placed++;
        }
        if (placed) this._bumpEvent('soulState', playerIdx, placed);
        logEffect({ count: placed });
        break;
      }
      case 'winGame': {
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
        if (action.draw) this._drawCard(playerIdx, 1);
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
        const target = (action.self && sourceInst && p.field.includes(sourceInst))
          ? sourceInst
          : [...p.field]
            .filter((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type))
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
            } else {
              this._fireEffects(playerIdx, target,
                action.trigger ? [action.trigger] : ['summon', 'summonOrKourin']);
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
                const shingiM = clause.raw.match(/【神技[:：](\d+)】/);
                if (shingiM) {
                  let pay = Number(shingiM[1]);
                  for (const { clause: sc } of this._allClauses(nexus)) {
                    for (const a of sc.actions) {
                      if (a.type === 'shingiCostSet' && a.from === pay) pay = a.to;
                    }
                  }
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
              if (kc.raw.includes(`【${action.keyword}`) && kc.actions.length
                  && !kc.actions.some((a) => a.type === 'retriggerKeyword')) {
                this._enqueueClause(playerIdx, kwTarget, kc);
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
        if (kept.length) this._bumpEvent('exiled', playerIdx, kept.length);
        logEffect({ count: kept.length });
        break;
      }
      case 'setFromZone': {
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
          if (p.reserve >= 1) { p.reserve -= 1; host.cores.push(1); }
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
        if (sourceInst && p.field.includes(sourceInst)) {
          const idx = p.hand.findIndex((id) => {
            const c = this.db.getCard(id);
            return ['spirit', 'ultimate', 'brave'].includes(c.type)
              && this._matchesSpec({ cardId: id, cores: [] }, action);
          });
          if (idx !== -1) {
            const [cardId] = p.hand.splice(idx, 1);
            sourceInst.kourinStack = [...(sourceInst.kourinStack || [sourceInst.cardId]), cardId];
            sourceInst.cardId = cardId;
            sourceInst.awakened = false;
            if (p.reserve >= 1) { p.reserve -= 1; sourceInst.cores.push(1); }
            this._bumpEvent('kourin', playerIdx, 1, cardId);
            logEffect({ target: cardId });
            this._fireEffects(playerIdx, sourceInst, ['kourin', 'summonOrKourin', 'kourinOrAttack']);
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
      default:
        break; // 連續型/靜態標記，即時檢查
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
    p.reserve -= placed;
    for (let i = 0; i < placed; i++) instance.cores.push(1);
    this._placeSoulCore(p, instance);
    p.field.push(instance);
    this.log.push({ type: 'exile-replacement-summon', player: playerIdx, cardId });
    this._bumpEvent('summoned', playerIdx, 1, cardId);
    this._fireEffects(playerIdx, instance, ['summon', 'summonOrKourin']);
    this._afterSummon(playerIdx, instance);
    return true;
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

  // Brave 直接分離（效果用，不受主要步驟限制）；toHand 時回手牌
  _separateBraveDirect(ownerIdx, host, toHand) {
    const p = this._p(ownerIdx);
    const brave = host.bravedWith.shift();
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
    p.reserve -= fromReserve;
    if (fromHost + fromReserve < minCores) {
      p.cardTrash.push(brave.cardId);
      return;
    }
    p.field.push({ uid: brave.uid, cardId: brave.cardId, cores: Array(fromHost + fromReserve).fill(1), summonedTurn: this.turnNumber, exhausted: host.exhausted, blockedThisTurn: false, attackedThisTurn: false, awakened: false, kourinStack: [brave.cardId] });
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
    const braveInst = p.field[braveIdx];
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
    const idx = braveCardId ? host.bravedWith.findIndex((b) => b.cardId === braveCardId) : 0;
    if (idx === -1) throw new Error('找不到該 Brave');
    const [brave] = host.bravedWith.splice(idx, 1);
    const braveCard = this.db.getCard(brave.cardId);
    const minCores = this._minCoresRequired(braveCard);
    const fromHost = Math.min(minCores, host.cores.length);
    host.cores.splice(0, fromHost);
    const fromReserve = Math.min(minCores - fromHost, p.reserve);
    p.reserve -= fromReserve;
    const placed = fromHost + fromReserve;
    if (placed < minCores) {
      p.cardTrash.push(brave.cardId);
      this.log.push({ type: 'brave-separate-trash', player: playerIdx, cardId: brave.cardId, hostUid });
      return null;
    }
    const instance = { uid: brave.uid, cardId: brave.cardId, cores: Array(placed).fill(1), summonedTurn: this.turnNumber, exhausted: host.exhausted, blockedThisTurn: false, attackedThisTurn: false, awakened: false, kourinStack: [brave.cardId] };
    p.field.push(instance);
    this.log.push({ type: 'brave-separate', player: playerIdx, cardId: brave.cardId, hostUid });
    this._vanishIfBelowMinLevel(playerIdx, hostUid);
    return instance;
  }

  // 合體精靈離場時 Brave 留場（自動：付 Lv1 核心就保留，否則進棄卻）
  _releaseBraves(playerIdx, hostInst) {
    if (!hostInst.bravedWith?.length) return;
    const p = this._p(playerIdx);
    for (const brave of hostInst.bravedWith) {
      const braveCard = this.db.getCard(brave.cardId);
      const minCores = this._minCoresRequired(braveCard);
      if (p.reserve >= minCores) {
        p.reserve -= minCores;
        p.field.push({ uid: brave.uid, cardId: brave.cardId, cores: Array(minCores).fill(1), summonedTurn: this.turnNumber, exhausted: hostInst.exhausted, blockedThisTurn: false, attackedThisTurn: false, awakened: false, kourinStack: [brave.cardId] });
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
    for (const b of instance.bravedWith || []) {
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
    if (braveSymbolFix != null && (instance.bravedWith || []).length) {
      total += braveSymbolFix;
    } else {
      for (const b of instance.bravedWith || []) total += this.symbolCount(this.db.getCard(b.cardId));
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
    }
    return Math.max(0, total);
  }

  // 場上實例的全部效果條款：本體 + 合體 Brave【合体中】+ 煌臨元【煌臨中】
  _allClauses(instance) {
    // 批次5：效果喪失（このターン中、効果すべてを失う）
    if (instance.effectsLostTurn != null && instance.effectsLostTurn === this.turnCounter) return [];
    const result = parseCardEffects(this.db.getCard(instance.cardId))
      .map((clause) => ({ clause, inherited: false }));
    for (const b of instance.bravedWith || []) {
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
  // 附註：「6色任一色」／「究極」專用／「神」專用這幾種特殊減輕標誌還沒有
  // 對應資料可以分辨，暫不支援，之後補到資料再擴充。
  _costAlleviationAmount(playerIdx, card) {
    const p = this._p(playerIdx);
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
    if (!card.costAlleviationColor && !give) return 0;
    const alleviationColor = card.costAlleviationColor || giveColor;
    let matchingFieldCount = p.field.filter((inst) =>
      this.instanceColors(inst).includes(alleviationColor)).length;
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
    const baseLimit = card.costAlleviationColor
      ? (card.costAlleviationCount || 1) : 0;
    return Math.min(matchingFieldCount, baseLimit + give);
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

  playCard(playerIdx, handIndex, extra = {}) {
    this._assertGameRunning();
    this._assertNoPendingChoice();
    this.pendingBurstHint = null;
    const p = this._p(playerIdx);
    // 批次10：トラッシュ/デッキ表向きのこのカードは使用できる
    const fromZone = extra.fromZone || null;
    const zoneCards = fromZone === 'trash' ? p.cardTrash
      : fromZone === 'deckTop' ? p.deck : p.hand;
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
    if (this._playRestrictionBlocks(playerIdx, card)) {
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

    if (this._reservePayLocked(playerIdx)) {
      if (this._fieldPayableCores(playerIdx) < finalCost || p.reserve < minCores) {
        throw new Error('效果限制：不能從儲備支付費用，場上可支付核心不足');
      }
    } else if (p.reserve < finalCost + minCores) {
      throw new Error(
        `儲備核心不足：需要 ${finalCost} 點費用${minCores > 0 ? `，加上召喚時要放置的最低 ${minCores} 個能量` : ''}`
      );
    }

    this._payCost(playerIdx, finalCost);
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
        p.reserve -= minCores;
        for (let i = 0; i < minCores; i++) instance.cores.push(1);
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
          this.log.push({ type: 'tensho', player: playerIdx, cardId, target: victim.cardId, count: moved });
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
        if (uids.length) this.pendingBurstHint = { ownerIdx: oppIdx, uids };
        this._checkAwakenings('opponent-spirit-summoned');
      }
      return instance;
    }
    // magic：依時機結算解析到的條款後進棄卻區。
    // 主要步驟可用 [メイン] 與 [フラッシュ]；攻擊步驟只能用 [フラッシュ]。
    const magicClauses = parseCardEffects(card).filter((c) => c.kind === 'magicMain' || c.kind === 'magicFlash');
    p.cardTrash.push(cardId);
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
    if (this._allClauses(targetInstance).some(({ clause }) =>
      clause.actions.some((a) => a.type === 'kourinIgnoreCondition'))) return;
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
    const target = p.field.find((c) => c.uid === targetUid);
    if (!target) throw new Error('找不到場上目標卡片');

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

    this._checkKourinCondition(card, target);

    if (p.reserve < 1) throw new Error('預備區沒有能量可以移動，無法煌臨');

    // 批次5：靈魂核心改放生命（トラッシュに置くかわりにライフに置ける）
    const lifeInstead = this._allClauses(target).some(({ clause }) =>
      clause.actions.some((a) => a.type === 'kourinLifeInstead'));
    const newCores = lifeInstead ? [...target.cores] : [...target.cores, 1]; // 繼承原本的能量，加上移動過來的1點靈魂能量
    const minCores = this._minCoresRequired(card);
    if (newCores.length < minCores) {
      throw new Error(`煌臨條件不符：疊放後的能量數量（${newCores.length}）不足以維持最低等級（需要 ${minCores}）`);
    }

    p.reserve -= 1;
    if (lifeInstead) p.life += 1;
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
      p.reserve -= burstSetPay;
      p.coreTrash += burstSetPay;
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

  activateBurst(playerIdx, uid) {
    this._assertGameRunning();
    this._assertNoPendingChoice();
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
          if (a.type === 'burstActivateCost') burstCost += a.amount;
        }
      }
    }
    if (burstCost > 0) this._payCost(playerIdx, burstCost);
    const [b] = p.burstZone.splice(idx, 1);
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
    const finishBurst = () => {
    if (summonSelf && ['spirit', 'ultimate', 'brave', 'nexus'].includes(card.type)) {
      const instance = { uid: nextUid(), cardId: b.cardId, cores: [], summonedTurn: this.turnNumber, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, summonedByEffect: true, summonedFrom: 'burst', summonedStep: this.currentStep, kourinStack: [b.cardId] };
      const placed = Math.min(this._minCoresRequired(card), p.reserve);
      p.reserve -= placed;
      for (let i = 0; i < placed; i++) instance.cores.push(1);
      p.field.push(instance);
      this._bumpEvent('summoned', playerIdx, 1, b.cardId);
      this.log.push({ type: 'burst-summon', player: playerIdx, cardId: b.cardId, uid: instance.uid });
      this._fireEffects(playerIdx, instance, ['summon', 'summonOrKourin']);
    } else {
      p.cardTrash.push(b.cardId);
    }
    };
    this.afterEffectQueue.push(finishBurst);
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
    let hit = milledCard.cost < attackerCard.cost; // 同費用不算命中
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
    p.reserve -= 1;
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
      p.reserve -= minCores;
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
      p.reserve -= minCores;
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
    this.pendingBurstHint = null;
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
      && !c.exhausted && this.canCombat(c));
    const forcedAll = this._p(this.opponentIndex(playerIdx)).field.some((inst) =>
      this._allClauses(inst).some(({ clause }) =>
        clause.actions.some((a) => a.type === 'forcedAttack' && a.all)));
    if (forced.length && !forced.some((c) => c.uid === attackerUid)) {
      throw new Error('效果限制：被指定的精靈必須先攻擊');
    }
    // 批次9：必ずアタックする（自身條款，該精靈必須先攻擊）
    const mustAttackers = p.field.filter((c) => !c.exhausted
      && !c.attackedThisTurn && this.canCombat(c)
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
      this.pendingBurstHint = { ownerIdx: oppIdx, uids: burstUids };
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
    const pa = this.pendingAttack;
    if (this.currentStep === 'attack' && pa && ['preBlock', 'postBlock'].includes(pa.flashPhase)) {
      if (pa.flashPriority !== playerIdx) throw new Error('現在不是你的 Flash 優先權');
    }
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
      // 官方規則：任何復甦狀態（直立）的精靈都能攔截，攔截時疲勞（橫置）。
      // 示範卡的 doubleBlocker 關鍵字保留為「疲勞時仍可再攔截一次」的例外。
      const keywords = card.keywords || [];
      const canBlockExhausted = keywords.includes('doubleBlocker') && !blocker.blockedThisTurn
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
      this.pendingAttack.blockerUid = blockerUid;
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
          // 費用支付（核心送棄核/煌臨元破棄/手牌破棄），付不出就不留場
          const body = clause.body;
          let cm;
          if ((cm = body.match(/コア(\d+)個を(?:自分の)?トラッシュに置くことで/))) {
            const n = Number(cm[1]);
            if (p.reserve < n) continue;
            p.reserve -= n; p.coreTrash += n;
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
          return true;
        }
      }
    }
    return false;
  }

  _destroy(playerIdx, uid, reason = 'battle') {
    const p = this._p(playerIdx);
    const idx = p.field.findIndex((c) => c.uid === uid);
    if (idx === -1) return;
    const inst0 = p.field[idx];
    // 批次5：留場/破壞時回手優先於破壞結算
    if (this._trySurvive(playerIdx, inst0, reason)) return;
    const returnClause = this._allClauses(inst0).some(({ clause }) =>
      this._clauseLvActive(clause, inst0)
      && clause.actions.some((a) => a.type === 'returnToHand' && a.onDestroy
        && (!a.battleOnly || reason === 'battle'))); // 批次11
    if (returnClause) {
      p.field.splice(idx, 1);
      p.reserve += inst0.cores.length;
      this._returnSoulCore(p, inst0);
      this._releaseBraves(playerIdx, inst0);
      p.hand.push(inst0.cardId);
      this.log.push({ type: 'return-to-hand-instead', player: playerIdx, cardId: inst0.cardId, uid });
      return;
    }
    this._destroyedThisTurn = this._destroyedThisTurn || {};
    this._destroyedThisTurn[playerIdx] = (this._destroyedThisTurn[playerIdx] || 0) + 1;
    this._bumpEvent('destroyed', playerIdx, 1, inst0.cardId);
    const [inst] = p.field.splice(idx, 1);
    this._returnSoulCore(p, inst);
    const card = this.db.getCard(inst.cardId);
    const bravesToRelease = inst.bravedWith?.length ? [...inst.bravedWith] : null;
    if (bravesToRelease) inst.bravedWith = [];

    // 契約卡：因對手效果離場時，可以不進棄卻區，改為在場地上變成「魂狀態」
    // 保留下來（官方規則其實是「可以選擇」，但目前沒有UI介面讓玩家選擇要不要
    // 保留，這裡簡化成自動保留；身上的能量歸還預備區）。目前沒有任何效果腳本
    // 可以把魂狀態的卡復活，所以會一直留在 soulStateZone 裡，之後有效果腳本
    // 系統再補上復活機制。
    if (card.contractCard) {
      p.reserve += inst.cores.length;
      if (bravesToRelease) { inst.bravedWith = bravesToRelease; this._releaseBraves(playerIdx, inst); }
      p.soulStateZone.push({ uid: inst.uid, cardId: inst.cardId });
      this._bumpEvent('soulState', playerIdx, 1, inst.cardId);
      this.log.push({ type: 'contract-soul-state', player: playerIdx, cardId: inst.cardId, uid });
      return;
    }

    // Encore：可支付1核心讓卡片回手牌而非棄卻區（自動嘗試，核心不足則進棄卻區）
    if ((card.keywords || []).includes('encore') && p.reserve >= 1) {
      p.reserve -= 1;
      p.coreTrash += 1;
      p.reserve += inst.cores.length;
      if (bravesToRelease) { inst.bravedWith = bravesToRelease; this._releaseBraves(playerIdx, inst); }
      p.hand.push(inst.cardId);
      this.log.push({ type: 'encore-return', player: playerIdx, cardId: inst.cardId });
      return;
    }
    this._placeReturnedCores(playerIdx, inst.cores.length, 'destroyed'); // 被破壞卡片身上的核心回儲備區（批次11：可被轉向）
    if (bravesToRelease) { inst.bravedWith = bravesToRelease; this._releaseBraves(playerIdx, inst); }
    p.cardTrash.push(inst.cardId);
    this.log.push({ type: 'destroy', player: playerIdx, cardId: inst.cardId, uid });
    const wasBlocked = !!this.pendingAttack && (
      this.pendingAttack.blockerUid === uid ||
      (this.pendingAttack.attackerUid === uid && !!this.pendingAttack.blockerUid));
    this._fireEffects(playerIdx, inst, ['destroyed'], { wasBlocked, destroyReason: reason });
    // 批次5：自己其他卡的「〜が破壊されたとき」事件條款
    this._fireEventClauses(playerIdx, /破壊されたとき/, { destroyedInst: inst, destroyedCard: card, destroyReason: reason });
    this._fireEventClauses(this.opponentIndex(playerIdx), /相手のスピリットを破壊したとき|スピリットを破壊したとき/, { destroyedInst: inst, destroyedCard: card });
    if (!this.pendingBurstHint) {
      const uids = this._fireBurstEvent(playerIdx, 'own-spirit-destroyed').map((b) => b.uid);
      if (uids.length) this.pendingBurstHint = { ownerIdx: playerIdx, uids };
    }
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
      const atkBp = this.effectiveBp(attacker);
      const defBp = this.effectiveBp(blocker);
      result.blocked = true;
      if (atkBp > defBp) {
        this._destroy(defenderIdx, blockerUid);
        result.destroyed.push(blockerUid);
      } else if (defBp > atkBp) {
        this._destroy(attackerIdx, attackerUid);
        result.destroyed.push(attackerUid);
      } else {
        this._destroy(defenderIdx, blockerUid);
        this._destroy(attackerIdx, attackerUid);
        result.destroyed.push(blockerUid, attackerUid);
      }
    } else if (this.pendingAttack.designatedUid) {
      const designated = defP.field.find((c) => c.uid === this.pendingAttack.designatedUid);
      if (designated) {
        result.blocked = true;
        const atkBp = this.effectiveBp(attacker);
        const defBp = this.effectiveBp(designated);
        if (atkBp > defBp) { this._destroy(defenderIdx, designated.uid); result.destroyed.push(designated.uid); }
        else if (defBp > atkBp) { this._destroy(attackerIdx, attackerUid); result.destroyed.push(attackerUid); }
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
        this.pendingBurstHint = { ownerIdx: defenderIdx, uids: [...new Set(result.availableBursts)] };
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
        this._fireEffects(attackerIdx, survivor, ['attack', 'attackStepOwn', 'attackStepBoth'], { battleDestroyed: true, wasBlocked: true, eventPattern: 'BPを比べ相手のスピリットだけを破壊したとき' });
      }
    }

    this._fireBattleEndEvents(attackerIdx, defenderIdx, attacker);
    if (defP.life <= 0) {
      this._endGame(attackerIdx, '對手生命核心歸零');
    }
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

  _endGame(winnerIdx, reason) {
    if (this.winner !== null) return; // 已結束就不再重複判定／記錄
    this.winner = winnerIdx;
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
      hand: hideHand ? p.hand.map(() => null) : p.hand,
      handCount: p.hand.length,
      field: p.field.map((c) => ({ ...c, bp: this.effectiveBp(c) })),
      burstZoneCount: p.burstZone.length,
      soulStateZone: p.soulStateZone,
      mirageZone: p.mirageZone,
      counter: p.counter || 0,
      cardTrash: p.cardTrash,
      life: p.life,
      reserve: p.reserve,
      coreTrash: p.coreTrash,
      soulCoreInReserve: p.soulCoreInReserve !== false,
    });
    return {
      format: this.format,
      turnNumber: this.turnNumber,
      step: this.currentStep,
      activePlayerIndex: this.activePlayerIndex,
      pendingAttack: this.pendingAttack,
      pendingBurstHint: this.pendingBurstHint,
      pendingUTriggerResult: this.pendingUTriggerResult,
      winner: this.winner,
      recentLog: this.log.slice(-10),
      pendingEffectChoice: this.pendingEffectChoice ? (
        (forPlayerIdx === null || forPlayerIdx === this.pendingEffectChoice.playerIdx)
          ? {
              playerIdx: this.pendingEffectChoice.playerIdx,
              sourceCardId: this.pendingEffectChoice.sourceCardId,
              trigger: this.pendingEffectChoice.trigger,
              actionType: this.pendingEffectChoice.actionType,
              remaining: this.pendingEffectChoice.remaining,
              optional: this.pendingEffectChoice.optional,
              candidates: this.pendingEffectChoice.candidates.map((c) => ({ key: c.key, cardId: c.cardId, bp: c.bp ?? null, zone: c.zone || 'field' })),
            }
          : {
              playerIdx: this.pendingEffectChoice.playerIdx,
              sourceCardId: this.pendingEffectChoice.sourceCardId,
              actionType: this.pendingEffectChoice.actionType,
              waiting: true,
            }
      ) : null,
      players: this.players.map((p, i) =>
        snapshotPlayer(p, forPlayerIdx !== null && i !== forPlayerIdx)
      ),
    };
  }
}
