import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';
process.env.FISCAL_PROVIDER ??= 'mock';

let app: INestApplication;

describe('Raportet dhe mbyllja e muajit', () => {
  let http: ReturnType<typeof request.agent>;
  let biz: string;
  let acc: Record<string, string>;
  let customer: string;
  let supplier: string;
  const base = () => `/businesses/${biz}`;
  const entry = (date: string, lines: [string, string, string][], post = true) =>
    http.post(`${base()}/journal`).send({
      date, description: 'Test', post,
      lines: lines.map(([code, debit, credit]) => ({ accountId: acc[code], debit, credit })),
    });

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'Zyra Raportet', fullName: 'Test User', email: 'raportet@test.ks', password: 'fjalekalim-i-gjate' });
    expect(reg.status).toBe(201);
    const b = await http.post('/businesses').send({ firmId: reg.body.firmId, name: 'Biznesi Raporte', categoryKey: 'wholesale', nui: '811000999', vatRegistered: true });
    biz = b.body.id;
    const accounts = await http.get(`${base()}/accounts`);
    acc = Object.fromEntries(accounts.body.map((a: { code: string; id: string }) => [a.code, a.id]));
    customer = (await http.post(`${base()}/partners`).send({ kind: 'customer', name: 'Klienti A', nui: '810000011', vatNumber: '330000011' })).body.id;
    supplier = (await http.post(`${base()}/partners`).send({ kind: 'supplier', name: 'Furnitori B', nui: '810000022' })).body.id;

    expect((await entry('2025-12-15', [['1100', '30', '0'], ['4900', '0', '30']])).status).toBe(201);
    expect((await entry('2026-10-01', [['1110', '1000', '0'], ['3100', '0', '1000']])).status).toBe(201);
    const sale = await http.post(`${base()}/invoices`).send({
      kind: 'sale', partnerId: customer, issueDate: '2026-11-05', issue: true,
      lines: [
        { description: 'Mall', quantity: '10', unitPrice: '10', vatRate: '18', accountId: acc['4100'] },
        { description: 'Ushqim', quantity: '1', unitPrice: '50', vatRate: '8', accountId: acc['4100'] },
      ],
    });
    expect(sale.body.grossTotal).toBe('172.00');
    const pur = await http.post(`${base()}/invoices`).send({
      kind: 'purchase', partnerId: supplier, number: 'F-77', issueDate: '2026-11-06', issue: true,
      lines: [{ description: 'Material', quantity: '1', unitPrice: '40', vatRate: '18', accountId: acc['5900'] }],
    });
    expect(pur.body.grossTotal).toBe('47.20');
    const cn = await http.post(`${base()}/invoices`).send({
      kind: 'sale', creditNoteOf: sale.body.id, partnerId: customer, issueDate: '2026-11-20', issue: true,
      lines: [{ description: 'Kthim', quantity: '1', unitPrice: '10', vatRate: '18', accountId: acc['4100'] }],
    });
    expect(cn.status).toBe(201);
    // Draft fature: paralajmërim te mbyllja, jo në raporte
    await http.post(`${base()}/invoices`).send({
      kind: 'sale', partnerId: customer, issueDate: '2026-11-25',
      lines: [{ description: 'Draft', quantity: '1', unitPrice: '999', vatRate: '18', accountId: acc['4100'] }],
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  it('pasqyra e të ardhurave për nëntorin', async () => {
    const r = await http.get(`${base()}/reports/income-statement?from=2026-11-01&to=2026-11-30`);
    expect(r.status).toBe(200);
    expect(r.body.revenue).toEqual([expect.objectContaining({ code: '4100', amount: '140.00' })]);
    expect(r.body.expenses).toEqual([expect.objectContaining({ code: '5900', amount: '40.00' })]);
    expect(r.body).toMatchObject({ totalRevenue: '140.00', totalExpenses: '40.00', netResult: '100.00' });
    const bad = await http.get(`${base()}/reports/income-statement?from=2026-12-01&to=2026-11-01`);
    expect(bad.status).toBe(400);
  });

  it('bilanci balancohet dhe ndan rezultatin e vitit nga vitet e kaluara', async () => {
    const r = await http.get(`${base()}/reports/balance-sheet?asOf=2026-11-30`);
    expect(r.status).toBe(200);
    const byCode = (xs: { code: string; id: string; amount: string }[]) => Object.fromEntries(xs.map((x) => [x.code || x.id, x.amount]));
    expect(byCode(r.body.assets)).toEqual({ '1100': '30.00', '1110': '1000.00', '1200': '160.20', '1400': '7.20' });
    expect(byCode(r.body.liabilities)).toEqual({ '2100': '47.20', '2200': '20.20' });
    expect(byCode(r.body.equity)).toEqual({ '3100': '1000.00', 'result-prior': '30.00', 'result-year': '100.00' });
    expect(r.body).toMatchObject({ totalAssets: '1197.40', totalLiabilitiesAndEquity: '1197.40', balanced: true });
  });

  it('libri i shitjeve: rresht për faturë, kreditorja me minus', async () => {
    const r = await http.get(`${base()}/reports/vat-book?kind=sale&from=2026-11-01&to=2026-11-30`);
    expect(r.status).toBe(200);
    expect(r.body.rows).toHaveLength(2);
    expect(r.body.rows[0]).toMatchObject({ no: 1, number: '2026-00001', partnerName: 'Klienti A', partnerNui: '810000011', partnerVatNumber: '330000011', net18: '100.00', vat18: '18.00', net8: '50.00', vat8: '4.00', net0: '0.00', gross: '172.00' });
    expect(r.body.rows[1]).toMatchObject({ isCreditNote: true, number: 'KR-2026-00001', originalNumber: '2026-00001', net18: '-10.00', vat18: '-1.80', gross: '-11.80' });
    expect(r.body.totals).toEqual({ net18: '90.00', vat18: '16.20', net8: '50.00', vat8: '4.00', net0: '0.00', gross: '160.20' });
    const vat = await http.get(`${base()}/reports/vat?from=2026-11-01&to=2026-11-30`);
    expect(vat.body.sales.vat).toBe('20.20');
  });

  it('libri i blerjeve', async () => {
    const r = await http.get(`${base()}/reports/vat-book?kind=purchase&from=2026-11-01&to=2026-11-30`);
    expect(r.body.rows).toEqual([expect.objectContaining({ number: 'F-77', partnerName: 'Furnitori B', net18: '40.00', vat18: '7.20', gross: '47.20' })]);
  });

  it('mbyllja e muajit: pasqyra, draftet bllokojnë, mbyllja dhe rihapja', async () => {
    const draft = await entry('2026-11-28', [['5600', '2', '0'], ['1110', '0', '2']], false);
    let o = await http.get(`${base()}/periods/overview?year=2026`);
    expect(o.status).toBe(200);
    expect(o.body.months).toHaveLength(12);
    expect(o.body.months[10]).toMatchObject({ month: 11, status: 'open', postedEntries: 3, draftEntries: 1, draftInvoices: 1, fiscalPending: 0 });

    expect((await http.post(`${base()}/periods/2026/11/close`)).status).toBe(400);
    expect((await http.delete(`${base()}/journal/${draft.body.id}`)).status).toBe(204);
    expect((await http.post(`${base()}/periods/2026/11/close`)).status).toBe(200);
    o = await http.get(`${base()}/periods/overview?year=2026`);
    expect(o.body.months[10]).toMatchObject({ status: 'closed', closedByName: 'Test User' });
    expect(o.body.months[10].closedAt).toBeTruthy();

    expect((await entry('2026-11-29', [['5600', '2', '0'], ['1110', '0', '2']])).status).toBe(400);
    expect((await http.post(`${base()}/periods/2026/11/reopen`)).status).toBe(200);
    expect((await http.post(`${base()}/periods/2026/11/reopen`)).status).toBe(400);
    expect((await entry('2026-11-29', [['5600', '2', '0'], ['1110', '0', '2']])).status).toBe(201);
  });
});
