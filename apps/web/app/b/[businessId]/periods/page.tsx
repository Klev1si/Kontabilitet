'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, eur } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import { MONTHS, monthRange } from '@/lib/report-utils';

type Month = {
  month: number; status: 'open' | 'closed'; closedAt: string | null; closedByName: string | null;
  postedEntries: number; draftEntries: number; draftInvoices: number; fiscalPending: number;
};

type YearLine = { id: string; code: string; name: string; amount: string };
type YearClose = {
  year: number;
  closed: { entryId: string; entryNumber: number | null; netResult: string; closedAt: string; closedByName: string } | null;
  retainedAccount: { code: string; name: string } | null;
  revenue: YearLine[]; expenses: YearLine[]; netResult: string;
  draftEntries: number; openMonthsBeforeDecember: number; decemberClosed: boolean;
};

/** Mbyllja e vitit: kalimi i fitimit ose humbjes te 3200 Fitimi i mbajtur. */
function YearCloseCard({ businessId, year, perms, onChange }: { businessId: string; year: number; perms: string[]; onChange: () => void }) {
  const [data, setData] = useState<YearClose>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    api<YearClose>(`/businesses/${businessId}/year-closings/${year}`).then(setData, (e) => setError(e.message));
  }, [businessId, year]);
  useEffect(() => { setNotice(undefined); setError(undefined); load(); }, [load]);

  const act = async (action: 'close' | 'reopen') => {
    const question = action === 'close'
      ? `Të mbyllet viti ${year}? Krijohet një regjistrim më 31.12.${year} që i çon në zero të hyrat dhe shpenzimet dhe kalon rezultatin te 3200 Fitimi i mbajtur.`
      : `Të rihapet viti ${year}? Regjistrimi i mbylljes stornohet më 31.12.${year}. Rihapja mbetet në regjistrin e auditimit.`;
    if (!window.confirm(question)) return;
    setBusy(true); setError(undefined); setNotice(undefined);
    try {
      await api(`/businesses/${businessId}/year-closings/${year}/${action}`, { method: 'POST' });
      setNotice(action === 'close' ? `Viti ${year} u mbyll.` : `Viti ${year} u rihap.`);
      load();
      onChange();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!data) return error ? <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p> : null;
  const profit = Number(data.netResult) >= 0;
  const blocked = data.draftEntries > 0 || data.decemberClosed || !data.retainedAccount || (!data.revenue.length && !data.expenses.length);
  return (
    <div className="card space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold">Mbyllja e vitit {year}</h2>
          <p className="text-sm text-slate-500">
            Në fund të vitit, të hyrat dhe shpenzimet çohen në zero dhe fitimi (ose humbja) kalon te 3200 Fitimi i mbajtur.
            Pasqyra e të ardhurave e vitit mbetet e njëjtë; bilanci e tregon rezultatin te 3200.
          </p>
        </div>
        {data.closed ? (
          <span className="rounded bg-slate-200 px-2 py-0.5 text-xs text-slate-700">Mbyllur · {data.closed.closedAt.slice(0, 10)} · {data.closed.closedByName}</span>
        ) : (
          <span className="rounded bg-green-100 px-2 py-0.5 text-xs text-green-800">I hapur</span>
        )}
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {notice && <p className="rounded-md bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      {data.closed ? (
        <p className="text-sm">
          {Number(data.closed.netResult) >= 0 ? 'Fitimi' : 'Humbja'} prej <strong>{eur(Math.abs(Number(data.closed.netResult)))} €</strong> kaloi te 3200 me{' '}
          <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/journal`}>regjistrimin nr. {data.closed.entryNumber}</Link> (31.12.{year}).
        </p>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <div><div className="text-xs text-slate-500">Të hyrat</div><div className="text-lg tabular-nums">{eur(data.revenue.reduce((s, l) => s + Number(l.amount), 0))}</div></div>
            <div><div className="text-xs text-slate-500">Shpenzimet</div><div className="text-lg tabular-nums">{eur(data.expenses.reduce((s, l) => s + Number(l.amount), 0))}</div></div>
            <div>
              <div className="text-xs text-slate-500">{profit ? 'Fitimi' : 'Humbja'} që kalon te 3200</div>
              <div className={`text-lg font-semibold tabular-nums ${profit ? 'text-green-700' : 'text-red-700'}`}>{eur(Math.abs(Number(data.netResult)))}</div>
            </div>
          </div>
          <ul className="list-disc space-y-0.5 pl-5 text-sm">
            {data.draftEntries > 0 && <li className="text-red-700">{data.draftEntries} regjistrim draft në {year}: postoji ose fshiji (bllokon mbylljen).</li>}
            {data.decemberClosed && <li className="text-red-700">Dhjetori është i mbyllur: rihape, mbyll vitin, pastaj mbylle sërish dhjetorin.</li>}
            {!data.retainedAccount && <li className="text-red-700">Mungon llogaria 3200 Fitimi i mbajtur te plani kontabël.</li>}
            {!data.revenue.length && !data.expenses.length && <li className="text-slate-600">Nuk ka të hyra apo shpenzime për këtë vit.</li>}
            {data.openMonthsBeforeDecember > 0 && <li className="text-amber-700">{data.openMonthsBeforeDecember} muaj para dhjetorit janë ende të hapur (këshillohet t&apos;i mbyllësh më parë).</li>}
          </ul>
        </>
      )}
      <div className="flex justify-end print:hidden">
        {data.closed
          ? perms.includes('period.reopen') && <button className="btn-secondary" disabled={busy || data.decemberClosed} onClick={() => act('reopen')}>{busy ? '…' : 'Rihap vitin'}</button>
          : perms.includes('period.close') && <button className="btn" disabled={busy || blocked} onClick={() => act('close')}>{busy ? '…' : `Mbyll vitin ${year}`}</button>}
      </div>
      {data.closed && data.decemberClosed && <p className="text-xs text-slate-500">Për ta rihapur vitin, rihap së pari dhjetorin.</p>}
    </div>
  );
}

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
      <YearCloseCard businessId={businessId} year={year} perms={perms} onChange={load} />
      <p className="text-xs text-slate-500">
        Draftet e regjistrimeve duhet të postohen ose fshihen para mbylljes. Faturat draft dhe ato pa fiskalizuar janë paralajmërime:
        një faturë draft me datë në muajin e mbyllur nuk mund të lëshohet pa e rihapur muajin.
      </p>
    </div>
  );
}
