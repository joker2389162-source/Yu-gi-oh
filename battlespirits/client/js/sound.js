// 音效：WebAudio 即時合成，不引用外部音檔、不加任何依賴。
//
// 設計原則：
// - AudioContext 只在首次使用者互動（pointerdown/keydown/touchend）後建立/恢復，
//   符合瀏覽器自動播放政策；互動前觸發的音效直接丟棄、不排隊補播。
// - 不支援 WebAudio、建立失敗、播放失敗一律靜默降級，絕不拋錯打斷遊戲。
// - 音量/靜音記在 localStorage（bs_sound_settings），跨重新整理沿用。
// - 事件對照（mapLogEntry）、recentLog 去重（diffRecentLog）、批次節流
//   （selectSoundBatch）都是純函式，可在 Node 測試（test-sound.mjs）。
// - 批次14：新增 core/levelup/heal/turn/select/error/tournamentWin 音效，
//   與 WebAudio 合成循環 BGM（原創和弦琶音，不用外部音檔）。BGM 設定
//   獨立存 bs_bgm_settings，不動既有 bs_sound_settings 形狀（相容舊設定）。
// - 批次24：新增 puzzleClear/fixApply/passwordError/sceneChange 音效；
//   BGM 擴充為 4 首原創合成曲目（lobby/battle/story/puzzle，不同進行/
//   BPM/音色）與場景切換 API setBgmScene（淡出淡入換曲、不重疊排程）。
//   曲目/場景偏好獨立存 bs_bgm_scene_settings，normalizeBgmSettings 與
//   getBgmSettings 的回傳形狀維持 { enabled, volume } 不變（相容舊設定
//   與舊測試）；舊使用者沒有新 key 時預設 lobby 場景/曲目。

export const SOUND_SETTINGS_KEY = 'bs_sound_settings';
export const DEFAULT_SOUND_SETTINGS = { muted: false, volume: 0.7 };

// 全部音效事件。draw 抽牌、summon 召喚/配置/煌臨/合體、magic 魔法使用、
// set 設置（爆發/ミラージュ）、attack 攻擊宣告、block 攔截、destroy 破壞/離場、
// life 生命減少、flash Flash 使用、burst 爆發發動、win/lose 勝負。
// 批次14 新增：core 核心放置/移動、levelup Lv 變化、heal 生命回復、
// turn 回合開始、select UI 選取、error 操作錯誤、tournamentWin 錦標賽奪冠
// （後三者無對應引擎 log，由 UI 直接 playSound 觸發）。
export const SOUND_EVENTS = [
  'draw', 'summon', 'magic', 'set', 'attack', 'block',
  'destroy', 'life', 'flash', 'burst', 'win', 'lose',
  'core', 'levelup', 'heal', 'turn', 'select', 'error', 'tournamentWin',
  // 批次24：謎題完成/牌組修正套用/同步碼或密碼錯誤/場景切換
  // （皆無引擎 log，由 UI 直接 playSound 觸發）
  'puzzleClear', 'fixApply', 'passwordError', 'sceneChange',
  // 批次97：決策提示/確認/取消（UI 直接觸發，學 Master Duel 回饋分層）
  'decision', 'confirm', 'cancel',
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
  syncBgm(); // 靜音連動：靜音暫停 BGM、解除靜音且 BGM 開啟時續播
  syncControls();
  return getSoundSettings();
}

// ---------------- BGM 設定（批次14，獨立 key 相容舊設定） ----------------
export const BGM_SETTINGS_KEY = 'bs_bgm_settings';
export const DEFAULT_BGM_SETTINGS = { enabled: false, volume: 0.35 };

// ---- BGM 曲目（批次24）：4 首原創合成曲目，不同和弦進行/BPM/音色 ----
// 每小節 8 個八分音符、4 小節循環；tones 為琶音音高（Hz），arpPattern
// 為每小節琶音走向（tones 索引）。lobby 沿用批次14 的 Am7 進行與 84 BPM，
// 既有 BGM_BPM / BGM_PROGRESSION 匯出維持指向 lobby 曲目（相容舊引用）。
export const BGM_TRACKS = {
  lobby: {
    id: 'lobby', label: '大廳・微風琶音', bpm: 84,
    bassWave: 'triangle', arpWave: 'sine', bassGain: 0.16, arpGain: 0.11,
    arpPattern: [0, 1, 2, 3, 2, 1, 2, 3],
    progression: [
      { name: 'Am7', bass: 110.0, tones: [261.63, 329.63, 392.0, 523.25] },
      { name: 'Fmaj7', bass: 87.31, tones: [220.0, 261.63, 329.63, 440.0] },
      { name: 'Cmaj7', bass: 130.81, tones: [246.94, 329.63, 392.0, 493.88] },
      { name: 'G6', bass: 98.0, tones: [246.94, 293.66, 329.63, 392.0] },
    ],
  },
  battle: {
    id: 'battle', label: '對戰・疾風進行', bpm: 132,
    bassWave: 'sawtooth', arpWave: 'triangle', bassGain: 0.09, arpGain: 0.10,
    arpPattern: [0, 2, 1, 3, 0, 2, 3, 2],
    progression: [
      { name: 'Dm', bass: 73.42, tones: [293.66, 349.23, 440.0, 587.33] },
      { name: 'Bb', bass: 116.54, tones: [233.08, 293.66, 349.23, 466.16] },
      { name: 'F', bass: 87.31, tones: [220.0, 261.63, 349.23, 440.0] },
      { name: 'A7', bass: 110.0, tones: [277.18, 329.63, 392.0, 440.0] },
    ],
  },
  story: {
    id: 'story', label: '故事・星夜敘事', bpm: 72,
    bassWave: 'sine', arpWave: 'sine', bassGain: 0.18, arpGain: 0.09,
    arpPattern: [0, 2, 3, 2, 1, 2, 0, 1],
    progression: [
      { name: 'Cmaj7', bass: 130.81, tones: [329.63, 392.0, 493.88, 587.33] },
      { name: 'Am7', bass: 110.0, tones: [261.63, 329.63, 392.0, 440.0] },
      { name: 'Fmaj7', bass: 87.31, tones: [220.0, 261.63, 329.63, 440.0] },
      { name: 'Gadd9', bass: 98.0, tones: [293.66, 392.0, 440.0, 493.88] },
    ],
  },
  battleKey: {
    id: 'battleKey', label: '對戰・關鍵時刻', bpm: 146,
    bassWave: 'square', arpWave: 'triangle', bassGain: 0.06, arpGain: 0.11,
    arpPattern: [0, 2, 3, 2, 0, 2, 3, 1],
    progression: [
      { name: 'Dm9', bass: 73.42, tones: [293.66, 349.23, 440.0, 659.25] },
      { name: 'BbMaj7', bass: 58.27, tones: [233.08, 293.66, 349.23, 440.0] },
      { name: 'Gm7', bass: 98.0, tones: [233.08, 293.66, 392.0, 466.16] },
      { name: 'A7sus', bass: 55.0, tones: [277.18, 329.63, 392.0, 587.33] },
    ],
  },
  battleClimax: {
    id: 'battleClimax', label: '對戰・決勝高潮', bpm: 162,
    bassWave: 'sawtooth', arpWave: 'square', bassGain: 0.07, arpGain: 0.07,
    arpPattern: [0, 3, 2, 3, 1, 3, 2, 0],
    progression: [
      { name: 'Dm', bass: 36.71, tones: [293.66, 440.0, 587.33, 880.0] },
      { name: 'Eb', bass: 38.89, tones: [311.13, 466.16, 622.25, 932.33] },
      { name: 'F', bass: 43.65, tones: [349.23, 523.25, 698.46, 1046.5] },
      { name: 'A', bass: 55.0, tones: [277.18, 440.0, 554.37, 880.0] },
    ],
  },
  puzzle: {
    id: 'puzzle', label: '謎題・齒輪思考', bpm: 96,
    bassWave: 'triangle', arpWave: 'triangle', bassGain: 0.13, arpGain: 0.08,
    arpPattern: [3, 2, 1, 2, 3, 1, 2, 0],
    progression: [
      { name: 'Em7', bass: 82.41, tones: [246.94, 293.66, 392.0, 493.88] },
      { name: 'Cmaj7', bass: 130.81, tones: [246.94, 329.63, 392.0, 523.25] },
      { name: 'G6', bass: 98.0, tones: [246.94, 293.66, 329.63, 392.0] },
      { name: 'D7', bass: 73.42, tones: [293.66, 369.99, 440.0, 523.25] },
    ],
  },
};
export const BGM_TRACK_IDS = Object.keys(BGM_TRACKS);
export const BGM_BPM = BGM_TRACKS.lobby.bpm;
export const BGM_PROGRESSION = BGM_TRACKS.lobby.progression;

// 場景 → 曲目對照。app 切頁時呼叫 setBgmScene('battle') 等即可；
// 未列出的場景回 null（不換曲、不拋錯）。
export const BGM_SCENES = {
  lobby: 'lobby', menu: 'lobby', deck: 'lobby', cards: 'lobby', collection: 'lobby',
  battle: 'battle', tournament: 'battle', online: 'battle',
  story: 'story',
  puzzle: 'puzzle', daily: 'puzzle',
};
export const BGM_SCENE_IDS = Object.keys(BGM_SCENES);
export const DEFAULT_BGM_SCENE_SETTINGS = { scene: 'lobby', track: 'lobby' };
export const BGM_SCENE_SETTINGS_KEY = 'bs_bgm_scene_settings';

export function resolveBgmTrackForScene(scene) {
  return Object.prototype.hasOwnProperty.call(BGM_SCENES, scene) ? BGM_SCENES[scene] : null;
}

// 正規化場景/曲目偏好：接受 { scene, track } 與 { bgmScene, bgmTrack }；
// 只給 scene 時曲目依對照表、只給 track 時場景取同名場景、都壞/缺失
// （舊使用者沒有此 key）→ 預設 lobby。
export function normalizeBgmSceneSettings(raw) {
  const base = { ...DEFAULT_BGM_SCENE_SETTINGS };
  if (!raw || typeof raw !== 'object') return base;
  const scene = resolveBgmTrackForScene(raw.scene) ? raw.scene
    : (resolveBgmTrackForScene(raw.bgmScene) ? raw.bgmScene : null);
  const track = BGM_TRACKS[raw.track] ? raw.track
    : (BGM_TRACKS[raw.bgmTrack] ? raw.bgmTrack : null);
  if (scene && track) return { scene, track };
  if (scene) return { scene, track: BGM_SCENES[scene] };
  if (track) return { scene: track, track };
  return base;
}

function loadBgmSceneSettings() {
  try {
    return normalizeBgmSceneSettings(JSON.parse(localStorage.getItem(BGM_SCENE_SETTINGS_KEY)));
  } catch {
    return { ...DEFAULT_BGM_SCENE_SETTINGS };
  }
}

let bgmSceneSettings;
try {
  bgmSceneSettings = typeof localStorage !== 'undefined'
    ? loadBgmSceneSettings()
    : { ...DEFAULT_BGM_SCENE_SETTINGS };
} catch {
  bgmSceneSettings = { ...DEFAULT_BGM_SCENE_SETTINGS };
}

export function getBgmSceneSettings() {
  return { ...bgmSceneSettings };
}

export function getBgmScene() {
  return bgmSceneSettings.scene;
}

export function getBgmTrack() {
  return bgmSceneSettings.track;
}

function saveBgmSceneSettings() {
  try { localStorage.setItem(BGM_SCENE_SETTINGS_KEY, JSON.stringify(bgmSceneSettings)); } catch { /* 隱私模式等忽略 */ }
}

// 切換 BGM 場景（lobby/battle/story/puzzle/deck/cards/tournament…）：
// 保存偏好；播放中則淡出舊曲、淡入新曲（舊排程立即停止、不重疊排音符），
// 未播放/未解鎖時只記設定，下次 syncBgm 以新曲目開始。
// 未知場景回 null 且不動目前設定。opts.sound=true 時另播 sceneChange。
export function setBgmScene(scene, opts = {}) {
  const track = resolveBgmTrackForScene(scene);
  if (!track) return null;
  if (!['battle', 'tournament', 'online'].includes(scene)) bgmIntensity = 'base';
  const changed = bgmSceneSettings.scene !== scene || bgmSceneSettings.track !== track;
  bgmSceneSettings = { scene, track };
  saveBgmSceneSettings();
  if (changed) {
    syncBgm();
    if (opts.sound) playSound('sceneChange');
  }
  syncControls();
  return getBgmSceneSettings();
}

// 直接指定曲目（設定頁手動選曲用）；場景同步為同名場景。
export function setBgmTrack(trackId, opts = {}) {
  if (!BGM_TRACKS[trackId]) return null;
  return setBgmScene(trackId, opts);
}

// 正規化 BGM 設定：接受 { enabled, volume }，也相容 { bgmEnabled, bgmVolume }
// 寫法；舊使用者沒有此 key → 預設關閉（不擅自出聲）。
export function normalizeBgmSettings(raw) {
  const base = { ...DEFAULT_BGM_SETTINGS };
  if (!raw || typeof raw !== 'object') return base;
  const enabled = typeof raw.enabled === 'boolean' ? raw.enabled
    : (typeof raw.bgmEnabled === 'boolean' ? raw.bgmEnabled : undefined);
  if (enabled !== undefined) base.enabled = enabled;
  const v = Number(raw.volume !== undefined ? raw.volume : raw.bgmVolume);
  if (Number.isFinite(v)) base.volume = Math.min(1, Math.max(0, v));
  return base;
}

function loadBgmSettings() {
  try {
    return normalizeBgmSettings(JSON.parse(localStorage.getItem(BGM_SETTINGS_KEY)));
  } catch {
    return { ...DEFAULT_BGM_SETTINGS };
  }
}

let bgmSettings;
try {
  bgmSettings = typeof localStorage !== 'undefined'
    ? loadBgmSettings()
    : { ...DEFAULT_BGM_SETTINGS };
} catch {
  bgmSettings = { ...DEFAULT_BGM_SETTINGS };
}

export function getBgmSettings() {
  return { ...bgmSettings };
}

export function setBgmSettings(next) {
  // 批次24：{ track } / { scene } 轉交場景設定（獨立 key 保存），
  // 本函式回傳形狀維持 { enabled, volume }。
  if (next && (next.scene !== undefined)) setBgmScene(next.scene);
  else if (next && (next.track !== undefined)) setBgmTrack(next.track);
  bgmSettings = normalizeBgmSettings({ ...bgmSettings, ...next });
  try { localStorage.setItem(BGM_SETTINGS_KEY, JSON.stringify(bgmSettings)); } catch { /* 隱私模式等忽略 */ }
  applyBgmGain();
  syncBgm();
  syncControls();
  return getBgmSettings();
}

// 開/關 BGM。首次互動前只記設定、不啟動（自動播放政策）；
// 解鎖後（unlockAudio）若 enabled 會自動開始。回傳目前 enabled。
export function setBgmEnabled(on) {
  return setBgmSettings({ enabled: !!on }).enabled;
}

export function isBgmEnabled() {
  return bgmSettings.enabled;
}

// BGM 音量獨立可調（0–1），與音效音量/靜音疊加（經 masterGain）。
export function setBgmVolume(volume) {
  return setBgmSettings({ volume }).volume;
}

// ---- 動態 BGM（批次95，學 Master Duel 三段升溫）----
// base 對戰曲 → key 關鍵時刻 → climax 決勝高潮，依生命/回合/斬殺線
// 自動切換（淡出淡入沿用換曲機制）；設定可關，關閉固定 base。
export const DYNAMIC_BGM_KEY = 'bs_bgm_dynamic_v1';
export const DYNAMIC_BGM_LEVELS = {
  base: { id: 'base', track: 'battle', label: '平穩' },
  key: { id: 'key', track: 'battleKey', label: '關鍵時刻' },
  climax: { id: 'climax', track: 'battleClimax', label: '決勝高潮' },
};
export function dynamicBgmPlan({ myLife = 5, oppLife = 5, turnCount = 1,
  mySymbols = 0, oppSymbols = 0, winner = null } = {}) {
  const ml = Number(myLife), ol = Number(oppLife), t = Number(turnCount) || 1;
  if (winner !== null && winner !== undefined) return { ...DYNAMIC_BGM_LEVELS.base, reason: '對局結束' };
  if (ol <= 1 || ml <= 1) return { ...DYNAMIC_BGM_LEVELS.climax, reason: '任一方只剩 1 格生命' };
  if (mySymbols >= ol && mySymbols > 0) return { ...DYNAMIC_BGM_LEVELS.climax, reason: '我方符號已達斬殺線' };
  if (oppSymbols >= ml && oppSymbols > 0) return { ...DYNAMIC_BGM_LEVELS.climax, reason: '對手符號已達斬殺線' };
  if (ol <= 2 || ml <= 2) return { ...DYNAMIC_BGM_LEVELS.key, reason: '生命進入危險區' };
  if (t >= 12) return { ...DYNAMIC_BGM_LEVELS.key, reason: '長局後半' };
  return { ...DYNAMIC_BGM_LEVELS.base, reason: '局勢平穩' };
}
let dynamicBgmEnabled = true;
try {
  if (typeof localStorage !== 'undefined') {
    dynamicBgmEnabled = localStorage.getItem(DYNAMIC_BGM_KEY) !== '0';
  }
} catch { /* 預設開 */ }
let bgmIntensity = 'base';
export function isDynamicBgmEnabled() { return dynamicBgmEnabled; }
export function getBgmIntensity() { return bgmIntensity; }
export function setDynamicBgmEnabled(on) {
  dynamicBgmEnabled = !!on;
  try { localStorage.setItem(DYNAMIC_BGM_KEY, on ? '1' : '0'); } catch { /* 忽略 */ }
  if (!dynamicBgmEnabled) setBgmIntensity('base', { force: true });
  return dynamicBgmEnabled;
}
// 只在對戰場景生效；同等級不重複換曲（render 每幀呼叫也安全）。
export function setBgmIntensity(level, { force = false } = {}) {
  const plan = DYNAMIC_BGM_LEVELS[level] || DYNAMIC_BGM_LEVELS.base;
  const effective = dynamicBgmEnabled || force ? plan : DYNAMIC_BGM_LEVELS.base;
  if (!['battle', 'tournament', 'online'].includes(bgmSceneSettings.scene)) {
    bgmIntensity = 'base';
    return bgmIntensity;
  }
  if (bgmIntensity === effective.id && bgmSceneSettings.track === effective.track) return bgmIntensity;
  bgmIntensity = effective.id;
  bgmSceneSettings = { ...bgmSceneSettings, track: effective.track };
  syncBgm();
  return bgmIntensity;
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
// 批次14：核心放置/移動類 log 與 effect action。
const CORE_LOG_TYPES = new Set(['attach-core', 'detach-core', 'move-core', 'tensho']);
const CORE_EFFECT_ACTIONS = new Set([
  'coreToReserve', 'coreToSelf', 'coreToOwnSpirit', 'coreFromReserve',
  'coreFromTrash', 'coreSwapOpponent', 'coreAwaken',
]);

export function mapLogEntry(entry, viewerIndex = null) {
  if (!entry || typeof entry.type !== 'string') return null;
  switch (entry.type) {
    case 'step':
      if (entry.step === 'draw') return 'draw';
      if (entry.step === 'start') return 'turn'; // 回合開始
      return null;
    case 'game-start':
      return 'turn';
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
      // 批次14：生命回復（核心→生命，count>0 才算真的回復）/ Lv 變化 / 核心增減
      if (entry.action === 'coreToLife') return entry.count > 0 ? 'heal' : null;
      if (entry.action === 'lvTreat') return 'levelup';
      if (CORE_EFFECT_ACTIONS.has(entry.action)) {
        return entry.count === 0 ? null : 'core';
      }
      return null;
    default:
      if (SUMMON_LOG_TYPES.has(entry.type)) return 'summon';
      if (DESTROY_LOG_TYPES.has(entry.type)) return 'destroy';
      if (CORE_LOG_TYPES.has(entry.type)) return 'core';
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
  win: 5, lose: 5, tournamentWin: 5, puzzleClear: 5, life: 4, burst: 4, destroy: 3, attack: 3,
  heal: 3, block: 2, flash: 2, summon: 2, levelup: 2, error: 2, passwordError: 2, fixApply: 2,
  magic: 1, draw: 1, core: 1, turn: 1, sceneChange: 1, set: 0, select: 0,
  decision: 2, confirm: 1, cancel: 0,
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

// 批次97：決策音效對照（純函式）。輪到你決定＝decision 提示、
// 放棄/不攔截＝confirm 輕確認、取消略過＝cancel 下行，不與
// 引擎 log 音效重複（block/life 仍由 log 觸發）。
export function soundCuePlan97(event) {
  const table = {
    'decision-flash': 'decision', 'decision-block': 'decision',
    'pass-flash': 'confirm', 'pass-flash-rest': 'confirm',
    'no-block': 'confirm', 'cancel-skip': 'cancel',
    'prompt-mode': 'select',
  };
  const sound = table[event] || null;
  return { event: String(event || ''), sound, known: !!sound };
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
// dest 預設 masterGain；BGM 傳自己的 bgmGain（獨立音量、仍受靜音連動）。
// at 可指定絕對排程時間（BGM lookahead 排程用），預設現在+delay。
function tone(ctx, { freq, freqEnd = null, type = 'sine', dur = 0.15, delay = 0, gain = 0.2, dest = null, at = null }) {
  const t0 = at !== null ? at : ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (freqEnd) osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + dur);
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g);
  g.connect(dest || masterGain);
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
  // ---- 批次14 新增 ----
  core(ctx) {
    // 核心水晶輕敲：短促玻璃音＋低鳴
    tone(ctx, { freq: 1567.98, type: 'sine', dur: 0.10, gain: 0.09 });
    tone(ctx, { freq: 2349.32, type: 'sine', dur: 0.08, delay: 0.02, gain: 0.05 });
    tone(ctx, { freq: 392, type: 'triangle', dur: 0.10, gain: 0.06 });
  },
  levelup(ctx) {
    // Lv 提升：上行琶音＋閃光
    [659.25, 880, 1174.66].forEach((f, i) =>
      tone(ctx, { freq: f, type: 'triangle', dur: 0.16, delay: i * 0.06, gain: 0.11 }));
    tone(ctx, { freq: 1760, type: 'sine', dur: 0.20, delay: 0.18, gain: 0.07 });
  },
  heal(ctx) {
    // 生命回復：柔和上行雙音（與 life 的碎裂警示相反）
    tone(ctx, { freq: 523.25, freqEnd: 783.99, type: 'sine', dur: 0.28, gain: 0.10 });
    tone(ctx, { freq: 1046.5, type: 'sine', dur: 0.24, delay: 0.12, gain: 0.07 });
    tone(ctx, { freq: 1318.5, type: 'sine', dur: 0.20, delay: 0.22, gain: 0.05 });
  },
  turn(ctx) {
    // 回合開始：輕敲提示（刻意低調，每回合都會播）
    tone(ctx, { freq: 587.33, type: 'triangle', dur: 0.10, gain: 0.07 });
    tone(ctx, { freq: 880, type: 'sine', dur: 0.12, delay: 0.07, gain: 0.05 });
  },
  select(ctx) {
    // UI 選取：極短點擊
    tone(ctx, { freq: 1046.5, type: 'sine', dur: 0.05, gain: 0.06 });
    noise(ctx, { dur: 0.03, gain: 0.03, freq: 3000, q: 1.5 });
  },
  error(ctx) {
    // 操作錯誤：低沉雙 buzz（不刺耳但明確）
    tone(ctx, { freq: 196, type: 'square', dur: 0.11, gain: 0.07 });
    tone(ctx, { freq: 185, type: 'square', dur: 0.13, delay: 0.12, gain: 0.07 });
  },
  tournamentWin(ctx) {
    // 錦標賽奪冠：比一般 win 更長的凱旋琶音＋和弦收尾
    [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5].forEach((f, i) =>
      tone(ctx, { freq: f, type: 'triangle', dur: 0.26, delay: i * 0.13, gain: 0.15 }));
    [523.25, 659.25, 783.99, 1046.5].forEach((f) =>
      tone(ctx, { freq: f, type: 'sine', dur: 0.7, delay: 0.82, gain: 0.07 }));
    noise(ctx, { dur: 0.4, delay: 0.82, gain: 0.04, freq: 6000, q: 0.5 });
  },
  // ---- 批次24 新增 ----
  puzzleClear(ctx) {
    // 謎題完成：上行琶音＋閃爍收尾（比 win 輕巧、帶「解開」感）
    [659.25, 783.99, 1046.5, 1318.5].forEach((f, i) =>
      tone(ctx, { freq: f, type: 'sine', dur: 0.18, delay: i * 0.07, gain: 0.11 }));
    tone(ctx, { freq: 2093, type: 'sine', dur: 0.28, delay: 0.30, gain: 0.06 });
    noise(ctx, { dur: 0.25, delay: 0.28, gain: 0.03, freq: 7000, q: 0.6 });
  },
  fixApply(ctx) {
    // 牌組修正套用：金屬輕敲＋確認雙音
    noise(ctx, { dur: 0.05, gain: 0.08, freq: 2800, q: 2.5 });
    tone(ctx, { freq: 587.33, type: 'triangle', dur: 0.12, delay: 0.04, gain: 0.11 });
    tone(ctx, { freq: 880, type: 'triangle', dur: 0.18, delay: 0.14, gain: 0.11 });
  },
  passwordError(ctx) {
    // 同步碼/密碼錯誤：下行三 buzz＋鎖扣聲（與一般 error 區分）
    [220, 196, 164.81].forEach((f, i) =>
      tone(ctx, { freq: f, type: 'square', dur: 0.12, delay: i * 0.13, gain: 0.07 }));
    noise(ctx, { dur: 0.06, delay: 0.40, gain: 0.09, freq: 900, q: 2 });
    tone(ctx, { freq: 110, freqEnd: 73.42, type: 'sine', dur: 0.16, delay: 0.40, gain: 0.10 });
  },
  sceneChange(ctx) {
    // 場景切換：柔和呼嘯＋和弦浮現
    noise(ctx, { dur: 0.30, gain: 0.06, freq: 600, freqEnd: 2400, q: 0.8 });
    [392, 523.25, 659.25].forEach((f, i) =>
      tone(ctx, { freq: f, type: 'sine', dur: 0.32, delay: 0.10 + i * 0.05, gain: 0.05 }));
  },
  // ---- 批次97 新增：決策回饋分層（原創合成）----
  decision(ctx) {
    // 輪到你決定：兩聲上行提示，不刺耳但聽得出要操作
    tone(ctx, { freq: 880, type: 'triangle', dur: 0.09, gain: 0.09 });
    tone(ctx, { freq: 1318.5, type: 'triangle', dur: 0.12, delay: 0.09, gain: 0.09 });
  },
  confirm(ctx) {
    // 放棄 Flash/不攔截：輕確認雙音
    tone(ctx, { freq: 659.25, type: 'sine', dur: 0.08, gain: 0.08 });
    tone(ctx, { freq: 987.77, type: 'sine', dur: 0.10, delay: 0.06, gain: 0.07 });
  },
  cancel(ctx) {
    // 取消略過：下行雙音（與 confirm 相反方向）
    tone(ctx, { freq: 987.77, type: 'sine', dur: 0.08, gain: 0.07 });
    tone(ctx, { freq: 659.25, type: 'sine', dur: 0.11, delay: 0.06, gain: 0.07 });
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

// ---------------- 背景音樂 BGM（批次14，批次24 多曲目/場景） ----------------
// 原創和弦進行琶音＋低音，WebAudio 即時合成，不引用外部音檔。
// 曲目定義見上方 BGM_TRACKS；場景對照見 BGM_SCENES / setBgmScene。
// 啟動條件：已首次互動解鎖 && BGM enabled && 未靜音 && 音量 > 0；
// 任一條件不成立就停（靜音連動），條件恢復自動續播（syncBgm）。
// 換曲：舊 voice 立即停止排程新音符並淡出、新 voice 淡入，
// 兩首曲子不會同時排程（只有淡出尾音與淡入短暫交疊，屬平滑切換）。

let bgmCurrent = null; // { trackId, timer, gain, step, nextTime }

export function isBgmPlaying() {
  return bgmCurrent !== null && bgmCurrent.timer !== null;
}

export function getPlayingBgmTrack() {
  return isBgmPlaying() ? bgmCurrent.trackId : null;
}

function bgmTargetGain() {
  return bgmSettings.volume * 0.5;
}

function applyBgmGain() {
  if (!bgmCurrent?.gain || !audioCtx) return;
  try {
    bgmCurrent.gain.gain.setTargetAtTime(bgmTargetGain(), audioCtx.currentTime, 0.05);
  } catch { /* 忽略 */ }
}

function scheduleBgmStep(ctx, track, step, at, dest) {
  const bar = Math.floor(step / 8) % track.progression.length;
  const pos = step % 8;
  const chord = track.progression[bar];
  const stepDur = 60 / track.bpm / 2;
  if (pos === 0) {
    // 小節低音（長音鋪底）
    tone(ctx, {
      freq: chord.bass, type: track.bassWave, dur: stepDur * 8,
      gain: track.bassGain, dest, at,
    });
    tone(ctx, {
      freq: chord.bass * 2, type: 'sine', dur: stepDur * 8, gain: 0.05, dest, at,
    });
  }
  const freq = chord.tones[track.arpPattern[pos]];
  tone(ctx, {
    freq, type: track.arpWave, dur: stepDur * 1.8,
    gain: pos % 2 === 0 ? track.arpGain : track.arpGain * 0.75, dest, at,
  });
  tone(ctx, {
    freq: freq * 2, type: 'sine', dur: stepDur, gain: 0.025, dest, at,
  });
}

function createBgmVoice(ctx, track, fadeInSec) {
  const gain = ctx.createGain();
  const target = bgmTargetGain();
  if (fadeInSec > 0) {
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, target), ctx.currentTime + fadeInSec);
  } else {
    gain.gain.value = target;
  }
  gain.connect(masterGain); // 經 masterGain：音效音量/靜音一起作用
  const voice = { trackId: track.id, timer: null, gain, step: 0, nextTime: ctx.currentTime + 0.06 };
  const stepDur = 60 / track.bpm / 2;
  const tick = () => {
    // lookahead 排程：預排未來 0.3 秒的音符，避免 setInterval 抖動斷音
    while (voice.nextTime < ctx.currentTime + 0.3) {
      scheduleBgmStep(ctx, track, voice.step, voice.nextTime, gain);
      voice.step++;
      voice.nextTime += stepDur;
    }
  };
  tick();
  voice.timer = setInterval(tick, 100);
  return voice;
}

function retireBgmVoice(voice, fadeOutSec) {
  if (!voice) return;
  if (voice.timer !== null) { clearInterval(voice.timer); voice.timer = null; }
  if (!voice.gain) return;
  const gain = voice.gain;
  voice.gain = null;
  if (fadeOutSec > 0 && audioCtx) {
    try {
      const now = audioCtx.currentTime;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(Math.max(0.0002, gain.gain.value), now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + fadeOutSec);
    } catch { /* 忽略 */ }
    setTimeout(() => { try { gain.disconnect(); } catch { /* 忽略 */ } },
      Math.ceil(fadeOutSec * 1000) + 60);
  } else {
    try { gain.disconnect(); } catch { /* 忽略 */ }
  }
}

function startBgm() {
  const track = BGM_TRACKS[bgmSceneSettings.track] || BGM_TRACKS.lobby;
  if (isBgmPlaying() && bgmCurrent.trackId === track.id) return;
  const ctx = ensureContext();
  if (!ctx || !masterGain) return;
  try {
    const old = bgmCurrent;
    bgmCurrent = createBgmVoice(ctx, track, old ? 0.35 : 0);
    if (old) retireBgmVoice(old, 0.35); // 換曲淡出舊曲（已停止排程）
  } catch {
    stopBgm();
  }
}

function stopBgm() {
  const old = bgmCurrent;
  bgmCurrent = null;
  retireBgmVoice(old, 0);
}

// 依目前條件決定 BGM 播/停/換曲（設定變更、解鎖、靜音、場景切換時呼叫）。
function syncBgm() {
  const shouldPlay = unlocked && bgmSettings.enabled && !settings.muted && settings.volume > 0;
  if (shouldPlay) startBgm();
  else stopBgm();
}

// ---------------- 解鎖與控制 UI ----------------
let controlsBound = false;

function unlockAudio() {
  unlocked = true;
  const ctx = ensureContext();
  if (ctx && ctx.state === 'suspended') ctx.resume?.().catch(() => {});
  syncBgm(); // 首次互動前開啟的 BGM 在解鎖後才開始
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
  // 批次44：音量百分比看得見（title＋aria），不用猜滑到哪
  if (slider) {
    const pct = Math.round(settings.volume * 100);
    slider.title = `音效音量 ${pct}%`;
    slider.setAttribute('aria-valuetext', `${pct}%`);
  }
  // BGM 控制（批次14）：元素存在才同步，整合者可加
  // <button id="bgm-toggle-btn"> 與 <input id="bgm-volume" type="range" min="0" max="100">
  const bgmBtn = document.getElementById('bgm-toggle-btn');
  const bgmSlider = document.getElementById('bgm-volume');
  if (bgmBtn) {
    bgmBtn.textContent = bgmSettings.enabled ? '🎵' : '🎵̸';
    bgmBtn.setAttribute('aria-pressed', String(bgmSettings.enabled));
    bgmBtn.title = bgmSettings.enabled ? '背景音樂開啟中（點擊關閉）' : '背景音樂已關閉（點擊開啟）';
  }
  if (bgmSlider && Number(bgmSlider.value) !== Math.round(bgmSettings.volume * 100)) {
    bgmSlider.value = String(Math.round(bgmSettings.volume * 100));
  }
  if (bgmSlider) {
    const pct = Math.round(bgmSettings.volume * 100);
    bgmSlider.title = `背景音樂音量 ${pct}%${bgmSettings.enabled ? '' : '（拉動即開啟）'}`;
    bgmSlider.setAttribute('aria-valuetext', `${pct}%`);
  }
  // BGM 曲目選擇（批次24）：整合者可加
  // <select id="bgm-track-select"><option value="lobby">…</option>…</select>
  const bgmTrackSelect = document.getElementById('bgm-track-select');
  if (bgmTrackSelect && bgmTrackSelect.value !== bgmSceneSettings.track) {
    bgmTrackSelect.value = bgmSceneSettings.track;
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
  const bgmBtn = document.getElementById('bgm-toggle-btn');
  const bgmSlider = document.getElementById('bgm-volume');
  bgmBtn?.addEventListener('click', () => {
    unlockAudio();
    setBgmEnabled(!bgmSettings.enabled);
  });
  bgmSlider?.addEventListener('input', () => {
    unlockAudio();
    // 批次44：拉 BGM 音量＝想聽，自動開啟（拉到 0 則關閉）
    const v = Number(bgmSlider.value) / 100;
    setBgmVolume(v);
    if (v > 0 && !bgmSettings.enabled) setBgmEnabled(true);
    if (v <= 0 && bgmSettings.enabled) setBgmEnabled(false);
  });
  document.getElementById('bgm-track-select')?.addEventListener('change', (e) => {
    unlockAudio();
    setBgmTrack(e.target.value, { sound: true });
  });
  syncControls();
}
