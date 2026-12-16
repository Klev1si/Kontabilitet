import 'dotenv/config';
import 'reflect-metadata';
import request from 'supertest';
import { createApp } from '../app.factory';

/**
 * Të dhëna demo: një përdorues, një biznes me partnerë, artikuj në stok, fatura, pagesa, një faturë kreditore
 * dhe disa regjistrime manuale. Gjithçka kalon përmes API-së, kështu zbatohen të njëjtat rregulla
 * si në përdorim normal. Ekzekutohet pas `pnpm db:migrate`: `pnpm db:seed`.
 */
export const DEMO_EMAIL = 'demo@kontabilist.ks';
export const DEMO_PASSWORD = 'demo-kontabilist';

const pad = (n: number) => String(n).padStart(2, '0');
/** Data `n` ditë më parë, në formatin YYYY-MM-DD */
function daysAgo(n: number) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

async function main() {
  const app = await createApp();
  await app.init();
  const http = request.agent(app.getHttpServer());
  const ok = async (p: PromiseLike<request.Response>, what: string) => {
    const r = await p;
    if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  };

  try {
    const login = await http.post('/auth/login').send({ email: DEMO_EMAIL, password: DEMO_PASSWORD });
    if (login.status === 200) {
      console.log(`Të dhënat demo ekzistojnë tashmë. Kyçu me ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
      return;
    }

    const reg = await ok(http.post('/auth/register').send({
      firmName: 'Biznesi im', fullName: 'Përdoruesi Demo', email: DEMO_EMAIL, password: DEMO_PASSWORD,
    }), 'regjistrimi');
    const biz = await ok(http.post('/businesses').send({
      firmId: reg.firmId, name: 'Market Demo', categoryKey: 'retail', nui: '811000001', fiscalNumber: '600000001',
      vatRegistered: true, address: 'Rr. Nëna Terezë 1', municipality: 'Prishtinë',
    }), 'biznesi');
    const base = `/businesses/${biz.id}`;
    const accs: { code: string; id: string }[] = await ok(http.get(`${base}/accounts`), 'llogaritë');
    const acc = Object.fromEntries(accs.map((a) => [a.code, a.id]));

    // Gjendja fillestare
    await ok(http.post(`${base}/journal`).send({
      date: daysAgo(40), description: 'Kapitali fillestar i pronarit', post: true,
      lines: [{ accountId: acc['1110'], debit: '5000' }, { accountId: acc['1100'], debit: '500' }, { accountId: acc['3100'], credit: '5500' }],
    }), 'kapitali');

    const partner = (body: object) => ok(http.post(`${base}/partners`).send(body), 'partneri');
    const hotel = await partner({ kind: 'customer', name: 'Hotel Prishtina SH.P.K.', nui: '810000011', address: 'Rr. Agim Ramadani 5', municipality: 'Prishtinë' });
    const kafe = await partner({ kind: 'customer', name: 'Kafe Dardania', nui: '810000012', municipality: 'Prizren' });
    const dist = await partner({ kind: 'supplier', name: 'Distributori Kosova L.L.C.', nui: '810000021', municipality: 'Ferizaj' });
    const qira = await partner({ kind: 'supplier', name: 'Pronari i lokalit', municipality: 'Prishtinë' });
    const kesco = await partner({ kind: 'supplier', name: 'KESCO', nui: '810000023' });

    const invoice = (body: object) => ok(http.post(`${base}/invoices`).send({ issue: true, ...body }), 'fatura');
    const line = (description: string, quantity: string, unitPrice: string, vatRate: string, code: string, discountPct = '0') =>
      ({ description, quantity, unitPrice, vatRate, accountId: acc[code], discountPct });

    // Artikujt e stokut: blerja i fut në magazinë, shitja i nxjerr me koston mesatare (Db 5100 / Kr 1300).
    const uje = await ok(http.post(`${base}/items`).send({ code: 'UJE-05', name: 'Ujë mineral 0.5L (pako 12)', unit: 'pako', salePrice: '3.50', vatRate: 18, minQuantity: '20' }), 'artikulli');
    const kafe1 = await ok(http.post(`${base}/items`).send({ code: 'KAFE-1', name: 'Kafe e bluar 1kg', unit: 'kg', salePrice: '14.90', vatRate: 8, minQuantity: '10' }), 'artikulli');
    const itemLine = (item: { id: string; name: string }, quantity: string, unitPrice: string, vatRate: string, discountPct = '0', description = item.name) =>
      ({ description, itemId: item.id, quantity, unitPrice, vatRate, discountPct });

    // Blerjet
    const b1 = await invoice({ kind: 'purchase', partnerId: dist.id, number: 'DK-2041', issueDate: daysAgo(30), dueDate: daysAgo(0), lines: [
      itemLine(uje, '100', '2.40', '18'),
      itemLine(kafe1, '40', '9.50', '8'),
    ] });
    await invoice({ kind: 'purchase', partnerId: qira.id, number: 'Q-11', issueDate: daysAgo(25), lines: [line('Qiraja e lokalit', '1', '400', '0', '5300')] });
    await invoice({ kind: 'purchase', partnerId: kesco.id, number: 'K-778812', issueDate: daysAgo(12), lines: [line('Energjia elektrike', '1', '85.40', '8', '5400')] });

    // Shitjet
    const s1 = await invoice({ kind: 'sale', partnerId: hotel.id, issueDate: daysAgo(20), dueDate: daysAgo(5), lines: [
      itemLine(uje, '40', '3.50', '18'),
      itemLine(kafe1, '10', '14.90', '8', '5'),
    ] });
    const s2 = await invoice({ kind: 'sale', partnerId: kafe.id, issueDate: daysAgo(10), dueDate: daysAgo(-20), lines: [
      itemLine(kafe1, '15', '14.90', '8'),
    ] });
    await invoice({ kind: 'sale', partnerId: hotel.id, issueDate: daysAgo(3), dueDate: daysAgo(-27), lines: [
      itemLine(uje, '30', '3.50', '18'),
    ] });
    // Një draft që pret të lëshohet
    await ok(http.post(`${base}/invoices`).send({ kind: 'sale', partnerId: kafe.id, issueDate: daysAgo(0), lines: [
      itemLine(uje, '5', '3.50', '18'),
    ] }), 'drafti');

    // Faturë kreditore: Kafe Dardania ktheu 2 kg kafe
    await invoice({ kind: 'sale', creditNoteOf: s2.id, partnerId: kafe.id, issueDate: daysAgo(8), lines: [
      itemLine(kafe1, '2', '14.90', '8', '0', 'Kthim: Kafe e bluar 1kg'),
    ] });

    // Pagesat
    await ok(http.post(`${base}/payments`).send({
      kind: 'receipt', partnerId: hotel.id, date: daysAgo(6), amount: String(s1.grossTotal), moneyAccountId: acc['1110'],
      reference: 'TRF-55012', allocations: [{ invoiceId: s1.id, amount: s1.grossTotal }],
    }), 'arkëtimi');
    await ok(http.post(`${base}/payments`).send({
      kind: 'receipt', partnerId: kafe.id, date: daysAgo(4), amount: '100', moneyAccountId: acc['1100'],
      reference: 'Kupon 118', allocations: [{ invoiceId: s2.id, amount: '100' }],
    }), 'arkëtimi në arkë');
    await ok(http.post(`${base}/payments`).send({
      kind: 'disbursement', partnerId: dist.id, date: daysAgo(5), amount: '300', moneyAccountId: acc['1110'],
      reference: 'TRF-55020', allocations: [{ invoiceId: b1.id, amount: '300' }],
    }), 'pagesa');

    // Regjistrime manuale
    await ok(http.post(`${base}/journal`).send({
      date: daysAgo(2), description: 'Komisioni mujor i bankës', post: true,
      lines: [{ accountId: acc['5600'], debit: '4.50' }, { accountId: acc['1110'], credit: '4.50' }],
    }), 'komisioni');

    // Pagat: dy punonjës dhe lista e muajit të kaluar, e postuar dhe e paguar
    const emp = (body: object) => ok(http.post(`${base}/payroll/employees`).send(body), 'punonjësi');
    await emp({ firstName: 'Arta', lastName: 'Berisha', personalNo: '1100000001', position: 'Shitëse', startDate: daysAgo(400), grossSalary: '650', iban: 'XK051212012345678906' });
    await emp({ firstName: 'Blerim', lastName: 'Morina', personalNo: '1100000002', position: 'Magazinier', startDate: daysAgo(200), grossSalary: '550', employeePensionRate: '7' });
    const prev = new Date();
    prev.setDate(1);
    prev.setMonth(prev.getMonth() - 1);
    const run = await ok(http.post(`${base}/payroll/runs`).send({ year: prev.getFullYear(), month: prev.getMonth() + 1 }), 'lista e pagave');
    await ok(http.post(`${base}/payroll/runs/${run.id}/post`), 'postimi i pagave');
    await ok(http.post(`${base}/payroll/runs/${run.id}/pay`).send({ what: 'net', date: daysAgo(new Date().getDate() - 1), moneyAccountId: acc['1110'] }), 'pagesa e pagave');

    console.log('Të dhënat demo u krijuan.');
    console.log(`Kyçu në http://localhost:3000/login me ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
  } finally {
    await app.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
