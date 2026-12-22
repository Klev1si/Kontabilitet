'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';

const stations={kitchen:'Kuzhina',bar:'Banaku'};
const stages={
  cancelled:['Anuluar','Konfirmo anulimin','border-red-500'],
  new:['Porosi e re','Fillo përgatitjen','border-blue-500'],
  working:['Në përgatitje','Gati','border-amber-500'],
  ready:['Gati','Shërbyer','border-emerald-500'],
};
type Ticket={id:string;table:number;name:string;qty:number;note:string;orderNote:string;waiter:string;
  station:keyof typeof stations;status:keyof typeof stages;version:number;created:string;paid:boolean};

export function PrepBoard({root}:{root:string}) {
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
      if(request===seq.current) {setTickets(rows); setOffline(false);}
    } catch {if(request===seq.current) setOffline(true);}
  },[root]);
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
  const visible=tickets?.filter(t=>!station||t.station===station);
  return <section className="space-y-4">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-semibold">Kuzhina dhe banaku</h1>
      <button className="btn-secondary" onClick={()=>{setError('');void load();}}>Rifresko</button>
    </header>
    <div className="flex flex-wrap gap-2">
      {Object.entries({'':'Të gjitha',...stations}).map(([key,name])=>
        <button key={key} className={station===key?'btn':'btn-secondary'} aria-pressed={station===key}
          onClick={()=>setStation(key)}>{name} · {tickets?.filter(t=>!key||t.station===key).length??0}</button>)}
    </div>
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
            <button disabled={busy||offline} className="btn mt-auto min-h-12" onClick={()=>advance(row)}>{action}</button>
          </article>)}
        </div>
      </section>;
    })}
  </section>;
}
