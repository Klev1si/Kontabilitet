export type FiscalEnv = 'simulation' | 'test' | 'production';
export type FiscalStatus = 'pending' | 'sent' | 'rejected';
export type TaxCode = 'exempt' | '0' | '8' | '18';
export type PaymentKind = 'cash' | 'card' | 'voucher' | 'cheque' | 'crypto' | 'other';

export const ENV_LABEL: Record<FiscalEnv, string> = { simulation: 'Simulim', test: 'Test (ATK)', production: 'Prodhim (ATK)' };
export const STATUS_LABEL: Record<FiscalStatus, string> = { pending: 'Në pritje', sent: 'Dërguar', rejected: 'Refuzuar' };
export const STATUS_CLASS: Record<FiscalStatus, string> = {
  pending: 'bg-amber-100 text-amber-800', sent: 'bg-green-100 text-green-800', rejected: 'bg-red-100 text-red-800',
};
export const TAX_LABEL: Record<TaxCode, string> = { '18': '18%', '8': '8%', '0': '0%', exempt: 'E përjashtuar' };
export const TAX_LETTER: Record<TaxCode, string> = { exempt: 'A', '0': 'C', '8': 'D', '18': 'E' };
export const PAYMENT_LABEL: Record<PaymentKind, string> = {
  cash: 'Para në dorë', card: 'Kartelë', voucher: 'Kupon / voucher', cheque: 'Çek', crypto: 'Kriptovalutë', other: 'Tjetër',
};

export type KeyStore = 'local' | 'aws-kms';
export const KEY_STORE_LABEL: Record<KeyStore, string> = { local: 'Çelës lokal i enkriptuar', 'aws-kms': 'AWS KMS' };

type CatalogEntry = { id: number; code: string; label: string };
export type FiscalSettings = { catalog?: { units: CatalogEntry[]; categories: CatalogEntry[] }; environment: FiscalEnv; fiscalizationNo: string | null; applicationId: string | null; keyStore?: KeyStore; cameraScanner?: boolean };

export type FiscalDevice = {
  certificate?: { status: string; blocked: boolean; label: string; expiresAt: string | null };
  id: string; name: string; environment: FiscalEnv; branchId: number; posId: number; location: string; active: boolean;
  cashRegisterId: string; cashRegisterName: string; revenueAccountId: string; revenueAccountCode: string; hasCertificate: boolean; createdAt: string; keyStore: KeyStore;
};

export type CouponType = 'sale' | 'cancel' | 'return';
export type CouponRef = { id: string; couponNo: number; type: CouponType; date: string; total: string; status: FiscalStatus };

export type TaxGroup = { tax: TaxCode; letter: string; gross: string; net: string; vat: string };
export type Payment = { kind: PaymentKind; amount: string };

export type CouponSummary = {
  id: string; couponNo: number; type: CouponType; environment: FiscalEnv; issuedAt: string; date: string; operator: string;
  deviceName: string; total: string; totalTax: string; payments: Payment[]; status: FiscalStatus; transactionNo: string | null;
  lastError: string | null; referenceNo: number | null; cancelledBy: number | null; returnedTotal: string | null;
  source?: 'backup' | 'offline' | null;
};

export type Coupon = {
  dailyNo: number; printed: boolean; issuedOffline: boolean; operatorCode: string; cancellationReason: string | null;
  receiptHeader: { name: string; nui: string | null; address: string | null; municipality: string | null;
    vatNumber: string | null; location: string; branchId: number; posId: number } | null;
  id: string; couponNo: number; type: CouponType; environment: FiscalEnv; verificationNo: string; issuedAt: string; date: string;
  operator: string; total: string; totalTax: string; totalNoTax: string; totalDiscount: string; taxGroups: TaxGroup[]; payments: Payment[]; qrCode: string;
  status: FiscalStatus; transactionNo: string | null; attempts: number; lastError: string | null; sentAt: string | null; journalEntryId: string;
  device: { name: string; branchId: number; posId: number; location: string };
  items: {
    id: string; categoryId?: number; lineNo: number; name: string; unit: string; quantity: string; unitPrice: string; total: string; tax: TaxCode; itemId: string | null; discountPercent: string; discount: string;
    /** Vetëm te kuponi i shitjes */
    returnedQuantity?: string; returnedTotal?: string;
  }[];
  reference: CouponRef | null; cancelledBy: CouponRef | null; returns: CouponRef[]; returnedTotal: string;
  stockDocument: { id: string; number: string; status: string } | null;
  related: CouponRef | null;
};

export type DailyAgg = {
  sales: number; cancels: number; returns: number; pending: number; firstNo: number | null; lastNo: number | null; total: string; totalDiscount: string;
  byTax: { tax: TaxCode; gross: string; net: string; vat: string }[]; byPayment: Payment[];
};
export type DailyReport = { date: string; devices: (DailyAgg & { deviceId: string; deviceName: string })[]; totals: DailyAgg };

/** Data e sotme në Kosovë (jo në UTC). */
export const kosovoToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Belgrade' }).format(new Date());
export const kosovoTime = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Belgrade', dateStyle: 'short', timeStyle: 'medium' }).format(new Date(iso));
