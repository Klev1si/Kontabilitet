import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { kosovoDate } from '../src/fiscal/fiscal.service';

let app: INestApplication;

describe('Inventari: artikujt, magazinat, kosto mesatare, faturat dhe kuponët', () => {
  let http: ReturnType<typeof request.agent>;
  let b: string;
  let acc: Record<string, string>;
  let main: string;
  let shop: string;
  let kafe: string;
  let sheqer: string;
  let supplier: string;
  let customer: string;
  const doc: Record<string, string> = {};
  const inv: Record<string, string> = {};

  const tb = async (to = '2026-12-31') => {
    const r = await http.get(`/businesses/${b}/reports/trial-balance?to=${to}`);
    return Object.fromEntries(r.body.lines.map((l: { code: string; debit: string; credit: string }) => [l.code, [l.debit, l.credit]]));
  };
  const itemsBy = async (warehouseId?: string) => {
    const r = await http.get(`/businesses/${b}/inventory/items${warehouseId ? `?warehouseId=${warehouseId}` : ''}`);
    return Object.fromEntries(r.body.map((i: Record<string, string>) => [i.code, i]));
  };
  const post = (body: object) => http.post(`/businesses/${b}/inventory/documents`).send(body);
  const invoice = async (kind: 'sales' | 'purchase', lines: object[], extra: object = {}) => {
    const r = await http.post(`/businesses/${b}/invoices`).send({ kind, partnerId: kind === 'sales' ? customer : supplier, issueDate: '2026-11-10', lines, ...extra });
    expect(r.status).toBe(201);
    const i = await http.post(`/businesses/${b}/invoices/${r.body.id}/issue`);
    return i;
  };

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'Zyra Stoku', fullName: 'Arta Krasniqi', email: 'stoku@test.ks', password: 'fjalekalim-i-gjate' });
    b = (await http.post('/businesses').send({ firmId: reg.body.firmId, name: 'Market Stoku', nui: '811223399', categoryKey: 'retail', vatRegistered: true })).body.id;
    acc = Object.fromEntries((await http.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    supplier = (await http.post(`/businesses/${b}/partners`).send({ name: 'Furnitori Kafe', isCustomer: false, isSupplier: true })).body.id;
    customer = (await http.post(`/businesses/${b}/partners`).send({ name: 'Hotel Dukagjini' })).body.id;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('artikulli i parë krijon magazinën kryesore; kodi dhe barkodi unikë', async () => {
    const r = await http.post(`/businesses/${b}/inventory/items`).send({ code: 'K001', barcode: '3800000000011', name: 'Kafe Espresso 1kg', unit: 'kg', vatRate: 18, salePrice: '14.75' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ stockAccountId: acc['1300'], revenueAccountId: acc['4100'], salePrice: '14.7500' });
    kafe = r.body.id;
    await http.patch(`/businesses/${b}/inventory/items/${kafe}`).send({ minQuantity: '-1' }).expect(400);
    await http.patch(`/businesses/${b}/inventory/items/${kafe}`).send({ minQuantity: '2.5' }).expect(200);
    expect((await itemsBy()).K001.minQuantity).toBe('2.500');
    sheqer = (await http.post(`/businesses/${b}/inventory/items`).send({ code: 'S001', name: 'Sheqer 1kg', unit: 'kg', vatRate: 8, salePrice: '1.20' })).body.id;
    expect((await http.post(`/businesses/${b}/inventory/items`).send({ code: 'K001', name: 'XX', vatRate: 18 })).body.message).toContain('ekziston');
    expect((await http.post(`/businesses/${b}/inventory/items`).send({ code: 'X1', barcode: '3800000000011', name: 'XX', vatRate: 18 })).body.message).toContain('Barkodi');
    expect((await http.post(`/businesses/${b}/inventory/items`).send({ code: 'X2', name: 'XX', vatRate: 18, stockAccountId: acc['1100'] })).body.message).toContain('13xx');
    const w = (await http.get(`/businesses/${b}/inventory/warehouses`)).body;
    expect(w).toMatchObject([{ name: 'Magazina kryesore', isDefault: true }]);
    main = w[0].id;
    shop = (await http.post(`/businesses/${b}/inventory/warehouses`).send({ name: 'Dyqani' })).body.id;
  });

  it('blerja me faturë fut në magazinë me koston neto; rreshti duhet në llogarinë e stokut', async () => {
    const bad = await http.post(`/businesses/${b}/invoices`).send({ kind: 'purchase', partnerId: supplier, number: 'F-0', issueDate: '2026-11-01', lines: [
      { description: 'Kafe', accountId: acc['5900'], itemId: kafe, quantity: 10, unitPrice: 8, vatRate: 18 },
    ] });
    expect(bad.body.message).toContain('llogarinë e stokut');
    const r = await invoice('purchase', [
      { description: 'Kafe Espresso', accountId: acc['1300'], itemId: kafe, quantity: 10, unitPrice: 8, vatRate: 18 },
      { description: 'Sheqer', accountId: acc['1300'], itemId: sheqer, quantity: 100, unitPrice: '0.70', vatRate: 8 },
      { description: 'Transporti', accountId: acc['5900'], quantity: 1, unitPrice: 5, vatRate: 18 },
    ], { number: 'F-1', issueDate: '2026-11-01' });
    expect(r.status).toBe(200);
    inv.p1 = r.body.id;
    const it = await itemsBy();
    expect(it.K001).toMatchObject({ totalQuantity: '10.000', totalValue: '80.00', avgCost: '8.0000', quantity: '10.000' });
    expect(it.S001).toMatchObject({ totalQuantity: '100.000', totalValue: '70.00' });
    expect((await tb())['1300']).toEqual(['150.00', '0.00']);
    const docs = (await http.get(`/businesses/${b}/inventory/documents`)).body;
    expect(docs[0]).toMatchObject({ number: 'MG-2026-0001', kind: 'purchase', value: '150.00', lines: 2 });
  });

  it('hyrje me dorë me kosto tjetër: kosto mesatare e re', async () => {
    const r = await post({ kind: 'receipt', date: '2026-11-03', warehouseId: main, description: 'Mall nga pronari', counterpartAccountId: acc['3100'],
      lines: [{ itemId: kafe, quantity: 10, unitCost: '9.20' }] });
    expect(r.status).toBe(201);
    doc.receipt = r.body.id;
    expect((await itemsBy()).K001).toMatchObject({ totalQuantity: '20.000', totalValue: '172.00', avgCost: '8.6000' });
    expect((await tb())['3100']).toEqual(['0.00', '92.00']);
    expect((await post({ kind: 'receipt', date: '2026-11-03', warehouseId: main, description: 'xx', counterpartAccountId: acc['2100'], lines: [{ itemId: kafe, quantity: 1, unitCost: 1 }] })).body.message).toContain('kundërparti');
  });

  it('transferimi lëviz sasinë me koston mesatare, pa regjistrim kontabël', async () => {
    const r = await post({ kind: 'transfer', date: '2026-11-04', warehouseId: main, toWarehouseId: shop, description: 'Për dyqanin', lines: [{ itemId: kafe, quantity: 5 }] });
    expect(r.status).toBe(201);
    expect(r.body.journalEntryId).toBeNull();
    expect(r.body.lines.map((l: Record<string, string>) => [l.warehouseName, l.quantity, l.value])).toEqual([
      ['Magazina kryesore', '-5.000', '-43.00'], ['Dyqani', '5.000', '43.00'],
    ]);
    expect((await itemsBy(shop)).K001.quantity).toBe('5.000');
    expect((await itemsBy(main)).K001.quantity).toBe('15.000');
    expect((await itemsBy()).K001.totalValue).toBe('172.00');
  });

  it('shitja me faturë nxjerr nga magazina e zgjedhur: 5100 në debi me koston mesatare; stoku nuk del në minus', async () => {
    const tooMuch = await invoice('sales', [{ description: 'Kafe', accountId: acc['4100'], itemId: kafe, quantity: 6, unitPrice: '12.50', vatRate: 18 }], { warehouseId: shop });
    expect(tooMuch.body.message).toContain('Stoku i artikullit "Kafe Espresso 1kg" në magazinën "Dyqani" del në minus');
    const ok = await invoice('sales', [{ description: 'Kafe', accountId: acc['4100'], itemId: kafe, quantity: 4, unitPrice: '12.50', vatRate: 18 }], { warehouseId: shop });
    expect(ok.status).toBe(200);
    inv.s1 = ok.body.id;
    expect(ok.body.lines[0]).toMatchObject({ itemId: kafe, itemCode: 'K001' });
    const t = await tb();
    expect(t['5100']).toEqual(['34.40', '0.00']);
    expect(t['1300']).toEqual(['242.00', '34.40']);
    expect((await itemsBy(shop)).K001.quantity).toBe('1.000');
    // Para hyrjes nuk ka stok: shitja e datuar 31.10 refuzohet
    const early = await http.post(`/businesses/${b}/invoices`).send({ kind: 'sales', partnerId: customer, issueDate: '2026-10-31', lines: [{ description: 'Kafe', accountId: acc['4100'], itemId: kafe, quantity: 1, unitPrice: 12, vatRate: 18 }] });
    expect((await http.post(`/businesses/${b}/invoices/${early.body.id}/issue`)).body.message).toContain('del në minus më 2026-10-31');
  });

  it('dalja për përdorim të brendshëm dhe inventarizimi: mungesa në 5900, teprica në 4900', async () => {
    const r = await post({ kind: 'issue', date: '2026-11-12', warehouseId: main, description: 'Kafe për zyrën', counterpartAccountId: acc['5900'], lines: [{ itemId: kafe, quantity: 1 }] });
    expect(r.status).toBe(201);
    expect(r.body.lines[0]).toMatchObject({ quantity: '-1.000', value: '-8.60', unitCost: '8.6000' });
    // Gjendja në magazinën kryesore më 15.11: kafe 14, sheqer 100
    const c = await post({ kind: 'count', date: '2026-11-15', warehouseId: main, description: 'Inventarizimi i nëntorit', lines: [
      { itemId: kafe, counted: '13' }, { itemId: sheqer, counted: '102' },
    ] });
    expect(c.status).toBe(201);
    expect(c.body.lines.map((l: Record<string, string>) => [l.code, l.quantity, l.value])).toEqual([['K001', '-1.000', '-8.60'], ['S001', '2.000', '1.40']]);
    const t = await tb();
    // 5 € transporti nga fatura + 8.60 dalja + 8.60 mungesa
    expect(t['5900']).toEqual(['22.20', '0.00']);
    expect(t['4900']).toEqual(['0.00', '1.40']);
    expect((await post({ kind: 'count', date: '2026-11-15', warehouseId: main, description: 'Përsëri', lines: [{ itemId: kafe, counted: '13' }] })).body.message).toContain('nuk ka diferenca');
  });

  it('kupon fiskal me artikull nxjerr nga magazina kryesore; anulimi e kthen', async () => {
    const reg = (await http.post(`/businesses/${b}/cash/registers`).send({ name: 'Arka' })).body.id;
    const dev = (await http.post(`/businesses/${b}/fiscal/devices`).send({ name: 'POS', branchId: 1, posId: 1, location: 'Pejë', cashRegisterId: reg, revenueAccountId: acc['4100'] })).body.id;
    const c = await http.post(`/businesses/${b}/fiscal/coupons`).send({ deviceId: dev, items: [{ name: 'Sheqer 1kg', itemId: sheqer, quantity: 3, unitPrice: '1.20', tax: '8' }], payments: [{ kind: 'cash', amount: '3.60' }] });
    expect(c.status).toBe(201);
    const today = kosovoDate(new Date());
    const docs = (await http.get(`/businesses/${b}/inventory/documents?kind=pos`)).body;
    expect(docs[0]).toMatchObject({ kind: 'pos', date: today, description: 'Kupon fiskal nr. 1', value: '2.10' });
    expect((await itemsBy(main)).S001.quantity).toBe('99.000');
    expect((await http.post(`/businesses/${b}/inventory/documents/${docs[0].id}/cancel`).send({})).body.message).toContain('kuponin');
    await http.post(`/businesses/${b}/fiscal/coupons/${c.body.id}/cancel`).send({reason:'Gabim në shitje'}).expect(201);
    expect((await itemsBy(main)).S001.quantity).toBe('102.000');
    expect((await http.get(`/businesses/${b}/inventory/documents/${docs[0].id}`)).body).toMatchObject({ status: 'cancelled', cancelDate: today });
  });

  it('anulimi: shitja kthehet me koston e saj; hyrja me dalje pas saj nuk anulohet', async () => {
    const c = await http.post(`/businesses/${b}/invoices/${inv.s1}/cancel`).send({ date: '2026-11-20' });
    expect(c.body.status).toBe('cancelled');
    expect((await itemsBy(shop)).K001.quantity).toBe('5.000');
    // 34.40 fatura + 2.10 kuponi, të dyja të anuluara
    expect((await tb())['5100']).toEqual(['36.50', '36.50']);
    // Hyrja e 03.11 ka pasur dalje pas saj (transferim, dalje, inventarizim)
    const r = await http.post(`/businesses/${b}/inventory/documents/${doc.receipt}/cancel`).send({});
    expect(r.body.message).toContain('ka dalje pas këtij dokumenti');
    const p = await http.post(`/businesses/${b}/invoices/${inv.p1}/cancel`).send({});
    expect(p.body.message).toContain('ka dalje pas këtij dokumenti');
    expect((await http.get(`/businesses/${b}/invoices/${inv.p1}`)).body.status).toBe('issued');
    // Hyrje e re pa dalje pas saj anulohet
    const n = await post({ kind: 'receipt', date: '2026-11-21', warehouseId: shop, description: 'Provë', counterpartAccountId: acc['3100'], lines: [{ itemId: sheqer, quantity: 1, unitCost: 5 }] });
    expect((await http.post(`/businesses/${b}/inventory/documents/${n.body.id}/cancel`).send({})).body.status).toBe('cancelled');
  });

  it('kartela e artikullit dhe vlerësimi: stoku përputhet me 1300', async () => {
    const card = (await http.get(`/businesses/${b}/inventory/items/${kafe}/card?from=2026-11-01&to=2026-11-30`)).body;
    expect(card.opening).toEqual({ quantity: '0.000', value: '0.00' });
    expect(card.lines.map((l: Record<string, string>) => [l.kind, l.quantity, l.balanceQuantity, l.balanceValue])).toEqual([
      ['purchase', '10.000', '10.000', '80.00'], ['receipt', '10.000', '20.000', '172.00'],
      ['transfer', '-5.000', '15.000', '129.00'], ['transfer', '5.000', '20.000', '172.00'],
      ['sale', '-4.000', '16.000', '137.60'], ['issue', '-1.000', '15.000', '129.00'], ['count', '-1.000', '14.000', '120.40'],
      ['sale', '4.000', '18.000', '154.80'],
    ]);
    const v = (await http.get(`/businesses/${b}/inventory/valuation?date=2026-11-30`)).body;
    expect(v.rows.map((r: Record<string, string>) => [r.code, r.quantity, r.value])).toEqual([['K001', '18.000', '154.80'], ['S001', '102.000', '71.40']]);
    expect(v.total).toBe('226.20');
    expect(v.ledgerCheck).toEqual({ ok: true, accounts: [{ code: '1300', name: 'Stoqet', ledger: '226.20', stock: '226.20' }] });
    const shopOnly = (await http.get(`/businesses/${b}/inventory/valuation?date=2026-11-30&warehouseId=${shop}`)).body;
    expect(shopOnly.rows).toEqual([expect.objectContaining({ code: 'K001', quantity: '5.000' })]);
    expect(shopOnly.ledgerCheck).toBeNull();
  });

  it('baza: lëvizjet dhe dokumentet nuk ndryshohen; artikulli i përdorur nuk fshihet; magazina me dokumente nuk fshihet', async () => {
    expect((await http.delete(`/businesses/${b}/inventory/items/${kafe}`)).status).toBe(400);
    const entries = (await http.get(`/businesses/${b}/journal`)).body as { id: string; source: string }[];
    expect((await http.post(`/businesses/${b}/journal/${entries.find((e) => e.source === 'inventory')!.id}/reverse`).send({})).body.message).toContain('Inventari');
    const pg = new Client({ connectionString: process.env.DATABASE_URL });
    await pg.connect();
    try {
      for (const q of [
        `update stock_movements set quantity = 1 where item_id = '${kafe}'`,
        `delete from stock_movements where item_id = '${kafe}'`,
        `update stock_documents set description = 'x' where id = '${doc.receipt}'`,
        `delete from stock_documents where id = '${doc.receipt}'`,
        `delete from warehouses where id = '${shop}'`,
      ]) {
        await pg.query('begin');
        await pg.query(`select set_config('app.business_id', $1, true)`, [b]);
        await expect(pg.query(q)).rejects.toThrow(/nuk ndryshohen|nuk ndryshon|nuk fshihet/);
        await pg.query('rollback');
      }
    } finally {
      await pg.end();
    }
  });

  it('kërkon konfirmim për secilën faturë dhe zbret vetëm stokun e disponueshëm', async () => {
    const line = { description: 'Kafe', accountId: acc['4100'], itemId: kafe, quantity: 3, unitPrice: 10, vatRate: 18 };
    const draft = await http.post(`/businesses/${b}/invoices`).send({
      kind: 'sales', partnerId: customer, issueDate: '2026-11-25', warehouseId: shop, lines: [line, line],
    }).expect(201);
    const path = `/businesses/${b}/invoices/${draft.body.id}/issue`;
    const warning = await http.post(path).expect(400);
    expect(warning.body.stockConfirmation).toMatch(/^[a-f0-9]{64}$/);
    await http.post(path).send({ stockConfirmation: 'invalid' }).expect(400);
    expect((await itemsBy(shop)).K001.quantity).toBe('5.000');
    const sale = await http.post(path).send({ stockConfirmation: warning.body.stockConfirmation }).expect(200);
    expect(sale.body.stockShortages[0].missing).toBe('1.000');
    expect(sale.body.total).toBe('70.80');
    expect((await itemsBy(shop)).K001.quantity).toBe('0.000');
    const empty = await http.post(`/businesses/${b}/invoices`).send({
      kind: 'sales', partnerId: customer, issueDate: '2026-11-26', warehouseId: shop, lines: [line],
    }).expect(201);
    const second = `/businesses/${b}/invoices/${empty.body.id}/issue`;
    const next = await http.post(second).send({ stockConfirmation: warning.body.stockConfirmation }).expect(400);
    const issued = await http.post(second).send({ stockConfirmation: next.body.stockConfirmation }).expect(200);
    expect(issued.body.stockShortages[0].missing).toBe('3.000');
    expect((await itemsBy(shop)).K001.quantity).toBe('0.000');
  });

  it('lejet: arkëtari sheh vetëm çmimet e shitjes për arkën, jo kostot e magazinës', async () => {
    const cashier = request.agent(app.getHttpServer());
    const r = await cashier.post('/auth/register').send({ firmName: 'Firma e arkëtarit', fullName: 'Arkëtari Stoku', email: 'arketari-stoku@test.ks', password: 'fjalekalim-i-gjate' });
    await http.post(`/businesses/${b}/members`).send({ userId: r.body.userId, roleKey: 'cashier' });
    expect((await cashier.get(`/businesses/${b}/inventory/items`)).status).toBe(403);
    await http.post('/businesses/'+b+'/inventory/tools/'+kafe+'/unit').send({label:'Pako',factor:'6',barcode:'PACK06'}).expect(201);
    const pos = await cashier.get(`/businesses/${b}/fiscal/items`);
    expect(pos.status).toBe(200);
    expect(pos.body.length).toBeGreaterThan(0);
    expect(Object.keys(pos.body[0]).sort()).toEqual(['barcode', 'code', 'id', 'name', 'packs', 'salePrice', 'unit', 'vatRate']);
    expect(pos.body.find((i:{id:string})=>i.id===kafe).packs).toEqual([{label:'Pako',factor:'6.000',barcode:'PACK06'}]);
    expect((await cashier.post(`/businesses/${b}/inventory/documents`).send({})).status).toBe(403);
  });
});
