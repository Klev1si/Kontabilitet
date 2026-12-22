const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { readFile } = require('node:fs/promises');

async function test() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    page.setDefaultTimeout(10000);
    const device = { id: 'pos', name: 'Arka 1', branchId: 2, posId: 7, cashRegisterId: 'drawer', cashRegisterName: 'Arka',
      active: true, environment: 'test', keyStore: 'local', certificate: { label: 'Certifikata e POS-it ka skaduar',
        expiresAt: '2025-05-20T00:00:00Z', status: 'expired', blocked: true } };
    const attempts = [{ id: 'a', couponNo: '15', attempt: '2', startedAt: '2026-04-05T09:00:00Z', outcome: 'unknown' }];
    const business = { id: 'b1', name: 'Provë', access: { role: 'owner', permissions: ['audit.read', 'fiscal.read', 'fiscal.manage', 'fiscal.issue', 'fiscal.price'] } };
    const catalog = { units: [{id: 2, code: 'CP', label: 'Copë'}, {id: 3, code: 'LTR', label: 'Litër'}],
      categories: [{id: 1, code: 'TT', label: 'Të tjera'}, {id: 49, code: 'PRO', label: 'Prodhimtaria'}] };
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname;
      const json = path.endsWith('/devices') ? [device] : path.endsWith('/settings') ? { environment: 'test', catalog }
        : path.endsWith('/untransmitted') ? { device: {environment:'test',branch:2,pos:7}, records:[{number:'18', name:'=1+1', status:'pending'}],localIds:[] }
        : path.endsWith('/items') ? []
        : path.endsWith('/health') ? [{ deviceId: 'pos', pending: 3, rejected: 1, lastSent: null }]
        : path.endsWith('/attempts') ? attempts
        : /\/(accounts|registers|coupons)$/.test(path) ? [] : business;
      return route.fulfill({ json });
    });
    await page.goto((process.env.SEF_URL || 'http://127.0.0.1:3000') + '/b/b1/fiscal?tab=setup');
    await page.getByRole('link', { name: 'Provo printerin dhe kodin QR' }).waitFor();
    await page.getByText(/Lëshimi dhe dërgimi janë bllokuar/).waitFor();
    await page.getByText('Në pritje 3 · Të refuzuar 1').waitFor();
    assert.ok(await page.getByRole('button', { name: 'Prova me ATK' }).isDisabled());
    await page.getByRole('button', { name: 'Historiku i dërgimeve' }).tap();
    await page.getByText('Pa rezultat të konfirmuar', { exact: true }).waitFor();
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Shkarko JSON' }).tap()]);
    const data = JSON.parse(await readFile(await download.path(), 'utf8'));
    assert.equal(data.posId, 7);
    assert.deepEqual(data.attempts, attempts);
    await page.locator('summary').filter({hasText:'Eksport për autoritetin'}).tap();
    await page.getByLabel('Autoriteti kërkues').fill('ATK');
    await page.getByLabel('Referenca e kërkesës').fill('TEST-1');
    await page.getByLabel(/Konfirmoj se kam kërkesë/).check();
    const [csv] = await Promise.all([page.waitForEvent('download'), page.getByRole('button',{ name:'Shkarko CSV' }).tap()]);
    assert.ok((await readFile(await csv.path(),'utf8')).includes("'=1+1"));
    await page.getByRole('button', { name: 'Arka fiskale', exact:true }).tap();
    await page.getByLabel('Njësia 1').selectOption('LTR');
    await page.getByLabel('Kategoria 1').selectOption('49');
    await page.getByLabel(/Gjuha e arkës/).selectOption('sr');
    await page.getByRole('button', {name:/Izdaj fiskalni račun/}).waitFor();
    assert.equal(await page.getByLabel('Jedinica 1').inputValue(),'LTR');
    assert.equal(await page.getByLabel('Kategorija 1').inputValue(),'49');
    assert.deepEqual(errors, []);
    console.log('SEF status, blocked device, unknown outcome and mobile JSON export passed');
  } finally { await browser.close(); }
}
test().catch(e => { console.error(e); process.exitCode = 1; });
