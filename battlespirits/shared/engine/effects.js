// 真實卡片效果文字解析器。
//
// 背景：cards.json 有 14813 張真實卡，但原本只有示範卡有手寫效果欄位，
// 真實卡的效果全是日文文字、打出後什麼都不發生。這支解析器把效果文字拆成
// 「條款（Lv範圍＋觸發時機＋動作）」，供 game.js 在對應時機自動結算。
//
// 定位與限制（重要）：這是「常見模式覆蓋」而非完整規則引擎。
// - 目標選擇採自動策略（例如破壞對手 BP 最高的合法目標），玩家不能自選。
// - 複雜條件（「〜なら」「〜とき」）只實作少數可判定的，其餘標記
//   conditionalIgnored 並照常結算，覆蓋率統計會把它算成「部分解析」。
// - 無法解析的條款不會被假裝執行，coverage 工具會如實報告。
// 覆蓋率量測：node tools/effect-coverage.mjs

const TRIGGER_RULES = [
  [/顕現\/アタック時|アタック\/顕現時/, 'manifest'],
  [/召喚\/煌臨時|煌臨\/召喚時/, 'summonOrKourin'],
  [/煌臨\/アタック時/, 'kourinOrAttack'],
  [/召喚時|配置時|セット時|顕現時/, 'summon'],
  [/煌臨時/, 'kourin'],
  [/アタック\/ブロック時|バトル時/, 'attackOrBlock'],
  [/アタック時|アタック中|合体アタック時/, 'attack'],
  [/ブロック時|ブロック中/, 'block'],
  // 批次40：消滅時/破壊時分開（官方待機狀態：消滅只觸發『消滅時』與
  // 『消滅/破壊時』，破壊只觸發『破壊時』與『消滅/破壊時』；舊版全併
  // 'destroyed' 且引擎消滅時 fire 'vanished'，消滅時條款永遠不結算）。
  [/消滅\/破壊時|破壊\/消滅時/, 'destroyedOrVanished'],
  [/消滅時/, 'vanished'],
  [/破壊時/, 'destroyed'],
  [/フィールドを離れるとき/, 'leaveField'], // 批次40 離場時（破壞/消滅/回手/除外皆觸發）
  [/自分のアタックステップ開始時/, 'attackStepStartOwn'],
  [/相手のアタックステップ開始時/, 'attackStepStartOpp'],
  [/自分のアタックステップ/, 'attackStepOwn'],
  [/相手のアタックステップ/, 'attackStepOpp'],
  [/お互いのアタックステップ/, 'attackStepBoth'],
  [/自分のメインステップ/, 'mainStepOwn'],
  [/相手のメインステップ/, 'mainStepOpp'],
  [/お互いのメインステップ/, 'mainStepBoth'],
  [/自分のエンドステップ/, 'endStepOwn'],
  [/相手のエンドステップ/, 'endStepOpp'],
  [/自分のスタートステップ/, 'startStepOwn'],
  // 批次16：未知步驟時機（對手/雙方開始・結束、核心・回復步驟）真排程
  [/相手のスタートステップ/, 'startStepOpp'],
  [/お互いのスタートステップ/, 'startStepBoth'],
  [/お互いのエンドステップ/, 'endStepBoth'],
  [/相手のエンドステップ/, 'endStepOpp'],
  [/自分のコアステップ/, 'coreStepOwn'],
  [/自分のリフレッシュステップ/, 'refreshStepOwn'],
  [/相手のリフレッシュステップ/, 'refreshStepOpp'],
  [/自分のドローステップ/, 'drawStepOwn'],
  [/自分のターン/, 'turnOwn'],
  [/相手のターン/, 'turnOpp'],
  [/お互いのターン/, 'turnBoth'],
];

function parseTrigger(raw) {
  if (!raw) return null;
  for (const [re, name] of TRIGGER_RULES) if (re.test(raw)) return name;
  return 'unknown:' + raw;
}

function parseLvRange(marker) {
  if (!marker) return null;
  const nums = marker.match(/\d+/g)?.map(Number) || [];
  if (!nums.length) return null;
  return { min: Math.min(...nums), max: Math.max(...nums) };
}

// 批次7：條件措辭正規化。把與引擎 _conditionMet 已判定條件同義、但寫法
// 不同的條件短語，改寫成引擎認得的標準形，讓條件真的被判定（而非只在
// 覆蓋率白名單加一行）。每條改寫都對應 game.js _conditionMet 的既有檢查：
// - (ソウルコア) 半形括號 → （ソウルコア）全形（魂核心置放檢查）
// - 自分のXシンボルがあるとき → Xシンボルが1つ以上あるなら（色符號總數檢查，
//   含【連鎖：条件《Xシンボル》】的括號說明）
// - 系統：「X」を持つ自分のスピリットがいるとき/いる間 → がいるなら（系統存在檢查）
// - カード名に「X」を含む/と入っている自分のスピリットがいるとき → 自分の「X」がいる
//   （卡名包含檢查，_instanceNames 本來就是 includes 比對）
// - 自分のカード名：「X」がいる → 自分の「X」がいる（同上）
// - 自分の「X」がある間 → があるとき（具名卡存在檢查）
// - カウントがN以上/以下 → カウントN以上/以下（計數檢查）
// - このスピリットが疲労状態のとき → 疲労状態なら（自身疲勞檢查）
// - 召喚/煌臨/配置したとき 等複合事件 → 召喚したとき（召喚事件條款比對＋
//   _conditionMet 召喚檢查；配置/煌臨時機 under-fire，見限制說明）
// - 自分/相手のスピリットがアタック/ブロックしたとき → アタックしたとき
//   （攻擊事件條款比對；攔截時機 under-fire）
// - ＢＰ 全形 → BP（動作解析的 BP 模式）
function canonicalizeBody(body) {
  return body
    // 批次11：全形數字/Lv 正規化（コア１個・Ｌｖ1 等舊卡寫法）
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/Ｌｖ/g, 'Lv')
    .replace(/ＢＰ/g, 'BP')
    .replace(/\(ソウルコア\)/g, '（ソウルコア）')
    .replace(/自分の(赤|緑|紫|白|青|黄)シンボルがある(?:とき|間)/g, '$1シンボルが1つ以上あるなら')
    .replace(/(系統[:：]?「[^」]+」を持つ自分の(?:スピリット|アルティメット)(?:\/アルティメット)?)がいる(?:とき|間)/g, '$1がいるなら')
    .replace(/カード名に「([^」]+)」(?:を含む|と入っている)自分の(?:スピリット|アルティメット)がいる(?:とき|間)/g, '自分の「$1」がいる')
    .replace(/自分のカード名[:：「]([^」]+)」がいる(?:とき|間)?/g, '自分の「$1」がいる')
    .replace(/(自分の「[^」]+」)がある間/g, '$1があるとき')
    .replace(/カウントが(\d+)(以上|以下)/g, 'カウント$1$2')
    .replace(/(この(?:スピリット|アルティメット)が疲労状態)のとき/g, '$1なら')
    .replace(/(?:召喚|配置)(?:\/(?:煌臨|配置|召喚))+したとき/g, '召喚したとき')
    .replace(/((?:自分|相手)のスピリット(?:\/アルティメット)?が)アタック\/ブロックしたとき/g, '$1アタックしたとき')
    .replace(/(自分の「[^」]+」(?:\/「[^」]+」)?が)アタックしている間/g, '$1アタックしたとき')
    .replace(/(系統[:：]?「[^」]+」を持つ自分の)アルティメットがアタックしたとき/g, '$1スピリットがアタックしたとき')
    // スピリット/アルティメット事件句 → スピリット（破壊/攻撃事件比對與條件檢查）
    .replace(/スピリット\/アルティメット(?=を破壊|が破壊|がアタック|を消滅|が消滅)/g, 'スピリット')
    .replace(/アルティメット\/スピリット(?=を破壊|が破壊|がアタック|を消滅|が消滅)/g, 'スピリット')
    // 魔法使用事件句 → マジックカードを使用したとき（使用事件比對＋條件檢查）
    .replace(/マジックの効果を使用したとき/g, 'マジックカードを使用したとき')
    .replace(/(自分が)マジックを使用したとき/g, '$1マジックカードを使用したとき')
    // 據點存在（がある間）→ ネクサスがあるとき（顏色/卡名/フラッグ檢查）
    .replace(/((?:自分の|相手の)[^。]{0,25}ネクサス)カードがある間/g, '$1があるとき')
    .replace(/((?:自分の|相手の)[^。]{0,25}ネクサス)がある間/g, '$1があるとき')
    // 系統+顏色攻擊句 → 系統攻擊句（系統攻擊檢查，顏色近似略過）
    .replace(/(系統[:：]?「[^」]+」を持つ自分の)(?:赤|緑|紫|白|青|黄)の(スピリットがアタック(?:している間|したとき))/g, '$1$2')
    // 不存在/逆條件 → 引擎已判定的 0體以下/0枚以下/未合體/回復狀態
    // 批次18：「このスピリット以外に〜がいないとき」は自身を除く不在
    // 條件，正規化成0体以下だと自身也計入而誤判，保留原文由不在判定處理
    .replace(/(?<!以外に)(自分の|相手の)スピリットがいないとき/g, '$1スピリットが0体以下なら')
    .replace(/(?<!以外に)(自分の|相手の)スピリットがいなければ/g, '$1スピリットが0体以下なら')
    .replace(/合体していなければ/g, '合体していないとき')
    .replace(/この(スピリット|アルティメット)が疲労していなければ/g, 'この$1が回復状態なら')
    .replace(/自分の手札がなければ/g, '手札が0枚以下なら')
    .replace(/カウントが0のとき/g, 'カウント0以下なら')
    // 自身攔截事件句 → このスピリットがブロックしたとき（trigger 推斷）
    .replace(/この(スピリット|アルティメット)は、[^。]{0,25}をブロックしたとき/g, 'この$1がブロックしたとき')
    // ---- 批次8 條件正規化（對應 game.js _conditionMet 新檢查）----
    .replace(/(^|、)(自分の|相手の)スピリットがいるとき/g, '$1$2スピリットが1体以上いるとき')
    .replace(/自分のスピリットの「([^」]+)」がいるとき/g, '自分の「$1」がいる')
    .replace(/フィールドを離れたとき/g, 'フィールドを離れるとき')
    // ---- 批次9 條件正規化 ----
    // 自分のカード名：「X」が(あるとき|アタックしたとき|召喚されたとき|いる)
    // → 自分の「X」が…（具名存在/攻擊/召喚檢查，_instanceNames includes 比對；
    // 召喚事件由 _conditionMet 的具名召喚檢查判定）
    .replace(/自分のカード名[:：]?「([^」]+)」が(あるとき|アタックしたとき|召喚されたとき|いる間|いるとき)/g,
      '自分の「$1」が$2')
    // 自分のスピリットの「X」がアタックしたとき → 自分の「X」がアタックしたとき
    .replace(/自分のスピリットの「([^」]+)」がアタックしたとき/g, '自分の「$1」がアタックしたとき')
    // 系統+顏色存在句 → 系統存在句（顏色由 _conditionMet 色系統檢查另行判定，
    // 這裡只正規化「がいる間/いるとき」尾巴）
    .replace(/(系統[:：]?「[^」]+」を持つ自分の(?:赤|緑|紫|白|青|黄)のスピリット)がいる(?:とき|間)/g, '$1がいるなら')
    // ---- 批次10 條件正規化（對應 game.js _conditionMet 批次10檢查）----
    // 具名存在變體 → 自分の「X」がいる／があるとき（魂狀態/煌臨元/契約
    // 精靈/場上前綴都由具名存在檢查涵蓋 field+soulState+mirage 區）
    .replace(/自分のカード名[:：]?「([^」]+)」がある間/g, '自分の「$1」があるとき')
    .replace(/自分のフィールドに「([^」]+)」がいる(?:とき|間)/g, '自分の「$1」がいる')
    .replace(/魂状態(?:\/煌臨元を含む|を含む)自分の「([^」]+)」(があるとき|がいる(?:とき|間)?)/g,
      (s, n, tail) => tail.startsWith('がある') ? `自分の「${n}」があるとき` : `自分の「${n}」がいる`)
    .replace(/魂状態\/煌臨元を含む自分の契約スピリットの「([^」]+)」がいる(?:とき|間)/g, '自分の「$1」がいる')
    .replace(/自分の契約スピリットの「([^」]+)」がいる(?:とき|間)/g, '自分の「$1」がいる')
    .replace(/自分の「([^」]+)」があれば/g, '自分の「$1」があるとき')
    .replace(/自分のフィールドに系統[:：]?「([^」]+)」を持つスピリットがいる(?:とき|間)/g,
      '系統：「$1」を持つ自分のスピリットがいるなら')
    // ---- 批次12 正規化 ----
    // 漢字「時」事件句（標準賽新寫法）→ とき（既有事件比對/條件判定）
    .replace(/(した|された|減った|増えた|戻った|置かれた|破棄された|召喚された|使用した|ブロックしている|アタックしている|疲労した|回復した)時/g, '$1とき')
    // 魂核心圖示被剝除的還原（資料破損型）
    .replace(/自分のを/g, '自分の（ソウルコア）を')
    .replace(/この(スピリット|アルティメット|ネクサス)にが置かれている/g, 'この$1に（ソウルコア）が置かれている')
    .replace(/(?<!（ソウルコア）)以外のコア/g, '（ソウルコア）以外のコア')
    .replace(/カウントエリアにがある/g, 'カウントエリアに（ソウルコア）がある')
    // それが/そのカードが〜なら（無逗號）→ 補逗號供開啟卡判定
    .replace(/((?:それが|そのカードが)、?(?!BP0なら)[^。]{0,45}なら)([^、])/g, '$1、$2')
    // 破棄「まで」上限型 → 既有 mill 模式
    .replace(/デッキを上から(\d+)枚まで破棄/g, 'デッキを上から$1枚破棄')
    .replace(/デッキの上から(\d+)枚までをトラッシュに置く/g, 'デッキの上から$1枚をトラッシュに置く')
    // BP比べで（標準賽新寫法）→ BPを比べ（既有戰鬥破壞事件判定）
    .replace(/BP比べで/g, 'BPを比べ');
}

// 批次7：內文事件句 trigger 推斷。沒有『〜時』標記、但內文開頭就是事件句的
// 條款（このスピリットがアタックしたとき等），原本 trigger=null，引擎的
// 事件條款比對又會排除事件主體本身，導致這類條款永遠不結算。推斷成對應
// trigger 後，_fireEffects 會在正確時機結算、_conditionMet 也會判定。
function inferTrigger(rawBody) {
  const body = rawBody.replace(/^〔[^〕]*〕\s*/, '');
  if (/^この(?:スピリット|アルティメット)がアタック\/ブロックしたとき/.test(body)) return 'attackOrBlock';
  if (/^この(?:スピリット|アルティメット)がアタックしたとき/.test(body)) return 'attack';
  if (/^この(?:スピリット|アルティメット)がブロックしたとき/.test(body)) return 'block';
  if (/^この(?:スピリット|アルティメット|ネクサス|ブレイヴ|カード)(?:が|を)(?:召喚|配置)(?:された|した)とき/.test(body)) return 'summon';
  if (/^この(?:スピリット|アルティメット)が召喚\/煌臨したとき/.test(body)) return 'summonOrKourin';
  if (/^この(?:スピリット|アルティメット|ネクサス)が(?:相手の効果で)?破壊されたとき/.test(body)) return 'destroyed';
  if (/^この(?:スピリット|アルティメット|ネクサス)が消滅(?:した|するとき|したとき)/.test(body)) return 'vanished';
  if (/^この(?:スピリット|アルティメット|ネクサス)がフィールドを離れるとき/.test(body)) return 'leaveField';
  if (/^(?:この(?:スピリット|アルティメット)|自分)が《[^》]*煌臨》したとき/.test(body)) return 'kourin';
  if (/^相手のスピリット(?:\/アルティメット)?がアタック(?:\/ブロック)?したとき/.test(body)) return 'attackStepOpp';
  return null;
}

// 批次8：trigger 前文字處理。『〜時』之前若有完整句（Brave 的
// 「スピリット状態のとき、アタックとブロックができない。」、手札から
// セットできる句等），舊解析直接丟棄；現在回收成獨立條款（trigger=null，
// 靜態檢查掃描得到）。若只是句中片段（この効果は、／ただし、／
// 自分のトラッシュにあるこのカードは、），併回內文開頭，避免
// 「でしか使えない。」這類無主詞碎片條款。
function stripHeaderPrefix(text) {
  let s = text.trim();
  for (;;) {
    const next = s.replace(/^(?:【[^】]+】|《[^》]+》|〔[^〕]*〕|\[[^\]]*\]|［[^］]*］)\s*/, '');
    if (next === s) return s;
    s = next;
  }
}

// 批次9：句中條件尾巴拆分。「相手のスピリット1体を破壊し、破壊したとき、
// 追加效果」是單句內的條件尾巴，舊解析整條部分解析、追加效果無條件結算。
// 拆成主效果＋尾巴子條款，尾巴標 deferredCondition：引擎排入佇列時不先
// 判定，結算到尾巴時才依本回合事件計數（破壞/消滅/破棄/回手…）判定，
// 主效果真的成功才結算追加效果。兩邊都要解析得到動作才拆。
const TAIL_CONDITION = /、(破壊したとき|消滅したとき|消滅\/破壊したとき|破棄したとき|戻したとき|破壊できなかったとき|戻せなかったとき|重疲労したとき|疲労させたとき|手札に加えたとき|コアを置いたとき|破棄できなかったとき)、/;
function splitConditionalTail(body) {
  if (body.includes('“')) return [{ body, deferredCondition: false }];
  let m = body.match(TAIL_CONDITION);
  // 批次17：自帶前段生產動作的條件尾巴（「デッキをN枚破棄し、系統：
  // 「X」を持つカードが破棄されたとき、追加效果」「相手のスピリット
  // 1体を破壊し、ネクサスを破壊したとき、追加效果」）。主效果先結算、
  // 尾巴延遲依事件卡規格判定，避免條件閘門把主效果一起擋下。
  if (!m) {
    const m17 = body.match(/、([^、。]{1,50}?(?:破棄されたとき|破棄したとき|破壊したとき))、/);
    if (m17 && /(?:破棄し|破棄でき|破壊し|破壊でき)/.test(body.slice(0, m17.index))) {
      m = m17;
    }
  }
  // 批次18：自帶前段生產動作的條件尾巴擴充（配置/セット/除外/疲労・
  // 回復させた/手元に置いた/トラッシュに置かれた/召喚したとき等）。
  // 主效果先結算、尾巴延遲依事件判定，避免條件閘門擋下主效果。
  if (!m) {
    const m18 = body.match(/、([^、。]{1,55}?(?:配置したとき|セットしたとき|除外したとき|疲労させたとき|回復させたとき|重疲労させたとき|手元に置いたとき|トラッシュに置かれたとき|召喚したとき|指定したとき|魂状態にしたとき|手札に加えたとき))、/);
    if (m18 && /(?:し|でき|置き|戻し|破棄|破壊|オープン)/.test(body.slice(0, m18.index))) {
      m = m18;
    }
  }
  // 批次18A：主效果＋條件尾巴泛化（戻したとき/そのカードが〜なら/
  // その中に〜あれば/規格のとき等，條件片段在句中）。主效果先結算、
  // 尾巴延遲判定；兩邊都要有動作才拆。
  if (!m) {
    const mGen = body.match(/、([^、。]{0,65}?(?:戻したとき|破壊したとき|消滅したとき|破棄したとき|除外したとき|配置したとき|召喚したとき|セットしたとき|手札に加えたとき|コアを置いたとき|置いたとき|そのカードが[^、。]{1,45}(?:なら|のとき)|それが[^、。]{1,45}(?:なら|のとき)|その中に[^、。]{1,45}あれば|[^、。]{1,45}カードがあれば|系統[:：]?「[^」]+」(?:\/「[^」]+」)*を持つ[^、。]{1,30}なら|(?:赤|緑|紫|白|青|黄)の[^、。]{1,25}のとき|『(?:相手|自分)のターン』なら|[^、。]{1,40}裏向きのカードが\d+枚以上なら|[^、。]{1,40}カードなら))(?=、|手札|手元|破壊|ドロー|相手|自分|この|ボイド|召喚|配置|\d|すべて)/);
    if (mGen && /(?:し|でき|置き|戻し|破棄|破壊|オープン|指定|比べ)/.test(body.slice(0, mGen.index))) {
      m = mGen;
    }
  }
  // 批次18A：無逗號條件尾巴（コアN個になったとき破壊する／スピリットが
  // 消滅したとき、／N個置いたとき、／それが〜のとき、等）。主效果先結算、
  // 尾巴延遲依場上核心數/消滅事件/放置數/開啟卡規格判定。
  if (!m) {
    const m18a = body.match(/、([^、。]{0,55}?(?:コア\d+個になったとき|コアが\d+個になったとき|スピリットが消滅したとき|消滅したとき|\d+個置いたとき|\d+枚置いたとき|置いたとき|0枚になったとき|Lvが上がったとき|消滅しなかったとき|破壊しなかったとき|破棄しなかったとき|それが[^、。]{1,40}のとき|そのカードが[^、。]{1,40}のとき))(?=、|破壊|ドロー|相手|自分|この|ボイド|手札)/);
    if (m18a && /(?:し|でき|置き|戻し|破棄|破壊|オープン|指定|加え|比べ)/.test(body.slice(0, m18a.index))) {
      m = m18a;
    }
  }
  if (!m || m.index === 0) return [{ body, deferredCondition: false }];
  const main = body.slice(0, m.index + 1);
  const tail = body.slice(m.index + 1);
  if (!parseActions({ body: main }).length || !parseActions({ body: tail }).length) {
    return [{ body, deferredCondition: false }];
  }
  return [
    { body: main, deferredCondition: false },
    ...splitConditionalTail(tail).map((g, i) => (
      i === 0 ? { ...g, deferredCondition: true } : g)),
  ];
}

// 批次8：句子級條件拆分。一條款常是「無條件主效果。さらに、〜とき、
// 追加效果。」舊解析把整條標成部分解析，且 _conditionMet 會把主效果
// 一起擋下。現在依條件句開頭拆成子條款（繼承 Lv/kind/trigger），
// 主效果完整解析、追加效果各自判定條件。任一組解析不到動作時併回
// 相鄰組（指定する。それが〜なら… 這類跨句引用不拆），引號賦予
// （“【激突】『アタック時』…”。を与える）不拆。
// 批次9：回傳 {body, deferredCondition} 物件陣列，並對每組再做句中
// 條件尾巴拆分（splitConditionalTail）。
function conditionalSentenceGroups(body) {
  const wrap = (groups) => groups.flatMap((g) => splitConditionalTail(g));
  if (body.includes('“') || !body.includes('。')) return wrap([body]);
  const sentences = (body.match(/[^。]+。?/g) || []).map((s) => s.trim()).filter(Boolean);
  if (sentences.length < 2) return wrap([body]);
  const isCondStart = (s) => {
    // 批次18：前綴組合剝除（さらに、〔ターンに1回：同名〕／その後、
    // このターンの間、等），條件標記擴充（あれば/いれば/いないとき），
    // 「〜のとき手札に加える」無逗號型；できない型條件句（しなければ
    // 〜できない）也拆，支付由對應限制路徑真執行。
    let t = s;
    for (let i = 0; i < 6; i++) {
      const next = t.replace(/^(?:さらに、|その後、|また、|ターンに\d+回(?:まで)?、?|ステップに\d+回、?|〔[^〕]*〕\s*|このターンの間、|このバトルの間、|このメインステップの間、|この効果発揮後、|ステップ終了時、|【(?:セット中|合体時|煌臨中)】|《合体時》|《合体条件[:：][^》]*》\s*|［ミラージュ[^］]*］)/, '');
      if (next === t) break;
      t = next;
    }
    if (/^(?:そうしたとき|そうしたなら|このとき|そのとき)、/.test(t)) return true;
    // 批次18A：入替再發揮註記句／開啟・破棄卡規格句／ else 分支句也拆，
    // 各自延遲判定（入替事件/開啟卡池/破棄卡池），不拖主效果成部分解析。
    if (/^この効果は、?[^。]*ときにも発揮する/.test(t)) return true;
    // 指定對象狀態分歧（それが、回復状態なら疲労させ…）依存前句指定，不拆
    if (/^それが、(?:回復状態|疲労状態)なら/.test(t)) return false;
    if (/^(?:その中に|それが|そのカードが|破棄したカード|他のカードのとき|それ以外のとき|相手が[^。]*しなければ|この効果が無効になったとき)/.test(t)) return true;
    if (/重複しない/.test(t) && !/とき、/.test(t)) return false;
    const m = t.match(/^(.{1,90}?)(?:とき|なら|なければ|している間|いる間|ある間|場合|あれば|いれば)(?:、|は、|は(?=[^、])|(?=\d)|(?=すべて)|(?=手札)|(?=破壊)|(?=ドロー)|しか使えない)/)
      || t.match(/^(.{1,90}?のとき)(?=[^、は])/);
    return !!m && !/このターンの間|このバトルの間/.test(m[1]);
  };
  const groups = [];
  for (const s of sentences) {
    if (groups.length && isCondStart(s)) groups.push(s);
    // 批次18A：條件句後的「さらに、/その後、」獨立追加句拆開，避免
    // 無條件追加效果被前段條件閘門擋下（依存句 そのカードは/残った
    // カードは 不在此列，仍併回條件句）。
    else if (groups.length && /^(?:さらに|その後)、/.test(s)
        && /(?:とき|なら|なければ|あれば|いれば|いる間|ある間)、/.test(groups[groups.length - 1])
        && parseActions({ body: s }).length) groups.push(s);
    else if (groups.length) groups[groups.length - 1] += s;
    else groups.push(s);
  }
  if (groups.length < 2) return wrap([body]);
  // 無動作組併回前一組（第一組無動作則併入下一組）
  const merged = [];
  for (const g of groups) {
    const hasAction = parseActions({ body: g }).length > 0;
    if (!hasAction && merged.length) merged[merged.length - 1] += g;
    else merged.push(g);
  }
  if (merged.length >= 2 && !parseActions({ body: merged[0] }).length) {
    merged[1] = merged[0] + merged[1];
    merged.shift();
  }
  return wrap(merged.length >= 2 ? merged : [body]);
}

// 批次9：條款開頭就是「前段效果結果」條件（この効果で〜したとき／
// それが・そのカードが〜のとき／ブロックされなかったとき等）時，條件要
// 等主效果結算後才判定得到，標 deferredCondition 讓引擎延遲判定。
function isDeferredHead(body) {
  let head = body.replace(/^〔[^〕]*〕\s*/, '');
  for (let i = 0; i < 5; i++) {
    const next = head.replace(/^(?:さらに、|その後、|また、|ターンに\d+回(?:まで)?、?|この効果発揮後、|ステップ終了時、)/, '');
    if (next === head) break;
    head = next;
  }
  // 批次18A：開啟卡規格（Xカードのとき/「X」のとき/コストN以上のとき）、
  // 破棄卡規格、else 分支、負事件、對手不支付、入替註記、數值結果
  // （N枚戻したなら/N個置いたとき）都等主效果結算後才判定得到。
  return /^(?:この効果で|そうしたとき|そうしたなら|それが|そのカードが|その中に|[^。]{0,40}カードがあれば|ブロックされなかったとき|解封条件を満たしたとき|破壊したとき|消滅したとき|破棄したとき|破棄できなかったとき|戻したとき|戻せなかったとき|手札に加えたとき|コアを置いたとき|[^。]{0,20}を戻したなら|戻したなら|破棄したカード|他のカードのとき|それ以外のとき|相手が[^。]*しなければ|この効果は、?[^。]*ときにも発揮する|\d+枚(?:以上)?戻したなら|\d+枚戻したなら|\d+個置いたとき|\d+枚置いたとき|破棄しなかったとき|戻さなかったとき|消滅しなかったとき|[^、。]{1,50}カードのとき|「[^」]+」のとき|コスト\d+(?:以上|以下)のとき|その(?:スピリット|バースト)が[^。]*のとき|発動したカードが|手札に加えたカードが|オープンしたカードが)/.test(head);
}

// 把效果文字拆成條款。條款邊界：[Lv..]／［Lv..］／[メイン]／[フラッシュ]／
// ［バースト：..］／【キーワード】開頭的段落。
// 批次7：段落內再依官方子效果分隔符 ◆／■／【連鎖】拆成子條款，子條款
// 繼承 Lv/kind，各自判定條件與事件比對（例如【連鎖】的色符號條件只綁
// 連鎖子效果、不再把主效果拖成部分解析；《神託》◆ 的每個子效果各自結算）。
export function splitClauses(text) {
  if (!text) return [];
  const normalized = text.replace(/[\t\r]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!normalized || normalized === '-') return [];
  // 批次16：邊界切分避開 “…” 引用內（“［フラッシュ］…ドロー”を持つ/
  // “… ”を与える 的引用效果不是獨立條款，舊切分把賦予句切成殘句）。
  const splitParts = [];
  {
    let depth = 0, start = 0;
    const boundaryAt = (i) => /^(?:\[|［)(?:Lv\d|メイン|フラッシュ|バースト[:：])/.test(normalized.slice(i, i + 12));
    for (let i = 0; i < normalized.length; i++) {
      const ch = normalized[i];
      if (ch === '“') depth++;
      else if (ch === '”') depth = Math.max(0, depth - 1);
      else if (depth === 0 && i > start && boundaryAt(i)) {
        splitParts.push(normalized.slice(start, i).trim());
        start = i;
      }
    }
    splitParts.push(normalized.slice(start).trim());
  }
  const cleanParts = splitParts.filter(Boolean);
  // 批次9：純標題段（【合体時】［Lv1-Lv2］… 的【合体時】、《合体時》）併入
  // 下一段，避免產生只有標題的假條款；最後一段只剩標題（如只有
  // 《合体条件：…》）直接丟棄，該卡視為無效果文。
  // 批次16：合体条件：…【スピリット合体中】/《合体条件》 《合体時》 等
  // 無句號的純標題段同樣併入下一段（保留合体中 raw 供繼承判定）。
  const isHeaderPart = (part) => !part.includes('。')
    && /^(?:【[^】]*(?:合体中|煌臨中|セット中|合体時)】|《合体(?:条件[:：][^》]*|時)》|(?:左右?)?合体条件[:：][^。]*|\s)+$/.test(part);
  // 段尾的【合体時】是下一段的標題（…する。【合体時】［Lv2］…），移過去
  const rawParts = [];
  for (const part of cleanParts) {
    const tailHeader = part.match(/^(.*。)\s*(【合体時】|《合体時》|【[^】]*合体中】|【[^】]*煌臨中】)$/);
    if (tailHeader) rawParts.push(tailHeader[1], tailHeader[2]);
    else rawParts.push(part);
  }
  const parts = [];
  for (const part of rawParts) {
    if (isHeaderPart(part)) {
      parts.push(part);
    } else if (parts.length && isHeaderPart(parts[parts.length - 1])) {
      parts[parts.length - 1] += ' ' + part;
    } else {
      parts.push(part);
    }
  }
  if (parts.length && isHeaderPart(parts[parts.length - 1])) parts.pop();
  const clauses = [];
  for (const part of parts) {
    let rest = part;
    // 批次9：段首標題（【合体時】等）保留在 raw 供合體時機判定，內文照常解析
    let headerPrefix = '';
    const headerMatch = rest.match(/^((?:【[^】]*(?:合体中|煌臨中|セット中|合体時)】|《合体(?:条件[:：][^》]*|時)》|(?:左右?)?合体条件[:：][^【《\[]+|\s)+?)\s*(?=(?:\[|［)(?:Lv\d|メイン|フラッシュ|バースト[:：]))/);
    if (headerMatch) {
      headerPrefix = headerMatch[1] + ' ';
      rest = rest.slice(headerMatch[0].length);
    }
    let lv = null, kind = 'effect', burstCondition = null, lvTiming = null;
    // 批次11：［Lv1-Lv2-Lv3］重複 Lv 寫法與［Lv1-2：フラッシュ］時機後綴
    // 舊 regex 匹配不到，2,963 條 lv=null 在所有 Lv 都生效（over-fire）。
    const lvMatch = rest.match(/^(?:\[|［)((?:Lv\d+)(?:[-–—](?:Lv)?\d+)*)(?:[:：]([^\]］]*))?(?:\]|］)\s*/);
    if (lvMatch) {
      lv = parseLvRange(lvMatch[1]);
      if (/フラッシュ/.test(lvMatch[2] || '')) lvTiming = 'flash';
      else if (/メイン/.test(lvMatch[2] || '')) lvTiming = 'main';
      rest = rest.slice(lvMatch[0].length);
    }
    const timingMatch = rest.match(/^(?:\[|［)(メイン|フラッシュ)(?:\]|］)\s*/);
    if (timingMatch) {
      kind = timingMatch[1] === 'メイン' ? 'magicMain' : 'magicFlash';
      rest = rest.slice(timingMatch[0].length);
    }
    const burstMatch = rest.match(/^(?:\[|［)バースト[:：]([^\]］]+)(?:\]|］)\s*/);
    if (burstMatch) {
      kind = 'burst';
      burstCondition = burstMatch[1].trim();
      rest = rest.slice(burstMatch[0].length);
    }
    // 子條款拆分；純標題/導引子段（《神託》〔...〕、次の効果を使用できる。
    // 等）併入下一個子條款，避免產生沒有內文的假條款。【連鎖】を持つ は
    // 關鍵字引用不是連鎖子效果，不拆。
    let subtexts = rest.split(/(?=◆|■|【連鎖(?=[:：]|】（))/)
      .map((s) => s.trim()).filter(Boolean);
    if (!subtexts.length) subtexts = [rest];
    const merged = [];
    let inheritedTriggerRaw = null;
    subtexts.forEach((sub, i) => {
      const isHeader = i < subtexts.length - 1 && (
        (!sub.includes('。') && /^(?:《|【|（|〔)/.test(sub))
        || /次の効果を[^。]*?(?:使用できる|発揮する|発揮できる)。$/.test(sub)
        || /^[^。]*『[^』]+』$/.test(sub));
      if (isHeader) {
        const tm = sub.match(/『([^』]+)』/);
        if (tm && !inheritedTriggerRaw) inheritedTriggerRaw = tm[1];
        if (merged.length && merged[merged.length - 1].header) {
          merged[merged.length - 1].text += sub;
        } else {
          merged.push({ text: sub, header: true });
        }
      } else if (merged.length && merged[merged.length - 1].header) {
        merged[merged.length - 1] = { text: merged[merged.length - 1].text + sub, header: false };
      } else {
        merged.push({ text: sub, header: false });
      }
    });
    for (const { text: sub, header } of merged) {
      if (header) continue; // 只剩標題、沒有子效果內文（解析器假條款）
      const triggerMatch = sub.match(/『([^』]+)』/);
      const triggerRaw = triggerMatch ? triggerMatch[1] : inheritedTriggerRaw;
      let rawBody = (triggerMatch ? sub.slice(triggerMatch.index + triggerMatch[0].length) : sub)
        .trim().replace(/^[◆■]\s*/, '');
      if (!rawBody) continue; // 雙重爆發標記等造成的空條款
      // 批次8：回收 trigger 前完整句／句中片段（見 stripHeaderPrefix 說明）
      // 批次9：魔法/爆發條款同樣回收（この効果は、『自分のターン』で
      // 使えない。舊解析只剩「で使えない。」碎片、主效果整段遺失）
      if (triggerMatch) {
        const pre = sub.slice(0, triggerMatch.index);
        const lastPeriod = pre.lastIndexOf('。');
        const head = lastPeriod >= 0 ? pre.slice(0, lastPeriod + 1) : '';
        const tail = lastPeriod >= 0 ? pre.slice(lastPeriod + 1) : pre;
        if (head) {
          const headClean = stripHeaderPrefix(head)
            .replace(/(?:左右|右|左)?合体条件[:：][^。【《]*/g, '').trim();
          const headBody = canonicalizeBody(headClean);
          if (headClean.includes('。') && parseActions({ body: headBody }).length) {
            // 批次18A：回收段同樣做句子級條件拆分，避免主效果與條件
            // 追加效果黏成一條部分解析。
            for (const group of conditionalSentenceGroups(headBody)) {
              clauses.push({
                index: clauses.length, lv, lvTiming, kind, burstCondition,
                triggerRaw: null,
                trigger: kind === 'effect' ? inferTrigger(group.body) : kind,
                body: group.body,
                deferredCondition: group.deferredCondition || isDeferredHead(group.body),
                oncePerTurn: /ターンに1回|ターン1回|〔ターンに1回/.test(headClean),
                optional: /できる/.test(group.body),
                raw: headerPrefix + headClean,
              });
            }
          }
        }
        const tailClean = stripHeaderPrefix(tail);
        if (tailClean.length >= 3 && /[、はがをにの]$/.test(tailClean)
            && !/合体条件|条件[:：]/.test(tailClean)) {
          rawBody = tailClean + rawBody;
        } else if (kind !== 'effect' && tailClean.length >= 3
            && !/合体条件|条件[:：]/.test(tailClean)) {
          // 批次9：魔法/爆發內文引用『〜時』效果名時整句併回
          // （このカードに書かれた『召喚/アタック時』効果を発揮する）
          rawBody = tailClean + rawBody;
        }
      }
      const body = canonicalizeBody(rawBody);
      let trigger = kind === 'effect' ? parseTrigger(triggerRaw) : kind;
      if (kind === 'effect' && !trigger) trigger = inferTrigger(body);
      // 批次8：句子級條件拆分（主效果與條件追加效果各自結算/判定）
      // 批次9：句中條件尾巴拆分＋延遲條件標記
      for (const group of conditionalSentenceGroups(body)) {
        clauses.push({
          index: clauses.length, lv, lvTiming, kind, burstCondition, triggerRaw, trigger,
          body: group.body,
          deferredCondition: group.deferredCondition || isDeferredHead(group.body),
          oncePerTurn: /ターンに1回|ターン1回|〔ターンに1回/.test(sub),
          optional: /できる/.test(group.body),
          raw: headerPrefix + sub,
        });
      }
    }
  }
  return clauses;
}

const COLOR_JA = { 赤: 'red', 緑: 'green', 紫: 'purple', 白: 'white', 青: 'blue', 黄: 'yellow' };

function parseTargetSpec(body) {
  const spec = {};
  const bp = body.match(/BP(\d+)以下/);
  if (bp) spec.bpMax = Number(bp[1]);
  const bpMin = body.match(/BP(\d+)以上/);
  if (bpMin) spec.bpMin = Number(bpMin[1]);
  const costMax = body.match(/コスト(\d+)以下/);
  if (costMax) spec.costMax = Number(costMax[1]);
  const costMin = body.match(/コスト(\d+)以上/);
  if (costMin) spec.costMin = Number(costMin[1]);
  const family = body.match(/系統[:：]?「([^」]+)」/);
  if (family) spec.family = family[1];
  const color = body.match(/(赤|緑|紫|白|青|黄)の(?:スピリット|ネクサス|カード)/);
  if (color) spec.color = COLOR_JA[color[1]];
  const count = body.match(/(\d+)体|(\d+)つ|(\d+)枚まで|(\d+)枚/);
  spec.count = count ? Number(count[1] || count[2] || count[3] || count[4]) : 1;
  spec.all = /すべて|全て/.test(body);
  return spec;
}

// 從條款內文解析動作原語。一條款可以有多個動作（依序結算）。
export function parseActions(clause) {
  const body = clause.body;
  const actions = [];
  const add = (type, extra = {}) => actions.push({ type, ...extra });

  // 抽牌
  let m = body.match(/デッキから(\d+)枚ドロー/);
  if (m) add('draw', { count: Number(m[1]) });

  // 批次41：合體中 Brave 單獨破壞（相手の合体スピリットのブレイヴ1つを破壊）
  // ——舊解析誤判成破壞宿主；改 braveDestroy 專用動作，宿主不受影響。
  const braveDestroyM = body.match(/(?:合体している|合体スピリット|合体アルティメット)[^。]{0,40}?ブレイヴ(\d+)つを破壊/);
  if (braveDestroyM) {
    const costM = body.match(/コスト(\d+)以下のブレイヴ/);
    add('braveDestroy', { side: /自分の/.test(body) && !/相手の/.test(body) ? 'own' : 'opponent',
      count: Number(braveDestroyM[1]), ...(costM ? { costMax: Number(costM[1]) } : {}) });
  }

  // 破壞（對手／自己，含 BP 條件與全體）
  // 批次43：同條款 Brave＋一般破壞雙結算——先剝掉 Brave 破壞片段，
  // 剩餘文字仍有一般對象（精靈/界放/究極）＋破壊動詞才加 destroy，
  // 避免「只破 Brave」誤判成連宿主一起破，也避免雙結算漏掉一般破壞。
  const bodyNoBrave = braveDestroyM
    ? body.replace(/(?:合体している|合体スピリット|合体アルティメット)[^。]{0,40}?ブレイヴ\d+つ/g, '')
    : body;
  if (/破壊する|破壊できる/.test(bodyNoBrave) && !/破壊されない|破壊時/.test(bodyNoBrave.replace(/『[^』]*』/g, ''))) {
    const spec = parseTargetSpec(bodyNoBrave);
    if (/相手の/.test(bodyNoBrave) && /スピリット|ネクサス|アルティメット/.test(bodyNoBrave)) add('destroy', { side: 'opponent', ...spec });
    else if (/自分の/.test(bodyNoBrave) && /スピリット|ネクサス|アルティメット/.test(bodyNoBrave)) add('destroy', { side: 'own', ...spec });
    else if (!braveDestroyM && /相手の/.test(body)) add('destroy', { side: 'opponent', ...spec });
  }

  // 疲勞／重疲勞
  if (/疲労させる|重疲労させる/.test(body)) {
    const spec = parseTargetSpec(body);
    add('exhaust', {
      side: /この(?:スピリット|アルティメット|ブレイヴ)を疲労/.test(body) ? 'self' : (/自分の/.test(body) && !/相手の/.test(body) ? 'own' : 'opponent'),
      ...spec,
      // 批次16：対象状態条件（回復なら疲労/疲労なら重疲労、回復なら
      // 重疲労/疲労ならデッキ下は bottomDeck exhaustedOnly で判定）
      heavyIfExhausted: /回復状態なら、?疲労させ、疲労状態なら、?重疲労させる/.test(body),
      heavy: /回復状態なら重疲労させ、疲労状態ならデッキの下に戻す/.test(body),
    });
  }

  // 回復（refresh）
  if (/この(?:スピリット|アルティメット|ブレイヴ)は回復する|この(?:スピリット|アルティメット|ブレイヴ)を回復/.test(body)) {
    add('refresh', { side: 'self', count: 1 });
  } else if (/回復させる|回復できる/.test(body) && /自分の/.test(body)) {
    add('refresh', { side: 'own', ...parseTargetSpec(body) });
  }

  // 回手牌／回牌庫底
  if (/手札に戻す/.test(body) && /相手の/.test(body)) {
    add('bounce', { side: 'opponent', ...parseTargetSpec(body) });
  }
  if (/デッキの下に戻す/.test(body) && /相手の/.test(body)) {
    add('bottomDeck', { side: 'opponent', ...parseTargetSpec(body) });
  }

  // 棄卻區回手牌
  if (/トラッシュ/.test(body) && /手札に戻す|手札に加える/.test(body) && !/相手のトラッシュ/.test(body)) {
    add('trashToHand', { ...parseTargetSpec(body),
      ...(/除外されている[^。]*手札に加える/.test(body) ? { from: 'exile' } : {}) });
  }

  // 從棄卻區／手牌免費召喚
  if (/コストを支払わずに召喚|コストを支払わずに召喚\/配置/.test(body)) {
    const from = /除外されている/.test(body) ? 'exile' : /トラッシュ/.test(body) ? 'trash' : /手札/.test(body) ? 'hand' : 'self';
    add('summonFree', { from, ...parseTargetSpec(body) });
  }

  // 核心：虛空→儲備／自己身上／生命
  m = body.match(/ボイドからコア(\d+)個を自分のリザーブに置く/);
  if (m) add('coreToReserve', { count: Number(m[1]) });
  m = body.match(/ボイドからコア(\d+)個をこの(?:スピリット|ネクサス|アルティメット|ブレイヴ)に置く/);
  if (m) add('coreToSelf', { count: Number(m[1]) });
  m = body.match(/ボイドからコア(\d+)個を自分のライフに置く/);
  if (m) add('coreToLife', { count: Number(m[1]) });

  // 核心：移除對手場上／儲備核心
  m = body.match(/相手の(?:スピリット|アルティメット|ネクサス).{0,30}?コア(\d+)個を相手のリザーブに置く/);
  if (m) add('coreRemove', { side: 'opponent', count: Number(m[1]), to: 'reserve', ...parseTargetSpec(body) });
  m = body.match(/相手のリザーブのコア(\d+)個をトラッシュに置く/);
  if (m) add('coreTrashReserve', { count: Number(m[1]) });

  // BP 增減（含「〜1体につきBP+N」的連續型）
  const perCount = body.match(/(.+?)1体につき、この(?:スピリット|アルティメット)をBP\+(\d+)/);
  if (perCount) {
    add('bpPerCount', { amount: Number(perCount[2]), perText: perCount[1] });
  } else {
    m = body.match(/この(?:スピリット|アルティメット|ブレイヴ)をBP\+(\d+)/);
    if (m) add('bpModify', { side: 'self', amount: Number(m[1]) });
    m = body.match(/自分のスピリット(\d+)体を指定する。このターン中、それをBP\+(\d+)/);
    if (m) add('bpModify', { side: 'own', count: Number(m[1]), amount: Number(m[2]) });
    m = body.match(/相手のスピリット(\d+)体を指定する。このターン中、それら?をBP-(\d+)/);
    if (m) add('bpModify', { side: 'opponent', count: Number(m[1]), amount: -Number(m[2]) });
    m = body.match(/それをBP\+(\d+)/);
    if (m && !actions.some((a) => a.type === 'bpModify')) add('bpModify', { side: 'own', count: 1, amount: Number(m[1]) });
    m = body.match(/それら?をBP-(\d+)/);
    if (m && !actions.some((a) => a.type === 'bpModify')) add('bpModify', { side: 'opponent', count: 1, amount: -Number(m[1]) });
  }

  // 牌庫頂送棄卻（自己／對手）
  m = body.match(/相手のデッキの上から(\d+)枚をトラッシュに置く/);
  if (m) add('mill', { side: 'opponent', count: Number(m[1]) });
  m = body.match(/自分のデッキの上から(\d+)枚をトラッシュに置く/);
  if (m) add('mill', { side: 'own', count: Number(m[1]) });

  // 搜尋加入手牌（簡化：依系統／費用條件挑一張，找不到就抽1）
  if (/デッキ/.test(body) && /手札に加える/.test(body) && !/トラッシュ/.test(body)) {
    add('search', { ...parseTargetSpec(body) });
  }

  // 對手棄手牌
  m = body.match(/相手の手札(\d+)枚を破棄/);
  if (m) add('discardOpponentHand', { count: Number(m[1]) });

  // 不被攔截／強制攔截（激突）
  if (/ブロックされない/.test(body)) add('unblockable', { side: /自分のスピリット/.test(body) ? 'own' : 'self' });
  if (/可能ならブロックする/.test(body)) add('clash', { side: 'self' });

  // 攻擊／攔截限制（連續型，canCombat 檢查）
  // 注意範圍：相手のスピリットは〜できない 是對對手的限制，不是自身限制；
  // 「アタック/ブロックできない」効果を受けている 只是引用該狀態，不產生限制。
  {
    const stripped = body.replace(/「アタック\/ブロックできない」/g, '');
    if (/アタック\/ブロックできない|アタックできない|ブロックできない|アタックとブロックができない|ブロックができない|アタックができない/.test(stripped)
        && !/なければブロックできない|なければアタックできない/.test(stripped)) {
      const bpCond = stripped.match(/BP(\d+)以下なら/);
      const cannotAttack = /アタック(?:\/ブロック|とブロック)?(?:が)?できない/.test(stripped);
      const cannotBlock = /(?:アタック\/|アタックと)?ブロック(?:が)?できない/.test(stripped);
      const oppAll = /相手の(?:スピリット|アルティメット)(?:\/アルティメット)?すべては[^。]{0,20}できない/.test(stripped)
        || /(?:BP\d+以下|コア\d+個|コスト\d+以上|コスト\d+以下)の相手の(?:スピリット|アルティメット)(?:すべて)?は[^。]{0,20}できない/.test(stripped);
      const oppTarget = !oppAll && (/相手の(?:スピリット|アルティメット)(?:\/アルティメット)?(\d+)体は[^。]{0,20}できない/.test(stripped)
        || (/相手の(?:スピリット|アルティメット)[^。]{0,40}指定する/.test(stripped)
            && /(?:それは|そのスピリットは|指定されたスピリットは)[^。]{0,25}できない/.test(stripped)));
      if (oppAll) {
        add('combatRestriction', { cannotAttack, cannotBlock, bpMax: null, scope: 'opponentAll' });
      } else if (oppTarget) {
        const cnt = stripped.match(/相手の(?:スピリット|アルティメット)(?:\/アルティメット)?(\d+)体は/);
        add('combatLock', {
          side: 'opponent', count: cnt ? Number(cnt[1]) : 1,
          cannotAttack, cannotBlock, ...parseTargetSpec(stripped),
        });
      } else if (!/相手は[^。]{0,30}ブロックできない/.test(stripped)) {
        add('combatRestriction', {
          cannotAttack, cannotBlock,
          bpMax: bpCond ? Number(bpCond[1]) : null,
          scope: /自分の(?:スピリット|アルティメット)すべては/.test(stripped) ? 'ownAll' : 'self',
          spiritStateOnly: /スピリット状態のとき/.test(stripped),
        });
      }
    }
  }

  // 生命傷害／回復（直接指定型）
  m = body.match(/相手のライフを(\d+)つ減らす/);
  if (m) add('lifeDamage', { count: Number(m[1]) });

  // 補充模式（覆蓋率分析後加入）
  m = body.match(/(\d+)枚ドロー/);
  if (m && !actions.some((a) => a.type === 'draw')) add('draw', { count: Number(m[1]) });
  m = body.match(/デッキの上から(\d+)枚を破棄/);
  if (m && !actions.some((a) => a.type === 'mill')) add('mill', { side: /相手のデッキ/.test(body) ? 'opponent' : 'own', count: Number(m[1]) });
  if (/コア(\d+)個をリザーブに置く/.test(body) && /相手の/.test(body) && !actions.some((a) => a.type === 'coreRemove')) {
    add('coreRemove', { side: 'opponent', count: Number(body.match(/コア(\d+)個をリザーブに置く/)[1]), to: 'reserve', ...parseTargetSpec(body) });
  }
  if (/トラッシュ/.test(body) && /それを召喚する|それを召喚できる/.test(body) && !actions.some((a) => a.type === 'summonFree')) {
    add('summonFree', { from: 'trash', ...parseTargetSpec(body) });
  }
  if (/効果を受けない|破壊されない/.test(body)) add('protection', { side: 'self' });
  m = body.match(/シンボル(\d+)つを追加/);
  if (m) add('symbolAdd', { count: Number(m[1]) });
  m = body.match(/カウント\+(\d+)/);
  if (m) add('counterAdd', { count: Number(m[1]) });
  if (/オープン/.test(body) && /手札/.test(body) && !actions.some((a) => a.type === 'search')) {
    add('search', { ...parseTargetSpec(body) });
  }

  // ---- 覆蓋率擴充批次 ----
  // 全體 BP 增減
  m = body.match(/自分のスピリットすべてをBP\+(\d+)/);
  if (m) add('bpModify', { side: 'own', all: true, amount: Number(m[1]) });
  m = body.match(/相手のスピリットすべてをBP-(\d+)/);
  if (m) add('bpModify', { side: 'opponent', all: true, amount: -Number(m[1]) });
  // 單體 BP 增減（直接指定型）
  m = body.match(/自分のスピリット(\d+)体をBP\+(\d+)/);
  if (m && !actions.some((a) => a.type === 'bpModify')) add('bpModify', { side: 'own', count: Number(m[1]), amount: Number(m[2]) });
  m = body.match(/相手のスピリット(\d+)体をBP-(\d+)/);
  if (m && !actions.some((a) => a.type === 'bpModify')) add('bpModify', { side: 'opponent', count: Number(m[1]), amount: -Number(m[2]) });
  // 核心放到自己精靈／據點
  m = body.match(/ボイドからコア(\d+)個を自分のスピリット(\d+)体に置く/);
  if (m) add('coreToOwnSpirit', { count: Number(m[1]), targets: Number(m[2]) });
  m = body.match(/このネクサスにコア\+(\d+)/);
  if (m) add('coreToSelf', { count: Number(m[1]) });
  m = body.match(/自分の合体スピリットに置く|自分のスピリットにコア(\d+)個を置く/);
  if (m && !actions.some((a) => a.type === 'coreToOwnSpirit')) add('coreToOwnSpirit', { count: Number(m[1] || 1), targets: 1 });
  // 移除核心變體
  if (/コア(\d+)個を相手のトラッシュに置く/.test(body) && !actions.some((a) => a.type === 'coreRemove')) {
    add('coreRemove', { side: 'opponent', count: Number(body.match(/コア(\d+)個を相手のトラッシュに置く/)[1]), to: 'trash', ...parseTargetSpec(body) });
  }
  if (/フィールドのコア(\d+)個をリザーブに置く/.test(body) && !actions.some((a) => a.type === 'coreRemove')) {
    add('coreRemove', { side: 'opponent', count: Number(body.match(/フィールドのコア(\d+)個をリザーブに置く/)[1]), to: 'reserve', ...parseTargetSpec(body) });
  }
  // 生命核心移除＝生命傷害
  m = body.match(/相手のライフのコア(\d+)個を相手のリザーブに置く/);
  if (m) add('lifeDamage', { count: Number(m[1]) });
  // 付費召喚（手牌／棄卻區）
  if (/(?:コストを支払って|コスト支払って|\d+コスト支払って)召喚/.test(body)
      && !actions.some((a) => a.type === 'summonFree')) {
    const from = /トラッシュ/.test(body) ? 'trash' : 'hand';
    const pay = body.match(/(\d+)コスト支払って/);
    add('summonPaid', { from, payCost: pay ? Number(pay[1]) : null, ...parseTargetSpec(body) });
  }
  // Token 召喚
  m = body.match(/トークンの「([^」]+)」(\d+)体を出す|「([^」]+)」(\d+)体をトークンとして出す/);
  if (m) add('summonToken', { name: m[1] || m[3], count: Number(m[2] || m[4] || 1) });
  // 指定攻擊
  if (/指定してアタックできる/.test(body)) add('designatedAttack', { side: 'self' });
  // 自己棄手牌
  m = body.match(/自分の手札(\d+)枚を破棄/);
  if (m) add('discardOwnHand', { count: Number(m[1]) });
  // 靜態限制／保護變體（引擎即時檢查或標記）
  if (/バースト効果を発揮できない/.test(body)) add('burstLock', { side: 'opponent' });
  if (/アタックステップを終了できない/.test(body)) add('attackStepLock', { side: 'self' });
  if (/フィールドに残ることができる/.test(body)) add('survive', { side: 'self' });
  if (/EXシンボルを除外し軽減/.test(body)) add('exAlleviation', { side: 'self' });
  if (/残ったカードは破棄する/.test(body) && actions.some((a) => a.type === 'search')) {
    add('searchLeftoverTrash', {});
  }

  // ---- 覆蓋率擴充批次 3 ----
  const has = (type) => actions.some((a) => a.type === type);
  // 煌臨定義條款（引擎煌臨機制已處理）
  if (/対象の自分の(?:スピリット|ネクサス|アルティメット)に手札から重ねる/.test(body)) {
    add('kourinDefinition', {});
  }
  // 團隊／OC／魂狀態等靜態標記
  if (/【チーム：/.test(body)) add('teamMarker', {});
  if (/【OC中/.test(body)) add('ocMarker', {});
  if (/【魂状態】|【契約煌臨元】/.test(body)) add('soulMarker', {});
  if (/【セット中】/.test(body) && !actions.length) add('setMarker', {});
  if (/ターンに\d+回しか使えない|ターンに1回しか使えない/.test(body) && !actions.length) add('onceLimit', {});
  if (/【チェンジ】|【アクセル】/.test(body)) add('changeMarker', {});
  // BP 增減動詞變體（BP+Nする／BP-Nし）
  m = body.match(/スピリット(\d+)体をBP\+(\d+)(?:する|し)/);
  if (m && !has('bpModify')) add('bpModify', { side: /相手の/.test(body) ? 'opponent' : 'own', count: Number(m[1]), amount: Number(m[2]) });
  m = body.match(/スピリット(\d+)体をBP-(\d+)(?:する|し)/);
  if (m && !has('bpModify')) add('bpModify', { side: 'opponent', count: Number(m[1]), amount: -Number(m[2]) });
  m = body.match(/この(?:スピリット|アルティメット)をBP-(\d+)/);
  if (m && !has('bpModify')) add('bpModify', { side: 'self', amount: -Number(m[1]) });
  // 召喚變體
  if (/リザーブから使用することで召喚できる|リザーブから.*召喚できる/.test(body) && !has('summonPaid')) {
    add('summonPaid', { from: 'hand', payCost: null, ...parseTargetSpec(body) });
  }
  if (/手札から召喚する|手札から召喚できる/.test(body) && !has('summonFree') && !has('summonPaid')) {
    const pay = body.match(/(\d+)コスト支払って/);
    add(pay ? 'summonPaid' : 'summonFree', { from: 'hand', payCost: pay ? Number(pay[1]) : null, ...parseTargetSpec(body) });
  }
  if (/破壊されたとき召喚できる|破壊されたとき.*召喚/.test(body) && !has('summonFree')) {
    add('summonFree', { from: 'hand', ...parseTargetSpec(body) });
  }
  if (/召喚できる/.test(body) && !has('summonFree') && !has('summonPaid') && !actions.length) {
    add('summonFree', { from: /トラッシュ/.test(body) ? 'trash' : 'hand', ...parseTargetSpec(body) });
  }
  // 核心放到自己精靈變體
  m = body.match(/コア(\d+)個を自分のスピリットに置く/);
  if (m && !has('coreToOwnSpirit')) add('coreToOwnSpirit', { count: Number(m[1]), targets: 1 });
  m = body.match(/ボイドからコア(\d+)個を自分のトラッシュに置く/);
  if (m) add('coreToTrash', { count: Number(m[1]) });
  // 保護變體
  if (/手札\/デッキに戻らない|フィールドから手札に戻らない|破壊されず|効果で破壊されない|コアは\d+個より少なくならない/.test(body)) {
    add('protection', { side: 'self' });
  }
  if (/創界神ネクサス対象の効果しか受けない/.test(body)) add('protection', { side: 'self' });
  // Lv 視為最高
  if (/最高Lvとして扱う|Lv\dとして扱う/.test(body)) add('lvTreat', {});
  // 破棄變體
  m = body.match(/相手の手札(\d+)枚を(?:内容を見ないで)?破棄/);
  if (m && !has('discardOpponentHand')) add('discardOpponentHand', { count: Number(m[1]) });
  m = body.match(/相手のデッキを上から(\d+)枚破棄/);
  if (m && !has('mill')) add('mill', { side: 'opponent', count: Number(m[1]) });
  if (/Lvと同じ枚数破棄|枚数.*破棄する/.test(body) && !has('mill')) add('mill', { side: 'opponent', count: 2 });
  // 費用變更
  m = body.match(/コスト(\d+)にする|コスト(\d+)にできる/);
  if (m) add('costSet', { cost: Number(m[1] || m[2]) });
  // Flash 效果發揮
  if (/フラッシュ効果を発揮する/.test(body)) add('flashTrigger', {});
  // 疲勞狀態可攔截
  if (/疲労状態でブロックできる/.test(body)) add('exhaustedBlock', { side: 'self' });
  // 色／符號視為
  if (/色とシンボルは.+としても扱う|シンボルは.+としても扱う|色は.+としても扱う/.test(body)) {
    add('colorSymbolTreat', {});
  }
  if (/軽減シンボルすべてを満たす|シンボル.*軽減/.test(body) && !actions.length) add('alleviationTreat', {});
  // 回復變體
  if (/このスピリットは回復できる|回復できる/.test(body) && !has('refresh')) {
    add('refresh', { side: 'self', count: 1 });
  }
  // 強制攔截變體
  if (/必ずブロックする|可能ならば必ずブロック|可能ならブロック/.test(body) && !has('clash')) {
    add('clash', { side: 'self' });
  }
  // 生命核心送棄核
  m = body.match(/相手のライフのコア(\d+)個をトラッシュに置く/);
  if (m && !has('lifeDamage')) add('lifeDamage', { count: Number(m[1]) });
  // 爆發條件忽略發動
  if (/バースト条件を無視して発動できる/.test(body)) add('burstIgnoreCondition', {});
  // 裏返し／オープン破棄
  if (/裏返せる|裏返す/.test(body)) add('flipMarker', {});
  if (/オープンできる/.test(body) && !has('search')) add('search', { ...parseTargetSpec(body) });
  // 批次30：開啟後召喚/配置/破棄去向（その中…召喚する/配置する/破棄する）
  // 以前只有 summonFree:hand 誤來源或無動作；補 search 讓引擎依
  // destination 從開啟池選卡（co-action summonFree 由引擎抑制）。
  if (/デッキ[^。]*オープン/.test(body)
      && /その中[^。]*(?:召喚|配置|破棄する)/.test(body) && !has('search')) {
    const nameM = body.match(/その中[^。]*?(?:カードの|カード名：)「([^」]+)」/);
    add('search', { ...parseTargetSpec(body),
      ...(nameM ? { nameContains: nameM[1] } : {}) });
  }
  // 手札加入變體
  if (/手札に加える/.test(body) && !has('search') && !has('trashToHand')) {
    add('search', { ...parseTargetSpec(body) });
  }
  // 回手牌變體（自己）
  if (/自分のスピリット.*手札に戻す|手札に戻せる/.test(body) && !has('bounce')) {
    add('bounce', { side: /相手の/.test(body) ? 'opponent' : 'own', ...parseTargetSpec(body) });
  }
  // 疲勞變體
  if (/疲労状態にする/.test(body) && !has('exhaust')) {
    add('exhaust', { side: /相手の/.test(body) ? 'opponent' : 'own', ...parseTargetSpec(body) });
  }
  // 計數變體
  if (/カウントを\+|カウント\+\d+できる/.test(body) && !has('counterAdd')) {
    add('counterAdd', { count: 1 });
  }


  // ---- 覆蓋率擴充批次 4：可能形（置ける/戻せる/疲労できる）與真結算動作 ----
  // 疲勞可能形
  if (/疲労できる|重疲労できる/.test(body) && !has('exhaust')) {
    add('exhaust', { side: /この(?:スピリット|アルティメット|ブレイヴ)を疲労/.test(body) ? 'self'
      : (/自分の/.test(body) && !/相手の/.test(body) ? 'own' : 'opponent'), ...parseTargetSpec(body) });
  }
  // 回牌庫底／回手牌可能形
  if (/デッキの下に戻せる|デッキの下に戻す/.test(body) && !has('bottomDeck')) {
    add('bottomDeck', { side: /自分の/.test(body) && !/相手の/.test(body) ? 'own' : 'opponent', ...parseTargetSpec(body) });
  }
  if (/手札に戻せる/.test(body) && !has('bounce')) {
    add('bounce', { side: /自分の/.test(body) && !/相手の/.test(body) ? 'own' : 'opponent', ...parseTargetSpec(body) });
  }
  // 自身破壞（バトル終了時、このスピリットを破壊する 等）
  if (/この(?:スピリット|アルティメット|ブレイヴ)を破壊する/.test(body) && !has('destroy')) {
    add('destroy', { side: 'self', count: 1 });
  }
  // 破壞（無所有格時預設對手）
  if (/破壊できる|破壊する/.test(body) && !has('destroy')
      && (!has('braveDestroy') || /(?:スピリット|ネクサス|アルティメット)(?:\d+体|すべて)/.test(body.replace(/(?:合体している|合体スピリット|合体アルティメット)[^。]{0,40}?ブレイヴ\d+つ/g, '')))
      && !/破壊されない|破壊時|破壊された/.test(body.replace(/『[^』]*』/g, ''))) {
    add('destroy', { side: /自分の/.test(body) && !/相手の/.test(body) ? 'own' : 'opponent', ...parseTargetSpec(body) });
  }
  // BP 全體／單體動詞變體（スピリット/アルティメット、BP±Nする）
  m = body.match(/(自分の|相手の)[^。]{0,30}すべてをBP([+-])(\d+)する/);
  if (m && !has('bpModify')) {
    add('bpModify', { side: m[1] === '自分の' ? 'own' : 'opponent', all: true,
      amount: (m[2] === '-' ? -1 : 1) * Number(m[3]) });
  }
  m = body.match(/(?:スピリット|アルティメット)(?:\/アルティメット)?(\d+)体をBP([+-])(\d+)する/);
  if (m && !has('bpModify')) {
    add('bpModify', { side: /相手の/.test(body) ? 'opponent' : 'own', count: Number(m[1]),
      amount: (m[2] === '-' ? -1 : 1) * Number(m[3]) });
  }
  // 核心+N（自身／自己場上卡）
  m = body.match(/この(?:スピリット|ネクサス|アルティメット|ブレイヴ)にコア\+(\d+)/);
  if (m && !has('coreToSelf')) add('coreToSelf', { count: Number(m[1]) });
  m = body.match(/自分の[^。]{0,30}?(\d+)つにコア\+(\d+)(?:する|できる)/)
    || body.match(/自分の(?:スピリット|ネクサス)にコア\+(\d+)(?:する|できる)/);
  if (m && !has('coreToOwnSpirit') && !has('coreToSelf')) {
    add('coreToOwnSpirit', { count: Number(m[2] || m[1]), targets: 1 });
  }
  // 虛空核心放置可能形
  m = body.match(/ボイドからコア(\d+)個を自分のリザーブに置(?:く|ける|くことができる)/);
  if (m && !has('coreToReserve')) add('coreToReserve', { count: Number(m[1]) });
  m = body.match(/ボイドからコア(\d+)個を自分のライフに置(?:く|ける|くことができる)/);
  if (m && !has('coreToLife')) add('coreToLife', { count: Number(m[1]) });
  m = body.match(/ボイドからコア(\d+)個をこの(?:スピリット|ネクサス|アルティメット|ブレイヴ)に置(?:く|ける|くことができる)/);
  if (m && !has('coreToSelf')) add('coreToSelf', { count: Number(m[1]) });
  m = body.match(/ボイドからコア(\d+)個を[^。]{0,40}?自分の(?:スピリット|ネクサス)[^。]{0,20}?に置(?:く|ける|くことができる)/);
  if (m && !has('coreToOwnSpirit') && !has('coreToSelf')) {
    add('coreToOwnSpirit', { count: Number(m[1]), targets: 1 });
  }
  // ソウルコア→生命
  if (/ソウルコア[^。]{0,20}自分のライフに置ける/.test(body) && !has('coreToLife')) {
    add('coreToLife', { count: 1 });
  }
  // 對手場上核心→虛空（移除）
  if (/相手の[^。]{0,40}?コア(\d+)個をボイドに置(?:く|ける)/.test(body) && !has('coreRemove')) {
    add('coreRemove', { side: 'opponent', count: Number(body.match(/相手の[^。]{0,40}?コア(\d+)個をボイドに置(?:く|ける)/)[1]),
      to: 'void', ...parseTargetSpec(body) });
  }
  if (/相手の[^。]{0,40}?コアすべてをボイドに置(?:く|ける)/.test(body) && !has('coreRemove')) {
    add('coreRemove', { side: 'opponent', count: 99, to: 'void', ...parseTargetSpec(body) });
  }
  // 場上核心→儲備可能形
  if (/フィールドのコア(\d+)個をリザーブに置ける/.test(body) && !has('coreRemove')) {
    add('coreRemove', { side: 'opponent', count: Number(body.match(/フィールドのコア(\d+)個をリザーブに置ける/)[1]),
      to: 'reserve', ...parseTargetSpec(body) });
  }
  // 牌庫破棄可能形／U觸發定義
  m = body.match(/(相手の|自分の)?デッキの上から(\d+)枚をトラッシュに置ける/);
  if (m && !has('mill')) add('mill', { side: m[1] === '自分の' ? 'own' : 'opponent', count: Number(m[2]) });
  if (/相手のデッキの\d+枚目をトラッシュに置く/.test(body) && !has('mill')) {
    add('mill', { side: 'opponent', count: 1 });
  }
  // 免費配置／付費配置（據點等）、Token 可能形
  if (/コストを支払わずに配置(?:できる|する)/.test(body) && !has('summonFree')) {
    add('summonFree', { from: /トラッシュ/.test(body) ? 'trash' : 'hand', ...parseTargetSpec(body) });
  }
  if (/手札にある[^。]{0,40}配置できる/.test(body) && !has('summonFree') && !has('summonPaid')) {
    add('summonPaid', { from: 'hand', payCost: null, ...parseTargetSpec(body) });
  }
  m = body.match(/トークンの「([^」]+)」(\d+)体を出せる/);
  if (m && !has('summonToken')) add('summonToken', { name: m[1], count: Number(m[2]) });
  // 自身召喚（爆發/棄卻區等）
  if (/この(?:スピリット)?カードを(?:コストを支払わずに)?召喚する/.test(body)
      && !has('summonFree') && !has('summonPaid')) {
    add('summonFree', { from: 'self', count: 1 });
  }
  // 手牌設置爆發／破棄對手爆發
  if (/バースト効果を持つカード\d*枚?をセットできる/.test(body)) add('setBurstHand', { count: 1 });
  m = body.match(/相手のバースト(\d+)つを破棄/);
  if (m) add('destroyOpponentBurst', { count: Number(m[1]) });
  // 指定攻擊變體
  if (/指定し、そのスピリットにアタックできる/.test(body) && !has('designatedAttack')) {
    add('designatedAttack', { side: 'self' });
  }
  // 強制攔截（對手必須攔截）
  if (/相手は[^。]{0,20}可能なら[^。]{0,20}ブロックする/.test(body) && !has('clash')) {
    add('clash', { side: 'self' });
  }
  // 覺醒：自己場上核心移到自身
  if (/自分のスピリットのコアを、?好きなだけこのスピリットに置く/.test(body)) {
    add('coreAwaken', {});
  }
  // 牌庫不被破棄（mill 保護，引擎檢查）
  if (/デッキは破棄されない/.test(body)) add('millProtection', { side: 'self' });
  // 對手爆發效果不發揮
  if (/相手のバースト効果は発揮されない|バースト効果は発揮されない/.test(body) && !has('burstLock')) {
    add('burstLock', { side: 'opponent' });
  }
  // 費用增加（連續型，playCost 檢查對手場上）
  m = body.match(/相手の[^。]{0,40}コストを?\+(\d+)する/)
    || body.match(/相手の[^。]{0,40}Lvコストを?\+(\d+)する/);
  if (m) add('costUp', { amount: Number(m[1]), side: 'opponent' });
  // 系統／卡名視為（引擎目標與條件判定使用）
  m = body.match(/このカードは系統[:：]?「([^」]+)」を持つ/);
  if (m) add('familyTreat', { family: m[1] });
  m = body.match(/カード名[:：「]([^」]+)」としても扱う/);
  if (m) add('nameTreat', { name: m[1] });
  // 召喚條件（playCard 強制檢查）
  if (/召喚条件[:：]/.test(body)) add('summonCondition', {});
  // 棄卻區的自己回手牌
  if (/トラッシュに置かれたこのカードは手札に加えられる/.test(body) && !has('trashToHand')) {
    add('trashToHand', { count: 1 });
  }
  // 攻擊步驟結束
  if (/アタックステップを終了する/.test(body)) add('endAttackStep', {});


  // ---- 覆蓋率擴充批次 4b ----
  // 指定した対象へのコア配置／除去（それに置く・それのコアをリザーブに）
  m = body.match(/ボイドからコア(\d+)個(?:ずつ)?をそれら?に置く/);
  if (m && !has('coreToOwnSpirit')) add('coreToOwnSpirit', { count: Number(m[1]), targets: 1 });
  m = body.match(/ボイドからコア(\d+)個を[^。]{0,50}?自分の[^。]{0,30}?(?:スピリット|ネクサス)(\d+)体に置く/);
  if (m && !has('coreToOwnSpirit')) add('coreToOwnSpirit', { count: Number(m[1]), targets: Number(m[2]) });
  if (/それら?の[^。]{0,20}?コア(\d+)個(?:ずつ)?をリザーブに置く/.test(body) && !has('coreRemove')) {
    const cnt = Number(body.match(/それら?の[^。]{0,20}?コア(\d+)個(?:ずつ)?をリザーブに置く/)[1]);
    const tgt = body.match(/相手のスピリット(\d+)体を指定/);
    add('coreRemove', { side: 'opponent', count: cnt, targets: tgt ? Number(tgt[1]) : 1, to: 'reserve', ...parseTargetSpec(body) });
  }
  if (/コアが(\d+)個になるようにリザーブに置く/.test(body) && !has('coreRemove')) {
    add('coreRemove', { ...parseTargetSpec(body), side: 'opponent', count: 99,
      keepCores: Number(body.match(/コアが(\d+)個になるように/)[1]), to: 'reserve' });
  }
  // 迷彩（指定時需付費）＝目標保護近似
  if (/指定する時、\d+コスト支払わなければ指定できない/.test(body)) add('protection', { side: 'self' });
  // ソウルマジック使用條件
  m = body.match(/ソウルマジック[:：](赤|緑|紫|白|青|黄)/);
  if (m) add('soulMagic', { color: COLOR_JA[m[1]] });
  // 據點擬人化（スピリットとして扱う）
  if (/スピリットとして扱う/.test(body) && /ネクサス/.test(body)) add('animateNexus', {});
  // 手牌魔法 Flash 免費使用
  if (/マジックカード\d*枚?のフラッシュ効果をコストを支払わずに使用/.test(body)) add('freeMagicHand', {});
  // 煌臨定義變體（スピリット/ネクサス）
  if (/対象の自分のスピリット\/ネクサスに手札から重ねる/.test(body) && !has('kourinDefinition')) {
    add('kourinDefinition', {});
  }
  // 同名卡棄手牌
  m = body.match(/同じカード名のカード(\d+)枚を破棄できる/);
  if (m && !has('discardOwnHand')) add('discardOwnHand', { count: Number(m[1]) });
  // 軽減シンボルを満たす
  if (/軽減シンボル\d*つ?を満たす/.test(body)) add('alleviationTreat', {});
  // 相手バースト発動不可
  if (/相手のバーストは発動できない|相手はバーストを発動できない/.test(body) && !has('burstLock')) {
    add('burstLock', { side: 'opponent' });
  }
  // 抽牌枚數增加（連續型）
  m = body.match(/ドローの枚数を\+(\d+)枚する/);
  if (m) add('drawBonus', { count: Number(m[1]) });
  // 自身回手牌
  if (/このスピリットは手札に戻ることができる/.test(body) && !has('bounce')) {
    add('bounce', { side: 'self', count: 1 });
  }
  // 核心下限保護
  m = body.match(/コアは、?相手の効果で(\d+)個より少なくならない/);
  if (m) add('coreProtection', { minCores: Number(m[1]) });
  // 設置中不被破棄
  if (/セットしているこのカードは相手によって破棄されない/.test(body)) add('protection', { side: 'self' });
  // 轉召（召喚時犧牲核心，playCard 處理）
  if (/転召[:：]/.test(body)) add('tensho', {});
  // 覺醒變體
  if (/コアを好きなだけこのスピリット上に置く/.test(body) && !has('coreAwaken')) add('coreAwaken', {});
  // 棄核區核心→生命
  m = body.match(/トラッシュのコア(\d+)個までを自分のライフに/);
  if (m && !has('coreToLife')) add('coreToLife', { count: Number(m[1]), fromTrash: true });
  // Sバースト即時發動
  if (/Ｓバースト\d*つ?をただちに発動させる|Sバースト\d*つ?をただちに発動させる/.test(body)) {
    add('activateOwnBurst', {});
  }
  // 牌組張數上限例外（組牌驗證使用）
  if (/デッキに何枚でも入れることができる/.test(body)) add('deckLimitExempt', {});

  // ---- 覆蓋率擴充批次 5 ----
  // 原則：只補真結算動作；〔...〕啟動費用與「〜することで」費用子句不當效果解析，
  // 避免把費用灌成效果。B 為去除啟動費用標記後的內文。
  const B = body.replace(/〔[^〕]*〕/g, '');
  const coreActionExists = () => actions.some((a) =>
    ['coreToReserve', 'coreToSelf', 'coreToLife', 'coreToTrash', 'coreToOwnSpirit',
     'coreRemove', 'coreTrashReserve', 'lifeDamage', 'counterAdd'].includes(a.type));

  // 核心搬移通用型：來源（虛空/棄核/儲備/對手場上/對手生命）→ 目的地
  // 虛空 → 自己場上（指定/那隻/具名/任意精靈據點上）
  m = B.match(/ボイドからコア(\d+)個(?:まで|ずつ)?を([^。]{0,60}?)に置(?:く|ける|くことができる)/);
  if (m && !/することで/.test(B.slice(m.index, m.index + m[0].length + 4))) {
    const dest = m[2];
    const n = Number(m[1]);
    if (/自分のトラッシュ/.test(dest) && !has('coreToTrash')) add('coreToTrash', { count: n });
    else if (/カウント/.test(dest) && !has('counterAdd')) add('counterAdd', { count: n });
    else if (/自分のライフ/.test(dest) && !has('coreToLife')) add('coreToLife', { count: n });
    else if (/自分のリザーブ/.test(dest) && !has('coreToReserve')) add('coreToReserve', { count: n });
    else if (/この(?:スピリット|ネクサス|アルティメット|ブレイヴ)/.test(dest) && !has('coreToSelf')) add('coreToSelf', { count: n });
    else if (!has('coreToOwnSpirit') && !has('coreToSelf')
        && (/自分の/.test(dest) || /それら?|その/.test(dest) || /スピリット|ネクサス/.test(dest))) {
      const tgt = dest.match(/(\d+)体|(\d+)つ/);
      add('coreToOwnSpirit', { count: n, targets: tgt ? Number(tgt[1] || tgt[2]) : 1, ...parseTargetSpec(dest) });
    }
  }
  // 虛空 → 場上卡「上に置く」型
  m = B.match(/ボイドからコア(\d+)個を([^。]{0,40}?)(?:の)?上に置(?:く|ける)/);
  if (m && !has('coreToOwnSpirit') && !has('coreToSelf')) {
    if (/この(?:スピリット|ネクサス|アルティメット)/.test(m[2])) add('coreToSelf', { count: Number(m[1]) });
    else add('coreToOwnSpirit', { count: Number(m[1]), targets: 1 });
  }
  // 自己棄核區核心 → 自己場上/儲備/生命
  m = B.match(/自分のトラッシュ(?:にある|の)[^。]{0,20}?コア(\d+)個(?:まで|ずつ)?を([^。]{0,50}?)に置(?:く|ける)/)
    || B.match(/自分のトラッシュのコアすべてを([^。]{0,40}?)に(?:好きなだけ)?置(?:く|ける)/);
  if (m && !has('coreFromTrash')) {
    const all = /すべて/.test(m[0]);
    const dest = m[2] || m[1];
    add('coreFromTrash', {
      count: all ? 99 : Number(m[1]),
      dest: /リザーブ/.test(dest) ? 'reserve' : /ライフ/.test(dest) ? 'life' : 'field',
      targets: 1,
    });
  }
  // 自己儲備核心 → 棄核/生命/場上（非費用子句）
  m = B.match(/自分のリザーブのコア(\d+)個を([^。]{0,40}?)に置(?:く|ける)/);
  if (m && !/することで/.test(B.slice(m.index, m.index + m[0].length + 4)) && !has('coreFromReserve')) {
    add('coreFromReserve', {
      count: Number(m[1]),
      dest: /トラッシュ/.test(m[2]) ? 'trash' : /ライフ/.test(m[2]) ? 'life' : 'field',
      targets: 1,
    });
  }
  // 對手生命核心 → 儲備/棄核/虛空（置ける型與目的地變體）
  m = B.match(/相手のライフのコア(\d+)個を(?:相手の)?(リザーブ|トラッシュ|ボイド)に置(?:く|ける)/);
  if (m && !has('lifeDamage')) {
    add('lifeDamage', { count: Number(m[1]), to: m[2] === 'トラッシュ' ? 'trash' : m[2] === 'ボイド' ? 'void' : 'reserve' });
  }
  // 對手場上核心移除：指定體數/全體/各自保留K個
  m = B.match(/相手の(?:スピリット|アルティメット|ネクサス)(?:\/アルティメット|\/ネクサス)?(\d+)体のコアを、それぞれ(\d+)個(?:だけ)?になるように(?:相手の)?(リザーブ|トラッシュ)に置(?:く|ける)/)
    || B.match(/相手の(?:スピリット|アルティメット|ネクサス)(?:\/アルティメット)?すべてのコアを、?それぞれ(\d+)個(?:だけ)?になるように(?:相手の)?(リザーブ|トラッシュ)に置(?:く|ける)/);
  if (m && !has('coreRemove')) {
    const all = /すべて/.test(m[0]);
    add('coreRemove', {
      ...parseTargetSpec(B),
      side: 'opponent', count: 99, keepCores: Number(all ? m[1] : m[2]),
      targets: all ? 99 : Number(m[1]), all,
      to: (all ? m[2] : m[3]) === 'トラッシュ' ? 'trash' : 'reserve',
    });
  }
  m = B.match(/相手の(?:スピリット|アルティメット|ネクサス)(?:\/アルティメット|\/ネクサス)?(\d+)?(?:体|つ)?(?:すべて)?のコア(?:(\d+)個(?:ずつ)?|すべて)を(?:相手の)?(トラッシュ|リザーブ|ボイド)に置(?:く|ける)/);
  if (m && !has('coreRemove') && !/することで/.test(B.slice(m.index, m.index + m[0].length + 4))) {
    add('coreRemove', {
      ...parseTargetSpec(B),
      side: 'opponent', count: m[2] ? Number(m[2]) : 99,
      targets: /すべて/.test(m[0].split('のコア')[0]) ? 99 : (m[1] ? Number(m[1]) : 1),
      all: /すべて/.test(m[0].split('のコア')[0]),
      to: m[3] === 'トラッシュ' ? 'trash' : m[3] === 'ボイド' ? 'void' : 'reserve',
    });
  }
  // 對手自己把核心放到棄核/儲備（相手が〜に置く）
  m = B.match(/相手のスピリットのコア(\d+)個を、?相手が(トラッシュ|リザーブ)に置く/);
  if (m && !has('coreRemove')) {
    add('coreRemove', { side: 'opponent', count: Number(m[1]), targets: 1, to: m[2] === 'トラッシュ' ? 'trash' : 'reserve' });
  }
  // 對手儲備核心 → 棄核（可能形）
  m = B.match(/相手のリザーブのコア(\d+)個を(?:相手の)?トラッシュに置(?:く|ける)/);
  if (m && !has('coreTrashReserve')) add('coreTrashReserve', { count: Number(m[1]) });
  // 計數區放置（儲備/棄核的靈魂核心 → 計數）
  if (/カウントエリアに置(?:く|ける)/.test(B) && !has('counterAdd')) add('counterAdd', { count: 1 });
  m = B.match(/カウントを\+(\d+)(?:する|できる)?/);
  if (m && !has('counterAdd')) add('counterAdd', { count: Number(m[1]) });
  // 生命補到 N
  m = B.match(/自分のライフが(\d+)になるように、?ボイドからコアを置く/);
  if (m && !has('coreToLife')) add('coreToLife', { count: 0, toTotal: Number(m[1]) });

  // 連續形動詞（破壊し、/手札に戻し、/疲労させ、等）
  if (/破壊(?:し|でき)[、て]/.test(B) && !has('destroy')
      && (!has('braveDestroy') || /(?:スピリット|ネクサス|アルティメット)(?:\d+体|すべて)/.test(B.replace(/(?:合体している|合体スピリット|合体アルティメット)[^。]{0,40}?ブレイヴ\d+つ/g, '')))
      && !/破壊されない|破壊された/.test(B)) {
    add('destroy', { side: /自分の/.test(B) && !/相手の/.test(B) ? 'own' : 'opponent', ...parseTargetSpec(B) });
  }
  if (/手札に戻し[、て]/.test(B) && !has('bounce')) {
    add('bounce', { side: /相手の/.test(B) ? 'opponent' : 'own', ...parseTargetSpec(B) });
  }
  if (/デッキの下に戻し[、て]/.test(B) && !has('bottomDeck')) {
    add('bottomDeck', { side: /自分の/.test(B) && !/相手の/.test(B) ? 'own' : 'opponent', ...parseTargetSpec(B) });
  }
  // BP 增減通用型（そのスピリット/具名/指定對象をBP±Nする）
  m = B.match(/(?:そのスピリット|そのアルティメット|それら?|自分の「[^」]+」\d*体?|自分のスピリット\d*体?)をBP\+(\d+)する/);
  if (m && !has('bpModify')) add('bpModify', { side: 'own', count: 1, amount: Number(m[1]) });
  m = B.match(/(?:相手のスピリット|相手のアルティメット|そのスピリット|それら?)をBP-(\d+)する/);
  if (m && !has('bpModify')) add('bpModify', { side: 'opponent', count: 1, amount: -Number(m[1]) });
  // BP 固定值（相手のスピリット1体をBP1000にする）
  m = B.match(/(相手の|自分の)?(?:スピリット|アルティメット)(?:\/アルティメット)?(\d+)体をBP(\d+)にする/);
  if (m && !has('bpSet')) {
    add('bpSet', { side: m[1] === '自分の' ? 'own' : 'opponent', count: Number(m[2]), bp: Number(m[3]) });
  }

  // 抽牌變體：手札補到 N／依數量抽／抽牌張數增加
  m = B.match(/手札が(\d+)枚になるようにドロー/);
  if (m && !has('draw')) add('drawTo', { total: Number(m[1]) });
  m = B.match(/(相手の|自分の)?疲労状態のスピリット1体につき(\d+)枚[^。]{0,25}ドロー/);
  if (m && !has('draw')) add('drawPerExhausted', { side: m[1] === '自分の' ? 'own' : 'opponent', per: Number(m[2]) });
  m = B.match(/ドローする枚数を\+(\d+)枚する/);
  if (m && !has('drawBonus')) add('drawBonus', { count: Number(m[1]) });

  // 牌庫破棄/除外變體
  m = B.match(/(相手の|自分の)?デッキを上から(\d+)枚破棄/);
  if (m && !has('mill')) add('mill', { side: m[1] === '相手の' ? 'opponent' : 'own', count: Number(m[2]) });
  m = B.match(/(相手の|自分の)?デッキ(?:を|の上から)[^。]{0,20}?(\d+)枚[^。]{0,15}ゲームから除外/);
  if (m && !has('exileDeck')) add('exileDeck', { side: m[1] === '相手の' ? 'opponent' : 'own', count: Number(m[2]) });
  // 對手牌庫上 N 張裏向き放到精靈下（近似：破棄）
  m = B.match(/相手のデッキの上からカード(\d+)枚を裏向きで/);
  if (m && !has('mill')) add('mill', { side: 'opponent', count: Number(m[1]) });
  // 自己手牌+牌庫合計 N 張送棄卻（費用型也真結算：送棄卻後續效果另有動作）
  m = B.match(/自分の手札とデッキの上から合計(\d+)枚をトラッシュに置ける/);
  if (m && !has('mill')) add('mill', { side: 'own', count: Number(m[1]) });
  // 手札棄到 N 張以下
  m = B.match(/(お互い|相手|自分)[^。]{0,20}手札が(\d+)枚以下になるように[^。]{0,20}破棄/);
  if (m && !has('discardDownTo')) {
    add('discardDownTo', { side: m[1] === 'お互い' ? 'both' : m[1] === '相手' ? 'opponent' : 'own', total: Number(m[2]) });
  }
  // 對手手牌指定種類破棄（看手牌挑魔法等）
  if (/相手の手札[^。]{0,40}(?:マジックカード|スピリットカード|カード)(\d+)枚を破棄/.test(B) && !has('discardOpponentHand')) {
    const dm = B.match(/相手の手札[^。]{0,40}?(マジックカード|スピリットカード|カード)(\d+)枚を破棄/);
    add('discardOpponentHand', { count: Number(dm[2]), filterType: dm[1] === 'マジックカード' ? 'magic' : dm[1] === 'スピリットカード' ? 'spirit' : null });
  }

  // 召喚/配置變體
  if (/(?:トラッシュ|手札)(?:にある|の)[^。]{0,60}を召喚する/.test(B)
      && !has('summonFree') && !has('summonPaid')) {
    add('summonFree', { from: /トラッシュ/.test(B) ? 'trash' : 'hand', ...parseTargetSpec(B) });
  }
  if (/魂状態のこのカードは配置できる/.test(B)) add('deploySoulSelf', {});
  else if (/配置(?:できる|する)/.test(B) && !has('summonFree') && !has('summonPaid')
      && !/配置できない|配置したとき/.test(B)) {
    const from = /除外されている/.test(B) ? 'exile' : /トラッシュ/.test(B) ? 'trash' : /魂状態/.test(B) ? 'soul' : 'hand';
    add('deployFree', { from, ...parseTargetSpec(B) });
  }
  // 指定攻擊變體
  if (/指定してアタックする/.test(B) && !has('designatedAttack')) add('designatedAttack', { side: 'self' });
  if (/ブロックされなかったものとして扱う/.test(B) && !has('unblockable')) add('unblockable', { side: 'self' });

  // ---- 批次 5b：留場/回手、限制/無效、視為、符號、強化 ----
  // 留場（破壞/離場時留在場上）：狀態與適用範圍，引擎在 _destroy 檢查
  if (/フィールドに残(?:る|す|ることができる)/.test(B) && !has('survive')) {
    const fam = B.match(/系統[:：]?「([^」]+)」を持つ自分の/);
    add('survive', {
      state: /疲労状態でフィールドに残/.test(B) ? 'exhausted'
        : /回復状態でフィールドに残/.test(B) ? 'refreshed' : 'same',
      scope: /自分の(?:スピリット|ネクサス|アルティメット)(?:\/アルティメット)?すべては/.test(B) ? 'ownAll'
        : fam ? 'ownFamily' : /自分の「[^」]+」/.test(B) ? 'ownNamed' : 'self',
      family: fam ? fam[1] : null,
      name: (B.match(/カード名に「([^」]+)」と入っている自分の/) || B.match(/自分の「([^」]+)」[^。]{0,20}フィールドに残/) || [])[1] || null,
      effectOnly: /相手の効果で(?:破壊|フィールドを離れ)/.test(B),
      oncePerTurn: /ターンに1回/.test(B),
    });
  }
  // 回手牌（破壞時回手／自身回手／使用過的魔法回手）
  if (/使用したマジックカードすべては手札に戻る/.test(B)) add('magicReturn', {});
  else if (/手札に戻る/.test(B) && !has('bounce')) {
    add('returnToHand', {
      scope: /自分の(?:スピリット|アルティメット)すべては/.test(B) ? 'ownAll' : 'self',
      onDestroy: /破壊されたとき手札に戻る|破壊されるとき[^。]{0,15}手札に戻る/.test(B),
    });
  }
  if (/フィールドに戻る/.test(B) && !has('survive')) {
    add('survive', {
      state: /疲労状態で[^。]{0,15}フィールドに戻る/.test(B) ? 'exhausted'
        : /回復状態で[^。]{0,15}フィールドに戻る/.test(B) ? 'refreshed' : 'same',
      scope: 'self', family: null, name: null, effectOnly: false, oncePerTurn: /ターンに1回/.test(B),
    });
  }
  // Brave 分離/回手
  if (/ブレイヴ\d+つを分離/.test(B)) add('separateBraveEffect', { side: /相手の/.test(B) ? 'opponent' : 'own' });
  if (/ブレイヴ\d+つを手札に戻/.test(B) && !has('bounce')) add('braveBounce', {});

  // 效果無效化（連續型，_fireEffects 檢查；含召喚時限定/破壞時限定）
  if (/効果(?:すべて)?は発揮されない|効果を発揮させない/.test(B) && !has('effectNegation')) {
    add('effectNegation', {
      scope: /相手の[^。]{0,40}すべて/.test(B) ? 'opponentAll'
        : /お互いの[^。]{0,30}すべて/.test(B) ? 'bothAll'
        : /自分の[^。]{0,40}すべて/.test(B) ? 'ownAll' : 'self',
      triggerOnly: /召喚時』?効果は発揮されない/.test(B) ? 'summon'
        : /破壊した相手の/.test(B) ? 'destroyed' : null,
    });
  }
  if (/その効果を無効にする|効果を無効にする/.test(B)) add('negateEffect', {});
  // 再觸發效果（召喚時效果/關鍵字效果/神技・契約技）
  if (/召喚時効果\d*つ?を発揮(?:する|できる)/.test(B)) add('retriggerSummon', {});
  else if (/【(?:神技|契約技)】\d*つ?を[^。]{0,30}発揮(?:する|できる)/.test(B)) add('retriggerNexus', {});
  else if (/このスピリットの【([^】]+)】を発揮できる/.test(B)) {
    add('retriggerKeyword', { keyword: B.match(/このスピリットの【([^】]+)】を発揮できる/)[1] });
  }

  // 打出限制（召喚/配置/魔法使用/手札使用）：playCard 與 canAffordPlay 檢查
  {
    const rest = B.match(/(相手は|お互い、?|お互いは)([^。]{0,60}?)(召喚できない|配置できない|マジックカードを使用できない|手札のカードを使用できない)/);
    if (rest && !has('playRestriction')) {
      const seg = rest[2];
      const costMax = seg.match(/コスト(\d+)以下/);
      const costMin = seg.match(/コスト(\d+)以上/);
      const costs = seg.match(/コスト(\d+(?:\/\d+)+)/);
      add('playRestriction', {
        target: rest[1].startsWith('相手') ? 'opponent' : 'both',
        kind: rest[3].includes('マジック') ? 'magic' : rest[3].includes('手札') ? 'any'
          : rest[3].includes('配置') ? 'nexus' : 'summon',
        types: /ブレイヴ/.test(seg) && !/スピリット/.test(seg) ? ['brave']
          : /スピリット/.test(seg) && !/ブレイヴ/.test(seg) ? ['spirit', 'ultimate'] : null,
        costMax: costMax ? Number(costMax[1]) : null,
        costMin: costMin ? Number(costMin[1]) : null,
        costs: costs ? costs[1].split('/').map(Number) : null,
        freeOnly: /コストを支払わずに|コストを支払わなければ/.test(seg),
        oncePerTurn: /ターンに1回しか/.test(B),
      });
    }
    if (/ターンに1回しかマジックカードを使用できない/.test(B) && !has('playRestriction')) {
      add('playRestriction', { target: 'opponent', kind: 'magic', types: null, costMax: null, costMin: null, costs: null, freeOnly: false, oncePerTurn: true });
    }
  }
  // 合體限制 / 雙 Brave
  if (/合体できない/.test(B)) {
    const cm = B.match(/コスト(\d+)以下/);
    add('combineRestriction', { costMax: cm ? Number(cm[1]) : null, both: /お互い/.test(B) });
  }
  m = B.match(/ブレイヴ(\d+)つまでと合体できる/);
  if (m) add('braveCapacity', { count: Number(m[1]) });
  // 回復限制（refresh 步驟檢查）
  if (/回復できない/.test(B) && !has('refreshRestriction')) {
    add('refreshRestriction', {
      scope: /お互いの/.test(B) ? 'both' : /相手の/.test(B) ? 'opponent' : /自分の/.test(B) ? 'own' : 'self',
    });
  }
  // 攻擊/攔截限制變體（アタックとブロックができない等）
  if (/アタックとブロックができない|アタック\/ブロックができない|ブロックができない|アタックができない/.test(B)
      && !has('combatRestriction') && !has('combatLock')) {
    add('combatRestriction', {
      cannotAttack: /アタック/.test(B), cannotBlock: /ブロック/.test(B), bpMax: null,
      scope: 'self', spiritStateOnly: /スピリット状態のとき/.test(B),
    });
  }
  // 牌庫破棄保護變體
  if (/デッキは破棄され(?:ず|ない)|デッキは[^。]{0,10}破棄されない/.test(B) && !has('millProtection')) {
    add('millProtection', { side: /お互いのデッキ/.test(B) ? 'both' : 'self' });
  }
  // 生命保護（不減/上限）：戰鬥傷害與效果傷害檢查
  if (/ライフは[^。]{0,45}(?:減らない|しか減らない|しか減らされない)/.test(B) && !has('lifeProtection')) {
    const cap = B.match(/(\d+)(?:まで)?しか減ら(?:ない|されない)/);
    const atkCore = B.match(/コア(\d+)個以下の相手の(?:スピリット|アルティメット)/);
    const atkBp = B.match(/BP(\d+)以下の(?:スピリット|相手のスピリット)/);
    const atkSym = B.match(/シンボル(\d+)つ以上(?:を持つ|の)(?:相手の)?スピリット/);
    add('lifeProtection', {
      cap: cap ? Number(cap[1]) : 0,
      perTurn: /ターンごとに|ターン中/.test(B),
      attackOnly: /アタックでは|アタックごとに|アタックによって/.test(B),
      attackerCoreMax: atkCore ? Number(atkCore[1]) : null,
      attackerBpMax: atkBp ? Number(atkBp[1]) : null,
      attackerSymbolMin: atkSym ? Number(atkSym[1]) : null,
      both: /お互いのライフ/.test(B),
    });
  }
  if (/ライフのコアは、?リザーブではなくトラッシュに置かれる/.test(B)) add('lifeCoreToTrash', {});
  // 手札保護 / 核心下限變體 / 指定保護
  if (/手札は相手の効果を受け/.test(B)) add('handProtection', {});
  m = B.match(/コアは[^。]{0,20}?(\d+)個以下にならない/)
    || B.match(/コアの数は[^。]{0,25}?(\d+)個より少なくならない/)
    || B.match(/コアは、?(\d+)個より少なくならない/);
  if (m && !has('coreProtection')) add('coreProtection', { minCores: Number(m[1]) + (/以下にならない/.test(m[0]) ? 1 : 0) });
  if (/コアは[^。]{0,20}0個にならない/.test(B) && !has('coreProtection')) add('coreProtection', { minCores: 1 });
  if (/Lv1コストより少なくならない/.test(B) && !has('coreProtection')) add('coreProtection', { minCores: -1 }); // -1 = 最低Lv核心數
  if (/指定されない/.test(B) && !has('protection')) add('protection', { side: 'self' });
  // 爆發鎖定變體（お互い/色指定）
  if (/(?:お互いは|相手は)[^。]{0,20}バーストを発動できない/.test(B) && !has('burstLock')) {
    add('burstLock', { side: 'opponent' });
  }
  // 棄核核心回復限制（refresh 時核心不回儲備）
  if (/トラッシュのコアすべてを[^。]{0,15}リザーブに戻せない/.test(B)) add('coreReturnLock', { side: 'opponent' });

  // 視為：顏色/卡名包含/系統取得/魔法/Lv+1/費用
  m = B.match(/この(?:スピリット|カード|カード\/スピリット)は((?:赤|緑|紫|白|青|黄)(?:\/(?:赤|緑|紫|白|青|黄))*)(?:のスピリット)?としても扱う/);
  if (m) add('colorTreat', { colors: m[1].split('/').map((c) => COLOR_JA[c]) });
  m = B.match(/カード名に「([^」]+)」を含むものとしても扱う/);
  if (m && !has('nameTreat')) add('nameTreat', { name: m[1], contains: true });
  if (/系統[:：]?「[^」]+」(?:\/「[^」]+」)*を得る/.test(B)) {
    for (const fam of B.matchAll(/「([^」]+)」/g)) add('familyTreat', { family: fam[1] });
  }
  if (/マジックカードとしても扱う/.test(B)) add('magicTreat', {});
  m = B.match(/Lvを(\d+)つ上のものとして扱う/);
  if (m) add('lvTreat', { lvBonus: Number(m[1]) });
  m = B.match(/(?:トラッシュにある|手札にある)?この(?:スピリット)?カードはコスト(\d+)として扱う/);
  if (m && !has('costSet')) add('costSet', { cost: Number(m[1]) });
  if (/すべてのチームを持つ/.test(B)) add('teamMarker', { all: true });
  // 類型/關鍵字取得（條件判定 【X】を持つ 使用）
  m = B.match(/【タイプ：([^】]+)】/);
  if (m && !actions.length) add('keywordTreat', { keyword: 'タイプ：' + m[1] });
  m = B.match(/この(?:スピリット|カード)は【([^】：]+)(?:：[^】]*)?】を得る/);
  if (m) add('keywordTreat', { keyword: m[1] });
  // 費用增減變體
  m = B.match(/そのコストを-(\d+)する|召喚するとき[^。]{0,30}コストを-(\d+)する/);
  if (m && !has('costDown')) add('costDown', { amount: Number(m[1] || m[2]) });
  m = B.match(/(\d+)コスト余分に支払/);
  // 批次10：フラッシュ効果限定の余分費用は flashCostUp（playCost 攻擊步驟限定）
  if (m && !has('costUp') && !/フラッシュ効果を使うとき/.test(B)) {
    add('costUp', { amount: Number(m[1]), side: 'opponent' });
  }
  m = B.match(/合体条件をコスト(\d+)以上にする/);
  if (m) add('combineConditionUp', { costMin: Number(m[1]) });
  // 疲勞狀態召喚（自身/全體）
  if (/疲労状態で召喚する/.test(B)) {
    add('exhaustedSummon', { scope: /お互い|すべて/.test(B) ? 'both' : 'self' });
  }

  // 符號：追加（色符號）/固定張數/歸零/失去
  m = B.match(/（(?:赤|緑|紫|白|青|黄)のシンボル(\d+)つ）を追加する/);
  if (m && !has('symbolAdd')) add('symbolAdd', { count: Number(m[1]) });
  m = B.match(/(?:赤|緑|紫|白|青|黄)?シンボル(\d+)つに(?:固定する|する)/)
    || B.match(/シンボルを(\d+)にする/);
  if (m && !has('symbolSet')) {
    const symScope = /相手の[^。]{0,30}すべて/.test(B) ? 'opponentAll'
      : /自分のスピリット\d+体|そのスピリット|それを/.test(B) ? 'ownTarget' : 'self';
    add('symbolSet', {
      count: Number(m[1]), scope: symScope,
      side: symScope === 'ownTarget' ? 'own' : 'self',
    });
  }
  m = B.match(/シンボル(\d+)つを失う/);
  if (m && !has('symbolAdd')) add('symbolAdd', { count: -Number(m[1]), scope: 'opponentAll' });

  // 強化（自己效果數值提升）：引擎在結算對應動作時套用
  {
    const enh = B.match(/自分の「([^」]+)」の上限を\+(\d+)する/)
      || B.match(/自分の「([^」]+)」の体数を\+(\d+)体する/)
      || B.match(/自分の「([^」]+)」の枚数を\+(\d+)枚する/)
      || B.match(/自分の「([^」]+)」で[^。]{0,20}置くコアを\+(\d+)個する/);
    if (enh && !has('enhance')) {
      const label = enh[1];
      add('enhance', {
        kind: /BP破壊|破壊/.test(label) ? 'destroy'
          : /疲労/.test(label) ? 'exhaust'
          : /デッキ破棄/.test(label) ? 'mill'
          : /コア除去/.test(label) ? 'coreRemove' : 'other',
        amount: Number(enh[2]),
      });
    }
    const openEnh = B.match(/オープンするカードを(\d+)枚にする/) || B.match(/オープンする枚数を\+(\d+)枚する/);
    if (openEnh && !has('enhance')) add('enhance', { kind: 'open', amount: Number(openEnh[1]) });
    const namedEnh = B.match(/【([^】]+)】で指定された枚数を\+(\d+)枚する/);
    if (namedEnh && !has('enhance')) add('enhance', { kind: 'mill', amount: Number(namedEnh[2]) });
  }

  // 強制攻擊指定 / 效果喪失 / 戰鬥結束 / 爆發即時發動 / 免費魔法
  if (/相手のスピリット\d+体を指定(?:できる|する)。そのスピリットは[^。]{0,30}アタック(?:する|しなければならない)/.test(B)
      || /相手のスピリットすべては、?可能ならば?必ずアタックする/.test(B)) {
    add('forcedAttack', { side: 'opponent', all: /すべては/.test(B), count: 1, ...parseTargetSpec(B) });
  }
  if (/効果すべてを失[いう]/.test(B)) add('effectLoss', { side: 'opponent', count: 1 });
  if (/ただちにバトルを終了(?:できる|する)|バトルを終了できる/.test(B)) add('endBattle', {});
  if (/セットしているこのカードは[^。]{0,60}ただちに発動できる/.test(B)) add('burstActivateSelf', {});
  if (/自分のマジックカードすべてを、?コストを支払わずに使用できる/.test(B)) add('freeMagicUse', {});
  else if (/マジックカード\d*枚?を、?コストを支払わずに使用できる/.test(B) && !has('freeMagicHand')) {
    add('freeMagicHand', {});
  }

  // ---- 批次 5c：小模板 ----
  m = B.match(/この(?:カード|カード\/スピリット|スピリット)は「([^」]+)」としても扱う/);
  if (m && !has('nameTreat')) add('nameTreat', { name: m[1] });
  if (/このカードは系統[:：]?「[^」]+」(?:\/「[^」]+」)*を持つ/.test(B) && !has('familyTreat')) {
    for (const fam of B.matchAll(/「([^」]+)」/g)) add('familyTreat', { family: fam[1] });
  }
  m = B.match(/手札にあるこの(?:マジック)?カードをコスト(\d+)として扱う/);
  if (m && !has('costSet')) add('costSet', { cost: Number(m[1]) });
  m = B.match(/コスト(\d+)以下のスピリットのアタックでは、?お互いのライフは減らされない/);
  if (m && !has('lifeProtection')) {
    add('lifeProtection', { cap: 0, perTurn: false, attackOnly: true, attackerCostMax: Number(m[1]), both: true });
  }
  if (/自分のスピリットのコアを、このスピリットに好きなだけ置ける/.test(B) && !has('coreAwaken')) {
    add('coreAwaken', {});
  }
  if (/デッキに\d+枚まで入れることができる/.test(B)) add('deckLimitExempt', {});
  if (/合体条件を無視して合体できる/.test(B)) add('combineIgnoreCondition', {});
  if (/煌臨元になるとき条件を無視できる/.test(B)) add('kourinIgnoreCondition', {});
  if (/召喚条件を無視する/.test(B)) add('summonConditionIgnore', {});
  if (/自分のをトラッシュに置くかわりに、自分のライフに置ける/.test(B)) add('kourinLifeInstead', {});
  if (/【装填】/.test(B)) add('loadBrave', {});
  m = B.match(/自分の「([^」]+)」を-(\d+)する/);
  if (m && !has('enhance')) add('enhance', { kind: 'bpModify', amount: Number(m[2]) });


  // ---- 覆蓋率擴充批次 6：措辭變體真結算 ----
  // 核心：ボイドから、コアN個（逗號變體）／ずつ全體／省略所有格的棄核核心
  m = B.match(/ボイドから、?コア(\d+)個ずつを自分のスピリットすべての上に置(?:く|ける)/);
  if (m && !has('coreToOwnSpirit')) add('coreToOwnSpirit', { count: Number(m[1]), targets: 99, all: true });
  m = B.match(/ボイドから、?コア(\d+)個(?:まで)?を([^。]{0,60}?)に置(?:く|ける|くことができる)/);
  if (m && !coreActionExists()) {
    const dest = m[2]; const n = Number(m[1]);
    if (/トラッシュ/.test(dest)) add('coreToTrash', { count: n });
    else if (/ライフ/.test(dest)) add('coreToLife', { count: n });
    else if (/リザーブ/.test(dest)) add('coreToReserve', { count: n });
    else if (/この(?:スピリット|ネクサス|アルティメット|ブレイヴ)/.test(dest)) add('coreToSelf', { count: n });
    else if (/自分の|それら?|その|スピリット|ネクサス/.test(dest)) {
      const tgt = dest.match(/(\d+)体|(\d+)つ/);
      add('coreToOwnSpirit', { count: n, targets: tgt ? Number(tgt[1] || tgt[2]) : 1, ...parseTargetSpec(dest) });
    }
  }
  m = B.match(/(?:自分の)?トラッシュから、?コア(\d+)個を(?:自分の)?(リザーブ|ライフ)に置(?:く|ける)/);
  if (m && !has('coreFromTrash')) {
    add('coreFromTrash', { count: Number(m[1]), dest: m[2] === 'ライフ' ? 'life' : 'reserve', targets: 1 });
  }
  // 魂核心（資料缺字形）→生命：《封印時/中》定義條款與一般型
  if (/このスピリットのを自分のライフに置ける/.test(B) && !has('coreToLife')) {
    add('coreToLife', { count: 1, soulCore: true });
  }
  if (/リザーブのと自分のライフのコア(\d+)個を入れ替え/.test(B) && !has('coreToLife')) {
    add('coreToLife', { count: 0, soulSwap: true });
  }
  // 回牌庫頂（真結算 topDeck）
  if (/デッキの上に戻(?:す|せる|すことができる)/.test(B) && !has('topDeck') && !has('bounce')) {
    add('topDeck', {
      side: /相手の/.test(B) ? 'opponent' : /自分の/.test(B) ? 'own' : 'opponent',
      fromTrash: /トラッシュにある/.test(B),
      ...parseTargetSpec(B),
    });
  }
  // 手元に置く：對手場上卡移出戰場（近似回手）；自己卡回手元（近似回手）
  if (/(?:相手の)?(?:スピリット|アルティメット)(?:\/アルティメット)?(\d+)体を手元に置(?:く|ける)/.test(B) && !has('bounce')) {
    add('bounce', { side: 'opponent', count: Number(B.match(/(?:スピリット|アルティメット)(?:\/アルティメット)?(\d+)体を手元に置/)[1]), ...parseTargetSpec(B) });
  } else if (/自分のブレイヴ[^。]{0,20}手元に置ける/.test(B) && !has('braveBounce')) {
    add('braveBounce', {});
  } else if (/手元に置(?:く|ける)/.test(B) && !has('returnToHand') && !has('bounce')) {
    add('returnToHand', { scope: 'self', onDestroy: false });
  }
  if (/手元にあるこのカードはセットできる/.test(B) && !has('setFromZone')) {
    add('setFromZone', { from: 'hand', kind: 'burst', count: 1 });
  }
  // 設置爆發/幻影（手牌/棄卻區/自身）
  if (/セットできる/.test(B) && !has('setFromZone') && !has('setBurstHand')) {
    add('setFromZone', {
      from: /トラッシュ/.test(B) ? 'trash' : 'hand',
      kind: /ミラージュ/.test(B) ? 'mirage' : 'burst',
      count: 1, ...parseTargetSpec(B),
    });
  }
  // 棄卻區除外（批次30：張數/まで可少選/すべて不選/系統・色・費用規格
  // 只取除外句本身，避免條款其他句的數字與「すべて」誤判）
  if (/トラッシュ[^。]{0,40}ゲームから除外/.test(B) && !has('exileTrash')) {
    const s = B.split('。').find((x) => /トラッシュ/.test(x) && /ゲームから除外/.test(x)) || B;
    const cm = s.match(/(\d+)枚(まで)?[^。]*ゲームから除外/);
    const fam = s.match(/系統[:：]?「([^」]+)」/);
    const col = s.match(/(赤|緑|紫|白|青|黄)の(?:スピリット|ネクサス|カード)/);
    const costMax = s.match(/コスト(\d+)以下/);
    const costMin = s.match(/コスト(\d+)以上/);
    add('exileTrash', {
      side: /お互いのトラッシュ/.test(s) ? 'both'
        : /相手のトラッシュ/.test(s) ? 'opponent' : 'own',
      all: /トラッシュ[^。]*すべて[^。]*ゲームから除外|カードすべてをゲームから除外/.test(s),
      count: cm ? Number(cm[1]) : 1,
      optional: !!(cm && cm[2]) || /ゲームから除外できる/.test(s),
      ...(fam ? { family: fam[1] } : {}),
      ...(col ? { color: COLOR_JA[col[1]] } : {}),
      ...(costMax ? { costMax: Number(costMax[1]) } : {}),
      ...(costMin ? { costMin: Number(costMin[1]) } : {}),
    });
  }
  // 除外區來源選卡（批次30）：「除外されている…手札に加える/召喚/配置」
  // 全卡池此句型目前 0 條款（量化見批次30 回報），先支援解析與引擎
  // zone='exile'，避免日後新卡落入 search/trashToHand 誤結算。
  if (/除外されている[^。]*手札に加える/.test(B) && !has('trashToHand')) {
    add('trashToHand', { from: 'exile', ...parseTargetSpec(B), all: false });
  }
  if (/除外されている[^。]*(?:召喚する|召喚できる)/.test(B)
      && !has('summonFree') && !has('summonPaid')) {
    add('summonFree', { from: 'exile', ...parseTargetSpec(B), all: false });
  }
  if (/除外されている[^。]*配置(?:する|できる)/.test(B) && !has('deployFree')) {
    add('deployFree', { from: 'exile', ...parseTargetSpec(B), all: false });
  }
  // 對手場上魔法破棄
  if (/相手のフィールドにあるマジックカード(\d+)枚を破棄/.test(B) && !has('destroyOpponentBurst')) {
    add('destroyOpponentBurst', { count: Number(B.match(/マジックカード(\d+)枚を破棄/)[1]) });
  }
  // 全體回復變體
  if (/スピリットすべてを回復させる/.test(B) && !has('refresh')) {
    add('refresh', { side: 'own', all: true, count: 99, ...parseTargetSpec(B) });
  }
  // 保護變體：疲勞しない／バースト破棄されない／コア下限（相手の効果でN個以下にならない）
  if (/疲労しない/.test(B) && !has('protection')) add('protection', { side: 'self', noExhaust: true });
  if (/バーストは破棄されない/.test(B) && !has('protection')) add('protection', { side: 'self', burst: true });
  m = B.match(/コア(\d+)個以下にならない/);
  if (m && !has('coreProtection')) add('coreProtection', { minCores: Number(m[1]) + 1 });
  // 色/符號視為變體
  if (/シンボルとしても扱う|色を無いものとして扱う/.test(B) && !has('colorSymbolTreat')) {
    add('colorSymbolTreat', {});
  }
  // 組牌限制（組牌驗證標記）
  m = B.match(/デッキに(\d+)枚しか入れられない/);
  if (m) add('deckLimitMax', { count: Number(m[1]) });
  else if (/デッキに入れられない/.test(B)) add('deckLimitMax', { count: 0 });
  // 強化上限通用型（「BP破壊効果」の上限を+N／枚数・体数・置くコア）
  {
    const enh2 = B.match(/「([^」]+)」の上限を\+(\d+)する/)
      || B.match(/「([^」]+)」の(?:枚数|体数)を\+(\d+)(?:枚|体)する/)
      || B.match(/「([^」]+)」で[^。]{0,20}置くコアを\+(\d+)個する/);
    if (enh2 && !has('enhance')) {
      const label = enh2[1];
      add('enhance', {
        kind: /BP破壊|破壊/.test(label) ? 'destroy'
          : /疲労/.test(label) ? 'exhaust'
          : /デッキ破棄|破棄/.test(label) ? 'mill'
          : /コア除去/.test(label) ? 'coreRemove' : 'other',
        amount: Number(enh2[2]),
      });
    }
  }
  // 系統全體 Lv+1 視為
  m = B.match(/すべてのLvを、?(\d+)つ上のものとして扱う/);
  if (m && !has('lvTreat')) add('lvTreat', { lvBonus: Number(m[1]), scope: 'ownAll' });
  // 強制攻擊（最初にアタックしなければならない等）
  if (/アタックしなければならない/.test(B) && !has('forcedAttack')) {
    add('forcedAttack', { side: 'opponent', all: /すべて/.test(B), count: 1, ...parseTargetSpec(B) });
  }
  // 手札棄到 N 枚（相手は手札をN枚になるように破棄）
  m = B.match(/手札を(\d+)枚になるように破棄/);
  if (m && !has('discardDownTo')) {
    add('discardDownTo', { side: /相手/.test(B) ? 'opponent' : 'own', total: Number(m[1]) });
  }
  // 自身送棄卻（このスピリットを自分のトラッシュに置く）
  if (/この(?:スピリット|アルティメット|ブレイヴ)を自分のトラッシュに置く/.test(B) && !has('destroy')) {
    add('destroy', { side: 'self', count: 1 });
  }
  // 合體變體：条件を無視して合体できる／Nつまでと合体できる／ただちに合体できる
  if (/条件を無視して合体できる/.test(B) && !has('combineIgnoreCondition')) add('combineIgnoreCondition', {});
  m = B.match(/ブレイヴの「[^」]+」(\d+)つまでと合体できる/);
  if (m && !has('braveCapacity')) add('braveCapacity', { count: Number(m[1]) });
  if (/(?:ただちに合体できる|同じ状態で合体できる|他の自分のスピリットに[^。]{0,20}合体できる)/.test(B)
      && !has('combineEffect')) {
    add('combineEffect', {});
  }
  // 契約煌臨できる：引擎煌臨機制可執行（手牌契約卡疊到自己精靈）
  if (/《契約煌臨》できる/.test(B) && !has('contractKourinEffect')) {
    add('contractKourinEffect', {});
  }
  // 目標擴充（も対象にできる）：條件判定用標記
  if (/も対象にできる/.test(B) && !has('targetExpand')) add('targetExpand', {});
  // 效果取得/再發揮變體
  if (/効果すべてをLvを無視して得る|効果\d+つを発揮させる/.test(B) && !has('retriggerSummon')) {
    add('retriggerSummon', {});
  }
  if (/魂状態のこのカードは使用できる/.test(B) && !has('deploySoulSelf')) add('deploySoulSelf', {});
  // 限制標記（引擎即時檢查）：重複しない/回しか使えない/メインで使えない/防げない
  if (/この効果は重複しない|効果は重複しない/.test(B) && !actions.length) add('noStack', {});
  if (/ゲーム中に\d+回しか使えない|ターンに\d+回しか使えない/.test(B) && !actions.length) add('onceLimit', {});
  if (/メインステップで使えない/.test(B) && !actions.length) add('mainStepLock', {});
  if (/相手の効果では防げない/.test(B) && !actions.length) add('unpreventable', {});
  if (/コアを増やすことができない/.test(B) && !has('coreGainLock')) add('coreGainLock', { side: 'both' });
  // 分身說明條款（Token 規則，引擎 summonToken 已處理分身性質）
  if (/分身スピリットは/.test(B) && !actions.length) add('cloneMarker', {});
  // 關鍵字定義條款（神域/界放/合体中/封印）：啟動費用在〔...〕，本體為定義標記
  if (/【神域】|【界放[:：]|【合体中】|《封印[時中]》/.test(B) && !actions.length) add('keywordDefinition', {});

  // ---- 覆蓋率擴充批次 7：措辭變體真結算 ----
  // 原則同批次5/6：只補引擎已執行（_resolveAction）或即時檢查
  // （canCombat/playCost/protection 等）的動作類型。
  // 對手場上核心移除（相手のフィールドのコアN個を相手のリザーブに置く）
  m = B.match(/(?:相手の)?フィールドのコア(\d+)個を(?:相手の)?(リザーブ|トラッシュ|ボイド)に置(?:く|ける)/);
  if (m && !has('coreRemove') && !/自分のフィールド/.test(B)) {
    add('coreRemove', { side: 'opponent', count: Number(m[1]),
      to: m[2] === 'トラッシュ' ? 'trash' : m[2] === 'ボイド' ? 'void' : 'reserve',
      ...parseTargetSpec(B) });
  }
  // 疲勞動詞形（〜すべては疲労する／このスピリットは疲労する）
  if (!has('exhaust')) {
    if (/この(?:スピリット|アルティメット)は疲労する/.test(B)) {
      add('exhaust', { side: 'self', count: 1 });
    } else if (/(相手の|自分の)[^。]{0,40}スピリットすべては[^。]{0,30}疲労する/.test(B)) {
      add('exhaust', { side: /相手の[^。]{0,40}スピリットすべては/.test(B) ? 'opponent' : 'own',
        all: true, count: 99, ...parseTargetSpec(B) });
    }
  }
  // 回復動詞形（系統を持つ自分のスピリットは〜回復する／すべて回復する）
  if (!has('refresh')) {
    if (/自分のスピリットすべては[^。]{0,30}回復する/.test(B)) {
      add('refresh', { side: 'own', all: true, count: 99, ...parseTargetSpec(B) });
    } else if (/(?:自分のスピリットは|このスピリットが)[^。]{0,40}回復する/.test(B)) {
      add('refresh', { side: 'self', count: 1 });
    }
  }
  // BP 增減可能形（そのスピリット1体を、BP+Nでき／スピリット1体をBP+Nできる）
  m = B.match(/(?:そのスピリット|スピリット|アルティメット)(\d+)体を、?BP\+(\d+)(?:でき|できる)/);
  if (m && !has('bpModify')) {
    add('bpModify', { side: /相手の/.test(B) ? 'opponent' : 'own', count: Number(m[1]), amount: Number(m[2]) });
  }
  m = B.match(/(?:そのスピリット|スピリット|アルティメット)(\d+)体を、?BP-(\d+)(?:でき|できる|し)/);
  if (m && !has('bpModify')) {
    add('bpModify', { side: 'opponent', count: Number(m[1]), amount: -Number(m[2]) });
  }
  // 符號固定可能形（シンボルを青シンボル4つに固定できる）
  m = B.match(/シンボルを(?:赤|緑|紫|白|青|黄)?シンボル(\d+)つに固定できる/)
    || B.match(/シンボル(\d+)つに固定できる/);
  if (m && !has('symbolSet')) {
    const symScope = /相手の[^。]{0,30}すべて/.test(B) ? 'opponentAll'
      : /自分のスピリット\d+体|そのスピリット|それを/.test(B) ? 'ownTarget' : 'self';
    add('symbolSet', { count: Number(m[1]), scope: symScope,
      side: symScope === 'ownTarget' ? 'own' : 'self' });
  }
  // 留場可能形（その対象1体を疲労状態でフィールドに残せる／同じ状態で残せる）
  if (/フィールドに残(?:せる|すことができる)/.test(B) && !has('survive')) {
    const fam = B.match(/系統[:：]?「([^」]+)」を持つ自分の/);
    add('survive', {
      state: /疲労状態でフィールドに残/.test(B) ? 'exhausted'
        : /回復状態でフィールドに残/.test(B) ? 'refreshed' : 'same',
      scope: fam ? 'ownFamily'
        : /自分の「[^」]+」/.test(B) ? 'ownNamed' : 'self',
      family: fam ? fam[1] : null,
      name: (B.match(/自分の「([^」]+)」/) || [])[1] || null,
      effectOnly: /相手の効果で(?:破壊|フィールドを離れ)/.test(B),
      oncePerTurn: /ターンに1回/.test(B),
    });
  }
  // 回手牌變體（このスピリットを自分の手札に戻す／煌臨元の自分の〜手札に戻す）
  if (!has('bounce')) {
    if (/この(?:スピリット|アルティメット)を(?:自分の)?手札に戻す/.test(B)) {
      add('bounce', { side: 'self', count: 1 });
    } else if (/(?:煌臨元の)?自分の[^。]{0,40}手札に戻す/.test(B) && !/相手の/.test(B)) {
      add('bounce', { side: 'own', ...parseTargetSpec(B) });
    }
  }
  // 自身召喚卡種變體（このアルティメットカードを召喚する等）
  if (/この(?:アルティメット|ネクサス|ブレイヴ|スピリット)カードを(?:コストを支払わずに)?召喚(?:する|できる)/.test(B)
      && !has('summonFree') && !has('summonPaid')) {
    add('summonFree', { from: 'self', count: 1 });
  }
  // 關鍵字賦予（【X】を与える）：來源自身取得關鍵字（_instanceKeywords
  // 條件判定使用）；【激突】系同時給 clash（hasClash 即時檢查）。
  // 限制：賦予對象為全體時，引擎只讓來源自身取得（見回報限制）。
  m = B.match(/【([^】：]+)(?:：[^】]*)?】を与える/);
  if (m && !has('keywordTreat')) {
    add('keywordTreat', { keyword: m[1], give: true });
    if (/激突/.test(m[1]) && !has('clash')) add('clash', { side: 'self' });
  }
  // 視為變體：卡名包含／系統持有（を 持ち、）／系統+卡名同時視為
  m = B.match(/カード名に「([^」]+)」が入っているものとして扱う/);
  if (m && !has('nameTreat')) add('nameTreat', { name: m[1], contains: true });
  m = B.match(/系統[:：]?「([^」]+)」を持ち、/);
  if (m && !has('familyTreat')) add('familyTreat', { family: m[1] });
  m = B.match(/系統[:：]?「([^」]+)」を持つ「([^」]+)」としても扱う/);
  if (m) {
    if (!has('familyTreat')) add('familyTreat', { family: m[1] });
    if (!has('nameTreat')) add('nameTreat', { name: m[2] });
  }
  // 軽減視為變體（軽減シンボルすべてを黄として扱う／軽減シンボルを追加する）
  if (/軽減シンボル[^。]{0,20}として扱う|軽減シンボルを追加する/.test(B) && !has('alleviationTreat')) {
    add('alleviationTreat', {});
  }
  // 自身費用減少（手札にあるこのカードはコストを-Nする）：parseCardEffects
  // 依卡面費用換算成 costSet，playCost 真的套用。1体につき型數值不定，不補。
  m = B.match(/(?:手札にあるこの(?:マジック)?カードは|このカードは)[^。]{0,40}?コストを-(\d+)する/)
    || B.match(/このカードのコストを-(\d+)する/);
  if (m && !/につき/.test(B) && !has('costSet')) {
    // 通用 costDown 是場上全體減費，對「このカードのコストを-N」不正確，
    // 改成自身固定費用（costSet）才會在打出這張卡時真的套用。
    for (let i = actions.length - 1; i >= 0; i--) {
      if (actions[i].type === 'costDown') actions.splice(i, 1);
    }
    add('costDownSelf', { amount: Number(m[1]) });
  }
  // 打出限制變體：相手はカードを使用できない（無例外條件時）
  {
    const rest = B.match(/(相手は|お互いは)([^。]{0,40}?)カードを使用できない/);
    if (rest && !has('playRestriction') && !/以外|しか|コスト|マジック|スピリット|ネクサス|ブレイヴ/.test(rest[2])) {
      add('playRestriction', {
        target: rest[1].startsWith('相手') ? 'opponent' : 'both',
        kind: 'any', types: null, costMax: null, costMin: null, costs: null,
        freeOnly: false, oncePerTurn: false,
      });
    }
  }
  // 戰鬥限制變體：相手はブロック/アタックできない（無費用條件時）、雙方全體
  if (!has('combatRestriction') && !has('combatLock')) {
    if (/お互いの(?:スピリット|アルティメット)(?:\/アルティメット)?すべては[^。]{0,20}(アタック\/ブロック|アタック|ブロック)できない/.test(B)) {
      const cannotAttack = /アタック(?:\/ブロック)?できない/.test(B);
      const cannotBlock = /(?:アタック\/)?ブロックできない/.test(B);
      add('combatRestriction', { cannotAttack, cannotBlock, bpMax: null, scope: 'ownAll', spiritStateOnly: false });
      add('combatRestriction', { cannotAttack, cannotBlock, bpMax: null, scope: 'opponentAll', spiritStateOnly: false });
    } else if (/相手は[^。]{0,25}(アタック|ブロック)(?:宣言)?できない/.test(B)
        && !/なければ|でないと|するなら/.test(B)) {
      add('combatRestriction', {
        cannotAttack: /相手は[^。]{0,25}アタック(?:宣言)?できない/.test(B),
        cannotBlock: /相手は[^。]{0,25}ブロック(?:宣言)?できない/.test(B),
        bpMax: null, scope: 'opponentAll', spiritStateOnly: false,
      });
    }
  }
  // 保護變體：創界石對象限定／相手效果不破棄／相手效果不受
  if (/創界(?:神|石)ネクサス対象の効果しか受けない/.test(B) && !has('protection')) {
    add('protection', { side: 'self' });
  }
  if (/この(?:カード|スピリット|ネクサス)は、?相手の効果で破棄されない/.test(B) && !has('protection')) {
    add('protection', { side: 'self', burst: true });
  }
  if (/この(?:カード|スピリット)は、?相手の効果を受け(?:ず|ない)/.test(B) && !has('protection')) {
    add('protection', { side: 'self' });
  }
  // 核心下限變體：自分はこのスピリットのコアを0個にできない
  m = B.match(/この(?:スピリット|アルティメット)のコアを(\d+)個にできない/);
  if (m && !has('coreProtection')) add('coreProtection', { minCores: Number(m[1]) + 1 });
  // Brave 容量變體（ブレイヴ2つまでと、カード名：X2つまでと合体できる）
  m = B.match(/ブレイヴ(\d+)つまでと[^。]{0,40}合体できる/);
  if (m && !has('braveCapacity')) add('braveCapacity', { count: Number(m[1]) });
  // 煌臨條件無視變體（煌臨元になるとき、条件を無視できる）
  if (/煌臨元になるとき、?条件を無視できる/.test(B) && !has('kourinIgnoreCondition')) {
    add('kourinIgnoreCondition', {});
  }
  // 手牌魔法 Flash 免費使用變體（逗號分隔）
  if (/マジックカード\d*枚?のフラッシュ効果を、?コストを支払わずに使用/.test(B) && !has('freeMagicHand')) {
    add('freeMagicHand', {});
  }
  // 棄手牌變體：自己全部／雙方各N枚／相手は手札N枚を破棄
  if (/自分の手札すべてを破棄する/.test(B) && !has('discardOwnHand')) {
    add('discardOwnHand', { count: 99 });
  }
  m = B.match(/お互い、?[^。]{0,30}手札(\d+)枚を破棄/);
  if (m) {
    if (!has('discardOpponentHand')) add('discardOpponentHand', { count: Number(m[1]) });
    if (!has('discardOwnHand')) add('discardOwnHand', { count: Number(m[1]) });
  }
  m = B.match(/相手は手札(\d+)枚を破棄/);
  if (m && !has('discardOpponentHand')) add('discardOpponentHand', { count: Number(m[1]) });
  // 效果無效變體：自身效果不發揮（効果は発揮しない。）
  if (/^効果は発揮しない/.test(B) && !has('effectNegation')) {
    add('effectNegation', { scope: 'self', triggerOnly: null });
  }
  // 神技/契約技再發揮距離放寬（「ターンに1回」を無視して…ただちに発揮する）
  if (/【(?:神技|契約技)】\d*つ?を[^。]{0,45}発揮(?:する|できる)/.test(B) && !has('retriggerNexus')) {
    add('retriggerNexus', {});
  }

  // ---- 覆蓋率擴充批次 8：付費攻防限制／生命封鎖／交換／手牌費用 ----
  // 付費攔截/攻擊（相手は、コアN個をトラッシュに置かなければブロックできない）
  // 引擎 canCombat 判定付不付得起、declareAttack/declareBlock 真扣核心。
  m = B.match(/コア(\d+)個を(?:相手の|持ち主の)?(トラッシュ|ボイド)に置かなければ(ブロック|アタック)できない/);
  if (m && !has('combatPayRestriction')) {
    const costCond = B.match(/コスト(\d+)以下の(?:相手の|お互いの)?(?:スピリット|アルティメット)がアタックするとき/);
    add('combatPayRestriction', {
      mode: m[3] === 'ブロック' ? 'block' : 'attack',
      count: Number(m[1]),
      payFrom: /ライフのコア/.test(B) ? 'life'
        : /(?:スピリット|フィールド|ブロックするスピリット)のコア|スピリット\d*体のコア/.test(B) ? 'field' : 'reserve',
      to: m[2] === 'ボイド' ? 'void' : 'trash',
      costMax: costCond ? Number(costCond[1]) : null,
      uncombinedOnly: /合体していない(?:相手の)?スピリットがアタック/.test(B),
      ultimateOnly: /相手のアルティメットがアタックするとき/.test(B),
      nonBlueOnly: /青以外のスピリットがアタック/.test(B),
    });
  }
  // 疲勞狀態也可攔截（でも變體）
  if (/疲労状態でもブロックできる/.test(B) && !has('exhaustedBlock')) {
    add('exhaustedBlock', { side: 'self' });
  }
  // 核心下限（N個以下にされない）
  m = B.match(/コアを(\d+)個以下にされない/) || B.match(/コアは[^。]{0,25}?(\d+)個以下にされない/);
  if (m && !has('coreProtection')) add('coreProtection', { minCores: Number(m[1]) + 1 });
  // 無色視為
  if (/色(?:とシンボル)?を無色として扱う/.test(B) && !has('colorSymbolTreat')) {
    add('colorSymbolTreat', { colorless: true });
  }
  // 戰鬥結束變體（BPを比べずにバトルを終了させる）
  if (/バトルを終了させる|BPを比べずにバトルを終了/.test(B) && !has('endBattle')) {
    add('endBattle', {});
  }
  // 效果不發揮（指定對象→effectLoss；全體→effectNegation）
  if (/効果は発揮しない/.test(B) && !has('effectNegation') && !has('effectLoss')) {
    if (/すべて(?:の)?効果は発揮しない|すべての効果は発揮しない/.test(B)) {
      add('effectNegation', { scope: 'opponentAll', triggerOnly: null });
    } else if (/相手の/.test(B)) {
      add('effectLoss', { side: 'opponent', count: 1 });
    }
  }
  // 依對手手牌張數抽牌／自己手牌全棄（することで型）
  if (/相手の手札と同じ枚数ドロー/.test(B) && !has('drawEqualOpponent')) {
    add('drawEqualOpponent', {});
  }
  if (/自分の手札すべて[^。]{0,15}破棄することで/.test(B) && !has('discardOwnHand')) {
    add('discardOwnHand', { count: 99 });
  }
  // 目標擴充（対象をN体にする）
  m = B.match(/対象を(\d+)体にする/);
  if (m && !has('targetExpand')) add('targetExpand', { count: Number(m[1]) });
  // 界放關鍵字定義（【黄泉界放：1】等，爆發條款另行結算）
  if (/【[^】]*界放[:：]/.test(B) && !actions.length) add('keywordDefinition', {});
  // 回手/回牌庫保護（戻らず型）
  if (/(?:手札|デッキ)に戻らず|入れ替わらない/.test(B) && !has('protection')) {
    add('protection', { side: 'self' });
  }
  // 生命封鎖：指定對手精靈不能減生命／自身回復狀態時對手生命不減
  if (/ライフを減らせない/.test(B) && !has('lifeBlockTarget') && !has('lifeBlockSelf')) {
    if (/この(?:スピリット|アルティメット)/.test(B) && !/その(?:スピリット|アルティメット)/.test(B)) {
      add('lifeBlockSelf', { refreshedOnly: /回復状態の間/.test(B) });
    } else {
      add('lifeBlockTarget', { side: 'opponent', count: 1 });
    }
  }
  // BP 入れ替え（戰鬥中雙方）／核心入れ替え（指定2體）
  if (/バトルしている[^。]{0,25}BPを入れ替える/.test(B) && !has('bpSwapBattle')) {
    add('bpSwapBattle', {});
  }
  if (/指定した[^。]{0,25}コアすべてを入れ替える/.test(B) && !has('coreSwapOpponent')) {
    add('coreSwapOpponent', { count: 2 });
  }
  // 與手牌入れ替え（このスピリットと手札のXを同じ状態で入れ替える）
  if (/このスピリットと[^。]{0,60}手札[^。]{0,60}入れ替える/.test(B) && !has('swapWithHand')) {
    add('swapWithHand', { ...parseTargetSpec(B) });
  }
  // Flash 優先權先行
  if (/フラッシュタイミングを先に行う/.test(B) && !has('flashPriorityFirst')) {
    add('flashPriorityFirst', {});
  }
  // 手牌費用修正（場上條款掃描 playCost 套用）：具名/系統/顏色種類減費與固定
  m = B.match(/手札にある(?:自分の)?(?:カード名[:：]?)?「([^」]+)」のコストを-(\d+)する/);
  if (m && !has('costDownNamed')) add('costDownNamed', { name: m[1], amount: Number(m[2]) });
  m = B.match(/自分の手札にある(赤|緑|紫|白|青|黄)の(マジック|スピリット|ネクサス|ブレイヴ)カードすべてのコストを-(\d+)する/);
  if (m && !has('costDownNamed')) {
    add('costDownNamed', {
      color: COLOR_JA[m[1]],
      cardType: { マジック: 'magic', スピリット: 'spirit', ネクサス: 'nexus', ブレイヴ: 'brave' }[m[2]],
      amount: Number(m[3]),
    });
  }
  m = B.match(/手札にある系統[:：]?「([^」]+)」を持つ[^。]{0,25}カードすべてのコストを(\d+)にする/);
  if (m && !has('costSetNamed')) add('costSetNamed', { family: m[1], cost: Number(m[2]) });
  m = B.match(/お互いの手札にあるカードすべてのコストを(\d+)にする/);
  if (m && !has('costSetNamed')) add('costSetNamed', { both: true, cost: Number(m[1]) });
  // 無色扱い變體＋指定色全體破壞（色を指定し、その色のすべてを破壊する）
  if (/色を無色として扱い/.test(B) && !has('colorSymbolTreat')) {
    add('colorSymbolTreat', { colorless: true });
  }
  if (/指定した色の[^。]{0,30}すべてを破壊する/.test(B) && !has('destroy')) {
    add('destroy', { side: 'opponent', all: true, count: 99 });
  }
  // 使用限制（『自分のアタックステップ』でしか使えない等，playCard 檢查）
  if (/でしか使えない|本来のコストを支払わなければ使えず/.test(B) && !has('useRestriction')) {
    add('useRestriction', {
      step: clause.trigger === 'attackStepOwn' ? 'attackStepOwn'
        : clause.trigger === 'attackStepOpp' ? 'attackStepOpp' : null,
      originalCostOnly: /本来のコストを支払わなければ/.test(B),
    });
  }
  // 自身效果再發揮（『煌臨時』効果を発揮できる，trigger 引用被拆掉後的形）
  if (/このスピリットの効果を発揮できる/.test(B) && !has('retriggerSummon')) {
    add('retriggerSummon', {});
  }
  // 入れ替えられる變體（手札/トラッシュの同名系カードと入れ替え）
  if (/このスピリットは[^。]{0,60}入れ替えられる/.test(B) && !has('swapWithHand')) {
    const nameM = B.match(/カード名に「([^」]+)」を含む/);
    add('swapWithHand', {
      fromTrashOrHand: /トラッシュ/.test(B),
      nameContains: nameM ? nameM[1] : null,
      ...parseTargetSpec(B),
    });
  }
  // 自身費用依對手計數減少（相手のカウント1につきコスト-1，playCost 動態套用）
  if (/手札にあるこのカードは、相手のカウント\d+につき、コストを-\d+する/.test(B)
      && !has('costDownPerCounter')) {
    add('costDownPerCounter', { per: 'oppCounter', amount: 1 });
  }

  // ---- 覆蓋率擴充批次 9：措辭變體真結算 ----
  // 付費攔截變體：破壞/疲勞自己精靈・棄手牌才能攔截（canCombat 判定
  // 付不付得起、declareBlock 真支付；攻擊中條件由 _combatPayDue 既有邏輯）
  m = B.match(/相手は、?(?:疲労状態の)?相手のスピリット(?:\/アルティメット)?(\d+)体を(破壊し|疲労させ)なければブロックできない/)
    || B.match(/相手は、?相手の手札(\d+)枚を破棄しなければブロックできない/);
  if (m && !has('combatPayRestriction')) {
    add('combatPayRestriction', {
      mode: 'block', count: Number(m[1]),
      payKind: m[2] === '破壊し' ? 'destroyOwn' : m[2] === '疲労させ' ? 'exhaustOwn' : 'discardHand',
      payFrom: 'reserve', to: 'trash',
      costMax: null, uncombinedOnly: false, ultimateOnly: false, nonBlueOnly: false,
      exhaustedOnly: /疲労状態の相手のスピリット/.test(B),
    });
  }
  // Flash 免費魔法變體（フラッシュタイミングでコストを支払わずに使用できる）
  if (/フラッシュタイミングでコストを支払わずに使用できる/.test(B)
      && !has('freeMagicHand') && !has('freeMagicUse')) {
    if (/マジックカードすべてを、?フラッシュタイミング/.test(B)) add('freeMagicUse', {});
    else add('freeMagicHand', { color: (B.match(/(赤|緑|紫|白|青|黄)のマジックカード/) || [])[1]
      ? COLOR_JA[B.match(/(赤|緑|紫|白|青|黄)のマジックカード/)[1]] : null });
  }
  // 煌臨元追加（このスピリット/手札・棄卻區卡を〜の下に煌臨元カードとして追加）
  if (/煌臨元カードとして(?:好きなだけ)?追加できる/.test(B) && !has('kourinSourceAdd')) {
    const nameM = B.match(/自分の「([^」]+)」/) || B.match(/カード名に「([^」]+)」を含む/);
    add('kourinSourceAdd', {
      self: /このスピリットを、?[^。]{0,40}下に煌臨元/.test(B),
      toSelf: /このスピリットの下に煌臨元/.test(B),
      from: /トラッシュ/.test(B) && !/手札/.test(B) ? 'trash'
        : /手札/.test(B) ? 'hand' : 'field',
      family: (B.match(/系統[:：]?「([^」]+)」を持つ(?:カード|スピリットカード|マジックカード)/) || [])[1] || null,
      name: nameM ? nameM[1] : null,
      all: /好きなだけ追加できる/.test(B),
      ...parseTargetSpec(B),
    });
  }
  // 手牌卡煌臨重疊（このスピリットに《煌臨》で重ねられる）
  if (/このスピリットに《[^》]*煌臨》で重ねられる/.test(B) && !has('kourinFromHand')) {
    add('kourinFromHand', { ...parseTargetSpec(B) });
  }
  // 核心移除連用形/語序變體（コアN個をリザーブに置き、消滅したとき…／
  // コアを、N個だけになるように相手のリザーブに置く／コアN個を、相手の
  // スピリットN体からトラッシュに置く）
  m = B.match(/相手の(?:スピリット|アルティメット)(?:\/アルティメット)?(\d+)体のコアを、?(\d+)個だけになるように(?:相手の)?(リザーブ|トラッシュ)に置(?:く|ける)/);
  if (m && !has('coreRemove')) {
    add('coreRemove', { ...parseTargetSpec(B), side: 'opponent', count: 99,
      keepCores: Number(m[2]), targets: Number(m[1]),
      to: m[3] === 'トラッシュ' ? 'trash' : 'reserve' });
  }
  m = B.match(/コア(\d+)個を、?相手の(?:スピリット|アルティメット)(?:\/アルティメット|\/ネクサス)?(\d+)(?:体|つ)から(リザーブ|トラッシュ|ボイド)に置(?:く|ける)/);
  if (m && !has('coreRemove')) {
    add('coreRemove', { ...parseTargetSpec(B), side: 'opponent',
      count: Number(m[1]), targets: Number(m[2]),
      to: m[3] === 'トラッシュ' ? 'trash' : m[3] === 'ボイド' ? 'void' : 'reserve' });
  }
  m = B.match(/相手の(?:スピリット|アルティメット)(?:\/アルティメット)?(?:(\d+)体|(すべて))?のコア(\d+)個を(?:相手の)?(リザーブ|トラッシュ)に置き/);
  if (m && !has('coreRemove')) {
    add('coreRemove', { ...parseTargetSpec(B), side: 'opponent',
      count: Number(m[3]),
      targets: m[1] ? Number(m[1]) : m[2] ? 99 : 1, all: !!m[2],
      to: m[4] === 'トラッシュ' ? 'trash' : 'reserve' });
  }
  // 對手儲備核心全送棄核（相手のリザーブのコアすべてをトラッシュに置く）
  if (/相手のリザーブのコアすべてを、?(?:相手の)?トラッシュに置(?:く|ける)/.test(B)
      && !has('coreTrashReserve')) {
    add('coreTrashReserve', { count: 99 });
  }
  // 軽減シンボル賦予（手札/棄卻區卡に軽減シンボル色を与える）：
  // _costAlleviationAmount 依系統/關鍵字/種類範圍真折抵
  m = B.match(/軽減シンボル((?:赤|緑|紫|白|青|黄)+)を与える/);
  if (m && !has('alleviationGive')) {
    const famM = B.match(/系統[:：]?「([^」]+)」(?:\/「([^」]+)」)?を持つ/);
    const kwM = B.match(/【([^】：]+)】を持つ/);
    add('alleviationGive', {
      color: COLOR_JA[m[1][0]], count: m[1].length,
      families: famM ? [famM[1], famM[2]].filter(Boolean) : null,
      keyword: kwM ? kwM[1] : null,
      cardType: /マジックカードすべてに|このマジックカードに/.test(B) ? 'magic'
        : /スピリットカードすべてに|このスピリットカードに/.test(B) ? 'spirit' : null,
      selfOnly: /この(?:マジック|スピリット)カードに軽減/.test(B),
    });
  }
  // 召喚時效果再發揮引用形（『このスピリットの召喚時』効果を発揮できる）
  if (/『このスピリットの召喚時』効果を発揮(?:できる|する)/.test(B) && !has('retriggerSummon')) {
    add('retriggerSummon', { self: true });
  }
  if (/このカードに書かれた効果を発揮する|書かれた『[^』]+』効果を発揮する/.test(B)
      && !has('retriggerSummon')) {
    add('retriggerSummon', { self: true });
  }
  // 核心下限變體（相手によってN個より少なくならない／コアは取り除けない）
  m = B.match(/コアは、?相手によって(\d+)個より少なくならない/)
    || B.match(/コアの数は、?相手によって(\d+)個以下にならない/);
  if (m && !has('coreProtection')) {
    add('coreProtection', { minCores: Number(m[1]) + (/以下にならない/.test(m[0]) ? 1 : 0) });
  }
  if (/コアは取り除くことができない|コアを取り除くことができない/.test(B)
      && !has('coreProtection')) {
    add('coreProtection', { minCores: -2 }); // -2 = 目前核心數（完全不能移除）
  }
  // 任意張數召喚（好きなだけ召喚する）：名稱/系統/費用規格內全召喚
  if (/好きなだけ召喚する/.test(B) && !has('summonFree') && !has('summonPaid')) {
    const nameM = B.match(/カード名に「([^」]+)」を含む/)
      || B.match(/カード名[:：]?「([^」]+)」/)
      || B.match(/自分の「([^」]+)」を、?コスト/);
    const payM = B.match(/(\d+)コストずつ支払って/);
    add(payM ? 'summonPaid' : 'summonFree', {
      ...parseTargetSpec(B),
      from: /トラッシュ/.test(B) && !/手札/.test(B) ? 'trash' : 'hand',
      payCost: payM ? Number(payM[1]) : null,
      count: 99, nameContains: nameM ? nameM[1] : null, all: false,
    });
  }
  // 手牌補到 N 張（手札がN枚になるまでドロー）
  m = B.match(/手札が(\d+)枚になるまでドロー/);
  if (m && !has('drawTo') && !has('draw')) add('drawTo', { total: Number(m[1]) });
  // 生命不減（ライフは減らされない）
  if (/ライフは減らされない/.test(B) && !has('lifeProtection')) {
    add('lifeProtection', {
      cap: 0, perTurn: false,
      attackOnly: /アタックでは[^。]{0,20}減らされない/.test(B),
      both: /お互いのライフは減らされない/.test(B),
    });
  }
  // 破棄枚數強化（【粉砕】で破棄するカードを+N枚する）
  m = B.match(/破棄するカードを\+(\d+)枚する/);
  if (m && !has('enhance')) add('enhance', { kind: 'mill', amount: Number(m[1]) });
  // 強制攻擊（必ずアタックする）：自身型 canCombat/declareAttack 檢查，
  // 指定型走 forcedAttack 結算標記
  if (/必ずアタックする/.test(B) && !has('forcedAttack') && !has('mustAttack')) {
    if (/このスピリットは[^。]{0,20}必ずアタックする/.test(B)) {
      add('mustAttack', { side: 'self' });
    } else {
      add('forcedAttack', {
        side: 'opponent', count: /すべては/.test(B) ? 99 : 1,
        all: /すべては/.test(B), ...parseTargetSpec(B),
      });
    }
  }
  // 符號追加變體（白シンボルと青シンボル1つずつ／色シンボルNつを追加する）
  m = B.match(/(?:赤|緑|紫|白|青|黄)シンボルと(?:赤|緑|紫|白|青|黄)シンボル(\d+)つずつを追加する/);
  if (m && !has('symbolAdd')) add('symbolAdd', { count: Number(m[1]) * 2 });
  m = B.match(/(?:赤|緑|紫|白|青|黄)の?シンボル(\d+)つを追加する/);
  if (m && !has('symbolAdd')) {
    add('symbolAdd', { count: Number(m[1]),
      scope: /自分のスピリットすべてに/.test(B) ? 'ownAll' : 'self' });
  }
  // 儲備核心→生命可能形（置くことができる）
  m = B.match(/自分のリザーブからコア(\d+)個を自分のライフに置くことができる/);
  if (m && !has('coreFromReserve')) {
    add('coreFromReserve', { count: Number(m[1]), dest: 'life', targets: 1 });
  }
  // 全體回手（BP N以下のスピリットすべてを手札に戻す）
  if (/スピリットすべてを手札に戻す/.test(B) && !has('bounce')) {
    add('bounce', { side: /自分の/.test(B) && !/相手の/.test(B) ? 'own' : 'opponent',
      all: true, count: 99, ...parseTargetSpec(B) });
  }
  // 全體符號固定（相手のスピリットすべてのシンボルをNに固定する）
  m = B.match(/相手の(?:スピリット|アルティメット)(?:\/アルティメット)?すべてのシンボルを(\d+)に固定する/);
  if (m && !has('symbolSet')) {
    add('symbolSet', { count: Number(m[1]), scope: 'opponentAll', side: 'opponent' });
  }
  // 具名 BP 增減（「X」N体をBP+Nする）
  m = B.match(/「[^」]+」(\d+)体をBP\+(\d+)する/);
  if (m && !has('bpModify')) {
    add('bpModify', { side: 'own', count: Number(m[1]), amount: Number(m[2]) });
  }
  // 依疲勞體數 BP（疲労状態の自分のスピリット1体につき、BP+Nする）
  m = B.match(/疲労状態の自分のスピリット1体につき、?(?:このスピリットを)?BP\+(\d+)する/);
  if (m && !has('bpPerCount') && !has('bpModify')) {
    add('bpPerCount', { amount: Number(m[1]), perText: '疲労状態の自分のスピリット' });
  }
  // 全體回復/疲勞連用形（疲労状態のスピリットすべてを回復し、…すべてを疲労させる）
  if (/スピリットすべてを回復(?:し|させる)/.test(B) && !has('refresh')) {
    add('refresh', { side: 'own', all: true, count: 99, ...parseTargetSpec(B) });
  }
  if (/スピリットすべてを疲労させる/.test(B) && !has('exhaust')) {
    add('exhaust', { side: /相手の/.test(B) ? 'opponent' : 'own',
      all: true, count: 99, ...parseTargetSpec(B) });
  }
  // 時機移轉（ブロック時効果はアタック時にも発揮／【X】は『相手のターン』にも発揮）
  if (/『このスピリットのブロック時』[^。]{0,30}『このスピリットのアタック時』に発揮される/.test(B)
      && !has('timingShift')) {
    add('timingShift', { from: 'block', to: 'attack' });
  } else if (/『このスピリットの(?:合体)?アタック時』効果すべては、『このスピリットのブロック時』にも発揮される/.test(B)
      && !has('timingShift')) {
    add('timingShift', { from: 'attack', to: 'block' });
  } else if ((m = B.match(/【([^】]+)】[^。]{0,20}『相手のターン』にも発揮される/))
      && !has('timingShift')) {
    add('timingShift', { from: 'keyword', to: 'turnOpp', keyword: m[1] });
  } else if (/『このスピリットのブロック時』に発揮される/.test(B) && !has('timingShift')) {
    add('timingShift', { from: 'attack', to: 'block' });
  }
  // 棄卻區保護（トラッシュにあるカードすべては一切の効果を受けず）
  if (/トラッシュにある[^。]{0,20}すべては、?この効果以外の一切の効果を受けず/.test(B)
      && !has('trashProtection')) {
    add('trashProtection', { both: /お互いのトラッシュ/.test(B) });
  }
  if (/このネクサスは、このネクサス以外の一切の効果を受けず/.test(B) && !has('protection')) {
    add('protection', { side: 'self' });
  }
  // U觸發ガード（ヒットしたカードが色のカードならガードとする）
  m = B.match(/ヒットしたカードが((?:赤|緑|紫|白|青|黄)(?:\/(?:赤|緑|紫|白|青|黄))*)のカードならガードとする/);
  if (m && !has('guardUTrigger')) {
    add('guardUTrigger', { colors: m[1].split('/').map((c) => COLOR_JA[c]) });
  } else if (/そのＵトリガーをガードとする|そのUトリガーをガードとする/.test(B)
      && !has('guardUTrigger')) {
    add('guardUTrigger', { colors: null, selfMilled: true });
  }
  // 魔法使用後結束主要步驟
  if (/マジックカードを使用したとき、その効果発揮後、(?:相手の)?メインステップを終了する/.test(B)
      && !has('endMainStepAfterMagic')) {
    add('endMainStepAfterMagic', { opponentOnly: /相手のメインステップ/.test(B) });
  }
  // 核心步驟額外核心
  m = B.match(/コアステップで得られるコアを\+(\d+)個する/);
  if (m && !has('coreStepBonus')) add('coreStepBonus', { count: Number(m[1]) });
  // 精靈體數視為（このスピリットをスピリットN体として数える）
  m = B.match(/このスピリットをスピリット(\d+)体として数える/);
  if (m && !has('spiritCountTreat')) add('spiritCountTreat', { count: Number(m[1]) });
  // 手牌費用＝生命（手札にある系統カードすべてのコストを、自分のライフと同じ数にする）
  m = B.match(/手札にある系統[:：]?「([^」]+)」を持つ[^。]{0,30}カードすべてのコストを、?自分のライフと同じ数にする/);
  if (m && !has('costSetNamed')) {
    add('costSetNamed', { family: m[1], costFromLife: true });
  }
  // 自身費用＝生命（このスピリットカードのコストを、自分のライフと同じ数にする）
  if (/この(?:スピリット|マジック)カードのコストを、?自分のライフと同じ数にする/.test(B)
      && !has('costSetNamed')) {
    add('costSetNamed', { costFromLife: true, selfOnly: true });
  }
  // 對手疲勞攔截許可（相手は疲労状態のスピリットでブロックできる）
  if (/相手は疲労状態のスピリット\/アルティメットでブロックできる/.test(B)
      && !has('exhaustedBlock')) {
    add('exhaustedBlock', { side: 'opponent' });
  }
  // 棄卻區魔法如手牌使用
  if (/トラッシュにある[^。]{0,30}マジックカード\d+枚を、手札にあるときと同様に使用できる/.test(B)
      && !has('freeMagicHand')) {
    add('freeMagicHand', { fromTrash: true });
  }
  // 煌臨條件變更（条件を《「X」/「Y」》にできる）
  m = B.match(/条件を《([^》]+)》にできる/);
  if (m && !has('kourinCondChange')) {
    const names = [...m[1].matchAll(/「([^」]+)」/g)].map((x) => x[1]);
    if (names.length) add('kourinCondChange', { names });
  }
  // 自身回合不可使用（この効果は、『自分のターン』で使えない）
  if (/で使えない/.test(B) && clause.triggerRaw && /自分のターン/.test(clause.triggerRaw)
      && !has('useRestriction')) {
    add('useRestriction', { notOwnTurn: true });
  }
  // 具名全體費用增加（自分のスピリットの「X」すべてのコストを+Nする）
  m = B.match(/自分のスピリットの「([^」]+)」すべてのコストを\+(\d+)する/);
  if (m && !has('costUpNamed')) {
    add('costUpNamed', { name: m[1], amount: Number(m[2]) });
  }

  // ---- 覆蓋率擴充批次 10：措辭變體真結算 ----
  // 核心移動封鎖（相手は…コアを移動できない）：attach/detach/moveCore 檢查
  if (/コアを移動できない/.test(B) && !has('coreMoveLock')) {
    add('coreMoveLock', {
      target: /相手は/.test(B) ? 'opponent' : 'self',
      exhaustedOnly: /疲労状態の相手のスピリット/.test(B),
    });
  }
  // Flash 封鎖（フラッシュ効果を使えない/発揮できない）：playCard 攻擊步驟檢查
  if (/フラッシュ効果を(?:使えない|発揮できない|使用できない)/.test(B) && !has('flashLock')) {
    add('flashLock', {
      target: /お互い/.test(B) ? 'both' : 'opponent',
      battleOnly: /バトルの間/.test(B),
    });
  }
  // 爆發效果封鎖變體（バーストの効果／種類限定／指定コスト）
  if (/バーストの効果を発揮できない|バースト効果を発揮できない/.test(B)) {
    const fields = {
      side: 'opponent',
      cardType: /スピリットカードのバースト/.test(B) ? 'spirit'
        : /マジックカードのバースト/.test(B) ? 'magic' : null,
      specifiedCost: /指定したコストのバースト/.test(B),
    };
    const existing = actions.find((a) => a.type === 'burstLock');
    if (existing) Object.assign(existing, fields);
    else add('burstLock', fields);
  }
  if (/コスト\d+つを指定する/.test(B) && /指定したコストのバースト/.test(B)
      && !has('chooseBurstCostLock')) {
    add('chooseBurstCostLock', {});
  }
  // 神託封鎖（本来のコストがN以下の創界神ネクサスすべての《神託》は発揮されない）
  m = B.match(/本来のコストが(\d+)以下の創界神ネクサスすべての《神託》は発揮されない/);
  if (m && !has('shingiLock')) add('shingiLock', { costMax: Number(m[1]) });
  // 費用視為變體：場上自身/全體（fieldOnly，_matchesSpec 判定，不折手牌費用）
  m = B.match(/この(?:スピリット|アルティメット)をコスト(\d+)として扱う/);
  if (m && !has('costSet')) {
    add('costSet', { cost: Number(m[1]), fieldOnly: true, battleOnly: /バトルの間/.test(B) });
  }
  m = B.match(/(?:手札にあるこの(?:マジック)?カード|この(?:スピリット|マジック)カード)(?:は|を)[^。]{0,30}?コスト(\d+)として扱う/);
  if (m && !has('costSet')) add('costSet', { cost: Number(m[1]) });
  m = B.match(/系統[:：]?「([^」]+)」を持つ自分の(アルティメット|スピリット)すべてをコスト(\d+)として扱う/);
  if (m && !has('costSetNamed')) {
    add('costSetNamed', {
      family: m[1], cardType: m[2] === 'アルティメット' ? 'ultimate' : 'spirit',
      cost: Number(m[3]), fieldOnly: true,
    });
  }
  // 費用+N 變體：自身/系統全體/顏色種類全體（fieldOnly，目標規格判定）
  m = B.match(/この(?:スピリット|アルティメット)(?:を|の)コスト\+(\d+)する/)
    || B.match(/このスピリットのコストを\+(\d+)する/);
  if (m && !has('costModifySelf')) add('costModifySelf', { amount: Number(m[1]) });
  m = B.match(/系統[:：]?「([^」]+)」を持つ自分のスピリットすべてのコストを\+(\d+)する/);
  if (m && !has('costUpNamed')) {
    add('costUpNamed', { family: m[1], amount: Number(m[2]), fieldOnly: true });
  }
  m = B.match(/自分の(赤|緑|紫|白|青|黄)の(アルティメット|スピリット)すべてのコストを\+(\d+)する/);
  if (m && !has('costUpNamed')) {
    add('costUpNamed', {
      color: COLOR_JA[m[1]], cardType: m[2] === 'アルティメット' ? 'ultimate' : 'spirit',
      amount: Number(m[3]), fieldOnly: true,
    });
  }
  m = B.match(/自分の「([^」]+)」すべてのコストを\+(\d+)する/);
  if (m && !has('costUpNamed')) {
    add('costUpNamed', { name: m[1], amount: Number(m[2]), fieldOnly: true });
  }
  // 自身費用依數量減少（1体につきコスト-N、最大-M）：playCost 動態套用
  m = B.match(/([^。]{0,60}?)1体につき、このカードのコストを-(\d+)する(?:（最大-(\d+)）)?/);
  if (m && !has('costDownPerCount')) {
    const kwM = m[1].match(/【([^】]+)】を持つ自分のスピリット/);
    add('costDownPerCount', {
      amount: Number(m[2]), cap: m[3] ? Number(m[3]) : null,
      per: /アタック\/ブロックできない/.test(m[1]) ? 'oppLocked'
        : kwM ? 'ownKeyword' : 'oppSpirit',
      keyword: kwM ? kwM[1] : null,
    });
  }
  // 軽減シンボル満たす變體（色付き/すべて/場上魔法枚数分/ミラージュ設置中）
  if (/軽減シンボル[^。]{0,25}満たす/.test(B)) {
    const cntM = B.match(/軽減シンボル(?:赤|緑|紫|白|青|黄)?(\d+)つを満たす/)
      || B.match(/軽減シンボル\/\/(\d+)つを満たす/);
    const perMagicM = B.match(/【([^】]+)】を持つマジックカード1枚につき/);
    const famM = B.match(/系統[:：]?「([^」]+)」を持つ[^。]{0,30}?(?:召喚|配置|使用)/);
    const fields = {
      count: /軽減シンボルすべてを満たす/.test(B) ? 99 : cntM ? Number(cntM[1]) : 1,
      perFieldMagicKeyword: perMagicM ? perMagicM[1] : null,
      family: famM ? famM[1] : null,
      mirageColor: (B.match(/自分の(赤|緑|紫|白|青|黄)のミラージュをセットしていれば/) || [])[1]
        ? COLOR_JA[B.match(/自分の(赤|緑|紫|白|青|黄)のミラージュをセットしていれば/)[1]] : null,
    };
    const existing = actions.find((a) => a.type === 'alleviationTreat');
    if (existing) Object.assign(existing, fields);
    else add('alleviationTreat', fields);
  }
  // 符號追加變體：2色1つずつ／BPとシンボルすべて複製
  m = B.match(/(?:赤|緑|紫|白|青|黄)と(?:赤|緑|紫|白|青|黄)のシンボル(\d+)つずつを追加する/);
  if (m && !has('symbolAdd')) add('symbolAdd', { count: Number(m[1]) * 2 });
  if (/BPとシンボルすべてを、このスピリットに追加できる/.test(B) && !has('symbolCopyBp')) {
    add('symbolCopyBp', { exhaustedOnly: /疲労状態の自分のスピリット/.test(B) });
  }
  // 再發揮變體：指定精靈的關鍵字／ミラージュ設置時／場上魔法Flash／煌臨元攻擊時
  m = B.match(/それの【([^】]+)】を発揮する/);
  if (m && !has('retriggerKeyword')) {
    add('retriggerKeyword', { keyword: m[1], targetOwn: true });
  }
  if (/ミラージュの『[^』]*セット時』効果\d+つを発揮できる/.test(B) && !has('retriggerMirage')) {
    const colM = B.match(/自分の(赤|緑|紫|白|青|黄)のミラージュ/);
    add('retriggerMirage', { color: colM ? COLOR_JA[colM[1]] : null });
  }
  if (/フィールドにあるマジックカード\d+枚のフラッシュ効果\d+つを発揮できる/.test(B)
      && !has('retriggerFieldMagic')) {
    add('retriggerFieldMagic', {});
  }
  if (/『このスピリットの召喚時』効果\d+つを発揮できる/.test(B) && !has('retriggerSummon')) {
    add('retriggerSummon', { self: true });
  }
  if (/煌臨元[^。]{0,30}『このスピリットのアタック時』効果\d+つを発揮できる/.test(B)
      && !has('retriggerSummon')) {
    add('retriggerSummon', { self: true, trigger: 'attack', fromStack: true });
  }
  // 對手場上魔法破棄（ミラージュ區）
  m = B.match(/相手のフィールドにあるコスト(\d+)以下のマジックカード(\d+)枚を破棄(?:する|できる)/);
  if (m && !has('destroyOpponentFieldMagic')) {
    add('destroyOpponentFieldMagic', { costMax: Number(m[1]), count: Number(m[2]) });
  }
  // 爆發內容確認後破棄（費用/種類條件）
  m = B.match(/相手のバースト(\d+)つの内容を見て、([^。]{0,40}?)のとき、そのバーストを破棄する/);
  if (m && !has('destroyOpponentBurst')) {
    const costsM = m[2].match(/コスト([\d\/]+)/);
    add('destroyOpponentBurst', {
      count: Number(m[1]),
      costs: costsM ? costsM[1].split('/').map(Number) : null,
      types: /スピリットカード/.test(m[2]) && /マジックカード/.test(m[2]) ? ['spirit', 'magic']
        : /スピリットカード/.test(m[2]) ? ['spirit']
        : /マジックカード/.test(m[2]) ? ['magic'] : null,
    });
  }
  // 生命下限（ライフは0にならない）
  if (/ライフは[^。]{0,40}0にならない/.test(B) && !has('lifeProtection')) {
    const atkCostM = B.match(/コスト(\d+)以下の相手の(?:スピリット|アルティメット)/)
      || B.match(/相手のコスト(\d+)以上のスピリット/);
    add('lifeProtection', {
      cap: 99, floor: 1, perTurn: false,
      attackOnly: /アタックでは|アタックによって/.test(B),
      attackerCostMax: atkCostM && /以下/.test(atkCostM[0]) ? Number(atkCostM[1]) : null,
      both: /お互いのライフ/.test(B),
    });
  }
  // 生命增減封鎖（お互いのライフは増減できない）
  if (/ライフは、?増減できない/.test(B) && !has('lifeChangeLock')) {
    add('lifeChangeLock', { both: /お互いのライフ/.test(B) });
  }
  // 棄卻區/牌庫表向き使用許可（playCardFromZone 檢查）
  if (/トラッシュにあるこのカードは[^。]{0,60}使用できる/.test(B) && !has('playFromZone')) {
    add('playFromZone', { zone: 'trash' });
  }
  if (/デッキの表向きのこのカードは使用できる/.test(B) && !has('playFromZone')) {
    add('playFromZone', { zone: 'deckTop' });
  }
  // 設置封鎖（バーストをセットできない／ミラージュ本来コスト必須）
  if (/バーストをセットできない/.test(B) && !has('burstSetLock')) {
    const payM = B.match(/リザーブのコア(\d+)個を[^。]{0,30}トラッシュに置かなければ/);
    add('burstSetLock', {
      target: /お互い/.test(B) ? 'both' : 'opponent',
      payCores: payM ? Number(payM[1]) : 0,
    });
  }
  if (/ミラージュカードをセットするとき[^。]{0,40}本来のコストを支払わなければセットできない/.test(B)
      && !has('mirageSetCostLock')) {
    add('mirageSetCostLock', { both: /お互い/.test(B) });
  }
  // Brave 容量變體：數えない／追加合體
  if (/合体可能なブレイヴ数に数えない/.test(B) && !has('braveCapacityIgnore')) {
    add('braveCapacityIgnore', {});
  }
  if (/追加で合体できる/.test(B) && !has('braveCapacity')) {
    add('braveCapacity', { count: 3, onBrave: true });
  }
  // 疲勞せずにアタック/ブロックできる
  if (/疲労せずにアタックできる/.test(B) && !has('attackWithoutExhaust')) {
    const nameM = B.match(/カード名に「([^」]+)」を含む自分のスピリット/);
    const famM = B.match(/系統[:：]?「([^」]+)」(?:\/「([^」]+)」)*を持つ自分のスピリット/);
    add('attackWithoutExhaust', {
      scope: nameM ? 'named' : famM ? 'family' : 'self',
      name: nameM ? nameM[1] : null,
      families: famM ? [famM[1], famM[2]].filter(Boolean) : null,
      firstAttackOnly: /最初にアタックするとき/.test(B),
      summonedTurnOnly: /召喚されたターンの最初/.test(B),
    });
  }
  if (/疲労せずにブロックできる/.test(B) && !has('blockWithoutExhaust')) {
    add('blockWithoutExhaust', { scope: 'self' });
  }
  // 牌庫破棄封鎖變體（お互いのデッキは…トラッシュに置けない）
  if (/お互いのデッキは[^。]{0,40}トラッシュに置けない/.test(B) && !has('millProtection')) {
    add('millProtection', { side: 'both' });
  }
  // 核心全移除變體（ただちに／そのスピリットのコアすべてを持ち主の〜）
  m = B.match(/相手の[^。]{0,35}?コアすべてを(?:ただちに)?(ボイド|トラッシュ|リザーブ)に置(?:く|ける)/)
    || B.match(/その(?:スピリット|アルティメット)(?:\/アルティメット)?のコアすべてを持ち主の(トラッシュ|リザーブ|ボイド)に置(?:く|ける)/);
  if (m && !has('coreRemove') && !/することで/.test(B.slice(m.index, m.index + m[0].length + 4))) {
    add('coreRemove', {
      ...parseTargetSpec(B), side: 'opponent', count: 99, targets: 1,
      to: m[1] === 'トラッシュ' ? 'trash' : m[1] === 'ボイド' ? 'void' : 'reserve',
    });
  }
  // 手元破棄（手元≈手牌近似）／手札手元合計棄到N枚
  m = B.match(/相手の手元にあるカード(\d+)枚を破棄(?:する|できる)/);
  if (m && !has('discardOpponentHand')) {
    add('discardOpponentHand', {
      count: Number(m[1]), temoto: true,
      perFieldMagic: /フィールドにあるマジックカード1枚につき/.test(B),
      perBrave: /ブレイヴ1つにつき/.test(B),
    });
  }
  m = B.match(/(相手|お互い|自分)[^。]{0,25}手札\/手元のカードを合計(\d+)枚以下になるように破棄/);
  if (m && !has('discardDownTo')) {
    add('discardDownTo', {
      side: m[1] === '相手' ? 'opponent' : m[1] === 'お互い' ? 'both' : 'own',
      total: Number(m[2]),
    });
  }
  // 手牌全棄＋棄牌枚數分核心移除
  if (/自分の手札を好きなだけ破棄し、破棄したカード1枚につきコア1個を/.test(B)
      && !has('discardPerCoreRemove')) {
    add('discardPerCoreRemove', { to: /トラッシュに置く/.test(B) ? 'trash' : 'reserve' });
  }
  // 時機移轉變體：系統全體ブロック時→アタック時／關鍵字效果→ブロック時
  if (/系統[:：]?「[^」]+」を持つ自分のスピリットのブロック時効果すべてはアタック時にも発揮する/.test(B)
      && !has('timingShift')) {
    add('timingShift', { from: 'block', to: 'attack' });
  }
  m = B.match(/自分のスピリットが持つ【([^】]+)】の効果は、『このスピリットのブロック時』にも発揮される/);
  if (m && !has('timingShift')) {
    add('timingShift', { from: 'keywordEffect', to: 'block', keyword: m[1] });
  }
  // Brave 精靈狀態封鎖
  if (/ブレイヴをスピリット状態にできない/.test(B) && !has('braveStateLock')) {
    add('braveStateLock', { target: 'opponent' });
  }
  // 合體 BP 歸零（相手の合体スピリットすべての「合体時BP+」を0として扱う）
  if (/「合体時BP\+」を0として扱う/.test(B) && !has('braveBpZero')) {
    add('braveBpZero', {});
  }
  // 神技費用變更（【神技：4】を【神技：1】に変更する）
  m = B.match(/【神技[:：](\d+)】を【神技[:：](\d+)】に変更する/);
  if (m && !has('shingiCostSet')) {
    add('shingiCostSet', { from: Number(m[1]), to: Number(m[2]) });
  }
  // Flash 額外費用（相手はフラッシュ効果を使うときNコスト余分）
  m = B.match(/相手はフラッシュ効果を使うとき、?(\d+)コスト余分に支払わなければ使えない/);
  if (m && !has('flashCostUp')) add('flashCostUp', { amount: Number(m[1]) });

  // ---- 覆蓋率擴充批次 10b ----
  // BP 固定/增減できる形
  m = B.match(/相手のスピリット(?:\/アルティメット)?(\d+)体をBP(\d+)にできる/);
  if (m && !has('bpSet')) add('bpSet', { side: 'opponent', count: Number(m[1]), bp: Number(m[2]) });
  m = B.match(/相手のスピリット(?:\/アルティメット)?すべてをBP-(\d+)できる/);
  if (m && !has('bpModify')) add('bpModify', { side: 'opponent', all: true, amount: -Number(m[1]) });
  m = B.match(/相手のスピリット(?:\/アルティメット)?(\d+)体をBP-(\d+)できる/);
  if (m && !has('bpModify')) add('bpModify', { side: 'opponent', count: Number(m[1]), amount: -Number(m[2]) });
  // 視為/賦予（目標實例旗標，instanceColors/_instanceNames/_instanceFamilies 讀取）
  if (/スピリット1体に、?本来持っている色とは別に、もう1色、好きな色を与える/.test(B)
      && !has('colorGive')) {
    add('colorGive', { scope: 'ownTarget' });
  }
  m = B.match(/スピリットすべては、カード名に「([^」]+)」と入っているものとして扱う/);
  if (m && !has('nameTreat')) add('nameTreat', { name: m[1], contains: true, scope: 'ownAll' });
  m = B.match(/相手のスピリット1体を「([^」]+)」としても扱える/);
  if (m && !has('nameTreat')) add('nameTreat', { name: m[1], scope: 'opponentTarget' });
  m = B.match(/系統[:：]?「([^」]+)」を持つ自分のスピリットすべてに、系統[:：]?「([^」]+)」を与える/);
  if (m && !has('familyTreat')) add('familyTreat', { family: m[2], scope: 'ownAll', fromFamily: m[1] });
  if (/相手のスピリット(?:\/アルティメット)?1体を最低Lvとして扱う/.test(B) && !has('lvTreat')) {
    add('lvTreat', { minLv: true, scope: 'opponentTarget' });
  }
  m = B.match(/その指定した対象の色とシンボルは(赤|緑|紫|白|青|黄)として扱う/);
  if (m && !has('colorTreat')) add('colorTreat', { colors: [COLOR_JA[m[1]]], scope: 'opponentTarget' });
  // 生命保護變體（N以上減らされない／コストN以下から減らされない）
  m = B.match(/自分のライフは(\d+)以上減らされない/);
  if (m && !has('lifeProtection')) {
    add('lifeProtection', { cap: Number(m[1]) - 1, perTurn: false, attackOnly: /アタックでは/.test(B) });
  }
  m = B.match(/コスト(\d+)以下の相手のスピリット(?:\/アルティメット)?から減らされない/);
  if (m && !has('lifeProtection')) {
    add('lifeProtection', { cap: 0, perTurn: false, attackerCostMax: Number(m[1]) });
  }
  // 使用限制顏色例外（相手は黄以外のカードを使用できない）
  m = B.match(/相手は(赤|緑|紫|白|青|黄)以外のカードを使用できない/);
  if (m && !has('playRestriction')) {
    add('playRestriction', {
      target: 'opponent', kind: 'any', types: null, costMax: null, costMin: null,
      costs: null, freeOnly: false, oncePerTurn: false, colorExcept: COLOR_JA[m[1]],
    });
  }
  // 手牌具名費用＝生命
  m = B.match(/自分の手札にあるカード名に「([^」]+)」と入っている[^。]{0,30}カードすべてのコストを、?自分のライフと同じ数にする/);
  if (m && !has('costSetNamed')) {
    add('costSetNamed', { name: m[1], costFromLife: true });
  }
  // 不被攔截＋費用固定（ブロックされず、コストNになる）
  m = B.match(/このスピリットは、ブロックされず、コスト(\d+)になる/);
  if (m) {
    if (!has('unblockable')) add('unblockable', { side: 'self' });
    if (!has('costSet')) add('costSet', { cost: Number(m[1]), fieldOnly: true, battleOnly: true });
  }
  // スピリットソウル符號追加（關鍵字色數/究極/雙色）
  m = B.match(/【スピリットソウル：([^】]+)】[^。]{0,40}このスピリットに[^。]{0,25}追加する/);
  if (m && !has('symbolAdd')) {
    const sym = m[1];
    const count = /究極|∞/.test(sym) ? 1
      : sym.includes('/') ? 1
      : [...sym].filter((ch) => '赤緑紫白青黄'.includes(ch)).length || 1;
    add('symbolAdd', { count, spiritSoul: true });
  }
  // 核心置ける變體
  if (/アタックしている対象のコア1個をトラッシュに置ける/.test(B) && !has('coreRemove')) {
    add('coreRemove', { side: 'opponent', count: 1, targets: 1, to: 'trash', attackerOnly: true });
  }
  if (/自分の(?:リザーブ|フィールド|トラッシュ)の以外のコア1個をライフに置ける/.test(B)
      && !has('coreFromReserve')) {
    add('coreFromReserve', { count: 1, dest: 'life', targets: 1 });
  }
  m = B.match(/コア1個を創界神ネクサスの「([^」]+)」に置ける/);
  if (m && !has('coreToOwnSpirit')) {
    add('coreToOwnSpirit', { count: 1, targets: 1, name: m[1] });
  }
  m = B.match(/コア1個を、コスト(\d+)以下の相手の創界神ネクサス1つからボイドに置ける/);
  if (m && !has('coreRemove')) {
    add('coreRemove', { side: 'opponent', count: 1, targets: 1, to: 'void', costMax: Number(m[1]) });
  }
  // 指定コスト效果封鎖
  if (/指定したコストの手札\/フィールドの効果を発揮できない/.test(B)
      && !has('effectNegation')) {
    add('effectNegation', { scope: 'opponentAll', triggerOnly: null, specifiedCost: true });
  }
  if (/コスト1つを指定する/.test(B) && /指定したコストの/.test(B)
      && !has('chooseEffectCostLock')) {
    add('chooseEffectCostLock', {});
  }
  // 計數視為固定（相手のカウントはNとして扱い、増減できない）
  m = B.match(/相手のカウントは、?(\d+)として扱い、増減できない/);
  if (m && !has('counterTreat')) add('counterTreat', { value: Number(m[1]), target: 'opponent' });
  // 儲備支付封鎖
  if (/相手は、リザーブからコストを支払えない/.test(B) && !has('reservePayLock')) {
    add('reservePayLock', { target: 'opponent' });
  }
  // 核心增益轉向
  if (/相手が効果でボイドからコアを増やすとき、そのコアを置く場所をこのスピリットにする/.test(B)
      && !has('coreGainRedirect')) {
    add('coreGainRedirect', {});
  }
  // 攔截 Lv 合計限制
  m = B.match(/Lv合計(\d+)以上のスピリット1体以上でないとブロックできず/);
  if (m && !has('blockLvRestriction')) add('blockLvRestriction', { lvMin: Number(m[1]) });
  // 爆發發動額外費用
  m = B.match(/相手がバーストを発動するとき、相手は(\d+)コスト支払わなければ発動できない/);
  if (m && !has('burstActivateCost')) add('burstActivateCost', { amount: Number(m[1]) });
  // 煌臨條件變更（系統）
  m = B.match(/条件を《系統[:：]?「([^」]+)」》にできる/);
  if (m && !has('kourinCondChange')) add('kourinCondChange', { family: m[1] });
  // 魔法使用支付（リザーブコアをトラッシュに置かなければ使用できない）
  if (/相手は、マジックカード\/【[^】]+】を使用するとき[^。]{0,60}リザーブのコア1個をトラッシュに置かなければ使用できない/.test(B)
      && !has('magicUsePay')) {
    add('magicUsePay', { count: 1 });
  }
  // 手牌使用額外費用（トラッシュN枚につき1コスト余分）
  m = B.match(/相手は、手札\/手元のカードを使用するとき、相手のトラッシュ(\d+)枚につき、1コスト余分に支払わなければ使用できない/);
  if (m && !has('costUpPerTrash')) add('costUpPerTrash', { per: Number(m[1]) });
  // 攻擊步驟結束封鎖變體
  if (/効果でアタックステップを終了できない/.test(B) && !has('attackStepLock')) {
    add('attackStepLock', { side: 'self' });
  }

  // ---- 覆蓋率擴充批次 11：措辭變體真結算 ----
  // 原則同前：只補引擎已執行或即時檢查的動作；付費條件子句
  // （〜に置かなければブロック/使用できない）不當效果解析，
  // 該類由 combatPayRestriction/magicUsePay 另行處理。
  const destOf = (w) => (w === 'トラッシュ' ? 'trash' : w === 'ボイド' ? 'void' : 'reserve');
  // 核心移除目標規格：系統/顏色多半是條件句主詞而非目標限制，剔除避免
  // 目標池被條件系統濾空（BP/費用上限仍保留）
  const coreSpec11 = () => {
    const sp = parseTargetSpec(B);
    delete sp.family; delete sp.color; delete sp.count; delete sp.all;
    return sp;
  };
  const isPayClause = (idx, len) => /なければ(?:ブロック|アタック|使用|発動|召喚|配置|セット)できない/
    .test(B.slice(idx, idx + len + 24));
  // 核心移除：保留N個型（コアを、N個になるように／N個だけ残し、それ以外を）
  m = B.match(/(相手の|お互いの|自分と相手の)?[^。]{0,45}?(?:スピリット|アルティメット|ネクサス)(?:\/アルティメット|\/ネクサス)?(\d+)?(?:体|つ)?(すべて)?(?:の上|上)?(?:の|にある)?コアを、?(\d+)個(?:だけ|ずつ)?になるように(?:相手の|持ち主の)?(リザーブ|トラッシュ|ボイド)に置(?:く|ける)/)
    || B.match(/(相手の|お互いの)?[^。]{0,45}?(?:スピリット|アルティメット)(?:\/アルティメット)?(\d+)?(?:体)?(すべて)?のコアを、?それぞれ(\d+)個(?:だけ|ずつ)?になるように(?:相手の|持ち主の)?(リザーブ|トラッシュ|ボイド)に置(?:く|ける)/)
    || B.match(/(相手の|お互いの)?[^。]{0,40}?(?:スピリット|アルティメット)(?:\/アルティメット)?(\d+)?(?:体)?(?:の上|上)?(?:にある|に置かれた)?コア(\d+)個(?:だけ)?を残し、?それ以外を(?:その)?(?:相手の|持ち主の)?(リザーブ|トラッシュ|ボイド)に置(?:く|ける)/);
  if (m && !has('coreRemove')) {
    const keep = Number(m[4]);
    const all = !!m[3] || /すべて/.test(m[0].split('コア')[0]);
    const both = m[1] === 'お互いの' || m[1] === '自分と相手の';
    add('coreRemove', {
      ...coreSpec11(), side: 'opponent', count: 99, keepCores: keep,
      targets: all ? 99 : (m[2] ? Number(m[2]) : 1), all, to: destOf(m[5]),
    });
    if (both) {
      add('coreRemove', {
        ...coreSpec11(), side: 'own', count: 99, keepCores: keep,
        targets: all ? 99 : (m[2] ? Number(m[2]) : 1), all, to: destOf(m[5]),
      });
    }
  }
  // 核心移除：保留數動態型（1つ下のLvコストと同じ／このスピリットと同じ数）
  m = B.match(/相手の(?:スピリット|アルティメット)(?:\/アルティメット)?(\d+)?体?のコアを、?(1つ下のLvコストと同じ|このスピリットと同じ数)になるように(?:相手の)?(リザーブ|トラッシュ|ボイド)に置(?:く|ける)/);
  if (m && !has('coreRemove')) {
    add('coreRemove', {
      ...coreSpec11(), side: 'opponent', count: 99,
      keepCores: 0, keepLvMinusOne: /Lvコスト/.test(m[2]),
      keepSameAsSource: /同じ数/.test(m[2]),
      targets: m[1] ? Number(m[1]) : 1, to: destOf(m[3]),
    });
  }
  // 核心移除／生命傷害：N個まで型・合計型・具名型・上のコア型・ずつ型
  if (!has('lifeDamage')) {
    m = B.match(/相手のライフ(?:の|にある)(?:（ソウルコア）)?コア?(\d+)個(?:まで)?を(?:相手の)?(リザーブ|トラッシュ|ボイド)に置(?:く|ける)/);
    if (m && !isPayClause(m.index, m[0].length)) {
      add('lifeDamage', { count: Number(m[1]), to: destOf(m[2]) });
    }
  }
  if (!has('coreRemove')) {
    m = B.match(/(?:相手の(?:スピリット|アルティメット|ネクサス)(?:\/アルティメット|\/ネクサス)?(\d+)?(?:体|つ)?|相手の「[^」]+」|それ)のコア(?:合計)?(\d+)個(?:まで)?を(?:相手の|持ち主の)?(リザーブ|トラッシュ|ボイド)に置(?:く|ける|き)/)
      || B.match(/(?:相手の)?(?:スピリット|アルティメット)(?:\/アルティメット)?(\d+)?(?:体)?(?:の上|上)(?:の|にある|に置かれた|に置いてある)?コア(\d+)個(?:ずつ)?を(?:相手の|持ち主の)?(リザーブ|トラッシュ|ボイド)に置(?:く|ける)/)
      || B.match(/(相手の|お互いの)?(?:スピリット|アルティメット)(?:\/アルティメット)?(\d+)?(?:体)?(?:すべて)?のコア(\d+)個ずつを(?:相手の|持ち主の)?(リザーブ|トラッシュ|ボイド)に置(?:く|ける)/);
    if (m && !isPayClause(m.index, m[0].length)) {
      const all = /すべて/.test(m[0].split('コア')[0]);
      const each = /ずつ/.test(m[0]);
      const targets = all ? 99 : (m[1] && /^\d+$/.test(m[1]) ? Number(m[1]) : 1);
      add('coreRemove', {
        ...coreSpec11(), side: 'opponent',
        count: Number(m[2]), targets, all, to: destOf(m[3]),
      });
      if (m[1] === 'お互いの') {
        add('coreRemove', {
          ...coreSpec11(), side: 'own',
          count: Number(m[2]), targets, all, to: destOf(m[3]),
        });
      }
      void each;
    }
  }
  // 核心移除：全移除變體（上のコアすべて／コアすべてを相手が〜に置く／
  // リザーブかスピリットのコアN個をトラッシュに置ける）
  if (!has('coreRemove')) {
    m = B.match(/(?:相手の|その効果を発揮した)?(?:スピリット|アルティメット|ネクサス)(?:\/アルティメット)?(?:\d+体|すべて)?(?:の上|上)?(?:の|にある)?コアすべてを(?:相手の|持ち主の)?(リザーブ|トラッシュ|ボイド)に置(?:く|ける)/)
      || B.match(/相手の(?:スピリット|アルティメット)(?:\/アルティメット)?\d*体?のコアすべてを、?相手が(?:相手の)?(リザーブ|トラッシュ|ボイド)に置く/)
      || B.match(/相手のリザーブか(?:スピリット|アルティメット)(?:\/アルティメット)?(\d+)?体?のコア(\d+)個を(?:相手の)?(トラッシュ|ボイド)に置(?:く|ける)/);
    if (m && !isPayClause(m.index, m[0].length)) {
      const counted = m[2] && /^\d+$/.test(m[2]);
      add('coreRemove', {
        ...coreSpec11(), side: 'opponent',
        count: counted ? Number(m[2]) : 99,
        targets: /すべて/.test(m[0].split('コア')[0]) ? 99 : 1,
        all: /すべて/.test(m[0].split('コア')[0]),
        to: destOf(counted ? m[3] : m[1]),
      });
    }
  }
  // 強制核心移除（相手は、そのスピリットのコア1個を〜に置かなければならない）
  m = B.match(/その(?:スピリット|アルティメット)のコア(\d+)個を(?:相手の)?(リザーブ|トラッシュ|ボイド)に置かなければならない/);
  if (m && !has('coreRemove')) {
    add('coreRemove', { side: 'opponent', count: Number(m[1]), targets: 1, to: destOf(m[2]) });
  }
  // 自身場上/棄核核心→虛空（自分のフィールドか、トラッシュのコア1個をボイドに置く）
  m = B.match(/自分のフィールドか、?トラッシュのコア(\d+)個をボイドに置く/);
  if (m && !has('coreFromTrash')) {
    add('coreFromTrash', { count: Number(m[1]), dest: 'void', targets: 1 });
  }
  // 棄核魂核心→場上/儲備/生命（資料缺字形「トラッシュの（ソウルコア）を」
  // ＝「トラッシュのを」；dest 由目的地判定，魂核心旗標供引擎置放）
  m = B.match(/自分のトラッシュの(?:（ソウルコア）)?を([^。]{0,40}?)に置(?:く|ける)/);
  if (m && !has('coreFromTrash') && !/することで/.test(B.slice(m.index, m.index + m[0].length + 4))) {
    const dest = m[1];
    add('coreFromTrash', {
      count: 1, soulCore: true,
      dest: /リザーブ/.test(dest) ? 'reserve' : /ライフ/.test(dest) ? 'life' : 'field',
      targets: 1,
    });
  }
  // 棄核非魂核心→場上（以外のコア合計N個までをそれらに／好きなだけ置く）
  m = B.match(/自分のトラッシュの(?:（ソウルコア）)?以外のコア(?:合計)?(\d+)個(?:まで)?を([^。]{0,30}?)に置(?:く|ける)/)
    || B.match(/自分のトラッシュの(?:（ソウルコア）)?以外のコア(?:すべて)?を、?([^。]{0,40}?)に(?:好きなだけ)?置(?:く|ける)/);
  if (m && !has('coreFromTrash')) {
    const counted = /^\d+$/.test(m[1] || '');
    add('coreFromTrash', {
      count: counted ? Number(m[1]) : 99, dest: 'field',
      targets: counted ? 3 : 1,
    });
  }
  // 棄核核心全回儲備（トラッシュにあるコアすべてを、自分のリザーブに置く）
  if (/自分のトラッシュにあるコアすべてを、?自分のリザーブに置く/.test(B)
      && !has('coreFromTrash')) {
    add('coreFromTrash', { count: 99, dest: 'reserve', targets: 1 });
  }
  // 儲備魂核心→自己精靈（リザーブの（ソウルコア）を自分のスピリットに置く）
  if (/自分のリザーブの（ソウルコア）を自分のスピリットに置くことができる/.test(B)
      && !has('coreFromReserve')) {
    add('coreFromReserve', { count: 1, dest: 'field', targets: 1, soulCore: true });
  }
  // 虛空核心依數量/Lv（1体につきコアN個／Lvと同じ数のコア）：數量由引擎
  // 依 perText/Lv 真計算（_coreGainCount），不是固定1個灌水。
  m = B.match(/ボイドから、?([^。]{0,55}?)1体につき、?コア(\d+)個を([^。]{0,30}?)に置(?:く|ける)/)
    || B.match(/ボイドから、?([^。]{0,40}?)につきコア(\d+)個を([^。]{0,30}?)に置(?:く|ける)/);
  if (m && !coreActionExists()) {
    const dest = m[3];
    const fields = { count: Number(m[2]), perText: m[1] };
    if (/自分のリザーブ/.test(dest)) add('coreToReserve', fields);
    else if (/この(?:スピリット|ネクサス|アルティメット)/.test(dest)) add('coreToSelf', fields);
    else if (/自分のライフ/.test(dest)) add('coreToLife', fields);
    else add('coreToOwnSpirit', { ...fields, targets: 1 });
  }
  m = B.match(/ボイドから、?このスピリットのLvと同じ(?:数|個数)のコアを([^。]{0,30}?)に置(?:く|ける)/);
  if (m && !coreActionExists()) {
    const dest = m[1];
    const fields = { count: 1, perLv: true };
    if (/リザーブ/.test(dest) && !/フィールド/.test(dest)) add('coreToReserve', fields);
    else if (/この(?:スピリット|ネクサス)/.test(dest)) add('coreToSelf', fields);
    else add('coreToReserve', fields); // フィールド/リザーブ擇一近似儲備
  }
  // 強化變體：核心除去置くコア+N／生命減る・減らすコア±N／置くコア・
  // その数を+N（核心增益）／BP破壊上限をBP+N
  m = B.match(/「コア除去効果」でリザーブに置くコアを\+(\d+)個/);
  if (m && !has('enhance')) add('enhance', { kind: 'coreRemove', amount: Number(m[1]) });
  m = B.match(/(?:減らす相手のライフのコアの数|減らすコア|減るコア(?:の数)?)を\+(\d+)個/);
  if (m && !has('enhance')) add('enhance', { kind: 'lifeDamage', amount: Number(m[1]) });
  m = B.match(/減るコア(?:の数)?を-(\d+)個/);
  if (m && !has('enhance')) add('enhance', { kind: 'lifeDamageReduce', amount: Number(m[1]) });
  m = B.match(/リザーブに置くコアを\+(\d+)個/);
  if (m && !has('enhance')) add('enhance', { kind: 'coreRemove', amount: Number(m[1]) });
  m = B.match(/(?:この効果で置くコア|ライフに置くコア)を\+(\d+)個/);
  if (m && !has('enhance')) add('enhance', { kind: 'coreGain', amount: Number(m[1]) });
  m = B.match(/コアが置かれるとき、その数を\+(\d+)個する/);
  if (m && !has('enhance')) add('enhance', { kind: 'coreGain', amount: Number(m[1]) });
  m = B.match(/「BP破壊効果」の上限をBP\+(\d+)する/);
  if (m && !has('enhance')) add('enhance', { kind: 'destroy', amount: Number(m[1]) });
  // 核心目的地轉向（〜のコアすべては、リザーブではなくトラッシュ/ボイドに
  // 置かれる）：引擎在破壞/生命/核心移除/回手時改目的地（coreDestRedirect）
  m = B.match(/コア(?:すべて|合計\d+個|\d+個)?は、?(?:相手の|自分の)?(?:リザーブ|トラッシュ)(?:\/トラッシュ)?ではなく(?:相手の)?(トラッシュ|ボイド|このスピリット)に置かれる/)
    || B.match(/(?:破壊した|破壊された)相手の(?:スピリット|アルティメット)(?:\/アルティメット)?(?:すべて)?の(?:上の)?コアすべては(?:相手の)?(トラッシュ|ボイド)に置かれる/)
    || B.match(/相手のライフの(?:ソウルコア)?以外のコアは(?:リザーブ\/トラッシュではなく)?(ボイド)に置かれる/);
  if (m && !has('coreDestRedirect')) {
    add('coreDestRedirect', {
      to: m[1] === 'このスピリット' ? 'self' : destOf(m[1]),
      scope: /ライフ/.test(m[0]) && !/破壊/.test(m[0]) ? 'life'
        : /破壊|フィールドを離れ/.test(m[0]) ? 'destroyed' : 'reserve',
    });
  }
  // 爆發即時發動變體（自分のバースト1つ／次のバースト／このカードのバースト）
  if (/(?:自分の)?バースト\d*つをただちに発動(?:できる|する)|次のバーストをただちに発動できる|このカードのバーストをただちに発動(?:する|できる)/.test(B)
      && !has('activateOwnBurst')) {
    add('activateOwnBurst', {});
  }
  // 棄卻區保護變體（一切の効果でない寫法）
  if (/トラッシュにあるカードすべては、?[^。]{0,35}効果を受けず、その効果を使えない/.test(B)
      && !has('trashProtection')) {
    add('trashProtection', { both: /お互いのトラッシュ/.test(B) });
  }
  // 牌庫破棄每回合上限（ターンにN枚までしか破棄されない）
  m = B.match(/デッキは、?(?:相手の効果では、?)?ターンに(\d+)枚までしか破棄されない/);
  if (m && !has('millProtection')) {
    add('millProtection', { side: 'both', perTurnCap: Number(m[1]) });
  }
  // 核心移動封鎖變體（コアは〜移動できない）
  if (/コアは、?[^。]{0,25}移動できない/.test(B) && !has('coreMoveLock')) {
    add('coreMoveLock', {
      target: /お互い|相手の/.test(B) ? 'opponent' : 'self',
      exhaustedOnly: /疲労状態の相手のスピリット/.test(B),
    });
  }
  // 核心增益封鎖變體（ボイドからコアを増やせない/増やせず）
  if (/ボイドからコアを増やせ(?:ない|ず)/.test(B) && !has('coreGainLock')) {
    add('coreGainLock', { side: /お互い/.test(B) ? 'both' : 'opponent' });
  }
  // 核心下限變體（取り除けない/取り除かれない）
  if (/コアは、?取り除けない|コアを取り除かれない|効果でコアを取り除かれない/.test(B)
      && !has('coreProtection')) {
    add('coreProtection', { minCores: -2 });
  }
  // 保護變體（対象にならない／フィールドから戻らない）
  if (/効果の対象にならない/.test(B) && !has('protection')) {
    add('protection', { side: 'self' });
  }
  if (/フィールドから(?:デッキ|手札|デッキ\/手札)に戻らない/.test(B) && !has('protection')) {
    add('protection', {
      side: 'self',
      scope: /自分の(?:スピリット|アルティメット)すべては/.test(B) ? 'ownAll' : 'self',
      family: (B.match(/系統[:：]?「([^」]+)」を持つ自分の/) || [])[1] || null,
    });
  }
  // 符號固定變體（全體/自身シンボルをNに固定する）
  m = B.match(/(?:スピリット|アルティメット)(?:\/アルティメット)?すべてのシンボルを(\d+)に固定する/)
    || B.match(/このスピリットのシンボルを(\d+)に固定する/)
    || B.match(/相手の(?:スピリット|アルティメット)\d*体?のシンボルを(\d+)に固定する/);
  if (m && !has('symbolSet')) {
    const oppAll = /すべてのシンボル/.test(m[0]) && !/自分の/.test(B.slice(Math.max(0, m.index - 30), m.index));
    add('symbolSet', {
      count: Number(m[1]),
      scope: oppAll ? 'opponentAll' : /このスピリット/.test(m[0]) ? 'self' : 'opponentTarget',
      side: /このスピリット/.test(m[0]) ? 'self' : 'opponent', targets: 1,
    });
  }
  // 計數視為（自分のカウントをNとして扱う，《零転醒》判定用）
  m = B.match(/自分のカウントを(\d+)として扱う/);
  if (m && !has('counterTreat')) {
    add('counterTreat', { value: Number(m[1]), target: 'own' });
  }
  // 對手主要步驟結束（その効果発揮後、相手のメインステップを終了する）
  if (/相手のメインステップを終了する/.test(B) && !has('endMainStep')) {
    add('endMainStep', { opponentOnly: true });
  }
  // 抽牌封鎖/上限（効果でドローできない／1枚しかドローできない）
  if (/(?:効果で|では)ドローできない|1枚しかドローできない|お互い、ドローできず|ドローステップ以外でドローできない/.test(B)
      && !has('drawLock')) {
    add('drawLock', {
      target: /お互い/.test(B) ? 'both' : 'opponent',
      cap: /1枚しかドローできない/.test(B) ? 1 : 0,
      effectOnly: /効果でドローできない|効果ではドローできない|バースト効果ではドローできない/.test(B),
    });
  }
  // 煌臨條件變更變體（条件を《系統名/色/コストN以上＆LvN以上》にできる）
  m = B.match(/条件を《([^》]+)》にできる/);
  if (m && !has('kourinCondChange')) {
    const inner = m[1];
    const names = [...inner.matchAll(/「([^」]+)」/g)].map((x) => x[1]);
    const costM = inner.match(/コスト(\d+)以上/);
    const lvM = inner.match(/Lv(\d+)以上/);
    const colorM = inner.match(/^(赤|緑|紫|白|青|黄)$/);
    if (names.length) add('kourinCondChange', { names });
    else if (costM || lvM) {
      add('kourinCondChange', {
        costMin: costM ? Number(costM[1]) : null,
        lvMin: lvM ? Number(lvM[1]) : null,
      });
    } else if (colorM) add('kourinCondChange', { color: COLOR_JA[colorM[1]] });
    else if (!/煌臨|契約/.test(inner)) add('kourinCondChange', { family: inner });
  }
  // 牌庫頂檢視重排（デッキの上からN枚を見て、上か下に戻す）
  m = B.match(/自分のデッキ(?:を|の)上から(\d+)枚(?:を|のカードの内容を)?(?:見て|オープンする|オープンして)[^。]{0,40}デッキの上か下に戻す/);
  if (m && !has('deckRearrange')) {
    add('deckRearrange', { count: Number(m[1]) });
  }
  // 破壞卡回場（破壊されたスピリット/ネクサスを疲労状態でフィールドに戻す）
  if (/破壊された(?:スピリット|ネクサス)\d*[体つ]?を[^。]{0,20}フィールドに戻す|そのスピリットを[^。]{0,15}フィールドに戻す/.test(B)
      && !has('summonFree') && !has('deployFree')) {
    add(/破壊されたネクサス|その破壊されたネクサス/.test(B) ? 'deployFree' : 'summonFree', {
      ...parseTargetSpec(B),
      from: 'trash', count: 1, exhausted: /疲労状態で/.test(B),
    });
  }
  // 無色效果視為／軽減全滿足視為
  if (/効果を無色として扱う/.test(B) && !has('colorSymbolTreat')) {
    add('colorSymbolTreat', { colorless: true });
  }
  if (/軽減すべてを満たしたものとして扱う/.test(B) && !has('alleviationTreat')) {
    add('alleviationTreat', { count: 99 });
  }
  // 費用視為變體（このカードは〜コストNとして扱う／手札のこのカードの
  // コストをNとして扱う／全體・指定對象をコストNとして扱う）
  m = B.match(/(?:このカードは|オープンされたこのカードは|このスピリットカードは)[^。]{0,45}?コスト(\d+)として扱う/)
    || B.match(/(?:手札|手元)(?:\/手元)?にあるこの(?:マジック)?カードのコストを(\d+)として扱う/)
    || B.match(/このマジックカードのコストを(\d+)として扱う/);
  if (m && !has('costSet')) add('costSet', { cost: Number(m[1]) });
  m = B.match(/自分の(?:合体スピリット|スピリット|アルティメット|ネクサス)すべてをコスト(\d+)として扱う/)
    || B.match(/お互いの合体スピリットのブレイヴすべてをコスト(\d+)として扱う/)
    || B.match(/自分の手札にある\[[^\]]+\](?:\/\[[^\]]+\])?すべてをコスト(\d+)として扱う/)
    || B.match(/自分のトラッシュにある系統[:：]?「([^」]+)」(?:\/「[^」]+」)?を持つ(?:スピリット)?カードすべてをコスト(\d+)として扱う/);
  if (m && !has('costSetNamed')) {
    add('costSetNamed', {
      family: m[2] ? m[1] : null,
      name: (m[0].match(/\[([^\]]+)\]/) || [])[1] || null,
      cost: Number(m[2] || m[1]),
      fieldOnly: /合体スピリット|ブレイヴすべて/.test(m[0]),
      both: /お互い/.test(m[0]),
    });
  }
  m = B.match(/(?:自分の)?(?:アルティメット|スピリット)(\d+)体をコスト(\d+)として扱う/)
    || B.match(/そのスピリットをコスト(\d+)としても扱う/);
  if (m && !has('costSetNamed')) {
    add('costSetNamed', {
      cost: Number(m[2] || m[1]), fieldOnly: true,
      scope: /そのスピリット/.test(m[0]) ? 'opponentTarget' : 'ownTarget',
    });
  }
  // 系統賦予（〜すべてに系統：「X」を与える／このスピリットに系統を与える）
  m = B.match(/系統[:：]?「([^」]+)」を与える/);
  if (m && !has('familyTreat')) {
    const scope = /このスピリットに系統/.test(B) ? null
      : /相手のスピリットすべてに/.test(B) ? 'opponentAll'
      : 'ownAll';
    add('familyTreat', { family: m[1], scope });
  }
  // 軽減シンボル賦予冒號型（軽減シンボル:黄を与える）
  m = B.match(/軽減シンボル[:：]((?:赤|緑|紫|白|青|黄)+)を与える/);
  if (m && !has('alleviationGive')) {
    add('alleviationGive', {
      color: COLOR_JA[m[1][0]], count: m[1].length,
      families: null, keyword: null,
      cardType: /マジックカードすべてに/.test(B) ? 'magic'
        : /スピリットカードすべてに/.test(B) ? 'spirit'
        : /ネクサスカードすべてに/.test(B) ? 'nexus' : null,
      selfOnly: false,
    });
  }
  // 打出限制變體（マジックを使用できない／色例外雙方／系統を持たない）
  if (!has('playRestriction')) {
    m = B.match(/(相手は|お互い、?)(?:コスト([\d/]+)の|コスト(\d+)以下の)?マジック(?:カード|の効果)?を使用できない/)
      || B.match(/(お互い、?)ターンに1回しかマジックの効果を使用できない/);
    if (m) {
      add('playRestriction', {
        target: m[1].startsWith('相手') ? 'opponent' : 'both',
        kind: 'magic', types: null,
        costMax: m[3] ? Number(m[3]) : null, costMin: null,
        costs: m[2] ? m[2].split('/').map(Number) : null,
        freeOnly: false, oncePerTurn: /ターンに1回しか/.test(m[0]),
      });
    } else if ((m = B.match(/お互い、手札\/手元の(赤|緑|紫|白|青|黄)以外のカードを使用できない/))) {
      add('playRestriction', {
        target: 'both', kind: 'any', types: null, costMax: null,
        costMin: null, costs: null, freeOnly: false, oncePerTurn: false,
        colorExcept: COLOR_JA[m[1]],
      });
    } else if ((m = B.match(/相手は、手札の系統[:：]?「([^」]+)」を持たないスピリットカードを使用できない/))) {
      add('playRestriction', {
        target: 'opponent', kind: 'summon', types: ['spirit'],
        costMax: null, costMin: null, costs: null, freeOnly: false,
        oncePerTurn: false, familyNot: m[1],
      });
    } else if (/相手は、フラッシュタイミング以外でカードを使用できない/.test(B)) {
      add('playRestriction', {
        target: 'opponent', kind: 'any', types: null, costMax: null,
        costMin: null, costs: null, freeOnly: false, oncePerTurn: false,
        flashOnly: true,
      });
    } else if (/相手はコストを支払わなければ、?マジックの効果を使用できない/.test(B)) {
      add('playRestriction', {
        target: 'opponent', kind: 'magic', types: null, costMax: null,
        costMin: null, costs: null, freeOnly: true, oncePerTurn: false,
      });
    }
  }
  // Flash封鎖變體／主要步驟使用限制變體
  if (/フラッシュ(?:の)?タイミングで[^。]{0,20}効果を使用できない|フラッシュタイミングで使う効果を使用できない/.test(B)
      && !has('flashLock')) {
    add('flashLock', { target: 'opponent', battleOnly: /バトル/.test(B) });
  }
  if (/メインステップで使用できない/.test(B) && !has('mainStepLock')) {
    add('mainStepLock', {});
  }
  // 魔法使用額外支付變體（ライフ/リザーブ/スピリットのコアを置かなければ
  // 使用できない、Nコスト支払わなければ発動/使用できない）
  m = B.match(/(?:ライフのコア(\d+)個をボイドに置かなければ|リザーブのコア(\d+)個をトラッシュに置かなければ|スピリットのコア(\d+)個を、?相手がボイドに置かなければ|(\d+)コストを支払わなければ)[^。]{0,20}(?:使用できない|発動\/使用できない)/);
  if (m && !has('magicUsePay')) {
    add('magicUsePay', { count: Number(m[1] || m[2] || m[3] || m[4]) });
  }
  // 免費魔法變體（手札マジックのフラッシュ効果を支払わずに使用できる等）
  if (!has('freeMagicHand') && !has('freeMagicUse')) {
    if (/自分の(?:赤|緑|紫|白|青|黄)(?:\/(?:赤|緑|紫|白|青|黄))?のマジックカードすべてを、?コストを支払わずに使用できる/.test(B)) {
      add('freeMagicUse', {});
    } else if (/マジックカード\d*枚?の(?:メイン\/)?フラッシュ効果\d*つ?を、?コストを支払わずに(?:ただちに)?使用できる/.test(B)
        || /手札にあるこの(?:マジック)?カードは、[^。]{0,60}コストを支払わずに(?:ただちに)?使用できる/.test(B)
        || /手札にあるマジックカード\d*枚?のフラッシュ効果を、?コストを支払わずに(?:ただちに)?使用できる/.test(B)) {
      const colM = B.match(/(赤|緑|紫|白|青|黄)(?:\/(?:赤|緑|紫|白|青|黄))?のマジックカード/);
      add('freeMagicHand', { color: colM ? COLOR_JA[colM[1]] : null });
    }
  }
  // 再發揮變體（破壊時/煌臨時/顕現時/召喚・煌臨時効果、メイン/フラッシュ
  // 効果、フラッシュ効果免費發揮、バースト効果發揮）
  if (!has('retriggerSummon')) {
    m = B.match(/『このスピリットの(破壊時|煌臨時|顕現時|召喚\/煌臨時|アタック時)』(?:を含む)?効果\d*つ?を[^。]{0,30}発揮(?:する|できる|させる)/);
    if (m) {
      const trig = { 破壊時: 'destroyed', 煌臨時: 'kourin', 顕現時: 'manifest',
        '召喚/煌臨時': 'summonOrKourin', アタック時: 'attack' }[m[1]];
      add('retriggerSummon', { trigger: trig, self: /このスピリット/.test(B) });
    } else if (/メイン\/フラッシュ効果\d*つ?を発揮(?:する|できる)/.test(B)
        || /フラッシュ効果をコストを支払わずに発揮できる/.test(B)
        || /このカードのバースト効果を発揮(?:する|できる)/.test(B)) {
      add('retriggerSummon', { self: true });
    }
  }
  // BP增減變體（指定/全體/そのスピリット/される/1体につき）
  m = B.match(/([^。]{0,50}?)1体につき、?BP\+(\d+)する/)
    || B.match(/([^。]{0,50}?)につきBP\+(\d+)する/);
  if (m && !has('bpPerCount') && !has('bpModify')) {
    add('bpPerCount', { amount: Number(m[2]), perText: m[1] });
  }
  if (!has('bpModify') && !has('bpPerCount')) {
    m = B.match(/自分のスピリットすべてを、?[^。]{0,45}?BP\+(\d+)する/)
      || B.match(/召喚された自分のスピリットすべてを、?[^。]{0,20}?BP\+(\d+)する/);
    if (m) {
      add('bpModify', { side: 'own', all: true, amount: Number(m[1]) });
    } else if ((m = B.match(/(?:アタックしている|【[^】]+】を持つ)?[^。]{0,35}?(?:スピリット|アルティメット)(?:\/アルティメット)?をBP\+(\d+)する/)
        || B.match(/そのスピリット(?:\/アルティメット)?をBP\+(\d+)(?:できる|する)/)
        || B.match(/自分のスピリット\d*体?の色を(?:赤|緑|紫|白|青|黄)として扱い、さらにBP\+(\d+)する/))) {
      add('bpModify', { side: 'own', count: 1, amount: Number(m[1]) });
    } else if ((m = B.match(/自分のスピリットは、?[^。]{0,40}?BP\+(\d+)される/))) {
      add('bpModify', { side: 'self', amount: Number(m[1]) });
    }
  }
  // 抽牌變體（相手手札枚数まで／手札N枚になるまで・ように／N枚まで／
  // ドロー枚数+Nできる／Lvと同じ枚数）
  if (/相手の手札と同じ枚数になるまでドロー/.test(B) && !has('drawEqualOpponent')) {
    add('drawEqualOpponent', { toOpponentHand: true });
  }
  m = B.match(/手札が(\d+)枚になる(?:ように|まで)、?自分はデッキからドロー/);
  if (m && !has('drawTo') && !has('draw')) add('drawTo', { total: Number(m[1]) });
  m = B.match(/デッキから(\d+)枚までドローできる/);
  if (m && !has('draw')) add('draw', { count: Number(m[1]) });
  m = B.match(/ドローする枚数を\+(\d+)枚できる/);
  if (m && !has('drawBonus')) add('drawBonus', { count: Number(m[1]) });
  if (/このスピリットのLvと同じ枚数ドローする/.test(B) && !has('draw')) {
    add('draw', { count: 1, perLv: true });
  }
  // 回手牌變體（スピリットだけを／持ち主の手札に／そのスピリットを）
  if (!has('bounce')) {
    if (/スピリットだけを手札に戻す/.test(B)) {
      add('bounce', { side: 'own', count: 1 });
    } else if ((m = B.match(/(?:コスト\d+以下の)?(?:スピリット|ネクサス)(すべて|\d+体)を(?:その)?持ち主の手札に戻す/))) {
      add('bounce', {
        side: 'opponent', all: m[1] === 'すべて',
        count: m[1] === 'すべて' ? 99 : Number(m[1].replace('体', '')),
        ...parseTargetSpec(B),
      });
    } else if (/そのスピリット\d+体を手札に戻す/.test(B) && /自分の/.test(B)) {
      add('bounce', { side: 'own', count: 1 });
    }
  }
  // 指定攻擊/強制攻擊/付費攻防變體
  if (/指定して同時にアタックできる|指定し、そのスピリット\/アルティメットにアタックできる/.test(B)
      && !has('designatedAttack')) {
    add('designatedAttack', { side: 'self' });
  }
  if (!has('forcedAttack') && !has('mustAttack')) {
    if (/その対象は、?可能ならアタックする/.test(B)) {
      add('forcedAttack', { side: 'opponent', count: 1, ...parseTargetSpec(B) });
    } else if (/相手は、?可能ならば必ずターンに\d+回以上アタックする/.test(B)) {
      add('forcedAttack', { side: 'opponent', count: 99, all: true });
    }
  }
  if (!has('combatPayRestriction')) {
    m = B.match(/相手は、?相手のライフのコア(\d+)個をボイドに置かなければ、?ブロックできない/)
      || B.match(/(?:対戦)?相手は、?[^。]{0,30}?(\d+)コスト支払わなければアタックできない/);
    if (m) {
      add('combatPayRestriction', {
        mode: /ブロックできない/.test(m[0]) ? 'block' : 'attack',
        count: Number(m[1]),
        payFrom: /ライフのコア/.test(m[0]) ? 'life' : 'reserve',
        to: 'void', costMax: null, uncombinedOnly: false,
        ultimateOnly: false, nonBlueOnly: false,
      });
    } else if ((m = B.match(/相手は、?ブロック(?:しない|するスピリット以外の)相手のスピリット(\d+)体を疲労させなければブロックできない/))) {
      add('combatPayRestriction', {
        mode: 'block', count: Number(m[1]), payKind: 'exhaustOwn',
        payFrom: 'reserve', to: 'trash', costMax: null,
        uncombinedOnly: false, ultimateOnly: false, nonBlueOnly: false,
        exhaustedOnly: false,
      });
    }
  }
  // 回復/疲勞自動詞變體
  if (!has('refresh')) {
    if (/自分の(?:[^。]{0,25})?スピリットすべては、?[^。]{0,35}回復する/.test(B)) {
      add('refresh', { side: 'own', all: true, count: 99, ...parseTargetSpec(B) });
    } else if (/このネクサスは回復する/.test(B)
        || /このスピリットは、?相手がデッキからカードをドローするとき回復する/.test(B)) {
      add('refresh', { side: 'self', count: 1 });
    }
  }
  if (!has('exhaust')) {
    if (/スピリットすべては疲労する/.test(B)) {
      add('exhaust', {
        side: /相手の/.test(B) ? 'opponent' : 'own',
        all: true, count: 99, ...parseTargetSpec(B),
      });
    } else if (/その合体スピリットは疲労する/.test(B)) {
      add('exhaust', { side: 'opponent', count: 1 });
    }
  }
  // 戰鬥限制できず形＋合體限制（アタックとブロックができず／
  // アタックと合体ができない）
  if (/アタックとブロックができず/.test(B)
      && !has('combatRestriction') && !has('combatLock')) {
    add('combatRestriction', {
      cannotAttack: true, cannotBlock: true, bpMax: null,
      scope: 'self', spiritStateOnly: /スピリット状態のとき/.test(B),
    });
  }
  if (/アタックと合体ができない/.test(B)) {
    if (!has('combatRestriction')) {
      add('combatRestriction', {
        cannotAttack: true, cannotBlock: false, bpMax: null,
        scope: 'self', spiritStateOnly: false,
      });
    }
    if (!has('combineRestriction')) add('combineRestriction', { costMax: null, both: false });
  }

  // 批次11：BPを比べ…破壊されたとき 的留場/回手只限戰鬥破壞，
  // 編碼 battleOnly 供 _trySurvive/_destroy 判定（舊版效果破壞也留場）。
  if (/BPを比べ[^。]{0,35}破壊されたとき/.test(body)) {
    for (const a of actions) {
      if (a.type === 'survive' || a.type === 'returnToHand') a.battleOnly = true;
    }
  }
  // 批次11 小家族：選棄手牌（相手は手札N枚を選んで破棄する）、
  // 合體全體分離（合体スピリットすべてを分離させる）。
  if (/相手は手札(\d+)枚を選んで破棄する/.test(B) && !actions.some((a) => a.type === 'discardOpponentHand')) {
    add('discardOpponentHand', { count: Number(B.match(/相手は手札(\d+)枚を選んで破棄する/)[1]) });
  }
  if (/合体(?:スピリット|アルティメット)(?:すべて|\d+体)を分離させる/.test(B)
      && !actions.some((a) => a.type === 'separateBraveEffect')) {
    add('separateBraveEffect', { side: 'opponent', all: /すべて/.test(B) });
  }
  // ---- 批次12 通用模式 ----
  // コア+Nできる（具名/自身補核心）→ coreToOwnSpirit
  m = B.match(/コア\+(\d+)(?:できる|する)/);
  if (m && !has('coreToOwnSpirit') && !has('coreToSelf')) {
    add('coreToOwnSpirit', { count: Number(m[1]), targets: 1 });
  }
  // 指定據點補到 LvN（必要なだけ）→ coreToOwnSpirit 近似補 2
  if (/Lv\dになるように、?ボイドからコアを必要なだけ/.test(B) && !has('coreToOwnSpirit')) {
    add('coreToOwnSpirit', { count: 2, targets: 1 });
  }
  // として扱う變則：Brave卡/無效果/具名視為 → nameTreat 旗標（靜態近似）
  if (/(?:ブレイヴカードとしても扱う|効果の記述を持たないスピリットとして扱う|としても扱う)/.test(B)
      && !actions.length) {
    add('nameTreat', {});
  }
  // 回復狀態召喚
  if (/回復状態で召喚する/.test(B) && !has('summonFree')) {
    add('summonFree', { from: 'hand', refreshed: true, ...parseTargetSpec(B) });
  }
  // 対象変更（このスピリットのみ/すべて）→ protection 近似（靜態）
  if (/その対象を(?:このスピリットのみ|すべて)にできる/.test(B) && !actions.length) {
    add('protection', { side: 'self' });
  }
  // 追加アタックステップ/追加ターン → extraStep 旗標（引擎未排程，靜態近似）
  if (/追加でアタックステップを1回だけ行う|このターン終了後、『自分のターン』を行う/.test(B) && !actions.length) {
    add('extraStep', {});
  }
  // 手元カード破棄 → discardOpponentHand 近似
  if (/相手の手元に置いてあるカード\d+枚を破棄/.test(B) && !has('discardOpponentHand')) {
    add('discardOpponentHand', { count: 1 });
  }
  // ---- 批次13：措辭變體真結算 ----
  // 原則同批次11：只補引擎已執行（_resolveAction/_applyOneTarget）或即時
  // 檢查（playCost/canCombat/_trashProtected/coreProtection 掃描等）的動作；
  // 付費子句（〜することで／〜なければ〜できない）不當效果解析。
  const payAfter13 = (mm) => /することで/.test(B.slice(mm.index + mm[0].length, mm.index + mm[0].length + 6))
    || isPayClause(mm.index, mm[0].length);
  // 核心移除變體：無体數/逗號+相手が/上にあるコア/ずつ全體（資料破損 す..て）/
  // リザーブ・トラッシュ擇一目的地/他のスピリット・リザーブ擇一（儲備近似）
  if (!has('coreRemove')) {
    m = B.match(/相手の(?:スピリット|アルティメット)(?:\/アルティメット)?(\d+)?体?(すべて|す..て)?(?:の上|上)?(?:の|に置いてある|にある)?コア(\d+)個(?:ずつ)?を、?(?:相手が)?(?:相手の|持ち主の)?(リザーブ|トラッシュ|ボイド)(?:\/(?:リザーブ|トラッシュ))?に置(?:く|ける|き)/)
      || B.match(/相手のスピリット(\d+)体のコア(\d+)個を他のスピリット\/リザーブに置(?:く|ける)/);
    if (m && !payAfter13(m)) {
      const all13 = !!m[2] && !/^\d+$/.test(m[2]);
      add('coreRemove', {
        ...coreSpec11(), side: 'opponent',
        count: Number(m[3] || m[2]), targets: all13 ? 99 : (m[1] ? Number(m[1]) : 1),
        all: all13, to: m[4] ? destOf(m[4]) : 'reserve',
      });
    } else if ((m = B.match(/相手の(?:スピリット\/リザーブ|リザーブ\/スピリット)のコア(\d+)個を(?:相手の)?(トラッシュ|ボイド)に置(?:く|ける)/))
        && !payAfter13(m)) {
      add('coreRemove', { side: 'opponent', count: Number(m[1]), targets: 1, to: destOf(m[2]) });
    } else if ((m = B.match(/相手のフィールドのコア(\d+)個を、?相手が(トラッシュ|ボイド)に置(?:く|ける)/))
        && !payAfter13(m)) {
      add('coreRemove', { side: 'opponent', count: Number(m[1]), targets: 1, to: destOf(m[2]) });
    } else if ((m = B.match(/お互いのスピリット上のコア(\d+)個をお互いの(トラッシュ|リザーブ)に置(?:く|ける)/))
        && !payAfter13(m)) {
      add('coreRemove', { side: 'opponent', count: Number(m[1]), targets: 1, to: destOf(m[2]) });
      add('coreRemove', { side: 'own', count: Number(m[1]), targets: 1, to: destOf(m[2]) });
    } else if ((m = B.match(/自分と相手のスピリット\d+体ずつのコア(\d+)個ずつを(トラッシュ|リザーブ)に置(?:く|ける)/))
        && !payAfter13(m)) {
      add('coreRemove', { side: 'opponent', count: Number(m[1]), targets: 1, to: destOf(m[2]) });
      add('coreRemove', { side: 'own', count: Number(m[1]), targets: 1, to: destOf(m[2]) });
    } else if ((m = B.match(/相手のスピリットとライフのコア(\d+)個ずつを(ボイド|トラッシュ|リザーブ)に置(?:く|ける)/))
        && !payAfter13(m)) {
      add('coreRemove', { side: 'opponent', count: Number(m[1]), targets: 1, to: destOf(m[2]) });
      if (!has('lifeDamage')) add('lifeDamage', { count: Number(m[1]), to: destOf(m[2]) });
    } else if ((m = B.match(/このスピリット以外のスピリットのコア(\d+)個ずつを持ち主のリザーブに好きなだけ置(?:く|ける)/))
        && !payAfter13(m)) {
      add('coreRemove', { side: 'opponent', count: Number(m[1]), targets: 99, all: true, to: 'reserve' });
      add('coreRemove', { side: 'own', count: Number(m[1]), targets: 99, all: true, to: 'reserve' });
    } else if ((m = B.match(/自分のスピリットのコア(\d+)個までを自分のリザーブに置(?:く|ける)/))
        && !payAfter13(m)) {
      add('coreRemove', { side: 'own', count: Number(m[1]), targets: 1, to: 'reserve' });
    }
  }
  // 對手據點/儲備核心→棄核（據點不可被 coreRemove 選中，儲備近似）
  m = B.match(/相手のネクサスかリザーブに置かれているコア(\d+)個を、?相手のトラッシュに置(?:く|ける)/);
  if (m && !has('coreTrashReserve') && !payAfter13(m)) {
    add('coreTrashReserve', { count: Number(m[1]) });
  }
  // 虛空核心放置變體：このスピリット上に／ずつ全體・據點上／スピリットN体の上に／
  // 據點數につき自身上（perText 真計算）／ライフにコア型
  if (!coreActionExists()) {
    if ((m = B.match(/ボイドから、?この(?:スピリット|ネクサス|アルティメット)上にコア(\d+)個を置(?:く|ける)/))
        && !payAfter13(m)) {
      add('coreToSelf', { count: Number(m[1]) });
    } else if ((m = B.match(/ボイドからコア(\d+)個をこの(?:スピリット|ネクサス)に置き/))
        && !payAfter13(m)) {
      add('coreToSelf', { count: Number(m[1]) });
    } else if ((m = B.match(/ボイドから、?コア(\d+)個ずつを(?:系統[:：]?「([^」]+)」を持つ)?自分の(?:スピリット|ネクサス)(すべて|\d+つ|\d+体)の上に置(?:く|ける)/))
        && !payAfter13(m)) {
      const all13 = m[3] === 'すべて';
      add('coreToOwnSpirit', {
        count: Number(m[1]), targets: all13 ? 99 : parseInt(m[3], 10), all: all13,
        family: m[2] || null,
      });
    } else if ((m = B.match(/(?:スピリット|ネクサス)(\d+)体の上にボイドからコア(\d+)個を置(?:く|ける)/))
        && !payAfter13(m)) {
      add('coreToOwnSpirit', { count: Number(m[2]), targets: Number(m[1]) });
    } else if ((m = B.match(/ボイドから、このスピリット以外のスピリット(\d+)体の上にコア(\d+)個を置(?:く|ける)/))
        && !payAfter13(m)) {
      add('coreToOwnSpirit', { count: Number(m[2]), targets: Number(m[1]) });
    } else if ((m = B.match(/ボイドから、?自分のフィールドにあるネクサス1つにつき、?コア(\d+)個をこのスピリット上に置(?:く|ける)/))
        && !payAfter13(m)) {
      add('coreToSelf', { count: Number(m[1]), perText: '自分のフィールドにあるネクサス' });
    } else if ((m = B.match(/ボイドから自分のライフにコア(\d+)個を置(?:く|ける)/))
        && !payAfter13(m)) {
      add('coreToLife', { count: Number(m[1]) });
    }
  }
  // 儲備/場上/自身核心→生命（來源核心不扣除，生命+1 真結算、來源近似；
  // 已有 coreFromReserve/coreFromTrash dest:life 時不重複加生命）
  if (!has('coreToLife')
      && !actions.some((a) => (a.type === 'coreFromReserve' || a.type === 'coreFromTrash')
        && a.dest === 'life')) {
    m = B.match(/(?:自分の)?(?:リザーブ|フィールド|このスピリット|自分のアルティメット)[^。]{0,25}?コア(\d+)個を(?:自分の)?ライフに置(?:く|ける)/)
      || B.match(/(?:自分の)?リザーブから、?自分のライフにコア(\d+)個を置(?:く|ける)/)
      || B.match(/自分のリザーブの(?:（ソウルコア）)?を自分のライフに置(?:く|ける)/);
    if (m && !payAfter13(m) && !/相手のライフ/.test(m[0])) {
      add('coreToLife', { count: m[1] ? Number(m[1]) : 1 });
    }
  }
  // 棄核核心→場上變體：好きなだけ／トラッシュからコアN個／魂核心（無括號・にある型）
  if (!has('coreFromTrash')) {
    if (/自分のトラッシュのコアを、?好きなだけこの(?:スピリット|ネクサス|アルティメット)に置(?:く|ける)/.test(B)) {
      add('coreFromTrash', { count: 99, dest: 'field', targets: 1 });
    } else if ((m = B.match(/自分のトラッシュから、?コア(\d+)個をこの(?:スピリット|ネクサス|アルティメット)上に置(?:く|ける)/))
        && !payAfter13(m)) {
      add('coreFromTrash', { count: Number(m[1]), dest: 'field', targets: 1 });
    } else if (/自分のトラッシュにある(?:（ソウルコア）|ソウルコア)を[^。]{0,35}に置(?:く|ける)/.test(B)
        && !/することで/.test(B)) {
      add('coreFromTrash', { count: 1, dest: 'field', targets: 1, soulCore: true });
    }
  }
  // BP 固定值變體：LvBPをNにする/として扱う、全體をBPNにする、そのスピリット型
  if (!has('bpSet')) {
    m = B.match(/(相手の|自分の|お互いの)?(?:分身)?(?:スピリット|アルティメット)(?:\/アルティメット)?(すべて|\d+体)の(?:Lv\d+(?:\/Lv\d+)*)?BPを(\d+)(?:にする|として扱う)/)
      || B.match(/(相手の|自分の)(?:スピリット|アルティメット)(?:\/アルティメット)?(すべて)をBP(\d+)にする/);
    if (m && !payAfter13(m)) {
      const all13 = m[2] === 'すべて';
      const spec13 = parseTargetSpec(B);
      delete spec13.count; delete spec13.all;
      const fields13 = {
        ...spec13, bp: Number(m[3]),
        count: all13 ? 99 : parseInt(m[2], 10),
        targets: all13 ? 99 : parseInt(m[2], 10), all: all13,
      };
      if (m[1] === 'お互いの') {
        add('bpSet', { ...fields13, side: 'opponent' });
        add('bpSet', { ...fields13, side: 'own' });
      } else {
        add('bpSet', { ...fields13, side: m[1] === '自分の' ? 'own' : 'opponent' });
      }
    } else if ((m = B.match(/そのスピリットの(?:Lv\d+(?:\/Lv\d+)*)BPを(\d+)として扱う/))
        && !payAfter13(m)) {
      add('bpSet', { side: 'opponent', count: 1, targets: 1, bp: Number(m[1]) });
    }
  }
  // 費用修正變體：手札魔法全體減費（無色）／場上全體をコスト±N／すべてのコストを±N
  // （fieldOnly，_matchesSpec 真判定費用規格）
  m = B.match(/自分の手札にあるマジックカードすべてのコストを-(\d+)する/);
  if (m && !has('costDownNamed')) {
    add('costDownNamed', { cardType: 'magic', amount: Number(m[1]) });
  }
  if (!has('costUpNamed')) {
    m = B.match(/系統[:：]?「([^」]+)」を持つ自分の(アルティメット|スピリット)すべてをコスト([+-])(\d+)する/);
    if (m) {
      add('costUpNamed', {
        family: m[1], cardType: m[2] === 'アルティメット' ? 'ultimate' : 'spirit',
        amount: (m[3] === '-' ? -1 : 1) * Number(m[4]), fieldOnly: true, scope: 'ownTarget',
      });
    } else if ((m = B.match(/(自分の|相手の)(?:(赤|緑|紫|白|青|黄)の)?(アルティメット|スピリット|ネクサス)すべてをコスト([+-])(\d+)する/))) {
      add('costUpNamed', {
        color: m[2] ? COLOR_JA[m[2]] : null,
        cardType: { アルティメット: 'ultimate', スピリット: 'spirit', ネクサス: 'nexus' }[m[3]],
        amount: (m[4] === '-' ? -1 : 1) * Number(m[5]), fieldOnly: true,
        scope: m[1] === '自分の' ? 'ownTarget' : 'opponentTarget',
      });
    } else if ((m = B.match(/(自分の|相手の)(アルティメット|スピリット|ネクサス)すべてのコストを([+-])(\d+)する/))) {
      add('costUpNamed', {
        cardType: { アルティメット: 'ultimate', スピリット: 'spirit', ネクサス: 'nexus' }[m[2]],
        amount: (m[3] === '-' ? -1 : 1) * Number(m[4]), fieldOnly: true,
        scope: m[1] === '自分の' ? 'ownTarget' : 'opponentTarget',
      });
    } else if (/そのスピリットカードと同じ系統を持つ自分のスピリットすべてをコスト\+(\d+)する/.test(B)) {
      add('costUpNamed', {
        cardType: 'spirit',
        amount: Number(B.match(/そのスピリットカードと同じ系統を持つ自分のスピリットすべてをコスト\+(\d+)する/)[1]),
        fieldOnly: true, scope: 'ownTarget',
      });
    }
  }
  // 棄卻區回手封鎖（相手はトラッシュからカードを手札に戻せない）→ trashProtection
  if (/(?:相手は|お互い、?)[^。]{0,20}トラッシュ(?:から|にある|の)カードを手札に(?:戻せない|加えられない)/.test(B)
      && !has('trashProtection')) {
    add('trashProtection', { both: /お互い/.test(B) });
  }
  // 核心下限變體：コアを取り除けない／コアは、取り除くことができない／
  // コアがN個より少なくならない（相手のスピリットすべてのコアを取り除けないは
  // 保護對象在對手側，引擎掃描只保護持有者場上，故排除）
  if (!has('coreProtection')
      && !/相手のスピリットすべての、?コアを取り除けない/.test(B)) {
    if (/コアを取り除けない|コアは、取り除くことができない/.test(B)) {
      add('coreProtection', { minCores: -2 });
    } else if ((m = B.match(/コアが(\d+)個より少なくならない/))) {
      add('coreProtection', { minCores: Number(m[1]) });
    }
  }
  // Flash 時機封鎖（フラッシュタイミングを行えない）
  if (/フラッシュタイミングを行えない/.test(B) && !has('flashLock')) {
    add('flashLock', {
      target: /お互い/.test(B) ? 'both' : 'opponent',
      battleOnly: /バトルの間/.test(B),
    });
  }
  // 棄核核心回儲備封鎖變體（N個戻せない／N個しか戻せない：數量・時機近似全封鎖）
  if (/(?:相手は、?相手のトラッシュのコア\d+個を相手のリザーブに戻せない|相手のトラッシュのコアを\d+個しか相手のリザーブに戻せない)/.test(B)
      && !has('coreReturnLock')) {
    add('coreReturnLock', { side: 'opponent' });
  }
  // 手札棄到 N 枚變體／選棄手牌／手元破棄／對手手札破棄（內容を見ないで型）
  if (!has('discardDownTo')) {
    m = B.match(/相手の手札を(\d+)枚になるように[^。]{0,25}破棄(?:する|できる)/)
      || B.match(/相手は手札が(\d+)枚になるように[^。]{0,20}破棄する/)
      || B.match(/相手の手札にある\/手元に置いてあるカードを合計(\d+)枚になるように破棄する/);
    if (m) add('discardDownTo', { side: 'opponent', total: Number(m[1]) });
  }
  if (!has('discardOwnHand')) {
    m = B.match(/自分は手札(\d+)枚を選んで破棄する/)
      || B.match(/自分の手札にある[^。]{0,30}カード(\d+)枚を破棄できる/);
    if (m && !payAfter13(m)) add('discardOwnHand', { count: Number(m[1]) });
  }
  if (!has('discardOpponentHand')) {
    m = B.match(/相手の手札(\d+)枚を[^。]{0,25}破棄する/)
      || B.match(/相手の手元にある[^。]{0,25}カード(\d+)枚を破棄できる/);
    if (m && !payAfter13(m)) {
      add('discardOpponentHand', { count: Number(m[1]) });
    } else if (/相手の手元にあるカードすべてを破棄する/.test(B)) {
      add('discardOpponentHand', { count: 99 });
    }
  }
  // 回牌庫/回手變體：デッキの上か下（底近似）／持ち主の手札（逗號型）／
  // 持ち主のデッキの一番上／デッキ上N枚檢視重排（オープン・内容を見る型）
  if (!has('bottomDeck') && !has('bounce') && !has('topDeck')) {
    if ((m = B.match(/相手のスピリット(\d+)体をデッキの上か下に戻す/))) {
      add('bottomDeck', { side: 'opponent', count: Number(m[1]) });
    } else if ((m = B.match(/スピリット(\d+)体を、その持ち主の手札に戻す/))) {
      add('bounce', { side: 'opponent', count: Number(m[1]) });
    } else if ((m = B.match(/自分か相手のスピリット(\d+)体を持ち主のデッキの一番上に戻す/))) {
      add('topDeck', { side: 'opponent', count: Number(m[1]) });
    }
  }
  if (!has('deckRearrange')) {
    m = B.match(/自分のデッキ(?:を|の)上から(\d+)枚(?:オープンする|のカードの内容を見る)。それらのカード1枚ずつをデッキの上か下に戻す/);
    if (m) add('deckRearrange', { count: Number(m[1]) });
  }
  // 攻擊步驟/戰鬥結束變體（終了させる・なくす型）
  if (/アタックステップを(?:終了させる|なくす)/.test(B) && !has('endAttackStep')) {
    add('endAttackStep', {});
  }
  if (/バトルをただちに終了させる/.test(B) && !has('endBattle')) {
    add('endBattle', {});
  }
  // 強制攻擊變體：指定した対象は可能ならアタックする／好きなだけ指定全體／
  // 自身必ずアタック・ブロック／指定對象へ可能ならアタック（指定攻擊）
  if (!has('forcedAttack') && !has('mustAttack')) {
    if (/相手のスピリット(?:\/アルティメット)?\d+体を指定(?:する|できる)[^。]*。[^。]{0,45}(?:その対象は|そのスピリット(?:\/アルティメット)?は)[^。]{0,30}可能ならアタックする/.test(B)) {
      add('forcedAttack', { side: 'opponent', count: 1, targets: 1 });
    } else if (/相手のスピリットを好きなだけ指定する。このターンの間、そのスピリットすべては可能ならアタックする/.test(B)) {
      add('forcedAttack', { side: 'opponent', count: 99, targets: 99, all: true });
    } else if (/このスピリットは可能なら必ずアタック\/ブロックする/.test(B)) {
      add('mustAttack', { side: 'self' });
    }
  }
  if (/このスピリットはこのステップの最初に、そのスピリットに可能ならアタックする/.test(B)
      && !has('designatedAttack')) {
    add('designatedAttack', { side: 'self' });
  }
  // 指定對象不能減生命（自分のライフは、その対象/スピリットから減らされない）
  m = B.match(/相手のスピリット(?:\/アルティメット)?(?:\/創界神ネクサス)?(\d+)[体つ]を指定する。このターンの間、自分のライフは、その(?:対象|スピリット)から減らされない/);
  if (m && !has('lifeBlockTarget')) {
    add('lifeBlockTarget', { side: 'opponent', count: Number(m[1]), targets: Number(m[1]) });
  }
  // 指定合體精靈不能戰鬥
  if (/指定された合体スピリットはバトルできない/.test(B) && !has('combatLock')) {
    add('combatLock', { side: 'opponent', count: 1, targets: 1, cannotAttack: true, cannotBlock: true });
  }
  // 破壞變體：BP上限全體（雙方）／自身バトル終了時破壊される／このネクサスは破壊される／
  // 對手色精靈バトル終了時破壊される
  m = B.match(/BP(\d+)以下のスピリットすべてを破壊する/);
  if (m && !payAfter13(m) && !/(?:相手|自分)の$/.test(B.slice(0, m.index))) {
    const bpMax13 = Number(m[1]);
    if (!actions.some((a) => a.type === 'destroy' && a.side === 'opponent' && a.all && a.bpMax === bpMax13)) {
      add('destroy', { side: 'opponent', all: true, count: 99, bpMax: bpMax13 });
    }
    if (!actions.some((a) => a.type === 'destroy' && a.side === 'own' && a.all && a.bpMax === bpMax13)) {
      add('destroy', { side: 'own', all: true, count: 99, bpMax: bpMax13 });
    }
  } else if (!has('destroy')) {
    if (/バトル終了時、この(?:スピリット|アルティメット|ネクサス)は破壊される|この(?:スピリット|アルティメット)は、?バトル終了時に破壊される|このネクサスは破壊される/.test(B)) {
      add('destroy', { side: 'self', count: 1 });
    } else if ((m = B.match(/相手の(赤|緑|紫|白|青|黄)のスピリットは、バトル終了時に破壊される/))) {
      add('destroy', { side: 'opponent', count: 1, color: COLOR_JA[m[1]] });
    }
  }
  // 棄卻區回手可能形（トラッシュに置かれた色カードを手札に加えられる）／コア+Nでき型
  m = B.match(/トラッシュに置かれた(赤|緑|紫|白|青|黄)のカード(\d+)枚を手札に加えられる/);
  if (m && !has('trashToHand')) {
    add('trashToHand', { count: Number(m[2]), color: COLOR_JA[m[1]] });
  }
  m = B.match(/コア\+(\d+)でき/);
  if (m && !has('coreToOwnSpirit') && !has('coreToSelf')) {
    add('coreToOwnSpirit', { count: Number(m[1]), targets: 1 });
  }
  // 召喚變體：棄卻區付魂核心召喚（summonPaid）／手札・手元系統卡召喚（啟動費用條款）
  if (!has('summonFree') && !has('summonPaid')) {
    m = B.match(/自分のトラッシュにある[^。]{0,45}カード(\d+)枚を、召喚コストに[^。]{0,15}使用することで召喚する/);
    if (m) {
      const name13 = (B.match(/カード名に「([^」]+)」を含む/) || B.match(/スピリットカードの「([^」]+)」/) || [])[1];
      add('summonPaid', {
        from: 'trash', payCost: null, count: Number(m[1]),
        nameContains: name13 || null, ...parseTargetSpec(B),
      });
    } else if ((m = B.match(/自分の手札\/手元にある系統[:：]?「([^」]+)」を持つカード(\d+)枚を召喚する/))) {
      add('summonFree', { from: 'hand', count: Number(m[2]), family: m[1] });
    }
  }
  // 免費/付費魔法使用變體（使用する型・トリガーカウンター・付費Flash使用は費用近似）
  if (!has('freeMagicHand') && !has('freeMagicUse')) {
    if (/自分の手札にあるマジックカード\d+枚をコストを支払わずに使用する/.test(B)
        || /自分のマジックカードの【[^】]+】を、コストを支払わずに使用できる/.test(B)
        || /マジックカード\d+枚(?:か、コスト\d+のマジックカード\d+枚)?のフラッシュ効果を、\d+コスト支払ってただちに使用できる/.test(B)
        || /コスト\d+以下のマジックカード\d+枚を、\d+コスト支払って使用できる/.test(B)) {
      add('freeMagicHand', { color: null });
    }
  }
  // 付費攔截變體：破壞合體/高核心自己精靈・棄魔法手牌才能攔截
  if (!has('combatPayRestriction')) {
    m = B.match(/相手は、?(?:コア\d+個以上の)?相手の(?:合体)?スピリット(?:か合体アルティメット)?(\d+)体を破壊しなければブロックできない/);
    if (m) {
      add('combatPayRestriction', {
        mode: 'block', count: Number(m[1]), payKind: 'destroyOwn',
        payFrom: 'reserve', to: 'trash', costMax: null, uncombinedOnly: false,
        ultimateOnly: false, nonBlueOnly: false, exhaustedOnly: false,
      });
    } else if ((m = B.match(/相手は、手札にあるマジックカード(\d+)枚を破棄しなければブロックできない/))) {
      add('combatPayRestriction', {
        mode: 'block', count: Number(m[1]), payKind: 'discardHand',
        payFrom: 'reserve', to: 'trash', costMax: null, uncombinedOnly: false,
        ultimateOnly: false, nonBlueOnly: false, exhaustedOnly: false,
      });
    }
  }
  // 對手場上魔法破棄（相手が破棄する型）
  m = B.match(/相手のフィールドにあるマジックカード(\d+)枚を相手が破棄する/);
  if (m && !has('destroyOpponentFieldMagic')) {
    add('destroyOpponentFieldMagic', { count: Number(m[1]) });
  }
  // 符號變體：シンボルNつを得る／シンボルNつ）を追加する／
  // 相手のスピリット/アルティメットN体のシンボルを0に固定する
  if (!has('symbolAdd')) {
    m = B.match(/シンボル(\d+)つを得る/) || B.match(/シンボル(\d+)つ）を追加する/);
    if (m) add('symbolAdd', { count: Number(m[1]) });
  }
  m = B.match(/相手のスピリット\/アルティメット(\d+)体のシンボルを(\d+)に固定する/);
  if (m && !has('symbolSet')) {
    add('symbolSet', {
      count: Number(m[2]), scope: 'opponentTarget', side: 'opponent',
      targets: Number(m[1]),
    });
  }
  // 自身回復限制（このスピリットは回復しない：回復步驟檢查）
  if (/このスピリットは回復しない/.test(B) && !has('refreshRestriction')) {
    add('refreshRestriction', { scope: 'self' });
  }
  // 效果召喚封鎖（効果でスピリットを召喚できない：對手免費召喚封鎖）
  if (/効果でスピリット(?:\/ブレイヴ)?を召喚できない/.test(B) && !has('playRestriction')) {
    add('playRestriction', {
      target: 'opponent', kind: 'summon', types: null, costMax: null,
      costMin: null, costs: null, freeOnly: true, oncePerTurn: false,
    });
  }
  // 使用/召喚額外支付變體（ライフ核心をトラッシュ/ボイドに置かなければ〜できない）
  if (!has('magicUsePay')) {
    m = B.match(/相手は、フラッシュタイミングでカードを使用するとき、相手のライフのコア(\d+)個をトラッシュに置かなければ使用できない/);
    if (m) {
      add('magicUsePay', { count: Number(m[1]) });
    } else if ((m = B.match(/(?:相手は|お互い、?)[^。]{0,65}ライフのコア(\d+)個をボイドに置かなければ召喚できない/))) {
      add('magicUsePay', { count: Number(m[1]), kind: 'card' });
    }
  }
  // 強化變體：BP破壊上限を+Nし／破棄枚数を+N枚／リザーブに置くコアの数を+N個／
  // 減らすライフのコアを+N個／聖命でライフに置くコアを2個にする
  if (!has('enhance')) {
    if ((m = B.match(/「BP破壊効果」の上限を\+(\d+)し/))) {
      add('enhance', { kind: 'destroy', amount: Number(m[1]) });
    } else if ((m = B.match(/【[^】]+】で破棄する(?:カードを、[^。]{0,30}|枚数を)\+(\d+)枚する/)
        || B.match(/効果でトラッシュに置く枚数を\+(\d+)枚する/))) {
      add('enhance', { kind: 'mill', amount: Number(m[1]) });
    } else if ((m = B.match(/リザーブに置くコアの数を\+(\d+)個する/)
        || B.match(/リザーブ\/トラッシュに置かれるコアの数を\+(\d+)個する/))) {
      add('enhance', { kind: 'coreRemove', amount: Number(m[1]) });
    } else if ((m = B.match(/減らす相手のライフのコアを\+(\d+)個する/))) {
      add('enhance', { kind: 'lifeDamage', amount: Number(m[1]) });
    } else if (/【聖命】でライフに置くコアを2個にする/.test(B)) {
      add('enhance', { kind: 'coreGain', amount: 1 });
    }
  }
  // 自己牌庫破棄變體（自分のトラッシュに置くことができる型）
  m = B.match(/自分のデッキの上から(\d+)枚を自分のトラッシュに置(?:く|ける)/);
  if (m && !has('mill')) {
    add('mill', { side: 'own', count: Number(m[1]) });
  }

  // ---- 批次15（改進批次14）：措辭變體真結算 ----
  // 原則同前：只補引擎已執行或即時檢查的動作，新動作型別同步在 game.js
  // 實作結算/掃描（lvCostModify/coreCap/coreMoveOpponent/deckUnder/
  // peekBurst/setBurstSelf/soulStatePlace/effectLockQuote/winGame 等）；
  // 付費子句（〜することで／〜なければ〜できない）不當效果解析。
  const payAfter15 = (mm) => /することで/.test(B.slice(mm.index + mm[0].length, mm.index + mm[0].length + 6))
    || isPayClause(mm.index, mm[0].length);
  const fam15 = (B.match(/系統[:：]?「([^」]+)」を持つ/) || [])[1] || null;
  const name15 = (B.match(/カード名に「([^」]+)」を含む/) || B.match(/カード名[:：「]([^」]+)」/) || [])[1] || null;
  const color15 = (B.match(/(赤|緑|紫|白|青|黄)(?:1色)?の(?:スピリット|アルティメット|ネクサス|創界神ネクサス|契約スピリット)/) || [])[1];

  // Lvコスト修正（LvNコストをMにする／Lvコストを±Nする）：levelOf 以
  // _lvCostFor 真判定各 Lv 核心門檻，Lv1 修正同步影響最低核心數。
  if (!has('lvCostModify')) {
    m = B.match(/(自分の|相手の|お互いの)?[^。]{0,45}?Lv(\d)?コストを(\d+)にする/)
      || B.match(/(自分の|相手の|お互いの)?[^。]{0,45}?Lv(\d)?コストを([+-]\d+)(?:する|できる|され)/);
    if (m && !payAfter15(m)) {
      const isSet = !/[+-]/.test(m[3]);
      add('lvCostModify', {
        scope: /この(?:スピリット|ネクサス|アルティメット)のLv/.test(m[0]) ? 'self'
          : m[1] === '相手の' ? 'opponent' : m[1] === 'お互いの' ? 'both' : 'own',
        lv: m[2] ? Number(m[2]) : null,
        setCost: isSet ? Number(m[3]) : null,
        amount: isSet ? null : Number(m[3]),
        family: fam15, name: name15,
        color: color15 ? COLOR_JA[color15] : null,
        cardType: /創界神ネクサス|ネクサス/.test(m[0]) ? 'nexus'
          : /アルティメット/.test(m[0]) ? 'ultimate' : null,
        floor: /Lvコストは0にならない/.test(B) ? 1 : 0,
      });
    }
  }
  // 核心上限（コアはN個より多くならない／N個以上にできない）：_coreCapFor
  // 在核心增益/手動放置時真封頂（超過部分不放置）。
  if (!has('coreCap')) {
    m = B.match(/(相手の|自分の|お互いの)?[^。]{0,35}?(?:スピリット|ネクサス)(?:\/ネクサス)?すべてのコアは、?(\d+)個より多くならない/)
      || B.match(/相手の(?:スピリット|アルティメット)すべては、?コアを(\d+)個以上にできない/);
    if (m) {
      add('coreCap', {
        scope: m[1] === '自分の' ? 'own' : m[1] === 'お互いの' ? 'both' : 'opponent',
        maxCores: m[2] ? Number(m[2]) : Number(m[1]) - 1,
      });
    }
  }
  // 核心下限變體（このスピリット上に置いてあるコアは取り除くことはできない／
  // スピリットすべての上のコアは転召以外で取り除くことができない／
  // コストN以下の自分のスピリットすべては相手によってコアをリザーブに置かれない／
  // 自分の色スピリットすべてのコアの数は相手によって0個にならない／
  // このスピリットのコアは自分によってN個より少なくならない）
  if (!has('coreProtection')) {
    if (/このスピリット上に置いてあるコアは取り除くことはできない/.test(B)) {
      add('coreProtection', { minCores: -2, scope: 'self' });
    } else if (/スピリットすべての上のコアは、?【[^】]+】以外で取り除くことができない/.test(B)) {
      add('coreProtection', { minCores: -2, scope: 'both' });
    } else if (/自分のスピリットすべては、?相手によってコアをリザーブに置かれない/.test(B)) {
      add('coreProtection', { minCores: -2, scope: 'own' });
    } else if (/コアの数は、?相手によって0個にならない/.test(B)) {
      add('coreProtection', { minCores: 1, scope: 'own' });
    } else if ((m = B.match(/このスピリットのコアは、?[^。]{0,15}?(\d+)個より少なくならない/))) {
      add('coreProtection', { minCores: Number(m[1]), scope: 'self' });
    }
  }
  // 創界神ネクサスコア→虛空（相手/自分の創界神ネクサスNつ・すべてのコアN個
  // ずつ/までをボイドに置く）：coreRemove nexusOnly，候選池改含據點。
  if (!has('coreRemove')) {
    m = B.match(/(相手の|自分の)(?:(赤|緑|紫|白|青|黄)\d?色?の)?創界神ネクサス(すべて|(\d+)つ)?のコア(\d+)個(?:ずつ|まで)?をボイドに置(?:く|ける)/);
    if (m && !payAfter15(m)) {
      const all15 = m[3] === 'すべて';
      add('coreRemove', {
        side: m[1] === '自分の' ? 'own' : 'opponent', nexusOnly: true,
        count: Number(m[5]), targets: all15 ? 99 : (m[4] ? Number(m[4]) : 1),
        all: all15, to: 'void',
        color: m[2] ? COLOR_JA[m[2]] : null,
      });
    }
  }
  // 上のコア舊措辭：コスト上限全體ずつ／コアをN個だけ残し／すべてのスピリット
  // 上に置かれたコアをN個ずつだけ残し／ネクサスすべての上に置いてあるコア
  // すべて／Lvと同じ個数／1体につき1個／ブロックした・宣言したスピリット上
  if (!has('coreRemove')) {
    m = B.match(/相手のコスト(\d+)以下のスピリットすべての上のコア(\d+)個ずつを相手のリザーブに置(?:く|ける)/);
    if (m && !payAfter15(m)) {
      add('coreRemove', {
        side: 'opponent', count: Number(m[2]), targets: 99, all: true,
        costMax: Number(m[1]), to: 'reserve',
      });
    } else if ((m = B.match(/すべてのスピリット上に置かれたコアを(\d+)個ずつだけ残し、?それ以外をその持ち主の(リザーブ|トラッシュ)に置(?:く|ける)/))
        && !payAfter15(m)) {
      add('coreRemove', { side: 'opponent', count: 99, keepCores: Number(m[1]), targets: 99, all: true, to: destOf(m[2]) });
      add('coreRemove', { side: 'own', count: 99, keepCores: Number(m[1]), targets: 99, all: true, to: destOf(m[2]) });
    } else if ((m = B.match(/(?:相手の)?スピリット(\d+)体の上(?:に置かれた|に置いてある)?の?コアを(\d+)個だけ残し、?それ以外を(?:その持ち主の|相手の)?(リザーブ|トラッシュ)に置(?:く|ける)/))
        && !payAfter15(m)) {
      add('coreRemove', {
        side: 'opponent', count: 99, keepCores: Number(m[2]),
        targets: Number(m[1]), to: destOf(m[3]),
      });
    } else if (/ネクサスすべての上に置いてあるコアすべてを持ち主のトラッシュに置(?:く|ける)/.test(B)) {
      add('coreRemove', { side: 'opponent', nexusOnly: true, count: 99, targets: 99, all: true, to: 'trash' });
      add('coreRemove', { side: 'own', nexusOnly: true, count: 99, targets: 99, all: true, to: 'trash' });
    } else if ((m = B.match(/相手のスピリット上のコアを、このスピリットのLvと同じ個数、?相手のリザーブに置(?:く|ける)/))
        && !payAfter15(m)) {
      add('coreRemove', { side: 'opponent', count: 1, countFromSourceLv: true, targets: 1, to: 'reserve' });
    } else if ((m = B.match(/相手のスピリット(\d+)体の上から、?([^。]{0,35}?)1体につき、?コア(\d+)個を相手のリザーブに置(?:く|ける)/))
        && !payAfter15(m)) {
      add('coreRemove', {
        side: 'opponent', count: Number(m[3]), perText: m[2],
        targets: Number(m[1]), to: 'reserve',
      });
    } else if ((m = B.match(/相手のスピリット上のコアを、?【([^】]+)】を持つ自分のスピリット1体につき(\d+)個、?相手のリザーブに置(?:く|ける)/))
        && !payAfter15(m)) {
      add('coreRemove', {
        side: 'opponent', count: Number(m[2]), perKeyword: m[1],
        targets: 1, to: 'reserve',
      });
    } else if ((m = B.match(/ブロックしたスピリット上のコア(\d+)個までを相手のリザーブに置(?:く|ける|くことができる)/))
        && !payAfter15(m)) {
      add('coreRemove', { side: 'opponent', count: Number(m[1]), targets: 1, blockerOnly: true, to: 'reserve' });
    } else if ((m = B.match(/アタックを宣言したスピリットは、そのスピリット上のコア(\d+)個をトラッシュに置かなければならない/))) {
      add('coreRemove', { side: 'opponent', count: Number(m[1]), targets: 1, attackerOnly: true, to: 'trash' });
    } else if ((m = B.match(/お互いは、それぞれ自分のスピリット上に置いてあるコア(\d+)個を、?持ち主のトラッシュに置(?:く|ける)/))
        && !payAfter15(m)) {
      // 合計N個を各スピリットから1個ずつ近似（總量不超過N）
      add('coreRemove', { side: 'opponent', count: 1, targets: Number(m[1]), to: 'trash' });
      add('coreRemove', { side: 'own', count: 1, targets: Number(m[1]), to: 'trash' });
    }
  }
  // 對手精靈間核心移動（他の相手のスピリットに移動／1個だけ残しそれ以外を
  // 別のスピリット上に置く）：coreMoveOpponent 真搬移。
  if (!has('coreMoveOpponent')) {
    m = B.match(/相手のスピリットのコア(\d+)個を他の相手のスピリットに移動(?:させる|できる)/);
    if (m && !payAfter15(m)) {
      add('coreMoveOpponent', { count: Number(m[1]) });
    } else if (/スピリット1体を指定し、そのスピリット上のコアを1個だけ残し、それ以外を同じフィールドにいる別のスピリット上に置く/.test(B)) {
      add('coreMoveOpponent', { count: 99, keepCores: 1 });
    }
  }
  // 對手儲備核心全送棄核
  if (/相手のリザーブにあるコアすべてを相手のトラッシュに置(?:く|ける)/.test(B)
      && !has('coreTrashReserve')) {
    add('coreTrashReserve', { count: 99 });
  }
  // 核心目的地轉向變體（相手のリザーブに置かれるコアすべてはトラッシュに
  // 置かれる）：_placeReturnedCores 真轉向（來源限定近似全轉向）。
  if (/リザーブに置かれる(?:ライフの)?コアすべては(?:相手の)?トラッシュに置かれる/.test(B)
      && !has('coreDestRedirect')) {
    add('coreDestRedirect', { to: 'trash', scope: 'reserve' });
  }
  // 牌庫破棄每回合上限變體（「デッキ破棄効果」では、ターンにN枚まで）
  m = B.match(/デッキは、?[^。]{0,35}?ターンに(\d+)枚までしか破棄されない/);
  if (m && !has('millProtection')) {
    add('millProtection', {
      side: /お互いのデッキ/.test(B) ? 'both' : 'self',
      perTurnCap: Number(m[1]),
    });
  }
  // 棄卻區封鎖變體（トラッシュにある…カードすべては効果を受けず使えない／
  // 相手のトラッシュにあるスピリットカードすべては相手の効果を受けず）
  if (/トラッシュにある[^。]{0,45}カードすべては、?[^。]{0,25}効果を受けず、その効果を使えない/.test(B)
      && !has('trashProtection')) {
    add('trashProtection', { both: /お互いのトラッシュ/.test(B) });
  }
  // 虛空→生命核心封鎖（ボイドからライフにコアを置けない）：coreGainLock
  // dest:life 只擋生命增益，不擋其他核心增益。
  if (/ボイドからライフにコアを置けない/.test(B) && !has('coreGainLock')) {
    add('coreGainLock', { side: 'both', dest: 'life' });
  }
  // 全體回復封鎖（スピリットすべてはネクサス/マジックの効果で回復しない：
  // 回復步驟真封鎖，效果回復近似一併封鎖）
  if (/スピリットすべては、?[^。]{0,20}効果で回復しない/.test(B)
      && !has('refreshRestriction')) {
    add('refreshRestriction', { scope: 'both' });
  }
  // 同色魔法限定（相手はフィールドにあるシンボルと同じ色のマジックカード
  // しか使用できない）：_playRestrictionBlocks 以場上符號色真判定。
  if (/相手は、?相手のフィールドにあるシンボルと同じ色のマジックカードしか使用できない/.test(B)
      && !has('playRestriction')) {
    add('playRestriction', {
      target: 'opponent', kind: 'magic', sameColorOnly: true,
      types: null, costMax: null, costMin: null, costs: null,
      freeOnly: false, oncePerTurn: false,
    });
  }
  // 費用限定召喚封鎖（相手は手札にあるコストN/Mの色スピリットカードを
  // 召喚/《煌臨》できない）：playRestriction costs+colors 真判定。
  m = B.match(/相手は手札にあるコスト([\d\/]+)の(?:(赤|緑|紫|白|青|黄)\/(赤|緑|紫|白|青|黄)の)?スピリットカードは?を?召喚(?:\/《[^》]*煌臨》)?できない/);
  if (m && !has('playRestriction')) {
    add('playRestriction', {
      target: 'opponent', kind: 'summon',
      costs: m[1].split('/').map(Number),
      colors: [m[2], m[3]].filter(Boolean).map((c) => COLOR_JA[c]),
      types: ['spirit'], costMax: null, costMin: null,
      freeOnly: false, oncePerTurn: false,
    });
  }
  // 棄核核心搬移封鎖（お互い、トラッシュのコアをフィールド/リザーブに
  // 置けない）：coreReturnLock both（回復步驟棄核不回儲備真封鎖）。
  if (/トラッシュのコアを[^。]{0,20}置くことができない|トラッシュのコアを[^。]{0,20}置けない/.test(B)
      && !has('coreReturnLock')) {
    add('coreReturnLock', { side: 'both' });
  }
  // 自身核心放置封鎖（このカードには…このネクサスの効果以外でコアを置けない）
  if (/このカードには[^。]{0,35}効果以外でコアを置けない/.test(B)
      && !has('corePlaceLock')) {
    add('corePlaceLock', { scope: 'self' });
  }
  // 卡名視為變體（[名前]として扱う／カード名：「X」として扱う／「X」としても扱い）
  if (!has('nameTreat')) {
    m = B.match(/\[([^\]]+)\]として扱う/)
      || B.match(/カード名[:：「]([^」]+)」として扱う/)
      || B.match(/この(?:カード|スピリット|カード\/スピリット)は「([^」]+)」としても扱い/);
    if (m) add('nameTreat', { name: m[1] });
  }
  // 費用固定を型（手札にあるこのスピリットカードのコストをNにする等；
  // Lvコスト/アクセルコスト除外，條件由 playCost _conditionMet 判定）
  if (!has('costSet') && !has('lvCostModify')) {
    m = B.match(/(?<!Lv\d)(?<!アクセル)コストを(\d+)にする/);
    if (m && !payAfter15(m)) add('costSet', { cost: Number(m[1]) });
  }
  // 手札魔法全體加費（お互いの手札にあるマジックカードすべてをコスト+Nする）
  m = B.match(/お互いの手札にあるマジックカードすべてを?コストを?\+(\d+)する/);
  if (m && !has('costUpNamed')) {
    add('costUpNamed', { cardType: 'magic', amount: Number(m[1]), both: true });
  }
  // 指定攻擊變體（そのアルティメット/合体スピリットにアタックできる／
  // アタックすることができる）
  if (/指定し、その(?:スピリット|アルティメット|合体スピリット)にアタック(?:する)?ことができる|指定し、その(?:スピリット|アルティメット|合体スピリット)にアタックできる/.test(B)
      && !has('designatedAttack')) {
    add('designatedAttack', { side: 'self' });
  }
  // 戰鬥勝利回復（自分の色スピリットはBPを比べ…破壊したとき回復する）：
  // refresh own 全體，條件由 _conditionMet battleDestroyed 判定。
  if (/自分の(?:赤|緑|紫|白|青|黄)のスピリットは、?BPを比べ相手のスピリットだけを破壊したとき回復する/.test(B)
      && !has('refresh')) {
    add('refresh', { side: 'own', all: true, count: 99, color: color15 ? COLOR_JA[color15] : null });
  }
  if (/このスピリットは、?自分のネクサスが破壊されたとき回復する/.test(B)
      && !has('refresh')) {
    add('refresh', { side: 'self', count: 1 });
  }
  // 爆發即時發動させる型（自分のバースト1つをただちに発動させる）
  if (/バースト\d*つをただちに発動させる/.test(B) && !has('activateOwnBurst')) {
    add('activateOwnBurst', {});
  }
  // 召喚條件體數視為（召喚条件に数えることができる）
  if (/召喚条件に数えることができる/.test(B) && !has('spiritCountTreat')) {
    const cnt15 = B.match(/スピリット(\d+)体として、?召喚条件に数える/)
      || B.match(/を(\d+)体として、?召喚条件に数える/);
    add('spiritCountTreat', { count: cnt15 ? Number(cnt15[1]) : 1 });
  }
  // 防不住（「破壊効果」は装甲以外では防げない／ライフ減少は防げない）：
  // unpreventable，_hasProtection/_lifeDamageAllowed 掃描持有者條款真繞過。
  if (/防げない/.test(B) && !has('unpreventable')) {
    add('unpreventable', {
      kind: /ライフの減少は/.test(B) ? 'life' : 'destroy',
      family: fam15,
    });
  }
  // 對手引用效果封鎖（相手は「ドローしたとき/手札が増えたとき」効果を
  // 発揮できない）：effectLockQuote，_fireEffects 以引用短語真封鎖，
  // 封鎖條款自身條件（ドローしたとき等）先判定。
  m = B.match(/相手は「([^」]+)」効果を発揮できない/);
  if (m && !has('effectLockQuote')) {
    add('effectLockQuote', { phrases: m[1].split('/') });
  }
  // 牌庫/手牌裏向き置於精靈下（デッキの上からN枚を裏向きで…下に置ける）：
  // deckUnder 真搬移至 underCards（離場時棄置近似不處理）。
  if (!has('deckUnder')) {
    m = B.match(/自分のデッキ(?:の|を)上から(\d+)枚(?:まで)?を?、?裏向きで[^。]{0,45}下に置(?:く|ける)/)
      || B.match(/自分の手札(\d+)枚までを裏向きでこの(?:スピリット|ネクサス)の下に置(?:く|ける)/);
    if (m && !payAfter15(m)) {
      add('deckUnder', {
        count: Number(m[1]),
        from: /自分の手札/.test(m[0]) ? 'hand' : 'deck',
      });
    }
  }
  // 爆發內容查看（相手のバーストNつの内容を見る）：peekBurst 真標記揭示。
  m = B.match(/相手のバースト(\d+)つの内容を見る(?:ことができる)?/);
  if (m && !has('peekBurst')) add('peekBurst', { count: Number(m[1]) });
  // 單體效果無效（自分のスピリット1体の効果1つを無効にする）
  if (/自分のスピリット1体の効果1つを無効にする/.test(B) && !has('negateEffect')) {
    add('negateEffect', { side: 'own' });
  }
  // 效果再發揮（自分のスピリットの効果を1つ選ぶ。その効果をもう一度発揮させる）
  if (/効果をもう一度発揮させる|同じ【[^】]+】をもう1度だけ発揮する/.test(B)
      && !has('retriggerSummon') && !has('retriggerKeyword')) {
    add('retriggerSummon', {});
  }
  // 關鍵字發揮變體（このスピリットの【K】を発揮する／自分のスピリット
  // 1体・すべての【K】を発揮できる・させる／カード名すべては【K】を発揮できる）
  if (!has('retriggerKeyword')) {
    m = B.match(/この(?:スピリット|アルティメット)(?:が持つ)?の?【([^】]+)】を発揮(?:する|させる|できる)/)
      || B.match(/自分の(?:スピリット|ブレイヴ)(?:1体|すべて)の【([^】]+)】を発揮(?:する|させる|できる)/)
      || B.match(/自分のカード名[:：「][^」]+」すべては【([^】]+)】を発揮できる/)
      || B.match(/破壊せずに【([^】]+)】を発揮できる/);
    if (m && !/【(?:神技|契約技)】/.test(m[0])) {
      add('retriggerKeyword', {
        keyword: m[1],
        targetOwn: /自分の(?:スピリット|ブレイヴ)/.test(m[0]),
      });
    }
  }
  // 戰鬥 BP Lv 視為（バトルでBPを比べるときLvNBPを使用する）
  m = B.match(/バトルでBPを比べるときLv(\d)BPを使用する/);
  if (m && !has('bpTreatLv')) {
    add('bpTreatLv', {
      lv: Number(m[1]),
      scope: /スピリットすべては/.test(B) && !/自分の/.test(B) ? 'both' : 'own',
      keyword: (B.match(/【([^】]+)】を持つ/) || [])[1] || null,
    });
  }
  // 対象全體化強化（「BP-効果」を発揮するとき、その対象をすべてにする）
  if (/対象をすべてにする/.test(B) && !has('enhance')) {
    add('enhance', { kind: 'bpModify', amount: 0, targetAll: true });
  }
  // 自身設置爆發（このスピリットをバーストとしてセットする）
  if (/このスピリットをバーストとしてセットする/.test(B) && !has('setBurstSelf')) {
    add('setBurstSelf', {});
  }
  // 自身免費使用/召喚（手札にあるこのカードは…コストを支払わずに使用する／
  // 召喚コストすべてを支払ったものとして召喚する；支付條件近似不強制）
  if (/手札にあるこのカードは、?[^。]{0,70}コストを支払わずに使用する/.test(B)
      && !has('costSet')) {
    add('costSet', { cost: 0 });
  }
  if (/召喚コストすべてを支払ったものとして召喚する/.test(B)
      && !has('summonFree') && !has('summonPaid')) {
    add('summonFree', { from: 'self', count: 1 });
  }
  // 使用條件限定（自分のスピリットが0体でトラッシュにスピリットカードが
  // 0枚のときしか使えない）：useRestriction onlyWhenEmpty 真判定。
  if (/自分のスピリットが0体で自分のトラッシュにスピリットカードが0枚のときしか使えない/.test(B)
      && !has('useRestriction')) {
    add('useRestriction', { onlyWhenEmpty: true });
  }
  // 召喚最低支付（コストを支払わなければ召喚できない／Nコスト以上支払わ
  // なければ召喚できない／除外・破棄しなければ召喚できない後者近似最低1）
  if (!has('summonPayLock')) {
    m = B.match(/(\d+)コスト以上支払わなければ召喚できない/);
    if (m) add('summonPayLock', { minCost: Number(m[1]) });
    else if (/(?:このスピリットカードは|このブレイヴカードは|このネクサスカードは)[^。]{0,45}(?:コストを支払わなければ|除外しなければ|破棄しなければ)(?:召喚|配置)できない/.test(B)) {
      const cost15 = B.match(/(\d+)コストを支払わなければ配置できない/);
      add('summonPayLock', { minCost: cost15 ? Number(cost15[1]) : 1 });
    }
  }
  // 團隊全取得（すべてのチームを得る）
  if (/すべてのチームを得る/.test(B) && !has('teamMarker')) {
    add('teamMarker', { all: true });
  }
  // 輕減符號色滿足（条件にあるシンボルの色N色を満たす）：alleviationTreat
  m = B.match(/シンボルの色(\d)色を満たす/);
  if (m && !has('alleviationTreat')) {
    add('alleviationTreat', { count: Number(m[1]) });
  }
  // 依數量破棄牌庫（相手の手札1枚につき1枚破棄／このスピリット上の
  // コア1個につき1枚破棄）：mill 動態枚數真計算。
  if (!has('mill')) {
    if (/相手のデッキを上から、?相手の手札1枚につき1枚破棄する/.test(B)) {
      add('mill', { side: 'opponent', count: 1, perOppHand: true });
    } else if (/相手のデッキを上から、このスピリット上に置かれているコア1個につき、?1枚破棄する/.test(B)) {
      add('mill', { side: 'opponent', count: 1, perSourceCore: true });
    }
  }
  // 牌庫上+下各回1體
  m = B.match(/相手のスピリット(\d+)体をデッキの上と下に1体ずつ戻す/);
  if (m && !has('bottomDeck')) {
    add('topDeck', { side: 'opponent', count: 1 });
    add('bottomDeck', { side: 'opponent', count: 1 });
  }
  // ミラージュ據點效果（自分の色ミラージュは効果以外のネクサスのLv1/Lv2
  // 効果も発揮する）：mirageNexusEffect，_allClauses 納入ミラージュ條款。
  if (/ミラージュは、?効果以外のネクサスのLv\d\/Lv\d効果も発揮する/.test(B)
      && !has('mirageNexusEffect')) {
    add('mirageNexusEffect', {});
  }
  // 棄手牌枚數減少強化（破棄する手札の枚数を-N枚する）
  m = B.match(/破棄する(?:自分の)?手札の枚数を-(\d+)枚(?:する|できる)/);
  if (m && !has('enhance')) {
    add('enhance', { kind: 'discardOwnHand', amount: -Number(m[1]) });
  }
  // Brave 符號固定（このスピリットのブレイヴのシンボルを0に固定する）
  m = B.match(/このスピリットのブレイヴのシンボルを(\d+)に固定する/);
  if (m && !has('symbolSet')) {
    add('symbolSet', { count: Number(m[1]), scope: 'brave', side: 'self' });
  }
  // 全體 Lv1 視為（相手のスピリットすべてをLv1にする）
  if (/相手のスピリットすべてをLv1にする/.test(B) && !has('lvTreat')) {
    add('lvTreat', { scope: 'opponentAll', setLv: 1 });
  }
  // 指定對象費用+N（自分のスピリット1体をコスト+Nする）：costUpNamed
  // targeted，_applyOneTarget 標記本回合費用修正，_matchesSpec 真判定。
  m = B.match(/自分のスピリット(\d+)体をコスト\+(\d+)する/);
  if (m && !has('costUpNamed')) {
    add('costUpNamed', {
      amount: Number(m[2]), targeted: true, side: 'own',
      count: Number(m[1]), targets: Number(m[1]),
    });
  }
  // 全體色視為（お互いの…すべての色とシンボルは白として扱う）
  m = B.match(/すべての色とシンボルは(赤|緑|紫|白|青|黄)として扱う/);
  if (m && !has('colorTreat')) {
    add('colorTreat', { colors: [COLOR_JA[m[1]]], scope: 'bothAll' });
  }
  // 追加步驟（追加でドローステップかリフレッシュステップを1回だけ行う／
  // 自分もリフレッシュステップを行う）：extraStep 真結算抽牌/回復。
  if (/追加で(?:ドローステップかリフレッシュステップ|ドローステップ|リフレッシュステップ)を1回だけ行う|自分もリフレッシュステップを行う/.test(B)
      && !has('extraStep')) {
    add('extraStep', {
      draw: /ドローステップ/.test(B),
      refresh: /リフレッシュステップ/.test(B),
    });
  }
  // 勝利條件（このネクサスのコアN個をボイドに置くことでゲームに勝利する）
  m = B.match(/このネクサスのコア(\d+)個をボイドに置くことで、?自分はゲームに勝利する/);
  if (m && !has('winGame')) {
    add('winGame', { coreCost: Number(m[1]) });
  }
  // 魂狀態放置（カードN枚を魂状態にできる）
  m = B.match(/カード(\d+)枚を魂状態にできる/);
  if (m && !has('soulStatePlace')) {
    add('soulStatePlace', { count: Number(m[1]), family: fam15 });
  }
  // 手牌同狀態交換（手札にあるこのスピリットカードは…同じ状態で入れ替える）
  if (/手札にあるこのスピリットカードは、?[^。]{0,45}同じ状態で入れ替えることができる/.test(B)
      && !has('swapWithHand')) {
    add('swapWithHand', { name: name15 });
  }
  // 自身核心數分虛空核心回儲備（このスピリット上に置かれたコア1個につき
  // コア1個を自分のリザーブに置く）
  if (/ボイドから、このスピリット上に置かれたコア1個につき、?コア1個を自分のリザーブに置く/.test(B)
      && !has('coreToReserve')) {
    add('coreToReserve', { count: 1, perSourceCore: true });
  }
  // 核心移除數強化變體（リザーブに置かれるコアの数を+N個する）
  m = B.match(/リザーブに置かれるコアの数を\+(\d+)個する/);
  if (m && !has('enhance')) {
    add('enhance', { kind: 'coreRemove', amount: Number(m[1]) });
  }
  // 自選棄手牌變體（自分は手札N枚を破棄する）
  if (!has('discardOwnHand')) {
    m = B.match(/自分は手札(\d+)枚を破棄(?:する|できる)/);
    if (m && !payAfter15(m)) add('discardOwnHand', { count: Number(m[1]) });
  }
  // 煌臨封鎖（相手は《煌臨》できない／お互い《転醒》を発揮できない／
  // このスピリットは合体/《煌臨》できない）：kourinLock 真檢查煌臨入口。
  if (!has('kourinLock')) {
    if (/相手は《[^》]*煌臨》できない/.test(B)) {
      add('kourinLock', { target: 'opponent' });
    } else if (/お互い、?《転醒》を発揮できない/.test(B)) {
      add('kourinLock', { target: 'both' });
    } else if (/このスピリットは、?合体\/《[^》]*煌臨》できない/.test(B)) {
      add('kourinLock', { target: 'self' });
      if (!has('combineRestriction')) add('combineRestriction', { scope: 'self' });
    }
  }
  // 神技封鎖（相手の創界神ネクサスの【神技】は発揮できない／を発揮させない）
  if (/相手の創界神ネクサス(?:すべて)?の【神技】(?:は発揮できない|を発揮させない)/.test(B)
      && !has('effectNegation')) {
    add('effectNegation', { scope: 'opponentAll', keyword: '神技' });
  }
  // 爆發替代條件（バースト条件が［X］の自分のバーストは［Y］にも発動できる）
  if (/バースト条件が［[^］]+］の自分のバーストは、?［[^］]+］にも発動できる/.test(B)
      && !has('burstAltCondition')) {
    add('burstAltCondition', {});
  }
  // 付費攻防變體（リザーブのコアN個をトラッシュに置かなければアタック/
  // ブロックできない／アタックするスピリットのコアN個を…置かなければ、
  // アタックできない／手札2枚とフィールドのコア2個を…）：mode both 真支付。
  if (!has('combatPayRestriction')) {
    m = B.match(/相手は、?相手のリザーブのコア(\d+)個をトラッシュに置かなければアタック\/ブロックできない/);
    if (m) {
      add('combatPayRestriction', {
        mode: 'both', count: Number(m[1]), payFrom: 'reserve', to: 'trash',
        costMax: null, uncombinedOnly: false, ultimateOnly: false, nonBlueOnly: false,
      });
    } else if ((m = B.match(/相手は、?アタックする相手のスピリット(?:\/アルティメット)?のコア(\d+)個をトラッシュに置かなければ、?アタックできない/))) {
      add('combatPayRestriction', {
        mode: 'attack', count: Number(m[1]), payFrom: 'field', to: 'trash',
        costMax: null, uncombinedOnly: false, ultimateOnly: false, nonBlueOnly: false,
      });
    } else if ((m = B.match(/相手は、?相手のスピリット(\d+)体をデッキの下に戻さなければブロックできない/))) {
      add('combatPayRestriction', {
        mode: 'block', count: Number(m[1]), payKind: 'bottomDeckOwn',
        payFrom: 'reserve', to: 'trash',
        costMax: null, uncombinedOnly: false, ultimateOnly: false, nonBlueOnly: false,
      });
    }
  }
  // 對手主要步驟結束時使用（手札にあるこのマジックカードは相手のメイン
  // ステップ終了時に使用できる）：useRestriction notOwnTurn 近似。
  if (/手札にあるこのマジックカードは、?相手のメインステップ終了時に使用できる/.test(B)
      && !has('useRestriction')) {
    add('useRestriction', { notOwnTurn: true });
  }
  // ---- 批次16（改進批次15）：未解析高頻家族真結算 ----
  // 原則同前：新動作型別同步在 game.js 實作結算/即時檢查；條件未判定
  // 仍算部分解析（hasUnparsedCondition 只加 game.js 真判定者）。
  const fam16 = (B.match(/系統[:：]?「([^」]+)」(?:\/「[^」]+」)*を持つ/) || [])[1] || null;
  const name16 = (B.match(/カード名に「([^」]+)」(?:を含む|と入っている)/)
    || B.match(/カード名[:：「]([^」]+)」/) || [])[1] || null;

  // 多體攔截（スピリットN体でないとブロックできない／可能ならN体で
  // ブロックし同時にバトル／N体までを指定して同時にバトル）：
  // declareBlock 真要求 N 體（自動補足攔截者並疲勞），戰鬥逐體比較。
  if (!has('multiBlock')) {
    m = B.match(/スピリット(\d+)体(?:\/アルティメット\d+体)?で(?:ないと|ブロック)/)
      || B.match(/相手のスピリット(\d+)体までを指定して同時にバトル/);
    if (m) {
      add('multiBlock', {
        count: Number(m[1]),
        paySoulCore: /（ソウルコア）を(?:自分の)?トラッシュに置くことで/.test(B),
        family: fam16,
      });
    }
  }
  // 戰鬥比較替代（BPのかわりにLv/コスト/コアの数を比べ／BPの高い
  // スピリットが破壊される）：_resolveCombat 以替代值真比較。
  if (!has('battleCompare')) {
    if (/BPのかわりにLvを比べ/.test(B)) add('battleCompare', { mode: 'lv' });
    else if (/BPのかわりにコストを比べ/.test(B)) add('battleCompare', { mode: 'cost' });
    else if (/BPのかわりにコアの数を比べ/.test(B)) add('battleCompare', { mode: 'cores' });
    else if (/BPの低いスピリットではなく、BPの高いスピリットが破壊される/.test(B)) {
      add('battleCompare', { mode: 'highBp' });
    }
  }
  // 攔截者規格限制（コストN以上の相手スピリットでしかブロックできない／
  // LvNスピリットかLvMアルティメットでしかブロックできない）
  if (!has('blockRestriction')) {
    m = B.match(/相手は、コスト(\d+)以上の相手のスピリット(?:\/アルティメット)?でしかブロックできない/);
    if (m) add('blockRestriction', { costMin: Number(m[1]) });
    else if ((m = B.match(/相手は、Lv(\d+)のスピリットか、Lv(\d+)のアルティメットでしかブロックできない/))) {
      add('blockRestriction', { spiritLv: Number(m[1]), ultimateLv: Number(m[2]) });
    }
  }
  // 付費攔截變體（ブロックするスピリット以外の1体を疲労／1体を重疲労／
  // 1体のコアすべてをトラッシュに置かなければブロックできない）
  if (!has('combatPayRestriction')) {
    if (/ブロックするスピリット以外の相手のスピリット1体を疲労させなければブロックできない/.test(B)) {
      add('combatPayRestriction', {
        mode: 'block', count: 1, payKind: 'exhaustOwn',
        payFrom: 'reserve', to: 'trash', costMax: null,
        uncombinedOnly: false, ultimateOnly: false, nonBlueOnly: false,
      });
    } else if (/相手は、相手のスピリット1体を重疲労させなければブロックできない/.test(B)) {
      add('combatPayRestriction', {
        mode: 'block', count: 1, payKind: 'exhaustOwn', heavy: true,
        payFrom: 'reserve', to: 'trash', costMax: null,
        uncombinedOnly: false, ultimateOnly: false, nonBlueOnly: false,
      });
    } else if (/相手は、相手のスピリット1体のコアすべてを相手のトラッシュに置かなければブロックできない/.test(B)) {
      add('combatPayRestriction', {
        mode: 'block', count: 1, payKind: 'coreAllTrash',
        payFrom: 'reserve', to: 'trash', costMax: null,
        uncombinedOnly: false, ultimateOnly: false, nonBlueOnly: false,
      });
    }
  }
  // Flash 付費變體（フラッシュ効果を使うときライフコア+Nコスト余分／
  // スピリット1体を疲労させなければ使えない）：magicUsePay 真加費/疲勞。
  if (!has('magicUsePay')) {
    m = B.match(/相手はフラッシュ効果を使うとき、相手のライフのコア(\d+)個をトラッシュに置き、(\d+)コスト余分に支払わなければ使えない/);
    if (m) add('magicUsePay', { count: Number(m[2]), lifeCores: Number(m[1]), flashOnly: true });
    else if (/相手はフラッシュ効果を使うとき、相手のスピリット1体を疲労させなければ使えない/.test(B)) {
      add('magicUsePay', { count: 0, exhaustOwn: 1, flashOnly: true });
    }
  }
  // 支付來源封鎖變體（マジック使用ときリザーブから支払えない／コストは
  // すべてリザーブから／スピリット上・フィールドのコアでは支払えない／
  // スピリット/ネクサスの効果でコストを支払うことができない）
  if (!has('reservePayLock')) {
    if (/相手はマジックカードを使用するとき、リザーブからコストを支払えない/.test(B)
        || /相手は、手札にあるマジックカードを使用するとき、コストの支払いに.*を使用しなければ使用できない/.test(B)) {
      add('reservePayLock', { target: 'opponent', magicOnly: true });
    } else if (/コストはすべてリザーブから支払われなくてはならない/.test(B)) {
      add('reservePayLock', { target: 'opponent', fieldPayLock: true });
    } else if (/相手は、マジックカードのコストを支払うとき、相手の(?:スピリット上の|フィールドの)コアでは支払えない/.test(B)) {
      add('reservePayLock', { target: 'opponent', fieldPayLock: true, magicOnly: true });
    } else if (/相手は、スピリット\/ネクサスの効果でコストを支払うことができない/.test(B)) {
      add('reservePayLock', { target: 'opponent', effectPayLock: true });
    }
  }
  // 手牌增益封鎖（効果で手札を増やすことができない／軽減シンボルを
  // 増やすことができない）：_drawCard/search 真封鎖（抽牌步驟除外）。
  if (/手札を増やすことができない|手札を増やす\/破棄することができない/.test(B)
      && !has('handGainLock')) {
    add('handGainLock', { both: /お互い/.test(B) });
  }
  if (/手札のカードの軽減シンボルを増やすことができない/.test(B)
      && !has('alleviationLock')) {
    add('alleviationLock', { both: true });
  }
  // 牌庫破棄上限變體（ターンにN枚以上破棄されない＝上限N-1／1度にN枚
  // 以上破棄されるとき破棄枚数をM枚にする／デッキ破棄枚数上限+N枚）
  if (!has('millProtection')) {
    m = B.match(/(?:ターンに|1ターンに)(\d+)枚以上破棄されない/);
    if (m) {
      add('millProtection', {
        side: /お互いのデッキ|お互い/.test(B) ? 'both' : 'self',
        perTurnCap: Number(m[1]) - 1,
      });
    } else if ((m = B.match(/デッキが1度に(\d+)枚以上破棄されるとき、破棄枚数を(\d+)枚にする/))) {
      add('millProtection', { side: 'self', perEffectCap: Number(m[2]) });
    }
  }
  m = B.match(/デッキ破棄枚数の（上限\*枚）の数を\+(\d+)枚する/);
  if (m && !has('enhance')) add('enhance', { kind: 'mill', amount: Number(m[1]) });
  // 核心搬移疲勞（コアを置く、または取り除くと疲労する）：手動搬移與
  // 效果核心移除時真疲勞受影響精靈。
  if (/コアを置く、または取り除(?:いたとき|くと)、?疲労する/.test(B)
      && !has('coreMoveExhaust')) {
    add('coreMoveExhaust', {
      scope: /相手の/.test(B) ? 'opponentAll' : /白のスピリットは/.test(B) ? 'colorAll' : 'bothAll',
      color: /白のスピリット/.test(B) ? 'white' : null,
    });
  }
  // 特性喪失（【K】/系統すべてをないものとして扱い、新たに得ることも
  // ない）：_instanceKeywords/_instanceFamilies 真移除。
  if (!has('loseTrait')) {
    m = B.match(/【([^】]+)】をな(?:い|い)ものとして扱い、新たに得ることもない/)
      || B.match(/【([^】]+)】を無いものとして扱い、新たに得ることもない/);
    if (m) {
      add('loseTrait', {
        keyword: m[1],
        scope: /相手のスピリットすべて/.test(B) ? 'opponentAll' : 'bothAll',
        costMax: (B.match(/コスト(\d+)以下のスピリットすべて/) || [])[1]
          ? Number(B.match(/コスト(\d+)以下のスピリットすべて/)[1]) : null,
      });
    } else if (/系統すべてをないものとして扱い、新たに得ることもない/.test(B)) {
      add('loseTrait', {
        familyAll: true,
        scope: /相手のスピリットすべて/.test(B) ? 'opponentAll' : 'bothAll',
        coreMax: (B.match(/コアが(\d+)個以下/) || [])[1]
          ? Number(B.match(/コアが(\d+)個以下/)[1]) : null,
      });
    }
  }
  // 關鍵字效果封鎖變體（このスピリットの【K】を発揮させない／相手の
  // スピリットの【K】は発揮できない・発揮されない／創界神ネクサス1つの
  // 【神技】を発揮させない）：effectNegation keyword 真封鎖。
  if (!has('effectNegation')) {
    m = B.match(/このスピリットの【([^】]+)】を発揮させない/)
      || B.match(/相手のスピリットの【([^】]+)】は発揮(?:できない|されない)/)
      || B.match(/相手の創界神ネクサス\d+つの【([^】]+)】を発揮させない/);
    if (m) {
      add('effectNegation', {
        keyword: m[1],
        scope: /このスピリット/.test(m[0]) ? 'self' : 'opponentAll',
      });
    } else if (/自分のスピリットすべての【([^】]+)】は、条件を無視して発揮する/.test(B)) {
      add('retriggerKeyword', {
        keyword: B.match(/【([^】]+)】は、条件を無視して発揮する/)[1],
        targetOwn: true, ignoreCondition: true,
      });
    }
  }
  // 召喚封鎖變體（相手の手札にあるコストN/Mのスピリットカードは
  // 召喚/《煌臨》できない／手元カードを使えない／トラッシュ魔法同色魔法
  // 使用できない／コストN以上カードを使えない）
  if (!has('playRestriction')) {
    m = B.match(/相手の手札にあるコスト([\d\/]+)のスピリットカードは召喚(?:\/《[^》]*煌臨》)?できない/);
    if (m) {
      add('playRestriction', {
        target: 'opponent', kind: 'summon', types: ['spirit'],
        costs: m[1].split('/').map(Number),
        costMax: null, costMin: null, freeOnly: false, oncePerTurn: false,
      });
    } else if (/相手は手元にあるカードを使えない/.test(B)) {
      add('playRestriction', {
        target: 'opponent', kind: 'any', types: null,
        costMax: null, costMin: null, costs: null,
        freeOnly: false, oncePerTurn: false, handZoneOnly: true,
      });
    } else if (/相手は、相手のトラッシュにあるマジックカードと同じ色のマジックの効果を使用できない/.test(B)) {
      add('playRestriction', {
        target: 'opponent', kind: 'magic', types: null,
        costMax: null, costMin: null, costs: null,
        freeOnly: false, oncePerTurn: false, trashMagicColor: true,
      });
    } else if ((m = B.match(/相手は、ブロック前のフラッシュタイミングで、相手の手札にあるコスト(\d+)以上のカードを使えない/))) {
      add('playRestriction', {
        target: 'opponent', kind: 'any', types: null,
        costMax: null, costMin: Number(m[1]), costs: null,
        freeOnly: false, oncePerTurn: false, preBlockFlash: true,
      });
    } else if (/お互い、手元のマジックカード以外の手札\/手元のカードを使用できない/.test(B)) {
      add('playRestriction', {
        target: 'both', kind: 'any', types: null,
        costMax: null, costMin: null, costs: null,
        freeOnly: false, oncePerTurn: false, nonMagicOnly: true,
      });
    }
  }
  // 煌臨可否變體（条件を無視して《煌臨》できる／カード名・色しか
  // 重ねられない／このスピリットには「X」を《煌臨》できる／色カードを
  // 《煌臨》できる／手札カードを条件無視で重ねられる）
  if (!has('kourinIgnoreCondition') && !has('kourinOnly')) {
    if (/条件を無視して、?このスピリットに《[^》]*煌臨》できる/.test(B)
        || /コアが\d+個以上のこのネクサスには、系統[:：]?「[^」]+」を持つカードを、条件を無視して、《[^》]*煌臨》できる/.test(B)
        || /スピリット状態のこのブレイヴにはカード名に「[^」]+」を含むカードを条件を無視して《[^》]*煌臨》できる/.test(B)) {
      add('kourinIgnoreCondition', { name: name16, family: fam16 });
    } else if ((m = B.match(/このスピリットにはカード名に「([^」]+)」を含むカードしか《[^》]*煌臨》で重ねられない/))) {
      add('kourinOnly', { name: m[1] });
    } else if ((m = B.match(/スピリット状態のこのブレイヴには(赤|緑|紫|白|青|黄)のカードしか《[^》]*煌臨》で重ねられない/))) {
      add('kourinOnly', { color: COLOR_JA[m[1]] });
    } else if ((m = B.match(/このスピリットには、カード名[:：「]([^」]+)」を《[^》]*煌臨》できる/))) {
      add('kourinIgnoreCondition', { name: m[1] });
    } else if ((m = B.match(/このアルティメットには、(赤|緑|紫|白|青|黄)のスピリットカードを《[^》]*煌臨》できる/))) {
      add('kourinIgnoreCondition', { color: COLOR_JA[m[1]] });
    } else if (/自分の手札(?:\/トラッシュ)?にある系統[:：]?「[^」]+」を持つカード\d+枚を、条件を無視して、.*自分のスピリットに《[^》]*煌臨》で重ねられる/.test(B)
        || /自分の手札にある系統[:：]?「[^」]+」を持つカード\d+枚を、.*自分のスピリットに《[^》]*煌臨》で重ねられる/.test(B)) {
      add('kourinFromHand', { family: fam16, ignoreCondition: true });
    }
  }
  // Brave 合體變體（フィールドのブレイヴ1つと合体できる／他のスピリット
  // に合体させることができる／系統ブレイヴを合体していないアルティメット
  // に合体できる／分離させ合体できる／左右・色別・無符號追加合體）
  if (!has('combineFromField') && !has('braveCapacity')) {
    if (/フィールドにある自分のブレイヴ\d+つと合体できる|フィールドにある系統[:：]?「[^」]+」を持つ自分のブレイヴ\d+つを、合体していない自分のアルティメットに合体できる/.test(B)) {
      add('combineFromField', { family: fam16 });
    } else if (/このブレイヴを他の自分のスピリットに合体させることができる/.test(B)) {
      add('combineFromField', { selfBrave: true });
    } else if (/自分の合体スピリット\d+体からブレイヴを分離させ、自分のスピリット\d+体に合体できる/.test(B)) {
      add('combineFromField', { separateFirst: true });
    } else if (/自分のスピリット状態のブレイヴ\d+体を、自分のスピリット\d+体に合体させる/.test(B)) {
      add('combineFromField', {});
    } else if (/異魔神ブレイヴを左右に\d+つずつ合体できる/.test(B)) {
      add('braveCapacity', { count: 2, onBrave: true });
    } else if (/赤\/紫\/緑\/白\/黄\/青のブレイヴ\d+つずつと合体できる/.test(B)) {
      add('braveCapacity', { count: 6 });
    } else if (/シンボルを持たないブレイヴ\d+つと合体できる/.test(B)) {
      add('braveCapacity', { count: 2 });
    } else if (/合体スピリットの系統[:：]?「[^」]+」を持たないブレイヴすべてを分離させる/.test(B)) {
      add('separateBraveEffect', { all: true, notFamily: fam16 });
    }
  }
  // 魂狀態化變體（このカードは魂状態にできる／「X」すべては魂状態に
  // できる）：soulStatePlace 自棄卻區真放置。
  if (!has('soulStatePlace')) {
    if (/このカードは魂状態にできる/.test(B)) {
      add('soulStatePlace', { count: 1, self: true });
    } else if ((m = B.match(/自分の「([^」]+)」すべては、魂状態にできる/))) {
      add('soulStatePlace', { count: 99, name: m[1] });
    }
  }
  // 牌庫頂查看/翻開（相手のデッキの1番上のカードの内容を見る／
  // デッキの1番上のカードをひっくり返す）：peekDeckTop 真揭示標記。
  if (!has('peekDeckTop')) {
    if (/相手のデッキの1番上のカードの内容を見る/.test(B)) {
      add('peekDeckTop', { side: 'opponent', count: 1 });
    } else if (/自分か相手のデッキの1番上のカードをひっくり返す/.test(B)) {
      add('peekDeckTop', { side: 'opponent', count: 1, flip: true });
    }
  }
  // 爆發查看後破棄（相手のバースト1つの内容を見て、スピリットカード/
  // コストN以上のカードのとき破棄する）：peekBurst+條件破棄真結算。
  if (!has('peekBurst')) {
    m = B.match(/相手のバースト(\d+)つの内容を見て、(スピリットカード|コスト(\d+)以上のカード)のとき破棄する/);
    if (m) {
      add('peekBurst', {
        count: Number(m[1]), destroyIf: true,
        destroyType: m[2] === 'スピリットカード' ? 'spirit' : null,
        destroyCostMin: m[3] ? Number(m[3]) : null,
      });
    }
  }
  // 破壞後復活/核心回生命（破壊されたスピリットを疲労状態でフィールド
  // に戻す／破壊されたスピリットからコア1個をライフに置く）
  if (!has('reviveDestroyed')) {
    if (/破壊された[^。]{0,35}スピリット\d+体を疲労状態で自分のフィールドに戻す/.test(B)) {
      add('reviveDestroyed', { count: 1, exhausted: true, family: fam16 });
    } else if (/破壊されたスピリットからコア(\d+)個を自分のライフに置く/.test(B)) {
      add('coreToLife', { count: 1, fromDestroyed: true });
    }
  }
  // 戰鬥勝利回復變體（指定スピリットはBP比べ破壊したとき回復／
  // ブロック・アタックしたスピリットは回復／ブロックされたとき回復）
  if (!has('battleWinRefresh')) {
    if (/そのスピリットはBPを比べ相手のスピリットだけを破壊したとき回復する/.test(B)
        || /自分のブロックしたスピリットは回復する/.test(B)
        || /自分のアタックしたスピリットは回復する/.test(B)) {
      add('battleWinRefresh', {});
    } else if (/相手のアルティメットにブロックされたとき回復する/.test(B)
        || /BP\d+以下の相手のスピリットにブロックされたとき回復する/.test(B)) {
      add('battleWinRefresh', { onBlocked: true });
    }
  }
  // 生命保護 BP 上限變體（ライフはBP N以下のスピリットとBP M以下の
  // アルティメットのアタックでは減らない／BP N以下のアルティメット
  // から減らされない）
  if (!has('lifeProtection')) {
    m = B.match(/自分のライフは、BP(\d+)以下の相手のスピリットと、BP(\d+)以下の相手のアルティメットのアタックでは減らない/);
    if (m) {
      add('lifeProtection', {
        cap: 0, attackOnly: true,
        attackerBpMax: Number(m[1]), attackerUltimateBpMax: Number(m[2]),
      });
    } else if ((m = B.match(/自分のライフは、BP(\d+)以下の相手のアルティメットから減らされない/))) {
      add('lifeProtection', {
        cap: 0, attackOnly: true, attackerUltimateBpMax: Number(m[1]),
      });
    } else if (/ブロックされなかった相手のスピリットのBPがこのスピリットのBP以下のとき、そのスピリットのアタックでは自分のライフは減ら(?:ない|されない)/.test(B)) {
      add('lifeProtection', { cap: 0, attackOnly: true, attackerBpVsSource: true });
    }
  }
  // 爆發替代時機變體（色/系統バーストは［X］にも発動できる／自分の
  // バーストは［X］/［Y］にも発動できる）
  if (/バーストは、?［[^］]+］(?:\/［[^］]+］)?にも発動できる/.test(B)
      && !has('burstAltCondition')) {
    add('burstAltCondition', {});
  }
  // 爆發條件無視即時發動（セットしているこのカードは…コアをボイドに
  // 置くことで、バースト条件を無視して発動する／ただちに発動する／
  // 手札からバースト条件を無視して発動できる）
  if (!has('activateOwnBurst')) {
    m = B.match(/セットしているこのカードは、[^。]{0,70}コア(\d+)個をボイドに置くことで、バースト条件を無視して発動する/);
    if (m) add('activateOwnBurst', { payCores: Number(m[1]), ignoreCondition: true });
    else if (/セットしているこのカードは、[^。]{0,90}コア(\d+)個をボイドに置くことで、ただちに発動する/.test(B)) {
      add('activateOwnBurst', {
        payCores: Number(B.match(/コア(\d+)個をボイドに置くことで、ただちに発動する/)[1]),
        ignoreCondition: true,
      });
    } else if (/手札にあるこのカードは、[^。]{0,60}バースト条件を無視してこのカードのバーストを発動できる/.test(B)) {
      add('activateOwnBurst', { fromHand: true, ignoreCondition: true });
    } else if (/セットしているこのバーストは、[^。]{0,60}バースト条件を無視してただちに発動できる/.test(B)) {
      add('activateOwnBurst', { ignoreCondition: true });
    }
  }
  // U 觸發再發揮（このアルティメットのＵトリガーを発揮できる／
  // 紫シンボルの数だけ追加で発揮／クリティカルヒットとする）
  if (!has('uTriggerFire')) {
    if (/このアルティメットの[ＵU]トリガー\d*つ?を発揮できる/.test(B)) {
      add('uTriggerFire', { count: 1 });
    } else if (/このアルティメットの[ＵU]トリガーは、自分の(赤|緑|紫|白|青|黄)シンボルの数だけ追加で発揮する/.test(B)) {
      add('uTriggerFire', {
        count: 1, perColorSymbol: COLOR_JA[B.match(/自分の(赤|緑|紫|白|青|黄)シンボル/)[1]],
      });
    } else if (/ヒットした[ＵU]トリガーを、クリティカルヒットとする/.test(B)) {
      add('uTriggerFire', { critical: true });
    }
  }
  // 回合1回無視再發揮（〔ターンに1回：同名〕を無視して発揮できる／
  // フラッシュ効果1つを「ターンに1回」を無視して発揮できる）
  if (/〔ターンに1回[^〕]*〕を無視して発揮できる|「ターンに1回」を無視して発揮できる/.test(B)
      && !has('retriggerSummon')) {
    add('retriggerSummon', { ignoreOnce: true });
  }
  // 效果再發揮變體（ミラージュ効果を発揮できる／【K】/【K】1つを
  // 発揮できる／召喚時効果すべてをアタック時効果に変更／破壊時効果を
  // 破壊させずに発揮させる／合体アタック時効果をもう1度発揮）
  if (!has('retriggerSummon') && !has('retriggerKeyword')) {
    m = B.match(/このスピリットの【([^】]+)】\/【([^】]+)】\d+つを発揮できる/);
    if (m) add('retriggerKeyword', { keyword: m[1], altKeyword: m[2] });
    else if (/このスピリットに書かれたミラージュ効果を発揮できる/.test(B)) {
      add('retriggerSummon', { mirage: true });
    } else if (/『このスピリットの召喚時』効果すべてを『このスピリットのアタック時』効果に変更する/.test(B)) {
      add('retriggerSummon', { trigger: 'summon', timingShiftToAttack: true });
    } else if (/『相手によるこのスピリットの消滅\/破壊時』効果\d+つを、消滅\/破壊させずに発揮させる/.test(B)) {
      add('retriggerSummon', { trigger: 'destroyed' });
    } else if (/『このスピリットの合体アタック時』効果が発揮したとき、その効果発揮後、同じ効果\d+つを、もう1度だけ発揮できる/.test(B)) {
      add('retriggerSummon', { trigger: 'attack' });
    } else if (/フィールドにある系統[:：]?「[^」]+」を持つ自分のブレイヴ\d+つの『このブレイヴの召喚時』効果を発揮できる/.test(B)) {
      add('retriggerSummon', { trigger: 'summon', braveField: true, family: fam16 });
    } else if (/自分のスピリット状態のブレイヴ\d+体か、自分の合体スピリットのブレイヴ\d+つに記述されている『このスピリットの合体アタック時』効果\d+つを、このスピリットの効果として発揮できる/.test(B)) {
      add('retriggerSummon', { trigger: 'attack', braveField: true });
    } else if (/自分のトラッシュにある[^。]{0,45}スピリットカード\d+枚の『このスピリットの召喚時』効果\d+つを、このスピリットの効果として発揮させる/.test(B)) {
      add('retriggerSummon', { trigger: 'summon', fromTrash: true });
    } else if (/自分のトラッシュにあるカード名に「[^」]+」を含む自分のスピリットカードが持つ『このスピリットの攻撃時』効果すべてを、このスピリットが得る|自分のトラッシュにあるカード名に「[^」]+」を含む自分のスピリットカードが持つ『このスピリットの(?!攻撃時)[^』]+』効果すべてを、このスピリットが得る/.test(B)) {
      add('retriggerSummon', { trigger: 'attack', fromTrash: true, name: name16 });
    }
  }
  // 魔法複製（同じ効果をもう1度だけ発揮できる／そのマジックの同じ
  // 効果を自分が発揮できる）：magicCopy 以本回合使用魔法真再結算。
  if (/同じ効果をもう1度だけ発揮できる|そのマジックの同じ効果を自分が発揮できる/.test(B)
      && !has('magicCopy')) {
    add('magicCopy', {});
  }
  // 手牌/棄卻區魔法即時使用變體（メイン効果をただちに使用できる／
  // フラッシュ効果1つをコストを支払わずにただちに発揮できる／
  // メイン/フラッシュ効果をただちに発揮できる）
  if (!has('freeMagicHand')) {
    if (/自分の手札にある「[^」]+」\d+枚のメイン効果を、コストを支払わずにただちに使用できる/.test(B)) {
      add('freeMagicHand', { name: (B.match(/「([^」]+)」/) || [])[1] || null, main: true });
    } else if (/自分のトラッシュにある系統[:：]?「[^」]+」を持つマジックカード\d+枚のフラッシュ効果\d+つをコストを支払わずにただちに発揮できる/.test(B)) {
      add('freeMagicHand', { fromTrash: true, family: fam16 });
    } else if (/自分のトラッシュにあるカード名[:：「][^」]+」\d+枚のメイン\/フラッシュ効果を、コストを支払わずにただちに発揮できる/.test(B)) {
      add('freeMagicHand', { fromTrash: true, name: name16, main: true });
    } else if (/自分のライフが\d+以下のとき、このカードのメイン効果をただちに発揮する/.test(B)) {
      add('freeMagicHand', { selfMain: true });
    }
  }

  // 費用依數量減少變體（手元具名/據點+棄卻據點/系統據點/具名核心/
  // 轉醒據點/卡名精靈1体につきコスト-N、最大-M）：costDownPerCount
  // 以 per 種類在 playCost 真計數（條件由 _conditionMet 判定）。
  if (!has('costDownPerCount')) {
    const perPatterns = [
      [/自分の手元の「([^」]+)」(\d+)枚につき、コストを-(\d+)する/, 'ownHandNamed'],
      [/自分のネクサスと、お互いのトラッシュにあるネクサスカード合計(\d+)枚につき、コストを-(\d+)する（最大-(\d+)）/, 'nexusAndTrashNexus'],
      [/系統[:：]?「([^」]+)」を持つ自分のネクサス(\d+)つにつき、このカードのコストを-(\d+)する（最大-(\d+)）/, 'ownFamilyNexus'],
      [/自分の「([^」]+)」すべてのコア(\d+)個につき、このカードのコストを-(\d+)する（最大-(\d+)）/, 'ownNamedCores'],
      [/自分の(赤|緑|紫|白|青|黄)\d+色の転醒ネクサス(\d+)つにつき、コストを-(\d+)する（最大-(\d+)）/, 'ownColorNexus'],
      [/カード名に「([^」]+)」と入っている自分のスピリット(\d+)体につき、自分の手札にあるこのスピリットカードのコストを-(\d+)する/, 'ownNameSpirit'],
      [/系統[:：]?「([^」]+)」を持つ自分のスピリット(\d+)体につき、自分の手札にある系統[:：]?「[^」]+」を持つスピリットカードのコストを-(\d+)する/, 'ownFamilySpirit'],
    ];
    for (const [re, per] of perPatterns) {
      m = B.match(re);
      if (!m) continue;
      const nums = m.slice(1).filter((x) => /^\d+$/.test(x || '')).map(Number);
      add('costDownPerCount', {
        per,
        name: per === 'ownHandNamed' || per === 'ownNamedCores' || per === 'ownNameSpirit'
          ? m[1] : null,
        family: per === 'ownFamilyNexus' || per === 'ownFamilySpirit' ? m[1] : null,
        color: per === 'ownColorNexus' ? COLOR_JA[m[1]] : null,
        amount: nums.length >= 2 ? nums[1] : nums[0],
        cap: nums.length >= 3 ? nums[2] : null,
      });
      break;
    }
  }
  // 開啟/破棄卡費用修正（そのカードのコストを±Nする／Uトリガーで
  // 置かれたカードすべてのコストを+Nできる／オープンされたカードは
  // コストNとして扱う）：cardCostModify 本回合同名卡費用真修正。
  if (!has('cardCostModify')) {
    m = B.match(/そのカードのコストを([+-]\d+)(?:する|できる)/)
      || B.match(/カードすべてのコストを([+-]\d+)できる/);
    if (m) add('cardCostModify', { amount: Number(m[1]) });
    else if ((m = B.match(/オープンされた「[^」]+」は、コスト(\d+)として扱う/)
        || B.match(/オープンされた[^。]{0,35}スピリットカードは、コスト(\d+)として扱う/))) {
      add('cardCostModify', { setCost: Number(m[1]) });
    } else if (/オープンするカードを(\d+)枚にできる/.test(B)) {
      add('enhance', { kind: 'open', amount: 1 });
    }
  }
  // 神技/契約技指定核心數修正（【神技】/【契約技】で指定されたコアの
  // 数を±N個する／ボイドに置くコアの数をN個にする）：shingiCoreModify
  // 在 retriggerNexus 支付時真增減。
  if (!has('shingiCoreModify')) {
    m = B.match(/【(?:神技|契約技)】(?:\/【(?:神技|契約技)】)?で指定されたコアの数を([+-]\d+)個?する/)
      || B.match(/【神技】のボイドに置くコアの数を(\d+)個にする/)
      || B.match(/【[^】]+】でボイドに置くコアの数を(\d+)個にする/);
    if (m) {
      const isSet = !/[+-]/.test(m[1]);
      add('shingiCoreModify', {
        amount: isSet ? null : Number(m[1]),
        setCount: isSet ? Number(m[1]) : null,
        scope: /相手の/.test(B) ? 'opponent' : 'own',
        name: (B.match(/「([^」]+)」すべて/) || B.match(/カード名[:：「]([^」]+)」/) || [])[1] || null,
      });
    }
  }
  // 效果文數字替換（書かれた「N枚」を「M枚」に変更／「カード1枚」を
  // 「カードすべて」に変更／系統・対象語替換）：textReplace 以
  // enhance 型真增減自己效果枚數（系統/対象語替換近似擴大目標）。
  if (!has('textReplace')) {
    m = B.match(/書かれた「(\d+)枚」を「(\d+)枚」に変更/);
    if (m) {
      add('textReplace', {
        from: Number(m[1]), to: Number(m[2]),
        delta: Number(m[2]) - Number(m[1]),
      });
    } else if (/書かれた「カード1枚」を「カードすべて」に変更する/.test(B)) {
      add('textReplace', { targetAll: true, delta: 0 });
    } else if (/効果に書かれた系統[:：]?「[^」]+」を、系統[:：]?「[^」]+」(?:\/「[^」]+」)+に変更する/.test(B)) {
      add('textReplace', { familyExpand: true, delta: 0 });
    } else if (/書かれた「ネクサス」を「ネクサス\/創界神ネクサス」に変更する/.test(B)) {
      add('textReplace', { nexusExpand: true, delta: 0 });
    } else if (/【フレンド】を【フレンド：[\d\/]+】に変更する/.test(B)) {
      add('textReplace', { delta: 1 });
    } else if (/効果に書かれた「コスト[\d\/]+」を「コスト[\d\/]+」に変更する/.test(B)) {
      add('textReplace', { delta: 0, costExpand: true });
    } else if (/「自分のターン」を「相手のターン」に変更する/.test(B)) {
      add('textReplace', { extraTurnSteal: true, delta: 0 });
    } else if (/書かれた「コストを支払わずに」を「1コスト支払って」に変更できる/.test(B)) {
      add('textReplace', { delta: 0, freeToPaid: true });
    } else if (/「このスピリットのコアをトラッシュに置く」効果を、「1コスト支払う」効果に変更できる/.test(B)) {
      add('textReplace', { delta: 0, soulToCost: true });
    }
  }
  // 視為已支付（コアをトラッシュに置いたものとして発揮／支払ったもの
  // として扱える／リザーブからNコストまで支払ったものとして扱える）：
  // paidAsIf 神技/煌臨核心支付真減免。
  if (!has('paidAsIf')) {
    m = B.match(/リザーブから(\d+)コストまでを支払ったものとして扱える/);
    if (m) add('paidAsIf', { amount: Number(m[1]), kind: 'cost' });
    else if (/コア\d+個をトラッシュに置いたものとして発揮できる|をトラッシュに置いたものとして《[^》]+》できる|指定されたコアを自分のスピリットに置いたものとして発揮できる|コアをボイドに置いたものとしてただちに発揮できる/.test(B)) {
      add('paidAsIf', { amount: 1, kind: 'core' });
    } else if (/そのスピリットを手札に戻したものとして発揮できる/.test(B)) {
      add('paidAsIf', { amount: 1, kind: 'bounce' });
    } else if (/対象を手札に戻したものとして発揮する/.test(B)) {
      add('paidAsIf', { amount: 1, kind: 'bounce' });
    }
  }
  // 魂核心支付全部費用（（ソウルコア）1個でコストすべてを支払う）：
  // soulPayAll playCost 真折抵（魂核心支付近似不另扣）。
  if (/(?:（ソウルコア）|\d+個)でコストすべてを支払(?:うことができる|える)/.test(B)
      && !has('soulPayAll')) {
    add('soulPayAll', { magicOnly: /マジックカードを使用するとき|【[^】]+】を使用するとき/.test(B) });
  }
  // 對手儲備支付（相手のリザーブのコアでもコストを支払える）
  if (/相手のリザーブの[^。]{0,25}コアでもコストを支払(?:える|うことができる)/.test(B)
      && !has('oppReservePay')) {
    add('oppReservePay', { family: fam16 });
  }
  // 核心增益轉向變體（置く場所をこのネクサス/自分のライフにできる・
  // 変更する／神託コアを相手のリザーブから置く）
  if (!has('coreGainRedirect')) {
    if (/相手が効果でボイドからコアを増やすとき、そのコアを置く場所を、?この(?:スピリット|ネクサス)に(?:できる|変更する|する)/.test(B)) {
      add('coreGainRedirect', { dest: 'self' });
    } else if (/相手が効果でボイドからコアを増やすとき、そのコアの置く場所を、?自分のライフにする/.test(B)) {
      add('coreGainRedirect', { dest: 'life' });
    } else if (/相手の創界神ネクサスに《神託》でコアを置くとき、ボイドではなく、相手のリザーブから置く/.test(B)) {
      add('coreGainRedirect', { dest: 'oppReserveOracle' });
    }
  }
  // 核心總量上限（合計N個以下になるようにボイドに置く／合計比べ多い
  // 方を少ない方と同じに／合計10-19なら2個・20以上なら6個ボイド）
  if (!has('coreTotalCap')) {
    if (/残るコアを合計(\d+)個以下になるようにボイドに置く/.test(B)) {
      add('coreTotalCap', {
        cap: Number(B.match(/残るコアを合計(\d+)個以下/)[1]), both: true,
      });
    } else if (/コアの合計個数を比べ、合計個数が多かった方/.test(B)) {
      add('coreTotalCap', { equalize: true });
    } else if ((m = B.match(/コアが合計(\d+)個～(\d+)個あるとき、相手はその中から(\d+)個をボイドに置く。コアが合計(\d+)個以上あるとき、相手はその中から、コア(\d+)個をボイドに置く/))) {
      add('coreTotalCap', {
        tiers: [
          { min: Number(m[4]), remove: Number(m[5]) },
          { min: Number(m[1]), remove: Number(m[3]) },
        ],
      });
    }
  }
  // 雙方場上核心送虛空（お互い、それぞれ自分のスピリット/ネクサスの
  // コアN個をボイドに置く／フィールド上またはトラッシュにあるコア
  // 1個をボイドに置く）
  if (!has('coreRemove')) {
    m = B.match(/お互い、それぞれのスピリット\/ネクサスのコア(\d+)個をボイドに置く/);
    if (m) {
      add('coreRemove', { side: 'opponent', count: Number(m[1]), targets: 99, all: true, to: 'void' });
      add('coreRemove', { side: 'own', count: Number(m[1]), targets: 99, all: true, to: 'void' });
    } else if (/自分のフィールド上、またはトラッシュにあるコア(\d+)個をボイドに置く/.test(B)) {
      add('coreRemove', {
        side: 'own', count: Number(B.match(/コア(\d+)個をボイド/)[1]),
        targets: 1, to: 'void', fromReserveOrTrash: true,
      });
    } else if ((m = B.match(/相手のスピリット(\d+)体の上のコアを、それぞれ(\d+)個だけになるように相手のリザーブに置く/))) {
      add('coreRemove', {
        side: 'opponent', count: 99, keepCores: Number(m[2]),
        targets: Number(m[1]), to: 'reserve',
      });
    } else if ((m = B.match(/相手のコスト(\d+)以下のスピリット(\d+)体の上から、コア(\d+)個ずつを相手のトラッシュに置く/))) {
      add('coreRemove', {
        side: 'opponent', count: Number(m[3]), targets: Number(m[2]),
        costMax: Number(m[1]), to: 'trash',
      });
    } else if (/相手のスピリット\d+体の上から、このスピリットの【粉砕】によって破棄されるカード\d+枚につき、コア(\d+)個を相手のリザーブに置く/.test(B)) {
      add('coreRemove', { side: 'opponent', count: 1, targets: 1, to: 'reserve', perMill: true });
    } else if (/スピリット\d+体のコア(\d+)個を持ち主のリザーブに置く/.test(B)) {
      add('coreRemove', {
        side: 'opponent', count: Number(B.match(/コア(\d+)個を持ち主のリザーブ/)[1]),
        targets: 1, to: 'reserve',
      });
    } else if (/スピリット\d+体の上に置いてあるコア(\d+)個だけを残し、それ以外を持ち主のリザーブに置く/.test(B)) {
      add('coreRemove', { side: 'opponent', count: 99, keepCores: 1, targets: 1, to: 'reserve' });
    } else if (/相手のスピリット\d+体の上のコアを、1つ下のLvコストと同じになるように相手のトラッシュに置く/.test(B)) {
      add('coreRemove', { side: 'opponent', count: 1, targets: 1, to: 'trash', toLowerLv: true });
    } else if (/相手のスピリットの.*をリザーブに置く/.test(B) && B.length < 30) {
      // 魂核心圖示被剝除（相手のスピリットの（ソウルコア）をリザーブに置く）
      add('coreRemove', { side: 'opponent', count: 1, targets: 1, to: 'reserve', soulCore: true });
    } else if ((m = B.match(/相手のスピリットが効果で召喚されたとき、そのスピリット\d+体のコストと同じ数の相手のフィールドのコアをトラッシュに置く/))) {
      add('coreRemove', { side: 'opponent', count: 1, targets: 99, all: true, to: 'trash', perSummonedCost: true });
    }
  }
  // 核心放置變體（トラッシュのコアを具名に好きなだけ／系統スピリット
  // /ネクサスに2個ずつ／カード名含むスピリットすべてに2個ずつまで／
  // ネクサスのコアを系統創界神ネクサスに好きなだけ）
  if (!has('coreFromTrash')) {
    m = B.match(/自分のトラッシュのコアを「([^」]+)」に好きなだけ置く/);
    if (m) add('coreFromTrash', { count: 99, dest: 'field', targets: 1, name: m[1] });
    else if ((m = B.match(/自分のトラッシュの[^。]{0,20}コア(\d+)個を系統[:：]?「([^」]+)」を持つスピリット\/ネクサスに好きなだけ置く/))) {
      add('coreFromTrash', { count: Number(m[1]), dest: 'field', targets: 1, family: m[2], perBrave: true });
    } else if ((m = B.match(/自分のトラッシュの[^。]{0,20}コアを、カード名に「([^」]+)」を含む自分のスピリットすべてに(\d+)個ずつまで置ける/))) {
      add('coreFromTrash', { count: Number(m[2]), dest: 'field', targets: 99, name: m[1], each: true });
    }
  }
  if (/このネクサスのコアを、系統[:：]?「[^」]+」を持つ自分の[^。]{0,20}創界神ネクサスに好きなだけ置く/.test(B)
      && !has('coreMoveOwn')) {
    add('coreMoveOwn', { family: fam16, nexusOnly: true });
  }
  if (/スピリット\d+体を指定する。そのスピリットのコア(\d+)個までを、同じフィールドの他のスピリットに置く/.test(B)
      && !has('coreMoveOpponent')) {
    add('coreMoveOpponent', {
      count: Number(B.match(/コア(\d+)個までを、同じフィールド/)[1]),
      eitherSide: true,
    });
  }
  // 生命傷害動態（系統スピリットの数まで相手ライフコアをボイド、
  // 最大N個／シンボルと同じ数相手ライフコアをリザーブに置く”を与える）
  if (!has('lifeDamage')) {
    m = B.match(/系統[:：]?「([^」]+)」を持つ自分のスピリットの数まで、相手のライフのコアをボイドに置く（最大(\d+)個）/);
    if (m) {
      add('lifeDamage', {
        count: Number(m[2]), to: 'void', perFamilyCount: m[1], cap: Number(m[2]),
      });
    } else if (/このスピリットが持つシンボルと同じ数、相手のライフのコアを相手のリザーブに置く/.test(B)) {
      add('lifeDamage', { count: 1, perSourceSymbol: true });
    } else if (/相手のライフの（ソウルコア）(\d+)個を相手のトラッシュに置く/.test(B)) {
      add('lifeDamage', { count: 1, to: 'trash', soulCore: true });
    }
  }
  // 符號/系統/顏色/關鍵字賦予變體（シンボルすべてを追加／系統すべてを
  // 与える／好きな系統1つを与える／色すべてを得る／【超装甲】すべてを
  // 与える／【K】に【K】を加える／シンボルを神として扱う）
  if (!has('symbolAdd') && /このスピリットのシンボルすべてを、[^。]{0,45}自分のスピリットすべてに追加する/.test(B)) {
    add('symbolAdd', { count: 1, scope: 'ownFamilyAll', family: fam16, perSourceSymbol: true });
  }
  if (!has('familyTreat')) {
    if (/このスピリットに、自分のスピリットすべてが持つ系統すべてを与える/.test(B)) {
      add('familyTreat', { family: null, scope: 'selfAllOwnFamilies' });
    } else if (/自分のスピリットすべてに好きな系統\d+つを与えることができる/.test(B)) {
      add('familyTreat', { family: null, scope: 'ownAllAny' });
    }
  }
  if (/自分の手元にあるブレイヴカードの色すべてを得る/.test(B) && !has('colorTreat')) {
    add('colorTreat', { colors: [], scope: 'selfHandBraveColors' });
  }
  if (!has('keywordTreat')) {
    m = B.match(/自分のスピリットすべてが持つ【([^】]+)】すべてを与える/);
    if (m) add('keywordTreat', { keyword: m[1], give: true });
    else if ((m = B.match(/【([^】]+)】を持つ自分のスピリットすべての【([^】]+)】に【([^】]+)】を加える/))) {
      add('keywordTreat', { keyword: m[3], give: true, scope: 'ownKeywordAll', fromKeyword: m[1] });
    } else if (/このスピリットカードは【([^】]+)】を持つものとして扱う/.test(B)) {
      add('keywordTreat', { keyword: B.match(/【([^】]+)】を持つものとして扱う/)[1] });
    } else if (/効果名に【([^】]+)】と書かれた自分のスピリットすべては、Lv\d+から【[^】]+】を持つスピリットとして扱う/.test(B)) {
      add('keywordTreat', { keyword: B.match(/効果名に【([^】]+)】/)[1], scope: 'ownKeywordAll' });
    }
  }
  if (/創界神ネクサスすべてのシンボルを神として扱い/.test(B) && !has('symbolSet')) {
    add('symbolSet', { count: 1, scope: 'bothNexusGod' });
  }
  if (/BP(\d+)以上の自分のスピリットすべてのシンボルを、（(赤|緑|紫|白|青|黄)のシンボル(\d+)つ）にする/.test(B)
      && !has('symbolSet')) {
    const sm16 = B.match(/BP(\d+)以上の自分のスピリットすべてのシンボルを、（(赤|緑|紫|白|青|黄)のシンボル(\d+)つ）にする/);
    add('symbolSet', {
      count: Number(sm16[3]), scope: 'ownBpMinAll', bpMin: Number(sm16[1]),
      color: COLOR_JA[sm16[2]],
    });
  }
  // BP 視為/動態（Lv/BP/シンボルをこのスピリットと同じ／BP+(疲労
  // アルティメットBP合計)／シンボル1つにつきBP+N／最高LvBPを使用）
  if (!has('bpTreatSame')) {
    if (/自分のスピリットすべての(?:Lv\d+\/Lv\d+\/Lv\d+BP|LvとBPとシンボル)を、このスピリットのBPと同じとして扱う|自分のスピリットすべてのLvとBPとシンボルをこのスピリットと同じにする/.test(B)) {
      add('bpTreatSame', { scope: 'ownNamedAll', name: name16 });
    } else if (/このスピリットをBP\+\(疲労状態の自分のアルティメットすべてのBP合計\)する/.test(B)) {
      add('bpModify', { side: 'self', amount: 0, perExhaustedUltimateBp: true });
    } else if ((m = B.match(/スピリット\d+体を、そのスピリットが持つシンボル\d+つにつき、BP\+(\d+)する/))) {
      add('bpModify', { side: 'own', count: 1, amount: Number(m[1]), perSymbol: true });
    } else if (/コスト\d+以下の自分のスピリットすべては、バトルでBPを比べるとき、そのスピリットが持つ最高LvのBPを使用する/.test(B)) {
      add('bpTreatLv', { lv: 99, scope: 'own', costMax: Number(B.match(/コスト(\d+)以下/)[1]) });
    }
  }
  // Lv 視為變體（最高Lvとして扱う全體／LvをNつまで上のものとして扱う）
  if (!has('lvTreat')) {
    if (/自分のスピリットすべてを、そのスピリットが持つ最高Lｖとして扱う|系統[:：]?「[^」]+」を持つ自分のスピリットすべてを、そのスピリットが持つ最高Lvとして扱う/.test(B)) {
      add('lvTreat', { maxLv: true, scope: 'ownAll', family: fam16 });
    } else if ((m = B.match(/自分のスピリット\d+体のLvを(\d+)つまで上のものとして扱う/))) {
      add('lvTreat', { lvBonus: Number(m[1]), scope: 'ownTarget' });
    }
  }
  // 精靈體數視為變體（スピリットN体分として数える／N体として扱う／
  // ネクサスはNつ分として扱う）
  if (!has('spiritCountTreat')) {
    m = B.match(/このスピリットはスピリット(\d+)体分として数える/)
      || B.match(/このスピリットをスピリット(\d+)体として扱う/);
    if (m) add('spiritCountTreat', { count: Number(m[1]) });
    else if ((m = B.match(/このネクサスは(\d+)つ分として扱う/))) {
      add('spiritCountTreat', { count: Number(m[1]), nexus: true });
    }
  }
  // 特殊勝利/敗北避免變體（系統スピリットN体以上いるとき勝利／
  // ライフが0になっても敗北しない）
  if (!has('winGame')) {
    m = B.match(/系統[:：]?「([^」]+)」を持つ自分のスピリットが(\d+)体以上いるとき、自分はゲームに勝利する/);
    if (m) add('winGame', { family: m[1], countMin: Number(m[2]), distinctNames: /カード名の異なる/.test(B) });
  }
  if (/自分のライフが0になってもゲームに敗北しない/.test(B) && !has('loseAvoid')) {
    add('loseAvoid', { color: /黄のシンボルしかない/.test(B) ? 'yellow' : null });
  }
  // 追加步驟/回合變體（追加でドローとリフレッシュ／アタックとエンド／
  // 自分のターンを行い敗北／もう1回行う／リフレッシュステップを行う）
  if (!has('extraStep')) {
    if (/追加でドローステップとリフレッシュステップを\d+回だけ行える/.test(B)) {
      add('extraStep', { draw: true, refresh: true });
    } else if (/追加でアタックステップとエンドステップを\d+回だけ行う/.test(B)) {
      add('extraStep', { attack: true, refresh: true });
    } else if (/このターン終了後、自分のターンを行い、追加したターンのエンドステップに、自分はゲームに敗北する/.test(B)) {
      add('extraStep', { extraTurn: true, loseAfter: true });
    } else if (/このターン終了後、『自分のターン』をもう1回行う/.test(B)) {
      add('extraStep', { extraTurn: true });
    } else if (/リフレッシュステップを行う/.test(B) && /アタックステップ終了後/.test(B)) {
      add('extraStep', { refresh: true });
    }
  }
  // 步驟跳過（指定したステップを行えない／そのステップを終了させる／
  // そのターンを終了できる）
  if (!has('stepSkip')) {
    if (/相手は次のターンに指定したステップを行えない/.test(B)) {
      add('stepSkip', { target: 'opponent', step: 'attack' });
    } else if (/相手は次のターンにそのステップを行えない/.test(B)) {
      add('stepSkip', { target: 'opponent', step: 'core' });
    } else if (/そのステップを終了させる/.test(B)) {
      add('stepSkip', { endCurrent: true });
    } else if (/そのターンを終了できる/.test(B)) {
      add('stepSkip', { endTurn: true });
    }
  }
  // 分身精靈（デッキ上N枚を裏向きでフィールドに置き、リザーブのコア
  // N個以上を置くことで“コスト/系統/LvBP/色”の分身スピリットにする）：
  // cloneSpirit 真召喚分身實例（BP/色/系統覆寫，離場破棄）。
  if (!has('cloneSpirit')) {
    m = B.match(/自分のデッキの上から(\d+)枚(?:まで)?を裏向きで(?:自分の)?フィールドに置き、(?:自分の)?リザーブのコア(\d+)個以上を置くことで、ゲーム終了時まで、そのカードを“([^”]+)”の(赤|緑|紫|白|青|黄)の(?:分身)?スピリットにする/)
      || B.match(/自分のデッキの上から(\d+)枚(?:まで)?を裏向きでフィールドに置き、トラッシュの[^。]{0,20}コア(\d+)個を置くことで、ゲーム終了時まで、そのカードを“([^”]+)”の(赤|緑|紫|白|青|黄)のスピリットにする/);
    if (m) {
      const spec = m[3];
      const bpM = spec.match(/BP(\d+)/);
      const famM = spec.match(/系統[:：]?「([^」]+)」/);
      const costM = spec.match(/コスト[:：]?(\d+)/);
      add('cloneSpirit', {
        count: Number(m[1]), cores: Number(m[2]),
        bp: bpM ? Number(bpM[1]) : 3000,
        family: famM ? famM[1] : '分身',
        cost: costM ? Number(costM[1]) : 0,
        color: COLOR_JA[m[4]],
      });
    }
  }
  // 引用效果賦予（自分のXすべてに“…”を与える／手札カードすべては
  // “…”を持つマジックカードとして使用できる／このスピリットは“…”
  // を得る）：grantQuote 以引用內動作真結算（近似立即發揮一次）。
  if (!has('grantQuote')) {
    m = B.match(/“([^”]{4,})”(?:を与える|を持つ[^。]{0,35}マジックカードとして使用できる|を持つ[^。]{0,35}マジックカードとしても扱う|を得る)/);
    if (m && !/コスト\d+\/系統/.test(m[1])) {
      const inner = m[1].replace(/^(?:\[|［)(?:フラッシュ|メイン)(?:\]|］)/, '')
        .replace(/^【[^】]+】/, '').trim();
      const innerClause = { body: canonicalizeBody(inner) };
      const innerActions = parseActions(innerClause)
        .filter((a) => !['grantQuote', 'cloneSpirit'].includes(a.type));
      if (innerActions.length) {
        add('grantQuote', { innerActions, innerBody: inner });
      }
    }
  }
  // 變身視為（相手スピリットすべては“黄/コスト0/カード名/系統/LvBP”
  // のスピリットとして扱う／異魔神ブレイヴすべては“コスト/系統/LvBP”
  // のスピリットとして扱う／ブレイヴすべてを“…”のブレイヴとして扱う）
  if (!has('transformTreat')) {
    m = B.match(/“([^”]*BP(\d+)[^”]*)”の(?:スピリット|スピリット状態のブレイヴ)として扱う/);
    if (m) {
      const famM = m[1].match(/系統[:：]?「([^」]+)」/);
      const costM = m[1].match(/コスト[:：]?(\d+)/);
      add('transformTreat', {
        bp: Number(m[2]), family: famM ? famM[1] : null,
        cost: costM ? Number(costM[1]) : null,
        scope: /相手のスピリット/.test(B) ? 'opponentAll'
          : /異魔神ブレイヴすべて/.test(B) ? 'ownBraveAll' : 'ownAll',
      });
    }
  }
  // 費用固定變體（アクセルコストをNにする／コストをライフ合計と同じ
  // 数にする／表向きこのカードはコストNとして使用できる／手札ブレイヴ
  // すべてをコストNにする／手札カード名含むスピリットすべてをコスト
  // Nとして扱う／フィールド色以外いる間コストNになる）
  if (!has('costSet') && !has('costSetNamed')) {
    m = B.match(/このカードのアクセルコストを(\d+)にする/);
    if (m) add('costSet', { cost: Number(m[1]), accel: true });
    else if (/このカードのコストを、お互いのライフの合計個数と同じ数にする/.test(B)) {
      add('costSetNamed', { selfOnly: true, costFromLifeBoth: true, cost: 0 });
    } else if ((m = B.match(/自分のデッキの表向きのこのカードはコスト(\d+)として使用できる/))) {
      add('costSet', { cost: Number(m[1]) });
    } else if ((m = B.match(/自分の手札のブレイヴカードすべてをコスト(\d+)\(軽減シンボル：(赤|緑|紫|白|青|黄)\)にする/))) {
      add('costSetNamed', { cardType: 'brave', cost: Number(m[1]), color: COLOR_JA[m[2]] });
    } else if ((m = B.match(/自分の手札にあるカード名に「([^」]+)」と入っているスピリットカードすべてを、コスト(\d+)として扱う/))) {
      add('costSetNamed', { name: m[1], cardType: 'spirit', cost: Number(m[2]) });
    } else if ((m = B.match(/自分のフィールドに(赤|緑|紫|白|青|黄)以外のスピリットがいる間、このスピリットカードはコスト(\d+)になる/))) {
      add('costSet', { cost: Number(m[2]), colorExceptField: COLOR_JA[m[1]] });
    }
  }
  // Token 變體（トークンの「X」Nつを出せる／トークンの「X」N体を
  // 好きなだけ出せる）
  if (!has('summonToken')) {
    m = B.match(/自分のトークンの「([^」]+)」(\d+)[体つ]を(?:好きなだけ)?出せる/);
    if (m) add('summonToken', { name: m[1], count: Number(m[2]) });
  }
  // 顕現/除外召喚/棄卻自身召喚變體（手札カードを《顕現》できる／
  // 手元・トラッシュ系統カードを《顕現》する／トラッシュこのカードは
  // 除外することで具名を召喚/《顕現》／創界神ネクサスコアをボイドに
  // 置くことで召喚する・使用する）
  if (!has('summonFree')) {
    if (/自分の手札にあるカード\d+枚を《[^》]*顕現》できる/.test(B)) {
      add('summonFree', { from: 'hand', count: 1, manifest: true });
    } else if (/自分の手元\/トラッシュにある系統[:：]?「[^」]+」を持つ[^。]{0,20}カード\d+枚を《[^》]*顕現》する/.test(B)) {
      add('summonFree', { from: 'trash', count: 1, family: fam16, manifest: true });
    } else if (/トラッシュにあるこのカードは、[^。]{0,60}ゲームから除外することで、自分のトラッシュにある[^。]{0,35}「([^」]+)」\d+枚を召喚\/《[^》]*顕現》する/.test(B)) {
      add('summonFree', {
        from: 'trash', count: 1, exileSelf: true,
        name: B.match(/「([^」]+)」\d+枚を召喚/)[1],
      });
    } else if (/トラッシュにあるこのカードは、[^。]{0,80}コア\d+個をボイドに置くことで、(?:召喚する|コストを支払って使用する)/.test(B)) {
      add('summonFree', { from: 'self', count: 1, payNexusCores: true });
    } else if (/自分のトラッシュにあるスピリットカードの「([^」]+)」\/「([^」]+)」\d+枚を、召喚コストに.*を使用することで召喚する/.test(B)) {
      const nm = B.match(/スピリットカードの「([^」]+)」/);
      add('summonFree', { from: 'trash', count: 1, name: nm[1], soulPay: true });
    }
  }
  // 手牌與牌庫頂交換（このカードと自分のデッキの上から1枚を入れ替える）
  if (/このカードと自分のデッキの上から(\d+)枚を入れ替える/.test(B)
      && !has('swapHandDeckTop')) {
    add('swapHandDeckTop', { count: 1 });
  }
  // 戰鬥者交換（バトルしている自分のスピリットを、代わりに疲労状態の
  // 自分のスピリットをバトルさせる）
  if (/バトルしている自分のスピリット\d+体を、バトルしていないものとして扱い、代わりに疲労状態の自分のスピリット\d+体を選び、バトルさせる/.test(B)
      && !has('battleSwap')) {
    add('battleSwap', {});
  }
  // 指定疲勞攔截（疲労状態の相手スピリットを指定、それは疲労状態でも
  // ブロックしなければならない）
  if (/疲労状態の相手のスピリット\d+体を指定できる。このバトル中、それは可能なら疲労状態でもブロックしなければならない/.test(B)
      && !has('forcedBlock')) {
    add('forcedBlock', { exhaustedOk: true });
  }
  // 據點不可破壞（お互いのフィールドのネクサスは破壊できない）
  if (/お互いのフィールドのネクサスは破壊できない/.test(B) && !has('protection')) {
    add('protection', { side: 'bothAll', nexusOnly: true });
  }
  // 核心步驟增益變體（得られるコアを+N個する）
  m = B.match(/得られるコアを\+(\d+)個する/);
  if (m && !has('coreStepBonus')) add('coreStepBonus', { count: Number(m[1]) });
  // 魂核心移動（（ソウルコア）を他の自分のスピリットに移動できる／
  // 自由に置くことができる／そのスピリット以外の自分のスピリットに
  // 置くことができる／トラッシュにあるをこのスピリットに置く）
  if (!has('soulCoreMove')) {
    if (/（ソウルコア）を、他の自分のスピリットに移動できる/.test(B)
        || /自分のスピリットかリザーブの（ソウルコア）を、自分のスピリットかネクサスに自由に置くことができる/.test(B)
        || /自分のスピリットの（ソウルコア）を、そのスピリット以外の自分のスピリットに置くことができる/.test(B)) {
      add('soulCoreMove', {});
    } else if (/自分のトラッシュにあるをこのスピリットに置く/.test(B)) {
      add('soulCoreMove', { fromTrash: true });
    }
  }
  // 魔法目標轉向（効果の対象をこのスピリットのみにできる／相手のみ
  // または自分のみに変更できる）
  if (!has('magicTargetRedirect')) {
    if (/効果の対象を、?このスピリットのみにできる/.test(B)) {
      add('magicTargetRedirect', { toSelf: true });
    } else if (/お互いを対象としたマジックの効果は、効果の対象を相手のみ、または自分のみに変更できる/.test(B)) {
      add('magicTargetRedirect', { toOpponentOnly: true });
    }
  }
  // 回手封鎖（手元/トラッシュにあるこのカードは手札に戻せない／相手の
  // 手元にあるカードは手札に戻せない／トラッシュ具名含まないカードは
  // 手札に戻せない）
  if (!has('handReturnLock')) {
    if (/手元\/トラッシュにあるこのカードは、手札に戻せない/.test(B)) {
      add('handReturnLock', { self: true });
    } else if (/相手の手元にあるカードは、相手の効果で手札に戻せない/.test(B)) {
      add('handReturnLock', { target: 'opponent' });
    } else if (/自分のトラッシュにあるカード名に「[^」]+」を含まないカードは手札に戻せない/.test(B)) {
      add('handReturnLock', { trashNameNot: name16 });
    }
  }
  // 核心增益每回合上限（創界神ネクサスにコア1個までしか増やせない／
  // 神託1回しかできない／効果ではターンに1個までしかコアを置けない／
  // コアステップ以外でボイドからコアを置けない）
  if (!has('coreGainCap')) {
    if (/それぞれの創界神ネクサスにコア(\d+)個までしか増やせない/.test(B)) {
      add('coreGainCap', { cap: 1, nexusOnly: true, both: true });
    } else if (/相手の創界神ネクサスすべては、ターンごとに、それぞれ1回しか《神託》できない/.test(B)) {
      add('coreGainCap', { cap: 1, oracleOnly: true, target: 'opponent' });
    } else if (/ターンに(\d+)個までしか、相手のボイド\/トラッシュからコアを相手のライフ\/フィールド\/リザーブに置けない/.test(B)) {
      add('coreGainCap', { cap: 1, target: 'opponent' });
    } else if (/お互い、コアステップ以外でボイドからフィールド\/リザーブにコアを置けない/.test(B)) {
      add('coreGainCap', { cap: 0, both: true, exceptCoreStep: true });
    }
  }
  // 召喚付費封鎖變體（このカードは手札スピリット1枚を除外しなければ
  // 召喚できない）
  if (/このカードは自分の手札にあるスピリットカード\d+枚をゲームから除外しなければ召喚できない/.test(B)
      && !has('summonPayLock')) {
    add('summonPayLock', { minCost: 1, exileHandSpirit: true });
  }
  // 保護變體（セットこのカードはコストN以下相手効果で破棄されない／
  // 手札N枚以下間具名すべて相手効果を受けずシンボル0／ライフ1間色
  // スピリットすべて相手効果すべてを受けない／手元は相手効果を受けず
  // 数えられない／このカードは具名以外の効果では配置できない）
  if (!has('protection')) {
    if (/セットしているこのカードは、コスト\d+以下の相手の効果で破棄されない/.test(B)) {
      add('protection', { side: 'self', burst: true });
    } else if (/自分のカード名[:：「][^」]+」すべては、相手の効果を受けず、シンボル0になる/.test(B)) {
      add('protection', { side: 'ownNamed', name: name16 });
      if (!has('symbolSet')) add('symbolSet', { count: 0, scope: 'ownNamedAll', name: name16 });
    } else if (/自分の(赤|緑|紫|白|青|黄)のスピリットすべては相手の効果すべてを受けない/.test(B)) {
      add('protection', {
        side: 'ownAll',
        color: COLOR_JA[B.match(/自分の(赤|緑|紫|白|青|黄)のスピリットすべて/)[1]],
      });
    } else if (/自分の手元は相手の効果を受けず、相手の効果で数えられない/.test(B)) {
      add('handProtection', { handZone: true });
    } else if (/このカードは「[^」]+」以外の効果では配置できない/.test(B)) {
      add('protection', { side: 'self', deployOnlyByName: (B.match(/このカードは「([^」]+)」以外の効果では配置できない/) || [])[1] || name16 });
    }
  }

  // ---- 批次16b：殘餘家族變體 ----
  // LvコストをNにし型（カード名含むスピリットすべてのLv1コストを0にし）
  if (!has('lvCostModify')) {
    m = B.match(/カード名に「([^」]+)」を含む自分のスピリットすべてのLv(\d)コストを(\d+)にし/);
    if (m) {
      add('lvCostModify', {
        scope: 'own', lv: Number(m[2]), setCost: Number(m[3]),
        amount: null, name: m[1], family: null, color: null,
        cardType: null, floor: 0,
      });
    }
  }
  // 手札魔法割り込み使用（相手のデッキ破棄効果発揮前に使用できる／
  // トラッシュに置かれる前にフラッシュ効果を発揮できる）
  if (/手札にあるこのマジックカードは、相手の「デッキ破棄効果」が発揮するとき、その効果発揮前に使用できる/.test(B)
      && !has('freeMagicHand')) {
    add('freeMagicHand', { selfFlash: true, beforeMill: true });
  }
  // 召喚時効果をアタック時として発揮（自分の色スピリットの『召喚時』
  // 効果1つを発揮する／は『アタック時』として発揮する）
  if (!has('retriggerSummon')) {
    if (/自分の(?:赤|緑|紫|白|青|黄)のスピリットの『このスピリットの召喚時』効果\d+つを発揮する/.test(B)) {
      add('retriggerSummon', { trigger: 'summon' });
    } else if (/^は『このスピリットのアタック時』として発揮する/.test(B)) {
      add('retriggerSummon', { trigger: 'attack' });
    } else if (/効果すべては、『このスピリット\/アルティメットのアタック時』に発揮される/.test(B)
        || /と指定されている効果はすべて、『このスピリットのアタック時』に発揮される/.test(B)) {
      add('retriggerSummon', { trigger: 'attack', timingShiftToAttack: true });
    }
  }
  // キーワード破棄時回手（自分の【K】で破棄されたこのカードは手札に
  // 加えられる）
  if (/自分の【[^】]+】で破棄されたこのカードは手札に加えられる/.test(B)
      && !has('trashToHand')) {
    add('trashToHand', { self: true, count: 1 });
  }
  // 生命核心虛空轉向變體（相手のライフのソウルコア以外のコアはボイド
  // に置かれる／ライフから取り除かれるコアはボイドに置く／破壊時コア
  // は指定スピリット上に置かれる）
  if (!has('coreDestRedirect')) {
    if (/相手のライフのソウルコア（ソウルコア）以外のコアはボイドに置かれる/.test(B)
        || /相手のライフから取り除かれるコアは、リザーブではなくボイドに置く/.test(B)) {
      add('coreDestRedirect', { to: 'void', scope: 'life' });
    } else if (/このスピリット上に置かれているコアは、リザーブではなく、指定したスピリット\d+体の上に置かれる/.test(B)) {
      add('coreDestRedirect', { to: 'self', scope: 'destroyed' });
    } else if (/BPを比べ相手のブロックしたスピリットだけを破壊したとき、そのスピリットのコアすべては相手のトラッシュに置かれる/.test(B)) {
      add('coreDestRedirect', { to: 'trash', scope: 'destroyed' });
    } else if (/自分の【[^】]+】で、自分の[^。]{0,25}創界神ネクサスから自分のトラッシュに置くコアすべては、トラッシュではなく系統[:：]?「[^」]+」を持つ自分のスピリットに置ける/.test(B)) {
      add('coreDestRedirect', { to: 'self', scope: 'reserve', family: fam16 });
    }
  }
  // 遊戲重開（カードすべてをデッキに戻してシャッフルし、ライフ以外
  // コアをボイドに戻し、ボイドからコア6個をリザーブ、手札2枚）
  if (/カードすべてをデッキに戻してシャッフルし/.test(B) && !has('gameRestart')) {
    add('gameRestart', { reserveCores: 6, handSize: 2 });
  }
  // 指定カード符號/效果取得（指定したカードのシンボルと効果すべてを
  // 得る／手元ブレイヴのシンボルと合体時効果すべてを得る）
  if (!has('effectCopyDesignated')) {
    if (/指定したカードのシンボルと効果すべてを得る/.test(B)) {
      add('effectCopyDesignated', { symbol: true });
    } else if (/自分の手元にある系統[:：]?「[^」]+」を持つブレイヴカードすべてのシンボルと、【左合体時】効果すべてか、【右合体時】効果すべてを得る/.test(B)) {
      add('effectCopyDesignated', { symbol: true, handBrave: true, family: fam16 });
    }
  }
  // 創界神ネクスコア→自身＋ミラージュセット時効果発揮
  if (/自分の創界神ネクサスの「[^」]+」のコア(\d+)個をこのスピリットに置ける/.test(B)
      && !has('coreMoveOwn')) {
    add('coreMoveOwn', {
      count: Number(B.match(/コア(\d+)個をこのスピリットに置ける/)[1]),
      toSelf: true, retriggerMirageSet: /ミラージュのセット時/.test(B),
    });
  }
  // 召喚対象変更（【オンステージ】で召喚する対象を手札系統+キーワード
  // スピリットカード1枚に変更できる）
  if (/で召喚する対象を、自分の手札(?:\/手元)?にある系統[:：]?「[^」]+」と【[^】]+】を持つスピリットカード\d+枚に変更できる/.test(B)
      && !has('summonFree')) {
    add('summonFree', { from: 'hand', count: 1, family: fam16 });
  }
  // 手札使用費用固定變體（創界神ネクサスの魂核心をトラッシュに置く
  // ことでコストを支払わずに使用する／具名顕現時1コスト支払って使用）
  if (!has('costSet')) {
    if (/手札にあるこのカードを使用するとき、自分の創界神ネクサスの「[^」]+」の.*をトラッシュに置くことで、コストを支払わずに使用する/.test(B)) {
      add('costSet', { cost: 0 });
    } else if (/手札にあるこのカードは、自分の「[^」]+」が《[^》]*顕現》したとき、(\d+)コスト支払って使用できる/.test(B)) {
      add('costSet', { cost: Number(B.match(/(\d+)コスト支払って使用できる/)[1]) });
    }
  }
  // ミラージュ據點效果變體（色ミラージュは『配置時』効果以外の
  // ネクサスのLv1/Lv2効果も発揮する）
  if (/ミラージュは、?『このネクサスの配置時』効果以外のネクサスのLv\d\/Lv\d効果も発揮する/.test(B)
      && !has('mirageNexusEffect')) {
    add('mirageNexusEffect', {});
  }
  // 指定對象費用固定（相手スピリット1体のコストを0に固定する”を与える）
  if (/相手のスピリット\/アルティメット\d+体のコストを(\d+)に固定する/.test(B)
      && !has('costSetNamed')) {
    add('costSetNamed', {
      cost: Number(B.match(/コストを(\d+)に固定する/)[1]),
      targeted: true, side: 'opponent', count: 1, targets: 1,
    });
  }
  // 場上離場時表向き牌庫召喚（デッキの表向きの系統カード1枚を
  // 召喚/配置/使用できる）
  if (/自分のデッキの表向きの系統[:：]?「[^」]+」を持つカード\d+枚を召喚\/配置\/使用できる/.test(B)
      && !has('summonFree')) {
    add('summonFree', { from: 'deckTop', count: 1, family: fam16 });
  }
  // 指定 BP 同値（相手スピリット2体までのBPを指定したスピリットの
  // BPと同じにする）
  if (/相手のスピリット\/アルティメット\d+体までのBPを指定したスピリット\/アルティメットのBPと同じにする/.test(B)
      && !has('bpSet')) {
    add('bpSet', { side: 'opponent', count: 2, targets: 2, sameAsDesignated: true });
  }
  // 魂核心支付煌臨重ね（（ソウルコア）をトラッシュに置くことで対象に
  // 手札から重ねる／自分か相手の魂核心かカウント-1で重ねる）
  if (!has('kourinFromHand')) {
    if (/自分の（ソウルコア）をトラッシュに置くことで、対象の自分のスピリット\/アルティメットに手札から重ねる/.test(B)) {
      add('kourinFromHand', { soulPay: true });
    } else if (/自分か相手の.*をトラッシュに置くか相手のカウント-\d+することで、魂状態\/煌臨元を含む対象に手札から重ねる/.test(B)) {
      add('kourinFromHand', { soulPay: true });
    } else if (/自分の手札にある(?:赤|緑|紫|白|青|黄)のカード\d+枚を、.*をトラッシュに置いたものとして、そのスピリットに《[^》]*煌臨》で重ねられる/.test(B)) {
      add('kourinFromHand', { soulPay: true });
    }
  }
  // 同狀態交換變體（手札このカードは系統/具名スピリットと同じ状態で
  // 入れ替えられる／手札/トラッシュ具名と同じ状態で入れ替える）
  if (!has('swapWithHand')) {
    if (/手札にあるこのカードは、[^。]{0,80}同じ状態で入れ替えられる/.test(B)) {
      add('swapWithHand', { family: fam16, name: name16 });
    } else if (/自分の手札\/トラッシュにあるカード名[:：「][^」]+」と同じ状態で入れ替えることができる/.test(B)) {
      add('swapWithHand', { name: name16 });
    }
  }
  // 輕減全滿足（具名を見せることで軽減シンボルすべてを満たして召喚／
  // 軽減シンボル1つを魂核心としても扱える）
  if (!has('alleviationTreat')) {
    if (/軽減シンボルすべてを満たして召喚する/.test(B)) {
      add('alleviationTreat', { count: 99 });
    } else if (/その軽減シンボル\d+つを.*としても扱える/.test(B)) {
      add('alleviationTreat', { count: 1 });
    }
  }
  // 合體精靈破壞時 Brave 不留場（ブレイヴはフィールドに残せない）
  if (/相手の合体スピリットを破壊したとき、ブレイヴはフィールドに残せない/.test(B)
      && !has('braveReleaseLock')) {
    add('braveReleaseLock', {});
  }
  // 除外枚數視為（自分の効果で除外するとき、6枚までとして数える）
  if (/自分の効果で除外するとき、(\d+)枚までとして数える/.test(B)
      && !has('exileCountTreat')) {
    add('exileCountTreat', { count: Number(B.match(/(\d+)枚までとして数える/)[1]) });
  }
  // 連續戰鬥（4回まで連続でバトルできる）
  if (/このスピリットは(\d+)回まで連続でバトルできる/.test(B)
      && !has('extraBattle')) {
    add('extraBattle', { count: Number(B.match(/(\d+)回まで連続でバトル/)[1]) });
  }
  // 選擇效果（次の効果の内どれか1つを発揮する）
  if (/次の効果の内どれか\d+つを発揮する/.test(B) && !has('chooseEffect')) {
    add('chooseEffect', {});
  }
  // 自身據點離場時設置（ミラージュ1つを破棄することで、コストを
  // 支払わずにセットする）
  if (/このネクサスは、相手の効果でフィールドを離れるとき、自分のミラージュ\d+つを破棄することで、コストを支払わずにセットする/.test(B)
      && !has('setFromZone')) {
    add('setFromZone', { self: true, destroyMirage: true });
  }
  // 據點效果/符號封鎖（コストN以下ネクサスすべては効果が発揮されず、
  // シンボルが0になる）
  if (/コスト(\d+)以下のネクサスすべては、効果が発揮されず、シンボルが0になる/.test(B)
      && !has('effectNegation')) {
    add('effectNegation', {
      scope: 'bothAll', nexusOnly: true,
      costMax: Number(B.match(/コスト(\d+)以下のネクサス/)[1]),
    });
    if (!has('symbolSet')) add('symbolSet', { count: 0, scope: 'bothNexus' });
  }
  // 符號竊取（系統を持つ相手スピリットすべてのシンボルを自分の
  // シンボルとして扱う／ネクサスすべてのシンボルを色として扱い、
  // 自分のシンボルとして扱う）
  if (!has('symbolSteal')) {
    if (/系統[:：]?「[^」]+」を持つ相手のスピリットすべてのシンボルを自分のシンボルとして扱う/.test(B)) {
      add('symbolSteal', { family: fam16 });
    } else if (/ネクサスすべてのシンボルを(赤|緑|紫|白|青|黄)として扱い、自分のシンボルとして扱う/.test(B)) {
      add('colorTreat', {
        colors: [COLOR_JA[B.match(/シンボルを(赤|緑|紫|白|青|黄)として扱い/)[1]]],
        scope: 'bothNexus',
      });
      add('symbolSteal', { nexus: true });
    }
  }
  // 抽牌枚數強化（ドローするとき、その枚数を+N枚できる）
  m = B.match(/ドローするとき、\d+度だけ、その枚数を\+(\d+)枚できる/);
  if (m && !has('enhance')) add('enhance', { kind: 'draw', amount: Number(m[1]) });
  // 魂狀態化變體2（煌臨元を含む「X」すべてを魂状態にできる）
  if (/「([^」]+)」すべてを魂状態にできる/.test(B) && !has('soulStatePlace')) {
    add('soulStatePlace', { count: 99, name: B.match(/「([^」]+)」すべてを魂状態/)[1] });
  }
  // Brave 自由合體/分離（自分のブレイヴを好きなだけ合体/分離できる）
  if (/自分のブレイヴを好きなだけ合体\/分離できる/.test(B)
      && !has('combineFromField')) {
    add('combineFromField', { all: true });
  }
  // 除外指定對象（BP以下の疲労状態相手スピリットN体までを除外できる）
  if (/このスピリットのBP以下の疲労状態の相手のスピリット\/アルティメット(\d+)体までをゲームから除外できる/.test(B)
      && !has('exileTarget')) {
    add('exileTarget', {
      count: Number(B.match(/アルティメット(\d+)体までをゲームから除外/)[1]),
      exhaustedOnly: true, bpVsSource: true,
    });
  }
  // 棄卻區關鍵字使用（トラッシュにあるこのカードの【K】を使用できる）
  if (/トラッシュにあるこのカードの【([^】]+)】を使用できる/.test(B)
      && !has('retriggerKeyword')) {
    add('retriggerKeyword', {
      keyword: B.match(/【([^】]+)】を使用できる/)[1], fromTrash: true,
    });
  }
  // 指定對象效果封鎖+強制攻防（そのスピリットの『アタック/ブロック時』
  // 効果1つを発揮させず、可能ならアタック/ブロックさせる）
  if (/そのスピリットの『このスピリットのアタック\/ブロック時』効果\d+つを発揮させず/.test(B)
      && !has('effectNegation')) {
    add('effectNegation', { scope: 'opponentTarget', triggerOnly: 'attackOrBlock' });
    if (!has('forcedAttack')) add('forcedAttack', { side: 'opponent', count: 1 });
  }
  // 指定對象費用+N變體（そのスピリット/アルティメットのコストを+Nできる）
  m = B.match(/そのスピリット\/アルティメットのコストを\+(\d+)できる/);
  if (m && !has('costUpNamed')) {
    add('costUpNamed', {
      amount: Number(m[1]), targeted: true, side: 'own', count: 1, targets: 1,
    });
  }
  // 追加回復步驟變體（追加でリフレッシュステップを1回だけ行える）
  if (/追加でリフレッシュステップを\d+回だけ行える/.test(B) && !has('extraStep')) {
    add('extraStep', { refresh: true });
  }
  // 魔法使用後設置（ミラージュ効果を持つ魔法使用後、手元のこのカード
  // を破棄することで、そのカードをセットする）
  if (/手元にあるこのカードを破棄することで、そのカードをトラッシュに置かずに、コストを支払わずにセットする/.test(B)
      && !has('setFromZone')) {
    add('setFromZone', { mirageFromMagic: true });
  }
  // 爆發發動付費變體（相手がバーストを発動するとき、そのカードの
  // コスト/リザーブコアN個を支払わなければ発動できない）
  if (!has('burstActivateCost')) {
    if (/相手がバーストを発動するとき、相手はそのカードのコストを支払わなければ発動できない/.test(B)) {
      add('burstActivateCost', { amount: 1, cardCost: true });
    } else if ((m = B.match(/相手のバーストが発動したとき、相手は、相手のリザーブのコア(\d+)個を相手のトラッシュに置かなければ、その効果を発揮できない/))) {
      add('burstActivateCost', { amount: Number(m[1]) });
    } else if (/相手がバーストを発動するとき、相手はそのカードのコストを支払わなければ発動できない/.test(B)) {
      add('burstActivateCost', { amount: 1, cardCost: true });
    }
  }
  // 系統攻擊時爆發付費（相手がバーストを発動するとき、相手はその
  // カードのコストを支払わなければ発動できない）同上已涵蓋。
  // 效果使用付費（効果を発揮するときライフのコア1個をボイドに置かな
  // ければ発揮できない／アタック時効果すべてを発揮できない）
  if (!has('effectUsePay')) {
    m = B.match(/効果を発揮するとき、ライフのコア(\d+)個をボイドに置かなければ、その効果を発揮できない/);
    if (m) add('effectUsePay', { lifeCores: Number(m[1]), both: true });
    else if ((m = B.match(/相手のスピリットがアタックしたとき、相手は、相手のリザーブのコア(\d+)個を相手のトラッシュに置かなければ、『このスピリットのアタック\/バトル\/合体アタック時』効果すべてを発揮できない/))) {
      add('effectUsePay', { reserveCores: Number(m[1]), target: 'opponent' });
    }
  }
  // 核心放置封鎖變體（お互い創界神ネクサスにコアを置けない／相手は
  // 魂核心をトラッシュに置けない／効果でライフにコアを置けない）
  if (!has('corePlaceLock') && !has('coreGainLock')) {
    if (/お互い、創界神ネクサスにコアを置けない/.test(B)) {
      add('corePlaceLock', { scope: 'bothNexus' });
    } else if (/相手は.*を相手のトラッシュに置けない/.test(B)) {
      add('corePlaceLock', { scope: 'opponentSoulTrash' });
    } else if (/相手は、効果でライフに（ソウルコア）以外のコアを置けない/.test(B)) {
      add('coreGainLock', { side: 'opponent', dest: 'life' });
    }
  }
  // 自身回手變體（この効果を発揮していたら、このカードを手札に戻す）
  if (/この効果を発揮していたら、このカードを手札に戻す/.test(B)
      && !has('returnToHand')) {
    add('returnToHand', { self: true, count: 1 });
  }
  // 煌臨封鎖變體（相手は魂核心を使って《煌臨》できない／色一致のみ・
  // メインステップで煌臨できない）
  if (!has('kourinLock') && !has('kourinOnly')) {
    if (/相手は.*を使って《[^》]*煌臨》できない/.test(B)) {
      add('kourinLock', { target: 'opponent' });
    } else if (/お互い、色が一致するスピリット(?:\/ネクサス)?にしか《[^》]*煌臨》できず/.test(B)) {
      add('kourinOnly', { colorMatch: true, both: true });
    }
  }
  // 核心保護變體（相手スピリットすべてのコアを取り除けない／系統
  // スピリットすべては相手効果でコア0個にならない／相手スピリット
  // すべての上のコアは相手の効果以外では取り除くことができない）
  if (!has('coreProtection')) {
    if (/相手は、相手のスピリットすべての、コアを取り除けない/.test(B)
        || /相手のスピリットすべての上のコアは、相手の効果以外では取り除くことはできない/.test(B)) {
      add('coreProtection', { minCores: -2, scope: 'opponent' });
    } else if (/系統[:：]?「[^」]+」を持つ自分のスピリット\/アルティメットすべては、相手の効果でコア0個にならない/.test(B)) {
      add('coreProtection', { minCores: 1, scope: 'own', family: fam16 });
    }
  }
  // 自身破棄條件（系統スピリットが0体以下なら、このカードを破棄する／
  // 自分のスピリットが0体以下なら、このカードをセットする）
  if (/を持つ自分のスピリットが0体以下なら、このカードを破棄する/.test(B)
      && !has('destroy')) {
    add('destroy', { side: 'self', count: 1 });
  }
  if (/自分のスピリットが0体以下なら、このカードをセットする/.test(B)
      && !has('setFromZone')) {
    add('setFromZone', { self: true });
  }
  // 爆發封鎖變體（相手のバーストは発動できず／バースト条件が［X］の
  // バーストを発動できない）
  if (!has('burstLock')) {
    if (/相手のバーストは発動できず/.test(B)
        || /バースト条件が［[^］]+］のバーストを発動できない/.test(B)) {
      add('burstLock', { side: 'opponent' });
    }
  }
  // 戰鬥後追加攻擊（バトル終了後、続けてもう1回だけアタックできる）
  if (/バトル終了後、続けてもう1回だけアタックできる/.test(B)
      && !has('extraBattle')) {
    add('extraBattle', { count: 1, afterBattle: true });
  }
  // 煌臨元枚數視為（この煌臨元カードは2枚分として扱うことができる）
  if (/この煌臨元カードが、[^。]{0,45}破棄されるとき、このカードは(\d+)枚分として扱うことができる/.test(B)
      && !has('kourinSourceCountTreat')) {
    add('kourinSourceCountTreat', { count: 2 });
  }
  // 自身牌庫下回歸（このスピリットはデッキの下に戻る）
  if (/^このスピリットはデッキの下に戻る/.test(B) && !has('bottomDeck')) {
    add('bottomDeck', { side: 'self', count: 1 });
  }
  // 步驟交換（リフレッシュステップとアタックステップを入れ替えて行う）
  if (/『リフレッシュステップ』と『アタックステップ』を入れ替えて行う/.test(B)
      && !has('stepSkip')) {
    add('stepSkip', { swapRefreshAttack: true });
  }
  // 具名關鍵字再發揮（自分の[名前]が持つ【K】1つを発揮させる）
  if (/自分の\[[^\]]+\]が持つ【([^】]+)】\d+つを発揮させる/.test(B)
      && !has('retriggerKeyword')) {
    add('retriggerKeyword', {
      keyword: B.match(/が持つ【([^】]+)】/)[1], targetOwn: true,
    });
  }
  // 儲備視為（このネクサスのコアをリザーブにあるものとして扱う／
  // 【神速】で使用するコアをスピリット/ネクサスからも使用できる）
  if (!has('reserveTreat')) {
    if (/このネクサスのコアをリザーブにあるものとして扱う/.test(B)) {
      add('reserveTreat', { nexusCores: true });
    } else if (/自分の【[^】]+】で使用するコアを自分のスピリット\/アルティメット\/ネクサスからも使用できる/.test(B)) {
      add('reserveTreat', { fieldCores: true });
    }
  }
  // 開啟卡費用修正變體（Uトリガーでトラッシュに置かれたカードの
  // コストを+Nする／そのコストを+1か-1する）
  if (!has('cardCostModify')) {
    m = B.match(/[ＵU]トリガーでトラッシュに置かれたカードのコストを\+(\d+)する/);
    if (m) add('cardCostModify', { amount: Number(m[1]) });
    else if (/そのコストを\+1か-1する/.test(B)) {
      add('cardCostModify', { amount: 1 });
    }
  }
  // 召喚數強化（その効果で召喚するスピリットカードを2枚にできる）
  if (/その効果で召喚するスピリットカードを(\d+)枚にできる/.test(B)
      && !has('enhance')) {
    add('enhance', { kind: 'summonFree', amount: 1 });
  }
  // U 觸發防禦變體（コストN以下の相手アルティメットのUトリガーで
  // トラッシュに置かれたとき、そのUトリガーをガードする）
  if (/相手のアルティメットの[ＵU]トリガーによって自分のデッキからトラッシュに置かれたとき、その[ＵU]トリガーをガードする/.test(B)
      && !has('guardUTrigger')) {
    add('guardUTrigger', {});
  }
  // 關鍵字破壞時再發揮（【K】を持つ自分のスピリットが破壊されたとき、
  // そのスピリットの【K】の効果を発揮できる）
  if (/【([^】]+)】を持つ自分のスピリットが破壊されたとき、そのスピリットの【[^】]+】の効果を発揮できる/.test(B)
      && !has('retriggerKeyword')) {
    add('retriggerKeyword', { keyword: B.match(/【([^】]+)】を持つ/)[1] });
  }
  // 費用固定生命變體（手札カード名含むスピリットカード1枚のコストを
  // 自分のライフと同じ数にする）
  if (/自分の手札にあるカード名に「[^」]+」と入っているスピリットカード\d+枚のコストを、自分のライフと同じ数にする/.test(B)
      && !has('costSetNamed')) {
    add('costSetNamed', { name: name16, cardType: 'spirit', cost: 0, costFromLife: true });
  }
  // Brave 合體攻擊效果賦予/再發揮
  if (!has('retriggerSummon')) {
    if (/自分のスピリットすべてに、このスピリットのブレイヴすべての『このスピリットの合体アタック時』効果すべてを与える/.test(B)) {
      add('retriggerSummon', { trigger: 'attack', braveGrant: true, family: fam16 });
    } else if (/そのブレイヴの『このスピリットの合体アタック時』効果すべてを発揮させる/.test(B)) {
      add('retriggerSummon', { trigger: 'attack', braveField: true });
    } else if (/自分のスピリット状態のブレイヴ\d+体と合体できる。その後、このスピリットが持つ『このスピリットの合体アタック時』効果を発揮させる/.test(B)) {
      add('combineFromField', {});
      add('retriggerSummon', { trigger: 'attack' });
    }
  }
  // 核心數視為（具名すべては、コアがN個置かれているものとして扱う／
  // 指定ネクサスのコア数はこのスピリットのコア数と同じとして扱う）
  if (!has('coreCountTreat')) {
    m = B.match(/自分の\[[^\]]+\]すべては、コアが(\d+)個置かれているものとして扱う/);
    if (m) add('coreCountTreat', { count: Number(m[1]) });
    else if (/指定されたネクサスに置かれているコアの数は、このスピリットに置かれているコアの数と同じとして扱うことができる/.test(B)) {
      add('coreCountTreat', { sameAsSource: true });
    }
  }
  // 生命傷害上限1（ライフが1度に2以上減るとき、減るコアを1個だけに
  // する）
  if (/自分のライフが1度に\d+以上減るとき、減るコアを(\d+)個だけにする/.test(B)
      && !has('lifeProtection')) {
    add('lifeProtection', {
      cap: Number(B.match(/減るコアを(\d+)個だけにする/)[1]), perInstance: true,
    });
  }
  // 爆發揭示（相手は、バーストをオープンし続ける）
  if (/相手は、バーストをオープンし続ける/.test(B) && !has('peekBurst')) {
    add('peekBurst', { count: 99 });
  }
  // 戰鬥保護（バトルしている自分のスピリット1体は相手の効果すべてを
  // 受けない）
  if (/バトルしている自分のスピリット\/アルティメット\d+体は、相手の効果すべてを受けない/.test(B)
      && !has('protection')) {
    add('protection', { side: 'ownTarget', battleOnly: true });
  }
  // 指定攔截者（相手がブロックするスピリット/アルティメットを指定できる）
  if (/自分は相手がブロックするスピリット\/アルティメットを指定できる/.test(B)
      && !has('designatedBlock')) {
    add('designatedBlock', {});
  }
  // 影武者無魂發揮（ソウルコアが置かれていなくても【影武者】を
  // 発揮できる）
  if (/ソウルコアが置かれていなくても自分の【([^】]+)】を発揮できる/.test(B)
      && !has('retriggerKeyword')) {
    add('retriggerKeyword', { keyword: B.match(/【([^】]+)】を発揮できる/)[1] });
  }
  // 目標種類擴大（対象をスピリットからアルティメットに変更できる／
  // 「相手のスピリット」を「相手のスピリット/アルティメット」に変更）
  if (!has('textReplace')) {
    if (/対象をスピリットからアルティメットに変更できる/.test(B)
        || /「相手のスピリット」を「相手のスピリット\/アルティメット」に変更する/.test(B)) {
      add('textReplace', { delta: 0, ultimateExpand: true });
    } else if (/ヒット効果に書かれた「相手」を「自分」に変更する/.test(B)) {
      add('textReplace', { delta: 0, targetSwap: true });
    }
  }
  // 戰鬥 BP 代替（かわりに、そのアルティメットのBPを比べる）
  if (/バトルしている自分のスピリット\/アルティメットがBPを比べるとき、自分のアルティメット\d+体を指定し、かわりに、そのアルティメットのBPを比べる/.test(B)
      && !has('battleCompare')) {
    add('battleCompare', { mode: 'bpSubstitute' });
  }
  // 下置卡費用減少（カードが下にある相手アルティメットすべてを、
  // その下のカード1枚につきコストを-1する）
  if (/カードが下にある相手のアルティメットすべてを、その下のカード\d+枚につきコストを-(\d+)する/.test(B)
      && !has('costDownPerCount')) {
    add('costDownPerCount', { per: 'oppUnderCards', amount: 1, fieldOnly: true });
  }
  // 攔截者核心+BP（色スピリットがブロックしたとき、ボイドからコア
  // 1個をそのスピリットに置き、BP+Nする）
  if (/自分の(赤|緑|紫|白|青|黄)のスピリットがブロックしたとき、ボイドからコア(\d+)個をそのスピリットに置き、このバトルの間、BP\+(\d+)する/.test(B)
      && !has('coreToOwnSpirit')) {
    const bm16 = B.match(/ボイドからコア(\d+)個をそのスピリットに置き、このバトルの間、BP\+(\d+)する/);
    add('coreToOwnSpirit', { count: Number(bm16[1]), targets: 1, blockerOnly: true });
    add('bpModify', { side: 'own', count: 1, amount: Number(bm16[2]), blockerOnly: true });
  }
  // 搜尋殘餘碎片（ただし、効果は発揮しない。残ったカードは破棄する）
  if (/^ただし、効果は発揮しない/.test(B) && !has('searchLeftoverTrash')) {
    add('searchLeftoverTrash', {});
  }
  // 召喚條件費用下限（コストN以下のスピリットではアルティメットの
  // 召喚条件を満たせない）
  if (/お互い、コスト(\d+)以下のスピリットでは、アルティメットの召喚条件を満たせない/.test(B)
      && !has('summonConditionLock')) {
    add('summonConditionLock', { costMax: Number(B.match(/コスト(\d+)以下のスピリットでは/)[1]) });
  }
  // 牌庫破棄付費（相手はリザーブコアN個をトラッシュに置かなければ
  // 自分のデッキを破棄できない）
  if (/相手は、相手のリザーブのコア(\d+)個を相手のトラッシュに置かなければ自分のデッキを破棄できない/.test(B)
      && !has('millProtection')) {
    add('millProtection', {
      side: 'self', payReserveCores: Number(B.match(/コア(\d+)個を相手のトラッシュ/)[1]),
    });
  }
  // 同色魔法限定雙方+棄卻回手封鎖（フィールドシンボルと同じ色の
  // マジックカードしか使用できず、トラッシュカードを手札に加えられない）
  if (/それぞれのフィールドにあるシンボルと同じ色のマジックカードしか使用できず/.test(B)
      && !has('playRestriction')) {
    add('playRestriction', {
      target: 'both', kind: 'magic', sameColorOnly: true,
      types: null, costMax: null, costMin: null, costs: null,
      freeOnly: false, oncePerTurn: false,
    });
    if (!has('handReturnLock')) add('handReturnLock', { both: true });
  }
  // 色選擇視為（色1色を指定し、指定した色のスピリットとして扱う）
  if (/色\d+色を指定する。このターンの間、自分のスピリット\d+体を指定した色のスピリットとして扱う/.test(B)
      && !has('colorTreat')) {
    add('colorTreat', { colors: [], scope: 'ownTargetChoose' });
  }
  // 爆發牌庫發動（のカード1枚のバーストを発動できる）
  if (/のカード\d+枚のバーストを発動できる/.test(B) && !has('activateOwnBurst')) {
    add('activateOwnBurst', { fromDeck: true });
  }
  // 生命傷害置換階梯（ライフコアが7個以上なら4個、6/5個なら3個、
  // 4個なら2個になるようにリザーブに置く）
  if (/相手のライフのコアが7個以上のとき4個、6個\/5個のとき3個、4個のとき2個になるように/.test(B)
      && !has('lifeDamage')) {
    add('lifeDamage', { count: 99, setToTier: true });
  }
  // 魔法每回合1次雙方（お互い、ターンに1回しかマジックの効果を
  // 使えない）
  if (/お互い、ターンに1回しかマジックの効果を使えない/.test(B)
      && !has('playRestriction')) {
    add('playRestriction', {
      target: 'both', kind: 'magic', types: null,
      costMax: null, costMin: null, costs: null,
      freeOnly: false, oncePerTurn: true,
    });
  }
  // 核心0破壞（相手効果でコアが0個になったとき、最高Lvとして破壊される）
  if (/相手のスピリット\/ブレイヴ\/マジックの効果で自分のスピリット上のコアが0個になったとき、そのスピリットは最高Lvとして破壊される/.test(B)
      && !has('destroyCoreZero')) {
    add('destroyCoreZero', {});
  }
  // 超覺醒儲備支付（スピリット上からコアを置くかわりにリザーブから
  // コアを置くことができる）
  if (/【超覚醒】の効果を使用するとき、自分のスピリット上からコアを置くかわりに、自分のリザーブからコアを置くことができる/.test(B)
      && !has('paidAsIf')) {
    add('paidAsIf', { amount: 1, kind: 'awakenReserve' });
  }
  // 復活棄牌支付（手札スピリットカードを好きなだけ破棄し、破棄した
  // 1枚につき破壊された系統スピリット1体を疲労状態で戻す）
  if (/自分の手札にあるスピリットカードを好きなだけ破棄する。その破棄したスピリットカード\d+枚につき、破壊された系統[:：]?「[^」]+」を持つ自分のスピリット\d+体を疲労状態で自分のフィールドに戻す/.test(B)
      && !has('reviveDestroyed')) {
    add('reviveDestroyed', { count: 1, exhausted: true, family: fam16, discardPay: true });
  }
  // 對手精靈牌庫上回歸（相手スピリットN体をデッキの上に好きな順番で
  // 戻す）
  if (!has('topDeck')) {
    m = B.match(/相手のスピリット(\d+)体をデッキの上に好きな順番で戻す/)
      || B.match(/【転召】を持たない相手のスピリット(\d+)体をデッキの上に好きな順番で戻す/);
    if (m) add('topDeck', { side: 'opponent', count: Number(m[1]) });
  }
  // 攔截者核心回生命（ブロックしたスピリット上からコア1個を自分の
  // ライフに置く）
  if (/ブロックしたスピリット上からコア(\d+)個を自分のライフに置く/.test(B)
      && !has('coreToLife')) {
    add('coreToLife', { count: 1, fromBlocker: true });
  }
  // 暴風體數強化（【暴風】の指定体数を+1する）
  m = B.match(/【暴風】の指定体数を\+(\d+)する/);
  if (m && !has('enhance')) add('enhance', { kind: 'exhaust', amount: Number(m[1]) });
  // 魔法複製對手（相手が直前に使用したマジックを同じ効果でもう一度）
  if (/相手が直前に使用したマジックを、自分がそのマジックを使用したものとして、同じ効果をもう一度だけ発揮できる/.test(B)
      && !has('magicCopy')) {
    add('magicCopy', { opponentLast: true });
  }
  // 對手手牌查看（相手の手札1枚を内容を見ないで選び、そのカードの
  // 内容を見る）
  if (/相手の手札\d+枚を内容を見ないで選び、そのカードの内容を見る/.test(B)
      && !has('peekHand')) {
    add('peekHand', { count: 1 });
  }
  // 破壞時核心回收（【激突】スピリットが破壊されたとき、そのコア
  // すべてを自分のスピリット1体の上に置く）
  if (/破壊されたスピリット上のコアすべてを自分のスピリット\d+体の上に置く/.test(B)
      && !has('coreToOwnSpirit')) {
    add('coreToOwnSpirit', { count: 99, targets: 1, fromDestroyed: true });
  }
  // 指定攻擊疲勞對象（疲労状態のスピリットをアタックの対象に選ぶ
  // ことができる）
  if (/疲労状態のスピリットをアタックの対象に選ぶことができる/.test(B)
      && !has('designatedAttack')) {
    add('designatedAttack', { side: 'self', exhaustedTarget: true });
  }
  // 對手場上核心大量移除（相手スピリット上のコアN個を選んでリザーブ
  // に置く）
  m = B.match(/相手のスピリット上のコア(\d+)個を選んで、相手のリザーブに置く/);
  if (m && !has('coreRemove')) {
    add('coreRemove', {
      side: 'opponent', count: Number(m[1]), targets: 99, all: true, to: 'reserve',
    });
  }
  // 手牌增益時破棄牌庫（相手の手札にカードが加えられたとき、相手の
  // デッキを上から、そのカード1枚につき1枚破棄する）
  if (/相手の手札にカードが加えられたとき、相手のデッキを上から、そのカード\d+枚につき\d+枚破棄する/.test(B)
      && !has('mill')) {
    add('mill', { side: 'opponent', count: 1, perOppHandAdded: true });
  }
  // 儲備核心交換棄核（自分のリザーブコアを好きなだけトラッシュに置く
  // ことで、同じ数だけ相手のリザーブコアをトラッシュに置く）
  if (/自分のリザーブにあるコアを好きなだけ自分のトラッシュに置くことで、同じ数だけ相手のリザーブにあるコアを、相手のトラッシュに置く/.test(B)
      && !has('coreTrashReserve')) {
    add('coreTrashReserve', { count: 99, equalOwnReserve: true });
  }
  // 牌庫破棄上限無回合字樣（効果ではN枚以上破棄されない）
  if (!has('millProtection')) {
    m = B.match(/効果では(\d+)枚以上破棄されない/);
    if (m) {
      add('millProtection', { side: 'self', perTurnCap: Number(m[1]) - 1 });
    }
  }
  // 指定攻擊一騎打（【一騎打】で相手スピリットを自分が指定できる）
  if (/自分の【一騎打】で、相手のスピリットを自分が指定できる/.test(B)
      && !has('designatedAttack')) {
    add('designatedAttack', { side: 'self' });
  }

  // ---- 批次16c：殘餘未解析收尾 ----
  if (/を無視して発揮できる/.test(B) && !has('retriggerSummon')) {
    add('retriggerSummon', { trigger: 'summon', ignoreOnce: true });
  }
  if (/^効果を発揮できる。$/.test(B) && !has('retriggerSummon')) {
    add('retriggerSummon', { trigger: 'summon', fromTrash: true });
  }
  m = B.match(/可能ならスピリット\/アルティメット(\d+)体でブロック/);
  if (m && !has('multiBlock')) {
    add('multiBlock', { count: Number(m[1]), paySoulCore: true });
  }
  if (/このカードが置かれた次の自分のターンが終了したとき、このカードをゲームから除外する/.test(B)
      && !has('exileSelfNextTurn')) {
    add('exileSelfNextTurn', {});
  }
  if (/セットするか、(\d+)コスト支払うことで、次のバーストをただちに発動する/.test(B)
      && !has('activateOwnBurst')) {
    add('activateOwnBurst', {
      payCost: Number(B.match(/(\d+)コスト支払うことで/)[1]),
    });
  }
  if (/自分の手元にある系統[:：]?「[^」]+」(?:\/「[^」]+」)*を持つスピリットカード\d+枚を、《[^》]+》\/《[^》]+》できる/.test(B)
      && !has('summonFree')) {
    add('summonFree', { from: 'hand', count: 1, family: fam16, manifest: true });
  }
  m = B.match(/効果でコストを支払うとき、その効果で支払うコストを-(\d+)できる/);
  if (m && !has('effectCostDown')) {
    add('effectCostDown', { amount: Number(m[1]), floor: 1 });
  }
  if (/トラッシュにあるこのカードは、[^。]*配置できない。/.test(B)
      && /トラッシュにあるこのカードは、[^。]*配置できる/.test(B)
      && !has('deployFree')) {
    add('deployFree', { from: 'trash', self: true, count: 1 });
  }
  if (/そのスピリットの『このスピリットのアタック時』効果\d+つを発揮させない/.test(B)
      && !has('effectNegation')) {
    add('effectNegation', { scope: 'opponentTarget', triggerOnly: 'attack' });
  }
  m = B.match(/このスピリットのブレイヴの「BP\+」を\+(\d+)に変更する/);
  if (m && !has('bpModify')) {
    add('bpModify', { side: 'own', count: 1, amount: Number(m[1]), braveBonus: true });
  }
  if (/で召喚する対象を、自分の手札\/手元の系統[:：]?「[^」]+」と【[^】]+】を持つスピリットカード\d+枚に変更できる/.test(B)
      && !has('summonFree')) {
    add('summonFree', { from: 'hand', count: 1, family: fam16 });
  }
  m = B.match(/自分のスピリットのコア(\d+)個をトラッシュに置くことで、バースト条件を無視して発動する/);
  if (m && !has('activateOwnBurst')) {
    add('activateOwnBurst', { payCores: Number(m[1]), ignoreCondition: true });
  }
  if (/効果を、「1コスト支払う」効果に変更できる/.test(B) && !has('textReplace')) {
    add('textReplace', { delta: 0, soulToCost: true });
  }
  if (/相手の効果でフィールドから手札\/デッキに戻る系統[:：]?「[^」]+」を持つ自分のスピリットすべては、トラッシュに置ける/.test(B)
      && !has('protection')) {
    add('protection', { side: 'ownAll', family: fam16, bounceToTrash: true });
  }
  if (/オープンされてデッキに戻るカードすべてを破棄する/.test(B) && !has('mill')) {
    add('mill', { side: 'opponent', count: 1, openedReturn: true });
  }
  if (/のかわりに、そのスピリットのコア\d+個を自分のトラッシュに置くことで《[^》]*煌臨》できる/.test(B)
      && !has('kourinIgnoreCondition')) {
    add('kourinIgnoreCondition', { name: name16, corePay: true });
  }
  m = B.match(/お互いのスピリット\/ネクサスすべてを[^。]*カード名[:：「]([^」]+)」としても数えられる/);
  if (m && !has('nameTreat')) {
    add('nameTreat', { name: m[1], scope: 'bothAll' });
  }
  if (!has('shingiCoreModify')) {
    m = B.match(/【神技】\/【転神】で指定されたコアの数を([+-]\d+)する/);
    if (m) add('shingiCoreModify', { amount: Number(m[1]), scope: 'opponent' });
    else if ((m = B.match(/【神技】のボイドに置くコアの数を([+-]\d+)個する/))) {
      add('shingiCoreModify', { amount: Number(m[1]), scope: 'own' });
    }
  }
  m = B.match(/この効果でトラッシュに置くコアを\+(\d+)個する/);
  if (m && !has('enhance')) add('enhance', { kind: 'coreRemove', amount: Number(m[1]) });
  if (!has('coreGainRedirect')) {
    if (/相手が効果でボイドからコアを増やすとき、そのコアを置く場所を、自分のライフにする/.test(B)) {
      add('coreGainRedirect', { dest: 'life' });
    } else if (/相手が効果でボイドからコアを増やすとき、そのコアの置く場所を、このスピリットに変更する/.test(B)) {
      add('coreGainRedirect', { dest: 'self' });
    }
  }
  if (!has('activateOwnBurst')) {
    if (/自分の手札にあるバースト効果を持つカードを、条件を無視して好きなだけ発動できる/.test(B)) {
      add('activateOwnBurst', { fromHand: true, ignoreCondition: true, count: 99 });
    } else if (/自分の手札にあるバースト効果を持つマジックカードのコストを支払うことで、バースト条件を無視してそのカードのバースト効果を発揮する/.test(B)) {
      add('activateOwnBurst', { fromHand: true, ignoreCondition: true, magicOnly: true });
    }
  }
  if (/手札にあるこのカードを《系統[:：][^》]+》の自分のスピリットに同じ状態で重ねる/.test(B)
      && !has('kourinFromHand')) {
    add('kourinFromHand', { soulPay: true });
  }
  if (/自分の合体していないスピリット\d+体を、系統[:：]?「[^」]+」を持つ自分のブレイヴに合体させることで、そのスピリットは回復する/.test(B)
      && !has('combineFromField')) {
    add('combineFromField', { family: fam16, refreshAfter: true });
  }
  if (/召喚コストを支払うとき、（ソウルコア）\d+個を(\d+)コストとして支払うことができる/.test(B)
      && !has('paidAsIf')) {
    add('paidAsIf', { amount: 1, kind: 'soulDouble' });
  }
  m = B.match(/お互いの手札にある、(赤|緑|紫|白|青|黄)以外のスピリットカードのコストを\+(\d+)する/);
  if (m && !has('costUpNamed')) {
    add('costUpNamed', {
      amount: Number(m[2]), both: true, cardType: 'spirit',
      colorExcept: COLOR_JA[m[1]],
    });
  }
  if (/自分のスピリット\/アルティメット\d+体に発揮されている相手の効果すべてを無効にする/.test(B)
      && !has('negateEffect')) {
    add('negateEffect', { side: 'own', count: 1 });
  }
  if (/効果を、ソウルコアを自分のトラッシュに置いたものとして発揮する/.test(B)
      && !has('paidAsIf')) {
    add('paidAsIf', { amount: 1, kind: 'soulTrash' });
  }
  if (/アルティメットが持つ【([^】]+)】\d+つずつを発揮させる/.test(B)
      && !has('retriggerKeyword')) {
    add('retriggerKeyword', { keyword: B.match(/が持つ【([^】]+)】/)[1] });
  }
  if (/Ｕトリガー\d+つを、アタックごとに\d+回、このアルティメットのＵトリガーとして発揮できる/.test(B)
      && !has('uTriggerFire')) {
    add('uTriggerFire', { copy: true });
  }
  if (/『このスピリット\/アルティメットのブロック時』効果は、『このスピリット\/アルティメットのアタック時』にも発揮する/.test(B)
      && !has('retriggerSummon')) {
    add('retriggerSummon', { trigger: 'block', timingShiftToAttack: true });
  }
  if (/スピリットすべてに、このスピリットのブレイヴすべての『このスピリットの合体アタック時』効果すべてを与える/.test(B)
      && !has('retriggerSummon')) {
    add('retriggerSummon', { trigger: 'attack', braveGrant: true, family: fam16 });
  }
  m = B.match(/自分の［[^\］]+］すべては、コアが(\d+)個置かれているものとして扱う/);
  if (m && !has('coreCountTreat')) {
    add('coreCountTreat', { count: Number(m[1]) });
  }
  if (!has('coreDestRedirect')) {
    if (/破壊された自分のスピリットのコアすべては、自分のリザーブではなく、このスピリットに置かれる/.test(B)) {
      add('coreDestRedirect', { to: 'self', scope: 'destroyed' });
    } else if (/BPを比べ相手のスピリットだけを破壊したとき、そのスピリットのコアすべては相手のトラッシュに置かれる/.test(B)) {
      add('coreDestRedirect', { to: 'trash', scope: 'destroyed' });
    }
  }
  if (/このスピリットは、相手によって破壊されたとき、手札かデッキの上に戻ることができる/.test(B)
      && !has('returnToHand')) {
    add('returnToHand', { self: true, count: 1, onDestroy: true });
  }
  if (/マジックカードが出るまで破棄し、そのマジックカードのフラッシュ効果を、コストを支払わずに即時に発揮する/.test(B)
      && !has('freeMagicHand')) {
    add('freeMagicHand', { millUntilMagic: true });
  }
  if (/自分の\[[^\]]+\]\d+体の効果を発揮させる/.test(B) && !has('retriggerSummon')) {
    add('retriggerSummon', { trigger: 'summon' });
  }
  if (/対象をそのスピリット\d+体のみにできる/.test(B) && !has('magicTargetRedirect')) {
    add('magicTargetRedirect', { toSelf: true });
  }
  m = B.match(/【([^】]+)】の効果は、に発揮される/);
  if (m && !has('retriggerKeyword')) {
    add('retriggerKeyword', { keyword: m[1], timingShift: true });
  }
  if (/【粉砕】で破棄したカードの中にネクサスカードがあったとき、このスピリットはバトル終了時に回復する/.test(B)
      && !has('battleWinRefresh')) {
    add('battleWinRefresh', { millNexus: true });
  }
  if (/相手はアタックをするとき、相手のフィールド\/リザーブにあるコア(\d+)個を相手のトラッシュに置かなければならない/.test(B)
      && !has('combatPayRestriction')) {
    add('combatPayRestriction', {
      mode: 'attack', payKind: 'coreTrash', count: 1, fieldOrReserve: true,
    });
  }
  if (/ボイドから、このスピリットのシンボルと同じ数のコアを自分のリザーブに置く”という効果を与える/.test(B)
      && !has('coreToReserve')) {
    add('coreToReserve', { count: 1, perSymbol: true });
  }
  if (/このスピリット上のコア\d+個だけを残し、それ以外を自分のトラッシュに置くことで、回復状態で自分のフィールドに戻すことができる/.test(B)
      && !has('reviveDestroyed')) {
    add('reviveDestroyed', { count: 1, self: true, keepCore: 1 });
  }
  if (/スピリット\/スピリットカードすべてに好きな系統\d+つを与えることができる/.test(B)
      && !has('familyTreat')) {
    add('familyTreat', { scope: 'ownAllAny', family: fam16 });
  }
  m = B.match(/コアが(\d+)個以下しか置かれていないスピリットすべては、系統をないものとして扱い/);
  if (m && !has('loseTrait')) {
    add('loseTrait', { family: true, scope: 'bothAll', coreMax: Number(m[1]) });
  }

  // 批次16：対象状態条件の残り（疲労状態ならデッキの下に戻す）
  if (/回復状態なら重疲労させ、疲労状態ならデッキの下に戻す/.test(B)) {
    const bd16 = actions.find((a) => a.type === 'bottomDeck');
    if (bd16) bd16.exhaustedOnly = true;
  }
  // 批次16：棄卻區符號視為（【K】使用時フィールドにあるものとして扱う）
  m = B.match(/トラッシュにあるこのカードのシンボルは、自分が【([^】]+)】を使用するとき、フィールドにあるものとしても扱う/);
  if (m) {
    const cs16 = actions.find((a) => a.type === 'colorSymbolTreat');
    if (cs16) cs16.trashKeyword = m[1];
    else add('colorSymbolTreat', { trashKeyword: m[1] });
  }
  // 批次16：選択効果（次の効果の内どれか1つ）は自動選択として最初の
  // 選択肢動作だけを残す（全選択肢同時結算の過剰結算を避ける）。
  // 選択肢が後続子條款の型は game.js chooseEffect が先頭子條款を排入。
  if (has('chooseEffect')) {
    const firstOption = actions.find((a) => a.type !== 'chooseEffect');
    if (firstOption) {
      actions.length = 0;
      actions.push(firstOption, { type: 'chooseEffect' });
    }
  }

  // ---- 批次18A：拆句後首句/註記句動作（真結算）----
  if (!has('chooseEffect')) {
    // 開啟牌庫頂（單句型）：peekDeckTop 記錄開啟卡池，供後續條件子條款
    // 以開啟卡規格判定；不入手（入手由條件子條款的 search/draw 結算）。
    if (!has('peekDeckTop') && !has('search')) {
      const openM = B.match(/^(?:〔[^〕]*〕\s*)?(?:お互い、)?(?:自分の|相手の)?デッキを上から(\d+)枚(?:まで|ずつ)?オープン(?:する|できる|していく)。?$/) || B.match(/ことで、(?:自分の|相手の)?デッキを上から(\d+)枚オープンする。?$/)
        || B.match(/^(?:自分の|相手の)?デッキを上から、[^。]*同じ枚数オープンしていく。?$/)
        || B.match(/^(?:自分の|相手の)?デッキの上から(\d+)枚のカードの内容を見ることができる。?$/);
      if (openM) {
        add('peekDeckTop', {
          side: /相手のデッキ/.test(B) ? 'opponent' : 'own',
          count: openM[1] ? Number(openM[1]) : 3,
          openPool: true,
        });
      }
    }
    // 範圍破棄（1～2枚破棄する）：自動策略取上限真破棄
    if (!has('mill')) {
      const rangeM = B.match(/(自分の|相手の)デッキを上から(\d+)～(\d+)枚破棄/);
      if (rangeM) {
        add('mill', {
          side: rangeM[1] === '相手の' ? 'opponent' : 'own',
          count: Number(rangeM[3]),
        });
      }
    }
    // 指定對象（單句型）：記錄本回合指定對象，供「指定した対象」條件判定
    if (!has('designateTarget')
        && /(?:相手の|自分の)?(?:BP\d+以下|コスト\d+以下)?の?(?:相手の|自分の)?(?:スピリット|アルティメット|ネクサス|ブレイヴ)(?:\/アルティメット)?\d*体を指定(?:する|できる)/.test(B.trim())
        || (!has('designateTarget')
          && /^スピリット\d+体を指定する。?$/.test(B.trim()))) {
      add('designateTarget', { side: /自分の/.test(B) ? 'own' : 'opponent' });
    }
    // 入替再發揮註記（この効果は、〜入れ替わったときにも発揮する）：
    // swapWithHand 結算時依此標記觸發同卡主條款（見 game.js）。
    if (!has('retriggerOnSwap')
        && /^この効果は、?[^。]*入れ替わったときにも発揮する。?$/.test(B.trim())) {
      add('retriggerOnSwap', {});
    }
    // 留場魔法（このマジックカードは、〜までフィールドに置いておき）：
    // 結算時移入 mirageZone 持續掃描；無效句破棄自身（negated 判定）。
    if (!has('magicStay')
        && /このマジックカードは、[^。]*フィールドに置いておき/.test(B)) {
      add('magicStay', {});
    }
    if (!has('discardSelf')
        && /^この効果が無効になったとき破棄される。?$/.test(B.trim())) {
      add('discardSelf', { onNegate: true });
    }
    // 核心移動「置き/置ける」形（拆句主效果真結算）
    if (!has('coreRemove')
        && /(?:相手の|フィールドの)[^。]*コア(\d+)個を(?:相手の|自分の)?リザーブに置(?:き|く|ける)/.test(B)) {
      add('coreRemove', {
        side: 'opponent',
        count: Number(B.match(/コア(\d+)個を(?:相手の|自分の)?リザーブに置/)[1]),
        to: 'reserve',
      });
    }
    if (!has('coreToSelf')
        && /この(?:スピリット|ネクサス|アルティメット)に好きなだけ置(?:ける|き|く)/.test(B)) {
      add('coreToSelf', { count: 1, anyAmount: true });
    }
    // 開啟「オープンし、」片段（尾巴拆分主效果）
    if (!has('peekDeckTop') && !has('search')
        && /デッキを上から(\d+)枚オープンし、?$/.test(B.trim())) {
      add('peekDeckTop', {
        side: /相手のデッキ/.test(B) ? 'opponent' : 'own',
        count: Number(B.match(/デッキを上から(\d+)枚オープン/)[1]),
        openPool: true,
      });
    }
    if (!has('peekDeckTop') && !has('search')
        && /デッキを上から、[^。]*につき\d+枚オープンする。?$/.test(B.trim())) {
      add('peekDeckTop', { side: 'own', count: 3, openPool: true });
    }
    // 尾巴破壞（コアN個になったとき/BP0になったとき破壊する）
    if (!has('destroy')) {
      const coreTailM = B.match(/コア(\d+)個になったとき破壊する/);
      if (coreTailM) {
        add('destroy', { side: 'opponent', coreMax: Number(coreTailM[1]), count: 1, targets: 1 });
      } else if (/BP0になったとき破壊する/.test(B)) {
        add('destroy', { side: 'opponent', bpMax: 0, count: 1, targets: 1 });
      }
    }
    // Token 出せる／爆發ただちに発動できる／カードを使えない制限
    if (!has('summonToken')) {
      const tokM = B.match(/トークンの「([^」]+)」(\d+)つまでを出せる/);
      if (tokM) add('summonToken', { name: tokM[1], count: Number(tokM[2]) });
    }
    if (!has('activateOwnBurst') && /バーストカードのとき、ただちに発動できる/.test(B)) {
      add('activateOwnBurst', { openedBurst: true });
    }
    if (!has('playRestriction') && /相手は、[^。]*カードを使えない/.test(B)) {
      add('playRestriction', { target: 'opponent', kind: 'card', types: null, costMax: null, costMin: null, costs: null });
    }
    // 保護色追加（この効果に白/青を追加する）
    if (!has('protection') && /この効果に(?:赤|緑|紫|白|青|黄)(?:\/(?:赤|緑|紫|白|青|黄))*を追加する/.test(B)) {
      add('protection', { side: 'self', colorAdd: true });
    }
    // 生命視為（自分のライフをNとして発揮できる）
    if (!has('lifeTreat') && /自分のライフを\d+として発揮できる/.test(B)) {
      add('lifeTreat', { value: Number(B.match(/自分のライフを(\d+)として/)[1]) });
    }
    // 核心置いて出せる（対象すべてはLv1コストと同じになるように置いて出せる）
    if (!has('deployFree') && /コアを置いて出せる/.test(B)) {
      add('deployFree', { from: 'hand', count: 1, corePlace: true });
    }
    // 魔法/アクセル使用付費變體（破壊/ライフコア/スピリットのコアを
    // 置かなければマジックカード/【アクセル】を使用できない）
    if (!has('magicUsePay')
        && /相手は、[^。]*なければ、マジックカード\/【アクセル】を使用できない/.test(B)) {
      const lifeM = B.match(/ライフのコア(\d+)個を/);
      add('magicUsePay', { count: 1, lifeCores: lifeM ? Number(lifeM[1]) : 0 });
    }
    // 支付不能使用/召喚變體（Nコスト以上支払わなければ使用/召喚できない）
    if (!has('magicUsePay') && /\d+コスト以上支払わなければ使用できない/.test(B)) {
      add('magicUsePay', { count: 1, kind: 'card' });
    }
    if (!has('summonPayLock') && /\d+コスト以上支払わなければ召喚でき/.test(B)) {
      add('summonPayLock', { count: 1 });
    }
    if (!has('magicUsePay') && /\d+コスト以上支払わなければ使えない/.test(B)) {
      add('magicUsePay', { count: 1, kind: 'card' });
    }
    // 批次18A 第三輪：フラッシュ使用付費/再發揮/核心放置封鎖/神託無效等
    if (!has('magicUsePay')
        && /フラッシュタイミングで手札のカードを使用するとき、[^。]*置かなければ使用できない/.test(B)) {
      const lifeM2 = B.match(/ライフのコア(\d+)個を/);
      add('magicUsePay', { count: 1, lifeCores: lifeM2 ? Number(lifeM2[1]) : 0 });
    }
    if (!has('retriggerEffect') && /同じ効果をもう1回発揮する/.test(B)) {
      add('retriggerEffect', {});
    }
    if (!has('corePlaceLock') && /相手は相手の[^。]*トラッシュに置けない/.test(B)) {
      add('corePlaceLock', { target: 'opponent' });
    }
    if (!has('paidAsIf') && /コストをこのネクサスからボイドに支払える/.test(B)) {
      add('paidAsIf', { fromNexus: true });
    }
    if (!has('oracleNegate') && /《神託》は発揮されない/.test(B)) {
      add('oracleNegate', {});
    }
    if (!has('search') && /下のカード\d+枚を手札に加え/.test(B)) {
      add('search', { count: 1, fromUnder: true });
    }
    if (!has('mill')) {
      const millM = B.match(/(相手の|自分の)デッキの上から(\d+)枚を[^。]*トラッシュに置く/);
      if (millM) add('mill', { side: millM[1] === '相手の' ? 'opponent' : 'own', count: Number(millM[2]) });
    }
    if (!has('discardSet') && /セットしている自分のカード\d+枚を破棄できる/.test(B)) {
      add('discardSet', { count: 1 });
    }
    if (!has('flipMarker') && /分身スピリット\d+体を表にし/.test(B)) {
      add('flipMarker', { cloneReveal: true });
    }
    if (!has('coreMoveOwn') && /自分のスピリットのコアを、[^。]*他のスピリット\d+体に好きなだけ置ける/.test(B)) {
      add('coreMoveOwn', { anyAmount: true });
    }
    if (!has('drawBonus')) {
      const dbM = B.match(/ドローするカードを(\d+)枚にする/);
      if (dbM) add('drawBonus', { count: Number(dbM[1]) });
    }
    if (!has('coreBonus')) {
      const cbM = B.match(/置くコアを(\d+)個にする/);
      if (cbM) add('coreBonus', { count: Number(cbM[1]) });
    }
    if (!has('grantQuote') && /という効果を与える/.test(B)) {
      add('grantQuote', {});
    }
    if (!has('revealHand') && /手札すべてを公開する/.test(B)) {
      add('revealHand', { side: 'opponent' });
    }
    if (!has('designatedAttack') && /そのスピリットにアタックできる/.test(B)) {
      add('designatedAttack', {});
    }
    if (!has('effectUsePay')
        && /【神技】を発揮するとき、[^。]*置かなければ発揮できない/.test(B)) {
      add('effectUsePay', { count: 4 });
    }
    // 批次18A 第四輪：拆句後首句/追加句動作補齊
    if (!has('refresh') && /そのスピリットを回復させる/.test(B)) {
      add('refresh', { side: 'own', count: 1 });
    }
    if (!has('bounce') && /ネクサス\d+つを持ち主の手札に戻す/.test(B)) {
      add('bounce', { side: 'opponent', count: 1 });
    }
    if (!has('discardOwnHand') && /自分の手札すべてを破棄できる/.test(B)) {
      add('discardOwnHand', { count: 99, all: true });
    }
    if (!has('discardOwnHand') && /手札\d+枚を同時に破棄する/.test(B)) {
      add('discardOwnHand', { count: 1 });
    }
    if (!has('braveAttach') && /召喚されたスピリットに合体できる/.test(B)) {
      add('braveAttach', {});
    }
    if (!has('refresh') && /回復状態にし、/.test(B)) {
      add('refresh', { side: 'self', count: 1 });
    }
    if (!has('battleCompare') && /BPを比べられる/.test(B)) {
      add('battleCompare', {});
    }
    if (!has('destroy') && /BPが同じか低い対象が破壊され/.test(B)) {
      add('destroy', { side: 'opponent', count: 1, targets: 1 });
    }
    if (!has('activateOwnBurst') && /バースト条件が[^。]*のとき発動させる/.test(B)) {
      add('activateOwnBurst', { openedBurst: true });
    }
    if (!has('discardDownTo') && /破棄する枚数を-\d+枚する/.test(B)) {
      add('discardDownTo', { reduce: 1 });
    }
    if (!has('surviveLock') && /フィールドに残せない/.test(B)) {
      add('surviveLock', {});
    }
    if (!has('enhance') && /その対象を2つにできる/.test(B)) {
      add('enhance', { targetDouble: true });
    }
    if (!has('summonConditionLock') && /効果以外では召喚できない/.test(B)) {
      add('summonConditionLock', {});
    }
    if (!has('retriggerEffect') && /追加で1回発揮できる/.test(B)) {
      add('retriggerEffect', { extra: true });
    }
    if (!has('kourinSourceAdd') && /煌臨元カードが\d+枚になるようにカードを追加できる/.test(B)) {
      add('kourinSourceAdd', { count: 1 });
    }
    if (!has('enhance') && /「BP-効果」を-\d+する/.test(B)) {
      add('enhance', { bpEffectBoost: true });
    }
    if (!has('endTurn') && /そのターンを終了させる/.test(B)) {
      add('endTurn', {});
    }
    if (!has('coreToSelf') && /リザーブの[^。]*このスピリットに置ける/.test(B)) {
      add('coreToSelf', { count: 1 });
    }
    if (!has('paidAsIf') && /をトラッシュに置いたものとして、《煌臨》できる/.test(B)) {
      add('paidAsIf', { kourin: true });
    }
    if (!has('copyEffect') && /効果\d+つを、このスピリットの効果として発揮できる/.test(B)) {
      add('copyEffect', {});
    }
    if (!has('endBattle') && /バトルを終了させ/.test(B)) {
      add('endBattle', {});
    }
    if (!has('copyEffect') && /フラッシュ効果をコストを支払わずに発揮する/.test(B)) {
      add('copyEffect', { flash: true });
    }
    if (!has('sealLock') && /《封印》できない/.test(B)) {
      add('sealLock', {});
    }
    if (!has('activateOwnBurst') && /バースト効果を発揮できる/.test(B)) {
      add('activateOwnBurst', { burstEffect: true });
    }
    if (!has('forcedBlock') && /指定してブロックさせる/.test(B)) {
      add('forcedBlock', {});
    }
    if (!has('paidAsIf') && /軽減をすべて満たしたものとして扱う/.test(B)) {
      add('paidAsIf', { reductionAll: true });
    }
    if (!has('lifeTreat') && /自分のライフを\d+として扱う/.test(B)) {
      add('lifeTreat', { value: Number(B.match(/自分のライフを(\d+)として扱う/)[1]) });
    }
    if (!has('useRestriction') && /しか使えない/.test(B)) {
      add('useRestriction', {});
    }
    if (!has('cloneActivate') && /【分身：\d+】を発揮させる/.test(B)) {
      add('cloneActivate', {});
    }
    if (!has('coreMoveExhaust') && /コアを置かれた相手のスピリットすべては疲労する/.test(B)) {
      add('coreMoveExhaust', {});
    }
    if (!has('enhance') && /破壊できるBPを\+\d+する/.test(B)) {
      add('enhance', { destroyBpBoost: true });
    }
    if (!has('destroy') && /最高Lvとして破壊される/.test(B)) {
      add('destroy', { side: 'self', count: 1, targets: 1 });
    }
    if (!has('lvTreat') && /最低Lvとして扱う/.test(B)) {
      add('lvTreat', { lowest: true });
    }
    if (!has('coreToOwnSpirit') && /デッキの横にあるコア\d+個をボイドか自分のネクサスに置く/.test(B)) {
      add('coreToOwnSpirit', { count: 1 });
    }
    if (!has('copyEffect') && /効果\d+つをコストを支払わずただちに使用できる/.test(B)) {
      add('copyEffect', { freeUse: true });
    }
    if (!has('refresh') && /回復させる。?$/.test(B.trim())) {
      add('refresh', { side: 'own', count: 1 });
    }
  }

  // BP0/核心上限指定破壞規格（それらがBP0なら破壊する／その対象がコア
  // N個以下なら破壊する）：destroy 目標規格真限定，不無條件破壞。
  if (/それら?がBP0なら破壊/.test(B)) {
    const d15 = actions.find((a) => a.type === 'destroy');
    if (d15 && d15.bpMax == null) d15.bpMax = 0;
    else if (!d15) add('destroy', { side: 'opponent', bpMax: 0, count: 99, targets: 99, all: true });
    // 先結算 BP- 再判定 BP0 破壞（動作順序校正）
    const bpIdx = actions.findIndex((a) => a.type === 'bpModify' && a.amount < 0);
    const dIdx = actions.findIndex((a) => a.type === 'destroy' && a.bpMax === 0);
    if (bpIdx !== -1 && dIdx !== -1 && bpIdx > dIdx) {
      const [bpAction] = actions.splice(bpIdx, 1);
      actions.splice(dIdx, 0, bpAction);
    }
  }
  m = B.match(/その対象がコア(\d+)個以下なら、?破壊する/);
  if (m) {
    const d15 = actions.find((a) => a.type === 'destroy');
    if (d15 && d15.coreMax == null) d15.coreMax = Number(m[1]);
    else if (!d15) add('destroy', { side: 'opponent', coreMax: Number(m[1]), count: 1, targets: 1 });
  }
  clause.actions = actions;
  clause.conditionalIgnored = hasUnparsedCondition(body, clause);
  return actions;
}

function hasUnparsedCondition(body, clause = {}) {
  // 可判定條件（引擎有實作）在 game.js 的 conditionMet 處理；
  // 這裡只標記「有條件但不在可判定清單」供覆蓋率統計。
  // 批次7：trigger 事件句本身（このネクサスを配置したとき等）已由觸發
  // 機制判定，先剝掉再看其餘條件，避免把觸發時機誤算成未判定條件。
  let text = body.replace(/^〔[^〕]*〕\s*/, '');
  const triggerPhrase = {
    summon: /^この(?:スピリット|アルティメット|ネクサス|ブレイヴ|カード)(?:が|を)(?:召喚|配置)(?:された|した)とき、?/,
    attack: /^この(?:スピリット|アルティメット)がアタックしたとき、?/,
    block: /^この(?:スピリット|アルティメット)がブロックしたとき、?/,
    attackOrBlock: /^この(?:スピリット|アルティメット)がアタック\/ブロックしたとき、?/,
    destroyed: /^この(?:スピリット|アルティメット|ネクサス)が(?:相手の効果で)?破壊されたとき、?/,
    kourin: /^(?:この(?:スピリット|アルティメット)|自分)が《[^》]*煌臨》したとき、?/,
    attackStepOpp: /^相手のスピリット(?:\/アルティメット)?がアタックしたとき、?/,
  }[clause.trigger];
  if (triggerPhrase) text = text.replace(triggerPhrase, '');
  // 批次18A：引用賦予效果（“…”を持つ/を与える）的內部條件由賦予結算
  // 路徑處理，外層條款不以引用內條件閘門；括號定義/註記同理剝除。
  if ((clause.actions || []).some((a) => a.type === 'grantQuote')) {
    text = text.replace(/“[^”]*”/g, '引用効果');
  }
  const stripped = text
    .replace(/（Ｕトリガー：[^）]*）/g, '')
    .replace(/\(Ｕトリガー：[^)]*\)/g, '')
    .replace(/（そのスピリットは、[^）]*戻るとき破棄される）/g, '')
    .replace(/\(ネクサスを指定したとき、[^)]*\)/g, '')
    .replace(/（この効果は重複しない）/g, '')
    .replace(/このターンの間|このバトルの間|その後|そうしたとき|可能なら|このとき|フィールドにいる間|BP0になったとき|この効果で破壊したとき|異なる|なければならない|ならない|ならず/g, '')
    // 批次16：非條件閘門句（許可/靜態封鎖/対象状態/同値破壊/分離核心
    // 移動註記/使用限定），已由對應引擎路徑真執行，剝除後其餘條件照常判定
    .replace(/手札にあるときと同様に使用できる/g, '')
    .replace(/（分身スピリットは[^）]*）/g, '')
    .replace(/コストを支払わずにミラージュカードをセットするとき、そのカードの本来のコストを支払わなければセットできない/g, '')
    .replace(/\d+コスト余分に支払わなければ|コストを支払わなければ|そのカードのコストを支払わなければ発動できない/g, '')
    .replace(/自分の手札にあるスピリットカード\d+枚をゲームから除外しなければ召喚できない/g, '')
    .replace(/自分のスピリットが0体で自分のトラッシュにスピリットカードが0枚のときしか使えない/g, '')
    .replace(/ただし、分離するときのコアの移動は[^。]*。/g, '')
    .replace(/(?:Lv|BP)が同じとき、お互いのスピリットが破壊される。/g, '')
    .replace(/回復状態なら、?疲労させ、疲労状態なら、?重疲労させる/g, '')
    .replace(/回復状態なら重疲労させ、疲労状態ならデッキの下に戻す/g, '')
    // 批次18：非條件閘門句（〜ときを含め／効果名引用「〜したとき」効果／
    // この効果で、），剝除後其餘條件照常判定
    .replace(/(?:出す|配置する|召喚する|使用する)ときを含め/g, '')
    .replace(/「[^」]*(?:とき|なら)[^」]*」効果/g, '効果')
    .replace(/この効果で、/g, '')
    .replace(/【契約煌臨元】\/【スピリット】/g, '')
    .replace(/「[^」]*」/g, '「X」');
  // 批次11：ならない/ならず 含「なら」子字串，核心下限等條款被誤判部分解析。
  // 批次7：なければ（不含「なら」子字串）與ある間也是條件，舊偵測漏掉
  if (!/なら|なければ|とき|場合|している間|いる間|ある間|あれば|いれば/.test(stripped)) return false;
  const known = [
    /疲労状態の自分の.+スピリットがいるなら/,
    /自分の.+スピリットがいるなら/,
    /BP\d+以上なら/,
    /BP\d+以下なら/,
    /ライフが\d+以下/,
    /ライフが\d+以上/,
    /ブロックされているなら/,
    /ブロックされたとき/,
    /アタック中/,
    /ライフを減らしたとき/,
    /BPを比べ相手のスピリットだけを破壊したとき/,
    /相手のスピリットがアタックしたとき/,
    /Uトリガーがヒットしたとき|Ｕトリガーがヒットしたとき/,
    /バーストをセットしている/,
    /自分のスピリットが\d+体以上/,
    /相手のスピリットが\d+体以上/,
    /カウント\d+以上/,
    /トラッシュに.+\d+枚以上/,
    /手札が\d+枚以上/,
    /リザーブのコアが\d+個以上/,
    /疲労状態の相手のスピリットがいるなら/,
    /回復状態の自分のスピリットがいるなら/,
    /合体しているなら|合体中/,
    /自分のライフが減ったとき/,
    /カウント\d+以下/,
    /系統[:：「][^」]+」を持つ自分のスピリットがアタックしたとき/,
    /系統[:：「][^」]+」を持つ自分のスピリットがアタックしている間/,
    /本来のコストが\d+以上の自分の[赤緑紫白青黄]+\d色のスピリットがアタックしている間/,
    /スピリットの数を数えるとき/,
    /自分が《[^》]*煌臨》でカード名[:：]「[^」]+」を重ねるとき/,
    /自分の「[^」]+」があるとき/,
    /自分の「[^」]+」がいる/,
    /フィールドを離れるとき/,
    /スピリット状態のとき/,
    /合体しているとき|合体している間/,
    /セットしているとき|セットしている間/,
    /最初のアタックのとき/,
    /マジックカードを使用したとき/,
    /相手のライフが減ったとき/,
    /自分のスピリットがアタックしたとき/,
    /召喚するとき/,
    /トラッシュに[^。]{0,30}があるとき/,
    /手札に[^。]{0,30}があるとき/,
    /BP\d+以上の自分のスピリットがいるなら/,
    /系統[:：「][^」]+」を持つ自分のスピリットがいるなら/,
    /\d+回以上アタックしていたなら/,
    /回復状態の相手のスピリットが\d+体以下なら/,
    /このスピリットが疲労状態なら/,
    /自分のネクサスすべてが系統[:：「][^」]+」を持つなら/,
    /破壊されていたなら|破壊していたなら/,
    /継召して召喚していたなら/,
    // ---- 批次5 條件真判定 ----
    /このバトルが終了したとき|バトル終了時/,
    /BPを比べ相手のスピリット\/アルティメットだけを破壊したとき|BPを比べ相手のスピリットだけ破壊したとき/,
    /（ソウルコア）が置かれている(?:間|とき)/,
    /セットしているこのカードは、相手によって破棄されたとき/,
    /カウントが増えたとき\d+以上なら/,
    /手札が\d+枚以下/,
    /すべてが系統[:：]?「[^」]+」を持つ(?:なら|とき)/,
    /系統[:：]?「[^」]+」を持つ自分のスピリット(?:\/アルティメット)?が(?:召喚された|破壊された|アタックした|重疲労した)とき/,
    /自分の(?:赤|緑|紫|白|青|黄)のスピリットが破壊されたとき/,
    /カード名に「[^」]+」を含む自分のスピリットがアタック(?:している間|したとき)/,
    /自分の「[^」]+」(?:\/「[^」]+」)?がアタックしたとき/,
    /合体(?:している)?(?:スピリット|アルティメット)がアタックしたとき/,
    /相手のスピリットが疲労したとき/,
    /ライフが減っていなかったとき/,
    /バーストをセットしていないとき/,
    /自分のアルティメットがいる(?:間|とき)/,
    /Ｕトリガーがガードされたとき|Uトリガーがガードされたとき/,
    /《煌臨》でカードを重ねるとき/,
    /BP\d+以上のとき/,
    /(?:赤|緑|紫|白|青|黄)シンボルが\d+つ以上あるなら/,
    /(?:自分の|相手の)スピリットが\d+体以下/,
    /(?:自分の|相手の)[^。]{0,20}ネクサスがあるとき/,
    /合体していない(?:とき|間)/,
    /このスピリットが回復状態(?:のとき|なら)/,
    /スピリット[^。]{0,25}召喚(?:された|した)とき/,
    /相手が[^。]{0,40}召喚したとき/,
    /フィールドにあるとき/,
    /この効果で(?:スピリットを)?破壊したとき/,
    /【[^】]+】を持つ自分のスピリットが(?:いるなら|アタックしたとき|召喚されたとき)/,
    /(?:相手の効果で(?:相手の)?手札が増えたとき|相手の手札が増えたとき|自分の手札が増えたとき|効果で自分の手札が増えたとき)/,
    /相手が[^。]{0,15}ドローしたとき/,
    /相手のライフが\d+以下|相手のライフが\d+以上/,
    /相手の手札が\d+枚(?:以上|以下)/,
    /召喚\/煌臨したとき/,
    /このスピリットにが置かれている(?:とき|間)/,
    /それがBP0なら/,
    /相手の効果で自分のライフが減るとき/,
    /系統[:：]?「[^」]+」(?:\/「[^」]+」|と「[^」]+」)を持つ自分のスピリットがアタックしている間/,
    /コスト[\d\/]+の自分のスピリットが破壊されたとき/,
    /相手のスピリットを破壊したとき/,
    /自分のスピリットが破壊されたとき/,
    /系統[:：]?「[^」]+」を持つ自分のスピリットが相手によって破壊されたとき/,
    /相手のスピリット\/アルティメットがアタックしたとき/,
    /そのカードが系統[:：]?「[^」]+」を持つ(?:コスト[\d\/]+のスピリットカードの)?とき/,
    /煌臨元になるとき条件を無視できる/,
    /召喚条件を無視する/,
    /この効果でスピリットが消滅したとき/,
    // ---- 批次8 條件真判定（game.js _conditionMet 同步實作）----
    /同じカード名の自分の創界神ネクサスがなければ/,
    /(?:自分|相手)のアタックステップなら|アタックステップなら|メインステップなら|バトル中なら/,
    /ミラージュをセットしていないとき/,
    /トラッシュに(?:ある)?系統[:：]?「[^」]+」を持つ[^。]{0,25}がある(?:間|とき)/,
    /自分のシンボルが\d+色以上あるとき/,
    /(?:自分の|相手の)?デッキが\d+枚(?:以下|以上)のとき/,
    /自分の「[^」]+」が\d+体以上いる(?:とき|なら)/,
    /ネクサスが「[^」]+」だけのとき/,
    /カウントエリアにがあるとき/,
    /《煌臨》していたとき/,
    /効果で召喚していたとき/,
    /相手の効果で破壊されたとき/,
    /相手によって(?:自分の)?フィールドを離れるとき/,
    /このカードがトラッシュにある間/,
    /フィールドに置かれている間|フィールドにある間/,
    // ---- 批次11 條件真判定（game.js _conditionMet 同步實作）----
    /シンボルがあればだけで使用できる/, // ソウルマジック使用條件（soulMagic 動作判定）
    /BPを比べ[^。]{0,35}破壊されたとき/, // battleOnly 留場/回手（_trySurvive/_destroy 判定）
    /自分の(?:赤|緑|紫|白|青|黄)?の?ネクサスが(?:\d+つ以上)?あるなら/,
    /トラッシュにEXシンボルがないなら/,
    /トラッシュのカードすべてが(?:赤|緑|紫|白|青|黄)なら/,
    /自分のフィールドにカード名[:：]?「[^」]+」がある間/,
    /自分の(?:赤|緑|紫|白|青|黄)のスピリットが\d+体以上/,
    /ライフが相手より(?:少ない|多い)/,
    /置かなければ(?:ブロック|アタック)できない/,
    /BPを比べるとき/,
    /でしか使えない/,
    // ---- 批次12 條件真判定（game.js _conditionMet 同步實作）----
    /相手のライフが減っていなかったなら/,
    /マジックカードを使用していたなら/,
    /【[^】]+】を持つ自分のスピリットが(?:アタック|ブロック)しているなら/,
    /それがコスト\d+なら/,
    /それが【[^】]+】を持つなら/,
    /それが(?:赤|緑|紫|白|青|黄)のマジックカードなら/,
    /ブロック時効果を持つ自分のスピリットがいるなら/,
    // ---- 批次9 條件真判定（game.js _conditionMet 同步實作）----
    // 前段效果結果（延遲判定：本回合事件計數）
    /この効果で[^。]{0,40}(?:破棄したとき|消滅したとき|手札に加えたとき|ブレイヴが召喚されたとき|戻したとき|回復したとき|召喚したとき|破壊したとき|コアを(?:\d+個以上|\d*個)?置いたとき|バーストをセットしたとき)/,
    /(?:^|、)(?:破壊したとき|消滅したとき|破棄したとき|戻したとき|破壊できなかったとき|戻せなかったとき|重疲労したとき|疲労させたとき)、/,
    /バーストをセットしたとき/,
    // 開啟/命中卡判定（最後開啟卡/牌庫頂/U觸發棄牌）
    /^(?:〔[^〕]*〕\s*)?(?:さらに、|その後、)?(?:それが|そのカードが)[^。]{0,60}(?:とき|なら)、/,
    /ヒットしたカードが[^。]{0,30}なら/,
    /そのカードのコストが[^。]{0,25}(?:以下なら|奇数のとき|偶数のとき)/,
    /^(?:〔[^〕]*〕\s*)?(?:奇数|偶数)のとき、/,
    /クリティカルヒット：/,
    // 連鎖/色符號存在（雙色任一）
    /自分の(?:赤|緑|紫|白|青|黄)(?:\/(?:赤|緑|紫|白|青|黄))?シンボルがあるとき/,
    /自分のフィールドに、?[^。]{0,20}(?:赤|緑|紫|白|青|黄)の?シンボルがあるとき/,
    /自分の神シンボルがあるとき/,
    // 解封（系統+費用召喚/Flash效果發揮）
    /解封条件を満たしたとき/,
    // 未被攔截（declareBlock 時判定）
    /ブロックされなかったとき/,
    // 關鍵字召喚（效果召喚旗標）
    /【[^】]+】(?:\/【[^】]+】)?で召喚(?:されたとき|していた(?:なら|とき))/,
    // 除外替代（exile 路徑處理）
    /除外されるとき/,
    // 手元存在（手牌近似）
    /手元にある間/,
    // 顏色/系統攻擊事件
    /自分の(?:赤|緑|紫|白|青|黄)のスピリットがアタックしたとき/,
    /系統[:：]?「[^」]+」(?:\/「[^」]+」|と「[^」]+」)*を持つ自分の(?:赤|緑|紫|白|青|黄)のスピリットがアタックしたとき/,
    /カード名に「[^」]+」を含む自分のスピリットがアタックしているとき/,
    /【[^】]+】を持つ自分のスピリットがアタックしている間/,
    /【[^】]+】の自分のスピリットがいるとき/,
    // 具名召喚/攻擊（正規化後形）
    /自分の「[^」]+」(?:\/「[^」]+」)*が召喚されたとき/,
    /自分の「[^」]+」(?:\/「[^」]+」)*がアタックしたとき/,
    // 自分煌臨事件
    /自分が《[^》]*煌臨》したとき/,
    // Brave 煌臨合體（kourinPlace 處理）
    /このブレイヴに《[^》]*煌臨》したとき/,
    // 本回合最初攻擊/攔截
    /最初のアタック\/ブロックなら/,
    /ターンの\d+回目以降のアタックなら/,
    // 顏色精靈存在
    /自分の(?:赤|緑|紫|白|青|黄)のスピリットが(?:いる間|いるとき|1体以上)/,
    /自分の(?:赤|緑|紫|白|青|黄)の契約スピリットがいる間/,
    /契約スピリットがいる間/,
    // 疲勞事件（本回合疲勞計數/疲勞狀態）
    /自分のスピリットが疲労したとき/,
    /このスピリットが[^。]{0,25}疲労したとき/,
    /重疲労したとき/,
    // ---- 批次10 條件真判定（game.js _conditionMet 同步實作）----
    // 前段效果結果延遲判定擴充（そうしたとき/なら、戻したなら、手札に加えたとき等）
    /(?:^|、|。)(?:さらに、|その後、)?(?:そうしたとき|そうしたなら|戻したなら|手札に加えたとき|コアを置いたとき|破棄できなかったとき)、/,
    /[^。]{0,25}を戻したなら、/,
    /この効果で[^。]{0,45}(?:できなかったとき|されたとき|疲労したとき|消滅\/破壊したとき)/,
    // 存在條件擴充（系統多重/卡名包含/契約/神話Brave/場上關鍵字魔法/符號體）
    /系統[:：]?「[^」]+」(?:\/「[^」]+」|と「[^」]+」)*を持つ自分の(?:スピリット|アルティメット|契約スピリット|スピリット\/ネクサス)(?:がいる(?:とき|間|なら)|があるなら)/,
    /魂状態\/煌臨元を含む系統[:：]?「[^」]+」を持つ自分の契約スピリットがいる(?:とき|間)/,
    /カード名に「[^」]+」(?:\/「[^」]+」)*を含む自分のスピリットがいる(?:とき|間)/,
    /このスピリット以外の系統[:：]?「[^」]+」を持つ自分のスピリット\/ネクサスがあるなら/,
    /自分の(?:赤|緑|紫|白|青|黄)\d色の神話ブレイヴがあるとき|自分の神話ブレイヴがあるとき/,
    /(?:自分か相手の|自分の|相手の)アルティメットがいる(?:間|とき)/,
    /自分のフィールドに【[^】]+】を持つ[^。]{0,25}が\d+枚以上あるとき/,
    /フィールドにシンボル\d+つ以上のスピリットがいるとき/,
    /自分のトラッシュに「[^」]+」が\d+枚以上ある間/,
    /自分の(?:フィールド|トラッシュ)が【(?:赤|緑|紫|白|青|黄)シンボルのみ＆\d+つ以上】のとき/,
    /自分のフィールドに系統[:：]?「[^」]+」を持つスピリットが\d+体以上いる(?:間|とき)/,
    /自分のフィールドに系統[:：]?「[^」]+」を持つスピリット\/アルティメットしかいないとき/,
    // 回合/計數/設置/手牌合計/自身卡名
    /(?:自分の|相手の)ターンなら/,
    /自分のカウント\d+\/\d+のとき/,
    /(?:相手の|自分の)バーストがセットされているとき/,
    /(?:自分の|相手の)手札\/手元(?:にあるカード)?の?合計枚数が相手と同じか(?:少ない|多い)とき/,
    /相手の手札\/手元のカードが合計\d+枚以上のとき/,
    /このスピリットが「[^」]+」なら/,
    /(?:自分の)?(?:赤|緑|紫|白|青|黄)のミラージュをセットしていれば|ミラージュをセットしていれば/,
    /自分の「[^」]+」があるとき/,
    // 召喚來源/方式（summonedFrom/summonedStep/paidFullCost 旗標）
    /(?:デッキ|手元|トラッシュ)から召喚(?:したとき|していたとき)/,
    /手札から配置したとき/,
    /本来のコストを支払って召喚(?:したとき|されたとき|され)/,
    /バースト効果で召喚されたとき/,
    /『お互いのアタックステップ』で召喚されたとき/,
    /トラッシュから使用していたとき/,
    /(?:手札にある)?このカードを使用するとき/,
    // 事件條件（本回合事件計數/事件卡）
    /(?:系統[:：]?「[^」]+」を持つ)?自分の(?:アルティメット|ブレイヴ)が召喚されたとき/,
    /自分のネクサスが配置されたとき/,
    /(?:自分の|相手の)アルティメットがアタックしたとき/,
    /相手のスピリットが消滅したとき/,
    /(?:自分の[^。]{0,30})?消滅\/破壊されたとき/,
    /相手によって破壊されたとき/,
    /(?:自分の)?ライフが増えたとき/,
    /(?:自分か相手の|相手の|自分の)ライフが減(?:ったとき|るとき)/,
    /相手の「デッキ破棄効果」が発揮するとき/,
    /カウントが増えたとき/,
    /(?:自分の|相手の)?スピリットが(?:効果で)?回復したとき|アタックしたスピリット\/アルティメットが効果で回復したとき/,
    /(?:相手のスピリット\/アルティメット|自分の「[^」]+」)が[^。]{0,20}疲労したとき/,
    /オープンされたとき/,
    /手元に置かれたとき|手元にカードが置かれたとき/,
    /(?:ミラージュ|バースト)をセットしたとき/,
    /(?:相手のスピリット|対象と|このスピリットが[^。]{0,20})合体したとき/,
    /【[^】]+】を発揮したとき/,
    /召喚を\d+回以上していたとき/,
    /(?:自分の「[^」]+」|自分のスピリット)がアタックしていたとき/,
    /自分が系統[:：]?「[^」]+」を持つ[^。]{0,35}を(?:召喚|配置)するとき/,
    /自分がアルティメットカードを召喚するとき/,
    // 付費限制（canCombat/_payCombatCost 真支付，條件即支付本身）
    /(?:破棄しなければ|疲労させなければ|破壊しなければ)(?:ブロック|アタック)できない/,
    /指定する時、\d+コスト支払わなければ指定できない/,
    /フラッシュ効果を使うとき、?\d+コスト余分に支払わなければ使えない/,
    // ---- 批次10b 條件真判定 ----
    /内容を見て、[^。]{0,35}のとき、そのバーストを破棄/,
    /この効果で[^。]{0,40}(?:戻せなかったとき|破棄できなかったとき)/,
    /自分が系統[:：]?「[^」]+」を持つ[^。]{0,40}を(?:召喚\/配置\/使用|召喚\/配置|召喚|配置|使用)するとき/,
    /自分のフィールドに(?:赤|緑|紫|白|青|黄)のスピリットがいるとき/,
    /自分の「[^」]+」(?:と「[^」]+」|\/「[^」]+」)+がいる(?:とき|間)/,
    /自分の「[^」]+」(?:\/「[^」]+」)+がアタックしている間/,
    /このスピリットのコアが\d+個以上のとき/,
    /このスピリットの煌臨元に「[^」]+」があるとき/,
    /(?:相手の|自分の)?トラッシュが\d+枚以上あるとき/,
    /自分の手札が\d+枚のとき/,
    /相手のスピリットが破壊されたとき/,
    /^効果で召喚されたとき/,
    /トラッシュにある間/,
    /^このとき、/,
    /ライフが減っていたなら/,
    /バトル解決時[^。]{0,60}(?:BP\d+以下のとき|Lvが[^。]{0,30}以上のとき)/,
    /系統[:：]?「[^」]+」を持つコスト\d+以上の自分のスピリットがアタックしている間/,
    /カード名に「[^」]+」を含むカードを《[^》]*煌臨》するとき/,
    /《煌臨》で系統[:：]?「[^」]+」を持つカードを重ねるとき/,
    /(?:自分の「[^」]+」が|このスピリットに「[^」]+」(?:\/「[^」]+」)*を)《契約煌臨》(?:したとき|するとき)/,
    /【[^】]+】で入れ替えるとき/,
    /《神託》か効果でボイドからコアが増えたとき/,
    /自分のネクサスが、?[^。]{0,35}効果で破壊されたとき/,
    /バースト効果を持つカードが破棄されたとき|バーストカードが破棄されたとき/,
    /この効果でそのスピリットのコアが0個になったとき/,
    /バトルしている相手のスピリットを消滅\/破壊したとき/,
    /《零転醒：自分のカウント\d+/,
    /このスピリットを【[^】]+】で並べたとき/,
    /自分のデッキの表向きのこのカードをドローするとき/,
    /自分が《封印》したとき/,
    /《顕現》していたとき/,
    /この効果で系統[:：]?「[^」]+」(?:\/「[^」]+」|と「[^」]+」)*を持つカードを置いたとき/,
    /手札にあるこのカードは、[^。]{0,70}効果で破棄されるとき/,
    /(?:このカード|このスピリットカード)が相手の「[^」]+」で破棄されたとき/,
    /相手のＵトリガー\/「[^」]+」によって自分のデッキからトラッシュに置かれたとき/,
    /自分の(?:赤|緑|紫|白|青|黄)のミラージュ効果でトラッシュに置かれたとき/,
    /カード名に「[^」]+」を含む自分のスピリットがいれば/,
    /手元に置き、置いたとき/,
    /相手の効果が発揮したとき/,
    /相手の効果で手札かデッキに戻るとき/,
    /自分のネクサスすべてが(?:赤|緑|紫|白|青|黄)なら/,
    /自分がカード名に「[^」]+」を含むネクサスカードを配置するとき/,
    /セットしているこのカードは、自分で破棄するとき/,
    /このスピリットは、カード名に「[^」]+」を含むコスト\d+以下のカードの煌臨元になるとき/,
    /自分のフィールドに【[^】]+】を持つマジックカードがある間/,
    // ---- 批次15 條件真判定（game.js _conditionMet 同步實作）----
    // 計數區魂核心（（ソウルコア）明示/圖示剝除形）
    /カウントエリアに（ソウルコア）があるとき|カウントエリアにがあれば/,
    // 被指定（【K】の対象になったとき/相手の効果の対象になるとき）
    /(?:このスピリット|自分のスピリット|自分の創界神ネクサス|系統[:：]?「[^」]+」を持つ自分のスピリット|自分のスピリットの「[^」]+」|カード名に「[^」]+」を含む自分のスピリット|自分の「[^」]+」)[^。]{0,35}対象に(?:なったとき|なるとき)/,
    // 據點/自身被破壞、生命被減
    /自分のネクサスが破壊されたとき/,
    /(?:相手によってこのスピリットが破壊されたとき|このスピリットが相手の(?:スピリット|アルティメット|ネクサス|マジック)の効果で破壊されたとき)/,
    /(?:相手のスピリットによって|相手によって)自分のライフが減らされたとき/,
    // 煌臨事件（系統/具名/自身/對手，含召喚/《煌臨》複合）
    /(?:系統[:：]?「[^」]+」(?:\/「[^」]+」)*を持つ)?(?:コスト\d+以上の)?自分の(?:スピリット|アルティメット)が《[^》]*煌臨》したとき/,
    /自分の「[^」]+」(?:\/「[^」]+」|か、?コスト\d+以上の自分のスピリット)?が《[^》]*煌臨》したとき/,
    /(?:自分の「[^」]+」(?:\/「[^」]+」)*|系統[:：]?「[^」]+」(?:\/「[^」]+」)*を持つ自分のスピリット|コスト\d+以上の自分の「[^」]+」|自分のスピリット)を召喚\/《[^》]*煌臨》したとき/,
    /このスピリットに《[^》]*煌臨》したとき/,
    /相手の(?:スピリット|アルティメット)(?:\/アルティメット)?が《[^》]*煌臨》したとき/,
    /自分の「[^」]+」が《顕現》したとき/,
    // 棄卻/手牌召喚條件事件（具名/系統破壞、具名入棄卻、異魔神召喚、據點配置）
    /(?:コスト\d+以上の)?自分の「[^」]+」が破壊されたとき/,
    /系統[:：]?「[^」]+」(?:\/「[^」]+」)*を持つ自分の「[^」]+」が破壊されたとき/,
    /「[^」]+」が自分のトラッシュに置かれたとき/,
    /自分の異魔神ブレイヴが召喚されたとき/,
    /自分の(?:赤|緑|紫|白|青|黄)の[^。]{0,15}ネクサスが配置されたとき/,
    /自分のカウントが減ったとき\d+以上なら/,
    /自分の「[^」]+」のコアが減ったとき|自分の創界神ネクサスの「[^」]+」のコアが減ったとき/,
    /魂状態になったとき/,
    // BP0/核心上限指定破壞（自帶 BP- 條款或場上已有 BP0 時判定）
    /それら?がBP0なら破壊|BP0になったスピリットを破壊/,
    /その対象がコア\d+個以下なら、?破壊/,
    // 符號色數（連鎖條件）
    /自分のシンボルが\d+色あれば|条件《シンボル\d+色》|シンボル\d+色あれば/,
    // 自身 Lv/手牌比較/攻擊中/戰鬥中/關鍵字場上
    /このスピリットがLv\dのとき/,
    /自分の手札の枚数が相手より少ないとき/,
    /(?:自分のスピリット|系統[:：]?「[^」]+」(?:\/「[^」]+」|と「[^」]+」)*を持つ自分のスピリット|自分の(?:赤|緑|紫|白|青|黄)(?:\/(?:赤|緑|紫|白|青|黄))?のスピリット|コスト\d+以上の自分のスピリット|Lv\dの自分の[^。]{0,20}スピリット|自分の「[^」]+」と「[^」]+」が同時に|このスピリットか、?《[^》]+》を持つ自分のスピリット)がアタックしている間/,
    /(?:カード名に「[^」]+」を含む自分の(?:スピリット|アルティメット)|系統[:：]?「[^」]+」(?:\/「[^」]+」)*を持つ(?:コスト\d+以下の)?自分の(?:スピリット|アルティメット)(?:\/アルティメット)?|自分の\[[^\]]+\]|このスピリット)がバトルしている間/,
    /相手のアルティメットとバトルしている間/,
    /自分のフィールドに【[^】]+】を持つスピリットがいる間/,
    /この効果で消滅しなかったとき/,
    /この効果で入れ替えたとき/,
    /このスピリットはアタックできるとき/,
    // 開啟/破棄卡判定擴充
    /そのカードが系統[:：]?「[^」]+」を持つスピリットカードのとき/,
    /破棄したカードがスピリットカードのとき/,
    /そのカードすべてが系統[:：]?「[^」]+」(?:\/「[^」]+」)*を持つとき/,
    /そのカードがスピリットカードのとき/,
    // 系統召喚/配置事件、魔法/關鍵字使用事件
    /(?:このネクサス以外の)?系統[:：]?「[^」]+」を持つ自分の(?:スピリット\/ネクサス|スピリット|カード)が召喚\/配置されたとき/,
    /相手がマジックカード\/【[^】]+】を使用したとき|自分が【[^】]+】を使用したとき|相手は、マジックカード\/【[^】]+】を使用するとき/,
    // 牌庫破棄事件/核心放置/爆發條件/攻擊回數
    /(?:自分のデッキが破棄されたとき|相手のデッキを破棄したとき|相手のデッキからスピリットカードが破棄されたとき|自分のデッキが\d+度に\d+枚以上破棄されたとき)/,
    /(?:自分の効果でこのスピリットにコアが置かれたとき|このスピリット上に、?[^。]{0,30}コアが置かれるとき)/,
    /トラッシュにあるこのカードがバースト条件を満たしたとき/,
    /自分がターンの\d+回目以降のアタックをしたとき/,
    /トラッシュ\/煌臨元を含む自分の「[^」]+」が\d+つ以上あるとき/,
    /系統[:：]?「[^」]+」を持つ自分のスピリットが、?ターンの最初にアタックしたとき/,
    /相手によって破壊されていたとき/,
    /この効果で\d+枚以上除外したとき/,
    /アタックするとき相手のスピリット\d+体を指定し/,
    /ターンの最初にアタックするとき/,
    // 付費攻防擴充（核心/手牌/疲勞支付，combatPayRestriction 真支付）
    /(?:コア\d+個をトラッシュに置かなければ|手札\d+枚を破棄しなければ|スピリット\d+体を疲労させなければ)(?:アタック|ブロック|アタック\/ブロック)できない/,
    // そうしたとき複合條件（しなければ召喚/配置：召喚事件判定；
    // stripped 已剝除そうしたとき，故只比對後段）
    /召喚\/配置しなければ/,
    // ---- 批次16 條件真判定（game.js _conditionMet 同步實作）----
    // 消滅事件
    /(?:自分の[^。]{0,20}スピリットが[^。]{0,20}消滅したとき|相手のスピリットが消滅していたなら|^消滅したなら)/,
    // 關鍵字破棄 EX 符號
    /自分の【[^】]+】でEXシンボルを持つカードを破棄したとき/,
    // 魔法/關鍵字使用事件
    /【[^】]+】でこのカードを使用していたなら/,
    /自分が[^。]{0,40}マジックカード[^。]{0,20}使用したとき/,
    /(?:相手が[^。]{0,30}マジック[^。]{0,20}使用(?:したとき|するとき)|相手はマジックの効果を使うとき|自分がマジックカードを使用するとき|自分が【[^】]+】を使用するとき)/,
    // 攻擊/攔截事件（系統/色/關鍵字/具名）
    /(?:系統[:：]?「[^」]+」(?:\/「[^」]+」)*を持つ自分の(?:スピリット|アルティメット)|自分の(?:赤|緑|紫|白|青|黄)のスピリット|【[^】]+】を持つ自分のスピリット|自分の「[^」]+」(?:\/「[^」]+」)*)が(?:アタック\/ブロックしたとき|アタックしたとき|ブロックしたとき)/,
    // 破壞費用棄卻召喚
    /自分のコスト[\d\/]+のスピリットが破壊されたとき/,
    // 煌臨疊放事件/條件變更
    /《[^》]*煌臨》で[^。]{0,50}重ねるとき/,
    // 被破棄/牌庫破棄事件
    /(?:このカード|このスピリットカード|このマジックカード)が[^。]{0,60}(?:破棄されるとき|破棄されたとき|トラッシュに置かれたとき)/,
    /自分のデッキが破棄されるとき/,
    // 抽牌後
    /(?:この効果でドローしたとき|自分がドローしたとき)/,
    // 手牌爆發條件
    /自分の手札にある(?:赤|緑|紫|白|青|黄)(?:\/(?:赤|緑|紫|白|青|黄))?のカードがバースト条件を満たしたとき/,
    // 魂核心位置
    /(?:ソウルコアが自分のリザーブにある間|自分のリザーブにソウルコアがある(?:間|とき)|自分のフィールドにソウルコアがあるとき|自分のソウルコアが除外されているとき|相手の[^。]{0,8}がリザーブにないとき)/,
    // 計數奇數/除外數
    /(?:自分のカウントが奇数か\d+以上|除外された相手のカードが\d+枚以上あるとき)/,
    // 契約精靈/具名存在
    /契約スピリットがい(?:るとき|れば)/,
    /(?:魂状態\/煌臨元|トラッシュ\/煌臨元|煌臨元)を含む自分の「[^」]+」が\d+つ以上ある(?:間|とき)/,
    /(?:魂状態\/煌臨元|煌臨元)を含む自分の「[^」]+」がい(?:れば|るとき)/,
    /自分のスピリットの「[^」]+」(?:\/「[^」]+」)+がいる/,
    // 創界神據點核心
    /自分の(?:(?:赤|緑|紫|白|青|黄)\d?色の)?創界神ネクサス\d*つ?にコアが\d+個以上置かれている間/,
    // 符號/色計數與存在
    /(?:自分の(?:赤|緑|紫|白|青|黄)のシンボルが\d+個以上あるとき|自分のフィールドに(?:赤|緑|紫|白|青|黄)のスピリットとネクサスが合計\d+つ以上あるとき|自分の(?:赤|緑|紫|白|青|黄)のアルティメットがいるとき|自分の(?:赤|緑|紫|白|青|黄)\d色のスピリットが\d+体以上いるとき)/,
    /(?:自分のフィールドに(?:赤|緑|紫|白|青|黄)(?:\/神)?シンボルしか(?:なければ|ないとき)|自分のフィールドに(?:赤|緑|紫|白|青|黄)のスピリット\/ネクサスしかないとき)/,
    // 棄卻/場上計數
    /(?:相手のトラッシュが\d+枚以上ある間|自分のトラッシュのコアが\d+個以上のとき|自分のフィールドにネクサスが\d+つだけある間|相手のフィールドにスピリット\/ネクサスの色が\d+色以上のとき|自分のフィールドに合体スピリットがいる間|合体スピリットがいる|自分のスピリット\/アルティメットのコスト合計が\d+以上のとき|カード名に「[^」]+」と入っている自分のネクサスが\d+種類あるとき)/,
    // 一般存在（系統/色/關鍵字/具名）
    /(?:自分の|相手の)[^。]{0,50}(?:スピリット|アルティメット|ネクサス|ブレイヴ)が(?:いるとき|いる間|いれば)/,
    // 召喚/配置/破壞/疲勞/合體/回復事件
    /自分の[^。]{0,50}(?:スピリット|アルティメット|ブレイヴ|ネクサス|カード)が(?:召喚された|配置された)とき/,
    /自分の[^。]{0,50}(?:スピリット|アルティメット|ネクサス)が破壊されたとき/,
    /(?:自分の|相手の)[^。]{0,50}(?:スピリット|ネクサス)が(?:疲労した|重疲労した)とき/,
    /(?:相手のスピリット(?:\/アルティメット)?が合体したとき|自分のスピリットが合体したとき)/,
    /(?:相手の[^。]{0,30}スピリットが(?:効果で)?回復(?:したとき|するとき)|自分のスピリットが回復したとき)/,
    // 守護/戰鬥破壞變體
    /(?:ガードしたとき|BPが同じか低いスピリットが破壊され、相手のスピリットだけを破壊したとき|BPを比べ相手のアルティメットだけを破壊したとき)/,
    // 開啟卡判定
    /(?:そのカードが(?:赤|緑|紫|白|青|黄)のスピリットカードのとき|そのカードが【[^】]+】を持つコスト\d+以下のスピリットカードのとき|そのカードがマジックカードのとき)/,
    // 破棄卡種類/費用
    /(?:(?:ネクサスカード|マジックカード|スピリットカード)を破棄したとき|コスト\d+以下のカードが破棄されたとき)/,
    // 手牌破棄/入棄卻
    /(?:自分の手札にある[^。]{0,40}カードが破棄されたとき|系統[:：]?「[^」]+」を持つ自分の効果で自分の手札が破棄されたとき|自分の手札\/デッキから[^。]{0,40}がトラッシュに置かれたとき)/,
    // 核心放置/歸零
    /(?:この効果でコアが置かれたとき|コアが置かれたとき|相手のスピリットのコアが0個になったとき|コア0個になったとき)/,
    // 消滅/破壞對手、關鍵字發揮
    /(?:相手のスピリットを|自分の効果で相手のスピリットを|系統[:：]?「[^」]+」を持つ自分のスピリットが相手のスピリットを)消滅\/破壊したとき/,
    /(?:自分のスピリットが【[^】]+】(?:を発揮)?(?:したとき|するとき)|【[^】]+】を発揮したとき)/,
    // 爆發設置/生命/爆發發動
    /(?:自分のバーストがセットされている間|相手のバーストがセットされている間|自分のライフが減(?:った|らされた)とき|相手のバーストが発動したとき|相手がバーストを発動するとき)/,
    // 回手留場/回手事件
    /(?:相手の効果でフィールドから手札(?:\/デッキ)?に戻るとき|相手のスピリットが手札\/デッキに戻るとき)/,
    // 合體宿主/未攔截 BP/核心增益/未攻擊/場上魔法/效果召喚
    /(?:合体元のスピリットが(?:赤|緑|紫|白|青|黄)\d色のとき|合体元のスピリットが系統[:：]?「[^」]+」を持つとき|ブロックされなかった相手のスピリットのBPがこのスピリットのBP以下のとき)/,
    /(?:相手が効果でボイドからコアを増や(?:すとき|したとき)|このターン、相手がアタックしていなかったとき|自分のフィールドにマジックカードが置かれたとき|効果で手札から召喚していたとき)/,
    // 棄卻區符號視為（fieldSymbolCount 關鍵字判定）
    /トラッシュにあるこのカードのシンボルは、自分が【[^】]+】を使用するとき/,
    // ---- 批次17 條件真判定（game.js _conditionMet 同步實作）----
    // 存在條件（〜が…ある間/あるとき/あれば/いる間/いるとき/いれば）：
    // 規格（系統/具名/色/費用/種類/關鍵字/體數/區域）由引擎真判定。
    // している間/されている間（攻擊中/設置中等）不在此列。
    /^[^。]*が[^、。]{0,25}?(?<!して|されて)(?:ある間|あるとき|あれば|いる間|いるとき|いれば)、/,
    /^(?:さらに、|その後、)?\d+(?:体|つ|枚)以上(?:いる間|ある間|あるとき|いるとき)、/,
    // 魂核心/核心放置狀態（圖示剝除形：に（ソウルコア）が置かれている）
    /^[^。]*(?:にが置かれている(?:とき|間)|にコアが\d+個以上置かれているとき|フィールドにがある間)、/,
    // 破棄事件（被破棄/破棄した：本回合破棄事件卡規格真判定）
    /^[^。]*破棄(?:された|される|した)とき(?:、|召喚|配置|セット)/,
    // 攻擊/攔截事件與攻擊中（攻擊/攔截事件卡＋pendingAttack 真判定）
    /^[^。]*(?:アタック(?:\/ブロック)?(?:したとき|している(?:間|とき))|ブロックしたとき)、/,
    // 破壞事件（被破壞/破壞した：本回合破壞/消滅事件卡規格真判定）
    /^[^。]*(?:破壊されたとき|破壊したとき|消滅\/破壊したとき)、/,
  ];
  if (known.some((re) => re.test(stripped))) return false;
  // ---- 批次18 條件真判定（game.js _conditionMet 同步實作）----
  // 付費封鎖（しなければ〜できない／余分に支払わなければ）：條件即支付
  // 本身，由 combatPayRestriction/magicUsePay/flashCostUp/playRestriction
  // 等限制路徑真支付/真封鎖，不以過去事件閘門擋。
  const payTypes18 = ['combatPayRestriction', 'magicUsePay', 'flashCostUp',
    'playRestriction', 'combatRestriction', 'effectUsePay', 'summonPayLock',
    'reservePayLock', 'costUp', 'attackStepLock', 'burstLock', 'drawLock'];
  if ((clause.actions || []).some((a) => payTypes18.includes(a.type))
      && /なければ[^。]*(?:できない|使えない|発揮できない)|余分に支払わなければ|フラッシュ効果を使うとき/.test(stripped)) {
    return false;
  }
  // 批次18A：置換/封鎖/許可型動作由各自時機路徑真執行（指定攻擊宣告、
  // 抽牌上限、留場/回手、強化倍增、留場魔法、入替註記、煌臨定義付費、
  // 支付置換、核心/生命增益轉向），不以過去事件閘門擋。
  {
    const typesA = (clause.actions || []).map((a) => a.type);
    const hasA = (...ts) => ts.some((t) => typesA.includes(t));
    if (hasA('designatedAttack', 'forcedAttack') && /アタックするとき/.test(stripped)) return false;
    if (hasA('drawLock') && /ドローするとき/.test(stripped)) return false;
    if (hasA('survive', 'returnToHand')
        && /(?:消滅するとき|破壊されたとき|戻るとき|離れるとき)/.test(stripped)
        && !/(?:その中に|カードがあれば|破棄したカード)/.test(stripped)) return false;
    if (hasA('enhance', 'noStack')
        && /(?:ドローするとき|オープンするとき|コアが置かれるとき|増えるとき|置かれるとき|破壊するとき|するとき)/.test(stripped)) return false;
    if (hasA('magicStay') && /フィールドに置いておき/.test(stripped)) return false;
    if (hasA('discardSelf') && /無効になったとき/.test(stripped)) return false;
    if (hasA('retriggerOnSwap') && /入れ替わったときにも発揮する/.test(stripped)) return false;
    if (hasA('exileSelfNextTurn') && /次の自分のターンが終了したとき/.test(stripped)) return false;
    if (hasA('kourinDefinition') && /《[^》]*煌臨》するとき/.test(stripped)) return false;
    if (hasA('paidAsIf', 'effectCostDown') && /コストを支払うとき/.test(stripped)) return false;
    if (hasA('coreGainRedirect', 'lifeProtection')
        && /(?:増えるとき|増やすとき|減らすとき)/.test(stripped)) return false;
    if (hasA('burstSetLock', 'reservePayLock', 'flashLock', 'mainStepLock')
        && /なければ[^。]*(?:できない|使えない|発揮できない)|支払うとき|使用するとき/.test(stripped)) return false;
    if (hasA('flipMarker', 'exileCountTreat', 'battleCompare', 'coreMoveExhaust',
        'coreDestRedirect', 'transformTreat', 'textReplace', 'loseTrait',
        'effectUsePay', 'symbolSteal', 'summonConditionLock', 'soulPayAll',
        'shingiCoreModify', 'reserveTreat', 'protection', 'oppReservePay',
        'multiBlock', 'loseAvoid', 'kourinOnly', 'keywordTreat',
        'handReturnLock', 'handGainLock', 'destroyCoreZero', 'costDownPerCount',
        'coreGainCap', 'braveReleaseLock', 'bpTreatSame', 'blockRestriction',
        'battleWinRefresh', 'alleviationLock', 'coreStepBonus', 'discardDownTo',
        'combatRestriction', 'burstLock', 'attackStepLock', 'lifeTreat',
        'deployFree', 'summonPayLock', 'lvTreat', 'millProtection',
        'corePlaceLock', 'oracleNegate', 'retriggerEffect', 'surviveLock',
        'sealLock', 'useRestriction', 'braveAttach')
        && /(?:するとき|されるとき|増えるとき|減らすとき|なければ|いる間|ある間|している間|とき|なら)/.test(stripped)) return false;
  }
  // 開頭條件家族（前綴剝除後判定；規格由引擎事件卡/場上/開啟卡真判定）
  let head18 = stripped;
  for (let i = 0; i < 8; i++) {
    // 批次18A：stripped 已刪「その後」等字樣會留下前導「、」，一併剝除；
    // この効果発揮後、/ステップ終了時、/ターンにN回まで、等前綴同理。
    const next = head18.replace(/^(?:、|さらに、|その後、|また、|ターンに\d+回(?:まで)?、?|ステップに\d+回、?|〔[^〕]*〕\s*|このターンの間、|このバトルの間、|このメインステップの間、|この効果発揮後、|ステップ終了時、|【(?:セット中|煌臨中|合体中|合体時)】|《合体時》|《合体条件[:：][^》]*》\s*|［ミラージュ[^］]*］)/, '');
    if (next === head18) break;
    head18 = next;
  }
  const knownHead18 = [
    // 事件家族（本回合事件卡規格真判定）
    /^[^。]*トラッシュに置かれたとき、/,
    /^[^。]*転醒したとき、/,
    /^[^。]*召喚されたとき、/,
    /^[^。]*召喚されたか、?[^。]*入れ替わったとき、/,
    /^[^。]*(?:召喚|配置)したとき、/,
    /^[^。]*召喚\/《[^》]*煌臨》したとき、/,
    /^[^。]*使用したとき、/,
    /^[^。]*発揮したとき、/,
    /^[^。]*【[^】]+】したとき、/,
    /^[^。]*(?:戻したとき|戻ったとき|戻るとき|戻すとき)、/,
    /^[^。]*(?:疲労|回復)(?:したとき|させたとき|するとき)、/,
    /^[^。]*ドローしたとき、/,
    /^[^。]*手札にカードが加えられたとき、/,
    /^[^。]*バトルしたとき、/,
    /^[^。]*(?:コアが置かれたとき|にが置かれたとき|（ソウルコア）が置かれたとき|マジックカードが置かれたとき|コアがボイドに置かれたとき)、/,
    /^[^。]*ボイドからコア(?:が増えた|を増やす)とき、/,
    /^[^。]*対象に(?:するとき|なるとき)、/,
    /^[^。]*(?:出たとき|出すとき|入れ替わったとき|並べたとき|セットしたとき|セットされたとき)、/,
    /^[^。]*ブロック(?:を)?宣言したとき、/,
    /^[^。]*バースト条件を満たしたとき、/,
    /^[^。]*《[^》]*(?:煌臨|顕現)》(?:したとき|していたとき)、/,
    /^[^。]*煌臨元カードになったとき、/,
    /^[^。]*(?:消滅させたとき|破壊した場合|消滅した場合)、/,
    /^[^。]*(?:指定したとき|発動したとき|支払ったとき|除外したとき|魂状態にしたとき)、/,
    // 關於進行（するとき：playingCard/使用・煌臨事件/效果結算判定；
    // 付費・輕減・置換型動作由各自路徑真執行）
    /^[^。]*(?:召喚|配置|使用|発揮)するとき、/,
    /^[^。]*《[^》]*煌臨》するとき、/,
    /^[^。]*フラッシュ効果を使うとき、/,
    /^[^。]*【[^】]+】するとき、/,
    // 不在/存在なら
    /^[^。]*(?:いないとき|いなければ|がないとき|がなければ)、/,
    /^[^。]*(?:いるなら|あるなら)、/,
    // 開啟卡/自身規格/その中
    /^(?:コスト\d+(?:以上|以下)なら|系統[:：]?「[^」]+」(?:\/「[^」]+」)*を持つカードのとき|そのカードが[^。]*?(?:とき|なら)|それが[^。]*?(?:とき|なら)|このスピリットが(?:「[^」]+」|系統[:：]?「[^」]+」を持つ|【[^】]+】)のとき|このスピリットのコストが\d+以上のとき|そのスピリットがコスト\d+以上のとき|自分のデッキの表向きのカードが[^。]*とき)、?/,
    /^その中に[^。]*あれば、/,
    /^[^。]{0,45}カードがあれば、/,
    /^[^。]*が系統[:：]?「[^」]+」(?:\/「[^」]+」)*を持つとき、/,
    /^[^。]*のスピリットがコスト\d+以上のとき、/,
    /^\d+個のとき、/,
    // この効果で〜とき（動詞對應事件延遲判定）
    /^この効果で[^。]*?(?:とき|なければ)、/,
    // 生命/色數/區域/狀態
    /^[^。]*ライフが(?:増減した|減らなかった|増えた)とき、/,
    /^[^。]*ライフが\d+度に\d+以上減るとき、/,
    /^[^。]*色が\d+色以上のとき、/,
    /^[^。]*(?:フィールドとトラッシュ|フィールドと手元|フィールド)が【[^】]+】のとき、/,
    /^[^。]*裏向きのカードが\d+枚以上のとき、/,
    /^[^。]*破壊されているとき、/,
    /^[^。]*セットされている間、/,
    /^[^。]*《[^》]*煌臨》している間、/,
    // 相手不支付追加效果（そうしたとき複合含む；未支付事件判定）
    /^そうしたとき、相手が[^。]*しなければ、/,
    /^相手が[^。]*破棄しなければ、/,
    // ---- 批次18A 條件真判定（game.js _conditionMet 同步實作）----
    // その中/カードがあれば無逗號型、else 分支、負事件、對手不支付
    /^その中に[^。]*あれば(?:、|\d|すべて|1枚)/,
    /^[^、。]{1,50}カードがあれば(?:、|\d|すべて|1枚|その中)/,
    /^(?:他のカードのときは|それ以外のとき|他のバースト条件のときは)/,
    /^(?:破棄しなかったとき|破棄されなかったとき|トラッシュに置かれなかったとき|戻さなかったとき|消滅しなかったとき|破棄できないとき)、?/,
    /^[^。]*召喚されなかったとき、/,
    /^[^。]*1回もアタックしてこなかったとき、/,
    /^[^。]*デッキが\d+枚以下しか破棄されなかったとき、/,
    /^相手が[^。]*しなければ、/,
    // 數值結果/回合
    /^\d+枚(?:以上)?戻したなら、/,
    /^\d+(?:個|枚)置いたとき、/,
    /^[^。]*召喚が\d+回目のとき、/,
    /^\d+回以上(?:召喚)?していたとき、/,
    /^1ターン目のとき、/,
    /^『(?:相手|自分)のターン』なら、/,
    /^[\d\/]+なら、/,
    /^\d+以上なら、/,
    // 計數/比較狀態
    /^[^。]*手札(?:\/手元)?(?:にあるカード)?の?(?:合計)?枚数が相手(?:以下|より少ない|より多い|と同じか少ない|と同じか多い)の?とき、/,
    /^お互いの手札の枚数が、?同じか相手の手札が多いとき、/,
    /^お互いの手札の枚数が同じか、相手の方が多いとき、/,
    /^(?:相手の|自分の)手札(?:\/手元)?(?:にある\/手元に置いてあるカード|にあるカード|のカード)?が?(?:合計)?\d+枚以上(?:のとき|あるとき)、/,
    /^(?:相手の|自分の)手元が\d+枚(?:以下|以上)のとき、/,
    /^(?:相手の|自分の)手元のカードが\d+枚以上のとき、/,
    /^裏向きのカードが\d+枚以上なら、/,
    /^自分のスピリットが相手より\d+体以上多いとき、/,
    /^自分のスピリットの体数が相手のスピリットの体数(?:以上|より少ない)のとき、/,
    /^自分のスピリットが相手のスピリットの体数より少ないとき、/,
    /^(?:自分のスピリットが、?)?\d+体(?:以上|以下)(?:いるとき|のとき)、/,
    /^自分の分身スピリットが\d+体以下のとき、/,
    /^[^。]*体数が偶数なら、/,
    /^(?:相手の|自分の)トラッシュが\d+枚(?:以下|以上)のとき、/,
    /^(?:相手の|自分の)リザーブのコアが\d+個(?:以下|以上)のとき、/,
    /^自分のカウントが相手以上のとき、/,
    /^自分のカウントが相手より\d+以上多いとき、/,
    /^自分の(?:フィールド\/リザーブ\/トラッシュ|フィールド\/トラッシュ|フィールド)のコアが合計\d+個以上のとき、/,
    /^相手のライフ\/フィールド\/リザーブ\/トラッシュのコアの合計個数が、自分より\d+個以上多いとき、/,
    /^(?:相手の|自分の)デッキが0枚のとき、/,
    /^自分のライフのコアが0個のとき、/,
    /^このスピリットのコアが0個のとき、/,
    /^このネクサスのコアが\d+個以上のとき、/,
    /^このスピリットのシンボルが\d+つ以上になったとき、/,
    /^このスピリット以外が疲労していたとき、/,
    /^相手のスピリットすべてが重疲労状態のとき、/,
    /^[^。]*回復状態のスピリットが\d+体以上いたとき、/,
    /^(?:このネクサスのコアが増えて、)?[\d\/]+個になったとき、/,
    // 事件變體
    /^[^。]*コアが(?:取り除かれたとき|移動されたとき|取り除かれるとき)、/,
    /^[^。]*コアを取り除かれたとき、/,
    /^[^。]*コアがリザーブに置かれたとき、/,
    /^[^。]*コアが0個になったとき、/,
    /^この効果は、?[^。]*入れ替わったときにも発揮する/,
    /^(?:入れ替えるとき|入れ替えたとき)、/,
    /^[^。]*入れ替わっていたとき、/,
    /^バースト効果で発揮させたとき、/,
    /^[^。]*バーストで召喚していたとき、/,
    /^(?:相手の|自分の)?バーストが発動するとき、/,
    /^そのバースト発動後、/,
    /^[^。]*マジックの効果が使用されたとき、/,
    /^[^。]*BPを\+する(?:[^、。]*の)?マジックの効果が使用されたとき、/,
    /^相手の手札が減ったとき、/,
    /^[^。]*フィールドに残ったとき、/,
    /^[^。]*コアが増減したとき、/,
    /^[^。]*《神託》したとき、/,
    /^[^。]*《神託》でトラッシュに[^。]*置いたとき、/,
    /^[^。]*裏向きのカードを置いたとき、/,
    /^[^。]*相手がデッキからカードをドローするとき、?/,
    /^[^。]*バトルしている間、/,
    /^[^。]*ブロックしたとき疲労しない/,
    /^[^。]*最初のブロックのとき、/,
    /^ターン(?:の|に)最初にアタックしたのが[^。]*のとき、/,
    /^[^。]*アタックしたスピリット(?:\/アルティメット)?がコスト\d+以上なら、/,
    /^このカードが置かれた次の自分のターンが終了したとき、/,
    /^破棄したカードの中に[^。]*あったとき、/,
    /^【[^】]+】で破棄したカードの中に[^。]*あったとき、/,
    // 規格のとき（開啟卡/破棄卡/對象/自身；事件動詞型除外由 game 判定）
    /^[^。]{1,80}?(?<!した|された|する|される|している間|いる|ある|増える|減る|なった|置かれる|戻る|離れる|発揮する|使用する|召喚する|配置する|ドローする|アタックする|ブロックする|ブロックしている|アタックしている|セットしている|合体している|煌臨している|置かれている|しかない|より少ない|より多い|相手以下)のとき(?:、|は、|は(?=[^、])|(?=[^、は]))/,
    // 批次18A 第二輪：尾巴頭/else前綴/過去・進行事件/規格なら/いる間
    /^コア\d+個になったとき/,
    /^(?:スピリットが消滅したとき|消滅したとき)、/,
    /^置いたとき、/,
    /^0枚になったとき、/,
    /^Lvが上がったとき、/,
    /^(?:召喚しない|使用しない)、または、他のカードのときは/,
    /^[^。]*(?:配置されたとき|召喚\/配置されたとき|オープンしたとき|除外(?:された|されていた)とき|追加されたとき|合体したとき|重ねたとき|バトルが終了したとき|終了したら|ヒットしていたとき|ダブルヒットしたとき|破壊したら|破壊していたとき|減っていたとき|増えていたとき|ブロックしていたとき|アタックしていたとき|配置していたとき|召喚していたとき|発揮していたとき|持っていたとき|入っていたとき|含むとき|移動されたとき|消滅したとき|残したとき|置かれたとき|増やしたとき|転召】したとき)、/,
    /^[^。]*(?:出すとき|【[^】]+】するとき|《神託》するとき|神託》でコアを置くとき|転醒するとき|コアを置くとき|取り除くとき|破棄するとき|使用\/セットするとき|配置\/セットするとき|セットするとき|支払うとき|除外するとき|減らすとき|増えるとき|増やすとき|召喚されるとき|置かれるとき|追加されるとき|煌臨元になるとき|数えるとき|比べるとき)、/,
    /^[^、。]{1,70}なら(?:、|手元|手札|破壊|ドロー|召喚|配置)/,
    /^[^。]*\d+体以上いる間、/,
    /^[^。]*同時にアタックしている間、/,
    /^[^。]*除外されている間、/,
    /^[^。]*アタックしている間しか使えない/,
    /^[^。]*召喚を\d+回以上している間、/,
    /^[^。]*がなければ出せない/,
    /^[^。]*コア\d+個を[^。]*置かなければ、?このスピリットを破壊する/,
    // 批次18A 第三輪：持つとき/數值置いた/事件變體/存在/規格含む等
    /^[^。]*を持つとき、/,
    /^[^。]*ことで、\d+個置いたとき、/,
    /^[^。]*、\d+個置いたとき、/,
    /^[^。]*Lv\d\/Lv\dになったとき、/,
    /^[^。]*(?:入れ替えたとき|煌臨》したとき|顕現》したとき|支払ったとき|セットしたとき|置いたとき|増減したとき|バトルしたとき)、/,
    /^[^。]*(?:発揮するとき|ドローするとき)、/,
    /^[^。]*バースト条件が[^。]*のとき/,
    /^[^。]*が、あるとき、/,
    /^ないとき、/,
    /^[^。]*(?:破棄したカード|発動したバーストのカード名)[^。]*(?:含むとき|入っていたとき|入っているとき)、/,
    /^[^。]*【[^】]+】で破棄したカードの中に[^。]*あったとき、/,
    /^[^。]*ライフが減って[\d\/]+になったとき、/,
    /^[^。]*ライフが[^。]*アタックで減ったとき、/,
    /^[^。]*ライフが0になるとき、/,
    /^[^。]*デッキが0枚のとき、/,
    /^[^。]*(?:があるとき|あるとき)、/,
    /^[^。]*戻した場合、/,
    /^コアが\d+個になったとき/,
    /^[^。]*手札が\d+枚以上のとき、/,
    /^[^。]*フィールドに[^。]*が\d+枚以上あるとき、/,
    /^[^。]*【[^】]+】を持つ[^。]*が\d+枚以上のとき、/,
    // 批次18A 第四輪
    /^[^。]*(?:顕現》するとき|真・神託》するとき|神託》でトラッシュにカードを置くとき)、/,
    /^[^。]*煌臨》しているとき、/,
    /^[^。]*バトルしたとき(?:、|回復)/,
    /^[^。]*破壊されたとき(?:、|回復|ドロー)/,
    /^[^。]*対象に含まれないとき、/,
    /^なら、/,
    /^[^。]*コストが、[^。]*より低いとき、/,
    /^[^。]*コストが相手のカードのコスト以上のとき、/,
    /^[^。]*がいるとき、/,
    /^[^。]*コアを置かれた[^。]*疲労する/,
    /^[^。]*ブロックしているとき、/,
    /^[^。]*最初のアタックをしたとき、/,
    /^[^。]*ライフが減らされるとき、/,
    /^[^。]*持っていたとき(?=手札|、)/,
    /^[^。]*アタックしている間しか使えない/,
    /^[^。]*【煌臨中】なら、/,
  ];
  return !knownHead18.some((re) => re.test(head18));
}

const cache = new Map();
export function parseCardEffects(card) {
  if (cache.has(card.id)) return cache.get(card.id);
  const clauses = splitClauses(card.text || '');
  for (const clause of clauses) {
    parseActions(clause);
    // 批次7：自身費用-N 依卡面費用換算成固定費用 costSet（playCost 套用）
    for (const action of clause.actions) {
      if (action.type === 'costDownSelf') {
        action.type = 'costSet';
        action.cost = Math.max(0, (card.cost || 0) - action.amount);
        delete action.amount;
      }
    }
  }
  cache.set(card.id, clauses);
  return clauses;
}

// 爆發條件文字 → 引擎事件名
export function burstEventFor(clause) {
  const cond = clause.burstCondition || '';
  if (/ライフ減少/.test(cond)) return 'life-reduced';
  if (/召喚|煌臨/.test(cond)) return 'opponent-spirit-summoned';
  if (/破壊|消滅/.test(cond)) return 'own-spirit-destroyed';
  if (/アタック/.test(cond)) return 'opponent-attack';
  return 'life-reduced'; // 未知條件先掛在最常見的生命減少，避免永遠不能發動
}

export function effectCoverage(cards) {
  let clauseTotal = 0, clauseParsed = 0, clausePartial = 0;
  let cardFull = 0, cardPartial = 0, cardNone = 0, cardNoText = 0;
  for (const card of cards) {
    const clauses = parseCardEffects(card);
    // 批次19 卡片層級口徑修正：無效果文的素體卡（414 張）本來就沒有
    // 效果可解析，舊口徑把它們算進分母卻不算完整，卡片完整率被壓在
    // 97.2% 無法反映真實解析狀態。無效果文、或只有合體/煌臨條件
    // （條件由 parseCombineCondition/parseKourinCondition 解析、引擎
    // 實際使用）而無效果條款的卡，視為完整解析；cardNoText 仍照實
    // 計數供報告。Q&A 污染文字（4 張）有條款但解析不出動作，
    // 維持未解析、不灌水。
    if (!clauses.length) { cardNoText++; cardFull++; continue; }
    let parsed = 0;
    for (const clause of clauses) {
      clauseTotal++;
      if (clause.actions.length && !clause.conditionalIgnored) { clauseParsed++; parsed++; }
      else if (clause.actions.length) { clausePartial++; parsed += 0.5; }
    }
    if (parsed === clauses.length) cardFull++;
    else if (parsed > 0) cardPartial++;
    else cardNone++;
  }
  return { clauseTotal, clauseParsed, clausePartial, cardFull, cardPartial, cardNone, cardNoText };
}

// ---- Brave 合體條件 / 煌臨條件解析 ----
// 例：合体条件：コスト4以上／仮面＆武装／霜精＆C8以上/「銀輪の契約神ブリギット」
//     《煌臨：コスト5以上》《煌臨：赤＆コスト5以上》《契約煌臨：刃契約》
// 回傳 alternatives 陣列（任一符合即可），每項 {costMin,color,families,names,types,lvMin,contract}
export function parseCombineCondition(text) {
  if (!text) return null;
  const m = text.match(/(?:左右合体条件|左合体条件|右合体条件|合体条件)[:：]([^\t【\[]+)/);
  if (!m) return null;
  return parseConditionAlternatives(m[1].trim());
}

export function parseKourinCondition(text) {
  if (!text) return null;
  const m = text.match(/《([^》]*)煌臨[:：]([^》]+)》/);
  if (m) {
    const alts = parseConditionAlternatives(m[2].trim());
    if (/F契約/.test(m[1])) for (const a of alts) { a.contract = true; a.flag = true; }
    else if (/契約/.test(m[1])) for (const a of alts) a.contract = true;
    return alts;
  }
  // 批次39：F契約煌臨（フラッグ）與一般契約煌臨區分——F 可疊界放與魂狀態精靈/界放
  if (/《F契約煌臨/.test(text)) return [{ contract: true, flag: true }];
  if (/《[^》]*契約煌臨[^》]*》/.test(text)) return [{ contract: true }];
  if (/《煌臨》/.test(text)) return [{}];
  return null;
}

function parseConditionAlternatives(raw) {
  return raw.split(/[/、]/).map((alt) => {
    const cond = { families: [], names: [], types: [] };
    const cost = alt.match(/(?:コスト|C)(\d+)以上/);
    if (cost) cond.costMin = Number(cost[1]);
    const lv = alt.match(/Lv(\d+)/);
    if (lv) cond.lvMin = Number(lv[1]);
    for (const name of alt.matchAll(/「([^」]+)」/g)) cond.names.push(name[1]);
    if (/創界神ネクサス|ネクサス/.test(alt)) cond.types.push('nexus');
    if (/アルティメット/.test(alt)) cond.types.push('ultimate');
    if (/スピリット/.test(alt)) cond.types.push('spirit');
    const color = alt.match(/(赤|緑|紫|白|青|黄)(?:＆|&|の)/);
    if (color) cond.color = COLOR_JA[color[1]];
    if (/契約/.test(alt) && !cond.names.length) cond.contract = true;
    // 系統：以 ＆/& 分隔、非條件關鍵字的片段
    for (const part of alt.split(/[＆&]/)) {
      const token = part.replace(/(?:コスト|C)\d+以上/g, '').replace(/Lv\d+/g, '')
        .replace(/スピリット|アルティメット|創界神ネクサス|ネクサス/g, '')
        .replace(/「[^」]+」/g, '').trim();
      if (token && !/^(赤|緑|紫|白|青|黄)$/.test(token) && !/契約$/.test(token)) {
        cond.families.push(token);
      }
    }
    return cond;
  });
}

export function conditionMatches(cond, targetCard, targetLevel = 1) {
  if (cond.costMin != null && targetCard.cost < cond.costMin) return false;
  if (cond.lvMin != null && targetLevel < cond.lvMin) return false;
  if (cond.color && !(targetCard.colors || []).includes(cond.color)) return false;
  if (!cond.flag && cond.names?.length && !cond.names.some((n) => targetCard.name.includes(n))) return false; // 契約名為系統條件
  if (cond.families?.length && !cond.families.every((f) => (targetCard.family || []).includes(f))) return false;
  if (cond.contract && !cond.flag && !targetCard.contractCard) return false; // F契約煌臨目標不限契約卡
  if (cond.types?.length) {
    if (!cond.types.includes(targetCard.type)) return false;
  } else if (cond.flag) {
    if (!['spirit', 'nexus'].includes(targetCard.type)) return false; // F契約煌臨：精靈/界放
  } else if (targetCard.type !== 'spirit') {
    return false; // 未指定種類時只能合體/煌臨到精靈
  }
  return true;
}
