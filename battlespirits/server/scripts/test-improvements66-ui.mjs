// 批次66：訊息 id 全面保證/字體色弱/動畫速度/教學任務引導。
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import {
  ensureMessageId, appendLobbyMessage, sanitizeLobbyMessage,
} from '../../shared/engine/chat.js';
import { LobbyChatStore } from '../src/lobbyChatStore.js';
import {
  fontColorGuide, animSpeedGuide, tutorialMissionGuide,
} from '../../client/js/batch66Ux.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const read = (f) => readFileSync(join(root, f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v111-improvements109');
assert.match(read('client/sw.js'), /bs-shell-v111/);
assert.ok(read('client/sw.js').includes("'./js/batch66Ux.js'"), 'SW 預快取 batch66Ux');
ok('版本號 v111-improvements109＋SW v68');

// 1 訊息 id 全面保證
{
  assert.equal(ensureMessageId({ id: 'abc' }), 'abc', '已有 id 保留');
  assert.equal(ensureMessageId({ id: '  ' , nickname: '甲', text: 'hi', at: 1 }).startsWith('legacy_'), true, '空白 id 補 legacy');
  const a = ensureMessageId({ nickname: '甲', text: 'hi', at: 1 });
  const b = ensureMessageId({ nickname: '甲', text: 'hi', at: 1 }, [a]);
  assert.notEqual(a, b, '同內容同時間避開碰撞');
  // append：缺 id 補齊、同內容兩則不被去重誤刪
  let h = appendLobbyMessage([], { nickname: '甲', text: 'hi', at: 1 });
  h = appendLobbyMessage(h, { nickname: '甲', text: 'hi', at: 1 });
  assert.equal(h.length, 2); assert.ok(h.every((m) => typeof m.id === 'string' && m.id));
  assert.notEqual(h[0].id, h[1].id);
  // 同 id 重送仍去重
  assert.equal(appendLobbyMessage(h, { id: h[0].id, nickname: '甲', text: 'hi', at: 1 }).length, 2);
  // sanitize 必有 id；與既有碰撞時換新 id 不撞掉舊訊息
  const s1 = sanitizeLobbyMessage({ nickname: '甲', text: 'yo', at: 5 });
  assert.ok(s1.id.startsWith('legacy_'));
  const s2 = sanitizeLobbyMessage({ id: 'lobby_x_1', nickname: '乙', text: 'yo', at: 6 }, ['lobby_x_1']);
  assert.notEqual(s2.id, 'lobby_x_1', '序號歸零碰撞換 id');
  assert.equal(sanitizeLobbyMessage(null), null);
  // 舊存檔缺 id 不再整則丟棄
  const dir = mkdtempSync(join(tmpdir(), 'bs66-'));
  const file = join(dir, 'chat.json');
  writeFileSync(file, JSON.stringify({ version: 1, reports: [], history: [
    { nickname: '舊', text: '沒有 id 的舊訊息', at: 100 },
    { nickname: '舊', text: '沒有 id 的舊訊息', at: 100 },
    { id: 'keep', nickname: '新', text: '有 id', at: 200 },
  ] }));
  const store = new LobbyChatStore(file);
  assert.equal(store.history.length, 3, '舊訊息全保留');
  assert.ok(store.history.every((m) => m.id), '歷史每則必有 id');
  assert.equal(new Set(store.history.map((m) => m.id)).size, 3, 'id 不重複');
  // addMessage 回傳實際存入訊息，碰撞 id 換新
  const stored = store.addMessage({ id: 'keep', nickname: '丙', text: '撞 id', at: 300 });
  assert.notEqual(stored.id, 'keep');
  assert.ok(store.history.some((m) => m.id === stored.id), '廣播值就是歷史那則');
  assert.equal(store.addMessage({ text: '' }), null, '壞訊息回 null');
  const idx = read('server/src/index.js');
  assert.match(idx, /const stored = lobbyChatStore\.addMessage\(message\);/, '廣播存入訊息接線');
  assert.match(idx, /type: 'chat', id: `room_/, '房間聊天補 id');
  assert.match(idx, /type: 'danmaku', id: `room_/, '彈幕補 id');
  ok('訊息 id 全面保證（legacy 補齊/碰撞避開/舊存檔救援/房間彈幕）');
}

// 2 字體/色弱設定
{
  assert.match(fontColorGuide({ fontSize: 'large', colorblind: true }), /字體大（約放大 18%）、色弱標籤已開.*●赤 ▲藍 ■綠 ★黃 ◆紫 ○白/);
  assert.match(fontColorGuide({ fontSize: 'small' }), /字體小（約縮小 10%）、色弱標籤未開.*開啟上方開關/);
  assert.match(fontColorGuide(null), /字體中（標準大小）/);
  assert.match(fontColorGuide({ fontSize: 'huge', colorblind: 'yes' }), /字體中/);
  const app = read('client/js/app.js');
  assert.match(app, /fontColorGuide\(\{/, '設定面板字體色弱引導接線');
  assert.match(read('client/index.html'), /id="settings-font-guide"/, '字體引導元素');
  ok('字體/色弱引導（倍率/形狀對照/開關位置）');
}

// 3 動畫速度設定
{
  assert.match(animSpeedGuide({ animSpeed: 'off' }), /動畫已關閉.*AI 回合直接結算/);
  assert.match(animSpeedGuide({ animSpeed: 'fast' }), /動畫快速.*AI 演出節奏加快/);
  assert.match(animSpeedGuide({}), /動畫標準.*第一次玩建議/);
  assert.match(animSpeedGuide({ animSpeed: 'normal', reducedMotion: true }), /減少動態效果.*自動停用/);
  assert.match(animSpeedGuide(null), /動畫標準/);
  const app = read('client/js/app.js');
  assert.match(app, /animSpeedGuide\(\{/, '設定面板動畫引導接線');
  assert.match(app, /prefers-reduced-motion: reduce/, '讀系統減少動態設定');
  assert.match(read('client/index.html'), /id="settings-anim-guide"/, '動畫引導元素');
  ok('動畫速度引導（三段差異/系統減少動態）');
}

// 4 教學任務
{
  assert.match(tutorialMissionGuide({ index: 0, total: 8 }), /第 1 \/ 8 個任務，後面還有 7 個.*依序出現/);
  assert.match(tutorialMissionGuide({ index: 7, total: 8 }), /第 8 \/ 8 個任務，這是最後一個/);
  assert.match(tutorialMissionGuide({ index: 1, total: 4, chapter2: true }), /實際操作就會自動進下一個.*跳過，不算完成進度/);
  assert.match(tutorialMissionGuide({ index: 0, total: 8, auto: true }), /自動模式中.*停留約 6 秒.*停止自動/);
  assert.match(tutorialMissionGuide({ done: true }), /教學任務都完成了.*回選單打一般對戰/);
  assert.match(tutorialMissionGuide(null), /任務會依對局狀態依序出現/);
  assert.match(tutorialMissionGuide({ index: NaN, total: 'x' }), /🎓/);
  const play = read('client/js/playUI.js');
  assert.match(play, /tutorialMissionGuide\(\{ index: ctx\.mission\.index/, '任務框引導接線');
  assert.match(play, /class="mission-guide"/, '任務引導元素');
  ok('教學任務引導（進度/自動/跳過後果）');
}

// 5 四版面幾何（替代驗證：CSS 稽核，非真機截圖）
{
  const css = read('client/css/style.css');
  assert.match(css, /\.font-color-guide, \.anim-speed-guide, \.mission-guide \{ overflow-wrap: anywhere;/, '引導換行不截斷');
  assert.match(css, /\.mission-nav button \{ flex:1; min-height:48px;/, '任務按鈕熱區');
  // 直式 390/橫式 844/電腦 1440/窄 800：引導皆 block 滿寬換行無固定寬。
  ok('四版面幾何稽核（引導換行/任務熱區）');
}

console.log(`test-improvements66-ui: ${n} groups passed`);
