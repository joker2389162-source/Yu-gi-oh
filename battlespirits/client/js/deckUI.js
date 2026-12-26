import { groupStarters, starterCatalogNo } from './starterCatalog.js'; // 批次35：預組依來源分組
import { savedOrDefaultServerUrl } from './serverUrl.js';
import { validateDeck, FORMATS } from '../../shared/engine/format.js';
import { analyzeDeck, TYPE_LABELS } from '../../shared/engine/deckAnalysis.js';
import { generateSyncCode, validateSyncCode, uploadAccount, downloadAccount } from './deckSyncClient.js';
import { exportProfilePayload, mergeRemoteProfile } from './profile.js';
import { friendlyDeckImportError } from '../../shared/engine/deckCode.js';
import { cardArtHtml, openCardZoom, attachLongPress } from './cardView.js';
import { recommendDecks } from './deckRecommend.js';
import { buildAllTemplateDecks, templateDeckListText } from './deckTemplates.js';
import { loadMatchRecords, computeMatchStats } from './matchRecords.js';
import { colorLabel, loadAccessibility } from './accessibility.js';
import { runDeckSimulation, simSummaryText, DECK_SIM_GAMES, runDeckSimMatrix, simMatrixText, buildSimMatrixLayout } from './deckSim.js';
import { encodeDeckQr, qrSvgString, decodeDeckQrText, classifyQrText, sortedCardPoolIds, isQrScanSupported, scanQrWithCamera } from './qrShare.js';
import {
  moveDeckEntry, moveDeckEntryById, computeCostCurve,
  parseCustomBanlist, formatCustomBanlist, loadCustomBanlist, saveCustomBanlist,
  checkDeckLegality,
} from './deckEditorPlus.js';
import { suggestDeckFixes, applyDeckFixes, requiredDeckFixes } from './deckFix.js';
import { playSound } from './sound.js';
import { deckCopyLimitState } from './batch52Ux.js'; // 批次52 同名上限即時提示
import { deckShareGuide } from './batch57Ux.js'; // 批次57 分享/匯入引導
import { cloudSyncGuide } from './batch64Ux.js'; // 批次64 雲端同步引導
import { crossDeviceSyncGuide, deviceLabel } from './batch65Ux.js'; // 批次65 跨裝置同步提示
import { deckHealthGuide } from './batch68Ux.js'; // 批次68 健檢優先順序引導
const escHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

export function initDeckTab({ db, deckStore, startersData, setEditingDeckId, getEditingDeckId, cardsUIRef }) {
  const root = document.getElementById('tab-deck');
  root.innerHTML = `
    <p class="deck-flow" aria-label="構築流程">🗂️ 構築：左邊選／複製預組 → 右邊編輯（卡池篩選多選在「🔍 卡片資料庫」，中文名可搜）→ 健檢合法後到「⚔️ 對戰」開打</p>
    <div class="deck-layout">
      <div class="deck-list-panel">
        <h3>我的卡組</h3>
        <div id="deck-list"></div>
        <div class="new-deck-form">
          <input id="new-deck-name" type="text" placeholder="新卡組名稱" maxlength="100" />
          <select id="new-deck-format">
            ${Object.values(FORMATS).map((f) => `<option value="${f.id}">${f.label}</option>`).join('')}
          </select>
          <button id="new-deck-btn">＋ 新增空白卡組</button>
        </div>
        <div class="deck-backup">
          <h4>牌組代碼／備份</h4>
          <p class="hint-small deck-share-guide">${escHtml(deckShareGuide({ deckCount: deckStore.all().length, qrSupported: isQrScanSupported(), poolComplete: db.isComplete() }))}</p>
          <button id="deck-import-code-btn">匯入牌組代碼</button>
          <button id="deck-scan-qr-btn" type="button">📷 掃描 QR 匯入牌組</button>
          <button id="deck-export-all-btn">匯出全部牌組（檔案）</button>
          <label class="deck-import-file">匯入備份檔 <input id="deck-import-file" type="file" accept=".json" /></label>
        </div>
        <div class="deck-sync">
          <h4>牌組與戰績雲端同步</h4>
          <p class="deck-sync-warn">⚠️ 同步碼等同密碼，不要分享給任何人（拿到的人能讀寫你的全部牌組、暱稱與戰績）。伺服器重啟或部署平台清理可能遺失雲端資料，同步不是備份——請保留同步碼，並定期用上方「匯出全部牌組」留檔案備份。合併規則：本機獨有的牌組/戰績不會被刪、同副牌組以最後修改較新者為準、牌組刪除會同步到其他裝置；戰績、每日挑戰與牌組版本歷史聯集合併、不覆蓋較新紀錄。換裝置輸入同一組同步碼按「下載合併」即可還原牌組、暱稱、戰績、每日連勝與牌組版本歷史。</p>
          <input id="deck-sync-code" type="password" placeholder="同步碼（至少 12 字元，區分大小寫）" autocomplete="off" maxlength="128" />
          <div class="deck-sync-row">
            <button id="deck-sync-generate-btn">產生同步碼</button>
            <label class="deck-sync-check"><input id="deck-sync-show" type="checkbox" /> 顯示同步碼</label>
          </div>
          <label class="deck-sync-check"><input id="deck-sync-remember" type="checkbox" /> 在這台裝置記住同步碼（存在瀏覽器 localStorage，共用裝置請勿勾選）</label>
          <div class="deck-sync-row">
            <button id="deck-sync-upload-btn">⬆ 上傳同步</button>
            <button id="deck-sync-download-btn">⬇ 下載合併</button>
          </div>
          <p class="hint-small cloud-sync-guide" id="deck-cloud-sync-guide" role="status" aria-live="polite">${escHtml(cloudSyncGuide({}))}</p>
          <p class="deck-sync-server" id="deck-sync-server"></p>
          <p class="deck-sync-status" id="deck-sync-status" aria-live="polite"></p>
        </div>
        <div class="starter-import">
          <h4>從現行預組匯入</h4>
          <select id="starter-select">
            ${groupStarters(startersData.starters)
              .map((g) => `<optgroup label="${escHtml(g.label)}（${g.list.length} 副）">${g.list.map((s) => `<option value="${s.id}">[${escHtml(starterCatalogNo(s, startersData.starters))}] ${escHtml(s.name)}</option>`).join('')}</optgroup>`).join('')}
          </select>
          <p class="hint-small eternal-wait-hint" id="starter-wait-hint"></p>
          <button id="starter-import-btn">複製為我的卡組</button>
        </div>
        <div class="deck-recommend" id="deck-recommend"></div>
        <div class="deck-templates" id="deck-templates"></div>
      </div>
      <div class="deck-editor-panel">
        <div id="deck-editor"></div>
      </div>
    </div>
  `;

  const listEl = root.querySelector('#deck-list');
  const editorEl = root.querySelector('#deck-editor');

  // 兩階段載入：永恆賽預組的卡不在精簡標準包裡，完整卡池載入完成前
  // 不能匯入（匯入了編輯器也顯示不出卡名/合法性）。提示等待並擋下，
  // 載入完成後 app.js 呼叫 renderEditor 會順便刷新這行提示。
  // 匯入時賽制跟著預組走：永恆預組複製出來自動是永恆賽（cloneFrom 複製 format）。
  function missingCardIds(deck) {
    if (!deck) return [];
    const missing = new Set();
    for (const e of deck.main || []) if (!db.hasCard(e.id)) missing.add(e.id);
    if (deck.contractCardId && !db.hasCard(deck.contractCardId)) missing.add(deck.contractCardId);
    return [...missing];
  }
  function selectedStarter() {
    return startersData.starters.find((s) => s.id === root.querySelector('#starter-select').value);
  }
  function refreshStarterHint() {
    const hintEl = root.querySelector('#starter-wait-hint');
    if (!hintEl) return;
    const starter = selectedStarter();
    const missing = missingCardIds(starter);
    hintEl.textContent = missing.length
      ? `⏳ 「${starter.name}」需要完整卡池（永恆賽全卡池），目前背景載入中（尚缺 ${missing.length} 種卡），載入完成後即可匯入；標準賽/示範預組可先匯入。`
      : starter?.group === 'eternal'
        ? '永恆賽預組：匯入後自動設為永恆賽，含契約卡/Brave/爆發/煌臨等進階機制。'
        : '';
  }

  function renderList() {
    listEl.innerHTML = '';
    for (const deck of deckStore.all()) {
      const item = document.createElement('div');
      item.className = 'deck-list-item' + (getEditingDeckId() === deck.id ? ' active' : '');
      const total = deck.main.reduce((s, e) => s + e.qty, 0);
      item.innerHTML = `<span>${escHtml(deck.name)}（${FORMATS[deck.format]?.label || deck.format}・${total}張）</span>`;
      item.onclick = () => {
        setEditingDeckId(deck.id);
        renderList();
        renderEditor();
        cardsUIRef.render();
      };
      const delBtn = document.createElement('button');
      delBtn.textContent = '刪除';
      delBtn.className = 'danger-small';
      delBtn.onclick = (e) => {
        e.stopPropagation();
        if (!confirm(`確定刪除「${deck.name}」？`)) return;
        deckStore.remove(deck.id);
        if (getEditingDeckId() === deck.id) setEditingDeckId(null);
        renderList();
        renderEditor();
        cardsUIRef.render();
      };
      const exportBtn = document.createElement('button');
      exportBtn.textContent = '複製代碼';
      exportBtn.onclick = async (e) => {
        e.stopPropagation();
        const code = deckStore.exportCode(deck.id);
        try {
          await navigator.clipboard.writeText(code);
          alert('牌組代碼已複製，貼到另一台裝置匯入即可。');
        } catch {
          prompt('複製這串牌組代碼：', code);
        }
      };
      const qrBtn = document.createElement('button');
      qrBtn.textContent = 'QR';
      qrBtn.title = '顯示牌組 QR，朋友掃描即可匯入';
      qrBtn.onclick = (e) => { e.stopPropagation(); showDeckQr(deck); };
      item.appendChild(exportBtn);
      item.appendChild(qrBtn);
      item.appendChild(delBtn);
      listEl.appendChild(item);
    }
    if (deckStore.all().length === 0) listEl.innerHTML = '<p class="hint">尚未建立卡組。</p>';
  }

  // 牌組分析面板：費用曲線/顏色/系統/折抵來源/即時提示。
  // renderEditor 每次加減卡都會重畫，分析跟著即時更新。
  // 自訂禁用清單草稿（renderEditor 重畫時保留未儲存輸入）。
  let customBanlistDraft = null;

  // 匯入健檢自動修正（批次24）：匯入代碼/檔案/QR 後檢查新牌組，
  // 有問題就在編輯器上方列修正建議＋「一鍵套用修正」。pending 只記
  // deckId，建議清單每次 renderEditor 以當下構築重算（手動改牌後
  // 清單跟著更新、修好自動消失）。完整卡池未載入完且有未知卡時
  // 不判定（未知卡可能只是還沒載入，誤刪會毀牌組）。
  const pendingImportFixIds = new Set();
  let deckFixNotice = null; // { deckId, text }：套用/略過後顯示重新驗證結果

  function checkImportedDeck(deck) {
    if (!deck) return 0;
    if (!db.isComplete() && missingCardIds(deck).length) return 0;
    const required = requiredDeckFixes(suggestDeckFixes(deck, db, deck.format));
    if (required.length) pendingImportFixIds.add(deck.id);
    else pendingImportFixIds.delete(deck.id);
    return required.length;
  }

  function importFixPanelHtml(deck) {
    let html = '';
    if (deckFixNotice && deckFixNotice.deckId === deck.id) {
      html += `<div class="deck-status ok" aria-live="polite">${escHtml(deckFixNotice.text)}</div>`;
    }
    if (!pendingImportFixIds.has(deck.id)) return html;
    const fixes = suggestDeckFixes(deck, db, deck.format);
    const required = requiredDeckFixes(fixes);
    if (!required.length) {
      pendingImportFixIds.delete(deck.id);
      return html;
    }
    const optional = fixes.filter((f) => f.optional);
    html += `<div class="deck-status bad deck-fix-panel" aria-live="polite">
      <div>🩺 匯入健檢發現 ${required.length} 個可自動修正的問題：</div>
      ${required.map((f) => `<div class="err">・${escHtml(f.message)}</div>`).join('')}
      ${optional.map((f) => `<div class="warn">・（可選建議，不自動套用）${escHtml(f.message)}</div>`).join('')}
      <div class="deck-actions">
        <button id="deck-fix-apply-btn" type="button">🔧 一鍵套用修正</button>
        <button id="deck-fix-dismiss-btn" type="button">略過，自己改</button>
      </div>
    </div>`;
    return html;
  }

  function wireImportFixPanel(deck) {
    root.querySelector('#deck-fix-apply-btn')?.addEventListener('click', () => {
      const required = requiredDeckFixes(suggestDeckFixes(deck, db, deck.format));
      const fixed = applyDeckFixes(deck, required, db);
      deckStore.update(deck.id, {
        main: fixed.main, format: fixed.format, contractCardId: fixed.contractCardId,
      });
      pendingImportFixIds.delete(deck.id);
      const result = validateDeck(fixed, db);
      const total = fixed.main.reduce((n, e) => n + e.qty, 0);
      deckFixNotice = {
        deckId: deck.id,
        text: result.valid
          ? `🔧 已套用 ${required.length} 項修正，重新驗證：✅ 合法卡組（主卡組 ${total} 張）。`
          : `🔧 已套用 ${required.length} 項修正，重新驗證仍不合法（主卡組 ${total} 張）：${result.errors.join('；')}`,
      };
      playSound('fixApply');
      renderList();
      renderEditor();
      cardsUIRef.render();
    });
    root.querySelector('#deck-fix-dismiss-btn')?.addEventListener('click', () => {
      pendingImportFixIds.delete(deck.id);
      deckFixNotice = { deckId: deck.id, text: '已略過自動修正建議，可在下方編輯器手動調整。' };
      renderEditor();
    });
  }

  function analysisHtml(deck) {
    const a = analyzeDeck(deck, db);
    if (!a.total) return '';
    // 費用曲線即時預覽（批次17）：加減卡/排序後 renderEditor 重畫即更新；
    // 曲線數值由 deckEditorPlus.computeCostCurve 計算（可單元測試）。
    const curve = computeCostCurve(deck, (id) => (db.hasCard(id) ? db.getCard(id) : null));
    const bars = curve.buckets.map((b) => `
      <div class="curve-col" title="${b} 費：${curve.counts[b]} 張">
        <div class="curve-count">${curve.counts[b] || ''}</div>
        <div class="curve-bar" style="height:${Math.round((curve.counts[b] / curve.max) * 100)}%"></div>
        <div class="curve-label">${b}費</div>
      </div>`).join('');
    const colorLine = Object.entries(a.colors).sort((x, y) => y[1] - x[1])
      .map(([c, n]) => `${colorLabel(c, { colorblind: loadAccessibility().colorblind })} ${n}`).join('｜') || '無';
    const typeLine = Object.entries(a.types).sort((x, y) => y[1] - x[1])
      .map(([t, n]) => `${TYPE_LABELS[t] || t} ${n}`).join('｜');
    const familyLine = a.families.map((f) => `${escHtml(f.name)} ${f.count}`).join('｜') || '無';
    const allevLine = Object.entries(a.alleviation.demand)
      .map(([c, need]) => `${colorLabel(c, { colorblind: loadAccessibility().colorblind })}色：需折抵 ${need} 張／來源 ${a.alleviation.sources[c] || 0} 張`)
      .join('；') || '無折抵需求';
    const tipIcon = { bad: '🔴', warn: '🟡', info: '🔵', ok: '🟢' };
    return `<div class="deck-analysis" aria-live="polite">
      <div class="analysis-title">📈 牌組分析（即時更新・平均費用 ${curve.avgCost.toFixed(1)}・低費≤3 共 ${curve.lowCost} 張・高費≥6 共 ${curve.highCost} 張${curve.unknown ? `・${curve.unknown} 張卡尚未載入未計入曲線` : ''}）</div>
      <div class="curve-chart" role="img" aria-label="費用曲線：${curve.buckets.map((b) => `${b}費 ${curve.counts[b]} 張`).join('、')}">${bars}</div>
      <div class="analysis-line">顏色：${colorLine}</div>
      <div class="analysis-line">種類：${typeLine}</div>
      <div class="analysis-line">系統：${familyLine}</div>
      <div class="analysis-line">折抵：${allevLine}</div>
      <p class="hint-small batch68-guide" aria-live="polite">${escHtml(deckHealthGuide({ total: a.total, unknown: a.unknown, badCount: a.tips.filter((t) => t.level === 'bad').length, warnCount: a.tips.filter((t) => t.level === 'warn').length, infoCount: a.tips.filter((t) => t.level === 'info').length }))}</p>
      ${a.tips.map((t) => `<div class="analysis-tip tip-${t.level}">${tipIcon[t.level] || ''} ${escHtml(t.message)}</div>`).join('')}
      <div class="deck-health-share-row">
        <button id="deck-health-share-btn" type="button">🩺 下載健檢分享圖（PNG）</button>
        <span class="hint-small">健檢分數、費用曲線、顏色/種類分布與優缺點建議，一張圖分享給朋友幫看組牌。</span>
      </div>
    </div>`;
  }

  // 禁用/合法性檢查（批次17）：賽制合法性依本專案賽制資料（輪替＋
  // banlist.json，該表未經官方公告原文核對，不是官方即時禁限表）；
  // 自訂清單是玩家 house rule，兩者分開列示、不冒充官方。
  function legalityHtml(deck) {
    const custom = loadCustomBanlist();
    const check = checkDeckLegality(deck, {
      getCard: (id) => (db.hasCard(id) ? db.getCard(id) : null),
      isCardLegal: (id, format) => db.isCardLegal(id, format),
      maxCopiesFor: (id, format) => db.maxCopiesFor(id, format),
      customBanlist: custom,
    });
    const nameOf = (id) => {
      const c = db.hasCard(id) ? db.getCard(id) : null;
      return c ? `${c.nameZh || c.name}（${id}）` : id;
    };
    const list = (items) => items.map((v) => `<div class="err">・${escHtml(nameOf(v.cardId))}：${escHtml(v.reason)}</div>`).join('');
    const draft = customBanlistDraft ?? formatCustomBanlist(custom);
    return `<div class="deck-legality">
      <div class="analysis-title">🚫 禁用／合法性檢查</div>
      ${check.unknownIds.length ? `<div class="warn">⏳ ${check.unknownIds.length} 種卡尚未載入（完整卡池背景載入中），暫不判定合法性。</div>` : ''}
      ${check.formatViolations.length
        ? `<div>賽制合法性（依本專案賽制資料，非官方即時禁限表）：${list(check.formatViolations)}</div>`
        : '<div>✅ 賽制合法性：依本專案賽制資料（輪替範圍＋專案禁限表）無違規。注意專案禁限表未經官方公告原文核對，正式比賽請以官方最新公告為準。</div>'}
      ${check.copyViolations.length ? `<div>同名張數上限：${list(check.copyViolations)}</div>` : '<div>✅ 同名張數未超過上限。</div>'}
      ${custom.length
        ? (check.customViolations.length
          ? `<div>自訂禁用清單（house rule）：${list(check.customViolations)}</div>`
          : '<div>✅ 自訂禁用清單（house rule）無違規。</div>')
        : '<div class="hint-small">尚未設定自訂禁用清單（朋友間約定的 house rule 用，非官方清單）。</div>'}
      <label class="custom-banlist-label">自訂禁用／限制清單（一行一張：「卡號 上限」，0＝禁用、1/2＝限制張數；# 為註解）
        <textarea id="custom-banlist-input" rows="4" placeholder="BS01-001 0&#10;BS02-010 1">${escHtml(draft)}</textarea>
      </label>
      <div class="friends-row">
        <button type="button" id="custom-banlist-save">儲存自訂清單並檢查</button>
        <span class="hint-small" id="custom-banlist-status"></span>
      </div>
    </div>`;
  }

  function wireLegality(deck) {
    const input = root.querySelector('#custom-banlist-input');
    if (!input) return;
    input.addEventListener('input', () => { customBanlistDraft = input.value; });
    root.querySelector('#custom-banlist-save').onclick = () => {
      const { entries, errors } = parseCustomBanlist(input.value);
      saveCustomBanlist(entries);
      customBanlistDraft = null;
      renderEditor();
      const status = root.querySelector('#custom-banlist-status');
      if (status) {
        status.textContent = errors.length
          ? `已儲存 ${entries.length} 筆；${errors.length} 行格式錯誤已略過（第 ${errors.map((e) => e.line).join('、')} 行）。`
          : `已儲存 ${entries.length} 筆自訂清單。`;
      }
    };
  }

  // 牌組推薦（批次10）：依收藏牌組＋戰績勝率評分預組，給弱點與換牌方向。
  function renderRecommend() {
    const box = root.querySelector('#deck-recommend');
    if (!box) return;
    const { profile, recommendations, ownDeckAdvice } = recommendDecks({
      starters: startersData.starters,
      ownDecks: deckStore.all(),
      byDeck: computeMatchStats(loadMatchRecords()).byDeck,
      db,
      topN: 3,
    });
    const favText = profile.favoriteColors.length
      ? `你的收藏常用顏色：${profile.favoriteColors.slice(0, 3).map((c) => `${colorLabel(c.color, { colorblind: loadAccessibility().colorblind })}色`).join('、')}（共 ${profile.deckCount} 副自組牌組）`
      : '你還沒有自組牌組，先從下方推薦預組複製一副開始，之後會依你的收藏與勝率調整推薦。';
    const recHtml = recommendations.map((r, i) => `<div class="recommend-card">
      <div class="recommend-head"><strong>${i + 1}. ${escHtml(r.deck.name)}</strong><span class="recommend-score" title="依曲線健康度、收藏親和與你的勝率評分">推薦分 ${r.score}</span></div>
      <p class="hint-small">${r.reasons.map(escHtml).join(' ')}</p>
      <p class="hint-small">⚠️ 弱點：${r.weaknesses.map(escHtml).join(' ')}</p>
      <p class="hint-small">🔧 建議換入方向：${r.swaps.map(escHtml).join(' ')}</p>
      <button type="button" data-recommend-clone="${escHtml(r.deck.id)}" ${r.needsFullPool ? 'disabled title="完整卡池載入完成後才能複製"' : ''}>${r.needsFullPool ? '⏳ 等完整卡池載入' : '複製這副為我的卡組'}</button>
    </div>`).join('');
    const ownHtml = ownDeckAdvice ? `<div class="recommend-card recommend-card--own">
      <div class="recommend-head"><strong>你的「${escHtml(ownDeckAdvice.deck.name)}」調整建議</strong><span class="recommend-score">健康分 ${ownDeckAdvice.score}</span></div>
      <p class="hint-small">⚠️ 弱點：${ownDeckAdvice.weaknesses.map(escHtml).join(' ')}</p>
      <p class="hint-small">🔧 建議換入方向：${ownDeckAdvice.swaps.map(escHtml).join(' ')}</p>
    </div>` : '';
    box.innerHTML = `<h4>🎯 牌組推薦</h4>
      <p class="hint-small">${escHtml(favText)}</p>
      ${recHtml}${ownHtml}`;
    box.querySelectorAll('[data-recommend-clone]').forEach((btn) => {
      btn.onclick = () => {
        const starter = startersData.starters.find((x) => x.id === btn.dataset.recommendClone);
        if (!starter) return;
        if (missingCardIds(starter).length) {
          return alert(`⏳ 「${starter.name}」需要完整卡池，目前背景載入中，載入完成後即可複製。`);
        }
        const deck = deckStore.cloneFrom(starter, `${starter.name}（複製）`);
        setEditingDeckId(deck.id);
        renderList();
        renderEditor();
        cardsUIRef.render();
      };
    });
  }

  // 牌組範本庫（批次15）：六色範本在完整卡池載入後即時組裝，
  // validateDeck 驗證合法才開放一鍵匯入為我的卡組。
  let templateCache = null; // { key, builtList }：卡池不變就不重組（renderEditor 常呼叫）
  function renderTemplates() {
    const box = root.querySelector('#deck-templates');
    if (!box) return;
    const cacheKey = `${db.allCards().length}:${db.isComplete()}`;
    if (!templateCache || templateCache.key !== cacheKey) {
      templateCache = { key: cacheKey, builtList: buildAllTemplateDecks(db) };
    }
    const builtList = templateCache.builtList;
    const cards = builtList.map((built) => {
      const t = built.template;
      const validation = built.deck ? validateDeck(built.deck, db) : null;
      const canImport = built.ready && validation?.valid;
      const summaryLine = built.summary
        ? `平均費用 ${built.summary.avgCost.toFixed(1)}・精靈 ${built.summary.types.spirit || 0}／據點 ${built.summary.types.nexus || 0}／魔法 ${built.summary.types.magic || 0}・主系統 ${escHtml(built.summary.families[0]?.name || '')} ${built.summary.families[0]?.count || 0} 張`
        : '';
      return `<div class="recommend-card template-card">
        <div class="recommend-head"><strong>${escHtml(t.name)}</strong><span class="recommend-score">${escHtml(t.archetype)}・標準賽 40 張</span></div>
        <p class="hint-small">${escHtml(t.desc)}</p>
        <p class="hint-small">🗡️ 打法：${escHtml(t.playstyle)}</p>
        <p class="hint-small">⚠️ 弱點：${escHtml(t.weakness)}</p>
        ${summaryLine ? `<p class="hint-small">📈 ${summaryLine}</p>` : ''}
        ${built.deck ? `<details class="template-list"><summary>卡表預覽（${built.total} 張）</summary><pre>${escHtml(templateDeckListText(built, db))}</pre></details>` : ''}
        ${validation && !validation.valid ? `<p class="hint-small">❌ 範本目前不合法：${escHtml(validation.errors.join('；'))}</p>` : ''}
        <button type="button" data-template-import="${escHtml(t.id)}" ${canImport ? '' : 'disabled'}>
          ${canImport ? '⬇ 一鍵匯入為我的卡組' : `⏳ ${escHtml(built.reason || '範本尚未就緒')}`}
        </button>
      </div>`;
    }).join('');
    box.innerHTML = `<h4>📚 牌組範本庫（六色熱門構築）</h4>
      <p class="hint-small">範本依當期標準賽合法卡池即時組裝（主系統＋副系統、曲線配額），不是官方牌表；匯入後可在編輯器自由調整。完整卡池載入完成前範本不組裝，避免用到合法性未判定的卡。</p>
      ${cards}`;
    box.querySelectorAll('[data-template-import]').forEach((btn) => {
      btn.onclick = () => {
        const built = builtList.find((b) => b.template.id === btn.dataset.templateImport);
        if (!built?.deck) return;
        const validation = validateDeck(built.deck, db);
        if (!validation.valid) return alert('❌ 範本不合法：' + validation.errors.join('；'));
        const deck = deckStore.cloneFrom(built.deck, built.deck.name);
        setEditingDeckId(deck.id);
        renderList();
        renderEditor();
        cardsUIRef.render();
        alert(`✅ 已匯入「${deck.name}」為我的卡組，可在右側編輯或直接到對戰頁使用。`);
      };
    });
  }

  // 版本歷史（批次21，批次22 起隨同步碼 profile 備份、逐副聯集合併）：
  // 編輯自動存版（deckStore/deckHistory），列表顯示時間/張數摘要，
  // 可回復舊版（回復前 deckStore 先存一版現況）。details 收合，
  // 不佔編輯區版面。
  const HISTORY_REASON_LABELS = {
    create: '建立時', import: '匯入時', edit: '編輯前', 'before-restore': '回復前現況',
  };
  function historyHtml(deck) {
    const history = deckStore.history(deck.id);
    const fmtTime = (ms) => {
      const d = new Date(ms);
      const pad = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };
    const rows = history.map((h) => `<div class="deck-history-row">
        <span class="deck-history-meta">${fmtTime(h.savedAt)}・${escHtml(h.name || '（無名）')}・${FORMATS[h.format]?.label || escHtml(h.format)}・主卡組 ${h.total} 張（${h.kinds} 種）${h.contractCardId ? '・含契約卡指定' : ''}・${HISTORY_REASON_LABELS[h.reason] || '存版'}</span>
        <button type="button" class="deck-history-restore" data-saved-at="${h.savedAt}">回復此版</button>
      </div>`).join('');
    return `<details class="deck-history">
      <summary>🕘 版本歷史（${history.length} 版・自動存版）</summary>
      <p class="hint-small">改牌組時自動把「編輯前」的構築存成一版（連續編輯 1 分鐘內合併為編輯開始前的狀態，每副最多 20 版）。回復舊版前會先把目前的構築也存一版，回復錯了還能再回復回來。歷史會隨同步碼一起備份（多台裝置的版本聯集合併，換裝置還原牌組時歷史也一起回來）；刪除牌組會一併刪除這台裝置上的歷史。</p>
      ${rows || '<p class="hint-small">尚無版本紀錄；開始編輯後會自動存版。</p>'}
    </details>`;
  }
  function wireHistory(deck) {
    root.querySelectorAll('.deck-history-restore').forEach((btn) => {
      btn.addEventListener('click', () => {
        const savedAt = Number(btn.dataset.savedAt);
        if (!confirm('回復到這一版？目前的構築會先自動存成一版，之後還能再回復回來。')) return;
        const restored = deckStore.restoreVersion(deck.id, savedAt);
        if (!restored) return alert('找不到這一版（可能已被新版本擠掉），請重新整理列表。');
        renderList();
        renderEditor();
        cardsUIRef.render();
      });
    });
  }

  function renderEditor() {
    refreshStarterHint();
    renderRecommend();
    renderTemplates();
    const id = getEditingDeckId();
    if (!id) {
      editorEl.innerHTML = '<p class="hint">從左側選擇或建立一副卡組來編輯。</p>';
      return;
    }
    const deck = deckStore.get(id);
    if (!deck) {
      editorEl.innerHTML = '<p class="hint">找不到卡組。</p>';
      return;
    }
    const result = validateDeck(deck, db);
    const total = deck.main.reduce((s, e) => s + e.qty, 0);

    editorEl.innerHTML = `
      <div class="deck-editor-head">
        <input id="deck-name-input" type="text" maxlength="100" value="${escHtml(deck.name)}" />
        <select id="deck-format-input">
          ${Object.values(FORMATS).map((f) => `<option value="${f.id}" ${f.id === deck.format ? 'selected' : ''}>${f.label}</option>`).join('')}
        </select>
      </div>
      <div class="deck-summary-strip" role="status" aria-label="牌組摘要">${(() => { const a = analyzeDeck(deck, db); const types = Object.entries(a.types).sort((x, y) => y[1] - x[1]).map(([t, n]) => `${TYPE_LABELS[t] || t} ${n}`).join('・'); return `📋 ${escHtml(deck.name)}｜主卡組 ${total} 張${types ? `｜${types}` : ''}｜${result.valid ? '✅ 合法' : '❌ 不合法'}`; })()}</div>
      <p class="deck-desc">${FORMATS[deck.format]?.desc || ''}</p>
      ${missingCardIds(deck).length ? `<div class="deck-status waiting">⏳ 完整卡池背景載入中：這副牌組有 ${missingCardIds(deck).length} 種卡尚未載入，暫時顯示不出卡名、合法性也還不能判定；載入完成後會自動更新，不會缺卡開局。</div>` : ''}
      <div class="deck-status ${result.valid ? 'ok' : 'bad'}" role="status" aria-live="polite">
        ${result.valid ? `✅ 合法卡組（主卡組${total}張）` : `❌ 不合法（主卡組${total}張）`}
        ${result.errors.map((e) => `<div class="err">・${e}</div>`).join('')}
        ${result.warnings.map((w) => `<div class="warn">・${w}</div>`).join('')}
      </div>
      ${importFixPanelHtml(deck)}
      ${analysisHtml(deck)}
      ${legalityHtml(deck)}
      <div class="contract-slot">
        <strong>開局公開的契約卡（本身算在主卡組40張裡，只是洗牌前先抽出、開局改成「抽3張+公開這1張」）：</strong>
        ${deck.contractCardId
          ? (() => {
              try {
                const cc = db.getCard(deck.contractCardId);
                return `${cc.nameZh || cc.name}（${cc.id}） <button id="deck-clear-contract" class="danger-small">取消（改成正常洗進卡組）</button>`;
              } catch {
                return `未知卡片：${deck.contractCardId} <button id="deck-clear-contract" class="danger-small">取消</button>`;
              }
            })()
          : '（尚未指定，可選，到「卡片資料庫」分頁找契約卡點「設為開局公開的契約卡」；不指定的話契約卡就正常洗進卡組抽牌）'}
      </div>
      <div class="deck-actions">
        <button id="deck-export-btn">複製卡表文字</button>
        <button id="deck-share-image-btn" type="button">🖼️ 下載牌組分享圖（PNG）</button>
        <button id="deck-sim-btn" type="button">🤖 AI 模擬 ${DECK_SIM_GAMES} 場估勝率</button>
        <button id="deck-sim-matrix-btn" type="button">📊 批次模擬報告（對全部預組）</button>
      </div>
      <div id="deck-sim-result" class="deck-sim-result"></div>
      ${historyHtml(deck)}
      <div id="deck-card-list" class="deck-card-list"></div>
    `;

    wireLegality(deck);
    wireHistory(deck);
    wireImportFixPanel(deck);
    root.querySelector('#deck-clear-contract')?.addEventListener('click', () => {
      deckStore.update(deck.id, { contractCardId: null });
      renderEditor();
      cardsUIRef.render();
    });

    root.querySelector('#deck-name-input').onchange = (e) => {
      deckStore.update(deck.id, { name: e.target.value });
      renderList();
    };
    root.querySelector('#deck-format-input').onchange = (e) => {
      deckStore.update(deck.id, { format: e.target.value });
      renderEditor();
      renderList();
    };
    root.querySelector('#deck-export-btn').onclick = () => {
      const nameOf = (id) => { const c = db.hasCard(id) ? db.getCard(id) : null; return c ? (c.nameZh || c.name) : id; };
      const lines = deck.main.map((e) => `${e.qty}x ${nameOf(e.id)}（${e.id}）`);
      const contractLine = deck.contractCardId ? `契約卡：${nameOf(deck.contractCardId)}（${deck.contractCardId}）` : '';
      const text = [`${deck.name}`, contractLine, ...lines].filter(Boolean).join('\n');
      navigator.clipboard?.writeText(text);
      alert('已複製卡表文字到剪貼簿（若瀏覽器阻擋剪貼簿權限，請手動複製下方內容）：\n\n' + text);
    };

    root.querySelector('#deck-share-image-btn').onclick = async (e) => {
      if (!deck.main.length) return alert('牌組是空的，先加入卡片再產生分享圖。');
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = '🖼️ 產生分享圖中…';
      try {
        // 牌組名/中文名×張數/費用曲線＋卡圖縮圖（載不到卡圖自動改色塊）。
        // 動態載入：分享圖模組不進首屏模組圖，按下才抓（SW 已預快取）。
        const { downloadDeckShareImage } = await import('./deckShareImage.js');
        await downloadDeckShareImage(deck, db);
      } catch (err) {
        alert('分享圖產生失敗：' + err.message);
      } finally {
        btn.disabled = false;
        btn.textContent = '🖼️ 下載牌組分享圖（PNG）';
      }
    };

    // 健檢分享圖（批次20）：動態載入不進首屏（SW 預快取由整合批次補）。
    root.querySelector('#deck-health-share-btn')?.addEventListener('click', async (e) => {
      if (!deck.main.length) return alert('牌組是空的，先加入卡片再產生健檢圖。');
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = '🩺 產生健檢圖中…';
      try {
        const { downloadDeckHealthImage } = await import('./deckHealthShare.js');
        await downloadDeckHealthImage(deck, db);
      } catch (err) {
        alert('健檢圖產生失敗：' + err.message);
      } finally {
        btn.disabled = false;
        btn.textContent = '🩺 下載健檢分享圖（PNG）';
      }
    });

    // 批次模擬報告（批次23）：對全部同賽制正式預組逐一模擬，勝率矩陣表。
    root.querySelector('#deck-sim-matrix-btn').onclick = async (e) => {
      const box = root.querySelector('#deck-sim-result');
      if (!result.valid) { box.textContent = '❌ 牌組不合法，先修正上方錯誤再模擬。'; return; }
      if (missingCardIds(deck).length) { box.textContent = '⏳ 完整卡池背景載入中，載入完成再模擬。'; return; }
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        const matrix = await runDeckSimMatrix(deck, startersData.starters, db, {
          gamesPerOpponent: 4,
          onProgress: (done, total) => { box.textContent = `📊 批次模擬中… ${done}/${total} 場（對全部同賽制預組逐一對打、先後攻交替）`; },
        });
        const layout = buildSimMatrixLayout(matrix);
        const rowHtml = (r, bold = false) => `<tr${bold ? ' style="font-weight:700"' : ''}>
          <td class="stats-name">${escHtml(r.opponentName)}</td>
          <td>${escHtml(r.recordText)}</td>
          <td><span style="display:inline-block;vertical-align:middle;width:90px;height:10px;background:rgba(127,127,127,.25);border-radius:5px;overflow:hidden"><span style="display:block;height:100%;width:${Math.round(r.bar.ratio * 100)}%;background:${r.color}"></span></span> ${escHtml(r.winRateText)}</td>
          <td>${escHtml(r.grade)}</td><td>${escHtml(r.avgTurnsText)}</td></tr>`;
        box.innerHTML = `${escHtml(simMatrixText(matrix))}
          <div class="stats-table-wrap"><table class="stats-table">
          <thead><tr><th>對手預組</th><th>戰績</th><th>勝率</th><th>評級</th><th>平均回合</th></tr></thead>
          <tbody>${layout.rows.map((r) => rowHtml(r)).join('')}${rowHtml(layout.totalRow, true)}</tbody></table></div>
          <div class="hint-small">每副預組模擬 4 場（先後攻各半）。AI 對打估計、僅供組牌相對比較，不計入戰績/段位；場數少時勝率波動大。</div>`;
      } catch (err) {
        box.textContent = '批次模擬失敗：' + err.message;
      } finally {
        btn.disabled = false;
      }
    };

    root.querySelector('#deck-sim-btn').onclick = async (e) => {
      const box = root.querySelector('#deck-sim-result');
      if (!result.valid) { box.textContent = '❌ 牌組不合法，先修正上方錯誤再模擬。'; return; }
      if (missingCardIds(deck).length) { box.textContent = '⏳ 完整卡池背景載入中，載入完成再模擬。'; return; }
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        const { summary } = await runDeckSimulation(deck, startersData.starters, db, {
          onProgress: (done, total) => { box.textContent = `🤖 模擬中… ${done}/${total} 場（對手輪替同賽制預組、先後攻交替）`; },
        });
        const perOpp = Object.entries(summary.byOpponent)
          .map(([name, v]) => `${escHtml(name)} ${v.wins}/${v.games}`).join('｜');
        box.innerHTML = `${escHtml(simSummaryText(summary))}<div class="hint-small">對各預組：${perOpp}。AI 對打估計、僅供組牌相對比較，不計入戰績/段位。</div>`;
      } catch (err) {
        box.textContent = '模擬失敗：' + err.message;
      } finally {
        btn.disabled = false;
      }
    };

    const listBox = root.querySelector('#deck-card-list');
    // 拖放排序（批次17）：桌面 HTML5 drag 放到目標列即移動；觸控裝置
    // drag 不可靠，用每列 ↑/↓ 按鈕（同時是鍵盤可達的 fallback）。
    // 順序存在 deck.main 陣列順序，隨牌組同步/匯出一起保存。
    const reorder = (main) => {
      deckStore.update(deck.id, { main });
      renderEditor();
    };
    deck.main.forEach((entry, mainIndex) => {
      let card;
      try {
        card = db.getCard(entry.id);
      } catch {
        return;
      }
      const row = document.createElement('div');
      row.className = 'deck-card-row';
      row.draggable = true;
      row.dataset.mainIndex = String(mainIndex);
      row.dataset.cardId = entry.id;
      row.innerHTML = `
        <span class="dc-drag" title="拖曳排序（觸控請用 ↑ ↓ 按鈕）" aria-hidden="true">⠿</span>
        <span class="dc-thumb" title="點卡圖放大看效果">${cardArtHtml(card, { small: true, priority: 'low' })}</span>
        <span class="dc-name">${escHtml(card.nameZh || card.name)}</span>
        <span class="dc-meta">費${card.cost}${card.bp != null ? ` BP${card.bp}` : ''}</span>
        <span class="dc-qty">×${entry.qty}</span>
        <span class="dc-limit"></span>
      `;
      row.addEventListener('dragstart', (ev) => {
        ev.dataTransfer?.setData('text/plain', String(mainIndex));
        if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'move';
        row.classList.add('deck-card-row--dragging');
      });
      row.addEventListener('dragend', () => row.classList.remove('deck-card-row--dragging'));
      row.addEventListener('dragover', (ev) => {
        ev.preventDefault();
        if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
        row.classList.add('deck-card-row--drop-target');
      });
      row.addEventListener('dragleave', () => row.classList.remove('deck-card-row--drop-target'));
      row.addEventListener('drop', (ev) => {
        ev.preventDefault();
        row.classList.remove('deck-card-row--drop-target');
        const from = Number(ev.dataTransfer?.getData('text/plain'));
        if (Number.isInteger(from) && from !== mainIndex) {
          reorder(moveDeckEntry(deck.main, from, mainIndex));
        }
      });
      // 卡圖小圖/卡名：點一下或長按放大看效果（加減按鈕不受影響）
      const thumb = row.querySelector('.dc-thumb');
      const nameEl = row.querySelector('.dc-name');
      for (const el of [thumb, nameEl]) {
        el.addEventListener('click', () => openCardZoom(card));
        attachLongPress(el, () => openCardZoom(card));
      }
      // 批次52：同名上限即時判定（以卡名計、含禁限/不限張數卡），
      // 達上限先停用＋並標示，不等按下去才被合法性檢查報錯。
      const sameNameQty = deck.main.reduce((sum, e) => {
        try { return db.getCard(e.id).name === card.name ? sum + e.qty : sum; } catch { return sum; }
      }, 0);
      const exempt = card.deckLimitExempt === true
        || (typeof card.text === 'string' && card.text.includes('デッキに何枚でも'));
      let maxCopies = exempt ? Infinity : 3;
      if (!exempt) { try { maxCopies = db.maxCopiesFor(entry.id, deck.format); } catch { /* 預設3 */ } }
      const limitState = deckCopyLimitState({ sameNameQty, maxCopies });
      const limitEl = row.querySelector('.dc-limit');
      if (limitEl) { limitEl.textContent = limitState.text; limitEl.classList.toggle('dc-limit--full', limitState.atLimit); }
      const minus = document.createElement('button');
      minus.textContent = '－';
      minus.setAttribute('aria-label', `${card.nameZh || card.name} 減少一張`);
      minus.onclick = () => {
        deckStore.addCard(deck.id, entry.id, -1);
        renderEditor();
        renderList();
        cardsUIRef.render();
      };
      const plus = document.createElement('button');
      plus.textContent = '＋';
      plus.setAttribute('aria-label', `${card.nameZh || card.name} 增加一張`);
      plus.disabled = !limitState.canAdd;
      if (limitState.atLimit) plus.title = limitState.text;
      plus.onclick = () => {
        deckStore.addCard(deck.id, entry.id, 1);
        renderEditor();
        renderList();
        cardsUIRef.render();
      };
      const up = document.createElement('button');
      up.textContent = '↑';
      up.title = '上移';
      up.setAttribute('aria-label', `${card.nameZh || card.name} 上移`);
      up.disabled = mainIndex === 0;
      up.onclick = () => reorder(moveDeckEntryById(deck.main, entry.id, -1));
      const down = document.createElement('button');
      down.textContent = '↓';
      down.title = '下移';
      down.setAttribute('aria-label', `${card.nameZh || card.name} 下移`);
      down.disabled = mainIndex === deck.main.length - 1;
      down.onclick = () => reorder(moveDeckEntryById(deck.main, entry.id, 1));
      row.appendChild(up);
      row.appendChild(down);
      row.appendChild(minus);
      row.appendChild(plus);
      listBox.appendChild(row);
    });
    if (deck.main.length === 0) listBox.innerHTML = '<p class="hint">卡組是空的，到「卡片資料庫」分頁把卡片加進來。</p>';
    else {
      const hint = document.createElement('p');
      hint.className = 'hint-small';
      hint.textContent = '排序：拖曳卡列到目標位置，或用 ↑ ↓ 按鈕移動（觸控適用）；順序會隨牌組一起保存/同步。';
      listBox.prepend(hint);
    }
  }

  root.querySelector('#new-deck-btn').onclick = () => {
    const name = root.querySelector('#new-deck-name').value.trim() || '未命名卡組';
    const format = root.querySelector('#new-deck-format').value;
    const deck = deckStore.create(name, format);
    setEditingDeckId(deck.id);
    root.querySelector('#new-deck-name').value = '';
    renderList();
    renderEditor();
  };

  root.querySelector('#starter-select').onchange = refreshStarterHint;
  root.querySelector('#starter-import-btn').onclick = () => {
    const starter = selectedStarter();
    if (!starter) return;
    const missing = missingCardIds(starter);
    if (missing.length) {
      refreshStarterHint();
      return alert(`⏳ 「${starter.name}」需要完整卡池（永恆賽全卡池），目前背景載入中（尚缺 ${missing.length} 種卡），請稍候載入完成再匯入。`);
    }
    const deck = deckStore.cloneFrom(starter, `${starter.name}（複製）`);
    setEditingDeckId(deck.id);
    renderList();
    renderEditor();
  };


  // ---- 牌組 QR 分享（批次14）：卡池索引壓縮編碼，掃描需 BarcodeDetector ----
  function qrPoolIds() {
    return sortedCardPoolIds(db.allCards());
  }
  function qrOverlay(html) {
    document.getElementById('deck-qr-overlay')?.remove();
    const overlay = document.createElement('div');
    overlay.id = 'deck-qr-overlay';
    overlay.className = 'deck-qr-overlay';
    overlay.innerHTML = `<div class="deck-qr-card">${html}
      <button type="button" id="deck-qr-close">關閉</button></div>`;
    document.body.appendChild(overlay);
    overlay.querySelector('#deck-qr-close').onclick = () => overlay.remove();
    overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
    return overlay;
  }
  function showDeckQr(deck) {
    if (!deck.main.length) return alert('牌組是空的，先加入卡片再產生 QR。');
    if (!db.isComplete()) {
      return alert('⏳ QR 用完整卡池索引編碼，完整卡池還在背景載入中，請稍候載入完成再產生；或先用「複製代碼」分享。');
    }
    try {
      const qr = encodeDeckQr(deck, qrPoolIds());
      qrOverlay(`<h4>📱 「${escHtml(deck.name)}」QR 分享</h4>
        <div class="deck-qr-svg">${qrSvgString(qr, { scale: 6, title: deck.name })}</div>
        <p class="hint-small">請朋友在「卡組編輯」按「📷 掃描 QR 匯入牌組」掃這張（需完整卡池載入完成、且瀏覽器支援 BarcodeDetector，如 Android Chrome；iPhone Safari 請改用牌組代碼）。</p>
        <textarea readonly rows="3" class="deck-qr-text">${escHtml(qr.text)}</textarea>`);
    } catch (e) {
      alert('QR 產生失敗：' + e.message + '（可改用「複製代碼」分享）');
    }
  }
  function importScannedText(text) {
    const kind = classifyQrText(text);
    if (kind === 'deck-code') {
      const deck = deckStore.importCode(text.trim());
      const fixCount = checkImportedDeck(deck);
      setEditingDeckId(deck.id); renderList(); renderEditor();
      alert(`已匯入「${deck.name}」（掃到的是牌組代碼）。`
        + (fixCount ? `\n\n🩺 匯入健檢發現 ${fixCount} 個問題，已在編輯器上方列出修正建議，可按「一鍵套用修正」。` : ''));
      return;
    }
    if (kind !== 'deck-qr') throw new Error('掃到的不是本遊戲的牌組 QR／代碼，請確認對方顯示的是牌組 QR。');
    if (!db.isComplete()) throw new Error('完整卡池還在背景載入中，QR 索引需要完整卡池才能還原，請稍候載入完成再掃。');
    const parsed = decodeDeckQrText(text.trim(), qrPoolIds());
    const deck = deckStore.importParsed(parsed);
    const fixCount = checkImportedDeck(deck);
    setEditingDeckId(deck.id); renderList(); renderEditor();
    alert(`已匯入「${deck.name}」（${deck.main.reduce((n, e) => n + e.qty, 0)} 張）。`
      + (fixCount ? `\n\n🩺 匯入健檢發現 ${fixCount} 個問題，已在編輯器上方列出修正建議，可按「一鍵套用修正」。` : ''));
  }

  root.querySelector('#deck-import-code-btn').onclick = () => {
    const code = prompt('貼上牌組代碼（BSDECK1. 開頭）：');
    if (!code) return;
    try {
      const deck = deckStore.importCode(code);
      const fixCount = checkImportedDeck(deck);
      setEditingDeckId(deck.id);
      renderList();
      renderEditor();
      // 代碼本身合法但卡號查不到：先匯入再白話提醒（可能是完整卡池還在
      // 背景載入，或代碼來自不同版本），不要整副擋下。
      const unknown = deck.main.filter((e) => !db.hasCard(e.id));
      alert(`已匯入「${deck.name}」。` + (fixCount
        ? `\n\n🩺 匯入健檢發現 ${fixCount} 個問題，已在編輯器上方列出修正建議，可按「一鍵套用修正」。`
        : '') + (unknown.length
        ? `\n\n⚠️ 其中 ${unknown.length} 種卡目前查不到（${unknown.slice(0, 5).map((e) => e.id).join('、')}${unknown.length > 5 ? '…' : ''}）：若完整卡池還在背景載入，等載入完成會自動顯示；若載入後仍查不到，可能是代碼來自不同版本，請向分享者確認。`
        : ''));
    } catch (e) {
      alert('匯入失敗：' + friendlyDeckImportError(e));
    }
  };


  root.querySelector('#deck-scan-qr-btn').onclick = () => {
    if (!isQrScanSupported()) {
      const code = prompt('此瀏覽器不支援相機掃描 QR（需 BarcodeDetector，如 Android Chrome；iPhone Safari 不支援）。\n可改貼上對方分享的 QR 文字（BSDECKQR1. 開頭）或牌組代碼（BSDECK1. 開頭）：');
      if (!code) return;
      try { importScannedText(code); } catch (e) { alert('匯入失敗：' + e.message); }
      return;
    }
    const overlay = qrOverlay(`<h4>📷 掃描牌組 QR</h4>
      <video id="deck-qr-video" class="deck-qr-video" playsinline muted></video>
      <p class="hint-small" id="deck-qr-scan-status">把鏡頭對準對方的牌組 QR…</p>`);
    const video = overlay.querySelector('#deck-qr-video');
    const status = overlay.querySelector('#deck-qr-scan-status');
    let stop = null;
    const closeBtn = overlay.querySelector('#deck-qr-close');
    const origClose = closeBtn.onclick;
    closeBtn.onclick = () => { stop?.(); origClose(); };
    stop = scanQrWithCamera(video, {
      onResult: (text) => {
        overlay.remove();
        try { importScannedText(text); } catch (e) { alert('匯入失敗：' + e.message); }
      },
      onError: (err) => {
        status.textContent = '相機掃描失敗：' + err.message + ' 可關閉後改用「匯入牌組代碼」貼上代碼。';
      },
    });
  };

  root.querySelector('#deck-export-all-btn').onclick = () => {
    const blob = new Blob([deckStore.exportAllJson()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'battle-spirits-decks.json';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  root.querySelector('#deck-import-file').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const beforeIds = new Set(deckStore.all().map((d) => d.id));
      const added = deckStore.importAllJson(await file.text());
      const newDecks = deckStore.all().filter((d) => !beforeIds.has(d.id));
      let fixDeckCount = 0;
      let firstFixDeck = null;
      for (const d of newDecks) {
        if (checkImportedDeck(d)) {
          fixDeckCount++;
          if (!firstFixDeck) firstFixDeck = d;
        }
      }
      if (firstFixDeck) setEditingDeckId(firstFixDeck.id);
      renderList();
      renderEditor();
      alert(`已匯入 ${added} 副牌組。` + (fixDeckCount
        ? `\n\n🩺 其中 ${fixDeckCount} 副匯入健檢有問題，已切換到第一副並在編輯器上方列出修正建議，可按「一鍵套用修正」；其餘副在左側點選後也會顯示各自的修正面板。`
        : ''));
    } catch (err) {
      alert('匯入失敗：這不是有效的牌組備份檔。請選擇先前用「匯出全部牌組（檔案）」下載的 .json 檔；若你拿到的是 BSDECK1. 開頭的牌組代碼，請改用上方「匯入牌組代碼」。');
    }
    e.target.value = '';
  };

  // ---- 牌組雲端同步 ----
  // 伺服器位址沿用線上對戰的 bs_server_url（在對戰頁修改），這裡只顯示不另設。
  const syncCodeInput = root.querySelector('#deck-sync-code');
  const syncRemember = root.querySelector('#deck-sync-remember');
  const syncStatus = root.querySelector('#deck-sync-status');
  const syncButtons = ['#deck-sync-generate-btn', '#deck-sync-upload-btn', '#deck-sync-download-btn']
    .map((sel) => root.querySelector(sel));
  const serverUrl = () => savedOrDefaultServerUrl();
  root.querySelector('#deck-sync-server').textContent =
    `同步伺服器：${serverUrl()}（沿用線上對戰位址，在對戰頁修改）`;

  const syncGuideEl = root.querySelector('#deck-cloud-sync-guide');
  const updateSyncGuide = (state = 'idle', persisted = null) => {
    let last = null;
    try { last = JSON.parse(localStorage.getItem('bs_deck_sync_last') || 'null'); } catch { /* ignore */ }
    if (syncGuideEl) syncGuideEl.textContent = cloudSyncGuide({
      hasCode: !!syncCodeInput.value.trim(), remembered: !!syncRemember.checked,
      state, lastSyncAt: last?.at || 0, now: Date.now(), persisted,
    }) + ' ' + crossDeviceSyncGuide({
      hasCode: !!syncCodeInput.value.trim(), lastSyncAt: last?.at || 0,
      lastAction: last?.action || '', lastDevice: last?.device || '',
      thisDevice: deviceLabel(navigator.userAgent), now: Date.now(),
    });
  };
  const rememberedCode = localStorage.getItem('bs_deck_sync_code');
  if (rememberedCode) {
    syncCodeInput.value = rememberedCode;
    syncRemember.checked = true;
  }
  try {
    const last = JSON.parse(localStorage.getItem('bs_deck_sync_last') || 'null');
    if (last?.at) {
      syncStatus.textContent = `上次同步：${new Date(last.at).toLocaleString()}（${last.action === 'upload' ? '上傳' : '下載'}，共 ${last.total} 副）`;
    }
  } catch { /* 壞資料忽略 */ }
  updateSyncGuide();

  root.querySelector('#deck-sync-show').onchange = (e) => {
    syncCodeInput.type = e.target.checked ? 'text' : 'password';
  };
  syncRemember.onchange = () => {
    if (!syncRemember.checked) localStorage.removeItem('bs_deck_sync_code');
  };
  root.querySelector('#deck-sync-generate-btn').onclick = () => {
    syncCodeInput.value = generateSyncCode();
    syncCodeInput.type = 'text';
    root.querySelector('#deck-sync-show').checked = true;
    syncStatus.textContent = '已產生新同步碼，請抄下來保存（遺失無法找回，雲端牌組也取不回）。按「上傳同步」後，其他裝置輸入同一組碼即可下載。';
    updateSyncGuide();
  };

  async function runSync(action) {
    const code = syncCodeInput.value.trim();
    const codeError = validateSyncCode(code);
    if (codeError) {
      syncStatus.textContent = `❌ ${codeError}`;
      return;
    }
    syncButtons.forEach((b) => { b.disabled = true; });
    syncStatus.textContent = action === 'upload' ? '上傳同步中…' : '下載合併中…';
    updateSyncGuide(action === 'upload' ? 'uploading' : 'downloading');
    try {
      // 帳號同步：同一組同步碼同時備份牌組＋暱稱/戰績/每日挑戰（profile）。
      const result = action === 'upload'
        ? await uploadAccount(serverUrl(), code, {
          collection: deckStore.exportSyncPayload(),
          profile: exportProfilePayload(),
        })
        : await downloadAccount(serverUrl(), code);
      const stats = deckStore.mergeRemote(result.collection);
      const profileStats = mergeRemoteProfile(result.profile);
      const total = deckStore.all().length;
      renderList();
      renderEditor();
      cardsUIRef.render();
      if (syncRemember.checked) localStorage.setItem('bs_deck_sync_code', code);
      localStorage.setItem('bs_deck_sync_last', JSON.stringify({ at: Date.now(), action, total, device: deviceLabel(navigator.userAgent) }));
      const cloudEmpty = result.collection.decks.length === 0;
      const profileText = `戰績共 ${profileStats.recordsTotal} 場、每日挑戰 ${profileStats.dailyTotal} 天、好友 ${profileStats.friendsTotal ?? 0} 人`;
      let text = action === 'upload'
        ? `✅ 上傳完成：本機共 ${total} 副（雲端新增 ${stats.added}、更新 ${stats.updated}、刪除 ${stats.deleted}）；${profileText}已一併備份。`
        : cloudEmpty && profileStats.recordsTotal === 0
          ? '☁️ 雲端目前沒有牌組與戰績（同步碼打錯或尚未上傳時也會這樣顯示，無法區分）。本機資料未受影響。'
          : `✅ 下載合併完成：本機共 ${total} 副（新增 ${stats.added}、更新 ${stats.updated}、刪除 ${stats.deleted}，本機獨有牌組保留）；${profileText}（新增戰績 ${profileStats.recordsAdded} 場）。`;
      if (action === 'upload' && result.persisted === false) {
        text += ' ⚠️ 伺服器未能寫入檔案，目前只存在記憶體，伺服器重啟後會遺失，請保留檔案備份。';
      }
      syncStatus.textContent = `${text}（${new Date().toLocaleTimeString()}）`;
      updateSyncGuide('idle', action === 'upload' ? result.persisted : null);
    } catch (err) {
      syncStatus.textContent = `❌ ${action === 'upload' ? '上傳' : '下載'}失敗：${err.message}`;
      updateSyncGuide('error');
    } finally {
      syncButtons.forEach((b) => { b.disabled = false; });
    }
  }
  root.querySelector('#deck-sync-upload-btn').onclick = () => runSync('upload');
  root.querySelector('#deck-sync-download-btn').onclick = () => runSync('download');

  renderList();
  renderEditor();

  return { renderList, renderEditor };
}
