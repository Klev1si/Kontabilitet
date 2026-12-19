import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { kosovoDate } from '../src/fiscal/fiscal.service';
import { RemindersService } from '../src/reminders/reminders.service';
import { InvoiceDocumentsService } from '../src/invoices/invoice-documents.service';
import { createCanvas } from '@napi-rs/canvas';

let app: INestApplication;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

describe('Kujtesat me email: hapat, grupimi sipas klientit, dorë, dështimi, njoftimet për afatet', () => {
  let http: ReturnType<typeof request.agent>;
  let b: string;
  let userId: string;
  let acc: Record<string, string>;
  const inv: Record<string, string> = {};
  // Datat janë relative ndaj sotit, sepse kujtesa me dorë merr datën e sotme.
  const T = kosovoDate(new Date());
  const run = (date: string) => http.post(`/businesses/${b}/reminders/run`).send({ date });
  const emails = async () => (await http.get(`/businesses/${b}/emails`)).body as { id: string; to: string; subject: string; status: string; invoices: string | null }[];

  beforeAll(async () => {
    delete process.env.SMTP_URL;
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'Zyra Kujtesa', fullName: 'Arta Krasniqi', email: 'kujtesa@test.ks', password: 'fjalekalim-i-gjate' });
    userId = reg.body.userId;
    b = (await http.post('/businesses').send({ firmId: reg.body.firmId, name: 'Dyqani Arbëria', nui: '811000444', categoryKey: 'retail', vatRegistered: true, address: 'Rr. Nëna Terezë 1', municipality: 'Prishtinë' })).body.id;
    acc = Object.fromEntries((await http.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    await http.post(`/businesses/${b}/bank/accounts`).send({ name: 'ProCredit', iban: 'XK051212012345678906' });
    const hotel = (await http.post(`/businesses/${b}/partners`).send({ name: 'Hotel Dukagjini', email: 'financa@hotel.test' })).body.id;
    const pa = (await http.post(`/businesses/${b}/partners`).send({ name: 'Klient pa email' })).body.id;
    const invoice = async (partnerId: string, issueDate: string, dueDate: string, price: number) => {
      const r = await http.post(`/businesses/${b}/invoices`).send({ kind: 'sales', partnerId, issueDate, dueDate, lines: [{ description: 'Mall', accountId: acc['4100'], quantity: 1, unitPrice: price, vatRate: 18 }] });
      expect((await http.post(`/businesses/${b}/invoices/${r.body.id}/issue`)).status).toBe(200);
      return r.body.id as string;
    };
    inv.a = await invoice(hotel, addDays(T, -40), addDays(T, -27), 100); // 118
    inv.b = await invoice(hotel, addDays(T, -10), addDays(T, -3), 50); // 59
    inv.c = await invoice(hotel, addDays(T, -5), addDays(T, -1), 10); // 11.80
    inv.d = await invoice(pa, addDays(T, -30), addDays(T, -20), 20);
  });

  afterAll(async () => {
    delete process.env.SMTP_URL;
    await app?.close();
  });

  it('logoja dhe llogaria e zgjedhur shfaqen në PDF vetëm për biznesin përkatës', async () => {
    const url = '/businesses/' + b + '/invoice-preferences';
    const ctx = { userId, businessId: b, permissions: [], role: 'firm_owner' };
    const pdf = () => app.get(InvoiceDocumentsService).pdf(ctx, inv.a);
    const initial = { bank: 'all', logo: null, layout: 'classic', accent: '#0f172a', closing: '' };
    await http.get(url).expect(200, initial);
    await http.put(url).send({ ...initial, layout: 'unknown' }).expect(400);
    await http.put(url).send({ ...initial, accent: '#ffffff' }).expect(400);
    await http.put(url).send({ ...initial, closing: 'a'.repeat(161) }).expect(400);
    const banks = (await http.get('/businesses/' + b + '/bank/accounts').expect(200)).body;
    const bank = banks[0].id;
    await http.put(url).send({ bank: '00000000-0000-4000-8000-000000000001', logo: null }).expect(400);
    await http.put(url).send({ bank, logo: 'jo-imazh' }).expect(400);
    const canvas = createCanvas(64, 32);
    canvas.getContext('2d').fillRect(0, 0, 64, 32);
    const logo = canvas.toBuffer('image/png').toString('base64');
    const design = { layout: 'modern', accent: '#0f766e', closing: 'Faleminderit për bashkëpunimin!' };
    await http.put(url).send({ bank, logo, ...design }).expect(200);
    expect((await http.get(url).expect(200)).body).toMatchObject(design);
    const doc = await pdf();
    expect(doc.business).toMatchObject(design);
    expect(doc.business.ibans).toEqual([{ bank: 'ProCredit', iban: expect.any(String) }]);
    expect(doc.body.toString('latin1')).toContain('/Subtype /Image');
    await http.put(url).send({ bank: 'none', logo: null }).expect(200);
    await http.get(url).expect(200, { ...initial, bank: 'none' });
    expect((await pdf()).business.ibans).toEqual([]);
    await http.put(url).send(initial).expect(200);
    expect((await pdf()).business.ibans).toHaveLength(1);
  });

  it('cilësimet: hapat renditen, email-i kontrollohet, fillimisht të fikura', async () => {
    expect((await http.get(`/businesses/${b}/reminders/settings`)).body).toMatchObject({ enabled: false, steps: [3, 15, 30], smtp: false });
    expect((await http.put(`/businesses/${b}/reminders/settings`).send({ enabled: true, steps: [3], replyTo: 'jo-email' })).status).toBe(400);
    expect((await http.put(`/businesses/${b}/reminders/settings`).send({ enabled: true, steps: [0] })).status).toBe(400);
    const r = await http.put(`/businesses/${b}/reminders/settings`).send({ enabled: true, steps: [30, 3, 15, 3], replyTo: 'kontabiliteti@arberia.test', message: '' });
    expect(r.body).toMatchObject({ enabled: true, steps: [3, 15, 30], replyTo: 'kontabiliteti@arberia.test', message: null });
  });

  it('parapamja dhe dërgimi: një email për klient me hapin më të lartë të arritur; klienti pa email mbetet në listë', async () => {
    const due = (await http.get(`/businesses/${b}/reminders/due?date=${T}`)).body;
    expect(due.groups.map((g: { partnerName: string; email: string | null; invoices: { step: number }[] }) => [g.partnerName, g.email, g.invoices.map((i) => i.step)])).toEqual([
      ['Hotel Dukagjini', 'financa@hotel.test', [15, 3]],
      ['Klient pa email', null, [15]],
    ]);
    const r = await run(T);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ sent: 1, failed: 0 });
    expect(r.body.emails[0]).toMatchObject({ to: 'financa@hotel.test', status: 'logged' });
    const e = (await http.get(`/businesses/${b}/emails/${r.body.emails[0].id}`)).body;
    expect(e).toMatchObject({ kind: 'invoice_reminder', replyTo: 'kontabiliteti@arberia.test', createdBy: userId });
    expect(e.subject).toMatch(/^Kujtesë për pagesë: 2 fatura · Dyqani Arbëria$/);
    expect(e.text).toContain('I/E nderuar Hotel Dukagjini');
    expect(e.text).toContain('(vonuar 27 ditë): 118,00 €');
    expect(e.text).toContain('(vonuar 3 ditë): 59,00 €');
    expect(e.text).toContain('Gjithsej për pagesë: 177,00 €');
    expect(e.text).toContain('ProCredit XK05 1212 0123 4567 8906');
    expect(e.text).toContain('NUI 811000444');
    expect(e.html).toContain('<td style="padding:6px 8px;font-weight:bold;text-align:right">177,00 €</td>');
    // E njëjta ditë: asgjë e re
    expect((await run(T)).body.sent).toBe(0);

    // Me dorë, sot, për faturën c (1 ditë vonesë): hapi 3 arrihet pas 2 ditësh, por pas një kujtese me dorë pritet 3 ditë
    const m = await http.post(`/businesses/${b}/invoices/${inv.c}/remind`).send({ message: 'Ju lutem paguani faturën.' });
    expect(m.status).toBe(200);
    expect(m.body).toMatchObject({ to: 'financa@hotel.test', status: 'logged' });
    expect((await http.get(`/businesses/${b}/emails/${m.body.id}`)).body.text).toContain('Ju lutem paguani faturën.');
    expect((await run(addDays(T, 2))).body.sent).toBe(0);
  });

  it('hapi tjetër: pas 30 ditësh, "kujtesë e përsëritur"; ditët e qetësisë pas një kujtese me dorë', async () => {
    // Fatura a arrin 30 ditë, fatura c hapin 3 (pas ditëve të qetësisë): një email i përsëritur me të dyja
    const r = await run(addDays(T, 3));
    expect(r.body.sent).toBe(1);
    expect(r.body.emails[0].subject).toBe('Kujtesë e përsëritur për pagesë: 2 fatura · Dyqani Arbëria');
    const text = (await http.get(`/businesses/${b}/emails/${r.body.emails[0].id}`)).body.text;
    expect(text).toContain('(vonuar 30 ditë): 118,00 €');
    expect(text).toContain('(vonuar 4 ditë): 11,80 €');

    const h = (await http.get(`/businesses/${b}/invoices/${inv.c}/reminders`)).body;
    expect(h.map((x: { step: number; date: string; sentBy: string | null }) => [x.step, x.date, x.sentBy])).toEqual([[3, addDays(T, 3), 'Arta Krasniqi'], [0, T, 'Arta Krasniqi']]);
    // Edhe hapi 3 ka dërgues, sepse u nis me "Dërgo tani"; puna në sfond nuk ka dërgues
  });

  it('me dorë: adresë tjetër, klienti pa email, fatura e paguar ose blerje nuk lejohen', async () => {
    expect((await http.post(`/businesses/${b}/invoices/${inv.d}/remind`).send({})).body.message).toContain('nuk ka email');
    expect((await http.post(`/businesses/${b}/invoices/${inv.d}/remind`).send({ to: 'pronari@klient.test' })).body).toMatchObject({ to: 'pronari@klient.test', status: 'logged' });
    expect((await http.post(`/businesses/${b}/invoices/${inv.d}/remind`).send({ to: 'jo' })).status).toBe(400);
    const supplier = (await http.post(`/businesses/${b}/partners`).send({ name: 'Furnitori', isCustomer: false, isSupplier: true, email: 'f@f.test' })).body.id;
    const p = await http.post(`/businesses/${b}/invoices`).send({ kind: 'purchase', partnerId: supplier, number: 'F-1', issueDate: addDays(T, -5), lines: [{ description: 'x', accountId: acc['5900'], quantity: 1, unitPrice: 10, vatRate: 18 }] });
    await http.post(`/businesses/${b}/invoices/${p.body.id}/issue`);
    expect((await http.post(`/businesses/${b}/invoices/${p.body.id}/remind`).send({})).body.message).toContain('vetëm për fatura shitjeje');
  });

  it('SMTP: dërgimi i vërtetë dhe dështimi (hapi lirohet dhe provohet sërish)', async () => {
    const before = (await emails()).length;
    process.env.SMTP_URL = 'smtp://127.0.0.1:1';
    const f = await run(addDays(T, 13)); // fatura b: 16 ditë vonesë → hapi 15
    expect(f.body).toMatchObject({ sent: 0, failed: 1 });
    expect(f.body.emails[0]).toMatchObject({ status: 'failed' });
    expect(f.body.emails[0].error).toBeTruthy();
    expect((await http.get(`/businesses/${b}/reminders/due?date=${addDays(T, 13)}`)).body.groups[0].invoices.map((i: { step: number }) => i.step)).toEqual([15]);

    process.env.SMTP_URL = 'json';
    const s = await run(addDays(T, 13));
    expect(s.body).toMatchObject({ sent: 1, failed: 0 });
    expect(s.body.emails[0].status).toBe('sent');
    const list = await emails();
    expect(list).toHaveLength(before + 2);
    expect(list.map((e) => e.status)).toContain('failed');
    delete process.env.SMTP_URL;
  });

  it('baza: përmbajtja e email-it nuk ndryshon, kujtesa e dërguar nuk fshihet', async () => {
    const db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    try {
      await db.query('begin');
      await db.query(`select set_config('app.user_id', $1, true), set_config('app.business_id', $2, true)`, [userId, b]);
      const [e] = (await db.query(`select id from email_outbox where status = 'logged' limit 1`)).rows;
      await expect(db.query(`update email_outbox set subject = 'x' where id = $1`, [e.id])).rejects.toThrow(/Statusi i email-it është caktuar/);
      await db.query('rollback');
      await db.query('begin');
      await db.query(`select set_config('app.user_id', $1, true), set_config('app.business_id', $2, true)`, [userId, b]);
      await expect(db.query(`delete from invoice_reminders`)).rejects.toThrow(/nuk fshihet/);
      await db.query('rollback');
      await db.query('begin');
      await db.query(`select set_config('app.user_id', $1, true), set_config('app.business_id', $2, true)`, [userId, b]);
      await expect(db.query(`delete from email_outbox`)).rejects.toThrow(/nuk fshihen/);
      await db.query('rollback');
      // Pa biznesin aktiv nuk shihen email-et e biznesit
      await db.query('begin');
      await db.query(`select set_config('app.user_id', $1, true)`, [userId]);
      expect((await db.query(`select count(*)::int as n from email_outbox where business_id is not null`)).rows[0].n).toBe(0);
      await db.query('rollback');
      expect((await db.query(`select business_id from app_reminder_businesses() where business_id = $1`, [b])).rows).toHaveLength(1);
    } finally {
      await db.end();
    }
  });

  it('njoftimi për afatet: vetëm 5, 2 ose 0 ditë para afatit, një herë në ditë, dhe ndalet nga cilësimet', async () => {
    // Punonjës në muajin e kaluar → afati i pagave më 15 të muajit
    await http.post(`/businesses/${b}/payroll/employees`).send({ firstName: 'Besim', lastName: 'Gashi', personalNo: '1234567890', grossSalary: '500', startDate: '2020-01-01' });
    const rem = app.get(RemindersService);
    const user = { id: userId, email: 'kujtesa@test.ks', fullName: 'Arta Krasniqi' };
    const [y, m] = T.split('-');
    expect(await rem.digest(user, `${y}-${m}-12`)).toBeNull(); // 3 ditë
    const d = await rem.digest(user, `${y}-${m}-13`); // 2 ditë
    expect(d).toMatchObject({ status: 'logged' });
    expect(await rem.digest(user, `${y}-${m}-13`)).toBeNull(); // një herë në ditë

    expect((await http.get('/me/notifications')).body).toMatchObject({ deadlineDigest: true, digestDays: [5, 2, 0] });
    expect((await http.put('/me/notifications').send({ deadlineDigest: false })).body.deadlineDigest).toBe(false);
    const db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    try {
      expect((await db.query(`select * from app_digest_users() where user_id = $1`, [userId])).rows).toHaveLength(0);
      // Njoftimi shihet vetëm nga vetë përdoruesi
      await db.query('begin');
      await db.query(`select set_config('app.user_id', $1, true)`, [userId]);
      const [row] = (await db.query(`select subject, text from email_outbox where kind = 'deadline_digest'`)).rows;
      expect(row.subject).toBe('Kontabilist: afatet e 2 ditëve të ardhshme');
      expect(row.text).toContain('Dyqani Arbëria');
      expect(row.text).toContain('Pagat dhe kontributet');
      await db.query('rollback');
    } finally {
      await db.end();
    }
  });
});
