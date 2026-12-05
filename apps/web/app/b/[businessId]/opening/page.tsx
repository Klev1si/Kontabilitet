'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, eur, type Account, type InvoiceKind, type OpeningBalance, type OpeningInvoice, type Partner } from '@/lib/api';
import { useBusiness } from '@/components/business-context';

type Line = { key: number; accountId: string; debit: string; credit: string };
type Inv = OpeningInvoice & { key: number };

/** Shuma në cent nga teksti (pranon 1.234,50 dhe 1234.50); 0 kur është bosh, NaN kur nuk lexohet. */
const cents = (raw: string) => {
  let s = (raw ?? '').trim().replace(/\s/g, '');
  if (!s) return 0;
  if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  if (!/^\d+(\.\d{0,2})?$/.test(s)) return NaN;
  const [i, d = ''] = s.split('.');
  return Number(i) * 100 + Number(d.padEnd(2, '0'));
};
const fromCents = (c: number) => (c / 100).toFixed(2);
const CONTROL = ['1200', '2100'];
/** Llogaritë që zakonisht kanë saldo në fillim; shfaqen si rreshta bosh në draftin e ri. */
const SUGGESTED = ['1100', '1110', '1300', '1600', '1690', '1400', '2200', '2300', '2500', '3100', '3200'];
const RETAINED = '3200';

let seq = 0;
const k = () => ++seq;

export default function OpeningPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const business = useBusiness();
  const can = business?.access?.permissions.includes('opening.manage') ?? false;

  const [ob, setOb] = useState<OpeningBalance>();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [date, setDate] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [invs, setInvs] = useState<Inv[]>([]);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);

  const apply = useCallback((o: OpeningBalance, accs: Account[]) => {
    setOb(o);
    const byCode = new Map(accs.map((a) => [a.code, a]));
    setDate(o.date ?? o.firstEntryDate ?? `${new Date().getFullYear()}-01-01`);
    setLines(
      o.status === 'none'
        ? SUGGESTED.flatMap((c) => (byCode.get(c)?.isPostable ? [{ key: k(), accountId: byCode.get(c)!.id, debit: '', credit: '' }] : []))
        : o.lines.map((l) => ({ key: k(), accountId: l.accountId, debit: Number(l.debit) ? l.debit : '', credit: Number(l.credit) ? l.credit : '' })),
    );
    setInvs(o.invoices.map((i) => ({ ...i, key: k() })));
    setDirty(false);
  }, []);

  const load = useCallback(async () => {
    const [o, a, p] = await Promise.all([
      api<OpeningBalance>(`/businesses/${businessId}/opening`),
      api<Account[]>(`/businesses/${businessId}/accounts`),
      api<Partner[]>(`/businesses/${businessId}/partners`),
    ]);
    setAccounts(a);
    setPartners(p);
    apply(o, a);
  }, [businessId, apply]);

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const choosable = useMemo(
    () => accounts.filter((a) => a.isPostable && a.isActive && !CONTROL.includes(a.code)).sort((a, b) => a.code.localeCompare(b.code)),
    [accounts],
  );
  const posted = ob?.status === 'posted';
  const editable = can && !posted;

  const sum = (kind: InvoiceKind) => invs.filter((i) => i.kind === kind).reduce((s, i) => s + (cents(i.amount) || 0), 0);
  const sales = sum('sales');
  const purchases = sum('purchase');
  const debit = lines.reduce((s, l) => s + (cents(l.debit) || 0), 0) + sales;
  const credit = lines.reduce((s, l) => s + (cents(l.credit) || 0), 0) + purchases;
  const diff = debit - credit;
  const badAmount = lines.some((l) => Number.isNaN(cents(l.debit)) || Number.isNaN(cents(l.credit)) || (cents(l.debit) > 0 && cents(l.credit) > 0))
    || invs.some((i) => !(cents(i.amount) > 0) || !i.partnerId || !i.number.trim() || !i.issueDate);

  const change = <T,>(set: React.Dispatch<React.SetStateAction<T[]>>) => (key: number, patch: Partial<T>) => {
    setDirty(true);
    set((xs) => xs.map((x) => ((x as { key: number }).key === key ? { ...x, ...patch } : x)));
  };
  const setLine = change(setLines);
  const setInv = change(setInvs);

  function balanceToRetained() {
    const acc = accounts.find((a) => a.code === RETAINED);
    if (!acc) return;
    setDirty(true);
    setLines((xs) => {
      const cur = xs.find((l) => l.accountId === acc.id);
      const curNet = cur ? (cents(cur.credit) || 0) - (cents(cur.debit) || 0) : 0;
      const net = curNet + diff; // kredi pozitive
      const next = { debit: net < 0 ? fromCents(-net) : '', credit: net > 0 ? fromCents(net) : '' };
      return cur ? xs.map((l) => (l === cur ? { ...l, ...next } : l)) : [...xs, { key: k(), accountId: acc.id, ...next }];
    });
  }

  const body = () => ({
    date,
    lines: lines
      .filter((l) => l.accountId && (cents(l.debit) > 0 || cents(l.credit) > 0))
      .map((l) => ({ accountId: l.accountId, debit: fromCents(cents(l.debit) || 0), credit: fromCents(cents(l.credit) || 0) })),
    invoices: invs.map(({ key: _k, ...i }) => ({ ...i, number: i.number.trim(), dueDate: i.dueDate || null, amount: fromCents(cents(i.amount)) })),
  });

  async function run(fn: () => Promise<OpeningBalance>, msg: string) {
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      apply(await fn(), accounts);
      setNotice(msg);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const save = () => run(() => api(`/businesses/${businessId}/opening`, { method: 'PUT', json: body() }), 'Drafti u ruajt.');
  const post = () => {
    if (!confirm(`Të postohet gjendja fillestare më ${date}? Pas postimit, regjistrimet nuk mund të kenë datë para saj.`)) return;
    void run(async () => {
      await api(`/businesses/${businessId}/opening`, { method: 'PUT', json: body() });
      return api(`/businesses/${businessId}/opening/post`, { method: 'POST' });
    }, 'Gjendja fillestare u postua.');
  };
  const reopen = () => {
    if (!confirm('Të rihapet gjendja fillestare? Regjistrimi stornohet dhe faturat fillestare anulohen; pas ndryshimit e poston sërish.')) return;
    void run(() => api(`/businesses/${businessId}/opening/reopen`, { method: 'POST' }), 'Gjendja u rihap. Ndrysho dhe postoje sërish.');
  };

  async function newPartner(kind: InvoiceKind, key: number) {
    const name = prompt(kind === 'sales' ? 'Emri i klientit:' : 'Emri i furnitorit:');
    if (!name?.trim()) return;
    try {
      const p = await api<Partner>(`/businesses/${businessId}/partners`, {
        method: 'POST', json: { name: name.trim(), isCustomer: kind === 'sales', isSupplier: kind === 'purchase' },
      });
      setPartners((ps) => [...ps, p].sort((a, b) => a.name.localeCompare(b.name)));
      setInv(key, { partnerId: p.id });
    } catch (err) {
      setError((err as Error).message);
    }
  }

  if (!ob) return error ? <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p> : null;

  const paidById = new Map(ob.paid.map((p) => [p.number, p.paid]));
  const invoiceSection = (kind: InvoiceKind) => {
    const rows = invs.filter((i) => i.kind === kind);
    const options = partners.filter((p) => (kind === 'sales' ? p.isCustomer : p.isSupplier));
    return (
      <section className="card space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-medium">{kind === 'sales' ? 'Faturat e papaguara të klientëve' : 'Faturat e papaguara ndaj furnitorëve'}</h2>
          <p className="text-sm text-slate-500">
            Bashkë: <span className="font-medium tabular-nums text-slate-800">{eur(sum(kind) / 100)} €</span> → {kind === 'sales' ? '1200 Klientët (debi)' : '2100 Furnitorët (kredi)'}
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="table min-w-[760px]">
            <thead>
              <tr>
                <th>{kind === 'sales' ? 'Klienti' : 'Furnitori'}</th>
                <th className="w-40">Nr. i faturës</th>
                <th className="w-40">Data</th>
                <th className="w-40">Afati</th>
                <th className="w-36 num">Shuma e papaguar</th>
                <th className="w-8" />
              </tr>
            </thead>
            <tbody>
              {rows.map((i) => (
                <tr key={i.key}>
                  <td>
                    {editable ? (
                      <div className="flex gap-2">
                        <select aria-label="Partneri" className="input min-w-0 flex-1 py-1" value={i.partnerId} onChange={(e) => setInv(i.key, { partnerId: e.target.value })}>
                          <option value="">Zgjidh…</option>
                          {options.map((p) => <option key={p.id} value={p.id}>{p.name}{p.nui ? ` · ${p.nui}` : ''}</option>)}
                        </select>
                        <button className="shrink-0 text-xs text-blue-700 hover:underline" onClick={() => newPartner(kind, i.key)}>+ i ri</button>
                      </div>
                    ) : partners.find((p) => p.id === i.partnerId)?.name}
                  </td>
                  <td>{editable ? <input aria-label="Numri" className="input py-1" value={i.number} onChange={(e) => setInv(i.key, { number: e.target.value })} /> : i.number}</td>
                  <td>{editable ? <input aria-label="Data" type="date" className="input py-1" max={date} value={i.issueDate} onChange={(e) => setInv(i.key, { issueDate: e.target.value })} /> : i.issueDate}</td>
                  <td>{editable ? <input aria-label="Afati" type="date" className="input py-1" value={i.dueDate ?? ''} onChange={(e) => setInv(i.key, { dueDate: e.target.value || null })} /> : (i.dueDate ?? '—')}</td>
                  <td className="num">
                    {editable
                      ? <input aria-label="Shuma" className="input num py-1" inputMode="decimal" value={i.amount} onChange={(e) => setInv(i.key, { amount: e.target.value })} />
                      : <>{eur(i.amount)}{paidById.has(i.number) && <div className="text-xs text-green-700">paguar {eur(paidById.get(i.number)!)}</div>}</>}
                  </td>
                  <td>{editable && <button className="text-slate-400 hover:text-red-700" aria-label="Hiqe" onClick={() => { setDirty(true); setInvs((x) => x.filter((y) => y.key !== i.key)); }}>×</button>}</td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={6} className="text-center text-sm text-slate-500">Asnjë faturë e papaguar.</td></tr>}
            </tbody>
          </table>
        </div>
        {editable && (
          <button className="btn-secondary px-3 py-1 text-sm" onClick={() => {
            setDirty(true);
            setInvs((x) => [...x, { key: k(), kind, partnerId: '', number: '', issueDate: '', dueDate: null, amount: '' }]);
          }}>+ Shto faturë</button>
        )}
      </section>
    );
  };

  const control = (code: string, amount: number, side: 'debit' | 'credit') => {
    const a = accounts.find((x) => x.code === code);
    if (!a || !amount) return null;
    return (
      <tr className="bg-slate-50 text-slate-600">
        <td>{a.code} · {a.name} <span className="text-xs">(nga faturat më poshtë)</span></td>
        <td className="num">{side === 'debit' ? eur(amount / 100) : ''}</td>
        <td className="num">{side === 'credit' ? eur(amount / 100) : ''}</td>
        <td />
      </tr>
    );
  };

  return (
    <div className={`space-y-6 ${editable ? 'pb-24' : ''}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-3xl">
          <h1 className="text-2xl font-semibold">Gjendja fillestare</h1>
          <p className="text-sm text-slate-500">
            Saldot e llogarive në ditën kur biznesi fillon në Kontabilist (nga bilanci i fundit ose nga programi i vjetër), dhe faturat që ishin
            ende të papaguara. Faturat dalin te Shitjet/Blerjet dhe pagesat e tyre përputhen te Banka; nuk hyjnë në librat e TVSH-së.
          </p>
        </div>
        {posted && (
          <div className="flex items-center gap-3">
            <span className="rounded bg-green-100 px-2 py-1 text-sm text-green-800">Postuar më {ob.date}</span>
            <Link className="text-sm text-blue-700 hover:underline" href={`/b/${businessId}/journal`}>regjistrimi</Link>
            {can && <button className="btn-secondary" disabled={busy} onClick={reopen}>Rihap për ndryshim</button>}
          </div>
        )}
      </div>

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {notice && <p className="rounded-md bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      {!can && !posted && <p className="rounded-md bg-slate-100 p-3 text-sm text-slate-600">Gjendjen fillestare e poston kontabilisti kryesor.</p>}

      <section className="card space-y-3">
        <div className="flex flex-wrap items-end gap-4">
          <div className="w-48">
            <label className="label" htmlFor="odate">Data e gjendjes</label>
            <input id="odate" type="date" className="input" disabled={!editable} max={ob.firstEntryDate ?? undefined} value={date}
              onChange={(e) => { setDirty(true); setDate(e.target.value); }} />
          </div>
          <p className="pb-2 text-sm text-slate-500">
            Zakonisht 1 janari, ose dita e parë e muajit kur nis puna këtu.
            {ob.firstEntryDate && !posted && <> Regjistrimi i parë është më {ob.firstEntryDate}, prandaj data nuk mund të jetë pas saj.</>}
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="table min-w-[640px]">
            <thead>
              <tr><th>Llogaria</th><th className="w-40 num">Debi</th><th className="w-40 num">Kredi</th><th className="w-8" /></tr>
            </thead>
            <tbody>
              {lines.map((l) => {
                const both = cents(l.debit) > 0 && cents(l.credit) > 0;
                return (
                  <tr key={l.key}>
                    <td>
                      {editable ? (
                        <select aria-label="Llogaria" className="input py-1" value={l.accountId} onChange={(e) => setLine(l.key, { accountId: e.target.value })}>
                          <option value="">Zgjidh llogarinë…</option>
                          {choosable.map((a) => (
                            <option key={a.id} value={a.id} disabled={a.id !== l.accountId && lines.some((x) => x.accountId === a.id)}>{a.code} · {a.name}</option>
                          ))}
                        </select>
                      ) : <>{byId.get(l.accountId)?.code} · {byId.get(l.accountId)?.name}</>}
                    </td>
                    {(['debit', 'credit'] as const).map((side) => (
                      <td key={side} className="num">
                        {editable
                          ? <input aria-label={side === 'debit' ? 'Debi' : 'Kredi'} className={`input num py-1 ${both || Number.isNaN(cents(l[side])) ? 'border-red-500' : ''}`}
                              inputMode="decimal" value={l[side]} onChange={(e) => setLine(l.key, { [side]: e.target.value })} />
                          : (cents(l[side]) ? eur(l[side]) : '')}
                      </td>
                    ))}
                    <td>{editable && <button className="text-slate-400 hover:text-red-700" aria-label="Hiqe" onClick={() => { setDirty(true); setLines((x) => x.filter((y) => y.key !== l.key)); }}>×</button>}</td>
                  </tr>
                );
              })}
              {control('1200', sales, 'debit')}
              {control('2100', purchases, 'credit')}
            </tbody>
          </table>
        </div>
        {editable && (
          <button className="btn-secondary px-3 py-1 text-sm" onClick={() => { setDirty(true); setLines((x) => [...x, { key: k(), accountId: '', debit: '', credit: '' }]); }}>
            + Shto llogari
          </button>
        )}
        <p className="text-xs text-slate-500">
          Asetet (arka, banka, stoqet, pajisjet) në debi; amortizimi i akumuluar, detyrimet dhe kapitali në kredi. 1200 dhe 2100 nuk shkruhen këtu:
          dalin nga faturat e papaguara më poshtë.
        </p>
      </section>

      {invoiceSection('sales')}
      {invoiceSection('purchase')}

      {editable && (
      <div className="fixed inset-x-0 bottom-0 border-t border-slate-200 bg-white/95 backdrop-blur print:hidden">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-6 py-3 text-sm">
          <span>Debi <span className="font-medium tabular-nums">{eur(debit / 100)}</span></span>
          <span>Kredi <span className="font-medium tabular-nums">{eur(credit / 100)}</span></span>
          <span className={diff === 0 ? 'text-green-700' : 'text-amber-700'}>
            {diff === 0 ? '✓ Balancon' : `Diferenca ${eur(Math.abs(diff) / 100)} (${diff > 0 ? 'mungon kredi' : 'mungon debi'})`}
          </span>
          {diff !== 0 && accounts.some((a) => a.code === RETAINED) && (
            <button className="text-blue-700 hover:underline" onClick={balanceToRetained}>Diferencën në 3200 Fitimi i mbajtur</button>
          )}
          <span className="ml-auto flex items-center gap-2">
              {dirty && <span className="text-xs text-slate-500">Ndryshime pa ruajtur</span>}
              <button className="btn-secondary" disabled={busy || !date} onClick={save}>Ruaj draftin</button>
              <button className="btn" disabled={busy || !date || diff !== 0 || badAmount || debit === 0} onClick={post}>Posto gjendjen fillestare</button>
            </span>
        </div>
      </div>
      )}
    </div>
  );
}
