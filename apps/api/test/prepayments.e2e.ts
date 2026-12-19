import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';

let app: INestApplication;

describe('Parapagimet tremujore të tatimit në të ardhura', () => {
  let http: ReturnType<typeof request.agent>;
  let b: string;
  let b2: string;
  let userId: string;
  let firmId: string;
  let acc: Record<string, string>;
  let acc2: Record<string, string>;
  const decl: Record<number, { id: string; journalEntryId: string | null }> = {};

  const entry = async (biz: string, a: Record<string, string>, date: string, dr: string, cr: string, amount: string) => {
    const r = await http.post(`/businesses/${biz}/journal`).send({
      date, description: `${dr}/${cr}`, post: true,
      lines: [{ accountId: a[dr], debit: amount, credit: '0' }, { accountId: a[cr], debit: '0', credit: amount }],
    });
    expect(r.body.message ?? r.status).toBe(201);
    return r.body;
  };
  const year = async (y: number, biz = b) => {
    const r = await http.get(`/businesses/${biz}/prepayments?year=${y}`);
    expect(r.status).toBe(200);
    return r.body;
  };
  const tb = async (to: string) => {
    const r = await http.get(`/businesses/${b}/reports/trial-balance?to=${to}`);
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

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'Zyra PT', fullName: 'Test', email: 'pt@test.ks', password: 'fjalekalim-i-gjate' });
    userId = reg.body.userId;
    firmId = reg.body.firmId;
    b = (await http.post('/businesses').send({ firmId, name: 'Tregtia PT SH.P.K.', nui: '811223411', categoryKey: 'retail' })).body.id;
    acc = Object.fromEntries((await http.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    // 2025: T1 të hyra 10.000, shpenzime 4.000; T2 të hyra 5.000; T3 asgjë; T4 shpenzime 1.000 → fitimi 10.000
    await entry(b, acc, '2025-02-10', '1110', '4100', '10000');
    await entry(b, acc, '2025-03-20', '5900', '1110', '4000');
    await entry(b, acc, '2025-05-15', '1110', '4200', '5000');
    await entry(b, acc, '2025-11-30', '5900', '1110', '1000');
  });

  afterAll(async () => {
    await app?.close();
  });

  it('plani ka 1510; regjimi i paracaktuar TAK, sipas fitimit të vërtetë kur viti i kaluar s’ka fitim', async () => {
    expect(acc['1510']).toBeDefined();
    const y = await year(2025);
    expect(y.settings).toEqual({ regime: 'corporate', method: 'actual', priorYearTax: null, saved: false });
    expect(y.regimes.map((r: { key: string }) => r.key)).toEqual(['corporate', 'personal', 'gross_trade', 'gross_services', 'exempt']);
    expect(y.annualDue).toBe('2026-03-31');
    expect(y.quarters.map((q: { due: string }) => q.due)).toEqual(['2025-04-15', '2025-07-15', '2025-10-15', '2026-01-15']);
    expect(y.quarters.map((q: { revenue: string }) => q.revenue)).toEqual(['10000.00', '5000.00', '0.00', '0.00']);
    // T1: 10% × 6.000; T2: 10% × 11.000 minus këstet e deklaruara (ende asnjë)
    expect(y.quarters[0].suggestion).toMatchObject({ base: '6000.00', amount: '600.00' });
    expect(y.quarters[1].suggestion).toMatchObject({ base: '11000.00', amount: '1100.00' });
    expect(y.quarters[0]).toMatchObject({ ended: true, declared: null, overdue: true });
  });

  it('deklarimi sipas radhës: Dt 1510 / Kr 2400 në fund të tremujorit; shuma mund të ndryshohet', async () => {
    const early = await http.post(`/businesses/${b}/prepayments/2025/2`).send({});
    expect(early.status).toBe(400);
    expect(early.body.message).toBe('Deklaro më parë Tremujori I 2025');

    const q1 = await http.post(`/businesses/${b}/prepayments/2025/1`).send({});
    expect(q1.body.message ?? q1.status).toBe(201);
    expect(q1.body).toMatchObject({ quarter: 1, regime: 'corporate', method: 'actual', base: '6000.00', computed: '600.00', amount: '600.00', due: '2025-04-15', status: 'posted' });
    decl[1] = q1.body;
    const again = await http.post(`/businesses/${b}/prepayments/2025/1`).send({});
    expect(again.body.message).toContain('është deklaruar tashmë');

    expect((await year(2025)).quarters[1].suggestion.amount).toBe('500.00');
    const q2 = await http.post(`/businesses/${b}/prepayments/2025/2`).send({ amount: '450,00', note: 'Vlerësimi i kontabilistit' });
    expect(q2.body).toMatchObject({ computed: '500.00', amount: '450.00', note: 'Vlerësimi i kontabilistit' });
    decl[2] = q2.body;
    // T3: 1.100 − (600 + 450)
    const q3 = await http.post(`/businesses/${b}/prepayments/2025/3`).send({});
    expect(q3.body).toMatchObject({ base: '11000.00', computed: '50.00', amount: '50.00' });
    decl[3] = q3.body;
    // T4: fitimi 10.000 → 1.000 < 1.100 të deklaruara: kësti 0, pa regjistrim
    const q4 = await http.post(`/businesses/${b}/prepayments/2025/4`).send({});
    expect(q4.body).toMatchObject({ base: '10000.00', computed: '0.00', amount: '0.00', journalEntryId: null });
    decl[4] = q4.body;

    const t = await tb('2025-12-31');
    expect(t['1510']).toEqual(['1100.00', '0.00']);
    expect(t['2400']).toEqual(['0.00', '1100.00']);
    const e = (await http.get(`/businesses/${b}/journal/${decl[1].journalEntryId}`)).body;
    expect(e).toMatchObject({ date: '2025-03-31', source: 'tax_prepayment', status: 'posted' });

    // Pagesa te ATK-ja me bankë: Dt 2400 / Kr 1110
    await entry(b, acc, '2025-04-14', '2400', '1110', '600');
    const y = await year(2025);
    expect(y.totals).toEqual({ revenue: '15000.00', profit: '10000.00', declared: '1100.00', estimatedTax: '1000.00', remaining: '-100.00' });
    expect(y.accounts).toMatchObject({ at: '2025-12-31', prepaid: { code: '1510', balance: '1100.00' }, payable: { code: '2400', balance: '500.00' } });
    expect(y.quarters.every((q: { overdue: boolean }) => !q.overdue)).toBe(true);
  });

  it('paneli: afati i këstit të tremujorit të kaluar', async () => {
    const d = (await http.get(`/businesses/${b}/dashboard?date=2026-01-10`)).body.deadlines.find((x: { key: string }) => x.key === 'prepayment');
    expect(d).toMatchObject({ label: 'Kësti i tatimit në të ardhura · Tremujori IV 2025', due: '2026-01-15', daysLeft: 5, done: true, amount: '0.00' });
    const d2 = (await http.get(`/businesses/${b}/dashboard?date=2026-04-02`)).body.deadlines.find((x: { key: string }) => x.key === 'prepayment');
    // T1 2026 sipas vitit 2025: 1/4 × 110% × 1.000
    expect(d2).toMatchObject({ due: '2026-04-15', done: false, amount: '275.00', note: 'Kësti nuk është deklaruar' });
  });

  it('anulimi: nga i fundit; storno e regjistrimit; regjistrimi nuk stornohet nga libri', async () => {
    const wrong = await http.post(`/businesses/${b}/prepayments/entries/${decl[2].id}/cancel`).send({});
    expect(wrong.body.message).toBe('Anulo më parë Tremujori III 2025, Tremujori IV 2025');
    const ledger = await http.post(`/businesses/${b}/journal/${decl[1].journalEntryId}/reverse`).send({});
    expect(ledger.status).toBe(400);
    expect(ledger.body.message).toContain('Parapagimet tremujore');

    const c4 = await http.post(`/businesses/${b}/prepayments/entries/${decl[4].id}/cancel`).send({});
    expect(c4.body).toMatchObject({ status: 'cancelled', reversalEntryId: null });
    const c3 = await http.post(`/businesses/${b}/prepayments/entries/${decl[3].id}/cancel`).send({});
    expect(c3.body.status).toBe('cancelled');
    expect(c3.body.reversalEntryId).toBeTruthy();
    expect((await tb('2025-12-31'))['1510']).toEqual(['1100.00', '50.00']);
    const y = await year(2025);
    expect(y.quarters[2]).toMatchObject({ declared: null, cancelled: [expect.objectContaining({ id: decl[3].id })] });
    // Rideklarimi i T3 me shumën e llogaritur
    const q3 = await http.post(`/businesses/${b}/prepayments/2025/3`).send({});
    expect(q3.body).toMatchObject({ amount: '50.00' });

    // Muaji i mbyllur: storno në datën e sotme; deklarimi përsëri në tremujorin e mbyllur refuzohet
    for (let m = 1; m <= 9; m++) {
      const c = await http.post(`/businesses/${b}/periods/2025/${m}/close`).send({});
      expect(c.body.message ?? c.status).toBe(200);
    }
    const c = await http.post(`/businesses/${b}/prepayments/entries/${q3.body.id}/cancel`).send({});
    expect(c.body.message ?? c.status).toBe(201);
    const rev = (await http.get(`/businesses/${b}/journal/${c.body.reversalEntryId}`)).body;
    expect(rev.date).toBe(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Belgrade' }).format(new Date()));
    const closed = await http.post(`/businesses/${b}/prepayments/2025/3`).send({});
    expect(closed.body.message).toBe('Muaji 09/2025 është mbyllur; rihape te Periudhat për ta regjistruar kështin në fund të tremujorit');
    for (let m = 9; m >= 1; m--) await http.post(`/businesses/${b}/periods/2025/${m}/reopen`).send({});
    decl[3] = (await http.post(`/businesses/${b}/prepayments/2025/3`).send({})).body;
    expect(decl[3]).toMatchObject({ amount: '50.00', status: 'posted' });
  });

  it('baza: kësti nuk ndryshon, nuk fshihet dhe regjistrimi duhet të përputhet', async () => {
    await expect(asApp(`update tax_prepayments set amount = 1 where id = $1`, [decl[1].id])).rejects.toThrow(/nuk ndryshon/);
    await expect(asApp(`delete from tax_prepayments where id = $1`, [decl[1].id])).rejects.toThrow(/nuk fshihet/);
    const other = (await entry(b, acc, '2025-06-30', '1510', '1110', '10')).id;
    await expect(asApp(
      `insert into tax_prepayments (business_id, year, quarter, regime, base, computed, amount, due, journal_entry_id, created_by)
       values ($1, 2024, 2, 'corporate', 0, 0, 10, '2024-07-15', $2, $3)`, [b, other, userId],
    )).rejects.toThrow(/regjistrimin e vet/);
  });

  it('viti pasues: sipas tatimit të vitit të kaluar (110% / 4), ose sipas deklaratës vjetore', async () => {
    const y = await year(2026);
    expect(y.settings).toMatchObject({ regime: 'corporate', method: 'prior_year', saved: false });
    expect(y.priorYear).toEqual({ year: 2025, profit: '10000.00', tax: '1000.00', source: 'ledger' });
    expect(y.quarters[0].suggestion).toMatchObject({ base: '1000.00', amount: '275.00' });
    const s = await http.put(`/businesses/${b}/prepayments/2026/settings`).send({ regime: 'corporate', method: 'prior_year', priorYearTax: '1200' });
    expect(s.body.message ?? s.status).toBe(200);
    expect(s.body.priorYear).toMatchObject({ tax: '1200.00', source: 'manual' });
    expect(s.body.quarters.map((q: { suggestion: { amount: string } }) => q.suggestion.amount)).toEqual(['330.00', '330.00', '330.00', '330.00']);
    const bad = await http.put(`/businesses/${b}/prepayments/2026/settings`).send({ regime: 'flat', method: 'prior_year' });
    expect(bad.status).toBe(400);
    // Tremujori që s'ka mbaruar nuk deklarohet
    const future = await http.post(`/businesses/${b}/prepayments/2099/1`).send({});
    expect(future.body.message).toContain('nuk ka mbaruar');
  });

  it('biznes individual sipas qarkullimit 9%: minimumi 37,50 €, 0 pa të hyra, paralajmërimi mbi 30.000 €', async () => {
    b2 = (await http.post('/businesses').send({ firmId, name: 'Studio PT', categoryKey: 'services' })).body.id;
    acc2 = Object.fromEntries((await http.get(`/businesses/${b2}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    await entry(b2, acc2, '2025-01-20', '1110', '4200', '300');
    await entry(b2, acc2, '2025-08-20', '1110', '4200', '1000');
    const s = await http.put(`/businesses/${b2}/prepayments/2025/settings`).send({ regime: 'gross_services' });
    expect(s.body.message ?? s.status).toBe(200);
    expect(s.body.quarters.map((q: { suggestion: { amount: string } }) => q.suggestion.amount)).toEqual(['37.50', '0.00', '90.00', '0.00']);
    expect(s.body.grossLimitExceeded).toBe(false);
    const q1 = await http.post(`/businesses/${b2}/prepayments/2025/1`).send({});
    expect(q1.body).toMatchObject({ regime: 'gross_services', method: null, base: '300.00', amount: '37.50' });
    const q2 = await http.post(`/businesses/${b2}/prepayments/2025/2`).send({});
    expect(q2.body).toMatchObject({ amount: '0.00', journalEntryId: null });
    await entry(b2, acc2, '2025-09-01', '1110', '4200', '30000');
    expect((await year(2025, b2)).grossLimitExceeded).toBe(true);
    // Regjimi kalon në vitin pasues
    expect((await year(2026, b2)).settings).toMatchObject({ regime: 'gross_services', saved: false });

    // I liruar: pa këste
    await http.put(`/businesses/${b2}/prepayments/2024/settings`).send({ regime: 'exempt' });
    const ex = await http.post(`/businesses/${b2}/prepayments/2024/1`).send({});
    expect(ex.body.message).toContain('liruar');
  });
});
