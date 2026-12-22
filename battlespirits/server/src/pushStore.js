// Web Push（批次13）：VAPID + RFC 8291 aes128gcm payload 加密，
// 全部用 Node 內建 crypto 實作，不引入 npm 套件（package.json 不加依賴）。
//
// - VAPID 金鑰：優先環境變數 VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY
//   （base64url：公鑰 65 bytes 未壓縮點 0x04||x||y、私鑰 32 bytes 純量）
//   與 VAPID_SUBJECT（mailto: 或 https:，推播服務要求可聯絡的 subject）。
//   未設定時伺服器自動生成並嘗試持久化到訂閱儲存檔；免費平台檔案系統
//   不持久（Render free 重啟/重新部署清空），金鑰與訂閱會遺失——client
//   開頁時比對伺服器公鑰、不同就自動重新訂閱（見 client/js/pushNotify.js）。
//   正式長期使用請在平台環境變數設定固定 VAPID 金鑰。
// - 訂閱儲存：JSON 檔（PUSH_STORE_FILE 可指定），寫檔失敗退回記憶體。
// - 排程判定（duePushSubscriptions）為純函式：依各訂閱的時區與提醒
//   時間，當地時間已到、今天未推、今天未回報完成（client 回報
//   push_done_today）才到期；伺服器休眠期間不會推播（定時器不跑），
//   醒來後當天仍會補推一次（已過提醒時間即到期）。

import {
  createECDH, createHash, createPrivateKey, createSign,
  generateKeyPairSync, hkdfSync, randomBytes,
  createCipheriv, createDecipheriv,
} from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const PUSH_MAX_SUBSCRIPTIONS = 5000;
export const PUSH_DEFAULT_TIMEZONE = 'Asia/Taipei';
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function base64UrlEncode(buf) {
  return Buffer.from(buf).toString('base64url');
}

export function base64UrlDecode(str) {
  if (typeof str !== 'string' || !/^[A-Za-z0-9_-]+={0,2}$/.test(str)) return null;
  try {
    return Buffer.from(str, 'base64url');
  } catch {
    return null;
  }
}

function publicPointFromPrivate(privateRaw) {
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(privateRaw);
  return ecdh.getPublicKey(null, 'uncompressed');
}

/** 生成一組 VAPID 金鑰（raw bytes 的 base64url）。 */
export function generateVapidKeys() {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = privateKey.export({ format: 'jwk' });
  const x = base64UrlDecode(jwk.x);
  const y = base64UrlDecode(jwk.y);
  const d = base64UrlDecode(jwk.d);
  const publicRaw = Buffer.concat([Buffer.from([0x04]), x, y]);
  return { publicKey: base64UrlEncode(publicRaw), privateKey: base64UrlEncode(d) };
}

/** 驗證一組 VAPID 金鑰（長度、格式、公私鑰相符）。回傳 {publicKey, privateKey} 或 throw。 */
export function validateVapidKeys(publicKey, privateKey) {
  const pub = base64UrlDecode(publicKey);
  const priv = base64UrlDecode(privateKey);
  if (!pub || pub.length !== 65 || pub[0] !== 0x04) throw new Error('VAPID_PUBLIC_KEY 格式錯誤（需 65 bytes 未壓縮 P-256 點的 base64url）');
  if (!priv || priv.length !== 32) throw new Error('VAPID_PRIVATE_KEY 格式錯誤（需 32 bytes 純量的 base64url）');
  let derived;
  try {
    derived = publicPointFromPrivate(priv);
  } catch {
    throw new Error('VAPID_PRIVATE_KEY 不是有效的 P-256 私鑰');
  }
  if (!derived.equals(pub)) throw new Error('VAPID 公私鑰不相符');
  return { publicKey: base64UrlEncode(pub), privateKey: base64UrlEncode(priv) };
}

function privateKeyObject(vapid) {
  const pub = base64UrlDecode(vapid.publicKey);
  return createPrivateKey({
    key: {
      kty: 'EC', crv: 'P-256',
      x: base64UrlEncode(pub.subarray(1, 33)),
      y: base64UrlEncode(pub.subarray(33, 65)),
      d: vapid.privateKey,
    },
    format: 'jwk',
  });
}

/**
 * VAPID JWT（ES256）：aud=推播服務 origin、exp 12 小時內、sub=subject。
 * 回傳 Authorization header 值 `vapid t=<jwt>, k=<publicKey>`。
 */
export function vapidAuthorization(endpoint, vapid, { subject, now = Date.now() } = {}) {
  const aud = new URL(endpoint).origin;
  const header = base64UrlEncode(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = base64UrlEncode(Buffer.from(JSON.stringify({
    aud,
    exp: Math.floor(now / 1000) + 12 * 60 * 60,
    sub: subject || 'mailto:push@localhost',
  })));
  const signingInput = `${header}.${claims}`;
  const signer = createSign('SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign({ key: privateKeyObject(vapid), dsaEncoding: 'ieee-p1363' });
  return `vapid t=${signingInput}.${base64UrlEncode(signature)}, k=${vapid.publicKey}`;
}

/**
 * RFC 8291 aes128gcm 加密：keys = 訂閱的 { p256dh, auth }（base64url）。
 * 回傳完整 body（salt || rs || idlen || ephemeral public || ciphertext+tag）。
 * ephemeral/salt 可注入供測試重現。
 */
export function encryptPushPayload(keys, payload, { ephemeral = null, salt = null } = {}) {
  const uaPublic = base64UrlDecode(keys?.p256dh);
  const authSecret = base64UrlDecode(keys?.auth);
  if (!uaPublic || uaPublic.length !== 65 || uaPublic[0] !== 0x04) throw new Error('訂閱 p256dh 無效');
  if (!authSecret || authSecret.length < 16) throw new Error('訂閱 auth 無效');
  const ecdh = ephemeral || createECDH('prime256v1');
  if (!ephemeral) ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey(null, 'uncompressed');
  const sharedSecret = ecdh.computeSecret(uaPublic);
  const keyInfo = Buffer.concat([
    Buffer.from('WebPush: info\0', 'utf-8'), uaPublic, asPublic,
  ]);
  const ikm = Buffer.from(hkdfSync('sha256', sharedSecret, authSecret, keyInfo, 32));
  const saltBuf = salt ? Buffer.from(salt) : randomBytes(16);
  const cek = Buffer.from(hkdfSync('sha256', ikm, saltBuf, Buffer.from('Content-Encoding: aes128gcm\0', 'utf-8'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, saltBuf, Buffer.from('Content-Encoding: nonce\0', 'utf-8'), 12));
  const plaintext = Buffer.concat([Buffer.from(String(payload), 'utf-8'), Buffer.from([0x02])]);
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(16 + 4 + 1);
  saltBuf.copy(header, 0);
  header.writeUInt32BE(4096, 16); // record size
  header[20] = asPublic.length;
  return Buffer.concat([header, asPublic, ciphertext]);
}

/** 解密（接收端視角，供單元測試往返驗證；正式推播由瀏覽器解密）。 */
export function decryptPushPayload(privateKeyRaw, authSecret, body) {
  const buf = Buffer.from(body);
  const salt = buf.subarray(0, 16);
  const idlen = buf[20];
  const asPublic = buf.subarray(21, 21 + idlen);
  const ciphertext = buf.subarray(21 + idlen);
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(privateKeyRaw);
  const uaPublic = ecdh.getPublicKey(null, 'uncompressed');
  const sharedSecret = ecdh.computeSecret(asPublic);
  const keyInfo = Buffer.concat([
    Buffer.from('WebPush: info\0', 'utf-8'), uaPublic, asPublic,
  ]);
  const ikm = Buffer.from(hkdfSync('sha256', sharedSecret, authSecret, keyInfo, 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0', 'utf-8'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0', 'utf-8'), 12));
  const tag = ciphertext.subarray(ciphertext.length - 16);
  const data = ciphertext.subarray(0, ciphertext.length - 16);
  const decipher = createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(data), decipher.final()]);
  // 去除 padding：尾端 0x00 之後是分隔符 0x02（最後一筆紀錄）
  let end = plaintext.length;
  while (end > 0 && plaintext[end - 1] === 0x00) end--;
  if (end === 0 || plaintext[end - 1] !== 0x02) throw new Error('push payload padding 無效');
  return plaintext.subarray(0, end - 1).toString('utf-8');
}

/** 清理/驗證 client 送來的訂閱。回傳乾淨訂閱或 throw。 */
export function sanitizeSubscription(raw, { notifyTime = '20:00', timezone = PUSH_DEFAULT_TIMEZONE } = {}) {
  const endpoint = typeof raw?.endpoint === 'string' ? raw.endpoint.trim() : '';
  if (!endpoint || endpoint.length > 2048) throw new Error('訂閱 endpoint 無效');
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    throw new Error('訂閱 endpoint 無效');
  }
  const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !localHttp) throw new Error('訂閱 endpoint 必須是 https');
  const p256dh = base64UrlDecode(raw?.keys?.p256dh);
  const auth = base64UrlDecode(raw?.keys?.auth);
  if (!p256dh || p256dh.length !== 65 || p256dh[0] !== 0x04) throw new Error('訂閱 keys.p256dh 無效');
  if (!auth || auth.length < 16 || auth.length > 64) throw new Error('訂閱 keys.auth 無效');
  let tz = typeof timezone === 'string' && timezone.length <= 64 ? timezone : PUSH_DEFAULT_TIMEZONE;
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: tz });
  } catch {
    tz = PUSH_DEFAULT_TIMEZONE;
  }
  return {
    endpoint,
    keys: { p256dh: base64UrlEncode(p256dh), auth: base64UrlEncode(auth) },
    notifyTime: TIME_RE.test(notifyTime) ? notifyTime : '20:00',
    timezone: tz,
  };
}

function endpointKey(endpoint) {
  return createHash('sha256').update(String(endpoint)).digest('hex');
}

/** 某時區的當地日期（YYYY-MM-DD）與分鐘數。 */
export function localDateAndMinutes(nowMs, timezone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(nowMs));
  const get = (type) => parts.find((p) => p.type === type)?.value || '00';
  return {
    dateKey: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
  };
}

/**
 * 到期訂閱（純函式）：當地已過提醒時間、今天未推、今天未回報完成、
 * 距上次嘗試至少 30 分鐘（失敗重試節流）。回傳 [{sub, localDateKey}]。
 */
export function duePushSubscriptions(subs, nowMs = Date.now()) {
  const due = [];
  for (const sub of subs || []) {
    let local;
    try {
      local = localDateAndMinutes(nowMs, sub.timezone || PUSH_DEFAULT_TIMEZONE);
    } catch {
      continue;
    }
    const [h, m] = (TIME_RE.test(sub.notifyTime) ? sub.notifyTime : '20:00').split(':').map(Number);
    if (local.minutes < h * 60 + m) continue;
    if (sub.lastSentDate === local.dateKey) continue;
    if (sub.lastDoneDate === local.dateKey) continue;
    if (sub.lastAttemptAt && nowMs - sub.lastAttemptAt < 30 * 60 * 1000) continue;
    due.push({ sub, localDateKey: local.dateKey });
  }
  return due;
}

/**
 * 送一則推播。fetchImpl 可注入（測試）。回傳 {ok, status, gone}；
 * gone=true 表示訂閱已失效（404/410），呼叫端應刪除。
 */
export async function sendPushNotification(sub, payload, { vapid, subject, fetchImpl = fetch, ttlSeconds = 6 * 60 * 60 } = {}) {
  const body = encryptPushPayload(sub.keys, typeof payload === 'string' ? payload : JSON.stringify(payload));
  const res = await fetchImpl(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: vapidAuthorization(sub.endpoint, vapid, { subject }),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(ttlSeconds),
      Urgency: 'normal',
    },
    body,
    signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined,
  });
  const status = res?.status ?? 0;
  return { ok: status >= 200 && status < 300, status, gone: status === 404 || status === 410 };
}

export class PushStore {
  /**
   * filePath 可為 null（純記憶體）。env 帶 VAPID 金鑰時優先使用且不寫檔；
   * 否則讀檔內金鑰、沒有就生成並嘗試寫檔。env 帶了但格式錯誤時
   * vapid=null、error 有訊息（push 停用、優雅降級，不擋開服）。
   */
  constructor(filePath, { env = process.env } = {}) {
    this.filePath = filePath || null;
    this.subs = new Map(); // endpointHash -> sub
    this.persisted = false;
    this.vapid = null;
    this.vapidSource = null; // 'env' | 'file' | 'generated'
    this.error = null;
    this.subject = typeof env.VAPID_SUBJECT === 'string' && /^(mailto:|https:)/.test(env.VAPID_SUBJECT)
      ? env.VAPID_SUBJECT : 'mailto:push@localhost';

    let stored = null;
    if (this.filePath) {
      try {
        stored = JSON.parse(readFileSync(this.filePath, 'utf-8'));
        for (const sub of Object.values(stored?.subs || {})) {
          if (sub?.endpoint && sub?.keys) this.subs.set(endpointKey(sub.endpoint), sub);
        }
        this.persisted = true;
      } catch { /* 檔案不存在/損壞：從空開始，寫入成功後 persisted 才轉 true */ }
    }

    if (env.VAPID_PUBLIC_KEY || env.VAPID_PRIVATE_KEY) {
      try {
        this.vapid = validateVapidKeys(env.VAPID_PUBLIC_KEY || '', env.VAPID_PRIVATE_KEY || '');
        this.vapidSource = 'env';
      } catch (err) {
        this.error = err.message;
      }
    } else if (stored?.vapid?.publicKey && stored?.vapid?.privateKey) {
      try {
        this.vapid = validateVapidKeys(stored.vapid.publicKey, stored.vapid.privateKey);
        this.vapidSource = 'file';
      } catch {
        this.vapid = generateVapidKeys();
        this.vapidSource = 'generated';
        this.save();
      }
    } else {
      this.vapid = generateVapidKeys();
      this.vapidSource = 'generated';
      this.save();
    }
  }

  get enabled() {
    return !!this.vapid;
  }

  save() {
    if (!this.filePath) {
      this.persisted = false;
      return false;
    }
    try {
      mkdirSync(dirname(this.filePath), { recursive: true });
      const data = {
        version: 1,
        // env 金鑰不寫檔（避免私鑰落盤多一份）；生成/檔案金鑰才保存
        vapid: this.vapidSource === 'env' ? null : this.vapid,
        subs: Object.fromEntries(this.subs),
      };
      const tmp = `${this.filePath}.tmp`;
      writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
      renameSync(tmp, this.filePath);
      this.persisted = true;
      return true;
    } catch {
      this.persisted = false;
      return false;
    }
  }

  list() {
    return [...this.subs.values()];
  }

  get(endpoint) {
    return this.subs.get(endpointKey(endpoint)) || null;
  }

  /** 新增/更新訂閱（同 endpoint 覆寫設定、保留推播紀錄）。 */
  upsert(cleanSub, now = Date.now()) {
    const key = endpointKey(cleanSub.endpoint);
    const existing = this.subs.get(key);
    if (!existing && this.subs.size >= PUSH_MAX_SUBSCRIPTIONS) {
      throw new Error('推播訂閱已達上限');
    }
    const sub = {
      ...cleanSub,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      lastSentDate: existing?.lastSentDate || null,
      lastDoneDate: existing?.lastDoneDate || null,
      lastAttemptAt: existing?.lastAttemptAt || null,
    };
    this.subs.set(key, sub);
    this.save();
    return sub;
  }

  remove(endpoint) {
    const removed = this.subs.delete(endpointKey(endpoint));
    if (removed) this.save();
    return removed;
  }

  /** client 回報今日挑戰已完成：今天不再推。 */
  markDone(endpoint, dateKey) {
    const sub = this.get(endpoint);
    if (!sub || !/^\d{4}-\d{2}-\d{2}$/.test(String(dateKey || ''))) return false;
    sub.lastDoneDate = dateKey;
    this.save();
    return true;
  }

  markAttempt(endpoint, now = Date.now()) {
    const sub = this.get(endpoint);
    if (!sub) return false;
    sub.lastAttemptAt = now;
    this.save();
    return true;
  }

  markSent(endpoint, dateKey, now = Date.now()) {
    const sub = this.get(endpoint);
    if (!sub) return false;
    sub.lastSentDate = dateKey;
    sub.lastAttemptAt = now;
    this.save();
    return true;
  }
}
