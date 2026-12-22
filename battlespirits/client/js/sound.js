// 音效：WebAudio 即時合成，不引用外部音檔、不加任何依賴。
//
// 設計原則：
// - AudioContext 只在首次使用者互動（pointerdown/keydown/touchend）後建立/恢復，
//   符合瀏覽器自動播放政策；互動前觸發的音效直接丟棄、不排隊補播。
// - 不支援 WebAudio、建立失敗、播放失敗一律靜默降級，絕不拋錯打斷遊戲。
// - 音量/靜音記在 localStorage（bs_sound_settings），跨重新整理沿用。
// - 事件對照（mapLogEntry）、recentLog 去重（diffRecentLog）、批次節流
//   （selectSoundBatch）都是純函式，可在 Node 測試（test-sound.mjs）。

export const SOUND_SETTINGS_KEY = 'bs_sound_settings';
export const DEFAULT_SOUND_SETTINGS = { muted: false, volume: 0.7 };

// 全部音效事件。draw 抽牌、summon 召喚/配置/煌臨/合體、magic 魔法使用、
// set 設置（爆發/ミラージュ）、attack 攻擊宣告、block 攔截、destroy 破壞/離場、
// life 生命減少、flash Flash 使用、burst 爆發發動、win/lose 勝負。
export const SOUND_EVENTS = [
  'draw', 'summon', 'magic', 'set', 'attack', 'block',
  'destroy', 'life', 'flash', 'burst', 'win', 'lose',
];

export function normalizeSoundSettings(raw) {
  const base = { ...DEFAULT_SOUND_SETTINGS };
  if (!raw || typeof raw !== 'object') return base;
  if (typeof raw.muted === 'boolean') base.muted = raw.muted;
  const v = Number(raw.volume);
  if (Number.isFinite(v)) base.volume = Math.min(1, Math.max(0, v));
  return base;
}

function loadSettings() {
  try {
    return normalizeSoundSettings(JSON.parse(localStorage.getItem(SOUND_SETTINGS_KEY)));
  } catch {
    return { ...DEFAULT_SOUND_SETTINGS };
  }
}

function saveSettings(s) {
  try { localStorage.setItem(SOUND_SETTINGS_KEY, JSON.stringify(s)); } catch { /* 隱私模式等忽略 */ }
}

let settings;
try {
  settings = typeof localStorage !== 'undefined'
    ? loadSettings()
    : { ...DEFAULT_SOUND_SETTINGS };
} catch {
  // 部分環境（封鎖 cookie/沙盒 iframe）連存取 localStorage 都會拋錯
  settings = { ...DEFAULT_SOUND_SETTINGS };
}

export function getSoundSettings() {
  return { ...settings };
}

export function setSoundSettings(next) {
  settings = normalizeSoundSettings({ ...settings, ...next });
  saveSettings(settings);
  applyMasterGain();
  syncControls();
  return getSoundSettings();
}

// ---------------- 引擎 log → 音效事件對照 ----------------
// viewerIndex：觀看者是玩家幾號（PvE/線上固定自己；本機雙人傳 null，
// 勝負一律播勝利音，因為兩位玩家都在同一螢幕前）。
const SUMMON_LOG_TYPES = new Set([
  'play', 'play-ultimate', 'kourin', 'soul-kourin', 'soul-summon',
  'manifest', 'burst-summon', 'brave-combine',
]);
const DESTROY_LOG_TYPES = new Set(['destroy', 'vanish', 'sacrifice']);
const DRAW_EFFECT_ACTIONS = new Set(['draw', 'drawTo', 'drawPerExhausted', 'search']);

export function mapLogEntry(entry, viewerIndex = null) {
  if (!entry || typeof entry.type !== 'string') return null;
  switch (entry.type) {
    case 'step':
      return entry.step === 'draw' ? 'draw' : null;
    case 'declare-attack':
      return 'attack';
    case 'declare-block':
      // uid 為 null 是「不攔截」，不播攔截音（生命音由 combat-result 觸發）
      return entry.uid ? 'block' : null;
    case 'combat-result':
      return entry.lifeLost > 0 ? 'life' : null;
    case 'flash-used':
      return 'flash';
    case 'activate-burst':
      return 'burst';
    case 'play-magic':
      return 'magic';
    case 'set-burst':
    case 'set-mirage':
      return 'set';
    case 'awaken':
      return 'magic';
    case 'u-trigger-hit-effect':
      return 'draw';
    case 'game-end':
      if (viewerIndex === null || viewerIndex === undefined) return 'win';
      return entry.winner === viewerIndex ? 'win' : 'lose';
    case 'effect':
      if (DRAW_EFFECT_ACTIONS.has(entry.action)) return 'draw';
      if (entry.action === 'lifeDamage' && entry.count > 0) return 'life';
      if (entry.action === 'summonToken' || entry.action === 'summonFree') return 'summon';
      return null;
    default:
      if (SUMMON_LOG_TYPES.has(entry.type)) return 'summon';
      if (DESTROY_LOG_TYPES.has(entry.type)) return 'destroy';
      return null;
  }
}

export function soundsFromLogEntries(entries, viewerIndex = null) {
  const out = [];
  for (const e of entries || []) {
    const s = mapLogEntry(e, viewerIndex);
    if (s) out.push(s);
  }
  return out;
}

// ---------------- recentLog 差異去重（線上模式） ----------------
// 伺服器只傳 recentLog（最後 10 筆、無序號）。用「前一份的尾段 ==
// 新一份的頭段」最大重疊來算新增筆數：
// - 同一份 state 重送 → 重疊全長 → 新增 0 筆，不重播。
// - 正常推進 → 只回真正新增的筆。
// - 一次新增超過視窗長度 → 無重疊 → 整份都算新（舊事件已被擠出視窗）。
// 內容完全相同的連續事件可能被重疊比對吃掉一筆（少播一次），
// 這是刻意取捨：寧可少播，不可重播舊事件。
function logFingerprint(entry) {
  try { return JSON.stringify(entry); } catch { return String(entry?.type); }
}

export function diffRecentLog(prevLog, nextLog) {
  const prev = Array.isArray(prevLog) ? prevLog : [];
  const next = Array.isArray(nextLog) ? nextLog : [];
  if (!next.length) return [];
  if (!prev.length) return [...next];
  const prevFp = prev.map(logFingerprint);
  const nextFp = next.map(logFingerprint);
  const maxOverlap = Math.min(prevFp.length, nextFp.length);
  for (let k = maxOverlap; k > 0; k--) {
    let match = true;
    for (let i = 0; i < k; i++) {
      if (prevFp[prevFp.length - k + i] !== nextFp[i]) { match = false; break; }
    }
    if (match) return next.slice(k);
  }
  return [...next];
}

// ---------------- 批次節流 ----------------
// AI 一個回合可能在一次 render 前產生十幾個事件，全部播會變成噪音牆。
// 每批最多播 max 個：先保留高優先事件（勝負/生命/爆發/破壞/攻擊），
// 低優先（抽牌/設置等）超出就丟棄；最終仍依原始順序播放。
const SOUND_PRIORITY = {
  win: 5, lose: 5, life: 4, burst: 4, destroy: 3, attack: 3,
  block: 2, flash: 2, summon: 2, magic: 1, draw: 1, set: 0,
};

export function selectSoundBatch(names, max = 6) {
  const list = (names || []).filter((n) => SOUND_EVENTS.includes(n));
  if (list.length <= max) return list;
  const keepIdx = new Set(
    list
      .map((name, idx) => ({ name, idx, pri: SOUND_PRIORITY[name] ?? 0 }))
      .sort((a, b) => (b.pri - a.pri) || (a.idx - b.idx))
      .slice(0, max)
      .map((x) => x.idx),
  );
  return list.filter((_, idx) => keepIdx.has(idx));
}

// ---------------- WebAudio 合成 ----------------
let audioCtx = null;
let masterGain = null;
let noiseBuffer = null;
let unlocked = false; // 首次使用者互動後才為 true

function applyMasterGain() {
  if (!masterGain || !audioCtx) return;
  const target = settings.muted ? 0 : settings.volume * 0.9;
  try {
    masterGain.gain.setTargetAtTime(target, audioCtx.currentTime, 0.01);
  } catch { /* 忽略 */ }
}

function ensureContext() {
  if (audioCtx) return audioCtx;
  try {
    const AC = typeof window !== 'undefined'
      ? (window.AudioContext || window.webkitAudioContext)
      : null;
    if (!AC) return null;
    audioCtx = new AC();
    masterGain = audioCtx.createGain();
    masterGain.gain.value = settings.muted ? 0 : settings.volume * 0.9;
    // 壓縮器防多音疊加爆音
    if (typeof audioCtx.createDynamicsCompressor === 'function') {
      const comp = audioCtx.createDynamicsCompressor();
      masterGain.connect(comp);
      comp.connect(audioCtx.destination);
    } else {
      masterGain.connect(audioCtx.destination);
    }
    return audioCtx;
  } catch {
    audioCtx = null;
    masterGain = null;
    return null;
  }
}

function getNoiseBuffer(ctx) {
  if (noiseBuffer) return noiseBuffer;
  const len = Math.floor(ctx.sampleRate * 0.5);
  noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = noiseBuffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  return noiseBuffer;
}

// 單一振盪器音：freq→freqEnd 滑音，gain 指數衰減。
function tone(ctx, { freq, freqEnd = null, type = 'sine', dur = 0.15, delay = 0, gain = 0.2 }) {
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (freqEnd) osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + dur);
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g);
  g.connect(masterGain);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

// 濾波噪音：抽牌沙沙聲、攻擊揮擊、破壞爆裂等。
function noise(ctx, { dur = 0.15, delay = 0, gain = 0.15, filterType = 'bandpass', freq = 1000, freqEnd = null, q = 0.8 }) {
  const t0 = ctx.currentTime + delay;
  const src = ctx.createBufferSource();
  src.buffer = getNoiseBuffer(ctx);
  src.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = filterType;
  filter.frequency.setValueAtTime(freq, t0);
  if (freqEnd) filter.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), t0 + dur);
  filter.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(filter);
  filter.connect(g);
  g.connect(masterGain);
  src.start(t0);
  src.stop(t0 + dur + 0.02);
}

// 每個事件的合成配方（函式只在實際播放時執行，Node 測試只查 key 完整性）。
export const SOUND_RECIPES = {
  draw(ctx) {
    noise(ctx, { dur: 0.13, gain: 0.10, freq: 900, freqEnd: 2600, q: 0.6 });
    tone(ctx, { freq: 740, type: 'sine', dur: 0.07, delay: 0.03, gain: 0.05 });
  },
  summon(ctx) {
    // 飛入呼嘯 + 落地低鳴 + 閃光高音
    noise(ctx, { dur: 0.18, gain: 0.08, freq: 500, freqEnd: 2400, q: 0.7 });
    tone(ctx, { freq: 220, freqEnd: 440, type: 'triangle', dur: 0.20, delay: 0.05, gain: 0.22 });
    tone(ctx, { freq: 98, freqEnd: 55, type: 'sine', dur: 0.22, delay: 0.16, gain: 0.20 });
    tone(ctx, { freq: 880, type: 'sine', dur: 0.22, delay: 0.13, gain: 0.10 });
    tone(ctx, { freq: 1760, type: 'sine', dur: 0.16, delay: 0.20, gain: 0.05 });
  },
  magic(ctx) {
    [880, 1174.66, 1567.98].forEach((f, i) =>
      tone(ctx, { freq: f, type: 'sine', dur: 0.14, delay: i * 0.05, gain: 0.10 }));
  },
  set(ctx) {
    tone(ctx, { freq: 180, freqEnd: 120, type: 'sine', dur: 0.11, gain: 0.18 });
    noise(ctx, { dur: 0.05, gain: 0.05, freq: 1800, q: 1.2 });
  },
  attack(ctx) {
    // 蓄力低鳴 → 衝刺揮擊 → 命中悶響
    tone(ctx, { freq: 90, freqEnd: 160, type: 'sawtooth', dur: 0.10, gain: 0.07 });
    noise(ctx, { dur: 0.16, delay: 0.08, gain: 0.16, freq: 3200, freqEnd: 420, q: 0.7 });
    tone(ctx, { freq: 170, freqEnd: 60, type: 'sawtooth', dur: 0.18, delay: 0.08, gain: 0.15 });
    noise(ctx, { dur: 0.09, delay: 0.22, gain: 0.10, filterType: 'lowpass', freq: 700, freqEnd: 200 });
  },
  block(ctx) {
    tone(ctx, { freq: 150, type: 'square', dur: 0.09, gain: 0.12 });
    noise(ctx, { dur: 0.08, gain: 0.12, freq: 1300, q: 2.5 });
    noise(ctx, { dur: 0.06, delay: 0.07, gain: 0.07, freq: 2100, q: 3 });
  },
  destroy(ctx) {
    // 碎裂：高頻脆響連發 + 爆裂低頻
    noise(ctx, { dur: 0.07, gain: 0.14, freq: 4200, q: 1.4 });
    noise(ctx, { dur: 0.09, delay: 0.05, gain: 0.12, freq: 3000, q: 1.2 });
    noise(ctx, { dur: 0.38, delay: 0.03, gain: 0.22, filterType: 'lowpass', freq: 1100, freqEnd: 160 });
    tone(ctx, { freq: 115, freqEnd: 40, type: 'sine', dur: 0.36, delay: 0.03, gain: 0.24 });
  },
  life(ctx) {
    // 水晶碎裂：玻璃脆響 + 下行警示音
    noise(ctx, { dur: 0.06, gain: 0.13, freq: 5200, q: 2 });
    noise(ctx, { dur: 0.10, delay: 0.04, gain: 0.10, freq: 3600, q: 1.6 });
    tone(ctx, { freq: 2093, freqEnd: 1568, type: 'sine', dur: 0.14, gain: 0.06 });
    [392, 311.13, 233.08].forEach((f, i) =>
      tone(ctx, { freq: f, type: 'square', dur: 0.13, delay: 0.06 + i * 0.09, gain: 0.07 }));
    noise(ctx, { dur: 0.18, delay: 0.05, gain: 0.08, filterType: 'lowpass', freq: 800, freqEnd: 250 });
  },
  flash(ctx) {
    tone(ctx, { freq: 1567.98, freqEnd: 2093, type: 'sine', dur: 0.13, gain: 0.11 });
    tone(ctx, { freq: 2637, type: 'sine', dur: 0.10, delay: 0.05, gain: 0.06 });
  },
  burst(ctx) {
    noise(ctx, { dur: 0.32, gain: 0.20, filterType: 'lowpass', freq: 1600, freqEnd: 220 });
    tone(ctx, { freq: 330, freqEnd: 990, type: 'triangle', dur: 0.26, gain: 0.16 });
    tone(ctx, { freq: 1320, type: 'sine', dur: 0.18, delay: 0.12, gain: 0.08 });
  },
  win(ctx) {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
      tone(ctx, { freq: f, type: 'triangle', dur: 0.24, delay: i * 0.11, gain: 0.16 }));
    tone(ctx, { freq: 1318.5, type: 'sine', dur: 0.32, delay: 0.44, gain: 0.10 });
  },
  lose(ctx) {
    [392, 329.63, 261.63, 196].forEach((f, i) =>
      tone(ctx, { freq: f, type: 'sine', dur: 0.26, delay: i * 0.14, gain: 0.14 }));
  },
};

// 播放單一音效。未互動解鎖、靜音、不支援、任何例外 → 靜默回傳 false。
export function playSound(name) {
  try {
    if (!unlocked || settings.muted || settings.volume <= 0) return false;
    const recipe = SOUND_RECIPES[name];
    if (!recipe) return false;
    const ctx = ensureContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      // 已互動過但被系統暫停（切分頁等）：嘗試恢復，這次的聲音可能播不出，不補播。
      ctx.resume?.().catch(() => {});
      if (ctx.state !== 'running') return false;
    }
    recipe(ctx);
    return true;
  } catch {
    return false;
  }
}

// 依序播放一批事件（90ms 間隔錯開），不阻塞呼叫端。
export function playSoundBatch(names) {
  const batch = selectSoundBatch(names);
  batch.forEach((name, i) => {
    if (i === 0) playSound(name);
    else setTimeout(() => playSound(name), i * 90);
  });
  return batch;
}

// ---------------- 解鎖與控制 UI ----------------
let controlsBound = false;

function unlockAudio() {
  unlocked = true;
  const ctx = ensureContext();
  if (ctx && ctx.state === 'suspended') ctx.resume?.().catch(() => {});
}

function syncControls() {
  if (typeof document === 'undefined') return;
  const btn = document.getElementById('sound-mute-btn');
  const slider = document.getElementById('sound-volume');
  if (btn) {
    btn.textContent = settings.muted || settings.volume <= 0 ? '🔇' : '🔊';
    btn.setAttribute('aria-pressed', String(settings.muted));
    btn.title = settings.muted ? '音效已靜音（點擊開啟）' : '音效開啟中（點擊靜音）';
  }
  if (slider && Number(slider.value) !== Math.round(settings.volume * 100)) {
    slider.value = String(Math.round(settings.volume * 100));
  }
}

// 在 app 啟動時呼叫一次：綁首次互動解鎖 + 頂欄靜音/音量控制。
// 控制元素不存在（例如測試環境）時只綁解鎖，不報錯。
export function initSoundControls() {
  if (typeof window === 'undefined' || controlsBound) return;
  controlsBound = true;
  const onFirstInteract = () => {
    unlockAudio();
    window.removeEventListener('pointerdown', onFirstInteract);
    window.removeEventListener('keydown', onFirstInteract);
    window.removeEventListener('touchend', onFirstInteract);
  };
  window.addEventListener('pointerdown', onFirstInteract);
  window.addEventListener('keydown', onFirstInteract);
  window.addEventListener('touchend', onFirstInteract);

  const btn = document.getElementById('sound-mute-btn');
  const slider = document.getElementById('sound-volume');
  btn?.addEventListener('click', () => {
    unlockAudio();
    const next = setSoundSettings({ muted: !settings.muted });
    if (!next.muted) playSound('draw'); // 開啟時給一聲回饋確認有聲音
  });
  slider?.addEventListener('input', () => {
    unlockAudio();
    const volume = Number(slider.value) / 100;
    setSoundSettings({ volume, muted: volume <= 0 ? settings.muted : false });
  });
  slider?.addEventListener('change', () => playSound('draw'));
  syncControls();
}
