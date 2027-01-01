// 批次119（PixiJS B 路線階段1）：唯讀場地渲染層。
// 只畫場地狀態（精靈/據點卡圖、核心、Lv/BP、生命/儲備），互動仍走
// 既有 DOM（canvas pointer-events:none，DOM 卡位即點擊區，座標由量測
// DOM rect 對齊，直/橫式同一套）。PixiJS 由 CDN 延遲載入（開啟才抓
// 約 625KB、gzip 更小），載入/初始化/紋理任一失敗自動退回 DOM 場地，
// 遊戲照常可玩。卡圖走 wsrv.nl 代理（階段0驗證：官方圖無 CORS，
// 代理帶 ACAO:* 可作 WebGL 紋理），失敗 fallback 自製卡面。
export const PIXI_CDN_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pixi.js/8.2.6/pixi.min.js';
export const PIXI_TOGGLE_KEY = 'bs_pixi_field';
export const PIXI_LOAD_TIMEOUT_MS = 8000;

export function pixiProxyArtUrl(cardId, width = 384) {
  const id = String(cardId || '').trim();
  if (!/^[A-Za-z0-9-]+$/.test(id)) return null; // DEMO/異常 id 不走代理
  return `https://wsrv.nl/?url=www.battlespirits.com/images/cardlist/${id}.webp&w=${width}`;
}
// 預設開（使用者要感受流暢度），玩家可切回 DOM；儲存值 '0' 才關。
export function pixiEnabled(storage) {
  try { return storage?.getItem(PIXI_TOGGLE_KEY) !== '0'; } catch { return true; }
}
export function setPixiEnabled(storage, on) {
  try { storage?.setItem(PIXI_TOGGLE_KEY, on ? '1' : '0'); } catch { /* 隱私模式忽略 */ }
  return !!on;
}
// 批次123 P0 根因（2026-12-30 22:00 實測 v124 疲勞卡巨大化）：
// Sprite.width/height setter 是把 scale 設成 plan/紋理原尺寸
// （紋理 w=384），舊版 exhaustedFx 再 scale.set(0.72) 直接覆寫，
// 疲勞卡變成紋理原尺寸×0.72（約 276×387），比正常卡大 2–3 倍
// 重疊蓋鄰卡。疲勞縮放必須乘上既有 base scale，不能覆寫。
// 批次125：0.74 時橫置寬 h×0.74≈1.03w，擁擠時 slot pitch 被 flex
// 壓縮後仍重疊遮鄰卡（12-31 22:00 v126 實測）；降到 0.68
// （寬≈0.95w）留間隙，DOM 側同步 scale(.68)。
export const EXHAUSTED_SCALE = 0.68;
export function exhaustedScale(baseX, baseY, factor = EXHAUSTED_SCALE) {
  return { x: baseX * factor, y: baseY * factor };
}
// 批次124：Lv/BP 晶片與核心點一律直立排在卡面「視覺足跡」底部
// （舊版 marks 跟卡旋轉 90°，晶片變直式貼左緣難讀、核心點壓 Lv 字）。
// 疲勞足跡＝以卡中心為中心、寬 h×0.74、高 w×0.74 的橫框；直立足跡
// ＝卡本身。核心點放大（一般 r6.5、魂 r8.5）排在 Lv 行上方一列，
// 兩列不重疊；顆數多時間距自動收窄不溢出足跡。
// 批次126：疲勞視覺足跡（旋轉後 sprite 的實際外框）純函式，
// 繪製亮框與標示共用同一幾何，測試守門不重疊/不裁切。
export function exhaustedFootprint(plan) {
  const fw = plan.h * EXHAUSTED_SCALE, fh = plan.w * EXHAUSTED_SCALE;
  return { left: plan.w / 2 - fw / 2, top: plan.h / 2 - fh / 2,
    width: fw, height: fh, right: plan.w / 2 + fw / 2,
    bottom: plan.h / 2 + fh / 2 };
}
export function pixiMarkLayout(plan) {
  const w = plan.w, h = plan.h;
  const fp = plan.exhausted ? exhaustedFootprint(plan) : null;
  const fw = fp ? fp.width : w;
  const fh = fp ? fp.height : h;
  const left = w / 2 - fw / 2, top = h / 2 - fh / 2, bottom = top + fh;
  const pipCount = Math.max(1, plan.pips?.length || 0);
  const pipStep = Math.min(17, Math.max(11, (fw - 20) / pipCount));
  return {
    footprint: { left, top, width: fw, height: fh, bottom },
    lvX: left + 6, lvBottom: bottom - 3,
    pipX: left + 14, pipY: bottom - 34, pipStep,
    coreR: 6.5, soulR: 8.5,
  };
}
// 純函式：由量測 rect＋引擎實例產出繪製計畫（測試守門）。
export function planPixiCards(entries = []) {
  // 批次123：同一 uid 只畫一次（DOM 重複節點/殘影會畫出雙影像）
  const seenUid = new Set();
  return entries.filter((e) => e && e.rect && e.rect.width > 8 && e.rect.height > 8)
    .filter((e) => {
      const uid = e.inst?.uid ?? e.uid ?? null;
      if (uid == null) return true;
      if (seenUid.has(String(uid))) return false;
      seenUid.add(String(uid)); return true;
    })
    .map((e) => {
      const cores = Array.isArray(e.inst?.cores) ? e.inst.cores.length : 0;
      const soul = !!e.inst?.soulCore;
      // 批次121 P0：DOM 疲勞卡整卡 rotate(90deg) scale(.8)，量到的
      // rect 是橫向外框；舊版把直式卡圖塞進橫框再轉一次，壓成窄條。
      // 改用未變形的 layout 尺寸（直式）＋rect 中心定位，繪製時只
      // 旋轉一次、保持長寬比。召喚/攻擊動畫中的 rect 同理不採信尺寸。
      let w = e.layoutW > 8 ? e.layoutW : e.rect.width;
      let h = e.layoutH > 8 ? e.layoutH : e.rect.height;
      // 批次122：實測疲勞/攻擊卡時而巨大重疊、時而壓成細條——
      // layout 量測在 dense flex/動畫幀可能異常。夾住尺寸並強制
      // 卡片長寬比（63:88），異常量測不放大不壓扁。
      w = Math.min(Math.max(w, 36), 190);
      const ratio = h / w;
      // 批次126：比例偏離卡面 63:88 超過 3% 就校正，量測含
      // 名牌/徽章列時不再把卡圖壓扁或拉長（文字區變形發黑）。
      if (!(Math.abs(ratio - 88 / 63) < 0.045)) h = w * (88 / 63);
      h = Math.min(Math.max(h, 50), 266);
      return {
        uid: e.inst?.uid ?? e.uid ?? null,
        cardId: e.card?.id || e.inst?.cardId || null,
        name: e.card?.nameZh || e.card?.name || '',
        x: e.rect.x + e.rect.width / 2 - w / 2,
        y: e.rect.y + e.rect.height / 2 - h / 2, w, h,
        exhausted: !!e.inst?.exhausted, standby: !!e.inst?.standby,
        cores, soul, shinKaihou: !!e.inst?.shinKaihou,
        lv: Number.isFinite(Number(e.inst?.lv)) ? Number(e.inst.lv) : null,
        bp: Number.isFinite(Number(e.inst?.bp)) ? Number(e.inst.bp) : null,
        artUrl: pixiProxyArtUrl(e.card?.id || e.inst?.cardId),
        // 核心逐顆：一般核藍、魂核紅大顆，超過 8 顆顯示 +N
        pips: [
          ...(soul ? ['soul'] : []),
          ...Array.from({ length: Math.min(Math.max(cores - (soul ? 1 : 0), 0), 7) }, () => 'core'),
        ],
        pipOverflow: Math.max(cores - 8, 0),
      };
    });
}
export function planPixiZones(state, viewer = 0) {
  const p = state?.players || [];
  const zone = (pl) => pl ? {
    life: pl.life ?? 0, reserve: pl.reserve ?? 0,
    deck: pl.deckCount ?? pl.deck?.length ?? 0,
    trash: pl.trash?.length ?? 0, hand: pl.handCount ?? pl.hand?.length ?? 0,
  } : null;
  return { me: zone(p[viewer]), opp: zone(p[1 - viewer]) };
}
// 直/橫式縮放：canvas 內部解析度上限 2x，避免手機過熱/記憶體爆。
export function pixiResolution(devicePixelRatio) {
  const d = Number(devicePixelRatio) || 1;
  return Math.min(Math.max(d, 1), 2);
}

// ---- runtime（瀏覽器才跑；Node 測試只用上面的純函式）----
let app = null; let appPromise = null; let failed = false;
let syncToken = 0; const textureCache = new Map(); const texturePending = new Set();
let latestRedraw = null; // 批次120：紋理晚到時用最新一幀重繪（舊 closure 會 stale）
let lastAnimatedResyncKey = ''; // 批次121：同一批動畫只重同步一次，防迴圈

// 批次120 P0 根因：wsrv URL 無 .webp 副檔名結尾，Pixi Assets.load 以
// 副檔名判型失敗；改手動 Image(crossOrigin=anonymous)+Texture.from，
// 逾時/失敗重試一次，仍失敗回報讓上層自動退 DOM（不留佔位框）。
export function loadArtTexture(PIXI, url, ImageCtor = globalThis.Image, timeoutMs = 6000) {
  const attempt = () => new Promise((resolve, reject) => {
    const img = new ImageCtor();
    const timer = setTimeout(() => reject(new Error('art-timeout')), timeoutMs);
    img.crossOrigin = 'anonymous';
    img.onload = () => { clearTimeout(timer); try { resolve(PIXI.Texture.from(img)); } catch (e) { reject(e); } };
    img.onerror = () => { clearTimeout(timer); reject(new Error('art-load-error')); };
    img.src = url;
  });
  return attempt().catch(() => attempt());
}
export function pixiArtReady(plans, cache = textureCache) {
  return plans.every((pl) => !pl.artUrl || cache.get(pl.artUrl));
}

function loadPixiScript(doc, timeoutMs = PIXI_LOAD_TIMEOUT_MS) {
  if (globalThis.PIXI) return Promise.resolve(globalThis.PIXI);
  return new Promise((resolve, reject) => {
    const s = doc.createElement('script');
    const timer = setTimeout(() => { s.remove(); reject(new Error('pixi-load-timeout')); }, timeoutMs);
    s.src = PIXI_CDN_URL; s.async = true; s.crossOrigin = 'anonymous';
    s.onload = () => { clearTimeout(timer); globalThis.PIXI ? resolve(globalThis.PIXI) : reject(new Error('pixi-missing')); };
    s.onerror = () => { clearTimeout(timer); reject(new Error('pixi-load-error')); };
    doc.head.appendChild(s);
  });
}
async function ensureApp(battlefield) {
  if (failed) throw new Error('pixi-disabled-after-failure');
  if (app) return app;
  if (!appPromise) {
    appPromise = (async () => {
      const PIXI = await loadPixiScript(battlefield.ownerDocument);
      const a = new PIXI.Application();
      await a.init({
        width: Math.max(battlefield.clientWidth, 1),
        height: Math.max(battlefield.clientHeight, 1),
        backgroundAlpha: 0, antialias: true,
        resolution: pixiResolution(globalThis.devicePixelRatio),
        autoDensity: true,
      });
      a.canvas.className = 'pixi-field-canvas';
      a.canvas.setAttribute('aria-hidden', 'true');
      return a;
    })().catch((e) => { failed = true; appPromise = null; throw e; });
  }
  app = await appPromise;
  return app;
}
function drawFallbackFace(PIXI, plan) {
  const c = new PIXI.Container();
  const g = new PIXI.Graphics()
    .roundRect(0, 0, plan.w, plan.h, 6)
    .fill({ color: 0x1c2733 }).stroke({ color: 0xd8b25a, width: 2 });
  c.addChild(g);
  const t = new PIXI.Text({
    text: plan.name || plan.cardId || '?',
    style: { fontSize: Math.max(10, plan.w * 0.13), fill: 0xffffff, fontWeight: 'bold',
      wordWrap: true, wordWrapWidth: plan.w - 8, align: 'center' },
  });
  t.anchor.set(0.5, 0.5); t.position.set(plan.w / 2, plan.h / 2);
  c.addChild(t);
  return c;
}
function drawPlan(PIXI, a, plans, zones, size, onTextureReady) {
  a.stage.removeChildren().forEach((ch) => ch.destroy({ children: true }));
  for (const plan of plans) {
    const c = new PIXI.Container();
    c.position.set(plan.x, plan.y);
    if (plan.exhausted) {
      // 批次126：足跡亮框襯底，橫置卡整張外框清楚、不與
      // DOM 深色底混成黑半邊（框比足跡大 4px，不壓鄰卡）。
      const fp = exhaustedFootprint(plan);
      const plate = new PIXI.Graphics()
        .roundRect(fp.left - 2, fp.top - 2, fp.width + 4, fp.height + 4, 7)
        .fill({ color: 0xffffff, alpha: 0.12 })
        .stroke({ color: 0xd8b25a, width: 1.5, alpha: 0.8 });
      c.addChild(plate);
    }
    const tex = plan.artUrl ? textureCache.get(plan.artUrl) : null;
    // 批次121：疲勞只旋轉一次（plan 已是直式尺寸），縮放與 DOM
    // scale(.8) 一致、長寬比不變；fallback 卡面同樣整體旋轉。
    // 批次123：縮放乘上物件既有 base scale（Sprite 的 base 是
    // width/紋理尺寸，覆寫成 0.72 會巨大化；Container base=1 不受影響）
    const exhaustedFx = (obj) => {
      obj.position.set(plan.w / 2, plan.h / 2);
      obj.rotation = Math.PI / 2;
      const s = exhaustedScale(obj.scale.x, obj.scale.y);
      obj.scale.set(s.x, s.y); obj.alpha = 1; // 批次126：不暗化，卡面文字區完整可讀
    };
    if (tex) {
      const sp = new PIXI.Sprite(tex);
      sp.width = plan.w; sp.height = plan.h;
      sp.alpha = 1; // 批次128：明確不暗化（疲勞黑底防禦）
      if (plan.exhausted) { sp.anchor.set(0.5); exhaustedFx(sp); } // 批次126：移除灰 tint（左半文字區被染黑）
      if (plan.standby) sp.alpha = 0.55;
      c.addChild(sp);
    } else {
      const face = drawFallbackFace(PIXI, plan);
      if (plan.exhausted) { face.pivot.set(plan.w / 2, plan.h / 2); exhaustedFx(face); }
      c.addChild(face);
      if (plan.artUrl && !texturePending.has(plan.artUrl)) {
        texturePending.add(plan.artUrl);
        loadArtTexture(PIXI, plan.artUrl)
          .then((t) => { textureCache.set(plan.artUrl, t); (latestRedraw || onTextureReady)(); })
          .catch(() => { onTextureReady(new Error('art-failed')); }) // 上層自動退 DOM
          .finally(() => texturePending.delete(plan.artUrl));
      }
    }
    const marks = new PIXI.Container(); c.addChild(marks);
    // 批次124：標示直立排在視覺足跡底部（不跟卡旋轉），核心點
    // 放大排 Lv 行上方，兩列不重疊（見 pixiMarkLayout）。
    const ml = pixiMarkLayout(plan);
    if (plan.lv != null || plan.bp != null) {
      const label = `${plan.lv != null ? `Lv${plan.lv}` : ''}${plan.bp != null ? ` BP${plan.bp}` : ''}${plan.shinKaihou ? ' 真界放' : ''}`;
      const t = new PIXI.Text({ text: label, style: {
        fontSize: Math.max(10, plan.w * 0.11), fill: plan.shinKaihou ? 0xd9a7ff : 0xffe08a,
        fontWeight: 'bold', stroke: { color: 0x000000, width: 3 } } });
      const bg = new PIXI.Graphics()
        .roundRect(ml.lvX - 3, ml.lvBottom - t.height - 1, t.width + 6, t.height + 2, 4)
        .fill({ color: 0x000000, alpha: 0.55 });
      marks.addChild(bg);
      t.position.set(ml.lvX, ml.lvBottom - t.height);
      marks.addChild(t);
    }
    plan.pips.forEach((kind, i) => {
      const r = kind === 'soul' ? ml.soulR : ml.coreR;
      const g = new PIXI.Graphics().circle(0, 0, r)
        .fill({ color: kind === 'soul' ? 0xe23b3b : 0x7fd4ff })
        .stroke({ color: 0xffffff, width: 1.5 });
      g.position.set(ml.pipX + i * ml.pipStep, ml.pipY);
      marks.addChild(g);
    });
    if (plan.pipOverflow) {
      const t = new PIXI.Text({ text: `+${plan.pipOverflow}`,
        style: { fontSize: 11, fill: 0xffffff, fontWeight: 'bold',
          stroke: { color: 0x000000, width: 3 } } });
      t.position.set(ml.pipX + plan.pips.length * ml.pipStep - 4, ml.pipY - 7);
      marks.addChild(t);
    }
    a.stage.addChild(c);
  }
  // 生命/儲備（唯讀小字，靠頭像側，不蓋決策面板）
  const zoneText = (z, x, y) => {
    if (!z) return;
    const t = new PIXI.Text({ text: `♥${z.life} ◆${z.reserve}`,
      style: { fontSize: 13, fill: 0xffffff, fontWeight: 'bold',
        stroke: { color: 0x000000, width: 3 } } });
    t.position.set(x, y); a.stage.addChild(t);
  };
  zoneText(zones.opp, size.w / 2 + 64, 10);
  zoneText(zones.me, size.w / 2 + 64, size.h - 28);
}
// 主入口：renderBoard 後呼叫。失敗永遠不 throw（退回 DOM）。
export async function syncPixiField(root, state, viewer, cardOf) {
  const token = ++syncToken;
  try {
    const battlefield = root?.querySelector?.('.battlefield');
    if (!battlefield || !state) return { ok: false, reason: 'no-battlefield' };
    if (!pixiEnabled(globalThis.localStorage)) {
      battlefield.classList.remove('pixi-on');
      battlefield.querySelector('.pixi-field-canvas')?.remove();
      return { ok: false, reason: 'disabled' };
    }
    const a = await ensureApp(battlefield);
    if (token !== syncToken || !battlefield.isConnected) return { ok: false, reason: 'stale' };
    const bfRect = battlefield.getBoundingClientRect();
    a.renderer.resize(Math.max(battlefield.clientWidth, 1), Math.max(battlefield.clientHeight, 1));
    if (a.canvas.parentElement !== battlefield) battlefield.appendChild(a.canvas);
    const instByUid = new Map();
    for (const pl of state.players || []) for (const c of pl.field || []) instByUid.set(c.uid, c);
    const entries = [...battlefield.querySelectorAll('.field-card[data-uid]')].map((el) => {
      const r = el.getBoundingClientRect();
      const inst = instByUid.get(el.dataset.uid) || instByUid.get(Number(el.dataset.uid));
      return { uid: el.dataset.uid, inst,
        card: cardOf ? cardOf(el.dataset.cardId) : null,
        // 批次121：layout 尺寸不受疲勞旋轉/召喚攻擊動畫 transform 影響
        layoutW: el.offsetWidth, layoutH: el.offsetHeight,
        animated: el.classList.contains('field-card--enter')
          || el.classList.contains('field-card--enter-opp')
          || el.classList.contains('field-card--attack-up')
          || el.classList.contains('field-card--attack-down'),
        rect: { x: r.left - bfRect.left, y: r.top - bfRect.top, width: r.width, height: r.height } };
    });
    const plans = planPixiCards(entries);
    const zones = planPixiZones(state, viewer);
    const size = { w: battlefield.clientWidth, h: battlefield.clientHeight };
    const redraw = (err) => {
      if (err) { // 紋理確定失敗：本 session 退 DOM，DOM 卡圖原樣顯示
        failed = true;
        battlefield.classList.remove('pixi-on');
        battlefield.querySelector('.pixi-field-canvas')?.remove();
        return;
      }
      if (token !== syncToken || !battlefield.isConnected) return;
      drawPlan(globalThis.PIXI, a, plans, zones, size, redraw);
      // 卡圖全到才藏 DOM 卡圖；未到前 canvas 不透明蓋場（佔位框問題）
      battlefield.classList.toggle('pixi-on', pixiArtReady(plans));
    };
    latestRedraw = redraw;
    redraw();
    // 批次121：動畫中量到的中心會偏移，動畫結束後自動重同步一次，
    // 卡圖不留在偏移/壓縮位置（召喚後全黑只剩名字 1–2 秒的主因之一）。
    const animKey = entries.filter((e) => e.animated).map((e) => e.uid).join(',');
    if (!animKey) lastAnimatedResyncKey = '';
    if (animKey && animKey !== lastAnimatedResyncKey) {
      lastAnimatedResyncKey = animKey;
      setTimeout(() => {
        if (token === syncToken && battlefield.isConnected) {
          syncPixiField(root, state, viewer, cardOf);
        }
      }, 680);
    }
    return { ok: true, cards: plans.length };
  } catch (e) {
    try {
      const bf = root?.querySelector?.('.battlefield');
      bf?.classList.remove('pixi-on');
      bf?.querySelector('.pixi-field-canvas')?.remove();
    } catch { /* DOM fallback 本來就在 */ }
    return { ok: false, reason: String(e?.message || e) };
  }
}
export function pixiFieldStatus() {
  return { failed, loaded: !!globalThis.PIXI, textures: textureCache.size };
}
