'use client';

import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { useBusiness, useCan } from '@/components/business-context';
import { api, eur } from '@/lib/api';
import { fmtDate } from '@/lib/dashboard';

type Adjustment = { kind: string; description: string; amount: string };
type Loss = { year: number; amount: string };
type Computed = {
  regime: string; regimeLabel: string; basis: 'profit' | 'gross' | 'none'; rate: number | null;
  revenue: string; expenses: string; profit: string;
  adjustments: { kind: string; label: string; description: string; amount: string; effect: string; auto: boolean }[];
  adjustmentsTotal: string; taxableBeforeLosses: string;
  losses: { available: Loss[]; used: string; carried: string };
  lossesUsed: string; taxable: string; tax: string; prepayments: string; payable: string;
  quarters: { quarter: number; label: string; revenue: string; grossTax: string | null; declared: string | null }[];
};
type View = {
  year: number; due: string; today: string; status: 'none' | 'draft' | 'filed'; id: string | null; filedAt: string | null; journalEntryId: string | null;
  adjustments: Adjustment[]; priorLosses: Loss[]; computed: Computed; warnings: string[];
  history: { id: string; tax: string; payable: string; filedAt: string; cancelledAt: string }[];
  adjustmentKinds: { key: string; label: string; sign: 1 | -1; hint: string }[];
  lossCarryYears: number; representationLimitPct: number; canFile: boolean;
};

const kosovoDay = (iso: string) => fmtDate(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Belgrade' }).format(new Date(iso)));
const parseAmount = (v: string) => v.trim().replace(/\./g, '').replace(',', '.');
const signed = (v: string) => (Number(v) > 0 ? `+${eur(v)}` : eur(v));

export default function Page() {
  return (
    <Suspense>
      <AnnualReturnPage />
    </Suspense>
  );
}

function AnnualReturnPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const params = useSearchParams();
  const business = useBusiness();
  const can = useCan();
  const canPost = can('journal.post');
  const canCancel = can('journal.reverse');
  const [year, setYear] = useState<number>();
  const [data, setData] = useState<View>();
  const [adj, setAdj] = useState<Adjustment[]>([]);
  const [losses, setLosses] = useState<{ year: string; amount: string }[]>([]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const base = `/businesses/${businessId}/annual-return`;

  // Si parazgjedhje viti i kaluar (deklarohet deri më 31 mars)
  useEffect(() => {
    setYear(Number(params.get('year')) || new Date().getFullYear() - 1);
  }, [params]);

  function show(v: View) {
    setData(v);
    setAdj(v.adjustments.map((a) => ({ ...a, amount: eur(a.amount) })));
    setLosses(v.priorLosses.map((l) => ({ year: String(l.year), amount: eur(l.amount) })));
  }

  useEffect(() => {
    if (!year) return;
    setError(undefined);
    api<View>(`${base}/${year}`).then(show, (e) => setError(e.message));
  }, [base, year]);

  async function run(fn: () => Promise<View>) {
    setBusy(true);
    setError(undefined);
    try {
      show(await fn());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const save = () => run(() => api<View>(`${base}/${year}`, {
    method: 'PUT',
    json: {
      adjustments: adj.filter((a) => a.amount.trim()).map((a) => ({ ...a, amount: parseAmount(a.amount) })),
      priorLosses: losses.filter((l) => l.year && l.amount.trim()).map((l) => ({ year: Number(l.year), amount: parseAmount(l.amount) })),
    },
  }));
  const file = () => {
    if (!confirm(`Të dorëzohet deklarata për ${year}? Tatimi ${eur(data!.computed.tax)} € regjistrohet më 31.12.${year} dhe shifrat ngrijnë.`)) return;
    run(() => api<View>(`${base}/${year}/file`, { method: 'POST', json: {} }));
  };
  const cancel = () => {
    if (!confirm(`Të anulohet deklarata për ${year}? Regjistrimi stornohet dhe krijohet një draft i ri; në EDI bëj deklaratë korrigjuese.`)) return;
    run(() => api<View>(`${base}/${year}/cancel`, { method: 'POST', json: {} }));
  };

  const c = data?.computed;
  const editable = data && data.status !== 'filed' && canPost && c?.basis === 'profit';
  const kindHint = (k: string) => data?.adjustmentKinds.find((x) => x.key === k)?.hint;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <h1 className="text-2xl font-semibold">Deklarata vjetore e tatimit</h1>
        <div className="flex items-center gap-2">
          <button className="btn-secondary px-3" onClick={() => setYear((y) => y && y - 1)} aria-label="Viti i kaluar">←</button>
          <input className="input max-w-24" type="number" value={year ?? ''} aria-label="Viti" onChange={(e) => setYear(Number(e.target.value))} />
          <button className="btn-secondary px-3" onClick={() => setYear((y) => y && y + 1)} aria-label="Viti tjetër">→</button>
          <button className="btn-secondary" onClick={() => window.print()}>Printo / PDF</button>
        </div>
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700 print:hidden">{error}</p>}

      {data && c && data.year === year && (
        <>
          {data.warnings.map((w) => <p key={w} className="rounded-md bg-amber-50 p-3 text-sm text-amber-900 print:hidden">{w}</p>)}

          <article className="card space-y-6 print:border-0 print:p-0 print:shadow-none">
            <header className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="text-xl font-semibold">Deklarata vjetore e tatimit në të ardhura · {data.year}</h2>
                <div className="mt-1 text-sm text-slate-600">
                  {business?.name}{business?.nui ? ` · NUI ${business.nui}` : ''} · {c.regimeLabel}
                  <Link className="ml-2 text-blue-700 hover:underline print:hidden" href={`/b/${businessId}/prepayments?year=${data.year}`}>ndrysho regjimin</Link>
                </div>
              </div>
              <div className="text-right text-sm">
                {data.status === 'filed'
                  ? <span className="rounded bg-green-50 px-2 py-0.5 text-green-700">Dorëzuar {data.filedAt ? kosovoDay(data.filedAt) : ''}</span>
                  : <span className="rounded bg-slate-100 px-2 py-0.5 text-slate-700">{data.status === 'draft' ? 'Draft' : 'Pa draft'}</span>}
                <div className="mt-1 text-slate-500">Afati {fmtDate(data.due)}</div>
              </div>
            </header>

            {c.basis === 'none' ? (
              <p className="text-sm text-slate-600">Biznesi është i liruar nga tatimi në të ardhura për {data.year}; nuk ka deklaratë.</p>
            ) : (
              <table className="table">
                <tbody>
                  {c.basis === 'profit' ? (
                    <>
                      <Line n={1} label="Të hyrat bruto" value={c.revenue} />
                      <Line n={2} label="Shpenzimet sipas librit (pa tatimin në fitim)" value={c.expenses} />
                      <Line n={3} label={Number(c.profit) >= 0 ? 'Fitimi kontabël' : 'Humbja kontabël'} value={c.profit} strong />
                      <Line n={4} label="Rregullimet tatimore" value={c.adjustmentsTotal} signed />
                      {c.adjustments.map((a, i) => (
                        <tr key={i} className="text-sm text-slate-600">
                          <td></td>
                          <td className="pl-6">
                            {a.label}{a.description ? ` · ${a.description}` : ''}
                            {a.kind === 'representation' && ` (gjithsej ${eur(a.amount)} €, kufiri ${data.representationLimitPct}% i të hyrave)`}
                            {a.auto && <span className="ml-1 text-xs text-slate-400">(automatikisht nga Asetet fikse)</span>}
                          </td>
                          <td className="num">{signed(a.effect)}</td>
                        </tr>
                      ))}
                      <Line n={5} label="Fitimi i tatueshëm para humbjeve" value={c.taxableBeforeLosses} />
                      <Line n={6} label={`Humbjet e bartura të përdorura (deri në ${data.lossCarryYears} vjet)`} value={Number(c.lossesUsed) ? `-${c.lossesUsed}` : '0'} />
                      {c.losses.available.length > 0 && (
                        <tr className="text-sm text-slate-600">
                          <td></td>
                          <td className="pl-6">Në dispozicion: {c.losses.available.map((l) => `${l.year}: ${eur(l.amount)} €`).join(', ')}</td>
                          <td></td>
                        </tr>
                      )}
                      <Line n={7} label="Fitimi i tatueshëm" value={c.taxable} strong />
                      <Line n={8} label={c.regime === 'corporate' ? 'Tatimi 10%' : 'Tatimi sipas shkallëve 0 / 8 / 10%'} value={c.tax} strong />
                    </>
                  ) : (
                    <>
                      {c.quarters.map((q) => (
                        <tr key={q.quarter}>
                          <td className="w-10 text-slate-400">T{q.quarter}</td>
                          <td>{q.label}: të hyrat bruto {eur(q.revenue)} € × {c.rate}%{Number(q.grossTax) > 0 && Number(q.grossTax) === 37.5 ? ' (minimumi)' : ''}</td>
                          <td className="num">{eur(q.grossTax ?? '0')}</td>
                        </tr>
                      ))}
                      <Line n={1} label="Të hyrat bruto të vitit" value={c.revenue} />
                      <Line n={2} label="Tatimi i vitit (shuma e tremujorëve)" value={c.tax} strong />
                    </>
                  )}
                  <Line n={c.basis === 'gross' ? 3 : 9} label="Këstet tremujore të deklaruara" value={Number(c.prepayments) ? `-${c.prepayments}` : '0'} />
                  <tr className="border-t-2 border-slate-800">
                    <td className="w-10 text-slate-400">{c.basis === 'gross' ? 4 : 10}</td>
                    <td className="font-semibold">{Number(c.payable) >= 0 ? 'Për pagesë' : 'Tepricë (kthim ose kalim në vitin pasues)'}</td>
                    <td className="num text-lg font-semibold">{eur(String(Math.abs(Number(c.payable))))} €</td>
                  </tr>
                </tbody>
              </table>
            )}

            {Number(c.losses.carried) > 0 && (
              <p className="text-sm text-slate-600">
                Humbja e vitit {eur(c.losses.carried)} € bartet dhe zbritet nga fitimi deri në vitin {data.year + data.lossCarryYears}.
              </p>
            )}
            {data.status === 'filed' && (
              <p className="text-sm text-slate-600">
                {data.journalEntryId ? <>Regjistruar më 31.12.{data.year}: Dt 5800{Number(c.prepayments) > 0 ? ' / Kr 1510' : ''}{Number(c.payable) > 0 ? ' / Kr 2400' : ''}. </> : 'Pa tatim: pa regjistrim. '}
                {Number(c.payable) > 0 && <>Pagesën te ATK-ja deri më {fmtDate(data.due)} regjistroje me bankë ose arkë në 2400. </>}
                {Number(c.payable) < 0 && <>Teprica mbetet në 1510 (parapagim) derisa ta kthejë ATK-ja ose ta kalosh në vitin pasues. </>}
              </p>
            )}
          </article>

          {editable && (
            <div className="card space-y-4 print:hidden">
              <div>
                <h2 className="font-semibold">Rregullimet tatimore</h2>
                <p className="text-sm text-slate-500">Shpenzimet që nuk zbriten shtohen në fitim; të hyrat e liruara zbriten. Amortizimi tatimor merret vetë nga Asetet fikse.</p>
              </div>
              {adj.map((a, i) => (
                <div key={i} className="flex flex-wrap items-start gap-2">
                  <label className="min-w-64 flex-1">
                    <select className="input" value={a.kind} aria-label="Lloji" onChange={(e) => setAdj(adj.map((x, j) => (j === i ? { ...x, kind: e.target.value } : x)))}>
                      {data.adjustmentKinds.map((k) => <option key={k.key} value={k.key}>{k.sign > 0 ? '+ ' : '− '}{k.label}</option>)}
                    </select>
                    <span className="mt-1 block text-xs text-slate-500">{kindHint(a.kind)}</span>
                  </label>
                  <input className="input max-w-72" placeholder="Përshkrimi" value={a.description} aria-label="Përshkrimi"
                    onChange={(e) => setAdj(adj.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} />
                  <input className="input max-w-36 text-right" inputMode="decimal" placeholder="0,00" value={a.amount} aria-label="Shuma"
                    onChange={(e) => setAdj(adj.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} />
                  <button className="btn-secondary px-3" onClick={() => setAdj(adj.filter((_, j) => j !== i))} aria-label="Hiq">×</button>
                </div>
              ))}
              <button className="btn-secondary" onClick={() => setAdj([...adj, { kind: 'nondeductible', description: '', amount: '' }])}>+ Rregullim</button>

              <div className="border-t border-slate-200 pt-4">
                <h3 className="font-medium">Humbjet e viteve para aplikacionit</h3>
                <p className="text-sm text-slate-500">Sipas deklaratave të mëparshme; humbjet e deklaratave të dorëzuara këtu merren vetë.</p>
                {losses.map((l, i) => (
                  <div key={i} className="mt-2 flex items-center gap-2">
                    <input className="input max-w-24" type="number" placeholder="Viti" value={l.year} aria-label="Viti i humbjes"
                      onChange={(e) => setLosses(losses.map((x, j) => (j === i ? { ...x, year: e.target.value } : x)))} />
                    <input className="input max-w-36 text-right" inputMode="decimal" placeholder="0,00" value={l.amount} aria-label="Humbja"
                      onChange={(e) => setLosses(losses.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} />
                    <button className="btn-secondary px-3" onClick={() => setLosses(losses.filter((_, j) => j !== i))} aria-label="Hiq">×</button>
                  </div>
                ))}
                <button className="btn-secondary mt-2" onClick={() => setLosses([...losses, { year: String(data.year - 1), amount: '' }])}>+ Humbje</button>
              </div>
              <button className="btn" disabled={busy} onClick={save}>Ruaj dhe rillogarit</button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 print:hidden">
            {data.canFile && canPost && <button className="btn" disabled={busy} onClick={file}>Dorëzo dhe regjistro</button>}
            {data.status === 'filed' && canCancel && <button className="btn-secondary text-red-700" disabled={busy} onClick={cancel}>Anulo deklaratën</button>}
            <p className="text-sm text-slate-500">
              Aplikacioni nuk e dërgon deklaratën në EDI: plotëso formularin vjetor në EDI me këto shifra deri më {fmtDate(data.due)}.
            </p>
          </div>

          {data.history.length > 0 && (
            <div className="text-sm text-slate-500 print:hidden">
              Versione të anuluara: {data.history.map((h) => `dorëzuar ${kosovoDay(h.filedAt)}, tatimi ${eur(h.tax)} €`).join('; ')}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Line({ n, label, value, strong, signed: sign }: { n: number; label: string; value: string; strong?: boolean; signed?: boolean }) {
  return (
    <tr>
      <td className="w-10 text-slate-400">{n}</td>
      <td className={strong ? 'font-semibold' : ''}>{label}</td>
      <td className={`num ${strong ? 'font-semibold' : ''}`}>{sign ? signed(value) : eur(value)}</td>
    </tr>
  );
}
