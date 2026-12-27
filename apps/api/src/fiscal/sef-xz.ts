import {ConflictException} from '@nestjs/common';
import {totals,type Evidence} from './sef-center';

const clock=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Belgrade'});
export const testDay=(at:string)=>clock.format(new Date(at));

type Step=keyof typeof totals;
type Run={
  started:string;software:string;version:string;evidence?:Evidence[];
  receipts:{step:Step;coupon:string;transaction:string;reference:string;at:string;issued?:string}[];
};

// Gross and VAT cents per group in the six fixed, validated personal samples.
const groups:Record<Step, [number,number,number][]>={
  cash:[[8,90,7],[18,100,15]],return:[[8,90,7],[18,100,15]],
  card:[[18,20,3]],cancel:[[18,20,3]],
  mixed:[[0,100,0],[8,90,7],[18,100,15]],partial:[[18,100,15]],
};

export function reportRows(runs:Run[]){
  return runs.flatMap(run=>{
    const portal=new Map<string,boolean>(),prices=new Map<string,boolean>();
    for(const e of run.evidence??[]){
      if(e.kind==='portal')portal.set(e.coupon,e.ok);
      if(e.kind==='prices')prices.set(e.coupon,e.ok);
    }
    return run.receipts.map(r=>{
      const [gross,vat,discount]=totals[r.step];
      const kind:'sale'|'return'|'cancel'=r.step==='cancel'?'cancel':r.step==='return'||r.step==='partial'?'return':'sale';
      const payment:'cash'|'card'=r.step==='card'||r.step==='cancel'?'card':'cash';
      return {day:testDay(r.issued??r.at),at:r.issued??r.at,started:run.started,software:run.software,version:run.version,
        coupon:r.coupon,transaction:r.transaction,reference:r.reference,step:r.step,kind,payment,gross,vat,discount,
        matched:portal.get(r.coupon)??null,prices:prices.get(r.coupon)??null};
    });
  });
}
type Rows=ReturnType<typeof reportRows>;
const amounts=()=>({count:0,sales:0,returns:0,cancellations:0,net:0,vat:0,discount:0});

export function summarize(rows:Rows){
  const total=amounts();
  const payments={cash:amounts(),card:amounts()};
  const tax=[0,8,18].map(rate=>({rate,base:0,vat:0,gross:0}));
  let matched=0,differences=0,priceIssues=0,pricesChecked=0;
  for(const r of rows){
    const sign=r.kind==='sale'?1:-1;
    for(const a of [total,payments[r.payment]]){
      a.count++;
      a[r.kind==='sale'?'sales':r.kind==='return'?'returns':'cancellations']+=r.gross;
      a.net+=sign*r.gross;
      a.vat+=sign*r.vat;
      a.discount+=sign*r.discount;
    }
    for(const [rate,gross,vat] of groups[r.step]){
      const group=tax.find(t=>t.rate===rate)!;
      group.gross+=sign*gross;
      group.vat+=sign*vat;
      group.base+=sign*(gross-vat);
    }
    if(r.matched)matched++;
    if(r.matched===false)differences++;
    if(r.prices!==null)pricesChecked++;
    if(r.prices===false)priceIssues++;
  }
  if(tax.reduce((s,t)=>s+t.gross,0)!==total.net||tax.reduce((s,t)=>s+t.vat,0)!==total.vat)
    throw new ConflictException('Grupet e TVSH-së nuk përputhen me totalet e provës.');
  return {total,payments,tax,matched,differences,pricesChecked,priceIssues,rows};
}

export type Closure=ReturnType<typeof summarize>&{day:string;closed:string;number:number};

export function reports(runs:Run[],history:Closure[]=[]){
  const rows=reportRows(runs);
  const days=new Map<string,Rows>(),series=new Map<string,Rows>();
  for(const r of rows){
    for(const [map,key] of [[days,r.day],[series,r.started]] as const){
      if(!map.has(key))map.set(key,[]);
      map.get(key)!.push(r);
    }
  }
  return {
    today:testDay(new Date().toISOString()),
    days:Array.from(days,([day,items])=>({day,...summarize(items)})).sort((a,b)=>b.day.localeCompare(a.day)),
    series:Array.from(series,([started,items])=>({started,...summarize(items)})),
    history:history.slice().reverse(),
  };
}

export function sealDay(device:{runs:Run[];closures?:Closure[];last?:{status:string}},day:string){
  if(device.last?.status==='pending'||device.last?.status==='unknown')
    throw new ConflictException('Ka një dërgim të pakonfirmuar. Verifikoje para mbylljes.');
  const closed=new Date().toISOString();
  if(device.closures?.some(c=>c.day===day))throw new ConflictException('Raporti Z ekziston për këtë ditë.');
  const rows=reportRows(device.runs).filter(r=>r.day===day);
  if(!rows.length||day>testDay(closed))throw new ConflictException('Dita nuk ka kuponë të vlefshëm.');
  if(new Set(rows.map(r=>r.coupon)).size!==rows.length||new Set(rows.map(r=>r.transaction)).size!==rows.length)
    throw new ConflictException('Kontrollo kuponët ose transaksionet e përsëritura.');
  const history=device.closures??=[];
  history.push({day,closed,number:history.length+1,...summarize(rows)});
}
