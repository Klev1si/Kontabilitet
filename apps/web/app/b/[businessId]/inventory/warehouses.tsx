'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import type { Warehouse } from '@/lib/inventory';

export function Warehouses({ businessId, warehouses, canManage, onChange }: {
  businessId: string; warehouses: Warehouse[]; canManage: boolean; onChange: () => void;
}) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string>();

  async function run(fn: () => Promise<unknown>) {
    setError(undefined);
    try {
      await fn();
      onChange();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const patch = (w: Warehouse, body: Partial<Warehouse>) => run(() => api(`/businesses/${businessId}/inventory/warehouses/${w.id}`, { method: 'PATCH', json: body }));

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-500">Magazina kryesore krijohet vetë me artikullin e parë. Kuponat fiskalë dhe faturat pa magazinë të zgjedhur përdorin magazinën kryesore.</p>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead><tr><th>Emri</th><th className="w-40">Statusi</th><th className="w-72" /></tr></thead>
          <tbody>
            {warehouses.map((w) => (
              <tr key={w.id} className={w.active ? '' : 'text-slate-400'}>
                <td>{w.name}</td>
                <td>{w.isDefault ? <span className="rounded bg-blue-100 px-1.5 text-xs text-blue-800">Kryesore</span> : w.active ? 'Aktive' : 'Joaktive'}</td>
                <td className="space-x-3 text-right text-sm">
                  {canManage && (
                    <>
                      <button className="text-blue-700 hover:underline" onClick={() => {
                        const n = prompt('Emri i ri i magazinës', w.name);
                        if (n && n !== w.name) patch(w, { name: n });
                      }}>Riemërto</button>
                      {!w.isDefault && w.active && <button className="text-blue-700 hover:underline" onClick={() => patch(w, { isDefault: true })}>Bëje kryesore</button>}
                      {!w.isDefault && <button className="text-blue-700 hover:underline" onClick={() => patch(w, { active: !w.active })}>{w.active ? 'Çaktivizo' : 'Aktivizo'}</button>}
                    </>
                  )}
                </td>
              </tr>
            ))}
            {warehouses.length === 0 && <tr><td colSpan={3} className="py-6 text-center text-slate-500">Nuk ka ende magazina.</td></tr>}
          </tbody>
        </table>
      </div>
      {canManage && (
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); run(() => api(`/businesses/${businessId}/inventory/warehouses`, { method: 'POST', json: { name } }).then(() => setName(''))); }}>
          <input className="input max-w-xs" placeholder="Emri i magazinës së re" aria-label="Emri i magazinës së re" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn" disabled={name.trim().length < 2}>Shto magazinë</button>
        </form>
      )}
    </div>
  );
}
