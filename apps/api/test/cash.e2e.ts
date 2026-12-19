import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';

let app: INestApplication;

describe('Arka: mandatet, pagesat e faturave dhe libri i arkës', () => {
  let http: ReturnType<typeof request.agent>;
  let b: string;
  let acc: Record<string, string>;
  let arka: string;
  let sale: string;
  let purchase: string;
  let hotel: string;
  const docs: Record<string, string> = {};

  const tb = async () => {
    const r = await http.get(`/businesses/${b}/reports/trial-balance?to=2026-12-31`);
    return Object.fromEntries(r.body.lines.map((l: { code: string; debit: string; credit: string }) => [l.code, [l.debit, l.credit]]));
  };
  const doc = (body: object) => http.post(`/businesses/${b}/cash/documents`).send({ cashRegisterId: arka, ...body });

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'Zyra Arka', fullName: 'Test', email: 'arka@test.ks', password: 'fjalekalim-i-gjate' });
    b = (await http.post('/businesses').send({ firmId: reg.body.firmId, name: 'Dyqani', categoryKey: 'retail', vatRegistered: true })).body.id;
    acc = Object.fromEntries((await http.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    hotel = (await http.post(`/businesses/${b}/partners`).send({ name: 'Hotel Prishtina' })).body.id;
    const kek = (await http.post(`/businesses/${b}/partners`).send({ name: 'KEK', isCustomer: false, isSupplier: true })).body.id;
    const line = (price: number, account: string) => [{ description: 'Test', accountId: acc[account], quantity: 1, unitPrice: price, vatRate: 18 }];
    sale = (await http.post(`/businesses/${b}/invoices`).send({ kind: 'sales', partnerId: hotel, issueDate: '2026-11-02', lines: line(100, '4100') })).body.id;
    await http.post(`/businesses/${b}/invoices/${sale}/issue`);
    purchase = (await http.post(`/businesses/${b}/invoices`).send({ kind: 'purchase', partnerId: kek, number: 'KEK-9', issueDate: '2026-11-02', lines: line(200, '5400') })).body.id;
    await http.post(`/businesses/${b}/invoices/${purchase}/issue`);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('arka e parë merr 1100, e dyta 1101', async () => {
    const r = await http.post(`/businesses/${b}/cash/registers`).send({ name: 'Arka kryesore' });
    expect(r.status).toBe(201);
    expect(r.body.ledgerAccountId).toBe(acc['1100']);
    arka = r.body.id;
    const r2 = await http.post(`/businesses/${b}/cash/registers`).send({ name: 'Dyqani 2' });
    const a = (await http.get(`/businesses/${b}/accounts`)).body.find((x: { code: string }) => x.code === '1101');
    expect(a.name).toBe('Arka · Dyqani 2');
    expect(r2.body.ledgerAccountId).toBe(a.id);
    // Banka nuk lidhet me llogari arke
    expect((await http.post(`/businesses/${b}/bank/accounts`).send({ name: 'X', ledgerAccountId: acc['1100'] })).status).toBe(400);
  });

  it('arka bosh nuk paguan', async () => {
    const r = await doc({ kind: 'payment', date: '2026-11-03', description: 'Karburant', lines: [{ accountId: acc['5900'], amount: '10' }] });
    expect(r.status).toBe(400);
    expect(r.body.message).toContain('nuk mund të dalë në minus');
  });

  it('mandat arkëtimi: kapitali nga pronari, MA-2026-0001', async () => {
    const r = await doc({ kind: 'receipt', date: '2026-11-05', person: 'Pronari', description: 'Futje kapitali', lines: [{ accountId: acc['3100'], amount: '500' }] });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ number: 'MA-2026-0001', amount: '500.00', status: 'posted' });
    docs.capital = r.body.id;
    expect((await tb())['1100']).toEqual(['500.00', '0.00']);
  });

  it('arkëtimi i faturës: partneri merret nga fatura, fatura del e paguar', async () => {
    const r = await doc({ kind: 'receipt', date: '2026-11-06', description: 'Pagesë në dorë', allocations: [{ invoiceId: sale, amount: '118' }] });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ number: 'MA-2026-0002', partnerId: hotel, payments: [expect.objectContaining({ amount: '118.00' })] });
    docs.sale = r.body.id;
    const allocations = await http.get(`/businesses/${b}/payments`).expect(200);
    expect(allocations.body).toContainEqual(expect.objectContaining({ invoiceId: sale, amount: '118.00' }));
    const inv = (await http.get(`/businesses/${b}/invoices/${sale}`)).body;
    expect(inv).toMatchObject({ remaining: '0.00', payments: [expect.objectContaining({ cashNumber: 'MA-2026-0002', bankTransactionId: null })] });
  });

  it('mandat pagese: pjesë e faturës së blerjes dhe një shpenzim; numërim më vete MP', async () => {
    const r = await doc({ kind: 'payment', date: '2026-11-07', description: 'KEK', allocations: [{ invoiceId: purchase, amount: '200' }] });
    expect(r.body).toMatchObject({ number: 'MP-2026-0001' });
    const r2 = await doc({ kind: 'payment', date: '2026-11-08', person: 'Arben', description: 'Material pastrimi', lines: [{ accountId: acc['5900'], amount: '50' }] });
    expect(r2.body.number).toBe('MP-2026-0002');
    const t = await tb();
    expect(t['1100']).toEqual(['618.00', '250.00']);
    expect(t['2100']).toEqual(['200.00', '236.00']);
  });

  it('refuzon: drejtim i gabuar, bankë, 1200 pa faturë, TVSH, më shumë se ka arka', async () => {
    expect((await doc({ kind: 'receipt', date: '2026-11-08', description: 'Test', allocations: [{ invoiceId: purchase, amount: '1' }] })).body.message).toContain('paguan fatura shitjeje');
    const bank = await doc({ kind: 'payment', date: '2026-11-08', description: 'Depozitë', lines: [{ accountId: acc['1110'], amount: '10' }] });
    expect(bank.body.message).toContain('te Banka');
    expect((await doc({ kind: 'receipt', date: '2026-11-08', description: 'Test', lines: [{ accountId: acc['1200'], amount: '10' }] })).body.message).toContain('nuk përdoret në mandat');
    expect((await doc({ kind: 'payment', date: '2026-11-08', description: 'Test', lines: [{ accountId: acc['2200'], amount: '10' }] })).body.message).toContain('nuk përdoret në mandat');
    const over = await doc({ kind: 'payment', date: '2026-11-09', description: 'Test', lines: [{ accountId: acc['5900'], amount: '368.01' }] });
    expect(over.body.message).toContain('më 2026-11-09 saldo do ishte -0.01');
    // Me datë të vjetër: arka do dilte në minus më 2026-11-04
    const back = await doc({ kind: 'payment', date: '2026-11-04', description: 'Test', lines: [{ accountId: acc['5900'], amount: '1' }] });
    expect(back.body.message).toContain('më 2026-11-04');
  });

  it('anulimi: arkëtimi i kapitalit do e çonte arkën në minus; arkëtimi i faturës anulohet dhe fatura hapet sërish', async () => {
    const c1 = await http.post(`/businesses/${b}/cash/documents/${docs.capital}/cancel`).send({});
    expect(c1.status).toBe(400);
    expect(c1.body.message).toContain('minus');
    const c2 = await http.post(`/businesses/${b}/cash/documents/${docs.sale}/cancel`).send({ date: '2026-11-10' });
    expect(c2.status).toBe(200);
    expect(c2.body).toMatchObject({ status: 'cancelled', payments: [] });
    expect((await http.get(`/businesses/${b}/invoices/${sale}`)).body.remaining).toBe('118.00');
    expect((await http.post(`/businesses/${b}/cash/documents/${docs.sale}/cancel`).send({})).status).toBe(400);
  });

  it('libri i arkës: saldo fillestare, hyrje, dalje, storno dhe saldo përfundimtare', async () => {
    const r = await http.get(`/businesses/${b}/cash/registers/${arka}/book?from=2026-11-06&to=2026-11-30`);
    expect(r.body).toMatchObject({ opening: '500.00', inflow: '118.00', outflow: '368.00', closing: '250.00' });
    expect(r.body.rows.map((x: { documentNumber: string; inflow: string; outflow: string; balance: string; cancels: boolean }) =>
      [x.documentNumber, x.inflow, x.outflow, x.balance, x.cancels])).toEqual([
      ['MA-2026-0002', '118.00', '0.00', '618.00', false],
      ['MP-2026-0001', '0.00', '200.00', '418.00', false],
      ['MP-2026-0002', '0.00', '50.00', '368.00', false],
      ['MA-2026-0002', '0.00', '118.00', '250.00', true],
    ]);
    const regs = (await http.get(`/businesses/${b}/cash/registers`)).body;
    expect(regs.find((x: { id: string }) => x.id === arka)).toMatchObject({ ledgerCode: '1100', balance: '250.00' });
  });

  it('fatura e paguar me arkë nuk anulohet; mandati nuk stornohet nga regjistrimet', async () => {
    expect((await http.post(`/businesses/${b}/invoices/${purchase}/cancel`).send({})).status).toBe(400);
    const d = (await http.get(`/businesses/${b}/cash/documents?kind=payment`)).body[0];
    const full = (await http.get(`/businesses/${b}/cash/documents/${d.id}`)).body;
    expect(full.lines.map((l: { accountCode: string }) => l.accountCode)).toEqual(['1100', '5900']);
    expect((await http.post(`/businesses/${b}/journal/${full.journalEntryId}/reverse`).send({})).status).toBe(400);
  });

  it('baza: mandati nuk ndryshon dhe nuk fshihet', async () => {
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
      for (const [q, msg] of [[`update cash_documents set amount = 1 where id = $1`, /nuk ndryshon/], [`delete from cash_documents where id = $1`, /nuk fshihet/]] as const) {
        await c.query('begin');
        await c.query(`select set_config('app.business_id', $1, true)`, [b]);
        await expect(c.query(q, [docs.capital])).rejects.toThrow(msg);
        await c.query('rollback');
      }
    } finally {
      await c.end();
    }
  });

  it('arkëtari nuk bën mandate as sheh faturat; mbikëqyrësi derdh paratë në bankë; klienti vetëm sheh', async () => {
    const cashier = request.agent(app.getHttpServer());
    const r1 = await cashier.post('/auth/register').send({ firmName: 'Firma e arkëtarit', fullName: 'Arkëtari', email: 'arketari@test.ks', password: 'fjalekalim-i-gjate' });
    await http.post(`/businesses/${b}/members`).send({ userId: r1.body.userId, roleKey: 'cashier' });
    const doc = { cashRegisterId: arka, kind: 'receipt', date: '2026-11-12', description: 'Arkëtim', allocations: [{ invoiceId: sale, amount: '18' }] };
    expect((await cashier.post(`/businesses/${b}/cash/documents`).send(doc)).status).toBe(403);
    for (const path of ['invoices?kind=sales', 'cash/documents', `cash/registers/${arka}/book?from=2026-01-01&to=2026-12-31`, `cash/registers/${arka}/shifts`, 'cash/open-invoices', 'accounts']) {
      expect((await cashier.get(`/businesses/${b}/${path}`)).status, path).toBe(403);
    }
    expect((await cashier.post(`/businesses/${b}/cash/registers/${arka}/deposits`).send({ date: '2026-11-12', amount: '5' })).status).toBe(403);
    expect((await http.post(`/businesses/${b}/cash/documents`).send(doc)).status).toBe(201);

    // Mbikëqyrësi: sheh arkën dhe derdh paratë në bankë (1190 në tranzit), por nuk bën mandate
    const sup = request.agent(app.getHttpServer());
    const r3 = await sup.post('/auth/register').send({ firmName: 'Firma e mbikëqyrësit', fullName: 'Mbikëqyrësi', email: 'mbikeqyresi-arka@test.ks', password: 'fjalekalim-i-gjate' });
    await http.post(`/businesses/${b}/members`).send({ userId: r3.body.userId, roleKey: 'cash_supervisor' });
    expect((await sup.post(`/businesses/${b}/cash/documents`).send(doc)).status).toBe(403);
    expect((await sup.get(`/businesses/${b}/cash/open-invoices`)).status).toBe(403);
    expect((await sup.get(`/businesses/${b}/invoices?kind=sales`)).status).toBe(403);
    const reg = (await sup.get(`/businesses/${b}/cash/registers`)).body.find((r: { id: string }) => r.id === arka);
    const tooMuch = await sup.post(`/businesses/${b}/cash/registers/${arka}/deposits`).send({ date: '2026-11-12', amount: (Number(reg.balance) + 1).toFixed(2) });
    expect(tooMuch.status).toBe(400);
    expect(tooMuch.body.message).toMatch(/minus/);
    const banks = (await sup.get(`/businesses/${b}/cash/deposit-banks`)).body as { id: string; name: string }[];
    const dep = await sup.post(`/businesses/${b}/cash/registers/${arka}/deposits`).send({ date: '2026-11-12', amount: '10', bankAccountId: banks[0]?.id ?? null, reference: 'FD-77' });
    expect(dep.status).toBe(201);
    expect(dep.body).toMatchObject({ kind: 'payment', amount: '10.00' });
    expect(dep.body.description).toMatch(/Derdhje në bankë.*FD-77/);
    const after = (await sup.get(`/businesses/${b}/cash/registers`)).body.find((r: { id: string }) => r.id === arka);
    expect(Number(after.balance)).toBeCloseTo(Number(reg.balance) - 10, 2);
    const transit = (await http.get(`/businesses/${b}/accounts`)).body.find((a: { code: string }) => a.code === '1190');
    expect(transit).toBeTruthy();
    const tb = (await http.get(`/businesses/${b}/reports/trial-balance?from=2026-01-01&to=2026-12-31`)).body;
    expect(JSON.stringify(tb)).toContain('1190');

    const owner = request.agent(app.getHttpServer());
    const r2 = await owner.post('/auth/register').send({ firmName: 'Firma e pronarit', fullName: 'Pronari Klient', email: 'pronari-arka@test.ks', password: 'fjalekalim-i-gjate' });
    await http.post(`/businesses/${b}/members`).send({ userId: r2.body.userId, roleKey: 'client_owner' });
    expect((await owner.get(`/businesses/${b}/cash/documents`)).status).toBe(200);
    expect((await owner.post(`/businesses/${b}/cash/documents`).send({})).status).toBe(403);
  });
});
