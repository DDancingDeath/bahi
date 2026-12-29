// Layout-only screenshots: real templates + real app.css from main, sample values filled by hand.
// Not the live app (no emulator / Java here). Measures the sticky header height on a phone.
const path = require('path');
const fs = require('fs');
const { chromium } = require('Q:/aadhat/b4-160/node_modules/playwright-core');
const ROOT = path.resolve(__dirname, '..');
const tpl = (n) => fs.readFileSync(path.join(ROOT, 'www/templates', n), 'utf8');
const css = 'file:///' + path.join(ROOT, 'www/css/app.css').replace(/\\/g, '/');

const cmpBar = `<div class="ins-ab-bar"><label class="ins-ab-pick"><span>Also compare with</span><select><option>— (before and last year only)</option></select></label>
<button type="button" class="btn btn-secondary">☆ Save range</button><button type="button" class="btn btn-secondary">💬 WhatsApp summary</button><button type="button" class="btn btn-secondary">🖨️ Print summary</button></div>`;

const fill = {
  money: `
    document.getElementById('moneyPeriodLabel').textContent='November 2026';
    document.getElementById('moneyCmpBar').innerHTML=${JSON.stringify(cmpBar)};
    const s=(id,v)=>{const e=document.getElementById(id); if(e) e.innerHTML=v;};
    s('moneyProfitValue','₹48,250'); s('moneyProfitCompare','<span class="ins-cmp">▲ 12% vs Oct</span> <span class="ins-cmp">▼ 3% vs Nov 2025</span>');
    s('moneyProfitTakeaway','<p>Profit ₹48,250, 12% more than Oct.</p><p>Biggest change: Wheat (+₹9,100).</p>');
    s('moneySales','₹6,12,400'); s('moneySalesSplit','<span>214 bills</span> <button class="ins-link">Retail and wholesale split ›</button>');
    s('moneyCogs','₹5,31,900'); s('moneyGross','₹80,500 · ₹13.1 per ₹100 sold'); s('moneyBusinessTerm','₹31,250'); s('moneyBadDebts','₹1,000'); s('moneyProfitTerm','₹48,250');
    s('moneyPurchases','₹4,98,000 · 61 bills');
    s('moneyWorthValue','₹14,62,300'); s('moneyWorthTakeaway','<p>You are worth ₹14,62,300.</p><p>₹3,10,000 of it is still with customers.</p>');
    s('moneyWorthTerms','<div class="ins-row"><span>Stock value</span><span>₹9,80,000</span></div><div class="ins-row"><span>To receive</span><span>₹3,10,000</span></div><div class="ins-row"><span>Cash in drawer (last count)</span><span>₹42,300</span></div><div class="ins-row"><span>Bank, savings and other accounts</span><span>₹2,10,000</span></div><div class="ins-row"><span>To pay</span><span>-₹80,000</span></div><div class="ins-row ins-total"><span>Net worth</span><span>₹14,62,300</span></div>');
  `,
  stock: `
    document.getElementById('stockSummary').hidden=false;
    document.getElementById('stockSummaryItems').textContent='18';
    document.getElementById('stockSummaryKg').textContent='24,350 kg';
    document.getElementById('stockSummaryValue').textContent='≈ ₹9,80,000';
    const rows=[['Wheat','₹26.40/kg','6,200 kg','≈ ₹1,63,680'],['Chana','₹58.10/kg','2,150 kg','≈ ₹1,24,915'],['Mustard','₹54.75/kg','3,900 kg','≈ ₹2,13,525'],['Bajra','₹22.30/kg','1,480 kg','≈ ₹33,004'],['Moong','₹82.00/kg','640 kg','≈ ₹52,480']];
    document.getElementById('stockList').innerHTML='<div class="stock-low-card" role="status"><div class="stock-low-card__title">⚠ Low stock (1)</div><ul><li>Urad: 6 kg (alert below 10 kg)</li></ul></div>'+rows.map(r=>'<div class="stock-item"><div class="stock-row"><div class="stock-row__name">'+r[0]+'</div><div class="stock-row__rate">Rate: '+r[1]+'</div><button class="stock-alert-link stock-row__alert">Alert below 10 kg ✎</button><div class="stock-row__qty">'+r[2]+'</div><div class="stock-row__value">'+r[3]+'</div></div></div>').join('');
  `,
  insights: `
    document.getElementById('insightsPeriodLabel').textContent='November 2026';
    document.getElementById('insightsCmpBar').innerHTML=${JSON.stringify(cmpBar.replace(/<button[^>]*>💬[\s\S]*$/, '</div>'))};
    const card=(i,t,b)=>'<div class="ins-action"><span class="ins-action-icon">'+i+'</span><div><div>'+t+'</div>'+(b?'<button class="btn btn-secondary">'+b+' ›</button>':'')+'</div></div>';
    document.getElementById('insightsActionsDues').innerHTML=card('⏰','7 parties owe you ₹1,42,000 for more than 30 days.','Open Outstanding');
    document.getElementById('insightsActionsBelow').innerHTML=card('📉','Chana was sold below its cost 3 times (420 kg), ₹ lost: ₹1,260.','See rate trend');
    document.getElementById('insightsActionsLow').innerHTML=card('🪙','Bajra earns only ₹1.8 per ₹100 sold (sales ₹38,400).','See items');
    document.getElementById('insightsActionsLinks').innerHTML=card('🔎','Check open anomalies.','Open Anomalies');
  `
};

(async () => {
  const out = path.join(ROOT, 'shots');
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 393, height: 727 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const report = {};
  const shoot = async (name, file, script, after) => {
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="${css}"></head><body><div class="container"><div class="main-content">${tpl(file)}</div></div></body></html>`;
    const f = path.join(out, `_${name}.html`);
    fs.writeFileSync(f, html);
    await page.goto('file:///' + f.replace(/\\/g, '/'));
    await page.evaluate(`document.querySelector('.tab').classList.add('active');` + script + (after || ''));
    await page.waitForTimeout(1200);
    await page.screenshot({ path: path.join(out, `${name}.png`) });
    report[name] = await page.evaluate(() => {
      const h = document.querySelector('.ins-head');
      const hero = document.querySelector('.ins-section:not([hidden]) .ins-hero, #stockSummary');
      return { stickyHeaderPx: h ? Math.round(h.getBoundingClientRect().height) : null, heroTopPx: hero ? Math.round(hero.getBoundingClientRect().top) : null, viewportH: innerHeight };
    });
    fs.unlinkSync(f);
  };
  await shoot('money-profit-phone', 'money.html', fill.money);
  await shoot('money-worth-phone', 'money.html', fill.money, `
    document.querySelectorAll('[data-money-pane]').forEach(e=>e.hidden=e.dataset.moneyPane!=='worth');
    document.querySelectorAll('[data-money-section]').forEach(e=>e.classList.toggle('active', e.dataset.moneySection==='worth'));`);
  await shoot('stock-phone', 'stock.html', fill.stock);
  await shoot('insights-todo-phone', 'insights.html', fill.insights);
  fs.writeFileSync(path.join(out, 'measurements.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });

