'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { api, eur } from '@/lib/api';
import { useCan } from '@/components/business-context';
import { useQueryParams } from '../reports/shell';
import { fmtDate } from '@/lib/dashboard';
import { period } from '@/lib/payroll';
import { lifeLabel, monthLabel, monthRange, type AssetRegister, type RunPreview, type RunSummary, type TaxReport } from '@/lib/assets';
import { AssetForm } from './asset-form';
import { ExportButtons } from '@/components/export-buttons';

const prevMonth = () => {
  const d = new Date();
  return d.getMonth() === 0 ? { year: d.getFullYear() - 1, month: 12 } : { year: d.getFullYear(), month: d.getMonth() };
};

function Register({ businessId, data, canManage }: { businessId: string; data?: AssetRegister; canManage: boolean }) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [showDisposed, setShowDisposed] = useState(false);
  if (!data) return <p className="text-sm text-slate-500">Duke ngarkuar…</p>;
  const list = data.assets.filter((a) => showDisposed || a.status === 'active');
  const disposedCount = data.assets.length - data.assets.filter((a) => a.status === 'active').length;

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3">
        {([['Kosto', data.totals.cost], ['Amortizimi i akumuluar', data.totals.accumulated], ['Vlera neto', data.totals.bookValue]] as const).map(([k, v]) => (
          <div key={k} className="card py-4">
            <div className="text-sm text-slate-500">{k}</div>
            <div className="text-xl font-semibold tabular-nums">{eur(v)} €</div>
          </div>
        ))}
      </div>

      {!data.ledgerCheck.ok && (
        <div className="rounded-md border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900" role="status">
          <p className="mb-2 font-medium">Regjistri nuk përputhet me librin kryesor</p>
          <table className="text-sm">
            <thead><tr className="text-left text-amber-800"><th className="pr-6 font-normal">Llogaria</th><th className="pr-6 text-right font-normal">Libri</th><th className="pr-6 text-right font-normal">Regjistri</th><th className="text-right font-normal">Diferenca</th></tr></thead>
            <tbody>
              {data.ledgerCheck.accounts.filter((a) => a.difference !== '0.00').map((a) => (
                <tr key={a.code}><td className="pr-6">{a.code} {a.name}</td><td className="pr-6 text-right tabular-nums">{eur(a.ledger)}</td><td className="pr-6 text-right tabular-nums">{eur(a.register)}</td><td className="text-right font-medium tabular-nums">{eur(a.difference)}</td></tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-amber-800">Shto në regjistër asetet e blera që mungojnë, ose kontrollo regjistrimet në këto llogari.</p>
        </div>
      )}

      {creating ? (
        <AssetForm businessId={businessId} onCancel={() => setCreating(false)} onSaved={(a) => router.push(`/b/${businessId}/assets/${a.id}`)} />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            {canManage && <button className="btn" onClick={() => setCreating(true)}>Shto aset</button>}
            {data.assets.length > 0 && <ExportButtons path="assets" />}
          </div>
          {disposedCount > 0 && (
            <label className="flex items-center gap-2 text-sm text-slate-600">
              <input type="checkbox" checked={showDisposed} onChange={(e) => setShowDisposed(e.target.checked)} /> Shfaq edhe të nxjerrat nga përdorimi ({disposedCount})
            </label>
          )}
        </div>
      )}

      <div className="card overflow-x-auto p-0">
        <table className="table min-w-[900px]">
          <thead>
            <tr>
              <th className="w-24">Nr.</th><th>Aseti</th><th className="w-28">Blerë më</th><th className="w-28">Jeta</th>
              <th className="w-28 num">Kosto</th><th className="w-28 num">I akumuluar</th><th className="w-28 num">Vlera neto</th><th className="w-36">Amortizuar deri</th>
            </tr>
          </thead>
          <tbody>
            {list.map((a) => (
              <tr key={a.id} className={a.status === 'disposed' ? 'text-slate-400' : ''}>
                <td><Link className="text-blue-700 hover:underline" href={`/b/${businessId}/assets/${a.id}`}>{a.label}</Link></td>
                <td>
                  {a.name}
                  <span className="ml-2 text-xs text-slate-500">{a.account?.code}</span>
                  {a.status === 'disposed' && <span className="ml-2 rounded bg-slate-200 px-1.5 text-xs text-slate-600">Nxjerrë {fmtDate(a.disposedAt!)}</span>}
                  {a.status === 'active' && a.fullyDepreciated && <span className="ml-2 rounded bg-green-100 px-1.5 text-xs text-green-800">Amortizuar plotësisht</span>}
                </td>
                <td className="tabular-nums">{fmtDate(a.acquisitionDate)}</td>
                <td>{lifeLabel(a.lifeMonths)}</td>
                <td className="num">{eur(a.cost)}</td>
                <td className="num">{eur(a.accumulated)}</td>
                <td className="num font-medium">{eur(a.bookValue)}</td>
                <td className="text-slate-600">{a.depreciatedThrough ? monthLabel(a.depreciatedThrough) : '—'}</td>
              </tr>
            ))}
            {list.length === 0 && (
              <tr><td colSpan={8} className="text-slate-500">
                Nuk ka asete ende. Pajisjet, automjetet, mobiljet dhe kompjuterët që përdoren më shumë se një vit regjistrohen këtu dhe amortizohen çdo muaj.
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
      {data.ledgerCheck.ok && data.assets.length > 0 && <p className="text-xs text-slate-500">Regjistri përputhet me llogaritë {data.ledgerCheck.accounts.map((a) => a.code).join(', ')} në librin kryesor.</p>}
    </div>
  );
}

function Depreciation({ businessId, next, canManage, onChange }: { businessId: string; next: AssetRegister['nextRun'] | undefined; canManage: boolean; onChange: () => void }) {
  const [runs, setRuns] = useState<RunSummary[]>();
  const [sel, setSel] = useState(prevMonth());
  const [preview, setPreview] = useState<RunPreview>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const base = `/businesses/${businessId}/assets/depreciation`;

  const load = useCallback(() => api<RunSummary[]>(base).then(setRuns, (e) => setError(e.message)), [base]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (next) setSel({ year: next.year, month: next.month }); }, [next]);
  useEffect(() => {
    setPreview(undefined);
    api<RunPreview>(`${base}/preview`, { method: 'POST', json: sel }).then(setPreview, (e) => setError(e.message));
  }, [base, sel, runs]);

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
      await load();
      onChange();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }

  const latest = runs?.find((r) => r.status === 'posted');
  const years = Array.from({ length: 6 }, (_, i) => new Date().getFullYear() + 1 - i);

  return (
    <div className="space-y-5">
      <div className="card space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="label" htmlFor="d-month">Muaji</label>
            <select id="d-month" className="input" value={sel.month} onChange={(e) => setSel({ ...sel, month: Number(e.target.value) })}>
              {Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>{period(2000, i + 1).split(' ')[0]}</option>)}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="d-year">Viti</label>
            <select id="d-year" className="input" value={sel.year} onChange={(e) => setSel({ ...sel, year: Number(e.target.value) })}>
              {years.map((y) => <option key={y}>{y}</option>)}
            </select>
          </div>
          <p className="pb-2 text-sm text-slate-600">
            Amortizimi postohet në ditën e fundit të muajit: Dr 5500 Amortizimi / Cr 1690 Amortizimi i akumuluar. Muajt e papostuar më parë kapen automatikisht.
          </p>
        </div>
        {preview?.blocked && <p className="rounded-md bg-slate-100 p-3 text-sm text-slate-700">{preview.blocked}</p>}
        {preview && !preview.blocked && (
          preview.lines.length === 0 ? (
            <p className="text-sm text-slate-500">Nuk ka asgjë për të amortizuar deri në {period(preview.year, preview.month)}.</p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="table">
                  <thead><tr><th className="w-24">Nr.</th><th>Aseti</th><th>Muajt</th><th className="w-32 num">Amortizimi</th></tr></thead>
                  <tbody>
                    {preview.lines.map((l) => (
                      <tr key={l.assetId}><td>{l.label}</td><td>{l.name}</td><td className="text-slate-600">{monthRange(l.fromMonth, l.toMonth)}</td><td className="num">{eur(l.amount)}</td></tr>
                    ))}
                    <tr className="font-medium"><td colSpan={3}>Gjithsej · regjistrohet më {fmtDate(preview.entryDate)}</td><td className="num">{eur(preview.total)}</td></tr>
                  </tbody>
                </table>
              </div>
              {canManage && (
                <button className="btn" disabled={busy} onClick={() => act(() => api(base, { method: 'POST', json: sel }))}>
                  {busy ? 'Duke postuar…' : `Posto amortizimin për ${period(sel.year, sel.month)}`}
                </button>
              )}
            </>
          )
        )}
        {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
      </div>

      <div className="card overflow-x-auto p-0">
        <table className="table min-w-[640px]">
          <thead><tr><th>Muaji</th><th className="w-24 num">Asete</th><th className="w-32 num">Amortizimi</th><th className="w-28">Regjistrimi</th><th>Nga</th><th className="w-24" /></tr></thead>
          <tbody>
            {runs?.map((r) => (
              <tr key={r.id} className={r.status === 'cancelled' ? 'text-slate-400' : ''}>
                <td>
                  {period(r.year, r.month)}
                  {r.status === 'cancelled' && <span className="ml-1 rounded bg-slate-200 px-1.5 text-xs text-slate-600">Anuluar</span>}
                </td>
                <td className="num">{r.assetCount}</td>
                <td className="num">{eur(r.total)}</td>
                <td><Link className="text-blue-700 hover:underline" href={`/b/${businessId}/journal`}>Nr. {r.entryNumber}</Link></td>
                <td className="text-slate-600">{r.createdByName}</td>
                <td className="text-right">
                  {canManage && r.id === latest?.id && (
                    <button className="text-sm text-red-700 hover:underline" disabled={busy} onClick={() => {
                      const last = new Date(Date.UTC(r.year, r.month, 0)).toISOString().slice(0, 10);
                      const date = prompt(`Anulo amortizimin e ${period(r.year, r.month)}? Regjistrimi stornohet. Data e stornos (nëse muaji është mbyllur, jep një datë të hapur):`, last);
                      if (date) act(() => api(`${base}/${r.id}/cancel`, { method: 'POST', json: { date } }));
                    }}>Anulo</button>
                  )}
                </td>
              </tr>
            ))}
            {runs?.length === 0 && <tr><td colSpan={6} className="text-slate-500">Amortizimi nuk është postuar ende.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Tax({ businessId }: { businessId: string }) {
  const [year, setYear] = useState(new Date().getFullYear());
  const [r, setR] = useState<TaxReport>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    api<TaxReport>(`/businesses/${businessId}/assets/tax-report?year=${year}`).then(setR, (e) => setError(e.message));
  }, [businessId, year]);
  const name = (k: string) => r?.categories.find((c) => c.key === k)?.name ?? k;
  const low = r?.assets.filter((a) => a.lowValue && a.amount !== '0.00') ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3 print:hidden">
        <div>
          <label className="label" htmlFor="t-year">Viti</label>
          <select id="t-year" className="input" value={year} onChange={(e) => setYear(Number(e.target.value))}>
            {Array.from({ length: 6 }, (_, i) => new Date().getFullYear() - i).map((y) => <option key={y}>{y}</option>)}
          </select>
        </div>
        <ExportButtons path={`assets/tax?year=${year}`} />
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
        Amortizimi tatimor llogaritet linear me normat e secilit aset (të paracaktuara: ndërtesat 5%, makineritë 10%, automjetet, kompjuterët, mobiljet dhe të tjerat 20%),
        nga muaji i blerjes. Verifikoni normat me ligjin për tatimin në të ardhurat e korporatave në fuqi para deklarimit.
      </p>
      {r && (
        <>
          <div className="card overflow-x-auto p-0">
            <table className="table min-w-[720px]">
              <thead><tr><th>Kategoria</th><th className="w-20 num">Norma</th><th className="w-20 num">Asete</th><th className="w-28 num">Kosto</th><th className="w-32 num">Tatimore {r.year}</th><th className="w-32 num">Në libër {r.year}</th></tr></thead>
              <tbody>
                {r.categories.map((c) => (
                  <tr key={c.key}><td>{c.name}</td><td className="num">{Number(c.rate)}%</td><td className="num">{c.count}</td><td className="num">{eur(c.cost)}</td><td className="num">{eur(c.tax)}</td><td className="num">{eur(c.book)}</td></tr>
                ))}
                <tr className="font-medium"><td colSpan={4}>Gjithsej</td><td className="num">{eur(r.totals.tax)}</td><td className="num">{eur(r.totals.book)}</td></tr>
              </tbody>
            </table>
          </div>
          {r.totals.difference !== '0.00' && (
            <p className="text-sm text-slate-600">
              Diferenca tatimore − libër: <strong className="tabular-nums">{eur(r.totals.difference)} €</strong>
              {Number(r.totals.difference) > 0 ? ' (zbritje shtesë në deklaratë)' : ' (amortizimi në libër që nuk zbritet këtë vit)'}.
            </p>
          )}
          <div className="card overflow-x-auto p-0">
            <table className="table min-w-[860px]">
              <thead><tr><th className="w-24">Nr.</th><th>Aseti</th><th>Kategoria</th><th className="w-28">Blerë më</th><th className="w-20 num">Muaj</th><th className="w-28 num">Kosto</th><th className="w-28 num">Më parë</th><th className="w-28 num">Këtë vit</th><th className="w-28 num">Në libër</th></tr></thead>
              <tbody>
                {r.assets.map((a) => (
                  <tr key={a.id}>
                    <td><Link className="text-blue-700 hover:underline" href={`/b/${businessId}/assets/${a.id}`}>AF-{String(a.number).padStart(4, '0')}</Link></td>
                    <td>{a.name}{a.disposedAt && <span className="ml-2 text-xs text-slate-500">nxjerrë {fmtDate(a.disposedAt)}</span>}</td>
                    <td className="text-slate-600">{name(a.taxCategory)} · {Number(a.taxRate)}%</td>
                    <td className="tabular-nums">{fmtDate(a.acquisitionDate)}</td>
                    <td className="num">{a.months}</td>
                    <td className="num">{eur(a.cost)}</td>
                    <td className="num text-slate-500">{eur(a.before)}</td>
                    <td className="num font-medium">{eur(a.amount)}</td>
                    <td className="num">{eur(a.book)}</td>
                  </tr>
                ))}
                {r.assets.length === 0 && <tr><td colSpan={9} className="text-slate-500">Nuk ka asete për {r.year}.</td></tr>}
              </tbody>
            </table>
          </div>
          {low.length > 0 && (
            <p className="text-sm text-slate-600">
              {low.length === 1 ? 'Një aset kushton' : `${low.length} asete kushtojnë`} deri në 1.000 €. Sipas praktikës tatimore këto mund të zbriten si shpenzim në vitin e blerjes — kontrollojeni me ligjin në fuqi.
            </p>
          )}
        </>
      )}
    </div>
  );
}

function Assets() {
  const { businessId } = useParams<{ businessId: string }>();
  const can = useCan();
  const canManage = can('assets.manage');
  const [q, setQ] = useQueryParams({ tab: 'register' });
  const [data, setData] = useState<AssetRegister>();
  const [error, setError] = useState<string>();
  const load = useCallback(() => api<AssetRegister>(`/businesses/${businessId}/assets`).then(setData, (e) => setError(e.message)), [businessId]);
  useEffect(() => { load(); }, [load]);

  return (
    <div className="space-y-5">
      <div className="print:hidden">
        <h1 className="text-2xl font-semibold">Asetet fikse</h1>
        <p className="text-sm text-slate-500">Regjistri i aseteve, amortizimi linear mujor dhe amortizimi tatimor.</p>
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="flex gap-3 border-b border-slate-200 print:hidden">
        {([['register', `Regjistri${data ? ` (${data.assets.filter((a) => a.status === 'active').length})` : ''}`], ['depreciation', 'Amortizimi mujor'], ['tax', 'Amortizimi tatimor']] as const).map(([k, label]) => (
          <button key={k} onClick={() => setQ({ tab: k })}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${q.tab === k ? 'border-blue-600 font-medium text-blue-700' : 'border-transparent text-slate-600 hover:text-slate-900'}`}>
            {label}
          </button>
        ))}
      </div>
      {q.tab === 'register' && <Register businessId={businessId} data={data} canManage={canManage} />}
      {q.tab === 'depreciation' && <Depreciation businessId={businessId} next={data?.nextRun} canManage={canManage} onChange={load} />}
      {q.tab === 'tax' && <Tax businessId={businessId} />}
    </div>
  );
}

export default function AssetsPage() {
  return <Suspense><Assets /></Suspense>;
}
