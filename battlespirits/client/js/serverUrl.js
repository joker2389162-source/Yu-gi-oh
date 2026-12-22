// 連線伺服器位址預設值：同源推導。
// 部署後前端與 WebSocket 同 host：https 頁面 -> wss://同host、http -> ws://同host，
// 使用者不用手填。file:// 或無 host 時退回本機開發預設。
// 使用者手動改過並存入 bs_server_url 的值永遠優先（呼叫端處理）。
export function defaultServerUrl(loc = (typeof location !== 'undefined' ? location : null)) {
  if (loc && loc.host && (loc.protocol === 'https:' || loc.protocol === 'http:')) {
    return `${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}`;
  }
  return 'ws://localhost:8080';
}

export function savedOrDefaultServerUrl() {
  try {
    return localStorage.getItem('bs_server_url') || defaultServerUrl();
  } catch {
    return defaultServerUrl();
  }
}
