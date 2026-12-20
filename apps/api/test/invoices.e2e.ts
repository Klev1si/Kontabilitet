import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';

let app: INestApplication;

async function registerAgent(firmName: string, email: string) {
  const agent = request.agent(app.getHttpServer());
  const r = await agent.post('/auth/register').send({ firmName, fullName: 'Test User', email, password: 'fjalekalim-i-gjate' });
  expect(r.status).toBe(201);
  return { agent, userId: r.body.userId as string, firmId: r.body.firmId as string };
}

describe('Faturat e shitjes dhe blerjes', () => {
  let http: ReturnType<typeof request.agent>;
  let firmId: string;
  let b: string; // biznesi i regjistruar për TVSH
  let acc: Record<string, string>;
  let customer: string;
  let supplier: string;

  const tb = async () => {
    const r = await http.get(`/businesses/${b}/reports/trial-balance?to=2026-12-31`);
    return Object.fromEntries(r.body.lines.map((l: { code: string; debit: string; credit: string }) => [l.code, [l.debit, l.credit]]));
  };

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    const owner = await registerAgent('Zyra Faturat', 'faturat@test.ks');
    http = owner.agent;
    firmId = owner.firmId;
    const biz = await http.post('/businesses').send({ firmId, name: 'Shpëtimi SH.P.K.', categoryKey: 'retail', vatRegistered: true });
    b = biz.body.id;
    const accounts = await http.get(`/businesses/${b}/accounts`);
    acc = Object.fromEntries(accounts.body.map((a: { code: string; id: string }) => [a.code, a.id]));
  });

  afterAll(async () => {
    await app?.close();
  });

  it('krijon klient dhe furnitor', async () => {
    const c = await http.post(`/businesses/${b}/partners`).send({ name: 'Klienti Alfa', nui: '810000001', email: '' });
    expect(c.status).toBe(201);
    customer = c.body.id;
    const s = await http.post(`/businesses/${b}/partners`).send({ name: 'Furnitori Beta', isCustomer: false, isSupplier: true });
    expect(s.status).toBe(201);
    supplier = s.body.id;
    const bad = await http.post(`/businesses/${b}/partners`).send({ name: 'X Y', nui: '123' });
    expect(bad.status).toBe(400);
    const suppliers = await http.get(`/businesses/${b}/partners?role=supplier`);
    expect(suppliers.body.map((p: { name: string }) => p.name)).toEqual(['Furnitori Beta']);
  });

  it('profili i fermerit lidhet vetëm me furnitorin dhe ruan identifikuesit veçmas', async () => {
    const url = `/businesses/${b}/partners`;
    const data = { name: 'Fermeri Test', isCustomer: false, farmerType: 'individual', farmerNumber: ' 0012 ', farmerTaxId: '0099' };
    expect((await http.post(url).send(data)).status).toBe(400);
    expect((await http.post(url).send({ ...data, isSupplier: true, farmerType: null })).status).toBe(400);
    const saved = await http.post(url).send({ ...data, isSupplier: true });
    expect(saved.status).toBe(201);
    const rows = await http.get(url + '?role=supplier');
    expect(rows.body).toContainEqual(expect.objectContaining({
      id: saved.body.id, farmerType: 'individual', farmerNumber: '0012', farmerTaxId: '0099',
    }));
  });

  it('fatura e shitjes: draft pa numër, totale me TVSH sipas normës', async () => {
    const r = await http.post(`/businesses/${b}/invoices`).send({
      kind: 'sales', partnerId: customer, issueDate: '2026-11-15', dueDate: '2026-11-30',
      lines: [
        { description: 'Mall A', accountId: acc['4100'], quantity: '3', unitPrice: '12.50', vatRate: 18 },
        { description: 'Mall B', accountId: acc['4100'], quantity: '2', unitPrice: '9.99', discountPercent: '10', vatRate: '8' },
      ],
    });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ status: 'draft', number: null, subtotal: '55.48', vatTotal: '8.19', total: '63.67' });
    expect(r.body.vatBreakdown).toEqual([
      { rate: '18', net: '37.50', vat: '6.75' },
      { rate: '8', net: '17.98', vat: '1.44' },
    ]);
    // Draftet nuk prekin librin kryesor
    expect((await tb())['1200']).toBeUndefined();
  });

  it('lëshimi jep numër rendor dhe poston regjistrimin kontabël', async () => {
    const list = await http.get(`/businesses/${b}/invoices?kind=sales&status=draft`);
    const id = list.body[0].id;
    const r = await http.post(`/businesses/${b}/invoices/${id}/issue`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'issued', number: '2026-0001', sequence: 1 });
    const entry = await http.get(`/businesses/${b}/journal/${r.body.journalEntryId}`);
    expect(entry.body).toMatchObject({ status: 'posted', source: 'invoice', description: 'Fatura e shitjes nr. 2026-0001 · Klienti Alfa' });
    const t = await tb();
    expect(t['1200']).toEqual(['63.67', '0.00']);
    expect(t['4100']).toEqual(['0.00', '55.48']);
    expect(t['2200']).toEqual(['0.00', '8.19']);

    const again = await http.post(`/businesses/${b}/invoices/${id}/issue`);
    expect(again.status).toBe(400);
  });

  it('fatura e lëshuar nuk ndryshohet as nga API as direkt në bazë', async () => {
    const [inv] = (await http.get(`/businesses/${b}/invoices?kind=sales&status=issued`)).body;
    const put = await http.put(`/businesses/${b}/invoices/${inv.id}`).send({
      kind: 'sales', partnerId: customer, issueDate: '2026-11-15',
      lines: [{ description: 'x', accountId: acc['4100'], quantity: 1, unitPrice: 1, vatRate: 18 }],
    });
    expect(put.status).toBe(400);
    expect((await http.delete(`/businesses/${b}/invoices/${inv.id}`)).status).toBe(400);
    // Storno direkte e regjistrimit të faturës nuk lejohet: anulohet fatura.
    const full = await http.get(`/businesses/${b}/invoices/${inv.id}`);
    expect((await http.post(`/businesses/${b}/journal/${full.body.journalEntryId}/reverse`).send({})).status).toBe(400);

    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('app.business_id', $1, true)`, [b]);
      await expect(c.query(`update invoices set total = 1, subtotal = 1, vat_total = 0 where id = $1`, [inv.id])).rejects.toThrow(/nuk mund të ndryshohet/);
      await c.query('rollback');
      await c.query('begin');
      await c.query(`select set_config('app.business_id', $1, true)`, [b]);
      await expect(c.query(`update invoice_lines set unit_price = 0 where invoice_id = $1`, [inv.id])).rejects.toThrow(/nuk mund të ndryshohet/);
      await c.query('rollback');
    } finally {
      await c.end();
    }
  });

  it('numrat e shitjeve vazhdojnë pa boshllëqe; draftet e fshira nuk marrin numër', async () => {
    const mk = (date: string) =>
      http.post(`/businesses/${b}/invoices`).send({
        kind: 'sales', partnerId: customer, issueDate: date,
        lines: [{ description: 'Shërbim', accountId: acc['4200'], quantity: 1, unitPrice: '100', vatRate: 18 }],
      });
    const d1 = await mk('2026-11-20');
    const d2 = await mk('2026-11-21');
    expect((await http.delete(`/businesses/${b}/invoices/${d1.body.id}`)).status).toBe(204);
    const i2 = await http.post(`/businesses/${b}/invoices/${d2.body.id}/issue`);
    expect(i2.body.number).toBe('2026-0002');
    // Viti i ri fillon nga 1
    const d3 = await mk('2027-01-02');
    const i3 = await http.post(`/businesses/${b}/invoices/${d3.body.id}/issue`);
    expect(i3.body.number).toBe('2027-0001');
  });

  it('fatura e blerjes: TVSH e zbritshme dhe kontroll i numrit të dyfishtë', async () => {
    const body = {
      kind: 'purchase', partnerId: supplier, issueDate: '2026-11-18', number: 'F-778',
      lines: [
        { description: 'Qiraja nëntor', accountId: acc['5300'], quantity: 1, unitPrice: '200', vatRate: 18 },
        { description: 'Mall për rishitje', accountId: acc['1300'], quantity: 10, unitPrice: '5', vatRate: 18 },
      ],
    };
    const r = await http.post(`/businesses/${b}/invoices`).send(body);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ number: 'F-778', subtotal: '250.00', vatTotal: '45.00', total: '295.00' });
    const dup = await http.post(`/businesses/${b}/invoices`).send(body);
    expect(dup.status).toBe(409);
    const issued = await http.post(`/businesses/${b}/invoices/${r.body.id}/issue`);
    expect(issued.status).toBe(200);
    expect(issued.body.number).toBe('F-778');
    const t = await tb();
    expect(t['5300']).toEqual(['200.00', '0.00']);
    expect(t['1300']).toEqual(['50.00', '0.00']);
    expect(t['1400']).toEqual(['45.00', '0.00']);
    expect(t['2100']).toEqual(['0.00', '295.00']);
  });

  it('blerja pa numër të furnitorit nuk lëshohet', async () => {
    const r = await http.post(`/businesses/${b}/invoices`).send({
      kind: 'purchase', partnerId: supplier, issueDate: '2026-11-18',
      lines: [{ description: 'x', accountId: acc['5900'], quantity: 1, unitPrice: '10', vatRate: 0 }],
    });
    expect(r.status).toBe(201);
    const i = await http.post(`/businesses/${b}/invoices/${r.body.id}/issue`);
    expect(i.status).toBe(400);
    expect(i.body.message).toContain('numrin e faturës së furnitorit');
  });

  it('refuzon llogari të gabuara dhe norma TVSH të panjohura', async () => {
    const wrongAcc = await http.post(`/businesses/${b}/invoices`).send({
      kind: 'sales', partnerId: customer, issueDate: '2026-11-18',
      lines: [{ description: 'x', accountId: acc['5300'], quantity: 1, unitPrice: '10', vatRate: 18 }],
    });
    expect(wrongAcc.status).toBe(400);
    expect(wrongAcc.body.message).toContain('llogaria 5300');
    const control = await http.post(`/businesses/${b}/invoices`).send({
      kind: 'purchase', partnerId: supplier, issueDate: '2026-11-18', number: 'Z1',
      lines: [{ description: 'x', accountId: acc['1400'], quantity: 1, unitPrice: '10', vatRate: 18 }],
    });
    expect(control.status).toBe(400);
    const rate = await http.post(`/businesses/${b}/invoices`).send({
      kind: 'sales', partnerId: customer, issueDate: '2026-11-18',
      lines: [{ description: 'x', accountId: acc['4100'], quantity: 1, unitPrice: '10', vatRate: 20 }],
    });
    expect(rate.status).toBe(400);
  });

  it('anulimi stornon regjistrimin dhe e mban faturën në arkiv', async () => {
    const [inv] = (await http.get(`/businesses/${b}/invoices?kind=sales&status=issued&to=2026-11-16`)).body;
    expect(inv.number).toBe('2026-0001');
    const r = await http.post(`/businesses/${b}/invoices/${inv.id}/cancel`).send({ date: '2026-11-25' });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('cancelled');
    expect(r.body.reversalEntryId).toBeTruthy();
    const rev = await http.get(`/businesses/${b}/journal/${r.body.reversalEntryId}`);
    expect(rev.body).toMatchObject({ date: '2026-11-25', reversalOf: r.body.journalEntryId, description: 'Anulim i faturës nr. 2026-0001' });
    const t = await tb();
    // 1200: 63.67 nga fatura 1 + 118.00 nga fatura 2 në debi; storno 63.67 në kredi
    expect(t['1200']).toEqual(['181.67', '63.67']);
    expect((await http.post(`/businesses/${b}/invoices/${inv.id}/cancel`).send({})).status).toBe(400);
    // Numri i anuluar nuk ripërdoret
    const next = await http.post(`/businesses/${b}/invoices`).send({
      kind: 'sales', partnerId: customer, issueDate: '2026-11-28',
      lines: [{ description: 'y', accountId: acc['4100'], quantity: 1, unitPrice: '1', vatRate: 18 }],
    });
    expect((await http.post(`/businesses/${b}/invoices/${next.body.id}/issue`)).body.number).toBe('2026-0003');
  });

  it('lëshimi në periudhë të mbyllur refuzohet dhe nuk lë gjurmë', async () => {
    const d = await http.post(`/businesses/${b}/invoices`).send({
      kind: 'sales', partnerId: customer, issueDate: '2026-09-10',
      lines: [{ description: 'Vonë', accountId: acc['4100'], quantity: 1, unitPrice: '10', vatRate: 18 }],
    });
    expect((await http.post(`/businesses/${b}/periods/2026/9/close`)).status).toBe(200);
    const r = await http.post(`/businesses/${b}/invoices/${d.body.id}/issue`);
    expect(r.status).toBe(400);
    expect(r.body.message).toContain('mbyllur');
    const after = await http.get(`/businesses/${b}/invoices/${d.body.id}`);
    expect(after.body).toMatchObject({ status: 'draft', number: null, journalEntryId: null });
  });

  it('biznesi pa TVSH: shitjet me 0%, blerjet me TVSH në kosto', async () => {
    const biz = await http.post('/businesses').send({ firmId, name: 'Zanati i Vogël', categoryKey: 'individual', vatRegistered: false });
    const nb = biz.body.id;
    const accs = Object.fromEntries((await http.get(`/businesses/${nb}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    const p = (await http.post(`/businesses/${nb}/partners`).send({ name: 'Partneri', isSupplier: true })).body.id;
    const sale = await http.post(`/businesses/${nb}/invoices`).send({
      kind: 'sales', partnerId: p, issueDate: '2026-11-10',
      lines: [{ description: 'x', accountId: accs['4200'], quantity: 1, unitPrice: '50', vatRate: 18 }],
    });
    expect(sale.status).toBe(400);
    expect(sale.body.message).toContain('TVSH 0%');
    const buy = await http.post(`/businesses/${nb}/invoices`).send({
      kind: 'purchase', partnerId: p, issueDate: '2026-11-10', number: 'A1',
      lines: [{ description: 'Material', accountId: accs['5900'], quantity: 1, unitPrice: '100', vatRate: 18 }],
    });
    await http.post(`/businesses/${nb}/invoices/${buy.body.id}/issue`);
    const t = (await http.get(`/businesses/${nb}/reports/trial-balance`)).body.lines;
    expect(t.map((l: { code: string; debit: string; credit: string }) => [l.code, l.debit, l.credit])).toEqual([
      ['2100', '0.00', '118.00'],
      ['5900', '118.00', '0.00'],
    ]);
  });

  it('ruan numrin origjinal nga drafti deri në lëshim dhe refuzon dublikatat', async () => {
    const base = `/businesses/${b}/invoices`;
    const body = {
      kind: 'sales', partnerId: customer, issueDate: '2026-11-25', number: 'A-1/2026',
      lines: [{ description: 'Shitje e importuar', accountId: acc['4100'], quantity: 1, unitPrice: '10', vatRate: 18 }],
    };
    const draft = await http.post(base).send(body).expect(201);
    expect(draft.body.number).toBe(body.number);
    await http.put(`${base}/${draft.body.id}`).send(body).expect(200);
    const found = await http.get(base + '/check-number').query({ number: 'a-1 / 2026' }).expect(200);
    expect(found.body.duplicate.id).toBe(draft.body.id);
    await http.post(base).send({ ...body, number: 'a-1 / 2026' }).expect(409);
    const issued = await http.post(`${base}/${draft.body.id}/issue`).expect(200);
    expect(issued.body).toMatchObject({ number: body.number, sequence: null, status: 'issued' });
    await http.post(base).send(body).expect(409);
    const reserved = await http.post(base).send({ ...body, number: '2026-0004' }).expect(201);
    await http.put(`${base}/${reserved.body.id}`).send(body).expect(409);
    const auto = await http.post(base).send({ ...body, number: null }).expect(201);
    expect((await http.post(`${base}/${auto.body.id}/issue`).expect(200)).body.number).toBe('2026-0005');
  });

  it('lejet: klienti lexon faturat, por nuk krijon; zyra tjetër nuk i sheh', async () => {
    const client = await registerAgent('Klienti i Faturave', 'klient-fatura@test.ks');
    await http.post(`/businesses/${b}/members`).send({ userId: client.userId, roleKey: 'client_owner' });
    const list = await client.agent.get(`/businesses/${b}/invoices`);
    expect(list.status).toBe(200);
    expect(list.body.length).toBeGreaterThan(0);
    const create = await client.agent.post(`/businesses/${b}/invoices`).send({
      kind: 'sales', partnerId: customer, issueDate: '2026-11-18',
      lines: [{ description: 'x', accountId: acc['4100'], quantity: 1, unitPrice: '10', vatRate: 18 }],
    });
    expect(create.status).toBe(403);

    const other = await registerAgent('Zyra e Huaj', 'huaj-fatura@test.ks');
    expect((await other.agent.get(`/businesses/${b}/invoices`)).status).toBe(404);
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
      const r = await c.query('select (select count(*) from invoices)::int as i, (select count(*) from partners)::int as p');
      expect(r.rows[0]).toEqual({ i: 0, p: 0 });
    } finally {
      await c.end();
    }
  });
});
