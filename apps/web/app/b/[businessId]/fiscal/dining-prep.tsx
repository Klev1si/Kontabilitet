'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { VirtualPrinter } from './virtual-printer';
import { printSlip, usePrinters } from './dining-print';
import { api, ApiError } from '@/lib/api';

const stations={kitchen:'Kuzhina',bar:'Banaku'};
const stages={
  cancelled:['Anuluar','Konfirmo anulimin','border-red-500'],
  new:['Porosi e re','Fillo përgatitjen','border-blue-500'],
  working:['Në përgatitje','Gati','border-amber-500'],
  ready:['Gati','Shërbyer','border-emerald-500'],
};
type Ticket={environment:string;id:string;orderRevision:number;printId:string|null;printSent:boolean;table:number;name:string;qty:number;note:string;orderNote:string;waiter:string;
  station:keyof typeof stations;status:keyof typeof stages;version:number;created:string;paid:boolean};

function ticketLines(row:Ticket){
  return [
        (row.status==='cancelled'?'ANULIM':'POROSI')+' · '+stations[row.station],
        ...(row.printId?['KOPJE']:[]),
        'Tavolina '+row.table+' · '+row.waiter,
        new Date(row.created).toLocaleString('sq-AL',{timeZone:'Europe/Belgrade'}),
        '------------------',row.qty+' × '+row.name,
        ...(row.note?[row.note]:[]),...(row.orderNote?['Porosia · '+row.orderNote]:[]),
        '------------------',row.id.slice(0,8)+' · Pa vlerë fiskale',
      ];
}

function signal(context:AudioContext){
  const tone=context.createOscillator();
  const volume=context.createGain();
  const t=context.currentTime;
  tone.frequency.value=830;
  volume.gain.setValueAtTime(0,t);
  volume.gain.linearRampToValueAtTime(0.14,t+0.015);
  volume.gain.exponentialRampToValueAtTime(0.001,t+0.38);
  tone.connect(volume).connect(context.destination);
  tone.start(t);tone.stop(t+0.4);
}

export function PrepBoard({root,fixed,onRevoked}:{root:string;fixed?:keyof typeof stations;onRevoked?:()=>void}) {
  const {routes,settings}=usePrinters(root,'prep',fixed);
  const audio=useRef<AudioContext|null>(null);
  const known=useRef<Set<string>|null>(null);
  const [sound,setSound]=useState(false);
  const [full,setFull]=useState(false);
  const panel=useRef<HTMLElement>(null);
  useEffect(()=>{
    const changed=()=>setFull(document.fullscreenElement===panel.current);
    document.addEventListener('fullscreenchange',changed);
    return ()=>{
      document.removeEventListener('fullscreenchange',changed);
      void audio.current?.close();
      audio.current=null;
    };
  },[]);
  const sending=useRef(false);
  const [printError,setPrintError]=useState('');
  const [tickets,setTickets]=useState<Ticket[]>();
  const [station,setStation]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [offline,setOffline]=useState(false);
  const seq=useRef(0);
  const load=useCallback(async ()=>{
    const request=++seq.current;
    try {
      const rows=await api<Ticket[]>(root+'/prep',{cache:'no-store'});
      if(request!==seq.current) return;
      const scoped=fixed?rows.filter(t=>t.station===fixed):rows;
      const previous=known.current;
      known.current=new Set(scoped.map(t=>t.id));
      setTickets(scoped);setOffline(false);
      if(audio.current && previous && scoped.some(t=>t.status==='new'&&!previous.has(t.id))) signal(audio.current);
    } catch(e) {
      if(request!==seq.current) return;
      setOffline(true);
      if(e instanceof ApiError && (e.status===403||e.status===404)){
        setTickets([]);onRevoked?.();
      }
    }
  },[root,fixed,onRevoked]);
  useEffect(()=>{
    void load();
    const poll=setInterval(load,4000);
    return ()=>{clearInterval(poll);seq.current++;};
  },[load]);
  async function advance(row:Ticket) {
    setBusy(true); setError('');
    try {await api(root+'/prep',{method:'POST',json:{id:row.id,revision:row.version}});}
    catch(e) {setError((e as Error).message);}
    finally {await load();setBusy(false);}
  }
  const dispatch=useCallback(async (row:Ticket)=>{
    if(sending.current) return;
    if(row.printId && !confirm('Kontrollo printerin. Të dërgohet përsëri si kopje?')) return;
    sending.current=true;
    setBusy(true);
    try {
      const path=root+'/prep/print';
      const {printId}=await api<{printId:string}>(path,{method:'POST',json:{
        action:'claim',id:row.id,revision:row.version,orderRevision:row.orderRevision,previous:row.printId,
      }});
      const sent=await printSlip(routes[row.station],ticketLines(row));
      if(sent || confirm('A u printua fleta?')){
        await api(path,{method:'POST',json:{action:'sent',id:row.id,printId}});
      }
    } catch(e) {setPrintError('Kontrollo printerin para riprovimit. '+String(e));}
    finally {await load();sending.current=false;setBusy(false);}
  },[load,root,routes]);
  useEffect(()=>{
    if(busy || offline || printError || !tickets) return;
    const next=tickets.find(row=>!row.printId && routes[row.station].auto && routes[row.station].printer);
    if(next) void dispatch(next);
  },[busy,offline,printError,tickets,routes,dispatch]);
  const visible=tickets?.filter(t=>!station||t.station===station);
  return <section ref={panel} className="space-y-4 fullscreen:overflow-auto fullscreen:p-4" style={full?{backgroundColor:'Canvas',color:'CanvasText'}:undefined}>
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-semibold">{fixed?stations[fixed]:'Kuzhina dhe banaku'}</h1>
      <div className="flex flex-wrap gap-2">
      <button className="btn-secondary" aria-pressed={sound} onClick={async()=>{
        try{
          if(audio.current){
            const old=audio.current;audio.current=null;setSound(false);await old.close();return;
          }
          const context=new AudioContext();
          audio.current=context;
          await context.resume();
          if(audio.current===context){signal(context);setSound(true)}
        }catch{audio.current=null;setSound(false);setError('Shfletuesi nuk e aktivizoi zërin.')}
      }}>{sound?'Fik zërin':'Aktivizo zërin'}</button>
      <button className="btn-secondary" onClick={async()=>{
        try{if(full) await document.exitFullscreen();else await panel.current?.requestFullscreen()}
        catch{setError('Shfletuesi nuk lejon ekranin e plotë.')}
      }}>{full?'Dil nga ekrani i plotë':'Ekran i plotë'}</button>
      <button className="btn-secondary" onClick={()=>{setError('');void load();}}>Rifresko</button>
      </div>
    </header>
    {settings}
    {printError && <div role="alert" className="card">{printError}
      <button className="btn-secondary" onClick={()=>setPrintError('')}>Vazhdo printimin automatik</button>
    </div>}
    {!fixed && <div className="flex flex-wrap gap-2">
      {Object.entries({'':'Të gjitha',...stations}).map(([key,name])=>
        <button key={key} className={station===key?'btn':'btn-secondary'} aria-pressed={station===key}
          onClick={()=>setStation(key)}>{name} · {tickets?.filter(t=>!key||t.station===key).length??0}</button>)}
    </div>}
    {offline && <p role="alert">Nuk u rifreskuan porositë. Kontrollo lidhjen dhe qasjen.</p>}
    {error && <p role="alert">{error}</p>}
    {!visible && !offline && <p>Duke ngarkuar porositë…</p>}
    {visible?.length===0 && <p role="status" className="card">Nuk ka porosi në pritje.</p>}
    {Object.entries(stages).map(([status,[title,action,border]])=>{
      const rows=visible?.filter(t=>t.status===status);
      if(!rows?.length) return null;
      return <section key={status} className="space-y-2">
        <h2 className="text-lg font-semibold">{title} · {rows.length}</h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map(row=><article key={row.id} className={'card flex flex-col gap-3 border-l-4 '+border}>
            <div className="flex flex-wrap justify-between gap-2">
              <strong>Tavolina {row.table} · {stations[row.station]}</strong>
              <span>{Math.max(0,Math.floor((Date.now()-Date.parse(row.created))/60000))} min</span>
            </div>
            <p className="text-sm">{row.waiter}{row.paid?' · Paguar':''}</p>
            <p className="break-words text-xl font-bold">{row.qty} × {row.name}</p>
            {row.note && <p className="break-words font-medium">{row.note}</p>}
            {row.orderNote && <p className="break-words text-sm">Porosia · {row.orderNote}</p>}
            <p className="text-sm">{row.printSent?'Dërguar për printim':row.printId?'Printim i pakonfirmuar · kontrollo printerin':'Pa printuar'}</p>
            <VirtualPrinter environment={row.environment} sources={[{station:row.station,lines:ticketLines(row),disabled:busy||offline}]}/>
            <button disabled={busy||offline} className="btn-secondary min-h-11" onClick={()=>dispatch(row)}>
              {row.printId?'Riprinto':row.status==='cancelled'?'Printo anulimin':'Printo porosinë'}
            </button>
            <button disabled={busy||offline} className="btn mt-auto min-h-12" onClick={()=>advance(row)}>{action}</button>
          </article>)}
        </div>
      </section>;
    })}
  </section>;
}
