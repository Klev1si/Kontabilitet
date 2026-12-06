import type { Partner } from './api';

export type CreditNoteStatus = 'issued' | 'cancelled';

export type CreditNoteSummary = {
  id: string;
  /** Shitje: nota jonë për blerësin. Blerje: nota e furnitorit. */
  kind: 'sales' | 'purchase';
  /** Shitje: NK-2026-0001. Blerje: numri i dokumentit të furnitorit. */
  number: string;
  status: CreditNoteStatus;
  issueDate: string;
  invoiceId: string;
  invoiceNumber: string;
  partnerId: string;
  partnerName: string;
  reason: string;
  returnGoods: boolean;
  subtotal: string;
  vatTotal: string;
  total: string;
  /** Sa uli borxhin e faturës */
  applied: string;
  /** Sa i kthehet klientit (2120) */
  refund: string;
};

export type CreditNote = Omit<CreditNoteSummary, 'invoiceNumber' | 'partnerName'> & {
  warehouseId: string | null;
  journalEntryId: string;
  reversalEntryId: string | null;
  cancelledAt: string | null;
  partner: Partner;
  invoice: { id: string; number: string; issueDate: string; total: string };
  vatRegistered: boolean;
  lines: {
    id: string; lineNo: number; invoiceLineId: string; description: string; accountCode: string; accountName: string; itemCode: string | null;
    quantity: string; unit: string | null; unitPrice: string; discountPercent: string; vatRate: string; net: string; vat: string; total: string;
  }[];
  vatBreakdown: { rate: string; net: string; vat: string }[];
  stockDocument: { id: string; number: string; status: 'posted' | 'cancelled'; warehouseName: string } | null;
};

export const CREDIT_NOTE_STATUS: Record<CreditNoteStatus, { label: string; cls: string }> = {
  issued: { label: 'Lëshuar', cls: 'bg-green-100 text-green-800' },
  cancelled: { label: 'Anuluar', cls: 'bg-slate-200 text-slate-600' },
};
