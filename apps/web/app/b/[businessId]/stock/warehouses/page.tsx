'use client';

import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, type Warehouse } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import { ReportTabs, STOCK_TABS } from '@/components/report-tabs';

export default function WarehousesPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const business = useBusiness();
  const canManage = business?.access?.permissions.includes('inventory.manage') ?? false;
  const [list, setList] = useState<Warehouse[]>([]);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api<Warehouse[]>(`/businesses/${businessId}/warehouses`).then(setList), [businessId]);
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Magazinat</h1>
      <ReportTabs tabs={STOCK_TABS} />
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {canManage && (
        <form
          className="card flex flex-wrap items-end gap-4"
          onSubmit={(e) => { e.preventDefault(); run(async () => { await api(`/businesses/${businessId}/warehouses`, { method: 'POST', json: { code, name } }); setCode(''); setName(''); }); }}
        >
          <div>
            <label className="label" htmlFor="w-code">Kodi</label>
            <input className="input w-24" id="w-code" required value={code} onChange={(e) => setCode(e.target.value)} />
          </div>
          <div className="min-w-64 flex-1">
            <label className="label" htmlFor="w-name">Emri</label>
            <input className="input" id="w-name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="p.sh. Dyqani në Prizren" />
          </div>
          <button className="btn" disabled={busy}>Shto magazinën</button>
        </form>
      )}
      <div className="card p-0">
        <table className="table">
          <thead><tr><th className="w-24">Kodi</th><th>Emri</th><th className="w-28">Statusi</th></tr></thead>
          <tbody>
            {list.map((w) => (
              <tr key={w.id} className={w.isActive ? '' : 'text-slate-400'}>
                <td className="tabular-nums">{w.code}</td>
                <td>{w.name}</td>
                <td>
                  {canManage ? (
                    <button className="text-sm text-blue-700 hover:underline" disabled={busy}
                      onClick={() => run(() => api(`/businesses/${businessId}/warehouses/${w.id}`, { method: 'PATCH', json: { isActive: !w.isActive } }))}>
                      {w.isActive ? 'Aktive' : 'Joaktive'}
                    </button>
                  ) : w.isActive ? 'Aktive' : 'Joaktive'}
                </td>
              </tr>
            ))}
            {list.length === 0 && <tr><td colSpan={3} className="text-center text-slate-500">Magazina kryesore krijohet vetë me artikullin e parë mall.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
