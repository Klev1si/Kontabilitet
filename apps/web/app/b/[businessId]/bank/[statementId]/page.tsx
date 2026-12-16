'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  api, eur, BANK_AUTO_SCORE, type Account, type BankLine, type BankStatement, type BankSuggestion, type InvoiceSummary, type Partner, type PaymentSummary,
} from '@/lib/api';
import { useBusiness } from '@/components/business-context';

const cents = (v: string) => Math.round(Number((v || '0').replace(',', '.')) * 100);

type Ref = { partners: Partner[]; accounts: Account[] };

export default function StatementPage() {
  const { businessId, statementId } = useParams<{ businessId: string; statementId: string }>();
  const router = useRouter();
  const business = useBusiness();
  const can = (p: string) => business?.access?.permissions.includes(p) ?? false;
  const base = `/businesses/${businessId}/bank`;
  const [st, setSt] = useState<BankStatement>();
  const [ref, setRef] = useState<Ref>({ partners: [], accounts: [] });
  const [filter, setFilter] = useState<'open' | 'all'>('open');
  const [editing, setEditing] = useState<string>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => setSt(await api<BankStatement>(`${base}/statements/${statementId}`)), [base, statementId]);

  useEffect(() => {
    load().catch((e) => setError(e.message));
    Promise.all([api<Partner[]>(`/businesses/${businessId}/partners`), api<Account[]>(`/businesses/${businessId}/accounts`)]).then(
      ([partners, accounts]) => setRef({ partners: partners.filter((p) => p.isActive), accounts: accounts.filter((a) => a.isPostable && a.isActive) }),
      (e) => setError(e.message),
    );
  }, [load, businessId]);

  async function run(fn: () => Promise<unknown>, msg?: string) {
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      await fn();
      await load();
      setEditing(undefined);
      if (msg) setNotice(msg);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const reconcile = (lineId: string, body: unknown) => run(() => api(`${base}/lines/${lineId}/reconcile`, { method: 'POST', json: body }));
  const confirm = (l: BankLine, s: BankSuggestion) =>
    reconcile(
      l.id,
      s.type === 'payment' ? { type: 'payment', paymentId: s.paymentId }
        : s.type === 'entry' ? { type: 'entry', accountId: s.accountId }
        : { type: 'new_payment', partnerId: s.partnerId, allocations: s.allocations.map((a) => ({ invoiceId: a.invoiceId, amount: a.amount })) },
    );

  if (!st) return error ? <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p> : <p className="text-slate-500">Duke u ngarkuar…</p>;
  const lines = filter === 'open' ? st.lines.filter((l) => l.status === 'open') : st.lines;
  const openCount = st.lines.filter((l) => l.status === 'open').length;
  const anyReconciled = st.lines.some((l) => l.status === 'reconciled');
  const editable = can('payments.create');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href={`/b/${businessId}/bank`} className="text-sm text-blue-700 hover:underline">← Ekstraktet bankare</Link>
        {editable && !anyReconciled && (
          <button className="btn-secondary" disabled={busy} onClick={() => {
            if (window.confirm('Ta fshij ekstraktin? Rreshtat mund të importohen sërish.')) {
              run(async () => { await api(`${base}/statements/${statementId}`, { method: 'DELETE' }); router.replace(`/b/${businessId}/bank`); });
            }
          }}>Fshi ekstraktin</button>
        )}
      </div>

      <div className="card grid gap-4 sm:grid-cols-4">
        <div className="sm:col-span-2">
          <h1 className="text-xl font-semibold">{st.moneyAccountCode} · {st.moneyAccountName}</h1>
          <p className="text-sm text-slate-500">{st.dateFrom} – {st.dateTo} · {st.fileName} · {st.lineCount} transaksione{st.skippedDuplicates ? ` (${st.skippedDuplicates} të importuara më parë u kapërcyen)` : ''}</p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Bilanci sipas bankës</p>
          <p className="text-lg font-semibold tabular-nums">{st.closingBalance === null ? '—' : eur(st.closingBalance)}</p>
          <p className="text-xs text-slate-500">Në libër deri më {st.dateTo}: <span className="tabular-nums">{eur(st.ledgerBalance)}</span></p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Diferenca</p>
          {st.difference === null ? (
            <p className="text-sm text-slate-500">Ekstrakti nuk ka kolonë bilanci</p>
          ) : (
            <p className={`text-lg font-semibold tabular-nums ${Number(st.difference) === 0 ? 'text-green-700' : 'text-amber-700'}`}>
              {Number(st.difference) === 0 ? '0.00 ✓' : eur(st.difference)}
            </p>
          )}
        </div>
      </div>

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {notice && <p className="rounded-md bg-green-50 p-3 text-sm text-green-800">{notice}</p>}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1 rounded-lg border border-slate-200 bg-white p-1">
          {(['open', 'all'] as const).map((f) => (
            <button key={f} className={`rounded-md px-3 py-1.5 text-sm ${filter === f ? 'bg-blue-700 text-white' : 'text-slate-600 hover:bg-slate-100'}`} onClick={() => setFilter(f)}>
              {f === 'open' ? `Të hapura (${openCount})` : `Të gjitha (${st.lines.length})`}
            </button>
          ))}
        </div>
        {editable && st.autoCount > 0 && (
          <button className="btn" disabled={busy} onClick={() =>
            run(async () => {
              const r = await api<{ reconciled: number }>(`${base}/statements/${statementId}/auto-reconcile`, { method: 'POST', json: {} });
              setNotice(`U barazuan ${r.reconciled} rreshta.`);
            })
          }>Konfirmo të sigurtat ({st.autoCount})</button>
        )}
      </div>

      <div className="card p-0">
        <table className="table">
          <thead>
            <tr><th className="w-28">Data</th><th>Përshkrimi</th><th className="num w-28">Shuma</th><th className="w-[26rem]">Barazimi</th></tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <LineRow key={l.id} l={l} businessId={businessId} editable={editable} canUndo={can('payments.cancel')} busy={busy}
                editing={editing === l.id} onEdit={() => setEditing(editing === l.id ? undefined : l.id)}
                onConfirm={(s) => confirm(l, s)}
                onUndo={() => run(() => api(`${base}/lines/${l.id}/reopen`, { method: 'POST' }))}
                editor={editing === l.id ? (
                  <Editor l={l} businessId={businessId} moneyAccountId={st.moneyAccountId} refData={ref} busy={busy}
                    onReconcile={(body) => reconcile(l.id, body)}
                    onIgnore={(reason) => run(() => api(`${base}/lines/${l.id}/ignore`, { method: 'POST', json: { reason } }))} />
                ) : null}
              />
            ))}
            {lines.length === 0 && <tr><td colSpan={4} className="text-center text-green-700">Të gjitha rreshtat janë barazuar.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-500">
        Barazimi me faturë krijon pagesën (arkëtim: Db banka / Kr 1200; pagesë: Db 2100 / Kr banka). Barazimi me llogari (p.sh. 5600 provizionet) krijon regjistrimin përkatës.
        Zhbërja i anulon me storno.
      </p>
    </div>
  );
}

function ScoreBadge({ score }: { score: number }) {
  const cls = score >= BANK_AUTO_SCORE ? 'bg-green-100 text-green-800' : score >= 60 ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600';
  return <span className={`rounded px-1.5 py-0.5 text-xs tabular-nums ${cls}`}>{score}%</span>;
}

function describe(s: BankSuggestion) {
  if (s.type === 'payment') return `Pagesa ekzistuese · ${s.partnerName} (${s.date})`;
  if (s.type === 'entry') return `${s.accountCode} · ${s.accountName}`;
  const inv = s.allocations.map((a) => `${a.number} ${eur(a.amount)}`).join(', ');
  return `${s.partnerName}${inv ? ` · ${inv}` : ''}${Number(s.advance) > 0 ? ` · avans ${eur(s.advance)}` : ''}`;
}

function LineRow(props: {
  l: BankLine; businessId: string; editable: boolean; canUndo: boolean; busy: boolean; editing: boolean;
  onEdit: () => void; onConfirm: (s: BankSuggestion) => void; onUndo: () => void; editor: React.ReactNode;
}) {
  const { l, businessId, editable, canUndo, busy } = props;
  const top = l.suggestions[0];
  return (
    <>
      <tr className={l.status === 'ignored' ? 'text-slate-400' : ''}>
        <td className="tabular-nums align-top">{l.date}</td>
        <td className="align-top">
          {l.description || <span className="text-slate-400">—</span>}
          {(l.counterparty || l.reference) && (
            <span className="block text-xs text-slate-500">{[l.counterparty, l.counterpartyAccount, l.reference].filter(Boolean).join(' · ')}</span>
          )}
        </td>
        <td className={`num align-top font-medium ${Number(l.amount) > 0 ? 'text-green-700' : 'text-red-700'}`}>{eur(l.amount)}</td>
        <td className="align-top">
          {l.status === 'reconciled' && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm">
                <span className="mr-1 rounded bg-green-100 px-1.5 py-0.5 text-xs text-green-800">Barazuar</span>
                {l.paymentId ? (
                  <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/payments/${l.paymentId}`}>
                    {l.createdPayment ? 'Pagesë e re' : 'Pagesë ekzistuese'}{l.payment ? ` · ${l.payment.partnerName}` : ''}
                  </Link>
                ) : (
                  <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/journal`}>Regjistrim kontabël</Link>
                )}
              </span>
              {canUndo && <button className="text-xs text-slate-500 hover:text-red-700" disabled={busy} onClick={props.onUndo}>Zhbëj</button>}
            </div>
          )}
          {l.status === 'ignored' && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm">Injoruar: {l.ignoreReason}</span>
              {canUndo && <button className="text-xs text-slate-500 hover:text-blue-700" disabled={busy} onClick={props.onUndo}>Rihap</button>}
            </div>
          )}
          {l.status === 'open' && (
            <div className="space-y-1">
              {top ? (
                <div className="flex items-start justify-between gap-2">
                  <div className="text-sm">
                    <ScoreBadge score={top.score} /> <span className="font-medium">{describe(top)}</span>
                    <span className="block text-xs text-slate-500">{top.reason}</span>
                  </div>
                  {editable && <button className="btn px-3 py-1" disabled={busy} onClick={() => props.onConfirm(top)}>Konfirmo</button>}
                </div>
              ) : (
                <span className="block text-sm text-slate-500">Pa sugjerim</span>
              )}
              {editable && (
                <button className="text-xs text-blue-700 hover:underline" onClick={props.onEdit}>
                  {props.editing ? 'Mbyll' : l.suggestions.length > 1 ? `Zgjidh tjetër (${l.suggestions.length - 1} sugjerime të tjera)…` : 'Zgjidh vetë…'}
                </button>
              )}
            </div>
          )}
        </td>
      </tr>
      {props.editing && (
        <tr>
          <td colSpan={4} className="bg-slate-50">
            {l.suggestions.length > 1 && (
              <div className="mb-3 space-y-1">
                {l.suggestions.slice(1).map((s, i) => (
                  <div key={i} className="flex items-center justify-between gap-2 rounded border border-slate-200 bg-white px-3 py-2 text-sm">
                    <span><ScoreBadge score={s.score} /> {describe(s)} <span className="text-xs text-slate-500">· {s.reason}</span></span>
                    <button className="btn-secondary px-3 py-1" disabled={busy} onClick={() => props.onConfirm(s)}>Përdor këtë</button>
                  </div>
                ))}
              </div>
            )}
            {props.editor}
          </td>
        </tr>
      )}
    </>
  );
}

type Mode = 'partner' | 'payment' | 'account' | 'ignore';

function Editor(props: {
  l: BankLine; businessId: string; moneyAccountId: string; refData: Ref; busy: boolean;
  onReconcile: (body: unknown) => void; onIgnore: (reason: string) => void;
}) {
  const { l, businessId, refData, busy } = props;
  const incoming = Number(l.amount) > 0;
  const abs = Math.abs(cents(l.amount));
  const [mode, setMode] = useState<Mode>('partner');
  const [partnerId, setPartnerId] = useState('');
  const [open, setOpen] = useState<InvoiceSummary[]>([]);
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  const [pays, setPays] = useState<PaymentSummary[]>([]);
  const [accountId, setAccountId] = useState('');
  const [description, setDescription] = useState('');
  const [reason, setReason] = useState('');

  const partners = refData.partners.filter((p) => p.kind === 'both' || p.kind === (incoming ? 'customer' : 'supplier'));

  useEffect(() => {
    if (!partnerId) return setOpen([]);
    api<InvoiceSummary[]>(`/businesses/${businessId}/invoices?kind=${incoming ? 'sale' : 'purchase'}&open=true&partnerId=${partnerId}`).then((rows) => {
      const sorted = [...rows].sort((a, b) => a.issueDate.localeCompare(b.issueDate));
      setOpen(sorted);
      // Shpërndaj te më të vjetrat
      let left = abs;
      const next: Record<string, string> = {};
      for (const inv of sorted) {
        if (left <= 0) break;
        const take = Math.min(left, cents(inv.balance));
        next[inv.id] = (take / 100).toFixed(2);
        left -= take;
      }
      setAlloc(next);
    }, () => setOpen([]));
  }, [partnerId, businessId, incoming, abs]);

  useEffect(() => {
    if (mode !== 'payment') return;
    const d = new Date(`${l.date}T00:00:00Z`);
    const shift = (n: number) => new Date(d.getTime() + n * 86400000).toISOString().slice(0, 10);
    api<PaymentSummary[]>(`/businesses/${businessId}/payments?kind=${incoming ? 'receipt' : 'disbursement'}&from=${shift(-31)}&to=${shift(31)}`).then(
      (rows) => setPays(rows.filter((p) => p.status === 'posted' && cents(p.amount) === abs)),
      () => setPays([]),
    );
  }, [mode, businessId, incoming, abs, l.date]);

  const allocated = useMemo(() => Object.values(alloc).reduce((s, v) => s + cents(v), 0), [alloc]);
  const rest = abs - allocated;
  const tab = (m: Mode, label: string) => (
    <button className={`rounded-md px-3 py-1.5 text-sm ${mode === m ? 'bg-blue-700 text-white' : 'text-slate-600 hover:bg-slate-100'}`} onClick={() => setMode(m)}>{label}</button>
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-white p-1">
        {tab('partner', incoming ? 'Arkëtim nga klienti' : 'Pagesë te furnitori')}
        {tab('payment', 'Pagesë e regjistruar më parë')}
        {tab('account', 'Llogari tjetër')}
        {tab('ignore', 'Injoro')}
      </div>

      {mode === 'partner' && (
        <div className="space-y-3">
          <select className="input max-w-md" aria-label="Partneri" value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
            <option value="">{incoming ? 'Zgjidh klientin…' : 'Zgjidh furnitorin…'}</option>
            {partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          {partnerId && (
            <>
              <table className="table bg-white">
                <thead><tr><th>Fatura</th><th className="w-28">Data</th><th className="num">Mbetja</th><th className="num w-36">Paguhet</th></tr></thead>
                <tbody>
                  {open.map((inv) => (
                    <tr key={inv.id}>
                      <td>{inv.number}</td>
                      <td className="tabular-nums">{inv.issueDate}</td>
                      <td className="num">{eur(inv.balance)}</td>
                      <td><input className="input num" inputMode="decimal" aria-label={`Paguhet për ${inv.number}`} value={alloc[inv.id] ?? ''}
                        onChange={(e) => setAlloc((a) => ({ ...a, [inv.id]: e.target.value }))} /></td>
                    </tr>
                  ))}
                  {open.length === 0 && <tr><td colSpan={4} className="text-center text-slate-500">Pa fatura të hapura: shuma ruhet si avans.</td></tr>}
                </tbody>
              </table>
              <div className="flex items-center justify-between">
                <span className={`text-sm ${rest < 0 ? 'text-red-700' : rest > 0 ? 'text-amber-700' : 'text-green-700'}`}>
                  {rest < 0 ? `Tejkalon shumën me ${eur(-rest / 100)}` : rest > 0 ? `Avans (pa faturë): ${eur(rest / 100)}` : 'Shuma lidhet plotësisht me faturat'}
                </span>
                <button className="btn" disabled={busy || rest < 0} onClick={() => props.onReconcile({
                  type: 'new_payment', partnerId,
                  allocations: Object.entries(alloc).filter(([, v]) => cents(v) > 0).map(([invoiceId, amount]) => ({ invoiceId, amount })),
                })}>{incoming ? 'Regjistro arkëtimin' : 'Regjistro pagesën'}</button>
              </div>
            </>
          )}
        </div>
      )}

      {mode === 'payment' && (
        <div className="space-y-2">
          {pays.map((p) => (
            <div key={p.id} className="flex items-center justify-between rounded border border-slate-200 bg-white px-3 py-2 text-sm">
              <span>{p.date} · {p.partnerName} · {p.moneyAccountCode} {p.reference ? `· ${p.reference}` : ''} · <b>{eur(p.amount)}</b></span>
              <button className="btn-secondary px-3 py-1" disabled={busy} onClick={() => props.onReconcile({ type: 'payment', paymentId: p.id })}>Lidh</button>
            </div>
          ))}
          {pays.length === 0 && <p className="text-sm text-slate-500">Nuk ka pagesë të regjistruar me këtë shumë brenda ±31 ditëve.</p>}
          <p className="text-xs text-slate-500">Lidhja nuk krijon regjistrim të ri; vetëm shënon që pagesa e regjistruar me dorë u krye nga banka.</p>
        </div>
      )}

      {mode === 'account' && (
        <div className="grid gap-3 sm:grid-cols-3">
          <select className="input" aria-label="Llogaria" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">Zgjidh llogarinë…</option>
            {refData.accounts.filter((a) => a.id !== props.moneyAccountId).map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
          </select>
          <input className="input" placeholder="Përshkrimi (opsional)" value={description} onChange={(e) => setDescription(e.target.value)} />
          <button className="btn" disabled={busy || !accountId} onClick={() => props.onReconcile({ type: 'entry', accountId, description: description || undefined })}>
            {incoming ? 'Posto: Db banka / Kr llogaria' : 'Posto: Db llogaria / Kr banka'}
          </button>
        </div>
      )}

      {mode === 'ignore' && (
        <div className="flex gap-3">
          <input className="input" placeholder="Arsyeja (p.sh. transfer mes llogarive, e regjistruar në tjetër ekstrakt)" value={reason} onChange={(e) => setReason(e.target.value)} />
          <button className="btn-secondary" disabled={busy || reason.trim().length < 3} onClick={() => props.onIgnore(reason)}>Injoro</button>
        </div>
      )}
    </div>
  );
}
