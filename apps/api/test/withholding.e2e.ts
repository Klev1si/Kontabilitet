import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';

let app: INestApplication;

describe('Tatimi i mbajtur në burim: faturat e blerjes, deklarata mujore dhe lista vjetore', () => {
  let http: ReturnType<typeof request.agent>;
  let b: string;
  let userId: string;
  let acc: Record<string, string>;
  let landlord: string;
  let farmer: string;
  let foreign: string;
  let arka: string;
  const inv: Record<string, { id: string; [k: string]: unknown }> = {};

  const purchase = async (partnerId: string, number: string, date: string, price: string, account: string, withholding?: object | null, vatRate = 0) => {
    const r = await http.post(`/businesses/${b}/invoices`).send({
      kind: 'purchase', partnerId, number, issueDate: date, withholding,
      lines: [{ description: 'Shërbim', accountId: acc[account], quantity: 1, unitPrice: price, vatRate }],
    });
    expect(r.body.message ?? r.status).toBe(201);
    const i = await http.post(`/businesses/${b}/invoices/${r.body.id}/issue`);
    expect(i.body.message ?? i.status).toBe(200);
    return i.body;
  };
  const tb = async (to: string) => {
    const r = await http.get(`/businesses/${b}/reports/trial-balance?to=${to}`);
    return Object.fromEntries(r.body.lines.map((l: { code: string; debit: string; credit: string }) => [l.code, [l.debit, l.credit]]));
  };
  const asApp = async (q: string, params: unknown[]) => {
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('app.user_id', $1, true), set_config('app.business_id', $2, true)`, [userId, b]);
      const r = await c.query(q, params);
      await c.query('commit');
      return r;
    } catch (e) {
      await c.query('rollback').catch(() => undefined);
      throw e;
    } finally {
      await c.end();
    }
  };

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'Zyra TMB', fullName: 'Test', email: 'tmb@test.ks', password: 'fjalekalim-i-gjate' });
    userId = reg.body.userId;
    b = (await http.post('/businesses').send({ firmId: reg.body.firmId, name: 'Dyqani TMB', nui: '811223498', legalForm: 'bi', categoryKey: 'retail', vatRegistered: true })).body.id;
    acc = Object.fromEntries((await http.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    arka = (await http.post(`/businesses/${b}/cash/registers`).send({ name: 'Arka' })).body.id;
    await http.post(`/businesses/${b}/cash/documents`).send({ cashRegisterId: arka, kind: 'receipt', date: '2026-10-01', person: 'Pronari', description: 'Kapital', lines: [{ accountId: acc['3100'], amount: '3000' }] });
  });

  afterAll(async () => {
    await app?.close();
  });

  it('partneri: numri personal 10 shifra; plani kontabël ka 2330; kategoritë me normat', async () => {
    expect(acc['2330']).toBeDefined();
    const bad = await http.post(`/businesses/${b}/partners`).send({ name: 'Qiradhënësi', personalNumber: '12345' });
    expect(bad.status).toBe(400);
    landlord = (await http.post(`/businesses/${b}/partners`).send({ name: 'Agim Krasniqi', personalNumber: '1234567890', isCustomer: false, isSupplier: true })).body.id;
    farmer = (await http.post(`/businesses/${b}/partners`).send({ name: 'Fermeri Bekim', isCustomer: false, isSupplier: true })).body.id;
    foreign = (await http.post(`/businesses/${b}/partners`).send({ name: 'Design Studio GmbH', isCustomer: false, isSupplier: true })).body.id;
    const cats = (await http.get(`/businesses/${b}/withholding/categories`)).body;
    expect(cats.find((c: { key: string }) => c.key === 'rent')).toMatchObject({ label: 'Qiraja', rate: '9', verified: true });
    expect(cats.map((c: { key: string }) => c.key)).toEqual(['rent', 'interest', 'royalties', 'winnings', 'farmers', 'scrap', 'nonresident', 'other']);
  });

  it('qiraja 1.000 €: tatimi 9% = 90 €, Dt 2100 / Kr 2330; furnitorit i mbeten 910 €', async () => {
    const i = await purchase(landlord, 'Q-10', '2026-10-05', '1000', '5300', { category: 'rent' });
    inv.rent = i;
    expect(i).toMatchObject({ total: '1000.00', whtCategory: 'rent', whtRate: '9.00', whtAmount: '90.00', paid: '90.00', remaining: '910.00' });
    expect(i.payments).toMatchObject([{ amount: '90.00', date: '2026-10-05', withholding: true, bankTransactionId: null, cashDocumentId: null }]);
    const t = await tb('2026-10-31');
    expect(t['2330']).toEqual(['0.00', '90.00']);
    // Qarkullimi: Kr 1.000 nga fatura, Dt 90 nga tatimi i mbajtur
    expect(t['2100']).toEqual(['90.00', '1000.00']);
    // Pagesa me arkë e pjesës neto e mbyll faturën
    const pay = await http.post(`/businesses/${b}/cash/documents`).send({ cashRegisterId: arka, kind: 'payment', date: '2026-10-06', description: 'Qiraja tetor', allocations: [{ invoiceId: i.id, amount: '910' }] });
    expect(pay.status).toBe(201);
    expect((await http.get(`/businesses/${b}/invoices/${i.id}`)).body).toMatchObject({ paid: '1000.00', remaining: '0.00' });
    expect((await http.post(`/businesses/${b}/cash/documents`).send({ cashRegisterId: arka, kind: 'payment', date: '2026-10-06', description: 'Tepër', allocations: [{ invoiceId: i.id, amount: '1' }] })).status).toBe(400);
  });

  it('norma e dhënë me dorë dhe rrumbullakimi; baza është neto pa TVSH', async () => {
    const i = await purchase(foreign, 'DS-1', '2026-10-12', '333.33', '5900', { category: 'nonresident', rate: '5' });
    expect(i).toMatchObject({ whtRate: '5.00', whtAmount: '16.67', remaining: '316.66' });
    const f = await purchase(farmer, 'FB-1', '2026-10-20', '200', '5900', { category: 'farmers' }, 8);
    expect(f).toMatchObject({ subtotal: '200.00', total: '216.00', whtRate: '3.00', whtAmount: '6.00', remaining: '210.00' });
    inv.farmer = f;
  });

  it('refuzon: tatim në shitje, normë 0 ose 100, kategori e panjohur', async () => {
    const line = [{ description: 'X', accountId: acc['4100'], quantity: 1, unitPrice: 10, vatRate: 18 }];
    const s = await http.post(`/businesses/${b}/invoices`).send({ kind: 'sales', partnerId: landlord, issueDate: '2026-10-05', lines: line, withholding: { category: 'rent' } });
    expect(s.status).toBe(400);
    const pl = [{ description: 'X', accountId: acc['5900'], quantity: 1, unitPrice: 10, vatRate: 0 }];
    for (const w of [{ category: 'rent', rate: '0' }, { category: 'rent', rate: '100' }, { category: 'tjeter' }]) {
      expect((await http.post(`/businesses/${b}/invoices`).send({ kind: 'purchase', partnerId: landlord, number: 'X', issueDate: '2026-10-05', lines: pl, withholding: w })).status).toBe(400);
    }
  });

  it('drafti ndryshon tatimin; fatura e lëshuar jo (as në bazë)', async () => {
    const d = await http.post(`/businesses/${b}/invoices`).send({
      kind: 'purchase', partnerId: landlord, number: 'Q-11', issueDate: '2026-11-05', withholding: { category: 'rent' },
      lines: [{ description: 'Qiraja nëntor', accountId: acc['5300'], quantity: 1, unitPrice: 1000, vatRate: 0 }],
    });
    expect(d.body).toMatchObject({ whtAmount: '90.00', paid: '0.00' });
    const u = await http.put(`/businesses/${b}/invoices/${d.body.id}`).send({
      kind: 'purchase', partnerId: landlord, number: 'Q-11', issueDate: '2026-11-05', withholding: null,
      lines: [{ description: 'Qiraja nëntor', accountId: acc['5300'], quantity: 1, unitPrice: 1000, vatRate: 0 }],
    });
    expect(u.body).toMatchObject({ whtCategory: null, whtRate: null, whtAmount: '0.00' });
    const back = await http.put(`/businesses/${b}/invoices/${d.body.id}`).send({
      kind: 'purchase', partnerId: landlord, number: 'Q-11', issueDate: '2026-11-05', withholding: { category: 'rent' },
      lines: [{ description: 'Qiraja nëntor', accountId: acc['5300'], quantity: 1, unitPrice: 1000, vatRate: 0 }],
    });
    expect(back.body.whtAmount).toBe('90.00');
    inv.nov = (await http.post(`/businesses/${b}/invoices/${d.body.id}/issue`)).body;
    await expect(asApp(`update invoices set wht_rate = 10, wht_amount = 100 where id = $1`, [inv.nov.id])).rejects.toThrow(/nuk (mund të )?ndryshoh/);
    await expect(asApp(`delete from invoice_payments where invoice_id = $1 and withholding`, [inv.nov.id])).rejects.toThrow(/nuk është regjistruar si pagesë/);
    await expect(asApp(`insert into invoice_payments (business_id, invoice_id, withholding, amount, date) values ($1, $2, true, 5, '2026-10-12')`, [b, inv.rent.id]))
      .rejects.toThrow();
  });

  it('nota e furnitorit refuzohet; anulimi heq tatimin dhe e kthen 2330', async () => {
    const note = await http.post(`/businesses/${b}/credit-notes`).send({
      invoiceId: inv.farmer.id, number: 'KN-1', issueDate: '2026-10-25', reason: 'Zbritje', returnGoods: false,
      lines: [{ invoiceLineId: (inv.farmer.lines as { id: string }[])[0].id, quantity: '1', unitAmount: '10' }],
    });
    expect(note.status).toBe(400);
    expect(note.body.message).toContain('tatim të mbajtur në burim');
    // Fatura e paguar me arkë nuk anulohet; ajo pa pagesa po
    expect((await http.post(`/businesses/${b}/invoices/${inv.rent.id}/cancel`).send({})).status).toBe(400);
    const c = await http.post(`/businesses/${b}/invoices/${inv.farmer.id}/cancel`).send({ date: '2026-11-02' });
    expect(c.status).toBe(200);
    expect(c.body).toMatchObject({ status: 'cancelled', payments: [] });
    // 2330: Kr 202,67 gjithsej, Dt 6 nga storno e FB-1
    expect((await tb('2026-11-30'))['2330']).toEqual(['6.00', '202.67']);
  });

  it('deklarata e tetorit: rreshtat, kategoritë, afati 15 nëntor, llogaria 2330, e anuluara më vete', async () => {
    const r = await http.get(`/businesses/${b}/withholding?year=2026&month=10`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      due: '2026-11-15', total: '106.67',
      rows: [
        { number: 'Q-10', partnerName: 'Agim Krasniqi', personalNumber: '1234567890', category: 'rent', categoryLabel: 'Qiraja', base: '1000.00', rate: '9.00', amount: '90.00' },
        { number: 'DS-1', category: 'nonresident', base: '333.33', rate: '5.00', amount: '16.67' },
      ],
      byCategory: [
        { category: 'rent', label: 'Qiraja', count: 1, rates: ['9.00'], base: '1000.00', amount: '90.00' },
        { category: 'nonresident', count: 1, base: '333.33', amount: '16.67' },
      ],
      cancelled: [{ number: 'FB-1', amount: '6.00' }],
      account: { code: '2330', opening: '0.00', credit: '112.67', debit: '0.00', closing: '112.67' },
      missingIds: [{ number: 'DS-1', partnerName: 'Design Studio GmbH' }],
    });
    // Pagesa te ATK nga arka ul 2330
    expect((await http.post(`/businesses/${b}/cash/documents`).send({ cashRegisterId: arka, kind: 'payment', date: '2026-11-14', person: 'ATK', description: 'Tatimi në burim tetor', lines: [{ accountId: acc['2330'], amount: '106.67' }] })).status).toBe(201);
    const nov = (await http.get(`/businesses/${b}/withholding?year=2026&month=11`)).body;
    expect(nov).toMatchObject({ due: '2026-12-15', total: '90.00', account: { opening: '112.67', credit: '90.00', debit: '112.67', closing: '90.00' } });
    const dec = (await http.get(`/businesses/${b}/withholding?year=2026&month=12`)).body;
    expect(dec.due).toBe('2027-01-15');
  });

  it('CSV mujore dhe lista vjetore sipas marrësit', async () => {
    const csv = await http.get(`/businesses/${b}/withholding/period.csv?year=2026&month=10`);
    expect(csv.headers['content-disposition']).toContain('tatimi-ne-burim-2026-10.csv');
    const lines = csv.text.replace('﻿', '').trim().split('\r\n');
    expect(lines[0]).toBe('Nr.;Data;Nr. i faturës;Marrësi i pagesës;Nr. personal;NUI;Kategoria;Baza;Norma %;Tatimi i mbajtur');
    expect(lines[1]).toBe('1;2026-10-05;Q-10;Agim Krasniqi;1234567890;;Qiraja;1000,00;9,00;90,00');
    expect(lines.at(-1)).toBe(';;;Gjithsej;;;;1333,33;;106,67');

    const a = (await http.get(`/businesses/${b}/withholding/annual?year=2026`)).body;
    expect(a).toMatchObject({ due: '2027-01-31', total: '196.67', base: '2333.33' });
    expect(a.payees).toMatchObject([
      { partnerName: 'Agim Krasniqi', label: 'Qiraja', count: 2, base: '2000.00', amount: '180.00' },
      { partnerName: 'Design Studio GmbH', label: 'Pagesa te jorezidentët', count: 1, amount: '16.67' },
    ]);
    expect(a.payees[0].months.slice(9, 11)).toEqual(['90.00', '90.00']);
    expect(a.months[9]).toBe('106.67');
    const acsv = await http.get(`/businesses/${b}/withholding/annual.csv?year=2026`);
    expect(acsv.text).toContain('Agim Krasniqi;1234567890;;Qiraja;2;2000,00;180,00;');
  });

  it('fermeri B.I. · këste me arkë e bankë, pa dublikim, sipas muajit të pagesës', async () => {
    const root = '/businesses/' + b;
    const supplier = (await http.post(root + '/partners').send({
      name: 'Fermer Test', isSupplier: true, farmerType: 'individual', personalNumber: '1000005678',
    })).body;
    const bill = await purchase(supplier.id, 'FER-02', '2026-10-19', '200', '5900');
    const balance = async () => (await http.get(root + '/invoices/' + bill.id)).body.remaining;
    const wr = async (month: number) => (await http.get(root + '/withholding?year=2026&month=' + month)).body;
    expect(await balance()).toBe('200.00');
    expect((await wr(10)).total).toBe('106.67');
    const installment = { invoiceId: bill.id, amount: '97', farmerGross: '100' };
    const cash = (allocations: object[]) => http.post(root + '/cash/documents').send({
      cashRegisterId: arka, kind: 'payment', date: '2026-11-23', description: 'Kësti i parë',
      farmerRequestId: 'aa9fabb3-0508-41cb-b0cd-887bb1010ec8', allocations,
    });
    expect((await cash([{ invoiceId: bill.id, amount: '97' }])).status).toBe(400);
    expect((await cash([{ ...installment, amount: '98' }])).status).toBe(400);
    expect((await cash([installment, installment])).status).toBe(400);
    const receipt = await cash([installment]);
    expect(receipt.body.message ?? receipt.status).toBe(201);
    expect(receipt.body.amount).toBe('97.00');
    expect((await cash([installment])).status).toBe(400);
    expect(await balance()).toBe('100.00');
    expect(await wr(11)).toMatchObject({ total: '93.00', account: { credit: '93.00' } });
    const bank = (await http.post(root + '/bank/accounts').send({ name: 'Banka Test' })).body;
    const imported = await http.post(root + '/bank/accounts/' + bank.id + '/import').send({
      format: 'csv', fileName: 'dhjetor.csv', hasHeader: true, dateFormat: 'DD.MM.YYYY', decimal: ',',
      content: 'Data;Përshkrimi;Pala;Referenca;Debi;Kredi\n02.12.2026;FER-02;Fermer Test;K2;97,00;',
      mapping: { date: 0, description: [1], counterparty: 2, reference: 3, debit: 4, credit: 5 },
    });
    expect(imported.status).toBe(201);
    const [tx] = (await http.get(root + '/bank/transactions?bankAccountId=' + bank.id)).body;
    const path = root + '/bank/transactions/' + tx.id;
    const match = () => http.post(path + '/match').send({ allocations: [installment] });
    expect((await match()).status).toBe(200);
    expect((await match()).status).toBe(400);
    expect(await balance()).toBe('0.00');
    expect(await wr(12)).toMatchObject({ total: '3.00', account: { credit: '3.00' },
      rows: [{ number: 'FER-02', date: '2026-12-02', base: '100.00', amount: '3.00' }] });
    expect((await http.post(path + '/unmatch').send({})).status).toBe(200);
    expect((await wr(12)).total).toBe('0.00');
    expect(await balance()).toBe('100.00');
    const cancel = root + '/cash/documents/' + receipt.body.id + '/cancel';
    expect((await http.post(cancel).send({ date: '2026-12-03' })).status).toBe(400);
    expect((await http.post(cancel).send({})).status).toBe(200);
    expect((await wr(11)).total).toBe('90.00');
    expect(await balance()).toBe('200.00');
  });

  it('paneli tregon afatin e tatimit në burim', async () => {
    const d = (await http.get(`/businesses/${b}/dashboard?date=2026-11-10`)).body;
    expect(d.deadlines).toContainEqual(expect.objectContaining({ key: 'withholding', due: '2026-11-15', amount: '106.67', daysLeft: 5, done: false, href: 'withholding?year=2026&month=10' }));
  });
});
