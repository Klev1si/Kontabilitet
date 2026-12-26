import { BadRequestException, Body, Controller, ForbiddenException, Get, Param, ParseUUIDPipe, Post, Query, Res, UseGuards } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import Decimal from 'decimal.js';
import type { Response } from 'express';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { DbService, type Tx } from '../db/db.service';
import { LedgerService } from '../ledger/ledger.service';
import { PayrollService } from './payroll.service';
import { lockHr } from './hr-pay';

const period = z.string().regex(/^(20\d\d|2100)-(0[1-9]|1[012])$/);
const filter = z.object({month:period, employee:z.uuid().optional()});
const text = z.string().trim().min(1).max(140);
const dateTime = z.iso.datetime({local:true,precision:-1}).refine(s=>s.length===16);
const percent = z.coerce.number().min(0).max(10).multipleOf(0.01);
const amount = z.coerce.number().positive().max(999999999).multipleOf(0.01);
const action = z.discriminatedUnion('action',[
  z.object({action:z.literal('link'), user:z.uuid().nullable()}),
  z.object({action:z.literal('settings'), employeeExtra:percent, employerExtra:percent, days:z.coerce.number().int().min(0).max(366)}),
  z.object({action:z.literal('contract'), reference:text, kind:text, starts:z.iso.date(), ends:z.iso.date().nullable(), note:z.string().trim().max(500).default('')}),
  z.object({action:z.literal('time'), kind:z.enum(['shift','work']), starts:dateTime, ends:dateTime, pause:z.coerce.number().int().min(0).max(1439)}),
  z.object({action:z.literal('voidTime'), id:z.uuid()}),
  z.object({action:z.enum(['in','out'])}),
  z.object({action:z.literal('leave'),kind:z.enum(['annual','medical']), days:z.array(z.iso.date()).min(1).max(366)}),
  z.object({action:z.literal('decision'),id:z.uuid(),status:z.enum(['approved','rejected','cancelled'])}),
  z.object({action:z.literal('adjust'),kind:z.enum(['bonus','advance','deduction']),label:text,amount}),
  z.object({action:z.literal('overtime'),label:text,hours:amount.max(744),rate:amount}),
  z.object({action:z.literal('voidAdjustment'),id:z.uuid()}),
]).and(filter.required());

const today = sql`(clock_timestamp() at time zone 'Europe/Belgrade')::date`;
function check(valid:unknown, message='Kontrollo të dhënat ose rifresko faqen'): asserts valid {
  if (!valid) throw new BadRequestException(message);
}
async function staff(tx:Tx,c:BusinessContext) {
  const self = !c.permissions.includes('payroll.manage');
  return (await tx.execute<{id:string;name:string;start:string;finish:string|null}>(sql`
    select e.id,concat(e.first_name,' ',e.last_name,' · ',right(e.personal_no,4)) name,e.start_date::text start,e.end_date::text finish,
      (select count(*)::int from hr_leave where employee_id=e.id and status='pending') pending,
      (select max(ends)::text from hr_contracts where employee_id=e.id having bool_and(ends is not null)
        and max(ends)<=${today}+30) expiry
    from employees e left join hr_profiles p on p.employee_id=e.id
    where e.business_id=${c.businessId} and ${self?sql`p.user_id=${c.userId} and exists(select 1 from business_members
      where business_id=e.business_id and user_id=p.user_id and role_key='employee')`:sql`true`}
    order by e.last_name,e.first_name,e.id`)).rows;
}
async function balance(tx:Tx,id:string,year:number) {
  const [b]=(await tx.execute<{quota:number;used:number}>(sql`select
    coalesce((select days from hr_allowances where employee_id=${id} and year=${year}),0) quota,
    coalesce(sum(cardinality(days)),0)::int used from hr_leave where employee_id=${id}
    and kind='annual' and status='approved' and extract(year from days[1])=${year}`)).rows;
  return b;
}

@Controller('businesses/:businessId/hr')
@UseGuards(BusinessGuard)
@RequirePermission('payroll.manage','hr.self')
export class HrController {
  constructor(private readonly db:DbService,private readonly ledger:LedgerService,private readonly payroll:PayrollService){}

  @Get()
  read(@Ctx() c:BusinessContext,@Query(new ZodPipe(filter)) q:z.infer<typeof filter>) {
    return this.db.inBusiness(c.userId,c.businessId,async tx=>{
      const people=await staff(tx,c);
      const manage=c.permissions.includes('payroll.manage');
      const id=q.employee??people[0]?.id;
      if(!id) return {people,manage};
      if(!people.some(p=>p.id===id)) throw new ForbiddenException();
      const [year,month]=q.month.split('-').map(Number);
      const start=q.month+'-01';
      const canLink=manage && c.permissions.includes('members.manage');
      const users=canLink?(await tx.execute(sql`select u.id,u.email from users u join business_members m on m.user_id=u.id
        where m.business_id=${c.businessId} and m.role_key='employee' order by email`)).rows:null;
      const [profile]=(await tx.execute(sql`select user_id,employee_extra,employer_extra from hr_profiles where employee_id=${id}`)).rows;
      const contracts=(await tx.execute(sql`select id,reference,kind,starts::text,ends::text,note from hr_contracts
        where employee_id=${id} order by starts desc`)).rows;
      const times=(await tx.execute(sql`select id,kind,source,pause,
        to_char(starts at time zone 'Europe/Belgrade','YYYY-MM-DD HH24:MI') starts,
        to_char(ends at time zone 'Europe/Belgrade','YYYY-MM-DD HH24:MI') ends,
        round(extract(epoch from ends-starts)/60-pause)::int minutes
        from hr_time where employee_id=${id} and not voided and (ends is null or
          date_trunc('month',starts at time zone 'Europe/Belgrade')=${start}::date) order by starts desc`)).rows;
      const leaves=(await tx.execute(sql`select id,kind,status,array_to_string(days,', ') days from hr_leave
        where employee_id=${id} and (status='pending' or extract(year from days[1])=${year}) order by created desc`)).rows;
      const changes=manage?(await tx.execute(sql`select id,kind,label,amount,hours,rate from hr_adjustments
        where employee_id=${id} and not voided and period=${start} order by created`)).rows:[];
      const [slip]=(await tx.execute(sql`select l.gross,l.pension_employee,l.pension_employer,l.tax,l.net,
        l.hr_detail->>'transfer' transfer,l.hr_detail->'changes' changes from payroll_lines l join payroll_runs r on r.id=l.run_id
        where l.employee_id=${id} and r.status='posted' and r.year=${year} and r.month=${month}`)).rows;
      return {id,people,manage,users,profile,contracts,times,leaves,changes,slip,balance:await balance(tx,id,year)};
    });
  }

  @Post()
  change(@Ctx() c:BusinessContext,@Body(new ZodPipe(action)) a:z.infer<typeof action>){
    const manage=c.permissions.includes('payroll.manage');
    if(!manage && !['in','out','leave'].includes(a.action)) throw new ForbiddenException();
    if(a.action==='link' && !c.permissions.includes('members.manage')) throw new ForbiddenException();
    return this.db.inBusiness(c.userId,c.businessId,async tx=>{
      await lockHr(tx);
      const id=a.employee, b=c.businessId, year=Number(a.month.slice(0,4)), start=a.month+'-01';
      const person=(await staff(tx,c)).find(p=>p.id===id);
      if(!person) throw new ForbiddenException();
      const active=(d:string)=>person.start<=d && (!person.finish || person.finish>=d);
      const pair=sql`${b},${id}`;
      const changed='Regjistrimi mungon ose është ndryshuar';
      switch(a.action){
        case 'link':
          if(a.user){
            check((await tx.execute(sql`select 1 from business_members where business_id=${b} and user_id=${a.user} and role_key='employee' for update`)).rowCount,'Zgjidh një anëtar me rolin Punonjës');
            check(!(await tx.execute(sql`select 1 from hr_profiles where user_id=${a.user} and employee_id<>${id}`)).rowCount,'Ky përdorues është lidhur me një punonjës tjetër');
          }
          await tx.execute(sql`insert into hr_profiles(business_id,employee_id,user_id) values(${pair},${a.user})
            on conflict(employee_id) do update set user_id=excluded.user_id`);
          break;
        case 'settings':
          check(a.days>=(await balance(tx,id,year)).used,'Kuota është më e vogël se ditët e miratuara');
          await tx.execute(sql`insert into hr_profiles(business_id,employee_id,employee_extra,employer_extra)
            values(${pair},${a.employeeExtra},${a.employerExtra}) on conflict(employee_id) do update
            set employee_extra=excluded.employee_extra,employer_extra=excluded.employer_extra`);
          await tx.execute(sql`insert into hr_allowances(business_id,employee_id,year,days) values(${pair},${year},${a.days})
            on conflict(employee_id,year) do update set days=excluded.days`);
          break;
        case 'contract':
          check(!a.ends || a.ends>=a.starts,'Afati është para fillimit');
          check((await tx.execute(sql`insert into hr_contracts(business_id,employee_id,reference,kind,starts,ends,note)
            values(${pair},${a.reference},${a.kind},${a.starts},${a.ends},${a.note}) on conflict do nothing`)).rowCount,'Numri i kontratës ekziston');
          break;
        case 'in':
        case 'time': {
          const manual=a.action==='time';
          const kind=manual?a.kind:'work', pause=manual?a.pause:0;
          const local=(v:string)=>sql`${v}::timestamp at time zone 'Europe/Belgrade'`;
          const from=manual?local(a.starts):sql`statement_timestamp()`;
          const to=manual?local(a.ends):sql`null::timestamptz`;
          if(manual) check(active(a.starts.slice(0,10)) && active(a.ends.slice(0,10)) && a.starts.startsWith(a.month),'Kontrollo muajin dhe periudhën e punësimit');
          check((await tx.execute(sql`select 1 from employees where id=${id} and
            ${manual?sql`${to}>${from}+make_interval(mins=>${pause}) and (${kind}::text='shift' or ${to}<=clock_timestamp())`:
              sql`start_date<=${today} and (end_date is null or end_date>=${today})`}`)).rowCount,'Kontrollo orarin, pauzën dhe datat e punësimit');
          check((await tx.execute(sql`insert into hr_time(business_id,employee_id,kind,starts,ends,pause,source)
            select ${pair},${kind},${from},${to},${pause},${manual?'manual':'clock'} where not exists
            (select 1 from hr_time where employee_id=${id} and kind=${kind} and not voided
              and tstzrange(starts,ends) && tstzrange(${from},${to}))`)).rowCount,'Orari mbivendoset ose ka një hyrje të hapur');
          break;
        }
        case 'out':
          check((await tx.execute(sql`update hr_time set ends=clock_timestamp() where employee_id=${id} and ends is null and not voided`)).rowCount,'Nuk ka hyrje të hapur');
          break;
        case 'voidTime':
          check((await tx.execute(sql`update hr_time set voided=true where id=${a.id} and employee_id=${id} and not voided`)).rowCount,changed);
          break;
        case 'leave': {
          const sorted=[...new Set(a.days)].sort();
          check(sorted.every(d=>active(d)&&Number(d.slice(0,4))===year),'Zgjidh ditë pune të vitit të zgjedhur brenda periudhës së punësimit');
          const days=sql`string_to_array(${sorted.join(',')},',')::date[]`;
          check((await tx.execute(sql`insert into hr_leave(business_id,employee_id,kind,days,requested_by)
            select ${pair},${a.kind},${days},${c.userId} where not exists(select 1 from hr_leave
              where employee_id=${id} and status in ('pending','approved') and days && ${days})`)).rowCount,'Ditë të kërkuara më parë');
          break;
        }
        case 'decision': {
          const [r]=(await tx.execute<{yr:number;kind:string}>(sql`update hr_leave set status=${a.status},decided_by=${c.userId}
            where id=${a.id} and employee_id=${id} and (status='pending' or (status='approved' and ${a.status}::text='cancelled'))
            returning extract(year from days[1])::int yr,kind`)).rows;
          check(r,changed);
          if(r.kind==='annual' && a.status==='approved'){
            const bal=await balance(tx,id,r.yr);
            check(bal.used<=bal.quota,'Tejkalohet bilanci i pushimit vjetor');
          }
          break;
        }
        default: {
          check(!(await tx.execute(sql`select 1 from payroll_runs where year=${year} and month=${Number(a.month.slice(5))} and status='posted'`)).rowCount,'Pagat e muajit janë postuar');
          if(a.action==='voidAdjustment'){
            check((await tx.execute(sql`update hr_adjustments set voided=true where employee_id=${id} and period=${start} and id=${a.id} and not voided`)).rowCount,changed);
            break;
          }
          check(person.start.slice(0,7)<=a.month && (!person.finish || person.finish.slice(0,7)>=a.month),'Muaji jashtë punësimit');
          const ot=a.action==='overtime';
          const value=ot?new Decimal(a.hours).times(a.rate).toFixed(2):a.amount;
          check(Number(value)>0);
          check((await tx.execute(sql`insert into hr_adjustments(business_id,employee_id,period,kind,label,amount,hours,rate)
            values(${pair},${start},${ot?'overtime':a.kind},${a.label},${value},${ot?a.hours:null},${ot?a.rate:null})
            on conflict do nothing`)).rowCount,'Referenca e avansit është përdorur');
        }
      }
      await this.ledger.audit(tx,c,'update','hr',id,{action:a.action,month:a.month,record:'id' in a?a.id:undefined});
      return {ok:true};
    });
  }

  @Get('bank/:id')
  @RequirePermission('payroll.manage')
  async bank(@Ctx() c:BusinessContext,@Param('id',ParseUUIDPipe) id:string,@Res() res:Response){
    const run=await this.payroll.getRun(c,id);
    check(run.status==='posted','Listëpagesa është anuluar');
    const rows=['Beneficiary,IBAN,Amount,Currency,Date,Reference'];
    for(const l of run.lines){
      const value=l.hrDetail?.transfer??l.net;
      if(!Number(value)) continue;
      const iban=l.iban??'';
      const digits=(iban.slice(4)+iban.slice(0,4)).replace(/[A-Z]/g,x=>String(x.charCodeAt(0)-55));
      check(/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban) && (!iban.startsWith('XK') || iban.length===20)
        && BigInt(digits)%97n===1n,'Kontrollo IBAN për '+l.employeeName);
      const name=l.employeeName.replace(/[\r\n]/g,' ').trim().replace(/"/g,'""');
      check(!/^[=+@-]/.test(name),'Kontrollo emrin e përfituesit');
      rows.push(`"${name}",${iban},${value},EUR,${run.payDate},Paga ${run.month}/${run.year}`);
    }
    check(rows.length>1,'Nuk ka transfere');
    res.attachment('pagat-bankare-'+id+'.csv').type('text/csv').send(rows.join('\r\n')+'\r\n');
  }
}
