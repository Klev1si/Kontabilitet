'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, eur } from '@/lib/api';
import { useCan } from '@/components/business-context';
import { fmtDate } from '@/lib/dashboard';
import { pctLabel, type ProjectRow } from '@/lib/projects';
import { ProjectForm } from './project-form';

/** Projektet / qendrat e kostos me fitimin e secilit. */
export default function ProjectsPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const router = useRouter();
  const can = useCan();
  const [rows, setRows] = useState<ProjectRow[]>();
  const [error, setError] = useState<string>();
  const [creating, setCreating] = useState(false);
  const [showClosed, setShowClosed] = useState(false);

  useEffect(() => {
    api<ProjectRow[]>(`/businesses/${businessId}/projects`).then(setRows, (e) => setError(e.message));
  }, [businessId]);

  const list = rows?.filter((r) => showClosed || r.status === 'active') ?? [];
  const closed = rows?.filter((r) => r.status === 'closed').length ?? 0;
  const figures = rows?.some((r) => r.figures);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold">Projektet</h1>
        <p className="text-sm text-slate-600">
          Kantieret, kontratat ose qendrat e kostos. Zgjidh projektin në rreshtat e faturave, në daljet e materialit dhe në regjistrimet me dorë: fitimi i secilit projekti del vetvetiu.
        </p>
      </div>
      {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
      {creating ? (
        <ProjectForm businessId={businessId} onCancel={() => setCreating(false)} onSaved={(p) => router.push(`/b/${businessId}/projects/${p.id}`)} />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {can('projects.manage') ? <button className="btn" onClick={() => setCreating(true)}>Projekt i ri</button> : <span />}
          {closed > 0 && (
            <label className="flex items-center gap-2 text-sm text-slate-600">
              <input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> Shfaq edhe të mbyllurit ({closed})
            </label>
          )}
        </div>
      )}
      {!rows ? <p className="text-sm text-slate-500">Duke ngarkuar…</p> : (
        <div className="card overflow-x-auto p-0">
          <table className="table min-w-[860px]">
            <thead>
              <tr>
                <th className="w-24">Kodi</th><th>Projekti</th><th className="w-48">Investitori</th><th className="w-28">Periudha</th>
                {figures && <><th className="w-28 num">Të hyrat</th><th className="w-28 num">Kostot</th><th className="w-28 num">Rezultati</th><th className="w-24 num">Faturuar</th><th className="w-24 num">Buxheti</th></>}
              </tr>
            </thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.id} className={r.status === 'closed' ? 'text-slate-400' : ''}>
                  <td><Link className="text-blue-700 hover:underline" href={`/b/${businessId}/projects/${r.id}`}>{r.code}</Link></td>
                  <td>{r.name}{r.status === 'closed' && <span className="ml-2 rounded bg-slate-200 px-1.5 text-xs text-slate-600">I mbyllur</span>}</td>
                  <td className="text-slate-600">{r.partnerName ?? '—'}</td>
                  <td className="whitespace-nowrap text-slate-600">{r.startDate ? fmtDate(r.startDate) : '—'}</td>
                  {r.figures && <>
                    <td className="num">{eur(r.figures.revenue)}</td>
                    <td className="num">{eur(r.figures.costs)}</td>
                    <td className={`num font-medium ${Number(r.figures.result) < 0 ? 'text-red-700' : ''}`}>{eur(r.figures.result)}</td>
                    <td className="num text-slate-600">{pctLabel(r.figures.billedPct)}</td>
                    <td className={`num ${(r.figures.budgetPct ?? 0) > 100 ? 'font-medium text-red-700' : 'text-slate-600'}`}>{pctLabel(r.figures.budgetPct)}</td>
                  </>}
                </tr>
              ))}
              {list.length === 0 && (
                <tr><td colSpan={9} className="text-slate-500">
                  Nuk ka projekte ende. Krijo një projekt për çdo kantier ose kontratë, që të shohësh sa fiton nga secili.
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
