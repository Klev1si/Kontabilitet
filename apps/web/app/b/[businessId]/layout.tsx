'use client';

import Link from 'next/link';
import { useParams, usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, type Business } from '@/lib/api';
import { TopBar } from '@/components/top-bar';
import { BusinessCtx } from '@/components/business-context';
import { BusinessNav } from '@/components/business-nav';
import { hasAccess, isPosOnly, routePermission } from '@/lib/access';


export default function BusinessLayout({ children }: { children: React.ReactNode }) {
  const { businessId } = useParams<{ businessId: string }>();
  const [business, setBusiness] = useState<Business>();
  const [error, setError] = useState<string>();
  const pathname = usePathname();
  const rest = pathname.split('/').slice(3).join('/');
  const posOnly = !!business?.access && isPosOnly(business.access);
  // Arkëtari/mbikëqyrësi i arkave nuk ka panel: hyn direkt te arka fiskale
  const destination=business?.access?.role==='sales_agent'?'/crm':business?.access?.role==='branch_manager'?'/branches':business?.access?.role==='employee'?'/hr':business?.access?.role==='supply_requester'?'/procurement':'/fiscal';
  const toPos = posOnly && rest === '';
  const denied = business?.access && (toPos || !hasAccess(business.access, routePermission(rest)));
  const router = useRouter();
  useEffect(() => { if (toPos) router.replace(`/b/${businessId}${destination}`); }, [toPos, businessId, router, destination]);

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
      <main className="mx-auto max-w-6xl px-3 py-4 sm:p-6 print:max-w-none print:p-0">
        {error ? (
          <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>
        ) : !business ? (
          <p className="text-slate-500">Duke u ngarkuar…</p>
        ) : toPos ? (
          <p className="text-slate-500">Duke hapur arkën…</p>
        ) : denied ? (
          <div className="card max-w-xl space-y-2">
            <h1 className="text-lg font-semibold">Nuk keni qasje në këtë faqe</h1>
            <p className="text-sm text-slate-600">Roli juaj në {business.name} nuk e lejon. Nëse ju duhet, kërkojini zyrës së kontabilitetit t’jua ndryshojë rolin.</p>
            <Link href={`/b/${businessId}${posOnly ? destination : ''}`} className="inline-block text-sm text-blue-700 hover:underline">{destination==='/crm'?'← Te detyrat':destination==='/branches'?'← Te dega':destination==='/hr'?'← Portali im':destination==='/procurement'?'← Te furnizimi':posOnly ? '← Te arka' : '← Te paneli'}</Link>
          </div>
        ) : (
          children
        )}
      </main>
    </BusinessCtx.Provider>
  );
}
