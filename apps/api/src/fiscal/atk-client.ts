import { atkErrorText } from './fiscal-provider';
import { sefReason } from './sef-diagnostic';
import { Injectable } from '@nestjs/common';

export type FiscalEnv = 'simulation' | 'test' | 'production';

/** Adresat zyrtare; në teste mbivendosen me FISCAL_ATK_TEST_URL / FISCAL_ATK_PROD_URL. */
export function atkBaseUrl(env: Exclude<FiscalEnv, 'simulation'>) {
  return env === 'test'
    ? (process.env.FISCAL_ATK_TEST_URL ?? 'https://fiskalizimi-test.atk-ks.org')
    : (process.env.FISCAL_ATK_PROD_URL ?? 'https://fiskalizimi.atk-ks.org');
}

/**
 * Gabim nga ATK. `permanent`: ATK e refuzoi kërkesën (4xx) dhe ritentimi nuk ndihmon;
 * përndryshe (pa lidhje, kohë e tejkaluar, 5xx) kuponi mbetet në pritje dhe ridërgohet.
 */
export class AtkError extends Error {
  constructor(message: string, public readonly permanent: boolean, public readonly status?: number, public readonly safeReason?: string) {
    super(message);
  }
}

/** Klienti HTTP për shërbimin e fiskalizimit të ATK-së (JSON mbi HTTPS). */
@Injectable()
export class AtkClient {
  private personal = false;

  /** Separate instance so personal retesting cannot enable a business queue or change a shared client. */
  forPersonalTest() {
    const client = new AtkClient();
    client.personal = true;
    return client;
  }

  private async post<T>(env: Exclude<FiscalEnv, 'simulation'>, path: string, body: unknown): Promise<T> {
    if ((this.personal && env !== 'test') || (!this.personal && process.env.FISCAL_PROVIDER === 'sef-test')) {
      throw new AtkError('Ritestimi personal nuk lejon dërgime nga biznesi ose në prodhim.', false);
    }
    if (process.env.FISCAL_PROVIDER === 'none' || (env === 'production' && process.env.ATK_ALLOW_PROD !== 'true')) {
      throw new AtkError('Dërgimi te ATK është i çaktivizuar', false);
    }
    if (process.env.FISCAL_PROVIDER === 'mock' && !['localhost', '127.0.0.1'].includes(new URL(atkBaseUrl(env)).hostname)) {
      throw new AtkError('Testet përdorin vetëm server lokal', false);
    }
    let res: Response;
    try {
      res = await fetch(`${atkBaseUrl(env)}${path}`, {
        redirect: 'error',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(Number(process.env.FISCAL_ATK_TIMEOUT_MS ?? 10_000)),
      });
    } catch (e) {
      throw new AtkError(`ATK nuk u arrit: ${(e as Error).message}`, false);
    }
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      // Node 22 exposes the original numeric token before IEEE-754 rounding.
      // ATK may return transaction_id as a JSON uint64 or as a decimal string.
      json = text ? JSON.parse(text, (key: string, value: unknown, context?: { source?: string }) => {
        if (key === 'transaction_id' && typeof value === 'number') {
          return context?.source ?? (Number.isSafeInteger(value) ? String(value) : null);
        }
        return value;
      }) : {};
    } catch {
      json = { error: text.slice(0, 300) };
    }
    if (!res.ok) {
      if (this.personal) {
        const reason = sefReason(text, res.status);
        const rejected = res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429;
        throw new AtkError(reason, rejected, res.status, reason);
      }
      const msg = path.split('/').slice(0, 3).join('/') + ': ' + atkErrorText(json, res.status);
      throw new AtkError(`ATK: ${msg}`, res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429, res.status);
    }
    return json as T;
  }

  /** Hapi 1 i regjistrimit të POS-it: emri i biznesit dhe kodi i verifikimit për CSR. */
  verify(env: Exclude<FiscalEnv, 'simulation'>, nui: string, body: { fiscalization_no: string; pos_id: number; branch_id: number; application_id: number }) {
    return this.post<{ business_name: string; verification_code: string }>(env, `/ca/verify/${encodeURIComponent(nui)}`, body);
  }

  /** Hapi 2: ATK nënshkruan CSR-në dhe kthen certifikatën e POS-it. */
  signCsr(env: Exclude<FiscalEnv, 'simulation'>, body: {
    business_name: string; business_id: number; branch_id: number; verification_code: string; pos_id: number; application_id: number; csr: string;
  }) {
    return this.post<{ signed_certificate: string }>(env, '/ca/signcsr', body);
  }

  /** Dërgimi i kuponit: kthen numrin e transaksionit në ATK. */
  async sendCoupon(env: Exclude<FiscalEnv, 'simulation'>, details: string, signature: string) {
    const r = await this.post<{ message?: string; transaction_id?: unknown }>(env, '/pos/coupon', { details, signature });
    const id = r?.transaction_id;
    if (typeof id !== 'string' || !/^[1-9]\d{0,19}$/.test(id) || BigInt(id) > 0xffff_ffff_ffff_ffffn) {
      throw new AtkError('ATK nuk ktheu numër të vlefshëm transaksioni', false);
    }
    return { transactionNo: id, message: r.message };
  }
}
