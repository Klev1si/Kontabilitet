import 'reflect-metadata';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { webcrypto, X509Certificate } from 'node:crypto';
import * as x509 from '@peculiar/x509';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildCoupons, PosCouponMsg, verifyBase64 } from '../src/fiscal/atk-protocol';
import { checkSample, sampleCoupon } from '../src/fiscal/sef-preflight';
import { AtkClient } from '../src/fiscal/atk-client';
import { retestView } from '../src/fiscal/sef-retest';
import { sefReason } from '../src/fiscal/sef-diagnostic';

const path = '/sef/developer';
const input = {
  applicant: 'individual', fullName: 'Test SEF', email: 'sef-retest@test.ks', software: 'Klemora', version: '1.0',
  personalNumber: '1234567890', applicationId: '313045805089', fiscalizationNo: '123456789012',
  branchId: 1, posId: 8, location: 'Prishtinë', previousTest: '2026-10-03',
};

it('dallon çmimin e gabuar edhe kur totali është i saktë dhe zbulon QR të ndryshëm', () => {
  const sale = sampleCoupon({ ...input, applicant: 'individual' }, 0, 99n, 0n);
  const built = buildCoupons(sale);
  expect(checkSample(sale, built)).toBe(true);
  const other = buildCoupons({ ...sale, couponId: 100n });
  expect(checkSample(sale, { ...built, citizenBase64: other.citizenBase64 })).toBe(false);
  sale.items[0].unitPrice4 = 50n;
  expect(checkSample(sale, buildCoupons(sale))).toBe(false);
  sale.items[0].unitPrice4 = 5000n;
  sale.items[0].totalCents = 9000n;
  expect(checkSample(sale, buildCoupons(sale))).toBe(false);
});

describe('Ritestimi SEF vetëm me shërbimin lokal', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request.agent>;
  let userId: string;
  let revision: string;
  let address: string;
  const keys = new Map<string, string>();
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
          body.application_id === Number(input.applicationId) && body.pos_id >= input.posId) {
        if (fault === 'verify403') {
          res.statusCode = 403;
          return res.end(JSON.stringify({ error: { code: 'POS_ALREADY_REGISTERED', message: input.personalNumber } }));
        }
        registrationCount++;
        return res.end(JSON.stringify({ business_name: input.fullName, verification_code: 'code' }));
      }
      if (req.url === '/ca/signcsr' && body.verification_code === 'code') {
        if (fault === 'csr403') {
          res.statusCode = 403;
          return res.end('<html>Forbidden ' + input.fiscalizationNo + '</html>');
        }
        const csr = new x509.Pkcs10CertificateRequest(body.csr);
        if (!await csr.verify()) throw new Error('CSR');
        const ca = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
        const cert = await x509.X509CertificateGenerator.create({
          issuer: 'CN=Test', subject: csr.subject, publicKey: csr.publicKey, signingKey: ca.privateKey as CryptoKey,
        });
        const pem = cert.toString('pem');
        keys.set(body.branch_id + '/' + body.pos_id, new X509Certificate(pem).publicKey.export({ type: 'spki', format: 'pem' }).toString());
        return res.end(JSON.stringify({ signed_certificate: pem }));
      }
      const coupon = PosCouponMsg.toObject(PosCouponMsg.decode(Buffer.from(body.details, 'base64')), { longs: String, defaults: true });
      const pub = keys.get(coupon.BranchId + '/' + coupon.PosId);
      if (req.url !== '/pos/coupon' || !pub || !verifyBase64(body.details, body.signature, pub)) throw new Error('signature');
      if (fault === 'reject') {
        res.statusCode = 400;
        return res.end(JSON.stringify({ error: 'secret:' + input.personalNumber }));
      }
      received.push(coupon);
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
    expect(res.text).not.toContain(input.fiscalizationNo);
    expect(res.text).not.toContain('secret:');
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

  it('dallon 403 gjatë verifikimit nga refuzimi i CSR pa kopjuar përgjigjen private', async () => {
    fault = 'verify403';
    expect((await advance('register')).last).toMatchObject({
      stage: 'verify', http: 403, reason: expect.stringContaining('POS të regjistruar'),
    });
    fault = 'csr403';
    expect((await advance('register')).last).toMatchObject({
      stage: 'signCsr', http: 403, reason: expect.stringContaining('HTML'),
    });
    expect(sefReason('Forbidden', 403)).toContain('pa një shkak');
    expect(sefReason('{"errors":[{"message":"Invalid fiscalization number"}]}', 403)).toContain('numrin e fiskalizimit');
    expect(received).toHaveLength(0);
    fault = '';
  });

  it('ruan të gjitha shifrat e ID-së uint64 të ATK dhe refuzon tejkalimin', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    try {
      const client = app.get(AtkClient);
      for (const api of [client, client.forPersonalTest()]) {
        for (const token of ['18446744073709551615', '"18446744073709551615"']) {
          spy.mockResolvedValueOnce(new Response('{"transaction_id":' + token + '}'));
          expect((await api.sendCoupon('test', 'x', 'y')).transactionNo).toBe('18446744073709551615');
        }
        spy.mockResolvedValueOnce(new Response('{"transaction_id":18446744073709551616}'));
        await expect(api.sendCoupon('test', 'x', 'y')).rejects.toThrow('transaksioni');
      }
    } finally { spy.mockRestore(); }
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
    const failure = (await advance('return')).last;
    expect(failure).toMatchObject({ status: 'rejected', stage: 'sendCoupon', http: 400 });
    fault = '';
    await advance('return');
    await advance('card');
    const done = await advance('cancel');
    expect(done.runs[0].receipts.map((r: { transaction: string }) => r.transaction)).toEqual(['501','502','503','504']);
    expect(done.runs[0].failures[0].coupon).toBe(failure.coupon);
    expect(received[1].CouponId).not.toBe(failure.coupon);
    expect(received.map(c => [c.Type, c.ReferenceNo])).toEqual([
      [1, '0'], [3, received[0].CouponId], [1, '0'], [2, received[2].CouponId],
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
    expect(BigInt(String(received[4].CouponId))).toBeGreaterThan(BigInt(String(received[3].CouponId)));
    expect(registrationCount).toBe(2);
    expect(received).toHaveLength(5);
    const view = (await http.get(path)).body.profile;
    expect(view.previousTest).toBe(input.previousTest);
    expect(view.retest.runs[1].receipts).toHaveLength(4);
    expect(view.retest.last.status).toBe('unknown');
  });

  it('numrat mbeten unikë mes POS-ve dhe degëve edhe kur seritë ndërthuren', async () => {
    async function select(branchId: number, posId: number) {
      const edit = await http.put(path).send({ ...input, revision, branchId, posId }).expect(200);
      revision = edit.body.revision;
    }
    fault = '';
    await select(1, 9);
    await advance('register');
    await advance('cash');
    await select(2, 9);
    await advance('register');
    await advance('cash');
    await select(1, 9);
    await advance('return');
    await select(2, 9);
    await advance('return');
    expect(received[7].ReferenceNo).toBe(received[5].CouponId);
    expect(received[8].ReferenceNo).toBe(received[6].CouponId);
    expect(new Set(received.map(c => c.CouponId)).size).toBe(9);
    await http.delete(path).send({ revision }).expect(204);
    revision = (await http.put(path).send({ ...input, posId: 10, revision: null }).expect(200)).body.revision;
    await advance('register');
    await advance('cash');
    expect(new Set(received.map(c => c.CouponId)).size).toBe(10);
  });

  it('zgjat serinë pa përsëritje, krahason ID të gjata dhe ruan provat pa dërgim',async()=>{
    await send('mixed').expect(409);
    await advance('return');
    await advance('card');
    const initial=await advance('cancel');
    const started=initial.runs[0].started;
    const record=(input:object)=>http.post(path+'/evidence').send({revision,started,input});
    await record({kind:'offline',step:'cash'}).expect(400);
    const local=(await record({kind:'offline'}).expect(200)).body;
    await record({kind:'offline'}).expect(409);
    revision=local.revision;
    expect(local.retest.runs[0].evidence[0]).toMatchObject({ok:true,details:expect.stringContaining('Përsëritje të ndaluara 1')});
    expect(received).toHaveLength(13);
    await send('partial').expect(409);
    expect((await advance('mixed')).next).toBe('partial');
    await send('mixed').expect(409);
    await send('cash').expect(409);
    const done=await advance('partial');
    expect(done.next).toBe('cash');
    await send('partial').expect(409);
    expect(received[13]).toMatchObject({Total:'290',TotalTax:'22',TotalDiscount:'10',Type:1});
    expect(received[14]).toMatchObject({Total:'100',TotalTax:'15',ReferenceNo:received[13].CouponId,Type:3});
    expect(JSON.stringify(done)).not.toMatch(/citizenBase64|citizenSignature|posBase64/);
    const copy=(coupon:string,rev=revision)=>http.post(path+'/receipt').send({revision:rev,coupon});
    await copy('1').expect(409);
    await copy(done.runs[0].receipts[0].coupon,webcrypto.randomUUID()).expect(409);
    for(const [index,row] of done.runs[0].receipts.entries()){
      expect(row.printable).toBe(true);
      const response=await copy(row.coupon).expect(200);
      expect(response.headers['cache-control']).toContain('no-store');
      expect(response.text).not.toContain(input.personalNumber);
      expect(response.body).toMatchObject({coupon:row.coupon,reference:row.reference,transaction:row.transaction,
        daily:index+1,offline:false,amount:[190,190,20,20,290,100][index]});
      const [data,sig]=response.body.qr.split('|');
      expect(verifyBase64(data,sig,keys.get('1/10')!)).toBe(true);
      expect((await copy(row.coupon)).body).toEqual(response.body);
    }
    expect(received).toHaveLength(15);
    const receipt=done.runs[0].receipts[5];
    const values={kind:'portal',coupon:receipt.coupon,transaction:receipt.transaction,total:100,vat:15,discount:0,type:'return'};
    await record({...values,coupon:'1'}).expect(409);
    const wrong=(await record({...values,transaction:'18446744073709551615',vat:14}).expect(200)).body;
    revision=wrong.revision;
    expect(wrong.retest.runs[0].evidence[1]).toMatchObject({ok:false,details:'transaksioni, TVSH'});
    revision=(await record(values).expect(200)).body.revision;
    revision=(await record({kind:'qr',passed:false,note:'Pa printer'}).expect(200)).body.revision;
    const saved=(await http.get(path)).body.profile.retest.runs[0];
    expect(saved.evidence.map((e:{ok:boolean})=>e.ok)).toEqual([true,false,true,false]);
    const mixed=saved.receipts[4];
    expect(mixed.fromPayload).toBe(true);
    expect(mixed.prices.map((i:{price4:string})=>i.price4)).toEqual(['3333','5000','10000']);
    expect(received[13].Items).toMatchObject([{Price:'3333',Total:'100'},{Price:'5000',Total:'90'},{Price:'10000',Total:'100'}]);
    const user=process.env.SEF_TEST_USER_ID!;
    const identity=JSON.stringify(['mock',input.personalNumber,input.applicationId,input.branchId,10]);
    const legacy=retestView(user,{...input,posId:10,applicant:'individual'},[{identity,runs:[{...saved,
      receipts:[{step:'mixed',coupon:mixed.coupon,reference:'0',transaction:'1',at:started}]}]}]);
    expect(legacy.runs[0].receipts[0]).toMatchObject({fromPayload:false,prices:mixed.prices});
    const items=[
      {name:'Provë 0%',price:'33.3300',quantity:'3.0000',total:'1.0000'},
      {name:'Provë A',price:'50.0000',quantity:'2',total:'0,9000'},
      {name:'Provë B',price:'100.0000',quantity:'1',total:'1'},
    ];
    const prices={kind:'prices',coupon:mixed.coupon,items};
    await record({...prices,items:[items[0]]}).expect(409);
    await record({...prices,items:[items[0],items[0],items[2]]}).expect(409);
    await record({...prices,items:[{...items[0],price:'0.33333'}]}).expect(400);
    const result=(await record(prices).expect(200)).body;
    revision=result.revision;
    const mismatch=result.retest.runs[0].evidence.at(-1);
    expect(mismatch.ok).toBe(false);
    expect(mismatch.details.match(/çmimi ×100/g)).toHaveLength(3);
    const correct=items.map((item,i)=>({...item,price:['0,3333','0.50','1.0000'][i]}));
    const fixed=(await record({...prices,items:correct.reverse()}).expect(200)).body;
    revision=fixed.revision;
    expect(fixed.retest.runs[0].evidence.at(-1).ok).toBe(true);
    const partial=(await record({...prices,coupon:receipt.coupon,items:[items[2]]}).expect(200)).body;
    revision=partial.revision;
    expect(partial.retest.runs[0].evidence.at(-1).details).toContain('çmimi ×100');
    const drift=(await record({...prices,coupon:receipt.coupon,items:[{...items[2],price:'1',quantity:'2',total:'2'}]}).expect(200)).body;
    expect(drift.retest.runs[0].evidence.at(-1).details).toContain('sasia, totali');
    revision=drift.revision;
    expect(received).toHaveLength(15);
  });

  it('mbyll ditën një herë, pa ndryshuar Z gjatë verifikimeve të mëvonshme',async()=>{
    const state=(await http.get(path)).body.profile.retest;
    const day=state.xz.today;
    expect(state.xz.days[0]).toMatchObject({day,matched:1,differences:0,priceIssues:1,pricesChecked:2,total:{net:190,vat:7}});
    const post=(body:object)=>http.post(path+'/evidence').send({revision,...body});
    const close={closeDay:day,confirmClose:true};
    await post({closeDay:day}).expect(400);
    await post({...close,total:0}).expect(400);
    const pair=await Promise.all([post(close),post(close)]);
    expect(pair.map(r=>r.status).sort()).toEqual([200,409]);
    const saved=pair.find(r=>r.status===200)!.body;
    revision=saved.revision;
    const z=saved.retest.xz.history[0];
    expect(z).toMatchObject({day,number:1,total:{count:6,net:190}});
    await post(close).expect(409);
    await send('cash').expect(409);
    const changed=(await post({started:state.runs[0].started,input:{kind:'portal',coupon:z.rows[0].coupon,
      type:'sale',transaction:'1',total:190,vat:22,discount:10}}).expect(200)).body;
    expect(changed.retest.xz.days[0].differences).toBe(1);
    expect((await http.get(path)).body.profile.retest.xz.history).toEqual([z]);
    revision=changed.revision;
    expect(received).toHaveLength(15);
  });

  it('sinkronizon provën pa dërgim pas Z dhe ridërgon vetëm konfirmimin për një ID të njohur',async()=>{
    const url=path+'/offline';
    const post=(body:object)=>http.post(url).send(body);
    const settings=(await http.get(url).expect(200)).body;
    expect(settings).toMatchObject({closed:true,canSend:false,history:[]});
    const practice={target:'practice',soldAt:new Date().toISOString(),revision,clientId:webcrypto.randomUUID()};
    await post({...practice,target:'test'}).expect(400);
    await post({...practice,target:'test',confirmTest:true}).expect(409);
    const ack=(await post(practice).expect(200)).body;
    expect(ack.transaction).toBeUndefined();
    expect((await post(practice).expect(200)).body).toEqual({...ack,replayed:true});
    expect((await http.get(url)).body.history).toEqual([ack]);
    expect(received).toHaveLength(15);
    revision=(await http.get(url)).body.revision;
    revision=(await http.put(path).send({...input,posId:11,revision}).expect(200)).body.revision;
    await post(practice).expect(409);
    await advance('register');
    expect((await http.get(url)).body.canSend).toBe(true);
    const sale={revision,target:'test',clientId:webcrypto.randomUUID(),soldAt:new Date(Date.now()-30000).toISOString(),confirmTest:true};
    await post({...sale,soldAt:'2020-01-01T00:00:00Z'}).expect(409);
    const pair=await Promise.all([post(sale),post(sale)]);
    expect(pair.some(r=>r.status===200)).toBe(true);
    const result=(await post(sale).expect(200)).body;
    expect(result.transaction).toBe('516');
    expect(received[15].Time).toBe(String(Math.floor(Date.parse(sale.soldAt)/1000)));
    expect(received).toHaveLength(16);
    await post({...sale,target:'practice',confirmTest:undefined}).expect(409);
    const {replayed,...original}=result;
    expect(replayed).toBe(true);
    expect((await http.get(url)).body.history).toEqual([original]);
    expect((await http.get(path)).body.profile.retest.next).toBe('return');
    expect((await http.get('/businesses')).body).toEqual([]);
  });

  it('orders ten offline sales, rejects gaps, concurrent duplicates and stale continuations',async()=>{
    const url=path+'/offline';
    const post=(body:object)=>http.post(url).send(body);
    revision=(await http.get(url)).body.revision;
    revision=(await http.put(path).send({...input,posId:12,revision}).expect(200)).body.revision;
    await advance('register');
    const id=webcrypto.randomUUID();
    const sales=Array.from({length:11},(_,i)=>({revision,target:'test',confirmTest:true,
      clientId:i?webcrypto.randomUUID():id,batch:{id,position:i+1},
      soldAt:new Date(Date.now()-60000+i*1000).toISOString()}));
    await post(sales[1]).expect(409);
    const first=(await post(sales[0]).expect(200)).body;
    await post(sales[2]).expect(409);
    await post({...sales[1],target:'practice',confirmTest:undefined}).expect(409);
    await post({...sales[1],soldAt:new Date(Date.now()-120000).toISOString()}).expect(409);
    await Promise.all([post(sales[1]),post(sales[1])]);
    for(const sale of sales.slice(1,10)){
      const ack=(await post(sale).expect(200)).body;
      expect((await post(sale).expect(200)).body).toEqual({...ack,replayed:true});
    }
    await post(sales[10]).expect(400);
    expect((await post(sales[0]).expect(200)).body).toEqual({...first,replayed:true});
    const history=(await http.get(url)).body.history.reverse();
    expect(history.map((h:any)=>h.clientId)).toEqual(sales.slice(0,10).map(s=>s.clientId));
    expect(new Set(history.map((h:any)=>h.coupon)).size).toBe(10);
    expect(received).toHaveLength(26);
    const state=(await http.get(path)).body.profile;
    expect(state.retest.runs).toHaveLength(10);
    const printed=await http.post(path+'/receipt').send({revision:state.revision,coupon:history[0].coupon}).expect(200);
    expect(printed.body.offline).toBe(true);
    expect(printed.body.issued.slice(0,19)).toBe(sales[0].soldAt.slice(0,19));
    expect(state.retest.next).toBe('return');
    expect(state.retest.xz.days.flatMap((day:any)=>day.rows)).toHaveLength(10);
    const practice={target:'practice',revision:state.revision,soldAt:new Date().toISOString()};
    const other=webcrypto.randomUUID();
    await post({...practice,clientId:other,batch:{id:other,position:1}}).expect(200);
    revision=(await http.get(url)).body.revision;
    await http.put(path).send({...input,posId:12,revision}).expect(200);
    await post({...practice,clientId:webcrypto.randomUUID(),batch:{id:other,position:2}}).expect(409);
  });

  it('archives nine expired IDs without resubmission and preserves the accepted receipt',async()=>{
    const url=path+'/offline';
    revision=(await http.get(url)).body.revision;
    revision=(await http.put(path).send({...input,posId:13,revision}).expect(200)).body.revision;
    await advance('register');
    const id=webcrypto.randomUUID();
    const soldAt=new Date(Date.now()-86400000+60000).toISOString();
    const first={clientId:id,target:'test',soldAt,batch:{id,position:1},revision,confirmTest:true};
    const ack=(await http.post(url).send(first).expect(200)).body;
    const count=received.length;
    const rows=Array.from({length:9},(_,i)=>({clientId:webcrypto.randomUUID(),soldAt,position:i+2}));
    const body={id,target:'test',revision,rows};
    const recover=(data:object)=>http.post(url+'/recovery').send(data);
    await recover({...body,confirmArchive:true}).expect(409);
    const future=Date.now()+120000;
    const clock=vi.spyOn(Date,'now').mockReturnValue(future);
    try{
      await recover({...body,revision:webcrypto.randomUUID()}).expect(409);
      await recover({...body,rows:rows.slice(1)}).expect(409);
      await recover({...body,target:'practice'}).expect(409);
      await recover({...body,rows:[rows[0],rows[0]]}).expect(409);
      const report=(await recover(body).expect(200)).body;
      expect(report.confirmed).toEqual([ack]);
      expect(report.rows).toEqual(rows);
      expect((await http.get(url)).body.archives).toEqual([]);
      const confirm={...body,confirmArchive:true};
      const saved=(await recover(confirm).expect(200)).body;
      expect(saved.archivedAt).toBeTruthy();
      expect((await recover(confirm).expect(200)).body).toEqual(saved);
      await recover({...confirm,rows:rows.slice(0,2)}).expect(409);
    }finally{clock.mockRestore()}
    const session=(await http.get(url)).body;
    expect(session.history).toEqual([ack]);
    expect(session.archives).toHaveLength(1);
    expect(session.canSend).toBe(true);
    await http.post(url).send({...first,clientId:rows[0].clientId,batch:{id,position:2}}).expect(409);
    expect(received).toHaveLength(count);
    const fresh=webcrypto.randomUUID();
    await http.post(url).send({...first,revision:session.revision,soldAt:new Date().toISOString(),
      clientId:fresh,batch:{id:fresh,position:1}}).expect(200);
    expect(received).toHaveLength(count+1);
    expect((await http.get(path)).body.profile.retest.runs).toHaveLength(2);
  });
});
