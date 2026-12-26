'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api,eur,type Partner } from '@/lib/api';
import type { Item } from '@/lib/inventory';
import { InvoiceForm } from '@/components/invoice-form';
import { useCan } from '@/components/business-context';

const titles={quote:'Ofertë',proforma:'Profaturë',order:'Porosi',delivery:'Fletëdërgesë',monthly:'Faturim mujor',yearly:'Faturim vjetor'};
type Kind=keyof typeof titles;
const kinds=Object.keys(titles) as Kind[];
const targets:Record<Kind,Kind[]>={quote:['proforma','order','delivery'],proforma:['order','delivery'],order:['delivery'],delivery:[],monthly:[],yearly:[]};
type Doc={id:string;kind:Kind;serial:number;total:string;customer:{name:string;email?:string};cancelled:boolean;successor?:string;
  payload:{issueDate:string;dueDate?:string;notes?:string;lines:{description:string;quantity:string;unitPrice:string}[]};
  invoice_id?:string;invoice_number?:string;invoice_status?:string;due?:string;parent_kind?:Kind;parent_serial?:number};
type List={today:string;documents:Doc[];runs:{period:string;schedule:string;invoice_id:string|null;number:string|null;status:string}[]};
const name=(d:Doc)=>titles[d.kind]+' nr. '+d.serial;
const periodic=(k:Kind)=>k==='monthly'||k==='yearly';

export default function Commercial(){
  const {businessId}=useParams<{businessId:string}>();
  const can=useCan();
  const root='/businesses/'+businessId+'/commercial';
  const [data,setData]=useState<List>();
  const [mode,setMode]=useState<'docs'|'terms'|'new'>('docs');
  const [kind,setKind]=useState<Kind>('quote');
  const [filter,setFilter]=useState('');
  const [search,setSearch]=useState('');
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const load=()=>api<List>(root).then(setData,e=>setError(e.message));
  useEffect(()=>{void load()},[root]);
  async function action(d:Doc,target:string){
    const to=target==='email'?prompt('Adresa e emailit për '+name(d),d.customer.email??'')?.trim():undefined;
    if(target==='email'&&!to) return;
    if(target==='cancel'&&!confirm('Të anulohet '+name(d)+'? Dokumentet e krijuara mbeten në sistem.'))return;
    const date=target==='email'||target==='cancel'?undefined:prompt('Data e dokumentit të ri (VVVV-MM-DD)',data!.today);
    if(date===null)return;
    setBusy(true);setError('');setMessage('');
    try{
      const r=await api<{status?:string;invoice?:string}>(root+'/'+d.id+(to?'/email':'/change'),{method:'POST',json:to?{to}:{target,date}});
      if(to)setMessage(r.status==='sent'?'Emaili u dërgua.':r.status==='logged'?'Emaili u regjistrua pa u dërguar. Kontrollo SMTP.':'Dërgimi dështoi.');
      else{
        setFilter('');setSearch('');
        setMessage(target==='cancel'?'Dokumenti u anulua.':r.invoice?'Drafti u krijua. Hape për ta kontrolluar dhe lëshuar.':'Dokumenti i ri u krijua.');
        await load();
      }
    }catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  if(mode==='new')return <div className="space-y-4">
    <button className="btn-secondary" onClick={()=>setMode('docs')}>← Dokumentet komerciale</button>
    {periodic(kind)&&<p className="card">Data e dokumentit cakton draftin e parë. Sistemi kontrollon çdo 15 minuta dhe ruan të njëjtin afat pagese në ditë. Çdo faturë lëshohet veçmas nga përdoruesi.</p>}
    <InvoiceForm kind="sales" businessId={businessId} commercial={{title:titles[kind],kind,save:async payload=>{
      await api(root,{method:'POST',json:{kind,payload}});
      setMode('docs');setFilter('');setSearch('');setMessage(titles[kind]+' u ruajt.');await load();
    }}}/>
  </div>;
  const docs=data?.documents.filter(d=>(!filter||filter===d.kind)&&(name(d)+' '+d.customer.name).toLowerCase().includes(search.trim().toLowerCase()));
  return <main className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-semibold">Dokumentet komerciale</h1>
      <Link className="btn-secondary" href={'/b/'+businessId+'/sales'}>Faturat e shitjes →</Link>
    </div>
    <nav className="flex flex-wrap gap-2">
      <button className={mode==='docs'?'btn':'btn-secondary'} onClick={()=>setMode('docs')}>Dokumentet dhe faturimi</button>
      <button className={mode==='terms'?'btn':'btn-secondary'} onClick={()=>setMode('terms')}>Çmimet, kreditë dhe historiku</button>
    </nav>
    {mode==='terms'?<Terms business={businessId}/>:<>
      {can('invoices.create')&&<div className="card space-y-3">
        <h2 className="font-semibold">Krijo dokument</h2>
        <div className="flex flex-wrap gap-2">{kinds.map(k=><button key={k} className="btn-secondary" onClick={()=>{setKind(k);setError('');setMessage('');setMode('new')}}>+ {titles[k]}</button>)}</div>
        <p className="text-sm text-slate-600">Fletëdërgesa dokumenton dorëzimin. Stoku dhe kontabiliteti përditësohen kur lëshohet fatura.</p>
      </div>}
      <div className="flex flex-wrap gap-2">
        <input className="input flex-1 min-w-44" placeholder="Kërko klientin ose dokumentin" aria-label="Kërko dokument" value={search} onChange={e=>setSearch(e.target.value)}/>
        <select className="input sm:max-w-52" aria-label="Lloji i dokumentit" value={filter} onChange={e=>setFilter(e.target.value)}><option value="">Të gjitha llojet</option>{kinds.map(k=><option key={k} value={k}>{titles[k]}</option>)}</select>
        <button className="btn-secondary" disabled={busy} onClick={()=>void load()}>Rifresko</button>
      </div>
      {error&&<p role="alert" className="text-red-700">{error}</p>}
      {message&&<p role="status">{message}</p>}
      {docs?.length===0&&<p className="card">Nuk ka dokumente për këtë kërkim.</p>}
      {docs?.map(d=>{
        const child=data?.documents.find(x=>x.id===d.successor);
        const active=!d.cancelled&&!d.successor&&!d.invoice_id;
        return <article key={d.id} className="card space-y-3">
          <div className="flex flex-wrap justify-between gap-2">
            <div><h2 className="font-semibold">{name(d)} · {d.customer.name}</h2>
              <p className="text-sm text-slate-600">{d.payload.issueDate} {d.parent_kind&&' · Nga '+titles[d.parent_kind]+' nr. '+d.parent_serial}
              {d.kind==='quote'&&d.payload.dueDate&&' · Vlen deri më '+d.payload.dueDate}</p></div>
            <strong>{eur(d.total)} €</strong>
          </div>
          <details className="text-sm"><summary className="cursor-pointer">Artikujt ({d.payload.lines.length})</summary>
            {d.payload.lines.map((l,i)=><p key={i}>{l.description} · {l.quantity} × {l.unitPrice} € pa TVSH</p>)}<p>{d.payload.notes}</p></details>
          {d.cancelled&&<p>Anuluar</p>}
          {child&&<p>Konvertuar në {name(child)}</p>}
          {d.invoice_id&&<Link className="block underline" href={'/b/'+businessId+'/invoices/'+d.invoice_id}>{d.invoice_status==='cancelled'?'Faturë e anuluar':d.invoice_number?'Fatura '+d.invoice_number:'Hap draftin e faturës'}</Link>}
          {d.due&&<p>Drafti i ardhshëm · {d.due}</p>}
          {periodic(d.kind)&&data?.runs.filter(r=>r.schedule===d.id).map(r=><p key={r.period}>{r.period} · {r.invoice_id?<Link className="underline" href={'/b/'+businessId+'/invoices/'+r.invoice_id}>{r.number??'Hap draftin'}</Link>:'Drafti është fshirë'}</p>)}
          {!d.cancelled&&<fieldset disabled={busy} className="flex flex-wrap gap-2">
            {!periodic(d.kind)&&<>
              <a className="btn-secondary" target="_blank" rel="noreferrer" href={'/api'+root+'/'+d.id+'/pdf'}>Hap PDF</a>
              {can('invoices.issue')&&<button className="btn-secondary" onClick={()=>action(d,'email')}>Dërgo me email</button>}
              {active&&can('invoices.create')&&<>
                {targets[d.kind].map(k=><button className="btn-secondary" key={k} onClick={()=>action(d,k)}>→ {titles[k]}</button>)}
                <button className="btn" onClick={()=>action(d,'invoice')}>Krijo draft fature</button>
              </>}
            </>}
            {active&&can('invoices.create')&&<button className="px-3 text-sm text-red-700" onClick={()=>action(d,'cancel')}>{periodic(d.kind)?'Ndalo faturimin':'Anulo dokumentin'}</button>}
          </fieldset>}
        </article>
      })}
    </>}
  </main>
}

type Conditions={limit:string|null;debt:string;prices:Record<string,string>};
type Price={id:string;date:string;number:string;name:string;partner_id:string;quantity:string;unit_price:string;discount_percent:string;vat_rate:string};
function Terms({business}:{business:string}){
  const can=useCan(),edit=can('partners.manage');
  const base='/businesses/'+business,root=base+'/commercial';
  const [clients,setClients]=useState<Partner[]>([]);
  const [items,setItems]=useState<Item[]>([]);
  const [partner,setPartner]=useState('');
  const [item,setItem]=useState('');
  const [terms,setTerms]=useState<Conditions>();
  const [history,setHistory]=useState<Price[]>([]);
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const path=root+'/terms/'+partner;
  useEffect(()=>{
    api<Partner[]>(base+'/partners?role=customer').then(setClients,e=>setError(e.message));
    api<Item[]>(base+'/inventory/items').then(setItems,e=>setError(e.message));
  },[base]);
  useEffect(()=>{
    let live=true;
    setTerms(undefined);
    if(partner)api<Conditions>(path).then(t=>{if(live)setTerms(t)},e=>{if(live)setError(e.message)});
    return ()=>{live=false};
  },[path,partner]);
  useEffect(()=>{
    let live=true;
    setHistory([]);
    if(item)api<Price[]>(root+'/history/'+item).then(h=>{if(live)setHistory(h)},e=>{if(live)setError(e.message)});
    return ()=>{live=false};
  },[root,item]);
  async function save(json:unknown){
    setBusy(true);setMessage('');setError('');
    try{
      await api(path,{method:'POST',json});
      setTerms(await api<Conditions>(path));setMessage('Ndryshimet u ruajtën.');
    }catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  return <section className="space-y-4">
    <fieldset disabled={busy} className="card space-y-4">
      <label className="label">Klienti<select className="input" value={partner} onChange={e=>{setPartner(e.target.value);setTerms(undefined);setMessage('')}}>
        <option value="">Të gjithë klientët</option>{clients.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
      </select></label>
      {terms&&<>
        <p>Borxhi aktual · <strong>{eur(terms.debt)} €</strong></p>
        <form key={partner} className="flex flex-wrap items-end gap-2" onSubmit={e=>{e.preventDefault();void save({limit:new FormData(e.currentTarget).get('amount')||null})}}>
          <label className="label">Limiti i kreditit (€)<input className="input" type="number" min="0" step=".01" name="amount" placeholder="Pa limit" defaultValue={terms.limit??''} disabled={!edit}/></label>
          {edit&&<button className="btn-secondary">Ruaj limitin</button>}
        </form>
        <p className="text-sm text-slate-600">Tejkalimi kërkon konfirmim. Lëre fushën bosh për të hequr limitin.</p>
        {Object.entries(terms.prices).map(([id,value])=><button className="block underline text-sm" key={id} onClick={()=>setItem(id)}>{items.find(i=>i.id===id)?.name??'Artikull'} · {value} € pa TVSH</button>)}
      </>}
      <label className="label">Artikulli<select className="input" value={item} onChange={e=>{setItem(e.target.value);setMessage('')}}>
        <option value="">Zgjidh artikullin</option>{items.map(i=><option key={i.id} value={i.id}>{i.code} · {i.name}</option>)}
      </select></label>
      {terms&&item&&edit&&<form key={partner+item} className="flex flex-wrap gap-2 items-end" onSubmit={e=>{e.preventDefault();void save({item,price:new FormData(e.currentTarget).get('amount')||null})}}>
        <label className="label">Çmimi i klientit pa TVSH (€)<input type="number" min="0" step=".0001" className="input" name="amount" defaultValue={terms.prices[item]??''} placeholder="Çmimi standard"/></label>
        <button className="btn">Ruaj çmimin</button>
        <p className="w-full text-sm">Zgjidh klientin para artikullit gjatë shitjes. Fshi vlerën dhe ruaje për të rikthyer çmimin standard.</p>
      </form>}
      {error&&<p role="alert" className="text-red-700">{error}</p>}
      {message&&<p role="status">{message}</p>}
    </fieldset>
    {item&&<div className="card space-y-3">
      <h2 className="font-semibold">Historiku i çmimeve të shitjes</h2>
      {!history.some(r=>!partner||partner===r.partner_id)&&<p>Nuk ka fatura të lëshuara për këtë përzgjedhje.</p>}
      {history.filter(r=>!partner||partner===r.partner_id).map((r,i)=><Link key={i} className="block border-t pt-2" href={'/b/'+business+'/invoices/'+r.id}>
        <span className="underline">{r.date} · {r.number} · {r.name}</span>
        <p>{Number(r.quantity)} × {r.unit_price} € pa TVSH · Zbritja {Number(r.discount_percent)}% · TVSH {Number(r.vat_rate)}%</p>
      </Link>)}
    </div>}
  </section>
}
