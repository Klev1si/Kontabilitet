import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Post, Res, UseGuards } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import Decimal from 'decimal.js';
import type { Response } from 'express';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { DbService, type Tx } from '../db/db.service';
import { LedgerService } from '../ledger/ledger.service';
import { renderPdf } from '../exports/pdf';
import { fmtNumber } from '../exports/table-doc';
import { kosovoDate } from '../fiscal/fiscal.service';
import { lineAmounts, invoiceTotals } from './invoice-math';
import { InvoiceSchema, InvoicesService } from './invoices.service';
import { checkSupplyInvoice, sumReceived, type Prices, type Quantities, type SupplyLine } from './procurement-match';

const qty=z.string().regex(/^\d{1,10}(\.\d{1,3})?$/).refine(n=>Number(n)>0,'Sasia duhet të jetë pozitive.');
const note=z.string().trim().max(500).default('');
const request=z.object({note,lines:z.array(z.object({item:z.uuid(),qty})).min(1).max(200)});
const offer=z.object({supplier:z.uuid(),note,prices:z.record(z.uuid(),z.object({
  price:z.string().regex(/^\d{1,10}(\.\d{1,4})?$/),vat:z.enum(['0','8','18'])
}))});
const decision=z.discriminatedUnion('action',[
  z.object({action:z.literal('approve'),offer:z.uuid()}),
  z.object({action:z.literal('reject'),reason:z.string().trim().min(1).max(500)}),
  z.object({action:z.literal('cancel'),reason:z.string().trim().min(1).max(500)})
]);
const receipt=z.object({reference:z.string().trim().min(1).max(80),warehouse:z.uuid(),date:z.iso.date(),quantities:z.record(z.uuid(),qty)});
const bill=z.object({receipts:z.array(z.uuid()).min(1).max(500),number:z.string().trim().min(1).max(50),date:z.iso.date()});
type RequestRow={id:string;serial:number;lines:SupplyLine[];decision:string|null;chosen:string|null;note:string};
type OfferRow={id:string;request_id:string;supplier:string;supplier_name:string;prices:Prices;total:string;note:string};
type ReceiptRow={id:string;request_id:string;warehouse:string;quantities:Quantities;invoice_id:string|null;status:string|null;reference:string};
const today=()=>kosovoDate(new Date());
const admin=(c:BusinessContext)=>['firm_owner','firm_admin'].includes(c.role);
const offers=sql`select * from supply_offers`;
const receipts=sql`select g.*,g.received_on::text as date,w.name as location,i.status,i.number,i.total
  from supply_receipts g join warehouses w on w.id=g.warehouse left join invoices i on i.id=g.invoice_id where not g.voided`;
async function locked(tx:Tx,id:string,approved=false){
  const [r]=(await tx.execute<RequestRow>(sql`select * from supply_requests where id=${id} for update`)).rows;
  if(!r)throw new NotFoundException('Kërkesa nuk u gjet.');
  if(r.decision!==(approved?'approved':null))throw new ConflictException('Gjendja e kërkesës ka ndryshuar. Rifresko listën.');
  return r;
}
function amount(q:string,p:Prices[string]){
  return lineAmounts({quantity:q,unitPrice:p.price,vatRate:p.vat,discountPercent:'0'});
}
@Controller('businesses/:businessId/procurement')
@UseGuards(BusinessGuard)
@RequirePermission('inventory.manage')
export class ProcurementController {
  constructor(private db:DbService,private ledger:LedgerService,private invoices:InvoicesService){}

  @Get()
  @RequirePermission('inventory.manage','supply.request')
  list(@Ctx() c:BusinessContext){
    return this.db.inBusiness(c.userId,c.businessId,async tx=>{
      const manager=c.permissions.includes('inventory.manage');
      const items=(await tx.execute(sql`select id,code,name,unit,vat_rate as vat from items where active and kind='stock' order by name`)).rows;
      const requests=(await tx.execute<RequestRow>(sql`select r.id,r.serial,r.note,r.decision,r.lines,r.reason,r.created,r.chosen,
        u.full_name as author,a.full_name as approver,r.decided_at from supply_requests r
        left join users u on u.id=r.requester left join users a on a.id=r.decided_by
        where ${manager} or r.requester=${c.userId} order by r.serial desc`)).rows;
      const base={manager,admin:admin(c),items,requests,today:today()};
      if(!manager)return base;
      const quotes=(await tx.execute<OfferRow>(sql`${offers} order by total,created`)).rows;
      const received=(await tx.execute<ReceiptRow>(sql`${receipts} order by g.created desc`)).rows;
      const mismatch:Record<string,string[]>={};
      for(const row of received){
        if(row.invoice_id && row.status==='draft' && !mismatch[row.invoice_id]){
          const [invoice]=(await tx.execute<{partnerId:string;warehouseId:string}>(sql`select partner_id as "partnerId",warehouse_id as "warehouseId" from invoices where id=${row.invoice_id}`)).rows;
          if(!invoice)continue;
          const lines=(await tx.execute<{itemId:string;quantity:string;vatRate:string;unitPrice:string;discountPercent:string}>(sql`
            select landed,item_id as "itemId",quantity,vat_rate as "vatRate",unit_price as "unitPrice",discount_percent as "discountPercent"
            from invoice_lines where invoice_id=${row.invoice_id}`)).rows;
          mismatch[row.invoice_id]=await checkSupplyInvoice(tx,row.invoice_id,{...invoice,lines});
        }
      }
      // Posted receipts already appear in stock. Include all other approved quantities in transit.
      const pending:Record<string,Decimal>={};
      for(const r of requests.filter(r=>r.decision==='approved')){
        const posted=sumReceived(received.filter(g=>g.request_id===r.id&&g.status==='issued'));
        for(const l of r.lines)pending[l.item]=(pending[l.item]??new Decimal(0)).plus(l.qty).minus(posted[l.item]??0);
      }
      const low=(await tx.execute<{id:string;minimum:string;stock:string}>(sql`select i.id,i.min_quantity as minimum,coalesce(sum(m.quantity),0)::text as stock
        from items i left join stock_movements m on m.item_id=i.id where i.active and i.kind='stock' and i.min_quantity>0 group by i.id`)).rows;
      const suggestions=low.map(l=>({...l,pending:(pending[l.id]??0).toString(),qty:new Decimal(l.minimum).minus(l.stock).minus(pending[l.id]??0).toFixed(3)})).filter(l=>Number(l.qty)>0);
      const suppliers=(await tx.execute(sql`select id,name,nui from partners where is_supplier order by name`)).rows;
      const warehouses=(await tx.execute(sql`select id,name from warehouses where active order by is_default desc,name`)).rows;
      return {...base,quotes,received,mismatch,suggestions,suppliers,warehouses};
    });
  }

  @Post()
  @RequirePermission('inventory.manage','supply.request')
  add(@Ctx() c:BusinessContext,@Body(new ZodPipe(request)) b:z.infer<typeof request>){
    return this.db.inBusiness(c.userId,c.businessId,async tx=>{
      const items=(await tx.execute<{id:string;name:string;code:string;unit:string}>(sql`select id,name,code,unit from items
        where id in (${sql.join(b.lines.map(l=>sql`${l.item}`),sql`,`)}) and active and kind='stock'`)).rows;
      if(items.length!==b.lines.length)throw new BadRequestException('Kontrollo artikujt e përsëritur ose joaktivë.');
      const lines=b.lines.map(l=>{const {name,code,unit}=items.find(i=>i.id===l.item)!;return {...l,name,code,unit}});
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'supply:'+c.businessId},0))`);
      const [r]=(await tx.execute<{id:string;serial:number}>(sql`insert into supply_requests(business_id,requester,lines,note,serial)
        select ${c.businessId},${c.userId},${JSON.stringify(lines)}::jsonb,${b.note},coalesce(max(serial),0)+1 from supply_requests returning id,serial`)).rows;
      await this.ledger.audit(tx,c,'request','supply_request',r.id,b);
      return r;
    });
  }

  @Post(':id/offers')
  quote(@Ctx() c:BusinessContext,@Param('id',ParseUUIDPipe) id:string,@Body(new ZodPipe(offer)) b:z.infer<typeof offer>){
    return this.db.inBusiness(c.userId,c.businessId,async tx=>{
      const r=await locked(tx,id);
      if(Object.keys(b.prices).length!==r.lines.length||r.lines.some(l=>!b.prices[l.item]))throw new BadRequestException('Vendos çmimin për secilin artikull.');
      const [s]=(await tx.execute<{name:string}>(sql`select name from partners where id=${b.supplier} and is_supplier`)).rows;
      if(!s)throw new BadRequestException('Furnitori nuk u gjet.');
      const {total}=invoiceTotals(r.lines.map(l=>amount(l.qty,b.prices[l.item])));
      if(Number(total)<=0)throw new BadRequestException('Oferta duhet të ketë vlerë pozitive.');
      const [row]=(await tx.execute<OfferRow>(sql`insert into supply_offers(business_id,request_id,supplier,supplier_name,prices,total,note)
        values(${c.businessId},${id},${b.supplier},${s.name},${JSON.stringify(b.prices)}::jsonb,${total},${b.note}) returning *`)).rows;
      await this.ledger.audit(tx,c,'offer','supply_request',id,row);
      return row;
    });
  }

  @Post(':id/decision')
  decide(@Ctx() c:BusinessContext,@Param('id',ParseUUIDPipe) id:string,@Body(new ZodPipe(decision)) b:z.infer<typeof decision>){
    if(!admin(c))throw new ForbiddenException('Vetëm pronari ose administratori i zyrës miraton porositë.');
    return this.db.inBusiness(c.userId,c.businessId,async tx=>{
      await locked(tx,id,b.action==='cancel');
      if(b.action==='approve'&&!(await tx.execute(sql`select id from supply_offers where id=${b.offer} and request_id=${id}`)).rowCount)
        throw new BadRequestException('Oferta nuk i përket kërkesës.');
      if(b.action==='cancel'&&(await tx.execute(sql`select id from supply_receipts where request_id=${id} and not voided`)).rowCount)
        throw new ConflictException('Porosia ka pranime aktive.');
      const status=b.action==='approve'?'approved':b.action==='reject'?'rejected':'cancelled';
      await tx.execute(sql`update supply_requests set decision=${status},chosen=${b.action==='approve'?b.offer:null},
        decided_by=${c.userId},decided_at=now(),reason=${b.action==='approve'?null:b.reason} where id=${id}`);
      await this.ledger.audit(tx,c,b.action,'supply_request',id,b);
      return {status};
    });
  }

  @Get(':id/pdf')
  async pdf(@Ctx() c:BusinessContext,@Param('id',ParseUUIDPipe) id:string,@Res() res:Response){
    const data=await this.db.inBusiness(c.userId,c.businessId,async tx=>{
      const r=await locked(tx,id,true);
      const [o]=(await tx.execute<OfferRow>(sql`${offers} where id=${r.chosen}`)).rows;
      const [business]=(await tx.execute<{name:string;nui:string|null}>(sql`select name,nui from businesses where id=${c.businessId}`)).rows;
      const [approval]=(await tx.execute<{date:string}>(sql`select (decided_at at time zone 'Europe/Belgrade')::date::text as date from supply_requests where id=${id}`)).rows;
      return {r,o,business,approval};
    });
    const {r,o,business,approval}=data;
    const fileName='porosi-'+r.serial+'.pdf';
    const body=await renderPdf({business,title:'Porosi blerjeje nr. '+r.serial,fileName,period:approval.date,
      sections:[{title:'Furnitori · '+o.supplier_name,columns:[{header:'Kodi',width:12},{header:'Artikulli',width:26},{header:'Njësia',width:8},
        {header:'Sasia',width:10},{header:'Çmimi neto',width:14},{header:'TVSH',width:8},{header:'Gjithsej €',kind:'money',width:13}],
        rows:r.lines.map(l=>{const p=o.prices[l.item];return {cells:[l.code,l.name,l.unit,l.qty,fmtNumber(p.price,4),p.vat+'%',amount(l.qty,p).total]}}),
        notes:['Totali me TVSH · '+fmtNumber(o.total)+' €','Kjo porosi nuk është faturë.']}]});
    res.set({'Content-Type':'application/pdf','Content-Disposition':'inline; filename="'+fileName+'"','Cache-Control':'no-store'}).send(body);
  }

  @Post(':id/receive')
  receive(@Ctx() c:BusinessContext,@Param('id',ParseUUIDPipe) id:string,@Body(new ZodPipe(receipt)) b:z.infer<typeof receipt>){
    return this.db.inBusiness(c.userId,c.businessId,async tx=>{
      const r=await locked(tx,id,true);
      const rows=(await tx.execute<ReceiptRow>(sql`${receipts} and g.request_id=${id}`)).rows;
      const totals=sumReceived(rows);
      if(rows.some(g=>g.reference.toLowerCase()===b.reference.toLowerCase()))throw new ConflictException('Ky numër pranimi është përdorur.');
      if(b.date>today()||!Object.keys(b.quantities).length)throw new BadRequestException('Kontrollo datën dhe shëno të paktën një sasi.');
      if(!(await tx.execute(sql`select id from warehouses where id=${b.warehouse} and active`)).rowCount)throw new BadRequestException('Magazina nuk u gjet.');
      for(const [item,q] of Object.entries(b.quantities)){
        const line=r.lines.find(l=>l.item===item);
        if(!line||new Decimal(totals[item]??0).plus(q).gt(line.qty))throw new ConflictException('Sasia tejkalon porosinë. Kontrollo pranimet e mëparshme.');
      }
      const [g]=(await tx.execute<{id:string}>(sql`insert into supply_receipts(business_id,request_id,received_by,warehouse,reference,received_on,quantities)
        values(${c.businessId},${id},${c.userId},${b.warehouse},${b.reference},${b.date},${JSON.stringify(b.quantities)}::jsonb) returning id`)).rows;
      await this.ledger.audit(tx,c,'receive','supply_request',id,{...b,receipt:g.id});
      return g;
    });
  }

  @Post(':id/void/:receipt')
  voidReceipt(@Ctx() c:BusinessContext,@Param('id',ParseUUIDPipe) id:string,@Param('receipt',ParseUUIDPipe) rid:string){
    return this.db.inBusiness(c.userId,c.businessId,async tx=>{
      await locked(tx,id,true);
      const changed=await tx.execute(sql`update supply_receipts set voided=true where id=${rid} and request_id=${id}
        and not voided and (invoice_id is null or exists(select 1 from invoices i where i.id=invoice_id and i.status='cancelled'))`);
      if(!changed.rowCount)throw new ConflictException('Kontrollo pranimin dhe faturën e lidhur.');
      await this.ledger.audit(tx,c,'void_receipt','supply_request',id,{receipt:rid});
      return {ok:true};
    });
  }

  @Post(':id/bill')
  draft(@Ctx() c:BusinessContext,@Param('id',ParseUUIDPipe) id:string,@Body(new ZodPipe(bill)) b:z.infer<typeof bill>){
    if(!c.permissions.includes('invoices.create'))throw new ForbiddenException();
    return this.db.inBusiness(c.userId,c.businessId,async tx=>{
      const r=await locked(tx,id,true);
      const [o]=(await tx.execute<OfferRow>(sql`${offers} where id=${r.chosen}`)).rows;
      const selected=(await tx.execute<ReceiptRow>(sql`${receipts} and g.request_id=${id} and (g.invoice_id is null or i.status='cancelled')`)).rows.filter(g=>b.receipts.includes(g.id));
      if(selected.length!==b.receipts.length||selected.some(g=>g.warehouse!==selected[0].warehouse))
        throw new ConflictException('Zgjidh pranime të pafaturuara nga e njëjta porosi dhe magazinë.');
      const totals=sumReceived(selected);
      const stock=(await tx.execute<{id:string;account:string}>(sql`select id,stock_account_id as account from items where active and id in
        (${sql.join(Object.keys(totals).map(key=>sql`${key}`),sql`,`)})`)).rows;
      if(stock.length!==Object.keys(totals).length)throw new BadRequestException('Një artikull nuk është aktiv.');
      const input=InvoiceSchema.safeParse({kind:'purchase',partnerId:o.supplier,issueDate:b.date,number:b.number,warehouseId:selected[0].warehouse,
        notes:'Porosia '+r.serial+' · Pranimet '+selected.map(g=>g.reference).join(', '),
        lines:r.lines.filter(l=>totals[l.item]).map(l=>({description:l.name,unit:l.unit,itemId:l.item,quantity:totals[l.item],
          unitPrice:o.prices[l.item].price,vatRate:o.prices[l.item].vat,accountId:stock.find(i=>i.id===l.item)!.account}))});
      if(!input.success)throw new BadRequestException('Kontrollo numrin, datën dhe numrin e pranimeve.');
      const inv=await this.invoices.createTx(tx,c,input.data);
      await tx.execute(sql`update supply_receipts set invoice_id=${inv.id} where request_id=${id} and id in
        (${sql.join(b.receipts.map(key=>sql`${key}`),sql`,`)})`);
      await this.ledger.audit(tx,c,'purchase_draft','supply_request',id,{...b,invoice:inv.id});
      return {invoice:inv.id};
    });
  }

  @Get('history/:item')
  history(@Ctx() c:BusinessContext,@Param('item',ParseUUIDPipe) item:string){
    return this.db.inBusiness(c.userId,c.businessId,async tx=>(await tx.execute(sql`
      select i.id,i.number,i.issue_date::text as date,p.name,p.id as supplier,l.quantity,l.unit_price as price,
        l.discount_percent as discount,l.vat_rate as vat,round(l.unit_price*(1-l.discount_percent/100),4) as net
      from invoices i join invoice_lines l on i.id=l.invoice_id join partners p on p.id=i.partner_id
      where i.kind='purchase' and i.status='issued' and l.item_id=${item} order by i.issue_date desc,i.issued_at desc,l.line_no`)).rows);
  }
}
