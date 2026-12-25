// Web Push 每日挑戰提醒（批次13）：伺服器推播訂閱/取消。
//
// 流程：向伺服器（同一條 WebSocket）查 VAPID 公鑰 →
// PushManager.subscribe → 把訂閱送伺服器保存；伺服器每日排程推播。
// 限制（據實）：
// - 需 https（或 localhost）＋瀏覽器支援 PushManager；iOS 需先把
//   網站加入主畫面（PWA）才有推播。
// - 免費平台伺服器休眠時不推播，醒來當天補推；檔案系統不持久時
//   金鑰/訂閱可能遺失，開頁時 syncPushSubscription 會自動重新訂閱。
// - 無 VAPID/不支援時優雅降級回本機通知（dailyNotify.js）。
// 純函式與 storage 分離，方便 Node 測試。

import { NetClient } from './netClient.js';
import { savedOrDefaultServerUrl } from './serverUrl.js';
import {
  loadNotifySettings, saveNotifySettings, isNotifyTime, requestNotifyPermission,
} from './dailyNotify.js';
import { dateKeyOf, loadDailyRecords } from './dailyChallenge.js';
import { pushReminderGuide } from './batch60Ux.js'; // 批次60 推播引導

export const PUSH_KEY = 'bs_push_v1';

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** VAPID 公鑰 base64url -> Uint8Array（PushManager applicationServerKey）。 */
export function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
  return output;
}

export function pushSupport() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return 'unsupported';
  if (typeof window !== 'undefined' && !('PushManager' in window)) return 'unsupported';
  if (typeof Notification === 'undefined') return 'unsupported';
  return 'supported';
}

export function loadPushSettings(storage = defaultStorage()) {
  const fallback = { enabled: false, endpoint: null, publicKey: null, lastDoneReportedDate: null };
  if (!storage) return fallback;
  try {
    const parsed = JSON.parse(storage.getItem(PUSH_KEY) || 'null');
    if (!parsed || typeof parsed !== 'object') return fallback;
    return {
      enabled: !!parsed.enabled,
      endpoint: typeof parsed.endpoint === 'string' ? parsed.endpoint : null,
      publicKey: typeof parsed.publicKey === 'string' ? parsed.publicKey : null,
      lastDoneReportedDate: typeof parsed.lastDoneReportedDate === 'string'
        ? parsed.lastDoneReportedDate : null,
    };
  } catch {
    return fallback;
  }
}

export function savePushSettings(settings, storage = defaultStorage()) {
  const clean = {
    enabled: !!settings?.enabled,
    endpoint: typeof settings?.endpoint === 'string' ? settings.endpoint : null,
    publicKey: typeof settings?.publicKey === 'string' ? settings.publicKey : null,
    lastDoneReportedDate: typeof settings?.lastDoneReportedDate === 'string'
      ? settings.lastDoneReportedDate : null,
  };
  if (storage) {
    try { storage.setItem(PUSH_KEY, JSON.stringify(clean)); } catch { /* 配額滿不影響遊戲 */ }
  }
  return clean;
}

/** 今日挑戰已完成且尚未回報伺服器時回傳 dateKey，否則 null（純函式）。 */
export function doneReportDateKey({ settings, records, now = new Date() } = {}) {
  if (!settings?.enabled || !settings.endpoint) return null;
  const todayKey = dateKeyOf(now);
  if (!todayKey || !records?.[todayKey]) return null;
  if (settings.lastDoneReportedDate === todayKey) return null;
  return todayKey;
}

async function connectNet(serverUrl) {
  const net = new NetClient(serverUrl || savedOrDefaultServerUrl());
  await net.connect();
  return net;
}

function closeNet(net) {
  try { net?.ws?.close(); } catch { /* ignore */ }
}

async function serviceWorkerRegistration() {
  const reg = await navigator.serviceWorker.getRegistration()
    || await navigator.serviceWorker.ready;
  if (!reg?.pushManager) throw new Error('Service Worker 尚未就緒，請重新整理後再試');
  return reg;
}

/**
 * 開啟伺服器推播。成功回傳 {endpoint, publicKey, persisted}；
 * 失敗 throw 帶中文訊息（呼叫端據此降級本機通知）。
 */
export async function subscribePush({ serverUrl, notifyTime, storage = defaultStorage() } = {}) {
  if (pushSupport() !== 'supported') {
    throw new Error('此瀏覽器不支援 Web Push（iOS 請先加入主畫面）');
  }
  const permission = await requestNotifyPermission();
  if (permission !== 'granted') throw new Error('通知未授權，無法開啟推播');
  const net = await connectNet(serverUrl);
  try {
    const config = await net.pushConfig();
    if (!config.ok || !config.enabled || !config.publicKey) {
      throw new Error(config.message || '伺服器未啟用 Web Push（VAPID 未設定）');
    }
    const reg = await serviceWorkerRegistration();
    let subscription = await reg.pushManager.getSubscription();
    // 既有訂閱的金鑰與伺服器不同（伺服器金鑰遺失重生）時先退訂再重訂。
    const existingKey = subscription?.options?.applicationServerKey
      ? btoa(String.fromCharCode(...new Uint8Array(subscription.options.applicationServerKey)))
        .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
      : null;
    if (subscription && existingKey && existingKey !== config.publicKey) {
      await subscription.unsubscribe().catch(() => {});
      subscription = null;
    }
    if (!subscription) {
      subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(config.publicKey),
      });
    }
    const time = isNotifyTime(notifyTime) ? notifyTime : loadNotifySettings(storage).time;
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Taipei';
    const result = await net.pushSubscribe(subscription.toJSON(), time, timezone);
    if (!result.ok) throw new Error(result.message || '伺服器保存訂閱失敗');
    savePushSettings({
      enabled: true, endpoint: subscription.endpoint, publicKey: config.publicKey,
      lastDoneReportedDate: loadPushSettings(storage).lastDoneReportedDate,
    }, storage);
    return { endpoint: subscription.endpoint, publicKey: config.publicKey, persisted: result.persisted };
  } finally {
    closeNet(net);
  }
}

/** 取消推播（瀏覽器訂閱＋伺服器紀錄都清；伺服器連不上也先清本機）。 */
export async function unsubscribePush({ serverUrl, storage = defaultStorage() } = {}) {
  const settings = loadPushSettings(storage);
  let endpoint = settings.endpoint;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    const subscription = await reg?.pushManager?.getSubscription();
    if (subscription) {
      endpoint = subscription.endpoint;
      await subscription.unsubscribe().catch(() => {});
    }
  } catch { /* 本機清理優先 */ }
  if (endpoint) {
    try {
      const net = await connectNet(serverUrl);
      try { await net.pushUnsubscribe(endpoint); } finally { closeNet(net); }
    } catch { /* 伺服器紀錄會在推播失效（410）時自動清除 */ }
  }
  savePushSettings({ enabled: false, endpoint: null, publicKey: null, lastDoneReportedDate: null }, storage);
  return true;
}

/** 送測試推播到自己的訂閱。 */
export async function sendTestPush({ serverUrl, storage = defaultStorage() } = {}) {
  const settings = loadPushSettings(storage);
  if (!settings.enabled || !settings.endpoint) throw new Error('尚未開啟推播');
  const net = await connectNet(serverUrl);
  try {
    const result = await net.pushTest(settings.endpoint);
    if (!result.ok) throw new Error(result.message || '測試推播失敗');
    return result;
  } finally {
    closeNet(net);
  }
}

/**
 * 開頁時同步：已開啟推播但伺服器金鑰變了/訂閱遺失就自動重新訂閱；
 * 今日挑戰已完成就回報伺服器（今天不再推）。失敗靜默（下次開頁再試）。
 */
export async function syncPushSubscription({ serverUrl, storage = defaultStorage(), now = new Date() } = {}) {
  const settings = loadPushSettings(storage);
  if (!settings.enabled) return { synced: false, reason: 'disabled' };
  if (pushSupport() !== 'supported') return { synced: false, reason: 'unsupported' };
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const subscription = await reg?.pushManager?.getSubscription();
    if (!subscription || subscription.endpoint !== settings.endpoint) {
      await subscribePush({ serverUrl, storage });
    }
  } catch {
    return { synced: false, reason: 'resubscribe-failed' };
  }
  const fresh = loadPushSettings(storage);
  const dateKey = doneReportDateKey({
    settings: fresh, records: loadDailyRecords(storage), now,
  });
  if (dateKey) {
    try {
      const net = await connectNet(serverUrl);
      try {
        const result = await net.pushDoneToday(fresh.endpoint, dateKey);
        if (result.ok) savePushSettings({ ...fresh, lastDoneReportedDate: dateKey }, storage);
      } finally { closeNet(net); }
    } catch { /* 下次開頁再回報 */ }
  }
  return { synced: true };
}

/**
 * 推播設定面板 UI（app.js 掛載）。開啟失敗時降級：改開本機通知
 * （dailyNotify）並說明原因。提醒時間與本機通知共用同一設定。
 */
export function initPushPanel(root, { serverUrl } = {}) {
  if (!root) return null;
  const render = (statusText = '') => {
    const settings = loadPushSettings();
    const notify = loadNotifySettings();
    const support = pushSupport();
    root.innerHTML = `
      <div class="push-panel">
        <div class="tournament-head">🔔 每日挑戰推播提醒</div>
        <p class="daily-desc batch60-guide">${pushReminderGuide({
          support, permission: typeof Notification !== 'undefined' ? Notification.permission : 'default',
          pushEnabled: settings.enabled, localEnabled: notify.enabled, time: notify.time,
          todayDone: !!loadDailyRecords()?.[dateKeyOf(new Date())],
        })}</p>
        <p class="daily-desc">伺服器推播：網站關閉也能收到（需授權通知；iOS 請先加入主畫面）。
        免費伺服器休眠時不推播、醒來當天補推；今日挑戰完成後開過網站，伺服器今天就不會再推。</p>
        <div class="daily-row push-row">
          <label><input type="checkbox" id="push-on" ${settings.enabled ? 'checked' : ''} ${support !== 'supported' ? 'disabled' : ''}> 伺服器推播</label>
          <input type="time" id="push-time" value="${notify.time}" aria-label="推播提醒時間">
          <button id="push-test-btn" type="button" ${settings.enabled ? '' : 'disabled'}>送測試推播</button>
          <span class="hint-small" id="push-status" role="status" aria-live="polite">${statusText || (support !== 'supported'
            ? '此瀏覽器不支援 Web Push，已改用本機通知（網站開啟/回前景才提醒）。'
            : settings.enabled ? '推播已開啟。' : '尚未開啟推播。')}</span>
        </div>
      </div>`;
    const statusEl = root.querySelector('#push-status');
    root.querySelector('#push-time')?.addEventListener('change', async (e) => {
      saveNotifySettings({ ...loadNotifySettings(), time: e.target.value });
      if (loadPushSettings().enabled) {
        statusEl.textContent = '更新提醒時間中…';
        try {
          await subscribePush({ serverUrl, notifyTime: e.target.value });
          render('提醒時間已更新。');
        } catch (err) {
          render(`更新失敗：${err.message}`);
        }
      }
    });
    root.querySelector('#push-on')?.addEventListener('change', async (e) => {
      const time = root.querySelector('#push-time')?.value;
      if (e.target.checked) {
        statusEl.textContent = '訂閱中…';
        try {
          const { persisted } = await subscribePush({ serverUrl, notifyTime: time });
          // 推播開啟後本機通知關閉，避免同一天收到兩則（dailyNotify 也會擋）。
          saveNotifySettings({ ...loadNotifySettings(), enabled: false, time });
          render(persisted
            ? '✅ 推播已開啟，網站關閉也會提醒。'
            : '✅ 推播已開啟（伺服器儲存非持久，重新部署後開頁會自動重新訂閱）。');
        } catch (err) {
          // 優雅降級：改開本機通知。
          const permission = await requestNotifyPermission().catch(() => 'denied');
          if (permission === 'granted') {
            saveNotifySettings({ ...loadNotifySettings(), enabled: true, time });
            render(`伺服器推播不可用（${err.message}），已改開本機通知：網站開啟/回前景且今日未完成、過提醒時間才通知。`);
          } else {
            render(`推播開啟失敗：${err.message}`);
          }
        }
      } else {
        statusEl.textContent = '取消訂閱中…';
        await unsubscribePush({ serverUrl });
        render('推播已關閉。');
      }
    });
    root.querySelector('#push-test-btn')?.addEventListener('click', async () => {
      statusEl.textContent = '送出測試推播中…';
      try {
        await sendTestPush({ serverUrl });
        statusEl.textContent = '測試推播已送出，請看通知。';
      } catch (err) {
        statusEl.textContent = `測試推播失敗：${err.message}`;
      }
    });
  };
  render();
  return { render };
}
