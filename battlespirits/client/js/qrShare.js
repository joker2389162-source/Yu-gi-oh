// 牌組 QR 分享（批次14）：自製 QR 編碼器＋牌組壓縮 payload＋相機掃描。
// 零依賴、不引 CDN（不用 qrcode 套件、不用外部圖片服務）。
//
// 三層設計：
// 1) encodeQrMatrix(textOrBytes)：QR Code byte mode、錯誤修正等級 M、
//    版本 1–10 自動選最小版，含 Reed-Solomon、8 種 mask 依 penalty 規則
//    選最佳、format/version info。回 { version, size, modules }，
//    modules[row][col] 為 boolean（true=黑），不含 quiet zone（顯示時
//    qrSvgString/renderQrCanvas 會補 4 模組白邊，掃描才讀得到）。
// 2) 牌組 payload：卡號不直接放字串，改放「排序後卡池清單的索引」
//    （每張 14 bit 索引＋4 bit 張數；卡池目前約 1.5 萬張 < 2^14），
//    含賽制、契約卡、牌組名（UTF-8）、卡池指紋（張數＋FNV-1a hash）。
//    掃描端卡池不同（版本更新增刪卡）時指紋不符 → 明確錯誤，
//    請改用 BSDECK1. 牌組代碼匯入，不要硬解出錯的牌組。
// 3) 文字封裝 BSDECKQR1.<base64url>：QR 內容放「文字」而非原始二進位。
//    原因是 BarcodeDetector 的 rawValue 回傳字串，二進位 bytes 經
//    byte mode 掃回來會被當 UTF-8/Latin-1 解碼而損壞；base64url 文字
//    雖膨脹約 1/3，但典型 40 張牌組（約 14 種卡）payload 約 70 bytes
//    → 文字約 105 字元，版本 10-M byte 容量 213 仍綽綽有餘。
//
// 掃描限制：scanQrWithCamera 需瀏覽器支援 BarcodeDetector＋getUserMedia
// （Chrome/Android 為主；iOS Safari 目前不支援 BarcodeDetector）。
// 不支援時 onError 回明確錯誤碼，UI 應降級為「貼上牌組代碼」。

export const DECK_QR_PREFIX = 'BSDECKQR1.';
export const QR_MAX_VERSION = 10;
// 版本 10-M 的 byte mode 容量（字元/bytes 上限）。
export const QR_BYTE_CAPACITY_MAX = 213;

function qrError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

// ---------------- QR 編碼器（byte mode / EC level M / v1–10） ----------------

// 每版：[每區塊 EC codewords, [[區塊數, 每區塊 data codewords], ...]]
// （EC level M 的標準分塊表；data 總量 = 兩組相加。）
const QR_M_BLOCKS = {
  1: [10, [[1, 16]]],
  2: [16, [[1, 28]]],
  3: [26, [[1, 44]]],
  4: [18, [[2, 32]]],
  5: [24, [[2, 43]]],
  6: [16, [[4, 27]]],
  7: [18, [[4, 31]]],
  8: [22, [[2, 38], [2, 39]]],
  9: [22, [[3, 36], [2, 37]]],
  10: [26, [[4, 43], [1, 44]]],
};
const QR_ALIGNMENT_CENTERS = {
  1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30],
  6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50],
};
const QR_REMAINDER_BITS = { 1: 0, 2: 7, 3: 7, 4: 7, 5: 7, 6: 7, 7: 0, 8: 0, 9: 0, 10: 0 };

function dataCodewords(version) {
  return QR_M_BLOCKS[version][1].reduce((s, [n, len]) => s + n * len, 0);
}

// 該版本 byte mode 可放的 bytes 數（mode 4bit＋長度欄 8bit，v10 為 16bit）。
export function qrByteCapacity(version) {
  const lenBits = version <= 9 ? 8 : 16;
  return Math.floor((dataCodewords(version) * 8 - 4 - lenBits) / 8);
}

// GF(256)，本原多項式 0x11D（QR 標準）。
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
}
const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]]);

function rsDivisor(degree) {
  const result = new Array(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = gfMul(result[j], root);
      if (j + 1 < degree) result[j] ^= result[j + 1];
    }
    root = gfMul(root, 0x02);
  }
  return result;
}

function rsRemainder(data, divisor) {
  const result = new Array(divisor.length).fill(0);
  for (const b of data) {
    const factor = b ^ result.shift();
    result.push(0);
    divisor.forEach((coef, i) => { result[i] ^= gfMul(coef, factor); });
  }
  return result;
}

// byte mode 資料位元流 → data codewords（含 terminator 與 EC/11 填充）。
function buildDataCodewords(bytes, version) {
  const capacityBits = dataCodewords(version) * 8;
  const bits = [];
  const push = (value, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  push(0b0100, 4); // byte mode
  push(bytes.length, version <= 9 ? 8 : 16);
  for (const b of bytes) push(b, 8);
  push(0, Math.min(4, capacityBits - bits.length)); // terminator
  while (bits.length % 8 !== 0) bits.push(0);
  const out = [];
  for (let i = 0; i < bits.length; i += 8) {
    out.push(bits.slice(i, i + 8).reduce((v, bit) => (v << 1) | bit, 0));
  }
  for (let pad = 0xec; out.length < dataCodewords(version); pad ^= 0xec ^ 0x11) out.push(pad);
  return out;
}

// 分塊、算 EC、交錯（data 先、EC 後），回完整 codeword 陣列。
function interleaveWithEc(dataCw, version) {
  const [ecLen, groups] = QR_M_BLOCKS[version];
  const divisor = rsDivisor(ecLen);
  const blocks = [];
  let offset = 0;
  for (const [count, len] of groups) {
    for (let i = 0; i < count; i++) {
      const data = dataCw.slice(offset, offset + len);
      offset += len;
      blocks.push({ data, ec: rsRemainder(data, divisor) });
    }
  }
  const out = [];
  const maxData = Math.max(...blocks.map((b) => b.data.length));
  for (let i = 0; i < maxData; i++) {
    for (const b of blocks) if (i < b.data.length) out.push(b.data[i]);
  }
  for (let i = 0; i < ecLen; i++) {
    for (const b of blocks) out.push(b.ec[i]);
  }
  return out;
}

const MASK_FORMULAS = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

// mask penalty（QR 標準四規則，權重 N1=3、N2=3、N3=40、N4=10）。
function maskPenalty(modules) {
  const size = modules.length;
  let penalty = 0;
  const lines = [];
  for (let r = 0; r < size; r++) lines.push(modules[r]);
  for (let c = 0; c < size; c++) lines.push(modules.map((row) => row[c]));
  // 規則1：同色連續 >=5
  for (const line of lines) {
    let runColor = line[0];
    let runLen = 1;
    for (let i = 1; i <= line.length; i++) {
      if (i < line.length && line[i] === runColor) { runLen++; continue; }
      if (runLen >= 5) penalty += 3 + (runLen - 5);
      runColor = line[i];
      runLen = 1;
    }
    // 規則3：1011101 前或後有 4 模組白邊
    const s = line.map((v) => (v ? '1' : '0')).join('');
    for (const pat of ['10111010000', '00001011101']) {
      let idx = s.indexOf(pat);
      while (idx !== -1) { penalty += 40; idx = s.indexOf(pat, idx + 1); }
    }
  }
  // 規則2：2x2 同色方塊
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = modules[r][c];
      if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) {
        penalty += 3;
      }
    }
  }
  // 規則4：黑模組比例偏離 50%（每 5% 一階）
  const dark = modules.flat().filter(Boolean).length;
  const total = size * size;
  const k = Math.max(0, Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1);
  penalty += k * 10;
  return penalty;
}

function formatBits(mask) {
  const data = (0b00 << 3) | mask; // EC level M 的指示位元為 00
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

function versionBits(version) {
  let rem = version;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  return (version << 12) | rem;
}

// 把文字（UTF-8）或 bytes 編成 QR 模組矩陣。
// opts: { minVersion=1, maxVersion=10 }。超容量丟錯 code 'qr-too-large'。
// 回 { version, size, mask, modules: boolean[][] }（不含 quiet zone）。
export function encodeQrMatrix(textOrBytes, { minVersion = 1, maxVersion = QR_MAX_VERSION } = {}) {
  const bytes = typeof textOrBytes === 'string'
    ? new TextEncoder().encode(textOrBytes)
    : Uint8Array.from(textOrBytes || []);
  const lo = Math.max(1, Math.min(QR_MAX_VERSION, Math.floor(minVersion) || 1));
  const hi = Math.max(lo, Math.min(QR_MAX_VERSION, Math.floor(maxVersion) || QR_MAX_VERSION));
  let version = 0;
  for (let v = lo; v <= hi; v++) {
    if (bytes.length <= qrByteCapacity(v)) { version = v; break; }
  }
  if (!version) {
    throw qrError(
      'qr-too-large',
      `內容太長，無法做成 QR（${bytes.length} bytes，上限 ${qrByteCapacity(hi)} bytes）。請改用複製牌組代碼分享。`,
    );
  }
  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () => new Array(size).fill(false));
  const isFunction = Array.from({ length: size }, () => new Array(size).fill(false));
  const setFn = (x, y, dark) => {
    if (x >= 0 && x < size && y >= 0 && y < size) {
      modules[y][x] = !!dark;
      isFunction[y][x] = true;
    }
  };
  const getBit = (value, i) => ((value >>> i) & 1) !== 0;

  // timing patterns
  for (let i = 0; i < size; i++) {
    setFn(6, i, i % 2 === 0);
    setFn(i, 6, i % 2 === 0);
  }
  // finder patterns（含分隔白邊）
  const drawFinder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        setFn(cx + dx, cy + dy, dist !== 2 && dist !== 4);
      }
    }
  };
  drawFinder(3, 3);
  drawFinder(size - 4, 3);
  drawFinder(3, size - 4);
  // alignment patterns（避開三個 finder 角）
  const centers = QR_ALIGNMENT_CENTERS[version];
  for (const cy of centers) {
    for (const cx of centers) {
      const corner = (cx === centers[0] && cy === centers[0])
        || (cx === centers[0] && cy === centers[centers.length - 1])
        || (cx === centers[centers.length - 1] && cy === centers[0]);
      if (corner && centers.length > 1) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          setFn(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }
  // format info 保留區（先用 mask 0 佔位，選定 mask 後重畫）＋ dark module
  const drawFormat = (mask) => {
    const bits = formatBits(mask);
    for (let i = 0; i <= 5; i++) setFn(8, i, getBit(bits, i));
    setFn(8, 7, getBit(bits, 6));
    setFn(8, 8, getBit(bits, 7));
    setFn(7, 8, getBit(bits, 8));
    for (let i = 9; i < 15; i++) setFn(14 - i, 8, getBit(bits, i));
    for (let i = 0; i < 8; i++) setFn(size - 1 - i, 8, getBit(bits, i));
    for (let i = 8; i < 15; i++) setFn(8, size - 15 + i, getBit(bits, i));
    setFn(8, size - 8, true); // dark module
  };
  drawFormat(0);
  // version info（v>=7）
  if (version >= 7) {
    const bits = versionBits(version);
    for (let i = 0; i < 18; i++) {
      const dark = getBit(bits, i);
      setFn(size - 11 + (i % 3), Math.floor(i / 3), dark);
      setFn(Math.floor(i / 3), size - 11 + (i % 3), dark);
    }
  }
  // 資料位元（codewords＋remainder bits）之字形填入
  const codewords = interleaveWithEc(buildDataCodewords(bytes, version), version);
  const dataBits = [];
  for (const cw of codewords) for (let i = 7; i >= 0; i--) dataBits.push((cw >>> i) & 1);
  for (let i = 0; i < QR_REMAINDER_BITS[version]; i++) dataBits.push(0);
  let bitIdx = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5; // 跳過垂直 timing 欄
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!isFunction[y][x]) {
          modules[y][x] = bitIdx < dataBits.length && dataBits[bitIdx] === 1;
          bitIdx++;
        }
      }
    }
  }
  // 8 種 mask 逐一試：套用→畫 format→算 penalty，選最低（同分選編號小者）
  const applyMask = (mask) => {
    const formula = MASK_FORMULAS[mask];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunction[r][c] && formula(r, c)) modules[r][c] = !modules[r][c];
      }
    }
  };
  let bestMask = 0;
  let bestPenalty = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    applyMask(mask);
    drawFormat(mask);
    const penalty = maskPenalty(modules);
    if (penalty < bestPenalty) { bestPenalty = penalty; bestMask = mask; }
    applyMask(mask); // 還原（XOR 自反）
  }
  applyMask(bestMask);
  drawFormat(bestMask);
  return { version, size, mask: bestMask, modules };
}

// ---------------- 牌組 payload（卡池索引壓縮） ----------------

const PAYLOAD_VERSION = 1;
const INDEX_BITS = 14; // 卡池上限 16384 張
const QTY_BITS = 4; // 每筆張數 1–16（超過拆多筆，解碼合併）
const MAX_QTY_PER_ENTRY = 16;
const MAX_DECK_NAME_BYTES = 48; // 牌組名 UTF-8 上限（約 16 個中文字），超過截斷加「…」
const FORMAT_CODES = { standard: 0, eternal: 1, unlimited: 2 };
const FORMAT_BY_CODE = ['standard', 'eternal', 'unlimited'];

// 由卡片陣列產生排序後卡號清單（去重、字典序）。編碼/解碼必須用同一份
// 清單；指紋就是用來偵測兩邊清單不一致（卡池版本不同）。
export function sortedCardPoolIds(cards) {
  const ids = new Set();
  for (const card of cards || []) {
    const id = typeof card === 'string' ? card : card?.id;
    if (typeof id === 'string' && id) ids.add(id);
  }
  return [...ids].sort();
}

// 卡池指紋：張數＋FNV-1a 32-bit hash（對 id 以 '\n' 連接的 UTF-8）。
export function cardPoolFingerprint(sortedCardIds) {
  const ids = Array.isArray(sortedCardIds) ? sortedCardIds : [];
  const bytes = new TextEncoder().encode(ids.join('\n'));
  let hash = 0x811c9dc5;
  for (const b of bytes) {
    hash ^= b;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return { count: ids.length, hash };
}

function validatePool(sortedCardIds) {
  if (!Array.isArray(sortedCardIds) || !sortedCardIds.length) {
    throw qrError('bad-card-pool', '缺少卡池清單，無法編/解牌組 QR。請改用牌組代碼。');
  }
  if (sortedCardIds.length > 2 ** INDEX_BITS) {
    throw qrError('bad-card-pool', `卡池 ${sortedCardIds.length} 張超過 QR 索引上限 ${2 ** INDEX_BITS}，請改用牌組代碼。`);
  }
  return new Map(sortedCardIds.map((id, i) => [id, i]));
}

function truncateUtf8(text, maxBytes) {
  const enc = new TextEncoder();
  if (enc.encode(text).length <= maxBytes) return text;
  let out = '';
  for (const ch of text) {
    if (enc.encode(out + ch).length > maxBytes - 3) break; // 留 3 bytes 給「…」
    out += ch;
  }
  return `${out}…`;
}

// 牌組 → payload bytes。
// deck 形狀同 deckCode：{ name, format, main: [{id, qty}], contractCardId }
// 錯誤 code：'bad-card-pool' | 'unknown-card'（卡不在卡池）| 'bad-entry'
//            | 'deck-too-large'（種類太多，QR 放不下，請改用代碼）
export function encodeDeckQrPayload(deck, sortedCardIds) {
  const indexOf = validatePool(sortedCardIds);
  if (!deck || !Array.isArray(deck.main)) {
    throw qrError('bad-entry', '牌組資料不完整（缺少卡片清單），無法做成 QR。');
  }
  // 合併同卡號、驗證張數
  const merged = new Map();
  for (const entry of deck.main) {
    if (!entry || typeof entry.id !== 'string' || !entry.id
      || !Number.isInteger(entry.qty) || entry.qty < 1 || entry.qty > 99) {
      throw qrError('bad-entry', '牌組裡有不合理的卡片資料（卡號空白或張數異常），無法做成 QR。');
    }
    if (!indexOf.has(entry.id)) {
      throw qrError('unknown-card', `卡片 ${entry.id} 不在目前卡池中，無法做成 QR。請改用複製牌組代碼分享。`);
    }
    merged.set(entry.id, (merged.get(entry.id) || 0) + entry.qty);
  }
  let contractIndexPlusOne = 0;
  if (deck.contractCardId) {
    if (!indexOf.has(deck.contractCardId)) {
      throw qrError('unknown-card', `契約卡 ${deck.contractCardId} 不在目前卡池中，無法做成 QR。請改用複製牌組代碼分享。`);
    }
    contractIndexPlusOne = indexOf.get(deck.contractCardId) + 1;
  }
  // 依索引排序（確定性輸出）；張數 >16 拆筆
  const entries = [];
  for (const [id, qty] of [...merged.entries()].sort((a, b) => indexOf.get(a[0]) - indexOf.get(b[0]))) {
    let rest = qty;
    while (rest > 0) {
      const chunk = Math.min(MAX_QTY_PER_ENTRY, rest);
      entries.push({ index: indexOf.get(id), qty: chunk });
      rest -= chunk;
    }
  }
  if (entries.length > 255) {
    throw qrError('deck-too-large', '牌組卡片種類太多，QR 放不下。請改用複製牌組代碼分享。');
  }
  const { count, hash } = cardPoolFingerprint(sortedCardIds);
  const name = truncateUtf8(
    typeof deck.name === 'string' && deck.name.trim() ? deck.name.trim() : '未命名牌組',
    MAX_DECK_NAME_BYTES,
  );
  const format = typeof deck.format === 'string' && deck.format ? deck.format : 'standard';
  const enc = new TextEncoder();
  const nameBytes = enc.encode(name);
  const formatBytes = FORMAT_CODES[format] === undefined ? enc.encode(format) : null;
  if (formatBytes && formatBytes.length > 255) {
    throw qrError('bad-entry', '賽制名稱異常，無法做成 QR。');
  }
  const bytes = [];
  bytes.push(PAYLOAD_VERSION);
  bytes.push((count >>> 8) & 0xff, count & 0xff);
  bytes.push((hash >>> 24) & 0xff, (hash >>> 16) & 0xff, (hash >>> 8) & 0xff, hash & 0xff);
  if (formatBytes) bytes.push(255, formatBytes.length, ...formatBytes);
  else bytes.push(FORMAT_CODES[format]);
  bytes.push(nameBytes.length, ...nameBytes);
  bytes.push(entries.length);
  bytes.push((contractIndexPlusOne >>> 8) & 0xff, contractIndexPlusOne & 0xff);
  // 卡表 bitstream：每筆 14bit 索引＋4bit (qty-1)，MSB first，尾端補 0
  let acc = 0;
  let accBits = 0;
  const pushBits = (value, len) => {
    acc = (acc << len) | value;
    accBits += len;
    while (accBits >= 8) {
      accBits -= 8;
      bytes.push((acc >>> accBits) & 0xff);
    }
    acc &= (1 << accBits) - 1;
  };
  for (const e of entries) {
    pushBits(e.index, INDEX_BITS);
    pushBits(e.qty - 1, QTY_BITS);
  }
  if (accBits > 0) bytes.push((acc << (8 - accBits)) & 0xff);
  return Uint8Array.from(bytes);
}

// payload bytes → 牌組物件（與 deckCode.decodeDeck 同形狀：
// { name, format, main: [{id, qty}], contractCardId }，main 依卡池索引序）。
// 錯誤 code：'corrupt' | 'card-pool-mismatch'（指紋不符，請改用代碼）
export function decodeDeckQrPayload(bytes, sortedCardIds) {
  validatePool(sortedCardIds);
  const data = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes || []);
  const corrupt = () => qrError('corrupt', '牌組 QR 內容損壞，無法解析。請重新掃描，或改用貼上牌組代碼匯入。');
  let pos = 0;
  const take = (n) => {
    if (pos + n > data.length) throw corrupt();
    const slice = data.subarray(pos, pos + n);
    pos += n;
    return slice;
  };
  if (take(1)[0] !== PAYLOAD_VERSION) throw corrupt();
  const countBytes = take(2);
  const count = (countBytes[0] << 8) | countBytes[1];
  const hashBytes = take(4);
  const hash = ((hashBytes[0] << 24) | (hashBytes[1] << 16) | (hashBytes[2] << 8) | hashBytes[3]) >>> 0;
  const mine = cardPoolFingerprint(sortedCardIds);
  if (count !== mine.count || hash !== mine.hash) {
    throw qrError(
      'card-pool-mismatch',
      '這張 QR 是用不同版本的卡池產生的（卡片清單不一致），無法正確還原牌組。請改用貼上 BSDECK1. 牌組代碼匯入，或更新遊戲後再掃。',
    );
  }
  const formatCode = take(1)[0];
  let format;
  if (formatCode === 255) {
    const len = take(1)[0];
    format = new TextDecoder().decode(take(len)) || 'standard';
  } else if (FORMAT_BY_CODE[formatCode]) {
    format = FORMAT_BY_CODE[formatCode];
  } else {
    throw corrupt();
  }
  const nameLen = take(1)[0];
  const name = new TextDecoder().decode(take(nameLen)) || '匯入的牌組';
  const entryCount = take(1)[0];
  const contractBytes = take(2);
  const contractIndexPlusOne = (contractBytes[0] << 8) | contractBytes[1];
  if (contractIndexPlusOne > sortedCardIds.length) throw corrupt();
  const bitBytes = data.subarray(pos);
  if (bitBytes.length !== Math.ceil((entryCount * (INDEX_BITS + QTY_BITS)) / 8)) throw corrupt();
  let bitPos = 0;
  const readBits = (len) => {
    let value = 0;
    for (let i = 0; i < len; i++) {
      const byte = bitBytes[Math.floor(bitPos / 8)];
      value = (value << 1) | ((byte >>> (7 - (bitPos % 8))) & 1);
      bitPos++;
    }
    return value;
  };
  const merged = new Map();
  for (let i = 0; i < entryCount; i++) {
    const index = readBits(INDEX_BITS);
    const qty = readBits(QTY_BITS) + 1;
    if (index >= sortedCardIds.length) throw corrupt();
    const id = sortedCardIds[index];
    merged.set(id, (merged.get(id) || 0) + qty);
  }
  return {
    name,
    format,
    main: [...merged.entries()].map(([id, qty]) => ({ id, qty })),
    contractCardId: contractIndexPlusOne ? sortedCardIds[contractIndexPlusOne - 1] : null,
  };
}

// ---------------- 文字封裝 BSDECKQR1.<base64url> ----------------

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function bytesToBase64Url(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64_ALPHABET[a >>> 2];
    out += B64_ALPHABET[((a & 3) << 4) | (b >>> 4)];
    if (i + 1 < bytes.length) out += B64_ALPHABET[((b & 15) << 2) | (c >>> 6)];
    if (i + 2 < bytes.length) out += B64_ALPHABET[c & 63];
  }
  return out;
}

export function base64UrlToBytes(text) {
  const clean = String(text || '').replace(/=+$/, '');
  if (!/^[A-Za-z0-9_-]*$/.test(clean) || clean.length % 4 === 1) {
    throw qrError('corrupt', '牌組 QR 內容損壞，無法解析。請重新掃描，或改用貼上牌組代碼匯入。');
  }
  const bytes = [];
  let acc = 0;
  let accBits = 0;
  for (const ch of clean) {
    acc = (acc << 6) | B64_ALPHABET.indexOf(ch);
    accBits += 6;
    if (accBits >= 8) {
      accBits -= 8;
      bytes.push((acc >>> accBits) & 0xff);
    }
    acc &= (1 << accBits) - 1;
  }
  return Uint8Array.from(bytes);
}

// 牌組 → QR 內容文字（BSDECKQR1.…）。文字超過 QR 容量時丟
// code 'qr-too-large'，UI 應提示改用複製牌組代碼。
export function encodeDeckQrText(deck, sortedCardIds) {
  const text = DECK_QR_PREFIX + bytesToBase64Url(encodeDeckQrPayload(deck, sortedCardIds));
  if (text.length > QR_BYTE_CAPACITY_MAX) {
    throw qrError(
      'qr-too-large',
      `這副牌組太大，QR 放不下（需 ${text.length} 字元，上限 ${QR_BYTE_CAPACITY_MAX}）。請改用複製牌組代碼分享。`,
    );
  }
  return text;
}

// 掃描/貼上的文字分類，UI 據此分流：'deck-qr' | 'deck-code' | 'unknown'
export function classifyQrText(text) {
  const compact = typeof text === 'string' ? text.replace(/\s+/g, '') : '';
  if (compact.startsWith(DECK_QR_PREFIX)) return 'deck-qr';
  if (compact.startsWith('BSDECK1.')) return 'deck-code';
  return 'unknown';
}

// QR 文字 → 牌組物件。錯誤 code 同 decodeDeckQrPayload，另有
// 'bad-prefix'（不是 BSDECKQR1. 開頭）與 'deck-code-not-qr'
// （掃到的是 BSDECK1. 代碼，應走 deckCode.decodeDeck）。
export function decodeDeckQrText(text, sortedCardIds) {
  const compact = typeof text === 'string' ? text.replace(/\s+/g, '') : '';
  if (compact.startsWith('BSDECK1.')) {
    throw qrError('deck-code-not-qr', '這是 BSDECK1. 牌組代碼（不是 QR 內容），請用「貼上代碼匯入」。');
  }
  if (!compact.startsWith(DECK_QR_PREFIX)) {
    throw qrError('bad-prefix', '這不是牌組 QR（應以 BSDECKQR1. 開頭）。請重新掃描分享者的 QR，或改用貼上牌組代碼匯入。');
  }
  return decodeDeckQrPayload(base64UrlToBytes(compact.slice(DECK_QR_PREFIX.length)), sortedCardIds);
}

// 一步到位：牌組 → { text, version, size, mask, modules }（UI 顯示用）。
export function encodeDeckQr(deck, sortedCardIds) {
  const text = encodeDeckQrText(deck, sortedCardIds);
  return { text, ...encodeQrMatrix(text) };
}

// ---------------- 顯示輔助（SVG / Canvas） ----------------

const modulesOf = (matrix) => (Array.isArray(matrix) ? matrix : matrix?.modules);
const safeColor = (v, fallback) => (/^#[0-9a-fA-F]{3,8}$/.test(v || '') ? v : fallback);
const escXml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
}[c]));

// QR 矩陣 → SVG 字串（含 quiet zone）。matrix 可傳 encodeQrMatrix 的
// 回傳物件或 modules 二維陣列。opts: { scale=8, quietZone=4, dark, light, title }
export function qrSvgString(matrix, {
  scale = 8, quietZone = 4, dark = '#000000', light = '#ffffff', title = '牌組 QR',
} = {}) {
  const modules = modulesOf(matrix);
  if (!Array.isArray(modules) || !modules.length) {
    throw qrError('bad-matrix', 'QR 矩陣不存在，無法產生 SVG。');
  }
  const size = modules.length;
  const q = Math.max(0, Math.floor(quietZone) || 0);
  const total = size + q * 2;
  const px = Math.max(1, Math.floor(scale) || 8) * total;
  let path = '';
  for (let r = 0; r < size; r++) {
    let c = 0;
    while (c < size) {
      if (!modules[r][c]) { c++; continue; }
      let len = 1;
      while (c + len < size && modules[r][c + len]) len++;
      path += `M${c + q} ${r + q}h${len}v1h${-len}z`;
      c += len;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${total} ${total}" role="img" aria-label="${escXml(title)}">`
    + `<title>${escXml(title)}</title>`
    + `<rect width="${total}" height="${total}" fill="${safeColor(light, '#ffffff')}"/>`
    + `<path d="${path}" fill="${safeColor(dark, '#000000')}"/></svg>`;
}

// QR 矩陣畫到 canvas（含 quiet zone）。Node/無 canvas 回 false 不拋錯。
export function renderQrCanvas(canvas, matrix, scale = 8, { quietZone = 4, dark = '#000000', light = '#ffffff' } = {}) {
  const modules = modulesOf(matrix);
  if (!canvas || typeof canvas.getContext !== 'function' || !Array.isArray(modules) || !modules.length) {
    return false;
  }
  try {
    const size = modules.length;
    const q = Math.max(0, Math.floor(quietZone) || 0);
    const cell = Math.max(1, Math.floor(scale) || 8);
    canvas.width = (size + q * 2) * cell;
    canvas.height = (size + q * 2) * cell;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    ctx.fillStyle = safeColor(light, '#ffffff');
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = safeColor(dark, '#000000');
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (modules[r][c]) ctx.fillRect((c + q) * cell, (r + q) * cell, cell, cell);
      }
    }
    return true;
  } catch {
    return false;
  }
}

// ---------------- 相機掃描（BarcodeDetector） ----------------

export function isQrScanSupported() {
  return typeof window !== 'undefined'
    && typeof window.BarcodeDetector === 'function'
    && !!navigator?.mediaDevices?.getUserMedia;
}

// 開相機掃 QR：成功呼叫 onResult(rawValue) 後自動停止；失敗呼叫
// onError({ code, message })，code 為：
//   'no-video-element' | 'barcode-detector-unsupported' |
//   'camera-unsupported' | 'camera-denied' | 'camera-error'
// UI 收到不支援類錯誤應降級顯示「貼上牌組代碼」。
// 回傳 stop 函式（可重複呼叫，停止串流與偵測迴圈）；
// stop.ready 為啟動完成的 Promise（resolve true=已開始掃描）。
export function scanQrWithCamera(videoEl, { onResult, onError, intervalMs = 250 } = {}) {
  let stopped = false;
  let stream = null;
  let timer = null;
  let detecting = false;
  const fail = (code, message) => { try { onError?.({ code, message }); } catch { /* UI 回呼錯誤不外拋 */ } };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (timer) { clearInterval(timer); timer = null; }
    if (stream) {
      for (const track of stream.getTracks()) { try { track.stop(); } catch { /* ignore */ } }
      stream = null;
    }
    if (videoEl) {
      try { videoEl.pause?.(); } catch { /* ignore */ }
      try { videoEl.srcObject = null; } catch { /* ignore */ }
    }
  };
  stop.ready = (async () => {
    if (!videoEl) {
      fail('no-video-element', '找不到相機預覽元素，無法掃描。請改用貼上牌組代碼匯入。');
      return false;
    }
    if (typeof window === 'undefined' || typeof window.BarcodeDetector !== 'function') {
      fail('barcode-detector-unsupported', '此瀏覽器不支援 QR 掃描（BarcodeDetector）。請改用貼上牌組代碼匯入。');
      return false;
    }
    if (!navigator?.mediaDevices?.getUserMedia) {
      fail('camera-unsupported', '此裝置/瀏覽器不支援相機存取。請改用貼上牌組代碼匯入。');
      return false;
    }
    try {
      const formats = await window.BarcodeDetector.getSupportedFormats?.();
      if (Array.isArray(formats) && formats.length && !formats.includes('qr_code')) {
        fail('barcode-detector-unsupported', '此瀏覽器的條碼偵測不支援 QR Code。請改用貼上牌組代碼匯入。');
        return false;
      }
    } catch { /* 查不到支援清單就直接試 */ }
    let detector;
    try {
      detector = new window.BarcodeDetector({ formats: ['qr_code'] });
    } catch {
      fail('barcode-detector-unsupported', '此瀏覽器不支援 QR 掃描（BarcodeDetector）。請改用貼上牌組代碼匯入。');
      return false;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
    } catch (err) {
      const denied = err?.name === 'NotAllowedError' || err?.name === 'SecurityError';
      fail(
        denied ? 'camera-denied' : 'camera-error',
        denied
          ? '相機權限被拒絕。請允許相機權限後再掃，或改用貼上牌組代碼匯入。'
          : '無法開啟相機。請改用貼上牌組代碼匯入。',
      );
      return false;
    }
    if (stopped) { // 啟動途中 UI 已取消
      for (const track of stream.getTracks()) { try { track.stop(); } catch { /* ignore */ } }
      stream = null;
      return false;
    }
    try {
      videoEl.srcObject = stream;
      videoEl.setAttribute?.('playsinline', '');
      await videoEl.play?.();
    } catch {
      fail('camera-error', '相機預覽啟動失敗。請改用貼上牌組代碼匯入。');
      stop();
      return false;
    }
    timer = setInterval(async () => {
      if (stopped || detecting) return;
      detecting = true;
      try {
        const codes = await detector.detect(videoEl);
        const hit = (codes || []).find((c) => c && typeof c.rawValue === 'string' && c.rawValue);
        if (hit && !stopped) {
          stop();
          try { onResult?.(hit.rawValue); } catch { /* UI 回呼錯誤不外拋 */ }
        }
      } catch { /* 單幀偵測失敗（畫面未就緒等）忽略，下一幀再試 */ } finally {
        detecting = false;
      }
    }, Math.max(100, intervalMs || 250));
    return true;
  })();
  return stop;
}
