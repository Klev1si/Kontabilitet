import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { BusinessContext } from '../businesses/business-access';
import { DbService, type Tx } from '../db/db.service';
import { accounts, businesses, ownerTaxPayments, ownerTaxSettings } from '../db/schema';
import { LedgerService } from '../ledger/ledger.service';
import {
  SMALL_BUSINESS_LIMIT, annualBrackets, annualDeadline, annualIncomeTax, pensionDeduction, pensionMinimum, pensionSuggested, quarterDeadline,
  quarterRange, realQuarterAdvance, smallQuarterTax, type AdvanceMethod, type Regime,
} from './owner-tax-math';

/** Tërheqjet e pronarit: TAP-i dhe kontributet e pronarit nuk janë shpenzim i biznesit. */
export const OWNER_DRAWINGS = { code: '3150', name: 'Tërheqjet e pronarit' } as const;

const amount = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim().replace(',', '.'))
  .refine((v) => /^\d{1,14}(\.\d{1,2})?$/.test(v), 'Shuma duhet të jetë numër jo-negativ me deri në 2 decimale');

export const SettingsSchema = z.object({
  regime: z.enum(['small', 'real']),
  ownerName: z.string().trim().max(200).nullable().optional(),
  ownerPersonalNo: z.string().trim().regex(/^\d{10}$/, 'Numri personal ka 10 shifra').nullable().optional().or(z.literal('').transform(() => null)),
  servicesAccountCodes: z.array(z.string().trim().min(1).max(20)).max(50).default(['4200']),
  advanceMethod: z.enum(['estimate', 'prior_year']).default('estimate'),
  priorYearTax: amount.nullable().optional(),
});
export type SettingsInput = z.infer<typeof SettingsSchema>;

export const YearQuery = z.object({ year: z.coerce.number().int().min(2020).max(2100) });

export const PaymentSchema = z.object({
  year: z.number().int().min(2020).max(2100),
  /** 1–4 tremujori; 0 pagesa përfundimtare e deklaratës vjetore */
  quarter: z.number().int().min(0).max(4),
  kind: z.enum(['tax', 'pension']),
  date: z.iso.date(),
  amount: amount.refine((v) => Number(v) > 0, 'Shuma duhet të jetë më e madhe se zero'),
  moneyAccountId: z.uuid(),
  note: z.string().trim().max(300).optional(),
});
export const CancelPaymentSchema = z.object({ date: z.iso.date().optional() });

const D = (v: Decimal.Value) => new Decimal(v);
const f = (v: Decimal) => v.toFixed(2);
const pad = (n: number) => String(n).padStart(2, '0');

type Settings = {
  regime: Regime; ownerName: string | null; ownerPersonalNo: string | null; servicesAccountCodes: string[];
  advanceMethod: AdvanceMethod; priorYearTax: string | null;
};
const DEFAULT_SETTINGS: Settings = {
  regime: 'small', ownerName: null, ownerPersonalNo: null, servicesAccountCodes: ['4200'], advanceMethod: 'estimate', priorYearTax: null,
};

@Injectable()
export class OwnerTaxService {
  constructor(private readonly dbs: DbService, private readonly ledger: LedgerService) {}

  getSettings(ctx: BusinessContext) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, (tx) => this.loadSettings(tx, ctx.permissions.includes('business.manage')));
  }

  saveSettings(ctx: BusinessContext, input: SettingsInput) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const values = {
        regime: input.regime,
        ownerName: input.ownerName ?? null,
        ownerPersonalNo: input.ownerPersonalNo ?? null,
        servicesAccountCodes: [...new Set(input.servicesAccountCodes)],
        advanceMethod: input.advanceMethod,
        priorYearTax: input.priorYearTax ?? null,
        updatedAt: new Date(),
      };
      await tx.insert(ownerTaxSettings).values({ businessId: ctx.businessId, ...values })
        .onConflictDoUpdate({ target: ownerTaxSettings.businessId, set: values });
      await this.ledger.audit(tx, ctx, 'update', 'owner_tax_settings', ctx.businessId, { ...values, ownerPersonalNo: undefined });
      return this.loadSettings(tx, ctx.permissions.includes('business.manage'));
    });
  }

  /** Pasqyra e vitit: tremujorët (IS ose IL), kontributet, deklarata vjetore (PD) dhe afatet. */
  overview(ctx: BusinessContext, year: number, today = new Date().toISOString().slice(0, 10)) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const settings = await this.loadSettings(tx, ctx.permissions.includes('business.manage'));
      const [biz] = await tx.select({ vatRegistered: businesses.vatRegistered }).from(businesses).where(eq(businesses.id, ctx.businessId));
      const services = new Set(settings.servicesAccountCodes);

      const rows = await tx.execute<{ q: number; code: string; type: 'revenue' | 'expense'; amount: string }>(sql`
        select extract(quarter from e.date)::int as q, a.code, a.type,
               (case when a.type = 'revenue' then sum(l.credit) - sum(l.debit) else sum(l.debit) - sum(l.credit) end)::text as amount
          from journal_lines l
          join journal_entries e on e.id = l.entry_id and e.status = 'posted'
          join accounts a on a.id = l.account_id
         where a.type in ('revenue', 'expense')
           and e.date >= ${`${year}-01-01`}::date and e.date <= ${`${year}-12-31`}::date
           and e.source <> 'closing' and not exists (select 1 from journal_entries orig where orig.id=e.reversal_of and orig.source='closing')
         group by 1, a.code, a.type`);

      const payments = await tx.select().from(ownerTaxPayments)
        .where(and(eq(ownerTaxPayments.year, year), isNull(ownerTaxPayments.cancelledAt)))
        .orderBy(asc(ownerTaxPayments.date), asc(ownerTaxPayments.createdAt));
      const paid = (kind: 'tax' | 'pension', pred: (q: number) => boolean) =>
        payments.filter((p) => p.kind === kind && pred(p.quarter)).reduce((s, p) => s.plus(p.amount), D(0));

      const quarters = [];
      let ytdProfit = D(0);
      for (const q of [1, 2, 3, 4]) {
        const r = rows.rows.filter((x) => Number(x.q) === q);
        const sum = (pred: (x: (typeof r)[number]) => boolean) => r.filter(pred).reduce((s, x) => s.plus(x.amount), D(0));
        const servicesIncome = sum((x) => x.type === 'revenue' && services.has(x.code));
        const tradeIncome = sum((x) => x.type === 'revenue' && !services.has(x.code));
        const revenue = tradeIncome.plus(servicesIncome);
        const expenses = sum((x) => x.type === 'expense');
        const profit = revenue.minus(expenses);
        ytdProfit = ytdProfit.plus(profit);
        const range = quarterRange(year, q);
        const deadline = quarterDeadline(year, q);
        const ended = today > range.to;

        let taxDue: Decimal;
        let detail: Record<string, string | boolean | null>;
        if (settings.regime === 'small') {
          const s = smallQuarterTax(tradeIncome, servicesIncome);
          taxDue = s.tax;
          detail = { tradeTax: f(s.tradeTax), servicesTax: f(s.servicesTax), minimumApplied: s.minimumApplied };
        } else {
          const a = realQuarterAdvance({
            year, quarter: q, method: settings.advanceMethod, ytdProfit,
            ytdPensionPaid: paid('pension', (pq) => pq >= 1 && pq <= q),
            advancesPaidBefore: paid('tax', (pq) => pq >= 1 && pq < q),
            priorYearTax: settings.priorYearTax,
          });
          taxDue = a.advance;
          detail = { estimatedAnnualTax: a.estimatedAnnualTax ? f(a.estimatedAnnualTax) : null, ytdProfit: f(ytdProfit) };
        }
        const pMin = pensionMinimum(year, q);
        const pSuggested = settings.regime === 'real' ? pensionSuggested(year, q, profit) : pMin;
        const taxPaid = paid('tax', (pq) => pq === q);
        const pensionPaid = paid('pension', (pq) => pq === q);
        const taxOutstanding = Decimal.max(taxDue.minus(taxPaid), 0);
        const pensionOutstanding = Decimal.max(pMin.minus(pensionPaid), 0);
        const outstanding = taxOutstanding.plus(pensionOutstanding);
        const status = !ended ? 'open' : outstanding.isZero() ? 'paid' : today > deadline ? 'overdue' : 'due';
        quarters.push({
          quarter: q, ...range, deadline, status,
          form: settings.regime === 'small' ? 'IS' : 'IL',
          tradeIncome: f(tradeIncome), servicesIncome: f(servicesIncome), revenue: f(revenue), expenses: f(expenses), profit: f(profit),
          taxDue: f(taxDue), ...detail,
          pensionMinimum: f(pMin), pensionSuggested: f(pSuggested),
          taxPaid: f(taxPaid), pensionPaid: f(pensionPaid), taxOutstanding: f(taxOutstanding), pensionOutstanding: f(pensionOutstanding),
        });
      }

      const revenue = quarters.reduce((s, q) => s.plus(q.revenue), D(0));
      const expenses = quarters.reduce((s, q) => s.plus(q.expenses), D(0));
      const profit = revenue.minus(expenses);
      const pensionPaidYear = paid('pension', () => true);
      const advancesPaid = paid('tax', (q) => q >= 1);
      const finalPaid = paid('tax', (q) => q === 0);
      const warnings: string[] = [];
      let annual: Record<string, unknown>;
      if (settings.regime === 'small') {
        const quarterlyTax = quarters.reduce((s, q) => s.plus(q.taxDue), D(0));
        annual = {
          form: null, revenue: f(revenue), expenses: f(expenses), profit: f(profit),
          tax: f(quarterlyTax), advancesPaid: f(advancesPaid), pensionPaid: f(pensionPaidYear),
          balance: f(quarterlyTax.minus(advancesPaid)),
        };
        if (revenue.gt(SMALL_BUSINESS_LIMIT)) {
          warnings.push(`Të hyrat bruto të vitit (${f(revenue)} €) kalojnë 50,000 €: biznesi kalon te tatimi mbi fitimin real (IL dhe deklarata vjetore PD). Ndrysho regjimin te cilësimet.`);
        }
      } else {
        const deduction = pensionDeduction(profit, pensionPaidYear);
        const taxable = Decimal.max(profit.minus(deduction), 0);
        const tax = annualIncomeTax(year, taxable);
        const balance = tax.minus(advancesPaid).minus(finalPaid);
        annual = {
          form: 'PD', deadline: annualDeadline(year),
          revenue: f(revenue), expenses: f(expenses), profit: f(profit),
          pensionPaid: f(pensionPaidYear), pensionDeduction: f(deduction), taxable: f(taxable),
          brackets: annualBrackets(year).map((b) => ({ upTo: b.upTo ? f(b.upTo) : null, rate: b.rate.times(100).toString() })),
          tax: f(tax), advancesPaid: f(advancesPaid), finalPaid: f(finalPaid),
          toPay: f(Decimal.max(balance, 0)), toRefund: f(Decimal.max(balance.neg(), 0)),
        };
        if (pensionPaidYear.gt(deduction)) warnings.push('Kontributet e paguara kalojnë 30% të fitimit; pjesa mbi kufi nuk zbritet.');
      }
      if (settings.regime === 'real' && settings.advanceMethod === 'prior_year' && !settings.priorYearTax) {
        warnings.push('Metoda 110% kërkon tatimin e vitit të kaluar te cilësimet.');
      }

      const deadlines = this.deadlines(year, quarters, settings.regime, !!biz?.vatRegistered, today);
      return { year, today, settings, quarters, annual, payments, deadlines, warnings };
    });
  }

  /** Pagesa e TAP-it ose e kontributit: Db 3150 tërheqjet e pronarit / Cr arka ose banka. */
  createPayment(ctx: BusinessContext, input: z.infer<typeof PaymentSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      if (input.quarter === 0 && input.kind === 'pension') throw new BadRequestException('Kontributet paguhen për tremujor (1–4)');
      const [money] = await tx.select().from(accounts).where(eq(accounts.id, input.moneyAccountId));
      if (!money || money.type !== 'asset' || !money.isPostable || !money.isActive) {
        throw new BadRequestException('Zgjidh arkën ose bankën (llogari aktive aseti)');
      }
      const drawings = await this.drawingsAccount(tx, ctx);
      const label = input.quarter === 0 ? `deklarata vjetore PD ${input.year}` : `TM${input.quarter} ${input.year}`;
      const description = input.kind === 'tax' ? `Tatimi në të ardhura personale i pronarit, ${label}` : `Kontributet pensionale të pronarit, ${label}`;
      const entryId = await this.ledger.insertEntry(tx, ctx, { post: true,
        date: input.date, description, source: 'owner_tax',
        lines: [
          { accountId: drawings, debit: input.amount, credit: '0', memo: description },
          { accountId: input.moneyAccountId, debit: '0', credit: input.amount },
        ],
      });
      const id = randomUUID();
      await tx.insert(ownerTaxPayments).values({
        id, businessId: ctx.businessId, year: input.year, quarter: input.quarter, kind: input.kind, date: input.date, amount: input.amount,
        moneyAccountId: input.moneyAccountId, journalEntryId: entryId, note: input.note, createdBy: ctx.userId,
      });
      await this.ledger.audit(tx, ctx, 'create', 'owner_tax_payment', id, input);
      const [p] = await tx.select().from(ownerTaxPayments).where(eq(ownerTaxPayments.id, id));
      return p;
    });
  }

  cancelPayment(ctx: BusinessContext, id: string, input: z.infer<typeof CancelPaymentSchema>) {
    return this.dbs.inBusiness(ctx.userId, ctx.businessId, async (tx) => {
      const [p] = await tx.select().from(ownerTaxPayments).where(eq(ownerTaxPayments.id, id)).for('update');
      if (!p) throw new NotFoundException('Pagesa nuk u gjet');
      if (p.cancelledAt) throw new BadRequestException('Pagesa është anuluar tashmë');
      const reversal = p.journalEntryId ? await this.ledger.reverseInTx(tx, ctx, p.journalEntryId, input.date ?? p.date) : null;
      await tx.update(ownerTaxPayments).set({ cancelledAt: new Date(), reversalEntryId: reversal }).where(eq(ownerTaxPayments.id, id));
      await this.ledger.audit(tx, ctx, 'cancel', 'owner_tax_payment', id, input);
      const [out] = await tx.select().from(ownerTaxPayments).where(eq(ownerTaxPayments.id, id));
      return out;
    });
  }

  // ---------- Brendshme ----------

  private async loadSettings(tx: Tx, includePersonalNo: boolean): Promise<Settings> {
    const [s] = await tx.select().from(ownerTaxSettings);
    if (!s) return { ...DEFAULT_SETTINGS };
    return {
      regime: s.regime, ownerName: s.ownerName, ownerPersonalNo: includePersonalNo ? s.ownerPersonalNo : null, servicesAccountCodes: s.servicesAccountCodes,
      advanceMethod: s.advanceMethod, priorYearTax: s.priorYearTax,
    };
  }

  /** Llogaria 3150; krijohet për bizneset e hapura para se të ekzistonte në planin bazë. */
  private async drawingsAccount(tx: Tx, ctx: BusinessContext) {
    const [a] = await tx.select().from(accounts).where(eq(accounts.code, OWNER_DRAWINGS.code));
    if (a) {
      if (!a.isPostable || !a.isActive || a.type !== 'equity') throw new BadRequestException(`Llogaria ${OWNER_DRAWINGS.code} duhet të jetë kapital aktiv dhe analitike`);
      return a.id;
    }
    const id = randomUUID();
    await tx.insert(accounts).values({ id, businessId: ctx.businessId, code: OWNER_DRAWINGS.code, name: OWNER_DRAWINGS.name, type: 'equity', parentCode: '3' });
    return id;
  }

  private deadlines(year: number, quarters: { quarter: number; deadline: string; status: string; form: string; taxOutstanding: string; pensionOutstanding: string }[],
    regime: Regime, vatRegistered: boolean, today: string) {
    const out: { date: string; title: string; detail: string; amount?: string; status: string }[] = [];
    for (const q of quarters) {
      out.push({
        date: q.deadline,
        title: `Deklarata ${q.form} dhe kontributet e pronarit, TM${q.quarter}`,
        detail: regime === 'small' ? 'Tatimi tremujor mbi të hyrat bruto (3% / 9%)' : 'Kësti tremujor i tatimit në të ardhura personale',
        amount: D(q.taxOutstanding).plus(q.pensionOutstanding).toFixed(2),
        status: q.status,
      });
    }
    if (regime === 'real') out.push({ date: annualDeadline(year), title: `Deklarata vjetore PD ${year}`, detail: 'Tatimi vjetor në të ardhura personale', status: today > annualDeadline(year) ? 'past' : 'upcoming' });
    if (vatRegistered) {
      for (let m = 1; m <= 12; m++) {
        const d = m === 12 ? `${year + 1}-01-20` : `${year}-${pad(m + 1)}-20`;
        out.push({ date: d, title: `Deklarata e TVSH-së, ${pad(m)}/${year}`, detail: 'Librat e shitjes dhe blerjes + deklarata në EDI', status: today > d ? 'past' : 'upcoming' });
      }
    }
    return out.sort((a, b) => a.date.localeCompare(b.date));
  }
}
