'use client';

import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { InvoiceForm } from '@/components/invoice-form';
import { api, type Invoice } from '@/lib/api';

export default function NewInvoicePage() {
  return (
    <Suspense>
      <NewInvoice />
    </Suspense>
  );
}

function NewInvoice() {
  const { businessId } = useParams<{ businessId: string }>();
  const search = useSearchParams();
  const creditForId = search.get('creditFor');
  const [creditFor, setCreditFor] = useState<Invoice>();
  const [error, setError] = useState<string>();
  const router = useRouter();

  useEffect(() => {
    if (creditForId) api<Invoice>(`/businesses/${businessId}/invoices/${creditForId}`).then(setCreditFor, (e) => setError(e.message));
  }, [businessId, creditForId]);

  if (error) return <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>;
  if (creditForId && !creditFor) return <p className="text-slate-500">Duke u ngarkuar…</p>;

  const kind = creditFor?.kind ?? (search.get('kind') === 'purchase' ? 'purchase' : 'sale');
  const title = creditFor
    ? `Faturë kreditore për ${creditFor.number}`
    : kind === 'sale' ? 'Faturë e re shitjeje' : 'Faturë e re blerjeje';
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{title}</h1>
      <InvoiceForm businessId={businessId} kind={kind} creditFor={creditFor} onSaved={(inv) => router.replace(`/b/${businessId}/invoices/${inv.id}`)} />
    </div>
  );
}
