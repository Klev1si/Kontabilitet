'use client';

import { useState } from 'react';
import { api, type BankAccount } from '@/lib/api';

export type Connector = { key: string; name: string; description: string; needs: ('consentId' | 'accessToken')[]; available: boolean; reason: string | null };
export type BankConnection = {
  id: string; bankAccountId: string; provider: string; providerName: string; status: 'active' | 'paused' | 'error';
  consentValidUntil: string | null; syncFrom: string; lastSyncAt: string | null; lastSyncedTo: string | null; lastImported: number | null; lastError: string | null;
};
type SyncResult = { connection: BankConnection; imported: number; skipped: number; error: string | null; from: string; to: string };

const when = (iso: string) => new Intl.DateTimeFormat('sq-AL', { timeZone: 'Europe/Belgrade', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const daysLeft = (d: string) => Math.round((Date.parse(`${d}T00:00:00Z`) - Date.now()) / 86_400_000);
const STATUS: Record<BankConnection['status'], { label: string; cls: string }> = {
  active: { label: 'aktive', cls: 'bg-green-100 text-green-800' },
  paused: { label: 'në pauzë', cls: 'bg-slate-100 text-slate-700' },
  error: { label: 'me gabim', cls: 'bg-red-100 text-red-800' },
};

/**
 * Lidhja direkte e llogarisë me bankën: transaksionet merren vetë disa herë në ditë dhe hyjnë te "Për t’u përputhur".
 */
export function ConnectionPanel({ businessId, bank, connection, connectors, canManage, onChange }: {
  businessId: string; bank: BankAccount; connection: BankConnection | undefined; connectors: Connector[]; canManage: boolean;
  onChange: (notice?: string) => Promise<void>;
}) {
  const [form, setForm] = useState<'connect' | 'renew' | null>(null);
  const [provider, setProvider] = useState(() => connectors.find((c) => c.available)?.key ?? '');
  const [syncFrom, setSyncFrom] = useState(() => new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10));
  const [consentId, setConsentId] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const base = `/businesses/${businessId}/bank`;
  const chosen = connectors.find((c) => c.key === (form === 'renew' ? connection?.provider : provider));

  const syncNotice = (r: SyncResult) => r.error
    ? undefined
    : r.imported === 0 ? `Sinkronizuar (${r.from} – ${r.to}): asgjë e re.` : `Sinkronizuar (${r.from} – ${r.to}): ${r.imported === 1 ? '1 transaksion i ri' : `${r.imported} transaksione të reja`}.`;

  async function run(fn: () => Promise<string | undefined>) {
    setBusy(true);
    setError(undefined);
    try {
      const notice = await fn();
      setForm(null);
      setConsentId('');
      setAccessToken('');
      await onChange(notice);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const connect = () => run(async () => syncNotice(await api<SyncResult>(`${base}/accounts/${bank.id}/connection`, {
    method: 'POST', json: { provider, syncFrom, consentId: consentId || null, accessToken: accessToken || null },
  })));
  const renew = () => run(async () => syncNotice(await api<SyncResult>(`${base}/connections/${connection!.id}/renew`, { method: 'POST', json: { consentId, accessToken } })));
  const sync = () => run(async () => syncNotice(await api<SyncResult>(`${base}/connections/${connection!.id}/sync`, { method: 'POST' })));
  const pause = (paused: boolean) => run(async () => { await api(`${base}/connections/${connection!.id}/${paused ? 'pause' : 'resume'}`, { method: 'POST' }); return undefined; });
  const disconnect = () => {
    if (!confirm('Të ndërpritet lidhja me bankën? Transaksionet e marra deri tani mbeten; tokeni i qasjes fshihet.')) return;
    void run(async () => { await api(`${base}/connections/${connection!.id}`, { method: 'DELETE' }); return 'Lidhja me bankën u ndërpre.'; });
  };

  const expiring = connection?.consentValidUntil ? daysLeft(connection.consentValidUntil) : null;

  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-medium">Lidhja me bankën</h2>
        {connection && <span className={`rounded px-2 py-0.5 text-xs ${STATUS[connection.status].cls}`}>{STATUS[connection.status].label}</span>}
        <span className="flex-1" />
        {connection && canManage && (
          <>
            <button className="btn-secondary" disabled={busy || connection.status === 'paused'} onClick={sync}>{busy ? 'Duke sinkronizuar…' : 'Sinkronizo tani'}</button>
            {connectors.find((c) => c.key === connection.provider)?.needs.length ? <button className="btn-secondary" disabled={busy} onClick={() => setForm((f) => (f === 'renew' ? null : 'renew'))}>Ripërtëri pëlqimin</button> : null}
            <button className="btn-secondary" disabled={busy} onClick={() => pause(connection.status !== 'paused')}>{connection.status === 'paused' ? 'Rifillo' : 'Pauzë'}</button>
            <button className="btn-secondary text-red-700" disabled={busy} onClick={disconnect}>Ndërprit</button>
          </>
        )}
        {!connection && canManage && <button className="btn-secondary" onClick={() => setForm((f) => (f === 'connect' ? null : 'connect'))}>Lidh me bankën</button>}
      </div>

      {connection ? (
        <div className="space-y-1 text-sm text-slate-600">
          <p>
            {connection.providerName} · transaksionet merren vetë disa herë në ditë, nga {connection.syncFrom}.
            {connection.lastSyncAt
              ? <> Sinkronizimi i fundit: {when(connection.lastSyncAt)}{connection.lastImported !== null && <> ({connection.lastImported} të reja)</>}.</>
              : ' Ende pa sinkronizim.'}
          </p>
          {connection.lastError && <p className="text-red-700">{connection.lastError}</p>}
          {expiring !== null && expiring <= 14 && (
            <p className={expiring < 0 ? 'text-red-700' : 'text-amber-700'}>
              {expiring < 0 ? `Pëlqimi skadoi më ${connection.consentValidUntil}.` : `Pëlqimi skadon më ${connection.consentValidUntil} (${expiring} ditë).`} Ripërtërijeni te banka dhe shënoni të dhënat e reja.
            </p>
          )}
        </div>
      ) : (
        !form && <p className="text-sm text-slate-500">Pa lidhje: ekstraktet importohen me dorë. Me Open Banking (PSD2) lëvizjet vijnë vetë.</p>
      )}

      {form && (
        <div className="space-y-3 rounded-md border border-blue-200 bg-blue-50/40 p-3">
          {form === 'connect' && (
            <div className="flex flex-wrap gap-4">
              <div className="min-w-64">
                <label className="label" htmlFor="bc-provider">Banka / ofruesi</label>
                <select id="bc-provider" className="input" value={provider} onChange={(e) => setProvider(e.target.value)}>
                  {connectors.map((c) => <option key={c.key} value={c.key} disabled={!c.available}>{c.name}{c.available ? '' : ' (jo e konfiguruar)'}</option>)}
                </select>
              </div>
              <div className="w-44">
                <label className="label" htmlFor="bc-from">Merr lëvizjet nga</label>
                <input id="bc-from" className="input" type="date" value={syncFrom} onChange={(e) => setSyncFrom(e.target.value)} />
              </div>
            </div>
          )}
          {chosen && <p className="text-xs text-slate-500">{chosen.description}</p>}
          {form === 'connect' && connectors.filter((c) => !c.available).map((c) => <p key={c.key} className="text-xs text-slate-500">{c.name}: {c.reason}</p>)}
          {chosen?.needs.includes('consentId') && (
            <div className="flex flex-wrap gap-4">
              <div className="min-w-64">
                <label className="label" htmlFor="bc-consent">ID e pëlqimit (Consent-ID)</label>
                <input id="bc-consent" className="input" value={consentId} onChange={(e) => setConsentId(e.target.value)} autoComplete="off" />
              </div>
              <div className="min-w-80 flex-1">
                <label className="label" htmlFor="bc-token">Tokeni i qasjes</label>
                <input id="bc-token" className="input" type="password" value={accessToken} onChange={(e) => setAccessToken(e.target.value)} autoComplete="off" />
              </div>
            </div>
          )}
          {chosen?.needs.length ? (
            <p className="text-xs text-slate-500">
              Pëlqimin e jep pronari i llogarisë te banka (identifikimi i fortë, SCA) dhe vlen zakonisht 180 ditë. Tokeni ruhet i enkriptuar dhe nuk shfaqet më.
            </p>
          ) : null}
          <div className="flex gap-2">
            <button className="btn" disabled={busy || (form === 'connect' && !chosen?.available)} onClick={form === 'connect' ? connect : renew}>
              {busy ? 'Duke lidhur…' : form === 'connect' ? 'Lidh dhe sinkronizo' : 'Ruaj pëlqimin e ri'}
            </button>
            <button className="btn-secondary" onClick={() => setForm(null)}>Anulo</button>
          </div>
        </div>
      )}
      {error && <p className="text-sm text-red-700">{error}</p>}
    </section>
  );
}
