import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Header, Headers, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import { createHash, randomBytes } from 'node:crypto';
import Decimal from 'decimal.js';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { BusinessGuard, Ctx, HospitalityOnly, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { loadVatStatus, vatActiveOn } from '../common/vat-status';
import { ZodPipe } from '../common/zod.pipe';
import { DbService, type Tx } from '../db/db.service';
import { LedgerService } from '../ledger/ledger.service';
import { CouponSchema, FiscalService, kosovoDate } from './fiscal.service';

import { Public } from '../auth/auth.guard';
import { allocatePaidPrep, syncPrep, type PrepLine } from './dining-prep';

const version = { id: z.uuid(), revision: z.number().int().positive() };
const period=z.object({start:z.iso.date(),end:z.iso.date(),environment:z.enum(['simulation','test','production'])})
  .refine(v=>v.start<=v.end && Date.parse(v.end)-Date.parse(v.start)<=365*86400000);
const transfer=z.object({...version,from:z.uuid(),to:z.uuid(),reason:z.string().trim().min(3).max(160)});
const printTicket = z.discriminatedUnion('action',[
  z.object({action:z.literal('claim'),...version,orderRevision:z.number().int().positive(),previous:z.uuid().nullable()}),
  z.object({action:z.literal('sent'),id:z.uuid(),printId:z.uuid()}),
]);
const menuItem = z.object({
  id:z.uuid(), category:z.string().trim().max(40), color:z.string().regex(/^#[a-fA-F0-9]{6}$/),
  position:z.number().int().min(0).max(9999), favorite:z.boolean(),
  station:z.enum(['none','kitchen','bar']).optional(),
  photo:z.string().max(60000).regex(/^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+=*$/).nullable().optional(),
});
const menuRows = sql`select i.id,i.code,i.name,
  case when i.kind='recipe' then (select count(*)::int from item_components where item_id=i.id) end as ingredients,
  i.sale_price as price,m.category,m.color,m.position,m.favorite,m.station,
  case when m.photo is not null then m.version end as "photoId"
  from items i left join dining_menu m on m.item_id=i.id and m.business_id=i.business_id
  where i.active and i.sale_price>0 order by m.position nulls last,i.name,i.id`;
const table = z.number().int().min(1).max(120);
const booking=z.union([
  z.object({id:z.uuid(),outcome:z.enum(['cancelled','seated'])}),
  z.object({table,guest:z.string().trim().min(1).max(70),party:z.number().int().min(1).max(99),
    starts:z.iso.datetime({local:true,precision:-1}).refine(s=>s.length===16),minutes:z.number().int().min(15).max(480)})
]);
const localTime=sql`(now() at time zone 'Europe/Belgrade')`;
const bookings=sql`select id,table_no as "table",guest,party,to_char(starts,'DD.MM.YYYY HH24:MI') as starts,
  to_char(ends,'HH24:MI') as ends from dining_bookings where outcome is null and ends>${localTime}`;
const newWaiter = z.object({
  name: z.string().normalize('NFC').trim().min(1).max(80).transform(name=>name.replace(/\s+/g,' ')),
  pin: z.string().regex(/^\d{6}$/, 'Shëno PIN me 6 shifra'),
}).strict();
const staff = z.object({ waiter: z.uuid(), pin: z.string().regex(/^\d{6}$/).optional(),
  badge: z.string().regex(/^[A-Za-z0-9_-]{16,96}$/).optional(), disable: z.boolean().optional() }).strict()
  .refine(v => v.disable ? !v.pin && !v.badge : !!v.pin, 'Shëno PIN me 6 shifra');
const login = z.object({ waiter: z.uuid(), code: z.string().min(1).max(96) }).strict();
const command = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start') }),
  z.object({ action: z.literal('save'), mobile:z.uuid().optional(), shift: z.uuid(), current: z.object(version).optional(), table, guests: z.number().int().min(1).max(99),
    note: z.string().trim().max(240), lines: z.array(z.object({ id: z.uuid(), qty: z.number().int().min(1).max(999), note:z.string().trim().max(100).optional() })).min(1).max(100) }),
  z.object({ action: z.literal('void'), ...version, reason: z.string().trim().min(3).max(240) }),
  z.object({ action:z.literal('merge'), ...version, source:z.object(version) }),
  z.object({ action: z.literal('pay'), take:z.record(z.uuid(),z.number().int().min(1).max(999)).optional(),
    cardPart:z.string().regex(/^\d{1,12}\.\d{2}$/).optional(), ...version, device: z.uuid(), payment: z.enum(['cash','card']), total: z.string().regex(/^\d+\.\d{2}$/) }),
  z.object({ action: z.literal('close'), shift: z.uuid(), counted: z.string().regex(/^\d{1,12}(\.\d{1,2})?$/) }),
]);
type Command = z.infer<typeof command>;
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const stale = () => new ConflictException('Porosia ose turni ndryshoi. Rifresko para se të vazhdosh.');
const environment = sql`coalesce((select environment from fiscal_settings where business_id=app_current_business()),'simulation')`;
const summaries = sql`select s.id,s.waiter,u.full_name as name,s.opened,s.closed,s.counted,s.environment,
  count(o.coupon_id)::int as receipts, count(o.id) filter(where o.finished is null)::int as pending,
  coalesce(sum(o.total-coalesce(o.card_part,0)) filter(where o.payment='cash'),0) as cash,
  coalesce(sum(case when o.payment='card' then o.total else o.card_part end),0) as card,
  s.counted-coalesce(sum(o.total-coalesce(o.card_part,0)) filter(where o.payment='cash'),0) as difference
  from dining_shifts s join users u on u.id=s.waiter left join dining_orders o on o.shift_id=s.id`;

@Controller('businesses/:businessId/dining')
@UseGuards(BusinessGuard)
@HospitalityOnly()
export class DiningController {
  constructor(private db: DbService, private fiscal: FiscalService, private ledger: LedgerService) {}

  private terminal(ctx: BusinessContext) {
    if (ctx.role !== 'dining_terminal') throw new ForbiddenException('Përdor llogarinë e dedikuar të terminalit.');
  }

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('dining.terminal', 'members.manage', 'fiscal.return')
  overview(@Ctx() ctx: BusinessContext) {
    const manager = ctx.permissions.includes('members.manage');
    const terminal = ctx.role === 'dining_terminal';
    return this.db.inBusiness(ctx.userId, ctx.businessId, async tx => {
      const staff = (await tx.execute(sql`select u.id,u.full_name as name,u.email is null as "terminalOnly",d.pin_hash is not null as enabled,
        d.badge_hash is not null as badge from business_members m join users u on u.id=m.user_id
        left join dining_staff d on d.waiter=m.user_id and d.business_id=m.business_id
        where m.business_id=${ctx.businessId} and m.role_key='cashier'
        and (${manager} or d.pin_hash is not null) order by u.full_name`)).rows;
      const shifts = terminal ? [] : (await tx.execute(sql`${summaries}
        group by s.id,u.full_name order by s.closed desc nulls first,s.opened desc limit 100`)).rows;
      const [config] = (await tx.execute(sql`select tables from dining_config`)).rows;
      const open=manager?(await tx.execute(sql`select id,revision,shift_id as "from",table_no as "table",total
        from dining_orders where finished is null order by table_no`)).rows:[];
      const reservations=manager?(await tx.execute(sql`${bookings} order by dining_bookings.starts,table_no`)).rows:[];
      return { reservations, open, staff, shifts, terminal, manager, tables: config?.tables ?? 0 };
    });
  }

  @Post('report')
  @RequirePermission('members.manage')
  report(@Ctx() ctx:BusinessContext,@Body(new ZodPipe(period)) input:z.infer<typeof period>) {
    return this.db.inBusiness(ctx.userId,ctx.businessId,async tx=>{
      const rows=await tx.execute(sql`with sales as (
        select o.*,s.waiter,u.full_name from dining_orders o join dining_shifts s on s.id=o.shift_id
        join users u on u.id=s.waiter where s.environment=${input.environment} and o.coupon_id is not null
        and o.finished>= (${input.start}::date::timestamp at time zone 'Europe/Belgrade')
        and o.finished< ((${input.end}::date+1)::timestamp at time zone 'Europe/Belgrade'))
        select case when grouping(waiter)=0 then 'Kamarierët' when grouping(table_no)=0 then 'Tavolinat' else 'Gjithsej' end as section,
          coalesce(full_name,table_no::text,'Të gjitha') as label,count(*) as qty,sum(total) as amount
          from sales group by grouping sets ((waiter,full_name),(table_no),())
        union all select 'Produktet',l->>'name',sum((l->>'quantity')::numeric),
          sum(round((l->>'quantity')::numeric*(l->>'unitPrice')::numeric,2))
          from sales cross join lateral jsonb_array_elements(lines) l group by l->>'itemId',l->>'name'
        order by section,amount desc,label`);
      return rows.rows;
    });
  }

  @Get('menu')
  @RequirePermission('members.manage')
  menu(@Ctx() ctx: BusinessContext) {
    return this.db.inBusiness(ctx.userId,ctx.businessId,async tx=>(await tx.execute(menuRows)).rows);
  }

  @Get('menu/:id/photo')
  @Header('Cache-Control','private, no-store')
  @RequirePermission('members.manage','fiscal.issue','dining.terminal')
  photo(@Ctx() ctx: BusinessContext,@Param('id',ParseUUIDPipe) id:string,@Headers('x-dining') token='') {
    const read = async (tx:Tx) => (await tx.execute(sql`select photo from dining_menu where item_id=${id}`)).rows[0] ?? {};
    return ctx.permissions.includes('members.manage') ? this.db.inBusiness(ctx.userId,ctx.businessId,read) : this.asWaiter(ctx,token,read);
  }

  @Post('menu')
  @RequirePermission('members.manage')
  saveMenu(@Ctx() ctx:BusinessContext,@Body(new ZodPipe(menuItem)) input:z.infer<typeof menuItem>) {
    return this.db.inBusiness(ctx.userId,ctx.businessId,async tx=>{
      if (!(await tx.execute(sql`select id from items where id=${input.id} and active and sale_price>0 for share`)).rowCount)
        throw new BadRequestException('Kontrollo artikullin.');
      const {photo,...settings}=input;
      await tx.execute(sql`insert into dining_menu (business_id,item_id,category,color,position,favorite,photo,station)
        values (${ctx.businessId},${input.id},${input.category},${input.color},${input.position},${input.favorite},${photo??null},${input.station??"none"})
        on conflict(business_id,item_id) do update set category=excluded.category,color=excluded.color,
        station=coalesce(${input.station??null},dining_menu.station),position=excluded.position,favorite=excluded.favorite,version=gen_random_uuid(),
        photo=case when ${photo!==undefined} then excluded.photo else dining_menu.photo end`);
      await tx.execute(sql`update dining_menu set color=${input.color} where category=${input.category} and color<>${input.color}`);
      await this.ledger.audit(tx,ctx,'dining_menu','item',input.id,settings);
      return {ok:true};
    });
  }

  @Post('booking')
  @RequirePermission('members.manage')
  reserve(@Ctx() ctx:BusinessContext,@Body(new ZodPipe(booking)) input:z.infer<typeof booking>){
    return this.db.inBusiness(ctx.userId,ctx.businessId,async tx=>{
      const [config]=(await tx.execute<{tables:number}>(sql`select tables from dining_config for update`)).rows;
      if('id' in input){
        const result=await tx.execute(sql`update dining_bookings set outcome=${input.outcome} where id=${input.id} and outcome is null
          and ends>${localTime} and (${input.outcome}='cancelled' or starts<=${localTime}+interval '1 hour')`);
        if(!result.rowCount) throw new ConflictException('Kontrollo orarin dhe gjendjen e rezervimit.');
        await this.ledger.audit(tx,ctx,input.outcome,'dining_booking',input.id,{});
      }else{
        if(!config || input.table>config.tables) throw new BadRequestException('Tavolina nuk ekziston.');
        const start=sql`${input.starts}::timestamp`,end=sql`${start}+${input.minutes}::int*interval '1 minute'`;
        const [row]=(await tx.execute<{id:string}>(sql`insert into dining_bookings(business_id,table_no,guest,party,starts,ends)
          select ${ctx.businessId},${input.table},${input.guest},${input.party},${start},${end}
          where ${start}>=date_trunc('minute',${localTime}) and not exists(
            select 1 from dining_bookings where table_no=${input.table} and outcome is null and starts<${end} and ends>${start})
          returning id`)).rows;
        if(!row) throw new ConflictException('Orari ka kaluar ose tavolina është rezervuar.');
        await this.ledger.audit(tx,ctx,'reserve','dining_booking',row.id,{table:input.table,starts:input.starts});
      }
      return {ok:true};
    });
  }

  @Post('tables')
  @RequirePermission('members.manage')
  configure(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(z.object({ tables: table }))) input: {tables: number}) {
    return this.db.inBusiness(ctx.userId, ctx.businessId, async tx => {
      await tx.execute(sql`insert into dining_config values (${ctx.businessId},${input.tables})
        on conflict(business_id) do update set tables=excluded.tables`);
      if ((await tx.execute(sql`select 1 from dining_orders where finished is null and table_no>${input.tables}`)).rowCount)
        throw new ConflictException('Ka porosi në tavolinat që po heq.');
      if((await tx.execute(sql`select 1 from dining_bookings where table_no>${input.tables} and outcome is null and ends>${localTime}`)).rowCount)
        throw new ConflictException('Tavolina ka rezervime aktive.');
      if((await tx.execute(sql`select 1 from dining_mobile where table_no>${input.tables} and expires>now()`)).rowCount)
        throw new ConflictException('Tavolina ka kod QR aktiv.');
      await this.ledger.audit(tx, ctx, 'dining_tables', 'business', ctx.businessId, input);
      return { ok: true };
    });
  }

  @Post('waiters')
  @RequirePermission('members.manage')
  async createWaiter(@Ctx() ctx:BusinessContext,@Body(new ZodPipe(newWaiter)) input:z.infer<typeof newWaiter>){
    const pinHash=await hash(input.pin);
    return this.db.inBusiness(ctx.userId,ctx.businessId,async tx=>{
      // Serialize duplicate-name checks even before the floor has been configured.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'waiter:'+ctx.businessId},0))`);
      const existing=await tx.execute(sql`select 1 from business_members m join users u on u.id=m.user_id
        where m.business_id=${ctx.businessId} and m.role_key='cashier' and lower(trim(u.full_name))=lower(${input.name})`);
      if(existing.rowCount) throw new ConflictException('Ky emër ekziston. Përdor edhe mbiemrin ose ndrysho PIN-in te kamarieri ekzistues.');
      const [user]=(await tx.execute<{id:string}>(sql`insert into users(full_name,email,password_hash)
        values(${input.name},null,null) returning id`)).rows;
      await tx.execute(sql`insert into business_members(business_id,user_id,role_key)
        values(${ctx.businessId},${user.id},'cashier')`);
      await tx.execute(sql`insert into dining_staff(business_id,waiter,pin_hash)
        values(${ctx.businessId},${user.id},${pinHash})`);
      await this.ledger.audit(tx,ctx,'dining_create','user',user.id,{terminalOnly:true});
      return {id:user.id};
    });
  }

  @Post('staff')
  @RequirePermission('members.manage')
  async enroll(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(staff)) input: z.infer<typeof staff>) {
    const pin = input.pin ? await hash(input.pin) : null;
    const badge = input.badge ? await hash(input.badge) : null;
    return this.db.inBusiness(ctx.userId, ctx.businessId, async tx => {
      if (!(await tx.execute(sql`select 1 from business_members where business_id=${ctx.businessId}
        and user_id=${input.waiter} and role_key='cashier' for share`)).rowCount) throw new BadRequestException('Zgjidh arkëtarin.');
      await tx.execute(sql`insert into dining_staff(business_id,waiter,pin_hash,badge_hash)
        values(${ctx.businessId},${input.waiter},${pin},${badge}) on conflict(business_id,waiter)
        do update set pin_hash=excluded.pin_hash,badge_hash=excluded.badge_hash,failures=0,locked_until=null`);
      await tx.execute(sql`delete from dining_sessions where waiter=${input.waiter}`);
      await this.ledger.audit(tx, ctx, 'dining_access', 'user', input.waiter, { enabled: !!pin, badge: !!badge });
      return { ok: true };
    });
  }

  @Post('login')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('dining.terminal')
  async enter(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(login)) input: z.infer<typeof login>) {
    this.terminal(ctx);
    const token = randomBytes(32).toString('hex');
    const ok = await this.db.inBusiness(ctx.userId, ctx.businessId, async tx => {
      const [s] = (await tx.execute<{pin_hash:string; badge_hash:string|null; blocked:boolean}>(sql`
        select d.pin_hash,d.badge_hash,d.locked_until>now() as blocked from dining_staff d
        join business_members m on m.user_id=d.waiter and m.business_id=d.business_id
        where d.waiter=${input.waiter} and m.role_key='cashier' for update of d`)).rows;
      if (!s?.pin_hash || s.blocked) return false;
      const key = input.code.length === 6 ? s.pin_hash : s.badge_hash;
      if (!key || !await verify(key, input.code)) {
        await tx.execute(sql`update dining_staff set failures=(failures+1)%5,
          locked_until=case when failures>=4 then now()+interval '5 minutes' end where waiter=${input.waiter}`);
        return false;
      }
      await tx.execute(sql`update dining_staff set failures=0,locked_until=null where waiter=${input.waiter}`);
      await tx.execute(sql`insert into dining_sessions values(${ctx.businessId},${ctx.userId},${input.waiter},${digest(token)},now()+interval '2 minutes')
        on conflict(business_id,terminal) do update set waiter=excluded.waiter,digest=excluded.digest,expires=excluded.expires`);
      await this.ledger.audit(tx, ctx, 'dining_login', 'user', input.waiter);
      return true;
    });
    if (!ok) throw new ForbiddenException('Kodi është i pasaktë ose hyrja është bllokuar përkohësisht.');
    return { token };
  }

  @Post('lock')
  @RequirePermission('dining.terminal')
  async lock(@Ctx() ctx: BusinessContext, @Headers('x-dining') token = '') {
    this.terminal(ctx);
    await this.db.inBusiness(ctx.userId, ctx.businessId, tx => tx.execute(sql`delete from dining_sessions
      where terminal=${ctx.userId} and digest=${digest(token)}`));
    return { ok: true };
  }

  private asWaiter<T>(ctx: BusinessContext, token: string, fn: (tx: Tx, actor: BusinessContext) => Promise<T>, renew = false) {
    // Personal accounts act only as themselves. A shared terminal always needs a waiter session.
    if (ctx.role !== 'dining_terminal') {
      if (token || !ctx.permissions.includes('fiscal.issue')) throw new ForbiddenException();
      return this.db.inBusiness(ctx.userId, ctx.businessId, tx => fn(tx, ctx));
    }
    return this.db.inBusiness(ctx.userId, ctx.businessId, async tx => {
      const [session] = (await tx.execute<{waiter:string}>(sql`select s.waiter from dining_sessions s
        join business_members m on m.user_id=s.waiter and m.business_id=s.business_id
        where terminal=${ctx.userId} and digest=${digest(token)} and expires>now() and m.role_key='cashier'
        for update of s`)).rows;
      if (!session) throw new ForbiddenException('Hyr përsëri me kodin personal.');
      if (renew) await tx.execute(sql`update dining_sessions set expires=now()+interval '2 minutes' where terminal=${ctx.userId}`);
      await tx.execute(sql`select set_config('app.user_id',${session.waiter},true)`);
      return fn(tx, { businessId: ctx.businessId, userId: session.waiter, role: 'cashier', permissions: ['fiscal.issue'] });
    });
  }

  @Post('transfer')
  @RequirePermission('members.manage')
  transfer(@Ctx() ctx:BusinessContext,@Body(new ZodPipe(transfer)) input:z.infer<typeof transfer>) {
    return this.db.inBusiness(ctx.userId,ctx.businessId,async tx=>{
      await tx.execute(sql`select tables from dining_config for update`);
      const change=await tx.execute(sql`update dining_orders o set shift_id=dest.id,revision=revision+1
        from dining_shifts src,dining_shifts dest
        where src.id=o.shift_id and src.id=${input.from} and dest.id=${input.to} and src.id<>dest.id
        and src.closed is null and dest.closed is null and src.environment=dest.environment
        and o.id=${input.id} and o.revision=${input.revision} and o.finished is null`);
      if(!change.rowCount) throw stale();
      await this.ledger.audit(tx,ctx,'transfer','dining_order',input.id,input);
      return {ok:true};
    });
  }

  @Post('active')
  @RequirePermission('dining.terminal')
  active(@Ctx() ctx: BusinessContext, @Headers('x-dining') token = '') {
    return this.asWaiter(ctx, token, async () => ({ ok: true }), true);
  }

  @Get('prep')
  @Header('Cache-Control','private, no-store')
  @RequirePermission('dining.prepare')
  prep(@Ctx() ctx:BusinessContext) {
    return this.db.inBusiness(ctx.userId,ctx.businessId,async tx=>(await tx.execute(sql`
      select p.id,p.print_id as "printId",p.print_sent as "printSent",o.revision as "orderRevision",
        s.environment,p.station,p.name,p.qty,p.status,p.version,p.note,p.created,o.table_no as "table",
        o.note as "orderNote",u.full_name as waiter,o.coupon_id is not null as paid
      from dining_prep p join dining_orders o on o.id=p.order_id
      join dining_shifts s on s.id=o.shift_id join users u on u.id=s.waiter
      where p.status not in ('served','dismissed') order by p.created,p.id`)).rows);
  }

  // Claim before dispatch. If delivery is uncertain only an explicit reprint can replace the claim.
  @Post('prep/print')
  @RequirePermission('dining.prepare')
  printPrep(@Ctx() ctx:BusinessContext,@Body(new ZodPipe(printTicket)) input:z.infer<typeof printTicket>) {
    return this.db.inBusiness(ctx.userId,ctx.businessId,async tx=>{
      const [row]=(await tx.execute(input.action==='claim'
        ? sql`update dining_prep p set print_id=gen_random_uuid(),print_sent=false
            from dining_orders o where o.id=p.order_id and o.revision=${input.orderRevision}
            and p.id=${input.id} and p.version=${input.revision} and p.status not in ('served','dismissed')
            and p.print_id is not distinct from ${input.previous}::uuid returning p.print_id as "printId"`
        : sql`update dining_prep set print_sent=true where id=${input.id} and print_id=${input.printId}
            and not print_sent returning print_id as "printId"`)).rows;
      if(!row) throw new ConflictException('Porosia ose printimi ndryshoi. Kontrollo gjendjen para riprovimit.');
      await this.ledger.audit(tx,ctx,input.action==='sent'?'print_sent':'print_claim','dining_prep',input.id,row);
      return row;
    });
  }

  @Post('prep')
  @RequirePermission('dining.prepare')
  advance(@Ctx() ctx:BusinessContext,@Body(new ZodPipe(z.object(version))) input:{id:string;revision:number}) {
    return this.db.inBusiness(ctx.userId,ctx.businessId,async tx=>{
      const [row]=(await tx.execute(sql`update dining_prep set version=version+1,status=case status
        when 'new' then 'working' when 'working' then 'ready' when 'ready' then 'served' when 'cancelled' then 'dismissed' end
        where id=${input.id} and version=${input.revision} and status not in ('served','dismissed') returning status`)).rows;
      if(!row) throw new ConflictException('Porosia ka ndryshuar. Kontrollo gjendjen e re.');
      await this.ledger.audit(tx,ctx,'advance','dining_prep',input.id,row);
      return row;
    });
  }

  @Post('mobile')
  @RequirePermission('dining.terminal','fiscal.issue')
  mobile(@Ctx() ctx:BusinessContext,@Headers('x-dining') token='',
    @Body(new ZodPipe(z.object({table,shift:z.uuid(),dismiss:z.uuid().optional()}))) input:{table:number;shift:string;dismiss?:string}){
    return this.asWaiter(ctx,token,async(tx,actor)=>{
      const [config]=(await tx.execute<{tables:number}>(sql`select tables from dining_config for update`)).rows;
      if(!config || config.tables<input.table || !(await tx.execute(sql`select 1 from dining_shifts
        where id=${input.shift} and waiter=${actor.userId} and closed is null and environment=${environment}`)).rowCount) throw stale();
      if(input.dismiss){
        await tx.execute(sql`delete from dining_mobile where id=${input.dismiss} and shift_id=${input.shift}`);
        return {ok:true};
      }
      if((await tx.execute(sql`select 1 from dining_orders where table_no=${input.table} and finished is null`)).rowCount) throw stale();
      const key=randomBytes(32).toString('hex');
      const issued=await tx.execute(sql`insert into dining_mobile(business_id,table_no,shift_id,digest,expires)
        values(${ctx.businessId},${input.table},${input.shift},${digest(key)},now()+interval '15 minutes')
        on conflict(business_id,table_no) do update set shift_id=excluded.shift_id,id=gen_random_uuid(),digest=excluded.digest,
          expires=excluded.expires,lines=null where dining_mobile.expires<now() or
          (dining_mobile.shift_id=excluded.shift_id and dining_mobile.lines is null)`);
      if(!issued.rowCount) throw new ConflictException('Ka një kod aktiv ose kërkesë në pritje.');
      return {key,business:ctx.businessId};
    });
  }

  @Get('floor')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('dining.terminal', 'fiscal.issue')
  floor(@Ctx() ctx: BusinessContext, @Headers('x-dining') token = '') {
    return this.asWaiter(ctx, token, async (tx, actor) => {
      const [config] = (await tx.execute(sql`select ${environment} as environment,coalesce((select tables from dining_config),0) as tables,
        (select full_name from users where id=${actor.userId}) as operator`)).rows;
      const [shift] = (await tx.execute(sql`${summaries} where s.waiter=${actor.userId} and s.closed is null group by s.id,u.full_name`)).rows;
      const orders = (await tx.execute(sql`select o.table_no as "table",u.full_name as name,o.guests,o.opened,
        case when s.waiter=${actor.userId} then (select string_agg(p.qty::text||' × '||p.name,', ')
          from dining_prep p where p.order_id=o.id and p.status='ready') end as ready,
        case when s.waiter=${actor.userId} then json_build_object('id',o.id,'revision',o.revision,'lines',o.lines,'note',o.note,'total',o.total::text) end as mine
        from dining_orders o join dining_shifts s on s.id=o.shift_id join users u on u.id=s.waiter where o.finished is null`)).rows;
      const devices = (await tx.execute(sql`select id,name from fiscal_devices where active and environment=${environment} order by name`)).rows;
      const menu = (await tx.execute(sql`with popular as (
        select line->>'itemId' id,sum((line->>'quantity')::numeric) qty
        from dining_orders cross join lateral jsonb_array_elements(lines) line
        where coupon_id is not null and finished>=now()-interval '30 days'
        group by 1 order by qty desc,1 limit 12)
        select m.*,p.qty as sold from (${menuRows}) m left join popular p on p.id=m.id::text
        order by m.position nulls last,m.name,m.id`)).rows;
      const paid = (await tx.execute(sql`select o.coupon_id as id, o.table_no as "table",o.total,case when o.card_part is null then o.payment else 'mixed' end as payment,c.coupon_no as number
        from dining_orders o join dining_shifts s on s.id=o.shift_id join fiscal_coupons c on c.id=o.coupon_id
        where s.waiter=${actor.userId} and s.closed is null order by o.finished desc`)).rows;
      const reservations=(await tx.execute(sql`${bookings} and starts<${localTime}+interval '12 hours' order by dining_bookings.starts`)).rows;
      const mobile=shift?(await tx.execute(sql`select table_no as "table",id,lines from dining_mobile where shift_id=${shift.id}
        and expires>now() `)).rows:[];
      return { mobile, reservations, ...config, shift: shift ?? null, orders, devices, menu, paid };
    });
  }

  @Post('order')
  @RequirePermission('dining.terminal', 'fiscal.issue')
  async order(@Ctx() ctx: BusinessContext, @Headers('x-dining') token = '',
    @Body(new ZodPipe(command)) input: Command) {
    const result = await this.asWaiter(ctx, token, async (tx, actor) => {
      // Serialize table changes, payments and shift closures for this floor.
      const [config] = (await tx.execute<{tables:number; env:string}>(sql`select tables,${environment} as env from dining_config for update`)).rows;
      if (!config) throw new BadRequestException('Konfiguro tavolinat.');
      const [shift] = (await tx.execute<{id:string;environment:string}>(sql`select id,environment from dining_shifts
        where waiter=${actor.userId} and closed is null for update`)).rows;
      if (input.action === 'start') {
        if (shift) throw stale();
        const [row] = (await tx.execute<{id:string}>(sql`insert into dining_shifts(business_id,waiter,environment)
          values(${ctx.businessId},${actor.userId},${environment}) returning id`)).rows;
        await this.ledger.audit(tx, actor, 'open', 'dining_shift', row.id, { terminal: ctx.userId });
        return {};
      }
      if (!shift) throw stale();
      if (input.action === 'close') {
        if (input.shift !== shift.id) throw stale();
        if ((await tx.execute(sql`select 1 from dining_orders where shift_id=${shift.id} and finished is null`)).rowCount)
          throw new ConflictException('Ka tavolina të hapura. Përfundo porositë para mbylljes.');
        await tx.execute(sql`select 1 from dining_mobile where shift_id=${shift.id} for update`);
        if((await tx.execute(sql`select 1 from dining_mobile where shift_id=${shift.id} and expires>now() and lines is not null for update`)).rowCount)
          throw new ConflictException('Shqyrto porositë QR para mbylljes.');
        await tx.execute(sql`delete from dining_mobile where shift_id=${shift.id}`);
        await tx.execute(sql`update dining_shifts set closed=now(),counted=${input.counted} where id=${shift.id}`);
        await this.ledger.audit(tx, actor, 'close', 'dining_shift', shift.id, { counted: input.counted, terminal: ctx.userId });
        return {};
      }
      const current = input.action === 'save' ? input.current : input;
      const [order] = current ? (await tx.execute<{id:string;total:string;lines:(PrepLine & {unitPrice:string;tax:string;unit:string})[]}>(sql`
        select id,total,lines from dining_orders where id=${current.id} and shift_id=${shift.id}
        and revision=${current.revision} and finished is null for update`)).rows : [];
      if (current && !order) throw stale();
      if (input.action === 'void') {
        await tx.execute(sql`update dining_prep set status='cancelled',print_id=null,print_sent=false,version=version+1 where order_id=${input.id}
          and status in ('new','working','ready')`);
        await tx.execute(sql`update dining_orders set finished=now(),reason=${input.reason} where id=${input.id}`);
        await this.ledger.audit(tx, actor, 'void', 'dining_order', input.id, { reason: input.reason, terminal: ctx.userId });
        return {};
      }
      if (shift.environment !== config.env) throw new ConflictException('Mjedisi fiskal ndryshoi. Rikthe mjedisin e turnit.');
      if (input.action === 'save') {
        if (input.shift !== shift.id) throw stale();
        if (input.table > config.tables || (await tx.execute(sql`select 1 from dining_orders where table_no=${input.table}
          and finished is null and id is distinct from ${order?.id ?? null}::uuid`)).rowCount)
          throw new ConflictException('Tavolina nuk është e lirë.');
        const [request]=(await tx.execute<{id:string;shift_id:string;lines:unknown}>(sql`select id,shift_id,lines from dining_mobile
          where table_no=${input.table} and expires>now() for update`)).rows;
        if(input.mobile && (!request?.lines || request.id!==input.mobile || request.shift_id!==shift.id)) throw stale();
        if(request && !input.mobile) throw new ConflictException('Anulo kodin QR ose shqyrto kërkesën para ruajtjes.');
        await tx.execute(sql`delete from dining_mobile where table_no=${input.table}`);
        const catalog = (await tx.execute<{id:string; name:string; unit:string; price:string; vat:string}>(sql`
          select id,name,unit,sale_price as price,vat_rate as vat from items where active
          and (kind<>'recipe' or exists(select 1 from item_components where item_id=items.id)) and sale_price>0
          and id in (${sql.join(input.lines.map(l => sql`${l.id}::uuid`),sql`,`)}) for share`)).rows;
        if (catalog.length !== input.lines.length) throw new BadRequestException('Kontrollo artikujt e porosisë.');
        const vat = vatActiveOn(await loadVatStatus(tx, ctx.businessId), kosovoDate(new Date()));
        let total = new Decimal(0);
        const lines = input.lines.map(l => {
          const item = catalog.find(i => i.id === l.id)!;
          const amount = new Decimal(item.price).mul(l.qty).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
          if (!amount.isPositive() || amount.isZero()) throw new BadRequestException('Çmimi është shumë i vogël.');
          total = total.plus(amount);
          return { ...(l.note ? {note:l.note} : {}), itemId: l.id, name: item.name, unit: item.unit, unitPrice: item.price, quantity: String(l.qty),
            tax: vat ? String(Number(item.vat)) : 'exempt' };
        });
        const data = JSON.stringify(lines);
        const sum = total.toFixed(2);
        const [row] = (await tx.execute<{id:string}>(order ? sql`update dining_orders set table_no=${input.table},guests=${input.guests},
          note=${input.note},lines=${data}::jsonb,total=${sum},revision=revision+1 where id=${order.id} returning id`
          : sql`insert into dining_orders(business_id,shift_id,table_no,guests,note,lines,total)
          values(${ctx.businessId},${shift.id},${input.table},${input.guests},${input.note},${data}::jsonb,${sum}) returning id`)).rows;
        await syncPrep(tx,ctx.businessId,row.id,(order?.lines??[]) as PrepLine[],lines);
        await this.ledger.audit(tx, actor, 'save', 'dining_order', row.id, { terminal: ctx.userId, table: input.table, total: sum, items: input.lines });
        return {};
      }
      if (!order) throw stale();
      if (input.action === 'merge') {
        const [source]=(await tx.execute<{lines:typeof order.lines}>(sql`select lines from dining_orders
          where id=${input.source.id} and revision=${input.source.revision} and shift_id=${shift.id}
          and finished is null and id<>${order.id} for update`)).rows;
        if(!source) throw stale();
        const lines=order.lines.slice();
        for(const line of source.lines) {
          const old=lines.find(l=>l.itemId===line.itemId);
          if(!old) { lines.push(line); continue; }
          const qty=Number(old.quantity)+Number(line.quantity);
          if(old.unitPrice!==line.unitPrice || old.tax!==line.tax || old.name!==line.name || old.unit!==line.unit ||
             old.note!==line.note || qty>999 || new Decimal(line.unitPrice).decimalPlaces()>2)
            throw new ConflictException('Kontrollo çmimet, sasitë dhe shënimet e artikujve të njëjtë.');
          old.quantity=String(qty);
        }
        const changed=await tx.execute(sql`update dining_orders o set guests=o.guests+s.guests,
          lines=${JSON.stringify(lines)}::jsonb,total=o.total+s.total,note=concat_ws(' · ',nullif(o.note,''),nullif(s.note,'')),
          revision=o.revision+1 from dining_orders s where o.id=${order.id} and s.id=${input.source.id}
          and o.guests+s.guests<=99 and length(o.note)+length(s.note)<=237`);
        if(!changed.rowCount || lines.length>100) throw new BadRequestException('Tejkalohet kufiri i porosisë.');
        await tx.execute(sql`update dining_prep set order_id=${order.id},version=version+1 where order_id=${input.source.id}`);
        await tx.execute(sql`update dining_orders set finished=now(),reason=${'Bashkuar me '+order.id} where id=${input.source.id}`);
        await this.ledger.audit(tx,actor,'merge','dining_order',order.id,{source:input.source,terminal:ctx.userId});
        return {};
      }
      if(input.total!==order.total) throw stale();
      const paid:typeof order.lines=[], rest:typeof order.lines=[];
      let due=new Decimal(0), balance=new Decimal(0);
      for(const l of order.lines) {
        const n=Number(l.quantity), q=input.take ? input.take[l.itemId]??0 : n;
        if(q>n) throw stale();
        if(q) paid.push({...l,quantity:String(q)});
        if(q<n) rest.push({...l,quantity:String(n-q)});
        due=due.plus(new Decimal(l.unitPrice).mul(q).toDecimalPlaces(2,Decimal.ROUND_HALF_UP));
        balance=balance.plus(new Decimal(l.unitPrice).mul(n-q).toDecimalPlaces(2,Decimal.ROUND_HALF_UP));
      }
      if(!paid.length || (input.take && paid.length!==Object.keys(input.take).length) || !due.plus(balance).eq(order.total))
        throw new BadRequestException('Kontrollo sasitë dhe rrumbullakimin e ndarjes.');
      const card=new Decimal(input.cardPart??0);
      if(input.cardPart && (input.payment!=='cash'||card.isZero()||card.gte(due))) throw stale();
      const payments=[{kind:input.payment,amount:due.minus(card).toFixed(2)}];
      if(input.cardPart) payments.push({kind:'card',amount:input.cardPart});
      const sale = CouponSchema.safeParse({ deviceId: input.device, items: paid, payments });
      if (!sale.success) throw new BadRequestException('Kontrollo emrin, njësinë dhe çmimin e artikujve para pagesës.');
      const couponId = await this.fiscal.issueSaleTx(tx, actor, sale.data);
      if(rest.length) {
        const [receipt]=(await tx.execute<{id:string}>(sql`insert into dining_orders(business_id,shift_id,table_no,guests,note,lines,total,coupon_id,payment,finished,opened,card_part)
          select business_id,shift_id,table_no,guests,note,${JSON.stringify(paid)}::jsonb,${due.toFixed(2)},${couponId},
          ${input.payment},now(),opened,${input.cardPart??null} from dining_orders where id=${order.id} returning id`)).rows;
        await allocatePaidPrep(tx,order.id,receipt.id,paid);
        await tx.execute(sql`update dining_orders set lines=${JSON.stringify(rest)}::jsonb,total=${balance.toFixed(2)},revision=revision+1 where id=${order.id}`);
      } else await tx.execute(sql`update dining_orders set card_part=${input.cardPart??null},coupon_id=${couponId},payment=${input.payment},finished=now() where id=${order.id}`);
      await this.ledger.audit(tx, actor, 'pay', 'dining_order', order.id, { terminal: ctx.userId, couponId });
      return { couponId, actor };
    }, true);
    if ('actor' in result && result.actor) {
      await this.fiscal.sendPendingSafe(result.actor);
      return { couponId: result.couponId };
    }
    return { ok: true };
  }

  private receipt(ctx: BusinessContext, token: string, id: string) {
    return this.asWaiter(ctx, token, async (tx, actor) => {
      if (!(await tx.execute(sql`select 1 from dining_orders o join dining_shifts s on s.id=o.shift_id
        where o.coupon_id=${id} and s.waiter=${actor.userId} and s.closed is null`)).rowCount)
        throw new ForbiddenException();
      return actor;
    });
  }

  @Get('coupons/:id')
  @Header('Cache-Control','private, no-store')
  @RequirePermission('dining.terminal', 'fiscal.issue')
  async get(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Headers('x-dining') token = '') {
    return this.fiscal.get(await this.receipt(ctx, token, id), id);
  }

  @Post('coupons/:id/prints')
  @RequirePermission('dining.terminal', 'fiscal.issue')
  async print(@Ctx() ctx: BusinessContext, @Param('id', ParseUUIDPipe) id: string, @Headers('x-dining') token = '') {
    return this.fiscal.recordPrint(await this.receipt(ctx, token, id), id);
  }
}

const guestRequest=z.object({business:z.uuid(),key:z.string().regex(/^[a-f0-9]{64}$/),
  lines:z.array(z.object({id:z.uuid(),qty:z.number().int().min(1).max(30)})).min(1).max(50).optional()});

@Controller('dining-guest')
export class GuestController {
  constructor(private db:DbService){}
  @Post()
  @Public()
  @Header('Cache-Control','no-store')
  submit(@Body(new ZodPipe(guestRequest)) input:z.infer<typeof guestRequest>){
    return this.db.anonymous(async tx=>{
      await tx.execute(sql`select set_config('app.business_id',${input.business},true)`);
      const [invite]=(await tx.execute(sql`select m.id,m.table_no from dining_mobile m join dining_shifts s on s.id=m.shift_id
        where m.digest=${digest(input.key)} and m.expires>now() and m.lines is null and s.closed is null
        for update of m`)).rows;
      if(!invite) throw new ForbiddenException('Kodi ka skaduar ose është përdorur.');
      const menu=(await tx.execute<{id:string;name:string;price:string;category:string}>(sql`select i.id,i.name,i.sale_price as price,m.category
        from dining_menu m join items i on m.item_id=i.id where i.active and i.sale_price>0
        and (i.kind<>'recipe' or exists(select 1 from item_components where item_id=i.id))
        order by m.category,m.position,i.name`)).rows;
      if(!input.lines) return {table:invite.table_no,menu};
      if(new Set(input.lines.map(l=>l.id)).size!==input.lines.length || input.lines.some(l=>!menu.some(i=>i.id===l.id)))
        throw new BadRequestException('Rifresko menynë.');
      await tx.execute(sql`update dining_mobile set lines=${JSON.stringify(input.lines)}::jsonb,expires=now()+interval '30 minutes'
        where id=${invite.id}`);
      return {ok:true};
    });
  }
}
