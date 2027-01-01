import {useState} from 'react';
import {api} from '@/lib/api';
import {queue} from '@/lib/offline-vault';
import {endpoint,read,slot,type Pending,type Ack,type Target} from './sync';

type Entry={clientId:string;soldAt:string;position:number};
export type Recovery={
  id:string;revision:string;target:Target;rows:Entry[];confirmed:Ack[];
  branch:number;pos:number;checkedAt:string;archivedAt?:string;
};
const money=(count:number)=>(count*1.9).toFixed(2).replace('.',',')+' €';
const time=(iso:string)=>new Date(iso).toLocaleString('sq-AL',{timeZone:'Europe/Belgrade'});
const age=(sold:string,at:string)=>Math.floor((Date.parse(at)-Date.parse(sold))/3600000);

function snapshot(rows:Pending[]){
  const first=rows[0];
  const {revision,target,batch}=first.sef;
  const id=batch?.id??first.clientId;
  const entries=rows.map(r=>{
    if((r.sef.batch?.id??r.clientId)!==id||r.sef.revision!==revision||r.sef.target!==target||r.total!=='1.90')
      throw Error('Radha nuk përputhet. Shitjet mbeten në pajisje.');
    return {clientId:r.clientId,soldAt:r.soldAt,position:r.sef.batch?.position??1};
  });
  return {id,revision,target,rows:entries};
}

async function recover(rows:Pending[],confirmArchive=false){
  const request=snapshot(rows);
  const response=await api<Recovery>(endpoint+'/recovery',{method:'POST',cache:'no-store',
    signal:AbortSignal.timeout(15000),json:{...request,confirmArchive:confirmArchive||undefined}});
  if(response.id!==request.id||response.revision!==request.revision||response.target!==request.target||
    JSON.stringify(response.rows)!==JSON.stringify(request.rows)||!Array.isArray(response.confirmed)||
    !response.checkedAt||(confirmArchive&&!response.archivedAt))
    throw Error('Kontrolli nuk u konfirmua. Radha mbetet në pajisje.');
  return response;
}

export function Report({data}:{data:Recovery}){
  const pending=data.rows.filter(r=>!data.confirmed.some(c=>c.clientId===r.clientId));
  const lines=[
    'Prova offline · '+(data.target==='test'?'ATK Test':'Vetëm Klemora')+' · Dega '+data.branch+' · POS '+data.pos,
    'Grupi '+data.id,'Kontrolluar më '+time(data.checkedAt)+' (Kosovë)',
    data.archivedAt?'Arkivuar më '+time(data.archivedAt)+' pas konfirmimit manual':'Parapamje · pa arkivim',
    'Të konfirmuara në Klemora · '+data.confirmed.length+' · '+money(data.confirmed.length),
    'Pa konfirmim në Klemora · '+pending.length+' · '+money(pending.length),
    ...data.confirmed.map(c=>'Konfirmuar · '+time(c.soldAt)+' · '+c.clientId+(c.coupon?' · Kuponi '+c.coupon+' · Transaksioni '+c.transaction:'')),
    ...pending.map(r=>r.position+'. Pa konfirmim · '+time(r.soldAt)+' · '+age(r.soldAt,data.checkedAt)+' orë · '+r.clientId),
    '1,90 € për shitje. Kontrolli përdor historikun e Klemorës. Arkivimi nuk dërgon ose anulon kuponë.'
  ];
  return <div className="space-y-2 text-sm">
    {lines.map((line,i)=><p key={i}>{line}</p>)}
    <a className="btn-secondary" href={'data:text/plain;charset=utf-8,'+encodeURIComponent(lines.join('\n'))}
      download={'SEF-'+(data.archivedAt?'arkiv':'kontroll')+'-'+data.id+'.txt'}>Shkarko raportin (.txt)</a>
  </div>;
}

export function RecoveryPanel({rows,disabled,done}:{rows:Pending[];disabled:boolean;done:()=>Promise<void>}){
  const [report,setReport]=useState<Recovery>();
  const [checked,setChecked]=useState(false);
  const [working,setWorking]=useState(false);
  const [error,setError]=useState('');
  async function run(archive:boolean){
    if(archive&&(!report||!checked||!window.confirm('Arkivo grupin dhe hiq '+rows.length+' kopje nga radha lokale? Konfirmimet ruhen. Nuk dërgohet asnjë shitje.')))return;
    setWorking(true);setError('');
    try{
      await navigator.locks.request('sef:personal:sync',async()=>{
        const same=(current:Pending[])=>current.length===rows.length&&JSON.stringify(snapshot(current))===JSON.stringify(snapshot(rows));
        if(!same(await read()))throw Error('Radha ndryshoi. Kontrolloje përsëri.');
        const data=await recover(rows,archive);
        if(!archive){setReport(data);setChecked(false);return}
        if(JSON.stringify(data.confirmed)!==JSON.stringify(report!.confirmed))throw Error('Konfirmimet ndryshuan. Kontrollo sërish.');
        // Keep every copy until the encrypted server archive has committed.
        await queue(slot,current=>{
          if(!same(current as Pending[]))throw Error('Radha ndryshoi.');
          return [];
        });
      });
      if(archive)await done();
    }catch(e){
      setReport(undefined);setChecked(false);
      setError((e as Error).message+' Kontrollo sërish para se të vazhdosh.');
    }finally{setWorking(false)}
  }
  return <fieldset disabled={disabled||working} className="space-y-3 border-t pt-3 min-w-0">
    <h3 className="font-semibold">Rikuperimi i provave të skaduara</h3>
    <p>Kontrollo ID-të me serverin pa ridërgim. Afati i provës është 24 orë.</p>
    <button className="btn-secondary" onClick={()=>void run(false)}>Kontrollo ID-të me Klemora</button>
    {working&&<p>Po kontrollohet grupi…</p>}
    {error&&<p role="alert">{error}</p>}
    {report&&<>
      <Report data={report}/>
      <label className="block"><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/> {report.target==='test'?
        'Kontrollova historikun dhe portalin ATK. Nuk ka kuponë të pashpjeguar.':'Kontrollova historikun e provës.'}</label>
      <button className="btn" disabled={!checked} onClick={()=>void run(true)}>{report.archivedAt?'Përfundo arkivimin':'Arkivo grupin pa ridërgim'}</button>
    </>}
  </fieldset>;
}
