import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let app: INestApplication;

/** Lista e artikujve nga Excel/CSV dhe arka që shet vetëm nga lista me çmimin e saj. */
describe('Artikujt nga Excel dhe arka me barkod', () => {
  let http: ReturnType<typeof request.agent>;
  let b: string;
  let device: string;

  const xlsx = async (rows: (string | number | null)[][]) => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Lista');
    for (const r of rows) ws.addRow(r);
    return Buffer.from(await wb.xlsx.writeBuffer());
  };
  const upload = (buf: Buffer, name: string, commit = false) =>
    http.post(`/businesses/${b}/inventory/items/import${commit ? '?commit=1' : ''}`).attach('file', buf, name);
  const items = async () => (await http.get(`/businesses/${b}/inventory/items`)).body as { code: string; barcode: string | null; name: string; salePrice: string; vatRate: string; unit: string; active: boolean; id: string }[];
  const member = async (email: string, roleKey: string) => {
    const agent = request.agent(app.getHttpServer());
    const r = await agent.post('/auth/register').send({ firmName: `Firma ${email}`, fullName: `Përdorues ${roleKey}`, email, password: 'fjalekalim-i-gjate' });
    await http.post(`/businesses/${b}/members`).send({ userId: r.body.userId, roleKey });
    return agent;
  };

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'Zyra Lista', fullName: 'Ilir Lista', email: 'lista@test.ks', password: 'fjalekalim-i-gjate' });
    b = (await http.post('/businesses').send({ firmId: reg.body.firmId, name: 'Market Lista', nui: '811999001', categoryKey: 'retail', vatRegistered: true })).body.id;
    const acc = Object.fromEntries((await http.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    const arka = (await http.post(`/businesses/${b}/cash/registers`).send({ name: 'Arka 1' })).body.id;
    device = (await http.post(`/businesses/${b}/fiscal/devices`).send({ name: 'Arka 1', branchId: 1, posId: 1, location: 'Prishtinë', cashRegisterId: arka, revenueAccountId: acc['4100'] })).body.id;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('Excel: titujt në çfarëdo radhe, parashikimi pa ruajtur, pastaj ruajtja', async () => {
    const buf = await xlsx([
      ['Lista e çmimeve · Market Lista'],
      [],
      ['Emërtimi', 'Barkodi', 'Kodi', 'Çmimi i shitjes', 'TVSH %', 'Njësia'],
      ['Ujë Rugova 0,5 L', 3800000000017, 'U001', '0,50', 8, 'copë'],
      ['Bukë e bardhë', '3800000000024', 'B001', 0.6, 0.08, 'copë'],
      ['Djathë i bardhë', null, 'D001', 7.9, '18%', 'kg'],
      ['Pa çmim', null, 'X001', 'falas', 18, null],
      ['Dyfish', '3800000000017', 'U002', 1, 18, null],
      ['', null, '', null, null, null],
    ]);
    const p = await upload(buf, 'lista.xlsx');
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({ committed: false, summary: { create: 3, update: 0, error: 2 } });
    expect(p.body.rows.find((r: { line: number }) => r.line === 7).error).toMatch(/Çmimi "falas"/);
    expect(p.body.rows.find((r: { line: number }) => r.line === 8).error).toMatch(/përsëritet \(rreshti 4\)/);
    expect(await items()).toHaveLength(0);

    const c = await upload(buf, 'lista.xlsx', true);
    expect(c.body).toMatchObject({ committed: true, summary: { create: 3, error: 2 } });
    const list = await items();
    expect(list.map((i) => [i.code, i.barcode, i.salePrice, i.vatRate, i.unit])).toEqual([
      ['B001', '3800000000024', '0.6000', '8.00', 'copë'],
      ['D001', null, '7.9000', '18.00', 'kg'],
      ['U001', '3800000000017', '0.5000', '8.00', 'copë'],
    ]);
    // Magazina krijohet me artikujt e parë
    expect((await http.get(`/businesses/${b}/inventory/warehouses`)).body).toHaveLength(1);
  });

  it('CSV (Windows-1252, ;, presje dhjetore): ndryshon vetëm fushat e plotësuara; barkodi i tjetrit refuzohet', async () => {
    const csv = Buffer.from('Kodi;Barkodi;Emri;Çmimi;Aktiv\r\nU001;;Ujë Rugova 0,5 L;0,55;\r\nD001;3800000000024;Djathë;;\r\nK001;;Kafe ë;1,20;po\r\nB001;;;;jo\r\n', 'latin1');
    const p = await upload(csv, 'cmimet.csv');
    expect(p.body.summary).toMatchObject({ create: 1, update: 2, error: 1 });
    const byCode = Object.fromEntries(p.body.rows.map((r: { code: string }) => [r.code, r]));
    expect(byCode.U001.changes).toEqual({ salePrice: ['0.5', '0.55'] });
    expect(byCode.D001.error).toMatch(/Barkodi 3800000000024 i përket artikullit B001/);
    expect(byCode.K001).toMatchObject({ action: 'create', name: 'Kafe ë', salePrice: '1.20' });
    expect(byCode.B001.changes).toEqual({ active: [true, false] });
    await upload(csv, 'cmimet.csv', true);
    const list = Object.fromEntries((await items()).map((i) => [i.code, i]));
    expect(list.U001).toMatchObject({ salePrice: '0.5500', name: 'Ujë Rugova 0,5 L', barcode: '3800000000017' });
    expect(list.B001.active).toBe(false);
    expect(list.K001.name).toBe('Kafe ë');
    // Barkodi kalon nga B001 te D001 kur B001 e lëshon në të njëjtin skedar
    const move = await upload(Buffer.from('Kodi,Barkodi,Emri\nB001,3800000000031,Bukë\nD001,3800000000024,Djathë i bardhë\n'), 'move.csv', true);
    expect(move.body.summary).toMatchObject({ update: 2, error: 0 });
    expect(Object.fromEntries((await items()).map((i) => [i.code, i.barcode]))).toMatchObject({ B001: '3800000000031', D001: '3800000000024' });
  });

  it('eksporti në Excel lexohet sërish pa ndryshime; skedarë të gabuar', async () => {
    const x = await http.get(`/businesses/${b}/inventory/items/export.xlsx`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (d: Buffer) => chunks.push(d));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(x.status).toBe(200);
    const back = await upload(x.body as Buffer, 'artikujt.xlsx');
    expect(back.body.summary).toMatchObject({ create: 0, update: 0, error: 0, same: 4 });
    expect((await upload(Buffer.from('Diçka;Tjetër\n1;2\n'), 'a.csv')).body.message).toMatch(/titujt e shtyllave/);
    expect((await upload(Buffer.from('%PDF'), 'a.pdf')).status).toBe(400);
    const cashier = await member('arketar-lista@test.ks', 'cashier');
    expect((await cashier.post(`/businesses/${b}/inventory/items/import`).attach('file', Buffer.from('Kodi;Emri\nZ;Z1\n'), 'a.csv')).status).toBe(403);
  });

  it('arkëtari shet vetëm nga lista, me çmimin e listës dhe pa zbritje; mbikëqyrësi ndryshon çmimin', async () => {
    const list = Object.fromEntries((await items()).map((i) => [i.code, i]));
    const wh = (await http.get(`/businesses/${b}/inventory/warehouses`)).body[0].id;
    const capital = (await http.get(`/businesses/${b}/accounts`)).body.find((x: { code: string }) => x.code === '3100').id;
    const today = new Date().toISOString().slice(0, 10);
    const rec = await http.post(`/businesses/${b}/inventory/documents`).send({
      kind: 'receipt', date: today, warehouseId: wh, description: 'Gjendja', counterpartAccountId: capital,
      lines: [{ itemId: list.U001.id, quantity: '24', unitCost: '0.30' }],
    });
    expect(rec.status, JSON.stringify(rec.body)).toBe(201);
    const cashier = await member('arketar-cmimi@test.ks', 'cashier');
    const sell = (agent: typeof cashier, line: object, amount: string) =>
      agent.post(`/businesses/${b}/fiscal/coupons`).send({ deviceId: device, items: [{ quantity: '1', tax: '8', ...line }], payments: [{ kind: 'cash', amount }] });
    const water = { itemId: list.U001.id, name: 'Ujë', unitPrice: '0.55' };
    const free = await sell(cashier, { name: 'Diçka pa kod', unitPrice: '5' }, '5');
    expect(free.status).toBe(403);
    expect(free.body.message).toMatch(/nuk është në listën e artikujve/);
    const cheap = await sell(cashier, { ...water, unitPrice: '0.10' }, '0.10');
    expect(cheap.body.message).toMatch(/Çmimi i "Ujë Rugova 0,5 L" është 0.55/);
    expect((await sell(cashier, { ...water, discountPercent: '50' }, '0.28')).body.message).toMatch(/Zbritjen/);
    const ok = await sell(cashier, { ...water, name: 'emër tjetër' }, '0.55');
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.items[0]).toMatchObject({ name: 'Ujë Rugova 0,5 L', unitPrice: '0.5500' });
    // Artikulli joaktiv nuk shitet nga arkëtari
    expect((await sell(cashier, { itemId: list.B001.id, name: 'Bukë', unitPrice: '0.6' }, '0.60')).status).toBe(403);

    const sup = await member('mbikeqyres-cmimi@test.ks', 'cash_supervisor');
    expect((await sell(sup, { ...water, unitPrice: '0.40' }, '0.40')).status).toBe(201);
    expect((await sell(sup, { name: 'Qese', unitPrice: '0.10' }, '0.10')).status).toBe(201);
  });
});
