'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, eur } from '@/lib/api';
import { useCan } from '@/components/business-context';
import { fmtDate } from '@/lib/dashboard';
import { DOC_TYPE, pctLabel, qty, type Position, type ProjectDetail, type SituationSheet } from '@/lib/projects';
import { ProjectForm } from '../project-form';

const today = () => new Date().toISOString().slice(0, 10);
const emptyRow = { code: '', description: '', unit: 'm²', quantity: '', unitPrice: '' };

function Tile({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: 'bad' }) {
  return (
    <div className="card py-4">
      <div className="text-sm text-slate-500">{label}</div>
      <div className={`text-xl font-semibold tabular-nums ${tone === 'bad' ? 'text-red-700' : ''}`}>{value}</div>
      {note && <div className="text-xs text-slate-500">{note}</div>}
    </div>
  );
}

/** Shirit i thjeshtë përparimi me vlerën me shkrim pranë (ngjyra nuk mban vetë informacionin). */
function Bar({ pct, over }: { pct: number | null; over?: boolean }) {
  const w = Math.max(0, Math.min(100, pct ?? 0));
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-200" aria-hidden>
        <div className={`h-full rounded-full ${over ? 'bg-red-600' : 'bg-blue-600'}`} style={{ width: `${w}%` }} />
      </div>
      <span className={`text-xs tabular-nums ${over ? 'font-medium text-red-700' : 'text-slate-600'}`}>{pctLabel(pct)}</span>
    </div>
  );
}

/** Preventivi (lista e pozicioneve): shtim, ndryshim dhe fshirje derisa pozicioni nuk është faturuar. */
function Boq({ p, base, canManage, onChange }: { p: ProjectDetail; base: string; canManage: boolean; onChange: (p: ProjectDetail) => void }) {
  const [rows, setRows] = useState<(typeof emptyRow)[]>([]);
  const [edit, setEdit] = useState<{ id: string } & typeof emptyRow>();
  const [error, setError] = useState<string>();
  const run = async (fn: () => Promise<ProjectDetail>) => {
    setError(undefined);
    try { onChange(await fn()); return true; } catch (e) { setError((e as Error).message); return false; }
  };
  const add = async () => { if (await run(() => api(`${base}/positions`, { method: 'POST', json: { positions: rows } }))) setRows([]); };
  const save = async () => { if (edit && await run(() => api(`${base}/positions/${edit.id}`, { method: 'PUT', json: edit }))) setEdit(undefined); };
  const del = (x: Position) => { if (confirm(`Të fshihet pozicioni ${x.code}?`)) run(() => api(`${base}/positions/${x.id}`, { method: 'DELETE' })); };
  const open = p.status === 'active' && canManage;

  return (
    <div className="card overflow-x-auto p-0">
      <div className="flex flex-wrap items-baseline justify-between gap-2 p-4 pb-2">
        <h2 className="font-medium">Preventivi</h2>
        {p.boq && <span className="text-sm text-slate-600">Kryer {eur(p.boq.done)} nga {eur(p.boq.contracted)} € ({pctLabel(p.boq.donePct)})</span>}
      </div>
      <table className="table min-w-[900px]">
        <thead>
          <tr>
            <th className="w-20">Poz.</th><th>Përshkrimi</th><th className="w-16">Njësia</th><th className="w-24 num">Sasia</th><th className="w-24 num">Çmimi</th>
            <th className="w-28 num">Vlera</th><th className="w-24 num">Kryer</th><th className="w-36">Përparimi</th>{open && <th className="w-28" />}
          </tr>
        </thead>
        <tbody>
          {p.positions.map((x) => edit?.id === x.id ? (
            <tr key={x.id}>
              <td><input aria-label="Pozicioni" className="input !px-2 !py-1" value={edit.code} disabled={x.used} onChange={(e) => setEdit({ ...edit, code: e.target.value })} /></td>
              <td><input aria-label="Përshkrimi" className="input !px-2 !py-1" value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></td>
              <td><input aria-label="Njësia" className="input !px-2 !py-1" value={edit.unit} disabled={x.used} onChange={(e) => setEdit({ ...edit, unit: e.target.value })} /></td>
              <td><input aria-label="Sasia" className="input !px-2 !py-1 text-right" value={edit.quantity} disabled={x.used} onChange={(e) => setEdit({ ...edit, quantity: e.target.value })} /></td>
              <td><input aria-label="Çmimi" className="input !px-2 !py-1 text-right" value={edit.unitPrice} disabled={x.used} onChange={(e) => setEdit({ ...edit, unitPrice: e.target.value })} /></td>
              <td colSpan={3} className="text-xs text-slate-500">{x.used ? 'I faturuar: ndryshohet vetëm përshkrimi.' : ''}</td>
              <td className="whitespace-nowrap"><button className="text-sm text-blue-700 hover:underline" onClick={save}>Ruaj</button> <button className="ml-2 text-sm text-slate-600 hover:underline" onClick={() => setEdit(undefined)}>Anulo</button></td>
            </tr>
          ) : (
            <tr key={x.id}>
              <td className="tabular-nums">{x.code}</td>
              <td>{x.description}</td>
              <td>{x.unit}</td>
              <td className="num">{qty(x.quantity)}</td>
              <td className="num">{eur(x.unitPrice)}</td>
              <td className="num">{eur(x.value)}</td>
              <td className="num">{qty(x.done)}</td>
              <td><Bar pct={x.donePct} /></td>
              {open && (
                <td className="whitespace-nowrap">
                  <button className="text-sm text-blue-700 hover:underline" onClick={() => setEdit({ id: x.id, code: x.code, description: x.description, unit: x.unit, quantity: String(Number(x.quantity)), unitPrice: String(Number(x.unitPrice)) })}>Ndrysho</button>
                  {!x.used && <button className="ml-2 text-sm text-red-700 hover:underline" onClick={() => del(x)}>Fshi</button>}
                </td>
              )}
            </tr>
          ))}
          {rows.map((r, i) => (
            <tr key={`new-${i}`} className="bg-blue-50/40">
              {(['code', 'description', 'unit', 'quantity', 'unitPrice'] as const).map((k) => (
                <td key={k}>
                  <input aria-label={{ code: 'Pozicioni', description: 'Përshkrimi', unit: 'Njësia', quantity: 'Sasia', unitPrice: 'Çmimi' }[k]}
                    className={`input !px-2 !py-1 ${k === 'quantity' || k === 'unitPrice' ? 'text-right' : ''}`} inputMode={k === 'quantity' || k === 'unitPrice' ? 'decimal' : undefined}
                    value={r[k]} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))} />
                </td>
              ))}
              <td className="num text-slate-500">{r.quantity && r.unitPrice ? eur(Number(r.quantity.replace(',', '.')) * Number(r.unitPrice.replace(',', '.'))) : ''}</td>
              <td colSpan={2} />
              <td><button className="text-sm text-red-700 hover:underline" onClick={() => setRows(rows.filter((_, j) => j !== i))}>Hiq</button></td>
            </tr>
          ))}
          {p.positions.length === 0 && rows.length === 0 && (
            <tr><td colSpan={9} className="text-slate-500">Pa preventiv. Shto pozicionet e kontratës (p.sh. 1.1 Gërmimi, m³, sasia, çmimi) që të faturosh me situacione.</td></tr>
          )}
        </tbody>
      </table>
      {open && (
        <div className="flex flex-wrap items-center gap-2 p-4">
          <button className="btn-secondary" onClick={() => setRows([...rows, { ...emptyRow, code: nextCode(p.positions, rows) }])}>Shto pozicion</button>
          {rows.length > 0 && <button className="btn" onClick={add}>Ruaj {rows.length === 1 ? 'pozicionin' : `${rows.length} pozicionet`}</button>}
          {error && <span className="text-sm text-red-700" role="alert">{error}</span>}
        </div>
      )}
      {!open && error && <p className="p-4 text-sm text-red-700" role="alert">{error}</p>}
    </div>
  );
}

function nextCode(positions: Position[], rows: { code: string }[]) {
  const last = rows.at(-1)?.code ?? positions.at(-1)?.code;
  const m = last?.match(/^(.*?)(\d+)$/);
  return m ? `${m[1]}${Number(m[2]) + 1}` : String(positions.length + rows.length + 1);
}

/** Situacioni i ri: sasitë kumulative të kryera deri në datë; faturohet diferenca. */
function NewSituation({ p, base, businessId, onCancel }: { p: ProjectDetail; base: string; businessId: string; onCancel: () => void }) {
  const router = useRouter();
  const [date, setDate] = useState(today());
  const [cum, setCum] = useState<Record<string, string>>(() => Object.fromEntries(p.positions.map((x) => [x.id, String(Number(x.done))])));
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const num = (v: string) => Number((v || '0').replace(',', '.'));
  const delta = (x: Position) => Math.max(0, num(cum[x.id]) - Number(x.done));
  const net = p.positions.reduce((s, x) => s + Math.round(delta(x) * Number(x.unitPrice) * 100) / 100, 0);
  const retention = Math.round(net * Number(p.retentionPercent)) / 100;

  const submit = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const lines = p.positions.filter((x) => num(cum[x.id]) !== Number(x.done)).map((x) => ({ positionId: x.id, cumulative: cum[x.id] || '0' }));
      const r = await api<{ invoiceId: string }>(`${base}/situations`, { method: 'POST', json: { date, lines } });
      router.push(`/b/${businessId}/invoices/${r.invoiceId}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="card space-y-4 overflow-x-auto">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-medium">Situacioni nr. {(p.situations[0]?.number ?? 0) + 1}</h2>
          <p className="text-sm text-slate-600">Shëno sasinë e kryer gjithsej deri në datë. Faturohet vetëm puna e re nga situacioni i mëparshëm.</p>
        </div>
        <div><label className="label" htmlFor="s-date">Data</label><input id="s-date" type="date" className="input !w-40" value={date} onChange={(e) => setDate(e.target.value)} /></div>
      </div>
      <table className="table min-w-[760px]">
        <thead><tr><th className="w-20">Poz.</th><th>Përshkrimi</th><th className="w-24 num">Kontratë</th><th className="w-24 num">Më parë</th><th className="w-32 num">Kryer gjithsej</th><th className="w-24 num">Tani</th><th className="w-28 num">Vlera</th></tr></thead>
        <tbody>
          {p.positions.map((x) => (
            <tr key={x.id}>
              <td className="tabular-nums">{x.code}</td>
              <td>{x.description} <span className="text-xs text-slate-500">{x.unit}</span></td>
              <td className="num text-slate-600">{qty(x.quantity)}</td>
              <td className="num text-slate-600">{qty(x.done)}</td>
              <td><input aria-label={`Kryer gjithsej ${x.code}`} className={`input !px-2 !py-1 text-right ${num(cum[x.id]) > Number(x.quantity) || num(cum[x.id]) < Number(x.done) ? '!border-red-500' : ''}`}
                inputMode="decimal" value={cum[x.id]} onChange={(e) => setCum({ ...cum, [x.id]: e.target.value })} /></td>
              <td className="num">{delta(x) ? qty(String(delta(x))) : '—'}</td>
              <td className="num">{delta(x) ? eur(delta(x) * Number(x.unitPrice)) : '—'}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr><td colSpan={6} className="text-right font-medium">Vlera pa TVSH</td><td className="num font-medium">{eur(net)}</td></tr>
          {Number(p.retentionPercent) > 0 && <tr><td colSpan={6} className="text-right text-slate-600">Garancia {pctLabel(Number(p.retentionPercent))} (mbahet nga investitori)</td><td className="num text-slate-600">{eur(retention)}</td></tr>}
        </tfoot>
      </table>
      {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
      <div className="flex gap-2">
        <button className="btn" disabled={busy || net <= 0} onClick={submit}>{busy ? 'Duke krijuar…' : 'Krijo faturën e situacionit'}</button>
        <button className="btn-secondary" onClick={onCancel}>Anulo</button>
      </div>
      <p className="text-xs text-slate-500">Fatura krijohet në draft te {p.partnerName}; e kontrollon dhe e lëshon nga faqja e faturës.</p>
    </div>
  );
}

/** Lista e situacionit (sasitë e mëparshme, të tanishme dhe kumulative) për t’ia dhënë investitorit. */
function SheetView({ sheet, p, onClose }: { sheet: SituationSheet; p: ProjectDetail; onClose: () => void }) {
  return (
    <div className="card space-y-3 overflow-x-auto print:border-0 print:shadow-none">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Situacioni nr. {sheet.number} · {fmtDate(sheet.date)}</h2>
          <p className="text-sm text-slate-600">{p.code} {p.name}{p.partnerName ? ` · Investitori: ${p.partnerName}` : ''}</p>
        </div>
        <div className="flex gap-2 print:hidden">
          <button className="btn-secondary" onClick={() => window.print()}>Printo</button>
          <button className="btn-secondary" onClick={onClose}>Mbyll</button>
        </div>
      </div>
      <table className="table min-w-[860px]">
        <thead><tr><th className="w-16">Poz.</th><th>Përshkrimi</th><th className="w-14">Njës.</th><th className="w-20 num">Kontratë</th><th className="w-20 num">Çmimi</th><th className="w-20 num">Më parë</th><th className="w-20 num">Tani</th><th className="w-20 num">Gjithsej</th><th className="w-24 num">Vlera</th></tr></thead>
        <tbody>
          {sheet.lines.map((l) => (
            <tr key={l.code}>
              <td>{l.code}</td><td>{l.description}</td><td>{l.unit}</td><td className="num">{qty(l.contracted)}</td><td className="num">{eur(l.unitPrice)}</td>
              <td className="num">{qty(l.previous)}</td><td className="num font-medium">{qty(l.quantity)}</td><td className="num">{qty(l.cumulative)}</td><td className="num">{eur(l.amount)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr><td colSpan={8} className="text-right font-medium">Vlera e situacionit pa TVSH</td><td className="num font-medium">{eur(sheet.net)}</td></tr>
          {Number(sheet.retention) > 0 && <tr><td colSpan={8} className="text-right">Garancia e mbajtur</td><td className="num">−{eur(sheet.retention)}</td></tr>}
        </tfoot>
      </table>
    </div>
  );
}

export default function ProjectPage() {
  const { businessId, projectId } = useParams<{ businessId: string; projectId: string }>();
  const can = useCan();
  const base = `/businesses/${businessId}/projects/${projectId}`;
  const [p, setP] = useState<ProjectDetail>();
  const [error, setError] = useState<string>();
  const [mode, setMode] = useState<'edit' | 'situation'>();
  const [sheet, setSheet] = useState<SituationSheet>();
  const load = useCallback(() => api<ProjectDetail>(base).then(setP, (e) => setError(e.message)), [base]);
  useEffect(() => { load(); }, [load]);

  if (error && !p) return <p className="text-sm text-red-700" role="alert">{error}</p>;
  if (!p) return <p className="text-sm text-slate-500">Duke ngarkuar…</p>;
  const manage = can('projects.manage');
  const setStatus = async (s: 'close' | 'reopen') => {
    if (s === 'close' && !confirm('Pas mbylljes projekti nuk pranon kosto, fatura ose situacione të reja. Të mbyllet?')) return;
    setError(undefined);
    try { setP(await api<ProjectDetail>(`${base}/${s}`, { method: 'POST' })); } catch (e) { setError((e as Error).message); }
  };
  const f = p.figures;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3 print:hidden">
        <div>
          <Link href={`/b/${businessId}/projects`} className="text-sm text-blue-700 hover:underline">← Projektet</Link>
          <h1 className="text-2xl font-semibold">{p.code} · {p.name}</h1>
          <p className="text-sm text-slate-600">
            {p.partnerName ? `Investitori: ${p.partnerName}` : 'Qendër kostoje pa klient'}
            {p.startDate && ` · nga ${fmtDate(p.startDate)}`}{p.endDate && ` deri ${fmtDate(p.endDate)}`}
            {p.status === 'closed' && <span className="ml-2 rounded bg-slate-200 px-1.5 text-xs text-slate-700">I mbyllur</span>}
          </p>
        </div>
        {manage && !mode && (
          <div className="flex flex-wrap gap-2">
            {p.status === 'active' && p.positions.length > 0 && p.partnerId && can('invoices.create') && <button className="btn" onClick={() => { setSheet(undefined); setMode('situation'); }}>Situacion i ri</button>}
            <button className="btn-secondary" onClick={() => setMode('edit')}>Ndrysho</button>
            <button className="btn-secondary" onClick={() => setStatus(p.status === 'active' ? 'close' : 'reopen')}>{p.status === 'active' ? 'Mbyll projektin' : 'Rihape'}</button>
          </div>
        )}
      </div>
      {error && <p className="text-sm text-red-700" role="alert">{error}</p>}

      {sheet ? <SheetView sheet={sheet} p={p} onClose={() => setSheet(undefined)} /> : <>
        {mode === 'edit' && <ProjectForm businessId={businessId} initial={p} onCancel={() => setMode(undefined)} onSaved={(x) => { setP(x); setMode(undefined); }} />}
        {mode === 'situation' && <NewSituation p={p} base={base} businessId={businessId} onCancel={() => setMode(undefined)} />}

        {f && (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Tile label="Të hyrat" value={`${eur(f.revenue)} €`} note={p.contractValue ? `${pctLabel(f.billedPct)} e kontratës prej ${eur(p.contractValue)} €` : undefined} />
            <Tile label="Kostot" value={`${eur(f.costs)} €`} note={p.budget ? `${pctLabel(f.budgetPct)} e buxhetit · mbeten ${eur(f.budgetLeft!)} €` : undefined} tone={(f.budgetPct ?? 0) > 100 ? 'bad' : undefined} />
            <Tile label="Rezultati" value={`${eur(f.result)} €`} note={f.margin !== null ? `Marzhi ${pctLabel(f.margin)}` : undefined} tone={Number(f.result) < 0 ? 'bad' : undefined} />
            <Tile label="Garancia te investitori" value={`${eur(p.retentionHeld)} €`} note={Number(p.retentionPercent) > 0 ? `${pctLabel(Number(p.retentionPercent))} e çdo situacioni` : 'Pa garanci'} />
          </div>
        )}

        <Boq p={p} base={base} canManage={manage} onChange={setP} />

        {p.situations.length > 0 && (
          <div className="card overflow-x-auto p-0">
            <h2 className="p-4 pb-2 font-medium">Situacionet</h2>
            <table className="table min-w-[700px]">
              <thead><tr><th className="w-16">Nr.</th><th className="w-28">Data</th><th>Fatura</th><th className="w-28 num">Vlera</th><th className="w-28 num">Garancia</th><th className="w-40" /></tr></thead>
              <tbody>
                {p.situations.map((s) => (
                  <tr key={s.id} className={s.valid ? '' : 'text-slate-400'}>
                    <td>{s.number}</td>
                    <td className="tabular-nums">{fmtDate(s.date)}</td>
                    <td>
                      {s.invoiceId ? <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/invoices/${s.invoiceId}`}>{s.invoiceNumber ?? 'Draft'}</Link> : 'Fatura u fshi'}
                      {s.invoiceStatus === 'draft' && <span className="ml-2 rounded bg-amber-100 px-1.5 text-xs text-amber-900">Draft, pa lëshuar</span>}
                      {!s.valid && <span className="ml-2 rounded bg-slate-200 px-1.5 text-xs text-slate-600">{s.invoiceStatus === 'cancelled' ? 'Anuluar, sasitë u liruan' : 'Pa faturë, sasitë u liruan'}</span>}
                    </td>
                    <td className="num">{eur(s.net)}</td>
                    <td className="num">{eur(s.retention)}</td>
                    <td><button className="text-sm text-blue-700 hover:underline" onClick={() => api<SituationSheet>(`${base}/situations/${s.id}`).then(setSheet, (e) => setError(e.message))}>Lista e situacionit</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {f && (
          <div className="grid gap-5 lg:grid-cols-[1fr_2fr]">
            <div className="card overflow-x-auto p-0">
              <h2 className="p-4 pb-2 font-medium">Kostot sipas llogarisë</h2>
              <table className="table">
                <tbody>
                  {p.costs.map((c) => <tr key={c.code}><td>{c.code} {c.name}</td><td className="num">{eur(c.amount)}</td></tr>)}
                  {p.costs.length === 0 && <tr><td className="text-slate-500">Pa kosto ende.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="card overflow-x-auto p-0">
              <h2 className="p-4 pb-2 font-medium">Dokumentet e projektit</h2>
              <table className="table min-w-[560px]">
                <thead><tr><th className="w-24">Data</th><th className="w-36">Lloji</th><th>Nr. / partneri</th><th className="w-28 num">Shuma</th></tr></thead>
                <tbody>
                  {p.documents.map((d) => (
                    <tr key={`${d.type}-${d.id}`} className={d.status === 'cancelled' || d.status === 'reversed' ? 'text-slate-400' : ''}>
                      <td className="tabular-nums">{fmtDate(d.date)}</td>
                      <td>{DOC_TYPE[d.type]}</td>
                      <td><Link className="text-blue-700 hover:underline" href={`/b/${businessId}/${d.href}`}>{d.number ?? 'Draft'}</Link>{d.partner && <span className="ml-2 text-slate-600">{d.partner}</span>}</td>
                      <td className="num">{eur(d.amount)}</td>
                    </tr>
                  ))}
                  {p.documents.length === 0 && <tr><td colSpan={4} className="text-slate-500">Zgjidh këtë projekt në rreshtat e faturave, në daljet e materialit ose në regjistrimet me dorë.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}
        {p.notes && <p className="text-sm text-slate-600">{p.notes}</p>}
      </>}
    </div>
  );
}
