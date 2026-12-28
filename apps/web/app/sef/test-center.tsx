'use client';

import {ReceiptLab} from './receipt-lab';
import {XZ} from './xz';
import {useState} from 'react';
import {titles,type Evidence,type RetestState} from './retest-panel';

const tabs=['Skenarët','Krahaso me ATK','Prova manuale','Raporti','Çmimet','Raportet X / Z','Kuponi QR / PDF'];
const checks={qr:'Letra dhe leximi i QR-së',xz:'Raportet X dhe Z',network:'Ndërprerja reale dhe rikthimi i lidhjes',daily:'Rakordimi ditor i të gjitha pajisjeve'};
const labels={...checks,prices:'Artikujt',portal:'Krahasim me portalin',offline:'Simulim lokal i lidhjes'};
const stamp=(value:string)=>new Date(value).toLocaleString('sq-AL',{timeZone:'Europe/Belgrade'});
const money=(n:number)=>(n/100).toFixed(2).replace('.',',')+' €';
const row='grid gap-3 sm:grid-cols-2';
function eventText(e:Evidence){
  const values=e.kind==='prices'?' · Nr. '+e.coupon:e.kind==='portal'?` · Nr. ${e.coupon} · ${e.transaction} · ${e.type==='sale'?'Shitje':e.type==='return'?'Kthim':'Anulim'} · ${money(e.total!)} · TVSH ${money(e.vat!)} · Zbritje ${money(e.discount!)}`:'';
  return `${stamp(e.at)} · ${labels[e.kind]}${values} · ${e.ok?'Kalon':'Nuk kalon'} · ${e.details}`;
}

export function TestCenter({revision,state,pos,branch,busy,dirty,save}:{
  revision:string;state:RetestState;pos:number;branch:number;busy:boolean;dirty:boolean;save:(data:object)=>void;
}){
  const [tab,setTab]=useState(0);
  const [selected,select]=useState('');
  const run=state.runs.find(r=>r.started===selected)??state.runs[0];
  if(!state.mode||!run)return <section id="qendra" className="card">
    <h2 className="font-semibold">Qendra e testimit ATK</h2>
    <p>{state.mode?'Fillo serinë bazë më poshtë për të hapur skenarët.':'Ritestimi është joaktiv.'}</p>
  </section>;
  const events=run.evidence??[];
  const latest=(kind:Evidence['kind'],coupon?:string)=>events.slice().reverse().find(e=>e.kind===kind&&e.coupon===coupon);
  const receipts=run.receipts;
  const matched=receipts.filter(r=>latest('portal',r.coupon)?.ok).length;
  const checked=receipts.map(r=>latest('prices',r.coupon)).filter(Boolean);
  const priceSummary=`Artikujt e ${checked.length}/${receipts.length} kuponëve u kontrolluan · ${checked.filter(e=>!e?.ok).length} kuponë me dallime`;
  const target=state.mode==='mock'?'Simulim':'ATK Test';
  const heading=`${run.software} ${run.version} · ${target} · Dega ${branch} · POS ${pos}`;
  const current=run===state.runs[0];
  const next=receipts.length===4?'mixed':receipts.length===5?'partial':null;
  const closed=state.xz?.history.some(z=>z.day===state.xz?.today);
  const locked=state.last?.status==='pending'||state.last?.status==='unknown';
  const record=(input:object)=>save({started:run.started,input});
  const lines=[
    'Raport i provave SEF · '+heading,
    'Fillimi i serisë (Kosovë) · '+stamp(run.started),
    'Certifikata e provës · '+(state.registered?stamp(state.registered):'Pa datë'),
    'Kuponë me transaksion · '+receipts.length+' · Përputhen me të dhënat e futura nga portali · '+matched,
    priceSummary,
    ...receipts.map(r=>`${stamp(r.at)} · ${titles[r.step]} · Nr. ${r.coupon} · Transaksioni ${r.transaction}${r.reference!=='0'?' · Referenca '+r.reference:''} · ${latest('portal',r.coupon)?.details??'Pa krahasim'}`),
    ...(run.failures??[]).map(f=>[stamp(f.at),titles[f.step],f.coupon,f.status,f.http].filter(Boolean).join(' · ')),
    ...(current&&state.last&&!run.failures?.some(f=>f.at===state.last?.at)?['Tentativa e fundit · '+titles[state.last.step]+' · '+state.last.status+' · '+stamp(state.last.at)]:[]),
    'Provat e regjistruara',
    ...events.map(eventText),
    ...Object.entries(checks).filter(([key])=>!latest(key as Evidence['kind'])).map(([,label])=>'Pa provuar · '+label),
    'Raport i brendshëm i një serie. Krahasimet përdorin të dhënat e futura nga përdoruesi. Nuk përbën certifikim nga ATK.',
  ];
  function download(){
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([lines.join('\n')],{type:'text/plain;charset=utf-8'}));
    a.download=`SEF-dega-${branch}-POS-${pos}-${run.started.slice(0,10)}.txt`;
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  }

  return <section id="qendra" className="card space-y-4 scroll-mt-20 text-sm [overflow-wrap:anywhere]">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-xl font-semibold">Qendra e testimit ATK</h2>
      <span className="rounded-full bg-blue-50 px-3 py-1 text-blue-900">{target} · Dega {branch} · POS {pos}</span>
    </div>
    <label className="block">Seria e provës
      <select className="input" value={run.started} disabled={busy} onChange={e=>select(e.target.value)}>
        {state.runs.map(r=><option key={r.started} value={r.started}>{r.software} {r.version} · {stamp(r.started)}</option>)}
      </select>
    </label>
    <p>{receipts.length} kuponë me transaksion · {matched}/{receipts.length} me totale dhe transaksione të përputhura · {events.length} prova të ruajtura</p>
    <p>{priceSummary}</p>
    <div className="flex flex-wrap gap-2">{tabs.map((title,i)=><button key={title} aria-pressed={tab===i} className={tab===i?'btn':'btn-secondary'} onClick={()=>setTab(i)}>{title}</button>)}</div>
    {dirty&&<p>Ruaj profilin para se të vazhdosh.</p>}
    {busy&&<p role="status">Duke përpunuar…</p>}
    <fieldset disabled={dirty||busy} key={run.started} className="min-w-0 space-y-4">
      {tab===6&&!dirty&&<ReceiptLab key={revision} receipts={receipts} revision={revision}/>}
      {tab===5&&(state.xz?<XZ data={state.xz} started={run.started} scope={target+' · Dega '+branch+' · POS '+pos}
        locked={locked} save={save}/>:<p>Rifresko faqen për raportet e provës.</p>)}
      {tab===0&&<>
        <div className="space-y-2 border-t pt-3">
          <a className="btn-secondary" href="/sef/offline">Prova praktike pa internet</a>
          <h3 className="font-semibold">Ndërprerja e lidhjes · simulim lokal</h3>
          <p>Dy kuponë prove presin në radhë. Pas rilidhjes simulohet humbja e përgjigjes së parë dhe kontrollohet shmangia e dublikimit. Nuk dërgon të dhëna te ATK.</p>
          <button className="btn-secondary" onClick={()=>record({kind:'offline'})}>Simulo ndërprerjen</button>
          {latest('offline')&&<p role="status">{eventText(latest('offline')!)}</p>}
        </div>
        <div className="space-y-2 border-t pt-3">
          <h3 className="font-semibold">Kuponët shtesë · {target}</h3>
          <p>Shitja përmban 3 × 0,3333 € me 0%, dy artikuj me 8% dhe zbritje 0,10 €, si dhe një artikull me 18%. Kthimi përfshin vetëm artikullin me 18%.</p>
          {(['mixed','partial'] as const).map(step=><p key={step}>{titles[step]} · {receipts.find(r=>r.step===step)?.transaction??'Pa dërguar'}</p>)}
          {!current?<p>Seri e mëparshme · vetëm për verifikim.</p>:closed?<p>Dita e sotme është mbyllur me Z.</p>:locked?<p role="alert">Dërgimi është bllokuar. Kontrollo rezultatin në portal.</p>:next?
            <button className="btn" onClick={()=>{
              if(window.confirm(heading+'\n'+titles[next]+'\nTë dërgohet vetëm ky kupon?'))save({step:next,confirmTest:true});
            }}>Dërgo · {titles[next]}</button>:receipts.length<4?<p>Përfundo katër kuponët bazë më poshtë.</p>:<p>Seria e zgjeruar përfundoi. Vazhdo te krahasimi.</p>}
          {current&&state.last?.message&&<p role="alert">{state.last.message}</p>}
        </div>
      </>}
      {tab===1&&<>
        <a className="underline" href="https://apps.atk-ks.org/sefaplikimi/PreApplication/VerifyTests" target="_blank" rel="noreferrer">Hap verifikimin e ATK-së ↗</a>
        <p>Gjej të njëjtin ID kuponi në portal dhe kopjo vlerat e atij rreshti. Shumat futen pozitive, edhe për kthim ose anulim.</p>
        {receipts.map(r=>{
          const last=latest('portal',r.coupon);
          return <details key={r.coupon} className="border-t pt-3">
            <summary className="cursor-pointer font-medium">Nr. {r.coupon} · {titles[r.step]} · {last?.ok?'Përputhet':last?'Ka dallime':'Pa krahasim'}</summary>
            <form className={row+' mt-3'} onSubmit={e=>{
              e.preventDefault();
              const f=new FormData(e.currentTarget);
              const cents=(key:string)=>Math.round(Number(String(f.get(key)).replace(',','.'))*100);
              record({kind:'portal',coupon:r.coupon,transaction:f.get('transaction'),type:f.get('type'),
                total:cents('total'),vat:cents('vat'),discount:cents('discount')});
            }}>
              <label>Numri i transaksionit<input className="input" name="transaction" required inputMode="numeric" pattern="[0-9]{1,20}"/></label>
              <label>Lloji<select className="input" name="type" required defaultValue=""><option value="">Zgjidh</option>
                <option value="sale">Shitje</option><option value="return">Kthim</option><option value="cancel">Anulim</option></select></label>
              {Object.entries({total:'Totali',vat:'TVSH',discount:'Zbritja'}).map(([key,label])=><label key={key}>{label} (€)
                <input className="input" name={key} required inputMode="decimal" placeholder="0,00" pattern="[0-9]{1,6}([.,][0-9]{1,2})?"/></label>)}
              <button className="btn-secondary">Krahaso dhe ruaj</button>
            </form>
            {last&&<p role="status" className="mt-2">{eventText(last)}</p>}
          </details>;
        })}
      </>}
      {tab===4&&<>
        <p>Te detajet e kuponit në portal, kopjo për çdo artikull çmimin, sasinë dhe totalin ashtu si shfaqen. Mos i kthe vlerat në centë. Pranohen deri në katër shifra pas presjes.</p>
        <p>Ky kontroll ruhet veçmas nga krahasimi i totaleve dhe nuk dërgon kupon në ATK.</p>
        {receipts.map(r=>{
          const last=latest('prices',r.coupon);
          const items=r.prices;
          if(!items?.length)return <p key={r.coupon}>Nr. {r.coupon} · Mungojnë të dhënat e artikujve.</p>;
          return <details key={r.coupon} className="border-t pt-3">
            <summary className="cursor-pointer font-medium">Nr. {r.coupon} · {titles[r.step]} · {last?.ok?'Përputhet':last?'Ka dallime':'Pa kontrolluar'}</summary>
            <p className="my-2">{r.fromPayload?'Vlerat janë lexuar nga kuponi i nënshkruar.':'Vlerat janë rindërtuar nga skenari i provës. Për këtë kupon të vjetër mungojnë të dhënat origjinale të artikujve.'}</p>
            <form className="space-y-3" onSubmit={e=>{
              e.preventDefault();
              const fields=new FormData(e.currentTarget);
              record({kind:'prices',coupon:r.coupon,items:items.map(({name},i)=>({
                name,price:fields.get('price'+i),quantity:fields.get('quantity'+i),total:fields.get('total'+i),
              }))});
            }}>
              {items.map((item,i)=><fieldset key={item.name} className="min-w-0 rounded border p-3">
                <legend className="px-1 font-semibold">{item.name}</legend>
                <p>Klemora · {(Number(item.price4)/10000).toFixed(4)} € × {item.quantity} · Totali {money(Number(item.totalCents))}</p>
                <div className="grid gap-2 sm:grid-cols-3">
                  {Object.entries({price:'Çmimi',quantity:'Sasia',total:'Totali'}).map(([key,label])=><label key={key}>{label} në portal
                    <input className="input" required name={key+i} inputMode="decimal" pattern="[0-9]{1,9}([.,][0-9]{1,4})?" placeholder="0,0000"/>
                  </label>)}
                </div>
              </fieldset>)}
              <button className="btn-secondary">Kontrollo çmimet dhe ruaj</button>
            </form>
            {last&&<p role="status" className="mt-3 whitespace-pre-line">{eventText(last)}</p>}
          </details>;
        })}
      </>}
      {tab===2&&<>
        <p>Regjistro vetëm kontrollet që ke kryer jashtë qendrës. Shmang të dhënat personale dhe kodet e aplikimit.</p>
        {Object.entries(checks).map(([kind,label])=>{
          const last=latest(kind as Evidence['kind']);
          return <form className="border-t pt-3 space-y-2" key={kind+last?.at} onSubmit={e=>{
            e.preventDefault();
            const f=new FormData(e.currentTarget);
            record({kind,passed:f.get('result')==='yes',note:f.get('note')});
          }}>
            <h3 className="font-semibold">{label}</h3>
            {last&&<p role="status">{eventText(last)}</p>}
            <textarea className="input" aria-label={label} name="note" placeholder="Çfarë provove dhe cili ishte rezultati?" minLength={3} maxLength={360} required/>
            <div className={row}><select className="input" required defaultValue="" name="result"><option value="">Rezultati</option>
              <option value="yes">Kalon</option><option value="no">Nuk kalon</option></select>
              <button className="btn-secondary">Ruaj provën</button></div>
          </form>
        })}
      </>}
      {tab===3&&<>
        <button className="btn" onClick={download}>Shkarko raportin (.txt)</button>
        <article className="space-y-2">{lines.map((line,i)=><p className="whitespace-pre-line" key={i}>{line}</p>)}</article>
      </>}
    </fieldset>
  </section>
}
