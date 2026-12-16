import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { computeLine } from '../src/invoices/invoices.service';
import { onboardMockDevice } from './fiscal-helper';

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

describe('llogaritja e rreshtit', () => {
  it('rrumbullakon neto dhe TVSH në 2 decimale', () => {
    const c = computeLine({ quantity: '3', unitPrice: '0.3333', discountPct: '0', vatRate: '18' });
    expect(c.net.toFixed(2)).toBe('1.00');
    expect(c.vat.toFixed(2)).toBe('0.18');
    const d = computeLine({ quantity: '2.5', unitPrice: '19.99', discountPct: '10', vatRate: '8' });
    expect(d.net.toFixed(2)).toBe('44.98'); // 49.975 * 0.9 = 44.9775
    expect(d.vat.toFixed(2)).toBe('3.60');
  });
});

describe('Faturat', () => {
  let owner: Awaited<ReturnType<typeof registerAgent>>;
  let http: ReturnType<typeof request.agent>;
  let biz: string;
  let acc: Record<string, string>;
  let customer: string;
  let consumer: string;
  let supplier: string;
  const base = () => `/businesses/${biz}`;
  const tb = async () => {
    const r = await http.get(`${base()}/reports/trial-balance`);
    return Object.fromEntries(r.body.lines.map((l: { code: string; debit: string; credit: string }) => [l.code, { d: l.debit, c: l.credit }]));
  };

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    owner = await registerAgent('Zyra Faturat', 'faturat@test.ks');
    http = owner.agent;
    const b = await http.post('/businesses').send({ firmId: owner.firmId, name: 'Shitore Iliria', categoryKey: 'retail', nui: '811111111', vatRegistered: true });
    biz = b.body.id;
    await onboardMockDevice(http, biz);
    consumer = (await http.post(`${base()}/partners`).send({ kind: 'customer', name: 'Konsumatori final' })).body.id;
    const accounts = await http.get(`${base()}/accounts`);
    acc = Object.fromEntries(accounts.body.map((a: { code: string; id: string }) => [a.code, a.id]));
    const c = await http.post(`${base()}/partners`).send({ kind: 'customer', name: 'Klienti SH.P.K.', nui: '810000001' });
    expect(c.status).toBe(201);
    customer = c.body.id;
    const s = await http.post(`${base()}/partners`).send({ kind: 'supplier', name: 'Furnitori L.L.C.', nui: '810000002' });
    supplier = s.body.id;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('lëshon faturë shitjeje për konsumatorin final: numër rendor, postim në libër dhe kupon fiskal', async () => {
    const r = await http.post(`${base()}/invoices`).send({
      kind: 'sale', partnerId: consumer, paymentMethod: 'cash', issueDate: '2026-11-05', issue: true,
      lines: [
        { description: 'Mall A', quantity: '10', unitPrice: '10', vatRate: 18, accountId: acc['4100'] },
        { description: 'Ushqim', quantity: '2', unitPrice: '25', discountPct: '10', vatRate: 8, accountId: acc['4100'] },
      ],
    });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({
      status: 'issued', number: '2026-00001', netTotal: '145.00', vatTotal: '21.60', grossTotal: '166.60', fiscalStatus: 'fiscalized',
    });
    expect(r.body.fiscalReference).toMatch(/^\d+$/);
    expect(r.body.coupons).toHaveLength(1);
    expect(r.body.coupons[0]).toMatchObject({ couponNo: 1, type: 'sale', status: 'sent', transactionNo: r.body.fiscalReference });
    expect(r.body.coupons[0].qrCode).toMatch(/^[A-Za-z0-9+/=]+\|[A-Za-z0-9+/=]+$/);
    const je = await http.get(`${base()}/journal/${r.body.journalEntryId}`);
    expect(je.body).toMatchObject({ status: 'posted', source: 'invoice' });
    expect(je.body.description).toContain('2026-00001');
    const t = await tb();
    expect(t['1200']).toEqual({ d: '166.60', c: '0.00' });
    expect(t['4100']).toEqual({ d: '0.00', c: '145.00' });
    expect(t['2200']).toEqual({ d: '0.00', c: '21.60' });
  });

  it('draft -> ndryshim -> lëshim; numri vazhdon pa boshllëqe', async () => {
    const d = await http.post(`${base()}/invoices`).send({
      kind: 'sale', partnerId: customer, issueDate: '2026-11-06',
      lines: [{ description: 'Shërbim', quantity: '1', unitPrice: '50', vatRate: '18', accountId: acc['4200'] }],
    });
    expect(d.body).toMatchObject({ status: 'draft', number: null, grossTotal: '59.00' });
    const del = await http.post(`${base()}/invoices`).send({
      kind: 'sale', partnerId: customer, issueDate: '2026-11-06',
      lines: [{ description: 'Do fshihet', quantity: '1', unitPrice: '1', vatRate: '18', accountId: acc['4200'] }],
    });
    expect((await http.delete(`${base()}/invoices/${del.body.id}`)).status).toBe(204);
    const u = await http.put(`${base()}/invoices/${d.body.id}`).send({
      partnerId: customer, issueDate: '2026-11-07',
      lines: [{ description: 'Shërbim', quantity: '2', unitPrice: '50', vatRate: '18', accountId: acc['4200'] }],
    });
    expect(u.body.grossTotal).toBe('118.00');
    const i = await http.post(`${base()}/invoices/${d.body.id}/issue`);
    expect(i.status).toBe(200);
    expect(i.body.number).toBe('2026-00002');
    const again = await http.put(`${base()}/invoices/${d.body.id}`).send({
      partnerId: customer, issueDate: '2026-11-07',
      lines: [{ description: 'x', quantity: '1', unitPrice: '1', vatRate: '18', accountId: acc['4200'] }],
    });
    expect(again.status).toBe(400);
    expect((await http.delete(`${base()}/invoices/${d.body.id}`)).status).toBe(400);
  });

  it('kërkon arsye për TVSH 0% dhe llogari të hyrash te shitja', async () => {
    const z = await http.post(`${base()}/invoices`).send({
      kind: 'sale', partnerId: customer, issueDate: '2026-11-08',
      lines: [{ description: 'Eksport', quantity: '1', unitPrice: '100', vatRate: '0', accountId: acc['4100'] }],
    });
    expect(z.status).toBe(400);
    expect(z.body.message).toContain('arsyen');
    const wrong = await http.post(`${base()}/invoices`).send({
      kind: 'sale', partnerId: customer, issueDate: '2026-11-08',
      lines: [{ description: 'x', quantity: '1', unitPrice: '100', vatRate: '18', accountId: acc['5900'] }],
    });
    expect(wrong.status).toBe(400);
    const rate = await http.post(`${base()}/invoices`).send({
      kind: 'sale', partnerId: customer, issueDate: '2026-11-08',
      lines: [{ description: 'x', quantity: '1', unitPrice: '100', vatRate: '20', accountId: acc['4100'] }],
    });
    expect(rate.status).toBe(400);
    const sup = await http.post(`${base()}/invoices`).send({
      kind: 'sale', partnerId: supplier, issueDate: '2026-11-08',
      lines: [{ description: 'x', quantity: '1', unitPrice: '100', vatRate: '18', accountId: acc['4100'] }],
    });
    expect(sup.status).toBe(400);
  });

  it('regjistron faturë blerjeje me TVSH të zbritshme; refuzon numrin e dyfishtë', async () => {
    const r = await http.post(`${base()}/invoices`).send({
      kind: 'purchase', partnerId: supplier, issueDate: '2026-11-09', number: 'F-778', issue: true,
      lines: [
        { description: 'Mallra', quantity: '1', unitPrice: '200', vatRate: '18', accountId: acc['1300'] },
        { description: 'Qiraja', quantity: '1', unitPrice: '100', vatRate: '18', accountId: acc['5300'] },
      ],
    });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ status: 'issued', number: 'F-778', grossTotal: '354.00', fiscalStatus: 'not_required' });
    const t = await tb();
    expect(t['1300']).toEqual({ d: '200.00', c: '0.00' });
    expect(t['1400']).toEqual({ d: '54.00', c: '0.00' });
    expect(t['2100']).toEqual({ d: '0.00', c: '354.00' });
    const dup = await http.post(`${base()}/invoices`).send({
      kind: 'purchase', partnerId: supplier, issueDate: '2026-11-10', number: 'F-778',
      lines: [{ description: 'x', quantity: '1', unitPrice: '1', vatRate: '18', accountId: acc['5900'] }],
    });
    expect(dup.status).toBe(409);
    const noNum = await http.post(`${base()}/invoices`).send({
      kind: 'purchase', partnerId: supplier, issueDate: '2026-11-10', issue: true,
      lines: [{ description: 'x', quantity: '1', unitPrice: '1', vatRate: '18', accountId: acc['5900'] }],
    });
    expect(noNum.status).toBe(400);
  });

  it('anulon faturën e pafiskalizuar me storno; fatura e fiskalizuar nuk anulohet', async () => {
    const list = await http.get(`${base()}/invoices?kind=purchase`);
    const purchase = list.body[0];
    const c = await http.post(`${base()}/invoices/${purchase.id}/cancel`).send({ reason: 'Fatura e gabuar' });
    expect(c.status).toBe(200);
    expect(c.body.status).toBe('cancelled');
    const t = await tb();
    expect(t['2100']).toEqual({ d: '354.00', c: '354.00' });
    // Regjistrimi i faturës nuk stornohet nga faqja e regjistrimeve.
    const rev = await http.post(`${base()}/journal/${c.body.cancelEntryId}/reverse`).send({});
    expect(rev.status).toBe(400);

  });

  it('kur ATK e refuzon kuponin fatura mbetet e lëshuar me fiskalizim "failed"', async () => {
    const r = await http.post(`${base()}/invoices`).send({
      kind: 'sale', partnerId: consumer, issueDate: '2026-11-11', issue: true,
      lines: [{ description: 'x [atk-refuzon]', quantity: '1', unitPrice: '10', vatRate: '18', accountId: acc['4100'] }],
    });
    expect(r.body).toMatchObject({ status: 'issued', number: '2026-00003', fiscalStatus: 'failed' });
    expect(r.body.fiscalError).toContain('refuzoi');
    const retry = await http.post(`${base()}/invoices/${r.body.id}/fiscalize`);
    expect(retry.body.fiscalStatus).toBe('failed');
  });

  it('raporti i TVSH-së: TVSH e shitjeve minus TVSH e zbritshme', async () => {
    const p = await http.post(`${base()}/invoices`).send({
      kind: 'purchase', partnerId: supplier, issueDate: '2026-11-12', number: 'F-900', issue: true,
      lines: [{ description: 'Mallra', quantity: '1', unitPrice: '50', vatRate: '18', accountId: acc['1300'] }],
    });
    expect(p.status).toBe(201);
    const r = await http.get(`${base()}/reports/vat?from=2026-11-01&to=2026-11-30`);
    expect(r.status).toBe(200);
    // Shitjet: 145 + 100 + 10 neto; TVSH 21.60 + 18 + 1.80. Blerjet: 50 neto, TVSH 9 (F-778 u anulua).
    expect(r.body.sales).toMatchObject({ net: '255.00', vat: '41.40' });
    expect(r.body.sales.byRate).toEqual([
      { rate: '18', net: '210.00', vat: '37.80' },
      { rate: '8', net: '45.00', vat: '3.60' },
    ]);
    expect(r.body.purchases).toMatchObject({ net: '50.00', vat: '9.00' });
    expect(r.body).toMatchObject({ vatPayable: '32.40', vatRefundable: '0.00' });
  });

  it('biznesi pa TVSH: shitja vetëm me 0%, TVSH e blerjes shkon te kostoja', async () => {
    const b = await http.post('/businesses').send({ firmId: owner.firmId, name: 'Konsulenca e vogël', categoryKey: 'transport', vatRegistered: false });
    const nb = b.body.id;
    const accs = await http.get(`/businesses/${nb}/accounts`);
    const a = Object.fromEntries(accs.body.map((x: { code: string; id: string }) => [x.code, x.id]));
    const sp = await http.post(`/businesses/${nb}/partners`).send({ kind: 'both', name: 'Partneri' });
    const sale = await http.post(`/businesses/${nb}/invoices`).send({
      kind: 'sale', partnerId: sp.body.id, issueDate: '2026-11-05', issue: true,
      lines: [{ description: 'x', quantity: '1', unitPrice: '10', vatRate: '18', accountId: a['4200'] }],
    });
    expect(sale.status).toBe(400);
    const ok = await http.post(`/businesses/${nb}/invoices`).send({
      kind: 'sale', partnerId: sp.body.id, issueDate: '2026-11-05', issue: true,
      lines: [{ description: 'Transport', quantity: '1', unitPrice: '10', vatRate: '0', accountId: a['4200'] }],
    });
    expect(ok.body).toMatchObject({ status: 'issued', fiscalStatus: 'not_required' });
    const pur = await http.post(`/businesses/${nb}/invoices`).send({
      kind: 'purchase', partnerId: sp.body.id, issueDate: '2026-11-06', number: 'A1', issue: true,
      lines: [{ description: 'Naftë', quantity: '1', unitPrice: '100', vatRate: '18', accountId: a['5900'] }],
    });
    expect(pur.status).toBe(201);
    const t = await http.get(`/businesses/${nb}/reports/trial-balance`);
    const byCode = Object.fromEntries(t.body.lines.map((l: { code: string; debit: string }) => [l.code, l.debit]));
    expect(byCode['5900']).toBe('118.00');
    expect(byCode['1400']).toBeUndefined();
  });

  it('baza bllokon ndryshimin e drejtpërdrejtë të faturës së lëshuar dhe ndan bizneset', async () => {
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('app.business_id', $1, true)`, [biz]);
      await expect(c.query(`update invoices set gross_total = 1, net_total = 1, vat_total = 0 where status = 'issued'`)).rejects.toThrow(/lëshuar/);
      await c.query('rollback');
      await c.query('begin');
      await c.query(`select set_config('app.business_id', $1, true)`, [biz]);
      await expect(c.query(`update invoice_lines set description = 'x'`)).rejects.toThrow(/lëshuar/);
      await c.query('rollback');
      const none = await c.query('select count(*)::int as n from invoices');
      expect(none.rows[0].n).toBe(0);
    } finally {
      await c.end();
    }
    const other = await registerAgent('Zyra Tjetër F', 'tjeter-f@test.ks');
    expect((await other.agent.get(`${base()}/invoices`)).status).toBe(404);
  });

  it('pronari i biznesit i lexon faturat, por nuk krijon', async () => {
    const client = await registerAgent('Klient F', 'klient-f@test.ks');
    await http.post(`${base()}/members`).send({ userId: client.userId, roleKey: 'client_owner' });
    expect((await client.agent.get(`${base()}/invoices`)).status).toBe(200);
    const r = await client.agent.post(`${base()}/invoices`).send({
      kind: 'sale', partnerId: customer, issueDate: '2026-11-20',
      lines: [{ description: 'x', quantity: '1', unitPrice: '1', vatRate: '18', accountId: acc['4100'] }],
    });
    expect(r.status).toBe(403);
  });
});
