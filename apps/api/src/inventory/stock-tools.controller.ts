import { Body, Controller, Get, Post, Param, ParseUUIDPipe, UseGuards, BadRequestException, ConflictException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { BusinessGuard,Ctx,RequirePermission,type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { DbService,type Tx } from '../db/db.service';
import { items } from '../db/schema';
import { LedgerService } from '../ledger/ledger.service';
import { kosovoDate } from '../fiscal/fiscal.service';
import { layers } from './stock-cost';

const text=z.string().trim().max(60).nullish().transform(v=>v||null);
const variant=z.object({
  code:z.string().trim().min(1).max(40),barcode:z.string().trim().max(40).nullish().transform(v=>v||null),
  lot:text,serial:text,size:text,color:text,model:text,expiry:z.iso.date().nullish(),
}).refine(v=>!!(v.lot||v.serial||v.color||v.size||v.model||v.expiry),'Shëno një veçori dalluese.');
const unit=z.object({label:z.string().trim().min(1).max(20),factor:z.string().regex(/^\d{1,9}(\.\d{1,3})?$/).refine(v=>Number(v)>0),
  barcode:z.string().trim().regex(/^[0-9A-Za-z._-]{1,40}$/)});
const destination=z.object({warehouse:z.uuid().nullable()});

async function stockItem(tx:Tx,c:BusinessContext,id:string){
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('stock:' || ${c.businessId}))`);
  const [item]=(await tx.execute<{id:string;name:string;unit:string;vat:string;price:string;stock:string;revenue:string}>(sql`
    select id,name,unit,vat_rate as vat,sale_price as price,stock_account_id as stock,revenue_account_id as revenue
    from items where id=${id} and active and kind='stock' for update`)).rows;
  if(!item)throw new BadRequestException('Zgjidh një artikull aktiv stoku.');
  return item;
}

@Controller('businesses/:businessId/inventory/tools')
@UseGuards(BusinessGuard)
@RequirePermission('inventory.manage')
export class StockToolsController{
  constructor(private db:DbService,private ledger:LedgerService){}

  @Get()
  @RequirePermission('inventory.read')
  list(@Ctx() c:BusinessContext){
    return this.db.inBusiness(c.userId,c.businessId,async tx=>{
      const tracked=(await tx.execute(sql`select t.item_id as id,t.parent_id as parent,t.lot,t.serial,t.expiry::text as expiry,t.color,t.model,
        t.size_label as size,t.fifo,t.expiry-${kosovoDate(new Date())}::date as days from item_tracking t order by t.expiry nulls last`)).rows;
      const costs=(await tx.execute(sql`${layers} group by f.item_id,f.layer having sum(f.quantity)>0 order by min(f.seq)`)).rows;
      const devices=c.permissions.includes('fiscal.manage')?(await tx.execute(sql`select d.id,d.name,d.environment,d.pos_id as pos,
        d.branch_id as branch,coalesce(b.warehouse_id,p.warehouse_id) as warehouse from fiscal_devices d left join business_branches b on b.number=d.branch_id left join pos_warehouses p on p.device_id=d.id where d.active order by d.name`)).rows:[];
      const damage=(await tx.execute(sql`select d.id,d.number,d.date::text as date,d.status,w.name as warehouse,x.reason,
        (select -sum(m.value) from stock_movements m where m.document_id=d.id and not m.reversal) as cost
        from stock_damage x join stock_documents d on d.id=x.document_id join warehouses w on w.id=d.warehouse_id order by d.created_at desc`)).rows;
      return {tracked,costs,devices,damage,today:kosovoDate(new Date())};
    });
  }

  @Post(':id/variant')
  variant(@Ctx() c:BusinessContext,@Param('id',ParseUUIDPipe) id:string,@Body(new ZodPipe(variant)) b:z.infer<typeof variant>){
    return this.db.inBusiness(c.userId,c.businessId,async tx=>{
      const p=await stockItem(tx,c,id);
      const [parent]=(await tx.execute<{parent_id:string|null;fifo:boolean}>(sql`select parent_id,fifo from item_tracking where item_id=${id}`)).rows;
      if(parent?.parent_id)throw new BadRequestException('Krijo variantin nga artikulli bazë.');
      if((await tx.execute(sql`select 1 from items where code=${b.code} or barcode=${b.barcode} union all
        select 1 from item_tracking where lower(serial)=lower(${b.serial})`)).rowCount)throw new ConflictException('Kodi, barkodi ose numri serik ekziston.');
      const name=[p.name,b.model,b.color,b.size,b.lot&&'LOT '+b.lot,b.serial&&'SN '+b.serial,b.expiry].filter(Boolean).join(' · ');
      if(name.length>200)throw new BadRequestException('Shkurto emrin ose veçoritë në 200 shenja.');
      const [v]=await tx.insert(items).values({businessId:c.businessId,name,unit:p.unit,vatRate:p.vat,salePrice:p.price,
        stockAccountId:p.stock,revenueAccountId:p.revenue,code:b.code,barcode:b.barcode}).returning({id:items.id});
      await tx.execute(sql`insert into item_tracking(business_id,item_id,parent_id,lot,serial,expiry,size_label,color,model,fifo)
        values(${c.businessId},${v.id},${id},${b.lot},${b.serial},${b.expiry??null},${b.size},${b.color},${b.model},${parent?.fifo??false})`);
      await this.ledger.audit(tx,c,'variant','item',v.id,{...b,parent:id});
      return v;
    });
  }

  @Post(':id/unit')
  unit(@Ctx() c:BusinessContext,@Param('id',ParseUUIDPipe) id:string,@Body(new ZodPipe(unit)) b:z.infer<typeof unit>){
    return this.db.inBusiness(c.userId,c.businessId,async tx=>{
      const p=await stockItem(tx,c,id);
      if(b.label.toLowerCase()===p.unit.toLowerCase()||(await tx.execute(sql`select 1 from stock_units
        where lower(barcode)=lower(${b.barcode}) or (item_id=${id} and lower(label)=lower(${b.label}))
        union all select 1 from items where lower(${b.barcode}) in (lower(code),lower(barcode))
        union all select 1 from item_tracking where item_id=${id} and serial is not null`)).rowCount)
        throw new BadRequestException('Kontrollo njësinë, barkodin ose numrin serik. Artikulli me seri shitet veçmas.');
      const [row]=(await tx.execute<{id:string}>(sql`insert into stock_units(business_id,item_id,label,factor,barcode)
        values(${c.businessId},${id},${b.label},${b.factor},${b.barcode}) returning id`)).rows;
      await this.ledger.audit(tx,c,'unit','item',id,b);
      return row;
    });
  }

  @Post(':id/remove-unit')
  remove(@Ctx() c:BusinessContext,@Param('id',ParseUUIDPipe) id:string){
    return this.db.inBusiness(c.userId,c.businessId,async tx=>{
      const [u]=(await tx.execute<{item_id:string}>(sql`delete from stock_units where id=${id} returning *`)).rows;
      if(!u)throw new BadRequestException('Njësia nuk u gjet.');
      await this.ledger.audit(tx,c,'remove_unit','item',u.item_id,u);
      return {ok:true};
    });
  }

  @Post(':id/fifo')
  fifo(@Ctx() c:BusinessContext,@Param('id',ParseUUIDPipe) id:string){
    return this.db.inBusiness(c.userId,c.businessId,async tx=>{
      await stockItem(tx,c,id);
      const changed=await tx.execute(sql`insert into item_tracking(business_id,item_id,fifo) values(${c.businessId},${id},true)
        on conflict(item_id) do update set fifo=true where not item_tracking.fifo returning item_id`);
      if(!changed.rowCount)throw new ConflictException('FIFO është aktiv.');
      await tx.execute(sql`insert into fifo_entries(business_id,item_id,layer,quantity,amount)
        select ${c.businessId},${id},gen_random_uuid(),sum(quantity),sum(value) from stock_movements where item_id=${id} having sum(quantity)>0`);
      await this.ledger.audit(tx,c,'fifo','item',id);
      return {ok:true};
    });
  }

  @Post(':id/warehouse')
  @RequirePermission('fiscal.manage')
  warehouse(@Ctx() c:BusinessContext,@Param('id',ParseUUIDPipe) id:string,@Body(new ZodPipe(destination)) b:z.infer<typeof destination>){
    return this.db.inBusiness(c.userId,c.businessId,async tx=>{
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('branches:' || ${c.businessId}))`);
      if((await tx.execute(sql`select 1 from fiscal_devices d join business_branches x
        on (x.number=d.branch_id or x.warehouse_id=${b.warehouse}) where d.id=${id}
        and (x.number<>d.branch_id or x.warehouse_id is distinct from ${b.warehouse}::uuid)`)).rowCount)
        throw new BadRequestException('POS-i duhet të përdorë magazinën e degës së vet');
      if(!(await tx.execute(sql`select id from fiscal_devices where id=${id} and active`)).rowCount)throw new BadRequestException('Pajisja nuk u gjet.');
      if(b.warehouse){
        if(!(await tx.execute(sql`select id from warehouses where id=${b.warehouse} and active`)).rowCount)throw new BadRequestException('Magazina nuk u gjet.');
        await tx.execute(sql`insert into pos_warehouses(business_id,device_id,warehouse_id) values(${c.businessId},${id},${b.warehouse})
          on conflict(device_id) do update set warehouse_id=excluded.warehouse_id`);
      }else await tx.execute(sql`delete from pos_warehouses where device_id=${id}`);
      await this.ledger.audit(tx,c,'warehouse','fiscal_device',id,b);
      return {ok:true};
    });
  }
}
