import { BadRequestException,Body,ConflictException,Controller,Get,Post,Query,UseGuards } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { BusinessGuard,Ctx,RequirePermission,resolveAccess,type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { DbService } from '../db/db.service';
import { kosovoDate } from '../fiscal/fiscal.service';
import { LedgerService } from '../ledger/ledger.service';
import { AnalyticsService } from './analytics.service';
import { budget,combined,distribute,overview,profitability } from './finance';
import { delivery } from './finance-mail';

const year=z.coerce.number().int().min(2000).max(2099);
const query=z.object({year,month:z.coerce.number().int().min(0).max(12).default(0)});
const amount=z.string().regex(/^\d{1,12}(\.\d{1,2})?$/);
const plan=z.object({year,account:z.uuid(),version:z.number().int().min(0),variable:z.boolean(),
  amounts:z.union([amount,z.array(amount).length(12)])});
const mail=z.object({frequency:z.enum(['daily','weekly','monthly']),active:z.boolean()});

@Controller('businesses/:businessId/finance')
@UseGuards(BusinessGuard)
@RequirePermission('reports.read')
export class FinanceController {
  constructor(private db:DbService,private analytics:AnalyticsService,private ledger:LedgerService){}

  @Get()
  async report(@Ctx() c:BusinessContext,@Query(new ZodPipe(query)) q:z.infer<typeof query>){
    const today=kosovoDate(new Date());
    const from=`${q.year}-${String(q.month||1).padStart(2,'0')}-01`;
    const to=new Date(Date.UTC(q.year,q.month||12,0)).toISOString().slice(0,10);
    return this.db.inBusiness(c.userId,c.businessId,async tx=>{
      const start=(await this.analytics.position(tx,today)).cash;
      const {horizons,doubtful}=await this.analytics.forecast(tx,today,start,true);
      const subscriptions=(await tx.execute(sql`select frequency,active,next_day::text,last_day::text,state from finance_mail`)).rows;
      const [user]=(await tx.execute(sql`select email from users where id=${c.userId}`)).rows;
      return {from,to,forecast:{today,start,horizons,doubtful},subscriptions,email:user?.email,
        smtp:!!process.env.SMTP_URL&&process.env.SMTP_URL!=='json'&&process.env.FINANCE_SCHEDULER!=='false',
        edit:c.permissions.includes('journal.post'),budget:await budget(tx,q.year,q.month),
        ...await profitability(tx,this.analytics,from,to)};
    });
  }

  @Get('group')
  async group(@Ctx() c:BusinessContext,@Query(new ZodPipe(query)) q:z.infer<typeof query>){
    const from=`${q.year}-${String(q.month||1).padStart(2,'0')}-01`;
    const to=new Date(Date.UTC(q.year,q.month||12,0)).toISOString().slice(0,10);
    const businesses=await this.db.asUser(c.userId,async tx=>(await tx.execute<{id:string;name:string}>(
      sql`select id,name from businesses order by name,id`)).rows);
    const rows=[];
    for(const b of businesses){
      const row=await this.db.inBusiness(c.userId,b.id,async tx=>{
        const access=await resolveAccess(tx,c.userId,b.id);
        if(!access?.permissions.includes('reports.read'))return;
        return {...b,...await overview(tx,this.analytics,from,to)};
      });
      if(row)rows.push(row);
    }
    return {from,to,rows,totals:combined(rows)};
  }

  @Post('budget')
  @RequirePermission('journal.post')
  save(@Ctx() c:BusinessContext,@Body(new ZodPipe(plan)) p:z.infer<typeof plan>){
    return this.db.inBusiness(c.userId,c.businessId,async tx=>{
      const [a]=(await tx.execute(sql`select type,code from accounts where id=${p.account} and type in ('revenue','expense') and is_postable`)).rows;
      if(!a)throw new BadRequestException('Zgjidh llogari të të hyrave ose shpenzimeve');
      const amounts=typeof p.amounts==='string'?distribute(p.amounts):p.amounts;
      const values=sql`string_to_array(${amounts.join(',')},',')::numeric[]`;
      const variable=a.type==='expense'&&a.code!=='5800'&&p.variable;
      const r=await tx.execute(p.version===0?sql`insert into finance_budgets(business_id,year,account_id,amounts,variable)
        values(${c.businessId},${p.year},${p.account},${values},${variable}) on conflict do nothing`:
        sql`update finance_budgets set amounts=${values},variable=${variable},version=version+1
          where year=${p.year} and account_id=${p.account} and version=${p.version}`);
      if(!r.rowCount)throw new ConflictException('Buxheti ka ndryshuar. Rifresko faqen para ruajtjes');
      await this.ledger.audit(tx,c,'budget','account',p.account,{year:p.year,amounts,variable});
      return {ok:true};
    });
  }

  @Post('mail')
  subscribe(@Ctx() c:BusinessContext,@Body(new ZodPipe(mail)) p:z.infer<typeof mail>){
    return this.db.inBusiness(c.userId,c.businessId,async tx=>{
      const {next}=delivery(kosovoDate(new Date()),p.frequency);
      const [user]=(await tx.execute(sql`select email from users where id=${c.userId}`)).rows;
      if(p.active&&!user?.email)throw new BadRequestException('Mungon emaili i llogarisë');
      await tx.execute(sql`insert into finance_mail(business_id,user_id,frequency,active,next_day)
        values(${c.businessId},${c.userId},${p.frequency},${p.active},${next})
        on conflict(business_id,user_id,frequency) do update set active=excluded.active,
        next_day=case when finance_mail.active then finance_mail.next_day else excluded.next_day end`);
      await this.ledger.audit(tx,c,'finance_mail','user',c.userId,p);
      return {ok:true};
    });
  }
}
