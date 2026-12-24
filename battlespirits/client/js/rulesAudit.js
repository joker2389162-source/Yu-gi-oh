// 規則完整性稽核（批次28）：官方八步驟 × 玩家可做動作 × UI 入口對照表。
// 純資料模組：對局 ☰ 選單「規則速查」直接渲染這張表，測試驗證
// 每個動作都有 UI 入口說明、步驟順序與引擎 rules.js 一致，
// 避免「引擎有、UI 沒入口」（結束回合/核心移動/魂核心教訓）再犯。

export const STEP_ACTION_AUDIT = [
  {
    step: 'start', label: '開始步驟',
    auto: '檢查牌庫是否為 0（0 張判負，綜合規則7-2-1）；回合開始效果結算。開局先攻→後攻各可重抽1次（6-2-1-6）。',
    actions: [
      { name: '推進步驟', ui: '右上「推進到下一步驟 ▶」按鈕（或鍵盤 E）', engine: 'nextStep' },
      { name: '投降', ui: '☰ 選單「🏳️ 投降」（任何步驟皆可）', engine: 'surrender' },
    ],
  },
  {
    step: 'core', label: 'Core 步驟',
    auto: '從虛空補 1 點核心到儲備區（先攻第一回合沒有此步驟，7-3-3）。',
    actions: [
      { name: '推進步驟', ui: '右上推進按鈕（自動步驟開啟時會自動跳過）', engine: 'nextStep' },
    ],
  },
  {
    step: 'draw', label: '抽牌步驟',
    auto: '抽 1 張牌。',
    actions: [
      { name: '推進步驟', ui: '右上推進按鈕', engine: 'nextStep' },
    ],
  },
  {
    step: 'refresh', label: '復甦步驟',
    auto: '自己的卡從疲勞回復；棄核區（付掉）核心全數回儲備區。',
    actions: [
      { name: '推進步驟', ui: '右上推進按鈕', engine: 'nextStep' },
    ],
  },
  {
    step: 'main', label: '主要步驟',
    auto: '本回合的主要行動階段（第二主要步驟可做動作相同）。',
    actions: [
      { name: '召喚精靈／配置據點／使用魔法', ui: '點手牌 → 操作面板「召喚／配置／使用」', engine: 'playCard' },
      { name: '究極召喚（犧牲）', ui: '點手牌 →「召喚（需犧牲）」→ 點選犧牲卡 → 確認召喚', engine: 'playCard' },
      { name: '設置爆發', ui: '點爆發手牌 →「設置爆發」（每回合 1 張）', engine: 'setBurst' },
      { name: '煌臨', ui: '點手牌 →「煌臨」→ 點自己場上要疊放的精靈', engine: 'kourinPlace' },
      { name: 'Brave 合體召喚', ui: '點 Brave 手牌 →「合體召喚」→ 點合體對象', engine: 'playCard' },
      { name: '場上 Brave 合體', ui: '場上 Brave 卡下方「合體」→ 點合體對象', engine: 'combineBrave' },
      { name: 'Brave 分離（可選哪張）', ui: '合體精靈下方「分離「Brave 名」」按鈕（每張 Brave 一顆）', engine: 'separateBrave' },
      { name: '核心自由移動（升降 Lv）', ui: '場上卡下方「−／＋」在儲備與卡之間搬核心', engine: 'attachCore/detachCore' },
      { name: '核心搬到另一張卡', ui: '場上卡下方「搬→」→ 點自己另一張卡', engine: 'moveCoreBetweenField' },
      { name: '魂核心交換', ui: '場上卡下方「🔴魂放這／魂回儲備」（與 1 顆一般核心同時交換）', engine: 'swapSoulCore' },
      { name: '契約煌臨／重新召喚（魂狀態）', ui: '魂狀態標籤旁「契約煌臨／重新召喚」', engine: 'kourinFromSoul/summonFromSoul' },
      { name: '設置幻影（ミラージュ）', ui: '點手牌 →「設置幻影」', engine: 'setMirage' },
      { name: '顯現召喚（顕現）', ui: '點手牌 →「顯現召喚」', engine: 'manifestSummon' },
      { name: '查看棄牌區內容', ui: '點四角 Trash 棄牌區「看內容」', engine: 'getState' },
      { name: '推進到攻擊步驟', ui: '右上推進按鈕', engine: 'nextStep' },
    ],
  },
  {
    step: 'attack', label: '攻擊步驟',
    auto: '宣告攻擊 → 攔截前Flash（防守方先，雙方輪流、連續2次Pass結束）→ 攔截宣告（不攔截則跳過攔截後Flash直接結算）→ 攔截後Flash → 戰鬥結算，可連續攻擊（第8章）。先攻第一回合沒有此步驟。',
    actions: [
      { name: '宣告攻擊', ui: '點自己發光（復甦狀態）的精靈', engine: 'declareAttack' },
      { name: '指定攻擊', ui: '攻擊控制區「○○ 指定攻擊 △△」按鈕（有效果才出現）', engine: 'declareAttack' },
      { name: 'Flash 魔法／煌臨', ui: 'Flash 時機點手牌 →「用 Flash 魔法／煌臨」', engine: 'playCard/kourinPlace' },
      { name: '放棄 Flash 優先權', ui: 'Flash 提示框「不用 Flash，繼續 ▶」（或鍵盤 P）', engine: 'passFlash' },
      { name: '攔截／不攔截（防守方）', ui: '點自己發光精靈攔截，或「不攔截，承受 N 點生命傷害」', engine: 'declareBlock' },
      { name: '爆發發動（條件達成時）', ui: '爆發提示框「發動爆發／先不用」', engine: 'activateBurst' },
      { name: '效果目標選擇', ui: '效果選擇框點目標按鈕；可選效果可按「不發動這個效果」', engine: 'chooseEffectTarget/skipEffectChoice' },
      { name: '推進到第二主要步驟', ui: '右上推進按鈕（永恆賽直接到結束步驟）', engine: 'nextStep' },
    ],
  },
  {
    step: 'main2', label: '第二主要步驟',
    auto: '可做動作與主要步驟相同（召喚／合體／分離／核心移動／魂核心等）；永恆賽沒有這一步。',
    actions: [
      { name: '召喚／魔法／合體／分離／核心移動／魂核心', ui: '同主要步驟入口（手牌操作面板、場上卡下方按鈕）', engine: 'playCard/combineBrave/separateBrave/attachCore' },
      { name: '推進到結束步驟', ui: '右上推進按鈕', engine: 'nextStep' },
    ],
  },
  {
    step: 'end', label: '結束步驟',
    auto: '「本回合中」效果先失效，再結算結束步驟效果，交給對手（7-9-1）。牌組40張以上、同名卡合計最多3張（6-1-1）。',
    actions: [
      { name: '結束回合', ui: '右上「結束回合，交給對手」按鈕', engine: 'nextStep' },
    ],
  },
];

// 盤面資訊完整性清單（批次28）：雙方隨時可見的資訊與顯示位置。
export const BOARD_INFO_AUDIT = [
  { info: '生命', where: '四角 Life 區（數字＋水晶）', field: 'life' },
  { info: '儲備核心', where: '四角 Reserve 區大數字', field: 'reserve' },
  { info: '付掉核心（棄核區）', where: 'Reserve 區「付掉 N」＋ Trash 區 ◆N', field: 'coreTrash' },
  { info: '魂核心位置', where: 'Reserve 區 🔴 標示（在儲備／在卡上／在付掉區）＋持有卡徽章', field: 'soulCoreLocation' },
  { info: '手牌數', where: '對手手牌區數字；自己手牌區上方「手牌 N 張」', field: 'handCount' },
  { info: '牌庫數', where: '四角 Deck 區數字', field: 'deckCount' },
  { info: '棄牌區張數與內容', where: '四角 Trash 區數字＋「看內容」列表', field: 'cardTrash' },
  { info: '爆發設置數', where: 'Reserve 區「爆發 Burst N」', field: 'burstZoneCount' },
  { info: '魂狀態／幻影區', where: '雙方標籤區（對手唯讀顯示、自己可操作）', field: 'soulStateZone/mirageZone' },
  { info: '場上卡核心數與 BP', where: '每張場上卡徽章 ◆n／BP', field: 'field[].cores/bp' },
];

export function actionsForStep(step) {
  return STEP_ACTION_AUDIT.find((s) => s.step === step)?.actions || [];
}

export function auditSummary() {
  const totalActions = STEP_ACTION_AUDIT.reduce((n, s) => n + s.actions.length, 0);
  const missingUi = STEP_ACTION_AUDIT.flatMap((s) => s.actions.filter((a) => !a.ui || !a.engine));
  return {
    steps: STEP_ACTION_AUDIT.length,
    totalActions,
    boardInfo: BOARD_INFO_AUDIT.length,
    missingUi: missingUi.length,
  };
}
