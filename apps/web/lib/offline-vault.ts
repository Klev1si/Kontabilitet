import type { OfflineSale } from './offline-pos';

const legacy = 'kontabilist.offline-sales.';
const store = 'queues';
const channel = 'kontabilist-offline-queue';
const encoder = new TextEncoder();
type Box = { key: CryptoKey; iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer; count: number };

async function database() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('kontabilist-pos', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(store);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// Resolve only on commit, including quota or structured-clone failures.
async function access<T>(db: IDBDatabase, mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = op(tx.objectStore(store));
    tx.oncomplete = () => resolve(req.result);
    tx.onabort = () => reject(tx.error);
  });
}

function parse(raw: string): OfflineSale[] {
  const rows: OfflineSale[] = JSON.parse(raw);
  if (!Array.isArray(rows) || rows.some(s => !s?.clientId || !s.deviceId || !Number.isFinite(Date.parse(s.soldAt))
    || !Array.isArray(s.items) || !Array.isArray(s.payments))) throw new Error('Invalid queue');
  return rows;
}

const aad = (id: string) => encoder.encode('pos:v1:' + id);
async function read(db: IDBDatabase, id: string) {
  const box: Box | undefined = await access(db, 'readonly', s => s.get(id));
  if (!box) return { rows: [] as OfflineSale[], key: undefined };
  const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: box.iv, additionalData: aad(id) }, box.key, box.data);
  const rows = parse(new TextDecoder().decode(bytes));
  if (rows.length !== box.count) throw new Error('Invalid count');
  return { rows, key: box.key };
}

async function write(db: IDBDatabase, id: string, rows: OfflineSale[], existing?: CryptoKey) {
  if (!rows.length) {
    await access(db, 'readwrite', s => s.delete(id));
    return;
  }
  const key = existing ?? await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(id) }, key, encoder.encode(JSON.stringify(rows)));
  await access(db, 'readwrite', s => s.put({ key, iv, data, count: rows.length }, id));
}

function notify() {
  window.dispatchEvent(new Event(channel));
  try {
    const bus = new BroadcastChannel(channel);
    bus.postMessage('changed');
    bus.close();
  } catch { /* The transaction has already committed. */ }
}

export function onQueueChange(fn: () => void) {
  const bus = typeof BroadcastChannel === 'function' ? new BroadcastChannel(channel) : undefined;
  if (bus) bus.onmessage = fn;
  window.addEventListener(channel, fn);
  window.addEventListener('storage', fn);
  window.addEventListener('pageshow', fn);
  return () => {
    bus?.close();
    window.removeEventListener(channel, fn);
    window.removeEventListener('storage', fn);
    window.removeEventListener('pageshow', fn);
  };
}

export async function pendingCount() {
  const db = await database();
  try {
    const boxes: Box[] = await access(db, 'readonly', s => s.getAll());
    return Object.keys(localStorage).filter(k => k.startsWith(legacy))
      .reduce((n, k) => n + parse(localStorage.getItem(k) ?? '[]').length, boxes.reduce((n, b) => n + b.count, 0));
  } finally { db.close(); }
}

// A per-business lock spans the asynchronous crypto operations, never the network.
export async function queue(id: string, change?: (rows: OfflineSale[]) => OfflineSale[]): Promise<OfflineSale[]> {
  if (!crypto.subtle || !navigator.locks || !window.indexedDB) {
    throw new Error('Ruajtja e sigurt kërkon HTTPS dhe shfletues të përditësuar.');
  }
  try {
    return await navigator.locks.request('pos:write:' + id, async () => {
      const db = await database();
      try {
        let { rows, key } = await read(db, id);
        const raw = localStorage.getItem(legacy + id);
        if (raw !== null) {
          const merged = new Map(rows.map(row => [row.clientId, row]));
          for (const sale of parse(raw)) {
            const previous = merged.get(sale.clientId);
            if (previous && JSON.stringify(previous) !== JSON.stringify(sale)) throw new Error('Conflicting sale');
            merged.set(sale.clientId, sale);
          }
          const migrated = Array.from(merged.values());
          await write(db, id, migrated, key);
          const verified = await read(db, id);
          if (JSON.stringify(verified.rows) !== JSON.stringify(migrated) || localStorage.getItem(legacy + id) !== raw)
            throw new Error('Migration incomplete');
          localStorage.removeItem(legacy + id);
          rows = verified.rows;
          key = verified.key;
          notify();
        }
        rows.sort((a, b) => Date.parse(a.soldAt) - Date.parse(b.soldAt));
        if (change) {
          rows = change(rows);
          await write(db, id, rows, key);
          notify();
        }
        return rows;
      } finally { db.close(); }
    });
  } catch {
    throw new Error('Nuk u konfirmua leximi ose ruajtja e radhës së enkriptuar. Mos i fshi të dhënat e shfletuesit. Kontrollo hapësirën dhe provo përsëri.');
  }
}
