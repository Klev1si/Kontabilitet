const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');

async function test() {
  const browser = await chromium.launch({channel:'chrome', headless:true});
  try {
    const page = await browser.newPage({ viewport:{width:375,height:812}, serviceWorkers:'block' });
    page.setDefaultTimeout(10000);
    const register = { id:'pos', cashRegisterId:'drawer', cashRegisterName:'Arka 1', active:true, environment:'test' };
    const x = { name:'Biznes prove', nui:'000000000', date:'2026-10-01', register:'Arka 1', environment:'test',
      operator:'Test', count:7, total:'214.20', number:null, pending:0, rejected:0, at:'2026-10-01T12:00:00Z',
      revision:'a'.repeat(64), parts:[{title:'Arka sipas librit',lines:[['Gjendja e pritshme','214,20 €']]}] };
    let z = null;
    await page.route('**/api/**', route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path.endsWith('/internal/close')) {
        assert.equal(req.postDataJSON().revision, x.revision);
        assert.equal(req.postDataJSON().confirm, true);
        z = { ...x, number:1 };
      }
      const json = path.endsWith('/devices') ? [register] : path.endsWith('/settings') ? {environment:'test'}
        : path.includes('/fiscal/internal') ? {x,z} : { id:'b1', name:x.name, access:{role:'cash_supervisor',
          permissions:['cash.read','fiscal.read','fiscal.issue','fiscal.return','cash.shift']} };
      return route.fulfill({json});
    });
    await page.goto('http://127.0.0.1:3000/b/b1/fiscal/xz');
    const paper = page.locator('.xz-paper');
    await paper.waitFor();
    assert.match(await paper.innerText(), /RAPORTI X/);
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button',{name:'Ruaj mbylljen Z'}).click();
    await paper.getByText('RAPORTI Z NR. 1').waitFor();
    assert.match(await page.getByText('Shkarko PDF').getAttribute('href'), /kind=Z/);
    x.total = '220.00';
    x.revision = 'b'.repeat(64);
    await page.getByRole('button',{ name:'Rifresko',exact:true }).click();
    await page.getByText(/Të dhënat ndryshuan pas mbylljes/).waitFor();
    assert.equal(await page.getByText('Ruaj mbylljen Z').count(),0);
    for (const width of [58,76,80,100]) {
      await page.getByLabel('Letra').selectOption(String(width));
      await page.emulateMedia({media:'print'});
      assert.ok(await paper.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      await page.emulateMedia({media:'screen'});
    }
    console.log('Internal X/Z preview, closure, revision alert and thermal widths passed');
  } finally { await browser.close(); }
}
test().catch(err => { console.error(err); process.exitCode = 1; });
