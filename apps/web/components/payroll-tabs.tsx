'use client';

import Link from 'next/link';
import { useParams, usePathname } from 'next/navigation';

const TABS = [
  { href: 'payroll', label: 'Listat mujore', exact: true },
  { href: 'payroll/employees', label: 'Punonjësit' },
  { href: 'payroll/book', label: 'Libri i pagave' },
];

export function PayrollTabs() {
  const { businessId } = useParams<{ businessId: string }>();
  const pathname = usePathname();
  return (
    <div className="flex gap-1 rounded-lg border border-slate-200 bg-white p-1">
      {TABS.map((t) => {
        const href = `/b/${businessId}/${t.href}`;
        const active = t.exact ? pathname === href || pathname.startsWith(`${href}/runs`) : pathname.startsWith(href);
        return (
          <Link key={t.href} href={href} className={`rounded-md px-3 py-1.5 text-sm ${active ? 'bg-blue-700 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
            {t.label}
          </Link>
        );
      })}
    </div>
  );
}

export function StatusBadge({ status }: { status: 'draft' | 'posted' | 'cancelled' }) {
  const s = { draft: ['bg-amber-100 text-amber-800', 'Draft'], posted: ['bg-green-100 text-green-800', 'Postuar'], cancelled: ['bg-slate-200 text-slate-600 line-through', 'Anuluar'] }[status];
  return <span className={`rounded px-2 py-0.5 text-xs ${s[0]}`}>{s[1]}</span>;
}
