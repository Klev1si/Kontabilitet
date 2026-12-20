import { InvoiceForm } from '@/components/invoice-form';

export default async function NewInvoicePage({
  params, searchParams,
}: {
  params: Promise<{ businessId: string }>;
  searchParams: Promise<{ kind?: string; document?: string; supplier?: string }>;
}) {
  const { businessId } = await params;
  const { kind, document, supplier } = await searchParams;
  return <InvoiceForm businessId={businessId} kind={kind === 'purchase' ? 'purchase' : 'sales'} documentId={document} supplier={kind === 'purchase' ? supplier : undefined} />;
}
