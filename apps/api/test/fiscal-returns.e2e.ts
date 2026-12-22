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

describe('Kthimet në arkën fiskale: kupon kthimi, TVSH, arka dhe magazina', () => {
  let http: ReturnType<typeof request.agent>;
  let b: string;
  let acc: Record<string, string>;
  let kafe: string;
  let device: string;
  let sale: { id: string; couponNo: number; items: { id: string; lineNo: number }[] };
  const r: Record<string, string> = {};
  const today = kosovoDate(new Date());
  const [year, month] = today.split('-').map(Number);

  const tb = async () => {
    const t = await http.get(`/businesses/${b}/reports/trial-balance?to=${today}`);
    return Object.fromEntries(t.body.lines.map((l: { code: string; debit: string; credit: string }) => [l.code, [l.debit, l.credit]]));
  };
  const stock = async () => (await http.get(`/businesses/${b}/inventory/items`)).body.find((i: { id: string }) => i.id === kafe) as { quantity: string; avgCost: string };
  const valuationOk = async () => (await http.get(`/businesses/${b}/inventory/valuation?date=${today}`)).body.ledgerCheck.ok;
  const ret = (couponId: string, body: object) => http.post(`/businesses/${b}/fiscal/coupons/${couponId}/return`).send(body);
  const receipt = (qty: number, cost: number, wh: string) => http.post(`/businesses/${b}/inventory/documents`).send({
    kind: 'receipt', date: today, warehouseId: wh, description: 'Hyrje', counterpartAccountId: acc['3100'], lines: [{ itemId: kafe, quantity: qty, unitCost: cost }],
  });

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'Zyra Kthimeve', fullName: 'Drita Berisha', email: 'kthimet-pos@test.ks', password: 'fjalekalim-i-gjate' });
    b = (await http.post('/businesses').send({ firmId: reg.body.firmId, name: 'Market Kthimi', nui: '811223402', categoryKey: 'retail', vatRegistered: true })).body.id;
    acc = Object.fromEntries((await http.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    kafe = (await http.post(`/businesses/${b}/inventory/items`).send({ code: 'K1', name: 'Kafe 1kg', unit: 'kg', vatRate: 18, salePrice: '11.80' })).body.id;
    const wh = (await http.get(`/businesses/${b}/inventory/warehouses`)).body[0].id;
    expect((await receipt(10, 6, wh)).status).toBe(201);
    const arka = (await http.post(`/businesses/${b}/cash/registers`).send({ name: 'Arka' })).body.id;
    device = (await http.post(`/businesses/${b}/fiscal/devices`).send({ name: 'POS 1', branchId: 1, posId: 1, location: 'Prishtinë', cashRegisterId: arka, revenueAccountId: acc['4100'] })).body.id;
    const s = await http.post(`/businesses/${b}/fiscal/coupons`).send({
      deviceId: device,
      items: [{ name: 'Kafe 1kg', categoryId: 3, itemId: kafe, quantity: 3, unitPrice: '11.80', tax: '18' }, { name: 'Qese', quantity: 1, unitPrice: '0.10', tax: '18' }],
      payments: [{ kind: 'cash', amount: '35.50' }],
    });
    expect(s.status).toBe(201);
    sale = s.body;
    // Kosto mesatare ndryshon pas shitjes: kthimi duhet të hyjë me koston e shitjes (6), jo me mesataren e re
    expect((await receipt(10, 8, wh)).status).toBe(201);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('kthimi i një pjese: kupon Return me referencë, të hyrat dhe TVSH ulen, paratë dalin nga arka, malli hyn me koston e shitjes', async () => {
    const res = await ret(sale.id, { items: [{ lineNo: 1, quantity: '1' }] });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      type: 'return', total: '11.80', totalTax: '1.80', payments: [{ kind: 'cash', amount: '11.80' }],
      reference: { id: sale.id, couponNo: sale.couponNo }, stockDocument: { status: 'posted' }, status: 'sent',
    });
    expect(res.body.items[0]).toMatchObject({ lineNo: 1, quantity: '1.000', unitPrice: '11.8000', total: '11.80', sourceItemId: sale.items[0].id });
    expect(res.body.items[0].categoryId).toBe(3);
    r.first = res.body.id;
    const t = await tb();
    expect(t['4100']).toEqual(['10.00', '30.08']);
    expect(t['2200']).toEqual(['1.80', '5.42']);
    expect(t['5100']).toEqual(['18.00', '6.00']);
    expect(await stock()).toMatchObject({ quantity: '18.000' });
    expect(await valuationOk()).toBe(true);
    const s = (await http.get(`/businesses/${b}/fiscal/coupons/${sale.id}`)).body;
    expect(s).toMatchObject({ returnedTotal: '11.80', cancelledBy: null, returns: [{ id: r.first, type: 'return' }] });
    expect(s.items[0]).toMatchObject({ returnedQuantity: '1.000', returnedTotal: '11.80' });
  });

  it('te ATK shkon si CouponType Return (3) me numrin e kuponit të shitjes', async () => {
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('app.business_id', $1, true)`, [b]);
      const { rows } = await c.query('select details_b64 from fiscal_coupons where id = $1', [r.first]);
      const msg = PosCouponMsg.toObject(PosCouponMsg.decode(Buffer.from(rows[0].details_b64, 'base64')), { longs: String, enums: Number });
      expect(msg).toMatchObject({ Type: 3, ReferenceNo: String(sale.couponNo), Total: '1180' });
      await c.query('rollback');
    } finally {
      await c.end();
    }
  });

  it('kufijtë: sasia e mbetur, pagesat sa totali, shitja me kthime nuk anulohet', async () => {
    expect((await ret(sale.id, { items: [{ lineNo: 1, quantity: '3' }] })).body.message).toContain('mund të kthehen edhe 2');
    expect((await ret(sale.id, { items: [{ lineNo: 9, quantity: '1' }] })).body.message).toContain('rreshtin 9');
    expect((await ret(sale.id, { items: [{ lineNo: 1, quantity: '1' }], payments: [{ kind: 'cash', amount: '5' }] })).body.message).toContain('sa totali');
    const c = await http.post(`/businesses/${b}/fiscal/coupons/${sale.id}/cancel`).send({ reason: 'Gabim në shitje' });
    expect(c.status).toBe(400);
    expect(c.body.message).toContain('ka kthime');
    expect((await http.post(`/businesses/${b}/fiscal/coupons/${r.first}/cancel`).send({ reason: 'Gabim në shitje' })).body.message).toContain('vetëm kuponi i shitjes');
    expect((await ret(r.first, { items: [{ lineNo: 1, quantity: '1' }] })).body.message).toContain('kuponi shitjeje');
  });

  it('kthimi në kartelë kalon te 1260; kthimi i fundit e mbyll rreshtin', async () => {
    const res = await ret(sale.id, { items: [{ lineNo: 1, quantity: '2' }, { lineNo: 2, quantity: '1' }], payments: [{ kind: 'card', amount: '23.60' }, { kind: 'cash', amount: '0.10' }] });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ total: '23.70' });
    const t = await tb();
    expect(t['1260']).toEqual(['0.00', '23.60']);
    expect(t['4100']).toEqual(['30.08', '30.08']);
    expect(t['2200']).toEqual(['5.42', '5.42']);
    expect(await stock()).toMatchObject({ quantity: '20.000', avgCost: '7.0000' });
    expect(await valuationOk()).toBe(true);
    expect((await ret(sale.id, { items: [{ lineNo: 2, quantity: '1' }], refundKind: 'cash' })).body.message).toContain('mund të kthehen edhe 0');
  });

  it('raporti ditor dhe libri i shitjeve: kthimet me minus në ditën e tyre', async () => {
    const d = (await http.get(`/businesses/${b}/fiscal/daily?date=${today}`)).body;
    expect(d.totals).toMatchObject({ sales: 1, returns: 2, cancels: 0, total: '0.00' });
    expect(Object.fromEntries(d.totals.byPayment.map((p: { kind: string; amount: string }) => [p.kind, p.amount]))).toEqual({ cash: '23.60', card: '-23.60' });
    const vat = (await http.get(`/businesses/${b}/vat?year=${year}&month=${month}`)).body;
    const row = vat.sales.rows.find((x: { documentType: string }) => x.documentType === 'fiscal');
    expect(row).toMatchObject({ totalVat: '0.00' });
    expect(vat.ledgerCheck.ok).toBe(true);
    const list = (await http.get(`/businesses/${b}/fiscal/coupons`)).body;
    expect(list.find((x: { id: string }) => x.id === sale.id)).toMatchObject({ returnedTotal: '35.50', cancelledBy: null });
  });

  it('kuponi i anuluar nuk ka kthime', async () => {
    const s = await http.post(`/businesses/${b}/fiscal/coupons`).send({ deviceId: device, items: [{ name: 'Kafe 1kg', itemId: kafe, quantity: 1, unitPrice: '11.80', tax: '18' }], payments: [{ kind: 'cash', amount: '11.80' }] });
    const c = await http.post(`/businesses/${b}/fiscal/coupons/${s.body.id}/cancel`).send({ reason: 'Gabim në shitje' });
    expect(c.status).toBe(201);
    expect((await ret(s.body.id, { items: [{ lineNo: 1, quantity: '1' }] })).body.message).toContain('anuluar');
  });

  it('zbritja: kthimi rimburson çmimin pas zbritjes; anulimi e ruan zbritjen', async () => {
    const sale10 = (q: number, amount: string) => http.post(`/businesses/${b}/fiscal/coupons`).send({
      deviceId: device, items: [{ name: 'Kafe 1kg', itemId: kafe, quantity: q, unitPrice: '11.80', tax: '18', discountPercent: '10' }],
      payments: [{ kind: 'cash', amount }],
    });
    const s = await sale10(3, '31.86'); // bruto 35.40, zbritja 3.54
    expect(s.body).toMatchObject({ total: '31.86', totalDiscount: '3.54', totalTax: '4.86' });
    const r1 = await ret(s.body.id, { items: [{ lineNo: 1, quantity: '1' }] });
    expect(r1.body).toMatchObject({ total: '10.62', totalDiscount: '1.18' });
    expect(r1.body.items[0]).toMatchObject({ discountPercent: '10.00', discount: '1.18', unitPrice: '11.8000' });
    const r2 = await ret(s.body.id, { items: [{ lineNo: 1, quantity: '2' }] });
    expect(r2.body).toMatchObject({ total: '21.24', totalDiscount: '2.36' });
    const one = await sale10(1, '10.62');
    const c = await http.post(`/businesses/${b}/fiscal/coupons/${one.body.id}/cancel`).send({ reason: 'Gabim në shitje' });
    expect(c.body).toMatchObject({ type: 'cancel', total: '10.62', totalDiscount: '1.18' });
    const d = (await http.get(`/businesses/${b}/fiscal/daily?date=${today}`)).body;
    expect(d.totals.totalDiscount).toBe('0.00');
    expect(await valuationOk()).toBe(true);
  });

  it('prova me ATK nuk bëhet në simulim', async () => {
    const r = await http.post(`/businesses/${b}/fiscal/self-test`).send({ deviceId: device });
    expect(r.body.message).toContain('vetëm në mjedisin Test');
  });

  it('baza: rreshti i kthimit nuk mund të ketë çmim tjetër nga shitja', async () => {
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('app.business_id', $1, true)`, [b]);
      await expect(c.query(`update fiscal_coupon_items set unit_price = 1 where coupon_id = $1`, [r.first])).rejects.toThrow(/nuk ndryshohen/);
      await c.query('rollback');
    } finally {
      await c.end();
    }
  });
});
