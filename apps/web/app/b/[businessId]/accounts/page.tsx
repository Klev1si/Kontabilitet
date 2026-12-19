'use client';

import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, type Account } from '@/lib/api';
import { useCan } from '@/components/business-context';

const TYPES: Record<string, string> = {
  asset: 'Aset',
  liability: 'Detyrim',
  equity: 'Kapital',
  revenue: 'Të hyra',
  expense: 'Shpenzim',
};

export default function AccountsPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [error, setError] = useState<string>();
  const can = useCan();

  async function load() {
    setAccounts(await api<Account[]>(`/businesses/${businessId}/accounts`));
  }
  useEffect(() => {
    load().catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessId]);

  async function onCreate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    setError(undefined);
    try {
      await api(`/businesses/${businessId}/accounts`, {
        method: 'POST',
        json: { code: f.get('code'), name: f.get('name'), type: f.get('type'), parentCode: (f.get('code') as string).slice(0, 1) },
      });
      form.reset();
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Plani kontabël</h1>
      {can('accounts.manage') && (
      <form onSubmit={onCreate} className="card flex flex-wrap items-end gap-3">
        <div className="w-28">
          <label className="label" htmlFor="code">Kodi</label>
          <input className="input" id="code" name="code" required pattern="\d+" />
        </div>
        <div className="min-w-64 flex-1">
          <label className="label" htmlFor="name">Emri</label>
          <input className="input" id="name" name="name" required />
        </div>
        <div className="w-40">
          <label className="label" htmlFor="type">Lloji</label>
          <select className="input" id="type" name="type">
            {Object.entries(TYPES).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </div>
        <button className="btn">Shto llogari</button>
      </form>
      )}
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="card p-0">
        <table className="table">
          <thead>
            <tr><th className="w-24">Kodi</th><th>Emri</th><th className="w-32">Lloji</th></tr>
          </thead>
          <tbody>
            {accounts.map((a) => (
              <tr key={a.id} className={a.isPostable ? '' : 'bg-slate-50 font-semibold'}>
                <td className="tabular-nums">{a.code}</td>
                <td className={a.isPostable ? 'pl-6' : ''}>{a.name}</td>
                <td className="text-slate-500">{TYPES[a.type]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
