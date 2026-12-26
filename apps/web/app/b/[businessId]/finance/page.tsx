'use client';

import {useEffect,useState,type FormEvent,type ReactNode} from 'react';
import {useParams} from 'next/navigation';
import {api,eur} from '@/lib/api';
import {MONTHS} from '@/lib/payroll';

type Line={id:string;code:string;name:string;type:'expense'|'revenue';plan:string[];version:number;annual:string;
  variable:boolean;expected:string;actual:string;variance:string};
type Point={fixed:string;variable:string;rate:string|null;target:string|null;safety:string|null};
type Summary={revenue:string;expense:string;result:string;point:Point};
type Margin={id:string;name:string;code?:string;qty?:string;count?:number;cost:string;revenue:string;margin:string;marginPct:number|null};
type Report={
  from:string;to:string;edit:boolean;
  budget:{rows:Line[];planned:Summary;real:Summary};
  forecast:{today:string;start:string;doubtful:string;horizons:{days:number;end:string;inflow:string;outflow:string;balance:string}[]};
  products:Margin[];customers:Margin[];branches:Margin[];
  email:string;smtp:boolean;subscriptions:{frequency:string;active:boolean;next_day:string;last_day?:string;state?:string}[];
};
type Totals={revenue:string;expense:string;result:string;cash:string;receivables:string;payables:string};
type Group={rows:(Totals&{id:string;name:string})[];totals:Totals};
const tabs=['Buxheti','Paraja','Produktet','Klientët','Degët','Konsolidimi','Rentabiliteti','Email'];
const titles={revenue:'Të hyrat',expense:'Shpenzimet',result:'Rezultati',cash:'Paraja',receivables:'Për arkëtim',payables:'Për pagesë'};
const freqs:Record<string,string>={daily:'Ditor',weekly:'Javor',monthly:'Mujor'};
const states:Record<string,string>={sent:'Dërguar',logged:'Vetëm i regjistruar',failed:'Dështoi',pending:'Në proces',disabled:'Çaktivizuar'};
const euro=(v:string)=>eur(v)+' €';
const color=(v:string)=>Number(v)<0?'text-red-700':'text-emerald-700';

function Table({head,rows}:{head:string[];rows:ReactNode[][]}){
  return <div className="max-w-full overflow-x-auto">
    <table className="table w-full">
      <thead><tr>{head.map((h,i)=><th key={i} className={i?'num whitespace-nowrap':'text-left'}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r,i)=><tr key={i}>{r.map((cell,j)=><td key={j} className={j?'whitespace-nowrap text-right tabular-nums':'min-w-36'}>{cell}</td>)}</tr>)}</tbody>
    </table>
    {!rows.length&&<p className="py-6 text-center text-sm text-slate-500">Nuk ka të dhëna për periudhën e zgjedhur.</p>}
  </div>;
}

function Editor({line,save,close}:{line:Line;save:(values:object)=>void;close:()=>void}){
  const [split,change]=useState(line.version===0);
  function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const values=new FormData(e.currentTarget);
    save({account:line.id,version:line.version,variable:values.has('variable'),
      amounts:split?values.get('annual'):values.getAll('monthly')});
  }
  return <form className="space-y-3 rounded-lg border p-4 text-sm" onSubmit={submit}>
    <strong>{line.code} · {line.name}</strong>
    <label className="flex items-center gap-2"><input type="checkbox" checked={split} onChange={e=>change(e.target.checked)}/>Ndaj shumën vjetore në 12 muaj</label>
    {split?<label className="block">Buxheti vjetor (€)<input name="annual" className="input" type="number" required min="0" step="0.01" defaultValue={line.annual}/></label>:
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">{MONTHS.map((m,i)=>
        <label key={m}>{m}<input name="monthly" className="input w-full" type="number" required min="0" step="0.01" defaultValue={line.plan[i]}/></label>)}</div>}
    {line.type==='expense'&&line.code!=='5800'&&<label className="flex items-center gap-2">
      <input type="checkbox" name="variable" defaultChecked={line.variable}/>Kosto e ndryshueshme për llogaritjen e rentabilitetit</label>}
    <div className="flex gap-2"><button className="btn">Ruaj buxhetin</button><button type="button" className="btn-secondary" onClick={close}>Anulo</button></div>
  </form>;
}

function Budget({data,save}:{data:Report;save:(values:object)=>void}){
  const [id,choose]=useState('');
  const {rows,planned,real}=data.budget;
  const line=rows.find(r=>r.id===id);
  return <>
    <div className="grid gap-3 sm:grid-cols-3">
      {(['revenue','expense','result'] as const).map(k=>{
        const value=Number(real[k]),plan=Number(planned[k]);
        const width=plan>0?Math.min(100,Math.max(0,100*value/plan)):0;
        return <div key={k} className="card space-y-2">
          <div className="text-sm">{titles[k]}</div>
          <div className="text-xl font-semibold tabular-nums">{euro(real[k])}</div>
          <div className="h-2 overflow-hidden rounded bg-slate-100"><div className={k==='expense'&&value>plan?'h-full bg-amber-500':'h-full bg-blue-600'} style={{width:width+'%'}}/></div>
          <div className="text-sm">Plani {euro(planned[k])} {plan>0&&' · '+(value/plan*100).toFixed(1)+'%'}</div>
        </div>;
      })}
    </div>
    <section className="card space-y-4">
      <h2 className="font-semibold">Plani dhe realizimi sipas llogarive</h2>
      {data.edit&&<label className="block text-sm">Planifiko për gjithë vitin {data.from.slice(0,4)}
        <select className="input mt-1 w-full" value={id} onChange={e=>choose(e.target.value)}>
          <option value="">Zgjidh llogarinë</option>{rows.map(r=><option key={r.id} value={r.id}>{r.code} · {r.name}</option>)}
        </select></label>}
      {line&&<Editor key={line.id} line={line} save={save} close={()=>choose('')}/>}
      <Table head={['Llogaria','Plani (€)','Realizimi (€)','Realizimi − plani (€)']} rows={rows.map(r=>[
        <span key={r.id}>{r.code} · {r.name}{r.type==='expense'&&r.code!=='5800'&&<small className="block text-slate-500">{r.variable?'E ndryshueshme':'Fikse'}</small>}</span>,
        eur(r.expected),eur(r.actual),<span key="diff" className={color(r.type==='expense'?String(-Number(r.variance)):r.variance)}>{eur(r.variance)}</span>])}/>
    </section>
  </>;
}

function Profit({rows,tab}:{rows:Margin[];tab:number}){
  const [filter,setFilter]=useState('');
  const text=filter.trim().toLowerCase();
  return <section className="card space-y-4">
    <h2 className="font-semibold">Marzhi bruto · {tabs[tab]}</h2>
    <p className="text-sm">{tab===2?'Shitjet e artikujve në fatura dhe POS.':tab===3?'Faturat e shitjes pas notave të kreditit.':'Kuponët sipas degës fiskale në mjedisin aktiv, pas anulimeve.'}
      {' '}Kostoja përfshin vetëm lëvizjet e regjistruara në inventar. Kontrollo rreshtat me kosto zero para krahasimit.</p>
    <input className="input" type="search" aria-label="Kërko" placeholder="Kërko…" value={filter} onChange={e=>setFilter(e.target.value)}/>
    <Table head={[tabs[tab],tab===2?'Sasia':tab===3?'Fatura':'Kuponë','Neto (€)','Kosto (€)','Marzhi (€)','Marzhi %']}
      rows={rows.filter(r=>(r.name+' '+(r.code??'')).toLowerCase().includes(text)).map(r=>[
        r.code?r.code+' · '+r.name:r.name,r.qty??r.count,eur(r.revenue),eur(r.cost),
        <strong key={r.id} className={color(r.margin)}>{eur(r.margin)}</strong>,r.marginPct===null?'—':r.marginPct+'%'])}/>
  </section>;
}

function Consolidation({url}:{url:string}){
  const [group,set]=useState<Group>();
  const [excluded,exclude]=useState<string[]>([]);
  const [error,fail]=useState('');
  useEffect(()=>{
    let live=true;
    api<Group>(url).then(r=>{if(live)set(r)},e=>{if(live)fail(e.message)});
    return ()=>{live=false};
  },[url]);
  const keys=Object.keys(titles) as (keyof Totals)[];
  if(!group)return <p>{error||'Duke përmbledhur bizneset…'}</p>;
  const selected=group.rows.filter(b=>!excluded.includes(b.id));
  const total=(k:keyof Totals)=>{
    if(!excluded.length)return group.totals[k];
    const cents=selected.reduce((s,b)=>s+BigInt(b[k].replace('.','')),0n);
    const digits=(cents<0n?-cents:cents).toString().padStart(3,'0');
    return (cents<0n?'-':'')+digits.slice(0,-2)+'.'+digits.slice(-2);
  };
  return <section className="card space-y-3">
    <h2 className="font-semibold">Konsolidimi · {selected.length} nga {group.rows.length} biznese</h2>
    <div className="flex flex-wrap gap-3 print:hidden">{group.rows.map(b=><label key={b.id} className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={!excluded.includes(b.id)} onChange={e=>exclude(e.target.checked?excluded.filter(id=>id!==b.id):[...excluded,b.id])}/>{b.name}
    </label>)}</div>
    <p className="text-sm">Shumat në euro përfshijnë bizneset e zgjedhura. Transaksionet ndërmjet tyre mbeten në total.</p>
    <Table head={['Biznesi',...Object.values(titles)]} rows={[
      ...selected.map(b=>[b.name,...keys.map(k=>eur(b[k]))]),
      [<strong key="sum">Gjithsej</strong>,...keys.map(k=><strong key={k}>{eur(total(k))}</strong>)]
    ]}/>
  </section>;
}

export default function Finance(){
  const {businessId}=useParams<{businessId:string}>();
  const base='/businesses/'+businessId+'/finance';
  const current=Number(new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Belgrade'}).slice(0,4));
  const [year,setYear]=useState(current);
  const [month,setMonth]=useState(0);
  const [tab,show]=useState(0);
  const [version,reload]=useState(0);
  const [data,set]=useState<Report>();
  const [busy,wait]=useState(false);
  const [error,fail]=useState('');
  const [message,notify]=useState('');
  const query='?year='+year+'&month='+month;
  useEffect(()=>{
    let live=true;
    set(undefined);fail('');
    api<Report>(base+query).then(r=>{if(live)set(r)},e=>{if(live)fail(e.message)});
    return ()=>{live=false};
  },[base,query,version]);
  async function send(path:string,json:object){
    wait(true);fail('');notify('');
    try{
      await api(base+path,{method:'POST',json});
      notify(path==='/budget'?'Buxheti u ruajt.':'Cilësimi u ruajt.');
      reload(v=>v+1);
    }catch(e){fail((e as Error).message)}finally{wait(false)}
  }
  const d=data;
  return <fieldset className="min-w-0 space-y-4" disabled={busy}>
    <div className="flex flex-wrap items-center gap-2">
      <h1 className="mr-auto text-xl font-semibold">Menaxhimi financiar</h1>
      {tab!==1&&tab!==7&&<>
        <select value={year} className="input w-auto" aria-label="Viti" onChange={e=>{setYear(Number(e.target.value));notify('')}}>
          {Array.from({length:100},(_,i)=>2099-i).map(y=><option key={y}>{y}</option>)}
        </select>
        <select value={month} className="input w-auto" aria-label="Muaji" onChange={e=>{setMonth(Number(e.target.value));notify('')}}>
          <option value={0}>Gjithë viti</option>
          {MONTHS.map((m,i)=><option key={m} value={i+1}>{m}</option>)}
        </select>
      </>}
    </div>
    <div className="flex flex-wrap gap-2">{tabs.map((title,i)=>
      <button key={title} className={tab===i?'btn':'btn-secondary'} aria-pressed={tab===i} onClick={()=>{show(i);notify('');if(d)fail('')}}>{title}</button>)}</div>
    {error&&<p role="alert" className="rounded bg-red-50 p-3 text-red-800">{error}</p>}
    {message&&<p role="status" className="text-emerald-700">{message}</p>}
    {!d?!error&&'Duke u ngarkuar…':<>
      {tab===0&&<Budget data={d} save={values=>send('/budget',{year,...values})}/>}
      {tab===1&&<section className="card space-y-4">
        <h2 className="font-semibold">Parashikimi nga {d.forecast.today} · Gjendja fillestare {euro(d.forecast.start)}</h2>
        <Table head={['Horizonti','Deri më','Hyrje (€)','Dalje (€)','Gjendja (€)']} rows={d.forecast.horizons.map(h=>[
          h.days+' ditë',h.end,eur(h.inflow),eur(h.outflow),<strong key={h.days} className={color(h.balance)}>{eur(h.balance)}</strong>])}/>
        <p className="text-sm">Vlerat janë kumulative nga sot. Përfshihen faturat e hapura, vlerësimi i pagave, TVSH-ja dhe shpenzimet e kalendarit.
          Arkëtimet e vonuara mbi 60 ditë ({euro(d.forecast.doubtful)}) përjashtohen.</p>
      </section>}
      {tab>=2&&tab<=4&&<Profit key={tab} tab={tab} rows={tab===2?d.products:tab===3?d.customers:d.branches}/>}
      {tab===5&&<Consolidation url={base+'/group'+query}/>}
      {tab===6&&<section className="card space-y-4">
        <h2 className="font-semibold">Shitjet për mbulimin e kostove</h2>
        <Table head={['Burimi','Kosto fikse (€)','Të ndryshueshme (€)','Kontributi %','Pragu (€)','Mbi / nën prag (€)']}
          rows={[d.budget.planned,d.budget.real].map(({point:p},i)=>[
            i?'Realizimi':'Plani',eur(p.fixed),eur(p.variable),p.rate??'—',p.target?eur(p.target):'—',p.safety?<span key={i} className={color(p.safety)}>{eur(p.safety)}</span>:'—'])}/>
        <p className="text-sm">Pragu llogaritet duke pjesëtuar kostot fikse me normën e kontributit. Nëse të hyrat ose kontributi nuk janë pozitivë, pragu nuk llogaritet.</p>
        <p className="text-sm">Te Buxheti cakto cilat kosto ndryshojnë me shitjet. Fillimisht vetëm 5100 është e ndryshueshme. Tatimi në fitim (5800) përjashtohet.</p>
      </section>}
      {tab===7&&<section className="card space-y-4">
        <h2 className="font-semibold">Raportet personale · {d.email}</h2>
        <p className="text-sm">Raporti për periudhën e përfunduar përmban të hyrat, shpenzimet, rezultatin, paranë dhe detyrimet e këtij biznesi.</p>
        {!d.smtp&&<p className="rounded bg-amber-50 p-3 text-amber-900">Dërgimi automatik me SMTP nuk është aktiv në këtë mjedis.</p>}
        {Object.entries(freqs).map(([frequency,label])=>{
          const s=d.subscriptions.find(x=>x.frequency===frequency);
          return <div key={frequency} className="flex flex-wrap items-center gap-3 border-t pt-3">
            <div className="mr-auto"><strong>{label}</strong>
              {s?.active&&<p className="text-sm">Radha tjetër më {s.next_day}</p>}
              {s?.state&&<p className="text-sm">{s.last_day} · {states[s.state]}</p>}</div>
            <button className="btn-secondary" disabled={!d.email&&!s?.active} onClick={()=>send('/mail',{frequency,active:!s?.active})}>
              {s?.active?'Çaktivizo':'Aktivizo'} · {label}</button></div>;
        })}
      </section>}
    </>}
  </fieldset>;
}
