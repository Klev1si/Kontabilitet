'use client';

import { useParams } from 'next/navigation';

/**
 * Shkarkimi i raportit si Excel ose PDF. `path` është raporti me parametrat e tij,
 * p.sh. "trial-balance?from=2026-01-01&to=2026-12-31"; null kur raporti ende s'ka të dhëna.
 */
export function ExportButtons({ path, className = '' }: { path: string | null; className?: string }) {
  const { businessId } = useParams<{ businessId: string }>();
  if (!path) return null;
  const url = (format: 'xlsx' | 'pdf') => `/api/businesses/${businessId}/exports/${path}${path.includes('?') ? '&' : '?'}format=${format}`;
  return (
    <div className={`flex gap-2 print:hidden ${className}`}>
      <a className="btn-secondary" href={url('xlsx')} download title="Shkarko si skedar Excel (.xlsx)">
        <svg viewBox="0 0 20 20" className="mr-1.5 h-4 w-4" aria-hidden><path d="M10 3v9m-3.5-3.5L10 12l3.5-3.5M4 15.5h12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
        Excel
      </a>
      <a className="btn-secondary" href={url('pdf')} download title="Shkarko si PDF">
        <svg viewBox="0 0 20 20" className="mr-1.5 h-4 w-4" aria-hidden><path d="M10 3v9m-3.5-3.5L10 12l3.5-3.5M4 15.5h12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
        PDF
      </a>
    </div>
  );
}
