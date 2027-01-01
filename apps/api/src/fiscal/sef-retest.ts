import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { createPublicKey, X509Certificate } from 'node:crypto';
import { decodePosCoupon } from './atk/protobuf';
import { AtkClient, AtkError, atkBaseUrl } from './atk-client';
import { buildCoupons, createCsr, verifyBase64 } from './atk-protocol';
import { FiscalKeyStore } from './key-store';
import { checkSample, preflight, sampleCoupon, type DeveloperProfile } from './sef-preflight';

import {reports,sealDay,testDay,type Closure} from './sef-xz';
import { priceSnapshot, comparePrices, type PriceSnapshot, advanced, validAdvanced, simulate, totals, type Evidence, type EvidenceInput } from './sef-center';

type Mode = 'mock' | 'test';
type Step = 'register' | 'cash' | 'return' | 'card' | 'cancel' | 'mixed' | 'partial';
const steps: Step[] = ['cash', 'return', 'card', 'cancel'];
type Receipt = {
  paper?:{posBase64:string;signature:string;citizenBase64:string;citizenSignature:string;offline:boolean;daily:number}; issued?:string; snapshot?:PriceSnapshot; step: Exclude<Step,'register'>; coupon: string; reference: string; transaction: string; at: string };
type Run = { software: string; version: string; started: string; failures?: NonNullable<Device['last']>[]; evidence?: Evidence[]; receipts: Receipt[] };
type Stage = 'verify' | 'prepareCsr' | 'signCsr' | 'certificate' | 'prepareCoupon' | 'sendCoupon';
export type Outage={clientId:string;soldAt:string;target:'practice'|'test';batch?:{id:string;position:number}};
type Ack=Outage&{synced:string;coupon?:string;transaction?:string};
export type Recovery = {
  id:string; revision:string; target:Outage['target']; branch:number; pos:number;
  checkedAt:string; archivedAt?:string; confirmed:Ack[];
  rows:{clientId:string;soldAt:string;position:number}[];
};
type Device = {
  archives?:Recovery[];
  reconnects?:Ack[];
  batchCursor?:{initial:string;current:string};
  identity: string;
  keys?: { ref: string; publicKeyPem: string };
  certificate?: string;
  registered?: string;
  runs: Run[];
  closures?:Closure[];
  last?: { step: Step; at: string; status: 'pending' | 'rejected' | 'unknown' | 'failed'; message?: string;
    stage?: Stage; coupon?: string; http?: number; reason?: string };
};
export type Retests = Device[];

function mode(userId: string): Mode | null {
  if (!userId || process.env.SEF_TEST_USER_ID !== userId) return null;
  const base = atkBaseUrl('test');
  if (process.env.NODE_ENV === 'test' && process.env.FISCAL_PROVIDER === 'mock' &&
      /^http:\/\/127\.0\.0\.1:\d+$/.test(base)) return 'mock';
  return process.env.FISCAL_PROVIDER === 'sef-test' && base === 'https://fiskalizimi-test.atk-ks.org' ? 'test' : null;
}

const identity = (p: DeveloperProfile, env: Mode) =>
  JSON.stringify([env, p.personalNumber, BigInt(p.applicationId).toString(), p.branchId, p.posId]);

function next(d?: Device): Step {
  if (!d?.certificate) return 'register';
  const count = d.runs.at(-1)?.receipts.length ?? 0;
  return count===5?'partial':(steps[count]??'cash');
}

// Old receipts lack the signed payload. Recreate only the fixed sample lines.
function receiptPrices(p:DeveloperProfile,r:Receipt){
  if(r.snapshot)return r.snapshot;
  const id=BigInt(r.coupon),ref=BigInt(r.reference);
  const input=r.step==='mixed'||r.step==='partial'?advanced(p,r.step==='partial',id,ref)
    :sampleCoupon(p,steps.indexOf(r.step),id,ref);
  return input.items.map(i=>({name:i.name,price4:String(i.unitPrice4),quantity:String(i.quantity),totalCents:String(i.totalCents)}));
}

export function retestView(userId: string, p: DeveloperProfile, devices: Retests) {
  const env = mode(userId);
  const device = env && devices.find(d => d.identity === identity(p, env));
  if (!env || !device) return { mode: env, next: 'register', runs: [] };
  const runs=device.runs.slice().reverse().map(run=>({
    ...run,receipts:run.receipts.map(r=>{
      const {snapshot,paper,...receipt}=r;
      return {...receipt,printable:!!paper,fromPayload:!!snapshot,prices:receiptPrices(p,r)};
    }),
  }));
  return { mode: env, registered: device.registered, next: next(device), last: device.last, runs, xz:reports(device.runs,device.closures) };
}

// Only return a verified copy on an explicit request. Never sign reconstructed history.
export function receiptCopy(userId:string,p:DeveloperProfile,devices:Retests,coupon:string){
  const {device,env}=offlineDevice(userId,p,devices);
  const run=device.runs.find(run=>run.receipts.some(r=>r.coupon===coupon));
  const receipt=run?.receipts.find(r=>r.coupon===coupon);
  const paper=receipt?.paper;
  if(!run||!receipt?.transaction||!paper||!device.keys)throw new ConflictException('Mungon kuponi i nënshkruar për këtë provë.');
  try{
    const key=device.keys.publicKeyPem;
    if(!verifyBase64(paper.posBase64,paper.signature,key)||!verifyBase64(paper.citizenBase64,paper.citizenSignature,key))throw Error();
    const pos=decodePosCoupon(Buffer.from(paper.posBase64,'base64'));
    const {step,reference,transaction,issued}=receipt;
    const number=BigInt(coupon),ref=BigInt(reference);
    const extra=step==='mixed'||step==='partial';
    const data=extra?advanced(p,step==='partial',number,ref):sampleCoupon(p,steps.indexOf(step),number,ref);
    data.location=pos.Location;
    data.operatorId=pos.OperatorId;
    data.time=Number(pos.Time);
    data.verificationNo=pos.VerificationNo;
    const built=buildCoupons(data);
    if(issued!==new Date(data.time*1000).toISOString()||
      !(extra?validAdvanced(data,{...built,...paper},step==='partial'):checkSample(data,paper)))throw Error();
    return {env,coupon,reference,transaction,issued,daily:paper.daily,offline:paper.offline,
      software:run.software,version:run.version,operator:pos.OperatorId,location:pos.Location,
      branch:p.branchId,pos:p.posId,personalHint:'••••'+p.personalNumber.slice(-4),verification:pos.VerificationNo,
      kind:data.type,payment:data.payments[0].kind,amount:Number(pos.Total),vat:Number(pos.TotalTax),
      base:Number(pos.TotalNoTax),discount:Number(pos.TotalDiscount),
      items:data.items.map(i=>({name:i.name,unit:i.unit,qty:i.quantity,price:Number(i.unitPrice4),
        tax:i.tax,discount:Number(i.discountCents??0n),total:Number(i.totalCents)})),
      groups:pos.TaxGroups.map(g=>({letter:g.TaxRate,base:Number(g.TotalForTax),vat:Number(g.TotalTax)})),
      qr:paper.citizenBase64+'|'+paper.citizenSignature};
  }catch{throw new ConflictException('Nënshkrimi ose përmbajtja e kuponit nuk përputhet.')}
}

// After an interrupted test batch leave the original return available, but
// allow the next explicitly confirmed offline batch to start its own run.
function recoveredCash(d:Device){
  const run=d.runs.at(-1);
  const last=d.reconnects?.at(-1);
  return !!last?.coupon && run?.receipts.length===1 && run.receipts[0].step==='cash' &&
    run.receipts[0].coupon===last.coupon && d.archives?.some(a=>a.id===last.batch?.id);
}

export function offlineDevice(userId:string,p:DeveloperProfile,devices:Retests){
  const env=mode(userId);
  if(!env)throw new ForbiddenException('Prova personale nuk është aktivizuar.');
  const device=devices.find(d=>d.identity===identity(p,env));
  if(!device?.certificate)throw new ConflictException('Regjistro POS-in e provës te profili SEF.');
  const closed=device.closures?.some(c=>c.day===testDay(new Date().toISOString()));
  const blocked=device.last?.status==='unknown'||device.last?.status==='pending';
  return {device,env,closed:!!closed,canSend:!closed&&!blocked&&(next(device)==='cash'||!!recoveredCash(device))};
}

export function closeTestDay(userId:string,p:DeveloperProfile,devices:Retests,day:string){
  const env=mode(userId);
  if(!env)throw new ForbiddenException();
  const device=devices.find(d=>d.identity===identity(p,env));
  if(!device)throw new ConflictException('Nuk ka POS prove për këtë profil.');
  checkNotSending(devices);
  sealDay(device,day);
}

export function checkNotSending(devices: Retests) {
  if (devices.some(d => d.last?.status === 'pending' && Date.now() - Date.parse(d.last.at) < 120_000)) {
    throw new ConflictException('Dërgimi është në proces. Rifresko faqen pas përfundimit.');
  }
}

function certificateMatches(d: Device, certificate: string) {
  const cert = new X509Certificate(certificate);
  if (!cert.publicKey.equals(createPublicKey(d.keys!.publicKeyPem)) ||
      Date.now() < Date.parse(cert.validFrom) || Date.now() > Date.parse(cert.validTo)) {
    throw new Error('Invalid POS certificate');
  }
}

// The controller commits a new profile revision BEFORE each irreversible request.
// An uncertain result never enters a background queue or repeats on refresh.
export async function performStep(
  userId: string, p: DeveloperProfile, devices: Retests, step: Step,
  checkpoint: () => Promise<void>, reserveCoupon: () => Promise<bigint>, atk: AtkClient, store: FiscalKeyStore, outage?:Outage,
) {
  const env = mode(userId);
  if (!env) throw new ForbiddenException('Ritestimi nuk është aktiv për këtë llogari.');
  checkNotSending(devices);
  const id = identity(p, env);
  let d = devices.find(device => device.identity === id);
  if (!d) {
    d = { identity: id, runs: [] };
    devices.push(d);
  }
  if (d.last?.status === 'unknown' || d.last?.status === 'pending') {
    throw new ConflictException('Rezultat i paqartë. Verifiko testimet në portalin e ATK para një prove të re me POS tjetër.');
  }
  if(d.closures?.some(c=>c.day===testDay(new Date().toISOString())))
    throw new ConflictException('Dita testuese e këtij POS-i është mbyllur me Z. Vazhdo ditën tjetër.');
  if(outage&&(step!=='cash'||outage.target!=='test'||d.closures?.some(c=>c.day===testDay(outage.soldAt))))
    throw new ConflictException('Kontrollo hapin dhe ditën e shitjes së provës.');
  const current = d.runs.at(-1);
  const count=current?.receipts.length??0;
  const extra=step==='mixed'||step==='partial';
  // A validated continuation gets a separate cash run. Never overwrite the preceding sale.
  const continuation=!!outage?.batch && (outage.batch.position>1||recoveredCash(d)) && step==='cash' && count===1 && current?.receipts[0].step==='cash';
  if (step==='mixed' ? count!==4 : !continuation && step !== next(d)) throw new ConflictException('Hapi nuk përputhet me ecurinë e provës. Rifresko faqen.');
  const local = await preflight(p);
  if (!local.csr || !local.steps.every(s => s.signatures && s.payload)) {
    throw new BadRequestException('Kontrolli teknik dështoi. Asgjë nuk u dërgua.');
  }
  const at = new Date().toISOString();
  if (current && (extra || count < steps.length) &&
      (current.version !== p.version || current.software !== p.software)) {
    throw new ConflictException('Përfundo serinë me versionin dhe emrin fillestar ose përdor një POS tjetër prove.');
  }
  let stage: Stage = step === 'register' ? 'verify' : 'prepareCoupon';
  d.last = { step, at, stage, status: 'pending' };
  await checkpoint();
  let submitted = false;
  try {
    if (step === 'register') {
      const ids = { branch_id: p.branchId, pos_id: p.posId, application_id: Number(p.applicationId) };
      const v = await atk.verify('test', p.personalNumber, { ...ids, fiscalization_no: p.fiscalizationNo });
      if (!v?.business_name?.trim() || !v.verification_code?.trim()) throw new Error('Invalid verification');
      stage = 'prepareCsr';
      if (!d.keys) {
        d.keys = await store.create('SEF TEST POS ' + p.posId);
        await checkpoint();
      }
      const keys = d.keys;
      const csr = await createCsr(data => store.sign(keys.ref, data), keys.publicKeyPem, {
        nui: p.personalNumber, posId: String(p.posId), branchId: String(p.branchId), businessName: v.business_name,
      });
      stage = 'signCsr';
      d.last.stage = stage;
      await checkpoint();
      submitted = true;
      const signed = await atk.signCsr('test', {
        ...ids, business_id: Number(p.personalNumber), business_name: v.business_name, verification_code: v.verification_code, csr,
      });
      stage = 'certificate';
      certificateMatches(d, signed.signed_certificate);
      d.certificate = signed.signed_certificate;
      d.registered = new Date().toISOString();
    } else {
      certificateMatches(d, d.certificate!);
      let run = current;
      if (!run || continuation || (!extra && count >= steps.length)) {
        run = { software: p.software, version: p.version, started: at, receipts: [] };
        d.runs.push(run);
      }
      // A sale can predate this migration, a failed attempt or another POS's receipt.
      const original = step === 'return' ? 'cash' : step === 'cancel' ? 'card' : step==='partial'?'mixed':null;
      const reference = original ? run.receipts.find(r => r.step === original)?.coupon : '0';
      if (!reference || (original && BigInt(reference) <= 0n)) throw new Error('Missing sale');
      const number=await reserveCoupon();
      const input = extra ? advanced(p,step==='partial',number,BigInt(reference))
        : sampleCoupon(p, run.receipts.length, number, BigInt(reference));
      if(outage)input.time=Math.floor(Date.parse(outage.soldAt)/1000);
      d.last.coupon = String(input.couponId);
      const built = buildCoupons(input);
      if (!(extra ? validAdvanced(input,built,step==='partial') : checkSample(input, built))) throw new Error('Invalid SEF sample');
      const signature = await store.signBase64(d.keys!.ref, built.posBase64);
      if (!verifyBase64(built.posBase64, signature, d.keys!.publicKeyPem)) throw new Error('Invalid signature');
      const citizenSignature=await store.signBase64(d.keys!.ref,built.citizenBase64);
      if(!verifyBase64(built.citizenBase64,citizenSignature,d.keys!.publicKeyPem))throw Error('Invalid citizen signature');
      const issued=new Date(input.time*1000).toISOString();
      const day=testDay(issued);
      const daily=1+d.runs.reduce((n,r)=>n+r.receipts.filter(item=>testDay(item.issued??item.at)===day).length,0);
      const paper={posBase64:built.posBase64,signature,citizenBase64:built.citizenBase64,citizenSignature,offline:!!outage,daily};
      stage = 'sendCoupon';
      d.last.stage = stage;
      await checkpoint();
      submitted = true;
      const response = await atk.sendCoupon('test', built.posBase64, signature);
      if(outage)(d.reconnects??=[]).push({...outage,synced:new Date().toISOString(),coupon:String(input.couponId),transaction:response.transactionNo});
      run.receipts.push({ step, issued,paper, snapshot:priceSnapshot(built.posBase64), coupon: String(input.couponId), reference: String(input.referenceNo),
        transaction: response.transactionNo, at: new Date().toISOString() });
    }
    delete d.last;
  } catch (err) {
    if (err instanceof ConflictException) throw err;
    const rejected = err instanceof AtkError && err.permanent;
    const status = rejected ? 'rejected' : submitted ? 'unknown' : 'failed';
    const message = rejected ? 'Kërkesa u refuzua.'
      : submitted ? 'Pranimi nuk u konfirmua. Kontrollo portalin e ATK. Për të shmangur dublikimin, ky POS nuk ridërgon.'
      : 'Hapi nuk përfundoi. Kontrollo lidhjen, konfigurimin dhe certifikatën e provës.';
    d.last = { step, at, status, message, stage, coupon: d.last?.coupon,
      http: err instanceof AtkError ? err.status : undefined,
      reason: err instanceof AtkError ? err.safeReason : undefined };
    const run=d.runs.at(-1);
    if(step!=='register' && run && (extra||run.receipts.length<steps.length)){
      (run.failures??=[]).push({...d.last});
    }
  }
  await checkpoint();
}

export function recordEvidence(userId:string,p:DeveloperProfile,devices:Retests,started:string,input:EvidenceInput){
  checkNotSending(devices);
  const env=mode(userId);
  if(!env)throw new ForbiddenException();
  const device=devices.find(d=>d.identity===identity(p,env));
  const run=device?.runs.find(r=>r.started===started);
  if(!run)throw new ConflictException('Seria nuk u gjet');
  const at=new Date().toISOString();
  let event:Evidence;
  if(input.kind==='prices'){
    const r=run.receipts.find(r=>r.coupon===input.coupon);
    if(!r)throw new ConflictException('Kuponi nuk i përket kësaj serie');
    event={...input,at,...comparePrices(receiptPrices(p,r),input,!!r.snapshot)};
  }else if(input.kind==='portal'){
    const r=run.receipts.find(r=>r.coupon===input.coupon);
    if(!r)throw new ConflictException('Kuponi nuk i përket kësaj serie');
    const [total,vat,discount]=totals[r.step];
    const type=r.step==='partial'||r.step==='return'?'return':r.step==='cancel'?'cancel':'sale';
    const differences=[input.transaction!==r.transaction&&'transaksioni',input.type!==type&&'lloji',
      input.total!==total&&'totali',input.vat!==vat&&'TVSH',input.discount!==discount&&'zbritja'].filter(Boolean);
    event={...input,at,ok:!differences.length,details:differences.join(', ')||'Përputhet'};
  }else if(input.kind==='offline'){
    if(run.software!==p.software||run.version!==p.version)throw new ConflictException('Versioni ndryshon nga seria');
    const result=simulate(p);
    event={...input,at,ok:result.ok,details:`Në pritje ${result.waiting} · Përpunuar ${result.processed} · Përsëritje të ndaluara ${result.duplicate} · Mbetur ${result.remaining}`};
  }else event={...input,at,ok:input.passed,details:input.note};
  (run.evidence??=[]).push(event);
}
