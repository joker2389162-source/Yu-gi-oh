// 批次31：卡池稽核修復——示範卡預設隱藏/自製卡面、卡表滿寬、版本號。
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { isDemoCard, placeholderArtHtml, cardArtHtml, MISSING_OFFICIAL_ART } from '../../client/js/cardView.js';
import { demoCardVisible } from '../../client/js/cardsUI.js';
import { APP_VERSION } from '../../client/js/pwa.js';

let n = 0; const eq = (a, b, m) => { assert.equal(a, b, m); n++; };
const ok = (v, m) => { assert.ok(v, m); n++; };

eq(APP_VERSION, 'v113-improvements111', '版本號 v34');
const sw = readFileSync(new URL('../../client/sw.js', import.meta.url), 'utf8');
ok(sw.includes('bs-shell-v113'), 'SW v34');

const demo = { id: 'DEMO-001', set: 'DEMO-SET', name: '白之新兵', type: 'spirit', colors: ['white'], bp: 1000 };
const real = { id: 'BS01-001', set: 'BS01', name: 'x', type: 'spirit', colors: ['red'], bp: 1000, image: 'https://www.battlespirits.com/images/cardlist/BS01-001.webp' };
ok(isDemoCard(demo), 'DEMO 判定');
ok(!isDemoCard(real), '真實卡非 DEMO');
eq(demoCardVisible(demo), false, '示範卡預設隱藏');
eq(demoCardVisible(demo, { showDemo: true }), true, '勾選顯示示範卡');
eq(demoCardVisible(demo, { setFilter: 'DEMO-SET' }), true, '選示範系列顯示');
eq(demoCardVisible(real), true, '真實卡預設顯示');

const html = placeholderArtHtml(demo, false);
ok(html.includes('art-icon') && html.includes('示範卡') && html.includes('白之新兵') && html.includes('BP 1000'), '自製卡面含圖示/標示/卡名/BP');
ok(cardArtHtml(real).includes('referrerpolicy="no-referrer"'), '真實卡圖 no-referrer');
ok(cardArtHtml(demo).includes('bs-card-art--demo'), '無圖退自製卡面');

const css = readFileSync(new URL('../../client/css/style.css', import.meta.url), 'utf8');
ok(css.includes('.toolbar select') && css.includes('min-width: 0'), 'select 不撐爆版面');
ok(css.includes('grid-template-columns: repeat(3, minmax(0, 1fr))'), '直式格子滿寬不溢出');
const cardsUI = readFileSync(new URL('../../client/js/cardsUI.js', import.meta.url), 'utf8');
ok(cardsUI.includes('card-demo-filter'), '顯示示範卡勾選框');

console.log(`test-improvements31-ui: ${n} 項通過`);

eq(MISSING_OFFICIAL_ART.size, 5, '確定缺圖 5 張');
ok(cardArtHtml({ id: 'EX027', set: 'EX027', name: '激翔', type: 'magic', colors: ['red'], image: 'https://www.battlespirits.com/images/cardlist/EX027.webp' }).includes('bs-card-art--placeholder'), '缺圖卡直接自製卡面');
const audit = JSON.parse(readFileSync(new URL('../../shared/data/card-pool-audit.json', import.meta.url), 'utf8'));
eq(audit.artOk + audit.artMissing.length, audit.artChecked, '稽核數字自洽');
console.log(`test-improvements31-ui extra: ${n} 項累計通過`);
