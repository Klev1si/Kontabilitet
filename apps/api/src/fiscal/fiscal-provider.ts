/**
 * Transporti drejt sistemit të fiskalizimit të ATK-së.
 *
 * KM Kontabiliteti synon të certifikohet vetë si SEF. Kuponi ndërtohet, nënshkruhet dhe ruhet në bazë
 * nga `FiscalService` (src/fiscal/fiscal.service.ts) para se të dërgohet; këtu është vetëm dërgimi:
 * - `atk`: HTTP drejt ATK-së (mjedisi i testit ose i prodhimit sipas pajisjes);
 * - `mock`: simulues lokal për zhvillim dhe teste (nuk thërret askënd);
 * - `none`: asnjë dërgim; kuponët mbeten "Në pritje".
 *
 * Endpoint-et dhe formati janë sipas dokumentacionit zyrtar: https://github.com/fiskalizimi
 */
import { CouponType, decodePosCoupon } from './atk/protobuf';

export const FISCAL_PROVIDER = Symbol('FISCAL_PROVIDER');

export type AtkEnv = 'test' | 'prod';

export type VerifyRequest = { fiscalization_no: string; pos_id: number; branch_id: number; application_id: number };
export type VerifyResponse = { business_name: string; verification_code: string };
export type SignCsrRequest = {
  business_name: string; business_id: number; branch_id: number; verification_code: string; pos_id: number; application_id: number; csr: string;
};

export type SubmitResult =
  | { ok: true; transactionNo: string; message?: string }
  /** retryable: problem lidhjeje ose i përkohshëm (ridërgohet); përndryshe ATK e refuzoi kuponin */
  | { ok: false; retryable: boolean; error: string; status?: number };

export interface FiscalProvider {
  readonly name: string;
  /** A dërgon kuponë. Nëse jo, kuponët mbeten në pritje. */
  readonly enabled: boolean;
  verify(env: AtkEnv, nui: string, body: VerifyRequest): Promise<VerifyResponse>;
  signCsr(env: AtkEnv, body: SignCsrRequest): Promise<{ signed_certificate: string }>;
  submitPosCoupon(env: AtkEnv, details: string, signature: string): Promise<SubmitResult>;
}

export class FiscalHttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** Asnjë dërgim. */
export class NoFiscalProvider implements FiscalProvider {
  readonly name = 'none';
  readonly enabled = false;
  async verify(): Promise<VerifyResponse> {
    throw new FiscalHttpError(503, 'Fiskalizimi është i çaktivizuar (FISCAL_PROVIDER=none)');
  }
  async signCsr(): Promise<{ signed_certificate: string }> {
    throw new FiscalHttpError(503, 'Fiskalizimi është i çaktivizuar (FISCAL_PROVIDER=none)');
  }
  async submitPosCoupon(): Promise<SubmitResult> {
    return { ok: false, retryable: true, error: 'Fiskalizimi është i çaktivizuar (FISCAL_PROVIDER=none)' };
  }
}

/**
 * Simuluesi i ATK-së për zhvillim dhe teste. Lexon Protobuf-in dhe zbaton rregullat bazë
 * (Anulimi/Kthimi kërkojnë ReferenceNo). Për teste: artikulli me "[atk-offline]" simulon mungesë lidhjeje,
 * me "[atk-refuzon]" një refuzim nga ATK.
 */
export class MockFiscalProvider implements FiscalProvider {
  readonly name = 'mock';
  readonly enabled = true;
  private next = 1000;
  async verify(_env: AtkEnv, nui: string): Promise<VerifyResponse> {
    return { business_name: `Biznesi test ${nui}`, verification_code: 'TEST-VERIFY' };
  }
  async signCsr(): Promise<{ signed_certificate: string }> {
    return { signed_certificate: '' };
  }
  async submitPosCoupon(_env: AtkEnv, details: string): Promise<SubmitResult> {
    const c = decodePosCoupon(Buffer.from(details, 'base64'));
    if (c.Items.some((i) => i.Name.includes('[atk-offline]'))) return { ok: false, retryable: true, error: 'fetch failed (simulim)' };
    if (c.Items.some((i) => i.Name.includes('[atk-refuzon]'))) return { ok: false, retryable: false, status: 400, error: 'details and signature don\'t match' };
    if (c.Type !== CouponType.Sale && c.ReferenceNo === 0n) return { ok: false, retryable: false, status: 400, error: 'ReferenceNo mungon' };
    return { ok: true, transactionNo: String(this.next++), message: 'OK' };
  }
}

/** Teksti i lexueshëm i gabimit të ATK-së, edhe kur `error`/`message` janë objekte. */
export function atkErrorText(json: Record<string, unknown>, status: number): string {
  const pick = json.error ?? json.message ?? json.errors ?? (Object.keys(json).length ? json : undefined);
  if (pick === undefined || pick === null || pick === '') return `HTTP ${status}`;
  if (typeof pick === 'string') return pick;
  if (typeof pick === 'object') {
    const o = pick as Record<string, unknown>;
    if (typeof o.message === 'string') return o.code !== undefined ? `${o.message} (${String(o.code)})` : o.message;
    return JSON.stringify(pick).slice(0, 500);
  }
  return String(pick);
}

/** Klienti HTTP i ATK-së. */
export class AtkFiscalProvider implements FiscalProvider {
  readonly name = 'atk';
  readonly enabled = true;
  constructor(private readonly env = process.env) {}

  baseUrl(e: AtkEnv) {
    if (e === 'prod') {
      if (this.env.ATK_ALLOW_PROD !== 'true') throw new FiscalHttpError(403, 'Mjedisi i prodhimit të ATK-së lejohet vetëm pas certifikimit (ATK_ALLOW_PROD=true)');
      return this.env.ATK_PROD_URL ?? 'https://fiskalizimi.atk-ks.org';
    }
    return this.env.ATK_TEST_URL ?? 'https://fiskalizimi-test.atk-ks.org';
  }

  private async post<T>(e: AtkEnv, path: string, body: unknown): Promise<T> {
    const res = await fetch(this.baseUrl(e) + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(Number(this.env.ATK_TIMEOUT_MS ?? 15000)),
    });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { error: text.slice(0, 500) };
    }
    if (!res.ok) throw new FiscalHttpError(res.status, `${path.split('/').slice(0, 3).join('/')}: ${atkErrorText(json, res.status)}`);
    return json as T;
  }

  verify(e: AtkEnv, nui: string, body: VerifyRequest) {
    return this.post<VerifyResponse>(e, `/ca/verify/${encodeURIComponent(nui)}`, body);
  }

  signCsr(e: AtkEnv, body: SignCsrRequest) {
    return this.post<{ signed_certificate: string }>(e, '/ca/signcsr', body);
  }

  async submitPosCoupon(e: AtkEnv, details: string, signature: string): Promise<SubmitResult> {
    try {
      const r = await this.post<{ message?: string; transaction_id?: number | string }>(e, this.env.ATK_COUPON_PATH ?? '/pos/coupon', { details, signature });
      if (r.transaction_id === undefined || r.transaction_id === null || r.transaction_id === '') {
        // Përgjigje pa numër transaksioni: rezultat i paqartë, provohet sërish.
        return { ok: false, retryable: true, error: `ATK u përgjigj pa transaction_id: ${r.message ?? ''}`.trim() };
      }
      return { ok: true, transactionNo: String(r.transaction_id), message: r.message };
    } catch (err) {
      if (err instanceof FiscalHttpError) {
        // 400 dhe 422 janë refuzime të kuponit; të tjerat (konfigurim, 429, 5xx) provohen sërish.
        const permanent = err.status === 400 || err.status === 422;
        return { ok: false, retryable: !permanent, status: err.status, error: err.message };
      }
      return { ok: false, retryable: true, error: `ATK nuk u arrit: ${(err as Error).message}` };
    }
  }
}

export function fiscalProviderFromEnv(env = process.env): FiscalProvider {
  switch ((env.FISCAL_PROVIDER ?? 'none').toLowerCase()) {
    case 'mock':
      if (env.NODE_ENV === 'production') throw new Error('FISCAL_PROVIDER=mock nuk lejohet në prodhim');
      return new MockFiscalProvider();
    case 'atk':
      return new AtkFiscalProvider(env);
    case 'none':
      return new NoFiscalProvider();
    default:
      throw new Error(`FISCAL_PROVIDER i panjohur: ${env.FISCAL_PROVIDER}`);
  }
}
