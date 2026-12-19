import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let app: INestApplication;

describe('Paneli: shifrat, afatet, detyrat, paneli i zyrës, lejet', () => {
  let http: ReturnType<typeof request.agent>;
  let b: string;
  let b2: string;
  let acc: Record<string, string>;
  let employee: string;
  const D = '2026-12-10';
  const dash = (date = D) => http.get(`/businesses/${b}/dashboard?date=${date}`);

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'Zyra Paneli', fullName: 'Arta Krasniqi', email: 'paneli@test.ks', password: 'fjalekalim-i-gjate' });
    b = (await http.post('/businesses').send({ firmId: reg.body.firmId, name: 'Dyqani Arbëria', nui: '811000333', categoryKey: 'retail', vatRegistered: true })).body.id;
    b2 = (await http.post('/businesses').send({ firmId: reg.body.firmId, name: 'Zyra Bardhi', categoryKey: 'services', vatRegistered: false })).body.id;
    acc = Object.fromEntries((await http.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    const customer = (await http.post(`/businesses/${b}/partners`).send({ name: 'Hotel Dukagjini' })).body.id;
    const supplier = (await http.post(`/businesses/${b}/partners`).send({ name: 'Furnitori Sh.p.k.', isCustomer: false, isSupplier: true })).body.id;
    const invoice = async (body: object, issue = true) => {
      const r = await http.post(`/businesses/${b}/invoices`).send(body);
      expect(r.status).toBe(201);
      if (issue) expect((await http.post(`/businesses/${b}/invoices/${r.body.id}/issue`)).status).toBe(200);
      return r.body.id as string;
    };
    // Nëntor: shitje 100 + 18 TVSH, afati 20.11 (e vonuar më 10.12); blerje 40 + 7,20 e paguar pjesërisht nuk ka rëndësi
    await invoice({ kind: 'sales', partnerId: customer, issueDate: '2026-11-05', dueDate: '2026-11-20', lines: [{ description: 'Mall', accountId: acc['4100'], quantity: 1, unitPrice: 100, vatRate: 18 }] });
    await invoice({ kind: 'sales', partnerId: customer, issueDate: '2026-12-01', dueDate: '2026-12-31', lines: [{ description: 'Shërbim', accountId: acc['4100'], quantity: 2, unitPrice: 25, vatRate: 0 }] });
    await invoice({ kind: 'purchase', partnerId: supplier, number: 'F-1', issueDate: '2026-11-10', dueDate: '2026-12-15', lines: [{ description: 'Qira', accountId: acc['5900'], quantity: 1, unitPrice: 40, vatRate: 18 }] });
    await invoice({ kind: 'sales', partnerId: customer, issueDate: '2026-12-09', lines: [{ description: 'Draft', accountId: acc['4100'], quantity: 1, unitPrice: 5, vatRate: 18 }] }, false);
    employee = (await http.post(`/businesses/${b}/payroll/employees`).send({ firstName: 'Besim', lastName: 'Gashi', personalNo: '1234567890', grossSalary: '500', startDate: '2026-01-01' })).body.id;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('shifrat: muaji, muaji i kaluar, viti dhe 12 muajt e fundit', async () => {
    const r = await dash();
    expect(r.status).toBe(200);
    expect(r.body.finance.month).toMatchObject({ label: 'dhjetor 2026', revenue: '50.00', expenses: '0.00', result: '50.00' });
    expect(r.body.finance.previousMonth).toMatchObject({ revenue: '100.00', expenses: '40.00', result: '60.00' });
    expect(r.body.finance.year).toMatchObject({ revenue: '150.00', expenses: '40.00', result: '110.00' });
    expect(r.body.finance.trend).toHaveLength(12);
    expect(r.body.finance.trend[0].month).toBe('2026-01');
    expect(r.body.finance.trend.at(-2)).toEqual({ month: '2026-11', revenue: '100.00', expenses: '40.00' });
  });

  it('borxhet: të vonuarat dhe ato me afat brenda 7 ditëve', async () => {
    const r = (await dash()).body;
    expect(r.receivables).toMatchObject({ open: '168.00', openCount: 2, overdue: '118.00', overdueCount: 1 });
    expect(r.receivables.top[0]).toMatchObject({ partnerName: 'Hotel Dukagjini', remaining: '118.00', daysOverdue: 20 });
    expect(r.payables).toMatchObject({ open: '47.20', overdue: '0.00', dueSoon: '47.20', dueSoonCount: 1 });
    expect(r.payables.upcoming).toMatchObject([{ number: 'F-1', remaining: '47.20', daysLeft: 5 }]);
    expect(r.receivables.upcoming).toEqual([]);
    expect((await dash('2026-12-08')).body.payables.upcoming[0].daysLeft).toBe(7);
    expect((await dash('2026-12-15')).body.payables.upcoming[0].daysLeft).toBe(0);
    expect((await dash('2026-12-16')).body.payables.upcoming).toEqual([]);
    // Pas afatit të blerjes
    expect((await dash('2026-12-16')).body.payables).toMatchObject({ overdue: '47.20', overdueCount: 1 });
  });

  it('afatet: TVSH e nëntorit më 20 dhjetor, pagat më 15 dhjetor; detyrat', async () => {
    const r = (await dash()).body;
    expect(r.deadlines).toEqual([
      expect.objectContaining({ key: 'payroll', due: '2026-12-15', daysLeft: 5, done: false, note: 'Listëpagesa nuk është llogaritur' }),
      // 18,00 − 7,20
      expect.objectContaining({ key: 'vat', due: '2026-12-20', daysLeft: 10, done: false, amount: '10.80' }),
    ]);
    expect(r.tasks).toEqual([expect.objectContaining({ key: 'salesDrafts', count: 1, href: 'sales' })]);
    // Pas datës 20 muaji i kaluar duhet mbyllur
    expect((await dash('2026-12-21')).body.tasks.map((t: { key: string }) => t.key)).toContain('periodOpen');

    const run = await http.post(`/businesses/${b}/payroll/runs`).send({ year: 2026, month: 11, payDate: '2026-12-05', lines: [{ employeeId: employee, gross: '500' }] });
    expect(run.status).toBe(201);
    const posted = (await dash()).body.deadlines.find((d: { key: string }) => d.key === 'payroll');
    // 25 + 25 pension, tatimi 200 × 8% + 25 × 10% = 18,50; listëpagesa e postuar nuk e kryen afatin pa deklaratën
    expect(posted).toMatchObject({ done: false, amount: '68.50', note: 'Listëpagesa është postuar · deklarata nuk është shënuar si e dorëzuar' });
    const filed = await http.post(`/businesses/${b}/declarations`).send({ kind: 'payroll', year: 2026, month: 11, filedOn: '2026-12-05', reference: 'EDI-77' });
    expect(filed.status).toBe(201);
    const after = (await dash()).body.deadlines.find((d: { key: string }) => d.key === 'payroll');
    expect(after).toMatchObject({ done: true, amount: '68.50', note: 'Dorëzuar më 2026-12-05 · nr. EDI-77' });
  });

  it('paneli i zyrës: çdo biznes me afatin e radhës dhe borxhet e vonuara', async () => {
    const r = await http.get(`/dashboard?date=${D}`);
    expect(r.status).toBe(200);
    expect(r.body.businesses.map((x: { name: string }) => x.name)).toEqual(['Dyqani Arbëria', 'Zyra Bardhi']);
    expect(r.body.businesses[0]).toMatchObject({ overdueReceivables: '118.00', overdueCount: 1, nextDeadline: { key: 'vat' }, result: '-415.00' });
    // 110 − (bruto 500 + pensioni i punëdhënësit 25) e nëntorit
    // Biznesi pa TVSH dhe pa punonjës nuk ka afate
    expect(r.body.businesses[1]).toMatchObject({ id: b2, nextDeadline: null, overdueCount: 0 });
  });

  it('lejet: llogaritësi i pagave sheh vetëm pagat; arkëtari pa shifrat financiare; të tjerët nuk e shohin biznesin', async () => {
    const member = async (email: string, roleKey: string) => {
      const agent = request.agent(app.getHttpServer());
      const r = await agent.post('/auth/register').send({ firmName: `Firma ${roleKey}`, fullName: `Përdorues ${roleKey}`, email, password: 'fjalekalim-i-gjate' });
      await http.post(`/businesses/${b}/members`).send({ userId: r.body.userId, roleKey });
      return agent;
    };
    const payroll = (await (await member('paga-paneli@test.ks', 'payroll')).get(`/businesses/${b}/dashboard?date=${D}`)).body;
    expect(payroll).toMatchObject({ finance: null, liquidity: null, receivables: null, payables: null, fiscalToday: null, tasks: [] });
    expect(payroll.deadlines.map((d: { key: string }) => d.key)).toEqual(['payroll']);
    const cashierAgent = await member('arka-paneli@test.ks', 'cashier');
    const cashier = (await cashierAgent.get(`/businesses/${b}/dashboard?date=${D}`)).body;
    // Arkëtari vetëm shet: asnjë shifër financiare, borxh apo arkë
    expect(cashier).toMatchObject({ finance: null, fiscalToday: null, liquidity: null, receivables: null, payables: null });
    const office0 = (await cashierAgent.get(`/dashboard?date=${D}`)).body.businesses[0];
    expect(office0).toMatchObject({ overdueReceivables: null, cash: null, result: null });
    const office = (await cashierAgent.get(`/dashboard?date=${D}`)).body;
    expect(office.businesses.map((x: { name: string }) => x.name)).toEqual(['Dyqani Arbëria']);
    const stranger = request.agent(app.getHttpServer());
    await stranger.post('/auth/register').send({ firmName: 'Tjetër', fullName: 'Tjetër Dikush', email: 'tjeter-paneli@test.ks', password: 'fjalekalim-i-gjate' });
    expect((await stranger.get(`/businesses/${b}/dashboard`)).status).toBe(404);
    expect((await stranger.get('/dashboard')).body.businesses).toEqual([]);
  });
});
