'use client';

import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { api, eur, qty, type Invoice } from '@/lib/api';
import type { CreditNote } from '@/lib/credit-notes';

const today = () => new Date().toISOString().slice(0, 10);
const r2 = (n: number) => Math.round(n * 100) / 100;

type Row = { selected: boolean; quantity: string; unitPrice: string; extra: string };

function NewCreditNote() {
  const { businessId } = useParams<{ businessId: string }>();
  const invoiceId = useSearchParams().get('invoice');
  const router = useRouter();
  const [inv, setInv] = useState<Invoice>();
  const [warehouses, setWarehouses] = useState<{ id: string; name: string; isDefault: boolean; active: boolean }[]>([]);
  const [returnGoods, setReturnGoods] = useState(true);
  const [issueDate, setIssueDate] = useState(today());
  const [reason, setReason] = useState('');
  const [number, setNumber] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!invoiceId) return;
    api<Invoice>(`/businesses/${businessId}/invoices/${invoiceId}`).then((i) => {
      setInv(i);
      setReturnGoods(i.lines.some((l) => l.itemId));
      setRows(Object.fromEntries(i.lines.map((l) => [l.id, { selected: false, quantity: '', unitPrice: l.unitPrice, extra: '' }])));
    }, (e) => setError(e.message));
  }, [businessId, invoiceId]);

  useEffect(() => {
    if (!inv?.lines.some((l) => l.itemId)) return;
    api<{ id: string; name: string; isDefault: boolean; active: boolean }[]>(`/businesses/${businessId}/inventory/warehouses`).then(setWarehouses, () => setWarehouses([]));
  }, [businessId, inv]);

  /** Sa mund të kreditohet ende nga çdo rresht */
  const left = useMemo(() => Object.fromEntries((inv?.lines ?? []).map((l) => [l.id, {
    net: r2(Number(l.net) - Number(l.creditedNet)),
    quantity: Number(l.quantity) - Number(l.returnedQuantity),
  }])), [inv]);

  const preview = useMemo(() => {
    let net = 0;
    let vat = 0;
    for (const l of inv?.lines ?? []) {
      const r = rows[l.id];
      if (!r?.selected || !Number(r.quantity)) continue;
      const n = r2(Number(r.quantity) * Number(r.unitPrice || 0) * (1 - Number(l.discountPercent) / 100) * (1 - Number(r.extra || 0) / 100));
      net += n;
      vat += r2((n * Number(l.vatRate)) / 100);
    }
    const total = r2(net + vat);
    const remaining = Number(inv?.remaining ?? 0);
    const applied = Math.min(total, Math.max(remaining, 0));
    return { net: r2(net), vat: r2(vat), total, applied: r2(applied), refund: r2(total - applied) };
  }, [inv, rows]);

  if (!invoiceId) {
    return <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">Hap faturën e shitjes dhe zgjidh “Kthim / notë krediti”.</p>;
  }
  if (!inv) return error ? <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p> : <p className="text-slate-500">Duke u ngarkuar…</p>;

  const set = (id: string, patch: Partial<Row>) => setRows((rs) => ({ ...rs, [id]: { ...rs[id], ...patch } }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!inv) return;
    const lines = inv.lines.filter((l) => rows[l.id]?.selected).map((l) => ({
      invoiceLineId: l.id, quantity: rows[l.id].quantity, unitPrice: returnGoods ? undefined : rows[l.id].unitPrice,
      extraDiscountPercent: Number(rows[l.id].extra) ? rows[l.id].extra : undefined,
    }));
    if (!lines.length) return setError('Zgjidh të paktën një rresht');
    setBusy(true);
    setError(undefined);
    try {
      const n = await api<CreditNote>(`/businesses/${businessId}/credit-notes`, {
        method: 'POST', json: {
          invoiceId: inv.id, number: purchase && number.trim() ? number.trim() : null, issueDate, reason, returnGoods, warehouseId: returnGoods && warehouseId ? warehouseId : null, lines,
        },
      });
      router.push(`/b/${businessId}/credit-notes/${n.id}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const hasItems = inv.lines.some((l) => l.itemId);
  const purchase = inv.kind === 'purchase';

  return (
    <form className="space-y-6" onSubmit={submit}>
      <div className="flex flex-wrap items-center gap-3">
        <Link className="text-sm text-slate-600 hover:underline" href={`/b/${businessId}/invoices/${inv.id}`}>← Fatura {inv.number}</Link>
      </div>
      <div>
        <h1 className="text-2xl font-semibold">{purchase ? (returnGoods ? 'Kthim malli te furnitori' : 'Zbritje nga furnitori') : 'Notë krediti'} për faturën nr. {inv.number}</h1>
        <p className="mt-1 text-sm text-slate-600">
          {inv.partner.name} · fatura e {inv.issueDate} · totali {eur(inv.total)} € · mbetet pa paguar {eur(inv.remaining)} €
          {Number(inv.creditedTotal) > 0 && <> · kredituar më parë {eur(inv.creditedTotal)} €</>}
        </p>
      </div>

      <div className="card space-y-4">
        <div className="flex flex-wrap gap-6 text-sm">
          <label className="flex items-center gap-2">
            <input type="radio" name="kind" checked={returnGoods} onChange={() => setReturnGoods(true)} />
            <span><span className="font-medium">Kthim malli</span> — {purchase ? 'ia kthyem mallin furnitorit' : 'blerësi e ktheu mallin'} (sasia)</span>
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="kind" checked={!returnGoods} onChange={() => setReturnGoods(false)} />
            <span><span className="font-medium">Zbritje / korrigjim çmimi</span> — {purchase ? 'malli mbetet te ne' : 'malli mbetet te blerësi'}</span>
          </label>
        </div>
        <div className="flex flex-wrap gap-4">
          {purchase && (
            <div className="w-56">
              <label className="label" htmlFor="number">Nr. i notës së furnitorit (opsional)</label>
              <input id="number" className="input" value={number} onChange={(e) => setNumber(e.target.value)} maxLength={50} />
              <p className="mt-1 text-xs text-slate-500">Bosh: dokumenti e merr vetëm numrin tonë (KF-…)</p>
            </div>
          )}
          <div className="w-44">
            <label className="label" htmlFor="date">{purchase ? 'Data e dokumentit' : 'Data e notës'}</label>
            <input id="date" className="input" type="date" min={inv.issueDate} value={issueDate} onChange={(e) => setIssueDate(e.target.value)} required />
          </div>
          <div className="min-w-72 flex-1">
            <label className="label" htmlFor="reason">Arsyeja</label>
            <input id="reason" className="input" value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} maxLength={500}
              placeholder={returnGoods ? (purchase ? 'p.sh. Kthim te furnitori: mall me defekt' : 'p.sh. Kthim malli: paketim i dëmtuar') : 'p.sh. Zbritje 10% për vonesë në dorëzim'} />
          </div>
          {returnGoods && hasItems && warehouses.length > 1 && (
            <div className="w-56">
              <label className="label" htmlFor="wh">{purchase ? 'Magazina nga del malli' : 'Magazina ku kthehet malli'}</label>
              <select id="wh" className="input" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
                <option value="">{purchase ? 'Ajo e blerjes' : 'Ajo e shitjes'}</option>
                {warehouses.filter((w) => w.active).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </div>
          )}
        </div>
      </div>

      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead>
            <tr>
              <th className="w-10" />
              <th>Rreshti i faturës</th>
              <th className="w-28 num">Në faturë</th>
              <th className="w-28 num">{returnGoods ? 'Mund të kthehet' : 'Mund të kreditohet'}</th>
              <th className="w-32 num">{returnGoods ? 'Sasia që kthehet' : 'Sasia'}</th>
              <th className="w-32 num">{returnGoods ? 'Çmimi' : 'Zbritja për njësi'}</th>
              <th className="w-24 num" title="Rabati ekstra mbi çmimin pas zbritjes së faturës">Ekstra rab. %</th>
              <th className="w-16 num">TVSH</th>
            </tr>
          </thead>
          <tbody>
            {inv.lines.map((l) => {
              const r = rows[l.id];
              const lf = left[l.id];
              const disabled = lf.net <= 0 || (returnGoods && lf.quantity <= 0);
              return (
                <tr key={l.id} className={disabled ? 'text-slate-400' : ''}>
                  <td>
                    <input type="checkbox" aria-label={`Zgjidh rreshtin ${l.lineNo}`} disabled={disabled} checked={!!r?.selected}
                      onChange={(e) => set(l.id, { selected: e.target.checked, quantity: r.quantity || (returnGoods ? String(Math.min(1, lf.quantity)) : l.quantity) })} />
                  </td>
                  <td>
                    {l.description}
                    <div className="text-xs text-slate-500">{l.itemCode ? `Artikulli ${l.itemCode} · ` : ''}{qty(l.quantity)} {l.unit} × {eur(l.unitPrice)}{Number(l.discountPercent) ? ` −${qty(l.discountPercent, 2)}%` : ''}</div>
                  </td>
                  <td className="num">{eur(l.net)}</td>
                  <td className="num">{returnGoods ? `${qty(lf.quantity)} ${l.unit ?? ''}` : `${eur(lf.net)} €`}</td>
                  <td className="num">
                    <input className="input text-right" inputMode="decimal" disabled={!r?.selected} value={r?.quantity ?? ''}
                      onChange={(e) => set(l.id, { quantity: e.target.value.replace(',', '.') })} aria-label={`Sasia për rreshtin ${l.lineNo}`} />
                  </td>
                  <td className="num">
                    {returnGoods ? eur(l.unitPrice) : (
                      <input className="input text-right" inputMode="decimal" disabled={!r?.selected} value={r?.unitPrice ?? ''}
                        onChange={(e) => set(l.id, { unitPrice: e.target.value.replace(',', '.') })} aria-label={`Zbritja për njësi në rreshtin ${l.lineNo}`} />
                    )}
                  </td>
                  <td className="num">
                    <input className="input text-right" inputMode="decimal" disabled={!r?.selected} value={r?.extra ?? ''} placeholder="0"
                      onChange={(e) => set(l.id, { extra: e.target.value.replace(',', '.') })} aria-label={`Rabati ekstra për rreshtin ${l.lineNo}`} />
                  </td>
                  <td className="num">{qty(l.vatRate, 2)}%</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="card flex flex-wrap items-start justify-between gap-6">
        <div className="max-w-xl space-y-1 text-sm text-slate-600">
          {purchase ? (
            <p>Nota ul koston dhe TVSH-në e zbritshme në muajin e datës së notës (libri i blerjeve me minus); muaji i faturës nuk ndryshon.</p>
          ) : (
            <p>Nota ul të hyrat dhe TVSH-në e daljes në muajin e datës së notës (libri i shitjeve me minus); muaji i faturës nuk ndryshon.</p>
          )}
          {returnGoods && hasItems && (purchase
            ? <p>Malli del nga magazina me koston mesatare; diferenca me shumën e notës shkon në 5100.</p>
            : <p>Malli i kthyer hyn në magazinë me koston me të cilën doli me faturën.</p>)}
          {!returnGoods && hasItems && purchase && <p>Zbritja për artikujt e stokut ul koston e mallrave të shitura (5100).</p>}
          {preview.refund > 0 && (
            <p className="text-amber-800">
              {purchase
                ? <>Fatura është paguar: {eur(preview.refund)} € regjistrohen si të arkëtueshme nga furnitori (1210). Kur t’i kthejë, regjistroji te Arka ose Banka në llogarinë 1210.</>
                : <>Fatura është paguar: {eur(preview.refund)} € regjistrohen si detyrim për kthim te klienti (2120). Paguaji nga Arka ose Banka në llogarinë 2120.</>}
            </p>
          )}
        </div>
        <dl className="grid min-w-64 grid-cols-2 gap-x-6 gap-y-1 text-sm">
          <dt className="text-slate-500">Neto</dt><dd className="num">−{eur(preview.net)}</dd>
          <dt className="text-slate-500">TVSH</dt><dd className="num">−{eur(preview.vat)}</dd>
          <dt className="border-t border-slate-300 pt-1 font-semibold">Totali i notës</dt><dd className="num border-t border-slate-300 pt-1 font-semibold">{eur(preview.total)} €</dd>
          <dt className="text-slate-500">Ul borxhin e faturës</dt><dd className="num">{eur(preview.applied)}</dd>
          <dt className="text-slate-500">{purchase ? 'Na kthen furnitori' : 'Për t’u kthyer'}</dt><dd className="num">{eur(preview.refund)}</dd>
        </dl>
      </div>

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="flex justify-end gap-2">
        <Link className="btn-secondary" href={`/b/${businessId}/invoices/${inv.id}`}>Anulo</Link>
        <button className="btn" disabled={busy || preview.total <= 0}>{purchase ? (returnGoods ? 'Regjistro kthimin' : 'Regjistro zbritjen') : 'Lësho notën e kreditit'}</button>
      </div>
    </form>
  );
}

export default function NewCreditNotePage() {
  return <Suspense><NewCreditNote /></Suspense>;
}
