'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { api, eur, type Account, type BankAccount, type BankTransaction, type BankTxStatus, type OpenInvoice } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import { ConnectionPanel, type BankConnection, type Connector } from './connection-panel';
import { ImportPanel } from './import-panel';
import { MatchPanel } from './match-panel';

const TABS: { value: BankTxStatus | ''; label: string }[] = [
  { value: 'unmatched', label: 'Për t’u përputhur' },
  { value: 'matched', label: 'Të përputhura' },
  { value: 'ignored', label: 'Të shpërfillura' },
  { value: '', label: 'Të gjitha' },
];

export default function BankPage() {
  const { businessId } = useParams<{ businessId: string }>();
  const business = useBusiness();
  const can = (p: string) => business?.access?.permissions.includes(p) ?? false;

  const [banks, setBanks] = useState<BankAccount[]>();
  const [bankId, setBankId] = useState<string>();
  const [status, setStatus] = useState<BankTxStatus | ''>('unmatched');
  const [txs, setTxs] = useState<BankTransaction[]>();
  const [open, setOpen] = useState<OpenInvoice[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [panel, setPanel] = useState<'new' | 'import' | null>(null);
  const [expanded, setExpanded] = useState<string>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [connections, setConnections] = useState<BankConnection[]>([]);
  const [connectors, setConnectors] = useState<Connector[]>([]);
  const loadConnections = useCallback(
    () => api<BankConnection[]>(`/businesses/${businessId}/bank/connections`).then(setConnections, () => undefined), [businessId]);

  const loadBanks = useCallback(async () => {
    const b = await api<BankAccount[]>(`/businesses/${businessId}/bank/accounts`);
    setBanks(b);
    setBankId((cur) => cur ?? b[0]?.id);
    return b;
  }, [businessId]);

  const loadTxs = useCallback(async () => {
    if (!bankId) return setTxs([]);
    const q = new URLSearchParams({ bankAccountId: bankId, ...(status ? { status } : {}) });
    const [t, o] = await Promise.all([
      api<BankTransaction[]>(`/businesses/${businessId}/bank/transactions?${q}`),
      api<OpenInvoice[]>(`/businesses/${businessId}/bank/open-invoices`),
    ]);
    setTxs(t);
    setOpen(o);
  }, [businessId, bankId, status]);

  useEffect(() => {
    loadBanks().catch((e) => setError(e.message));
    api<Account[]>(`/businesses/${businessId}/accounts`).then(setAccounts, () => undefined);
    api<Connector[]>(`/businesses/${businessId}/bank/connectors`).then(setConnectors, () => undefined);
    void loadConnections();
  }, [businessId, loadBanks, loadConnections]);

  useEffect(() => {
    loadTxs().catch((e) => setError(e.message));
  }, [loadTxs]);

  const bank = banks?.find((b) => b.id === bankId);
  const refresh = async () => {
    await Promise.all([loadBanks(), loadTxs()]);
  };

  async function act(fn: () => Promise<unknown>, msg?: string) {
    setError(undefined);
    setNotice(undefined);
    try {
      await fn();
      setExpanded(undefined);
      await refresh();
      if (msg) setNotice(msg);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const unmatch = (t: BankTransaction) => {
    if (!confirm('Të hiqet përputhja? Regjistrimi kontabël stornohet dhe faturat dalin sërish të papaguara.')) return;
    void act(() => api(`/businesses/${businessId}/bank/transactions/${t.id}/unmatch`, { method: 'POST', json: {} }), 'Përputhja u hoq me storno.');
  };
  const ignore = (t: BankTransaction, ignored: boolean) => {
    const note = ignored ? prompt('Pse nuk regjistrohet ky transaksion? (p.sh. "transfer mes llogarive, regjistruar te banka tjetër")') : undefined;
    if (ignored && !note) return;
    void act(() => api(`/businesses/${businessId}/bank/transactions/${t.id}/ignore`, { method: 'POST', json: { ignored, note: note ?? undefined } }));
  };

  const totals = useMemo(() => {
    let inflow = 0;
    let outflow = 0;
    for (const t of txs ?? []) {
      const c = Math.round(Number(t.amount) * 100);
      if (c > 0) inflow += c;
      else outflow -= c;
    }
    return { inflow: inflow / 100, outflow: outflow / 100 };
  }, [txs]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Banka</h1>
          <p className="text-sm text-slate-500">
            Lidh llogarinë me bankën (Open Banking) ose importo ekstraktin (Excel, CSV, CAMT.053, MT940) dhe lidh çdo lëvizje me faturat ose me një llogari. Çdo përputhje bën regjistrimin kontabël vetë.
          </p>
        </div>
        {can('bank.manage') && (
          <div className="flex gap-2">
            <button className="btn-secondary" onClick={() => setPanel((p) => (p === 'new' ? null : 'new'))}>Llogari e re</button>
            {bank && <button className="btn" onClick={() => setPanel((p) => (p === 'import' ? null : 'import'))}>Importo ekstrakt</button>}
          </div>
        )}
      </div>

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {notice && <p className="rounded-md bg-green-50 p-3 text-sm text-green-800">{notice}</p>}

      {panel === 'new' && (
        <NewAccount businessId={businessId} onDone={async (id) => { setPanel(null); await loadBanks(); setBankId(id); }} />
      )}

      {banks && banks.length === 0 && panel !== 'new' && (
        <div className="card text-sm text-slate-600">
          Nuk ka ende llogari bankare. {can('bank.manage') ? 'Shto një me “Llogari e re”: lidhet me llogarinë 1110 Banka në planin kontabël.' : ''}
        </div>
      )}

      {banks && banks.length > 0 && (
        <div className="flex flex-wrap gap-3">
          {banks.map((b) => (
            <button key={b.id} onClick={() => { setBankId(b.id); setExpanded(undefined); }}
              className={`card min-w-56 p-4 text-left transition ${b.id === bankId ? 'border-blue-500 ring-1 ring-blue-500' : 'hover:border-slate-400'}`}>
              <div className="flex items-baseline justify-between gap-4">
                <span className="font-medium">{b.name}</span>
                <span className="text-xs text-slate-500">{b.ledgerCode}</span>
              </div>
              <div className="text-xs text-slate-500">{b.iban ? b.iban.replace(/(.{4})/g, '$1 ').trim() : 'pa IBAN'}</div>
              <div className="mt-2 text-lg font-semibold tabular-nums">{eur(b.balance)} €</div>
              <div className="text-xs text-slate-500">
                {b.unmatched > 0 ? <span className="text-amber-700">{b.unmatched} për t’u përputhur</span> : 'Gjithçka e përputhur'}
                {b.lastDate && <> · deri më {b.lastDate}</>}
              </div>
              {connections.some((c) => c.bankAccountId === b.id) && (
                <div className={`mt-1 text-xs ${connections.find((c) => c.bankAccountId === b.id)!.status === 'error' ? 'text-red-700' : 'text-blue-700'}`}>
                  {connections.find((c) => c.bankAccountId === b.id)!.status === 'error' ? 'Lidhja me bankën ka gabim' : 'E lidhur me bankën'}
                </div>
              )}
            </button>
          ))}
        </div>
      )}

      {panel === 'import' && bank && (
        <ImportPanel businessId={businessId} bank={bank}
          onDone={async (r) => {
            setPanel(null);
            setStatus('unmatched');
            await refresh();
            setNotice(r.imported === 0
              ? `Asgjë e re: të ${r.skipped} rreshtat ishin importuar më parë.`
              : `U ${r.imported === 1 ? 'importua 1 transaksion' : `importuan ${r.imported} transaksione`}${r.skipped ? `, ${r.skipped} ishin importuar më parë` : ''} (${r.from} – ${r.to}).`);
          }} />
      )}

      {bank && (connectors.length > 0) && (can('bank.manage') || connections.some((c) => c.bankAccountId === bank.id)) && (
        <ConnectionPanel key={bank.id} businessId={businessId} bank={bank} connection={connections.find((c) => c.bankAccountId === bank.id)}
          connectors={connectors} canManage={can('bank.manage')}
          onChange={async (msg) => {
            setNotice(msg);
            setStatus('unmatched');
            await Promise.all([refresh(), loadConnections()]);
          }} />
      )}

      {bank && (
        <>
          <div className="flex flex-wrap items-center gap-1 border-b border-slate-200">
            {TABS.map((t) => (
              <button key={t.value} onClick={() => { setStatus(t.value); setExpanded(undefined); }}
                className={`-mb-px border-b-2 px-3 py-2 text-sm ${status === t.value ? 'border-blue-600 font-medium text-blue-700' : 'border-transparent text-slate-600 hover:text-slate-900'}`}>
                {t.label}{t.value === 'unmatched' && bank.unmatched > 0 && <span className="ml-1 rounded bg-amber-100 px-1.5 text-xs text-amber-800">{bank.unmatched}</span>}
              </button>
            ))}
            <p className="ml-auto text-sm text-slate-500">
              Hyrje <span className="tabular-nums text-green-700">{eur(totals.inflow)}</span> · Dalje <span className="tabular-nums text-red-700">{eur(totals.outflow)}</span>
            </p>
          </div>

          <div className="card overflow-x-auto p-0">
            <table className="table min-w-[860px]">
              <thead>
                <tr>
                  <th className="w-28">Data</th>
                  <th>Përshkrimi</th>
                  <th className="w-32 num">Shuma</th>
                  <th className="w-[34%]">Lidhja</th>
                </tr>
              </thead>
              <tbody>
                {txs?.map((t) => {
                  const inflow = Number(t.amount) > 0;
                  return (
                    <Fragment key={t.id}>
                      <tr className={`${expanded === t.id ? 'bg-blue-50/50' : ''} ${t.status === 'ignored' ? 'text-slate-400' : ''}`}>
                        <td className="tabular-nums">{t.date}</td>
                        <td>
                          <div>{t.counterparty && <span className="font-medium">{t.counterparty} · </span>}{t.description || '—'}</div>
                          {t.reference && <div className="text-xs text-slate-400">Ref. {t.reference}</div>}
                        </td>
                        <td className={`num font-medium ${t.status === 'ignored' ? '' : inflow ? 'text-green-700' : 'text-red-700'}`}>
                          {inflow ? '+' : ''}{eur(t.amount)}
                        </td>
                        <td>
                          <Link_ t={t} businessId={businessId} canManage={can('bank.manage')}
                            onMatch={() => setExpanded((e) => (e === t.id ? undefined : t.id))}
                            onUnmatch={() => unmatch(t)} onIgnore={(v) => ignore(t, v)} />
                        </td>
                      </tr>
                      {expanded === t.id && (
                        <tr>
                          <td colSpan={4} className="bg-blue-50/50 p-0">
                            <MatchPanel tx={t} bank={bank} open={open} accounts={accounts}
                              onCancel={() => setExpanded(undefined)}
                              onSubmit={(body) => act(() => api(`/businesses/${businessId}/bank/transactions/${t.id}/match`, { method: 'POST', json: body }))} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
                {txs?.length === 0 && (
                  <tr><td colSpan={4} className="text-center text-slate-500">
                    {status === 'unmatched' ? 'Asgjë për t’u përputhur.' : 'Nuk ka transaksione.'}
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

/** Kolona e fundit: çfarë e lidh transaksionin, ose veprimet për ta lidhur. */
function Link_({ t, businessId, canManage, onMatch, onUnmatch, onIgnore }: {
  t: BankTransaction; businessId: string; canManage: boolean;
  onMatch: () => void; onUnmatch: () => void; onIgnore: (ignored: boolean) => void;
}) {
  if (t.status === 'matched') {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        {t.payments.length > 0
          ? t.payments.map((p) => (
              <Link key={p.invoiceId} className="text-blue-700 hover:underline" href={`/b/${businessId}/invoices/${p.invoiceId}`}>
                {p.number} <span className="text-slate-500">({eur(p.amount)})</span>
              </Link>
            ))
          : <span className="text-slate-600">Regjistruar në llogari</span>}
        <Link className="text-xs text-slate-500 hover:underline" href={`/b/${businessId}/journal`}>regjistrimi</Link>
        {canManage && <button className="ml-auto text-xs text-slate-500 hover:text-red-700" onClick={onUnmatch}>Hiq përputhjen</button>}
      </div>
    );
  }
  if (t.status === 'ignored') {
    return (
      <div className="flex items-center gap-3 text-sm">
        <span className="italic">Shpërfillur: {t.note}</span>
        {canManage && <button className="ml-auto text-xs text-slate-500 hover:text-slate-800" onClick={() => onIgnore(false)}>Rikthe</button>}
      </div>
    );
  }
  const top = t.suggestions[0];
  const label = top?.group ? `${t.suggestions.map((s) => s.number).join(' + ')} · ${top.partnerName}` : top && `${top.number} · ${top.partnerName}`;
  return (
    <div className="flex items-center gap-2 text-sm">
      {top ? (
        <span className="min-w-0 truncate rounded bg-green-50 px-2 py-0.5 text-xs text-green-800" title={`${label} — ${top.reasons.join(', ')}`}>
          Sugjerim: {label}
        </span>
      ) : <span className="text-xs text-slate-400">Pa sugjerim</span>}
      {canManage && (
        <span className="ml-auto flex shrink-0 items-center gap-2">
          <button className="btn px-3 py-1 text-xs" onClick={onMatch}>Përputh</button>
          <button className="text-xs text-slate-500 hover:text-slate-800" onClick={() => onIgnore(true)}>Shpërfill</button>
        </span>
      )}
    </div>
  );
}

function NewAccount({ businessId, onDone }: { businessId: string; onDone: (id: string) => void }) {
  const [name, setName] = useState('');
  const [iban, setIban] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    setError(undefined);
    try {
      const r = await api<{ id: string }>(`/businesses/${businessId}/bank/accounts`, { method: 'POST', json: { name, iban } });
      onDone(r.id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="card space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-64">
          <label className="label" htmlFor="bname">Banka</label>
          <input id="bname" className="input" placeholder="p.sh. ProCredit" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="w-80">
          <label className="label" htmlFor="biban">IBAN</label>
          <input id="biban" className="input" placeholder="XK05 …" value={iban} onChange={(e) => setIban(e.target.value)} />
        </div>
        <button className="btn" disabled={busy || !name.trim()} onClick={save}>Shto llogarinë</button>
      </div>
      <p className="text-xs text-slate-500">
        Llogaria e parë lidhet me 1110 Banka; të tjerat marrin 1111, 1112, … që saldot të ndahen për çdo bankë. Me IBAN, ekstrakti CAMT.053 i një llogarie tjetër refuzohet.
      </p>
      {error && <p className="text-sm text-red-700">{error}</p>}
    </div>
  );
}
