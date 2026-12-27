'use client';

import {useState} from 'react';

type Amounts={count:number;sales:number;returns:number;cancellations:number;net:number;vat:number;discount:number};
type Summary={
  total:Amounts;payments:{cash:Amounts;card:Amounts};
  tax:{rate:number;base:number;vat:number;gross:number}[];
  matched:number;differences:number;pricesChecked:number;priceIssues:number;
  rows:{at:string;started:string;software:string;version:string;coupon:string;transaction:string;reference:string;
    payment:'cash'|'card';kind:'sale'|'return'|'cancel';gross:number;vat:number;discount:number;matched:boolean|null;prices:boolean|null}[];
};
type Closed=Summary&{number:number;day:string;closed:string};
export type TestXZ={
  today:string;series:(Summary&{started:string})[];days:(Summary&{day:string})[];history:Closed[];
};

const stamp=(s:string)=>new Date(s).toLocaleString('sq-AL',{timeZone:'Europe/Belgrade'});
const euro=(v:number)=>(v/100).toFixed(2).replace('.',',')+' €';
const kinds={sale:'Shitje',return:'Kthim',cancel:'Anulim'};
const ways={cash:'Para në dorë',card:'Kartelë'};
const status=(v:boolean|null)=>v===null?'Pa kontrolluar':v?'Përputhet':'Dallim';
const columns=['Pagesa','Kuponë','Shitje','Kthime','Anulime','Neto','TVSH','Zbritje'];
const amounts=(label:string,a:Amounts)=>[label,String(a.count),...[a.sales,a.returns,a.cancellations,a.net,a.vat,a.discount].map(euro)];

function Grid({headers,rows}:{headers:string[];rows:string[][]}){
  return <div className="overflow-x-auto"><table className="w-full text-right whitespace-nowrap text-sm">
    <thead><tr>{headers.map(h=><th key={h} className="p-2 first:text-left">{h}</th>)}</tr></thead>
    <tbody>{rows.map((cells,i)=><tr key={i} className="border-t">{cells.map((v,j)=><td key={j} className="p-2 first:text-left">{v}</td>)}</tr>)}</tbody>
  </table></div>;
}

export function XZ({data,started,scope,locked,save}:{data:TestXZ;started:string;scope:string;locked:boolean;save:(body:object)=>void}){
  const [view,setView]=useState<'series'|'day'|'history'>('series');
  const [date,setDate]=useState('');
  const [error,setError]=useState('');
  const series=data.series.find(s=>s.started===started);
  const choices=view==='history'?data.history:data.days;
  const day=choices.find(d=>d.day===date)?.day??choices[0]?.day;
  const previous=data.history.find(z=>z.day===day);
  const z=view==='history'?previous:undefined;
  const report=view==='series'?series:view==='history'?z:data.days.find(d=>d.day===day);
  const title=z?'Z nr. '+z.number+' · '+day:view==='series'?'X · Seria '+stamp(started):'X · Dita '+day;
  function change(next:typeof view){
    setView(next);setDate('');setError('');
  }
  function content(r:Summary){
    const t=r.total;
    const payments=[amounts('Para në dorë',r.payments.cash),amounts('Kartelë',r.payments.card),amounts('Gjithsej',t)];
    const vatHeaders=['Norma','Baza pa TVSH','TVSH','Me TVSH'];
    const taxes=r.tax.map(g=>[g.rate+'%',euro(g.base),euro(g.vat),euro(g.gross)]);
    taxes.push(['Gjithsej',euro(t.net-t.vat),euro(t.vat),euro(t.net)]);
    const match=`Portali · ${r.matched}/${t.count} përputhen · ${r.differences} me dallime · ${t.count-r.matched-r.differences} pa krahasim`;
    const prices=`Artikujt · ${r.pricesChecked} kuponë të kontrolluar · ${r.priceIssues} me dallime`;
    const details=r.rows.map(a=>[
      stamp(a.at),a.software+' '+a.version,'Nr. '+a.coupon,'Transaksioni '+a.transaction,
      ...(a.reference==='0'?[]:['Referenca '+a.reference]),kinds[a.kind],ways[a.payment],euro(a.gross),
      'TVSH '+euro(a.vat),'Zbritje '+euro(a.discount),'Portali · '+status(a.matched),'Artikujt · '+status(a.prices),
    ].join(' · '));
    const note='Raport i brendshëm i provës. Përfshin vetëm kuponët me transaksion të këtij POS-i personal. Krahasimi bazohet në vlerat e futura nga portali.';
    const text=['Klemora · '+scope,'Raporti '+title,z?'Mbyllur më '+stamp(z.closed):'Lexuar më '+stamp(new Date().toISOString()),note,'',
      ...payments.map(row=>row.map((s,i)=>i?columns[i]+' '+s:s).join(' · ')),'',
      ...taxes.map(row=>row.map((s,i)=>i?vatHeaders[i]+' '+s:s).join(' · ')),'',match,prices,'',...details].join('\n');
    function download(){
      const a=document.createElement('a');
      a.href=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));
      a.download='SEF-'+scope.replaceAll(' ','-')+'-'+title.replace(/[^0-9A-Za-z]+/g,'-')+'.txt';
      a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
    }
    function print(){
      const w=window.open('','_blank');
      if(!w){setError('Lejo hapjen e dritares për printim.');return}
      w.opener=null;
      w.document.title='SEF · '+title;
      const pre=w.document.createElement('pre');
      pre.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.6 monospace';
      pre.textContent=text;
      w.document.body.append(pre);
      w.focus();w.print();
    }
    function close(){
      if(!day||view!=='day'||previous||locked)return;
      const warning=[scope,day+' · '+t.count+' kuponë · Neto '+euro(t.net),match,prices,
        'Z mbyll të gjitha seritë e ditës së këtij POS-i. Nuk ndryshohet dhe pengon kuponë të rinj për atë ditë. Të vazhdohet?'].join('\n');
      if(window.confirm(warning))save({closeDay:day,confirmClose:true});
    }
    return <>
      <h3 className="font-semibold text-base">Raporti {title}</h3>
      <p>{scope} · {new Set(r.rows.map(a=>a.started)).size} seri {z&&'· Mbyllur më '+stamp(z.closed)}</p>
      <p>{note}</p>
      {view==='day'&&<p>Përfshihen të gjitha seritë e ditës së zgjedhur. Mbyllja Z ruan edhe dallimet dhe krahasimet e papërfunduara.</p>}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {Object.entries({'Kuponë':t.count,'Shitje neto':euro(t.net),'Pa TVSH':euro(t.net-t.vat),'TVSH neto':euro(t.vat)}).map(([k,v])=>
          <div key={k} className="rounded-lg border p-3">{k}<strong className="block text-lg">{v}</strong></div>)}
      </div>
      <Grid headers={columns} rows={payments}/>
      <Grid headers={vatHeaders} rows={taxes}/>
      <p>{match}</p><p>{prices}</p>
      <details><summary className="cursor-pointer">Kuponët dhe transaksionet ({t.count})</summary>
        {details.map((line,i)=><p key={i} className="border-t py-2">{line}</p>)}</details>
      <div className="flex flex-wrap gap-2">
        <button className="btn-secondary" onClick={download}>Shkarko {z?'Z':'X'} (.txt)</button>
        <button className="btn-secondary" onClick={print}>Printo / PDF</button>
      </div>
      {view==='day'&&(previous?<div role="status">Dita u mbyll me Z nr. {previous.number}. <button className="underline" onClick={()=>{setDate(previous.day);setView('history')}}>Shiko raportin e ruajtur</button></div>:<>
        <p>Z mbyll ditën për të gjitha seritë e këtij POS-i personal. Pas mbylljes, provat e reja mund të dërgohen ditën tjetër.</p>
        {locked?<p>Ka një dërgim të pakonfirmuar.</p>:<button className="btn" onClick={close}>Mbyll ditën me Z</button>}
      </>)}
    </>;
  }
  return <section className="space-y-3 min-w-0">
    <div className="flex flex-wrap gap-2">{(['series','day','history'] as const).map((v,i)=>
      <button key={v} className={v===view?'btn':'btn-secondary'} aria-pressed={view===v} onClick={()=>change(v)}>
        {['X · Seria','X · Dita','Historiku Z'][i]}</button>)}</div>
    {view!=='series'&&choices.length>0&&<label className="block">Dita e POS-it (Kosovë)
      <select className="input" value={day} onChange={e=>setDate(e.target.value)}>{choices.map(c=><option key={c.day}>{c.day}</option>)}</select>
    </label>}
    {error&&<p role="alert">{error}</p>}
    {report?content(report):<p>{view==='history'?'Ende nuk ka ditë të mbyllura.':'Nuk ka kuponë me transaksion.'}</p>}
  </section>;
}
