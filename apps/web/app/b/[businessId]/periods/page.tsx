'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import { MONTHS, monthRange } from '@/lib/report-utils';

type Month = {
  month: number; status: 'open' | 'closed'; closedAt: string | null; closedByName: string | null;
  postedEntries: number; draftEntries: number; draftInvoices: number; fiscalPending: number;
};

export default function PeriodsPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const business = useBusiness();
  const perms = business?.access?.permissions ?? [];
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [months, setMonths] = useState<Month[]>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState<number>();

  const load = useCallback(() => {
    api<{ months: Month[] }>(`/businesses/${businessId}/periods/overview?year=${year}`).then((r) => setMonths(r.months), (e) => setError(e.message));
  }, [businessId, year]);
  useEffect(load, [load]);

  const isFuture = (m: number) => year > now.getFullYear() || (year === now.getFullYear() && m > now.getMonth() + 1);

  const act = async (m: Month, action: 'close' | 'reopen') => {
    const name = `${MONTHS[m.month - 1]} ${year}`;
    const question = action === 'close'
      ? `Të mbyllet ${name}? Pas mbylljes nuk mund të postohet asgjë me datë në këtë muaj (as fatura, as pagesa) derisa ta rihapësh.`
      : `Të rihapet ${name}? Rihapja mbetet në regjistrin e auditimit. Mbylle sërish pasi të bësh korrigjimin.`;
    if (!window.confirm(question)) return;
    setError(undefined);
    setNotice(undefined);
    setBusy(m.month);
    try {
      await api(`/businesses/${businessId}/periods/${year}/${m.month}/${action}`, { method: 'POST' });
      setNotice(action === 'close' ? `${name} u mbyll.` : `${name} u rihap.`);
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Mbyllja e muajit</h1>
          <p className="text-sm text-slate-500">
            Mbylle muajin pasi të keni regjistruar gjithçka dhe të keni dorëzuar deklaratën e TVSH-së. Muaji i mbyllur nuk pranon postime të reja.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button className="btn-secondary px-3" onClick={() => setYear(year - 1)} aria-label="Viti i kaluar">‹</button>
          <span className="w-14 text-center font-medium tabular-nums">{year}</span>
          <button className="btn-secondary px-3" onClick={() => setYear(year + 1)} aria-label="Viti tjetër">›</button>
        </div>
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {notice && <p className="rounded-md bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead>
            <tr>
              <th>Muaji</th><th>Statusi</th><th className="num">Regjistrime</th><th>Para mbylljes</th><th className="text-right">Veprimi</th>
            </tr>
          </thead>
          <tbody>
            {months?.map((m) => {
              const { from, to } = monthRange(year, m.month);
              const closed = m.status === 'closed';
              const issues: React.ReactNode[] = [];
              if (m.draftEntries > 0) {
                issues.push(
                  <Link key="d" className="text-red-700 hover:underline" href={`/b/${businessId}/journal`}>
                    {m.draftEntries} regjistrim{m.draftEntries === 1 ? '' : 'e'} draft (bllokon mbylljen)
                  </Link>,
                );
              }
              if (m.draftInvoices > 0) {
                issues.push(
                  <Link key="i" className="text-amber-700 hover:underline" href={`/b/${businessId}/invoices`}>
                    {m.draftInvoices} faturë draft
                  </Link>,
                );
              }
              if (m.fiscalPending > 0) {
                issues.push(
                  <Link key="f" className="text-amber-700 hover:underline" href={`/b/${businessId}/invoices`}>
                    {m.fiscalPending} faturë pa fiskalizuar
                  </Link>,
                );
              }
              return (
                <tr key={m.month} className={isFuture(m.month) ? 'text-slate-400' : ''}>
                  <td className="font-medium">{MONTHS[m.month - 1]}</td>
                  <td>
                    {closed ? (
                      <span className="rounded bg-slate-200 px-2 py-0.5 text-xs text-slate-700" title={m.closedAt ? `Mbyllur më ${m.closedAt.slice(0, 10)}${m.closedByName ? ` nga ${m.closedByName}` : ''}` : undefined}>
                        Mbyllur{m.closedAt ? ` · ${m.closedAt.slice(0, 10)}` : ''}
                      </span>
                    ) : (
                      <span className="rounded bg-green-100 px-2 py-0.5 text-xs text-green-800">I hapur</span>
                    )}
                  </td>
                  <td className="num">{m.postedEntries}</td>
                  <td className="text-sm">
                    {closed || isFuture(m.month) ? <span className="text-slate-400">—</span> : issues.length ? (
                      <div className="flex flex-col gap-0.5">{issues}</div>
                    ) : (
                      <span className="text-green-700">Gati për mbyllje</span>
                    )}
                    {!closed && !isFuture(m.month) && (
                      <div className="mt-1 flex gap-3 text-xs print:hidden">
                        <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/vat`}>TVSH</Link>
                        <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/trial-balance`}>Bilanci provues</Link>
                        <span className="text-slate-400">{from} – {to}</span>
                      </div>
                    )}
                  </td>
                  <td className="text-right">
                    {closed
                      ? perms.includes('period.reopen') && (
                          <button className="btn-secondary px-3 py-1" disabled={busy !== undefined} onClick={() => act(m, 'reopen')}>
                            {busy === m.month ? '…' : 'Rihap'}
                          </button>
                        )
                      : perms.includes('period.close') && !isFuture(m.month) && (
                          <button className="btn px-3 py-1" disabled={busy !== undefined || m.draftEntries > 0} onClick={() => act(m, 'close')}>
                            {busy === m.month ? '…' : 'Mbyll muajin'}
                          </button>
                        )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-500">
        Draftet e regjistrimeve duhet të postohen ose fshihen para mbylljes. Faturat draft dhe ato pa fiskalizuar janë paralajmërime:
        një faturë draft me datë në muajin e mbyllur nuk mund të lëshohet pa e rihapur muajin.
      </p>
    </div>
  );
}
