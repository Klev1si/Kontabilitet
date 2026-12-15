'use client';

import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, eur } from '@/lib/api';
import { VAT_TABS, ReportTabs } from '@/components/report-tabs';

type Book = { byRate: { rate: string; net: string; vat: string }[]; net: string; vat: string };
type VatReport = {
  vatRegistered: boolean;
  sales: Book;
  purchases: Book;
  deductibleVat: string;
  vatPayable: string;
  vatRefundable: string;
};

const pad = (n: number) => String(n).padStart(2, '0');
function monthRange(d: Date) {
  const y = d.getFullYear();
  const m = d.getMonth() + 1;
  const last = new Date(y, m, 0).getDate();
  return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(last)}` };
}

export default function VatPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const initial = monthRange(new Date());
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [r, setR] = useState<VatReport>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    setError(undefined);
    api<VatReport>(`/businesses/${businessId}/reports/vat?from=${from}&to=${to}`).then(setR, (e) => setError(e.message));
  }, [businessId, from, to]);

  const bookTable = (title: string, b: Book) => (
    <div className="card p-0">
      <h2 className="border-b border-slate-200 px-4 py-3 font-semibold">{title}</h2>
      <table className="table">
        <thead><tr><th>Norma</th><th className="num">Baza (neto)</th><th className="num">TVSH</th></tr></thead>
        <tbody>
          {b.byRate.map((x) => (
            <tr key={x.rate}><td>{x.rate}%</td><td className="num">{eur(x.net)}</td><td className="num">{eur(x.vat)}</td></tr>
          ))}
          {b.byRate.length === 0 && <tr><td colSpan={3} className="text-center text-slate-500">Asnjë faturë e lëshuar.</td></tr>}
        </tbody>
        <tfoot>
          <tr className="font-semibold"><td className="px-3 py-2">Gjithsej</td><td className="num px-3 py-2">{eur(b.net)}</td><td className="num px-3 py-2">{eur(b.vat)}</td></tr>
        </tfoot>
      </table>
    </div>
  );

  return (
    <div className="space-y-6">
      <ReportTabs tabs={VAT_TABS} />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">TVSH</h1>
          <p className="text-sm text-slate-500">Libri i shitjeve dhe i blerjeve nga faturat e lëshuara. Faturat e anuluara nuk llogariten.</p>
        </div>
        <div className="flex gap-3">
          <div>
            <label className="label" htmlFor="from">Nga</label>
            <input className="input" id="from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="to">Deri</label>
            <input className="input" id="to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
        </div>
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {r && (
        <>
          <div className="grid gap-6 md:grid-cols-2">
            {bookTable('Shitjet (TVSH e llogaritur)', r.sales)}
            {bookTable('Blerjet (TVSH e zbritshme)', r.purchases)}
          </div>
          <div className="card grid gap-2 text-sm sm:max-w-md">
            <div className="flex justify-between"><span>TVSH nga shitjet</span><span className="tabular-nums">{eur(r.sales.vat)}</span></div>
            <div className="flex justify-between"><span>TVSH e zbritshme</span><span className="tabular-nums">− {eur(r.deductibleVat)}</span></div>
            {!r.vatRegistered && <p className="text-xs text-slate-500">Biznesi nuk është i regjistruar për TVSH, prandaj TVSH e blerjeve nuk zbritet.</p>}
            <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-semibold">
              {Number(r.vatRefundable) > 0
                ? (<><span>TVSH për t’u kthyer / bartur</span><span className="tabular-nums">{eur(r.vatRefundable)} €</span></>)
                : (<><span>TVSH për pagesë</span><span className="tabular-nums">{eur(r.vatPayable)} €</span></>)}
            </div>
            <p className="text-xs text-slate-500">Përmbledhje ndihmëse për deklaratën e TVSH-së në EDI; kontrolloje para dorëzimit.</p>
          </div>
        </>
      )}
    </div>
  );
}
