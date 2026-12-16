export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public issues?: { path: string; message: string }[],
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
      window.location.href = '/login';
    }
    const issues = body.issues as { path: string; message: string }[] | undefined;
    const msg = issues?.length ? issues.map((i) => `${i.path}: ${i.message}`).join('; ') : body.message;
    throw new ApiError(res.status, msg ?? 'Diçka shkoi keq', issues);
  }
  return body as T;
}

/**
 * Formatim i qëndrueshëm i shumave (1,234.56). Nuk përdor Intl me 'sq-XK', sepse Node dhe shfletuesit
 * kanë të dhëna të ndryshme lokale për të dhe faqja jepte numra të ndryshëm në server e në klient.
 */
export const eur = (v: string | number) => {
  const n = Number(v);
  const [int, frac] = Math.abs(n).toFixed(2).split('.');
  return `${n < 0 ? '-' : ''}${int.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${frac}`;
};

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
export type Me = { id: string; email: string; fullName: string; firms: { id: string; name: string; role: string }[] };

export type Partner = {
  id: string;
  kind: 'customer' | 'supplier' | 'both';
  name: string;
  nui: string | null;
  vatNumber: string | null;
  address: string | null;
  municipality: string | null;
  email: string | null;
  phone: string | null;
  isActive: boolean;
};

export type InvoiceKind = 'sale' | 'purchase';
export type FiscalStatus = 'not_required' | 'pending' | 'fiscalized' | 'failed';

export type InvoiceSummary = {
  id: string;
  kind: InvoiceKind;
  status: 'draft' | 'issued' | 'cancelled';
  number: string | null;
  issueDate: string;
  dueDate: string | null;
  partnerId: string;
  partnerName: string;
  netTotal: string;
  vatTotal: string;
  grossTotal: string;
  fiscalStatus: FiscalStatus;
  isCreditNote: boolean;
  creditNoteOf: string | null;
  /** Sa është paguar, sa është kredituar dhe sa mbetet (vetëm faturat e lëshuara, jo kreditoret) */
  paid: string;
  credited: string;
  balance: string;
};

export type InvoiceLine = {
  id: string;
  lineNo: number;
  description: string;
  unit: string;
  quantity: string;
  unitPrice: string;
  discountPct: string;
  vatRate: string;
  vatExemptionReason: string | null;
  ediZeroCode: string | null;
  accountId: string;
  accountCode: string;
  accountName: string;
  itemId: string | null;
  itemCode: string | null;
  warehouseId: string | null;
  warehouseName: string | null;
  net: string;
  vat: string;
  gross: string;
};

export type Invoice = InvoiceSummary & {
  notes: string | null;
  partner: Partner;
  lines: InvoiceLine[];
  journalEntryId: string | null;
  cancelEntryId: string | null;
  cancelReason: string | null;
  fiscalProvider: string | null;
  fiscalReference: string | null;
  fiscalQrUrl: string | null;
  fiscalError: string | null;
  fiscalizedAt: string | null;
  issuedAt: string | null;
  cancelledAt: string | null;
  creditNotes: { id: string; number: string | null; status: InvoiceSummary['status']; issueDate: string; grossTotal: string }[];
  original?: { id: string; number: string | null; grossTotal: string; credited: string; fiscalStatus: FiscalStatus };
  payments: { id: string; date: string; amount: string; status: 'posted' | 'cancelled'; reference: string | null }[];
  paymentMethod: PaymentMethod;
  paperCouponNo: string | null;
  paperSoldAt: string | null;
  coupons: FiscalCoupon[];
};

export type PaymentMethod = 'cash' | 'card' | 'voucher' | 'cheque' | 'other';
export const PAYMENT_METHOD: Record<PaymentMethod, string> = {
  cash: 'Para në dorë', card: 'Kartelë', voucher: 'Kupon/voucher', cheque: 'Çek', other: 'Tjetër (transfer bankar, me afat)',
};

export type FiscalCoupon = {
  id: string;
  couponNo: number;
  type: 'sale' | 'cancel' | 'return';
  referenceCouponNo: number | null;
  verificationNo: string;
  env: 'test' | 'prod';
  issuedAt: string;
  qrCode: string;
  status: 'pending' | 'sent' | 'rejected';
  transactionNo: string | null;
  reason: string | null;
  lastError: string | null;
  /** Sa herë është printuar; çdo printim pas të parit është kopje */
  printCount: number;
};
export const COUPON_TYPE: Record<FiscalCoupon['type'], string> = { sale: 'Shitje', cancel: 'Anulim', return: 'Kthim' };
export const COUPON_STATUS: Record<FiscalCoupon['status'], { label: string; cls: string }> = {
  pending: { label: 'Në pritje', cls: 'bg-amber-100 text-amber-800' },
  sent: { label: 'Fiskalizuar', cls: 'bg-green-100 text-green-800' },
  rejected: { label: 'Refuzuar nga ATK', cls: 'bg-red-100 text-red-700' },
};

export type FiscalDevice = {
  id?: string;
  env: 'test' | 'prod';
  fiscalizationNo: string;
  branchId: string;
  posId: string;
  applicationId: string;
  location: string;
  itemType: string;
  atkBusinessName?: string | null;
  publicKeyPem?: string | null;
  certificatePem?: string | null;
  onboardedAt?: string | null;
  hasKey?: boolean;
  provider?: string;
};

export type PaymentKind = 'receipt' | 'disbursement';
export type PaymentSummary = {
  id: string;
  kind: PaymentKind;
  status: 'posted' | 'cancelled';
  date: string;
  amount: string;
  partnerId: string;
  partnerName: string;
  reference: string | null;
  moneyAccountCode: string;
  moneyAccountName: string;
  allocated: string;
  unallocated: string;
};
export type Payment = PaymentSummary & {
  notes: string | null;
  journalEntryId: string | null;
  cancelReason: string | null;
  allocations: { id: string; invoiceId: string; amount: string; number: string | null; issueDate: string; grossTotal: string }[];
};

export const INVOICE_STATUS: Record<InvoiceSummary['status'], { label: string; cls: string }> = {
  draft: { label: 'Draft', cls: 'bg-amber-100 text-amber-800' },
  issued: { label: 'Lëshuar', cls: 'bg-green-100 text-green-800' },
  cancelled: { label: 'Anuluar', cls: 'bg-slate-200 text-slate-600 line-through' },
};

export const FISCAL_STATUS: Record<FiscalStatus, { label: string; cls: string }> = {
  not_required: { label: '—', cls: 'text-slate-400' },
  pending: { label: 'Në pritje', cls: 'bg-amber-100 text-amber-800' },
  fiscalized: { label: 'Fiskalizuar', cls: 'bg-green-100 text-green-800' },
  failed: { label: 'Dështoi', cls: 'bg-red-100 text-red-700' },
};

export const qty = (v: string | number) => String(Number(v));

export type AuthEvent = { id: string; kind: 'register' | 'login' | 'login_failed' | 'logout' | 'password_changed'; email: string; ip: string | null; userAgent: string | null; at: string };
export const AUTH_EVENT: Record<AuthEvent['kind'], string> = {
  register: 'Regjistrim i llogarisë',
  login: 'Hyrje',
  login_failed: 'Hyrje e dështuar',
  logout: 'Dalje',
  password_changed: 'Ndryshim i fjalëkalimit',
};

type ReportTotals = { count: number; total: number; tax: number; noTax: number };
/** Raporti i kontrollit të SEF-it (shumat në euro) */
export type ControlReport = {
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

/** Shkarkon një skedar nga API-ja (p.sh. Excel) me emrin që jep serveri. */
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

// ---------- Pagat ----------

export type EmploymentType = 'primary' | 'secondary';
export type Employee = {
  id: string;
  firstName: string;
  lastName: string;
  personalNo: string;
  position: string | null;
  startDate: string;
  endDate: string | null;
  employmentType: EmploymentType;
  grossSalary: string;
  employeePensionRate: string;
  employerPensionRate: string;
  iban: string | null;
  isActive: boolean;
};
export type PayrollStatus = 'draft' | 'posted' | 'cancelled';
export type PayrollRunSummary = {
  id: string;
  year: number;
  month: number;
  status: PayrollStatus;
  postingDate: string;
  gross: string;
  employeePension: string;
  employerPension: string;
  tax: string;
  net: string;
  netPaid: boolean;
  taxesPaid: boolean;
  employeeCount: number;
};
export type PayrollLine = {
  id: string;
  employeeId: string;
  fullName: string;
  personalNo: string;
  employmentType: EmploymentType;
  gross: string;
  employeePensionRate: string;
  employerPensionRate: string;
  employeePension: string;
  employerPension: string;
  taxable: string;
  tax: string;
  net: string;
};
export type TaxBand = { upTo: number | null; rate: number };
export type WageTaxRules = { from: string; primary: TaxBand[]; secondaryRate: number };
export type PayrollRun = Omit<PayrollRunSummary, 'netPaid' | 'taxesPaid' | 'employeeCount'> & {
  monthName: string;
  notes: string | null;
  journalEntryId: string | null;
  netPaidEntryId: string | null;
  taxesPaidEntryId: string | null;
  cancelReason: string | null;
  employerCost: string;
  dueToAtk: string;
  rules: WageTaxRules;
  lines: PayrollLine[];
};
export type Payslip = { gross: string; employeePension: string; employerPension: string; taxable: string; tax: string; net: string; employerCost: string; rules: WageTaxRules };
type BookSum = { gross: string; employeePension: string; employerPension: string; taxable: string; tax: string; net: string };
export type PayrollBook = {
  year: number;
  employees: { employeeId: string; fullName: string; personalNo: string; months: Record<string, string>; sum: BookSum }[];
  months: (BookSum & { month: number })[];
  total: BookSum;
};
export const MONTHS = ['Janar', 'Shkurt', 'Mars', 'Prill', 'Maj', 'Qershor', 'Korrik', 'Gusht', 'Shtator', 'Tetor', 'Nëntor', 'Dhjetor'];

// ---------- Stoku ----------

export type ItemKind = 'goods' | 'service';
export type Item = {
  id: string;
  code: string;
  name: string;
  kind: ItemKind;
  unit: string;
  barcode: string | null;
  salePrice: string | null;
  vatRate: string;
  inventoryAccountId: string | null;
  cogsAccountId: string | null;
  revenueAccountId: string | null;
  expenseAccountId: string | null;
  minQuantity: string | null;
  isActive: boolean;
  /** Gjendja aktuale (vetëm mallrat) */
  quantity?: string | null;
  value?: string | null;
};
export const ITEM_KIND: Record<ItemKind, string> = { goods: 'Mall', service: 'Shërbim' };

export type Warehouse = { id: string; code: string; name: string; isActive: boolean };

export type StockBalances = {
  date: string | null;
  warehouseId: string | null;
  items: {
    itemId: string; code: string; name: string; unit: string; minQuantity: string | null;
    quantity: string; value: string; averageCost: string | null; belowMinimum: boolean;
    warehouses: { warehouseId: string; name: string; quantity: string; value: string }[];
  }[];
  totalValue: string;
  ledger: { accounts: { code: string; name: string; balance: string }[]; balance: string; difference: string } | null;
};

export type StockCard = {
  item: Item;
  from: string | null;
  to: string | null;
  opening: { quantity: string; value: string };
  closing: { quantity: string; value: string };
  moves: {
    id: string; date: string; source: string; sourceLabel: string; isReversal: boolean; warehouseName: string;
    invoiceId: string | null; documentId: string | null; reference: string | null; partnerName: string | null;
    quantityIn: string | null; quantityOut: string | null; value: string; unitCost: string | null;
    balanceQuantity: string; balanceValue: string;
  }[];
};

export type StockDocumentKind = 'opening' | 'adjustment' | 'transfer';
export const STOCK_DOCUMENT_KIND: Record<StockDocumentKind, string> = {
  opening: 'Gjendja fillestare', adjustment: 'Rregullim (inventarizim)', transfer: 'Transferim',
};
export type StockDocumentSummary = {
  id: string; kind: StockDocumentKind; number: string; date: string; status: 'posted' | 'cancelled'; notes: string | null;
  warehouseId: string; warehouseName: string; toWarehouseName: string | null; lineCount: number; value: string;
};
export type StockDocument = Omit<StockDocumentSummary, 'lineCount' | 'value'> & {
  toWarehouseId: string | null;
  counterAccount: { code: string; name: string } | null;
  journalEntryId: string | null;
  cancelEntryId: string | null;
  cancelReason: string | null;
  cancelledAt: string | null;
  lines: { itemId: string; code: string; name: string; unit: string; quantity: string; value: string; unitCost: string }[];
};

// ---------- Banka ----------

export type BankField = 'date' | 'valueDate' | 'description' | 'counterparty' | 'counterpartyAccount' | 'reference' | 'debit' | 'credit' | 'amount' | 'direction' | 'balance';
export type BankMapping = {
  headerRow: number;
  columns: Partial<Record<Exclude<BankField, 'description'>, number>> & { description?: number[] };
  dateOrder: 'dmy' | 'mdy' | 'ymd';
  decimal: ',' | '.';
};
export type BankParsedLine = {
  date: string;
  valueDate?: string;
  description: string;
  counterparty?: string;
  counterpartyAccount?: string;
  reference?: string;
  amount: string;
  balance?: string;
  sourceRow: number;
};
export type BankPreview = {
  format: 'csv' | 'xlsx' | 'mt940';
  headers: string[];
  sample: string[][];
  mapping?: BankMapping;
  lines: BankParsedLine[];
  skipped: { row: number; reason: string }[];
  openingBalance?: string;
  closingBalance?: string;
  warnings: string[];
  duplicates: number;
  alreadyImported?: string;
};
export type BankSuggestion =
  | { type: 'payment'; score: number; reason: string; paymentId: string; partnerName: string; date: string }
  | { type: 'new_payment'; score: number; reason: string; partnerId: string; partnerName: string; allocations: { invoiceId: string; number: string | null; amount: string }[]; advance: string }
  | { type: 'entry'; score: number; reason: string; accountId: string; accountCode: string; accountName: string };
export type BankLine = {
  id: string;
  lineNo: number;
  date: string;
  valueDate: string | null;
  description: string;
  counterparty: string | null;
  counterpartyAccount: string | null;
  reference: string | null;
  amount: string;
  balance: string | null;
  status: 'open' | 'reconciled' | 'ignored';
  paymentId: string | null;
  createdPayment: boolean;
  journalEntryId: string | null;
  ignoreReason: string | null;
  payment?: { id: string; partnerName: string; kind: PaymentKind; date: string };
  suggestions: BankSuggestion[];
};
export type BankStatementSummary = {
  id: string;
  fileName: string;
  format: string;
  dateFrom: string;
  dateTo: string;
  openingBalance: string | null;
  closingBalance: string | null;
  lineCount: number;
  skippedDuplicates: number;
  createdAt: string;
  moneyAccountId: string;
  moneyAccountCode: string;
  moneyAccountName: string;
  open: number;
  reconciled: number;
  ignored: number;
};
export type BankStatement = Omit<BankStatementSummary, 'open' | 'reconciled' | 'ignored'> & {
  ledgerBalance: string;
  difference: string | null;
  lines: BankLine[];
  autoCount: number;
};
/** Pikët nga të cilat sugjerimi konfirmohet me "Konfirmo të sigurtat" (si në API) */
export const BANK_AUTO_SCORE = 80;
