import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { onboardMockDevice } from './fiscal-helper';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';
process.env.FISCAL_PROVIDER ??= 'mock';

let app: INestApplication;

describe('Pagesat dhe faturat kreditore', () => {
  let http: ReturnType<typeof request.agent>;
  let biz: string;
  let acc: Record<string, string>;
  let customer: string;
  let supplier: string;
  let sale1: { id: string; number: string };
  let sale2: { id: string };
  let purchase: { id: string };
  const base = () => `/businesses/${biz}`;
  const tb = async () => {
    const r = await http.get(`${base()}/reports/trial-balance`);
    return Object.fromEntries(r.body.lines.map((l: { code: string; debit: string; credit: string }) => [l.code, { d: l.debit, c: l.credit }]));
  };
  const sale = (partnerId: string, price: string, issue = true) =>
    http.post(`${base()}/invoices`).send({
      kind: 'sale', partnerId, issueDate: '2026-11-03', issue,
      lines: [{ description: 'Mall', quantity: '1', unitPrice: price, vatRate: '18', accountId: acc['4100'] }],
    });

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'Biznesi Im', fullName: 'Pronari', email: 'pagesat@test.ks', password: 'fjalekalim-i-gjate' });
    const b = await http.post('/businesses').send({ firmId: reg.body.firmId, name: 'Dyqani Im', categoryKey: 'retail', nui: '811222333', vatRegistered: true });
    biz = b.body.id;
    await onboardMockDevice(http, biz);
    const accounts = await http.get(`${base()}/accounts`);
    acc = Object.fromEntries(accounts.body.map((a: { code: string; id: string }) => [a.code, a.id]));
    customer = (await http.post(`${base()}/partners`).send({ kind: 'customer', name: 'Klienti A' })).body.id;
    supplier = (await http.post(`${base()}/partners`).send({ kind: 'supplier', name: 'Furnitori B' })).body.id;
    sale1 = (await sale(customer, '100')).body; // 118.00
    sale2 = (await sale(customer, '50')).body; // 59.00
    purchase = (
      await http.post(`${base()}/invoices`).send({
        kind: 'purchase', partnerId: supplier, issueDate: '2026-11-04', number: 'B-1', issue: true,
        lines: [{ description: 'Mallra', quantity: '1', unitPrice: '200', vatRate: '18', accountId: acc['1300'] }],
      })
    ).body; // 236.00
  });

  afterAll(async () => {
    await app?.close();
  });

  it('arkëtimi mbyll faturën dhe postohet Db Banka / Kr Klientët', async () => {
    const r = await http.post(`${base()}/payments`).send({
      kind: 'receipt', partnerId: customer, date: '2026-11-10', amount: '150', moneyAccountId: acc['1110'], reference: 'TRF-1',
      allocations: [{ invoiceId: sale1.id, amount: '118' }, { invoiceId: sale2.id, amount: '20' }],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ status: 'posted', allocated: '138.00', unallocated: '12.00' });
    const t = await tb();
    expect(t['1110']).toEqual({ d: '150.00', c: '0.00' });
    expect(t['1200']).toEqual({ d: '177.00', c: '150.00' });
    const i1 = await http.get(`${base()}/invoices/${sale1.id}`);
    expect(i1.body).toMatchObject({ paid: '118.00', balance: '0.00' });
    const open = await http.get(`${base()}/invoices?kind=sale&open=true`);
    expect(open.body.map((x: { id: string; balance: string }) => [x.id, x.balance])).toEqual([[sale2.id, '39.00']]);
  });

  it('avansi lidhet më vonë; nuk lejohet tejpagesa e faturës', async () => {
    const list = await http.get(`${base()}/payments?kind=receipt`);
    const pay = list.body[0];
    expect(pay.unallocated).toBe('12.00');
    const over = await http.post(`${base()}/payments/${pay.id}/allocations`).send({ allocations: [{ invoiceId: sale2.id, amount: '13' }] });
    expect(over.status).toBe(400);
    const ok = await http.post(`${base()}/payments/${pay.id}/allocations`).send({ allocations: [{ invoiceId: sale2.id, amount: '12' }] });
    expect(ok.body.unallocated, JSON.stringify(ok.body)).toBe('0.00');
    const too = await http.post(`${base()}/payments`).send({
      kind: 'receipt', partnerId: customer, date: '2026-11-11', amount: '100', moneyAccountId: acc['1100'],
      allocations: [{ invoiceId: sale2.id, amount: '28' }],
    });
    expect(too.status).toBe(400);
    expect(too.body.message).toContain('mbetjen');
  });

  it('pagesa te furnitori: Db Furnitorët / Kr Arka; nuk lidhet me faturë shitjeje', async () => {
    const wrong = await http.post(`${base()}/payments`).send({
      kind: 'disbursement', partnerId: supplier, date: '2026-11-12', amount: '10', moneyAccountId: acc['1100'],
      allocations: [{ invoiceId: sale2.id, amount: '10' }],
    });
    expect(wrong.status).toBe(400);
    const r = await http.post(`${base()}/payments`).send({
      kind: 'disbursement', partnerId: supplier, date: '2026-11-12', amount: '236', moneyAccountId: acc['1100'],
      allocations: [{ invoiceId: purchase.id, amount: '236' }],
    });
    expect(r.status).toBe(201);
    const t = await tb();
    expect(t['2100']).toEqual({ d: '236.00', c: '236.00' });
    expect(t['1100']).toEqual({ d: '0.00', c: '236.00' });
    const notMoney = await http.post(`${base()}/payments`).send({
      kind: 'receipt', partnerId: customer, date: '2026-11-12', amount: '1', moneyAccountId: acc['4100'],
    });
    expect(notMoney.status).toBe(400);
  });

  it('fatura me pagesë nuk anulohet; anulimi i pagesës e hap sërish faturën', async () => {
    const c = await http.post(`${base()}/invoices/${purchase.id}/cancel`).send({ reason: 'Provë' });
    expect(c.status).toBe(400);
    expect(c.body.message).toContain('pagesa');
    const list = await http.get(`${base()}/payments?kind=disbursement`);
    const cp = await http.post(`${base()}/payments/${list.body[0].id}/cancel`).send({ reason: 'Gabim' });
    expect(cp.body.status).toBe('cancelled');
    const inv = await http.get(`${base()}/invoices/${purchase.id}`);
    expect(inv.body.balance).toBe('236.00');
    const t = await tb();
    expect(t['1100']).toEqual({ d: '236.00', c: '236.00' });
    const rev = await http.post(`${base()}/journal/${cp.body.journalEntryId}/reverse`).send({});
    expect(rev.status).toBe(400);
  });

  it('fatura kreditore për faturën e fiskalizuar: seri KR, postim i kundërt, ul mbetjen dhe TVSH-në', async () => {
    const orig = await http.get(`${base()}/invoices/${sale2.id}`);
    expect(orig.body.fiscalStatus).toBe('fiscalized');
    const cn = await http.post(`${base()}/invoices`).send({
      kind: 'sale', creditNoteOf: sale2.id, partnerId: customer, issueDate: '2026-11-20', issue: true,
      lines: [{ description: 'Kthim malli', quantity: '1', unitPrice: '10', vatRate: '18', accountId: acc['4100'] }],
    });
    expect(cn.status).toBe(201);
    expect(cn.body).toMatchObject({ isCreditNote: true, number: 'KR-2026-00001', grossTotal: '11.80', fiscalStatus: 'fiscalized' });
    expect(cn.body.original.number).toBe(orig.body.number);
    const after = await http.get(`${base()}/invoices/${sale2.id}`);
    expect(after.body).toMatchObject({ credited: '11.80', balance: '15.20' }); // 59 − 11.80 − 32
    const t = await tb();
    expect(t['4100']).toEqual({ d: '10.00', c: '150.00' });
    expect(t['2200']).toEqual({ d: '1.80', c: '27.00' });
    const vat = await http.get(`${base()}/reports/vat?from=2026-11-01&to=2026-11-30`);
    expect(vat.body.sales).toMatchObject({ net: '140.00', vat: '25.20' });
    // Numri i faturave të zakonshme vazhdon pa u ndikuar nga seria KR.
    const s3 = await sale(customer, '1');
    expect(s3.body.number).toBe('2026-00003');
  });

  it('kreditoret nuk e kalojnë faturën; fatura me kreditore nuk anulohet', async () => {
    const big = await http.post(`${base()}/invoices`).send({
      kind: 'sale', creditNoteOf: sale1.id, partnerId: customer, issueDate: '2026-11-21', issue: true,
      lines: [{ description: 'x', quantity: '1', unitPrice: '101', vatRate: '18', accountId: acc['4100'] }],
    });
    expect(big.status).toBe(400);
    expect(big.body.message).toContain('kalojnë');
    const other = (await http.post(`${base()}/partners`).send({ kind: 'customer', name: 'Tjetër' })).body.id;
    const wrongPartner = await http.post(`${base()}/invoices`).send({
      kind: 'sale', creditNoteOf: sale1.id, partnerId: other, issueDate: '2026-11-21',
      lines: [{ description: 'x', quantity: '1', unitPrice: '1', vatRate: '18', accountId: acc['4100'] }],
    });
    expect(wrongPartner.status).toBe(400);
    const sale1Cancel = await http.post(`${base()}/invoices/${sale2.id}/cancel`).send({ reason: 'Provë' });
    expect(sale1Cancel.status).toBe(400);
  });

  it('baza bllokon fshirjen dhe ndryshimin e pagesës', async () => {
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('app.business_id', $1, true)`, [biz]);
      await expect(c.query(`delete from payments`)).rejects.toThrow(/anuloje/);
      await c.query('rollback');
      await c.query('begin');
      await c.query(`select set_config('app.business_id', $1, true)`, [biz]);
      await expect(c.query(`update payments set amount = 1`)).rejects.toThrow(/nuk ndryshohet/);
      await c.query('rollback');
    } finally {
      await c.end();
    }
  });
});
