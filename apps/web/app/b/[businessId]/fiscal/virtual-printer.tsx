'use client';

import {useRef,useState} from 'react';
import QRCode from 'qrcode';
import {slip} from './dining-print';
import {thermalPdf} from './thermal-pdf';

const labels={cash:'Arka',kitchen:'Kuzhina',bar:'Banaku'};
type Station=keyof typeof labels;
type State='ready'|'paper'|'offline';
type Config={width:number;state:State};
export type VirtualSource={station:Station;lines:string[];capture?:()=>Promise<HTMLCanvasElement>;width?:number;disabled?:boolean};
type Job={station:Station;width:number;body:string;copy:boolean;time:string;failure?:string;image?:string};
const samples:VirtualSource[]=[
  {station:'cash',lines:['KLEMORA · TAVOLINA 04','2 × Espresso     3,00 €','1 × Tost         2,90 €','------------------','TOTALI           5,90 €']},
  {station:'kitchen',lines:['TAVOLINA 04','1 × Tost','Pa domate']},
  {station:'bar',lines:['TAVOLINA 04','2 × Espresso','Një pa sheqer']},
];
const defaults:Config={width:80,state:'ready'};

async function render(job:Job){
  const img=new Image();
  img.src=job.body;
  await img.decode();
  const paper=document.createElement('canvas');
  paper.width=img.naturalWidth;
  const top=Math.round(paper.width/job.width*12);
  paper.height=img.naturalHeight+top;
  const ctx=paper.getContext('2d')!;
  ctx.fillStyle='white';ctx.fillRect(0,0,paper.width,paper.height);
  ctx.textAlign='center';ctx.fillStyle='black';
  ctx.font='bold '+Math.floor(top*0.27)+'px sans-serif';
  ctx.fillText('SIMULIM · PA VLERË FISKALE',paper.width/2,top*.4,paper.width-24);
  ctx.fillText(labels[job.station].toUpperCase()+(job.copy?' · KOPJE':''),paper.width/2,top*.81);
  ctx.drawImage(img,0,top);
  return paper;
}

// Keep snapshots in this view only. No driver, print claims or fiscal writes.
export function VirtualPrinter({environment,sources=samples}:{environment:string;sources?:VirtualSource[]}){
  const [config,setConfig]=useState<Record<Station,Config>>({cash:defaults,bar:defaults,kitchen:defaults});
  const [jobs,setJobs]=useState<Job[]>([]);
  const [selected,select]=useState<Job>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const running=useRef(false);
  if(environment!=='simulation') return null;
  function change(station:Station,patch:Partial<Config>){
    setConfig({...config,[station]:{...config[station],...patch}});
  }
  async function attempt(fn:()=>Promise<void>){
    if(running.current) return;
    running.current=true;setBusy(true);setError('');
    try{await fn()}catch{setError('Fleta nuk u krijua. Kontrollo përmbajtjen dhe provo përsëri.')}
    finally{running.current=false;setBusy(false)}
  }
  async function print(source:VirtualSource,previous?:Job){
    const station=source.station;
    const {state}=config[station];
    const width=previous?.width??source.width??config[station].width;
    let body=previous?.body;
    if(!body){
      const canvas=source.capture?await source.capture():slip(source.lines,width);
      if(station==='cash' && !source.capture){
        const qr=await QRCode.toCanvas('KLEMORA-SIMULIM|PA-VLERE-FISKALE',{width:232,margin:4});
        const combined=document.createElement('canvas');
        combined.width=canvas.width;combined.height=canvas.height+qr.height+20;
        const ctx=combined.getContext('2d')!;
        ctx.fillStyle='white';ctx.fillRect(0,0,combined.width,combined.height);
        ctx.drawImage(canvas,0,0);ctx.drawImage(qr,(combined.width-qr.width)/2,canvas.height);
        body=combined.toDataURL();
      }else body=canvas.toDataURL();
    }
    const copy=previous?(!previous.failure||previous.copy):jobs.some(j=>!j.failure&&j.station===station&&j.body===body);
    const job:Job={station,width,body,copy,time:new Date().toLocaleTimeString('sq-AL')};
    if(state==='offline') job.failure='Printeri është shkëputur. Zgjidh “Gati” dhe riprovo.';
    else if(state==='paper') job.failure='Mungon letra. Zgjidh “Gati” dhe riprovo.';
    else job.image=(await render(job)).toDataURL();
    setJobs(old=>[job,...old].slice(0,20));select(job);
  }
  async function download(job:Job){
    const url=URL.createObjectURL(await thermalPdf(await render(job),job.width));
    const link=document.createElement('a');
    link.href=url;link.download='Klemora-SIMULIM-'+labels[job.station]+'-'+job.width+'mm'+(job.copy?'-kopje':'')+'.pdf';
    link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  const current=sources.find(s=>s.station===selected?.station);
  return <details className="card min-w-0 space-y-4 print:hidden">
    <summary className="cursor-pointer font-semibold">Simulatori i printerëve</summary>
    <p className="text-sm">Vetëm provë në ekran. Nuk dërgohet asgjë te printeri ose ATK. Historiku i 20 provave të fundit ruhet derisa të dalësh nga kjo pamje.</p>
    <div className={sources.length>1?'grid gap-3 lg:grid-cols-3':''}>
      {sources.map(s=>{
        const name=labels[s.station],route=config[s.station];
        return <fieldset disabled={busy} key={s.station} className="min-w-0 space-y-3 rounded-xl border p-3">
          <legend className="px-1 font-semibold">{name}</legend>
          <label className="block text-sm">Gjendja · {name}
            <select className="input" value={route.state} onChange={e=>change(s.station,{state:e.target.value as State})}>
              <option value="ready">Gati</option><option value="paper">Pa letër</option><option value="offline">I shkëputur</option>
            </select>
          </label>
          {s.width?<p className="text-sm">Letra e kuponit · {s.width} mm</p>:<label className="block text-sm">Gjerësia · {name}
            <select className="input" value={route.width} onChange={e=>change(s.station,{width:Number(e.target.value)})}>
              {[58,76,80,100].map(w=><option key={w} value={w}>{w} mm</option>)}
            </select>
          </label>}
          <button type="button" className="btn w-full" disabled={s.disabled} onClick={()=>attempt(()=>print(s))}>Simulo · {name}</button>
        </fieldset>
      })}
    </div>
    {error && <p role="alert">{error}</p>}
    {selected && current && <div className="grid min-w-0 gap-4 md:grid-cols-2">
      <div className="min-w-0 space-y-3">
        {selected.failure?<p className="rounded-lg border border-amber-500 p-3" role="alert">{selected.failure}</p>:
          <div className="max-h-96 overflow-auto rounded-xl bg-slate-200 p-3">
            <img src={selected.image} alt={'Fleta virtuale · '+labels[selected.station]} style={{width:selected.width+'mm'}} className="mx-auto max-w-full shadow"/>
          </div>}
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} className="btn-secondary" onClick={()=>attempt(()=>print(current,selected))}>{selected.failure?'Riprovo':'Riprinto si kopje'}</button>
          {!selected.failure && <button type="button" disabled={busy} className="btn" onClick={()=>attempt(()=>download(selected))}>Shkarko PDF</button>}
        </div>
      </div>
      <div className="min-w-0 space-y-2">
        <div className="flex flex-wrap justify-between gap-2"><strong>Historiku · {jobs.length}</strong>
          <button type="button" disabled={busy} className="text-sm underline" onClick={()=>{setJobs([]);select(undefined);setError('')}}>Pastro historikun</button>
        </div>
        <div className="max-h-96 overflow-auto">{jobs.map((job,i)=><button type="button" key={i} aria-pressed={job===selected}
          className={'block w-full border-b p-2 text-left text-sm '+(job===selected?'font-bold underline':'')} onClick={()=>select(job)}>
          {job.time} · {labels[job.station]} · {job.width} mm · {job.failure?'Dështoi':job.copy?'Kopje':'Printuar'}
        </button>)}</div>
      </div>
    </div>}
  </details>;
}
