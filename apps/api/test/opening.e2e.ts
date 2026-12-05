import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';

let app: INestApplication;

describe('Gjendja fillestare', () => {
  let http: ReturnType<typeof request.agent>;
  let firmId: string;
  let b: string;
  let acc: Record<string, string>;
  let hotel: string;
  let kek: string;
  let draft: Record<string, unknown>;

  const tb = async () => {
    const r = await http.get(`/businesses/${b}/reports/trial-balance?to=2026-12-31`);
    return Object.fromEntries(r.body.lines.map((l: { code: string; debit: string; credit: string }) => [l.code, [l.debit, l.credit]]));
  };
  const save = (body: object) => http.put(`/businesses/${b}/opening`).send(body);
  const post = () => http.post(`/businesses/${b}/opening/post`);

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'Zyra Fillestare', fullName: 'Test', email: 'fillestare@test.ks', password: 'fjalekalim-i-gjate' });
    firmId = reg.body.firmId;
    b = (await http.post('/businesses').send({ firmId, name: 'Biznesi që vjen nga një program tjetër', categoryKey: 'retail', vatRegistered: true })).body.id;
    acc = Object.fromEntries((await http.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    hotel = (await http.post(`/businesses/${b}/partners`).send({ name: 'Hotel Prishtina SH.A.', nui: '810555444' })).body.id;
    kek = (await http.post(`/businesses/${b}/partners`).send({ name: 'KEK SH.A.', isCustomer: false, isSupplier: true })).body.id;
    draft = {
      date: '2026-03-01',
      lines: [
        { accountId: acc['1110'], debit: '1000' },
        { accountId: acc['1100'], debit: '200' },
        { accountId: acc['1300'], debit: '5000' },
        { accountId: acc['2200'], credit: '300' },
        { accountId: acc['3100'], credit: '3000' },
      ],
      invoices: [
        { kind: 'sales', partnerId: hotel, number: '2026-0050', issueDate: '2026-02-15', dueDate: '2026-03-15', amount: '1180' },
        { kind: 'sales', partnerId: hotel, number: 'F-2025-889', issueDate: '2025-12-20', amount: '500' },
        { kind: 'purchase', partnerId: kek, number: 'KEK-0050', issueDate: '2026-02-20', amount: '800' },
      ],
    };
  });

  afterAll(async () => {
    await app?.close();
  });

  it('pa gjendje: statusi "none"', async () => {
    expect((await http.get(`/businesses/${b}/opening`)).body).toMatchObject({ status: 'none', date: null, firstEntryDate: null });
  });

  it('drafti ruhet edhe i pabalancuar; postimi tregon diferencën', async () => {
    const r = await save(draft);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'draft', date: '2026-03-01', totals: { debit: '7880.00', credit: '4100.00' } });
    const p = await post();
    expect(p.status).toBe(400);
    expect(p.body.message).toContain('diferenca 3780.00');
  });

  it('1200 dhe 2100 nuk shkruhen me dorë', async () => {
    await save({ ...draft, lines: [...(draft.lines as object[]), { accountId: acc['1200'], debit: '10' }, { accountId: acc['3200'], credit: '3790' }] });
    const p = await post();
    expect(p.status).toBe(400);
    expect(p.body.message).toContain('del nga faturat');
  });

  it('postimi: regjistrimi fillestar me 1200/2100 nga faturat', async () => {
    draft.lines = [...(draft.lines as object[]), { accountId: acc['3200'], credit: '3780' }];
    await save(draft);
    const p = await post();
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({ status: 'posted', journalEntryId: expect.any(String) });
    const t = await tb();
    expect(t['1200']).toEqual(['1680.00', '0.00']);
    expect(t['2100']).toEqual(['0.00', '800.00']);
    expect(t['1110']).toEqual(['1000.00', '0.00']);
    expect(t['3200']).toEqual(['0.00', '3780.00']);
    expect((await save(draft)).status).toBe(400);
  });

  it('faturat hapëse dalin në listë dhe numërimi i shitjeve vazhdon pas 2026-0050', async () => {
    const list = (await http.get(`/businesses/${b}/invoices?kind=sales`)).body;
    expect(list.filter((i: { opening: boolean }) => i.opening).map((i: { number: string; total: string }) => [i.number, i.total]).sort())
      .toEqual([['2026-0050', '1180.00'], ['F-2025-889', '500.00']]);
    const d = await http.post(`/businesses/${b}/invoices`).send({
      kind: 'sales', partnerId: hotel, issueDate: '2026-03-05',
      lines: [{ description: 'x', accountId: acc['4100'], quantity: 1, unitPrice: 100, vatRate: 18 }],
    });
    const i = await http.post(`/businesses/${b}/invoices/${d.body.id}/issue`);
    expect(i.body.number).toBe('2026-0051');
  });

  it('faturat hapëse nuk hyjnë në TVSH; saldo e vjetër e 2200 nuk prish kontrollin', async () => {
    const feb = (await http.get(`/businesses/${b}/vat?year=2026&month=2`)).body;
    expect(feb.sales.rows).toHaveLength(0);
    const mar = (await http.get(`/businesses/${b}/vat?year=2026&month=3`)).body;
    expect(mar.sales.rows.map((r: { number: string }) => r.number)).toEqual(['2026-0051']);
    expect(mar.ledgerCheck.ok).toBe(true);
  });

  it('fatura hapëse dhe regjistrimi fillestar nuk anulohen veçmas', async () => {
    const list = (await http.get(`/businesses/${b}/invoices?kind=purchase`)).body;
    const c = await http.post(`/businesses/${b}/invoices/${list[0].id}/cancel`).send({});
    expect(c.status).toBe(400);
    expect(c.body.message).toContain('Gjendja fillestare');
    const ob = (await http.get(`/businesses/${b}/opening`)).body;
    expect((await http.post(`/businesses/${b}/journal/${ob.journalEntryId}/reverse`).send({})).status).toBe(400);
  });

  it('pagesa e një fature hapëse përputhet nga banka; rihapja bllokohet derisa hiqet', async () => {
    const bank = (await http.post(`/businesses/${b}/bank/accounts`).send({ name: 'ProCredit' })).body;
    await http.post(`/businesses/${b}/bank/accounts/${bank.id}/import`).send({
      format: 'csv', content: 'Data;Pershkrimi;Shuma\n10.03.2026;Pagesa e fatures 2026-0050;1180,00', hasHeader: true,
      dateFormat: 'DD.MM.YYYY', decimal: ',', mapping: { date: 0, description: [1], amount: 2 },
    });
    const [tx] = (await http.get(`/businesses/${b}/bank/transactions`)).body;
    const old = (await http.get(`/businesses/${b}/invoices?kind=sales`)).body.find((i: { number: string }) => i.number === '2026-0050');
    expect(tx.suggestions[0].invoiceId).toBe(old.id);
    expect((await http.post(`/businesses/${b}/bank/transactions/${tx.id}/match`).send({ allocations: [{ invoiceId: old.id, amount: '1180' }] })).status).toBe(200);
    expect((await http.get(`/businesses/${b}/opening`)).body.paid).toEqual([{ invoiceId: old.id, number: '2026-0050', paid: '1180.00' }]);

    const r = await http.post(`/businesses/${b}/opening/reopen`);
    expect(r.status).toBe(400);
    expect(r.body.message).toContain('2026-0050');
    await http.post(`/businesses/${b}/bank/transactions/${tx.id}/unmatch`).send({});
  });

  it('rihapja: storno, faturat hapëse anulohen, drafti kthehet; postohet sërish me të njëjtat numra', async () => {
    const r = await http.post(`/businesses/${b}/opening/reopen`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'draft', journalEntryId: null, date: '2026-03-01' });
    expect(r.body.invoices).toHaveLength(3);
    let t = await tb();
    expect(t['3200']).toEqual(['3780.00', '3780.00']);
    const cancelled = (await http.get(`/businesses/${b}/invoices?kind=sales&status=cancelled`)).body;
    expect(cancelled.map((i: { number: string }) => i.number).sort()).toEqual(['2026-0050', 'F-2025-889']);

    // Ndryshim: fatura e KEK-ut ishte 850; diferenca në 3200
    const inv = draft.invoices as { amount: string }[];
    inv[2].amount = '850';
    draft.lines = (draft.lines as { accountId: string; credit?: string }[]).map((l) => (l.accountId === acc['3200'] ? { ...l, credit: '3730' } : l));
    expect((await save(draft)).status).toBe(200);
    expect((await post()).status).toBe(200);
    t = await tb();
    expect(t['2100']).toEqual(['800.00', '1650.00']);
    const open = (await http.get(`/businesses/${b}/bank/open-invoices?kind=purchase`)).body;
    expect(open.map((i: { number: string; remaining: string }) => [i.number, i.remaining])).toEqual([['KEK-0050', '850.00']]);
  });

  it('pagesa e TVSH-së në ATK nga banka nuk prish kontrollin e TVSH-së', async () => {
    const [bank] = (await http.get(`/businesses/${b}/bank/accounts`)).body;
    await http.post(`/businesses/${b}/bank/accounts/${bank.id}/import`).send({
      format: 'csv', content: 'Data;Pershkrimi;Shuma\n20.03.2026;ATK TVSH shkurt;-300,00', hasHeader: true,
      dateFormat: 'DD.MM.YYYY', decimal: ',', mapping: { date: 0, description: [1], amount: 2 },
    });
    const tx = (await http.get(`/businesses/${b}/bank/transactions?status=unmatched`)).body.find((t: { amount: string }) => t.amount === '-300.00');
    expect((await http.post(`/businesses/${b}/bank/transactions/${tx.id}/match`).send({ lines: [{ accountId: acc['2200'], amount: '300' }] })).status).toBe(200);
    const mar = (await http.get(`/businesses/${b}/vat?year=2026&month=3`)).body;
    expect(mar.ledgerCheck.ok).toBe(true);
    expect((await tb())['2200']).toEqual(['600.00', '618.00']); // me stornon e rihapjes
  });

  it('data e gjendjes nuk mund të jetë pas regjistrimeve ekzistuese', async () => {
    const b2 = (await http.post('/businesses').send({ firmId, name: 'Biznesi 2', categoryKey: 'retail', vatRegistered: true })).body.id;
    const a2 = Object.fromEntries((await http.get(`/businesses/${b2}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    await http.post(`/businesses/${b2}/journal`).send({
      date: '2026-02-10', description: 'Kapitali', post: true,
      lines: [{ accountId: a2['1100'], debit: '50' }, { accountId: a2['3100'], credit: '50' }],
    });
    await http.put(`/businesses/${b2}/opening`).send({ date: '2026-03-01', lines: [{ accountId: a2['1110'], debit: '10' }, { accountId: a2['3100'], credit: '10' }] });
    const p = await http.post(`/businesses/${b2}/opening/post`);
    expect(p.status).toBe(400);
    expect(p.body.message).toContain('jo më vonë se 2026-02-10');
    expect((await http.get(`/businesses/${b2}/opening`)).body.firstEntryDate).toBe('2026-02-10');
  });

  it('baza: gjendja e postuar nuk ndryshohet dhe nuk fshihet', async () => {
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
      for (const q of [`update opening_balances set date = '2026-01-01'`, `delete from opening_balances`]) {
        await c.query('begin');
        await c.query(`select set_config('app.business_id', $1, true)`, [b]);
        await expect(c.query(q)).rejects.toThrow(/nuk ndryshon|nuk fshihet/);
        await c.query('rollback');
      }
    } finally {
      await c.end();
    }
  });

  it('kontabilisti e sheh, por nuk e poston; kontabilisti kryesor po', async () => {
    const agent = request.agent(app.getHttpServer());
    const reg = await agent.post('/auth/register').send({ firmName: 'Tjetër', fullName: 'Kontabilisti', email: 'kontabilist-fill@test.ks', password: 'fjalekalim-i-gjate' });
    await http.post(`/businesses/${b}/members`).send({ userId: reg.body.userId, roleKey: 'accountant' });
    expect((await agent.get(`/businesses/${b}/opening`)).status).toBe(200);
    expect((await agent.post(`/businesses/${b}/opening/reopen`)).status).toBe(403);
  });
});
