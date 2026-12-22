// 故事模式（批次15）：原創劇情關卡 10 關，依序解鎖、通關記錄存
// localStorage（bs_story_progress_v1）。劇情與角色皆為本專案原創，
// 不使用官方劇情/角色；對手牌組沿用既有預組（startersData），
// 難度遞增靠 AI 難度＋對手預組（標準→永恆）＋特殊條件。
//
// 特殊條件的實作方式（據實標示）：引擎 Game 沒有起始生命/回合上限
// 選項，比照教學第二章（tutorialChapter2.applyChapter2Scenario）在
// game.start() 後、重播擷取前覆寫雙方 life/reserve；回合上限由
// checkStoryTurnLimit 在 UI 每次重繪時檢查，超過就判定落敗
// （引擎 turnNumber 雙方回合合計，見 game.js nextStep）。
// 引擎不支援的條件（例如指定起始手牌、封鎖某種卡）不假裝實作。
//
// 純函式與 storage 分離（storage 可注入假物件），方便 Node 測試。
// 通關稱號接既有成就系統：achievements.js 的 storyCleared 指標
// （story-1/5/10），本模組只提供進度與稱號定義供 UI 顯示。

export const STORY_PROGRESS_KEY = 'bs_story_progress_v1';
export const STORY_DIFFICULTY_LABELS = { easy: '簡單', normal: '普通', hard: '困難' };

// 特殊條件欄位（皆可省略，省略＝一般規則）：
//   playerLife / opponentLife：起始生命（一般 5）
//   playerReserveBonus / opponentReserveBonus：起始儲備核心增減（一般 4，含靈魂核心）
//   turnLimit：對局回合數上限（雙方合計），超過未獲勝判定落敗
export const STORY_STAGES = [
  {
    id: 'story-1', chapter: '第一章・霧港的邀請函', title: '碼頭邊的試身手',
    opponentName: '霧港領航員・阿嵐', opponentDeckId: 'STD-GREEN', difficulty: 'easy',
    intro: '霧港的清晨，你收到一封沒有署名的邀請函，只寫著：「想知道六色燈塔熄滅的原因，就先證明你握得住核心。」領航員阿嵐在碼頭邊等你，說打贏她才肯載你出海。',
    outro: '阿嵐收起牌組，指向海平線：「第一座燈塔在紅雲峽谷。記住，燈不是自己滅的——是有人一座一座吹熄的。」',
    hint: '對手是綠色標準預組、簡單 AI。先熟悉鋪場與攻擊節奏，生命 5 點不用急著搶攻。',
    special: {},
  },
  {
    id: 'story-2', chapter: '第一章・霧港的邀請函', title: '紅雲峽谷的熱風',
    opponentName: '峽谷巡守・緋音', opponentDeckId: 'STD-RED', difficulty: 'easy',
    intro: '峽谷的熱風捲著紅砂，巡守緋音攔住去路：「燈塔熄了之後，峽谷的精靈全變得暴躁。想過去，先讓我看看你能不能在熱風裡站穩。」',
    outro: '緋音讓開道路，低聲說：「吹熄燈的人，身上有紫色的影子。下一站是暗紫沼澤，小心腳下。」',
    hint: '紅色預組攻勢直接。本關你的起始生命只有 4，先守住場面再反擊。',
    special: { playerLife: 4 },
  },
  {
    id: 'story-3', chapter: '第二章・六色燈塔', title: '暗紫沼澤的低語',
    opponentName: '沼澤守夜人・夜鴞', opponentDeckId: 'STD-PURPLE', difficulty: 'normal',
    intro: '沼澤的霧裡傳來低語，守夜人夜鴞坐在熄滅的燈塔下：「紫燈熄滅那晚，我聽見有人在數核心。數到五，就停了。」他抬起頭，「陪我打一場，證明你不是那個數核心的人。」',
    outro: '夜鴞把一枚舊燈芯交給你：「燈芯還溫的。吹燈的人離開不久，往白妙工坊去了。」',
    hint: '普通 AI 登場。對手起始生命 6，比平常耐打；本關有回合上限 24 回合，別拖太久。',
    special: { opponentLife: 6, turnLimit: 24 },
  },
  {
    id: 'story-4', chapter: '第二章・六色燈塔', title: '白妙工坊的學徒',
    opponentName: '工坊學徒・小錬', opponentDeckId: 'STD-WHITE', difficulty: 'normal',
    intro: '白妙工坊的學徒小錬正在修一座小燈塔模型，頭也不抬：「師父說，吹燈的人用的手法像工坊的『逆向點火』。想問更多？先贏我——我只跟贏家說話。」',
    outro: '小錬撓撓頭：「好吧。逆向點火要先有『燈芯之心』，那東西只在黃玉劇場的舊倉庫裡。你去看看吧。」',
    hint: '你多帶 2 點起始儲備核心，開局就能鋪出較大的場面；善用先手優勢壓制白色預組。',
    special: { playerReserveBonus: 2 },
  },
  {
    id: 'story-5', chapter: '第二章・六色燈塔', title: '黃玉劇場的假面',
    opponentName: '劇場假面客・歌留多', opponentDeckId: 'STD-YELLOW', difficulty: 'normal',
    intro: '黃玉劇場今晚演的是《熄燈之夜》，主演歌留多戴著半張假面：「倉庫的鑰匙在我手上。贏了，就借你；輸了，你就留下來演被吹熄的那座燈。」',
    outro: '假面下傳來笑聲，鑰匙拋進你懷裡：「倉庫裡少了一顆燈芯之心，多了一張青樹森的葉子。線索自己會說話。」',
    hint: '回合上限 20 回合。黃色預組節奏不慢，記得留核心給 Flash 應對攻擊步驟。',
    special: { turnLimit: 20 },
  },
  {
    id: 'story-6', chapter: '第三章・吹燈人', title: '青樹森的守林人',
    opponentName: '守林人・蒼梧', opponentDeckId: 'STD-BLUE', difficulty: 'hard',
    intro: '青樹森深處，守林人蒼梧站在最後一座還亮著的燈塔前：「六座燈只剩我這座。吹燈人遲早會來——在那之前，我要確認來的人是敵是友。」',
    outro: '蒼梧望向塔頂：「他要的不是黑暗，是燈芯之心裡封存的『第七色』。集齊六座燈的燈芯，就能打開封印。我們得搶在他前面。」',
    hint: '困難 AI＋藍色預組。你的起始生命 4、對手多 1 點起始儲備，先穩住防守再找反擊點。',
    special: { playerLife: 4, opponentReserveBonus: 1 },
  },
  {
    id: 'story-7', chapter: '第三章・吹燈人', title: '血醒迴廊的回聲',
    opponentName: '迴廊回聲・無名', opponentDeckId: 'ETR-PURPLE', difficulty: 'hard',
    intro: '追著燈芯的氣息，你走進一條沒有出口的迴廊。牆上的影子自己站了起來，用的正是紫燈守夜人的牌組——卻比本人兇狠得多。「回聲」不需要理由，只需要勝負。',
    outro: '影子碎成紫霧，留下一句話：「第七色不是顏色，是所有顏色熄滅後剩下的東西。」迴廊盡頭透出綠光。',
    hint: '對手換成永恆賽預組（需完整卡池載入），含契約卡等進階機制。回合上限 22 回合。',
    special: { turnLimit: 22 },
  },
  {
    id: 'story-8', chapter: '第三章・吹燈人', title: '碧雷原野的疾風',
    opponentName: '原野信使・雷音', opponentDeckId: 'ETR-GREEN', difficulty: 'hard',
    intro: '碧雷原野上，信使雷音騎著風攔下你：「吹燈人剛從這裡經過，往銀零雪原去了。想追上他，先追上我——用對戰的速度。」',
    outro: '雷音喘著氣指向北方：「雪原的燈塔下埋著第一顆燈芯之心。他去挖，你去守。誰先到，誰決定第七色的去向。」',
    hint: '對手起始生命 6。綠色永恆預組展開快，開局手牌不好就果斷防守、等解場機會。',
    special: { opponentLife: 6 },
  },
  {
    id: 'story-9', chapter: '第四章・第七色', title: '銀零雪原的守墓人',
    opponentName: '守墓人・霜華', opponentDeckId: 'ETR-WHITE', difficulty: 'hard',
    intro: '雪原的燈塔下是初代守燈人的墓。守墓人霜華站在墓前，吹燈人的腳印在她身後消失：「他已經下去了。你想下去，先過我這關——守墓人的規矩，活人勿擾。」',
    outro: '霜華側身讓路：「初代守燈人把第七色封起來，不是怕它太強，是怕它太孤單。下去之後，替我看看他到底想要什麼。」',
    hint: '你的起始生命 4、回合上限 20 回合，雙重壓力。白色永恆預組防守厚實，攻擊時機要算準。',
    special: { playerLife: 4, turnLimit: 20 },
  },
  {
    id: 'story-10', chapter: '第四章・第七色', title: '燈芯之心',
    opponentName: '吹燈人・燼', opponentDeckId: 'ETR-RED', difficulty: 'hard',
    intro: '墓室中央，吹燈人燼握著六顆燈芯，第七色的微光在他掌心明滅。「我吹熄六座燈，只為讓它醒來一次。」他轉身面對你，「想阻止我，就用你一路贏下來的東西——你的牌組，來回答。」',
    outro: '燼看著重新亮起的六色燈火，第一次笑了：「原來第七色不是熄滅後的黑暗，是六色一起亮著的樣子。」霧港的清晨，邀請函的署名終於浮現——那是你自己的名字。',
    hint: '最終關：對手生命 7、多 2 點起始儲備、困難 AI＋紅色永恆預組。你多 1 點起始儲備，回合上限 24。把一路學到的都用上。',
    special: { opponentLife: 7, opponentReserveBonus: 2, playerReserveBonus: 1, turnLimit: 24 },
  },
];

// 通關稱號（與 achievements.js 的 story-1/5/10 成就對應，UI 顯示用）。
export const STORY_TITLES = [
  { id: 'story-title-1', icon: '🕯️', title: '點燈人', desc: '通關故事模式第 1 關', target: 1 },
  { id: 'story-title-5', icon: '🏮', title: '六色巡禮者', desc: '通關故事模式 5 關', target: 5 },
  { id: 'story-title-10', icon: '🌈', title: '第七色的見證者', desc: '通關故事模式全部 10 關', target: 10 },
];

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

const stageIds = () => new Set(STORY_STAGES.map((s) => s.id));

export function storyStageById(id) {
  return STORY_STAGES.find((s) => s.id === id) || null;
}

export function storyStageIndex(id) {
  return STORY_STAGES.findIndex((s) => s.id === id);
}

/**
 * 讀通關進度：{ cleared: { [stageId]: { clearedAt, turns, deckName } } }
 * 壞資料/未知關卡 id 直接丟棄，不讓對戰頁爆掉。
 */
export function loadStoryProgress(storage = defaultStorage()) {
  const empty = { cleared: {} };
  if (!storage) return empty;
  try {
    const parsed = JSON.parse(storage.getItem(STORY_PROGRESS_KEY) || 'null');
    if (!parsed || typeof parsed !== 'object' || !parsed.cleared
      || typeof parsed.cleared !== 'object') return empty;
    const valid = stageIds();
    const cleared = {};
    for (const [id, rec] of Object.entries(parsed.cleared)) {
      if (!valid.has(id) || !rec || typeof rec !== 'object') continue;
      cleared[id] = {
        clearedAt: typeof rec.clearedAt === 'string' ? rec.clearedAt : null,
        turns: Number.isFinite(rec.turns) && rec.turns > 0 ? Math.floor(rec.turns) : null,
        deckName: typeof rec.deckName === 'string' && rec.deckName.trim()
          ? rec.deckName.trim().slice(0, 60) : null,
        attempts: Number.isFinite(rec.attempts) && rec.attempts > 0
          ? Math.floor(rec.attempts) : 1,
      };
    }
    return { cleared };
  } catch {
    return empty;
  }
}

function saveStoryProgress(progress, storage) {
  if (!storage) return false;
  try {
    storage.setItem(STORY_PROGRESS_KEY, JSON.stringify(progress));
    return true;
  } catch {
    return false; // 配額滿/隱私模式：進度存不下不影響對局本身
  }
}

/** 已通關關數（成就 storyCleared 指標與稱號判定用）。 */
export function storyClearedCount(progress = loadStoryProgress()) {
  return STORY_STAGES.filter((s) => progress?.cleared?.[s.id]).length;
}

/** 第 index 關是否已解鎖：第 1 關永遠解鎖，其餘要前一關通關。 */
export function isStoryStageUnlocked(stageOrId, progress = loadStoryProgress()) {
  const idx = typeof stageOrId === 'number'
    ? stageOrId
    : typeof stageOrId === 'string'
      ? storyStageIndex(stageOrId)
      : STORY_STAGES.indexOf(stageOrId);
  if (idx < 0) return false;
  if (idx === 0) return true;
  return !!progress?.cleared?.[STORY_STAGES[idx - 1].id];
}

/** 下一個未通關且已解鎖的關卡（全通關回 null）。 */
export function nextStoryStage(progress = loadStoryProgress()) {
  return STORY_STAGES.find((s, i) => !progress?.cleared?.[s.id]
    && isStoryStageUnlocked(i, progress)) || null;
}

/** 已解鎖的故事稱號清單（含 unlocked 旗標）與目前最高稱號。 */
export function storyTitles(progress = loadStoryProgress()) {
  const count = storyClearedCount(progress);
  const titles = STORY_TITLES.map((t) => ({ ...t, unlocked: count >= t.target }));
  const unlocked = titles.filter((t) => t.unlocked);
  return { titles, current: unlocked[unlocked.length - 1] || null, clearedCount: count };
}

/**
 * 記錄一關結果。只在獲勝時寫通關（保留第一次通關時間、累計嘗試次數
 * 需由呼叫端在開打時先 recordStoryAttempt）；落敗不寫入 cleared，
 * 但回傳目前進度供 UI 顯示。回 { progress, firstClear, clearedCount, newTitles }
 * newTitles 為這次新解鎖的稱號（第一次通關且跨過門檻才有）。
 */
export function recordStoryResult(stageId, {
  won = false, turns = null, deckName = null, now = new Date(),
} = {}, storage = defaultStorage()) {
  const progress = loadStoryProgress(storage);
  const beforeTitles = new Set(
    storyTitles(progress).titles.filter((t) => t.unlocked).map((t) => t.id),
  );
  let firstClear = false;
  if (won && storyStageById(stageId)) {
    const prev = progress.cleared[stageId];
    firstClear = !prev;
    progress.cleared[stageId] = {
      clearedAt: prev?.clearedAt
        || (now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date()).toISOString(),
      turns: Number.isFinite(turns) && turns > 0 ? Math.floor(turns) : prev?.turns ?? null,
      deckName: typeof deckName === 'string' && deckName.trim()
        ? deckName.trim().slice(0, 60) : prev?.deckName ?? null,
      attempts: prev?.attempts || 1,
    };
    saveStoryProgress(progress, storage);
  }
  const after = storyTitles(progress);
  return {
    progress,
    firstClear,
    clearedCount: after.clearedCount,
    newTitles: after.titles.filter((t) => t.unlocked && !beforeTitles.has(t.id)),
  };
}

/** 開打時累計嘗試次數（已通關關卡重打也計；未通關先建暫存紀錄會污染
 * cleared 判定，所以只對已通關者累計，未通關回目前次數 1 不寫入）。 */
export function recordStoryAttempt(stageId, storage = defaultStorage()) {
  const progress = loadStoryProgress(storage);
  const rec = progress.cleared[stageId];
  if (!rec) return 1;
  rec.attempts = (rec.attempts || 1) + 1;
  saveStoryProgress(progress, storage);
  return rec.attempts;
}

export function clearStoryProgress(storage = defaultStorage()) {
  if (!storage) return false;
  try {
    storage.removeItem(STORY_PROGRESS_KEY);
    return true;
  } catch {
    return false;
  }
}

/** 特殊條件的白話說明（UI 關卡卡片與開打前提示共用，數字不寫死兩處）。 */
export function storySpecialText(stage) {
  const sp = stage?.special || {};
  const parts = [];
  if (sp.playerLife) parts.push(`你的起始生命 ${sp.playerLife}（一般 5）`);
  if (sp.opponentLife) parts.push(`對手起始生命 ${sp.opponentLife}（一般 5）`);
  if (sp.playerReserveBonus) {
    parts.push(`你的起始儲備核心 ${sp.playerReserveBonus > 0 ? '+' : ''}${sp.playerReserveBonus}`);
  }
  if (sp.opponentReserveBonus) {
    parts.push(`對手起始儲備核心 ${sp.opponentReserveBonus > 0 ? '+' : ''}${sp.opponentReserveBonus}`);
  }
  if (sp.turnLimit) parts.push(`回合上限 ${sp.turnLimit} 回合（雙方合計，超過未獲勝判定落敗）`);
  return parts.length ? parts.join('；') : '一般規則（雙方生命 5）';
}

/**
 * 把已 start() 的 Game 套上關卡特殊條件（比照教學第二章覆寫方式）：
 * 雙方起始生命/儲備核心。回合上限不在這裡判定（見 checkStoryTurnLimit）。
 * 回傳實際套用的條件摘要（測試/UI 確認用）。
 */
export function applyStoryScenario(game, stage) {
  if (!game?.players?.[0] || !game?.players?.[1] || !stage) return null;
  const sp = stage.special || {};
  const clampLife = (v) => Math.min(10, Math.max(1, Math.floor(v)));
  const applied = {};
  if (Number.isFinite(sp.playerLife)) {
    game.players[0].life = clampLife(sp.playerLife);
    applied.playerLife = game.players[0].life;
  }
  if (Number.isFinite(sp.opponentLife)) {
    game.players[1].life = clampLife(sp.opponentLife);
    applied.opponentLife = game.players[1].life;
  }
  if (Number.isFinite(sp.playerReserveBonus)) {
    game.players[0].reserve = Math.max(0, game.players[0].reserve + Math.floor(sp.playerReserveBonus));
    applied.playerReserve = game.players[0].reserve;
  }
  if (Number.isFinite(sp.opponentReserveBonus)) {
    game.players[1].reserve = Math.max(0, game.players[1].reserve + Math.floor(sp.opponentReserveBonus));
    applied.opponentReserve = game.players[1].reserve;
  }
  game.log?.push({
    type: 'story-start', stageId: stage.id, turnLimit: sp.turnLimit || null,
  });
  return applied;
}

/**
 * 回合上限判定：turnNumber（雙方回合合計）超過上限且未分勝負，
 * 判定玩家（index 0）落敗。UI 每次重繪盤面前呼叫；已分勝負或
 * 無上限回 false，觸發判定回 true。理由字串會進重播 log。
 */
export function checkStoryTurnLimit(game, stage) {
  const limit = stage?.special?.turnLimit;
  if (!game || !Number.isFinite(limit) || game.winner !== null) return false;
  if (game.turnNumber <= limit) return false;
  const reason = `故事模式回合上限 ${limit} 回合已到，未能獲勝`;
  if (typeof game._endGame === 'function') game._endGame(1, reason);
  else {
    game.winner = 1;
    game.log?.push({ type: 'game-end', winner: 1, reason });
  }
  return true;
}

/** 故事模式總覽摘要（對戰頁面板標題/進度文字）。 */
export function storySummary(progress = loadStoryProgress()) {
  const clearedCount = storyClearedCount(progress);
  const next = nextStoryStage(progress);
  const { current } = storyTitles(progress);
  return {
    clearedCount,
    total: STORY_STAGES.length,
    nextStage: next,
    currentTitle: current,
    text: clearedCount >= STORY_STAGES.length
      ? `🌈 故事模式全通關（${clearedCount}/${STORY_STAGES.length}）${current ? `・稱號「${current.title}」` : ''}`
      : `📖 故事模式進度 ${clearedCount}/${STORY_STAGES.length}`
        + `${next ? `・下一關：第 ${storyStageIndex(next.id) + 1} 關「${next.title}」` : ''}`
        + `${current ? `・稱號「${current.title}」` : ''}`,
  };
}
