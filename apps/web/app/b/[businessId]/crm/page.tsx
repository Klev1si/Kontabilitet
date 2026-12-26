'use client';

import {useEffect,useState,type FormEvent} from 'react';
import {useParams} from 'next/navigation';
import Link from 'next/link';
import {api,eur} from '@/lib/api';

type Person={id:string;name:string;phone?:string;email?:string;nui?:string};
type Profile=Person&{partner:string|null;stage:string;segment:string;card:string|null;discount:string;points:string};
type Row={id:string;profile:string};
type Activity=Row&{kind:string;subject:string;agent:string;scheduled:string;done:boolean;overdue:boolean;result:string;customer:string;phone:string;email:string};
type Data={manage:boolean;activities:Activity[];stamp:string;profiles:Profile[];customers:Person[];agents:Person[];
  quotes:(Row&{serial:string;total:string;stage:string;follow:string;expires:string})[];
  contracts:(Row&{reference:string;title:string;starts:string;ends:string;closed:boolean;remaining:number;alert:boolean;reminder:number})[];
  rewards:(Row&{reference:string;day:string;points:number})[]};
const stages:Record<string,string>={new:'I ri',contacted:'Kontaktuar',qualified:'Me interes',lost:'Pa interes'};
const kinds:Record<string,string>={task:'Detyrë',call:'Telefonatë',meeting:'Takim',email:'Email',note:'Shënim'};
const quotes:Record<string,string>={sent:'Dërguar',negotiation:'Në negociata',accepted:'Pranuar',rejected:'Refuzuar'};
const options=(labels:Record<string,string>)=>Object.entries(labels).map(([key,label])=><option value={key} key={key}>{label}</option>);
const row='grid gap-2 sm:grid-cols-2 items-end';
const box='card space-y-3 min-w-0';
const heading='font-semibold text-lg';
const link='text-blue-700 hover:underline text-left';

export default function CRM(){
  const {businessId}=useParams<{businessId:string}>();
  const base='/businesses/'+businessId+'/crm';
  const [data,setData]=useState<Data>();
  const [selected,select]=useState('');
  const [query,search]=useState('');
  const [segment,filter]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [revision,refresh]=useState(0);
  useEffect(()=>{
    let live=true;
    setData(undefined);
    api<Data>(base).then(d=>{if(live)setData(d)}).catch(e=>{if(live)setError(e.message)});
    return ()=>{live=false};
  },[base]);
  const profiles=data?.profiles??[];
  const matching=profiles.filter(p=>(!segment||p.segment===segment)&&
    [p.name,p.email,p.phone,p.card,p.segment].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const p=matching.find(x=>x.id===selected)??matching[0];
  function open(id:string){select(id);search('');filter('')}
  function submit(action:string,id?:string){
    return async(event:FormEvent<HTMLFormElement>)=>{
      event.preventDefault();
      if(busy)return;
      const form=new FormData(event.currentTarget);
      const fields=Object.fromEntries(form);
      setBusy(true);setError('');
      try{
        const json={action,id,profile:p?.id,...fields,agent:fields.agent||null,partner:fields.partner||null,
          follow:fields.follow||null,done:form.has('done')};
        const result=await api<{profile:string}>(base,{method:'POST',json});
        try{
          setData(await api<Data>(base));
          if(['lead','link','finish','classify'].includes(action))open(result.profile);
          refresh(v=>v+1);
        }catch{setError('U ruajt. Rifresko faqen për të parë ndryshimet.')}
      }catch(e){setError((e as Error).message)}
      finally{setBusy(false)}
    };
  }
  function activity(a:Activity){
    return <article key={a.id} className="border-t py-2 text-sm space-y-1">
      <div className={a.overdue?'text-red-700':'text-slate-600'}>{a.scheduled} · {kinds[a.kind]} · {a.agent} {a.overdue&&'· Me vonesë'}</div>
      {data?.manage?<button className={link} onClick={()=>open(a.profile)}>{a.customer}</button>:<strong>{[a.customer,a.phone,a.email].filter(Boolean).join(' · ')}</strong>}
      <p>{a.subject}</p>
      {a.done?<p className="text-green-800">{a.result||'Përfunduar'}</p>:<form onSubmit={submit('finish',a.id)} className="flex flex-wrap gap-2">
        <input className="input min-w-0 flex-1" name="result" placeholder="Rezultati" required maxLength={1500}/>
        <button className="btn-secondary">Përfundo</button>
      </form>}
    </article>
  }
  const name=(id:string)=>profiles.find(x=>x.id===id)?.name;
  const pending=data?.activities.filter(a=>!a.done)??[];
  const renewals=data?.contracts?.filter(c=>c.alert)??[];
  const follow=data?.quotes?.filter(q=>q.follow&&q.follow<=data.stamp.slice(0,10)&&q.stage in quotes&&q.stage!=='rejected')??[];
  const customers=data?.customers?.map(c=><option key={c.id} value={c.id}>{c.name} {c.nui}</option>);
  function contact(person?:Profile){
    return <><input className="input" name="name" placeholder="Emri" required maxLength={180} defaultValue={person?.name}/>
      <input className="input" name="phone" placeholder="Telefoni" maxLength={40} defaultValue={person?.phone??''}/>
      <input className="input" name="email" type="email" placeholder="Email" defaultValue={person?.email??''}/></>
  }

  return <div className="space-y-4 break-words">
    <h1 className="text-2xl font-bold">{data?.manage===false?'Detyrat e mia':'Klientët CRM'}</h1>
    {error&&<div role="alert" className="sticky top-2 z-10 bg-red-50 text-red-800 p-3">{error}</div>}
    {!data&&!error&&<p>Duke ngarkuar…</p>}
    {data&&<fieldset disabled={busy} className="min-w-0 space-y-4" key={revision}>
      <section className={box}>
        <h2 className={heading}>Agjenda · {pending.length} të hapura</h2>
        {renewals.map(c=><div key={c.id}><button className={link} onClick={()=>open(c.profile)}>{name(c.profile)} · {c.reference}</button> · {c.remaining<0?'Kontratë e skaduar':'Për rinovim'} · {c.ends}</div>)}
        {follow.map(q=><div key={q.id}><button className={link} onClick={()=>open(q.profile)}>{name(q.profile)} · Ndiq ofertën {q.serial}</button> · {q.follow}</div>)}
        <div className="max-h-72 overflow-auto">{pending.map(activity)}</div>
      </section>
      {!data.manage?<section className={box}><h2 className={heading}>Të përfunduara</h2>{data.activities.filter(a=>a.done).map(activity)}</section>:<>
        <details className={box}><summary className="cursor-pointer font-semibold">Shto kontakt ose lidh klient ekzistues</summary>
          <form onSubmit={submit('lead')} className={row}>{contact()}<button className="btn">Shto klient potencial</button></form>
          {!!customers?.length&&<form className={row} onSubmit={submit('link')}><select name="partner" className="input" required defaultValue=""><option value="">Zgjidh nga partnerët</option>{customers}</select><button className="btn-secondary">Lidh klientin</button></form>}
        </details>
        <section className={box}>
          <div className={row}>
            <input className="input" placeholder="Kërko emër, telefon, email ose kartelë" value={query} onChange={e=>search(e.target.value)}/>
            <select className="input" value={segment} onChange={e=>filter(e.target.value)}><option value="">Të gjitha segmentet</option>
              {Array.from(new Set(profiles.map(x=>x.segment).filter(Boolean))).sort().map(s=><option key={s}>{s}</option>)}</select>
          </div>
          {p?<select className="input" aria-label="Profili" value={p.id} onChange={e=>select(e.target.value)}>{matching.map(x=><option key={x.id} value={x.id}>{x.name} · {stages[x.stage]??'Klient'} {x.card||x.phone}</option>)}</select>:<p>Nuk ka profile për këtë kërkim.</p>}
        </section>
        {p&&<div key={p.id} className="space-y-4">
          <section className={box}>
            <h2 className={heading}>{p.name}</h2>
            {p.partner?<p>{[p.phone,p.email].filter(Boolean).join(' · ')} <Link className={link} href={`/b/${businessId}/partners`}>Te partnerët</Link></p>:<>
              <form className={row} onSubmit={submit('edit')}>{contact(p)}
                <select name="stage" className="input" defaultValue={p.stage}>{options(stages)}</select>
                <button className="btn-secondary">Ruaj kontaktin</button>
              </form>
              <form className={row} onSubmit={submit('convert')}>
                <select name="partner" className="input"><option value="">Krijo partner me të dhënat e ruajtura</option>{customers}</select>
                <button className="btn">Kthe në klient</button>
              </form>
            </>}
            <form className={row} onSubmit={submit('classify')}>
              <input className="input" name="segment" maxLength={60} placeholder="Segmenti" defaultValue={p.segment}/>
              <button className="btn-secondary">Ruaj segmentin</button>
            </form>
          </section>
          <section className={box}>
            <h2 className={heading}>Komunikimi dhe detyrat</h2>
            <form className={row} onSubmit={submit('activity')}>
              <select className="input" name="kind">{options(kinds)}</select>
              <input className="input" type="datetime-local" name="scheduled" required defaultValue={data.stamp}/>
              <textarea className="input" required name="subject" placeholder="Përshkrimi" maxLength={1500}/>
              <select className="input" name="agent"><option value="">Për mua</option>{data.agents.map(a=><option key={a.id} value={a.id}>{a.name} · {a.email}</option>)}</select>
              <label><input type="checkbox" name="done"/> Aktivitet i përfunduar</label>
              <button className="btn">Shto aktivitetin</button>
            </form>
            {data.activities.filter(a=>a.profile===p.id).map(activity)}
          </section>
          {p.partner&&<>
            <section className={box}>
              <h2 className={heading}>Ofertat</h2>
              <Link className={link} href={`/b/${businessId}/commercial`}>Dokumentet komerciale</Link>
              {data.quotes.filter(q=>q.profile===p.id).map(q=><div className="border-t pt-2" key={q.id}>
                <strong>{q.serial} · {eur(q.total)} €</strong> {q.expires&&' · Afati '+q.expires}
                {q.stage==='converted'?' · Konvertuar':q.stage==='cancelled'?' · Anuluar':
                  <form onSubmit={submit('quote',q.id)} className={row}>
                    <select name="stage" required className="input" defaultValue={q.stage}><option value="open" disabled>E hapur</option>{options(quotes)}</select>
                    <label>Rikontakto më<input name="follow" type="date" className="input" defaultValue={q.follow??''}/></label>
                    <button className="btn-secondary">Ruaj ndjekjen</button>
                  </form>}
              </div>)}
            </section>
            <section className={box}>
              <h2 className={heading}>Kontratat</h2>
              <form className={row} onSubmit={submit('contract')}>
                <input className="input" name="reference" placeholder="Numri i kontratës" required/>
                <input className="input" name="title" placeholder="Titulli" required/>
                <label>Fillimi<input className="input" type="date" name="starts" required/></label>
                <label>Mbarimi<input className="input" type="date" name="ends" required/></label>
                <label>Kujtesa (ditë para skadimit)<input className="input" type="number" name="reminder" min="0" max="365" defaultValue="30" required/></label>
                <button className="btn">Regjistro kontratën</button>
              </form>
              {data.contracts.filter(c=>c.profile===p.id).map(c=><form className="border-t pt-2 space-y-1" key={c.id} onSubmit={submit('close',c.id)}>
                <p>{c.reference} · {c.title} · {c.starts} – {c.ends} · Kujtesa {c.reminder} ditë para skadimit</p>
                {c.closed?'Mbyllur':<button className="btn-secondary">Mbyll kontratën</button>}
              </form>)}
            </section>
            <section className={box}>
              <h2 className={heading}>Besnikëria · {p.points} pikë</h2>
              <p className="text-sm">Nga aktivizimi, çdo euro e plotë e arkëtuar për faturë shitjeje jep një pikë.</p>
              <form className={row} onSubmit={submit('card')}>
                <label>Kartela (3–40 shkronja latine, numra ose viza)<input className="input" name="card" required pattern="[a-zA-Z0-9\\-]{3,40}" defaultValue={p.card??''}/></label>
                <label>Zbritja personale (%)<input className="input" type="number" min="0" max="100" step="0.01" name="discount" defaultValue={p.discount} required/></label>
                <button className="btn-secondary">Ruaj kartelën</button>
              </form>
              {Number(p.points)>0&&<form className={row} onSubmit={submit('redeem')}>
                <input className="input" type="number" min="1" max={p.points} name="points" placeholder="Pikët" required/>
                <input className="input" name="reference" placeholder="Referenca e shpërblimit" required/>
                <button className="btn">Përdor pikët</button>
              </form>}
              {data.rewards.filter(r=>r.profile===p.id).map(r=><p key={r.id}>{r.day} · {r.reference} · −{r.points} pikë</p>)}
            </section>
          </>}
        </div>}
      </>}
    </fieldset>}
  </div>
}
