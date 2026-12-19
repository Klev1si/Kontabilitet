import { BadRequestException, Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { and, desc, eq, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { AssetsService } from '../assets/assets.service';
import type { BusinessContext } from '../businesses/business-access';
import {
  ADJUSTMENT_KEYS, ADJUSTMENT_KINDS, adjustmentKind, annualProfitTax, annualReturnDue, GROSS_REGIME_LIMIT, grossQuarterTax, INCOME_TAX_EXPENSE,
  INCOME_TAX_PAYABLE, LOSS_CARRY_YEARS, PREPAYMENT_ACCOUNT, quarterRange, regimeInfo, REPRESENTATION_LIMIT_PCT,
} from '../common/income-tax';
import { DbService, type Tx } from '../db/db.service';
import { incomeTaxReturns } from '../db/schema';
import { kosovoDate } from '../fiscal/fiscal.service';
import { LedgerService } from '../ledger/ledger.service';
import { PrepaymentsService, quarterLabel } from '../prepayments/prepayments.service';

const money = z.union([z.string(), z.number()]).transform((v) => String(v).trim().replace(',', '.'))
  .refine((v) => /^\d{1,12}(\.\d{1,2})?$/.test(v), 'Shuma duhet të jetë numër pozitiv me deri në 2 decimale')
  .transform((v) => new Decimal(v).toFixed(2));

export const DraftSchema = z.object({
  adjustments: z.array(z.object({
    kind: z.enum(ADJUSTMENT_KEYS, 'Lloj i panjohur rregullimi'),
    description: z.string().trim().max(300).default(''),
    amount: money,
  })).max(50).default([]),
  priorLosses: z.array(z.object({ year: z.number().int().min(2000).max(2100), amount: money })).max(10).default([]),
}).refine((d) => new Set(d.priorLosses.map((l) => l.year)).size === d.priorLosses.length, 'Një humbje për vit');
export type DraftInput = z.infer<typeof DraftSchema>;

const round = (d: Decimal) => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
const d2 = (d: Decimal.Value) => new Decimal(d).toFixed(2);

type Adjustment = { kind: string; description: string; amount: string };
type Loss = { year: number; amount: string };

/**
 * Deklarata vjetore e tatimit në të ardhura (afati 31 mars): fitimi në libër ± rregullimet − humbjet e bartura
 * = fitimi i tatueshëm → tatimi; minus këstet tremujore = për pagesë ose tepricë.
 * Me dorëzimin: Dt 5800 tatimi / Kr 1510 këstet (deri te tatimi) / Kr 2400 pjesa e mbetur, më 31.12.
 */
@Injectable()
export class AnnualReturnService {
  constructor(
    private readonly dbs: DbService,
    private readonly ledger: LedgerService,
    private readonly prepayments: PrepaymentsService,
    private readonly assets: AssetsService,
  ) {}

  get(ctx: BusinessContext, year: number, today = kosovoDate(new Date())) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.view(tx, year, today));
  }

  saveDraft(ctx: BusinessContext, year: number, input: DraftInput) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const current = await this.current(tx, year);
      if (current?.status === 'filed') throw new BadRequestException(`Deklarata për ${year} është dorëzuar; anuloje për ta ndryshuar`);
      const values = { adjustments: input.adjustments, priorLosses: input.priorLosses, updatedAt: new Date() };
      if (current) await tx.update(incomeTaxReturns).set(values).where(eq(incomeTaxReturns.id, current.id));
      else await tx.insert(incomeTaxReturns).values({ businessId: ctx.businessId, year, createdBy: ctx.userId, ...values });
      await this.ledger.audit(tx, ctx, 'update', 'income_tax_return', current?.id, { year, ...input });
      return this.view(tx, year, kosovoDate(new Date()));
    });
  }

  file(ctx: BusinessContext, year: number, today = kosovoDate(new Date())) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      if (today <= `${year}-12-31`) throw new BadRequestException(`Viti ${year} nuk ka mbaruar; deklarata dorëzohet pas 31.12.${year}`);
      let current = await this.current(tx, year);
      if (current?.status === 'filed') throw new BadRequestException(`Deklarata për ${year} është dorëzuar tashmë`);
      const c = await this.compute(tx, year, (current?.adjustments ?? []) as Adjustment[], (current?.priorLosses ?? []) as Loss[]);
      if (c.basis === 'none') throw new BadRequestException(`Biznesi është i liruar nga tatimi në të ardhura për ${year}`);
      const [closedYear] = (await tx.execute<{ c: number }>(sql`select count(*)::int as c from fiscal_years where year = ${year}`)).rows;
      if (closedYear.c > 0) throw new BadRequestException(`Viti ${year} është mbyllur; rihape te Periudhat që tatimi të regjistrohet më 31.12.${year}`);
      if (await this.prepayments.monthClosed(tx, year, 12)) {
        throw new BadRequestException(`Muaji 12/${year} është mbyllur; rihape te Periudhat që tatimi të regjistrohet më 31.12.${year}`);
      }

      const tax = new Decimal(c.tax);
      const prepaid = new Decimal(c.prepayments);
      let journalEntryId: string | null = null;
      if (tax.gt(0)) {
        const acc = await this.prepayments.accountIds(tx, [INCOME_TAX_EXPENSE, PREPAYMENT_ACCOUNT, INCOME_TAX_PAYABLE]);
        const fromPrepaid = Decimal.min(tax, prepaid);
        const rest = tax.minus(fromPrepaid);
        journalEntryId = await this.ledger.insertEntry(tx, ctx, {
          date: `${year}-12-31`, description: `Tatimi në të ardhura për vitin ${year} (deklarata vjetore)`, source: 'income_tax', post: true,
          lines: [
            { accountId: acc[INCOME_TAX_EXPENSE], debit: d2(tax), credit: '0', memo: 'Tatimi i vitit' },
            { accountId: acc[PREPAYMENT_ACCOUNT], debit: '0', credit: d2(fromPrepaid), memo: 'Këstet tremujore' },
            { accountId: acc[INCOME_TAX_PAYABLE], debit: '0', credit: d2(rest), memo: 'Për t’i paguar ATK-së' },
          ].filter((l) => !new Decimal(l.debit).isZero() || !new Decimal(l.credit).isZero()),
        });
      }
      if (!current) {
        [current] = await tx.insert(incomeTaxReturns).values({ businessId: ctx.businessId, year, createdBy: ctx.userId }).returning();
      }
      await tx.update(incomeTaxReturns).set({
        status: 'filed', regime: c.regime, revenue: c.revenue, expenses: c.expenses, profit: c.profit, adjustmentsTotal: c.adjustmentsTotal,
        taxableBeforeLosses: c.taxableBeforeLosses, lossesUsed: c.lossesUsed, taxable: c.taxable, tax: c.tax, prepayments: c.prepayments,
        payable: c.payable, snapshot: c, journalEntryId, filedBy: ctx.userId, filedAt: new Date(), updatedAt: new Date(),
      }).where(eq(incomeTaxReturns.id, current.id));
      await this.ledger.audit(tx, ctx, 'file', 'income_tax_return', current.id, { year, tax: c.tax, payable: c.payable });
      return this.view(tx, year, today);
    });
  }

  /** Anulimi: storno (më 31.12 kur dhjetori është i hapur, përndryshe sot) dhe një draft i ri me të njëjtat rregullime. */
  cancel(ctx: BusinessContext, year: number, date?: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const current = await this.current(tx, year);
      if (current?.status !== 'filed') throw new BadRequestException(`Nuk ka deklaratë të dorëzuar për ${year}`);
      const later = await tx.select({ year: incomeTaxReturns.year }).from(incomeTaxReturns)
        .where(and(eq(incomeTaxReturns.status, 'filed'), sql`${incomeTaxReturns.year} > ${year}`));
      let on = date;
      if (!on && current.journalEntryId) {
        const [closedYear] = (await tx.execute<{ c: number }>(sql`select count(*)::int as c from fiscal_years where year = ${year}`)).rows;
        on = closedYear.c > 0 || (await this.prepayments.monthClosed(tx, year, 12)) ? kosovoDate(new Date()) : `${year}-12-31`;
      }
      const reversalEntryId = current.journalEntryId
        ? await this.ledger.reverseInTx(tx, ctx, current.journalEntryId, on, `Anulim i deklaratës vjetore të tatimit për ${year}`)
        : null;
      await tx.update(incomeTaxReturns).set({ status: 'cancelled', reversalEntryId }).where(eq(incomeTaxReturns.id, current.id));
      await tx.insert(incomeTaxReturns).values({
        businessId: ctx.businessId, year, adjustments: current.adjustments, priorLosses: current.priorLosses, createdBy: ctx.userId,
      });
      await this.ledger.audit(tx, ctx, 'cancel', 'income_tax_return', current.id, { year, date: on ?? null });
      const view = await this.view(tx, year, kosovoDate(new Date()));
      // Deklaratat e viteve pasuese mund të kenë përdorur humbjet e këtij viti
      return { ...view, laterFiled: later.map((l) => l.year) };
    });
  }

  // ---------- Llogaritja ----------

  private current(tx: Tx, year: number) {
    return tx.select().from(incomeTaxReturns)
      .where(and(eq(incomeTaxReturns.year, year), ne(incomeTaxReturns.status, 'cancelled')))
      .then((r) => r[0]);
  }

  private async view(tx: Tx, year: number, today: string) {
    const current = await this.current(tx, year);
    const history = await tx.select({
      id: incomeTaxReturns.id, tax: incomeTaxReturns.tax, payable: incomeTaxReturns.payable, filedAt: incomeTaxReturns.filedAt, cancelledAt: incomeTaxReturns.cancelledAt,
    }).from(incomeTaxReturns).where(and(eq(incomeTaxReturns.year, year), eq(incomeTaxReturns.status, 'cancelled'))).orderBy(desc(incomeTaxReturns.cancelledAt));
    const adjustments = (current?.adjustments ?? []) as Adjustment[];
    const priorLosses = (current?.priorLosses ?? []) as Loss[];
    const computed = current?.status === 'filed' ? current.snapshot as Awaited<ReturnType<AnnualReturnService['compute']>> : await this.compute(tx, year, adjustments, priorLosses);

    const warnings: string[] = [];
    if (current?.status !== 'filed' && computed.basis !== 'none') {
      if (today <= `${year}-12-31`) warnings.push(`Viti ${year} nuk ka mbaruar: shifrat janë parashikim deri më ${today.split('-').reverse().join('.')}.`);
      const missing = computed.quarters.filter((q) => !q.declared && today > q.to).map((q) => q.label);
      if (missing.length) warnings.push(`Këste të padeklaruara: ${missing.join(', ')}. Deklaroji te Parapagimet tremujore ose dorëzo deklaratën pa to.`);
      const [drafts] = (await tx.execute<{ c: number }>(sql`
        select count(*)::int as c from journal_entries where status = 'draft' and date between ${`${year}-01-01`} and ${`${year}-12-31`}`)).rows;
      if (drafts.c > 0) warnings.push(`${drafts.c} regjistrime draft në ${year}: posto ose fshiji, që fitimi të jetë i plotë.`);
      if (computed.basis === 'gross' && new Decimal(computed.revenue).gt(GROSS_REGIME_LIMIT)) {
        warnings.push(`Të hyrat (${computed.revenue}) kalojnë ${GROSS_REGIME_LIMIT} €: regjimi sipas qarkullimit nuk vlen; kontrollo regjimin e vitit.`);
      }
    }
    return {
      year, due: annualReturnDue(year), today,
      status: current?.status ?? 'none' as const,
      id: current?.id ?? null, filedAt: current?.filedAt ?? null, journalEntryId: current?.journalEntryId ?? null,
      adjustments, priorLosses,
      computed, warnings, history,
      adjustmentKinds: ADJUSTMENT_KINDS, lossCarryYears: LOSS_CARRY_YEARS, representationLimitPct: REPRESENTATION_LIMIT_PCT,
      canFile: current?.status !== 'filed' && computed.basis !== 'none' && today > `${year}-12-31`,
    };
  }

  async compute(tx: Tx, year: number, adjustments: Adjustment[], priorLosses: Loss[]) {
    const settings = await this.prepayments.settings(tx, year);
    const info = regimeInfo(settings.regime)!;
    const from = `${year}-01-01`;
    const to = `${year}-12-31`;
    const revenue = await this.prepayments.revenue(tx, from, to);
    const profit = await this.prepayments.profit(tx, from, to);
    const declared = (await tx.execute<{ quarter: number; amount: string }>(sql`
      select quarter, amount::text from tax_prepayments where year = ${year} and status = 'posted' order by quarter`)).rows;
    const prepayments = declared.reduce((s, p) => s.plus(p.amount), new Decimal(0));
    const quarters = [];
    for (const q of [1, 2, 3, 4]) {
      const r = quarterRange(year, q);
      const qRevenue = await this.prepayments.revenue(tx, r.from, r.to);
      quarters.push({
        quarter: q, label: quarterLabel(year, q), from: r.from, to: r.to, revenue: d2(qRevenue),
        grossTax: info.basis === 'gross' ? d2(grossQuarterTax(settings.regime, qRevenue)) : null,
        declared: declared.find((p) => p.quarter === q)?.amount ?? null,
      });
    }

    const lines: { kind: string; label: string; description: string; amount: string; effect: string; auto: boolean }[] = [];
    let tbl: Decimal;
    let tax: Decimal;
    let losses = { available: [] as Loss[], used: '0.00', carried: '0.00' };
    if (info.basis === 'profit') {
      for (const a of adjustments) {
        const k = adjustmentKind(a.kind);
        if (!k) continue;
        const amount = new Decimal(a.amount);
        const effect = a.kind === 'representation'
          ? Decimal.max(amount.minus(round(Decimal.max(revenue, 0).mul(REPRESENTATION_LIMIT_PCT).div(100))), 0)
          : amount.mul(k.sign);
        lines.push({ kind: a.kind, label: k.label, description: a.description, amount: d2(amount), effect: d2(effect), auto: false });
      }
      // Amortizimi: shtohet ai kontabël, zbritet ai tatimor
      const dep = await this.assets.taxReportTx(tx, year);
      const depDiff = new Decimal(dep.totals.book).minus(dep.totals.tax);
      if (!depDiff.isZero()) {
        lines.push({
          kind: 'depreciation', label: 'Amortizimi kontabël − amortizimi tatimor', description: `Kontabël ${dep.totals.book}, tatimor ${dep.totals.tax}`,
          amount: dep.totals.book, effect: d2(depDiff), auto: true,
        });
      }
      const adjTotal = lines.reduce((s, l) => s.plus(l.effect), new Decimal(0));
      tbl = profit.plus(adjTotal);
      const available = await this.availableLosses(tx, year, priorLosses);
      const availableTotal = available.reduce((s, l) => s.plus(l.amount), new Decimal(0));
      const used = tbl.gt(0) ? Decimal.min(availableTotal, tbl) : new Decimal(0);
      losses = { available, used: d2(used), carried: d2(tbl.lt(0) ? tbl.neg() : 0) };
      const taxable = Decimal.max(tbl.minus(used), 0);
      tax = annualProfitTax(settings.regime, taxable, year);
      return this.result({ year, settings, info, revenue, profit, adjTotal, tbl, used, taxable, tax, prepayments, quarters, lines, losses });
    }
    if (info.basis === 'gross') {
      tax = quarters.reduce((s, q) => s.plus(q.grossTax!), new Decimal(0));
      tbl = Decimal.max(revenue, 0);
      return this.result({ year, settings, info, revenue, profit, adjTotal: new Decimal(0), tbl, used: new Decimal(0), taxable: tbl, tax, prepayments, quarters, lines, losses });
    }
    return this.result({ year, settings, info, revenue, profit, adjTotal: new Decimal(0), tbl: new Decimal(0), used: new Decimal(0), taxable: new Decimal(0), tax: new Decimal(0), prepayments, quarters, lines, losses });
  }

  private result(r: {
    year: number; settings: { regime: string }; info: NonNullable<ReturnType<typeof regimeInfo>>; revenue: Decimal; profit: Decimal; adjTotal: Decimal;
    tbl: Decimal; used: Decimal; taxable: Decimal; tax: Decimal; prepayments: Decimal;
    quarters: { quarter: number; label: string; from: string; to: string; revenue: string; grossTax: string | null; declared: string | null }[];
    lines: { kind: string; label: string; description: string; amount: string; effect: string; auto: boolean }[];
    losses: { available: Loss[]; used: string; carried: string };
  }) {
    return {
      regime: r.settings.regime, regimeLabel: r.info.label, basis: r.info.basis, rate: r.info.rate ?? null,
      revenue: d2(r.revenue), expenses: d2(r.revenue.minus(r.profit)), profit: d2(r.profit),
      adjustments: r.lines, adjustmentsTotal: d2(r.adjTotal),
      taxableBeforeLosses: d2(r.tbl), losses: r.losses, lossesUsed: d2(r.used), taxable: d2(r.taxable),
      tax: d2(r.tax), prepayments: d2(r.prepayments), payable: d2(r.tax.minus(r.prepayments)),
      quarters: r.quarters,
    };
  }

  /**
   * Humbjet që mund të përdoren në vitin `year`: nga deklaratat e dorëzuara me fitim të tatueshëm negativ dhe nga humbjet
   * e shënuara me dorë (vitet para aplikacionit), jo më të vjetra se 4 vjet; të përdorurat zbriten sipas radhës (më e vjetra e para).
   */
  private async availableLosses(tx: Tx, year: number, priorLosses: Loss[]) {
    const first = year - LOSS_CARRY_YEARS * 2;
    const filed = (await tx.execute<{ year: number; tbl: string; used: string }>(sql`
      select year, taxable_before_losses::text as tbl, losses_used::text as used
        from income_tax_returns where status = 'filed' and year between ${first} and ${year - 1} order by year`)).rows;
    const byYear = new Map(filed.map((f) => [f.year, f]));
    const pool: { year: number; left: Decimal }[] = [];
    for (let y = first; y < year; y++) {
      const f = byYear.get(y);
      if (f) {
        // Përdorimi i atij viti: nga humbjet jo më të vjetra se 4 vjet, sipas radhës
        let use = new Decimal(f.used);
        for (const p of pool) {
          if (use.lte(0)) break;
          if (p.year < y - LOSS_CARRY_YEARS || p.left.lte(0)) continue;
          const take = Decimal.min(p.left, use);
          p.left = p.left.minus(take);
          use = use.minus(take);
        }
        if (new Decimal(f.tbl).lt(0)) pool.push({ year: y, left: new Decimal(f.tbl).neg() });
      } else {
        const manual = priorLosses.find((l) => l.year === y);
        if (manual) pool.push({ year: y, left: new Decimal(manual.amount) });
      }
    }
    return pool.filter((p) => p.year >= year - LOSS_CARRY_YEARS && p.left.gt(0)).map((p) => ({ year: p.year, amount: d2(p.left) }));
  }
}
