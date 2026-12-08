'use client';

import { CashShifts } from './shifts';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { api, eur, CASH_KIND, type Account, type CashBook, type CashDocSummary, type CashKind, type CashRegister, type Partner } from '@/lib/api';
import { useBusiness } from '@/components/business-context';
import { CashDocForm, type CashOpenInvoice } from './doc-form';

const monthStart = () => `${new Date().toISOString().slice(0, 7)}-01`;
const today = () => new Date().toISOString().slice(0, 10);

function Cash() {
  const { businessId } = useParams<{ businessId: string }>();
  const router = useRouter();
  const preselect = useSearchParams().get('invoice') ?? undefined;
  const business = useBusiness();
  const can = (p: string) => business?.access?.permissions.includes(p) ?? false;

  const [registers, setRegisters] = useState<CashRegister[]>();
  const [regId, setRegId] = useState<string>();
  // Mbikëqyrësi i arkave (pa mandate) hap drejt turnet dhe barazimet
  const [tab, setTab] = useState<'docs' | 'book' | 'shifts'>(() => (can('cash.manage') ? 'docs' : 'shifts'));
  const [deposit, setDeposit] = useState(false);
  const [docs, setDocs] = useState<CashDocSummary[]>();
  const [book, setBook] = useState<CashBook>();
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const [form, setForm] = useState<CashKind | null>(null);
  const [open, setOpen] = useState<CashOpenInvoice[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [newName, setNewName] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();

  const loadRegisters = useCallback(async () => {
    const r = await api<CashRegister[]>(`/businesses/${businessId}/cash/registers`);
    setRegisters(r);
    setRegId((cur) => cur ?? r[0]?.id);
  }, [businessId]);

  const loadData = useCallback(async () => {
    if (!regId) return;
    const q = new URLSearchParams({ cashRegisterId: regId, from, to });
    const [d, bk, o] = await Promise.all([
      api<CashDocSummary[]>(`/businesses/${businessId}/cash/documents?${q}`),
      api<CashBook>(`/businesses/${businessId}/cash/registers/${regId}/book?from=${from}&to=${to}`),
      can('cash.manage') ? api<CashOpenInvoice[]>(`/businesses/${businessId}/cash/open-invoices`) : Promise.resolve([]),
    ]);
    setDocs(d);
    setBook(bk);
    setOpen(o);
  }, [businessId, regId, from, to]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    loadRegisters().catch((e) => setError(e.message));
    if (can('cash.manage')) {
      api<Account[]>(`/businesses/${businessId}/accounts`).then(setAccounts, () => undefined);
      api<Partner[]>(`/businesses/${businessId}/partners`).then(setPartners, () => undefined);
    }
  }, [businessId, loadRegisters]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    loadData().catch((e) => setError(e.message));
  }, [loadData]);

  // Nga fatura: "Arkëto me arkë" hap formën e duhur me faturën e zgjedhur.
  useEffect(() => {
    const inv = preselect && open.find((i) => i.id === preselect);
    if (inv && !form) setForm(inv.kind === 'sales' ? 'receipt' : 'payment');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preselect, open]);

  const register = registers?.find((r) => r.id === regId);

  async function createRegister() {
    if (!newName?.trim()) return;
    setError(undefined);
    try {
      const r = await api<{ id: string }>(`/businesses/${businessId}/cash/registers`, { method: 'POST', json: { name: newName.trim() } });
      setNewName(null);
      await loadRegisters();
      setRegId(r.id);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function cancel(d: CashDocSummary) {
    const date = prompt(`Anulo ${d.number}? Regjistrimi stornohet${d.invoices ? ` dhe faturat ${d.invoices} dalin sërish të papaguara` : ''}. Data e anulimit:`, d.date);
    if (!date) return;
    setError(undefined);
    try {
      await api(`/businesses/${businessId}/cash/documents/${d.id}/cancel`, { method: 'POST', json: { date } });
      await Promise.all([loadRegisters(), loadData()]);
      setNotice(`${d.number} u anulua.`);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div>
          <h1 className="text-2xl font-semibold">Arka</h1>
          <p className="text-sm text-slate-500">
            {can('cash.manage')
              ? 'Mandatet e arkëtimit dhe të pagesës postohen menjëherë; arka nuk lejohet të dalë në minus.'
              : 'Turnet dhe barazimet e arkëtarëve, libri i arkës dhe derdhjet në bankë.'}
          </p>
        </div>
        {can('cash.deposit') && !can('cash.manage') && register && (
          <button className="btn" onClick={() => setDeposit((d) => !d)}>Derdhje në bankë</button>
        )}
        {can('cash.manage') && (
          <div className="flex gap-2">
            {can('cash.deposit') && register && <button className="btn-secondary" onClick={() => setDeposit((d) => !d)}>Derdhje në bankë</button>}
            <button className="btn-secondary" onClick={() => setNewName((n) => (n === null ? '' : null))}>Arkë e re</button>
            {register && <>
              <button className="btn bg-green-700! hover:bg-green-800!" onClick={() => setForm('receipt')}>+ Mandat arkëtimi</button>
              <button className="btn bg-red-700! hover:bg-red-800!" onClick={() => setForm('payment')}>− Mandat pagese</button>
            </>}
          </div>
        )}
      </div>

      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {notice && <p className="rounded-md bg-green-50 p-3 text-sm text-green-800">{notice}</p>}

      {deposit && register && (
        <DepositForm businessId={businessId} register={register} onCancel={() => setDeposit(false)} onDone={async (msg) => {
          setDeposit(false);
          await Promise.all([loadRegisters(), loadData()]);
          setNotice(msg);
        }} />
      )}

      {newName !== null && (
        <div className="card flex flex-wrap items-end gap-3">
          <div className="w-72">
            <label className="label" htmlFor="rname">Emri i arkës</label>
            <input id="rname" className="input" placeholder="p.sh. Arka kryesore" value={newName} onChange={(e) => setNewName(e.target.value)} />
          </div>
          <button className="btn" disabled={(newName ?? '').trim().length < 2} onClick={createRegister}>Shto arkën</button>
          <p className="text-xs text-slate-500">E para lidhet me 1100 Paraja në arkë; të tjerat me 1101, 1102, …</p>
        </div>
      )}

      {registers?.length === 0 && newName === null && (
        <div className="card text-sm text-slate-600">Nuk ka ende arkë. {can('cash.manage') && 'Shto një me “Arkë e re”.'}</div>
      )}

      {registers && registers.length > 0 && (
        <div className="flex flex-wrap gap-3 print:hidden">
          {registers.map((r) => (
            <button key={r.id} onClick={() => { setRegId(r.id); setForm(null); }}
              className={`card min-w-56 p-4 text-left ${r.id === regId ? 'border-blue-500 ring-1 ring-blue-500' : 'hover:border-slate-400'}`}>
              <div className="flex items-baseline justify-between gap-4"><span className="font-medium">{r.name}</span><span className="text-xs text-slate-500">{r.ledgerCode}</span></div>
              <div className="mt-2 text-lg font-semibold tabular-nums">{eur(r.balance)} €</div>
              <div className="text-xs text-slate-500">{r.lastDate ? `mandati i fundit më ${r.lastDate}` : 'pa mandate'}</div>
            </button>
          ))}
        </div>
      )}

      {form && register && (
        <CashDocForm key={`${form}-${register.id}`} businessId={businessId} register={register} kind={form} accounts={accounts} partners={partners}
          open={open} preselect={preselect} onCancel={() => setForm(null)}
          onDone={async (doc) => {
            setForm(null);
            if (preselect) router.replace(`/b/${businessId}/cash`);
            await Promise.all([loadRegisters(), loadData()]);
            setNotice(`${doc.number} u regjistrua: ${eur(doc.amount)} €.`);
          }} />
      )}

      {register && (
        <>
          <div className="flex flex-wrap items-end gap-3 border-b border-slate-200 print:hidden">
            {(['docs', 'book', 'shifts'] as const).map((t) => (
              <button key={t} onClick={() => setTab(t)}
                className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === t ? 'border-blue-600 font-medium text-blue-700' : 'border-transparent text-slate-600 hover:text-slate-900'}`}>
                {t === 'docs' ? 'Mandatet' : t === 'book' ? 'Libri i arkës' : 'Turnet'}
              </button>
            ))}
            <div className={`ml-auto flex items-end gap-2 pb-2 ${tab === 'shifts' ? 'invisible' : ''}`}>
              <input aria-label="Nga data" type="date" className="input w-40 py-1" value={from} onChange={(e) => setFrom(e.target.value)} />
              <span className="pb-1 text-slate-400">–</span>
              <input aria-label="Deri më" type="date" className="input w-40 py-1" value={to} onChange={(e) => setTo(e.target.value)} />
              {tab === 'book' && <button className="btn-secondary py-1" onClick={() => window.print()}>Printo</button>}
            </div>
          </div>

          {tab === 'shifts' && <CashShifts businessId={businessId} registerId={register.id} onChange={() => { loadRegisters(); loadData(); }} />}

          {tab === 'docs' && (
            <div className="card overflow-x-auto p-0">
              <table className="table min-w-[860px]">
                <thead>
                  <tr><th className="w-32">Nr.</th><th className="w-28">Data</th><th>Partneri / personi</th><th>Përshkrimi</th><th className="w-28 num">Hyrje</th><th className="w-28 num">Dalje</th><th className="w-20" /></tr>
                </thead>
                <tbody>
                  {docs?.map((d) => (
                    <tr key={d.id} className={d.status === 'cancelled' ? 'text-slate-400' : ''}>
                      <td className="tabular-nums">
                        <Link className="text-blue-700 hover:underline" href={`/b/${businessId}/cash/${d.id}`} title={CASH_KIND[d.kind]}>{d.number}</Link>
                        {d.status === 'cancelled' && <span className="ml-1 rounded bg-slate-200 px-1.5 text-xs text-slate-600">Anuluar</span>}
                      </td>
                      <td className="tabular-nums">{d.date}</td>
                      <td>{d.partnerName ?? d.person ?? '—'}{d.partnerName && d.person && <span className="text-xs text-slate-500"> · {d.person}</span>}</td>
                      <td>{d.description}{d.invoices && <span className="text-xs text-slate-500"> · fatura {d.invoices}</span>}</td>
                      <td className="num text-green-700">{d.kind === 'receipt' ? eur(d.amount) : ''}</td>
                      <td className="num text-red-700">{d.kind === 'payment' ? eur(d.amount) : ''}</td>
                      <td className="text-right">
                        {d.status === 'posted' && can('cash.manage') && <button className="text-xs text-slate-500 hover:text-red-700" onClick={() => cancel(d)}>Anulo</button>}
                      </td>
                    </tr>
                  ))}
                  {docs?.length === 0 && <tr><td colSpan={7} className="text-center text-slate-500">Nuk ka mandate në këtë periudhë.</td></tr>}
                </tbody>
              </table>
            </div>
          )}

          {tab === 'book' && book && (
            <div className="card overflow-x-auto p-0 print:border-0 print:shadow-none">
              <div className="hidden p-4 print:block">
                <h2 className="text-lg font-semibold">Libri i arkës · {business?.name} · {register.name}</h2>
                <p className="text-sm">{book.from} – {book.to}</p>
              </div>
              <table className="table min-w-[860px]">
                <thead>
                  <tr><th className="w-28">Data</th><th className="w-32">Dokumenti</th><th>Përshkrimi</th><th className="w-28 num">Hyrje</th><th className="w-28 num">Dalje</th><th className="w-32 num">Saldo</th></tr>
                </thead>
                <tbody>
                  <tr className="bg-slate-50 font-medium"><td className="tabular-nums">{book.from}</td><td /><td>Saldo fillestare</td><td /><td /><td className="num">{eur(book.opening)}</td></tr>
                  {book.rows.map((r) => (
                    <tr key={r.entryId}>
                      <td className="tabular-nums">{r.date}</td>
                      <td>
                        {r.documentId
                          ? <Link className="text-blue-700 hover:underline print:text-inherit" href={`/b/${businessId}/cash/${r.documentId}`}>{r.documentNumber}{r.cancels && ' (anulim)'}</Link>
                          : <span className="text-slate-500">Regj. {r.entryNumber}</span>}
                      </td>
                      <td>{r.documentId ? [r.partnerName, r.person].filter(Boolean).join(' · ') || r.description : r.description}</td>
                      <td className="num">{Number(r.inflow) ? eur(r.inflow) : ''}</td>
                      <td className="num">{Number(r.outflow) ? eur(r.outflow) : ''}</td>
                      <td className={`num ${Number(r.balance) < 0 ? 'text-red-700' : ''}`}>{eur(r.balance)}</td>
                    </tr>
                  ))}
                  {book.rows.length === 0 && <tr><td colSpan={6} className="text-center text-slate-500">Asnjë lëvizje në këtë periudhë.</td></tr>}
                  <tr className="border-t-2 border-slate-300 font-semibold">
                    <td className="tabular-nums">{book.to}</td><td /><td>Saldo përfundimtare</td>
                    <td className="num">{eur(book.inflow)}</td><td className="num">{eur(book.outflow)}</td><td className="num">{eur(book.closing)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default function CashPage() {
  return (
    <Suspense>
      <Cash />
    </Suspense>
  );
}

/** Derdhja e parave nga arka në bankë: paratë kalojnë te 1190 deri sa t'i përputhë kontabilisti me ekstraktin. */
function DepositForm({ businessId, register, onCancel, onDone }: {
  businessId: string; register: CashRegister; onCancel: () => void; onDone: (msg: string) => void;
}) {
  const [banks, setBanks] = useState<{ id: string; name: string }[]>([]);
  const [date, setDate] = useState(today());
  const [amount, setAmount] = useState('');
  const [bankAccountId, setBank] = useState('');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    api<{ id: string; name: string }[]>(`/businesses/${businessId}/cash/deposit-banks`).then((b) => { setBanks(b); setBank((c) => c || b[0]?.id || ''); }, () => undefined);
  }, [businessId]);

  async function save() {
    setBusy(true);
    setError(undefined);
    try {
      await api(`/businesses/${businessId}/cash/registers/${register.id}/deposits`, {
        method: 'POST', json: { date, amount, bankAccountId: bankAccountId || null, reference: reference || null },
      });
      onDone(`U regjistrua derdhja e ${eur(amount.replace(',', '.'))} € nga ${register.name}. Kontabilisti e përputh kur të dalë në ekstrakt.`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card space-y-3">
      <div>
        <h2 className="font-medium">Derdhje në bankë · {register.name}</h2>
        <p className="text-sm text-slate-600">Në arkë sipas librit: <span className="font-medium tabular-nums">{eur(register.balance)} €</span>. Paratë dalin nga arka dhe mbahen “në tranzit” (1190) deri sa të dalin në ekstraktin e bankës.</p>
      </div>
      {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="flex flex-wrap items-end gap-3">
        <div><label className="label" htmlFor="dep-date">Data</label><input id="dep-date" type="date" className="input w-40" value={date} onChange={(e) => setDate(e.target.value)} /></div>
        <div><label className="label" htmlFor="dep-amount">Shuma (€)</label><input id="dep-amount" className="input w-32 text-right" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
        {banks.length > 0 && (
          <div><label className="label" htmlFor="dep-bank">Banka</label>
            <select id="dep-bank" className="input w-56" value={bankAccountId} onChange={(e) => setBank(e.target.value)}>
              {banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </div>
        )}
        <div><label className="label" htmlFor="dep-ref">Nr. i fletëderdhjes</label><input id="dep-ref" className="input w-40" value={reference} onChange={(e) => setReference(e.target.value)} /></div>
        <div className="flex gap-2">
          <button className="btn" disabled={busy || !Number(amount.replace(',', '.'))} onClick={save}>Regjistro derdhjen</button>
          <button className="btn-secondary" onClick={onCancel}>Anulo</button>
        </div>
      </div>
    </div>
  );
}
