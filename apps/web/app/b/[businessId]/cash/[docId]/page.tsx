'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, eur, CASH_KIND, type CashDoc } from '@/lib/api';
import { useBusiness } from '@/components/business-context';

/** Shuma me fjalë nuk shtohet: formati i saj ndryshon sipas praktikës; mandati ka shumën me shifra dhe nënshkrimet. */
export default function CashDocPage() {
  const { businessId, docId } = useParams<{ businessId: string; docId: string }>();
  const business = useBusiness();
  const [doc, setDoc] = useState<CashDoc>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    api<CashDoc>(`/businesses/${businessId}/cash/documents/${docId}`).then(setDoc, (e) => setError(e.message));
  }, [businessId, docId]);

  if (error) return <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>;
  if (!doc) return null;
  const receipt = doc.kind === 'receipt';

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between print:hidden">
        <Link className="text-sm text-slate-600 hover:underline" href={`/b/${businessId}/cash`}>← Arka</Link>
        <button className="btn-secondary" onClick={() => window.print()}>Printo / PDF</button>
      </div>

      <article className="card mx-auto max-w-3xl space-y-6 p-8 print:border-0 print:p-0 print:shadow-none">
        <header className="flex items-start justify-between gap-6">
          <div>
            <p className="font-semibold">{business?.name}</p>
            {business?.nui && <p className="text-sm">NUI: {business.nui}</p>}
            {business?.address && <p className="text-sm">{business.address}</p>}
          </div>
          <div className="text-right">
            <h1 className="text-xl font-semibold">{CASH_KIND[doc.kind]}</h1>
            <p className="text-lg tabular-nums">Nr. {doc.number}</p>
            <p className="text-sm text-slate-600">Data: <span className="tabular-nums">{doc.date}</span> · {doc.register.name}</p>
            {doc.status === 'cancelled' && (
              <p className="mt-1 inline-block rounded bg-red-100 px-2 py-0.5 text-sm font-medium text-red-800">ANULUAR {doc.cancelledAt?.slice(0, 10)}</p>
            )}
          </div>
        </header>

        <dl className="grid grid-cols-[10rem_1fr] gap-x-4 gap-y-2 text-sm">
          <dt className="text-slate-500">{receipt ? 'Arkëtuar nga' : 'Paguar për'}</dt>
          <dd>{[doc.partner?.name, doc.person].filter(Boolean).join(' · ') || '—'}{doc.partner?.nui && <span className="text-slate-500"> · NUI {doc.partner.nui}</span>}</dd>
          <dt className="text-slate-500">Për</dt>
          <dd>{doc.description}</dd>
          {doc.payments.length > 0 && <>
            <dt className="text-slate-500">Faturat</dt>
            <dd>{doc.payments.map((p) => `${p.number} (${eur(p.amount)} €)`).join(', ')}</dd>
          </>}
        </dl>

        <p className="rounded-md border-2 border-slate-800 p-4 text-center text-2xl font-semibold tabular-nums">{eur(doc.amount)} €</p>

        <table className="table text-sm">
          <thead><tr><th>Llogaria</th><th className="num">Debi</th><th className="num">Kredi</th></tr></thead>
          <tbody>
            {doc.lines.map((l, i) => (
              <tr key={i}>
                <td>{l.accountCode} · {l.accountName}{l.memo && <span className="text-xs text-slate-500"> · {l.memo}</span>}</td>
                <td className="num">{Number(l.debit) ? eur(l.debit) : ''}</td>
                <td className="num">{Number(l.credit) ? eur(l.credit) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-xs text-slate-500">Regjistrimi kontabël nr. {doc.entryNumber}</p>

        <footer className="grid grid-cols-2 gap-16 pt-12 text-sm">
          <div className="border-t border-slate-400 pt-1 text-center">{receipt ? 'Dorëzoi' : 'Mori'}</div>
          <div className="border-t border-slate-400 pt-1 text-center">Arkëtari</div>
        </footer>
      </article>
    </div>
  );
}
