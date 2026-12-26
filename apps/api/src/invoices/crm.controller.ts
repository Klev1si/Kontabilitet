import { BadRequestException,Body,Controller,ForbiddenException,Get,Post,UseGuards } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { BusinessGuard,Ctx,RequirePermission,type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { DbService,type Tx } from '../db/db.service';
import { partners } from '../db/schema';
import { LedgerService } from '../ledger/ledger.service';

const id=z.uuid();
const title=z.string().trim().min(1).max(180);
const note=z.string().trim().min(1).max(1500);
const date=z.iso.date();
const contact={name:title,email:z.union([z.email().max(200),z.literal('')]).default(''),phone:z.string().trim().max(40).default('')};
const action=z.discriminatedUnion('action',[
  z.object({action:z.literal('lead'),...contact}),
  z.object({action:z.literal('edit'),profile:id,...contact,stage:z.enum(['new','contacted','qualified','lost'])}),
  z.object({action:z.literal('link'),partner:id}),
  z.object({action:z.literal('convert'),profile:id,partner:id.nullish()}),
  z.object({action:z.literal('classify'),profile:id,segment:z.string().trim().max(60)}),
  z.object({action:z.literal('card'),profile:id,card:z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{3,40}$/),
    discount:z.string().regex(/^\d{1,3}(\.\d{1,2})?$/).refine(v=>Number(v)<=100)}),
  z.object({action:z.literal('redeem'),profile:id,points:z.coerce.number().int().positive().max(100000000),reference:title}),
  z.object({action:z.literal('activity'),profile:id,kind:z.enum(['call','meeting','task','email','note']),
    subject:note,scheduled:z.iso.datetime({local:true,precision:-1}).refine(v=>v.length===16),agent:id.nullish(),done:z.boolean()}),
  z.object({action:z.literal('finish'),id,result:note}),
  z.object({action:z.literal('contract'),profile:id,reference:title,title,starts:date,ends:date,reminder:z.coerce.number().int().min(0).max(365)}),
  z.object({action:z.literal('close'),profile:id,id}),
  z.object({action:z.literal('quote'),profile:id,id,stage:z.enum(['sent','negotiation','accepted','rejected']),follow:date.nullish()})
]);
const local=sql`(now() at time zone 'Europe/Belgrade')`;
function check(value:unknown,message='Kontrollo të dhënat ose rifresko faqen'):asserts value{
  if(!value)throw new BadRequestException(message);
}

// One point per whole euro received on each issued sale since enrolment.
// Credit notes settle debt but do not count as payments for rewards.
const earned=sql`coalesce((select sum(floor(coalesce((select sum(p.amount) from invoice_payments p
  where p.invoice_id=i.id and p.credit_note_id is null and (p.cash_document_id is not null or p.bank_transaction_id is not null)),0)))
  from invoices i where i.partner_id=c.partner and i.kind='sales' and i.status='issued' and i.issued_at>=c.enrolled),0)`;
const spent=sql`coalesce((select sum(r.points) from crm_rewards r where r.profile=c.id),0)`;
async function customer(tx:Tx,partner:string){
  const [row]=(await tx.execute<{name:string}>(sql`select name from partners where id=${partner} and is_customer for update`)).rows;
  check(row,'Klienti nuk u gjet te Partnerët');
  return row;
}

@Controller('businesses/:businessId/crm')
@UseGuards(BusinessGuard)
@RequirePermission('partners.manage','crm.agent')
export class CrmController {
  constructor(private db:DbService,private ledger:LedgerService){}

  @Get()
  read(@Ctx() c:BusinessContext){
    const manage=c.permissions.includes('partners.manage');
    return this.db.inBusiness(c.userId,c.businessId,async tx=>{
      const activities=(await tx.execute(sql`select a.id,a.profile,a.kind,a.subject,a.result,a.finished is not null done,
        to_char(a.scheduled,'YYYY-MM-DD HH24:MI') scheduled,a.scheduled<${local} and a.finished is null overdue,
        u.full_name agent,coalesce(p.name,c.name) customer,coalesce(p.phone,c.phone) phone,coalesce(p.email,c.email) email
        from crm_activities a join crm_profiles c on c.id=a.profile left join partners p on p.id=c.partner
        left join users u on u.id=a.agent where (${manage} or a.agent=${c.userId})
        order by a.finished is not null,case when a.finished is null then a.scheduled end,a.scheduled desc`)).rows;
      if(!manage)return {manage,activities};
      const profiles=(await tx.execute(sql`select c.id,c.partner,c.segment,c.stage,c.card,c.discount,
        coalesce(p.name,c.name) name,case when c.partner is null then c.email else p.email end email,
        case when c.partner is null then c.phone else p.phone end phone,
        (${earned}-${spent})::text points from crm_profiles c left join partners p on p.id=c.partner order by name,c.id`)).rows;
      const customers=(await tx.execute(sql`select id,name,nui from partners p where is_customer and
        not exists(select 1 from crm_profiles c where c.partner=p.id) order by name`)).rows;
      const agents=(await tx.execute(sql`select u.id,u.full_name name,u.email from business_members m join users u on u.id=m.user_id
        where m.business_id=${c.businessId} and m.role_key='sales_agent' order by u.full_name`)).rows;
      const contracts=(await tx.execute(sql`select id,profile,reference,title,starts::text,ends::text,reminder,closed,
        ends-${local}::date remaining,not closed and ends-reminder<=${local}::date alert from crm_contracts order by ends`)).rows;
      const quotes=(await tx.execute(sql`select d.id,c.id profile,d.serial,d.total,d.payload->>'dueDate' expires,
        case when d.cancelled then 'cancelled' when d.invoice_id is not null or exists(select 1 from sales_documents n
          where n.source_id=d.id and not n.cancelled) then 'converted' else coalesce(q.stage,'open') end stage,
        q.follow::text from sales_documents d join crm_profiles c on c.partner::text=d.payload->>'partnerId'
        left join crm_quotes q on q.quote=d.id where d.kind='quote' order by d.serial desc`)).rows;
      const rewards=(await tx.execute(sql`select id,profile,points,reference,to_char(created at time zone 'Europe/Belgrade','YYYY-MM-DD') as "day"
        from crm_rewards order by created desc`)).rows;
      const [clock]=(await tx.execute(sql`select to_char(${local},'YYYY-MM-DD"T"HH24:MI') stamp`)).rows;
      return {manage,activities,profiles,customers,agents,contracts,quotes,rewards,...clock};
    });
  }

  @Post()
  change(@Ctx() c:BusinessContext,@Body(new ZodPipe(action)) a:z.infer<typeof action>){
    const manage=c.permissions.includes('partners.manage');
    if(!manage&&a.action!=='finish')throw new ForbiddenException();
    return this.db.inBusiness(c.userId,c.businessId,async tx=>{
      const b=c.businessId;
      const log=async(profile:string,record?:string)=>{
        await this.ledger.audit(tx,c,a.action,'crm',profile,{record});
        return {profile,record};
      };
      if(a.action==='finish'){
        const [done]=(await tx.execute<{profile:string}>(sql`update crm_activities set result=${a.result},finished=now()
          where id=${a.id} and finished is null and (${manage} or agent=${c.userId}) returning profile`)).rows;
        check(done,'Detyra nuk është e hapur ose nuk të është caktuar');
        return log(done.profile,a.id);
      }
      if(a.action==='lead'){
        const [r]=(await tx.execute<{id:string}>(sql`insert into crm_profiles(business_id,name,email,phone,stage)
          values(${b},${a.name},${a.email||null},${a.phone||null},'new') returning id`)).rows;
        return log(r.id);
      }
      if(a.action==='link'){
        const p=await customer(tx,a.partner);
        const [r]=(await tx.execute<{id:string}>(sql`insert into crm_profiles(business_id,partner,name,stage)
          values(${b},${a.partner},${p.name},'customer') on conflict do nothing returning id`)).rows;
        check(r,'Klienti është lidhur tashmë');
        return log(r.id);
      }
      const profile=a.profile;
      const [p]=(await tx.execute<{name:string;email:string|null;phone:string|null;partner:string|null;card:string|null}>(
        sql`select name,email,phone,partner,card from crm_profiles where id=${profile} for update`)).rows;
      check(p,'Kartela nuk u gjet');
      if(a.action==='edit'){
        check(!p.partner,'Ndrysho klientin te Partnerët');
        await tx.execute(sql`update crm_profiles set name=${a.name},email=${a.email||null},phone=${a.phone||null},
          stage=${a.stage} where id=${profile}`);
      }else if(a.action==='convert'){
        check(!p.partner,'Klienti është konvertuar');
        let key=a.partner;
        if(key){
          await customer(tx,key);
          check(!(await tx.execute(sql`select 1 from crm_profiles where partner=${key}`)).rowCount,'Partneri është lidhur tashmë');
        }else{
          const [r]=await tx.insert(partners).values({businessId:b,name:p.name,email:p.email,phone:p.phone,isCustomer:true}).returning({id:partners.id});
          key=r.id;
          await this.ledger.audit(tx,c,'create','partner',key,{profile});
        }
        await tx.execute(sql`update crm_profiles set partner=${key},stage='customer',email=null,phone=null where id=${profile}`);
        return log(profile,key);
      }else if(a.action==='classify'){
        await tx.execute(sql`update crm_profiles set segment=${a.segment} where id=${profile}`);
      }else if(a.action==='activity'){
        if(a.agent&&a.agent!==c.userId)check((await tx.execute(sql`select 1 from business_members where business_id=${b}
          and user_id=${a.agent} and role_key='sales_agent' for share`)).rowCount,'Agjenti nuk është i këtij biznesi');
        const [r]=(await tx.execute<{id:string}>(sql`insert into crm_activities(business_id,profile,kind,subject,scheduled,agent,author,finished)
          values(${b},${profile},${a.kind},${a.subject},${a.scheduled},${a.agent??c.userId},${c.userId},
            case when ${a.done} then now() end) returning id`)).rows;
        return log(profile,r.id);
      }else{
        check(p.partner,'Ktheje kontaktin në klient para këtij veprimi');
        if(a.action==='card'){
          await tx.execute(sql`select pg_advisory_xact_lock(hashtext('crm_card:'||${b}))`);
          check(!(await tx.execute(sql`select 1 from crm_profiles where card=${a.card} and id<>${profile}`)).rowCount,'Numri i kartelës është në përdorim');
          await tx.execute(sql`update crm_profiles set card=${a.card},discount=${a.discount},enrolled=coalesce(enrolled,now()) where id=${profile}`);
        }else if(a.action==='redeem'){
          check(p.card,'Aktivizo kartelën');
          check((await tx.execute(sql`insert into crm_rewards(business_id,profile,points,reference)
            select ${b},c.id,${a.points},${a.reference} from crm_profiles c where c.id=${profile}
            and ${earned}-${spent}>=${a.points} on conflict do nothing`)).rowCount,'Pikë të pamjaftueshme ose referencë e përsëritur');
        }else if(a.action==='contract'){
          check(a.ends>=a.starts,'Afati është para fillimit');
          const [contract]=(await tx.execute<{id:string}>(sql`insert into crm_contracts(business_id,profile,reference,title,starts,ends,reminder)
            values(${b},${profile},${a.reference},${a.title},${a.starts},${a.ends},${a.reminder}) on conflict do nothing returning id`)).rows;
          check(contract,'Referenca ekziston');
          return log(profile,contract.id);
        }else if(a.action==='close'){
          check((await tx.execute(sql`update crm_contracts set closed=true where id=${a.id} and profile=${profile} and not closed`)).rowCount);
        }else if(a.action==='quote'){
          check((await tx.execute(sql`select 1 from sales_documents where id=${a.id} and kind='quote' and not cancelled
            and invoice_id is null and payload->>'partnerId'=${p.partner} and not exists
            (select 1 from sales_documents where source_id=${a.id} and not cancelled) for update`)).rowCount,'Oferta nuk është e hapur për këtë klient');
          await tx.execute(sql`insert into crm_quotes(business_id,quote,stage,follow) values(${b},${a.id},${a.stage},${a.follow??null})
            on conflict(quote) do update set stage=excluded.stage,follow=excluded.follow`);
        }
      }
      return log(profile,'id' in a?a.id:undefined);
    });
  }
}
