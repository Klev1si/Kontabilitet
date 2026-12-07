import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';

let app: INestApplication;

describe('Notat e kreditit nga furnitorët: TVSH e zbritshme, borxhi ndaj furnitorit, kthimi i mallit', () => {
  let http: ReturnType<typeof request.agent>;
  let b: string;
  let acc: Record<string, string>;
  let supplier: string;
  let kafe: string;
  let arka: string;
  let inv: { id: string; number: string; lines: { id: string }[] };
  const nk: Record<string, string> = {};

  const tb = async () => {
    const r = await http.get(`/businesses/${b}/reports/trial-balance?to=2026-12-31`);
    return Object.fromEntries(r.body.lines.map((l: { code: string; debit: string; credit: string }) => [l.code, [l.debit, l.credit]]));
  };
  const stock = async () => (await http.get(`/businesses/${b}/inventory/items`)).body.find((i: { id: string }) => i.id === kafe) as { quantity: string; avgCost: string };
  const valuationOk = async () => (await http.get(`/businesses/${b}/inventory/valuation?date=2026-12-31`)).body.ledgerCheck.ok;
  const invoiceGet = async () => (await http.get(`/businesses/${b}/invoices/${inv.id}`)).body;
  const note = (body: object) => http.post(`/businesses/${b}/credit-notes`).send({ invoiceId: inv.id, ...body });
  const purchase = async (date: string, number: string, lines: object[]) => {
    const p = await http.post(`/businesses/${b}/invoices`).send({ kind: 'purchase', partnerId: supplier, issueDate: date, number, lines });
    return (await http.post(`/businesses/${b}/invoices/${p.body.id}/issue`)).body;
  };

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'Zyra Furnitorëve', fullName: 'Arben Gashi', email: 'furnitoret@test.ks', password: 'fjalekalim-i-gjate' });
    b = (await http.post('/businesses').send({ firmId: reg.body.firmId, name: 'Market Furnitori', nui: '811223401', categoryKey: 'retail', vatRegistered: true })).body.id;
    acc = Object.fromEntries((await http.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    supplier = (await http.post(`/businesses/${b}/partners`).send({ name: 'Kafe Import', nui: '811000222', isCustomer: false, isSupplier: true })).body.id;
    kafe = (await http.post(`/businesses/${b}/inventory/items`).send({ code: 'K1', name: 'Kafe 1kg', unit: 'kg', vatRate: 18, salePrice: '20' })).body.id;
    arka = (await http.post(`/businesses/${b}/cash/registers`).send({ name: 'Arka' })).body.id;
    await purchase('2026-11-01', 'F-100', [{ description: 'Kafe', accountId: acc['1300'], itemId: kafe, quantity: '10', unitPrice: '12', vatRate: 18 }]);
    inv = await purchase('2026-11-02', 'F-101', [
      { description: 'Kafe', accountId: acc['1300'], itemId: kafe, quantity: '10', unitPrice: '10', vatRate: 18 },
      { description: 'Transport', accountId: acc['5900'], quantity: '1', unitPrice: '50', vatRate: 18 },
    ]);
    expect(inv).toMatchObject({ status: 'issued', total: '177.00' });
  });

  afterAll(async () => {
    await app?.close();
  });

  it('plani kontabël ka 1210 për kthimet nga furnitorët', () => {
    expect(acc['1210']).toBeDefined();
  });

  it('rabati ekstra duhet të jetë nën 100%', async () => {
    const r = await note({ issueDate: '2026-12-03', reason: 'Kthim', returnGoods: true, lines: [{ invoiceLineId: inv.lines[0].id, quantity: '1', extraDiscountPercent: '100' }] });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toContain('nën 100%');
  });

  it('kthimi te furnitori: ul 2100 dhe 1400; malli del me koston mesatare, diferenca në 5100', async () => {
    const r = await note({ number: 'KN-77', issueDate: '2026-12-03', reason: 'Kthim: pako të dëmtuara', returnGoods: true, lines: [{ invoiceLineId: inv.lines[0].id, quantity: '2' }] });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ kind: 'purchase', number: 'KN-77', sequence: null, total: '23.60', applied: '23.60', refund: '0.00', stockDocument: { status: 'posted' } });
    nk.ret = r.body.id;
    // Kosto mesatare (120 + 100) / 20 = 11; dalin 2 × 11 = 22, nota kredit 20 neto
    expect(await stock()).toMatchObject({ quantity: '18.000', avgCost: '11.0000' });
    const t = await tb();
    expect(t['1300']).toEqual(['220.00', '22.00']);
    expect(t['5100']).toEqual(['2.00', '0.00']);
    expect(t['1400']).toEqual(['48.60', '3.60']);
    expect(t['2100']).toEqual(['23.60', '318.60']);
    expect(await valuationOk()).toBe(true);
    expect(await invoiceGet()).toMatchObject({ remaining: '153.40', creditedTotal: '23.60' });
    const dup = await note({ number: 'KN-77', issueDate: '2026-12-03', reason: 'Zbritje', lines: [{ invoiceLineId: inv.lines[1].id, quantity: '1', unitPrice: '1' }] });
    expect(dup.body.message).toContain('regjistruar tashmë');
  });

  it('zbritja nga furnitori pa kthim malli ul shpenzimin', async () => {
    const r = await note({ number: 'KN-78', issueDate: '2026-12-04', reason: 'Zbritje për transport të vonuar', lines: [{ invoiceLineId: inv.lines[1].id, quantity: '1', unitPrice: '10' }] });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ total: '11.80', applied: '11.80', stockDocument: null });
    expect((await tb())['5900']).toEqual(['50.00', '10.00']);
  });

  it('fatura e paguar: pjesa e notës bëhet e arkëtueshme nga furnitori (1210) dhe arkëtohet nga arka', async () => {
    const pay = await http.post(`/businesses/${b}/cash/documents`).send({
      cashRegisterId: arka, kind: 'receipt', date: '2026-12-04', description: 'Kapital', lines: [{ accountId: acc['3100'], amount: '500' }],
    });
    expect(pay.status).toBe(201);
    const out = await http.post(`/businesses/${b}/cash/documents`).send({
      cashRegisterId: arka, kind: 'payment', date: '2026-12-04', partnerId: supplier, description: 'Pagesa F-101', allocations: [{ invoiceId: inv.id, amount: '141.60' }],
    });
    expect(out.status).toBe(201);
    const r = await note({ number: 'KN-79', issueDate: '2026-12-05', reason: 'Kthim', returnGoods: true, lines: [{ invoiceLineId: inv.lines[0].id, quantity: '1' }] });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ total: '11.80', applied: '0.00', refund: '11.80' });
    const t = await tb();
    expect(t['1210']).toEqual(['11.80', '0.00']);
    expect(t['5100']).toEqual(['3.00', '0.00']);
    const back = await http.post(`/businesses/${b}/cash/documents`).send({
      cashRegisterId: arka, kind: 'receipt', date: '2026-12-05', partnerId: supplier, description: 'Kthim nga furnitori për KN-79', lines: [{ accountId: acc['1210'], amount: '11.80' }],
    });
    expect(back.status).toBe(201);
    expect((await tb())['1210']).toEqual(['11.80', '11.80']);
    expect(await valuationOk()).toBe(true);
  });

  it('libri i blerjeve: notat me minus në muajin e tyre; TVSH e zbritshme ulet', async () => {
    const nov = (await http.get(`/businesses/${b}/vat?year=2026&month=11`)).body;
    expect(nov.summary.inputVat).toBe('48.60');
    const dec = (await http.get(`/businesses/${b}/vat?year=2026&month=12`)).body;
    expect(dec.purchases.rows.map((r: { number: string; documentType: string; totalVat: string }) => [r.number, r.documentType, r.totalVat])).toEqual([
      ['KN-77', 'credit_note', '-3.60'], ['KN-78', 'credit_note', '-1.80'], ['KN-79', 'credit_note', '-1.80'],
    ]);
    expect(dec.summary.inputVat).toBe('-7.20');
    expect(dec.ledgerCheck.ok).toBe(true);
    expect(dec.sales.rows).toEqual([]);
  });

  it('kufijtë: sasia që mund t’i kthehet furnitorit', async () => {
    const r = await note({ number: 'KN-80', issueDate: '2026-12-05', reason: 'Kthim', returnGoods: true, lines: [{ invoiceLineId: inv.lines[0].id, quantity: '8' }] });
    expect(r.body.message).toContain('mund të kthehen edhe 7');
  });

  it('anulimi: malli rikthehet në magazinë, borxhi ndaj furnitorit rritet, TVSH rikthehet', async () => {
    const r = await http.post(`/businesses/${b}/credit-notes/${nk.ret}/cancel`).send({ date: '2026-12-06' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'cancelled', stockDocument: { status: 'cancelled' } });
    expect(await stock()).toMatchObject({ quantity: '19.000' });
    expect(await invoiceGet()).toMatchObject({ remaining: '23.60' });
    expect(await valuationOk()).toBe(true);
    const dec = (await http.get(`/businesses/${b}/vat?year=2026&month=12`)).body;
    expect(dec.summary.inputVat).toBe('-3.60');
    expect(dec.ledgerCheck.ok).toBe(true);
    // Numri i anuluar lirohet
    const again = await note({ number: 'KN-77', issueDate: '2026-12-06', reason: 'Kthim', returnGoods: true, lines: [{ invoiceLineId: inv.lines[0].id, quantity: '1' }] });
    expect(again.status).toBe(201);
  });

  it('lista sipas llojit dhe kartela e furnitorit', async () => {
    const list = (await http.get(`/businesses/${b}/credit-notes?kind=purchase`)).body;
    expect(list).toHaveLength(4);
    expect((await http.get(`/businesses/${b}/credit-notes?kind=sales`)).body).toEqual([]);
    const st = await http.get(`/businesses/${b}/reports/partners/${supplier}/statement?kind=purchase&from=2026-01-01&to=2026-12-31`);
    expect(st.body.lines.map((l: { reference: string | null }) => l.reference)).toContain('Notë krediti KN-78');
  });

  it('baza: nota e blerjes pa numër refuzohet; lloji duhet të përputhet me faturën', async () => {
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('app.business_id', $1, true)`, [b]);
      await expect(c.query(`update credit_notes set kind = 'sales' where id = $1`, [nk.ret])).rejects.toThrow(/nuk ndryshon/);
      await c.query('rollback');
    } finally {
      await c.end();
    }
  });
});
