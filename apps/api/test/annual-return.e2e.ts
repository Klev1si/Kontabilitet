import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';

let app: INestApplication;

describe('Deklarata vjetore e tatimit në të ardhura', () => {
  let http: ReturnType<typeof request.agent>;
  let b: string;
  let b2: string;
  let userId: string;
  let firmId: string;
  let acc: Record<string, string>;
  let acc2: Record<string, string>;
  let filed2025: { id: string; journalEntryId: string };

  const entry = async (biz: string, a: Record<string, string>, date: string, dr: string, cr: string, amount: string) => {
    const r = await http.post(`/businesses/${biz}/journal`).send({
      date, description: `${dr}/${cr}`, post: true,
      lines: [{ accountId: a[dr], debit: amount, credit: '0' }, { accountId: a[cr], debit: '0', credit: amount }],
    });
    expect(r.body.message ?? r.status).toBe(201);
  };
  const ret = async (y: number, biz = b) => {
    const r = await http.get(`/businesses/${biz}/annual-return/${y}`);
    expect(r.status).toBe(200);
    return r.body;
  };
  const tb = async (to: string, biz = b) => {
    const r = await http.get(`/businesses/${biz}/reports/trial-balance?to=${to}`);
    return Object.fromEntries(r.body.lines.map((l: { code: string; debit: string; credit: string }) => [l.code, [l.debit, l.credit]]));
  };
  const asApp = async (q: string, params: unknown[]) => {
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('app.user_id', $1, true), set_config('app.business_id', $2, true)`, [userId, b]);
      const r = await c.query(q, params);
      await c.query('commit');
      return r;
    } catch (e) {
      await c.query('rollback').catch(() => undefined);
      throw e;
    } finally {
      await c.end();
    }
  };
  const adjustments = [
    { kind: 'fines', description: 'Gjobë nga inspektorati', amount: '200' },
    // 1% e 30.000 = 300 zbritet; shtohen 300
    { kind: 'representation', description: 'Dreka pune', amount: '600,00' },
    { kind: 'exempt_income', description: 'Dividendë', amount: '100' },
  ];

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'Zyra DV', fullName: 'Test', email: 'dv@test.ks', password: 'fjalekalim-i-gjate' });
    userId = reg.body.userId;
    firmId = reg.body.firmId;
    b = (await http.post('/businesses').send({ firmId, name: 'Tregtia DV SH.P.K.', nui: '811223412', categoryKey: 'retail' })).body.id;
    acc = Object.fromEntries((await http.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    // 2024: humbje 5.000
    await entry(b, acc, '2024-03-01', '1110', '4100', '2000');
    await entry(b, acc, '2024-05-01', '5900', '1110', '7000');
    // 2025: të hyra 30.000, shpenzime 12.000 → fitimi 18.000
    await entry(b, acc, '2025-02-10', '1110', '4100', '30000');
    await entry(b, acc, '2025-06-10', '5900', '1110', '12000');
  });

  afterAll(async () => {
    await app?.close();
  });

  it('viti me humbje: deklarata pa tatim dhe pa regjistrim; humbja bartet', async () => {
    expect(acc['5800']).toBeDefined();
    const draft = await ret(2024);
    expect(draft).toMatchObject({ status: 'none', due: '2025-03-31', canFile: true });
    expect(draft.computed).toMatchObject({ basis: 'profit', revenue: '2000.00', expenses: '7000.00', profit: '-5000.00', taxable: '0.00', tax: '0.00', payable: '0.00' });
    expect(draft.computed.losses).toEqual({ available: [], used: '0.00', carried: '5000.00' });
    const f = await http.post(`/businesses/${b}/annual-return/2024/file`);
    expect(f.body.message ?? f.status).toBe(200);
    expect(f.body).toMatchObject({ status: 'filed', journalEntryId: null });
  });

  it('drafti: rregullimet (gjoba, përfaqësimi mbi 1%, të hyra të liruara), humbja e 2024, këstet', async () => {
    const q1 = await http.post(`/businesses/${b}/prepayments/2025/1`).send({});
    expect(q1.body).toMatchObject({ method: 'actual', amount: '3000.00' });
    const bad = await http.put(`/businesses/${b}/annual-return/2025`).send({ adjustments: [{ kind: 'bribe', amount: '1' }] });
    expect(bad.status).toBe(400);
    const r = await http.put(`/businesses/${b}/annual-return/2025`).send({ adjustments });
    expect(r.body.message ?? r.status).toBe(200);
    expect(r.body.status).toBe('draft');
    const c = r.body.computed;
    expect(c.adjustments.map((a: { kind: string; effect: string }) => [a.kind, a.effect])).toEqual([['fines', '200.00'], ['representation', '300.00'], ['exempt_income', '-100.00']]);
    // 18.000 + 400 − 5.000 humbje = 13.400 → 10% = 1.340; këstet 3.000 → tepricë 1.660
    expect(c).toMatchObject({ profit: '18000.00', adjustmentsTotal: '400.00', taxableBeforeLosses: '18400.00', lossesUsed: '5000.00', taxable: '13400.00', tax: '1340.00', prepayments: '3000.00', payable: '-1660.00' });
    expect(c.losses.available).toEqual([{ year: 2024, amount: '5000.00' }]);
    expect(r.body.warnings).toEqual(['Këste të padeklaruara: Tremujori II 2025, Tremujori III 2025, Tremujori IV 2025. Deklaroji te Parapagimet tremujore ose dorëzo deklaratën pa to.']);
    // Viti që s'ka mbaruar nuk dorëzohet
    const early = await http.post(`/businesses/${b}/annual-return/2099/file`);
    expect(early.body.message).toContain('nuk ka mbaruar');
  });

  it('dorëzimi: Dt 5800 / Kr 1510 (deri te tatimi); teprica mbetet në 1510; këstet e vitit ngrijnë', async () => {
    const f = await http.post(`/businesses/${b}/annual-return/2025/file`);
    expect(f.body.message ?? f.status).toBe(200);
    expect(f.body).toMatchObject({ status: 'filed', canFile: false, warnings: [] });
    expect(f.body.computed).toMatchObject({ tax: '1340.00', payable: '-1660.00' });
    filed2025 = { id: f.body.id, journalEntryId: f.body.journalEntryId };
    const e = (await http.get(`/businesses/${b}/journal/${filed2025.journalEntryId}`)).body;
    expect(e).toMatchObject({ date: '2025-12-31', source: 'income_tax', status: 'posted' });
    const t = await tb('2025-12-31');
    expect(t['5800']).toEqual(['1340.00', '0.00']);
    expect(t['1510']).toEqual(['3000.00', '1340.00']);

    expect((await http.post(`/businesses/${b}/annual-return/2025/file`)).body.message).toContain('dorëzuar tashmë');
    expect((await http.put(`/businesses/${b}/annual-return/2025`).send({ adjustments: [] })).body.message).toContain('anuloje');
    const q2 = await http.post(`/businesses/${b}/prepayments/2025/2`).send({});
    expect(q2.body.message).toContain('Deklarata vjetore për 2025 është dorëzuar');
    const rev = await http.post(`/businesses/${b}/journal/${filed2025.journalEntryId}/reverse`).send({});
    expect(rev.body.message).toContain('Deklarata vjetore');
    // Viti pasues: kësti sipas tatimit të deklaratës (1.340 × 110% / 4); humbjet janë përdorur
    const p = (await http.get(`/businesses/${b}/prepayments?year=2026`)).body;
    expect(p.priorYear).toMatchObject({ tax: '1340.00', source: 'return' });
    expect(p.quarters[0].suggestion.amount).toBe('368.50');
    expect((await ret(2026)).computed.losses.available).toEqual([]);
    // Paneli: afati 31 mars, i kryer
    const d = (await http.get(`/businesses/${b}/dashboard?date=2026-02-10`)).body.deadlines.find((x: { key: string }) => x.key === 'annual-return');
    expect(d).toMatchObject({ label: 'Deklarata vjetore e tatimit në të ardhura · 2025', due: '2026-03-31', done: true, note: 'Deklarata është dorëzuar' });
  });

  it('baza: deklarata e dorëzuar nuk ndryshon dhe nuk fshihet', async () => {
    await expect(asApp(`update income_tax_returns set tax = 1, payable = 1 - prepayments where id = $1`, [filed2025.id])).rejects.toThrow(/nuk ndryshon/);
    await expect(asApp(`delete from income_tax_returns where id = $1`, [filed2025.id])).rejects.toThrow(/nuk fshihet/);
    await expect(asApp(`update income_tax_returns set status = 'draft' where id = $1`, [filed2025.id])).rejects.toThrow(/nuk ndryshon/);
  });

  it('anulimi: storno më 31.12, draft i ri me rregullimet; ridorëzimi', async () => {
    const c = await http.post(`/businesses/${b}/annual-return/2025/cancel`).send({});
    expect(c.body.message ?? c.status).toBe(200);
    expect(c.body).toMatchObject({ status: 'draft', history: [expect.objectContaining({ id: filed2025.id, tax: '1340.00' })] });
    expect(c.body.adjustments).toHaveLength(3);
    expect((await tb('2025-12-31'))['5800']).toEqual(['1340.00', '1340.00']);
    // Pa deklaratë, kësti mund të deklarohet përsëri
    expect((await http.post(`/businesses/${b}/prepayments/2025/2`).send({})).status).toBe(201);
    const f = await http.post(`/businesses/${b}/annual-return/2025/file`);
    expect(f.body.computed).toMatchObject({ tax: '1340.00', prepayments: '3000.00' });
  });

  it('biznes individual (TAP): humbjet e viteve para aplikacionit, shkallët 0 / 8 / 10%, Kr 2400', async () => {
    b2 = (await http.post('/businesses').send({ firmId, name: 'Zejtari DV', categoryKey: 'individual' })).body.id;
    acc2 = Object.fromEntries((await http.get(`/businesses/${b2}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    await entry(b2, acc2, '2025-04-10', '1110', '4200', '10000');
    const r = await http.put(`/businesses/${b2}/annual-return/2025`).send({ priorLosses: [{ year: 2023, amount: '1000' }, { year: 2019, amount: '500' }] });
    expect(r.body.computed).toMatchObject({ regime: 'personal', profit: '10000.00', lossesUsed: '1000.00', taxable: '9000.00', tax: '552.00', payable: '552.00' });
    // 2019 është më e vjetër se 4 vjet
    expect(r.body.computed.losses.available).toEqual([{ year: 2023, amount: '1000.00' }]);
    const f = await http.post(`/businesses/${b2}/annual-return/2025/file`);
    expect(f.body.status).toBe('filed');
    const t = await tb('2025-12-31', b2);
    expect(t['5800']).toEqual(['552.00', '0.00']);
    expect(t['2400']).toEqual(['0.00', '552.00']);
  });

  it('sipas qarkullimit: tatimi = shuma e tremujorëve (3%, minimumi 37,50 €); i liruar nuk dorëzon', async () => {
    await http.put(`/businesses/${b2}/prepayments/2024/settings`).send({ regime: 'gross_trade' });
    await entry(b2, acc2, '2024-02-10', '1110', '4200', '5000');
    await entry(b2, acc2, '2024-08-10', '1110', '4200', '500');
    const r = await ret(2024, b2);
    expect(r.computed.quarters.map((q: { grossTax: string }) => q.grossTax)).toEqual(['150.00', '0.00', '37.50', '0.00']);
    expect(r.computed).toMatchObject({ basis: 'gross', revenue: '5500.00', taxable: '5500.00', tax: '187.50', payable: '187.50', adjustments: [] });

    await http.put(`/businesses/${b2}/prepayments/2023/settings`).send({ regime: 'exempt' });
    const ex = await http.post(`/businesses/${b2}/annual-return/2023/file`);
    expect(ex.body.message).toContain('liruar');
  });
});
