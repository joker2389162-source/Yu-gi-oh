// 改進批次14 子任務B 測試：合作接力 coop、牌組 QR 分享、戰績匯出、
// 音效包擴充＋BGM。全部純函式/Node 安全路徑，不需瀏覽器與伺服器。
// QR 另含獨立解碼驗證：讀 format bits 驗 BCH、去 mask、之字形讀回
// codewords、去交錯、驗 Reed-Solomon syndrome 為 0、還原 byte payload。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createCoopSession, currentLeg, recordLegResult, coopSummary, coopLegPoints,
  saveCoopHistory, loadCoopHistory, clearCoopHistory,
  saveCoopSession, loadCoopSession, MAX_COOP_HISTORY,
} from '../../client/js/coop.js';
import {
  encodeQrMatrix, qrByteCapacity, qrSvgString, renderQrCanvas,
  sortedCardPoolIds, cardPoolFingerprint,
  encodeDeckQrPayload, decodeDeckQrPayload,
  encodeDeckQrText, decodeDeckQrText, encodeDeckQr, classifyQrText,
  scanQrWithCamera, isQrScanSupported, DECK_QR_PREFIX,
} from '../../client/js/qrShare.js';
import {
  recordsToCsv, csvEscape, monthlyReport, monthlyReportSvg,
  downloadTextFile, recordsCsvFilename, monthlyReportFilename,
} from '../../client/js/statsExport.js';
import {
  SOUND_EVENTS, SOUND_RECIPES, mapLogEntry, selectSoundBatch,
  normalizeSoundSettings, normalizeBgmSettings,
  setBgmEnabled, isBgmEnabled, setBgmVolume, getBgmSettings, isBgmPlaying,
  playSound, BGM_PROGRESSION,
} from '../../client/js/sound.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../shared/data');
let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

function fakeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

// ---------- 1. coop 合作接力：計分/流程/不可變/歷史 ----------
{
  // 計分：勝+3；敗依勝方剩餘生命 1→+2、2→+1、>=3或未知→+0
  assert.deepEqual(coopLegPoints({ winner: 'human', humanLifeLeft: 1 }), { humanPoints: 3, aiPoints: 2 });
  assert.deepEqual(coopLegPoints({ winner: 'human', humanLifeLeft: 2 }), { humanPoints: 3, aiPoints: 1 });
  assert.deepEqual(coopLegPoints({ winner: 'human', humanLifeLeft: 5 }), { humanPoints: 3, aiPoints: 0 });
  assert.deepEqual(coopLegPoints({ winner: 'ai', aiLifeLeft: 1 }), { humanPoints: 2, aiPoints: 3 });
  assert.deepEqual(coopLegPoints({ winner: 'ai' }), { humanPoints: 0, aiPoints: 3 });
  assert.throws(() => coopLegPoints({ winner: 'draw' }), /winner/);

  const mk = (opts = {}) => createCoopSession({
    players: [
      { name: '小明', deckId: 'd1', deckName: '紅雲' },
      { name: '小華', deckId: 'd2', deckName: '蒼海' },
    ],
    aiDecks: [{ deckId: 'STD-RED', deckName: 'AI紅' }, { deckId: 'STD-BLUE', deckName: 'AI藍' }],
    difficulty: 'hard',
    now: new Date(2026, 11, 23, 10, 0),
    ...opts,
  });
  assert.throws(() => createCoopSession({ players: [{}], aiDecks: [{}, {}] }), /2 位玩家/);
  assert.throws(() => createCoopSession({ players: [{}, {}], aiDecks: [{}] }), /2 副 AI/);

  let s = mk();
  assert.equal(s.status, 'in-progress');
  assert.equal(currentLeg(s).index, 0);
  assert.match(currentLeg(s).label, /第 1 場：小明「紅雲」vs AI「AI紅」/);
  assert.match(coopSummary(s).text, /進行中/);

  // 第一場險勝（剩1生命）→ 3:2；原 session 不被改（不可變）
  const s1 = recordLegResult(s, { winner: 'human', humanLifeLeft: 1, aiLifeLeft: 0, turns: 12 });
  assert.equal(s.legs[0].status, 'pending', '原 session 不可變');
  assert.equal(s1.teamScore, 3);
  assert.equal(s1.aiScore, 2);
  assert.equal(currentLeg(s1).index, 1);
  // 第二場大敗（AI剩5）→ 總分 3:5 團隊落敗（一勝一敗由接近程度決定）
  const s2 = recordLegResult(s1, { winner: 'ai', humanLifeLeft: 0, aiLifeLeft: 5, turns: 9 });
  assert.equal(s2.status, 'finished');
  assert.equal(s2.outcome, 'loss');
  assert.equal(currentLeg(s2), null);
  const sum = coopSummary(s2);
  assert.equal(sum.outcomeLabel, '團隊落敗');
  assert.match(sum.text, /合作接力結束/);
  assert.match(sum.text, /第 1 場：小明「紅雲」勝/);
  // 已結束重複記錄冪等；JSON 序列化往返不變
  assert.deepEqual(recordLegResult(s2, { winner: 'human' }), s2);
  assert.deepEqual(JSON.parse(JSON.stringify(s2)), s2);

  // 兩場全勝必勝、都險勝一勝一敗平手、solo 標籤
  let win = mk();
  win = recordLegResult(win, { winner: 'human', humanLifeLeft: 1 });
  win = recordLegResult(win, { winner: 'human', humanLifeLeft: 1 });
  assert.equal(win.outcome, 'win'); // 6:4
  let draw = mk({ solo: true });
  assert.match(currentLeg(draw).label, /單人操控第 1 副/);
  draw = recordLegResult(draw, { winner: 'human', humanLifeLeft: 1 });
  draw = recordLegResult(draw, { winner: 'ai', aiLifeLeft: 1 });
  assert.equal(draw.outcome, 'draw'); // 5:5
  assert.match(coopSummary(draw).text, /單人操控兩副/);
  assert.equal(mk({ difficulty: 'bogus' }).difficulty, 'normal', '未知難度退回普通');

  // 歷史：只記已結束、去重、上限 50、storage 注入
  const storage = fakeStorage();
  assert.equal(saveCoopHistory(s1, storage).saved, false, '未結束不記歷史');
  assert.equal(saveCoopHistory(s2, storage).saved, true);
  assert.equal(saveCoopHistory(s2, storage).saved, false, '同 id 去重');
  assert.equal(loadCoopHistory(storage).length, 1);
  assert.equal(loadCoopHistory(storage)[0].outcome, 'loss');
  for (let i = 0; i < MAX_COOP_HISTORY + 5; i++) {
    let x = mk();
    x.id = `coop-test-${i}`;
    x = recordLegResult(x, { winner: 'human', humanLifeLeft: 5 });
    x = recordLegResult(x, { winner: 'human', humanLifeLeft: 5 });
    saveCoopHistory(x, storage);
  }
  assert.equal(loadCoopHistory(storage).length, MAX_COOP_HISTORY, '歷史上限 50');
  assert.equal(clearCoopHistory(storage), true);
  assert.deepEqual(loadCoopHistory(storage), []);
  assert.deepEqual(loadCoopHistory(null), []);
  // 進行中暫存往返
  assert.equal(saveCoopSession(s1, storage), true);
  assert.deepEqual(loadCoopSession(storage), s1);
  saveCoopSession(null, storage);
  assert.equal(loadCoopSession(storage), null);
  ok('coop 計分/接力流程/勝敗平手/solo/不可變/歷史上限與去重');
}

// ---------- 2. QR 編碼器結構＋獨立解碼驗證 ----------
// EC level M 分塊表（測試端獨立抄錄標準表，用於去交錯）
const M_BLOCKS = {
  1: [10, [[1, 16]]], 2: [16, [[1, 28]]], 3: [26, [[1, 44]]],
  4: [18, [[2, 32]]], 5: [24, [[2, 43]]], 6: [16, [[4, 27]]],
  7: [18, [[4, 31]]], 8: [22, [[2, 38], [2, 39]]],
  9: [22, [[3, 36], [2, 37]]], 10: [26, [[4, 43], [1, 44]]],
};
const ALIGN = {
  1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30],
  6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50],
};
const MASKS = [
  (r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0, (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];
// GF(256)（測試端獨立實作，驗 RS syndrome）
const EXP = new Uint8Array(512); const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}
const gfMul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function decodeQrForTest({ version, size, modules }) {
  // format bits（第一份）：讀 15 bits，驗 BCH 可被生成多項式 0x537 整除
  const bit = (x, y) => (modules[y][x] ? 1 : 0);
  let fmt = 0;
  const fmtPos = [];
  for (let i = 0; i <= 5; i++) fmtPos.push([8, i]);
  fmtPos.push([8, 7], [8, 8], [7, 8]);
  for (let i = 9; i < 15; i++) fmtPos.push([14 - i, 8]);
  fmtPos.forEach(([x, y], i) => { fmt |= bit(x, y) << i; });
  const unmasked = fmt ^ 0x5412;
  let rem = unmasked;
  for (let i = 14; i >= 10; i--) if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  assert.equal(rem, 0, 'format bits BCH 檢查通過');
  const fmtData = unmasked >>> 10;
  assert.equal(fmtData >>> 3, 0b00, 'EC level 指示位元為 M(00)');
  const mask = fmtData & 7;
  // dark module 與 timing
  assert.equal(modules[size - 8][8], true, 'dark module 為黑');
  for (let i = 8; i < size - 8; i++) {
    assert.equal(modules[6][i], i % 2 === 0, '水平 timing 交替');
    assert.equal(modules[i][6], i % 2 === 0, '垂直 timing 交替');
  }
  // version info（v>=7）：18 bits，驗 BCH（生成多項式 0x1f25）
  if (version >= 7) {
    let vbits = 0;
    for (let i = 0; i < 18; i++) vbits |= bit(size - 11 + (i % 3), Math.floor(i / 3)) << i;
    assert.equal(vbits >>> 12, version, 'version info 版本號');
    let vrem = vbits;
    for (let i = 17; i >= 12; i--) if ((vrem >>> i) & 1) vrem ^= 0x1f25 << (i - 12);
    assert.equal(vrem, 0, 'version bits BCH 檢查通過');
  }
  // function module 地圖（測試端依規格重建）
  const isFn = Array.from({ length: size }, () => new Array(size).fill(false));
  const mark = (x, y) => { if (x >= 0 && x < size && y >= 0 && y < size) isFn[y][x] = true; };
  for (let i = 0; i < size; i++) { mark(6, i); mark(i, 6); }
  for (let y = 0; y <= 8; y++) for (let x = 0; x <= 8; x++) mark(x, y);
  for (let y = 0; y <= 8; y++) for (let x = size - 8; x < size; x++) mark(x, y);
  for (let y = size - 8; y < size; y++) for (let x = 0; x <= 8; x++) mark(x, y);
  const centers = ALIGN[version];
  for (const cy of centers) for (const cx of centers) {
    const corner = centers.length > 1 && ((cx === centers[0] && cy === centers[0])
      || (cx === centers[0] && cy === centers.at(-1))
      || (cx === centers.at(-1) && cy === centers[0]));
    if (corner) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) mark(cx + dx, cy + dy);
  }
  if (version >= 7) {
    for (let i = 0; i < 18; i++) {
      mark(size - 11 + (i % 3), Math.floor(i / 3));
      mark(Math.floor(i / 3), size - 11 + (i % 3));
    }
  }
  // 去 mask＋之字形讀 bits
  const bits = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
        if (!isFn[y][x]) bits.push(bit(x, y) ^ (MASKS[mask](y, x) ? 1 : 0));
      }
    }
  }
  const codewords = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    codewords.push(bits.slice(i, i + 8).reduce((v, b) => (v << 1) | b, 0));
  }
  // 去交錯：還原各 block 的 data+ec，驗 RS syndrome 全 0
  const [ecLen, groups] = M_BLOCKS[version];
  const blockLens = groups.flatMap(([n, len]) => new Array(n).fill(len));
  const blocks = blockLens.map((len) => ({ data: new Array(len), ec: new Array(ecLen) }));
  let p = 0;
  for (let i = 0; i < Math.max(...blockLens); i++) {
    for (const b of blocks) if (i < b.data.length) b.data[i] = codewords[p++];
  }
  for (let i = 0; i < ecLen; i++) for (const b of blocks) b.ec[i] = codewords[p++];
  assert.equal(p, codewords.length, 'codeword 總數吻合');
  for (const b of blocks) {
    const poly = [...b.data, ...b.ec];
    for (let root = 0; root < ecLen; root++) {
      // 在 x = 2^root 處求值（Horner），RS 碼字應為 0
      let acc = 0;
      for (const coef of poly) acc = gfMul(acc, EXP[root]) ^ coef;
      assert.equal(acc, 0, `RS syndrome root=${root} 為 0`);
    }
  }
  // 解析 byte mode payload
  const dataBits = blocks.flatMap((b) => b.data)
    .flatMap((cw) => Array.from({ length: 8 }, (_, i) => (cw >>> (7 - i)) & 1));
  let q = 0;
  const read = (len) => { let v = 0; for (let i = 0; i < len; i++) v = (v << 1) | dataBits[q++]; return v; };
  assert.equal(read(4), 0b0100, 'byte mode');
  const len = read(version <= 9 ? 8 : 16);
  const bytes = Array.from({ length: len }, () => read(8));
  return { mask, bytes: Uint8Array.from(bytes) };
}

{
  // 容量表（標準 M byte 容量）
  assert.deepEqual(
    Array.from({ length: 10 }, (_, i) => qrByteCapacity(i + 1)),
    [14, 26, 42, 62, 84, 106, 122, 152, 180, 213],
  );
  const cases = [
    'HELLO', // v1
    'BSDECKQR1.' + 'Ab3-_'.repeat(18), // 中型（牌組 QR 典型長度）
    'x'.repeat(150), // v8
    'y'.repeat(213), // v10 上限
    '中文牌組測試', // UTF-8 bytes
  ];
  for (const text of cases) {
    const qr = encodeQrMatrix(text);
    assert.equal(qr.size, qr.version * 4 + 17);
    assert.equal(qr.modules.length, qr.size);
    // finder pattern 三角
    for (const [cx, cy] of [[3, 3], [qr.size - 4, 3], [3, qr.size - 4]]) {
      assert.equal(qr.modules[cy][cx], true, 'finder 中心黑');
      assert.equal(qr.modules[cy - 2][cx], false, 'finder 白圈');
      assert.equal(qr.modules[cy - 3][cx], true, 'finder 黑框');
    }
    const decoded = decodeQrForTest(qr);
    assert.equal(decoded.mask, qr.mask, 'format bits mask 與回傳一致');
    assert.equal(new TextDecoder().decode(decoded.bytes), text, `v${qr.version} payload 還原`);
  }
  assert.equal(encodeQrMatrix('HELLO').version, 1, '自動選最小版');
  assert.equal(encodeQrMatrix('y'.repeat(213)).version, 10);
  assert.throws(
    () => encodeQrMatrix('y'.repeat(214)),
    (e) => e.code === 'qr-too-large' && /牌組代碼/.test(e.message),
  );
  // bytes 輸入與 minVersion
  assert.equal(encodeQrMatrix(new Uint8Array([1, 2, 3]), { minVersion: 5 }).version, 5);
  ok('QR 結構（finder/timing/dark module）＋format/version BCH＋RS syndrome＋payload 還原（v1–v10）');
}

// ---------- 3. 牌組 QR payload round-trip / 指紋 / 錯誤 ----------
{
  const cards = JSON.parse(readFileSync(join(dataDir, 'cards.json'), 'utf-8'));
  const cardList = Array.isArray(cards) ? cards : cards.cards;
  const pool = sortedCardPoolIds(cardList);
  assert.ok(pool.length > 10000 && pool.length <= 16384, `卡池 ${pool.length} 張在 14bit 內`);
  assert.deepEqual(pool, [...pool].sort(), '卡池已排序');
  const fp = cardPoolFingerprint(pool);
  assert.equal(fp.count, pool.length);

  const starters = JSON.parse(readFileSync(join(dataDir, 'starters.json'), 'utf-8')).starters;
  const stdRed = starters.find((s) => s.id === 'STD-RED');
  const deck = { name: stdRed.name, format: stdRed.format, main: stdRed.main, contractCardId: null };
  const payload = encodeDeckQrPayload(deck, pool);
  assert.ok(payload instanceof Uint8Array);
  const back = decodeDeckQrPayload(payload, pool);
  assert.equal(back.name, deck.name);
  assert.equal(back.format, 'standard');
  assert.equal(back.contractCardId, null);
  const toMap = (main) => Object.fromEntries(main.map((e) => [e.id, e.qty]));
  assert.deepEqual(toMap(back.main), toMap(deck.main), '卡表 round-trip');
  assert.equal(back.main.reduce((s, e) => s + e.qty, 0), 40);

  const text = encodeDeckQrText(deck, pool);
  assert.ok(text.startsWith(DECK_QR_PREFIX));
  assert.ok(text.length <= 213, `QR 文字 ${text.length} 字元在容量內`);
  assert.deepEqual(decodeDeckQrText(text, pool), back);
  const qr = encodeDeckQr(deck, pool);
  assert.equal(qr.text, text);
  assert.ok(qr.version >= 1 && qr.version <= 10);
  assert.equal(new TextDecoder().decode(decodeQrForTest(qr).bytes), text, '牌組 QR 矩陣可解回文字');
  assert.equal(classifyQrText(text), 'deck-qr');
  assert.equal(classifyQrText('BSDECK1.abc'), 'deck-code');
  assert.equal(classifyQrText('hello'), 'unknown');

  // 契約卡＋張數拆筆（qty 20 > 16）＋自訂賽制＋長牌組名截斷
  const deck2 = {
    name: '超級無敵長的牌組名稱測試測試測試測試測試測試測試',
    format: 'custom-format',
    main: [{ id: pool[10], qty: 20 }, { id: pool[20], qty: 3 }],
    contractCardId: pool[10],
  };
  const back2 = decodeDeckQrText(encodeDeckQrText(deck2, pool), pool);
  assert.equal(back2.contractCardId, pool[10]);
  assert.equal(back2.format, 'custom-format');
  assert.deepEqual(toMap(back2.main), { [pool[10]]: 20, [pool[20]]: 3 });
  assert.ok(back2.name.endsWith('…') && back2.name.length < deck2.name.length, '長名截斷');

  // 指紋不符（卡池少一張）→ 明確錯誤請改用代碼
  const otherPool = pool.slice(1);
  assert.throws(
    () => decodeDeckQrText(text, otherPool),
    (e) => e.code === 'card-pool-mismatch' && /牌組代碼/.test(e.message),
  );
  // 未知卡 / 壞張數 / 損壞內容 / 前綴錯誤
  assert.throws(
    () => encodeDeckQrPayload({ name: 'x', format: 'standard', main: [{ id: 'NOPE-999', qty: 3 }] }, pool),
    (e) => e.code === 'unknown-card',
  );
  assert.throws(
    () => encodeDeckQrPayload({ name: 'x', main: [{ id: pool[0], qty: 0 }] }, pool),
    (e) => e.code === 'bad-entry',
  );
  assert.throws(
    () => decodeDeckQrText('BSDECKQR1.!!!', pool),
    (e) => e.code === 'corrupt',
  );
  assert.throws(
    () => decodeDeckQrText('BSDECK1.abc', pool),
    (e) => e.code === 'deck-code-not-qr',
  );
  assert.throws(
    () => decodeDeckQrText('random', pool),
    (e) => e.code === 'bad-prefix',
  );
  const truncated = payload.subarray(0, payload.length - 3);
  assert.throws(() => decodeDeckQrPayload(truncated, pool), (e) => e.code === 'corrupt');
  ok(`牌組 QR payload round-trip（真卡池 ${pool.length} 張、文字 ${text.length} 字元 v${qr.version}）/指紋/錯誤分類`);
}

// ---------- 4. QR 顯示輔助與掃描降級 ----------
{
  const qr = encodeQrMatrix('HELLO');
  const svg = qrSvgString(qr, { title: '<b>牌組</b>' });
  assert.match(svg, /^<svg /);
  assert.ok(svg.includes(`viewBox="0 0 ${qr.size + 8} ${qr.size + 8}"`), '含 quiet zone');
  assert.ok(!svg.includes('<b>牌組</b>'), 'title XML 跳脫');
  assert.ok(svg.includes('&lt;b&gt;'));
  const evil = qrSvgString(qr.modules, { dark: 'red" onload="x' });
  assert.ok(!evil.includes('onload'), '顏色注入被擋');
  // canvas 假物件
  const fills = [];
  const canvas = {
    width: 0, height: 0,
    getContext: () => ({ fillStyle: '', fillRect: (...a) => fills.push(a) }),
  };
  assert.equal(renderQrCanvas(canvas, qr, 4), true);
  assert.equal(canvas.width, (qr.size + 8) * 4);
  assert.ok(fills.length > 50);
  assert.equal(renderQrCanvas(null, qr), false, 'Node/無 canvas 安全回 false');

  // 掃描：Node 無 BarcodeDetector → 明確錯誤碼；無 video 元素亦然
  assert.equal(isQrScanSupported(), false);
  const errors = [];
  const stop = scanQrWithCamera({}, { onError: (e) => errors.push(e) });
  assert.equal(typeof stop, 'function');
  assert.equal(await stop.ready, false);
  assert.equal(errors[0].code, 'barcode-detector-unsupported');
  stop(); stop(); // 可重複呼叫
  const errors2 = [];
  const stop2 = scanQrWithCamera(null, { onError: (e) => errors2.push(e) });
  assert.equal(await stop2.ready, false);
  assert.equal(errors2[0].code, 'no-video-element');
  ok('QR SVG/canvas 輔助＋掃描不支援降級錯誤碼');
}

// ---------- 5. 戰績 CSV / 月報 / SVG ----------
{
  const rec = (over) => ({
    id: `r-${Math.random().toString(36).slice(2, 8)}`,
    finishedAt: new Date(2026, 11, 5, 20, 30, 0).toISOString(),
    mode: 'pve', winnerIndex: 0, myIndex: 0,
    deckNames: ['紅雲', 'AI蒼海'], deckIds: ['d1', 'STD-BLUE'],
    deckColors: ['red', 'blue'], deckKinds: ['own', 'starter'],
    firstPlayerIndex: 0, turns: 12, aiDifficulty: 'hard', endReason: 'game-end',
    ...over,
  });
  // CSV：BOM、表頭、跳脫（逗號/引號/換行/公式注入）、雙人列
  const csv = recordsToCsv([
    rec({ deckNames: ['紅, "雲"\n二代', '=HYPERLINK("x")'] }),
    rec({
      mode: 'hotseat', winnerIndex: 1, myIndex: null,
      deckNames: ['玩家一牌', '玩家二牌'], aiDifficulty: null, turns: null,
    }),
    { bogus: true }, // 不合法紀錄略過
  ]);
  assert.ok(csv.startsWith('\uFEFF'), 'UTF-8 BOM');
  const lines = csv.slice(1).split('\r\n');
  assert.equal(lines[0], '日期時間,模式,結果,我的牌組,對手牌組,我的主色,對手主色,先後攻,回合數,AI難度,結束原因,紀錄ID');
  assert.ok(csv.includes('"紅, ""雲""\n二代"'), '逗號/引號/換行跳脫');
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`), '公式注入前綴');
  assert.ok(csv.includes('本機雙人,玩家2勝,玩家一牌,玩家二牌'), '雙人列');
  assert.ok(csv.includes('2026/12/05 20:30:00,單機對電腦,勝'), '本地日期格式化');
  assert.ok(!recordsToCsv([], { bom: false }).startsWith('\uFEFF'));
  assert.equal(csvEscape('a"b'), '"a""b"');
  assert.equal(csvEscape(null), '');

  // 月報：跨月過濾、連勝（雙人不中斷）、依模式/牌組/顏色、每日
  const day = (d, over = {}) => rec({
    finishedAt: new Date(2026, 11, d, 21, 0).toISOString(), ...over,
  });
  const records = [
    rec({ finishedAt: new Date(2026, 10, 30, 21, 0).toISOString() }), // 11月，不計
    day(1), day(2), // 勝 勝
    day(3, { winnerIndex: 1 }), // 敗
    day(4), day(5), day(6), // 勝 勝 勝（最長連勝 3）
    day(7, { mode: 'hotseat', winnerIndex: 0, myIndex: null, aiDifficulty: null }),
    day(8, { // 換牌組/顏色/模式再勝（連勝延續到 4）
      mode: 'online', aiDifficulty: null,
      deckNames: ['蒼海', '紫苑'], deckIds: ['d2', 'x'],
      deckColors: ['blue', 'purple'], firstPlayerIndex: 1, turns: 8,
    }),
  ];
  const report = monthlyReport(records, { year: 2026, month: 12 });
  assert.equal(report.label, '2026年12月');
  assert.equal(report.total, 8);
  assert.equal(report.wins, 6);
  assert.equal(report.losses, 1);
  assert.equal(report.hotseatGames, 1);
  assert.equal(report.longestWinStreak, 4, '雙人不中斷連勝');
  assert.equal(report.longestLossStreak, 1);
  assert.equal(report.byMode.pve.games, 6);
  assert.equal(report.byMode.online.wins, 1);
  assert.equal(report.mostPlayedDeck.name, '紅雲');
  assert.equal(report.byMyColor.find((c) => c.color === 'red').games, 6);
  assert.equal(report.byOpponentColor.find((c) => c.color === 'purple').wins, 1);
  assert.equal(report.byFirstSecond.first.games, 6);
  assert.equal(report.byFirstSecond.second.games, 1);
  assert.equal(report.daily.length, 31);
  assert.equal(report.daily[0].wins, 1);
  assert.ok(report.avgTurns > 0);
  assert.throws(() => monthlyReport([], { year: 2026, month: 13 }), RangeError);
  assert.equal(monthlyReport([], { year: 2024, month: 2 }).daily.length, 29, '閏年二月');
  assert.equal(monthlyReport([], { year: 2026, month: 2 }).total, 0);

  // SVG 月報：結構、跳脫、無外部資源
  const evilReport = monthlyReport([
    day(1, { deckNames: ['<script>alert(1)</script>', 'AI'] }),
  ], { year: 2026, month: 12 });
  const svg = monthlyReportSvg(evilReport);
  assert.match(svg, /^<svg /);
  assert.ok(svg.includes('戰績月報・2026年12月'));
  assert.ok(svg.includes('每日場次') && svg.includes('依模式勝率') && svg.includes('依牌組勝率'));
  assert.ok(!svg.includes('<script>alert'), '牌組名 XML 跳脫');
  assert.ok(!/href=|url\(|@import/.test(svg), '無外部資源');
  assert.ok(monthlyReportSvg(monthlyReport([], { year: 2026, month: 1 })).includes('本月尚無對戰紀錄'));

  assert.equal(downloadTextFile('x.csv', 'a,b'), false, 'Node 下載安全 no-op');
  assert.match(recordsCsvFilename(new Date(2026, 11, 23)), /戰績-20261223\.csv$/);
  assert.equal(monthlyReportFilename(report), 'battle-spirits-月報-2026-12.svg');
  ok('戰績 CSV（BOM/跳脫/公式注入）＋月報彙總（連勝/模式/牌組/顏色）＋SVG 跳脫');
}

// ---------- 6. 音效新事件 / 對照 / BGM 設定 ----------
{
  for (const ev of ['core', 'levelup', 'heal', 'turn', 'select', 'error', 'tournamentWin']) {
    assert.ok(SOUND_EVENTS.includes(ev), `新音效事件 ${ev}`);
    assert.equal(typeof SOUND_RECIPES[ev], 'function', `${ev} 配方`);
  }
  assert.deepEqual(Object.keys(SOUND_RECIPES).sort(), [...SOUND_EVENTS].sort(), '配方與事件完全對應');
  // 新對照
  assert.equal(mapLogEntry({ type: 'step', step: 'start' }), 'turn');
  assert.equal(mapLogEntry({ type: 'game-start' }), 'turn');
  assert.equal(mapLogEntry({ type: 'attach-core' }), 'core');
  assert.equal(mapLogEntry({ type: 'move-core' }), 'core');
  assert.equal(mapLogEntry({ type: 'effect', action: 'coreToLife', count: 1 }), 'heal');
  assert.equal(mapLogEntry({ type: 'effect', action: 'coreToLife', count: 0 }), null, '未回復不播');
  assert.equal(mapLogEntry({ type: 'effect', action: 'lvTreat' }), 'levelup');
  assert.equal(mapLogEntry({ type: 'effect', action: 'coreToReserve', count: 2 }), 'core');
  assert.equal(mapLogEntry({ type: 'effect', action: 'coreToReserve', count: 0 }), null);
  // 既有對照不變
  assert.equal(mapLogEntry({ type: 'step', step: 'draw' }), 'draw');
  assert.equal(mapLogEntry({ type: 'step', step: 'main' }), null);
  assert.equal(mapLogEntry({ type: 'play' }), 'summon');
  assert.equal(mapLogEntry({ type: 'effect', action: 'bpModify' }), null);
  assert.equal(mapLogEntry({ type: 'game-end', winner: 1 }, 0), 'lose');
  // 批次節流認得新事件且 tournamentWin 高優先保留
  const batch = selectSoundBatch(
    ['select', 'core', 'turn', 'draw', 'set', 'magic', 'tournamentWin'], 3,
  );
  assert.ok(batch.includes('tournamentWin'));
  assert.ok(!batch.includes('bogus'));
  // Node 靜默降級（未解鎖不拋錯）
  assert.equal(playSound('tournamentWin'), false);
  assert.equal(playSound('select'), false);

  // 設定相容：既有 normalize 形狀不變；BGM 獨立 normalize
  assert.deepEqual(normalizeSoundSettings(null), { muted: false, volume: 0.7 });
  assert.deepEqual(normalizeBgmSettings(null), { enabled: false, volume: 0.35 });
  assert.deepEqual(normalizeBgmSettings({ enabled: true, volume: 2 }), { enabled: true, volume: 1 });
  assert.deepEqual(
    normalizeBgmSettings({ bgmEnabled: true, bgmVolume: 0.5 }),
    { enabled: true, volume: 0.5 },
    '相容 bgmEnabled/bgmVolume 寫法',
  );
  assert.deepEqual(normalizeBgmSettings({ enabled: 'yes', volume: 'abc' }), { enabled: false, volume: 0.35 });
  // BGM 開關在 Node：只記設定、不啟動、不拋錯；音量夾限
  assert.equal(setBgmEnabled(true), true);
  assert.equal(isBgmEnabled(), true);
  assert.equal(isBgmPlaying(), false, '未解鎖/無 AudioContext 不啟動');
  assert.equal(setBgmVolume(1.5), 1);
  assert.equal(setBgmVolume(-1), 0);
  assert.deepEqual(getBgmSettings(), { enabled: true, volume: 0 });
  setBgmEnabled(false);
  setBgmVolume(0.35);
  assert.equal(BGM_PROGRESSION.length, 4, '四小節和弦進行');
  assert.ok(BGM_PROGRESSION.every((c) => c.bass > 0 && c.tones.length === 4));
  ok('音效新事件/對照（既有不變）/BGM 設定 normalize 與 Node 降級');
}

console.log(`\ntest-improvements14-ui: ${passed} passed`);
