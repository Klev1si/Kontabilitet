import Decimal from 'decimal.js';

/**
 * Rregullat e pagave në Kosovë si të dhëna me datë fillimi; zbatohet rregulli në fuqi në datën e pagesës.
 * - Kontributet pensionale (Trusti): 5% punëtori + 5% punëdhënësi nga paga bruto (minimumi i detyrueshëm).
 * - Tatimi në paga mbi pagën bruto pa kontributin e punëtorit; te punëdhënësi primar me shkallë mujore,
 *   te punëdhënësi sekondar 10% e sheshtë.
 * Shkallët 0 / 8 / 10% vlejnë nga 23.08.2024 (Ligji 08/L-142); më parë 0 / 4 / 8 / 10%.
 */
export type PayrollRule = {
  validFrom: string;
  brackets: { upTo: number | null; rate: number }[];
  secondaryRate: number;
  pensionEmployee: number;
  pensionEmployer: number;
  /** Afati i deklarimit dhe pagesës: dita e muajit pasues */
  dueDay: number;
};

export const PAYROLL_RULES: PayrollRule[] = [
  {
    validFrom: '2019-01-01',
    brackets: [{ upTo: 80, rate: 0 }, { upTo: 250, rate: 4 }, { upTo: 450, rate: 8 }, { upTo: null, rate: 10 }],
    secondaryRate: 10, pensionEmployee: 5, pensionEmployer: 5, dueDay: 15,
  },
  {
    validFrom: '2024-08-23',
    brackets: [{ upTo: 250, rate: 0 }, { upTo: 450, rate: 8 }, { upTo: null, rate: 10 }],
    secondaryRate: 10, pensionEmployee: 5, pensionEmployer: 5, dueDay: 15,
  },
];

export function ruleFor(date: string): PayrollRule {
  const r = [...PAYROLL_RULES].reverse().find((x) => x.validFrom <= date);
  if (!r) throw new Error(`Nuk ka rregulla pagash për ${date}`);
  return r;
}

const pct = (v: Decimal, rate: number) => v.mul(rate).div(100);

/** Tatimi në paga sipas shkallëve, i rrumbullakuar në cent. */
export function wageTax(taxable: Decimal, primary: boolean, rule: PayrollRule) {
  if (!primary) return pct(taxable, rule.secondaryRate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  let tax = new Decimal(0);
  let lower = new Decimal(0);
  for (const b of rule.brackets) {
    const upper = b.upTo === null ? taxable : Decimal.min(taxable, b.upTo);
    if (upper.gt(lower)) tax = tax.plus(pct(upper.minus(lower), b.rate));
    if (b.upTo === null || taxable.lte(b.upTo)) break;
    lower = new Decimal(b.upTo);
  }
  return tax.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

export function computeLine(gross: Decimal.Value, primary: boolean, rule: PayrollRule) {
  const g = new Decimal(gross);
  const pensionEmployee = pct(g, rule.pensionEmployee).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const pensionEmployer = pct(g, rule.pensionEmployer).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const taxable = g.minus(pensionEmployee);
  const tax = wageTax(taxable, primary, rule);
  const net = taxable.minus(tax);
  return {
    gross: g.toFixed(2), pensionEmployee: pensionEmployee.toFixed(2), pensionEmployer: pensionEmployer.toFixed(2),
    taxable: taxable.toFixed(2), tax: tax.toFixed(2), net: net.toFixed(2),
  };
}

/** Dita e fundit e muajit dhe afati i deklarimit (dita `dueDay` e muajit pasues). */
export function monthEnd(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}
export function dueDate(year: number, month: number, rule: PayrollRule) {
  return new Date(Date.UTC(year, month, rule.dueDay)).toISOString().slice(0, 10);
}
