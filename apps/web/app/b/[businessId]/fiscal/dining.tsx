'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { DemoBoard, destination, prepareDemo, readyItems, type DemoTicket } from './demo-prep';
import { VirtualPrinter, type VirtualSource } from './virtual-printer';
import QRCode from 'qrcode';
import { api, ApiError, eur } from '@/lib/api';
import { ENV_LABEL, kosovoTime, type FiscalEnv } from '@/lib/fiscal';
import { TabletSettings } from './tablet-settings';
import { MenuSettings, Photo, type Item } from './dining-menu';
import { Receipt } from './[couponId]/receipt';

type Staff = { terminalOnly: boolean; id: string; name: string; enabled: boolean; badge: boolean };
type Shift = { id: string; name: string; environment: FiscalEnv; opened: string; closed: string | null;
  cash: string; card: string; counted: string | null; difference: string | null; pending: number; receipts: number };
type Overview = { reservations:Booking[]; open:{id:string;revision:number;from:string;table:number;total:string}[]; terminal: boolean; manager: boolean; staff: Staff[]; tables: number; shifts: Shift[] };

type Order = { tickets?:DemoTicket[]; ready?:string; table: number; guests: number; name: string; opened: string;
  mine: null | { id: string; revision: number; total: string; note: string;
    lines: { itemId: string; quantity: string; name: string; unitPrice: string; note?:string }[] } };
type Booking={id:string;table:number;guest:string;party:number;starts:string;ends:string};
type Floor = { mobile?:{table:number;id:string;lines:null|{id:string;qty:number}[]}[]; reservations?:Booking[]; operator: string; environment: FiscalEnv; tables: number; shift: Shift | null; orders: Order[];
  menu: Item[]; devices: {id: string; name: string}[];
  paid: {id: string; table: number; total: string; payment: string; number: number}[] };
type Session = { token: string; name: string };
const sampleMenu: Item[] = [
  ['Espresso','1.00'], ['Makiato','1.20'], ['Kapuçino','1.50'], ['Latte','1.80'],
  ['Kafe turke','1.00'], ['Çaj mali','1.00'], ['Çokollatë e nxehtë','2.00'], ['Frape','2.50'],
  ['Ujë natyral','0.80'], ['Ujë mineral','1.00'], ['Limonadë','2.00'], ['Lëng portokalli','2.50'],
  ['Kola','1.50'], ['Çaj i ftohtë','1.50'], ['Ajran','1.00'], ['Smoothie me fruta','3.00'],
  ['Tost me djathë','2.00'], ['Omëletë','3.00'], ['Sallatë greke','3.50'], ['Burger','4.50'],
  ['Pica Margarita','5.00'], ['Patate të skuqura','2.00'], ['Trileçe','2.00'], ['Tiramisu','2.50'],
].map(([name,price],i)=>({id:'demo-'+i,code:'D'+(i+1),name,price,
  station:i<16?'bar':'kitchen',category:i<8?'Kafe':i<16?'Pije':i<22?'Ushqime':'Ëmbëlsira',
  color:i<8?'#b45309':i<16?'#0284c7':i<22?'#059669':'#db2777',
  favorite:[0,1,9,20].includes(i),sold:i%4===0?String(48-i):undefined}));
const money = (s: string | number) => eur(s) + ' €';
const errorText = (e: unknown) => e instanceof TypeError ? 'Lidhja u ndërpre. Rifresko dhe kontrollo porositë para se ta përsëritësh.' : (e as Error).message;
const headers = (token: string) => token ? { 'x-dining': token } : undefined;

export function DiningPanel() {
  const { businessId } = useParams<{businessId: string}>();
  const root = `/businesses/${businessId}/dining`;
  const [info, setInfo] = useState<Overview>();
  const [session, setSession] = useState<Session>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [added,setAdded]=useState('');
  const [waiter, choose] = useState('');
  const reload = useCallback(async () => {
    setInfo(await api<Overview>(root, { cache: 'no-store' }));
  }, [root]);
  useEffect(() => { reload().catch(e => setError(errorText(e))); }, [reload]);
  const lock = useCallback(() => {
    if (!session) return;
    setSession(undefined);
    choose('');
    setError('');
    void api(root+'/lock', {method:'POST', headers:headers(session.token)}).catch(() => {});
  }, [root,session]);

  async function submit(path: string, json: object) {
    setBusy(true);
    setError('');
    setAdded('');
    try {
      const result = await api<{token?:string}>(root+'/'+path,{method:'POST',json});
      if (result.token) setSession({token:result.token,name:info!.staff.find(s=>s.id===waiter)!.name});
      else await reload();
      return true;
    } catch(e) { setError(errorText(e)); return false; }
    finally { setBusy(false); }
  }

  if (session) return <Service root={root} session={session} lock={lock} />;
  return <div className="space-y-5">
    <div className="flex items-center justify-between">
      <h2 className="text-xl font-semibold">{info?.terminal ? 'Arka fiskale' : 'Tavolinat dhe turnet'}</h2>
      <button className="btn-secondary" disabled={busy} onClick={()=>{setError(''); reload().catch(e=>setError(errorText(e)));}}>Rifresko</button>
    </div>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
    {!info && !error && <p>Duke ngarkuar…</p>}
    {info?.terminal && <div className="card mx-auto max-w-xl space-y-5">
      <h2 className="text-xl font-semibold">Kush po shërben?</h2>
      {!info.tables || !info.staff.length ? <p>Te “Pajisjet dhe cilësimet → Salla dhe qasja”, administratori duhet të { !info.tables && !info.staff.length ? 'ruajë tavolinat dhe të shtojë një kamarier me PIN' : !info.tables ? 'ruajë numrin e tavolinave' : 'shtojë një kamarier me PIN' }. Pastaj shtyp “Rifresko”.</p> : <>
        <div className="grid grid-cols-2 gap-3">{info.staff.map(person=>
          <button key={person.id} aria-pressed={person.id===waiter} disabled={busy} onClick={()=>choose(person.id)}
            className={`rounded-xl border p-5 text-left font-medium ${person.id===waiter?'border-blue-600 bg-blue-50 text-blue-900':'hover:border-blue-400'}`}>
            {person.name}
          </button>)}</div>
        {waiter && <form key={waiter} className="space-y-3" onSubmit={e=>{
          e.preventDefault();
          const form=e.currentTarget;
          const code = String(new FormData(form).get('code'));
          form.reset();
          if (!busy) void submit('login',{waiter,code});
        }}>
          <label className="label" htmlFor="quick">PIN me 6 shifra ose skano kartelën NFC</label>
          <input id="quick" name="code" type="password" inputMode="numeric" autoComplete="off" autoFocus required maxLength={96}
            className="input text-center text-2xl tracking-widest" />
          <button disabled={busy} className="btn w-full">Hyr në shërbim</button>
        </form>}
      </>}
    </div>}
    {info && !info.terminal && <>
      {info.manager && !!info.open.length && <section className="card space-y-3">
        <h3 className="font-semibold">Dorëzo tavolinën te një kamarier tjetër</h3>
        <p className="text-sm">Kalojnë vetëm artikujt ende të papaguar. Kuponët ekzistues mbeten në turnin e mëparshëm.</p>
        {info.open.map(o=>{
          const owner=info.shifts.find(s=>s.id===o.from);
          return <form key={o.id+o.revision} className="flex flex-wrap items-center gap-2 border-t pt-3" onSubmit={e=>{
            e.preventDefault();
            const data=new FormData(e.currentTarget);
            if(confirm('Transfero tavolinën '+o.table+'?')) void submit('transfer',{...o,to:data.get('to'),reason:data.get('reason')});
          }}>
            <strong>{o.table} · {owner?.name} · {money(o.total)}</strong>
            <select className="input max-w-xs" name="to" aria-label="Kamarieri pritës" required defaultValue="">
              <option value="">Zgjidh turn aktiv</option>
              {info.shifts.filter(s=>!s.closed && s.id!==o.from && s.environment===owner?.environment).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <input name="reason" required minLength={3} maxLength={160} placeholder="Arsyeja e dorëzimit" className="input max-w-xs"/>
            <button disabled={busy} className="btn-secondary">Transfero</button>
          </form>
        })}
      </section>}
      {info.manager && info.tables>0 && <details className="card space-y-3">
        <summary className="cursor-pointer font-semibold">Rezervimet · {info.reservations.length}</summary>
        <form className="flex flex-wrap items-end gap-2" onSubmit={async e=>{
          e.preventDefault();const form=e.currentTarget;const data=new FormData(form);
          if(await submit('booking',{guest:data.get('guest'),starts:data.get('starts'),table:Number(data.get('table')),party:Number(data.get('party')),minutes:Number(data.get('minutes'))})) form.reset();
        }}>
          <label>Emri<input className="input" name="guest" required maxLength={70}/></label>
          <label>Tavolina<input className="input" type="number" name="table" required min={1} max={info.tables}/></label>
          <label>Persona<input className="input" type="number" name="party" required min={1} max={99} defaultValue={2}/></label>
          <label>Ora e Kosovës<input className="input" type="datetime-local" required name="starts"/></label>
          <label>Minuta<input className="input" type="number" name="minutes" min={15} max={480} defaultValue={90} required/></label>
          <button className="btn" disabled={busy}>Rezervo</button>
        </form>
        {info.reservations.map(r=><div key={r.id} className="flex flex-wrap items-center gap-2 border-t pt-2">
          <span>Tavolina {r.table} · {r.starts}–{r.ends} · {r.guest} ({r.party})</span>
          <button className="btn-secondary" disabled={busy} onClick={()=>submit('booking',{id:r.id,outcome:'seated'})}>U ulën</button>
          <button className="btn-secondary" disabled={busy} onClick={()=>confirm('Anulo rezervimin?')&&submit('booking',{id:r.id,outcome:'cancelled'})}>Anulo</button>
        </div>)}
      </details>}
      {info.manager && <DiningReport root={root}/>}
      {info.manager && <TabletSettings root={root}/>}
      {info.manager && <MenuSettings root={root}/>}
      {info.manager && <section className="card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Salla dhe qasja</h2>
          <Link href={`/b/${businessId}/users`} className="text-sm text-blue-700 underline">Përdoruesit</Link>
        </div>
        <p className="text-sm text-slate-600">Në kompjuterin e përbashkët përdor llogarinë “Terminal gastronomia”. Kamarierët zgjedhin emrin e tyre dhe hyjnë me PIN. Arkëtarët me llogari personale mund të hyjnë edhe drejtpërdrejt.</p>
        <form key={info.tables} className="flex flex-wrap items-end gap-3" onSubmit={e=>{
          e.preventDefault(); void submit('tables',{tables:Number(new FormData(e.currentTarget).get('tables'))});
        }}>
          <label className="text-sm">Numri i tavolinave<input className="input mt-1" name="tables" type="number" min="1" max="120" defaultValue={info.tables||12} required /></label>
          <button disabled={busy} className="btn">Ruaj tavolinat</button>
          <span className="py-2 text-sm">{info.tables} tavolina aktive</span>
        </form>
        <div className="rounded-xl border p-4 space-y-3">
          <h3 className="font-semibold">Kamarier i ri</h3>
          <p className="text-sm">Vetëm për terminalin e këtij biznesi. Nuk nevojitet email ose ftesë.</p>
          <form className="flex flex-wrap items-end gap-3" onSubmit={async e=>{
            e.preventDefault();
            if(busy) return;
            const form=e.currentTarget;
            const data=new FormData(form);
            const name=String(data.get('name')).trim();
            if(await submit('waiters',{name,pin:data.get('pin')})){
              form.reset();
              setAdded(name);
            }
          }}>
            <label className="text-sm min-w-0 flex-1 basis-48">Emri i kamarierit
              <input className="input mt-1" name="name" required maxLength={80} autoComplete="off" disabled={busy}/>
            </label>
            <label className="text-sm">PIN me 6 shifra
              <input className="input mt-1 w-36" name="pin" type="password" inputMode="numeric" pattern="[0-9]{6}" required maxLength={6} autoComplete="new-password" disabled={busy}/>
            </label>
            <button className="btn" disabled={busy}>Shto kamarierin</button>
          </form>
          {added && <p role="status" className="text-sm font-medium">U shtua {added}. {info.tables?'Shtyp “Rifresko” në terminal për të parë emrin.':'Ruaj numrin e tavolinave për të hapur shërbimin.'}</p>}
        </div>
        <p className="text-sm text-slate-600">Vendos PIN personal për secilin. Për NFC përdor lexues USB që shkruan kodin e kartelës (16–96 shkronja, shifra, - ose _). Ruajtja pa kartelë heq kodin e vjetër NFC.</p>
        {!info.staff.length && <p>Nuk ka ende kamarierë të regjistruar.</p>}
        {info.staff.map(person=><form key={person.id} className="flex flex-wrap items-end gap-3 border-t pt-3" onSubmit={async e=>{
          e.preventDefault();
          const form=e.currentTarget;
          const data = new FormData(form);
          if (await submit('staff',{waiter:person.id,pin:data.get('pin'),badge:data.get('badge')||undefined})) form.reset();
        }}>
          <div className="mr-auto py-1"><strong>{person.name}</strong><p className="text-xs">{person.terminalOnly?'Vetëm terminal':'Llogari personale'} · {person.enabled?person.badge?'PIN dhe NFC':'PIN aktiv':'Pa qasje'}</p></div>
          <label className="text-sm">PIN i ri<input className="input mt-1 w-32" type="password" autoComplete="new-password" inputMode="numeric" required pattern="[0-9]{6}" maxLength={6} name="pin"/></label>
          <label className="text-sm">NFC (opsionale)<input className="input mt-1 w-44" type="password" autoComplete="off" name="badge" minLength={16} maxLength={96}/></label>
          <button className="btn" disabled={busy}>Ruaj qasjen</button>
          {person.enabled && <button className="btn-secondary" disabled={busy} type="button" onClick={()=>{
            if(confirm('Hiq qasjen në terminal për '+person.name+'?')) void submit('staff',{waiter:person.id,disable:true});
          }}>Çaktivizo</button>}
        </form>)}
      </section>}
      <section className="card space-y-3 overflow-x-auto">
        <h2 className="font-semibold">Barazimet e kamarierëve</h2>
        <p className="text-sm text-slate-600">100 turnet e fundit të sallës. Krahasohen vetëm shitjet e paguara këtu me paratë e dorëzuara. Kthimet dhe anulimet fiskale të mëvonshme kontrollohen veçmas te Fiskalizimi.</p>
        <table className="table min-w-[820px]">
          <thead><tr>{['Kamarieri','Mjedisi','Hapur','Mbyllur','Kuponë','Para në dorë','Kartelë','Dorëzuar','Diferenca'].map(x=><th key={x}>{x}</th>)}</tr></thead>
          <tbody>{info.shifts.map(s=><tr key={s.id}><td>{s.name}</td><td>{ENV_LABEL[s.environment]}</td><td>{kosovoTime(s.opened)}</td>
            <td>{s.closed?kosovoTime(s.closed):'Aktiv'}</td><td>{s.receipts}</td><td>{money(s.cash)}</td><td>{money(s.card)}</td>
            <td>{s.counted===null?'—':money(s.counted)}</td><td className={Number(s.difference)?'font-bold text-red-700':''}>{s.difference===null?'—':money(s.difference)}</td>
          </tr>)}</tbody>
        </table>
        {!info.shifts.length && <p>Ende nuk ka turne.</p>}
      </section>
    </>}
  </div>;
}

type Draft = { mobile?:string; notes?:Record<string,string>; shift:string; table:number; guests:number; note:string; quantities:Record<string,number>; current?:{id:string;revision:number} };
export function Service({ root, session, lock }: { root:string; session?:Session; lock?:()=>void }) {
  const [liveFloor,setFloor] = useState<Floor>();
  const [demo,setDemo] = useState<Floor>();
  const floor=demo??liveFloor;
  const [draft,setDraft] = useState<Draft>();
  const [filter,setFilter] = useState('Të gjitha');
  const [category,setCategory]=useState('');
  const panel=useRef<HTMLDivElement>(null);
  const [full,setFull]=useState(false);
  useEffect(()=>{
    const sync=()=>setFull(document.fullscreenElement===panel.current);
    document.addEventListener('fullscreenchange',sync);
    return ()=>document.removeEventListener('fullscreenchange',sync);
  },[]);
  const [search,setSearch] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const [receipt,setReceipt] = useState('');
  const [device,setDevice] = useState('');
  const [summary,setSummary] = useState(false);
  const [counted,setCounted] = useState('');
  const [dirty,setDirty] = useState(false);
  const version = useRef(0);
  const active = useRef(Date.now());
  const token = session?.token ?? '';
  const load = useCallback(async () => {
    const request = ++version.current;
    try {
      const data = await api<Floor>(root+'/floor',{headers:headers(token),cache:'no-store'});
      if (request !== version.current) return;
      setFloor(data);
      setDevice(old=>data.devices.some(d=>d.id===old)?old:data.devices.length===1?data.devices[0].id:'');
    } catch (e) {
      if (e instanceof ApiError && e.status===403 && lock) lock();
      else setError(errorText(e));
    }
  },[root,token,lock]);
  useEffect(()=>{
    void load();
    const poll = setInterval(load,8000);
    if (!lock) return () => clearInterval(poll);
    let lastRenewed=Date.now();
    const touch = () => {
      const now=Date.now();
      if(now-active.current>90000) { lock(); return; }
      active.current=now;
      if(now-lastRenewed<20000) return;
      lastRenewed=now;
      void api(root+'/active',{method:'POST',headers:headers(token)}).catch(e=>{
        if(e instanceof ApiError && e.status===403 && lock) lock();
        else setError(errorText(e));
      });
    };
    window.addEventListener('pointerdown',touch);
    window.addEventListener('keydown',touch);
    const timer = setInterval(()=>{if(Date.now()-active.current>90000) lock();},1000);
    return ()=>{
      window.removeEventListener('pointerdown',touch);
      window.removeEventListener('keydown',touch);
      clearInterval(timer);
      clearInterval(poll);
    };
  },[load,lock,root,token]);

  function open(table:number,order?:Order) {
    setCategory(''); setSearch(''); setError(''); setNotice(''); setDirty(false);
    const mine=order?.mine;
    if (!floor?.shift) return;
    setDraft({shift:floor.shift.id,table,guests:order?.guests??1,note:mine?.note??'',
      notes:Object.fromEntries((mine?.lines??[]).map(i=>[i.itemId,i.note??''])),
      quantities:Object.fromEntries((mine?.lines??[]).map(i=>[i.itemId,Number(i.quantity)])),
      current:mine?{id:mine.id,revision:mine.revision}:undefined});
  }
  function change(patch:Partial<Draft>) {
    if(!draft || busy) return;
    setDraft({...draft,...patch}); setDirty(true);
  }
  function back() {
    if(dirty && !confirm('Të lihen ndryshimet e paruajtura?')) return;
    setDraft(undefined); setSummary(false); setReceipt(''); setDirty(false); setError(''); setNotice('');
    void load();
  }
  function toggleDemo() {
    if(!liveFloor || busy) return;
    if(demo && (dirty || orders.length) && !confirm('Dil dhe fshi porositë e provës?')) return;
    setDirty(false);
    setCategory(''); setDraft(undefined); setFilter('Të gjitha'); setSearch(''); setError(''); setNotice('');
    if(demo) { setDemo(undefined); void load(); return; }
    const name=liveFloor.operator;
    setDemo({operator:name,environment:'simulation',tables:8,orders:[],menu:sampleMenu,devices:[],paid:[],
      shift:{id:'demo',name,environment:'simulation',opened:new Date().toISOString(),closed:null,
        cash:'0',card:'0',counted:null,difference:null,pending:0,receipts:0}});
    setDraft({shift:'demo',table:1,guests:1,note:'',quantities:{}});
  }
  async function run(action:string,data:object={}) {
    if(busy || demo) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const result=await api<{couponId?:string}>(root+'/order',{method:'POST',headers:headers(token),json:{action,...data}});
      setDraft(undefined); setDirty(false); setSummary(false); setCounted('');
      if(result.couponId) setReceipt(result.couponId);
      if(action==='save') setNotice('Tavolina '+draft?.table+' · Porosia u ruajt. Hape përsëri për të shtuar produkte ose për të paguar.');
      if(action==='close') setNotice('Turni u mbyll. Barazimi u ruajt.');
      await load();
    } catch(e) {
      if(lock && e instanceof ApiError && e.status===403 && e.message.includes('Hyr përsëri')) lock();
      else { setError(errorText(e)); await load(); }
    } finally { setBusy(false); }
  }

  const shift=floor?.shift;
  const orders=floor?.orders??[];
  const mine=orders.filter(o=>o.mine);
  const free=(floor?.tables??0)-orders.length;
  const selected=mine.find(o=>o.mine?.id===draft?.current?.id)?.mine;
  const stale=!!draft && (draft.shift!==shift?.id || (!!draft.current && selected?.revision!==draft.current.revision));
  const entries=Object.entries(draft?.quantities??{}).filter(([,qty])=>qty>0);
  const menu=new Map(floor?.menu.map(i=>[i.id,i]));
  const query=search.trim().toLowerCase();
  const categories=new Map(floor?.menu.map(i=>[i.category||'Të tjera',i.color]));
  const tabs=[{key:'',label:'Të gjitha',color:''},{key:'fav',label:'★ Të preferuara',color:'#eab308'},
    {key:'top',label:'Më të shiturat',color:'#f97316'},
    ...Array.from(categories,([label,color])=>({key:'c:'+label,label,color}))];
  const products=draft ? floor?.menu.filter(i=>{
    if(query) return (i.name+' '+i.code).toLowerCase().includes(query);
    if(category==='fav') return i.favorite;
    if(category==='top') return Number(i.sold)>0;
    return !category || category==='c:'+(i.category||'Të tjera');
  }) ?? [] : [];
  if(category==='top' && !query) products.sort((a,b)=>Number(b.sold)-Number(a.sold));
  const missing=entries.some(([id])=>!menu.has(id));
  const price=(id:string,qty:number)=>Math.round(Number(menu.get(id)?.price??0)*10000)*qty;
  const gross=entries.reduce((sum,[id,q])=>sum+Math.floor((price(id,q)+50)/100),0)/100;
  function updateDemo(finish:boolean) {
    if(!demo || !draft) return;
    const previous=orders.find(o=>o.mine?.id===draft.current?.id);
    const next=orders.filter(o=>o!==previous);
    if(!finish) {
      const tickets=prepareDemo(previous?.tickets??[],previous?.mine?.lines??[],draft.quantities,draft.notes??{},menu,(draft.current?.revision??0)+1);
      next.push({tickets,ready:readyItems(tickets),table:draft.table,guests:draft.guests,name:demo.operator,opened:previous?.opened??new Date().toISOString(),
        mine:{id:previous?.mine?.id??crypto.randomUUID(),revision:(draft.current?.revision??0)+1,total:gross.toFixed(2),note:draft.note,
          lines:entries.map(([itemId,qty])=>({itemId,note:draft.notes?.[itemId],quantity:String(qty),name:menu.get(itemId)!.name,unitPrice:menu.get(itemId)!.price}))}});
    }
    setDemo({...demo,orders:next});
    setDraft(undefined); setDirty(false); setFilter('Të gjitha');
    setNotice('Tavolina '+draft.table+' · '+money(gross)+(finish?' · Prova përfundoi.':' · Hape përsëri për të shtuar produkte.'));
  }
  function demoSlips():VirtualSource[]{
    if(!draft || !demo) return [];
    const sources:VirtualSource[]=[];
    for(const station of ['cash','kitchen','bar'] as const){
      const items=entries.filter(([id])=>station==='cash'||station===menu.get(id)?.station);
      if(!items.length) continue;
      const lines=['Tavolina '+draft.table,...items.flatMap(([id,q])=>[
        q+' × '+menu.get(id)?.name+(station==='cash'?' · '+money(price(id,q)/10000):''),
        ...(draft.notes?.[id]?[draft.notes[id]]:[]),
      ])];
      if(draft.note) lines.push(draft.note);
      if(station==='cash') lines.push('Gjithsej '+money(gross));
      sources.push({station,lines});
    }
    return sources;
  }
  const save=()=>demo ? updateDemo(false) : draft && run('save',{mobile:draft.mobile,shift:draft.shift,table:draft.table,guests:draft.guests,note:draft.note,current:draft.current,
    lines:entries.map(([id,qty])=>({id,qty,note:draft.notes?.[id]||undefined}))});
  function pay(payment:'cash'|'card') {
    if(!draft?.current || !selected || dirty || stale) return;
    if(confirm(`Tavolina ${draft.table} · ${money(selected.total)} · ${payment==='card'?'Kartelë':'Para në dorë'}\n${ENV_LABEL[floor!.environment]} · Lësho kuponin fiskal?`))
      void run('pay',{...draft.current,total:selected.total,device,payment});
  }
  return <div ref={panel} className="space-y-4 fullscreen:overflow-y-auto fullscreen:bg-white fullscreen:p-4" style={full?{backgroundColor:'Canvas',color:'CanvasText'}:undefined}>
    <header className="flex flex-wrap items-center justify-between gap-3 print:hidden">
      <div>
        <div className="text-sm text-slate-500">{session?.name ?? floor?.operator} · {floor && ENV_LABEL[floor.environment]}</div>
        <h1 className="text-2xl font-semibold">{receipt?'Kuponi':summary?'Turni im':draft?'Tavolina '+draft.table:'Tavolinat'}</h1>
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="btn-secondary" onClick={async ()=>{
          try {
            if(full) await document.exitFullscreen();
            else await panel.current!.requestFullscreen();
          } catch {setError('Shfletuesi nuk e mbështet ekranin e plotë.');}
        }}>{full?'Dil nga ekrani i plotë':'Ekran i plotë'}</button>
        {draft||summary||receipt?<button disabled={busy} onClick={back} className="btn-secondary">← Salla</button>
          :!demo && shift && <button className="btn-secondary" onClick={()=>setSummary(true)}>Turni im · {money(shift.cash)}</button>}
        {!demo && floor?.environment==='simulation' && !receipt && !summary && (!draft || (!dirty && !draft.current && !floor.menu.length)) &&
          <button className="btn-secondary" disabled={busy} onClick={toggleDemo}>Provo me {sampleMenu.length} produkte</button>}
        {lock && <button className="btn-secondary" disabled={busy} onClick={()=>{if(!dirty||confirm('Ndërro kamarierin pa ruajtur ndryshimet?')) lock();}}>Ndërro kamarierin</button>}
      </div>
    </header>
    {demo && <div className="card flex flex-wrap items-center justify-between gap-2 text-sm">
      <span><strong>Menu prove</strong> · Pa kuponë dhe pa ndryshime në stok. Porositë fshihen kur del ose rifreskon faqen.</span>
      {draft && !entries.length && !draft.current && <button className="btn" onClick={()=>{
        setCategory(''); setSearch('');
        change({quantities:{'demo-0':2,'demo-20':1},notes:{'demo-0':'Pa sheqer','demo-20':'Pa ullinj'}});
      }}>Provo porosi të përzier</button>}
      <button className="btn-secondary" onClick={toggleDemo}>Dil nga prova</button>
    </div>}
    {error && <p className="rounded-lg bg-red-50 p-3 text-red-800 print:hidden" role="alert">{error}</p>}
    {demo && draft && entries.length>0 && liveFloor?.environment==='simulation' &&
      <VirtualPrinter key={draft.table} environment={liveFloor.environment} sources={demoSlips()}/>}
    {notice && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-emerald-900 print:hidden">{notice}</p>}
    {receipt ? <Suspense><Receipt key={receipt} dining={{id:receipt,token,back}}/></Suspense>
    : !floor ? <p>Duke ngarkuar sallën…</p>
    : !floor.tables ? <p className="card">Administratori duhet të caktojë numrin e tavolinave te “Pajisjet dhe cilësimet”.</p>
    : !shift ? <section className="card max-w-xl space-y-4">
      <h2 className="text-lg font-semibold">Fillo shërbimin në sallë</h2>
      <p>{free} nga {floor.tables} tavolina janë të lira. Porositë dhe pagesat do të regjistrohen në emrin tënd.</p>
      <button className="btn" disabled={busy||!floor.tables} onClick={()=>run('start')}>Hap turnin tim</button>
    </section>
    : summary ? <div className="grid gap-4 lg:grid-cols-2">
      <div className="card space-y-4">
        <h2 className="font-semibold">Hapur më {kosovoTime(shift.opened)} · {ENV_LABEL[shift.environment]}</h2>
        <div className="grid grid-cols-2 gap-4">{[['Para në dorë',money(shift.cash)],['Kartelë',money(shift.card)]].map(([k,v])=>
          <div className="rounded-lg bg-slate-50 p-4" key={k}>{k}<div className="text-xl font-semibold">{v}</div></div>)}</div>
        <p className="text-sm">Vetëm shitjet e këtij turni në sallë. Kthimet fiskale rakordohen veçmas. Barazimi nuk mbyll arkën fizike.</p>
        {mine.length?<p className="text-amber-800">Përfundo tavolinat {mine.map(o=>o.table).join(', ')} para mbylljes.</p>:
        <form className="space-y-3" onSubmit={e=>{
          e.preventDefault();
          if(confirm('Mbyll turnin me '+money(counted.replace(',','.'))+' të dorëzuara?'))
            void run('close',{shift:shift.id,counted:counted.replace(',','.')});
        }}>
          <label className="label">Para të dorëzuara (€)<input className="input mt-1" inputMode="decimal" required pattern="[0-9]+([.,][0-9]{1,2})?" value={counted} onChange={e=>setCounted(e.target.value)}/></label>
          {counted && Number.isFinite(Number(counted.replace(',','.'))) && <p>Diferenca · {money(Number(counted.replace(',','.'))-Number(shift.cash))}</p>}
          <button className="btn" disabled={busy}>Barazo dhe mbyll turnin</button>
        </form>}
      </div>
      <div className="card space-y-2"><h2 className="font-semibold">Kuponët e mi · {shift.receipts}</h2>
        {floor.paid.map(p=><button key={p.id} onClick={()=>setReceipt(p.id)}
          className="flex w-full flex-wrap justify-between gap-2 border-t py-3 text-sm hover:text-blue-700">
          <span>Nr. {p.number} · Tavolina {p.table}</span><span>{p.payment==='mixed'?'Para + kartelë':p.payment==='card'?'Kartelë':'Para në dorë'} · {money(p.total)}</span>
        </button>)}
      </div>
    </div>
    : !draft ? <>
      {demo && orders.length>0 && <DemoBoard orders={orders} advance={(table,index)=>{
        setDemo({...demo,orders:orders.map(o=>{
          if(o.table!==table || !o.tickets) return o;
          const tickets=o.tickets.map((t,i)=>i===index&&t.stage<3?{...t,stage:t.stage+1}:t);
          return {...o,tickets,ready:readyItems(tickets)};
        })});
      }}/>}
      <div className="flex flex-wrap items-center gap-2">
        {Object.entries({'Të gjitha':floor.tables,'Të lira':free,'Të miat':mine.length,'Të zëna':orders.length}).map(([key,n])=>
          <button key={key} aria-pressed={filter===key} onClick={()=>setFilter(key)}
            className={`rounded-full border px-4 py-2 text-sm font-medium ${filter===key?'border-slate-900 bg-slate-900 text-white':'bg-white'}`}>{key} · {n}</button>)}
        {!demo && <button className="ml-auto text-sm text-blue-700" onClick={()=>{setError('');void load();}}>Rifresko</button>}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
        {Array.from({length:floor.tables},(_,i)=>i+1).map(n=>{
          const phone=floor.mobile?.find(r=>r.table===n);
          const upcoming=floor.reservations?.filter(r=>r.table===n);
          const o=orders.find(o=>o.table===n);
          if((filter==='Të lira'&&o)||(filter==='Të miat'&&!o?.mine)||(filter==='Të zëna'&&!o)) return null;
          return <button key={n} disabled={busy||!!(o&&!o.mine)} onClick={()=>open(n,o)}
            className={`flex min-h-36 flex-col items-start justify-between gap-2 rounded-2xl border p-4 text-left transition enabled:hover:shadow-md ${!o?'border-emerald-200 bg-emerald-50 text-emerald-900':o.mine?'border-blue-300 bg-blue-50 text-blue-900':'border-amber-200 bg-amber-50 text-amber-900'}`}>
            <span className="flex w-full items-center justify-between gap-2 text-xs font-semibold">
              <span className="text-3xl font-bold tabular-nums text-slate-900">{String(n).padStart(2,'0')}</span>
              {!o?(upcoming?.length?'Rezervim':'E lirë'):o.mine?'E imja':'E zënë'}
            </span>
            {phone && <strong>{phone.lines?'Porosi nga telefoni':'QR aktiv'}</strong>}
            {upcoming?.map(r=><small key={r.id}>{r.starts}–{r.ends} · {r.guest} ({r.party})</small>)}
            <span className="text-sm">{o?o.mine?money(o.mine.total):o.name:'+ Porosi e re'}</span>
            {o?.ready && <strong className="text-sm">Gati · {o.ready}</strong>}
            {o && <span className="text-xs">{o.guests} persona · {Math.max(0,Math.floor((Date.now()-Date.parse(o.opened))/60000))} min</span>}
          </button>;
        })}
      </div>
      {!demo && <p className="text-xs text-slate-500">Salla rifreskohet çdo 8 sekonda. {lock && 'Ekrani kyçet pas 90 sekondash pa veprim. Ruaj porosinë para ndërrimit të kamarierit.'}</p>}
    </> :
    <div className="grid items-start gap-4 md:grid-cols-[minmax(0,1fr)_320px] lg:grid-cols-[minmax(0,1fr)_360px]">
      <section className="min-w-0 space-y-3">
        <div className="flex items-center gap-3">
          <input className="input min-w-0" type="search" aria-label="Kërko në menu" placeholder="Kërko me emër ose kod" value={search} onChange={e=>setSearch(e.target.value)}/>
          <span className="shrink-0 font-semibold tabular-nums md:hidden">{money(gross)}</span>
        </div>
        {!!floor.menu.length && <div className="flex gap-2 overflow-x-auto pb-1" aria-label="Kategoritë">
          {tabs.map(tab=><button key={tab.key} aria-pressed={!query && tab.key===category}
            className="btn-secondary min-h-11 shrink-0 touch-manipulation gap-2 aria-pressed:ring-2 aria-pressed:ring-inset aria-pressed:ring-blue-500"
            onClick={()=>{setSearch('');setCategory(tab.key);}}>
            {tab.color && <span className="inline-block size-3 rounded-full" style={{backgroundColor:tab.color}}/>} {tab.label}
          </button>)}
        </div>}
        {!!floor.menu.length && category==='top' && !query && <p className="text-xs">{demo?'Renditje prove':'Sipas sasisë së paguar në 30 ditët e fundit'}</p>}
        {!floor.menu.length && <p>Te Inventari shtoni artikuj aktivë me çmim shitjeje.</p>}
        {!!floor.menu.length && !products.length && <p>Nuk u gjet asnjë produkt.</p>}
        <div role="group" aria-label="Produktet" className="grid max-h-[48dvh] grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-2 overflow-y-auto p-0.5 md:max-h-[65dvh]">
          {products.map(i=>{
            const qty=draft.quantities[i.id]??0;
            return <button key={i.id} type="button" title={i.name} style={i.color?{borderTop:'4px solid '+i.color}:undefined} disabled={busy||stale||qty>=999||i.ingredients===0}
              className={`flex aspect-square w-full min-w-0 touch-manipulation select-none flex-col justify-between overflow-hidden rounded-xl border p-2 text-left active:scale-95 focus-visible:outline-blue-600 ${qty?'border-blue-500 bg-blue-50':'border-slate-200 bg-white hover:border-blue-400'}`}
              onClick={()=>change({quantities:{...draft.quantities,[i.id]:qty+1}})}>
              {i.photoId && <Photo item={i} root={root} token={token}/>}
              <span className="line-clamp-3 w-full text-sm font-semibold leading-tight text-slate-900 [overflow-wrap:anywhere]">{i.name}</span>
              {i.ingredients!=null && <small>{i.ingredients?'Recetë · '+i.ingredients+' përbërës':'Pa përbërës'}</small>}
              <span className="flex w-full flex-wrap items-center justify-between gap-1 text-sm font-semibold tabular-nums text-blue-700">
                {money(i.price)}
                {qty>0 ? <span className="rounded-md bg-blue-700 px-1.5 py-1 text-xs text-white">×{qty}</span>
                  : <span aria-hidden="true" className="text-xl leading-none">+</span>}
              </span>
            </button>;
          })}
        </div>
      </section>
      <section className="card space-y-4">
        {!demo && !draft.current && !dirty && <Invite key={draft.table} root={root} token={token} draft={draft} floor={floor}
          refresh={load} accept={(mobile,quantities)=>change({mobile,quantities})}/>}
        <div className="grid grid-cols-2 gap-3">
          <label className="text-sm">Tavolina<select className="input mt-1" disabled={!!draft.mobile} value={draft.table} onChange={e=>change({table:Number(e.target.value)})}>
            {Array.from({length:floor.tables},(_,i)=>i+1).map(n=><option key={n} disabled={orders.some(o=>o.table===n && (!o.mine || o.mine.id!==draft.current?.id))}>{n}</option>)}
          </select></label>
          <label className="text-sm">Persona<input className="input mt-1" type="number" min={1} max={99} value={draft.guests||''} onChange={e=>change({guests:Number(e.target.value)})}/></label>
        </div>
        {orders.filter(o=>o.ready && o.mine?.id===draft.current?.id).map(o=>
          <p key={o.table} role="status" className="font-semibold">Gati · {o.ready}</p>)}
        {!entries.length && <p className="text-sm text-slate-500">Zgjidh artikujt nga menuja.</p>}
        <div className="max-h-[35dvh] space-y-2 overflow-y-auto">
        {entries.map(([id,qty])=><div key={id} className="space-y-1 border-t pt-2">
          <div className="flex justify-between gap-2"><span>{menu.get(id)?.name??'Artikull joaktiv'}</span><strong>{money(Math.floor((price(id,qty)+50)/100)/100)}</strong></div>
          <small className="block font-medium">{destination(menu.get(id)?.station)}</small>
          <div className="flex items-center gap-3">
            <button className="btn-secondary min-h-11 min-w-11 touch-manipulation" aria-label="Zvogëlo sasinë" onClick={()=>change({quantities:{...draft.quantities,[id]:qty-1}})}>−</button>
            <span>{qty}</span>
            <button className="btn-secondary min-h-11 min-w-11 touch-manipulation" aria-label="Shto sasinë" disabled={qty>=999} onClick={()=>change({quantities:{...draft.quantities,[id]:qty+1}})}>+</button>
          </div>
          <input className="input text-sm" maxLength={100} placeholder="Shënim · p.sh. pa sheqer"
            aria-label={'Shënim për '+menu.get(id)?.name} value={draft.notes?.[id]??''}
            onChange={e=>change({notes:{...draft.notes,[id]:e.target.value}})}/>
        </div>)}
        </div>
        <label className="block text-sm">Shënim për porosinë<input className="input mt-1" maxLength={240} value={draft.note} onChange={e=>change({note:e.target.value})}/></label>
        <div className="flex justify-between border-t pt-3 text-lg font-semibold">Gjithsej <span>{money(gross)}</span></div>
        {stale && <p role="alert">Porosia ndryshoi. Kthehu te salla dhe hape përsëri.</p>}
        {missing && <p>Hiq artikujt joaktivë para ruajtjes.</p>}
        {dirty || !selected || missing || gross.toFixed(2)!==selected.total ?
          <div className="space-y-2">
            <button className="btn min-h-12 w-full" disabled={busy||stale||!entries.length||missing||!Number.isInteger(draft.guests)||draft.guests<1||draft.guests>99} onClick={save}>Ruaj porosinë</button>
            {demo && <p className="text-sm">Ruaje një herë për të parë ekranet e banakut dhe kuzhinës.</p>}
            <p className="text-sm text-slate-600">Tavolina mbetet e hapur. {!demo && 'Kuponi lëshohet vetëm kur paguhet porosia.'}</p>
          </div>
          : demo ? <button className="btn min-h-12 w-full" onClick={()=>updateDemo(true)}>Mbyll tavolinën · {money(gross)}</button>
          : <>
            <p className="text-sm font-medium text-emerald-800">Porosia është e hapur. Shto produkte ose përfundo pagesën.</p>
            <label className="block text-sm">Pajisja fiskale<select className="input mt-1" value={device} onChange={e=>setDevice(e.target.value)}>
              <option value="">Zgjidh POS-in</option>{floor.devices.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}
            </select></label>
            <Split key={selected.id} order={selected} others={mine.filter(o=>o.mine?.id!==selected.id)}
              blocked={busy||stale} device={device} run={run}/>
            {!floor.devices.length && <p>Nuk ka pajisje fiskale aktive.</p>}
            <div className="grid grid-cols-2 gap-2">
              <button className="btn min-h-12" disabled={busy||stale||!device} onClick={()=>pay('cash')}>Para në dorë</button>
              <button className="btn-secondary min-h-12" disabled={busy||stale||!device} onClick={()=>pay('card')}>Kartelë</button>
            </div>
          </>}
        {!demo && draft.current && !stale && <button className="text-sm text-red-700" disabled={busy} onClick={()=>{
          const reason=prompt('Arsyeja e anulimit të porosisë së papaguar (3–240 karaktere)')?.trim();
          if(reason && confirm('Anulo porosinë e ruajtur dhe liro tavolinën?')) void run('void',{...draft.current,reason});
        }}>Anulo porosinë e papaguar</button>}
      </section>
    </div>}
  </div>;
}

function Split({order,others,blocked,device,run}:{order:NonNullable<Order['mine']>;others:Order[];blocked:boolean;device:string;run:(a:string,v:object)=>Promise<void>}) {
  const [take,setTake]=useState<Record<string,number>>({});
  const [people,setPeople]=useState(2);
  const [cards,setCards]=useState<number[]>([]);
  const current={id:order.id,revision:order.revision};
  const cents=Math.round(Number(order.total)*100);
  const selected=order.lines.reduce((s,l)=>s+Math.floor((Math.round(Number(l.unitPrice)*10000)*(take[l.itemId]||0)+50)/100),0);
  const shares=Array.from({length:people},(_,i)=>Math.floor(cents/people)+(i<cents%people?1:0));
  const card=shares.reduce((s,n,i)=>s+(cards.includes(i)?n:0),0);
  function charge(amount:number,byCard:number,products:boolean){
    if(!confirm('Lësho një kupon për '+money(amount/100)+'? Para '+money((amount-byCard)/100)+' · Kartelë '+money(byCard/100))) return;
    void run('pay',{...current,total:order.total,device,payment:byCard===amount?'card':'cash',
      cardPart:byCard && byCard<amount?(byCard/100).toFixed(2):undefined,take:products?take:undefined});
  }
  return <details className="rounded-xl border p-3 text-sm">
    <summary className="cursor-pointer font-semibold">Ndaj faturën ose bashko tavolina</summary>
    <fieldset disabled={blocked} className="mt-3 space-y-3">
      <p>Një kupon për person · zgjidh sasitë</p>
      {order.lines.map(l=><label key={l.itemId} className="flex items-center justify-between gap-2">{l.name} × {l.quantity}
        <input type="number" min="0" max={l.quantity} className="input max-w-20" value={take[l.itemId]??0}
          onChange={e=>{const next={...take};const q=Math.trunc(Number(e.target.value));if(q>0) next[l.itemId]=Math.min(q,+l.quantity);else delete next[l.itemId];setTake(next)}}/>
      </label>)}
      <p>Për pagesë {money(selected/100)} · Mbeten {money((cents-selected)/100)}</p>
      <div className="flex gap-2">{['Para','Kartelë'].map((name,i)=><button key={name} className="btn-secondary" disabled={!device||!selected} onClick={()=>charge(selected,i?selected:0,true)}>{name} · {money(selected/100)}</button>)}</div>
      <label className="block border-t pt-3">Pjesë të barabarta · një kupon i përbashkët
        <select className="input" value={people} onChange={e=>{setPeople(+e.target.value);setCards([])}}>
          {Array.from({length:98},(_,i)=><option key={i} value={i+2}>{i+2} persona</option>)}
        </select>
      </label>
      <div className="max-h-48 overflow-auto">{shares.map((n,i)=><label className="block py-1" key={i}>
        <input type="checkbox" checked={cards.includes(i)} onChange={e=>setCards(e.target.checked?[...cards,i]:cards.filter(c=>c!==i))}/> {i+1} · {money(n/100)} · {cards.includes(i)?'Kartelë':'Para'}
      </label>)}</div>
      <button className="btn" disabled={!device||people>cents} onClick={()=>charge(cents,card,false)}>Paguaj të gjitha · {money(order.total)}</button>
      {others.map(o=><button key={o.table} className="btn-secondary w-full" onClick={()=>{
        if(confirm('Bashko porosinë dhe liro tavolinën '+o.table+'?')) void run('merge',{...current,source:{id:o.mine!.id,revision:o.mine!.revision}});
      }}>Bashko me tavolinën {o.table} · {money(o.mine!.total)}</button>)}
    </fieldset>
  </details>;
}

function DiningReport({root}:{root:string}){
  const [rows,setRows]=useState<{section:string;label:string;qty:string;amount:string}[]>([]);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Belgrade'}).format(new Date());
  return <details className="card space-y-3">
    <summary className="cursor-pointer font-semibold">Shitjet e gastronomisë</summary>
    <p className="text-sm">Kuponët e shitjes sipas datës së pagesës, pa zbritur kthimet dhe anulimet fiskale. Zgjidh deri në 366 ditë.</p>
    <form onChange={()=>setRows([])} className="flex flex-wrap items-end gap-2" onSubmit={async e=>{
      e.preventDefault(); setError(''); setRows([]); setBusy(true);
      try{setRows(await api<typeof rows>(root+'/report',{method:'POST',json:Object.fromEntries(new FormData(e.currentTarget))}))}
      catch(e){setError(errorText(e))}finally{setBusy(false)}
    }}>
      <fieldset disabled={busy} className="flex flex-wrap items-end gap-2">
        <label>Nga<input className="input" type="date" name="start" required defaultValue={today}/></label>
        <label>Deri<input className="input" type="date" name="end" required defaultValue={today}/></label>
        <label>Mjedisi<select className="input" name="environment">{Object.entries(ENV_LABEL).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        <button className="btn">Shfaq raportin</button>
      </fieldset>
    </form>
    {error && <p role="alert">{error}</p>}
    {Array.from(new Set(rows.map(r=>r.section))).map(section=><div key={section}>
      <h4 className="font-semibold">{section} · {section==='Produktet'?'Sasia':'Kuponë'} / Vlera</h4>
      {rows.filter(r=>r.section===section).map((r,i)=><div key={i} className="flex justify-between gap-3 border-b py-2">
        <span>{r.label}</span><span className="tabular-nums">{r.qty} · {money(r.amount||0)}</span>
      </div>)}
    </div>)}
  </details>;
}

function Invite({root,token,draft,floor,refresh,accept}:{root:string;token:string;draft:Draft;floor:Floor;refresh:()=>Promise<void>;accept:(id:string,q:Record<string,number>)=>void}){
  const [image,setImage]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const request=floor.mobile?.find(r=>r.table===draft.table);
  async function send(dismiss?:string){
    setBusy(true);setError('');setImage('');
    try{
      const res=await api<{key?:string;business:string}>(root+'/mobile',{method:'POST',headers:headers(token),json:{shift:draft.shift,table:draft.table,dismiss}});
      if(res.key) setImage(await QRCode.toDataURL(location.origin+'/menu#'+res.business+'/'+res.key,{width:300}));
      await refresh();
    }catch(e){setError(errorText(e))}finally{setBusy(false)}
  }
  return <div className="space-y-2 rounded-xl border p-3 text-sm">
    {request?.lines ? <>
      <strong>Porosi nga telefoni · në pritje të miratimit</strong>
      {request.lines.map(l=><p key={l.id}>{l.qty} × {floor.menu.find(i=>i.id===l.id)?.name??'Joaktiv'}</p>)}
      <button className="btn" disabled={busy} onClick={()=>accept(request.id,Object.fromEntries(request.lines!.map(l=>[l.id,l.qty])))}>Kontrollo para ruajtjes</button>
    </> : <>
      <button className="btn-secondary" disabled={busy} onClick={()=>send()}>{request?'Rinovo QR':'Hap menynë QR'}</button>
      {image && request && <img className="mx-auto w-full max-w-72" alt="Skano menynë e tavolinës" src={image}/>}
      <p>Vetëm produktet e personalizuara · 15 minuta · një kërkesë. Mbyll QR për porosi manuale.</p>
    </>}
    {request && <button disabled={busy} className="btn-secondary" onClick={()=>confirm('Mbyll kodin dhe hiq kërkesën?')&&send(request.id)}>Mbyll QR</button>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
