import {api} from '@/lib/api';
import {queue} from '@/lib/offline-vault';
import type {OfflineSale} from '@/lib/offline-pos';

export const endpoint='/sef/developer/offline';
export const slot='sef:personal:v1';
export type Target='practice'|'test';
type Batch={id:string;position:number};
export type Ack={clientId:string;soldAt:string;target:Target;batch?:Batch;synced:string;coupon?:string;transaction?:string;replayed?:boolean};
export type Controls={
  delay:number; simulate:boolean; paused:boolean; lost:boolean;
  attempts:number; replays:number; nextAt:number;
};
export const defaults:Controls={delay:0,simulate:false,paused:false,lost:false,attempts:0,replays:0,nextAt:0};
export type Pending=OfflineSale & {sef:{target:Target;revision:string;batch?:Batch;controls?:Controls}};
export const read=async()=> (await queue(slot)) as Pending[];
const summaryKey='sef:sync-summary:v1';

export function lastStats(id:string){
  try{
    const stats=JSON.parse(localStorage.getItem(summaryKey)??'null');
    if(stats?.id===id)return stats as Controls;
  }catch{/* The server history remains available without local counters. */}
}

// The encrypted queue head owns the batch state. Only the short IndexedDB
// mutation is locked here so another tab can pause during a network request.
function updateHead(expected:string,edit:(head:Pending,controls:Controls,rows:Pending[])=>Pending[]){
  return queue(slot,items=>{
    const rows=items as Pending[];
    if(rows[0]?.clientId!==expected)return rows;
    return edit(rows[0],{...defaults,...rows[0].sef.controls},rows);
  });
}

export function pauseBatch(sale:Pending,paused:boolean){
  const id=sale.sef.batch?.id??sale.clientId;
  return queue(slot,items=>{
    const head=items[0] as Pending|undefined;
    if(head && (head.sef.batch?.id??head.clientId)===id)
      head.sef.controls={...defaults,...head.sef.controls,paused};
    return items;
  });
}

export async function sync(expected:string){
  return navigator.locks.request('sef:personal:sync',async()=>{
    const [first]=await read();
    if(!first||first.clientId!==expected||!navigator.onLine||Date.now()-Date.parse(first.soldAt)>86400000)return;
    const current=first.sef.controls;
    if(current?.paused||(current?.nextAt??0)>Date.now())return;
    let started=false;
    await updateHead(expected,(head,state,rows)=>{
      if(!state.paused&&state.nextAt<=Date.now()&&navigator.onLine){
        head.sef.controls={...state,attempts:state.attempts+1};
        started=true;
      }
      return rows;
    });
    if(!started)return;
    const {clientId,soldAt,sef:{revision,target,batch}}=first;
    const result=await api<Ack>(endpoint,{method:'POST',signal:AbortSignal.timeout(45000),
      json:{clientId,soldAt,revision,target,batch,...(target==='test'?{confirmTest:true}:{})}});
    if(result.batch?.id!==batch?.id||result.batch?.position!==batch?.position||result.clientId!==clientId||result.soldAt!==soldAt||result.target!==target||!result.synced||
      (target==='test'&&(!result.transaction||!result.coupon)))
      throw Error('Konfirmimi është i paplotë. Prova mbetet në pajisje.');
    let accepted=false;
    await updateHead(expected,(head,state,rows)=>{
      if(state.simulate&&!state.lost&&!result.replayed){
        // Drop one confirmed response locally. The server already committed
        // the sale. Resume must replay exactly this ID before advancing.
        head.sef.controls={...state,lost:true,paused:true};
        return rows;
      }
      if(result.replayed)state.replays++;
      accepted=true;
      rows.shift();
      if(rows.length){
        rows[0].sef.controls={...state,nextAt:Date.now()+state.delay*1000};
      }else if(batch){
        try{localStorage.setItem(summaryKey,JSON.stringify({...state,id:batch.id}))}catch{/* optional counters */}
      }
      return rows;
    });
    return accepted?result:undefined;
  });
}
