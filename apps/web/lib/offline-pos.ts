import { queue } from './offline-vault';
export { onQueueChange, queue as queued } from './offline-vault';
import { ApiError, api } from './api';
import type { PaymentKind, TaxCode } from './fiscal';

/**
 * Arka pa lidhje: kur serveri nuk arrihet, shitja ruhet në këtë shfletues (IndexedDB, e enkriptuar) me kohën e saj
 * dhe dërgohet më vonë. Çdo shitje ka ID-në e vet, ndaj dërgimi i dytë nuk lëshon kupon të dytë.
 */
export type OfflineSale = {
  clientId: string;
  deviceId: string;
  deviceName: string;
  soldAt: string;
  outageAt?: string;
  items: { itemId: string | null; name: string; unit?: string; categoryId?: number; quantity: string; unitPrice: string; tax: TaxCode; discountPercent?: string }[];
  payments: { kind: PaymentKind; amount: string }[];
  total: string;
  /** Vendosur kur serveri e refuzon shitjen (p.sh. stoku, muaji i mbyllur): s'provohet më vetë */
  error?: string;
};
export type SyncResult = {
  clientId: string; ok: boolean; late?: boolean; error?: string;
  coupon?: { id: string; couponNo: number; status: 'pending' | 'sent' | 'rejected'; total: string };
};

export function outageStart(businessId: string, fallback: string) {
  try {
    const key = 'pos.outage.' + businessId;
    const saved = localStorage.getItem(key);
    if (saved && Date.parse(saved) <= Date.parse(fallback)) return saved;
    localStorage.setItem(key, fallback);
  } catch { /* The encrypted sale still records its own timestamp. */ }
  return fallback;
}

export function endOutage(businessId: string) {
  try { localStorage.removeItem('pos.outage.' + businessId); } catch { /* unavailable */ }
}

export function enqueue(businessId: string, sale: OfflineSale) {
  return queue(businessId, rows => {
    const previous = rows.find(s => s.clientId === sale.clientId);
    if (previous && JSON.stringify(previous) !== JSON.stringify(sale)) throw new Error('Conflicting sale');
    return previous ? rows : [...rows, sale];
  });
}
export function remove(businessId: string, clientId: string) {
  return queue(businessId, rows => rows.filter(s => s.clientId !== clientId || !s.error));
}
export function retry(businessId: string, clientId: string) {
  return queue(businessId, rows => rows.map(s => s.clientId === clientId ? { ...s, error: undefined } : s));
}

/** UUID v4 edhe pa kontekst të sigurt (p.sh. arka në rrjetin lokal me http). */
export function newClientId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * Gabim lidhjeje: shfletuesi s'arriti serverin (TypeError) ose serveri ra (5xx). Me ID-në e shitjes
 * është pa rrezik ta ruajmë: nëse kuponi u krijua gjithsesi, sinkronizimi kthen po atë kupon.
 */
export function isConnectionError(e: unknown) {
  return e instanceof TypeError || (e instanceof ApiError && e.status >= 500);
}

// Only remove acknowledged sales from the submitted snapshot.
export async function syncQueue(businessId: string): Promise<SyncResult[]> {
  return navigator.locks.request('pos:sync:' + businessId, async () => {
    const all: SyncResult[] = [];
    for (;;) {
      const batch = (await queue(businessId)).filter(s => !s.error).slice(0, 100);
      if (!batch.length) return all;
      const res = await api<{ results: SyncResult[] }>(`/businesses/${businessId}/fiscal/offline/sync`, {
        method: 'POST', signal: AbortSignal.timeout(60_000),
        json: { sales: batch.map(({ clientId, deviceId, soldAt, outageAt, items, payments }) => ({ clientId, deviceId, soldAt, outageAt, items, payments })) },
      });
      const byId = new Map(res.results.map(r => [r.clientId, r]));
      if (byId.size !== batch.length || res.results.length !== batch.length || batch.some(s => {
        const r = byId.get(s.clientId);
        return !r || (r.ok !== false && (r.ok !== true || !r.coupon?.id || !r.coupon.couponNo));
      })) throw new Error('Përgjigjja e sinkronizimit është e paplotë. Shitjet mbeten në radhë.');
      await queue(businessId, rows => rows.flatMap(s => {
        const result = byId.get(s.clientId);
        if (!result) return [s];
        return result.ok ? [] : [{ ...s, error: result.error || 'Serveri e refuzoi shitjen' }];
      }));
      all.push(...res.results);
    }
  });
}
