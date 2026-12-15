import { redirect } from 'next/navigation';

export default async function ReportsIndex({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  redirect(`/b/${businessId}/reports/income-statement`);
}
