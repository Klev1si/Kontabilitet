'use client';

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
export function OfflineQueue({ businessId, canIssue, onSynced }: { businessId: string; canIssue: boolean; onSynced: () => void }) {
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
    <div className="space-y-2 print:hidden">
      {offline && (
        <p className="rounded-md bg-red-50 p-3 text-sm text-red-800">
          <strong>Pa lidhje me serverin.</strong> Prit konfirmimin e ruajtjes së enkriptuar në këtë pajisje. Kuponi fiskal
          lëshohet kur të kthehet lidhja. Blerësit i jepet kuponi i përkohshëm. Mos e pastro shfletuesin dhe mos e ndërro kompjuterin deri atëherë.
        </p>
      )}
      {(start || list.length > 0) && <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
        Afati 48-orësh për dorëzimin në ATK fillon me ndërprerjen e internetit. Afati sipas kohës së parë të regjistruar këtu është{' '}
        {kosovoTime(new Date(Math.min(...list.map(s => Date.parse(s.outageAt ?? s.soldAt)), start ? Date.parse(start) : Infinity) + 48 * 3600000).toISOString())}.
        Nëse lidhja u ndërpre më herët, llogarite nga ndërprerja reale. Kontrollo edhe pranimin në ATK.
      </p>}
      {done && (
        <p className="rounded-md bg-green-50 p-3 text-sm text-green-800">
          U lëshuan {nos.length} kuponë fiskalë për shitjet pa lidhje (nr. {nos[0]}{nos.length > 1 ? `–${nos.at(-1)}` : ''}).
          {late > 0 && ` ${late} arritën në server pas më shumë se 48 orësh nga ndërprerja e regjistruar.`}
          <button className="ml-2 underline" onClick={() => setDone(undefined)}>Mbyll</button>
        </p>
      )}
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {list.length > 0 && (
        <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>{waiting.length}</strong> shitje pa lidhje presin kuponin fiskal
              {failed.length > 0 && <>, <strong className="text-red-700">{failed.length}</strong> u refuzuan nga serveri</>}.
            </span>
            {canIssue && waiting.length > 0 && <button className="btn-secondary py-1" disabled={busy || !online} onClick={sync}>{busy ? 'Duke dërguar…' : 'Dërgo tani'}</button>}
          </div>
          <table className="mt-2 w-full text-left">
            <tbody>
              {list.map((s) => (
                <tr key={s.clientId} className="border-t border-amber-200 align-top">
                  <td className="py-1 pr-3 whitespace-nowrap">{kosovoTime(s.soldAt)}</td>
                  <td className="py-1 pr-3">{s.deviceName}</td>
                  <td className="py-1 pr-3">{s.items.map((i) => i.name).join(', ')}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">{eur(s.total)} €</td>
                  <td className="py-1 text-right whitespace-nowrap">
                    {s.error ? (
                      <>
                        <span className="text-red-700">{s.error}</span>
                        {canIssue && <button className="ml-2 underline" onClick={() => retry(businessId, s.clientId).catch(e => setError(e.message))}>Provo sërish</button>}
                        <button className="ml-2 underline" onClick={() => {
                          if (confirm('Kjo shitje nuk do të fiskalizohet nga arka. Regjistroje ndryshe (p.sh. me bllokun rezervë ose faturë). Ta heq?')) remove(businessId, s.clientId).catch(e => setError(e.message));
                        }}>Hiq</button>
                      </>
                    ) : <span className="text-amber-800">në pritje</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {failed.length > 0 && (
            <p className="mt-2 text-xs">
              Rregullo shkakun (p.sh. hyrja e mallit te <Link className="underline" href={`/b/${businessId}/inventory`}>Inventari</Link> ose rihapja e muajit) dhe kliko “Provo sërish”.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** Kuponi i përkohshëm për blerësin: nuk është fiskal; kuponi fiskal lëshohet kur të kthehet lidhja. */
export function ProvisionalReceipt({ sale, businessName, nui, onClose }: { sale: OfflineSale; businessName?: string; nui: string | null; onClose: () => void }) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
          Shitja u ruajt pa lidhje. Kuponi fiskal lëshohet vetë kur të kthehet lidhja.
        </p>
        <div className="flex gap-2">
          <button className="btn-secondary" onClick={() => window.print()}>Printo kuponin e përkohshëm</button>
          <button className="btn" onClick={onClose}>Shitje e re</button>
        </div>
      </div>
      <article className="print-solo mx-auto w-[80mm] bg-white p-4 font-mono text-[12px] leading-snug text-black shadow print:w-[72mm] print:p-0 print:shadow-none">
        <div className="text-center">
          <div className="font-bold">{businessName}</div>
          {nui && <div>NUI: {nui}</div>}
          <div className="my-2 border-y border-dashed border-black py-1 font-bold">OFFLINE · KUPON I PËRKOHSHËM<br />NUK ËSHTË KUPON FISKAL</div>
        </div>
        <div>{kosovoTime(sale.soldAt)} · {sale.deviceName}</div>
        <div>Nr. i përkohshëm: {sale.clientId.slice(0, 8).toUpperCase()}</div>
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
        <div className="flex justify-between font-bold"><span>TOTALI</span><span>{eur(sale.total)} €</span></div>
        {sale.payments.map((p) => <div key={p.kind} className="flex justify-between"><span>{p.kind === 'cash' ? 'Para në dorë' : 'Kartelë'}</span><span>{eur(p.amount)}</span></div>)}
        <div className="mt-3 text-center">Kuponi fiskal lëshohet sapo arka të lidhet me sistemin.</div>
      </article>
    </div>
  );
}
