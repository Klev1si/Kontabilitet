import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import { DbService, type Tx } from '../db/db.service';
import { accounts, bankStatementLines, invoices, partners, paymentAllocations, payments } from '../db/schema';
import { INVOICE_ACCOUNTS } from '../invoices/invoices.service';
import { LedgerService } from '../ledger/ledger.service';

const money = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim().replace(',', '.'))
  .refine((v) => /^\d{1,16}(\.\d{1,2})?$/.test(v) && Number(v) > 0, 'Shuma duhet të jetë numër pozitiv me deri në 2 decimale');

const AllocationSchema = z.object({ invoiceId: z.uuid(), amount: money });

export const PaymentSchema = z.object({
  kind: z.enum(['receipt', 'disbursement']),
  partnerId: z.uuid(),
  date: z.iso.date(),
  amount: money,
  moneyAccountId: z.uuid(),
  reference: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(500).optional(),
  allocations: z.array(AllocationSchema).max(200).default([]),
});
export type PaymentInput = z.infer<typeof PaymentSchema>;

export const AllocateSchema = z.object({ allocations: z.array(AllocationSchema).min(1).max(200) });
export const CancelPaymentSchema = z.object({
  reason: z.string().trim().min(3, 'Shkruaj arsyen e anulimit').max(500),
  date: z.iso.date().optional(),
});
export const PaymentListQuery = z.object({
  kind: z.enum(['receipt', 'disbursement']).optional(),
  partnerId: z.uuid().optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});

const ALLOCATED = sql`(select coalesce(sum(a.amount), 0) from payment_allocations a where a.payment_id = "payments"."id")`;

@Injectable()
export class PaymentsService {
  constructor(
    private readonly dbs: DbService,
    private readonly ledger: LedgerService,
  ) {}

  list(ctx: BusinessContext, q: z.infer<typeof PaymentListQuery>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => {
      const conds = [];
      if (q.kind) conds.push(eq(payments.kind, q.kind));
      if (q.partnerId) conds.push(eq(payments.partnerId, q.partnerId));
      if (q.from) conds.push(gte(payments.date, q.from));
      if (q.to) conds.push(lte(payments.date, q.to));
      return tx
        .select({
          id: payments.id, kind: payments.kind, status: payments.status, date: payments.date, amount: payments.amount,
          partnerId: payments.partnerId, partnerName: partners.name, reference: payments.reference,
          moneyAccountCode: accounts.code, moneyAccountName: accounts.name,
          allocated: sql<string>`${ALLOCATED}::text`,
          unallocated: sql<string>`(case when "payments"."status" = 'posted' then "payments"."amount" - ${ALLOCATED} else 0 end)::text`,
        })
        .from(payments)
        .innerJoin(partners, eq(partners.id, payments.partnerId))
        .innerJoin(accounts, eq(accounts.id, payments.moneyAccountId))
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(desc(payments.date), desc(payments.createdAt));
    });
  }

  get(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.load(tx, id));
  }

  /**
   * Arkëtim: Db Arka/Banka / Kr 1200 Klientët. Pagesë: Db 2100 Furnitorët / Kr Arka/Banka.
   * Pjesa që nuk lidhet me fatura mbetet avans dhe mund të lidhet më vonë.
   */
  create(ctx: BusinessContext, input: PaymentInput) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => this.load(tx, await this.createInTx(tx, ctx, input)));
  }

  /** Krijon dhe poston pagesën brenda një transaksioni ekzistues (p.sh. nga ekstrakti bankar). Kthen id-në. */
  async createInTx(tx: Tx, ctx: BusinessContext, input: PaymentInput) {
    const [p] = await tx.select().from(partners).where(eq(partners.id, input.partnerId));
    if (!p) throw new BadRequestException('Partneri nuk u gjet');
    const [money] = await tx.select().from(accounts).where(eq(accounts.id, input.moneyAccountId));
    if (!money || money.type !== 'asset' || !money.isPostable || !money.isActive) {
      throw new BadRequestException('Zgjidh arkën ose bankën (llogari aktive aseti)');
    }
    this.checkAllocationTotal(input.amount, input.allocations);
    const [counter] = await tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(eq(accounts.code, input.kind === 'receipt' ? INVOICE_ACCOUNTS.receivable : INVOICE_ACCOUNTS.payable), eq(accounts.isActive, true)));
    if (!counter) throw new BadRequestException('Mungon llogaria 1200 ose 2100 në planin kontabël');

    const id = randomUUID();
    await tx.insert(payments).values({
      id, businessId: ctx.businessId, kind: input.kind, partnerId: input.partnerId, date: input.date, amount: input.amount,
      moneyAccountId: input.moneyAccountId, reference: input.reference, notes: input.notes, createdBy: ctx.userId,
    });
    await this.insertAllocations(tx, ctx, id, input.allocations);

    const receipt = input.kind === 'receipt';
    const label = receipt ? 'Arkëtim nga' : 'Pagesë te';
    const ref = input.reference ? ` (${input.reference})` : '';
    const entryId = await this.ledger.insertDraftInTx(tx, ctx, {
      date: input.date, description: `${label} ${p.name}${ref}`, source: 'payment',
      lines: [
        { accountId: receipt ? input.moneyAccountId : counter.id, debit: input.amount, credit: '0' },
        { accountId: receipt ? counter.id : input.moneyAccountId, debit: '0', credit: input.amount, memo: p.name },
      ],
    });
    await this.ledger.postInTx(tx, ctx, entryId);
    await tx.update(payments).set({ journalEntryId: entryId }).where(eq(payments.id, id));
    await this.ledger.audit(tx, ctx, 'create', 'payment', id, input);
    return id;
  }

  /** Lidh pjesën e pashpërndarë (avansin) me fatura. */
  allocate(ctx: BusinessContext, id: string, input: z.infer<typeof AllocateSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const pay = await this.load(tx, id);
      if (pay.status !== 'posted') throw new BadRequestException('Pagesa është anuluar');
      this.checkAllocationTotal(pay.unallocated, input.allocations, 'Shuma e kalon pjesën e pashpërndarë të pagesës');
      await this.insertAllocations(tx, ctx, id, input.allocations);
      await this.ledger.audit(tx, ctx, 'allocate', 'payment', id, input);
      return this.load(tx, id);
    });
  }

  cancel(ctx: BusinessContext, id: string, input: z.infer<typeof CancelPaymentSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await this.cancelInTx(tx, ctx, id, input);
      return this.load(tx, id);
    });
  }

  /** Anulon pagesën me storno. Rreshti i bankës i barazuar me të kthehet i hapur. */
  async cancelInTx(tx: Tx, ctx: BusinessContext, id: string, input: z.infer<typeof CancelPaymentSchema>) {
    const pay = await this.load(tx, id);
    if (pay.status !== 'posted') throw new BadRequestException('Pagesa është anuluar tashmë');
    const reversalId = await this.ledger.insertReversal(tx, ctx, pay.journalEntryId!, input.date ?? pay.date, 'payment');
    await tx.update(payments).set({ status: 'cancelled', cancelEntryId: reversalId, cancelReason: input.reason }).where(eq(payments.id, id));
    await tx
      .update(bankStatementLines)
      .set({ status: 'open', paymentId: null, createdPayment: false })
      .where(eq(bankStatementLines.paymentId, id));
    await this.ledger.audit(tx, ctx, 'cancel', 'payment', id, input);
  }

  private checkAllocationTotal(amount: string, allocations: { invoiceId: string; amount: string }[], msg = 'Shuma e shpërndarë te faturat e kalon shumën e pagesës') {
    const ids = new Set(allocations.map((a) => a.invoiceId));
    if (ids.size !== allocations.length) throw new BadRequestException('E njëjta faturë është zgjedhur dy herë');
    // Një pagesë mund të lidhet me të njëjtën faturë edhe më vonë (p.sh. avansi); çdo lidhje është rresht më vete.
    const total = allocations.reduce((s, a) => s.plus(a.amount), new Decimal(0));
    if (total.gt(amount)) throw new BadRequestException(msg);
  }

  private async insertAllocations(tx: Tx, ctx: BusinessContext, paymentId: string, allocations: { invoiceId: string; amount: string }[]) {
    if (!allocations.length) return;
    const found = await tx.select({ id: invoices.id }).from(invoices).where(inArray(invoices.id, [...new Set(allocations.map((a) => a.invoiceId))]));
    if (found.length !== allocations.length) throw new BadRequestException('Një nga faturat nuk u gjet');
    for (const a of allocations) {
      await tx.insert(paymentAllocations).values({ businessId: ctx.businessId, paymentId, invoiceId: a.invoiceId, amount: a.amount });
    }
  }

  private async load(tx: Tx, id: string) {
    const [row] = await tx
      .select({ p: payments, allocated: sql<string>`${ALLOCATED}::text` })
      .from(payments)
      .where(eq(payments.id, id));
    if (!row) throw new NotFoundException('Pagesa nuk u gjet');
    const pay = row.p;
    const [partner] = await tx.select().from(partners).where(eq(partners.id, pay.partnerId));
    const [money] = await tx.select({ code: accounts.code, name: accounts.name }).from(accounts).where(eq(accounts.id, pay.moneyAccountId));
    const allocations = await tx
      .select({ id: paymentAllocations.id, invoiceId: paymentAllocations.invoiceId, amount: paymentAllocations.amount, number: invoices.number, issueDate: invoices.issueDate, grossTotal: invoices.grossTotal })
      .from(paymentAllocations)
      .innerJoin(invoices, eq(invoices.id, paymentAllocations.invoiceId))
      .where(eq(paymentAllocations.paymentId, id))
      .orderBy(asc(invoices.issueDate));
    const unallocated = pay.status === 'posted' ? new Decimal(pay.amount).minus(row.allocated).toFixed(2) : '0.00';
    return { ...pay, partner, partnerName: partner.name, moneyAccountCode: money.code, moneyAccountName: money.name, allocated: new Decimal(row.allocated).toFixed(2), unallocated, allocations };
  }
}
