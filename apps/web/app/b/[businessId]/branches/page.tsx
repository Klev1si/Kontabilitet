'use client';

import {useEffect,useState,type FormEvent} from 'react';
import {useParams} from 'next/navigation';
import Link from 'next/link';
import {api,eur,fiscalUnitPrice} from '@/lib/api';

type Option={id:string;name:string};
type Person=Option&{email?:string;branch:string|null;position?:string};
type Totals={balance:string;cost:string;revenue:string;margin:string};
type Branch=Option&Totals&{address:string;number:number;warehouse:string;warehouse_name:string;register_name:string;count:number};
type BranchData={
  central:boolean;selected?:string;branches:Branch[];totals:Totals;
  available?:{managers:Person[];warehouses:Option[];registers:Option[]};
  staff:Person[];
  devices:{name:string;pos_id:number;environment:string}[];
  items:(Option&{code:string;kind:string;unit:string;base:string;quantity:string;price:string|null})[];
  transfers:{number:string;date:string;status:string;outgoing:boolean}[];
};
const row='flex flex-wrap items-center gap-3 border-t py-3 text-sm';
const grid='grid items-end gap-3 text-sm sm:grid-cols-2';
const tabs=['Raporti','Stoku dhe çmimet','Stafi','Transferimet','Arka dhe POS','Cilësimet'];
const name=(b:Branch)=>b.number+' · '+b.name;
function field(key:string,label:string,value='',type='text',step?:string){
  return <label className="block min-w-0">{label}<input className="input mt-1 w-full" name={key} type={type} defaultValue={value}
    min={type==='number'?step:undefined} step={step} required={key!=='address'}/></label>;
}
function pick(key:string,label:string,rows:Option[],empty:string,required=false){
  return <label className="min-w-0">{label}<select className="input mt-1 w-full" name={key} defaultValue="" required={required}>
    <option value="">{empty}</option>{rows.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>;
}

export default function Branches(){
  const {businessId}=useParams<{businessId:string}>();
  const base='/businesses/'+businessId;
  const today=new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Belgrade'});
  const [from,start]=useState(today.slice(0,7)+'-01');
  const [to,end]=useState(today);
  const [id,select]=useState('');
  const [data,set]=useState<BranchData>();
  const [tab,show]=useState(0);
  const [search,filter]=useState('');
  const [creating,toggle]=useState(false);
  const [version,reload]=useState(0);
  const [busy,wait]=useState(false);
  const [error,fail]=useState('');
  const [notice,notify]=useState('');
  useEffect(()=>{
    let live=true;
    set(undefined);fail('');
    if(!from||!to||from>to){fail('Kontrollo datat e periudhës');return}
    api<BranchData>(base+'/branches?from='+from+'&to='+to+(id?'&branch='+id:'')).then(
      r=>{if(live)set(r)},e=>{if(live)fail(e.message)});
    return ()=>{live=false};
  },[base,from,to,id,version]);
  const d=data,b=d?.branches.find(x=>x.id===d.selected);
  const central=d?.central;
  async function save(json:Record<string,unknown>,transfer=false){
    if(busy)return;
    wait(true);fail('');notify('');
    try{
      const r=await api<{id:string}>(base+(transfer?'/inventory/documents':'/branches'),{method:'POST',json});
      if(json.action==='create'){select(r.id);toggle(false);show(4)}
      notify(transfer?'Transferimi u regjistrua.':'Ndryshimi u ruajt.');
      reload(n=>n+1);
    }catch(e){fail((e as Error).message)}finally{wait(false)}
  }
  function form(action:string){
    return (event:FormEvent<HTMLFormElement>)=>{
      event.preventDefault();
      const v=Object.fromEntries(new FormData(event.currentTarget)) as Record<string,string>;
      if(action==='transfer'&&b){
        if(confirm('Transfero '+v.quantity+' njësi nga '+b.name+' në '+d?.branches.find(x=>x.warehouse===v.destination)?.name+'?'))
          void save({kind:'transfer',warehouseId:b.warehouse,toWarehouseId:v.destination,date:v.date,description:v.description,
            lines:[{itemId:v.item,quantity:v.quantity}]},true);
      }else if(action==='create'){
        void save({...v,action,warehouse:v.warehouse||null,register:v.register||null});
      }else void save({...v,action,branch:b?.id});
    };
  }
  function people(rows:Person[],action:string){
    return <div className="space-y-2">
      {central&&<form onSubmit={form(action)} className={grid}>
        {pick('person',action==='manager'?'Menaxheri':'Punonjësi',rows.filter(x=>x.branch!==b?.id).map(x=>({
          id:x.id,name:x.name+(x.email?' · '+x.email:'')+(x.branch?' · nga '+d?.branches.find(r=>r.id===x.branch)?.name:'')
        })),'Zgjidh nga lista',true)}
        <button className="btn">Cakto në këtë degë</button></form>}
      {rows.filter(x=>x.branch===b?.id).map(x=><div className={row} key={x.id}>
        <strong>{x.name}</strong>{x.email??x.position}
        {central&&<button className="btn-secondary ml-auto" onClick={()=>confirm('Hiqe nga dega?')&&save({action,person:x.id,branch:null})}>Hiq nga dega</button>}
      </div>)}
    </div>;
  }
  return <fieldset disabled={busy} className="min-w-0 space-y-4">
    <div className="flex flex-wrap items-center gap-3">
      <h1 className="mr-auto text-xl font-semibold">{central?'Degët e biznesit':'Dega ime'}</h1>
      {central&&<button className="btn" onClick={()=>{toggle(!creating);fail('');notify('')}}>{creating?'Mbyll':'+ Shto degë'}</button>}
    </div>
    <div className="grid gap-2 text-sm sm:grid-cols-3">
      {b&&d&&(central?<label>Dega<select className="input w-full" value={b.id} onChange={e=>{select(e.target.value);filter('');notify('')}}>
        {d.branches.map(x=><option key={x.id} value={x.id}>{name(x)}</option>)}</select></label>:<strong>{name(b)}</strong>)}
      <label className="min-w-0">Nga<input className="input w-full min-w-0" type="date" value={from} onChange={e=>start(e.target.value)}/></label>
      <label className="min-w-0">Deri më<input className="input w-full min-w-0" type="date" value={to} onChange={e=>end(e.target.value)}/></label>
    </div>
    {error&&<p role="alert" className="sticky top-2 z-10 rounded bg-red-50 p-3 text-red-800">{error}</p>}
    {notice&&<p role="status" className="text-emerald-700">{notice}</p>}
    {creating&&d?.available&&<section className="card space-y-3">
      <h2 className="font-semibold">Regjistro degën</h2>
      <p className="text-sm">Nëse ke POS ekzistues, përdor numrin fiskal të degës dhe arkën e tij. Zgjidh magazinën e lidhur nëse e ke caktuar më parë.</p>
      <form className={grid} onSubmit={form('create')}>
        {field('number','Numri fiskal i degës','','number','1')}{field('name','Emri i degës')}{field('address','Adresa')}
        {pick('register','Arka',d.available.registers,'Krijo arkë të re')}
        {pick('warehouse','Magazina',d.available.warehouses,'Krijo magazinë të re')}
        <button className="btn">Regjistro degën</button>
      </form>
    </section>}
    {!d?!error&&'Duke u ngarkuar…':!b?<p className="card">{central?'Shto degën e parë për të lidhur arkën, magazinën dhe stafin.':'Administratori duhet të të caktojë një degë.'}</p>:
     <div className="min-w-0 space-y-4" key={b.id+version}>
      <div className="flex flex-wrap gap-2">{tabs.map((t,i)=>(central||i!==5)&&<button key={t} className={tab===i?'btn':'btn-secondary'}
        onClick={()=>{show(i);fail('');notify('')}}>{t}</button>)}</div>
      {tab===0&&<>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[['Shitjet pa TVSH',b.revenue],['Kostoja e mallit',b.cost],['Marzhi bruto',b.margin],['Gjendja e arkës',b.balance]].map(([title,value])=>
          <div className="card" key={title}><p className="text-xs">{title}</p><strong className="text-lg tabular-nums">{eur(value)} €</strong></div>)}</div>
        <section className="card space-y-3">
          <h2 className="font-semibold">{central?'Krahasimi i degëve të regjistruara':'Raporti i degës'}</h2>
          <div className="max-w-full overflow-x-auto"><table className="table w-full whitespace-nowrap">
            <thead><tr><th>Dega</th><th>Kuponë</th><th>Shitje €</th><th>Kosto €</th><th>Marzhi €</th><th>Arka €</th></tr></thead>
            <tbody>{d.branches.map(x=><tr className={x.id===b.id?'font-semibold':''} key={x.id}>
              <td>{name(x)}</td><td>{x.count}</td>{[x.revenue,x.cost,x.margin,x.balance].map((v,i)=><td key={i} className="num">{eur(v)}</td>)}</tr>)}
              {central&&<tr className="border-t font-bold"><td>Gjithsej</td><td>{d.branches.reduce((s,r)=>s+r.count,0)}</td>
                {[d.totals.revenue,d.totals.cost,d.totals.margin,d.totals.balance].map((v,i)=><td className="num" key={i}>{eur(v)}</td>)}</tr>}
            </tbody></table></div>
          <p className="text-sm text-slate-500">Shitjet janë nga kuponët e mjedisit fiskal aktiv pas kthimeve dhe anulimeve. Gjendja e arkës përfshin të gjitha lëvizjet e postuara deri më {to}.</p>
        </section>
      </>}
      {tab===1&&<section className="card space-y-3">
        <h2 className="font-semibold">{b.warehouse_name} · {to}</h2>
        <p className="text-sm">Çmimi vlen për shitjet e reja në POS të kësaj dege. Tavolinat përdorin menynë e përbashkët.</p>
        <input className="input" type="search" aria-label="Kërko produktin" placeholder="Kërko sipas emrit ose kodit" value={search} onChange={e=>filter(e.target.value)}/>
        {d.items.filter(i=>(i.code+' '+i.name).toLowerCase().includes(search.trim().toLowerCase())).map(i=>
          <div key={i.id} className={row}>
            <div className="mr-auto"><strong>{i.code} · {i.name}</strong>
              <p>{i.kind==='recipe'?'Recetë':i.quantity+' '+i.unit} · Baza {fiscalUnitPrice(i.base)} €</p></div>
            <form className="flex flex-wrap items-end gap-2" onSubmit={form('price')}>
              <input type="hidden" name="item" value={i.id}/>
              <label>Çmimi i degës (€)<input className="input block w-32" name="price" type="number" min="0.0001" step="0.0001" defaultValue={i.price??i.base} required/></label>
              <button className="btn-secondary">Ruaj</button>
              {i.price&&<button className="btn-secondary" type="button" onClick={()=>save({action:'price',branch:b.id,item:i.id,price:null})}>Kthe bazën</button>}
            </form>
          </div>)}
      </section>}
      {tab===2&&<section className="card space-y-4">
        {d.available&&<>
          <h2 className="font-semibold">Menaxherët</h2>
          <p className="text-sm">Te <Link className="underline" href={`/b/${businessId}/users`}>Përdoruesit</Link> cakto rolin Menaxher dege. Pas pranimit, lidhe llogarinë këtu. Caktimi i ri zëvendëson degën e vjetër.</p>
          {people(d.available.managers,'manager')}
        </>}
        <h2 className="font-semibold">Punonjësit e degës</h2>
        {people(d.staff,'employee')}
        {!d.staff.some(x=>x.branch===b.id)&&<p className="text-sm">Nuk ka punonjës të caktuar për këtë periudhë.</p>}
      </section>}
      {tab===3&&<section className="card space-y-4">
        <h2 className="font-semibold">Transferimet · {b.warehouse_name}</h2>
        {central&&(d.branches.length>1?<form className={grid} onSubmit={form('transfer')}>
          {pick('destination','Dega pritëse',d.branches.filter(x=>x.id!==b.id).map(x=>({id:x.warehouse,name:name(x)})),'Zgjidh degën',true)}
          {pick('item','Artikulli',d.items.filter(x=>x.kind==='stock').map(x=>({id:x.id,name:x.code+' · '+x.name+' ('+x.quantity+' '+x.unit+')'})),'Zgjidh artikullin',true)}
          {field('quantity','Sasia','','number','0.001')}{field('date','Data',today,'date')}
          {field('description','Përshkrimi','Transferim nga '+b.name)}
          <button className="btn">Transfero mallin</button>
        </form>:<p>Shto të paktën dy degë për të transferuar mall.</p>)}
        {d.transfers.map(t=><div key={t.number} className={row}>{t.date} · {t.number} · {t.outgoing?'Dalje':'Hyrje'} {t.status==='cancelled'?'· anuluar':''}</div>)}
        {central&&<Link className="btn-secondary" href={`/b/${businessId}/inventory`}>Dokumentet e inventarit</Link>}
      </section>}
      {tab===4&&<section className="card space-y-3">
        <h2 className="font-semibold">{name(b)} · {b.address}</h2>
        <p>Arka · {b.register_name}</p><p>Magazina · {b.warehouse_name}</p>
        <h3 className="font-semibold">Pajisjet aktive</h3>
        {d.devices.map(x=><div className={row} key={x.environment+x.pos_id}>POS {x.pos_id} · {x.name} · {x.environment}</div>)}
        {!d.devices.length&&<p>Nuk ka POS aktiv.</p>}
        {central&&<><p className="text-sm">Gjatë regjistrimit të POS-it përdor degën {b.number} dhe arkën “{b.register_name}”. Magazina lidhet automatikisht.</p>
          <Link className="btn-secondary" href={`/b/${businessId}/fiscal`}>Fiskalizimi</Link></>}
      </section>}
      {central&&tab===5&&<form className={'card '+grid} onSubmit={form('rename')}>
        {field('name','Emri i degës',b.name)}{field('address','Adresa',b.address)}<button className="btn">Ruaj ndryshimet</button>
      </form>}
     </div>}
  </fieldset>;
}
