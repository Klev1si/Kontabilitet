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
    let active = true;
    setD(undefined);
    setError(undefined);
    api<BusinessDashboard>(`/businesses/${businessId}/dashboard`).then(
      data => { if (active) setD(data); },
      e => { if (active) setError(e.message); },
    );
    return () => { active = false; };
  }, [businessId]);

  if (!d) return error ? <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p> : <p className="text-sm text-slate-500">Duke ngarkuar…</p>;
  const f = d.finance;
  const urgentCount = d.deadlines.filter(x => !x.done && x.daysLeft <= 3).length;
  const nothingToDo = d.tasks.length === 0 && d.deadlines.every((x) => x.done);

  return (
    <div className="space-y-6 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Paneli i biznesit</h1>
          <p className="text-sm text-slate-500">{business?.name ?? d.business.name} · {fmtDate(d.date)}</p>
        </div>
        {urgentCount > 0 && (
          <a href="#afatet" className="rounded-lg bg-amber-100 px-4 py-3 text-sm font-medium text-amber-900">
            Afate të kaluara ose brenda 3 ditëve ({urgentCount}) ↓
          </a>
        )}
      </div>

      {f && <FinancialOverview finance={f} />}

      {(d.liquidity || d.fiscalToday) && (
        <section className="grid gap-4 sm:grid-cols-2">
          {d.liquidity && (
            <Stat label="Paraja në bankë dhe arkë" value={d.liquidity.total}
              sub={d.liquidity.accounts.length ? d.liquidity.accounts.map((a) => `${a.name} ${eur(a.balance)}`).join(' · ') : 'Nuk ka llogari bankare apo arka'} />
          )}
          {d.fiscalToday && (
            <Stat label="Shitjet me kupon sot" value={d.fiscalToday.total} sub={`${d.fiscalToday.count} kuponë`} href={href('fiscal?tab=daily')} />
          )}
        </section>
      )}

      {(d.receivables || d.payables) && (
        <section className="grid gap-4 lg:grid-cols-2">
          {d.receivables && <OpenCard title="Klientët na detyrohen" o={d.receivables} href={href(f ? 'reports/aging?kind=sales' : 'sales')} invoiceHref={(id) => href(`invoices/${id}`)}
            extra={d.receivables.overdueCount > 0 ? <Link className="text-sm text-blue-700 hover:underline" href={href('reminders')}>Kujtesat →</Link> : null} />}
          {d.payables && <OpenCard title="U detyrohemi furnitorëve" o={d.payables} href={href(f ? 'reports/aging?kind=purchase' : 'purchases')} invoiceHref={(id) => href(`invoices/${id}`)} />}
        </section>
      )}
      {!f && !d.liquidity && !d.fiscalToday && !d.receivables && !d.payables && !d.deadlines.length && !d.tasks.length && (
        <p className="card text-slate-600">Nuk ka afate ose detyra në pritje.</p>
      )}
      {(d.deadlines.length > 0 || d.tasks.length > 0) && (
        <section id="afatet" className="grid gap-4 lg:grid-cols-2">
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

    </div>
  );
}

type Finance = NonNullable<BusinessDashboard['finance']>;
const periods = [['month', 'Ky muaj'], ['previousMonth', 'Muaji i kaluar'], ['year', 'Ky vit']] as const;

function FinancialOverview({ finance }: { finance: Finance }) {
  const [period, setPeriod] = useState<(typeof periods)[number][0]>('month');
  const [months, setMonths] = useState(6);
  const current = finance[period];
  const loss = Number(current.result) < 0;
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold">{period === 'year' ? 'Nga 1 janari ' : ''}{current.label}</h2>
        <div className="flex flex-wrap rounded-xl border border-slate-200 bg-white p-1 text-sm" role="group" aria-label="Periudha financiare">
          {periods.map(([key, name]) => (
            <button key={key} aria-pressed={period === key} onClick={() => setPeriod(key)}
              className="min-h-11 rounded-lg px-2 text-slate-600 aria-pressed:bg-blue-800 aria-pressed:text-white sm:px-4">{name}</button>
          ))}
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-3" aria-live="polite">
        <div className="rounded-xl bg-blue-950 p-5 text-white shadow-sm">
          <h3 className="text-sm text-blue-100">{loss ? 'Humbja' : Number(current.result) > 0 ? 'Fitimi' : 'Rezultati'}</h3>
          <p className="mt-2 text-2xl font-semibold tabular-nums">{eur(current.result)} €</p>
          <p className="mt-2 text-xs text-blue-100">Të hyrat minus shpenzimet</p>
        </div>
        {(['revenue', 'expenses'] as const).map(key => (
          <div key={key} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="flex items-center gap-2 text-sm text-slate-600">
              <span className={`size-2.5 rounded-sm ${key === 'revenue' ? 'bg-[#257de0]' : 'bg-[#f47230]'}`} />
              {key === 'revenue' ? 'Të hyrat' : 'Shpenzimet'}
            </h3>
            <p className="mt-2 text-2xl font-semibold tabular-nums">{eur(current[key])} €</p>
            <p className="mt-2 text-xs text-slate-500">{period === 'month'
              ? `${finance.previousMonth.label} · ${eur(finance.previousMonth[key])} €`
              : period === 'year' ? 'Nga fillimi i vitit deri sot' : 'Muaji i plotë'}</p>
          </div>
        ))}
      </div>
      <div className="card">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Të hyrat dhe shpenzimet</h2>
          <select className="input max-w-48" aria-label="Periudha e grafikut" value={months} onChange={e => setMonths(Number(e.target.value))}>
            {[3, 6, 12].map(n => <option key={n} value={n}>{n} muajt e fundit</option>)}
          </select>
        </div>
        <TrendChart key={months} rows={finance.trend.slice(-months)} />
        <p className="mt-3 text-xs text-slate-500">Shumat në euro pa TVSH, nga libri kryesor. Nuk përfshihet regjistrimi i mbylljes së vitit.</p>
      </div>
    </section>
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
      {sub && <div className="mt-1 text-xs text-slate-500" title={sub}>{sub}</div>}
    </>
  );
  return href ? <Link href={href} className="card block p-4 hover:border-blue-400">{body}</Link> : <div className="card p-4">{body}</div>;
}

function OpenCard({ title, o, href, invoiceHref, extra }: { title: string; o: NonNullable<BusinessDashboard['receivables']>; href: string; invoiceHref: (id: string) => string; extra?: React.ReactNode }) {
  const [filter, setFilter] = useState<'late' | 'soon'>(o.overdueCount ? 'late' : 'soon');
  const invoices = filter === 'late' ? o.top : (o.upcoming ?? []);
  const count = filter === 'late' ? o.overdueCount : o.dueSoonCount;
  const share = Number(o.open) > 0 ? Number(o.overdue) / Number(o.open) * 100 : 0;
  return (
    <div className="card space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{title}</h2>
        {extra}
      </div>
      <div>
        <p className="text-2xl font-semibold tabular-nums">{eur(o.open)} €</p>
        <p className="text-sm text-slate-500">{o.openCount === 1 ? '1 faturë e hapur' : `${o.openCount} fatura të hapura`}</p>
        {o.openCount > 0 && <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden>
          <div className="h-full bg-rose-600" style={{ width: `${share}%` }} />
        </div>}
      </div>
      <div role="group" aria-label={title} className="grid grid-cols-2 gap-2">
        {(['late', 'soon'] as const).map(key => (
          <button key={key} onClick={() => setFilter(key)} aria-pressed={filter === key}
            className="rounded-lg border border-slate-200 p-3 text-left text-xs aria-pressed:border-blue-600 aria-pressed:bg-blue-50">
            {key === 'late' ? `Me vonesë (${o.overdueCount})` : `Sot dhe 7 ditët e ardhshme (${o.dueSoonCount})`}
            <span className={`mt-1 block text-base font-semibold tabular-nums ${key === 'late' && o.overdueCount ? 'text-rose-700' : ''}`}>
              {eur(key === 'late' ? o.overdue : o.dueSoon)} €
            </span>
          </button>
        ))}
      </div>
      <div aria-live="polite">
        {!count && <p className="text-sm text-slate-500">{filter === 'late' ? 'Nuk ka fatura me vonesë.' : 'Nuk ka fatura me afat në këtë periudhë.'}</p>}
        {count > invoices.length && <p className="text-xs text-slate-500">Po shfaqen {invoices.length} nga {count}, sipas afatit.</p>}
        {invoices.map(i => (
          <Link key={i.id} href={invoiceHref(i.id)} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 py-3 text-sm hover:text-blue-700">
            <span className="min-w-0 font-medium">{i.partnerName}
              <span className="block text-xs font-normal text-slate-500">{i.number ?? 'Faturë'} · {i.dueDate ? fmtDate(i.dueDate) : 'Lëshuar ' + fmtDate(i.issueDate)}</span>
            </span>
            <span className="text-right font-semibold tabular-nums">{eur(i.remaining)} €
              <span className="block text-xs font-normal">{'daysOverdue' in i ? `${i.daysOverdue} ditë vonesë` : daysLabel(i.daysLeft)}</span>
            </span>
          </Link>
        ))}
      </div>
      <Link className="inline-flex min-h-11 items-center text-sm text-blue-700 hover:underline" href={href}>
        {href.includes('aging') ? 'Mosha e borxheve' : 'Të gjitha faturat'} →
      </Link>
    </div>
  );
}
