import Decimal from 'decimal.js';

/** Kategoritë tatimore me normat lineare vjetore të paracaktuara (të verifikohen me ligjin në fuqi). */
export const TAX_CATEGORIES = [
  { key: 'buildings', name: 'Ndërtesat', rate: '5' },
  { key: 'machinery', name: 'Makineritë dhe impiantet', rate: '10' },
  { key: 'vehicles', name: 'Automjetet', rate: '20' },
  { key: 'computers', name: 'Pajisjet kompjuterike', rate: '20' },
  { key: 'furniture', name: 'Mobiljet dhe pajisjet e zyrës', rate: '20' },
  { key: 'other', name: 'Asete të tjera', rate: '20' },
] as const;
export type TaxCategory = (typeof TAX_CATEGORIES)[number]['key'];
export const TAX_CATEGORY_KEYS = TAX_CATEGORIES.map((c) => c.key) as [TaxCategory, ...TaxCategory[]];

/** Muaji si numër i vazhdueshëm: 2026-03 → 2026 × 12 + 2. */
export const monthIndex = (iso: string) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1;
export const monthStart = (idx: number) => `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}-01`;
export const monthEndOf = (idx: number) => new Date(Date.UTC(Math.floor(idx / 12), (idx % 12) + 1, 0)).toISOString().slice(0, 10);
export const firstOfNextMonth = (iso: string) => monthStart(monthIndex(iso) + 1);

export type AssetTerms = { cost: string; salvage: string; openingAccumulated: string; lifeMonths: number; depreciationStart: string };

/** Vlera që amortizohet në regjistër (pa amortizimin e sjellë nga gjendja fillestare). */
export const depreciable = (a: AssetTerms) => new Decimal(a.cost).minus(a.salvage).minus(a.openingAccumulated);

/**
 * Amortizimi i regjistrit i akumuluar deri në fund të muajit `idx` (përfshirë): linear, i rrumbullakosur në cent mbi shumën
 * kumulative, kështu që muajt e veçantë nuk grumbullojnë gabime dhe muaji i fundit mbyll saktë vlerën.
 */
export function targetThrough(a: AssetTerms, idx: number): Decimal {
  const k = idx - monthIndex(a.depreciationStart) + 1;
  if (k <= 0) return new Decimal(0);
  if (k >= a.lifeMonths) return depreciable(a);
  return depreciable(a).times(k).div(a.lifeMonths).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/** Amortizimi që mbetet për t'u postuar deri në muajin `idx`, duke ditur sa është postuar dhe deri kur. */
export function dueThrough(a: AssetTerms, idx: number, posted: Decimal, lastMonth: number | null) {
  const from = Math.max(lastMonth === null ? -Infinity : lastMonth + 1, monthIndex(a.depreciationStart));
  const amount = targetThrough(a, idx).minus(posted);
  if (from > idx || amount.lte(0)) return null;
  return { fromMonth: monthStart(from), toMonth: monthStart(idx), amount };
}

/** Plani i plotë mujor: [muaji, amortizimi, i akumuluar, vlera neto]. */
export function schedule(a: AssetTerms) {
  const start = monthIndex(a.depreciationStart);
  const rows: { month: string; amount: string; accumulated: string; bookValue: string }[] = [];
  let prev = new Decimal(0);
  for (let i = 0; i < a.lifeMonths; i++) {
    const t = targetThrough(a, start + i);
    const acc = t.plus(a.openingAccumulated);
    rows.push({ month: monthStart(start + i), amount: t.minus(prev).toFixed(2), accumulated: acc.toFixed(2), bookValue: new Decimal(a.cost).minus(acc).toFixed(2) });
    prev = t;
  }
  return rows;
}

/**
 * Amortizimi tatimor linear për vitin: kosto × norma × muajt e mbajtjes / 12, nga muaji i blerjes deri te muaji i nxjerrjes,
 * pa e kaluar koston bashkë me vitet e mëparshme.
 */
export function taxDepreciation(cost: string, ratePct: string, acquisitionDate: string, disposedAt: string | null, year: number) {
  const first = monthIndex(acquisitionDate);
  const last = disposedAt ? monthIndex(disposedAt) : Infinity;
  const held = (from: number, to: number) => Math.max(0, Math.min(to, last) - Math.max(from, first) + 1);
  const perMonth = new Decimal(cost).times(ratePct).div(1200);
  const before = Decimal.min(new Decimal(cost), perMonth.times(held(-Infinity, year * 12 - 1))).toDecimalPlaces(2);
  const months = held(year * 12, year * 12 + 11);
  const amount = Decimal.min(new Decimal(cost).minus(before), perMonth.times(months)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  return { months, before: before.toFixed(2), amount: amount.toFixed(2), after: before.plus(amount).toFixed(2) };
}
