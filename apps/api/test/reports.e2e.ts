import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let app: INestApplication;

/**
 * 2025: kapital 1000 në pajisje, shitje 100+18 (2025-0001), blerje 50+9 nga KEK.
 * 2026: shitje 200+36 (2026-0001), shitje 50+9 (2026-0002) e anuluar më 03-05,
 *       arkëtim 118 + 100 më 02-01, pagesë 30 për KEK më 02-10.
 */
describe('Raportet: pasqyra e të ardhurave, bilanci, kartelat, mosha e borxheve', () => {
  let http: ReturnType<typeof request.agent>;
  let b: string;
  let acc: Record<string, string>;
  let hotel: string;
  const inv: Record<string, string> = {};
  const base = () => `/businesses/${b}/reports`;

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'Zyra Raporte', fullName: 'Test', email: 'raporte@test.ks', password: 'fjalekalim-i-gjate' });
    b = (await http.post('/businesses').send({ firmId: reg.body.firmId, name: 'Shërbime', categoryKey: 'retail', vatRegistered: true })).body.id;
    acc = Object.fromEntries((await http.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    hotel = (await http.post(`/businesses/${b}/partners`).send({ name: 'Hotel Prishtina' })).body.id;
    const kek = (await http.post(`/businesses/${b}/partners`).send({ name: 'KEK', isCustomer: false, isSupplier: true })).body.id;

    const je = await http.post(`/businesses/${b}/journal`).send({
      date: '2025-03-01', description: 'Pajisje si kapital', post: true,
      lines: [{ accountId: acc['1600'], debit: '1000' }, { accountId: acc['3100'], credit: '1000' }],
    });
    expect(je.status).toBe(201);

    const line = (price: number, account: string) => [{ description: 'Test', accountId: acc[account], quantity: 1, unitPrice: price, vatRate: 18 }];
    const issue = async (key: string, body: object) => {
      inv[key] = (await http.post(`/businesses/${b}/invoices`).send(body)).body.id;
      expect((await http.post(`/businesses/${b}/invoices/${inv[key]}/issue`)).status).toBe(200);
    };
    await issue('s25', { kind: 'sales', partnerId: hotel, issueDate: '2025-05-10', dueDate: '2025-05-20', lines: line(100, '4100') });
    await issue('p25', { kind: 'purchase', partnerId: kek, number: 'KEK-1', issueDate: '2025-06-01', lines: line(50, '5400') });
    await issue('s26', { kind: 'sales', partnerId: hotel, issueDate: '2026-01-10', dueDate: '2026-02-09', lines: line(200, '4200') });
    await issue('s26b', { kind: 'sales', partnerId: hotel, issueDate: '2026-03-01', lines: line(50, '4100') });
    expect((await http.post(`/businesses/${b}/invoices/${inv.s26b}/cancel`).send({ date: '2026-03-05' })).status).toBe(200);

    const arka = (await http.post(`/businesses/${b}/cash/registers`).send({ name: 'Arka' })).body.id;
    const receipt = await http.post(`/businesses/${b}/cash/documents`).send({
      cashRegisterId: arka, kind: 'receipt', date: '2026-02-01', description: 'Pagesë faturash',
      allocations: [{ invoiceId: inv.s25, amount: '118' }, { invoiceId: inv.s26, amount: '100' }],
    });
    expect(receipt.status).toBe(201);
    const pay = await http.post(`/businesses/${b}/cash/documents`).send({
      cashRegisterId: arka, kind: 'payment', date: '2026-02-10', description: 'KEK pjesërisht', allocations: [{ invoiceId: inv.p25, amount: '30' }],
    });
    expect(pay.status).toBe(201);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('pasqyra e të ardhurave 2026 me krahasim me 2025', async () => {
    const r = await http.get(`${base()}/income-statement?from=2026-01-01&to=2026-12-31&compare=1`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ previousFrom: '2025-01-01', previousTo: '2025-12-31', grossProfit: '200.00', netResult: '200.00', previousNetResult: '50.00' });
    const [revenue, cogs, expenses] = r.body.groups;
    expect(revenue).toMatchObject({ total: '200.00', previous: '100.00' });
    // 4100: shitja e anuluar del zero këtë vit, por shfaqet sepse ka vlerë vitin e kaluar
    expect(revenue.lines.map((l: { code: string; amount: string; previous: string }) => [l.code, l.amount, l.previous])).toEqual([
      ['4100', '0.00', '100.00'], ['4200', '200.00', '0.00'],
    ]);
    expect(cogs.lines).toEqual([]);
    expect(expenses).toMatchObject({ total: '0.00', previous: '50.00' });
  });

  it('pa krahasim nuk ka kolonë të vitit të kaluar; data e gabuar refuzohet', async () => {
    const r = await http.get(`${base()}/income-statement?from=2025-01-01&to=2025-12-31`);
    expect(r.body).toMatchObject({ netResult: '50.00', previousFrom: null });
    expect(r.body.groups[0].lines[0]).not.toHaveProperty('previous');
    expect((await http.get(`${base()}/income-statement?from=2026-02-01&to=2026-01-01`)).status).toBe(400);
  });

  it('bilanci në fund të 2026: rezultati i 2025 dhe i 2026 në kapital, aktivi = pasivi', async () => {
    const r = await http.get(`${base()}/balance-sheet?date=2026-12-31`);
    expect(r.status).toBe(200);
    const pick = (gs: { lines: { code: string; name: string; amount: string }[] }[]) => gs.flatMap((g) => g.lines.map((l) => [l.code || l.name, l.amount]));
    expect(pick(r.body.assets)).toEqual([['1600', '1000.00'], ['1100', '188.00'], ['1200', '136.00'], ['1400', '9.00']]);
    expect(pick(r.body.liabilities)).toEqual([['2100', '29.00'], ['2200', '54.00']]);
    expect(pick(r.body.equity)).toEqual([
      ['3100', '1000.00'], ['Rezultati i viteve të kaluara (pa u mbyllur)', '50.00'], ['Rezultati i vitit 2026', '200.00'],
    ]);
    expect(r.body).toMatchObject({ totalAssets: '1333.00', totalLiabilitiesAndEquity: '1333.00', balanced: true });
  });

  it('bilanci në fund të 2025: vetëm rezultati i vitit', async () => {
    const r = await http.get(`${base()}/balance-sheet?date=2025-12-31`);
    expect(r.body).toMatchObject({ totalAssets: '1127.00', totalLiabilitiesAndEquity: '1127.00', balanced: true });
    expect(r.body.equity[0].lines.map((l: { name: string }) => l.name)).toEqual(['Kapitali i pronarit', 'Rezultati i vitit 2025']);
  });

  it('kartela e llogarisë 1200: saldo fillestare, lëvizjet dhe saldo pas çdo rreshti', async () => {
    const r = await http.get(`${base()}/accounts/${acc['1200']}/ledger?from=2026-01-01&to=2026-12-31`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ opening: '118.00', totalDebit: '295.00', totalCredit: '277.00', closing: '136.00', account: { code: '1200' } });
    expect(r.body.lines[0]).toMatchObject({ date: '2026-01-10', debit: '236.00', balance: '354.00', source: 'invoice' });
    expect(r.body.lines.at(-1)).toMatchObject({ date: '2026-03-05', credit: '59.00', balance: '136.00' });
    expect((await http.get(`${base()}/accounts/${hotel}/ledger?from=2026-01-01&to=2026-12-31`)).status).toBe(404);
  });

  it('kartela e klientit: fatura, pagesa, anulimi, saldo', async () => {
    const r = await http.get(`${base()}/partners/${hotel}/statement?kind=sales&from=2026-01-01&to=2026-12-31`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ partner: { name: 'Hotel Prishtina' }, opening: '118.00', totalCharge: '295.00', totalSettle: '277.00', closing: '136.00' });
    expect(r.body.lines.map((l: { type: string; number: string; charge: string; settle: string; balance: string }) => [l.type, l.number, l.charge, l.settle, l.balance])).toEqual([
      ['invoice', '2026-0001', '236.00', '0.00', '354.00'],
      ['payment', '2025-0001', '0.00', '118.00', '236.00'],
      ['payment', '2026-0001', '0.00', '100.00', '136.00'],
      ['invoice', '2026-0002', '59.00', '0.00', '195.00'],
      ['cancellation', '2026-0002', '0.00', '59.00', '136.00'],
    ]);
    expect(r.body.lines[1].reference).toBe('MA-2026-0001');
  });

  it('mosha e borxheve: sipas afatit, e barazuar me 1200', async () => {
    const jan = (await http.get(`${base()}/aging?kind=sales&date=2026-01-31`)).body;
    expect(jan).toMatchObject({ total: '354.00', ledgerBalance: '354.00', difference: '0.00' });
    expect(jan.totals).toMatchObject({ current: '236.00', older: '118.00' });
    expect(jan.partners[0].invoices[0]).toMatchObject({ number: '2025-0001', daysOverdue: 256, bucket: 'older' });

    // Fatura e anuluar më 03-05 është ende e hapur më 03-03
    const mar3 = (await http.get(`${base()}/aging?kind=sales&date=2026-03-03`)).body;
    expect(mar3).toMatchObject({ total: '195.00', ledgerBalance: '195.00', difference: '0.00' });
    expect(mar3.totals).toMatchObject({ d30: '195.00', d60: '0.00' });

    const end = (await http.get(`${base()}/aging?kind=sales&date=2026-12-31`)).body;
    expect(end).toMatchObject({ total: '136.00', ledgerBalance: '136.00', difference: '0.00' });
    expect(end.totals.older).toBe('136.00');

    const pay = (await http.get(`${base()}/aging?kind=purchase&date=2026-12-31`)).body;
    expect(pay).toMatchObject({ total: '29.00', ledgerAccount: '2100', ledgerBalance: '29.00', difference: '0.00', partners: [expect.objectContaining({ partnerName: 'KEK' })] });
  });

  it('arkëtari nuk sheh raportet; një zyrë tjetër nuk e gjen biznesin', async () => {
    const cashier = request.agent(app.getHttpServer());
    const r = await cashier.post('/auth/register').send({ firmName: 'Firma e arkëtarit', fullName: 'Arkëtari', email: 'arketari-raporte@test.ks', password: 'fjalekalim-i-gjate' });
    expect(r.status).toBe(201);
    await http.post(`/businesses/${b}/members`).send({ userId: r.body.userId, roleKey: 'cashier' });
    expect((await cashier.get(`${base()}/balance-sheet?date=2026-12-31`)).status).toBe(403);
    expect((await cashier.get(`${base()}/aging?kind=sales&date=2026-12-31`)).status).toBe(403);

    const other = request.agent(app.getHttpServer());
    expect((await other.post('/auth/register').send({ firmName: 'Zyra tjetër', fullName: 'Tjetër', email: 'tjeter-raporte@test.ks', password: 'fjalekalim-i-gjate' })).status).toBe(201);
    expect((await other.get(`${base()}/balance-sheet?date=2026-12-31`)).status).toBe(404);
  });
});
