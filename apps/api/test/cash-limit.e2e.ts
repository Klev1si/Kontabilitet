import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cashLimitOn } from '../src/common/cash-limit';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';

let app: INestApplication;

describe('Kufiri 2.000 € për pagesat me para në dorë (Vendimi Nr. 19/2026)', () => {
  let http: ReturnType<typeof request.agent>;
  let b: string;
  let acc: Record<string, string>;
  let arka: string;
  let partner: string;
  let other: string;
  let device: string;
  const doc = (body: object) => http.post(`/businesses/${b}/cash/documents`).send({ cashRegisterId: arka, ...body });
  const invoice = async (date: string, price: number, partnerId = partner) => {
    const id = (await http.post(`/businesses/${b}/invoices`).send({
      kind: 'sales', partnerId, issueDate: date, lines: [{ description: 'Mallra', accountId: acc['4100'], quantity: 1, unitPrice: price, vatRate: 0 }],
    })).body.id;
    expect((await http.post(`/businesses/${b}/invoices/${id}/issue`)).status).toBe(200);
    return id;
  };

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'Zyra Kufiri', fullName: 'Test', email: 'kufiri@test.ks', password: 'fjalekalim-i-gjate' });
    b = (await http.post('/businesses').send({ firmId: reg.body.firmId, name: 'Tregtia', nui: '811223499', categoryKey: 'retail', vatRegistered: true })).body.id;
    acc = Object.fromEntries((await http.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    partner = (await http.post(`/businesses/${b}/partners`).send({ name: 'Blerësi Sh.p.k.' })).body.id;
    other = (await http.post(`/businesses/${b}/partners`).send({ name: 'Klienti tjetër' })).body.id;
    arka = (await http.post(`/businesses/${b}/cash/registers`).send({ name: 'Arka' })).body.id;
    device = (await http.post(`/businesses/${b}/fiscal/devices`).send({ name: 'POS 1', branchId: 1, posId: 1, location: 'Prishtinë', cashRegisterId: arka, revenueAccountId: acc['4100'] })).body.id;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('kufiri sipas datës', () => {
    expect(cashLimitOn('2026-05-31')).toBeNull();
    expect(cashLimitOn('2026-06-01')).toMatchObject({ amount: '2000.00' });
  });

  it('para 1 qershorit 2026 lejohet; pas tij mandati mbi 2.000 € me partner refuzohet', async () => {
    const before = await invoice('2026-05-20', 2500);
    expect((await doc({ kind: 'receipt', date: '2026-05-20', description: 'Pagesë', allocations: [{ invoiceId: before, amount: '2500' }] })).status).toBe(201);

    const inv = await invoice('2026-07-01', 2500);
    const r = await doc({ kind: 'receipt', date: '2026-07-01', description: 'Pagesë', allocations: [{ invoiceId: inv, amount: '2500' }] });
    expect(r.status).toBe(400);
    expect(r.body.message).toBe('Pagesat me para në dorë mbi 2.000,00 € me një partner nuk lejohen (Vendimi Nr. 19/2026); paguaj përmes bankës. Ky mandat është 2.500,00 €.');
    // Pa partner (p.sh. kapitali nga pronari) nuk ka kufi
    expect((await doc({ kind: 'receipt', date: '2026-07-01', person: 'Pronari', description: 'Kapital', lines: [{ accountId: acc['3100'], amount: '5000' }] })).status).toBe(201);
    // Partneri i shënuar edhe pa faturë
    const p = await doc({ kind: 'payment', date: '2026-07-01', partnerId: other, description: 'Avans', lines: [{ accountId: acc['5900'], amount: '2000.01' }] });
    expect(p.status).toBe(400);
  });

  it('2.000 € saktë lejohet; ndarja e pagesës në disa mandate refuzohet (e njëjta faturë ose e njëjta ditë)', async () => {
    const inv = await invoice('2026-07-02', 3000);
    expect((await doc({ kind: 'receipt', date: '2026-07-02', description: 'Pjesa 1', allocations: [{ invoiceId: inv, amount: '2000' }] })).status).toBe(201);
    const sameDay = await doc({ kind: 'receipt', date: '2026-07-02', partnerId: partner, description: 'Tjetër', lines: [{ accountId: acc['4100'], amount: '10' }] });
    expect(sameDay.status).toBe(400);
    expect(sameDay.body.message).toContain('këtë ditë janë arkëtuar tashmë 2.000,00 €');
    const later = await doc({ kind: 'receipt', date: '2026-07-10', description: 'Pjesa 2', allocations: [{ invoiceId: inv, amount: '500' }] });
    expect(later.status).toBe(400);
    expect(later.body.message).toContain(`është paguar tashmë 2.000,00 € me arkë; ndarja e pagesës nuk e shmang kufirin`);
    // Një partner tjetër po atë ditë nuk preket
    const inv2 = await invoice('2026-07-02', 800, other);
    expect((await doc({ kind: 'receipt', date: '2026-07-02', description: 'Klienti tjetër', allocations: [{ invoiceId: inv2, amount: '800' }] })).status).toBe(201);
  });

  it('kuponi fiskal: mbi 2.000 € me para në dorë refuzohet; pjesa tjetër me kartelë lejohet', async () => {
    const items = [{ name: 'Televizor', quantity: 1, unitPrice: '2500.00', tax: '18' }];
    const cash = await http.post(`/businesses/${b}/fiscal/coupons`).send({ deviceId: device, items, payments: [{ kind: 'cash', amount: '2500.00' }] });
    expect(cash.status).toBe(400);
    expect(cash.body.message).toContain('Pagesa me para në dorë mbi 2.000,00 € nuk lejohet');
    const mixed = await http.post(`/businesses/${b}/fiscal/coupons`).send({ deviceId: device, items, payments: [{ kind: 'cash', amount: '2000.00' }, { kind: 'card', amount: '500.00' }] });
    expect(mixed.status).toBe(201);
  });
});
