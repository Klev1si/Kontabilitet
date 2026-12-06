import type { InvoiceKind } from './api';

export type ReportLine = { accountId: string | null; code: string; name: string; amount: string; previous?: string };
export type ReportGroup = { key: string; label: string; lines: ReportLine[]; total: string; previous?: string };

export type IncomeStatement = {
  from: string; to: string; previousFrom: string | null; previousTo: string | null;
  groups: ReportGroup[]; grossProfit: string; netResult: string; previousGrossProfit?: string; previousNetResult?: string;
};

export type BalanceSheet = {
  date: string; assets: ReportGroup[]; liabilities: ReportGroup[]; equity: ReportGroup[];
  totalAssets: string; totalLiabilitiesAndEquity: string; balanced: boolean;
};

export type AccountLedger = {
  account: { id: string; code: string; name: string; type: string };
  from: string; to: string; opening: string; closing: string; totalDebit: string; totalCredit: string;
  lines: { entryId: string; number: number; date: string; source: string; description: string; memo: string | null; debit: string; credit: string; balance: string }[];
};

export type PartnerStatement = {
  partner: { id: string; name: string; nui: string | null; address: string | null; city: string | null };
  kind: InvoiceKind; from: string; to: string; opening: string; closing: string; totalCharge: string; totalSettle: string;
  lines: { date: string; type: 'invoice' | 'opening' | 'cancellation' | 'payment'; invoiceId: string; number: string; reference: string | null; charge: string; settle: string; balance: string }[];
};

export type AgingBucket = 'current' | 'd30' | 'd60' | 'd90' | 'older';
export type Aging = {
  kind: InvoiceKind; date: string;
  buckets: { key: AgingBucket; label: string }[];
  partners: {
    partnerId: string; partnerName: string; total: string; buckets: Record<AgingBucket, string>;
    invoices: { id: string; number: string; issueDate: string; dueDate: string | null; total: string; remaining: string; daysOverdue: number; bucket: AgingBucket }[];
  }[];
  totals: Record<AgingBucket, string>; total: string; ledgerAccount: string; ledgerBalance: string; difference: string;
};

export const today = () => new Date().toISOString().slice(0, 10);
export const yearStart = () => `${new Date().getFullYear()}-01-01`;
/** Data në formatin 31.12.2026 */
export const dmy = (d: string) => d.split('-').reverse().join('.');
