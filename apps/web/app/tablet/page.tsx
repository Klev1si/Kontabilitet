'use client';

import {useCallback,useEffect,useState} from 'react';
import Link from 'next/link';
import {api,ApiError} from '@/lib/api';
import {PrepBoard} from '../b/[businessId]/fiscal/dining-prep';

type Device={id:string;station:'kitchen'|'bar';label:string};

export default function TabletPage(){
  const [device,setDevice]=useState<Device>();
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState('');
  const revoked=useCallback(()=>{
    setDevice(undefined);setError('Qasja ka përfunduar. Kërko kod të ri.');
  },[]);
  const restore=useCallback(async()=>{
    setBusy(true);setError('');
    try{setDevice(await api<Device>('/tablets/me',{cache:'no-store'}))}
    catch(e){if(!(e instanceof ApiError&&e.status===403)) setError('Nuk u kontrollua lidhja. Provo përsëri.')}
    finally{setBusy(false)}
  },[]);
  useEffect(()=>{void restore()},[restore]);
  if(device) return <main className="mx-auto max-w-7xl p-4">
    <p className="mb-2 text-sm">{device.label}</p>
    <PrepBoard key={device.id} root={'/tablets/'+device.id} fixed={device.station} onRevoked={revoked}/>
  </main>;
  return <main className="mx-auto max-w-md px-4 py-12">
    <form className="card space-y-5" onSubmit={async e=>{
      e.preventDefault();
      const code=new FormData(e.currentTarget).get('code');
      setBusy(true);setError('');
      try{
        await api('/tablets/activate',{method:'POST',json:{code}});
        const active=await api<Device>('/tablets/me',{cache:'no-store'});
        setDevice(active);
      }catch(e){setError((e as Error).message)}finally{setBusy(false)}
    }}>
      <h1 className="text-2xl font-semibold">Aktivizo tabletin</h1>
      <p className="text-sm">Kërko kodin për kuzhinën ose banakun te administratori. Ruaje këtë faqe për ta hapur sërish në të njëjtin shfletues.</p>
      <label className="block">Kodi i aktivizimit
        <input className="input mt-2 text-center font-mono text-xl uppercase tracking-wider" name="code" autoComplete="one-time-code"
          autoCapitalize="characters" spellCheck={false} placeholder="XXXX-XXXX-XXXX" maxLength={24} required disabled={busy}/>
      </label>
      {error&&<p role="alert">{error}</p>}
      <button className="btn w-full" disabled={busy}>{busy?'Po kontrollohet…':'Aktivizo'}</button>
      {error&&<button type="button" className="btn-secondary w-full" disabled={busy} onClick={restore}>Kontrollo lidhjen</button>}
      <Link href="/login" className="block text-center text-sm underline">Hyr me llogari personale</Link>
    </form>
  </main>;
}
