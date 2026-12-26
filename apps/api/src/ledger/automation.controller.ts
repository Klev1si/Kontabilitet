import { Body,Controller,ForbiddenException,Get,Injectable,Logger,Post,Query,UseGuards } from '@nestjs/common';
import Decimal from 'decimal.js';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { BusinessGuard,Ctx,RequirePermission,resolveAccess,type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { DbService,type Tx } from '../db/db.service';
import { projects } from '../db/schema';
import { LedgerService,assertBalanced,JournalLineSchema } from './ledger.service';
import { approvalEnabled,documents,ensure,monthDate,pending } from './automation';

const month=z.string().regex(/^20\d\d-(0[1-9]|1[012])$/);
const name=z.string().trim().min(1).max(140);
const date=z.iso.date().refine(d=>d.startsWith('20'));
const money=z.string().regex(/^\d{1,11}(\.\d{1,2})?$/).refine(v=>Number(v)>0);
const rate=z.string().regex(/^\d{1,6}(\.\d{1,8})?$/).refine(v=>Number(v)>0);
const months=z.coerce.number().int().min(1).max(120);
const id=z.uuid();
const centre=id.nullish();
const input=z.discriminatedUnion('action',[
  z.object({action:z.literal('template'),name,lines:z.array(JournalLineSchema).min(2).max(100)}),
  z.object({action:z.literal('apply'),id,date}),
  z.object({action:z.literal('monthly'),name,id,date,months}),
  z.object({action:z.enum(['expense','income']),name,date,months,amount:money,debit:id,credit:id,centre}),
  z.object({action:z.literal('stop'),id}),
  z.object({action:z.literal('generate'),id}),
  z.object({action:z.literal('bank'),name:name.min(3),direction:z.enum(['in','out']),account:id}),
  z.object({action:z.literal('centre'),name,department:name,code:name.max(30)}),
  z.object({action:z.literal('policy'),enabled:z.boolean()}),
  z.object({action:z.literal('review'),kind:z.enum(['invoice','journal']),id,version:z.string().length(64)}),
  z.object({action:z.literal('fx'),name,date,currency:z.string().regex(/^[A-Z]{3}$/).refine(v=>v!=='EUR'&&Intl.supportedValuesOf('currency').includes(v)),
    amount:money,rate,side:z.enum(['asset','liability']),account:id,other:id,centre}),
  z.object({action:z.literal('settle'),id,date,rate,bank:id,gain:id,loss:id})
]);
type Action=z.infer<typeof input>;
type Line={accountId:string;debit:string;credit:string;projectId?:string|null;memo?:string};
type Account={id:string;code:string;name:string;type:string};
const today=sql`(now() at time zone 'Europe/Belgrade')::date`;
const can=(c:BusinessContext,p:BusinessContext['permissions'][number])=>{
  if(!c.permissions.includes(p)) throw new ForbiddenException();
};
async function accounts(tx:Tx){
  return (await tx.execute<Account>(sql`select id,code,name,type from accounts where is_postable and is_active order by code`)).rows;
}
function pair(debit:string,credit:string,value:string,projectId?:string|null):Line[]{
  return [{accountId:debit,debit:value,credit:'0',projectId},{accountId:credit,debit:'0',credit:value,projectId}];
}
async function validate(tx:Tx,lines:Line[]){
  assertBalanced(lines);
  const list=await accounts(tx);
  ensure(new Set(lines.map(l=>l.accountId)).size>1 && lines.every(l=>list.some(a=>a.id===l.accountId)),'Kontrollo llogaritë aktive');
  for(const p of new Set(lines.map(l=>l.projectId).filter(Boolean))){
    ensure((await tx.execute(sql`select 1 from projects where id=${p} and status='active'`)).rowCount,'Qendra nuk është aktive');
  }
}
async function draft(tx:Tx,c:BusinessContext,ledger:LedgerService,date:string,description:string,lines:Line[],source='automation'){
  await validate(tx,lines);
  ensure(!(await tx.execute(sql`select 1 from fiscal_periods where year=${Number(date.slice(0,4))} and month=${Number(date.slice(5,7))} and status='closed'`)).rowCount,'Periudha është e mbyllur');
  const id=await ledger.insertEntry(tx,c,{date,description,lines,source,post:false});
  await ledger.audit(tx,c,'create_draft','journal_entry',id,{date,source});
  return id;
}

@Injectable()
export class LedgerScheduler {
  constructor(private db:DbService,private ledger:LedgerService){}
  private timer?:NodeJS.Timeout;
  private running=false;
  private log=new Logger('LedgerScheduler');
  onApplicationBootstrap(){
    if(process.env.NODE_ENV==='test'||process.env.LEDGER_SCHEDULER==='false')return;
    this.timer=setInterval(()=>void this.tick(),15*60_000);
    void this.tick();
  }
  onModuleDestroy(){clearInterval(this.timer)}
  async generate(tx:Tx,c:BusinessContext,id:string){
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('fiscal_year:' || ${c.businessId}))`);
    const [d]=(await tx.execute<{lines:Line[];day:string;name:string}>(sql`select d.lines,d.due::text as day,p.name
      from ledger_dues d join ledger_plans p on p.id=d.plan where p.active and d.id=${id}
      and d.entry_id is null and d.due<=${today} for update of p,d`)).rows;
    if(!d)return;
    const entry=await draft(tx,c,this.ledger,d.day,d.name,d.lines);
    await tx.execute(sql`update ledger_dues set entry_id=${entry} where id=${id}`);
    return entry;
  }
  async tick(){
    if(this.running)return;
    this.running=true;
    try{
      const jobs=await this.db.db.execute<{creator:string;business_id:string;id:string}>(sql`select * from app_ledger_due()`);
      for(const job of jobs.rows){
        try{
          await this.db.inBusiness(job.creator,job.business_id,async tx=>{
            const access=await resolveAccess(tx,job.creator,job.business_id);
            if(access?.permissions.includes('journal.create'))
              await this.generate(tx,{...access,userId:job.creator,businessId:job.business_id},job.id);
          });
        }catch(e){this.log.error('Kësti '+job.id+': '+(e as Error).message)}
      }
    }catch(e){this.log.error((e as Error).message)}
    finally{this.running=false}
  }
}

@Controller('businesses/:businessId/automation')
@UseGuards(BusinessGuard)
@RequirePermission('journal.read')
export class AutomationController {
  constructor(private db:DbService,private ledger:LedgerService,private scheduler:LedgerScheduler){}

  private async checks(tx:Tx,period:string){
      const from=period+'-01',to=monthDate(from,1);
      const [checks]=(await tx.execute(sql`select
        (select count(*)::int from bank_transactions where status='unmatched' and date>=${from} and date<${to}) unmatched,
        (select count(*)::int from journal_entries e where e.date>=${from} and e.date<${to} and exists
          (select 1 from journal_lines l join accounts a on a.id=l.account_id where l.entry_id=e.id and not a.is_active)) inactive,
        (select count(*)::int from journal_entries e where e.date>=${from} and e.date<${to} and
          coalesce((select sum(debit-credit) from journal_lines where entry_id=e.id),1)<>0) unbalanced`)).rows;
      const [summary]=(await tx.execute(sql`select
        (select count(*)::int from invoices where status='draft' and issue_date>=${from} and issue_date<${to}) invoices,
        (select count(*)::int from journal_entries where status='draft' and date>=${from} and date<${to}) drafts`)).rows;
      return {...checks,...summary,pending:await pending(tx,Number(period.slice(0,4)),Number(period.slice(5)))};
  }

  @Get('check')
  check(@Ctx() c:BusinessContext,@Query('month',new ZodPipe(month)) period:string){
    return this.db.inBusiness(c.userId,c.businessId,tx=>this.checks(tx,period));
  }

  @Get()
  read(@Ctx() c:BusinessContext,@Query('month',new ZodPipe(month)) period:string){
    return this.db.inBusiness(c.userId,c.businessId,async tx=>{

      const from=period+'-01',to=monthDate(from,1);
      const bank=c.permissions.includes('bank.manage');
      const plans=(await tx.execute(sql`select id,name,kind,payload,active from ledger_plans
        where (kind<>'bank' or ${bank}) and (active or kind in ('monthly','expense','income')) order by name`)).rows;
      const dues=(await tx.execute(sql`select d.id,d.plan,d.due::text,d.entry_id,e.status,d.lines,d.due<=${today} ready,
        exists(select 1 from journal_entries j where j.reversal_of=e.id) reversed
        from ledger_dues d join ledger_plans p on p.id=d.plan left join journal_entries e on e.id=d.entry_id
        where p.active or d.entry_id is not null order by d.due`)).rows;
      const centres=(await tx.execute(sql`select p.id,p.code,p.name,p.status,c.department,
        coalesce(sum(l.debit-l.credit) filter(where a.type='expense' and e.id is not null),0) expense,
        coalesce(sum(l.credit-l.debit) filter(where a.type='revenue' and e.id is not null),0) revenue
        from ledger_centres c join projects p on p.id=c.project_id left join journal_lines l on l.project_id=p.id
        left join accounts a on a.id=l.account_id left join journal_entries e on e.id=l.entry_id and e.status='posted' and e.date>=${from} and e.date<${to}
        group by p.id,c.department order by c.department,p.code`)).rows;
      const fx=(await tx.execute(sql`select f.*,e.description,e.date::text,e.status,s.status settlement_status,
        exists(select 1 from journal_entries where reversal_of=e.id) reversed,
        exists(select 1 from journal_entries where reversal_of=s.id) reopened
        from ledger_fx f join journal_entries e on e.id=f.entry_id left join journal_entries s on s.id=f.settlement order by e.date desc`)).rows;
      const suggestions=bank?(await tx.execute(sql`select t.id,t.description,t.counterparty,t.amount,t.date::text,p.name,p.payload->>'account' account
        from bank_transactions t join ledger_plans p on p.kind='bank' and p.active and
        p.payload->>'direction'=case when t.amount>0 then 'in' else 'out' end
        and strpos(lower(concat_ws(' ',t.description,t.counterparty,t.reference)),lower(p.name))>0
        where t.status='unmatched' and t.date>=${from} and t.date<${to} order by t.date,t.id,length(p.name) desc`)).rows:[];
      const journal=await documents(tx,'journal',period);
      const invoices=c.permissions.includes('invoices.read')?await documents(tx,'invoice',period):[];
      return {plans,dues,fx,centres,suggestions,accounts:await accounts(tx),approval:await approvalEnabled(tx),
        documents:[...journal,...invoices].map(({creator,...d})=>({...d,own:creator===c.userId})),
        checks:await this.checks(tx,period),permissions:c.permissions};
    });
  }

  @Post()
  @RequirePermission('journal.create')
  change(@Ctx() c:BusinessContext,@Body(new ZodPipe(input)) a:Action){
    return this.db.inBusiness(c.userId,c.businessId,async tx=>{
      const b=c.businessId;
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('fiscal_year:' || ${b}))`);
      const list=await accounts(tx);
      const match=(id:string,type:string)=>list.some(x=>x.id===id && x.type===type);
      const audit=async(id:string)=>{
        await this.ledger.audit(tx,c,a.action,'automation',id,a);
        return {id};
      };
      const save=async(name:string,payload:object)=>{
        const [row]=(await tx.execute<{id:string}>(sql`insert into ledger_plans(business_id,creator,kind,name,payload)
          values(${b},${c.userId},${a.action},${name},${JSON.stringify(payload)}::jsonb) returning id`)).rows;
        return row.id;
      };
      const template=async(id:string)=>{
        const [t]=(await tx.execute<{name:string;lines:Line[]}>(sql`select name,payload->'lines' as lines from ledger_plans
          where kind='template' and active and id=${id}`)).rows;
        ensure(t,'Shablloni mungon');
        return t;
      };
      switch(a.action){
        case 'policy':
          can(c,'period.close');
          await tx.execute(sql`insert into ledger_options(business_id,approval) values(${b},${a.enabled})
            on conflict(business_id) do update set approval=excluded.approval`);
          return audit(b);
        case 'review': {
          can(c,a.kind==='invoice'?'invoices.issue':'journal.post');
          ensure(await approvalEnabled(tx),'Aktivizo miratimin');
          const [doc]=await documents(tx,a.kind,a.id);
          ensure(doc && doc.version===a.version,'Dokumenti ka ndryshuar. Rifresko faqen');
          ensure(doc.creator!==c.userId,'Autori nuk mund të miratojë dokumentin e vet');
          await tx.execute(sql`insert into ledger_reviews(business_id,document,kind,reviewer,version)
            values(${b},${a.id},${a.kind},${c.userId},${doc.version}) on conflict(business_id,kind,document)
            do update set reviewer=excluded.reviewer,version=excluded.version`);
          return audit(a.id);
        }
        case 'centre': {
          can(c,'projects.manage');
          const [p]=await tx.insert(projects).values({businessId:b,code:a.code,name:a.name,createdBy:c.userId}).onConflictDoNothing().returning({id:projects.id});
          ensure(p,'Kodi i projektit ose qendrës ekziston');
          await tx.execute(sql`insert into ledger_centres values(${b},${p.id},${a.department})`);
          return audit(p.id);
        }
        case 'bank':
          can(c,'bank.manage');
          ensure(list.some(x=>x.id===a.account),'Kontrollo llogarinë');
          return audit(await save(a.name,a));
        case 'stop': {
          const [p]=(await tx.execute(sql`update ledger_plans set active=false where id=${a.id} and active returning kind`)).rows;
          ensure(p,'Plani mungon');
          if(p.kind==='bank')can(c,'bank.manage');
          return audit(a.id);
        }
        case 'generate':
          ensure(await this.scheduler.generate(tx,c,a.id),'Kësti nuk është në afat ose është gjeneruar');
          return audit(a.id);
        case 'template':
          await validate(tx,a.lines);
          return audit(await save(a.name,a));
        case 'apply': {
          const t=await template(a.id);
          return audit(await draft(tx,c,this.ledger,a.date,t.name,t.lines));
        }
        case 'fx': {
          ensure(match(a.account,a.side),'Kontrollo llogarinë valutore');
          const value=new Decimal(a.amount).times(a.rate).toFixed(2);
          const lines=a.side==='asset'?pair(a.account,a.other,value,a.centre):pair(a.other,a.account,value,a.centre);
          const entry=await draft(tx,c,this.ledger,a.date,`${a.name} · ${a.amount} ${a.currency} × ${a.rate}`,lines,'fx');
          await tx.execute(sql`insert into ledger_fx(business_id,entry_id,currency,amount,rate,side,account_id)
            values(${b},${entry},${a.currency},${a.amount},${a.rate},${a.side},${a.account})`);
          return audit(entry);
        }
        case 'settle': {
          const [f]=(await tx.execute<{side:string;amount:string;rate:string;currency:string;account_id:string;project_id:string|null}>(sql`select f.*,
            (select project_id from journal_lines where entry_id=f.entry_id and line_no=1) project_id
            from ledger_fx f join journal_entries e on e.id=f.entry_id where e.id=${a.id} and e.status='posted' and e.date<=${a.date}
            and not exists(select 1 from journal_entries where reversal_of=e.id)
            and (f.settlement is null or exists(select 1 from journal_entries where reversal_of=f.settlement)) for update of f`)).rows;
          ensure(f,'Kontrollo datën dhe statusin e shlyerjes');
          ensure(match(a.bank,'asset') && a.bank!==f.account_id && match(a.gain,'revenue') && match(a.loss,'expense'),'Kontrollo bankën dhe llogaritë e diferencave');
          const asset=f.side==='asset';
          const book=new Decimal(f.amount).times(f.rate).toDecimalPlaces(2);
          const paid=new Decimal(f.amount).times(a.rate).toDecimalPlaces(2);
          const diff=asset?paid.minus(book):book.minus(paid);
          const lines=asset?pair(a.bank,f.account_id,book.toFixed(2),f.project_id):pair(f.account_id,a.bank,book.toFixed(2),f.project_id);
          if(asset)lines[0].debit=paid.toFixed(2);else lines[1].credit=paid.toFixed(2);
          if(!diff.isZero())lines.push({accountId:diff.gt(0)?a.gain:a.loss,credit:diff.gt(0)?diff.toFixed(2):'0',
            debit:diff.lt(0)?diff.abs().toFixed(2):'0',projectId:f.project_id});
          const entry=await draft(tx,c,this.ledger,a.date,`Shlyerja ${f.amount} ${f.currency} × ${a.rate}`,lines,'fx_settlement');
          await tx.execute(sql`update ledger_fx set settlement=${entry},closing_rate=${a.rate},difference=${diff.toFixed(2)} where entry_id=${a.id}`);
          return audit(entry);
        }
        default: {
          const recurring=a.action==='monthly';
          const t=recurring?await template(a.id):null;
          if(!recurring)ensure(a.action==='expense'?match(a.debit,'expense')&&match(a.credit,'asset'):
            match(a.debit,'liability')&&match(a.credit,'revenue'),'Kontrollo llojin e llogarive për shpërndarjen');
          const cents=new Decimal(recurring?0:a.amount).times(100);
          const part=cents.divToInt(a.months);
          ensure(recurring||part.gt(0),'Shuma nuk mjafton për të gjithë muajt');
          const plan=await save(a.name,a);
          const dates=Array.from({length:a.months},(_,i)=>monthDate(a.date,i));
          ensure(dates.at(-1)!.startsWith('20'),'Kontrollo vitin e fundit');
          ensure(!(await tx.execute(sql`select 1 from fiscal_periods where status='closed' and make_date(year,month,1)
            between ${a.date.slice(0,7)+'-01'} and ${dates.at(-1)}`)).rowCount,'Plani prek një periudhë të mbyllur');
          const rows=dates.map((due,i)=>{
            const value=part.plus(i<cents.mod(a.months).toNumber()?1:0).div(100).toFixed(2);
            const lines=recurring?t!.lines:pair(a.debit,a.credit,value,a.centre);
            return {due,lines};
          });
          await validate(tx,rows[0].lines);
          await tx.execute(sql`insert into ledger_dues(business_id,plan,due,lines) select ${b},${plan},due,lines
            from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) as x(due date,lines jsonb)`);
          return audit(plan);
        }
      }
    });
  }
}
