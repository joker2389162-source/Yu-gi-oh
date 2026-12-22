// 牌組雲端同步的伺服器端儲存（無帳號：同步碼即憑證）。
//
// 安全設計：
// - 同步碼不存明文。儲存鍵 = scrypt(同步碼, 固定 salt + 可選 pepper) 的 hex；
//   查不到與「存在但空」回傳完全相同形狀，不洩漏某組同步碼是否存在。
//   scrypt 是慢雜湊：即使儲存檔外洩，離線猜測自訂弱同步碼的成本也高；
//   產生的同步碼有約 80 bit 熵，實務上不可猜。非同步 scrypt 不阻塞對局。
// - pepper 可用環境變數 DECK_SYNC_PEPPER 設定：儲存檔外洩但 pepper 未外洩時
//   無法離線驗證猜測。注意：改 pepper 等於所有既有同步碼失效（查不到舊資料）。
// - 請求頻率限制（每 IP 每分鐘，DECK_SYNC_RATE_LIMIT 可調，預設 30）擋線上猜測。
//
// 持久化：JSON 檔案（DECK_SYNC_FILE 可指定路徑，預設 server/data/deck-sync.json），
// 原子寫入（tmp + rename）。誠實標示：免費部署平台（如 Render free）的檔案系統
// 通常不持久，重新部署/重啟可能清空——同步不是備份，client UI 有警告文案。
// 檔案寫入失敗時退回純記憶體並回報 persisted:false，讓 client 提示使用者。

import { scrypt } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { emptyProfile } from '../../shared/engine/profileSync.js';

const MAX_NAMESPACES = 5000; // 同步碼總數上限，防無限建立灌爆儲存檔

export function deriveSyncKey(code, pepper = '') {
  return new Promise((resolve, reject) => {
    scrypt(code, `bs-deck-sync-v1:${pepper}`, 32, { N: 16384, r: 8, p: 1 }, (err, key) => {
      if (err) reject(err);
      else resolve(key.toString('hex'));
    });
  });
}

export class DeckSyncStore {
  constructor(filePath, { pepper = '' } = {}) {
    this.filePath = filePath;
    this.pepper = pepper;
    this.entries = new Map(); // keyHex -> { updatedAt, decks, tombstones, profile? }
    this.load();
  }

  load() {
    if (!existsSync(this.filePath)) return;
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf-8'));
      for (const [key, entry] of Object.entries(parsed.entries || {})) {
        if (entry && (Array.isArray(entry.decks) || entry.profile)) {
          this.entries.set(key, { decks: [], tombstones: [], ...entry });
        }
      }
    } catch (err) {
      // 壞檔不擋開服：改名保留證據，從空開始（同步資料遺失但對局照常）。
      const backup = `${this.filePath}.corrupt-${Date.now()}`;
      try { renameSync(this.filePath, backup); } catch { /* ignore */ }
      console.warn(`牌組同步儲存檔損壞，已改名為 ${backup} 並從空開始：${err.message}`);
    }
  }

  persist() {
    try {
      mkdirSync(dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      writeFileSync(tmp, JSON.stringify({ version: 1, entries: Object.fromEntries(this.entries) }));
      renameSync(tmp, this.filePath);
      return true;
    } catch (err) {
      console.warn(`牌組同步寫檔失敗，暫存記憶體（重啟會遺失）：${err.message}`);
      return false;
    }
  }

  /** 同步碼 -> 儲存鍵（scrypt 慢雜湊，一次請求只算一次）。 */
  keyFor(code) {
    return deriveSyncKey(code, this.pepper);
  }

  /** 回傳該鍵的 collection；不存在時回傳空 collection（與存在但空無從區分）。 */
  get(key) {
    const entry = this.entries.get(key);
    if (!entry) return { decks: [], tombstones: [] };
    return { decks: entry.decks, tombstones: entry.tombstones || [] };
  }

  /**
   * 把已合併好的 collection 存回該鍵。merge 由呼叫端用 shared 邏輯完成。
   * 回傳 { persisted }；新同步碼但總數已滿時 throw。
   */
  save(key, collection) {
    if (!this.entries.has(key) && this.entries.size >= MAX_NAMESPACES) {
      throw new Error('伺服器同步空間已滿，暫時無法建立新的同步碼');
    }
    // 舊版 client 只同步牌組：保留既有 profile，不被牌組同步洗掉。
    const existing = this.entries.get(key);
    this.entries.set(key, {
      updatedAt: Date.now(),
      decks: collection.decks,
      tombstones: collection.tombstones,
      ...(existing?.profile ? { profile: existing.profile } : {}),
    });
    return { persisted: this.persist() };
  }

  /** 帳號同步讀取：collection + profile；不存在時兩邊皆空（與存在但空無從區分）。 */
  getAccount(key) {
    const entry = this.entries.get(key);
    return {
      collection: entry
        ? { decks: entry.decks || [], tombstones: entry.tombstones || [] }
        : { decks: [], tombstones: [] },
      profile: entry?.profile || emptyProfile(),
    };
  }

  /** 帳號同步寫入：已合併好的 collection + profile 一起存回同一把鍵。 */
  saveAccount(key, collection, profile) {
    if (!this.entries.has(key) && this.entries.size >= MAX_NAMESPACES) {
      throw new Error('伺服器同步空間已滿，暫時無法建立新的同步碼');
    }
    this.entries.set(key, {
      updatedAt: Date.now(),
      decks: collection.decks,
      tombstones: collection.tombstones,
      profile,
    });
    return { persisted: this.persist() };
  }
}

/** 簡單的每 IP 滑動視窗頻率限制。 */
export class RateLimiter {
  constructor(limitPerMinute) {
    this.limit = limitPerMinute;
    this.hits = new Map(); // ip -> [timestamps]
  }

  /** 記錄一次請求；超過上限回傳 false（且不記錄，避免視窗被失敗請求延長）。 */
  check(ip, now = Date.now()) {
    const windowStart = now - 60_000;
    let list = (this.hits.get(ip) || []).filter((t) => t > windowStart);
    if (list.length >= this.limit) {
      this.hits.set(ip, list);
      return false;
    }
    list.push(now);
    this.hits.set(ip, list);
    if (this.hits.size > 10000) {
      for (const [k, v] of this.hits) {
        if (!v.some((t) => t > windowStart)) this.hits.delete(k);
      }
    }
    return true;
  }
}
