// Run against the built web container in CI. No live API or deployment needed.
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');

async function test() {
  const url = 'http://127.0.0.1:3000';
  const release = await fetch(url + '/app-version');
  assert.equal(release.status, 200);
  assert.match(release.headers.get('cache-control'), /no-store/);
  const { builtAt } = await release.json();
  assert.equal(new Date(builtAt).toISOString(), builtAt);

  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
    page.setDefaultTimeout(10000);
    page.on('pageerror', e => console.error(e.message));
    await page.route('**/api/**', r => r.fulfill({ status: 503, json: { message: 'Offline API' } }));
    let remote = builtAt;
    await page.route('**/app-version', r => remote ? r.fulfill({ json: { builtAt: remote } }) : r.abort());
    await page.goto(url + '/settings');
    const card = page.locator('#perditesimet');
    const notice = page.getByRole('complementary', { name: 'Përditësimi i aplikacionit' });
    const refresh = () => page.evaluate(() => window.dispatchEvent(new Event('online')));
    await card.getByText('Ke versionin më të fundit.').waitFor();
    assert.equal(await card.locator('time').first().getAttribute('datetime'), builtAt);
    await card.getByText('Historiku i ndryshimeve').click();
    await card.getByText('Faturat e shitjes').waitFor();
    await card.getByText('Historiku i ndryshimeve').click();
    assert.equal(await notice.count(), 0);
    remote = new Date(Date.parse(builtAt) + 60000).toISOString();
    await refresh();
    await notice.getByText('Më vonë').click();
    await notice.waitFor({ state: 'hidden' });
    await page.reload();
    await card.getByText('Përditëso tani').waitFor();
    assert.equal(await notice.count(), 0);
    remote = new Date(Date.parse(builtAt) + 120000).toISOString();
    await refresh();
    await notice.waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const apply = notice.getByText('Përditëso tani');
    await page.evaluate(() => { window.unsaved = 'test'; });
    page.once('dialog', d => d.dismiss());
    await apply.click();
    assert.equal(await page.evaluate(() => window.unsaved), 'test');
    remote = null;
    page.once('dialog', d => d.accept());
    await apply.click();
    await notice.getByText(/Lidhja dështoi/).waitFor();
    assert.equal(await page.evaluate(() => window.unsaved), 'test');
    remote = new Date(Date.parse(builtAt) + 180000).toISOString();
    page.once('dialog', d => d.accept());
    await Promise.all([page.waitForEvent('load'), apply.click()]);
    assert.equal(await page.evaluate(() => window.unsaved), undefined);
    console.log('PASS: build identity, history, snooze, new version, cancel, offline and reload');
  } finally {
    await browser.close();
  }
}
test().catch(e => { console.error(e); process.exitCode = 1; });
