import { BadRequestException,Body,Controller,ForbiddenException,Get,Post,Query,UseGuards } from '@nestjs/common';
import Decimal from 'decimal.js';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { branchMargins } from '../analytics/finance';
import { CashService } from '../cash/cash.service';
import { ZodPipe } from '../common/zod.pipe';
import { DbService,type Tx } from '../db/db.service';
import { warehouses } from '../db/schema';
import { InventoryService } from '../inventory/inventory.service';
import { LedgerService } from '../ledger/ledger.service';
import { BusinessGuard,Ctx,RequirePermission,type BusinessContext } from './business-access';

const id=z.uuid();
const label={name:z.string().trim().min(2).max(60),address:z.string().trim().max(180).default('')};
const filters=z.object({from:z.iso.date(),to:z.iso.date(),branch:id.optional()}).refine(q=>q.from<=q.to,'Kontrollo periudhën');
const action=z.discriminatedUnion('action',[
  z.object({action:z.literal('create'),...label,number:z.coerce.number().int().min(1).max(999999),warehouse:id.nullish(),register:id.nullish()}),
  z.object({action:z.literal('rename'),...label,branch:id}),
  z.object({action:z.enum(['manager','employee']),person:id,branch:id.nullable()}),
  z.object({action:z.literal('price'),branch:id,item:id,price:z.string().regex(/^\d{1,10}(\.\d{1,4})?$/).refine(v=>Number(v)>0).nullable()}),
]);
function check(ok:unknown,message:string):asserts ok{
  if(!ok)throw new BadRequestException(message);
}
type Branch={id:string;number:number;name:string;warehouse:string;register:string;balance:string};
async function visible(tx:Tx,c:BusinessContext,to:string){
  const central=c.permissions.includes('branches.manage');
  return (await tx.execute<Branch>(sql`select b.id,b.name,b.address,b.number,w.id warehouse,w.name warehouse_name,
    r.id register,r.name register_name,coalesce((select sum(l.debit-l.credit) from journal_lines l
      join journal_entries e on e.id=l.entry_id where e.status='posted' and e.date<=${to} and l.account_id=r.ledger_account_id),0)::text balance
    from business_branches b join warehouses w on w.id=b.warehouse_id join cash_registers r on r.id=b.register_id
    where b.business_id=${c.businessId} and ${central?sql`true`:sql`exists(select 1 from branch_managers bm
      join business_members m using(business_id,user_id) where bm.branch=b.id and bm.user_id=${c.userId} and m.role_key='branch_manager')`}
    order by b.number`)).rows;
}

@Controller('businesses/:businessId/branches')
@UseGuards(BusinessGuard)
@RequirePermission('branches.manage','branches.local')
export class BranchesController {
  constructor(private db:DbService,private cash:CashService,private stock:InventoryService,private ledger:LedgerService){}

  @Get()
  read(@Ctx() c:BusinessContext,@Query(new ZodPipe(filters)) q:z.infer<typeof filters>){
    return this.db.inBusiness(c.userId,c.businessId,async tx=>{
      const central=c.permissions.includes('branches.manage');
      const branches=await visible(tx,c,q.to);
      const selected=q.branch?branches.find(x=>x.id===q.branch):branches[0];
      if(q.branch&&!selected)throw new ForbiddenException();
      const available=central?{
        warehouses:(await tx.execute(sql`select id,name from warehouses w where active and not exists
          (select 1 from business_branches b where b.warehouse_id=w.id) order by name`)).rows,
        registers:(await tx.execute(sql`select id,name from cash_registers r where not exists
          (select 1 from business_branches b where b.register_id=r.id) order by name`)).rows,
        managers:(await tx.execute(sql`select u.id,u.full_name as name,u.email,bm.branch from business_members m
          join users u on u.id=m.user_id left join branch_managers bm using(business_id,user_id)
          where m.business_id=${c.businessId} and m.role_key='branch_manager' order by u.full_name`)).rows
      }:null;
      if(!selected)return {central,available,branches};
      const sales=await branchMargins(tx,q.from,q.to,central?undefined:selected.number);
      const report=branches.map(b=>{
        const s=sales.find(x=>x.id===String(b.number));
        return {...b,count:s?.count??0,revenue:s?.revenue??'0',cost:s?.cost??'0',margin:s?.margin??'0'};
      });
      const total=(field:'revenue'|'cost'|'margin'|'balance')=>report.reduce((n,r)=>n.plus(r[field]),new Decimal(0)).toFixed(2);
      const staff=(await tx.execute(sql`select e.id,concat(e.first_name,' ',e.last_name) as name,e.position,s.branch
        from employees e left join branch_staff s on s.employee_id=e.id
        where (${central} or s.branch=${selected.id}) and e.start_date<=${q.to} and (e.end_date is null or e.end_date>=${q.from})
        order by e.last_name,e.first_name`)).rows;
      const devices=(await tx.execute(sql`select name,pos_id,environment from fiscal_devices where active and branch_id=${selected.number}
        and cash_register_id=${selected.register} order by environment,pos_id`)).rows;
      const items=(await tx.execute(sql`select i.id,i.code,i.name,i.unit,i.kind,i.sale_price base,p.price,
        coalesce(s.qty,0)::text quantity from items i left join branch_prices p on p.item_id=i.id and p.branch=${selected.id}
        left join (select item_id,sum(quantity) qty from stock_movements where warehouse_id=${selected.warehouse}
          and date<=${q.to} group by item_id) s on s.item_id=i.id where i.active or s.qty<>0 order by i.code`)).rows;
      const transfers=(await tx.execute(sql`select number,date::text,status,warehouse_id=${selected.warehouse} outgoing
        from stock_documents where kind='transfer' and (warehouse_id=${selected.warehouse} or to_warehouse_id=${selected.warehouse})
          and date between ${q.from} and ${q.to} order by date desc,number desc`)).rows;
      return {central,available,branches:report,selected:selected.id,staff,devices,items,transfers,
        totals:{revenue:total('revenue'),margin:total('margin'),cost:total('cost'),balance:total('balance')}};
    });
  }

  @Post()
  change(@Ctx() c:BusinessContext,@Body(new ZodPipe(action)) a:z.infer<typeof action>){
    if(a.action!=='price'&&!c.permissions.includes('branches.manage'))throw new ForbiddenException();
    return this.db.inBusiness(c.userId,c.businessId,async tx=>{
      const b=c.businessId;
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('branches:' || ${b}))`);
      let branch=a.action==='create'?null:a.branch;
      if(branch&&!(await visible(tx,c,'9999-12-31')).some(x=>x.id===branch))throw new ForbiddenException();
      if(a.action==='create'){
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext('stock:' || ${b}))`);
        const name=`${a.number} · ${a.name}`;
        let warehouse=a.warehouse;
        if(warehouse){
          check((await tx.execute(sql`select 1 from warehouses where id=${warehouse} and active for update`)).rowCount,'Magazina mungon ose nuk është aktive');
        }else{
          await this.stock.defaultWarehouse(tx,c);
          const [w]=await tx.insert(warehouses).values({businessId:b,name}).onConflictDoNothing().returning({id:warehouses.id});
          check(w,'Emri i magazinës ekziston. Zgjidhe nga lista');
          warehouse=w.id;
        }
        const register=a.register??(await this.cash.createRegisterTx(tx,c,{name})).id;
        check((await tx.execute(sql`select 1 from cash_registers where id=${register}`)).rowCount,'Arka nuk u gjet');
        check(!(await tx.execute(sql`select 1 from fiscal_devices d left join pos_warehouses p on p.device_id=d.id
          where d.active and ((d.branch_id=${a.number} and (d.cash_register_id<>${register} or p.warehouse_id<>${warehouse}))
            or (d.branch_id<>${a.number} and (d.cash_register_id=${register} or p.warehouse_id=${warehouse})))`)).rowCount,
          'Kontrollo numrin e degës, arkën dhe magazinën e POS-it ekzistues');
        const [row]=(await tx.execute<{id:string}>(sql`insert into business_branches(business_id,number,name,address,warehouse_id,register_id)
          values(${b},${a.number},${a.name},${a.address},${warehouse},${register}) on conflict do nothing returning id`)).rows;
        check(row,'Numri, arka ose magazina është përdorur për një degë tjetër');
        branch=row.id;
      }else if(a.action==='rename'){
        await tx.execute(sql`update business_branches set name=${a.name},address=${a.address} where id=${branch}`);
      }else if(a.action==='manager'){
        check((await tx.execute(sql`select 1 from business_members where business_id=${b} and user_id=${a.person}
          and role_key='branch_manager' for update`)).rowCount,'Zgjidh një anëtar me rolin Menaxher dege');
        if(branch)await tx.execute(sql`insert into branch_managers(business_id,user_id,branch) values(${b},${a.person},${branch})
          on conflict(business_id,user_id) do update set branch=excluded.branch`);
        else await tx.execute(sql`delete from branch_managers where user_id=${a.person}`);
      }else if(a.action==='employee'){
        check((await tx.execute(sql`select 1 from employees where id=${a.person}`)).rowCount,'Punonjësi nuk u gjet');
        if(branch)await tx.execute(sql`insert into branch_staff(business_id,employee_id,branch) values(${b},${a.person},${branch})
          on conflict(employee_id) do update set branch=excluded.branch`);
        else await tx.execute(sql`delete from branch_staff where employee_id=${a.person}`);
      }else if(a.action==='price'){
        check((await tx.execute(sql`select 1 from items where id=${a.item} and active`)).rowCount,'Artikulli nuk është aktiv');
        if(a.price)await tx.execute(sql`insert into branch_prices(business_id,branch,item_id,price) values(${b},${branch},${a.item},${a.price})
          on conflict(branch,item_id) do update set price=excluded.price`);
        else await tx.execute(sql`delete from branch_prices where branch=${branch} and item_id=${a.item}`);
      }
      await this.ledger.audit(tx,c,a.action,'business_branch',branch??b,a);
      return {id:branch};
    });
  }
}
