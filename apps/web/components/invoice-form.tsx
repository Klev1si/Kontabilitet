'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { api, eur, type Account, type Invoice, type InvoiceKind, type Partner } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import { PartnerForm } from '@/components/partner-form';

type Line = {
  description: string;
  accountId: string;
  quantity: string;
  unit: string;
  unitPrice: string;
  discountPercent: string;
  vatRate: string;
};

const today = () => new Date().toISOString().slice(0, 10);
const plusDays = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
const num = (v: string) => Number((v || '0').replace(',', '.'));

/** Numër dhjetor si BigInt i shkallëzuar me `scale` shifra (p.sh. "14.9", 4 -> 149000n). */
function scaled(v: string, scale: number): bigint {
  const m = (v || '0').trim().replace(',', '.').match(/^(\d*)(?:\.(\d*))?$/);
  if (!m) return 0n;
  return BigInt((m[1] || '0') + (m[2] ?? '').slice(0, scale).padEnd(scale, '0'));
}
/** Pjesëtim me rrumbullakim gjysmë lart (vlera jo-negative). */
const divRound = (a: bigint, b: bigint) => (a * 2n + b) / (2n * b);

/**
 * Parapamje në shfletues me aritmetikë të saktë (si decimal.js në API), që shuma këtu
 * të jetë e njëjtë me atë që del në faturë. Kthen cent.
 */
function preview(l: Line) {
  const q = scaled(l.quantity, 3);
  const p = scaled(l.unitPrice, 4);
  const keep = 10000n - scaled(l.discountPercent, 2); // (100 - zbritja) me 2 decimale
  const net = divRound(q * p * keep, 10n ** 9n); // shkalla 3+4+2+2 = 11 -> cent (2)
  const vat = divRound(net * scaled(l.vatRate, 2), 10000n);
  return { net: Number(net) / 100, vat: Number(vat) / 100, total: Number(net + vat) / 100 };
}
const round2 = (v: number) => Math.round(v * 100) / 100;

const LABELS: Record<InvoiceKind, { title: string; partner: string; accountHint: string }> = {
  sales: { title: 'Faturë shitjeje', partner: 'Klienti', accountHint: 'Llogaria e të hyrave' },
  purchase: { title: 'Faturë blerjeje', partner: 'Furnitori', accountHint: 'Shpenzimi ose aseti' },
};

/**
 * Njësoj si `lineAccountAllowed` në API: shitje -> të hyrat; blerje -> shpenzime, stoqe (13xx),
 * parapagime (15xx), pajisje (16xx). Klientët, furnitorët, TVSH dhe paraja i plotëson sistemi.
 */
const CONTROL_CODES = ['1200', '1400', '2100', '2200'];
function lineAccountAllowed(kind: InvoiceKind, a: Account) {
  if (!a.isPostable || !a.isActive || CONTROL_CODES.includes(a.code)) return false;
  if (kind === 'sales') return a.type === 'revenue';
  if (a.type === 'expense') return true;
  return a.type === 'asset' && /^1[356]/.test(a.code) && a.code !== '1690';
}

export function InvoiceForm({ businessId, kind, invoice }: { businessId: string; kind: InvoiceKind; invoice?: Invoice }) {
  const router = useRouter();
  const business = useBusiness();
  const L = LABELS[kind];
  const vatAllowed = kind === 'purchase' || (business?.vatRegistered ?? true);
  const defaultRate = vatAllowed ? '18' : '0';

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [showPartner, setShowPartner] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const [partnerId, setPartnerId] = useState(invoice?.partnerId ?? '');
  const [issueDate, setIssueDate] = useState(invoice?.issueDate ?? today());
  const [dueDate, setDueDate] = useState(invoice?.dueDate ?? (kind === 'sales' ? plusDays(today(), 15) : ''));
  const [number, setNumber] = useState(invoice?.number ?? '');
  const [notes, setNotes] = useState(invoice?.notes ?? '');
  const [lines, setLines] = useState<Line[]>(
    invoice?.lines.map((l) => ({
      description: l.description, accountId: l.accountId, quantity: String(Number(l.quantity)), unit: l.unit ?? '',
      unitPrice: String(Number(l.unitPrice)), discountPercent: String(Number(l.discountPercent)), vatRate: String(Number(l.vatRate)),
    })) ?? [],
  );

  const lineAccounts = useMemo(
    () => accounts.filter((a) => lineAccountAllowed(kind, a)),
    [accounts, kind],
  );
  const defaultAccount = useMemo(() => {
    const preferred = kind === 'sales' ? ['4100', '4200'] : ['5900', '1300'];
    return lineAccounts.find((a) => preferred.includes(a.code))?.id ?? lineAccounts[0]?.id ?? '';
  }, [lineAccounts, kind]);

  const emptyLine = (): Line => ({
    description: '', accountId: defaultAccount, quantity: '1', unit: 'copë', unitPrice: '', discountPercent: '0', vatRate: defaultRate,
  });

  useEffect(() => {
    Promise.all([
      api<Account[]>(`/businesses/${businessId}/accounts`),
      api<Partner[]>(`/businesses/${businessId}/partners`),
    ]).then(([a, p]) => {
      setAccounts(a);
      setPartners(p);
    }, (e) => setError(e.message));
  }, [businessId]);

  // Rreshti i parë shtohet kur dihet llogaria e paracaktuar.
  useEffect(() => {
    if (!invoice && defaultAccount && lines.length === 0) setLines([emptyLine()]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultAccount]);

  const totals = useMemo(() => {
    const ps = lines.map(preview);
    const net = round2(ps.reduce((s, p) => s + p.net, 0));
    const vat = round2(ps.reduce((s, p) => s + p.vat, 0));
    return { net, vat, total: round2(net + vat) };
  }, [lines]);

  const relevantPartners = partners.filter((p) => (kind === 'sales' ? p.isCustomer : p.isSupplier) || p.id === partnerId);

  function setLine(i: number, patch: Partial<Line>) {
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  }

  async function save(thenIssue: boolean) {
    setBusy(true);
    setError(undefined);
    try {
      const body = {
        kind, partnerId, issueDate, dueDate: dueDate || null, number: kind === 'purchase' ? number : null, notes,
        lines: lines.map((l) => ({ ...l, unit: l.unit || null })),
      };
      const saved = invoice
        ? await api<Invoice>(`/businesses/${businessId}/invoices/${invoice.id}`, { method: 'PUT', json: body })
        : await api<Invoice>(`/businesses/${businessId}/invoices`, { method: 'POST', json: body });
      if (thenIssue) {
        try {
          await api(`/businesses/${businessId}/invoices/${saved.id}/issue`, { method: 'POST' });
        } catch (err) {
          // Drafti u ruajt; e hapim që përdoruesi ta shohë gabimin dhe ta rregullojë.
          router.replace(`/b/${businessId}/invoices/${saved.id}/edit?error=${encodeURIComponent((err as Error).message)}`);
          return;
        }
      }
      router.push(`/b/${businessId}/invoices/${saved.id}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const can = (p: string) => business?.access?.permissions.includes(p) ?? false;
  const valid = partnerId && issueDate && lines.length > 0 && lines.every((l) => l.description && l.accountId && num(l.quantity) > 0 && l.unitPrice !== '');

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">{invoice ? `Ndrysho draftin · ${L.title.toLowerCase()}` : L.title}</h1>
        <Link className="text-sm text-slate-600 hover:underline" href={`/b/${businessId}/${kind === 'sales' ? 'sales' : 'purchases'}`}>← Lista</Link>
      </div>

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      <div className="card grid gap-4 md:grid-cols-4">
        <div className="md:col-span-2">
          <label className="label" htmlFor="partner">{L.partner}</label>
          <div className="flex gap-2">
            <select id="partner" className="input" value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
              <option value="">Zgjidh…</option>
              {relevantPartners.map((p) => (
                <option key={p.id} value={p.id}>{p.name}{p.nui ? ` · NUI ${p.nui}` : ''}</option>
              ))}
            </select>
            {can('partners.manage') && (
              <button type="button" className="btn-secondary whitespace-nowrap" onClick={() => setShowPartner((s) => !s)}>+ I ri</button>
            )}
          </div>
        </div>
        <div>
          <label className="label" htmlFor="issueDate">Data e faturës</label>
          <input id="issueDate" className="input" type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="dueDate">Afati i pagesës</label>
          <input id="dueDate" className="input" type="date" value={dueDate} min={issueDate} onChange={(e) => setDueDate(e.target.value)} />
        </div>
        {kind === 'purchase' ? (
          <div>
            <label className="label" htmlFor="number">Nr. i faturës së furnitorit</label>
            <input id="number" className="input" value={number} onChange={(e) => setNumber(e.target.value)} />
          </div>
        ) : (
          <p className="text-sm text-slate-500 md:col-span-2 md:self-end">Numri jepet automatikisht kur fatura lëshohet.</p>
        )}
        {showPartner && (
          <div className="rounded-md border border-slate-200 bg-slate-50 p-4 md:col-span-4">
            <PartnerForm
              businessId={businessId}
              defaults={{ isCustomer: kind === 'sales', isSupplier: kind === 'purchase' }}
              onSaved={(p) => {
                setPartners((ps) => [...ps, p].sort((a, b) => a.name.localeCompare(b.name)));
                setPartnerId(p.id);
                setShowPartner(false);
              }}
            />
          </div>
        )}
      </div>

      <div className="card overflow-x-auto p-0">
        <table className="table min-w-[960px]">
          <thead>
            <tr>
              <th>Përshkrimi</th>
              <th className="w-48">{L.accountHint}</th>
              <th className="w-24 num">Sasia</th>
              <th className="w-20">Njësia</th>
              <th className="w-28 num">Çmimi</th>
              <th className="w-20 num">Zbritja %</th>
              <th className="w-24">TVSH</th>
              <th className="w-28 num">Totali</th>
              <th className="w-8" />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td><input className="input" value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} aria-label={`Përshkrimi i rreshtit ${i + 1}`} /></td>
                <td>
                  <select className="input" value={l.accountId} onChange={(e) => setLine(i, { accountId: e.target.value })} aria-label={`Llogaria e rreshtit ${i + 1}`}>
                    {lineAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
                  </select>
                </td>
                <td><input className="input num" inputMode="decimal" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} aria-label={`Sasia e rreshtit ${i + 1}`} /></td>
                <td><input className="input" value={l.unit} onChange={(e) => setLine(i, { unit: e.target.value })} aria-label={`Njësia e rreshtit ${i + 1}`} /></td>
                <td><input className="input num" inputMode="decimal" value={l.unitPrice} onChange={(e) => setLine(i, { unitPrice: e.target.value })} aria-label={`Çmimi i rreshtit ${i + 1}`} /></td>
                <td><input className="input num" inputMode="decimal" value={l.discountPercent} onChange={(e) => setLine(i, { discountPercent: e.target.value })} aria-label={`Zbritja e rreshtit ${i + 1}`} /></td>
                <td>
                  <select className="input" value={l.vatRate} disabled={!vatAllowed} onChange={(e) => setLine(i, { vatRate: e.target.value })} aria-label={`TVSH e rreshtit ${i + 1}`}>
                    <option value="18">18%</option>
                    <option value="8">8%</option>
                    <option value="0">0%</option>
                  </select>
                </td>
                <td className="num">{eur(preview(l).total)}</td>
                <td>
                  {lines.length > 1 && (
                    <button className="text-slate-400 hover:text-red-600" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} aria-label="Hiq rreshtin">✕</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex flex-wrap items-start justify-between gap-6 p-4">
          <button className="btn-secondary" onClick={() => setLines((ls) => [...ls, emptyLine()])}>+ Rresht</button>
          <dl className="grid min-w-64 grid-cols-2 gap-x-6 gap-y-1 text-sm">
            <dt className="text-slate-500">Neto</dt><dd className="num">{eur(totals.net)}</dd>
            <dt className="text-slate-500">TVSH</dt><dd className="num">{eur(totals.vat)}</dd>
            <dt className="font-semibold">Totali (€)</dt><dd className="num font-semibold">{eur(totals.total)}</dd>
          </dl>
        </div>
      </div>

      <div className="card">
        <label className="label" htmlFor="notes">Shënime (shfaqen në faturë)</label>
        <textarea id="notes" className="input min-h-20" value={notes} onChange={(e) => setNotes(e.target.value)} />
        {!vatAllowed && <p className="mt-2 text-sm text-slate-500">Biznesi nuk është i regjistruar për TVSH, kështu faturat e shitjes kanë TVSH 0%.</p>}
      </div>

      <div className="flex gap-3">
        {can('invoices.issue') && (
          <button className="btn" disabled={busy || !valid} onClick={() => save(true)}>
            {kind === 'sales' ? 'Ruaj dhe lësho' : 'Ruaj dhe regjistro'}
          </button>
        )}
        <button className="btn-secondary" disabled={busy || !valid} onClick={() => save(false)}>Ruaj si draft</button>
      </div>
    </div>
  );
}
