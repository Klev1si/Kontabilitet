'use client';

import Link from 'next/link';
import { useParams, usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, type Business } from '@/lib/api';
import { TopBar } from '@/components/top-bar';
import { BusinessCtx } from '@/components/business-context';

const NAV: { href: string; label: string; match?: string[] }[] = [
  { href: 'invoices', label: 'Faturat' },
  { href: 'payments', label: 'Pagesat' },
  { href: 'bank', label: 'Banka' },
  { href: 'payroll', label: 'Pagat' },
  { href: 'owner', label: 'Pronari' },
  { href: 'partners', label: 'Partnerët' },
  { href: 'stock', label: 'Stoku' },
  { href: 'journal', label: 'Regjistrimet' },
  { href: 'accounts', label: 'Plani kontabël' },
  { href: 'reports/income-statement', label: 'Raportet', match: ['reports', 'trial-balance'] },
  { href: 'vat', label: 'TVSH' },
  { href: 'periods', label: 'Mbyllja e muajit' },
  { href: 'fiscal', label: 'Fiskalizimi' },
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
      <div className="print:hidden">
        <TopBar>
          <span className="font-medium text-slate-800">{business?.name ?? '…'}</span>
          {NAV.map((n) => {
            const href = `/b/${businessId}/${n.href}`;
            const active = (n.match ?? [n.href]).some((m) => pathname.startsWith(`/b/${businessId}/${m}`));
            return (
              <Link key={n.href} href={href} className={active ? 'font-medium text-blue-700' : 'text-slate-600 hover:text-slate-900'}>
                {n.label}
              </Link>
            );
          })}
        </TopBar>
      </div>
      <main className="mx-auto max-w-6xl p-6 print:max-w-none print:p-0">
        {error ? <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p> : children}
      </main>
    </BusinessCtx.Provider>
  );
}
