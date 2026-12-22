// 新手進階教學第三章（批次11）：組牌與折抵進階、排名賽說明。
// 形式是「講解＋小測驗」：每課一段講解、一題選擇題，答對才記完成
// （答錯顯示解說可重答），進度存 localStorage。純邏輯與 DOM 分離，
// CHAPTER3_LESSONS / gradeChapter3Answer 可在 Node 測試。

export const CHAPTER3_PROGRESS_KEY = 'bs_tutorial_ch3_v1';

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export const CHAPTER3_LESSONS = [
  {
    id: 'ch3-alleviation',
    title: '第三章 1：折抵進階——先鋪小怪再下大怪',
    body: `<p>費用折抵看的是<strong>場上同色卡的折抵符號</strong>：你場上每有 1 個符合顏色的符號，召喚同色卡就少付 1 點（上限看卡面右上的折抵數）。</p>
      <ul>
        <li>所以出牌順序很重要：<strong>先召喚便宜的同色精靈/據點鋪符號，再召喚貴的同色大怪</strong>，總花費更少。</li>
        <li>折抵只扣「費用」，精靈上場仍要放<strong>最低放置能量</strong>（Lv1 核心數），那部分不能折抵。</li>
        <li>據點通常便宜又留場，是很好的折抵來源；魔法用完就進棄牌，不提供折抵。</li>
      </ul>`,
    quiz: {
      question: '你有 6 點可用核心。手牌有費用 2 的紅色精靈（折抵符號 1、Lv1 需 1 核）與費用 5 的紅色大怪（折抵上限 2、Lv1 需 1 核），場上已有 1 個紅色符號。先打小精靈再打大怪，總共要付幾點？',
      choices: ['6 點（剛好付得起）', '7 點（付不起）', '5 點', '8 點'],
      answer: 0,
      explain: '小精靈：費用 2－折抵 1＝1，＋最低能量 1＝2 點。場上符號變 2 個，大怪：費用 5－折抵 2＝3，＋最低能量 1＝4 點。合計 6 點剛好。若先打大怪：5－1＋1＝5，再打小精靈 2－2＋1＝1，也是 6 點——但先鋪小怪的場面更穩、還多一隻能攻擊/攔截。',
    },
  },
  {
    id: 'ch3-curve',
    title: '第三章 2：費用曲線——40 張怎麼配',
    body: `<p>組牌最常見的死法是「全是大怪，前三回合沒事做」或「全是小怪，後期沒打點」。實用起點（40 張）：</p>
      <ul>
        <li><strong>費用 0–2：約 12–16 張</strong>——開局鋪場與折抵來源，確保前兩回合有牌打。</li>
        <li><strong>費用 3–4：約 12–16 張</strong>——中堅戰力，BP 與效果的主力帶。</li>
        <li><strong>費用 5 以上：約 6–10 張</strong>——終結者，靠折抵在中後期登場。</li>
        <li>魔法/爆發約 4–8 張（Flash 留核心翻盤、爆發埋伏），據點 3–6 張穩定折抵。</li>
      </ul>
      <p>組牌頁的「費用曲線」與牌組分析會即時標示曲線與折抵檢查；新功能「🤖 AI 模擬 20 場」可一鍵估勝率，改完牌組跑一次比較。</p>`,
    quiz: {
      question: '你的牌組費用 5 以上有 18 張、費用 2 以下只有 4 張。最可能發生什麼問題？',
      choices: ['後期火力不足', '前幾回合常常沒牌可打、折抵也鋪不起來', '魔法太多', '符號太多打太快'],
      answer: 1,
      explain: '低費太少＝開局空轉、場上沒符號，大怪也折抵不了只能硬付全額。把部分高費換成低費同色精靈/據點，曲線會順很多。',
    },
  },
  {
    id: 'ch3-color-family',
    title: '第三章 3：顏色、系統與同名限制',
    body: `<ul>
        <li><strong>主色集中</strong>：折抵只認同色，雙色以上會互相卡費用；新手先組單色，混色要確保每色都有低費鋪場。</li>
        <li><strong>系統（family）</strong>：許多效果指定系統（如「紅雲」），同系統卡互相加成；組牌頁分析會顯示系統分布。</li>
        <li><strong>同名上限</strong>：同一張卡最多放規定張數（多數 3 張，禁限卡表另有規定），組牌頁會即時檢查合法性。</li>
        <li><strong>契約卡</strong>：指定後開局公開抽出（手牌一樣 4 張），等於保證起手有核心引擎，永恆賽預組都這樣設計。</li>
      </ul>`,
    quiz: {
      question: '為什麼新手牌組建議先組單色？',
      choices: ['單色比較帥', '折抵只認同色，混色容易互相卡費用、鋪不出符號', '規則禁止混色', '單色卡比較便宜'],
      answer: 1,
      explain: '折抵符號只幫同色卡減費。混色時手牌顏色對不上場上符號，費用全額付、節奏崩壞。先單色練順，再考慮有明確理由的混色。',
    },
  },
  {
    id: 'ch3-ranked',
    title: '第三章 4：排名賽與賽季怎麼運作',
    body: `<ul>
        <li><strong>隨機配對＝排名賽</strong>：依你的段位分優先配接近的對手，等待越久配對範圍越寬。</li>
        <li><strong>段位分</strong>：贏加分、輸扣分（青銅→白銀→黃金→白金→鑽石→大師），存在本機並隨同步碼雲端備份。</li>
        <li><strong>每月賽季</strong>：記錄當月最高段位，跨月結算榮譽徽章/稱號（純榮譽，不影響對局）；段位分本身不重置。</li>
        <li><strong>每日挑戰</strong>：每天固定種子一場 AI 對局，第一場計連勝；與成就徽章一起在戰績頁追蹤。</li>
        <li>私人房號房與觀戰不計段位；投降算敗場，斷線有重連寬限。</li>
      </ul>`,
    quiz: {
      question: '關於賽季結算，下列何者正確？',
      choices: ['跨月段位分歸零重打', '依當月最高段位發榮譽徽章，段位分不重置', '只有大師才有獎勵', '賽季獎勵會給對局用的核心'],
      answer: 1,
      explain: '賽季只結算榮譽（徽章/稱號），段位分累計不重置，換裝置用同步碼還原後賽季峰值也會跟著回來。',
    },
  },
  {
    id: 'ch3-simulate',
    title: '第三章 5：用模擬與戰績改牌組',
    body: `<ul>
        <li>組牌頁按「<strong>🤖 AI 模擬 20 場估勝率</strong>」：AI 用你的牌組輪替打同賽制預組、先後攻交替，回報總勝率與對各預組戰績。</li>
        <li>它是<strong>相對比較工具</strong>：改牌前後各跑一次，看勝率與平均回合變化；AI 操作不等於真人，數字僅供參考。</li>
        <li>「📊 戰績」頁有真人對局的勝率、顏色/先後攻分析與重播；模擬估計＋真人戰績一起看，改牌才有依據。</li>
        <li>改牌原則：一次改一件事（例如只調曲線），跑模擬確認，再打真人驗證。</li>
      </ul>`,
    quiz: {
      question: '模擬 20 場勝率 70%，代表什麼？',
      choices: ['真人排名賽一定贏 70%', 'AI 用這副牌打預組的估計，適合改牌前後相對比較', '牌組已經完美不用改', '對手預組太弱要檢舉'],
      answer: 1,
      explain: '模擬是 AI 對 AI、對手是預組，勝率是估計值。它的價值在「改 A 版 vs B 版誰比較好」，不是真人勝率保證。',
    },
  },
];

export function loadChapter3Progress(storage = defaultStorage()) {
  if (!storage) return [];
  try {
    const parsed = JSON.parse(storage.getItem(CHAPTER3_PROGRESS_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    const valid = new Set(CHAPTER3_LESSONS.map((l) => l.id));
    return parsed.filter((id) => valid.has(id));
  } catch {
    return [];
  }
}

export function markChapter3LessonDone(id, storage = defaultStorage()) {
  const done = loadChapter3Progress(storage);
  if (!done.includes(id)) done.push(id);
  try {
    storage?.setItem(CHAPTER3_PROGRESS_KEY, JSON.stringify(done));
  } catch { /* 存不下只影響進度顯示 */ }
  return done;
}

/** 批改一課的答案：回傳 { correct, explain }；未知課/選項回 correct:false。 */
export function gradeChapter3Answer(lessonId, choiceIndex) {
  const lesson = CHAPTER3_LESSONS.find((l) => l.id === lessonId);
  if (!lesson) return { correct: false, explain: '找不到這一課。' };
  return { correct: choiceIndex === lesson.quiz.answer, explain: lesson.quiz.explain };
}

/** 開啟第三章 overlay（瀏覽器用；講解→測驗→解說，答對記進度）。 */
export function openTutorialChapter3({ onDone = null } = {}) {
  if (typeof document === 'undefined') return;
  document.querySelector('.tut-overlay')?.remove();
  const overlay = document.createElement('div');
  overlay.className = 'tut-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', '進階教學第三章');
  let page = 0;
  let answered = null; // { correct, explain } | null
  const close = () => { overlay.remove(); onDone?.(); };
  const render = () => {
    const lesson = CHAPTER3_LESSONS[page];
    const done = loadChapter3Progress();
    overlay.innerHTML = `
      <div class="tut-box">
        <div class="tut-head"><strong>${lesson.title}</strong>
          <span class="hint-small">${page + 1}/${CHAPTER3_LESSONS.length}・已完成 ${done.length}/${CHAPTER3_LESSONS.length}</span></div>
        <div class="tut-body">${lesson.body}
          <p><strong>小測驗：</strong>${lesson.quiz.question}</p>
          <div class="tut-choices">${lesson.quiz.choices.map((c, i) =>
            `<button type="button" class="tut-choice" data-choice="${i}" ${answered?.correct ? 'disabled' : ''}>${c}</button>`).join('')}</div>
          ${answered ? `<p class="${answered.correct ? 'tut-correct' : 'tut-wrong'}">${answered.correct ? '✅ 答對了！' : '❌ 再想想——'}${answered.explain}</p>` : ''}
        </div>
        <div class="tut-foot">
          <button type="button" class="tut-skip">關閉</button>
          <button type="button" class="tut-prev" ${page === 0 ? 'disabled' : ''}>上一課</button>
          <button type="button" class="tut-next">${page === CHAPTER3_LESSONS.length - 1 ? '完成' : '下一課'}</button>
        </div>
      </div>`;
    overlay.querySelector('.tut-skip').onclick = close;
    overlay.querySelector('.tut-prev').onclick = () => { page--; answered = null; render(); };
    overlay.querySelector('.tut-next').onclick = () => {
      if (page === CHAPTER3_LESSONS.length - 1) return close();
      page++; answered = null; render();
    };
    overlay.querySelectorAll('.tut-choice').forEach((btn) => {
      btn.onclick = () => {
        answered = gradeChapter3Answer(lesson.id, Number(btn.dataset.choice));
        if (answered.correct) markChapter3LessonDone(lesson.id);
        render();
      };
    });
  };
  document.body.appendChild(overlay);
  render();
}
