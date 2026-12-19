import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let app: INestApplication;

describe('Pagat: punonjësit, listëpagesa, regjistrimi, deklarata', () => {
  let http: ReturnType<typeof request.agent>;
  let b: string;
  let acc: Record<string, string>;
  const e: Record<string, string> = {};
  let run: string;

  const tb = async (to = '2026-12-31') => {
    const r = await http.get(`/businesses/${b}/reports/trial-balance?to=${to}`);
    return Object.fromEntries(r.body.lines.map((l: { code: string; debit: string; credit: string }) => [l.code, [l.debit, l.credit]]));
  };
  const employee = (body: object) => http.post(`/businesses/${b}/payroll/employees`).send({ startDate: '2025-01-01', ...body });

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'Zyra Paga', fullName: 'Arta Krasniqi', email: 'paga@test.ks', password: 'fjalekalim-i-gjate' });
    b = (await http.post('/businesses').send({ firmId: reg.body.firmId, name: 'Ndërtimi Sh.p.k.', nui: '811000111', categoryKey: 'construction', vatRegistered: true })).body.id;
    acc = Object.fromEntries((await http.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
  });

  afterAll(async () => {
    await app?.close();
  });

  it('punonjësit: numri personal 10 shifra dhe unik, IBAN, data e largimit', async () => {
    const a = await employee({ firstName: 'Besim', lastName: 'Gashi', personalNo: '1234567890', position: 'Inxhinier', grossSalary: '1000', iban: 'XK05 1212 0123 4567 8906' });
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ iban: 'XK051212012345678906', primaryEmployer: true, grossSalary: '1000.00' });
    e.besim = a.body.id;
    e.drita = (await employee({ firstName: 'Drita', lastName: 'Hoxha', personalNo: '1234567891', grossSalary: '420' })).body.id;
    e.ilir = (await employee({ firstName: 'Ilir', lastName: 'Berisha', personalNo: '1234567892', grossSalary: '300', primaryEmployer: false })).body.id;
    e.vjeter = (await employee({ firstName: 'Agim', lastName: 'Krasniqi', personalNo: '1234567893', grossSalary: '500', endDate: '2026-10-15' })).body.id;
    expect((await employee({ firstName: 'X', lastName: 'Y', personalNo: '1234567890', grossSalary: '1' })).body.message).toContain('ekziston');
    expect((await employee({ firstName: 'X', lastName: 'Y', personalNo: '12345', grossSalary: '1' })).status).toBe(400);
    expect((await employee({ firstName: 'X', lastName: 'Y', personalNo: '1234567899', grossSalary: '1', iban: 'jo-iban' })).status).toBe(400);
    expect((await http.get(`/businesses/${b}/payroll/employees`)).body.map((x: { lastName: string }) => x.lastName)).toEqual(['Berisha', 'Gashi', 'Hoxha', 'Krasniqi']);
  });

  it('parapamja: pensioni 5+5%, tatimi 0/8/10% te primari, 10% te sekondari, afati 15 i muajit pasues', async () => {
    const r = await http.post(`/businesses/${b}/payroll/preview`).send({
      year: 2026, month: 11, lines: [{ employeeId: e.besim, gross: '1000' }, { employeeId: e.drita, gross: '420' }, { employeeId: e.ilir, gross: '300' }],
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ payDate: '2026-11-30', entryDate: '2026-11-30', rulesFrom: '2024-08-23', due: '2026-12-15' });
    expect(r.body.lines.map((l: Record<string, string>) => [l.employeeName, l.pensionEmployee, l.taxable, l.tax, l.net])).toEqual([
      ['Besim Gashi', '50.00', '950.00', '66.00', '884.00'],
      // 420 − 21 = 399: (399 − 250) × 8% = 11.92
      ['Drita Hoxha', '21.00', '399.00', '11.92', '387.08'],
      // sekondar: 285 × 10% = 28.50
      ['Ilir Berisha', '15.00', '285.00', '28.50', '256.50'],
    ]);
    expect(r.body.totals).toMatchObject({ gross: '1720.00', pensionEmployee: '86.00', pensionEmployer: '86.00', tax: '106.42', net: '1527.58' });
    expect(r.body.payable).toEqual({ tax: '106.42', pension: '172.00', net: '1527.58' });
    expect(r.body.employerCost).toBe('1806.00');
  });

  it('refuzon: punonjës që ka ikur para muajit, i dyfishtë, paga zero', async () => {
    const post = (lines: object[]) => http.post(`/businesses/${b}/payroll/preview`).send({ year: 2026, month: 11, lines });
    expect((await post([{ employeeId: e.vjeter, gross: '500' }])).body.message).toContain('Agim Krasniqi nuk ka qenë në punë në 11/2026');
    expect((await post([{ employeeId: e.besim, gross: '1' }, { employeeId: e.besim, gross: '2' }])).body.message).toContain('dy herë');
    expect((await post([{ employeeId: e.besim, gross: '0' }])).body.message).toContain('pozitive');
    // tetori: Agim ishte ende në punë
    expect((await post([])).status).toBe(400);
    expect((await http.post(`/businesses/${b}/payroll/preview`).send({ year: 2026, month: 10, lines: [{ employeeId: e.vjeter, gross: '250' }] })).status).toBe(200);
  });

  it('listëpagesa postohet: 5200/5210 në debi, 2300/2310/2320 në kredi; një për muaj', async () => {
    const r = await http.post(`/businesses/${b}/payroll/runs`).send({
      year: 2026, month: 11, payDate: '2026-12-05',
      lines: [{ employeeId: e.besim, gross: '1000' }, { employeeId: e.drita, gross: '420' }, { employeeId: e.ilir, gross: '300' }],
    });
    expect(r.status).toBe(201);
    run = r.body.id;
    const book = await http.get(`/businesses/${b}/payroll/book?year=2026`).expect(200);
    expect(book.body.total).toMatchObject({ gross: '1720.00', employeePension: '86.00', net: '1527.58' });
    await http.get(`/businesses/${b}/payroll/book.xlsx?year=2026`).expect(200).expect('Content-Type', /spreadsheetml/);
    expect(r.body).toMatchObject({ status: 'posted', employeeCount: 3, gross: '1720.00', tax: '106.42', net: '1527.58', payDate: '2026-12-05' });
    expect(r.body.lines[0]).toMatchObject({ employeeName: 'Besim Gashi', position: 'Inxhinier', iban: 'XK051212012345678906' });
    const t = await tb();
    expect(t['5200']).toEqual(['1720.00', '0.00']);
    expect(t['5210']).toEqual(['86.00', '0.00']);
    expect(t['2300']).toEqual(['0.00', '1527.58']);
    expect(t['2310']).toEqual(['0.00', '106.42']);
    expect(t['2320']).toEqual(['0.00', '172.00']);
    const again = await http.post(`/businesses/${b}/payroll/runs`).send({ year: 2026, month: 11, lines: [{ employeeId: e.besim, gross: '1000' }] });
    expect(again.body.message).toContain('janë llogaritur tashmë');
    const entries = (await http.get(`/businesses/${b}/journal`)).body as { id: string; source: string; date: string }[];
    const pe = entries.find((x) => x.source === 'payroll')!;
    expect(pe.date).toBe('2026-11-30');
    expect((await http.post(`/businesses/${b}/journal/${pe.id}/reverse`).send({})).body.message).toContain('Pagat');
  });

  it('pagesa e neto-s nga arka mbyll 2300; punonjësi me paga nuk fshihet', async () => {
    const arka = (await http.post(`/businesses/${b}/cash/registers`).send({ name: 'Arka' })).body.id;
    await http.post(`/businesses/${b}/cash/documents`).send({ cashRegisterId: arka, kind: 'receipt', date: '2026-12-01', description: 'Kapital', lines: [{ accountId: acc['3100'], amount: '2000' }] });
    const p = await http.post(`/businesses/${b}/cash/documents`).send({ cashRegisterId: arka, kind: 'payment', date: '2026-12-05', description: 'Pagat 11/2026', lines: [{ accountId: acc['2300'], amount: '1527.58' }] });
    expect(p.status).toBe(201);
    expect((await tb())['2300']).toEqual(['1527.58', '1527.58']);
    expect((await http.delete(`/businesses/${b}/payroll/employees/${e.besim}`)).body.message).toContain('nuk fshihet');
    expect((await http.patch(`/businesses/${b}/payroll/employees/${e.besim}`).send({ grossSalary: '1100', endDate: '2026-12-31' })).body).toMatchObject({ grossSalary: '1100.00', endDate: '2026-12-31' });
    const tmp = (await employee({ firstName: 'Provë', lastName: 'Gabim', personalNo: '9999999999', grossSalary: '100' })).body.id;
    expect((await http.delete(`/businesses/${b}/payroll/employees/${tmp}`)).status).toBe(204);
  });

  it('deklarata CSV me numrat personalë, kontributet dhe tatimin', async () => {
    const r = await http.get(`/businesses/${b}/payroll/runs/${run}/declaration.csv`);
    expect(r.headers['content-disposition']).toContain('pagat-2026-11.csv');
    const lines = r.text.replace('﻿', '').trim().split('\r\n');
    expect(lines[0]).toBe('Punëdhënësi: Ndërtimi Sh.p.k.;NUI: 811000111;Periudha: 11/2026;Afati: 2026-12-15');
    expect(lines[2]).toBe('1;1234567890;Besim Gashi;Primar;1000,00;50,00;50,00;100,00;950,00;66,00;884,00');
    expect(lines[4]).toContain(';Sekondar;300,00;');
    expect(lines[5]).toBe(';;Gjithsej;;1720,00;86,00;86,00;172,00;1634,00;106,42;1527,58');
  });

  it('anulimi: storno, muaji rillogaritet; muaj i mbyllur kërkon datë të hapur', async () => {
    const c = await http.post(`/businesses/${b}/payroll/runs/${run}/cancel`).send({});
    expect(c.body).toMatchObject({ status: 'cancelled' });
    expect((await tb())['5200']).toEqual(['1720.00', '1720.00']);
    expect((await http.post(`/businesses/${b}/payroll/runs/${run}/cancel`).send({})).body.message).toContain('anuluar tashmë');
    expect((await http.get(`/businesses/${b}/payroll/runs/${run}/declaration.csv`)).status).toBe(400);

    const r2 = await http.post(`/businesses/${b}/payroll/runs`).send({ year: 2026, month: 10, lines: [{ employeeId: e.vjeter, gross: '250' }, { employeeId: e.besim, gross: '1000' }] });
    expect(r2.status).toBe(201);
    expect((await http.post(`/businesses/${b}/periods/2026/10/close`)).status).toBe(200);
    const blocked = await http.post(`/businesses/${b}/payroll/runs/${r2.body.id}/cancel`).send({});
    expect(blocked.status).toBe(400);
    const ok = await http.post(`/businesses/${b}/payroll/runs/${r2.body.id}/cancel`).send({ date: '2026-11-30' });
    expect(ok.body.status).toBe('cancelled');

    const runs = (await http.get(`/businesses/${b}/payroll/runs?year=2026`)).body;
    expect(runs.map((x: { month: number; status: string }) => `${x.month}:${x.status}`)).toEqual(['11:cancelled', '10:cancelled']);
    const re = await http.post(`/businesses/${b}/payroll/runs`).send({ year: 2026, month: 11, lines: [{ employeeId: e.drita, gross: '420' }] });
    expect(re.status).toBe(201);
  });

  it('baza: listëpagesa nuk ndryshon e nuk fshihet; rreshtat nuk shtohen më vonë', async () => {
    const pg = new Client({ connectionString: process.env.DATABASE_URL });
    await pg.connect();
    try {
      const runs = (await http.get(`/businesses/${b}/payroll/runs`)).body as { id: string; status: string }[];
      const live = runs.find((x) => x.status === 'posted')!.id;
      for (const q of [
        `update payroll_runs set net = net where id = '${live}'`,
        `update payroll_runs set gross = 1, net = 1 - pension_employee - tax where id = '${live}'`,
        `delete from payroll_runs where id = '${live}'`,
        `insert into payroll_lines (business_id, run_id, employee_id, line_no, employee_name, personal_no, primary_employer, gross, pension_employee, pension_employer, taxable, tax, net)
           values ('${b}', '${live}', '${e.besim}', 9, 'X', '1234567890', true, 100, 5, 5, 95, 0, 95)`,
        `update employees set personal_no = '5555555555' where id = '${e.besim}'`,
      ]) {
        await pg.query('begin');
        await pg.query(`select set_config('app.business_id', $1, true)`, [b]);
        await expect(pg.query(q)).rejects.toThrow(/nuk ndryshon|nuk fshihet|bashkë me listëpagesën|check constraint/);
        await pg.query('rollback');
      }
    } finally {
      await pg.end();
    }
  });

  it('lejet: llogaritësi i pagave bën pagat, por nuk sheh librin; arkëtari nuk sheh pagat', async () => {
    const member = async (email: string, roleKey: string) => {
      const agent = request.agent(app.getHttpServer());
      const r = await agent.post('/auth/register').send({ firmName: `Firma ${roleKey}`, fullName: `Përdorues ${roleKey}`, email, password: 'fjalekalim-i-gjate' });
      await http.post(`/businesses/${b}/members`).send({ userId: r.body.userId, roleKey });
      return agent;
    };
    const payroll = await member('llogaritesi@test.ks', 'payroll');
    expect((await payroll.get(`/businesses/${b}/payroll/employees`)).status).toBe(200);
    expect((await payroll.post(`/businesses/${b}/payroll/preview`).send({ year: 2026, month: 12, lines: [{ employeeId: e.besim, gross: '1100' }] })).status).toBe(200);
    expect((await payroll.get(`/businesses/${b}/journal`)).status).toBe(403);
    const cashier = await member('arketari-paga@test.ks', 'cashier');
    expect((await cashier.get(`/businesses/${b}/payroll/employees`)).status).toBe(403);
  });
});
