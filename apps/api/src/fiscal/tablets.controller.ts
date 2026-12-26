import { Body, Controller, ForbiddenException, Get, Header, NotFoundException, Param, ParseUUIDPipe, Post, Req, Res, UseGuards } from '@nestjs/common';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import type { Request, Response } from 'express';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { Public } from '../auth/auth.guard';
import { BusinessGuard, Ctx, HospitalityOnly, RequirePermission, resolveAccess, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { DbService, type Tx } from '../db/db.service';
import { LedgerService } from '../ledger/ledger.service';
import { dismissPrep, printPrep, printTicket, readPrep, ticketVersion } from './prep-actions';

const register=z.object({label:z.string().trim().min(1).max(60),station:z.enum(['bar','kitchen'])}).strict();
const activate=z.object({code:z.string().max(24).transform(v=>v.toUpperCase().replace(/[\s-]/g,''))
  .pipe(z.string().regex(/^[A-HJ-NP-Z2-9]{12}$/,'Kontrollo 12 shenjat e kodit.'))}).strict();
const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const hash=(key:string)=>createHash('sha256').update(key).digest('hex');
const sessionCookie='kt_prep';
const sessionOptions={httpOnly:true,sameSite:'strict' as const,secure:process.env.NODE_ENV==='production',path:'/'};
type Tablet={id:string;business_id:string;operator:string;station:'bar'|'kitchen';label:string};
const invalid=()=>new ForbiddenException('Kodi ose qasja nuk vlen më. Kërko kod të ri nga administratori.');

@Controller('businesses/:businessId/dining/tablets')
@UseGuards(BusinessGuard)
@HospitalityOnly()
@RequirePermission('members.manage')
export class TabletAdminController {
  constructor(private db:DbService,private ledger:LedgerService){}

  @Get()
  @Header('Cache-Control','no-store')
  list(@Ctx() ctx:BusinessContext){
    return this.db.inBusiness(ctx.userId,ctx.businessId,async tx=>(await tx.execute(sql`
      select id,label,station,activated,expires from prep_tablets
      where revoked is null and expires>now() order by label,id`)).rows);
  }

  @Post()
  @Header('Cache-Control','no-store')
  create(@Ctx() ctx:BusinessContext,@Body(new ZodPipe(register)) data:z.infer<typeof register>){
    const code=Array.from({length:12},()=>alphabet[randomInt(alphabet.length)]).join('');
    return this.db.inBusiness(ctx.userId,ctx.businessId,async tx=>{
      const [operator]=(await tx.execute<{id:string}>(sql`insert into users(full_name,email,password_hash)
        values(${data.label},null,null) returning id`)).rows;
      await tx.execute(sql`insert into business_members(business_id,user_id,role_key)
        values(${ctx.businessId},${operator.id},${'dining_'+data.station})`);
      const [tablet]=(await tx.execute(sql`insert into prep_tablets(business_id,operator,station,label,code_hash,expires)
        values(${ctx.businessId},${operator.id},${data.station},${data.label},${hash(code)},now()+interval '10 minutes')
        returning id,expires`)).rows;
      await this.ledger.audit(tx,ctx,'tablet_create','prep_tablet',String(tablet.id),data);
      return {...tablet,code:code.match(/.{4}/g)!.join('-')};
    });
  }

  @Post(':id/revoke')
  revoke(@Ctx() ctx:BusinessContext,@Param('id',ParseUUIDPipe) id:string){
    return this.db.inBusiness(ctx.userId,ctx.businessId,async tx=>{
      const r=await tx.execute(sql`update prep_tablets set revoked=now(),session_hash=null,code_hash=null
        where id=${id} and business_id=${ctx.businessId} and revoked is null`);
      if(!r.rowCount) throw new NotFoundException();
      await this.ledger.audit(tx,ctx,'tablet_revoke','prep_tablet',id);
      return {ok:true};
    });
  }
}

// This cookie is accepted only by the preparation endpoints. It is never a personal login.
@Controller('tablets')
@Public()
export class TabletController {
  constructor(private db:DbService,private ledger:LedgerService){}
  private attempts=new Map<string,{until:number;count:number}>();

  private use<T>(req:Request,fn:(tx:Tx,ctx:BusinessContext,tablet:Tablet)=>Promise<T>,code?:string){
    const key=code??req.cookies?.[sessionCookie];
    if(typeof key!=='string'||!key||key.length>64) throw invalid();
    const digest=hash(key);
    return this.db.anonymous(async tx=>{
      await tx.execute(sql`select set_config('app.prep_key',${digest},true)`);
      const match=code?sql`code_hash=${digest}`:sql`session_hash=${digest}`;
      const [identity]=(await tx.execute<Tablet>(sql`select id,operator,business_id,station,label from prep_tablets
        where ${match} and expires>now() and revoked is null`)).rows;
      if(!identity) throw invalid();
      if(req.params.id && identity.id!==req.params.id) throw invalid();
      const {business_id:businessId,operator:userId}=identity;
      await tx.execute(sql`select set_config('app.user_id',${userId},true),set_config('app.business_id',${businessId},true)`);
      // Serialize code consumption and revocation with the operation authorized by the session.
      const lock=code?sql`for update`:sql`for share`;
      const active=await tx.execute(sql`select id from prep_tablets where id=${identity.id}
        and ${match} and expires>now() and revoked is null ${lock}`);
      if(!active.rowCount) throw invalid();
      const access=await resolveAccess(tx,userId,businessId);
      if(access?.categoryKey!=='hospitality'||access.role!=='dining_'+identity.station||
        !access.permissions.includes('dining.prepare')) throw invalid();
      return fn(tx,{businessId,userId,...access},identity);
    });
  }

  @Post('activate')
  @Header('Cache-Control','no-store')
  async pair(@Req() req:Request,@Res({passthrough:true}) res:Response,@Body(new ZodPipe(activate)) body:z.infer<typeof activate>){
    const ip=req.ip??'unknown',now=Date.now();
    for(const [k,v] of this.attempts) if(v.until<=now) this.attempts.delete(k);
    const window=this.attempts.get(ip)??{count:0,until:now+60000};
    if(++window.count>15) throw new ForbiddenException('Shumë tentativa. Provo pas një minute.');
    this.attempts.set(ip,window);
    const token=randomBytes(32).toString('hex');
    const result=await this.use(req,async(tx,ctx,t)=>{
      await tx.execute(sql`update prep_tablets set activated=now(),code_hash=null,session_hash=${hash(token)},
        expires=now()+interval '90 days' where id=${t.id}`);
      await this.ledger.audit(tx,ctx,'tablet_activate','prep_tablet',t.id);
      return {id:t.id,label:t.label,station:t.station};
    },body.code);
    res.cookie(sessionCookie,token,{...sessionOptions,maxAge:90*86400000});
    return result;
  }

  @Get('me')
  @Header('Cache-Control','no-store')
  me(@Req() req:Request){
    return this.use(req,async(_tx,_ctx,t)=>({id:t.id,label:t.label,station:t.station}));
  }

  @Get(':id/prep')
  @Header('Cache-Control','no-store')
  prep(@Req() req:Request){return this.use(req,readPrep);}

  @Post(':id/prep/dismiss')
  dismiss(@Req() req:Request,@Body(new ZodPipe(ticketVersion)) input:z.infer<typeof ticketVersion>){
    return this.use(req,(tx,ctx)=>dismissPrep(tx,ctx,this.ledger,input));
  }

  @Post(':id/prep/print')
  print(@Req() req:Request,@Body(new ZodPipe(printTicket)) input:z.infer<typeof printTicket>){
    return this.use(req,(tx,ctx)=>printPrep(tx,ctx,this.ledger,input));
  }
}
