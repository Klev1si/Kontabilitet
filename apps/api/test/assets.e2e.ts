import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let app: INestApplication;

describe('Asetet fikse: regjistri, amortizimi mujor, nxjerrja nga përdorimi, raporti tatimor', () => {
  let http: ReturnType<typeof request.agent>;
  let b: string;
  let acc: Record<string, string>;
  const id: Record<string, string> = {};
  const runs: Record<string, string> = {};

  const base = () => `/businesses/${b}/assets`;
  const tb = async (to = '2026-12-31') => {
    const r = await http.get(`/businesses/${b}/reports/trial-balance?to=${to}`);
    return Object.fromEntries(r.body.lines.map((l: { code: string; balanceDebit: string; balanceCredit: string }) => [l.code, l.balanceDebit !== '0.00' ? l.balanceDebit : `-${l.balanceCredit}`]));
  };
  const journal = (date: string, lines: [string, string, string][]) =>
    http.post(`/businesses/${b}/journal`).send({
      date, description: 'Hyrje aseti', post: true, lines: lines.map(([code, debit, credit]) => ({ accountId: acc[code], debit, credit })),
    });

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'Zyra Asete', fullName: 'Arta Krasniqi', email: 'asete@test.ks', password: 'fjalekalim-i-gjate' });
    b = (await http.post('/businesses').send({ firmId: reg.body.firmId, name: 'Studio Sh.p.k.', nui: '811000222', categoryKey: 'services', vatRegistered: true })).body.id;
    acc = Object.fromEntries((await http.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    // Kompjuteri i blerë në janar dhe mobiljet e sjella nga viti 2024 (me amortizimin e akumuluar deri atëherë).
    expect((await journal('2026-01-15', [['1600', '3600', '0'], ['1110', '0', '3600']])).status).toBe(201);
    expect((await journal('2026-01-01', [['1600', '1200', '0'], ['1690', '0', '400'], ['3100', '0', '800']])).status).toBe(201);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('regjistri: numri AF-0001, fillimi muajin pas blerjes, norma tatimore nga kategoria; libri përputhet', async () => {
    const a = await http.post(base()).send({ name: 'Serveri', accountId: acc['1600'], acquisitionDate: '2026-01-15', cost: '3600', lifeMonths: 36, taxCategory: 'computers' });
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ label: 'AF-0001', depreciationStart: '2026-02-01', taxRate: '20.00', monthly: '100.00', bookValue: '3600.00', endMonth: '2029-01-01' });
    expect(a.body.schedule).toHaveLength(36);
    id.server = a.body.id;
    const m = await http.post(base()).send({
      name: 'Mobiljet e zyrës', accountId: acc['1600'], acquisitionDate: '2024-01-10', cost: '1200', openingAccumulated: '400', lifeMonths: 20,
      depreciationStart: '2026-01-01', taxCategory: 'furniture',
    });
    expect(m.body).toMatchObject({ label: 'AF-0002', monthly: '40.00', accumulated: '400.00', bookValue: '800.00' });
    id.furniture = m.body.id;

    const list = (await http.get(base())).body;
    expect(list.totals).toEqual({ cost: '4800.00', accumulated: '400.00', bookValue: '4400.00' });
    expect(list.ledgerCheck).toEqual({
      ok: true,
      accounts: [
        { code: '1600', name: 'Pajisjet dhe makineritë', ledger: '4800.00', register: '4800.00', difference: '0.00' },
        { code: '1690', name: 'Amortizimi i akumuluar', ledger: '400.00', register: '400.00', difference: '0.00' },
      ],
    });
    expect(list.nextRun).toBeNull();
  });

  it('refuzon: llogaria 1690 ose jo-aktiv, vlera e mbetur mbi koston, fillimi jo ditën e parë', async () => {
    const ok = { name: 'X', accountId: acc['1600'], acquisitionDate: '2026-03-01', cost: '100', lifeMonths: 12, taxCategory: 'other' };
    expect((await http.post(base()).send({ ...ok, accountId: acc['1690'] })).body.message).toContain('jo amortizimin e akumuluar');
    expect((await http.post(base()).send({ ...ok, accountId: acc['5500'] })).status).toBe(400);
    expect((await http.post(base()).send({ ...ok, salvage: '60', openingAccumulated: '50' })).body.message).toContain('nuk e kalojnë koston');
    expect((await http.post(base()).send({ ...ok, depreciationStart: '2026-04-15' })).body.message).toContain('ditën e parë');
    expect((await http.post(base()).send({ ...ok, depreciationStart: '2026-02-01' })).body.message).toContain('para muajit të blerjes');
    expect((await http.post(base()).send({ ...ok, taxCategory: 'anija' })).status).toBe(400);
  });

  it('amortizimi mujor: kap muajt e papostuar, Dr 5500 / Cr 1690 në fund të muajit; një herë për muaj', async () => {
    const p = await http.post(`${base()}/depreciation/preview`).send({ year: 2026, month: 3 });
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({ entryDate: '2026-03-31', total: '320.00', blocked: null });
    expect(p.body.lines.map((l: Record<string, string>) => [l.label, l.fromMonth, l.toMonth, l.amount])).toEqual([
      ['AF-0001', '2026-02-01', '2026-03-01', '200.00'],
      ['AF-0002', '2026-01-01', '2026-03-01', '120.00'],
    ]);
    const r = await http.post(`${base()}/depreciation`).send({ year: 2026, month: 3 });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ status: 'posted', total: '320.00' });
    runs.mar = r.body.id;
    expect(await tb()).toMatchObject({ '5500': '320.00', '1690': '-720.00', '1600': '4800.00' });

    expect((await http.post(`${base()}/depreciation`).send({ year: 2026, month: 3 })).body.message).toContain('postuar tashmë deri në 03/2026');
    expect((await http.post(`${base()}/depreciation`).send({ year: 2026, month: 2 })).status).toBe(400);
    const apr = await http.post(`${base()}/depreciation`).send({ year: 2026, month: 4 });
    expect(apr.body.total).toBe('140.00');
    runs.apr = apr.body.id;

    const list = (await http.get(base())).body;
    expect(list.nextRun).toMatchObject({ year: 2026, month: 5 });
    expect(list.ledgerCheck.ok).toBe(true);
    expect(list.assets.map((a: Record<string, string>) => [a.label, a.depreciatedThrough, a.accumulated, a.bookValue])).toEqual([
      ['AF-0001', '2026-04-01', '300.00', '3300.00'],
      ['AF-0002', '2026-04-01', '560.00', '640.00'],
    ]);
    expect((await http.get(`${base()}/depreciation`)).body.map((x: { month: number; assetCount: number }) => [x.month, x.assetCount])).toEqual([[4, 2], [3, 2]]);
  });

  it('pas amortizimit: kosto dhe jeta nuk ndryshojnë, emri po; aseti me amortizim nuk fshihet, pa amortizim po', async () => {
    expect((await http.patch(`${base()}/${id.server}`).send({ cost: '4000' })).body.message).toContain('nuk ndryshojnë');
    expect((await http.patch(`${base()}/${id.server}`).send({ lifeMonths: 48 })).status).toBe(400);
    const n = await http.patch(`${base()}/${id.server}`).send({ name: 'Serveri Dell', taxRate: '25' });
    expect(n.status).toBe(200);
    expect(n.body).toMatchObject({ name: 'Serveri Dell', taxRate: '25.00' });
    expect((await http.delete(`${base()}/${id.server}`)).status).toBe(400);
    const c = await http.post(base()).send({ name: 'Printeri', accountId: acc['1600'], acquisitionDate: '2026-05-02', cost: '300', lifeMonths: 24, taxCategory: 'computers' });
    expect((await http.patch(`${base()}/${c.body.id}`).send({ cost: '320' })).body.cost).toBe('320.00');
    expect((await http.delete(`${base()}/${c.body.id}`)).status).toBe(204);
  });

  it('anulimi: vetëm i fundit, me storno; rillogaritja jep të njëjtën shumë', async () => {
    expect((await http.post(`${base()}/depreciation/${runs.mar}/cancel`).send({})).body.message).toContain('muajve më të vonë');
    const c = await http.post(`${base()}/depreciation/${runs.apr}/cancel`).send({});
    expect(c.status).toBe(200);
    expect(c.body).toMatchObject({ status: 'cancelled' });
    expect(c.body.reversalNumber).toBeGreaterThan(c.body.entryNumber);
    expect((await tb())['5500']).toBe('320.00');
    const again = await http.post(`${base()}/depreciation`).send({ year: 2026, month: 4 });
    expect(again.body.total).toBe('140.00');
    runs.apr = again.body.id;
    // Regjistrimi i amortizimit nuk stornohet nga faqja e regjistrimeve
    expect((await http.post(`/businesses/${b}/journal/${again.body.journalEntryId}/reverse`).send({})).body.message).toContain('Asetet fikse');
  });

  it('nxjerrja: amortizimi deri në muajin e nxjerrjes, pastaj mbyllet kosto dhe i akumuluari; humbja në 5900', async () => {
    const early = await http.post(`${base()}/${id.furniture}/dispose`).send({ date: '2026-03-15' });
    expect(early.body.message).toContain('amortizuar deri në 04/2026');
    const d = await http.post(`${base()}/${id.server}/dispose`).send({ date: '2026-06-10', reason: 'u prish' });
    expect(d.status).toBe(200);
    expect(d.body).toMatchObject({ status: 'disposed', disposedAt: '2026-06-10', accumulated: '500.00', bookValue: '3100.00', depreciatedThrough: '2026-06-01' });
    expect(d.body.postings.map((x: Record<string, string>) => [x.fromMonth, x.toMonth, x.amount, x.runId === null])).toEqual([
      ['2026-02-01', '2026-03-01', '200.00', false],
      ['2026-04-01', '2026-04-01', '100.00', false],
      ['2026-05-01', '2026-06-01', '200.00', true],
    ]);
    const e = (await http.get(`/businesses/${b}/journal/${d.body.disposalEntryId}`)).body;
    expect(e.description).toBe('Nxjerrja nga përdorimi: AF-0001 Serveri Dell (u prish)');
    expect(e.lines.map((l: { accountId: string; debit: string; credit: string }) => [Object.entries(acc).find(([, v]) => v === l.accountId)![0], l.debit, l.credit])).toEqual([
      ['5500', '200.00', '0.00'], ['1690', '0.00', '200.00'], ['1690', '500.00', '0.00'], ['5900', '3100.00', '0.00'], ['1600', '0.00', '3600.00'],
    ]);
    expect(await tb()).toMatchObject({ '1600': '1200.00', '1690': '-560.00', '5500': '660.00', '5900': '3100.00' });
    const list = (await http.get(base())).body;
    expect(list.ledgerCheck.ok).toBe(true);
    expect(list.totals).toEqual({ cost: '1200.00', accumulated: '560.00', bookValue: '640.00' });

    expect((await http.post(`${base()}/${id.server}/dispose`).send({ date: '2026-07-01' })).body.message).toContain('tashmë');
    expect((await http.patch(`${base()}/${id.server}`).send({ name: 'Y' })).status).toBe(400);
    expect((await http.post(`${base()}/depreciation/${runs.apr}/cancel`).send({})).body.message).toContain('AF-0001');
    expect((await http.post(`/businesses/${b}/journal/${d.body.disposalEntryId}/reverse`).send({})).status).toBe(400);
    // Maji: vetëm mobiljet
    expect((await http.post(`${base()}/depreciation/preview`).send({ year: 2026, month: 5 })).body.total).toBe('40.00');
  });

  it('raporti tatimor: linear sipas normës nga muaji i blerjes, krahasuar me amortizimin në libër', async () => {
    const r = await http.get(`${base()}/tax-report?year=2026`);
    expect(r.status).toBe(200);
    expect(r.body.assets.map((a: Record<string, string>) => [a.number, a.months, a.before, a.amount, a.book])).toEqual([
      // 3600 × 25% × 6/12
      [1, 6, '0.00', '450.00', '500.00'],
      // 1200 × 20%: 2024 + 2025 = 480 para vitit
      [2, 12, '480.00', '240.00', '160.00'],
    ]);
    expect(r.body.categories.map((c: Record<string, string>) => [c.key, c.tax, c.book])).toEqual([['computers', '450.00', '500.00'], ['furniture', '240.00', '160.00']]);
    expect(r.body.totals).toEqual({ tax: '690.00', book: '660.00', difference: '30.00' });
  });

  it('baza: amortizimi nuk ndryshon e nuk fshihet; rreshtat nuk shtohen më vonë; aseti i nxjerrë nuk ndryshon', async () => {
    const pg = new Client({ connectionString: process.env.DATABASE_URL });
    await pg.connect();
    try {
      for (const q of [
        `update depreciation_runs set total = total + 1 where id = '${runs.apr}'`,
        `update depreciation_runs set status = 'cancelled' where id = '${runs.apr}'`,
        `insert into depreciation_lines (business_id, asset_id, run_id, from_month, to_month, amount) values ('${b}', '${id.furniture}', '${runs.apr}', '2026-05-01', '2026-05-01', 40)`,
        `update depreciation_lines set amount = 1 where asset_id = '${id.furniture}'`,
        `update fixed_assets set name = 'Z' where id = '${id.server}'`,
        `update fixed_assets set cost = 5000 where id = '${id.furniture}'`,
        `delete from fixed_assets where id = '${id.furniture}'`,
      ]) {
        await pg.query('begin');
        await pg.query(`select set_config('app.business_id', $1, true)`, [b]);
        await expect(pg.query(q)).rejects.toThrow(/nuk ndryshon|nuk ndryshohen|nuk ndryshojnë|nuk fshihet|bashkë me amortizimin|anulimi kërkon|check constraint/i);
        await pg.query('rollback');
      }
    } finally {
      await pg.end();
    }
  });

  it('lejet: pronari sheh regjistrin, por nuk amortizon; arkëtari nuk e sheh', async () => {
    const member = async (email: string, roleKey: string) => {
      const agent = request.agent(app.getHttpServer());
      const r = await agent.post('/auth/register').send({ firmName: `Firma ${roleKey}`, fullName: `Përdorues ${roleKey}`, email, password: 'fjalekalim-i-gjate' });
      await http.post(`/businesses/${b}/members`).send({ userId: r.body.userId, roleKey });
      return agent;
    };
    const owner = await member('pronari-asete@test.ks', 'client_owner');
    expect((await owner.get(base())).status).toBe(200);
    expect((await owner.get(`${base()}/tax-report?year=2026`)).status).toBe(200);
    const denied = await owner.post(`${base()}/depreciation`).send({ year: 2026, month: 5 });
    expect(denied.status).toBe(403);
    expect(denied.body.message).toBe('Roli juaj nuk lejon regjistrin e aseteve dhe amortizimin');
    const cashier = await member('arketari-asete@test.ks', 'cashier');
    expect((await cashier.get(base())).status).toBe(403);
  });
});
