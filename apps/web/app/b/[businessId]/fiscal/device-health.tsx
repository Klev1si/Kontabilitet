'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useCan } from '@/components/business-context';
import { AuthorityExport } from './authority-export';
import { ENV_LABEL, STATUS_LABEL, kosovoTime, kosovoToday, type FiscalDevice, type FiscalStatus } from '@/lib/fiscal';

type Health = { deviceId: string; pending: number; rejected: number; lastSent: string | null };
type Attempt = { id: string; couponNo: string; attempt: string; startedAt: string; finishedAt: string | null;
  outcome: FiscalStatus | 'unknown'; http: string | null; transactionNo: string | null; scheduled: string };

function History({ path, device }: { path: string; device: FiscalDevice }) {
  const [date, setDate] = useState(kosovoToday);
  const [rows, setRows] = useState<Attempt[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    if (date) api<Attempt[]>(`${path}/${device.id}/attempts?date=${date}`, { cache: 'no-store' })
      .then(data => { if (active) setRows(data); }, e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [path, device.id, date]);

  function download() {
    const { id, name, environment, branchId, posId } = device;
    const file = JSON.stringify({ date, timeZone: 'Europe/Belgrade', id, name, environment, branchId, posId, attempts: rows }, null, 2);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([file], { type: 'application/json' }));
    link.download = `${environment}-${branchId}-${posId}-${date}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  return <div className="space-y-3 border-t pt-3">
    <h3 className="font-medium">Tentativat e dërgimit · {device.name} · {ENV_LABEL[device.environment]}</h3>
    <div className="flex flex-wrap items-end gap-3">
      <label className="text-sm">Data e tentativës
        <input className="input mt-1" type="date" value={date} max={kosovoToday()}
          onChange={e => { setRows(undefined); setError(''); setDate(e.target.value); }} />
      </label>
      <button className="btn-secondary" disabled={!rows?.length} onClick={download}>Shkarko JSON</button>
    </div>
    {error ? <p role="alert">{error}</p> : date && !rows ? <p>Duke lexuar historikun…</p> : null}
    {rows?.length === 0 && <p>Nuk ka tentativa të regjistruara për këtë datë.</p>}
    {!!rows?.length && <>
      <p className="text-sm">{rows.length} tentativa. Kur mungon rezultati, verifiko kuponin para ridërgimit.</p>
      <div className="max-h-80 overflow-auto"><table className="table">
        <thead><tr><th>Kuponi</th><th>Prova</th><th>Fillimi</th><th>Rezultati</th><th>HTTP</th><th>Transaksioni</th></tr></thead>
        <tbody>{rows.map(r => <tr key={r.id}>
          <td>{r.couponNo}</td><td>{r.attempt}{r.scheduled === 'true' && ' · automatik'}</td><td>{kosovoTime(r.startedAt)}</td>
          <td>{r.outcome === 'unknown' ? 'Pa rezultat të konfirmuar' : STATUS_LABEL[r.outcome]}</td>
          <td>{r.http ?? '—'}</td><td>{r.transactionNo ?? '—'}</td>
        </tr>)}</tbody>
      </table></div>
    </>}
  </div>;
}

export function DeviceHealth({ businessId, devices, refresh }: {
  businessId: string; devices: FiscalDevice[]; refresh: () => Promise<void>;
}) {
  const can = useCan();
  const path = `/businesses/${businessId}/fiscal/devices`;
  const [rows, setRows] = useState<Health[]>();
  const [error, setError] = useState('');
  const [selected, setSelected] = useState('');
  const device = devices.find(d => d.id === selected);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setRows(undefined);
    setError('');
    api<Health[]>(path + '/health', { cache: 'no-store' }).then(data => {
      if (active) setRows(data);
    }, e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [path, devices]);
  if (!devices.length) return null;
  return <section className="card space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-semibold">Gjendja e pajisjeve</h2>
      <button className="btn-secondary" onClick={() => refresh().then(() => setRevision(v => v + 1), e => setError(e.message))}>Rifresko gjendjen</button>
    </div>
    {error && <p role="alert">{error}</p>}
    <div className="grid gap-3 md:grid-cols-2">{devices.map(d => {
      const h = rows?.find(row => row.deviceId === d.id);
      const c = d.certificate;
      return <div className="min-w-0 space-y-2 rounded-lg border p-3 text-sm" key={d.id}>
        <h3 className="font-semibold">{d.name} · {ENV_LABEL[d.environment]}{!d.active && ' · Joaktive'}</h3>
        <p>Dega {d.branchId} · POS {d.posId}</p>
        <p className={c?.blocked ? 'font-semibold text-red-700' : c?.status === 'expiring' ? 'font-semibold text-amber-700' : ''}>
          {c?.label ?? 'Gjendja e certifikatës nuk dihet'}{c?.expiresAt && ` · Skadon më ${kosovoTime(c.expiresAt)}`}
        </p>
        {c?.blocked && <p>Lëshimi dhe dërgimi janë bllokuar. Kuponët në pritje ruhen.</p>}
        {rows && <>
          <p>Në pritje {h?.pending ?? 0} · Të refuzuar {h?.rejected ?? 0}</p>
          <p>{d.environment === 'simulation' ? 'Simulimi i fundit' : 'Dërgimi i fundit me sukses'} · {h?.lastSent ? kosovoTime(h.lastSent) : '—'}</p>
        </>}
        {can('audit.read') && <button className="btn-secondary" aria-expanded={d.id === selected}
          onClick={() => setSelected(d.id === selected ? '' : d.id)}>Historiku i dërgimeve</button>}
      </div>;
    })}</div>
    {device && can('audit.read') && <History key={device.id + revision} path={path} device={device} />}
    {device && can('audit.read') && can('fiscal.manage') && <AuthorityExport key={device.id} businessId={businessId} device={device} />}
  </section>;
}
