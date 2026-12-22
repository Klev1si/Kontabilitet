'use client';

import { offlineMessage, type PosLanguage } from './language';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { eur, fiscalUnitPrice } from '@/lib/api';
import { TAX_LETTER, kosovoTime } from '@/lib/fiscal';
import {
  isConnectionError, onQueueChange, outageStart, endOutage, queued, remove, retry, syncQueue, type OfflineSale, type SyncResult,
} from '@/lib/offline-pos';

/** Lidhja me serverin sipas shfletuesit dhe përpjekjes së fundit. */
export function useOnline() {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    setOnline(navigator.onLine);
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  return online;
}

/** Puna e faqes së arkës: regjistron kujtesën për hapjen pa lidhje (vetëm në prodhim). */
export function useOfflineShell() {
  useEffect(() => {
    if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    }
  }, []);
}

/**
 * Shitjet që presin kuponin fiskal: dërgohen vetë kur kthehet lidhja (dhe çdo 30 sekonda), ose me "Dërgo tani".
 * Ato që serveri i refuzon mbeten me arsyen: provohen sërish pasi të rregullohet shkaku, ose hiqen.
 */
export function OfflineQueue({ language, businessId, canIssue, onSynced }: { language: PosLanguage; businessId: string; canIssue: boolean; onSynced: () => void }) {
  const { t, sr, lang } = language;
  const online = useOnline();
  const [list, setList] = useState<OfflineSale[]>([]);
  const [busy, setBusy] = useState(false);
  const [unreachable, setUnreachable] = useState(false);
  const [start, setStart] = useState<string>();
  useEffect(() => {
    if (!canIssue) return;
    if (!online || unreachable) setStart(outageStart(businessId, new Date().toISOString()));
    else if (navigator.onLine) {
      endOutage(businessId);
      setStart(undefined);
    }
  }, [businessId, canIssue, online, unreachable]);
  const [done, setDone] = useState<SyncResult[]>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!canIssue) return;
    let active = true;
    const read = () => {
      queued(businessId).then(rows => { if (active) setList(rows); })
        .catch(e => { if (active) setError(e.message); });
    };
    read();
    const stop = onQueueChange(read);
    return () => { active = false; stop(); };
  }, [businessId, canIssue]);

  const waiting = list.filter((s) => !s.error);
  const failed = list.filter((s) => s.error);

  const sync = useCallback(async () => {
    if (!canIssue) return;
    setBusy(true);
    setError(undefined);
    try {
      const r = await syncQueue(businessId);
      endOutage(businessId);
      setUnreachable(false);
      const ok = r.filter((x) => x.ok);
      if (ok.length) {
        setDone(ok);
        onSynced();
      }
    } catch (e) {
      if (isConnectionError(e) || (e as Error).name === 'TimeoutError') setUnreachable(true);
      else setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [businessId, canIssue, onSynced]);

  // Kur kthehet lidhja, në hapje dhe çdo 30 sekonda derisa radha të zbrazet
  useEffect(() => {
    if (!online || waiting.length === 0) return;
    sync();
    const t = setInterval(sync, 30_000);
    return () => clearInterval(t);
  }, [online, waiting.length, sync]);

  if (!canIssue) return null;
  const offline = !online || unreachable;
  if (!offline && list.length === 0 && !done && !error) return null;
  const nos = done?.map((r) => r.coupon!.couponNo).sort((a, b) => a - b) ?? [];
  const late = done?.filter((r) => r.late).length ?? 0;

  return (
    <div lang={lang} className="space-y-2 print:hidden">
      {offline && (
        <p className="rounded-md bg-red-50 p-3 text-sm text-red-800">
          <strong>{t('Pa lidhje me serverin.', 'Nema veze sa serverom.')}</strong> {t('Prit konfirmimin e ruajtjes së enkriptuar në këtë pajisje. Kuponi fiskal lëshohet kur të kthehet lidhja. Blerësit i jepet kuponi i përkohshëm. Mos e pastro shfletuesin dhe mos e ndërro kompjuterin deri atëherë.',
            'Sačekajte potvrdu da je prodaja sačuvana u šifrovanom obliku na ovom uređaju. Fiskalni račun se izdaje kada se veza uspostavi. Kupcu dajte privremeni račun. Do tada ne brišite podatke pregledača i ne menjajte računar.')}
        </p>
      )}
      {(start || list.length > 0) && <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
        {t('Afati 48-orësh për dorëzimin në ATK fillon me ndërprerjen e internetit. Afati sipas kohës së parë të regjistruar këtu është',
            'Rok od 48 sati za slanje u ATK počinje prekidom internet veze. Rok prema prvom ovde zabeleženom prekidu ističe')}{' '}
        {kosovoTime(new Date(Math.min(...list.map(s => Date.parse(s.outageAt ?? s.soldAt)), start ? Date.parse(start) : Infinity) + 48 * 3600000).toISOString())}.
        {t('Nëse lidhja u ndërpre më herët, llogarite nga ndërprerja reale. Kontrollo edhe pranimin në ATK.',
            'Ako je veza prekinuta ranije, računajte od stvarnog prekida. Proverite i prijem u ATK.')}
      </p>}
      {done && (
        <p className="rounded-md bg-green-50 p-3 text-sm text-green-800">
          {t('Kuponë fiskalë të lëshuar për shitjet pa lidhje', 'Izdati fiskalni računi za prodaje bez veze')} · {nos.length} ({t('nr.', 'br.')} {nos[0]}{nos.length > 1 ? `–${nos.at(-1)}` : ''}).
          {late > 0 && t(` ${late} arritën në server pas më shumë se 48 orësh nga ndërprerja e regjistruar.`,
            ` Broj prodaja koje su stigle na server više od 48 sati nakon zabeleženog prekida: ${late}.`)}
          <button className="ml-2 underline" onClick={() => setDone(undefined)}>{t('Mbyll', 'Zatvori')}</button>
        </p>
      )}
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{offlineMessage(error, sr)}</p>}
      {list.length > 0 && (
        <div className="overflow-x-auto rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {t('Shitje në pritje të kuponit fiskal', 'Prodaje koje čekaju fiskalni račun')} <strong>{waiting.length}</strong>
              {failed.length > 0 && <> · {t('Shitje të refuzuara nga serveri', 'Prodaje koje je server odbio')} <strong className="text-red-700">{failed.length}</strong></>}
            </span>
            {canIssue && waiting.length > 0 && <button className="btn-secondary py-1" disabled={busy || !online} onClick={sync}>{busy ? t('Duke dërguar…', 'Slanje je u toku…') : t('Dërgo tani', 'Pošalji sada')}</button>}
          </div>
          <table className="mt-2 w-full text-left">
            <tbody>
              {list.map((s) => (
                <tr key={s.clientId} className="border-t border-amber-200 align-top">
                  <td className="py-1 pr-3 whitespace-nowrap">{kosovoTime(s.soldAt)}</td>
                  <td className="py-1 pr-3">{s.deviceName}</td>
                  <td className="py-1 pr-3">{s.items.map((i) => i.name).join(', ')}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">{eur(s.total)} €</td>
                  <td className="min-w-40 py-1 text-right">
                    {s.error ? (
                      <>
                        <span className="text-red-700">{offlineMessage(s.error, sr)}</span>
                        {canIssue && <button className="ml-2 underline" onClick={() => retry(businessId, s.clientId).catch(e => setError(e.message))}>{t('Provo sërish', 'Pokušaj ponovo')}</button>}
                        <button className="ml-2 underline" onClick={() => {
                          if (confirm(t('Kjo shitje nuk do të fiskalizohet nga arka. Regjistroje ndryshe (p.sh. me bllokun rezervë ose faturë). Ta heq?', 'Kasa neće fiskalizovati ovu prodaju. Evidentirajte je na drugi način (npr. rezervnim blokom ili fakturom). Ukloniti prodaju iz reda?'))) remove(businessId, s.clientId).catch(e => setError(e.message));
                        }}>{t('Hiq', 'Ukloni')}</button>
                      </>
                    ) : <span className="text-amber-800">{t('në pritje', 'na čekanju')}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {failed.length > 0 && (
            <p className="mt-2 text-xs">
              {t('Rregullo shkakun (p.sh. hyrja e mallit te',
            'Otklonite uzrok (npr. evidentirajte prijem robe u odeljku')} <Link className="underline" href={`/b/${businessId}/inventory`}>{t('Inventari', 'Zalihe')}</Link> {t('ose rihapja e muajit) dhe kliko “Provo sërish”.',
            'ili ponovo otvorite mesec), pa kliknite na „Pokušaj ponovo“.')}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** Kuponi i përkohshëm për blerësin: nuk është fiskal; kuponi fiskal lëshohet kur të kthehet lidhja. */
export function ProvisionalReceipt({ language, sale, businessName, nui, onClose }: { language: PosLanguage; sale: OfflineSale; businessName?: string; nui: string | null; onClose: () => void }) {
  const { t, lang, payments } = language;
  return (
    <div lang={lang} className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
          {t('Shitja u ruajt pa lidhje. Kuponi fiskal lëshohet vetë kur të kthehet lidhja.',
            'Prodaja je sačuvana bez veze. Fiskalni račun se automatski izdaje kada se veza uspostavi.')}
        </p>
        <div className="flex gap-2">
          <button className="btn-secondary" onClick={() => window.print()}>{t('Printo kuponin e përkohshëm', 'Štampaj privremeni račun')}</button>
          <button className="btn" onClick={onClose}>{t('Shitje e re', 'Nova prodaja')}</button>
        </div>
      </div>
      <article className="print-solo mx-auto w-[80mm] bg-white p-4 font-mono text-[12px] leading-snug text-black shadow print:w-[72mm] print:p-0 print:shadow-none">
        <div className="text-center">
          <div className="font-bold">{businessName}</div>
          {nui && <div>NUI: {nui}</div>}
          <div className="my-2 border-y border-dashed border-black py-1 font-bold">{t('OFFLINE · KUPON I PËRKOHSHËM', 'OFFLINE · PRIVREMENI RAČUN')}<br />{t('NUK ËSHTË KUPON FISKAL', 'NIJE FISKALNI RAČUN')}</div>
        </div>
        <div>{kosovoTime(sale.soldAt)} · {sale.deviceName}</div>
        <div>{t('Nr. i përkohshëm:', 'Privremeni broj:')} {sale.clientId.slice(0, 8).toUpperCase()}</div>
        <div className="my-2 border-t border-dashed border-black" />
        {sale.items.map((i, k) => {
          const total = Number(i.quantity.replace(',', '.')) * Number(i.unitPrice.replace(',', '.')) * (1 - Number(i.discountPercent ?? 0) / 100);
          return (
            <div key={k}>
              <div>{i.name}</div>
              <div className="flex justify-between"><span>{i.quantity} x {fiscalUnitPrice(i.unitPrice.replace(',', '.'))}</span><span>{eur(total.toFixed(2))} {TAX_LETTER[i.tax]}</span></div>
            </div>
          );
        })}
        <div className="my-2 border-t border-dashed border-black" />
        <div className="flex justify-between font-bold"><span>{t('TOTALI', 'UKUPNO')}</span><span>{eur(sale.total)} €</span></div>
        {sale.payments.map((p) => <div key={p.kind} className="flex justify-between"><span>{payments[p.kind]}</span><span>{eur(p.amount)}</span></div>)}
        <div className="mt-3 text-center">{t('Kuponi fiskal lëshohet sapo arka të lidhet me sistemin.', 'Fiskalni račun se izdaje čim se kasa poveže sa sistemom.')}</div>
      </article>
    </div>
  );
}
