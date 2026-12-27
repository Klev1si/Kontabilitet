import { ConflictException } from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { decodePosCoupon, decodeCitizenCoupon } from './atk/protobuf';
import { buildCoupons, newKeyPair, signBase64, verifyBase64, type CouponData } from './atk-protocol';
import { sampleCoupon, type DeveloperProfile } from './sef-preflight';

export const totals = {
  cash: [190,22,10], return: [190,22,10], card: [20,3,0], cancel: [20,3,0],
  mixed: [290,22,10], partial: [100,15,0],
} as const;

export function advanced(p:DeveloperProfile, partial:boolean, number:bigint, reference:bigint){
  const sale=sampleCoupon(p,0,number,reference);
  // Three units at 0.3333 round to one euro. Return only the original 18% line.
  sale.items.unshift({name:'Provë 0%',unit:'copë',quantity:3,unitPrice4:3333n,totalCents:100n,tax:'0',type:'TT'});
  if(partial){
    sale.type='return';
    sale.items=sale.items.slice(2);
  }
  sale.payments[0].amountCents=partial?100n:290n;
  return sale;
}

export function validAdvanced(input:CouponData,built:ReturnType<typeof buildCoupons>,partial:boolean){
  const common={
    BusinessId:input.businessId,CouponId:input.couponId,BranchId:input.branchId,PosId:input.posId,
    VerificationNo:input.verificationNo,Time:BigInt(input.time),Type:partial?3:1,
    Total:partial?100n:290n,TotalTax:partial?15n:22n,TotalNoTax:partial?85n:268n,
    TaxGroups:[
      {TaxRate:'C',TotalForTax:100n,TotalTax:0n},
      {TaxRate:'D',TotalForTax:83n,TotalTax:7n},
      {TaxRate:'E',TotalForTax:85n,TotalTax:15n},
    ].slice(partial?2:0),
  };
  const expected={...common,Location:input.location,OperatorId:input.operatorId,ApplicationId:input.applicationId,
    ReferenceNo:input.referenceNo,TransactionNo:0n,TotalDiscount:partial?0n:10n,
    Payments:[{Type:1,Amount:common.Total}],
    Items:[
      {Name:'Provë 0%',Unit:'copë',Price:3333n,Quantity:3,Total:100n,TaxRate:'C',Type:'TT'},
      {Name:'Provë A',Unit:'copë',Price:5000n,Quantity:2,Total:90n,TaxRate:'D',Type:'TT'},
      {Name:'Provë B',Unit:'copë',Price:10000n,Quantity:1,Total:100n,TaxRate:'E',Type:'TT'},
    ].slice(partial?2:0)};
  return (partial?input.referenceNo>0n:input.referenceNo===0n)
    && isDeepStrictEqual(decodePosCoupon(Buffer.from(built.posBase64,'base64')),expected)
    && isDeepStrictEqual(decodeCitizenCoupon(Buffer.from(built.citizenBase64,'base64')),common);
}

// In-memory transport only. No persistent POS keys, real coupon numbers or ATK client.
export function simulate(p:DeveloperProfile){
  const keys=newKeyPair();
  const queue=new Map<string,string>();
  const accepted=new Set<string>();
  const trace:string[]=[];
  for(const partial of [false,true]){
    const input=advanced(p,partial,partial?2n:1n,partial?1n:0n);
    const built=buildCoupons(input);
    if(!validAdvanced(input,built,partial))throw new ConflictException('Kontrolli i përmbajtjes dështoi');
    queue.set(built.posBase64,signBase64(built.posBase64,keys.privateKeyPem));
  }
  let duplicate=0;
  function flush(online:boolean,loseReply=false){
    for(const [body,signature] of queue){
      if(!online)break;
      if(!verifyBase64(body,signature,keys.publicKeyPem))throw new ConflictException('Nënshkrimi dështoi');
      const id=String(decodePosCoupon(Buffer.from(body,'base64')).CouponId);
      if(!accepted.has(id)){accepted.add(id);trace.push(id)}
      else duplicate++;
      // First response is lost after acceptance. The sender still has both items.
      if(loseReply)break;
      queue.delete(body);
    }
  }
  flush(false);
  const waiting=queue.size;
  flush(true,true);
  flush(true);
  return {waiting,duplicate,processed:trace.length,remaining:queue.size,ok:duplicate===1&&waiting===2&&trace.join(',')==='1,2'&&!queue.size};
}

const cents=z.number().int().nonnegative().max(99999999);
const decimal4=z.string().trim().regex(/^\d{1,9}([.,]\d{1,4})?$/);
export const evidenceSchema=z.discriminatedUnion('kind',[
  z.strictObject({kind:z.literal('offline')}),
  z.strictObject({kind:z.literal('prices'),coupon:z.string().regex(/^\d{1,20}$/),
    items:z.array(z.strictObject({name:z.string().min(1).max(64),price:decimal4,quantity:decimal4,total:decimal4})).min(1).max(10)}),
  z.strictObject({kind:z.enum(['qr','xz','network','daily']),passed:z.boolean(),note:z.string().trim().min(3).max(360)}),
  z.strictObject({kind:z.literal('portal'),coupon:z.string().regex(/^\d{1,20}$/),transaction:z.string().regex(/^\d{1,20}$/),
    total:cents,vat:cents,discount:cents,type:z.enum(['sale','return','cancel'])}),
]);
export type EvidenceInput=z.infer<typeof evidenceSchema>;
export type Evidence=EvidenceInput & {at:string;ok:boolean;details:string};

export function priceSnapshot(posBase64:string){
  return decodePosCoupon(Buffer.from(posBase64,'base64')).Items.map(i=>({
    name:i.Name,price4:String(i.Price),quantity:String(i.Quantity),totalCents:String(i.Total),
  }));
}
export type PriceSnapshot=ReturnType<typeof priceSnapshot>;

function scaled(value:string){
  const [whole,fraction='']=value.split(/[.,]/);
  return BigInt(whole+fraction.padEnd(4,'0'));
}
function display(n:bigint){
  return String(n/10000n)+','+String(n%10000n).padStart(4,'0');
}

export function comparePrices(expected:PriceSnapshot,input:Extract<EvidenceInput,{kind:'prices'}>,saved:boolean){
  if(expected.length!==input.items.length||new Set(input.items.map(i=>i.name)).size!==expected.length)
    throw new ConflictException('Plotëso çdo artikull të kuponit vetëm një herë.');
  let ok=true;
  const lines=expected.map(item=>{
    const observed=input.items.find(i=>i.name===item.name);
    if(!observed)throw new ConflictException('Artikulli nuk i përket kuponit.');
    const price=BigInt(item.price4);
    const shown=scaled(observed.price);
    const total=BigInt(item.totalCents)*100n;
    const issues:string[]=[];
    if(shown!==price)issues.push(shown===price*100n?'çmimi ×100':'çmimi');
    if(scaled(observed.quantity)!==scaled(item.quantity))issues.push('sasia');
    if(scaled(observed.total)!==total)issues.push('totali');
    if(issues.length)ok=false;
    return `${item.name} · Price=${price}, Total=${item.totalCents} · Klemora ${display(price)} € × ${item.quantity}, total ${display(total)} € · Portali ${observed.price} × ${observed.quantity}, total ${observed.total} · ${issues.length?'Dallime në '+issues.join(', '):'Përputhet'}`;
  });
  const source=saved?'Nga kuponi i nënshkruar':'Rindërtim sipas skenarit';
  return {ok,details:[source,...lines].join('\n')};
}
