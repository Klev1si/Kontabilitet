'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, eur } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import { ENV_LABEL, kosovoTime, kosovoToday, type FiscalDevice, type FiscalEnv, type FiscalSettings } from '@/lib/fiscal';
import { queued } from '@/lib/offline-pos';

type Report = {
  date: string; environment: FiscalEnv; registerId: string; register: string; name: string; nui: string | null;
  count: number; total: string; pending: number; rejected: number; number: number | null; at: string;
  operator: string; revision: string; parts: { title: string; lines: [string, string][] }[];
};
type Pair = { x: Report; z: Report | null };

export default function InternalReports() {
  const { businessId } = useParams<{ businessId: string }>();
  const [devices, setDevices] = useState<FiscalDevice[]>();
  const [scope, setScope] = useState('');
  const [date, setDate] = useState(kosovoToday);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const base = `/businesses/${businessId}/fiscal`;
    Promise.all([api<FiscalDevice[]>(base + '/devices'), api<FiscalSettings>(base + '/settings')])
      .then(([list, settings]) => {
        if (!active) return;
        const first = list.find(d => d.active && d.environment === settings.environment) ?? list[0];
        setDevices(list);
        setScope(first ? first.cashRegisterId + '/' + first.environment : '');
      }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [businessId]);
  const registers = new Map(devices?.map(d => [d.cashRegisterId + '/' + d.environment, d] as const));
  const selected = registers.get(scope);
  return <div className="space-y-5">
    <header className="space-y-3 print:hidden">
      <Link href={`/b/${businessId}/fiscal?tab=daily`} className="text-sm text-blue-700">← Fiskalizimi</Link>
      <h1 className="text-2xl font-semibold">Raportet e brendshme X / Z</h1>
      <p className="max-w-3xl text-sm text-slate-600">X tregon gjendjen në çastin e leximit. Z ruan një kopje të pandryshueshme për datën e zgjedhur. Turni mbyllet veçmas. Këto raporte nuk dërgohen te ATK.</p>
      <div className="flex flex-wrap gap-3">
        <label className="max-w-full text-sm">Arka dhe mjedisi
          <select className="input mt-1" value={scope} onChange={e => setScope(e.target.value)}>
            {Array.from(registers, ([id,d]) => <option key={id} value={id}>{d.cashRegisterName} · {ENV_LABEL[d.environment]}</option>)}
          </select>
        </label>
        <label className="text-sm">Data e raportit
          <input type="date" className="input mt-1" max={kosovoToday()} value={date} onChange={e => setDate(e.target.value)} />
        </label>
      </div>
    </header>
    {error && <p role="alert">{error}</p>}
    {!devices && !error && <p>Duke ngarkuar arkat…</p>}
    {devices?.length === 0 && <p>Nuk ka pajisje të lidhura me arkën.</p>}
    {selected && date && <Reports key={businessId + scope + date} businessId={businessId} device={selected} date={date} devices={devices ?? []} />}
  </div>;
}

function Reports({ businessId, date, device, devices }: {businessId: string; date: string; device: FiscalDevice; devices: FiscalDevice[]}) {
  const base = `/businesses/${businessId}/fiscal/internal`;
  const filter = { registerId: device.cashRegisterId, environment: device.environment, date };
  const query = new URLSearchParams(filter).toString();
  const canClose = useBusiness()?.access?.permissions.includes('fiscal.return');
  const [pair, setPair] = useState<Pair>();
  const [kind, setKind] = useState<'X'|'Z'>('X');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [paper, setPaper] = useState(80);
  const load = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const result = await api<Pair>(base + '?' + query, {cache:'no-store'});
      setPair(result);
      setKind(result.z ? 'Z' : 'X');
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }, [base, query]);
  useEffect(() => { void load(); }, [load]);

  async function close(x: Report) {
    setBusy(true);
    setError('');
    try {
      const ids = new Set(devices.filter(d => d.cashRegisterId === filter.registerId && d.environment === filter.environment).map(d => d.id));
      if ((await queued(businessId)).some(s => ids.has(s.deviceId) && kosovoTodayAt(s.soldAt) === date))
        throw new Error('Në këtë pajisje ka shitje të pasinkronizuara për këtë ditë. Sinkronizoji te arka para mbylljes.');
      if (!confirm(`Të ruhet raporti i brendshëm Z për ${x.register}, ${date} (${ENV_LABEL[x.environment]})?\n${x.count} kuponë · ${eur(x.total)} € · ${x.pending} në pritje · ${x.rejected} të refuzuar.\nKontrollo sinkronizimin edhe në pajisjet e tjera. Ky raport ruhet vetëm një herë dhe nuk ndryshohet.`)) return;
      const result = await api<Pair>(base + '/close', {method:'POST', json:{...filter, revision:x.revision, confirm:true}});
      setPair(result);
      setKind('Z');
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  const r = kind === 'Z' ? pair?.z : pair?.x;
  return <>
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      <button className="btn-secondary" disabled={busy} onClick={load}>Rifresko</button>
      {pair && <button className={kind === 'X' ? 'btn' : 'btn-secondary'} onClick={() => setKind('X')}>Raporti X</button>}
      {pair?.z && <button className={kind === 'Z' ? 'btn' : 'btn-secondary'} onClick={() => setKind('Z')}>Z nr. {pair.z.number}</button>}
      {pair && !pair.z && canClose && <button className="btn" disabled={busy} onClick={() => close(pair.x)}>Ruaj mbylljen Z</button>}
    </div>
    {busy && <p role="status" className="print:hidden">Duke përpunuar…</p>}
    {error && <p className="rounded bg-red-50 p-3 text-red-800 print:hidden" role="alert">{error}</p>}
    {pair?.z && pair.x.revision !== pair.z.revision && <p role="status" className="rounded bg-amber-50 p-3 text-amber-900 print:hidden">
      Të dhënat ndryshuan pas mbylljes. Z ka {pair.z.count} kuponë dhe {eur(pair.z.total)} €. X ka {pair.x.count} kuponë dhe {eur(pair.x.total)} €. Kontrollo edhe statuset e dërgimit.
    </p>}
    {r && <div className="flex flex-wrap items-start gap-6">
      <div className="card max-w-sm space-y-4 print:hidden">
        <p className="text-sm text-slate-600">{kind === 'Z' ? 'Qarkullimi në mbyllje' : 'Qarkullimi në lexim'}</p>
        <p className="text-3xl font-semibold tabular-nums">{eur(r.total)} €</p>
        <p>{r.count} kuponë · {r.pending} në pritje · {r.rejected} të refuzuar</p>
        <p className="text-sm text-slate-600">Përfshihen të gjitha pajisjet e kësaj arke në mjedisin e zgjedhur. Hyrjet dhe daljet e tjera merren nga libri i arkës. Krahasoje gjendjen e pritshme me paratë e numëruara në turn.</p>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Letra" className="rounded border p-2" value={paper} onChange={e => setPaper(Number(e.target.value))}>
            {[58,76,80,100].map(n => <option key={n} value={n}>{n} mm</option>)}
          </select>
          <button className="btn-secondary" onClick={() => window.print()}>Printo</button>
          <a className="btn" href={`/api${base}/pdf?${query}&kind=${kind}&revision=${r.revision}`}>Shkarko PDF</a>
        </div>
      </div>
      <style>{`.xz-paper { width: ${paper}mm; max-width:100%; overflow-wrap:anywhere; padding:3mm; font-size:${paper===58?10:12}px; }
        .xz-paper section { break-inside:avoid } @media print { @page { margin:0 } .xz-paper { box-shadow:none } }`}</style>
      <article className="receipt xz-paper bg-white font-mono text-black shadow">
        <div className="text-center">
          <strong>{r.name}</strong>
          {r.nui && <p>NUI {r.nui}</p>}
          <p>{r.register} · {ENV_LABEL[r.environment]}</p>
          <h2 className="my-2 text-base font-bold">RAPORTI {kind}{r.number ? ' NR. ' + r.number : ''}</h2>
          <p>I BRENDSHËM · PA VLERË FISKALE</p>
          <p>Data {r.date}</p><p>{kind === 'Z' ? 'Mbyllur' : 'Lexuar'} {kosovoTime(r.at)}</p><p>{r.operator}</p>
        </div>
        {r.parts.map(part => <section key={part.title} className="mt-2 border-t border-dashed border-black pt-1">
          <h3 className="mb-1 text-center font-bold uppercase">{part.title}</h3>
          {part.lines.map(([label,value]) => <div className="flex justify-between gap-1" key={label}><span>{label}</span><span className="text-right">{value}</span></div>)}
        </section>)}
        <p className="mt-3 text-center">Përfshihen edhe kuponët në pritje dhe të refuzuar.</p>
      </article>
    </div>}
  </>;
}

function kosovoTodayAt(iso: string) {
  return new Intl.DateTimeFormat('en-CA', {timeZone:'Europe/Belgrade'}).format(new Date(iso));
}
