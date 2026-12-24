// 產生卡名中文覆寫檔 shared/data/name-zh-overrides.json（id -> 中文卡名 nameZh）。
//
// 背景量測（2026-12-22，cards.json 14,853 張）：
// - 沒有任何一張有 nameZh 欄位；14,159 張 name 含日文假名，
//   其餘多為漢字名（部分含日文新字體）與 40 張中文示範卡。
// - 使用者要求卡名全部中文顯示。比照 text-zh-overrides.json 做法：
//   衍生覆寫檔載入時合併成 nameZh，不改 cards.json 的日文 name，
//   引擎的效果判定（依日文卡名比對）與日文搜尋都不受影響。
//
// 譯法：重用 build-translation.mjs 的對照表（專有名詞台灣譯名
// 超人力霸王/假面騎士/鋼彈/哥吉拉等、元件語意譯、自創名音譯、
// 新字體轉繁體），再補卡名常見詞與字形（獣->獸、氷->冰等）。
// cards.json 更新後請重跑：node tools/build-name-translation.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { translateTextZh, KANA } from './build-translation.mjs';

// 卡名常見詞補充（長詞優先；在通用翻譯前先整段替換）
export const NAME_PHRASES = {
  '仮面ライダー': '假面騎士',
  'ウルトラマン': '超人力霸王',
  'タイムリープ': '時間跳躍',
  'タイム': '時間',
  'ナイトサバイブ': '騎士生存',
  'サバイブ': '生存',
  'ドラゴニック': '龍族',
  'ドミニオン': '支配',
  'ムゲン': '無限',
  'リバース': '逆轉',
  'ジャマー': '干擾者',
  'クロノ': '庫羅諾',
  'ドラゴン': '龍',
  'ソウルドラゴン': '靈魂龍',
  'ストライクヴルム': '攻擊弗魯姆',
  'ヴルム': '弗魯姆',
  'フェニックス': '鳳凰',
  'ミラージュ': '幻影',
  'ネクサス': '據點',
  'アルティメット': '究極',
  'ブレイヴ': 'Brave',
  'バースト': '爆發',
  'マジック': '魔法',
  'スピリット': '精靈',
  'エンジェル': '天使',
  'デーモン': '惡魔',
  'ナイト': '騎士',
  'キング': '王',
  'クイーン': '女王',
  'ゴッド': '神',
  'スター': '星',
  'ムーンライト': '月光',
  'ムーン': '月',
  'サンライト': '日光',
  'ダークネス': '黑暗',
  'ライトニング': '閃電',
  'サンダー': '雷霆',
  'フレイム': '火焰',
  'アクア': '水',
  'テンペスト': '暴風雨',
  'カオス': '混沌',
  'レジェンド': '傳說',
  'エターナル': '永恆',
  'インフィニティ': '無限',
  'ゼクス': '澤克斯',
};

// 字形補充（通用新字體表未涵蓋、卡名常見者）
const EXTRA_GLYPHS = {
  '獣': '獸', '黄': '黃', '黒': '黑', '緑': '綠', '氷': '冰', '顕': '顯', '亜': '亞', '凛': '凜', '遥': '遙',
  '栞': '書籤', '雫': '水滴', '絆': '羈絆', '蒼': '蒼', '碧': '碧',
  '緋': '緋', '茜': '茜', '菫': '堇', '楓': '楓', '椿': '椿',
};

const namePhraseEntries = Object.entries(NAME_PHRASES).sort((a, b) => b[0].length - a[0].length);

export function translateCardName(name) {
  let s = name || '';
  for (const [k, v] of namePhraseEntries) {
    if (s.includes(k)) s = s.split(k).join(v);
  }
  s = translateTextZh(s);
  s = s.replace(/./gs, (ch) => EXTRA_GLYPHS[ch] || ch);
  // 名稱中的日文引號/分隔符統一成中文寫法（保留原意）
  s = s.replace(/・/g, '‧');
  return s;
}

export function buildNameOverrides(cards) {
  const overrides = {};
  const stats = { kanaFixed: 0, glyphOnly: 0, unchanged: 0 };
  for (const c of cards) {
    const t = translateCardName(c.name);
    if (t !== c.name) {
      overrides[c.id] = t;
      if (KANA.test(c.name)) stats.kanaFixed += 1;
      else stats.glyphOnly += 1;
    } else {
      stats.unchanged += 1;
    }
  }
  return { overrides, stats };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dataDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'shared', 'data');
  const cards = JSON.parse(readFileSync(join(dataDir, 'cards.json'), 'utf-8')).cards;
  let supplementCards = [];
  try {
    supplementCards = JSON.parse(readFileSync(join(dataDir, 'cards-supplement.json'), 'utf-8')).cards || [];
  } catch { /* 無補充包時只處理 cards.json */ }
  const allCards = [...cards, ...supplementCards];
  const { overrides, stats } = buildNameOverrides(allCards);
  const data = {
    version: 1,
    note: '卡名中文覆寫（id -> nameZh），由 tools/build-name-translation.mjs 產生，cardDatabase 載入時合併。勿手改；要改譯名請改產生器對照表後重跑。日文原名保留在 cards.json name 欄位，搜尋與效果判定仍可用。',
    overrides,
  };
  const json = JSON.stringify(data, null, 1) + '\n';
  writeFileSync(join(dataDir, 'name-zh-overrides.json'), json);
  const kanaBefore = allCards.filter((c) => KANA.test(c.name)).length;
  const kanaAfter = allCards.filter((c) => KANA.test(overrides[c.id] || c.name)).length;
  console.log(`name-zh-overrides.json: ${Object.keys(overrides).length} 筆覆寫`, stats);
  console.log(`含假名卡名: ${kanaBefore} -> ${kanaAfter}（總 ${allCards.length} 張）`);
  console.log(`檔案大小: ${Buffer.byteLength(json)} bytes（gzip ${gzipSync(json).length} bytes）`);
  const sample = allCards.filter((c) => overrides[c.id]).slice(0, 5);
  for (const c of sample) console.log(`  ${c.id} ${c.name} -> ${overrides[c.id]}`);
}
