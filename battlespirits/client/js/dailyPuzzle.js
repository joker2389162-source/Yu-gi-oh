// 每日謎題殘局挑戰（批次24）：原創殘局、日期種子選題、選擇題判定。
//
// 設計原則（同 dailyChallenge.js）：純函式與 storage 分離、可注入假
// storage 在 Node 測試；render 只負責 DOM，判定全走 checkPuzzleSolution。
// - 盤面模型（簡化但自洽）：我方未疲勞精靈是攻擊者，符號數＝未被攔截時
//   造成的生命傷害；對手未疲勞精靈是攔截者（每隻擋一隻攻擊者，對手會
//   優先擋符號最高的）。選項以結構化 effects 描述（破壞/疲勞攔截者、
//   召喚、回復疲勞、符號增減、直接傷害、不可攔截…），判定函式實際
//   計算傷害，不是查預寫的 correct 旗標——題目數值在測試中逐題驗證
//   「恰好一個選項能斬殺、其餘不能、開局盤面本身不能直接斬殺」。
// - 選項費用必須 ≤ 儲備核心（＋選項自帶 coreGain），usesHand 必須是
//   手牌裡真的有的卡，refresh 對象必須是場上疲勞精靈；不合法的行動
//   直接判定失敗並說明原因（費用陷阱題靠這個）。
// - 選題：epoch 天數輪替（連續 16 天不重複、每題都會輪到），選項順序
//   以日期 hash 種子洗牌，同一天所有人看到同一題同一順序。
// - 進度存 localStorage（bs_daily_puzzle_v1）：完成日期/嘗試次數/連勝。
//
// app 接線（主代理整合）：
//   import { renderDailyPuzzle } from './dailyPuzzle.js';
//   import { setBgmScene } from './sound.js';
//   setBgmScene('puzzle');               // 進謎題頁切 BGM 場景（可選）
//   renderDailyPuzzle(containerEl, { onSolve: () => { /* 發獎勵等 */ } });

import { dateKeyOf, isDateKey, shiftDateKey, hashString, mulberry32 } from './dailyChallenge.js';
import { playSound } from './sound.js';
import { puzzleGuide } from './batch62Ux.js'; // 批次62 謎題引導

export const DAILY_PUZZLE_KEY = 'bs_daily_puzzle_v1';

const sp = (name, bp, cores, symbol, exhausted = false) => ({ name, bp, cores, symbol, exhausted });
const hand = (name, cost, text) => ({ name, cost, text });
const opt = (id, label, detail, effects) => ({ id, label, detail, effects });

// 16 道原創殘局。effects 欄位見 checkPuzzleSolution 說明。
export const DAILY_PUZZLES = [
  {
    id: 'puzzle-01', title: '擋路的守衛', difficulty: '入門',
    intro: '對手生命只剩 2，你有兩隻符號 1 的精靈，但對手有一隻守衛能擋下其中一隻。',
    board: {
      myLife: 3, oppLife: 2, reserve: 3,
      myField: [sp('緋紅劍士', 4000, 1, 1), sp('蒼藍槍兵', 3000, 1, 1)],
      oppField: [sp('岩壁守衛', 5000, 2, 1)],
      hand: [hand('碎岩魔法', 2, '破壞 1 隻 BP5000 以下的對手精靈'), hand('鼓舞魔法', 1, '我方精靈 BP+2000'), hand('占卜魔法', 1, '抽 1 張牌')],
    },
    options: [
      opt('a', '用「碎岩魔法」破壞岩壁守衛，再全體攻擊', '費用 2，儲備核心足夠', { cost: 2, usesHand: '碎岩魔法', destroyBlockersMaxBp: 5000 }),
      opt('b', '用「鼓舞魔法」提升 BP 後攻擊', 'BP 變高就能打穿守衛？', { cost: 1, usesHand: '鼓舞魔法' }),
      opt('c', '不處理守衛，直接兩隻一起攻擊', '一隻被擋、另一隻打中生命', {}),
      opt('d', '用「占卜魔法」抽牌後攻擊', '先補手牌再說', { cost: 1, usesHand: '占卜魔法' }),
    ],
    explanation: '被攔截的攻擊不會造成生命傷害，BP 再高也一樣。先用碎岩魔法破壞守衛（BP5000 在範圍內），兩隻符號 1 全部打中生命，合計 2 點剛好斬殺。',
  },
  {
    id: 'puzzle-02', title: '符號陷阱', difficulty: '入門',
    intro: '你的王牌符號 2，只要再 +1 就能一擊 3 點……但對手有一隻攔截者虎視眈眈。',
    board: {
      myLife: 2, oppLife: 3, reserve: 2,
      myField: [sp('黃金獅王', 8000, 3, 2), sp('草原斥候', 2000, 1, 1)],
      oppField: [sp('黑霧刺客', 6000, 2, 1)],
      hand: [hand('星輝加護', 2, '我方 1 隻精靈符號 +1'), hand('沉睡粉塵', 2, '疲勞對手 1 隻精靈'), hand('小火球', 1, '給予對手生命 1 點傷害'), hand('增援號角', 2, '召喚 1 隻符號 1 的精靈')],
    },
    options: [
      opt('a', '「星輝加護」讓黃金獅王符號變 3 後攻擊', '一擊 3 點看起來剛好', { cost: 2, usesHand: '星輝加護', symbolBoostOne: 1 }),
      opt('b', '「沉睡粉塵」疲勞黑霧刺客，再全體攻擊', '讓攔截者睡著', { cost: 2, usesHand: '沉睡粉塵', exhaustBlockers: 1 }),
      opt('c', '攻擊同時用「小火球」補 1 點', '直傷補尾刀', { cost: 1, usesHand: '小火球', directDamage: 1 }),
      opt('d', '「增援號角」多召一隻再攻擊', '三隻打一隻攔截者', { cost: 2, usesHand: '增援號角', addAttackers: [{ name: '增援兵', symbol: 1 }] }),
    ],
    explanation: '符號 +1 的獅王會被優先攔截，只剩斥候的 1 點。疲勞攔截者後獅王 2＋斥候 1＝3 點全數命中，剛好斬殺。',
  },
  {
    id: 'puzzle-03', title: '魔法尾刀', difficulty: '入門',
    intro: '你的攻擊一定會被擋下，但手牌裡有一張能直接打生命的魔法。',
    board: {
      myLife: 4, oppLife: 2, reserve: 4,
      myField: [sp('孤狼騎士', 5000, 2, 1)],
      oppField: [sp('鐵壁巨人', 9000, 3, 2)],
      hand: [hand('隕星術', 4, '給予對手生命 2 點傷害'), hand('破甲術', 3, '破壞對手 1 隻精靈'), hand('援軍召喚', 3, '召喚 1 隻符號 1 的精靈'), hand('治癒之光', 2, '回復我方生命 1 點')],
    },
    options: [
      opt('a', '「破甲術」破壞鐵壁巨人後攻擊', '清掉攔截者', { cost: 3, usesHand: '破甲術', removeBlockers: 1 }),
      opt('b', '直接施放「隕星術」打生命', '不經過戰鬥', { cost: 4, usesHand: '隕星術', directDamage: 2 }),
      opt('c', '「援軍召喚」多一隻一起攻擊', '兩隻打一隻攔截者', { cost: 3, usesHand: '援軍召喚', addAttackers: [{ name: '援軍', symbol: 1 }] }),
      opt('d', '「治癒之光」回復後攻擊', '先保命', { cost: 2, usesHand: '治癒之光' }),
    ],
    explanation: '清攔截者或多召一隻都只打 1 點。隕星術直接給生命 2 點，不受攔截影響，剛好斬殺。',
  },
  {
    id: 'puzzle-04', title: '沉睡的王牌', difficulty: '進階',
    intro: '符號 2 的王牌上回合攻擊後疲勞了，場上只剩符號 1 的小兵面對攔截者。',
    board: {
      myLife: 1, oppLife: 1, reserve: 2,
      myField: [sp('新兵阿土', 2000, 1, 1), sp('沉睡巨龍', 10000, 4, 2, true)],
      oppField: [sp('城門衛兵', 9000, 3, 2)],
      hand: [hand('喚醒號角', 2, '回復我方 1 隻疲勞精靈'), hand('屠龍魔法', 2, '破壞 BP6000 以下的對手精靈'), hand('巨龍召喚', 5, '召喚 1 隻符號 1 的精靈'), hand('力量藥水', 1, '我方精靈 BP+3000')],
    },
    options: [
      opt('a', '「屠龍魔法」破壞城門衛兵', '名字很威，但範圍呢？', { cost: 2, usesHand: '屠龍魔法', destroyBlockersMaxBp: 6000 }),
      opt('b', '「喚醒號角」回復沉睡巨龍後全體攻擊', '讓王牌再戰', { cost: 2, usesHand: '喚醒號角', refresh: ['沉睡巨龍'] }),
      opt('c', '「巨龍召喚」再召一隻', '費用 5，儲備只有 2', { cost: 5, usesHand: '巨龍召喚', addAttackers: [{ name: '新巨龍', symbol: 1 }] }),
      opt('d', '「力量藥水」強化新兵後攻擊', 'BP+3000 打穿衛兵', { cost: 1, usesHand: '力量藥水' }),
    ],
    explanation: '屠龍魔法範圍 BP6000 以下，城門衛兵 BP9000 不受影響；巨龍召喚費用不足；力量藥水不造成生命傷害。喚醒沉睡巨龍後兩隻攻擊，衛兵擋下符號 2 的巨龍，新兵的 1 點命中生命，剛好斬殺。',
  },
  {
    id: 'puzzle-05', title: '第二隻王牌', difficulty: '進階',
    intro: '符號 2 的王牌被攔截者盯死，手牌裡還有第二隻王牌，但儲備核心有限。',
    board: {
      myLife: 3, oppLife: 2, reserve: 5,
      myField: [sp('烈焰鳳凰', 9000, 3, 2)],
      oppField: [sp('深海守護者', 7000, 2, 1)],
      hand: [hand('鳳凰之卵', 5, '召喚 1 隻符號 2 的精靈'), hand('小精靈召喚', 2, '召喚 1 隻符號 1 的精靈'), hand('海嘯術', 6, '破壞對手 1 隻精靈'), hand('火花術', 1, '給予對手生命 1 點傷害')],
    },
    options: [
      opt('a', '召喚符號 1 的小精靈一起攻擊', '便宜又快速', { cost: 2, usesHand: '小精靈召喚', addAttackers: [{ name: '小精靈', symbol: 1 }] }),
      opt('b', '「海嘯術」破壞深海守護者後攻擊', '費用 6，儲備 5', { cost: 6, usesHand: '海嘯術', removeBlockers: 1 }),
      opt('c', '召喚第二隻符號 2 的王牌一起攻擊', '兩隻符號 2，攔截者只能擋一隻', { cost: 5, usesHand: '鳳凰之卵', addAttackers: [{ name: '第二鳳凰', symbol: 2 }] }),
      opt('d', '攻擊加「火花術」補 1 點', '直傷尾刀', { cost: 1, usesHand: '火花術', directDamage: 1 }),
    ],
    explanation: '小精靈只補 1 點、海嘯術費用不足、火花術也只有 1 點。第二隻符號 2 上場後攔截者擋一隻、另一隻 2 點命中，剛好斬殺。',
  },
  {
    id: 'puzzle-06', title: '範圍破壞', difficulty: '進階',
    intro: '對手兩隻攔截者一小一大，你有三隻符號 1 的精靈。',
    board: {
      myLife: 2, oppLife: 2, reserve: 3,
      myField: [sp('疾風狼甲', 3000, 1, 1), sp('疾風狼乙', 3000, 1, 1), sp('疾風狼丙', 3000, 1, 1)],
      oppField: [sp('小盾兵', 3000, 1, 1), sp('重裝騎士', 8000, 3, 2)],
      hand: [hand('震地波', 3, '破壞全部 BP4000 以下的對手精靈'), hand('催眠曲', 2, '疲勞全部 BP2000 以下的對手精靈'), hand('狼王咆哮', 2, '我方 1 隻精靈符號 +1'), hand('補給魔法', 1, '抽 2 張牌')],
    },
    options: [
      opt('a', '「催眠曲」疲勞攔截者後攻擊', '範圍 BP2000 以下', { cost: 2, usesHand: '催眠曲', exhaustBlockersMaxBp: 2000 }),
      opt('b', '「狼王咆哮」強化一隻後攻擊', '符號 2 的狼領軍', { cost: 2, usesHand: '狼王咆哮', symbolBoostOne: 1 }),
      opt('c', '「震地波」破壞小盾兵後全體攻擊', '範圍 BP4000 以下', { cost: 3, usesHand: '震地波', destroyBlockersMaxBp: 4000 }),
      opt('d', '直接三隻一起攻擊', '兩隻被擋、一隻命中', {}),
    ],
    explanation: '催眠曲範圍太小（小盾兵 BP3000 不受影響），符號強化的狼會被優先攔截。震地波清掉小盾兵後只剩一隻攔截者，三隻狼有兩隻命中，2 點斬殺。',
  },
  {
    id: 'puzzle-07', title: '核心計算', difficulty: '進階',
    intro: '儲備核心只有 3 個，每一顆都要算清楚。',
    board: {
      myLife: 2, oppLife: 3, reserve: 3,
      myField: [sp('雷霆巨像', 9000, 3, 2), sp('電光鼠', 2000, 1, 1)],
      oppField: [sp('暗影騎士', 6000, 2, 1)],
      hand: [hand('滅絕術', 4, '破壞對手 1 隻精靈'), hand('麻痺電網', 3, '疲勞對手 1 隻精靈'), hand('雷獸召喚', 3, '召喚 1 隻符號 1 的精靈'), hand('雷擊術', 2, '給予對手生命 1 點傷害')],
    },
    options: [
      opt('a', '「滅絕術」破壞暗影騎士後攻擊', '最乾脆的解法，費用 4', { cost: 4, usesHand: '滅絕術', removeBlockers: 1 }),
      opt('b', '召喚雷獸三隻一起攻擊', '人海戰術', { cost: 3, usesHand: '雷獸召喚', addAttackers: [{ name: '雷獸', symbol: 1 }] }),
      opt('c', '「麻痺電網」疲勞暗影騎士後攻擊', '費用剛好 3', { cost: 3, usesHand: '麻痺電網', exhaustBlockers: 1 }),
      opt('d', '攻擊加「雷擊術」', '直傷補刀', { cost: 2, usesHand: '雷擊術', directDamage: 1 }),
    ],
    explanation: '滅絕術費用 4 超過儲備 3，根本打不出來。麻痺電網疲勞攔截者後 2+1=3 點全中，剛好斬殺；多召一隻或直傷都只到 2 點。',
  },
  {
    id: 'puzzle-08', title: '雙重防線', difficulty: '進階',
    intro: '兩隻攔截者對兩隻攻擊者，正面打一滴血都打不到。',
    board: {
      myLife: 3, oppLife: 2, reserve: 4,
      myField: [sp('雙子劍士・左', 4000, 1, 1), sp('雙子劍士・右', 4000, 1, 1)],
      oppField: [sp('盾牆甲', 5000, 2, 1), sp('盾牆乙', 5000, 2, 1)],
      hand: [hand('退散颶風', 4, '將對手全部精靈返回手牌'), hand('單點爆破', 2, '破壞對手 1 隻精靈'), hand('三胞胎召喚', 3, '召喚 1 隻符號 1 的精靈'), hand('雙子共鳴', 2, '我方全部精靈符號 +1')],
    },
    options: [
      opt('a', '「單點爆破」破壞一面盾牆後攻擊', '先拆一面', { cost: 2, usesHand: '單點爆破', removeBlockers: 1 }),
      opt('b', '「雙子共鳴」全體符號 +1 後攻擊', '符號 2×2 火力全開', { cost: 2, usesHand: '雙子共鳴', symbolBoostAll: 1 }),
      opt('c', '召喚三胞胎三隻一起攻擊', '數量壓制', { cost: 3, usesHand: '三胞胎召喚', addAttackers: [{ name: '三胞胎', symbol: 1 }] }),
      opt('d', '「退散颶風」吹回全部攔截者後攻擊', '一次清場', { cost: 4, usesHand: '退散颶風', removeBlockers: 2 }),
    ],
    explanation: '拆一面牆、多召一隻都只命中 1 點；全體符號 +1 還是被兩隻攔截者全擋。颶風吹回兩隻攔截者，雙子 1+1=2 點全中斬殺。',
  },
  {
    id: 'puzzle-09', title: '全軍突擊', difficulty: '進階',
    intro: '三隻符號 1 對一隻攔截者，生命還剩 4，差一點點火力。',
    board: {
      myLife: 2, oppLife: 4, reserve: 3,
      myField: [sp('騎兵甲', 4000, 1, 1), sp('騎兵乙', 4000, 1, 1), sp('騎兵丙', 4000, 1, 1)],
      oppField: [sp('要塞守將', 8000, 3, 2)],
      hand: [hand('衝鋒號令', 3, '我方全部精靈符號 +1'), hand('英雄加護', 3, '我方 1 隻精靈符號 +2'), hand('暗殺術', 3, '破壞對手 1 隻精靈'), hand('燃燒彈', 2, '給予對手生命 1 點傷害')],
    },
    options: [
      opt('a', '「英雄加護」造一隻符號 3 的英雄', '集中強化', { cost: 3, usesHand: '英雄加護', symbolBoostOne: 2 }),
      opt('b', '「暗殺術」破壞要塞守將後攻擊', '清掉攔截者', { cost: 3, usesHand: '暗殺術', removeBlockers: 1 }),
      opt('c', '「衝鋒號令」全體符號 +1 後攻擊', '三隻符號 2', { cost: 3, usesHand: '衝鋒號令', symbolBoostAll: 1 }),
      opt('d', '攻擊加「燃燒彈」', '直傷補 1 點', { cost: 2, usesHand: '燃燒彈', directDamage: 1 }),
    ],
    explanation: '英雄會被優先攔截（只剩 1+1），清攔截者是 1+1+1=3 點，都差 1 點。全體符號 +1 後三隻符號 2，擋一隻、命中兩隻共 4 點，剛好斬殺。',
  },
  {
    id: 'puzzle-10', title: '核心充能', difficulty: '入門',
    intro: '對手場上空無一人，你的精靈符號 1、生命剩 3——只差符號。',
    board: {
      myLife: 5, oppLife: 3, reserve: 2,
      myField: [sp('幼龍', 6000, 1, 1)],
      oppField: [],
      hand: [hand('核心充能', 2, '我方 1 隻精靈等級提升、符號 +2'), hand('龍息術', 2, '給予對手生命 1 點傷害'), hand('成年龍召喚', 6, '召喚 1 隻符號 2 的精靈'), hand('龍鱗護甲', 1, '我方精靈 BP+4000')],
    },
    options: [
      opt('a', '直接攻擊', '沒人攔截，1 點命中', {}),
      opt('b', '「龍息術」加攻擊', '1+1=2 點', { cost: 2, usesHand: '龍息術', directDamage: 1 }),
      opt('c', '「核心充能」提升幼龍後攻擊', '符號 1→3', { cost: 2, usesHand: '核心充能', symbolBoostOne: 2 }),
      opt('d', '召喚成年龍一起攻擊', '費用 6，儲備 2', { cost: 6, usesHand: '成年龍召喚', addAttackers: [{ name: '成年龍', symbol: 2 }] }),
    ],
    explanation: '沒有攔截者時符號就是傷害。核心充能把幼龍符號提升到 3，一擊剛好斬殺；成年龍費用不足打不出來。',
  },
  {
    id: 'puzzle-11', title: '犧牲打', difficulty: '高階',
    intro: '儲備核心只剩 1 個，兩隻攔截者擋住全部攻擊——但你的精靈死後會爆炸。',
    board: {
      myLife: 1, oppLife: 2, reserve: 1,
      myField: [sp('爆裂傀儡', 3000, 1, 1), sp('傀儡師', 2000, 1, 1)],
      oppField: [sp('聖騎士甲', 6000, 2, 1), sp('聖騎士乙', 6000, 2, 1)],
      hand: [hand('自爆指令', 0, '破壞我方 1 隻精靈，給予對手生命 2 點傷害'), hand('小爆破', 1, '破壞對手 1 隻精靈'), hand('巨像召喚', 5, '召喚 1 隻符號 2 的精靈'), hand('催眠粉', 2, '疲勞對手 1 隻精靈')],
    },
    options: [
      opt('a', '「小爆破」破壞一隻聖騎士後攻擊', '拆一面牆', { cost: 1, usesHand: '小爆破', removeBlockers: 1 }),
      opt('b', '「自爆指令」讓爆裂傀儡自爆', '不經過戰鬥的 2 點', { cost: 0, usesHand: '自爆指令', directDamage: 2 }),
      opt('c', '召喚巨像強攻', '費用 5，儲備 1', { cost: 5, usesHand: '巨像召喚', addAttackers: [{ name: '巨像', symbol: 2 }] }),
      opt('d', '「催眠粉」疲勞一隻聖騎士', '費用 2，儲備 1', { cost: 2, usesHand: '催眠粉', exhaustBlockers: 1 }),
    ],
    explanation: '拆牆只命中 1 點，巨像與催眠粉都費用不足。自爆指令 0 費用直接給生命 2 點，繞過全部攔截者斬殺。',
  },
  {
    id: 'puzzle-12', title: '誰還站著', difficulty: '高階',
    intro: '對手有兩隻精靈，但其中一隻上回合攻擊後還疲勞著——它擋不了任何人。',
    board: {
      myLife: 3, oppLife: 2, reserve: 2,
      myField: [sp('影武者甲', 4000, 1, 1), sp('影武者乙', 4000, 1, 1)],
      oppField: [sp('巡邏兵', 5000, 2, 1), sp('疲勞的巨獸', 9000, 3, 2, true)],
      hand: [hand('暗器', 2, '破壞 BP6000 以下的對手精靈'), hand('弱化詛咒', 1, '疲勞 BP4000 以下的對手精靈'), hand('忍者召喚', 3, '召喚 1 隻符號 1 的精靈'), hand('煙霧彈', 1, '抽 1 張牌')],
    },
    options: [
      opt('a', '「弱化詛咒」疲勞攔截者', '範圍 BP4000 以下', { cost: 1, usesHand: '弱化詛咒', exhaustBlockersMaxBp: 4000 }),
      opt('b', '直接攻擊', '兩隻對兩隻？', {}),
      opt('c', '「暗器」破壞巡邏兵後攻擊', '只處理站著的那隻', { cost: 2, usesHand: '暗器', destroyBlockersMaxBp: 6000 }),
      opt('d', '召喚忍者三隻一起攻擊', '費用 3，儲備 2', { cost: 3, usesHand: '忍者召喚', addAttackers: [{ name: '忍者', symbol: 1 }] }),
    ],
    explanation: '疲勞的巨獸不能攔截，實際攔截者只有巡邏兵一隻。弱化詛咒範圍不夠（巡邏兵 BP5000），忍者費用不足。暗器破壞巡邏兵後兩隻影武者 1+1=2 點全中斬殺。',
  },
  {
    id: 'puzzle-13', title: '穿牆而過', difficulty: '高階',
    intro: '符號 3 的王牌只要能打中生命就結束了，問題是那隻攔截者。',
    board: {
      myLife: 2, oppLife: 3, reserve: 3,
      myField: [sp('虛空行者', 9000, 3, 3), sp('隨從', 2000, 1, 1)],
      oppField: [sp('結界守護者', 7000, 2, 1)],
      hand: [hand('相位移動', 3, '我方 1 隻精靈本回合不可被攔截'), hand('力量灌注', 2, '我方 1 隻精靈符號 +1'), hand('消滅術', 5, '破壞對手 1 隻精靈'), hand('小閃電', 1, '給予對手生命 1 點傷害')],
    },
    options: [
      opt('a', '「力量灌注」讓虛空行者符號變 4', '一擊 4 點', { cost: 2, usesHand: '力量灌注', symbolBoostOne: 1 }),
      opt('b', '「消滅術」破壞結界守護者', '費用 5，儲備 3', { cost: 5, usesHand: '消滅術', removeBlockers: 1 }),
      opt('c', '攻擊加「小閃電」', '隨從 1 點＋直傷 1 點', { cost: 1, usesHand: '小閃電', directDamage: 1 }),
      opt('d', '「相位移動」讓虛空行者不可被攔截後攻擊', '穿牆直擊生命', { cost: 3, usesHand: '相位移動', unblockableOne: 1 }),
    ],
    explanation: '符號再大被擋住都是 0，消滅術費用不足，直傷加隨從只有 2 點。相位移動讓符號 3 的虛空行者直接命中生命，剛好斬殺。',
  },
  {
    id: 'puzzle-14', title: '組合拳', difficulty: '高階',
    intro: '單一招式都不夠，必須把兩件事在同一回合做完。',
    board: {
      myLife: 2, oppLife: 4, reserve: 6,
      myField: [sp('重錘騎士', 8000, 3, 2), sp('長槍騎士', 8000, 3, 2)],
      oppField: [sp('城牆守衛甲', 6000, 2, 1), sp('城牆守衛乙', 6000, 2, 1)],
      hand: [hand('攻城計畫', 6, '破壞對手 1 隻精靈，並召喚 1 隻符號 2 的精靈'), hand('攻城錘', 3, '破壞對手 1 隻精靈'), hand('援軍到達', 3, '召喚 1 隻符號 2 的精靈'), hand('投石機', 4, '給予對手生命 2 點傷害')],
    },
    options: [
      opt('a', '只用「攻城錘」拆一隻守衛', '兩隻符號 2 對一隻攔截者', { cost: 3, usesHand: '攻城錘', removeBlockers: 1 }),
      opt('b', '只用「援軍到達」多召一隻', '三隻符號 2 對兩隻攔截者', { cost: 3, usesHand: '援軍到達', addAttackers: [{ name: '援軍騎士', symbol: 2 }] }),
      opt('c', '「投石機」直傷 2 點', '繞過城牆', { cost: 4, usesHand: '投石機', directDamage: 2 }),
      opt('d', '「攻城計畫」拆守衛＋召援軍', '兩件事一次做完，費用 6', { cost: 6, usesHand: '攻城計畫', removeBlockers: 1, addAttackers: [{ name: '援軍騎士', symbol: 2 }] }),
    ],
    explanation: '單拆守衛命中 2 點、單召援軍命中 2 點、投石機 2 點，都差一半。攻城計畫同時拆一隻守衛又多一隻符號 2：三隻攻擊、一隻被擋，命中 2+2=4 點斬殺。',
  },
  {
    id: 'puzzle-15', title: '折抵的藝術', difficulty: '高階',
    intro: '儲備核心只有 2 個，但你場上的火焰精靈能幫忙折抵費用（減輕）。',
    board: {
      myLife: 3, oppLife: 2, reserve: 2,
      myField: [sp('火焰術士', 5000, 2, 1), sp('火精靈', 3000, 1, 1)],
      oppField: [sp('冰霜守衛', 6000, 2, 1)],
      hand: [hand('熔岩爆裂', 2, '印刷費用 6，火焰精靈在場折抵後實付 2：破壞對手 1 隻精靈'), hand('熔岩巨像召喚', 3, '召喚 1 隻符號 1 的精靈'), hand('火焰護盾', 1, '我方精靈 BP+2000'), hand('占卜火焰', 1, '抽 1 張牌')],
    },
    options: [
      opt('a', '召喚熔岩巨像三隻一起攻擊', '費用 3，儲備 2', { cost: 3, usesHand: '熔岩巨像召喚', addAttackers: [{ name: '熔岩巨像', symbol: 1 }] }),
      opt('b', '折抵後施放「熔岩爆裂」破壞冰霜守衛，再全體攻擊', '印刷 6 費、實付 2', { cost: 2, usesHand: '熔岩爆裂', removeBlockers: 1 }),
      opt('c', '「火焰護盾」強化後攻擊', 'BP 提升打穿守衛', { cost: 1, usesHand: '火焰護盾' }),
      opt('d', '直接兩隻一起攻擊', '一隻被擋、一隻命中', {}),
    ],
    explanation: '巨像召喚費用不足，BP 強化不造成生命傷害，直接攻擊只命中 1 點。熔岩爆裂經火焰精靈折抵實付 2 費剛好付得起，破壞守衛後兩隻符號 1 全中，2 點斬殺。',
  },
  {
    id: 'puzzle-16', title: '最終決戰', difficulty: '高階',
    intro: '生命 5、兩隻攔截者、三隻攻擊者——這是最後一回合。',
    board: {
      myLife: 1, oppLife: 5, reserve: 5,
      myField: [sp('蒼穹龍騎士', 10000, 4, 2), sp('深淵魔將', 9000, 3, 2), sp('疾風遊俠', 4000, 1, 1)],
      oppField: [sp('神殿守衛甲', 8000, 3, 2), sp('神殿守衛乙', 8000, 3, 2)],
      hand: [hand('天崩地裂', 5, '破壞對手全部精靈'), hand('單體消滅', 3, '破壞對手 1 隻精靈'), hand('全軍強化', 4, '我方全部精靈符號 +1'), hand('隕石雨', 5, '給予對手生命 3 點傷害')],
    },
    options: [
      opt('a', '「單體消滅」拆一隻守衛後攻擊', '三隻對一隻攔截者', { cost: 3, usesHand: '單體消滅', removeBlockers: 1 }),
      opt('b', '「全軍強化」符號全 +1 後攻擊', '符號 3+3+2', { cost: 4, usesHand: '全軍強化', symbolBoostAll: 1 }),
      opt('c', '「隕石雨」直傷 3 點加攻擊', '直傷＋漏過去的 1 點', { cost: 5, usesHand: '隕石雨', directDamage: 3 }),
      opt('d', '「天崩地裂」清光守衛後全體攻擊', '2+2+1 全數命中', { cost: 5, usesHand: '天崩地裂', removeBlockers: 2 }),
    ],
    explanation: '拆一隻命中 2+1=3 點、全軍強化被擋兩隻只剩 2 點、隕石雨加漏網共 4 點，都差一點。天崩地裂清光攔截者，2+2+1=5 點全數命中，完美斬殺。',
  },
];

export function getPuzzleById(id) {
  return DAILY_PUZZLES.find((p) => p.id === id) || null;
}

// 日期種子與選題：epoch 天數輪替保證連續日子不重複；
// 種子（hash）用來洗選項順序。
export function puzzleSeedForDate(dateKey) {
  return hashString(`bs-daily-puzzle:${dateKey}`);
}

export function puzzleIndexForDate(dateKey) {
  const key = isDateKey(dateKey) ? dateKey : dateKeyOf();
  const epochDay = Math.floor(Date.parse(`${key}T00:00:00Z`) / 86400000);
  return ((epochDay % DAILY_PUZZLES.length) + DAILY_PUZZLES.length) % DAILY_PUZZLES.length;
}

// 回傳當日題目（淺拷貝＋選項依種子洗牌，不動原資料）。
export function puzzleForDate(dateKey = dateKeyOf()) {
  const key = isDateKey(dateKey) ? dateKey : dateKeyOf();
  const puzzle = DAILY_PUZZLES[puzzleIndexForDate(key)];
  const rng = mulberry32(puzzleSeedForDate(key));
  const options = [...puzzle.options];
  for (let i = options.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [options[i], options[j]] = [options[j], options[i]];
  }
  return { ...puzzle, dateKey: key, options };
}

function mergeEffects(list) {
  const merged = {
    cost: 0, coreGain: 0, directDamage: 0, removeBlockers: 0,
    destroyBlockersMaxBp: null, exhaustBlockers: 0, exhaustBlockersMaxBp: null,
    addAttackers: [], refresh: [], symbolBoostOne: 0, symbolBoostAll: 0,
    unblockableOne: 0, usesHand: [],
  };
  for (const e of list) {
    if (!e) continue;
    merged.cost += e.cost || 0;
    merged.coreGain += e.coreGain || 0;
    merged.directDamage += e.directDamage || 0;
    merged.removeBlockers += e.removeBlockers || 0;
    merged.exhaustBlockers += e.exhaustBlockers || 0;
    if (Number.isFinite(e.destroyBlockersMaxBp)) {
      merged.destroyBlockersMaxBp = Math.max(merged.destroyBlockersMaxBp ?? -1, e.destroyBlockersMaxBp);
    }
    if (Number.isFinite(e.exhaustBlockersMaxBp)) {
      merged.exhaustBlockersMaxBp = Math.max(merged.exhaustBlockersMaxBp ?? -1, e.exhaustBlockersMaxBp);
    }
    merged.addAttackers.push(...(e.addAttackers || []));
    merged.refresh.push(...(e.refresh || []));
    merged.symbolBoostOne += e.symbolBoostOne || 0;
    merged.symbolBoostAll += e.symbolBoostAll || 0;
    merged.unblockableOne += e.unblockableOne || 0;
    if (e.usesHand) merged.usesHand.push(...[].concat(e.usesHand));
  }
  return merged;
}

function computeDamage(board, effects) {
  const attackers = (board.myField || [])
    .filter((s) => !s.exhausted || effects.refresh.includes(s.name))
    .map((s) => ({ name: s.name, symbol: s.symbol || 1 }));
  for (const a of effects.addAttackers) attackers.push({ name: a.name, symbol: a.symbol || 1 });
  if (effects.symbolBoostAll) for (const a of attackers) a.symbol += effects.symbolBoostAll;
  attackers.sort((x, y) => y.symbol - x.symbol);
  if (effects.symbolBoostOne && attackers.length) attackers[0].symbol += effects.symbolBoostOne;
  attackers.sort((x, y) => y.symbol - x.symbol);

  let blockers = (board.oppField || []).filter((s) => !s.exhausted);
  const removedByBp = blockers.filter((s) =>
    (effects.destroyBlockersMaxBp !== null && s.bp <= effects.destroyBlockersMaxBp)
    || (effects.exhaustBlockersMaxBp !== null && s.bp <= effects.exhaustBlockersMaxBp)).length;
  const blockersLeft = Math.max(0,
    blockers.length - removedByBp - effects.removeBlockers - effects.exhaustBlockers);

  const unblockable = attackers.slice(0, effects.unblockableOne);
  const blockable = attackers.slice(effects.unblockableOne);
  const blocked = blockable.slice(0, blockersLeft);
  const unblocked = [...unblockable, ...blockable.slice(blockersLeft)];
  const damage = unblocked.reduce((s, a) => s + a.symbol, 0) + effects.directDamage;
  return { damage, attackers, blocked, unblocked, blockersLeft };
}

/**
 * 判定選擇：chosenActions 可為選項 id 字串、id 陣列（組合行動，效果
 * 合併、費用相加）、或選項物件本身。
 * 回傳 { valid, lethal/correct, damage, oppLife, blocked, unblocked,
 *        reasons, explanation }
 */
export function checkPuzzleSolution(puzzle, chosenActions) {
  const board = puzzle?.board || {};
  const oppLife = board.oppLife ?? 0;
  const chosen = [].concat(chosenActions ?? []);
  const reasons = [];
  const effectsList = [];
  for (const choice of chosen) {
    const option = typeof choice === 'string'
      ? (puzzle?.options || []).find((o) => o.id === choice)
      : choice;
    if (!option || typeof option !== 'object' || !option.effects) {
      reasons.push(`未知行動：${typeof choice === 'string' ? choice : '(無效選項)'}`);
      continue;
    }
    effectsList.push(option.effects);
  }
  const effects = mergeEffects(effectsList);

  const handNames = new Set((board.hand || []).map((c) => c.name));
  for (const name of effects.usesHand) {
    if (!handNames.has(name)) reasons.push(`手牌裡沒有「${name}」`);
  }
  const reserve = board.reserve ?? 0;
  if (effects.cost > reserve + effects.coreGain) {
    reasons.push(`費用 ${effects.cost} 超過儲備核心 ${reserve}，打不出來`);
  }
  for (const name of effects.refresh) {
    const target = (board.myField || []).find((s) => s.name === name);
    if (!target) reasons.push(`場上沒有「${name}」可以回復`);
    else if (!target.exhausted) reasons.push(`「${name}」本來就沒疲勞，不需要回復`);
  }

  const baseline = computeDamage(board, mergeEffects([]));
  if (reasons.length) {
    return {
      valid: false, lethal: false, correct: false,
      damage: baseline.damage, oppLife,
      blocked: baseline.blocked.map((a) => a.name),
      unblocked: baseline.unblocked.map((a) => a.name),
      reasons, explanation: puzzle?.explanation || '',
    };
  }
  const result = computeDamage(board, effects);
  const lethal = result.damage >= oppLife;
  if (!lethal) {
    reasons.push(`造成 ${result.damage} 點傷害，對手生命 ${oppLife}，還差 ${oppLife - result.damage} 點`);
    if (result.blocked.length) {
      reasons.push(`被攔截：${result.blocked.map((a) => `${a.name}（符號 ${a.symbol}）`).join('、')}`);
    }
  }
  return {
    valid: true, lethal, correct: lethal,
    damage: result.damage, oppLife,
    blocked: result.blocked.map((a) => a.name),
    unblocked: result.unblocked.map((a) => a.name),
    reasons, explanation: puzzle?.explanation || '',
  };
}

// 題目自洽檢查（測試與未來加題時用）：恰好一個選項斬殺、
// 開局不動手不能直接斬殺、選項 id 不重複。
export function validatePuzzle(puzzle) {
  const errors = [];
  if (!puzzle?.board || !Array.isArray(puzzle.options) || puzzle.options.length < 3) {
    return { valid: false, errors: ['題目缺少 board 或選項少於 3 個'], lethalOptionIds: [] };
  }
  const ids = puzzle.options.map((o) => o.id);
  if (new Set(ids).size !== ids.length) errors.push('選項 id 重複');
  const lethalOptionIds = puzzle.options
    .filter((o) => checkPuzzleSolution(puzzle, o.id).lethal)
    .map((o) => o.id);
  if (lethalOptionIds.length !== 1) {
    errors.push(`能斬殺的選項應恰好 1 個，實際 ${lethalOptionIds.length} 個（${lethalOptionIds.join(',') || '無'}）`);
  }
  const baseline = computeDamage(puzzle.board, mergeEffects([]));
  if (baseline.damage >= puzzle.board.oppLife) errors.push('開局直接攻擊就能斬殺，題目無意義');
  return { valid: errors.length === 0, errors, lethalOptionIds };
}

// ---------------- 進度（localStorage，可注入 storage） ----------------
function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function cleanPuzzleDay(key, raw) {
  if (!isDateKey(key) || !raw || typeof raw !== 'object') return null;
  return {
    dateKey: key,
    puzzleId: typeof raw.puzzleId === 'string' ? raw.puzzleId : null,
    solved: raw.solved === true,
    attempts: Number.isFinite(raw.attempts) && raw.attempts > 0 ? Math.floor(raw.attempts) : 0,
    solvedAt: typeof raw.solvedAt === 'string' ? raw.solvedAt : null,
  };
}

export function loadPuzzleProgress(storage = defaultStorage()) {
  if (!storage) return {};
  try {
    const parsed = JSON.parse(storage.getItem(DAILY_PUZZLE_KEY) || 'null');
    const days = parsed && typeof parsed === 'object' ? parsed.days : null;
    if (!days || typeof days !== 'object') return {};
    const out = {};
    for (const [key, value] of Object.entries(days)) {
      const rec = cleanPuzzleDay(key, value);
      if (rec) out[key] = rec;
    }
    return out;
  } catch {
    return {};
  }
}

function savePuzzleProgress(days, storage) {
  if (!storage) return false;
  try {
    storage.setItem(DAILY_PUZZLE_KEY, JSON.stringify({ version: 1, days }));
    return true;
  } catch {
    return false;
  }
}

// 記錄一次嘗試；solved=true 時標記當日完成（已完成不覆寫 solvedAt，
// 之後的練習嘗試仍累計 attempts）。
export function recordPuzzleAttempt({ dateKey, puzzleId, solved } = {}, storage = defaultStorage()) {
  const key = isDateKey(dateKey) ? dateKey : dateKeyOf();
  const days = loadPuzzleProgress(storage);
  const prev = days[key] || { dateKey: key, puzzleId: puzzleId || null, solved: false, attempts: 0, solvedAt: null };
  const next = {
    ...prev,
    puzzleId: puzzleId || prev.puzzleId,
    attempts: prev.attempts + 1,
    solved: prev.solved || solved === true,
    solvedAt: prev.solvedAt || (solved === true ? new Date().toISOString() : null),
  };
  days[key] = next;
  savePuzzleProgress(days, storage);
  return { record: next, days };
}

// 連勝：連續完成天數（今天還沒完成時算到昨天，不歸零顯示）。
export function computePuzzleStreak(days, todayKey = dateKeyOf()) {
  if (!days || !isDateKey(todayKey)) return 0;
  let cursor = days[todayKey]?.solved ? todayKey : shiftDateKey(todayKey, -1);
  let streak = 0;
  while (cursor && days[cursor]?.solved) {
    streak++;
    cursor = shiftDateKey(cursor, -1);
  }
  return streak;
}

export function puzzleStats(days, todayKey = dateKeyOf()) {
  const records = Object.values(days || {});
  return {
    solvedTotal: records.filter((r) => r.solved).length,
    streak: computePuzzleStreak(days, todayKey),
    todaySolved: !!days?.[todayKey]?.solved,
    todayAttempts: days?.[todayKey]?.attempts || 0,
  };
}

// ---------------- 渲染（供 app 接線） ----------------
const escHtml = (v) => String(v ?? '').replace(/[&<>"']/g,
  (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

function fieldLine(list) {
  if (!list?.length) return '（無）';
  return list.map((s) => `${escHtml(s.name)} BP${s.bp}・核心${s.cores}・符號${s.symbol}${s.exhausted ? '・疲勞' : ''}`).join('｜');
}

/**
 * 渲染當日謎題到 container。
 * ctx: { dateKey?, storage?, onSolve?(result, puzzle), onWrong?(result, puzzle),
 *        playSound?(name) }（playSound 未給時用 sound.js 的 playSound）
 * 回傳 { puzzle, rerender }。
 */
export function renderDailyPuzzle(container, ctx = {}) {
  if (!container) return null;
  const dateKey = isDateKey(ctx.dateKey) ? ctx.dateKey : dateKeyOf();
  const puzzle = puzzleForDate(dateKey);
  const storage = ctx.storage !== undefined ? ctx.storage : defaultStorage();
  const emitSound = typeof ctx.playSound === 'function' ? ctx.playSound : playSound;
  let revealed = false;
  let feedback = '';

  function render() {
    const days = loadPuzzleProgress(storage);
    const stats = puzzleStats(days, dateKey);
    const solved = stats.todaySolved;
    const b = puzzle.board;
    container.innerHTML = `
      <div class="daily-puzzle">
        <h3>🧩 每日謎題殘局（${escHtml(dateKey)}）</h3>
        <p class="hint-small batch62-guide">${escHtml(puzzleGuide({ todaySolved: solved, revealed, attempts: stats.todayAttempts, streak: stats.streak, solvedTotal: stats.solvedTotal }))}</p>
        <p class="hint-small">連勝 ${stats.streak} 天・累計完成 ${stats.solvedTotal} 題${solved ? '・✅ 今日已完成' : ''}・今日嘗試 ${stats.todayAttempts} 次</p>
        <h4>${escHtml(puzzle.title)}（${escHtml(puzzle.difficulty)}）</h4>
        <p>${escHtml(puzzle.intro)}</p>
        <div class="daily-puzzle-board">
          <div>🎯 目標：一回合斬殺（對手生命 ${b.oppLife}）</div>
          <div>我方生命 ${b.myLife}・儲備核心 ${b.reserve}</div>
          <div>我方場上：${fieldLine(b.myField)}</div>
          <div>對手場上：${fieldLine(b.oppField)}</div>
          <div>手牌：${b.hand.map((c) => `${escHtml(c.name)}（${c.cost}費：${escHtml(c.text)}）`).join('｜') || '（無）'}</div>
        </div>
        <div class="daily-puzzle-options">
          ${puzzle.options.map((o) => `
            <button type="button" class="daily-puzzle-option" data-puzzle-option="${escHtml(o.id)}" ${solved || revealed ? 'disabled' : ''}>
              ${escHtml(o.label)}<span class="hint-small">（${escHtml(o.detail)}）</span>
            </button>`).join('')}
        </div>
        ${feedback ? `<p class="daily-puzzle-feedback" aria-live="polite">${escHtml(feedback)}</p>` : ''}
        ${solved || revealed
          ? `<p class="daily-puzzle-explanation">💡 解法：${escHtml(puzzle.explanation)}</p>`
          : '<button type="button" class="daily-puzzle-giveup">放棄看解法（不計完成）</button>'}
      </div>`;
    container.querySelectorAll('[data-puzzle-option]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const result = checkPuzzleSolution(puzzle, btn.dataset.puzzleOption);
        recordPuzzleAttempt({ dateKey, puzzleId: puzzle.id, solved: result.lethal }, storage);
        if (result.lethal) {
          feedback = `🎉 斬殺成功！造成 ${result.damage} 點傷害（對手生命 ${result.oppLife}）。`;
          try { emitSound('puzzleClear'); } catch { /* 音效失敗不擋 UI */ }
          ctx.onSolve?.(result, puzzle);
        } else {
          feedback = `❌ 還沒斬殺：${result.reasons.join('；')}。再想想！`;
          try { emitSound('error'); } catch { /* 同上 */ }
          ctx.onWrong?.(result, puzzle);
        }
        render();
      });
    });
    container.querySelector('.daily-puzzle-giveup')?.addEventListener('click', () => {
      revealed = true;
      feedback = '已顯示解法，明天再挑戰（放棄不計完成、連勝中斷）。';
      render();
    });
  }
  render();
  return { puzzle, rerender: render };
}

export const initDailyPuzzle = renderDailyPuzzle;
