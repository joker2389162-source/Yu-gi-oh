// 批次65：聊天未讀精確計算/同步跨裝置/音效BGM/鍵盤螢幕閱讀器引導。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { APP_VERSION } from '../../client/js/pwa.js';
import {
  chatUnreadState, chatUnreadLabel, crossDeviceSyncGuide, deviceLabel,
  soundBgmGuide, keyboardGuide,
} from '../../client/js/batch65Ux.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const read = (f) => readFileSync(join(root, f), 'utf-8');
let n = 0; const ok = (name) => { n++; console.log('ok -', name); };
assert.equal(APP_VERSION, 'v67-improvements65');
assert.match(read('client/sw.js'), /bs-shell-v67/);
assert.ok(read('client/sw.js').includes("'./js/batch65Ux.js'"), 'SW 預快取 batch65Ux');
ok('版本號 v67-improvements65＋SW v67');

// 1 聊天未讀精確計算
{
  const msgs = [
    { id: 'a', nickname: '甲', text: '1' },
    { id: 'b', nickname: '乙', text: '2' },
    { id: 'c', nickname: '我', text: '3' },
    { id: 'd', nickname: '吵', text: '4' },
    { id: 'e', nickname: '甲', text: '5' },
  ];
  // 已讀到 a：未讀 = b、e（自己 c 不計、靜音 d 不計）
  assert.deepEqual(chatUnreadState({ messages: msgs, lastReadId: 'a', mutedNicknames: ['吵'], myName: '我' }),
    { unread: 2, truncated: false, lastVisibleId: 'e' });
  // 已讀到最新：0
  assert.equal(chatUnreadState({ messages: msgs, lastReadId: 'e', myName: '我' }).unread, 0);
  // 已讀界被淘汰：可見全數＋truncated，不假裝精確
  const t = chatUnreadState({ messages: msgs, lastReadId: 'gone', mutedNicknames: ['吵'], myName: '我' });
  assert.equal(t.unread, 3); assert.equal(t.truncated, true);
  // 初載無已讀界：歷史不算未讀
  assert.equal(chatUnreadState({ messages: msgs, myName: '我' }).unread, 0);
  // hostile 安全
  assert.deepEqual(chatUnreadState(null), { unread: 0, truncated: false, lastVisibleId: null });
  assert.equal(chatUnreadState({ messages: 'x', lastReadId: 42 }).unread, 0);
  assert.match(chatUnreadLabel({ unread: 3 }), /回到最新訊息（3 則新訊息）/);
  assert.match(chatUnreadLabel({ unread: 3, truncated: true }), /至少 3 則/);
  assert.equal(chatUnreadLabel({}), '↓ 回到最新訊息');
  const play = read('client/js/playUI.js');
  assert.match(play, /lobbyChatLastReadId/, '已讀界接線');
  assert.match(play, /chatUnreadLabel\(\{ unread: lobbyChatUnread, truncated: lobbyChatUnreadTruncated \}\)/, '跳轉鈕文案接線');
  assert.doesNotMatch(play, /lobbyChatPrevVisible/, '舊估算已移除');
  ok('聊天未讀精確計算（id 界/靜音/自己/淘汰截斷）');
}

// 2 同步跨裝置狀態提示
{
  const now = 10 * 24 * 3600 * 1000;
  assert.match(crossDeviceSyncGuide({}), /產生同步碼並上傳備份/);
  assert.match(crossDeviceSyncGuide({ hasCode: true, lastSyncAt: now, lastDevice: 'iPhone', thisDevice: 'Windows 電腦', now }), /來自「iPhone」.*先按下載合併/);
  assert.match(crossDeviceSyncGuide({ hasCode: true, lastSyncAt: now - 3 * 24 * 3600 * 1000, now }), /已 3 天沒同步.*先下載合併再上傳/);
  assert.match(crossDeviceSyncGuide({ hasCode: true, lastSyncAt: now, lastAction: 'download', now }), /已下載合併.*上傳備份/);
  assert.match(crossDeviceSyncGuide({ hasCode: true, lastSyncAt: now, lastAction: 'upload', now }), /最近已同步/);
  assert.match(crossDeviceSyncGuide({ hasCode: true }), /還沒同步過.*先下載合併/);
  assert.match(crossDeviceSyncGuide(null), /同步碼/);
  assert.equal(deviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)'), 'iPhone');
  assert.equal(deviceLabel('Mozilla/5.0 (Linux; Android 14; Mobile)'), 'Android 手機');
  assert.equal(deviceLabel('Mozilla/5.0 (Windows NT 10.0)'), 'Windows 電腦');
  assert.equal(deviceLabel(''), '這台裝置');
  for (const f of ['client/js/deckUI.js', 'client/js/statsUI.js']) {
    const src = read(f);
    assert.match(src, /crossDeviceSyncGuide\(/, `${f} 跨裝置引導接線`);
    assert.match(src, /device: deviceLabel\(navigator\.userAgent\)/, `${f} 記錄裝置標籤`);
  }
  ok('同步跨裝置狀態提示（來源裝置/久未同步/先下載）');
}

// 3 音效/BGM 體驗
{
  assert.match(soundBgmGuide({ muted: true }), /目前靜音.*取消靜音/);
  assert.match(soundBgmGuide({ soundVolume: 0, bgm: false }), /音量是 0.*第一次點畫面後才會出聲/);
  assert.match(soundBgmGuide({ soundVolume: 0.7, bgm: true, bgmVolume: 0 }), /音樂開著但音量是 0/);
  assert.match(soundBgmGuide({ soundVolume: 0.7, bgm: true, bgmVolume: 0.35 }), /音效 70%、背景音樂 35%.*靜音會連音樂一起暫停/);
  assert.match(soundBgmGuide({ soundVolume: 0.5 }), /音效 50%、背景音樂關閉/);
  assert.match(soundBgmGuide(null), /音效 70%/);
  assert.match(soundBgmGuide({ soundVolume: NaN, bgmVolume: 'x' }), /音效 70%/);
  const app = read('client/js/app.js');
  assert.match(app, /soundBgmGuide\(\{/, '設定面板音效引導接線');
  assert.match(read('client/index.html'), /id="settings-sound-guide"/, '音效引導元素');
  ok('音效/BGM 引導（靜音連動/音量/首次互動）');
}

// 4 鍵盤/螢幕閱讀器
{
  assert.match(keyboardGuide({}), /1~9 選手牌.*E 下一步.*P 不用 Flash.*螢幕閱讀器會朗讀回合、生命與行動提示/);
  assert.match(keyboardGuide({ inBattle: true, fontSize: 'large', colorblind: true }), /L 紀錄、M 選單.*字體已放大、色弱形狀標籤已開/);
  assert.match(keyboardGuide(null), /鍵盤/);
  const app = read('client/js/app.js');
  assert.match(app, /keyboardGuide\(\{/, '設定面板鍵盤引導接線');
  assert.match(read('client/index.html'), /id="settings-keyboard-guide"/, '鍵盤引導元素');
  const play = read('client/js/playUI.js');
  assert.match(play, /aria-live="polite" aria-atomic="true"/, '戰場朗讀 live region 存在');
  assert.match(play, /bf-menu-keys/, '對戰選單鍵盤速查存在');
  ok('鍵盤/螢幕閱讀器引導（快捷鍵/朗讀/字體色弱狀態）');
}

// 5 四版面幾何（替代驗證：CSS 稽核，非真機截圖）
{
  const css = read('client/css/style.css');
  assert.match(css, /\.sound-bgm-guide, \.keyboard-guide \{ overflow-wrap: anywhere;/, '引導換行不截斷');
  // 直式 390 / 橫式 844 / 電腦 1440 / 窄 800：引導為 block 滿寬換行，
  // 無固定寬度，任何版面都不超寬；跳轉鈕熱區沿用批次64 44px。
  assert.match(css, /\.lobby-chat-jump \{ min-height: 44px;/, '未讀跳轉鈕熱區 44px');
  ok('四版面幾何稽核（引導換行/熱區）');
}

console.log(`test-improvements65-ui: ${n} groups passed`);
