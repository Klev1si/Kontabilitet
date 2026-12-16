import Decimal from 'decimal.js';

/**
 * Rregullat e tatimit në paga në Kosovë (tatimi në të ardhurat personale, mbajtja në burim).
 *
 * - Punëdhënësi kryesor: tatim progresiv mujor mbi pagën pas kontributit pensional të punonjësit.
 * - Punëdhënësi dytësor: 10% e pagës pas kontributit pensional, pa shkallë.
 * - Kontributi pensional (Trusti, Ligji 04/L-101 neni 6): minimumi 5% punonjësi + 5% punëdhënësi,
 *   me vullnet deri në 15% secili. Vetëm pjesa e punonjësit zbritet nga baza e tatimit.
 *
 * Shkallët sipas ndryshimit të vitit 2024 (njoftimi i ATK-së, 27 gusht 2024): 0–250 € 0%,
 * 250–450 € 8%, mbi 450 € 10%. Para tij: 0–80 € 0%, 80–250 € 4%, 250–450 € 8%, mbi 450 € 10%.
 * Data e saktë e hyrjes në fuqi (këtu: pagat e shtatorit 2024) duhet verifikuar me kontabilistin.
 */
export type TaxBand = { upTo: number | null; rate: number };
export type WageTaxRules = { from: string; primary: TaxBand[]; secondaryRate: number };

export const WAGE_TAX_RULES: WageTaxRules[] = [
  {
    from: '2024-09',
    primary: [
      { upTo: 250, rate: 0 },
      { upTo: 450, rate: 8 },
      { upTo: null, rate: 10 },
    ],
    secondaryRate: 10,
  },
  {
    from: '2015-01',
    primary: [
      { upTo: 80, rate: 0 },
      { upTo: 250, rate: 4 },
      { upTo: 450, rate: 8 },
      { upTo: null, rate: 10 },
    ],
    secondaryRate: 10,
  },
];

export const PENSION_MIN_RATE = 5;
export const PENSION_MAX_RATE = 15;

export function rulesFor(year: number, month: number): WageTaxRules {
  const key = `${year}-${String(month).padStart(2, '0')}`;
  const r = WAGE_TAX_RULES.find((x) => x.from <= key);
  if (!r) throw new Error(`Nuk ka rregulla tatimi për ${key}`);
  return r;
}

const round2 = (d: Decimal) => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

export function wageTax(taxable: Decimal.Value, type: 'primary' | 'secondary', rules: WageTaxRules): Decimal {
  const base = new Decimal(taxable);
  if (base.lte(0)) return new Decimal(0);
  if (type === 'secondary') return round2(base.times(rules.secondaryRate).div(100));
  let tax = new Decimal(0);
  let lower = new Decimal(0);
  for (const band of rules.primary) {
    const upper = band.upTo === null ? base : Decimal.min(base, band.upTo);
    if (upper.gt(lower)) tax = tax.plus(upper.minus(lower).times(band.rate).div(100));
    if (band.upTo === null || base.lte(band.upTo)) break;
    lower = new Decimal(band.upTo);
  }
  return round2(tax);
}

export type PayslipInput = {
  gross: Decimal.Value;
  employmentType: 'primary' | 'secondary';
  employeePensionRate: Decimal.Value;
  employerPensionRate: Decimal.Value;
};

export type Payslip = {
  gross: string;
  employeePension: string;
  employerPension: string;
  taxable: string;
  tax: string;
  net: string;
  /** Kostoja e plotë për punëdhënësin: bruto + pensioni i punëdhënësit */
  employerCost: string;
};

export function calculatePayslip(input: PayslipInput, rules: WageTaxRules): Payslip {
  const gross = round2(new Decimal(input.gross));
  const employeePension = round2(gross.times(input.employeePensionRate).div(100));
  const employerPension = round2(gross.times(input.employerPensionRate).div(100));
  const taxable = gross.minus(employeePension);
  const tax = wageTax(taxable, input.employmentType, rules);
  const net = taxable.minus(tax);
  return {
    gross: gross.toFixed(2),
    employeePension: employeePension.toFixed(2),
    employerPension: employerPension.toFixed(2),
    taxable: taxable.toFixed(2),
    tax: tax.toFixed(2),
    net: net.toFixed(2),
    employerCost: gross.plus(employerPension).toFixed(2),
  };
}

/**
 * Nga paga neto e dëshiruar te bruto (punëdhënësi kryesor ose dytësor). Kërkim binar në cent,
 * pastaj zgjidhet bruto më e vogël që jep të paktën neto-n e kërkuar.
 */
export function grossFromNet(net: Decimal.Value, input: Omit<PayslipInput, 'gross'>, rules: WageTaxRules): Payslip {
  const target = new Decimal(net);
  let lo = 0;
  let hi = Math.ceil(target.times(200).toNumber()) + 100; // në cent
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const p = calculatePayslip({ ...input, gross: new Decimal(mid).div(100) }, rules);
    if (new Decimal(p.net).gte(target)) hi = mid;
    else lo = mid + 1;
  }
  return calculatePayslip({ ...input, gross: new Decimal(lo).div(100) }, rules);
}
