import { MONTHS } from './payroll';

export type TaxCategory = { key: string; name: string; rate: string };

export type Asset = {
  id: string; number: number; label: string; name: string; accountId: string; account?: { code: string; name: string };
  acquisitionDate: string; cost: string; salvage: string; lifeMonths: number; depreciationStart: string; openingAccumulated: string;
  taxCategory: string; taxRate: string; notes: string | null; status: 'active' | 'disposed'; disposedAt: string | null;
  disposalEntryId: string | null; posted: string; accumulated: string; bookValue: string; remaining: string; monthly: string;
  depreciatedThrough: string | null; endMonth: string; fullyDepreciated: boolean;
};

export type LedgerCheck = { ok: boolean; accounts: { code: string; name: string; ledger: string; register: string; difference: string }[] };

export type AssetRegister = {
  assets: Asset[];
  totals: { cost: string; accumulated: string; bookValue: string };
  ledgerCheck: LedgerCheck;
  nextRun: { year: number; month: number } | null;
};

export type AssetDetail = Asset & {
  schedule: { month: string; amount: string; accumulated: string; bookValue: string }[];
  postings: { fromMonth: string; toMonth: string; amount: string; runId: string | null; entryNumber: number | null; entryId: string }[];
  disposal: { id: string; number: number | null; description: string } | null;
};

export type RunLine = { assetId: string; label: string; name: string; fromMonth: string; toMonth: string; amount: string };
export type RunPreview = { year: number; month: number; entryDate: string; blocked: string | null; lines: RunLine[]; total: string };
export type RunSummary = {
  id: string; year: number; month: number; status: 'posted' | 'cancelled'; total: string; journalEntryId: string;
  entryNumber: number | null; createdByName: string; assetCount: number; createdAt: string;
};

export type TaxReport = {
  year: number;
  assets: { id: string; number: number; name: string; taxCategory: string; taxRate: string; cost: string; acquisitionDate: string;
    disposedAt: string | null; lowValue: boolean; book: string; months: number; before: string; amount: string; after: string }[];
  categories: (TaxCategory & { count: number; cost: string; tax: string; book: string; taxAccumulated: string })[];
  totals: { tax: string; book: string; difference: string };
};

/** "2026-03-01" → "Mars 2026" */
export const monthLabel = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
/** Interval muajsh: "Shkurt – Mars 2026" ose "Mars 2026" */
export function monthRange(from: string, to: string) {
  if (from === to) return monthLabel(from);
  return from.slice(0, 4) === to.slice(0, 4) ? `${MONTHS[Number(from.slice(5, 7)) - 1]} – ${monthLabel(to)}` : `${monthLabel(from)} – ${monthLabel(to)}`;
}
export const assetNo = (n: number) => `AF-${String(n).padStart(4, '0')}`;
/** Jeta në vite dhe muaj: 36 → "3 vjet", 30 → "2 vjet e 6 muaj" */
export function lifeLabel(m: number) {
  const y = Math.floor(m / 12), r = m % 12;
  const ys = y ? `${y} ${y === 1 ? 'vit' : 'vjet'}` : '';
  const ms = r ? `${r} ${r === 1 ? 'muaj' : 'muaj'}` : '';
  return [ys, ms].filter(Boolean).join(' e ');
}
