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
  [/破壊時|消滅\/破壊時|消滅時/, 'destroyed'],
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
    .replace(/(自分の|相手の)スピリットがいないとき/g, '$1スピリットが0体以下なら')
    .replace(/(自分の|相手の)スピリットがいなければ/g, '$1スピリットが0体以下なら')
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
const TAIL_CONDITION = /、(破壊したとき|消滅したとき|破棄したとき|戻したとき|破壊できなかったとき|戻せなかったとき|重疲労したとき|疲労させたとき|手札に加えたとき|コアを置いたとき|破棄できなかったとき)、/;
function splitConditionalTail(body) {
  if (body.includes('“')) return [{ body, deferredCondition: false }];
  const m = body.match(TAIL_CONDITION);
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
    const t = s.replace(/^(?:さらに、|その後、|また、|ターンに1回、|ステップに1回、)/, '');
    if (/^(?:そうしたとき|そうしたなら|このとき|そのとき)、/.test(t)) return true;
    if (/できない|ならない|発揮されない|使用できない|重複しない/.test(t)) return false;
    const m = t.match(/^(.{1,70}?)(?:とき|なら|なければ|している間|いる間|ある間|場合)、/);
    return !!m && !/このターンの間|このバトルの間/.test(m[1]);
  };
  const groups = [];
  for (const s of sentences) {
    if (groups.length && isCondStart(s)) groups.push(s);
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
  const head = body.replace(/^〔[^〕]*〕\s*/, '')
    .replace(/^(?:さらに、|その後、|また、)/, '');
  return /^(?:この効果で|そうしたとき|そうしたなら|それが|そのカードが|ブロックされなかったとき|解封条件を満たしたとき|破壊したとき|消滅したとき|破棄したとき|破棄できなかったとき|戻したとき|戻せなかったとき|手札に加えたとき|コアを置いたとき|[^。]{0,20}を戻したなら|戻したなら)/.test(head);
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
  const boundary = /(?=(?:\[|［)(?:Lv\d|メイン|フラッシュ|バースト[:：]))/g;
  // 批次9：純標題段（【合体時】［Lv1-Lv2］… 的【合体時】、《合体時》）併入
  // 下一段，避免產生只有標題的假條款；最後一段只剩標題（如只有
  // 《合体条件：…》）直接丟棄，該卡視為無效果文。
  const splitParts = normalized.split(boundary).map((s) => s.trim()).filter(Boolean);
  // 段尾的【合体時】是下一段的標題（…する。【合体時】［Lv2］…），移過去
  const rawParts = [];
  for (const part of splitParts) {
    const tailHeader = part.match(/^(.*。)\s*(【合体時】|《合体時》)$/);
    if (tailHeader) rawParts.push(tailHeader[1], tailHeader[2]);
    else rawParts.push(part);
  }
  const parts = [];
  for (const part of rawParts) {
    if (/^(?:【合体時】|《合体時》|《合体条件[:：][^》]+》)$/.test(part)) {
      parts.push(part);
    } else if (parts.length && /^(?:【合体時】|《合体時》|《合体条件[:：][^》]+》)$/.test(parts[parts.length - 1])) {
      parts[parts.length - 1] += ' ' + part;
    } else {
      parts.push(part);
    }
  }
  if (parts.length && /^(?:【合体時】|《合体時》|《合体条件[:：][^》]+》)$/.test(parts[parts.length - 1])) parts.pop();
  const clauses = [];
  for (const part of parts) {
    let rest = part;
    // 批次9：段首標題（【合体時】等）保留在 raw 供合體時機判定，內文照常解析
    let headerPrefix = '';
    const headerMatch = rest.match(/^(【合体時】|《合体時》|《合体条件[:：][^》]+》)\s*(?=(?:\[|［)(?:Lv\d|メイン|フラッシュ|バースト[:：]))/);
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
            clauses.push({
              index: clauses.length, lv, lvTiming, kind, burstCondition,
              triggerRaw: null,
              trigger: kind === 'effect' ? inferTrigger(headBody) : kind,
              body: headBody,
              deferredCondition: isDeferredHead(headBody),
              oncePerTurn: /ターンに1回|ターン1回|〔ターンに1回/.test(headClean),
              optional: /できる/.test(headBody),
              raw: headerPrefix + headClean,
            });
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

  // 破壞（對手／自己，含 BP 條件與全體）
  if (/破壊する|破壊できる/.test(body) && !/破壊されない|破壊時/.test(body.replace(/『[^』]*』/g, ''))) {
    const spec = parseTargetSpec(body);
    if (/相手の/.test(body)) add('destroy', { side: 'opponent', ...spec });
    else if (/自分の/.test(body) && /スピリット|ネクサス|アルティメット/.test(body)) add('destroy', { side: 'own', ...spec });
  }

  // 疲勞／重疲勞
  if (/疲労させる|重疲労させる/.test(body)) {
    const spec = parseTargetSpec(body);
    add('exhaust', { side: /この(?:スピリット|アルティメット|ブレイヴ)を疲労/.test(body) ? 'self' : (/自分の/.test(body) && !/相手の/.test(body) ? 'own' : 'opponent'), ...spec });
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
    add('trashToHand', { ...parseTargetSpec(body) });
  }

  // 從棄卻區／手牌免費召喚
  if (/コストを支払わずに召喚|コストを支払わずに召喚\/配置/.test(body)) {
    const from = /トラッシュ/.test(body) ? 'trash' : /手札/.test(body) ? 'hand' : 'self';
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
    const from = /トラッシュ/.test(B) ? 'trash' : /魂状態/.test(B) ? 'soul' : 'hand';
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
        freeOnly: /コストを支払わずに/.test(seg),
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
  // 棄卻區除外
  if (/トラッシュ[^。]{0,30}ゲームから除外/.test(B) && !has('exileTrash')) {
    add('exileTrash', { side: /相手のトラッシュ/.test(B) ? 'opponent' : 'own', all: /すべて/.test(B), count: 99 });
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
  const stripped = text.replace(/このターンの間|このバトルの間|その後|そうしたとき|可能なら|このとき|フィールドにいる間|BP0になったとき|この効果で破壊したとき|異なる|なければならない|ならない|ならず/g, '');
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
  ];
  return !known.some((re) => re.test(stripped));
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
    if (!clauses.length) { cardNoText++; continue; }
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
  const m = text.match(/《[^》]*煌臨[:：]([^》]+)》/);
  if (m) return parseConditionAlternatives(m[1].trim());
  if (/《[^》]*契約煌臨[^》]*》/.test(text)) return [{ contract: true }];
  if (/《煌臨》|《F?契約煌臨》/.test(text)) return [{}];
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
  if (cond.names?.length && !cond.names.some((n) => targetCard.name.includes(n))) return false;
  if (cond.families?.length && !cond.families.every((f) => (targetCard.family || []).includes(f))) return false;
  if (cond.contract && !targetCard.contractCard) return false;
  if (cond.types?.length) {
    if (!cond.types.includes(targetCard.type)) return false;
  } else if (targetCard.type !== 'spirit') {
    return false; // 未指定種類時只能合體/煌臨到精靈
  }
  return true;
}
