'use client';

import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { api, eur, type Account, type InvoiceSummary } from '@/lib/api';
import { useBusiness } from '@/components/business-context';

type Declaration = {
  id: string;
  status: 'posted' | 'cancelled';
  number: string;
  date: string;
  customsValue: string;
  duty: string;
  excise: string;
  vatBase18: string;
  vat18: string;
  vatBase8: string;
  vat8: string;
  total: string;
  purchaseInvoiceId: string | null;
  invoiceNumber: string | null;
  supplierName: string | null;
  notes: string | null;
};

const today = () => new Date().toISOString().slice(0, 10);
/** Shuma në cent nga teksti i përdoruesit (pranon presje dhjetore). */
const cents = (v: string) => {
  const m = (v || '0').trim().replace(',', '.').match(/^(\d*)(?:\.(\d{0,2}))?/);
  return m ? Number(m[1] || 0) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : 0;
};
/** TVSH e pritur nga baza, me rrumbullakim gjysmë lart, si API. */
const expectedVat = (base: string, rate: number) => Math.floor((cents(base) * rate * 2 + 100) / 200);
const fromCents = (c: number) => (c / 100).toFixed(2);

const EMPTY = { number: '', date: today(), purchaseInvoiceId: '', customsValue: '', duty: '', excise: '', vatBase18: '', vat18: '', vatBase8: '', vat8: '', notes: '' };

function Imports() {
  const { businessId } = useParams<{ businessId: string }>();
  const preselect = useSearchParams().get('invoice');
  const business = useBusiness();
  const can = (p: string) => business?.access?.permissions.includes(p) ?? false;

  const [rows, setRows] = useState<Declaration[]>();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [invoices, setInvoices] = useState<InvoiceSummary[]>([]);
  const [show, setShow] = useState(false);
  const [f, setF] = useState(EMPTY);
  const [costAccountId, setCost] = useState('');
  const [creditAccountId, setCredit] = useState('');
  const [vatTouched, setVatTouched] = useState({ v18: false, v8: false });
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [d, a, i] = await Promise.all([
      api<Declaration[]>(`/businesses/${businessId}/customs`),
      api<Account[]>(`/businesses/${businessId}/accounts`),
      api<InvoiceSummary[]>(`/businesses/${businessId}/invoices?kind=purchase&status=issued`),
    ]);
    setRows(d);
    setAccounts(a);
    setInvoices(i);
  }, [businessId]);

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  useEffect(() => {
    if (preselect) {
      setShow(true);
      setF((x) => ({ ...x, purchaseInvoiceId: preselect }));
    }
  }, [preselect]);

  const costAccounts = useMemo(
    () => accounts.filter((a) => a.isPostable && a.isActive && (a.type === 'expense' || (a.type === 'asset' && /^1[356]/.test(a.code) && a.code !== '1690'))),
    [accounts],
  );
  const creditAccounts = useMemo(
    () => accounts.filter((a) => a.isPostable && a.isActive && ((a.type === 'asset' && /^11/.test(a.code)) || a.code === '2150')),
    [accounts],
  );
  useEffect(() => {
    if (!costAccountId) setCost(costAccounts.find((a) => a.code === '1300')?.id ?? costAccounts[0]?.id ?? '');
    if (!creditAccountId) setCredit(creditAccounts.find((a) => a.code === '2150')?.id ?? creditAccounts[0]?.id ?? '');
  }, [costAccounts, creditAccounts, costAccountId, creditAccountId]);

  // Baza e TVSH-së zakonisht = vlera doganore + dogana + akciza; TVSH plotësohet nga baza derisa përdoruesi ta ndryshojë.
  function set<K extends keyof typeof EMPTY>(k: K, v: string) {
    setF((x) => {
      const n = { ...x, [k]: v };
      if (k === 'customsValue' || k === 'duty' || k === 'excise') {
        const base = cents(n.customsValue) + cents(n.duty) + cents(n.excise);
        if (!x.vatBase8) n.vatBase18 = base ? fromCents(base) : '';
      }
      if (!vatTouched.v18) n.vat18 = n.vatBase18 ? fromCents(expectedVat(n.vatBase18, 18)) : '';
      if (!vatTouched.v8) n.vat8 = n.vatBase8 ? fromCents(expectedVat(n.vatBase8, 8)) : '';
      return n;
    });
  }

  const total = cents(f.duty) + cents(f.excise) + cents(f.vat18) + cents(f.vat8);
  const warn18 = f.vatBase18 && Math.abs(cents(f.vat18) - expectedVat(f.vatBase18, 18)) > 100;
  const warn8 = f.vatBase8 && Math.abs(cents(f.vat8) - expectedVat(f.vatBase8, 8)) > 100;

  async function save() {
    setBusy(true);
    setError(undefined);
    try {
      await api(`/businesses/${businessId}/customs`, {
        method: 'POST',
        json: { ...f, purchaseInvoiceId: f.purchaseInvoiceId || null, costAccountId, creditAccountId },
      });
      setF({ ...EMPTY, date: f.date });
      setVatTouched({ v18: false, v8: false });
      setShow(false);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function cancel(d: Declaration) {
    const date = prompt(`Anulo deklaratën ${d.number}? Data e anulimit (VVVV-MM-DD):`, d.date);
    if (!date) return;
    setError(undefined);
    try {
      await api(`/businesses/${businessId}/customs/${d.id}/cancel`, { method: 'POST', json: { date } });
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const field = (k: keyof typeof EMPTY, label: string, extra?: React.InputHTMLAttributes<HTMLInputElement>) => (
    <div>
      <label className="label" htmlFor={k}>{label}</label>
      <input id={k} className="input num" inputMode="decimal" value={f[k]} onChange={(e) => set(k, e.target.value)} {...extra} />
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Importi · deklaratat doganore</h1>
          <p className="text-sm text-slate-500">
            Fatura e furnitorit të huaj regjistrohet te <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/purchases`}>Blerjet</Link> me TVSH 0%.
            Këtu hyn TVSH e paguar në doganë, që zbritet në muajin e deklaratës, bashkë me doganën dhe akcizën.
          </p>
        </div>
        {can('invoices.issue') && <button className="btn" onClick={() => setShow((s) => !s)}>{show ? 'Mbyll' : 'Deklaratë e re'}</button>}
      </div>

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {show && (
        <div className="card space-y-5">
          <div className="grid gap-4 md:grid-cols-4">
            <div>
              <label className="label" htmlFor="number">Nr. i deklaratës (DUD)</label>
              <input id="number" className="input" value={f.number} onChange={(e) => set('number', e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="date">Data e deklaratës</label>
              <input id="date" className="input" type="date" value={f.date} onChange={(e) => set('date', e.target.value)} />
            </div>
            <div className="md:col-span-2">
              <label className="label" htmlFor="inv">Fatura e furnitorit (opsionale)</label>
              <select id="inv" className="input" value={f.purchaseInvoiceId} onChange={(e) => set('purchaseInvoiceId', e.target.value)}>
                <option value="">—</option>
                {invoices.map((i) => <option key={i.id} value={i.id}>{i.number} · {i.partnerName} · {eur(i.total)} €</option>)}
              </select>
            </div>
          </div>
          <div className="grid gap-4 md:grid-cols-4">
            {field('customsValue', 'Vlera doganore e mallit')}
            {field('duty', 'Dogana')}
            {field('excise', 'Akciza')}
            <div>
              <label className="label" htmlFor="cost">Dogana dhe akciza në</label>
              <select id="cost" className="input" value={costAccountId} onChange={(e) => setCost(e.target.value)}>
                {costAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
              </select>
            </div>
          </div>
          <div className="grid gap-4 md:grid-cols-4">
            {field('vatBase18', 'Baza e TVSH 18%')}
            <div>
              <label className="label" htmlFor="vat18">TVSH 18%</label>
              <input id="vat18" className={`input num ${warn18 ? 'border-amber-500' : ''}`} inputMode="decimal" value={f.vat18}
                onChange={(e) => { setVatTouched((t) => ({ ...t, v18: true })); setF((x) => ({ ...x, vat18: e.target.value })); }} />
            </div>
            {field('vatBase8', 'Baza e TVSH 8%')}
            <div>
              <label className="label" htmlFor="vat8">TVSH 8%</label>
              <input id="vat8" className={`input num ${warn8 ? 'border-amber-500' : ''}`} inputMode="decimal" value={f.vat8}
                onChange={(e) => { setVatTouched((t) => ({ ...t, v8: true })); setF((x) => ({ ...x, vat8: e.target.value })); }} />
            </div>
          </div>
          {(warn18 || warn8) && (
            <p className="text-sm text-amber-800">TVSH ndryshon më shumë se 1 € nga baza × norma. Kontrollo shumat në deklaratë.</p>
          )}
          <div className="flex flex-wrap items-end gap-4">
            <div className="w-72">
              <label className="label" htmlFor="credit">Paguar nga</label>
              <select id="credit" className="input" value={creditAccountId} onChange={(e) => setCredit(e.target.value)}>
                {creditAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
              </select>
            </div>
            <div className="min-w-64 flex-1">
              <label className="label" htmlFor="notes">Shënim</label>
              <input id="notes" className="input" value={f.notes} onChange={(e) => set('notes', e.target.value)} />
            </div>
            <p className="text-sm">Gjithsej në doganë: <span className="text-lg font-semibold tabular-nums">{eur(total / 100)} €</span></p>
            <button className="btn" disabled={busy || !f.number || total <= 0} onClick={save}>Regjistro deklaratën</button>
          </div>
        </div>
      )}

      <div className="card overflow-x-auto p-0">
        <table className="table min-w-[900px]">
          <thead>
            <tr>
              <th className="w-28">Data</th>
              <th>Nr. DUD</th>
              <th>Fatura e furnitorit</th>
              <th className="num">Dogana + akciza</th>
              <th className="num">Baza e TVSH</th>
              <th className="num">TVSH</th>
              <th className="num">Gjithsej</th>
              <th className="w-24" />
            </tr>
          </thead>
          <tbody>
            {rows?.map((d) => (
              <tr key={d.id} className={d.status === 'cancelled' ? 'text-slate-400' : ''}>
                <td className="tabular-nums">{d.date}</td>
                <td>{d.number}{d.status === 'cancelled' && <span className="ml-2 rounded bg-slate-200 px-2 py-0.5 text-xs text-slate-600">Anuluar</span>}</td>
                <td>
                  {d.purchaseInvoiceId ? (
                    <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/invoices/${d.purchaseInvoiceId}`}>{d.invoiceNumber} · {d.supplierName}</Link>
                  ) : '—'}
                </td>
                <td className="num">{eur(Number(d.duty) + Number(d.excise))}</td>
                <td className="num">{eur(Number(d.vatBase18) + Number(d.vatBase8))}</td>
                <td className="num">{eur(Number(d.vat18) + Number(d.vat8))}</td>
                <td className="num font-medium">{eur(d.total)}</td>
                <td className="text-right">
                  {d.status === 'posted' && can('invoices.issue') && (
                    <button className="text-sm text-slate-500 hover:text-red-700" onClick={() => cancel(d)}>Anulo</button>
                  )}
                </td>
              </tr>
            ))}
            {rows?.length === 0 && <tr><td colSpan={8} className="text-center text-slate-500">Nuk ka deklarata doganore.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function ImportsPage() {
  return (
    <Suspense>
      <Imports />
    </Suspense>
  );
}
