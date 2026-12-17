import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { and, asc, desc, eq, gte, lte, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import { DbService, type Tx } from '../db/db.service';
import { accounts, auditLog, fiscalPeriods, journalEntries, journalLines, users, yearClosings } from '../db/schema';

const money = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^\d{1,16}(\.\d{1,2})?$/.test(v), 'Shuma duhet të jetë numër pozitiv me deri në 2 decimale');

export const JournalLineSchema = z.object({
  accountId: z.uuid(),
  debit: money.default('0'),
  credit: money.default('0'),
  memo: z.string().max(500).optional(),
});

export const CreateEntrySchema = z.object({
  date: z.iso.date(),
  description: z.string().trim().min(1).max(500),
  lines: z.array(JournalLineSchema).min(2, 'Regjistrimi duhet të ketë të paktën 2 rreshta'),
  post: z.boolean().default(false),
});
export type CreateEntryInput = z.infer<typeof CreateEntrySchema>;

export const CreateAccountSchema = z.object({
  code: z.string().trim().regex(/^\d{1,10}$/, 'Kodi duhet të jetë numerik'),
  name: z.string().trim().min(2).max(200),
  type: z.enum(['asset', 'liability', 'equity', 'revenue', 'expense']),
  parentCode: z.string().optional(),
  isPostable: z.boolean().default(true),
});

/** Kontroll i hershëm në aplikacion; baza e kontrollon sërish me trigger. */
export function assertBalanced(lines: { debit: string; credit: string }[]) {
  let d = new Decimal(0);
  let c = new Decimal(0);
  for (const [i, l] of lines.entries()) {
    const ld = new Decimal(l.debit);
    const lc = new Decimal(l.credit);
    if (ld.isZero() === lc.isZero()) {
      throw new BadRequestException(`Rreshti ${i + 1}: shëno ose debi ose kredi, jo të dyja`);
    }
    d = d.plus(ld);
    c = c.plus(lc);
  }
  if (!d.equals(c)) {
    throw new BadRequestException(`Regjistrimi nuk është i balancuar: debi ${d.toFixed(2)}, kredi ${c.toFixed(2)}`);
  }
}

@Injectable()
export class LedgerService {
  constructor(private readonly dbs: DbService) {}

  listAccounts(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) =>
      tx.select().from(accounts).orderBy(asc(accounts.code)),
    );
  }

  createAccount(ctx: BusinessContext, input: z.infer<typeof CreateAccountSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const id = randomUUID();
      await tx.insert(accounts).values({ id, businessId: ctx.businessId, ...input });
      await this.audit(tx, ctx, 'create', 'account', id, input);
      const [a] = await tx.select().from(accounts).where(eq(accounts.id, id));
      return a;
    });
  }

  listEntries(ctx: BusinessContext, from?: string, to?: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => {
      const conds = [];
      if (from) conds.push(gte(journalEntries.date, from));
      if (to) conds.push(lte(journalEntries.date, to));
      return tx
        .select({
          id: journalEntries.id,
          number: journalEntries.number,
          date: journalEntries.date,
          description: journalEntries.description,
          status: journalEntries.status,
          source: journalEntries.source,
          reversalOf: journalEntries.reversalOf,
          total: sql<string>`(select coalesce(sum(l.debit), 0)::text from journal_lines l where l.entry_id = "journal_entries"."id")`,
        })
        .from(journalEntries)
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(desc(journalEntries.date), desc(journalEntries.number));
    });
  }

  getEntry(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.loadEntry(tx, id));
  }

  createEntry(ctx: BusinessContext, input: CreateEntryInput) {
    assertBalanced(input.lines);
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const id = randomUUID();
      await tx.insert(journalEntries).values({
        id, businessId: ctx.businessId, date: input.date, description: input.description, createdBy: ctx.userId,
      });
      await tx.insert(journalLines).values(
        input.lines.map((l, i) => ({
          businessId: ctx.businessId, entryId: id, accountId: l.accountId, debit: l.debit, credit: l.credit, memo: l.memo, lineNo: i + 1,
        })),
      );
      if (input.post) await tx.update(journalEntries).set({ status: 'posted' }).where(eq(journalEntries.id, id));
      await this.audit(tx, ctx, input.post ? 'create_posted' : 'create_draft', 'journal_entry', id, input);
      return this.loadEntry(tx, id);
    });
  }

  postEntry(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const entry = await this.loadEntry(tx, id);
      if (entry.status === 'posted') throw new BadRequestException('Regjistrimi është postuar tashmë');
      assertBalanced(entry.lines);
      await tx.update(journalEntries).set({ status: 'posted' }).where(eq(journalEntries.id, id));
      await this.audit(tx, ctx, 'post', 'journal_entry', id);
      return this.loadEntry(tx, id);
    });
  }

  /** Storno: regjistrim i ri i postuar me debi dhe kredi të këmbyera. */
  reverseEntry(ctx: BusinessContext, id: string, date?: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const entry = await this.loadEntry(tx, id);
      if (entry.source === 'invoice') {
        throw new BadRequestException('Ky regjistrim vjen nga një faturë; anulo faturën te Faturat');
      }
      if (entry.source === 'payment') {
        throw new BadRequestException('Ky regjistrim vjen nga një pagesë; anulo pagesën te Pagesat');
      }
      if (entry.source === 'payroll') {
        throw new BadRequestException('Ky regjistrim vjen nga pagat; anulo listën e pagave te Pagat');
      }
      if (entry.source === 'year_close' || entry.source === 'year_close_reversal') {
        throw new BadRequestException('Ky regjistrim vjen nga mbyllja e vitit; rihape vitin te Mbyllja');
      }
      if (entry.source === 'bank') {
        throw new BadRequestException('Ky regjistrim vjen nga ekstrakti bankar; zhbëje barazimin te Banka');
      }
      if (entry.source === 'owner_tax') {
        throw new BadRequestException('Ky regjistrim vjen nga detyrimet e pronarit; anulo pagesën te Pronari');
      }
      const newId = await this.insertReversal(tx, ctx, id, date);
      return this.loadEntry(tx, newId);
    });
  }

  /**
   * Krijon një regjistrim draft brenda një transaksioni ekzistues (p.sh. nga faturat).
   * Postimi bëhet nga thirrësi me `postInTx`, kështu baza kontrollon periudhën dhe balancin.
   */
  async insertDraftInTx(
    tx: Tx,
    ctx: BusinessContext,
    input: { date: string; description: string; source: string; lines: { accountId: string; debit: string; credit: string; memo?: string }[] },
  ) {
    assertBalanced(input.lines);
    const id = randomUUID();
    await tx.insert(journalEntries).values({
      id, businessId: ctx.businessId, date: input.date, description: input.description, source: input.source, createdBy: ctx.userId,
    });
    await tx.insert(journalLines).values(
      input.lines.map((l, i) => ({
        businessId: ctx.businessId, entryId: id, accountId: l.accountId, debit: l.debit, credit: l.credit, memo: l.memo, lineNo: i + 1,
      })),
    );
    return id;
  }

  async postInTx(tx: Tx, ctx: BusinessContext, id: string, description?: string) {
    await tx.update(journalEntries).set({ status: 'posted', ...(description ? { description } : {}) }).where(eq(journalEntries.id, id));
    await this.audit(tx, ctx, 'post', 'journal_entry', id);
  }

  /** Storno brenda një transaksioni ekzistues. Kthen id-në e regjistrimit storno. */
  async insertReversal(tx: Tx, ctx: BusinessContext, id: string, date?: string, source = 'reversal') {
    const entry = await this.loadEntry(tx, id);
    if (entry.status !== 'posted') throw new BadRequestException('Vetëm regjistrimet e postuara stornohen; draftin fshije');
    const [already] = await tx.select({ id: journalEntries.id }).from(journalEntries).where(eq(journalEntries.reversalOf, id));
    if (already) throw new BadRequestException('Ky regjistrim është stornuar tashmë');
    const newId = randomUUID();
    await tx.insert(journalEntries).values({
      id: newId, businessId: ctx.businessId, date: date ?? entry.date, description: `Storno e regjistrimit nr. ${entry.number}: ${entry.description}`,
      source, reversalOf: id, createdBy: ctx.userId,
    });
    await tx.insert(journalLines).values(
      entry.lines.map((l, i) => ({
        businessId: ctx.businessId, entryId: newId, accountId: l.accountId, debit: l.credit, credit: l.debit, memo: l.memo, lineNo: i + 1,
      })),
    );
    await tx.update(journalEntries).set({ status: 'posted' }).where(eq(journalEntries.id, newId));
    await this.audit(tx, ctx, 'reverse', 'journal_entry', id, { reversalId: newId });
    return newId;
  }

  deleteDraft(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const entry = await this.loadEntry(tx, id);
      if (entry.status !== 'draft') throw new BadRequestException('Vetëm draftet fshihen');
      await tx.delete(journalEntries).where(eq(journalEntries.id, id));
      await this.audit(tx, ctx, 'delete_draft', 'journal_entry', id);
    });
  }

  /** Bilanci provues: vetëm regjistrimet e postuara, deri më `to` (përfshirë). */
  trialBalance(ctx: BusinessContext, from?: string, to?: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const rows = await tx.execute<{ id: string; code: string; name: string; type: string; debit: string; credit: string }>(sql`
        select a.id, a.code, a.name, a.type,
               coalesce(sum(l.debit), 0)::text as debit,
               coalesce(sum(l.credit), 0)::text as credit
          from accounts a
          join journal_lines l on l.account_id = a.id
          join journal_entries e on e.id = l.entry_id and e.status = 'posted'
         where (${from ?? null}::date is null or e.date >= ${from ?? null}::date)
           and (${to ?? null}::date is null or e.date <= ${to ?? null}::date)
         group by a.id, a.code, a.name, a.type
         order by a.code`);
      let td = new Decimal(0);
      let tc = new Decimal(0);
      const lines = rows.rows.map((r) => {
        const d = new Decimal(r.debit);
        const c = new Decimal(r.credit);
        td = td.plus(d);
        tc = tc.plus(c);
        const bal = d.minus(c);
        return {
          ...r,
          balanceDebit: bal.gt(0) ? bal.toFixed(2) : '0.00',
          balanceCredit: bal.lt(0) ? bal.neg().toFixed(2) : '0.00',
        };
      });
      return { from: from ?? null, to: to ?? null, lines, totalDebit: td.toFixed(2), totalCredit: tc.toFixed(2) };
    });
  }

  closePeriod(ctx: BusinessContext, year: number, month: number) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const pending = await tx.execute<{ n: string }>(sql`
        select count(*)::text as n from journal_entries
         where status = 'draft' and extract(year from date) = ${year} and extract(month from date) = ${month}`);
      if (Number(pending.rows[0]?.n) > 0) {
        throw new BadRequestException('Periudha ka drafte të papostuara; postoji ose fshiji para mbylljes');
      }
      await tx
        .insert(fiscalPeriods)
        .values({ businessId: ctx.businessId, year, month, status: 'closed', closedAt: new Date(), closedBy: ctx.userId })
        .onConflictDoUpdate({
          target: [fiscalPeriods.businessId, fiscalPeriods.year, fiscalPeriods.month],
          set: { status: 'closed', closedAt: new Date(), closedBy: ctx.userId },
        });
      await this.audit(tx, ctx, 'close', 'fiscal_period', undefined, { year, month });
      return { year, month, status: 'closed' };
    });
  }

  /** Rihap një muaj të mbyllur, p.sh. për një korrigjim. Mbetet në regjistrin e auditimit. */
  reopenPeriod(ctx: BusinessContext, year: number, month: number) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [p] = await tx.select().from(fiscalPeriods)
        .where(and(eq(fiscalPeriods.year, year), eq(fiscalPeriods.month, month)));
      if (!p || p.status !== 'closed') throw new BadRequestException('Ky muaj nuk është i mbyllur');
      await tx.update(fiscalPeriods).set({ status: 'open', closedAt: null, closedBy: null }).where(eq(fiscalPeriods.id, p.id));
      await this.audit(tx, ctx, 'reopen', 'fiscal_period', p.id, { year, month });
      return { year, month, status: 'open' };
    });
  }

  /**
   * Gjendja e 12 muajve të një viti për faqen e mbylljes: statusi dhe çfarë mbetet pa u kryer.
   * Draftet e regjistrimeve e bllokojnë mbylljen; draftet e faturave dhe fiskalizimet në pritje janë paralajmërime.
   */
  periodOverview(ctx: BusinessContext, year: number) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const r = await tx.execute<{
        month: number; status: string; closed_at: string | null; closed_by_name: string | null;
        posted: string; drafts: string; draft_invoices: string; fiscal_pending: string;
      }>(sql`
        with m as (select generate_series(1, 12) as month),
        e as (
          select extract(month from date)::int as month,
                 count(*) filter (where status = 'posted') as posted,
                 count(*) filter (where status = 'draft') as drafts
            from journal_entries where extract(year from date) = ${year} group by 1),
        i as (
          select extract(month from issue_date)::int as month,
                 count(*) filter (where status = 'draft') as draft_invoices,
                 count(*) filter (where status = 'issued' and fiscal_status in ('pending', 'failed')) as fiscal_pending
            from invoices where extract(year from issue_date) = ${year} group by 1)
        select m.month, coalesce(p.status::text, 'open') as status, p.closed_at::text, u.full_name as closed_by_name,
               coalesce(e.posted, 0)::text as posted, coalesce(e.drafts, 0)::text as drafts,
               coalesce(i.draft_invoices, 0)::text as draft_invoices, coalesce(i.fiscal_pending, 0)::text as fiscal_pending
          from m
          left join fiscal_periods p on p.year = ${year} and p.month = m.month
          left join users u on u.id = p.closed_by
          left join e on e.month = m.month
          left join i on i.month = m.month
         order by m.month`);
      return {
        year,
        months: r.rows.map((x) => ({
          month: Number(x.month), status: x.status as 'open' | 'closed', closedAt: x.closed_at, closedByName: x.closed_by_name,
          postedEntries: Number(x.posted), draftEntries: Number(x.drafts),
          draftInvoices: Number(x.draft_invoices), fiscalPending: Number(x.fiscal_pending),
        })),
      };
    });
  }

  /** Llogaria ku kalon rezultati i vitit gjatë mbylljes. */
  static readonly RETAINED_EARNINGS = '3200';

  /** Saldot e të hyrave dhe shpenzimeve të vitit, para mbylljes. */
  private async yearResult(tx: Tx, year: number) {
    const r = await tx.execute<{ id: string; code: string; name: string; type: 'revenue' | 'expense'; debit: string; credit: string }>(sql`
      select a.id, a.code, a.name, a.type,
             coalesce(sum(l.debit), 0)::text as debit, coalesce(sum(l.credit), 0)::text as credit
        from accounts a
        join journal_lines l on l.account_id = a.id
        join journal_entries e on e.id = l.entry_id and e.status = 'posted'
       where a.type in ('revenue', 'expense')
         and e.date between make_date(${year}, 1, 1) and make_date(${year}, 12, 31)
         and e.source not in ('year_close', 'year_close_reversal')
       group by a.id
       order by a.code`);
    const lines = r.rows
      .map((x) => {
        const bal = new Decimal(x.credit).minus(x.debit); // pozitive = kredi
        return { id: x.id, code: x.code, name: x.name, type: x.type, balance: bal, amount: (x.type === 'revenue' ? bal : bal.neg()).toFixed(2) };
      })
      .filter((x) => !x.balance.isZero());
    const net = lines.reduce((s, x) => s.plus(x.balance), new Decimal(0));
    return { lines, net };
  }

  /** Gjendja e mbylljes së një viti: a është mbyllur dhe çfarë do të kalojë te 3200. */
  yearCloseOverview(ctx: BusinessContext, year: number) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [closing] = await tx
        .select({ entryId: yearClosings.entryId, netResult: yearClosings.netResult, closedAt: yearClosings.closedAt, closedByName: users.fullName, entryNumber: journalEntries.number })
        .from(yearClosings)
        .innerJoin(users, eq(users.id, yearClosings.closedBy))
        .innerJoin(journalEntries, eq(journalEntries.id, yearClosings.entryId))
        .where(eq(yearClosings.year, year));
      const { lines, net } = await this.yearResult(tx, year);
      const [retained] = await tx.select({ id: accounts.id, name: accounts.name }).from(accounts)
        .where(and(eq(accounts.code, LedgerService.RETAINED_EARNINGS), eq(accounts.isPostable, true), eq(accounts.isActive, true)));
      const st = await tx.execute<{ drafts: string; open_months: string; december: string | null }>(sql`
        select (select count(*) from journal_entries where status = 'draft' and extract(year from date) = ${year})::text as drafts,
               (11 - (select count(*) from fiscal_periods where year = ${year} and month < 12 and status = 'closed'))::text as open_months,
               (select status::text from fiscal_periods where year = ${year} and month = 12) as december`);
      const s = st.rows[0];
      return {
        year,
        closed: closing ? { ...closing, netResult: new Decimal(closing.netResult).toFixed(2) } : null,
        retainedAccount: retained ? { code: LedgerService.RETAINED_EARNINGS, name: retained.name } : null,
        revenue: lines.filter((l) => l.type === 'revenue').map(({ balance: _b, ...l }) => l),
        expenses: lines.filter((l) => l.type === 'expense').map(({ balance: _b, ...l }) => l),
        netResult: net.toFixed(2),
        draftEntries: Number(s.drafts),
        openMonthsBeforeDecember: Number(s.open_months),
        decemberClosed: s.december === 'closed',
      };
    });
  }

  /**
   * Mbyllja e vitit: një regjistrim më 31 dhjetor që i çon në zero llogaritë e të hyrave dhe shpenzimeve
   * dhe e kalon fitimin (ose humbjen) te 3200 Fitimi i mbajtur. Dhjetori duhet të jetë i hapur.
   */
  closeYear(ctx: BusinessContext, year: number) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'year_close:' + ctx.businessId}))`);
      const [existing] = await tx.select().from(yearClosings).where(eq(yearClosings.year, year));
      if (existing) throw new BadRequestException(`Viti ${year} është mbyllur tashmë`);
      const [retained] = await tx.select({ id: accounts.id }).from(accounts)
        .where(and(eq(accounts.code, LedgerService.RETAINED_EARNINGS), eq(accounts.isPostable, true), eq(accounts.isActive, true)));
      if (!retained) throw new BadRequestException(`Mungon llogaria ${LedgerService.RETAINED_EARNINGS} Fitimi i mbajtur te plani kontabël`);
      const drafts = await tx.execute<{ n: string }>(sql`
        select count(*)::text as n from journal_entries where status = 'draft' and extract(year from date) = ${year}`);
      if (Number(drafts.rows[0]?.n) > 0) throw new BadRequestException(`Viti ${year} ka regjistrime draft; postoji ose fshiji para mbylljes`);
      const [dec] = await tx.select({ status: fiscalPeriods.status }).from(fiscalPeriods)
        .where(and(eq(fiscalPeriods.year, year), eq(fiscalPeriods.month, 12)));
      if (dec?.status === 'closed') throw new BadRequestException(`Dhjetori ${year} është i mbyllur; rihape për të regjistruar mbylljen e vitit`);

      const { lines, net } = await this.yearResult(tx, year);
      if (!lines.length) throw new BadRequestException(`Viti ${year} nuk ka të hyra apo shpenzime për t'u mbyllur`);
      const entryLines = lines.map((l) => ({
        accountId: l.id,
        debit: l.balance.gt(0) ? l.balance.toFixed(2) : '0',
        credit: l.balance.lt(0) ? l.balance.neg().toFixed(2) : '0',
        memo: `Mbyllja e ${l.code}`,
      }));
      if (!net.isZero()) {
        entryLines.push({
          accountId: retained.id,
          debit: net.lt(0) ? net.neg().toFixed(2) : '0',
          credit: net.gt(0) ? net.toFixed(2) : '0',
          memo: net.gt(0) ? `Fitimi i vitit ${year}` : `Humbja e vitit ${year}`,
        });
      }
      const id = await this.insertDraftInTx(tx, ctx, {
        date: `${year}-12-31`, description: `Mbyllja e vitit ${year}: rezultati kalon te ${LedgerService.RETAINED_EARNINGS}`, source: 'year_close', lines: entryLines,
      });
      await this.postInTx(tx, ctx, id);
      await tx.insert(yearClosings).values({ businessId: ctx.businessId, year, entryId: id, netResult: net.toFixed(2), closedBy: ctx.userId });
      await this.audit(tx, ctx, 'close', 'year', id, { year, netResult: net.toFixed(2) });
      return { year, entryId: id, netResult: net.toFixed(2) };
    });
  }

  /** Rihap vitin: storno e regjistrimit të mbylljes më 31 dhjetor. */
  reopenYear(ctx: BusinessContext, year: number) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [c] = await tx.select().from(yearClosings).where(eq(yearClosings.year, year));
      if (!c) throw new BadRequestException(`Viti ${year} nuk është i mbyllur`);
      const [dec] = await tx.select({ status: fiscalPeriods.status }).from(fiscalPeriods)
        .where(and(eq(fiscalPeriods.year, year), eq(fiscalPeriods.month, 12)));
      if (dec?.status === 'closed') throw new BadRequestException(`Dhjetori ${year} është i mbyllur; rihape së pari`);
      const reversalId = await this.insertReversal(tx, ctx, c.entryId, `${year}-12-31`, 'year_close_reversal');
      await tx.delete(yearClosings).where(eq(yearClosings.year, year));
      await this.audit(tx, ctx, 'reopen', 'year', c.entryId, { year, reversalId });
      return { year, reversalId };
    });
  }

  listPeriods(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) =>
      tx.select().from(fiscalPeriods).orderBy(desc(fiscalPeriods.year), desc(fiscalPeriods.month)),
    );
  }

  private async loadEntry(tx: Tx, id: string) {
    const [e] = await tx.select().from(journalEntries).where(eq(journalEntries.id, id));
    if (!e) throw new NotFoundException('Regjistrimi nuk u gjet');
    const lines = await tx
      .select({
        id: journalLines.id, lineNo: journalLines.lineNo, accountId: journalLines.accountId,
        accountCode: accounts.code, accountName: accounts.name,
        debit: journalLines.debit, credit: journalLines.credit, memo: journalLines.memo,
      })
      .from(journalLines)
      .innerJoin(accounts, eq(accounts.id, journalLines.accountId))
      .where(eq(journalLines.entryId, id))
      .orderBy(asc(journalLines.lineNo));
    return { ...e, lines };
  }

  async audit(tx: Tx, ctx: BusinessContext, action: string, entity: string, entityId?: string, data?: unknown) {
    await tx.insert(auditLog).values({ businessId: ctx.businessId, userId: ctx.userId, action, entity, entityId, data: data ?? null });
  }

  /** Verifikon zinxhirin hash të regjistrit të auditimit të biznesit (funksioni audit_verify në bazë). */
  verifyAudit(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const r = await tx.execute(sql`select checked::int, last_seq::int as "lastSeq", broken_seq::int as "brokenSeq", reason from audit_verify(${ctx.businessId}::uuid)`);
      const row = r.rows[0] as { checked: number; lastSeq: number | null; brokenSeq: number | null; reason: string | null };
      return { ...row, ok: row.brokenSeq == null, verifiedAt: new Date().toISOString() };
    });
  }

}
