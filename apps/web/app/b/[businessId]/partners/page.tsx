'use client';

import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, type Partner } from '@/lib/api';
import { useBusiness } from '@/components/business-context';

const KIND_LABEL: Record<Partner['kind'], string> = { customer: 'Klient', supplier: 'Furnitor', both: 'Klient dhe furnitor' };
const empty = { kind: 'customer' as Partner['kind'], name: '', nui: '', vatNumber: '', address: '', municipality: '', email: '', phone: '' };

export default function PartnersPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const business = useBusiness();
  const canManage = business?.access?.permissions.includes('partners.manage') ?? false;
  const [partners, setPartners] = useState<Partner[]>([]);
  const [form, setForm] = useState(empty);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api<Partner[]>(`/businesses/${businessId}/partners`).then(setPartners), [businessId]);
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const body = Object.fromEntries(Object.entries(form).filter(([, v]) => v !== ''));
      await api(`/businesses/${businessId}/partners`, { method: 'POST', json: body });
      setForm(empty);
      setShowForm(false);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(p: Partner) {
    setError(undefined);
    try {
      await api(`/businesses/${businessId}/partners/${p.id}`, { method: 'PATCH', json: { isActive: !p.isActive } });
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const set = (k: keyof typeof empty) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Partnerët</h1>
        {canManage && <button className="btn" onClick={() => setShowForm((s) => !s)}>{showForm ? 'Mbyll' : 'Partner i ri'}</button>}
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {showForm && (
        <form className="card grid gap-4 sm:grid-cols-2" onSubmit={save}>
          <div>
            <label className="label" htmlFor="p-name">Emri</label>
            <input className="input" id="p-name" required value={form.name} onChange={set('name')} />
          </div>
          <div>
            <label className="label" htmlFor="p-kind">Lloji</label>
            <select className="input" id="p-kind" value={form.kind} onChange={set('kind')}>
              {Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="p-nui">NUI (9 shifra)</label>
            <input className="input" id="p-nui" inputMode="numeric" value={form.nui} onChange={set('nui')} />
          </div>
          <div>
            <label className="label" htmlFor="p-vat">Numri i TVSH-së</label>
            <input className="input" id="p-vat" value={form.vatNumber} onChange={set('vatNumber')} />
          </div>
          <div>
            <label className="label" htmlFor="p-addr">Adresa</label>
            <input className="input" id="p-addr" value={form.address} onChange={set('address')} />
          </div>
          <div>
            <label className="label" htmlFor="p-mun">Komuna</label>
            <input className="input" id="p-mun" value={form.municipality} onChange={set('municipality')} />
          </div>
          <div>
            <label className="label" htmlFor="p-email">Email</label>
            <input className="input" id="p-email" type="email" value={form.email} onChange={set('email')} />
          </div>
          <div>
            <label className="label" htmlFor="p-phone">Telefoni</label>
            <input className="input" id="p-phone" value={form.phone} onChange={set('phone')} />
          </div>
          <div className="sm:col-span-2">
            <button className="btn" disabled={busy}>Ruaj partnerin</button>
          </div>
        </form>
      )}

      <div className="card p-0">
        <table className="table">
          <thead>
            <tr><th>Emri</th><th className="w-40">Lloji</th><th className="w-32">NUI</th><th>Adresa</th><th className="w-28">Statusi</th></tr>
          </thead>
          <tbody>
            {partners.map((p) => (
              <tr key={p.id} className={p.isActive ? '' : 'text-slate-400'}>
                <td className="font-medium">{p.name}</td>
                <td>{KIND_LABEL[p.kind]}</td>
                <td className="tabular-nums">{p.nui ?? '—'}</td>
                <td>{[p.address, p.municipality].filter(Boolean).join(', ') || '—'}</td>
                <td>
                  {canManage ? (
                    <button className="text-sm text-blue-700 hover:underline" onClick={() => toggleActive(p)}>{p.isActive ? 'Aktiv' : 'Joaktiv'}</button>
                  ) : p.isActive ? 'Aktiv' : 'Joaktiv'}
                </td>
              </tr>
            ))}
            {partners.length === 0 && <tr><td colSpan={5} className="text-center text-slate-500">Nuk ka ende partnerë. Shto klientët dhe furnitorët për t’i përdorur te faturat.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
