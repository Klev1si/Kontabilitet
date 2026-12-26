import { BadRequestException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import Decimal from 'decimal.js';
import { sql } from 'drizzle-orm';
import type { Tx } from '../db/db.service';

type Entry={item:string;layer:string;q:Decimal;v:Decimal};
type Layer={item:string;layer:string;q:string;v:string};
export const layers=sql`select f.item_id as item,f.layer,sum(f.quantity)::text as q,sum(f.amount)::text as v
 from fifo_entries f left join stock_documents d on d.id=f.document_id
 where (d.status='posted' or f.document_id is null)`;

// Like weighted average, FIFO is pooled per item for the entire business.
// Transfers do not consume a layer. Cancelling a document also excludes its allocations.
export async function costState(tx:Tx,ids:string[]){
  const keys=sql.join(ids.map(id=>sql`${id}`),sql`,`);
  const metadata=new Map<string,{fifo:boolean;serial:string|null;expiry:string|null}>();
  if(ids.length)for(const row of (await tx.execute<{id:string;fifo:boolean;serial:string|null;expiry:string|null}>(sql`
      select item_id as id,fifo,serial,expiry::text from item_tracking where item_id in (${keys})`)).rows)metadata.set(row.id,row);
  const pool=new Map<string,Entry[]>();
  for(const [id,m] of metadata)if(m.fifo)pool.set(id,[]);
  if(pool.size){
    const rows=(await tx.execute<Layer>(sql`${layers} and f.item_id in (${keys}) group by f.item_id,f.layer having sum(f.quantity)>0 order by min(f.seq)`)).rows;
    for(const l of rows)pool.get(l.item)?.push({...l,q:new Decimal(l.q),v:new Decimal(l.v)});
  }
  const entries:Entry[]=[];
  function take(item:string,quantity:Decimal){
    const queue=pool.get(item);
    if(!queue)return;
    let remaining=quantity,total=new Decimal(0);
    for(const layer of queue){
      if(!remaining.gt(0))break;
      if(layer.q.isZero())continue;
      const q=Decimal.min(remaining,layer.q);
      const v=q.eq(layer.q)?layer.v:layer.v.times(q).div(layer.q).toDecimalPlaces(2,Decimal.ROUND_HALF_UP);
      entries.push({item,layer:layer.layer,q:q.neg(),v:v.neg()});
      remaining=remaining.minus(q);total=total.plus(v);layer.q=layer.q.minus(q);layer.v=layer.v.minus(v);
    }
    if(!remaining.isZero())throw new BadRequestException('Sasi e pamjaftueshme në shtresat FIFO.');
    return total;
  }
  function add(item:string,q:Decimal,v:Decimal){
    if(!pool.has(item)||q.isZero())return;
    const entry={item,layer:randomUUID(),q,v};
    entries.push(entry);pool.get(item)!.push({...entry});
  }
  async function save(business:string,doc:string){
    if(!entries.length)return;
    const json=entries.map(e=>({...e,q:e.q.toFixed(3),v:e.v.toFixed(2)}));
    await tx.execute(sql`insert into fifo_entries(business_id,document_id,item_id,layer,quantity,amount)
      select ${business},${doc},item,layer,q,v from jsonb_to_recordset(${JSON.stringify(json)}::jsonb) as x(item uuid,layer uuid,q numeric,v numeric)`);
  }
  return {metadata,take,add,save};
}

export async function verifyTracked(tx:Tx,ids:string[]){
  if(!ids.length)return;
  const [bad]=(await tx.execute(sql`select t.item_id from item_tracking t
    cross join lateral (select coalesce(sum(quantity),0) q,coalesce(sum(value),0) v from stock_movements where item_id=t.item_id) m
    where t.item_id in (${sql.join(ids.map(id=>sql`${id}`),sql`,`)}) and
    ((t.serial is not null and m.q not in (0,1)) or (t.fifo and exists(
      select 1 from (select coalesce(sum(f.quantity),0) q,coalesce(sum(f.amount),0) v from fifo_entries f
        left join stock_documents d on d.id=f.document_id where f.item_id=t.item_id and (f.document_id is null or d.status='posted')) s
      where s.q<>m.q or s.v<>m.v))) limit 1`)).rows;
  if(bad)throw new BadRequestException('Veprimi cenon sasinë e numrit serik ose gjendjen FIFO të artikullit.');
}

type CostLine={accountId:string;itemId:string|null;landed:boolean;vatDeductible:boolean;net:string;total:string};
const cost=(l:CostLine)=>new Decimal(l.vatDeductible?l.net:l.total);
// Round cumulative shares so even a one-cent charge across many items reconciles.
export function allocatedCosts(lines:CostLine[]){
  const values=lines.map(cost);
  const charges=new Map<string,Decimal>();
  for(const l of lines)if(l.landed)charges.set(l.accountId,(charges.get(l.accountId)??new Decimal(0)).plus(cost(l)));
  for(const [account,charge] of charges){
    const indexes=lines.flatMap((l,i)=>l.itemId&&l.accountId===account?[i]:[]);
    const base=indexes.reduce((sum,i)=>sum.plus(values[i]),new Decimal(0));
    if(!base.gt(0))throw new BadRequestException('Kostoja shtesë kërkon artikuj me vlerë në të njëjtën llogari stoku.');
    let weight=new Decimal(0),used=new Decimal(0);
    for(const i of indexes){
      weight=weight.plus(values[i]);
      const target=charge.mul(weight).div(base).toDecimalPlaces(2,Decimal.ROUND_HALF_UP);
      values[i]=values[i].plus(target.minus(used));used=target;
    }
  }
  return values;
}
