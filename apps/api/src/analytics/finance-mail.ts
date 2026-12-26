import { Injectable,Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { resolveAccess } from '../businesses/business-access';
import { DbService } from '../db/db.service';
import { kosovoDate } from '../fiscal/fiscal.service';
import { Mailer } from '../reminders/mailer';
import { AnalyticsService } from './analytics.service';
import { overview } from './finance';

export type Frequency='daily'|'weekly'|'monthly';
const shift=(date:string,days:number)=>new Date(Date.parse(date)+days*86400000).toISOString().slice(0,10);
export function delivery(today:string,frequency:Frequency){
  const day=new Date(today);
  const first=frequency==='daily'?today:frequency==='weekly'?shift(today,-((day.getUTCDay()+6)%7)):today.slice(0,7)+'-01';
  const to=shift(first,-1);
  const from=frequency==='daily'?to:frequency==='weekly'?shift(first,-7):to.slice(0,7)+'-01';
  const next=frequency==='daily'?shift(today,1):frequency==='weekly'?shift(first,7):
    new Date(Date.UTC(day.getUTCFullYear(),day.getUTCMonth()+1,1)).toISOString().slice(0,10);
  return {from,to,next};
}

@Injectable()
export class FinanceScheduler {
  constructor(private db:DbService,private analytics:AnalyticsService,private mail:Mailer){}
  private timer?:NodeJS.Timeout;
  private log=new Logger('FinanceScheduler');
  onApplicationBootstrap(){
    if(process.env.NODE_ENV==='test'||process.env.FINANCE_SCHEDULER==='false')return;
    this.timer=setInterval(()=>void this.tick(),15*60_000);
    void this.tick();
  }
  onModuleDestroy(){clearInterval(this.timer)}
  async tick(){
    try{
      const jobs=await this.db.db.execute<{business_id:string;user_id:string;frequency:Frequency}>(sql`select * from app_finance_due()`);
      for(const {business_id:b,user_id:u,frequency:f} of jobs.rows){
        try{
          const today=kosovoDate(new Date());
          const {from,to,next}=delivery(today,f);
          // Reserve the period before SMTP to prevent duplicate deliveries from multiple replicas.
          const message=await this.db.inBusiness(u,b,async tx=>{
            const claim=await tx.execute(sql`update finance_mail set next_day=${next},last_day=${today},state='pending'
              where frequency=${f} and active and next_day<=${today} returning user_id`);
            if(!claim.rowCount)return;
            const access=await resolveAccess(tx,u,b);
            const [who]=(await tx.execute<{email:string;name:string}>(sql`select u.email,b.name from users u cross join businesses b
              where u.id=${u} and b.id=${b}`)).rows;
            if(!who?.email||!access?.permissions.includes('reports.read')){
              await tx.execute(sql`update finance_mail set active=false,state='disabled' where frequency=${f}`);
              return;
            }
            const r=await overview(tx,this.analytics,from,to);
            const subject=`Raporti financiar · ${who.name} · ${from} – ${to}`;
            const text=[subject,'Të hyrat '+r.revenue+' €','Shpenzimet '+r.expense+' €','Rezultati '+r.result+' €',
              'Arka dhe banka '+r.cash+' €','Për arkëtim '+r.receivables+' €','Për pagesë '+r.payables+' €'].join('\n');
            return {to:who.email,subject,text,html:'<pre>'+text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')+'</pre>'};
          });
          if(!message)continue;
          const result=await this.mail.send(message);
          await this.db.inBusiness(u,b,tx=>tx.execute(sql`update finance_mail set state=${result.status}
            where frequency=${f} and last_day=${today} and state='pending'`));
        }catch(e){this.log.error((e as Error).message)}
      }
    }catch(e){this.log.error((e as Error).message)}
  }
}
