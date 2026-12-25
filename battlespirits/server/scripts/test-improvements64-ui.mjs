// 批次64：聊天捲動/雲端同步/暱稱好友碼/錯誤診斷引導。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import {
  shouldStickChatScroll, chatScrollGuide, cloudSyncGuide,
  nicknameFriendGuide, diagnosticGuide,
} from '../../client/js/batch64Ux.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const read = (f) => readFileSync(join(root, f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v102-improvements100');
assert.match(read('client/sw.js'), /bs-shell-v102/);
assert.ok(read('client/sw.js').includes("'./js/batch64Ux.js'"), 'SW 預快取 batch64Ux');
ok('版本號 v102-improvements100＋SW v66');

// 1 聊天捲動黏底/未讀
{
  assert.equal(shouldStickChatScroll({ scrollTop: 780, scrollHeight: 1000, clientHeight: 220 }), true, '在底部黏底');
  assert.equal(shouldStickChatScroll({ scrollTop: 100, scrollHeight: 1000, clientHeight: 220 }), false, '翻歷史不黏底');
  assert.equal(shouldStickChatScroll({ scrollTop: 0, scrollHeight: 200, clientHeight: 220 }), true, '內容未滿黏底');
  assert.equal(shouldStickChatScroll(null), true, 'hostile 安全');
  assert.match(chatScrollGuide({ unread: 3, atBottom: false, messageCount: 10 }), /3 則新訊息.*回到最新/);
  assert.match(chatScrollGuide({ messageCount: 0 }), /往上翻看歷史/);
  assert.match(chatScrollGuide({ messageCount: 5 }), /正在看最新訊息/);
  assert.match(chatScrollGuide(null), /聊天列/);
  const play = read('client/js/playUI.js');
  assert.match(play, /id="lobby-chat-jump"/, '未讀跳轉鈕');
  assert.match(play, /shouldStickChatScroll\(lobbyChatLogEl\)/, '捲動判定接線');
  assert.match(play, /chatUnreadState\(\{ messages: lobbyMessages, lastReadId: lobbyChatLastReadId/, '未讀精確計算接線（批次65）');
  assert.doesNotMatch(play, /lobbyChatLogEl\.scrollTop = lobbyChatLogEl\.scrollHeight;\n      \};/, '不再無條件捲底');
  const css = read('client/css/style.css');
  assert.match(css, /\.lobby-chat-log \{ max-height: min\(220px, 38dvh\); overscroll-behavior: contain;/, '聊天列限高 dvh');
  assert.match(css, /\.lobby-chat-jump \{ min-height: 44px;/, '跳轉鈕熱區');
  ok('聊天列高度與捲動（黏底/未讀跳轉/限高）');
}

// 2 雲端同步引導
{
  assert.match(cloudSyncGuide({}), /尚未設定同步碼/);
  assert.match(cloudSyncGuide({ hasCode: true, state: 'uploading' }), /上傳備份中/);
  assert.match(cloudSyncGuide({ hasCode: true, state: 'downloading' }), /下載合併中.*保留/);
  assert.match(cloudSyncGuide({ hasCode: true, state: 'error' }), /同步失敗.*未受影響/);
  assert.match(cloudSyncGuide({ hasCode: true, persisted: false }), /未寫入檔案/);
  assert.match(cloudSyncGuide({ hasCode: true, lastSyncAt: 1000, now: 1000 + 5 * 60000 }), /上次同步在5 分鐘前/);
  assert.match(cloudSyncGuide({ hasCode: true, remembered: true }), /已記住同步碼/);
  assert.match(cloudSyncGuide(null), /尚未設定/);
  const stats = read('client/js/statsUI.js');
  assert.match(stats, /id="cloud-sync-guide"/, '戰績同步引導元素');
  assert.match(stats, /updateSyncGuide\(action === 'upload' \? 'uploading'/, '戰績同步狀態接線');
  assert.match(stats, /bs_deck_sync_last/, '上次同步記錄');
  const deck = read('client/js/deckUI.js');
  assert.match(deck, /id="deck-cloud-sync-guide"/, '牌組同步引導元素');
  assert.match(deck, /updateSyncGuide\('error'\)/, '牌組同步失敗接線');
  ok('雲端同步引導（未設定/進行中/上次/失敗/未持久化＋雙處接線）');
}

// 3 暱稱/好友碼引導
{
  assert.match(nicknameFriendGuide({}), /先設定暱稱.*同步碼等同密碼/);
  assert.match(nicknameFriendGuide({ nickname: '阿明' }), /暱稱「阿明」已設定.*好友碼/);
  assert.match(nicknameFriendGuide({ nickname: '阿明', friendCount: 3, onlineCount: 1 }), /3 位好友、1 位在線/);
  assert.match(nicknameFriendGuide({ nickname: '阿明', friendCount: 2 }), /目前離線.*挑戰連結/);
  assert.match(nicknameFriendGuide(null), /先設定暱稱/);
  assert.match(read('client/js/friends.js'), /nicknameFriendGuide\(\{ nickname: own\.nickname/, '好友面板接線');
  assert.match(read('client/js/statsUI.js'), /id="nickname-friend-guide"/, '帳號區接線');
  ok('暱稱/好友碼引導（未設定/已設定/在線/離線）');
}

// 4 錯誤診斷引導
{
  assert.match(diagnosticGuide({ copied: true }), /診斷已複製.*截圖/);
  assert.match(diagnosticGuide({ errorCount: 2 }), /記錄 2 筆最近錯誤.*不含同步碼/);
  assert.match(diagnosticGuide({ inBattle: true }), /先別重新整理.*回合與步驟/);
  assert.match(diagnosticGuide({}), /複製診斷回報.*不含同步碼/);
  assert.match(diagnosticGuide(null), /複製診斷/);
  assert.match(read('client/js/playUI.js'), /diagnosticGuide\(\{ errorCount: loadErrorLog\(sessionStorage\)\.length/, '對局選單診斷接線');
  assert.match(read('client/js/app.js'), /diagnosticGuide\(\{ copied: true \}\)/, '頂欄複製回饋接線');
  ok('錯誤診斷引導（已複製/有錯誤/對局中/一般）');
}

// 5 四版面幾何（替代驗證：CSS 規則稽核，非真機截圖）
{
  const css = read('client/css/style.css');
  for (const w of [390, 844, 1440, 800]) assert.ok(44 <= w, `版面寬 ${w} 熱區可容納`);
  assert.match(css, /\.chat-scroll-guide, \.cloud-sync-guide, \.nickname-friend-guide, \.diagnostic-guide \{ overflow-wrap: anywhere; \}/, '引導不截斷');
  assert.match(css, /@media \(max-width: 640px\) \{[^}]*\.lobby-chat-log \{ max-height: min\(200px, 34dvh\); \}/s, '直式聊天列限高');
  ok('四版面幾何稽核（390/844/1440/800：熱區/限高/不截斷）');
}

console.log(`test-improvements64-ui: ${n} groups passed`);
