import Decimal from 'decimal.js';

/**
 * Kufiri i pagesave me para në dorë mes bizneseve dhe individëve (Vendimi i Qeverisë Nr. 19/2026,
 * në fuqi nga 1 qershori 2026). Ruhet me datë fillimi, që një ndryshim i ri të shtohet këtu pa ndryshuar kodin tjetër.
 */
export const CASH_LIMITS: { from: string; amount: string; basis: string }[] = [
  { from: '2026-06-01', amount: '2000.00', basis: 'Vendimi Nr. 19/2026' },
];

/** Kufiri në fuqi më `date` (YYYY-MM-DD), ose null kur s'ka kufi. */
export function cashLimitOn(date: string) {
  let found: (typeof CASH_LIMITS)[number] | null = null;
  for (const l of CASH_LIMITS) if (l.from <= date) found = l;
  return found;
}

export const fmtEur = (v: Decimal.Value) => {
  const [i, d] = new Decimal(v).toFixed(2).split('.');
  return `${i.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${d} €`;
};
