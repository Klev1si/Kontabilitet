/**
 * Fiskalizimi i faturave të shitjes.
 *
 * Në fazën 1 Kontabilist nuk është vetë SEF i certifikuar nga ATK. Faturat dërgohen te një
 * SEF/ofrues i certifikuar përmes një adapteri që zbaton `FiscalProvider`. Kur të marrim
 * certifikimin tonë (faza 2), shtohet një adapter që flet drejtpërdrejt me API-në e ATK-së,
 * pa ndryshuar faturat apo librin kontabël.
 *
 * Rregullat:
 * - Fatura lëshohet dhe postohet në libër pavarësisht nga SEF-i; fiskalizimi provohet pas commit-it.
 * - Nëse SEF-i nuk përgjigjet, fatura mbetet `pending`/`failed` dhe provohet sërish (butoni "Fiskalizo").
 * - Fatura e fiskalizuar nuk anulohet; korrigjohet me faturë kreditore.
 */
export const FISCAL_PROVIDER = Symbol('FISCAL_PROVIDER');

export type FiscalParty = { name: string; nui: string | null; fiscalNumber?: string | null; vatNumber: string | null; address: string | null };

export type FiscalInvoiceDocument = {
  invoiceId: string;
  /** Faturë ose faturë kreditore (korrigjuese) */
  type: 'invoice' | 'credit_note';
  number: string;
  /** Për faturën kreditore: numri i faturës që korrigjohet */
  correctsNumber?: string;
  issueDate: string;
  issuedAt: string;
  currency: string;
  seller: FiscalParty;
  buyer: FiscalParty;
  lines: { description: string; unit: string; quantity: string; unitPrice: string; discountPct: string; vatRate: string; net: string; vat: string; gross: string }[];
  /** TVSH sipas normës: { '18': { net, vat }, ... } */
  vatBreakdown: Record<string, { net: string; vat: string }>;
  netTotal: string;
  vatTotal: string;
  grossTotal: string;
};

export type FiscalResult =
  | { ok: true; reference: string; qrUrl?: string }
  | { ok: false; error: string };

export interface FiscalProvider {
  /** Emri që ruhet te fatura, p.sh. "none", "mock", "<emri-i-sef>" */
  readonly name: string;
  /** A është i konfiguruar për të dërguar fatura. Nëse jo, faturat mbeten `pending`. */
  readonly enabled: boolean;
  fiscalizeInvoice(doc: FiscalInvoiceDocument): Promise<FiscalResult>;
}

/** Parazgjedhja: asnjë SEF i lidhur ende. Faturat që kërkojnë fiskalizim mbeten `pending`. */
export class NoFiscalProvider implements FiscalProvider {
  readonly name = 'none';
  readonly enabled = false;
  async fiscalizeInvoice(): Promise<FiscalResult> {
    return { ok: false, error: 'Nuk është lidhur ende asnjë SEF i certifikuar' };
  }
}

/** Vetëm për zhvillim dhe teste: kthen një referencë false, pa thirrur askënd. */
export class MockFiscalProvider implements FiscalProvider {
  readonly name = 'mock';
  readonly enabled = true;
  async fiscalizeInvoice(doc: FiscalInvoiceDocument): Promise<FiscalResult> {
    if (doc.buyer.name.includes('[sef-gabim]')) return { ok: false, error: 'SEF (test): gabim i simuluar' };
    const reference = `TEST-${doc.number}-${doc.invoiceId.slice(0, 8)}`;
    return { ok: true, reference, qrUrl: `https://example.invalid/verify?ref=${encodeURIComponent(reference)}` };
  }
}

export function fiscalProviderFromEnv(env = process.env): FiscalProvider {
  switch ((env.FISCAL_PROVIDER ?? 'none').toLowerCase()) {
    case 'mock':
      if (env.NODE_ENV === 'production') throw new Error('FISCAL_PROVIDER=mock nuk lejohet në prodhim');
      return new MockFiscalProvider();
    case 'none':
      return new NoFiscalProvider();
    default:
      throw new Error(`FISCAL_PROVIDER i panjohur: ${env.FISCAL_PROVIDER}`);
  }
}
