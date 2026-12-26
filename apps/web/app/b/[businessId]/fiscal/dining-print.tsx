'use client';

import { useEffect, useState } from 'react';

const names={kitchen:'Kuzhina',bar:'Banaku',cash:'Arka fiskale'};
type Station=keyof typeof names;
type Route={printer:string;auto:boolean;width:number};
const empty:Route={printer:'',auto:false,width:80};
let connecting:Promise<void>|undefined;

async function connect(){
  const qz=(await import('qz-tray')).default;
  if(!qz.websocket.isActive()){
    connecting??=qz.websocket.connect().finally(()=>{connecting=undefined;});
    try {await connecting;} catch {throw new Error('Hap QZ Tray dhe lejo lidhjen me këtë kompjuter.');}
  }
  return qz;
}

// A missing configured device must never redirect a job to the default printer.
export async function preparePrinter(printer:string){
  const qz=await connect();
  if(!(await qz.printers.find()).includes(printer)) throw new Error('Printeri nuk u gjet · '+printer);
  return async (canvas:HTMLCanvasElement,width:number,jobName:string)=>{
    const data=canvas.toDataURL('image/png').split(',')[1];
    if(!data || !canvas.width || !canvas.height) throw new Error('Fleta nuk u krijua.');
    const config=qz.configs.create(printer,{jobName,units:'mm',margins:0,scaleContent:true,
      size:{width,height:Math.ceil(width*canvas.height/canvas.width)}});
    await qz.print(config,[{type:'pixel',format:'image',flavor:'base64',data}]);
  };
}

export async function couponCanvas(){
  const paper=document.querySelector<HTMLElement>('.sef-paper');
  if(!paper) throw new Error('Kuponi mungon.');
  const {toCanvas}=await import('html-to-image');
  return toCanvas(paper,{backgroundColor:'#fff',pixelRatio:3,skipFonts:true,
    style:{margin:'0',boxShadow:'none',color:'#000'}});
}

export function slip(lines:string[],width:number){
  const canvas=document.createElement('canvas');
  const ctx=canvas.getContext('2d')!;
  canvas.width=Math.round(width*8);
  const rows:string[]=[];
  const font='bold 29px sans-serif';
  ctx.font=font;
  for(const text of lines){
    let row='';
    for(const c of text){
      if(c==='\n'||ctx.measureText(row+c).width>canvas.width-64){
        rows.push(row); row='';
        if(c==='\n') continue;
      }
      row+=c;
    }
    rows.push(row);
  }
  canvas.height=64+rows.length*40;
  ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.font=font;ctx.fillStyle='black';
  rows.forEach((row,i)=>ctx.fillText(row,32,55+i*40));
  return canvas;
}

export async function printSlip(route:Route,lines:string[]){
  const canvas=slip(lines,route.width);
  if(route.printer){
    const send=await preparePrinter(route.printer);
    await send(canvas,route.width,lines[0]);
    return true;
  }
  const frame=document.createElement('iframe');
  frame.style.cssText='position:fixed;left:-5000px;top:0;border:0';
  document.body.appendChild(frame);
  try {
    const doc=frame.contentDocument!;
    doc.body.style.margin='0';
    const img=doc.createElement('img');
    img.src=canvas.toDataURL(); img.style.cssText='display:block;width:'+route.width+'mm;max-width:100%';
    doc.body.appendChild(img);
    await img.decode();
    frame.contentWindow!.print();
    return false; // Browser dialogs cannot confirm delivery.
  } finally {setTimeout(()=>frame.remove(),60000);}
}

export function usePrinters(root:string,mode:'prep'|'cash',fixed?:'kitchen'|'bar'){
  const key='dining.print.'+root+'.'+mode;
  const [routes,setRoutes]=useState<Record<Station,Route>>({kitchen:empty,bar:empty,cash:empty});
  const [devices,setDevices]=useState<string[]>([]);
  const [message,setMessage]=useState('');
  useEffect(()=>{
    try {
      const saved=localStorage.getItem(key);
      if(saved) setRoutes({...{kitchen:empty,bar:empty,cash:empty},...JSON.parse(saved)});
    } catch {setMessage('Cilësimet lokale nuk u lexuan.');}
  },[key]);
  function update(station:Station,patch:Partial<Route>){
    const next={...routes,[station]:{...routes[station],...patch}};
    setRoutes(next);
    try {localStorage.setItem(key,JSON.stringify(next));setMessage('U ruajt në këtë shfletues.');}
    catch {setMessage('Zgjedhja vlen vetëm deri në rifreskim.');}
  }
  async function attempt(fn:()=>Promise<string>){
    setMessage('Duke u lidhur…');
    try {setMessage(await fn());} catch(e){setMessage(String(e));}
  }
  const stations:Station[]=fixed?[fixed]:mode==='prep'?['kitchen','bar']:['cash'];
  const settings=<details className="card space-y-3 print:hidden">
    <summary className="cursor-pointer font-semibold">Printerët · {stations.map(s=>routes[s].printer||'Manual').join(' / ')}</summary>
    <p className="text-sm">Hap QZ Tray për printerët lokalë ose zgjidh printimin manual në shfletues.</p>
    <button className="btn-secondary" onClick={()=>attempt(async()=>{
      const list=await (await connect()).printers.find();
      setDevices(list); return list.length+' printerë';
    })}>Kërko printerët</button>
    {stations.map(s=>{
      const route=routes[s];
      return <div key={s} className="flex flex-wrap items-end gap-3">
        <label className="label min-w-0">{names[s]}<select aria-label={names[s]} className="input" value={route.printer}
          onChange={e=>update(s,{printer:e.target.value,auto:false})}>
          <option value="">Manual · Shfletuesi</option>
          {Array.from(new Set([...devices,route.printer])).filter(Boolean).map(p=><option key={p}>{p}</option>)}
        </select></label>
        {s!=='cash' && <label className="label">Letra<select className="input" value={route.width} onChange={e=>update(s,{width:Number(e.target.value)})}>
          {[58,76,80,100].map(n=><option key={n} value={n}>{n} mm</option>)}
        </select></label>}
        {s!=='cash' && route.printer && <label className="flex gap-2 py-2"><input type="checkbox" checked={route.auto}
          onChange={e=>update(s,{auto:e.target.checked})}/> Printo automatikisht · {names[s]}</label>}
        <button className="btn-secondary" onClick={()=>attempt(async()=>{
          const sent=await printSlip(route,['PROVË · '+names[s],route.printer||'Manual','Pa vlerë fiskale']);
          return sent?'U dërgua te printeri.':'Kontrollo printimin.';
        })}>Provo · {names[s]}</button>
      </div>;
    })}
    {message && <p role="status">{message}</p>}
  </details>;
  return {routes,settings};
}
