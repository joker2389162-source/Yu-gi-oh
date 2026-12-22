// 牌組雲端同步 client：走既有 WebSocket 伺服器（沿用 bs_server_url 設定），
// 一次性連線送一則請求、等 deck_sync_result 就關閉，不干擾對戰連線。
import { DECK_SYNC_LIMITS } from '../../shared/engine/deckSync.js';

// 去掉易混淆字元（0/O、1/I/L）的 31 字元字母表；16 字元約 79 bit 熵。
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** 產生一組同步碼，格式 BS-XXXX-XXXX-XXXX-XXXX（本機產生，抄下來保存）。 */
export function generateSyncCode() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const chars = [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]);
  const groups = [0, 1, 2, 3].map((i) => chars.slice(i * 4, i * 4 + 4).join(''));
  return `BS-${groups.join('-')}`;
}

/** 回傳錯誤訊息字串，合法回傳 null。同步碼區分大小寫。 */
export function validateSyncCode(code) {
  const trimmed = String(code || '').trim();
  if (trimmed.length < DECK_SYNC_LIMITS.minCodeLength) {
    return `同步碼至少 ${DECK_SYNC_LIMITS.minCodeLength} 字元，建議用「產生同步碼」取得一組隨機的`;
  }
  if (trimmed.length > DECK_SYNC_LIMITS.maxCodeLength) {
    return `同步碼最多 ${DECK_SYNC_LIMITS.maxCodeLength} 字元`;
  }
  return null;
}

function syncRequest(url, msg, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const reqId = `sync_${Date.now()}_${Math.floor(Math.random() * 1e9)}`;
    let ws;
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws?.close(); } catch { /* ignore */ }
      fn(value);
    };
    const timer = setTimeout(
      () => finish(reject, new Error('同步逾時，請確認伺服器位址與網路後再試')),
      timeoutMs,
    );
    try {
      ws = new WebSocket(url);
    } catch {
      finish(reject, new Error('伺服器位址格式錯誤'));
      return;
    }
    ws.onopen = () => ws.send(JSON.stringify({ ...msg, reqId }));
    ws.onerror = () => finish(reject, new Error('連不上同步伺服器，請確認伺服器位址（線上對戰頁可修改）'));
    ws.onclose = () => finish(reject, new Error('同步連線中斷，請再試一次'));
    ws.onmessage = (ev) => {
      let data;
      try {
        data = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (data.reqId !== reqId) return;
      if (data.type === 'deck_sync_result' || data.type === 'account_sync_result') finish(resolve, data);
      else if (data.type === 'error') finish(reject, new Error(data.message || '同步失敗'));
    };
  });
}

/** 上傳本機 collection，server 合併後回傳合併結果（呼叫端再 mergeRemote 回本機）。 */
export function uploadDecks(url, code, payload) {
  return syncRequest(url, { type: 'deck_sync_upload', code: code.trim(), payload });
}

/** 下載雲端 collection（同步碼不存在時回傳空 collection，與存在但空無從區分）。 */
export function downloadDecks(url, code) {
  return syncRequest(url, { type: 'deck_sync_download', code: code.trim() });
}

/**
 * 帳號同步上傳：同一組同步碼同時備份牌組 collection 與 profile
 * （暱稱/戰績/每日挑戰/段位分/卡片收藏，見 shared/engine/profileSync.js）。
 * server 兩邊都聯集合併後回傳，呼叫端再把結果合併回本機。
 */
export function uploadAccount(url, code, payload) {
  return syncRequest(url, { type: 'account_sync_upload', code: code.trim(), payload });
}

/** 帳號同步下載：回傳雲端 collection + profile（不存在時兩邊皆空，無法區分）。 */
export function downloadAccount(url, code) {
  return syncRequest(url, { type: 'account_sync_download', code: code.trim() });
}
