'use client';

import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, type Business } from '@/lib/api';
import { TopBar } from '@/components/top-bar';
import { BusinessCtx } from '@/components/business-context';
import { BusinessNav } from '@/components/business-nav';


export default function BusinessLayout({ children }: { children: React.ReactNode }) {
  const { businessId } = useParams<{ businessId: string }>();
  const [business, setBusiness] = useState<Business>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    api<Business>(`/businesses/${businessId}`).then(setBusiness, (e) => setError(e.message));
  }, [businessId]);

  return (
    <BusinessCtx.Provider value={business}>
      <TopBar title={business?.name ?? '…'}>
        <BusinessNav businessId={businessId} access={business?.access} />
      </TopBar>
      <main className="mx-auto max-w-6xl p-6 print:max-w-none print:p-0">
        {error ? <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p> : children}
      </main>
    </BusinessCtx.Provider>
  );
}
