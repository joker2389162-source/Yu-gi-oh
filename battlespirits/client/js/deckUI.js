import { validateDeck, FORMATS } from '../../shared/engine/format.js';
const escHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

export function initDeckTab({ db, deckStore, startersData, setEditingDeckId, getEditingDeckId, cardsUIRef }) {
  const root = document.getElementById('tab-deck');
  root.innerHTML = `
    <div class="deck-layout">
      <div class="deck-list-panel">
        <h3>我的卡組</h3>
        <div id="deck-list"></div>
        <div class="new-deck-form">
          <input id="new-deck-name" type="text" placeholder="新卡組名稱" />
          <select id="new-deck-format">
            ${Object.values(FORMATS).map((f) => `<option value="${f.id}">${f.label}</option>`).join('')}
          </select>
          <button id="new-deck-btn">＋ 新增空白卡組</button>
        </div>
        <div class="deck-backup">
          <h4>牌組代碼／備份</h4>
          <button id="deck-import-code-btn">匯入牌組代碼</button>
          <button id="deck-export-all-btn">匯出全部牌組（檔案）</button>
          <label class="deck-import-file">匯入備份檔 <input id="deck-import-file" type="file" accept=".json" /></label>
        </div>
        <div class="starter-import">
          <h4>從現行預組匯入</h4>
          <select id="starter-select">
            ${[['標準賽真實卡預組', startersData.starters.filter((s) => s.group === 'standard')],
               ['示範教學預組', startersData.starters.filter((s) => s.group !== 'standard')]]
              .filter(([, list]) => list.length)
              .map(([label, list]) => `<optgroup label="${label}">${list.map((s) => `<option value="${s.id}">${escHtml(s.name)}</option>`).join('')}</optgroup>`).join('')}
          </select>
          <button id="starter-import-btn">複製為我的卡組</button>
        </div>
      </div>
      <div class="deck-editor-panel">
        <div id="deck-editor"></div>
      </div>
    </div>
  `;

  const listEl = root.querySelector('#deck-list');
  const editorEl = root.querySelector('#deck-editor');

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
      item.appendChild(exportBtn);
      item.appendChild(delBtn);
      listEl.appendChild(item);
    }
    if (deckStore.all().length === 0) listEl.innerHTML = '<p class="hint">尚未建立卡組。</p>';
  }

  function renderEditor() {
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
        <input id="deck-name-input" type="text" value="${escHtml(deck.name)}" />
        <select id="deck-format-input">
          ${Object.values(FORMATS).map((f) => `<option value="${f.id}" ${f.id === deck.format ? 'selected' : ''}>${f.label}</option>`).join('')}
        </select>
      </div>
      <p class="deck-desc">${FORMATS[deck.format]?.desc || ''}</p>
      <div class="deck-status ${result.valid ? 'ok' : 'bad'}">
        ${result.valid ? `✅ 合法卡組（主卡組${total}張）` : `❌ 不合法（主卡組${total}張）`}
        ${result.errors.map((e) => `<div class="err">・${e}</div>`).join('')}
        ${result.warnings.map((w) => `<div class="warn">・${w}</div>`).join('')}
      </div>
      <div class="contract-slot">
        <strong>開局公開的契約卡（本身算在主卡組40張裡，只是洗牌前先抽出、開局改成「抽3張+公開這1張」）：</strong>
        ${deck.contractCardId
          ? (() => {
              try {
                const cc = db.getCard(deck.contractCardId);
                return `${cc.name}（${cc.id}） <button id="deck-clear-contract" class="danger-small">取消（改成正常洗進卡組）</button>`;
              } catch {
                return `未知卡片：${deck.contractCardId} <button id="deck-clear-contract" class="danger-small">取消</button>`;
              }
            })()
          : '（尚未指定，可選，到「卡片資料庫」分頁找契約卡點「設為開局公開的契約卡」；不指定的話契約卡就正常洗進卡組抽牌）'}
      </div>
      <div class="deck-actions">
        <button id="deck-export-btn">複製卡表文字</button>
      </div>
      <div id="deck-card-list" class="deck-card-list"></div>
    `;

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
      const nameOf = (id) => (db.hasCard(id) ? db.getCard(id).name : id);
      const lines = deck.main.map((e) => `${e.qty}x ${nameOf(e.id)}（${e.id}）`);
      const contractLine = deck.contractCardId ? `契約卡：${nameOf(deck.contractCardId)}（${deck.contractCardId}）` : '';
      const text = [`${deck.name}`, contractLine, ...lines].filter(Boolean).join('\n');
      navigator.clipboard?.writeText(text);
      alert('已複製卡表文字到剪貼簿（若瀏覽器阻擋剪貼簿權限，請手動複製下方內容）：\n\n' + text);
    };

    const listBox = root.querySelector('#deck-card-list');
    for (const entry of deck.main) {
      let card;
      try {
        card = db.getCard(entry.id);
      } catch {
        continue;
      }
      const row = document.createElement('div');
      row.className = 'deck-card-row';
      row.innerHTML = `
        <span class="dc-name">${card.name}</span>
        <span class="dc-meta">費${card.cost}${card.bp != null ? ` BP${card.bp}` : ''}</span>
        <span class="dc-qty">${entry.qty}</span>
      `;
      const minus = document.createElement('button');
      minus.textContent = '－';
      minus.onclick = () => {
        deckStore.addCard(deck.id, entry.id, -1);
        renderEditor();
        renderList();
        cardsUIRef.render();
      };
      const plus = document.createElement('button');
      plus.textContent = '＋';
      plus.onclick = () => {
        deckStore.addCard(deck.id, entry.id, 1);
        renderEditor();
        renderList();
        cardsUIRef.render();
      };
      row.appendChild(minus);
      row.appendChild(plus);
      listBox.appendChild(row);
    }
    if (deck.main.length === 0) listBox.innerHTML = '<p class="hint">卡組是空的，到「卡片資料庫」分頁把卡片加進來。</p>';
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

  root.querySelector('#starter-import-btn').onclick = () => {
    const starterId = root.querySelector('#starter-select').value;
    const starter = startersData.starters.find((s) => s.id === starterId);
    const deck = deckStore.cloneFrom(starter, `${starter.name}（複製）`);
    setEditingDeckId(deck.id);
    renderList();
    renderEditor();
  };

  root.querySelector('#deck-import-code-btn').onclick = () => {
    const code = prompt('貼上牌組代碼（BSDECK1. 開頭）：');
    if (!code) return;
    try {
      const deck = deckStore.importCode(code);
      setEditingDeckId(deck.id);
      renderList();
      renderEditor();
      alert(`已匯入「${deck.name}」。`);
    } catch (e) {
      alert('匯入失敗：' + e.message);
    }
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
      const added = deckStore.importAllJson(await file.text());
      renderList();
      alert(`已匯入 ${added} 副牌組。`);
    } catch (err) {
      alert('匯入失敗：' + err.message);
    }
    e.target.value = '';
  };

  renderList();
  renderEditor();

  return { renderList, renderEditor };
}
