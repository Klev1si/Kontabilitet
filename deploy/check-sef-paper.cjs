// Exercise the built receipt page with synthetic data. No ATK credentials or printer.
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');

async function run() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 375, height: 812 }, serviceWorkers: 'block' });
    page.setDefaultTimeout(10000);
    const item = { name: 'Artikull i provës', unit: 'copë', unitPrice: '0.5000', quantity: '1.000',
      tax: '8', total: '0.50', discount: '0.00', discountPercent: '0.00' };
    const c = {
      id: 'c1', type: 'cancel', cancellationReason: 'Gabim në shitje', reference: { couponNo: 3, id: 'c0' },
      receiptHeader: { name: 'Biznesi historik', nui: '123456789', branchId: 1, posId: 3, location: 'Prizren' },
      operator: 'Operator Test', operatorCode: 'ABCD12345678', couponNo: 4, dailyNo: 2, environment: 'test',
      issuedOffline: true, status: 'sent', issuedAt: '2026-10-01T14:37:00Z', returns: [], verificationNo: '1000000000000000',
      qrCode: 'test'.repeat(48), payments: [{kind:'cash', amount:'1.00'}], total: '1.00', totalTax:'0.07', totalNoTax:'0.93',
      taxGroups: [{ tax: '8', letter: 'D', net:'0.93', vat:'0.07', gross:'1.00' }],
      items: [{ ...item, lineNo: 1 }, { ...item, lineNo: 2 }],
    };
    let requests = 0;
    await page.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname;
      const json = path.endsWith('/prints') ? { kind: ++requests === 1 ? 'original' : 'copy' }
        : path.endsWith('/coupons/c1') ? c : { name: 'Emri aktual', id: 'b1' };
      return route.fulfill({ json });
    });
    await page.goto('http://127.0.0.1:3000/b/b1/fiscal/c1');
    const paper = page.locator('.sef-paper');
    await paper.waitFor();
    const text = await paper.innerText();
    for (const label of ['Biznesi historik','1-123456789-3','ABCD12345678','OFFLINE','Gabim në shitje','0,5000','Kuponi ditor','RKS MF','e-kuponi'])
      assert.ok(text.includes(label), label);
    assert.equal(await paper.locator('.sef-line').count(), 1);
    await page.evaluate(() => { window.prints = []; window.print = () => window.prints.push(document.querySelector('.sef-paper').innerText); });
    for (const label of ['Printo', 'Printo kopjen']) await page.getByRole('button', {name: label, exact:true}).click();
    await page.waitForFunction(() => window.prints.length === 2);
    const prints = await page.evaluate(() => window.prints);
    assert.match(prints[0], /ORIGJINAL/);
    assert.match(prints[1], /KOPJE E KUPONIT/);
    for (const width of [58,76,80,100]) {
      await page.getByLabel('Letra').selectOption(String(width));
      await page.emulateMedia({ media: 'print' });
      const fits = await paper.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && [...el.querySelectorAll('img')].every(i => i.naturalWidth > 0));
      assert.ok(fits, 'receipt ' + width);
      await page.emulateMedia({ media: 'screen' });
    }
    console.log('SEF receipt, grouped lines, original/copy and thermal widths passed');
  } finally { await browser.close(); }
}
run().catch(err => { console.error(err); process.exitCode = 1; });
