'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, COUPON_STATUS, COUPON_TYPE, eur, type FiscalCoupon, type FiscalDevice } from '@/lib/api';
import { useBusiness } from '@/components/business-context';

type CouponRow = Omit<FiscalCoupon, 'qrCode' | 'reason'> & { invoiceId: string; invoiceNumber: string | null; total: string; attempts: number; sentAt: string | null; overdue: boolean };
type FiscalEvent = { id: string; kind: string; detail: string | null; at: string };

const EVENT: Record<string, string> = {
  onboarded: 'Pajisja u regjistrua te ATK-ja',
  onboard_failed: 'Regjistrimi te ATK-ja dështoi',
  send_failed: 'Dërgimi dështoi (pa lidhje)',
  connection_restored: 'Lidhja u rikthye',
  rejected: 'ATK e refuzoi kuponin',
  late: 'Kupon i dërguar pas afatit 48 orë',
};

const EMPTY: FiscalDevice = { env: 'test', fiscalizationNo: '', branchId: '1', posId: '1', applicationId: '', location: '', itemType: 'TT' };

export default function FiscalPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const business = useBusiness();
  const can = (p: string) => business?.access?.permissions.includes(p) ?? false;
  const [device, setDevice] = useState<FiscalDevice>(EMPTY);
  const [coupons, setCoupons] = useState<CouponRow[]>([]);
  const [events, setEvents] = useState<FiscalEvent[]>([]);
  const [error, setError] = useState<string>();
  const [info, setInfo] = useState<string>();
  const [busy, setBusy] = useState(false);
  const base = `/businesses/${businessId}/fiscal`;

  const load = useCallback(async () => {
    const [d, c, e] = await Promise.all([api<FiscalDevice | Record<string, never>>(`${base}/device`), api<CouponRow[]>(`${base}/coupons`), api<FiscalEvent[]>(`${base}/events`)]);
    setDevice('env' in d ? (d as FiscalDevice) : EMPTY);
    setCoupons(c);
    setEvents(e);
  }, [base]);
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  async function run(fn: () => Promise<unknown>, ok?: string) {
    setBusy(true);
    setError(undefined);
    setInfo(undefined);
    try {
      await fn();
      await load();
      if (ok) setInfo(ok);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const set = (k: keyof FiscalDevice) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setDevice((d) => ({ ...d, [k]: e.target.value }));
  const editable = can('fiscal.manage');
  const pending = coupons.filter((c) => c.status === 'pending');
  const overdue = coupons.filter((c) => c.overdue);

  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-semibold">Fiskalizimi (SEF)</h1>
          <Link href={`/b/${businessId}/fiscal/report`} className="btn-secondary">Raporti i kontrollit</Link>
        </div>
        <p className="text-sm text-slate-600">
          KM Kontabiliteti lëshon kuponë fiskalë për shitjet te konsumatori final dhe ia dërgon ATK-së. Shitjet te bizneset (blerës me NUI) bëhen me faturë tatimore, pa kupon.
        </p>
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {info && <p className="rounded-md bg-green-50 p-3 text-sm text-green-800">{info}</p>}
      {overdue.length > 0 && (
        <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{overdue.length} kuponë kanë kaluar afatin prej 48 orësh pa u dërguar te ATK-ja. Kontrollo lidhjen.</p>
      )}

      <section className="card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Pajisja fiskale</h2>
          {device.onboardedAt ? (
            <span className="rounded bg-green-100 px-2 py-0.5 text-xs text-green-800">
              E regjistruar te ATK-ja ({device.env === 'test' ? 'mjedisi i testimit' : 'prodhim'}) · {new Date(device.onboardedAt).toLocaleString('sq-AL')}
            </span>
          ) : (
            <span className="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-800">E paregjistruar</span>
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className="label" htmlFor="env">Mjedisi i ATK-së</label>
            <select className="input" id="env" value={device.env} onChange={set('env')} disabled={!editable}>
              <option value="test">Testim (para certifikimit)</option>
              <option value="prod">Prodhim (vetëm pas certifikimit)</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="fn">Numri i fiskalizimit (nga EDI)</label>
            <input className="input" id="fn" value={device.fiscalizationNo} onChange={set('fiscalizationNo')} disabled={!editable} />
          </div>
          <div>
            <label className="label" htmlFor="app">ID e aplikacionit (nga ATK)</label>
            <input className="input" id="app" inputMode="numeric" value={device.applicationId} onChange={set('applicationId')} disabled={!editable} />
          </div>
          <div>
            <label className="label" htmlFor="branch">ID e njësisë (Branch ID)</label>
            <input className="input" id="branch" inputMode="numeric" value={device.branchId} onChange={set('branchId')} disabled={!editable} />
          </div>
          <div>
            <label className="label" htmlFor="pos">ID e pajisjes (POS ID)</label>
            <input className="input" id="pos" inputMode="numeric" value={device.posId} onChange={set('posId')} disabled={!editable} />
          </div>
          <div>
            <label className="label" htmlFor="loc">Vendi i shitjes (qyteti)</label>
            <input className="input" id="loc" value={device.location} onChange={set('location')} disabled={!editable} />
          </div>
        </div>
        {device.atkBusinessName && <p className="text-sm text-slate-600">Emri i biznesit te ATK-ja: <b>{device.atkBusinessName}</b></p>}
        {device.provider && device.provider !== 'atk' && (
          <p className="text-sm text-amber-700">Serveri është në modalitetin “{device.provider}”: kuponët nuk i dërgohen ATK-së së vërtetë.</p>
        )}
        {editable && (
          <div className="flex flex-wrap gap-2">
            <button className="btn-secondary" disabled={busy}
              onClick={() => run(() => api(`${base}/device`, { method: 'PUT', json: device }), 'Të dhënat e pajisjes u ruajtën.')}>
              Ruaj
            </button>
            <button className="btn" disabled={busy || !device.id}
              onClick={() => run(() => api(`${base}/device/onboard`, { method: 'POST' }), 'Pajisja u regjistrua te ATK-ja. Çelësi privat u krijua dhe ruhet i enkriptuar në server.')}>
              {device.onboardedAt ? 'Regjistro sërish te ATK-ja' : 'Regjistro te ATK-ja'}
            </button>
          </div>
        )}
        <p className="text-xs text-slate-500">
          Regjistrimi krijon një çelës ECDSA P-256 vetëm për këtë pajisje, merr kodin e verifikimit nga ATK-ja dhe dërgon kërkesën për certifikatë (CSR).
        </p>
      </section>

      <section className="card space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Kuponët</h2>
          {pending.length > 0 && <span className="text-sm text-amber-700">{pending.length} në pritje</span>}
        </div>
        {coupons.length === 0 ? (
          <p className="text-sm text-slate-500">Ende asnjë kupon.</p>
        ) : (
          <table className="table">
            <thead>
              <tr><th className="w-16">Nr.</th><th>Lloji</th><th>Fatura</th><th>Koha</th><th className="num">Totali</th><th>Gjendja</th><th>Nr. transaksionit</th><th /></tr>
            </thead>
            <tbody>
              {coupons.map((c) => (
                <tr key={c.id}>
                  <td className="tabular-nums">{c.couponNo}</td>
                  <td>{COUPON_TYPE[c.type]}{c.referenceCouponNo ? ` → ${c.referenceCouponNo}` : ''}{c.env === 'test' ? ' · TEST' : ''}</td>
                  <td><Link className="text-blue-700 hover:underline" href={`/b/${businessId}/invoices/${c.invoiceId}`}>{c.invoiceNumber}</Link></td>
                  <td className="tabular-nums">{new Date(c.issuedAt).toLocaleString('sq-AL')}</td>
                  <td className="num">{eur(c.total)}</td>
                  <td>
                    <span className={`rounded px-2 py-0.5 text-xs ${COUPON_STATUS[c.status].cls}`}>{COUPON_STATUS[c.status].label}</span>
                    {c.status !== 'sent' && c.lastError && <span className="block text-xs text-slate-500">{c.lastError} ({c.attempts} përpjekje)</span>}
                  </td>
                  <td className="font-mono">{c.transactionNo ?? '—'}</td>
                  <td className="text-right">
                    {c.status !== 'sent' && can('invoices.issue') && (
                      <button className="text-sm text-blue-700 hover:underline" disabled={busy} onClick={() => run(() => api(`${base}/coupons/${c.id}/send`, { method: 'POST' }))}>Dërgo tani</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="card space-y-2">
        <h2 className="font-semibold">Ngjarjet teknike</h2>
        {events.length === 0 ? (
          <p className="text-sm text-slate-500">Asnjë ngjarje.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {events.map((e) => (
              <li key={e.id}><span className="tabular-nums text-slate-500">{new Date(e.at).toLocaleString('sq-AL')}</span> · {EVENT[e.kind] ?? e.kind}{e.detail ? `: ${e.detail}` : ''}</li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
