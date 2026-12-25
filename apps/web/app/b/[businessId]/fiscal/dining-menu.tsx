'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

export type Item = { ingredients?:number|null; id:string; name:string; code:string; price:string; category?:string; color?:string;
  station?:string; favorite?:boolean; position?:number; photoId?:string; sold?:string };

export function Photo({item,root,token}:{item:Item;root:string;token?:string}) {
  const [src,setSrc]=useState('');
  useEffect(()=>{
    let active=true;
    setSrc('');
    if(item.photoId) void api<{photo:string}>(root+'/menu/'+item.id+'/photo',{
      headers:token?{'x-dining':token}:undefined,
    }).then(data=>{if(active) setSrc(data.photo);}).catch(()=>{});
    return ()=>{active=false;};
  },[root,item.id,item.photoId,token]);
  return src ? <img src={src} alt="" className="min-h-0 max-h-16 w-full flex-1 rounded-md object-cover"/> : null;
}

async function thumbnail(file:File) {
  const image=await createImageBitmap(file);
  const canvas=document.createElement('canvas');
  canvas.width=192; canvas.height=128;
  const scale=Math.max(192/image.width,128/image.height);
  const width=image.width*scale,height=image.height*scale;
  canvas.getContext('2d')!.drawImage(image,(192-width)/2,(128-height)/2,width,height);
  image.close();
  return canvas.toDataURL('image/jpeg',0.78);
}

export function MenuSettings({root}:{root:string}) {
  const [items,setItems]=useState<Item[]>([]);
  const [selected,setSelected]=useState('');
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const [category,setCategory]=useState('');
  const [color,setColor]=useState('#2563eb');
  const [photo,setPhoto]=useState<string|null>();
  const item=items.find(i=>i.id===selected);
  const categories=new Map(items.filter(i=>i.category).map(i=>[i.category!,i.color!]));
  async function refresh() {
    setItems(await api<Item[]>(root+'/menu',{cache:'no-store'}));
  }
  return <details className="card space-y-3" onToggle={e=>{
    if(e.currentTarget.open) void refresh().catch(e=>setMessage(e.message));
  }}>
    <summary className="cursor-pointer font-semibold">Personalizo menynë</summary>
    <label className="label">Produkti<select className="input" disabled={busy} value={selected} onChange={e=>{
      const row=items.find(i=>i.id===e.target.value);
      setSelected(e.target.value); setMessage(''); setPhoto(undefined);
      setCategory(row?.category??''); setColor(row?.color??'#2563eb');
    }}>
      <option value="">Zgjidh produktin</option>
      {items.map(i=><option key={i.id} value={i.id}>{i.name} · {i.code}</option>)}
    </select></label>
    {item?.ingredients!=null && <p className="text-sm">
      {item.ingredients ? item.ingredients+' përbërës · zbriten nga stoku kur lëshohet kuponi.' : 'Produkti është bllokuar derisa të plotësohet receta.'}
      {' '}<a className="underline" href={'/b/'+root.split('/')[2]+'/inventory/items/'+item.id}>Hap recetën</a>
    </p>}
    {item && <form key={item.id} onSubmit={async e=>{
      e.preventDefault();
      const data=new FormData(e.currentTarget);
      setBusy(true); setMessage('');
      try {
        await api(root+'/menu',{method:'POST',json:{id:item.id,category,color,photo,
          station:data.get('station'),position:Number(data.get('position')),favorite:data.has('favorite')}});
        await refresh(); setSelected(''); setPhoto(undefined); setMessage('Menyja u ruajt.');
      } catch(e) {setMessage((e as Error).message);}
      finally {setBusy(false);}
    }}>
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
        <label className="label">Kategoria<input className="input" list="menu-categories" maxLength={40} value={category} onChange={e=>{
          setCategory(e.target.value); setColor(categories.get(e.target.value.trim())??color);
        }}/></label>
        <datalist id="menu-categories">{Array.from(categories.keys()).map(c=><option key={c}>{c}</option>)}</datalist>
        <label className="label">Ngjyra e kategorisë<input className="input h-11" type="color" value={color} onChange={e=>setColor(e.target.value)}/></label>
        <label className="label">Renditja (0–9999)<input className="input" type="number" name="position" min={0} max={9999} required defaultValue={item.position??100}/></label>
        <label className="flex items-center gap-2"><input type="checkbox" name="favorite" defaultChecked={item.favorite}/> Produkt i preferuar</label>
        <label className="label">Dërgo porosinë te
          <select className="input" name="station" defaultValue={item.station??'none'}>
            <option value="none">Pa dërgim</option><option value="kitchen">Kuzhina</option><option value="bar">Banaku</option>
          </select>
        </label>
        <label className="label">Fotografia<input type="file" className="input" accept="image/png,image/jpeg,image/webp" onChange={async e=>{
          const file=e.target.files?.[0];
          if(!file) return;
          setBusy(true); setMessage('');
          try {setPhoto(await thumbnail(file));} catch {setMessage('Fotografia nuk u lexua.');}
          finally {setBusy(false);}
        }}/></label>
        <div className="flex items-center gap-2">
          <div className="w-24">{photo ? <img alt="" src={photo}/> : photo===undefined && <Photo item={item} root={root}/>}</div>
          {(photo || (photo===undefined && item.photoId)) && <button className="btn-secondary" type="button" onClick={()=>setPhoto(null)}>Hiq foton</button>}
        </div>
        <button className="btn">Ruaj në meny</button>
      </fieldset>
    </form>}
    {message && <p role="status">{message}</p>}
  </details>;
}
