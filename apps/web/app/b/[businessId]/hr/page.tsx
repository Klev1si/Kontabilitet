'use client';
import {useEffect,useState,type FormEvent} from 'react';
import {useParams} from 'next/navigation';
import Link from 'next/link';
import {api,eur} from '@/lib/api';

type Change={id:string;kind:string;amount:string;label:string;hours?:string;rate?:string};
type Data={
  people:{id:string;name:string;pending:number;expiry?:string}[];
  manage:boolean; id?:string; users?:{id:string;email:string}[];
  profile?:{user_id:string;employee_extra:string;employer_extra:string};
  balance:{quota:number;used:number};
  contracts:{id:string;reference:string;kind:string;starts:string;ends?:string;note:string}[];
  times:{id:string;kind:string;starts:string;ends?:string;pause:number;minutes:number;source:string}[];
  leaves:{id:string;kind:string;days:string;status:string}[];
  changes:Change[];
  slip?:{gross:string;pension_employee:string;pension_employer:string;tax:string;net:string;transfer:string;changes?:Change[]};
};
const labels:Record<string,string>={work:'Punë',shift:'Turn',annual:'Vjetor',medical:'Mjekësor',pending:'Në pritje',approved:'Miratuar',rejected:'Refuzuar',cancelled:'Anuluar',bonus:'Bonus',advance:'Avans',deduction:'Ndalesë',overtime:'Orë shtesë'};
const sections=['Orari','Pushimet','Paga','Kontratat','Cilësimet'];
function field(name:string,label:string,type='text',value?:string|number,optional=false,max?:number){
  return <label className="block min-w-0 flex-1 text-sm">{label}
    <input className="input mt-1 w-full min-w-0" name={name} type={type} required={!optional} defaultValue={value}
      min={type==='number'?0:undefined} max={max} step={type==='number'?(name==='pause'||name==='days'?1:0.01):undefined}/>
  </label>;
}
export default function Personnel(){
  const {businessId}=useParams<{businessId:string}>();
  const base=`/businesses/${businessId}`;
  const [month,setMonth]=useState(()=>new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Belgrade'}).slice(0,7));
  const [employee,select]=useState('');
  const [version,reload]=useState(0);
  const [data,set]=useState<Data>();
  const [busy,wait]=useState(false);
  const [error,fail]=useState('');
  const [tab,show]=useState(0);
  const [kind,choose]=useState('bonus');
  const [days,pick]=useState<string[]>([]);
  useEffect(()=>{
    let live=true;
    set(undefined); fail(''); pick([]);
    api<Data>(base+'/hr?month='+month+(employee?'&employee='+employee:'')).then(d=>{
      if(live){set(d); if(!d.manage && tab===4) show(0)}
    },e=>{if(live) fail(e.message)});
    return ()=>{live=false};
  },[base,month,employee,version]);
  async function send(action:string,values:Record<string,unknown>={}){
    if(busy || !data?.id)return;
    wait(true);fail('');
    try{
      await api(base+'/hr',{method:'POST',json:{action,employee:data.id,month,...values}});
      reload(v=>v+1);
    }catch(e){fail((e as Error).message)}finally{wait(false)}
  }
  function submit(action:string){
    return (e:FormEvent<HTMLFormElement>)=>{
      e.preventDefault();
      const values=Object.fromEntries(new FormData(e.currentTarget));
      if(action==='leave' && !days.length){fail('Shto ditët e punës për pushim');return}
      void send(action,{...values,...(action==='leave'?{days}:{}),...(values.ends===''?{ends:null}:{}),...(values.user===''?{user:null}:{})});
    };
  }
  const d=data,manager=d?.manage;
  const me=d?.people.find(p=>p.id===d.id);
  const open=d?.times?.find(t=>!t.ends);
  const hours=(k:string)=>(d?.times?.filter(t=>t.kind===k).reduce((n,t)=>n+(t.minutes||0),0)??0)/60;
  const slip=d?.slip;
  const grid='grid gap-3 sm:grid-cols-2 items-end';
  const row='flex flex-wrap items-center gap-2 border-t py-3 text-sm break-words';
  const save=(name:string)=><button className="btn" type="submit">{name}</button>;
  const cancel=(action:string,id:string)=><button className="btn-secondary" onClick={()=>confirm('Anulo regjistrimin?')&&send(action,{id})}>Anulo</button>;
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-3">
      <h1 className="mr-auto text-xl font-semibold">{manager?'Personeli':'Portali im'}</h1>
      {manager&&<Link className="btn-secondary" href={`/b/${businessId}/payroll`}>Pagat dhe punonjësit</Link>}
      <input aria-label="Muaji" type="month" className="input w-auto" value={month} disabled={busy} onChange={e=>e.target.value&&setMonth(e.target.value)}/>
    </div>
    {error&&<p role="alert" className="sticky top-2 z-10 rounded bg-red-50 p-3 text-red-800">{error}</p>}
    {!d?!error&&'Duke u ngarkuar…':!me?<p className="card">{manager?'Shto punonjës te Pagat.':'Kërko nga administratori të lidhë llogarinë tënde me kartelën e punonjësit.'}</p>:
    <fieldset disabled={busy} className="min-w-0 space-y-4" key={me.id+month+version}>
      {manager?<label className="block">Punonjësi
        <select className="input w-full" value={me.id} onChange={e=>select(e.target.value)}>
          {d.people.map(p=><option key={p.id} value={p.id}>{p.name}{p.pending?' · '+p.pending+' në pritje':''}{p.expiry?' · afati '+p.expiry:''}</option>)}
        </select></label>:<h2 className="font-semibold">{me.name}</h2>}
      {me.expiry&&<p className="rounded bg-amber-50 p-3 text-amber-900">Kontrata ka skaduar ose skadon brenda 30 ditëve ({me.expiry}).</p>}
      <div className="flex flex-wrap gap-2">{sections.map((s,i)=>(i!==4||manager)&&<button key={s} className={tab===i?'btn':'btn-secondary'} onClick={()=>{show(i);fail('')}}>{s}{i===1&&me.pending>0?' ('+me.pending+')':''}</button>)}</div>
      {tab===0&&<section className="card space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <strong className="mr-auto">Planifikuar {hours('shift').toFixed(2)} h · Punuar {hours('work').toFixed(2)} h</strong>
          {open&&<span>Hyrja {open.starts}</span>}
          <button className="btn" onClick={()=>send(open?'out':'in')}>{open?'Regjistro daljen':'Regjistro hyrjen'}</button>
        </div>
        <p className="text-sm text-slate-500">Ora e Kosovës. Hyrja dhe dalja përdorin orën aktuale. Turnet i takojnë muajit të fillimit.</p>
        {manager&&<form className={grid} onSubmit={submit('time')}>
          <select aria-label="Evidenca" className="input" name="kind"><option value="shift">Turn i planifikuar</option><option value="work">Punë e kryer</option></select>
          {field('pause','Pauza në minuta','number',0)}
          {field('starts','Fillimi','datetime-local')}{field('ends','Mbarimi','datetime-local')}{save('Shto orarin')}
        </form>}
        {d.times.map(t=><div key={t.id} className={row}><strong>{labels[t.kind]}</strong> {t.starts} – {t.ends??'në punë'} · pauza {t.pause} min {t.source==='manual'?'· manuale':''}
          <span className="ml-auto">{t.ends&&(t.minutes/60).toFixed(2)+' h'}</span>{manager&&cancel('voidTime',t.id)}</div>)}
      </section>}

      {tab===1&&<section className="card space-y-4">
        <strong>Pushimi vjetor {month.slice(0,4)} · {d.balance.quota-d.balance.used} nga {d.balance.quota} ditë të lira</strong>
        <form onSubmit={submit('leave')} className="space-y-3">
          <select name="kind" aria-label="Lloji i pushimit" className="input"><option value="annual">Vjetor</option><option value="medical">Mjekësor</option></select>
          <label className="block">Zgjidh me radhë vetëm ditët e punës
            <input className="input" type="date" min={month.slice(0,4)+'-01-01'} max={month.slice(0,4)+'-12-31'} value="" onChange={e=>{const v=e.target.value;if(v&&!days.includes(v))pick([...days,v].sort())}}/>
          </label>
          <div className="flex flex-wrap gap-2">{days.map(x=><button className="btn-secondary" key={x} type="button" onClick={()=>pick(days.filter(y=>x!==y))}>{x} ×</button>)}</div>
          {save('Kërko pushim')}
        </form>
        {d.leaves.map(l=><div className={row} key={l.id}><strong>{labels[l.kind]}</strong>{l.days}<span className="ml-auto">{labels[l.status]}</span>
          {manager&&(l.status==='pending'?['approved','rejected']:l.status==='approved'?['cancelled']:[]).map((status,i)=><button className="btn-secondary" key={status} onClick={()=>send('decision',{status,id:l.id})}>{status==='cancelled'?'Anulo':i?'Refuzo':'Mirato'}</button>)}
        </div>)}
      </section>}
      {tab===2&&<section className="card space-y-4">
        {slip?<div className="space-y-2"><strong>Fletëpagesa · {month}</strong>
          <p>Bruto {slip.gross} € · Pensioni personal {slip.pension_employee} € · Tatimi {slip.tax} € · Neto {slip.net} €</p>
          <p>Pensioni i punëdhënësit {slip.pension_employer} €</p>
          <strong>Për transferim {slip.transfer??slip.net} €</strong>
        </div>:<p>Pa listëpagesë të postuar për këtë muaj.</p>}
        {manager&&!slip&&<form className={grid} onSubmit={submit(kind==='overtime'?'overtime':'adjust')} key={kind}>
          <select name="kind" className="input" aria-label="Lloji i ndryshimit" value={kind} onChange={e=>choose(e.target.value)}>
            {['bonus','overtime','advance','deduction'].map(k=><option key={k} value={k}>{labels[k]}</option>)}
          </select>
          {field('label',kind==='advance'?'Referenca e pagesës nga llogaria 1500':'Përshkrimi')}
          {kind==='overtime'?<>{field('hours','Orët e konfirmuara','number')}{field('rate','Tarifa e plotë €/orë','number')}</>:field('amount','Shuma €','number')}
          <p className="text-sm text-slate-600">Bonuset dhe orët shtesë i shtohen pagës bazë. Avanset e paguara dhe ndalesat zbriten nga netoja për transferim.</p>
          {save('Shto në pagë')}
        </form>}
        {(slip?.changes??d.changes).map(x=><div key={x.id} className={row}><strong>{labels[x.kind]}</strong>{x.label} {x.hours&&x.hours+' h × '+x.rate+' €'}
          <span className="ml-auto">{eur(x.amount)} €</span>{manager&&!slip&&cancel('voidAdjustment',x.id)}</div>)}
      </section>}
      {tab===3&&<section className="card space-y-4">
        {manager&&<form className={grid} onSubmit={submit('contract')}>
          {field('reference','Nr. i kontratës')}{field('kind','Lloji i kontratës')}
          {field('starts','Nga','date')}{field('ends','Deri më (opsionale)','date',undefined,true)}
          {field('note','Shënim për punonjësin','text','',true)}{save('Shto kontratë')}
        </form>}
        {d.contracts.map(x=><div className={row} key={x.id}><strong>{x.reference} · {x.kind}</strong>{x.starts} – {x.ends??'pa afat'} {x.note}</div>)}
      </section>}
      {manager&&tab===4&&<section className="card space-y-5">
        {d.users&&<form onSubmit={submit('link')} className={grid}>
          <label>Fto përdoruesin me rolin Punonjës, pastaj lidhe këtu
            <select className="input" name="user" defaultValue={d.profile?.user_id??''}><option value="">Pa qasje personale</option>
              {d.users.map(u=><option key={u.id} value={u.id}>{u.email}</option>)}
            </select>
          </label>{save('Ruaj lidhjen')}
        </form>}
        <form className={grid} onSubmit={submit('settings')}>
          {field('days','Ditët e pushimit vjetor për '+month.slice(0,4),'number',d.balance.quota,false,366)}
          <p className="text-sm text-slate-600">Përqindjet shtesë vlejnë për të gjitha llogaritjet e reja të pagave.</p>
          {field('employeeExtra','Pension shtesë i punonjësit (%)','number',d.profile?.employee_extra??0,false,10)}
          {field('employerExtra','Pension shtesë i punëdhënësit (%)','number',d.profile?.employer_extra??0,false,10)}
          {save('Ruaj cilësimet')}
        </form>
      </section>}
    </fieldset>}
  </div>;
}
