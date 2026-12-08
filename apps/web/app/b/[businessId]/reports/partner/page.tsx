'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { api, eur, type InvoiceKind, type Partner } from '@/lib/api';
import { dmy, today, yearStart, type PartnerStatement } from '@/lib/reports';
import { DateField, ErrorBox, ReportShell, useQueryParams } from '../shell';

const TYPE: Record<PartnerStatement['lines'][number]['type'], string> = {
  invoice: 'Faturë', opening: 'Faturë (fillestare)', cancellation: 'Anulim', payment: 'Pagesë',
};

function Statement() {
  const { businessId } = useParams<{ businessId: string }>();
  const [q, setQ] = useQueryParams({ partner: '', kind: '', from: yearStart(), to: today() });
  const [partners, setPartners] = useState<Partner[]>([]);
  const [r, setR] = useState<PartnerStatement>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    api<Partner[]>(`/businesses/${businessId}/partners`).then(setPartners, (e) => setError(e.message));
  }, [businessId]);
  const partner = partners.find((p) => p.id === q.partner);
  // Pa zgjedhje: klient, përveç kur partneri është vetëm furnitor
  const kind: InvoiceKind = q.kind === 'purchase' || q.kind === 'sales' ? q.kind : partner && !partner.isCustomer && partner.isSupplier ? 'purchase' : 'sales';

  useEffect(() => {
    setR(undefined);
    if (!q.partner) return;
    setError(undefined);
    api<PartnerStatement>(`/businesses/${businessId}/reports/partners/${q.partner}/statement?kind=${kind}&from=${q.from}&to=${q.to}`).then(setR, (e) => setError(e.message));
  }, [businessId, q.partner, kind, q.from, q.to]);

  const sales = kind === 'sales';
  const [chargeCol, settleCol] = sales ? ['Debi (fatura)', 'Kredi (pagesa)'] : ['Kredi (fatura)', 'Debi (pagesa)'];

  return (
    <ReportShell
      exportPath={q.partner ? `partners/${q.partner}/statement?kind=${kind}&from=${q.from}&to=${q.to}` : null}
      title={r ? `Kartela e ${sales ? 'klientit' : 'furnitorit'}: ${r.partner.name}` : 'Kartela e partnerit'}
      period={`Periudha ${dmy(q.from)} – ${dmy(q.to)}${r?.partner.nui ? ` · NUI ${r.partner.nui}` : ''}`}
      controls={<>
        <div className="w-64">
          <label className="label" htmlFor="partner">Partneri</label>
          <select id="partner" className="input" value={q.partner} onChange={(e) => setQ({ partner: e.target.value, kind: '' })}>
            <option value="">Zgjidh partnerin…</option>
            {partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="kind">Si</label>
          <select id="kind" className="input" value={kind} onChange={(e) => setQ({ kind: e.target.value })}>
            <option value="sales">Klient</option>
            <option value="purchase">Furnitor</option>
          </select>
        </div>
        <DateField id="from" label="Nga" value={q.from} onChange={(from) => setQ({ from })} />
        <DateField id="to" label="Deri" value={q.to} onChange={(to) => setQ({ to })} />
      </>}
    >
      <ErrorBox error={error} />
      {!q.partner && <p className="text-sm text-slate-500">Zgjidh një partner për të parë faturat dhe pagesat e tij.</p>}
      {r && (
        <>
          <div className="card p-0">
            <table className="table">
              <thead>
                <tr>
                  <th className="w-24">Data</th><th className="w-36">Dokumenti</th><th>Fatura</th><th>Referenca</th>
                  <th className="num w-32">{chargeCol}</th><th className="num w-32">{settleCol}</th><th className="num w-28">Saldo</th>
                </tr>
              </thead>
              <tbody>
                <tr className="text-slate-600">
                  <td className="tabular-nums">{dmy(r.from)}</td><td colSpan={5}>Saldo fillestare</td><td className="num">{eur(r.opening)}</td>
                </tr>
                {r.lines.map((l, i) => (
                  <tr key={i}>
                    <td className="tabular-nums">{dmy(l.date)}</td>
                    <td>{TYPE[l.type]}</td>
                    <td><Link className="tabular-nums text-blue-700 hover:underline" href={`/b/${businessId}/invoices/${l.invoiceId}`}>{l.number}</Link></td>
                    <td className="text-slate-600">{l.reference}</td>
                    <td className="num">{Number(l.charge) ? eur(l.charge) : ''}</td>
                    <td className="num">{Number(l.settle) ? eur(l.settle) : ''}</td>
                    <td className="num">{eur(l.balance)}</td>
                  </tr>
                ))}
                {r.lines.length === 0 && <tr><td colSpan={7} className="text-center text-slate-500">Nuk ka lëvizje në këtë periudhë.</td></tr>}
              </tbody>
              <tfoot>
                <tr className="font-semibold">
                  <td colSpan={4} className="px-3 py-2">Qarkullimi · saldo përfundimtare</td>
                  <td className="num px-3 py-2">{eur(r.totalCharge)}</td>
                  <td className="num px-3 py-2">{eur(r.totalSettle)}</td>
                  <td className="num px-3 py-2">{eur(r.closing)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="text-sm">
            {Number(r.closing) === 0 ? 'Nuk ka borxh të hapur.'
              : Number(r.closing) > 0
                ? <>{sales ? `${r.partner.name} na detyrohet` : `I detyrohemi ${r.partner.name}`} <b className="tabular-nums">{eur(r.closing)} €</b> më {dmy(r.to)}.</>
                : <>Parapagim / tepricë prej <b className="tabular-nums">{eur(-Number(r.closing))} €</b> më {dmy(r.to)}.</>}
          </p>
        </>
      )}
    </ReportShell>
  );
}

export default function PartnerStatementPage() {
  return <Suspense><Statement /></Suspense>;
}
