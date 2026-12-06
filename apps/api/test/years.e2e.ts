import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let app: INestApplication;

// Vitet relative ndaj sotit: Y0 dhe Y1 kanë mbaruar, Y2 është viti aktual.
const Y2 = new Date().getUTCFullYear();
const Y1 = Y2 - 1;
const Y0 = Y2 - 2;

/**
 * Y0: të hyra të tjera 500 (bankë). Y1: shitje 100+18 dhe qira 30; një draft.
 * Rezultati: Y0 = 500, Y1 = 70.
 */
describe('Mbyllja e vitit', () => {
  let http: ReturnType<typeof request.agent>;
  let b: string;
  let acc: Record<string, string>;
  let hotel: string;
  let draft: string;
  let closingY0: string;

  const tb = async (from: string, to: string) => {
    const r = await http.get(`/businesses/${b}/reports/trial-balance?from=${from}&to=${to}`);
    return Object.fromEntries(r.body.lines.map((l: { code: string; debit: string; credit: string }) => [l.code, [l.debit, l.credit]]));
  };
  const entry = (date: string, lines: object[], post = true) =>
    http.post(`/businesses/${b}/journal`).send({ date, description: 'Test', post, lines });
  const years = async () => (await http.get(`/businesses/${b}/years`)).body as { year: number; status: string; result: string; ended: boolean; months: { month: number; status: string; drafts: number }[] }[];

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'Zyra Mbyllje', fullName: 'Test', email: 'mbyllje@test.ks', password: 'fjalekalim-i-gjate' });
    b = (await http.post('/businesses').send({ firmId: reg.body.firmId, name: 'Biznesi', categoryKey: 'services', vatRegistered: true })).body.id;
    acc = Object.fromEntries((await http.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    hotel = (await http.post(`/businesses/${b}/partners`).send({ name: 'Hotel Prishtina' })).body.id;

    expect((await entry(`${Y0}-06-01`, [{ accountId: acc['1110'], debit: '500' }, { accountId: acc['4900'], credit: '500' }])).status).toBe(201);
    const inv = (await http.post(`/businesses/${b}/invoices`).send({
      kind: 'sales', partnerId: hotel, issueDate: `${Y1}-03-10`, lines: [{ description: 'Shërbim', accountId: acc['4100'], quantity: 1, unitPrice: 100, vatRate: 18 }],
    })).body.id;
    expect((await http.post(`/businesses/${b}/invoices/${inv}/issue`)).status).toBe(200);
    expect((await entry(`${Y1}-04-01`, [{ accountId: acc['5300'], debit: '30' }, { accountId: acc['1110'], credit: '30' }])).status).toBe(201);
    draft = (await entry(`${Y1}-05-01`, [{ accountId: acc['5900'], debit: '5' }, { accountId: acc['1110'], credit: '5' }], false)).body.id;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('lista e viteve: rezultati, muajt dhe draftet', async () => {
    const ys = await years();
    expect(ys.map((y) => [y.year, y.status, y.result, y.ended])).toEqual([
      [Y2, 'open', '0.00', false], [Y1, 'open', '70.00', true], [Y0, 'open', '500.00', true],
    ]);
    expect(ys[1].months[4]).toMatchObject({ month: 5, status: 'open', drafts: 1 });
  });

  it('refuzon: viti aktual, viti para të cilit ka vit të hapur', async () => {
    const r = await http.post(`/businesses/${b}/years/${Y2}/close`);
    expect(r.status).toBe(400);
    expect(r.body.message).toContain('nuk ka mbaruar');
    const r1 = await http.post(`/businesses/${b}/years/${Y1}/close`);
    expect(r1.body.message).toBe(`Mbyll më parë vitin ${Y0}`);
  });

  it('parapamja dhe mbyllja e vitit të parë: rezultati në 3200, muajt mbyllen', async () => {
    const p = (await http.get(`/businesses/${b}/years/${Y0}/closing`)).body;
    expect(p).toMatchObject({ status: 'open', result: '500.00', problems: [] });
    expect(p.lines).toEqual([expect.objectContaining({ code: '4900', debit: '500.00', credit: '0.00' })]);

    const r = await http.post(`/businesses/${b}/years/${Y0}/close`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'closed', result: '500.00' });
    const je = (await http.get(`/businesses/${b}/journal/${r.body.entryId}`)).body;
    closingY0 = je.id;
    expect(je).toMatchObject({ source: 'closing', date: `${Y0}-12-31`, status: 'posted' });
    expect((await tb(`${Y0}-01-01`, `${Y0}-12-31`))['3200']).toEqual(['0.00', '500.00']);

    const y0 = (await years()).find((y) => y.year === Y0)!;
    expect(y0.status).toBe('closed');
    expect(y0.months.every((m) => m.status === 'closed')).toBe(true);
  });

  it('pas mbylljes: pasqyra e të ardhurave e ruan vitin, bilanci e ka në 3200', async () => {
    const is = (await http.get(`/businesses/${b}/reports/income-statement?from=${Y0}-01-01&to=${Y0}-12-31`)).body;
    expect(is.netResult).toBe('500.00');
    const bs = (await http.get(`/businesses/${b}/reports/balance-sheet?date=${Y0}-12-31`)).body;
    expect(bs.equity[0].lines).toEqual([expect.objectContaining({ code: '3200', amount: '500.00' })]);
    expect(bs.balanced).toBe(true);
  });

  it('viti i mbyllur: pa postime, pa fatura, muajt nuk rihapen, mbyllja nuk stornohet me dorë', async () => {
    const post = await entry(`${Y0}-07-01`, [{ accountId: acc['5900'], debit: '1' }, { accountId: acc['1110'], credit: '1' }]);
    expect(post.status).toBe(400);
    expect(post.body.message).toContain('mbyllur');
    const inv = (await http.post(`/businesses/${b}/invoices`).send({
      kind: 'sales', partnerId: hotel, issueDate: `${Y0}-11-10`, lines: [{ description: 'Vonë', accountId: acc['4100'], quantity: 1, unitPrice: 10, vatRate: 18 }],
    })).body.id;
    expect((await http.post(`/businesses/${b}/invoices/${inv}/issue`)).status).toBe(400);
    await http.delete(`/businesses/${b}/invoices/${inv}`);

    const month = await http.post(`/businesses/${b}/periods/${Y0}/3/reopen`);
    expect(month.status).toBe(400);
    expect(month.body.message).toContain(`Viti ${Y0} është mbyllur`);
    const rev = await http.post(`/businesses/${b}/journal/${closingY0}/reverse`).send({});
    expect(rev.status).toBe(400);
    expect(rev.body.message).toContain('rihapur vitin');
  });

  it('baza: regjistrim closing pa vit, ose fshirje e vitit pa storno, refuzohen', async () => {
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    const user = (await http.get('/auth/me')).body.id;
    try {
      await c.query('begin');
      await c.query(`select set_config('app.business_id', $1, true), set_config('app.user_id', $2, true)`, [b, user]);
      await expect(c.query(`delete from fiscal_years where year = $1`, [Y0])).rejects.toThrow(/stornohet regjistrimi i mbylljes/);
      await c.query('rollback');

      await c.query('begin');
      await c.query(`select set_config('app.business_id', $1, true), set_config('app.user_id', $2, true)`, [b, user]);
      const id = (await c.query(`insert into journal_entries (business_id, date, description, source, created_by) values ($1, $2, 'x', 'closing', $3) returning id`, [b, `${Y2}-12-31`, user])).rows[0].id;
      await c.query(`insert into journal_lines (business_id, entry_id, account_id, debit, credit, line_no) values ($1, $2, $3, 1, 0, 1), ($1, $2, $4, 0, 1, 2)`, [b, id, acc['4100'], acc['3200']]);
      await c.query(`update journal_entries set status = 'posted' where id = $1`, [id]);
      await expect(c.query('commit')).rejects.toThrow(/vetëm duke mbyllur vitin/);
    } finally {
      await c.end();
    }
  });

  it('viti i dytë: drafti e bllokon; pas fshirjes mbyllet me fitimin 70', async () => {
    const r = await http.post(`/businesses/${b}/years/${Y1}/close`);
    expect(r.body.message).toContain('1 regjistrim draft');
    expect((await http.delete(`/businesses/${b}/journal/${draft}`)).status).toBe(204);
    const ok = await http.post(`/businesses/${b}/years/${Y1}/close`);
    expect(ok.body).toMatchObject({ status: 'closed', result: '70.00' });
    const p = (await http.get(`/businesses/${b}/years/${Y1}/closing`)).body;
    expect(p.lines.map((l: { accountCode: string; debit: string; credit: string }) => [l.accountCode, l.debit, l.credit])).toEqual([
      ['4100', '100.00', '0.00'], ['5300', '0.00', '30.00'], ['3200', '0.00', '70.00'],
    ]);
    const bs = (await http.get(`/businesses/${b}/reports/balance-sheet?date=${Y2}-12-31`)).body;
    expect(bs.equity[0].lines.map((l: { name: string; amount: string }) => [l.name, l.amount])).toEqual([['Fitimi i mbajtur', '570.00']]);
  });

  it('rihapja: nga viti i fundit; storno, muajt hapen, rezultati del sërish te bilanci', async () => {
    const r0 = await http.post(`/businesses/${b}/years/${Y0}/reopen`);
    expect(r0.status).toBe(400);
    expect(r0.body.message).toBe(`Rihap më parë vitin ${Y1}`);

    const r1 = await http.post(`/businesses/${b}/years/${Y1}/reopen`);
    expect(r1.status).toBe(200);
    const y1 = (await years()).find((y) => y.year === Y1)!;
    expect(y1).toMatchObject({ status: 'open', result: '70.00' });
    expect(y1.months.every((m) => m.status === 'open')).toBe(true);
    expect((await tb(`${Y1}-01-01`, `${Y1}-12-31`))['3200']).toEqual(['70.00', '70.00']);
    expect((await http.get(`/businesses/${b}/reports/income-statement?from=${Y1}-01-01&to=${Y1}-12-31`)).body.netResult).toBe('70.00');
    const bs = (await http.get(`/businesses/${b}/reports/balance-sheet?date=${Y1}-12-31`)).body;
    expect(bs.equity[0].lines.map((l: { name: string; amount: string }) => [l.name, l.amount])).toEqual([
      ['Fitimi i mbajtur', '500.00'], [`Rezultati i vitit ${Y1}`, '70.00'],
    ]);
    // Mund të postohet sërish në vitin e rihapur dhe të mbyllet përsëri
    expect((await entry(`${Y1}-12-20`, [{ accountId: acc['5900'], debit: '10' }, { accountId: acc['1110'], credit: '10' }])).status).toBe(201);
    expect((await http.post(`/businesses/${b}/years/${Y1}/close`)).body.result).toBe('60.00');
    expect((await http.post(`/businesses/${b}/years/${Y1}/reopen`)).status).toBe(200);
  });

  it('muajt mbyllen dhe rihapen një nga një në vit të hapur', async () => {
    expect((await http.post(`/businesses/${b}/periods/${Y2}/1/close`)).status).toBe(200);
    expect((await years()).find((y) => y.year === Y2)!.months[0].status).toBe('closed');
    expect((await http.post(`/businesses/${b}/periods/${Y2}/1/reopen`)).status).toBe(200);
    expect((await http.post(`/businesses/${b}/periods/${Y2}/1/reopen`)).status).toBe(400);
  });

  it('kontabilisti e sheh, por nuk e mbyll vitin', async () => {
    const other = request.agent(app.getHttpServer());
    const r = await other.post('/auth/register').send({ firmName: 'Firma tjetër', fullName: 'Kontabilisti', email: 'kontabilisti-mbyllje@test.ks', password: 'fjalekalim-i-gjate' });
    await http.post(`/businesses/${b}/members`).send({ userId: r.body.userId, roleKey: 'accountant' });
    expect((await other.get(`/businesses/${b}/years`)).status).toBe(200);
    expect((await other.post(`/businesses/${b}/years/${Y1}/close`)).status).toBe(403);
    expect((await other.post(`/businesses/${b}/years/${Y0}/reopen`)).status).toBe(403);
  });
});
