'use client';

import Link from 'next/link';
import { useParams, usePathname } from 'next/navigation';

/** Nën-menyja e raporteve: raportet financiare dhe librat e TVSH-së. */
export function ReportTabs({ tabs }: { tabs: { href: string; label: string }[] }) {
  const { businessId } = useParams<{ businessId: string }>();
  const pathname = usePathname();
  return (
    <div className="flex flex-wrap gap-1 border-b border-slate-200 print:hidden">
      {tabs.map((t) => {
        const href = `/b/${businessId}/${t.href}`;
        const active = pathname === href;
        return (
          <Link
            key={t.href}
            href={href}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${active ? 'border-blue-700 font-medium text-blue-700' : 'border-transparent text-slate-600 hover:text-slate-900'}`}
          >
            {t.label}
          </Link>
        );
      })}
    </div>
  );
}

export const FINANCIAL_TABS = [
  { href: 'reports/income-statement', label: 'Pasqyra e të ardhurave' },
  { href: 'reports/balance-sheet', label: 'Bilanci' },
  { href: 'trial-balance', label: 'Bilanci provues' },
];

export const VAT_TABS = [
  { href: 'vat', label: 'Përmbledhja' },
  { href: 'vat/sales-book', label: 'Libri i shitjeve' },
  { href: 'vat/purchase-book', label: 'Libri i blerjeve' },
];

export const STOCK_TABS = [
  { href: 'stock', label: 'Gjendja e magazinës' },
  { href: 'stock/items', label: 'Artikujt' },
  { href: 'stock/documents', label: 'Dokumentet e stokut' },
  { href: 'stock/warehouses', label: 'Magazinat' },
];
