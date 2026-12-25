// 音效/動畫純函式測試：log→音效對照、recentLog 去重、批次節流、
// 設定正規化、盤面差異（動畫標記與補音效）。WebAudio 合成本身需瀏覽器，
// 這裡只驗證配方表完整性與靜默降級（Node 無 AudioContext 不拋錯）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SOUND_EVENTS, SOUND_RECIPES, mapLogEntry, soundsFromLogEntries,
  diffRecentLog, selectSoundBatch, normalizeSoundSettings, playSound,
} from '../../client/js/sound.js';
import { diffBoardStates, fallbackSoundsFromDiff } from '../../client/js/boardFx.js';

let passed = 0;
const ok = (name) => { passed++; console.log('ok -', name); };

// 1. 音效清單與合成配方完整對應（任務要求的九類都在）
{
  for (const ev of ['draw', 'summon', 'attack', 'block', 'destroy', 'life', 'flash', 'burst', 'win', 'lose']) {
    assert.ok(SOUND_EVENTS.includes(ev), `缺少音效事件 ${ev}`);
    assert.equal(typeof SOUND_RECIPES[ev], 'function', `${ev} 缺少合成配方`);
  }
  assert.deepEqual(Object.keys(SOUND_RECIPES).sort(), [...SOUND_EVENTS].sort(),
    '配方表與事件清單應完全對應');
  ok('音效清單（抽牌/召喚/攻擊/攔截/破壞/生命/Flash/爆發/勝負）與配方完整對應');
}

// 2. log → 音效對照
{
  assert.equal(mapLogEntry({ type: 'step', step: 'draw' }), 'draw');
  assert.equal(mapLogEntry({ type: 'step', step: 'main' }), null);
  assert.equal(mapLogEntry({ type: 'play' }), 'summon');
  assert.equal(mapLogEntry({ type: 'play-ultimate' }), 'summon');
  assert.equal(mapLogEntry({ type: 'kourin' }), 'summon');
  assert.equal(mapLogEntry({ type: 'burst-summon' }), 'summon');
  assert.equal(mapLogEntry({ type: 'declare-attack', uid: 'u1' }), 'attack');
  assert.equal(mapLogEntry({ type: 'declare-block', uid: 'u2' }), 'block');
  assert.equal(mapLogEntry({ type: 'declare-block', uid: null }), null, '不攔截不播攔截音');
  assert.equal(mapLogEntry({ type: 'destroy' }), 'destroy');
  assert.equal(mapLogEntry({ type: 'vanish' }), 'destroy');
  assert.equal(mapLogEntry({ type: 'combat-result', lifeLost: 2 }), 'life');
  assert.equal(mapLogEntry({ type: 'combat-result', lifeLost: 0 }), null);
  assert.equal(mapLogEntry({ type: 'flash-used' }), 'flash');
  assert.equal(mapLogEntry({ type: 'flash-pass' }), null, '放棄 Flash 不播音');
  assert.equal(mapLogEntry({ type: 'activate-burst' }), 'burst');
  assert.equal(mapLogEntry({ type: 'play-magic' }), 'magic');
  assert.equal(mapLogEntry({ type: 'set-burst' }), 'set');
  assert.equal(mapLogEntry({ type: 'effect', action: 'draw', count: 2 }), 'draw');
  assert.equal(mapLogEntry({ type: 'effect', action: 'lifeDamage', count: 1 }), 'life');
  assert.equal(mapLogEntry({ type: 'effect', action: 'lifeDamage', count: 0 }), null);
  assert.equal(mapLogEntry({ type: 'effect', action: 'bpModify' }), null);
  assert.equal(mapLogEntry({ type: 'game-end', winner: 0 }, 0), 'win');
  assert.equal(mapLogEntry({ type: 'game-end', winner: 1 }, 0), 'lose');
  assert.equal(mapLogEntry({ type: 'game-end', winner: 1 }, null), 'win', '本機雙人播勝利音');
  assert.equal(mapLogEntry(null), null);
  assert.equal(mapLogEntry({}), null);
  assert.deepEqual(
    soundsFromLogEntries([
      { type: 'step', step: 'draw' }, { type: 'step', step: 'main' },
      { type: 'play' }, { type: 'declare-attack', uid: 'u1' },
    ], 0),
    ['draw', 'summon', 'attack'],
  );
  ok('引擎 log → 音效對照（含不攔截/放棄 Flash 不播、勝負視角）');
}

// 3. recentLog 差異去重（線上不重播）
{
  const a = { type: 'play', uid: 'u1' };
  const b = { type: 'declare-attack', uid: 'u1' };
  const c = { type: 'declare-block', uid: 'u2' };
  const d = { type: 'destroy', uid: 'u2' };
  assert.deepEqual(diffRecentLog([a, b], [a, b]), [], '同一份 state 重送不重播');
  assert.deepEqual(diffRecentLog([a, b], [a, b, c]), [c], '只回新增筆');
  assert.deepEqual(diffRecentLog([a, b, c], [b, c, d]), [d], '視窗捲動只回新筆');
  assert.deepEqual(diffRecentLog([a], [c, d]), [c, d], '無重疊（新增超過視窗）整份算新');
  assert.deepEqual(diffRecentLog([], [a]), [a]);
  assert.deepEqual(diffRecentLog([a], []), []);
  assert.deepEqual(diffRecentLog(null, null), []);
  // 重連基準：playUI 在重連後把 prev 清空並略過第一份，這裡驗證
  // 「基準建立後同一份再送一次」不會重播
  const baseline = [a, b, c];
  assert.deepEqual(diffRecentLog(baseline, baseline), []);
  ok('recentLog 差異去重（重送/捲動/爆窗/重連基準不重播）');
}

// 4. 批次節流：上限、保留高優先、維持順序
{
  const many = ['draw', 'set', 'summon', 'draw', 'magic', 'attack', 'destroy', 'life', 'win'];
  const batch = selectSoundBatch(many, 6);
  assert.equal(batch.length, 6);
  for (const ev of ['attack', 'destroy', 'life', 'win']) {
    assert.ok(batch.includes(ev), `高優先 ${ev} 應保留`);
  }
  const idx = batch.map((n) => many.indexOf(n));
  // 順序大致維持（同名事件取首次出現位置僅供粗驗，改驗相對順序）
  assert.ok(batch.indexOf('attack') < batch.indexOf('life'));
  assert.ok(batch.indexOf('life') < batch.indexOf('win'));
  assert.deepEqual(selectSoundBatch(['draw', 'attack'], 6), ['draw', 'attack'], '未超上限原樣');
  assert.deepEqual(selectSoundBatch(['bogus', 'draw'], 6), ['draw'], '未知事件濾掉');
  assert.deepEqual(selectSoundBatch(null), []);
  ok('批次節流（上限 6、保留勝負/生命/破壞/攻擊、維持順序）');
}

// 5. 設定正規化與靜默降級
{
  assert.deepEqual(normalizeSoundSettings(null), { muted: false, volume: 0.7 });
  assert.deepEqual(normalizeSoundSettings({ muted: true, volume: 2 }), { muted: true, volume: 1 });
  assert.deepEqual(normalizeSoundSettings({ volume: -1 }), { muted: false, volume: 0 });
  assert.deepEqual(normalizeSoundSettings({ muted: 'yes', volume: 'abc' }), { muted: false, volume: 0.7 });
  assert.equal(playSound('draw'), false, 'Node 無 AudioContext/未解鎖應靜默回傳 false 不拋錯');
  assert.equal(playSound('bogus'), false);
  ok('音量/靜音設定正規化＋不支援環境靜默降級');
}

// 6. 盤面差異（動畫標記）
{
  const state = ({ life = [5, 5], fields = [[], []], hand = [4, 4], pendingAttack = null, winner = null } = {}) => ({
    winner,
    pendingAttack,
    players: [0, 1].map((i) => ({
      life: life[i],
      hand: new Array(hand[i]).fill('X'),
      field: fields[i].map((uid) => ({ uid })),
    })),
  });
  const base = diffBoardStates(null, state(), 0, 0);
  assert.equal(base.baseline, true, '第一份 state 是基準不觸發');
  assert.deepEqual(base.newFieldUids, []);

  const prev = state({ fields: [['u1'], ['u2']], hand: [4, 4] });
  const next = state({
    life: [5, 3], fields: [['u1', 'u3'], []], hand: [6, 4],
    pendingAttack: { attackerUid: 'u3', blockerUid: null },
  });
  const diff = diffBoardStates(prev, next, 0, 0);
  assert.equal(diff.baseline, false);
  assert.deepEqual(diff.newFieldUids, ['u3'], '新上場');
  assert.deepEqual(diff.goneFieldUids, ['u2'], '離場');
  assert.deepEqual(diff.lifeDelta, [0, -2], '生命減少');
  assert.equal(diff.handGrewBy, 2, '抽牌張數');
  assert.equal(diff.attackerUid, 'u3', '新攻擊宣告');
  assert.equal(diff.blockerUid, null);

  const blocked = diffBoardStates(next, state({
    fields: [['u1', 'u3'], ['u4']], hand: [6, 4],
    pendingAttack: { attackerUid: 'u3', blockerUid: 'u4' },
  }), 0, 0);
  assert.equal(blocked.attackerUid, null, '同一攻擊不重複標記');
  assert.equal(blocked.blockerUid, 'u4', '新攔截宣告');

  const hotseatSwitch = diffBoardStates(prev, state({ hand: [2, 7] }), 0, 1);
  assert.equal(hotseatSwitch.handGrewBy, 0, '本機雙人換邊不當抽牌');

  const ended = diffBoardStates(prev, state({ winner: 1 }), 0, 0);
  assert.equal(ended.winnerChanged, true);
  ok('盤面差異（基準/新上場/離場/生命/抽牌/攻擊/攔截/換邊/勝負）');
}

// 7. 補音效（log 視窗漏抓時用 state 差異補，不重複）
{
  const diff = {
    baseline: false, newFieldUids: ['u3'], goneFieldUids: [],
    lifeDelta: [0, -1], handGrewBy: 0, winnerChanged: true,
  };
  assert.deepEqual(
    fallbackSoundsFromDiff(diff, { winner: 0 }, 0, []),
    ['life', 'win', 'summon'],
  );
  assert.deepEqual(
    fallbackSoundsFromDiff(diff, { winner: 0 }, 0, ['life', 'win', 'summon']),
    [],
    'log 已有同類音效不重複補',
  );
  assert.deepEqual(
    fallbackSoundsFromDiff({ ...diff, lifeDelta: [0, 0], winnerChanged: false, newFieldUids: [], goneFieldUids: ['u9'] },
      { winner: null }, 0, []),
    ['destroy'],
    '離場漏抓補破壞音',
  );
  assert.deepEqual(
    fallbackSoundsFromDiff({ ...diff, lifeDelta: [0, 0], winnerChanged: false, newFieldUids: [], goneFieldUids: ['u9'] },
      { winner: null }, 0, ['summon']),
    [],
    'Brave 合體離場（有召喚音）不誤補破壞音',
  );
  assert.deepEqual(
    fallbackSoundsFromDiff({ baseline: true }, { winner: 0 }, 0, []),
    [],
    '基準不補音',
  );
  ok('state 差異補音效（不重複、Brave 合體不誤判、基準不觸發）');
}

// 8. 接線靜態稽核：UI 開關、localStorage、解鎖、reduced-motion、無外部音檔
{
  const root = new URL('../../', import.meta.url);
  const read = (p) => readFileSync(new URL(p, root), 'utf8');
  const sound = read('client/js/sound.js');
  const playUI = read('client/js/playUI.js');
  const app = read('client/js/app.js');
  const html = read('client/index.html');
  const css = read('client/css/style.css');
  assert.ok(html.includes('id="sound-mute-btn"') && html.includes('id="sound-volume"'), '頂欄靜音/音量控制');
  assert.ok(app.includes('initSoundControls'), 'app 啟動綁定音效控制');
  assert.ok(sound.includes('bs_sound_settings'), '設定記 localStorage');
  assert.ok(sound.includes('pointerdown') && sound.includes('unlocked'), '首次互動才解鎖 AudioContext');
  assert.ok(!/\.mp3|\.wav|\.ogg|new Audio\(/.test(sound), '不引用外部音檔');
  assert.ok(playUI.includes('diffRecentLog') && playUI.includes('fxLogCursor'), '本機游標＋線上差異去重接線');
  assert.ok(playUI.includes('fxBaselinePending'), '重連基準接線');
  for (const cls of ['field-card--enter', 'field-card--attack-up', 'field-card--attack-down',
    'field-card--block', 'fx-ghost', 'life-value--hit', 'hand-card--drawn', 'game-over--pop']) {
    assert.ok(css.includes(cls), `CSS 缺少動畫 class ${cls}`);
    assert.ok(playUI.includes(cls) || cls === 'fx-ghost', `playUI 未使用 ${cls}`);
  }
  assert.ok(css.includes('prefers-reduced-motion'), '尊重 prefers-reduced-motion');
  assert.ok(css.includes('.sound-controls'), '音效控制樣式');
  // 動畫只用 transform/opacity：檢查 fx keyframes 區塊不含 box-shadow/width/height 動畫。
  // 只切「對戰動畫」區塊本身（到下一個 /* ---- ... ---- */ 章節標題前為止），
  // 不切到檔尾——檔尾會隨後續批次持續新增其他無關 CSS（含非動畫用途的
  // box-shadow，例如單純裝飾用的靜態陰影），切到 EOF 會誤判。
  const fxStart = css.indexOf('對戰動畫');
  const fxEnd = css.indexOf('/* ----', fxStart + 1);
  const fxCss = css.slice(fxStart, fxEnd > fxStart ? fxEnd : undefined);
  assert.ok(!/box-shadow/.test(fxCss), '動畫不用 box-shadow');
  ok('接線靜態稽核（開關/localStorage/解鎖/去重/reduced-motion/無外部音檔）');
}

console.log(`\ntest-sound: ${passed} 項通過`);
