'use client';

import {useCallback,useEffect,useState} from 'react';
import {api} from '@/lib/api';

type Tablet={id:string;station:'bar'|'kitchen';label:string;expires:string;activated:string|null};
type Pairing={id:string;code:string;expires:string};
const names={bar:'Banaku',kitchen:'Kuzhina'};

export function TabletSettings({root}:{root:string}){
  const [devices,setDevices]=useState<Tablet[]>([]);
  const [pair,setPair]=useState<Pairing>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [open,setOpen]=useState(false);
  const [url,setUrl]=useState('');
  const path=root+'/tablets';
  const refresh=useCallback(async(signal?:AbortSignal)=>{
    const rows=await api<Tablet[]>(path,{cache:'no-store',signal});
    if(signal?.aborted) return;
    setDevices(rows);
    setPair(p=>rows.some(t=>t.id===p?.id&&!t.activated)?p:undefined);
  },[path]);
  useEffect(()=>{
    setUrl(location.origin+'/tablet');
    if(!open||busy) return;
    const controller=new AbortController();
    const poll=()=>refresh(controller.signal).catch(e=>{if(!controller.signal.aborted) setError(e.message)});
    void poll();
    const timer=setInterval(poll,6000);
    return ()=>{clearInterval(timer);controller.abort()};
  },[open,busy,refresh]);
  async function update(id?:string,data?:object){
    setBusy(true);setError('');
    try{
      if(id){
        await api(path+'/'+id+'/revoke',{method:'POST',json:{}});
        setPair(p=>p?.id===id?undefined:p);
      }else{
        setPair(await api<Pairing>(path,{method:'POST',json:data}));
      }
      await refresh();
    }catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  return <details className="card space-y-4 print:hidden" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold">Tabletat e kuzhinës dhe banakut</summary>
    <p className="text-sm">Hap <a className="underline break-all" href="/tablet" target="_blank" rel="noreferrer">{url}</a> në tablet. Krijo kod të veçantë për secilën pajisje. Përdor shfletuesin e zakonshëm të tabletit pa hyrë me llogarinë e administratorit.</p>
    <form className="flex flex-wrap items-end gap-3" onSubmit={e=>{
      e.preventDefault();
      const data=new FormData(e.currentTarget);
      void update(undefined,{label:data.get('label'),station:data.get('station')});
    }}>
      <label className="text-sm">Emri i tabletit<input name="label" className="input" placeholder="P.sh. Kuzhina 1" required maxLength={60}/></label>
      <label className="text-sm">Stacioni i tabletit<select name="station" className="input">
        <option value="kitchen">Kuzhina</option><option value="bar">Banaku</option>
      </select></label>
      <button className="btn" disabled={busy}>Krijo kod aktivizimi</button>
    </form>
    {pair && <div role="status" className="rounded-xl border border-blue-400 p-4">
      <p>{devices.find(t=>t.id===pair.id)?.label} · Kod njëpërdorimësh për 10 minuta</p>
      <code className="block select-all py-2 text-xl font-bold tracking-wider">{pair.code}</code>
      <button className="underline text-sm" onClick={()=>setPair(undefined)}>Fshih kodin</button>
    </div>}
    {error&&<p role="alert">{error}</p>}
    <p className="text-sm">Pas aktivizimit, qasja vlen 90 ditë në këtë shfletues. Nëse tableti humbet ose ndërron stacion, hiq qasjen këtu.</p>
    {devices.map(t=><div key={t.id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-sm">
      <div><strong>{t.label} · {names[t.station]}</strong>
        <p>{t.activated?'Aktiv deri më':'Në pritje deri më'} {new Date(t.expires).toLocaleString('sq-AL')}</p>
      </div>
      <button className="btn-secondary" disabled={busy} onClick={()=>{if(confirm('Hiq qasjen për '+t.label+'?')) void update(t.id)}}>
        {t.activated?'Hiq qasjen':'Anulo kodin'}
      </button>
    </div>)}
  </details>;
}
