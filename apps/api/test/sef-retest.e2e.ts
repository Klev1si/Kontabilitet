import 'reflect-metadata';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { webcrypto, X509Certificate } from 'node:crypto';
import * as x509 from '@peculiar/x509';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PosCouponMsg, verifyBase64 } from '../src/fiscal/atk-protocol';
import { AtkClient } from '../src/fiscal/atk-client';

const path = '/sef/developer';
const input = {
  applicant: 'individual', fullName: 'Test SEF', email: 'sef-retest@test.ks', software: 'KM', version: '1.0',
  personalNumber: '1234567890', applicationId: '313045805089', fiscalizationNo: '123456789012',
  branchId: 1, posId: 8, location: 'Prishtinë', previousTest: '2026-10-03',
};

describe('Ritestimi SEF vetëm me shërbimin lokal', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request.agent>;
  let userId: string;
  let revision: string;
  let address: string;
  let pub = '';
  let registrationCount = 0;
  let fault = '';
  const received: Record<string, unknown>[] = [];
  const server = createServer(async (req, res) => {
    try {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/ca/verify/' + input.personalNumber && body.fiscalization_no === input.fiscalizationNo &&
          body.application_id === Number(input.applicationId) && body.pos_id === input.posId) {
        registrationCount++;
        return res.end(JSON.stringify({ business_name: input.fullName, verification_code: 'code' }));
      }
      if (req.url === '/ca/signcsr' && body.verification_code === 'code') {
        const csr = new x509.Pkcs10CertificateRequest(body.csr);
        if (!await csr.verify()) throw new Error('CSR');
        const ca = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
        const cert = await x509.X509CertificateGenerator.create({
          issuer: 'CN=Test', subject: csr.subject, publicKey: csr.publicKey, signingKey: ca.privateKey as CryptoKey,
        });
        const pem = cert.toString('pem');
        pub = new X509Certificate(pem).publicKey.export({ type: 'spki', format: 'pem' }).toString();
        return res.end(JSON.stringify({ signed_certificate: pem }));
      }
      if (req.url !== '/pos/coupon' || !verifyBase64(body.details, body.signature, pub)) throw new Error('signature');
      if (fault === 'reject') {
        res.statusCode = 400;
        return res.end(JSON.stringify({ error: 'secret:' + input.personalNumber }));
      }
      // Proto3 omits zero-valued scalar fields on the wire, including ReferenceNo on a sale.
      received.push(PosCouponMsg.toObject(PosCouponMsg.decode(Buffer.from(body.details, 'base64')), { longs: String, defaults: true }));
      if (fault === 'disconnect') return res.destroy();
      return res.end(JSON.stringify({ transaction_id: 500 + received.length }));
    } catch (err) {
      console.error(err);
      res.statusCode = 400;
      res.end('{}');
    }
  });

  beforeAll(async () => {
    x509.cryptoProvider.set(webcrypto as unknown as Crypto);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    address = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    vi.stubEnv('FISCAL_ATK_TEST_URL', address);
    const { createApp } = await import('../src/app.factory');
    app = await createApp();
    await app.init();
    http = request.agent(app.getHttpServer());
    const user = await http.post('/auth/register').send({
      firmName: 'SEF Test', fullName: input.fullName, email: input.email, password: 'fjalekalim-i-gjate',
    }).expect(201);
    userId = user.body.userId;
    revision = (await http.put(path).send({ ...input, revision: null }).expect(200)).body.revision;
  });
  afterAll(async () => { await app?.close(); server.close(); vi.unstubAllEnvs(); });

  const send = (step: string, extra = {}) => http.post(path + '/retest').send({ step, confirmTest: true, revision, ...extra });
  async function advance(step: string) {
    const res = await send(step).expect(200);
    expect(res.text).not.toContain(input.personalNumber);
    expect(res.text).not.toContain('PRIVATE KEY');
    revision = res.body.revision;
    return res.body.retest;
  }

  it('vetëm llogaria e lejuar me konfirmim dhe destinacion prove', async () => {
    await send('register').expect(403);
    vi.stubEnv('SEF_TEST_USER_ID', userId);
    await send('register', { confirmTest: false }).expect(400);
    await send('register', { environment: 'production' }).expect(400);
    vi.stubEnv('FISCAL_ATK_TEST_URL', 'https://fiskalizimi.atk-ks.org');
    await send('register').expect(403);
    vi.stubEnv('FISCAL_PROVIDER', 'sef-test');
    await send('register').expect(403);
    vi.stubEnv('FISCAL_ATK_TEST_URL', 'https://fiskalizimi-test.atk-ks.org');
    expect((await http.get(path)).body.profile.retest.mode).toBe('test');
    const client = app.get(AtkClient);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected network request'));
    try {
      await expect(client.sendCoupon('test', 'x', 'y')).rejects.toThrow();
      await expect(client.forPersonalTest().sendCoupon('production', 'x', 'y')).rejects.toThrow();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally { fetchSpy.mockRestore(); }
    vi.stubEnv('FISCAL_PROVIDER', 'mock');
    vi.stubEnv('FISCAL_ATK_TEST_URL', address);
    await send('cash').expect(409);
    expect(registrationCount).toBe(0);
  });

  it('regjistrimi, nënshkrimet, referencat dhe kërkesat paralele', async () => {
    const registered = await advance('register');
    expect(registered).toMatchObject({ mode: 'mock', registered: expect.any(String), next: 'cash' });
    await send('register').expect(409);
    const pair = await Promise.all([send('cash'), send('cash')]);
    expect(pair.map(r => r.status).sort()).toEqual([200, 409]);
    revision = pair.find(r => r.status === 200)!.body.revision;
    await send('cancel').expect(409);
    fault = 'reject';
    expect((await advance('return')).last.status).toBe('rejected');
    fault = '';
    await advance('return');
    await advance('card');
    const done = await advance('cancel');
    expect(done.runs[0].receipts.map((r: { transaction: string }) => r.transaction)).toEqual(['501','502','503','504']);
    expect(received.map(c => [c.CouponId, c.Type, c.ReferenceNo])).toEqual([
      ['1', 1, '0'], ['2', 3, '1'], ['3', 1, '0'], ['4', 2, '3'],
    ]);
    expect(received[0]).toMatchObject({ BusinessId: input.personalNumber, ApplicationId: input.applicationId });
    expect((await http.get('/businesses')).body).toEqual([]);
  });

  it('ruan pajisjen dhe nuk ridërgon pagesën pas një përgjigjeje të humbur', async () => {
    const edit = await http.put(path).send({ ...input, revision, version: '1.1' }).expect(200);
    revision = edit.body.revision;
    fault = 'disconnect';
    expect((await advance('cash')).last.status).toBe('unknown');
    await send('cash').expect(409);
    expect(received[4].CouponId).toBe('5');
    expect(registrationCount).toBe(1);
    expect(received).toHaveLength(5);
    const view = (await http.get(path)).body.profile;
    expect(view.previousTest).toBe(input.previousTest);
    expect(view.retest.runs[1].receipts).toHaveLength(4);
    expect(view.retest.last.status).toBe('unknown');
  });
});
