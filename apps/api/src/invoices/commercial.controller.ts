import { BadRequestException, Body, ConflictException, Controller, Get, Injectable, Logger, NotFoundException, Param, ParseUUIDPipe, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, resolveAccess, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { DbService, type Tx } from '../db/db.service';
import { LedgerService } from '../ledger/ledger.service';
import { kosovoDate } from '../fiscal/fiscal.service';
import { RemindersService } from '../reminders/reminders.service';
import { Mailer } from '../reminders/mailer';
import { renderPdf } from '../exports/pdf';
import { dmy, fmtNumber } from '../exports/table-doc';
import { invoiceTotals, lineAmounts } from './invoice-math';
import { InvoiceSchema, InvoicesService, type InvoiceInput } from './invoices.service';

const labels={quote:'Ofertë',proforma:'Profaturë',order:'Porosi',delivery:'Fletëdërgesë',monthly:'Faturim mujor',yearly:'Faturim vjetor'};
const kinds=z.enum(['quote','proforma','order','delivery','monthly','yearly']);
type Kind=keyof typeof labels;
const next:Record<Kind,string[]>={quote:['proforma','order','delivery','invoice'],proforma:['order','delivery','invoice'],order:['delivery','invoice'],delivery:['invoice'],monthly:[],yearly:[]};
const create=z.object({kind:kinds,payload:InvoiceSchema});
const change=z.object({target:z.enum([...kinds.options,'invoice','cancel']),date:z.iso.date().optional()});
const send=z.object({to:z.email().max(200)});
const term=z.union([z.object({limit:z.string().regex(/^\d{1,14}(\.\d{1,2})?$/).nullable()}),
  z.object({item:z.uuid(),price:z.string().regex(/^\d{1,14}(\.\d{1,4})?$/).nullable()})]);
type Doc={id:string;kind:Kind;serial:number;payload:InvoiceInput;customer:{name:string;nui:string|null;address:string|null;email:string|null};
  cancelled:boolean;successor:string|null;invoice_id:string|null;next_date:string|null;creator:string};
const today=()=>kosovoDate(new Date());
const listSql=sql`select d.*,d.next_date::text as due,n.id as successor,s.kind as parent_kind,s.serial as parent_serial,
  i.number as invoice_number,i.status as invoice_status from sales_documents d
  left join sales_documents n on n.source_id=d.id and not n.cancelled
  left join sales_documents s on s.id=d.source_id left join invoices i on i.id=d.invoice_id`;

async function document(tx:Tx,id:string){
  const [d]=(await tx.execute<Doc>(sql`${listSql} where d.id=${id} for update of d`)).rows;
  if(!d) throw new NotFoundException('Dokumenti nuk u gjet.');
  return d;
}
function dated(input:InvoiceInput,date:string,repeat=false):InvoiceInput{
  const days=input.dueDate ? (Date.parse(input.dueDate)-Date.parse(input.issueDate))/86400000 : 0;
  return {...input,issueDate:date,dueDate:input.dueDate ?
    (repeat ? new Date(Date.parse(date)+days*86400000).toISOString().slice(0,10) : input.dueDate>=date?input.dueDate:null) : null};
}

@Controller('businesses/:businessId/commercial')
@UseGuards(BusinessGuard)
@RequirePermission('invoices.read')
export class CommercialController {
  constructor(private db:DbService,private invoices:InvoicesService,private ledger:LedgerService,private mail:Mailer,private reminders:RemindersService){}
  @Get()
  list(@Ctx() c:BusinessContext){
    return this.db.inBusiness(c.userId,c.businessId,async tx=>({
      documents:(await tx.execute(sql`${listSql} order by d.created desc`)).rows,
      runs:(await tx.execute(sql`select r.schedule,r.issued_for::text as period,r.invoice_id,i.number,i.status
        from sales_runs r left join invoices i on i.id=r.invoice_id order by issued_for desc`)).rows,
      today:today()
    }));
  }

  private async store(tx:Tx,c:BusinessContext,kind:Kind,payload:InvoiceInput,source?:string){
    if(payload.kind!=='sales'||payload.number) throw new BadRequestException('Përdor shitje pa numër fature.');
    const repeat=kind==='monthly'||kind==='yearly';
    if(repeat && payload.issueDate<today()) throw new BadRequestException('Zgjidh datën e sotme ose të ardhshme për faturimin e parë.');
    const [customer]=(await tx.execute(sql`select name,nui,address,email from partners where id=${payload.partnerId} and is_customer`)).rows;
    if(!customer) throw new BadRequestException('Zgjidh një klient.');
    const {totals}=await this.invoices.prepare(tx,c,payload);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${c.businessId+kind},0))`);
    const [row]=(await tx.execute<{id:string}>(sql`insert into sales_documents
      (business_id,creator,kind,serial,source_id,payload,customer,total,next_date)
      select ${c.businessId},${c.userId},${kind},coalesce(max(serial),0)+1,${source??null},
        ${JSON.stringify(payload)}::jsonb,${JSON.stringify(customer)}::jsonb,${totals.total},${repeat?payload.issueDate:null}
      from sales_documents where kind=${kind} returning id`)).rows;
    await this.ledger.audit(tx,c,'create','sales_document',row.id,{kind,source,total:totals.total});
    return row;
  }
  @Post()
  @RequirePermission('invoices.create')
  add(@Ctx() c:BusinessContext,@Body(new ZodPipe(create)) b:z.infer<typeof create>){
    return this.db.inBusiness(c.userId,c.businessId,tx=>this.store(tx,c,b.kind,b.payload));
  }

  @Post(':id/change')
  @RequirePermission('invoices.create')
  change(@Ctx() c:BusinessContext,@Param('id',ParseUUIDPipe) id:string,@Body(new ZodPipe(change)) b:z.infer<typeof change>){
    return this.db.inBusiness(c.userId,c.businessId,async tx=>{
      await tx.execute(sql`select id from sales_documents where id=${id} for update`);
      const d=await document(tx,id);
      if(d.cancelled||d.successor||d.invoice_id) throw new ConflictException('Dokumenti është anuluar ose konvertuar.');
      if(b.target==='cancel'){
        await tx.execute(sql`update sales_documents set cancelled=true,next_date=null where id=${id}`);
        await this.ledger.audit(tx,c,'cancel','sales_document',id);
        return {id};
      }
      if(!next[d.kind].includes(b.target)) throw new BadRequestException('Konvertimi nuk lejohet.');
      const date=b.date??today();
      if(date<d.payload.issueDate) throw new BadRequestException('Data është para dokumentit burimor.');
      const input=dated(d.payload,date);
      if(d.kind==='quote') input.dueDate=null;
      if(b.target!=='invoice') return this.store(tx,c,b.target,input,id);
      const inv=await this.invoices.createTx(tx,c,input);
      await tx.execute(sql`update sales_documents set invoice_id=${inv.id} where id=${id}`);
      await this.ledger.audit(tx,c,'convert','sales_document',id,{invoice:inv.id});
      return {invoice:inv.id};
    });
  }

  private async pdf(c:BusinessContext,id:string){
    const {d,business,ibans}=await this.db.inBusiness(c.userId,c.businessId,async tx=>({
      d:await document(tx,id),
      ibans:(await this.reminders.sender(tx,c.businessId)).ibans,
      business:(await tx.execute<{name:string;nui:string|null}>(sql`select name,nui from businesses where id=${c.businessId}`)).rows[0]
    }));
    if(d.cancelled || !next[d.kind].length) throw new BadRequestException('Dokumenti nuk është aktiv.');
    const p=d.payload, lines=p.lines.map(l=>({...l,...lineAmounts(l)})), totals=invoiceTotals(lines);
    const title=labels[d.kind]+' nr. '+d.serial, fileName=d.kind+'-'+d.serial+'.pdf';
    const body=await renderPdf({business,title,fileName,period:dmy(p.issueDate)+(p.dueDate?' · Afati '+dmy(p.dueDate):''),
      sections:[{title:[d.customer.name,d.customer.nui,d.customer.address].filter(Boolean).join(' · '),
        columns:[{header:'Përshkrimi',width:32},{header:'Njësia',width:7},{header:'Sasia',width:9},{header:'Çmimi neto',width:13},
          {header:'Zbritja',width:9},{header:'TVSH',width:7},{header:'Gjithsej €',kind:'money',width:13}],
        rows:lines.map(l=>({cells:[l.description,l.unit,l.quantity,fmtNumber(l.unitPrice,4),l.discountPercent+'%',l.vatRate+'%',l.total]})),
        notes:['Neto '+fmtNumber(totals.subtotal)+' € · TVSH '+fmtNumber(totals.vatTotal)+' € · Gjithsej '+fmtNumber(totals.total)+' €',
          'Ky dokument nuk është faturë tatimore.',...(p.notes?[p.notes]:[]),
          ...(d.kind==='proforma'?ibans.map(i=>i.bank+' · IBAN '+i.iban):[]),
          ...(d.kind==='delivery'?['Dorëzoi ___________________     Pranoi ___________________']:[])]}]});
    return {body,fileName,title,business};
  }
  @Get(':id/pdf')
  async download(@Ctx() c:BusinessContext,@Param('id',ParseUUIDPipe) id:string,@Res() res:Response){
    const pdf=await this.pdf(c,id);
    res.set({'Content-Type':'application/pdf','Content-Disposition':'inline; filename="'+pdf.fileName+'"','Cache-Control':'no-store'}).send(pdf.body);
  }
  @Post(':id/email')
  @RequirePermission('invoices.issue')
  async email(@Ctx() c:BusinessContext,@Param('id',ParseUUIDPipe) id:string,@Body(new ZodPipe(send)) b:z.infer<typeof send>){
    const pdf=await this.pdf(c,id);
    const text='Përshëndetje, dokumentin e gjeni të bashkëngjitur.';
    const {status}=await this.mail.send({to:b.to,subject:pdf.title,fromName:pdf.business.name,text,html:'<p>'+text+'</p>',
      attachments:[{filename:pdf.fileName,content:pdf.body,contentType:'application/pdf'}]});
    await this.db.inBusiness(c.userId,c.businessId,tx=>this.ledger.audit(tx,c,'email','sales_document',id,{to:b.to,status}));
    return {status};
  }

  @Get('terms/:partner')
  terms(@Ctx() c:BusinessContext,@Param('partner',ParseUUIDPipe) partner:string){
    return this.db.inBusiness(c.userId,c.businessId,async tx=>{
      const [data]=(await tx.execute(sql`select c.discount as "personalDiscount",t.credit_limit as "limit",coalesce(t.prices,'{}'::jsonb) as prices,
        coalesce((select sum(i.total-coalesce((select sum(p.amount) from invoice_payments p where p.invoice_id=i.id),0))
        from invoices i where i.partner_id=a.id and i.kind='sales' and i.status='issued'),0)::text as debt
        from partners a left join sales_terms t on t.partner_id=a.id left join crm_profiles c on c.partner=a.id where a.id=${partner}`)).rows;
      if(!data) throw new NotFoundException('Klienti nuk u gjet.');
      return data;
    });
  }

  @Post('terms/:partner')
  @RequirePermission('partners.manage')
  updateTerms(@Ctx() c:BusinessContext,@Param('partner',ParseUUIDPipe) partner:string,@Body(new ZodPipe(term)) b:z.infer<typeof term>){
    return this.db.inBusiness(c.userId,c.businessId,async tx=>{
      const client=await tx.execute(sql`select id from partners where id=${partner} and is_customer`);
      if(!client.rowCount) throw new BadRequestException('Zgjidh një klient.');
      await tx.execute(sql`insert into sales_terms(business_id,partner_id) values(${c.businessId},${partner}) on conflict do nothing`);
      if('limit' in b){
        await tx.execute(sql`update sales_terms set credit_limit=${b.limit} where partner_id=${partner}`);
      }else{
        if(!(await tx.execute(sql`select id from items where id=${b.item}`)).rowCount) throw new BadRequestException('Artikulli nuk u gjet.');
        await tx.execute(sql`update sales_terms set prices=case when ${b.price}::text is null then prices-${b.item}::text
          else prices||jsonb_build_object(${b.item}::text,${b.price}::text) end where partner_id=${partner}`);
      }
      await this.ledger.audit(tx,c,'sales_terms','partner',partner,b);
      return {ok:true};
    });
  }

  @Get('history/:item')
  history(@Ctx() c:BusinessContext,@Param('item',ParseUUIDPipe) item:string){
    return this.db.inBusiness(c.userId,c.businessId,async tx=>(await tx.execute(sql`select i.id,i.number,i.issue_date::text as date,
      p.name,i.partner_id,l.unit_price,l.discount_percent,l.quantity,l.vat_rate
      from invoice_lines l join invoices i on i.id=l.invoice_id join partners p on i.partner_id=p.id
      where i.kind='sales' and i.status='issued' and l.item_id=${item} order by i.issue_date desc,i.number desc,l.line_no`)).rows);
  }
}

// Keep the original day for the next cycle even after February or a short month.
export function nextPeriod(anchor:string,period:string,yearly:boolean){
  const d=new Date(period+'T00:00:00Z');
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth()+(yearly?12:1));
  const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();
  d.setUTCDate(Math.min(Number(anchor.slice(-2)),last));
  return d.toISOString().slice(0,10);
}
@Injectable()
export class SalesScheduler {
  private timer?:NodeJS.Timeout;
  private running=false;
  private log=new Logger('SalesScheduler');
  constructor(private db:DbService,private invoices:InvoicesService,private ledger:LedgerService){}
  onApplicationBootstrap(){
    if(process.env.NODE_ENV==='test'||process.env.SALES_SCHEDULER==='false') return;
    this.timer=setInterval(()=>void this.tick(),15*60_000);
    void this.tick();
  }
  onModuleDestroy(){clearInterval(this.timer);}
  async tick(){
    if(this.running) return;
    this.running=true;
    try{
      const jobs=await this.db.db.execute<{business_id:string;creator:string;id:string}>(sql`select * from app_sales_due()`);
      for(const job of jobs.rows){
        try{
          await this.db.inBusiness(job.creator,job.business_id,async tx=>{
            const access=await resolveAccess(tx,job.creator,job.business_id);
            if(!access?.permissions.includes('invoices.create')) throw new Error('Mungon leja për faturim');
            const c={...access,userId:job.creator,businessId:job.business_id};
            const [row]=(await tx.execute<{due:string;payload:InvoiceInput;kind:Kind}>(sql`select next_date::text as due,payload,kind from sales_documents
              where id=${job.id} and creator=${job.creator} and not cancelled and next_date<=${today()} and kind in ('monthly','yearly') for update skip locked`)).rows;
            if(!row) return;
            const inv=await this.invoices.createTx(tx,c,dated(row.payload,row.due,true));
            await tx.execute(sql`insert into sales_runs(business_id,schedule,issued_for,invoice_id) values(${c.businessId},${job.id},${row.due},${inv.id})`);
            const due=nextPeriod(row.payload.issueDate,row.due,row.kind==='yearly');
            await tx.execute(sql`update sales_documents set next_date=${due} where id=${job.id}`);
            await this.ledger.audit(tx,c,'recurring_draft','sales_document',job.id,{invoice:inv.id,period:row.due});
          });
        }catch(e){this.log.error('Faturimi '+job.id+' dështoi: '+(e as Error).message);}
      }
    }catch(e){this.log.error((e as Error).message);}
    finally{this.running=false;}
  }
}
