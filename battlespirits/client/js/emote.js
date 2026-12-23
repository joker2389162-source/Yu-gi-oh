// 對局表情包與觀戰彈幕的 client 端（批次17）：
// - 表情定義與驗證在 shared/engine/chat.js（server 同一份白名單），
//   這裡只做顯示：表情按鈕列、彈幕漂浮層、client 端限頻預檢
//   （server 仍是權威限頻，client 預檢只是避免按了沒反應的困惑）。
// - 彈幕層是覆蓋在戰場上的 pointer-events:none 層，不擋操作；
//   同時最多保留 MAX_DANMAKU_ON_SCREEN 則，舊的先移除防洗版蓋屏。
// - 玩家可關閉彈幕顯示（bs_danmaku_off 本機設定），關閉只影響自己。
import {
  EMOTES, SPECTATOR_EMOTES, DANMAKU_MAX_LENGTH, DANMAKU_RATE_LIMIT,
  sanitizeDanmakuText,
} from '../../shared/engine/chat.js';

export { EMOTES, SPECTATOR_EMOTES, DANMAKU_MAX_LENGTH, sanitizeDanmakuText };
export const DANMAKU_OFF_KEY = 'bs_danmaku_off_v1';
export const MAX_DANMAKU_ON_SCREEN = 24;
export const DANMAKU_LANES = 4;

const escHtml = (v) => String(v ?? '').replace(/[&<>\"']/g, (ch) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[ch]));

/** 表情按鈕列 HTML（玩家用 EMOTES、觀戰用 SPECTATOR_EMOTES）。 */
export function emoteButtonsHtml(emotes = EMOTES, attr = 'data-emote') {
  return emotes.map((e) => `<button type="button" ${attr}="${escHtml(e.id)}" title="${escHtml(e.label)}">${escHtml(e.icon || '')} ${escHtml(e.label)}</button>`).join('');
}

/** 彈幕軌道：依序號輪替，避免同時來的彈幕疊在同一行。 */
export function danmakuLaneFor(seq, lanes = DANMAKU_LANES) {
  const n = Number.isFinite(seq) ? Math.abs(Math.floor(seq)) : 0;
  return n % Math.max(1, lanes);
}

/** 彈幕漂浮時間（ms）：字越長飄越慢，夾在 6–12 秒。 */
export function danmakuDurationMs(text) {
  const len = [...String(text ?? '')].length;
  return Math.min(12000, Math.max(6000, 6000 + len * 120));
}

/**
 * client 端限頻預檢器（與 server 同規則）：tryAcquire(now) 回傳是否可送。
 * 觀戰彈幕與觀戰表情共用同一個實例，鏡像 server 的共用視窗。
 */
export function createDanmakuRateLimiter(limit = DANMAKU_RATE_LIMIT) {
  const times = [];
  return {
    tryAcquire(now = Date.now()) {
      const cutoff = now - limit.windowMs;
      while (times.length && times[0] <= cutoff) times.shift();
      if (times.length >= limit.maxMessages) return false;
      times.push(now);
      return true;
    },
    remaining(now = Date.now()) {
      const cutoff = now - limit.windowMs;
      while (times.length && times[0] <= cutoff) times.shift();
      return Math.max(0, limit.maxMessages - times.length);
    },
  };
}

export function danmakuEnabled(storage) {
  try {
    const s = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    return s?.getItem(DANMAKU_OFF_KEY) !== '1';
  } catch {
    return true;
  }
}

export function setDanmakuEnabled(enabled, storage) {
  try {
    const s = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    if (enabled) s?.removeItem(DANMAKU_OFF_KEY);
    else s?.setItem(DANMAKU_OFF_KEY, '1');
  } catch { /* 存不了只影響本次 */ }
  return !!enabled;
}

/**
 * 把一則彈幕/觀戰表情掛到彈幕層（DOM）。container 為 .danmaku-layer；
 * entry: { text, nickname, icon, kind:'danmaku'|'emote' }，seq 決定軌道。
 * 動畫結束或逾時自動移除；層內超過上限先移除最舊的。
 * 回傳建立的元素（無 DOM/container 時回 null，方便測試環境呼叫）。
 */
export function appendDanmaku(container, entry, seq = 0) {
  if (!container || typeof document === 'undefined') return null;
  const text = String(entry?.text ?? '').slice(0, DANMAKU_MAX_LENGTH + 20);
  if (!text) return null;
  while (container.children.length >= MAX_DANMAKU_ON_SCREEN) {
    container.firstElementChild?.remove();
  }
  const el = document.createElement('div');
  el.className = `danmaku-item danmaku-lane-${danmakuLaneFor(seq)}${entry.kind === 'emote' ? ' danmaku-item--emote' : ''}`;
  el.style.animationDuration = `${danmakuDurationMs(text)}ms`;
  const who = entry.nickname ? `${entry.nickname}：` : '';
  el.textContent = `${entry.icon ? `${entry.icon} ` : ''}${who}${text}`;
  container.appendChild(el);
  const cleanup = () => el.remove();
  el.addEventListener('animationend', cleanup, { once: true });
  setTimeout(cleanup, danmakuDurationMs(text) + 500);
  return el;
}
