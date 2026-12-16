import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import { DbService, type Tx } from '../db/db.service';
import { accounts, items, stockDocuments, stockMoves, warehouses } from '../db/schema';
import { LedgerService } from '../ledger/ledger.service';

/** Llogaritë e parazgjedhura të artikujve (plani kontabël bazë). */
export const STOCK_ACCOUNTS = {
  inventory: '1300',
  cogs: '5100',
  revenueGoods: '4100',
  revenueServices: '4200',
  expense: '5900',
  /** Kundërpartia e gjendjes fillestare */
  opening: '3100',
  /** Kundërpartia e rregullimit pas inventarizimit (mungesa/teprica) */
  adjustment: '5900',
} as const;

const decimal = (max: number, label: string, signed = false) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim().replace(',', '.'))
    .refine((v) => new RegExp(`^${signed ? '-?' : ''}\\d{1,14}(\\.\\d{1,${max}})?$`).test(v), `${label}: numër me deri në ${max} decimale`);

/** Fusha opsionale ku teksti bosh do të thotë "pa vlerë" (fshin vlerën te ndryshimi). */
const blank = <T extends z.ZodType>(schema: T) => z.preprocess((v) => (v === '' || v === null ? undefined : v), schema.optional());
const optionalText = (max: number) => blank(z.string().trim().max(max));

const vatRate = z.union([z.string(), z.number()]).transform(String).pipe(z.enum(['18', '8', '0'], 'Norma e TVSH-së: 18, 8 ose 0'));
const ItemFields = z.object({
  code: z.string().trim().min(1, 'Shkruaj kodin e artikullit').max(40),
  name: z.string().trim().min(1, 'Shkruaj emrin e artikullit').max(200),
  kind: z.enum(['goods', 'service']),
  unit: z.string().trim().min(1).max(20),
  barcode: optionalText(40),
  salePrice: blank(decimal(4, 'Çmimi i shitjes')),
  vatRate,
  inventoryAccountId: blank(z.uuid()),
  cogsAccountId: blank(z.uuid()),
  revenueAccountId: blank(z.uuid()),
  expenseAccountId: blank(z.uuid()),
  minQuantity: blank(decimal(3, 'Sasia minimale')),
  isActive: z.boolean().optional(),
});
export const ItemSchema = ItemFields.extend({
  kind: ItemFields.shape.kind.default('goods'),
  unit: ItemFields.shape.unit.default('copë'),
  vatRate: vatRate.default('18'),
});
export type ItemInput = z.infer<typeof ItemSchema>;
/** Ndryshimi: vetëm fushat e dërguara; pa parazgjedhje që do të mbishkruanin artikullin. */
export const ItemPatchSchema = ItemFields.partial();

export const WarehouseSchema = z.object({
  code: z.string().trim().min(1).max(20),
  name: z.string().trim().min(2).max(100),
  isActive: z.boolean().optional(),
});
export type WarehouseInput = z.infer<typeof WarehouseSchema>;

export const StockDocumentSchema = z.object({
  kind: z.enum(['opening', 'adjustment', 'transfer']),
  date: z.iso.date(),
  warehouseId: z.uuid(),
  toWarehouseId: z.uuid().optional(),
  counterAccountId: z.uuid().optional(),
  notes: optionalText(500),
  lines: z
    .array(z.object({
      itemId: z.uuid(),
      /** Te rregullimi: + teprica, − mungesa. Te të tjerat: pozitive. */
      quantity: decimal(3, 'Sasia', true).refine((v) => Number(v) !== 0, 'Sasia nuk mund të jetë 0'),
      /** Kostoja për njësi pa TVSH për hyrjet (gjendja fillestare, teprica) */
      unitCost: blank(decimal(4, 'Kostoja')),
    }))
    .min(1, 'Shto të paktën një artikull')
    .max(1000),
});
export type StockDocumentInput = z.infer<typeof StockDocumentSchema>;

export const CancelDocumentSchema = z.object({
  reason: z.string().trim().min(3, 'Shkruaj arsyen e anulimit').max(500),
  date: z.iso.date().optional(),
});

export const BalanceQuery = z.object({
  date: z.iso.date().optional(),
  warehouseId: z.uuid().optional(),
  /** Përfshi edhe artikujt pa gjendje */
  all: z.enum(['true', 'false']).optional(),
});

export const CardQuery = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  warehouseId: z.uuid().optional(),
});

export const SOURCE_LABEL: Record<string, string> = {
  purchase: 'Blerje', purchase_return: 'Kthim te furnitori', sale: 'Shitje', sale_return: 'Kthim nga klienti',
  opening: 'Gjendja fillestare', adjustment: 'Rregullim (inventarizim)', transfer: 'Transferim',
};

type Position = { qty: Decimal; value: Decimal };
type MoveInput = {
  date: string; itemId: string; warehouseId: string; quantity: Decimal; value: Decimal; source: string;
  invoiceId?: string; invoiceLineId?: string; documentId?: string; reversalOf?: string;
};
/** Një palë debi/kredi për regjistrimin kontabël (p.sh. Db 5100 / Kr 1300). */
export type StockPosting = { debitAccountId: string; creditAccountId: string; amount: Decimal; memo: string };

/** Rreshti i faturës që i duhet stokut kur fatura lëshohet. */
export type InvoiceStockLine = { id: string; lineNo: number; itemId: string | null; warehouseId: string | null; quantity: string; net: string; gross: string };
export type InvoiceStockContext = {
  id: string; kind: 'sale' | 'purchase'; isCreditNote: boolean; creditNoteOf: string | null; issueDate: string; lines: InvoiceStockLine[];
};

const round2 = (d: Decimal) => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
const fmtQty = (d: Decimal) => d.toDecimalPlaces(3).toString();

@Injectable()
export class StockService {
  constructor(
    private readonly dbs: DbService,
    private readonly ledger: LedgerService,
  ) {}

  // ---------- Artikujt ----------

  listItems(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const rows = await tx.execute<{ item_id: string; qty: string; value: string }>(sql`
        select item_id, sum(quantity)::text as qty, sum(value)::text as value from stock_moves group by item_id`);
      const pos = new Map(rows.rows.map((r) => [r.item_id, r]));
      const list = await tx.select().from(items).orderBy(asc(items.code));
      return list.map((i) => ({
        ...i,
        quantity: i.kind === 'goods' ? new Decimal(pos.get(i.id)?.qty ?? 0).toFixed(3) : null,
        value: i.kind === 'goods' ? new Decimal(pos.get(i.id)?.value ?? 0).toFixed(2) : null,
      }));
    });
  }

  getItem(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.loadItem(tx, id));
  }

  createItem(ctx: BusinessContext, input: ItemInput) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const id = randomUUID();
      const acc = await this.itemAccounts(tx, input.kind, input);
      await tx.insert(items).values({
        id, businessId: ctx.businessId, code: input.code, name: input.name, kind: input.kind, unit: input.unit,
        barcode: input.barcode ?? null, salePrice: input.salePrice ?? null, vatRate: input.vatRate,
        minQuantity: input.kind === 'goods' ? (input.minQuantity ?? null) : null, isActive: input.isActive ?? true, ...acc,
      });
      if (input.kind === 'goods') await this.defaultWarehouse(tx, ctx);
      await this.ledger.audit(tx, ctx, 'create', 'item', id, input);
      return this.loadItem(tx, id);
    });
  }

  updateItem(ctx: BusinessContext, id: string, input: Partial<ItemInput>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const cur = await this.loadItem(tx, id);
      const kind = input.kind ?? (cur.kind as 'goods' | 'service');
      const acc = await this.itemAccounts(tx, kind, { ...cur, ...input });
      const set: Partial<typeof items.$inferInsert> = { ...acc };
      if (input.code !== undefined) set.code = input.code;
      if (input.name !== undefined) set.name = input.name;
      if (input.kind !== undefined) set.kind = input.kind;
      if (input.unit !== undefined) set.unit = input.unit;
      if ('barcode' in input) set.barcode = input.barcode ?? null;
      if ('salePrice' in input) set.salePrice = input.salePrice ?? null;
      if (input.vatRate !== undefined) set.vatRate = input.vatRate;
      if ('minQuantity' in input) set.minQuantity = kind === 'goods' ? (input.minQuantity ?? null) : null;
      if (input.isActive !== undefined) set.isActive = input.isActive;
      await tx.update(items).set(set).where(eq(items.id, id));
      await this.ledger.audit(tx, ctx, 'update', 'item', id, input);
      return this.loadItem(tx, id);
    });
  }

  // ---------- Magazinat ----------

  listWarehouses(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => tx.select().from(warehouses).orderBy(asc(warehouses.code)));
  }

  createWarehouse(ctx: BusinessContext, input: WarehouseInput) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const id = randomUUID();
      await tx.insert(warehouses).values({ id, businessId: ctx.businessId, code: input.code, name: input.name, isActive: input.isActive ?? true });
      await this.ledger.audit(tx, ctx, 'create', 'warehouse', id, input);
      const [w] = await tx.select().from(warehouses).where(eq(warehouses.id, id));
      return w;
    });
  }

  updateWarehouse(ctx: BusinessContext, id: string, input: Partial<WarehouseInput>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      if (input.isActive === false) {
        const p = await tx.execute<{ n: string }>(sql`
          select count(*)::text as n from (select item_id from stock_moves where warehouse_id = ${id} group by item_id having sum(quantity) <> 0) x`);
        if (Number(p.rows[0].n) > 0) throw new BadRequestException('Magazina ka ende mall; transferoje ose rregulloje para se ta çaktivizosh');
      }
      const [w] = await tx.update(warehouses).set(input).where(eq(warehouses.id, id)).returning();
      if (!w) throw new NotFoundException('Magazina nuk u gjet');
      await this.ledger.audit(tx, ctx, 'update', 'warehouse', id, input);
      return w;
    });
  }

  /** Magazina e parë aktive; krijon "Magazina kryesore" kur biznesi nuk ka asnjë. */
  async defaultWarehouse(tx: Tx, ctx: BusinessContext) {
    const [w] = await tx.select({ id: warehouses.id }).from(warehouses).where(eq(warehouses.isActive, true)).orderBy(asc(warehouses.code)).limit(1);
    if (w) return w.id;
    const id = randomUUID();
    await tx.insert(warehouses).values({ id, businessId: ctx.businessId, code: '01', name: 'Magazina kryesore' });
    await this.ledger.audit(tx, ctx, 'create', 'warehouse', id, { code: '01', name: 'Magazina kryesore' });
    return id;
  }

  // ---------- Dokumentet e stokut ----------

  listDocuments(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const r = await tx.execute(sql`
        select d.id, d.kind, d.number, d.date::text as date, d.status, d.notes, d.warehouse_id as "warehouseId",
               w.name as "warehouseName", tw.name as "toWarehouseName",
               (select count(*)::int from stock_moves m where m.document_id = d.id and m.reversal_of is null and (d.kind <> 'transfer' or m.quantity < 0)) as "lineCount",
               (select coalesce(sum(abs(m.value)), 0)::text from stock_moves m where m.document_id = d.id and m.reversal_of is null and (d.kind <> 'transfer' or m.quantity < 0)) as "value"
          from stock_documents d
          join warehouses w on w.id = d.warehouse_id
          left join warehouses tw on tw.id = d.to_warehouse_id
         order by d.date desc, d.seq desc`);
      return r.rows;
    });
  }

  getDocument(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.loadDocument(tx, id));
  }

  /**
   * Gjendja fillestare: Db stoku / Kr kundërpartia (parazgjedhje 3100).
   * Rregullimi: teprica Db stoku / Kr kundërpartia; mungesa Db kundërpartia (parazgjedhje 5900) / Kr stoku, me koston mesatare.
   * Transferimi: del nga një magazinë dhe hyn në tjetrën me të njëjtën vlerë; pa regjistrim kontabël.
   */
  createDocument(ctx: BusinessContext, input: StockDocumentInput) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await this.lock(tx, ctx);
      const isTransfer = input.kind === 'transfer';
      if (isTransfer && !input.toWarehouseId) throw new BadRequestException('Zgjidh magazinën ku hyn malli');
      if (isTransfer && input.toWarehouseId === input.warehouseId) throw new BadRequestException('Magazinat duhet të jenë të ndryshme');
      const whIds = [input.warehouseId, ...(isTransfer ? [input.toWarehouseId!] : [])];
      const whs = await tx.select().from(warehouses).where(inArray(warehouses.id, whIds));
      if (whs.length !== whIds.length) throw new BadRequestException('Magazina nuk u gjet');
      if (whs.some((w) => !w.isActive)) throw new BadRequestException('Magazina është joaktive');

      let counterAccountId: string | null = null;
      if (!isTransfer) {
        counterAccountId = input.counterAccountId ?? (await this.accountByCode(tx, input.kind === 'opening' ? STOCK_ACCOUNTS.opening : STOCK_ACCOUNTS.adjustment));
        const [ca] = await tx.select().from(accounts).where(eq(accounts.id, counterAccountId));
        if (!ca || !ca.isPostable || !ca.isActive) throw new BadRequestException('Llogaria kundërpartie nuk pranon regjistrime');
      }

      const itemIds = [...new Set(input.lines.map((l) => l.itemId))];
      const its = await tx.select().from(items).where(inArray(items.id, itemIds));
      const byId = new Map(its.map((i) => [i.id, i]));

      const id = randomUUID();
      await tx.insert(stockDocuments).values({
        id, businessId: ctx.businessId, kind: input.kind, date: input.date, warehouseId: input.warehouseId,
        toWarehouseId: isTransfer ? input.toWarehouseId : null, counterAccountId, notes: input.notes ?? null, createdBy: ctx.userId,
      });

      const postings: StockPosting[] = [];
      for (const [i, l] of input.lines.entries()) {
        const n = i + 1;
        const it = byId.get(l.itemId);
        if (!it) throw new BadRequestException(`Rreshti ${n}: artikulli nuk u gjet`);
        if (it.kind !== 'goods') throw new BadRequestException(`Rreshti ${n}: ${it.name} është shërbim dhe nuk ka stok`);
        if (!it.isActive) throw new BadRequestException(`Rreshti ${n}: ${it.name} është joaktiv`);
        const q = new Decimal(l.quantity);
        if (input.kind !== 'adjustment' && q.lte(0)) throw new BadRequestException(`Rreshti ${n}: sasia duhet të jetë pozitive`);
        const label = `${it.code} ${it.name}`;
        if (q.gt(0) && !isTransfer) {
          let unit = l.unitCost ? new Decimal(l.unitCost) : undefined;
          if (!unit) {
            if (input.kind === 'opening') throw new BadRequestException(`Rreshti ${n}: shkruaj koston për njësi`);
            unit = await this.averageCost(tx, it.id, input.warehouseId, input.date);
          }
          const value = round2(q.times(unit));
          await this.insertMove(tx, ctx, { date: input.date, itemId: it.id, warehouseId: input.warehouseId, quantity: q, value, source: input.kind, documentId: id });
          postings.push({ debitAccountId: it.inventoryAccountId!, creditAccountId: counterAccountId!, amount: value, memo: label });
        } else {
          const out = q.abs();
          const value = await this.outValue(tx, it, input.warehouseId, input.date, out);
          await this.insertMove(tx, ctx, { date: input.date, itemId: it.id, warehouseId: input.warehouseId, quantity: out.neg(), value: value.neg(), source: input.kind, documentId: id });
          if (isTransfer) {
            await this.insertMove(tx, ctx, { date: input.date, itemId: it.id, warehouseId: input.toWarehouseId!, quantity: out, value, source: 'transfer', documentId: id });
          } else {
            postings.push({ debitAccountId: counterAccountId!, creditAccountId: it.inventoryAccountId!, amount: value, memo: label });
          }
        }
      }

      const label = { opening: 'Gjendja fillestare e stokut', adjustment: 'Rregullimi i stokut', transfer: 'Transferim' }[input.kind];
      const [doc] = await tx.select({ number: stockDocuments.number }).from(stockDocuments).where(eq(stockDocuments.id, id));
      const lines = this.postingLines(postings);
      if (lines.length) {
        const entryId = await this.ledger.insertDraftInTx(tx, ctx, {
          date: input.date, description: `${label} ${doc.number}${input.notes ? ` · ${input.notes}` : ''}`, source: 'stock', lines,
        });
        await this.ledger.postInTx(tx, ctx, entryId);
        await tx.update(stockDocuments).set({ journalEntryId: entryId }).where(eq(stockDocuments.id, id));
      }
      await this.ledger.audit(tx, ctx, 'create', 'stock_document', id, input);
      return this.loadDocument(tx, id);
    });
  }

  cancelDocument(ctx: BusinessContext, id: string, input: z.infer<typeof CancelDocumentSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await this.lock(tx, ctx);
      const doc = await this.loadDocument(tx, id);
      if (doc.status !== 'posted') throw new BadRequestException('Dokumenti është anuluar tashmë');
      const date = input.date ?? doc.date;
      await this.reverseMovesInTx(tx, ctx, { documentId: id }, date);
      const cancelEntryId = doc.journalEntryId ? await this.ledger.insertReversal(tx, ctx, doc.journalEntryId, date, 'stock') : null;
      await tx.update(stockDocuments).set({ status: 'cancelled', cancelEntryId, cancelReason: input.reason }).where(eq(stockDocuments.id, id));
      await this.ledger.audit(tx, ctx, 'cancel', 'stock_document', id, input);
      return this.loadDocument(tx, id);
    });
  }

  // ---------- Faturat ----------

  /**
   * Kur fatura lëshohet: shton lëvizjet e stokut për rreshtat me mall dhe kthen postimet e kostos.
   * Blerje: hyrje me vlerën e rreshtit (neto; bruto kur TVSH nuk zbritet). Blerja e mallit postohet te llogaria e stokut.
   * Shitje: dalje me koston mesatare → Db kosto e mallit të shitur / Kr stoku.
   * Kreditore e blerjes: dalje me vlerën e rreshtit. Kreditore e shitjes: hyrje me koston e shitjes origjinale.
   */
  async applyInvoiceInTx(tx: Tx, ctx: BusinessContext, inv: InvoiceStockContext, deductVat: boolean): Promise<StockPosting[]> {
    const stockLines = inv.lines.filter((l) => l.itemId && l.warehouseId);
    if (!stockLines.length) return [];
    await this.lock(tx, ctx);
    const its = await tx.select().from(items).where(inArray(items.id, [...new Set(stockLines.map((l) => l.itemId!))]));
    const byId = new Map(its.map((i) => [i.id, i]));
    const postings: StockPosting[] = [];
    for (const l of stockLines) {
      const it = byId.get(l.itemId!)!;
      if (it.kind !== 'goods') continue;
      const q = new Decimal(l.quantity);
      const base = { date: inv.issueDate, itemId: it.id, warehouseId: l.warehouseId!, invoiceId: inv.id, invoiceLineId: l.id };
      const label = `${it.code} ${it.name}`;
      if (inv.kind === 'purchase') {
        const value = new Decimal(deductVat ? l.net : l.gross);
        if (!inv.isCreditNote) {
          await this.insertMove(tx, ctx, { ...base, quantity: q, value, source: 'purchase' });
        } else {
          await this.outValue(tx, it, l.warehouseId!, inv.issueDate, q);
          await this.insertMove(tx, ctx, { ...base, quantity: q.neg(), value: value.neg(), source: 'purchase_return' });
        }
      } else if (!inv.isCreditNote) {
        const value = await this.outValue(tx, it, l.warehouseId!, inv.issueDate, q);
        await this.insertMove(tx, ctx, { ...base, quantity: q.neg(), value: value.neg(), source: 'sale' });
        postings.push({ debitAccountId: it.cogsAccountId!, creditAccountId: it.inventoryAccountId!, amount: value, memo: `Kosto · ${label}` });
      } else {
        const unit = await this.returnCost(tx, it.id, l.warehouseId!, inv);
        const value = round2(q.times(unit));
        await this.insertMove(tx, ctx, { ...base, quantity: q, value, source: 'sale_return' });
        postings.push({ debitAccountId: it.inventoryAccountId!, creditAccountId: it.cogsAccountId!, amount: value, memo: `Kosto · ${label}` });
      }
    }
    return postings;
  }

  /** Anulimi i faturës: lëvizje të kundërta me të njëjtën vlerë. */
  async reverseInvoiceInTx(tx: Tx, ctx: BusinessContext, invoiceId: string, date: string) {
    const [has] = await tx.select({ id: stockMoves.id }).from(stockMoves).where(eq(stockMoves.invoiceId, invoiceId)).limit(1);
    if (!has) return;
    await this.lock(tx, ctx);
    await this.reverseMovesInTx(tx, ctx, { invoiceId }, date);
  }

  /** Kthen palët debi/kredi si rreshta regjistrimi, të grupuara sipas llogarive. */
  postingLines(postings: StockPosting[]) {
    const grouped = new Map<string, { debit: string; credit: string; amount: Decimal }>();
    for (const p of postings) {
      if (p.amount.isZero()) continue;
      const k = `${p.debitAccountId}|${p.creditAccountId}`;
      const g = grouped.get(k) ?? { debit: p.debitAccountId, credit: p.creditAccountId, amount: new Decimal(0) };
      g.amount = g.amount.plus(p.amount);
      grouped.set(k, g);
    }
    const lines: { accountId: string; debit: string; credit: string; memo?: string }[] = [];
    for (const g of grouped.values()) {
      if (g.amount.isZero()) continue;
      lines.push({ accountId: g.debit, debit: g.amount.toFixed(2), credit: '0', memo: 'Stoku' });
      lines.push({ accountId: g.credit, debit: '0', credit: g.amount.toFixed(2), memo: 'Stoku' });
    }
    return lines;
  }

  // ---------- Raportet ----------

  /** Gjendja e magazinës në një datë: sasia, vlera dhe kostoja mesatare; krahasimi me llogaritë e stokut në libër. */
  balances(ctx: BusinessContext, q: z.infer<typeof BalanceQuery>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const date = q.date ?? null;
      const wh = q.warehouseId ?? null;
      const rows = await tx.execute<{
        id: string; code: string; name: string; unit: string; min_quantity: string | null; is_active: boolean;
        warehouse_id: string | null; warehouse_name: string | null; qty: string; value: string;
      }>(sql`
        select i.id, i.code, i.name, i.unit, i.min_quantity::text, i.is_active,
               m.warehouse_id, w.name as warehouse_name,
               coalesce(m.qty, 0)::text as qty, coalesce(m.value, 0)::text as value
          from items i
          left join (
            select item_id, warehouse_id, sum(quantity) as qty, sum(value) as value
              from stock_moves
             where (${date}::date is null or date <= ${date}::date)
               and (${wh}::uuid is null or warehouse_id = ${wh}::uuid)
             group by item_id, warehouse_id
          ) m on m.item_id = i.id
          left join warehouses w on w.id = m.warehouse_id
         where i.kind = 'goods'
         order by i.code, w.code`);
      type Row = { itemId: string; code: string; name: string; unit: string; minQuantity: string | null; quantity: Decimal; value: Decimal; warehouses: { warehouseId: string; name: string; quantity: string; value: string }[] };
      const byItem = new Map<string, Row>();
      for (const r of rows.rows) {
        let row = byItem.get(r.id);
        if (!row) {
          row = { itemId: r.id, code: r.code, name: r.name, unit: r.unit, minQuantity: r.min_quantity, quantity: new Decimal(0), value: new Decimal(0), warehouses: [] };
          byItem.set(r.id, row);
        }
        const qd = new Decimal(r.qty);
        const vd = new Decimal(r.value);
        row.quantity = row.quantity.plus(qd);
        row.value = row.value.plus(vd);
        if (r.warehouse_id && (!qd.isZero() || !vd.isZero())) row.warehouses.push({ warehouseId: r.warehouse_id, name: r.warehouse_name!, quantity: qd.toFixed(3), value: vd.toFixed(2) });
      }
      const list = [...byItem.values()]
        .filter((r) => q.all === 'true' || !r.quantity.isZero() || !r.value.isZero())
        .map((r) => ({
          itemId: r.itemId, code: r.code, name: r.name, unit: r.unit, minQuantity: r.minQuantity,
          quantity: r.quantity.toFixed(3), value: r.value.toFixed(2),
          averageCost: r.quantity.gt(0) ? r.value.div(r.quantity).toFixed(4) : null,
          belowMinimum: r.minQuantity !== null && r.quantity.lt(r.minQuantity),
          warehouses: r.warehouses,
        }));
      const total = list.reduce((s, r) => s.plus(r.value), new Decimal(0));

      // Krahasimi me librin: saldo e llogarive të stokut të artikujve deri në datë.
      let ledger: { accounts: { code: string; name: string; balance: string }[]; balance: string; difference: string } | null = null;
      if (!wh) {
        const lb = await tx.execute<{ code: string; name: string; balance: string }>(sql`
          select a.code, a.name, coalesce(sum(l.debit - l.credit), 0)::text as balance
            from accounts a
            left join journal_lines l on l.account_id = a.id
            left join journal_entries e on e.id = l.entry_id and e.status = 'posted' and (${date}::date is null or e.date <= ${date}::date)
           where a.id in (select inventory_account_id from items where kind = 'goods')
             and (l.id is null or e.id is not null)
           group by a.code, a.name order by a.code`);
        const bal = lb.rows.reduce((s, r) => s.plus(r.balance), new Decimal(0));
        ledger = {
          accounts: lb.rows.map((r) => ({ ...r, balance: new Decimal(r.balance).toFixed(2) })),
          balance: bal.toFixed(2), difference: bal.minus(total).toFixed(2),
        };
      }
      return { date, warehouseId: wh, items: list, totalValue: total.toFixed(2), ledger };
    });
  }

  /** Kartela e artikullit: gjendja fillestare, çdo lëvizje me gjendjen pas saj, dhe gjendja përfundimtare. */
  card(ctx: BusinessContext, itemId: string, q: z.infer<typeof CardQuery>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const item = await this.loadItem(tx, itemId);
      const from = q.from ?? null;
      const to = q.to ?? null;
      const wh = q.warehouseId ?? null;
      const [open] = (await tx.execute<{ qty: string; value: string }>(sql`
        select coalesce(sum(quantity), 0)::text as qty, coalesce(sum(value), 0)::text as value from stock_moves
         where item_id = ${itemId} and ${from}::date is not null and date < ${from}::date
           and (${wh}::uuid is null or warehouse_id = ${wh}::uuid)`)).rows;
      const moves = await tx.execute<{
        id: string; date: string; source: string; quantity: string; value: string; warehouse_name: string; reversal_of: string | null;
        invoice_id: string | null; invoice_number: string | null; partner_name: string | null; document_id: string | null; document_number: string | null;
      }>(sql`
        select m.id, m.date::text as date, m.source, m.quantity::text, m.value::text, w.name as warehouse_name, m.reversal_of,
               m.invoice_id, i.number as invoice_number, p.name as partner_name, m.document_id, d.number as document_number
          from stock_moves m
          join warehouses w on w.id = m.warehouse_id
          left join invoices i on i.id = m.invoice_id
          left join partners p on p.id = i.partner_id
          left join stock_documents d on d.id = m.document_id
         where m.item_id = ${itemId}
           and (${from}::date is null or m.date >= ${from}::date)
           and (${to}::date is null or m.date <= ${to}::date)
           and (${wh}::uuid is null or m.warehouse_id = ${wh}::uuid)
         order by m.date, m.created_at, m.id`);
      let bq = new Decimal(open.qty);
      let bv = new Decimal(open.value);
      const lines = moves.rows.map((m) => {
        const qd = new Decimal(m.quantity);
        const vd = new Decimal(m.value);
        bq = bq.plus(qd);
        bv = bv.plus(vd);
        return {
          id: m.id, date: m.date, source: m.source, sourceLabel: (m.reversal_of ? 'Anulim · ' : '') + (SOURCE_LABEL[m.source] ?? m.source),
          isReversal: !!m.reversal_of, warehouseName: m.warehouse_name,
          invoiceId: m.invoice_id, documentId: m.document_id, reference: m.invoice_number ?? m.document_number, partnerName: m.partner_name,
          quantityIn: qd.gt(0) ? qd.toFixed(3) : null, quantityOut: qd.lt(0) ? qd.neg().toFixed(3) : null,
          value: vd.toFixed(2), unitCost: qd.isZero() ? null : vd.div(qd).abs().toFixed(4),
          balanceQuantity: bq.toFixed(3), balanceValue: bv.toFixed(2),
        };
      });
      return {
        item, from, to, warehouseId: wh,
        opening: { quantity: new Decimal(open.qty).toFixed(3), value: new Decimal(open.value).toFixed(2) },
        moves: lines,
        closing: { quantity: bq.toFixed(3), value: bv.toFixed(2) },
      };
    });
  }

  // ---------- Brendshme ----------

  /** Një punë stoku për biznes në të njëjtën kohë, që kostoja mesatare dhe kontrolli i sasisë të jenë të sakta. */
  private async lock(tx: Tx, ctx: BusinessContext) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'stock:' + ctx.businessId}))`);
  }

  private async position(tx: Tx, itemId: string, warehouseId: string, date: string | null): Promise<Position> {
    const r = await tx.execute<{ qty: string; value: string }>(sql`
      select coalesce(sum(quantity), 0)::text as qty, coalesce(sum(value), 0)::text as value from stock_moves
       where item_id = ${itemId} and warehouse_id = ${warehouseId} and (${date}::date is null or date <= ${date}::date)`);
    return { qty: new Decimal(r.rows[0].qty), value: new Decimal(r.rows[0].value) };
  }

  /** Kostoja mesatare e ponderuar në datë; kur nuk ka gjendje, kostoja e fundit e njohur. */
  private async averageCost(tx: Tx, itemId: string, warehouseId: string, date: string) {
    const p = await this.position(tx, itemId, warehouseId, date);
    if (p.qty.gt(0)) return p.value.div(p.qty);
    const all = await tx.execute<{ qty: string; value: string }>(sql`
      select coalesce(sum(quantity), 0)::text as qty, coalesce(sum(value), 0)::text as value from stock_moves
       where item_id = ${itemId} and quantity > 0 and reversal_of is null and date <= ${date}::date`);
    const q = new Decimal(all.rows[0].qty);
    return q.gt(0) ? new Decimal(all.rows[0].value).div(q) : new Decimal(0);
  }

  /** Vlera e daljes me koston mesatare; kontrollon që malli mjafton në datë dhe në gjendjen aktuale. */
  private async outValue(tx: Tx, it: { id: string; code: string; name: string }, warehouseId: string, date: string, qty: Decimal) {
    const atDate = await this.position(tx, it.id, warehouseId, date);
    const now = await this.position(tx, it.id, warehouseId, null);
    const avail = Decimal.min(atDate.qty, now.qty);
    if (avail.lt(qty)) {
      const [w] = await tx.select({ name: warehouses.name }).from(warehouses).where(eq(warehouses.id, warehouseId));
      const later = now.qty.lt(atDate.qty) ? ' (malli është dalë më vonë me dokumente të tjera)' : '';
      throw new BadRequestException(
        `Stok i pamjaftueshëm: ${it.code} ${it.name} në ${w?.name ?? 'magazinë'} më ${date} ka ${fmtQty(avail)}, kërkohen ${fmtQty(qty)}${later}`,
      );
    }
    // E gjithë gjendja del me gjithë vlerën, që të mos mbeten centë pa sasi.
    if (atDate.qty.eq(qty)) return atDate.value;
    return round2(atDate.value.div(atDate.qty).times(qty));
  }

  /** Kostoja e kthimit nga klienti: kostoja me të cilën doli malli te fatura origjinale, përndryshe mesatarja. */
  private async returnCost(tx: Tx, itemId: string, warehouseId: string, inv: InvoiceStockContext) {
    if (inv.creditNoteOf) {
      const r = await tx.execute<{ qty: string; value: string }>(sql`
        select coalesce(sum(quantity), 0)::text as qty, coalesce(sum(value), 0)::text as value from stock_moves
         where invoice_id = ${inv.creditNoteOf} and item_id = ${itemId} and source = 'sale' and reversal_of is null`);
      const q = new Decimal(r.rows[0].qty);
      if (!q.isZero()) return new Decimal(r.rows[0].value).div(q);
    }
    return this.averageCost(tx, itemId, warehouseId, inv.issueDate);
  }

  private async insertMove(tx: Tx, ctx: BusinessContext, m: MoveInput) {
    await tx.insert(stockMoves).values({
      businessId: ctx.businessId, date: m.date, itemId: m.itemId, warehouseId: m.warehouseId,
      quantity: m.quantity.toFixed(3), value: m.value.toFixed(2), source: m.source,
      invoiceId: m.invoiceId ?? null, invoiceLineId: m.invoiceLineId ?? null, documentId: m.documentId ?? null,
      reversalOf: m.reversalOf ?? null, createdBy: ctx.userId,
    });
  }

  private async reverseMovesInTx(tx: Tx, ctx: BusinessContext, by: { invoiceId?: string; documentId?: string }, date: string) {
    const cond = by.invoiceId ? eq(stockMoves.invoiceId, by.invoiceId) : eq(stockMoves.documentId, by.documentId!);
    const moves = await tx.select().from(stockMoves).where(cond).orderBy(desc(stockMoves.quantity));
    const reversed = new Set(moves.filter((m) => m.reversalOf).map((m) => m.reversalOf));
    // Së pari kthehen daljet (hyrje), pastaj hyrjet (dalje), që transferimi të ketë mall për t'u kthyer.
    const todo = moves.filter((m) => !m.reversalOf && !reversed.has(m.id)).sort((a, b) => Number(a.quantity) - Number(b.quantity));
    const its = todo.length ? await tx.select().from(items).where(inArray(items.id, [...new Set(todo.map((m) => m.itemId))])) : [];
    const byId = new Map(its.map((i) => [i.id, i]));
    for (const m of todo) {
      const q = new Decimal(m.quantity).neg();
      if (q.lt(0)) {
        const it = byId.get(m.itemId)!;
        try {
          await this.outValue(tx, it, m.warehouseId, date, q.abs());
        } catch (e) {
          if (e instanceof BadRequestException) {
            throw new BadRequestException(`Nuk anulohet: ${it.code} ${it.name} është shitur ose nxjerrë tashmë nga magazina. ${(e as Error).message}`);
          }
          throw e;
        }
      }
      await this.insertMove(tx, ctx, {
        date, itemId: m.itemId, warehouseId: m.warehouseId, quantity: q, value: new Decimal(m.value).neg(), source: m.source,
        invoiceId: m.invoiceId ?? undefined, invoiceLineId: m.invoiceLineId ?? undefined, documentId: m.documentId ?? undefined, reversalOf: m.id,
      });
    }
  }

  private async accountByCode(tx: Tx, code: string) {
    const [a] = await tx.select({ id: accounts.id, isActive: accounts.isActive, isPostable: accounts.isPostable }).from(accounts).where(eq(accounts.code, code));
    if (!a || !a.isActive || !a.isPostable) throw new BadRequestException(`Mungon llogaria ${code} në planin kontabël; zgjidh një llogari tjetër`);
    return a.id;
  }

  /** Plotëson llogaritë e artikullit me parazgjedhjet dhe kontrollon llojin e tyre. */
  private async itemAccounts(
    tx: Tx, kind: 'goods' | 'service',
    input: { inventoryAccountId?: string | null; cogsAccountId?: string | null; revenueAccountId?: string | null; expenseAccountId?: string | null },
  ) {
    const pick = async (given: string | null | undefined, code: string, type: string, label: string, required: boolean) => {
      if (given) {
        const [a] = await tx.select().from(accounts).where(eq(accounts.id, given));
        if (!a) throw new BadRequestException(`${label}: llogaria nuk u gjet`);
        if (a.type !== type) throw new BadRequestException(`${label}: llogaria ${a.code} nuk është e llojit të duhur`);
        if (!a.isPostable || !a.isActive) throw new BadRequestException(`${label}: llogaria ${a.code} nuk pranon regjistrime`);
        return a.id;
      }
      const [a] = await tx.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.code, code), eq(accounts.isActive, true), eq(accounts.isPostable, true)));
      if (!a && required) throw new BadRequestException(`${label}: mungon llogaria ${code}; zgjidh një llogari`);
      return a?.id ?? null;
    };
    const goods = kind === 'goods';
    return {
      inventoryAccountId: goods ? await pick(input.inventoryAccountId, STOCK_ACCOUNTS.inventory, 'asset', 'Llogaria e stokut', true) : null,
      cogsAccountId: goods ? await pick(input.cogsAccountId, STOCK_ACCOUNTS.cogs, 'expense', 'Kosto e mallit të shitur', true) : null,
      revenueAccountId: await pick(input.revenueAccountId, goods ? STOCK_ACCOUNTS.revenueGoods : STOCK_ACCOUNTS.revenueServices, 'revenue', 'Llogaria e të hyrave', false),
      expenseAccountId: goods ? null : await pick(input.expenseAccountId, STOCK_ACCOUNTS.expense, 'expense', 'Llogaria e shpenzimit', false),
    };
  }

  private async loadItem(tx: Tx, id: string) {
    const [it] = await tx.select().from(items).where(eq(items.id, id));
    if (!it) throw new NotFoundException('Artikulli nuk u gjet');
    return it;
  }

  private async loadDocument(tx: Tx, id: string) {
    const [d] = await tx.select().from(stockDocuments).where(eq(stockDocuments.id, id));
    if (!d) throw new NotFoundException('Dokumenti nuk u gjet');
    const moves = await tx.execute<{
      id: string; item_id: string; code: string; name: string; unit: string; warehouse_id: string; warehouse_name: string;
      quantity: string; value: string; reversal_of: string | null; date: string;
    }>(sql`
      select m.id, m.item_id, i.code, i.name, i.unit, m.warehouse_id, w.name as warehouse_name,
             m.quantity::text, m.value::text, m.reversal_of, m.date::text as date
        from stock_moves m join items i on i.id = m.item_id join warehouses w on w.id = m.warehouse_id
       where m.document_id = ${id} order by m.created_at, m.id`);
    const whs = await tx.select({ id: warehouses.id, name: warehouses.name }).from(warehouses).where(inArray(warehouses.id, [d.warehouseId, ...(d.toWarehouseId ? [d.toWarehouseId] : [])]));
    const whName = new Map(whs.map((w) => [w.id, w.name]));
    const [ca] = d.counterAccountId ? await tx.select({ code: accounts.code, name: accounts.name }).from(accounts).where(eq(accounts.id, d.counterAccountId)) : [];
    // Rreshtat e dokumentit: te transferimi shfaqet vetëm dalja.
    const lines = moves.rows
      .filter((m) => !m.reversal_of && (d.kind !== 'transfer' || Number(m.quantity) < 0))
      .map((m) => {
        const q = new Decimal(m.quantity);
        const v = new Decimal(m.value);
        const qty = d.kind === 'transfer' ? q.neg() : q;
        return {
          itemId: m.item_id, code: m.code, name: m.name, unit: m.unit, quantity: qty.toFixed(3), value: (d.kind === 'transfer' ? v.neg() : v).toFixed(2),
          unitCost: v.div(q).abs().toFixed(4),
        };
      });
    return {
      ...d, warehouseName: whName.get(d.warehouseId), toWarehouseName: d.toWarehouseId ? whName.get(d.toWarehouseId) : null,
      counterAccount: ca ?? null, lines,
    };
  }
}
