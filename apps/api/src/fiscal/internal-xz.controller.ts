import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Header, NotFoundException, Post, Query, StreamableFile, UseGuards } from '@nestjs/common';
import { createHash } from 'node:crypto';
import Decimal from 'decimal.js';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { BusinessGuard, Ctx, RequirePermission, type BusinessContext } from '../businesses/business-access';
import { ZodPipe } from '../common/zod.pipe';
import { DbService, type Tx } from '../db/db.service';
import { fiscalInternalZ } from '../db/schema';
import { LedgerService } from '../ledger/ledger.service';
import { renderPdf } from '../exports/pdf';
import { kosovoDate } from './fiscal.service';

const Filter = z.object({ registerId: z.uuid(), date: z.iso.date(), environment: z.enum(['simulation','test','production']) });
type Filter = z.infer<typeof Filter>;
const Close = Filter.extend({ revision: z.string().length(64), confirm: z.literal(true) });
const Export = Filter.extend({ kind: z.enum(['X','Z']), revision: z.string().length(64) });
type Line = [string, string];
type Part = { title: string; lines: Line[] };
type Report = Filter & { name: string; nui: string | null; register: string; at: string; operator: string;
  revision: string; number: number | null; count: number; total: string; pending: number; rejected: number; parts: Part[] };
type Entry = { no: number; type: 'sale'|'return'|'cancel'; status: 'sent'|'pending'|'rejected'; total: string; discount: string;
  payments: {kind: string; amount: string}[]; groups: {letter: string; net: string; vat: string; gross: string}[] };
type Input = { name: string; nui: string | null; register: string; operator: string;
  entries: Entry[]; opening: string; added: string; removed: string; cash: string; turnover: string; taxes: string };
const payments: Record<string,string> = { cash:'Para në dorë', card:'Kartelë', voucher:'Kupon', cheque:'Çek', crypto:'Kriptovalutë', other:'Tjetër' };
const labels = /* SEF */ { simulation:'Simulim', test:'Test', production:'Prodhim' };
const money = (v: Decimal.Value) => new Decimal(v).toFixed(2).replace('.', ',') + ' €';
const zero = () => new Decimal(0);

function summarize(q: Filter, data: Input): Report {
  const { operator, ...values } = data;
  const revision = createHash('sha256').update(JSON.stringify([q.registerId, q.date, q.environment, values])).digest('hex');
  const amounts = { sale: zero(), return: zero(), cancel: zero() };
  const counts = { sale: 0, return: 0, cancel: 0, sent: 0, rejected: 0, pending: 0 };
  const paid = new Map<string, Decimal>([['cash', zero()], ['card', zero()]]);
  const groups = ['A','C','D','E'].map((letter,i) => ({ letter, label: ['A · Përjashtuar','C · 0%','D · 8%','E · 18%'][i], net: zero(), vat: zero(), gross: zero() }));
  let discount = zero();
  for (const row of data.entries) {
    const sign = row.type === 'sale' ? 1 : -1;
    counts[row.type]++;
    counts[row.status]++;
    amounts[row.type] = amounts[row.type].plus(row.total);
    if (sign === 1) discount = discount.plus(row.discount);
    for (const p of row.payments) paid.set(p.kind, (paid.get(p.kind) ?? zero()).plus(new Decimal(p.amount).mul(sign)));
    for (const g of row.groups) {
      const t = groups.find(x => x.letter === g.letter)!;
      for (const k of ['net','vat','gross'] as const) t[k] = t[k].plus(new Decimal(g[k]).mul(sign));
    }
  }
  const total = amounts.sale.minus(amounts.return).minus(amounts.cancel);
  const sumTax = groups.reduce((a,g) => a.plus(g.vat), zero());
  const balance = new Decimal(data.opening).plus(data.added).minus(data.removed).plus(data.cash);
  const n = data.entries.length;
  const parts: Part[] = [
    { title: 'Kuponët e lëshuar', lines: [
      ['Gjithsej', String(n)], ['I pari / i fundit', n ? data.entries[0].no + ' / ' + data.entries[n-1].no : '—'],
      ['Shitje para zbritjeve (' + counts.sale + ')', money(amounts.sale.plus(discount))],
      ['Zbritje në shitje', money(discount.neg())], ['Shitje pas zbritjeve', money(amounts.sale)],
      ['Kthime (' + counts.return + ')', money(amounts.return.neg())], ['Anulime (' + counts.cancel + ')', money(amounts.cancel.neg())],
      ['Qarkullimi neto me TVSH', money(total)],
    ] },
    { title: 'Pagesat neto', lines: Array.from(paid, ([kind,v]) => [payments[kind] ?? kind, money(v)] as Line) },
    { title: 'Arka sipas librit', lines: [
      ['Saldo në hapje', money(data.opening)], ['Kuponë me para në dorë', money(data.cash)],
      ['Hyrje të tjera', money(data.added)], ['Dalje të tjera', money(new Decimal(data.removed).neg())], ['Gjendja e pritshme', money(balance)],
    ] },
    { title: 'TVSH sipas normës', lines: [
      ...groups.flatMap(g => [[g.label + ' · baza', money(g.net)], ['TVSH ' + g.letter, money(g.vat)]] as Line[]),
      ['Gjithsej pa TVSH', money(total.minus(sumTax))], ['TVSH gjithsej', money(sumTax)],
    ] },
    { title: q.environment === 'simulation' ? 'Simulimi' : 'Transmetimi te ATK', lines: [
      [q.environment === 'simulation' ? 'Simuluar' : 'Me nr. transaksioni', String(counts.sent)],
      ['Në pritje', String(counts.pending)], ['Refuzuar', String(counts.rejected)],
    ] },
    { title: 'Kumulativ deri në këtë datë', lines: [['Qarkullimi me TVSH', money(data.turnover)], ['TVSH', money(data.taxes)]] },
  ];
  return { ...q, revision, number: null, count: n, total: total.toFixed(2), pending: counts.pending, rejected: counts.rejected,
    operator, register: data.register, name: data.name, nui: data.nui, at: new Date().toISOString(), parts };
}

// A single PostgreSQL statement gives both the journal and coupons the same visibility snapshot.
// Shared drawers include ordinary non-coupon movements once, excluding coupons from other environments.
async function current(tx: Tx, ctx: BusinessContext, q: Filter) {
  const [data] = (await tx.execute<Input>(sql`
    with drawer as (
      select * from cash_registers where business_id=${ctx.businessId} and id=${q.registerId}
    ), coupons as (
      select c.*, case when c.type='sale' then 1 else -1 end as direction
      from fiscal_coupons c join fiscal_devices d on d.id=c.device_id join drawer r on r.id=d.cash_register_id
      where c.date<=${q.date} and c.environment=${q.environment}
    ), movements as (
      select e.date, l.debit-l.credit as amount, f.id is not null as coupon
      from journal_lines l join journal_entries e on e.id=l.entry_id join drawer r on r.ledger_account_id=l.account_id
      left join fiscal_coupons f on f.journal_entry_id=e.id
      where e.status='posted' and e.date<=${q.date} and (f.id is null or f.environment=${q.environment})
    )
    select b.name,b.nui,r.name as register,u.full_name as operator,
      coalesce((select jsonb_agg(jsonb_build_object('no',coupon_no,'type',type,'status',status,'total',total::text,
        'discount',total_discount::text,'payments',payments,'groups',tax_groups) order by coupon_no)
        from coupons where date=${q.date}), '[]'::jsonb) as entries,
      coalesce((select sum(amount) from movements where date<${q.date}),0)::text as opening,
      coalesce((select sum(amount) from movements where date=${q.date} and coupon),0)::text as cash,
      coalesce((select sum(amount) from movements where date=${q.date} and not coupon and amount>0),0)::text as added,
      coalesce((select -sum(amount) from movements where date=${q.date} and not coupon and amount<0),0)::text as removed,
      coalesce((select sum(total*direction) from coupons),0)::text as turnover,
      coalesce((select sum(total_tax*direction) from coupons),0)::text as taxes
    from drawer r join businesses b on b.id=r.business_id join users u on u.id=${ctx.userId}
    where exists(select 1 from fiscal_devices where cash_register_id=r.id and environment=${q.environment})
  `)).rows;
  if (!data) throw new NotFoundException('Arka nuk u gjet në këtë mjedis.');
  return summarize(q, data);
}

@Controller('businesses/:businessId/fiscal/internal')
@UseGuards(BusinessGuard)
@RequirePermission('fiscal.read')
export class InternalXZController {
  constructor(private readonly dbs: DbService, private readonly ledger: LedgerService) {}

  private async reports(tx: Tx, ctx: BusinessContext, q: Filter) {
    if (!ctx.permissions.includes('cash.read') || !ctx.permissions.includes('fiscal.read')) throw new ForbiddenException();
    if (q.date > kosovoDate(new Date())) throw new BadRequestException('Zgjidh sot ose një ditë të kaluar.');
    const [row] = (await tx.execute<{snapshot: Report}>(sql`select snapshot from fiscal_internal_z
      where business_id=${ctx.businessId} and register_id=${q.registerId} and environment=${q.environment} and report_date=${q.date}`)).rows;
    return { x: await current(tx, ctx, Filter.parse(q)), z: row?.snapshot ?? null };
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  read(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(Filter)) q: Filter) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, tx => this.reports(tx, ctx, q));
  }

  @Post('close')
  async close(@Ctx() ctx: BusinessContext, @Body(new ZodPipe(Close)) q: z.infer<typeof Close>) {
    if (!ctx.permissions.includes('fiscal.return')) throw new ForbiddenException();
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('fiscal_coupon:' || ${ctx.businessId}))`);
      const { x, z: previous } = await this.reports(tx, ctx, q);
      if (previous) throw new ConflictException('Raporti Z është ruajtur më parë. Rifresko faqen.');
      if (q.revision !== x.revision) throw new ConflictException('Të dhënat ndryshuan. Rifresko raportin X para mbylljes.');
      const [{ number }] = (await tx.execute<{number:number}>(sql`select coalesce(max(number),0)+1 as number
        from fiscal_internal_z where business_id=${ctx.businessId} and environment=${q.environment}`)).rows;
      const z = { ...x, number };
      const [row] = await tx.insert(fiscalInternalZ).values({ businessId: ctx.businessId, registerId: q.registerId,
        reportDate: q.date, environment: q.environment, closedBy: ctx.userId, closedAt: new Date(x.at), snapshot: z, number })
        .returning({ id: fiscalInternalZ.id });
      await this.ledger.audit(tx, ctx, 'close', 'fiscal_internal_z', row.id, { ...q, number, total: z.total });
      return { x, z };
    });
  }

  @Get('pdf')
  @Header('Cache-Control', 'no-store')
  @Header('Content-Disposition', 'attachment; filename="raport-arke.pdf"')
  async download(@Ctx() ctx: BusinessContext, @Query(new ZodPipe(Export)) q: z.infer<typeof Export>) {
    const pair = await this.read(ctx, q);
    const report = q.kind === 'Z' ? pair.z : pair.x;
    if (!report) throw new NotFoundException('Nuk ka raport Z.');
    if (report.revision !== q.revision) throw new ConflictException('Rifresko raportin para eksportit.');
    const stamp = new Date(report.at).toLocaleString('en-GB', { timeZone: 'Europe/Belgrade' });
    const pdf = await renderPdf({
      fileName:'raport-arke', business:report,
      title:'Raport i brendshëm ' + (report.number ? 'Z nr. ' + report.number : 'X') + ' · ' + labels[report.environment],
      period: report.date + ' · ' + report.register + ' · ' + stamp + ' · ' + report.operator,
      sections: report.parts.map(p => ({ title:p.title, columns:[{header:'Përshkrimi',width:65},{header:'Vlera',width:35}],
        rows:p.lines.map(cells => ({cells})) })),
      notes:['Pa vlerë fiskale. Përfshin edhe kuponët në pritje dhe të refuzuar. Gjendja sipas librit nuk është numërim fizik.'],
    }, new Date(report.at));
    return new StreamableFile(pdf, { type:'application/pdf' });
  }
}
