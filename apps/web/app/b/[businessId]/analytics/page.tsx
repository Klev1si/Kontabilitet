'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { api, eur } from '@/lib/api';
import type { Analytics, PartnerRow } from '@/lib/analytics';
import { fmtDate } from '@/lib/dashboard';
import { ForecastChart } from '@/components/forecast-chart';
import { TrendChart } from '@/components/trend-chart';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Belgrade' }).format(new Date());
const PRESETS = [
  { key: '12m', label: '12 muajt e fundit', range: () => ({}) },
  { key: 'ytd', label: 'Ky vit', range: () => ({ from: `${today().slice(0, 4)}-01-01`, to: today() }) },
  { key: 'last', label: 'Viti i kaluar', range: () => { const y = Number(today().slice(0, 4)) - 1; return { from: `${y}-01-01`, to: `${y}-12-31` }; } },
] as const;

/** Analitika e biznesit: si po ecën, ku fitohet, kush paguan dhe sa para do të ketë javët në vijim. */
export default function AnalyticsPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const [preset, setPreset] = useState<string>('12m');
  const [custom, setCustom] = useState<{ from: string; to: string }>();
  const [data, setData] = useState<Analytics>();
  const [error, setError] = useState<string>();

  const range = useMemo(() => (preset === 'custom' && custom ? custom : PRESETS.find((p) => p.key === preset)?.range() ?? {}), [preset, custom]);
  useEffect(() => {
    const qs = new URLSearchParams(range as Record<string, string>).toString();
    setData(undefined);
    api<Analytics>(`/businesses/${businessId}/analytics${qs ? `?${qs}` : ''}`).then(setData, (e) => setError(e.message));
  }, [businessId, range]);

  const link = (href?: string) => (href ? `/b/${businessId}/${href}` : undefined);
  const k = data?.kpis;
  const expCompare = !!data?.expenses.rows.some((r) => r.change !== null);
  const trend = data?.monthly.map((m) => ({ month: m.month, revenue: m.revenue, expenses: (Number(m.cogs) + Number(m.expenses)).toFixed(2) })) ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Analitika</h1>
          {data && <p className="text-sm text-slate-500">{fmtDate(data.period.from)} – {fmtDate(data.period.to)} · krahasuar me {fmtDate(data.previous.from)} – {fmtDate(data.previous.to)}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {PRESETS.map((p) => (
            <button key={p.key} className={`rounded-md border px-3 py-1.5 ${preset === p.key ? 'border-blue-600 bg-blue-50 text-blue-800' : 'border-slate-300 bg-white text-slate-700'}`}
              onClick={() => setPreset(p.key)}>{p.label}</button>
          ))}
          <input type="date" className="input !w-40 py-1.5" aria-label="Nga" value={custom?.from ?? data?.period.from ?? ''}
            onChange={(e) => { setCustom({ from: e.target.value, to: custom?.to ?? data?.period.to ?? today() }); setPreset('custom'); }} />
          <input type="date" className="input !w-40 py-1.5" aria-label="Deri" value={custom?.to ?? data?.period.to ?? ''}
            onChange={(e) => { setCustom({ from: custom?.from ?? data?.period.from ?? today(), to: e.target.value }); setPreset('custom'); }} />
        </div>
      </div>

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {!data && !error && <p className="text-sm text-slate-500">Duke llogaritur…</p>}

      {data && k && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Tile label="Të hyrat" value={k.revenue.value} change={k.revenue.change} />
            <Tile label="Fitimi bruto" value={k.grossProfit.value} change={k.grossProfit.change}
              sub={k.grossProfit.margin !== null ? `marzhi ${k.grossProfit.margin}%${k.grossProfit.previousMargin !== null ? ` (ishte ${k.grossProfit.previousMargin}%)` : ''}` : undefined} />
            <Tile label="Shpenzimet operative" value={k.expenses.value} change={k.expenses.change} inverse />
            <Tile label="Rezultati" value={k.result.value} change={k.result.change} sub={k.result.margin !== null ? `marzhi neto ${k.result.margin}%` : undefined} />
            <Tile label="Paraja (bankë + arkë)" value={k.cash.value} change={k.cash.change} />
            <Tile label="Borxhet e klientëve" value={k.receivables.value}
              sub={`${Number(k.receivables.overdue) > 0 ? `${eur(k.receivables.overdue)} € me afat të kaluar` : 'asnjë me afat të kaluar'}${k.receivables.dso !== null ? ` · arkëtohen pas ~${k.receivables.dso} ditësh` : ''}`} />
            <Tile label="Detyrimet ndaj furnitorëve" value={k.payables.value}
              sub={`${Number(k.payables.overdue) > 0 ? `${eur(k.payables.overdue)} € me afat të kaluar` : 'asnjë me afat të kaluar'}${k.payables.dpo !== null ? ` · paguhen pas ~${k.payables.dpo} ditësh` : ''}`} />
            <Tile label="Paraja pas 8 javësh (parashikim)" value={data.forecast.weeks[7].balance}
              sub={Number(data.forecast.lowest.balance) < 0 ? `bie nën zero në javën e ${fmtDate(data.forecast.lowest.week)}` : `më e ulëta ${eur(data.forecast.lowest.balance)} €`} warn={Number(data.forecast.lowest.balance) < 0} />
          </div>

          {data.insights.length > 0 && (
            <div className="card space-y-2">
              <h2 className="font-medium">Vërejtje</h2>
              <ul className="space-y-1.5 text-sm">
                {data.insights.map((i, n) => (
                  <li key={n} className="flex items-start gap-2">
                    <span aria-hidden className={`mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white ${i.tone === 'warn' ? 'bg-amber-500' : i.tone === 'good' ? 'bg-emerald-600' : 'bg-slate-400'}`}>
                      {i.tone === 'warn' ? '!' : i.tone === 'good' ? '✓' : 'i'}
                    </span>
                    <span><span className="sr-only">{i.tone === 'warn' ? 'Kujdes: ' : i.tone === 'good' ? 'Mirë: ' : ''}</span>{i.text}
                      {i.href && <> <Link className="text-blue-700 hover:underline" href={link(i.href)!}>Shiko →</Link></>}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="grid gap-6 lg:grid-cols-2">
            <div className="card">
              <h2 className="mb-1 font-medium">Të hyrat dhe shpenzimet sipas muajit</h2>
              <p className="mb-2 text-xs text-slate-500">Shpenzimet përfshijnë koston e mallrave të shitura.</p>
              <TrendChart rows={trend} />
            </div>
            <div className="card">
              <h2 className="mb-1 font-medium">Paraja në 8 javët e ardhshme</h2>
              <p className="mb-2 text-xs text-slate-500">Nga {eur(data.forecast.start)} € sot: arkëtimet dhe pagesat e faturave sipas afatit, pagat (mesatarja), TVSH-ja dhe afatet e veta me shumë.
                {Number(data.forecast.doubtful) > 0 && ` Pa ${eur(data.forecast.doubtful)} € borxhe më shumë se 60 ditë pas afatit.`}</p>
              <ForecastChart start={data.forecast.start} weeks={data.forecast.weeks} />
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <PartnerTable title="Klientët kryesorë" total={data.customers.total} count={data.customers.count} rows={data.customers.rows} businessId={businessId} kind="customer" />
            <PartnerTable title="Furnitorët kryesorë" total={data.suppliers.total} count={data.suppliers.count} rows={data.suppliers.rows} businessId={businessId} kind="supplier" />
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <div className="card overflow-x-auto p-0">
              <div className="p-4 pb-2"><h2 className="font-medium">Artikujt sipas të hyrave</h2>
                <p className="text-xs text-slate-500">Kosto nga daljet e magazinës me koston mesatare; të hyrat pa TVSH, minus kthimet.</p></div>
              {data.items.top.length === 0 ? <p className="p-4 pt-0 text-sm text-slate-500">Nuk ka shitje me artikuj të magazinës në periudhë.</p> : (
                <table className="table text-sm">
                  <thead><tr><th>Artikulli</th><th className="num">Sasia</th><th className="num">Të hyrat</th><th className="num">Marzhi</th><th className="num">%</th></tr></thead>
                  <tbody>
                    {data.items.top.map((i) => (
                      <tr key={i.id}>
                        <td><span className="text-slate-500">{i.code}</span> {i.name}</td>
                        <td className="num">{Number(i.qty).toLocaleString('de-DE')} {i.unit}</td>
                        <td className="num">{eur(i.revenue)}</td>
                        <td className="num">{eur(i.margin)}</td>
                        <td className={`num ${i.marginPct !== null && i.marginPct < 10 ? 'font-medium text-red-700' : ''}`}>{i.marginPct ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <div className="card overflow-x-auto p-0">
              <div className="p-4 pb-2"><h2 className="font-medium">Shpenzimet sipas llogarisë</h2>
                <p className="text-xs text-slate-500">Gjithsej {eur(data.expenses.total)} €{expCompare ? ' · ndryshimi ndaj vitit të kaluar' : ''}.</p></div>
              <table className="table text-sm">
                <thead><tr><th>Llogaria</th><th className="num">Shuma</th><th className="w-40">Pjesa</th>{expCompare && <th className="num">Ndryshimi</th>}</tr></thead>
                <tbody>
                  {data.expenses.rows.slice(0, 12).map((r) => (
                    <tr key={r.code}>
                      <td><span className="text-slate-500">{r.code}</span> {r.name}</td>
                      <td className="num">{eur(r.amount)}</td>
                      <td><Share v={r.share} /></td>
                      {expCompare && <td className="num"><Change v={r.change} inverse /></td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function Tile({ label, value, change, sub, inverse, warn }: { label: string; value: string; change?: number | null; sub?: string; inverse?: boolean; warn?: boolean }) {
  return (
    <div className={`card p-4 ${warn ? 'border-red-200 bg-red-50/40' : ''}`}>
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`mt-1 text-xl font-semibold tabular-nums ${Number(value) < 0 ? 'text-red-700' : 'text-slate-900'}`}>{eur(value)} €</div>
      <div className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-slate-600">
        {change !== undefined && <Change v={change} inverse={inverse} suffix=" ndaj vitit të kaluar" />}
        {sub && <span>{sub}</span>}
      </div>
    </div>
  );
}

/** Ndryshimi me shigjetë dhe tekst; ngjyra vetëm si ndihmë (shpenzimet: rritja është e keqe). */
function Change({ v, inverse, suffix = '' }: { v: number | null; inverse?: boolean; suffix?: string }) {
  if (v === null) return <span className="text-slate-400">—</span>;
  const good = inverse ? v < 0 : v > 0;
  return <span className={v === 0 ? 'text-slate-500' : good ? 'text-emerald-700' : 'text-red-700'}>{v > 0 ? '▲' : v < 0 ? '▼' : '■'} {Math.abs(v)}%{suffix}</span>;
}

function Share({ v }: { v: number | null }) {
  if (v === null) return null;
  return (
    <div className="flex items-center gap-2" title={`${v}%`}>
      <div className="h-2 flex-1 rounded-full bg-slate-100"><div className="h-2 rounded-full" style={{ width: `${Math.min(100, Math.max(0, v))}%`, background: '#257de0' }} /></div>
      <span className="w-10 text-right text-xs tabular-nums text-slate-600">{v}%</span>
    </div>
  );
}

function PartnerTable({ title, total, count, rows, businessId, kind }: { title: string; total: string; count: number; rows: PartnerRow[]; businessId: string; kind: 'customer' | 'supplier' }) {
  const compare = rows.some((r) => r.change !== null);
  return (
    <div className="card overflow-x-auto p-0">
      <div className="p-4 pb-2"><h2 className="font-medium">{title}</h2>
        <p className="text-xs text-slate-500">Gjithsej {eur(total)} € pa TVSH nga {count} {kind === 'customer' ? 'klientë' : 'furnitorë'}{count > 10 ? ' · 10 më të mëdhenjtë' : ''}.</p></div>
      {rows.length === 0 ? <p className="p-4 pt-0 text-sm text-slate-500">Asnjë faturë në periudhë.</p> : (
        <table className="table text-sm">
          <thead><tr><th>{kind === 'customer' ? 'Klienti' : 'Furnitori'}</th><th className="num">Shuma</th><th className="num">Pjesa</th>{compare && <th className="num">Ndryshimi</th>}<th className="num">{kind === 'customer' ? 'Pa arkëtuar' : 'Pa paguar'}</th><th className="num" title="Ditët mesatare nga fatura te pagesa">Ditë</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id ?? 'pos'}>
                <td>{r.id ? <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/reports/partner?partner=${r.id}&kind=${kind === 'customer' ? 'sales' : 'purchase'}`}>{r.name}</Link> : <span className="text-slate-600">{r.name}</span>}</td>
                <td className="num">{eur(r.amount)}</td>
                <td className="num">{r.share !== null ? `${r.share}%` : '—'}</td>
                {compare && <td className="num"><Change v={r.change} inverse={kind === 'supplier'} /></td>}
                <td className="num">{Number(r.open) > 0 ? eur(r.open) : '—'}</td>
                <td className="num">{r.daysToPay ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
