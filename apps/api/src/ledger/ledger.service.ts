import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { approvalEnabled, ensure, pending, requireApproval } from './automation';
import Decimal from 'decimal.js';
import { and, asc, desc, eq, gte, lte, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import { DbService, type Tx } from '../db/db.service';
import { accounts, auditLog, fiscalPeriods, journalEntries, journalLines } from '../db/schema';

const money = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^\d{1,16}(\.\d{1,2})?$/.test(v), 'Shuma duhet të jetë numër pozitiv me deri në 2 decimale');

export const JournalLineSchema = z.object({
  accountId: z.uuid(),
  debit: money.default('0'),
  credit: money.default('0'),
  memo: z.string().max(500).optional(),
  /** Projekti / qendra e kostos (opsional) */
  projectId: z.uuid().nullish().transform((v) => v ?? null),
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
      if(input.post) ensure(!await approvalEnabled(tx),'Ruaje si draft dhe kërko miratim te Automatizimi');
      const id = await this.insertEntry(tx, ctx, { ...input, source: 'manual' });
      await this.audit(tx, ctx, input.post ? 'create_posted' : 'create_draft', 'journal_entry', id, input);
      return this.loadEntry(tx, id);
    });
  }

  /**
   * Shton një regjistrim brenda një transaksioni ekzistues (p.sh. nga faturat).
   * Baza kontrollon sërish balancimin, periudhën dhe llogaritë.
   */
  async insertEntry(
    tx: Tx,
    ctx: BusinessContext,
    input: { date: string; description: string; source: string; post: boolean; lines: { accountId: string; debit: string; credit: string; memo?: string; projectId?: string | null }[] },
  ) {
    assertBalanced(input.lines);
    const id = randomUUID();
    await tx.insert(journalEntries).values({
      id, businessId: ctx.businessId, date: input.date, description: input.description, source: input.source, createdBy: ctx.userId,
    });
    await tx.insert(journalLines).values(
      input.lines.map((l, i) => ({
        businessId: ctx.businessId, entryId: id, accountId: l.accountId, debit: l.debit, credit: l.credit, memo: l.memo, lineNo: i + 1, projectId: l.projectId ?? null,
      })),
    );
    if (input.post) await tx.update(journalEntries).set({ status: 'posted' }).where(eq(journalEntries.id, id));
    return id;
  }

  postEntry(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const entry = await this.loadEntry(tx, id);
      if (entry.status === 'posted') throw new BadRequestException('Regjistrimi është postuar tashmë');
      await requireApproval(tx,'journal',id);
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
      if(entry.source==='fx'){
        await tx.execute(sql`select 1 from ledger_fx where entry_id=${id} for update`);
        ensure(!(await tx.execute(sql`select 1 from ledger_fx where entry_id=${id} and settlement is not null
          and not exists(select 1 from journal_entries where reversal_of=settlement)`)).rowCount,'Anulo fillimisht shlyerjen valutore');
      }
      if (entry.source === 'invoice') {
        throw new BadRequestException('Regjistrimi i një fature stornohet duke anuluar faturën');
      }
      if (entry.source === 'credit_note') {
        throw new BadRequestException('Regjistrimi i një note krediti stornohet duke anuluar notën');
      }
      if (entry.source === 'bank') {
        throw new BadRequestException('Regjistrimi bankar stornohet duke hequr përputhjen te faqja e bankës');
      }
      if (entry.source === 'cash') {
        throw new BadRequestException('Regjistrimi i një mandati stornohet duke anuluar mandatin te Arka');
      }
      if (entry.source === 'opening') {
        throw new BadRequestException('Gjendja fillestare korrigjohet duke e rihapur te faqja Gjendja fillestare');
      }
      if (entry.source === 'fiscal') {
        throw new BadRequestException('Regjistrimi i një kuponi fiskal stornohet duke anuluar kuponin te Fiskalizimi');
      }
      if (entry.source === 'inventory') {
        throw new BadRequestException('Regjistrimi i magazinës stornohet duke anuluar dokumentin te Inventari');
      }
      if (entry.source === 'payroll') {
        throw new BadRequestException('Regjistrimi i pagave stornohet duke anuluar listëpagesën te Pagat');
      }
      if (entry.source === 'assets') {
        throw new BadRequestException('Amortizimi stornohet duke e anuluar te Asetet fikse; nxjerrja nga përdorimi nuk stornohet');
      }
      if (entry.source === 'closing') {
        throw new BadRequestException('Mbyllja e vitit stornohet duke rihapur vitin te faqja Periudhat');
      }
      if (entry.source === 'owner_tax') throw new BadRequestException('Anulo pagesën te detyrimet e pronarit');
      if (entry.source === 'income_tax') {
        throw new BadRequestException('Regjistrimi i deklaratës vjetore stornohet duke e anuluar te Tatimet → Deklarata vjetore');
      }
      if (entry.source === 'tax_prepayment') {
        throw new BadRequestException('Kësti i tatimit stornohet duke e anuluar te Tatimet → Parapagimet tremujore');
      }
      if (entry.source === 'customs') {
        throw new BadRequestException('Regjistrimi i një deklarate doganore stornohet duke anuluar deklaratën');
      }
      const newId = await this.reverseInTx(tx, ctx, id, date);
      return this.loadEntry(tx, newId);
    });
  }

  /** Storno brenda një transaksioni ekzistues; kthen id-në e regjistrimit storno. */
  async reverseInTx(tx: Tx, ctx: BusinessContext, id: string, date?: string, description?: string) {
    const entry = await this.loadEntry(tx, id);
    if (entry.status !== 'posted') throw new BadRequestException('Vetëm regjistrimet e postuara stornohen; draftin fshije');
    const [already] = await tx.select({ id: journalEntries.id }).from(journalEntries).where(eq(journalEntries.reversalOf, id));
    if (already) throw new BadRequestException('Ky regjistrim është stornuar tashmë');
    const newId = randomUUID();
    await tx.insert(journalEntries).values({
      id: newId, businessId: ctx.businessId, date: date ?? entry.date,
      description: description ?? `Storno e regjistrimit nr. ${entry.number}: ${entry.description}`,
      source: 'reversal', reversalOf: id, createdBy: ctx.userId,
    });
    await tx.insert(journalLines).values(
      entry.lines.map((l, i) => ({
        businessId: ctx.businessId, entryId: newId, accountId: l.accountId, debit: l.credit, credit: l.debit, memo: l.memo, lineNo: i + 1, projectId: l.projectId,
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
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('fiscal_year:' || ${ctx.businessId}))`);
      ensure(!await pending(tx,year,month),'Ka këste të pagjeneruara te Automatizimi');
      const draftCount = await tx.execute<{ n: string }>(sql`
        select count(*)::text as n from journal_entries
         where status = 'draft' and extract(year from date) = ${year} and extract(month from date) = ${month}`);
      if (Number(draftCount.rows[0]?.n) > 0) {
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

  /** Rihap një muaj; baza e refuzon kur viti është mbyllur. */
  reopenPeriod(ctx: BusinessContext, year: number, month: number) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const r = await tx
        .update(fiscalPeriods)
        .set({ status: 'open', closedAt: null, closedBy: null })
        .where(and(eq(fiscalPeriods.year, year), eq(fiscalPeriods.month, month), eq(fiscalPeriods.status, 'closed')))
        .returning({ id: fiscalPeriods.id });
      if (!r.length) throw new BadRequestException(`Periudha ${month}/${year} nuk është e mbyllur`);
      await this.audit(tx, ctx, 'reopen', 'fiscal_period', undefined, { year, month });
      return { year, month, status: 'open' };
    });
  }

  listPeriods(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) =>
      tx.select().from(fiscalPeriods).orderBy(desc(fiscalPeriods.year), desc(fiscalPeriods.month)),
    );
  }

  async loadEntry(tx: Tx, id: string) {
    const [e] = await tx.select().from(journalEntries).where(eq(journalEntries.id, id));
    if (!e) throw new NotFoundException('Regjistrimi nuk u gjet');
    const lines = await tx
      .select({
        id: journalLines.id, lineNo: journalLines.lineNo, accountId: journalLines.accountId,
        accountCode: accounts.code, accountName: accounts.name,
        debit: journalLines.debit, credit: journalLines.credit, memo: journalLines.memo, projectId: journalLines.projectId,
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
}
