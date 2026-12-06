'use client';

import Link from 'next/link';
import { useParams, usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, type Business } from '@/lib/api';
import { TopBar } from '@/components/top-bar';
import { BusinessCtx } from '@/components/business-context';


const NAV = [
  { href: '', label: 'Paneli' },
  { href: 'sales', label: 'Shitjet' },
  { href: 'purchases', label: 'Blerjet' },
  { href: 'imports', label: 'Importi' },
  { href: 'inventory', label: 'Inventari' },
  { href: 'bank', label: 'Banka' },
  { href: 'cash', label: 'Arka' },
  { href: 'fiscal', label: 'Fiskalizimi' },
  { href: 'payroll', label: 'Pagat' },
  { href: 'partners', label: 'Partnerët' },
  { href: 'vat', label: 'TVSH' },
  { href: 'journal', label: 'Regjistrimet' },
  { href: 'accounts', label: 'Plani kontabël' },
  { href: 'opening', label: 'Gjendja fillestare' },
  { href: 'periods', label: 'Periudhat' },
  { href: 'reports', label: 'Raportet' },
];

export default function BusinessLayout({ children }: { children: React.ReactNode }) {
  const { businessId } = useParams<{ businessId: string }>();
  const pathname = usePathname();
  const [business, setBusiness] = useState<Business>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    api<Business>(`/businesses/${businessId}`).then(setBusiness, (e) => setError(e.message));
  }, [businessId]);

  return (
    <BusinessCtx.Provider value={business}>
      <TopBar>
        <span className="font-medium text-slate-800">{business?.name ?? '…'}</span>
        {NAV.map((n) => {
          const href = n.href ? `/b/${businessId}/${n.href}` : `/b/${businessId}`;
          const active = n.href ? pathname.startsWith(href) : pathname === href;
          const activeOr = active || (n.href === 'reports' && pathname.endsWith('/trial-balance'));
          return (
            <Link key={n.href} href={href} className={activeOr ? 'font-medium text-blue-700' : 'text-slate-600 hover:text-slate-900'}>
              {n.label}
            </Link>
          );
        })}
      </TopBar>
      <main className="mx-auto max-w-6xl p-6 print:max-w-none print:p-0">
        {error ? <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p> : children}
      </main>
    </BusinessCtx.Provider>
  );
}
