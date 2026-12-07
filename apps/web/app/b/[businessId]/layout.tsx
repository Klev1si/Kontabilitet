'use client';

import Link from 'next/link';
import { useParams, usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, type Business } from '@/lib/api';
import { TopBar } from '@/components/top-bar';
import { BusinessCtx } from '@/components/business-context';
import { BusinessNav } from '@/components/business-nav';
import { hasAccess, routePermission } from '@/lib/access';


export default function BusinessLayout({ children }: { children: React.ReactNode }) {
  const { businessId } = useParams<{ businessId: string }>();
  const [business, setBusiness] = useState<Business>();
  const [error, setError] = useState<string>();
  const pathname = usePathname();
  const rest = pathname.split('/').slice(3).join('/');
  const denied = business?.access && !hasAccess(business.access, routePermission(rest));

  useEffect(() => {
    const load = () => api<Business>(`/businesses/${businessId}`).then(setBusiness, (e) => setError(e.message));
    load();
    // Faqja "Të dhënat" njofton pas ruajtjes: emri në krye dhe statusi i TVSH-së rifreskohen
    window.addEventListener('kontabilist:business-updated', load);
    return () => window.removeEventListener('kontabilist:business-updated', load);
  }, [businessId]);

  return (
    <BusinessCtx.Provider value={business}>
      <TopBar title={business?.name ?? '…'}>
        <BusinessNav businessId={businessId} access={business?.access} />
      </TopBar>
      <main className="mx-auto max-w-6xl p-6 print:max-w-none print:p-0">
        {error ? (
          <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>
        ) : !business ? (
          <p className="text-slate-500">Duke u ngarkuar…</p>
        ) : denied ? (
          <div className="card max-w-xl space-y-2">
            <h1 className="text-lg font-semibold">Nuk keni qasje në këtë faqe</h1>
            <p className="text-sm text-slate-600">Roli juaj në {business.name} nuk e lejon. Nëse ju duhet, kërkojini zyrës së kontabilitetit t’jua ndryshojë rolin.</p>
            <Link href={`/b/${businessId}`} className="inline-block text-sm text-blue-700 hover:underline">← Te paneli</Link>
          </div>
        ) : (
          children
        )}
      </main>
    </BusinessCtx.Provider>
  );
}
