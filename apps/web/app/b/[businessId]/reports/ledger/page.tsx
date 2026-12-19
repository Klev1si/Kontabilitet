'use client';

import { useParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { api, eur, type Account } from '@/lib/api';
import { dmy, today, yearStart, type AccountLedger } from '@/lib/reports';
import { DateField, ErrorBox, ReportShell, useQueryParams } from '../shell';

const SOURCE: Record<string, string> = {
  manual: 'Manual', invoice: 'Faturë', customs: 'Doganë', bank: 'Bankë', cash: 'Arkë', opening: 'Fillestare', closing: 'Mbyllje', fiscal: 'Kupon fiskal', payroll: 'Paga', inventory: 'Magazinë', reversal: 'Storno',
};

/** Saldo si "1.234,50 D" ose "K", që të lexohet njësoj për çdo llogari. */
const dk = (v: string) => (Number(v) === 0 ? '0,00' : `${eur(Math.abs(Number(v)))} ${Number(v) > 0 ? 'D' : 'K'}`);

function Ledger() {
  const { businessId } = useParams<{ businessId: string }>();
  const [q, setQ] = useQueryParams({ account: '', from: yearStart(), to: today() });
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [r, setR] = useState<AccountLedger>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    api<Account[]>(`/businesses/${businessId}/accounts`).then(setAccounts, (e) => setError(e.message));
  }, [businessId]);
  useEffect(() => {
    setR(undefined);
    if (!q.account) return;
    setError(undefined);
    api<AccountLedger>(`/businesses/${businessId}/reports/accounts/${q.account}/ledger?from=${q.from}&to=${q.to}`).then(setR, (e) => setError(e.message));
  }, [businessId, q.account, q.from, q.to]);

  const postable = useMemo(() => accounts.filter((a) => a.isPostable).sort((a, b) => a.code.localeCompare(b.code)), [accounts]);

  return (
    <ReportShell
      exportPath={q.account ? `accounts/${q.account}/ledger?from=${q.from}&to=${q.to}` : null}
      title={r ? `Kartela e llogarisë ${r.account.code} · ${r.account.name}` : 'Kartela e llogarisë'}
      period={`Periudha ${dmy(q.from)} – ${dmy(q.to)}`}
      controls={<>
        <div className="w-72">
          <label className="label" htmlFor="account">Llogaria</label>
          <select id="account" className="input" value={q.account} onChange={(e) => setQ({ account: e.target.value })}>
            <option value="">Zgjidh llogarinë…</option>
            {postable.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
          </select>
        </div>
        <DateField id="from" label="Nga" value={q.from} onChange={(from) => setQ({ from })} />
        <DateField id="to" label="Deri" value={q.to} onChange={(to) => setQ({ to })} />
      </>}
    >
      <ErrorBox error={error} />
      {!q.account && <p className="text-sm text-slate-500">Zgjidh një llogari për të parë lëvizjet e saj.</p>}
      {r && (
        <div className="card p-0">
          <table className="table">
            <thead>
              <tr>
                <th className="w-24">Data</th><th className="w-14">Nr.</th><th className="w-24">Burimi</th><th>Përshkrimi</th>
                <th className="num w-28">Debi</th><th className="num w-28">Kredi</th><th className="num w-32">Saldo</th>
              </tr>
            </thead>
            <tbody>
              <tr className="text-slate-600">
                <td className="tabular-nums">{dmy(r.from)}</td><td colSpan={5}>Saldo fillestare</td><td className="num">{dk(r.opening)}</td>
              </tr>
              {r.lines.map((l, i) => (
                <tr key={i}>
                  <td className="tabular-nums">{dmy(l.date)}</td>
                  <td className="tabular-nums text-slate-500">{l.number}</td>
                  <td className="text-xs text-slate-500">{SOURCE[l.source] ?? l.source}</td>
                  <td>{l.description}{l.memo && <span className="text-xs text-slate-500"> · {l.memo}</span>}</td>
                  <td className="num">{Number(l.debit) ? eur(l.debit) : ''}</td>
                  <td className="num">{Number(l.credit) ? eur(l.credit) : ''}</td>
                  <td className="num">{dk(l.balance)}</td>
                </tr>
              ))}
              {r.lines.length === 0 && <tr><td colSpan={7} className="text-center text-slate-500">Nuk ka lëvizje në këtë periudhë.</td></tr>}
            </tbody>
            <tfoot>
              <tr className="font-semibold">
                <td colSpan={4} className="px-3 py-2">Qarkullimi · saldo përfundimtare</td>
                <td className="num px-3 py-2">{eur(r.totalDebit)}</td>
                <td className="num px-3 py-2">{eur(r.totalCredit)}</td>
                <td className="num px-3 py-2">{dk(r.closing)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </ReportShell>
  );
}

export default function LedgerPage() {
  return <Suspense><Ledger /></Suspense>;
}
