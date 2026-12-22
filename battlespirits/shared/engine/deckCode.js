// 牌組代碼：把牌組編成可複製貼上的字串，跨裝置匯入。
// 格式：BSDECK1.<base64url(JSON {name, format, main, contractCardId})>
const PREFIX = 'BSDECK1.';

function toBase64Url(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(code) {
  const b64 = code.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(b64);
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function encodeDeck(deck) {
  const payload = {
    name: deck.name || '未命名牌組',
    format: deck.format || 'standard',
    main: (deck.main || []).map((e) => ({ id: e.id, qty: e.qty })),
    contractCardId: deck.contractCardId || null,
  };
  return PREFIX + toBase64Url(JSON.stringify(payload));
}

// 匯入錯誤分類：decodeDeck 丟出的 Error 帶 .code，UI 用
// friendlyDeckImportError 轉成白話說明＋怎麼修，不再只丟一句「格式錯誤」。
// code: 'empty' | 'bad-prefix' | 'corrupt' | 'incomplete' | 'bad-entry'
export const DECK_CODE_ERROR_MESSAGES = {
  empty: '你還沒有貼上牌組代碼。請先複製別人分享的整串代碼（以 BSDECK1. 開頭），再貼上來匯入。',
  'bad-prefix': '這串文字不是牌組代碼（牌組代碼應以 BSDECK1. 開頭）。請確認你複製的是「複製代碼」產生的整串文字，不是牌組名稱或卡表文字，也不要漏掉開頭。',
  corrupt: '牌組代碼損壞，無法解析。常見原因是複製時少了尾巴、或中間被換行/截斷；請重新完整複製整串代碼再貼上（不要手動修改裡面的字元）。',
  incomplete: '牌組代碼內容不完整（缺少卡片清單）。這串代碼可能不是從本遊戲匯出的，或複製時不完整；請請分享者重新複製一次代碼。',
  'bad-entry': '牌組代碼裡有不合理的卡片資料（卡號空白或張數異常）。這串代碼可能被改過或已損壞；請重新取得原始代碼，不要手動編輯。',
};

function deckCodeError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

// 把任意匯入錯誤轉成 { code, message }：已知分類給白話說明，
// 未知錯誤保留原訊息並提示重試方式。
export function classifyDeckCodeError(err) {
  const code = err && typeof err.code === 'string' ? err.code : null;
  if (code && DECK_CODE_ERROR_MESSAGES[code]) {
    return { code, message: DECK_CODE_ERROR_MESSAGES[code] };
  }
  const raw = err?.message ? String(err.message) : '';
  // 相容舊版/其他路徑丟出的純文字錯誤，依關鍵字歸類。
  if (/BSDECK1/.test(raw)) return { code: 'bad-prefix', message: DECK_CODE_ERROR_MESSAGES['bad-prefix'] };
  if (/損壞|無法解析/.test(raw)) return { code: 'corrupt', message: DECK_CODE_ERROR_MESSAGES.corrupt };
  if (/不完整/.test(raw)) return { code: 'incomplete', message: DECK_CODE_ERROR_MESSAGES.incomplete };
  return {
    code: 'unknown',
    message: `匯入失敗${raw ? `（${raw}）` : ''}。請確認貼上的是完整的 BSDECK1. 牌組代碼，再試一次。`,
  };
}

export function friendlyDeckImportError(err) {
  return classifyDeckCodeError(err).message;
}

export function decodeDeck(code) {
  if (typeof code !== 'string' || !code.trim()) {
    throw deckCodeError('empty', '牌組代碼是空的');
  }
  // 貼上時常混入換行/空白（聊天軟體自動斷行），先全部去掉再解析。
  const compact = code.replace(/\s+/g, '');
  if (!compact.startsWith(PREFIX)) {
    throw deckCodeError('bad-prefix', '不是有效的牌組代碼（應以 BSDECK1. 開頭）');
  }
  const body = compact.slice(PREFIX.length);
  if (!body) throw deckCodeError('corrupt', '牌組代碼損壞，無法解析');
  let payload;
  try {
    payload = JSON.parse(fromBase64Url(body));
  } catch {
    throw deckCodeError('corrupt', '牌組代碼損壞，無法解析');
  }
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.main)) {
    throw deckCodeError('incomplete', '牌組代碼內容不完整');
  }
  for (const entry of payload.main) {
    if (!entry || typeof entry.id !== 'string' || !entry.id.trim()
      || !Number.isFinite(entry.qty) || entry.qty < 1 || entry.qty > 99) {
      throw deckCodeError('bad-entry', '牌組代碼內容不完整（卡片資料異常）');
    }
  }
  return {
    name: typeof payload.name === 'string' ? payload.name : '匯入的牌組',
    format: typeof payload.format === 'string' ? payload.format : 'standard',
    main: payload.main.map((e) => ({ id: e.id, qty: Math.floor(e.qty) })),
    contractCardId: payload.contractCardId || null,
  };
}
