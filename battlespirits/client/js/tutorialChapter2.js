// 新手進階教學第二章：Flash／爆發／煌臨／合體四個實戰任務。
// 接續第一章任務系統（boardUx.js 的 TUTORIAL_MISSIONS + playUI 任務框）：
// 固定情境（手牌/場面/核心都預置好），玩家照任務框逐步實際操作，
// goal(game) 偵測到完成就自動進下一個任務；每個任務都可跳過（任務框
// 「跳過教學」跳過本章、「知道了，下一個」跳過目前任務），不鎖死流程。
// 完成進度存 localStorage（bs_tutorial_ch2_v1），對戰選單顯示 x/4。
//
// 情境設計（單一對局、四個任務依序完成）：
//   你：場上白之新兵（人系，煌臨對象）＋豐穰契約者（費用3，合體對象），
//       手牌固定 [Flash 魔法, 微光護符（爆發）, 煌臨．聖光天使, Brave, 填充精靈]，
//       可用核心 12（Flash/煌臨/合體召喚都付得起）。
//   對手（簡單 AI）：場上烈焰劍士，手牌填充精靈（下回合會召喚，觸發爆發）。
//   流程：主要步驟 → 攻擊步驟宣告攻擊 → Flash 時機用 Flash 魔法（任務1）
//        → 第二主要步驟設置爆發（任務2）→ 煌臨疊放（任務3）
//        → Brave 合體召喚（任務4）。爆發在對手下回合召喚精靈時會跳發動提示，
//          任務2 文案有說明，發動與否不擋後續任務。
// Brave 卡不在精簡標準卡包裡，需完整卡池背景載入完成才能開第二章
// （pickChapter2Cards 回 null 時 UI 提示等待）；其餘卡都在標準包/示範卡池。

export const CHAPTER2_PROGRESS_KEY = 'bs_tutorial_ch2_v1';

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** 已完成任務 id 陣列（只記真正做完的，跳過的不算完成）。 */
export function loadChapter2Progress(storage = defaultStorage()) {
  if (!storage) return [];
  try {
    const parsed = JSON.parse(storage.getItem(CHAPTER2_PROGRESS_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    const valid = new Set(CHAPTER2_MISSIONS.map((m) => m.id));
    return parsed.filter((id) => valid.has(id));
  } catch {
    return [];
  }
}

export function markChapter2MissionDone(id, storage = defaultStorage()) {
  const done = loadChapter2Progress(storage);
  if (!done.includes(id)) done.push(id);
  try {
    storage?.setItem(CHAPTER2_PROGRESS_KEY, JSON.stringify(done));
  } catch { /* 存不下只影響進度顯示 */ }
  return done;
}

const logHas = (game, type, player = 0) =>
  (game?.log || []).some((e) => e.type === type && e.player === player);

// 任務定義：title/text 給任務框顯示；goal(game) 判斷是否完成（看引擎 log，
// 玩家用任何合法路徑做到都算，不強制操作順序以外的步驟）。
export const CHAPTER2_MISSIONS = [
  {
    id: 'ch2-flash',
    title: '第二章任務 1：Flash 時機',
    text: '先按下方按鈕前往攻擊步驟，點你場上的精靈宣告攻擊。攻擊結算前會出現 Flash 時機：輪到你時點手牌的 Flash 魔法使用它（幫攻擊者加 BP），再按「不用 Flash，繼續」。Flash 是在對手回合/戰鬥中也能介入的魔法，留核心給它常能翻盤。',
    goal: (game) => logHas(game, 'flash-used'),
  },
  {
    id: 'ch2-burst',
    title: '第二章任務 2：設置爆發',
    text: '戰鬥結束後進入第二主要步驟。點手牌的「微光護符」，按「設置爆發」把它覆蓋放到爆發區（免費、每回合 1 張）。之後對手召喚精靈時條件達成，會跳出「發動爆發」提示，免費結算效果。爆發是埋伏：對手看不到你埋了什麼。',
    goal: (game) => logHas(game, 'set-burst') || logHas(game, 'activate-burst'),
  },
  {
    id: 'ch2-kourin',
    title: '第二章任務 3：煌臨',
    text: '點手牌的「煌臨．聖光天使」按「煌臨」，再點你場上的人系精靈「白之新兵」疊放上去。煌臨不付召喚費用，只移動 1 點靈魂核心到疊放後的卡身上，並繼承原卡的核心；它不算召喚，不會觸發對手的召喚類效果。',
    goal: (game) => logHas(game, 'kourin'),
  },
  {
    id: 'ch2-brave',
    title: '第二章任務 4：Brave 合體',
    text: '點手牌的 Brave 卡按「合體召喚」，再點場上費用 3 以上的「豐穰契約者」合體。合體後 BP 與符號增加（符號多＝打中生命扣更多），宿主被破壞時 Brave 會留場。也可以先召喚 Brave、之後在主要步驟按「合體」。',
    goal: (game) => logHas(game, 'brave-combine'),
  },
];

/**
 * 從 db 挑情境用卡。回傳 null 表示卡池還沒載入完整（缺 Brave 等），
 * UI 應提示等待完整卡池，不要缺卡開局。
 */
export function pickChapter2Cards(db) {
  const need = ['DEMO-001', 'DEMO-014', 'DEMO-007', 'DEMO-034', 'DEMO-037', 'DEMO-006'];
  if (!db || need.some((id) => !db.hasCard(id))) return null;
  // Flash 魔法：優先固定一張（幫自己精靈 BP+2000，效果單純）；
  // 不在卡池時退回任一費用 ≤3 的 Flash 魔法。
  let flash = db.hasCard('26RBS01-121') ? db.getCard('26RBS01-121') : null;
  if (!flash) {
    flash = db.allCards()
      .filter((c) => c.type === 'magic' && c.cost <= 3 && /フラッシュ/.test(c.text || ''))
      .sort((a, b) => a.cost - b.cost || (a.id < b.id ? -1 : 1))[0] || null;
  }
  // Brave：合體條件「費用3以上」且不限制系統/卡名、費用 ≤3，宿主豐穰契約者（費用3）合得上。
  // 只挑純文字格式「合体条件：コスト3以上」獨立一行者：引擎合體條件解析對
  // 《合体条件：…》/「コスト3以上のスピリット」格式會誤判系統限制（實測），
  // 教學情境不能挑合不上的卡；此篩選與 test-brave-kourin 的挑卡條件一致。
  const brave = db.allCards()
    .filter((c) => c.type === 'brave' && c.cost <= 3
      && /(^|[\n\t])合体条件：コスト3以上(?=[\s【]|$)/m.test(c.text || ''))
    .sort((a, b) => a.cost - b.cost || (a.id < b.id ? -1 : 1))[0] || null;
  if (!flash || !brave) return null;
  return {
    flashId: flash.id,
    burstId: 'DEMO-034', // 微光護符（對手召喚精靈時觸發）
    kourinId: 'DEMO-037', // 煌臨．聖光天使（限人系）
    braveId: brave.id,
    fillerId: 'DEMO-006',
    kourinTargetId: 'DEMO-001', // 白之新兵（人系）
    braveHostId: 'DEMO-014', // 豐穰契約者（費用3）
    opponentFieldId: 'DEMO-007', // 烈焰劍士
  };
}

function fieldInstance(uid, cardId, cores) {
  return {
    uid, cardId, cores: [...cores], summonedTurn: 0, exhausted: false,
    blockedThisTurn: false, attackedThisTurn: false, awakened: false,
    kourinStack: [cardId],
  };
}

/**
 * 把已 start() 的 Game 改成第二章固定情境：你的回合、主要步驟、
 * 雙方場面/手牌/核心固定。牌庫保留原預組（抽牌照常），log 加一筆標記。
 * 回傳情境卡表（UI/測試確認用）。
 */
export function applyChapter2Scenario(game, db) {
  const cards = pickChapter2Cards(db);
  if (!cards) return null;
  const me = game._p(0);
  const opp = game._p(1);

  me.life = 5;
  me.reserve = 12; // Flash（≤3）＋煌臨（1）＋Brave 合體召喚（費用+最低能量）都付得起
  me.coreTrash = 0;
  me.field = [
    fieldInstance('ch2-kourin-target', cards.kourinTargetId, [1, 1]),
    fieldInstance('ch2-brave-host', cards.braveHostId, [1]),
  ];
  me.hand = [cards.flashId, cards.burstId, cards.kourinId, cards.braveId, cards.fillerId];
  me.burstZone = [];
  me.cardTrash = [];

  opp.life = 5;
  opp.reserve = 6;
  opp.coreTrash = 0;
  opp.field = [fieldInstance('ch2-opponent', cards.opponentFieldId, [1])];
  opp.hand = [cards.fillerId, cards.fillerId, cards.fillerId];
  opp.burstZone = [];
  opp.cardTrash = [];

  game.turnNumber = 3;
  game.activePlayerIndex = 0;
  game.stepIndex = 4; // TURN_STEPS: main
  game.pendingAttack = null;
  game.pendingBurstHint = null;
  game.pendingEffectChoice = null;
  game.burstSetThisTurn = 0;
  game.winner = null;
  game.log.push({ type: 'tutorial-chapter2-start' });
  return cards;
}
