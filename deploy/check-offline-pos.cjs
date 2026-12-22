// Exercise the actual queue code in two tabs, with a fresh browser profile and a simulated API.
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { buildSync } = require('esbuild');

async function check() {
  const code = buildSync({
    stdin: { contents: "export * from './apps/web/lib/offline-pos'; export {pendingCount} from './apps/web/lib/offline-vault';", resolveDir: process.cwd() },
    bundle: true, write: false, globalName: 'pos', platform: 'browser',
  }).outputFiles[0].text;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    await context.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<body></body>' }));
    const install = tab => tab.addScriptTag({ content: code });
    const a = await context.newPage();
    const b = await context.newPage();
    for (const tab of [a, b]) await tab.goto('http://127.0.0.1:3000/');
    await Promise.all([install(a), install(b)]);
    const sale = n => ({ clientId: String(n), deviceId: '3', soldAt: new Date(n * 1000).toISOString(),
      items: [{ name: 'SPEC SEKRET' }], payments: [{ kind: 'cash', amount: '1.00' }], total: '1.00' });
    await a.evaluate(s => localStorage.setItem('kontabilist.offline-sales.A', JSON.stringify([s])), sale(2));
    await a.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function () {
        IDBObjectStore.prototype.put = put;
        throw new DOMException('Quota', 'QuotaExceededError');
      };
    });
    await assert.rejects(a.evaluate(() => pos.queued('A')), /enkriptuar/);
    assert.equal(await a.evaluate(() => JSON.parse(localStorage.getItem('kontabilist.offline-sales.A'))[0].clientId), '2');
    await Promise.all([a.evaluate(s => pos.enqueue('A', s), sale(1)), b.evaluate(s => pos.enqueue('A', s), sale(3))]);
    await a.reload();
    await install(a);
    assert.equal(await a.evaluate(() => localStorage.getItem('kontabilist.offline-sales.A')), null);
    assert.deepEqual(await a.evaluate(async () => (await pos.queued('A')).map(s => s.clientId)), ['1','2','3']);
    assert.equal(await a.evaluate(() => pos.pendingCount()), 3);
    assert.deepEqual(await a.evaluate(() => pos.queued('B')), []);
    const inspect = async corrupt => {
      const db = await new Promise(resolve => {
        const r = indexedDB.open('kontabilist-pos');
        r.onsuccess = () => resolve(r.result);
      });
      const tx = db.transaction('queues', 'readwrite');
      const store = tx.objectStore('queues');
      const box = await new Promise(resolve => {
        const r = store.get('A');
        r.onsuccess = () => resolve(r.result);
      });
      if (corrupt) {
        new Uint8Array(box.data)[0] ^= 1;
        store.put(box, 'A');
      }
      await new Promise(resolve => { tx.oncomplete = resolve; });
      db.close();
      return [box.key.extractable, box.key.algorithm.name, new TextDecoder().decode(box.data).includes('SPEC SEKRET')];
    };
    assert.deepEqual(await a.evaluate(inspect, false), [false, 'AES-GCM', false]);
    await a.evaluate(() => { window.fetch = async () => { throw new TypeError('offline'); }; });
    await assert.rejects(a.evaluate(() => pos.syncQueue('A')), /offline/);
    await a.evaluate(() => { window.fetch = async () => Response.json({ results: [] }); });
    await assert.rejects(a.evaluate(() => pos.syncQueue('A')), /paplotë/);
    assert.equal(await a.evaluate(() => pos.pendingCount()), 3);
    await a.evaluate(() => {
      window.fetch = async (_, options) => {
        const { sales } = JSON.parse(options.body);
        return Response.json({ results: sales.map(s => s.clientId === '2' ?
          { clientId: s.clientId, ok: false, error: 'Stoku' } :
          { clientId: s.clientId, ok: true, coupon: { id: s.clientId, couponNo: 1 } }) });
      };
    });
    assert.equal((await a.evaluate(() => pos.syncQueue('A'))).length, 3);
    assert.equal(await b.evaluate(async () => (await pos.queued('A'))[0].error), 'Stoku');
    await b.evaluate(() => pos.retry('A', '2'));
    await b.evaluate(() => { window.fetch = async () => Response.json({ results: [{clientId:'2',ok:true,coupon:{id:'2',couponNo:2}}] }); });
    await b.evaluate(() => pos.syncQueue('A'));
    assert.equal(await a.evaluate(() => pos.pendingCount()), 0);

    // The server committed a sale but the response was lost. Reopen the queue in
    // two tabs; retries must carry the original ID, timestamp and outage start.
    const original = { ...sale(6), outageAt: sale(5).soldAt };
    await a.evaluate(s => pos.enqueue('A', s), original);
    const attempts = [];
    await context.route('**/fiscal/offline/sync', route => {
      attempts.push(route.request().postDataJSON().sales);
      if (attempts.length === 1) return route.abort('connectionreset');
      return route.fulfill({ json: { results: [{ clientId: original.clientId, ok: true,
        coupon: { id: 'existing', couponNo: 17, status: 'sent', total: original.total } }] } });
    });
    for (const tab of [a, b]) {
      await tab.reload();
      await install(tab);
    }
    await assert.rejects(a.evaluate(() => pos.syncQueue('A')), /fetch/i);
    await a.reload();
    await install(a);
    assert.deepEqual(await a.evaluate(() => pos.queued('A')), [original]);
    const recovered = await Promise.all([a, b].map(tab => tab.evaluate(() => pos.syncQueue('A'))));
    assert.equal(attempts.length, 2);
    assert.deepEqual(attempts[1], attempts[0]);
    assert.equal(attempts[1][0].clientId, original.clientId);
    assert.equal(attempts[1][0].soldAt, original.soldAt);
    assert.equal(attempts[1][0].outageAt, original.outageAt);
    assert.deepEqual(recovered.flat().map(r => r.coupon.id), ['existing']);
    assert.deepEqual(await b.evaluate(() => pos.queued('A')), []);

    await a.evaluate(s => pos.enqueue('A', s), sale(4));
    await a.evaluate(inspect, true);
    await assert.rejects(b.evaluate(() => pos.queued('A')), /enkriptuar/);
    await assert.rejects(a.evaluate(s => pos.enqueue('A', s), sale(5)), /enkriptuar/);
    assert.equal(await a.evaluate(() => pos.pendingCount()), 1);
    await a.evaluate(() => localStorage.setItem('kontabilist.offline-sales.B', '{'));
    await assert.rejects(b.evaluate(() => pos.queued('B')), /enkriptuar/);
    assert.equal(await a.evaluate(() => localStorage.getItem('kontabilist.offline-sales.B')), '{');
    console.log('Offline POS migration, encryption, reload, retry, two tabs and corruption checks passed');
  } finally { await browser.close(); }
}
check().catch(e => { console.error(e); process.exitCode = 1; });
