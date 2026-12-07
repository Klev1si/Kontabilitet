'use client';

import { useEffect, useState } from 'react';
import { useCan } from '@/components/business-context';
import { api, eur } from '@/lib/api';
import { Attachments } from '@/components/attachments';

export type DeclarationKind = 'vat' | 'withholding' | 'payroll';
type Declaration = {
  id: string; kind: DeclarationKind; year: number; month: number; status: 'filed' | 'cancelled'; filedOn: string; reference: string | null;
  amount: string; carriedOut: string; refundRequested: boolean; note: string | null; filedByName: string; cancelledAt: string | null;
  snapshot: { overridden?: boolean };
};

const FILE_PERM: Record<DeclarationKind, string> = { vat: 'journal.post', withholding: 'journal.post', payroll: 'payroll.manage' };
const kosovoToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Belgrade' }).format(new Date());
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);

/**
 * Shënimi i deklaratës së dorëzuar në EDI për një muaj. Paneli e quan afatin të kryer vetëm pas këtij shënimi;
 * te TVSH-ja, teprica e deklaratës bartet në muajin pasues (ose jo, kur kërkohet rimbursim).
 */
export function DeclarationBox({ businessId, kind, year, month, credit, changedSinceFiling, onChange, disabledReason }: {
  businessId: string; kind: DeclarationKind; year: number; month: number;
  /** TVSH: teprica e llogaritur e muajit (për zgjedhjen e rimbursimit) */
  credit?: string;
  /** Shifrat e aplikacionit kanë ndryshuar pas dorëzimit */
  changedSinceFiling?: boolean;
  onChange?: () => void;
  /** P.sh. listëpagesa nuk është postuar */
  disabledReason?: string;
}) {
  const can = useCan();
  const [list, setList] = useState<Declaration[]>();
  const [filedOn, setFiledOn] = useState('');
  const [reference, setReference] = useState('');
  const [refund, setRefund] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const load = () => api<Declaration[]>(`/businesses/${businessId}/declarations?year=${year}`).then(setList, (e) => setError(e.message));
  useEffect(() => {
    setList(undefined);
    setError(undefined);
    setRefund(false);
    setReference('');
    setFiledOn(kosovoToday());
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessId, kind, year, month]);

  const mine = (list ?? []).filter((d) => d.kind === kind && d.month === month);
  const filed = mine.find((d) => d.status === 'filed');
  const cancelled = mine.filter((d) => d.status === 'cancelled');
  const ended = kosovoToday() > lastDay(year, month);
  const mayFile = can(FILE_PERM[kind]);

  async function file() {
    setBusy(true);
    setError(undefined);
    try {
      await api(`/businesses/${businessId}/declarations`, {
        method: 'POST', json: { kind, year, month, filedOn, reference: reference || null, refundRequested: refund },
      });
      await load();
      onChange?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function cancel(id: string) {
    const reason = window.prompt('Pse anulohet shënimi? (p.sh. u dorëzua deklaratë korrigjuese, ose u shënua gabimisht)');
    if (!reason) return;
    setBusy(true);
    setError(undefined);
    try {
      await api(`/businesses/${businessId}/declarations/${id}/cancel`, { method: 'POST', json: { reason } });
      await load();
      onChange?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!list && !error) return null;
  return (
    <div className={`card py-4 text-sm ${filed ? (changedSinceFiling ? 'border-amber-300 bg-amber-50' : 'border-green-200 bg-green-50') : ''}`}>
      {filed ? (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <p className="font-medium text-green-900">
              ✓ Deklarata është dorëzuar më <span className="tabular-nums">{filed.filedOn}</span>
              {filed.reference && <> · nr. <span className="tabular-nums">{filed.reference}</span></>}
            </p>
            <p className="text-slate-700">
              Për pagesë: <span className="num font-medium">{eur(filed.amount)} €</span>
              {kind === 'vat' && Number(filed.carriedOut) > 0 && <> · tepricë që bartet: <span className="num font-medium">{eur(filed.carriedOut)} €</span></>}
              {kind === 'vat' && filed.refundRequested && <> · teprica u kërkua të kthehet (nuk bartet)</>}
              {filed.snapshot.overridden && <> · me shifra të futura me dorë</>}
            </p>
            <p className="text-xs text-slate-500">Shënuar nga {filed.filedByName}</p>
            {changedSinceFiling && (
              <p className="font-medium text-amber-900">
                Shifrat e muajit kanë ndryshuar pas dorëzimit. Nëse ndryshimi është i saktë, dorëzo deklaratë korrigjuese në EDI,
                pastaj anulo këtë shënim dhe shëno deklaratën e re.
              </p>
            )}
          </div>
          {mayFile && <button className="btn-secondary" disabled={busy} onClick={() => cancel(filed.id)}>Anulo shënimin</button>}
          <div className="w-full border-t border-green-200 pt-3">
            <Attachments compact businessId={businessId} entity="declaration" entityId={filed.id} title="Konfirmimi nga EDI dhe dokumente të tjera" />
          </div>
        </div>
      ) : !ended ? (
        <p className="text-slate-600">Deklarata e këtij muaji dorëzohet pasi të mbarojë muaji.</p>
      ) : (
        <div className="space-y-3">
          <p className="font-medium text-slate-800">Deklarata nuk është shënuar si e dorëzuar</p>
          <p className="text-slate-600">
            Pasi ta dorëzosh në EDI të ATK-së, shënoje këtu: paneli e quan afatin të kryer dhe ruhen shifrat e dorëzuara
            {kind === 'vat' ? '; teprica bartet në muajin pasues nga kjo deklaratë' : ''}.
          </p>
          {disabledReason ? (
            <p className="text-amber-800">{disabledReason}</p>
          ) : mayFile ? (
            <div className="flex flex-wrap items-end gap-3">
              <label className="block">
                <span className="mb-1 block text-xs text-slate-500">Data e dorëzimit</span>
                <input className="input max-w-40" type="date" value={filedOn} max={kosovoToday()} onChange={(e) => setFiledOn(e.target.value)} />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs text-slate-500">Nr. i konfirmimit nga EDI (opsional)</span>
                <input className="input max-w-56" value={reference} onChange={(e) => setReference(e.target.value)} />
              </label>
              {kind === 'vat' && Number(credit ?? 0) > 0 && (
                <label className="flex items-center gap-2 pb-2">
                  <input type="checkbox" checked={refund} onChange={(e) => setRefund(e.target.checked)} />
                  Kërkoj rimbursimin e tepricës ({eur(credit!)} €) në vend të bartjes
                </label>
              )}
              <button className="btn" disabled={busy || !filedOn} onClick={file}>Shëno si të dorëzuar</button>
            </div>
          ) : (
            <p className="text-slate-500">Roli juaj nuk lejon shënimin e deklaratës.</p>
          )}
        </div>
      )}
      {cancelled.length > 0 && (
        <p className="mt-2 text-xs text-slate-500">
          Shënime të anuluara: {cancelled.map((d) => `${d.filedOn}${d.reference ? ` (nr. ${d.reference})` : ''}`).join(', ')}
        </p>
      )}
      {error && <p className="mt-2 rounded-md bg-red-50 p-2 text-red-700">{error}</p>}
    </div>
  );
}
