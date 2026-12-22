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

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

let uidCounter = 1;
function nextUid() {
  return `u${uidCounter++}`;
}

export class Game {
  constructor(deckDefs, db, { seed, humanPlayers = [] } = {}) {
    this.humanPlayers = humanPlayers; // 效果選目標暫停等輸入的玩家（AI 不在內）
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
      deck: shuffle(deckCardIds),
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
    for (let i = 0; i < n; i++) {
      if (p.deck.length === 0) {
        // 官方規則：牌組歸零是在自己「開始步驟」判定敗北，不是抽不到牌當下。
        return;
      }
      p.hand.push(p.deck.shift());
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
      p.reserve += p.coreTrash;
      p.coreTrash = 0;
      // 復甦步驟只復甦回合玩家自己的卡片；防守時疲勞的卡要等自己回合才復甦。
      for (const c of p.field) {
        c.exhausted = false;
        c.attackedThisTurn = false;
        c.blockedThisTurn = false;
      }
    } else if (step === 'start') {
      this.burstSetThisTurn = 0;
      this._attacksThisTurn = {};
      this._destroyedThisTurn = {};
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

  canCombat(instance) {
    const card = this.db.getCard(instance.cardId);
    if ((!Game.COMBAT_TYPES.includes(card.type) && !instance.animated) || instance.exhausted) return false;
    // 連續限制條款（例：BP3000以下ならアタック/ブロックできない）
    for (const { clause } of this._allClauses(instance)) {
      if (!this._clauseLvActive(clause, instance)) continue;
      for (const action of clause.actions) {
        if (action.type !== 'combatRestriction') continue;
        if (action.bpMax == null || this.effectiveBp(instance) <= action.bpMax) return false;
      }
    }
    return true;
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
    let finalCost = Math.max(0, card.cost + costUp - alleviation);
    // ソウルマジック：自己場上有該色符號時，費用視為 1（近似官方ソウルコア支付）
    if (card.type === 'magic') {
      for (const clause of parseCardEffects(card)) {
        const sm = clause.actions.find((a) => a.type === 'soulMagic');
        if (sm && this._p(playerIdx).field.some((inst) => this.instanceColors(inst).includes(sm.color))) {
          finalCost = Math.min(finalCost, 1);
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

  canAffordPlay(playerIdx, card) {
    if (['spirit', 'nexus', 'ultimate', 'brave'].includes(card.type)
        && !this._textSummonConditionMet(playerIdx, card)) return false;
    const tensho = this._tenshoRequirement(card);
    if (tensho && !this._p(playerIdx).field.some((c) =>
      Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)
      && this.db.getCard(c.cardId).cost >= tensho.costMin)) return false;
    return this._p(playerIdx).reserve >= this.playCost(playerIdx, card).total;
  }

  // ---- 費用支付 ----
  _payCost(playerIdx, amount) {
    const p = this._p(playerIdx);
    if (p.reserve < amount) throw new Error('儲備核心不足，無法支付費用');
    p.reserve -= amount;
    p.coreTrash += amount;
  }

  // ---- 能量（核心）的自由搬動：官方規則已核對確認是「自己的主要階段，
  // 次數不限」，不是限定某個專屬步驟一次性動作。這個引擎的回合流程另外設計了
  // 一個獨立的「core」步驟給這個動作用（示範階段的簡化取捨），所以這裡除了
  // 官方講的 main／main2，也放寬到 core 步驟一併允許，避免跟現有的步驟設計
  // 衝突。 ----
  _assertOwnMainPhase(playerIdx) {
    if (this.activePlayerIndex !== playerIdx) throw new Error('現在不是你的回合，不能搬動能量');
    if (!['main', 'main2'].includes(this.currentStep)) throw new Error('只能在自己的主要步驟搬動能量');
  }

  // 官方規則書校正：卡片要維持在場上，身上的能量數量不能低於「維持最低Lv
  // 所需的能量數量」，否則會直接消滅（跟戰鬥被破壞是不同的離場方式，不會
  // 觸發【Encore】或契約卡的「魂狀態」等「因對手效果離場」限定的能力）。
  _minCoresRequired(card) {
    if (!Array.isArray(card.bpLevels) || card.bpLevels.length === 0) return 0;
    if (card.type === 'ultimate') {
      // 官方規則：終極靈魂卡的最低Lv是3（一般靈魂卡/據點最低Lv是1）。
      const lv3 = card.bpLevels.find((l) => l.lv === 3);
      if (lv3) return lv3.cores;
      return card.bpLevels[card.bpLevels.length - 1].cores;
    }
    return card.bpLevels[0].cores;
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
      this._releaseBraves(playerIdx, inst);
      p.cardTrash.push(inst.cardId);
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
      for (const level of card.bpLevels) {
        if (level.bp !== null && coreCount >= level.cores) bp = level.bp;
      }
    } else {
      bp = (card.bp || 0) + coreCount * 1000;
    }
    for (const b of instance.bravedWith || []) {
      bp += this.db.getCard(b.cardId).bp || 0; // 合體BP（以印刷BP近似）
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
    const card = this.db.getCard(instance.cardId);
    if (!Array.isArray(card.bpLevels) || !card.bpLevels.length) return 1;
    let lv = 1;
    for (const level of card.bpLevels) {
      if (instance.cores.length >= level.cores) lv = Math.max(lv, level.lv);
    }
    return lv;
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
    if ((m = body.match(/ライフが(\d+)以下/))) {
      if (p.life > Number(m[1])) return false;
    }
    if ((m = body.match(/ライフが(\d+)以上/))) {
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
      if (p.field.filter((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type)).length < Number(m[1])) return false;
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
    if ((m = body.match(/トラッシュに[^。]{0,30}?「([^」]+)」[^。]{0,20}があるとき/))) {
      if (!p.cardTrash.some((id) => this.db.getCard(id).name.includes(m[1]))) return false;
    }
    if ((m = body.match(/手札に[^。]{0,30}?「([^」]+)」[^。]{0,20}があるとき/))) {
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
    return true;
  }

  _matchesSpec(instance, spec = {}) {
    const card = this.db.getCard(instance.cardId);
    const bp = this.effectiveBp(instance);
    if (spec.bpMax != null && bp > spec.bpMax) return false;
    if (spec.bpMin != null && bp < spec.bpMin) return false;
    if (spec.costMax != null && card.cost > spec.costMax) return false;
    if (spec.costMin != null && card.cost < spec.costMin) return false;
    if (spec.family && !this._instanceFamilies(instance).includes(spec.family)) return false;
    if (spec.color && !this.instanceColors(instance).includes(spec.color)) return false;
    return true;
  }

  // 系統/卡名（含「系統：Xを持つ」「カード名：Xとしても扱う」視為條款）
  _instanceFamilies(instance) {
    const card = this.db.getCard(instance.cardId);
    const fams = new Set(card.family || []);
    for (const { clause } of this._allClauses(instance)) {
      for (const a of clause.actions) if (a.type === 'familyTreat') fams.add(a.family);
    }
    return [...fams];
  }

  _instanceNames(instance) {
    const card = this.db.getCard(instance.cardId);
    const names = [card.name];
    for (const { clause } of this._allClauses(instance)) {
      for (const a of clause.actions) if (a.type === 'nameTreat') names.push(a.name);
    }
    return names;
  }

  _selectTargets(playerIdx, action, sourceInst) {
    const oppIdx = this.opponentIndex(playerIdx);
    const sideIdx = action.side === 'opponent' ? oppIdx : playerIdx;
    let pool = this._p(sideIdx).field.filter((c) => this._matchesSpec(c, action));
    if (action.type === 'destroy' || action.type === 'bounce' || action.type === 'bottomDeck') {
      pool = pool.filter((c) => ['spirit', 'ultimate', 'brave', 'nexus'].includes(this.db.getCard(c.cardId).type));
    } else {
      pool = pool.filter((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type));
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

  _hasProtection(instance) {
    return this._allClauses(instance).some(({ clause }) =>
      this._clauseLvActive(clause, instance) &&
      clause.actions.some((a) => a.type === 'protection'));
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

  _fireEffects(playerIdx, sourceInst, triggerNames, context = {}) {
    if (!sourceInst || this.winner !== null) return;
    if (this.effectQueue.length > 50) return; // 連鎖深度保護
    for (const { clause } of this._allClauses(sourceInst)) {
      if (!triggerNames.includes(clause.trigger)) continue;
      if (context.eventPattern && !new RegExp(context.eventPattern).test(clause.body)) continue;
      if (!this._clauseLvActive(clause, sourceInst)) continue;
      if (!clause.actions.length) continue;
      if (clause.oncePerTurn) {
        sourceInst.effectUsed = sourceInst.effectUsed || {};
        if (sourceInst.effectUsed[clause.index] === this.turnCounter) continue;
        sourceInst.effectUsed[clause.index] = this.turnCounter;
      }
      if (!this._conditionMet(clause, playerIdx, sourceInst, context)) continue;
      this._enqueueClause(playerIdx, sourceInst, clause, context);
    }
    this._processEffects();
  }

  _processEffects() {
    if (this._processingEffects || this._inCombat || this.pendingEffectChoice) return;
    this._processingEffects = true;
    try {
      while (this.effectQueue.length && this.winner === null) {
        const job = this.effectQueue[0];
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
      }
      if (!this.effectQueue.length && !this.pendingEffectChoice) {
        const callbacks = this.afterEffectQueue.splice(0);
        for (const cb of callbacks) cb();
      }
    } finally {
      this._processingEffects = false;
    }
    // 回呼可能又排入新效果（例如戰鬥破壞觸發）
    if (this.effectQueue.length && !this.pendingEffectChoice && !this._inCombat) {
      this._processEffects();
    }
  }

  _choiceCandidates(playerIdx, sourceInst, action) {
    const oppIdx = this.opponentIndex(playerIdx);
    const p = this._p(playerIdx);
    if (action.type === 'discardOwnHand') {
      return p.hand.map((cardId, i) => ({ key: `hand:${i}`, cardId, zone: 'hand', index: i }));
    }
    if (action.type === 'trashToHand' || ((action.type === 'summonFree' || action.type === 'summonPaid') && action.from !== 'self')) {
      const zoneName = action.type === 'trashToHand' || action.from === 'trash' ? 'trash' : 'hand';
      const zone = zoneName === 'trash' ? p.cardTrash : p.hand;
      return zone
        .map((cardId, i) => ({ key: `${zoneName}:${i}`, cardId, zone: zoneName, index: i }))
        .filter(({ cardId }) => {
          const card = this.db.getCard(cardId);
          if ((action.type === 'summonFree' || action.type === 'summonPaid') && !['spirit', 'ultimate', 'brave', 'nexus'].includes(card.type)) return false;
          return this._matchesSpec({ cardId, cores: [] }, action);
        });
    }
    const sideIdx = action.side === 'opponent' ? oppIdx : playerIdx;
    let pool = this._p(sideIdx).field.filter((c) => this._matchesSpec(c, action));
    if (action.type === 'coreToOwnSpirit') {
      pool = pool.filter((c) => [...Game.COMBAT_TYPES, 'nexus'].includes(this.db.getCard(c.cardId).type));
      return pool.map((c) => ({ key: c.uid, uid: c.uid, cardId: c.cardId, bp: this.effectiveBp(c), ownerIdx: sideIdx }));
    }
    if (['destroy', 'bounce', 'bottomDeck'].includes(action.type)) {
      pool = pool.filter((c) => ['spirit', 'ultimate', 'brave', 'nexus'].includes(this.db.getCard(c.cardId).type));
    } else {
      pool = pool.filter((c) => Game.COMBAT_TYPES.includes(this.db.getCard(c.cardId).type));
    }
    if (action.type === 'refresh') pool = pool.filter((c) => c.exhausted);
    if (action.type === 'exhaust' && action.side === 'opponent') pool = pool.filter((c) => !c.exhausted);
    return pool.map((c) => ({ key: c.uid, uid: c.uid, cardId: c.cardId, bp: this.effectiveBp(c), ownerIdx: sideIdx }));
  }

  static CHOICE_ACTIONS = ['destroy', 'exhaust', 'refresh', 'bounce', 'bottomDeck', 'bpModify', 'coreRemove', 'unblockable', 'trashToHand', 'summonFree', 'summonPaid', 'discardOwnHand', 'coreToOwnSpirit'];

  _maybePauseForChoice(playerIdx, sourceInst, clause, action) {
    if (!this.humanPlayers.includes(playerIdx)) return false;
    if (!Game.CHOICE_ACTIONS.includes(action.type)) return false;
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
      const zone = candidate.zone === 'trash' ? p.cardTrash : p.hand;
      let idx = candidate.index;
      if (zone[idx] !== candidate.cardId) idx = zone.indexOf(candidate.cardId);
      if (idx === -1) return;
      zone.splice(idx, 1);
      if (action.type === 'trashToHand') {
        p.hand.push(candidate.cardId);
        logEffect({ target: candidate.cardId });
      } else if (action.type === 'discardOwnHand') {
        p.cardTrash.push(candidate.cardId);
        logEffect({ target: candidate.cardId });
      } else if (action.type === 'summonFree' || action.type === 'summonPaid') {
        if (action.type === 'summonPaid') {
          const pay = action.payCost ?? this.db.getCard(candidate.cardId).cost;
          if (p.reserve < pay) { zone.splice(idx, 0, candidate.cardId); return; }
          p.reserve -= pay;
          p.coreTrash += pay;
        }
        const card = this.db.getCard(candidate.cardId);
        const instance = { uid: nextUid(), cardId: candidate.cardId, cores: [], summonedTurn: this.turnNumber, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, kourinStack: [candidate.cardId] };
        const placed = Math.min(this._minCoresRequired(card), p.reserve);
        p.reserve -= placed;
        for (let i = 0; i < placed; i++) instance.cores.push(1);
        p.field.push(instance);
        logEffect({ target: candidate.cardId });
        this._fireEffects(playerIdx, instance, ['summon', 'summonOrKourin']);
      }
      return;
    }
    const ownerIdx = candidate.ownerIdx ?? (action.side === 'opponent' ? oppIdx : playerIdx);
    const owner = this._p(ownerIdx);
    const target = owner.field.find((c) => c.uid === candidate.uid)
      || (sourceInst && sourceInst.uid === candidate.uid ? sourceInst : null);
    if (!target) return;
    switch (action.type) {
      case 'destroy':
        if (action.side === 'opponent' && this._hasProtection(target)) {
          logEffect({ target: target.cardId, blockedByProtection: true });
          return;
        }
        logEffect({ target: target.cardId });
        this._destroy(ownerIdx, target.uid);
        break;
      case 'exhaust':
        target.exhausted = true;
        logEffect({ target: target.cardId });
        break;
      case 'refresh':
        target.exhausted = false;
        target.attackedThisTurn = false;
        logEffect({ target: target.cardId });
        break;
      case 'bounce':
      case 'bottomDeck': {
        const idx = owner.field.findIndex((c) => c.uid === target.uid);
        if (idx === -1) return;
        owner.field.splice(idx, 1);
        owner.reserve += target.cores.length;
        this._releaseBraves(ownerIdx, target);
        if (action.type === 'bounce') owner.hand.push(target.cardId);
        else owner.deck.push(target.cardId);
        logEffect({ target: target.cardId });
        break;
      }
      case 'coreToOwnSpirit': {
        for (let i = 0; i < action.count; i++) target.cores.push(1);
        logEffect({ target: target.cardId, count: action.count });
        break;
      }
      case 'coreRemove': {
        let keep = action.keepCores || 0;
        for (const { clause: tc } of this._allClauses(target)) {
          for (const a of tc.actions) {
            if (a.type === 'coreProtection') keep = Math.max(keep, a.minCores);
          }
        }
        const removed = Math.min(action.count, Math.max(0, target.cores.length - keep));
        target.cores.splice(0, removed);
        if (action.to === 'trash') opp.coreTrash += removed;
        else if (action.to === 'void') { /* 核心回虛空 */ }
        else opp.reserve += removed;
        logEffect({ target: target.cardId, count: removed });
        this._vanishIfBelowMinLevel(ownerIdx, target.uid);
        break;
      }
      case 'bpModify': {
        target.bpModifiers = target.bpModifiers || [];
        target.bpModifiers.push({ amount: action.amount, expiresTurn: this.turnCounter });
        logEffect({ target: target.cardId, amount: action.amount });
        if (action.amount < 0 && this.effectiveBp(target) <= 0) this._destroy(ownerIdx, target.uid);
        break;
      }
      case 'unblockable':
        target.unblockableTurn = this.turnCounter;
        logEffect({ target: target.cardId });
        break;
      default:
        break;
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
          const instance = { uid: nextUid(), cardId: sourceInst.cardId, cores: [], summonedTurn: this.turnNumber, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, kourinStack: [sourceInst.cardId] };
          const placed = Math.min(this._minCoresRequired(card), p.reserve);
          p.reserve -= placed;
          for (let i = 0; i < placed; i++) instance.cores.push(1);
          p.field.push(instance);
          logEffect({ target: sourceInst.cardId });
          this._fireEffects(playerIdx, instance, ['summon', 'summonOrKourin']);
        }
      }
      return undefined;
    }

    // 需要選目標的動作：人類玩家先暫停等選擇，AI／無選擇餘地時自動挑
    if (Game.CHOICE_ACTIONS.includes(action.type) && action.side !== 'self') {
      if (this._maybePauseForChoice(playerIdx, sourceInst, clause, action)) return 'pending';
      const candidates = this._choiceCandidates(playerIdx, sourceInst, action);
      const sorted = [...candidates].sort((a, b) => {
        const bpA = a.bp ?? this.db.getCard(a.cardId).cost * 1000;
        const bpB = b.bp ?? this.db.getCard(b.cardId).cost * 1000;
        return bpB - bpA;
      });
      if (action.side === 'own' && action.type === 'destroy') sorted.reverse();
      const picks = sorted.slice(0, action.all ? sorted.length : (action.targets || action.count || 1));
      for (const pick of picks) this._applyOneTarget(playerIdx, sourceInst, clause, action, pick);
      return undefined;
    }

    switch (action.type) {
      case 'draw':
        this._drawCard(playerIdx, action.count || 1);
        logEffect({ count: action.count || 1 });
        break;
      case 'exhaust':
      case 'refresh':
        if (sourceInst) {
          this._applyOneTarget(playerIdx, sourceInst, clause, action,
            { uid: sourceInst.uid, cardId: sourceInst.cardId, ownerIdx: playerIdx });
        }
        break;
      case 'coreToReserve':
        p.reserve += action.count;
        logEffect({ count: action.count });
        break;
      case 'coreToSelf':
        if (sourceInst) {
          for (let i = 0; i < action.count; i++) sourceInst.cores.push(1);
          logEffect({ count: action.count });
        }
        break;
      case 'coreToLife':
        if (action.fromTrash) {
          const moved = Math.min(action.count, p.coreTrash);
          p.coreTrash -= moved;
          p.life += moved;
          logEffect({ count: moved });
          break;
        }
        p.life += action.count;
        logEffect({ count: action.count });
        break;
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
        const protectedDeck = target.field.some((inst) =>
          this._allClauses(inst).some(({ clause: c }) =>
            c.actions.some((a) => a.type === 'millProtection')));
        if (protectedDeck) { logEffect({ count: 0, blockedByProtection: true }); break; }
        const milled = target.deck.splice(0, action.count);
        target.cardTrash.push(...milled);
        logEffect({ count: milled.length });
        break;
      }
      case 'search': {
        const candidates = p.deck
          .map((id, i) => ({ id, i, card: this.db.getCard(id) }))
          .filter(({ card }) => this._matchesSpec({ cardId: card.id, cores: [] }, action))
          .sort((a, b) => b.card.cost - a.card.cost);
        const pick = candidates[0];
        if (pick) {
          p.deck.splice(pick.i, 1);
          p.hand.push(pick.id);
          logEffect({ target: pick.id });
        } else {
          this._drawCard(playerIdx, 1);
          logEffect({ count: 1 });
        }
        break;
      }
      case 'discardOpponentHand': {
        const discarded = opp.hand.splice(0, action.count);
        opp.cardTrash.push(...discarded);
        logEffect({ count: discarded.length });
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
        if (sourceInst) {
          sourceInst.symbolBonus = (sourceInst.symbolBonus || 0) + action.count;
          logEffect({ count: action.count });
        }
        break;
      case 'counterAdd':
        p.counter = (p.counter || 0) + action.count;
        logEffect({ count: action.count });
        break;
      case 'lifeDamage': {
        const lost = Math.min(action.count, opp.life);
        opp.life -= lost;
        opp.reserve += lost;
        logEffect({ count: lost });
        if (opp.life <= 0) this._endGame(playerIdx, '效果使對手生命核心歸零');
        break;
      }
      case 'summonToken': {
        const token = this.db.allCards().find((c) => c.token && c.name === action.name)
          || this.db.allCards().find((c) => c.name === action.name);
        if (token) {
          for (let i = 0; i < (action.count || 1); i++) {
            const instance = { uid: nextUid(), cardId: token.id, cores: [1], summonedTurn: this.turnNumber, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, kourinStack: [token.id] };
            p.field.push(instance);
            logEffect({ target: token.id });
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
          logEffect({ target: cardId });
        }
        break;
      }
      case 'destroyOpponentBurst': {
        const removed = opp.burstZone.splice(0, action.count || 1);
        for (const b of removed) opp.cardTrash.push(b.cardId);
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
        const idx = p.hand.findIndex((id) => this.db.getCard(id).type === 'magic');
        if (idx !== -1) {
          const [cardId] = p.hand.splice(idx, 1);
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
        if (this.currentStep === 'attack' && !this.pendingAttack) {
          this._endAttackStepRequested = true;
          logEffect({});
        }
        break;
      }
      default:
        break; // 連續型/靜態標記，即時檢查
    }
    return undefined;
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
    if (current.length >= 2) return false;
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
    if (!this.canBrave(braveCard, host)) throw new Error('不滿足合體條件');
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
    const colors = new Set(this.db.getCard(instance.cardId).colors || []);
    for (const b of instance.bravedWith || []) {
      for (const c of this.db.getCard(b.cardId).colors || []) colors.add(c);
    }
    return [...colors];
  }

  instanceSymbolCount(instance) {
    let total = this.symbolCount(this.db.getCard(instance.cardId)) + (instance.symbolBonus || 0);
    for (const b of instance.bravedWith || []) total += this.symbolCount(this.db.getCard(b.cardId));
    return total;
  }

  // 場上實例的全部效果條款：本體 + 合體 Brave【合体中】+ 煌臨元【煌臨中】
  _allClauses(instance) {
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
    if (!card.costAlleviationColor) return 0;
    const p = this._p(playerIdx);
    let matchingFieldCount = p.field.filter((inst) =>
      this.instanceColors(inst).includes(card.costAlleviationColor)).length;
    // 「軽減シンボルを満たす」條款：視為多 1 個符合的符號
    for (const inst of p.field) {
      for (const { clause } of this._allClauses(inst)) {
        if (clause.actions.some((a) => a.type === 'alleviationTreat')) matchingFieldCount += 1;
      }
    }
    const cardLimit = card.costAlleviationCount || 1; // 沒有張數資料的卡（示範卡池）先假設1點
    return Math.min(matchingFieldCount, cardLimit);
  }

  // ---- 主要步驟：從手牌打出卡片 ----
  // extra.sacrificeUids：究極卡若召喚條件是「犧牲場上卡片」，在此傳入要犧牲的 uid 清單。
  _textSummonConditionMet(playerIdx, card) {
    const p = this._p(playerIdx);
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
    const cardId = p.hand[handIndex];
    if (!cardId) throw new Error('手牌索引無效');
    const card = this.db.getCard(cardId);

    if (card.type === 'magic' && this.currentStep === 'attack') {
      const clauses = parseCardEffects(card).filter((c) => c.kind === 'magicMain' || c.kind === 'magicFlash');
      if (clauses.length && !clauses.some((c) => c.kind === 'magicFlash')) {
        throw new Error('這張魔法只能在主要步驟使用');
      }
      this._assertFlashPriority(playerIdx);
    }

    if (card.type !== 'magic' && this.currentStep === 'attack') {
      throw new Error('召喚/配置只能在主要步驟進行');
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

    if (p.reserve < finalCost + minCores) {
      throw new Error(
        `儲備核心不足：需要 ${finalCost} 點費用${minCores > 0 ? `，加上召喚時要放置的最低 ${minCores} 個能量` : ''}`
      );
    }

    this._payCost(playerIdx, finalCost);
    if (alleviation > 0) this.log.push({ type: 'cost-alleviated', player: playerIdx, cardId, amount: alleviation });
    p.hand.splice(handIndex, 1);

    if (isFieldCard) {
      for (const uid of sacrificeUids) {
        const idx = p.field.findIndex((c) => c.uid === uid);
        if (idx === -1) continue;
        const [inst] = p.field.splice(idx, 1);
        p.reserve += inst.cores.length; // 犧牲卡片身上的核心回儲備區
        p.cardTrash.push(inst.cardId);
        this.log.push({ type: 'sacrifice', player: playerIdx, cardId: inst.cardId, uid });
      }
      const instance = { uid: nextUid(), cardId, cores: [], summonedTurn: this.turnNumber, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, kourinStack: [cardId] };
      if (minCores > 0) {
        p.reserve -= minCores;
        for (let i = 0; i < minCores; i++) instance.cores.push(1);
      }
      p.field.push(instance);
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
          this._vanishIfBelowMinLevel(playerIdx, victim.uid);
        }
      }
      if (card.type === 'brave' && extra.braveTargetUid) {
        // 直接合體召喚：召喚後立刻合體到指定精靈
        this.combineBrave(playerIdx, instance.uid, extra.braveTargetUid);
      }
      this._fireEffects(playerIdx, instance, ['summon', 'summonOrKourin']);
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
    this.log.push({ type: 'play-magic', player: playerIdx, cardId });
    const pseudo = { uid: nextUid(), cardId, cores: [], exhausted: false, kourinStack: [cardId] };
    for (const clause of magicClauses) {
      if (this.currentStep === 'attack' && clause.kind !== 'magicFlash') continue;
      if (!this._conditionMet(clause, playerIdx, pseudo)) continue;
      this._enqueueClause(playerIdx, pseudo, clause);
    }
    // 沒有 [メイン]/[フラッシュ] 標記的舊魔法卡：結算其一般條款動作
    if (!magicClauses.length) {
      for (const clause of parseCardEffects(card)) this._enqueueClause(playerIdx, pseudo, clause);
    }
    this._processEffects();
    if (this.currentStep === 'attack') this._flashUsed(playerIdx);
    return null;
  }

  // ---- 煌臨條件檢查：卡片可以指定任意條件（跟究極卡的 summonCondition 同一套
  // 精神），沒有指定 condition 時退回舊資料格式（targetFamily 陣列，相容既有
  // 示範資料）。 ----
  _checkKourinCondition(card, targetInstance) {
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

    this._checkKourinCondition(card, target);

    if (p.reserve < 1) throw new Error('預備區沒有能量可以移動，無法煌臨');

    const newCores = [...target.cores, 1]; // 繼承原本的能量，加上移動過來的1點靈魂能量
    const minCores = this._minCoresRequired(card);
    if (newCores.length < minCores) {
      throw new Error(`煌臨條件不符：疊放後的能量數量（${newCores.length}）不足以維持最低等級（需要 ${minCores}）`);
    }

    p.reserve -= 1;
    p.hand.splice(handIndex, 1);

    target.cardId = cardId;
    target.cores = newCores;
    target.awakened = false;
    target.kourinStack = [...(target.kourinStack || []), cardId];
    this.log.push({ type: 'kourin', player: playerIdx, cardId, targetUid, stack: target.kourinStack, soulEnergyMoved: 1 });
    this._fireEffects(playerIdx, target, ['kourin', 'summonOrKourin', 'kourinOrAttack']);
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
    p.hand.splice(handIndex, 1);
    const instance = { uid: nextUid(), cardId };
    p.burstZone.push(instance);
    this.burstSetThisTurn++;
    this.log.push({ type: 'set-burst', player: playerIdx, cardId, uid: instance.uid });
    return instance;
  }

  // ---- 爆發觸發檢查：事件發生時，符合條件的覆蓋爆發卡可選擇發動 ----
  triggerableBursts(playerIdx, eventName) {
    const opp = this._p(this.opponentIndex(playerIdx));
    const locked = opp.field.some((inst) => this._allClauses(inst).some(({ clause }) =>
      this._clauseLvActive(clause, inst) && clause.actions.some((a) => a.type === 'burstLock')));
    if (locked) return [];
    const p = this._p(playerIdx);
    return p.burstZone.filter((b) => {
      const card = this.db.getCard(b.cardId);
      if (card.burst?.condition === eventName) return true;
      return parseCardEffects(card).some((c) => c.kind === 'burst' && burstEventFor(c) === eventName);
    });
  }

  activateBurst(playerIdx, uid) {
    this._assertGameRunning();
    this._assertNoPendingChoice();
    const p = this._p(playerIdx);
    const idx = p.burstZone.findIndex((b) => b.uid === uid);
    if (idx === -1) throw new Error('找不到該爆發卡');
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
      const instance = { uid: nextUid(), cardId: b.cardId, cores: [], summonedTurn: this.turnNumber, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, kourinStack: [b.cardId] };
      const placed = Math.min(this._minCoresRequired(card), p.reserve);
      p.reserve -= placed;
      for (let i = 0; i < placed; i++) instance.cores.push(1);
      p.field.push(instance);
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
    const hit = milledCard.cost < attackerCard.cost; // 同費用不算命中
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
    this.log.push({ type: 'soul-kourin', player: playerIdx, cardId: soul.cardId, from: oldCardId });
    this._fireEffects(playerIdx, target, ['kourin', 'summonOrKourin', 'kourinOrAttack']);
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
    const { finalCost, minCores } = this.playCost(playerIdx, card);
    if (p.reserve < finalCost + minCores) throw new Error('儲備核心不足，無法從魂狀態召喚');
    p.soulStateZone.splice(idx, 1);
    this._payCost(playerIdx, finalCost);
    const instance = { uid: soul.uid, cardId: soul.cardId, cores: [], summonedTurn: this.turnNumber, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, kourinStack: [soul.cardId] };
    if (minCores > 0) {
      p.reserve -= minCores;
      for (let i = 0; i < minCores; i++) instance.cores.push(1);
    }
    p.field.push(instance);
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
    const cost = this.mirageCost(card);
    if (cost === null) throw new Error('這張卡不能設置為ミラージュ');
    if (p.reserve < cost) throw new Error('儲備核心不足，無法設置ミラージュ');
    this._payCost(playerIdx, cost);
    p.hand.splice(handIndex, 1);
    const instance = { uid: nextUid(), cardId, cores: [], exhausted: false, kourinStack: [cardId] };
    p.mirageZone.push(instance);
    this.log.push({ type: 'set-mirage', player: playerIdx, cardId });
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
    const instance = { uid: nextUid(), cardId, cores: [], summonedTurn: this.turnNumber, exhausted: false, blockedThisTurn: false, attackedThisTurn: false, awakened: false, kourinStack: [cardId] };
    if (minCores > 0) {
      p.reserve -= minCores;
      for (let i = 0; i < minCores; i++) instance.cores.push(1);
    }
    p.field.push(instance);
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
    if (this.pendingAttack) throw new Error('上一次攻擊尚未結算完畢');
    attacker.exhausted = true;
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
    // 激突（clash）條款在攻擊時生效，標記在攻擊者身上供攔截判定
    const oppIdx = this.opponentIndex(playerIdx);
    const burstUids = this._fireBurstEvent(oppIdx, 'opponent-attack').map((b) => b.uid);
    if (burstUids.length && !this.pendingBurstHint) {
      this.pendingBurstHint = { ownerIdx: oppIdx, uids: burstUids };
    }
    // Flash 時機 A：優先權防守方先，雙方輪流，使用後優先權移交對方，
    // 雙方都放棄才進攔截宣告。指定攻擊跳過 Flash A 直接攔截宣告。
    this.pendingAttack.flashPhase = designatedUid ? 'block' : 'preBlock';
    this.pendingAttack.flashPriority = oppIdx;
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
    while (this.pendingAttack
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
      // 官方規則：任何復甦狀態（直立）的精靈都能攔截，攔截時疲勞（橫置）。
      // 示範卡的 doubleBlocker 關鍵字保留為「疲勞時仍可再攔截一次」的例外。
      const keywords = card.keywords || [];
      const canBlockExhausted = keywords.includes('doubleBlocker') && !blocker.blockedThisTurn
        || this._allClauses(blocker).some((c) => c.actions?.some((a) => a.type === 'exhaustedBlock'));
      if (blocker.exhausted && !canBlockExhausted) {
        throw new Error('這張卡處於疲勞狀態，不能攔截');
      }
      blocker.exhausted = true;
      blocker.blockedThisTurn = true;
      this.pendingAttack.blockerUid = blockerUid;
      this._fireEffects(defenderIdx, blocker, ['block', 'attackOrBlock']);
      // Flash 時機 B：攔截後雙方再輪流，防守方先
      this.pendingAttack.flashPhase = 'postBlock';
      this.pendingAttack.flashPriority = defenderIdx;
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
      if (hasClash && this._p(defenderIdx).field.some((c) => this.canCombat(c))) {
        throw new Error('激突：必須攔截這次攻擊');
      }
      this.pendingAttack.blockerUid = null;
    }
    this.log.push({ type: 'declare-block', player: defenderIdx, uid: blockerUid });
    return this._resolveCombat();
  }

  // _destroy 只會從 _resolveCombat 呼叫（戰鬥破壞），一定是「因對手而離場」；
  // 犧牲（sacrifice）等自己造成的離場是在 playCard 裡直接處理，不會經過這裡。
  // 這剛好符合官方規則「契約卡只有因對手效果離場時才能變成魂狀態」的限定。
  _destroy(playerIdx, uid) {
    this._destroyedThisTurn = this._destroyedThisTurn || {};
    this._destroyedThisTurn[playerIdx] = (this._destroyedThisTurn[playerIdx] || 0) + 1;
    const p = this._p(playerIdx);
    const idx = p.field.findIndex((c) => c.uid === uid);
    if (idx === -1) return;
    const [inst] = p.field.splice(idx, 1);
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
    p.reserve += inst.cores.length; // 被破壞卡片身上的核心回儲備區
    if (bravesToRelease) { inst.bravedWith = bravesToRelease; this._releaseBraves(playerIdx, inst); }
    p.cardTrash.push(inst.cardId);
    this.log.push({ type: 'destroy', player: playerIdx, cardId: inst.cardId, uid });
    const wasBlocked = !!this.pendingAttack && (
      this.pendingAttack.blockerUid === uid ||
      (this.pendingAttack.attackerUid === uid && !!this.pendingAttack.blockerUid));
    this._fireEffects(playerIdx, inst, ['destroyed'], { wasBlocked });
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
    const result = { attackerUid, blockerUid, blocked: false, destroyed: [], lifeLost: 0 };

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
      const hits = this.instanceSymbolCount(attacker); // 未攔截傷害＝符號數（含合體Brave）
      for (let i = 0; i < hits; i++) {
        if (defP.life <= 0) break;
        defP.life -= 1;
        defP.reserve += 1;
        result.lifeLost += 1;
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

    if (defP.life <= 0) {
      this._endGame(attackerIdx, '對手生命核心歸零');
    }
    return result;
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
