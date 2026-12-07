import { InvoiceForm } from '@/components/invoice-form';

export default async function NewInvoicePage({
  params, searchParams,
}: {
  params: Promise<{ businessId: string }>;
  searchParams: Promise<{ kind?: string; document?: string }>;
}) {
  const { businessId } = await params;
  const { kind, document } = await searchParams;
  return <InvoiceForm businessId={businessId} kind={kind === 'purchase' ? 'purchase' : 'sales'} documentId={document} />;
}
