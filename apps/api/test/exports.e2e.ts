import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let app: INestApplication;

/** supertest: përgjigjja binare si Buffer */
const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

describe('Eksporti i raporteve: Excel dhe PDF', () => {
  let http: ReturnType<typeof request.agent>;
  let b: string;
  let acc: Record<string, string>;
  let customer: string;
  const get = (path: string) => http.get(`/businesses/${b}/exports/${path}`).buffer(true).parse(binary);
  const sheet = async (body: Buffer, i = 1) => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(body as unknown as ArrayBuffer);
    return wb.getWorksheet(i)!;
  };

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'Zyra Eksport', fullName: 'Arta Krasniqi', email: 'eksport@test.ks', password: 'fjalekalim-i-gjate' });
    b = (await http.post('/businesses').send({ firmId: reg.body.firmId, name: 'Tregtia Ëmbëlsira Sh.p.k.', nui: '811000333', categoryKey: 'services', vatRegistered: true })).body.id;
    acc = Object.fromEntries((await http.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    customer = (await http.post(`/businesses/${b}/partners`).send({ name: 'Klienti Çelësi', nui: '810999111', isCustomer: true })).body.id;
    const inv = await http.post(`/businesses/${b}/invoices`).send({
      kind: 'sales', partnerId: customer, issueDate: '2026-11-10', dueDate: '2026-11-20',
      lines: [{ description: 'Shërbim', accountId: acc['4200'], quantity: 2, unitPrice: '1250.50', vatRate: 18 }],
    });
    expect((await http.post(`/businesses/${b}/invoices/${inv.body.id}/issue`)).status).toBe(200);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('Excel: numra të vërtetë me format, koka me biznesin, totali i barazuar', async () => {
    const r = await get('trial-balance?from=2026-01-01&to=2026-12-31&format=xlsx');
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('spreadsheetml');
    expect(r.headers['content-disposition']).toBe('attachment; filename="bilanci-provues-2026-12-31.xlsx"');
    const ws = await sheet(r.body);
    expect(ws.getCell('A1').value).toBe('Bilanci provues');
    expect(ws.getCell('A2').value).toBe('Tregtia Ëmbëlsira Sh.p.k. · NUI 811000333');
    expect(ws.getRow(5).values).toEqual([undefined, 'Kodi', 'Llogaria', 'Debi', 'Kredi', 'Saldo debi', 'Saldo kredi']);
    const rows = Array.from({ length: ws.rowCount - 5 }, (_, i) => ws.getRow(i + 6));
    const r1200 = rows.find((x) => x.getCell(1).value === '1200')!;
    expect(r1200.getCell(3).value).toBe(2951.18);
    expect(r1200.getCell(3).numFmt).toBe('#,##0.00;-#,##0.00');
    const total = rows.at(-1)!;
    expect([total.getCell(2).value, total.getCell(3).value, total.getCell(4).value]).toEqual(['Gjithsej', 2951.18, 2951.18]);
  });

  it('Excel me disa fletë (TVSH) dhe data si data', async () => {
    const r = await get('vat?year=2026&month=11&format=xlsx');
    expect(r.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(r.body as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Përmbledhja', 'Libri i shitjeve', 'Libri i blerjeve']);
    const sales = wb.getWorksheet('Libri i shitjeve')!;
    expect(sales.getCell('B6').value).toEqual(new Date(Date.UTC(2026, 10, 10)));
    expect(sales.getCell('B6').numFmt).toBe('dd.mm.yyyy');
    expect([sales.getCell('D6').value, sales.getCell('F6').value, sales.getCell('G6').value]).toEqual(['Klienti Çelësi', 2501, 450.18]);
  });

  it('PDF: dokument i vlefshëm për çdo raport', async () => {
    const paths = [
      'trial-balance?format=pdf',
      'income-statement?from=2026-01-01&to=2026-12-31&compare=1&format=pdf',
      'balance-sheet?date=2026-12-31&format=pdf',
      `accounts/${acc['1200']}/ledger?from=2026-01-01&to=2026-12-31&format=pdf`,
      `partners/${customer}/statement?kind=sales&from=2026-01-01&to=2026-12-31&format=pdf`,
      'aging?kind=sales&date=2026-12-06&format=pdf',
      'vat?year=2026&month=11&format=pdf',
      'assets?format=pdf',
      'assets/tax?year=2026&format=pdf',
    ];
    for (const p of paths) {
      const r = await get(p);
      expect(r.status, p).toBe(200);
      expect(r.headers['content-type']).toBe('application/pdf');
      expect(r.body.subarray(0, 5).toString()).toBe('%PDF-');
      expect(r.body.toString('latin1')).toContain('/Type /Page');
    }
    const name = (await get(`partners/${customer}/statement?kind=sales&from=2026-01-01&to=2026-12-31&format=pdf`)).headers['content-disposition'];
    expect(name).toBe('attachment; filename="kartela-klienti-celesi-2026-01-01-2026-12-31.pdf"');
  });

  it('refuzon formatin e panjohur; lejet si te raporti', async () => {
    expect((await http.get(`/businesses/${b}/exports/trial-balance?format=docx`)).status).toBe(400);
    expect((await http.get(`/businesses/${b}/exports/balance-sheet?format=pdf`)).status).toBe(400);
    const agent = request.agent(app.getHttpServer());
    const r = await agent.post('/auth/register').send({ firmName: 'Firma arka', fullName: 'Arkëtari', email: 'arka-eksport@test.ks', password: 'fjalekalim-i-gjate' });
    await http.post(`/businesses/${b}/members`).send({ userId: r.body.userId, roleKey: 'cashier' });
    expect((await agent.get(`/businesses/${b}/exports/trial-balance?format=xlsx`)).status).toBe(403);
    expect((await agent.get(`/businesses/${b}/exports/assets?format=pdf`)).status).toBe(403);
  });
});
