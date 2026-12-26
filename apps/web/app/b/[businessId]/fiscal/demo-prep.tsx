import type { Item } from './dining-menu';

const stations={bar:'Banaku',kitchen:'Kuzhina'};
const steps=['Porosi e re','Në përgatitje','Gati','Shërbyer','Anuluar'];
const actions=['Fillo përgatitjen','Shëno gati','Shërbeje'];
export type DemoTicket={
  item:string; name:string; qty:number; note?:string; round:number;
  station:keyof typeof stations; stage:number;
};

export function destination(station?:string){
  return station==='bar'||station==='kitchen'?stations[station]:'Pa dërgim';
}

// Mirror syncPrep in the sample menu. Reduce the newest unserved quantities first.
export function prepareDemo(previous:DemoTicket[],before:{itemId:string;quantity:string}[],
  quantities:Record<string,number>,notes:Record<string,string>,menu:Map<string,Item>,round:number){
  const tickets=previous.map(t=>({...t}));
  const old=new Map(before.map(l=>[l.itemId,+l.quantity]));
  for(const id of new Set([...old.keys(),...Object.keys(quantities)])){
    const item=menu.get(id);
    if(!item || (item.station!=='bar' && item.station!=='kitchen')) continue;
    const delta=(quantities[id]??0)-(old.get(id)??0);
    let remove=Math.max(0,-delta);
    for(const ticket of [...tickets].reverse()){
      if(ticket.item!==id || ticket.stage>=3) continue;
      const count=Math.min(remove,ticket.qty);
      remove-=count;
      if(count===ticket.qty) ticket.stage=4;
      else{
        if(count) tickets.push({...ticket,qty:count,stage:4});
        ticket.qty-=count;
        ticket.note=notes[id];
      }
    }
    if(delta>0) tickets.push({item:id,name:item.name,station:item.station,qty:delta,note:notes[id],round,stage:0});
  }
  return tickets;
}

export function readyItems(tickets:DemoTicket[]){
  return tickets.filter(t=>t.stage===2).map(t=>t.qty+' × '+t.name).join(', ');
}

type DemoOrder={table:number;tickets?:DemoTicket[];mine:{note:string}|null};
export function DemoBoard({orders,advance}:{orders:DemoOrder[];advance:(table:number,index:number)=>void}){
  return <section aria-label="Ndarja e porosive" className="card space-y-3">
    <h2 className="font-semibold text-lg">Banaku dhe kuzhina · Simulim</h2>
    <p className="text-sm">Një porosi për tavolinë. Pas ruajtjes së parë dërgohen vetëm sasitë e shtuara. Provo përgatitjen veçmas në secilin ekran.</p>
    <div className="grid gap-3 md:grid-cols-2">
      {(['bar','kitchen'] as const).map(station=>{
        const groups=orders.filter(o=>o.tickets?.some(t=>t.station===station));
        return <section key={station} aria-label={'Ekrani i provës · '+stations[station]}
          className={'min-w-0 rounded-xl border border-t-4 p-3 '+(station==='bar'?'border-t-sky-500':'border-t-orange-500')}>
          <h3 className="text-lg font-semibold">{stations[station]}</h3>
          {!groups.length && <p className="py-3 text-sm">Nuk ka artikuj për këtë stacion.</p>}
          {groups.map(o=><div key={o.table} className="mt-3 border-t pt-3">
            <strong>Tavolina {o.table}</strong>
            {o.mine?.note && <p className="break-words text-sm">Porosia · {o.mine.note}</p>}
            {o.tickets?.map((t,i)=>t.station!==station?null:<div key={i} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0 break-words">
                <p className="text-xs">Dërgimi {t.round} · {steps[t.stage]}</p>
                <p className={'font-semibold '+(t.stage===4?'line-through':'')}>{t.qty} × {t.name}</p>
                {t.note && <p className="text-sm">{t.note}</p>}
              </div>
              {t.stage<3 && <button className="btn-secondary min-h-11" onClick={()=>advance(o.table,i)}>{actions[t.stage]}</button>}
            </div>)}
          </div>)}
        </section>;
      })}
    </div>
  </section>;
}
