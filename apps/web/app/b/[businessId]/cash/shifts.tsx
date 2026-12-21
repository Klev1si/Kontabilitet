'use client';

import { useCallback, useEffect, useState } from 'react';
import { useCan } from '@/components/business-context';
import { api, ApiError, eur } from '@/lib/api';

type Shift = {
  id: string; status: 'open' | 'closed'; register: { id: string; name: string; code: string };
  openedAt: string; openedBy: string; closedAt: string | null; closedBy: string | null;
  openingBalance: string; openingCounted: string; openingDifference: string;
  movements: { source: string; label: string; receipts: string; payments: string; count: number }[];
  movementNet: string; coupons: { type: string; count: number; total: string; cash: string }[];
  expected: string; counted: string | null; difference: string | null; note: string | null;
};
/** Turni i hapur nga një arkëtar tjetër: arkëtari sheh vetëm kush e ka hapur. */
type ForeignShift = { id: string; status: 'open'; foreign: true; openedBy: string; openedAt: string };
type ShiftRow = { id: string; status: 'open' | 'closed'; openedAt: string; closedAt: string | null; openingCounted: string; expected: string | null; counted: string | null; difference: string | null; openedBy: string; closedBy: string | null; note: string | null };

const NOTES = ['500', '200', '100', '50', '20', '10', '5'];
const COINS = ['2', '1', '0.5', '0.2', '0.1', '0.05', '0.02', '0.01'];
const COUPON: Record<string, string> = { sale: 'Shitje', return: 'Kthime', cancel: 'Anulime' };
const when = (iso: string) => new Intl.DateTimeFormat('sq-AL', { timeZone: 'Europe/Belgrade', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const denomLabel = (d: string) => (Number(d) >= 1 ? `${d} €` : `${Math.round(Number(d) * 100)} c`);

/** Numërimi i parave sipas prerjeve, me shumën që llogaritet vetë. */
function CountForm({ label, onSubmit, busy }: { label: string; busy: boolean; onSubmit: (body: { denominations?: Record<string, number>; counted?: string; note: string | null }) => void }) {
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [direct, setDirect] = useState('');
  const [note, setNote] = useState('');
  const byDenoms = Object.entries(counts).some(([, v]) => Number(v) > 0);
  const sum = Object.entries(counts).reduce((a, [d, n]) => a + Math.round(Number(d) * 100) * (Number(n) || 0), 0) / 100;
  const cell = (d: string) => (
    <label key={d} className="flex items-center gap-2 text-sm">
      <span className="w-12 text-right tabular-nums text-slate-600">{denomLabel(d)}</span>
      <input className="input max-w-24 py-1 text-right" inputMode="numeric" value={counts[d] ?? ''} placeholder="0"
        onChange={(e) => setCounts((c) => ({ ...c, [d]: e.target.value.replace(/\D/g, '') }))} />
    </label>
  );
  return (
    <div className="space-y-3">
      <div className="grid max-w-md gap-x-6 gap-y-2 sm:grid-cols-2">
        <div className="space-y-1.5"><p className="text-xs font-medium text-slate-500">Kartëmonedha</p>{NOTES.map(cell)}</div>
        <div className="space-y-1.5"><p className="text-xs font-medium text-slate-500">Monedha</p>{COINS.map(cell)}</div>
      </div>
      <div className="flex flex-wrap items-end gap-4">
        <div>
          <span className="label">Gjithsej e numëruar</span>
          {byDenoms ? <p className="text-xl font-semibold tabular-nums">{eur(sum)} €</p> : (
            <input className="input w-36" inputMode="decimal" placeholder="ose shkruaje" value={direct} onChange={(e) => setDirect(e.target.value)} />
          )}
        </div>
        <div className="min-w-64 flex-1">
          <label className="label" htmlFor="shift-note">Shënim</label>
          <input id="shift-note" className="input max-w-md" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <button className="btn" disabled={busy || (!byDenoms && !direct)} onClick={() => onSubmit(byDenoms
          ? { denominations: Object.fromEntries(Object.entries(counts).filter(([, v]) => Number(v) > 0).map(([d, v]) => [d, Number(v)])), note: note || null }
          : { counted: direct, note: note || null })}>{label}</button>
      </div>
    </div>
  );
}

/** Turnet e arkës: hapja me numërim, raporti X gjatë turnit dhe mbyllja me numërim (raporti Z i arkës). */
type ShiftProps = { businessId: string; registerId: string; onChange: () => void };
export function CashShifts(props: ShiftProps) {
  return <RegisterShifts key={props.businessId + '/' + props.registerId} {...props} />;
}

function RegisterShifts({ businessId, registerId, onChange }: ShiftProps) {
  const can = useCan();
  const history = can('cash.read');
  const [current, setCurrent] = useState<Shift | ForeignShift | null>();
  const [list, setList] = useState<ShiftRow[]>([]);
  const [report, setReport] = useState<Shift>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const base = `/businesses/${businessId}/cash`;

  const load = useCallback(async () => {
    const [c, l] = await Promise.all([
      api<Shift | ForeignShift | null>(`${base}/registers/${registerId}/shifts/current`),
      // Historiku dhe barazimet e të gjithë arkëtarëve: vetëm mbikëqyrësi dhe kontabilisti
      history ? api<{ shifts: ShiftRow[] }>(`${base}/registers/${registerId}/shifts`) : Promise.resolve({ shifts: [] }),
    ]);
    if (!Array.isArray(l?.shifts) || (c !== null && (
      !c?.id || c.status !== 'open' || !Number.isFinite(Date.parse(c.openedAt)) ||
      (!('foreign' in c) && (!c.register?.name || !Array.isArray(c.movements) || !Array.isArray(c.coupons)))
    ))) throw new Error('Të dhënat e turnit janë të paplota.');
    setCurrent(c);
    setList(l.shifts);
  }, [base, registerId, history]);
  const refresh = useCallback(async () => {
    setError(undefined);
    setCurrent(undefined);
    setBusy(true);
    try {
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Nuk u lexua gjendja e turnit. Kontrollo lidhjen dhe provo përsëri.');
    } finally {
      setBusy(false);
    }
  }, [load]);
  useEffect(() => { void refresh(); }, [refresh]);

  const act = async (path: string, body: object) => {
    setBusy(true);
    setError(undefined);
    try {
      const r = await api<Shift>(path, { method: 'POST', json: body });
      if (r.status === 'closed') setReport(r);
      onChange();
      await refresh();
    } catch (e) {
      if (e instanceof ApiError && e.status < 500) {
        setError(e.message);
      } else {
        setCurrent(undefined);
        setError('Veprimi nuk u konfirmua. Rilexo gjendjen e turnit para se të vazhdosh.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {error && <div role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-700">
        <p>{error}</p>
        <button type="button" className="btn-secondary mt-2" disabled={busy} onClick={refresh}>Provo përsëri</button>
      </div>}
      {current === undefined && !error && <p role="status">Duke lexuar gjendjen e turnit…</p>}
      {current === null && can('cash.shift') && (
        <div className="card space-y-3">
          <h2 className="font-medium">Hap turnin</h2>
          <p className="text-sm text-slate-600">Numëro paratë në sirtar para fillimit. Diferenca me librin shfaqet në raport dhe përfshihet në mbyllje.</p>
          <CountForm label="Hap turnin" busy={busy} onSubmit={(b) => act(`${base}/registers/${registerId}/shifts`, b)} />
        </div>
      )}
      {current === null && !can('cash.shift') && <p className="text-sm text-slate-500">Nuk ka turn të hapur.</p>}
      {current && 'foreign' in current && (
        <p className="card text-sm text-slate-600">Arka ka një turn të hapur nga {current.openedBy} ({when(current.openedAt)}). E mbyll ai ose mbikëqyrësi i arkave.</p>
      )}
      {current && !('foreign' in current) && (
        <>
          <ShiftReport shift={current} title={`Turni i hapur · raporti X (${when(new Date().toISOString())})`} />
          {can('cash.shift') && (
            <div className="card space-y-3 border-blue-200">
              <h2 className="font-medium">Mbyll turnin</h2>
              <p className="text-sm text-slate-600">
                Numëro paratë në sirtar. E pritura sipas librit: <span className="font-medium tabular-nums">{eur(current.expected)} €</span>.
                Mungesa postohet në 5900 (shpenzime të tjera), teprica në 4900 (të hyra të tjera).
              </p>
              <CountForm label="Mbyll turnin" busy={busy} onSubmit={(b) => act(`${base}/shifts/${current.id}/close`, b)} />
            </div>
          )}
        </>
      )}
      {report && <ShiftReport shift={report} title="Raporti i mbylljes së turnit" />}
      {list.length > 0 && (
        <div className="card overflow-x-auto p-0">
          <table className="table">
            <thead><tr><th>Hapur</th><th>Mbyllur</th><th>Arkëtari</th><th className="num">Në hapje</th><th className="num">E pritur</th><th className="num">E numëruar</th><th className="num">Diferenca</th><th /></tr></thead>
            <tbody>
              {list.map((s) => (
                <tr key={s.id}>
                  <td className="tabular-nums">{when(s.openedAt)}</td>
                  <td className="tabular-nums">{s.closedAt ? when(s.closedAt) : <span className="rounded bg-blue-50 px-1.5 text-xs text-blue-800">i hapur</span>}</td>
                  <td>{s.openedBy}{s.closedBy && s.closedBy !== s.openedBy && ` / ${s.closedBy}`}</td>
                  <td className="num">{eur(s.openingCounted)}</td>
                  <td className="num">{s.expected ? eur(s.expected) : '—'}</td>
                  <td className="num">{s.counted ? eur(s.counted) : '—'}</td>
                  <td className={`num font-medium ${Number(s.difference) < 0 ? 'text-red-700' : Number(s.difference) > 0 ? 'text-amber-700' : ''}`}>{s.difference ? eur(s.difference) : '—'}</td>
                  <td><button className="text-sm text-blue-700 hover:underline" onClick={() => api<Shift>(`${base}/shifts/${s.id}`).then(setReport, (e) => setError(e.message))}>Raporti</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function ShiftReport({ shift: s, title }: { shift: Shift; title: string }) {
  const diff = Number(s.difference ?? 0);
  return (
    <div className="card space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-medium">{title}</h2>
        <p className="text-xs text-slate-500">{s.register.name} · hapur {when(s.openedAt)} nga {s.openedBy}{s.closedAt && ` · mbyllur ${when(s.closedAt)} nga ${s.closedBy}`}</p>
      </div>
      <table className="w-full max-w-xl text-sm">
        <tbody>
          <tr><td className="py-0.5">Paratë në hapje (të numëruara)</td><td className="num">{eur(s.openingCounted)}</td></tr>
          {Number(s.openingDifference) !== 0 && <tr className="text-amber-800"><td className="py-0.5 pl-4 text-xs">diferenca me librin në hapje</td><td className="num text-xs">{eur(s.openingDifference)}</td></tr>}
          {s.movements.map((m) => (
            <tr key={m.source}><td className="py-0.5">{m.label} ({m.count})</td><td className="num">+{eur(m.receipts)} / −{eur(m.payments)}</td></tr>
          ))}
          {s.movements.length === 0 && <tr><td className="py-0.5 text-slate-500">Pa lëvizje gjatë turnit</td><td /></tr>}
          {s.coupons.map((c) => (
            <tr key={c.type} className="text-slate-600"><td className="py-0.5 pl-4 text-xs">Kuponë: {COUPON[c.type] ?? c.type} ({c.count})</td><td className="num text-xs">{eur(c.total)} · në dorë {eur(c.cash)}</td></tr>
          ))}
          <tr className="border-t border-slate-200 font-medium"><td className="py-1">{s.status === 'open' ? 'Në arkë sipas librit tani' : 'E pritura në mbyllje'}</td><td className="num">{eur(s.expected)} €</td></tr>
          {s.counted && <tr><td className="py-0.5">E numëruar</td><td className="num">{eur(s.counted)} €</td></tr>}
          {s.difference && (
            <tr className={`font-semibold ${diff < 0 ? 'text-red-700' : diff > 0 ? 'text-amber-700' : 'text-green-700'}`}>
              <td className="py-0.5">{diff < 0 ? 'Mungesë' : diff > 0 ? 'Tepricë' : 'Pa diferencë'}</td><td className="num">{eur(s.difference)} €</td>
            </tr>
          )}
        </tbody>
      </table>
      {s.note && <p className="text-sm text-slate-600">Shënim: {s.note}</p>}
    </div>
  );
}
