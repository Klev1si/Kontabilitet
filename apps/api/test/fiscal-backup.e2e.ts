import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PosCouponMsg } from '../src/fiscal/atk-protocol';
import { kosovoDate } from '../src/fiscal/fiscal.service';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';

let app: INestApplication;

describe('Blloqet rezervë: ndërprerja e arkës, kuponët e letrës dhe regjistrimi me kohën origjinale', () => {
  let http: ReturnType<typeof request.agent>;
  let b: string;
  let userId: string;
  let acc: Record<string, string>;
  let kafe: string;
  let device: string;
  let book: string;
  let outage: string;
  const H = 3_600_000;
  // Ndërprerja nis dy ditë më parë: kuponët e letrës kanë datë të shkuar
  const start = new Date(Math.floor((Date.now() - 50 * H) / 60_000) * 60_000);
  const at = (hours: number) => new Date(start.getTime() + hours * H).toISOString();
  const today = kosovoDate(new Date());
  const p = (path: string) => `/businesses/${b}/fiscal${path}`;
  const sale = (total: string, extra: object = {}) => ({
    items: [{ name: 'Kafe 1kg', itemId: kafe, quantity: 1, unitPrice: total, tax: '18' }], payments: [{ kind: 'cash', amount: total }], ...extra,
  });
  const overview = async () => (await http.get(p('/backup'))).body;
  const stock = async () => (await http.get(`/businesses/${b}/inventory/items`)).body.find((i: { id: string }) => i.id === kafe).quantity as string;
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
    const reg = await http.post('/auth/register').send({ firmName: 'Zyra Blloqeve', fullName: 'Arta Krasniqi', email: 'blloku-rezerve@test.ks', password: 'fjalekalim-i-gjate' });
    userId = reg.body.userId;
    b = (await http.post('/businesses').send({ firmId: reg.body.firmId, name: 'Kafe Rezervë', nui: '811223499', categoryKey: 'retail', vatRegistered: true })).body.id;
    acc = Object.fromEntries((await http.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    kafe = (await http.post(`/businesses/${b}/inventory/items`).send({ code: 'K1', name: 'Kafe 1kg', unit: 'kg', vatRate: 18, salePrice: '11.80' })).body.id;
    const wh = (await http.get(`/businesses/${b}/inventory/warehouses`)).body[0].id;
    // Malli hyn para ndërprerjes, që dalja me datë të shkuar të gjejë stok
    const r = await http.post(`/businesses/${b}/inventory/documents`).send({
      kind: 'receipt', date: kosovoDate(new Date(start.getTime() - 24 * H)), warehouseId: wh, description: 'Hyrje', counterpartAccountId: acc['3100'],
      lines: [{ itemId: kafe, quantity: 20, unitCost: 6 }],
    });
    expect(r.status).toBe(201);
    const arka = (await http.post(`/businesses/${b}/cash/registers`).send({ name: 'Arka' })).body.id;
    device = (await http.post(p('/devices')).send({ name: 'POS 1', branchId: 1, posId: 1, location: 'Prishtinë', cashRegisterId: arka, revenueAccountId: acc['4100'] })).body.id;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('blloku: vargu i numrave, pa mbivendosje brenda së njëjtës seri', async () => {
    const res = await http.post(p('/backup/books')).send({ deviceId: device, series: 'ab', firstNo: 101, lastNo: 150, receivedOn: today });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ series: 'AB', firstNo: 101, lastNo: 150, active: true });
    book = res.body.id;
    const overlap = await http.post(p('/backup/books')).send({ deviceId: device, series: 'AB', firstNo: 150, lastNo: 160, receivedOn: today });
    expect(overlap.status).toBe(400);
    expect(overlap.body.message).toContain('bllok tjetër');
    expect((await http.post(p('/backup/books')).send({ deviceId: device, series: 'AC', firstNo: 101, lastNo: 150, receivedOn: today })).status).toBe(201);
    expect((await http.post(p('/backup/books')).send({ deviceId: device, series: 'AD', firstNo: 10, lastNo: 5, receivedOn: today })).status).toBe(400);
  });

  it('ndërprerja: arka nuk lëshon kuponë derisa të mbyllet; paneli e tregon si detyrë', async () => {
    const res = await http.post(p('/backup/outages')).send({ deviceId: device, startedAt: start.toISOString(), reason: 'Prishje e kompjuterit të arkës' });
    expect(res.status).toBe(201);
    outage = res.body.id;
    expect((await http.post(p('/backup/outages')).send({ deviceId: device, startedAt: at(1), reason: 'E dyta' })).status).toBe(400);
    const blocked = await http.post(p('/coupons')).send({ deviceId: device, ...sale('11.80') });
    expect(blocked.status).toBe(400);
    expect(blocked.body.message).toContain('jashtë funksionit');
    const dash = (await http.get(`/businesses/${b}/dashboard`)).body;
    expect(dash.tasks.map((t: { key: string }) => t.key)).toContain('outagesOpen');
    const o = (await overview()).outages[0];
    expect(o).toMatchObject({ open: true, repairOverdue: true, registerOverdue: false });
    expect(new Date(o.repairBy).getTime() - start.getTime()).toBe(48 * H);
  });

  it('regjistrimi i kuponit të letrës: kupon shitjeje me kohën dhe datën origjinale, në libër, TVSH dhe magazinë', async () => {
    const before = Number(await stock());
    const res = await http.post(p('/backup/coupons')).send({ bookId: book, number: 101, issuedAt: at(1), ...sale('11.80') });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ type: 'sale', total: '11.80', totalTax: '1.80', date: kosovoDate(new Date(at(1))) });
    expect(new Date(res.body.issuedAt).toISOString()).toBe(at(1));
    const [row] = (await asApp(`select details_b64 from fiscal_coupons where id = $1`, [res.body.id])).rows;
    const msg = PosCouponMsg.toObject(PosCouponMsg.decode(Buffer.from(row.details_b64, 'base64')), { longs: String });
    expect(Number(msg.Time)).toBe(Math.floor(new Date(at(1)).getTime() / 1000));
    expect(Number(await stock())).toBe(before - 1);
    const [je] = (await asApp(`select e.date::text as date from journal_entries e join fiscal_coupons c on c.journal_entry_id = e.id where c.id = $1`, [res.body.id])).rows;
    expect(je.date).toBe(kosovoDate(new Date(at(1))));
    const bk = (await overview()).books.find((x: { id: string }) => x.id === book);
    expect(bk).toMatchObject({ registered: 1, voided: 0, remaining: 49, next: 102, gaps: [] });
  });

  it('kontrollet: numri i dyfishtë, jashtë vargut, koha jashtë ndërprerjes ose në të ardhmen', async () => {
    const dup = await http.post(p('/backup/coupons')).send({ bookId: book, number: 101, issuedAt: at(2), ...sale('5.00') });
    expect(dup.status).toBe(400);
    expect(dup.body.message).toContain('më parë');
    expect((await http.post(p('/backup/coupons')).send({ bookId: book, number: 151, issuedAt: at(2), ...sale('5.00') })).status).toBe(400);
    const before = await http.post(p('/backup/coupons')).send({ bookId: book, number: 102, issuedAt: at(-1), ...sale('5.00') });
    expect(before.status).toBe(400);
    expect(before.body.message).toContain('ndërprerje');
    expect((await http.post(p('/backup/coupons')).send({ bookId: book, number: 102, issuedAt: new Date(Date.now() + 2 * H).toISOString(), ...sale('5.00') })).status).toBe(400);
  });

  it('kuponi i prishur mbyll numrin; numri i kapërcyer del si vrimë', async () => {
    const v = await http.post(p('/backup/void')).send({ bookId: book, outageId: outage, number: 102, reason: 'U shkrua gabim, u gris' });
    expect(v.status).toBe(201);
    expect((await http.post(p('/backup/coupons')).send({ bookId: book, number: 104, issuedAt: at(3), ...sale('23.60', { items: [{ name: 'Kafe 1kg', itemId: kafe, quantity: 2, unitPrice: '11.80', tax: '18' }], payments: [{ kind: 'card', amount: '23.60' }] }) })).status).toBe(201);
    const bk = (await overview()).books.find((x: { id: string }) => x.id === book);
    expect(bk).toMatchObject({ registered: 2, voided: 1, next: 103, gaps: [103] });
    const o = (await overview()).outages[0];
    expect(o).toMatchObject({ registered: 2, voided: 1, total: '35.40' });
  });

  it('mbyllja e ndërprerjes: jo para kuponit të fundit të letrës; pastaj arka punon dhe kuponët e vonë regjistrohen brenda kohës së saj', async () => {
    expect((await http.patch(p(`/backup/outages/${outage}`)).send({ endedAt: at(2) })).status).toBe(400);
    const end = await http.patch(p(`/backup/outages/${outage}`)).send({ endedAt: at(4), notice: 'Servisi, fletë nr. 77' });
    expect(end.status).toBe(200);
    expect((await http.post(p('/coupons')).send({ deviceId: device, ...sale('11.80') })).status).toBe(201);
    expect((await http.post(p('/backup/coupons')).send({ bookId: book, number: 103, issuedAt: at(3.5), ...sale('11.80') })).status).toBe(201);
    const after = await http.post(p('/backup/coupons')).send({ bookId: book, number: 105, issuedAt: at(5), ...sale('11.80') });
    expect(after.status).toBe(400);
    expect((await overview()).books.find((x: { id: string }) => x.id === book).gaps).toEqual([]);
    expect((await http.get(`/businesses/${b}/dashboard`)).body.tasks.map((t: { key: string }) => t.key)).not.toContain('outagesOpen');
  });

  it('baza: kuponi i letrës nuk ndryshon; blloku dhe ndërprerja me kuponë nuk fshihen; kupon fiskal me kohë të shkuar pa bllok refuzohet', async () => {
    await expect(asApp(`update fiscal_backup_coupons set number = 140 where book_id = $1 and number = 101`, [book])).rejects.toThrow(/nuk ndryshohet/);
    await expect(asApp(`update fiscal_backup_books set last_no = 200 where id = $1`, [book])).rejects.toThrow(/nuk ndryshon/);
    expect((await http.delete(p(`/backup/books/${book}`))).status).toBe(400);
    expect((await http.delete(p(`/backup/outages/${outage}`))).status).toBe(400);
    await expect(asApp(`
      with c as (select * from fiscal_coupons where business_id = $1 order by coupon_no desc limit 1)
      insert into fiscal_coupons (business_id, device_id, coupon_no, type, environment, verification_no, issued_at, date, operator, total, total_tax, total_no_tax,
        tax_groups, payments, details_b64, signature, qr_code, journal_entry_id, created_by)
      select business_id, device_id, coupon_no + 1, 'sale', environment, verification_no, now() - interval '2 days', date, operator, total, total_tax, total_no_tax,
        tax_groups, payments, details_b64, signature, qr_code, journal_entry_id, created_by from c`, [b])).rejects.toThrow(/kohë të shkuar/);
  });
});
