'use client';

import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { api, eur } from '@/lib/api';
import { fmtDate } from '@/lib/dashboard';
import { DeclarationBox } from '@/components/declaration-box';

type Row = {
  invoiceId: string; number: string; date: string; partnerId: string; partnerName: string; nui: string | null; personalNumber: string | null;
  category: string; categoryLabel: string; rate: string; base: string; amount: string;
};
type Period = {
  year: number; month: number; due: string; total: string; rows: Row[];
  byCategory: { category: string; label: string; count: number; rates: string[]; base: string; amount: string }[];
  cancelled: Row[];
  account: { code: string; opening: string; credit: string; debit: string; closing: string };
  missingIds: { invoiceId: string; number: string; partnerName: string }[];
  declaration: { id: string; changedSinceFiling: boolean } | null;
};
type Annual = {
  year: number; due: string; base: string; total: string; months: string[];
  payees: { partnerId: string; partnerName: string; nui: string | null; personalNumber: string | null; label: string; count: number; base: string; amount: string }[];
};

const MONTHS = ['Janar', 'Shkurt', 'Mars', 'Prill', 'Maj', 'Qershor', 'Korrik', 'Gusht', 'Shtator', 'Tetor', 'Nëntor', 'Dhjetor'];
const rate = (r: string) => `${Number(r).toLocaleString('de-DE')}%`;

export default function Page() {
  return (
    <Suspense>
      <WithholdingPage />
    </Suspense>
  );
}

function WithholdingPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const params = useSearchParams();
  const [sel, setSel] = useState<{ year: number; month: number }>();
  const [tab, setTab] = useState<'month' | 'year'>('month');
  const [data, setData] = useState<Period>();
  const [annual, setAnnual] = useState<Annual>();
  const [error, setError] = useState<string>();

  // Si parazgjedhje muaji i kaluar (deklarohet deri më 15 të këtij muaji); lexohet vetëm në shfletues.
  useEffect(() => {
    const y = Number(params.get('year'));
    const m = Number(params.get('month'));
    if (y && m) return setSel({ year: y, month: m });
    const d = new Date();
    setSel(d.getMonth() === 0 ? { year: d.getFullYear() - 1, month: 12 } : { year: d.getFullYear(), month: d.getMonth() });
  }, [params]);

  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (!sel) return;
    setError(undefined);
    if (tab === 'month') api<Period>(`/businesses/${businessId}/withholding?year=${sel.year}&month=${sel.month}`).then(setData, (e) => setError(e.message));
    else api<Annual>(`/businesses/${businessId}/withholding/annual?year=${sel.year}`).then(setAnnual, (e) => setError(e.message));
  }, [businessId, sel, tab, reload]);

  function shift(delta: number) {
    setSel((s) => {
      if (!s) return s;
      if (tab === 'year') return { ...s, year: s.year + delta };
      const i = s.year * 12 + (s.month - 1) + delta;
      return { year: Math.floor(i / 12), month: (i % 12) + 1 };
    });
  }

  const csv = sel && (tab === 'month'
    ? `/api/businesses/${businessId}/withholding/period.csv?year=${sel.year}&month=${sel.month}`
    : `/api/businesses/${businessId}/withholding/annual.csv?year=${sel.year}`);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Tatimi në burim</h1>
        <div className="flex items-center gap-2">
          <div className="mr-2 flex rounded-md border border-slate-300 text-sm">
            <button className={`px-3 py-1.5 ${tab === 'month' ? 'bg-slate-800 text-white' : ''}`} onClick={() => setTab('month')}>Deklarata mujore</button>
            <button className={`px-3 py-1.5 ${tab === 'year' ? 'bg-slate-800 text-white' : ''}`} onClick={() => setTab('year')}>Lista vjetore</button>
          </div>
          <button className="btn-secondary px-3" onClick={() => shift(-1)} aria-label="Periudha e kaluar">←</button>
          {tab === 'month' && (
            <select className="input max-w-36" value={sel?.month ?? ''} aria-label="Muaji" onChange={(e) => setSel((x) => x && { ...x, month: Number(e.target.value) })}>
              {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
            </select>
          )}
          <input className="input max-w-24" type="number" value={sel?.year ?? ''} aria-label="Viti" onChange={(e) => setSel((x) => x && { ...x, year: Number(e.target.value) })} />
          <button className="btn-secondary px-3" onClick={() => shift(1)} aria-label="Periudha tjetër">→</button>
          {csv && <a className="btn-secondary" href={csv}>CSV</a>}
        </div>
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {tab === 'month' && data && sel && data.year === sel.year && data.month === sel.month && (
        <>
          <div className="grid gap-4 md:grid-cols-3">
            <div className="card">
              <div className="text-sm text-slate-500">Tatimi i mbajtur · {MONTHS[data.month - 1]} {data.year}</div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{eur(data.total)} €</div>
              <div className="mt-1 text-sm text-slate-500">{data.rows.length} pagesa</div>
            </div>
            <div className="card">
              <div className="text-sm text-slate-500">Afati i deklarimit dhe pagesës</div>
              <div className="mt-1 text-2xl font-semibold">{fmtDate(data.due)}</div>
              <div className="mt-1 text-sm text-slate-500">Formulari WR në EDI</div>
            </div>
            <div className="card text-sm">
              <div className="text-slate-500">Llogaria {data.account.code} (detyrimi ndaj ATK-së)</div>
              <dl className="mt-2 grid grid-cols-2 gap-y-0.5">
                <dt>Në fillim të muajit</dt><dd className="num">{eur(data.account.opening)}</dd>
                <dt>I mbajtur në muaj</dt><dd className="num">{eur(data.account.credit)}</dd>
                <dt>I paguar / stornuar</dt><dd className="num">−{eur(data.account.debit)}</dd>
                <dt className="font-semibold">Në fund të muajit</dt><dd className="num font-semibold">{eur(data.account.closing)}</dd>
              </dl>
            </div>
          </div>

          {(Number(data.total) !== 0 || data.declaration) && (
            <DeclarationBox businessId={businessId} kind="withholding" year={data.year} month={data.month}
              changedSinceFiling={data.declaration?.changedSinceFiling} onChange={() => setReload((x) => x + 1)} />
          )}

          {data.missingIds.length > 0 && (
            <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
              Pa numër personal ose NUI: {data.missingIds.map((m) => `${m.partnerName} (${m.number})`).join(', ')}. Plotësoje te Partnerët, që marrësi të identifikohet në deklaratë.
            </p>
          )}
          {data.cancelled.length > 0 && (
            <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
              Fatura të këtij muaji të anuluara më pas: {data.cancelled.map((c) => `${c.number} (${eur(c.amount)} €)`).join(', ')}. Nëse ishin deklaruar, bëj deklaratë korrigjuese.
            </p>
          )}

          <div className="card overflow-x-auto p-0">
            <table className="table">
              <thead>
                <tr><th>Kategoria</th><th className="num">Pagesa</th><th className="num">Norma</th><th className="num">Baza</th><th className="num">Tatimi</th></tr>
              </thead>
              <tbody>
                {data.byCategory.map((c) => (
                  <tr key={c.category}>
                    <td>{c.label}</td><td className="num">{c.count}</td><td className="num">{c.rates.map(rate).join(', ')}</td>
                    <td className="num">{eur(c.base)}</td><td className="num font-medium">{eur(c.amount)}</td>
                  </tr>
                ))}
                {data.byCategory.length === 0 && <tr><td colSpan={5} className="py-6 text-center text-slate-500">Asnjë pagesë me tatim në burim në këtë muaj.</td></tr>}
              </tbody>
            </table>
          </div>

          {data.rows.length > 0 && (
            <div className="card overflow-x-auto p-0">
              <table className="table">
                <thead>
                  <tr><th>Data</th><th>Fatura</th><th>Marrësi</th><th>Nr. personal / NUI</th><th>Kategoria</th><th className="num">Baza</th><th className="num">Norma</th><th className="num">Tatimi</th></tr>
                </thead>
                <tbody>
                  {data.rows.map((r, index) => (
                    <tr key={r.invoiceId + '-' + index}>
                      <td className="whitespace-nowrap">{fmtDate(r.date)}</td>
                      <td><Link className="text-blue-700 hover:underline" href={`/b/${businessId}/invoices/${r.invoiceId}`}>{r.number}</Link></td>
                      <td>{r.partnerName}</td>
                      <td className="tabular-nums">{r.personalNumber ?? r.nui ?? <span className="text-amber-700">mungon</span>}</td>
                      <td>{r.categoryLabel}</td>
                      <td className="num">{eur(r.base)}</td><td className="num">{rate(r.rate)}</td><td className="num font-medium">{eur(r.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-sm text-slate-500">
            Për pagesat e fermerëve me mbajtje 3% te Banka ose Arka, shfaqet çdo këst sipas datës së pagesës. Pagesën te ATK regjistroje në llogarinë 2330.
          </p>
        </>
      )}

      {tab === 'year' && annual && sel && annual.year === sel.year && (
        <>
          <div className="grid gap-4 md:grid-cols-3">
            <div className="card">
              <div className="text-sm text-slate-500">Tatimi i mbajtur · {annual.year}</div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{eur(annual.total)} €</div>
              <div className="mt-1 text-sm text-slate-500">mbi bazën {eur(annual.base)} €</div>
            </div>
            <div className="card">
              <div className="text-sm text-slate-500">Afati i listës vjetore</div>
              <div className="mt-1 text-2xl font-semibold">{fmtDate(annual.due)}</div>
              <div className="mt-1 text-sm text-slate-500">Pagesat dhe tatimi sipas marrësit</div>
            </div>
          </div>
          <div className="card overflow-x-auto p-0">
            <table className="table">
              <thead>
                <tr><th>Marrësi</th><th>Nr. personal / NUI</th><th>Kategoria</th><th className="num">Pagesa</th><th className="num">Baza</th><th className="num">Tatimi</th></tr>
              </thead>
              <tbody>
                {annual.payees.map((p) => (
                  <tr key={`${p.partnerId}-${p.label}`}>
                    <td>{p.partnerName}</td><td className="tabular-nums">{p.personalNumber ?? p.nui ?? <span className="text-amber-700">mungon</span>}</td>
                    <td>{p.label}</td><td className="num">{p.count}</td><td className="num">{eur(p.base)}</td><td className="num font-medium">{eur(p.amount)}</td>
                  </tr>
                ))}
                {annual.payees.length === 0 && <tr><td colSpan={6} className="py-6 text-center text-slate-500">Asnjë pagesë me tatim në burim në këtë vit.</td></tr>}
              </tbody>
              {annual.payees.length > 0 && (
                <tfoot>
                  <tr className="font-semibold"><td colSpan={4}>Gjithsej</td><td className="num">{eur(annual.base)}</td><td className="num">{eur(annual.total)}</td></tr>
                </tfoot>
              )}
            </table>
          </div>
          <div className="card overflow-x-auto p-0">
            <table className="table">
              <thead><tr>{MONTHS.map((m) => <th key={m} className="num">{m.slice(0, 3)}</th>)}</tr></thead>
              <tbody><tr>{annual.months.map((v, i) => <td key={i} className="num">{eur(v)}</td>)}</tr></tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
