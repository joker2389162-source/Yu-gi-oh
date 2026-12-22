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

export function decodeDeck(code) {
  if (typeof code !== 'string') throw new Error('牌組代碼格式錯誤');
  const trimmed = code.trim();
  if (!trimmed.startsWith(PREFIX)) throw new Error('不是有效的牌組代碼（應以 BSDECK1. 開頭）');
  let payload;
  try {
    payload = JSON.parse(fromBase64Url(trimmed.slice(PREFIX.length)));
  } catch {
    throw new Error('牌組代碼損壞，無法解析');
  }
  if (!payload || !Array.isArray(payload.main)) throw new Error('牌組代碼內容不完整');
  for (const entry of payload.main) {
    if (!entry || typeof entry.id !== 'string' || !Number.isFinite(entry.qty) || entry.qty < 1) {
      throw new Error('牌組代碼內容不完整');
    }
  }
  return {
    name: typeof payload.name === 'string' ? payload.name : '匯入的牌組',
    format: typeof payload.format === 'string' ? payload.format : 'standard',
    main: payload.main.map((e) => ({ id: e.id, qty: Math.floor(e.qty) })),
    contractCardId: payload.contractCardId || null,
  };
}
