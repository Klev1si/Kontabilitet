import Decimal from 'decimal.js';

/**
 * Detyrimet personale të pronarit të biznesit individual (person fizik):
 * tatimi në të ardhura personale (TAP) dhe kontributet pensionale të të vetëpunësuarit.
 *
 * Burimi: ATK, "Deklarimi vjetor dhe raportimi i pasqyrave financiare" (seminar, shkurt 2025):
 * - Biznes i vogël (të hyra bruto vjetore ≤ 50,000 €): deklarata tremujore IS,
 *   3% e të hyrave bruto nga tregtia, transporti, bujqësia; 9% nga shërbimet, profesionet, zejet, argëtimi;
 *   minimumi 37.50 € në tremujor kur ka të hyra; pa të hyra deklarohet zero.
 * - Biznes i madh (> 50,000 € ose me zgjedhje, me libra): këste tremujore IL
 *   (¼ e tatimit të vlerësuar vjetor, ose 110% e tatimit të vitit të kaluar / 4), deklarata vjetore PD deri më 31 mars.
 * - Kontributet pensionale të të vetëpunësuarit: së paku 10%, deri në 30%; minimumi në tremujor 10% × paga minimale × 3 muaj.
 * - Afatet tremujore: 15 prill, 15 korrik, 15 tetor, 15 janar.
 */

export type Regime = 'small' | 'real';
export type AdvanceMethod = 'estimate' | 'prior_year';

export const SMALL_BUSINESS_LIMIT = new Decimal(50000);
export const SMALL_TRADE_RATE = new Decimal('0.03');
export const SMALL_SERVICES_RATE = new Decimal('0.09');
export const SMALL_QUARTER_MINIMUM = new Decimal('37.50');
export const PENSION_MIN_RATE = new Decimal('0.10');
export const PENSION_MAX_RATE = new Decimal('0.30');

const D = (v: Decimal.Value) => new Decimal(v);
const money = (v: Decimal) => v.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

/** Paga minimale bruto mujore në Kosovë (vendimi i Qeverisë nr. 10/273, 31.10.2025). */
export function minimumWage(year: number, month: number): Decimal {
  const ym = year * 100 + month;
  if (ym >= 202607) return D(500);
  if (ym >= 202601) return D(425);
  return D(350);
}

export const quarterMonths = (q: number) => [3 * q - 2, 3 * q - 1, 3 * q];
const pad = (n: number) => String(n).padStart(2, '0');
export function quarterRange(year: number, q: number) {
  const last = new Date(Date.UTC(year, 3 * q, 0)).getUTCDate();
  return { from: `${year}-${pad(3 * q - 2)}-01`, to: `${year}-${pad(3 * q)}-${pad(last)}` };
}
/** Afati i deklarimit dhe pagesës tremujore: dita 15 e muajit pas tremujorit. */
export function quarterDeadline(year: number, q: number) {
  return q === 4 ? `${year + 1}-01-15` : `${year}-${pad(3 * q + 1)}-15`;
}
/** Afati i deklaratës vjetore PD: 31 mars i vitit pasues. */
export const annualDeadline = (year: number) => `${year + 1}-03-31`;

/** Kontributi minimal pensional i të vetëpunësuarit për tremujorin (10% e pagës minimale për çdo muaj). */
export function pensionMinimum(year: number, q: number): Decimal {
  return money(quarterMonths(q).reduce((s, m) => s.plus(minimumWage(year, m).times(PENSION_MIN_RATE)), D(0)));
}

/** Kontributi i propozuar: 10% e fitimit të tremujorit, jo më pak se minimumi. */
export function pensionSuggested(year: number, q: number, quarterProfit: Decimal.Value): Decimal {
  const min = pensionMinimum(year, q);
  const tenPct = money(Decimal.max(D(quarterProfit), 0).times(PENSION_MIN_RATE));
  return Decimal.max(min, tenPct);
}

/** Tatimi tremujor i biznesit të vogël (deklarata IS). */
export function smallQuarterTax(tradeIncome: Decimal.Value, servicesIncome: Decimal.Value) {
  const trade = Decimal.max(D(tradeIncome), 0);
  const services = Decimal.max(D(servicesIncome), 0);
  const tradeTax = money(trade.times(SMALL_TRADE_RATE));
  const servicesTax = money(services.times(SMALL_SERVICES_RATE));
  const computed = tradeTax.plus(servicesTax);
  const hasIncome = trade.plus(services).gt(0);
  const tax = hasIncome ? Decimal.max(computed, SMALL_QUARTER_MINIMUM) : D(0);
  return { tradeTax, servicesTax, computed, tax, minimumApplied: hasIncome && computed.lt(SMALL_QUARTER_MINIMUM) };
}

/** Shkallët vjetore të TAP-it. Nga viti 2025: 0% deri 3,000; 8% deri 5,400; 10% mbi. Më parë: 0/4/8/10 te 960/3,000/5,400. */
export function annualBrackets(year: number): { upTo: Decimal | null; rate: Decimal }[] {
  if (year >= 2025) {
    return [
      { upTo: D(3000), rate: D(0) },
      { upTo: D(5400), rate: D('0.08') },
      { upTo: null, rate: D('0.10') },
    ];
  }
  return [
    { upTo: D(960), rate: D(0) },
    { upTo: D(3000), rate: D('0.04') },
    { upTo: D(5400), rate: D('0.08') },
    { upTo: null, rate: D('0.10') },
  ];
}

/** Tatimi vjetor progresiv mbi të ardhurën e tatueshme. */
export function annualIncomeTax(year: number, taxable: Decimal.Value): Decimal {
  let rest = Decimal.max(D(taxable), 0);
  let prev = D(0);
  let tax = D(0);
  for (const b of annualBrackets(year)) {
    if (rest.lte(0)) break;
    const width = b.upTo ? b.upTo.minus(prev) : rest;
    const part = Decimal.min(rest, width);
    tax = tax.plus(part.times(b.rate));
    rest = rest.minus(part);
    if (b.upTo) prev = b.upTo;
  }
  return money(tax);
}

/** Zbritja e kontributeve pensionale: të paguarat, deri në 30% të fitimit. */
export function pensionDeduction(profit: Decimal.Value, paid: Decimal.Value): Decimal {
  const cap = money(Decimal.max(D(profit), 0).times(PENSION_MAX_RATE));
  return Decimal.min(Decimal.max(D(paid), 0), cap);
}

/**
 * Kësti tremujor IL (biznes me të ardhura reale).
 * - `estimate`: fitimi deri në fund të tremujorit shtrihet në vit, llogaritet tatimi vjetor,
 *   dhe kësti është pjesa e tremujorit (q/4) minus këstet e paguara më parë.
 * - `prior_year`: 110% e tatimit të vitit të kaluar / 4.
 */
export function realQuarterAdvance(args: {
  year: number;
  quarter: number;
  method: AdvanceMethod;
  ytdProfit: Decimal.Value;
  ytdPensionPaid: Decimal.Value;
  advancesPaidBefore: Decimal.Value;
  priorYearTax?: Decimal.Value | null;
}) {
  if (args.method === 'prior_year') {
    return { estimatedAnnualTax: null, advance: money(D(args.priorYearTax ?? 0).times('1.10').div(4)) };
  }
  const factor = D(4).div(args.quarter);
  const annualProfit = D(args.ytdProfit).times(factor);
  const annualPension = D(args.ytdPensionPaid).times(factor);
  const taxable = annualProfit.minus(pensionDeduction(annualProfit, annualPension));
  const estimatedAnnualTax = annualIncomeTax(args.year, taxable);
  const dueSoFar = money(estimatedAnnualTax.times(args.quarter).div(4));
  return { estimatedAnnualTax, advance: Decimal.max(dueSoFar.minus(args.advancesPaidBefore), 0) };
}
