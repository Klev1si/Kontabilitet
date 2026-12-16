'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, type Invoice } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import { FiscalReceipt } from '@/components/fiscal-receipt';

/** Kuponi fiskal i një fature, gati për printim. */
export default function CouponPage() {
  const { businessId, invoiceId, couponId } = useParams<{ businessId: string; invoiceId: string; couponId: string }>();
  const business = useBusiness();
  const [inv, setInv] = useState<Invoice>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    api<Invoice>(`/businesses/${businessId}/invoices/${invoiceId}`).then(setInv, (e) => setError(e.message));
  }, [businessId, invoiceId]);

  if (error) return <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>;
  if (!inv) return <p className="text-slate-500">Duke u ngarkuar…</p>;
  const coupon = inv.coupons.find((c) => c.id === couponId);
  if (!coupon) return <p className="text-slate-500">Kuponi nuk u gjet.</p>;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between print:hidden">
        <Link href={`/b/${businessId}/invoices/${invoiceId}`} className="text-sm text-blue-700 hover:underline">← Fatura {inv.number}</Link>
        <button className="btn" onClick={() => window.print()}>Printo</button>
      </div>
      <div className="border border-slate-200 print:border-0">
        <FiscalReceipt coupon={coupon} invoice={inv} business={business} />
      </div>
    </div>
  );
}
