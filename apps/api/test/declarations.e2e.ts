import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';

let app: INestApplication;

describe('Të dhënat e biznesit, TVSH e pazbritshme, liruar/0%, bartja e tepricës dhe deklaratat e dorëzuara', () => {
  let http: ReturnType<typeof request.agent>;
  let firmId: string;
  let userId: string;
  let b: string;
  let acc: Record<string, string>;
  let supplier: string;
  let customer: string;
  let mixed: { id: string; lines: { id: string; vatDeductible: boolean }[] };
  let vatSept: { id: string };

  const invoice = async (kind: 'sales' | 'purchase', date: string, lines: object[], number?: string) => {
    const r = await http.post(`/businesses/${b}/invoices`).send({ kind, partnerId: kind === 'sales' ? customer : supplier, issueDate: date, number, lines });
    if (r.status !== 201) return r;
    return http.post(`/businesses/${b}/invoices/${r.body.id}/issue`);
  };
  const line = (account: string, price: string, vatRate: number, extra: object = {}) =>
    ({ description: 'Rresht', accountId: acc[account], quantity: 1, unitPrice: price, vatRate, ...extra });
  const vat = async (month: number) => (await http.get(`/businesses/${b}/vat?year=2026&month=${month}`)).body;
  const tb = async (to: string) => {
    const r = await http.get(`/businesses/${b}/reports/trial-balance?to=${to}`);
    return Object.fromEntries(r.body.lines.map((l: { code: string; debit: string; credit: string }) => [l.code, [l.debit, l.credit]]));
  };
  const profile = (body: object) => http.put(`/businesses/${b}`).send({ name: 'Dyqani Dardani', vatRegistered: true, ...body });
  const declare = (body: object) => http.post(`/businesses/${b}/declarations`).send(body);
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
  const member = async (email: string, roleKey: string) => {
    const agent = request.agent(app.getHttpServer());
    const r = await agent.post('/auth/register').send({ firmName: `Firma ${roleKey}`, fullName: `Përdorues ${roleKey}`, email, password: 'fjalekalim-i-gjate' });
    await http.post(`/businesses/${b}/members`).send({ userId: r.body.userId, roleKey });
    return agent;
  };

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'Zyra Deklarata', fullName: 'Test', email: 'deklarata@test.ks', password: 'fjalekalim-i-gjate' });
    firmId = reg.body.firmId;
    userId = reg.body.userId;
    b = (await http.post('/businesses').send({ firmId, name: 'Dyqani D', categoryKey: 'retail', vatRegistered: true })).body.id;
    acc = Object.fromEntries((await http.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    supplier = (await http.post(`/businesses/${b}/partners`).send({ name: 'Furnitori', isCustomer: false, isSupplier: true })).body.id;
    customer = (await http.post(`/businesses/${b}/partners`).send({ name: 'Klienti', isCustomer: true })).body.id;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('të dhënat e biznesit ndryshohen: emri, forma juridike, NUI, data e regjistrimit në TVSH', async () => {
    expect((await http.get('/legal-forms')).body.map((f: { key: string }) => f.key)).toEqual(['bi', 'shpk', 'sha', 'op', 'other']);
    expect((await profile({ legalForm: 'xyz' })).status).toBe(400);
    expect((await profile({ nui: '123' })).status).toBe(400);
    const r = await profile({ legalForm: 'shpk', nui: '811000111', vatNumber: '330000111', vatRegisteredFrom: '2026-09-15', municipality: 'Prishtinë' });
    expect(r.body.message ?? r.status).toBe(200);
    expect(r.body).toMatchObject({ name: 'Dyqani Dardani', legalForm: 'shpk', nui: '811000111', vatRegisteredFrom: '2026-09-15', municipality: 'Prishtinë', warnings: [] });
    expect((await http.get(`/businesses/${b}`)).body).toMatchObject({ legalForm: 'shpk', vatRegisteredFrom: '2026-09-15' });
    const audit = await asApp(`select data from audit_log where entity = 'business' and action = 'update'`, []);
    expect(audit.rows[0].data).toMatchObject({ name: { from: 'Dyqani D', to: 'Dyqani Dardani' }, legalForm: { from: null, to: 'shpk' } });
    // Zyra dhe kategoria nuk ndryshojnë as drejtpërdrejt në bazë
    await expect(asApp(`update businesses set category_key = 'services' where id = $1`, [b])).rejects.toThrow(/nuk ndryshojnë/);
  });

  it('para datës së regjistrimit: shitja me TVSH refuzohet, TVSH e blerjes shkon në kosto', async () => {
    const sale = await invoice('sales', '2026-09-10', [line('4100', '100', 18)]);
    expect(sale.status).toBe(400);
    expect(sale.body.message).toContain('nga 2026-09-15');
    const p = await invoice('purchase', '2026-09-10', [line('5300', '100', 18)], 'F-1');
    expect(p.body.message ?? p.status).toBe(200);
    expect(p.body.lines[0]).toMatchObject({ vatDeductible: false, vat: '18.00' });
    const t = await tb('2026-09-14');
    expect(t['5300']).toEqual(['118.00', '0.00']);
    expect(t['1400']).toBeUndefined();
  });

  it('pas regjistrimit: TVSH e pazbritshme për rresht, furnizim i liruar ndaj 0%', async () => {
    expect((await invoice('sales', '2026-09-20', [line('4100', '100', 18)])).status).toBe(200);
    // Data e regjistrimit nuk mund të shkojë pas shitjes me TVSH
    const late = await profile({ vatRegisteredFrom: '2026-09-25' });
    expect(late.status).toBe(400);
    expect(late.body.message).toContain('para 2026-09-25');

    const p = await invoice('purchase', '2026-09-20', [line('1300', '200', 18), line('5300', '50', 18, { vatDeductible: false })], 'F-2');
    expect(p.body.message ?? p.status).toBe(200);
    mixed = p.body;
    expect(mixed.lines.map((l) => l.vatDeductible)).toEqual([true, false]);
    const entry = (await http.get(`/businesses/${b}/journal/${p.body.journalEntryId}`)).body;
    const by = Object.fromEntries(entry.lines.map((l: { accountCode: string; debit: string; credit: string }) => [l.accountCode, [l.debit, l.credit]]));
    expect(by).toMatchObject({ '1300': ['200.00', '0.00'], '5300': ['59.00', '0.00'], '1400': ['36.00', '0.00'], '2100': ['0.00', '295.00'] });

    expect((await invoice('sales', '2026-09-22', [line('4100', '40', 18, { vatExempt: true })])).status).toBe(400);
    expect((await invoice('sales', '2026-09-22', [line('4100', '40', 0, { vatDeductible: false })])).status).toBe(400);
    const s = await invoice('sales', '2026-09-22', [line('4100', '300', 0), line('4200', '40', 0, { vatExempt: true })]);
    expect(s.body.message ?? s.status).toBe(200);
    expect(s.body.lines.map((l: { vatExempt: boolean }) => l.vatExempt)).toEqual([false, true]);

    const v = await vat(9);
    expect(v.summary).toMatchObject({
      outputVat: '18.00', zeroRated: '300.00', exempt: '40.00', inputVat: '36.00', inputVat18: '36.00', nonDeductibleVat: '27.00',
      carriedIn: '0.00', carriedInSource: 'none', netVat: '-18.00', credit: '18.00',
    });
    expect(v.purchases.totals).toMatchObject({ totalVat: '63.00', nonDeductibleVat: '27.00' });
    expect(v.ledgerCheck.ok).toBe(true);
    const csv = await http.get(`/businesses/${b}/vat/book.csv?year=2026&month=9&book=sales`);
    expect(csv.text).toContain(';0,00;0,00;0,00;0,00;300,00;40,00;340,00;0,00;0,00;340,00');
  });

  it('nota e kreditit të furnitorit ndjek zbritshmërinë e rreshtit', async () => {
    const n = await http.post(`/businesses/${b}/credit-notes`).send({
      invoiceId: mixed.id, number: 'KN-1', issueDate: '2026-10-05', reason: 'Zbritje', returnGoods: false, lines: [{ invoiceLineId: mixed.lines[1].id, quantity: '1' }],
    });
    expect(n.body.message ?? n.status).toBe(201);
    expect(n.body.lines[0]).toMatchObject({ vatDeductible: false });
    const entry = (await http.get(`/businesses/${b}/journal/${n.body.journalEntryId}`)).body;
    const codes = entry.lines.map((l: { accountCode: string; debit: string; credit: string }) => [l.accountCode, l.debit, l.credit]);
    expect(codes).toEqual(expect.arrayContaining([['2100', '59.00', '0.00'], ['5300', '0.00', '59.00']]));
    expect(codes.some((c: string[]) => c[0] === '1400')).toBe(false);
  });

  it('teprica bartet në muajin pasues; me deklaratën e dorëzuar merret nga ajo', async () => {
    expect((await invoice('sales', '2026-10-10', [line('4100', '50', 18)])).status).toBe(200);
    let oct = await vat(10);
    expect(oct.summary).toMatchObject({ outputVat: '9.00', inputVat: '0.00', nonDeductibleVat: '-9.00', carriedIn: '18.00', carriedInSource: 'books', netVat: '-9.00' });
    expect(oct.ledgerCheck.ok).toBe(true);

    // Muaji ende i hapur ose data para fundit të muajit nuk lejohen
    expect((await declare({ kind: 'vat', year: new Date().getUTCFullYear() + 1, month: 12 })).status).toBe(400);
    expect((await declare({ kind: 'vat', year: 2026, month: 9, filedOn: '2026-09-30' })).status).toBe(400);
    expect((await declare({ kind: 'vat', year: 2026, month: 9, amount: '5', carriedOut: '5' })).status).toBe(400);

    const f = await declare({ kind: 'vat', year: 2026, month: 9, filedOn: '2026-10-15', reference: 'TVSH-09' });
    expect(f.body.message ?? f.status).toBe(201);
    vatSept = f.body;
    expect(f.body).toMatchObject({ status: 'filed', amount: '0.00', carriedOut: '18.00', refundRequested: false, snapshot: { outputVat: '18.00', inputVat: '36.00', netVat: '-18.00' } });
    expect((await declare({ kind: 'vat', year: 2026, month: 9 })).status).toBe(409);
    expect((await vat(9)).declaration).toMatchObject({ reference: 'TVSH-09', changedSinceFiling: false });
    oct = await vat(10);
    expect(oct.summary).toMatchObject({ carriedIn: '18.00', carriedInSource: 'declaration', netVat: '-9.00' });

    // Rimbursimi: teprica e shtatorit nuk bartet
    const c = await http.post(`/businesses/${b}/declarations/${vatSept.id}/cancel`).send({ reason: 'Kërkohet rimbursim' });
    expect(c.body).toMatchObject({ status: 'cancelled' });
    expect((await http.post(`/businesses/${b}/declarations/${vatSept.id}/cancel`).send({ reason: 'Sërish' })).status).toBe(400);
    const r = await declare({ kind: 'vat', year: 2026, month: 9, filedOn: '2026-10-15', reference: 'TVSH-09b', refundRequested: true });
    expect(r.body).toMatchObject({ amount: '0.00', carriedOut: '0.00', refundRequested: true });
    oct = await vat(10);
    expect(oct.summary).toMatchObject({ carriedIn: '0.00', carriedInSource: 'declaration', netVat: '9.00', payable: '9.00' });
  });

  it('deklarata e tetorit: paneli e tregon të kryer; ndryshimet pas dorëzimit shënohen', async () => {
    const dashBefore = (await http.get(`/businesses/${b}/dashboard?date=2026-11-10`)).body.deadlines.find((d: { key: string }) => d.key === 'vat');
    expect(dashBefore).toMatchObject({ done: false, amount: '9.00', note: 'Nuk është shënuar si e dorëzuar' });
    expect((await declare({ kind: 'vat', year: 2026, month: 10, filedOn: '2026-11-18' })).body).toMatchObject({ amount: '9.00', carriedOut: '0.00' });
    const dash = (await http.get(`/businesses/${b}/dashboard?date=2026-11-10`)).body.deadlines.find((d: { key: string }) => d.key === 'vat');
    expect(dash).toMatchObject({ done: true, amount: '9.00', note: 'Dorëzuar më 2026-11-18' });

    expect((await invoice('sales', '2026-10-28', [line('4100', '10', 18)])).status).toBe(200);
    expect((await vat(10)).declaration).toMatchObject({ amount: '9.00', changedSinceFiling: true });
    const dash2 = (await http.get(`/businesses/${b}/dashboard?date=2026-11-10`)).body.deadlines.find((d: { key: string }) => d.key === 'vat');
    expect(dash2.note).toContain('librat kanë ndryshuar pas dorëzimit');
    // Nëntori merr tepricën nga deklarata e tetorit (0), jo nga librat e ndryshuar
    expect((await vat(11)).summary).toMatchObject({ carriedIn: '0.00', carriedInSource: 'declaration' });
  });

  it('teprica nga programi i vjetër: deklarata e muajit para fillimit me shifrat e deklaruara', async () => {
    const other = (await http.post('/businesses').send({ firmId, name: 'Biznesi i ri', categoryKey: 'retail', vatRegistered: true })).body.id;
    const f = await http.post(`/businesses/${other}/declarations`).send({ kind: 'vat', year: 2026, month: 8, filedOn: '2026-09-18', amount: '0', carriedOut: '500' });
    expect(f.body).toMatchObject({ amount: '0.00', carriedOut: '500.00', snapshot: { overridden: true, computedCarriedOut: '0.00' } });
    const v = (await http.get(`/businesses/${other}/vat?year=2026&month=10`)).body;
    expect(v.summary).toMatchObject({ carriedIn: '500.00', carriedInSource: 'books', netVat: '-500.00' });
  });

  it('tatimi në burim dhe pagat: pa bartje; pagat kërkojnë listëpagesën e postuar', async () => {
    expect((await declare({ kind: 'withholding', year: 2026, month: 10, refundRequested: true })).status).toBe(400);
    expect((await declare({ kind: 'withholding', year: 2026, month: 10, filedOn: '2026-11-12' })).body).toMatchObject({ kind: 'withholding', amount: '0.00' });
    expect((await http.get(`/businesses/${b}/withholding?year=2026&month=10`)).body.declaration).toMatchObject({ filedOn: '2026-11-12', changedSinceFiling: false });
    const p = await declare({ kind: 'payroll', year: 2026, month: 10 });
    expect(p.status).toBe(400);
    expect(p.body.message).toContain('nuk është postuar');
    const list = (await http.get(`/businesses/${b}/declarations?year=2026`)).body;
    expect(list.map((d: { kind: string; month: number; status: string }) => `${d.kind}-${d.month}-${d.status}`)).toEqual([
      'vat-9-cancelled', 'vat-9-filed', 'vat-10-filed', 'withholding-10-filed',
    ]);
    expect(list[0]).toMatchObject({ label: 'Deklarata e TVSH-së', filedByName: 'Test' });
  });

  it('qendra dallon deklarimin, pagesën e pjesshme dhe pagesën e plotë, pa postim të dytë', async () => {
    const base = `/businesses/${b}/declarations`;
    const view = async () => (await http.get(base + '/center?year=2026&mode=company').expect(200)).body;
    const first = await view();
    expect(first.owner).toBeNull();
    const row = (data: typeof first, key: string) => data.rows.find((r: { key: string }) => r.key === key);
    const vat = row(first, 'vat:2026-10');
    const estimate = await http.get(base + '/preview?year=2026&month=10&kind=vat').expect(200);
    expect(estimate.body.amount).toBe('10.80');
    expect(vat).toMatchObject({ amount: '9.00', paid: '0.00', remaining: '9.00' });
    expect(row(first, 'vat:2026-12').due).toBe('2027-01-20');
    expect(row(first, 'withholding:2026-10').remaining).toBe('0.00');
    const before = await tb('2026-12-31');
    const confirm = (id: string, amount: string, reference: string) =>
      http.post(base + '/confirmations').send({ type: 'payment', year: 2026, id, amount, reference, date: '2026-11-19' });
    await confirm(vat.id, '3.15', 'B-01').expect(201);
    await confirm(vat.id, '3.15', 'b-01').expect(409);
    await confirm(vat.id, '5.86', 'B-02').expect(400);
    expect(row(await view(), vat.key)).toMatchObject({ paid: '3.15', remaining: '5.85' });
    const results = await Promise.all([confirm(vat.id, '5.85', 'B-02'), confirm(vat.id, '5.85', 'B-03')]);
    expect(results.map(r => r.status).sort()).toEqual([201, 400]);
    const paid = row(await view(), vat.key);
    expect(paid).toMatchObject({ paid: '9.00', remaining: '0.00' });
    expect(paid.payments).toHaveLength(2);
    expect(await tb('2026-12-31')).toEqual(before);
  });

  it('shënon dorëzimin e pronarit veç pagesave dhe izolon bizneset', async () => {
    const biz = await http.post('/businesses').send({ firmId, name: 'Test BI', categoryKey: 'individual', legalForm: 'bi', vatRegistered: false }).expect(201);
    const base = `/businesses/${biz.body.id}/declarations`;
    const body = { year: 2026, type: 'owner', period: 'IS-1', reference: 'TEST-EDI-1', date: '2026-04-05' };
    await http.post(base + '/confirmations').send({ ...body, date: '2026-03-31' }).expect(400);
    await http.post(base + '/confirmations').send({ ...body, period: 'IL-1' }).expect(400);
    await http.post(base + '/confirmations').send(body).expect(201);
    await http.post(base + '/confirmations').send(body).expect(409);
    const center = (await http.get(base + '/center?year=2026&mode=individual').expect(200)).body;
    expect(center.owner.filings).toMatchObject([{ period: 'IS-1', reference: body.reference }]);
    expect(center.owner.payments).toEqual([]);
    expect(center.rows.some((r: { kind: string }) => ['prepayment', 'annual_return'].includes(r.kind))).toBe(false);
    const foreign = (await http.get(`/businesses/${b}/declarations?year=2026`)).body.find((d: { status: string }) => d.status === 'filed');
    await http.post(base + '/confirmations').send({
      type: 'payment', id: foreign.id, year: 2026, date: body.date, reference: 'B-1', amount: '1.00',
    }).expect(404);
  });

  it('ndjek planin e nënshkruar dhe krahason vetëm pagesat deri në datën e pasqyrës', async () => {
    const base = `/businesses/${b}/agreements`;
    const plan = {
      reference: 'TEST-ATK-1', signedOn: '2025-02-01', amount: '100,00',
      installments: [{ due: '2025-02-01', amount: '25' }, { due: '2025-04-15', amount: '75' }],
    };
    await http.post(base).send({ ...plan, amount: '99' }).expect(400);
    await http.post(base).send({ ...plan, installments: [...plan.installments].reverse() }).expect(400);
    const created = await http.post(base).send(plan).expect(201);
    const id = created.body.id;
    await http.post(base).send({ ...plan, reference: 'test-atk-1' }).expect(409);
    const pay = (position: number, amount: string, reference: string, paidOn = '2025-02-01') =>
      http.post(base + '/' + id + '/payments').send({ position, amount, reference, paidOn });
    await pay(1, '10', 'P1').expect(201);
    await pay(1, '10', 'p1').expect(409);
    await pay(1, '15.01', 'P2').expect(400);
    await pay(2, '1', 'P3', '2100-01-01').expect(400);
    const results = await Promise.all([pay(1, '15', 'P2'), pay(1, '15', 'P3')]);
    expect(results.map(r => r.status).sort()).toEqual([201, 400]);
    await pay(2, '30.50', 'P4', '2025-04-01').expect(201);
    const snapshot = { asOf: '2025-03-10', balance: '78', interest: '2', penalties: '1' };
    await http.post(base + '/' + id + '/statements').send(snapshot).expect(201);
    await http.post(base + '/' + id + '/statements').send(snapshot).expect(409);
    const data = (await http.get(base).expect(200)).body.plans[0];
    expect(data).toMatchObject({ paid: '55.50', remaining: '44.50' });
    expect(data.statements[0]).toMatchObject({ balance: '78.00', expected: '75.00', difference: '3.00' });
    const calendar = await http.get(`/businesses/${b}/calendar?from=2025-02-01&to=2025-04-30`).expect(200);
    expect(calendar.body.filter((r: { kind: string }) => r.kind === 'agreement')).toMatchObject([
      { date: '2025-02-01', done: true }, { date: '2025-04-15', done: false, amount: '44.50' },
    ]);
    const other = await http.post('/businesses').send({ firmId, name: 'Test tjetër', categoryKey: 'retail', vatRegistered: true }).expect(201);
    const foreign = `/businesses/${other.body.id}/agreements`;
    expect((await http.get(foreign).expect(200)).body.plans).toEqual([]);
    await http.post(foreign + '/' + id + '/payments').send({ position: 2, amount: '1', reference: 'X', paidOn: '2025-04-01' }).expect(404);
  });

  it('deklarata e dorëzuar nuk ndryshohet as fshihet në bazë', async () => {
    await expect(asApp(`update tax_declarations set amount = 1 where id = $1`, [vatSept.id])).rejects.toThrow(/nuk ndryshohet/);
    await expect(asApp(`update tax_declarations set status = 'filed' where id = $1`, [vatSept.id])).rejects.toThrow(/nuk ndryshohet/);
    await expect(asApp(`delete from tax_declarations where id = $1`, [vatSept.id])).rejects.toThrow(/permission denied|nuk fshihet/);
  });

  it('lejet: llogaritësi i pagave nuk sheh/dorëzon TVSH; kontabilisti kryesor pa qenë administrator i zyrës nuk ndryshon biznesin', async () => {
    const payroll = await member('paga-dekl@test.ks', 'payroll');
    await payroll.get(`/businesses/${b}/agreements`).expect(403);
    await payroll.get(`/businesses/${b}/declarations/center?year=2026&mode=company`).expect(403);
    await payroll.post(`/businesses/${b}/declarations/confirmations`).send({}).expect(403);
    expect((await payroll.post(`/businesses/${b}/declarations`).send({ kind: 'vat', year: 2026, month: 11 })).status).toBe(403);
    expect((await payroll.get(`/businesses/${b}/declarations?year=2026`)).body).toEqual([]);
    expect((await payroll.put(`/businesses/${b}`).send({ name: 'X', vatRegistered: true })).status).toBe(403);
    const chief = await member('kryesor-dekl@test.ks', 'chief_accountant');
    const r = await chief.put(`/businesses/${b}`).send({ name: 'Emër tjetër', vatRegistered: true });
    expect(r.status).toBe(403);
    expect(r.body.message).toContain('administratori i zyrës');
  });

  it('çregjistrimi nga TVSH: dokumentet e vjetra mbeten, të rejat pa TVSH', async () => {
    const r = await profile({ vatRegistered: false, vatRegisteredFrom: '2026-09-15' });
    expect(r.body.message ?? r.status).toBe(200);
    expect(r.body).toMatchObject({ vatRegistered: false, vatRegisteredFrom: null });
    expect(r.body.warnings[0]).toContain('ruajnë TVSH-në');
    expect((await invoice('sales', '2026-11-05', [line('4100', '100', 18)])).status).toBe(400);
    const p = await invoice('purchase', '2026-11-05', [line('5300', '100', 18)], 'F-3');
    expect(p.body.lines[0]).toMatchObject({ vatDeductible: false });
    expect((await vat(9)).summary).toMatchObject({ outputVat: '18.00', inputVat: '36.00' });
    // Rikthimi në TVSH: data nuk mund të jetë pas shitjeve të vjetra me TVSH (ruhet vetëm një datë regjistrimi)
    expect((await profile({ vatRegistered: true, vatRegisteredFrom: '2026-11-01' })).status).toBe(400);
    // Paralajmëron për blerjet e regjistruara pa zbritje në periudhën me TVSH (F-3; F-2 ka zbritje)
    const back = await profile({ vatRegistered: true, vatRegisteredFrom: '2026-09-15' });
    expect(back.body.message ?? back.status).toBe(200);
    expect(back.body.warnings[0]).toContain('1 fatura blerjeje');
  });
});
