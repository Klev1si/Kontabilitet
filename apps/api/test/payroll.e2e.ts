import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let app: INestApplication;

async function registerAgent(firmName: string, email: string) {
  const agent = request.agent(app.getHttpServer());
  const r = await agent.post('/auth/register').send({ firmName, fullName: 'Test User', email, password: 'fjalekalim-i-gjate' });
  expect(r.status).toBe(201);
  return { agent, userId: r.body.userId as string, firmId: r.body.firmId as string };
}

const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

describe('Pagat', () => {
  let http: ReturnType<typeof request.agent>;
  let biz: string;
  let acc: Record<string, string>;
  let ana: string;
  let besa: string;
  let runId: string;
  const base = () => `/businesses/${biz}/payroll`;
  const tb = async () => {
    const r = await http.get(`/businesses/${biz}/reports/trial-balance`);
    return Object.fromEntries(r.body.lines.map((l: { code: string; debit: string; credit: string }) => [l.code, { d: l.debit, c: l.credit }]));
  };

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    const owner = await registerAgent('Zyra Pagat', 'pagat@test.ks');
    http = owner.agent;
    const b = await http.post('/businesses').send({ firmId: owner.firmId, name: 'Punëtoria', categoryKey: 'construction', nui: '811000999' });
    biz = b.body.id;
    const accounts = await http.get(`/businesses/${biz}/accounts`);
    acc = Object.fromEntries(accounts.body.map((a: { code: string; id: string }) => [a.code, a.id]));
  });

  afterAll(async () => {
    await app?.close();
  });

  it('regjistron punonjësit dhe kontrollon numrin personal dhe normat e pensionit', async () => {
    const a = await http.post(`${base()}/employees`).send({
      firstName: 'Ana', lastName: 'Krasniqi', personalNo: '1234567890', startDate: '2025-03-01', grossSalary: '1000', iban: 'XK051212012345678906',
    });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(a.body).toMatchObject({ employmentType: 'primary', employeePensionRate: '5.00', employerPensionRate: '5.00', isActive: true });
    ana = a.body.id;
    const b = await http.post(`${base()}/employees`).send({
      firstName: 'Besa', lastName: 'Gashi', personalNo: '1234567891', startDate: '2026-11-15', grossSalary: '600', employmentType: 'secondary',
    });
    besa = b.body.id;
    // larguar para dhjetorit: nuk hyn në listë
    await http.post(`${base()}/employees`).send({ firstName: 'Dren', lastName: 'Hoxha', personalNo: '1234567892', startDate: '2025-01-01', endDate: '2026-10-31', grossSalary: '800' });
    expect((await http.post(`${base()}/employees`).send({ firstName: 'X', lastName: 'Y', personalNo: '12345', startDate: '2026-01-01', grossSalary: '500' })).status).toBe(400);
    expect((await http.post(`${base()}/employees`).send({ firstName: 'X', lastName: 'Y', personalNo: '1234567893', startDate: '2026-01-01', grossSalary: '500', employeePensionRate: '4' })).status).toBe(400);
    const dup = await http.post(`${base()}/employees`).send({ firstName: 'X', lastName: 'Y', personalNo: '1234567890', startDate: '2026-01-01', grossSalary: '500' });
    expect(dup.status).toBe(409);
  });

  it('llogaritësi bruto ↔ neto', async () => {
    const g = await http.get(`${base()}/calculate?year=2026&month=12&gross=1000`);
    expect(g.body).toMatchObject({ tax: '66.00', net: '884.00', employerCost: '1050.00' });
    const n = await http.get(`${base()}/calculate?year=2026&month=12&net=884`);
    expect(n.body.gross).toBe('1000.00');
  });

  it('krijon listën e dhjetorit me punonjësit që punojnë në atë muaj', async () => {
    const r = await http.post(`${base()}/runs`).send({ year: 2026, month: 12 });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    runId = r.body.id;
    expect(r.body).toMatchObject({ status: 'draft', postingDate: '2026-12-31', gross: '1600.00', employeePension: '80.00', employerPension: '80.00', tax: '123.00', net: '1397.00' });
    expect(r.body.lines.map((l: { fullName: string }) => l.fullName)).toEqual(['Ana Krasniqi', 'Besa Gashi']);
    expect((await http.post(`${base()}/runs`).send({ year: 2026, month: 12 })).status).toBe(400);
  });

  it('ndryshon pagën bruto në draft dhe rillogarit', async () => {
    const r = await http.patch(`${base()}/runs/${runId}`).send({ lines: [{ employeeId: ana, gross: '1200' }, { employeeId: besa, gross: '300' }] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    // Ana: 1200 → pension 60, tatueshme 1140, tatim 16 + 69 = 85, neto 1055. Besa: 300 → 15, 285, 28.50, 256.50
    expect(r.body).toMatchObject({ gross: '1500.00', employeePension: '75.00', tax: '113.50', net: '1311.50', dueToAtk: '263.50' });
  });

  it('postimi krijon regjistrimin e pagave', async () => {
    const r = await http.post(`${base()}/runs/${runId}/post`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.status).toBe('posted');
    const t = await tb();
    expect(t['5200']).toEqual({ d: '1500.00', c: '0.00' });
    expect(t['5210']).toEqual({ d: '75.00', c: '0.00' });
    expect(t['2300']).toEqual({ d: '0.00', c: '1311.50' });
    expect(t['2310']).toEqual({ d: '0.00', c: '113.50' });
    expect(t['2320']).toEqual({ d: '0.00', c: '150.00' });
    expect((await http.patch(`${base()}/runs/${runId}`).send({ notes: 'x' })).status).toBe(400);
    expect((await http.delete(`${base()}/runs/${runId}`)).status).toBe(400);
    const entry = await http.get(`/businesses/${biz}/journal-entries/${r.body.journalEntryId}`);
    if (entry.status === 200) expect(entry.body.source).toBe('payroll');
  });

  it('pagesat e neto-s dhe të ATK-së mbyllin detyrimet', async () => {
    const n = await http.post(`${base()}/runs/${runId}/pay`).send({ what: 'net', date: '2027-01-05', moneyAccountId: acc['1110'] });
    expect(n.status, JSON.stringify(n.body)).toBe(200);
    expect((await http.post(`${base()}/runs/${runId}/pay`).send({ what: 'net', date: '2027-01-05', moneyAccountId: acc['1110'] })).status).toBe(400);
    expect((await http.post(`${base()}/runs/${runId}/pay`).send({ what: 'taxes', date: '2027-01-15', moneyAccountId: acc['5200'] })).status).toBe(400);
    const t1 = await http.post(`${base()}/runs/${runId}/pay`).send({ what: 'taxes', date: '2027-01-15', moneyAccountId: acc['1110'] });
    expect(t1.status).toBe(200);
    const t = await tb();
    for (const c of ['2300', '2310', '2320']) expect(t[c].d).toBe(t[c].c);
    expect(t['1110']).toEqual({ d: '0.00', c: '1575.00' });
    const list = await http.get(`${base()}/runs?year=2026`);
    expect(list.body[0]).toMatchObject({ netPaid: true, taxesPaid: true, employeeCount: 2 });
  });

  it('libri i pagave dhe eksporti Excel', async () => {
    const book = await http.get(`${base()}/book?year=2026`);
    expect(book.body.total).toMatchObject({ gross: '1500.00', tax: '113.50' });
    expect(book.body.employees[0]).toMatchObject({ fullName: 'Ana Krasniqi', months: { 12: '1200.00' } });
    const x = await http.get(`${base()}/runs/${runId}/export.xlsx`).buffer(true).parse(binary);
    expect(x.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(x.body);
    const ws = wb.worksheets[0];
    expect(ws.getRow(6).getCell(3).value).toBe('Ana Krasniqi');
    expect(ws.getRow(6).getCell(11).value).toBe(85);
    const y = await http.get(`${base()}/book.xlsx?year=2026`).buffer(true).parse(binary);
    expect(y.status).toBe(200);
  });

  it('anulimi stornon pagat dhe pagesat; muaji mund të llogaritet sërish', async () => {
    const c = await http.post(`${base()}/runs/${runId}/cancel`).send({ reason: 'Gabim në pagë' });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect(c.body.status).toBe('cancelled');
    const t = await tb();
    for (const code of ['5200', '5210', '2300', '2310', '2320', '1110']) expect(t[code].d).toBe(t[code].c);
    const again = await http.post(`${base()}/runs`).send({ year: 2026, month: 12 });
    expect(again.status).toBe(201);
    expect((await http.delete(`${base()}/runs/${again.body.id}`)).status).toBe(204);
  });

  it('punonjësi me paga nuk fshihet; pa paga fshihet', async () => {
    expect((await http.delete(`${base()}/employees/${ana}`)).status).toBe(400);
    const x = await http.post(`${base()}/employees`).send({ firstName: 'Fshi', lastName: 'Mua', personalNo: '1234567899', startDate: '2026-01-01', grossSalary: '500' });
    expect((await http.delete(`${base()}/employees/${x.body.id}`)).status).toBe(204);
  });

  it('pagat janë të fshehura për rolet pa leje dhe për bizneset e tjera', async () => {
    const cashier = await registerAgent('Arka P', 'arka-p@test.ks');
    await http.post(`/businesses/${biz}/members`).send({ userId: cashier.userId, roleKey: 'cashier' });
    expect((await cashier.agent.get(`${base()}/employees`)).status).toBe(403);
    const payroll = await registerAgent('Pagat P', 'pagat-p@test.ks');
    await http.post(`/businesses/${biz}/members`).send({ userId: payroll.userId, roleKey: 'payroll' });
    expect((await payroll.agent.get(`${base()}/employees`)).status).toBe(200);
    const owner = await registerAgent('Pronari P', 'pronari-p@test.ks');
    await http.post(`/businesses/${biz}/members`).send({ userId: owner.userId, roleKey: 'client_owner' });
    expect((await owner.agent.get(`${base()}/runs`)).status).toBe(200);
    expect((await owner.agent.post(`${base()}/runs`).send({ year: 2026, month: 11 })).status).toBe(403);
    const other = await registerAgent('Zyra Tjetër P', 'tjeter-p@test.ks');
    expect((await other.agent.get(`${base()}/employees`)).status).toBe(404);
  });
});
