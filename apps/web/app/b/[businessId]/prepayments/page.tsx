'use client';

import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { useCan } from '@/components/business-context';
import { api, eur } from '@/lib/api';
import { fmtDate } from '@/lib/dashboard';

type Regime = { key: string; label: string; hint: string; basis: 'profit' | 'gross' | 'none'; rate?: number; minimum?: string; verified: boolean };
type Declared = {
  id: string; quarter: number; regime: string; method: string | null; base: string; computed: string; amount: string; due: string;
  note: string | null; status: 'posted' | 'cancelled'; journalEntryId: string | null; createdAt: string; cancelledAt: string | null;
};
type Quarter = {
  quarter: number; label: string; from: string; to: string; due: string; ended: boolean; overdue: boolean; revenue: string;
  suggestion: { base: string; amount: string; explanation: string } | null;
  declared: Declared | null; cancelled: Declared[];
};
type Overview = {
  year: number; today: string; annualDue: string; grossLimit: string; grossLimitExceeded: boolean;
  settings: { regime: string; method: 'prior_year' | 'actual'; priorYearTax: string | null; saved: boolean };
  regime: Regime; regimes: Regime[];
  priorYear: { year: number; profit: string; tax: string; source: 'manual' | 'ledger' | 'return' };
  quarters: Quarter[];
  totals: { revenue: string; profit: string; declared: string; estimatedTax: string; remaining: string };
  accounts: { at: string; prepaid: { code: string; balance: string }; payable: { code: string; balance: string } };
};

const parseAmount = (v: string) => v.trim().replace(/\./g, '').replace(',', '.');

export default function Page() {
  return (
    <Suspense>
      <PrepaymentsPage />
    </Suspense>
  );
}

function PrepaymentsPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const params = useSearchParams();
  const can = useCan();
  const canPost = can('journal.post');
  const canCancel = can('journal.reverse');
  const [year, setYear] = useState<number>();
  const [data, setData] = useState<Overview>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<{ regime: string; method: 'prior_year' | 'actual'; priorYearTax: string }>();
  const [amounts, setAmounts] = useState<Record<number, string>>({});
  const base = `/businesses/${businessId}/prepayments`;

  // Si parazgjedhje viti i tremujorit të kaluar (në janar: viti i kaluar, për kështin e T4)
  useEffect(() => {
    const y = Number(params.get('year'));
    const d = new Date();
    setYear(y || (d.getMonth() === 0 ? d.getFullYear() - 1 : d.getFullYear()));
  }, [params]);

  function show(o: Overview) {
    setData(o);
    setForm({ regime: o.settings.regime, method: o.settings.method, priorYearTax: o.settings.priorYearTax ? eur(o.settings.priorYearTax) : '' });
    setAmounts(Object.fromEntries(o.quarters.filter((q) => q.suggestion).map((q) => [q.quarter, eur(q.suggestion!.amount)])));
  }

  useEffect(() => {
    if (!year) return;
    setError(undefined);
    api<Overview>(`${base}?year=${year}`).then(show, (e) => setError(e.message));
  }, [base, year]);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
      show(await api<Overview>(`${base}?year=${year}`));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const saveSettings = () => run(() => api(`${base}/${year}/settings`, {
    method: 'PUT',
    json: { regime: form!.regime, method: form!.method, priorYearTax: form!.priorYearTax.trim() ? parseAmount(form!.priorYearTax) : null },
  }));
  const declare = (q: Quarter) => run(() => api(`${base}/${year}/${q.quarter}`, { method: 'POST', json: { amount: parseAmount(amounts[q.quarter] ?? '0') } }));
  const cancel = (d: Declared, label: string) => {
    if (!confirm(`Të anulohet kësti për ${label}? Regjistrimi stornohet; nëse e ke dorëzuar në EDI, bëj deklaratë korrigjuese.`)) return;
    run(() => api(`${base}/entries/${d.id}/cancel`, { method: 'POST', json: {} }));
  };

  const formRegime = data?.regimes.find((r) => r.key === form?.regime);
  const priorOf = (v: string | null) => (v === null || v.trim() === '' ? null : Number(v));
  const dirty = data && form && (form.regime !== data.settings.regime || form.method !== data.settings.method
    || priorOf(form.priorYearTax ? parseAmount(form.priorYearTax) : null) !== priorOf(data.settings.priorYearTax));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Parapagimet tremujore</h1>
        <div className="flex items-center gap-2">
          <button className="btn-secondary px-3" onClick={() => setYear((y) => y && y - 1)} aria-label="Viti i kaluar">←</button>
          <input className="input max-w-24" type="number" value={year ?? ''} aria-label="Viti" onChange={(e) => setYear(Number(e.target.value))} />
          <button className="btn-secondary px-3" onClick={() => setYear((y) => y && y + 1)} aria-label="Viti tjetër">→</button>
        </div>
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {data && form && data.year === year && (
        <>
          <div className="card space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="font-semibold">Regjimi i tatimit në të ardhura për {data.year}</h2>
                {!data.settings.saved && (
                  <p className="text-sm text-amber-700">I paracaktuar sipas kategorisë së biznesit dhe vitit të kaluar; kontrolloje dhe ruaje.</p>
                )}
              </div>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <label className="block text-sm">
                <span className="label">Regjimi</span>
                <select className="input" value={form.regime} disabled={!canPost} onChange={(e) => setForm({ ...form, regime: e.target.value })}>
                  {data.regimes.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
                </select>
                {formRegime && <span className="mt-1 block text-slate-500">{formRegime.hint}</span>}
              </label>
              {formRegime?.basis === 'profit' && (
                <fieldset className="text-sm">
                  <legend className="label">Mënyra e llogaritjes së kësteve</legend>
                  <label className="flex items-start gap-2 py-1">
                    <input type="radio" name="method" className="mt-1" checked={form.method === 'prior_year'} disabled={!canPost} onChange={() => setForm({ ...form, method: 'prior_year' })} />
                    <span>Sipas tatimit të vitit {data.year - 1}: çdo këst = 1/4 e 110% të tij (pa gjoba e interes)</span>
                  </label>
                  <label className="flex items-start gap-2 py-1">
                    <input type="radio" name="method" className="mt-1" checked={form.method === 'actual'} disabled={!canPost} onChange={() => setForm({ ...form, method: 'actual' })} />
                    <span>Sipas fitimit të vërtetë të vitit deri në fund të tremujorit (viti i parë, ose pas një viti me humbje)</span>
                  </label>
                  {form.method === 'prior_year' && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span>Tatimi i vitit {data.year - 1} sipas deklaratës vjetore</span>
                      <input className="input max-w-36 text-right" inputMode="decimal" placeholder={eur(data.priorYear.source === 'ledger' ? data.priorYear.tax : '0')} value={form.priorYearTax} disabled={!canPost}
                        onChange={(e) => setForm({ ...form, priorYearTax: e.target.value })} aria-label="Tatimi i vitit të kaluar" />
                      <span className="text-slate-500">€</span>
                    </div>
                  )}
                  <p className="mt-1 text-slate-500">
                    Viti {data.priorYear.year} në libër: fitimi {eur(data.priorYear.profit)} €, tatimi {data.priorYear.source === 'ledger' ? 'i vlerësuar' : 'sipas deklaratës vjetore'} {eur(data.priorYear.tax)} €.
                  </p>
                </fieldset>
              )}
            </div>
            {canPost && (
              <button className="btn" disabled={busy || (!dirty && data.settings.saved)} onClick={saveSettings}>Ruaj regjimin</button>
            )}
          </div>

          {data.grossLimitExceeded && (
            <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
              Të hyrat e vitit ({eur(data.totals.revenue)} €) kalojnë {eur(data.grossLimit)} €: regjimi sipas qarkullimit nuk vlen më. Kontrollo me kontabilistin kalimin në tatimin sipas fitimit.
            </p>
          )}

          {data.regime.basis !== 'none' && (
            <div className="grid gap-4 md:grid-cols-3">
              <div className="card">
                <div className="text-sm text-slate-500">Këstet e deklaruara · {data.year}</div>
                <div className="mt-1 text-2xl font-semibold tabular-nums">{eur(data.totals.declared)} €</div>
                <div className="mt-1 text-sm text-slate-500">
                  {data.regime.basis === 'profit' ? `Fitimi deri më ${fmtDate(data.accounts.at)}: ${eur(data.totals.profit)} €` : `Të hyrat bruto: ${eur(data.totals.revenue)} €`}
                </div>
              </div>
              <div className="card">
                <div className="text-sm text-slate-500">Tatimi vjetor i vlerësuar nga libri</div>
                <div className="mt-1 text-2xl font-semibold tabular-nums">{eur(data.totals.estimatedTax)} €</div>
                <div className="mt-1 text-sm text-slate-500">
                  {Number(data.totals.remaining) >= 0
                    ? `Mbetet ${eur(data.totals.remaining)} € për deklaratën vjetore`
                    : `Tepricë ${eur(String(-Number(data.totals.remaining)))} € (kreditohet në deklaratën vjetore)`} · afati {fmtDate(data.annualDue)}
                </div>
              </div>
              <div className="card text-sm">
                <div className="text-slate-500">Llogaritë më {fmtDate(data.accounts.at)}</div>
                <dl className="mt-2 grid grid-cols-[1fr_auto] gap-y-0.5">
                  <dt>{data.accounts.prepaid.code} Tatimi i parapaguar</dt><dd className="num">{eur(data.accounts.prepaid.balance)}</dd>
                  <dt>{data.accounts.payable.code} Për t’i paguar ATK-së</dt><dd className="num font-semibold">{eur(data.accounts.payable.balance)}</dd>
                </dl>
              </div>
            </div>
          )}

          {data.regime.basis === 'none' ? (
            <p className="card text-sm text-slate-600">Biznesi është i liruar nga tatimi në të ardhura për {data.year}: nuk ka këste tremujore.</p>
          ) : (
            <div className="card overflow-x-auto p-0">
              <table className="table">
                <thead>
                  <tr>
                    <th>Tremujori</th><th>Afati</th><th className="num">Të hyrat</th><th className="num">Baza</th>
                    <th className="num">I llogaritur</th><th className="num">I deklaruar</th><th></th>
                  </tr>
                </thead>
                <tbody>
                  {data.quarters.map((q) => {
                    const d = q.declared;
                    return (
                      <tr key={q.quarter} className="align-top">
                        <td>
                          <div className="font-medium">{q.label}</div>
                          <div className="text-xs text-slate-500">{fmtDate(q.from)} – {fmtDate(q.to)}</div>
                        </td>
                        <td>
                          {fmtDate(q.due)}
                          {q.overdue && <div className="text-xs font-medium text-red-700">Afati ka kaluar</div>}
                        </td>
                        <td className="num">{eur(q.revenue)}</td>
                        <td className="num">{eur(d ? d.base : q.suggestion?.base ?? '0')}</td>
                        <td className="num">
                          {eur(d ? d.computed : q.suggestion?.amount ?? '0')}
                          {!d && q.suggestion && <div className="max-w-64 text-left text-xs text-slate-500">{q.suggestion.explanation}</div>}
                        </td>
                        <td className="num">
                          {d ? (
                            <>
                              <span className="font-semibold">{eur(d.amount)}</span>
                              {d.note && <div className="text-left text-xs text-slate-500">{d.note}</div>}
                            </>
                          ) : q.ended && canPost ? (
                            <input className="input max-w-32 text-right" inputMode="decimal" value={amounts[q.quarter] ?? ''} aria-label={`Kësti ${q.label}`}
                              onChange={(e) => setAmounts({ ...amounts, [q.quarter]: e.target.value })} />
                          ) : '—'}
                        </td>
                        <td className="whitespace-nowrap text-right">
                          {d ? (
                            <div className="flex items-center justify-end gap-2">
                              <span className="rounded bg-green-50 px-2 py-0.5 text-xs text-green-700">Deklaruar</span>
                              {d.journalEntryId && <Link className="text-xs text-blue-700 hover:underline" href={`/b/${businessId}/journal`}>regjistrimi</Link>}
                              {canCancel && <button className="text-xs text-red-700 hover:underline" disabled={busy} onClick={() => cancel(d, q.label)}>Anulo</button>}
                            </div>
                          ) : q.ended ? (
                            canPost && <button className="btn" disabled={busy} onClick={() => declare(q)}>Deklaro</button>
                          ) : (
                            <span className="text-xs text-slate-500">Pas {fmtDate(q.to)}</span>
                          )}
                          {q.cancelled.length > 0 && <div className="mt-1 text-xs text-slate-500">{q.cancelled.length} i anuluar</div>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <p className="text-sm text-slate-500">
            Kësti regjistrohet Dt {data.accounts.prepaid.code} / Kr {data.accounts.payable.code} në ditën e fundit të tremujorit dhe deklarohet në EDI deri në afat.
            Pagesën te ATK-ja regjistroje me bankë ose arkë në llogarinë {data.accounts.payable.code}. Në deklaratën vjetore këstet zbriten nga tatimi i vitit.
          </p>
        </>
      )}
    </div>
  );
}
