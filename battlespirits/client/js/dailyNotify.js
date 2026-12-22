// 每日挑戰推播提醒（批次12）：瀏覽器 Notification API。
//
// 批次13 起另有伺服器 Web Push（pushNotify.js）：推播開啟時本機通知
// 自動讓位（maybeNotifyDaily 檢查 bs_push_v1），避免同一天兩則；
// 推播不可用/未開啟時本機通知照常（優雅降級）。
// 限制（據實）：純前端無法在網站關閉時推播。本批做的是：
// - 使用者授權後，網站開啟/回前景時若今日挑戰未完成且已過提醒時間，
//   發一則本機通知（每天最多一則）；也可設定提醒時間與開關。
// - Service Worker 註冊存在時優先用 reg.showNotification（PWA 安裝後
//   通知較穩定），否則退回 new Notification。
// 純函式與 storage 分離，storage 可注入假物件供 Node 測試。

import { dateKeyOf, loadDailyRecords } from './dailyChallenge.js';

export const NOTIFY_KEY = 'bs_daily_notify_v1';
export const DEFAULT_NOTIFY_TIME = '20:00';

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export function isNotifyTime(v) {
  return typeof v === 'string' && TIME_RE.test(v);
}

export function loadNotifySettings(storage = defaultStorage()) {
  const fallback = { enabled: false, time: DEFAULT_NOTIFY_TIME, lastNotifiedDate: null };
  if (!storage) return fallback;
  try {
    const parsed = JSON.parse(storage.getItem(NOTIFY_KEY) || 'null');
    if (!parsed || typeof parsed !== 'object') return fallback;
    return {
      enabled: !!parsed.enabled,
      time: isNotifyTime(parsed.time) ? parsed.time : DEFAULT_NOTIFY_TIME,
      lastNotifiedDate: typeof parsed.lastNotifiedDate === 'string' ? parsed.lastNotifiedDate : null,
    };
  } catch {
    return fallback;
  }
}

export function saveNotifySettings(settings, storage = defaultStorage()) {
  const clean = {
    enabled: !!settings?.enabled,
    time: isNotifyTime(settings?.time) ? settings.time : DEFAULT_NOTIFY_TIME,
    lastNotifiedDate: typeof settings?.lastNotifiedDate === 'string' ? settings.lastNotifiedDate : null,
  };
  if (storage) {
    try {
      storage.setItem(NOTIFY_KEY, JSON.stringify(clean));
    } catch { /* 配額滿不影響遊戲 */ }
  }
  return clean;
}

// 是否該提醒：開啟、今日未完成、已過提醒時間、今天還沒提醒過。
export function shouldNotifyDaily({ settings, records, now = new Date() } = {}) {
  if (!settings?.enabled) return false;
  const todayKey = dateKeyOf(now);
  if (!todayKey) return false;
  if (records && records[todayKey]) return false; // 今日已完成
  if (settings.lastNotifiedDate === todayKey) return false;
  const [h, m] = (isNotifyTime(settings.time) ? settings.time : DEFAULT_NOTIFY_TIME).split(':').map(Number);
  const due = new Date(now);
  due.setHours(h, m, 0, 0);
  return now.getTime() >= due.getTime();
}

export function notifyPermission() {
  return typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
}

export async function requestNotifyPermission() {
  if (typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission !== 'default') return Notification.permission;
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

// 發通知（呼叫端先確認權限 granted）。回傳是否成功送出。
export async function showDailyNotification() {
  const title = '📅 Battle Spirits 每日挑戰';
  const options = { body: '今日挑戰還沒完成，來打一場維持連勝！', tag: 'bs-daily-challenge' };
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg?.showNotification) {
        await reg.showNotification(title, options);
        return true;
      }
    }
  } catch { /* 退回一般通知 */ }
  try {
    new Notification(title, options);
    return true;
  } catch {
    return false;
  }
}

// 開頁/回前景時呼叫：符合條件才發，並記下今日已提醒（避免重複）。
export async function maybeNotifyDaily({ storage = defaultStorage(), now = new Date() } = {}) {
  // 伺服器推播已開啟時不重複發本機通知（pushNotify 的 bs_push_v1）。
  try {
    const push = JSON.parse(storage?.getItem('bs_push_v1') || 'null');
    if (push?.enabled) return false;
  } catch { /* 解析失敗照常本機通知 */ }
  const settings = loadNotifySettings(storage);
  const records = loadDailyRecords(storage);
  if (!shouldNotifyDaily({ settings, records, now })) return false;
  if (notifyPermission() !== 'granted') return false;
  const sent = await showDailyNotification();
  if (sent) saveNotifySettings({ ...settings, lastNotifiedDate: dateKeyOf(now) }, storage);
  return sent;
}
