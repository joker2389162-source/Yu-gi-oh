// 大廳聊天歷史與檢舉的檔案持久化（批次11）。
// 歷史最近 50 則、檢舉最近 200 筆，原子寫入（tmp + rename）。
// 誠實標示：免費部署平台（如 Render free）檔案系統通常不持久，
// 重新部署/重啟可能清空——歷史與檢舉紀錄不是永久保存，UI 文案有說明。
// 寫檔失敗退回純記憶體（persisted:false），不擋聊天。
// 檢舉者只存雜湊（sha256(IP+暱稱) 前 16 碼），不存 IP 明文；
// 同一訊息被 LOBBY_REPORT_HIDE_THRESHOLD 位不同檢舉者檢舉後自動隱藏
// （從歷史移除並廣播 lobby_chat_removed），無人工審核後台。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  appendLobbyMessage, sanitizeLobbyMessage, LOBBY_CHAT_HISTORY_LIMIT,
  LOBBY_REPORT_HIDE_THRESHOLD,
} from '../../shared/engine/chat.js';

export const MAX_LOBBY_REPORTS = 200;

export function reporterHash(ip, nickname = '') {
  return createHash('sha256').update(`bs-lobby-report:${ip}:${nickname}`).digest('hex').slice(0, 16);
}

export class LobbyChatStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.history = [];
    this.reports = []; // [{ messageId, reporter, reason, at }]
    this.persisted = true;
    this.load();
  }

  load() {
    if (!existsSync(this.filePath)) return;
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf-8'));
      for (const m of Array.isArray(parsed.history) ? parsed.history : []) {
        // 批次66：舊版存檔可能缺 id，不再整則丟棄——sanitize 補
        // legacy_ id（避開已載入 id），歷史每則必有 id。
        const clean = sanitizeLobbyMessage(m, this.history.map((x) => x.id));
        if (clean) this.history = appendLobbyMessage(this.history, clean, LOBBY_CHAT_HISTORY_LIMIT);
      }
      this.reports = (Array.isArray(parsed.reports) ? parsed.reports : [])
        .filter((r) => r && typeof r.messageId === 'string' && typeof r.reporter === 'string')
        .slice(-MAX_LOBBY_REPORTS);
    } catch (err) {
      const backup = `${this.filePath}.corrupt-${Date.now()}`;
      try { renameSync(this.filePath, backup); } catch { /* ignore */ }
      console.warn(`大廳聊天儲存檔損壞，已改名為 ${backup} 並從空開始：${err.message}`);
    }
  }

  persist() {
    try {
      mkdirSync(dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      writeFileSync(tmp, JSON.stringify({ version: 1, history: this.history, reports: this.reports }));
      renameSync(tmp, this.filePath);
      this.persisted = true;
    } catch (err) {
      console.warn(`大廳聊天寫檔失敗，暫存記憶體（重啟會遺失）：${err.message}`);
      this.persisted = false;
    }
    return this.persisted;
  }

  /**
   * 加入一則訊息並回傳實際存入的訊息（批次66）：先 sanitize 保證
   * id 且不與歷史碰撞（重啟序號歸零也不撞），廣播應使用回傳值，
   * client 收到的一定是歷史裡那則。不合法回 null。
   */
  addMessage(message) {
    const clean = sanitizeLobbyMessage(message, this.history.map((x) => x.id));
    if (!clean) return null;
    this.history = appendLobbyMessage(this.history, clean, LOBBY_CHAT_HISTORY_LIMIT);
    this.persist();
    return this.history.find((m) => m.id === clean.id) || clean;
  }

  /**
   * 檢舉一則訊息。回傳 { ok, duplicate, reportCount, hidden }：
   * 同檢舉者重複檢舉同訊息不重複計數；達門檻自動隱藏（移除歷史）。
   * 訊息不存在（已過期/已被隱藏）回 ok:false。
   */
  report(messageId, reporter, reason = '', now = Date.now()) {
    if (!this.history.some((m) => m.id === messageId)) {
      return { ok: false, duplicate: false, reportCount: 0, hidden: false };
    }
    const duplicate = this.reports.some((r) => r.messageId === messageId && r.reporter === reporter);
    if (!duplicate) {
      this.reports.push({
        messageId, reporter,
        reason: String(reason || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 100),
        at: now,
      });
      this.reports = this.reports.slice(-MAX_LOBBY_REPORTS);
    }
    const reportCount = new Set(
      this.reports.filter((r) => r.messageId === messageId).map((r) => r.reporter),
    ).size;
    const hidden = reportCount >= LOBBY_REPORT_HIDE_THRESHOLD;
    if (hidden) this.history = this.history.filter((m) => m.id !== messageId);
    this.persist();
    return { ok: true, duplicate, reportCount, hidden };
  }
}
