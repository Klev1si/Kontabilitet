'use client';

import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useParams } from 'next/navigation';
import { useEffect,useState } from 'react';
import { api,eur,qty,type Account } from '@/lib/api';
import { findItem } from '@/lib/barcode';
import type { Item, Warehouse } from '@/lib/inventory';
import { useCan } from '@/components/business-context';

const Camera=dynamic(()=>import('../../fiscal/camera-scanner'),{ssr:false});
type Meta={id:string;parent:string|null;expiry:string|null;serial:string|null;lot:string|null;fifo:boolean;days:number|null};
type Tools={today:string;tracked:Meta[];costs:{item:string;layer:string;q:string;v:string}[];
  devices:{id:string;name:string;pos:number;branch:number;environment:string;warehouse:string|null}[];
  damage:{id:string;number:string;reason:string;date:string;warehouse:string;cost:string;status:string}[]};
type Save=(path:string,json:unknown,text:string)=>Promise<boolean>;
const str=(f:FormData,k:string)=>String(f.get(k)??'').trim();
const label=(i:Item)=>i.code+' · '+i.name;
const tabs={item:'Artikujt dhe FIFO',expiry:'Skadencat',count:'Numërimi me kamerë',damage:'Dëmtimet',pos:'Magazinat e POS-it'};

export default function ToolsPage(){
  const {businessId}=useParams<{businessId:string}>();
  const can=useCan(),manage=can('inventory.manage');
  const base='/businesses/'+businessId,root=base+'/inventory',url='/b/'+businessId+'/inventory';
  const [tab,setTab]=useState('item');
  const [data,setData]=useState<Tools>();
  const [items,setItems]=useState<Item[]>([]);
  const [whs,setWhs]=useState<Warehouse[]>([]);
  const [expenses,setExpenses]=useState<Account[]>([]);
  const [id,setId]=useState('');
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  async function load(){
    const [d,i,w,a]=await Promise.all([api<Tools>(root+'/tools'),api<Item[]>(root+'/items'),api<Warehouse[]>(root+'/warehouses'),api<Account[]>(base+'/accounts')]);
    setData(d);setItems(i.filter(x=>x.kind==='stock'));setWhs(w.filter(x=>x.active).sort((x,y)=>Number(y.isDefault)-Number(x.isDefault)));
    setExpenses(a.filter(x=>x.isActive&&x.isPostable&&x.type==='expense'));
  }
  useEffect(()=>{load().catch(e=>setError(e.message))},[root]);
  const save:Save=async(path,json,text)=>{
    setBusy(true);setError('');setNotice('');
    try{
      await api(root+path,{method:'POST',json});
      setNotice(text);
      await load().catch(()=>setError('U ruajt. Rifresko faqen për të parë ndryshimet.'));
      return true;
    }catch(e){setError((e as Error).message);return false}finally{setBusy(false)}
  };
  const item=items.find(i=>i.id===id);
  const meta=data?.tracked.find(t=>t.id===id);
  const active=items.filter(i=>i.active);
  const expiring=data?.tracked.filter(t=>t.expiry&&Number(items.find(i=>i.id===t.id)?.totalQuantity)>0)??[];
  const near=expiring.filter(t=>t.days!==null&&t.days<=30);
  const picker=<label className="label block">Artikulli<select className="input" value={id} onChange={e=>{setId(e.target.value);setNotice('');setError('')}}>
    <option value="">Zgjidh artikullin</option>{active.map(i=><option key={i.id} value={i.id}>{label(i)}</option>)}
  </select></label>;
  return <div className="space-y-4">
    <Link className="text-blue-700 underline" href={url}>← Inventari</Link>
    <h1 className="text-2xl font-semibold">Inventari i avancuar</h1>
    <nav className="flex flex-wrap gap-2">{Object.entries(tabs).map(([k,t])=>{
      if((k==='pos'&&!can('fiscal.manage'))||(k==='count'&&!manage))return null;
      return <button className={tab===k?'btn':'btn-secondary'} key={k} disabled={busy} onClick={()=>{setTab(k);setNotice('');setError('')}}>{t}{k==='expiry'?' ('+near.length+')':''}</button>
    })}</nav>
    {error&&<p role="alert" className="text-red-700">{error}</p>}
    {notice&&<p role="status" className="text-emerald-800">{notice}</p>}
    {data&&<fieldset className="min-w-0 space-y-4" disabled={busy}>
      {tab==='item'&&<>
        <div className="card space-y-2">{picker}
          {item&&<p>Gjendja · {qty(item.totalQuantity)} {item.unit} · {eur(item.totalValue)} € · {meta?.fifo?'FIFO':'Mesatare e ponderuar'}</p>}
          {meta?.parent&&<button className="underline" onClick={()=>setId(meta.parent!)}>Artikulli bazë · {items.find(i=>i.id===meta.parent)?.name}</button>}
          {data.tracked.filter(t=>t.parent===id).map(t=><button className="block text-left underline" onClick={()=>setId(t.id)} key={t.id}>{items.find(i=>i.id===t.id)?.name}</button>)}
        </div>
        {item&&<div key={id} className="space-y-4">
          {!meta?.serial&&<section className="card space-y-3">
            <h2 className="font-semibold">Njësitë dhe paketimet</h2>
            <p className="text-sm">Skanimi shndërron paketimin në njësi bazë. Shitja përdor çmimin për {item.unit}.</p>
            {item.packs?.map(p=><div key={p.id} className="flex flex-wrap justify-between gap-2">
              <span>1 {p.label} = {qty(p.factor)} {item.unit} · {p.barcode} · {eur(Number(item.salePrice)*Number(p.factor))} €</span>
              {manage&&<button className="underline text-red-700" onClick={()=>confirm('Të hiqet ky paketim?')&&save('/tools/'+p.id+'/remove-unit',{},'Paketimi u hoq.')}>Hiq</button>}
            </div>)}
            {manage&&<form className="grid gap-3 sm:grid-cols-2" onSubmit={async e=>{
              e.preventDefault();const form=e.currentTarget,f=new FormData(form);
              if(await save('/tools/'+id+'/unit',Object.fromEntries(f),'Njësia u ruajt.'))form.reset();
            }}>
              <label className="label">Njësia alternative<input className="input" name="label" placeholder="Pako" required maxLength={20}/></label>
              <label className="label">Sa {item.unit} për njësi?<input className="input" type="number" step=".001" min=".001" name="factor" required/></label>
              <label className="label">Barkodi i paketimit<input className="input" name="barcode" maxLength={40} required/></label>
              <div className="self-end"><button className="btn">Shto njësinë</button></div>
            </form>}
          </section>}
          {manage&&!meta?.parent&&<form className="card space-y-3" onSubmit={async e=>{
            e.preventDefault();const form=e.currentTarget,f=new FormData(form);
            if(await save('/tools/'+id+'/variant',{...Object.fromEntries(f),expiry:str(f,'expiry')||null},'Artikulli i ri u krijua me stok zero. Zgjidhe gjatë pranimit.'))form.reset();
          }}>
            <h2 className="font-semibold">Variant, LOT ose numër serik</h2>
            <p className="text-sm">Çdo kod ka gjendjen e vet. Për numrin serik lejohet vetëm një copë. Zgjidh të paktën një veçori përveç kodit.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {Object.entries({code:'Kodi i ri',barcode:'Barkodi',lot:'LOT',serial:'Numri serik',model:'Modeli',size:'Madhësia',color:'Ngjyra',expiry:'Data e skadimit'}).map(([key,title])=>
                <label className="label" key={key}>{title}<input className="input" name={key} required={key==='code'} maxLength={key==='code'||key==='barcode'?40:60} type={key==='expiry'?'date':'text'}/></label>)}
            </div>
            <button className="btn">Krijo variantin</button>
          </form>}
          <section className="card space-y-2">
            <h2 className="font-semibold">Metoda e kostos</h2>
            {meta?.fifo?<><p>FIFO · sipas radhës së postimit në të gjitha magazinat</p>
              {data.costs.filter(l=>l.item===id).map((l,i)=><p key={l.layer}>Shtresa {i+1} · {qty(l.q)} {item.unit} · {eur(l.v)} €</p>)}</>:<>
              <p>Mesatare e ponderuar. Me FIFO, gjendja ekzistuese ruhet si një shtresë e vetme. Aktivizimi është i përhershëm për këtë artikull.</p>
              {manage&&<button className="btn-secondary" onClick={()=>confirm('Aktivizo FIFO për '+item.name+'? Ky veprim nuk zhbëhet.')&&save('/tools/'+id+'/fifo',{},'FIFO u aktivizua.')}>Aktivizo FIFO</button>}
            </>}
          </section>
        </div>}
      </>}
      {tab==='expiry'&&<section className="card space-y-3">
        <h2 className="font-semibold">Artikuj me stok dhe afat skadimi</h2>
        <p>{near.length} artikuj të skaduar ose me afat deri në 30 ditë.</p>
        {expiring.map(t=>{
          const i=items.find(x=>x.id===t.id)!;
          return <div key={t.id} className="border-t pt-2">
            <Link href={url+'/items/'+t.id} className="underline">{label(i)}</Link>
            <p className={t.days!<0?'text-red-700':t.days!<=30?'text-amber-800':''}>{qty(i.totalQuantity)} {i.unit} · {t.expiry} · {t.days!<0?'Skaduar':t.days===0?'Skadon sot':t.days+' ditë'}</p>
          </div>
        })}
      </section>}
      {tab==='count'&&<Count root={root} items={active} whs={whs} today={data.today} save={save}/>}
      {tab==='damage'&&<>
        {manage&&<form className="card space-y-3" onSubmit={async e=>{
          e.preventDefault();const form=e.currentTarget,f=new FormData(form);
          if(!id||!confirm('Të zbritet malli i dëmtuar nga stoku?'))return;
          if(await save('/documents',{kind:'issue',damage:true,description:'Dëmtim · '+str(f,'reason'),date:str(f,'date'),warehouseId:str(f,'wh'),
            counterpartAccountId:str(f,'account'),lines:[{itemId:id,quantity:str(f,'quantity')}]},'Dëmtimi u regjistrua.'))form.reset();
        }}>
          <h2 className="font-semibold">Regjistro mall të dëmtuar</h2>{picker}
          <label className="label block">Magazina<select className="input" name="wh" required>{whs.map(w=><option value={w.id} key={w.id}>{w.name}</option>)}</select></label>
          <label className="label block">Data<input name="date" type="date" className="input" defaultValue={data.today} required/></label>
          <label className="label block">Sasia<input name="quantity" type="number" step=".001" min=".001" className="input" required/></label>
          <label className="label block">Arsyeja<input name="reason" required maxLength={280} className="input"/></label>
          <label className="label block">Shpenzimi<select className="input" name="account" defaultValue={expenses.find(a=>a.code==='5900')?.id} required>
            {expenses.map(a=><option value={a.id} key={a.id}>{a.code} · {a.name}</option>)}
          </select></label>
          <button className="btn" disabled={!id}>Regjistro dëmtimin</button>
        </form>}
        {data.damage.map(d=><Link className="card block underline" href={url+'/'+d.id} key={d.id}>{d.number} · {d.date} · {d.warehouse} · {d.reason} · {eur(d.cost)} € {d.status==='cancelled'?'· Anuluar':''}</Link>)}
      </>}
      {tab==='pos'&&<section className="card space-y-4">
        <h2 className="font-semibold">Nga cila magazinë del malli?</h2>
        {!data.devices.length&&<p>Nuk ka pajisje aktive.</p>}
        {data.devices.map(d=><form key={d.id} className="flex flex-wrap gap-2 items-end" onSubmit={e=>{
          e.preventDefault();const f=new FormData(e.currentTarget);
          void save('/tools/'+d.id+'/warehouse',{warehouse:str(f,'wh')||null},'Magazina e POS-it u ruajt.');
        }}>
          <label className="label flex-1 min-w-0">{d.name} · {d.environment} · Dega {d.branch} · POS {d.pos}
            <select className="input" name="wh" defaultValue={d.warehouse??''}>
              <option value="">Magazina kryesore</option>
              {d.warehouse&&!whs.some(w=>w.id===d.warehouse)&&<option value={d.warehouse} disabled>Magazinë joaktive</option>}
              {whs.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </label>
          <button className="btn">Ruaj</button>
        </form>)}
      </section>}
    </fieldset>}
  </div>
}

function Count({root,items,whs,today,save}:{root:string;items:Item[];whs:Warehouse[];today:string;save:Save}){
  const [warehouse,setWarehouse]=useState(whs[0]?.id??'');
  const [rows,setRows]=useState<Record<string,string>>({});
  const [stock,setStock]=useState<Item[]>([]);
  const [error,setError]=useState('');
  const [term,setTerm]=useState('');
  const [revision,setRevision]=useState(0);
  const [posting,setPosting]=useState(false);
  useEffect(()=>{
    if(!warehouse)return;
    let active=true;
    setStock([]);
    api<Item[]>(root+'/items?warehouseId='+warehouse).then(list=>{if(active)setStock(list)},e=>{if(active)setError(e.message)});
    return ()=>{active=false};
  },[root,warehouse,revision]);
  function scan(code:string,camera=false){
    if(posting)return;
    const hit=findItem(items,code,camera?'camera':'input');
    if(!hit)return;
    if('error' in hit){setError(hit.error);return}
    setError('');setTerm('');
    const id=hit.item.id;
    setRows(prev=>({...prev,[id]:String(Number(((Number(prev[id])||0)+Number(hit.quantity)).toFixed(3)))}));
    return hit.item.name;
  }
  const selected=Object.keys(rows);
  return <section className="card space-y-4">
    <h2 className="font-semibold">Numërimi fizik · {today}</h2>
    <p className="text-sm">Numëro të gjithë stokun e artikujve të zgjedhur në këtë magazinë. Artikujt e palistuar nuk ndryshojnë. Numërimi ruhet vetëm pasi e konfirmon. Mos e ndërro skedën gjatë numërimit.</p>
    <label className="label block">Magazina<select className="input" value={warehouse} onChange={e=>{
      if(selected.length&&!confirm('Të pastrohet numërimi për të ndërruar magazinën?'))return;
      setRows({});setWarehouse(e.target.value);
    }}>{whs.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
    <form onSubmit={e=>{e.preventDefault();scan(term)}} className="flex flex-wrap gap-2">
      <input className="input flex-1 min-w-40" aria-label="Barkodi ose kodi" placeholder="Barkodi ose kodi" value={term} onChange={e=>setTerm(e.target.value)}/>
      <button className="btn-secondary">Shto</button>
    </form>
    {!posting&&<Camera inventory key={warehouse} onScan={code=>scan(code,true)}/>}
    {error&&<p role="alert" className="text-red-700">{error}</p>}
    <form className="space-y-3" onSubmit={async e=>{
      e.preventDefault();
      const f=new FormData(e.currentTarget);
      const lines=selected.map(itemId=>({itemId,counted:rows[itemId],expected:stock.find(i=>i.id===itemId)?.quantity,unitCost:str(f,itemId)||undefined}));
      if(!confirm('Të postohen diferencat për '+selected.length+' artikuj në këtë magazinë?'))return;
      setPosting(true);
      if(await save('/documents',{kind:'count',warehouseId:warehouse,date:today,description:'Numërim fizik me skaner',lines},'Inventarizimi u postua.')){
        setRows({});setRevision(n=>n+1);
      }
      setPosting(false);
    }}>
      {selected.map(id=>{
        const i=stock.find(x=>x.id===id);
        if(!i)return null;
        return <div key={id} className="space-y-2 border-t pt-2">
          <strong>{label(i)}</strong>
          <p>Gjendja {qty(i.quantity)} {i.unit} · Diferenca {qty(Number(rows[id])-Number(i.quantity))}</p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="label">Numëruar<input type="number" required min="0" step=".001" className="input" value={rows[id]} onChange={e=>setRows({...rows,[id]:e.target.value})}/></label>
            {!Number(i.totalQuantity)&&Number(rows[id])>0&&<label className="label">Kosto për njësi (€)<input name={id} className="input" type="number" min="0" step=".0001" required/></label>}
            <button type="button" className="btn-secondary" onClick={()=>setRows(prev=>{const next={...prev};delete next[id];return next})}>Hiq</button>
          </div>
        </div>
      })}
      {selected.length>0&&<button className="btn" disabled={!warehouse||!selected.every(id=>stock.some(i=>i.id===id))}>Posto diferencat</button>}
    </form>
  </section>
}
