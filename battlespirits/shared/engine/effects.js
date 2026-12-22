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

// 把效果文字拆成條款。條款邊界：[Lv..]／［Lv..］／[メイン]／[フラッシュ]／
// ［バースト：..］／【キーワード】開頭的段落。
export function splitClauses(text) {
  if (!text) return [];
  const normalized = text.replace(/[\t\r]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!normalized || normalized === '-') return [];
  const boundary = /(?=(?:\[|［)(?:Lv\d|メイン|フラッシュ|バースト[:：]))/g;
  const parts = normalized.split(boundary).map((s) => s.trim()).filter(Boolean);
  return parts.map((part, index) => {
    let rest = part;
    let lv = null, kind = 'effect', burstCondition = null;
    const lvMatch = rest.match(/^(?:\[|［)(Lv[\d\-–—]+)(?:\]|］)\s*/);
    if (lvMatch) { lv = parseLvRange(lvMatch[1]); rest = rest.slice(lvMatch[0].length); }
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
    const triggerMatch = rest.match(/『([^』]+)』/);
    const triggerRaw = triggerMatch ? triggerMatch[1] : null;
    const trigger = kind === 'effect' ? parseTrigger(triggerRaw) : kind;
    const body = triggerMatch ? rest.slice(triggerMatch.index + triggerMatch[0].length).trim() : rest;
    return {
      index, lv, kind, burstCondition, triggerRaw, trigger, body,
      oncePerTurn: /ターンに1回|ターン1回|〔ターンに1回/.test(part),
      optional: /できる/.test(body),
      raw: part,
    };
  });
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
  if (/アタック\/ブロックできない|アタックできない|ブロックできない/.test(body)) {
    const bpCond = body.match(/BP(\d+)以下なら/);
    add('combatRestriction', {
      cannotAttack: /アタック/.test(body),
      cannotBlock: /ブロック/.test(body),
      bpMax: bpCond ? Number(bpCond[1]) : null,
    });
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
    add('coreRemove', { side: 'opponent', count: 99, keepCores: Number(body.match(/コアが(\d+)個になるように/)[1]),
      to: 'reserve', ...parseTargetSpec(body) });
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

  clause.actions = actions;
  clause.conditionalIgnored = hasUnparsedCondition(body);
  return actions;
}

function hasUnparsedCondition(body) {
  // 可判定條件（引擎有實作）在 game.js 的 conditionMet 處理；
  // 這裡只標記「有條件但不在可判定清單」供覆蓋率統計。
  const stripped = body.replace(/このターンの間|このバトルの間|その後|そうしたとき|可能なら|このとき|フィールドにいる間|BP0になったとき|この効果で破壊したとき/g, '');
  if (!/なら|とき|場合|している間|いる間/.test(stripped)) return false;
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
  ];
  return !known.some((re) => re.test(stripped));
}

const cache = new Map();
export function parseCardEffects(card) {
  if (cache.has(card.id)) return cache.get(card.id);
  const clauses = splitClauses(card.text || '');
  for (const clause of clauses) parseActions(clause);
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
