'use client';

import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { InvoiceForm } from '@/components/invoice-form';

export default function NewInvoicePage() {
  return (
    <Suspense>
      <NewInvoice />
    </Suspense>
  );
}

function NewInvoice() {
  const { businessId } = useParams<{ businessId: string }>();
  const kind = useSearchParams().get('kind') === 'purchase' ? 'purchase' : 'sale';
  const router = useRouter();
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{kind === 'sale' ? 'Faturë e re shitjeje' : 'Faturë e re blerjeje'}</h1>
      <InvoiceForm businessId={businessId} kind={kind} onSaved={(inv) => router.replace(`/b/${businessId}/invoices/${inv.id}`)} />
    </div>
  );
}
