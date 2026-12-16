import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { onboardMockDevice } from './fiscal-helper';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';
process.env.FISCAL_PROVIDER ??= 'mock';

let app: INestApplication;

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');

describe('Importi i ekstrakteve bankare dhe barazimi', () => {
  let http: ReturnType<typeof request.agent>;
  let biz: string;
  let acc: Record<string, string>;
  let customer: string;
  let supplier: string;
  let sale1: { id: string; number: string };
  let sale2: { id: string; number: string };
  let purchase: { id: string };
  let manualPayment: string;
  let statementId: string;
  const base = () => `/businesses/${biz}`;
  const tb = async () => {
    const r = await http.get(`${base()}/reports/trial-balance`);
    return Object.fromEntries(r.body.lines.map((l: { code: string; debit: string; credit: string }) => [l.code, { d: l.debit, c: l.credit }]));
  };
  const csv = () =>
    [
      'Ekstrakti i llogarisë;;;;;;;',
      'Data;Data e valutës;Përshkrimi;Pala;IBAN;Referenca;Debi;Kredi;Bilanci',
      `05.11.2026;05.11.2026;Pagesë për faturën ${sale1.number};Klienti A SH.P.K.;XK05 1212 0123 4567 8906;TRF-1;;118,00;1.118,00`,
      '06.11.2026;06.11.2026;Pagesë fatura B-1;Furnitori B;XK05 1301 0000 0000 0001;OUT-7;236,00;;882,00',
      '07.11.2026;07.11.2026;Provizion për transfer;;;;1,50;;880,50',
      '08.11.2026;08.11.2026;Transfer i paidentifikuar;Dikush;;;;40,00;920,50',
      '09.11.2026;09.11.2026;Pagesë;KLIENTI A SHPK;XK05 1212 0123 4567 8906;TRF-2;;59,00;979,50',
    ].join('\n');

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'Zyra', fullName: 'Pronari', email: 'banka@test.ks', password: 'fjalekalim-i-gjate' });
    const b = await http.post('/businesses').send({ firmId: reg.body.firmId, name: 'Dyqani', categoryKey: 'retail', nui: '811999333', vatRegistered: true });
    biz = b.body.id;
    await onboardMockDevice(http, biz);
    const accounts = await http.get(`${base()}/accounts`);
    acc = Object.fromEntries(accounts.body.map((a: { code: string; id: string }) => [a.code, a.id]));
    customer = (await http.post(`${base()}/partners`).send({ kind: 'customer', name: 'Klienti A SH.P.K.' })).body.id;
    supplier = (await http.post(`${base()}/partners`).send({ kind: 'supplier', name: 'Furnitori B' })).body.id;
    const sale = (price: string) =>
      http.post(`${base()}/invoices`).send({
        kind: 'sale', partnerId: customer, issueDate: '2026-11-01', issue: true,
        lines: [{ description: 'Mall', quantity: '1', unitPrice: price, vatRate: '18', accountId: acc['4100'] }],
      });
    sale1 = (await sale('100')).body; // 118.00
    sale2 = (await sale('50')).body; // 59.00
    purchase = (
      await http.post(`${base()}/invoices`).send({
        kind: 'purchase', partnerId: supplier, issueDate: '2026-11-02', number: 'B-1', issue: true,
        lines: [{ description: 'Mallra', quantity: '1', unitPrice: '200', vatRate: '18', accountId: acc['1300'] }],
      })
    ).body; // 236.00
    // Pagesa te furnitori është regjistruar me dorë para importit: nuk duhet të dyfishohet.
    const pay = await http.post(`${base()}/payments`).send({
      kind: 'disbursement', partnerId: supplier, date: '2026-11-06', amount: '236', moneyAccountId: acc['1110'],
      allocations: [{ invoiceId: purchase.id, amount: '236' }],
    });
    expect(pay.status, JSON.stringify(pay.body)).toBe(201);
    manualPayment = pay.body.id;
    // Bilanci fillestar i bankës 1000 (kapitali)
    const e = await http.post(`${base()}/journal`).send({
      date: '2026-11-01', description: 'Kapitali fillestar', post: true,
      lines: [{ accountId: acc['1110'], debit: '1000', credit: '0' }, { accountId: acc['3100'], debit: '0', credit: '1000' }],
    });
    expect(e.status, JSON.stringify(e.body)).toBe(201);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('parapamja gjen kolonat dhe rreshtat', async () => {
    const r = await http.post(`${base()}/bank/preview`).send({ fileName: 'nentor.csv', content: b64(csv()), moneyAccountId: acc['1110'] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.format).toBe('csv');
    expect(r.body.lines).toHaveLength(5);
    expect(r.body.duplicates).toBe(0);
    expect(r.body.openingBalance).toBe('1000.00');
    expect(r.body.closingBalance).toBe('979.50');
  });

  it('importon dhe sugjeron barazimet', async () => {
    const r = await http.post(`${base()}/bank/statements`).send({ fileName: 'nentor.csv', content: b64(csv()), moneyAccountId: acc['1110'] });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    statementId = r.body.id;
    expect(r.body).toMatchObject({ lineCount: 5, dateFrom: '2026-11-05', dateTo: '2026-11-09', closingBalance: '979.50' });
    const [l1, l2, l3, l4] = r.body.lines;
    expect(l1.suggestions[0]).toMatchObject({ type: 'new_payment', partnerId: customer, allocations: [{ invoiceId: sale1.id, amount: '118.00' }] });
    expect(l2.suggestions[0]).toMatchObject({ type: 'payment', paymentId: manualPayment });
    expect(l3.suggestions[0]).toMatchObject({ type: 'entry', accountCode: '5600' });
    expect(l4.suggestions).toEqual([]);
    expect(r.body.autoCount).toBe(4);
  });

  it('i njëjti skedar ose të njëjtat rreshta nuk importohen dy herë', async () => {
    const again = await http.post(`${base()}/bank/statements`).send({ fileName: 'nentor.csv', content: b64(csv()), moneyAccountId: acc['1110'] });
    expect(again.status).toBe(409);
    const overlap = await http.post(`${base()}/bank/statements`).send({ fileName: 'nentor2.csv', content: b64(csv() + '\n'), moneyAccountId: acc['1110'] });
    expect(overlap.status).toBe(409);
    expect(overlap.body.message).toMatch(/importuar më parë/);
  });

  it('konfirmon të sigurtat: pagesa të reja, lidhje me pagesën ekzistuese, provizioni', async () => {
    const r = await http.post(`${base()}/bank/statements/${statementId}/auto-reconcile`).send({});
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.reconciled).toBe(4);
    const lines = r.body.statement.lines;
    expect(lines.map((l: { status: string }) => l.status)).toEqual(['reconciled', 'reconciled', 'reconciled', 'open', 'reconciled']);
    expect(lines[1]).toMatchObject({ paymentId: manualPayment, createdPayment: false });
    expect(lines[0].createdPayment).toBe(true);
    const i1 = await http.get(`${base()}/invoices/${sale1.id}`);
    expect(i1.body).toMatchObject({ balance: '0.00' });
    const i2 = await http.get(`${base()}/invoices/${sale2.id}`);
    expect(i2.body).toMatchObject({ balance: '0.00' });
    const t = await tb();
    // 1000 + 118 − 236 − 1.50 + 59 = 939.50 (40 € e paidentifikuar ende e hapur)
    expect(t['1110']).toEqual({ d: '1177.00', c: '237.50' });
    expect(t['5600']).toEqual({ d: '1.50', c: '0.00' });
    expect(r.body.statement.ledgerBalance).toBe('939.50');
    expect(r.body.statement.difference).toBe('40.00');
  });

  it('rreshti i paidentifikuar postohet si avans dhe IBAN-i mësohet', async () => {
    const st = await http.get(`${base()}/bank/statements/${statementId}`);
    const open = st.body.lines.find((l: { status: string }) => l.status === 'open');
    const r = await http.post(`${base()}/bank/lines/${open.id}/reconcile`).send({ type: 'new_payment', partnerId: customer, allocations: [] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.status).toBe('reconciled');
    const pay = await http.get(`${base()}/payments/${r.body.paymentId}`);
    expect(pay.body).toMatchObject({ kind: 'receipt', amount: '40.00', unallocated: '40.00', date: '2026-11-08' });
    const after = await http.get(`${base()}/bank/statements/${statementId}`);
    expect(after.body.difference).toBe('0.00');
  });

  it('nuk lejon barazim të gabuar', async () => {
    const st = await http.get(`${base()}/bank/statements/${statementId}`);
    const rec = st.body.lines[0];
    const twice = await http.post(`${base()}/bank/lines/${rec.id}/reconcile`).send({ type: 'entry', accountId: acc['5900'] });
    expect(twice.status).toBe(400);
  });

  it('zhbërja anulon pagesën e krijuar, kurse pagesën ekzistuese vetëm e shkëput', async () => {
    const st = await http.get(`${base()}/bank/statements/${statementId}`);
    const [l1, l2, l3] = st.body.lines;
    const u1 = await http.post(`${base()}/bank/lines/${l1.id}/reopen`);
    expect(u1.status, JSON.stringify(u1.body)).toBe(200);
    expect(u1.body).toMatchObject({ status: 'open', paymentId: null });
    const p1 = await http.get(`${base()}/payments/${l1.paymentId}`);
    expect(p1.body.status).toBe('cancelled');
    const u2 = await http.post(`${base()}/bank/lines/${l2.id}/reopen`);
    expect(u2.status).toBe(200);
    const p2 = await http.get(`${base()}/payments/${manualPayment}`);
    expect(p2.body.status).toBe('posted');
    const u3 = await http.post(`${base()}/bank/lines/${l3.id}/reopen`);
    expect(u3.status).toBe(200);
    const t = await tb();
    expect(t['5600']).toEqual({ d: '1.50', c: '1.50' });
    // Barazimi manual me pagesën ekzistuese
    const again = await http.post(`${base()}/bank/lines/${l2.id}/reconcile`).send({ type: 'payment', paymentId: manualPayment });
    expect(again.status, JSON.stringify(again.body)).toBe(200);
  });

  it('anulimi i pagesës nga Pagesat e rihap rreshtin e bankës', async () => {
    const st = await http.get(`${base()}/bank/statements/${statementId}`);
    const l2 = st.body.lines[1];
    const c = await http.post(`${base()}/payments/${manualPayment}/cancel`).send({ reason: 'Gabim' });
    expect(c.status).toBe(200);
    const after = await http.get(`${base()}/bank/statements/${statementId}`);
    expect(after.body.lines[1]).toMatchObject({ id: l2.id, status: 'open', paymentId: null });
  });

  it('injorimi kërkon arsye; ekstrakti me barazime nuk fshihet', async () => {
    const st = await http.get(`${base()}/bank/statements/${statementId}`);
    const open = st.body.lines.find((l: { status: string }) => l.status === 'open');
    expect((await http.post(`${base()}/bank/lines/${open.id}/ignore`).send({ reason: '' })).status).toBe(400);
    const ig = await http.post(`${base()}/bank/lines/${open.id}/ignore`).send({ reason: 'Transfer mes llogarive' });
    expect(ig.body.status).toBe('ignored');
    const del = await http.delete(`${base()}/bank/statements/${statementId}`);
    expect(del.status).toBe(400);
    const list = await http.get(`${base()}/bank/statements`);
    expect(list.body[0]).toMatchObject({ id: statementId, ignored: 1 });
  });

  it('regjistrimi i bankës nuk stornohet nga Regjistrimet', async () => {
    const st = await http.get(`${base()}/bank/statements/${statementId}`);
    const fee = st.body.lines[2];
    const r = await http.post(`${base()}/bank/lines/${fee.id}/reconcile`).send({ type: 'entry', accountId: acc['5600'] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const rev = await http.post(`${base()}/journal/${r.body.journalEntryId}/reverse`).send({});
    expect(rev.status).toBe(400);
  });

  it('biznesi tjetër nuk e sheh ekstraktin', async () => {
    const other = request.agent(app.getHttpServer());
    const reg = await other.post('/auth/register').send({ firmName: 'Zyra Tjetër', fullName: 'Tjetri', email: 'tjeter-banka@test.ks', password: 'fjalekalim-i-gjate' });
    expect(reg.status, JSON.stringify(reg.body)).toBe(201);
    expect((await other.get(`${base()}/bank/statements/${statementId}`)).status).toBe(404);
  });
});
