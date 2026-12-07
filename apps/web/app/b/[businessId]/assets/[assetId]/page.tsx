'use client';

import { Attachments } from '@/components/attachments';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, eur } from '@/lib/api';
import { useCan } from '@/components/business-context';
import { fmtDate } from '@/lib/dashboard';
import { lifeLabel, monthLabel, monthRange, type AssetDetail, type TaxCategory } from '@/lib/assets';
import { AssetForm } from '../asset-form';

function Dispose({ asset, businessId, onDone, onCancel }: { asset: AssetDetail; businessId: string; onDone: (a: AssetDetail) => void; onCancel: () => void }) {
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  // Parashikim: amortizimi deri në muajin e nxjerrjes sipas planit
  const row = asset.schedule.filter((s) => s.month <= `${date.slice(0, 7)}-01`).at(-1);
  const accumulated = row ? row.accumulated : asset.accumulated;
  const bookValue = (Number(asset.cost) - Number(accumulated)).toFixed(2);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!confirm(`Të nxirret nga përdorimi ${asset.label} më ${fmtDate(date)}? Ky veprim nuk kthehet.`)) return;
    setBusy(true);
    setError(undefined);
    try {
      onDone(await api<AssetDetail>(`/businesses/${businessId}/assets/${asset.id}/dispose`, { method: 'POST', json: { date, reason } }));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="card space-y-4 border-red-200">
      <h2 className="font-medium">Nxirre nga përdorimi</h2>
      <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
        <div>
          <label className="label" htmlFor="x-date">Data</label>
          <input id="x-date" type="date" className="input" required value={date} min={asset.acquisitionDate} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="x-reason">Arsyeja</label>
          <input id="x-reason" className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="p.sh. u shit, u prish, u vodh" maxLength={200} />
        </div>
      </div>
      <div className="rounded-md bg-slate-50 p-3 text-sm text-slate-700">
        <p>Postohet amortizimi deri në muajin e nxjerrjes, pastaj regjistrimi:</p>
        <ul className="mt-1 list-inside list-disc tabular-nums">
          <li>Dr 1690 Amortizimi i akumuluar {eur(accumulated)}</li>
          {Number(bookValue) > 0 && <li>Dr 5900 Shpenzime të tjera (vlera neto e mbetur) {eur(bookValue)}</li>}
          <li>Cr {asset.account?.code} {asset.account?.name} {eur(asset.cost)}</li>
        </ul>
        <p className="mt-2">Nëse aseti shitet, lësho veç faturën e shitjes me llogarinë 4900 Të hyra të tjera.</p>
      </div>
      {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
      <div className="flex gap-2">
        <button className="btn bg-red-700! hover:bg-red-800!" disabled={busy}>{busy ? 'Duke postuar…' : 'Nxirre nga përdorimi'}</button>
        <button type="button" className="btn-secondary" onClick={onCancel}>Anulo</button>
      </div>
    </form>
  );
}

export default function AssetPage() {
  const { businessId, assetId } = useParams<{ businessId: string; assetId: string }>();
  const router = useRouter();
  const can = useCan();
  const canManage = can('assets.manage');
  const [a, setA] = useState<AssetDetail>();
  const [cats, setCats] = useState<TaxCategory[]>([]);
  const [mode, setMode] = useState<'view' | 'edit' | 'dispose'>('view');
  const [showPlan, setShowPlan] = useState(false);
  const [error, setError] = useState<string>();
  const url = `/businesses/${businessId}/assets/${assetId}`;

  const load = useCallback(() => api<AssetDetail>(url).then(setA, (e) => setError(e.message)), [url]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { api<TaxCategory[]>(`/businesses/${businessId}/assets/tax-categories`).then(setCats, () => undefined); }, [businessId]);

  async function remove() {
    if (!a || !confirm(`Të fshihet ${a.label} ${a.name} nga regjistri?`)) return;
    try {
      await api(url, { method: 'DELETE' });
      router.push(`/b/${businessId}/assets`);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (!a) return error ? <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p> : <p className="text-sm text-slate-500">Duke ngarkuar…</p>;
  const active = a.status === 'active';
  const started = a.postings.length > 0;
  const today = `${new Date().toISOString().slice(0, 7)}-01`;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link className="text-sm text-slate-600 hover:underline" href={`/b/${businessId}/assets`}>← Asetet fikse</Link>
        {canManage && active && mode === 'view' && (
          <div className="flex gap-2">
            <button className="btn-secondary" onClick={() => setMode('edit')}>Ndrysho</button>
            {!started && <button className="btn-secondary" onClick={remove}>Fshi</button>}
            <button className="btn-secondary text-red-700!" onClick={() => setMode('dispose')}>Nxirre nga përdorimi</button>
          </div>
        )}
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      <header>
        <p className="text-sm text-slate-500">{a.label} · {a.account?.code} {a.account?.name}</p>
        <h1 className="text-2xl font-semibold">{a.name}</h1>
        {!active && (
          <p className="mt-2 rounded-md bg-slate-100 p-3 text-sm text-slate-700">
            Nxjerrë nga përdorimi më {fmtDate(a.disposedAt!)}{a.disposal && <> · regjistrimi nr. {a.disposal.number}: {a.disposal.description}</>}
          </p>
        )}
      </header>

      {mode === 'edit' && <AssetForm businessId={businessId} asset={a} locked={started} onCancel={() => setMode('view')} onSaved={(x) => { setA(x); setMode('view'); }} />}
      {mode === 'dispose' && <Dispose asset={a} businessId={businessId} onCancel={() => setMode('view')} onDone={(x) => { setA(x); setMode('view'); }} />}

      <div className="grid gap-3 sm:grid-cols-4">
        {([['Kosto', a.cost], ['I akumuluar', a.accumulated], ['Vlera neto', a.bookValue], ['Në muaj', a.monthly]] as const).map(([k, v]) => (
          <div key={k} className="card py-4">
            <div className="text-sm text-slate-500">{k}</div>
            <div className="text-xl font-semibold tabular-nums">{eur(v)} €</div>
          </div>
        ))}
      </div>

      <dl className="card grid gap-x-8 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
        <div><dt className="text-slate-500">Blerë më</dt><dd>{fmtDate(a.acquisitionDate)}</dd></div>
        <div><dt className="text-slate-500">Jeta e dobishme</dt><dd>{lifeLabel(a.lifeMonths)} · {monthLabel(a.depreciationStart)} – {monthLabel(a.endMonth)}</dd></div>
        <div><dt className="text-slate-500">Amortizuar deri</dt><dd>{a.depreciatedThrough ? monthLabel(a.depreciatedThrough) : 'Ende pa amortizim'}</dd></div>
        <div><dt className="text-slate-500">Vlera e mbetur</dt><dd className="tabular-nums">{eur(a.salvage)} €</dd></div>
        {Number(a.openingAccumulated) > 0 && <div><dt className="text-slate-500">I akumuluar nga gjendja fillestare</dt><dd className="tabular-nums">{eur(a.openingAccumulated)} €</dd></div>}
        <div><dt className="text-slate-500">Tatimore</dt><dd>{cats.find((c) => c.key === a.taxCategory)?.name ?? a.taxCategory} · {Number(a.taxRate)}% në vit</dd></div>
        {a.notes && <div className="sm:col-span-2 lg:col-span-3"><dt className="text-slate-500">Shënime</dt><dd className="whitespace-pre-line">{a.notes}</dd></div>}
      </dl>

      <section className="card p-0">
        <h2 className="px-6 pt-5 font-medium">Amortizimi i postuar</h2>
        <div className="overflow-x-auto">
          <table className="table mt-2">
            <thead><tr><th className="pl-6">Muajt</th><th>Nga</th><th className="w-28">Regjistrimi</th><th className="w-32 num pr-6">Shuma</th></tr></thead>
            <tbody>
              {a.postings.map((p) => (
                <tr key={`${p.fromMonth}-${p.entryId}`}>
                  <td className="pl-6">{monthRange(p.fromMonth, p.toMonth)}</td>
                  <td className="text-slate-600">{p.runId ? 'Amortizimi mujor' : 'Nxjerrja nga përdorimi'}</td>
                  <td>Nr. {p.entryNumber}</td>
                  <td className="num pr-6">{eur(p.amount)}</td>
                </tr>
              ))}
              {a.postings.length === 0 && <tr><td colSpan={4} className="pl-6 text-slate-500">Ende pa amortizim. Postoje te skeda “Amortizimi mujor”.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card p-0">
        <button className="flex w-full items-center justify-between px-6 py-5 text-left font-medium" onClick={() => setShowPlan(!showPlan)} aria-expanded={showPlan}>
          Plani i amortizimit ({a.schedule.length} muaj)
          <span className="text-sm font-normal text-blue-700">{showPlan ? 'Fshih' : 'Shfaq'}</span>
        </button>
        {showPlan && (
          <div className="max-h-[28rem] overflow-auto">
            <table className="table">
              <thead className="sticky top-0 bg-white"><tr><th className="pl-6">Muaji</th><th className="num">Amortizimi</th><th className="num">I akumuluar</th><th className="num pr-6">Vlera neto</th></tr></thead>
              <tbody>
                {a.schedule.map((s) => {
                  const done = a.depreciatedThrough !== null && s.month <= a.depreciatedThrough;
                  return (
                    <tr key={s.month} className={s.month === today ? 'bg-blue-50' : done ? 'text-slate-500' : ''}>
                      <td className="pl-6">{monthLabel(s.month)}{done && <span className="ml-2 text-xs">✓</span>}</td>
                      <td className="num">{eur(s.amount)}</td>
                      <td className="num">{eur(s.accumulated)}</td>
                      <td className="num pr-6">{eur(s.bookValue)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Attachments businessId={businessId} entity="asset" entityId={assetId} title="Dokumentet e asetit (fatura, kontrata, garancia)" />
    </div>
  );
}
