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

  it('libri i shitjeve sipas EDI: kolonat 12/14, K1, K2; kreditorja e lëshuar nuk del këtu', async () => {
    const r = await http.get(`${base()}/reports/vat-book?kind=sale&from=2026-11-01&to=2026-11-30`);
    expect(r.status).toBe(200);
    expect(r.body.columns.map((c: { key: string }) => c.key)).toEqual(['9', '10a', '10b', '10c', '10', '11', '12', '16', '20', '24', '28', 'K1', '14', '18', '22', '26', 'K2', '30']);
    expect(r.body.rows).toHaveLength(1);
    expect(r.body.rows[0]).toMatchObject({ no: 1, number: '2026-00001', partnerName: 'Klienti A', partnerId: '810000011', partnerVatNumber: '330000011', warnings: [] });
    expect(r.body.rows[0].values).toMatchObject({ '12': '100.00', '14': '50.00', K1: '18.00', K2: '4.00', '30': '22.00', '9': '0.00' });
    expect(r.body.totals).toMatchObject({ '12': '100.00', '14': '50.00', '30': '22.00' });
    const vat = await http.get(`${base()}/reports/vat?from=2026-11-01&to=2026-11-30`);
    expect(vat.body.sales.vat).toBe('20.20');
  });

  it('libri i blerjeve sipas EDI: blerja vendore te 43, kreditorja e lëshuar te 53', async () => {
    const r = await http.get(`${base()}/reports/vat-book?kind=purchase&from=2026-11-01&to=2026-11-30`);
    expect(r.body.rows).toHaveLength(2);
    expect(r.body.rows[0]).toMatchObject({ number: 'F-77', partnerName: 'Furnitori B', partnerId: '810000022' });
    expect(r.body.rows[0].values).toMatchObject({ '43': '40.00', K1: '7.20', '67': '7.20' });
    expect(r.body.rows[1]).toMatchObject({ number: 'KR-2026-00001', isCreditNote: true, originalNumber: '2026-00001' });
    expect(r.body.rows[1].values).toMatchObject({ '53': '10.00', K1: '1.80', '67': '1.80' });
    // Shitjet 22.00 − blerjet 9.00 = 13.00, sa TVSH e pagueshme neto e raportit të TVSH-së (20.20 − 7.20)
    expect(r.body.totals['67']).toBe('9.00');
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

  it('EDI: eksporti pa NUI merr kodin 3, investimi shkon te 47, Excel-i ngarkohet', async () => {
    const foreign = (await http.post(`${base()}/partners`).send({ kind: 'customer', name: 'Buyer GmbH' })).body.id;
    const exp = await http.post(`${base()}/invoices`).send({
      kind: 'sale', partnerId: foreign, issueDate: '2027-01-10', issue: true,
      lines: [{ description: 'Eksport', quantity: '1', unitPrice: '500', vatRate: '0', vatExemptionReason: 'Eksport', ediZeroCode: '11', accountId: acc['4100'] }],
    });
    expect(exp.status).toBe(201);
    const asset = await http.post(`${base()}/invoices`).send({
      kind: 'purchase', partnerId: supplier, number: 'F-90', issueDate: '2027-01-12', issue: true,
      lines: [{ description: 'Laptop', quantity: '1', unitPrice: '1000', vatRate: '18', accountId: acc['1600'] }],
    });
    expect(asset.status).toBe(201);
    const s = await http.get(`${base()}/reports/vat-book?kind=sale&from=2027-01-01&to=2027-01-31`);
    expect(s.body.rows[0]).toMatchObject({ partnerId: '3', warnings: [] });
    expect(s.body.rows[0].values).toMatchObject({ '11': '500.00', '30': '0.00' });
    const p = await http.get(`${base()}/reports/vat-book?kind=purchase&from=2027-01-01&to=2027-01-31`);
    expect(p.body.rows[0].values).toMatchObject({ '47': '1000.00', K1: '180.00' });

    const x = await http.get(`${base()}/reports/vat-book/edi.xlsx?kind=purchase&from=2027-01-01&to=2027-01-31`).buffer(true)
      .parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect(x.status).toBe(200);
    expect(x.headers['content-disposition']).toContain('Libri-i-Blerjes-2027-01.xlsx');
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(x.body);
    const ws = wb.worksheets[0];
    // Titujt e shabllonit zyrtar mbeten në rreshtat 1–3; të dhënat nisin te rreshti 4
    expect(ws.getRow(2).getCell(5).value).toBe('Numri Fiskal i shitësit');
    expect(ws.getRow(3).getCell(7).value).toBe('[31]');
    expect(ws.getRow(3).getCell(14).value).toBe('[47]');
    expect(ws.getRow(4).getCell(3).value).toBe('F-90');
    expect(ws.getRow(4).getCell(5).value).toBe('810000022');
    expect(ws.getRow(4).getCell(14).value).toBe(1000); // [47]
    expect(ws.getRow(4).getCell(19).value).toMatchObject({ formula: '(K4+L4+M4+N4+O4+P4+Q4+R4)*18%', result: 180 }); // [K1]
    expect(ws.getRow(5).getCell(3).value).toBeNull();

    const empty = await http.get(`${base()}/reports/vat-book/edi.xlsx?kind=sale&from=2027-02-01&to=2027-02-28`).buffer(true)
      .parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    const wb2 = new ExcelJS.Workbook();
    await wb2.xlsx.load(empty.body);
    expect(wb2.worksheets[0].getRow(4).getCell(5).value).toBe('0');
    expect(wb2.worksheets[0].getRow(3).getCell(24).value).toBe('[30]');
  });

  it('mbyllja e vitit: fitimi kalon te 3200, pasqyra e të ardhurave mbetet, rihapja e kthen', async () => {
    const draft = await entry('2026-12-10', [['5600', '1', '0'], ['1110', '0', '1']], false);
    let o = await http.get(`${base()}/year-closings/2026`);
    expect(o.status).toBe(200);
    expect(o.body).toMatchObject({ year: 2026, closed: null, netResult: '98.00', draftEntries: 1, retainedAccount: { code: '3200' } });
    expect((await http.post(`${base()}/year-closings/2026/close`)).status).toBe(400);
    await http.delete(`${base()}/journal/${draft.body.id}`);

    const c = await http.post(`${base()}/year-closings/2026/close`);
    expect(c.status).toBe(200);
    expect(c.body.netResult).toBe('98.00');
    expect((await http.post(`${base()}/year-closings/2026/close`)).status).toBe(400);
    const e = await http.get(`${base()}/journal/${c.body.entryId}`);
    const byCode = Object.fromEntries(e.body.lines.map((l: { accountCode: string; debit: string; credit: string }) => [l.accountCode, [l.debit, l.credit]]));
    expect(byCode).toEqual({ '4100': ['140.00', '0.00'], '5600': ['0.00', '2.00'], '5900': ['0.00', '40.00'], '3200': ['0.00', '98.00'] });
    expect((await http.post(`${base()}/journal/${c.body.entryId}/reverse`)).status).toBe(400);

    const is = await http.get(`${base()}/reports/income-statement?from=2026-01-01&to=2026-12-31`);
    expect(is.body).toMatchObject({ totalRevenue: '140.00', totalExpenses: '42.00', netResult: '98.00' });
    const bs = await http.get(`${base()}/reports/balance-sheet?asOf=2026-12-31`);
    const eq = Object.fromEntries(bs.body.equity.map((x: { code: string; id: string; amount: string }) => [x.code || x.id, x.amount]));
    expect(eq).toEqual({ '3100': '1000.00', '3200': '98.00', 'result-prior': '30.00' });
    expect(bs.body.balanced).toBe(true);
    o = await http.get(`${base()}/year-closings/2026`);
    expect(o.body.closed).toMatchObject({ netResult: '98.00', closedByName: 'Test User' });

    expect((await http.post(`${base()}/periods/2026/12/close`)).status).toBe(200);
    expect((await http.post(`${base()}/year-closings/2026/reopen`)).status).toBe(400);
    expect((await http.post(`${base()}/periods/2026/12/reopen`)).status).toBe(200);
    expect((await http.post(`${base()}/year-closings/2026/reopen`)).status).toBe(200);
    const bs2 = await http.get(`${base()}/reports/balance-sheet?asOf=2026-12-31`);
    const eq2 = Object.fromEntries(bs2.body.equity.map((x: { code: string; id: string; amount: string }) => [x.code || x.id, x.amount]));
    expect(eq2).toEqual({ '3100': '1000.00', 'result-prior': '30.00', 'result-year': '98.00' });

    // Viti 2025 mbyllet; pastaj 2026 nuk ka më "rezultat të viteve të kaluara"
    expect((await http.post(`${base()}/year-closings/2025/close`)).body.netResult).toBe('30.00');
    expect((await http.post(`${base()}/year-closings/2026/close`)).status).toBe(200);
    const bs3 = await http.get(`${base()}/reports/balance-sheet?asOf=2026-12-31`);
    const eq3 = Object.fromEntries(bs3.body.equity.map((x: { code: string; id: string; amount: string }) => [x.code || x.id, x.amount]));
    expect(eq3).toEqual({ '3100': '1000.00', '3200': '128.00' });
    expect((await http.post(`${base()}/year-closings/2030/close`)).status).toBe(400);
  });
});
