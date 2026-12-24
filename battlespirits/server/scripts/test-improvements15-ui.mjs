// 改進批次15「功能」測試：推播 endpoint 安全、故事模式、牌組範本庫、
// 回放逐手分析。全部純函式/Node 安全路徑，不需瀏覽器與伺服器；
// 範本組裝用真實完整卡池驗證 validateDeck 合法。
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createECDH, randomBytes } from 'node:crypto';

import {
  PushStore, sanitizeSubscription, sendPushNotification,
  pushLocalhostAllowed, isPrivatePushHostname, pushEndpointError, base64UrlEncode,
} from '../src/pushStore.js';
import {
  STORY_STAGES, STORY_TITLES, loadStoryProgress, isStoryStageUnlocked,
  nextStoryStage, storyClearedCount, storyTitles, storySummary, storySpecialText,
  recordStoryResult, recordStoryAttempt, applyStoryScenario, checkStoryTurnLimit,
} from '../../client/js/story.js';
import {
  DECK_TEMPLATES, buildTemplateDeck, buildAllTemplateDecks, templateDeckListText,
} from '../../client/js/deckTemplates.js';
import { analyzeReplay, boardAdvantage, replayAnalysisHtml } from '../../client/js/replayAnalysis.js';
import { encodeFrame } from '../../client/js/replay.js';
import { computeAchievements } from '../../client/js/achievements.js';
import { buildMatchRecord, MATCH_MODES } from '../../client/js/matchRecords.js';
import { createCardDatabase } from '../../shared/engine/cardDatabase.js';
import { validateDeck } from '../../shared/engine/format.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const read = (rel) => readFileSync(join(root, rel), 'utf-8');
const dataDir = join(__dirname, '../../shared/data');
const loadJson = (name) => JSON.parse(readFileSync(join(dataDir, name), 'utf-8'));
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

// ---------- 1. 推播 endpoint 安全 ----------
{
  const receiver = createECDH('prime256v1');
  receiver.generateKeys();
  const keys = {
    p256dh: base64UrlEncode(receiver.getPublicKey(null, 'uncompressed')),
    auth: base64UrlEncode(randomBytes(16)),
  };
  const prod = { NODE_ENV: 'production' };
  const unset = {};
  const dev = { NODE_ENV: 'development' };

  // 環境判定：production/未設定拒絕，development/test/明確旗標放行，=0 強制關
  assert.equal(pushLocalhostAllowed(prod), false);
  assert.equal(pushLocalhostAllowed(unset), false, 'NODE_ENV 未設定視同正式');
  assert.equal(pushLocalhostAllowed(dev), true);
  assert.equal(pushLocalhostAllowed({ NODE_ENV: 'test' }), true);
  assert.equal(pushLocalhostAllowed({ ...prod, PUSH_ALLOW_LOCALHOST: '1' }), true);
  assert.equal(pushLocalhostAllowed({ ...dev, PUSH_ALLOW_LOCALHOST: '0' }), false);
  assert.equal(pushLocalhostAllowed(prod, true), true, '參數注入優先');
  assert.equal(pushLocalhostAllowed(dev, false), false);

  // 私網主機判定（字面）：loopback/私網/link-local/CGNAT/ULA/mDNS/mapped
  for (const host of [
    'localhost', 'sub.localhost', 'localhost.', 'foo.local', '127.0.0.1', '127.1.2.3',
    '10.0.0.5', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.1.1',
    '100.64.0.1', '0.0.0.0', '[::1]', '[fe80::1]', '[fd00::1]', '[::ffff:7f00:1]',
  ]) assert.equal(isPrivatePushHostname(host), true, `${host} 應為私網`);
  for (const host of ['push.example.com', 'fcm.googleapis.com', '8.8.8.8', '172.32.0.1', '[2606:4700::1]']) {
    assert.equal(isPrivatePushHostname(host), false, `${host} 應為公開`);
  }

  // 正式環境：localhost/私網一律拒（http 與 https 都擋，含混淆寫法）
  for (const endpoint of [
    'http://localhost:8080/push', 'https://localhost/push', 'http://127.0.0.1/push',
    'https://192.168.1.10/push', 'https://10.0.0.5/push', 'https://[::1]/push',
    'https://[::ffff:127.0.0.1]/push', 'http://0x7f000001/push',
    'http://2130706433/push', 'https://sub.localhost/push',
  ]) {
    assert.throws(
      () => sanitizeSubscription({ endpoint, keys }, { env: prod }),
      /localhost 或私網/, `正式環境應拒 ${endpoint}`,
    );
    assert.throws(
      () => sanitizeSubscription({ endpoint, keys }, { env: unset }),
      /localhost 或私網/, `未設定環境應拒 ${endpoint}`,
    );
  }
  // 非正式/本機測試：放行 localhost http 與私網 https
  assert.equal(
    sanitizeSubscription({ endpoint: 'http://localhost:8080/push', keys }, { env: dev }).endpoint,
    'http://localhost:8080/push',
  );
  assert.ok(sanitizeSubscription(
    { endpoint: 'https://192.168.1.10/push', keys },
    { env: { ...prod, PUSH_ALLOW_LOCALHOST: '1' } },
  ));
  // 公開 endpoint：https 放行、http 拒、帶帳密拒
  assert.ok(sanitizeSubscription({ endpoint: 'https://push.example.com/send/abc', keys }, { env: prod }));
  assert.throws(
    () => sanitizeSubscription({ endpoint: 'http://push.example.com/x', keys }, { env: prod }),
    /https/,
  );
  assert.throws(
    () => sanitizeSubscription({ endpoint: 'https://user:pass@push.example.com/x', keys }, { env: prod }),
    /無效/,
  );
  assert.equal(pushEndpointError('https://push.example.com/x', { env: prod }), null);

  // sendPushNotification 縱深防禦：正式環境私網訂閱不發送、回 gone 供清除
  let fetchCalled = false;
  const blocked = await sendPushNotification(
    { endpoint: 'https://127.0.0.1/push', keys }, 'payload',
    {
      vapid: { publicKey: keys.p256dh, privateKey: 'x' },
      env: prod,
      fetchImpl: async () => { fetchCalled = true; return { status: 201 }; },
    },
  );
  assert.deepEqual(
    { ok: blocked.ok, gone: blocked.gone, blocked: blocked.blocked },
    { ok: false, gone: true, blocked: true },
  );
  assert.equal(fetchCalled, false, '被擋的 endpoint 不應真的發送');

  // PushStore 載入：舊檔裡的私網訂閱在正式環境丟棄、公開的保留
  const dir = mkdtempSync(join(tmpdir(), 'bs-push15-'));
  const file = join(dir, 'push.json');
  writeFileSync(file, JSON.stringify({
    version: 1,
    vapid: null,
    subs: {
      a: { endpoint: 'https://127.0.0.1/push', keys },
      b: { endpoint: 'https://push.example.com/send/abc', keys },
    },
  }));
  const prodStore = new PushStore(file, { env: prod });
  assert.equal(prodStore.list().length, 1, '正式環境載入丟棄私網訂閱');
  assert.equal(prodStore.list()[0].endpoint, 'https://push.example.com/send/abc');
  // prodStore 建構時 save() 已把丟棄結果寫回檔案，dev 載入前重寫原檔
  writeFileSync(file, JSON.stringify({
    version: 1,
    vapid: null,
    subs: {
      a: { endpoint: 'https://127.0.0.1/push', keys },
      b: { endpoint: 'https://push.example.com/send/abc', keys },
    },
  }));
  const devStore = new PushStore(file, { env: dev });
  assert.equal(devStore.list().length, 2, '開發環境保留本機訂閱');
  ok('推播 endpoint 安全（正式/未設定拒私網、dev/旗標放行、送出與載入縱深防禦）');
}

// ---------- 2. 故事模式 ----------
{
  const starters = loadJson('starters.json').starters;
  assert.equal(STORY_STAGES.length, 30, '故事 30 關（批次18 第三部）');
  assert.equal(new Set(STORY_STAGES.map((s) => s.id)).size, 30, '關卡 id 唯一');
  for (const stage of STORY_STAGES) {
    assert.ok(starters.some((d) => d.id === stage.opponentDeckId),
      `${stage.id} 對手預組 ${stage.opponentDeckId} 存在`);
    assert.ok(stage.intro.length > 20 && stage.outro.length > 20 && stage.hint.length > 10,
      `${stage.id} 有原創劇情/結尾/提示`);
    assert.ok(['easy', 'normal', 'hard'].includes(stage.difficulty));
  }
  // 難度遞增：前段 easy、後段 hard，對手由標準預組進到永恆預組
  assert.equal(STORY_STAGES[0].difficulty, 'easy');
  assert.equal(STORY_STAGES[9].difficulty, 'hard');
  assert.ok(STORY_STAGES[9].opponentDeckId.startsWith('ETR-'));
  assert.match(storySpecialText(STORY_STAGES[9]), /對手起始生命 7/);
  assert.match(storySpecialText(STORY_STAGES[0]), /一般規則/);

  // 依序解鎖＋通關記錄＋稱號
  const storage = fakeStorage();
  let progress = loadStoryProgress(storage);
  assert.equal(isStoryStageUnlocked(STORY_STAGES[0], progress), true);
  assert.equal(isStoryStageUnlocked(STORY_STAGES[1], progress), false);
  assert.equal(nextStoryStage(progress).id, 'story-1');
  // 落敗不通關
  let r = recordStoryResult('story-1', { won: false, turns: 9 }, storage);
  assert.equal(r.clearedCount, 0);
  assert.equal(isStoryStageUnlocked(STORY_STAGES[1], loadStoryProgress(storage)), false);
  // 通關第 1 關：解鎖下一關＋稱號「點燈人」
  r = recordStoryResult('story-1', { won: true, turns: 11, deckName: '紅雲' }, storage);
  assert.equal(r.firstClear, true);
  assert.deepEqual(r.newTitles.map((t) => t.title), ['點燈人']);
  progress = loadStoryProgress(storage);
  assert.equal(progress.cleared['story-1'].turns, 11);
  assert.equal(isStoryStageUnlocked(STORY_STAGES[1], progress), true);
  assert.equal(nextStoryStage(progress).id, 'story-2');
  // 重打通關不重複發稱號、保留首次通關
  r = recordStoryResult('story-1', { won: true, turns: 8 }, storage);
  assert.equal(r.firstClear, false);
  assert.equal(r.newTitles.length, 0);
  assert.equal(recordStoryAttempt('story-1', storage), 2);
  // 通關到 5 與 10：稱號依序解鎖，摘要正確
  for (const stage of STORY_STAGES.slice(1, 5)) {
    r = recordStoryResult(stage.id, { won: true, turns: 10 }, storage);
  }
  assert.deepEqual(r.newTitles.map((t) => t.title), ['六色巡禮者']);
  for (const stage of STORY_STAGES.slice(5, 10)) {
    r = recordStoryResult(stage.id, { won: true, turns: 10 }, storage);
  }
  assert.equal(r.clearedCount, 10);
  assert.equal(nextStoryStage(loadStoryProgress(storage)).id, 'story-11', '第一部通關解鎖第二部');
  for (const stage of STORY_STAGES.slice(10, 20)) {
    r = recordStoryResult(stage.id, { won: true, turns: 10 }, storage);
  }
  assert.equal(r.clearedCount, 20);
  assert.deepEqual(r.newTitles.map((t) => t.title), ['第八色的守燈人']);
  assert.equal(nextStoryStage(loadStoryProgress(storage)).id, 'story-21');
  assert.match(storySummary(loadStoryProgress(storage)).text, /第三部/);
  assert.equal(storyTitles(loadStoryProgress(storage)).current.title, '第八色的守燈人');
  assert.equal(STORY_TITLES.length, 7);
  // 壞進度資料丟棄
  storage.setItem('bs_story_progress_v1', JSON.stringify({
    cleared: { 'story-1': { turns: 5 }, 'bogus-stage': { turns: 1 }, 'story-2': 'x' },
  }));
  assert.equal(storyClearedCount(loadStoryProgress(storage)), 1);

  // 特殊條件套用＋回合上限判定（假 game，比照引擎形狀）
  const game = {
    players: [{ life: 5, reserve: 4 }, { life: 5, reserve: 4 }],
    log: [], winner: null, turnNumber: 1,
    _endGame(w, reason) { this.winner = w; this.log.push({ type: 'game-end', winner: w, reason }); },
  };
  const applied = applyStoryScenario(game, STORY_STAGES[9]);
  assert.equal(game.players[1].life, 7);
  assert.equal(game.players[0].reserve, 5);
  assert.equal(game.players[1].reserve, 6);
  assert.equal(applied.opponentLife, 7);
  assert.equal(game.log.at(-1).type, 'story-start');
  assert.equal(checkStoryTurnLimit(game, STORY_STAGES[9]), false, '未超上限不判定');
  game.turnNumber = 25;
  assert.equal(checkStoryTurnLimit(game, STORY_STAGES[9]), true, '超過 24 回合判定落敗');
  assert.equal(game.winner, 1);
  assert.match(game.log.at(-1).reason, /回合上限 24/);
  assert.equal(checkStoryTurnLimit(game, STORY_STAGES[9]), false, '已分勝負不重複判定');
  assert.equal(checkStoryTurnLimit({ winner: null, turnNumber: 99, log: [] }, STORY_STAGES[0]), false,
    '無回合上限關卡不判定');

  // 成就系統接故事指標＋戰績 story 模式
  const ach = computeAchievements({ storyCleared: 5 });
  assert.equal(ach.achievements.find((a) => a.id === 'story-1').unlocked, true);
  assert.equal(ach.achievements.find((a) => a.id === 'story-5').unlocked, true);
  assert.equal(ach.achievements.find((a) => a.id === 'story-10').unlocked, false);
  assert.ok(MATCH_MODES.includes('story'));
  const rec = buildMatchRecord({
    mode: 'story', winnerIndex: 0, myIndex: 0, aiDifficulty: 'hard', turns: 12,
  });
  assert.equal(rec.mode, 'story');
  assert.equal(rec.result, 'win');
  assert.equal(rec.aiDifficulty, 'hard');
  ok('故事模式 10 關/依序解鎖/通關稱號/特殊條件/回合上限/成就與戰績接線');
}

// ---------- 3. 牌組範本庫 ----------
{
  const db = createCardDatabase({
    cardsData: loadJson('cards.json'),
    setsData: loadJson('sets.json'),
    banlistData: loadJson('banlist.json'),
    symbolsData: loadJson('symbols.json'),
    complete: true,
  });
  assert.equal(DECK_TEMPLATES.length, 6, '六色範本');
  assert.deepEqual(
    DECK_TEMPLATES.map((t) => t.color).sort(),
    ['blue', 'green', 'purple', 'red', 'white', 'yellow'],
  );
  const starters = loadJson('starters.json').starters;
  for (const built of buildAllTemplateDecks(db)) {
    const t = built.template;
    assert.equal(built.ready, true, `${t.id} 組裝就緒（${built.reason || ''}）`);
    assert.equal(built.total, 40, `${t.id} 40 張`);
    const validation = validateDeck(built.deck, db);
    assert.equal(validation.valid, true, `${t.id} validateDeck 合法：${validation.errors}`);
    // 單色＋主系統集中＋每種最多 3 張
    for (const e of built.deck.main) {
      const card = db.getCard(e.id);
      assert.deepEqual(card.colors, [t.color], `${t.id} ${e.id} 單色`);
      assert.ok(e.qty >= 1 && e.qty <= 3);
      assert.ok(db.isCardLegal(e.id, 'standard'), `${e.id} 標準賽合法`);
    }
    assert.ok(built.summary.families[0].count >= 30, `${t.id} 主系統集中`);
    assert.ok(built.summary.types.magic >= 4 && built.summary.types.nexus >= 4,
      `${t.id} 有魔法與據點`);
    // 與同色官方預組不是同一副（配比/卡表不同）
    const starter = starters.find((d) => d.group === 'standard'
      && d.main.some((e) => db.getCard(e.id).colors?.[0] === t.color)
      && d.id.includes(t.color.toUpperCase()));
    if (starter) {
      assert.notDeepEqual(
        Object.fromEntries(built.deck.main.map((e) => [e.id, e.qty])),
        Object.fromEntries(starter.main.map((e) => [e.id, e.qty])),
        `${t.id} 與預組不同構築`,
      );
    }
    assert.ok(t.desc.length > 10 && t.playstyle.length > 20 && t.weakness.length > 10,
      `${t.id} 有說明/打法/弱點`);
  }
  assert.match(templateDeckListText(buildTemplateDeck(db, 'tpl-red'), db), /3x .+（費用 \d+）/);
  assert.equal(buildTemplateDeck(db, 'tpl-nope').ready, false);

  // 完整卡池未載入：不組裝、給原因（精簡包 db）
  const partialDb = createCardDatabase({
    cardsData: loadJson('cards-standard.json'),
    setsData: loadJson('sets.json'),
    banlistData: loadJson('banlist.json'),
    symbolsData: loadJson('symbols.json'),
    complete: false,
  });
  const waiting = buildTemplateDeck(partialDb, 'tpl-red');
  assert.equal(waiting.ready, false);
  assert.equal(waiting.deck, null);
  assert.match(waiting.reason, /完整卡池/);
  ok('牌組範本庫六色 40 張合法/單色系統集中/完整卡池閘門');
}

// ---------- 4. 回放逐手分析 ----------
{
  const player = (over = {}) => ({
    life: 5, reserve: 4, coreTrash: 0, handCount: 4, deckCount: 30,
    burstZoneCount: 0, field: [], ...over,
  });
  const fieldCard = (uid, cardId, bp) => ({
    uid, cardId, cores: [1], bp, exhausted: false, kourinStack: [cardId],
  });
  const state = (turnNumber, p0, p1, winner = null) => ({
    turnNumber, step: 'main', activePlayerIndex: 0, winner, players: [p0, p1],
  });
  const frames = [
    encodeFrame(state(1, player(), player())),
    // 對手大型精靈登場＋我生命 5->3（首次傷害）
    encodeFrame(state(2, player({ life: 3 }),
      player({ field: [fieldCard('o1', 'OPP-BIG', 9000), fieldCard('o2', 'OPP-SMALL', 3000)] }))),
    // 我生命 3->2（斬殺線）
    encodeFrame(state(3, player({ life: 2 }),
      player({ field: [fieldCard('o1', 'OPP-BIG', 9000), fieldCard('o2', 'OPP-SMALL', 3000)] }))),
    // 對手場面被清＋我的大型精靈登場＋對手生命 5->2
    encodeFrame(state(4, player({ life: 2, field: [fieldCard('m1', 'MY-BIG', 10000)] }),
      player({ life: 2, field: [] }))),
    // 對手生命 2->0，我獲勝（曾落後 3 生命＝逆轉勝）
    encodeFrame(state(5, player({ life: 2, field: [fieldCard('m1', 'MY-BIG', 10000)] }),
      player({ life: 0, field: [] }), 0)),
  ];
  const replay = {
    id: 'test-replay', mode: 'pve', myIndex: 0, winner: 0,
    deckNames: ['我的牌', '對手牌'], frames,
  };
  const names = { 'OPP-BIG': '對手巨獸', 'MY-BIG': '我的王牌' };
  const analysis = analyzeReplay(replay, { nameOf: (id) => names[id] || id });
  const kinds = analysis.moments.map((m) => m.kind);
  for (const kind of ['first-blood', 'big-summon', 'lethal-setup', 'board-wipe', 'game-end', 'comeback']) {
    assert.ok(kinds.includes(kind), `應標記 ${kind}（實際 ${kinds}）`);
  }
  assert.equal(analysis.summary.comeback, true);
  assert.equal(analysis.summary.maxDeficit, 3);
  assert.equal(analysis.summary.turns, 5);
  assert.match(analysis.summary.text, /逆轉/);
  assert.ok(analysis.moments.every((m) => m.advice.length > 10 && m.frameIndex >= 0));
  assert.ok(analysis.moments.some((m) => m.detail.includes('我的王牌')));
  // 時間序
  const idxs = analysis.moments.map((m) => m.frameIndex);
  assert.deepEqual(idxs, [...idxs].sort((a, b) => a - b));
  // 優勢分：開局均勢、最後我領先
  assert.equal(analysis.series[0].advantage, 0);
  assert.ok(analysis.series.at(-1).advantage > 0);
  assert.ok(boardAdvantage({ players: [player({ life: 1 }), player({ life: 5 })] }, 0) < 0);

  // HTML：跳格按鈕＋建議＋目前步標示＋跳脫
  const html = replayAnalysisHtml(analysis, { currentFrameIndex: 3 });
  assert.match(html, /data-replay-jump="3"/);
  assert.match(html, /逐手分析/);
  assert.match(html, /replay-moment--current/);
  const evil = analyzeReplay({
    ...replay,
    frames: [frames[0], encodeFrame(state(2, player(),
      player({ field: [fieldCard('x1', '<script>', 9000)] })))],
    winner: null,
  }, { nameOf: (id) => id });
  assert.ok(!replayAnalysisHtml(evil).includes('<script>'), '卡名跳脫');

  // 空/壞重播不拋錯
  assert.equal(analyzeReplay(null).moments.length, 0);
  assert.equal(analyzeReplay({ frames: [] }).summary.momentCount, 0);
  assert.match(analyzeReplay({ frames: [] }).summary.text, /資料不足/);
  ok('回放逐手分析（首次傷害/大型登場/清場/斬殺線/逆轉勝/跳格 HTML）');
}

// ---------- 5. UI 接線（靜態斷言） ----------
{
  const playUI = read('client/js/playUI.js');
  assert.match(playUI, /from '\.\/story\.js'/);
  assert.match(playUI, /id="story-panel"/);
  assert.match(playUI, /startStoryStage/);
  assert.match(playUI, /applyStoryScenario\(game, storyStageById/);
  assert.match(playUI, /checkStoryTurnLimit\(g, storyStageById/);
  assert.match(playUI, /recordStoryResult\(lm\.story\.stageId/);
  const deckUI = read('client/js/deckUI.js');
  assert.match(deckUI, /from '\.\/deckTemplates\.js'/);
  assert.match(deckUI, /data-template-import/);
  assert.match(deckUI, /一鍵匯入為我的卡組/);
  const statsUI = read('client/js/statsUI.js');
  assert.match(statsUI, /from '\.\/replayAnalysis\.js'/);
  assert.match(statsUI, /data-replay-jump/);
  assert.match(statsUI, /storyCleared: storyClearedCount/);
  const indexHtml = read('client/index.html');
  for (const mod of ['story.js']) { // deckTemplates/replayAnalysis 批次40移除首屏preload
    assert.ok(indexHtml.includes(`js/${mod}`), `index.html preload ${mod}`);
  }
  ok('UI 接線（對戰頁故事入口/組牌頁範本庫/戰績頁回放分析/index preload）');
}

console.log(`\ntest-improvements15-ui: ${passed} passed`);
