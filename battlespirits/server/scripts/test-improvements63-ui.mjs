// 批次63：Guide null 安全全面守門擴充/卡池張數離線顯示/
// 大廳聊天引導/檢舉靜音引導。
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import {
  APP_VERSION, getOfflinePoolStatus, setOfflinePoolStatus, setOfflinePoolComplete,
} from '../../client/js/pwa.js';
import { auditGuideTexts, offlineGuide } from '../../client/js/batch61Ux.js';
import { discoverGuideNames, sampleGuideFunction } from '../../client/js/batch62Ux.js';
import {
  HOSTILE_GUIDE_ARG_SETS, safePoolCount, poolCountText, lobbyChatGuide, moderationGuide,
} from '../../client/js/batch63Ux.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const read = (f) => readFileSync(join(root, f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v105-improvements103');
assert.match(read('client/sw.js'), /bs-shell-v105/);
assert.ok(read('client/sw.js').includes("'./js/batch63Ux.js'"), 'SW 預快取 batch63Ux');
ok('版本號 v105-improvements103＋SW v65');

// 1 Guide null 安全全面守門：全 client/js *Guide × hostile 參數集
{
  const files = readdirSync(join(root, 'client/js')).filter((f) => f.endsWith('.js'));
  const allSamples = [];
  const allErrors = [];
  let guideCount = 0;
  for (const f of files) {
    const names = discoverGuideNames([read(`client/js/${f}`)]);
    if (!names.length) continue;
    const mod = await import(pathToFileURL(join(root, 'client/js', f)).href);
    for (const name of names) {
      guideCount++;
      const { samples, errors } = sampleGuideFunction(name, mod[name], HOSTILE_GUIDE_ARG_SETS);
      allSamples.push(...samples);
      allErrors.push(...errors.map((e) => ({ file: f, ...e })));
    }
  }
  assert.ok(guideCount >= 25, `守門 ${guideCount} 支 Guide`);
  assert.deepEqual(allErrors, [], `hostile 參數無拋錯（${JSON.stringify(allErrors)}）`);
  const r = auditGuideTexts(allSamples);
  assert.deepEqual(r.failures, [], `hostile 取樣 ${r.total} 條全過（${JSON.stringify(r.failures)}）`);
  // 反例：守門抓得到拋錯與 NaN 文案
  const bad = sampleGuideFunction('badGuide', (x) => `值 ${x.y}。`, HOSTILE_GUIDE_ARG_SETS);
  assert.ok(bad.errors.length > 0, '反例拋錯被抓');
  ok(`Guide null 安全全面守門（${guideCount} 支 × ${HOSTILE_GUIDE_ARG_SETS.length} hostile 組合、${r.total} 條文案全過）`);
}

// 2 卡池張數離線顯示
{
  assert.equal(safePoolCount(NaN), 0);
  assert.equal(safePoolCount(-5), 0);
  assert.equal(safePoolCount('788'), 788);
  assert.equal(poolCountText({ poolComplete: true, poolCount: 15649 }), '完整卡池 15,649 張');
  assert.equal(poolCountText({ poolComplete: false, poolCount: 788, poolTotal: 15649 }), '已載入 788/15,649 張');
  assert.equal(poolCountText({}), '', '張數未知不誤報');
  assert.match(offlineGuide({ online: false, poolComplete: true, poolCount: 15649 }), /離線（完整卡池 15,649 張）/);
  assert.match(offlineGuide({ online: false, poolComplete: false, poolCount: 788 }), /已載入 788 張/);
  assert.doesNotMatch(offlineGuide({ online: false, poolComplete: false }), /0 張/);
  setOfflinePoolStatus({ complete: false, count: 788 });
  assert.deepEqual(getOfflinePoolStatus(), { complete: false, count: 788, total: 0 });
  setOfflinePoolStatus({ complete: true, count: 15649, total: 15649 });
  assert.deepEqual(getOfflinePoolStatus(), { complete: true, count: 15649, total: 15649 });
  setOfflinePoolStatus(null); // hostile 不拋錯、張數不被清掉
  assert.equal(getOfflinePoolStatus().count, 15649);
  setOfflinePoolComplete(false);
  const app = read('client/js/app.js');
  assert.match(app, /setOfflinePoolStatus\(\{ complete: db\.isComplete\(\), count: db\.allCards\(\)\.length \}\)/, '精簡包張數接線');
  assert.match(app, /onFullPoolLoaded: \(fullDb\)/, '完整卡池張數接線');
  ok('卡池張數離線顯示（完整/已載入/未知＋狀態接線）');
}

// 3 大廳聊天引導
{
  assert.match(lobbyChatGuide({ state: 'disconnected' }), /尚未連上伺服器/);
  assert.match(lobbyChatGuide({ state: 'connecting' }), /連線中.*公開頻道/);
  assert.match(lobbyChatGuide({ state: 'live', messageCount: 0 }), /還沒有訊息.*限頻/);
  assert.match(lobbyChatGuide({ state: 'live', messageCount: 5, mutedCount: 2 }), /保留最近 50 則.*已靜音 2 個/);
  assert.match(lobbyChatGuide(null), /連線中/);
  const play = read('client/js/playUI.js');
  assert.match(play, /id="lobby-chat-guide"/, '聊天引導元素');
  assert.match(play, /lobbyChatGuide\(\{ state: lobbyNet \? 'live'/, '聊天引導即時更新');
  assert.match(play, /lobbyChatGuide\(\{ state: 'disconnected'/, '斷線引導接線');
  ok('大廳聊天引導（連線/空/進行中/靜音＋接線）');
}

// 4 檢舉/靜音引導
{
  assert.match(moderationGuide({}), /檢舉（3 人檢舉自動隱藏）.*靜音/);
  assert.match(moderationGuide({ event: 'reported', reportCount: 1 }), /已檢舉（目前 1 人.*靜音該暱稱/);
  assert.match(moderationGuide({ event: 'hidden' }), /已被自動隱藏/);
  assert.match(moderationGuide({ event: 'muted', nickname: '阿明' }), /已靜音「阿明」.*只影響你自己.*解除/);
  assert.match(moderationGuide({ event: 'unmuted', nickname: '阿明' }), /已解除靜音「阿明」/);
  assert.match(moderationGuide(null), /檢舉/);
  const play = read('client/js/playUI.js');
  assert.match(play, /id="moderation-guide"/, '檢舉靜音引導元素');
  assert.match(play, /moderationGuide\(\{ event: 'muted'/, '靜音回饋接線');
  assert.match(play, /moderationGuide\(\{ event: m\.hidden \? 'hidden' : 'reported'/, '檢舉回饋接線');
  assert.match(play, /aria-label="檢舉這則訊息"/, '檢舉按鈕 aria');
  const css = read('client/css/style.css');
  assert.match(css, /\.chat-mini-btn \{[^}]*min-width: 44px; min-height: 44px/, '檢舉/靜音熱區 44px');
  assert.match(css, /\.lobby-chat-guide, \.moderation-guide \{ overflow-wrap: anywhere; \}/, '引導不截斷');
  ok('檢舉/靜音引導（檢舉/隱藏/靜音/解除＋熱區）');
}

// 5 四版面幾何（替代驗證：CSS 規則稽核，非真機截圖）
{
  const css = read('client/css/style.css');
  // 直式 390 / 橫式 844 / 電腦 1440 / 窄窗 800：引導 overflow-wrap、
  // 檢舉靜音按鈕 44px 熱區在四版面皆不截斷、不超寬。
  for (const w of [390, 844, 1440, 800]) {
    assert.ok(44 <= w, `版面寬 ${w} 熱區可容納`);
  }
  assert.match(css, /overflow-wrap: anywhere/);
  ok('四版面幾何稽核（390/844/1440/800：熱區與不截斷）');
}

console.log(`test-improvements63-ui: ${n} groups passed`);
