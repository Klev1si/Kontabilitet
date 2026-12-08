import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';

let app: INestApplication;

describe('Importi: deklaratat doganore dhe TVSH e importit', () => {
  let http: ReturnType<typeof request.agent>;
  let firmId: string;
  let b: string;
  let acc: Record<string, string>;
  let invoiceId: string;
  let dudId: string;

  const tb = async (biz = b) => {
    const r = await http.get(`/businesses/${biz}/reports/trial-balance?to=2026-12-31`);
    return Object.fromEntries(r.body.lines.map((l: { code: string; debit: string; credit: string }) => [l.code, [l.debit, l.credit]]));
  };
  const dud = (over: Record<string, unknown> = {}) => ({
    number: 'DUD-2026-1234', date: '2026-11-05', purchaseInvoiceId: invoiceId,
    customsValue: '2000', duty: '200', vatBase18: '2200', vat18: '396',
    costAccountId: acc['1300'], creditAccountId: acc['2150'], ...over,
  });

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const r = await http.post('/auth/register').send({ firmName: 'Zyra Import', fullName: 'Test', email: 'import@test.ks', password: 'fjalekalim-i-gjate' });
    firmId = r.body.firmId;
    b = (await http.post('/businesses').send({ firmId, name: 'Importuesi SH.P.K.', categoryKey: 'wholesale', vatRegistered: true })).body.id;
    acc = Object.fromEntries((await http.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    const s = (await http.post(`/businesses/${b}/partners`).send({ name: 'Bosch GmbH', isCustomer: false, isSupplier: true })).body.id;
    // Fatura e furnitorit të huaj: pa TVSH
    const inv = await http.post(`/businesses/${b}/invoices`).send({
      kind: 'purchase', partnerId: s, issueDate: '2026-11-03', number: 'DE-1001',
      lines: [{ description: 'Vegla elektrike', accountId: acc['1300'], quantity: 1, unitPrice: '2000', vatRate: 0 }],
    });
    invoiceId = inv.body.id;
    expect((await http.post(`/businesses/${b}/invoices/${invoiceId}/issue`)).status).toBe(200);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('plani kontabël ka 2150 Detyrimet ndaj doganës', () => {
    expect(acc['2150']).toBeDefined();
  });

  it('refuzon TVSH që nuk përputhet me bazën, llogari të gabuara dhe shuma zero', async () => {
    const wrongVat = await http.post(`/businesses/${b}/customs`).send(dud({ vat18: '400' }));
    expect(wrongVat.status).toBe(400);
    expect(wrongVat.body.message).toContain('pritet rreth 396.00');
    expect((await http.post(`/businesses/${b}/customs`).send(dud({ creditAccountId: acc['5300'] }))).status).toBe(400);
    expect((await http.post(`/businesses/${b}/customs`).send(dud({ costAccountId: acc['2150'] }))).status).toBe(400);
    expect((await http.post(`/businesses/${b}/customs`).send(dud({ costAccountId: acc['1400'] }))).status).toBe(400);
    const zero = await http.post(`/businesses/${b}/customs`).send(dud({ duty: '0', vatBase18: '0', vat18: '0' }));
    expect(zero.status).toBe(400);
  });

  it('deklarata poston: Dt 1400 TVSH + Dt 1300 dogana / Kr 2150', async () => {
    const r = await http.post(`/businesses/${b}/customs`).send(dud());
    expect(r.status).toBe(201);
    dudId = r.body.id;
    expect(r.body).toMatchObject({ status: 'posted', total: '596.00' });
    const entry = await http.get(`/businesses/${b}/journal/${r.body.journalEntryId}`);
    expect(entry.body).toMatchObject({ status: 'posted', source: 'customs', description: 'Deklaratë doganore nr. DUD-2026-1234' });
    const t = await tb();
    expect(t['1400']).toEqual(['396.00', '0.00']);
    expect(t['1300']).toEqual(['2200.00', '0.00']); // 2000 malli + 200 dogana
    expect(t['2150']).toEqual(['0.00', '596.00']);
    expect((await http.post(`/businesses/${b}/customs`).send(dud())).status).toBe(409);
    const list = await http.get(`/businesses/${b}/customs`);
    expect(list.body[0]).toMatchObject({ number: 'DUD-2026-1234', invoiceNumber: 'DE-1001', supplierName: 'Bosch GmbH' });
  });

  it('TVSH e importit hyn në librin e blerjeve dhe në përmbledhje; kontrolli përputhet', async () => {
    const r = await http.get(`/businesses/${b}/vat?year=2026&month=11`);
    expect(r.body.purchases.rows.map((x: { documentType: string; number: string; net18: string; vat18: string; net0: string }) =>
      [x.documentType, x.number, x.net0, x.net18, x.vat18])).toEqual([
      ['invoice', 'DE-1001', '2000.00', '0.00', '0.00'],
      ['customs', 'DUD-2026-1234', '0.00', '2200.00', '396.00'],
    ]);
    expect(r.body.summary).toMatchObject({ importVat: '396.00', inputVat: '396.00', inputVat18: '396.00', netVat: '-396.00', credit: '396.00' });
    expect(r.body.ledgerCheck.ok).toBe(true);
    const csv = await http.get(`/businesses/${b}/vat/book.csv?year=2026&month=11&book=purchase`);
    expect(csv.text).toContain(';DUD-2026-1234;Deklaratë doganore;Dogana e Kosovës;;;2200,00;396,00;');
  });

  it('deklarata nuk ndryshohet as fshihet; regjistrimi nuk stornohet veçmas', async () => {
    const list = await http.get(`/businesses/${b}/customs`);
    expect((await http.post(`/businesses/${b}/journal/${list.body[0].journalEntryId}/reverse`).send({})).status).toBe(400);
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
      for (const q of [`update customs_declarations set vat_18 = 0, total = 200 where id = $1`, `delete from customs_declarations where id = $1`]) {
        await c.query('begin');
        await c.query(`select set_config('app.business_id', $1, true)`, [b]);
        await expect(c.query(q, [dudId])).rejects.toThrow(/nuk ndryshohet|nuk fshihet/);
        await c.query('rollback');
      }
    } finally {
      await c.end();
    }
  });

  it('anulimi në dhjetor: minus në librin e dhjetorit, nëntori nuk ndryshon', async () => {
    const r = await http.post(`/businesses/${b}/customs/${dudId}/cancel`).send({ date: '2026-12-02' });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('cancelled');
    expect((await http.post(`/businesses/${b}/customs/${dudId}/cancel`).send({})).status).toBe(400);
    const dec = await http.get(`/businesses/${b}/vat?year=2026&month=12`);
    expect(dec.body.purchases.rows).toEqual([
      expect.objectContaining({ documentType: 'customs', event: 'cancelled', net18: '-2200.00', vat18: '-396.00' }),
    ]);
    // Teprica e nëntorit (396) bartet në dhjetor dhe e mbulon TVSH-në që kthehet me anulimin
    expect(dec.body.summary).toMatchObject({ importVat: '-396.00', inputVat: '-396.00', carriedIn: '396.00', carriedInSource: 'books', netVat: '0.00', payable: '0.00' });
    expect(dec.body.ledgerCheck.ok).toBe(true);
    const nov = await http.get(`/businesses/${b}/vat?year=2026&month=11`);
    expect(nov.body.summary.importVat).toBe('396.00');
    // Pas anulimit, i njëjti numër mund të regjistrohet sërish (p.sh. i korrigjuar)
    const again = await http.post(`/businesses/${b}/customs`).send(dud({ date: '2026-12-03', duty: '180', vatBase18: '2180', vat18: '392.40' }));
    expect(again.status).toBe(201);
  });

  it('biznesi pa TVSH: TVSH e importit hyn në kosto, jo në 1400', async () => {
    const nb = (await http.post('/businesses').send({ firmId, name: 'Pa TVSH Import', categoryKey: 'retail', vatRegistered: false })).body.id;
    const a = Object.fromEntries((await http.get(`/businesses/${nb}/accounts`)).body.map((x: { code: string; id: string }) => [x.code, x.id]));
    const r = await http.post(`/businesses/${nb}/customs`).send({
      number: 'DUD-9', date: '2026-11-07', customsValue: '1000', duty: '100', vatBase18: '1100', vat18: '198',
      costAccountId: a['1300'], creditAccountId: a['1110'],
    });
    expect(r.status).toBe(201);
    const t = await tb(nb);
    expect(t['1300']).toEqual(['298.00', '0.00']);
    expect(t['1110']).toEqual(['0.00', '298.00']);
    expect(t['1400']).toBeUndefined();
    const v = await http.get(`/businesses/${nb}/vat?year=2026&month=11`);
    expect(v.body.summary).toMatchObject({ importVat: '0.00', inputVat: '0.00' });
    expect(v.body.ledgerCheck.ok).toBe(true);
  });

  it('klienti lexon, por nuk regjistron deklarata', async () => {
    const agent = request.agent(app.getHttpServer());
    const reg = await agent.post('/auth/register').send({ firmName: 'Klient Import', fullName: 'Klienti Import', email: 'klient-import@test.ks', password: 'fjalekalim-i-gjate' });
    expect(reg.status).toBe(201);
    await http.post(`/businesses/${b}/members`).send({ userId: reg.body.userId, roleKey: 'client_owner' });
    expect((await agent.get(`/businesses/${b}/customs`)).status).toBe(200);
    expect((await agent.post(`/businesses/${b}/customs`).send(dud({ number: 'X' }))).status).toBe(403);
  });
});
