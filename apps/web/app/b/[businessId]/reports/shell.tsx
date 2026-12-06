'use client';

import Link from 'next/link';
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback } from 'react';
import { useBusiness } from '@/components/business-context';
import { ExportButtons } from '@/components/export-buttons';

/** Kokë e përbashkët e raporteve: titulli, biznesi dhe periudha (edhe në printim), filtrat, shkarkimi Excel/PDF dhe printimi. */
export function ReportShell({ title, period, controls, exportPath, children }: {
  title: string; period?: string; controls?: React.ReactNode; /** raporti për Excel/PDF, p.sh. "aging?kind=sales&date=…" */ exportPath?: string | null; children: React.ReactNode;
}) {
  const { businessId } = useParams<{ businessId: string }>();
  const business = useBusiness();
  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between print:hidden">
        <Link className="text-sm text-slate-600 hover:underline" href={`/b/${businessId}/reports`}>← Raportet</Link>
        <div className="flex gap-2">
          <ExportButtons path={exportPath ?? null} />
          <button className="btn-secondary" onClick={() => window.print()}>Printo</button>
        </div>
      </div>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="hidden text-sm print:block">{business?.name}{business?.nui && ` · NUI ${business.nui}`}</p>
          <h1 className="text-2xl font-semibold">{title}</h1>
          {period && <p className="text-sm text-slate-600">{period}</p>}
        </div>
        {controls && <div className="flex flex-wrap items-end gap-3 print:hidden">{controls}</div>}
      </header>
      {children}
    </div>
  );
}

/** Filtrat ruhen në URL, që raporti të hapet sërish njësoj (lidhje, rifreskim, kthim prapa). */
export function useQueryParams<T extends Record<string, string>>(defaults: T): [T, (patch: Partial<T>) => void] {
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const values = Object.fromEntries(Object.entries(defaults).map(([k, v]) => [k, sp.get(k) ?? v])) as T;
  const set = useCallback((patch: Partial<T>) => {
    const next = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v as string);
      else next.delete(k);
    }
    router.replace(`${pathname}?${next}`, { scroll: false });
  }, [sp, router, pathname]);
  return [values, set];
}

export function DateField({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <label className="label" htmlFor={id}>{label}</label>
      <input id={id} type="date" className="input" value={value} onChange={(e) => e.target.value && onChange(e.target.value)} />
    </div>
  );
}

export function ErrorBox({ error }: { error?: string }) {
  return error ? <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p> : null;
}
