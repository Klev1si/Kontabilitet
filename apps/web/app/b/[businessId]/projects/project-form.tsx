'use client';

import { useEffect, useState } from 'react';
import { api, type Account } from '@/lib/api';
import type { ProjectDetail } from '@/lib/projects';

type Partner = { id: string; name: string; isCustomer: boolean };

/** Të dhënat e projektit: investitori, kontrata, buxheti, garancia dhe llogaria e të hyrave për situacionet. */
export function ProjectForm({ businessId, initial, onSaved, onCancel }: {
  businessId: string; initial?: ProjectDetail; onSaved: (p: ProjectDetail) => void; onCancel: () => void;
}) {
  const [partners, setPartners] = useState<Partner[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [f, setF] = useState({
    code: initial?.code ?? '', name: initial?.name ?? '', partnerId: initial?.partnerId ?? '', startDate: initial?.startDate ?? '', endDate: initial?.endDate ?? '',
    contractValue: initial?.contractValue ?? '', budget: initial?.budget ?? '', retentionPercent: initial ? String(Number(initial.retentionPercent)) : '0',
    revenueAccountId: initial?.revenueAccountId ?? '', vatRate: initial ? String(Number(initial.vatRate)) : '18', notes: initial?.notes ?? '',
  });
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  useEffect(() => {
    api<Partner[]>(`/businesses/${businessId}/partners`).then((p) => setPartners(p.filter((x) => x.isCustomer)), () => undefined);
    api<Account[]>(`/businesses/${businessId}/accounts`).then((a) => setAccounts(a.filter((x) => x.type === 'revenue' && x.isPostable && x.isActive)), () => undefined);
  }, [businessId]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const p = await api<ProjectDetail>(`/businesses/${businessId}/projects${initial ? `/${initial.id}` : ''}`, { method: initial ? 'PUT' : 'POST', json: f });
      onSaved(p);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} className="card space-y-4">
      <h2 className="font-medium">{initial ? 'Ndrysho projektin' : 'Projekt i ri'}</h2>
      <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
        <div><label className="label" htmlFor="p-code">Kodi</label><input id="p-code" className="input" value={f.code} onChange={set('code')} placeholder="SH-01" required /></div>
        <div><label className="label" htmlFor="p-name">Emri</label><input id="p-name" className="input" value={f.name} onChange={set('name')} placeholder="Shkolla në Arbanë" required /></div>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="sm:col-span-1">
          <label className="label" htmlFor="p-partner">Investitori / klienti</label>
          <select id="p-partner" className="input" value={f.partnerId} onChange={set('partnerId')}>
            <option value="">— pa klient (qendër kostoje) —</option>
            {partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        <div><label className="label" htmlFor="p-start">Fillimi</label><input id="p-start" type="date" className="input" value={f.startDate} onChange={set('startDate')} /></div>
        <div><label className="label" htmlFor="p-end">Mbarimi (plan)</label><input id="p-end" type="date" className="input" value={f.endDate} onChange={set('endDate')} /></div>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <div><label className="label" htmlFor="p-contract">Vlera e kontratës pa TVSH (€)</label><input id="p-contract" className="input" inputMode="decimal" value={f.contractValue} onChange={set('contractValue')} /></div>
        <div><label className="label" htmlFor="p-budget">Buxheti i kostove (€)</label><input id="p-budget" className="input" inputMode="decimal" value={f.budget} onChange={set('budget')} /></div>
        <div><label className="label" htmlFor="p-ret">Garancia e mbajtur (%)</label><input id="p-ret" className="input" inputMode="decimal" value={f.retentionPercent} onChange={set('retentionPercent')} /></div>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <label className="label" htmlFor="p-acc">Llogaria e të hyrave për situacionet</label>
          <select id="p-acc" className="input" value={f.revenueAccountId} onChange={set('revenueAccountId')}>
            <option value="">Automatikisht (4200 Të hyrat nga shërbimet)</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="p-vat">TVSH në situacione</label>
          <select id="p-vat" className="input" value={f.vatRate} onChange={set('vatRate')}>
            <option value="18">18%</option><option value="8">8%</option><option value="0">0%</option>
          </select>
        </div>
      </div>
      <div><label className="label" htmlFor="p-notes">Shënime</label><textarea id="p-notes" className="input" rows={2} value={f.notes} onChange={set('notes')} /></div>
      {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
      <div className="flex gap-2">
        <button className="btn" disabled={busy}>{busy ? 'Duke ruajtur…' : 'Ruaj'}</button>
        <button type="button" className="btn-secondary" onClick={onCancel}>Anulo</button>
      </div>
    </form>
  );
}
