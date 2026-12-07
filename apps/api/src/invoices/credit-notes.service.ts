import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import { DbService, type Tx } from '../db/db.service';
import {
  accounts, businesses, users, creditNoteLines, creditNotes, invoiceLines, invoicePayments, invoices, items, partners, stockDocuments, warehouses,
} from '../db/schema';
import { InventoryService } from '../inventory/inventory.service';
import { LedgerService } from '../ledger/ledger.service';
import {
  COGS, CONTROL_ACCOUNTS, CUSTOMER_REFUNDS, SUPPLIER_REFUNDS, creditNoteJournalLines, discountBreakdown, invoiceTotals, lineAmounts, purchaseCreditNoteJournalLines, vatBreakdown,
} from './invoice-math';

const decimal = (max: number, label: string) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim().replace(',', '.'))
    .refine((v) => new RegExp(`^\\d{1,14}(\\.\\d{1,${max}})?$`).test(v), `${label} duhet të jetë numër pozitiv me deri në ${max} decimale`);

export const CreditNoteSchema = z.object({
  invoiceId: z.uuid(),
  /** Vetëm për blerjet: numri i notës së furnitorit; pa të, dokumenti është yni (vetëm numri KF-…) */
  number: z.string().trim().max(50).nullish().transform((v) => v || null),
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
      /** Rabati ekstra në % mbi çmimin pas zbritjes së faturës */
      extraDiscountPercent: decimal(2, 'Rabati ekstra').refine((v) => Number(v) < 100, 'Rabati ekstra duhet të jetë nën 100%').optional(),
    }))
    .min(1, 'Zgjidh të paktën një rresht')
    .max(500),
});
export type CreditNoteInput = z.infer<typeof CreditNoteSchema>;

export const ListCreditNotesSchema = z.object({
  kind: z.enum(['sales', 'purchase']).optional(),
  invoiceId: z.uuid().optional(),
  partnerId: z.uuid().optional(),
  status: z.enum(['issued', 'cancelled']).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});

const CancelSchema = z.object({ date: z.iso.date().optional() });
export { CancelSchema as CancelCreditNoteSchema };

/** Titulli i dokumentit sipas llojit: kthimi i mallit te furnitori del si në praktikë ("Kthim malli te furnitori"). */
export function documentTitle(kind: 'sales' | 'purchase', returnGoods: boolean) {
  if (kind === 'purchase') return returnGoods ? 'Kthim malli te furnitori' : 'Zbritje nga furnitori';
  return returnGoods ? 'Notë krediti · kthim malli' : 'Notë krediti';
}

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
          id: creditNotes.id, kind: creditNotes.kind, number: creditNotes.number, ownNumber: creditNotes.ownNumber, status: creditNotes.status, issueDate: creditNotes.issueDate,
          invoiceId: creditNotes.invoiceId, invoiceNumber: invoices.number, partnerId: creditNotes.partnerId, partnerName: partners.name,
          reason: creditNotes.reason, returnGoods: creditNotes.returnGoods,
          subtotal: creditNotes.subtotal, vatTotal: creditNotes.vatTotal, total: creditNotes.total,
          applied: creditNotes.applied, refund: creditNotes.refund,
        })
        .from(creditNotes)
        .innerJoin(invoices, eq(invoices.id, creditNotes.invoiceId))
        .innerJoin(partners, eq(partners.id, creditNotes.partnerId))
        .where(and(
          f.kind ? eq(creditNotes.kind, f.kind) : undefined,
          f.invoiceId ? eq(creditNotes.invoiceId, f.invoiceId) : undefined,
          f.partnerId ? eq(creditNotes.partnerId, f.partnerId) : undefined,
          f.status ? eq(creditNotes.status, f.status) : undefined,
          f.from ? gte(creditNotes.issueDate, f.from) : undefined,
          f.to ? lte(creditNotes.issueDate, f.to) : undefined,
        ))
        .orderBy(desc(creditNotes.issueDate), desc(creditNotes.createdAt)));
  }

  get(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.load(tx, id));
  }

  /**
   * Shitje: nota jonë për blerësin ul të hyrat dhe TVSH-në e daljes në datën e notës, ul borxhin e faturës sa i ka mbetur
   * (kompensim) dhe pjesën tjetër e regjistron si detyrim për kthim te klienti (2120). Malli i kthyer hyn me koston e shitjes.
   * Blerje: nota e furnitorit (me numrin e tij) ul koston/stokun dhe TVSH-në e zbritshme në datën e notës, ul borxhin ndaj
   * furnitorit (2100) dhe pjesën e paguar më parë e regjistron si të arkëtueshme nga furnitori (1210). Malli i kthyer del
   * nga magazina me koston mesatare; diferenca me shumën e notës shkon në 5100.
   */
  create(ctx: BusinessContext, input: CreditNoteInput) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [inv] = await tx.select().from(invoices).where(eq(invoices.id, input.invoiceId)).for('update');
      if (!inv) throw new NotFoundException('Fatura nuk u gjet');
      if (inv.status !== 'issued') {
        throw new BadRequestException(`Nota e kreditit lëshohet vetëm për faturat e ${inv.kind === 'sales' ? 'lëshuara' : 'regjistruara'}`);
      }
      const purchase = inv.kind === 'purchase';
      if (purchase && input.number) {
        const [dup] = await tx.select({ id: creditNotes.id }).from(creditNotes).where(and(
          eq(creditNotes.kind, 'purchase'), eq(creditNotes.partnerId, inv.partnerId), eq(creditNotes.number, input.number), eq(creditNotes.status, 'issued'),
        ));
        if (dup) throw new BadRequestException(`Nota nr. ${input.number} e këtij furnitori është regjistruar tashmë`);
      }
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
        const extraDiscountPercent = l.extraDiscountPercent ?? '0';
        const amounts = lineAmounts({ quantity: l.quantity, unitPrice, discountPercent: o.discountPercent, extraDiscountPercent, vatRate: o.vatRate });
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
          quantity: l.quantity, unitPrice, discountPercent: o.discountPercent, extraDiscountPercent, vatRate: o.vatRate, ...amounts,
          vatExempt: o.vatExempt, vatDeductible: o.vatDeductible,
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
      const memo = `${partner.name} · fatura ${inv.number}`;
      let journal;
      // Blerje me kthim malli: vlera me të cilën artikujt dalin nga magazina (kosto mesatare), sipas rreshtit
      const stockValues = new Map<string, Decimal>();
      if (purchase) {
        const itemIds = [...new Set(lines.flatMap((l) => (l.itemId ? [l.itemId] : [])))];
        const stockAcc = new Map(itemIds.length
          ? (await tx.select({ id: items.id, acc: items.stockAccountId }).from(items).where(inArray(items.id, itemIds))).map((i) => [i.id, i.acc]) : []);
        if (input.returnGoods && itemIds.length) {
          const withItems = lines.filter((l) => l.itemId);
          const vals = await this.inventory.outflowValues(tx, ctx, withItems.map((l) => ({ itemId: l.itemId!, quantity: new Decimal(l.quantity) })));
          withItems.forEach((l, i) => stockValues.set(l.invoiceLineId, vals[i]));
        }
        journal = purchaseCreditNoteJournalLines({
          // Zbritshmëria ndjek rreshtin e faturës (ruajtur në lëshim sipas statusit të TVSH-së në atë datë)
          vatRegistered: true, applied: applied.toFixed(2), refund: refund.toFixed(2), memo,
          accounts: { payables: acc.payables, vatDeductible: acc.vatDeductible, refunds: acc.supplierRefunds, cogs: acc.cogs },
          lines: lines.map((l) => ({
            ...l, item: !!l.itemId, projectId: byId.get(l.invoiceLineId)!.projectId,
            stock: l.itemId && stockValues.has(l.invoiceLineId) ? { accountId: stockAcc.get(l.itemId)!, value: stockValues.get(l.invoiceLineId)!.toFixed(2) } : null,
          })),
        });
      } else {
        journal = creditNoteJournalLines({
          // Kthimi i ngarkohet projektit të rreshtit të faturës
          lines: lines.map((l) => ({ ...l, projectId: byId.get(l.invoiceLineId)!.projectId })), applied: applied.toFixed(2), refund: refund.toFixed(2), memo,
          accounts: { receivables: acc.receivables, vatPayable: acc.vatPayable, refunds: acc.refunds },
        });
      }
      const entryId = await this.ledger.insertEntry(tx, ctx, {
        date: input.issueDate, description: 'Notë krediti', source: 'credit_note', post: false, lines: journal,
      });
      const [note] = await tx.insert(creditNotes).values({
        businessId: ctx.businessId, kind: inv.kind, number: purchase ? (input.number ?? '') : '', invoiceId: inv.id, partnerId: inv.partnerId, issueDate: input.issueDate,
        reason: input.reason, returnGoods: input.returnGoods, warehouseId: input.warehouseId,
        ...totals, applied: applied.toFixed(2), refund: refund.toFixed(2), journalEntryId: entryId, createdBy: ctx.userId,
      }).returning({ id: creditNotes.id, number: creditNotes.number, ownNumber: creditNotes.ownNumber });
      const docName = purchase
        ? `${documentTitle('purchase', input.returnGoods)} nr. ${note.ownNumber}${note.number !== note.ownNumber ? ` (nota e furnitorit ${note.number})` : ''}`
        : `Notë krediti nr. ${note.number}`;
      await tx.execute(sql`
        update journal_entries set description = ${`${docName} (fatura ${inv.number}) · ${partner.name}`}, status = 'posted'
         where id = ${entryId}`);
      await tx.insert(creditNoteLines).values(lines.map((l, i) => ({ businessId: ctx.businessId, creditNoteId: note.id, lineNo: i + 1, ...l })));
      if (applied.gt(0)) {
        await tx.insert(invoicePayments).values({
          businessId: ctx.businessId, invoiceId: inv.id, creditNoteId: note.id, amount: applied.toFixed(2), date: input.issueDate,
        });
      }
      if (purchase) await this.inventory.fromPurchaseCreditNote(tx, ctx, note.id, stockValues);
      else await this.inventory.fromCreditNote(tx, ctx, note.id);
      await this.ledger.audit(tx, ctx, 'issue', 'credit_note', note.id, { ...input, number: note.number, ownNumber: note.ownNumber, journalEntryId: entryId });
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
      const reversalId = await this.ledger.reverseInTx(tx, ctx, n.journalEntryId, d, `Anulim i ${n.kind === 'purchase' ? `dokumentit ${n.ownNumber}` : `notës së kreditit nr. ${n.number}`}`);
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
    const codes = [...Object.values(CONTROL_ACCOUNTS), CUSTOMER_REFUNDS, SUPPLIER_REFUNDS, COGS];
    const rows = await tx.select({ id: accounts.id, code: accounts.code }).from(accounts).where(inArray(accounts.code, codes));
    const by = new Map(rows.map((r) => [r.code, r.id]));
    const get = (c: string) => {
      const id = by.get(c);
      if (!id) throw new BadRequestException(`Mungon llogaria ${c} në planin kontabël`);
      return id;
    };
    return {
      get receivables() { return get(CONTROL_ACCOUNTS.receivables); },
      get vatPayable() { return get(CONTROL_ACCOUNTS.vatPayable); },
      get refunds() { return get(CUSTOMER_REFUNDS); },
      get payables() { return get(CONTROL_ACCOUNTS.payables); },
      get vatDeductible() { return get(CONTROL_ACCOUNTS.vatDeductible); },
      get supplierRefunds() { return get(SUPPLIER_REFUNDS); },
      get cogs() { return get(COGS); },
    };
  }

  private async load(tx: Tx, id: string) {
    const [n] = await tx.select().from(creditNotes).where(eq(creditNotes.id, id));
    if (!n) throw new NotFoundException('Nota e kreditit nuk u gjet');
    const [partner] = await tx.select().from(partners).where(eq(partners.id, n.partnerId));
    const [invoice] = await tx.select({ id: invoices.id, number: invoices.number, issueDate: invoices.issueDate, total: invoices.total })
      .from(invoices).where(eq(invoices.id, n.invoiceId));
    const [biz] = await tx.select({ vatRegistered: businesses.vatRegistered }).from(businesses).where(eq(businesses.id, n.businessId));
    const [creator] = await tx.select({ name: users.fullName }).from(users).where(eq(users.id, n.createdBy));
    const lines = await tx
      .select({
        id: creditNoteLines.id, lineNo: creditNoteLines.lineNo, invoiceLineId: creditNoteLines.invoiceLineId, description: creditNoteLines.description,
        accountId: creditNoteLines.accountId, accountCode: accounts.code, accountName: accounts.name, itemId: creditNoteLines.itemId, itemCode: items.code,
        quantity: creditNoteLines.quantity, unit: invoiceLines.unit, unitPrice: creditNoteLines.unitPrice, discountPercent: creditNoteLines.discountPercent,
        extraDiscountPercent: creditNoteLines.extraDiscountPercent,
        vatRate: creditNoteLines.vatRate, net: creditNoteLines.net, vat: creditNoteLines.vat, total: creditNoteLines.total,
        vatExempt: creditNoteLines.vatExempt, vatDeductible: creditNoteLines.vatDeductible,
      })
      .from(creditNoteLines)
      .innerJoin(accounts, eq(accounts.id, creditNoteLines.accountId))
      .innerJoin(invoiceLines, eq(invoiceLines.id, creditNoteLines.invoiceLineId))
      .leftJoin(items, eq(items.id, creditNoteLines.itemId))
      .where(eq(creditNoteLines.creditNoteId, id))
      .orderBy(asc(creditNoteLines.lineNo));
    const [stock] = await tx.select({ id: stockDocuments.id, number: stockDocuments.number, status: stockDocuments.status, warehouseName: warehouses.name })
      .from(stockDocuments).innerJoin(warehouses, eq(warehouses.id, stockDocuments.warehouseId)).where(eq(stockDocuments.creditNoteId, id));
    return {
      ...n, title: documentTitle(n.kind, n.returnGoods), documentNumber: n.ownNumber ?? n.number,
      /** Numri i notës së furnitorit, kur dokumenti nuk është vetëm yni */
      supplierNumber: n.kind === 'purchase' && n.number !== n.ownNumber ? n.number : null,
      createdByName: creator?.name ?? null, partner, invoice, vatRegistered: biz.vatRegistered,
      lines: lines.map((l) => ({ ...l, ...discountBreakdown(l) })), vatBreakdown: vatBreakdown(lines), stockDocument: stock ?? null };
  }
}
