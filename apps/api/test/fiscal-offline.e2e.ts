import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PosCouponMsg } from '../src/fiscal/atk-protocol';
import { kosovoDate } from '../src/fiscal/fiscal.service';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';

let app: INestApplication;

describe('Arka pa lidhje: shitjet e ruajtura në shfletues bëhen kuponë fiskalë me kohën e shitjes', () => {
  let http: ReturnType<typeof request.agent>;
  let b: string;
  let userId: string;
  let acc: Record<string, string>;
  let kafe: string;
  let device: string;
  const H = 3_600_000;
  const ago = (h: number) => new Date(Math.floor((Date.now() - h * H) / 1000) * 1000).toISOString();
  const sale = (soldAt: string, qty = 1, clientId = randomUUID()) => ({
    clientId, deviceId: device, soldAt,
    items: [{ name: 'Kafe 1kg', itemId: kafe, quantity: qty, unitPrice: '11.80', tax: '18' }],
    payments: [{ kind: 'cash', amount: (qty * 11.8).toFixed(2) }],
  });
  const sync = (sales: object[]) => http.post(`/businesses/${b}/fiscal/offline/sync`).send({ sales });
  const count = async () => (await http.get(`/businesses/${b}/fiscal/coupons`)).body.length as number;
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
    const reg = await http.post('/auth/register').send({ firmName: 'Zyra Offline', fullName: 'Lirie Gashi', email: 'arka-offline@test.ks', password: 'fjalekalim-i-gjate' });
    userId = reg.body.userId;
    b = (await http.post('/businesses').send({ firmId: reg.body.firmId, name: 'Kafe pa Lidhje', nui: '811223477', categoryKey: 'retail', vatRegistered: true })).body.id;
    acc = Object.fromEntries((await http.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    kafe = (await http.post(`/businesses/${b}/inventory/items`).send({ code: 'K1', name: 'Kafe 1kg', unit: 'kg', vatRate: 18, salePrice: '11.80' })).body.id;
    const wh = (await http.get(`/businesses/${b}/inventory/warehouses`)).body[0].id;
    expect((await http.post(`/businesses/${b}/inventory/documents`).send({
      kind: 'receipt', date: kosovoDate(new Date(Date.now() - 80 * H)), warehouseId: wh, description: 'Hyrje', counterpartAccountId: acc['3100'],
      lines: [{ itemId: kafe, quantity: 10, unitCost: 6 }],
    })).status).toBe(201);
    const arka = (await http.post(`/businesses/${b}/cash/registers`).send({ name: 'Arka' })).body.id;
    device = (await http.post(`/businesses/${b}/fiscal/devices`).send({ name: 'POS 1', branchId: 1, posId: 1, location: 'Prishtinë', cashRegisterId: arka, revenueAccountId: acc['4100'] })).body.id;
  });

  afterAll(async () => {
    await app?.close();
  });

  const first = [0, 0, 0].map(() => randomUUID());
  let coupons: { id: string; couponNo: number }[] = [];

  it('sinkronizimi: kupon për çdo shitje me kohën dhe datën e saj, sipas radhës; e vonuara shënohet', async () => {
    // Dërguar jashtë radhe: serveri i rendit sipas kohës
    const res = await sync([sale(ago(0.01), 1, first[2]), sale(ago(50), 1, first[0]), { ...sale(ago(2), 2, first[1]), outageAt: ago(50) }]);
    expect(res.status).toBe(200);
    expect(res.body.maxHours).toBe(48);
    const byId = Object.fromEntries(res.body.results.map((r: { clientId: string }) => [r.clientId, r]));
    expect(byId[first[0]]).toMatchObject({ ok: true, late: true, coupon: { total: '11.80', status: 'sent' } });
    expect(byId[first[1]]).toMatchObject({ ok: true, late: true, coupon: { total: '23.60' } });
    expect(byId[first[2]]).toMatchObject({ ok: true, late: false });
    coupons = first.map((id) => byId[id].coupon);
    expect(coupons[0].couponNo).toBeLessThan(coupons[1].couponNo);
    expect(coupons[1].couponNo).toBeLessThan(coupons[2].couponNo);
    const c0 = (await http.get(`/businesses/${b}/fiscal/coupons/${coupons[0].id}`)).body;
    expect(c0).toMatchObject({ dailyNo: 1, issuedOffline: true });
    const nextDay = (await http.get(`/businesses/${b}/fiscal/coupons/${coupons[1].id}`)).body;
    expect(nextDay.dailyNo).toBe(1);
    expect(c0.date).toBe(kosovoDate(new Date(Date.now() - 50 * H)));
    const [row] = (await asApp(`select details_b64, issued_at from fiscal_coupons where id = $1`, [coupons[0].id])).rows;
    const msg = PosCouponMsg.toObject(PosCouponMsg.decode(Buffer.from(row.details_b64, 'base64')), { longs: String });
    expect(Number(msg.Time)).toBe(Math.floor(new Date(row.issued_at).getTime() / 1000));
    const list = (await http.get(`/businesses/${b}/fiscal/coupons`)).body;
    expect(list.filter((c: { source: string }) => c.source === 'offline')).toHaveLength(3);
    const stock = (await http.get(`/businesses/${b}/inventory/items`)).body.find((i: { id: string }) => i.id === kafe);
    expect(Number(stock.quantity)).toBe(6);
  });

  it('dërgimi i përsëritur (p.sh. përgjigjja humbi në rrugë) kthen të njëjtët kuponë pa krijuar të rinj', async () => {
    const before = await count();
    const res = await sync([sale(ago(50), 1, first[0]), sale(ago(2), 2, first[1])]);
    expect(res.body.results.map((r: { coupon: { id: string } }) => r.coupon.id)).toEqual([coupons[0].id, coupons[1].id]);
    expect(await count()).toBe(before);
  });

  it('një shitje që dështon (stoku, koha në të ardhmen) nuk ndal të tjerat dhe tregon arsyen', async () => {
    const bad = sale(ago(1), 50);
    const future = sale(new Date(Date.now() + 2 * H).toISOString());
    const good = sale(ago(0.5));
    const res = await sync([bad, future, good]);
    const byId = Object.fromEntries(res.body.results.map((r: { clientId: string }) => [r.clientId, r]));
    expect(byId[bad.clientId].ok).toBe(false);
    expect(byId[bad.clientId].error).toBeTruthy();
    expect(byId[future.clientId]).toMatchObject({ ok: false });
    expect(byId[future.clientId].error).toContain('të ardhmen');
    expect(byId[good.clientId].ok).toBe(true);
  });

  it('shitja që arriti online, por përgjigjja humbi: ridërgimi dhe sinkronizimi kthejnë të njëjtin kupon', async () => {
    const s = sale(ago(0));
    const { soldAt: _s, ...online } = s;
    const a = await http.post(`/businesses/${b}/fiscal/coupons`).send(online);
    expect(a.status).toBe(201);
    const before = await count();
    const again = await http.post(`/businesses/${b}/fiscal/coupons`).send(online);
    expect(again.body.id).toBe(a.body.id);
    const res = await sync([s]);
    expect(res.body.results[0]).toMatchObject({ ok: true, late: false, coupon: { id: a.body.id } });
    expect(await count()).toBe(before);
    const row = (await http.get(`/businesses/${b}/fiscal/coupons`)).body.find((c: { id: string }) => c.id === a.body.id);
    expect(row.source).toBeNull();
  });

  it('dy skeda rikuperojnë shitjen pas humbjes së përgjigjes pa zbritur stokun dy herë',async()=>{
    const item=sale(ago(0.02));
    const stock=async()=>Number((await http.get('/businesses/'+b+'/inventory/items')).body.find((i:{id:string})=>i.id===kafe).totalQuantity);
    const before=await stock();
    const n=await count();
    const first=(await sync([item]).expect(200)).body.results[0];
    expect(first.ok).toBe(true);
    const retries=await Promise.all([sync([item]),sync([item])]);
    for(const response of retries) expect(response.body.results[0]).toMatchObject({ok:true,coupon:{id:first.coupon.id}});
    expect(await count()).toBe(n+1);
    expect(await stock()).toBe(before-1);
    const rows=await asApp('select 1 from fiscal_offline_sales where fiscal_coupon_id=$1',[first.coupon.id]);
    expect(rows.rowCount).toBe(1);
  });

  it('kontrollet e kërkesës dhe të bazës', async () => {
    expect((await sync([])).status).toBe(400);
    expect((await sync([{ ...sale(ago(1)), clientId: 'jo-uuid' }])).status).toBe(400);
    await expect(asApp(`update fiscal_offline_sales set late = false where fiscal_coupon_id = $1`, [coupons[0].id])).rejects.toThrow(/nuk ndryshohet/);
    await expect(asApp(`delete from fiscal_offline_sales where fiscal_coupon_id = $1`, [coupons[0].id])).rejects.toThrow(/nuk ndryshohet/);
    await expect(asApp(`update fiscal_coupons set client_id = null where id = $1`, [coupons[0].id])).rejects.toThrow(/nuk ndryshohet/);
  });
});
