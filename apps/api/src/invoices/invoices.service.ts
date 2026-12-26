import { checkSupplyInvoice } from './procurement-match';
import { loadVatStatus, vatActiveOn } from '../common/vat-status';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, gte, ilike, inArray, lte, ne, or, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import { DbService, type Tx } from '../db/db.service';
import { accounts, auditLog, businesses, creditNoteLines, creditNotes, items, invoiceLines, invoicePayments, invoices, partners, cashDocuments, projects } from '../db/schema';
import { InventoryService } from '../inventory/inventory.service';
import { requireApproval } from '../ledger/automation';
import { LedgerService } from '../ledger/ledger.service';
import Decimal from 'decimal.js';
import { paymentNet } from '../common/farmer-payment';
import { defaultWithholdingRate, WITHHOLDING_KEYS, withholdingCategory } from '../common/withholding';
import { CONTROL_ACCOUNTS, VAT_RATES, invoiceJournalLines, lineAccountAllowed, invoiceTotals, lineAmounts, vatBreakdown } from './invoice-math';

const decimal = (max: number, label: string) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim().replace(',', '.'))
    .refine((v) => new RegExp(`^\\d{1,14}(\\.\\d{1,${max}})?$`).test(v), `${label} duhet të jetë numër pozitiv me deri në ${max} decimale`);

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

export const PartnerSchema = z.object({
  farmerType: z.enum(['individual', 'business']).nullish(),
  farmerNumber: optionalText(50).optional(),
  farmerTaxId: optionalText(50).optional(),
  name: z.string().trim().min(2).max(200),
  nui: z.string().trim().regex(/^\d{9}$/, 'NUI duhet të ketë 9 shifra').optional().nullable().or(z.literal('').transform(() => null)),
  /** Person fizik (qiradhënës, fermer): numri personal për deklaratën e tatimit të mbajtur në burim */
  personalNumber: z.string().trim().regex(/^\d{10}$/, 'Numri personal duhet të ketë 10 shifra').optional().nullable().or(z.literal('').transform(() => null)),
  vatNumber: optionalText(20),
  address: optionalText(300),
  city: optionalText(100),
  email: z.email().optional().nullable().or(z.literal('').transform(() => null)),
  phone: optionalText(50),
  isCustomer: z.boolean().default(true),
  isSupplier: z.boolean().default(false),
  /** Shteti, kodi ISO me dy shkronja (XK = Kosova) */
  country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Shteti: kodi me dy shkronja (p.sh. XK, AL, DE)').default('XK'),
}).refine(p => p.farmerType ? p.isSupplier : !(p.farmerNumber || p.farmerTaxId),
  'Për të dhënat e fermerit zgjidh llojin e fermerit dhe shëno Furnitor.');
export type PartnerInput = z.infer<typeof PartnerSchema>;

export const InvoiceLineSchema = z.object({
  description: z.string().trim().min(1).max(500),
  accountId: z.uuid(),
  quantity: decimal(3, 'Sasia').refine((v) => Number(v) > 0, 'Sasia duhet të jetë më e madhe se 0'),
  unit: optionalText(20),
  unitPrice: decimal(4, 'Çmimi'),
  discountPercent: decimal(2, 'Zbritja').default('0').refine((v) => Number(v) <= 100, 'Zbritja deri në 100%'),
  vatRate: z
    .union([z.string(), z.number()])
    .transform((v) => String(Number(v)))
    .refine((v): v is (typeof VAT_RATES)[number] => (VAT_RATES as readonly string[]).includes(v), 'Norma e TVSH-së: 18, 8 ose 0'),
  /** Artikulli i stokut: shitja nxjerr nga magazina, blerja fut në magazinë */
  itemId: z.uuid().nullish().transform((v) => v ?? null),
  /** E liruar nga TVSH (jo 0% me të drejtë zbritjeje si eksporti); vetëm me normë 0 */
  vatExempt: z.boolean().default(false),
  /** Vetëm blerje: false = TVSH nuk zbritet, shkon në kosto */
  landed: z.boolean().default(false),
  vatDeductible: z.boolean().default(true),
  /** Projekti / qendra e kostos (opsional) */
  projectId: z.uuid().nullish().transform((v) => v ?? null),
}).refine((l) => !l.vatExempt || l.vatRate === '0', { message: 'Furnizimi i liruar ka TVSH 0%', path: ['vatExempt'] });

export const InvoiceSchema = z
  .object({
    kind: z.enum(['sales', 'purchase']),
    partnerId: z.uuid(),
    issueDate: z.iso.date(),
    dueDate: z.iso.date().optional().nullable(),
    /** Numri i furnitorit ose numri origjinal i një shitjeje të importuar. */
    number: optionalText(50),
    notes: optionalText(2000),
    /** Magazina për rreshtat me artikuj (përndryshe magazina kryesore) */
    warehouseId: z.uuid().nullish().transform((v) => v ?? null),
    lines: z.array(InvoiceLineSchema).min(1, 'Fatura duhet të ketë të paktën një rresht').max(500),
    /** Vetëm blerje: tatimi i mbajtur në burim; pa normë merret norma e kategorisë në datën e faturës */
    withholding: z.object({
      category: z.enum(WITHHOLDING_KEYS),
      rate: decimal(2, 'Norma').refine((v) => Number(v) > 0 && Number(v) < 100, 'Norma duhet të jetë mbi 0 dhe nën 100%').optional(),
    }).nullish().transform((v) => v ?? null),
  })
  .refine((v) => !v.dueDate || v.dueDate >= v.issueDate, { message: 'Afati i pagesës nuk mund të jetë para datës së faturës', path: ['dueDate'] })
  .refine((v) => !v.withholding || v.kind === 'purchase', { message: 'Tatimi në burim mbahet vetëm në faturat e blerjes', path: ['withholding'] });
export type InvoiceInput = z.infer<typeof InvoiceSchema>;

export const ListInvoicesSchema = z.object({
  kind: z.enum(['sales', 'purchase']).optional(),
  status: z.enum(['draft', 'issued', 'cancelled']).optional(),
  partnerId: z.uuid().optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});

const KIND_LABEL = { sales: 'Fatura e shitjes', purchase: 'Fatura e blerjes' } as const;

export const WITHHOLDING_ACCOUNT = '2330';

/** Kategoria, norma (e dhënë ose e kategorisë në datën e faturës) dhe tatimi mbi bazën neto, i rrumbullakuar në cent. */
function withholdingFields(input: InvoiceInput, subtotal: string) {
  if (!input.withholding) return { whtCategory: null, whtRate: null, whtAmount: '0' };
  const rate = input.withholding.rate ?? defaultWithholdingRate(input.withholding.category, input.issueDate);
  if (!rate) throw new BadRequestException('Shëno normën e tatimit në burim');
  const amount = new Decimal(subtotal).mul(rate).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  if (amount.lte(0)) throw new BadRequestException('Tatimi në burim del 0: kontrollo bazën dhe normën');
  return { whtCategory: input.withholding.category, whtRate: new Decimal(rate).toFixed(2), whtAmount: amount.toFixed(2) };
}

@Injectable()
export class InvoicesService {
  constructor(
    private readonly dbs: DbService,
    private readonly ledger: LedgerService,
    private readonly inventory: InventoryService,
  ) {}

  // ---------- Partnerët ----------

  listPartners(ctx: BusinessContext, role?: 'customer' | 'supplier', q?: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => {
      const conds = [];
      if (role === 'customer') conds.push(eq(partners.isCustomer, true));
      if (role === 'supplier') conds.push(eq(partners.isSupplier, true));
      if (q) conds.push(or(ilike(partners.name, `%${q}%`), ilike(partners.nui, `%${q}%`)));
      return tx.select().from(partners).where(conds.length ? and(...conds) : undefined).orderBy(asc(partners.name));
    });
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

  updatePartner(ctx: BusinessContext, id: string, input: PartnerInput) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [p] = await tx.update(partners).set(input).where(eq(partners.id, id)).returning();
      if (!p) throw new NotFoundException('Partneri nuk u gjet');
      await this.ledger.audit(tx, ctx, 'update', 'partner', id, input);
      return p;
    });
  }

  // ---------- Faturat ----------

  payments(ctx: BusinessContext, page: number) {
    const p = invoicePayments;
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, tx => tx.select({
      id: p.id, date: p.date, amount: paymentNet, cashId: p.cashDocumentId,
      invoiceId: p.invoiceId, number: invoices.number, kind: invoices.kind, partner: partners.name,
    }).from(p).innerJoin(invoices, eq(p.invoiceId, invoices.id))
      .innerJoin(partners, eq(invoices.partnerId, partners.id))
      .where(and(eq(p.businessId, ctx.businessId), sql`(${p.bankTransactionId} is not null or ${p.cashDocumentId} is not null)`))
      .orderBy(desc(p.date), desc(p.createdAt), desc(p.id))
      .limit(51).offset((page - 1) * 50));
  }

  list(ctx: BusinessContext, f: z.infer<typeof ListInvoicesSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => {
      const conds = [];
      if (f.kind) conds.push(eq(invoices.kind, f.kind));
      if (f.status) conds.push(eq(invoices.status, f.status));
      if (f.partnerId) conds.push(eq(invoices.partnerId, f.partnerId));
      if (f.from) conds.push(gte(invoices.issueDate, f.from));
      if (f.to) conds.push(lte(invoices.issueDate, f.to));
      return tx
        .select({
          id: invoices.id, kind: invoices.kind, status: invoices.status, number: invoices.number,
          issueDate: invoices.issueDate, dueDate: invoices.dueDate,
          partnerId: invoices.partnerId, partnerName: partners.name,
          subtotal: invoices.subtotal, vatTotal: invoices.vatTotal, total: invoices.total, opening: invoices.opening,
          paid: sql<string>`(select coalesce(sum(p.amount), 0)::numeric(18,2)::text from invoice_payments p where p.invoice_id = ${invoices.id})`,
        })
        .from(invoices)
        .innerJoin(partners, eq(partners.id, invoices.partnerId))
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(desc(invoices.issueDate), desc(invoices.sequence), desc(invoices.createdAt));
    });
  }

  get(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.load(tx, id));
  }

  create(ctx: BusinessContext, input: InvoiceInput) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.createTx(tx, ctx, input));
  }

  /** Drafti i faturës brenda një transaksioni ekzistues (p.sh. situacioni i projektit). */
  async createTx(tx: Tx, ctx: BusinessContext, input: InvoiceInput) {
    {
      const id = randomUUID();
      const { lines, totals } = await this.prepare(tx, ctx, input);
      await this.assertNumberFree(tx, ctx, input);
      await tx.insert(invoices).values({
        id, businessId: ctx.businessId, kind: input.kind, partnerId: input.partnerId, issueDate: input.issueDate,
        dueDate: input.dueDate ?? null, number: input.number, notes: input.notes,
        warehouseId: input.warehouseId, createdBy: ctx.userId, ...totals,
      });
      await this.insertLines(tx, ctx, id, lines);
      await this.ledger.audit(tx, ctx, 'create_draft', 'invoice', id, input);
      return this.load(tx, id);
    }
  }

  update(ctx: BusinessContext, id: string, input: InvoiceInput) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const cur = await this.lockDraft(tx, id);
      if (cur.kind !== input.kind) throw new BadRequestException('Lloji i faturës nuk ndryshohet');
      const { lines, totals } = await this.prepare(tx, ctx, input);
      await this.assertNumberFree(tx, ctx, input, id);
      await tx.delete(invoiceLines).where(eq(invoiceLines.invoiceId, id));
      await tx
        .update(invoices)
        .set({
          partnerId: input.partnerId, issueDate: input.issueDate, dueDate: input.dueDate ?? null,
          number: input.number, notes: input.notes, warehouseId: input.warehouseId, ...totals,
        })
        .where(eq(invoices.id, id));
      await this.insertLines(tx, ctx, id, lines);
      await this.ledger.audit(tx, ctx, 'update_draft', 'invoice', id, input);
      return this.load(tx, id);
    });
  }

  remove(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await this.lockDraft(tx, id);
      await tx.delete(invoices).where(eq(invoices.id, id));
      await this.ledger.audit(tx, ctx, 'delete_draft', 'invoice', id);
    });
  }

  /** Lëshimi: numri (shitje), regjistrimi kontabël i postuar dhe fatura bëhet e pandryshueshme. */
  issue(ctx: BusinessContext, id: string, confirmation?: string, creditConfirmation?: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const inv = await this.lockDraft(tx, id);
      await requireApproval(tx,'invoice',id);
      const full = await this.load(tx, id);
      if(inv.kind==='purchase'){
        const errors=await checkSupplyInvoice(tx,id,full);
        if(errors.length)throw new ConflictException('Fatura nuk përputhet me furnizimin. '+errors.join(' '));
      }
      if (inv.kind==='sales') {
        const [terms]=(await tx.execute<{cap:string}>(sql`select credit_limit as cap from sales_terms
          where partner_id=${inv.partnerId} and credit_limit is not null for update`)).rows;
        if(terms){
          const [balance]=(await tx.execute<{debt:string}>(sql`select coalesce(sum(i.total-coalesce(
            (select sum(p.amount) from invoice_payments p where p.invoice_id=i.id),0)),0)::text as debt
            from invoices i where i.partner_id=${inv.partnerId} and i.kind='sales' and i.status='issued'`)).rows;
          const projected=new Decimal(balance.debt).plus(inv.total);
          const key=[inv.id,inv.partnerId,terms.cap,balance.debt,inv.total].join('/');
          if(projected.gt(terms.cap) && creditConfirmation!==key) throw new ConflictException({
            message:'Borxhi me këtë faturë arrin '+projected.toFixed(2)+' €, mbi limitin '+terms.cap+' €. Të lëshohet fatura?',
            creditConfirmation:key,
          });
        }
      }
      if (inv.whtCategory === 'farmers' && full.partner.farmerType === 'individual' &&
          full.partner.country === 'XK' && !full.partner.nui && !full.partner.vatNumber && Number(inv.vatTotal) === 0) {
        const [biz] = await tx.select({ form: businesses.legalForm }).from(businesses).where(eq(businesses.id, ctx.businessId));
        if (biz?.form === 'bi') throw new BadRequestException('Hiq tatimin e fermerit nga drafti. Konfirmoje gjatë pagesës në bankë ose arkë.');
      }
      if (inv.kind === 'purchase' && !inv.number) throw new BadRequestException('Shëno numrin e faturës së furnitorit');
      if (Number(inv.total) <= 0) throw new BadRequestException('Totali i faturës duhet të jetë më i madh se 0');

      // Statusi i TVSH-së në datën e faturës: blerja e biznesit jashtë TVSH-së nuk zbritet dhe kjo ruhet në rreshta.
      const vs = await loadVatStatus(tx, ctx.businessId);
      const vatActive = vatActiveOn(vs, inv.issueDate);
      if (inv.kind === 'sales' && !vatActive && Number(inv.vatTotal) !== 0) {
        throw new BadRequestException('Biznesi nuk është në TVSH në datën e faturës: rreshtat duhet të kenë TVSH 0%');
      }
      if (inv.kind === 'purchase' && !vatActive && full.lines.some((l) => l.vatDeductible)) {
        await tx.update(invoiceLines).set({ vatDeductible: false }).where(eq(invoiceLines.invoiceId, id));
        for (const l of full.lines) l.vatDeductible = false;
      }
      const control = await this.controlAccounts(tx);
      const memo = `${full.partner.name}${inv.kind === 'purchase' ? ` · ${inv.number}` : ''}`;
      const journalLines = invoiceJournalLines({
        kind: inv.kind, vatRegistered: vatActive, control, memo,
        lines: full.lines.map((l) => ({ accountId: l.accountId, net: l.net, vat: l.vat, total: l.total, vatDeductible: l.vatDeductible, projectId: l.projectId })),
      });
      // Tatimi i mbajtur: furnitorit i detyrohemi më pak (Dt 2100), ATK-së sa tatimi (Kr 2330).
      const wht = new Decimal(inv.whtAmount);
      if (wht.gt(0)) {
        const [w] = await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.code, WITHHOLDING_ACCOUNT));
        if (!w) throw new BadRequestException(`Mungon llogaria ${WITHHOLDING_ACCOUNT} në planin kontabël`);
        const label = withholdingCategory(inv.whtCategory!)?.label ?? inv.whtCategory;
        journalLines.push(
          { accountId: control.payables, debit: wht.toFixed(2), credit: '0', memo: `Tatimi në burim ${inv.whtRate}% · ${label}` },
          { accountId: w.id, debit: '0', credit: wht.toFixed(2), memo: `${label} · ${memo}` },
        );
      }

      // Regjistrimi krijohet si draft, fatura merr numrin, pastaj regjistrimi postohet me numrin në përshkrim.
      const entryId = await this.ledger.insertEntry(tx, ctx, {
        date: inv.issueDate, description: KIND_LABEL[inv.kind], source: 'invoice', post: false, lines: journalLines,
      });
      const [issued] = await tx
        .update(invoices)
        .set({ status: 'issued', journalEntryId: entryId })
        .where(eq(invoices.id, id))
        .returning({ number: invoices.number });
      await tx.execute(sql`
        update journal_entries set description = ${`${KIND_LABEL[inv.kind]} nr. ${issued.number} · ${full.partner.name}`}, status = 'posted'
         where id = ${entryId}`);
      if (wht.gt(0)) {
        await tx.insert(invoicePayments).values({ businessId: ctx.businessId, invoiceId: id, withholding: true, amount: wht.toFixed(2), date: inv.issueDate });
      }
      await this.inventory.fromInvoice(tx, ctx, id, confirmation);
      await this.ledger.audit(tx, ctx, 'issue', 'invoice', id, { number: issued.number, journalEntryId: entryId });
      return this.load(tx, id);
    });
  }

  /** Anulimi: stornon regjistrimin e faturës. Fatura mbetet në arkiv me statusin "anuluar". */
  cancel(ctx: BusinessContext, id: string, date?: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [inv] = await tx.select().from(invoices).where(eq(invoices.id, id)).for('update');
      if (!inv) throw new NotFoundException('Fatura nuk u gjet');
      if (inv.status !== 'issued' || !inv.journalEntryId) throw new BadRequestException('Anulohen vetëm faturat e lëshuara');
      if (inv.opening) throw new BadRequestException('Fatura nga gjendja fillestare korrigjohet te Gjendja fillestare');
      if (date && date < inv.issueDate) throw new BadRequestException('Data e anulimit nuk mund të jetë para datës së faturës');
      const reversalId = await this.ledger.reverseInTx(
        tx, ctx, inv.journalEntryId, date ?? inv.issueDate, `Anulim i faturës nr. ${inv.number}`,
      );
      await this.inventory.cancelBySource(tx, ctx, { invoiceId: id }, date ?? inv.issueDate);
      // Tatimi i mbajtur ikën me faturën (storno e regjistrimit e kthen edhe 2330).
      await tx.delete(invoicePayments).where(and(eq(invoicePayments.invoiceId, id), eq(invoicePayments.withholding, true)));
      await tx.update(invoices).set({ status: 'cancelled', reversalEntryId: reversalId }).where(eq(invoices.id, id));
      await this.ledger.audit(tx, ctx, 'cancel', 'invoice', id, { reversalEntryId: reversalId });
      return this.load(tx, id);
    });
  }

  // ---------- Ndihmëse ----------

  async prepare(tx: Tx, ctx: BusinessContext, input: InvoiceInput) {
    const [partner] = await tx.select({ id: partners.id }).from(partners).where(eq(partners.id, input.partnerId));
    if (!partner) throw new BadRequestException('Partneri nuk u gjet');

    const vs = await loadVatStatus(tx, ctx.businessId);
    if (input.kind === 'sales' && !vatActiveOn(vs, input.issueDate) && input.lines.some((l) => l.vatRate !== '0')) {
      throw new BadRequestException(vs.vatRegistered && vs.vatRegisteredFrom
        ? `Biznesi është në TVSH nga ${vs.vatRegisteredFrom}: faturat e shitjes para kësaj date kanë TVSH 0%`
        : 'Biznesi nuk është i regjistruar për TVSH: faturat e shitjes kanë TVSH 0%');
    }
    if (input.kind === 'sales' && input.lines.some((l) => !l.vatDeductible)) {
      throw new BadRequestException('TVSH e pazbritshme vlen vetëm për blerjet');
    }

    const ids = [...new Set(input.lines.map((l) => l.accountId))];
    const accs = await tx.select({ id: accounts.id, code: accounts.code, type: accounts.type }).from(accounts).where(inArray(accounts.id, ids));
    const byId = new Map(accs.map((a) => [a.id, a]));
    for (const [i, l] of input.lines.entries()) {
      const a = byId.get(l.accountId);
      if (!a) throw new BadRequestException(`Rreshti ${i + 1}: llogaria nuk u gjet`);
      if (!lineAccountAllowed(input.kind, a)) {
        throw new BadRequestException(
          `Rreshti ${i + 1}: llogaria ${a.code} nuk përdoret për ${input.kind === 'sales' ? 'shitje (zgjidh llogari të hyrash)' : 'blerje (zgjidh shpenzim, stoqe ose pajisje)'}`,
        );
      }
    }

    const itemIds = [...new Set(input.lines.flatMap((l) => (l.itemId ? [l.itemId] : [])))];
    if (itemIds.length) {
      const its = await tx.select({ id: items.id, name: items.name, stockAccountId: items.stockAccountId, active: items.active }).from(items).where(inArray(items.id, itemIds));
      const byItem = new Map(its.map((i) => [i.id, i]));
      for (const [i, l] of input.lines.entries()) {
        if (!l.itemId) continue;
        const it = byItem.get(l.itemId);
        if (!it) throw new BadRequestException(`Rreshti ${i + 1}: artikulli nuk u gjet`);
        if (input.kind === 'purchase' && l.accountId !== it.stockAccountId) {
          throw new BadRequestException(`Rreshti ${i + 1}: blerja e "${it.name}" regjistrohet në llogarinë e stokut të artikullit`);
        }
      }
    }

    for(const l of input.lines)if(l.landed&&(input.kind!=='purchase'||l.itemId||!input.lines.some(i=>i.itemId&&i.accountId===l.accountId)))
      throw new BadRequestException('Transporti ose dogana kërkon një rresht pa artikull në të njëjtën llogari stoku si malli.');
    const lines = input.lines.map((l) => ({ ...l, ...lineAmounts(l) }));
    const totals = invoiceTotals(lines);
    return { lines, totals: { ...totals, ...withholdingFields(input, totals.subtotal) } };
  }

  private async insertLines(tx: Tx, ctx: BusinessContext, invoiceId: string, lines: Awaited<ReturnType<InvoicesService['prepare']>>['lines']) {
    await tx.insert(invoiceLines).values(
      lines.map((l, i) => ({
        businessId: ctx.businessId, invoiceId, lineNo: i + 1, landed:l.landed, description: l.description, accountId: l.accountId,
        quantity: l.quantity, unit: l.unit, unitPrice: l.unitPrice, discountPercent: l.discountPercent, vatRate: l.vatRate,
        net: l.net, vat: l.vat, total: l.total, itemId: l.itemId, vatExempt: l.vatExempt, vatDeductible: l.vatDeductible, projectId: l.projectId,
      })),
    );
  }

  checkSalesNumber(ctx: BusinessContext, number: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async tx => ({
      duplicate: (await this.findSalesNumber(tx, number)) ?? null,
    }));
  }

  private async findSalesNumber(tx: Tx, number: string, exceptId?: string) {
    const [row] = await tx.select({ id: invoices.id, number: invoices.number, status: invoices.status })
      .from(invoices).where(and(
        eq(invoices.kind, 'sales'), exceptId ? ne(invoices.id, exceptId) : undefined,
        sql`not (${invoices.opening} and ${invoices.status} = 'cancelled')`,
        sql`lower(regexp_replace(${invoices.number}, '[[:space:]]+', '', 'g')) =
            lower(regexp_replace(${number}::text, '[[:space:]]+', '', 'g'))`,
      )).limit(1);
    return row;
  }

  private async assertNumberFree(tx: Tx, ctx: BusinessContext, input: InvoiceInput, exceptId?: string) {
    if (!input.number) return;
    if (input.kind === 'sales') {
      // Përdor të njëjtën kyçje si numërimi automatik, edhe për variante me hapësira.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('invoice_number:' || ${ctx.businessId}::text))`);
      if (await this.findSalesNumber(tx, input.number, exceptId)) {
        throw new ConflictException(`Fatura e shitjes nr. ${input.number} është regjistruar tashmë në këtë biznes.`);
      }
      return;
    }
    const conds = [
      eq(invoices.kind, 'purchase'), eq(invoices.partnerId, input.partnerId), eq(invoices.number, input.number), ne(invoices.status, 'cancelled'),
    ];
    if (exceptId) conds.push(ne(invoices.id, exceptId));
    const [dup] = await tx.select({ id: invoices.id }).from(invoices).where(and(...conds));
    if (dup) throw new ConflictException(`Fatura nr. ${input.number} e këtij furnitori është regjistruar tashmë`);
  }

  private async lockDraft(tx: Tx, id: string) {
    const [inv] = await tx.select().from(invoices).where(eq(invoices.id, id)).for('update');
    if (!inv) throw new NotFoundException('Fatura nuk u gjet');
    if (inv.status !== 'draft') throw new BadRequestException('Fatura e lëshuar nuk mund të ndryshohet; anuloje dhe bëj një të re');
    return inv;
  }

  private async controlAccounts(tx: Tx) {
    const codes = Object.values(CONTROL_ACCOUNTS);
    const rows = await tx.select({ id: accounts.id, code: accounts.code }).from(accounts).where(inArray(accounts.code, codes));
    const byCode = new Map(rows.map((r) => [r.code, r.id]));
    const out = {} as Record<keyof typeof CONTROL_ACCOUNTS, string>;
    for (const [k, code] of Object.entries(CONTROL_ACCOUNTS) as [keyof typeof CONTROL_ACCOUNTS, string][]) {
      const id = byCode.get(code);
      if (!id) throw new BadRequestException(`Mungon llogaria ${code} në planin kontabël`);
      out[k] = id;
    }
    return out;
  }

  private async load(tx: Tx, id: string) {
    const [inv] = await tx.select().from(invoices).where(eq(invoices.id, id));
    if (!inv) throw new NotFoundException('Fatura nuk u gjet');
    const [partner] = await tx.select().from(partners).where(eq(partners.id, inv.partnerId));
    const lines = await tx
      .select({
        id: invoiceLines.id, lineNo: invoiceLines.lineNo, description: invoiceLines.description,
        accountId: invoiceLines.accountId, accountCode: accounts.code, accountName: accounts.name,
        quantity: invoiceLines.quantity, unit: invoiceLines.unit, unitPrice: invoiceLines.unitPrice,
        discountPercent: invoiceLines.discountPercent, vatRate: invoiceLines.vatRate,
        net: invoiceLines.net, vat: invoiceLines.vat, total: invoiceLines.total, itemId: invoiceLines.itemId, itemCode: items.code,
        landed:invoiceLines.landed, vatExempt: invoiceLines.vatExempt, vatDeductible: invoiceLines.vatDeductible,
        projectId: invoiceLines.projectId, projectCode: projects.code,
      })
      .from(invoiceLines)
      .innerJoin(accounts, eq(accounts.id, invoiceLines.accountId))
      .leftJoin(items, eq(items.id, invoiceLines.itemId))
      .leftJoin(projects, eq(projects.id, invoiceLines.projectId))
      .where(eq(invoiceLines.invoiceId, id))
      .orderBy(asc(invoiceLines.lineNo));
    const payments = await tx
      .select({
        id: invoicePayments.id, amount: paymentNet, farmerTax: invoicePayments.farmerTax, date: invoicePayments.date,
        bankTransactionId: invoicePayments.bankTransactionId, cashDocumentId: invoicePayments.cashDocumentId, cashNumber: cashDocuments.number,
        creditNoteId: invoicePayments.creditNoteId, creditNoteNumber: creditNotes.number, withholding: invoicePayments.withholding,
      })
      .from(invoicePayments)
      .leftJoin(cashDocuments, eq(cashDocuments.id, invoicePayments.cashDocumentId))
      .leftJoin(creditNotes, eq(creditNotes.id, invoicePayments.creditNoteId))
      .where(eq(invoicePayments.invoiceId, id))
      .orderBy(asc(invoicePayments.date));
    const paid = payments.reduce((s, p) => s + Math.round(Number(p.amount) * 100) + Math.round(Number(p.farmerTax) * 100), 0);
    const notes = await tx
      .select({
        id: creditNotes.id, number: creditNotes.number, status: creditNotes.status, issueDate: creditNotes.issueDate, reason: creditNotes.reason,
        returnGoods: creditNotes.returnGoods, total: creditNotes.total, applied: creditNotes.applied, refund: creditNotes.refund,
      })
      .from(creditNotes).where(eq(creditNotes.invoiceId, id)).orderBy(asc(creditNotes.issueDate), asc(creditNotes.sequence));
    // Sa është kredituar dhe kthyer nga çdo rresht (notat e lëshuara)
    const credited = await tx
      .select({
        invoiceLineId: creditNoteLines.invoiceLineId,
        net: sql<string>`sum(${creditNoteLines.net})::numeric(18,2)::text`,
        quantity: sql<string>`coalesce(sum(${creditNoteLines.quantity}) filter (where ${creditNotes.returnGoods}), 0)::numeric(18,3)::text`,
      })
      .from(creditNoteLines).innerJoin(creditNotes, eq(creditNotes.id, creditNoteLines.creditNoteId))
      .where(and(eq(creditNotes.invoiceId, id), eq(creditNotes.status, 'issued')))
      .groupBy(creditNoteLines.invoiceLineId);
    const cr = new Map(credited.map((c) => [c.invoiceLineId, c]));
    const creditedTotal = notes.filter((n) => n.status === 'issued').reduce((s, n) => s + Math.round(Number(n.total) * 100), 0);
    const [warning] = inv.kind === 'sales' && inv.status === 'issued' && lines.some(l => l.itemId)
      ? await tx.select({ data: auditLog.data }).from(auditLog).where(and(eq(auditLog.businessId, inv.businessId),
          eq(auditLog.entityId, id), eq(auditLog.entity, 'invoice'), eq(auditLog.action, 'stock_shortage'))).limit(1)
      : [];
    return {
      stockShortages: (warning?.data as { shortages?: { name: string; missing: string }[] } | undefined)?.shortages ?? [],
      ...inv, partner, payments, vatBreakdown: vatBreakdown(lines),
      lines: lines.map((l) => ({ ...l, creditedNet: cr.get(l.id)?.net ?? '0.00', returnedQuantity: cr.get(l.id)?.quantity ?? '0.000' })),
      creditNotes: notes, creditedTotal: (creditedTotal / 100).toFixed(2),
      paid: (paid / 100).toFixed(2), remaining: ((Math.round(Number(inv.total) * 100) - paid) / 100).toFixed(2),
    };
  }
}
