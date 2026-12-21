const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');

async function test() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
    const register = { id: 'drawer', name: 'Arka 1', code: '1' };
    const device = { id: 'pos', cashRegisterId: register.id, cashRegisterName: register.name, active: true, environment: 'simulation' };
    const business = { id: 'b1', name: 'Provë', access: { role: 'cash_supervisor', permissions: ['cash.read', 'cash.shift', 'fiscal.read'] } };
    let current = null;
    let reads = 0;
    const writes = [];
    await page.route('**/api/**', route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path.endsWith('/shifts/current')) {
        reads++;
        if (reads === 1) return route.abort('failed');
        if (reads === 2) return route.fulfill({ status: 200, body: '' });
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify(current) });
      }
      if (req.method() === 'POST' && path.includes('/shifts')) {
        writes.push(path);
        if (path.endsWith('/close')) {
          const closed = { ...current, status: 'closed', closedAt: new Date().toISOString(), counted: '10.00', difference: '0.00' };
          current = null;
          return route.fulfill({ json: closed });
        }
        current = { id: 's1', register, status: 'open', openedAt: new Date().toISOString(), openedBy: 'Provë',
          openingCounted: '10.00', openingDifference: '0.00', expected: '10.00', movements: [], coupons: [] };
        return route.fulfill({ json: current, status: 201 });
      }
      const json = path.endsWith('/devices') ? [device] : path.endsWith('/settings') ? { environment: device.environment }
        : path.endsWith('/shifts') ? { shifts: [] } : path.endsWith('/coupons') ? [] : business;
      return route.fulfill({ json });
    });
    await page.goto('http://127.0.0.1:3000/b/b1/fiscal?tab=coupons');
    const tap = name => page.getByRole('button', { name, exact: true }).tap();
    await tap('Turni im');
    await Promise.all([page.waitForResponse(r => r.url().endsWith('/shifts/current')), tap('Provo përsëri')]);
    await tap('Provo përsëri');
    const count = page.getByPlaceholder('ose shkruaje');
    await count.fill('10');
    await tap('Hap turnin');
    await page.getByRole('heading', { name: /Turni i hapur · raporti X/ }).waitFor();
    await count.fill('10');
    await tap('Mbyll turnin');
    await page.getByText('Raporti i mbylljes së turnit', { exact: true }).waitFor();
    await page.getByRole('heading', { name: 'Hap turnin' }).waitFor();
    assert.deepEqual(writes, ['/api/businesses/b1/cash/registers/drawer/shifts', '/api/businesses/b1/cash/shifts/s1/close']);
    assert.deepEqual(errors, []);
    console.log('Mobile shift retry, open, X report and close passed');
  } finally { await browser.close(); }
}
test().catch(e => { console.error(e); process.exitCode = 1; });
