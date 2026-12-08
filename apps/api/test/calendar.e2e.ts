import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CalendarService, occurrences } from '../src/calendar/calendar.service';
import { RemindersService } from '../src/reminders/reminders.service';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';

let app: INestApplication;
type Item = { key: string; kind: string; title: string; date: string; done: boolean; overdue: boolean; daysLeft: number; amount?: string; eventId?: string };

/** Kalendari i afateve: afatet ligjore me statusin, afatet e veta me përsëritje, lejet, kalendari i telefonit dhe njoftimet. */
describe('Kalendari i afateve', () => {
  let office: ReturnType<typeof request.agent>;
  let owner: ReturnType<typeof request.agent>;
  let cashier: ReturnType<typeof request.agent>;
  let outsider: ReturnType<typeof request.agent>;
  let officeUser: string;
  let b: string;
  let b2: string;

  const reg = async (firmName: string, fullName: string, email: string) => {
    const agent = request.agent(app.getHttpServer());
    const r = await agent.post('/auth/register').send({ firmName, fullName, email, password: 'fjalekalim-i-gjate' });
    expect(r.status).toBe(201);
    return { agent, userId: r.body.userId as string, firmId: r.body.firmId as string };
  };
  const cal = async (agent: ReturnType<typeof request.agent>, from: string, to: string, biz = b) => {
    const r = await agent.get(`/businesses/${biz}/calendar?from=${from}&to=${to}`);
    expect(r.status).toBe(200);
    return r.body as Item[];
  };
  const db = async (q: string, params: unknown[] = []) => {
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('app.user_id', $1, true), set_config('app.business_id', $2, true)`, [officeUser, b]);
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
    const o = await reg('Zyra Kalendari', 'Teuta Kontabiliste', 'zyra-kalendari@test.ks');
    office = o.agent;
    officeUser = o.userId;
    b = (await office.post('/businesses').send({ firmId: o.firmId, name: 'Pastiçeri Kalendari', nui: '811229001', categoryKey: 'retail', vatRegistered: true })).body.id;
    b2 = (await office.post('/businesses').send({ firmId: o.firmId, name: 'Studio pa TVSH', nui: '811229002', categoryKey: 'services', vatRegistered: false })).body.id;
    const w = await reg('Pronari Kalendari', 'Arben Pronari', 'pronari-kalendari@test.ks');
    owner = w.agent;
    expect((await office.post(`/businesses/${b}/members`).send({ userId: w.userId, roleKey: 'client_owner' })).status).toBe(201);
    const c = await reg('Arka Kalendari', 'Lule Arkëtare', 'arka-kalendari@test.ks');
    cashier = c.agent;
    expect((await office.post(`/businesses/${b}/members`).send({ userId: c.userId, roleKey: 'cashier' })).status).toBe(201);
    outsider = (await reg('Zyra Tjetër Kalendar', 'Tjetri', 'tjetri-kalendari@test.ks')).agent;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('përsëritjet: dita e fundit e muajit, kapërcimi para periudhës dhe data "deri më"', () => {
    expect(occurrences({ date: '2026-01-31', repeat: 'monthly', until: null }, '2026-02-01', '2026-04-30')).toEqual(['2026-02-28', '2026-03-31', '2026-04-30']);
    expect(occurrences({ date: '2020-03-15', repeat: 'quarterly', until: null }, '2026-01-01', '2026-12-31')).toEqual(['2026-03-15', '2026-06-15', '2026-09-15', '2026-12-15']);
    expect(occurrences({ date: '2026-05-10', repeat: 'yearly', until: '2027-05-09' }, '2026-01-01', '2028-12-31')).toEqual(['2026-05-10']);
    expect(occurrences({ date: '2026-05-10', repeat: 'none', until: null }, '2026-06-01', '2026-12-31')).toEqual([]);
  });

  it('afatet ligjore të vitit: TVSH më 20, këstet më 15, deklarata vjetore më 31 mars; biznesi pa TVSH s’ka TVSH', async () => {
    const items = await cal(office, '2026-01-01', '2026-12-31');
    const vat = items.filter((i) => i.kind === 'vat');
    expect(vat).toHaveLength(12);
    expect(vat[0]).toMatchObject({ date: '2026-01-20', title: 'Deklarata e TVSH-së · dhjetor 2025' });
    expect(items.filter((i) => i.kind === 'prepayment').map((i) => i.date)).toEqual(['2026-01-15', '2026-04-15', '2026-07-15', '2026-10-15']);
    expect(items.find((i) => i.kind === 'annual_return')).toMatchObject({ date: '2026-03-31', title: 'Deklarata vjetore e tatimit në të ardhura · 2025' });
    expect(items.some((i) => i.kind === 'payroll')).toBe(false); // pa punonjës
    const other = await cal(office, '2026-01-01', '2026-12-31', b2);
    expect(other.some((i) => i.kind === 'vat')).toBe(false);
    expect(other.filter((i) => i.kind === 'prepayment')).toHaveLength(4);
    // Periudha shumë e gjatë refuzohet
    expect((await office.get(`/businesses/${b}/calendar?from=2026-01-01&to=2027-06-30`)).status).toBe(400);
  });

  it('deklarata e shënuar si e dorëzuar e mbyll afatin; punonjësi sjell afatin e pagave', async () => {
    const f = await office.post(`/businesses/${b}/declarations`).send({ kind: 'vat', year: 2026, month: 3, filedOn: '2026-04-18', reference: 'EDI-77' });
    expect(f.status).toBe(201);
    await office.post(`/businesses/${b}/payroll/employees`).send({ firstName: 'Drita', lastName: 'Hoxha', personalNo: '1234567891', grossSalary: '600', startDate: '2026-05-10' });
    const items = await cal(office, '2026-04-01', '2026-07-31', b);
    expect(items.find((i) => i.key === 'vat:2026-3')).toMatchObject({ done: true, date: '2026-04-20' });
    expect(items.find((i) => i.key === 'vat:2026-4')).toMatchObject({ done: false });
    // Punonjësi fillon në maj: pagat e majit më 15 qershor, jo të prillit
    expect(items.filter((i) => i.kind === 'payroll').map((i) => i.date)).toEqual(['2026-06-15', '2026-07-15']);
    // I vonuari: afati i kaluar pa deklaratë
    const late = await app.get(CalendarService).business({ userId: officeUser, businessId: b, role: 'firm_owner', permissions: ['business.read', 'reports.read'] }, '2026-05-01', '2026-05-31', '2026-05-25');
    expect(late.find((i) => i.key === 'vat:2026-4')).toMatchObject({ overdue: true, daysLeft: -5 });
  });

  it('afati i vet mujor: krijimi, e kryer për një muaj, data e gabuar refuzohet edhe nga baza', async () => {
    const e = await office.post(`/businesses/${b}/calendar/events`).send({ title: 'Qiraja e dyqanit', date: '2026-01-31', repeat: 'monthly', amount: '450', remindDays: 2 });
    expect(e.status).toBe(201);
    const id = e.body.id as string;
    expect((await office.post(`/businesses/${b}/calendar/events/${id}/done`).send({ occurrence: '2026-02-28' })).status).toBe(200);
    expect((await office.post(`/businesses/${b}/calendar/events/${id}/done`).send({ occurrence: '2026-02-27' })).status).toBe(400);
    const items = (await cal(office, '2026-02-01', '2026-03-31')).filter((i) => i.kind === 'event');
    expect(items.map((i) => [i.date, i.done, i.amount])).toEqual([['2026-02-28', true, '450.00'], ['2026-03-31', false, '450.00']]);
    await expect(db(`insert into calendar_event_done (event_id, business_id, occurrence, done_by) values ($1, $2, '2026-03-30', $3)`, [id, b, officeUser]))
      .rejects.toThrow(/përsëritjet/);
    // "Deri më" pa përsëritje nuk lejohet
    expect((await office.post(`/businesses/${b}/calendar/events`).send({ title: 'Licenca', date: '2026-06-01', until: '2026-12-01' })).status).toBe(400);
    // Ndryshimi në vjetor heq shënimet që s'janë më data të afatit
    expect((await office.put(`/businesses/${b}/calendar/events/${id}`).send({ title: 'Qiraja vjetore', date: '2026-01-31', repeat: 'yearly' })).status).toBe(200);
    expect((await db(`select count(*)::int as n from calendar_event_done where event_id = $1`, [id])).rows[0].n).toBe(0);
    expect((await office.delete(`/businesses/${b}/calendar/events/${id}`)).status).toBe(204);
  });

  it('lejet: pronari shton afatet e veta, arkëtari vetëm sheh, i jashtmi nuk sheh fare', async () => {
    expect((await owner.post(`/businesses/${b}/calendar/events`).send({ title: 'Sigurimi i furgonit', date: '2026-09-01', repeat: 'yearly' })).status).toBe(201);
    expect((await cashier.post(`/businesses/${b}/calendar/events`).send({ title: 'Diçka', date: '2026-09-01' })).status).toBe(403);
    const seen = await cal(cashier, '2026-01-01', '2026-12-31');
    expect(seen.some((i) => i.kind === 'vat')).toBe(false); // pa raportet
    expect(seen.some((i) => i.title === 'Sigurimi i furgonit')).toBe(true);
    expect([403, 404]).toContain((await outsider.get(`/businesses/${b}/calendar?from=2026-01-01&to=2026-12-31`)).status);
    // Kalendari i zyrës përmbledh të dy bizneset
    const all = (await office.get('/calendar?from=2026-04-01&to=2026-04-30')).body as (Item & { businessName: string })[];
    expect(new Set(all.map((i) => i.businessName))).toEqual(new Set(['Pastiçeri Kalendari', 'Studio pa TVSH']));
  });

  it('kalendari i telefonit: lidhja me token, njoftimet sipas ditëve të zgjedhura, ridhënia e tokenit e prish të vjetrën', async () => {
    expect((await office.get('/me/calendar-feed')).body).toMatchObject({ active: false });
    const { token } = (await office.post('/me/calendar-feed')).body;
    const anon = request(app.getHttpServer());
    const r = await anon.get(`/calendar/feed/${token}.ics`);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/text\/calendar/);
    const ics = r.text;
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics).toContain('SUMMARY:Kësti i tatimit');
    expect(ics).toContain('TRIGGER:-P4DT15H'); // 5 ditë para, në 09:00
    expect(ics).toContain('TRIGGER:PT9H'); // dita e afatit
    expect(ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
    expect((await office.get('/me/calendar-feed')).body).toMatchObject({ active: true });
    const { token: second } = (await office.post('/me/calendar-feed')).body;
    expect((await anon.get(`/calendar/feed/${token}.ics`)).status).toBe(404);
    expect((await anon.get(`/calendar/feed/${second}.ics`)).status).toBe(200);
    expect((await office.delete('/me/calendar-feed')).status).toBe(204);
    expect((await anon.get(`/calendar/feed/${second}.ics`)).status).toBe(404);
  });

  it('njoftimet me email: ditët e zgjedhura dhe afati i vet në ditën e kujtesës', async () => {
    const s = await office.put('/me/notifications').send({ deadlineDigest: true, digestDays: [7, 1, 1] });
    expect(s.body).toMatchObject({ digestDays: [7, 1] });
    expect((await office.put('/me/notifications').send({ deadlineDigest: true, digestDays: [4] })).status).toBe(400);
    await expect(db(`update user_settings set digest_days = '{4}' where user_id = $1`, [officeUser])).rejects.toThrow(/digest_days/);
    // Afati i vet me kujtesë 3 ditë para
    await office.post(`/businesses/${b2}/calendar/events`).send({ title: 'Rinovimi i licencës', date: '2026-08-13', remindDays: 3 });
    const rem = app.get(RemindersService);
    const user = { id: officeUser, email: 'zyra-kalendari@test.ks', fullName: 'Teuta Kontabiliste' };
    const d = await rem.digest(user, '2026-08-10');
    expect(d).not.toBeNull();
    const [row] = (await db(`select text from email_outbox where kind = 'deadline_digest' and user_id = $1 order by created_at desc limit 1`, [officeUser])).rows;
    expect(row.text).toContain('Rinovimi i licencës: 13.08.2026 (pas 3 ditësh)');
  });
});
