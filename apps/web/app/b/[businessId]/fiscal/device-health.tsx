'use client';

import type { PosLanguage } from './language';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useCan } from '@/components/business-context';
import { AuthorityExport } from './authority-export';
import { kosovoTime, kosovoToday, type FiscalDevice, type FiscalStatus } from '@/lib/fiscal';

const certificatesSr = new Map([
  ['simulation', 'Simulacija bez sertifikata'],
  ['missing', 'Nedostaje sertifikat POS-a'],
  ['invalid', 'Sertifikat ili ključ POS-a nije moguće pročitati'],
  ['mismatch', 'Sertifikat ne odgovara ključu POS-a'],
  ['future', 'Sertifikat POS-a još nije stupio na snagu'],
  ['expired', 'Sertifikat POS-a je istekao'],
  ['expiring', 'Sertifikat POS-a ističe u narednih 30 dana'],
  ['valid', 'Rok važenja i ključ su ispravni'],
]);

type Health = { deviceId: string; pending: number; rejected: number; lastSent: string | null };
type Attempt = { id: string; couponNo: string; attempt: string; startedAt: string; finishedAt: string | null;
  outcome: FiscalStatus | 'unknown'; http: string | null; transactionNo: string | null; scheduled: string };

function History({ language, path, device }: { language: PosLanguage; path: string; device: FiscalDevice }) {
  const { t, environments, statuses } = language;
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
    <h3 className="font-medium">{t('Tentativat e dërgimit', 'Pokušaji slanja')} · {device.name} · {environments[device.environment]}</h3>
    <div className="flex flex-wrap items-end gap-3">
      <label className="text-sm">{t('Data e tentativës', 'Datum pokušaja')}
        <input className="input mt-1" type="date" value={date} max={kosovoToday()}
          onChange={e => { setRows(undefined); setError(''); setDate(e.target.value); }} />
      </label>
      <button className="btn-secondary" disabled={!rows?.length} onClick={download}>{t('Shkarko JSON', 'Preuzmi JSON')}</button>
    </div>
    {error ? <p role="alert">{error}</p> : date && !rows ? <p>{t('Duke lexuar historikun…', 'Učitavanje istorije…')}</p> : null}
    {rows?.length === 0 && <p>{t('Nuk ka tentativa të regjistruara për këtë datë.', 'Za ovaj datum nema zabeleženih pokušaja.')}</p>}
    {!!rows?.length && <>
      <p className="text-sm">{t('Tentativa', 'Broj pokušaja')} {rows.length}. {t('Kur mungon rezultati, verifiko kuponin para ridërgimit.', 'Ako nema rezultata, proverite račun pre ponovnog slanja.')}</p>
      <div className="max-h-80 overflow-auto"><table className="table">
        <thead><tr><th>{t('Kuponi', 'Račun')}</th><th>{t('Prova', 'Pokušaj')}</th><th>{t('Fillimi', 'Početak')}</th><th>{t('Rezultati', 'Rezultat')}</th><th>HTTP</th><th>{t('Transaksioni', 'Transakcija')}</th></tr></thead>
        <tbody>{rows.map(r => <tr key={r.id}>
          <td>{r.couponNo}</td><td>{r.attempt}{r.scheduled === 'true' && t(' · automatik', ' · automatski')}</td><td>{kosovoTime(r.startedAt)}</td>
          <td>{r.outcome === 'unknown' ? t('Pa rezultat të konfirmuar', 'Bez potvrđenog rezultata') : statuses[r.outcome]}</td>
          <td>{r.http ?? '—'}</td><td>{r.transactionNo ?? '—'}</td>
        </tr>)}</tbody>
      </table></div>
    </>}
  </div>;
}

export function DeviceHealth({ language, businessId, devices, refresh }: { language: PosLanguage;
  businessId: string; devices: FiscalDevice[]; refresh: () => Promise<void>;
}) {
  const { t, sr, environments, statuses } = language;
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
      <h2 className="text-lg font-semibold">{t('Gjendja e pajisjeve', 'Status uređaja')}</h2>
      <button className="btn-secondary" onClick={() => refresh().then(() => setRevision(v => v + 1), e => setError(e.message))}>{t('Rifresko gjendjen', 'Osveži status')}</button>
    </div>
    {error && <p role="alert">{error}</p>}
    <div className="grid gap-3 md:grid-cols-2">{devices.map(d => {
      const h = rows?.find(row => row.deviceId === d.id);
      const c = d.certificate;
      return <div className="min-w-0 space-y-2 rounded-lg border p-3 text-sm" key={d.id}>
        <h3 className="font-semibold">{d.name} · {environments[d.environment]}{!d.active && t(' · Joaktive', ' · Neaktivan')}</h3>
        <p>{t('Dega', 'Poslovnica')} {d.branchId} · POS {d.posId}</p>
        <p className={c?.blocked ? 'font-semibold text-red-700' : c?.status === 'expiring' ? 'font-semibold text-amber-700' : ''}>
          {c ? (sr ? certificatesSr.get(c.status) ?? c.label : c.label) : t('Gjendja e certifikatës nuk dihet', 'Status sertifikata nije poznat')}{c?.expiresAt && ` · ${t('Skadon më', 'Ističe')} ${kosovoTime(c.expiresAt)}`}
        </p>
        {c?.blocked && <p>{t('Lëshimi dhe dërgimi janë bllokuar. Kuponët në pritje ruhen.', 'Izdavanje i slanje su blokirani. Računi na čekanju ostaju sačuvani.')}</p>}
        {rows && <>
          <p>{statuses.pending} {h?.pending ?? 0} · {t('Të refuzuar', 'Odbijeno')} {h?.rejected ?? 0}</p>
          <p>{d.environment === 'simulation' ? t('Simulimi i fundit', 'Poslednja simulacija') : t('Dërgimi i fundit me sukses', 'Poslednje uspešno slanje')} · {h?.lastSent ? kosovoTime(h.lastSent) : '—'}</p>
        </>}
        {can('audit.read') && <button className="btn-secondary" aria-expanded={d.id === selected}
          onClick={() => setSelected(d.id === selected ? '' : d.id)}>{t('Historiku i dërgimeve', 'Istorija slanja')}</button>}
      </div>;
    })}</div>
    {device && can('audit.read') && <History language={language} key={device.id + revision} path={path} device={device} />}
    {device && can('audit.read') && can('fiscal.manage') && <AuthorityExport language={language} key={device.id} businessId={businessId} device={device} />}
  </section>;
}
