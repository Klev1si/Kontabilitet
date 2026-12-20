'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, eur, type Business, type Category, type Me } from '@/lib/api';
import { TopBar } from '@/components/top-bar';
import { daysLabel, fmtDate, type OfficeDashboard } from '@/lib/dashboard';

export default function HomePage() {
  const router = useRouter();
  const [me, setMe] = useState<Me>();
  const [list, setList] = useState<Business[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [office, setOffice] = useState<OfficeDashboard>();
  const [error, setError] = useState<string>();
  const [showForm, setShowForm] = useState(false);

  const load = useCallback(async () => {
    const [m, b, c] = await Promise.all([api<Me>('/auth/me'), api<Business[]>('/businesses'), api<Category[]>('/categories')]);
    setMe(m);
    setList(b);
    setCategories(c);
    api<OfficeDashboard>('/dashboard').then(setOffice, () => {});
  }, []);

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  // Përdoruesi i ftuar në një biznes të vetëm (p.sh. pronari ose arkëtari) shkon drejt te ai.
  useEffect(() => {
    if (me && me.firms.length === 0 && list.length === 1) router.replace(`/b/${list[0].id}`);
  }, [me, list, router]);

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
  const info = new Map(office?.businesses.map((x) => [x.id, x]));
  const upcoming = (office?.businesses ?? []).filter((x) => x.nextDeadline && x.nextDeadline.daysLeft <= 7).length;
  const withTasks = (office?.businesses ?? []).filter((x) => x.tasks.length || x.overdueCount).length;

  return (
    <>
      <TopBar me={me} />
      <main className="mx-auto max-w-5xl p-6">
        <div className="mb-6 flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-semibold">Bizneset</h1>
            <Link className="inline-block py-2 text-sm font-medium text-blue-700 hover:underline" href="/sef">SEF · Profili i zhvilluesit →</Link>
            {list.length > 0 && <span className="flex gap-4"><Link href="/calendar" className="text-sm text-blue-700 hover:underline">Kalendari i afateve →</Link><Link href="/analytics" className="text-sm text-blue-700 hover:underline">Analitika e bizneseve →</Link></span>}
            {office && list.length > 0 && (
              <p className="text-sm text-slate-500">
                {upcoming ? `${upcoming} me afat brenda 7 ditëve` : 'Asnjë afat brenda 7 ditëve'} · {withTasks ? `${withTasks} me detyra ose borxhe të vonuara` : 'asnjë detyrë në pritje'}
              </p>
            )}
          </div>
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
              <label className="label" htmlFor="nui">NUI (9 shifra) ose numri personal (10 shifra)</label>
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
          <p className="card text-slate-600">{adminFirm ? 'Nuk ka ende biznese. Shto biznesin e parë.' : 'Nuk keni ende qasje në asnjë biznes. Zyra e kontabilitetit ju dërgon një ftesë me email.'}</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {list.map((b) => {
              const x = info.get(b.id);
              const dl = x?.nextDeadline;
              const late = dl && dl.daysLeft < 0;
              const soon = dl && dl.daysLeft <= 3;
              const taskCount = x?.tasks.reduce((s, t) => s + t.count, 0) ?? 0;
              return (
                <Link key={b.id} href={`/b/${b.id}`} className="card block hover:border-blue-400">
                  <div className="text-lg font-medium">{b.name}</div>
                  <div className="mt-1 text-sm text-slate-500">
                    {catName(b.categoryKey)}
                    {b.nui ? ` · NUI ${b.nui}` : ''}
                    {b.vatRegistered ? ' · TVSH' : ''}
                  </div>
                  {x && (
                    <ul className="mt-3 space-y-1 border-t border-slate-100 pt-3 text-sm">
                      {dl ? (
                        <li className="flex justify-between gap-3">
                          <span className="truncate">{dl.label}</span>
                          <span className={`whitespace-nowrap tabular-nums ${late ? 'font-semibold text-red-700' : soon ? 'font-semibold text-amber-700' : 'text-slate-600'}`}>
                            {fmtDate(dl.due)} · {daysLabel(dl.daysLeft)}
                          </span>
                        </li>
                      ) : <li className="text-slate-500">Asnjë afat i hapur</li>}
                      {x.overdueCount > 0 && x.overdueReceivables && (
                        <li className="flex justify-between gap-3"><span>Borxhe të klientëve me afat të kaluar</span><span className="tabular-nums text-red-700">{eur(x.overdueReceivables)} €</span></li>
                      )}
                      {taskCount > 0 && (
                        <li className="flex justify-between gap-3" title={x.tasks.map((t) => `${t.label}: ${t.count}`).join('\n')}>
                          <span className="truncate">{x.tasks.map((t) => t.label).join(', ')}</span>
                          <span className="rounded-full bg-amber-100 px-2 text-xs font-medium tabular-nums text-amber-800">{taskCount}</span>
                        </li>
                      )}
                    </ul>
                  )}
                </Link>
              );
            })}
          </div>
        )}
      </main>
    </>
  );
}
