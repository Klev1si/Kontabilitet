// Exercise the built receipt page with synthetic data. No ATK credentials or printer.
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { BinaryBitmap, HybridBinarizer, QRCodeReader, RGBLuminanceSource } =
  require(require.resolve('@zxing/library', { paths: [require('node:path').resolve('apps/web')] }));

// Decode rendered pixels, not the source PNG. Model 203 dpi under Chrome print CSS.
async function verifyQr(image, expected) {
  const png = await image.screenshot();
  const { gray, width, height } = await image.evaluate(async (_, data) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + data;
    await img.decode();
    const canvas = document.createElement('canvas');
    const width = canvas.width = img.naturalWidth;
    const height = canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const pixels = ctx.getImageData(0, 0, width, height).data;
    return { gray: Array.from(pixels.filter((_, i) => i % 4 === 0)), width, height };
  }, png.toString('base64'));
  assert.ok(Math.abs(width - 44 * 203 / 25.4) < 4, 'QR width: ' + width);
  // Try the four camera orientations without changing the rendered pixels.
  let pixels = Uint8ClampedArray.from(gray), w = width, h = height;
  for (let turn = 0; turn < 4; turn++) {
    const source = new RGBLuminanceSource(pixels, w, h);
    const bitmap = new BinaryBitmap(new HybridBinarizer(source));
    let result;
    try { result = new QRCodeReader().decode(bitmap); } catch (err) {
      if (turn === 3 || !['NotFoundException','ChecksumException','FormatException'].includes(err.constructor.name)) throw err;
      const rotated = new Uint8ClampedArray(pixels.length);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rotated[x*h + h-1-y] = pixels[y*w + x];
      pixels = rotated;
      [w, h] = [h, w];
      continue;
    }
    assert.equal(result.getText(), expected);
    console.log('QR decoded at ' + turn * 90 + ' degrees');
    return;
  }
}

async function run() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 203 / 96, serviceWorkers: 'block' });
    const base = (process.env.SEF_URL || 'http://127.0.0.1:3000') + '/b/b1/fiscal/';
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
    await page.goto(base + 'printer');
    await page.getByLabel('Letra').selectOption('58');
    await page.emulateMedia({ media: 'print' });
    await verifyQr(page.getByAltText('QR TEST'), 'KLEMORA-TEST-86|' + 'AbCd0123456789+/'.repeat(14) + '|END-86');
    await page.emulateMedia({ media: 'screen' });
    await page.getByText('Regjistro provën fizike',{exact:false}).first().click();
    await page.locator('[name=printer]').fill('Synthetic');
    await page.locator('[name=dpi]').fill('203');
    await page.locator('[name=measuredMm]').fill('40');
    await page.locator('[name=qr0]').selectOption('pass');
    const download=page.waitForEvent('download');
    await page.getByText('Shkarko provën JSON').click();
    const report=JSON.parse(require('node:fs').readFileSync(await (await download).path(),'utf8'));
    assert.equal(Number(report.width),58);
    assert.equal(report.results.qr0,'pass');
    assert.equal(report.results.portal,'untested');
    assert.equal(requests, 0);
    await page.goto(base + 'c1');
    const paper = page.locator('.sef-paper');
    await paper.waitFor();
    assert.equal(await page.getByLabel('Letra').inputValue(), '58');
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
      await page.setViewportSize({width: Math.ceil(width * 96 / 25.4), height: 1000});
      await page.emulateMedia({ media: 'print' });
      const fits = await paper.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && [...el.querySelectorAll('img')].every(i => i.naturalWidth > 0));
      assert.ok(fits, 'receipt ' + width);
      console.log('Decoding receipt at ' + width + ' mm');
      await verifyQr(paper.getByAltText('Kodi QR i verifikimit'), c.qrCode);
      await page.emulateMedia({ media: 'screen' });
    }
    console.log('SEF test sheet, grouped lines, original/copy and QR decoding at 58/76/80/100 mm passed');
  } finally { await browser.close(); }
}
run().catch(err => { console.error(err); process.exitCode = 1; });
