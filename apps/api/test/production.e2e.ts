import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';

let app: INestApplication;

/** Prodhimi me normë (fabrikë) dhe recetat (restorant): koston e mbart produkti, në shitje dalin përbërësit. */
describe('Prodhimi dhe recetat', () => {
  let office: ReturnType<typeof request.agent>;
  let b: string;
  let acc: Record<string, string>;
  let wh: string;
  const ids: Record<string, string> = {};
  const url = (p: string) => `/businesses/${b}${p}`;
  const issue = async (body: object) => {
    const r = await office.post(url('/invoices')).send(body);
    expect(r.status).toBe(201);
    const i = await office.post(url(`/invoices/${r.body.id}/issue`));
    expect(i.status).toBe(200);
    return r.body.id as string;
  };
  const item = async (body: object) => {
    const r = await office.post(url('/inventory/items')).send(body);
    expect(r.status).toBe(201);
    return r.body.id as string;
  };
  const stock = async () => Object.fromEntries((await office.get(url('/inventory/items'))).body.map((i: { code: string; totalQuantity: string; totalValue: string }) => [i.code, [i.totalQuantity, i.totalValue]]));

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    const agent = request.agent(app.getHttpServer());
    const r = await agent.post('/auth/register').send({ firmName: 'Zyra Prodhimi', fullName: 'Kontabilistja', email: 'zyra-prodhimi@test.ks', password: 'fjalekalim-i-gjate' });
    office = agent;
    b = (await office.post('/businesses').send({ firmId: r.body.firmId, name: 'Furra Prodhimi', nui: '811550001', categoryKey: 'manufacturing', vatRegistered: true })).body.id;
    acc = Object.fromEntries((await office.get(url('/accounts'))).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    ids.flour = await item({ code: 'MIE', name: 'Miell T-500', unit: 'kg', vatRate: 8, stockAccountId: acc['1310'] });
    ids.sugar = await item({ code: 'SHEQ', name: 'Sheqer', unit: 'kg', vatRate: 8, stockAccountId: acc['1310'] });
    ids.cake = await item({ code: 'KEK', name: 'Kek me vanilje', unit: 'copë', vatRate: 18, salePrice: '2.36', stockAccountId: acc['1320'] });
    ids.pizza = await item({ code: 'PIC', name: 'Pica Margarita', unit: 'copë', vatRate: 18, salePrice: '5.90', kind: 'recipe' });
    wh = (await office.get(url('/inventory/warehouses'))).body[0].id;
    ids.supplier = (await office.post(url('/partners')).send({ name: 'Mulliri', isCustomer: false, isSupplier: true })).body.id;
    ids.customer = (await office.post(url('/partners')).send({ name: 'Kafe Qendra' })).body.id;
    await issue({ kind: 'purchase', partnerId: ids.supplier, number: 'M-1', issueDate: '2026-11-02', lines: [
      { description: 'Miell', accountId: acc['1310'], itemId: ids.flour, quantity: 100, unitPrice: 0.8, vatRate: 8 },
      { description: 'Sheqer', accountId: acc['1310'], itemId: ids.sugar, quantity: 50, unitPrice: 1.2, vatRate: 8 }] });
  });

  afterAll(async () => {
    await app?.close();
  });

  it('norma e prodhimit: kosto e kekut nga përbërësit', async () => {
    const r = await office.put(url(`/inventory/items/${ids.cake}/components`)).send({ components: [{ itemId: ids.flour, quantity: '0.5' }, { itemId: ids.sugar, quantity: '0.2' }] });
    expect(r.status).toBe(200);
    // 0,5 × 0,80 + 0,2 × 1,20 = 0,64; çmimi 2,36 me TVSH = 2,00 pa TVSH
    expect(r.body).toMatchObject({ cost: '0.64', salePriceNet: '2.00', margin: '1.36', marginPct: 68, missingCost: false });
    expect((await office.put(url(`/inventory/items/${ids.cake}/components`)).send({ components: [{ itemId: ids.pizza, quantity: '1' }] })).status).toBe(400);
    expect((await office.put(url(`/inventory/items/${ids.cake}/components`)).send({ components: [{ itemId: ids.cake, quantity: '1' }] })).status).toBe(400);
  });

  it('prodhimi: përbërësit dalin me koston mesatare, produkti hyn me to + punën', async () => {
    const r = await office.post(url('/inventory/production')).send({ date: '2026-11-03', warehouseId: wh, itemId: ids.cake, quantity: '40', extraCost: '20', extraAccountId: acc['5200'] });
    expect(r.status).toBe(201);
    expect(r.body.kind).toBe('production');
    expect(r.body.lines.map((l: { code: string; quantity: string; value: string }) => [l.code, l.quantity, l.value])).toEqual([
      ['MIE', '-20.000', '-16.00'], ['SHEQ', '-8.000', '-9.60'], ['KEK', '40.000', '45.60']]);
    const s = await stock();
    expect(s.KEK).toEqual(['40.000', '45.60']);
    expect(s.MIE).toEqual(['80.000', '64.00']);
    // Pa llogari për koston shtesë, ose pa stok të mjaftueshëm: refuzohet
    expect((await office.post(url('/inventory/production')).send({ date: '2026-11-03', warehouseId: wh, itemId: ids.cake, quantity: '1', extraCost: '5' })).status).toBe(400);
    expect((await office.post(url('/inventory/production')).send({ date: '2026-11-03', warehouseId: wh, itemId: ids.cake, quantity: '1000' })).status).toBe(400);
  });

  it('sasitë e vërteta në vend të normës; anulimi kthen gjendjen', async () => {
    const r = await office.post(url('/inventory/production')).send({ date: '2026-11-04', warehouseId: wh, itemId: ids.cake, quantity: '10',
      lines: [{ itemId: ids.flour, quantity: '6' }] });
    expect(r.status).toBe(201);
    expect(r.body.lines.map((l: { code: string; value: string }) => [l.code, l.value])).toEqual([['MIE', '-4.80'], ['KEK', '4.80']]);
    expect((await office.post(url(`/inventory/documents/${r.body.id}/cancel`)).send({})).status).toBeLessThan(300);
    expect((await stock()).KEK).toEqual(['40.000', '45.60']);
  });

  it('receta: shitja nxjerr përbërësit dhe kosto shkon te pjata në analitikë', async () => {
    const r = await office.put(url(`/inventory/items/${ids.pizza}/components`)).send({ components: [{ itemId: ids.flour, quantity: '0.25' }, { itemId: ids.sugar, quantity: '0.01' }] });
    expect(r.body).toMatchObject({ kind: 'recipe', cost: '0.21', salePriceNet: '5.00', margin: '4.79' });
    await issue({ kind: 'sales', partnerId: ids.customer, issueDate: '2026-11-10', lines: [
      { description: 'Pica Margarita', accountId: acc['4100'], itemId: ids.pizza, quantity: 4, unitPrice: 5, vatRate: 18 },
      { description: 'Kek me vanilje', accountId: acc['4100'], itemId: ids.cake, quantity: 10, unitPrice: 2, vatRate: 18 }] });
    const s = await stock();
    expect(s.MIE).toEqual(['79.000', '63.20']);
    expect(s.SHEQ).toEqual(['41.960', '50.35']);
    expect(s.KEK).toEqual(['30.000', '34.20']);
    expect(s.PIC).toEqual(['0.000', '0.00']);
    const a = (await office.get(url('/analytics?from=2026-11-01&to=2026-11-30'))).body;
    expect(a.items.top.map((i: { code: string; revenue: string; cost: string }) => [i.code, i.revenue, i.cost]).sort()).toEqual([['KEK', '20.00', '11.40'], ['PIC', '20.00', '0.85']]);
  });

  it('receta nuk ka stok: nuk blihet, nuk prodhohet; artikulli me lëvizje nuk bëhet recetë', async () => {
    const p = await office.post(url('/invoices')).send({ kind: 'purchase', partnerId: ids.supplier, number: 'M-2', issueDate: '2026-11-12',
      lines: [{ description: 'Pica', accountId: acc['1300'], itemId: ids.pizza, quantity: 1, unitPrice: 1, vatRate: 18 }] });
    expect(p.status).toBeGreaterThanOrEqual(400);
    expect((await office.post(url('/inventory/production')).send({ date: '2026-11-12', warehouseId: wh, itemId: ids.pizza, quantity: '1' })).status).toBe(400);
    expect((await office.patch(url(`/inventory/items/${ids.flour}`)).send({ kind: 'recipe' })).status).toBeGreaterThanOrEqual(400);
    expect((await office.post(url('/inventory/documents')).send({ kind: 'receipt', date: '2026-11-12', warehouseId: wh, description: 'Hyrje pice', counterpartAccountId: acc['4900'],
      lines: [{ itemId: ids.pizza, quantity: '1', unitCost: '1' }] })).status).toBeGreaterThanOrEqual(400);
  });
});
