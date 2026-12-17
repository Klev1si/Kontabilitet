import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let app: INestApplication;

describe('Detyrimet e pronarit të biznesit individual', () => {
  let http: ReturnType<typeof request.agent>;
  let biz: string;
  let acc: Record<string, string>;
  const base = () => `/businesses/${biz}`;
  const entry = (date: string, lines: [string, string, string][]) =>
    http.post(`${base()}/journal`).send({
      date, description: 'Test', post: true,
      lines: lines.map(([code, debit, credit]) => ({ accountId: acc[code], debit, credit })),
    });
  const overview = async (year = 2026) => (await http.get(`${base()}/owner-tax/overview?year=${year}`)).body;

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'Zyra BI', fullName: 'Test User', email: 'bi@test.ks', password: 'fjalekalim-i-gjate' });
    const b = await http.post('/businesses').send({ firmId: reg.body.firmId, name: 'BI Test', categoryKey: 'individual', nui: '1234567890', vatRegistered: true });
    biz = b.body.id;
    acc = Object.fromEntries((await http.get(`${base()}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    // TM1: tregti 5,000, shërbime 2,000, shpenzime 1,000
    expect((await entry('2026-02-10', [['1110', '7000', '0'], ['4100', '0', '5000'], ['4200', '0', '2000']])).status).toBe(201);
    expect((await entry('2026-03-10', [['5300', '1000', '0'], ['1110', '0', '1000']])).status).toBe(201);
    // TM2: tregti 500, shërbime 200
    expect((await entry('2026-05-10', [['1110', '700', '0'], ['4100', '0', '500'], ['4200', '0', '200']])).status).toBe(201);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('biznes i vogël: IS 3% / 9% me minimumin 37.50 dhe kontributin minimal', async () => {
    const s = await http.get(`${base()}/owner-tax/settings`);
    expect(s.body).toMatchObject({ regime: 'small', servicesAccountCodes: ['4200'] });
    const o = await overview();
    expect(o.quarters[0]).toMatchObject({ form: 'IS', tradeIncome: '5000.00', servicesIncome: '2000.00', taxDue: '330.00', pensionMinimum: '127.50', deadline: '2026-04-15' });
    expect(o.quarters[1]).toMatchObject({ taxDue: '37.50', minimumApplied: true });
    expect(o.quarters[3]).toMatchObject({ taxDue: '0.00', pensionMinimum: '150.00', deadline: '2027-01-15' });
    expect(o.annual).toMatchObject({ revenue: '7700.00', tax: '367.50' });
    expect(o.deadlines.some((d: { title: string }) => d.title.startsWith('Deklarata e TVSH-së'))).toBe(true);
  });

  it('pagesa postohet te 3150 dhe anulohet me storno', async () => {
    const p = await http.post(`${base()}/owner-tax/payments`).send({ year: 2026, quarter: 1, kind: 'tax', date: '2026-04-14', amount: '330', moneyAccountId: acc['1110'] });
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    await http.post(`${base()}/owner-tax/payments`).send({ year: 2026, quarter: 1, kind: 'pension', date: '2026-04-14', amount: '127.50', moneyAccountId: acc['1110'] });
    let o = await overview();
    expect(o.quarters[0]).toMatchObject({ taxPaid: '330.00', pensionPaid: '127.50', status: 'paid' });
    const tb = await http.get(`${base()}/reports/trial-balance`);
    const line = tb.body.lines.find((l: { code: string }) => l.code === '3150');
    expect(line).toMatchObject({ debit: '457.50' });
    // regjistrimi nuk stornohet nga Regjistrimet
    expect((await http.post(`${base()}/journal/${p.body.journalEntryId}/reverse`).send({})).status).toBe(400);
    const c = await http.post(`${base()}/owner-tax/payments/${p.body.id}/cancel`).send({});
    expect(c.status).toBe(201);
    expect(c.body.cancelledAt).toBeTruthy();
    o = await overview();
    expect(o.quarters[0]).toMatchObject({ taxPaid: '0.00', taxOutstanding: '330.00' });
    expect((await http.post(`${base()}/owner-tax/payments/${p.body.id}/cancel`).send({})).status).toBe(400);
    expect((await http.post(`${base()}/owner-tax/payments`).send({ year: 2026, quarter: 0, kind: 'pension', date: '2026-04-14', amount: '1', moneyAccountId: acc['1110'] })).status).toBe(400);
    expect((await http.post(`${base()}/owner-tax/payments`).send({ year: 2026, quarter: 1, kind: 'tax', date: '2026-04-14', amount: '1', moneyAccountId: acc['4100'] })).status).toBe(400);
  });

  it('të ardhura reale: këstet IL dhe deklarata vjetore PD', async () => {
    const r = await http.put(`${base()}/owner-tax/settings`).send({ regime: 'real', ownerName: 'Pronari', ownerPersonalNo: '1234567890', advanceMethod: 'estimate' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const o = await overview();
    // TM1 fitimi 6,000 → vit 24,000 − pensioni 510 → TAP 2,001 → ¼ = 500.25
    expect(o.quarters[0]).toMatchObject({ form: 'IL', profit: '6000.00', estimatedAnnualTax: '2001.00', taxDue: '500.25', pensionSuggested: '600.00' });
    // PD: fitimi 6,700; pensioni 127.50 zbritet → 6,572.50 → 192 + 117.25
    expect(o.annual).toMatchObject({ form: 'PD', deadline: '2027-03-31', profit: '6700.00', pensionDeduction: '127.50', taxable: '6572.50', tax: '309.25', toPay: '309.25' });
    const b = await http.put(`${base()}/owner-tax/settings`).send({ regime: 'real', advanceMethod: 'prior_year', priorYearTax: '400' });
    expect(b.status).toBe(200);
    expect((await overview()).quarters[2].taxDue).toBe('110.00');
    expect((await http.put(`${base()}/owner-tax/settings`).send({ regime: 'real', ownerPersonalNo: '123' })).status).toBe(400);
  });
});
