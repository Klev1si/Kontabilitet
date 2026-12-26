'use client';

import { PrepBoard } from './dining-prep';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { api, eur } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import { useQueryParams } from '../reports/shell';
import {
  STATUS_CLASS, kosovoTime, kosovoToday,
  type Coupon, type CouponSummary, type DailyReport, type FiscalDevice, type FiscalSettings, type PaymentKind,
} from '@/lib/fiscal';
import { OfflineQueue, ProvisionalReceipt, useOfflineShell } from './offline';
import { usePosLanguage, type PosLanguage } from './language';
import { DiningPanel, Service } from './dining';
import { Pos } from './pos';
import { isConnectionError, type OfflineSale } from '@/lib/offline-pos';
import { Setup } from './setup';
import { CashShifts } from '../cash/shifts';

const TABS = { pos: 'Arka fiskale', shift: 'Turni im', coupons: 'Kuponët', daily: 'Raporti ditor', setup: 'Pajisjet dhe cilësimet' } as const;
type Tab = keyof typeof TABS;
const TABS_SR: Record<Tab, string> = {
  pos: 'Fiskalna kasa', shift: 'Moja smena', coupons: 'Računi', daily: 'Dnevni izveštaj', setup: 'Uređaji i podešavanja',
};
/** Leja që kërkon secila skedë */
const TAB_PERM: Record<Tab, string> = { pos: 'fiscal.issue', shift: 'cash.shift', coupons: 'fiscal.read', daily: 'fiscal.read', setup: 'fiscal.read' };

function Fiscal() {
  const language = usePosLanguage();
  const { sr, selector, lang, t, payments, statuses, environments } = language;
  const { businessId } = useParams<{ businessId: string }>();
  const router = useRouter();
  const business = useBusiness();
  const hospitality = business?.categoryKey === 'hospitality';
  const can = (p: string) => business?.access?.permissions.includes(p) ?? false;
  const [q, setQ] = useQueryParams({ tab: '', date: '', status: '' });
  const date = q.date || kosovoToday();

  const [settings, setSettings] = useState<FiscalSettings>();
  const [devices, setDevices] = useState<FiscalDevice[]>([]);
  const [coupons, setCoupons] = useState<CouponSummary[]>();
  const [daily, setDaily] = useState<DailyReport>();
  const [pending, setPending] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [provisional, setProvisional] = useState<OfflineSale>();
  useOfflineShell();

  const activeDevices = devices.filter((d) => d.active && d.environment === settings?.environment);
  const tabs = (Object.keys(TABS) as Tab[]).filter((t) => can(TAB_PERM[t]));
  const tab: Tab = tabs.includes(q.tab as Tab) ? (q.tab as Tab) : (hospitality || activeDevices.length) && can('fiscal.issue') ? 'pos' : can('fiscal.read') ? 'coupons' : tabs[0] ?? 'pos';
  // Arkat e pajisjeve aktive: turni hapet në arkën ku bie paraja e kuponëve
  const registers = [...new Map(activeDevices.map((d) => [d.cashRegisterId, d.cashRegisterName])).entries()];
  const [registerId, setRegisterId] = useState<string>();
  const shiftRegister = registerId ?? registers[0]?.[0];

  const loadSetup = useCallback(async () => {
    const [s, d] = await Promise.all([
      api<FiscalSettings>(`/businesses/${businessId}/fiscal/settings`),
      api<FiscalDevice[]>(`/businesses/${businessId}/fiscal/devices`),
    ]);
    setSettings(s);
    setDevices(d);
  }, [businessId]);

  const loadData = useCallback(async () => {
    if (!can('fiscal.read')) return; // arkëtari: pa listë kuponësh dhe raport ditor
    const qs = new URLSearchParams({ from: date, to: date, ...(q.status ? { status: q.status } : {}) });
    const [c, r, p] = await Promise.all([
      api<CouponSummary[]>(`/businesses/${businessId}/fiscal/coupons?${qs}`),
      api<DailyReport>(`/businesses/${businessId}/fiscal/daily?date=${date}`),
      api<CouponSummary[]>(`/businesses/${businessId}/fiscal/coupons?status=pending`),
    ]);
    setCoupons(c);
    setDaily(r);
    setPending(p.length);
  }, [businessId, date, q.status]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pa lidhje: arka punon me kopjen e ruajtur; lista dhe raporti presin lidhjen pa shfaqur gabim
  const quiet = (e: unknown) => { if (!isConnectionError(e)) setError((e as Error).message); };
  useEffect(() => { loadSetup().catch(quiet); }, [loadSetup]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { loadData().catch(quiet); }, [loadData]); // eslint-disable-line react-hooks/exhaustive-deps
  const reload = useCallback(() => { loadData().catch(() => undefined); }, [loadData]);

  async function act(fn: () => Promise<string>) {
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      setNotice(await fn());
      await loadData();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const sendPending = () => act(async () => {
    const r = await api<{ sent: number; failed: number; pending: number }>(`/businesses/${businessId}/fiscal/send-pending`, { method: 'POST' });
    return sr ? `Poslato: ${r.sent} · Odbijeno: ${r.failed} · Na čekanju: ${r.pending}.`
      : `U dërguan ${r.sent}${r.failed ? `, u refuzuan ${r.failed}` : ''}; në pritje: ${r.pending}.`;
  });

  const cancel = (c: CouponSummary) => {
    const reason = window.prompt(t(`Shëno arsyen e anulimit për kuponin nr. ${c.couponNo} (deri në 240 karaktere).`, `Unesite razlog poništavanja računa br. ${c.couponNo} (do 240 znakova).`))?.trim();
    if (reason === undefined) return;
    if (!reason || reason.length > 240) return setError(t('Arsyeja e anulimit duhet të ketë 1–240 karaktere.', 'Razlog poništavanja mora imati od 1 do 240 znakova.'));
    if (!confirm(t(`Anulo kuponin nr. ${c.couponNo} (${eur(c.total)} €)? Lëshohet kupon anulimi te ATK dhe shitja stornohet në libra.`, `Poništiti račun br. ${c.couponNo} (${eur(c.total)} €)? Izdaje se račun za poništavanje u ATK i prodaja se stornira u knjigama.`))) return;
    act(async () => {
      const r = await api<Coupon>(`/businesses/${businessId}/fiscal/coupons/${c.id}/cancel`, { method: 'POST', json: { reason } });
      return t(`Kuponi nr. ${c.couponNo} u anulua me kuponin nr. ${r.couponNo}.`, `Račun br. ${c.couponNo} je poništen računom br. ${r.couponNo}.`);
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 lang={lang} className="text-2xl font-semibold">{t('Fiskalizimi', 'Fiskalizacija')}</h1>
          <p className="text-sm text-slate-500">
            {t('Kuponët nënshkruhen me çelësin e pajisjes, dërgohen te ATK dhe postohen menjëherë në arkë, të hyra dhe TVSH.', 'Računi se potpisuju ključem uređaja, šalju u ATK i odmah knjiže u blagajni, prihodima i PDV-u.')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
        {selector}
        {can('fiscal.read') && can('cash.read') && <Link className="btn-secondary" href={`/b/${businessId}/fiscal/xz`}>{t('Raportet X / Z', 'Izveštaji X / Z')}</Link>}
        {can('fiscal.read') && <Link className="btn-secondary" href={`/b/${businessId}/fiscal/report`}>{t('Raporti i kontrollit', 'Kontrolni izveštaj')}</Link>}
        {can('fiscal.read') && <Link className="btn-secondary" href={`/b/${businessId}/fiscal/backup`}>{t('Blloku rezervë', 'Rezervni blok')}</Link>}
        {settings && (
          <span className={`rounded-full px-3 py-1 text-sm font-medium ${settings.environment === 'production' ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-900'}`}>
            {environments[settings.environment]}
          </span>
        )}
        </div>
      </div>

      {settings?.environment === 'simulation' && (
        <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
          {t('Mjedisi i simulimit: kuponët nuk dërgohen te ATK dhe nuk kanë vlerë fiskale, por postohen në libra si shitje.', 'Simulacija: računi se ne šalju u ATK i nemaju fiskalnu vrednost, ali se knjiže kao prodaja.')}
        </p>
      )}
      {pending > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-amber-50 p-3 text-sm text-amber-900">
          <span>{sr ? `Broj računa koji čekaju slanje u ATK zbog prekida veze: ${pending}. Slanje se ponavlja redom pri svakom novom računu.`
            : `${pending} kupon${pending === 1 ? '' : 'ë'} në pritje për t’u dërguar te ATK (pa lidhje). Ridërgohen me radhë në çdo kupon të ri.`}</span>
          {can('fiscal.issue') && <button className="btn-secondary py-1" disabled={busy} onClick={sendPending}>{t('Dërgo tani', 'Pošalji sada')}</button>}
        </div>
      )}
      <OfflineQueue language={language} key={`offline-${businessId}`} businessId={businessId} canIssue={can('fiscal.issue')} onSynced={reload} />
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {notice && <p className="rounded-md bg-green-50 p-3 text-sm text-green-800">{notice}</p>}

      <div className="flex flex-wrap items-end gap-3 border-b border-slate-200">
        {tabs.map((t) => (
          <button key={t} onClick={() => setQ({ tab: t })}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === t ? 'border-blue-600 font-medium text-blue-700' : 'border-transparent text-slate-600 hover:text-slate-900'}`}>
            {sr ? TABS_SR[t] : TABS[t]}
          </button>
        ))}
        {(tab === 'coupons' || tab === 'daily') && (
          <div className="ml-auto flex items-end gap-2 pb-2">
            {tab === 'coupons' && (
              <select aria-label={t('Gjendja', 'Status')} className="input w-36 py-1" value={q.status} onChange={(e) => setQ({ status: e.target.value })}>
                <option value="">{t('Të gjitha', 'Svi')}</option>
                {Object.entries(statuses).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            )}
            <input aria-label={t('Data', 'Datum')} type="date" className="input w-40 py-1" value={date} onChange={(e) => setQ({ date: e.target.value })} />
            {tab === 'daily' && <button className="btn-secondary py-1" onClick={() => window.print()}>{t('Printo', 'Štampaj')}</button>}
          </div>
        )}
      </div>

      {tab === 'pos' && hospitality && <Service key={businessId} root={`/businesses/${businessId}/dining`} />}
      {tab === 'pos' && !hospitality && settings && (
        provisional
          ? <ProvisionalReceipt language={language} sale={provisional} businessName={business?.name} nui={business?.nui ?? null} onClose={() => setProvisional(undefined)} />
          : <Pos sr={sr} catalog={settings.catalog} key={settings.environment} businessId={businessId} devices={activeDevices} vatRegistered={business?.vatRegistered ?? true} canPrice={can('fiscal.price')}
              cameraAllowed={settings.cameraScanner === true && settings.environment === 'simulation'}
              onIssued={(c) => router.push(`/b/${businessId}/fiscal/${c.id}?new=1`)} onQueued={setProvisional} />
      )}

      {tab === 'shift' && (
        shiftRegister ? (
          <div className="space-y-3">
            {registers.length > 1 && (
              <select aria-label="Arka" className="input w-64" value={shiftRegister} onChange={(e) => setRegisterId(e.target.value)}>
                {registers.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            )}
            <CashShifts businessId={businessId} registerId={shiftRegister} onChange={() => undefined} />
          </div>
        ) : <p className="text-sm text-slate-500">Nuk ka pajisje fiskale aktive të lidhur me arkë.</p>
      )}

      {tab === 'coupons' && (
        <div className="card overflow-x-auto p-0">
          <table lang={lang} className="table min-w-[900px]">
            <thead>
              <tr><th className="w-20">{t('Nr.', 'Br.')}</th><th className="w-24">{t('Ora', 'Vreme')}</th><th>{t('Pajisja', 'Uređaj')}</th><th>{t('Arkëtari', 'Blagajnik')}</th><th>{t('Pagesa', 'Plaćanje')}</th><th className="w-28 num">{t('TVSH', 'PDV')}</th><th className="w-28 num">{t('Totali', 'Ukupno')}</th><th className="w-40">ATK</th><th className="w-28" /></tr>
            </thead>
            <tbody>
              {coupons?.map((c) => (
                <tr key={c.id} className={c.cancelledBy ? 'text-slate-400' : ''}>
                  <td className="tabular-nums">
                    <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/fiscal/${c.id}`}>{c.couponNo}</Link>
                    {c.source && <span className="ml-1 rounded bg-slate-100 px-1 text-xs text-slate-600" title={c.source === 'offline' ? t('Shitje pa lidhje, e dërguar më vonë me kohën e saj', 'Prodaja bez veze, poslata kasnije sa izvornim vremenom') : t('Nga blloku rezervë (kupon letre)', 'Iz rezervnog bloka (papirni račun)')}>{c.source === 'offline' ? t('pa lidhje', 'bez veze') : t('bllok', 'blok')}</span>}
                    {c.type === 'cancel' && <span className="ml-1 rounded bg-red-100 px-1.5 text-xs text-red-800" title={`${t('Anulon kuponin nr.', 'Poništava račun br.')} ${c.referenceNo}`}>{t('Anulim', 'Poništenje')} {c.referenceNo}</span>}
                    {c.type === 'return' && <span className="ml-1 rounded bg-amber-100 px-1.5 text-xs text-amber-900" title={`${t('Kthim artikujsh nga kuponi nr.', 'Povraćaj artikala sa računa br.')} ${c.referenceNo}`}>{t('Kthim', 'Povraćaj')} {c.referenceNo}</span>}
                    {c.cancelledBy && <span className="ml-1 rounded bg-slate-200 px-1.5 text-xs text-slate-600">{t('Anuluar', 'Poništeno')}</span>}
                    {c.returnedTotal && <span className="ml-1 rounded bg-slate-100 px-1.5 text-xs text-slate-600" title={t('Shuma e kthyer me kupona kthimi', 'Vraćen iznos')}>{t('Kthyer', 'Vraćeno')} {eur(c.returnedTotal)}</span>}
                  </td>
                  <td className="tabular-nums">{kosovoTime(c.issuedAt).split(', ')[1]}</td>
                  <td>{c.deviceName}{c.environment !== 'production' && <span className="ml-1 text-xs text-amber-700">({environments[c.environment]})</span>}</td>
                  <td>{c.operator}</td>
                  <td className="text-xs">{c.payments.map((p) => `${payments[p.kind as PaymentKind]} ${c.type !== 'sale' ? '−' : ''}${eur(p.amount)}`).join(' · ')}</td>
                  <td className="num">{c.type !== 'sale' ? '−' : ''}{eur(c.totalTax)}</td>
                  <td className="num">{c.type !== 'sale' ? '−' : ''}{eur(c.total)}</td>
                  <td>
                    <span className={`rounded px-1.5 text-xs ${STATUS_CLASS[c.status]}`} title={c.lastError ?? undefined}>{statuses[c.status]}</span>
                    {c.transactionNo && <span className="ml-1 text-xs text-slate-500">#{c.transactionNo}</span>}
                    {c.status !== 'sent' && c.lastError && <div className="max-w-48 truncate text-xs text-red-700" title={c.lastError}>{c.lastError}</div>}
                  </td>
                  <td className="text-right">
                    {c.type === 'sale' && !c.cancelledBy && c.status !== 'rejected' && can('fiscal.return') && Number(c.returnedTotal ?? 0) < Number(c.total) && (
                      <span className="inline-flex gap-2">
                        <Link className="text-xs text-slate-500 hover:text-amber-800" href={`/b/${businessId}/fiscal/${c.id}?return=1`}>{t('Kthim', 'Povraćaj')}</Link>
                        {!c.returnedTotal && <button className="text-xs text-slate-500 hover:text-red-700" disabled={busy} onClick={() => cancel(c)}>{t('Anulo', 'Poništi')}</button>}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
              {coupons?.length === 0 && <tr><td colSpan={9} className="text-center text-slate-500">{t('Nuk ka kuponë më', 'Nema računa za')} {date}.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'daily' && daily && <Daily language={language} report={daily} businessName={business?.name} nui={business?.nui ?? null} />}

      {tab === 'setup' && hospitality && (can('members.manage') || can('fiscal.return')) && <DiningPanel key={businessId} />}
      {tab === 'setup' && settings && (
        <Setup language={language} businessId={businessId} settings={settings} devices={devices} canManage={can('fiscal.manage')} onChange={loadSetup} />
      )}
    </div>
  );
}

function Daily({ language, report, businessName, nui }: { language: PosLanguage; report: DailyReport; businessName?: string; nui: string | null }) {
  const { lang, t, taxes, payments } = language;
  const block = (title: string, a: DailyReport['totals']) => (
    <div className="card space-y-3 print:break-inside-avoid print:border-0 print:shadow-none">
      <div className="flex items-baseline justify-between">
        <h2 className="font-semibold">{title}</h2>
        <span className="text-sm text-slate-500">
          {a.firstNo ? `${t('Kuponët nr.', 'Računi br.')} ${a.firstNo}–${a.lastNo}` : t('Pa kuponë', 'Bez računa')}
          {' · '}{t('Shitje', 'Prodaja')} {a.sales}
          {a.cancels > 0 && ` · ${t('Anulime', 'Poništenja')} ${a.cancels}`}
          {a.returns > 0 && ` · ${t('Kthime', 'Povraćaji')} ${a.returns}`}
          {a.pending > 0 && ` · ${t('Në pritje', 'Na čekanju')} ${a.pending}`}
        </span>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <table className="table">
          <thead><tr><th>{t('Norma e TVSH-së', 'Stopa PDV-a')}</th><th className="num">{t('Baza', 'Osnovica')}</th><th className="num">{t('TVSH', 'PDV')}</th><th className="num">{t('Gjithsej', 'Ukupno')}</th></tr></thead>
          <tbody>
            {a.byTax.map((t) => <tr key={t.tax}><td>{taxes[t.tax]}</td><td className="num">{eur(t.net)}</td><td className="num">{eur(t.vat)}</td><td className="num">{eur(t.gross)}</td></tr>)}
            <tr className="border-t-2 border-slate-300 font-semibold">
              <td>{t('Totali', 'Ukupno')}</td>
              <td className="num">{eur(a.byTax.reduce((s, t) => s + Number(t.net), 0))}</td>
              <td className="num">{eur(a.byTax.reduce((s, t) => s + Number(t.vat), 0))}</td>
              <td className="num">{eur(a.total)}</td>
            </tr>
          </tbody>
        </table>
        <table className="table">
          <thead><tr><th>{t('Mënyra e pagesës', 'Način plaćanja')}</th><th className="num">{t('Shuma', 'Iznos')}</th></tr></thead>
          <tbody>
            {a.byPayment.map((p) => <tr key={p.kind}><td>{payments[p.kind as PaymentKind]}</td><td className="num">{eur(p.amount)}</td></tr>)}
            {a.byPayment.length === 0 && <tr><td colSpan={2} className="text-slate-500">—</td></tr>}
            {Number(a.totalDiscount) !== 0 && <tr className="text-slate-600"><td>{t('Zbritje të dhëna (përfshirë te totali)', 'Odobreni popusti (uključeni u ukupan iznos)')}</td><td className="num">{eur(a.totalDiscount)}</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
  return (
    <div lang={lang} className="space-y-4">
      <div className="hidden print:block">
        <p className="text-sm">{businessName}{nui && ` · NUI ${nui}`}</p>
        <h1 className="text-xl font-semibold">{t('Raporti ditor i kuponëve fiskalë', 'Dnevni izveštaj o fiskalnim računima')} · {report.date}</h1>
      </div>
      {block(`${t('Gjithsej', 'Ukupno')} · ${report.date}`, report.totals)}
      {report.devices.length > 1 && report.devices.map((d) => <div key={d.deviceId}>{block(d.deviceName, d)}</div>)}
    </div>
  );
}

export default function FiscalPage() {
  const business = useBusiness();
  const role=business?.access?.role;
  if (business && (role==='dining_prep'||role==='dining_kitchen'||role==='dining_bar')) {
    return business.categoryKey === 'hospitality' ? <PrepBoard fixed={role==='dining_bar'?'bar':role==='dining_kitchen'?'kitchen':undefined} key={business.id+role} root={`/businesses/${business.id}/dining`}/> : <p>Qasja nuk lejohet.</p>;
  }
  if (business?.access?.role === 'dining_terminal') {
    return business.categoryKey === 'hospitality' ? <DiningPanel key={business.id} /> : <p>Qasja nuk lejohet.</p>;
  }
  return (
    <Suspense>
      <Fiscal />
    </Suspense>
  );
}
