'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, eur, STOCK_DOCUMENT_KIND, type StockDocumentSummary } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import { ReportTabs, STOCK_TABS } from '@/components/report-tabs';

export default function StockDocumentsPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const business = useBusiness();
  const canManage = business?.access?.permissions.includes('inventory.manage') ?? false;
  const [docs, setDocs] = useState<StockDocumentSummary[]>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    api<StockDocumentSummary[]>(`/businesses/${businessId}/stock/documents`).then(setDocs, (e) => setError(e.message));
  }, [businessId]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Dokumentet e stokut</h1>
        {canManage && <Link href={`/b/${businessId}/stock/documents/new`} className="btn">Dokument i ri</Link>}
      </div>
      <ReportTabs tabs={STOCK_TABS} />
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <p className="text-sm text-slate-600">
        Hyrjet dhe daljet nga faturat regjistrohen vetë. Këtu regjistrohen gjendja fillestare, rregullimet pas inventarizimit dhe transferimet mes magazinave.
      </p>
      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead>
            <tr>
              <th className="w-36">Numri</th><th className="w-28">Data</th><th className="w-48">Lloji</th><th>Magazina</th>
              <th className="num w-20">Artikuj</th><th className="num w-28">Vlera</th><th className="w-24">Statusi</th>
            </tr>
          </thead>
          <tbody>
            {docs?.map((d) => (
              <tr key={d.id} className={d.status === 'cancelled' ? 'text-slate-400' : ''}>
                <td><Link href={`/b/${businessId}/stock/documents/${d.id}`} className="text-blue-700 hover:underline">{d.number}</Link></td>
                <td className="tabular-nums">{d.date}</td>
                <td>{STOCK_DOCUMENT_KIND[d.kind]}</td>
                <td>{d.warehouseName}{d.toWarehouseName ? ` → ${d.toWarehouseName}` : ''}{d.notes && <span className="block text-xs text-slate-500">{d.notes}</span>}</td>
                <td className="num">{d.lineCount}</td>
                <td className="num">{eur(d.value)}</td>
                <td>{d.status === 'cancelled' ? 'Anuluar' : 'Regjistruar'}</td>
              </tr>
            ))}
            {docs?.length === 0 && <tr><td colSpan={7} className="text-center text-slate-500">Nuk ka ende dokumente stoku.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
