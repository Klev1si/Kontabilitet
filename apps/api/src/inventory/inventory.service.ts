import { costState,verifyTracked,allocatedCosts } from './stock-cost';
import { createHash } from 'node:crypto';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import { DbService, type Tx } from '../db/db.service';
import { accounts, businesses, creditNoteLines, creditNotes, invoiceLines, invoices, itemComponents, items, partners, stockDocuments, stockMovements, warehouses } from '../db/schema';
import { CONTROL_ACCOUNTS, CUSTOMS_PAYABLE } from '../invoices/invoice-math';
import { LedgerService } from '../ledger/ledger.service';

const decimal = (max: number, label: string) => z.union([z.string(), z.number()]).transform((v) => String(v).trim().replace(',', '.'))
  .refine((v) => new RegExp(`^\\d{1,12}(\\.\\d{1,${max}})?$`).test(v), `${label}: numër me deri në ${max} decimale`);
const positive = (max: number, label: string) => decimal(max, label).refine((v) => Number(v) > 0, `${label} duhet të jetë më e madhe se 0`);

export const WarehouseSchema = z.object({ name: z.string().trim().min(2).max(80), isDefault: z.boolean().optional(), active: z.boolean().optional() });

export const ItemSchema = z.object({
  code: z.string().trim().min(1, 'Shëno kodin').max(40),
  barcode: z.string().trim().max(40).nullish().transform((v) => v || null),
  name: z.string().trim().min(2, 'Shëno emrin').max(200),
  unit: z.string().trim().min(1).max(20).default('copë'),
  vatRate: z.union([z.string(), z.number()]).transform((v) => String(Number(v))).refine((v) => ['0', '8', '18'].includes(v), 'TVSH: 18, 8 ose 0'),
  minQuantity: decimal(3, 'Sasia minimale').nullish(),
  salePrice: decimal(4, 'Çmimi').default('0'),
  stockAccountId: z.uuid().optional(),
  revenueAccountId: z.uuid().optional(),
  /** recipe: pjatë/produkt pa stok; në shitje dalin përbërësit */
  kind: z.enum(['stock', 'recipe']).optional(),
  active: z.boolean().optional(),
});
export const ItemUpdateSchema = ItemSchema.partial();

/** Receta / norma: sasia e çdo përbërësi për 1 njësi të artikullit. */
export const ComponentsSchema = z.object({
  components: z.array(z.object({ itemId: z.uuid(), quantity: positive(4, 'Sasia') })).max(100),
});

/** Prodhimi: përbërësit dalin me koston mesatare (sipas normës ose sasive të vërteta), produkti hyn me koston e tyre + kosto shtesë. */
export const ProductionSchema = z.object({
  date: z.iso.date(), warehouseId: z.uuid(), itemId: z.uuid(), quantity: positive(3, 'Sasia e prodhuar'),
  description: z.string().trim().max(300).optional(),
  /** Puna, energjia etj. që i shtohen kostos së produktit (kreditohen në llogarinë e zgjedhur) */
  extraCost: decimal(2, 'Kosto shtesë').optional(),
  extraAccountId: z.uuid().optional(),
  /** Sasitë e vërteta të përbërësve; mungojnë: norma × sasia */
  lines: z.array(z.object({ itemId: z.uuid(), quantity: positive(3, 'Sasia') })).min(1).max(200).optional(),
});

export const DocumentSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('receipt'), date: z.iso.date(), warehouseId: z.uuid(), description: z.string().trim().min(2).max(300),
    counterpartAccountId: z.uuid(), projectId: z.uuid().nullish().transform((v) => v ?? null),
    lines: z.array(z.object({ itemId: z.uuid(), quantity: positive(3, 'Sasia'), unitCost: decimal(4, 'Kosto') })).min(1).max(500),
  }),
  z.object({
    kind: z.literal('issue'), damage: z.boolean().optional(), date: z.iso.date(), warehouseId: z.uuid(), description: z.string().trim().min(2).max(300),
    /** Dalja e materialit për një projekt (kantier): kosto i ngarkohet projektit */
    counterpartAccountId: z.uuid(), projectId: z.uuid().nullish().transform((v) => v ?? null),
    lines: z.array(z.object({ itemId: z.uuid(), quantity: positive(3, 'Sasia') })).min(1).max(500),
  }),
  z.object({
    kind: z.literal('transfer'), date: z.iso.date(), warehouseId: z.uuid(), toWarehouseId: z.uuid(), description: z.string().trim().min(2).max(300),
    lines: z.array(z.object({ itemId: z.uuid(), quantity: positive(3, 'Sasia') })).min(1).max(500),
  }),
  z.object({
    kind: z.literal('count'), date: z.iso.date(), warehouseId: z.uuid(), description: z.string().trim().min(2).max(300),
    lines: z.array(z.object({ itemId: z.uuid(), counted: decimal(3, 'Sasia e numëruar'), expected:decimal(3,'Gjendja e pritur').optional(), unitCost: decimal(4, 'Kosto').optional() })).min(1).max(2000),
  }),
]);
export type DocumentInput = z.infer<typeof DocumentSchema>;

export const DocumentQuery = z.object({ from: z.iso.date().optional(), to: z.iso.date().optional(), kind: z.enum(['receipt', 'issue', 'transfer', 'count', 'sale', 'purchase', 'pos', 'sale_return', 'purchase_return', 'pos_return', 'production']).optional() });

export const KIND_LABEL = {
  receipt: 'Hyrje në magazinë', issue: 'Dalje nga magazina', transfer: 'Transferim', count: 'Inventarizim',
  sale: 'Shitje me faturë', purchase: 'Blerje me faturë', pos: 'Shitje me kupon fiskal', sale_return: 'Kthim nga blerësi', purchase_return: 'Kthim te furnitori', pos_return: 'Kthim në arkën fiskale', production: 'Prodhim',
} as const;
type Kind = keyof typeof KIND_LABEL;

/** Llogaritë e kostos: kosto e mallrave të shitura, mungesat dhe tepricat e inventarizimit. */
const COGS = '5100';
const SHORTAGE = '5900';
const SURPLUS = '4900';

type Move = { itemId: string; warehouseId: string; quantity: Decimal; value: Decimal; soldItemId?: string | null };
type MoveIn = { itemId: string; warehouseId: string; quantity: Decimal; value?: Decimal; soldItemId?: string | null };

@Injectable()
export class InventoryService {
  constructor(
    private readonly dbs: DbService,
    private readonly ledger: LedgerService,
  ) {}

  // ---------- Magazinat ----------

  listWarehouses(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) =>
      tx.select().from(warehouses).orderBy(desc(warehouses.isDefault), asc(warehouses.name)));
  }

  createWarehouse(ctx: BusinessContext, input: z.infer<typeof WarehouseSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [first] = await tx.select({ id: warehouses.id }).from(warehouses).limit(1);
      if (input.isDefault && first) await tx.update(warehouses).set({ isDefault: false }).where(eq(warehouses.isDefault, true));
      const [w] = await tx.insert(warehouses).values({ businessId: ctx.businessId, name: input.name, isDefault: input.isDefault || !first }).returning();
      await this.ledger.audit(tx, ctx, 'create', 'warehouse', w.id, input);
      return w;
    });
  }

  updateWarehouse(ctx: BusinessContext, id: string, input: Partial<z.infer<typeof WarehouseSchema>>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [cur] = await tx.select().from(warehouses).where(eq(warehouses.id, id));
      if (!cur) throw new NotFoundException('Magazina nuk u gjet');
      if (input.isDefault && !(input.active ?? cur.active)) throw new BadRequestException('Një magazinë joaktive nuk bëhet kryesore');
      if (input.isDefault) await tx.update(warehouses).set({ isDefault: false }).where(eq(warehouses.isDefault, true));
      if(input.active===false){
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext('branches:' || ${ctx.businessId}))`);
        if((await tx.execute(sql`select 1 from business_branches where warehouse_id=${id}`)).rowCount)
          throw new BadRequestException('Magazina e degës nuk mund të çaktivizohet');
      }
      if (input.active === false && (input.isDefault ?? cur.isDefault)) throw new BadRequestException('Magazina kryesore nuk çaktivizohet; zgjidh një tjetër si kryesore');
      const [w] = await tx.update(warehouses).set(input).where(eq(warehouses.id, id)).returning();
      await this.ledger.audit(tx, ctx, 'update', 'warehouse', id, input);
      return w;
    });
  }

  /** Magazina kryesore; krijohet vetë herën e parë. */
  async defaultWarehouse(tx: Tx, ctx: BusinessContext) {
    const [w] = await tx.select().from(warehouses).where(eq(warehouses.isDefault, true));
    if (w) return w;
    const [n] = await tx.insert(warehouses).values({ businessId: ctx.businessId, name: 'Magazina kryesore', isDefault: true }).returning();
    return n;
  }

  // ---------- Artikujt ----------

  /** Artikujt me sasinë dhe vlerën (gjithsej ose në një magazinë) dhe koston mesatare. */
  listItems(ctx: BusinessContext, warehouseId?: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const rows = await tx.execute<Record<string, string | boolean | null>>(sql`
        select i.id, i.code, i.barcode, i.name, i.unit,
               (select json_agg(json_build_object('id',u.id,'label',u.label,'barcode',u.barcode,'factor',u.factor::text) order by u.label) from stock_units u where u.item_id=i.id) as packs,
               i.vat_rate::text as "vatRate", i.sale_price::text as "salePrice", i.min_quantity::text as "minQuantity",
               i.stock_account_id as "stockAccountId", sa.code as "stockAccountCode", i.revenue_account_id as "revenueAccountId",
               ra.code as "revenueAccountCode", i.active, i.kind,
               (select count(*)::int from item_components c where c.item_id = i.id) as components,
               coalesce(t.q, 0)::numeric(18,3)::text as "totalQuantity", coalesce(t.v, 0)::numeric(18,2)::text as "totalValue",
               case when coalesce(t.q, 0) > 0 then (t.v / t.q)::numeric(18,4)::text end as "avgCost",
               coalesce(w.q, 0)::numeric(18,3)::text as quantity
          from items i
          join accounts sa on sa.id = i.stock_account_id
          join accounts ra on ra.id = i.revenue_account_id
          left join (select item_id, sum(quantity) q, sum(value) v from stock_movements group by item_id) t on t.item_id = i.id
          left join (select item_id, sum(quantity) q from stock_movements
                      where ${warehouseId ?? null}::uuid is null or warehouse_id = ${warehouseId ?? null}::uuid group by item_id) w on w.item_id = i.id
         order by i.code`);
      return rows.rows;
    });
  }

  createItem(ctx: BusinessContext, input: z.infer<typeof ItemSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await this.assertUnique(tx, input.code, input.barcode);
      const defaults = await this.defaultAccounts(tx);
      const [it] = await tx.insert(items).values({
        businessId: ctx.businessId, ...input,
        stockAccountId: input.stockAccountId ?? defaults.stock, revenueAccountId: input.revenueAccountId ?? defaults.revenue,
      }).returning();
      await this.defaultWarehouse(tx, ctx);
      await this.ledger.audit(tx, ctx, 'create', 'item', it.id, input);
      return it;
    });
  }

  updateItem(ctx: BusinessContext, id: string, input: z.infer<typeof ItemUpdateSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [cur] = await tx.select().from(items).where(eq(items.id, id));
      if (!cur) throw new NotFoundException('Artikulli nuk u gjet');
      await this.assertUnique(tx, input.code && input.code !== cur.code ? input.code : undefined, input.barcode && input.barcode !== cur.barcode ? input.barcode : undefined);
      const [it] = await tx.update(items).set(input).where(eq(items.id, id)).returning();
      await this.ledger.audit(tx, ctx, 'update', 'item', id, input);
      return it;
    });
  }

  deleteItem(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const r = await tx.delete(items).where(eq(items.id, id)).returning({ id: items.id });
      if (!r.length) throw new NotFoundException('Artikulli nuk u gjet');
      await this.ledger.audit(tx, ctx, 'delete', 'item', id);
    });
  }

  /** Receta / norma me koston e sotme të përbërësve (kosto mesatare) dhe marzhin ndaj çmimit të shitjes. */
  components(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.loadComponents(tx, id));
  }

  private async loadComponents(tx: Tx, id: string) {
    const [it] = await tx.select().from(items).where(eq(items.id, id));
    if (!it) throw new NotFoundException('Artikulli nuk u gjet');
    const rows = (await tx.execute<{ itemId: string; code: string; name: string; unit: string; quantity: string; avgCost: string | null }>(sql`
      select c.component_id as "itemId", i.code, i.name, i.unit, c.quantity::text,
             (select case when sum(m.quantity) > 0 then (sum(m.value) / sum(m.quantity))::text end from stock_movements m where m.item_id = c.component_id) as "avgCost"
        from item_components c join items i on i.id = c.component_id where c.item_id = ${id} order by c.line_no`)).rows;
    const lines = rows.map((r) => ({ ...r, avgCost: r.avgCost ? new Decimal(r.avgCost).toFixed(4) : null, cost: new Decimal(r.quantity).mul(r.avgCost ?? 0).toFixed(4) }));
    const cost = lines.reduce((s, l) => s.plus(l.cost), new Decimal(0)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    // Çmimi i shitjes përfshin TVSH-në: marzhi llogaritet mbi çmimin pa TVSH
    const net = new Decimal(it.salePrice).div(new Decimal(it.vatRate).div(100).plus(1)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const margin = net.minus(cost);
    return {
      itemId: it.id, kind: it.kind, components: lines, cost: cost.toFixed(2), missingCost: lines.some((l) => l.avgCost === null),
      salePriceNet: net.toFixed(2), margin: margin.toFixed(2), marginPct: net.isZero() ? null : margin.div(net).times(100).toDecimalPlaces(1).toNumber(),
    };
  }

  setComponents(ctx: BusinessContext, id: string, input: z.infer<typeof ComponentsSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [it] = await tx.select({ id: items.id }).from(items).where(eq(items.id, id)).for('update');
      if (!it) throw new NotFoundException('Artikulli nuk u gjet');
      const seen = new Set<string>();
      for (const c of input.components) {
        if (c.itemId === id) throw new BadRequestException('Artikulli nuk është përbërës i vetvetes');
        if (seen.has(c.itemId)) throw new BadRequestException('Një përbërës përsëritet');
        seen.add(c.itemId);
      }
      await tx.delete(itemComponents).where(eq(itemComponents.itemId, id));
      if (input.components.length) {
        await tx.insert(itemComponents).values(input.components.map((c, i) => ({ businessId: ctx.businessId, itemId: id, componentId: c.itemId, lineNo: i + 1, quantity: c.quantity })));
      }
      await this.ledger.audit(tx, ctx, 'set_components', 'item', id, input);
      return this.loadComponents(tx, id);
    });
  }

  /** Rreshtat e shitjes: receta zëvendësohet me përbërësit e saj (sasia × sasia e shitur). */
  private async expandRecipes(tx: Tx, lines: { itemId: string; quantity: Decimal }[], warehouseId: string): Promise<MoveIn[]> {
    const ids = [...new Set(lines.map((l) => l.itemId))];
    const recipes = new Set((await tx.select({ id: items.id }).from(items).where(and(inArray(items.id, ids), eq(items.kind, 'recipe')))).map((r) => r.id));
    const comps = new Map<string, { componentId: string; quantity: string }[]>();
    if (recipes.size) {
      const rows = await tx.select().from(itemComponents).where(inArray(itemComponents.itemId, [...recipes])).orderBy(asc(itemComponents.lineNo));
      for (const r of rows) comps.set(r.itemId, [...(comps.get(r.itemId) ?? []), { componentId: r.componentId, quantity: r.quantity }]);
    }
    return lines.flatMap((l) => {
      if (!recipes.has(l.itemId)) return [{ itemId: l.itemId, warehouseId, quantity: l.quantity.neg() }];
      // Receta pa përbërës (p.sh. shërbim): nuk lëviz stokun
      return (comps.get(l.itemId) ?? []).map((c) => ({
        itemId: c.componentId, warehouseId, soldItemId: l.itemId, quantity: l.quantity.mul(c.quantity).toDecimalPlaces(3, Decimal.ROUND_HALF_UP).neg(),
      })).filter((m) => !m.quantity.isZero());
    });
  }

  private async recipeIds(tx: Tx, ids: string[]) {
    if (!ids.length) return new Set<string>();
    return new Set((await tx.select({ id: items.id }).from(items).where(and(inArray(items.id, ids), eq(items.kind, 'recipe')))).map((r) => r.id));
  }

  /** Dokumenti i prodhimit. */
  produce(ctx: BusinessContext, input: z.infer<typeof ProductionSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await this.lock(tx, ctx);
      const wh = await this.warehouse(tx, input.warehouseId);
      const [it] = await tx.select().from(items).where(eq(items.id, input.itemId));
      if (!it) throw new NotFoundException('Artikulli nuk u gjet');
      if (it.kind !== 'stock') throw new BadRequestException('Receta nuk prodhohet në stok: përbërësit e saj dalin në shitje');
      const qty = new Decimal(input.quantity);
      let lines = input.lines?.map((l) => ({ itemId: l.itemId, quantity: new Decimal(l.quantity) }));
      if (!lines) {
        const bom = await tx.select().from(itemComponents).where(eq(itemComponents.itemId, it.id)).orderBy(asc(itemComponents.lineNo));
        if (!bom.length) throw new BadRequestException(`"${it.name}" nuk ka normë: shto përbërësit ose shëno sasitë e përdorura`);
        lines = bom.map((c) => ({ itemId: c.componentId, quantity: qty.mul(c.quantity).toDecimalPlaces(3, Decimal.ROUND_HALF_UP) })).filter((l) => l.quantity.gt(0));
      }
      if (lines.some((l) => l.itemId === it.id)) throw new BadRequestException('Produkti nuk është përbërës i vetvetes');
      if (new Set(lines.map((l) => l.itemId)).size !== lines.length) throw new BadRequestException('Një përbërës përsëritet');
      const extra = new Decimal(input.extraCost ?? 0);
      let counterpart: string | null = null;
      if (extra.gt(0)) {
        if (!input.extraAccountId) throw new BadRequestException('Zgjidh llogarinë e kostos shtesë (p.sh. pagat ose shpenzimet e prodhimit)');
        const [a] = await tx.select({ id: accounts.id, code: accounts.code, isPostable: accounts.isPostable }).from(accounts).where(eq(accounts.id, input.extraAccountId));
        const control = [...Object.values(CONTROL_ACCOUNTS), CUSTOMS_PAYABLE] as string[];
        if (!a || !a.isPostable || a.code.startsWith('13') || control.includes(a.code)) throw new BadRequestException('Llogaria e kostos shtesë: zgjidh një llogari analitike (jo stoqe, klientë, furnitorë ose TVSH)');
        counterpart = a.id;
      }
      const id = await this.post(tx, ctx, {
        kind: 'production', date: input.date, warehouseId: wh.id, counterpartAccountId: counterpart, extraCost: extra,
        description: input.description || `Prodhim: ${qty.toString()} ${it.unit} ${it.name}`,
        moves: [
          ...lines.map((l) => ({ itemId: l.itemId, warehouseId: wh.id, quantity: l.quantity.neg() })),
          { itemId: it.id, warehouseId: wh.id, quantity: qty },
        ],
      });
      return this.load(tx, id);
    });
  }

  private async assertUnique(tx: Tx, code?: string, barcode?: string | null) {
    if (code) {
      const [d] = await tx.select({ id: items.id }).from(items).where(eq(items.code, code));
      if (d) throw new BadRequestException(`Artikulli me kod ${code} ekziston`);
    }
    if (barcode) {
      const [d] = await tx.select({ id: items.id }).from(items).where(eq(items.barcode, barcode));
      if (d) throw new BadRequestException(`Barkodi ${barcode} i përket një artikulli tjetër`);
    }
  }

  private async defaultAccounts(tx: Tx) {
    const rows = await tx.select({ id: accounts.id, code: accounts.code }).from(accounts).where(inArray(accounts.code, ['1300', '4100']));
    const by = new Map(rows.map((r) => [r.code, r.id]));
    if (!by.get('1300') || !by.get('4100')) throw new BadRequestException('Zgjidh llogarinë e stokut dhe të të hyrave');
    return { stock: by.get('1300')!, revenue: by.get('4100')! };
  }

  private async accountId(tx: Tx, code: string) {
    const [a] = await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.code, code));
    if (!a) throw new BadRequestException(`Mungon llogaria ${code} në planin kontabël`);
    return a.id;
  }

  // ---------- Dokumentet ----------

  /** Hyrje, dalje, transferim ose inventarizim me dorë. */
  createDocument(ctx: BusinessContext, input: DocumentInput) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      await this.lock(tx, ctx);
      const wh = await this.warehouse(tx, input.warehouseId);
      let moves: { itemId: string; warehouseId: string; quantity: Decimal; value?: Decimal }[];
      let counterpart: string | null = null;

      if (input.kind === 'receipt' || input.kind === 'issue') {
        const [a] = await tx.select({ id: accounts.id, code: accounts.code, type: accounts.type, isPostable: accounts.isPostable })
          .from(accounts).where(eq(accounts.id, input.counterpartAccountId));
        const control = [...Object.values(CONTROL_ACCOUNTS), CUSTOMS_PAYABLE] as string[];
        if (!a || !a.isPostable || a.code.startsWith('13') || control.includes(a.code)) {
          throw new BadRequestException('Llogaria kundërparti: zgjidh një llogari analitike (jo stoqe, klientë, furnitorë ose TVSH; blerjet me furnitorë bëhen me faturë)');
        }
        counterpart = a.id;
      }
      if(input.kind==='issue'&&input.damage){
        const [expense]=await tx.select().from(accounts).where(eq(accounts.id,input.counterpartAccountId));
        if(expense.type!=='expense'||!expense.isActive)throw new BadRequestException('Zgjidh llogarinë e shpenzimeve për dëmtimin.');
      }
      if (input.kind === 'receipt') {
        moves = input.lines.map((l) => ({
          itemId: l.itemId, warehouseId: wh.id, quantity: new Decimal(l.quantity),
          value: new Decimal(l.quantity).mul(l.unitCost).toDecimalPlaces(2, Decimal.ROUND_HALF_UP),
        }));
      } else if (input.kind === 'issue') {
        moves = input.lines.map((l) => ({ itemId: l.itemId, warehouseId: wh.id, quantity: new Decimal(l.quantity).neg() }));
      } else if (input.kind === 'transfer') {
        const to = await this.warehouse(tx, input.toWarehouseId);
        if (to.id === wh.id) throw new BadRequestException('Zgjidh dy magazina të ndryshme');
        moves = input.lines.flatMap((l) => [
          { itemId: l.itemId, warehouseId: wh.id, quantity: new Decimal(l.quantity).neg() },
          { itemId: l.itemId, warehouseId: to.id, quantity: new Decimal(l.quantity) }, // vlera = sa dalja (më poshtë)
        ]);
      } else {
        moves = [];
        for (const l of input.lines) {
          const book = await this.quantityAt(tx, l.itemId, wh.id, input.date);
          if(l.expected!==undefined&&!book.eq(l.expected))throw new BadRequestException('Gjendja ndryshoi gjatë numërimit. Kontrollo lëvizjet dhe rinumëro artikujt.');
          const diff = new Decimal(l.counted).minus(book);
          if (diff.isZero()) continue;
          moves.push({
            itemId: l.itemId, warehouseId: wh.id, quantity: diff,
            value: diff.gt(0) && l.unitCost !== undefined ? diff.mul(l.unitCost).toDecimalPlaces(2, Decimal.ROUND_HALF_UP) : undefined,
          });
        }
        if (!moves.length) throw new BadRequestException('Sasitë e numëruara përputhen me gjendjen: nuk ka diferenca për t’u regjistruar');
      }
      const id = await this.post(tx, ctx, {
        kind: input.kind, date: input.date, warehouseId: wh.id, toWarehouseId: input.kind === 'transfer' ? input.toWarehouseId : null,
        description: input.description, counterpartAccountId: counterpart, moves,
        projectId: input.kind === 'receipt' || input.kind === 'issue' ? input.projectId : null,
      });
      if(input.kind==='issue'&&input.damage)await tx.execute(sql`insert into stock_damage(business_id,document_id,reason) values(${ctx.businessId},${id},${input.description})`);
      return this.load(tx, id);
    });
  }

  /** Shitja dhe blerja me faturë (thirret brenda transaksionit të lëshimit të faturës). */
  async fromInvoice(tx: Tx, ctx: BusinessContext, invoiceId: string, confirmation?: string) {
    const [inv] = await tx.select().from(invoices).where(eq(invoices.id, invoiceId));
    const source=await tx.select().from(invoiceLines).where(eq(invoiceLines.invoiceId,invoiceId)).orderBy(asc(invoiceLines.lineNo));
    const values=allocatedCosts(source);
    const lines=source.map((l,i)=>({...l,cost:values[i]})).filter(l=>l.itemId);
    if (!lines.length) return null;
    await this.lock(tx, ctx);
    const wh = inv.warehouseId ? await this.warehouse(tx, inv.warehouseId) : await this.defaultWarehouse(tx, ctx);
    const [p] = await tx.select({ name: partners.name }).from(partners).where(eq(partners.id, inv.partnerId));
    const sale = inv.kind === 'sales';
    if (!sale && (await this.recipeIds(tx, lines.map((l) => l.itemId!))).size) throw new BadRequestException('Receta nuk blihet: bliji përbërësit e saj');
    // Kosto e mallit të shitur i ngarkohet projektit kur të gjithë artikujt e faturës janë të një projekti
    const projectIds = [...new Set(lines.map((l) => l.projectId))];
    let moves: MoveIn[] = sale ? await this.expandRecipes(tx, lines.map((l) => ({ itemId: l.itemId!, quantity: new Decimal(l.quantity) })), wh.id) : lines.map((l) => ({
      itemId: l.itemId!, warehouseId: wh.id, quantity: new Decimal(l.quantity),
      // Blerja hyn me koston e faturës: neto, ose me TVSH kur ajo nuk zbritet (biznes pa TVSH ose rresht i pazbritshëm)
      value: l.cost,
    }));
    if (sale && moves.length) {
      const required = new Map<string, Decimal>();
      for (const m of moves) required.set(m.itemId, (required.get(m.itemId) ?? new Decimal(0)).minus(m.quantity));
      // A backdated sale must leave every later day's closing balance nonnegative.
      const ids = sql.join([...required.keys()].map(id => sql`${id}::uuid`), sql`, `);
      const balances = (await tx.execute<{ id: string; name: string; available: string }>(sql`
        with daily as (
          select item_id, greatest(date, ${inv.issueDate}::date) as day, sum(quantity) as q
          from stock_movements where warehouse_id = ${wh.id} and item_id in (${ids})
          group by 1, 2
        ), running as (
          select item_id, day, sum(q) over (partition by item_id order by day) as balance from daily
        )
        select i.id, i.name, case when min(r.day) = ${inv.issueDate}::date then min(r.balance) else 0 end as available
        from items i left join running r on r.item_id = i.id
        where i.id in (${ids}) group by i.id, i.name order by i.id
      `)).rows;
      const remaining = new Map(balances.map(r => [r.id, new Decimal(r.available)]));
      const shortages = balances.filter(r => required.get(r.id)!.gt(r.available)).map(r => ({
        id: r.id, name: r.name, available: new Decimal(r.available).toFixed(3),
        requested: required.get(r.id)!.toFixed(3), missing: required.get(r.id)!.minus(r.available).toFixed(3),
      }));
      if (shortages.length) {
        const [tracked]=(await tx.execute(sql`select 1 from item_tracking where (serial is not null or lot is not null or expiry is not null)
          and item_id in (${sql.join(shortages.map(s=>sql`${s.id}`),sql`,`)}) limit 1`)).rows;
        if(tracked)throw new BadRequestException('Stok i pamjaftueshëm për serinë ose LOT-in e zgjedhur.');
        const token = createHash('sha256').update(JSON.stringify([invoiceId, inv.issueDate, wh.id, lines.map(l => l.id), shortages])).digest('hex');
        if (token !== confirmation) throw new BadRequestException({
          stockConfirmation: token,
          message: shortages.map(s => `Stoku i artikullit "${s.name}" në magazinën "${wh.name}" del në minus më ${inv.issueDate}. Kërkohen ${s.requested}, ka ${s.available}, mungojnë ${s.missing}.`).join('\n'),
        });
        moves = moves.flatMap(m => {
          const available = remaining.get(m.itemId)!;
          const take = Decimal.min(available, m.quantity.neg());
          remaining.set(m.itemId, available.minus(take));
          return take.gt(0) ? [{ ...m, quantity: take.neg() }] : [];
        });
        await this.ledger.audit(tx, ctx, 'stock_shortage', 'invoice', invoiceId, { warehouseId: wh.id, shortages });
      }
    }
    if (!moves.length) return null;
    return this.post(tx, ctx, {
      kind: sale ? 'sale' : 'purchase', date: inv.issueDate, warehouseId: wh.id, invoiceId,
      projectId: sale && projectIds.length === 1 ? projectIds[0] : null,
      description: `Fatura ${sale ? 'e shitjes' : 'e blerjes'} nr. ${inv.number} · ${p.name}`,
      moves,
    });
  }

  /**
   * Vlera me të cilën dalin artikujt sot me koston mesatare (pa postuar), me të njëjtën llogaritje si `post`.
   * Mban bllokimin e stokut deri në fund të transaksionit, kështu postimi pasues jep të njëjtat vlera.
   */
  async outflowValues(tx: Tx, ctx: BusinessContext, moves: { itemId: string; quantity: Decimal }[]) {
    await this.lock(tx, ctx);
    const ids = [...new Set(moves.map((m) => m.itemId))];
    const state = new Map<string, { q: Decimal; v: Decimal }>();
    const names = new Map<string, string>();
    if (ids.length) {
      const rows = await tx.select({ itemId: stockMovements.itemId, q: sql<string>`sum(${stockMovements.quantity})`, v: sql<string>`sum(${stockMovements.value})` })
        .from(stockMovements).where(inArray(stockMovements.itemId, ids)).groupBy(stockMovements.itemId);
      for (const r of rows) state.set(r.itemId, { q: new Decimal(r.q), v: new Decimal(r.v) });
      for (const i of await tx.select({ id: items.id, name: items.name }).from(items).where(inArray(items.id, ids))) names.set(i.id, i.name);
    }
    const costs=await costState(tx,ids);
    return moves.map((m) => {
      const s = state.get(m.itemId) ?? { q: new Decimal(0), v: new Decimal(0) };
      if (s.q.lt(m.quantity)) {
        throw new BadRequestException(`Stoku i pamjaftueshëm për "${names.get(m.itemId)}": gjithsej ${s.q.toFixed(3)}, kthehen ${m.quantity.toFixed(3)}`);
      }
      const v = costs.take(m.itemId,m.quantity) ?? (m.quantity.eq(s.q) ? s.v : s.v.mul(m.quantity).div(s.q).toDecimalPlaces(2, Decimal.ROUND_HALF_UP));
      state.set(m.itemId, { q: s.q.minus(m.quantity), v: s.v.minus(v) });
      return v;
    });
  }

  /**
   * Kthimi i mallit te furnitori me notën e tij të kreditit: artikujt dalin me vlerat e llogaritura më parë
   * (`outflowValues`), pa regjistrim të veçantë: nota e kreditit e kreditoi tashmë llogarinë e stokut sa këto vlera.
   */
  async fromPurchaseCreditNote(tx: Tx, ctx: BusinessContext, creditNoteId: string, values: Map<string, Decimal>) {
    const [n] = await tx.select().from(creditNotes).where(eq(creditNotes.id, creditNoteId));
    const lines = await tx.select().from(creditNoteLines)
      .where(and(eq(creditNoteLines.creditNoteId, creditNoteId), sql`${creditNoteLines.itemId} is not null`)).orderBy(asc(creditNoteLines.lineNo));
    if (!n.returnGoods || !lines.length) return null;
    await this.lock(tx, ctx);
    const wh = await this.warehouse(tx, await this.purchaseReturnWarehouse(tx, ctx, n.invoiceId, n.warehouseId));
    const [inv] = await tx.select({ number: invoices.number }).from(invoices).where(eq(invoices.id, n.invoiceId));
    const [p] = await tx.select({ name: partners.name }).from(partners).where(eq(partners.id, n.partnerId));
    return this.post(tx, ctx, {
      kind: 'purchase_return', date: n.issueDate, warehouseId: wh.id, creditNoteId,
      description: `Nota e kreditit e furnitorit nr. ${n.number} (fatura ${inv.number}) · ${p.name}`,
      moves: lines.map((l) => ({ itemId: l.itemId!, warehouseId: wh.id, quantity: new Decimal(l.quantity).neg(), value: values.get(l.invoiceLineId)!.neg() })),
    });
  }

  /** Magazina nga del malli që i kthehet furnitorit: e zgjedhura, ajo ku hyri me faturën, ose kryesorja. */
  async purchaseReturnWarehouse(tx: Tx, ctx: BusinessContext, invoiceId: string, chosen: string | null) {
    if (chosen) return chosen;
    const [orig] = await tx.select({ warehouseId: stockDocuments.warehouseId }).from(stockDocuments)
      .where(and(eq(stockDocuments.invoiceId, invoiceId), eq(stockDocuments.kind, 'purchase')));
    return orig?.warehouseId ?? (await this.defaultWarehouse(tx, ctx)).id;
  }

  /**
   * Kthimi i mallit me notë krediti: malli hyn me koston me të cilën doli me faturën origjinale
   * (jo me koston mesatare të sotme), kështu kosto e mallrave të shitura ulet saktësisht sa u rrit.
   */
  async fromCreditNote(tx: Tx, ctx: BusinessContext, creditNoteId: string) {
    const [n] = await tx.select().from(creditNotes).where(eq(creditNotes.id, creditNoteId));
    let lines = await tx.select().from(creditNoteLines)
      .where(and(eq(creditNoteLines.creditNoteId, creditNoteId), sql`${creditNoteLines.itemId} is not null`)).orderBy(asc(creditNoteLines.lineNo));
    // Receta (pjata) nuk kthehet në magazinë: përbërësit u konsumuan
    const recipes = await this.recipeIds(tx, lines.map((l) => l.itemId!));
    lines = lines.filter((l) => !recipes.has(l.itemId!));
    if (!n.returnGoods || !lines.length) return null;
    await this.lock(tx, ctx);
    const [orig] = await tx.select({ id: stockDocuments.id, warehouseId: stockDocuments.warehouseId }).from(stockDocuments)
      .where(and(eq(stockDocuments.invoiceId, n.invoiceId), eq(stockDocuments.kind, 'sale')));
    const cost = new Map<string, { q: Decimal; v: Decimal }>();
    if (orig) {
      const rows = await tx.select({ itemId: stockMovements.itemId, q: sql<string>`sum(${stockMovements.quantity})`, v: sql<string>`sum(${stockMovements.value})` })
        .from(stockMovements).where(and(eq(stockMovements.documentId, orig.id), eq(stockMovements.reversal, false),
          sql`${stockMovements.soldItemId} is null`)).groupBy(stockMovements.itemId);
      for (const r of rows) cost.set(r.itemId, { q: new Decimal(r.q).neg(), v: new Decimal(r.v).neg() });
    }
    // A confirmed shortage did not leave inventory and cannot be returned to it.
    const returned = (await tx.execute<{ id: string; q: string }>(sql`
      select m.item_id as id, sum(m.quantity) as q from stock_movements m
      join stock_documents d on d.id = m.document_id
      join credit_notes c on c.id = d.credit_note_id
      where c.invoice_id = ${n.invoiceId} and d.kind = 'sale_return' and d.status = 'posted' and not m.reversal
      group by m.item_id
    `)).rows;
    const used = new Map(returned.map(r => [r.id, new Decimal(r.q)]));
    for (const l of lines) {
      const id = l.itemId!;
      const q = (used.get(id) ?? new Decimal(0)).plus(l.quantity);
      if (q.gt(cost.get(id)?.q ?? 0)) throw new BadRequestException('Kthimi tejkalon sasinë e dalë nga magazina. Për pjesën pa stok përdor notë krediti pa kthim malli.');
      used.set(id, q);
    }
    const whId = n.warehouseId ?? orig?.warehouseId ?? (await this.defaultWarehouse(tx, ctx)).id;
    const wh = await this.warehouse(tx, whId);
    const [inv] = await tx.select({ number: invoices.number }).from(invoices).where(eq(invoices.id, n.invoiceId));
    const [p] = await tx.select({ name: partners.name }).from(partners).where(eq(partners.id, n.partnerId));
    return this.post(tx, ctx, {
      kind: 'sale_return', date: n.issueDate, warehouseId: wh.id, creditNoteId,
      description: `Nota e kreditit nr. ${n.number} (fatura ${inv.number}) · ${p.name}`,
      moves: lines.map((l) => {
        const c = cost.get(l.itemId!);
        const q = new Decimal(l.quantity);
        return {
          itemId: l.itemId!, warehouseId: wh.id, quantity: q,
          value: c && c.q.gt(0) ? c.v.mul(q).div(c.q).toDecimalPlaces(2, Decimal.ROUND_HALF_UP) : undefined,
        };
      }),
    });
  }

  /** Shitja me kupon fiskal nga magazina kryesore. */
  async fromCoupon(tx: Tx, ctx: BusinessContext, couponId: string, couponNo: number, date: string, lines: { itemId?: string | null; quantity: string }[]) {
    const withItems = lines.filter((l) => l.itemId);
    if (!withItems.length) return null;
    await this.lock(tx, ctx);
    const [route]=(await tx.execute<{id:string}>(sql`select coalesce(b.warehouse_id,p.warehouse_id) as id from fiscal_coupons c
      join fiscal_devices d on d.id=c.device_id left join business_branches b on b.number=d.branch_id
      left join pos_warehouses p on p.device_id=d.id where c.id=${couponId} and coalesce(b.warehouse_id,p.warehouse_id) is not null`)).rows;
    const wh = route?await this.warehouse(tx,route.id):await this.defaultWarehouse(tx, ctx);
    if(!route && (await tx.execute(sql`select 1 from business_branches where warehouse_id=${wh.id}`)).rowCount)
      throw new BadRequestException('Magazina kryesore i takon një dege tjetër. Cakto magazinën e këtij POS-i te Inventari');
    const moves = await this.expandRecipes(tx, withItems.map((l) => ({ itemId: l.itemId!, quantity: new Decimal(l.quantity) })), wh.id);
    if (!moves.length) return null;
    return this.post(tx, ctx, { kind: 'pos', date, warehouseId: wh.id, couponId, description: `Kupon fiskal nr. ${couponNo}`, moves });
  }

  /**
   * Kthimi me kupon fiskal: malli hyn në magazinën nga doli shitja, me koston me të cilën doli
   * (jo me koston mesatare të sotme), kështu kosto e mallrave të shitura ulet saktësisht sa u rrit.
   */
  async fromReturnCoupon(tx: Tx, ctx: BusinessContext, couponId: string, couponNo: number, date: string, saleCouponId: string, saleCouponNo: number, lines: { itemId?: string | null; quantity: string }[]) {
    const recipes = await this.recipeIds(tx, lines.filter((l) => l.itemId).map((l) => l.itemId!));
    const withItems = lines.filter((l) => l.itemId && !recipes.has(l.itemId));
    if (!withItems.length) return null;
    await this.lock(tx, ctx);
    const [orig] = await tx.select({ id: stockDocuments.id, warehouseId: stockDocuments.warehouseId }).from(stockDocuments)
      .where(and(eq(stockDocuments.couponId, saleCouponId), eq(stockDocuments.kind, 'pos')));
    const cost = new Map<string, { q: Decimal; v: Decimal }>();
    if (orig) {
      const rows = await tx.select({ itemId: stockMovements.itemId, q: sql<string>`sum(${stockMovements.quantity})`, v: sql<string>`sum(${stockMovements.value})` })
        .from(stockMovements).where(and(eq(stockMovements.documentId, orig.id), eq(stockMovements.reversal, false))).groupBy(stockMovements.itemId);
      for (const r of rows) cost.set(r.itemId, { q: new Decimal(r.q).neg(), v: new Decimal(r.v).neg() });
      // Kthimet e mëparshme të së njëjtës shitje: kthimi i fundit merr vlerën e mbetur (pa mbetje centësh)
      const back = (await tx.execute<{ itemId: string; q: string; v: string }>(sql`
        select m.item_id as "itemId", sum(m.quantity)::text as q, sum(m.value)::text as v
          from stock_movements m join stock_documents d on d.id = m.document_id
         where d.kind = 'pos_return' and d.status = 'posted' and not m.reversal
           and d.coupon_id in (select f.id from fiscal_coupons f where f.reference_id = ${saleCouponId} and f.id <> ${couponId})
         group by m.item_id`)).rows;
      for (const r of back) {
        const c = cost.get(r.itemId);
        if (c) cost.set(r.itemId, { q: c.q.minus(r.q), v: c.v.minus(r.v) });
      }
    }
    const whId = orig?.warehouseId ?? (await this.defaultWarehouse(tx, ctx)).id;
    return this.post(tx, ctx, {
      kind: 'pos_return', date, warehouseId: whId, couponId, description: `Kupon kthimi nr. ${couponNo} (shitja nr. ${saleCouponNo})`,
      moves: withItems.map((l) => {
        const c = cost.get(l.itemId!);
        const q = new Decimal(l.quantity);
        if (!c || !c.q.gt(0)) return { itemId: l.itemId!, warehouseId: whId, quantity: q };
        const v = q.gte(c.q) ? c.v : c.v.mul(q).div(c.q).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        cost.set(l.itemId!, { q: c.q.minus(q), v: c.v.minus(v) });
        return { itemId: l.itemId!, warehouseId: whId, quantity: q, value: v };
      }),
    });
  }

  /**
   * Poston dokumentin: daljet me koston mesatare (vlera e mbetur / sasia e mbetur, sipas rendit të postimit),
   * hyrjet me vlerën e tyre; transferimi hyn me vlerën e daljes. Regjistrimi: dalje → kosto/llogaria kundërparti,
   * hyrje → llogaria kundërparti, sipas llogarisë së stokut të artikullit.
   */
  private async post(tx: Tx, ctx: BusinessContext, d: {
    kind: Kind; date: string; warehouseId: string; toWarehouseId?: string | null; description: string; counterpartAccountId?: string | null;
    invoiceId?: string; couponId?: string; creditNoteId?: string; moves: MoveIn[];
    /** Prodhimi: kosto shtesë që i shtohet produktit (kreditohet te llogaria kundërparti) */
    extraCost?: Decimal;
    /** Projekti: rreshti i kostos (kundërparti ose 5100) i ngarkohet atij */
    projectId?: string | null;
  }) {
    const ids = [...new Set(d.moves.map((m) => m.itemId))];
    const its = await tx.select({ id: items.id, name: items.name, active: items.active, stockAccountId: items.stockAccountId }).from(items).where(inArray(items.id, ids));
    const byId = new Map(its.map((i) => [i.id, i]));
    for (const id of ids) if (!byId.has(id)) throw new BadRequestException('Artikulli nuk u gjet');

    const state = new Map<string, { q: Decimal; v: Decimal }>();
    if (ids.length) {
      const rows = await tx.select({ itemId: stockMovements.itemId, q: sql<string>`sum(${stockMovements.quantity})`, v: sql<string>`sum(${stockMovements.value})` })
        .from(stockMovements).where(inArray(stockMovements.itemId, ids)).groupBy(stockMovements.itemId);
      for (const r of rows) state.set(r.itemId, { q: new Decimal(r.q), v: new Decimal(r.v) });
    }
    const moves: Move[] = [];
    const costs=await costState(tx,ids);
    let lastOut = new Decimal(0);
    let allOut = new Decimal(0);
    for (const m of d.moves) {
      const s = state.get(m.itemId) ?? { q: new Decimal(0), v: new Decimal(0) };
      let value: Decimal;
      const meta=costs.metadata.get(m.itemId);
      if(meta?.serial&&!m.quantity.abs().eq(1))throw new BadRequestException('Numri serik lejon vetëm një njësi.');
      if(meta?.expiry&&meta.expiry<d.date&&m.quantity.lt(0)&&['sale','pos','production'].includes(d.kind))
        throw new BadRequestException('Artikulli ka skaduar: '+byId.get(m.itemId)!.name);
      if (m.quantity.lt(0)) {
        const q = m.quantity.neg();
        if (s.q.lt(q)) {
          throw new BadRequestException(`Stoku i pamjaftueshëm për "${byId.get(m.itemId)!.name}": gjithsej ${s.q.toFixed(3)}, kërkohen ${q.toFixed(3)}`);
        }
        const fifo=d.kind==='transfer'?undefined:costs.take(m.itemId,q);
        value = fifo?fifo.neg():m.value !== undefined ? m.value : (q.eq(s.q) ? s.v : s.v.mul(q).div(s.q).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)).neg();
        lastOut = value;
        allOut = allOut.plus(value);
      } else if (m.value !== undefined) {
        value = m.value;
      } else if (d.kind === 'production') {
        // Produkti hyn me koston e përbërësve që dolën + kosto shtesë
        value = allOut.neg().plus(d.extraCost ?? 0);
      } else if (d.kind === 'transfer') {
        value = lastOut.neg();
      } else if (s.q.gt(0)) {
        value = s.v.mul(m.quantity).div(s.q).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      } else {
        throw new BadRequestException(`"${byId.get(m.itemId)!.name}" nuk ka kosto mesatare (stoku është zero): shëno koston për njësi`);
      }
      if(m.quantity.gt(0)&&d.kind!=='transfer')costs.add(m.itemId,m.quantity,value);
      state.set(m.itemId, { q: s.q.plus(m.quantity), v: s.v.plus(value) });
      moves.push({ itemId: m.itemId, warehouseId: m.warehouseId, quantity: m.quantity, value, soldItemId: m.soldItemId ?? null });
    }

    // Regjistrimi kontabël sipas llogarisë së stokut
    let entryId: string | null = null;
    // Blerja dhe kthimi te furnitori regjistrohen te fatura/nota; transferimi nuk lëviz llogaritë.
    if (d.kind !== 'purchase' && d.kind !== 'purchase_return' && d.kind !== 'transfer') {
      const byStock = new Map<string, Decimal>();
      for (const m of moves) {
        const acc = byId.get(m.itemId)!.stockAccountId;
        byStock.set(acc, (byStock.get(acc) ?? new Decimal(0)).plus(m.value));
      }
      const other = d.kind === 'sale' || d.kind === 'pos' || d.kind === 'sale_return' || d.kind === 'pos_return' ? await this.accountId(tx, COGS) : d.counterpartAccountId ?? null;
      const lines: { accountId: string; debit: string; credit: string; memo?: string; projectId?: string | null }[] = [];
      for (const [acc, v] of byStock) if (!v.isZero()) lines.push({ accountId: acc, debit: v.gt(0) ? v.toFixed(2) : '0', credit: v.lt(0) ? v.neg().toFixed(2) : '0' });
      if (d.kind === 'count') {
        const out = moves.filter((m) => m.value.lt(0)).reduce((s, m) => s.plus(m.value.neg()), new Decimal(0));
        const inn = moves.filter((m) => m.value.gt(0)).reduce((s, m) => s.plus(m.value), new Decimal(0));
        if (!out.isZero()) lines.push({ accountId: await this.accountId(tx, SHORTAGE), debit: out.toFixed(2), credit: '0', memo: 'Mungesë në inventarizim' });
        if (!inn.isZero()) lines.push({ accountId: await this.accountId(tx, SURPLUS), debit: '0', credit: inn.toFixed(2), memo: 'Tepricë në inventarizim' });
      } else {
        const total = moves.reduce((s, m) => s.plus(m.value), new Decimal(0));
        if (!total.isZero()) lines.push({ accountId: other!, debit: total.lt(0) ? total.neg().toFixed(2) : '0', credit: total.gt(0) ? total.toFixed(2) : '0', projectId: d.projectId ?? null });
      }
      if (lines.length >= 2) {
        entryId = await this.ledger.insertEntry(tx, ctx, { date: d.date, description: `${KIND_LABEL[d.kind]} · ${d.description}`, source: 'inventory', post: true, lines });
      }
    }

    const year = d.date.slice(0, 4);
    const [{ next }] = (await tx.execute<{ next: number }>(sql`
      select coalesce(max(substring(number from 9)::int), 0) + 1 as next from stock_documents where number like ${`MG-${year}-%`}`)).rows;
    const number = `MG-${year}-${String(next).padStart(4, '0')}`;
    const [doc] = await tx.insert(stockDocuments).values({
      businessId: ctx.businessId, kind: d.kind, number, date: d.date, warehouseId: d.warehouseId, toWarehouseId: d.toWarehouseId ?? null,
      description: d.description, counterpartAccountId: d.counterpartAccountId ?? null, invoiceId: d.invoiceId ?? null, couponId: d.couponId ?? null,
      creditNoteId: d.creditNoteId ?? null, projectId: d.projectId ?? null, journalEntryId: entryId, createdBy: ctx.userId,
    }).returning({ id: stockDocuments.id });
    await tx.insert(stockMovements).values(moves.map((m) => ({
      businessId: ctx.businessId, documentId: doc.id, itemId: m.itemId, warehouseId: m.warehouseId, date: d.date,
      quantity: m.quantity.toFixed(3), value: m.value.toFixed(2), soldItemId: m.soldItemId ?? null,
    })));
    await costs.save(ctx.businessId,doc.id);
    await verifyTracked(tx,[...costs.metadata.keys()]);
    await this.ledger.audit(tx, ctx, 'create', 'stock_document', doc.id, { number, kind: d.kind });
    return doc.id;
  }

  /** Anulimi me dorë (vetëm dokumentet e magazinës; ato nga fatura/kuponi anulohen bashkë me to). */
  cancelDocument(ctx: BusinessContext, id: string, date?: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [d] = await tx.select().from(stockDocuments).where(eq(stockDocuments.id, id));
      if (!d) throw new NotFoundException('Dokumenti nuk u gjet');
      if (d.invoiceId) throw new BadRequestException('Dokumenti i një fature anulohet duke anuluar faturën');
      if (d.couponId) throw new BadRequestException('Dokumenti i një kuponi anulohet duke anuluar kuponin te Fiskalizimi');
      if (d.creditNoteId) throw new BadRequestException('Dokumenti i një kthimi anulohet duke anuluar notën e kreditit');
      await this.cancelInTx(tx, ctx, id, date);
      return this.load(tx, id);
    });
  }

  async cancelBySource(tx: Tx, ctx: BusinessContext, source: { invoiceId?: string; couponId?: string; creditNoteId?: string }, date: string) {
    const [d] = await tx.select({ id: stockDocuments.id }).from(stockDocuments).where(and(
      source.invoiceId ? eq(stockDocuments.invoiceId, source.invoiceId)
        : source.creditNoteId ? eq(stockDocuments.creditNoteId, source.creditNoteId) : eq(stockDocuments.couponId, source.couponId!),
      eq(stockDocuments.status, 'posted'),
    ));
    if (d) await this.cancelInTx(tx, ctx, d.id, date);
  }

  /**
   * Lëvizjet e kundërta me të njëjtat vlera. Dokumenti që shtoi vlerë në një artikull anulohet vetëm nëse
   * artikulli nuk ka pasur dalje pas tij (përndryshe ato dalje kanë marrë koston e tij).
   */
  private async cancelInTx(tx: Tx, ctx: BusinessContext, id: string, date?: string) {
    await this.lock(tx, ctx);
    const [d] = await tx.select().from(stockDocuments).where(eq(stockDocuments.id, id));
    if (d.status === 'cancelled') throw new BadRequestException('Dokumenti është anuluar tashmë');
    const cancelDate = date ?? d.date;
    if (cancelDate < d.date) throw new BadRequestException('Data e anulimit nuk mund të jetë para datës së dokumentit');
    const moves = await tx.select().from(stockMovements).where(eq(stockMovements.documentId, id)).orderBy(asc(stockMovements.seq));
    const maxSeq = Math.max(...moves.map((m) => m.seq));
    const added = new Map<string, Decimal>();
    for (const m of moves) added.set(m.itemId, (added.get(m.itemId) ?? new Decimal(0)).plus(m.value));
    for (const [itemId, v] of added) {
      if (!v.gt(0)) continue;
      const [later] = await tx.select({ number: stockDocuments.number, name: items.name }).from(stockMovements)
        .innerJoin(stockDocuments, eq(stockDocuments.id, stockMovements.documentId)).innerJoin(items, eq(items.id, stockMovements.itemId))
        .where(and(eq(stockMovements.itemId, itemId), sql`${stockMovements.seq} > ${maxSeq}`, sql`${stockMovements.quantity} < 0`)).limit(1);
      if (later) {
        throw new BadRequestException(`"${later.name}" ka dalje pas këtij dokumenti (${later.number}); anuloji ato së pari ose bëj një dalje/kthim në vend të anulimit`);
      }
    }
    let reversalId: string | null = null;
    if (d.journalEntryId) reversalId = await this.ledger.reverseInTx(tx, ctx, d.journalEntryId, cancelDate, `Anulim i ${d.number}`);
    await tx.update(stockDocuments).set({ status: 'cancelled', cancelDate, reversalEntryId: reversalId }).where(eq(stockDocuments.id, id));
    await tx.insert(stockMovements).values(moves.map((m) => ({
      businessId: ctx.businessId, documentId: id, itemId: m.itemId, warehouseId: m.warehouseId, date: cancelDate,
      quantity: new Decimal(m.quantity).neg().toFixed(3), value: new Decimal(m.value).neg().toFixed(2), reversal: true,
    })));
    await verifyTracked(tx,[...added.keys()]);
    await this.ledger.audit(tx, ctx, 'cancel', 'stock_document', id, { date: cancelDate });
  }

  listDocuments(ctx: BusinessContext, q: z.infer<typeof DocumentQuery>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) =>
      tx.select({
        id: stockDocuments.id, number: stockDocuments.number, kind: stockDocuments.kind, status: stockDocuments.status, date: stockDocuments.date,
        description: stockDocuments.description, warehouseName: warehouses.name, invoiceId: stockDocuments.invoiceId, couponId: stockDocuments.couponId,
        creditNoteId: stockDocuments.creditNoteId,
        toWarehouseName: sql<string | null>`(select w2.name from warehouses w2 where w2.id = ${stockDocuments.toWarehouseId})`,
        value: sql<string>`(select coalesce(sum(abs(m.value)), 0)::numeric(18,2)::text from stock_movements m
          where m.document_id = ${stockDocuments.id} and not m.reversal and (${stockDocuments.kind} <> 'transfer' or m.quantity < 0) and (${stockDocuments.kind} <> 'production' or m.quantity > 0))`,
        lines: sql<number>`(select count(distinct m.item_id)::int from stock_movements m where m.document_id = ${stockDocuments.id})`,
      }).from(stockDocuments).innerJoin(warehouses, eq(warehouses.id, stockDocuments.warehouseId))
        .where(and(q.from ? gte(stockDocuments.date, q.from) : undefined, q.to ? lte(stockDocuments.date, q.to) : undefined, q.kind ? eq(stockDocuments.kind, q.kind) : undefined))
        .orderBy(desc(stockDocuments.date), desc(stockDocuments.number)).limit(500));
  }

  getDocument(ctx: BusinessContext, id: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.load(tx, id));
  }

  private async load(tx: Tx, id: string) {
    const [d] = await tx.select().from(stockDocuments).where(eq(stockDocuments.id, id));
    if (!d) throw new NotFoundException('Dokumenti nuk u gjet');
    const whs = await tx.select({ id: warehouses.id, name: warehouses.name }).from(warehouses);
    const wn = new Map(whs.map((w) => [w.id, w.name]));
    const moves = await tx.select({
      itemId: stockMovements.itemId, code: items.code, name: items.name, unit: items.unit, warehouseId: stockMovements.warehouseId,
      quantity: stockMovements.quantity, value: stockMovements.value, reversal: stockMovements.reversal, date: stockMovements.date,
    }).from(stockMovements).innerJoin(items, eq(items.id, stockMovements.itemId))
      .where(eq(stockMovements.documentId, id)).orderBy(asc(stockMovements.seq));
    const [counterpart] = d.counterpartAccountId
      ? await tx.select({ code: accounts.code, name: accounts.name }).from(accounts).where(eq(accounts.id, d.counterpartAccountId)) : [null];
    return {
      ...d, kindLabel: KIND_LABEL[d.kind], warehouseName: wn.get(d.warehouseId), toWarehouseName: d.toWarehouseId ? wn.get(d.toWarehouseId) : null,
      counterpart,
      lines: moves.map((m) => ({
        ...m, warehouseName: wn.get(m.warehouseId),
        unitCost: new Decimal(m.value).div(m.quantity).toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4),
      })),
    };
  }

  // ---------- Raportet ----------

  /** Kartela e artikullit: lëvizjet me gjendjen pas secilës (sasi dhe vlerë), në të gjitha magazinat ose në një. */
  itemCard(ctx: BusinessContext, itemId: string, from: string, to: string, warehouseId?: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [it] = await tx.select().from(items).where(eq(items.id, itemId));
      if (!it) throw new NotFoundException('Artikulli nuk u gjet');
      const wh = warehouseId ? eq(stockMovements.warehouseId, warehouseId) : undefined;
      const [open] = await tx.select({ q: sql<string>`coalesce(sum(${stockMovements.quantity}), 0)`, v: sql<string>`coalesce(sum(${stockMovements.value}), 0)` })
        .from(stockMovements).where(and(eq(stockMovements.itemId, itemId), sql`${stockMovements.date} < ${from}`, wh));
      const rows = await tx.select({
        seq: stockMovements.seq, date: stockMovements.date, quantity: stockMovements.quantity, value: stockMovements.value, reversal: stockMovements.reversal,
        documentId: stockDocuments.id, number: stockDocuments.number, kind: stockDocuments.kind, description: stockDocuments.description,
        invoiceId: stockDocuments.invoiceId, warehouseName: warehouses.name,
      }).from(stockMovements).innerJoin(stockDocuments, eq(stockDocuments.id, stockMovements.documentId))
        .innerJoin(warehouses, eq(warehouses.id, stockMovements.warehouseId))
        .where(and(eq(stockMovements.itemId, itemId), gte(stockMovements.date, from), lte(stockMovements.date, to), wh))
        .orderBy(asc(stockMovements.date), asc(stockMovements.seq));
      let q = new Decimal(open.q);
      let v = new Decimal(open.v);
      const lines = rows.map((r) => {
        q = q.plus(r.quantity);
        v = v.plus(r.value);
        return { ...r, kindLabel: KIND_LABEL[r.kind], balanceQuantity: q.toFixed(3), balanceValue: v.toFixed(2) };
      });
      return {
        item: { id: it.id, code: it.code, name: it.name, unit: it.unit }, from, to,
        opening: { quantity: new Decimal(open.q).toFixed(3), value: new Decimal(open.v).toFixed(2) },
        closing: { quantity: q.toFixed(3), value: v.toFixed(2) }, lines,
      };
    });
  }

  /** Gjendja e stokut në një datë, me vlerën; dhe krahasimi me llogaritë 13xx në librin kryesor. */
  valuation(ctx: BusinessContext, date: string, warehouseId?: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const rows = (await tx.execute<{ id: string; code: string; name: string; unit: string; quantity: string; value: string; stockAccountCode: string }>(sql`
        select i.id, i.code, i.name, i.unit, a.code as "stockAccountCode",
               sum(m.quantity)::numeric(18,3)::text as quantity, sum(m.value)::numeric(18,2)::text as value
          from stock_movements m join items i on i.id = m.item_id join accounts a on a.id = i.stock_account_id
         where m.date <= ${date}::date and (${warehouseId ?? null}::uuid is null or m.warehouse_id = ${warehouseId ?? null}::uuid)
         group by i.id, i.code, i.name, i.unit, a.code
        having sum(m.quantity) <> 0 or sum(m.value) <> 0
         order by i.code`)).rows;
      const check = (await tx.execute<{ code: string; name: string; ledger: string; stock: string }>(sql`
        select a.code, a.name,
               coalesce((select sum(l.debit - l.credit) from journal_lines l join journal_entries e on e.id = l.entry_id
                          where l.account_id = a.id and e.status = 'posted' and e.date <= ${date}::date), 0)::numeric(18,2)::text as ledger,
               coalesce((select sum(m.value) from stock_movements m join items i on i.id = m.item_id
                          where i.stock_account_id = a.id and m.date <= ${date}::date), 0)::numeric(18,2)::text as stock
          from accounts a
         where a.code like '13%' and a.is_postable
           and (exists (select 1 from items i where i.stock_account_id = a.id)
                or exists (select 1 from journal_lines l where l.account_id = a.id))
         order by a.code`)).rows;
      const total = rows.reduce((s, r) => s.plus(r.value), new Decimal(0));
      return {
        date, warehouseId: warehouseId ?? null, rows: rows.map((r) => ({ ...r, avgCost: Number(r.quantity) ? new Decimal(r.value).div(r.quantity).toFixed(4) : null })),
        total: total.toFixed(2),
        ledgerCheck: warehouseId ? null : { ok: check.every((c) => c.ledger === c.stock), accounts: check },
      };
    });
  }

  // ---------- Ndihmëse ----------

  /** Një postim magazine njëherësh për biznes: kosto mesatare llogaritet mbi gjendjen e fundit. */
  private lock(tx: Tx, ctx: BusinessContext) {
    return tx.execute(sql`select pg_advisory_xact_lock(hashtext('stock:' || ${ctx.businessId}))`);
  }

  private async warehouse(tx: Tx, id: string) {
    const [w] = await tx.select().from(warehouses).where(eq(warehouses.id, id));
    if (!w) throw new BadRequestException('Magazina nuk u gjet');
    if (!w.active) throw new BadRequestException(`Magazina "${w.name}" është çaktivizuar`);
    return w;
  }

  private async quantityAt(tx: Tx, itemId: string, warehouseId: string, date: string) {
    const [r] = await tx.select({ q: sql<string>`coalesce(sum(${stockMovements.quantity}), 0)` }).from(stockMovements)
      .where(and(eq(stockMovements.itemId, itemId), eq(stockMovements.warehouseId, warehouseId), lte(stockMovements.date, date)));
    return new Decimal(r.q);
  }
}
