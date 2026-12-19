import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { periodBounds } from '../src/vat/vat.service';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';

let app: INestApplication;

describe('periodBounds', () => {
  it('muaji, viti i brishtë dhe afati më 20 të muajit pasues', () => {
    expect(periodBounds(2028, 2)).toEqual({ from: '2028-02-01', to: '2028-02-29', due: '2028-03-20' });
    expect(periodBounds(2026, 12)).toEqual({ from: '2026-12-01', to: '2026-12-31', due: '2027-01-20' });
  });
});

describe('TVSH: librat dhe përmbledhja mujore', () => {
  let http: ReturnType<typeof request.agent>;
  let firmId: string;
  let b: string;
  let acc: Record<string, string>;
  let customer: string;
  let supplier: string;

  const invoice = async (body: Record<string, unknown>, issue = true) => {
    const r = await http.post(`/businesses/${b}/invoices`).send(body);
    expect(r.status).toBe(201);
    if (!issue) return r.body;
    const i = await http.post(`/businesses/${b}/invoices/${r.body.id}/issue`);
    expect(i.status).toBe(200);
    return i.body;
  };
  const sale = (date: string, lines: [string, number, number][]) =>
    invoice({
      kind: 'sales', partnerId: customer, issueDate: date,
      lines: lines.map(([description, unitPrice, vatRate]) => ({ description, accountId: acc['4100'], quantity: 1, unitPrice, vatRate })),
    });

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    const agent = request.agent(app.getHttpServer());
    const r = await agent.post('/auth/register').send({ firmName: 'Zyra TVSH', fullName: 'Test', email: 'tvsh@test.ks', password: 'fjalekalim-i-gjate' });
    http = agent;
    firmId = r.body.firmId;
    b = (await http.post('/businesses').send({ firmId, name: 'Tregtia TVSH', categoryKey: 'retail', vatRegistered: true })).body.id;
    acc = Object.fromEntries((await http.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    customer = (await http.post(`/businesses/${b}/partners`).send({ name: 'Klienti; "Gama"', nui: '810000009' })).body.id;
    supplier = (await http.post(`/businesses/${b}/partners`).send({ name: 'Furnitori', isCustomer: false, isSupplier: true })).body.id;

    await sale('2026-10-30', [['Tetor', 100, 18]]); // muaj tjetër, nuk hyn në nëntor
    await sale('2026-11-05', [['A18', 100, 18], ['A8', 50, 8], ['A0', 30, 0]]);
    const bInv = await sale('2026-11-20', [['B', 200, 18]]);
    const cInv = await sale('2026-11-25', [['C', 10, 18]]);
    await invoice({
      kind: 'purchase', partnerId: supplier, issueDate: '2026-11-10', number: 'P1',
      lines: [{ description: 'Qiraja', accountId: acc['5300'], quantity: 1, unitPrice: 500, vatRate: 18 }],
    });
    await invoice({ // draft: nuk hyn në libër
      kind: 'purchase', partnerId: supplier, issueDate: '2026-11-11', number: 'P2',
      lines: [{ description: 'Draft', accountId: acc['5900'], quantity: 1, unitPrice: 999, vatRate: 18 }],
    }, false);
    // C anulohet në të njëjtin muaj; B në muajin pasues
    expect((await http.post(`/businesses/${b}/invoices/${cInv.id}/cancel`).send({ date: '2026-11-26' })).status).toBe(200);
    expect((await http.post(`/businesses/${b}/invoices/${bInv.id}/cancel`).send({ date: '2026-12-03' })).status).toBe(200);
    // TVSH e importit e paguar në doganë, regjistruar me dorë (jo me faturë)
    const j = await http.post(`/businesses/${b}/journal`).send({
      date: '2026-11-15', description: 'TVSH në import, deklarata doganore', post: true,
      lines: [{ accountId: acc['1400'], debit: '25' }, { accountId: acc['1110'], credit: '25' }],
    });
    expect(j.status).toBe(201);
  });

  it('eksporton të dy librat në shabllonet XLSX', async () => {
    for (const book of ['sales', 'purchase']) {
      await http.get(`/businesses/${b}/vat/edi/book?book=${book}&year=2026&month=11`).expect(200).expect('Content-Type', /spreadsheetml/);
    }
  });

  afterAll(async () => {
    await app?.close();
  });

  it('libri i shitjeve të nëntorit: anulimi në të njëjtin muaj del + dhe −', async () => {
    const r = await http.get(`/businesses/${b}/vat?year=2026&month=11`);
    expect(r.status).toBe(200);
    expect(r.body.period).toMatchObject({ from: '2026-11-01', to: '2026-11-30', due: '2026-12-20' });
    const rows = r.body.sales.rows.map((x: { number: string; event: string; total: string }) => [x.number, x.event, x.total]);
    expect(rows).toEqual([
      ['2026-0002', 'issued', '202.00'],
      ['2026-0003', 'issued', '236.00'],
      ['2026-0004', 'issued', '11.80'],
      ['2026-0004', 'cancelled', '-11.80'],
    ]);
    expect(r.body.sales.rows[0]).toMatchObject({ net18: '100.00', vat18: '18.00', net8: '50.00', vat8: '4.00', net0: '30.00', partnerNui: '810000009' });
    expect(r.body.sales.totals).toMatchObject({ net18: '300.00', vat18: '54.00', net8: '50.00', vat8: '4.00', net0: '30.00', totalVat: '58.00' });
  });

  it('përmbledhja: TVSH dalëse − hyrëse; teprica bartet', async () => {
    const r = await http.get(`/businesses/${b}/vat?year=2026&month=11`);
    expect(r.body.purchases.rows).toHaveLength(1);
    expect(r.body.summary).toMatchObject({
      taxable18: '300.00', outputVat18: '54.00', taxable8: '50.00', outputVat8: '4.00', zeroRated: '30.00',
      outputVat: '58.00', inputVat: '90.00', netVat: '-32.00', payable: '0.00', credit: '32.00',
    });
  });

  it('kontrolli me librin kryesor gjen TVSH-në e regjistruar pa faturë', async () => {
    const r = await http.get(`/businesses/${b}/vat?year=2026&month=11`);
    expect(r.body.ledgerCheck.ok).toBe(false);
    expect(r.body.ledgerCheck.accounts).toEqual([
      expect.objectContaining({ account: '2200', ledger: '58.00', books: '58.00', difference: '0.00' }),
      expect.objectContaining({ account: '1400', ledger: '115.00', books: '90.00', difference: '25.00' }),
    ]);
  });

  it('anulimi në muajin pasues zvogëlon TVSH-në e atij muaji, jo të nëntorit', async () => {
    const r = await http.get(`/businesses/${b}/vat?year=2026&month=12`);
    expect(r.body.sales.rows).toEqual([
      expect.objectContaining({ number: '2026-0003', event: 'cancelled', bookDate: '2026-12-03', invoiceDate: '2026-11-20', net18: '-200.00', vat18: '-36.00' }),
    ]);
    // Teprica e nëntorit (90 - 58 = 32) bartet: -36 - 32 = -68
    expect(r.body.summary).toMatchObject({ outputVat: '-36.00', carriedIn: '32.00', netVat: '-68.00', credit: '68.00', payable: '0.00' });
    expect(r.body.ledgerCheck.ok).toBe(true);
  });

  it('eksporti CSV për Excel', async () => {
    const r = await http.get(`/businesses/${b}/vat/book.csv?year=2026&month=11&book=sales`);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('text/csv');
    expect(r.headers['content-disposition']).toContain('libri-shitjeve-2026-11.csv');
    const text = r.text.replace(/^﻿/, '');
    const lines = text.trim().split('\r\n');
    expect(lines[0]).toBe('Nr.;Data e regjistrimit;Data e dokumentit;Nr. i dokumentit;Lloji;Blerësi;NUI;Nr. TVSH;Baza 18%;TVSH 18%;Baza 8%;TVSH 8%;Baza 0%;Të liruara;Gjithsej baza;Gjithsej TVSH;TVSH e pazbritshme;Totali');
    expect(lines[1]).toBe('1;2026-11-05;2026-11-05;2026-0002;Faturë;"Klienti; ""Gama""";810000009;;100,00;18,00;50,00;4,00;30,00;0,00;180,00;22,00;0,00;202,00');
    expect(lines[4]).toContain(';Anulim;');
    expect(lines[4]).toContain('-11,80');
    expect(lines.at(-1)).toBe(';;;;;Gjithsej;;;300,00;54,00;50,00;4,00;30,00;0,00;380,00;58,00;0,00;438,00');
    expect(r.text.startsWith('﻿')).toBe(true);
  });

  it('refuzon muaj të pavlefshëm', async () => {
    expect((await http.get(`/businesses/${b}/vat?year=2026&month=13`)).status).toBe(400);
    expect((await http.get(`/businesses/${b}/vat/book.csv?year=2026&month=11&book=x`)).status).toBe(400);
  });

  it('biznesi pa TVSH nuk ka TVSH të zbritshme', async () => {
    const nb = (await http.post('/businesses').send({ firmId, name: 'Pa TVSH', categoryKey: 'services', vatRegistered: false })).body.id;
    const a = Object.fromEntries((await http.get(`/businesses/${nb}/accounts`)).body.map((x: { code: string; id: string }) => [x.code, x.id]));
    const p = (await http.post(`/businesses/${nb}/partners`).send({ name: 'Furnitori', isSupplier: true })).body.id;
    const inv = await http.post(`/businesses/${nb}/invoices`).send({
      kind: 'purchase', partnerId: p, issueDate: '2026-11-03', number: 'X1',
      lines: [{ description: 'Material', accountId: a['5900'], quantity: 1, unitPrice: 100, vatRate: 18 }],
    });
    await http.post(`/businesses/${nb}/invoices/${inv.body.id}/issue`);
    const r = await http.get(`/businesses/${nb}/vat?year=2026&month=11`);
    expect(r.body.business.vatRegistered).toBe(false);
    expect(r.body.purchases.totals.totalVat).toBe('18.00');
    expect(r.body.summary).toMatchObject({ inputVat: '0.00', netVat: '0.00' });
    expect(r.body.ledgerCheck.ok).toBe(true);
  });
});
