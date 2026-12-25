// 故事模式（批次15 第一部＋批次16 第二部＋批次18 第三部，各 10 關、
// 共 30 關）：原創劇情關卡依序解鎖（第二部第 11 關需先通關第一部
// 第 10 關、第三部第 21 關需先通關第二部第 20 關）、通關記錄存
// localStorage（bs_story_progress_v1），並隨 profile 同步碼雲端備份
// （shared/engine/profileSync.js 的 storyProgress，聯集合併；該層驗
// story-<數字> 與外傳 story-x1~x5 格式且上限 64 關，第三部與外傳
// 沿用同一儲存/同步方式）。
// 劇情與角色皆為本專案原創，不使用官方劇情/角色；對手牌組沿用既有
// 預組（startersData），難度遞增靠 AI 難度＋對手預組（標準→永恆）
// ＋特殊條件。第一部內部已分第一～四章，第二部接續第五～八章、
// 第三部接續第九～十二章，避免章名重複；「部」由 STORY_PARTS 以
// 關卡序號劃分（每部 10 關）。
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
// （story-1/5/10/15/20/25/30），本模組只提供進度與稱號定義供 UI 顯示。
//
// 批次23 外傳挑戰關卡（STORY_SIDE_STAGES，story-x1~x5）：三部之後的
// 特殊勝利條件挑戰，通關正傳 story-30 後依序解鎖，進度沿用同一份
// progress.cleared。批次24 起外傳進度隨同步碼雲端備份（profileSync
// 白名單嚴格接受 story-x1~x5，聯集合併/最佳回合規則同正傳）；舊裝置
// 的舊 profile 沒有外傳紀錄時聯集合併不會洗掉本機外傳，
// replaceStoryProgress 另保留本機外傳紀錄作舊伺服器（白名單未含
// 外傳、寫回缺外傳）的保護。外傳不計入 storyClearedCount，成就/
// 稱號門檻維持正傳 30 關不變。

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
  // ---- 第二部《第八色》（批次16，story-11~20）----
  // 六色燈塔重新點亮後，海霧裡浮現一座不存在的「第八座燈塔」倒影，
  // 被它照到的精靈會逐漸褪色、忘記自己的顏色。吹燈人燼同行贖罪，
  // 一路重訪六色之地，追查倒影的主人「褪色者・灰」與初代守燈人的影子。
  // 難度：11~12 普通 AI＋永恆預組（新章緩衝），13 起困難 AI，特殊條件
  // 逐步加重；對手全用永恆預組（ETR），含第一部未用到的黃/藍。
  {
    id: 'story-11', chapter: '第五章・褪色的海霧', title: '黃玉劇場的新戲',
    opponentName: '劇場假面客・歌留多', opponentDeckId: 'ETR-YELLOW', difficulty: 'normal',
    intro: '六色燈塔全亮的第七天，黃玉劇場上演新戲《第八座燈塔》。歌留多在台上摘下半張假面，台下卻多出一張灰色的臉：「有人把我們的戲，演給霧裡的東西看了。想知道結局，先陪我把這一幕打完。」',
    outro: '灰臉在掌聲中消失，只留一張褪色的戲票。歌留多說：「被那座倒影塔照到的人，會慢慢忘記自己的顏色。青樹森已經開始褪了。」',
    hint: '第二部開局：普通 AI，但對手已是黃色永恆預組（金雲），起始生命 6。先適應永恆預組的展開速度，別急著搶攻。',
    special: { opponentLife: 6 },
  },
  {
    id: 'story-12', chapter: '第五章・褪色的海霧', title: '青樹森的褪色',
    opponentName: '守林人・蒼梧', opponentDeckId: 'ETR-BLUE', difficulty: 'normal',
    intro: '青樹森的葉子一片片變灰，蒼梧守在燈塔下，自己的影子卻比本人淡了一半：「倒影塔每晚往岸邊靠近一點。我需要確認，你的顏色還在不在——用對戰確認。」',
    outro: '蒼梧望著重新泛青的樹梢：「你的顏色還在。去碧雷原野吧，雷音說那裡的風停了，連雷聲都被霧吞掉一半。」',
    hint: '藍色永恆預組（蒼波）登場。你的起始生命只有 4，防守與核心配置要更謹慎，留 Flash 應對攻擊步驟。',
    special: { playerLife: 4 },
  },
  {
    id: 'story-13', chapter: '第六章・倒影燈塔', title: '無風的碧雷原野',
    opponentName: '原野信使・雷音', opponentDeckId: 'ETR-GREEN', difficulty: 'hard',
    intro: '碧雷原野一片死寂，雷音站在靜止的風裡，聲音像隔著一層霧：「風被倒影塔吸走了。我跑不快了——但打牌的速度，還沒輸給任何人。追上我，就告訴你霧的源頭。」',
    outro: '雷音喘著氣，風終於動了一下：「霧從暗紫沼澤來。夜鴞說，他聽見有人在沼澤裡數核心，這次數到八。」',
    hint: '困難 AI 回歸，回合上限 20 回合。綠色永恆預組展開快，拖長局對你不利，場面成形就果斷進攻。',
    special: { turnLimit: 20 },
  },
  {
    id: 'story-14', chapter: '第六章・倒影燈塔', title: '數到八的低語',
    opponentName: '沼澤守夜人・夜鴞', opponentDeckId: 'ETR-PURPLE', difficulty: 'hard',
    intro: '暗紫沼澤的霧比上次更濃，夜鴞坐在燈塔下，數著不存在的核心：「一、二、……七、八。吹燈人數到五停下，褪色者數到八。」他抬起頭，「陪我打一場，讓我確認你不是第八個。」',
    outro: '夜鴞把一枚灰色的燈芯交給你：「這是倒影塔的燈芯，摸起來是涼的。白妙工坊的小錬說，他能驗出這東西的來歷。」',
    hint: '對手多 1 點起始儲備、回合上限 22 回合。紫色永恆預組（含契約卡）後勁強，解場時機要留給關鍵精靈。',
    special: { opponentReserveBonus: 1, turnLimit: 22 },
  },
  {
    id: 'story-15', chapter: '第六章・倒影燈塔', title: '白妙工坊的驗芯',
    opponentName: '工坊學徒・小錬', opponentDeckId: 'ETR-WHITE', difficulty: 'hard',
    intro: '小錬把灰色燈芯放進驗芯爐，爐火變成沒有顏色的白：「這不是燈芯，是『影子的燈芯』——初代守燈人點燈時，影子被留在了塔裡。」他抓起牌組，「想帶走它，先贏我。師父說，危險的東西只交給贏家。」',
    outro: '小錬把影子燈芯封進盒子：「初代守燈人的影子在銀零雪原的墓裡等了一百年。霜華那邊，恐怕已經被霧圍住了。」',
    hint: '你的起始生命 4、對手生命 6，攻守都要算準。白色永恆預組防守厚實，別把攻擊浪費在無效交換上。',
    special: { playerLife: 4, opponentLife: 6 },
  },
  {
    id: 'story-16', chapter: '第七章・灰面', title: '紅雲峽谷的贖罪',
    opponentName: '吹燈人・燼', opponentDeckId: 'ETR-RED', difficulty: 'hard',
    intro: '紅雲峽谷，燼攔在你面前，眼底有一層灰：「霧借了我的臉，在峽谷裡吹熄了巡守的燈。想證明你分得清真假，就先打贏真正的我——不許留手。」',
    outro: '灰色從燼眼底退去。他望向雪原：「影子要的不是黑暗，是『被記得』。初代守燈人封印第七色時，把自己的影子也封了進去。我們去把話說清楚。」',
    hint: '對手多 2 點起始儲備、回合上限 20 回合，開局壓力最大的一關。手牌不順就先防守，等對手核心耗在鋪場上再反擊。',
    special: { opponentReserveBonus: 2, turnLimit: 20 },
  },
  {
    id: 'story-17', chapter: '第七章・灰面', title: '灰面的邀請函',
    opponentName: '灰面・歌留多的影子', opponentDeckId: 'ETR-YELLOW', difficulty: 'hard',
    intro: '霧港的碼頭邊，你收到第二封邀請函，署名是一張灰色的臉。歌留多的影子站在燈下，笑聲和本人一模一樣：「第一封邀請函是你寫給自己的。第八座燈塔的邀請函，是我寫的。來，或者褪色。」',
    outro: '灰面碎成霧，邀請函背面浮出一行字：「第八色，是所有顏色被忘記之後，剩下的顏色。」海面上，倒影塔的輪廓第一次清晰起來。',
    hint: '你的起始儲備核心 -1、對手生命 6，資源戰。開局精打細算，每一點核心都要花在能站住場面的精靈上。',
    special: { playerReserveBonus: -1, opponentLife: 6 },
  },
  {
    id: 'story-18', chapter: '第七章・灰面', title: '蒼波的倒影',
    opponentName: '倒影守林人・蒼梧之影', opponentDeckId: 'ETR-BLUE', difficulty: 'hard',
    intro: '倒影塔的階梯由海水凝成，每一階都映著你的臉。蒼梧的影子守在塔門前，顏色淡得幾乎透明：「守林人守的是樹，我守的是『被忘記的樹』。想進塔，先證明你的顏色不會被水洗掉。」',
    outro: '影子退開，塔門打開，裡面沒有燈，只有一面面鏡子。「褪色者・灰在塔頂，」影子說，「他數核心，數到八，就會把第八色放出來。」',
    hint: '你的起始生命只有 3，但多 2 點起始儲備：用資源換速度，開局鋪滿場面搶節奏，別讓藍色永恆預組拖進後期。',
    special: { playerLife: 3, playerReserveBonus: 2 },
  },
  {
    id: 'story-19', chapter: '第八章・第八色', title: '褪色者・灰',
    opponentName: '褪色者・灰', opponentDeckId: 'ETR-PURPLE', difficulty: 'hard',
    intro: '塔頂的鏡子裡，灰色的身影正在數核心：「六座燈、第七色、第八個……就是你。」褪色者・灰轉過身，臉上是所有被忘記的人的五官，「我不是要熄滅顏色，我是要讓所有人，記得被忘記的顏色。」',
    outro: '灰的身影淡了一層，鏡子後傳來初代守燈人的聲音：「他是我的影子。封印第七色那天，我怕孤單，把影子留下來陪它——是我先忘記了他。」',
    hint: '對手生命 7、多 1 點起始儲備、回合上限 20 回合。紫色永恆預組的契約展開成形前，盡量壓低對手生命。',
    special: { opponentLife: 7, opponentReserveBonus: 1, turnLimit: 20 },
  },
  {
    id: 'story-20', chapter: '第八章・第八色', title: '第八座燈塔',
    opponentName: '初代守燈人的影子・無明', opponentDeckId: 'ETR-RED', difficulty: 'hard',
    intro: '鏡子碎裂，初代守燈人的影子・無明握著影子燈芯站在塔頂，六色燈火在他身後明滅。「我守了一百年的燈，卻沒有一座燈是為我亮的。」他舉起牌組，「想點亮第八座塔，就用你一路記住的所有顏色，來回答。」',
    outro: '第八座燈塔亮起灰白色的光——那不是褪色，是所有顏色被記住之後，沉澱下來的顏色。無明看著自己的影子第一次有了輪廓，輕聲說：「原來第八色，是『被記得』。」霧港的清晨，兩封邀請函並排放在碼頭上，署名都是你。',
    hint: '最終關：對手生命 8、多 2 點起始儲備、困難 AI＋紅色永恆預組；你的生命 4、多 1 點起始儲備，回合上限 26。把兩部學到的都用上。',
    special: { playerLife: 4, opponentLife: 8, opponentReserveBonus: 2, playerReserveBonus: 1, turnLimit: 26 },
  },
  // ---- 第三部《第九色》（批次18，story-21~30）----
  // 第八座燈塔亮起後，被記住的顏色沉進海底，化作一座只在退潮時
  // 出現的「潮汐圖書館」：每一種顏色、每一個名字都被潮水寫成一頁。
  // 但最近，書頁上的名字開始被逐一借走——借名的人沒有自己的名字，
  // 只能披著別人的顏色行走。燼與無明同行，追查「未名者」與第九色：
  // 那不是第八色之後的另一種顏色，而是還沒有被命名、屬於未來的顏色。
  // 難度：全關困難 AI＋永恆預組，特殊條件由單一壓力逐步疊加，
  // 最終關嚴於第二部最終關（無起始儲備加成、回合上限更短）。
  {
    id: 'story-21', chapter: '第九章・未名的潮汐', title: '退潮時的圖書館',
    opponentName: '原野信使・雷音', opponentDeckId: 'ETR-GREEN', difficulty: 'hard',
    intro: '第八座燈塔亮起的第三十天，碧雷原野的風帶來鹹味，雷音站在退潮露出的石階前，腳下是一座沉在海底的圖書館：「潮水每晚把顏色寫成書頁。今早，我的名字那一頁被撕走了——先打一場，確認站在我面前的是你，不是借了我名字的東西。」',
    outro: '石階盡頭的大門緩緩開啟，門楣上刻著八種顏色的名字，第九格是空白的。雷音低聲說：「借名的人往黃玉劇場去了。那裡的人，最擅長戴別人的臉。」',
    hint: '第三部開局即困難 AI＋綠色永恆預組，對手起始生命 6。先穩住場面，別被快速展開牽著走。',
    special: { opponentLife: 6 },
  },
  {
    id: 'story-22', chapter: '第九章・未名的潮汐', title: '借來的假面',
    opponentName: '劇場假面客・歌留多', opponentDeckId: 'ETR-YELLOW', difficulty: 'hard',
    intro: '黃玉劇場今晚演《借名之人》，歌留多戴著一張寫滿名字的假面，台詞卻一句也想不起來：「我的名字被借走了，連戲都演不下去。贏了我，我就把後台那面『名字牆』給你看——上面少了誰，一目了然。」',
    outro: '名字牆上，六色守燈人的名字都在，唯獨你的名字只剩一半。歌留多摘下假面：「借名者借走一半，是在等你自己把另一半送過去。青樹森的蒼梧，昨晚也夢見自己的名字變淡了。」',
    hint: '你的起始生命只有 4。黃色永恆預組節奏快，防守時保留 Flash 應對攻擊步驟，別貪鋪場。',
    special: { playerLife: 4 },
  },
  {
    id: 'story-23', chapter: '第十章・借名之人', title: '名字變淡的森林',
    opponentName: '守林人・蒼梧', opponentDeckId: 'ETR-BLUE', difficulty: 'hard',
    intro: '青樹森的樹幹上，蒼梧親手刻的名字正一筆一筆變淡。他站在第八座燈塔的光暈邊緣：「被記住的顏色不會褪，但名字會被借。想進潮汐圖書館的深處，先證明你的名字還喊得動你——用對戰喊。」',
    outro: '蒼梧把一片刻著你名字的樹皮交給你：「帶著它，潮水就認得你。白妙工坊的小錬說，他驗出了借名者留下的墨——那墨是用沒有顏色的水調的。」',
    hint: '回合上限 20 回合。藍色永恆預組擅長拖長局，場面成形就果斷進攻，別被拖到上限。',
    special: { turnLimit: 20 },
  },
  {
    id: 'story-24', chapter: '第十章・借名之人', title: '無色之墨',
    opponentName: '工坊學徒・小錬', opponentDeckId: 'ETR-WHITE', difficulty: 'hard',
    intro: '小錬把一滴無色之墨滴進驗芯爐，爐火燒出一行字：『借名者，未名者也。』他抓起牌組，難得嚴肅：「師父說，沒有名字的人借名字，是想被叫一次。想帶走這瓶墨去對質，先贏我——危險的東西只交給贏家，老規矩。」',
    outro: '小錬把墨瓶封好：「未名者住在塔下之海，圖書館的最深處。去之前先過暗紫沼澤——夜鴞說，他昨晚聽見有人在數名字，數到你的就停了。」',
    hint: '對手多 1 點起始儲備、回合上限 22 回合。白色永恆預組防守厚實，攻擊時機要算準，別浪費在無效交換。',
    special: { opponentReserveBonus: 1, turnLimit: 22 },
  },
  {
    id: 'story-25', chapter: '第十章・借名之人', title: '數名字的低語',
    opponentName: '沼澤守夜人・夜鴞', opponentDeckId: 'ETR-PURPLE', difficulty: 'hard',
    intro: '暗紫沼澤的霧裡，夜鴞坐在燈塔下，數著潮水送來的名字：「阿嵐、緋音、蒼梧……數到你，霧就自己停了。」他抬起頭，「吹燈人數核心，褪色者數顏色，未名者數名字。陪我打一場，讓我確認你的名字還在你身上。」',
    outro: '夜鴞把一枚寫著你名字的貝殼交給你：「潮汐圖書館認名字不認臉。紅雲峽谷的燼在等你——他的名字，是第一個被借走的。」',
    hint: '你的起始生命 4、對手生命 6。紫色永恆預組後勁強，解場時機留給關鍵精靈，攻守都要算準。',
    special: { playerLife: 4, opponentLife: 6 },
  },
  {
    id: 'story-26', chapter: '第十一章・塔下之海', title: '沒有名字的吹燈人',
    opponentName: '吹燈人・燼', opponentDeckId: 'ETR-RED', difficulty: 'hard',
    intro: '紅雲峽谷，燼站在風裡，影子卻沒有跟上來：「我的名字被借走了，現在連影子都不認我。未名者說，只要我把你的名字交出去，就還我。」他舉起牌組，眼底沒有灰，只有倔強，「我拒絕了。想確認我還是我，就打贏我——不許留手，老規矩。」',
    outro: '燼的影子慢慢回到腳邊。他望向海的方向：「未名者不是要偷名字，是想知道『被叫名字』是什麼感覺。無明在銀零雪原等我們，他說塔下之海的門，只為有名字的人開。」',
    hint: '對手多 2 點起始儲備、回合上限 20 回合，開局壓力極大。手牌不順先防守，等對手核心耗在鋪場上再反擊。',
    special: { opponentReserveBonus: 2, turnLimit: 20 },
  },
  {
    id: 'story-27', chapter: '第十一章・塔下之海', title: '無明的門',
    opponentName: '初代守燈人的影子・無明', opponentDeckId: 'ETR-BLUE', difficulty: 'hard',
    intro: '銀零雪原的墓前，無明站在第八座燈塔的灰白光裡，自己的名字第一次刻在墓碑旁：「我被記住之後，才發現圖書館最深處還有一頁空白——那是未名者的頁，寫了一百年，一個字也沒有。」他舉起牌組，「想開塔下之海的門，先證明你的名字經得起潮水沖。」',
    outro: '墓碑旁的雪化開，露出通往海底的階梯。無明說：「第九色不在塔上，在所有名字被寫完之後，還剩下的那一頁。霜華守著階梯的最後一段。」',
    hint: '你的起始儲備核心 -1、對手生命 7，資源戰。開局精打細算，每一點核心都要花在能站住場面的精靈上。',
    special: { playerReserveBonus: -1, opponentLife: 7 },
  },
  {
    id: 'story-28', chapter: '第十一章・塔下之海', title: '守階人的規矩',
    opponentName: '守墓人・霜華', opponentDeckId: 'ETR-WHITE', difficulty: 'hard',
    intro: '海底階梯的盡頭，霜華站在潮汐圖書館的正門前，門上掛著所有被借走的名字：「守墓人的規矩，活人勿擾；守階人的規矩，沒有名字的人勿擾。」她看著你，「你的名字只剩一半。想進去，先贏我，證明那一半還夠重。」',
    outro: '霜華側身讓路，門上的名字一片片亮起：「未名者在最深處的空白頁前等你。他借走的名字都在這裡——他從來沒有用過任何一個，只是每天讀一遍。」',
    hint: '你的起始生命只有 3，但多 2 點起始儲備；對手也多 1 點。用資源換速度，開局鋪滿場面搶節奏。',
    special: { playerLife: 3, playerReserveBonus: 2, opponentReserveBonus: 1 },
  },
  {
    id: 'story-29', chapter: '第十二章・第九色', title: '空白頁前的灰',
    opponentName: '褪色者・灰', opponentDeckId: 'ETR-PURPLE', difficulty: 'hard',
    intro: '圖書館最深處，灰坐在空白頁前，身邊堆著借來的名字，一個也沒戴上：「我曾經是被忘記的顏色，現在我守著還沒有名字的顏色。」他抬起頭，臉上是所有被記住的人的五官，「未名者就在這一頁裡。想見他，先回答我——沒有名字的東西，值得被記住嗎？用對戰回答。」',
    outro: '灰把空白頁推向你，頁面深處傳來一個聲音，輕得像潮水退去：「我借了那麼多名字，只是想聽一次，有人叫的是我。」頁面開始浮現第九種顏色的微光。',
    hint: '對手生命 8、多 1 點起始儲備、回合上限 20 回合。紫色永恆預組契約展開成形前，盡量壓低對手生命。',
    special: { opponentLife: 8, opponentReserveBonus: 1, turnLimit: 20 },
  },
  {
    id: 'story-30', chapter: '第十二章・第九色', title: '第九色',
    opponentName: '未名者・空白頁', opponentDeckId: 'ETR-RED', difficulty: 'hard',
    intro: '空白頁翻開，未名者站在第九種顏色的微光裡，披著你被借走的那一半名字：「六色是燈塔，第七色是六色一起亮著的樣子，第八色是被記得。」他舉起牌組，「那第九色呢？想替我命名，就先用你一路走來的所有名字，來回答。」',
    outro: '第九座燈塔在潮汐圖書館的屋頂亮起，顏色無法形容——因為它還沒有名字，正等著未來的人去命名。未名者把借走的名字一片片還回去，輕聲說：「原來第九色，是『還沒被命名，所以誰都能成為的顏色』。」霧港的清晨，第三封邀請函放在碼頭上，署名欄是空白的，等你寫下。',
    hint: '最終關：對手生命 8、多 2 點起始儲備、困難 AI＋紅色永恆預組；你的生命 4、沒有起始儲備加成，回合上限 24（嚴於第二部最終關）。把三部學到的都用上。',
    special: { playerLife: 4, opponentLife: 8, opponentReserveBonus: 2, turnLimit: 24 },
  },
];

// ---- 外傳挑戰關卡（批次23，story-x1~x5）----
// 第九座燈塔亮起之後的日常外傳：守燈人們各自出一道「贏法」的題目，
// 每關除打贏之外還要達成 goal 特殊勝利條件才算通關（只贏沒達成
// 不記錄，見 recordStorySideResult）。goal 形狀（type 五種各一關）：
//   { type: 'minLife', value }        獲勝且剩餘生命 >= value
//   { type: 'maxTurns', value }       在 value 回合內（雙方合計）獲勝
//   { type: 'noLifeLoss' }            無傷獲勝（剩餘生命 >= 起始生命）
//   { type: 'deckOut' }               以對手牌庫抽乾（deck-out）獲勝
//   { type: 'lowLifeComeback', value } 以剩餘生命 <= value（絕境）獲勝
// goalText 為白話說明（UI 直接顯示）；判定見 evaluateStorySideGoal。
// 解鎖：x1 需通關正傳 story-30，之後依序（見 isStorySideUnlocked）。
export const STORY_SIDE_STAGES = [
  {
    id: 'story-x1', chapter: '外傳一・留一盞燈', title: '留一盞燈給自己',
    opponentName: '霧港領航員・阿嵐', opponentDeckId: 'ETR-GREEN', difficulty: 'hard',
    intro: '第九座燈塔亮起後的第一個清晨，阿嵐在碼頭邊等你，手裡是當年那封邀請函：「三部故事都走完了，現在考你贏法。守燈人不能把自己燒光——這一場，贏的時候至少留 3 格生命給自己，證明你還走得回霧港。」',
    outro: '阿嵐把邀請函折成紙船放進海裡：「留得住自己的人，才守得住燈。下一道題在黃玉劇場，歌留多說她那齣戲不等人。」',
    hint: '特殊勝利條件：獲勝且剩餘生命至少 3。對手是綠色永恆預組、生命 6；別用生命換場面，防守與解場優先，血量見底就先穩住再反擊。',
    special: { opponentLife: 6 },
    goal: { type: 'minLife', value: 3 },
    goalText: '獲勝，且你的剩餘生命至少 3 格',
  },
  {
    id: 'story-x2', chapter: '外傳二・不等的戲', title: '潮汐退去之前',
    opponentName: '劇場假面客・歌留多', opponentDeckId: 'ETR-YELLOW', difficulty: 'hard',
    intro: '黃玉劇場的新戲只演退潮的那一小段時間，歌留多戴著半張假面站在台口：「潮水一漲，戲就散了。我的題目很簡單——在 14 回合之內贏我。慢吞吞的守燈人，可是追不上潮汐的。」',
    outro: '假面下傳來笑聲，潮水正好漫過劇場的台階：「夠快。雪原的霜華聽說了，她的題目跟你正好相反——她要你一滴血都不流。」',
    hint: '特殊勝利條件：14 回合內（雙方回合合計）獲勝。你多 2 點起始儲備核心，開局就鋪滿場面搶攻，別留核心打防守戰；拖過回合數就算贏也不算通關。',
    special: { playerReserveBonus: 2 },
    goal: { type: 'maxTurns', value: 14 },
    goalText: '在 14 回合內（雙方回合合計）獲勝',
  },
  {
    id: 'story-x3', chapter: '外傳三・無傷的雪', title: '雪原上不留腳印',
    opponentName: '守墓人・霜華', opponentDeckId: 'ETR-WHITE', difficulty: 'hard',
    intro: '銀零雪原下了整夜的雪，霜華站在墓前，腳邊的雪面沒有一絲腳印：「守墓人的規矩是活人勿擾，外傳的規矩是我定的——這一場，不許掉任何一格生命。雪原上不留腳印的人，才配守這裡的燈。」',
    outro: '霜華望著依舊平整的雪面，難得放軟了聲音：「無傷而退，很好。潮汐圖書館的司書澪在等你，她的題目要你把一整座圖書館讀完。」',
    hint: '特殊勝利條件：無傷獲勝（剩餘生命不低於起始生命 5）。你多 1 點起始儲備；每一波攻擊都要攔下或用 Flash 處理，寧可慢攻也不要漏傷。',
    special: { playerReserveBonus: 1 },
    goal: { type: 'noLifeLoss' },
    goalText: '無傷獲勝（你的生命一格都不能掉）',
  },
  {
    id: 'story-x4', chapter: '外傳四・讀完圖書館', title: '最後一頁',
    opponentName: '潮汐圖書館司書・澪', opponentDeckId: 'ETR-BLUE', difficulty: 'hard',
    intro: '退潮時的潮汐圖書館裡，司書澪抱著一疊還沒編目的書頁：「每一種顏色、每一個名字都寫在這裡。我的題目是——不要打我的生命，把我的牌庫讀到最後一頁。讀完的人，才有資格在空白頁上寫字。」',
    outro: '最後一張牌翻開，澪把空白頁推到你面前：「讀完的人，寫下的字才有重量。最後一道題在紅雲峽谷，燼說，那是他欠你的。」',
    hint: '特殊勝利條件：以對手牌庫抽乾（deck-out）獲勝，打生命歸零不算。你的生命 6、對手生命 8；用破棄牌庫的效果與拖長局消耗對手 40 張牌庫，自己先求活下來。',
    special: { playerLife: 6, opponentLife: 8 },
    goal: { type: 'deckOut' },
    goalText: '以對手牌庫抽乾（deck-out）的方式獲勝',
  },
  {
    id: 'story-x5', chapter: '外傳五・絕境的燈', title: '最後一格生命',
    opponentName: '吹燈人・燼', opponentDeckId: 'ETR-RED', difficulty: 'hard',
    intro: '紅雲峽谷的風裡，燼握著當年吹熄六座燈的那口氣：「最後一道題是我出的。當年我站在熄滅的燈前，以為只剩黑暗——這一場，你要在只剩 1 格生命的絕境裡贏我。燈快滅的時候還亮著的，才叫守燈人。」',
    outro: '燼看著你僅剩的那一格生命，第一次把吹燈的氣息收了回去：「絕境裡亮著的燈，比九座燈塔都亮。外傳到此為止——接下來的故事，等你自己命名。」',
    hint: '特殊勝利條件：以剩餘生命 1 獲勝。你的起始生命 3、多 2 點起始儲備，對手生命 7；要先承受傷害降到 1 格再反殺，太早贏或多掉一格都不算通關，節奏要算準。',
    special: { playerLife: 3, playerReserveBonus: 2, opponentLife: 7 },
    goal: { type: 'lowLifeComeback', value: 1 },
    goalText: '以剩餘生命 1 格的絕境狀態獲勝',
  },
];

// 故事分部（UI 分組顯示用）：第一部 story-1~10《六色燈塔》、
// 第二部 story-11~20《第八色》、第三部 story-21~30《第九色》；
// 後一部需通關前一部（依序解鎖保證）。unlockHint 為鎖定時 UI 提示。
export const STORY_PARTS = [
  { id: 'part-1', label: '第一部《六色燈塔》', shortLabel: '第一部', startIndex: 0, endIndex: 9, unlockHint: null,
    env: 'standard', envLabel: '標準環境', envText: '對手以標準預組為主，先熟悉六色基本功' },
  { id: 'part-2', label: '第二部《第八色》', shortLabel: '第二部', startIndex: 10, endIndex: 19, unlockHint: '通關第一部後解鎖',
    env: 'eternal', envLabel: '永恆環境', envText: '對手改用永恆預組，卡池全開、節奏更快' },
  { id: 'part-3', label: '第三部《第九色》', shortLabel: '第三部', startIndex: 20, endIndex: 29, unlockHint: '通關第二部後解鎖',
    env: 'eternal-hard', envLabel: '永恆・高壓環境', envText: '永恆預組＋特殊條件遞增，考驗完整構築' },
];
export const STORY_SIDE_ENV = { env: 'eternal-goal', envLabel: '永恆・特殊勝利環境', envText: '每關另有特殊勝利條件，只贏不算通關' };

/** 篇章分組（批次95）：正傳依 chapter 欄位分章，附環境與通關數。 */
export function storyChapterGroups(progress = loadStoryProgress()) {
  const groups = [];
  for (const part of STORY_PARTS) {
    const stages = STORY_STAGES.slice(part.startIndex, part.endIndex + 1);
    let cur = null;
    for (const st of stages) {
      if (!cur || cur.chapter !== st.chapter) {
        cur = { chapter: st.chapter, partId: part.id, envLabel: part.envLabel, stages: [], clearedCount: 0 };
        groups.push(cur);
      }
      cur.stages.push(st);
      if (progress?.cleared?.[st.id]) cur.clearedCount++;
    }
  }
  return groups.map((g) => ({ ...g, total: g.stages.length, completed: g.clearedCount >= g.stages.length }));
}

// 通關稱號（與 achievements.js 的 story-1/5/10/15/20/25/30 成就對應，
// UI 顯示用；結局稱號為 30 關「第九色的命名者」）。
export const STORY_TITLES = [
  { id: 'story-title-1', icon: '🕯️', title: '點燈人', desc: '通關故事模式第 1 關', target: 1 },
  { id: 'story-title-5', icon: '🏮', title: '六色巡禮者', desc: '通關故事模式 5 關', target: 5 },
  { id: 'story-title-10', icon: '🌈', title: '第七色的見證者', desc: '通關故事模式第一部 10 關', target: 10 },
  { id: 'story-title-15', icon: '🧭', title: '霧海領航者', desc: '通關故事模式 15 關', target: 15 },
  { id: 'story-title-20', icon: '🌌', title: '第八色的守燈人', desc: '通關故事模式第二部 20 關', target: 20 },
  { id: 'story-title-25', icon: '📚', title: '潮汐圖書館的讀者', desc: '通關故事模式 25 關', target: 25 },
  { id: 'story-title-30', icon: '✒️', title: '第九色的命名者', desc: '通關故事模式全部 30 關', target: 30 },
];

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

// 本機進度接受的關卡 id：正傳 30 關＋外傳 5 關（兩者都隨同步碼
// 雲端備份，見檔頭；雲端寫回保留本機外傳紀錄見 replaceStoryProgress）。
const stageIds = () => new Set(
  [...STORY_STAGES, ...STORY_SIDE_STAGES].map((s) => s.id),
);

/** 正傳關卡查詢（不含外傳；recordStoryResult 只認正傳，避免繞過外傳 goal）。 */
function mainStoryStageById(id) {
  return STORY_STAGES.find((s) => s.id === id) || null;
}

/** 外傳關卡查詢（story-x1~x5，找不到回 null）。 */
export function storySideStageById(id) {
  return STORY_SIDE_STAGES.find((s) => s.id === id) || null;
}

/**
 * 關卡查詢（正傳＋外傳都查得到）：playUI 取關卡套 special/回合上限
 * 時不必分正傳外傳。注意記錄通關請分流：正傳用 recordStoryResult、
 * 外傳用 recordStorySideResult（需 won 且達成 goal）。
 */
export function storyStageById(id) {
  return mainStoryStageById(id) || storySideStageById(id);
}

/** storyStageById 的別名（語意上明示含外傳，供新接線處使用）。 */
export const allStoryStageById = storyStageById;

/** 正傳序號（0~29；外傳/未知 id 回 -1，成就與分部計算只看正傳）。 */
export function storyStageIndex(id) {
  return STORY_STAGES.findIndex((s) => s.id === id);
}

/** 外傳序號（0~4；正傳/未知 id 回 -1）。 */
export function storySideStageIndex(id) {
  return STORY_SIDE_STAGES.findIndex((s) => s.id === id);
}

/** 關卡所屬分部（STORY_PARTS 項目，找不到回 null）。 */
export function storyPartOf(stageOrId) {
  const idx = typeof stageOrId === 'number'
    ? stageOrId
    : typeof stageOrId === 'string'
      ? storyStageIndex(stageOrId)
      : STORY_STAGES.indexOf(stageOrId);
  return STORY_PARTS.find((p) => idx >= p.startIndex && idx <= p.endIndex) || null;
}

/**
 * 各分部進度：[{ ...part, stages, clearedCount, total, completed, unlocked }]
 * 後一部 unlocked＝前一部全通關（該部第一關依序解鎖的等價條件）。
 */
export function storyPartProgress(progress = loadStoryProgress()) {
  return STORY_PARTS.map((part, i) => {
    const stages = STORY_STAGES.slice(part.startIndex, part.endIndex + 1);
    const clearedCount = stages.filter((s) => progress?.cleared?.[s.id]).length;
    return {
      ...part,
      stages,
      clearedCount,
      total: stages.length,
      completed: clearedCount >= stages.length,
      unlocked: i === 0 || isStoryStageUnlocked(part.startIndex, progress),
    };
  });
}

/**
 * 清理一份通關進度（本機讀取與雲端合併寫回共用）：
 * { cleared: { [stageId]: { clearedAt, turns, deckName, attempts, updatedAt } },
 *   updatedAt }
 * turns 為該關最佳（最少）通關回合；clearedAt 為首次通關時間（ISO）；
 * updatedAt 為紀錄最後更新時間（ms epoch，雲端合併判定用，舊資料沒有
 * 則以 clearedAt 推導、再沒有為 0）。壞資料/未知關卡 id 直接丟棄，
 * 不讓對戰頁爆掉。純函式，不碰 storage。
 */
export function cleanStoryProgress(raw) {
  const empty = { cleared: {}, updatedAt: 0 };
  if (!raw || typeof raw !== 'object' || !raw.cleared
    || typeof raw.cleared !== 'object' || Array.isArray(raw.cleared)) return empty;
  const valid = stageIds();
  const cleared = {};
  let updatedAt = Number.isFinite(raw.updatedAt) && raw.updatedAt > 0
    ? Math.floor(raw.updatedAt) : 0;
  for (const [id, rec] of Object.entries(raw.cleared)) {
    if (!valid.has(id) || !rec || typeof rec !== 'object') continue;
    const clearedAt = typeof rec.clearedAt === 'string'
      && !Number.isNaN(Date.parse(rec.clearedAt))
      ? new Date(Date.parse(rec.clearedAt)).toISOString() : null;
    const recUpdatedAt = Number.isFinite(rec.updatedAt) && rec.updatedAt > 0
      ? Math.floor(rec.updatedAt)
      : (clearedAt ? Date.parse(clearedAt) : 0);
    cleared[id] = {
      clearedAt,
      turns: Number.isFinite(rec.turns) && rec.turns > 0
        ? Math.min(999, Math.floor(rec.turns)) : null,
      deckName: typeof rec.deckName === 'string' && rec.deckName.trim()
        ? rec.deckName.trim().slice(0, 60) : null,
      attempts: Number.isFinite(rec.attempts) && rec.attempts > 0
        ? Math.min(9999, Math.floor(rec.attempts)) : 1,
      updatedAt: recUpdatedAt,
    };
    updatedAt = Math.max(updatedAt, recUpdatedAt);
  }
  return { cleared, updatedAt };
}

/** 讀通關進度（形狀見 cleanStoryProgress）。 */
export function loadStoryProgress(storage = defaultStorage()) {
  if (!storage) return { cleared: {}, updatedAt: 0 };
  try {
    return cleanStoryProgress(JSON.parse(storage.getItem(STORY_PROGRESS_KEY) || 'null'));
  } catch {
    return { cleared: {}, updatedAt: 0 };
  }
}

/**
 * 整包取代本機進度（雲端合併結果寫回用，見 profile.js mergeRemoteProfile）。
 * 批次24 起外傳進度也同步雲端，正常情況下傳入的合併結果已含外傳
 * 聯集（舊 profile 無外傳紀錄時聯集天然保留本機那份）。寫回時仍
 * 保留本機既有外傳紀錄作保護（傳入值若有外傳紀錄則以傳入值為準，
 * 即合併後的最佳紀錄）：若對方是批次24 前的舊伺服器，白名單會把
 * 外傳剝掉、寫回缺外傳，也不洗掉本機外傳通關。正傳行為不變。
 */
export function replaceStoryProgress(progress, storage = defaultStorage()) {
  const cleaned = cleanStoryProgress(progress);
  const local = loadStoryProgress(storage);
  for (const stage of STORY_SIDE_STAGES) {
    if (!cleaned.cleared[stage.id] && local.cleared[stage.id]) {
      cleaned.cleared[stage.id] = local.cleared[stage.id];
      cleaned.updatedAt = Math.max(cleaned.updatedAt || 0,
        local.cleared[stage.id].updatedAt || 0);
    }
  }
  saveStoryProgress(cleaned, storage);
  return cleaned;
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

/** 正傳已通關關數（成就 storyCleared 指標與稱號判定用；外傳雖同步
 * 雲端，仍不計入此數，成就口徑維持正傳 30 關）。 */
export function storyClearedCount(progress = loadStoryProgress()) {
  return STORY_STAGES.filter((s) => progress?.cleared?.[s.id]).length;
}

/**
 * 第 index 關是否已解鎖：第 1 關永遠解鎖，其餘要前一關通關。
 * 傳入外傳 id/關卡物件時改走外傳解鎖規則（isStorySideUnlocked），
 * UI 列表渲染不必先分流；數字一律視為正傳序號。
 */
export function isStoryStageUnlocked(stageOrId, progress = loadStoryProgress()) {
  if (typeof stageOrId === 'string' && storySideStageById(stageOrId)) {
    return isStorySideUnlocked(stageOrId, progress);
  }
  if (stageOrId && typeof stageOrId === 'object'
    && STORY_SIDE_STAGES.includes(stageOrId)) {
    return isStorySideUnlocked(stageOrId, progress);
  }
  const idx = typeof stageOrId === 'number'
    ? stageOrId
    : typeof stageOrId === 'string'
      ? storyStageIndex(stageOrId)
      : STORY_STAGES.indexOf(stageOrId);
  if (idx < 0) return false;
  if (idx === 0) return true;
  return !!progress?.cleared?.[STORY_STAGES[idx - 1].id];
}

/**
 * 外傳關卡是否已解鎖：x1 需通關正傳 story-30，之後依序
 * （x2 需 x1 通關，依此類推）。stageOrId 可傳 id、關卡物件，
 * 或外傳序號數字 0~4。未知關卡回 false。
 */
export function isStorySideUnlocked(stageOrId, progress = loadStoryProgress()) {
  const idx = typeof stageOrId === 'number'
    ? stageOrId
    : typeof stageOrId === 'string'
      ? storySideStageIndex(stageOrId)
      : STORY_SIDE_STAGES.indexOf(stageOrId);
  if (idx < 0 || idx >= STORY_SIDE_STAGES.length) return false;
  if (idx === 0) return !!progress?.cleared?.['story-30'];
  return !!progress?.cleared?.[STORY_SIDE_STAGES[idx - 1].id];
}

/** 外傳已通關關數（不計入 storyClearedCount/成就門檻）。 */
export function storySideClearedCount(progress = loadStoryProgress()) {
  return STORY_SIDE_STAGES.filter((s) => progress?.cleared?.[s.id]).length;
}

/**
 * 外傳總覽：{ stages, clearedCount, total, unlocked, unlockedCount,
 * completed, nextStage }。unlocked＝外傳區是否已開啟（story-30 通關）；
 * stages 為 STORY_SIDE_STAGES 原始定義（每關解鎖/通關狀態用
 * isStorySideUnlocked 與 progress.cleared[id] 查，同 storyPartProgress 慣例）。
 */
export function storySideProgress(progress = loadStoryProgress()) {
  const clearedCount = storySideClearedCount(progress);
  const unlockedCount = STORY_SIDE_STAGES
    .filter((s) => isStorySideUnlocked(s, progress)).length;
  return {
    stages: STORY_SIDE_STAGES,
    clearedCount,
    total: STORY_SIDE_STAGES.length,
    unlocked: isStorySideUnlocked(0, progress),
    unlockedCount,
    completed: clearedCount >= STORY_SIDE_STAGES.length,
    nextStage: STORY_SIDE_STAGES.find((s) => !progress?.cleared?.[s.id]
      && isStorySideUnlocked(s, progress)) || null,
  };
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

// 通關寫入共用邏輯（正傳/外傳同一份紀錄形狀）：保留第一次通關時間、
// turns 取歷來最少、deckName 跟著最佳那場走（平手或無回合資料時更新
// 為本次），與雲端合併取優規則一致。回 firstClear（是否首次通關）。
function writeStoryClear(progress, stageId, { turns, deckName, now }, storage) {
  const prev = progress.cleared[stageId];
  const when = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const thisTurns = Number.isFinite(turns) && turns > 0 ? Math.floor(turns) : null;
  const isBest = thisTurns !== null && (prev?.turns == null || thisTurns <= prev.turns);
  progress.cleared[stageId] = {
    clearedAt: prev?.clearedAt || when.toISOString(),
    turns: isBest ? thisTurns : prev?.turns ?? thisTurns,
    deckName: isBest || !prev?.deckName
      ? (typeof deckName === 'string' && deckName.trim()
        ? deckName.trim().slice(0, 60) : prev?.deckName ?? null)
      : prev.deckName,
    attempts: prev?.attempts || 1,
    updatedAt: when.getTime(),
  };
  progress.updatedAt = Math.max(progress.updatedAt || 0, when.getTime());
  saveStoryProgress(progress, storage);
  return !prev;
}

/**
 * 記錄一關結果。只在獲勝時寫通關（保留第一次通關時間、累計嘗試次數
 * 需由呼叫端在開打時先 recordStoryAttempt）；落敗不寫入 cleared，
 * 但回傳目前進度供 UI 顯示。回 { progress, firstClear, clearedCount, newTitles }
 * newTitles 為這次新解鎖的稱號（第一次通關且跨過門檻才有）。
 * 只認正傳關卡：外傳 id 傳進來不記錄（外傳須達成 goal，見
 * recordStorySideResult），避免 UI 誤用繞過特殊勝利條件。
 */
export function recordStoryResult(stageId, {
  won = false, turns = null, deckName = null, now = new Date(),
} = {}, storage = defaultStorage()) {
  const progress = loadStoryProgress(storage);
  const beforeTitles = new Set(
    storyTitles(progress).titles.filter((t) => t.unlocked).map((t) => t.id),
  );
  let firstClear = false;
  if (won && mainStoryStageById(stageId)) {
    firstClear = writeStoryClear(progress, stageId, { turns, deckName, now }, storage);
  }
  const after = storyTitles(progress);
  return {
    progress,
    firstClear,
    clearedCount: after.clearedCount,
    newTitles: after.titles.filter((t) => t.unlocked && !beforeTitles.has(t.id)),
  };
}

// deck-out 判定字串：引擎實際結束理由為「開始步驟時牌組為0張
// （deck-out）」（shared/engine/game.js nextStep），其餘結束理由
// （生命歸零/surrender/特殊勝利/回合上限）都不含這些字。
const DECK_OUT_RE = /牌組為0|牌庫|抽乾|deck-?out/i;

/**
 * 外傳特殊勝利條件判定（純函式）：stage 可傳關卡物件或 id；
 * game 形狀 { winner, turnNumber, players:[{life},{life}], log?, endReason? }
 * （winner 0＝玩家獲勝；log 含 {type:'game-end', reason}）。
 * 回 { met, reason }，reason 為白話說明（含實際數字，UI 直接顯示）。
 * 未獲勝/未結束一律 met:false；未知 goal 型別不假裝達成。
 */
export function evaluateStorySideGoal(stage, game) {
  const st = typeof stage === 'string' ? storySideStageById(stage) : stage;
  const goal = st?.goal;
  if (!st || !goal?.type) return { met: false, reason: '這關沒有特殊勝利條件' };
  if (!game || game.winner === null || game.winner === undefined) {
    return { met: false, reason: '對局尚未結束' };
  }
  if (game.winner !== 0) return { met: false, reason: '未獲勝，特殊條件不成立' };
  const life = game.players?.[0]?.life;
  const turns = game.turnNumber;
  switch (goal.type) {
    case 'minLife': {
      const met = Number.isFinite(life) && life >= goal.value;
      return {
        met,
        reason: met
          ? `獲勝且剩餘生命 ${life} 格（需至少 ${goal.value} 格），條件達成`
          : `已獲勝，但剩餘生命 ${Number.isFinite(life) ? life : '?'} 格，未達至少 ${goal.value} 格`,
      };
    }
    case 'maxTurns': {
      const met = Number.isFinite(turns) && turns <= goal.value;
      return {
        met,
        reason: met
          ? `在第 ${turns} 回合獲勝（上限 ${goal.value} 回合），條件達成`
          : `已獲勝，但用了 ${Number.isFinite(turns) ? turns : '?'} 回合，超過上限 ${goal.value} 回合`,
      };
    }
    case 'noLifeLoss': {
      const startLife = Number.isFinite(st.special?.playerLife)
        ? st.special.playerLife : 5;
      const met = Number.isFinite(life) && life >= startLife;
      return {
        met,
        reason: met
          ? `無傷獲勝（剩餘生命 ${life} 格，起始 ${startLife} 格），條件達成`
          : `已獲勝，但剩餘生命 ${Number.isFinite(life) ? life : '?'} 格，低於起始 ${startLife} 格，不是無傷`,
      };
    }
    case 'deckOut': {
      const endReasons = [
        game.endReason,
        ...(Array.isArray(game.log)
          ? game.log.filter((e) => e?.type === 'game-end').map((e) => e.reason)
          : []),
      ].filter((r) => typeof r === 'string');
      const met = endReasons.some((r) => DECK_OUT_RE.test(r));
      return {
        met,
        reason: met
          ? '以對手牌庫抽乾（deck-out）獲勝，條件達成'
          : '已獲勝，但不是以對手牌庫抽乾的方式獲勝',
      };
    }
    case 'lowLifeComeback': {
      const value = Number.isFinite(goal.value) ? goal.value : 1;
      const met = Number.isFinite(life) && life >= 1 && life <= value;
      return {
        met,
        reason: met
          ? `以剩餘生命 ${life} 格的絕境狀態獲勝，條件達成`
          : `已獲勝，但剩餘生命 ${Number.isFinite(life) ? life : '?'} 格，不是 ${value} 格的絕境狀態`,
      };
    }
    default:
      return { met: false, reason: `未知特殊條件型別：${goal.type}` };
  }
}

/**
 * 記錄外傳一關結果：只有 won && goalMet 才寫通關（只贏沒達成條件
 * 不記錄、也不解鎖下一關）。goalMet 未傳時若有 game 則以
 * evaluateStorySideGoal 判定，won 未傳時同理由 game.winner 推導。
 * 回 { progress, recorded, firstClear, goalMet, goalReason,
 *      clearedCount, sideClearedCount, storyClearedCount, newTitles }
 * clearedCount/sideClearedCount 為外傳通關數，storyClearedCount 為
 * 正傳通關數（成就口徑）；外傳不發稱號，newTitles 恆為 []。
 */
export function recordStorySideResult(stageId, {
  won, goalMet, game = null, turns = null, deckName = null, now = new Date(),
} = {}, storage = defaultStorage()) {
  const stage = storySideStageById(stageId);
  const evaluated = game ? evaluateStorySideGoal(stage || stageId, game) : null;
  const wonFinal = won !== undefined ? !!won : game?.winner === 0;
  const goalMetFinal = goalMet !== undefined ? !!goalMet : !!evaluated?.met;
  const progress = loadStoryProgress(storage);
  let firstClear = false;
  let recorded = false;
  if (stage && wonFinal && goalMetFinal) {
    firstClear = writeStoryClear(progress, stageId, {
      turns: turns ?? game?.turnNumber ?? null, deckName, now,
    }, storage);
    recorded = true;
  }
  const sideClearedCount = storySideClearedCount(progress);
  return {
    progress,
    recorded,
    firstClear,
    goalMet: goalMetFinal,
    goalReason: evaluated?.reason || null,
    clearedCount: sideClearedCount,
    sideClearedCount,
    storyClearedCount: storyClearedCount(progress),
    newTitles: [],
  };
}

/** 開打時累計嘗試次數（已通關關卡重打也計；未通關先建暫存紀錄會污染
 * cleared 判定，所以只對已通關者累計，未通關回目前次數 1 不寫入）。 */
export function recordStoryAttempt(stageId, storage = defaultStorage(), now = new Date()) {
  const progress = loadStoryProgress(storage);
  const rec = progress.cleared[stageId];
  if (!rec) return 1;
  rec.attempts = (rec.attempts || 1) + 1;
  const when = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  rec.updatedAt = Math.max(rec.updatedAt || 0, when.getTime());
  progress.updatedAt = Math.max(progress.updatedAt || 0, rec.updatedAt);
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
  const base = parts.length ? parts.join('；') : '一般規則（雙方生命 5）';
  // 外傳關卡另附特殊勝利條件（goalText），UI 卡片一處顯示完整。
  return stage?.goalText ? `${base}；特殊勝利條件：${stage.goalText}` : base;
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

/** 故事模式總覽摘要（對戰頁面板標題/進度文字，含各分部進度）。 */
export function storySummary(progress = loadStoryProgress()) {
  const clearedCount = storyClearedCount(progress);
  const next = nextStoryStage(progress);
  const { current } = storyTitles(progress);
  const parts = storyPartProgress(progress);
  // 目前推進到的分部＝最後一個已解鎖者；其後一部（若有）顯示待解鎖。
  const activePart = [...parts].reverse().find((p) => p.unlocked) || parts[0];
  const lockedPart = parts[parts.indexOf(activePart) + 1] || null;
  return {
    clearedCount,
    total: STORY_STAGES.length,
    parts,
    activePart,
    nextStage: next,
    currentTitle: current,
    text: clearedCount >= STORY_STAGES.length
      ? `✒️ 故事模式全通關（${clearedCount}/${STORY_STAGES.length}）${current ? `・稱號「${current.title}」` : ''}`
      : `📖 故事模式進度 ${clearedCount}/${STORY_STAGES.length}`
        + `・${activePart.shortLabel} ${activePart.clearedCount}/${activePart.total}`
        + (lockedPart ? `・${lockedPart.shortLabel}待解鎖（${lockedPart.unlockHint.replace('解鎖', '開啟')}）` : '')
        + `${next ? `・下一關：第 ${storyStageIndex(next.id) + 1} 關「${next.title}」` : ''}`
        + `${current ? `・稱號「${current.title}」` : ''}`,
  };
}
