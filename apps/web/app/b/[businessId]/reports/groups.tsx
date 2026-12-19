'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { eur } from '@/lib/api';
import type { ReportGroup } from '@/lib/reports';

/** Rreshtat e një grupi; kodi i llogarisë hap kartelën e saj për periudhën. */
export function GroupRows({ group, from, to, compare }: { group: ReportGroup; from: string; to: string; compare?: boolean }) {
  const { businessId } = useParams<{ businessId: string }>();
  const cols = compare ? 3 : 2;
  return (
    <>
      <tr><td colSpan={cols} className="bg-slate-50 font-medium">{group.label}</td></tr>
      {group.lines.map((l, i) => (
        <tr key={l.accountId ?? i}>
          <td className="pl-6">
            {l.accountId
              ? <Link className="hover:underline" href={`/b/${businessId}/reports/ledger?account=${l.accountId}&from=${from}&to=${to}`}><span className="tabular-nums text-slate-500">{l.code}</span> {l.name}</Link>
              : <span className="italic">{l.name}</span>}
          </td>
          <td className="num">{eur(l.amount)}</td>
          {compare && <td className="num text-slate-500">{eur(l.previous ?? 0)}</td>}
        </tr>
      ))}
      {group.lines.length === 0 && <tr><td colSpan={cols} className="pl-6 text-slate-400">—</td></tr>}
      <tr className="font-medium">
        <td className="pl-6">Gjithsej {group.label.toLowerCase()}</td>
        <td className="num">{eur(group.total)}</td>
        {compare && <td className="num text-slate-500">{eur(group.previous ?? 0)}</td>}
      </tr>
    </>
  );
}
