import Decimal from 'decimal.js';
import { createHash, randomUUID } from 'node:crypto';
import type { StatementRow } from './statement-parsers';

/** Të dhënat e lidhjes që i duhen bankës (tokeni është dekriptuar më parë). */
export type ConnectionAuth = { externalAccountId: string; consentId: string | null; accessToken: string | null };
export type LinkInput = { iban: string | null; consentId: string | null; accessToken: string | null };
export type Linked = { externalAccountId: string; iban: string | null; consentValidUntil: string | null };

export class BankConnectorError extends Error {
  /** `auth`: pëlqimi ka skaduar ose është tërhequr: lidhja duhet ripërtërirë nga përdoruesi. */
  constructor(message: string, readonly kind: 'auth' | 'temporary' | 'invalid' = 'temporary') {
    super(message);
  }
}

/**
 * Një burim i transaksioneve bankare. Rreshtat kthehen në të njëjtin format si importi i skedarëve
 * (pozitiv = hyrje), kështu që përputhja me faturat dhe mbrojtja nga dyfishimi janë të njëjta.
 */
export interface BankConnector {
  readonly key: string;
  readonly name: string;
  readonly description: string;
  /** Çfarë duhet të japë përdoruesi kur lidh llogarinë */
  readonly needs: ('consentId' | 'accessToken')[];
  unavailableReason(): string | null;
  link(input: LinkInput): Promise<Linked>;
  /** Transaksionet e regjistruara (booked) nga `from` deri `to`, përfshirë. */
  transactions(auth: ConnectionAuth, from: string, to: string): Promise<{ iban: string | null; rows: StatementRow[] }>;
}

const days = (from: string, to: string) => {
  const out: string[] = [];
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
  return out;
};

/**
 * Banka provë: gjeneron lëvizje të qëndrueshme (të njëjtat për të njëjtën ditë dhe IBAN), që sinkronizimi,
 * përputhja dhe mbrojtja nga dyfishimi të provohen pa bankë të vërtetë. Asnjë lidhje jashtë serverit.
 */
export class SandboxConnector implements BankConnector {
  readonly key = 'sandbox';
  readonly name = 'Banka provë (sandbox)';
  readonly description = 'Lëvizje shembull për të provuar sinkronizimin automatik. Nuk lidhet me asnjë bankë.';
  readonly needs: ('consentId' | 'accessToken')[] = [];

  unavailableReason() {
    return process.env.BANK_SANDBOX_ENABLED === 'false' ? 'Banka provë është çaktivizuar në këtë server (BANK_SANDBOX_ENABLED=false)' : null;
  }

  async link(input: LinkInput): Promise<Linked> {
    return { externalAccountId: `sandbox-${input.iban ?? randomUUID()}`, iban: input.iban, consentValidUntil: null };
  }

  async transactions(auth: ConnectionAuth, from: string, to: string) {
    const rows: StatementRow[] = [];
    for (const day of days(from, to)) {
      const h = createHash('sha256').update(`${auth.externalAccountId}|${day}`).digest();
      const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
      const last = new Date(`${day}T00:00:00Z`);
      last.setUTCDate(last.getUTCDate() + 1);
      if (last.getUTCDate() === 1) rows.push({ date: day, amount: '-2.50', description: 'Tarifë mirëmbajtjeje e llogarisë', counterparty: null, reference: `FEE-${day}` });
      if (dow === 0 || dow === 6) continue;
      if (h[0] % 3 === 0) {
        const amount = new Decimal(20 + (h.readUInt16BE(1) % 18000) / 100).toFixed(2);
        rows.push({ date: day, amount, description: 'Pagesa me kartelë (POS) · shlyerja ditore', counterparty: 'Procesuesi i kartelave', reference: `POS-${day}` });
      }
      if (h[3] % 5 === 0) {
        const amount = new Decimal(15 + (h.readUInt16BE(4) % 6000) / 100).neg().toFixed(2);
        rows.push({ date: day, amount, description: 'Urdhërpagesë · furnizim', counterparty: 'Furnitor provë Sh.p.k.', reference: `UP-${h.toString('hex').slice(0, 8)}` });
      }
    }
    return { iban: auth.externalAccountId.startsWith('sandbox-XK') ? auth.externalAccountId.slice(8) : null, rows };
  }
}

type Psd2Tx = {
  transactionId?: string; entryReference?: string; endToEndId?: string; bookingDate?: string; valueDate?: string;
  transactionAmount?: { amount?: string; currency?: string };
  creditorName?: string; debtorName?: string; remittanceInformationUnstructured?: string; remittanceInformationUnstructuredArray?: string[];
  additionalInformation?: string;
};

/**
 * NextGenPSD2 (Berlin Group), standardi i Open Banking që përdorin bankat në rajon. Pëlqimi (consent) merret
 * me rrjedhën e bankës (SCA) nga ofruesi i licencuar (AISP); këtu jepen ID-ja e pëlqimit dhe tokeni i qasjes.
 * Adresa e bankës: `BANK_PSD2_URL`; certifikata eIDAS (QWAC) vendoset në proxy-n para serverit.
 */
export class Psd2Connector implements BankConnector {
  readonly key = 'psd2';
  readonly name = 'Open Banking (NextGenPSD2)';
  readonly description = 'Lidhje direkte me bankën sipas standardit Berlin Group NextGenPSD2: transaksionet merren vetë çdo disa orë.';
  readonly needs: ('consentId' | 'accessToken')[] = ['consentId', 'accessToken'];

  constructor(private readonly fetcher: typeof fetch = (...a) => fetch(...a)) {}

  private base() {
    return (process.env.BANK_PSD2_URL ?? '').replace(/\/+$/, '');
  }

  unavailableReason() {
    return this.base() ? null : 'Nuk është konfiguruar adresa e bankës (BANK_PSD2_URL) dhe certifikata e ofruesit të licencuar';
  }

  private async get<T>(path: string, auth: { consentId: string | null; accessToken: string | null }): Promise<T> {
    if (!auth.consentId || !auth.accessToken) throw new BankConnectorError('Mungon pëlqimi ose tokeni i bankës', 'auth');
    const url = path.startsWith('http') ? path : `${this.base()}${path}`;
    let res: Response;
    try {
      res = await this.fetcher(url, {
        headers: { Accept: 'application/json', 'X-Request-ID': randomUUID(), 'Consent-ID': auth.consentId, Authorization: `Bearer ${auth.accessToken}` },
        signal: AbortSignal.timeout(30_000),
      });
    } catch (e) {
      throw new BankConnectorError(`Banka nuk përgjigjet: ${(e as Error).message}`);
    }
    if (res.status === 401 || res.status === 403) {
      throw new BankConnectorError('Pëlqimi për qasje në llogari ka skaduar ose është tërhequr: ripërtërijeni lidhjen', 'auth');
    }
    if (res.status === 429) throw new BankConnectorError('Banka kufizon numrin e kërkesave (PSD2 lejon 4 në ditë pa praninë e përdoruesit)');
    if (!res.ok) throw new BankConnectorError(`Banka ktheu gabim ${res.status}`);
    return res.json() as Promise<T>;
  }

  /** Faqja tjetër ndiqet vetëm te e njëjta bankë: tokeni nuk dërgohet kurrë në adresë tjetër. */
  private sameOrigin(href: string) {
    const url = new URL(href, `${this.base()}/`);
    if (url.origin !== new URL(this.base()).origin) throw new BankConnectorError('Banka ktheu lidhje drejt një adrese tjetër', 'invalid');
    return url.toString();
  }

  async link(input: LinkInput): Promise<Linked> {
    const r = await this.get<{ accounts?: { resourceId: string; iban?: string; currency?: string }[] }>('/v1/accounts', input);
    const accounts = r.accounts ?? [];
    const acc = input.iban ? accounts.find((a) => a.iban?.replace(/\s+/g, '').toUpperCase() === input.iban) : accounts.length === 1 ? accounts[0] : undefined;
    if (!acc) {
      throw new BankConnectorError(input.iban
        ? `Pëlqimi nuk e përfshin llogarinë ${input.iban}`
        : 'Pëlqimi përfshin disa llogari: shënoni IBAN-in te llogaria bankare', 'invalid');
    }
    if (acc.currency && acc.currency !== 'EUR') throw new BankConnectorError(`Llogaria është në ${acc.currency}; mbështeten vetëm llogaritë në EUR`, 'invalid');
    let consentValidUntil: string | null = null;
    try {
      const c = await this.get<{ validUntil?: string }>(`/v1/consents/${encodeURIComponent(input.consentId!)}`, input);
      consentValidUntil = /^\d{4}-\d{2}-\d{2}/.test(c.validUntil ?? '') ? c.validUntil!.slice(0, 10) : null;
    } catch {
      // jo çdo bankë e lejon leximin e pëlqimit me tokenin e llogarisë
    }
    return { externalAccountId: acc.resourceId, iban: acc.iban?.replace(/\s+/g, '').toUpperCase() ?? null, consentValidUntil };
  }

  async transactions(auth: ConnectionAuth, from: string, to: string) {
    const rows: StatementRow[] = [];
    let iban: string | null = null;
    let next: string | null = `/v1/accounts/${encodeURIComponent(auth.externalAccountId)}/transactions?bookingStatus=booked&dateFrom=${from}&dateTo=${to}`;
    for (let page = 0; next && page < 50; page++) {
      const r: { account?: { iban?: string }; transactions?: { booked?: Psd2Tx[]; _links?: { next?: { href?: string } } } } = await this.get(next, auth);
      iban ??= r.account?.iban?.replace(/\s+/g, '').toUpperCase() ?? null;
      for (const t of r.transactions?.booked ?? []) {
        const amount = new Decimal(t.transactionAmount?.amount ?? '0');
        if (t.transactionAmount?.currency && t.transactionAmount.currency !== 'EUR') {
          throw new BankConnectorError(`Transaksion në ${t.transactionAmount.currency}: mbështeten vetëm llogaritë në EUR`, 'invalid');
        }
        const date = (t.bookingDate ?? t.valueDate ?? '').slice(0, 10);
        if (amount.isZero() || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
        const description = [t.remittanceInformationUnstructured, ...(t.remittanceInformationUnstructuredArray ?? []), t.additionalInformation].filter(Boolean).join(' · ');
        rows.push({
          date, amount: amount.toFixed(2), description,
          counterparty: (amount.gt(0) ? t.debtorName : t.creditorName) ?? null,
          reference: (t.endToEndId && t.endToEndId !== 'NOTPROVIDED' ? t.endToEndId : null) ?? t.entryReference ?? t.transactionId ?? null,
        });
      }
      const href = r.transactions?._links?.next?.href;
      next = href ? this.sameOrigin(href) : null;
    }
    return { iban, rows };
  }
}

export const CONNECTORS: BankConnector[] = [new Psd2Connector(), new SandboxConnector()];
export const connectorOf = (key: string) => CONNECTORS.find((c) => c.key === key);
