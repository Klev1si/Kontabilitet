import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';

let app: INestApplication;

describe('Notat e kreditit: kthimet e shitjeve, TVSH, kompensimi dhe magazina', () => {
  let http: ReturnType<typeof request.agent>;
  let b: string;
  let acc: Record<string, string>;
  let customer: string;
  let supplier: string;
  let kafe: string;
  let arka: string;
  let sale: { id: string; number: string; lines: { id: string; lineNo: number }[] };
  const nk: Record<string, string> = {};

  const tb = async (to = '2026-12-31') => {
    const r = await http.get(`/businesses/${b}/reports/trial-balance?to=${to}`);
    return Object.fromEntries(r.body.lines.map((l: { code: string; debit: string; credit: string }) => [l.code, [l.debit, l.credit]]));
  };
  const stock = async () => {
    const r = await http.get(`/businesses/${b}/inventory/items`);
    return r.body.find((i: { id: string }) => i.id === kafe) as { quantity: string; avgCost: string };
  };
  const invoiceGet = async () => (await http.get(`/businesses/${b}/invoices/${sale.id}`)).body;
  const note = (body: object) => http.post(`/businesses/${b}/credit-notes`).send({ invoiceId: sale.id, ...body });

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'Zyra Kthimeve', fullName: 'Drita Berisha', email: 'kthimet@test.ks', password: 'fjalekalim-i-gjate' });
    b = (await http.post('/businesses').send({ firmId: reg.body.firmId, name: 'Market Kthimi', nui: '811223400', categoryKey: 'retail', vatRegistered: true })).body.id;
    acc = Object.fromEntries((await http.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    supplier = (await http.post(`/businesses/${b}/partners`).send({ name: 'Furnitori', isCustomer: false, isSupplier: true })).body.id;
    customer = (await http.post(`/businesses/${b}/partners`).send({ name: 'Hotel Rugova', nui: '811000111' })).body.id;
    kafe = (await http.post(`/businesses/${b}/inventory/items`).send({ code: 'K1', name: 'Kafe 1kg', unit: 'kg', vatRate: 18, salePrice: '20' })).body.id;
    arka = (await http.post(`/businesses/${b}/cash/registers`).send({ name: 'Arka' })).body.id;

    const p = await http.post(`/businesses/${b}/invoices`).send({
      kind: 'purchase', partnerId: supplier, issueDate: '2026-11-02', number: 'F-1',
      lines: [{ description: 'Kafe', accountId: acc['1300'], itemId: kafe, quantity: '10', unitPrice: '10', vatRate: 18 }],
    });
    expect((await http.post(`/businesses/${b}/invoices/${p.body.id}/issue`)).status).toBe(200);
    const s = await http.post(`/businesses/${b}/invoices`).send({
      kind: 'sales', partnerId: customer, issueDate: '2026-11-10',
      lines: [
        { description: 'Kafe 1kg', accountId: acc['4100'], itemId: kafe, quantity: '4', unitPrice: '20', vatRate: 18 },
        { description: 'Shërbim kafeje', accountId: acc['4200'], quantity: '1', unitPrice: '50', vatRate: 18 },
      ],
    });
    sale = (await http.post(`/businesses/${b}/invoices/${s.body.id}/issue`)).body;
    expect(sale).toMatchObject({ status: 'issued', total: '153.40' });
  });

  afterAll(async () => {
    await app?.close();
  });

  it('plani kontabël ka 2120 për kthimet e klientëve', () => {
    expect(acc['2120']).toBeDefined();
  });

  it('kthimi i mallit: ul të hyrat dhe TVSH, kompensohet me faturën, malli hyn me koston e shitjes', async () => {
    const r = await note({ issueDate: '2026-12-03', reason: 'Kthim malli: paketim i dëmtuar', returnGoods: true, lines: [{ invoiceLineId: sale.lines[0].id, quantity: '1' }] });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({
      number: 'NK-2026-0001', status: 'issued', subtotal: '20.00', vatTotal: '3.60', total: '23.60', applied: '23.60', refund: '0.00',
      invoice: { number: sale.number }, stockDocument: { status: 'posted' },
    });
    nk.ret = r.body.id;
    expect(await stock()).toMatchObject({ quantity: '7.000', avgCost: '10.0000' });
    const inv = await invoiceGet();
    expect(inv).toMatchObject({ paid: '23.60', remaining: '129.80', creditedTotal: '23.60' });
    expect(inv.lines[0]).toMatchObject({ creditedNet: '20.00', returnedQuantity: '1.000' });
    expect(inv.payments).toEqual([expect.objectContaining({ creditNoteNumber: 'NK-2026-0001', amount: '23.60' })]);
    const t = await tb();
    expect(t['4100']).toEqual(['20.00', '80.00']);
    expect(t['2200']).toEqual(['3.60', '23.40']);
    expect(t['1200']).toEqual(['153.40', '23.60']);
    // Kosto: 4 × 10 doli, 1 × 10 u kthye
    expect(t['5100']).toEqual(['40.00', '10.00']);
  });

  it('kufijtë: sasia e kthyer, vlera e kredituar, çmimi dhe data', async () => {
    const over = await note({ issueDate: '2026-12-03', reason: 'Kthim', returnGoods: true, lines: [{ invoiceLineId: sale.lines[0].id, quantity: '4' }] });
    expect(over.status).toBe(400);
    expect(over.body.message).toContain('mund të kthehen edhe 3');
    const price = await note({ issueDate: '2026-12-03', reason: 'Zbritje', lines: [{ invoiceLineId: sale.lines[1].id, quantity: '1', unitPrice: '60' }] });
    expect(price.body.message).toContain('më i lartë');
    const early = await note({ issueDate: '2026-11-01', reason: 'Zbritje', lines: [{ invoiceLineId: sale.lines[1].id, quantity: '1' }] });
    expect(early.body.message).toContain('para datës');
    const twice = await note({ issueDate: '2026-12-03', reason: 'Zbritje', lines: [{ invoiceLineId: sale.lines[1].id, quantity: '1' }, { invoiceLineId: sale.lines[1].id, quantity: '1' }] });
    expect(twice.body.message).toContain('dy herë');
    const tooMuch = await note({ issueDate: '2026-12-03', reason: 'Zbritje', lines: [{ invoiceLineId: sale.lines[1].id, quantity: '2' }] });
    expect(tooMuch.body.message).toContain('mund të kreditohen edhe 50.00');
  });

  it('zbritja pas faturës (pa kthim malli) nuk prek magazinën', async () => {
    const r = await note({ issueDate: '2026-12-04', reason: 'Zbritje për vonesë në shërbim', lines: [{ invoiceLineId: sale.lines[1].id, quantity: '1', unitPrice: '10' }] });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ number: 'NK-2026-0002', total: '11.80', applied: '11.80', refund: '0.00', stockDocument: null });
    expect(await stock()).toMatchObject({ quantity: '7.000' });
    expect(await invoiceGet()).toMatchObject({ remaining: '118.00' });
  });

  it('fatura e paguar: nota krijon detyrim për kthim te klienti (2120), që paguhet nga arka', async () => {
    const pay = await http.post(`/businesses/${b}/cash/documents`).send({
      cashRegisterId: arka, kind: 'receipt', date: '2026-12-04', partnerId: customer, description: 'Pagesa e faturës', allocations: [{ invoiceId: sale.id, amount: '118.00' }],
    });
    expect(pay.status).toBe(201);
    const r = await note({ issueDate: '2026-12-05', reason: 'Kthim malli', returnGoods: true, lines: [{ invoiceLineId: sale.lines[0].id, quantity: '1' }] });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ number: 'NK-2026-0003', total: '23.60', applied: '0.00', refund: '23.60' });
    nk.refund = r.body.id;
    expect((await tb())['2120']).toEqual(['0.00', '23.60']);
    const out = await http.post(`/businesses/${b}/cash/documents`).send({
      cashRegisterId: arka, kind: 'payment', date: '2026-12-05', partnerId: customer, description: 'Kthim parash për NK-2026-0003',
      lines: [{ accountId: acc['2120'], amount: '23.60' }],
    });
    expect(out.status).toBe(201);
    expect((await tb())['2120']).toEqual(['23.60', '23.60']);
  });

  it('libri i shitjeve: nota del me minus në muajin e saj; nëntori nuk ndryshon', async () => {
    const nov = (await http.get(`/businesses/${b}/vat?year=2026&month=11`)).body;
    expect(nov.summary.outputVat).toBe('23.40');
    const dec = (await http.get(`/businesses/${b}/vat?year=2026&month=12`)).body;
    expect(dec.sales.rows.map((r: { number: string; documentType: string; totalVat: string }) => [r.number, r.documentType, r.totalVat])).toEqual([
      ['NK-2026-0001', 'credit_note', '-3.60'], ['NK-2026-0002', 'credit_note', '-1.80'], ['NK-2026-0003', 'credit_note', '-3.60'],
    ]);
    expect(dec.summary).toMatchObject({ taxable18: '-50.00', outputVat: '-9.00' });
    expect(dec.ledgerCheck.ok).toBe(true);
    const csv = await http.get(`/businesses/${b}/vat/book.csv?year=2026&month=12&kind=sales`);
    if (csv.status === 200) expect(csv.text).toContain('Notë krediti');
  });

  it('fatura me nota krediti nuk anulohet; regjistrimi i notës nuk stornohet me dorë', async () => {
    expect((await http.post(`/businesses/${b}/invoices/${sale.id}/cancel`).send({})).status).toBe(400);
    const n = (await http.get(`/businesses/${b}/credit-notes/${nk.ret}`)).body;
    const rev = await http.post(`/businesses/${b}/journal/${n.journalEntryId}/reverse`).send({});
    expect(rev.status).toBe(400);
  });

  it('anulimi i notës: storno, hiqet kompensimi, malli del sërish; TVSH kthehet në muajin e anulimit', async () => {
    const r = await http.post(`/businesses/${b}/credit-notes/${nk.ret}/cancel`).send({ date: '2026-12-06' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'cancelled', stockDocument: { status: 'cancelled' } });
    expect(await stock()).toMatchObject({ quantity: '7.000' });
    expect(await invoiceGet()).toMatchObject({ remaining: '23.60', creditedTotal: '35.40' });
    expect((await http.post(`/businesses/${b}/credit-notes/${nk.ret}/cancel`).send({})).status).toBe(400);
    const dec = (await http.get(`/businesses/${b}/vat?year=2026&month=12`)).body;
    expect(dec.summary.outputVat).toBe('-5.40');
    expect(dec.sales.rows.at(-1)).toMatchObject({ number: 'NK-2026-0001', event: 'cancelled', totalVat: '3.60' });
    const list = (await http.get(`/businesses/${b}/credit-notes?invoiceId=${sale.id}`)).body;
    expect(list.map((x: { number: string; status: string }) => `${x.number}:${x.status}`)).toEqual(['NK-2026-0003:issued', 'NK-2026-0002:issued', 'NK-2026-0001:cancelled']);
  });

  it('kartela e klientit tregon notën si pagesë', async () => {
    const r = await http.get(`/businesses/${b}/reports/partners/${customer}/statement?kind=sales&from=2026-01-01&to=2026-12-31`);
    expect(r.body.lines.map((l: { reference: string | null }) => l.reference)).toContain('Notë krediti NK-2026-0002');
  });

  it('baza: nota nuk ndryshon, nuk fshihet; rreshtat nuk shtohen më vonë dhe nuk ndryshojnë', async () => {
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
      for (const [q, params, msg] of [
        [`update credit_notes set total = 1, subtotal = 1, vat_total = 0, refund = 1 where id = $1`, [nk.refund], /nuk ndryshon/],
        [`delete from credit_notes where id = $1`, [nk.refund], /permission denied|nuk fshihet/],
        [`insert into credit_note_lines (business_id, credit_note_id, invoice_line_id, line_no, description, account_id, item_id, quantity, unit_price, discount_percent, vat_rate, net, vat, total)
          select business_id, credit_note_id, invoice_line_id, 9, description, account_id, item_id, quantity, unit_price, discount_percent, vat_rate, net, vat, total
            from credit_note_lines where credit_note_id = $1`, [nk.refund], /bashkë me notën/],
        [`update credit_note_lines set net = 1 where credit_note_id = $1`, [nk.refund], /nuk ndryshohen/],
      ] as const) {
        await c.query('begin');
        await c.query(`select set_config('app.business_id', $1, true)`, [b]);
        await expect(c.query(q, params as unknown as string[])).rejects.toThrow(msg);
        await c.query('rollback');
      }
    } finally {
      await c.end();
    }
  });

  it('vetëm faturat e shitjes të lëshuara; arkëtari nuk lëshon nota', async () => {
    const draft = await http.post(`/businesses/${b}/invoices`).send({
      kind: 'sales', partnerId: customer, issueDate: '2026-12-01', lines: [{ description: 'X', accountId: acc['4200'], quantity: '1', unitPrice: '5', vatRate: 18 }],
    });
    const r = await http.post(`/businesses/${b}/credit-notes`).send({ invoiceId: draft.body.id, issueDate: '2026-12-02', reason: 'Kthim', lines: [{ invoiceLineId: draft.body.lines[0].id, quantity: '1' }] });
    expect(r.body.message).toContain('lëshuara');
    const cashier = request.agent(app.getHttpServer());
    const r1 = await cashier.post('/auth/register').send({ firmName: 'Firma X', fullName: 'Arkëtari', email: 'arketari-nk@test.ks', password: 'fjalekalim-i-gjate' });
    await http.post(`/businesses/${b}/members`).send({ userId: r1.body.userId, roleKey: 'cashier' });
    expect((await cashier.post(`/businesses/${b}/credit-notes`).send({ invoiceId: sale.id, issueDate: '2026-12-06', reason: 'Kthim', lines: [{ invoiceLineId: sale.lines[1].id, quantity: '1', unitPrice: '1' }] })).status).toBe(403);
  });
});
