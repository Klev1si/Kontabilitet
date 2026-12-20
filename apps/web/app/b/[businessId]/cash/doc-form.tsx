'use client';

import { FarmerAllocation, paymentAllocation, type Allocation as Alloc } from '@/components/farmer-allocation';

import { useEffect, useMemo, useRef, useState } from 'react';
import { api, eur, CASH_KIND, type Account, type CashDoc, type CashKind, type CashRegister, type Partner } from '@/lib/api';

export type CashOpenInvoice = {
  farmerCandidate?: boolean;
  id: string; kind: 'sales' | 'purchase'; number: string; issueDate: string; total: string; remaining: string; partnerId: string; partnerName: string;
};

/** Shuma në cent nga teksti (1.234,50 ose 1234.50); NaN kur nuk lexohet. */
export const cents = (raw: string) => {
  let s = (raw ?? '').trim().replace(/\s/g, '');
  if (!s) return NaN;
  if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  if (!/^\d+(\.\d{0,2})?$/.test(s)) return NaN;
  const [i, d = ''] = s.split('.');
  return Number(i) * 100 + Number(d.padEnd(2, '0'));
};
const fromCents = (c: number) => (c / 100).toFixed(2);
const BLOCKED = ['1200', '2100', '1400', '2200'];
/** Si në API: pa arkë/bankë (transferet nga Banka), pa klientë/furnitorë pa faturë, pa TVSH. */
const lineAllowed = (a: Account) => a.isPostable && a.isActive && !a.code.startsWith('11') && !BLOCKED.includes(a.code);

const QUICK: Record<CashKind, [string, string][]> = {
  receipt: [['3100', 'Para nga pronari'], ['2500', 'Hua / kredi'], ['4900', 'Të hyra të tjera']],
  payment: [['5900', 'Shpenzime të tjera'], ['5400', 'Komunale'], ['5300', 'Qira'], ['2300', 'Paga'], ['3100', 'Tërheqje e pronarit']],
};


type Line = { accountId: string; amount: string; memo: string };
const today = () => new Date().toISOString().slice(0, 10);

export function CashDocForm({ businessId, register, kind, accounts, partners, open, preselect, onDone, onCancel }: {
  businessId: string; register: CashRegister; kind: CashKind; accounts: Account[]; partners: Partner[]; open: CashOpenInvoice[];
  preselect?: string; onDone: (doc: CashDoc) => void; onCancel: () => void;
}) {
  const invKind = kind === 'receipt' ? 'sales' : 'purchase';
  const [date, setDate] = useState(today());
  const [partnerId, setPartnerId] = useState('');
  const [person, setPerson] = useState('');
  const [description, setDescription] = useState('');
  const [allocs, setAllocs] = useState<Alloc[]>([]);
  const [lines, setLines] = useState<Line[]>([]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const requestId = useRef<string | null>(null);

  const byId = useMemo(() => new Map(open.map((i) => [i.id, i])), [open]);
  const candidates = open.filter((i) => i.kind === invKind && (!partnerId || i.partnerId === partnerId) && !allocs.some((a) => a.invoiceId === i.id));
  const choosable = useMemo(() => accounts.filter(lineAllowed).sort((a, b) => a.code.localeCompare(b.code)), [accounts]);

  function addInvoice(id: string) {
    const inv = byId.get(id);
    if (!inv) return;
    setAllocs((a) => [...a, { invoiceId: id, amount: inv.remaining }]);
    if (!partnerId) setPartnerId(inv.partnerId);
    setDescription((d) => d || `${kind === 'receipt' ? 'Pagesë e faturës' : 'Pagesë për faturën'} ${inv.number}`);
  }
  useEffect(() => {
    if (preselect && byId.has(preselect) && !allocs.length) addInvoice(preselect);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preselect, byId]);

  const payments = allocs.map(a => paymentAllocation(a, cents(a.amount)));
  const total = [...payments, ...lines].reduce((s, x) => s + (cents(x.amount) || 0), 0);
  const balance = Math.round(Number(register.balance) * 100);
  const invalid = allocs.some((a, i) => (byId.get(a.invoiceId)?.farmerCandidate && !a.treatment) ||
    (a.treatment === 'tax' && !/^\d{1,12}\.\d{2}$/.test(payments[i].farmerGross ?? ''))) || [...allocs, ...lines].some((x) => !(cents(x.amount) > 0)) || lines.some((l) => !l.accountId)
    || allocs.some((a) => cents(a.amount) > Math.round(Number(byId.get(a.invoiceId)?.remaining ?? 0) * 100));
  const overdraw = kind === 'payment' && total > balance;
  // Kufiri i parave në dorë me partner (Vendimi Nr. 19/2026, nga 1 qershori 2026); kontrolli i plotë bëhet në server.
  const overLimit = !!partnerId && date >= '2026-06-01' && total > 200000;

  async function save() {
    setBusy(true);
    setError(undefined);
    try {
      const doc = await api<CashDoc>(`/businesses/${businessId}/cash/documents`, {
        method: 'POST',
        json: {
          cashRegisterId: register.id, kind, date, partnerId: partnerId || null, person: person || null, description,
          allocations: payments,
          farmerRequestId: payments.some(p => p.farmerGross != null) ? (requestId.current ??= crypto.randomUUID()) : undefined,
          lines: lines.map((l) => ({ accountId: l.accountId, amount: fromCents(cents(l.amount)), memo: l.memo || undefined })),
        },
      });
      onDone(doc);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const partnerOptions = partners.filter((p) => (kind === 'receipt' ? p.isCustomer : p.isSupplier) || p.id === partnerId);

  return (
    <div className={`card space-y-4 ${kind === 'receipt' ? 'border-green-300' : 'border-red-300'}`}>
      <div className="flex items-baseline justify-between">
        <h2 className="text-lg font-medium">{CASH_KIND[kind]} · {register.name}</h2>
        <span className="text-xs text-slate-500">Numri jepet kur regjistrohet</span>
      </div>
      <div className="grid gap-4 md:grid-cols-4">
        <div>
          <label className="label" htmlFor="cdate">Data</label>
          <input id="cdate" type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="cpartner">{kind === 'receipt' ? 'Klienti' : 'Furnitori'} (opsional)</label>
          <select id="cpartner" className="input" value={partnerId} onChange={(e) => { setPartnerId(e.target.value); setAllocs([]); }}>
            <option value="">—</option>
            {partnerOptions.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="cperson">{kind === 'receipt' ? 'I dorëzoi' : 'I mori'}</label>
          <input id="cperson" className="input" placeholder="emri i personit" value={person} onChange={(e) => setPerson(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="cdesc">Përshkrimi</label>
          <input id="cdesc" className="input" value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-2">
          <h3 className="text-sm font-medium">{kind === 'receipt' ? 'Faturat e shitjes që arkëtohen' : 'Faturat e blerjes që paguhen'}</h3>
          {allocs.map((a, k) => {
            const inv = byId.get(a.invoiceId);
            const tooMuch = inv && cents(a.amount) > Math.round(Number(inv.remaining) * 100);
            return (
              <div key={a.invoiceId} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-medium">{inv?.number}</span> · {inv?.partnerName}
                  <span className="text-xs text-slate-500"> · mbeten {inv && eur(inv.remaining)}</span>
                </span>
                <div className="w-28 shrink-0">
                  <input aria-label={`Shuma për ${inv?.number}`} className={`input num py-1 ${tooMuch ? 'border-red-500' : ''}`} inputMode="decimal" value={a.amount}
                    onChange={(e) => setAllocs((x) => x.map((y, i) => (i === k ? { ...y, amount: e.target.value } : y)))} />
                </div>
                <button className="text-slate-400 hover:text-red-700" aria-label="Hiqe" onClick={() => setAllocs((x) => x.filter((_, i) => i !== k))}>×</button>
                {inv?.farmerCandidate && <FarmerAllocation row={a} cents={cents(a.amount)}
                  onChange={treatment => setAllocs(rows => rows.map((r,i) => i === k ? { ...r, treatment } : r))} />}
              </div>
            );
          })}
          <select className="input py-1 text-sm" value="" aria-label="Shto faturë" onChange={(e) => addInvoice(e.target.value)}>
            <option value="">+ Shto faturë të papaguar{partnerId ? ' të këtij partneri' : ''}…</option>
            {candidates.map((i) => <option key={i.id} value={i.id}>{i.number} · {i.partnerName} · {i.issueDate} · mbeten {eur(i.remaining)}</option>)}
          </select>
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-medium">Ose në një llogari (pa faturë)</h3>
          <div className="flex flex-wrap gap-2">
            {QUICK[kind].map(([code, label]) => {
              const a = choosable.find((x) => x.code === code);
              return a && (
                <button key={code} className="rounded border border-slate-300 bg-white px-2 py-1 text-xs hover:bg-slate-100"
                  onClick={() => setLines((l) => [...l, { accountId: a.id, amount: '', memo: '' }])}>
                  + {label} <span className="text-slate-400">{code}</span>
                </button>
              );
            })}
            <button className="rounded border border-dashed border-slate-300 px-2 py-1 text-xs hover:bg-slate-100"
              onClick={() => setLines((l) => [...l, { accountId: '', amount: '', memo: '' }])}>+ Llogari tjetër</button>
          </div>
          {lines.map((l, k) => (
            <div key={k} className="flex items-center gap-2 text-sm">
              <select aria-label="Llogaria" className="input min-w-0 flex-1 py-1" value={l.accountId}
                onChange={(e) => setLines((x) => x.map((y, i) => (i === k ? { ...y, accountId: e.target.value } : y)))}>
                <option value="">Zgjidh llogarinë…</option>
                {choosable.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
              </select>
              <div className="w-28 shrink-0">
                <input aria-label="Shuma" className="input num py-1" inputMode="decimal" value={l.amount}
                  onChange={(e) => setLines((x) => x.map((y, i) => (i === k ? { ...y, amount: e.target.value } : y)))} />
              </div>
              <button className="text-slate-400 hover:text-red-700" aria-label="Hiqe" onClick={() => setLines((x) => x.filter((_, i) => i !== k))}>×</button>
            </div>
          ))}
          <p className="text-xs text-slate-500">Depozitat dhe tërheqjet nga banka regjistrohen te Banka, nga ekstrakti, që të mos dyfishohen.</p>
        </section>
      </div>

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="flex flex-wrap items-center gap-4 border-t border-slate-200 pt-3 text-sm">
        <span>Shuma e mandatit: <span className="text-lg font-semibold tabular-nums">{eur(total / 100)} €</span></span>
        {kind === 'payment' && (
          <span className={overdraw ? 'text-red-700' : 'text-slate-500'}>Në arkë: {eur(register.balance)} €{overdraw && ' — nuk mjafton'}</span>
        )}
        {overLimit && <span className="text-red-700">Mbi 2.000 € me partner nuk lejohet me para në dorë (Vendimi Nr. 19/2026): paguaj përmes bankës</span>}
        <span className="ml-auto flex gap-2">
          <button className="btn-secondary" onClick={onCancel}>Mbyll</button>
          <button className="btn" disabled={busy || !total || invalid || overdraw || overLimit || description.trim().length < 2 || !date} onClick={save}>
            Regjistro mandatin
          </button>
        </span>
      </div>
    </div>
  );
}
