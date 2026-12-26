import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { sql } from 'drizzle-orm';
import type { BusinessContext } from '../businesses/business-access';
import { DbService, type Tx } from '../db/db.service';
import { pending } from '../ledger/automation';
import { LedgerService } from '../ledger/ledger.service';

/** Llogaria ku kalon rezultati i vitit. */
export const RETAINED_EARNINGS = '3200';

type ClosingLine = { accountId: string; code: string; name: string; type: 'revenue' | 'expense'; debit: string; credit: string };

/**
 * Mbyllja e vitit: të hyrat dhe shpenzimet e vitit kthehen në zero me një regjistrim `closing` më 31.12,
 * rezultati kalon në 3200 Fitimi i mbajtur dhe të 12 muajt mbyllen. Rihapja bën storno, fshin vitin e mbyllur
 * dhe hap muajt. Vitet mbyllen me radhë dhe rihapen nga i fundit.
 */
@Injectable()
export class YearsService {
  constructor(
    private readonly dbs: DbService,
    private readonly ledger: LedgerService,
  ) {}

  /** Vitet nga regjistrimi i parë deri sot, me gjendjen e muajve dhe rezultatin. */
  list(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const current = new Date().getUTCFullYear();
      const first = await tx.execute<{ y: number | null }>(sql`select extract(year from min(date))::int as y from journal_entries`);
      const from = Math.min(first.rows[0]?.y ?? current, current);
      const closed = new Map((await tx.execute<{ year: number; result: string; closedAt: string; entryNumber: number | null; closedBy: string }>(sql`
        select y.year, y.result::text as result, y.closed_at::text as "closedAt", e.number as "entryNumber", u.full_name as "closedBy"
          from fiscal_years y left join journal_entries e on e.id = y.closing_entry_id join users u on u.id = y.closed_by`)).rows.map((r) => [r.year, r]));
      const periods = (await tx.execute<{ year: number; month: number; status: string }>(sql`select year, month, status from fiscal_periods`)).rows;
      const counts = (await tx.execute<{ year: number; month: number; posted: number; drafts: number }>(sql`
        select extract(year from date)::int as year, extract(month from date)::int as month,
               count(*) filter (where status = 'posted')::int as posted, count(*) filter (where status = 'draft')::int as drafts
          from journal_entries group by 1, 2`)).rows;
      const results = new Map((await tx.execute<{ year: number; result: string }>(sql`
        select extract(year from e.date)::int as year, coalesce(sum(l.credit - l.debit), 0)::text as result
          from journal_lines l
          join journal_entries e on e.id = l.entry_id and e.status = 'posted'
          join accounts a on a.id = l.account_id and a.type in ('revenue', 'expense')
         where coalesce((select o.source from journal_entries o where o.id = e.reversal_of), e.source) <> 'closing'
         group by 1`)).rows.map((r) => [r.year, r.result]));

      const years = [];
      for (let y = current; y >= from; y--) {
        const c = closed.get(y);
        years.push({
          year: y,
          status: c ? 'closed' : 'open',
          ended: y < current,
          result: c?.result ?? new Decimal(results.get(y) ?? 0).toFixed(2),
          closedAt: c?.closedAt ?? null,
          closedBy: c?.closedBy ?? null,
          entryNumber: c?.entryNumber ?? null,
          months: Array.from({ length: 12 }, (_, i) => {
            const n = counts.find((x) => x.year === y && x.month === i + 1);
            return {
              month: i + 1,
              status: periods.find((p) => p.year === y && p.month === i + 1)?.status ?? 'open',
              posted: n?.posted ?? 0,
              drafts: n?.drafts ?? 0,
            };
          }),
        });
      }
      return years;
    });
  }

  /** Rreshtat që do bëjë mbyllja (ose që bëri, kur viti është mbyllur). */
  preview(ctx: BusinessContext, year: number) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [closed] = (await tx.execute<{ id: string | null }>(sql`select closing_entry_id as id from fiscal_years where year = ${year}`)).rows;
      if (closed) {
        const lines = closed.id ? (await this.ledger.loadEntry(tx, closed.id)).lines : [];
        return { year, status: 'closed' as const, lines, ...(await this.blockers(tx, year, 'reopen')) };
      }
      const { lines, result } = await this.closingLines(tx, year);
      return { year, status: 'open' as const, lines, result: result.toFixed(2), ...(await this.blockers(tx, year, 'close')) };
    });
  }

  close(ctx: BusinessContext, year: number) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('fiscal_year:' || ${ctx.businessId}))`);
      const { problems } = await this.blockers(tx, year, 'close');
      if (problems.length) throw new BadRequestException(problems[0]);

      const { lines, result } = await this.closingLines(tx, year);
      let entryId: string | null = null;
      if (lines.length) {
        const [re] = (await tx.execute<{ id: string }>(sql`select id from accounts where code = ${RETAINED_EARNINGS} and is_postable and is_active`)).rows;
        if (!re) throw new BadRequestException(`Mungon llogaria ${RETAINED_EARNINGS} Fitimi i mbajtur`);
        const entryLines = lines.map((l) => ({ accountId: l.accountId, debit: l.debit, credit: l.credit }));
        if (!result.isZero()) {
          entryLines.push({ accountId: re.id, debit: result.lt(0) ? result.neg().toFixed(2) : '0', credit: result.gt(0) ? result.toFixed(2) : '0' });
        }
        entryId = await this.ledger.insertEntry(tx, ctx, {
          date: `${year}-12-31`,
          description: `Mbyllja e vitit ${year}: ${result.gte(0) ? 'fitimi' : 'humbja'} kalon në ${RETAINED_EARNINGS}`,
          source: 'closing', post: true, lines: entryLines,
        });
      }
      await tx.execute(sql`
        insert into fiscal_periods (business_id, year, month, status, closed_at, closed_by)
        select ${ctx.businessId}, ${year}, m, 'closed', now(), ${ctx.userId} from generate_series(1, 12) m
        on conflict (business_id, year, month) do update set status = 'closed', closed_at = coalesce(fiscal_periods.closed_at, now()),
          closed_by = coalesce(fiscal_periods.closed_by, excluded.closed_by)
         where fiscal_periods.status <> 'closed'`);
      await tx.execute(sql`
        insert into fiscal_years (business_id, year, closing_entry_id, result, closed_by)
        values (${ctx.businessId}, ${year}, ${entryId}, ${result.toFixed(2)}, ${ctx.userId})`);
      await this.ledger.audit(tx, ctx, 'close', 'fiscal_year', undefined, { year, result: result.toFixed(2), entryId });
      return { year, status: 'closed', result: result.toFixed(2), entryId };
    });
  }

  reopen(ctx: BusinessContext, year: number) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('fiscal_year:' || ${ctx.businessId}))`);
      const { problems } = await this.blockers(tx, year, 'reopen');
      if (problems.length) throw new BadRequestException(problems[0]);
      const [y] = (await tx.execute<{ id: string; entryId: string | null }>(sql`
        select id, closing_entry_id as "entryId" from fiscal_years where year = ${year}`)).rows;
      if (y.entryId) await this.ledger.reverseInTx(tx, ctx, y.entryId, `${year}-12-31`, `Rihapja e vitit ${year}: storno e mbylljes`);
      await tx.execute(sql`delete from fiscal_years where id = ${y.id}`);
      await tx.execute(sql`update fiscal_periods set status = 'open', closed_at = null, closed_by = null where year = ${year}`);
      await this.ledger.audit(tx, ctx, 'reopen', 'fiscal_year', undefined, { year });
      return { year, status: 'open' };
    });
  }

  /** Arsyet pse viti nuk mbyllet / rihapet tani; lista bosh do të thotë që mund. */
  private async blockers(tx: Tx, year: number, action: 'close' | 'reopen'): Promise<{ problems: string[] }> {
    const problems: string[] = [];
    const closedYears = new Set((await tx.execute<{ year: number }>(sql`select year from fiscal_years`)).rows.map((r) => r.year));
    if (action === 'reopen') {
      if (!closedYears.has(year)) throw new NotFoundException(`Viti ${year} nuk është i mbyllur`);
      const later = [...closedYears].filter((y) => y > year).sort((a, b) => b - a);
      if (later.length) problems.push(`Rihap më parë vitin ${later[0]}`);
      return { problems };
    }
    if (closedYears.has(year)) problems.push(`Viti ${year} është mbyllur tashmë`);
    if(await pending(tx,year)) problems.push('Ka këste të pagjeneruara te Automatizimi');
    if (year >= new Date().getUTCFullYear()) problems.push(`Viti ${year} nuk ka mbaruar ende`);
    const earlier = (await tx.execute<{ year: number }>(sql`
      select distinct extract(year from date)::int as year from journal_entries
       where status = 'posted' and date < make_date(${year}, 1, 1) order by 1`)).rows.map((r) => r.year).filter((y) => !closedYears.has(y));
    if (earlier.length) problems.push(`Mbyll më parë vitin ${earlier[0]}`);
    const [d] = (await tx.execute<{ n: number }>(sql`
      select count(*)::int as n from journal_entries where status = 'draft' and extract(year from date) = ${year}`)).rows;
    if (d.n > 0) problems.push(`Viti ${year} ka ${d.n} regjistrim${d.n === 1 ? '' : 'e'} draft; postoji ose fshiji`);
    return { problems };
  }

  /** Për çdo llogari të hyrash/shpenzimesh me saldo në vit: rreshti i kundërt. Rezultati = të hyrat − shpenzimet. */
  private async closingLines(tx: Tx, year: number) {
    const r = await tx.execute<{ accountId: string; code: string; name: string; type: 'revenue' | 'expense'; bal: string }>(sql`
      select a.id as "accountId", a.code, a.name, a.type, sum(l.debit - l.credit)::text as bal
        from journal_lines l
        join journal_entries e on e.id = l.entry_id and e.status = 'posted'
        join accounts a on a.id = l.account_id and a.type in ('revenue', 'expense')
       where e.date between make_date(${year}, 1, 1) and make_date(${year}, 12, 31)
       group by a.id having sum(l.debit - l.credit) <> 0
       order by a.code`);
    let result = new Decimal(0);
    const lines: ClosingLine[] = r.rows.map(({ bal, ...a }) => {
      const b = new Decimal(bal);
      result = result.minus(b);
      return { ...a, debit: b.lt(0) ? b.neg().toFixed(2) : '0.00', credit: b.gt(0) ? b.toFixed(2) : '0.00' };
    });
    return { lines, result };
  }
}
