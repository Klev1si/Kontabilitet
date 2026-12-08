'use client';

import { useParams, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { api, type Invoice } from '@/lib/api';
import { InvoiceForm } from '@/components/invoice-form';

function Edit() {
  const { businessId, invoiceId } = useParams<{ businessId: string; invoiceId: string }>();
  const issueError = useSearchParams().get('error');
  const [invoice, setInvoice] = useState<Invoice>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    api<Invoice>(`/businesses/${businessId}/invoices/${invoiceId}`).then(setInvoice, (e) => setError(e.message));
  }, [businessId, invoiceId]);

  if (error) return <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>;
  if (!invoice) return <p className="text-slate-500">Duke u ngarkuar…</p>;
  if (invoice.status !== 'draft') return <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-800">Vetëm draftet ndryshohen.</p>;
  return (
    <div className="space-y-4">
      {issueError && (
        <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">Drafti u ruajt, por nuk u lëshua: {issueError}</p>
      )}
      <InvoiceForm businessId={businessId} kind={invoice.kind} invoice={invoice} />
    </div>
  );
}

export default function EditInvoicePage() {
  return (
    <Suspense>
      <Edit />
    </Suspense>
  );
}
