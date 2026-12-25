// 批次65：聊天未讀精確計算／同步跨裝置狀態／音效 BGM／鍵盤與螢幕閱讀器引導。
// 純函式，無 DOM；UI 由 playUI.js/deckUI.js/statsUI.js/app.js 接線。

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
};
const text = (v, max = 24) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/**
 * 聊天未讀精確計算（批次64 以可見訊息數差估算，靜音過濾或歷史
 * 上限淘汰時會少算）：改以「最後已讀訊息 id」為界，逐則判定。
 * - 只計看得見的（未靜音、非自己發的）訊息，靜音者不灌未讀。
 * - lastReadId 已被歷史上限淘汰（不在清單內）時，未讀為可見訊息
 *   全數並標 truncated=true（實際可能更多，不假裝精確到個位）。
 * - 訊息無 id 時以索引位置退化判定（舊資料相容）。
 * 回傳 { unread, truncated, lastVisibleId }。
 */
export function chatUnreadState(_opts = {}) {
  const { messages = [], lastReadId = null, mutedNicknames = [], myName = '' } = _opts || {};
  const list = Array.isArray(messages) ? messages.filter((m) => m && typeof m === 'object') : [];
  const muted = new Set((Array.isArray(mutedNicknames) ? mutedNicknames : []).map((n) => String(n)));
  const mine = text(myName, 64);
  const visible = list.filter((m) => {
    const who = String(m.nickname || '');
    return who !== mine && !muted.has(who);
  });
  const lastVisibleId = visible.length ? (visible[visible.length - 1].id ?? null) : null;
  if (lastReadId === null || lastReadId === undefined || lastReadId === '') {
    // 從未標記已讀（初載歷史）：不把歷史全算未讀，只回報最新 id 供標記。
    return { unread: 0, truncated: false, lastVisibleId };
  }
  const idx = list.findIndex((m) => m.id === lastReadId);
  if (idx === -1) {
    return { unread: visible.length, truncated: visible.length > 0, lastVisibleId };
  }
  const after = new Set(list.slice(idx + 1));
  return {
    unread: visible.filter((m) => after.has(m)).length,
    truncated: false,
    lastVisibleId,
  };
}

/** 未讀跳轉鈕文案：淘汰截斷時用「至少 N 則」不假裝精確。 */
export function chatUnreadLabel(_opts = {}) {
  const { unread = 0, truncated = false } = _opts || {};
  const un = num(unread);
  if (!un) return '↓ 回到最新訊息';
  return truncated
    ? `↓ 回到最新訊息（至少 ${un} 則新訊息）`
    : `↓ 回到最新訊息（${un} 則新訊息）`;
}

/**
 * 同步跨裝置狀態提示（批次64 只記本機上次同步時間，換裝置玩過
 * 這台不會知道）：依本機紀錄的裝置標籤與距今時間給下一步——
 * 久未同步先下載合併再上傳，避免舊進度蓋掉另一台的新紀錄；
 * 紀錄來自其他裝置標籤時明示來源。合併本身不覆蓋較新紀錄，
 * 這裡講的是操作順序建議，不改變同步邏輯。
 */
export function crossDeviceSyncGuide(_opts = {}) {
  const {
    hasCode = false, lastSyncAt = 0, lastAction = '', lastDevice = '',
    thisDevice = '', now = 0,
  } = _opts || {};
  if (!hasCode) return '📱 換裝置前先在這台產生同步碼並上傳備份，新裝置輸入同一組碼下載還原即可。';
  const last = num(lastSyncAt); const cur = num(now);
  const from = text(lastDevice, 32); const here = text(thisDevice, 32);
  if (from && here && from !== here) {
    return `📱 上次同步紀錄來自「${from}」：這台先按下載合併拿到最新進度，玩完再上傳備份。`;
  }
  if (last && cur && cur - last > 24 * 3600 * 1000) {
    const days = Math.floor((cur - last) / (24 * 3600 * 1000));
    return `📱 這台已 ${days} 天沒同步：若在其他裝置玩過，先下載合併再上傳，避免舊進度蓋掉新紀錄。`;
  }
  if (lastAction === 'download') {
    return '📱 已下載合併其他裝置的進度：這台玩完記得上傳備份，另一台下載就能接著玩。';
  }
  if (last) return '📱 這台最近已同步：換裝置時輸入同一組同步碼下載還原，牌組與戰績都會跟過去。';
  return '📱 已有同步碼但這台還沒同步過：先下載合併確認雲端進度，再決定要不要上傳。';
}

/** 裝置標籤：由 userAgent 粗分手機/平板/電腦，不收集型號細節。 */
export function deviceLabel(ua = '') {
  const s = String(ua || '');
  if (/iPad|Tablet/i.test(s)) return '平板';
  if (/iPhone/i.test(s)) return 'iPhone';
  if (/Android/i.test(s)) return /Mobile/i.test(s) ? 'Android 手機' : 'Android 平板';
  if (/Macintosh|Mac OS/i.test(s)) return 'Mac 電腦';
  if (/Windows/i.test(s)) return 'Windows 電腦';
  return '這台裝置';
}

/**
 * 音效/BGM 引導：分清音效（操作回饋）與背景音樂（場景曲目），
 * 講清靜音連動（靜音暫停音樂）、拉音量自動開啟、首次互動才出聲
 * （瀏覽器自動播放政策），避免玩家以為壞掉。
 */
export function soundBgmGuide(_opts = {}) {
  const { muted = false, soundVolume = null, bgm = false, bgmVolume = null } = _opts || {};
  const sv = soundVolume === null || soundVolume === undefined ? NaN : Number(soundVolume);
  const bv = bgmVolume === null || bgmVolume === undefined ? NaN : Number(bgmVolume);
  const sp = Number.isFinite(sv) ? Math.round(Math.min(1, Math.max(0, sv)) * 100) : 70;
  const bp = Number.isFinite(bv) ? Math.round(Math.min(1, Math.max(0, bv)) * 100) : 35;
  if (muted) return '🔇 目前靜音：音效與背景音樂都不出聲，取消靜音或拉高音量就會恢復。';
  if (sp <= 0 && !bgm) return '🔊 音效音量是 0、背景音樂也關著：拉高任一滑桿就會自動開啟，第一次點畫面後才會出聲。';
  if (bgm && bp <= 0) return '🎵 背景音樂開著但音量是 0：拉高音樂滑桿就聽得到，換分頁會自動換場景曲目。';
  if (bgm) return `🎵 音效 ${sp}%、背景音樂 ${bp}%：音樂依場景換曲（大廳/對戰），靜音會連音樂一起暫停。`;
  return `🔊 音效 ${sp}%、背景音樂關閉：開啟音樂後大廳與對戰各有曲目，第一次點畫面後才會出聲。`;
}

/**
 * 鍵盤/螢幕閱讀器引導：設定面板一處講清快捷鍵與朗讀行為，
 * 對戰選單已有鍵盤速查（批次19），這裡補「在哪聽得到什麼」。
 */
export function keyboardGuide(_opts = {}) {
  const { inBattle = false, fontSize = '', colorblind = false } = _opts || {};
  const extras = [
    fontSize === 'large' ? '字體已放大' : '',
    colorblind ? '色弱形狀標籤已開' : '',
  ].filter(Boolean).join('、');
  const tail = extras ? `目前${extras}。` : '字體與色弱標籤可在上方調整。';
  return inBattle
    ? `⌨️ 鍵盤：1~9 選手牌、Enter 操作、E 下一步、P 不用 Flash、L 紀錄、M 選單、Esc 關閉；螢幕閱讀器會朗讀回合與雙方生命。${tail}`
    : `⌨️ 對戰中可用鍵盤：1~9 選手牌、Enter 操作、E 下一步、P 不用 Flash、Esc 關閉面板；螢幕閱讀器會朗讀回合、生命與行動提示。${tail}`;
}
