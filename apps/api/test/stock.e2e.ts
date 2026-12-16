import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';
process.env.FISCAL_PROVIDER ??= 'mock';

let app: INestApplication;

async function registerAgent(firmName: string, email: string) {
  const agent = request.agent(app.getHttpServer());
  const r = await agent.post('/auth/register').send({ firmName, fullName: 'Test User', email, password: 'fjalekalim-i-gjate' });
  expect(r.status).toBe(201);
  return { agent, userId: r.body.userId as string, firmId: r.body.firmId as string };
}

describe('Stoku i mallrave', () => {
  let http: ReturnType<typeof request.agent>;
  let firmId: string;
  let biz: string;
  let acc: Record<string, string>;
  let customer: string;
  let supplier: string;
  let itemA: string;
  let itemB: string;
  let service: string;
  let mainWh: string;
  const base = () => `/businesses/${biz}`;
  const tb = async () => {
    const r = await http.get(`${base()}/reports/trial-balance`);
    return Object.fromEntries(
      r.body.lines.map((l: { code: string; debit: string; credit: string }) => [l.code, (Number(l.debit) - Number(l.credit)).toFixed(2)]),
    );
  };
  const balance = async (itemId: string, q = '') => {
    const r = await http.get(`${base()}/stock/balances${q}`);
    expect(r.status).toBe(200);
    return r.body.items.find((i: { itemId: string }) => i.itemId === itemId) as { quantity: string; value: string; averageCost: string | null } | undefined;
  };
  const purchase = (lines: object[], number: string, issueDate = '2026-11-02') =>
    http.post(`${base()}/invoices`).send({ kind: 'purchase', partnerId: supplier, number, issueDate, issue: true, lines });
  const sale = (lines: object[], issueDate = '2026-11-10') =>
    http.post(`${base()}/invoices`).send({ kind: 'sale', partnerId: customer, issueDate, issue: true, lines });

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    const owner = await registerAgent('Zyra Stoku', 'stoku@test.ks');
    http = owner.agent;
    firmId = owner.firmId;
    const b = await http.post('/businesses').send({ firmId, name: 'Depo Dardania', categoryKey: 'wholesale', nui: '812222222', vatRegistered: true });
    biz = b.body.id;
    const accounts = await http.get(`${base()}/accounts`);
    acc = Object.fromEntries(accounts.body.map((a: { code: string; id: string }) => [a.code, a.id]));
    customer = (await http.post(`${base()}/partners`).send({ kind: 'customer', name: 'Market Besa', nui: '813000001' })).body.id;
    supplier = (await http.post(`${base()}/partners`).send({ kind: 'supplier', name: 'Importi SH.P.K.', nui: '813000002' })).body.id;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('krijon artikujt me llogaritë e parazgjedhura dhe magazinën kryesore', async () => {
    const a = await http.post(`${base()}/items`).send({ code: 'A-001', name: 'Vaj ulliri 1L', unit: 'copë', salePrice: '10', vatRate: 18 });
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ kind: 'goods', inventoryAccountId: acc['1300'], cogsAccountId: acc['5100'], revenueAccountId: acc['4100'] });
    itemA = a.body.id;
    itemB = (await http.post(`${base()}/items`).send({ code: 'B-001', name: 'Miell 25kg', unit: 'thes', vatRate: 8, minQuantity: '5' })).body.id;
    const s = await http.post(`${base()}/items`).send({ code: 'S-001', name: 'Transport', kind: 'service', salePrice: '20' });
    expect(s.body).toMatchObject({ kind: 'service', inventoryAccountId: null, revenueAccountId: acc['4200'], expenseAccountId: acc['5900'] });
    service = s.body.id;

    const dup = await http.post(`${base()}/items`).send({ code: 'a-001', name: 'Dyfish' });
    expect(dup.status).toBe(409);
    const wrong = await http.post(`${base()}/items`).send({ code: 'X', name: 'Gabim', inventoryAccountId: acc['5100'] });
    expect(wrong.status).toBe(400);

    const w = await http.get(`${base()}/warehouses`);
    expect(w.body).toHaveLength(1);
    expect(w.body[0]).toMatchObject({ code: '01', name: 'Magazina kryesore' });
    mainWh = w.body[0].id;
  });

  it('blerja e mallit shton stokun dhe postohet te 1300, edhe kur zgjidhet tjetër llogari', async () => {
    const r1 = await purchase([{ description: 'Vaj ulliri', itemId: itemA, quantity: '10', unitPrice: '5', vatRate: 18, accountId: acc['5900'] }], 'F-1');
    expect(r1.status).toBe(201);
    expect(r1.body.lines[0]).toMatchObject({ itemId: itemA, itemCode: 'A-001', warehouseId: mainWh, accountId: acc['1300'] });
    const r2 = await purchase([{ description: 'Vaj ulliri', itemId: itemA, quantity: '10', unitPrice: '6', vatRate: 18 }], 'F-2', '2026-11-03');
    expect(r2.status).toBe(201);
    expect(await balance(itemA)).toMatchObject({ quantity: '20.000', value: '110.00', averageCost: '5.5000' });
    const t = await tb();
    expect(t['1300']).toBe('110.00');
    expect(t['5900']).toBeUndefined();
  });

  it('shitja nxjerr mallin me koston mesatare dhe poston koston e mallit të shitur', async () => {
    const r = await sale([
      { description: 'Vaj ulliri', itemId: itemA, quantity: '4', unitPrice: '10', vatRate: 18 },
      { description: 'Transport', itemId: service, quantity: '1', unitPrice: '20', vatRate: 18 },
    ]);
    expect(r.status).toBe(201);
    expect(r.body.lines[0].accountId).toBe(acc['4100']);
    expect(r.body.lines[1]).toMatchObject({ accountId: acc['4200'], warehouseId: null });
    const entry = await http.get(`${base()}/journal/${r.body.journalEntryId}`);
    const byCode = Object.fromEntries(entry.body.lines.map((l: { accountCode?: string; code?: string; debit: string; credit: string }) => [l.accountCode ?? l.code, l]));
    expect(byCode['5100']).toMatchObject({ debit: '22.00' });
    expect(byCode['1300']).toMatchObject({ credit: '22.00' });
    expect(await balance(itemA)).toMatchObject({ quantity: '16.000', value: '88.00' });
    const t = await tb();
    expect(t['5100']).toBe('22.00');
    expect(t['1300']).toBe('88.00');
  });

  it('nuk lejon shitje përtej gjendjes, as me datë para blerjes', async () => {
    const tooMuch = await sale([{ description: 'Vaj', itemId: itemA, quantity: '100', unitPrice: '10', vatRate: 18 }]);
    expect(tooMuch.status).toBe(400);
    expect(tooMuch.body.message).toContain('Stok i pamjaftueshëm');
    const early = await sale([{ description: 'Vaj', itemId: itemA, quantity: '1', unitPrice: '10', vatRate: 18 }], '2026-11-01');
    expect(early.status).toBe(400);
    // Asgjë nuk mbetet nga përpjekjet e dështuara.
    expect(await balance(itemA)).toMatchObject({ quantity: '16.000', value: '88.00' });
  });

  it('kthimi nga klienti (faturë kreditore) e kthen mallin me koston e shitjes', async () => {
    const s = await sale([{ description: 'Vaj', itemId: itemA, quantity: '2', unitPrice: '10', vatRate: 18 }], '2026-11-11');
    expect(s.status).toBe(201);
    expect(await balance(itemA)).toMatchObject({ quantity: '14.000', value: '77.00' });
    const cn = await http.post(`${base()}/invoices`).send({
      kind: 'sale', creditNoteOf: s.body.id, partnerId: customer, issueDate: '2026-11-12', issue: true,
      lines: [{ description: 'Kthim vaji', itemId: itemA, quantity: '1', unitPrice: '10', vatRate: 18 }],
    });
    expect(cn.status).toBe(201);
    expect(await balance(itemA)).toMatchObject({ quantity: '15.000', value: '82.50' });
    expect((await tb())['5100']).toBe('27.50'); // 22 + 11 − 5.50
  });

  it('kthimi te furnitori nxjerr mallin me vlerën e faturës kreditore', async () => {
    const list = await http.get(`${base()}/invoices?kind=purchase`);
    const f2 = list.body.find((i: { number: string }) => i.number === 'F-2');
    const cn = await http.post(`${base()}/invoices`).send({
      kind: 'purchase', creditNoteOf: f2.id, partnerId: supplier, number: 'KR-F-2', issueDate: '2026-11-13', issue: true,
      lines: [{ description: 'Kthim', itemId: itemA, quantity: '2', unitPrice: '6', vatRate: 18 }],
    });
    expect(cn.status).toBe(201);
    expect(await balance(itemA)).toMatchObject({ quantity: '13.000', value: '70.50' });
    expect((await tb())['1300']).toBe('70.50');
  });

  it('anulimi i shitjes e kthen mallin; anulimi i blerjes së shitur refuzohet', async () => {
    const s = await sale([{ description: 'Vaj', itemId: itemA, quantity: '3', unitPrice: '10', vatRate: 18 }], '2026-11-14');
    expect(await balance(itemA)).toMatchObject({ quantity: '10.000' });
    const c = await http.post(`${base()}/invoices/${s.body.id}/cancel`).send({ reason: 'Gabim në sasi' });
    expect(c.status).toBe(200);
    expect(await balance(itemA)).toMatchObject({ quantity: '13.000', value: '70.50' });

    // Blerja F-3 nuk anulohet pasi malli i saj është shitur: mbetet vetëm 1 copë.
    const p = await purchase([{ description: 'Vaj', itemId: itemA, quantity: '5', unitPrice: '5', vatRate: 18 }], 'F-3', '2026-11-15');
    await sale([{ description: 'Vaj', itemId: itemA, quantity: '17', unitPrice: '10', vatRate: 18 }], '2026-11-16');
    const bad = await http.post(`${base()}/invoices/${p.body.id}/cancel`).send({ reason: 'Provë' });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toContain('Nuk anulohet');
    expect(await balance(itemA)).toMatchObject({ quantity: '1.000' });
  });

  it('dalja e gjithë gjendjes nxjerr gjithë vlerën, pa centë të mbetur', async () => {
    await purchase([{ description: 'Vaj', itemId: itemA, quantity: '2', unitPrice: '3.3333', vatRate: 18 }], 'F-4', '2026-11-17');
    const before = await balance(itemA);
    await sale([{ description: 'Vaj', itemId: itemA, quantity: before!.quantity, unitPrice: '10', vatRate: 18 }], '2026-11-18');
    expect(await balance(itemA)).toBeUndefined();
    expect(await balance(itemA, '?all=true')).toMatchObject({ quantity: '0.000', value: '0.00' });
  });

  it('gjendja fillestare, mungesa, transferimi dhe anulimi i tij', async () => {
    const op = await http.post(`${base()}/stock/documents`).send({
      kind: 'opening', date: '2026-11-01', warehouseId: mainWh, lines: [{ itemId: itemB, quantity: '10', unitCost: '12' }],
    });
    expect(op.status).toBe(201);
    expect(op.body).toMatchObject({ number: 'ST-2026-00001', status: 'posted' });
    expect(op.body.counterAccount.code).toBe('3100');
    expect(await balance(itemB)).toMatchObject({ quantity: '10.000', value: '120.00' });

    const noCost = await http.post(`${base()}/stock/documents`).send({ kind: 'opening', date: '2026-11-01', warehouseId: mainWh, lines: [{ itemId: itemB, quantity: '1' }] });
    expect(noCost.status).toBe(400);

    const adj = await http.post(`${base()}/stock/documents`).send({
      kind: 'adjustment', date: '2026-11-20', warehouseId: mainWh, notes: 'Inventarizimi', lines: [{ itemId: itemB, quantity: '-1.5' }],
    });
    expect(adj.status).toBe(201);
    expect(adj.body.lines[0]).toMatchObject({ quantity: '-1.500', value: '-18.00' });
    expect(await balance(itemB)).toMatchObject({ quantity: '8.500', value: '102.00' });

    const w2 = await http.post(`${base()}/warehouses`).send({ code: '02', name: 'Dyqani Prizren' });
    expect(w2.status).toBe(201);
    const tr = await http.post(`${base()}/stock/documents`).send({
      kind: 'transfer', date: '2026-11-21', warehouseId: mainWh, toWarehouseId: w2.body.id, lines: [{ itemId: itemB, quantity: '3' }],
    });
    expect(tr.status).toBe(201);
    expect(tr.body.journalEntryId).toBeNull();
    const inShop = await balance(itemB, `?warehouseId=${w2.body.id}`);
    expect(inShop).toMatchObject({ quantity: '3.000', value: '36.00' });
    expect(await balance(itemB)).toMatchObject({ quantity: '8.500', value: '102.00', warehouses: [{ quantity: '5.500' }, { quantity: '3.000' }] });

    // Magazina me mall nuk çaktivizohet.
    expect((await http.patch(`${base()}/warehouses/${w2.body.id}`).send({ isActive: false })).status).toBe(400);

    const ct = await http.post(`${base()}/stock/documents/${tr.body.id}/cancel`).send({ reason: 'Nuk u dërgua' });
    expect(ct.status).toBe(200);
    expect(ct.body.status).toBe('cancelled');
    expect(await balance(itemB, `?warehouseId=${w2.body.id}`)).toBeUndefined();
    expect(await balance(itemB)).toMatchObject({ quantity: '8.500', value: '102.00' });
    expect((await http.post(`${base()}/stock/documents/${tr.body.id}/cancel`).send({ reason: 'Sërish' })).status).toBe(400);

    const t = await tb();
    expect(t['3100']).toBe('-120.00');
    expect(t['5900']).toBe('18.00');
  });

  it('gjendja e magazinës përputhet me llogarinë 1300 në libër', async () => {
    const r = await http.get(`${base()}/stock/balances`);
    expect(r.body.ledger.difference).toBe('0.00');
    expect(r.body.ledger.balance).toBe(r.body.totalValue);
    const b = r.body.items.find((i: { itemId: string }) => i.itemId === itemB);
    expect(b.belowMinimum).toBe(false);
    // Në një datë të kaluar
    const past = await http.get(`${base()}/stock/balances?date=2026-11-02`);
    expect(past.body.ledger.difference).toBe('0.00');
    expect(past.body.items.find((i: { itemId: string }) => i.itemId === itemA)).toMatchObject({ quantity: '10.000', value: '50.00' });
  });

  it('kartela e artikullit tregon lëvizjet me gjendjen pas secilës', async () => {
    const r = await http.get(`${base()}/items/${itemA}/card?from=2026-11-03&to=2026-11-12`);
    expect(r.status).toBe(200);
    expect(r.body.opening).toEqual({ quantity: '10.000', value: '50.00' });
    expect(r.body.moves.map((m: { sourceLabel: string }) => m.sourceLabel)).toEqual(['Blerje', 'Shitje', 'Shitje', 'Kthim nga klienti']);
    expect(r.body.moves[0]).toMatchObject({ reference: 'F-2', partnerName: 'Importi SH.P.K.', quantityIn: '10.000', balanceQuantity: '20.000', balanceValue: '110.00' });
    expect(r.body.moves[1]).toMatchObject({ quantityOut: '4.000', value: '-22.00', unitCost: '5.5000' });
    expect(r.body.closing).toEqual({ quantity: '15.000', value: '82.50' });
  });

  it('periudha e mbyllur ndalon lëvizjet e stokut', async () => {
    expect((await http.post(`${base()}/periods/2026/10/close`)).status).toBe(200);
    const r = await http.post(`${base()}/stock/documents`).send({
      kind: 'opening', date: '2026-10-15', warehouseId: mainWh, lines: [{ itemId: itemB, quantity: '1', unitCost: '1' }],
    });
    expect(r.status).toBe(400);
    expect(r.body.message).toContain('mbyllur');
  });

  it('artikulli i një biznesi nuk përdoret në një biznes tjetër', async () => {
    const other = await http.post('/businesses').send({ firmId, name: 'Biznesi Tjetër', categoryKey: 'wholesale', nui: '814444444', vatRegistered: true });
    const ob = `/businesses/${other.body.id}`;
    const s = (await http.post(`${ob}/partners`).send({ kind: 'supplier', name: 'Furnitor', nui: '815000001' })).body.id;
    const r = await http.post(`${ob}/invoices`).send({
      kind: 'purchase', partnerId: s, number: 'X-1', issueDate: '2026-11-05', issue: true,
      lines: [{ description: 'Vaj', itemId: itemA, quantity: '1', unitPrice: '1', vatRate: 18 }],
    });
    expect(r.status).toBe(400);
    expect((await http.get(`${ob}/items`)).body).toHaveLength(0);
    expect((await http.get(`${ob}/items/${itemA}`)).status).toBe(404);
  });

  it('artikulli i përdorur nuk ndryshon llojin; çaktivizimi e heq nga faturat e reja', async () => {
    expect((await http.patch(`${base()}/items/${itemA}`).send({ kind: 'service' })).status).toBe(400);
    expect((await http.patch(`${base()}/items/${itemA}`).send({ isActive: false })).status).toBe(200);
    const r = await purchase([{ description: 'Vaj', itemId: itemA, quantity: '1', unitPrice: '1', vatRate: 18 }], 'F-9', '2026-11-25');
    expect(r.status).toBe(400);
    expect(r.body.message).toContain('joaktiv');
  });

  it('ndryshimi prek vetëm fushat e dërguara dhe teksti bosh e fshin vlerën', async () => {
    await http.patch(`${base()}/items/${service}`).send({ barcode: '3800001' });
    const r = await http.patch(`${base()}/items/${service}`).send({ isActive: false, barcode: '', salePrice: '' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ kind: 'service', unit: 'copë', vatRate: '18.00', barcode: null, salePrice: null, isActive: false });
  });
});
