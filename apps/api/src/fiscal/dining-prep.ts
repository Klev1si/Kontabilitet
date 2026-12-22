import { sql } from 'drizzle-orm';
import type { Tx } from '../db/db.service';

export type PrepLine = {itemId:string; quantity:string; name:string; note?:string};

// Called in the same transaction as the version-checked table save.
// Existing rounds keep their destination even if the menu was changed.
export async function syncPrep(tx:Tx,business:string,order:string,before:PrepLine[],after:PrepLine[]) {
  const previous=new Map(before.map(line=>[line.itemId,line]));
  const current=new Map(after.map(line=>[line.itemId,line]));
  const additions=after.flatMap(line=>{
    const qty=Number(line.quantity)-Number(previous.get(line.itemId)?.quantity??0);
    return qty>0 ? [{id:line.itemId,name:line.name,qty,note:line.note??''}] : [];
  });
  for(const old of before) {
    const line=current.get(old.itemId);
    let remove=Number(old.quantity)-Number(line?.quantity??0);
    if(remove<=0 && old.note===line?.note) continue;
    const tickets=(await tx.execute<{id:string;qty:number}>(sql`select id,qty from dining_prep
      where order_id=${order} and item_id=${old.itemId} and status in ('new','working','ready')
      order by created desc,id for update`)).rows;
    for(const ticket of tickets) {
      if(remove>=ticket.qty) {
        await tx.execute(sql`update dining_prep set status='cancelled',print_id=null,print_sent=false,version=version+1 where id=${ticket.id}`);
      } else {
        if(remove>0) {
          await tx.execute(sql`insert into dining_prep(business_id,order_id,item_id,name,qty,note,station,status)
            select business_id,order_id,item_id,name,${remove},note,station,'cancelled' from dining_prep where id=${ticket.id}`);
        }
        await tx.execute(sql`update dining_prep set qty=${ticket.qty-Math.max(0,remove)},note=${line?.note??''},
          version=version+1 where id=${ticket.id}`);
      }
      remove-=ticket.qty;
    }
  }
  if(additions.length) {
    await tx.execute(sql`insert into dining_prep(business_id,order_id,item_id,name,qty,note,station)
      select ${business},${order},l.id,l.name,l.qty,l.note,m.station
      from jsonb_to_recordset(${JSON.stringify(additions)}::jsonb) as l(id uuid,name text,qty integer,note text)
      join dining_menu m on m.item_id=l.id where m.station in ('kitchen','bar')`);
  }
}
