'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, eur } from '@/lib/api';

type Named={id:string;name:string};
type Item=Named&{code:string;unit:string;vat:string};
type Line={item:string;qty:string;name:string;unit:string;code:string};
type Quote={request_id:string;id:string;supplier_name:string;total:string;note:string;prices:Record<string,{price:string;vat:string}>};
type Receipt={request_id:string;id:string;reference:string;date:string;location:string;quantities:Record<string,string>;
  invoice_id:string|null;number:string|null;status:'draft'|'issued'|'cancelled'|null};
type Order={id:string;serial:number;lines:Line[];author:string;approver?:string;created:string;note:string;reason:string;
  decision:'approved'|'cancelled'|'rejected'|null;chosen:string|null};
type Data={items:Item[];requests:Order[];manager:boolean;admin:boolean;today:string;quotes:Quote[];received:Receipt[];
  suppliers:Named[];warehouses:Named[];mismatch:Record<string,string[]>;suggestions:{id:string;stock:string;pending:string;minimum:string;qty:string}[]};
type History={id:string;date:string;name:string;number:string;supplier:string;price:string;quantity:string;discount:string;net:string;vat:string};
type Draft={item:string;qty:string};
type Run=(path:string,json:unknown,message:string)=>Promise<boolean>;
const status={approved:'Miratuar',rejected:'Refuzuar',cancelled:'Anuluar'};
const field=(f:FormData,key:string)=>String(f.get(key)??'').trim();
const itemLabel=(i:Item)=>i.code+' · '+i.name+' ('+i.unit+')';
const fmt=(n:string|number)=>Number(n).toLocaleString('de-DE',{maximumFractionDigits:4});
const empty=()=>({item:'',qty:'1'});

export default function Procurement(){
  const {businessId}=useParams<{businessId:string}>();
  const root='/businesses/'+businessId+'/procurement';
  const [data,setData]=useState<Data>();
  const [tab,setTab]=useState('orders');
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const [draft,setDraft]=useState<Draft[]>([empty()]);
  const [search,setSearch]=useState('');
  const [filter,setFilter]=useState('');
  const [open,setOpen]=useState('');
  async function load(){setData(await api<Data>(root))}
  useEffect(()=>{load().catch(e=>setError(e.message))},[root]);
  const run:Run=async(path,json,text)=>{
    setBusy(true);setError('');setMessage('');
    try{
      const result=await api<{id?:string}>(root+path,{method:'POST',json});
      if(!path){setOpen(result.id??'');setSearch('');setFilter('');setTab('orders');setDraft([empty()])}
      setMessage(text);
      await load().catch(()=>setError('U ruajt. Rifresko faqen për të parë ndryshimet.'));
      return true;
    }catch(e){setError((e as Error).message);return false}finally{setBusy(false)}
  };
  const tabs=[['orders','Kërkesat dhe porositë'],['new','+ Kërkesë e re']];
  if(data?.manager)tabs.push(['low','Sugjerime ('+data.suggestions.length+')'],['history','Historiku i blerjeve']);
  const rows=data?.requests.filter(r=>(!filter||filter===(r.decision??'pending'))&&
    [r.serial,r.author,r.note,...r.lines.map(l=>l.code+' '+l.name),data.quotes?.find(o=>o.id===r.chosen)?.supplier_name].join(' ').toLowerCase().includes(search.toLowerCase().trim()));
  function suggest(lines:Draft[]){
    if(draft.some(d=>d.item)&&!confirm('Të zëvendësohen artikujt e kërkesës së paruajtur?'))return;
    setDraft(lines);setTab('new');
  }
  return <div className="space-y-4">
    <div className="flex flex-wrap gap-2 justify-between items-center">
      <h1 className="text-2xl font-semibold">Furnizimi dhe porositë</h1>
      {data?.manager&&<Link className="btn-secondary" href={'/b/'+businessId+'/purchases'}>Faturat e blerjes →</Link>}
    </div>
    <nav className="flex flex-wrap gap-2">{tabs.map(([k,t])=><button key={k} className={tab===k?'btn':'btn-secondary'} disabled={busy} onClick={()=>{setTab(k);setError('');setMessage('')}}>{t}</button>)}</nav>
    {(error||message)&&<div className="sticky top-2 z-10 rounded-lg bg-white p-3 shadow">
      {error&&<p role="alert" className="text-red-700">{error}</p>}
      {message&&<p role="status" className="text-emerald-800">{message}</p>}
    </div>}
    {data&&<fieldset disabled={busy} className="min-w-0 space-y-4">
      {tab==='new'&&<form className="card space-y-4" onSubmit={e=>{
        e.preventDefault();void run('',{lines:draft,note:field(new FormData(e.currentTarget),'note')},'Kërkesa u ruajt.');
      }}>
        <h2 className="font-semibold">Artikujt e kërkuar</h2>
        {draft.map((d,i)=><div className="flex flex-wrap items-end gap-2" key={i}>
          <label className="label min-w-0 flex-1 basis-48">Artikulli {i+1}
            <select required className="input" value={d.item} onChange={e=>setDraft(draft.map((x,j)=>j===i?{...x,item:e.target.value}:x))}>
              <option value="">Zgjidh artikullin</option>
              {data.items.map(a=><option value={a.id} key={a.id} disabled={draft.some((x,j)=>j!==i&&x.item===a.id)}>{itemLabel(a)}</option>)}
            </select>
          </label>
          <label className="label w-28">Sasia<input className="input" required type="number" min=".001" step=".001" value={d.qty} onChange={e=>setDraft(draft.map((x,j)=>j===i?{...x,qty:e.target.value}:x))}/></label>
          {draft.length>1&&<button type="button" className="btn-secondary" onClick={()=>setDraft(draft.filter((_,j)=>i!==j))}>Hiq</button>}
        </div>)}
        <button type="button" className="btn-secondary" disabled={draft.length>=200} onClick={()=>setDraft([...draft,empty()])}>+ Artikull</button>
        <label className="label block">Arsyeja ose afati i nevojshëm<textarea name="note" className="input" maxLength={500}/></label>
        <button className="btn">Dërgo kërkesën</button>
      </form>}
      {tab==='low'&&<section className="card space-y-3">
        <h2 className="font-semibold">Plotëso stokun minimal</h2>
        <p className="text-sm">Llogaritja përfshin të gjitha magazinat dhe porositë e miratuara që presin pranimin ose faturimin.</p>
        {!data.suggestions.length?<p>Nuk ka mungesa për furnizim.</p>:<button className="btn" onClick={()=>suggest(data.suggestions.slice(0,200).map(l=>({item:l.id,qty:l.qty})))}>Krijo kërkesë për {Math.min(data.suggestions.length,200)} artikuj</button>}
        {data.suggestions.map(s=><div key={s.id} className="flex flex-wrap justify-between gap-2 border-t pt-3">
          <div><strong>{data.items.find(i=>i.id===s.id)?.name}</strong><p>Minimumi {fmt(s.minimum)} · Stoku {fmt(s.stock)} · Në pritje {fmt(s.pending)}</p></div>
          <button className="btn-secondary" onClick={()=>suggest([{item:s.id,qty:s.qty}])}>Kërko {fmt(s.qty)} {data.items.find(i=>i.id===s.id)?.unit}</button>
        </div>)}
      </section>}
      {tab==='history'&&<Prices data={data} business={businessId}/>}
      {tab==='orders'&&<>
        <div className="flex flex-wrap gap-2">
          <input className="input flex-1 min-w-44" value={search} placeholder="Nr., artikull ose furnitor" aria-label="Kërko" onChange={e=>setSearch(e.target.value)}/>
          <select aria-label="Gjendja" className="input sm:max-w-48" value={filter} onChange={e=>setFilter(e.target.value)}>
            <option value="">Të gjitha</option><option value="pending">Në shqyrtim</option>
            {Object.entries(status).map(([k,v])=><option key={k} value={k}>{v}</option>)}
          </select>
          <button className="btn-secondary" onClick={()=>load().catch(e=>setError(e.message))}>Rifresko</button>
        </div>
        {!rows?.length&&<p className="card">Nuk ka kërkesa në këtë listë.</p>}
        {rows?.map(r=><article className="card space-y-3" key={r.id}>
          <button aria-expanded={open===r.id} className="w-full flex flex-wrap justify-between gap-2 text-left" onClick={()=>setOpen(open===r.id?'':r.id)}>
            <span><strong>{r.chosen?'Porosi':'Kërkesë'} nr. {r.serial} · {r.lines[0].name}{r.lines.length>1?' + '+(r.lines.length-1):''}</strong>
              <span className="block text-sm text-slate-600">{r.author} · {r.created.slice(0,10)} {data.quotes?.find(q=>q.id===r.chosen)?.supplier_name}</span></span>
            <span className="font-medium">{r.decision?status[r.decision]:'Në shqyrtim'} {open===r.id?'−':'+'}</span>
          </button>
          {open===r.id&&<>
            {r.note&&<p>{r.note}</p>}
            {r.lines.map(l=><p key={l.item}>{l.code} · {l.name} · <b>{fmt(l.qty)} {l.unit}</b></p>)}
            {r.decision&&<p className="text-sm">{status[r.decision]} · {r.approver} {r.reason}</p>}
            {data.manager&&<Manage data={data} r={r} run={run} business={businessId}/>}
          </>}
        </article>)}
      </>}
    </fieldset>}
  </div>
}

function Manage({data,r,run,business}:{data:Data;r:Order;run:Run;business:string}){
  const path='/'+r.id;
  const quotes=data.quotes.filter(q=>q.request_id===r.id);
  const chosen=quotes.find(q=>q.id===r.chosen);
  const received=data.received.filter(g=>g.request_id===r.id);
  const outstanding=r.lines.map(l=>({...l,left:Math.round((Number(l.qty)-received.reduce((sum,g)=>sum+Number(g.quantities[l.item]??0),0))*1000)/1000}));
  const free=received.filter(g=>!g.invoice_id||g.status==='cancelled');
  const reason=(action:string)=>{
    const reason=prompt('Arsyeja e '+(action==='cancel'?'anulimit':'refuzimit'));
    if(reason?.trim())void run(path+'/decision',{action,reason},'Vendimi u ruajt.');
  };
  return <div className="space-y-4 border-t pt-3">
    {!r.decision&&<form className="space-y-3 rounded-lg bg-slate-50 p-3" onSubmit={async e=>{
      e.preventDefault();
      const form=e.currentTarget,f=new FormData(form);
      const prices=Object.fromEntries(r.lines.map(l=>[l.item,{price:field(f,l.item),vat:field(f,'vat'+l.item)}]));
      if(await run(path+'/offers',{supplier:field(f,'supplier'),prices,note:field(f,'note')},'Oferta u shtua për krahasim.'))form.reset();
    }}>
      <h3 className="font-semibold">Shto ofertë furnitori</h3>
      <label className="label">Furnitori<select className="input" name="supplier" required defaultValue="">
        <option value="">Zgjidh furnitorin</option>{data.suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
      </select></label>
      {!data.suppliers.length&&<Link className="underline" href={'/b/'+business+'/partners'}>Regjistro furnitorin te Partnerët</Link>}
      {r.lines.map(l=><div key={l.item} className="flex flex-wrap items-end gap-2">
        <label className="label min-w-0 flex-1 basis-36">{l.name} · Çmimi pa TVSH pas zbritjes (€)<input type="number" required min="0" step=".0001" className="input" name={l.item}/></label>
        <label className="label w-24">TVSH<select className="input" name={'vat'+l.item} defaultValue={Number(data.items.find(i=>i.id===l.item)?.vat??18)}>
          {[18,8,0].map(v=><option key={v} value={v}>{v}%</option>)}
        </select></label>
      </div>)}
      <label className="label block">Dorëzimi dhe kushtet e pagesës<input className="input" name="note" maxLength={500}/></label>
      <button className="btn-secondary">Ruaj ofertën</button>
    </form>}
    {quotes.length>0&&<section className="space-y-2">
      <h3 className="font-semibold">Krahasimi i ofertave · gjithsej me TVSH</h3>
      {quotes.map(q=><div key={q.id} className={'rounded-lg border p-3 space-y-1 '+(q.id===r.chosen?'border-emerald-600 bg-emerald-50':'')}>
        <div className="flex flex-wrap justify-between gap-2"><strong>{q.supplier_name} {q.id===r.chosen?'· Zgjedhur':''}</strong><b>{eur(q.total)} €</b></div>
        {quotes.length>1&&<p className="text-sm">{q.total===quotes[0].total?'Totali më i ulët':'+'+eur(Number(q.total)-Number(quotes[0].total))+' € mbi ofertën më të ulët'}</p>}
        {r.lines.map(l=><p className="text-sm" key={l.item}>{l.name} · {fmt(l.qty)} × {fmt(q.prices[l.item].price)} € + {q.prices[l.item].vat}% TVSH</p>)}
        {q.note&&<p className="text-sm">{q.note}</p>}
        {data.admin&&!r.decision&&<button className="btn" onClick={()=>{
          if(confirm('Mirato porosinë te '+q.supplier_name+' për '+eur(q.total)+' €?'))void run(path+'/decision',{action:'approve',offer:q.id},'Porosia u miratua. PDF-ja mund të shkarkohet.');
        }}>Mirato porosinë</button>}
      </div>)}
    </section>}
    {data.admin&&!r.decision&&<button className="text-red-700 underline" onClick={()=>reason('reject')}>Refuzo kërkesën</button>}
    {chosen&&<>
      <div className="flex flex-wrap gap-3">
        <a className="btn-secondary" target="_blank" rel="noreferrer" href={'/api/businesses/'+business+'/procurement'+path+'/pdf'}>Hap porosinë PDF</a>
        {data.admin&&!received.length&&<button className="text-red-700 underline" onClick={()=>reason('cancel')}>Anulo porosinë</button>}
      </div>
      <section className="space-y-2">
        <h3 className="font-semibold">Pranimi i mallit</h3>
        <p className="text-sm">Pranimi dokumenton dorëzimin. Stoku rritet me regjistrimin e faturës. Mos krijo hyrje tjetër për të njëjtin mall.</p>
        {outstanding.map(l=><p key={l.item}>{l.name} · Pranuar {fmt(Number(l.qty)-l.left)} nga {fmt(l.qty)} {l.unit} · Mbeten {fmt(l.left)}</p>)}
        {outstanding.some(l=>l.left>0)?<form className="grid gap-3 sm:grid-cols-2" onSubmit={async e=>{
          e.preventDefault();const form=e.currentTarget,f=new FormData(form);
          const quantities=Object.fromEntries(r.lines.filter(l=>Number(field(f,l.item))>0).map(l=>[l.item,field(f,l.item)]));
          if(await run(path+'/receive',{warehouse:field(f,'warehouse'),date:field(f,'date'),reference:field(f,'ref'),quantities},'Pranimi u ruajt.'))form.reset();
        }}>
          <label className="label">Nr. i pranimit ose fletëdërgesës<input name="ref" required maxLength={80} className="input"/></label>
          <label className="label">Data e pranimit<input name="date" type="date" required max={data.today} defaultValue={data.today} className="input"/></label>
          <label className="label">Magazina<select className="input" name="warehouse" required>{data.warehouses.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
          {outstanding.filter(l=>l.left>0).map(l=><label className="label" key={l.item}>{l.name} · sasia e pranuar tani<input className="input" name={l.item} type="number" min="0" max={l.left} step=".001" placeholder={'Deri në '+fmt(l.left)}/></label>)}
          <div className="self-end"><button className="btn">Ruaj pranimin</button></div>
        </form>:<p className="font-medium text-emerald-800">Malli është pranuar plotësisht.</p>}
      </section>
      {received.map(g=><div key={g.id} className="space-y-1 border-t pt-2">
        <b>Pranimi {g.reference} · {g.location} · {g.date}</b>
        {r.lines.filter(l=>g.quantities[l.item]).map(l=><p key={l.item}>{l.name} · {fmt(g.quantities[l.item])} {l.unit}</p>)}
        {g.invoice_id&&<Link className="block underline" href={'/b/'+business+'/invoices/'+g.invoice_id}>Fatura {g.number} · {g.status==='draft'?'Draft':g.status==='issued'?'Regjistruar':'Anuluar'}</Link>}
        {g.invoice_id&&g.status==='draft'&&(data.mismatch[g.invoice_id]?.length?
          <p role="alert" className="text-red-700">{data.mismatch[g.invoice_id].join(' ')}</p>:<p className="text-emerald-800">Drafti përputhet me porosinë dhe pranimet e lidhura.</p>)}
        {free.includes(g)&&<button className="text-sm underline text-red-700" onClick={()=>{if(confirm('Anulo pranimin '+g.reference+'?'))void run(path+'/void/'+g.id,{},'Pranimi u anulua.')}}>Anulo pranimin</button>}
      </div>)}
      {free.length>0&&<form key={free.map(g=>g.id).join()} className="space-y-3 rounded-lg border p-3" onSubmit={e=>{
        e.preventDefault();const f=new FormData(e.currentTarget);
        void run(path+'/bill',{receipts:f.getAll('receipt'),number:field(f,'number'),date:field(f,'date')},'Drafti u krijua. Hape faturën për ta regjistruar.');
      }}>
        <h3 className="font-semibold">Faturimi i pranimeve</h3>
        <p className="text-sm">Zgjidh vetëm pranimet e së njëjtës magazinë që mbulon kjo faturë.</p>
        {free.map(g=><label key={g.id} className="block"><input name="receipt" type="checkbox" value={g.id} defaultChecked={free.length===1}/> {g.reference} · {g.location}</label>)}
        <label className="label block">Numri i faturës së furnitorit<input className="input" name="number" required maxLength={50}/></label>
        <label className="label block">Data e faturës<input className="input" name="date" type="date" required defaultValue={data.today}/></label>
        <button className="btn">Krijo draft fature</button>
      </form>}
    </>}
  </div>;
}

function Prices({data,business}:{data:Data;business:string}){
  const [item,setItem]=useState('');
  const [supplier,setSupplier]=useState('');
  const [rows,setRows]=useState<History[]>([]);
  const [error,setError]=useState('');
  useEffect(()=>{
    let live=true;
    setRows([]);setError('');
    if(item)api<History[]>('/businesses/'+business+'/procurement/history/'+item).then(r=>{if(live)setRows(r)},e=>{if(live)setError(e.message)});
    return ()=>{live=false};
  },[item,business]);
  const visible=rows.filter(r=>!supplier||r.supplier===supplier);
  return <section className="card space-y-3">
    <h2 className="font-semibold">Çmimet sipas furnitorit</h2>
    <label className="label block">Artikulli<select className="input" value={item} onChange={e=>setItem(e.target.value)}>
      <option value="">Zgjidh artikullin</option>{data.items.map(i=><option key={i.id} value={i.id}>{itemLabel(i)}</option>)}
    </select></label>
    <label className="label block">Furnitori<select className="input" value={supplier} onChange={e=>setSupplier(e.target.value)}>
      <option value="">Të gjithë furnitorët</option>{data.suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
    </select></label>
    {error&&<p role="alert">{error}</p>}
    {item&&!visible.length&&<p>Nuk ka fatura blerjeje të regjistruara për këtë përzgjedhje.</p>}
    {visible.map((r,i)=><Link key={i} className="block border-t pt-2" href={'/b/'+business+'/invoices/'+r.id}>
      <p className="underline">{r.name} · {r.date} · {r.number}</p>
      <p>{fmt(r.quantity)} × {fmt(r.price)} € · Zbritja {fmt(r.discount)}% · <b>{fmt(r.net)} € për njësi pa TVSH</b> · TVSH {fmt(r.vat)}%</p>
    </Link>)}
  </section>;
}
