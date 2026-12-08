import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import {
  annualProfitTax, annualReturnDue, INCOME_TAX_EXPENSE, GROSS_REGIME_LIMIT, grossQuarterTax, INCOME_TAX_PAYABLE, INCOME_TAX_REGIME_KEYS, INCOME_TAX_REGIMES,
  type IncomeTaxRegime, PREPAYMENT_ACCOUNT, prepaymentDue, type PrepaymentMethod, PRIOR_YEAR_FACTOR, quarterRange, regimeInfo,
} from '../common/income-tax';
import { DbService, type Tx } from '../db/db.service';
import { accounts, businesses, incomeTaxYears, taxPrepayments } from '../db/schema';
import { kosovoDate } from '../fiscal/fiscal.service';
import { LedgerService } from '../ledger/ledger.service';

const money = z.union([z.string(), z.number()]).transform((v) => String(v).trim().replace(',', '.'))
  .refine((v) => /^\d{1,12}(\.\d{1,2})?$/.test(v), 'Shuma duhet të jetë numër me deri në 2 decimale');

export const SettingsSchema = z.object({
  regime: z.enum(INCOME_TAX_REGIME_KEYS),
  method: z.enum(['prior_year', 'actual']).default('actual'),
  priorYearTax: money.nullish().transform((v) => v ?? null),
});
export const DeclareSchema = z.object({
  /** Kur mungon, deklarohet shuma e llogaritur */
  amount: money.optional(),
  note: z.string().trim().max(500).nullish().transform((v) => v || null),
});

/** Regjistrimet e postuara pa mbylljen e vitit (dhe stornon e saj). */
const NOT_CLOSING = sql`coalesce((select o.source from journal_entries o where o.id = e.reversal_of), e.source) <> 'closing'`;
const round = (d: Decimal) => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
const QUARTER_NAMES = ['I', 'II', 'III', 'IV'];
const dmy = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
export const quarterLabel = (year: number, q: number) => `Tremujori ${QUARTER_NAMES[q - 1]} ${year}`;

type Settings = { regime: IncomeTaxRegime; method: PrepaymentMethod; priorYearTax: string | null; saved: boolean };

/**
 * Parapagimet tremujore të tatimit në të ardhura: llogaritja e këstit sipas regjimit të vitit,
 * deklarimi (Dt 1510 / Kr 2400 në fund të tremujorit), anulimi me storno dhe pasqyra e vitit.
 */
@Injectable()
export class PrepaymentsService {
  constructor(
    private readonly dbs: DbService,
    private readonly ledger: LedgerService,
  ) {}

  regimes() {
    return INCOME_TAX_REGIMES;
  }

  year(ctx: BusinessContext, year: number, today = kosovoDate(new Date())) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.overview(tx, year, today));
  }

  saveSettings(ctx: BusinessContext, year: number, input: z.infer<typeof SettingsSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const values = { regime: input.regime, method: input.method, priorYearTax: input.priorYearTax, updatedBy: ctx.userId, updatedAt: new Date() };
      await tx.insert(incomeTaxYears).values({ businessId: ctx.businessId, year, ...values })
        .onConflictDoUpdate({ target: [incomeTaxYears.businessId, incomeTaxYears.year], set: values });
      await this.ledger.audit(tx, ctx, 'update', 'income_tax_year', undefined, { year, ...input });
      return this.overview(tx, year, kosovoDate(new Date()));
    });
  }

  declare(ctx: BusinessContext, year: number, quarter: number, input: z.infer<typeof DeclareSchema>, today = kosovoDate(new Date())) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const settings = await this.settings(tx, year);
      if (regimeInfo(settings.regime)?.basis === 'none') throw new BadRequestException('Biznesi është i liruar nga tatimi në të ardhura për këtë vit');
      const { to } = quarterRange(year, quarter);
      if (today < to) throw new BadRequestException(`${quarterLabel(year, quarter)} nuk ka mbaruar; kësti deklarohet pas ${dmy(to)}`);
      const posted = await tx.select({ quarter: taxPrepayments.quarter }).from(taxPrepayments)
        .where(and(eq(taxPrepayments.year, year), eq(taxPrepayments.status, 'posted')));
      if (posted.some((p) => p.quarter === quarter)) throw new BadRequestException(`${quarterLabel(year, quarter)} është deklaruar tashmë; anuloje për ta deklaruar përsëri`);
      const missing = [1, 2, 3, 4].filter((q) => q < quarter && !posted.some((p) => p.quarter === q));
      if (missing.length) throw new BadRequestException(`Deklaro më parë ${missing.map((q) => quarterLabel(year, q)).join(', ')}`);

      const s = await this.suggestion(tx, year, quarter, settings);
      const amount = input.amount ?? s.amount;
      if (new Decimal(amount).gt(0) && await this.monthClosed(tx, year, quarter * 3)) {
        throw new BadRequestException(`Muaji ${String(quarter * 3).padStart(2, '0')}/${year} është mbyllur; rihape te Periudhat për ta regjistruar kështin në fund të tremujorit`);
      }
      let journalEntryId: string | null = null;
      if (new Decimal(amount).gt(0)) {
        const acc = await this.accountIds(tx);
        journalEntryId = await this.ledger.insertEntry(tx, ctx, {
          date: to, description: `Kësti i tatimit në të ardhura · ${quarterLabel(year, quarter)}`, source: 'tax_prepayment', post: true,
          lines: [
            { accountId: acc[PREPAYMENT_ACCOUNT], debit: amount, credit: '0', memo: 'Parapagimi i tatimit' },
            { accountId: acc[INCOME_TAX_PAYABLE], debit: '0', credit: amount, memo: 'Detyrimi ndaj ATK-së' },
          ],
        });
      }
      const [row] = await tx.insert(taxPrepayments).values({
        businessId: ctx.businessId, year, quarter, regime: settings.regime, method: regimeInfo(settings.regime)?.basis === 'profit' ? settings.method : null,
        base: s.base, computed: s.amount, amount, due: prepaymentDue(year, quarter), note: input.note, journalEntryId, createdBy: ctx.userId,
      }).returning();
      await this.ledger.audit(tx, ctx, 'create', 'tax_prepayment', row.id, { year, quarter, amount, computed: s.amount });
      return row;
    });
  }

  /** Anulimi: storno e regjistrimit (në datën e tij, ose në datën e dhënë nëse tremujori është mbyllur). */
  cancel(ctx: BusinessContext, id: string, date?: string) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [p] = await tx.select().from(taxPrepayments).where(eq(taxPrepayments.id, id));
      if (!p) throw new NotFoundException('Kësti nuk u gjet');
      if (p.status === 'cancelled') throw new BadRequestException('Kësti është anuluar tashmë');
      const later = await tx.select({ quarter: taxPrepayments.quarter }).from(taxPrepayments)
        .where(and(eq(taxPrepayments.year, p.year), eq(taxPrepayments.status, 'posted'), sql`${taxPrepayments.quarter} > ${p.quarter}`));
      if (later.length) throw new BadRequestException(`Anulo më parë ${later.map((l) => quarterLabel(p.year, l.quarter)).join(', ')}`);
      // Storno në datën e regjistrimit; kur muaji i tij është mbyllur, në datën e sotme (ose në datën e dhënë)
      let on = date;
      if (!on && p.journalEntryId) {
        const { to } = quarterRange(p.year, p.quarter);
        on = (await this.monthClosed(tx, p.year, p.quarter * 3)) ? kosovoDate(new Date()) : to;
      }
      const reversalEntryId = p.journalEntryId
        ? await this.ledger.reverseInTx(tx, ctx, p.journalEntryId, on, `Anulim i këstit të tatimit · ${quarterLabel(p.year, p.quarter)}`)
        : null;
      const [row] = await tx.update(taxPrepayments).set({ status: 'cancelled', reversalEntryId }).where(eq(taxPrepayments.id, id)).returning();
      await this.ledger.audit(tx, ctx, 'cancel', 'tax_prepayment', id, { date: on ?? null });
      return row;
    });
  }

  // ---------- Llogaritjet ----------

  private async overview(tx: Tx, year: number, today: string) {
    const settings = await this.settings(tx, year);
    const info = regimeInfo(settings.regime)!;
    const rows = await tx.select().from(taxPrepayments).where(eq(taxPrepayments.year, year))
      .orderBy(asc(taxPrepayments.quarter), asc(taxPrepayments.createdAt));
    const prior = await this.priorYear(tx, year, settings);

    const quarters = [];
    for (const q of [1, 2, 3, 4]) {
      const { from, to } = quarterRange(year, q);
      const declared = rows.find((r) => r.quarter === q && r.status === 'posted') ?? null;
      const ended = today >= to;
      quarters.push({
        quarter: q, label: quarterLabel(year, q), from, to, due: prepaymentDue(year, q), ended,
        revenue: (await this.revenue(tx, from, to)).toFixed(2),
        suggestion: info.basis === 'none' ? null : await this.suggestion(tx, year, q, settings),
        declared,
        cancelled: rows.filter((r) => r.quarter === q && r.status === 'cancelled'),
        overdue: ended && !declared && info.basis !== 'none' && today > prepaymentDue(year, q),
      });
    }

    const yearEnd = `${year}-12-31`;
    const upTo = today < yearEnd ? today : yearEnd;
    const revenueYtd = await this.revenue(tx, `${year}-01-01`, upTo);
    const profitYtd = await this.profit(tx, `${year}-01-01`, upTo);
    const declaredTotal = rows.filter((r) => r.status === 'posted').reduce((s, r) => s.plus(r.amount), new Decimal(0));
    // Tatimi vjetor i vlerësuar nga libri kryesor (deri sot, ose për gjithë vitin kur ka mbaruar)
    const estimatedTax = info.basis === 'profit'
      ? annualProfitTax(settings.regime, profitYtd, year)
      : quarters.reduce((s, q) => s.plus(grossQuarterTax(settings.regime, q.revenue)), new Decimal(0));

    return {
      year, today, settings, regime: info, regimes: INCOME_TAX_REGIMES,
      annualDue: annualReturnDue(year),
      priorYear: prior,
      quarters,
      totals: {
        revenue: revenueYtd.toFixed(2), profit: profitYtd.toFixed(2), declared: declaredTotal.toFixed(2),
        estimatedTax: estimatedTax.toFixed(2), remaining: estimatedTax.minus(declaredTotal).toFixed(2),
      },
      /** Regjimi sipas qarkullimit vlen deri në 30.000 € të ardhura në vit */
      grossLimitExceeded: info.basis === 'gross' && revenueYtd.gt(GROSS_REGIME_LIMIT),
      grossLimit: GROSS_REGIME_LIMIT,
      accounts: await this.balances(tx, upTo),
    };
  }

  /** Kësti i llogaritur për tremujorin. */
  private async suggestion(tx: Tx, year: number, quarter: number, s: Settings) {
    const info = regimeInfo(s.regime)!;
    const { from, to } = quarterRange(year, quarter);
    if (info.basis === 'gross') {
      const gross = await this.revenue(tx, from, to);
      const amount = grossQuarterTax(s.regime, gross);
      const minimum = amount.gt(0) && amount.eq(info.minimum!);
      return {
        base: Decimal.max(gross, 0).toFixed(2), amount: amount.toFixed(2),
        explanation: gross.lte(0) ? 'Pa të hyra në tremujor: kësti 0, por deklarata dorëzohet'
          : minimum ? `${info.rate}% e të hyrave bruto, por jo më pak se ${info.minimum!.replace('.', ',')} €` : `${info.rate}% e të hyrave bruto të tremujorit`,
      };
    }
    if (info.basis === 'none') return { base: '0.00', amount: '0.00', explanation: 'I liruar' };

    if (s.method === 'prior_year') {
      const prior = await this.priorYear(tx, year, s);
      const amount = round(new Decimal(prior.tax).mul(PRIOR_YEAR_FACTOR).div(4));
      return { base: prior.tax, amount: amount.toFixed(2), explanation: `1/4 e 110% të tatimit të vitit ${year - 1} (${prior.source === 'ledger' ? 'vlerësuar nga libri' : 'sipas deklaratës vjetore'})` };
    }
    // Sipas fitimit të vërtetë: tatimi mbi fitimin e vitit deri në fund të tremujorit (i shtrirë në vit për shkallët), minus këstet e mëparshme
    const profit = await this.profit(tx, `${year}-01-01`, to);
    const annualised = annualProfitTax(s.regime, profit.mul(4).div(quarter), year);
    const cumulative = round(annualised.mul(quarter).div(4));
    const [prev] = (await tx.execute<{ total: string }>(sql`
      select coalesce(sum(amount), 0)::text as total from tax_prepayments where year = ${year} and quarter < ${quarter} and status = 'posted'`)).rows;
    const amount = Decimal.max(cumulative.minus(prev.total), 0);
    return {
      base: profit.toFixed(2), amount: amount.toFixed(2),
      explanation: profit.lte(0) ? 'Pa fitim deri në fund të tremujorit: kësti 0'
        : `Tatimi mbi fitimin deri më ${dmy(to)} (${cumulative.toFixed(2).replace('.', ',')} €) minus këstet e mëparshme (${new Decimal(prev.total).toFixed(2).replace('.', ',')} €)`,
    };
  }

  async settings(tx: Tx, year: number): Promise<Settings> {
    const [s] = await tx.select().from(incomeTaxYears).where(eq(incomeTaxYears.year, year));
    if (s) return { regime: s.regime as IncomeTaxRegime, method: s.method as PrepaymentMethod, priorYearTax: s.priorYearTax, saved: true };
    // Pa cilësime: regjimi i vitit të kaluar, ose sipas kategorisë; mënyra "viti i kaluar" kur ai kishte fitim
    const [prev] = await tx.select().from(incomeTaxYears).where(eq(incomeTaxYears.year, year - 1));
    const [biz] = await tx.select({ category: businesses.categoryKey }).from(businesses).where(sql`${businesses.id} = app_current_business()`);
    const regime = (prev?.regime as IncomeTaxRegime | undefined) ?? (biz?.category === 'ngo' ? 'exempt' : biz?.category === 'individual' ? 'personal' : 'corporate');
    const priorProfit = await this.profit(tx, `${year - 1}-01-01`, `${year - 1}-12-31`);
    return { regime, method: priorProfit.gt(0) ? 'prior_year' : 'actual', priorYearTax: null, saved: false };
  }

  /** Tatimi i vitit të kaluar: sipas deklaratës (i shënuar me dorë) ose i vlerësuar nga fitimi në libër me regjimin e atij viti. */
  private async priorYear(tx: Tx, year: number, s: Settings) {
    const profit = await this.profit(tx, `${year - 1}-01-01`, `${year - 1}-12-31`);
    if (s.priorYearTax !== null) return { year: year - 1, profit: profit.toFixed(2), tax: new Decimal(s.priorYearTax).toFixed(2), source: 'manual' as const };
    const [filed] = (await tx.execute<{ tax: string }>(sql`
      select tax::text from income_tax_returns where year = ${year - 1} and status = 'filed'`)).rows;
    if (filed) return { year: year - 1, profit: profit.toFixed(2), tax: new Decimal(filed.tax).toFixed(2), source: 'return' as const };
    const [prev] = await tx.select({ regime: incomeTaxYears.regime }).from(incomeTaxYears).where(eq(incomeTaxYears.year, year - 1));
    const regime = (prev?.regime as IncomeTaxRegime | undefined) ?? s.regime;
    const tax = regimeInfo(regime)?.basis === 'profit' ? annualProfitTax(regime, profit, year - 1) : new Decimal(0);
    return { year: year - 1, profit: profit.toFixed(2), tax: tax.toFixed(2), source: 'ledger' as const };
  }

  /** Të hyrat neto (kredi − debi në llogaritë e të hyrave) për periudhën. */
  async revenue(tx: Tx, from: string, to: string) {
    const [r] = (await tx.execute<{ v: string }>(sql`
      select coalesce(sum(l.credit - l.debit), 0)::text as v
        from journal_lines l join journal_entries e on e.id = l.entry_id and e.status = 'posted'
        join accounts a on a.id = l.account_id and a.type = 'revenue'
       where e.date between ${from} and ${to} and ${NOT_CLOSING}`)).rows;
    return new Decimal(r.v);
  }

  /** Fitimi (të hyrat − shpenzimet) para tatimit për periudhën. */
  async profit(tx: Tx, from: string, to: string) {
    const [r] = (await tx.execute<{ v: string }>(sql`
      select coalesce(sum(l.credit - l.debit), 0)::text as v
        from journal_lines l join journal_entries e on e.id = l.entry_id and e.status = 'posted'
        join accounts a on a.id = l.account_id and a.type in ('revenue', 'expense') and a.code <> ${INCOME_TAX_EXPENSE}
       where e.date between ${from} and ${to} and ${NOT_CLOSING}`)).rows;
    return new Decimal(r.v);
  }

  /** Gjendja e 1510 (parapaguar) dhe 2400 (për t'i paguar ATK-së) në datën e dhënë. */
  private async balances(tx: Tx, at: string) {
    const rows = (await tx.execute<{ code: string; debit: string; credit: string }>(sql`
      select a.code, coalesce(sum(l.debit), 0)::text as debit, coalesce(sum(l.credit), 0)::text as credit
        from journal_lines l join journal_entries e on e.id = l.entry_id and e.status = 'posted'
        join accounts a on a.id = l.account_id
       where a.code in (${PREPAYMENT_ACCOUNT}, ${INCOME_TAX_PAYABLE}) and e.date <= ${at}
       group by a.code`)).rows;
    const by = new Map(rows.map((r) => [r.code, r]));
    const bal = (code: string, sign: 1 | -1) => {
      const r = by.get(code);
      return r ? new Decimal(r.debit).minus(r.credit).mul(sign).toFixed(2) : '0.00';
    };
    return { at, prepaid: { code: PREPAYMENT_ACCOUNT, balance: bal(PREPAYMENT_ACCOUNT, 1) }, payable: { code: INCOME_TAX_PAYABLE, balance: bal(INCOME_TAX_PAYABLE, -1) } };
  }

  async monthClosed(tx: Tx, year: number, month: number) {
    const [r] = (await tx.execute<{ c: number }>(sql`
      select count(*)::int as c from fiscal_periods where year = ${year} and month = ${month} and status = 'closed'`)).rows;
    return r.c > 0;
  }

  async accountIds(tx: Tx, codes: string[] = [PREPAYMENT_ACCOUNT, INCOME_TAX_PAYABLE]) {
    const rows = await tx.select({ id: accounts.id, code: accounts.code, isPostable: accounts.isPostable, isActive: accounts.isActive })
      .from(accounts).where(inArray(accounts.code, codes));
    const by = Object.fromEntries(rows.filter((r) => r.isPostable && r.isActive).map((r) => [r.code, r.id]));
    const missing = codes.filter((c) => !by[c]);
    if (missing.length) throw new BadRequestException(`Mungojnë llogaritë në planin kontabël: ${missing.join(', ')}`);
    return by as Record<string, string>;
  }
}
