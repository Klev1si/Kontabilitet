'use client';

import {useState,useEffect} from 'react';
import {api} from '@/lib/api';

type Menu={table:number;menu:{id:string;name:string;category:string;price:string}[]};
function invitation(){
  const [business,key]=location.hash.slice(1).split('/');
  return {business,key};
}

export default function MobileMenu(){
  const [data,setData]=useState<Menu>();
  const [qty,setQty]=useState<Record<string,number>>({});
  const [error,setError]=useState('');
  const [sent,setSent]=useState(false);
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    const reload=()=>location.reload();
    window.addEventListener('hashchange',reload);
    api<Menu>('/dining-guest',{method:'POST',json:invitation()}).then(setData).catch(e=>setError(e.message));
    return ()=>window.removeEventListener('hashchange',reload);
  },[]);
  const lines=Object.entries(qty).filter(([,n])=>n>0).map(([id,qty])=>({id,qty}));
  const total=data?.menu.reduce((sum,i)=>sum+Math.round(Math.round(Number(i.price)*10000)*(qty[i.id]||0)/100),0)??0;
  async function order(){
    setBusy(true);setError('');
    try{
      await api('/dining-guest',{method:'POST',json:{...invitation(),lines}});
      setSent(true);
    }catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  return <main className="mx-auto max-w-xl space-y-4 p-4">
    <h1 className="text-2xl font-bold">Menyja {data && '· Tavolina '+data.table}</h1>
    {error && <p role="alert">{error}</p>}
    {sent?<p className="card" role="status">Kërkesa u dërgua. Prit konfirmimin e kamarierit.</p>:data?<>
      {!data.menu.length && <p>Nuk ka produkte në menynë QR. Kontakto kamarierin.</p>}
      {data.menu.map((i,k)=><div key={i.id}>
        {i.category!==data.menu[k-1]?.category && <h2 className="mb-2 font-semibold">{i.category||'Të tjera'}</h2>}
        <div className="card flex items-center gap-2">
          <div className="min-w-0 flex-1 break-words">{i.name}<p className="font-semibold">{Number(i.price)} €</p></div>
          {[-1,1].map(n=><button key={n} className="btn-secondary min-h-11 min-w-11"
            disabled={busy||(n<0?!qty[i.id]:qty[i.id]>=30)} aria-label={(n<0?'Hiq ':'Shto ')+i.name}
            onClick={()=>setQty({...qty,[i.id]:(qty[i.id]||0)+n})}>{n<0?'−':'+'}</button>)}
          <strong className="w-6">{qty[i.id]||0}</strong>
        </div>
      </div>)}
      <div className="sticky bottom-2 rounded-xl bg-white p-2 shadow">
        <button className="btn min-h-12 w-full" disabled={busy||!lines.length||lines.length>50} onClick={order}>Dërgo te kamarieri · {(total/100).toFixed(2)} €</button>
      </div>
    </>:!error && <p>Po hapet menyja…</p>}
  </main>;
}
