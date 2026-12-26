'use client';
import {useEffect,useState,type FormEvent,type ReactNode} from 'react';
import {useParams} from 'next/navigation';
import Link from 'next/link';
import {api,eur} from '@/lib/api';

type Option={id:string;name:string};
type Line={accountId:string;debit:string;credit:string;projectId?:string};
type Plan=Option&{kind:string;active:boolean;payload:{amount?:string;lines?:Line[];direction?:string;account?:string}};
type Data={
 accounts:(Option&{code:string;type:string})[];permissions:string[];approval:boolean;plans:Plan[];
 dues:{id:string;plan:string;due:string;entry_id?:string;status:string;reversed:boolean;ready:boolean;lines:Line[]}[];
 centres:(Option&{code:string;department:string;status:string;expense:string;revenue:string})[];
 fx:{entry_id:string;status:string;date:string;description:string;settlement?:string;settlement_status?:string;difference:string;reopened:boolean;reversed:boolean}[];
 checks:Record<string,number>;
 documents:{id:string;title:string;day:string;version:string;kind:string;approved:boolean;own:boolean;lines:{account:string;description:string;value:string}[]}[];
 suggestions:{id:string;name:string;amount:string;date:string;description:string;counterparty:string;account:string}[];
};
const names:Record<string,string>={template:'Shabllon',monthly:'Periodik',income:'Të ardhura të shtyra',expense:'Shpenzim i parapaguar',bank:'Bankë',
  drafts:'Regjistrime draft',invoices:'Fatura draft',pending:'Këste pa regjistrim',unmatched:'Transaksione pa përputhje',inactive:'Regjistrime me llogari joaktive',unbalanced:'Regjistrime të pabalancuara'};
const tabs=['Planet','Shabllonet','Banka','Valutat','Miratimi','Kontrolli mujor','Qendrat e kostos'];
function field(key:string,label:string,type='text',value?:string,step='0.01'){
 return <label className="min-w-0">{label}<input name={key} className="input w-full min-w-0" type={type} defaultValue={value} required min={type==='number'?step:undefined} step={type==='number'?step:undefined}/></label>;
}
const row='flex flex-wrap items-center gap-3 border-t py-3 text-sm';
const label=(a:Option&{code:string})=>a.code+' · '+a.name;
export default function Automation(){
 const {businessId}=useParams<{businessId:string}>();
 const base='/businesses/'+businessId;
 const [month,select]=useState(()=>new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Belgrade'}).slice(0,7));
 const [data,set]=useState<Data>();
 const [busy,wait]=useState(false);
 const [error,fail]=useState('');
 const [success,notify]=useState('');
 const [tab,show]=useState(0);
 const [kind,choose]=useState('expense');
 const [count,size]=useState(2);
 const [version,refresh]=useState(0);
 useEffect(()=>{
   let live=true;
   set(undefined);fail('');
   api<Data>(base+'/automation?month='+month).then(d=>{if(live)set(d)},e=>{if(live)fail(e.message)});
   return ()=>{live=false};
 },[base,month,version]);
 async function send(json:object,path='/automation'){
   if(busy)return;
   wait(true);fail('');notify('');
   try{
     await api(base+path,{method:'POST',json});
     notify('Veprimi u krye me sukses.');
     refresh(n=>n+1);
   }catch(e){fail((e as Error).message)}finally{wait(false)}
 }
 const d=data;
 const can=(permission:string)=>d?.permissions.includes(permission);
 const edit=can('journal.create');
 const account=(id?:string)=>{const a=d?.accounts.find(x=>x.id===id);return a?label(a):'Llogari joaktive'};
 const options=(key:string,title:string,items:Option[],optional=false)=><label className="min-w-0">{title}
   <select className="input w-full" name={key} defaultValue="" required={!optional}>
     <option value="">{optional?'Pa qendër':'Zgjidh…'}</option>
     {items.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}
   </select></label>;
 const acc=(key:string,title:string,type?:string)=>options(key,title,(d?.accounts??[]).filter(a=>!type||a.type===type).map(a=>({...a,name:label(a)})));
 const centre=options('centre','Qendra e kostos',d?.centres.filter(x=>x.status==='active').map(x=>({...x,name:label(x)}))??[],true);
 const date=field('date','Data','date',month+'-01');
 const amount=field('amount','Shuma','number');
 const rate=field('rate','EUR për njësi të valutës','number',undefined,'0.00000001');
 const title=field('name','Përshkrimi');
 const form=(action:string,button:string,children:ReactNode,id?:string)=>{
   function submit(e:FormEvent<HTMLFormElement>){
     e.preventDefault();
     const v=Object.fromEntries(new FormData(e.currentTarget)) as Record<string,string>;
     if(action==='template'){
       const lines=Array.from({length:count},(_,i)=>({accountId:v['a'+i],[v['s'+i]]:v['v'+i],projectId:v.centre||null}));
       void send({action,name:v.name,lines});
     }else void send({...v,action,id:id??v.id,centre:v.centre||null});
   }
   return edit&&<form key={action} onSubmit={submit} className="my-3 grid min-w-0 items-end gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
    {children}<button className="btn">{button}</button></form>;
 };
 const stop=(p:Plan)=>edit&&p.active&&<button className="btn-secondary" onClick={()=>confirm('Ndalo planin? Regjistrimet e krijuara ruhen.')&&send({action:'stop',id:p.id})}>Ndalo</button>;
 const templates=d?.plans.filter(p=>p.kind==='template')??[];
 const lines=(rows:Line[])=>rows.map((l,i)=><p className="text-sm" key={i}>{account(l.accountId)} · {Number(l.debit)?'D '+eur(l.debit):'K '+eur(l.credit)} €</p>);
 return <div className="space-y-4">
   <div className="flex flex-wrap items-center gap-3">
     <h1 className="mr-auto text-xl font-semibold">Automatizimi i kontabilitetit</h1>
     <Link className="btn-secondary" href={`/b/${businessId}/journal`}>Regjistrimet</Link>
     <input aria-label="Muaji" className="input w-auto" type="month" value={month} disabled={busy} onChange={e=>e.target.value&&select(e.target.value)}/>
   </div>
   {error&&<p role="alert" className="rounded bg-red-50 p-3 text-red-800">{error}</p>}
   {success&&<p role="status" className="rounded bg-green-50 p-2 text-green-800">{success}</p>}
   {d?<fieldset key={version} disabled={busy} className="min-w-0 space-y-4">
    <div className="flex flex-wrap gap-2">{tabs.map((t,i)=>(i!==2||can('bank.manage'))&&<button key={i} className={tab===i?'btn':'btn-secondary'} onClick={()=>{show(i);fail('');notify('')}}>{t}</button>)}</div>
    {tab===0&&<section className="card space-y-3">
     <h2 className="font-semibold">Planet mujore</h2>
     <p className="text-sm">Regjistro pagesën ose arkëtimin fillestar veçmas. Plani shpërndan shumën totale në drafte mujore. Kontrolli automatik kryhet çdo 15 minuta.</p>
     {edit&&<select className="input" aria-label="Plani" value={kind} onChange={e=>choose(e.target.value)}>
       {['expense','income','monthly'].map(k=><option key={k} value={k}>{names[k]}</option>)}</select>}
     {form(kind,'Krijo plan',<>{title}{date}{field('months','Muaj (1–120)','number','12','1')}
       {kind==='monthly'?options('id','Shablloni',templates):<>{amount}
        {acc('debit',kind==='expense'?'Debi · shpenzimi':'Debi · detyrimi i shtyrë',kind==='expense'?'expense':'liability')}
        {acc('credit',kind==='expense'?'Kredi · parapagimi':'Kredi · të hyrat',kind==='expense'?'asset':'revenue')}{centre}</>}</>)}
     {d.plans.filter(p=>['monthly','income','expense'].includes(p.kind)).map(p=>{
       const dues=d.dues.filter(x=>x.plan===p.id);
       const posted=dues.filter(x=>x.status==='posted'&&!x.reversed).reduce((n,x)=>n+Number(x.lines[0].debit),0);
       return <details className="border-t pt-3" key={p.id}><summary className="cursor-pointer">{p.name} · {names[p.kind]} {p.active?'':'· ndalur'}
        {p.payload.amount&&' · mbeten '+(Number(p.payload.amount)-posted).toFixed(2)+' €'}</summary>
        {stop(p)}
        {dues.map(x=><div key={x.id} className={row}><strong>{x.due}</strong><div>{lines(x.lines)}</div>
          <span className="ml-auto">{x.reversed?'Stornuar':x.status==='posted'?'Postuar':x.entry_id?'Draft':'Planifikuar'}</span>
          {edit&&x.ready&&!x.entry_id&&<button className="btn-secondary" onClick={()=>send({action:'generate',id:x.id})}>Gjenero tani</button>}</div>)}
       </details>;
     })}
    </section>}
    {tab===1&&<section className="card">
     <h2 className="font-semibold">Shabllon i balancuar</h2>
     {form('template','Ruaj shabllonin',<>{title}{centre}<div className="flex gap-2">
       <button className="btn-secondary" type="button" onClick={()=>size(n=>Math.min(100,n+1))}>+ Rresht</button>
       {count>2&&<button type="button" className="btn-secondary" onClick={()=>size(count-1)}>− Rresht</button>}</div>
       {Array.from({length:count},(_,i)=><div key={i} className="col-span-full grid gap-2 sm:grid-cols-3">
         {acc('a'+i,'Llogaria '+(i+1))}<select aria-label="Ana" className="input self-end" name={'s'+i} defaultValue={i?'credit':'debit'}><option value="debit">Debi</option><option value="credit">Kredi</option></select>
         {field('v'+i,'Euro','number')}</div>)}</>)}
     {templates.map(p=><div className="border-t py-3" key={p.id}><strong>{p.name}</strong>{lines(p.payload.lines??[])}
       {form('apply','Krijo draft',date,p.id)}{stop(p)}</div>)}
    </section>}
    {tab===2&&<section className="card">
     <h2 className="font-semibold">Kategorizimi sipas tekstit në ekstrakt</h2>
     {form('bank','Ruaj rregullin',<>{field('name','Teksti (min. 3 shkronja)')}
       {options('direction','Drejtimi',[{id:'in',name:'Hyrje'},{id:'out',name:'Dalje'}])}{acc('account','Llogaria')}</>)}
     {d.plans.filter(p=>p.kind==='bank').map(p=><div className={row} key={p.id}>{p.name} · {p.payload.direction==='in'?'Hyrje':'Dalje'} · {account(p.payload.account)} {stop(p)}</div>)}
     <h3 className="my-4 font-semibold">Propozimet për {month}</h3>
     {d.suggestions.length===0&&'Nuk ka përputhje.'}
     {d.suggestions.map((s,i)=><div className={row} key={i}><div>{s.date} · {s.counterparty} {s.description}
       <p>{s.name} → {account(s.account)}</p></div><strong className="ml-auto">{eur(s.amount)} €</strong>
       <button className="btn-secondary" onClick={()=>confirm('Posto këtë transaksion në '+account(s.account)+'?')&&
        send({lines:[{accountId:s.account,amount:s.amount.replace('-','')}]},'/bank/transactions/'+s.id+'/match')}>Konfirmo dhe posto</button>
     </div>)}
    </section>}
    {tab===3&&<section className="card">
     <h2 className="font-semibold">Pozicion në valutë</h2>
     <p className="text-sm">Jep kursin në euro për një njësi. Regjistrimi dhe shlyerja e plotë krijohen si drafte në EUR. Postoji te Regjistrimet.</p>
     {form('fx','Krijo draft',<>{title}{date}{field('currency','Valuta ISO','text','USD')}{amount}{rate}
       {options('side','Lloji',[{id:'asset',name:'E arkëtueshme'},{id:'liability',name:'E pagueshme'}])}
       {acc('account','Llogaria valutore')}{acc('other','Kundërllogaria')}{centre}</>)}
     {d.fx.map(x=><div key={x.entry_id} className="border-t py-3"><strong>{x.date} · {x.description}</strong>
       <p>{x.reversed?'Stornuar':x.status==='draft'?'Draft':x.settlement&&!x.reopened?
        (x.settlement_status==='posted'?'Shlyer':'Draft i shlyerjes')+' · diferenca '+eur(x.difference)+' €':'E hapur'}</p>
       {x.status==='posted'&&!x.reversed&&(!x.settlement||x.reopened)&&form('settle','Përgatit shlyerjen',<>{date}{rate}
         {acc('bank','Banka ose arka','asset')}{acc('gain','Fitimi nga kursi','revenue')}{acc('loss','Humbja nga kursi','expense')}</>,x.entry_id)}
     </div>)}
    </section>}
    {tab===4&&<section className="card space-y-3">
     <p>Miratimi nga një person tjetër për faturat dhe regjistrimet manuale ose automatike është <strong>{d.approval?'aktiv':'joaktiv'}</strong>. Pas miratimit, posto draftin në modulin përkatës.</p>
     {can('period.close')&&<button className="btn-secondary" onClick={()=>confirm('Ndrysho kërkesën për miratim në gjithë biznesin?')&&send({action:'policy',enabled:!d.approval})}>{d.approval?'Çaktivizo':'Aktivizo'} miratimin</button>}
     {d.documents.map(x=><details key={x.id} className="border-t pt-3"><summary className="cursor-pointer">{x.day} · {x.title} · {x.approved?'Miratuar':x.own?'Draft i imi':'Draft'}</summary>
       {x.lines.map((l,i)=><p key={i} className="py-1 text-sm">{account(l.account)} · {l.description} · {l.value}</p>)}
       {x.kind==='invoice'&&<Link className="btn-secondary" href={`/b/${businessId}/invoices/${x.id}`}>Shiko faturën</Link>}
       {d.approval&&!x.approved&&!x.own&&can(x.kind==='invoice'?'invoices.issue':'journal.post')&&<button className="btn" onClick={()=>send({action:'review',kind:x.kind,id:x.id,version:x.version})}>Mirato</button>}
     </details>)}
    </section>}
    {tab===5&&<section className="card">
     <h2 className="font-semibold">Para mbylljes së muajit · {month}</h2>
     <p className="my-3 text-sm">Këstet e pagjeneruara dhe regjistrimet draft bllokojnë mbylljen. Verifiko edhe paralajmërimet e tjera.</p>
     {Object.entries(d.checks).map(([key,n])=><div key={key} className={row}>{names[key]}<strong className={n?'ml-auto text-amber-800':'ml-auto text-green-700'}>{n}</strong></div>)}
     <Link href={`/b/${businessId}/periods`} className="btn-secondary">Periudhat</Link>
    </section>}
    {tab===6&&<section className="card">
     <h2 className="font-semibold">Rezultati sipas departamenteve · {month}</h2>
     {can('projects.manage')&&form('centre','Krijo qendër',<>{field('code','Kodi')}{field('name','Qendra')}{field('department','Departamenti')}</>)}
     {Array.from(new Set(d.centres.map(x=>x.department))).map(dep=>{
       const rows=d.centres.filter(x=>x.department===dep);
       return <div key={dep} className="mt-3"><strong>{dep} · {rows.reduce((n,x)=>n+Number(x.revenue)-Number(x.expense),0).toFixed(2)} €</strong>
         {rows.map(x=><div className={row} key={x.id}>{label(x)}<span className="ml-auto">Të hyra {eur(x.revenue)} € · Shpenzime {eur(x.expense)} €</span></div>)}</div>
     })}
    </section>}
   </fieldset>:!error&&'Duke u ngarkuar…'}
 </div>;
}
