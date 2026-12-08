'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

type Login = { id: string; at: string; result: string; ip: string | null; userAgent: string | null; email: string; userName: string | null };

const RESULT: Record<string, { label: string; tone: string }> = {
  success: { label: 'Kyçje', tone: 'text-green-700' },
  two_factor_success: { label: 'Kyçje me kod', tone: 'text-green-700' },
  two_factor_required: { label: 'Fjalëkalimi i saktë, pret kodin', tone: 'text-slate-600' },
  bad_password: { label: 'Fjalëkalim i gabuar', tone: 'text-red-700' },
  two_factor_failed: { label: 'Kod i gabuar', tone: 'text-red-700' },
  unknown_user: { label: 'Email i panjohur', tone: 'text-red-700' },
};
const when = (iso: string) => new Intl.DateTimeFormat('sq-AL', { timeZone: 'Europe/Belgrade', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
/** "Mozilla/5.0 (...) Chrome/140" → "Chrome · Windows" */
function device(ua: string | null) {
  if (!ua) return '—';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : ua.split(/[ /]/)[0];
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} · ${os}` : browser;
}

/** Historiku i kyçjeve: i përdoruesit (pa firmId) ose i anëtarëve të zyrës (pronari/administratori). */
export function LoginHistory({ firm }: { firm?: { id: string; name: string } }) {
  const [rows, setRows] = useState<Login[]>();
  const [failedOnly, setFailedOnly] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    const path = firm ? `/auth/firms/${firm.id}/logins?limit=100${failedOnly ? '&failedOnly=1' : ''}` : '/auth/logins?limit=20';
    api<Login[]>(path).then(setRows, (e) => setError(e.message));
  }, [firm, failedOnly]);
  const failed = rows?.filter((r) => ['bad_password', 'two_factor_failed'].includes(r.result)).length ?? 0;

  return (
    <div className="card space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{firm ? `Kyçjet e anëtarëve · ${firm.name}` : 'Kyçjet e mia'}</h2>
        {firm && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={failedOnly} onChange={(e) => setFailedOnly(e.target.checked)} /> Vetëm të dështuarat
          </label>
        )}
      </div>
      {!firm && failed > 0 && (
        <p className="rounded-md bg-amber-50 p-2 text-sm text-amber-900">
          {failed} prova të dështuara me email-in tënd. Nëse nuk ishe ti, ndrysho fjalëkalimin dhe aktivizo verifikimin me dy hapa.
        </p>
      )}
      {error && <p className="text-sm text-red-700">{error}</p>}
      {rows && rows.length === 0 && <p className="text-sm text-slate-500">Asnjë kyçje e regjistruar.</p>}
      {rows && rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="table text-sm">
            <thead><tr><th>Koha</th>{firm && <th>Përdoruesi</th>}<th>Rezultati</th><th>IP</th><th>Pajisja</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap tabular-nums">{when(r.at)}</td>
                  {firm && <td>{r.userName ?? r.email}</td>}
                  <td className={RESULT[r.result]?.tone}>{RESULT[r.result]?.label ?? r.result}</td>
                  <td className="tabular-nums text-slate-600">{r.ip ?? '—'}</td>
                  <td className="text-slate-600" title={r.userAgent ?? ''}>{device(r.userAgent)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
