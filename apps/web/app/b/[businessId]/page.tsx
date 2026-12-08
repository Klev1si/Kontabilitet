'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, eur } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import { TrendChart } from '@/components/trend-chart';
import { daysLabel, fmtDate, type BusinessDashboard, type Deadline } from '@/lib/dashboard';

export default function DashboardPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const business = useBusiness();
  const [d, setD] = useState<BusinessDashboard>();
  const [error, setError] = useState<string>();
  const href = (h: string) => `/b/${businessId}/${h}`;

  useEffect(() => {
    api<BusinessDashboard>(`/businesses/${businessId}/dashboard`).then(setD, (e) => setError(e.message));
  }, [businessId]);

  if (!d) return error ? <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p> : <p className="text-sm text-slate-500">Duke ngarkuar…</p>;
  const f = d.finance;
  const nothingToDo = d.tasks.length === 0 && d.deadlines.every((x) => x.done);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Paneli</h1>
          <p className="text-sm text-slate-500">{business?.name ?? d.business.name} · {fmtDate(d.date)}</p>
        </div>
      </div>

      {(d.deadlines.length > 0 || d.tasks.length > 0) && (
        <section className="grid gap-4 lg:grid-cols-2">
          {d.deadlines.length > 0 && (
            <div className="card space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-semibold">Afatet</h2>
                <Link className="text-sm text-blue-700 hover:underline" href={`/b/${businessId}/calendar`}>Kalendari →</Link>
              </div>
              <ul className="divide-y divide-slate-100">
                {d.deadlines.map((x) => <DeadlineRow key={x.key} d={x} href={href(x.href)} />)}
              </ul>
            </div>
          )}
          <div className="card space-y-3">
            <h2 className="font-semibold">Për t’u kryer</h2>
            {d.tasks.length === 0 ? (
              <p className="text-sm text-slate-500">{nothingToDo ? 'Gjithçka në rregull: asgjë në pritje.' : 'Asnjë dokument në pritje.'}</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {d.tasks.map((t) => (
                  <li key={t.key}>
                    <Link href={href(t.href)} className="flex items-center justify-between gap-3 py-2 text-sm hover:text-blue-700">
                      <span className="flex items-center gap-2">
                        <span aria-hidden className={`inline-block size-2 rounded-full ${t.tone === 'warn' ? 'bg-amber-500' : 'bg-slate-400'}`} />
                        {t.label}
                      </span>
                      {t.count > 1 || !['periodOpen', 'yearOpen'].includes(t.key)
                        ? <span className="rounded-full bg-slate-100 px-2 text-xs font-medium tabular-nums text-slate-700">{t.count}</span> : <span className="text-xs text-blue-700">Hap →</span>}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      {(f || d.liquidity || d.fiscalToday) && (
        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {f && (
            <>
              <Stat label={`Të hyrat · ${f.month.label}`} value={f.month.revenue} sub={`${f.previousMonth.label}: ${eur(f.previousMonth.revenue)} €`} />
              <Stat label={`Shpenzimet · ${f.month.label}`} value={f.month.expenses} sub={`${f.previousMonth.label}: ${eur(f.previousMonth.expenses)} €`} />
              <Stat label={`Rezultati · viti ${f.year.label}`} value={f.year.result} sub={`Të hyrat ${eur(f.year.revenue)} · shpenzimet ${eur(f.year.expenses)}`} signed />
            </>
          )}
          {d.liquidity && (
            <Stat label="Paraja në bankë dhe arkë" value={d.liquidity.total}
              sub={d.liquidity.accounts.length ? d.liquidity.accounts.map((a) => `${a.name} ${eur(a.balance)}`).join(' · ') : 'Nuk ka llogari bankare apo arka'} />
          )}
          {d.fiscalToday && (
            <Stat label="Shitjet me kupon sot" value={d.fiscalToday.total} sub={`${d.fiscalToday.count} kuponë`} href={href('fiscal?tab=daily')} />
          )}
        </section>
      )}

      {f && (
        <section className="card">
          <h2 className="mb-3 font-semibold">Të hyrat dhe shpenzimet · 12 muajt e fundit</h2>
          <TrendChart rows={f.trend} />
          <p className="mt-2 text-xs text-slate-500">Nga libri kryesor (klasa 4 dhe 5), pa regjistrimin e mbylljes së vitit. Shuma pa TVSH.</p>
        </section>
      )}

      {(d.receivables || d.payables) && (
        <section className="grid gap-4 lg:grid-cols-2">
          {d.receivables && <OpenCard title="Klientët na detyrohen" o={d.receivables} href={href('reports/aging?kind=sales')} invoiceHref={(id) => href(`invoices/${id}`)}
            extra={d.receivables.overdueCount > 0 ? <Link className="text-sm text-blue-700 hover:underline" href={href('reminders')}>Kujtesat →</Link> : null} />}
          {d.payables && <OpenCard title="U detyrohemi furnitorëve" o={d.payables} href={href('reports/aging?kind=purchase')} invoiceHref={(id) => href(`invoices/${id}`)} />}
        </section>
      )}
    </div>
  );
}

function DeadlineRow({ d, href }: { d: Deadline; href: string }) {
  const urgent = !d.done && d.daysLeft <= 3;
  const late = !d.done && d.daysLeft < 0;
  return (
    <li>
      <Link href={href} className="flex items-start justify-between gap-3 py-2 text-sm hover:text-blue-700">
        <span>
          <span className="flex items-center gap-2">
            <span aria-hidden>{d.done ? '✓' : late ? '!' : '○'}</span>
            <span className={d.done ? 'text-slate-500' : 'font-medium'}>{d.label}</span>
          </span>
          {d.note && <span className="ml-6 block text-xs text-slate-500">{d.note}</span>}
        </span>
        <span className="text-right">
          <span className={`block tabular-nums ${late ? 'font-semibold text-red-700' : urgent ? 'font-semibold text-amber-700' : 'text-slate-700'}`}>
            {fmtDate(d.due)}
          </span>
          <span className="block text-xs text-slate-500">
            {d.done && d.key !== 'vat' ? 'kryer' : daysLabel(d.daysLeft)}{d.amount ? ` · ${eur(d.amount)} €` : ''}
          </span>
        </span>
      </Link>
    </li>
  );
}

function Stat({ label, value, sub, signed, href }: { label: string; value: string; sub?: string; signed?: boolean; href?: string }) {
  const neg = signed && Number(value) < 0;
  const body = (
    <>
      <div className="text-sm text-slate-500">{label}</div>
      <div className={`mt-1 text-2xl font-semibold tabular-nums ${neg ? 'text-red-700' : ''}`}>{eur(value)} €</div>
      {sub && <div className="mt-1 truncate text-xs text-slate-500" title={sub}>{sub}</div>}
    </>
  );
  return href ? <Link href={href} className="card block p-4 hover:border-blue-400">{body}</Link> : <div className="card p-4">{body}</div>;
}

function OpenCard({ title, o, href, invoiceHref, extra }: { title: string; o: NonNullable<BusinessDashboard['receivables']>; href: string; invoiceHref: (id: string) => string; extra?: React.ReactNode }) {
  return (
    <div className="card space-y-3">
      <div className="flex items-baseline justify-between">
        <h2 className="font-semibold">{title}</h2>
        <span className="flex gap-4">{extra}<Link className="text-sm text-blue-700 hover:underline" href={href}>Mosha e borxheve →</Link></span>
      </div>
      <dl className="grid grid-cols-3 gap-3 text-sm">
        <div><dt className="text-slate-500">Të hapura</dt><dd className="text-lg font-semibold tabular-nums">{eur(o.open)}</dd><dd className="text-xs text-slate-500">{o.openCount} fatura</dd></div>
        <div><dt className="text-slate-500">Me afat të kaluar</dt>
          <dd className={`text-lg font-semibold tabular-nums ${o.overdueCount ? 'text-red-700' : ''}`}>{eur(o.overdue)}</dd><dd className="text-xs text-slate-500">{o.overdueCount} fatura</dd></div>
        <div><dt className="text-slate-500">Afati në 7 ditë</dt><dd className="text-lg font-semibold tabular-nums">{eur(o.dueSoon)}</dd><dd className="text-xs text-slate-500">{o.dueSoonCount} fatura</dd></div>
      </dl>
      {o.top.length > 0 && (
        <table className="table text-sm">
          <thead><tr><th>Partneri</th><th className="w-28">Fatura</th><th className="w-24 num">Vonesa</th><th className="w-28 num">Mbetja</th></tr></thead>
          <tbody>
            {o.top.map((i) => (
              <tr key={i.id}>
                <td>{i.partnerName}</td>
                <td><Link className="text-blue-700 hover:underline" href={invoiceHref(i.id)}>{i.number ?? '—'}</Link></td>
                <td className="num text-red-700">{i.daysOverdue} ditë</td>
                <td className="num">{eur(i.remaining)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
