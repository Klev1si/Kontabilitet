'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Fragment, Suspense, useEffect, useState } from 'react';
import { api, eur } from '@/lib/api';
import { dmy, today, yearStart, type Aging } from '@/lib/reports';
import { DateField, ErrorBox, ReportShell, useQueryParams } from '../shell';

function AgingReport() {
  const { businessId } = useParams<{ businessId: string }>();
  const [q, setQ] = useQueryParams({ kind: 'sales', date: today() });
  const [r, setR] = useState<Aging>();
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string>();
  const sales = q.kind !== 'purchase';

  useEffect(() => {
    setError(undefined);
    api<Aging>(`/businesses/${businessId}/reports/aging?kind=${sales ? 'sales' : 'purchase'}&date=${q.date}`).then(setR, (e) => setError(e.message));
  }, [businessId, sales, q.date]);

  const toggle = (id: string) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const cols = (r?.buckets.length ?? 5) + 2;

  return (
    <ReportShell
      exportPath={`aging?kind=${sales ? 'sales' : 'purchase'}&date=${q.date}`}
      title={sales ? 'Mosha e borxheve · klientët' : 'Mosha e borxheve · furnitorët'}
      period={`Faturat e papaguara më ${dmy(q.date)}, sipas ditëve pas afatit të pagesës`}
      controls={<>
        <div className="flex rounded-md border border-slate-300 bg-white p-0.5 text-sm">
          {(['sales', 'purchase'] as const).map((k) => (
            <button key={k} onClick={() => setQ({ kind: k })}
              className={`rounded px-3 py-1.5 ${(k === 'sales') === sales ? 'bg-blue-700 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
              {k === 'sales' ? 'Na detyrohen' : 'U detyrohemi'}
            </button>
          ))}
        </div>
        <DateField id="date" label="Në datën" value={q.date} onChange={(date) => setQ({ date })} />
      </>}
    >
      <ErrorBox error={error} />
      {r && (
        <>
          <div className="card overflow-x-auto p-0">
            <table className="table">
              <thead>
                <tr>
                  <th>{sales ? 'Klienti' : 'Furnitori'}</th>
                  {r.buckets.map((b) => <th key={b.key} className="num w-28">{b.label}</th>)}
                  <th className="num w-32">Gjithsej</th>
                </tr>
              </thead>
              <tbody>
                {r.partners.map((p) => (
                  <Fragment key={p.partnerId}>
                    <tr>
                      <td>
                        <button className="mr-1 w-4 text-slate-400 print:hidden" aria-label="Faturat" onClick={() => toggle(p.partnerId)}>{open.has(p.partnerId) ? '▾' : '▸'}</button>
                        <Link className="hover:underline" href={`/b/${businessId}/reports/partner?partner=${p.partnerId}&kind=${r.kind}&from=${yearStart()}&to=${r.date}`}>{p.partnerName}</Link>
                        <span className="ml-1 text-xs text-slate-500">({p.invoices.length})</span>
                      </td>
                      {r.buckets.map((b) => (
                        <td key={b.key} className={`num ${Number(p.buckets[b.key]) && b.key !== 'current' ? 'text-red-700' : ''}`}>{Number(p.buckets[b.key]) ? eur(p.buckets[b.key]) : ''}</td>
                      ))}
                      <td className="num font-medium">{eur(p.total)}</td>
                    </tr>
                    {open.has(p.partnerId) && p.invoices.map((i) => (
                      <tr key={i.id} className="bg-slate-50 text-xs text-slate-600">
                        <td className="pl-10">
                          <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/invoices/${i.id}`}>{i.number}</Link>
                          {' '}· {dmy(i.issueDate)} · afati {i.dueDate ? dmy(i.dueDate) : '—'}{i.daysOverdue > 0 && ` · ${i.daysOverdue} ditë vonesë`}
                        </td>
                        {r.buckets.map((b) => <td key={b.key} className="num">{i.bucket === b.key ? eur(i.remaining) : ''}</td>)}
                        <td className="num">nga {eur(i.total)}</td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
                {r.partners.length === 0 && <tr><td colSpan={cols} className="text-center text-slate-500">Nuk ka fatura të papaguara.</td></tr>}
              </tbody>
              <tfoot>
                <tr className="font-semibold">
                  <td className="px-3 py-2">Gjithsej</td>
                  {r.buckets.map((b) => <td key={b.key} className="num px-3 py-2">{eur(r.totals[b.key])}</td>)}
                  <td className="num px-3 py-2">{eur(r.total)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className={`text-sm ${Number(r.difference) ? 'rounded-md bg-amber-50 p-3 text-amber-800' : 'text-slate-500'}`}>
            Saldo e llogarisë {r.ledgerAccount} më {dmy(r.date)}: <span className="tabular-nums">{eur(r.ledgerBalance)} €</span>
            {Number(r.difference)
              ? <> — ndryshon nga faturat e papaguara me <b className="tabular-nums">{eur(r.difference)} €</b>. Shiko kartelën e llogarisë {r.ledgerAccount} për regjistrime manuale ose pagesa të anuluara pas kësaj date.</>
              : ' — përputhet me faturat e papaguara.'}
          </p>
        </>
      )}
    </ReportShell>
  );
}

export default function AgingPage() {
  return <Suspense><AgingReport /></Suspense>;
}
