import { ApiError, api } from './api';
import type { PaymentKind, TaxCode } from './fiscal';

/**
 * Arka pa lidhje: kur serveri nuk arrihet, shitja ruhet në këtë shfletues (localStorage) me kohën e saj
 * dhe dërgohet më vonë. Çdo shitje ka ID-në e vet, ndaj dërgimi i dytë nuk lëshon kupon të dytë.
 */
export type OfflineSale = {
  clientId: string;
  deviceId: string;
  deviceName: string;
  soldAt: string;
  items: { itemId: string | null; name: string; unit?: string; quantity: string; unitPrice: string; tax: TaxCode; discountPercent?: string }[];
  payments: { kind: PaymentKind; amount: string }[];
  total: string;
  /** Vendosur kur serveri e refuzon shitjen (p.sh. stoku, muaji i mbyllur): s'provohet më vetë */
  error?: string;
};
export type SyncResult = {
  clientId: string; ok: boolean; late?: boolean; error?: string;
  coupon?: { id: string; couponNo: number; status: 'pending' | 'sent' | 'rejected'; total: string };
};

const key = (businessId: string) => `kontabilist.offline-sales.${businessId}`;
const EVENT = 'kontabilist-offline-queue';

export function queued(businessId: string): OfflineSale[] {
  if (typeof window === 'undefined') return [];
  try {
    return JSON.parse(localStorage.getItem(key(businessId)) ?? '[]');
  } catch {
    return [];
  }
}
function save(businessId: string, list: OfflineSale[]) {
  localStorage.setItem(key(businessId), JSON.stringify(list));
  window.dispatchEvent(new Event(EVENT));
}
export function enqueue(businessId: string, sale: OfflineSale) {
  save(businessId, [...queued(businessId), sale]);
}
export function remove(businessId: string, clientId: string) {
  save(businessId, queued(businessId).filter((s) => s.clientId !== clientId));
}
export function retry(businessId: string, clientId: string) {
  save(businessId, queued(businessId).map((s) => (s.clientId === clientId ? { ...s, error: undefined } : s)));
}
/** Njoftim kur radha ndryshon (edhe nga një skedë tjetër e shfletuesit). */
export function onQueueChange(fn: () => void) {
  const storage = (e: StorageEvent) => e.key?.startsWith('kontabilist.offline-sales.') && fn();
  window.addEventListener(EVENT, fn);
  window.addEventListener('storage', storage);
  return () => {
    window.removeEventListener(EVENT, fn);
    window.removeEventListener('storage', storage);
  };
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

let running: Promise<SyncResult[]> | null = null;

/** Dërgon shitjet në radhë (pa ato me gabim), deri në 100 njëherësh; një dërgim në të njëjtën kohë. */
export function syncQueue(businessId: string): Promise<SyncResult[]> {
  running ??= (async () => {
    try {
      const all: SyncResult[] = [];
      for (;;) {
        const batch = queued(businessId).filter((s) => !s.error && !all.some((r) => r.clientId === s.clientId)).slice(0, 100);
        if (batch.length === 0) return all;
        const res = await api<{ results: SyncResult[] }>(`/businesses/${businessId}/fiscal/offline/sync`, {
          method: 'POST',
          json: { sales: batch.map(({ clientId, deviceId, soldAt, items, payments }) => ({ clientId, deviceId, soldAt, items, payments })) },
        });
        const byId = new Map(res.results.map((r) => [r.clientId, r]));
        save(businessId, queued(businessId).flatMap((s) => {
          const r = byId.get(s.clientId);
          if (!r) return [s];
          return r.ok ? [] : [{ ...s, error: r.error ?? 'Serveri e refuzoi shitjen' }];
        }));
        all.push(...res.results);
      }
    } finally {
      running = null;
    }
  })();
  return running;
}
