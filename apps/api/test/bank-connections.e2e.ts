import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.DATABASE_URL ??= 'postgres://kontabilist_app:kontabilist_app@localhost:5432/kontabilist_test';
process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-123';

let app: INestApplication;

/** Banka provë sipas NextGenPSD2: dy faqe transaksionesh; tokeni `tok-1` skadon kur `expired = true`. */
let expired = false;
let token = 'tok-1';
const seen: { path: string; consent: string | undefined; requestId: string | undefined }[] = [];
const bank: Server = createServer((req, res) => {
  const url = new URL(req.url!, 'http://x');
  seen.push({ path: url.pathname + url.search, consent: req.headers['consent-id'] as string, requestId: req.headers['x-request-id'] as string });
  const json = (status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (expired || req.headers.authorization !== `Bearer ${token}`) return json(401, { tppMessages: [{ code: 'TOKEN_INVALID' }] });
  if (url.pathname === '/v1/accounts') return json(200, { accounts: [{ resourceId: 'acc-77', iban: 'XK05 1701 0000 0000 0077', currency: 'EUR' }, { resourceId: 'acc-78', iban: 'XK051701000000000078', currency: 'EUR' }] });
  if (url.pathname.startsWith('/v1/consents/')) return json(200, { consentStatus: 'valid', validUntil: '2027-05-01' });
  if (url.pathname === '/v1/accounts/acc-77/transactions') {
    if (url.searchParams.get('page') === '2') {
      return json(200, { account: { iban: 'XK051701000000000077' }, transactions: { booked: [
        { transactionId: 't2', bookingDate: '2026-11-12', transactionAmount: { amount: '-45.10', currency: 'EUR' }, creditorName: 'KEDS', remittanceInformationUnstructured: 'Energjia tetor' },
      ] } });
    }
    return json(200, { account: { iban: 'XK051701000000000077' }, transactions: { booked: [
      { transactionId: 't1', endToEndId: 'E2E-2026-0001', bookingDate: '2026-11-10', transactionAmount: { amount: '236.00', currency: 'EUR' }, debtorName: 'Hotel Prishtina', remittanceInformationUnstructured: 'Pagesa e fatures 2026-0001' },
    ], _links: { next: { href: '/v1/accounts/acc-77/transactions?page=2' } } } });
  }
  json(404, {});
});

const MT940 = [
  ':20:STMT',
  ':25:XK051212012345678906',
  ':28C:1/1',
  ':60F:C261031EUR100,00',
  ':61:2611030103C50,00NTRFNONREF',
  ':86:/NAME/Klienti A/REMI/Fatura 2026-0009',
  ':61:2611040104D2,50NCHGNONREF',
  ':86:Tarife',
  ':62F:C261104EUR147,50',
  '-',
].join('\n');

describe('Lidhjet me bankat dhe MT940', () => {
  let http: ReturnType<typeof request.agent>;
  let b: string;
  let fileAcc: string;
  let sandboxAcc: string;
  let psdAcc: string;

  beforeAll(async () => {
    await new Promise<void>((r) => bank.listen(0, '127.0.0.1', r));
    process.env.BANK_PSD2_URL = `http://127.0.0.1:${(bank.address() as AddressInfo).port}`;
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const reg = await http.post('/auth/register').send({ firmName: 'Zyra Open Banking', fullName: 'Test', email: 'openbanking@test.ks', password: 'fjalekalim-i-gjate' });
    b = (await http.post('/businesses').send({ firmId: reg.body.firmId, name: 'Biznesi Bankar', nui: '811770001', categoryKey: 'services' })).body.id;
    fileAcc = (await http.post(`/businesses/${b}/bank/accounts`).send({ name: 'ProCredit', iban: 'XK05 1212 0123 4567 8906' })).body.id;
    sandboxAcc = (await http.post(`/businesses/${b}/bank/accounts`).send({ name: 'Provë' })).body.id;
    psdAcc = (await http.post(`/businesses/${b}/bank/accounts`).send({ name: 'TEB', iban: 'XK05 1701 0000 0000 0077' })).body.id;
  });

  afterAll(async () => {
    await app?.close();
    bank.close();
  });

  it('MT940: importi, mbrojtja nga dyfishimi dhe IBAN-i i gabuar', async () => {
    const r = await http.post(`/businesses/${b}/bank/accounts/${fileAcc}/import`).send({ format: 'mt940', fileName: 'nentor.sta', content: MT940 });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ imported: 2, skipped: 0, from: '2026-11-03', to: '2026-11-04' });
    const again = await http.post(`/businesses/${b}/bank/accounts/${fileAcc}/import`).send({ format: 'mt940', content: MT940 });
    expect(again.body).toMatchObject({ imported: 0, skipped: 2 });
    const wrong = await http.post(`/businesses/${b}/bank/accounts/${psdAcc}/import`).send({ format: 'mt940', content: MT940 });
    expect(wrong.status).toBe(400);
    const tx = (await http.get(`/businesses/${b}/bank/transactions?bankAccountId=${fileAcc}`)).body;
    expect(tx.map((t: { amount: string; counterparty: string | null }) => [t.amount, t.counterparty]).sort()).toEqual([['-2.50', null], ['50.00', 'Klienti A']]);
  });

  it('banka provë: lidhja sinkronizon menjëherë, risinkronizimi nuk dyfishon, pauza dhe ndërprerja', async () => {
    const list = (await http.get(`/businesses/${b}/bank/connectors`)).body;
    expect(list.map((c: { key: string; available: boolean }) => [c.key, c.available])).toEqual([['psd2', true], ['sandbox', true]]);
    const c = await http.post(`/businesses/${b}/bank/accounts/${sandboxAcc}/connection`).send({ provider: 'sandbox', syncFrom: '2026-10-01' });
    expect(c.status).toBe(201);
    expect(c.body.error).toBeNull();
    expect(c.body.imported).toBeGreaterThan(5);
    expect(c.body.connection).toMatchObject({ status: 'active', provider: 'sandbox', lastImported: c.body.imported });
    const id = c.body.connection.id;
    const again = (await http.post(`/businesses/${b}/bank/connections/${id}/sync`)).body;
    expect(again.imported).toBe(0);
    expect(again.from < again.to).toBe(true);
    expect((await http.post(`/businesses/${b}/bank/accounts/${sandboxAcc}/connection`).send({ provider: 'sandbox' })).status).toBe(409);
    expect((await http.post(`/businesses/${b}/bank/accounts/${sandboxAcc}/connection`).send({ provider: 'fake' })).status).toBe(400);
    const fee = (await http.get(`/businesses/${b}/bank/transactions?bankAccountId=${sandboxAcc}&from=2026-10-31&to=2026-10-31`)).body;
    expect(fee.some((t: { amount: string }) => t.amount === '-2.50')).toBe(true);

    expect((await http.post(`/businesses/${b}/bank/connections/${id}/pause`)).body.status).toBe('paused');
    const { BankConnectionsService } = await import('../src/bank/bank-connections.service');
    const sched = await app.get(BankConnectionsService).runScheduled(60);
    expect(sched.failed).toBe(0);
    expect((await http.post(`/businesses/${b}/bank/connections/${id}/resume`)).body.status).toBe('active');

    const before = (await http.get(`/businesses/${b}/bank/transactions?bankAccountId=${sandboxAcc}`)).body.length;
    expect((await http.delete(`/businesses/${b}/bank/connections/${id}`)).status).toBe(200);
    expect((await http.get(`/businesses/${b}/bank/transactions?bankAccountId=${sandboxAcc}`)).body.length).toBe(before);
    expect((await http.get(`/businesses/${b}/bank/connections`)).body.find((x: { id: string }) => x.id === id)).toBeUndefined();
  });

  it('NextGenPSD2: llogaria sipas IBAN-it, faqet, pëlqimi që skadon dhe ripërtëritja', async () => {
    expect((await http.post(`/businesses/${b}/bank/accounts/${psdAcc}/connection`).send({ provider: 'psd2', syncFrom: '2026-11-01' })).status).toBe(400);
    const bad = await http.post(`/businesses/${b}/bank/accounts/${psdAcc}/connection`).send({ provider: 'psd2', syncFrom: '2026-11-01', consentId: 'c-1', accessToken: 'gabim' });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toMatch(/pëlqimi/i);

    const c = await http.post(`/businesses/${b}/bank/accounts/${psdAcc}/connection`).send({ provider: 'psd2', syncFrom: '2026-11-01', consentId: 'c-1', accessToken: 'tok-1' });
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({ imported: 2, error: null });
    expect(c.body.connection).toMatchObject({ consentValidUntil: '2027-05-01', status: 'active' });
    expect(c.body.connection.secret).toBeUndefined();
    const txPath = seen.find((s) => s.path.startsWith('/v1/accounts/acc-77/transactions?bookingStatus'))!;
    expect(txPath.path).toContain('dateFrom=2026-11-01');
    expect(txPath.consent).toBe('c-1');
    expect(txPath.requestId).toMatch(/^[0-9a-f-]{36}$/);
    const tx = (await http.get(`/businesses/${b}/bank/transactions?bankAccountId=${psdAcc}`)).body;
    expect(tx.map((t: { amount: string; counterparty: string; reference: string }) => [t.amount, t.counterparty, t.reference]).sort()).toEqual([
      ['-45.10', 'KEDS', 't2'], ['236.00', 'Hotel Prishtina', 'E2E-2026-0001']]);

    // Pëlqimi skadon: gabimi ruhet te lidhja, asgjë nuk importohet
    expired = true;
    const id = c.body.connection.id;
    const s = (await http.post(`/businesses/${b}/bank/connections/${id}/sync`)).body;
    expect(s.error).toMatch(/skaduar/);
    expect(s.connection).toMatchObject({ status: 'error' });
    expired = false;
    token = 'tok-2';
    const renewed = await http.post(`/businesses/${b}/bank/connections/${id}/renew`).send({ consentId: 'c-2', accessToken: 'tok-2' });
    expect(renewed.status).toBe(200);
    expect(renewed.body).toMatchObject({ imported: 0, error: null, connection: { status: 'active', lastError: null } });
    expect(seen.at(-1)!.consent).toBe('c-2');
  });
});
