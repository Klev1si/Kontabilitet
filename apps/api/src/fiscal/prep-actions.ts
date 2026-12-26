import { ConflictException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import type { Tx } from '../db/db.service';
import type { LedgerService } from '../ledger/ledger.service';

export const ticketVersion = z.object({id:z.uuid(),revision:z.number().int().positive()});
export const printTicket = z.discriminatedUnion('action',[
  z.object({action:z.literal('claim'),...ticketVersion.shape,orderRevision:z.number().int().positive(),previous:z.uuid().nullable()}),
  z.object({action:z.literal('sent'),id:z.uuid(),printId:z.uuid()}),
]);

// Only the server-resolved role selects the station, including print acknowledgements.
function station(ctx:BusinessContext){
  if(ctx.role==='dining_bar') return 'bar';
  if(ctx.role==='dining_kitchen') return 'kitchen';
  return null;
}

export async function readPrep(tx:Tx,ctx:BusinessContext){
  return (await tx.execute(sql`
      select p.id,p.print_id as "printId",p.print_sent as "printSent",o.revision as "orderRevision",
        s.environment,p.station,p.name,p.qty,p.status,p.version,p.note,p.created,o.table_no as "table",
        o.note as "orderNote",u.full_name as waiter,o.coupon_id is not null as paid
      from dining_prep p join dining_orders o on o.id=p.order_id
      join dining_shifts s on s.id=o.shift_id join users u on u.id=s.waiter
      where p.station=coalesce(${station(ctx)},p.station) and p.status not in ('served','dismissed') order by p.created,p.id`)).rows;
}

export async function printPrep(tx:Tx,ctx:BusinessContext,ledger:LedgerService,input:z.infer<typeof printTicket>){
      const [row]=(await tx.execute(input.action==='claim'
        ? sql`update dining_prep p set print_id=gen_random_uuid(),print_sent=false
            from dining_orders o where o.id=p.order_id and o.revision=${input.orderRevision}
            and p.station=coalesce(${station(ctx)},p.station) and p.id=${input.id} and p.version=${input.revision} and p.status not in ('served','dismissed')
            and p.print_id is not distinct from ${input.previous}::uuid returning p.print_id as "printId"`
        : sql`update dining_prep set print_sent=true where station=coalesce(${station(ctx)},station) and id=${input.id} and print_id=${input.printId}
            and not print_sent returning print_id as "printId"`)).rows;
      if(!row) throw new ConflictException('Porosia ose printimi ndryshoi. Kontrollo gjendjen para riprovimit.');
      await ledger.audit(tx,ctx,input.action==='sent'?'print_sent':'print_claim','dining_prep',input.id,row);
      return row;
}

export async function advancePrep(tx:Tx,ctx:BusinessContext,ledger:LedgerService,input:z.infer<typeof ticketVersion>){
      const [row]=(await tx.execute(sql`update dining_prep set version=version+1,status=case status
        when 'new' then 'working' when 'working' then 'ready' when 'ready' then 'served' when 'cancelled' then 'dismissed' end
        where station=coalesce(${station(ctx)},station) and id=${input.id} and version=${input.revision} and status not in ('served','dismissed') returning status`)).rows;
      if(!row) throw new ConflictException('Porosia ka ndryshuar. Kontrollo gjendjen e re.');
      await ledger.audit(tx,ctx,'advance','dining_prep',input.id,row);
      return row;
}
