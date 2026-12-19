'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useCan } from '@/components/business-context';
import { api, eur } from '@/lib/api';

type Payment = {
  id: string; date: string; amount: string; cashId: string | null;
  invoiceId: string; number: string; kind: 'sales' | 'purchase'; partner: string;
};

export default function PaymentsPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const root = '/b/' + businessId;
  const can = useCan();
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Payment[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setRows(undefined);
    setError('');
    api<Payment[]>('/businesses/' + businessId + '/payments?page=' + page)
      .then(data => { if (active) setRows(data); }, e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [businessId, page]);

  return <section className="space-y-4">
    <div className="flex flex-wrap items-center gap-3">
      <h1 className="mr-auto text-2xl font-semibold">Pagesat e faturave</h1>
      {can('bank.read') && <Link className="btn-secondary" href={root + '/bank'}>Banka</Link>}
      {can('cash.read') && <Link className="btn" href={root + '/cash'}>Arka</Link>}
    </div>
    <p className="text-sm text-slate-600">Çdo rresht tregon shumën e një pagese të lidhur me një faturë. Regjistro pagesat te Banka ose Arka.</p>
    {error ? <p role="alert">{error}</p> : !rows ? <p>Duke ngarkuar…</p> : !rows.length ? <p>Nuk ka pagesa në këtë faqe.</p> :
      <div className="card overflow-x-auto"><table className="w-full text-left text-sm">
        <thead><tr><th>Data</th><th>Partneri</th><th>Fatura</th><th>Burimi</th><th>Lloji</th><th className="text-right">Shuma (€)</th></tr></thead>
        <tbody>{rows.slice(0, 50).map(r => <tr key={r.id} className="border-t">
          <td className="py-3">{r.date}</td><td>{r.partner}</td>
          <td><Link className="text-blue-700 underline" href={root + '/invoices/' + r.invoiceId}>{r.number}</Link></td>
          <td>{r.cashId ? 'Arka' : 'Banka'}</td><td>{r.kind === 'sales' ? 'Arkëtim' : 'Pagesë'}</td>
          <td className="text-right tabular-nums">{eur(r.amount)}</td>
        </tr>)}</tbody>
      </table></div>}
    <div className="flex items-center gap-3">
      <button className="btn-secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Prapa</button>
      <span>Faqja {page}</span>
      <button className="btn-secondary" disabled={!rows || rows.length <= 50} onClick={() => setPage(page + 1)}>Para</button>
    </div>
  </section>;
}
