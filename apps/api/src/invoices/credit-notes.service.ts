import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import { DbService, type Tx } from '../db/db.service';
import {
  accounts, businesses, creditNoteLines, creditNotes, invoiceLines, invoicePayments, invoices, items, partners, stockDocuments, warehouses,
} from '../db/schema';
import { InventoryService } from '../inventory/inventory.service';
import { LedgerService } from '../ledger/ledger.service';
import { CONTROL_ACCOUNTS, CUSTOMER_REFUNDS, creditNoteJournalLines, invoiceTotals, lineAmounts, vatBreakdown } from './invoice-math';

const decimal = (max: number, label: string) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim().replace(',', '.'))
    .refine((v) => new RegExp(`^\\d{1,14}(\\.\\d{1,${max}})?$`).test(v), `${label} duhet të jetë numër pozitiv me deri në ${max} decimale`);

export const CreditNoteSchema = z.object({
  invoiceId: z.uuid(),
  issueDate: z.iso.date(),
  reason: z.string().trim().min(3, 'Shëno arsyen (p.sh. kthim malli, zbritje, gabim në çmim)').max(500),
  /** Malli kthehet në magazinë; përndryshe nota është vetëm zbritje/korrigjim çmimi */
  returnGoods: z.boolean().default(false),
  warehouseId: z.uuid().nullish().transform((v) => v ?? null),
  lines: z
    .array(z.object({
      invoiceLineId: z.uuid(),
      quantity: decimal(3, 'Sasia').refine((v) => Number(v) > 0, 'Sasia duhet të jetë më e madhe se 0'),
      /** Çmimi për njësi që kreditohet; pa të, çmimi i faturës */
      unitPrice: decimal(4, 'Çmimi').optional(),
    }))
    .min(1, 'Zgjidh të paktën një rresht')
    .max(500),
});
export type CreditNoteInput = z.infer<typeof CreditNoteSchema>;

export const ListCreditNotesSchema = z.object({
  invoiceId: z.uuid().optional(),
  partnerId: z.uuid().optional(),
  status: z.enum(['issued', 'cancelled']).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});

const CancelSchema = z.object({ date: z.iso.date().optional() });
export { CancelSchema as CancelCreditNoteSchema };

@Injectable()
export class CreditNotesService {
  constructor(
    private readonly dbs: DbService,
    private readonly ledger: LedgerService,
    private readonly inventory: InventoryService,
  ) {}

  list(ctx: BusinessContext, f: z.infer<typeof ListCreditNotesSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) =>
      tx
        .select({
          id: creditNotes.id, number: creditNotes.number, status: creditNotes.status, issueDate: creditNotes.issueDate,
          invoiceId: creditNotes.invoiceId, invoiceNumber: invoices.number, partnerId: creditNotes.partnerId, partnerName: partners.name,
          reason: creditNotes.reason, returnGoods: creditNotes.returnGoods,
          subtotal: creditNotes.subtotal, vatTotal: creditNotes.vatTotal, total: creditNotes.total,
          applied: creditNotes.applied, refund: creditNotes.refund,
        })
        .from(creditNotes)
        .innerJoin(invoices, eq(invoices.id, creditNotes.invoiceId))
        .innerJoin(partners, eq(partners.id, creditNotes.partnerId))
        .where(and(
          f.invoiceId ? eq(creditNotes.invoiceId, f.invoiceId) : undefined,
          f.partnerId ? eq(creditNotes.partnerId, f.partnerId) : undefined,
          f.status ? eq(creditNotes.status, f.status) : undefined,
          f.from ? gte(creditNotes.issueDate, f.from) : undefined,
          f.to ? lte(creditNotes.issueDate, f.to) : undefined,
        ))
        .orderBy(desc(creditNotes.issueDate), desc(creditNotes.sequence)));
  }

  get(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.load(tx, id));
  }

  /**
   * Lëshimi i notës së kreditit për një faturë shitjeje: ul të hyrat dhe TVSH-në e daljes në datën e notës,
   * ul borxhin e faturës sa i ka mbetur (kompensim) dhe pjesën tjetër e regjistron si detyrim për kthim te klienti (2120).
   * Me kthim malli, artikujt hyjnë në magazinë me koston e shitjes origjinale.
   */
  create(ctx: BusinessContext, input: CreditNoteInput) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [inv] = await tx.select().from(invoices).where(eq(invoices.id, input.invoiceId)).for('update');
      if (!inv) throw new NotFoundException('Fatura nuk u gjet');
      if (inv.kind !== 'sales') throw new BadRequestException('Nota e kreditit lëshohet për faturat e shitjes');
      if (inv.status !== 'issued') throw new BadRequestException('Nota e kreditit lëshohet vetëm për faturat e lëshuara');
      if (inv.opening) throw new BadRequestException('Fatura nga gjendja fillestare nuk ka rreshta; korrigjoje te Gjendja fillestare');
      if (input.issueDate < inv.issueDate) throw new BadRequestException('Nota e kreditit nuk mund të jetë para datës së faturës');
      if (input.warehouseId) {
        const [w] = await tx.select({ id: warehouses.id }).from(warehouses).where(eq(warehouses.id, input.warehouseId));
        if (!w) throw new BadRequestException('Magazina nuk u gjet');
      }

      const orig = await tx.select().from(invoiceLines).where(eq(invoiceLines.invoiceId, inv.id)).orderBy(asc(invoiceLines.lineNo));
      const byId = new Map(orig.map((l) => [l.id, l]));
      const credited = await this.creditedByLine(tx, inv.id);
      const seen = new Set<string>();
      const lines = input.lines.map((l) => {
        const o = byId.get(l.invoiceLineId);
        if (!o) throw new BadRequestException('Rreshti nuk është nga kjo faturë');
        if (seen.has(o.id)) throw new BadRequestException(`Rreshti ${o.lineNo} është zgjedhur dy herë`);
        seen.add(o.id);
        const unitPrice = l.unitPrice ?? o.unitPrice;
        if (new Decimal(unitPrice).gt(o.unitPrice)) throw new BadRequestException(`Rreshti ${o.lineNo}: çmimi nuk mund të jetë më i lartë se në faturë`);
        const amounts = lineAmounts({ quantity: l.quantity, unitPrice, discountPercent: o.discountPercent, vatRate: o.vatRate });
        if (!new Decimal(amounts.net).gt(0)) throw new BadRequestException(`Rreshti ${o.lineNo}: vlera për kreditim është zero`);
        const prev = credited.get(o.id) ?? { net: new Decimal(0), quantity: new Decimal(0) };
        if (input.returnGoods) {
          const leftQty = new Decimal(o.quantity).minus(prev.quantity);
          if (new Decimal(l.quantity).gt(leftQty)) {
            throw new BadRequestException(`Rreshti ${o.lineNo}: mund të kthehen edhe ${leftQty.toString()} ${o.unit ?? ''}`.trim());
          }
        }
        const leftNet = new Decimal(o.net).minus(prev.net);
        if (new Decimal(amounts.net).gt(leftNet)) {
          throw new BadRequestException(`Rreshti ${o.lineNo}: mund të kreditohen edhe ${leftNet.toFixed(2)} € (pa TVSH)`);
        }
        return {
          invoiceLineId: o.id, description: o.description, accountId: o.accountId, itemId: o.itemId,
          quantity: l.quantity, unitPrice, discountPercent: o.discountPercent, vatRate: o.vatRate, ...amounts,
        };
      });
      const totals = invoiceTotals(lines);

      const [{ paid }] = await tx.select({ paid: sql<string>`coalesce(sum(${invoicePayments.amount}), 0)` })
        .from(invoicePayments).where(eq(invoicePayments.invoiceId, inv.id));
      const remaining = new Decimal(inv.total).minus(paid);
      const applied = Decimal.min(new Decimal(totals.total), Decimal.max(remaining, 0));
      const refund = new Decimal(totals.total).minus(applied);

      const acc = await this.accountIds(tx);
      const [partner] = await tx.select({ name: partners.name }).from(partners).where(eq(partners.id, inv.partnerId));
      const entryId = await this.ledger.insertEntry(tx, ctx, {
        date: input.issueDate, description: 'Notë krediti', source: 'credit_note', post: false,
        lines: creditNoteJournalLines({
          lines, applied: applied.toFixed(2), refund: refund.toFixed(2),
          accounts: { receivables: acc.receivables, vatPayable: acc.vatPayable, refunds: acc.refunds },
          memo: `${partner.name} · fatura ${inv.number}`,
        }),
      });
      const [note] = await tx.insert(creditNotes).values({
        businessId: ctx.businessId, number: '', sequence: 0, invoiceId: inv.id, partnerId: inv.partnerId, issueDate: input.issueDate,
        reason: input.reason, returnGoods: input.returnGoods, warehouseId: input.warehouseId,
        ...totals, applied: applied.toFixed(2), refund: refund.toFixed(2), journalEntryId: entryId, createdBy: ctx.userId,
      }).returning({ id: creditNotes.id, number: creditNotes.number });
      await tx.execute(sql`
        update journal_entries set description = ${`Notë krediti nr. ${note.number} (fatura ${inv.number}) · ${partner.name}`}, status = 'posted'
         where id = ${entryId}`);
      await tx.insert(creditNoteLines).values(lines.map((l, i) => ({ businessId: ctx.businessId, creditNoteId: note.id, lineNo: i + 1, ...l })));
      if (applied.gt(0)) {
        await tx.insert(invoicePayments).values({
          businessId: ctx.businessId, invoiceId: inv.id, creditNoteId: note.id, amount: applied.toFixed(2), date: input.issueDate,
        });
      }
      await this.inventory.fromCreditNote(tx, ctx, note.id);
      await this.ledger.audit(tx, ctx, 'issue', 'credit_note', note.id, { ...input, number: note.number, journalEntryId: entryId });
      return this.load(tx, note.id);
    });
  }

  /** Anulimi: storno e regjistrimit, hiqet kompensimi me faturën dhe anulohet kthimi në magazinë. */
  cancel(ctx: BusinessContext, id: string, date?: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [n] = await tx.select().from(creditNotes).where(eq(creditNotes.id, id)).for('update');
      if (!n) throw new NotFoundException('Nota e kreditit nuk u gjet');
      if (n.status !== 'issued') throw new BadRequestException('Nota e kreditit është anuluar tashmë');
      const d = date ?? n.issueDate;
      if (d < n.issueDate) throw new BadRequestException('Data e anulimit nuk mund të jetë para datës së notës');
      const reversalId = await this.ledger.reverseInTx(tx, ctx, n.journalEntryId, d, `Anulim i notës së kreditit nr. ${n.number}`);
      await tx.delete(invoicePayments).where(eq(invoicePayments.creditNoteId, id));
      await this.inventory.cancelBySource(tx, ctx, { creditNoteId: id }, d);
      await tx.update(creditNotes).set({ status: 'cancelled', reversalEntryId: reversalId }).where(eq(creditNotes.id, id));
      await this.ledger.audit(tx, ctx, 'cancel', 'credit_note', id, { reversalEntryId: reversalId, date: d });
      return this.load(tx, id);
    });
  }

  /** Sa është kredituar (neto) dhe sa është kthyer (sasi) për çdo rresht të faturës, nga notat e lëshuara. */
  async creditedByLine(tx: Tx, invoiceId: string) {
    const rows = await tx
      .select({
        invoiceLineId: creditNoteLines.invoiceLineId,
        net: sql<string>`sum(${creditNoteLines.net})`,
        quantity: sql<string>`coalesce(sum(${creditNoteLines.quantity}) filter (where ${creditNotes.returnGoods}), 0)`,
      })
      .from(creditNoteLines)
      .innerJoin(creditNotes, eq(creditNotes.id, creditNoteLines.creditNoteId))
      .where(and(eq(creditNotes.invoiceId, invoiceId), eq(creditNotes.status, 'issued')))
      .groupBy(creditNoteLines.invoiceLineId);
    return new Map(rows.map((r) => [r.invoiceLineId, { net: new Decimal(r.net), quantity: new Decimal(r.quantity) }]));
  }

  private async accountIds(tx: Tx) {
    const codes = [CONTROL_ACCOUNTS.receivables, CONTROL_ACCOUNTS.vatPayable, CUSTOMER_REFUNDS];
    const rows = await tx.select({ id: accounts.id, code: accounts.code }).from(accounts).where(inArray(accounts.code, codes));
    const by = new Map(rows.map((r) => [r.code, r.id]));
    for (const c of codes) if (!by.has(c)) throw new BadRequestException(`Mungon llogaria ${c} në planin kontabël`);
    return { receivables: by.get(CONTROL_ACCOUNTS.receivables)!, vatPayable: by.get(CONTROL_ACCOUNTS.vatPayable)!, refunds: by.get(CUSTOMER_REFUNDS)! };
  }

  private async load(tx: Tx, id: string) {
    const [n] = await tx.select().from(creditNotes).where(eq(creditNotes.id, id));
    if (!n) throw new NotFoundException('Nota e kreditit nuk u gjet');
    const [partner] = await tx.select().from(partners).where(eq(partners.id, n.partnerId));
    const [invoice] = await tx.select({ id: invoices.id, number: invoices.number, issueDate: invoices.issueDate, total: invoices.total })
      .from(invoices).where(eq(invoices.id, n.invoiceId));
    const [biz] = await tx.select({ vatRegistered: businesses.vatRegistered }).from(businesses).where(eq(businesses.id, n.businessId));
    const lines = await tx
      .select({
        id: creditNoteLines.id, lineNo: creditNoteLines.lineNo, invoiceLineId: creditNoteLines.invoiceLineId, description: creditNoteLines.description,
        accountId: creditNoteLines.accountId, accountCode: accounts.code, accountName: accounts.name, itemId: creditNoteLines.itemId, itemCode: items.code,
        quantity: creditNoteLines.quantity, unit: invoiceLines.unit, unitPrice: creditNoteLines.unitPrice, discountPercent: creditNoteLines.discountPercent,
        vatRate: creditNoteLines.vatRate, net: creditNoteLines.net, vat: creditNoteLines.vat, total: creditNoteLines.total,
      })
      .from(creditNoteLines)
      .innerJoin(accounts, eq(accounts.id, creditNoteLines.accountId))
      .innerJoin(invoiceLines, eq(invoiceLines.id, creditNoteLines.invoiceLineId))
      .leftJoin(items, eq(items.id, creditNoteLines.itemId))
      .where(eq(creditNoteLines.creditNoteId, id))
      .orderBy(asc(creditNoteLines.lineNo));
    const [stock] = await tx.select({ id: stockDocuments.id, number: stockDocuments.number, status: stockDocuments.status, warehouseName: warehouses.name })
      .from(stockDocuments).innerJoin(warehouses, eq(warehouses.id, stockDocuments.warehouseId)).where(eq(stockDocuments.creditNoteId, id));
    return { ...n, partner, invoice, vatRegistered: biz.vatRegistered, lines, vatBreakdown: vatBreakdown(lines), stockDocument: stock ?? null };
  }
}
