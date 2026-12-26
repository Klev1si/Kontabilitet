export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public issues?: { path: string; message: string }[],
    public stockConfirmation?: string,
    public creditConfirmation?: string,
  ) {
    super(message);
  }
}

/** Thirrje drejt API-së përmes `/api` (rewrite në next.config.ts). */
export async function api<T = unknown>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  const res = await fetch(`/api${path}`, {
    ...rest,
    credentials: 'include',
    headers: { ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}), ...rest.headers },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && typeof window !== 'undefined' && !path.startsWith('/auth/')) {
      const here = window.location.pathname + window.location.search;
      window.location.href = here === '/' ? '/login' : `/login?next=${encodeURIComponent(here)}`;
    }
    // Zyra kërkon verifikimin me dy hapa dhe përdoruesi s'e ka aktivizuar: te Cilësimet.
    if (res.status === 403 && body.code === 'two_factor_setup_required' && typeof window !== 'undefined' && window.location.pathname !== '/settings') {
      window.location.href = '/settings?2fa=required';
    }
    const issues = body.issues as { path: string; message: string }[] | undefined;
    const msg = issues?.length ? issues.map((i) => `${i.path}: ${i.message}`).join('; ') : body.message;
    throw new ApiError(res.status, msg ?? 'Diçka shkoi keq', issues, body.stockConfirmation, body.creditConfirmation);
  }
  return body as T;
}

export async function issueInvoice(businessId: string, id: string) {
  const path = `/businesses/${businessId}/invoices/${id}/issue`;
  const json: {stockConfirmation?:string;creditConfirmation?:string}={};
  for (;;) {
    try {
      await api(path,{method:'POST',json});
      return;
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      if (e.creditConfirmation) {
        if (!window.confirm(e.message)) return;
        json.creditConfirmation=e.creditConfirmation;
      } else if (e.stockConfirmation) {
        if (!window.confirm(e.message+'\n\nNga magazina zbritet vetëm sasia e disponueshme. Kostoja e pjesës që mungon duhet regjistruar veçmas.\n\nLësho faturën e plotë? Nëse anulon, fatura mbetet draft.')) return;
        json.stockConfirmation=e.stockConfirmation;
      } else throw e;
    }
  }
}

/**
 * Formati i numrave në Kosovë: 1.234,50. Nuk përdor Intl me 'sq-XK', sepse disa shfletues
 * nuk e kanë këtë locale dhe shfaqin 1,234.50 (dhe serveri e klienti do jepnin tekst të ndryshëm).
 */
function formatNumber(v: string | number, minDecimals: number, maxDecimals: number) {
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  let [int, dec = ''] = Math.abs(n).toFixed(maxDecimals).split('.');
  dec = dec.replace(/0+$/, '').padEnd(minDecimals, '0');
  int = int.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const sign = n < 0 && Number(`${int.replaceAll('.', '')}.${dec || 0}`) !== 0 ? '-' : '';
  return `${sign}${int}${dec ? `,${dec}` : ''}`;
}

export const eur = (v: string | number) => formatNumber(v, 2, 2);
export const fiscalUnitPrice = (v: string | number) => formatNumber(v, 4, 4);

export type Account = { id: string; code: string; name: string; type: string; isPostable: boolean; isActive: boolean };
export type Business = {
  id: string;
  name: string;
  nui: string | null;
  fiscalNumber?: string | null;
  vatNumber?: string | null;
  address?: string | null;
  municipality?: string | null;
  categoryKey: string;
  vatRegistered: boolean;
  /** Data e regjistrimit në TVSH; bosh = që nga fillimi */
  vatRegisteredFrom?: string | null;
  legalForm?: string | null;
  access?: { role: string; permissions: string[] };
};
export type Category = { key: string; name: string; requiresFiscalization: boolean };
export type EntrySummary = {
  id: string;
  number: number | null;
  date: string;
  description: string;
  status: 'draft' | 'posted';
  source: string;
  reversalOf: string | null;
  total: string;
};
export type Me = {
  id: string;
  email: string;
  fullName: string;
  twoFactorEnabled: boolean;
  /** Zyra e kërkon verifikimin me dy hapa dhe ky përdorues s'e ka ende: sesioni lejon vetëm aktivizimin */
  twoFactorSetupRequired: boolean;
  firms: { id: string; name: string; role: string; requireTwoFactor: boolean }[];
};

export type Partner = {
  farmerType?: 'individual' | 'business' | null;
  farmerNumber?: string | null;
  farmerTaxId?: string | null;
  id: string;
  name: string;
  nui: string | null;
  personalNumber: string | null;
  vatNumber: string | null;
  address: string | null;
  city: string | null;
  email: string | null;
  phone: string | null;
  isCustomer: boolean;
  isSupplier: boolean;
  /** Kodi ISO i shtetit (XK = Kosova) */
  country?: string;
};

export type InvoiceKind = 'sales' | 'purchase';
export type InvoiceStatus = 'draft' | 'issued' | 'cancelled';

export type InvoiceSummary = {
  id: string;
  kind: InvoiceKind;
  status: InvoiceStatus;
  number: string | null;
  issueDate: string;
  dueDate: string | null;
  partnerId: string;
  partnerName: string;
  subtotal: string;
  vatTotal: string;
  total: string;
  /** Faturë e papaguar nga para fillimit (gjendja fillestare) */
  opening: boolean;
  /** Sa është paguar përmes bankës */
  paid: string;
};

export type InvoiceLine = {
  id: string;
  lineNo: number;
  itemId: string | null;
  itemCode: string | null;
  description: string;
  accountId: string;
  accountCode: string;
  accountName: string;
  projectId?: string | null;
  projectCode?: string | null;
  quantity: string;
  unit: string | null;
  unitPrice: string;
  discountPercent: string;
  vatRate: string;
  vatExempt?: boolean;
  vatDeductible?: boolean;
  landed?: boolean;
  net: string;
  vat: string;
  total: string;
};

export type WithholdingCategory = { key: string; label: string; hint: string; rate: string; verified: boolean };

export type Invoice = Omit<InvoiceSummary, 'partnerName'> & {
  stockShortages?: { name: string; missing: string }[];
  notes: string | null;
  /** Tatimi i mbajtur në burim (vetëm blerje) */
  whtCategory: string | null;
  whtRate: string | null;
  whtAmount: string;
  warehouseId: string | null;
  journalEntryId: string | null;
  reversalEntryId: string | null;
  issuedAt: string | null;
  cancelledAt: string | null;
  partner: Partner;
  vatBreakdown: { rate: string; net: string; vat: string }[];
  payments: {
    id: string; amount: string; date: string; bankTransactionId: string | null; cashDocumentId: string | null; cashNumber: string | null;
    creditNoteId: string | null; creditNoteNumber: string | null; withholding: boolean; farmerTax: string | null;
  }[];
  remaining: string;
  lines: (InvoiceLine & { creditedNet: string; returnedQuantity: string })[];
  creditNotes: { id: string; number: string; status: 'issued' | 'cancelled'; issueDate: string; reason: string; returnGoods: boolean; total: string; applied: string; refund: string }[];
  /** Totali i notave të kreditit të lëshuara */
  creditedTotal: string;
};

export const INVOICE_STATUS: Record<InvoiceStatus, { label: string; cls: string }> = {
  draft: { label: 'Draft', cls: 'bg-amber-100 text-amber-800' },
  issued: { label: 'Lëshuar', cls: 'bg-green-100 text-green-800' },
  cancelled: { label: 'Anuluar', cls: 'bg-slate-200 text-slate-600' },
};

/** Fatura e blerjes nuk "lëshohet" nga ne: regjistrohet. */
export const statusLabel = (kind: InvoiceKind, status: InvoiceStatus) =>
  kind === 'purchase' && status === 'issued' ? 'Regjistruar' : INVOICE_STATUS[status].label;

/** Numër me deri në `max` decimale, pa zero të panevojshme (3.000 -> 3). */
export const qty = (v: string | number, max = 3) => formatNumber(v, 0, max);

export type BankAccount = {
  id: string;
  name: string;
  iban: string | null;
  currency: string;
  ledgerAccountId: string;
  ledgerCode: string;
  balance: string;
  unmatched: number;
  lastDate: string | null;
};

export type BankTxStatus = 'unmatched' | 'matched' | 'ignored';

export type BankTransaction = {
  id: string;
  bankAccountId: string;
  date: string;
  /** Pozitive = hyrje, negative = dalje */
  amount: string;
  description: string;
  counterparty: string | null;
  reference: string | null;
  status: BankTxStatus;
  journalEntryId: string | null;
  note: string | null;
  payments: { invoiceId: string; amount: string; number: string; kind: InvoiceKind }[];
  /** `group`: pagesë e vetme për disa fatura të të njëjtit partner */
  suggestions: { invoiceId: string; number: string; partnerName: string; remaining: string; score: number; reasons: string[]; group: boolean }[];
};

export type OpenInvoice = {
  farmerCandidate?: boolean;
  id: string;
  kind: InvoiceKind;
  number: string;
  issueDate: string;
  total: string;
  paid: string;
  remaining: string;
  partnerName: string;
};

export type OpeningLine = { accountId: string; debit: string; credit: string };
export type OpeningInvoice = { kind: InvoiceKind; partnerId: string; number: string; issueDate: string; dueDate: string | null; amount: string };
export type OpeningBalance = {
  status: 'none' | 'draft' | 'posted';
  date: string | null;
  lines: OpeningLine[];
  invoices: OpeningInvoice[];
  journalEntryId: string | null;
  /** Data e regjistrimit më të hershëm (jo fillestar); gjendja nuk mund të jetë pas saj */
  firstEntryDate: string | null;
  paid: { invoiceId: string; number: string | null; paid: string }[];
};

export type CashRegister = { id: string; name: string; ledgerAccountId: string; ledgerCode: string; balance: string; lastDate: string | null };
export type CashKind = 'receipt' | 'payment';
export type CashDocSummary = {
  id: string;
  cashRegisterId: string;
  kind: CashKind;
  status: 'posted' | 'cancelled';
  number: string;
  date: string;
  partnerId: string | null;
  partnerName: string | null;
  person: string | null;
  description: string;
  amount: string;
  /** Numrat e faturave të paguara, të ndarë me presje */
  invoices: string | null;
};
export type CashDoc = Omit<CashDocSummary, 'partnerName' | 'invoices'> & {
  register: { id: string; name: string };
  partner: Partner | null;
  payments: { invoiceId: string; amount: string; number: string; kind: InvoiceKind }[];
  lines: { accountCode: string; accountName: string; debit: string; credit: string; memo: string | null }[];
  entryNumber: number;
  journalEntryId: string;
  reversalEntryId: string | null;
  cancelledAt: string | null;
  createdAt: string;
};
export type CashBook = {
  register: { id: string; name: string };
  from: string;
  to: string;
  opening: string;
  rows: {
    entryId: string; entryNumber: number; date: string; source: string; description: string; inflow: string; outflow: string;
    documentId: string | null; documentNumber: string | null; cancels: boolean; partnerName: string | null; person: string | null; balance: string;
  }[];
  inflow: string;
  outflow: string;
  closing: string;
};
export const CASH_KIND: Record<CashKind, string> = { receipt: 'Mandat arkëtimi', payment: 'Mandat pagese' };

type ReportTotals = { count: number; total: number; tax: number; noTax: number };
/** Raporti i kontrollit të SEF-it (shumat në euro) */
export type ControlReport = {
  transactions?: import('./sef-compare').DailyCoupon[];
  from: string;
  to: string;
  timeZone: string;
  generatedAt: string;
  coupons: { count: number; firstNo: number | null; lastNo: number | null };
  byType: { sale: ReportTotals; return: ReportTotals; cancel: ReportTotals };
  net: { total: number; tax: number; noTax: number };
  byTaxRate: { letter: string; base: number; tax: number }[];
  byPayment: { type: string; amount: number }[];
  byStatus: { sent: number; pending: number; rejected: number };
  days: { date: string; sales: number; returns: number; cancels: number; net: number; count: number }[];
  integrity: { checked: number; invalidSignatures: number[]; gaps: number[]; ok: boolean };
};

/** Verifikimi i zinxhirit hash të regjistrit të auditimit */
export type AuditVerify = { ok: boolean; checked: number; lastSeq: number | null; brokenSeq: number | null; reason: string | null; verifiedAt: string };

export async function download(path: string, fallbackName = 'skedari.xlsx') {
  const res = await fetch(`/api${path}`, { credentials: 'include' });
  if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => ({}))).message ?? 'Shkarkimi dështoi');
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
type BookSum = { gross: string; employeePension: string; employerPension: string; taxable: string; tax: string; net: string };
export type PayrollBook = {
  year: number;
  employees: { employeeId: string; fullName: string; personalNo: string; months: Record<string, string>; sum: BookSum }[];
  months: (BookSum & { month: number })[];
  total: BookSum;
};
export const MONTHS = ['Janar', 'Shkurt', 'Mars', 'Prill', 'Maj', 'Qershor', 'Korrik', 'Gusht', 'Shtator', 'Tetor', 'Nëntor', 'Dhjetor'];
