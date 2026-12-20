'use client';

import { FarmerAllocation, paymentAllocation, type Allocation as Alloc } from '@/components/farmer-allocation';

import { useMemo, useState } from 'react';
import { eur, type Account, type BankAccount, type BankTransaction, type OpenInvoice } from '@/lib/api';


type Line = { accountId: string; amount: string; memo: string };
export type MatchBody = { allocations: ReturnType<typeof paymentAllocation>[]; lines: { accountId: string; amount: string; memo?: string }[] };

/** Shuma në cent nga teksti (pranon presje dhjetore); NaN nëse nuk është shumë e vlefshme. */
const cents = (v: string) => {
  const s = v.trim().replace(/\s/g, '').replace(',', '.');
  if (!/^\d+(\.\d{0,2})?$/.test(s)) return NaN;
  const [i, d = ''] = s.split('.');
  return Number(i) * 100 + Number(d.padEnd(2, '0'));
};
const fromCents = (c: number) => (c / 100).toFixed(2);

/** Llogaritë që përdoren më shpesh pa faturë, sipas drejtimit të parasë. */
const QUICK_OUT = [
  ['5600', 'Tarifë bankare'], ['2150', 'Doganë'], ['2200', 'TVSH për ATK'], ['2300', 'Paga'], ['2310', 'Tatim në paga'], ['2320', 'Trust'], ['1100', 'Tërheqje në arkë'],
] as const;
const QUICK_IN = [['1100', 'Depozitë nga arka'], ['3100', 'Kapital i pronarit'], ['2500', 'Kredi'], ['4900', 'Të hyra të tjera']] as const;

export function MatchPanel({ tx, bank, open, accounts, onSubmit, onCancel }: {
  tx: BankTransaction; bank: BankAccount; open: OpenInvoice[]; accounts: Account[];
  onSubmit: (body: MatchBody) => Promise<void>; onCancel: () => void;
}) {
  const inflow = Number(tx.amount) > 0;
  const target = Math.abs(Math.round(Number(tx.amount) * 100));
  const candidates = useMemo(() => open.filter((i) => i.kind === (inflow ? 'sales' : 'purchase')), [open, inflow]);
  const byId = useMemo(() => new Map(open.map((i) => [i.id, i])), [open]);
  const postable = useMemo(
    () => accounts.filter((a) => a.isPostable && a.isActive && a.id !== bank.ledgerAccountId).sort((a, b) => a.code.localeCompare(b.code)),
    [accounts, bank.ledgerAccountId],
  );

  // Sugjerimi i parë (ose grupi i faturave) plotësohet vetë: sa mbetet, por jo më shumë se transaksioni.
  const [allocs, setAllocs] = useState<Alloc[]>(() => {
    const top = tx.suggestions[0];
    if (!top) return [];
    if (top.group) return tx.suggestions.filter((s) => s.group).map((s) => ({ invoiceId: s.invoiceId, amount: s.remaining }));
    return [{ invoiceId: top.invoiceId, amount: fromCents(Math.min(target, Math.round(Number(top.remaining) * 100))) }];
  });
  const [lines, setLines] = useState<Line[]>([]);
  const [busy, setBusy] = useState(false);

  const payments = allocs.map(a => paymentAllocation(a, cents(a.amount)));
  const used = [...payments, ...lines].reduce((s, x) => s + (cents(x.amount) || 0), 0);
  const left = target - used;
  const invalid = allocs.some((a, i) => (byId.get(a.invoiceId)?.farmerCandidate && !a.treatment) ||
    (a.treatment === 'tax' && !/^\d{1,12}\.\d{2}$/.test(payments[i].farmerGross ?? ''))) || [...allocs, ...lines].some((x) => !(cents(x.amount) > 0)) || lines.some((l) => !l.accountId);
  const over = allocs.find((a) => cents(a.amount) > Math.round(Number(byId.get(a.invoiceId)?.remaining ?? 0) * 100));

  const addInvoice = (id: string) => {
    const inv = byId.get(id);
    if (!inv || allocs.some((a) => a.invoiceId === id)) return;
    const amt = Math.min(Math.max(left, 0), Math.round(Number(inv.remaining) * 100));
    setAllocs((a) => [...a, { invoiceId: id, amount: amt ? fromCents(amt) : '' }]);
  };
  const addLine = (accountId = '') => setLines((l) => [...l, { accountId, amount: left > 0 ? fromCents(left) : '', memo: '' }]);
  const quick = (inflow ? QUICK_IN : QUICK_OUT)
    .map(([code, label]) => ({ label, account: postable.find((a) => a.code === code) }))
    .filter((q) => q.account);

  async function submit() {
    setBusy(true);
    try {
      await onSubmit({
        allocations: payments,
        lines: lines.map((l) => ({ accountId: l.accountId, amount: fromCents(cents(l.amount)), memo: l.memo.trim() || undefined })),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 p-4">
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-2">
          <h3 className="text-sm font-medium">{inflow ? 'Arkëtim i faturave të shitjes' : 'Pagesë e faturave të blerjes'}</h3>
          {tx.suggestions.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {tx.suggestions.map((s) => (
                <button key={s.invoiceId} disabled={allocs.some((a) => a.invoiceId === s.invoiceId)} onClick={() => addInvoice(s.invoiceId)}
                  title={s.reasons.join(', ')}
                  className="rounded border border-green-300 bg-green-50 px-2 py-1 text-xs text-green-900 hover:bg-green-100 disabled:opacity-40">
                  + {s.number} · {s.partnerName} · mbeten {eur(s.remaining)}
                </button>
              ))}
            </div>
          )}
          {allocs.map((a, k) => {
            const inv = byId.get(a.invoiceId);
            const tooMuch = inv && cents(a.amount) > Math.round(Number(inv.remaining) * 100);
            return (
              <div key={a.invoiceId} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="flex-1 truncate">
                  <span className="font-medium">{inv?.number}</span> · {inv?.partnerName}
                  <span className="text-xs text-slate-500"> · {inv?.issueDate} · mbeten {inv && eur(inv.remaining)}</span>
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
          <select className="input py-1 text-sm" value="" onChange={(e) => addInvoice(e.target.value)} aria-label="Shto faturë">
            <option value="">+ Shto faturë {inflow ? 'shitjeje' : 'blerjeje'} të papaguar…</option>
            {candidates.filter((i) => !allocs.some((a) => a.invoiceId === i.id)).map((i) => (
              <option key={i.id} value={i.id}>{i.number} · {i.partnerName} · {i.issueDate} · mbeten {eur(i.remaining)}</option>
            ))}
          </select>
          {candidates.length === 0 && <p className="text-xs text-slate-500">Nuk ka fatura {inflow ? 'shitjeje' : 'blerjeje'} të papaguara.</p>}
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-medium">Ose në një llogari (pa faturë)</h3>
          <div className="flex flex-wrap gap-2">
            {quick.map((q) => (
              <button key={q.account!.id} onClick={() => addLine(q.account!.id)}
                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs hover:bg-slate-100">
                + {q.label} <span className="text-slate-400">{q.account!.code}</span>
              </button>
            ))}
            <button onClick={() => addLine()} className="rounded border border-dashed border-slate-300 px-2 py-1 text-xs hover:bg-slate-100">+ Llogari tjetër</button>
          </div>
          {lines.map((l, k) => (
            <div key={k} className="flex items-center gap-2 text-sm">
              <select aria-label="Llogaria" className="input min-w-0 flex-1 py-1" value={l.accountId}
                onChange={(e) => setLines((x) => x.map((y, i) => (i === k ? { ...y, accountId: e.target.value } : y)))}>
                <option value="">Zgjidh llogarinë…</option>
                {postable.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
              </select>
              <div className="w-32 shrink-0">
                <input aria-label="Shënim" className="input py-1" placeholder="shënim" value={l.memo}
                  onChange={(e) => setLines((x) => x.map((y, i) => (i === k ? { ...y, memo: e.target.value } : y)))} />
              </div>
              <div className="w-28 shrink-0">
                <input aria-label="Shuma" className="input num py-1" inputMode="decimal" value={l.amount}
                  onChange={(e) => setLines((x) => x.map((y, i) => (i === k ? { ...y, amount: e.target.value } : y)))} />
              </div>
              <button className="text-slate-400 hover:text-red-700" aria-label="Hiqe" onClick={() => setLines((x) => x.filter((_, i) => i !== k))}>×</button>
            </div>
          ))}
        </section>
      </div>

      <div className="flex flex-wrap items-center gap-4 border-t border-blue-100 pt-3 text-sm">
        <span>Transaksioni: <span className="font-medium tabular-nums">{eur(target / 100)} €</span></span>
        <span>Përputhur: <span className="tabular-nums">{eur(used / 100)} €</span></span>
        <span className={left === 0 ? 'text-green-700' : 'text-amber-700'}>
          {left === 0 ? '✓ Shuma përputhet' : left > 0 ? `Mbeten ${eur(left / 100)} €` : `Teprohet ${eur(-left / 100)} €`}
        </span>
        {over && <span className="text-red-700">Fatura {byId.get(over.invoiceId)?.number}: shuma kalon sa mbetet për pagesë</span>}
        <span className="ml-auto flex gap-2">
          <button className="btn-secondary" onClick={onCancel}>Mbyll</button>
          <button className="btn" disabled={busy || left !== 0 || invalid || !!over || allocs.length + lines.length === 0} onClick={submit}>
            Përputh dhe regjistro
          </button>
        </span>
      </div>
      <p className="text-xs text-slate-500">
        {inflow
          ? `Regjistrimi: Dt ${bank.ledgerCode} Banka / Kr 1200 Klientët për faturat, ose Kr llogaria e zgjedhur.`
          : `Regjistrimi: Dt 2100 Furnitorët për faturat, ose Dt llogaria e zgjedhur / Kr ${bank.ledgerCode} Banka.`}
      </p>
    </div>
  );
}
