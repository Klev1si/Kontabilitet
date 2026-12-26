import 'reflect-metadata';
import * as x509 from '@peculiar/x509';
import type { INestApplication } from '@nestjs/common';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { webcrypto } from 'node:crypto';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PosCouponMsg, verifyBase64 } from '../src/fiscal/atk-protocol';
import { FiscalService, kosovoDate } from '../src/fiscal/fiscal.service';
import { inspectCertificate } from '../src/fiscal/pos-certificate';

let app: INestApplication;

/** ATK e rreme: kontrollon CSR-në, dekodon kuponët dhe verifikon nënshkrimet me çelësin e CSR-së. */
const atk = {
  mode: 'up' as 'up' | 'down' | 'reject',
  csrSubjects: [] as string[],
  keys: new Map<string, string>(), // "branch/pos" → çelësi publik PEM
  received: [] as Record<string, unknown>[],
  verifyBodies: [] as Record<string, unknown>[],
};
let server: Server;

async function handle(path: string, body: Record<string, unknown>): Promise<[number, object]> {
  if (path.startsWith('/ca/verify/')) {
    atk.verifyBodies.push({ nui: path.split('/').pop(), ...body });
    if (body.fiscalization_no === 'GABIM') return [400, { error: 'fiscalization number not found' }];
    return [200, { business_name: 'MARKET DARDANIA SHPK', verification_code: 'VC-778899' }];
  }
  if (path === '/ca/signcsr') {
    x509.cryptoProvider.set(webcrypto as unknown as Crypto);
    const csr = new x509.Pkcs10CertificateRequest(String(body.csr));
    if (!(await csr.verify()) || body.verification_code !== 'VC-778899') return [400, { error: 'invalid csr' }];
    atk.csrSubjects.push(csr.subject);
    const spki = Buffer.from(csr.publicKey.rawData).toString('base64').match(/.{1,64}/g)!.join('\n');
    atk.keys.set(`${body.branch_id}/${body.pos_id}`, `-----BEGIN PUBLIC KEY-----\n${spki}\n-----END PUBLIC KEY-----\n`);
    if (body.pos_id === 99) return [200, { signed_certificate: 'invalid' }];
    const ca = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const cert = await x509.X509CertificateGenerator.create({
      issuer: 'CN=Test', subject: csr.subject, publicKey: csr.publicKey, signingKey: ca.privateKey as CryptoKey,
      notBefore: new Date(Date.now() - 60000), notAfter: new Date(Date.now() + 60 * 86400000),
    });
    return [200, { signed_certificate: cert.toString('pem') }];
  }
  if (path === '/pos/coupon') {
    if (atk.mode === 'down') return [503, { error: 'service unavailable' }];
    const c = PosCouponMsg.toObject(PosCouponMsg.decode(Buffer.from(String(body.details), 'base64')), { longs: String, enums: Number });
    const key = atk.keys.get(`${c.BranchId}/${c.PosId}`);
    if (atk.mode === 'reject' || !key || !verifyBase64(String(body.details), String(body.signature), key)) {
      return [400, { error: "details and signature don't match" }];
    }
    atk.received.push(c);
    return [200, { message: 'OK', transaction_id: 1000 + atk.received.length }];
  }
  return [404, { error: 'not found' }];
}

describe('Fiskalizimi: pajisjet, kuponët, ATK, libri dhe TVSH', () => {
  let http: ReturnType<typeof request.agent>;
  let b: string;
  let acc: Record<string, string>;
  let arka: string;
  let simDevice: string;
  let testDevice: string;
  const c: Record<string, string> = {};
  const today = kosovoDate(new Date());

  const tb = async () => {
    const r = await http.get(`/businesses/${b}/reports/trial-balance?to=${today}`);
    return Object.fromEntries(r.body.lines.map((l: { code: string; debit: string; credit: string }) => [l.code, [l.debit, l.credit]]));
  };
  const coupon = (deviceId: string, items: object[], payments: object[]) =>
    http.post(`/businesses/${b}/fiscal/coupons`).send({ deviceId, items, payments });

  beforeAll(async () => {
    server = createServer((req, res) => {
      let data = '';
      req.on('data', (d) => (data += d));
      req.on('end', async () => {
        const [status, body] = await handle(req.url ?? '', data ? JSON.parse(data) : {});
        res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    process.env.FISCAL_ATK_TEST_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'Zyra Fiskal', fullName: 'Arta Krasniqi', email: 'fiskal@test.ks', password: 'fjalekalim-i-gjate' });
    b = (await http.post('/businesses').send({ firmId: reg.body.firmId, name: 'Market Dardania', nui: '811223344', categoryKey: 'retail', vatRegistered: true })).body.id;
    acc = Object.fromEntries((await http.get(`/businesses/${b}/accounts`)).body.map((a: { code: string; id: string }) => [a.code, a.id]));
    arka = (await http.post(`/businesses/${b}/cash/registers`).send({ name: 'Arka e dyqanit' })).body.id;
  });

  afterAll(async () => {
    await app?.close();
    server?.close();
  });

  it('fillon në simulim; pajisja merr çelës pa certifikatë', async () => {
    const settings = (await http.get(`/businesses/${b}/fiscal/settings`)).body;
    expect(settings).toMatchObject({ environment: 'simulation', fiscalizationNo: null, applicationId: null, keyStore: 'local' });
    expect(settings.catalog.units).toHaveLength(31);
    expect(settings.catalog.categories).toHaveLength(53);
    const r = await http.post(`/businesses/${b}/fiscal/devices`).send({ name: 'Arka 1', branchId: 1, posId: 1, location: 'Prishtinë', cashRegisterId: arka, revenueAccountId: acc['4100'] });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ environment: 'simulation', hasCertificate: false, keyStore: 'local' });
    expect((await http.get(`/businesses/${b}/fiscal/devices`)).body[0]).not.toHaveProperty('keyRef');
    simDevice = r.body.id;
    const dup = await http.post(`/businesses/${b}/fiscal/devices`).send({ name: 'Arka 1b', branchId: 1, posId: 1, location: 'Prishtinë', cashRegisterId: arka, revenueAccountId: acc['4100'] });
    expect(dup.body.message).toContain('Ka tashmë një POS aktiv');
    const bad = await http.post(`/businesses/${b}/fiscal/devices`).send({ name: 'Arka 2', branchId: 1, posId: 2, location: 'Prishtinë', cashRegisterId: arka, revenueAccountId: acc['5900'] });
    expect(bad.body.message).toContain('llogari analitike e të hyrave');
  });

  it('kuponi: TVSH nga çmimet me TVSH, pagesa me para dhe kartelë, regjistrimi kontabël, QR', async () => {
    const r = await coupon(simDevice, [
      { name: 'Ujë Rugova 0.5l', categoryId: 45, quantity: '2', unitPrice: '1,50', tax: '8' },
      { name: 'Sendviç', quantity: 1, unitPrice: '4.50', tax: '18' },
    ], [{ kind: 'cash', amount: '5' }, { kind: 'card', amount: '2.50' }]);
    expect(r.status).toBe(201);
    c.a = r.body.id;
    const byBranch=await http.get(`/businesses/${b}/finance?year=${today.slice(0,4)}&month=${today.slice(5,7)}`).expect(200);
    expect(byBranch.body.branches[0]).toMatchObject({id:'1',revenue:'6.59',count:1});
    expect(r.body).toMatchObject({ dailyNo: 1, printed: false, issuedOffline: false,
      operatorCode: expect.stringMatching(/^[A-F0-9]{12}$/), receiptHeader: { name: expect.any(String) } });
    expect(r.body).toMatchObject({
      couponNo: 1, type: 'sale', environment: 'simulation', status: 'sent', transactionNo: 'SIM-1', date: today, operator: 'Arta Krasniqi',
      total: '7.50', totalTax: '0.91', totalNoTax: '6.59',
      taxGroups: [
        { tax: '8', letter: 'D', gross: '3.00', net: '2.78', vat: '0.22' },
        { tax: '18', letter: 'E', gross: '4.50', net: '3.81', vat: '0.69' },
      ],
      items: [expect.objectContaining({ name: 'Ujë Rugova 0.5l', quantity: '2.000', unitPrice: '1.5000', total: '3.00', tax: '8' }), expect.anything()],
    });
    const control = await http.get(`/businesses/${b}/fiscal/reports/control?from=${today}&to=${today}`).expect(200);
    expect(control.body.transactions).toEqual([{number:String(r.body.couponNo),transaction:'SIM-'+r.body.couponNo,cents:'750',status:'sent'}]);
    expect(control.body).toMatchObject({ net: { total: 7.5, tax: 0.91 }, integrity: { checked: 1, ok: true } });
    const audit = await http.get(`/businesses/${b}/audit-log/verify`).expect(200);
    expect(audit.body.ok).toBe(true);
    const print = () => http.post(`/businesses/${b}/fiscal/coupons/${r.body.id}/prints`).expect(201);
    expect((await Promise.all([print(), print()])).map(p => p.body.kind).sort()).toEqual(['copy', 'original']);
    expect((await http.get(`/businesses/${b}/fiscal/coupons/${r.body.id}`)).body.printed).toBe(true);
    const after = await http.get(`/businesses/${b}/audit-log/verify`).expect(200);
    expect(after.body).toMatchObject({ ok: true, checked: audit.body.checked + 2 });
    expect(audit.body.checked).toBeGreaterThan(0);
    expect(r.body.verificationNo).toMatch(/^\d{16}$/);
    expect(r.body.qrCode).toMatch(/^[A-Za-z0-9+/=]+\|[A-Za-z0-9+/=]+$/);
    expect(r.body).not.toHaveProperty('detailsB64');
    const t = await tb();
    expect(t['1100']).toEqual(['5.00', '0.00']);
    expect(t['1260']).toEqual(['2.50', '0.00']);
    expect(t['4100']).toEqual(['0.00', '6.59']);
    expect(t['2200']).toEqual(['0.00', '0.91']);
  });

  it('refuzon: pagesat ≠ totali, artikull pa vlerë', async () => {
    const r = await coupon(simDevice, [{ name: 'Kafe', quantity: 1, unitPrice: '1', tax: '18' }], [{ kind: 'cash', amount: '2' }]);
    expect(r.status).toBe(400);
    expect(r.body.message).toContain('Pagesat (2.00) duhet të jenë sa totali i kuponit (1.00)');
    expect((await coupon(simDevice, [{ name: 'Falas', quantity: 1, unitPrice: '0', tax: '18' }], [{ kind: 'cash', amount: '0.01' }])).body.message).toContain('vlerë zero');
  });

  it('X ndan kartelën nga paratë fizike dhe Z mbyllet vetëm një herë edhe me kërkesa paralele', async () => {
    const path = `/businesses/${b}/fiscal/internal`;
    const filter = { date: today, environment: 'simulation', registerId: arka };
    const { x, z } = (await http.get(path).query(filter).expect(200)).body;
    expect(z).toBeNull();
    expect(x).toMatchObject({ total: '7.50', count: 1, pending: 0, rejected: 0 });
    expect(x.parts[1].lines).toContainEqual(['Kartelë', '2,50 €']);
    expect(x.parts[2].lines).toContainEqual(['Gjendja e pritshme', '5,00 €']);
    const payload = { ...filter, confirm: true, revision: x.revision };
    await http.post(path + '/close').send({ ...payload, confirm: false }).expect(400);
    await http.post(path + '/close').send({ ...payload, revision: 'a'.repeat(64) }).expect(409);
    const pair = await Promise.all([1,2].map(() => http.post(path + '/close').send(payload)));
    expect(pair.map(r => r.status).sort()).toEqual([201,409]);
    expect(pair.find(r => r.status === 201)!.body.z).toMatchObject({ number: 1, total: '7.50' });
    await http.get(path + '/pdf').query({ ...filter, kind:'Z', revision:x.revision }).expect(200).expect('Content-Type', /pdf/);
    await http.get(path).query({ ...filter, date: '2099-01-01' }).expect(400);
  });

  it('anulimi: kupon Cancel me referencë, storno; jo dy herë, jo nga Regjistrimet', async () => {
    for (const reason of ['', '   ', 'x'.repeat(241)]) {
      await http.post(`/businesses/${b}/fiscal/coupons/${c.a}/cancel`).send({ reason }).expect(400);
    }
    const r = await http.post(`/businesses/${b}/fiscal/coupons/${c.a}/cancel`).send({ reason: 'Gabim në shitje' });
    expect(r.status).toBe(201);
    const branches=await http.get(`/businesses/${b}/finance?year=${today.slice(0,4)}&month=${today.slice(5,7)}`).expect(200);
    expect(branches.body.branches[0].revenue).toBe('0.00');
    expect(r.body).toMatchObject({ couponNo: 2, dailyNo: 2, cancellationReason: 'Gabim në shitje', type: 'cancel', total: '7.50', status: 'sent', related: { couponNo: 1, type: 'sale' } });
    expect(r.body.items.map((i: { categoryId: number }) => i.categoryId)).toEqual([45, 1]);
    expect((await tb())['1100']).toEqual(['5.00', '5.00']);
    expect((await http.post(`/businesses/${b}/fiscal/coupons/${c.a}/cancel`).send({ reason: 'Gabim në shitje' })).body.message).toContain('anuluar tashmë');
    const sale = (await http.get(`/businesses/${b}/fiscal/coupons/${c.a}`)).body;
    expect(sale.related).toMatchObject({ couponNo: 2, type: 'cancel' });
    const entries = (await http.get(`/businesses/${b}/journal`)).body as { id: string; source: string }[];
    const fiscalEntry = entries.find((e) => e.source === 'fiscal')!;
    expect((await http.post(`/businesses/${b}/journal/${fiscalEntry.id}/reverse`).send({})).body.message).toContain('Fiskalizimi');
  });

  it('libri i shitjeve: një rresht ditor për kuponët; TVSH përputhet me librin kryesor; raporti ditor', async () => {
    c.b = (await coupon(simDevice, [{ name: 'Pije energjike', quantity: '4', unitPrice: '2.50', tax: '18' }], [{ kind: 'cash', amount: '10' }])).body.id;
    const [y, m] = today.split('-').map(Number);
    const vat = (await http.get(`/businesses/${b}/vat?year=${y}&month=${m}`)).body;
    const row = vat.sales.rows.find((x: { documentType: string }) => x.documentType === 'fiscal');
    expect(row).toMatchObject({ number: 'Kuponë fiskalë (3)', partnerName: 'Konsumatorë finalë', net18: '8.47', vat18: '1.53', net8: '0.00', vat8: '0.00', total: '10.00' });
    expect(vat.ledgerCheck.ok).toBe(true);

    const d = (await http.get(`/businesses/${b}/fiscal/daily?date=${today}`)).body;
    expect(d.totals).toMatchObject({ sales: 2, cancels: 1, total: '10.00', firstNo: 1, lastNo: 3, pending: 0 });
    expect(d.totals.byPayment).toEqual(expect.arrayContaining([{ kind: 'cash', amount: '10.00' }, { kind: 'card', amount: '0.00' }]));
    const reports = (await http.get(`/businesses/${b}/fiscal/internal`).query({ date: today, environment: 'simulation', registerId: arka }).expect(200)).body;
    expect(reports.x.total).toBe('10.00');
    expect(reports.z.total).toBe('7.50');
    expect(reports.x.revision).not.toBe(reports.z.revision);
    expect(d.totals.byTax).toEqual(expect.arrayContaining([{ tax: '18', gross: '10.00', net: '8.47', vat: '1.53' }]));
  });

  it('mjedisi test: regjistrimi i POS-it te ATK me numrin e fiskalizimit, CSR dhe certifikatë', async () => {
    expect((await http.put(`/businesses/${b}/fiscal/settings`).send({ environment: 'test', fiscalizationNo: 'GABIM', applicationId: '4321' })).status).toBe(200);
    const fail = await http.post(`/businesses/${b}/fiscal/devices`).send({ name: 'Arka test', branchId: 2, posId: 7, location: 'Prizren', cashRegisterId: arka, revenueAccountId: acc['4100'] });
    expect(fail.body.message).toBe('Regjistrimi i POS-it te ATK dështoi: ATK: /ca/verify: fiscalization number not found');

    await http.put(`/businesses/${b}/fiscal/settings`).send({ environment: 'test', fiscalizationNo: 'FN-2026-55', applicationId: 4321 });
    const r = await http.post(`/businesses/${b}/fiscal/devices`).send({ name: 'Arka test', branchId: 2, posId: 7, location: 'Prizren', cashRegisterId: arka, revenueAccountId: acc['4100'] });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ environment: 'test', hasCertificate: true });
    testDevice = r.body.id;
    expect(atk.verifyBodies.at(-1)).toEqual({ nui: '811223344', fiscalization_no: 'FN-2026-55', pos_id: 7, branch_id: 2, application_id: 4321 });
    expect(atk.csrSubjects).toEqual(['C=RKS, O=811223344, OU=7, L=2, CN=MARKET DARDANIA SHPK']);

    // Pajisja e simulimit nuk lëshon më kur mjedisi është test
    const old = await coupon(simDevice, [{ name: 'Kafe', quantity: 1, unitPrice: '1', tax: '18' }], [{ kind: 'cash', amount: '1' }]);
    expect(old.body.message).toContain('mjedisin "simulation"');
  });

  it('kontrollon afatin dhe çelësin e certifikatës pa ekspozuar PEM', async () => {
    const devices = (await http.get(`/businesses/${b}/fiscal/devices`).expect(200)).body;
    expect(devices).toContainEqual(expect.objectContaining({ id: testDevice,
      certificate: expect.objectContaining({ status: 'valid', blocked: false }) }));
    expect(JSON.stringify(devices)).not.toMatch(/KeyPem|certificatePem|privateKeyEnc|BEGIN CERTIFICATE/);
    const rejected = await http.post(`/businesses/${b}/fiscal/devices`).send({ name: 'Provë', branchId: 2, posId: 99,
      location: 'Prizren', cashRegisterId: arka, revenueAccountId: acc['4100'] });
    expect(rejected.status).toBe(400);
    expect(rejected.body.message).toMatch(/nuk lexohet/);
    expect((await http.get(`/businesses/${b}/fiscal/devices`)).body).toHaveLength(devices.length);
    const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const now = Date.now();
    const cert = await x509.X509CertificateGenerator.create({ issuer: 'CN=Test', subject: 'CN=POS',
      publicKey: pair.publicKey as CryptoKey, signingKey: pair.privateKey as CryptoKey,
      notBefore: new Date(now - 60000), notAfter: new Date(now + 86400000) });
    const d = { environment: 'production', certificatePem: cert.toString('pem'), publicKeyPem: cert.publicKey.toString('pem') };
    expect(inspectCertificate(d, now)).toMatchObject({ status: 'expiring', blocked: false });
    expect(inspectCertificate(d, now + 86400000)).toMatchObject({ status: 'expired', blocked: true });
    expect(inspectCertificate(d, now - 120000)).toMatchObject({ status: 'future', blocked: true });
    expect(inspectCertificate({ ...d, publicKeyPem: atk.keys.get('2/7')! })).toMatchObject({ status: 'mismatch', blocked: true });
    expect(inspectCertificate({ ...d, certificatePem: null })).toMatchObject({ status: 'missing', blocked: true });
  });

  it('kuponi shkon te ATK: Protobuf me të dhënat e biznesit, nënshkrim i vlefshëm, numri i transaksionit', async () => {
    const r = await coupon(testDevice, [{ name: 'Bukë', unit: 'copë', categoryId: 36, quantity: '3', unitPrice: '0.40', tax: '8' }], [{ kind: 'cash', amount: '1.20' }]);
    expect(r.body.items[0].categoryId).toBe(36);
    expect(r.body).toMatchObject({ couponNo: 1, status: 'sent', transactionNo: '1001', environment: 'test' });
    expect(atk.received[0]).toMatchObject({
      BusinessId: '811223344', CouponId: '1', BranchId: '2', PosId: '7', ApplicationId: '4321', Location: 'Prizren', OperatorId: 'Arta Krasniqi',
      Type: 1, Total: '120', TotalTax: '9', TotalNoTax: '111',
      Items: [{ Name: 'Bukë', Price: '4000', Unit: 'copë', Quantity: 3, Total: '120', TaxRate: 'D', Type: 'PM' }],
      Payments: [{ Type: 1, Amount: '120' }],
      TaxGroups: [{ TaxRate: 'D', TotalForTax: '111', TotalTax: '9' }],
    });
    expect(atk.received[0].VerificationNo).toBe(r.body.verificationNo);
  });

  it('pa lidhje: kuponët mbeten në pritje dhe ridërgohen me radhë kur ATK kthehet', async () => {
    atk.mode = 'down';
    const k2 = await coupon(testDevice, [{ name: 'Qumësht', quantity: 1, unitPrice: '1.10', tax: '8' }], [{ kind: 'cash', amount: '1.10' }]);
    expect(k2.status).toBe(201);
    expect(k2.body).toMatchObject({ couponNo: 2, issuedOffline: true, status: 'pending', attempts: 1, transactionNo: null });
    expect(k2.body.lastError).toContain('service unavailable');
    const reports = (await http.get(`/businesses/${b}/fiscal/internal`).query({ date: today, environment: 'test', registerId: arka }).expect(200)).body;
    expect(reports.z).toBeNull();
    expect(reports.x).toMatchObject({ count: 2, pending: 1 });
    const k3 = await coupon(testDevice, [{ name: 'Vezë', quantity: 10, unitPrice: '0.15', tax: '8' }], [{ kind: 'card', amount: '1.50' }]);
    expect(k3.body.status).toBe('pending');
    const exportPath = `/businesses/${b}/fiscal/reports/untransmitted`;
    const params = { deviceId: testDevice, date: today, authority: 'ATK', reference: 'DEMO-1', localIds: [] };
    await http.post(exportPath).send(params).expect(400);
    const exported = (await http.post(exportPath).send({ ...params, confirmed: true }).expect(200)).body;
    expect(exported.records.map((r: { number: string }) => r.number)).toEqual(['2', '3']);
    expect(JSON.stringify(exported)).not.toMatch(/details_b64|signature|private_key/);
    expect((await http.get(`/businesses/${b}/fiscal/coupons?status=pending`)).body).toHaveLength(2);

    atk.mode = 'up';
    const clock = vi.spyOn(Date, 'now').mockReturnValue(new Date().getTime() + 61 * 86400000);
    try {
      const run = await app.get(FiscalService).runScheduled();
      expect(run.pending).toBeGreaterThanOrEqual(2);
      expect(atk.received).toHaveLength(1);
    } finally {
      clock.mockRestore();
    }
    const s = await http.post(`/businesses/${b}/fiscal/send-pending`);
    expect(s.body).toEqual({ sent: 2, failed: 0, pending: 0 });
    expect(atk.received.map((x) => x.CouponId)).toEqual(['1', '2', '3']);
    const log = await http.get(`/businesses/${b}/audit-log?entityId=${k2.body.id}`).expect(200);
    const events = log.body.rows.filter((row: { action: string }) => row.action.startsWith('send_'));
    expect(events).toHaveLength(6);
    for (const n of [1, 2, 3]) {
      const pair = events.filter((row: { data: { attempt: number } }) => row.data.attempt === n);
      expect(pair).toHaveLength(2);
      expect(pair[0].data.attemptId).toBe(pair[1].data.attemptId);
      expect(pair).toEqual(expect.arrayContaining([
        expect.objectContaining({ action: 'send_started' }),
        expect.objectContaining({ action: n === 3 ? 'send_sent' : 'send_pending' }),
      ]));
    }
    expect(JSON.stringify(events)).not.toContain('service unavailable');
    const api = `/businesses/${b}/fiscal/devices`;
    const history = (await http.get(`${api}/${testDevice}/attempts?date=${today}`).expect(200)).body;
    const rows = history.filter((a: { couponNo: string }) => a.couponNo === '2');
    expect(rows.map((a: { outcome: string }) => a.outcome)).toEqual(['sent', 'pending', 'pending']);
    expect(rows[1].http).toBe('503');
    expect(JSON.stringify(history)).not.toMatch(/service unavailable|signature|detailsB64|BEGIN CERTIFICATE/);
    expect((await http.get(`${api}/health`).expect(200)).body).toContainEqual(expect.objectContaining({
      deviceId: testDevice, pending: 0, rejected: 0, lastSent: expect.any(String),
    }));
    expect((await http.get(`/businesses/${b}/audit-log/verify`)).body.ok).toBe(true);
    expect((await http.get(`/businesses/${b}/fiscal/coupons/${k3.body.id}`)).body).toMatchObject({ status: 'sent', transactionNo: '1003' });
  });

  it('ATK e refuzon: kuponi del i refuzuar, nuk ridërgohet dhe nuk anulohet me kupon', async () => {
    atk.mode = 'reject';
    const r = await coupon(testDevice, [{ name: 'Çokollatë', quantity: 1, unitPrice: '1.99', tax: '18' }], [{ kind: 'cash', amount: '1.99' }]);
    atk.mode = 'up';
    expect(r.body).toMatchObject({ status: 'rejected', lastError: "ATK: /pos/coupon: details and signature don't match" });
    await http.post(`/businesses/${b}/fiscal/coupons/${r.body.id}/prints`).expect(400);
    const rejected = await http.get(`/businesses/${b}/audit-log?entityId=${r.body.id}&action=send_rejected`).expect(200);
    expect(rejected.body.rows[0].data).toMatchObject({ attempt: 1, httpStatus: 400, outcome: 'rejected' });
    expect((await http.post(`/businesses/${b}/fiscal/send-pending`)).body).toEqual({ sent: 0, failed: 0, pending: 0 });
    expect((await http.post(`/businesses/${b}/fiscal/coupons/${r.body.id}/cancel`).send({ reason: 'Gabim në shitje' })).body.message).toContain('refuzuar');
  });

  it('puna në sfond i ridërgon kuponët në pritje pa ndërhyrje', async () => {
    atk.mode = 'down';
    const k = await coupon(testDevice, [{ name: 'Ujë', quantity: 2, unitPrice: '0.50', tax: '8' }], [{ kind: 'cash', amount: '1.00' }]);
    expect(k.body.status).toBe('pending');
    atk.mode = 'up';
    const { FiscalScheduler } = await import('../src/fiscal/fiscal.scheduler');
    await app.get(FiscalScheduler).tick();
    expect((await http.get(`/businesses/${b}/fiscal/coupons/${k.body.id}`)).body).toMatchObject({ status: 'sent' });
    expect((await http.get(`/businesses/${b}/fiscal/coupons?status=pending`)).body).toEqual([]);
  });

  it('zbritja: Price para zbritjes, Total i rreshtit pas zbritjes, TotalDiscount te ATK', async () => {
    const r = await coupon(testDevice, [
      { name: 'Djathë', quantity: '2', unitPrice: '5.00', tax: '18', discountPercent: '10' },
      { name: 'Bukë', quantity: 1, unitPrice: '0.40', tax: '8' },
    ], [{ kind: 'cash', amount: '9.40' }]);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ status: 'sent', total: '9.40', totalDiscount: '1.00' });
    expect(r.body.items[0]).toMatchObject({ discountPercent: '10.00', discount: '1.00', total: '9.00' });
    expect(atk.received.at(-1)).toMatchObject({
      Total: '940', TotalDiscount: '100',
      Items: [{ Name: 'Djathë', Price: '50000', Quantity: 2, Total: '900', TaxRate: 'E' }, { Name: 'Bukë', Total: '40' }],
      TaxGroups: [{ TaxRate: 'D', TotalForTax: '37', TotalTax: '3' }, { TaxRate: 'E', TotalForTax: '763', TotalTax: '137' }],
    });
    const bad = await coupon(testDevice, [{ name: 'X', quantity: 1, unitPrice: '1', tax: '18', discountPercent: '100' }], [{ kind: 'cash', amount: '0' }]);
    expect(bad.body.issues).toEqual([{ path: 'items.0.discountPercent', message: 'Zbritja duhet të jetë nën 100%' }]);
  });

  it('prova me ATK: shitje, kthim, shitje, anulim; raporton përgjigjen për secilin hap', async () => {
    const n = atk.received.length;
    const r = await http.post(`/businesses/${b}/fiscal/self-test`).send({ deviceId: testDevice });
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(true);
    expect(r.body.steps.map((x: { type: string; ok: boolean }) => [x.type, x.ok])).toEqual([['sale', true], ['return', true], ['sale', true], ['cancel', true]]);
    const got = atk.received.slice(n);
    expect(got.map((c) => [c.Type, c.ReferenceNo ?? '0'])).toEqual([[1, '0'], [3, got[0].CouponId], [1, '0'], [2, got[2].CouponId]]);
    expect(got[0]).toMatchObject({ Total: '190', TotalDiscount: '10' });
    expect(got[1]).toMatchObject({ Total: '190', TotalDiscount: '10' });

    atk.mode = 'reject';
    const bad = await http.post(`/businesses/${b}/fiscal/self-test`).send({ deviceId: testDevice });
    atk.mode = 'up';
    expect(bad.body.ok).toBe(false);
    expect(bad.body.steps).toMatchObject([
      { type: 'sale', ok: false, status: 'rejected', error: "ATK: /pos/coupon: details and signature don't match" },
      { type: 'sale', ok: false, status: 'rejected' },
    ]);
  });

  it('baza: kuponi nuk ndryshohet e nuk fshihet; artikujt nuk shtohen më vonë', async () => {
    const pg = new Client({ connectionString: process.env.DATABASE_URL });
    await pg.connect();
    try {
      const setCtx = () => pg.query(`select set_config('app.business_id', $1, true)`, [b]);
      for (const stmt of ['update fiscal_internal_z set number=99','delete from fiscal_internal_z']) {
        await pg.query('begin');
        await setCtx();
        await expect(pg.query(stmt)).rejects.toThrow(/permission denied|nuk ndryshohet/);
        await pg.query('rollback');
      }
      for (const q of [
        `update fiscal_coupons set total = 1 where id = '${c.b}'`,
        `delete from fiscal_coupons where id = '${c.b}'`,
        `update fiscal_coupons set status = 'pending' where id = '${c.b}'`,
        `insert into fiscal_coupon_items (business_id, coupon_id, line_no, name, unit, quantity, unit_price, total, tax) values ('${b}', '${c.b}', 9, 'x', 'copë', 1, 1, 1, '18')`,
      ]) {
        await pg.query('begin');
        await setCtx();
        await expect(pg.query(q)).rejects.toThrow(/nuk ndryshohet|nuk fshihet|nuk ndryshon gjendje|bashkë me kuponin/);
        await pg.query('rollback');
      }
    } finally {
      await pg.end();
    }
  });

  it('lejet: arkëtari vetëm shet; mbikëqyrësi kthen, anulon, sheh raportin dhe bllokun', async () => {
    const cashier = request.agent(app.getHttpServer());
    const r = await cashier.post('/auth/register').send({ firmName: 'Firma e arkëtarit', fullName: 'Blerim Arkëtari', email: 'arketari-fiskal@test.ks', password: 'fjalekalim-i-gjate' });
    await http.post(`/businesses/${b}/members`).send({ userId: r.body.userId, roleKey: 'cashier' });
    const sale = { deviceId: testDevice, items: [{ name: 'Kafe', quantity: 1, unitPrice: '1', tax: '18' }], payments: [{ kind: 'cash', amount: '1' }] };
    const k = await cashier.post(`/businesses/${b}/fiscal/coupons`).send(sale);
    await cashier.get(`/businesses/${b}/fiscal/internal`).query({ date: today, environment: 'test', registerId: arka }).expect(403);
    await cashier.get(`/businesses/${b}/fiscal/devices/health`).expect(403);
    await cashier.post(`/businesses/${b}/fiscal/reports/untransmitted`).send({}).expect(403);
    await cashier.get(`/businesses/${b}/fiscal/devices/${testDevice}/attempts?date=${today}`).expect(403);
    expect(k.body).toMatchObject({ status: 'sent', operator: 'Blerim Arkëtari' });
    // Arka i duhen cilësimet dhe pajisjet; kuponin e vet e sheh për ta shtypur
    for (const path of ['settings', 'devices', 'items', `coupons/${k.body.id}`]) expect((await cashier.get(`/businesses/${b}/fiscal/${path}`)).status, path).toBe(200);
    const other = await http.post(`/businesses/${b}/fiscal/coupons`).send(sale);
    expect((await cashier.get(`/businesses/${b}/fiscal/coupons/${other.body.id}`)).status).toBe(404);
    for (const path of ['coupons', `daily?date=${other.body.date}`, 'backup']) expect((await cashier.get(`/businesses/${b}/fiscal/${path}`)).status, path).toBe(403);
    expect((await cashier.post(`/businesses/${b}/fiscal/coupons/${k.body.id}/cancel`).send({ reason: 'Gabim në shitje' })).status).toBe(403);
    expect((await cashier.post(`/businesses/${b}/fiscal/coupons/${k.body.id}/return`).send({ items: [] })).status).toBe(403);
    expect((await cashier.post(`/businesses/${b}/fiscal/backup/outages`).send({})).status).toBe(403);
    expect((await cashier.put(`/businesses/${b}/fiscal/settings`).send({ environment: 'simulation' })).status).toBe(403);
    expect((await cashier.post(`/businesses/${b}/fiscal/devices`).send({})).status).toBe(403);

    const sup = request.agent(app.getHttpServer());
    const r2 = await sup.post('/auth/register').send({ firmName: 'Firma e mbikëqyrëses', fullName: 'Vjosa Mbikëqyrësja', email: 'mbikeqyrese-fiskal@test.ks', password: 'fjalekalim-i-gjate' });
    await http.post(`/businesses/${b}/members`).send({ userId: r2.body.userId, roleKey: 'cash_supervisor' });
    for (const path of ['coupons', `daily?date=${other.body.date}`, 'backup', `coupons/${k.body.id}`]) expect((await sup.get(`/businesses/${b}/fiscal/${path}`)).status, path).toBe(200);
    const cancel = await sup.post(`/businesses/${b}/fiscal/coupons/${k.body.id}/cancel`).send({ reason: 'Gabim në shitje' });
    expect(cancel.status).toBe(201);
    expect(cancel.body).toMatchObject({ type: 'cancel', operator: 'Vjosa Mbikëqyrësja' });
    // Blloku: lejohet (vetëm të dhënat e pavlefshme refuzohen), por jo regjistrimi i librave të bllokut
    expect((await sup.post(`/businesses/${b}/fiscal/backup/outages`).send({})).status).toBe(400);
    expect((await sup.post(`/businesses/${b}/fiscal/backup/books`).send({})).status).toBe(403);
    expect((await sup.put(`/businesses/${b}/fiscal/settings`).send({ environment: 'simulation' })).status).toBe(403);
    expect((await sup.get(`/businesses/${b}/invoices?kind=sales`)).status).toBe(403);
  });
});
