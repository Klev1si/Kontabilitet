'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { api, type Invoice } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import { FiscalReceipt } from '@/components/fiscal-receipt';

/**
 * Kuponi fiskal i një fature, gati për printim. Çdo printim regjistrohet:
 * i pari është origjinali, çdo printim tjetër del "KOPJE E KUPONIT" (kërkesë e ATK-së).
 */
export default function CouponPage() {
  const { businessId, invoiceId, couponId } = useParams<{ businessId: string; invoiceId: string; couponId: string }>();
  const business = useBusiness();
  const [inv, setInv] = useState<Invoice>();
  const [copy, setCopy] = useState(false);
  const [error, setError] = useState<string>();
  const printed = useRef(0);
  const viaButton = useRef(false);

  useEffect(() => {
    api<Invoice>(`/businesses/${businessId}/invoices/${invoiceId}`).then((i) => {
      setInv(i);
      const c = i.coupons.find((x) => x.id === couponId);
      printed.current = c?.printCount ?? 0;
      setCopy(printed.current > 0);
    }, (e) => setError(e.message));
  }, [businessId, invoiceId, couponId]);

  // Ctrl+P / printimi nga shfletuesi: regjistrohet edhe ky; shënimi i kopjes vendoset para printimit.
  useEffect(() => {
    function before() {
      if (viaButton.current) return;
      flushSync(() => setCopy(printed.current > 0));
      printed.current += 1;
      api(`/businesses/${businessId}/fiscal/coupons/${couponId}/prints`, { method: 'POST' }).catch((e) => setError(e.message));
    }
    function after() {
      viaButton.current = false;
      setCopy(printed.current > 0);
    }
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, [businessId, couponId]);

  async function print() {
    try {
      const r = await api<{ printNo: number; copy: boolean }>(`/businesses/${businessId}/fiscal/coupons/${couponId}/prints`, { method: 'POST' });
      printed.current = r.printNo;
      viaButton.current = true;
      flushSync(() => setCopy(r.copy));
      window.print();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (error) return <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>;
  if (!inv) return <p className="text-slate-500">Duke u ngarkuar…</p>;
  const coupon = inv.coupons.find((c) => c.id === couponId);
  if (!coupon) return <p className="text-slate-500">Kuponi nuk u gjet.</p>;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between print:hidden">
        <Link href={`/b/${businessId}/invoices/${invoiceId}`} className="text-sm text-blue-700 hover:underline">← Fatura {inv.number}</Link>
        <div className="flex items-center gap-3">
          <span className="text-sm text-slate-500">
            {printed.current === 0 ? 'Ende i paprintuar: printimi i parë është origjinali' : `Printuar ${printed.current} herë: printimi tjetër del kopje`}
          </span>
          <button className="btn" onClick={print}>{printed.current === 0 ? 'Printo' : 'Printo kopje'}</button>
        </div>
      </div>
      <div className="border border-slate-200 print:border-0">
        <FiscalReceipt coupon={coupon} invoice={inv} business={business} copy={copy} />
      </div>
    </div>
  );
}
