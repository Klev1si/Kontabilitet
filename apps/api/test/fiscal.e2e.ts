import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodePosCoupon, CouponType } from '../src/fiscal/atk/protobuf';
import { FiscalService } from '../src/fiscal/fiscal.service';
import { buildControlReport, localDate } from '../src/fiscal/control-report';
import { onboardMockDevice } from './fiscal-helper';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';
process.env.FISCAL_PROVIDER ??= 'mock';

let app: INestApplication;

describe('SEF: kuponët fiskalë drejt ATK-së', () => {
  let http: ReturnType<typeof request.agent>;
  let biz: string;
  let acc: Record<string, string>;
  let consumer: string;
  let company: string;
  let firmId: string;
  const base = () => `/businesses/${biz}`;
  const sale = (partnerId: string, description = 'Mall', extra: Record<string, unknown> = {}) =>
    http.post(`${base()}/invoices`).send({
      kind: 'sale', partnerId, issueDate: '2026-12-01', issue: true, paymentMethod: 'card', ...extra,
      lines: [{ description, quantity: '2', unitPrice: '10', vatRate: '18', accountId: acc['4100'] }],
    });

  beforeAll(async () => {
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'SEF Test', fullName: 'Operatori Test', email: 'sef@test.ks', password: 'fjalekalim-i-gjate' });
    const b = await http.post('/businesses').send({ firmId: reg.body.firmId, name: 'Dyqani SEF', categoryKey: 'retail', nui: '811999001', vatRegistered: true });
    biz = b.body.id;
    firmId = reg.body.firmId;
    acc = Object.fromEntries((await http.get(`${base()}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    consumer = (await http.post(`${base()}/partners`).send({ kind: 'customer', name: 'Konsumatori' })).body.id;
    company = (await http.post(`${base()}/partners`).send({ kind: 'customer', name: 'Biznesi Blerës', nui: '810999002' })).body.id;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('pa pajisje të regjistruar fatura mbetet "Në pritje" dhe nuk ka kupon', async () => {
    const r = await sale(consumer);
    expect(r.body).toMatchObject({ status: 'issued', fiscalStatus: 'pending', coupons: [] });
    const f = await http.post(`${base()}/invoices/${r.body.id}/fiscalize`);
    expect(f.status).toBe(400);
    expect(f.body.message).toContain('pajisjen fiskale');
  });

  it('regjistrimi i pajisjes: çelësi ruhet i enkriptuar dhe nuk kthehet nga API', async () => {
    const d = await onboardMockDevice(http, biz);
    expect(d).not.toHaveProperty('privateKeyEnc');
    expect(d.publicKeyPem).toContain('PUBLIC KEY');
    const db = new Client({ connectionString: 'postgres://kontabilist:kontabilist@localhost:5432/kontabilist_test' });
    await db.connect();
    const { rows } = await db.query('select private_key_enc from fiscal_devices where business_id = $1', [biz]);
    await db.end();
    expect(rows[0].private_key_enc).toMatch(/^v1:/);
    expect(rows[0].private_key_enc).not.toContain('PRIVATE');
  });

  it('fatura në pritje fiskalizohet pas regjistrimit të pajisjes', async () => {
    const list = await http.get(`${base()}/invoices?kind=sale`);
    const pending = list.body.find((i: { fiscalStatus: string }) => i.fiscalStatus === 'pending');
    const f = await http.post(`${base()}/invoices/${pending.id}/fiscalize`);
    expect(f.body).toMatchObject({ fiscalStatus: 'fiscalized' });
    expect(f.body.coupons[0]).toMatchObject({ couponNo: 1, type: 'sale', status: 'sent' });
  });

  it('shitja te biznesi (blerës me NUI) bëhet me faturë tatimore, pa kupon', async () => {
    const r = await sale(company);
    expect(r.body).toMatchObject({ status: 'issued', fiscalStatus: 'not_required', coupons: [] });
  });

  it('kuponi i shitjes përmban të dhënat e faturës në njësitë e ATK-së', async () => {
    const r = await sale(consumer, 'Artikull');
    expect(r.body.fiscalStatus).toBe('fiscalized');
    const db = new Client({ connectionString: 'postgres://kontabilist:kontabilist@localhost:5432/kontabilist_test' });
    await db.connect();
    const { rows } = await db.query('select details from fiscal_coupons where invoice_id = $1', [r.body.id]);
    await db.end();
    const c = decodePosCoupon(Buffer.from(rows[0].details, 'base64'));
    expect(c).toMatchObject({
      BusinessId: 811999001n, CouponId: 2n, BranchId: 1n, PosId: 1n, ApplicationId: 1234n, Type: CouponType.Sale,
      Total: 2360n, TotalNoTax: 2000n, TotalTax: 360n, OperatorId: 'Operatori Test', Location: 'Prishtinë',
    });
    expect(c.Items[0]).toMatchObject({ Name: 'Artikull', Price: 118000n, Quantity: 2, Total: 236000n, TaxRate: 'E' });
    expect(c.Payments).toEqual([{ Type: 2, Amount: 2360n }]);
    expect(c.TaxGroups).toEqual([{ TaxRate: 'E', TotalForTax: 2000n, TotalTax: 360n }]);
  });

  it('anulimi i faturës së fiskalizuar krijon kupon anulimi që i referohet shitjes', async () => {
    const r = await sale(consumer, 'Për anulim');
    const saleNo = r.body.coupons[0].couponNo;
    const c = await http.post(`${base()}/invoices/${r.body.id}/cancel`).send({ reason: 'Klienti hoqi dorë' });
    expect(c.status).toBe(200);
    expect(c.body.status).toBe('cancelled');
    const cancel = c.body.coupons.find((x: { type: string }) => x.type === 'cancel');
    expect(cancel).toMatchObject({ referenceCouponNo: saleNo, status: 'sent', reason: 'Klienti hoqi dorë' });
  });

  it('fatura kreditore krijon kupon kthimi me referencë te kuponi origjinal', async () => {
    const r = await sale(consumer, 'Për kthim');
    const cn = await http.post(`${base()}/invoices`).send({
      kind: 'sale', creditNoteOf: r.body.id, partnerId: consumer, issueDate: '2026-12-02', issue: true,
      lines: [{ description: 'Kthim', quantity: '1', unitPrice: '10', vatRate: '18', accountId: acc['4100'] }],
    });
    expect(cn.status).toBe(201);
    expect(cn.body).toMatchObject({ isCreditNote: true, fiscalStatus: 'fiscalized' });
    expect(cn.body.coupons[0]).toMatchObject({ type: 'return', referenceCouponNo: r.body.coupons[0].couponNo, status: 'sent' });
  });

  it('pa lidhje me ATK-në: kuponi lëshohet me QR, ruhet në pritje dhe dërgohet automatikisht më vonë', async () => {
    const r = await sale(consumer, 'Pa lidhje [atk-offline]');
    expect(r.body).toMatchObject({ status: 'issued', fiscalStatus: 'pending' });
    expect(r.body.coupons[0]).toMatchObject({ status: 'pending' });
    expect(r.body.coupons[0].qrCode).toContain('|');
    expect(r.body.fiscalError).toContain('pa lidhje');
    const events = await http.get(`${base()}/fiscal/events`);
    expect(events.body.some((e: { kind: string }) => e.kind === 'send_failed')).toBe(true);

    // Lidhja kthehet: simulojmë që ATK pranon (hiqet shënjuesi te transporti) dhe afati i ridërgimit ka kaluar.
    const db = new Client({ connectionString: 'postgres://kontabilist:kontabilist@localhost:5432/kontabilist_test' });
    await db.connect();
    await db.query(`update fiscal_coupons set next_attempt_at = now() - interval '1 minute' where invoice_id = $1`, [r.body.id]);
    await db.end();
    const svc = app.get(FiscalService);
    const transport = (svc as unknown as { transport: { submitPosCoupon: (...a: unknown[]) => Promise<unknown> } }).transport;
    const original = transport.submitPosCoupon.bind(transport);
    transport.submitPosCoupon = async () => ({ ok: true, transactionNo: '777001' });
    try {
      expect(await svc.retryDue()).toBeGreaterThanOrEqual(1);
    } finally {
      transport.submitPosCoupon = original;
    }
    const after = await http.get(`${base()}/invoices/${r.body.id}`);
    expect(after.body).toMatchObject({ fiscalStatus: 'fiscalized', fiscalReference: '777001' });
    expect(after.body.coupons[0]).toMatchObject({ status: 'sent', transactionNo: '777001' });
    const ev = await http.get(`${base()}/fiscal/events`);
    expect(ev.body.some((e: { kind: string }) => e.kind === 'connection_restored')).toBe(true);
  });

  it('kuponi nuk ndryshohet dhe nuk fshihet (WORM), numrat janë pa boshllëqe', async () => {
    const db = new Client({ connectionString: 'postgres://kontabilist:kontabilist@localhost:5432/kontabilist_test' });
    await db.connect();
    try {
      await expect(db.query(`update fiscal_coupons set details = 'x' where business_id = $1`, [biz])).rejects.toThrow(/nuk ndryshohet/);
      await expect(db.query(`delete from fiscal_coupons where business_id = $1`, [biz])).rejects.toThrow(/nuk fshihet/);
      await expect(db.query(`update fiscal_coupons set status = 'pending' where business_id = $1 and status = 'sent'`, [biz])).rejects.toThrow(/nuk ndryshon gjendje/);
      await expect(db.query(`delete from fiscal_events where business_id = $1`, [biz])).rejects.toThrow(/nuk fshihen/);
      const { rows } = await db.query('select coupon_no from fiscal_coupons where business_id = $1 order by coupon_no', [biz]);
      expect(rows.map((x) => x.coupon_no)).toEqual(rows.map((_, i) => i + 1));
    } finally {
      await db.end();
    }
    const list = await http.get(`${base()}/fiscal/coupons`);
    expect(list.body[0]).not.toHaveProperty('details');
  });

  it('identiteti i pajisjes me kuponë nuk ndryshohet', async () => {
    const r = await http.put(`${base()}/fiscal/device`).send({
      env: 'test', fiscalizationNo: 'FN-TEST-1', branchId: '1', posId: '9', applicationId: '1234', location: 'Prishtinë',
    });
    expect(r.status).toBe(400);
  });
  it('biznesi i një kategorie pa detyrim fiskalizimi lëshon kupon kur ka pajisje të regjistruar', async () => {
    const b = await http.post('/businesses').send({ firmId, name: 'Prodhuesi SEF', categoryKey: 'manufacturing', nui: '811999003', vatRegistered: false });
    const id = b.body.id;
    const a = Object.fromEntries((await http.get(`/businesses/${id}/accounts`)).body.map((x: { code: string; id: string }) => [x.code, x.id]));
    const p = (await http.post(`/businesses/${id}/partners`).send({ kind: 'customer', name: 'Filan' })).body.id;
    const inv = () => http.post(`/businesses/${id}/invoices`).send({
      kind: 'sale', partnerId: p, issueDate: '2026-12-01', issue: true, paymentMethod: 'cash',
      lines: [{ description: 'Produkt', quantity: '1', unitPrice: '5', vatRate: '0', accountId: a['4100'] }],
    });
    expect((await inv()).body.fiscalStatus).toBe('not_required');
    await onboardMockDevice(http, id);
    const r = await inv();
    expect(r.body.fiscalStatus).toBe('fiscalized');
    expect(r.body.coupons[0]).toMatchObject({ type: 'sale', status: 'sent' });
  });
  it('printimi i dytë i kuponit del si kopje', async () => {
    const r = await sale(consumer, 'Për printim');
    const id = r.body.coupons[0].id;
    expect(r.body.coupons[0].printCount).toBe(0);
    expect((await http.post(`${base()}/fiscal/coupons/${id}/prints`)).body).toEqual({ printNo: 1, copy: false });
    expect((await http.post(`${base()}/fiscal/coupons/${id}/prints`)).body).toEqual({ printNo: 2, copy: true });
    const inv = await http.get(`${base()}/invoices/${r.body.id}`);
    expect(inv.body.coupons[0].printCount).toBe(2);
  });
  it('raporti i kontrollit përmbledh kuponët dhe kontrollon nënshkrimet dhe numrat', async () => {
    const today = localDate(new Date());
    const r = await http.get(`${base()}/fiscal/reports/control?from=2026-01-01&to=${today}`);
    expect(r.status).toBe(200);
    const rep = r.body;
    const list = (await http.get(`${base()}/fiscal/coupons`)).body as { type: string }[];
    expect(rep.coupons.count).toBe(list.length);
    expect(rep.byType.sale.count).toBe(list.filter((c) => c.type === 'sale').length);
    expect(rep.byType.cancel.count).toBeGreaterThan(0);
    expect(rep.byType.return.count).toBeGreaterThan(0);
    expect(rep.integrity).toMatchObject({ ok: true, gaps: [], invalidSignatures: [] });
    expect(rep.integrity.checked).toBe(list.length);
    const daysNet = rep.days.reduce((a: number, d: { net: number }) => a + d.net, 0);
    expect(Math.round(daysNet * 100)).toBe(Math.round(rep.net.total * 100));
    const rateTotal = rep.byTaxRate.reduce((a: number, t: { base: number; tax: number }) => a + t.base + t.tax, 0);
    expect(Math.round(rateTotal * 100)).toBe(Math.round(rep.net.total * 100));
    expect((await http.get(`${base()}/fiscal/reports/control?from=2020-01-01&to=2020-01-02`)).body.coupons.count).toBe(0);
    expect((await http.get(`${base()}/fiscal/reports/control?from=2026-12-02&to=2026-12-01`)).status).toBe(400);

    const csv = await http.get(`${base()}/fiscal/reports/control.csv?from=2026-01-01&to=${today}`);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('Raporti i kontrollit SEF;Dyqani SEF');

    // Një nënshkrim i ndryshuar zbulohet nga raporti.
    const db = new Client({ connectionString: 'postgres://kontabilist:kontabilist@localhost:5432/kontabilist_test' });
    await db.connect();
    const { rows } = await db.query('select coupon_no as "couponNo", type, status, env, issued_at as "issuedAt", details, signature from fiscal_coupons where business_id = $1 order by coupon_no', [biz]);
    const { rows: [dev] } = await db.query('select public_key_pem from fiscal_devices where business_id = $1', [biz]);
    await db.end();
    rows[0].signature = rows[1].signature;
    const bad = buildControlReport(rows, { from: '2026-01-01', to: today, allNumbers: rows.slice(1).map((x) => x.couponNo), publicKeyPem: dev.public_key_pem });
    expect(bad.integrity).toMatchObject({ ok: false, invalidSignatures: [rows[0].couponNo], gaps: [1] });
  });
  it('kuponi nga blloku letër regjistrohet me kohën e shitjes dhe nuk përsëritet', async () => {
    const soldAt = new Date(Date.now() - 3 * 24 * 3600_000);
    soldAt.setMilliseconds(0);
    const paperCoupon = { number: 'BL-000123', soldAt: soldAt.toISOString() };
    const r = await sale(consumer, 'Nga blloku', { paperCoupon, paymentMethod: 'cash' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ fiscalStatus: 'fiscalized', paperCouponNo: 'BL-000123' });
    expect(new Date(r.body.paperSoldAt).getTime()).toBe(soldAt.getTime());
    expect(r.body.coupons[0]).toMatchObject({ type: 'sale', reason: 'Nga blloku letër, kuponi nr. BL-000123' });
    expect(new Date(r.body.coupons[0].issuedAt).getTime()).toBe(soldAt.getTime());
    const db = new Client({ connectionString: 'postgres://kontabilist:kontabilist@localhost:5432/kontabilist_test' });
    await db.connect();
    const { rows } = await db.query('select details from fiscal_coupons where invoice_id = $1', [r.body.id]);
    await expect(db.query(`update invoices set paper_coupon_no = 'X' where id = $1`, [r.body.id])).rejects.toThrow(/nuk mund të ndryshohet/);
    await db.end();
    expect(decodePosCoupon(Buffer.from(rows[0].details, 'base64')).Time).toBe(BigInt(soldAt.getTime() / 1000));

    expect((await sale(consumer, 'Përsëri', { paperCoupon })).status).toBe(409);
    expect((await sale(company, 'Biznes', { paperCoupon: { number: 'BL-000124', soldAt: soldAt.toISOString() } })).status).toBe(400);
    const future = new Date(Date.now() + 3600_000).toISOString();
    expect((await sale(consumer, 'E ardhme', { paperCoupon: { number: 'BL-000125', soldAt: future } })).status).toBe(400);
  });
});
