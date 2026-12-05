import { BadRequestException, Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import { DbService, type Tx } from '../db/db.service';
import { accounts, invoicePayments, invoices, journalEntries, openingBalances, partners } from '../db/schema';
import { CONTROL_ACCOUNTS } from '../invoices/invoice-math';
import { LedgerService } from '../ledger/ledger.service';

const amount = (positive: boolean) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => (String(v).trim().replace(',', '.') || '0'))
    .refine((v) => /^\d{1,14}(\.\d{1,2})?$/.test(v) && (!positive || Number(v) > 0), positive ? 'Shuma duhet të jetë pozitive' : 'Shuma me deri në 2 decimale');

export const OpeningSchema = z.object({
  date: z.iso.date(),
  lines: z
    .array(z.object({ accountId: z.uuid(), debit: amount(false).default('0'), credit: amount(false).default('0') }))
    .max(500)
    .default([]),
  invoices: z
    .array(z.object({
      kind: z.enum(['sales', 'purchase']),
      partnerId: z.uuid(),
      number: z.string().trim().min(1, 'Shëno numrin e faturës').max(60),
      issueDate: z.iso.date(),
      dueDate: z.iso.date().nullish().transform((v) => v || null),
      amount: amount(true),
    }))
    .max(5000)
    .default([]),
});
export type OpeningInput = z.infer<typeof OpeningSchema>;

const D = (v: string | number) => new Decimal(v);
const RECEIVABLES = CONTROL_ACCOUNTS.receivables;
const PAYABLES = CONTROL_ACCOUNTS.payables;

/**
 * Gjendja fillestare: saldot e llogarive në datën kur biznesi fillon në Kontabilist, dhe faturat e papaguara
 * nga më parë. 1200 dhe 2100 nuk shkruhen me dorë: dalin nga faturat, që pagesat të përputhen me to te Banka.
 */
@Injectable()
export class OpeningService {
  constructor(
    private readonly dbs: DbService,
    private readonly ledger: LedgerService,
  ) {}

  get(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.load(tx));
  }

  /** Ruan draftin. Kontrollet e plota bëhen te postimi, që drafti të ruhet edhe i paplotë. */
  save(ctx: BusinessContext, input: OpeningInput) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [cur] = await tx.select().from(openingBalances).for('update');
      if (cur?.status === 'posted') throw new BadRequestException('Gjendja fillestare është postuar; rihape për ta ndryshuar');
      const values = { date: input.date, lines: input.lines, invoices: input.invoices, updatedBy: ctx.userId, updatedAt: new Date() };
      if (cur) await tx.update(openingBalances).set(values).where(eq(openingBalances.id, cur.id));
      else await tx.insert(openingBalances).values({ businessId: ctx.businessId, ...values });
      return this.load(tx);
    });
  }

  post(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [ob] = await tx.select().from(openingBalances).for('update');
      if (!ob) throw new BadRequestException('Ruaj së pari gjendjen fillestare');
      if (ob.status === 'posted') throw new BadRequestException('Gjendja fillestare është postuar tashmë');
      const input = OpeningSchema.parse({ date: ob.date, lines: ob.lines, invoices: ob.invoices });
      const v = await this.validate(tx, input);

      const salesTotal = input.invoices.filter((i) => i.kind === 'sales').reduce((s, i) => s.plus(i.amount), D(0));
      const purchaseTotal = input.invoices.filter((i) => i.kind === 'purchase').reduce((s, i) => s.plus(i.amount), D(0));
      const lines: { accountId: string; debit: string; credit: string; memo?: string }[] = input.lines
        .filter((l) => !D(l.debit).isZero() || !D(l.credit).isZero())
        .map((l) => ({ accountId: l.accountId, debit: D(l.debit).toFixed(2), credit: D(l.credit).toFixed(2) }));
      if (salesTotal.gt(0)) {
        lines.push({ accountId: v.control[RECEIVABLES], debit: salesTotal.toFixed(2), credit: '0', memo: `Faturat e papaguara të klientëve (${v.counts.sales})` });
      }
      if (purchaseTotal.gt(0)) {
        lines.push({ accountId: v.control[PAYABLES], debit: '0', credit: purchaseTotal.toFixed(2), memo: `Faturat e papaguara të furnitorëve (${v.counts.purchase})` });
      }

      const entryId = await this.ledger.insertEntry(tx, ctx, {
        date: input.date, description: `Gjendja fillestare më ${input.date}`, source: 'opening', post: true, lines,
      });
      if (input.invoices.length) {
        const ids = await tx
          .insert(invoices)
          .values(input.invoices.map((i) => ({
            businessId: ctx.businessId, kind: i.kind, partnerId: i.partnerId, number: i.number, issueDate: i.issueDate, dueDate: i.dueDate,
            subtotal: D(i.amount).toFixed(2), vatTotal: '0', total: D(i.amount).toFixed(2), opening: true, createdBy: ctx.userId,
            notes: 'Nga gjendja fillestare: shuma e papaguar',
          })))
          .returning({ id: invoices.id });
        await tx.update(invoices).set({ status: 'issued', journalEntryId: entryId }).where(inArray(invoices.id, ids.map((r) => r.id)));
      }
      await tx.update(openingBalances).set({ status: 'posted', journalEntryId: entryId, updatedBy: ctx.userId, updatedAt: new Date() })
        .where(eq(openingBalances.id, ob.id));
      await this.ledger.audit(tx, ctx, 'post', 'opening_balance', ob.id, { journalEntryId: entryId });
      return this.load(tx);
    });
  }

  /** Storno e regjistrimit, faturat hapëse anulohen, drafti kthehet për ndryshim. Jo kur faturat kanë pagesa. */
  reopen(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [ob] = await tx.select().from(openingBalances).for('update');
      if (!ob || ob.status !== 'posted' || !ob.journalEntryId) throw new BadRequestException('Gjendja fillestare nuk është postuar');
      const opening = await tx.select({ id: invoices.id, number: invoices.number }).from(invoices)
        .where(and(eq(invoices.journalEntryId, ob.journalEntryId), eq(invoices.opening, true), eq(invoices.status, 'issued')));
      if (opening.length) {
        const paid = await tx.selectDistinct({ number: invoices.number }).from(invoicePayments)
          .innerJoin(invoices, eq(invoices.id, invoicePayments.invoiceId))
          .where(inArray(invoicePayments.invoiceId, opening.map((i) => i.id)));
        if (paid.length) {
          throw new BadRequestException(
            `Faturat hapëse ${paid.map((p) => p.number).join(', ')} kanë pagesa nga banka; hiq përputhjen e tyre para se ta rihapësh`,
          );
        }
      }
      const reversalId = await this.ledger.reverseInTx(tx, ctx, ob.journalEntryId, ob.date, `Rihapje e gjendjes fillestare më ${ob.date}`);
      if (opening.length) {
        await tx.update(invoices).set({ status: 'cancelled', reversalEntryId: reversalId }).where(inArray(invoices.id, opening.map((i) => i.id)));
      }
      await tx.update(openingBalances).set({ status: 'draft', journalEntryId: null, updatedBy: ctx.userId, updatedAt: new Date() })
        .where(eq(openingBalances.id, ob.id));
      await this.ledger.audit(tx, ctx, 'reopen', 'opening_balance', ob.id, { reversalId });
      return this.load(tx);
    });
  }

  private async validate(tx: Tx, input: OpeningInput) {
    if (!input.lines.length && !input.invoices.length) throw new BadRequestException('Gjendja fillestare është bosh');

    const accs = await tx.select().from(accounts);
    const byId = new Map(accs.map((a) => [a.id, a]));
    const control = Object.fromEntries(accs.filter((a) => a.code === RECEIVABLES || a.code === PAYABLES).map((a) => [a.code, a.id]));
    const seenAcc = new Set<string>();
    for (const l of input.lines) {
      const a = byId.get(l.accountId);
      if (!a) throw new BadRequestException('Një llogari nuk u gjet');
      if (!a.isPostable || !a.isActive) throw new BadRequestException(`Llogaria ${a.code} nuk pranon regjistrime`);
      if (a.code === RECEIVABLES || a.code === PAYABLES) {
        throw new BadRequestException(`${a.code} ${a.name}: saldo del nga faturat e papaguara, nuk shkruhet me dorë`);
      }
      if (seenAcc.has(a.id)) throw new BadRequestException(`Llogaria ${a.code} është dy herë`);
      seenAcc.add(a.id);
      if (!D(l.debit).isZero() && !D(l.credit).isZero()) throw new BadRequestException(`Llogaria ${a.code}: shëno ose debi, ose kredi`);
    }

    const counts = { sales: 0, purchase: 0 };
    if (input.invoices.length) {
      const ps = await tx.select({ id: partners.id }).from(partners).where(inArray(partners.id, [...new Set(input.invoices.map((i) => i.partnerId))]));
      const known = new Set(ps.map((p) => p.id));
      const keys = new Set<string>();
      for (const i of input.invoices) {
        counts[i.kind]++;
        if (!known.has(i.partnerId)) throw new BadRequestException(`Fatura ${i.number}: partneri nuk u gjet`);
        if (i.issueDate > input.date) throw new BadRequestException(`Fatura ${i.number}: data është pas datës së gjendjes fillestare`);
        if (i.dueDate && i.dueDate < i.issueDate) throw new BadRequestException(`Fatura ${i.number}: afati është para datës së faturës`);
        const key = i.kind === 'sales' ? `s|${i.number}` : `p|${i.partnerId}|${i.number}`;
        if (keys.has(key)) throw new BadRequestException(`Fatura ${i.number} është dy herë`);
        keys.add(key);
      }
      const salesNumbers = input.invoices.filter((i) => i.kind === 'sales').map((i) => i.number);
      if (salesNumbers.length) {
        const clash = await tx.select({ number: invoices.number }).from(invoices)
          .where(and(eq(invoices.kind, 'sales'), inArray(invoices.number, salesNumbers), sql`not (${invoices.opening} and ${invoices.status} = 'cancelled')`));
        if (clash.length) {
          throw new BadRequestException(`Numri ${clash.map((c) => c.number).join(', ')} i përket një fature shitjeje që ekziston në Kontabilist`);
        }
      }
      if ((counts.sales && !control[RECEIVABLES]) || (counts.purchase && !control[PAYABLES])) {
        throw new BadRequestException('Mungojnë llogaritë 1200 ose 2100 në planin kontabël');
      }
    }

    const t = this.totals(input);
    if (!t.debit.equals(t.credit)) {
      throw new BadRequestException(
        `Gjendja fillestare nuk balancon: debi ${t.debit.toFixed(2)}, kredi ${t.credit.toFixed(2)} (diferenca ${t.debit.minus(t.credit).abs().toFixed(2)})`,
      );
    }

    // Gjendja fillestare është pika e nisjes: asnjë regjistrim i postuar para saj.
    const [before] = await tx
      .select({ n: sql<number>`count(*)::int`, first: sql<string | null>`min(${journalEntries.date})::text` })
      .from(journalEntries)
      .where(and(eq(journalEntries.status, 'posted'), ne(journalEntries.source, 'opening'), sql`${journalEntries.date} < ${input.date}::date`));
    if (before.n > 0) {
      throw new BadRequestException(
        `Ka ${before.n} regjistrime të postuara para ${input.date} (i pari më ${before.first}). Zgjidh një datë jo më vonë se ${before.first}`,
      );
    }
    return { control, counts };
  }

  private totals(input: OpeningInput) {
    let debit = D(0);
    let credit = D(0);
    for (const l of input.lines) {
      debit = debit.plus(l.debit);
      credit = credit.plus(l.credit);
    }
    for (const i of input.invoices) {
      if (i.kind === 'sales') debit = debit.plus(i.amount);
      else credit = credit.plus(i.amount);
    }
    return { debit, credit };
  }

  private async load(tx: Tx) {
    const [ob] = await tx.select().from(openingBalances);
    const [first] = await tx
      .select({ date: sql<string | null>`min(${journalEntries.date})::text` })
      .from(journalEntries)
      .where(and(eq(journalEntries.status, 'posted'), ne(journalEntries.source, 'opening')));
    if (!ob) {
      return { status: 'none' as const, date: null, lines: [], invoices: [], journalEntryId: null, firstEntryDate: first.date, paid: [] };
    }
    const input = OpeningSchema.safeParse({ date: ob.date, lines: ob.lines, invoices: ob.invoices });
    let paid: { invoiceId: string; number: string | null; paid: string }[] = [];
    if (ob.journalEntryId) {
      const r = await tx.execute<{ invoiceId: string; number: string | null; paid: string }>(sql`
        select i.id as "invoiceId", i.number, sum(p.amount)::numeric(18,2)::text as paid
          from invoices i join invoice_payments p on p.invoice_id = i.id
         where i.journal_entry_id = ${ob.journalEntryId} and i.opening
         group by i.id, i.number`);
      paid = r.rows;
    }
    return {
      status: ob.status,
      date: ob.date,
      lines: ob.lines as OpeningInput['lines'],
      invoices: ob.invoices as OpeningInput['invoices'],
      journalEntryId: ob.journalEntryId,
      firstEntryDate: first.date,
      totals: input.success ? Object.fromEntries(Object.entries(this.totals(input.data)).map(([k, v]) => [k, v.toFixed(2)])) : null,
      paid,
      updatedAt: ob.updatedAt,
    };
  }
}
