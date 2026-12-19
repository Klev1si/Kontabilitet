import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';

let app: INestApplication;
let http: ReturnType<typeof request.agent>;

async function registerAgent(firmName: string, email: string) {
  const agent = request.agent(app.getHttpServer());
  const r = await agent.post('/auth/register').send({ firmName, fullName: 'Test User', email, password: 'fjalekalim-i-gjate' });
  expect(r.status).toBe(201);
  return { agent, userId: r.body.userId as string, firmId: r.body.firmId as string };
}

describe('KM Kontabiliteti API', () => {
  let owner: Awaited<ReturnType<typeof registerAgent>>;
  let businessId: string;
  let acc: Record<string, string>;

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    owner = await registerAgent('Zyra Test', 'owner@test.ks');
    http = owner.agent;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('kyçet dhe kthen profilin me zyrën', async () => {
    const bad = await request(app.getHttpServer()).post('/auth/login').send({ email: 'owner@test.ks', password: 'gabim' });
    expect(bad.status).toBe(401);
    const me = await http.get('/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.firms[0]).toMatchObject({ name: 'Zyra Test', role: 'owner' });
  });

  it('krijon biznes dhe planin kontabël sipas kategorisë', async () => {
    const r = await http.post('/businesses').send({
      firmId: owner.firmId, name: 'Market Dardania', categoryKey: 'retail', nui: '811234567', vatRegistered: true,
    });
    expect(r.status).toBe(201);
    businessId = r.body.id;
    const accounts = await http.get(`/businesses/${businessId}/accounts`);
    expect(accounts.status).toBe(200);
    acc = Object.fromEntries(accounts.body.map((a: { code: string; id: string }) => [a.code, a.id]));
    expect(acc['1110']).toBeDefined();
    expect(acc['4100']).toBeDefined();
  });

  it('poston regjistrim të balancuar dhe i jep numër rendor', async () => {
    const r = await http.post(`/businesses/${businessId}/journal`).send({
      date: '2026-11-10', description: 'Shitje me TVSH', post: true,
      lines: [
        { accountId: acc['1110'], debit: '118.00' },
        { accountId: acc['4100'], credit: '100.00' },
        { accountId: acc['2200'], credit: '18.00' },
      ],
    });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ status: 'posted', number: 1 });
    const tb = await http.get(`/businesses/${businessId}/reports/trial-balance`);
    expect(tb.body).toMatchObject({ totalDebit: '118.00', totalCredit: '118.00' });
  });

  it('refuzon regjistrimin e pabalancuar', async () => {
    const r = await http.post(`/businesses/${businessId}/journal`).send({
      date: '2026-11-11', description: 'Gabim', lines: [
        { accountId: acc['1110'], debit: '10' }, { accountId: acc['4100'], credit: '9' },
      ],
    });
    expect(r.status).toBe(400);
    expect(r.body.message).toContain('nuk është i balancuar');
  });

  it('refuzon regjistrime në llogari grupi (jo-analitike)', async () => {
    const accounts = await http.get(`/businesses/${businessId}/accounts`);
    const group = accounts.body.find((a: { code: string }) => a.code === '1');
    const r = await http.post(`/businesses/${businessId}/journal`).send({
      date: '2026-11-11', description: 'Grup', post: true,
      lines: [{ accountId: group.id, debit: '5' }, { accountId: acc['4100'], credit: '5' }],
    });
    expect(r.status).toBe(400);
    expect(r.body.message).toContain('nuk pranon regjistrime');
  });

  it('draft -> post, pastaj storno; i postuari nuk ndryshohet', async () => {
    const d = await http.post(`/businesses/${businessId}/journal`).send({
      date: '2026-11-12', description: 'Qiraja nëntor',
      lines: [{ accountId: acc['5300'], debit: '300' }, { accountId: acc['1110'], credit: '300' }],
    });
    expect(d.body.status).toBe('draft');
    const p = await http.post(`/businesses/${businessId}/journal/${d.body.id}/post`);
    expect(p.status).toBe(200);
    expect(p.body.number).toBe(2);
    const del = await http.delete(`/businesses/${businessId}/journal/${d.body.id}`);
    expect(del.status).toBe(400);
    const rev = await http.post(`/businesses/${businessId}/journal/${d.body.id}/reverse`).send({});
    expect(rev.status).toBe(201);
    expect(rev.body).toMatchObject({ status: 'posted', number: 3, reversalOf: d.body.id });
    const again = await http.post(`/businesses/${businessId}/journal/${d.body.id}/reverse`).send({});
    expect(again.status).toBe(400);
  });

  it('baza bllokon ndryshimin e drejtpërdrejtë të një regjistrimi të postuar', async () => {
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('app.business_id', $1, true)`, [businessId]);
      await expect(c.query(`update journal_lines set debit = 999 where debit > 0`)).rejects.toThrow(/postuar/);
      await c.query('rollback');
    } finally {
      await c.end();
    }
  });

  it('periudha e mbyllur nuk pranon postime', async () => {
    const close = await http.post(`/businesses/${businessId}/periods/2026/10/close`);
    expect(close.status).toBe(200);
    const r = await http.post(`/businesses/${businessId}/journal`).send({
      date: '2026-10-05', description: 'Vonë', post: true,
      lines: [{ accountId: acc['5900'], debit: '1' }, { accountId: acc['1100'], credit: '1' }],
    });
    expect(r.status).toBe(400);
    expect(r.body.message).toContain('mbyllur');
  });

  it('një zyrë tjetër nuk e sheh biznesin (RLS)', async () => {
    const other = await registerAgent('Zyra Tjetër', 'other@test.ks');
    expect((await other.agent.get('/businesses')).body).toHaveLength(0);
    expect((await other.agent.get(`/businesses/${businessId}/accounts`)).status).toBe(404);

    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
      // Pa kontekst biznesi, roli i aplikacionit nuk sheh asnjë rresht.
      const r = await c.query('select count(*)::int as n from journal_lines');
      expect(r.rows[0].n).toBe(0);
      const b = await c.query('select count(*)::int as n from businesses');
      expect(b.rows[0].n).toBe(0);
    } finally {
      await c.end();
    }
  });

  it('roli "pronari i biznesit" lexon raportet, por jo regjistrimet kontabël, dhe nuk regjistron', async () => {
    const client = await registerAgent('Biznesi Klient', 'client@test.ks');
    const add = await http.post(`/businesses/${businessId}/members`).send({ userId: client.userId, roleKey: 'client_owner' });
    expect(add.status).toBe(201);
    // Portali i klientit: regjistrimet kontabël janë punë e zyrës; pronari sheh bilancin dhe raportet
    const list = await client.agent.get(`/businesses/${businessId}/journal`);
    expect(list.status).toBe(403);
    const tb = await client.agent.get(`/businesses/${businessId}/reports/trial-balance?to=2026-12-31`);
    expect(tb.status).toBe(200);
    const create = await client.agent.post(`/businesses/${businessId}/journal`).send({
      date: '2026-11-20', description: 'x', lines: [{ accountId: acc['5900'], debit: '1' }, { accountId: acc['1100'], credit: '1' }],
    });
    expect(create.status).toBe(403);
  });
});
