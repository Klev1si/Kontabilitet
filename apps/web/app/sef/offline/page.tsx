'use client';

import {useEffect,useState} from 'react';
import {api,ApiError} from '@/lib/api';
import {queue,onQueueChange} from '@/lib/offline-vault';
import {newClientId,type OfflineSale} from '@/lib/offline-pos';

const endpoint='/sef/developer/offline';
// Deliberately outside the UUID namespace used by business queues.
const slot='sef:personal:v1';
type Target='practice'|'test';
type Ticket={clientId:string;soldAt:string;target:Target};
type Pending=OfflineSale & {sef:{target:Target;revision:string}};
type Ack=Ticket & {synced:string;coupon?:string;transaction?:string};
type Session={revision:string;branch:number;pos:number;closed:boolean;canSend:boolean;env:'test'|'mock';history:Ack[]};
const time=(s:string)=>new Date(s).toLocaleString('sq-AL',{timeZone:'Europe/Belgrade'});
const targetName=(target:Target)=>target==='practice'?'Vetëm Klemora':'ATK Test';
const read=async()=> (await queue(slot))[0] as Pending|undefined;

async function prepareShell(){
  if(!navigator.serviceWorker||!navigator.locks||!crypto.subtle||!window.indexedDB)
    throw Error('Përdor Chrome ose Edge të përditësuar në HTTPS.');
  const registration=await navigator.serviceWorker.register('/sw.js');
  await registration.update().catch(()=>undefined);
  await navigator.serviceWorker.ready;
  const worker=navigator.serviceWorker.controller;
  if(!worker)throw Error('Rifresko faqen me internet për të aktivizuar ruajtjen lokale.');
  await new Promise<void>((resolve,reject)=>{
    const channel=new MessageChannel();
    const timer=setTimeout(()=>{channel.port1.close();reject(Error('Rifresko faqen dhe përsërit përgatitjen.'))},15000);
    channel.port1.onmessage=e=>{
      clearTimeout(timer);channel.port1.close();
      if(e.data===true)resolve();
      else reject(Error('Ruajtja e faqes dështoi. Kontrollo hapësirën dhe lidhjen.'));
    };
    worker.postMessage('prepare-sef',[channel.port2]);
  });
}

async function sync(){
  return navigator.locks.request('sef:personal:sync',async()=>{
    const sale=await read();
    if(!sale)return;
    const {clientId,soldAt,sef:{revision,target}}=sale;
    const result=await api<Ack>(endpoint,{method:'POST',signal:AbortSignal.timeout(45000),
      json:{clientId,soldAt,revision,target,...(target==='test'?{confirmTest:true}:{})}});
    if(result.clientId!==clientId||result.soldAt!==soldAt||result.target!==target||!result.synced||
      (target==='test'&&(!result.transaction||!result.coupon)))
      throw Error('Konfirmimi është i paplotë. Prova mbetet në pajisje.');
    await queue(slot,rows=>rows.filter(r=>r.clientId!==clientId));
    return result;
  });
}

export default function OfflineLab(){
  const [online,setOnline]=useState(true);
  const [unreachable,setUnreachable]=useState(false);
  const [session,setSession]=useState<Session>();
  const [pending,setPending]=useState<Pending>();
  const [ready,setReady]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [target,choose]=useState<Target>('practice');
  const [ack,setAck]=useState<Ack>();
  const [stop,block]=useState(false);

  async function refresh(){
    const local=await read();
    setPending(local);
    if(navigator.onLine&&!local)setSession(await api<Session>(endpoint,{cache:'no-store',signal:AbortSignal.timeout(12000)}));
  }
  useEffect(()=>{
    const update=()=>{
      setOnline(navigator.onLine);
      setUnreachable(false);
      refresh().catch(e=>setError(e.message));
    };
    update();
    const off=onQueueChange(()=>{read().then(setPending).catch(e=>setError(e.message))});
    window.addEventListener('online',update);
    window.addEventListener('offline',update);
    return ()=>{off();window.removeEventListener('online',update);window.removeEventListener('offline',update)};
  },[]);

  async function task(action:()=>Promise<void>){
    setBusy(true);setError('');
    try{await action()}catch(e){
      setError(e instanceof TypeError?'Serveri nuk arrihet. Mbaje faqen hapur dhe kontrollo lidhjen.':(e as Error).message);
      if(e instanceof ApiError&&e.status<500)block(true);
    }finally{setBusy(false)}
  }

  async function send(){
    const result=await sync();
    if(result)setAck(result);
    setReady(false);choose('practice');
    await refresh();
  }
  useEffect(()=>{
    if(!online||!pending||stop)return;
    let running=false;
    const attempt=async()=>{
      if(running||!navigator.onLine)return;
      running=true;
      try{await task(send)}finally{running=false}
    };
    void attempt();
    const timer=setInterval(attempt,15000);
    return ()=>clearInterval(timer);
  },[online,pending?.clientId,stop]);

  async function prepare(){
    setReady(false);setAck(undefined);block(false);choose('practice');
    await prepareShell();
    await refresh();
    setReady(true);
  }

  async function probe(){
    try{
      await api<Session>(endpoint,{cache:'no-store',signal:AbortSignal.timeout(5000)});
      setUnreachable(false);
      setError('Klemora ende arrihet. Shkëpute rrjetin para ruajtjes.');
    }catch(e){
      if(e instanceof ApiError)throw e;
      setUnreachable(true);
    }
  }

  async function save(){
    if(!session||!ready||(navigator.onLine&&!unreachable)||pending)return;
    if(target==='test'&&(!session.canSend||!window.confirm(
      `ATK Test · Dega ${session.branch} · POS ${session.pos}\nKur të rilidhet kjo faqe, do të nënshkruhet dhe dërgohet automatikisht NJË shitje prove 1,90 €. Fillon seri të re. Të vazhdohet?`)))return;
    const row:Pending={clientId:newClientId(),deviceId:slot,deviceName:'SEF',soldAt:new Date().toISOString(),
      sef:{target,revision:session.revision},items:[
        {itemId:null,name:'Provë A',quantity:'2',unitPrice:'0.5000',tax:'8',discountPercent:'10'},
        {itemId:null,name:'Provë B',quantity:'1',unitPrice:'1.0000',tax:'18'},
      ],payments:[{kind:'cash',amount:'1.90'}],total:'1.90'};
    const rows=await queue(slot,old=>old.length?old:[row]);
    setPending(rows[0] as Pending);setReady(false);setUnreachable(false);block(false);
  }
  async function discard(){
    if(!pending||!window.confirm('Hiq vetëm kopjen lokale? Kontrollo fillimisht historikun e SEF dhe portalin. Kjo nuk anulon një kupon të pranuar.'))return;
    await navigator.locks.request('sef:personal:sync',()=>queue(slot,rows=>rows.filter(r=>r.clientId!==pending.clientId)));
    block(false);setReady(false);await refresh();
  }
  return <main id="sef-offline-lab" className="mx-auto max-w-2xl p-4 space-y-4 break-words">
    <a href="/sef" className="underline">← Qendra e testimit ATK</a>
    <h1 className="text-2xl font-semibold">Prova praktike pa internet</h1>
    <p role="status">{unreachable?'Klemora nuk arrihet':online?'Shfletuesi ka rrjet':'Pa rrjet'} · {pending?'1 në pritje':'0 në pritje'}</p>
    <p>Shitje prove 1,90 € me para në dorë. Ruhet në këtë shfletues deri në konfirmim. Nuk prek kontabilitetin ose stokun.</p>
    {error&&<p role="alert" className="card text-red-700">{error}</p>}
    {busy&&<p>Duke përpunuar…</p>}
    {pending?<section className="card space-y-3">
      <h2 className="font-semibold">Ruajtur në pajisje · {targetName(pending.sef.target)}</h2>
      <p>{time(pending.soldAt)} · 1,90 € · ID {pending.clientId}</p>
      <p>Rihap këtë adresë pa internet në të njëjtin shfletues. Kontrollo ID-në dhe rikthe rrjetin me faqen hapur. Mos fshi të dhënat e shfletuesit.</p>
      {online&&!stop&&<p>Sinkronizimi automatik është aktiv. Nëse lidhja dështon, riprovohet çdo 15 sekonda.</p>}
      {stop&&<><p>Sinkronizimi automatik u ndal. Verifiko profilin dhe historikun para se të vazhdosh.</p>
        <button className="btn" disabled={!online||busy} onClick={()=>block(false)}>Riprovo të njëjtën ID</button>
        <button className="btn-secondary" disabled={busy} onClick={()=>void task(discard)}>Hiq kopjen lokale</button></>}
    </section>:<>
      {ack&&<section className="card space-y-2" role="status">
        <strong>Sinkronizuar · {targetName(ack.target)}</strong>
        <p>ID {ack.clientId} · {time(ack.synced)}</p>
        <p>{ack.transaction?'Kuponi '+ack.coupon+' · Transaksioni '+ack.transaction:'Prova u konfirmua nga Klemora pa dërgim te ATK.'}</p>
      </section>}
      <section className="card space-y-3">
        {session&&<p>Dega {session.branch} · POS {session.pos} · {session.closed?'Dita është mbyllur me Z':'Profili personal'}</p>}
        {!ready?<><p>1. Përgatite faqen me internet. Mbaje të hapur deri sa ta ruash provën.</p>
          <button className="btn" disabled={busy||!online} onClick={()=>void task(prepare)}>Përgatit provën</button></>:<>
          <h2 className="font-semibold">Faqja është gati për punë pa internet</h2>
          <label className="block">Destinacioni<select className="input" value={target} disabled={!online||unreachable} onChange={e=>choose(e.target.value as Target)}>
            <option value="practice">Vetëm Klemora · pa dërgim te ATK</option>
            {session?.canSend&&session.env==='test'&&<option value="test">ATK Test · shitje 1,90 €</option>}
          </select></label>
          {!session?.canSend&&<p>ATK Test kërkon POS të hapur dhe hapin e shitjes me para në dorë.</p>}
          <p>2. Shkëpute internetin. Kur shfletuesi të tregojë “Pa rrjet”, ruaj një provë. Mos ndrysho profilin gjatë provës.</p>
          {online&&!unreachable&&<button className="btn-secondary" disabled={busy} onClick={()=>void task(probe)}>Kontrollo lidhjen me Klemora</button>}
          <button className="btn" disabled={busy||(online&&!unreachable)} onClick={()=>void task(save)}>Ruaj pa internet · 1,90 €</button>
          <p>Sinkronizoje brenda 24 orëve. Vetëm në opsionin ATK Test kuponi nënshkruhet në server pas rilidhjes.</p>
        </>}
      </section>
    </>}
    {session&&session.history.length>0&&<section className="card space-y-2"><h2 className="font-semibold">10 konfirmimet e fundit</h2>
      {session.history.map(h=><p key={h.clientId} className="border-t pt-2 text-sm">{targetName(h.target)} · {time(h.soldAt)} → {time(h.synced)} · ID {h.clientId} {h.transaction&&'· Transaksioni '+h.transaction}</p>)}
    </section>}
  </main>
}
