'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, type Business, type Category, type Me } from '@/lib/api';
import { TopBar } from '@/components/top-bar';

export default function HomePage() {
  const [me, setMe] = useState<Me>();
  const [list, setList] = useState<Business[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [error, setError] = useState<string>();
  const [showForm, setShowForm] = useState(false);

  const load = useCallback(async () => {
    const [m, b, c] = await Promise.all([api<Me>('/auth/me'), api<Business[]>('/businesses'), api<Category[]>('/categories')]);
    setMe(m);
    setList(b);
    setCategories(c);
  }, []);

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  const adminFirm = me?.firms.find((f) => f.role === 'owner' || f.role === 'admin');

  async function onCreate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setError(undefined);
    try {
      await api('/businesses', {
        method: 'POST',
        json: {
          firmId: adminFirm?.id,
          name: f.get('name'),
          categoryKey: f.get('categoryKey'),
          nui: (f.get('nui') as string) || undefined,
          vatNumber: (f.get('vatNumber') as string) || undefined,
          vatRegistered: f.get('vatRegistered') === 'on',
        },
      });
      setShowForm(false);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const catName = (k: string) => categories.find((c) => c.key === k)?.name ?? k;

  return (
    <>
      <TopBar me={me} />
      <main className="mx-auto max-w-5xl p-6">
        <div className="mb-6 flex items-center justify-between">
          <h1 className="text-2xl font-semibold">Bizneset</h1>
          {adminFirm && (
            <button className="btn" onClick={() => setShowForm((s) => !s)}>
              {showForm ? 'Mbyll' : 'Shto biznes'}
            </button>
          )}
        </div>

        {error && <p className="mb-4 rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

        {showForm && (
          <form onSubmit={onCreate} className="card mb-6 grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="label" htmlFor="name">Emri i biznesit</label>
              <input className="input" id="name" name="name" required />
            </div>
            <div>
              <label className="label" htmlFor="categoryKey">Kategoria</label>
              <select className="input" id="categoryKey" name="categoryKey" required>
                {categories.map((c) => (
                  <option key={c.key} value={c.key}>{c.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="nui">NUI (9 shifra)</label>
              <input className="input" id="nui" name="nui" pattern="\d{9,10}" inputMode="numeric" />
            </div>
            <div>
              <label className="label" htmlFor="vatNumber">Numri i TVSH-së</label>
              <input className="input" id="vatNumber" name="vatNumber" />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="vatRegistered" /> I regjistruar për TVSH
            </label>
            <div className="sm:col-span-2">
              <button className="btn">Krijo biznesin</button>
              <p className="mt-2 text-xs text-slate-500">Plani kontabël krijohet automatikisht sipas kategorisë.</p>
            </div>
          </form>
        )}

        {list.length === 0 ? (
          <p className="card text-slate-600">Nuk ka ende biznese. {adminFirm ? 'Shto biznesin e parë.' : ''}</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {list.map((b) => (
              <Link key={b.id} href={`/b/${b.id}/journal`} className="card block hover:border-blue-400">
                <div className="text-lg font-medium">{b.name}</div>
                <div className="mt-1 text-sm text-slate-500">
                  {catName(b.categoryKey)}
                  {b.nui ? ` · NUI ${b.nui}` : ''}
                  {b.vatRegistered ? ' · TVSH' : ''}
                </div>
              </Link>
            ))}
          </div>
        )}
      </main>
    </>
  );
}
