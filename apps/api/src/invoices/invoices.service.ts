import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import { DbService, type Tx } from '../db/db.service';
import { accounts, businessCategories, businesses, fiscalCoupons, fiscalDevices, invoiceLines, invoices, items, partners, warehouses } from '../db/schema';
import { FiscalService, PAYMENT_METHODS } from '../fiscal/fiscal.service';
import { LedgerService } from '../ledger/ledger.service';
import { StockService } from '../stock/stock.service';

/** Normat e TVSH-së në Kosovë (Ligji për TVSH): 18% standarde, 8% e reduktuar, 0%. */
export const VAT_RATES = ['18', '8', '0'] as const;

/** Llogaritë që përdoren për postimin e faturave (sipas planit kontabël bazë). */
export const INVOICE_ACCOUNTS = {
  receivable: '1200',
  payable: '2100',
  vatOutput: '2200',
  vatInput: '1400',
} as const;

const decimal = (max: number, label: string) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim().replace(',', '.'))
    .refine((v) => new RegExp(`^\\d{1,14}(\\.\\d{1,${max}})?$`).test(v), `${label}: numër pozitiv me deri në ${max} decimale`);

export const PartnerSchema = z.object({
  kind: z.enum(['customer', 'supplier', 'both']).default('both'),
  name: z.string().trim().min(2).max(200),
  nui: z.string().trim().regex(/^\d{9}$/, 'NUI duhet të ketë 9 shifra').optional().or(z.literal('').transform(() => undefined)),
  vatNumber: z.string().trim().max(20).optional(),
  address: z.string().trim().max(300).optional(),
  municipality: z.string().trim().max(100).optional(),
  email: z.email().optional().or(z.literal('').transform(() => undefined)),
  phone: z.string().trim().max(40).optional(),
  isActive: z.boolean().optional(),
});
export type PartnerInput = z.infer<typeof PartnerSchema>;

export const EDI_ZERO_CODES = ['9', '10a', '10b', '10c', '11'] as const;

export const InvoiceLineSchema = z.object({
  description: z.string().trim().min(1).max(500),
  unit: z.string().trim().min(1).max(20).default('copë'),
  quantity: decimal(3, 'Sasia').refine((v) => Number(v) > 0, 'Sasia duhet të jetë më e madhe se 0'),
  unitPrice: decimal(4, 'Çmimi'),
  discountPct: decimal(2, 'Zbritja').refine((v) => Number(v) <= 100, 'Zbritja deri në 100%').default('0'),
  vatRate: z.union([z.string(), z.number()]).transform(String).pipe(z.enum(VAT_RATES, 'Norma e TVSH-së: 18, 8 ose 0')),
  vatExemptionReason: z.string().trim().max(200).optional(),
  /** Vetëm shitje me 0%: kolona e librit të shitjeve në EDI (parazgjedhja 9, e liruar) */
  ediZeroCode: z.enum(EDI_ZERO_CODES).optional(),
  /** Mund të mungojë kur rreshti ka artikull: merret nga artikulli */
  accountId: z.uuid().optional(),
  /** Artikulli nga katalogu; malli lëviz stokun kur fatura lëshohet */
  itemId: z.uuid().optional(),
  /** Magazina për mallin; parazgjedhje magazina e parë aktive */
  warehouseId: z.uuid().optional(),
}).refine((l) => l.accountId || l.itemId, { message: 'Zgjidh llogarinë ose artikullin', path: ['accountId'] });

export const InvoiceSchema = z.object({
  kind: z.enum(['sale', 'purchase']),
  /** Faturë kreditore për këtë faturë të lëshuar (lloji dhe partneri merren nga origjinalja) */
  creditNoteOf: z.uuid().optional(),
  partnerId: z.uuid(),
  issueDate: z.iso.date(),
  dueDate: z.iso.date().optional(),
  /** Vetëm për blerjet: numri në faturën e furnitorit */
  number: z.string().trim().min(1).max(60).optional(),
  notes: z.string().trim().max(1000).optional(),
  /** Mënyra e pagesës që shënohet në kuponin fiskal */
  paymentMethod: z.enum(PAYMENT_METHODS).default('other'),
  /**
   * Vetëm shitje: kuponi i lëshuar me dorë nga blloku i fiskalizuar kur SEF-i nuk punonte (UA 01/2026 neni 45).
   * Kuponi fiskal merr kohën e shitjes së vërtetë.
   */
  paperCoupon: z.object({
    number: z.string().trim().min(1, 'Shkruaj numrin serik të kuponit letër').max(40),
    soldAt: z.iso.datetime({ offset: true }),
  }).optional(),
  lines: z.array(InvoiceLineSchema).min(1, 'Fatura duhet të ketë të paktën një rresht').max(500),
  issue: z.boolean().default(false),
});
export type InvoiceInput = z.infer<typeof InvoiceSchema>;
export const UpdateInvoiceSchema = InvoiceSchema.omit({ kind: true, creditNoteOf: true });
export type UpdateInvoiceInput = z.infer<typeof UpdateInvoiceSchema>;

export const CancelSchema = z.object({
  reason: z.string().trim().min(3, 'Shkruaj arsyen e anulimit').max(500),
  /** Data e stornos; parazgjedhja është data e faturës */
  date: z.iso.date().optional(),
});

export const InvoiceListQuery = z.object({
  kind: z.enum(['sale', 'purchase']).optional(),
  partnerId: z.uuid().optional(),
  /** Vetëm faturat e lëshuara me mbetje për pagesë */
  open: z.enum(['true', 'false']).optional(),
  status: z.enum(['draft', 'issued', 'cancelled']).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});

type LineInput = z.infer<typeof InvoiceLineSchema>;

/** Sa është paguar dhe sa është kredituar një faturë; mbetja = bruto − kreditore − pagesa. */
const PAID = sql`(select coalesce(sum(a.amount), 0) from payment_allocations a join payments p on p.id = a.payment_id
  where a.invoice_id = "invoices"."id" and p.status = 'posted')`;
const CREDITED = sql`(select coalesce(sum(c.gross_total), 0) from invoices c where c.credit_note_of = "invoices"."id" and c.status = 'issued')`;
const BALANCE = sql`(case when "invoices"."status" = 'issued' and not "invoices"."is_credit_note"
  then "invoices"."gross_total" - ${CREDITED} - ${PAID} else 0 end)`;

/** Llogaritja e një rreshti; e njëjta formulë kontrollohet edhe nga baza (CHECK). */
export function computeLine(l: Pick<LineInput, 'quantity' | 'unitPrice' | 'discountPct' | 'vatRate'>) {
  const net = new Decimal(l.quantity).times(l.unitPrice).times(new Decimal(100).minus(l.discountPct)).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const vat = net.times(l.vatRate).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  return { net, vat, gross: net.plus(vat) };
}

@Injectable()
export class InvoicesService {
  constructor(
    private readonly dbs: DbService,
    private readonly ledger: LedgerService,
    private readonly fiscal: FiscalService,
    private readonly stock: StockService,
  ) {}

  // ---------- Partnerët ----------

  listPartners(ctx: BusinessContext, kind?: 'customer' | 'supplier') {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) =>
      tx
        .select()
        .from(partners)
        .where(kind ? inArray(partners.kind, [kind, 'both']) : undefined)
        .orderBy(asc(partners.name)),
    );
  }

  createPartner(ctx: BusinessContext, input: PartnerInput) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const id = randomUUID();
      await tx.insert(partners).values({ id, businessId: ctx.businessId, ...input });
      await this.ledger.audit(tx, ctx, 'create', 'partner', id, input);
      const [p] = await tx.select().from(partners).where(eq(partners.id, id));
      return p;
    });
  }

  updatePartner(ctx: BusinessContext, id: string, input: Partial<PartnerInput>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [p] = await tx.update(partners).set(input).where(eq(partners.id, id)).returning();
      if (!p) throw new NotFoundException('Partneri nuk u gjet');
      await this.ledger.audit(tx, ctx, 'update', 'partner', id, input);
      return p;
    });
  }

  // ---------- Faturat ----------

  list(ctx: BusinessContext, q: z.infer<typeof InvoiceListQuery>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => {
      const conds = [];
      if (q.kind) conds.push(eq(invoices.kind, q.kind));
      if (q.status) conds.push(eq(invoices.status, q.status));
      if (q.from) conds.push(gte(invoices.issueDate, q.from));
      if (q.to) conds.push(lte(invoices.issueDate, q.to));
      if (q.partnerId) conds.push(eq(invoices.partnerId, q.partnerId));
      if (q.open === 'true') conds.push(eq(invoices.status, 'issued'), eq(invoices.isCreditNote, false), sql`${BALANCE} > 0`);
      return tx
        .select({
          id: invoices.id, kind: invoices.kind, status: invoices.status, number: invoices.number,
          isCreditNote: invoices.isCreditNote, creditNoteOf: invoices.creditNoteOf,
          paid: sql<string>`${PAID}::text`, credited: sql<string>`${CREDITED}::text`, balance: sql<string>`${BALANCE}::text`,
          issueDate: invoices.issueDate, dueDate: invoices.dueDate, partnerId: invoices.partnerId, partnerName: partners.name,
          netTotal: invoices.netTotal, vatTotal: invoices.vatTotal, grossTotal: invoices.grossTotal,
          fiscalStatus: invoices.fiscalStatus,
        })
        .from(invoices)
        .innerJoin(partners, eq(partners.id, invoices.partnerId))
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(desc(invoices.issueDate), desc(invoices.seq), desc(invoices.createdAt));
    });
  }

  get(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.load(tx, id));
  }

  create(ctx: BusinessContext, input: InvoiceInput) {
    return this.withFiscalization(ctx, () =>
      this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
        const id = randomUUID();
        let kind = input.kind;
        if (input.creditNoteOf) {
          const orig = await this.load(tx, input.creditNoteOf);
          if (orig.isCreditNote) throw new BadRequestException('Nuk bëhet faturë kreditore për një faturë kreditore');
          if (orig.status !== 'issued') throw new BadRequestException('Fatura kreditore bëhet vetëm për një faturë të lëshuar');
          if (orig.partnerId !== input.partnerId) throw new BadRequestException('Fatura kreditore duhet të jetë për të njëjtin partner');
          kind = orig.kind;
        }
        const prepared = await this.prepare(tx, ctx, kind, input);
        await tx.insert(invoices).values({
          id, businessId: ctx.businessId, kind, partnerId: input.partnerId, issueDate: input.issueDate,
          dueDate: input.dueDate, number: kind === 'purchase' ? input.number : null, notes: input.notes, paymentMethod: input.paymentMethod,
          ...this.paperFields(kind, !!input.creditNoteOf, input.paperCoupon),
          isCreditNote: !!input.creditNoteOf, creditNoteOf: input.creditNoteOf ?? null,
          createdBy: ctx.userId, ...prepared.totals,
        });
        await tx.insert(invoiceLines).values(prepared.lines.map((l) => ({ ...l, businessId: ctx.businessId, invoiceId: id })));
        await this.ledger.audit(tx, ctx, 'create', 'invoice', id, input);
        if (input.issue) await this.issueInTx(tx, ctx, id);
        return id;
      }),
    );
  }

  update(ctx: BusinessContext, id: string, input: UpdateInvoiceInput) {
    return this.withFiscalization(ctx, () =>
      this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
        const inv = await this.load(tx, id);
        if (inv.status !== 'draft') throw new BadRequestException('Vetëm faturat draft ndryshohen');
        const prepared = await this.prepare(tx, ctx, inv.kind, input);
        await tx.delete(invoiceLines).where(eq(invoiceLines.invoiceId, id));
        await tx
          .update(invoices)
          .set({
            partnerId: input.partnerId, issueDate: input.issueDate, dueDate: input.dueDate ?? null,
            number: inv.kind === 'purchase' ? (input.number ?? null) : null, notes: input.notes ?? null, paymentMethod: input.paymentMethod,
            ...this.paperFields(inv.kind, inv.isCreditNote, input.paperCoupon),
            ...prepared.totals,
          })
          .where(eq(invoices.id, id));
        await tx.insert(invoiceLines).values(prepared.lines.map((l) => ({ ...l, businessId: ctx.businessId, invoiceId: id })));
        await this.ledger.audit(tx, ctx, 'update', 'invoice', id, input);
        if (input.issue) await this.issueInTx(tx, ctx, id);
        return id;
      }),
    );
  }

  deleteDraft(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const inv = await this.load(tx, id);
      if (inv.status !== 'draft') throw new BadRequestException('Vetëm faturat draft fshihen; fatura e lëshuar anulohet');
      await tx.delete(invoices).where(eq(invoices.id, id));
      await this.ledger.audit(tx, ctx, 'delete_draft', 'invoice', id);
    });
  }

  issue(ctx: BusinessContext, id: string) {
    return this.withFiscalization(ctx, () =>
      this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
        await this.issueInTx(tx, ctx, id);
        return id;
      }),
    );
  }

  /** Anulimi: storno e regjistrimit kontabël; fatura mbetet në regjistër me statusin "anuluar". */
  /**
   * Anulimi: storno e regjistrimit kontabël; fatura mbetet në regjistër me statusin "anuluar".
   * Nëse fatura ka kupon fiskal, krijohet kuponi i anulimit (CANCEL) që i referohet kuponit të shitjes.
   */
  async cancel(ctx: BusinessContext, id: string, input: z.infer<typeof CancelSchema>) {
    await this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const inv = await this.load(tx, id);
      if (inv.status !== 'issued') throw new BadRequestException('Vetëm faturat e lëshuara anulohen; drafti fshihet');
      if (inv.creditNotes.some((c) => c.status !== 'cancelled')) throw new BadRequestException('Fatura ka fatura kreditore; anuloji ato së pari');
      if (Number(inv.paid) > 0) throw new BadRequestException('Fatura ka pagesa; anulo pagesat së pari');
      const saleCoupon = inv.coupons.find((c) => c.type === (inv.isCreditNote ? 'return' : 'sale'));
      if (inv.isCreditNote && saleCoupon) {
        throw new BadRequestException('Fatura kreditore me kupon kthimi nuk anulohet; lësho një faturë të re shitjeje');
      }
      if (saleCoupon) {
        await this.fiscal.createCouponInTx(tx, ctx, id, 'cancel', input.reason);
      } else if (inv.fiscalStatus === 'fiscalized') {
        throw new BadRequestException('Fatura e fiskalizuar nuk anulohet; lësho faturë kreditore');
      }
      const reversalId = await this.ledger.insertReversal(tx, ctx, inv.journalEntryId!, input.date ?? inv.issueDate, 'invoice');
      await this.stock.reverseInvoiceInTx(tx, ctx, id, input.date ?? inv.issueDate);
      await tx
        .update(invoices)
        // Fatura pa kupon që anulohet nuk fiskalizohet më.
        .set({ status: 'cancelled', cancelEntryId: reversalId, cancelReason: input.reason, ...(saleCoupon ? {} : { fiscalStatus: 'not_required' as const }) })
        .where(eq(invoices.id, id));
      await this.ledger.audit(tx, ctx, 'cancel', 'invoice', id, input);
    });
    await this.fiscal.sendPendingForInvoice(ctx, id);
    return this.get(ctx, id);
  }

  /** Provon (sërish) fiskalizimin e një fature të shitjes. */
  async fiscalize(ctx: BusinessContext, id: string) {
    const inv = await this.get(ctx, id);
    if (inv.kind !== 'sale' || inv.status !== 'issued') throw new BadRequestException('Fiskalizohen vetëm faturat e shitjes të lëshuara');
    if (inv.fiscalStatus === 'fiscalized') return inv;
    if (inv.fiscalStatus === 'not_required') throw new BadRequestException('Kjo faturë nuk kërkon fiskalizim');
    const type = inv.isCreditNote ? 'return' : 'sale';
    const coupon = inv.coupons.find((c) => c.type === type);
    if (!coupon) {
      const created = await this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.fiscal.createCouponInTx(tx, ctx, id, type));
      if (!created) throw new BadRequestException('Regjistro së pari pajisjen fiskale te ATK-ja (Fiskalizimi → Pajisja)');
    } else if (coupon.status === 'rejected') {
      await this.fiscal.resend(ctx, coupon.id);
      return this.get(ctx, id);
    }
    await this.fiscal.sendPendingForInvoice(ctx, id);
    return this.get(ctx, id);
  }

  // ---------- Raporti i TVSH-së ----------

  /** Libri i shitjeve dhe i blerjeve për periudhën, me TVSH sipas normës. Faturat kreditore zbriten; të anuluarat nuk llogariten. */
  vatReport(ctx: BusinessContext, from?: string, to?: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [b] = await tx.select({ vatRegistered: businesses.vatRegistered }).from(businesses).where(eq(businesses.id, ctx.businessId));
      const rows = await tx.execute<{ kind: 'sale' | 'purchase'; vat_rate: string; net: string; vat: string; count: string }>(sql`
        select i.kind, l.vat_rate::int::text as vat_rate,
               sum(case when i.is_credit_note then -l.net else l.net end)::text as net,
               sum(case when i.is_credit_note then -l.vat else l.vat end)::text as vat,
               count(distinct i.id)::text as count
          from invoices i
          join invoice_lines l on l.invoice_id = i.id
         where i.status = 'issued'
           and (${from ?? null}::date is null or i.issue_date >= ${from ?? null}::date)
           and (${to ?? null}::date is null or i.issue_date <= ${to ?? null}::date)
         group by i.kind, l.vat_rate
         order by i.kind, l.vat_rate desc`);
      const book = (kind: 'sale' | 'purchase') => {
        const byRate = rows.rows.filter((r) => r.kind === kind).map((r) => ({ rate: r.vat_rate, net: new Decimal(r.net).toFixed(2), vat: new Decimal(r.vat).toFixed(2) }));
        const net = byRate.reduce((s, r) => s.plus(r.net), new Decimal(0));
        const vat = byRate.reduce((s, r) => s.plus(r.vat), new Decimal(0));
        return { byRate, net: net.toFixed(2), vat: vat.toFixed(2) };
      };
      const sales = book('sale');
      const purchases = book('purchase');
      // TVSH e blerjeve zbritet vetëm nga personat e regjistruar për TVSH.
      const deductible = b?.vatRegistered ? new Decimal(purchases.vat) : new Decimal(0);
      const balance = new Decimal(sales.vat).minus(deductible);
      return {
        from: from ?? null, to: to ?? null, vatRegistered: b?.vatRegistered ?? false,
        sales, purchases, deductibleVat: deductible.toFixed(2),
        vatPayable: balance.gt(0) ? balance.toFixed(2) : '0.00',
        vatRefundable: balance.lt(0) ? balance.neg().toFixed(2) : '0.00',
      };
    });
  }

  // ---------- Brendshme ----------

  /** Kontrollon partnerin, llogaritë dhe TVSH-në, dhe llogarit rreshtat dhe totalet. */
  private async prepare(tx: Tx, ctx: BusinessContext, kind: 'sale' | 'purchase', input: UpdateInvoiceInput) {
    const [b] = await tx.select().from(businesses).where(eq(businesses.id, ctx.businessId));
    const [p] = await tx.select().from(partners).where(eq(partners.id, input.partnerId));
    if (!p) throw new BadRequestException('Partneri nuk u gjet');
    if (!p.isActive) throw new BadRequestException('Partneri është joaktiv');
    if (kind === 'sale' && p.kind === 'supplier') throw new BadRequestException(`${p.name} është vetëm furnitor; ndrysho llojin e partnerit`);
    if (kind === 'purchase' && p.kind === 'customer') throw new BadRequestException(`${p.name} është vetëm klient; ndrysho llojin e partnerit`);
    if (kind === 'purchase' && input.issue && !input.number) throw new BadRequestException('Shkruaj numrin e faturës së furnitorit');

    // Artikujt: llogaria merret nga artikulli kur nuk jepet; blerja e mallit shkon gjithmonë te llogaria e stokut.
    const itemIds = [...new Set(input.lines.flatMap((l) => (l.itemId ? [l.itemId] : [])))];
    const its = itemIds.length ? await tx.select().from(items).where(inArray(items.id, itemIds)) : [];
    const itemById = new Map(its.map((i) => [i.id, i]));
    const whIds = [...new Set(input.lines.flatMap((l) => (l.warehouseId ? [l.warehouseId] : [])))];
    const whs = whIds.length ? await tx.select().from(warehouses).where(inArray(warehouses.id, whIds)) : [];
    const whById = new Map(whs.map((w) => [w.id, w]));
    let defaultWarehouse: string | undefined;
    const resolved: { accountId: string; itemId: string | null; warehouseId: string | null }[] = [];
    for (const [i, l] of input.lines.entries()) {
      const n = i + 1;
      if (!l.itemId) {
        if (l.warehouseId) throw new BadRequestException(`Rreshti ${n}: magazina zgjidhet vetëm për artikujt`);
        resolved.push({ accountId: l.accountId!, itemId: null, warehouseId: null });
        continue;
      }
      const it = itemById.get(l.itemId);
      if (!it) throw new BadRequestException(`Rreshti ${n}: artikulli nuk u gjet`);
      if (!it.isActive) throw new BadRequestException(`Rreshti ${n}: artikulli ${it.code} ${it.name} është joaktiv`);
      const goods = it.kind === 'goods';
      let accountId = l.accountId;
      if (goods && kind === 'purchase') accountId = it.inventoryAccountId!;
      accountId ??= (kind === 'sale' ? it.revenueAccountId : it.expenseAccountId) ?? undefined;
      if (!accountId) throw new BadRequestException(`Rreshti ${n}: artikulli ${it.code} nuk ka llogari ${kind === 'sale' ? 'të hyrash' : 'shpenzimi'}; zgjidh llogarinë`);
      let warehouseId: string | null = null;
      if (goods) {
        if (l.warehouseId) {
          const w = whById.get(l.warehouseId);
          if (!w) throw new BadRequestException(`Rreshti ${n}: magazina nuk u gjet`);
          if (!w.isActive) throw new BadRequestException(`Rreshti ${n}: magazina ${w.name} është joaktive`);
          warehouseId = w.id;
        } else {
          defaultWarehouse ??= await this.stock.defaultWarehouse(tx, ctx);
          warehouseId = defaultWarehouse;
        }
      } else if (l.warehouseId) {
        throw new BadRequestException(`Rreshti ${n}: shërbimi nuk ka magazinë`);
      }
      resolved.push({ accountId, itemId: it.id, warehouseId });
    }

    const accIds = [...new Set(resolved.map((l) => l.accountId))];
    const accs = await tx.select().from(accounts).where(inArray(accounts.id, accIds));
    const accById = new Map(accs.map((a) => [a.id, a]));

    let net = new Decimal(0);
    let vat = new Decimal(0);
    const lines = input.lines.map((l, i) => {
      const r = resolved[i];
      const a = accById.get(r.accountId);
      const n = i + 1;
      if (!a) throw new BadRequestException(`Rreshti ${n}: llogaria nuk u gjet`);
      if (kind === 'sale' && a.type !== 'revenue') throw new BadRequestException(`Rreshti ${n}: zgjidh një llogari të hyrash (4…)`);
      if (kind === 'purchase' && a.type !== 'expense' && a.type !== 'asset') {
        throw new BadRequestException(`Rreshti ${n}: zgjidh një llogari shpenzimi ose aseti`);
      }
      if (kind === 'sale' && !b.vatRegistered && l.vatRate !== '0') {
        throw new BadRequestException(`Rreshti ${n}: biznesi nuk është i regjistruar për TVSH, norma duhet të jetë 0%`);
      }
      if (kind === 'sale' && b.vatRegistered && l.vatRate === '0' && !l.vatExemptionReason) {
        throw new BadRequestException(`Rreshti ${n}: shkruaj arsyen për TVSH 0% (p.sh. eksport, furnizim i liruar)`);
      }
      const c = computeLine(l);
      net = net.plus(c.net);
      vat = vat.plus(c.vat);
      return {
        lineNo: n, description: l.description, unit: l.unit, quantity: l.quantity, unitPrice: l.unitPrice, discountPct: l.discountPct,
        vatRate: l.vatRate, vatExemptionReason: l.vatRate === '0' ? (l.vatExemptionReason ?? null) : null,
        ediZeroCode: kind === 'sale' && l.vatRate === '0' ? (l.ediZeroCode ?? '9') : null,
        accountId: r.accountId, itemId: r.itemId, warehouseId: r.warehouseId,
        net: c.net.toFixed(2), vat: c.vat.toFixed(2), gross: c.gross.toFixed(2),
      };
    });
    if (net.plus(vat).lte(0)) throw new BadRequestException('Totali i faturës duhet të jetë më i madh se 0');
    return { lines, totals: { netTotal: net.toFixed(2), vatTotal: vat.toFixed(2), grossTotal: net.plus(vat).toFixed(2) } };
  }

  /**
   * Lëshimi: krijon regjistrimin kontabël, i jep faturës numrin (baza) dhe e poston.
   * Shitje:  Db 1200 Klientët (bruto) / Kr 4xxx Të hyrat (neto) / Kr 2200 TVSH e pagueshme
   * Blerje:  Db 5xxx/1xxx (neto) / Db 1400 TVSH e zbritshme / Kr 2100 Furnitorët (bruto)
   * Biznesi pa TVSH nuk e zbret TVSH-në e blerjes: ajo shtohet te kostoja.
   */
  private paperFields(kind: string, isCreditNote: boolean, paper: InvoiceInput['paperCoupon']) {
    if (!paper) return { paperCouponNo: null, paperSoldAt: null };
    if (kind !== 'sale' || isCreditNote) throw new BadRequestException('Kuponi letër regjistrohet vetëm për shitje');
    const soldAt = new Date(paper.soldAt);
    if (soldAt.getTime() > Date.now() + 5 * 60_000) throw new BadRequestException('Koha e kuponit letër nuk mund të jetë në të ardhmen');
    return { paperCouponNo: paper.number, paperSoldAt: soldAt };
  }

  private async issueInTx(tx: Tx, ctx: BusinessContext, id: string) {
    const inv = await this.load(tx, id);
    if (inv.status !== 'draft') throw new BadRequestException('Fatura është lëshuar tashmë');
    const [b] = await tx
      .select({ vatRegistered: businesses.vatRegistered, requiresFiscalization: businessCategories.requiresFiscalization })
      .from(businesses)
      .innerJoin(businessCategories, eq(businessCategories.key, businesses.categoryKey))
      .where(eq(businesses.id, ctx.businessId));

    const sys = await this.systemAccounts(tx);
    const amounts = new Map<string, Decimal>();
    const add = (accountId: string, v: Decimal) => amounts.set(accountId, (amounts.get(accountId) ?? new Decimal(0)).plus(v));
    const deductVat = inv.kind === 'sale' || b.vatRegistered;
    for (const l of inv.lines) add(l.accountId, deductVat ? new Decimal(l.net) : new Decimal(l.gross));

    const isSale = inv.kind === 'sale';
    const cn = inv.isCreditNote;
    // Partneri debitohet te shitja dhe te kreditorja e blerjes; kreditohet në rastet e tjera.
    const partnerDebit = isSale !== cn;
    const label = cn ? (isSale ? 'Faturë kreditore e shitjes' : 'Faturë kreditore e blerjes') : isSale ? 'Fatura e shitjes' : 'Fatura e blerjes';
    const lines: { accountId: string; debit: string; credit: string; memo?: string }[] = [];
    const side = (v: Decimal, debit: boolean) => (debit ? { debit: v.toFixed(2), credit: '0' } : { debit: '0', credit: v.toFixed(2) });
    const gross = new Decimal(inv.grossTotal);
    const vat = new Decimal(inv.vatTotal);

    lines.push({ accountId: isSale ? sys.receivable : sys.payable, ...side(gross, partnerDebit), memo: inv.partnerName });
    for (const [accountId, v] of amounts) if (!v.isZero()) lines.push({ accountId, ...side(v, !partnerDebit) });
    if (deductVat && !vat.isZero()) lines.push({ accountId: isSale ? sys.vatOutput : sys.vatInput, ...side(vat, !partnerDebit), memo: 'TVSH' });
    // Stoku: lëvizjet e mallit dhe kostoja e mallit të shitur në të njëjtin regjistrim.
    const stockPostings = await this.stock.applyInvoiceInTx(tx, ctx, inv, deductVat);
    lines.push(...this.stock.postingLines(stockPostings));
    if (cn && inv.original) {
      const credited = new Decimal(inv.original.credited).plus(gross);
      if (credited.gt(inv.original.grossTotal)) {
        throw new BadRequestException(`Faturat kreditore (${credited.toFixed(2)}) e kalojnë faturën origjinale (${inv.original.grossTotal})`);
      }
    }

    const entryId = await this.ledger.insertDraftInTx(tx, ctx, {
      date: inv.issueDate, description: `${label} · ${inv.partnerName}`, source: 'invoice', lines,
    });
    // Kuponi fiskal kërkohet për shitjet te konsumatori final (blerësi pa NUI), UA 01/2026 neni 5;
    // shitjet te bizneset bëhen me faturë tatimore. Kreditorja ndjek faturën origjinale.
    // Biznesi që ka regjistruar pajisje fiskale te ATK-ja lëshon kupon pavarësisht kategorisë.
    const [device] = await tx.select({ onboardedAt: fiscalDevices.onboardedAt }).from(fiscalDevices).where(eq(fiscalDevices.businessId, ctx.businessId));
    const fiscalizes = b.requiresFiscalization || !!device?.onboardedAt;
    const needsCoupon = isSale && fiscalizes && (cn ? inv.original?.fiscalStatus !== 'not_required' : !inv.partner.nui);
    if (inv.paperCouponNo && !needsCoupon) {
      throw new BadRequestException('Kuponi letër regjistrohet vetëm për shitje te konsumatori final (blerës pa NUI) në biznes që fiskalizon');
    }
    const fiscalStatus = needsCoupon ? 'pending' : 'not_required';
    const ref = cn && inv.original?.number ? ` (për faturën ${inv.original.number})` : '';
    const [issued] = await tx
      .update(invoices)
      .set({ status: 'issued', journalEntryId: entryId, fiscalStatus, fiscalProvider: fiscalStatus === 'pending' ? this.fiscal.providerName : null })
      .where(eq(invoices.id, id))
      .returning({ number: invoices.number });
    await this.ledger.postInTx(tx, ctx, entryId, `${label} nr. ${issued.number}${ref} · ${inv.partnerName}`);
    await this.ledger.audit(tx, ctx, 'issue', 'invoice', id, { journalEntryId: entryId, number: issued.number });
    // Kuponi nënshkruhet bashkë me lëshimin (edhe pa lidhje me ATK-në), që QR-ja të printohet menjëherë.
    if (needsCoupon) await this.fiscal.createCouponInTx(tx, ctx, id, cn ? 'return' : 'sale');
  }

  private async systemAccounts(tx: Tx) {
    const codes = Object.values(INVOICE_ACCOUNTS);
    const rows = await tx.select({ id: accounts.id, code: accounts.code, isActive: accounts.isActive, isPostable: accounts.isPostable }).from(accounts).where(inArray(accounts.code, codes));
    const byCode = new Map(rows.map((r) => [r.code, r]));
    const pick = (code: string) => {
      const a = byCode.get(code);
      if (!a || !a.isActive || !a.isPostable) throw new BadRequestException(`Mungon llogaria ${code} në planin kontabël (e nevojshme për faturat)`);
      return a.id;
    };
    return {
      receivable: pick(INVOICE_ACCOUNTS.receivable), payable: pick(INVOICE_ACCOUNTS.payable),
      vatOutput: pick(INVOICE_ACCOUNTS.vatOutput), vatInput: pick(INVOICE_ACCOUNTS.vatInput),
    };
  }

  /** Ekzekuton punën në bazë, pastaj (jashtë transaksionit) dërgon te ATK-ja kuponët e krijuar. */
  private async withFiscalization(ctx: BusinessContext, work: () => Promise<string>) {
    const id = await work();
    await this.fiscal.sendPendingForInvoice(ctx, id);
    return this.get(ctx, id);
  }

  private async load(tx: Tx, id: string) {
    const [inv] = await tx
      .select({ inv: invoices, paid: sql<string>`${PAID}::text`, credited: sql<string>`${CREDITED}::text`, balance: sql<string>`${BALANCE}::text` })
      .from(invoices)
      .where(eq(invoices.id, id))
      .then((r) => r.map((x) => ({ ...x.inv, paid: x.paid, credited: x.credited, balance: x.balance })));
    if (!inv) throw new NotFoundException('Fatura nuk u gjet');
    const creditNotes = await tx
      .select({ id: invoices.id, number: invoices.number, status: invoices.status, issueDate: invoices.issueDate, grossTotal: invoices.grossTotal })
      .from(invoices)
      .where(eq(invoices.creditNoteOf, id))
      .orderBy(asc(invoices.createdAt));
    const original = inv.creditNoteOf
      ? await tx
          .select({ id: invoices.id, number: invoices.number, grossTotal: invoices.grossTotal, fiscalStatus: invoices.fiscalStatus, credited: sql<string>`${CREDITED}::text` })
          .from(invoices)
          .where(eq(invoices.id, inv.creditNoteOf))
          .then((r) => r[0])
      : undefined;
    const payments = await tx.execute<{ id: string; date: string; amount: string; status: string; reference: string | null }>(sql`
      select p.id, p.date::text as date, a.amount::text as amount, p.status, p.reference
        from payment_allocations a join payments p on p.id = a.payment_id
       where a.invoice_id = ${id} order by p.date, p.created_at`);
    const [partner] = await tx.select().from(partners).where(eq(partners.id, inv.partnerId));
    const lines = await tx
      .select({
        id: invoiceLines.id, lineNo: invoiceLines.lineNo, description: invoiceLines.description, unit: invoiceLines.unit,
        quantity: invoiceLines.quantity, unitPrice: invoiceLines.unitPrice, discountPct: invoiceLines.discountPct,
        vatRate: invoiceLines.vatRate, vatExemptionReason: invoiceLines.vatExemptionReason, ediZeroCode: invoiceLines.ediZeroCode,
        accountId: invoiceLines.accountId, accountCode: accounts.code, accountName: accounts.name,
        itemId: invoiceLines.itemId, itemCode: items.code, warehouseId: invoiceLines.warehouseId, warehouseName: warehouses.name,
        net: invoiceLines.net, vat: invoiceLines.vat, gross: invoiceLines.gross,
      })
      .from(invoiceLines)
      .innerJoin(accounts, eq(accounts.id, invoiceLines.accountId))
      .leftJoin(items, eq(items.id, invoiceLines.itemId))
      .leftJoin(warehouses, eq(warehouses.id, invoiceLines.warehouseId))
      .where(eq(invoiceLines.invoiceId, id))
      .orderBy(asc(invoiceLines.lineNo));
    const coupons = await tx
      .select({
        id: fiscalCoupons.id, couponNo: fiscalCoupons.couponNo, type: fiscalCoupons.type, referenceCouponNo: fiscalCoupons.referenceCouponNo,
        verificationNo: fiscalCoupons.verificationNo, env: fiscalCoupons.env, issuedAt: fiscalCoupons.issuedAt, qrCode: fiscalCoupons.qrCode,
        status: fiscalCoupons.status, transactionNo: fiscalCoupons.transactionNo, reason: fiscalCoupons.reason, lastError: fiscalCoupons.lastError,
        printCount: sql<number>`(select count(*)::int from fiscal_coupon_prints p where p.coupon_id = "fiscal_coupons"."id")`,
      })
      .from(fiscalCoupons)
      .where(eq(fiscalCoupons.invoiceId, id))
      .orderBy(asc(fiscalCoupons.couponNo));
    return { ...inv, partner, partnerName: partner.name, lines, creditNotes, original, coupons, payments: payments.rows };
  }
}
