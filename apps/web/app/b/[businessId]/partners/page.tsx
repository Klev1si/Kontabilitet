'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, type Partner } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import { PartnerForm } from '@/components/partner-form';

export default function PartnersPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const business = useBusiness();
  const canManage = business?.access?.permissions.includes('partners.manage') ?? false;
  const canReports = business?.access?.permissions.includes('reports.read') ?? false;

  const [rows, setRows] = useState<Partner[]>();
  const [role, setRole] = useState<'' | 'customer' | 'supplier'>('');
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<Partner | 'new'>();
  const [error, setError] = useState<string>();

  async function load() {
    const p = new URLSearchParams();
    if (role) p.set('role', role);
    if (q.trim()) p.set('q', q.trim());
    setRows(await api<Partner[]>(`/businesses/${businessId}/partners?${p}`));
  }

  useEffect(() => {
    const t = setTimeout(() => load().catch((e) => setError(e.message)), 200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessId, role, q]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Partnerët</h1>
        {canManage && <button className="btn" onClick={() => setEditing(editing === 'new' ? undefined : 'new')}>Partner i ri</button>}
      </div>

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {editing && (
        <div className="card">
          <PartnerForm
            key={editing === 'new' ? 'new' : editing.id}
            businessId={businessId}
            partner={editing === 'new' ? undefined : editing}
            onCancel={() => setEditing(undefined)}
            onSaved={async () => {
              setEditing(undefined);
              await load();
            }}
          />
        </div>
      )}

      <div className="flex flex-wrap gap-3">
        <input className="input max-w-xs" placeholder="Kërko emrin ose NUI…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Kërko" />
        <select className="input w-44" value={role} onChange={(e) => setRole(e.target.value as typeof role)} aria-label="Lloji">
          <option value="">Të gjithë</option>
          <option value="customer">Klientët</option>
          <option value="supplier">Furnitorët</option>
        </select>
      </div>

      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead>
            <tr><th>Emri</th><th className="w-32">NUI</th><th>Adresa</th><th>Kontakti</th><th className="w-40">Roli</th>{canReports && <th className="w-20" />}</tr>
          </thead>
          <tbody>
            {rows?.map((p) => (
              <tr key={p.id} className={canManage ? 'cursor-pointer hover:bg-slate-50' : ''} onClick={() => canManage && setEditing(p)}>
                <td className="font-medium">{p.name}</td>
                <td className="tabular-nums">{p.nui ?? '—'}</td>
                <td>{[p.address, p.city].filter(Boolean).join(', ') || '—'}</td>
                <td className="text-slate-600">{[p.email, p.phone].filter(Boolean).join(' · ') || '—'}</td>
                <td className="space-x-1">
                  {p.isCustomer && <span className="rounded bg-blue-50 px-2 py-0.5 text-xs text-blue-800">Klient</span>}
                  {p.isSupplier && <span className="rounded bg-violet-50 px-2 py-0.5 text-xs text-violet-800">Furnitor</span>}
                </td>
                {canReports && (
                  <td>
                    <Link className="text-sm text-blue-700 hover:underline" onClick={(e) => e.stopPropagation()}
                      href={`/b/${businessId}/reports/partner?partner=${p.id}&kind=${!p.isCustomer && p.isSupplier ? 'purchase' : 'sales'}`}>Kartela</Link>
                  </td>
                )}
              </tr>
            ))}
            {rows?.length === 0 && <tr><td colSpan={canReports ? 6 : 5} className="text-center text-slate-500">Nuk ka partnerë.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
