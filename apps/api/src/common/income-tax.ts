import Decimal from 'decimal.js';
import { ruleFor } from '../payroll/payroll-rules';

/**
 * Parapagimet tremujore të tatimit në të ardhura (TAK për shoqëritë, TAP për bizneset individuale).
 *
 * - Afatet: 15 prill, 15 korrik, 15 tetor dhe 15 janar (për tremujorin e katërt); deklarata vjetore deri më 31 mars.
 * - Regjimi sipas fitimit: kësti = 1/4 e 110% të tatimit të vitit të kaluar (pa gjoba e interes), ose sipas fitimit
 *   të vërtetë të vitit deri në fund të tremujorit (viti i parë, ose kur viti i kaluar ishte me humbje).
 * - Regjimi sipas qarkullimit (të ardhura vjetore deri në 30.000 €, me zgjedhje): 3% e të ardhurave bruto të tremujorit
 *   për tregti, transport, bujqësi; 9% për shërbime, profesione, zeje dhe argëtim; minimumi 37,50 € për tremujor me të hyra.
 *
 * Normat dhe kufijtë ruhen këtu me datë, që një ndryshim ligjor të shtohet pa prekur pjesën tjetër.
 * `verified: false` = burimet dytësore nuk përputhen plotësisht; kontrolloje me ATK-në.
 */
export type IncomeTaxRegime = 'corporate' | 'personal' | 'gross_trade' | 'gross_services' | 'exempt';
export type PrepaymentMethod = 'prior_year' | 'actual';

export const INCOME_TAX_REGIMES: {
  key: IncomeTaxRegime; label: string; hint: string; basis: 'profit' | 'gross' | 'none'; rate?: number; minimum?: string; verified: boolean;
}[] = [
  {
    key: 'corporate', label: 'Shoqëri (TAK) · 10% e fitimit', basis: 'profit', rate: 10, verified: true,
    hint: 'SH.P.K., SH.A. dhe personat e tjerë juridikë që tatohen sipas fitimit.',
  },
  {
    key: 'personal', label: 'Biznes individual (TAP) · sipas fitimit', basis: 'profit', verified: true,
    hint: 'Biznesi individual me kontabilitet: fitimi tatohet me shkallët vjetore 0 / 8 / 10%.',
  },
  {
    key: 'gross_trade', label: 'Sipas qarkullimit · 3% (tregti, transport, bujqësi)', basis: 'gross', rate: 3, minimum: '37.50', verified: true,
    hint: 'Për të ardhura vjetore deri në 30.000 €, nëse e ke zgjedhur këtë regjim.',
  },
  {
    key: 'gross_services', label: 'Sipas qarkullimit · 9% (shërbime, profesione, zeje)', basis: 'gross', rate: 9, minimum: '37.50', verified: true,
    hint: 'Për të ardhura vjetore deri në 30.000 €, nëse e ke zgjedhur këtë regjim.',
  },
  { key: 'exempt', label: 'I liruar (p.sh. OJQ pa veprimtari ekonomike)', basis: 'none', verified: true, hint: 'Nuk ka parapagime.' },
];

export const INCOME_TAX_REGIME_KEYS = INCOME_TAX_REGIMES.map((r) => r.key) as [IncomeTaxRegime, ...IncomeTaxRegime[]];
export const regimeInfo = (key: string) => INCOME_TAX_REGIMES.find((r) => r.key === key);

/** Kufiri i qarkullimit vjetor për regjimin sipas qarkullimit. */
export const GROSS_REGIME_LIMIT = '30000.00';
/** Kësti sipas tatimit të vitit të kaluar: 110% e tij, i ndarë në katër. */
export const PRIOR_YEAR_FACTOR = '1.10';

/** Llogaritë: parapagimi (aktiv) dhe detyrimi ndaj ATK-së. */
export const PREPAYMENT_ACCOUNT = '1510';
export const INCOME_TAX_PAYABLE = '2400';

const pad = (n: number) => String(n).padStart(2, '0');

export function quarterRange(year: number, quarter: number) {
  const m1 = (quarter - 1) * 3 + 1;
  const end = new Date(Date.UTC(year, m1 + 2, 0)).toISOString().slice(0, 10);
  return { from: `${year}-${pad(m1)}-01`, to: end };
}

/** Afati: dita 15 e muajit pas tremujorit (për T4: 15 janar i vitit pasues). */
export function prepaymentDue(year: number, quarter: number) {
  return quarter === 4 ? `${year + 1}-01-15` : `${year}-${pad(quarter * 3 + 1)}-15`;
}

/** Deklarata vjetore dhe pagesa e mbetur: 31 mars i vitit pasues. */
export const annualReturnDue = (year: number) => `${year + 1}-03-31`;

const round = (d: Decimal) => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

/** Tatimi vjetor në fitim sipas regjimit (fitimi negativ = 0). */
export function annualProfitTax(regime: IncomeTaxRegime, profit: Decimal.Value, year: number) {
  const p = Decimal.max(new Decimal(profit), 0);
  if (regime === 'corporate') return round(p.mul(10).div(100));
  if (regime !== 'personal') return new Decimal(0);
  // Shkallët vjetore = shkallët mujore të pagave × 12 (0 / 8 / 10% nga 2024; më parë 0 / 4 / 8 / 10%)
  const rule = ruleFor(`${year}-12-31`);
  let tax = new Decimal(0);
  let lower = new Decimal(0);
  for (const b of rule.brackets) {
    const upTo = b.upTo === null ? null : new Decimal(b.upTo).mul(12);
    const upper = upTo === null ? p : Decimal.min(p, upTo);
    if (upper.gt(lower)) tax = tax.plus(upper.minus(lower).mul(b.rate).div(100));
    if (upTo === null || p.lte(upTo)) break;
    lower = upTo;
  }
  return round(tax);
}

/** Tatimi i tremujorit sipas qarkullimit: norma × të ardhurat bruto, por jo më pak se minimumi kur ka të hyra. */
export function grossQuarterTax(regime: IncomeTaxRegime, gross: Decimal.Value) {
  const info = regimeInfo(regime);
  const g = new Decimal(gross);
  if (info?.basis !== 'gross' || g.lte(0)) return new Decimal(0);
  return Decimal.max(round(g.mul(info.rate!).div(100)), info.minimum!);
}

// ---------- Deklarata vjetore ----------

/** Shpenzimi i tatimit në fitim (regjistrohet me deklaratën vjetore). */
export const INCOME_TAX_EXPENSE = '5800';
/** Humbjet barten deri në 4 vjet (jo pas ndryshimit të pronësisë mbi 50%). */
export const LOSS_CARRY_YEARS = 4;
/** Shpenzimet e përfaqësimit zbriten deri në 1% të të hyrave bruto. */
export const REPRESENTATION_LIMIT_PCT = 1;

export type AdjustmentKind = 'fines' | 'representation' | 'nondeductible' | 'exempt_income' | 'deduction';
export const ADJUSTMENT_KINDS: { key: AdjustmentKind; label: string; sign: 1 | -1; hint: string }[] = [
  { key: 'fines', label: 'Gjobat, ndëshkimet dhe kamatat', sign: 1, hint: 'Gjobat, ndëshkimet tatimore dhe pagesat e paligjshme nuk zbriten.' },
  { key: 'representation', label: 'Shpenzimet e përfaqësimit', sign: 1, hint: 'Shëno gjithë shumën; shtohet vetëm pjesa mbi 1% të të hyrave bruto.' },
  { key: 'nondeductible', label: 'Shpenzime të tjera të pazbritshme', sign: 1, hint: 'P.sh. shpenzime pa dokument, shpenzime personale të pronarit.' },
  { key: 'exempt_income', label: 'Të hyra të liruara ose të tatuara përfundimisht', sign: -1, hint: 'Të hyra që nuk tatohen sërish (p.sh. tatuar në burim si përfundimtare).' },
  { key: 'deduction', label: 'Zbritje të tjera të lejuara', sign: -1, hint: 'Zbritje që nuk janë në libër.' },
];
export const ADJUSTMENT_KEYS = ADJUSTMENT_KINDS.map((k) => k.key) as [AdjustmentKind, ...AdjustmentKind[]];
export const adjustmentKind = (key: string) => ADJUSTMENT_KINDS.find((k) => k.key === key);
